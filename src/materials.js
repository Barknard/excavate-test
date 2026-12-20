import { addPart } from './framework/cargo.js';
// The material table: every kind of ground and everything about how it behaves, in one place. sim.js (slopes, water,
// drying, erosion, slumps), terrain.js and grains.js (colours), travel.js (how machines feel it) and the cement mixer
// all read their numbers from here. check.mjs makes sure every kind has every field before each push.
//
// The four kinds of ground. firm/grip are for the machines (see groundFeel); wetFirm/wetGrip when soaked.
// Row 71, wet ground states (Eddie: soil turns to mud, sand gets dense when damp and soupy when soaked, clay soaks
// slowly to a limit then turns slick): firmK and gripK are firm and grip dry, at its dampest (mPeak) and soaked
// (feelOf runs between them); mMax: the most water it takes in (clay stops at its limit, so the rest stands on top
// and it turns slick); wetName: what it is called soaked; packWet: how readily it packs under a wheel or roller, dry,
// damp and soaked (damp sand and soil pack best, like the compaction test's best moisture; soupy ground won't pack).
// wetFirm and wetGrip are the soaked ends of those, for older readers.
// Angles are resting angles in degrees: dry, at the dampest (mPeak moisture), fully soaked, and under standing water.
// Those are for packed, undisturbed ground (trench walls, rolled roads, sandcastles), which holds steep faces.
// loose: [dry, dampest, soaked] for freshly dumped or poured stuff, the real angle of repose of a heap: dry sand
// about 34, damp sand about 44, soaked sand loses its grip and slumps flatter. A cell between loose and packed
// (pack[]) holds an angle in between, so a dumped load slumps into a cone instead of standing as a tall dome.
// (Dec 17, Eddie: "why do all my mounds look the same?": the gaps are widened a little for a toy, in the real order:
// dry sand a smooth low cone, damp sand steep, soaked sand slumped flat, gravel steep with an uneven stony face and
// stones rolling on past its foot, clay steep and lumpy; tools/world/heaps.mjs dumps a truck load of each and checks it.)
// Row 98 (material-flow-research.md): phi: [dry, damp, soaked] friction angle, the slope a long face of it holds;
// hc: [dry, damp, soaked] cohesion as a height (m), the straight wall undisturbed ground stands (clay a metre and more,
// damp sand a sandcastle's, dry sand and gravel none); jit, jitW: how much the angle varies over the ground's lumps
// (smallest share, and the spread above it): dry sand smooth, clay blocky. Row 100: sink: [dry, damp, soaked] how far
// a loaded tyre sinks (m) into undisturbed ground (Bekker's tests: dry sand some, damp sand firm, soaked sand and wet
// clay deep); rolled ground less, fresh dug ground more (feelOf's sink).
// Water soaking in (Eddie: "water penetration should vary based on compaction and material type"), per paced second
// and slower where the ground is packed (PACK_SOAK): soak: how fast dry loose ground drinks a puddle (less and less as
// it gets wet); hold: how much water (depth) it drinks before it is soaked through; drain: what still seeps on down
// through soaked ground. Gravel drinks fast and drains on, sand drinks fast and drains a little, soil is slower, and
// clay barely drinks at all, so water pools on it. dryRate: how fast it dries in the air; erode: how easily running
// water lifts it.
// Running water and the ground, by kind (from the water and soil research notes: the Hjulstrom curve, Green-Ampt
// soaking and the two stages of drying, compressed for a toy):
//   vc     how fast water must run to start lifting it, x the sand's speed (sim.js W_ERODE_V0): fine sand goes first;
//          clay (held by stickiness), gravel (by its weight) and grassy roots need much faster water, rock hardly moves
//   settle how fast what the water carries of it drops out again where the water slows, x the sand's: gravel drops
//          first (a bar just below a breach; not much faster than sand, or each bar lands as a spike that keeps the
//          slumps busy under the river), sand makes a fan, soil and mud settle slowly and clay stays cloudy and
//          travels far before it lays down a delta. Fine stuff that settles slowly also stays afloat in slower water.
//   psi    how much harder dry ground of it drinks at first (its suction): a puddle on soil or clay shrinks quickly at
//          first and then lingers, on sand and gravel the soaking hardly slows (0: the plain rate all the way)
//   mStage below this moisture its surface has dried and the rest has to wick up from below, so it dries on more and
//          more slowly (sand dries fast on top and stays damp under, clay stays tacky a long time)
// grain: size of its loose grains; col: terrain colours dry, damp, soaked; gcol: the same for loose grains and loads.
import { extendGround } from './framework/earth.js';
import { season } from './season.js';
export const GROUND = [
  { name: 'sand', firm: 0.35, grip: 0.7, wetFirm: 0.22, wetGrip: 0.5,
    firmK: [0.35, 0.6, 0.22], gripK: [0.7, 0.82, 0.5], mMax: 1, wetName: 'soupy', packWet: [0.35, 1.6, 0.2],
    angDry: 36, angDamp: 80, mPeak: 0.55, angSoaked: 34, angSlurry: 14, loose: [32, 42, 16], phi: [33, 42, 28], hc: [0, 0.35, 0], jit: 0.88, jitW: 0.22, sink: [0.08, 0.025, 0.16],
    soak: 0.012, hold: 0.05, drain: 0.0007, dryRate: 1, erode: 1, grain: 1,
    vc: 1, settle: 1, psi: 0.3, mStage: 0.25,
    coh: 2, chunk: 0.42, roll: 0, seep: 1, slump: 0.006, lump: 0.4,
    col: ['#e6c88a', '#b88f54', '#8e6a3c'], gcol: ['#dab979', '#aa8149', '#815e34'] },
  { name: 'soil', firm: 0.55, grip: 0.85, wetFirm: 0.22, wetGrip: 0.38,
    firmK: [0.55, 0.55, 0.22], gripK: [0.85, 0.75, 0.38], mMax: 1, wetName: 'mud', packWet: [0.6, 1.4, 0.3],
    angDry: 50, angDamp: 74, mPeak: 0.5, angSoaked: 34, angSlurry: 18, loose: [34, 41, 24], phi: [34, 39, 22], hc: [0.15, 0.5, 0.05], jit: 0.78, jitW: 0.4, sink: [0.04, 0.05, 0.2],
    soak: 0.005, hold: 0.06, drain: 0.0008, dryRate: 0.55, erode: 0.75, grain: 1.05,
    vc: 1.6, settle: 0.3, psi: 0.6, mStage: 0.45,
    coh: 6, chunk: 0.5, roll: 0, seep: 0.3, slump: 0.025, lump: 1,
    col: ['#7d5a3e', '#563b26', '#382518'], gcol: ['#705036', '#4c3421', '#312014'] },
  { name: 'gravel', firm: 0.85, grip: 0.8, wetFirm: 0.8, wetGrip: 0.75,
    firmK: [0.85, 0.85, 0.8], gripK: [0.8, 0.8, 0.75], mMax: 1, wetName: 'soaked', packWet: [1, 1, 0.8],
    angDry: 41, angDamp: 42, mPeak: 0.5, angSoaked: 41, angSlurry: 36, loose: [39, 40, 37], phi: [39, 40, 37], hc: [0, 0.02, 0], jit: 0.88, jitW: 0.16, sink: [0.02, 0.02, 0.03],
    soak: 0.04, hold: 0.025, drain: 0.045, dryRate: 3, erode: 0.12, grain: 1.35,
    vc: 3, settle: 1.5, psi: 0.1, mStage: 0.1,
    coh: 1.2, chunk: 0.42, roll: 0.28, seep: 3, slump: 0.003, lump: 0.35,
    col: ['#a8a39a', '#86827c', '#6b6863'], gcol: ['#9c978e', '#7c7872', '#625f5a'] },
  { name: 'clay', firm: 0.6, grip: 0.9, wetFirm: 0.32, wetGrip: 0.18,
    firmK: [0.6, 0.55, 0.32], gripK: [0.9, 0.55, 0.18], mMax: 0.72, wetName: 'slick', packWet: [0.5, 1.2, 0.2],
    angDry: 70, angDamp: 78, mPeak: 0.5, angSoaked: 38, angSlurry: 24, loose: [38, 44, 24], phi: [36, 34, 20], hc: [1.5, 2.2, 0.55], jit: 0.78, jitW: 0.4, sink: [0.01, 0.03, 0.3],
    soak: 0.0004, hold: 0.04, drain: 0, dryRate: 0.22, erode: 0.3, grain: 1.1,
    vc: 3, settle: 0.04, psi: 0.85, mStage: 0.6,
    coh: 10, chunk: 0.45, roll: 0, seep: 0.02, slump: 0.04, lump: 1.35,
    col: ['#c45d36', '#963c1f', '#6b2912'], gcol: ['#b8542f', '#89361a', '#60230e'] },
  // Additional materials shared by both maps include snow, mud, grey rock, red rock and grass (a thin skin
  // on soil). Rock and red rock are what the mountain and the canyon are made of (Sand.rock holds their walls up);
  // broken loose they lie like coarse rubble.
  { name: 'snow', firm: 0.45, grip: 0.55, wetFirm: 0.3, wetGrip: 0.38,
    firmK: [0.45, 0.42, 0.3], gripK: [0.55, 0.5, 0.38], mMax: 1, wetName: 'slush', packWet: [0.8, 1.2, 0.4],
    angDry: 40, angDamp: 70, mPeak: 0.5, angSoaked: 32, angSlurry: 18, loose: [35, 48, 28], phi: [34, 36, 26], hc: [0.03, 0.6, 0.04], jit: 0.8, jitW: 0.35, sink: [0.14, 0.1, 0.2],
    soak: 0.01, hold: 0.06, drain: 0.003, dryRate: 0.3, erode: 0.6, grain: 0.95,
    vc: 1.3, settle: 0.8, psi: 0.4, mStage: 0.35,
    coh: 12, chunk: 0.7, roll: 0, seep: 0.3, slump: 0.03, lump: 1.1,
    col: ['#f3f7fb', '#e2eaf2', '#cfdbe8'], gcol: ['#eef3f8', '#dbe4ee', '#c6d3e2'] },
  { name: 'mud', firm: 0.3, grip: 0.5, wetFirm: 0.16, wetGrip: 0.3,
    firmK: [0.3, 0.27, 0.16], gripK: [0.5, 0.45, 0.3], mMax: 1, wetName: 'mud', packWet: [0.5, 0.6, 0.2],
    angDry: 42, angDamp: 40, mPeak: 0.4, angSoaked: 26, angSlurry: 14, loose: [33, 36, 24], phi: [32, 28, 16], hc: [0.25, 0.12, 0.02], jit: 0.75, jitW: 0.4, sink: [0.22, 0.28, 0.35],
    soak: 0.002, hold: 0.05, drain: 0, dryRate: 0.12, erode: 0.9, grain: 1,
    vc: 1.2, settle: 0.12, psi: 0.7, mStage: 0.55,
    coh: 3, chunk: 0.5, roll: 0, seep: 0.05, slump: 0.03, lump: 0.7,
    col: ['#8a6d4f', '#6b5038', '#563e2a'], gcol: ['#7f6347', '#624833', '#4e3826'] },
  { name: 'rock', firm: 1, grip: 0.85, wetFirm: 1, wetGrip: 0.65,
    firmK: [1, 1, 1], gripK: [0.85, 0.8, 0.65], mMax: 1, wetName: 'soaked', packWet: [1, 1, 1],
    angDry: 50, angDamp: 52, mPeak: 0.5, angSoaked: 50, angSlurry: 40, loose: [40, 42, 40], phi: [40, 40, 40], hc: [0.15, 0.15, 0.15], jit: 0.7, jitW: 0.55, sink: [0, 0, 0],
    soak: 0.003, hold: 0.01, drain: 0.003, dryRate: 3, erode: 0.004, grain: 1.6,
    vc: 20, settle: 10, psi: 0.2, mStage: 0.05,
    coh: 4, chunk: 0.5, roll: 0.3, seep: 0, slump: 0, lump: 0.7,
    col: ['#a29d94', '#8e8980', '#7c7870'], gcol: ['#99948a', '#86817a', '#76716a'] },
  { name: 'red rock', firm: 1, grip: 0.85, wetFirm: 1, wetGrip: 0.65,
    firmK: [1, 1, 1], gripK: [0.85, 0.8, 0.65], mMax: 1, wetName: 'soaked', packWet: [1, 1, 1],
    angDry: 50, angDamp: 52, mPeak: 0.5, angSoaked: 50, angSlurry: 40, loose: [40, 42, 40], phi: [40, 40, 40], hc: [0.15, 0.15, 0.15], jit: 0.7, jitW: 0.55, sink: [0, 0, 0],
    soak: 0.003, hold: 0.01, drain: 0.003, dryRate: 3, erode: 0.004, grain: 1.5,
    vc: 20, settle: 10, psi: 0.2, mStage: 0.05,
    coh: 4, chunk: 0.5, roll: 0.3, seep: 0, slump: 0, lump: 0.7,
    col: ['#c8724a', '#b0603b', '#99512f'], gcol: ['#bd6a43', '#a65a37', '#8f4c2d'] },
  { name: 'grass', firm: 0.6, grip: 0.9, wetFirm: 0.38, wetGrip: 0.5,
    firmK: [0.6, 0.6, 0.38], gripK: [0.9, 0.8, 0.5], mMax: 1, wetName: 'soaked', packWet: [0.6, 1.2, 0.4],
    angDry: 50, angDamp: 74, mPeak: 0.5, angSoaked: 36, angSlurry: 18, loose: [36, 46, 27], phi: [33, 40, 22], hc: [0.2, 0.65, 0.06], jit: 0.78, jitW: 0.4, sink: [0.02, 0.035, 0.14],
    soak: 0.006, hold: 0.06, drain: 0.001, dryRate: 0.5, erode: 0.4, grain: 1.05,
    vc: 2, settle: 0.5, psi: 0.6, mStage: 0.45,
    coh: 6, chunk: 0.5, roll: 0, seep: 0.3, slump: 0.02, lump: 1,
    col: ['#9a9b55', '#637f3e', '#425f33'], gcol: ['#7b9c45', '#66843a', '#536d30'] },   // (damp grass a deeper, lusher green)
  // Row 81, the road's top course: asphalt (hot mix laid by the crew, then rolled). Loose, fresh from the truck, it
  // piles like coarse gravel; rolled it is the hardest, grippiest ground there is, sheds water (it barely drinks, so
  // rain stands on it and runs off) and nothing washes it away. Charcoal, darker wet; loose mix a little warmer.
  { name: 'asphalt', firm: 1, grip: 0.95, wetFirm: 1, wetGrip: 0.8,
    firmK: [1, 1, 1], gripK: [0.95, 0.9, 0.8], mMax: 0.1, wetName: 'soaked', packWet: [1, 1, 1],
    angDry: 70, angDamp: 70, mPeak: 0.5, angSoaked: 70, angSlurry: 60, loose: [38, 40, 38], phi: [38, 38, 38], hc: [0.04, 0.04, 0.04], jit: 0.8, jitW: 0.3, sink: [0, 0, 0],
    soak: 0.00005, hold: 0.004, drain: 0, dryRate: 4, erode: 0.01, grain: 1.2,
    vc: 8, settle: 1.2, psi: 0, mStage: 0.05,
    coh: 8, chunk: 0.6, roll: 0.05, seep: 0.01, slump: 0.004, lump: 0.6,
    col: ['#5b5b5e', '#454548', '#3b3b3f'], gcol: ['#514d49', '#43403d', '#3a3735'] },
  // NC Grey / Gley Clay (index 10, KIND.greyclay): dense, olive-grey mineral clay that turns slick and plastic when wet.
  { name: 'grey clay', firm: 0.52, grip: 0.82, wetFirm: 0.16, wetGrip: 0.14,
    firmK: [0.52, 0.42, 0.16], gripK: [0.82, 0.40, 0.14], mMax: 0.78, wetName: 'slick', packWet: [0.45, 1.0, 0.15],
    angDry: 64, angDamp: 72, mPeak: 0.45, angSoaked: 30, angSlurry: 18, loose: [36, 42, 18], phi: [32, 28, 16], hc: [1.1, 1.5, 0.25], jit: 0.80, jitW: 0.35, sink: [0.02, 0.06, 0.36],
    soak: 0.0002, hold: 0.045, drain: 0, dryRate: 0.16, erode: 0.25, grain: 1.05,
    vc: 3.2, settle: 0.03, psi: 0.9, mStage: 0.65,
    coh: 12, chunk: 0.45, roll: 0, seep: 0.01, slump: 0.05, lump: 1.15,
    col: ['#8c918b', '#676f6b', '#464f4e'], gcol: ['#828781', '#5f6763', '#3f4847'] },
];
// the kinds by name (row 81: the road's courses, and anything else that wants one by name)
extendGround(GROUND);
// Bucket water content, fraction released as grains, mist on submerged
// deposition and fraction lofted by a submerged cut. Gameplay coefficients.
const delivery = {
  sand:[.24,.72,.07,.08], soil:[.32,.42,.12,.08], gravel:[.04,.79,.02,.02],
  clay:[.34,.19,.12,.08], snow:[.04,.34,0,0], mud:[.94,0,.19,.12],
  rock:[0,.43,0,0], 'red rock':[0,.43,0,0], grass:[.28,0,.025,.02],
  asphalt:[0,.33,0,0], 'grey clay':[.37,.13,.15,.09],
  silt:[.32,.49,.33,.16], 'coarse sand':[.12,.76,.036,.043],
  peat:[.58,.24,.11,.065], cobbles:[.03,.87,.002,.003],
  'crushed stone':[.05,.67,.023,.012], 'road base':[.14,.48,.055,.035],
  concrete:[.74,0,.008,.006], rubble:[.02,.45,.015,.009],
  'asphalt emulsion':[.04,0,0,0]
};
for (const g of GROUND) {
  const [moisture,ballistic,depositCloud,cutCloud] = delivery[g.name];
  g.delivery = {moisture,ballistic,depositCloud,cutCloud};
}
export const KIND = Object.fromEntries(GROUND.map((g, i) => [g.name.replace(/ /g, ''), i]));
// Row 55 autumn (season.js): the preserve's grass skin is a carpet of fallen leaves, golden, orange and brown (the
// terrain adds red and yellow flecks), so a blade or a bucket scrapes it up and pushes it into a pile of leaves; it lies
// and slides just as the grass did
if (season.now === 'autumn') {
  const gr = GROUND.find((g) => g.name === 'grass');
  gr.col = ['#c99a4a', '#a8743a', '#8a5a30']; gr.gcol = ['#c07f3c', '#9e6633', '#80512b'];
}

// How each kind of ground lets go on a slope (settle), so a heap of each looks like that stuff and not one smooth cone:
//   coh   cohesion, how far past its resting angle it can be pushed before it gives (in units of the dead band):
//         clay and snow hang on and then let go in a lump, dry sand runs as soon as it is a hair too steep
//   chunk how much of the excess goes at once when it does give (sand trickles, clay slumps off in a block)
//   roll  share of what slides that rolls one cell further on (gravel and broken rock bounce past the foot)
//   lump  how lumpy a fresh dump of it lands (clods of soil and clay, nearly none for dry sand)
//   slump how often a big slide pulls a whole chunk of the flank down with it, leaving a scoop and a lobe at the foot
// seep  how easily water soaks through a wall of it, from a pond to lower ground beyond (sand and gravel leak, clay
//       and rock hold). Water seeping out at the far foot washes a little of it away (piping), so a leaky dam slowly
//       slumps and breaks, while a rock or clay dam stays put.
// (coh, chunk, roll, seep, slump and lump are the per-kind fields of that name above.)

// every field a kind must have (check.mjs)
export const MATERIAL_FIELDS = ['name', 'firm', 'grip', 'wetFirm', 'wetGrip', 'firmK', 'gripK', 'mMax', 'wetName', 'packWet', 'angDry', 'angDamp', 'mPeak', 'angSoaked', 'angSlurry',
  'loose', 'phi', 'hc', 'jit', 'jitW', 'sink', 'soak', 'hold', 'drain', 'dryRate', 'erode', 'vc', 'settle', 'psi', 'mStage', 'grain', 'coh', 'chunk', 'roll', 'seep', 'slump', 'lump', 'col', 'gcol'];

// How ground of kind g feels to a wheel or a track, for the machines (sim.js groundFeel, ride.js) and route planning
// (ground.js): out.firm (how little it gives under a load) and out.grip (how well a wheel or track holds), 0..1, and
// out.state, the wet ground state: 'dry', 'damp', or soaked by kind ('soupy' sand, 'mud' soil, 'slick' clay, 'slush'
// snow, 'soaked' the rest; the mud kind is always 'mud'). wet: its moisture (0 dry .. 1 soaked; standing water counts
// as 1); pack: 0 loose .. 255 rolled hard (128: undisturbed): packed ground is a little firmer, freshly dug ground a
// little softer. Row 71: damp sand is firmer than dry and soaked sand soupy; soaked soil is mud; clay at its limit is
// slick (see GROUND firmK, gripK).
export function feelOf(g, wet, pack, out) {
  const G = GROUND[g] || GROUND[0];
  const u = wet >= G.mMax ? 1 : wet <= 0 ? 0 : wet / G.mMax, p = G.mPeak;
  const F = G.firmK, R = G.gripK;
  if (u <= p) { const t = u / p; out.firm = F[0] + (F[1] - F[0]) * t; out.grip = R[0] + (R[1] - R[0]) * t; }
  else { const t = (u - p) / (1 - p); out.firm = F[1] + (F[2] - F[1]) * t; out.grip = R[1] + (R[2] - R[1]) * t; }
  // row 100: how far a loaded tyre sinks (m), dry, damp, soaked; rolled ground gives less, fresh dug ground more
  const S = G.sink;
  out.sink = u <= p ? S[0] + (S[1] - S[0]) * u / p : S[1] + (S[2] - S[1]) * (u - p) / (1 - p);
  if (pack !== undefined) {
    out.firm = Math.min(1, Math.max(0, out.firm + 0.25 * (pack - 128) / 255));
    out.sink *= 1.6 - 1.2 * pack / 255;
  }
  if (g === KIND.asphalt && pack !== undefined) {
    // Unrolled hot mix shifts under wheels until the drum seats it.
    const loose = Math.max(0,1-pack/175);
    out.firm *= 1-.56*loose; out.grip *= 1-.32*loose; out.sink += .044*loose;
  }
  out.state = g === 5 ? 'mud' : u >= 0.8 ? G.wetName : u > 0.3 ? 'damp' : 'dry';
  return out;
}
// how readily ground of kind g at moisture wet packs under a wheel or a roller (x the plain rate): row 71
export function packEase(g, wet) {
  const G = GROUND[g] || GROUND[0], P = G.packWet;
  const u = wet >= G.mMax ? 1 : wet <= 0 ? 0 : wet / G.mMax, p = G.mPeak;
  return u <= p ? P[0] + (P[1] - P[0]) * u / p : P[1] + (P[2] - P[1]) * (u - p) / (1 - p);
}

// Keep older tools, thumbnails and dust on the same seasonal palette.
for(const g of GROUND)g.gcol=g.col;

// One grading per material for exposed ground, falling parcels and cargo.
// Game metres. The radii describe visible pieces (clumps for fine powders).
// radius, low/high multipliers, roundness, coverage, rolling resistance,
// thickness, loose relief, footprint anisotropy, break resistance, wall yield.
const grading = {
  sand:             [.010,.45,1.6,.65,.012,.65,.52,.008,.18,.05,0],
  'coarse sand':    [.016,.42,1.8,.52,.10,.64,.66,.015,.24,.13,0],
  silt:             [.012,.30,1.7,.72,0,.72,.38,.008,.16,.04,0],
  soil:             [.041,.32,1.85,.47,.52,.74,.72,.037,.39,.17,0],
  grass:            [.041,.32,1.85,.47,.52,.74,.72,.037,.39,.24,0],
  peat:             [.045,.42,1.75,.29,.44,.79,.47,.056,.55,.10,0],
  snow:             [.055,.38,1.68,.89,.047,.67,.43,.065,.40,.03,0],
  clay:             [.068,.44,1.62,.61,.22,.87,.43,.063,.52,.31,0],
  'grey clay':      [.058,.52,1.65,.55,.10,.88,.44,.049,.58,.33,0],
  mud:              [.048,.36,1.66,.83,.038,.81,.38,.032,.28,.08,.64],
  gravel:           [.034,.43,1.6,.48,.99,.42,.78,.027,.24,.30,0],
  cobbles:          [.09,.64,1.46,.98,.98,.29,.76,.045,.28,.58,0],
  'crushed stone':  [.043,.39,1.68,.08,1,.66,.62,.035,.36,.42,0],
  'road base':      [.031,.28,1.86,.20,.65,.59,.61,.026,.29,.36,0],
  rock:             [.097,.44,1.58,.12,1,.60,.79,.068,.4,.92,0],
  'red rock':       [.089,.33,1.79,.09,.92,.63,.52,.052,.46,.83,0],
  rubble:           [.112,.33,1.72,.02,.91,.70,.54,.072,.56,.65,0],
  asphalt:          [.024,.40,1.6,.23,.44,.75,.58,.021,.32,.50,0],
  concrete:         [.021,.40,1.6,.72,0,.8,.43,.009,.11,.06,.84],
  'asphalt emulsion':[0,1,1,1,0,.1,.1,.001,0,0,1]
};
export const GRADES=Object.freeze(GROUND.map(g=>{
  const [radius,min,max,round,cover,friction,thick,relief,spread,hard,yieldShare]=grading[g.name];
  const frequency=g.texture===2 ? 1/(28*radius) : g.texture===6||g.texture===7 ? 1/(16*radius) : 1;
  return Object.freeze({radius,min,max,round,cover,friction,thick,relief,spread,hard,yieldShare,frequency});
}));

// Dimensionless game calibration. Form controls the *whole deposit*,
// not just the colour of its skin. A given grade uses the same normalized
// cross section on a bed and on the ground. Callers normalize the weights.
export function depositShape(g,moist){
  const m=GROUND[g],grade=GRADES[g];
  const wet=Math.min(1,moist/Math.max(.01,m.mMax));
  const bind=Math.max(0,1-Math.abs(wet-m.mPeak)/Math.max(.1,wet<m.mPeak?m.mPeak:1-m.mPeak));
  const plate=g===KIND.clay||g===KIND.greyclay;
  const roll=g===KIND.cobbles||g===KIND.gravel;
  const soft=grade.yieldShare;
  const block=plate?.75+bind*.25:g===KIND.peat?.56:g===KIND.rubble?.74:0;
  return {block,soft,bind,width:1+soft*.64+(roll?.23:0)-block*.14-.14*bind*(1-grade.hard),
    lobes:Math.min(.86,grade.spread*.94+block*.26+grade.relief*2),
    peak:soft>.5?.25:plate?.53:g===KIND.snow?.62:roll?1.17:1.04+.19*bind};
}
export function depositWeight(d,noise,form){
  if(d>=1)return 0;
  const k=1-d;
  return Math.pow(k,form.peak)*Math.max(.07,1+noise*form.lobes*1.6);
}
// A collision pair, rather than the falling material alone, determines
// rebound. Damp fines and yielding beds absorb the impulse.
export function restitution(g,bed,wet,pack){
  const a=GRADES[g],b=GRADES[bed];
  return (.025+.39*a.hard)*(.27+.47*b.hard+.26*pack/255)*
    (1-b.yieldShare*.96)*(1-a.yieldShare)*(1-.73*Math.min(1,wet));
}

// Discrete mineral fragments settle under load. A new layer above a
// stationary piece can cover it but cannot increase its support height.
export function stoneKind(g){
  return g===KIND.rock || g===KIND.redrock || g===KIND.rubble || g===KIND.cobbles ||
    g===KIND.gravel || g===KIND.crushedstone || g===KIND.roadbase;
}
export function gradeRadius(g,u){
  const p=GRADES[g];
  return p.radius*(p.min+(p.max-p.min)*Math.min(1,Math.max(0,u)));
}

// Interpolate dry, optimum and saturated strengths in the material's
// moisture range. Reuse the existing repose, friction and cohesion tables.
export function strengthAt(g,values,moist){
  const m=GROUND[g], peak=m.mPeak*m.mMax;
  if(moist<=peak)return values[0]+(values[1]-values[0])*Math.max(0,moist)/peak;
  return values[1]+(values[2]-values[1])*Math.min(1,(moist-peak)/Math.max(.001,m.mMax-peak));
}

// Normalised specific cutting effort. hc is an equivalent standing height,
// not measured cohesion. The constants tune bucket response in game units.
export function cuttingEffort(g,depth,wet,pack){
  const m=GROUND[g],p=GRADES[g];
  const t=Math.tan(strengthAt(g,m.phi,wet)*Math.PI/180);
  const c=strengthAt(g,m.hc,wet)*(.12+1.76*Math.min(.5,pack));
  const normal=(m.density/1600)*Math.min(1.5,Math.max(0,depth))*(.55+.9*pack);
  const shear=c+normal*t;
  return p.hard*(.55+.9*pack)+shear*.62;
}

// The display and route planner can use the leading material, but transfers
// debit the actual inventory. Never round a minority layer into another kind.
export function loadKind(o,k,vol,wet,pack=0){
  if(!(vol>0))return;
  if(!(k>=0 && k<GROUND.length))k=0;
  const h=o.hheap||o.heap;
  if(h){h.inbound=k;h.inboundWet=wet;}
  addPart(o,GROUND,k,vol,wet,pack);
}

// Accumulate the actual layers intersected by all teeth this step.
export function beginBite(o){
  const parts=o.cutParts??=new Float64Array(GROUND.length);
  parts.fill(0);
  (parts.water??=new Float64Array(GROUND.length)).fill(0);
  (parts.packing??=new Float64Array(GROUND.length)).fill(0);
  parts.sampled=false;
  return parts;
}
export function collectBite(o,parts,wet,toss){
  const h=o.hheap||o.heap;
  let kinds=0;
  for(const v of parts)if(v>1e-10)kinds++;
  for(let k=0;k<parts.length;k++){
    if(!(parts[k]>1e-10))continue;
    const moisture=parts.sampled?parts.water[k]/parts[k]:wet;
    const packed=parts.sampled?parts.packing[k]/parts[k]:0;
    const rest=parts[k]-toss(parts[k],k,moisture);
    if(!(rest>0))continue;
    o.loadMoist=(o.loadMoist*o.load+moisture*rest)/(o.load+rest);
    loadKind(o,k,rest,moisture,packed*.15);
    if(kinds>1 && h){
      // Place the sampled strata along the bite without changing the ledger.
      h.hit((h.rnd()-.5)*h.w*.67,h.l*(.28+.44*h.rnd()));
      h.accepted(rest,moisture,k);
    }
    o.load+=rest;
  }
}

// Cumulative share and linear colour multipliers for the same mineral
// distribution on textured surfaces and on loose 3D fragments.
export const gravelTones=[
  [.22,.50,.56,.68], [.48,1.16,1.02,.79], [.71,.79,.78,.76],
  [.84,.31,.33,.34], [1,1.43,1.39,1.32]
];
export const rubbleTones=[
  [.27,1.28,.69,.52], [.58,.62,.69,.76], [1,1.36,1.31,1.19]
];

// Clod coverage, grain relief and surface texture strength. Keep the
// simulation's colour, including the red/grey clays and the two rock types.
const profiles = {
  soil:[.86,.3,1], clay:[.73,.12,.55], 'grey clay':[.73,.12,.55],
  peat:[1,.55,.94], silt:[.44,.06,.42], mud:[.96,.14,.55],
  snow:[0,.04,.16], concrete:[.24,.08,.31], 'asphalt emulsion':[0,0,.04],
  asphalt:[.08,.35,.64], 'coarse sand':[.08,.46,.82], sand:[.03,.16,.54],
  gravel:[.06,.86,1], 'road base':[.32,.56,.89], 'crushed stone':[.03,.92,1],
  cobbles:[0,1,1], rubble:[.38,1,1], rock:[.06,.81,.94], 'red rock':[.06,.81,.94]
};
// Texture repeats follow the same physical spacing as the pieces. The
// atlases have 14 gravel cells and eight fractured faces across each tile.
export const cargoTypes = GROUND.map((g,i) => [
  ...(profiles[g.name] || profiles.soil), +(g.texture===2),
  +(g.texture===6 || g.texture===7), +(g.texture===9 && g.name!=='asphalt emulsion'),
  GRADES[i].frequency, g.texture===2?GRADES[i].round:0,
  g.name==='peat'?1:g.name==='soil'||g.name==='grass'?.18:0, GRADES[i].yieldShare
]);
