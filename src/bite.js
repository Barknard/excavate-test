// Each bite its own (row 78): how deep the teeth go in, how long they drag, how steep they come in, how far they curl
// and how full the bucket comes up, from the ground under the bite (its kind and how wet it is) and a small dice of the
// machine's own. Soft dry sand: deep, long bites that run off the top; wet sand and soil: a full heaped bucket; clay:
// short sticky bites; gravel: shallow, chunky, never quite full. So no two scoops are cut alike, and the heap that the
// grains lay in the bucket (loadheap.js) comes out different every time.
// The dice is the machine's own (the game's Math.random order stays as it was).

// sim.js ground kinds: 0 sand, 1 soil, 2 gravel, 3 clay, 10 grey clay; others (cement, poured rock...) dig as gravel
const KIND = {
  // depth, drag, entry, curl, fill: the middle of each (the dice spreads them)
  0: { depth: 1.12, drag: 1.1, entry: 0.0, curl: 0.0, fill: 0.93, wetFill: 0.07 },    // sand: runs off dry, heaps damp
  1: { depth: 1.0, drag: 1.0, entry: 0.05, curl: 0.05, fill: 0.97, wetFill: 0.03 },  // soil
  2: { depth: 0.7, drag: 0.85, entry: 0.12, curl: -0.08, fill: 0.86, wetFill: 0 },   // gravel: chunky, gaps between stones
  3: { depth: 0.8, drag: 0.8, entry: 0.1, curl: 0.06, fill: 0.98, wetFill: -0.03 },  // clay: short sticky bites, heaped
  10: { depth: 0.85, drag: 0.78, entry: 0.09, curl: 0.07, fill: 0.98, wetFill: -0.04 }, // grey clay: sticky gley clay bites
};
let SEED = 0x2545f491;
export function biteDice() {
  let a = (SEED = (SEED * 1103515245 + 12345) >>> 0);
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
// the bite at world (x, z) for machine o (o.biteDice made on first use); fills and returns out:
//   depth, drag (scales on the machine's own), entry, curl (radians added), fill (share of the bucket), mat, wet
export function biteShape(o, sand, x, z, out = {}) {
  const d = o.biteDice || (o.biteDice = biteDice());
  let mat = 0, wet = 0;
  if (sand) {
    const k = sand.cellAt ? sand.cellAt(x, z) : -1;
    if (k >= 0) { mat = sand.mat[k]; wet = sand.m ? sand.m[k] : 0; if (sand.w && sand.w[k] > 0.02) wet = 1; }
  }
  const K = KIND[mat] || KIND[2];
  const u = d() * 2 - 1, v = d() * 2 - 1, w = d() * 2 - 1, s = d() * 2 - 1, f = d();
  // now and then a different kind of bite: a long shallow skim off the top, or a short deep plunge
  const r = d(), skim = r < 0.1, plunge = !skim && r < 0.2;
  out.depth = K.depth * (skim ? 0.7 : plunge ? 1.3 : 1) * (1 + 0.18 * u);
  out.drag = K.drag * (skim ? 1.3 : plunge ? 0.7 : 1) * (1 + 0.2 * v);
  out.entry = K.entry + 0.16 * w + (plunge ? 0.12 : 0);
  out.curl = K.curl + 0.12 * s;
  // wet sand and soil hold a heaped bucket; dry sand runs off the top (the fill stays near full on average)
  const wf = Math.min(1, wet * 1.6);
  out.fill = Math.max(0.55, Math.min(1, K.fill + K.wetFill * wf + 0.2 * (f - 0.5) + (skim ? -0.05 : 0)));
  out.mat = mat; out.wet = wet; out.kind = skim ? 'skim' : plunge ? 'plunge' : 'bite';
  return out;
}

// Row 77 (lane C): a dig area can carry a floor, region.floorAt(x, z) = the world height a cut must not go below (set by
// buildjob.js for a scene's lake, quarry or moat; a painted dig has none). The bucket's cut stops 2 cm short of it, so a
// lake edge that needs 0.15 m gets 0.15 m and not a full bite's 0.4.
export function floorOf(o, x, z) {
  const A = o.area;
  if (!A || typeof A.floorAt !== 'function') return NaN;
  const f = A.floorAt(x, z);
  return typeof f === 'number' ? f : NaN;
}
export function cutFloor(o, x, z, y) {
  const f = floorOf(o, x, z);
  return f === f ? Math.max(y, f - 0.02) : y;
}
// a spot already at (or under) its floor: no scoop is taken there (the ground round it, averaged over five points)
export function atFloor(o, sand, x, z) {
  let g = 0, fl = 0, n = 0;
  for (let q = 0; q < 5; q++) {
    const a = q === 1 ? 0.4 : q === 2 ? -0.4 : 0, b = q === 3 ? 0.4 : q === 4 ? -0.4 : 0;
    const f = floorOf(o, x + a, z + b);
    if (!(f === f) || !sand.inside(x + a, z + b, 0.1)) continue;
    g += sand.heightAt(x + a, z + b); fl += f; n++;
  }
  return n > 0 && g / n <= fl / n + 0.04;
}

// Where each bucketful is let go over a truck's bed (row 78): an operator spreads a load front to back and a little
// side to side, not every bucket on the middle of the bed, so the heap in the bed comes out its own shape each time.
// newBedSpot(o) draws this bucketful's spot (once a bucketful, from the machine's own dice); bedSpot(o, truck, out) is
// that spot in the world over truck's bed (along: up to 0.7 m fore and aft, across: up to 0.3 m, scaled by k).
export function newBedSpot(o, k = 1) {
  const d = o.biteDice || (o.biteDice = biteDice());
  const s = o.bedOff || (o.bedOff = { a: 0, c: 0 });
  s.a = (d() * 2 - 1) * 0.7 * k; s.c = (d() * 2 - 1) * 0.3 * k;
  return s;
}
export function bedSpot(o, truck, out, across = true) {
  const B = truck.bedWorld(), s = o.bedOff, h = truck.heading || 0;
  out.x = B.x; out.y = B.y; out.z = B.z;
  if (s) {
    const fx = Math.sin(h), fz = Math.cos(h), c = across ? s.c : 0;
    out.x += fx * s.a + fz * c; out.z += fz * s.a - fx * c;
  }
  return out;
}
