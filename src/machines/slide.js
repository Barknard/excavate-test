// Row 102 (vehicles 2): a tipped load slides out in stages, and a top-hinged tailgate swings on its own.
//
// A load in a steel bed holds until the bed is steeper than the load can cling at (its friction on steel, about 0.7 of
// its own friction angle, plus its stickiness), then a slab of it breaks loose and slides out over the tailgate in a
// rush, the rest settles and holds a moment, and the next slab goes. How it goes is read from the material table
// (materials.js, the same numbers the ground uses), so each load leaves its own way: dry sand starts early and runs
// out in many small surges with a trickle between, damp sand clings longer, clay hangs on steep and drops in two or
// three big lumps, soaked sand slides out early.
//   breakAngle(mat, moist)            the bed angle (radians) where that load starts to slide
//   slideStep(S, dt, tilt, mat, moist, load, cap)
//                                     S: the machine's own state ({} to start). Returns how much (volume) leaves this
//                                     frame. S.rush is 0..1 while a slab is sliding (for the tailgate and the heap).
//   gateStep(G, dt, tilt, rush, K, nose)
//                                     a top-hinged gate: hangs plumb (its angle to the bed follows the bed's angle to
//                                     level: the tilt, plus nose, how far the truck itself stands nose up on a slope),
//                                     kicked open further while a slab rushes out, swings and settles. G: its state ({}
//                                     to start); returns its angle to the bed (radians, opening outward).
// (row 106: on a slope the load feels the bed's angle to level, not to the truck: slideStep takes tilt + nose too, so a
// truck tipping with its tail downhill lets its load go sooner, and one tail uphill holds it longer)
// Data: SLIDE below (one place; a truck may override parts in its spec.slide).
import { GROUND } from '../materials.js';
const clamp = (x,lo,hi) => Math.max(lo,Math.min(hi,x));

export const SLIDE = {
  steel: 0.7,        // the load's friction on a steel bed, a share of its own (tan of its friction angle)
  stick: 0.08,       // radians more per metre of its cohesion height (hc): sticky loads cling steeper
  maxBreak: 0.8,     // every load goes by this angle (radians, about 46 degrees), however sticky
  slab: 1.5,         // a slab is chunk^slab of what is left (chunk: materials.js, sand 0.42 -> 0.27, clay 0.85 -> 0.78)
  dur: [0.4, 0.6],   // a slab slides out in dur[0] + dur[1] * its share, seconds
  rest: [0.25, 0.05, 1.2],   // and the rest holds rest[0] + rest[1] * coh seconds (at most rest[2]) before the next goes
  trickle: 0.04,     // between slabs, a loose load (coh under 3) trickles off the top: this share of a full bed a second
  last: 0.08,        // under this share of a full bed, the last of it goes in one
  gate: { freq: 1.1, damp: 0.4, push: 0.35, max: 1.45 },   // the tailgate: swing (Hz), damping, kicked open by a rush (radians), most it opens
};

const byWet = (g, k, m) => {
  const a = g[k], p = g.mPeak || 0.5;
  m = Math.min(1,m/g.mMax);
  return m <= p ? a[0] + (a[1] - a[0]) * (m / p) : a[1] + (a[2] - a[1]) * Math.min(1, (m - p) / Math.max(1e-3, 1 - p));
};
export function breakAngle(mat, moist, K = SLIDE) {
  const g = GROUND[mat | 0] || GROUND[0];
  const phi = byWet(g, 'phi', clamp(moist || 0, 0, 1)) * Math.PI / 180, hc = byWet(g, 'hc', clamp(moist || 0, 0, 1));
  return Math.min(K.maxBreak, Math.atan(K.steel * Math.tan(phi)) + K.stick * hc);
}

export function slideStep(S, dt, tilt, mat, moist, load, cap, K = SLIDE) {
  if (!(load > 0)) { S.rush = 0; S.left = 0; return 0; }
  const g = GROUND[mat | 0] || GROUND[0];
  S.rush = S.left > 0 ? S.rush : 0;
  if (S.left > 0) {
    // a slab sliding: out at a steady rush until it has gone
    const v = Math.min(S.left, S.rate * dt, load);
    S.left -= v;
    if (S.left <= 1e-6) { S.left = 0; S.rush = 0; S.hold = K.rest[0] + Math.min(K.rest[2] - K.rest[0], K.rest[1] * g.coh); }
    return v;
  }
  if (tilt < breakAngle(mat, moist, K)) { S.hold = 0; return 0; }
  S.hold = (S.hold || 0) - dt;
  if (S.hold > 0) return g.coh < 3 ? Math.min(load, K.trickle * cap * dt) : 0;
  // the next slab breaks loose
  const share = load < K.last * cap ? 1 : Math.pow(g.chunk, K.slab);
  const dur = K.dur[0] + K.dur[1] * share;
  S.left = share * load; S.rate = S.left / dur; S.rush = 1; S.slabs = (S.slabs || 0) + 1;
  return 0;
}

export function gateStep(G, dt, tilt, rush, K = SLIDE.gate, nose = 0) {
  if (tilt < 0.02 && !(G.a > 0.02)) { G.a = 0; G.v = 0; return 0; }   // down and latched
  const w = 2 * Math.PI * K.freq, want = Math.max(0, tilt + nose) + K.push * (rush || 0);
  const n = Math.max(1, Math.ceil(dt / 0.01)), h = dt / n;
  G.a = G.a || 0; G.v = G.v || 0;
  for (let i = 0; i < n; i++) {
    G.v += (w * w * (want - G.a) - 2 * K.damp * w * G.v) * h; G.a += G.v * h;
    if (G.a < 0) { G.a = 0; if (G.v < 0) G.v = 0; }   // it shuts against the bed
    if (G.a > K.max) { G.a = K.max; if (G.v > 0) G.v = 0; }
  }
  return G.a;
}
