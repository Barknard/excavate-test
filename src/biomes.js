// The Nature Preserve's land, made from a seed (a new random one every visit, see preserve.js): heights, the rock under the loose
// ground, the kind of ground on top and under it, wetness, how packed it is, and where the water lies. chunks.js asks
// this for every coarse lattice point and cell once at the start; flora.js and the animals ask it where things grow.
//
// Layout (north is -z, east is +x), round the gravel yard in the middle:
//   north: a mountain range: three tall rocky peaks (bare rock faces, snowy tops) standing on a broad snowfield with a
//          clear snow line round it, and a gravel scree apron below that down to the meadow
//   north east: red rock canyon (flat topped mesas with sheer walls, a rubble floor the track runs along)
//   east: desert dunes        south east: lake with a sandy beach        south: swamp (mud and puddles)
//   south west: jungle        west: forest        round the yard: meadow
//   a river from a spring at the mountain's foot: no set course. Each seed puts the spring somewhere new, and a quick
//   erosion pass (see makeRiver) lets its water find its own way down to the lake (or off the map's edge), carving
//   its channel as it goes. Every area (where it lies, its size, the mountain's peaks, the lake) moves with the seed.
// Dirt tracks run from the yard out to every area, with a gentle slope all the way and shallow fords where they cross
// the river. The lake and the swamp's puddles sit at one level, WATER_LEVEL; the river's surface runs down from its
// spring to that level (sample() gives each spot's water surface, out.ws, so the drawn water outside the sim window
// and the real sim water inside it always meet).
//
// Kinds of ground are indices into GROUND in sim.js: 0 sand, 1 soil, 2 gravel, 3 clay, 4 snow, 5 mud, 6 rock,
// 7 red rock, 8 grass.

import { GROUND } from './materials.js';

export const G = { SAND: 0, SOIL: 1, GRAVEL: 2, CLAY: 3, SNOW: 4, MUD: 5, ROCK: 6, RED: 7, GRASS: 8, GREYCLAY: 10 };
export const WATER_LEVEL = 2.95;      // the lake, the river, the pond and the puddles (the yard is at 3.5)
const L = WATER_LEVEL;

// ---------------- noise ----------------
function hash2(i, j, s) {
  let x = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(s, 1442695041)) | 0;
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}
export { hash2 };
export function vnoise(x, z, s) {
  const i = Math.floor(x), j = Math.floor(z);
  let fx = x - i, fz = z - j;
  fx = fx * fx * (3 - 2 * fx); fz = fz * fz * (3 - 2 * fz);
  const a = hash2(i, j, s), b = hash2(i + 1, j, s), c = hash2(i, j + 1, s), d = hash2(i + 1, j + 1, s);
  return (a + (b - a) * fx) * (1 - fz) + (c + (d - c) * fx) * fz;   // 0..1
}
function fbm(x, z, s) { return vnoise(x, z, s) * 0.6 + vnoise(x * 2.03, z * 2.03, s + 17) * 0.28 + vnoise(x * 4.1, z * 4.1, s + 29) * 0.12; }
export const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
// each part of the world draws its own numbers from the map's seed and its own name (the mountain, the lake, the
// spring...), so one seed always makes the same world and a new seed moves every part of it
export function subSeed(seed, name) {
  let x = (seed | 0) ^ 0x2545f491;
  for (let i = 0; i < name.length; i++) x = Math.imul(x ^ name.charCodeAt(i), 0x01000193);
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b); x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  return (x ^ (x >>> 16)) >>> 1;
}
// a stream of numbers 0..1 for one part of the world
export function rng(seed, name) {
  let a = subSeed(seed, name) || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;

// ---------------- the areas ----------------
// x, z: the middle, r: how far it reaches (it is all this area well inside, blending into its neighbours at the rim).
// These are each area's usual spot: every seed moves each a little and makes it a little bigger or smaller (World).
export const BIOMES = [
  { name: 'meadow' },                                   // whatever is left, round the yard
  { name: 'forest', x: -62, z: 2, r: 44 },               // big enough to spill east of the river towards the yard
  { name: 'jungle', x: -62, z: 66, r: 32 },
  { name: 'mountain', x: -6, z: -63, r: 44 },
  { name: 'canyon', x: 62, z: -54, r: 34 },
  { name: 'desert', x: 76, z: 12, r: 30 },
  { name: 'beach', x: 48, z: 66, r: 30 },
  { name: 'swamp', x: 2, z: 76, r: 22 },
];
export const B = { MEADOW: 0, FOREST: 1, JUNGLE: 2, MOUNTAIN: 3, CANYON: 4, DESERT: 5, BEACH: 6, SWAMP: 7 };
const NB = BIOMES.length;

const LAKE = { x: 50, z: 68, rx: 22, rz: 15, depth: 1.3 };
const VALLEY = 2.6;   // the water's valleys reach up this far above the water, no higher (the mountain stays whole)
// The river (makeRiver): its spring at the mountain's foot pours SPRING_Q (in the sim's own measure: cells x depth a
// paced second; the sim pours this into the window, see sim.js stepSprings) into a little pool, and the water finds its
// own way down from there.
export const SPRING_Q = 100;   // (40 until Dec 15, then 50: Eddie asked for about 25% more flow; doubled Dec 16 so a dam fills in a minute or two)
const SPRING = { r: 3.2, depth: 0.45, up: [1.3, 2.3] };   // the pool, and how high above the yard the spring may rise
const RIVER_HW = [1.6, 2.3];  // the river's half width: narrow where it runs steep, wider where it is slow
const RIVER_D = [0.18, 0.28];  // its depth in the middle: shallow where steep, deeper where slow
const LEVEE = 4;              // beside the channel the banks stand at least a little above the river's water
const ROUTE = 2;              // the coarse grid the water finds its way over (world units)
// the river's bed and its spring's pool are cobbles on rock a little way down (the stream has long washed the fine stuff
// out): the live water (sim.js) still cuts its banks and carves wherever it is let loose, but its own bed only this far
// down, so the spring never digs itself a pit and the river never saws a canyon in an afternoon
const BED_ARMOUR = 0.3;
const BANK_GREEN = 6;         // the grass this far past the river's damp bank (and the lake's beach) is kept damp and lush
const ERODE_K = 6, ERODE_T = 160, ERODE_DEP = 0.5;   // the erosion pass: rate, steps, share of the load dropped in hollows

// The mountain range (heights above the yard). A broad snowfield (an oval, wider east to west) rises gently from the
// meadow, so machines can drive up onto it, and out of it stand three steep peaks with ridges running down them, the
// middle one the tallest. The snowfield is all snow above SNOW_UP (a clean line that only wobbles a little), with a
// gravel scree band just below it; the peaks are bare rock where steep, with snow caps above CAP_UP.
const MT = { x: -6, z: -62, sx: 1.5, rim: 38, mid: 16, apron: 4.4, top: 2.6 };
const PEAKS = [
  { x: -6, z: -70, sx: 1.15, r: 12.5, h: 30, k: 0.3 },   // the big one in the middle
  { x: -29, z: -66, sx: 1.1, r: 8.5, h: 18, k: 4.1 },    // west
  { x: 16, z: -69, sx: 1.1, r: 9.5, h: 21, k: 7.7 },     // east
];
const SNOW_UP = 3.4;   // the snow line, above the yard
const SCREE = 1.2;     // the gravel scree band just under the snow line
const CAP_UP = 18;     // above this even the steep rock wears snow (the peaks' caps)

// the dirt tracks, from inside the yard out to each area (the last point is a flat turning pad)
const TRACK_KEYS = [
  { to: 'mountain', pts: [[0, -16], [0, -26], [-2, -34], [-3, -38]] },
  { to: 'canyon', pts: [[15, -15], [28, -28], [42, -40], [54, -50], [62, -58]] },
  { to: 'desert', pts: [[16, 2], [34, 4], [50, 8], [64, 10]] },
  { to: 'beach', pts: [[15, 15], [26, 28], [34, 40], [38, 48]] },
  { to: 'swamp', pts: [[2, 16], [2, 32], [1, 48], [2, 66]] },
  { to: 'jungle', pts: [[-15, 15], [-28, 30], [-42, 46], [-52, 56]] },
  { to: 'forest', pts: [[-16, 0], [-34, 1], [-50, 3], [-62, 4]] },
];
// the yard's stockpiles (row 62, Eddie: "lets have the starting spot contain a few piles of material. that way, we can
// collect stuff there and then go build road"): real heaps of loose ground, in a row along the yard's west side and
// round its north west corner, inside the parked fleet (its front ends stop about 11 from the middle) and clear of
// the tower crane (3, -3), so the dump trucks parked on the west side face them. Each one's sides stand a little under
// its kind's loose angle of repose (materials.js), so it rests as it loads instead of sliding at the start. r: its
// foot's reach (world units)
const PILES = [
  { kind: G.SAND, name: 'sand', x: -7, z: 4.5, r: 2.2 },
  { kind: G.SOIL, name: 'soil', x: -7, z: -1.5, r: 2.2 },
  { kind: G.GRAVEL, name: 'gravel', x: -7, z: -7, r: 2.5 },   // road base: the big one
  { kind: G.ROCK, name: 'rock', x: -1.5, z: -7, r: 2.2 },
];
const PILE_STEEP = 0.88;   // its sides' slope, of its kind's loose (dry) angle's
const TRACK_HW = 2.6, TRACK_FADE = 4.2, PAD_R = 5.5, MAX_GRADE = 0.13;
// the eight neighbours on a grid, and how far each is
const DI8 = [1, -1, 0, 0, 1, 1, -1, -1], DJ8 = [0, 0, 1, -1, 1, -1, 1, -1], DL8 = [1, 1, 1, 1, Math.SQRT2, Math.SQRT2, Math.SQRT2, Math.SQRT2];

// a Catmull-Rom curve through key points, sampled about every `step` units
function curve(keys, step) {
  const out = [];
  for (let k = 0; k < keys.length - 1; k++) {
    const p0 = keys[Math.max(0, k - 1)], p1 = keys[k], p2 = keys[k + 1], p3 = keys[Math.min(keys.length - 1, k + 2)];
    const n = Math.max(1, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / step));
    for (let s = 0; s < n; s++) {
      const t = s / n, t2 = t * t, t3 = t2 * t;
      const f = (a, b, c, d) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (3 * b - a - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push(keys[keys.length - 1].slice());
  return out;
}

// a polyline with a bounding box, for distance queries: { pts, box: [x0, z0, x1, z1], len: [length at each point] }
function line(pts, pad) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  const len = [0];
  for (let k = 0; k < pts.length; k++) {
    const [x, z] = pts[k];
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
    if (k) len.push(len[k - 1] + Math.hypot(x - pts[k - 1][0], z - pts[k - 1][1]));
  }
  return { pts, box: [x0 - pad, z0 - pad, x1 + pad, z1 + pad], len, pad };
}
// distance from (x, z) to a polyline and how far along it the nearest point is: [d, s]
function nearest(L_, x, z, out) {
  const b = L_.box;
  if (x < b[0] || x > b[2] || z < b[1] || z > b[3]) { out[0] = 1e9; out[1] = 0; return out; }
  const P = L_.pts, gr = L_.grid;
  let bd = 1e18, bs = 0, list = null, nk = P.length - 1;
  if (gr) {   // only the stretches near this spot's bucket (see bucket)
    list = gr.cells[Math.min(gr.nz - 1, ((z - gr.z0) / gr.s) | 0) * gr.nx + Math.min(gr.nx - 1, ((x - gr.x0) / gr.s) | 0)];
    if (!list) { out[0] = 1e9; out[1] = 0; return out; }
    nk = list.length;
  }
  for (let q = 0; q < nk; q++) {
    const k = list ? list[q] : q;
    const ax = P[k][0], az = P[k][1], dx = P[k + 1][0] - ax, dz = P[k + 1][1] - az;
    const l2 = dx * dx + dz * dz;
    let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = ax + dx * t - x, ez = az + dz * t - z, d2 = ex * ex + ez * ez;
    if (d2 < bd) { bd = d2; bs = L_.len[k] + t * Math.sqrt(l2); }
  }
  out[0] = Math.sqrt(bd); out[1] = bs;
  return out;
}
// a long line's stretches sorted into square buckets (side `size`), each holding every stretch that comes within the
// line's reach (its box pad) of it, so nearest() looks at a few stretches instead of all of them
function bucket(L_, size) {
  const b = L_.box, nx = Math.max(1, Math.ceil((b[2] - b[0]) / size)), nz = Math.max(1, Math.ceil((b[3] - b[1]) / size));
  const pad = L_.pad, P = L_.pts, cells = new Array(nx * nz).fill(null);
  for (let k = 0; k < P.length - 1; k++) {
    const i0 = Math.max(0, Math.floor((Math.min(P[k][0], P[k + 1][0]) - pad - b[0]) / size)), i1 = Math.min(nx - 1, Math.floor((Math.max(P[k][0], P[k + 1][0]) + pad - b[0]) / size));
    const j0 = Math.max(0, Math.floor((Math.min(P[k][1], P[k + 1][1]) - pad - b[1]) / size)), j1 = Math.min(nz - 1, Math.floor((Math.max(P[k][1], P[k + 1][1]) + pad - b[1]) / size));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) (cells[j * nx + i] ||= []).push(k);
  }
  L_.grid = { x0: b[0], z0: b[1], s: size, nx, nz, cells: cells.map((c) => (c ? Int32Array.from(c) : null)) };
  return L_;
}
// a point every unit along a polyline (its first and last points kept)
function resample(path) {
  const P = [path[0].slice()];
  let carry = 0;
  for (let k = 0; k + 1 < path.length; k++) {
    const [ax, az] = path[k], dx = path[k + 1][0] - ax, dz = path[k + 1][1] - az, l = Math.hypot(dx, dz);
    let t = 1 - carry;
    for (; t <= l; t += 1) P.push([ax + dx * t / l, az + dz * t / l]);
    carry = l - (t - 1);
  }
  const e = path[path.length - 1], q = P[P.length - 1];
  if (Math.hypot(e[0] - q[0], e[1] - q[1]) > 0.3) P.push(e.slice());
  return P;
}
// a small binary heap of indices, lowest key first (the river's priority flood)
class Heap {
  constructor(n, key) { this.a = new Int32Array(n); this.n = 0; this.key = key; }
  push(v) {
    const a = this.a, k = this.key;
    let i = this.n++;
    while (i > 0) { const p = (i - 1) >> 1; if (k[a[p]] <= k[v]) break; a[i] = a[p]; i = p; }
    a[i] = v;
  }
  pop() {
    const a = this.a, k = this.key, top = a[0], v = a[--this.n], n = this.n;
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= n) break;
      if (c + 1 < n && k[a[c + 1]] < k[a[c]]) c++;
      if (k[a[c]] >= k[v]) break;
      a[i] = a[c]; i = c;
    }
    if (n > 0) a[i] = v;
    return top;
  }
}

export class World {
  // m: { x0, x1, z0, z1 } the map, base: the yard's ground level, yard: the yard's half size
  constructor(seed, m, base, yard) {
    this.seed = seed; this.map = m; this.base = base; this.yard = yard;
    this.water = L;
    this._n = [0, 0];
    this._pile = { h: 0, p: null };
    this._w = new Float64Array(NB);
    this._rv = { d: 1e9, ws: L, hw: 2, dep: 0.2 };
    this.layout();
    // the tracks: first as lines only (the river finds its way round them, and the canyon's mesas keep clear of them
    // while it does), then each with a height profile along it: the land's own height (without the mesas), smoothed
    // and kept to a gentle grade, starting level with the yard and ending on a flat pad
    const lines = this.trackKeys.map((t) => {
      const L_ = line(curve(t.pts, 1), TRACK_HW + TRACK_FADE + PAD_R + 2);
      L_.to = t.to;
      L_.end = t.pts[t.pts.length - 1];
      return L_;
    });
    this.tracks = lines;
    this.river = this.makeRiver();
    this.tracks = undefined;
    for (const L_ of lines) {
      const P = L_.pts, n = P.length, raw = new Float64Array(n);
      for (let k = 0; k < n; k++) raw[k] = this.land(P[k][0], P[k][1]);
      const prof = new Float64Array(n);
      for (let k = 0; k < n; k++) {
        let s = 0, c = 0;
        for (let q = Math.max(0, k - 7); q <= Math.min(n - 1, k + 7); q++) { s += raw[q]; c++; }
        prof[k] = s / c;
      }
      // the first few points are in the yard: level with it
      for (let k = 0; k < n; k++) if (Math.max(Math.abs(P[k][0]), Math.abs(P[k][1])) < yard) prof[k] = base;
      // no ford is dug deeper than the river's shallow crossing: the track dips no lower than the water near the river
      for (let k = 0; k < n; k++) {
        const rv = this.riverAt(P[k][0], P[k][1]);
        if (rv.d < rv.hw + 3) prof[k] = Math.max(prof[k], rv.ws + 0.05);
      }
      for (let pass = 0; pass < 2; pass++) {
        for (let k = 1; k < n; k++) prof[k] = clamp(prof[k], prof[k - 1] - MAX_GRADE, prof[k - 1] + MAX_GRADE);
        for (let k = n - 2; k >= 0; k--) prof[k] = clamp(prof[k], prof[k + 1] - MAX_GRADE, prof[k + 1] + MAX_GRADE);
        for (let k = 0; k < n; k++) if (Math.max(Math.abs(P[k][0]), Math.abs(P[k][1])) < yard) prof[k] = base;
      }
      L_.prof = prof;
    }
    this.tracks = lines;
    // the areas for the animals and the plants: each biome's middle and reach (the meadow: round the yard)
    this.areas = this.biomes.map((b, q) => (q === 0 ? { kind: 'meadow', x: 0, z: 0, r: 34 } : { kind: b.name, x: b.x, z: b.z, r: b.r }));
    // the yard's stockpiles (row 62): each with its sides' slope and its peak's height above the yard
    this.piles = PILES.map((p) => {
      const slope = Math.tan(GROUND[p.kind].loose[0] * Math.PI / 180) * PILE_STEEP;
      return { ...p, slope, top: slope * p.r * 0.86 };
    });
  }

  // Where everything lies for this seed: each area a little off its usual spot (BIOMES) and a little bigger or smaller,
  // the lake moved and reshaped, the mountain range moved with its peaks each moved, taller or lower, wider or
  // narrower, and the tracks bent to reach them. Each part draws from its own stream of the seed (rng).
  layout() {
    const s = this.seed;
    this.biomes = BIOMES.map((b) => {
      if (b.x === undefined) return { ...b };
      const r = rng(s, 'area ' + b.name);
      return { ...b, x: b.x + (r() - 0.5) * 12, z: b.z + (r() - 0.5) * 12, r: b.r * (0.9 + r() * 0.2) };
    });
    const rl = rng(s, 'lake');
    this.lake = { x: LAKE.x + (rl() - 0.5) * 12, z: LAKE.z + (rl() - 0.5) * 8, rx: LAKE.rx * (0.85 + rl() * 0.25), rz: LAKE.rz * (0.85 + rl() * 0.2), depth: LAKE.depth, k1: 1 + (rl() - 0.5) * 4, k2: 2 + (rl() - 0.5) * 4 };
    const beach = this.biomes[B.BEACH];
    beach.x = BIOMES[B.BEACH].x + this.lake.x - LAKE.x; beach.z = BIOMES[B.BEACH].z + this.lake.z - LAKE.z;   // it lies by the lake
    const rm = rng(s, 'mountain'), mdx = (rm() - 0.5) * 8, mdz = (rm() - 0.5) * 6;
    this.mt = { ...MT, x: MT.x + mdx, z: MT.z + mdz };
    this.peaks = PEAKS.map((P) => ({ ...P, x: P.x + mdx + (rm() - 0.5) * 8, z: P.z + mdz + (rm() - 0.5) * 5, h: P.h * (0.85 + rm() * 0.3), r: P.r * (0.9 + rm() * 0.2), k: P.k + rm() * 10 }));
    const mtn = this.biomes[B.MOUNTAIN];
    mtn.x = BIOMES[B.MOUNTAIN].x + mdx; mtn.z = BIOMES[B.MOUNTAIN].z + mdz;   // the area follows its range
    // each track's points move with the area it runs to, the more the further out they are (the start stays in the yard)
    this.trackKeys = TRACK_KEYS.map((t) => {
      const q = BIOMES.findIndex((b) => b.name === t.to), dx = this.biomes[q].x - BIOMES[q].x, dz = this.biomes[q].z - BIOMES[q].z;
      const n = t.pts.length;
      return { to: t.to, pts: t.pts.map(([x, z], k) => [x + dx * k / (n - 1), z + dz * k / (n - 1)]) };
    });
  }

  // The river: no set course. Its spring rises somewhere on the mountain's apron (a new spot and height every seed)
  // and its water finds its own way down and carves its own channel, in a quick pass at the start:
  //   1. the land on a coarse grid (ROUTE units), with soft and hard patches (the water wanders round the hard ones),
  //      the yard walled off and every track a low bump to cross (so the water crosses them but never runs along one)
  //   2. the way down: a priority flood in from every way out (the lake, the map's edge) gives each spot of the grid
  //      the neighbour its water runs on to, filling any hollow it meets up to its lip, and so how much ground drains
  //      through each spot (the flow grows downstream as the land around drains into the river)
  //   3. the spring's water follows that way down to the lake (or off the map's edge), smoothed into a curve
  //   4. the channel: worn along its course by the water (transport-limited stream power: the water takes ground from
  //      the rises and drops it in the hollows, the more the more water runs there), so it cuts down through the rises
  //      in its way and settles to a fall that is steep by the spring and gentle where more water runs, then is kept
  //      at least a little below its banks and never rising downstream
  // Returns the course as a line (see line) with, every point along it (one unit apart), the water's surface (ws),
  // the depth in the middle (dep) and the half width (hw); the spring with its pool; and where it ends (lake: true
  // when it runs into the lake, else off the map's edge).
  makeRiver() {
    const s = this.seed, m = this.map, base = this.base, yard = this.yard, G = ROUTE;
    const nx = Math.floor((m.x1 - m.x0) / G) + 1, nz = Math.floor((m.z1 - m.z0) / G) + 1, N = nx * nz;
    const e = new Float32Array(N), way = new Uint8Array(N), hard = new Float32Array(N), rs = subSeed(s, 'river ground');
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const x = m.x0 + i * G, z = m.z0 + j * G, k = j * nx + i;
      let v = this.land(x, z) + (fbm(x / 9, z / 9, rs) - 0.5) * 0.6;
      // the yard stays dry: walled off, with the ground round it leaning gently away (so the water keeps its distance
      // without running along the wall)
      const yd = Math.max(Math.abs(x), Math.abs(z)) - yard;
      if (yd < 10) v += 60; else if (yd < 30) v += (30 - yd) * 0.03;
      if (this.trackNear(x, z, 1) > 0.5) v += 0.35;
      e[k] = v;
      hard[k] = 0.15 + 2 * vnoise(x / 6, z / 6, rs + 3) ** 2;
      if (this.lakeAt(x, z) < 0.9) way[k] = 1;
      else if (i === 0 || j === 0 || i === nx - 1 || j === nz - 1) way[k] = 2;
    }
    // 2. the priority flood: from the ways out (the lake lowest of all), always on from the lowest spot reached so far
    const F = new Float32Array(N), to = new Int32Array(N).fill(-1), order = new Int32Array(N), heap = new Heap(N, F);
    for (let k = 0; k < N; k++) if (way[k]) { F[k] = way[k] === 1 ? L - 1 : e[k]; to[k] = k; heap.push(k); }
    let no = 0;
    while (heap.n) {
      const c = heap.pop(), ci = c % nx, cj = (c / nx) | 0;
      order[no++] = c;
      for (let d = 0; d < 8; d++) {
        const ii = ci + DI8[d], jj = cj + DJ8[d];
        if (ii < 0 || jj < 0 || ii >= nx || jj >= nz) continue;
        const k = jj * nx + ii;
        if (to[k] >= 0) continue;
        // (across a filled hollow the water takes the way of least resistance through soft and hard ground, not a
        // straight line: each step costs a little, more on hard ground)
        to[k] = c; F[k] = Math.max(e[k], F[c] + 2e-3 * DL8[d] * hard[k]);
        heap.push(k);
      }
    }
    const A = new Float32Array(N).fill(1);   // ground draining through each spot (grid cells)
    for (let q = no - 1; q >= 0; q--) { const c = order[q]; if (to[c] !== c) A[to[c]] += A[c]; }
    // 3. the spring: a random way round the mountain's southern side, at a random height on its apron, clear of the
    // tracks, the yard and the map's edge
    const rsp = rng(s, 'spring'), mt = this.mt;
    let sx = mt.x - 22, sz = mt.z + 24, up = SPRING.up[0];
    for (let tries = 0; tries < 40; tries++) {
      const ang = (0.12 + rsp() * 0.76) * Math.PI, u = SPRING.up[0] + rsp() * (SPRING.up[1] - SPRING.up[0]);
      let ok = false;
      for (let d = mt.mid; d < mt.rim + 8; d += 0.5) {
        const x = mt.x + Math.cos(ang) * d * mt.sx, z = mt.z + Math.sin(ang) * d;
        if (this.land(x, z) - base > u) continue;
        ok = this.trackNear(x, z, 9) < 0.02 && Math.max(Math.abs(x), Math.abs(z)) > yard + 10 && x > m.x0 + 14 && x < m.x1 - 14 && z > m.z0 + 14;
        if (ok) { sx = x; sz = z; up = u; }
        break;
      }
      if (ok) break;
    }
    const cellOf = (x, z) => clamp(Math.round((z - m.z0) / G), 0, nz - 1) * nx + clamp(Math.round((x - m.x0) / G), 0, nx - 1);
    let c = cellOf(sx, sz);
    let path = [[sx, sz]];
    for (let guard = 0; guard < N && to[c] !== c; guard++) { c = to[c]; path.push([m.x0 + (c % nx) * G, m.z0 + ((c / nx) | 0) * G]); }
    const lake = way[c] === 1;
    // smoothed into a curve (corners cut three times over), then a point every unit along it, to just inside the lake
    for (let it = 0; it < 3; it++) {
      const o = [path[0]];
      for (let k = 0; k + 1 < path.length; k++) {
        const [ax, az] = path[k], [bx, bz] = path[k + 1];
        o.push([ax * 0.75 + bx * 0.25, az * 0.75 + bz * 0.25], [ax * 0.25 + bx * 0.75, az * 0.25 + bz * 0.75]);
      }
      o.push(path[path.length - 1]);
      path = o;
    }
    // a point every unit along it, and then the bends: running water wears the outside of every bend and builds up
    // the inside, so a channel never stays straight. Each stretch swings a little to one side and back (a slow
    // wander from the seed, none at the spring and the mouth, and never toward the yard)
    let P = resample(path);
    const total = P.length, rb = subSeed(s, 'river bends'), sw = 3 + rng(s, 'river swing')() * 2.5;
    path = P.map(([x, z], k) => {
      const a = P[Math.max(0, k - 3)], c2 = P[Math.min(total - 1, k + 3)], tx = c2[0] - a[0], tz = c2[1] - a[1], tl = Math.hypot(tx, tz) || 1;
      let off = (vnoise(k / 19, 0.5, rb) - 0.5) * 2 * sw + (vnoise(k / 8, 3.5, rb) - 0.5) * 1.6;
      off *= smooth(k / 14) * smooth((total - 1 - k) / 14);
      const nx2 = x - tz / tl * off, nz2 = z + tx / tl * off;
      if (Math.max(Math.abs(nx2), Math.abs(nz2)) < Math.max(Math.abs(x), Math.abs(z))) off = 0;
      return [x - tz / tl * off, z + tx / tl * off];
    });
    P = resample(path);
    if (lake) { const k = P.findIndex((p) => this.lakeAt(p[0], p[1]) < 0.86); if (k > 1) P.length = k + 1; }
    const n = P.length;
    // 4. the channel along it: the ground (a little smoothed), the water running there (the spring's own, and the
    // ground draining in), and the bed worn into grade
    const g = new Float64Array(n), q = new Float64Array(n);
    for (let k = 0; k < n; k++) { g[k] = this.land(P[k][0], P[k][1]); q[k] = Math.max(k ? q[k - 1] : 0, A[cellOf(P[k][0], P[k][1])]); }
    const gs = new Float64Array(n);
    for (let k = 0; k < n; k++) { let a = 0, b = 0; for (let t = Math.max(0, k - 3); t <= Math.min(n - 1, k + 3); t++) { a += g[t]; b++; } gs[k] = a / b; }
    const head = base + up - SPRING.depth, end = lake ? L - RIVER_D[1] : gs[n - 1] - 0.5;
    const kap = new Float64Array(n);
    const qEnd = q[n - 1];
    for (let k = 0; k < n; k++) kap[k] = 1 + 3 * Math.sqrt(q[k] / qEnd);    // how much ground the water can move: more where more water runs
    const b = Float64Array.from(gs);
    b[0] = head; b[n - 1] = end;
    // implicit steps of the transport (a tridiagonal solve each step: steady however long the step)
    const lo = new Float64Array(n), di = new Float64Array(n), hi = new Float64Array(n), rhs = new Float64Array(n);
    for (let st = 0; st < ERODE_T; st++) {
      for (let k = 1; k < n - 1; k++) {
        const kl = 0.5 * (kap[k - 1] + kap[k]) * ERODE_K, kr = 0.5 * (kap[k] + kap[k + 1]) * ERODE_K;
        lo[k] = -kl; hi[k] = -kr; di[k] = 1 + kl + kr; rhs[k] = b[k];
      }
      lo[0] = 0; hi[0] = 0; di[0] = 1; rhs[0] = head; lo[n - 1] = 0; hi[n - 1] = 0; di[n - 1] = 1; rhs[n - 1] = end;
      for (let k = 1; k < n; k++) { const w = lo[k] / di[k - 1]; di[k] -= w * hi[k - 1]; rhs[k] -= w * rhs[k - 1]; }
      b[n - 1] = rhs[n - 1] / di[n - 1];
      for (let k = n - 2; k >= 0; k--) b[k] = (rhs[k] - hi[k] * b[k + 1]) / di[k];
      // the water drops some of what it carries in the hollows it fills on its way (the deposition the steps above
      // leave out): the bed in a hollow comes part way back up toward its lip
      let load = 0;
      for (let k = 1; k < n - 1; k++) {
        const was = gs[k];
        if (b[k] < was) load += (was - b[k]) * 0.002;
        const lip = Math.min(b[k - 1], b[k + 1]);
        if (b[k] < lip && load > 0) { const f = Math.min(load, (lip - b[k]) * ERODE_DEP); b[k] += f; load -= f; }
      }
    }
    // kept a little below its banks everywhere, and worn on down to a smooth fall that never rises downstream and
    // never flattens out: the lowest bent-up line under it (its lower hull), steep by the spring and gentle below
    const ws = new Float64Array(n), dep = new Float64Array(n), hw = new Float64Array(n), rw = rng(s, 'river width');
    for (let k = 0; k < n; k++) b[k] = Math.min(b[k], gs[k] - 0.3);
    b[0] = Math.min(b[0], head);
    const hull = [];
    for (let k = 0; k < n; k++) {
      while (hull.length > 1) {
        const a = hull[hull.length - 2], c = hull[hull.length - 1];
        if ((c - a) * (b[k] - b[a]) - (b[c] - b[a]) * (k - a) > 0) break;
        hull.pop();
      }
      hull.push(k);
    }
    for (let h = 0; h + 1 < hull.length; h++) {
      const a = hull[h], c = hull[h + 1];
      for (let k = a + 1; k < c; k++) b[k] = b[a] + (b[c] - b[a]) * (k - a) / (c - a);
    }
    for (let k = 1; k < n; k++) b[k] = Math.min(b[k], b[k - 1] - 0.0008);
    let wob = rw() * 6;
    for (let k = 0; k < n; k++) {
      const a = Math.max(0, k - 4), c2 = Math.min(n - 1, k + 4), sl = (b[a] - b[c2]) / Math.max(1, c2 - a);
      const t = smooth((sl - 0.004) / 0.02);
      wob += 0.08;
      dep[k] = lerp(RIVER_D[1], RIVER_D[0], t);
      hw[k] = lerp(RIVER_HW[1], RIVER_HW[0], t) * (0.9 + 0.2 * vnoise(wob, 0.5, rs + 5));
      ws[k] = Math.max(L, b[k] + dep[k]);
    }
    for (let k = 1; k < n; k++) ws[k] = Math.min(ws[k], ws[k - 1]);
    for (let k = 0; k < n; k++) { ws[k] = Math.max(ws[k], L); dep[k] = Math.max(dep[k], ws[k] - b[k]); }
    const R = bucket(line(P, RIVER_HW[1] + 16), 8);
    R.ws = ws; R.dep = dep; R.hw = hw; R.lake = lake; R.flow = SPRING_Q;
    R.spring = { x: sx, z: sz, r: SPRING.r, depth: SPRING.depth, ws: ws[0] };
    return R;
  }

  // the river at (x, z): how far from its middle line (d), and there its water's surface (ws), its depth in the middle
  // (dep) and its half width (hw). Shared: read it before asking again.
  riverAt(x, z) {
    const R = this.river, o = this._rv;
    nearest(R, x, z, this._n);
    o.d = this._n[0];
    if (o.d >= 1e8) { o.ws = L; o.hw = RIVER_HW[0]; o.dep = 0; return o; }
    const t = clamp(this._n[1], 0, R.ws.length - 1), k = Math.min(R.ws.length - 2, t | 0), f = t - k;
    o.ws = lerp(R.ws[k], R.ws[k + 1], f); o.hw = lerp(R.hw[k], R.hw[k + 1], f); o.dep = lerp(R.dep[k], R.dep[k + 1], f);
    return o;
  }

  // how far (x, z) is from the river's middle line (ambience.js: the brook's sound)
  riverDist(x, z) { return nearest(this.river, x, z, this._n)[0]; }
  // how much each area (index B) a spot belongs to, into w (sums to 1)
  weights(x, z, w = this._w) {
    const s = this.seed;
    // a gentle warp, so the borders wander instead of being round
    const wx = x + (vnoise(x / 23, z / 23, s + 41) - 0.5) * 16, wz = z + (vnoise(x / 23, z / 23, s + 43) - 0.5) * 16;
    let sum = 0;
    for (let q = 1; q < NB; q++) {
      const b = this.biomes[q];
      const d = Math.hypot(wx - b.x, wz - b.z) / b.r;
      const v = 1 - smooth((d - 0.5) / 0.55);
      w[q] = v; sum += v;
    }
    w[0] = Math.max(0, 1 - sum);
    sum += w[0];
    for (let q = 0; q < NB; q++) w[q] /= sum;
    return w;
  }

  // the canyon's mesas: 0 on the floor, 1 on top (sheer walls between), with the track's way through kept clear
  mesa(x, z) {
    const s = this.seed;
    const n = fbm(x / 15, z / 15, s + 61);
    const p = smooth((n - 0.49) / 0.04) * 0.7 + smooth((n - 0.62) / 0.035) * 0.3;
    // the track runs along the canyon floor: no mesa within reach of it
    if (!this.tracks) return 0;   // (while the tracks are laid out: they run along the canyon floor)
    const t = this.trackNear(x, z, 9);
    return p * (1 - t);
  }
  // 1 on a track (or within `extra` of its edge), fading out beyond
  trackNear(x, z, extra) {
    let best = 0;
    for (const T of this.tracks) {
      nearest(T, x, z, this._n);
      const d = Math.min(this._n[0], Math.hypot(x - T.end[0], z - T.end[1]) - PAD_R + TRACK_HW);
      const v = 1 - smooth((d - TRACK_HW - extra * 0.4) / (extra * 0.6 + 0.01));
      if (v > best) best = v;
    }
    return best;
  }

  // each area's own height (above or below the yard's level) at (x, z)
  biomeHeight(q, x, z) {
    const s = this.seed;
    switch (q) {
      case B.MEADOW: return (fbm(x / 26, z / 26, s + 3) - 0.5) * 0.7 + (vnoise(x / 7, z / 7, s + 4) - 0.5) * 0.12;
      case B.FOREST: return 0.9 + (fbm(x / 19, z / 19, s + 5) - 0.5) * 2.6;
      case B.JUNGLE: return 0.7 + (fbm(x / 14, z / 14, s + 7) - 0.5) * 2.6;
      case B.MOUNTAIN: return this.mountain(x, z);
      case B.CANYON: return 0.25 + this.mesa(x, z) * 5.2 + (vnoise(x / 6, z / 6, s + 11) - 0.5) * 0.25;
      case B.DESERT: {
        const warp = vnoise(x / 21, z / 21, s + 13) * 5;
        const ph = (x * 0.8 + z * 0.6) / 5.2 + warp;
        const ridge = 0.5 + 0.5 * Math.sin(ph) + 0.18 * Math.sin(ph * 2 + 1.3);
        return 0.5 + 1.25 * ridge * (0.55 + 0.45 * vnoise(x / 17, z / 17, s + 14));
      }
      case B.BEACH: return 0.15 + (vnoise(x / 13, z / 13, s + 15) - 0.5) * 0.4;
      case B.SWAMP: return L - this.base + 0.22 + (vnoise(x / 6, z / 6, s + 16) - 0.5) * 0.1;
    }
    return 0;
  }

  // the mountain range's height above the yard at (x, z) (see MT and PEAKS). Also leaves in this._peak how far into
  // the nearest peak's foot the spot is (0 at the foot, 1 at the summit, below 0 outside), for the scree and rock
  mountain(x, z) {
    const s = this.seed, MT = this.mt;
    // the snowfield: a gentle apron up from the rim, then a gentle rise to the middle
    const d = Math.hypot((x - MT.x) / MT.sx, z - MT.z);
    const a = smooth((MT.rim - d) / (MT.rim - MT.mid));
    let h = MT.apron * a + MT.top * smooth((MT.mid - d) / 10) + (fbm(x / 12, z / 12, s + 9) - 0.5) * 0.8 * a;
    // the peaks: each a steep cone whose reach varies round it (by direction, so there is no seam), which makes spurs
    // and gullies run down from the summit; the tallest of them wins where they meet, so saddles lie between them
    let pk = 0, near = -9;
    for (const P of this.peaks) {
      const dx = (x - P.x) / P.sx, dz = z - P.z, r = Math.hypot(dx, dz) + 1e-6;
      const ux = dx / r, uz = dz / r;
      const reach = P.r * (0.74 + 0.4 * vnoise(ux * 1.7 + P.k, uz * 1.7 - P.k, s + 90) + 0.1 * vnoise(ux * 4 + P.k, uz * 4, s + 91));
      const t = 1 - r / reach;
      if (t > near) near = t;
      if (t <= 0) continue;
      // chunky faces: ridged noise cuts gullies, stronger toward the foot where the faces are tallest
      const rid = 1 - Math.abs(vnoise(x / 4.5, z / 4.5, s + 92) * 2 - 1);
      const v = P.h * Math.pow(t, 1.2) * (0.9 + 0.2 * rid) + (vnoise(x / 2.2, z / 2.2, s + 93) - 0.5) * 1.2 * smooth(t * 4);
      if (v > pk) pk = v;
    }
    this._peak = near;
    return h + pk;
  }

  // the land before the water and the tracks are cut into it (and the yard levelled)
  land(x, z) {
    const w = this.weights(x, z);
    let h = this.base;
    for (let q = 0; q < NB; q++) if (w[q] > 1e-4) h += w[q] * this.biomeHeight(q, x, z);
    // a soft rim of hills round the edge of the map
    const m = this.map, e = Math.min(x - m.x0, m.x1 - x, z - m.z0, m.z1 - z);
    if (e < 12) { const t = 1 - e / 12; h += 2.4 * t * t; }
    return h;
  }

  // how far outside the lake's shore (x, z) is, in world units (negative inside), and the depth fraction inside
  lakeAt(x, z) {
    const K = this.lake, dx = (x - K.x) / K.rx, dz = (z - K.z) / K.rz, th = Math.atan2(dz, dx);
    const d = Math.hypot(dx, dz) / (1 + 0.08 * Math.sin(3 * th + K.k1) + 0.05 * Math.sin(5 * th + K.k2));
    return d;
  }

  // Everything at a spot. out: { h, rock, g, u, wet, shore, pack, water, b (main area), track, river }
  // slope: how steep the land is there (for snow and bare rock); heightOnly: stop once out.h is known
  // the yard's stockpile at (x, z), if any: its height above the yard there in out.h, its kind in out.p (null: none)
  pileAt(x, z, out) {
    for (const p of this.piles) {
      const dx = x - p.x, dz = z - p.z, d2 = dx * dx + dz * dz;
      if (d2 >= p.r * p.r * 1.3) continue;
      // a slightly lumpy foot (no perfect circle) and a rounded top, like a heap dumped load by load
      const a = Math.atan2(dz, dx), R = p.r * (1 + 0.07 * Math.sin(a * 3 + p.x) + 0.04 * Math.sin(a * 5 + p.z));
      const c = p.slope * (R - Math.sqrt(d2));
      if (c <= 0) continue;
      const k = p.top * 0.18;   // the rounded top: the last bit of the cone eased flat
      out.h = c > p.top - k ? p.top - k + k * (1 - Math.exp(-(c - p.top + k) / k)) : c;
      out.p = p;
      return out;
    }
    out.p = null;
    return out;
  }

  sample(x, z, out, slope = 0, heightOnly = false) {
    const base = this.base, s = this.seed, w = this.weights(x, z);
    this._peak = -9;   // (the mountain's height sets it, where the mountain reaches)
    let h = this.base;
    for (let q = 0; q < NB; q++) if (w[q] > 1e-4) h += w[q] * this.biomeHeight(q, x, z);
    const m = this.map, e = Math.min(x - m.x0, m.x1 - x, z - m.z0, m.z1 - z);
    if (e < 12) { const t = 1 - e / 12; h += 2.4 * t * t; }

    // the tracks: the land eased toward each track's gentle profile
    let tr = 0, trH = h, trD = 1e9;
    for (const T of this.tracks) {
      nearest(T, x, z, this._n);
      let d = this._n[0], sAlong = this._n[1];
      const dp = Math.hypot(x - T.end[0], z - T.end[1]);
      if (dp < PAD_R + TRACK_FADE && dp - PAD_R + TRACK_HW < d) { d = Math.max(0, dp - PAD_R + TRACK_HW); sAlong = T.len[T.len.length - 1]; }
      if (d >= TRACK_HW + TRACK_FADE) continue;
      const v = 1 - smooth((d - TRACK_HW) / TRACK_FADE);
      if (v > tr) {
        // the profile at the nearest point
        const Ls = T.len, P = T.prof;
        let k = 0;
        while (k < Ls.length - 2 && Ls[k + 1] < sAlong) k++;
        const f = Ls[k + 1] > Ls[k] ? clamp((sAlong - Ls[k]) / (Ls[k + 1] - Ls[k]), 0, 1) : 0;
        tr = v; trH = lerp(P[k], P[k + 1], f);
      }
      if (d < trD) trD = d;
    }
    if (tr > 0) h = lerp(h, trH, tr);

    // the water: the river (shallow fords where a track crosses) and its spring's pool, each cut below its own water
    // surface, then the lake and the swamp's puddles at the lake's level
    const rv = this.riverAt(x, z), dr = rv.d, rws = rv.ws, ford = 1 - smooth((trD - TRACK_HW) / 3);
    const rDepth = lerp(rv.dep, 0.1, ford), hw = rv.hw * (1 + 0.15 * ford);
    const eb = dr - hw;   // past the water's edge: a low damp bank, then the valley side (no reach past VALLEY)
    const riverBed = eb < 0 ? rws - rDepth * (1 - (dr / hw) * (dr / hw)) : rws + 0.05 + (eb < 3 ? eb * 0.08 : 0.24 + (eb - 3) * 0.22);
    const SP = this.river.spring, dpd = Math.hypot(x - SP.x, z - SP.z);
    const poolBed = dpd < SP.r ? SP.ws - SP.depth * (1 - (dpd / SP.r) ** 2) : SP.ws + 0.05 + (dpd - SP.r) * 0.2;
    const K = this.lake, ld = this.lakeAt(x, z), lr = (K.rx + K.rz) / 2;
    const lakeBed = ld < 1 ? L - K.depth * (1 - ld * ld) : L + 0.04 + (ld - 1) * lr * 0.085;
    const dry = h;
    if (riverBed < h) h = riverBed + (h - riverBed) * smooth((riverBed - rws - VALLEY) / 2);
    if (poolBed < h) h = poolBed + (h - poolBed) * smooth((poolBed - SP.ws - VALLEY) / 2);
    if (lakeBed < h) h = lakeBed + (h - lakeBed) * smooth((lakeBed - L - VALLEY) / 2);
    // the swamp: low flat mud, standing puddles in the hollows
    const ws = w[B.SWAMP];
    let puddle = 0;
    if (ws > 0.05) {
      const pn = fbm(x / 9, z / 9, s + 71);
      puddle = smooth((pn - 0.52) / 0.16);
      const target = L + 0.14 + (vnoise(x / 5, z / 5, s + 72) - 0.5) * 0.08 - 0.32 * puddle;
      h = lerp(h, Math.min(h, target), smooth(ws * 1.6));
    }
    // the banks: beside the river (and round its spring's pool) the ground stands at least a little above its water,
    // so it keeps to its channel (above the lake's level only: at its mouth it runs into the lake)
    const inPool = dpd < SP.r, up = smooth((rws - L) / 0.08);
    if (up > 0 && eb >= 0 && dr < hw + LEVEE && !inPool) h = Math.max(h, lerp(h, rws + 0.05 + eb * 0.06, up));
    if (!inPool && dpd < SP.r + LEVEE && eb >= 0) h = Math.max(h, SP.ws + 0.05 + (dpd - SP.r) * 0.06);
    // each spot's water surface: the river's (and its pool's) beside them, the lake's level everywhere else
    out.ws = inPool || dpd < SP.r + LEVEE ? SP.ws : dr < hw + LEVEE ? rws : L;
    // the yard: dead level
    const yd = 1 - smooth((Math.max(Math.abs(x), Math.abs(z)) - this.yard) / 6);
    h = h + (base - h) * yd;
    const pile = yd > 0.99 ? this.pileAt(x, z, this._pile).p : null;
    if (pile) h += this._pile.h;
    h = Math.max(1.2, h);
    out.h = h;
    if (heightOnly) return out;

    // ---- the ground ----
    let b = 0, bw = 0;
    for (let q = 0; q < NB; q++) if (w[q] > bw) { bw = w[q]; b = q; }
    out.b = b; out.track = trD; out.river = dr;
    out.water = h < out.ws - 0.002;
    let g = G.GRASS, u = G.SOIL, wet = 0.08, shore = 0, pack = 128, depth = 8;   // depth: loose ground over the rock
    const rag = (vnoise(x / 3, z / 3, s + 81) - 0.5);   // ragged borders
    const lakeOut = (ld - 1) * lr;                       // world units from the lake shore (negative in it)
    if (yd > 0.5 + rag * 0.3) { g = G.GRAVEL; u = G.GRAVEL; wet = 0; pack = 190;
      // a stockpile: loose, dry, its own kind all through (the yard's gravel under it)
      if (pile && this._pile.h > 0.03) { g = pile.kind; u = pile.kind; pack = 20; }
    }
    else if (out.water) {
      // (the lake and the puddles hold their level, 255; the river and its pool run, 254: always wet, never drained)
      wet = 1; shore = out.ws > L + 0.01 ? 254 : 255;
      if (dr < hw + 0.5) { g = G.GRAVEL; u = G.GRAVEL; }
      else if (ld < 1.02) { g = G.SAND; u = G.SAND; }
      else if (dpd < SP.r + 0.5) { g = G.GRAVEL; u = G.GRAVEL; }
      else { g = G.MUD; u = G.MUD; }
    } else if (trD < TRACK_HW - 0.3 + rag * 1.2) { g = G.SOIL; u = G.SOIL; pack = 215; wet = 0.05; }
    else if (lakeOut < 7 + rag * 3) {
      g = G.SAND; u = G.SAND; wet = 0.85 * (1 - smooth(lakeOut / 3.2)); pack = 140;
      if (wet > 0.04) shore = Math.round(wet * 254);
    } else if (dr < hw + 1.4 + rag) {
      g = dr < hw + 0.7 ? G.SAND : G.SOIL; u = G.SOIL; wet = 0.55 * (1 - smooth((dr - hw) / 1.6)); shore = Math.round(wet * 254);
    } else if (dpd < SP.r + 1.6 + rag) { g = G.GRAVEL; u = G.GRAVEL; wet = 0.3; }
    else if (slope > 0.55 + rag * 0.1 && Math.max(w[B.MOUNTAIN], w[B.CANYON]) > 0.02) {
      // a steep face near the mountain or the canyon is bare rock, whichever area it leans to; the mountain's highest
      // faces wear a snow cap, held like the rock it lies on (too steep to drive or slide)
      g = u = w[B.CANYON] > w[B.MOUNTAIN] ? G.RED : dry - base > CAP_UP + rag * 4 ? G.SNOW : G.ROCK; depth = 0; wet = 0;
    } else {
      switch (b) {
        case B.MEADOW:
          if (vnoise(x / 4, z / 4, s + 82) > 0.86) { g = G.SOIL; u = G.SOIL; }
          break;
        case B.FOREST:
          wet = 0.2;
          if (vnoise(x / 3.5, z / 3.5, s + 83) > 0.8) { g = G.SOIL; u = G.SOIL; }
          break;
        case B.JUNGLE:
          wet = 0.45;
          if (vnoise(x / 3, z / 3, s + 84) > 0.74) { g = G.SOIL; u = G.SOIL; }
          break;
        case B.MOUNTAIN: {
          // the snow line: one clean edge round the snowfield that only wobbles gently (no speckled border), deep snow
          // over the rock above it, a band of gravel scree below it, then the meadow's grass with a few gravel fans
          const up = dry - base, line = SNOW_UP + (vnoise(x / 11, z / 11, s + 87) - 0.5) * 1.4;
          if (slope > 0.62 + rag * 0.2) { g = G.ROCK; u = G.ROCK; depth = 0; }
          else if (up > line) {
            g = G.SNOW; u = G.ROCK; depth = 1; wet = 0.1;
            // grey scree fans spill onto the snow at the foot of the peaks' faces
            if (this._peak > -0.14 && vnoise(x / 2.6, z / 2.6, s + 88) > 0.56) { g = G.GRAVEL; depth = 0.6; wet = 0; }
          } else if (up > line - SCREE + rag * 0.5) { g = G.GRAVEL; u = G.ROCK; depth = 0.6; wet = 0; }
          else if (vnoise(x / 5, z / 5, s + 89) > 0.74) { g = G.GRAVEL; u = G.SOIL; depth = 2; }
          else { g = G.GRASS; u = G.SOIL; depth = 2; }
          break;
        }
        case B.CANYON: {
          const ms = this.mesa(x, z);
          if (ms > 0.015 || slope > 0.45) { g = G.RED; u = G.RED; depth = 0; }
          else if (vnoise(x / 5, z / 5, s + 85) > 0.68) { g = G.SAND; u = G.RED; depth = 0.4; }
          else { g = G.RED; u = G.RED; depth = 0.45; }
          wet = 0;
          break;
        }
        case B.DESERT: g = G.SAND; u = G.SAND; wet = 0; break;
        case B.BEACH: if (lakeOut < 13 + rag * 4) { g = G.SAND; u = G.SAND; wet = 0.04; } break;
        case B.SWAMP:
          wet = 0.8; shore = Math.round(0.7 * 254);
          if (puddle < 0.05 && vnoise(x / 3, z / 3, s + 86) > 0.7) { g = G.GRASS; u = G.GREYCLAY; }
          else if (puddle < 0.15 && vnoise(x / 4.5, z / 4.5, s + 94) > 0.68) { g = G.GREYCLAY; u = G.GREYCLAY; }
          else { g = G.MUD; u = vnoise(x / 5, z / 5, s + 95) > 0.55 ? G.GREYCLAY : G.MUD; }
          break;
      }
    }
    // the grass by the water drinks from it: a damp, lush green strip along the river's banks and round the lake (the
    // least moisture it keeps, as on the beach, so it stays that way)
    if (g === G.GRASS && !out.water) {
      const near = Math.min(dr - hw - 1.4, lakeOut - 7) - rag;
      if (near < BANK_GREEN) { wet = Math.max(wet, 0.5 * (1 - smooth(near / BANK_GREEN))); shore = Math.max(shore, Math.round(wet * 254)); }
    }
    // a rock layer under the mountain and the canyon (rock holds any slope; loose ground on top slumps as usual)
    const wr = Math.max(w[B.MOUNTAIN], w[B.CANYON]);
    out.rock = depth === 0 ? h : Math.max(0, h - lerp(8, depth, smooth(wr * 1.8)));
    if (shore === 254 && g === G.GRAVEL) out.rock = Math.max(out.rock, h - BED_ARMOUR);   // the river's cobble bed (BED_ARMOUR)
    out.g = g; out.u = u; out.wet = wet; out.shore = shore; out.pack = pack;
    return out;
  }
}
