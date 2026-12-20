import {blend,drift,dropFraction} from './sediment.js';
import {storeSeep,exposeSeep,saturation,roots,undermine} from './subsoil.js';
import {stream} from './framework/streams.js';
const simDice=stream('sim');
// Excavate sand world: a heightfield of sand with moisture and a thin layer of surface water.
// Pure JavaScript with typed arrays, no rendering, so it can be tested on its own.
//
// h[i]  sand depth above the sandbox floor (world units)
// m[i]  moisture 0..1 (dry .. soaked)
// w[i]  surface water depth (world units)
// vx[i], vz[i]  water flow velocity at the cell (world units per second, eased; 0 where dry or calm)
//
// Sand settles to a resting angle that depends on moisture: dry sand slumps,
// damp sand holds steep walls, sand under standing water turns to slurry and flows.
// Every edit moves sand rather than creating or deleting it, so mass is conserved.
//
// mat[i]  the kind of ground on top of the cell: 0 sand, 1 soil, 2 gravel, 3 clay (see GROUND below; the Nature
//         Preserve adds 4 snow, 5 mud, 6 rock, 7 red rock and 8 grass).
//         It travels with the stuff: a scoop reports what it cut (outMoist.mat), addMound(..., mat) lays it down,
//         slumps and water-carried sediment take it along.
// Two layers per cell: the top kind mat[i], top[i] thick, lies on under[i] (when under[i] === mat[i] the cell is one
// kind all the way down and top[i] is 0). Whatever lands on a cell covers it: a new kind piles up in fresh[i] (of
// kind freshMat[i]) until it is GROUND_LAYER thick, then becomes the top layer and the old top becomes what lies
// under. Digging takes the fresh dusting, then the top layer, then the kind underneath, and once the top layer is
// dug through the cell shows the kind under it again. So soil poured on sand is soil, and a hole through it is sand.
//
// pack[i]  how packed the ground is, 0 loose .. 255 rolled hard. Digging and dumping loosen it, machines pressing it
//          (flattenRect, packAt) pack it, the roller most. Packed ground drinks puddles slower (see GROUND soak).
// shore[i] the beach (makeBeach): 255 is the strip of sea that holds its level at seaLevel; anything else is the least
//          moisture that cell keeps (x 1/254), so the sand by the water stays wet.

export const BLOCK = 16;
const DOUBLE_FIELDS = ['ox', 'oz', 'bound', 'roughOff', 'seaLevel', 'seaIn', 'seaOut', 'maxD', 'maxU', 'poured', 'soaked', 'dried', 'lost', 'waterTotal', 'moistTotal', 'lastMoved', 'sedOut', 'seeped', 'dryMul'];

// The kinds of ground and all their numbers live in materials.js (the one material table).
import {allocateFlow} from './framework/flow.js';
import { fillTerrain } from './framework/kernel.js';
import { Layers } from './framework/earth.js';
import { GROUND, KIND, feelOf, packEase, GRADES, depositShape, depositWeight, strengthAt, cuttingEffort, stoneKind } from './materials.js';
import { GroundQuery } from './ground.js';
import { season } from './season.js';
const KIND_ASPHALT = KIND.asphalt;
export { GROUND };
export const GROUND_LAYER = 0.004;  // this much of a new kind landed on a cell (all at once or bit by bit) covers it
// m[] is how damp the top of a cell is (its top few centimetres, what a slope and its colour go by), not its whole depth: what
// lands on a cell (a dump, a blade's spill, a slide) mixes its moisture into the top M_MIX of it. (Weighting by the whole
// column made every damp load land dry: 5 cm of damp sand on 2 m of dry ground came out 2% as damp, so damp and soaked
// heaps slumped like dry ones and every mound looked the same.)
const M_MIX = 0.03;
const RD_CAP = Math.tan(46 * Math.PI / 180);
const rad = (d) => Math.tan(d * Math.PI / 180);
const G_TD = Float32Array.from(GROUND, (g) => rad(g.angDry));
const G_TK = Float32Array.from(GROUND, (g) => rad(g.angDamp));
const G_TS = Float32Array.from(GROUND, (g) => rad(g.angSoaked));
const G_TL = Float32Array.from(GROUND, (g) => rad(g.angSlurry));
const G_LD = Float32Array.from(GROUND, (g) => rad(g.loose[0]));
const G_LK = Float32Array.from(GROUND, (g) => rad(g.loose[1]));
const G_LS = Float32Array.from(GROUND, (g) => rad(g.loose[2]));
// Loose-to-packed resting slope, blended in ANGLE and then turned into a slope. Blending the slopes (tan) directly
// overshoots: a lightly packed clay clod already stood near its fully packed 70 degrees, so dumped heaps came out far too
// pointy. PACK_Q+1 steps per kind (D: dry, K: damp, S: soaked), read with a linear lookup (packTan).
const PACK_Q = 32;
const atanD = (t) => Math.atan(t);
const mkPackLut = (L, T) => { const o = new Float32Array(GROUND.length * (PACK_Q + 1)); for (let g = 0; g < GROUND.length; g++) { const a0 = atanD(L[g]), a1 = atanD(T[g]); for (let q = 0; q <= PACK_Q; q++) o[g * (PACK_Q + 1) + q] = Math.tan(a0 + (a1 - a0) * q / PACK_Q); } return o; };
const PK_D = mkPackLut(G_LD, G_TD), PK_K = mkPackLut(G_LK, G_TK), PK_S = mkPackLut(G_LS, G_TS);
function packTan(T, g, fp) { const x = (fp > 1 ? 1 : fp) * PACK_Q, i = x | 0, o = g * (PACK_Q + 1) + i, f = x - i; return i >= PACK_Q ? T[o] : T[o] + (T[o + 1] - T[o]) * f; }
// (row 98: moisture is read against each kind's own limit mMax, so clay at its limit is fully soaked; mPeak is the
// dampest point as a share of that limit)
const G_MP = Float32Array.from(GROUND, (g) => g.mPeak * g.mMax);
const G_IMP = Float32Array.from(GROUND, (g) => 1 / (g.mPeak * g.mMax));
const G_IMQ = Float32Array.from(GROUND, (g) => 1 / (g.mMax * (1 - g.mPeak)));
// Row 98, how each kind holds a tall face (material-flow-research.md): friction (phi, tan) and cohesion (hc, the
// straight wall undisturbed ground of it holds, in metres), each dry, at its dampest and soaked. A face steeper than
// its friction is looked at over a longer run (FAR cells, 0.5 m): it may drop at most tan(phi) x run + hc there. Dry
// sand and gravel have no cohesion, so a cut pours to their friction angle; damp sand holds a short straight wall and
// gives part way on a tall one; clay holds straight walls the whole depth of the sandbox and, soaked past its limit,
// sags. Loose (freshly dumped) ground has HC_LOOSE of its kind's cohesion, rolled ground up to 1.7x.
function fallOut(mass, kind, speed, depth, dt) {
  const limit = W_ERODE_CAP * Math.max(0, speed - W_ERODE_V0 * G_VK[kind]) * depth;
  if (mass <= limit) return 0;
  const drop = (mass - limit) * dt * 2 * G_SET[kind] + (depth < 0.01 ? mass * dt * 4 : 0);
  return mass - drop < SED_END ? mass : drop;
}
const G_FD = Float32Array.from(GROUND, (g) => rad(g.phi[0]));
const G_FK = Float32Array.from(GROUND, (g) => rad(g.phi[1]));
const G_FS = Float32Array.from(GROUND, (g) => rad(g.phi[2]));
const G_HD = Float32Array.from(GROUND, (g) => g.hc[0]);
const G_HK = Float32Array.from(GROUND, (g) => g.hc[1]);
const G_HS = Float32Array.from(GROUND, (g) => g.hc[2]);
const HC_LOOSE = 0.12, HC_PACK = 1.76; // cohesion x (HC_LOOSE + HC_PACK x pack share, up to half): loose 0.12, undisturbed or rolled 1
// the cohesion height (m) of ground g at moisture mm, under water wk, pack share fp: what a straight wall of it holds
// the friction slope (tan phi) of ground kind g at raw moisture mm, the same as the long-run check uses (MPM reads it)
export function frictionTan(g, mm) {
  const mP = G_MP[g];
  if (mm < mP) return G_FD[g] + (G_FK[g] - G_FD[g]) * mm * G_IMP[g];
  const v = (mm - mP) * G_IMQ[g]; return G_FK[g] + (G_FS[g] - G_FK[g]) * (v > 1 ? 1 : v);
}
// the cohesion height (m) that ground kind g holds at raw moisture mm, as undisturbed ground (MPM reads it)
export function cohesionAt(g, mm) { return cohH(g, mm, 0, 0.5); }
function cohH(g, mm, wk, fp) {
  let hc;
  if (wk > 0.03) hc = G_HS[g];   // under water: no water bridges left, only what clay keeps (its soaked cohesion)
  else { const mP = G_MP[g]; if (mm < mP) hc = G_HD[g] + (G_HK[g] - G_HD[g]) * mm * G_IMP[g]; else { const v = (mm - mP) * G_IMQ[g]; hc = G_HK[g] + (G_HS[g] - G_HK[g]) * (v > 1 ? 1 : v); } }
  return hc * (HC_LOOSE + HC_PACK * (fp < 0.5 ? fp : 0.5));   // (rolled or clodded ground holds no more than undisturbed)
}
const HC_IBACK = 1 / 0.25, HC_LONE = 0.12;   // a lump this far (m) above all its neighbours keeps HC_LONE of its cohesion
const HC_BLOCK = 0.2;                  // a face of ground holding at least this much cohesion fails as a block (slump)
const FAR = 4;                         // cells in the long run (0.5 m in the sandbox)
const FNI = [1, -1, 0, 0, 1, -1, 1, -1], FNJ = [0, 0, 1, -1, 1, 1, -1, -1];   // (settle's neighbour order)
const FL = [1, 1, 1, 1, Math.SQRT2, Math.SQRT2, Math.SQRT2, Math.SQRT2], FIL = FL.map((l) => 1 / l);
const FAR_TRIG = 1.2;                 // only a face this much steeper than its friction gets the long look
const G_SOAK = Float32Array.from(GROUND, (g) => g.soak);
const G_MMAX = Float32Array.from(GROUND, (g) => g.mMax);   // row 71: the most water a kind takes in (clay stops short)
const G_HOLD = Float32Array.from(GROUND, (g) => g.hold);
const G_DRAIN = Float32Array.from(GROUND, (g) => g.drain);
const G_DRY = Float32Array.from(GROUND, (g) => g.dryRate);
const G_ERODE = Float32Array.from(GROUND, (g) => g.erode);
// running water and each kind (materials.js vc, settle): the speed it must run to lift it, and how fast what it
// carries drops out. G_VK: the speed below which the water can no longer keep it afloat (its own start speed, but
// fine stuff that settles slowly, clay, mud and soil, stays afloat in slower water than it takes to lift it)
const G_VC = Float32Array.from(GROUND, (g) => g.vc);
const G_SET = Float32Array.from(GROUND, (g) => g.settle);
const G_VK = Float32Array.from(GROUND, (g) => Math.min(g.vc, g.settle));
// soaking (Green-Ampt, simplified): dry ground drinks harder at first by its suction psi (materials.js), so the rate
// runs (1 - m) x (1 - psi + psi x GA_K / (m + GA_K)) x GA_N: a sharp first gulp, then a long slow tail
const G_PSI = Float32Array.from(GROUND, (g) => g.psi);
const GA_K = 0.12, GA_N = 1.2;
// drying in two stages (materials.js mStage): at the full rate while the surface is wet, then slower and slower (as
// (m / mStage)^2, but never below DRY2_MIN of it, so the ground does finish drying)
const G_MST = Float32Array.from(GROUND, (g) => 1 / g.mStage);
const DRY2_MIN = 0.2;
const SED_END = 2e-5, DROP_WAKE = 2e-3;   // silt: a load this thin lands at once; this much landed in a block wakes it
// How each kind of ground lets go on a slope (settle), so a heap of each looks like that stuff and not one smooth cone:
//   coh   cohesion, how far past its resting angle it can be pushed before it gives (in units of the dead band):
//         clay and snow hang on and then let go in a lump, dry sand runs as soon as it is a hair too steep
//   chunk how much of the excess goes at once when it does give (sand trickles, clay slumps off in a block)
//   roll  share of what slides that rolls one cell further on (gravel and broken rock bounce past the foot)
//   lump  how lumpy a fresh dump of it lands (clods of soil and clay, nearly none for dry sand)
//   slump how often a big slide pulls a whole chunk of the flank down with it, leaving a scoop and a lobe at the foot
//                 sand  soil gravel clay  snow  mud  rock  red   grass
const G_COH   = GROUND.map((g) => g.coh);
const G_CHUNK = GROUND.map((g) => g.chunk);
const G_ROLL  = GROUND.map((g) => g.roll);
// seep  how easily water soaks through a wall of it, from a pond to lower ground beyond (sand and gravel leak, clay
//       and rock hold). Water seeping out at the far foot washes a little of it away (piping), so a leaky dam slowly
//       slumps and breaks, while a rock or clay dam stays put.
const G_SEEP  = GROUND.map((g) => g.seep);
const G_SLUMP = GROUND.map((g) => g.slump);   // chance a big slide takes a chunk of the flank with it
const G_LUMP  = GROUND.map((g) => g.lump);
// resting angles vary over the ground's patches and lumps, by kind (row 98, jit: [lowest, spread]): dry sand pours
// into smooth cones (0.88x to 1.1x), gravel stands knobbly, clay and broken rock blocky
const G_JMIN = Float32Array.from(GROUND, (g) => g.jit);
const G_JSP = Float32Array.from(GROUND, (g) => g.jitW / 255);

// resting slope (tan) of ground g at moisture m under water depth w
// How soft each patch of ground is, fixed to the world (so it moves with the preserve's window): a smooth, lumpy
// field 0..1 from three layers of value noise (about 4.5, 1.5 and 0.5 units across) and a pinch of grain. Running water
// cuts the soft patches first, so channels wander and widen unevenly instead of running dead straight, and loose
// heaps slump unevenly (settle), so they come out lumpy instead of a perfect cone.
function hash2(i, j) { return (Math.imul(Math.imul(i, 0x27d4eb2d) ^ Math.imul(j, 0x165667b1), 0x9E3779B1) >>> 8) / 16777216; }
function vnoise(x, z) {
  const i = Math.floor(x), j = Math.floor(z), fx = x - i, fz = z - j;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = hash2(i, j), b = hash2(i + 1, j), c = hash2(i, j + 1), d = hash2(i + 1, j + 1);
  return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
}
export function roughAt(gi, gj) {   // gi, gj: world cell coordinates (cells of 1/8 unit)
  const r = vnoise(gi / 36 - 5.3, gj / 36 + 2.9) * 0.35 + vnoise(gi / 12, gj / 12) * 0.4 + vnoise(gi / 4 + 37.1, gj / 4 - 11.3) * 0.17 + hash2(gi + 7, gj - 3) * 0.08;
  return r < 0 ? 0 : r > 1 ? 1 : r;
}

// Small-scale unevenness (lumps about 3 cells across), fixed to the world: how steep loose stuff stands varies over
// it, so the flanks of a heap come out knobbly and the elevation lines on them wiggle.
export function gritAt(gi, gj) {
  const r = vnoise(gi / 3 + 91.7, gj / 3 - 43.1) * 0.75 + hash2(gi - 5, gj + 11) * 0.25;
  return r < 0 ? 0 : r > 1 ? 1 : r;
}

export function restingTanG(g, m, w) {
  if (m > G_MMAX[g]) m = G_MMAX[g];   // clamp: past the kind's limit the line ran on to a negative slope
  let t = m < G_MP[g] ? G_TD[g] + (G_TK[g] - G_TD[g]) * m * G_IMP[g] : G_TK[g] + (G_TS[g] - G_TK[g]) * (m - G_MP[g]) * G_IMQ[g];
  if (w > 0.03) { const f = 1 - (w - 0.03) / 0.06; t = f > 0 ? G_TL[g] + (t - G_TL[g]) * f : G_TL[g]; }
  return t;
}
// Water runs at this fraction of its natural pace, so it creeps down a trench slowly enough to watch
// (Eddie found full pace too fast). Everything the water does (flow, soaking, carrying sand) is slowed alike.
export const WATER_PACE = 0.45;

// water (world units and seconds)
const W_G = 100;            // toy gravity: how hard a sloping water surface pushes
// damping, like real water: a thin sheet is held back hard by the ground under it (viscous drag grows as the water
// thins, W_VISC / depth), while a deep pond keeps only a little (W_LIN), so its waves travel and slosh a while
const W_LIN = 0.22;
const W_VISC = 0.012;
// ...and a last ripple dies quickly: motion slower than about W_REST_U is damped hard, so a pond comes to rest (and the
// water can sleep) soon after its waves have run out, without slowing the streams and the waves themselves
const W_REST = 2.0, W_REST_IU2 = 1 / (0.12 * 0.12);
// momentum: running water carries its own speed along with it, so it keeps going round a bend and runs up the outside
// bank, shoots on out of a trench mouth and fans out over flat ground (water slower than W_ADV_MIN carries none worth moving)
const W_ADV = 1, W_ADV_MIN = 0.15;
const W_FRIC = 0.012;      // bed friction: thin sheets crawl, deep trench water runs
const W_FILM = 0.0025;     // water thinner than this over an edge stays put
const W_DCAP = 0.25;       // deep pools push like water this deep (keeps the step cheap and steady)
const W_STICK = 0.003;    // surface tension: a thin sheet needs this much drop per cell to move...
const W_STICK_D = 0.006;   // ...fading away for water this deep (a few millimetres, as real water beads), so trenches flow freely
const W_THIN = 5;          // extra drag on thin sheets (fading out by W_STICK_D), so trickles die away
const W_SOAK_KEEP = 4e-5;  // water soaking in per wet cell per frame that keeps a block going until it has soaked in
const PACK_SOAK = 0.75;    // fully packed ground drinks this much slower (1 - PACK_SOAK of the loose rate)
const PACK_MID = 128;      // a fresh sandbox is half packed (pack[] is 0 loose .. 255 rolled hard)
// ground packed harder than a fresh sandbox's stands up to running water better: rolled hard (255), water cuts it at
// 1 - PACK_HOLD of the rate (so a rolled dam holds, and a spillway over it cuts slowly); looser ground is as before
const PACK_HOLD = 0.7;
const packHold = (p) => (p > PACK_MID ? 1 - PACK_HOLD * (p - PACK_MID) / (255 - PACK_MID) : 1);
const ROCK_CUT = 0.22;     // the preserve's rock: a bite into it takes this share of what it would take of loose ground
// an overfull blade (bladePush): what it sheds goes off its ends; once the heap stands over TOP_FILL times the blade's
// height, TOP_SHARE of it rolls over the top (row 83, dozerpath.mjs, a 0.33 m cut: with 15% over the top the lane went
// down 0.12 m a pass, with 5% 0.25 m; p_dozer wants some over the top)
const TOP_FILL = 1.0, TOP_SHARE = 0.05;
// the beach (see makeBeach): the sea strip holds its water level, topped up gently when water runs off along a trench
const SEA_TOL = 0.003;     // the sea is topped up only when it has dropped more than this (so it can sleep)
const SEA_RATE = 0.06;     // how fast a low sea cell is topped up (depth per paced second): calm, not a flood
const SEA_CAP = 9000;      // the most water the box may hold before the sea stops topping up (keeps the step cheap)
// the Nature Preserve's river (preserve.js tells setRiver where it comes into the window and where it leaves): it runs
// from its spring down to the lake, so river water a dam has cut off from the way out is pushed up behind the dam, as
// if the river kept flowing in, until it spills over the dam's lowest point (and cuts a spillway) or fills the hollow
const SEEP_EVERY = 8;      // frames between seepage steps (see seep)
const SEEP_K = 1.0;        // seepage pace: depth per paced second through sand for a head of 1 across a wall 1 unit thick
const SEEP_SPAN = 10;      // the thickest wall (cells) water can seep through
const SEEP_PIPE = 0.6;     // how much ground the seeping water washes out of the dam's far foot, per unit of water
const SEEP_PIPE_MIN = 0.1; // a wall tighter than this (clay, mud: G_SEEP) seeps a little but never pipes: it stays put
const RIVER_EVERY = 15;    // frames between looks at which of the river's water is backed up
const RIVER_SEED = 2.5;    // the river's water this close to where it comes in and where it goes out
const RIVER_WET = 0.003;   // water at least this deep joins the river's water to its neighbours'
// row 96: a river bed its water no longer reaches (cut off by a dam above it) loses its water into the ground this fast
// (depth per paced second): the ground under a running river is full, so it only drinks once the river stops coming
// ("if water stops flowing, the river dries up"). Its ground stays dark and damp (its shore keeps it wet).
const BED_SEEP = 0.004;
const POOL_TOL = 0.04;     // water standing this far above the river's level is backed up (not just a ripple)
const PUSH_RATE = 0.0375;  // how fast the river water behind a dam rises (depth per paced second, while it is all river)...
const PUSH_MAX = 175;      // ...but the river brings in no more than this (cells x depth per paced second, a few hoses)
const RIVER_RATE = 0.075;  // the preserve's river, lake and pond refill a trench dug off them this fast (cf. SEA_RATE)
// the current drawn along the river (see riverCurrent): its flow (cubic units per paced second) through every stretch,
// no faster than RIVER_UMAX anywhere (a shallow ford runs quick and a little white), looked for this far from its middle
// line, and fading out over RIVER_FADE into the pond it starts from and the lake it runs into
const RIVER_Q = 0.9, RIVER_UMAX = 1.8, RIVER_REACH = 3.4, RIVER_FADE = 5, RIVER_BIN = 0.5;
const POOL_MAX = 1.0;      // the highest the river backs up above its level
const SEASON_FLOW = season.now === 'spring' ? 1.3 : 1;   // row 55: the river runs a little higher in spring (snowmelt)
// Row 95 (Eddie: "if water is poured on snow, it makes ice"): in winter, water standing on snow (or on ice) freezes, this
// much depth a paced second, into a sheet of ice that stays where it froze. ice[] holds the height of each cell's ice
// top (NaN: none); a cell is iced while its ground still stands there (ICE_KEEP: dug into or buried, its ice is gone).
// Only a puddle freezes (ICE_MIN deep), not the film a shower leaves. Ice is hard and slick to drive on (groundFeel).
const ICE_ON = season.now === 'winter', ICE_RATE = 0.006, ICE_MIN = 0.003, ICE_KEEP = 0.03, ICE_MAX = 0.15;
// ...and it thaws when the sun is warm on it (thaw, set by weather.js: a sunny winter afternoon, any warmer season),
// this much depth a paced second at full sun, back into water that runs off or soaks into the snow (a wet, darker
// patch where it was). Looked at every ICE_EVERY frames.
const ICE_THAW = 0.00025, ICE_EVERY = 10, ICE_WARM = 0.6;
export const ICE_FEEL = { firm: 0.95, grip: 0.42, wetGrip: 0.34 };
// the preserve's live river (setRiver with live: see stepSprings): where its water comes into the window and where it
// runs out. SPRING_R: how far round its middle the water comes in (no wider than its channel); OUT_RATE: how fast the
// water above the river's own level drains away where it runs out (depth per paced second: freely)
const SPRING_R = 2.2, OUT_RATE = 1.2;
// ...and how a stream carries water on where it leaves (row 73): flow as depth^OUT_M (Manning's 5/3), set from the
// river's own depth there (no shallower than OUT_D0); it leaves a film OUT_DRY deep (the wet bed of a dry channel)
const OUT_M = 5 / 3, OUT_D0 = 0.05, OUT_DRY = 0.002;
const BEACH_DROP = 0.25;   // the sea's surface sits this far below a fresh sandbox's sand
const BEACH_W = 4.2;       // the cove reaches this far out from the wall at its middle...
const BEACH_L = 12.5;      // ...and this far along the wall each way from the middle
const BEACH_DEEP = 0.28;   // the sea's deepest water, out by the wall
const BEACH_BAND = 5;      // the beach slopes up from the water over this distance
const BEACH_WET = 0.85;    // how wet the sand is right at the waterline...
const BEACH_WET_W = 2.2;   // ...drying off over this distance up the beach
const W_DRY = 1e-5;
const W_ACT = 0.002;       // water moved in a block per frame below which that block is calm...
const W_CALM_U = 0.12;     // ...or when nothing in it flows faster than this (an invisible creep)...
// ...and only once its water lies level: no two neighbouring cells deeper than W_LVL_D whose surfaces differ by more than
// W_LVL. (Slow water is damped hard, W_REST, so a pool still filling or draining creeps slower than W_CALM_U; resting
// it there froze it part way, in steps and lumps, row 74.)
const W_LVL = 0.003, W_LVL_D = 0.01;
const W_STRIP = 4;          // how deep into still water next to moving water the step works (see stepWater)
const W_WAKE = 40;         // frames a block keeps simulating after its water stops moving
const W_ERODE_CAP = 0.22;  // how much sand fast water can carry
const W_ERODE_V0 = 0.32;   // speed below which water carries nothing
const W_ERODE_MAX = 0.09;  // most sand height a cell can lose per second
// the ground's small lumps (rough, up to this tall) steer water shallower than W_MICRO_D, so a stream wanders (only
// shallow water: deeper than that it lies flat over them, so a pond is level right out to its shallows)
const W_MICRO = 0.03 / 255, W_MICRO_D = 0.02, W_MICRO_I = W_MICRO / W_MICRO_D;
const W_BANK = 2.2;        // how hard running water cuts into the dry banks beside it
// the rain (rainBand, for weather.js): light rain lands in drops this deep (so the ground darkens in spots first), a
// sheet of run-off runs RUN_K x depth^(2/3) x sqrt(slope) a paced second (Manning's rule, toy units), up to RUN_HOPS
// cells a visit; a block's ground is redrawn once its moisture has changed by M_SHOW (summed over its cells); and while
// it rains, water running shallower than RILL_D doesn't keep a block of the water step awake (see stepWater)
const RAIN_DROP = 0.003, RUN_K = 30, RUN_HOPS = 8, RILL_D = 0.006, M_SHOW = 4;
// The sand is BED units deeper than the old 0.9: the sandbox floor sits at y = 0 and the wooden frame and grass are
// raised by BED (see scenery.js), so holes can go much deeper and there is far more sand to heap into tall dunes.
export const BED = 2.6;

const TAN_DRY = Math.tan(38 * Math.PI / 180);   // dry sand: the steep end of real sand (30 to 40 degrees), so heaps stand tall
// the loosest any kind of ground stands with no water on it (soaked clay and mud), and the gentlest face that gets the
// long look (row 98): a cell whose drop to every neighbour is under this can't slide
const TAN_LOOSE = GROUND.reduce((a, g, i) => Math.min(a, Math.min(rad(g.loose[0]), rad(g.loose[2]), rad(g.angSoaked)) * g.jit, G_FS[i] * FAR_TRIG, G_FD[i] * FAR_TRIG), 9);
const TAN_DAMP = Math.tan(68 * Math.PI / 180);  // damp sand, sandcastle walls
const TAN_SLURRY = Math.tan(14 * Math.PI / 180); // sand under standing water

export function restingTan(m, w) {
  let t;
  if (m < 0.55) t = TAN_DRY + (TAN_DAMP - TAN_DRY) * (m / 0.55);
  else t = TAN_DAMP;
  if (w > 0.03) t = TAN_SLURRY + (t - TAN_SLURRY) * Math.max(0, 1 - (w - 0.03) / 0.06);
  return t;
}

export class Sand {
  constructor(n, size) {
    this.n = n;
    this.size = size;
    this.dx = size / n;
    // world position of the middle of the box (0, 0 in the sandbox; the Nature Preserve slides it, see simwindow.js),
    // how far from the world's middle machines may go (bound), and the ground outside the box (far: null in the sandbox)
    this.layers = new Layers(this);
    this.ox = 0; this.oz = 0; this.bound = size / 2; this.far = null;
    const N = n * n;
    const flow=this.nativeFlow=allocateFlow(n);
    this.h = flow?.h??new Float32Array(N);
    this.m = new Float32Array(N);
    this.w = flow?.w??new Float32Array(N);
    this.wd = flow?.wd??new Float32Array(N); // water scratch (outflow scale per cell)
    this.nb = Math.ceil(n / BLOCK);
    // water flow: velocity and flux on the edge to the +x / +z neighbour, cell-centred velocity for drawing,
    // and the pinch of sand the water is carrying
    this.ux = flow?.ux??new Float32Array(N); this.uz = flow?.uz??new Float32Array(N);
    this.fx = flow?.fx??new Float32Array(N); this.fz = flow?.fz??new Float32Array(N);
    this.vx = new Float32Array(N); this.vz = new Float32Array(N);
    this.sed = new Float32Array(N);
    this.mat = new Uint8Array(N);     // kind of ground on top (index into GROUND)
    this.sedMat = new Uint8Array(N);  // dominant fast-settling material
    this.fine = new Float32Array(N); // subset of sed, never additional mass
    this.fineMat = new Uint8Array(N);
    this.under = new Uint8Array(N);   // kind of ground under the top layer (the same as mat: one kind all the way down)
    this.top = new Float32Array(N);   // how thick the top layer is (0 when it is one kind all the way down)
    this.fresh = new Float32Array(N); // a new kind landing bit by bit, not yet thick enough to cover the cell
    this.freshMat = new Uint8Array(N);
    // how packed the ground is, 0 loose (freshly dug or dumped) .. 255 rolled hard (the roller). Packed ground drinks
    // water slower, is a little firmer to drive on and looks a touch smoother and darker.
    this.pack = new Uint8Array(N).fill(PACK_MID);
    // how soft each cell's ground is (roughAt x 255): fixed to the world, refilled when the preserve's window moves
    this.rough = flow?.rough??new Uint8Array(N);
    this.roughOff = 0;                // the preserve shifts the softness field by its seed (roughSeed), so every world's differs
    this.grit = new Uint8Array(N);    // small-scale unevenness of how steep loose stuff stands (see gritAt)
    this.fillRough(0, 0, n, n);
    // the beach: 255 marks the sea strip (its water is held at seaLevel); otherwise the least moisture the cell keeps
    // (x 1/254), so the sand by the water stays wet. seaLevel: the sea's surface (-1: no sea).
    this.shore = flow?.shore??new Uint8Array(N);
    // the Nature Preserve's rock (preserve.js sets it): the height of the rock's top under each cell. Rock holds any
    // slope, so only the loose ground above it can slide. null in the sandbox (no rock anywhere).
    this.rock = null;
    this.seaLevel = -1;
    this.seaIn = 0; this.seaOut = 0;   // water the sea has topped up and taken back (bookkeeping, for tests)
    // the preserve's river (see setRiver): its ends in the window, which cells are backed up behind a dam (riverMark 2)
    this.river = null; this.riverMark = null; this.riverQ = null; this.pushN = 0;
    this.bedFed = false;   // row 96: riverMark 3 marks the live river's water joined to where it comes in (stepRiver)
    this.riverU = null; this.riverV = null; this.riverFlow = false;   // the river's drawn current (see riverCurrent)
    this.seepShow = false; this.seepFrame = -1e9;   // a resting puddle soaked back a little: worth one redraw
    this._gs = new Float64Array(GROUND.length);
    const NB = this.nb * this.nb;
    this.wake = new Uint8Array(NB);      // frames left for a block's water to keep simulating
    this.inR = new Uint8Array(NB);       // blocks simulated this frame (moving ones and their neighbours)
    this.prevR = new Uint8Array(NB);
    this.rlist = new Int32Array(NB);
    this.wRect = new Int32Array(NB * 6);   // what each listed block's water step works (see stepWater)
    this.wKey = new Int32Array(NB).fill(-1);
    this.act = new Float32Array(NB);     // water moved in each block this frame
    // the once-a-frame pass (soaking, erosion, the drawn flow) visits a quarter of the blocks each frame (see stepWater),
    // so it keeps what it found for each block until its next visit: too slow to see (bCalm), still soaking or being
    // topped up (bKeep), and the deepest water and fastest flow of each quarter (maxDp, maxUp)
    this.bCalm = new Uint8Array(NB); this.bKeep = new Float32Array(NB);
    this.fDry = new Uint8Array(NB);      // blocks the water's flow found dry through and through when last worked (wFlowBlock)
    this.bDrop = new Float32Array(NB);   // silt each block's still water has let fall since its slumps were last woken (DROP_WAKE)
    this.maxDp = [0, 0, 0, 0]; this.maxUp = [0, 0, 0, 0];   // (a quarter of the blocks each: see stepWater)
    this.advK = new Int32Array(2 * BLOCK * BLOCK); this.advV = new Float32Array(2 * BLOCK * BLOCK);
    this.wetBlock = new Uint8Array(NB);  // blocks holding any water
    this.blockW = new Float64Array(NB);  // water held by each block
    this.wdirty = new Uint8Array(NB);    // blocks whose water changed but not their sand (for the renderer)
    this.sedBlock = new Uint8Array(NB);  // blocks holding suspended sediment (for fast wSedBlock/renderer skip)
    this.moistBand = new Float64Array(this.nb);
    this.maxD = 0; this.maxU = 0;
    this.pourFrame = -1e9;
    this.poured = 0; this.soaked = 0; this.dried = 0; this.lost = 0; this.frozen = 0; // water bookkeeping (for tests)
    this.awake = new Uint8Array(this.nb * this.nb);   // blocks that still need settling
    this.dirty = new Uint8Array(this.nb * this.nb);   // blocks whose shape or colour changed (for the renderer)
    this.waterOn = false;
    this.waterTotal = 0;
    this.moistTotal = 0;
    this.frame = 0;
    this.sweepDir = 0;
    this._rdAd = new Float32Array(4096);
    this._rdBud = new Float32Array(8192);
    this._rdEx = new Float32Array(8);
    const dg = this.dx * Math.SQRT2;
    this._rdND = new Float32Array([this.dx, this.dx, this.dx, this.dx, dg, dg, dg, dg]);
    this._rdTick = 0;
    this.settleTick = 0;
    this._stEx = new Float32Array(8);
    this._stExr = new Float32Array(8);
    this._stTan = new Float32Array(8);
    this.patchSeed = 1;
    this.patches = null;
    this.lastMoved = 0;
    this.wcon = new Float64Array(24);   // stepWater's numbers for its per-block helpers
    this.fillN = 0;   // fresh fills so far (fill); made here so every Sand has the same shape
    this.pours = [];                       // x, z, r of water poured since the renderer last looked
    this.slides = new Float32Array(4 * 32); // x, z, dirx, dirz of sand that just slid down a steep slope
    this.slideN = 0;
    this.falls = new Float32Array(24 * 7);  // x, y, z, vx, vz, dh, a of active waterfall brinks (up to 24/frame)
    this.fallN = 0;
    this.slumpQ = new Float32Array(4 * 3); this.slumpN = 0; this.slumpR = new Float32Array(3);
    this.farQ = 0; this.farHc = 0;   // row 98: the way down and the cohesion of the last face farFail found failing
    this.sedOut = 0;                       // ground the live river has carried out over the window's edge (bookkeeping, for tests)
    this.seeped = 0;                       // water that has soaked through walls so far (for tests)   // slumps found by settle, done after its sweep
    this.userSprings = [];                 // user-drilled live artesian springs (addUserSpring / stepUserSprings)
    this.ground = new GroundQuery(this);    // row 70: the terrain query for route planning (ground.js)
    this.dryMul = 1;                       // weather hook (weather.js): how many times faster wet ground dries (a sunny spell)
    // the weather's hooks for the rain (weather.js, see rainBand; Lane N rows 43, 44): how many times faster each block's
    // wet ground dries where the sun is on it (null: dryMul everywhere), how fast thin films dry in moving water (the
    // air's dryness), how strongly the preserve's spring runs (its ground water, filled by rain), whether it rains on
    // the window now, when rainBand last did each block's resting water (so soakResting leaves it alone meanwhile),
    // and its scratch. All inert until weather.js sets them.
    this.dryB = null; this.evapMul = 1; this.springMul = 1; this.rainOn = false; this.rainSim = false;
    // row 95: the ice (see ICE_ON): each cell's ice top (NaN: none), made at the first freeze; iceList the cells that
    // froze (rebuilt from ice[] after the window slides: iceStale), iceVer counts changes (waterfx.js redraws the sheet)
    this.ice = null; this.iceB = null; this.thaw = 0; this.iceList = []; this.iceStale = false; this.iceVer = 0;
    this.rainAt = new Int32Array(NB);
    this.rinc = null; this.rbW = new Float64Array(this.nb); this.rbN = new Int32Array(this.nb); this.rbM = new Float32Array(NB);
    this.rbF = new Uint8Array(this.nb);
    this.rseed = 0x9e3779b9;
    // these hold fractions once the game runs. Storing one now gives every Sand its final shape from the start, so V8
    // never has to reshape it mid game (which threw the moisture and water steps out of fast code, frame after frame)
    for (const k of DOUBLE_FIELDS) { const v = this[k]; this[k] = 0.5; this[k] = v; }
  }

  idx(i, j) { return j * this.n + i; }

  // a new world's own softness field (the preserve, from its seed): the same noise, shifted far over by the seed
  roughSeed(seed) { this.roughOff = (Math.imul(seed | 0, 0x9E3779B1) >>> 0) % 200003; }
  // the softness field over cells [i0, i1) x [j0, j1), from the world (simwindow.js calls it for chunks coming in)
  fillRough(i0, j0, i1, j1) {
    const n = this.n, gi0 = Math.round(this.ox / this.dx) + this.roughOff, gj0 = Math.round(this.oz / this.dx) - this.roughOff, r = this.rough;
    this.roughPatch(gi0+i0,gj0+j0,n,j0*n+i0,i1-i0,j1-j0,r,this.grit);
  }

  roughPatch(x,z,n,offset,w,h,r,gr) {
    if (fillTerrain(x,z,n,offset,w,h,r,gr)) return;
    for(let j=0;j<h;j++)for(let i=0,k=offset+j*n;i<w;i++,k++){
      r[k] = Math.round(roughAt(x+i,z+j) * 255);
      gr[k] = Math.round(gritAt(x+i,z+j) * 255);
    }
  }

  // world (x,z) to continuous cell coords
  toCell(x, z) { return [(x - this.ox + this.size / 2) / this.dx - 0.5, (z - this.oz + this.size / 2) / this.dx - 0.5]; }
  toWorld(i, j) { return [(i + 0.5) * this.dx - this.size / 2 + this.ox, (j + 0.5) * this.dx - this.size / 2 + this.oz]; }

  inside(x, z, margin = 0) {
    const s = this.size / 2 - margin;
    x -= this.ox; z -= this.oz;
    return x > -s && x < s && z > -s && z < s;
  }

  // bilinear sand height at world x,z (clamped to the box)
  heightAt(x, z) { return this.sample(this.h, x, z); }
  surfaceAt(x, z) { return this.sample(this.h, x, z) + this.sample(this.w, x, z); }
  waterDepth(k){
    const local=this.w[k];
    if(!this.streamArea)return local;
    return this.shore[k]===255?Math.max(local,this.stream[k]):local+this.stream[k];
  }

  sample(arr, x, z) {
    const n = this.n;
    if (this.far !== null && !this.inside(x, z)) return this.far.sample(arr, x, z);   // the preserve's ground outside the box
    let [fi, fj] = this.toCell(x, z);
    fi = Math.min(n - 1.001, Math.max(0, fi));
    fj = Math.min(n - 1.001, Math.max(0, fj));
    const i = Math.floor(fi), j = Math.floor(fj);
    const a = fi - i, b = fj - j;
    const k = j * n + i;
    const i1 = Math.min(i + 1, n - 1) - i, j1 = (Math.min(j + 1, n - 1) - j) * n;
    if(this.streamArea && arr===this.w){
      return (this.waterDepth(k)*(1-a)+this.waterDepth(k+i1)*a)*(1-b)
        +(this.waterDepth(k+j1)*(1-a)+this.waterDepth(k+j1+i1)*a)*b;
    }
    return (arr[k] * (1 - a) + arr[k + i1] * a) * (1 - b) + (arr[k + j1] * (1 - a) + arr[k + j1 + i1] * a) * b;
  }

  // the ground (water: and the water on it) at world x, z as the window mesh draws it: the cell quad's two triangles
  // (a b / c d split along b-c, terrain.js and windowterrain.js), not the bilinear sample. Grains, specks and anything
  // sitting on the ground use it so they rest on what is drawn, not a little in it (row 67). Outside the box: the far
  // ground, as sample.
  // Use the same triangle and weights as the drawn mesh. When seating
  // aggregate, exclude dust and any newer fine layer over the stone.
  stoneSeat(k) {
    const cap=!stoneKind(this.mat[k]) && stoneKind(this.under[k]) ? this.top[k] : 0;
    return this.h[k]-this.fresh[k]-cap;
  }

  drawnAt(x, z, water = false, stone = false) {
    const n = this.n, h = this.h, w = this.w;
    if (this.far !== null && !this.inside(x, z)) return this.far.sample(h, x, z) + (water ? this.far.sample(w, x, z) : 0);
    const hs = this.size / 2;
    let fi = (x - this.ox + hs) / this.dx - 0.5, fj = (z - this.oz + hs) / this.dx - 0.5;
    fi = fi < 0 ? 0 : fi > n - 1.001 ? n - 1.001 : fi;
    fj = fj < 0 ? 0 : fj > n - 1.001 ? n - 1.001 : fj;
    const i = fi | 0, j = fj | 0, fx = fi - i, fz = fj - j, a = j * n + i, b = a + 1, c = a + n, d = c + 1;
    let ha = h[a], hb = h[b], hc = h[c], hd = h[d];
    if(stone){
      ha=this.stoneSeat(a); hb=this.stoneSeat(b);
      hc=this.stoneSeat(c); hd=this.stoneSeat(d);
    }
    if(water && this.streamArea){
      ha+=this.waterDepth(a);hb+=this.waterDepth(b);hc+=this.waterDepth(c);hd+=this.waterDepth(d);
    }else if (water) { if (w[a] > 0.004) ha += w[a]; if (w[b] > 0.004) hb += w[b]; if (w[c] > 0.004) hc += w[c]; if (w[d] > 0.004) hd += w[d]; }
    return fx + fz <= 1 ? ha + (hb - ha) * fx + (hc - ha) * fz : hd + (hc - hd) * (1 - fx) + (hb - hd) * (1 - fz);
  }

  // flat: a reset's fresh sand, raked nearly level (just a few soft ripples) instead of the first day's dunes
  fill(depth, seed = 1, flat = false) {
    // gentle, natural-looking surface: a few soft lumps, nothing that reads as a level
    let s = seed;
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const bumps = [];
    const nb = Math.round(9 * (this.n / 144) ** 2);
    for (let k = 0; k < nb; k++) bumps.push([rnd() * this.n, rnd() * this.n, 6 + rnd() * 16, (rnd() - 0.45) * (flat ? 0.06 : 0.22)]);
    // a few big, soft dunes and hollows away from the walls, gentle enough to stay put (well under the angle of repose)
    for (let k = 0; k < (flat ? 0 : 7); k++) {
      const big = k < 4;
      bumps.push([(0.18 + rnd() * 0.64) * this.n, (0.18 + rnd() * 0.64) * this.n, (big ? 34 : 26) + rnd() * 24, big ? 1.2 + rnd() * 1.4 : -(0.6 + rnd() * 0.8)]);
    }
    // (perf pass) each bump is added only where it is more than a whisker: past 6 radii it is under 1e-15 of its
    // height, far below what a float32 height keeps, so the ground is the same and a fresh fill takes a tenth the time
    const n = this.n, v = new Float64Array(n * n).fill(depth);
    for (const [bi, bj, r, a] of bumps) {
      const R = r * 6, ir2 = 1 / (r * r);
      const i0 = Math.max(0, Math.ceil(bi - R)), i1 = Math.min(n - 1, Math.floor(bi + R));
      const j0 = Math.max(0, Math.ceil(bj - R)), j1 = Math.min(n - 1, Math.floor(bj + R));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) v[j * n + i] += a * Math.exp(-((i - bi) ** 2 + (j - bj) ** 2) * ir2);
    }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = this.idx(i, j);
      this.h[k] = Math.max(0.05, v[j * n + i]);
      this.m[k] = 0;
      this.w[k] = 0;
    }
    this.patchSeed = seed;
    this.patches = this.makePatches(seed);
    this.paintGround(!flat, seed);
    this.pack.fill(PACK_MID);
    this.makeBeach(depth);   // a fresh sandbox and a reset both get the beach and its strip of sea
    this.wetSpots();
    this.sed.fill(0); this.fine.fill(0); this.sedBlock.fill(0);
    this.userSprings.length = 0;
    this.layers = new Layers(this);
    this.resetWaterState();
    this.moistBand.fill(0); this.moistTotal = 0;
    this.awake.fill(1);
    this.dirty.fill(1);
    this.fillN++;   // a fresh fill: the ground as laid (terrain.js: how deep a hole is, row 45)
  }

  // Deterministic seeded 7-zone Sandbox geology (keeps clear of crane (3,-3), excavator (-4,-4), and -x beach cove).
  makePatches(seed = 1) {
    let t = ((seed | 0) ^ 0x9e3779b9) >>> 0;
    if (!t) t = 0x6d2b79f5;
    const rnd = () => {
      t = (t + 0x6d2b79f5) | 0;
      let u = Math.imul(t ^ (t >>> 15), t | 1);
      u ^= u + Math.imul(u ^ (u >>> 7), u | 61);
      return ((u ^ (u >>> 14)) >>> 0) / 4294967296;
    };
    const specs = [
      () => ({ r: 4.0 + rnd() * 0.8, g: KIND.coarsesand, u: KIND.cobbles, t: 0.40 + rnd() * 0.15 }),
      () => ({ r: 4.8 + rnd() * 1.0, g: KIND.soil, u: KIND.clay, t: 0.30 + rnd() * 0.15, wet: 0.15 + rnd() * 0.10 }),
      () => ({ r: 4.2 + rnd() * 0.8, g: KIND.clay, lift: -(0.75 + rnd() * 0.20), wet: 0.45 + rnd() * 0.10 }),
      () => ({ r: 3.6 + rnd() * 0.8, g: KIND.greyclay, lift: -0.45, wet: 0.78, spring: 0.72 }),
      () => ({ r: 3.4 + rnd() * 0.8, g: KIND.peat, u: KIND.silt, t:.42, wet: 0.30 + rnd() * 0.15 }),
      () => ({ r: 4.0 + rnd() * 0.8, g: KIND.gravel }),
      () => ({ r: 3.5 + rnd() * 0.7, g: KIND.soil, u: KIND.gravel, t: 0.35 + rnd() * 0.15, wet: 0.15 + rnd() * 0.10 }),
    ];
    // Shuffle base sector angles so each seed scatters zones around the Sandbox.
    const ang0 = rnd() * Math.PI * 2;
    const angles = specs.map((_, q) => ang0 + (q + 0.15 + rnd() * 0.7) * (Math.PI * 2 / specs.length));
    for (let q = angles.length - 1; q > 0; q--) {
      const j = Math.floor(rnd() * (q + 1));
      const tmp = angles[q]; angles[q] = angles[j]; angles[j] = tmp;
    }
    const clearStatic = (x, z, r) => {
      if (x - r < -21.5 || x + r > 26 || z - r < -25 || z + r > 25) return false;
      if (Math.hypot(x - 3, z + 3) < r + 4.5) return false;   // crane (3, -3)
      if (Math.hypot(x + 4, z + 4) < r + 4.5) return false;   // excavator HOME (-4, -4)
      return true;
    };
    const patches = [];
    for (let q = 0; q < specs.length; q++) {
      const p = specs[q]();
      const baseA = angles[q];
      let placed = false;
      for (let pass = 0; pass < 2 && !placed; pass++) {
        const gap = pass === 0 ? 1.5 : 0.2;
        for (let tries = 0; tries < 50; tries++) {
          const a = baseA + (rnd() - 0.5) * (pass === 0 ? 1.1 : 2.6);
          const dist = 9 + rnd() * 14;
          const x = Math.cos(a) * dist, z = Math.sin(a) * dist;
          if (!clearStatic(x, z, p.r)) continue;
          let ok = true;
          for (const Q of patches) {
            if (Math.hypot(x - Q.x, z - Q.z) < p.r + Q.r + gap) { ok = false; break; }
          }
          if (ok) { p.x = x; p.z = z; patches.push(p); placed = true; break; }
        }
      }
      if (!placed) {
        let bestX = 12, bestZ = 12, bestMin = -1;
        for (let tries = 0; tries < 40; tries++) {
          const x = -16 + rnd() * 38, z = -20 + rnd() * 40;
          if (!clearStatic(x, z, p.r)) continue;
          let mn = 1e9;
          for (const Q of patches) { const d = Math.hypot(x - Q.x, z - Q.z) - (p.r + Q.r); if (d < mn) mn = d; }
          if (mn > bestMin) { bestMin = mn; bestX = x; bestZ = z; }
        }
        p.x = bestX; p.z = bestZ; patches.push(p);
      }
    }
    return patches;
  }

  // The starting ground: sand over most of the box, with 7 randomized geological zones placed by makePatches(seed).
  // shape: also dig the hollows and heap the pile; without it only the kinds of ground (and their dampness) are laid.
  paintGround(shape = false, seed = this.patchSeed) {
    if (!this.patches || (seed !== undefined && seed !== this.patchSeed)) {
      this.patchSeed = seed ?? this.patchSeed ?? 1;
      this.patches = this.makePatches(this.patchSeed);
    }
    const n = this.n, mat = this.mat, h = this.h, m = this.m, dx = this.dx;
    mat.fill(0); this.sedMat.fill(0); this.under.fill(0); this.top.fill(0); this.fresh.fill(0);
    let s = ((this.patchSeed | 0) * 16807) % 2147483647;
    if (s <= 0) s += 2147483646;
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const hash = (i, j) => { let x = (Math.imul(i, 374761393) + Math.imul(j, 668265263)) | 0; x = Math.imul(x ^ (x >>> 13), 1274126177); return ((x ^ (x >>> 16)) >>> 0) / 4294967296; };
    for (const P of this.patches) {
      const { g, lift = 0 } = P, u = P.u ?? g;
      const [cx, cz] = this.toCell(this.ox + P.x * this.size / 64, this.oz + P.z * this.size / 64), R = P.r * this.size / 64 / dx;
      const a1 = rnd() * 6.283, a2 = rnd() * 6.283, a3 = rnd() * 6.283;
      const ext = Math.ceil(R * 1.5);
      for (let j = Math.max(0, Math.floor(cz - ext)); j <= Math.min(n - 1, Math.ceil(cz + ext)); j++)
        for (let i = Math.max(0, Math.floor(cx - ext)); i <= Math.min(n - 1, Math.ceil(cx + ext)); i++) {
          const di = i - cx, dj = j - cz, th = Math.atan2(dj, di), d0 = Math.sqrt(di * di + dj * dj);
          const edge = R * (1 + 0.16 * Math.sin(3 * th + a1) + 0.09 * Math.sin(5 * th + a2) + 0.05 * Math.sin(9 * th + a3));
          const k = j * n + i;
          if (d0 / edge < 1 + (hash(i, j) - 0.5) * 0.18) {
            mat[k] = g; this.under[k] = u; this.top[k] = u === g ? 0 : P.t;
            if (P.wet) { const mv = P.wet * G_MMAX[g] * (0.85 + 0.3 * hash(j, i)); m[k] = mv > G_MMAX[g] ? G_MMAX[g] : mv; }
          }
          if (shape && lift) {
            const d = d0 / R;
            if (lift < 0) { if (d < 1) { const t = 1 - d * d; h[k] = Math.max(0.05, h[k] + lift * t * t); } }
            else h[k] += lift * Math.exp(-d * d * 7);
          }
        }
    }
    this.dirty.fill(1);
  }
  // true where a machine shouldn't be parked at the start of a day (patches with a lift or a spring), r metres round (x, z).
  keepOff(x, z, r = 0) {
    if (!this.patches) return false;
    for (const P of this.patches) {
      if (!P.lift && !P.spring) continue;
      if (Math.hypot(x - this.ox - P.x * this.size / 64, z - this.oz - P.z * this.size / 64) < P.r * this.size / 64 * 1.45 + r) return true;
    }
    return false;
  }
  // the low spots fed from below (patches spring) keep at least that share of their ground's most water, after makeBeach
  wetSpots() {
    if (!this.patches) return;
    const n = this.n, m = this.m, shore = this.shore, mat = this.mat;
    for (const P of this.patches) {
      if (!P.spring) continue;
      const [cx, cz] = this.toCell(this.ox + P.x * this.size / 64, this.oz + P.z * this.size / 64), R = P.r * this.size / 64 / this.dx * 0.75;
      for (let j = Math.max(0, Math.floor(cz - R)); j <= Math.min(n - 1, Math.ceil(cz + R)); j++)
        for (let i = Math.max(0, Math.floor(cx - R)); i <= Math.min(n - 1, Math.ceil(cx + R)); i++) {
          const k = j * n + i, d = Math.hypot(i - cx, j - cz) / R;
          if (d >= 1 || shore[k]) continue;
          const f = P.spring * (1 - 0.5 * d * d) * G_MMAX[mat[k]];
          shore[k] = Math.max(1, Math.round(f * 254)); if (m[k] < f) m[k] = f;
        }
    }
  }

  // The beach (Eddie: "Add a small beach area to the sandbox. If dig a trench, can make lake and such!"): a cove of
  // shallow sea against the -x wall (top left of the starting view, away from the crane and the excavator's home),
  // with sand sloping gently up from it, wet near the water. The sea's surface sits BEACH_DROP below the sand round
  // it and is held there (stepWater tops it up), so it stays put until a trench from it is dug deeper than the
  // water; then the sea runs in along the trench and fills the holes it reaches.
  makeBeach(depth) {
    const n = this.n, dx = this.dx, H = this.size / 2, h = this.h, m = this.m, w = this.w, shore = this.shore;
    const sea = this.seaLevel = depth - BEACH_DROP;
    shore.fill(0);
    // how far the sea reaches out from the wall at z: a long cove with rounded ends and a softly wobbling shore
    const reach = (z) => {
      const v = z / BEACH_L, q = 1 - v * v * v * v;
      return q > 0 ? BEACH_W * Math.sqrt(q) * (1 + 0.06 * Math.sin(z * 0.55 + 1.3)) : 0;
    };
    const iN = Math.min(n, Math.ceil((BEACH_W * 1.1 + BEACH_BAND + 1) / dx));
    const j0 = Math.max(0, Math.floor((H - BEACH_L - BEACH_BAND - 1) / dx)), j1 = Math.min(n, Math.ceil((H + BEACH_L + BEACH_BAND + 1) / dx));
    const rows = j1 - j0, d = new Float32Array(iN * rows), e = new Float32Array(iN * rows);
    // distance to the nearest cell that is 0 (a two-pass chamfer over the beach's window)
    const D1 = dx, D2 = dx * Math.SQRT2;
    const chamfer = (a) => {
      for (let r = 0; r < rows; r++) for (let i = 0; i < iN; i++) {
        const q = r * iN + i;
        let v = a[q];
        if (i > 0) v = Math.min(v, a[q - 1] + D1);
        if (r > 0) { v = Math.min(v, a[q - iN] + D1); if (i > 0) v = Math.min(v, a[q - iN - 1] + D2); if (i < iN - 1) v = Math.min(v, a[q - iN + 1] + D2); }
        a[q] = v;
      }
      for (let r = rows - 1; r >= 0; r--) for (let i = iN - 1; i >= 0; i--) {
        const q = r * iN + i;
        let v = a[q];
        if (i < iN - 1) v = Math.min(v, a[q + 1] + D1);
        if (r < rows - 1) { v = Math.min(v, a[q + iN] + D1); if (i < iN - 1) v = Math.min(v, a[q + iN + 1] + D2); if (i > 0) v = Math.min(v, a[q + iN - 1] + D2); }
        a[q] = v;
      }
    };
    // which cells are sea; d: distance from the sea (the beach's slope and wet band), e: distance from land
    for (let r = 0; r < rows; r++) {
      const A = reach((j0 + r + 0.5) * dx - H);
      for (let i = 0; i < iN; i++) { const q = r * iN + i, s = (i + 0.5) * dx < A; d[q] = s ? 0 : 1e9; e[q] = s ? 1e9 : 0; }
    }
    chamfer(d); chamfer(e);
    // the sea: shallow at the waterline, deeper further out (gently everywhere, so its bed never slumps)
    for (let r = 0; r < rows; r++) for (let i = 0; i < iN; i++) {
      const q = r * iN + i;
      if (d[q] > 0) continue;
      const k = (j0 + r) * n + i, t = Math.min(1, e[q] / 2.5), dep = 0.02 + (BEACH_DEEP - 0.02) * t * t * (3 - 2 * t);
      h[k] = sea - dep; w[k] = dep; m[k] = 1; shore[k] = 255;
    }
    // the beach: sand rising smoothly from just above the water to the sandbox's own level, wet by the water
    for (let r = 0; r < rows; r++) for (let i = 0; i < iN; i++) {
      const dd = d[r * iN + i];
      if (dd >= BEACH_BAND) continue;
      const k = (j0 + r) * n + i;
      this.mat[k] = 0; this.under[k] = 0; this.top[k] = 0; this.fresh[k] = 0;
      if (dd <= 0) continue;
      const t = dd / BEACH_BAND, s = t * t * (3 - 2 * t), hi = Math.max(h[k], sea + 0.1);
      h[k] = sea + 0.025 + (hi - sea - 0.025) * s;
      const wt = Math.max(0, 1 - dd / BEACH_WET_W), f = BEACH_WET * wt * wt * (3 - 2 * wt);
      m[k] = f; shore[k] = Math.round(f * 254);
    }
    this.dirty.fill(1);
  }

  // the kind of ground at world (x, z): the nearest cell's (sand outside the box)
  materialAt(x, z) {
    const k = this.cellAt(x, z);
    return k < 0 ? (this.far?.sites?.activeAt?.(x,z)?.materialAt(x,z) ?? this.far?.store?.kindAt(x,z) ?? 0) : this.mat[k];
  }

  // how the ground feels to a wheel or track at (x, z), already adjusted for wetness: { firm, grip } 0..1.
  // Wet clay goes soft and slippery, wet soil muddy, wet sand a little firmer; gravel stays the same.
  // Pass out to fill an object of your own instead of a new one.
  groundFeel(x, z, out = {}) {
    const k = this.cellAt(x, z);
    if (k<0 && this.far?.store) {
      const active=this.far.sites?.activeAt?.(x,z);
      if(active)return active.groundFeel(x,z,out);
      const st=this.far.store.regionAt(x,z), c=st.cellOf(x,z);
      return feelOf(st.K[c],st.waterAt(x,z)>.02 ? 1 : st.M[c]/255,st.P[c],out);
    }
    let wet = k < 0 ? 0 : Math.max(this.m[k],.78*saturation(this,k));
    if (k >= 0 && this.w[k] > 0.02) wet = 1;
    // row 95: ice is hard and slick (a little slicker still with water on it)
    if (k >= 0 && this.ice !== null && this.iced(k)) {
      out.firm = ICE_FEEL.firm; out.grip = this.w[k] > 0.005 ? ICE_FEEL.wetGrip : ICE_FEEL.grip; out.sink=0; out.state = 'icy';
      return out;
    }
    // (materials.js feelOf: packed ground is a little firmer, freshly dug ground a little softer)
    if (k >= 0 && this.mat[k] === KIND.concrete && this.layers.cure(k) > 0.55)
      return feelOf(KIND.asphalt, wet, this.pack[k], out);
    return feelOf(k < 0 ? 0 : this.mat[k], wet, k < 0 ? undefined : this.pack[k], out);
  }

  // Row 95: is cell k covered in ice (its ground still at the ice's top)?
  iced(k) { const t = this.ice[k]; return t - this.h[k] < ICE_KEEP && this.h[k] - t < ICE_KEEP; }
  // ...and at world (x, z) (machines' sound, anything that wants to know)
  iceAt(x, z) { if (this.ice === null) return false; const k = this.cellAt(x, z); return k >= 0 && this.iced(k); }
  // the iced cells now (a list of cell indices; for drawing the sheet): after a slide of the window, found again
  iceCells() {
    if (this.ice === null) return this.iceList;
    if (this.iceStale) {
      const ice = this.ice, L = this.iceList;
      L.length = 0;
      for (let k = 0, N = ice.length; k < N; k++) if (ice[k] === ice[k]) L.push(k);
      this.iceStale = false;
    }
    return this.iceList;
  }

  // the nearest cell to world (x, z), or -1 outside the box
  cellAt(x, z) {
    if (!this.inside(x, z)) return -1;
    const n = this.n;
    const fi = (x - this.ox + this.size / 2) / this.dx - 0.5, fj = (z - this.oz + this.size / 2) / this.dx - 0.5;
    const i = Math.min(n - 1, Math.max(0, Math.round(fi))), j = Math.min(n - 1, Math.max(0, Math.round(fj)));
    return j * n + i;
  }

  // a deposit of thickness a of ground g lands on cell k (the height is already added by the caller).
  // The same kind as the top makes the top layer thicker; a new kind piles up in fresh until GROUND_LAYER of it has
  // landed (one big dump or many thin pours alike), then it is the top and the old top lies under it.
  // Hydraulic removal is limited to the exposed recipe. A second pass
  // must recalculate entrainment against the newly exposed bed.
  surfaceKind(k) {
    return this.fresh[k]>0 ? this.freshMat[k] : this.mat[k];
  }
  mobileDepth(k) {
    const available=this.h[k]-Math.max(.1,this.rock?.[k]||0,this.binBase?.[k]||0);
    if(available<=0)return 0;
    if(this.fresh[k]>0)return Math.min(available,this.fresh[k]);
    return this.mat[k]===this.under[k] ? available : Math.min(available,this.top[k]);
  }
  mobility(k,g) {
    const shield=this.layers.armour.size?this.layers.armour.get(this.layers.key(k))||0:0;
    return G_ERODE[g]*packHold(this.pack[k])*(g===KIND.concrete ? 1-this.layers.cure(k) : 1)*
      (1-.66*roots(this,k))*(1-.8*shield)*(1+.26*saturation(this,k));
  }
  suspend(k, amount, kind) {
    if(kind===KIND.grass)kind=KIND.soil;
    const light=G_SET[kind]<.75;
    blend(this,k,light,amount,kind);
    if(light)this.fine[k]+=amount;
    this.sed[k]+=amount;
  }
  moveSed(src,dst,amount){drift(this,src,dst,amount);}
  depositSediment(k,coarse,fines){
    fines=Math.max(0,Math.min(fines,this.fine[k],this.sed[k]));
    coarse=Math.max(0,Math.min(coarse,this.sed[k]-this.fine[k]));
    if(coarse>0)dropFraction(this,k,false,coarse);
    if(fines>0)dropFraction(this,k,true,fines);
    const amount = coarse + fines;
    this.h[k] += amount;
    this.sed[k] = Math.max(0, this.sed[k] - amount);
    this.fine[k] = Math.max(0, this.fine[k] - fines);
    return amount;
  }
  settleAll(k) {
    const f = Math.min(this.fine[k],this.sed[k]);
    this.depositSediment(k, this.sed[k]-f, f);
  }
  cover(k, g, a) {
    // Height is accounted by the caller. A trace below the sediment
    // precision floor cannot replace an existing, measurable surface film.
    if(!(a>1e-12))return;
    // Roots tear free on transport. Only the turf brush establishes sod.
    if (g===KIND.grass) g=KIND.soil;
    if (g===KIND.asphaltemulsion && a>=GROUND_LAYER) this.layers.films.set(this.layers.key(k),this.layers.seconds);
    const mat = this.mat;
    if (mat[k] === g) {
      if(g===KIND.concrete && a>=GROUND_LAYER && this.layers.cure(k)>.55)this.layers.pour(k);
      if (this.under[k] !== g) this.top[k] += a;
      this.fresh[k] = 0;
      return;
    }
    let t = a;
    if (this.freshMat[k] === g) t += this.fresh[k];
    if (t < GROUND_LAYER) { this.fresh[k] = t; this.freshMat[k] = g; return; }
    // the old top goes under; a paper-thin old top is lost into the new layer and the deeper kind stays under
    if (mat[k] === this.under[k] || this.top[k] >= GROUND_LAYER) {
      this.layers.bury(k);
      this.under[k] = mat[k];
    }
    if (g === KIND.concrete) this.layers.pour(k);
    mat[k] = g;
    this.top[k] = this.under[k] === g ? 0 : t;
    this.fresh[k] = 0;
  }
  // t of the cell's height was taken off the top (the height is already lowered by the caller): the fresh dusting
  // goes first, then the top layer, and a top dug right through shows the kind under it
  lose(k, t) {
    if(this.layers.armour.size){
      const key=this.layers.key(k),a=this.layers.armour.get(key);
      if(a){if(a<=t*8)this.layers.armour.delete(key);else this.layers.armour.set(key,a-t*8);}
    }
    const f = this.fresh[k];
    if (f > 0) { if (f >= t) { this.fresh[k] = f - t; return; } this.fresh[k] = 0; t -= f; }
    const u = this.under[k];
    if (this.mat[k] === u) return;
    const r = this.top[k] - t;
    if (r > 0) this.top[k] = r; else { this.mat[k] = u; this.top[k] = 0; this.layers.expose(k, -r); }
  }
  // what a bite of t off the top of cell k is made of, added into gs (by kind)
  bitePart(k,gs,kind,q,parts) {
    gs[kind]+=q;
    if(parts?.water){
      parts.sampled=true;
      parts.water[kind]+=q*this.m[k];
      parts.packing[kind]+=q*this.pack[k]/255;
    }
  }
  biteKinds(k, t, gs, parts) {
    const f = this.fresh[k];
    if (f > 0) { const a = f < t ? f : t; this.bitePart(k,gs,this.freshMat[k],a,parts); t -= a; }
    if (t <= 0) return;
    const g = this.mat[k], u = this.under[k];
    const bulk = g===KIND.grass ? KIND.soil : g;
    if (g === u) { this.bitePart(k,gs,bulk,t,parts); return; }
    const a = this.top[k] < t ? this.top[k] : t;
    this.bitePart(k,gs,bulk,a,parts);
    let rest = t-a, kind = u;
    let layer = rest > 0 && this.layers.buried.size ? this.layers.buried.get(this.layers.key(k)) : null;
    while (layer && rest > 0) {
      const amount = Math.min(layer.depth, rest);
      this.bitePart(k,gs,kind===KIND.grass ? KIND.soil : kind,amount,parts);
      rest -= amount;
      kind = layer.kind;
      layer = layer.below;
    }
    this.bitePart(k,gs,kind===KIND.grass ? KIND.soil : kind,rest,parts);
  }
  // Quick build (build.js): cell k becomes ground g, topT thick, over kind u (u === g: one kind all the way down)
  setGround(k, g, u = g, topT = 0) {
    const key = this.layers.key(k);
    this.layers.buried.delete(key);
    this.layers.pours.delete(key);
    this.layers.films.delete(key);
    if (g === KIND.concrete) this.layers.pour(k);
    this.mat[k] = g; this.under[k] = u; this.top[k] = u === g ? 0 : Math.max(GROUND_LAYER, topT); this.fresh[k] = 0;
  }
  // Quick build: set the water at cell k to v (kept in the water bookkeeping; call wakeCells over the cells after)
  setWaterCell(k, v) {
    const n = this.n, B = BLOCK, b = (((k / n) | 0) / B | 0) * this.nb + ((k % n) / B | 0);
    const d = v - this.w[k];
    if (d === 0) return;
    this.w[k] = v;
    this.blockW[b] += d;
    this.waterTotal += d;
    if (d > 0) { this.poured += d; this.wetBlock[b] = 1; } else this.dried -= d;
    this.wake[b] = W_WAKE; this.wdirty[b] = 1;
    this.waterOn = true; this.pourFrame = this.frame;
  }

  wakeCells(i0, j0, i1, j1) {
    const B = BLOCK, nb = this.nb, n = this.n, wet = this.wetBlock, wake = this.wake;
    // only the blocks holding the changed cells (and one cell round them) settle and are redrawn: a cell's slope looks
    // one cell out, so nothing further can have been tipped by this edit (settle wakes on outwards as slides spread),
    // and the terrain redraws a block's cells, one cell round it for the normals and three for the dent measure, so a
    // neighbour whose own cells did not change looks just the same. (Waking and redrawing all nine for every shovel
    // dab or wheel rut was most of settle's and the terrain's work with many machines busy.)
    // The same blocks wake the water when there is any in or next to them: the water runs its awake blocks and the
    // ring round them, so every edge that touches a changed cell is worked, and water further off wakes as it moves.
    const di0 = Math.max(0, Math.floor((i0 - 1) / B)), dj0 = Math.max(0, Math.floor((j0 - 1) / B));
    const di1 = Math.min(nb - 1, Math.floor(Math.min(n - 1, i1 + 1) / B)), dj1 = Math.min(nb - 1, Math.floor(Math.min(n - 1, j1 + 1) / B));
    for (let bj = dj0; bj <= dj1; bj++) for (let bi = di0; bi <= di1; bi++) {
      const b = bj * nb + bi;
      this.dirty[b] = 1; this.awake[b] = 1;
      // moved sand can let standing water flow again
      // (a dry block wakes only for wet neighbours whose water sleeps: an awake one already works the ring round it)
      let near = wet[b];
      if (!near) for (let y = Math.max(0, bj - 1); y <= Math.min(nb - 1, bj + 1) && !near; y++) for (let x = Math.max(0, bi - 1); x <= Math.min(nb - 1, bi + 1); x++) { const c = y * nb + x; if (wet[c] && !wake[c]) { near = 1; break; } }
      if (near) { this.wake[b] = W_WAKE; this.waterOn = true; }
    }
  }

  markDirtyCells(i0, j0, i1, j1) {
    const B = BLOCK, nb = this.nb;
    for (let bj = Math.max(0, Math.floor(j0 / B)); bj <= Math.min(nb - 1, Math.floor(j1 / B)); bj++)
      for (let bi = Math.max(0, Math.floor(i0 / B)); bi <= Math.min(nb - 1, Math.floor(i1 / B)); bi++)
        this.dirty[bj * nb + bi] = 1;
  }

  // ---------- edits (all conserve sand) ----------

  // Row 95: the ice thaws (thaw 0..1, the sun's warmth on it: weather.js). Each iced cell gives back up to ICE_THAW * thaw
  // * dt of its ice as water on it; a cell whose ice has all gone, or that was dug into or buried, is ice no more.
  meltIce(dt) {
    const ice = this.ice, base = this.iceB, h = this.h, w = this.w, L = this.iceCells(), n = this.n, B = BLOCK, nb = this.nb;
    const most = ICE_THAW * this.thaw * dt;
    let changed = false, gone = false;
    for (let q = 0; q < L.length; q++) {
      const k = L[q];
      if (ice[k] !== ice[k]) continue;
      if (!this.iced(k)) { ice[k] = NaN; gone = changed = true; continue; }
      const th = h[k] - base[k];
      const a = th < most ? (th > 0 ? th : 0) : most;
      const b = (((k / n) | 0) / B | 0) * nb + ((k % n) / B | 0);
      if (a > 0) {
        h[k] -= a; w[k] += a; this.blockW[b] += a; this.frozen -= a;
        this.wetBlock[b] = 1; this.wake[b] = W_WAKE; this.wdirty[b] = 1; this.dirty[b] = 1;
      }
      if (th - a <= 1e-4) { ice[k] = NaN; gone = true; } else ice[k] = h[k];
      changed = true;
    }
    if (gone) this.iceStale = true;
    if (changed) { this.iceVer++; this.waterOn = true; }
  }

  // Remove sand above a cutting height inside a disc. Returns the volume taken
  // (in cell-height units: sum of height removed), never more than maxVol.
  // Move a fraction of a real bite sideways over the cheeks of the bucket.
  // Return only the captured part, so the ridge never creates additional soil.
  spillEdges(x, z, dx, dz, radius, volume, wet, kind) {
    const len = Math.hypot(dx,dz);
    if (len < 1e-5 || volume < .001 || !this.inside(x,z,radius*1.6)) return volume;
    const grain = GROUND[kind];
    const fraction = Math.min(.19, (.045 + .10*grain.roll + .035*grain.grain) * (1-.46*wet));
    const spill = volume * fraction;
    const sx = -dz/len * radius*1.12, sz = dx/len * radius*1.12;
    const bias = .5 + .24*Math.tanh((this.heightAt(x-sx,z-sz)-this.heightAt(x+sx,z+sz))/radius);
    this.addMound(x+sx,z+sz,radius*.49,spill*bias,wet,kind,true);
    this.addMound(x-sx,z-sz,radius*.49,spill*(1-bias),wet,kind,true);
    return volume-spill;
  }

  // Tooth and blade cuts share the local shear response. Rock substrate
  // and cured concrete have their own fracture limits after this step.
  biteFraction(k,depth){
    const m=this.mat[k], grade=GRADES[m];
    const wet=this.w[k]>.02 ? GROUND[m].mMax : this.m[k];
    const effort=cuttingEffort(m,depth,wet,this.pack[k]/255)*(1+.55*roots(this,k))*(1-.22*saturation(this,k));
    const rough=(this.grit[k]-127.5)/128;
    const interlock=grade.cover*grade.radius/this.dx;
    return 1/(1+(.46*effort+.31*interlock)*(1+grade.spread*.76*rough));
  }

  cutBelow(x, z, r, cutY, maxVol, outMoist, opts) {
    if (maxVol <= 0) return 0;
    if (this.grainCut) this.grainCut(x, z, r, cutY);   // (row 67, the hybrid: loose grains lying here go in with the cut)
    const n = this.n;
    const [ci, cj] = this.toCell(x, z);
    const rc = r / this.dx;
    const i0 = Math.max(0, Math.floor(ci - rc)), i1 = Math.min(n - 1, Math.ceil(ci + rc));
    const j0 = Math.max(0, Math.floor(cj - rc)), j1 = Math.min(n - 1, Math.ceil(cj + rc));
    const rock = this.rock;
    const steep = !!(opts && opts.steep);
    const bevel = opts && opts.bevel !== undefined ? opts.bevel : 0.25;
    let want = 0;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const d = Math.hypot(i - ci, j - cj) / rc;
      if (d > 1) continue;
      const c = steep ? cutY + Math.pow(Math.min(1, d), 3) * r * (0.28 + bevel * 0.45) : cutY + (1 - Math.cos(Math.min(1, d) * Math.PI / 2)) * r * 0.5;
      const k = j * n + i;
      if (this.h[k] > c) want += this.h[k] - Math.max(0, c);
    }
    if (want <= 0) { if (outMoist) outMoist.mat = this.materialAt(x, z); return 0; }
    const f = Math.min(1, maxVol / want);
    let got = 0, mo = 0;
    const gs = this._gs;
    gs.fill(0);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const d = Math.hypot(i - ci, j - cj) / rc;
      if (d > 1) continue;
      const c = steep ? cutY + Math.pow(Math.min(1, d), 3) * r * (0.28 + bevel * 0.45) : cutY + (1 - Math.cos(Math.min(1, d) * Math.PI / 2)) * r * 0.5;
      const k = j * n + i;
      if (this.h[k] > c) {
        const depth=this.h[k]-Math.max(0,c);
        let take=depth*f*(opts?.breaker?1:this.biteFraction(k,depth)),hard=0;
        if(this.binBase?.[k])take=Math.min(take,Math.max(0,this.h[k]-this.binBase[k]));
        // the preserve's rock: the part of the bite below the rock's top comes away slowly, and broken loose it is gravel
        if (rock !== null && this.h[k] - take < rock[k]) {
          const soft = Math.max(0, this.h[k] - rock[k]);
          hard = (take - soft) * ROCK_CUT;
          take = soft + hard;
        } else if (rock === null && (this.mat[k] === 6 || this.mat[k] === 7)) take *= 0.4;   // poured rock: chunky and slow to dig
        const mk = this.surfaceKind(k);
        if (this.mat[k] === KIND.concrete && !opts?.breaker) take *= 1 - 0.97 * this.layers.cure(k);

        hard = Math.min(hard,take);
        this.h[k] -= take;
        if(this.layers.deep.size)exposeSeep(this,k,take);
        got += take;
        mo += take * this.m[k];
        // what the bite takes: the top layer first, then what lies under it
        if (hard > 0) { this.bitePart(k,gs,2,hard,opts?.parts); this.biteKinds(k, take - hard, gs,opts?.parts); } else this.biteKinds(k, take, gs,opts?.parts);
        this.lose(k, take);
        if (this.w[k] > 0.015 && take > 0) {
          const suspRate = GROUND[mk].delivery.cutCloud;
          if (suspRate > 0) {
            // A cut through a veneer cannot borrow a cloud from the next layer.
            const extra = this.surfaceKind(k)===mk ? Math.min(this.mobileDepth(k), take*suspRate) : 0;
            if (extra > 0) {
              this.h[k] -= extra;
              this.suspend(k, extra, mk);
              this.lose(k, extra);
              const b = ((j / BLOCK) | 0) * this.nb + ((i / BLOCK) | 0);
              this.wdirty[b] = 1; this.sedBlock[b] = 1;
            }
          }
        }
        // Preserve native bank compaction/cohesion on cohesive ground so cut walls stand steep; gently loosen granular rims
        const p = this.pack[k];
        if (p) {
          const mk = this.mat[k];
          const coh = G_HD[mk] >= 0.1 || (G_HK[mk] >= 0.35 && (mk !== 0 || this.m[k] >= 0.08));
          this.pack[k] = coh ? Math.max(p >= 118 ? 118 : p, Math.round(p * 0.94)) : Math.round(p * 0.72);
        }
      }
    }
    if (outMoist) {
      outMoist.v = got > 0 ? mo / got : 0;
      // the kind of ground most of the bite was (ties go to the lower index)
      let best = 0;
      for (let q = 1; q < gs.length; q++) if (gs[q] > gs[best]) best = q;
      outMoist.mat = best;
      if(got>.001 && this.onBite)this.onBite(x,z,GROUND[best].name,got,outMoist.v);
      if(opts?.parts)for(let k=0;k<gs.length;k++)opts.parts[k]+=gs[k];
    }
    this.wakeCells(i0, j0, i1, j1);
    return got;
  }

  // Return a share of a cut with its actual composition. _gs is valid
  // until the next cut. Multi-sample blades supply their own accumulator.
  returnCut(x,z,r,share,moist,whole=false,parts=this._gs) {
    for(let g=0;g<parts.length;g++){
      const v=parts[g]*share;
      if(v>0)this.addMound(x,z,r,v,moist,g,whole);
    }
  }

  // Add a heap of the given volume (cell-height units). mat (optional): the kind of ground it is made of;
  // it covers the cells where it lands (see cover). Without it the mound is more of the ground it lands on.
  // A dump does not stand where it lands. Loose material tipped onto a pile runs down at once until every flank is at
  // its angle of repose (Mohr-Coulomb: tan(phi) for loose, uncemented grains; cohesion adds strength to a cut wall
  // of undisturbed ground, not to a loose heap, and no loose heap holds much past 45 degrees). Only the dumped
  // material moves (ad: how much each cell was given), and it moves conservatively, steepest side first, so the volume
  // is kept. Without this a bucketful of damp clay or soil piled up as a needle that the slow settling never brought down.
  relaxDump(i0, j0, i1, j1, ad, AW, g, M = 4, maxPass = 32) {
    const n = this.n, h = this.h, m = this.m, w = this.w, mat = this.mat, dx = this.dx;
    const bi0 = Math.max(1, i0 - M), bi1 = Math.min(n - 2, i1 + M), bj0 = Math.max(1, j0 - M), bj1 = Math.min(n - 2, j1 + M);
    const BW = bi1 - bi0 + 1, BH = bj1 - bj0 + 1, budSz = BW * BH;
    if (budSz <= 0) return;
    if (budSz > this._rdBud.length) this._rdBud = new Float32Array(budSz);
    const bud = this._rdBud;
    bud.fill(0, 0, budSz);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const a = ad[(j - j0) * AW + (i - i0)];
      if (a > 0 && i >= bi0 && i <= bi1 && j >= bj0 && j <= bj1) bud[(j - bj0) * BW + (i - bi0)] = a;
    }
    const mx=G_MMAX[g],tL=G_TL[g], grade=GRADES[g];
    const ex = this._rdEx, NI = FNI, NJ = FNJ, ND = this._rdND;
    for (let pass = 0; pass < maxPass; pass++) {
      let moved = 0;
      const tick = this._rdTick++ & 3;
      const revX = tick & 1, revZ = (tick >> 1) & 1;
      for (let jj = 0; jj < BH; jj++) {
        const j = revZ ? bj1 - jj : bj0 + jj;
        for (let ii = 0; ii < BW; ii++) {
          const i = revX ? bi1 - ii : bi0 + ii;
          const b = (j - bj0) * BW + (i - bi0), bk = bud[b];
          if (bk <= 1e-6) continue;
          const k = j * n + i, hk = h[k];
          const jit = G_JMIN[g] + (this.rough[k] * 0.45 + this.grit[k] * 0.55) * G_JSP[g];
          let sum = 0, big = 0;
          for (let q = 0; q < 8; q++) {
            const i2 = i + NI[q], j2 = j + NJ[q];
            ex[q] = 0;
            if (i2 < 0 || j2 < 0 || i2 >= n || j2 >= n) continue;
            const k2 = j2 * n + i2;
            let mm = (m[k] + m[k2]) * 0.5;
            if (mm < 0) mm = 0; else if (mm > mx) mm = mx;
            let t=Math.tan(strengthAt(g,GROUND[g].loose,mm)*Math.PI/180)*jit;
            // Irregular runout. Correlated pockets of lower grip accept
            // lobes of the slide first. No material is added or subtracted.
            t*=1+grade.spread*.63*(this.grit[k2]/127.5-1);
            if(g===KIND.asphaltemulsion)t=.001;
            if (w[k2] > 0.03 || w[k] > 0.03) t = tL;
            if (t > RD_CAP) t = RD_CAP;
            const e = hk - h[k2] - t * ND[q];
            if (e > 1e-4) {
              const wq = e * Math.sqrt(e) / ND[q];
              ex[q] = wq; sum += wq;
              if (e > big) big = e;
            }
          }
          if (sum <= 0) continue;
          let amount = big * 0.42;
          if (amount > bk) amount = bk;
          for (let q = 0; q < 8; q++) {
            if (ex[q] <= 0) continue;
            const i2 = i + NI[q], j2 = j + NJ[q], k2 = j2 * n + i2, a = amount * ex[q] / sum;
            const h2 = h[k2], d2 = h2 < M_MIX ? h2 : M_MIX;
            this.cover(k2, g, a);
            const mv = (m[k2] * d2 + m[k] * a) / Math.max(1e-6, d2 + a), mx2 = G_MMAX[mat[k2]];
            m[k2] = mv > mx2 ? mx2 : mv;
            h[k2] = h2 + a;
            const pk = this.pack[k2]; if (pk) this.pack[k2] = a >= 0.033 ? 0 : pk * (1 - a * 30);
            if (i2 >= bi0 && i2 <= bi1 && j2 >= bj0 && j2 <= bj1) bud[(j2 - bj0) * BW + (i2 - bi0)] += a;
          }
          h[k] = hk - amount; bud[b] = bk - amount;
          this.lose(k, amount);
          const pk0 = this.pack[k]; if (pk0) this.pack[k] = 0;
          moved += amount;
        }
      }
      if (moved < 2e-4) break;
    }
    this.wakeCells(bi0, bj0, bi1, bj1);
  }

  addMound(x, z, r, vol, moist = 0, mat = -1, whole = false) {
    if (vol <= 0) return;
    const n = this.n;
    // A bucketful never lands as one neat cone: it tumbles out as two to four clods of different sizes a little
    // apart, so heaps built up dump by dump come out humped and uneven, like real dirt piles.
    if (!whole && r >= 0.45) {
      const c = 2 + Math.floor(simDice() * 3);
      const wts = []; let ws = 0;
      for (let q = 0; q < c; q++) { const v = 0.4 + simDice(); wts.push(v); ws += v; }
      const a0 = simDice() * Math.PI * 2;
      for (let q = 0; q < c; q++) {
        const a = a0 + q * (Math.PI * 2 / c) + (simDice() - 0.5), d = r * (q === 0 ? 0.15 : 0.35 + simDice() * 0.3);
        this.addMound(x + Math.cos(a) * d, z + Math.sin(a) * d, r * (0.55 + 0.3 * wts[q] / ws * c / 1.4), vol * wts[q] / ws, moist, mat, true);
      }
      return;
    }
    const g = mat >= 0 && mat < GROUND.length ? mat | 0 : -1;
    const [ci, cj] = this.toCell(x, z);
    const rc = Math.max(1.5, r*(g<0?1:depositShape(g,moist).width) / this.dx);
    const i0 = Math.max(0, Math.floor(ci - rc)), i1 = Math.min(n - 1, Math.ceil(ci + rc));
    const j0 = Math.max(0, Math.floor(cj - rc)), j1 = Math.min(n - 1, Math.ceil(cj + rc));
    const centerK = this.idx(Math.round(Math.min(n - 1, Math.max(0, ci))), Math.round(Math.min(n - 1, Math.max(0, cj))));
    const gUse = g >= 0 ? g : this.mat[centerK];
    const lump = G_LUMP[gUse];
    const sx = simDice() * 1000, sz = simDice() * 1000, lf = Math.max(1.2, rc * 0.45);
    const clod = (i, j) => { const v = vnoise(i / 2.2 + sz, j / 2.2 + sx); return v > 0.6 ? Math.min(32, (v - 0.6) * 80) : 0; };
    const form=depositShape(gUse,moist);
    const spread=GRADES[gUse].spread, angle=sx*.57, ca=Math.cos(angle),sa=Math.sin(angle);
    const ratio=1+spread*(.32+.93*(sz%1));
    const shape=(i,j,d)=>{
      const u=(i-ci)*ca+(j-cj)*sa, v=(j-cj)*ca-(i-ci)*sa;
      const lens=(Math.hypot(u,v*ratio)*(1-form.block)+Math.max(Math.abs(u),Math.abs(v*ratio))*form.block)/rc;
      const weight=Math.max(.08,1+lump*1.33*(vnoise(i/lf+sx,j/lf+sz)-.5));
      return (1-d)*.08+depositWeight(lens,weight-1,form)*weight;
    };
    let wsum = 0;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const d = Math.hypot(i - ci, j - cj) / rc;
      if (d < 1) wsum += shape(i, j, d);
    }
    if (wsum <= 0) { // fall back to the nearest cell
      const k = centerK, mk = g >= 0 ? g : this.mat[k];
      const sh = this.w[k] > 0.015 ? GROUND[mk].delivery.depositCloud : 0;
      const susp = vol * sh, land = vol - susp;
      this.h[k] += land;
      this.cover(k, mk, land);
      this.pack[k] = 0;
      if (susp > 0) {
        this.suspend(k, susp, mk);
        const ci0 = k % n, cj0 = (k / n) | 0, b = ((cj0 / BLOCK) | 0) * this.nb + ((ci0 / BLOCK) | 0);
        this.wdirty[b] = 1; this.sedBlock[b] = 1; this.wake[b] = W_WAKE; this.waterOn = true;
      }
    } else {
      const AW = i1 - i0 + 1, adSz = AW * (j1 - j0 + 1);
      let ad = null;
      if (vol > 1e-4) {
        if (adSz > this._rdAd.length) this._rdAd = new Float32Array(adSz);
        ad = this._rdAd;
        ad.fill(0, 0, adSz);
      }
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const d = Math.hypot(i - ci, j - cj) / rc;
        if (d >= 1) continue;
        const k = j * n + i;
        const a = vol * shape(i, j, d) / wsum;   // a lumpy cone, the shape stuff takes as it pours down
        const mk = g >= 0 ? g : this.mat[k];
        const sh = this.w[k] > 0.015 ? GROUND[mk].delivery.depositCloud : 0;
        const susp = a * sh, land = a - susp;
        if (ad) ad[(j - j0) * AW + (i - i0)] = land;
        const h0 = this.h[k];
        const d0 = h0 < M_MIX ? h0 : M_MIX;
        this.h[k] = h0 + land;
        this.cover(k, mk, land);
        { const mv = (this.m[k] * d0 + moist * land) / Math.max(1e-6, d0 + land), mxk = G_MMAX[this.mat[k]]; this.m[k] = mv > mxk ? mxk : mv; }
        const p = this.pack[k]; if (p) this.pack[k] = land >= 0.033 ? 0 : p * (1 - land * 30);
        if (susp > 0) {
          this.suspend(k, susp, mk);
          const b = ((j / BLOCK) | 0) * this.nb + ((i / BLOCK) | 0);
          this.wdirty[b] = 1; this.sedBlock[b] = 1; this.wake[b] = W_WAKE; this.waterOn = true;
        }
      }
      if (ad) this.relaxDump(i0, j0, i1, j1, ad, AW, gUse, r >= 0.3 ? 4 : 3, r >= 0.3 ? 32 : 12);
      // Freshly dumped soil lands loose (pack = 0; at most gentle clod cl <= 32 for sticky clay lump >= 0.9).
      if (lump >= 0.9) {
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
          const d = Math.hypot(i - ci, j - cj) / rc;
          if (d >= 1) continue;
          const k = j * n + i;
          this.pack[k] = clod(i, j);
        }
      }
    }
    this.wakeCells(i0, j0, i1, j1);
  }

  // A finger dragged through the sand: a shallow furrow, sand pushed up on both sides.
  plow(x0, z0, x1, z1, r, depth) {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const steps = Math.max(1, Math.ceil(len / (this.dx * 0.6)));
    const dirx = len > 1e-6 ? (x1 - x0) / len : 1, dirz = len > 1e-6 ? (z1 - z0) / len : 0;
    let moved = 0;
    const mo = { v: 0 };
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
      if (!this.inside(x, z)) continue;
      // cut to a little below the local surface, capped per step so a stroke stays a gentle furrow
      const ground = this.heightAt(x, z);
      const cut = Math.max(0, ground - depth);
      const got = this.cutBelow(x, z, r, cut, 0.06 * (r / this.dx) ** 2, mo);
      if (got <= 0) continue;
      moved += got;
      // push to both sides of the stroke
      const px = -dirz, pz = dirx;
      const off = r * 1.25;
      this.returnCut(x + px * off, z + pz * off, r * 0.8, 0.5, mo.v);
      this.returnCut(x - px * off, z - pz * off, r * 0.8, 0.5, mo.v);
    }
    return moved;
  }

  // A blade pushing sand (the bulldozer). It really moves the sand and keeps every grain of it: each frame the cutting
  // edge sweeps a thin strip, takes everything above cutY there, and lays it back down at once in front of the blade,
  // heaviest right against it and thinning out ahead. So the heap (the berm) is real sand in the heightfield that
  // grows as the blade cuts, rides along in front of it (the edge reaches it again and throws it on ahead) and is left
  // as a pile where the push ends. Some of it rolls off the blade's ends into low ridges beside the cut (windrows), more
  // the fuller the blade is, and once the heap stands higher than the blade (hMax) the extra spills over the top onto
  // the cut behind. The heap's flanks and front then slump to their angle of repose in settle like any other sand, and
  // hollows in front of the blade fill with the heap's sand up to cutY (the edge only takes what is above cutY).
  //   st      the push's own state: {} at the start of each push, kept between frames (where the edge was last frame,
  //           how high the heap stands against the blade)
  //   cx, cz  the middle of the cutting edge; fx, fz: the way the blade is going (unit); halfW: half its width
  //   cutY    the height it cuts to; hMax: how high the heap can stand against the blade before it spills over
  //   out     (optional) what happened this frame: got (sand cut), face (the heap's height against the blade, above
  //           cutY), fwd / side / top (where the cut sand went), moist, mat
  // Only a small box round the blade is looked at (about 40 x 40 cells), so it costs next to nothing.
  bladePush(st, cx, cz, fx, fz, halfW, cutY, hMax, out = null) {
    const n = this.n, dx = this.dx, H = this.h, M = this.m, pk = this.pack, rock = this.rock;
    const rx = fz, rz = -fx;
    if (out) { out.got = 0; out.face = st.face || 0; out.fwd = 0; out.side = 0; out.top = 0; out.moist = 0; out.mat = -1; }
    if (st.px === undefined) { st.px = cx; st.pz = cz; st.fx = fx; st.fz = fz; st.face = 0; return 0; }
    if (this.grainPush) this.grainPush(cx, cz, fx, fz, halfW, (cx - st.px) * fx + (cz - st.pz) * fz);   // (row 67: loose grains in the way ride ahead)
    // the strip between the blade and the tracks: anything above cutY there is taken every frame (sand that slumps
    // back off the heap can't get past the blade; settle alone would let it run back under it)
    // st.band (optional, set once by the machine): how far back that strip reaches. A bulldozer gives 1.3, the whole
    // strip up to its tracks, which roll it flat (row 82: with 0.7 the sand slumping in behind left 5 cm lumps on the
    // cut, dozerpath.mjs); a loader's bucket keeps 0.7 (its front wheels; a longer strip upsets its loading, ycyclecheck)
    const BAND = st.band || 0.7;
    const BACK = 1.35, TOP0 = 0.85;   // spill over the top lands between these distances behind the edge
    const SIDE = 0.45;   // spill off the ends lands this far out past them
    const LMAX = 1.3, TANR = 0.62;   // the heap reaches ahead to its height over its slope, at most LMAX
    const L = Math.min(LMAX, Math.max(3 * dx, st.face / TANR + 2 * dx));
    const reach = halfW + SIDE + dx;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let q = 0; q < 2; q++) {
      const ax = q ? st.px : cx, az = q ? st.pz : cz;
      for (let e = 0; e < 4; e++) {
        const a = e & 1 ? L : -BACK, l = e & 2 ? reach : -reach;
        const x = ax + fx * a + rx * l, z = az + fz * a + rz * l;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z;
      }
    }
    const half = this.size / 2;
    const i0 = Math.max(0, Math.floor((x0 - this.ox + half) / dx - 0.5)), i1 = Math.min(n - 1, Math.ceil((x1 - this.ox + half) / dx - 0.5));
    const j0 = Math.max(0, Math.floor((z0 - this.oz + half) / dx - 0.5)), j1 = Math.min(n - 1, Math.ceil((z1 - this.oz + half) / dx - 0.5));
    const done = () => { st.px = cx; st.pz = cz; st.fx = fx; st.fz = fz; };
    if (i0 > i1 || j0 > j1) { done(); return 0; }
    const CAP = 8192;
    const ks = this._bk || (this._bk = new Int32Array(CAP)), ws = this._bw || (this._bw = new Float32Array(CAP)), ty = this._bt || (this._bt = new Uint8Array(CAP));
    const sw = this._bs || (this._bs = new Float64Array(4));   // weight in front, off the right end, off the left end, over the top
    sw.fill(0);
    const gs = this._gs;
    gs.fill(0);
    let nc = 0, got = 0, mo = 0, hf = 0, nf = 0, vol = 0;
    const adv = Math.max(0, (cx - st.px) * fx + (cz - st.pz) * fz);   // how far the edge went on this frame
    for (let j = j0; j <= j1; j++) {
      const z = (j + 0.5) * dx - half + this.oz, ez = z - cz;
      for (let i = i0; i <= i1; i++) {
        const x = (i + 0.5) * dx - half + this.ox, ex = x - cx;
        const l = ex * rx + ez * rz, al = l < 0 ? -l : l;
        if (al > reach) continue;
        const a = ex * fx + ez * fz, k = j * n + i;
        let t = -1, w = 0;
        let edge = cutY;
        if (st.passFloor && a >= -BACK && a <= L && al <= halfW) {
          // World coordinates keep the same limit after the terrain window scrolls.
          const key = Math.floor(x / dx) * 1048576 + Math.floor(z / dx);
          if (!st.passFloor.has(key)) st.passFloor.set(key, H[k] - st.maxDepth);
          edge = Math.max(st.passFloor.get(key), cutY + l * st.roll);
        }
        if (al <= halfW) {
          if (a <= 0) {
            if (a < -BACK) continue;
            // swept by the edge this frame (it was in front of it last frame), or right under it: cut to cutY
            if (a > -BAND || (x - st.px) * st.fx + (z - st.pz) * st.fz > 0) {
              const hk = H[k];
              if (hk > edge + 1e-5) {
                if (this.mat[k]===KIND.concrete && this.layers.cure(k)>.55) continue;
                let take = (hk-edge)*this.biteFraction(k,hk-edge), hard = 0;
                if(this.binBase?.[k])take=Math.min(take,Math.max(0,hk-this.binBase[k]));
                // the preserve's rock: a blade only scrapes a little off it; poured rock is chunky and slow
                if (rock !== null && hk-take < rock[k]) {
                  const soft = Math.max(0, hk - rock[k]);
                  hard = (take - soft) * ROCK_CUT * 0.15;
                  take = soft + hard;
                } else if (rock === null && (this.mat[k] === 6 || this.mat[k] === 7)) take *= 0.4;
                if (take > 0) {
                  H[k] = hk - take;
                  got += take; mo += take * M[k];
                  if (hard > 0) { gs[2] += hard; this.biteKinds(k, take - hard, gs); } else this.biteKinds(k, take, gs);
                  this.lose(k, take);
                  pk[k] = 0;
                }
              }
              continue;
            }
            if (a <= -TOP0 && al <= halfW * 0.85) { t = 3; w = 1; }
          } else {
            if (a <= 2.2 * dx) { hf += H[k] - cutY; nf++; }
            if (a <= L) {
              t = 0; w = (1 - a / L) * (al > halfW - 0.3 ? 0.55 : 1) + 0.04;
              if (H[k] > cutY) vol += H[k] - cutY;
            }
          }
        } else if (a >= -0.3 && a <= L * 0.6 + 0.15) { t = l > 0 ? 1 : 2; w = 1 - (al - halfW) / (SIDE + dx); }
        if (t < 0 || nc >= CAP) continue;
        ks[nc] = k; ws[nc] = w; ty[nc] = t; sw[t] += w; nc++;
      }
    }
    // how high the heap stands against the blade (smoothed: the strip measured moves on cell by cell)
    const face = Math.max(0, nf ? hf / nf : 0);
    st.face += (face - st.face) * 0.35;
    done();
    if (got <= 0) { if (out) out.face = st.face; return 0; }
    let km = 0;
    for (let q = 1; q < gs.length; q++) if (gs[q] > gs[km]) km = q;
    const moist = mo / got;
    // row 67, method 7 (?grains=mpm, grains.js): the blade of the machine being driven hands what it cuts to the sand
    // points instead, and its steel pushes them (mpm.js). The hook answers the points' heap height against the blade,
    // or -1 when they are full (the heap is built here as before).
    const mixed=gs[km]<got-1e-8;
    if (this.grainBlade && !mixed) {
      const heap = this.grainBlade(cx, cz, fx, fz, halfW, cutY, got, moist, km, adv);
      if (heap >= 0) {
        st.face = Math.max(st.face, heap);
        this.wakeCells(i0, j0, i1, j1);
        if (out) { out.got = got; out.face = st.face; out.fwd = got; out.side = 0; out.top = 0; out.moist = moist; out.mat = km; }
        return got;
      }
    }
    // where the cut sand goes: mostly back in front (most of what the edge takes is the heap itself, thrown on ahead
    // again). Off the ends: a share of the heap for each bit of ground covered, more as the blade fills. Over the top:
    // once the heap stands higher than the blade, a share of what it holds beyond what the blade can hold.
    const fill = st.face / Math.max(0.05, hMax);
    const room = 2 * halfW * 0.5 * hMax * hMax / TANR / (dx * dx);   // the heap a full blade holds (cell-height units)
    let side = Math.min(got * 0.6, vol * adv * (0.04 + 0.3 * Math.max(0, fill - 0.5)));
    let top = fill > 1 ? Math.min(got * 0.6 - side, Math.max(0, vol - room) * 0.12 + vol * adv * (fill - 1)) : 0;
    if (top < 0) top = 0;
    // (row 83: an overfull blade sheds what it can't hold off its ends into the ridges, and only a heap standing well
    // over it rolls a little over the top.
    // Spilt over the top it fell back on the cut it came from, and the next frame cut it again: the lane went up and
    // down under the blade and hardly got any lower, pass after pass)
    if (sw[1] || sw[2]) { const k = fill > TOP_FILL ? TOP_SHARE : 0; side += top * (1 - k); top *= k; }
    if (!sw[3]) top = 0;
    if (!sw[1] && !sw[2]) side = 0;
    const fwd = got - side - top;
    const share = this._bq || (this._bq = new Float64Array(4));
    share[0] = sw[0] > 0 ? fwd / sw[0] : 0;
    const sR = sw[1] > 0 ? (sw[2] > 0 ? side * 0.5 : side) : 0, sL = side - sR;
    share[1] = sw[1] > 0 ? sR / sw[1] : 0; share[2] = sw[2] > 0 ? sL / sw[2] : 0;
    share[3] = sw[3] > 0 ? top / sw[3] : 0;
    const put = (k, a) => {
      const h0 = H[k];
      const d0 = h0 < M_MIX ? h0 : M_MIX; M[k] = (M[k] * d0 + moist * a) / Math.max(1e-6, d0 + a);
      H[k] = h0 + a;
      // Keep unlike spoil in patches. Prefer material already against
      // the blade here, then spend the largest remaining constituent.
      if(!mixed)this.cover(k,km,a);
      else{
        let left=a,kind=this.mat[k];
        while(left>1e-10){
          if(gs[kind]<=1e-10){
            kind=0;
            for(let t=1;t<gs.length;t++)if(gs[t]>gs[kind])kind=t;
            if(gs[kind]<=1e-10)break;
          }
          const amount=Math.min(left,gs[kind]);
          this.cover(k,kind,amount);
          gs[kind]-=amount;left-=amount;
        }
      }
      pk[k] = 0;
    };
    for (let q = 0; q < nc; q++) { const a = share[ty[q]] * ws[q]; if (a > 0) put(ks[q], a); }
    if (!(sw[0] > 0) && fwd > 0) {
      // nothing in front inside the box (pushing out at its edge): the sand stays against the blade's nearest cell
      const [fi, fj] = this.toCell(cx + fx * dx, cz + fz * dx);
      put(Math.min(n - 1, Math.max(0, Math.round(fj))) * n + Math.min(n - 1, Math.max(0, Math.round(fi))), fwd);
    }
    this.wakeCells(i0, j0, i1, j1);
    if (out) { out.got = got; out.face = st.face; out.fwd = fwd; out.side = side; out.top = top; out.moist = moist; out.mat = km; }
    return got;
  }

  // A fingertip poke: a little dimple with a rim.
  poke(x, z, r) {
    const mo = { v: 0 };
    const ground = this.heightAt(x, z);
    const got = this.cutBelow(x, z, r, Math.max(0, ground - r * 0.5), 1e9, mo);
    if (got <= 0) return;
    for (let k = 0; k < 6; k++) {
      const a = k / 6 * Math.PI * 2;
      this.returnCut(x + Math.cos(a) * r * 1.3, z + Math.sin(a) * r * 1.3, r * 0.7, 1/6, mo.v);
    }
  }

  // Flatten the footprint of a track (keeps the volume, evens the height): track pads pressing the sand.
  flattenRect(cx, cz, ax, az, halfL, halfW, strength, transferLimit = Infinity) {
    const n = this.n;
    const [ci, cj] = this.toCell(cx, cz);
    const ext = Math.hypot(halfL, halfW) / this.dx + 1;
    const i0 = Math.max(0, Math.floor(ci - ext)), i1 = Math.min(n - 1, Math.ceil(ci + ext));
    const j0 = Math.max(0, Math.floor(cj - ext)), j1 = Math.min(n - 1, Math.ceil(cj + ext));
    let sum = 0, cnt = 0;
    const cells = [];
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const [x, z] = this.toWorld(i, j);
      const dxw = x - cx, dzw = z - cz;
      const l = dxw * ax + dzw * az, w = -dxw * az + dzw * ax;
      if (Math.abs(l) > halfL || Math.abs(w) > halfW) continue;
      const k = j * n + i;
      if (this.mat[k] === KIND.concrete && this.layers.cure(k) > .55) continue;
      cells.push(k);
      sum += this.h[k];
      cnt++;
    }
    if (!cnt) return;
    const mean = sum / cnt;
    // pressing packs the ground too: the roller's drum (strength 0.35) rolls it hard, tracks and the dozer and
    // grader's wheels (0.05 to 0.1) pack it only a little past a fresh sandbox's middling
    const pk = this.pack, tgt = Math.min(255, (0.4 + strength * 2) * 255), rate = Math.min(1, strength * 0.8);
    // the preserve's rock: tracks do not wear it down, so the low cells get only what the others could give
    const rock = this.rock||this.binBase||null;
    const swept=this._swept??=new Float64Array(GROUND.length);
    swept.fill(0);
    let available=0,space=0;
    for(const k of cells){
      const d=(mean-this.h[k])*strength;
      if(d>=0){space+=d;continue;}
      const amount=Math.min(transferLimit,-d,Math.max(0,this.h[k]-Math.max(rock?.[k]||0,this.binBase?.[k]||0)));
      if(amount<=0)continue;
      this.biteKinds(k,amount,swept);
      available+=amount;
      this.h[k]-=amount;
      this.lose(k,amount);
    }
    // Fill lows only from the material actually removed. Consume a
    // component at a time to leave distinct streaks under the tracks.
    let kind=0;
    const give=space>0 ? Math.min(1,available/space) : 0;
    for(const k of cells){
      let need=(mean-this.h[k])*strength*give;
      while(need>1e-10 && kind<swept.length){
        if(swept[kind]<=1e-10){kind++;continue;}
        const amount=Math.min(need,swept[kind]);
        this.h[k]+=amount;
        this.cover(k,kind,amount);
        swept[kind]-=amount;
        need-=amount;
      }
      const p = pk[k];
      if (p < tgt) pk[k] = p + (tgt - p) * Math.min(1, rate * packEase(this.mat[k], this.m[k])) + 0.5;   // (row 71: damp packs best)
    }
    this.wakeCells(i0, j0, i1, j1);
  }

  // a wheel rolling along packs the ground under it toward `to` (0..1), by `rate` of the way each call
  // Row 81 (road layers; C's road job calls these): settle what has been poured on a strip into one even course of
  // kind g, `thick` deep. strip: { pts: [{ x, z }, ...] (the road's middle line), w: its width }. The strip's own
  // ground is spread level across the road and smooth along it (bins of about half a metre, each kept to its own
  // volume, then eased with their neighbours), so no sand is made or lost; the top `thick` of it becomes kind g, dry
  // for asphalt, and it is spread, not yet rolled (pack 150 or more). Returns how many cells it laid.
  layCourse(strip, g, thick) {
    const pts = strip && strip.pts, n = this.n, dx = this.dx, h = this.h;
    if (!pts || pts.length < 2 || !(strip.w > 0) || !(thick > 0)) return 0;
    const half = strip.w / 2, rock = this.rock||this.binBase||null;
    // arc length at each point, and the bounds of the strip in cells
    const L = [0];
    for (let q = 1; q < pts.length; q++) L.push(L[q - 1] + Math.hypot(pts[q].x - pts[q - 1].x, pts[q].z - pts[q - 1].z));
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const p of pts) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
    const [ia, ja] = this.toCell(x0 - half, z0 - half), [ib, jb] = this.toCell(x1 + half, z1 + half);
    const i0 = Math.max(1, Math.floor(ia)), j0 = Math.max(1, Math.floor(ja)), i1 = Math.min(n - 2, Math.ceil(ib)), j1 = Math.min(n - 2, Math.ceil(jb));
    const BIN = 0.5, NBIN = Math.max(1, Math.ceil(L[L.length - 1] / BIN) + 1);
    const sum = new Float64Array(NBIN), cnt = new Float64Array(NBIN), ks = [], tb = [];
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = this.ox - this.size / 2 + (i + 0.5) * dx, z = this.oz - this.size / 2 + (j + 0.5) * dx;
      // the nearest point on the middle line
      let best = 1e9, bt = 0;
      for (let q = 1; q < pts.length; q++) {
        const ax = pts[q - 1].x, az = pts[q - 1].z, ux = pts[q].x - ax, uz = pts[q].z - az, l2 = ux * ux + uz * uz;
        const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * ux + (z - az) * uz) / l2)) : 0;
        const d = Math.hypot(x - ax - ux * t, z - az - uz * t);
        if (d < best) { best = d; bt = L[q - 1] + t * Math.sqrt(l2); }
      }
      if (best > half) continue;
      const k = j * n + i, b = Math.min(NBIN - 1, Math.floor(bt / BIN));
      ks.push(k); tb.push(bt / BIN); sum[b] += h[k]; cnt[b]++;
    }
    if (!ks.length) return 0;
    // each bin's level, eased along the road (and filled where a bin caught no cells)
    const lev = new Float64Array(NBIN);
    for (let b = 0; b < NBIN; b++) lev[b] = cnt[b] ? sum[b] / cnt[b] : NaN;
    for (let b = 0; b < NBIN; b++) if (Number.isNaN(lev[b])) { let a = b - 1; while (a >= 0 && Number.isNaN(lev[a])) a--; let c = b + 1; while (c < NBIN && Number.isNaN(lev[c])) c++; lev[b] = a >= 0 && c < NBIN ? (lev[a] + lev[c]) / 2 : a >= 0 ? lev[a] : lev[c]; }
    const sm = new Float64Array(NBIN);
    for (let b = 0; b < NBIN; b++) sm[b] = (lev[Math.max(0, b - 1)] + 2 * lev[b] + lev[Math.min(NBIN - 1, b + 1)]) / 4;
    let before = 0, after = 0;
    const tgt = new Float64Array(ks.length);
    for (let q = 0; q < ks.length; q++) {
      const f = tb[q] - 0.5, b = Math.max(0, Math.min(NBIN - 1, Math.floor(f))), c = Math.min(NBIN - 1, b + 1), u = Math.max(0, Math.min(1, f - b));
      tgt[q] = sm[b] + (sm[c] - sm[b]) * u; before += h[ks[q]]; after += tgt[q];
    }
    const fix = (before - after) / ks.length;   // (what the easing moved, given back evenly: no sand made or lost)
    for (let q = 0; q < ks.length; q++) {
      const k = ks[q];
      let y = tgt[q] + fix;
      if (rock !== null && y < rock[k]) y = rock[k];
      h[k] = y;
      if (this.mat[k] !== g) { this.under[k] = this.mat[k]; this.mat[k] = g; }
      this.top[k] = this.under[k] === g ? 0 : Math.max(GROUND_LAYER, thick); this.fresh[k] = 0;
      if (g === KIND_ASPHALT) this.m[k] = 0;
      if (this.pack[k] < 150) this.pack[k] = 150;
    }
    this.wakeCells(i0, j0, i1, j1); this.markDirtyCells(i0 - 1, j0 - 1, i1 + 1, j1 + 1);
    return ks.length;
  }

  // Row 81: a roller's drum over (x, z), radius r: packs the ground toward fully rolled (pack 255) and irons out small
  // bumps under it (each cell eased toward the drum's mean, which keeps the sand). Call it as the roller goes.
  roll(x, z, r, rate = 0.5) {
    const n = this.n, h = this.h, [ci, cj] = this.toCell(x, z);
    const rc = Math.max(1, r / this.dx), rc2 = rc * rc;
    const i0 = Math.max(0, Math.floor(ci - rc)), i1 = Math.min(n - 1, Math.ceil(ci + rc));
    const j0 = Math.max(0, Math.floor(cj - rc)), j1 = Math.min(n - 1, Math.ceil(cj + rc));
    let s = 0, c = 0, anchor = -1;
    const firm = k => this.mat[k] === KIND.concrete && this.layers.cure(k) > .55;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if ((i-ci)**2+(j-cj)**2 <= rc2) {
      const k = j*n+i;
      if (firm(k)) continue;
      s += h[k]; c++;
      if (anchor < 0 || h[k] > h[anchor]) anchor = k;
    }
    if (!c) return;
    const mean = s / c, e = Math.min(1, rate);
    let moved = 0;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if ((i - ci) ** 2 + (j - cj) ** 2 <= rc2) { const k = j * n + i; if (firm(k)) continue; const d = (mean - h[k]) * e; if (h[k] + d >= (this.rock?.[k] ?? this.binBase?.[k] ?? 0)) { h[k] += d; moved += d; } }
    if (Math.abs(moved) > 1e-9) { h[anchor] -= moved; }   // (bedrock kept a cell from moving: square the sand)
    this.packAt(x, z, r, 1, rate);
    this.wakeCells(i0, j0, i1, j1);
  }

  packAt(x, z, r, to = 0.6, rate = 0.3) {
    const n = this.n, pk = this.pack, tgt = Math.min(255, to * 255);
    const [ci, cj] = this.toCell(x, z);
    const rc = Math.max(1, r / this.dx), rc2 = rc * rc;
    const i0 = Math.max(0, Math.floor(ci - rc)), i1 = Math.min(n - 1, Math.ceil(ci + rc));
    const j0 = Math.max(0, Math.floor(cj - rc)), j1 = Math.min(n - 1, Math.ceil(cj + rc));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      if ((i - ci) * (i - ci) + (j - cj) * (j - cj) > rc2) continue;
      const k = j * n + i, p = pk[k];
      // (row 71: damp sand and soil pack best under a wheel, dry sand hardly, soupy ground not at all)
      if (p < tgt) pk[k] = p + (tgt - p) * Math.min(1, rate * packEase(this.mat[k], this.m[k])) + 0.5;
    }
    this.markDirtyCells(i0, j0, i1, j1);
  }

  // Surface tools are area-limited. Repainting turf cannot raise a hill.
  treat(x,z,r,g,vol,allowed=null) {
    let planted=0;
    const [cx,cz]=this.toCell(x,z), n=this.n, d=r/this.dx;
    const l=Math.max(0,Math.floor(cx-d)), u=Math.min(n-1,Math.ceil(cx+d));
    const b=Math.max(0,Math.floor(cz-d)), t=Math.min(n-1,Math.ceil(cz+d));
    const film=g===KIND.asphaltemulsion, rate=Math.min(.034,vol/(Math.PI*d*d));
    if (!film && g!==KIND.grass) return;
    if (film) this.far?.sites?.pour(x,z,46);
    for(let j=b;j<=t;j++) for(let i=l;i<=u;i++) {
      const k=j*n+i, q=this.mat[k];
      if((i-cx)**2+(j-cz)**2>d*d || this.w[k]>.006 || this.h[k]<.08) continue;
      if(film) {
        const a=Math.min(rate,.048-(q===g?this.top[k]:0));
        if(a<GROUND_LAYER) continue;
        this.h[k]+=a; this.cover(k,g,a); this.pack[k]=110;
      } else {
        if(allowed && !allowed.has(q)) continue;
        if(q===g || q===KIND.asphalt || q===KIND.concrete || q===KIND.rock ||
           q===KIND.redrock || q===KIND.snow || q===KIND.asphaltemulsion) continue;
        this.layers.bury(k);
        planted++; this.under[k]=q; this.top[k]=.06; this.mat[k]=g; this.fresh[k]=0;
        this.pack[k]=128;
      }
    }
    this.wakeCells(l,b,u,t);
    return planted;
  }

  // A thin viscous coating runs down the steepest side. Retain a film,
  // then break to a dark bonded course on the accelerated game clock.
  stepFilm() {
    const {films,seconds}=this.layers, n=this.n;
    const ox=Math.round(this.ox/this.dx)-n/2, oz=Math.round(this.oz/this.dx)-n/2;
    const end=films.size;
    let seen=0;
    for(const [key,start] of films) {
      if(++seen>end) break;
      const z=Math.round(key/1048576), j=z-oz, i=key-z*1048576-ox;
      if(i<0 || j<0 || i>=n || j>=n) continue;
      const k=j*n+i;
      if(this.mat[k]!==KIND.asphaltemulsion) { films.delete(key); continue; }
      const age=seconds-start;
      if(age>=45) {
        this.mat[k]=KIND.asphalt; this.pack[k]=196;
        films.delete(key); this.markDirtyCells(i,j,i,j); continue;
      }
      if(age>=14 || this.top[k]<.012 || i<1 || j<1 || i>=n-1 || j>=n-1) continue;
      let to=k;
      for(const q of [k-1,k+1,k-n,k+n]) if(this.h[q]<this.h[to] && this.w[q]<.005) to=q;
      const amount=Math.min(.009,(this.h[k]-this.h[to])*.36,(this.top[k]-.005)*.49);
      if(amount<GROUND_LAYER) continue;
      this.h[k]-=amount; this.top[k]-=amount;
      this.h[to]+=amount;
      const target=this.layers.key(to), old=films.get(target);
      this.cover(to,KIND.asphaltemulsion,amount);
      films.set(target,old??start);
      this.wakeCells(i-1,j-1,i+1,j+1);
    }
  }

  addWater(x, z, r, vol) {
    const sites = this.far?.sites;
    if (sites && vol > 0) {
      sites.pour(x,z);
      if (!this.inside(x,z)) {
        const local = sites.at(x,z);
        if (local !== this) return local.addWater(x,z,r,vol);
      }
    }
    const n = this.n, nb = this.nb, B = BLOCK;
    const [ci, cj] = this.toCell(x, z);
    const rc = Math.max(1, r / this.dx);
    const i0 = Math.max(0, Math.floor(ci - rc)), i1 = Math.min(n - 1, Math.ceil(ci + rc));
    const j0 = Math.max(0, Math.floor(cj - rc)), j1 = Math.min(n - 1, Math.ceil(cj + rc));
    let cnt = 0;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (Math.hypot(i - ci, j - cj) <= rc) cnt++;
    if (!cnt || !(vol > 0)) return;
    const a = vol / cnt;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      if (Math.hypot(i - ci, j - cj) > rc) continue;
      this.w[j * n + i] += a;
      const b = ((j / B) | 0) * nb + ((i / B) | 0);
      this.blockW[b] += a;
      this.wetBlock[b] = 1;
    }
    this.waterTotal += vol;
    this.poured += vol;
    this.waterOn = true;
    this.pourFrame = this.frame;
    if (this.pours.length < 24) this.pours.push(x, z, r);   // for the ripple rings (read and cleared by the renderer)
    // wake the water here; the sand under it is woken by the water step every few frames
    for (let bj = Math.floor(j0 / B); bj <= Math.floor(j1 / B); bj++)
      for (let bi = Math.floor(i0 / B); bi <= Math.floor(i1 / B); bi++) { this.wake[bj * nb + bi] = W_WAKE; this.wdirty[bj * nb + bi] = 1; }
  }

  // a wheel or track wading through water shoves some of it aside (volume kept): frac of the water within r of (x, z)
  // goes to within r of (tx, tz). Returns how much moved.
  moveWater(x, z, r, tx, tz, frac) {
    const n = this.n, nb = this.nb, B = BLOCK, w = this.w;
    const [ci, cj] = this.toCell(x, z);
    const rc = Math.max(1, r / this.dx);
    const i0 = Math.max(0, Math.floor(ci - rc)), i1 = Math.min(n - 1, Math.ceil(ci + rc));
    const j0 = Math.max(0, Math.floor(cj - rc)), j1 = Math.min(n - 1, Math.ceil(cj + rc));
    let vol = 0;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      if (Math.hypot(i - ci, j - cj) > rc) continue;
      const k = j * n + i, t = w[k] * frac;
      if(this.streamArea && this.stream[k]>.004 && this.shore[k]!==255){
        const river=this.far?.store?.runoff;
        if(river){
          const q=-river.exchange(this,i,j,-this.stream[k]*frac);
          this.stream[k]=Math.max(0,this.stream[k]-q);
          vol+=q;this.seaIn+=q;this.waterTotal+=q;
        }
      }
      if (t <= 1e-6) continue;
      w[k] -= t; vol += t;
      this.blockW[((j / B) | 0) * nb + ((i / B) | 0)] -= t;
    }
    if (vol <= 0) return 0;
    if (!this.inside(tx, tz, 0.1)) { tx = this.ox + Math.max(-this.size / 2 + 0.2, Math.min(this.size / 2 - 0.2, tx - this.ox)); tz = this.oz + Math.max(-this.size / 2 + 0.2, Math.min(this.size / 2 - 0.2, tz - this.oz)); }
    const keep = [this.poured, this.waterTotal, this.pours.length];
    this.addWater(tx, tz, r, vol);
    this.poured = keep[0]; this.waterTotal = keep[1]; this.pours.length = keep[2];   // moved, not new
    for (let bj = Math.floor(j0 / B); bj <= Math.floor(j1 / B); bj++)
      for (let bi = Math.floor(i0 / B); bi <= Math.floor(i1 / B); bi++) { this.wake[bj * nb + bi] = W_WAKE; this.wdirty[bj * nb + bi] = 1; }
    return vol;
  }

  // wheels and tracks in water stir sand up off the bed; the water carries it off and drops it where it slows
  churn(x, z, r, amt) {
    const n = this.n, nb = this.nb, B = BLOCK, h = this.h, w = this.w, sed = this.sed;
    const [ci, cj] = this.toCell(x, z);
    const rc = Math.max(1, r / this.dx);
    const i0 = Math.max(0, Math.floor(ci - rc)), i1 = Math.min(n - 1, Math.ceil(ci + rc));
    const j0 = Math.max(0, Math.floor(cj - rc)), j1 = Math.min(n - 1, Math.ceil(cj + rc));
    let got = 0;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      if (Math.hypot(i - ci, j - cj) > rc) continue;
      const k = j * n + i;
      if (w[k] < 0.02 || h[k] <= 0.1) continue;
      const kind=this.surfaceKind(k);
      const t = Math.min(amt*this.mobility(k,kind),this.mobileDepth(k),w[k]*.5);
      if (t <= 0) continue;
      h[k] -= t; this.suspend(k, t, kind); got += t;
      this.sedBlock[((j / B) | 0) * nb + ((i / B) | 0)] = 1;
      this.lose(k, t);
    }
    if (got > 0) this.wakeCells(i0, j0, i1, j1);
    return got;
  }

  // ---------- simulation ----------

  step(dt) {
    this.frame++;
    this.layers.update(dt, KIND.concrete, ICE_ON ? .72 : 1);
    if (this.layers.films.size && this.frame%6===0) this.stepFilm();
    if (this.springs && (!this.river?.background || this.waterOn)) this.stepSprings(dt * WATER_PACE);   // the preserve's live river (see setRiver)
    if (this.userSprings.length) this.stepUserSprings(dt);
    if (this.waterOn) this.stepWater(dt * WATER_PACE);
    if (this.frame % SEEP_EVERY === 0) this.seep(dt * WATER_PACE * SEEP_EVERY);
    if (this.ice !== null && this.thaw > 0 && this.frame % ICE_EVERY === 0) this.meltIce(dt * WATER_PACE * ICE_EVERY);   // (row 95)
    this.stepMoisture(dt);
    this.lastMoved = this.settle();
  }

  settle() {
    const n = this.n, B = BLOCK, nb = this.nb, h = this.h, m = this.m, w = this.w, dx = this.dx, mat = this.mat;
    const under = this.under, fresh = this.fresh, top = this.top, pack = this.pack, rock = this.rock||this.binBase||null, rough = this.rough, grit = this.grit;
    const NI = FNI, NJ = FNJ, ND = this._rdND;
    const ex = this._stEx, exr = this._stExr, tanQ = this._stTan;
    const slack = dx * 0.025;
    let total = 0;
    const tick = this.settleTick++ & 3;
    const revX = tick & 1, revZ = (tick >> 1) & 1;
    const wakeNext = [];
    for (let bj0 = 0; bj0 < nb; bj0++) for (let bi0 = 0; bi0 < nb; bi0++) {
      const bj = revZ ? nb - 1 - bj0 : bj0, bi = revX ? nb - 1 - bi0 : bi0;
      const b = bj * nb + bi;
      if (!this.awake[b]) continue;
      let moved = 0, mi0 = n, mi1 = -1, mj0 = n, mj1 = -1;   // the cells that slid (for the redraw marks below)
      const jStart = bj * B, jEnd = Math.min(n, jStart + B);
      const iStart = bi * B, iEnd = Math.min(n, iStart + B);
      for (let jj = jStart; jj < jEnd; jj++) {
        const j = revZ ? jEnd - 1 - (jj - jStart) : jj;
        for (let ii = iStart; ii < iEnd; ii++) {
          const i = revX ? iEnd - 1 - (ii - iStart) : ii;
          const k = j * n + i;
          const hk = h[k];
          if (hk <= 0) continue;
          // quick test before the full one: most cells are nowhere near their resting slope. Even the loosest sand
          // (under water) holds TAN_SLURRY, and dry sand TAN_DRY, so a cell whose drop to its lowest neighbour is
          // under that can't slide. Skips the per-neighbour resting angle for nearly every cell.
          // (Sand is the loosest kind of ground both dry and under water, so these bounds hold for every kind.)
          let lo = hk;
          if (i > 0 && i < n - 1 && j > 0 && j < n - 1) {
            const kn = k - n, ks = k + n;
            // (by hand: Math.min of eight was half of settle's time)
            let a = h[k - 1], c = h[k + 1];
            if (c < a) a = c;
            c = h[kn]; if (c < a) a = c;
            c = h[ks]; if (c < a) a = c;
            c = h[kn - 1]; if (c < a) a = c;
            c = h[kn + 1]; if (c < a) a = c;
            c = h[ks - 1]; if (c < a) a = c;
            c = h[ks + 1]; if (c < a) a = c;
            lo = a;
            const drop = hk - lo - slack;
            if (drop < TAN_SLURRY * dx) continue;
            if (drop < TAN_LOOSE * dx && w[k] < 0.03 && w[k - 1] < 0.03 && w[k + 1] < 0.03 && w[kn] < 0.03 && w[ks] < 0.03 &&
              w[kn - 1] < 0.03 && w[kn + 1] < 0.03 && w[ks - 1] < 0.03 && w[ks + 1] < 0.03) continue;
          }
          // the preserve's rock: a cell with no loose ground on its rock cannot slide
          if (rock !== null && hk - rock[k] < slack) continue;
          let maxEx = 0, sumEx = 0, qMax = 0, farE = 0;
          // the sliding cell's kind of ground sets the resting angle (the same curve as restingTanG, inlined)
          // and how packed it is: loose heaps stand at their angle of repose, packed ground holds steeper faces
          const g=fresh[k]>0?this.freshMat[k]:mat[k];
          if (g === KIND.asphaltemulsion || (g === KIND.concrete && this.layers.cure(k) > 0.35)) continue;
          const fp = pack[k] * (1 / 255), tL = G_TL[g], mMx = G_MMAX[g], mP = G_MP[g], iP = G_IMP[g], iQ = G_IMQ[g];
          const wet = w[k] > 0.03;
          const dead = wet ? slack : fp < 0.35
            ? Math.min(dx * 0.08, slack * (1 + 0.25 * G_COH[g]))
            : Math.min(dx * 0.16, slack * (1 + 0.5 * G_COH[g]));
          // with a little unevenness (real grains never all agree): it rounds what would be an eight-sided cone on this
          // grid and roughens the flanks. Fixed per cell (a hash, not a dice roll each frame), so a heap that has come to
          // rest stays at rest instead of creeping.
          // The unevenness follows the ground's soft and firm patches (rough, fixed to the world), plus a pinch per
          // cell, so a heap gets spurs, gullies and lobes down its flanks instead of a smooth cone.
          const jit = G_JMIN[g] + (rough[k] * 0.45 + grit[k] * 0.55) * G_JSP[g];
          // row 98: cohesion holds a short straight step on top of the resting angle (clay's scoop walls, a sandcastle)
          // A lone lump or column standing above every neighbour has nothing behind it, so it keeps only a little of
          // that (a slender column of damp sand or clay topples: a sandcastle's height grows only with its base)
          let hcL = cohH(g, m[k], w[k], fp);
          if(this.layers.deep.size)hcL*=1-.49*saturation(this,k);
          if(g===KIND.grass)hcL+=.042;
          if (fp < 0.35) {
            const hcCap = Math.min(dx * 0.20, dx * (0.025 + 0.017 * G_COH[g]));
            if (hcL > hcCap) hcL = hcCap;
            hcL *= 0.15 + 1.25 * (grit[k] * (1 / 255));
          }
          if (hcL > 0) {
            let hi = -1e9;
            for (let q = 0; q < 8; q++) {
              const i2 = i + NI[q], j2 = j + NJ[q];
              if (i2 < 0 || j2 < 0 || i2 >= n || j2 >= n) continue;
              const c = h[j2 * n + i2]; if (c > hi) hi = c;
            }
            const back = hi - hk;
            if (back < 0) { const f = 1 + back * HC_IBACK; hcL *= f > HC_LONE ? f : HC_LONE; }
          }
          const tD = packTan(PK_D, g, fp) * jit, tK = packTan(PK_K, g, fp) * jit, tS = packTan(PK_S, g, fp) * jit;
          // a second quick test, exact: the gentlest angle this cell could rest at against any neighbour (the resting
          // angle over the range of their mixed wetness, or the slurry angle if water stands by) can't be beaten by its
          // drop to the lowest neighbour, so nothing below can slide. Most resting heap flanks stop here.
          if (lo < hk) {
            const mk = m[k];
            let mn = mk, mx = mk, wa = wet;
            for (let q = 0; q < 8; q++) {
              const i2 = i + NI[q], j2 = j + NJ[q];
              if (i2 < 0 || j2 < 0 || i2 >= n || j2 >= n) continue;
              const k2 = j2 * n + i2, m2 = m[k2];
              if (m2 < mn) mn = m2; else if (m2 > mx) mx = m2;
              if (w[k2] > 0.03) wa = true;
            }
            let a = (mk + mn) * 0.5, b = (mk + mx) * 0.5; if (a > mMx) a = mMx; if (b > mMx) b = mMx;
            const fa = a < mP ? tD + (tK - tD) * a * iP : tK + (tS - tK) * (a - mP) * iQ;
            const fb = b < mP ? tD + (tK - tD) * b * iP : tK + (tS - tK) * (b - mP) * iQ;
            let tMin = fa < fb ? fa : fb;
            if (a < mP && b > mP && tK < tMin) tMin = tK;
            if (wa && tL < tMin) tMin = tL;
            if (hk - lo - tMin * dx - hcL < dead) {
              farE = this.farFail(k, i, j, g, hcL, fp);
              if (farE <= 0) continue;
            }
          }
          for (let q = 0; q < 8; q++) {
            const i2 = i + NI[q], j2 = j + NJ[q];
            ex[q] = 0;
            if (farE > 0 || i2 < 0 || j2 < 0 || i2 >= n || j2 >= n) continue;
            const k2 = j2 * n + i2;
            let mm = (m[k] + m[k2]) * 0.5; if (mm < 0) mm = 0; else if (mm > mMx) mm = mMx;
            const ww = w[k] > w[k2] ? w[k] : w[k2];
            let tanA = mm < mP ? tD + (tK - tD) * mm * iP : tK + (tS - tK) * (mm - mP) * iQ;
            if (ww > 0.03) { const f = 1 - (ww - 0.03) / 0.06; tanA = f > 0 ? tL + (tanA - tL) * f : tL; }
            tanQ[q] = tanA;
            const e = hk - h[k2] - tanA * ND[q] - hcL;
            if (e > 0) {
              exr[q] = e;
              const wq = e * Math.sqrt(e) / ND[q];
              ex[q] = wq; sumEx += wq;
              if (e > maxEx) { maxEx = e; qMax = q; }
            }
          }
          // a small dead band (static friction): a slope a hair steeper than its resting angle stays put.
          // Without it, piles creep forever as damp sand slowly dries, and the game never rests.
          if (farE <= 0 && maxEx < dead) {
            farE = this.farFail(k, i, j, g, hcL, fp);
            if (farE <= 0) continue;
          }
          let farQ = -1;
          if (farE > 0) {
            // row 98, a tall face past what its friction and cohesion hold: cohesive ground (clay, damp soil, packing
            // snow) lets go as a block off the top that falls into the hole (slump); the rest pours from the top, one
            // cell's worth at a time down the steepest way
            const q = this.farQ, i2 = i + NI[q], j2 = j + NJ[q];
            if (!wet && this.farHc >= HC_BLOCK && fp >= 0.4 && this.slumpN < 3) {   // (dug walls, not fresh dumps)
              const o = this.slumpN++ * 4;
              this.slumpQ[o] = i; this.slumpQ[o + 1] = j; this.slumpQ[o + 2] = NI[q] * dx / ND[q]; this.slumpQ[o + 3] = NJ[q] * dx / ND[q];
              this.slumpR[this.slumpN - 1] = Math.min(0.5, 0.18 + farE * 0.6);
              moved += 1e-3;
              continue;
            }
            for (let q2 = 0; q2 < 8; q2++) ex[q2] = 0;
            const room = (hk - h[j2 * n + i2]) * 0.45;
            ex[q] = 1; exr[q] = farE < room ? farE : room; sumEx = 1; maxEx = exr[q]; qMax = q; farQ = q;
            if (maxEx <= 0) continue;
          }
          // Smooth isotropic outflow differentiated by material viscosity & pack state (never single-neighbor funneling).
          const rate = wet ? 0.24
            : fp >= 0.35 ? (g === 3 || g === 10 ? 0.032 : (g === 1 || g === 5 || g === 8 ? 0.075 : 0.18))
            : (g === 3 || g === 10 ? 0.12 : (g === 1 || g === 4 || g === 5 || g === 8 ? 0.16 : 0.22));
          let amount = Math.min(rock !== null ? hk - rock[k] : hk, maxEx * rate, wet ? maxEx * rate : maxEx * Math.min(rate, G_CHUNK[g] * (0.65 + simDice() * 0.5)));
          // One sliding layer at a time, even over a soft substrate.
          const gd = g;
          if(fresh[k]>0)amount=Math.min(amount,fresh[k]);
          else if(g!==under[k])amount=Math.min(amount,top[k]);
          if(amount<=0)continue;
          const roll = Math.min(0.28, G_ROLL[gd]);
          for (let q = 0; q < 8; q++) {
            if (ex[q] <= 0) continue;
            let k2 = (j + NJ[q]) * n + (i + NI[q]);
            let a = amount * ex[q] / sumEx;
            // gravel and rubble: some of it bounces on past the next cell when the ground keeps falling away there
            if (roll > 0) {
              const i3 = i + 2 * NI[q], j3 = j + 2 * NJ[q];
              if (i3 >= 0 && j3 >= 0 && i3 < n && j3 < n) {
                const k3 = j3 * n + i3, r = a * roll;
                const tanRoll = farQ >= 0 ? G_LD[gd] : tanQ[q];
                if (h[k3] + r < h[k2] - tanRoll * dx && w[k3] < 0.03) {
                  const h3 = h[k3];
                  const d3 = h3 < M_MIX ? h3 : M_MIX;
                  h[k3] = h3 + r;
                  if (mat[k3] !== gd) this.cover(k3, gd, r); else if (under[k3] !== gd) top[k3] += r;
                  { const mv3 = (m[k3] * d3 + m[k] * r) / Math.max(1e-6, d3 + r), mx3 = G_MMAX[mat[k3]]; m[k3] = mv3 > mx3 ? mx3 : mv3; }
                  const p3 = pack[k3]; if (p3) pack[k3] = r >= 0.033 ? 0 : p3 * (1 - r * 30);
                  a -= r;
                }
              }
            }
            const h2 = h[k2];
            const d2 = h2 < M_MIX ? h2 : M_MIX;
            h[k2] = h2 + a;
            // what slides down covers what it lands on (see cover; a plain one-kind cell of the same kind needs nothing)
            if (mat[k2] !== gd) this.cover(k2, gd, a); else if (under[k2] !== gd) top[k2] += a;
            { const mv2 = (m[k2] * d2 + m[k] * a) / Math.max(1e-6, d2 + a), mx2 = G_MMAX[mat[k2]]; m[k2] = mv2 > mx2 ? mx2 : mv2; }
            // what slid down lies loose on top, so the heap's foot keeps spreading at the loose angle
            const p2 = pack[k2]; if (p2) pack[k2] = a >= 0.033 ? 0 : p2 * (1 - a * 30);
          }
          h[k] = hk - amount;
          if (fresh[k] > 0 || g !== under[k]) this.lose(k,amount);
          moved += amount;
          if (i < mi0) mi0 = i; if (i > mi1) mi1 = i; if (j < mj0) mj0 = j; if (j > mj1) mj1 = j;
          // a big dry slide now and then takes a chunk of the flank with it (done after the sweep, see slump)
          if (!wet && amount > dx * 0.05 && this.slumpN < 3 && simDice() < G_SLUMP[gd]) {
            const o = this.slumpN++ * 4;
            this.slumpQ[o] = i; this.slumpQ[o + 1] = j; this.slumpQ[o + 2] = NI[qMax] * dx / ND[qMax]; this.slumpQ[o + 3] = NJ[qMax] * dx / ND[qMax];
          }
          // a real slide (not a creep): remember a few, so loose grains can be seen tumbling down it
          if (amount > dx * 0.12 && this.slideN < 32 && simDice() < 0.06) {
            const o = this.slideN++ * 4, L = ND[qMax];
            this.slides[o] = (i + 0.5) * dx - this.size / 2 + this.ox; this.slides[o + 1] = (j + 0.5) * dx - this.size / 2 + this.oz;
            this.slides[o + 2] = NI[qMax] * dx / L; this.slides[o + 3] = NJ[qMax] * dx / L;
          }
        }
      }
      total += moved;
      // a slide pours onto the next cells and gravel bounces two on, so a slide near the block's edge changes its
      // neighbour's cells (and their shading) too: redraw every block within three cells of a cell that slid
      if (moved > 0) this.markDirtyCells(mi0 - 3, mj0 - 3, mi1 + 3, mj1 + 3);
      if (moved > 2e-4) wakeNext.push(bi, bj, mi0, mi1, mj0, mj1);
      else this.awake[b] = 0;
    }
    for (let q = 0; q < this.slumpN; q++) { this.slump(this.slumpQ[q * 4], this.slumpQ[q * 4 + 1], this.slumpQ[q * 4 + 2], this.slumpQ[q * 4 + 3], this.slumpR[q]); this.slumpR[q] = 0; }
    this.slumpN = 0;
    // a block that slid stays awake, and so do the neighbours its slides came near: a slide changes cells up to two
    // away (gravel's bounce) and a cell's slope looks one further, so a neighbour more than three cells from every
    // cell that slid can't have been tipped (drying, water and edits wake blocks themselves: moistMark, stepWater,
    // wakeCells)
    for (let q = 0; q < wakeNext.length; q += 6) {
      const bi = wakeNext[q], bj = wakeNext[q + 1], i0 = bi * B, j0 = bj * B;
      this.wakeRing(bi, bj, wakeNext[q + 2] - 3 < i0, wakeNext[q + 3] + 3 >= i0 + B, wakeNext[q + 4] - 3 < j0, wakeNext[q + 5] + 3 >= j0 + B);
    }
    return total;
  }

  // Seepage: water standing against a wall of loose ground (a dam, a trench bank) soaks through it to lower ground on
  // the far side, faster for a higher pond, a thinner wall and a leakier kind (G_SEEP: gravel and sand leak, clay and
  // rock hold, packing tightens it). Where it comes out at the far foot it washes a little ground away (piping), so a
  // sand dam slowly undercuts and breaks while a rock or clay dam holds. Looks only from water cells at a pond's edge
  // in the four grid directions, every few frames; conserves water and ground.
  seep(dt) {
    const n = this.n, nb = this.nb, B = BLOCK, NB = nb * nb, h = this.h, w = this.w, mat = this.mat, pack = this.pack;
    const wetB = this.wetBlock, dx = this.dx, sea = this.shore;
    let any = false;
    for (let b = 0; b < NB; b++) {
      if (!wetB[b]) continue;
      const bi = b % nb, bj = (b / nb) | 0;
      const iS = bi * B, iE = Math.min(n, iS + B), jS = bj * B, jE = Math.min(n, jS + B);
      for (let j = jS; j < jE; j++) for (let i = iS, k = j * n + iS; i < iE; i++, k++) {
        const wk = w[k];
        if (wk < 0.03) continue;
        const sk = h[k] + wk;
        for (let q = 0; q < 4; q++) {
          const di = q === 0 ? 1 : q === 1 ? -1 : 0, dj = q === 2 ? 1 : q === 3 ? -1 : 0;
          const i1 = i + di, j1 = j + dj;
          if (i1 < 0 || j1 < 0 || i1 >= n || j1 >= n) continue;
          const k1 = j1 * n + i1;
          if (h[k1] <= sk) continue;          // not a wall of dry ground standing above the water: the flow sees to it
          // walk through the wall: the leakiest it can be is its tightest cell (a clay core stops it)
          let kk = 1e9, L = 0, out = -1, last = -1;
          for (let t = 1; t <= SEEP_SPAN; t++) {
            const it = i + di * t, jt = j + dj * t;
            if (it < 0 || jt < 0 || it >= n || jt >= n) break;
            const kt = jt * n + it;
            if (sea !== null && sea !== undefined && sea[kt] === 255) break;
            if (h[kt] + w[kt] < sk - 0.03) { out = kt; L = t; break; }
            if (h[kt] <= sk) break;            // more water at about the same level: no wall here
            const g = mat[kt];
            const kc = (g < G_SEEP.length ? G_SEEP[g] : 0) * (1 - pack[kt] * (0.75 / 255));
            if (kc < kk) kk = kc;
            if (kk <= 0) break;
            last = kt;
          }
          if (out < 0 || last < 0 || kk <= 0) continue;
          const head = sk - (h[out] + w[out]);
          let qv = SEEP_K * kk * head / (L * dx) * dt;
          const cap = Math.min(wk * 0.2, head * 0.25);
          if (qv > cap) qv = cap;
          if (qv < 1e-6) continue;
          w[k] -= qv; w[out] += qv; this.seeped += qv;
          const bo = (((out / n) | 0) / B | 0) * nb + (((out % n) / B) | 0);
          this.blockW[b] -= qv; this.blockW[bo] += qv; wetB[bo] = 1;
          this.wake[bo] = W_WAKE; this.wake[b] = W_WAKE; this.wdirty[bo] = 1;
          // piping: the seep washes a little of the wall's far foot out onto the ground beyond (not through a tight wall)
          const g = this.surfaceKind(last);
          const wash = kk < SEEP_PIPE_MIN ? 0 : qv * SEEP_PIPE * this.mobility(last,g);
          const take = Math.min(wash,this.mobileDepth(last),.01);
          if (take > 1e-6) {
            h[last] -= take; this.lose(last, take); pack[last] = 0;
            h[out] += take; this.cover(out, g, take);
            this.wakeCells(last % n, (last / n) | 0, last % n, (last / n) | 0);
            this.wakeCells(out % n, (out / n) | 0, out % n, (out / n) | 0);
          }
          any = true;
        }
      }
    }
    if (any) this.waterOn = true;
  }

  // A slump: a scoop of the flank just above cell (i, j) lets go and slides down as one lump, leaving a curved scar
  // and a lobe at the foot. Both stand gentler than the angle of repose, so they stay, and a heap built up dump by
  // dump ends up with dents and bulges instead of a perfect cone. Conserves the ground like every other edit.
  // wake a block and those of its eight neighbours on the sides it changed near (w0/w1: its west/east edge, s0/s1:
  // its south/north edge), so a slope across the edge that may now be too steep gets looked at
  wakeRing(bi, bj, w0, w1, s0, s1) {
    const nb = this.nb, awake = this.awake;
    for (let dj = -1; dj <= 1; dj++) {
      if ((dj < 0 && !s0) || (dj > 0 && !s1)) continue;
      for (let di = -1; di <= 1; di++) {
        if ((di < 0 && !w0) || (di > 0 && !w1)) continue;
        const x = bi + di, y = bj + dj;
        if (x >= 0 && y >= 0 && x < nb && y < nb) awake[y * nb + x] = 1;
      }
    }
  }

  // Row 98: a tall face past its cohesion (see settle). Cell k (i, j) of kind g, cohesion hc (cohH, m): is its face, along the
  // steepest way down and up to FAR cells out, taller than tan(phi) x run + hc holds? Returns by how much (0: it
  // holds) and leaves the way down in this.farQ and the cohesion in this.farHc. Looked at only for a face steeper
  // than the kind's friction (FAR_TRIG), so a heap at rest costs nothing here.
  farFail(k, i, j, g, hc, fp = 0.5) {
    const n = this.n, h = this.h, w = this.w, dx = this.dx, hk = h[k];
    const mMx = G_MMAX[g], mm = this.m[k] > mMx ? mMx : this.m[k] < 0 ? 0 : this.m[k], mP = G_MP[g];
    const u = mm < mP ? mm * G_IMP[g] : (mm - mP) * G_IMQ[g];
    let tF;
    if (mm < mP) tF = G_FD[g] + (G_FK[g] - G_FD[g]) * u;
    else { const v = u > 1 ? 1 : u; tF = G_FK[g] + (G_FS[g] - G_FK[g]) * v; }
    if (fp < 0.35) {
      const tLoose = mm < mP ? G_LD[g] + (G_LK[g] - G_LD[g]) * u : G_LK[g] + (G_LS[g] - G_LK[g]) * (u > 1 ? 1 : u);
      if (tLoose > tF) tF = tLoose;
    }
    if (w[k] > 0.03) tF = fp < 0.35 ? Math.max(G_FS[g], G_TL[g]) : G_FS[g];
    // the steepest way down, by slope
    let best = 0, bq = -1;
    for (let q = 0; q < 8; q++) {
      const i2 = i + FNI[q], j2 = j + FNJ[q];
      if (i2 < 0 || j2 < 0 || i2 >= n || j2 >= n) continue;
      const sl = (hk - h[j2 * n + i2]) * FIL[q];
      if (sl > best) { best = sl; bq = q; }
    }
    if (bq < 0 || best < tF * dx * FAR_TRIG) return 0;
    const di = FNI[bq], dj = FNJ[bq], L = dx * FL[bq];
    // what stands behind the face: a wall of the ground itself holds its full cohesion, a column or clod only a few
    // cells across much less (its height grows only as its width to the 2/3, Pakpour et al.; squared share here)
    if (hc > 0) {
      let back = 0;
      for (let t = 1; t <= FAR; t++) {
        const it = i - di * t, jt = j - dj * t;
        if (it < 0 || jt < 0 || it >= n || jt >= n || h[jt * n + it] < hk - 0.05 - 0.5 * L * t) break;
        back = t;
      }
      const f = (back + 1) / (FAR + 1);
      hc *= f * f;
    }
    let e = 0;
    for (let t = 1; t <= FAR; t++) {
      const it = i + di * t, jt = j + dj * t;
      if (it < 0 || jt < 0 || it >= n || jt >= n) break;
      const et = hk - h[jt * n + it] - tF * L * t - hc;
      if (et > e) e = et;
    }
    this.farQ = bq; this.farHc = hc;
    return e;
  }

  slump(i, j, ux, uz, size = 0) {
    const [x, z] = this.toWorld(i, j);
    const R = size > 0 ? size : 0.22 + simDice() * 0.25;
    const cx = x - ux * R * 0.6, cz = z - uz * R * 0.6;
    if (!this.inside(cx, cz) || !this.inside(x + ux * R * 2, z + uz * R * 2)) return;
    const mo = { v: 0 };
    const got = this.cutBelow(cx, cz, R, this.heightAt(cx, cz) - R * 0.45, 0.6 * (R / this.dx) ** 2, mo);
    if (got <= 0) return;
    this.returnCut(x + ux * R * 1.4, z + uz * R * 1.4, R * 1.1, 1, mo.v, true);
  }

  // Shallow water as "virtual pipes": every cell edge carries a flow velocity that gravity
  // speeds up along the slope of the water surface and friction slows down. The water that
  // crosses an edge is that velocity times the depth on the upstream side, scaled down so a cell
  // never gives away more than it holds. So water runs down trenches, races round corners, fills
  // holes and levels out, and the total is kept exactly apart from soaking and thin-film drying.
  // Like real water it keeps its momentum (the flow carries its own speed along, so it swings out
  // round a bend, runs up the far bank and shoots on out of a trench mouth), is held back hardest
  // where it is thin (a trickle creeps, a deep channel runs, steeper runs faster), lets a pond's
  // waves travel and slosh a while, and then damps the last ripples so the pond lies flat and sleeps.
  //
  // Only 16x16 blocks where water is moving (plus a ring of neighbours) are simulated. A block
  // goes quiet when its water stops moving; when no block is moving the water sleeps
  // (waterOn = false) and stays exactly where it is until poured on or the sand under it changes.
  stepWater(dt) {
    this.fallN = 0;
    const nb = this.nb, NB = nb * nb, dx = this.dx;
    const inR = this.inR, prevR = this.prevR, wake = this.wake, list = this.rlist, act = this.act;

    // 1. the region: moving blocks and their neighbours
    inR.fill(0);
    for (let b = 0; b < NB; b++) {
      if (!wake[b]) continue;
      const bi = b % nb, bj = (b / nb) | 0;
      for (let y = Math.max(0, bj - 1); y <= Math.min(nb - 1, bj + 1); y++)
        for (let x = Math.max(0, bi - 1); x <= Math.min(nb - 1, bi + 1); x++) inR[y * nb + x] = 1;
    }
    // blocks that are dry with dry neighbours have nothing to do this frame
    const wetB = this.wetBlock;
    let L = 0, any = false;
    let maxD = this.maxD;
    for (let b = 0; b < NB; b++) {
      if (inR[b]) {
        any = true;
        if (!prevR[b]) { maxD = Math.max(maxD, this.blockMaxDepth(b)); this.bCalm[b] = 0; this.bKeep[b] = 0; }
        const bi = b % nb;
        if (wetB[b] || (bi > 0 && wetB[b - 1]) || (bi < nb - 1 && wetB[b + 1]) || (b >= nb && wetB[b - nb]) || (b + nb < NB && wetB[b + nb])) list[L++] = b;
      } else if (prevR[b]) this.releaseBlock(b);
    }
    prevR.set(inR);
    if (!any) { this.sleepWater(); return; }
    // what each listed block works (wr: six numbers each, the cells i0 i1 j0 j1 and whether the edges past the right
    // and top sides go too). A block whose water is moving, or a dry one, works all its cells. A wet block that is only
    // in the ring (its water still) works just a strip W_STRIP cells deep along the side it shares with moving water,
    // which is where that water reaches it, and nothing at all when it only touches moving water at a corner (no
    // edge crosses a corner). Waves that run into the strip stir it, and a stirred block wakes and works everything
    // (W_ACT), so still water next to moving water costs a strip, not a whole block. (A still lake beside a busy dig
    // was a fifth of the water's work.)
    const wr = this.wRect, wk = this.wKey, n = this.n, B = BLOCK;
    for (let q = 0; q < L; q++) {
      const b = list[q], bi = b % nb, bj = (b / nb) | 0, o = q * 6;
      let i0 = bi * B, i1 = Math.min(n, i0 + B), j0 = bj * B, j1 = Math.min(n, j0 + B);
      let eR = bi < nb - 1 && inR[b + 1] ? 1 : 0, eT = bj < nb - 1 && inR[b + nb] ? 1 : 0;
      if (!wake[b] && wetB[b]) {
        const sW = bi > 0 && wake[b - 1], sE = bi < nb - 1 && wake[b + 1], sS = bj > 0 && wake[b - nb], sN = bj < nb - 1 && wake[b + nb];
        const ns = (sW ? 1 : 0) + (sE ? 1 : 0) + (sS ? 1 : 0) + (sN ? 1 : 0);
        if (ns === 0) { i1 = i0; eR = 0; eT = 0; }
        else if (ns === 1) {
          if (sW) i1 = i0 + W_STRIP; else if (sE) i0 = i1 - W_STRIP; else if (sS) j1 = j0 + W_STRIP; else j0 = j1 - W_STRIP;
          // past its own sides a strip's edges go only to moving water (the rest of the block holds still)
          eR = i1 === Math.min(n, bi * B + B) && sE ? 1 : 0; eT = j1 === Math.min(n, bj * B + B) && sN ? 1 : 0;
        }
      }
      const key = (i0 - bi * B) | ((i1 - bi * B) << 5) | ((j0 - bj * B) << 10) | ((j1 - bj * B) << 15);
      // the block changes what it works: start what it now works from rest (the edges that stopped are left at rest)
      if (wk[b] !== key) { if (key !== (((Math.min(n, bi * B + B) - bi * B) << 5) | ((Math.min(n, bj * B + B) - bj * B) << 15))) this.clearEdges(b); wk[b] = key; }
      wr[o] = i0; wr[o + 1] = i1; wr[o + 2] = j0; wr[o + 3] = j1; wr[o + 4] = eR; wr[o + 5] = eT;
    }
    if ((this.river !== null || this.pushN > 0) && this.frame % RIVER_EVERY === 0) this.stepRiver();

    // 2. substeps: enough that waves and flow cross under half a cell per substep
    const speed = Math.sqrt(W_G * Math.min(maxD, W_DCAP)) + this.maxU;
    const nsub = Math.max(1, Math.min(4, Math.ceil(speed * dt / (dx * 0.6))));
    const dts = dt / nsub;
    const gdt = W_G * dts / dx, cf = dts / dx, umax = 0.5 * dx / dts;
    const lin = W_LIN * dts, visc = W_VISC * dts, rest = W_REST * dts, fric = W_FRIC * dts, thin = W_THIN * dts / W_STICK_D;
    // the step's numbers for the per-block helpers below (wFlowBlock, wMoveBlock, wSoakBlock). The work is split into
    // small methods so V8 keeps them in fast code: as one big method it fell back to slow code for several frames at a
    // time whenever the water did something new (a pour, a fast run), about 1 ms a frame on average (draws.mjs TIME)
    const C = this.wcon, fDry = this.fDry;
    C[0] = gdt; C[1] = cf; C[2] = umax; C[3] = lin; C[4] = visc; C[5] = rest; C[6] = fric; C[7] = thin;
    let solver=this.nativeFlow;
    // A replaced field (for example an independent test fixture) must
    // never leave the solver advancing a stale copy of that field.
    if(solver){
      if(solver.h!==this.h || solver.w!==this.w || solver.wd!==this.wd ||
          solver.ux!==this.ux || solver.uz!==this.uz || solver.fx!==this.fx ||
          solver.fz!==this.fz || solver.rough!==this.rough || solver.shore!==this.shore)
        solver=null;
      else {
        solver.steps++;
        if(this.logDrag)solver.logs.set(this.logDrag);
      }
    }
    for (let s = 0; s < nsub; s++) {
      // 2a. accelerate each edge by the surface slope, damp it, and find the water it wants to carry.
      // Blocks run in ascending order, so when a cell is reached its left and lower edges are already
      // done and the share of its water it may give away can be worked out at once.
      if(solver){
        for(let q=0;q<L;q++){
          const o=q*6,b=list[q],i0=wr[o],i1=wr[o+1],j0=wr[o+2],j1=wr[o+3];
          if(i0>=i1)continue;
          const full=(i0%B===0 && j0%B===0 && i1===Math.min(i0+B,n) && j1===Math.min(j0+B,n));
          const flags=wr[o+4]+2*wr[o+5]+(full?4:0)+(this.logDrag?8:0);
          const mask=solver.flow(n,i0,i1,j0,j1,flags,gdt,cf,umax,lin,visc,rest,fric,thin);
          if(mask===-2){
            this.wFlowBlock(C,i0,i1,j0,j1,wr[o+4],wr[o+5],b);
            solver.rows[b]=65535;
          }else{
            solver.rows[b]=mask<0?0:mask;
            fDry[b]=mask<0?1:0;
          }
        }
      }else for (let q = 0; q < L; q++) { const o = q * 6; if (wr[o] < wr[o + 1]) this.wFlowBlock(C, wr[o], wr[o + 1], wr[o + 2], wr[o + 3], wr[o + 4], wr[o + 5], list[q]); }
      // 2c. move the water (and any sand it carries) across the edges
      // (a block whose flow found it dry through and through has no water to move: fDry, see wFlowBlock)
      const lastSub = s === nsub - 1;
      for(let q=0;q<L;q++){
        const o=q*6,b=list[q],rows=solver?solver.rows[b]:65535;
        if(rows && wr[o]<wr[o+1] && !fDry[b])
          this.wMoveBlock(b,wr[o],wr[o+1],wr[o+2],wr[o+3],lastSub,rows);
      }
    }
    const sb = this.sedBlock;
    // Mix neighbouring suspended concentrations on alternate tiles.
    // Two 5% pair exchanges give 9.5% net. Transport by the actual
    // face flux still runs on every substep with every original species.
    for (let q = 0; q < L; q++) {
      const o=q*6,b=list[q];
      if(sb[b] && ((b%nb+Math.floor(b/nb)+this.frame)&1) && wr[o]<wr[o+1] && !fDry[b])
        this.wSedBlock(b,wr[o],wr[o+1],wr[o+2],wr[o+3],wr[o+4],wr[o+5]);
    }

    // 3. soak into dry sand, dry thin films, flow velocity for the renderer, a little erosion, and the flow carrying
    // its momentum along. Nothing here needs every frame. The momentum carried along (wAdvBlock) does half the blocks
    // each frame (a checkerboard, so no two side by side) with twice the time step; the rest (wSoakBlock) a quarter of
    // them (every other block both ways) with four times the step: the same water for about a third of the cost. (Row
    // 76: with the river in view, all of it every other frame was a third of the water's time. The momentum keeps the
    // shorter step because four frames' worth in one go is more than its upwind step can carry on a fast river.)
    const par = this.frame & 1, col = this.frame & 3;
    const ca = W_ADV * dt * 2 / dx;
    for (let q = 0; q < L; q++) {
      const b = list[q];
      if (((b % nb + ((b / nb) | 0)) & 1) === par) this.wAdvBlock(b, ca);
    }
    dt *= 4;
    const film = 0.0004 * dt * this.evapMul;   // (evapMul: the weather's dry air and sun, weather.js; 1 without it)
    const smooth = 1 - Math.exp(-dt * 8); // the drawn flow eases, so nothing flickers
    const eroMax = W_ERODE_MAX * dt;
    const sea = this.seaLevel;
    const seaRate = this.rock !== null ? RIVER_RATE : SEA_RATE;
    const seaUp = this.waterTotal < SEA_CAP ? seaRate * dt : 0, seaDown = SEA_RATE * dt;
    // the river backed up behind a dam: each of its cells gets an even share of what the river brings in
    const pushTop = sea + POOL_MAX;
    const pushA = this.pushN > 0 ? Math.min(PUSH_RATE, PUSH_MAX / this.pushN) * dt : 0;
    C[8] = dt; C[9] = 0; C[10] = film; C[11] = smooth; C[12] = eroMax; C[13] = sea; C[14] = seaUp; C[15] = seaDown;
    C[16] = pushTop; C[17] = pushA; C[20] = 0; C[21] = 0;
    for (let q = 0; q < L; q++) {
      const b = list[q];
      if ((((b % nb) & 1) | ((((b / nb) | 0) & 1) << 1)) === col) this.wSoakBlock(b, C);
    }
    const mD = this.maxDp, mU = this.maxUp;
    mD[col] = C[20]; mU[col] = C[21];
    this.maxD = Math.max(mD[0], mD[1], mD[2], mD[3]);
    this.maxU = Math.max(mU[0], mU[1], mU[2], mU[3]);

    let total = 0, anyWake = false;
    for (let b = 0; b < NB; b++) {
      total += this.blockW[b];
      if (inR[b]) { if ((this.bCalm[b] ? 0 : act[b]) + this.bKeep[b] > W_ACT) wake[b] = W_WAKE; else if (wake[b]) wake[b]--; act[b] = 0; }
      if (wake[b]) anyWake = true;
    }
    this.waterTotal = total;
    if (!anyWake && this.frame - this.pourFrame > 30) this.sleepWater();
  }

  // 2a and 2b of stepWater for one block (C: the step's numbers, see stepWater)
  // (iS..iE, jS..jE: the cells to work, the whole block or a still block's strip, see stepWater; eR, eT: whether the
  // edges past its right and top side are worked too)
  // (b: the block; fDry[b] notes that it was found dry through and through, see below)
  wFlowBlock(C, iS, iE, jS, jE, eR, eT, b) {
    const n = this.n;
    const h = this.h, w = this.w, ux = this.ux, uz = this.uz, fx = this.fx, fz = this.fz, sc = this.wd;
    const rough = this.rough, shore = this.shore;
    const gdt = C[0], cf = C[1], umax = C[2], lin = C[3], visc = C[4], rest = C[5], fric = C[6], thin = C[7];
    const iLast = eR ? iE : iE - 1;
    const jLast = eT ? jE : jE - 1;
    // A dry block (the ring round water is mostly dry blocks): the last time it was worked every row of it was dry, so
    // all its edges were set to rest, and nothing has set them going since (no water, so nothing moved, and the
    // momentum pass leaves a cell without water alone). Still dry through and through, it would only write the same
    // zeros again: skip it. (A dry cell's 2b share is 1 and stays 1: nothing can flow out of a cell with no water.)
    const nb = this.nb, B = BLOCK, bi = b % nb, bj = (b / nb) | 0;
    const full = iS === bi * B && jS === bj * B && iE === Math.min(n, iS + B) && jE === Math.min(n, jS + B);
    const fDry = this.fDry;
    if (fDry[b] && full) {
      let dry = true;
      for (let j = jS; j < jE && dry; j++) {
        const r = j * n, e = r + iE + (iLast === iE ? 1 : 0);
        for (let k = r + iS; k < e; k++) if (w[k] >= W_DRY) { dry = false; break; }
        if (dry && j < jLast) for (let k = r + n + iS, e2 = r + n + iE; k < e2; k++) if (w[k] >= W_DRY) { dry = false; break; }
      }
      if (dry) return;
    }
    let allDry = full;
    for (let j = jS; j < jE; j++) {
      // a dry row (and dry under it, and at its far end): every edge rests, so only the zeros and 2b (as below)
      let dry = true;
      { const r = j * n, e = r + iE + (iLast === iE ? 1 : 0);
        for (let k = r + iS; k < e; k++) if (w[k] >= W_DRY) { dry = false; break; }
        if (dry && j < jLast) for (let k = r + n + iS, e2 = r + n + iE; k < e2; k++) if (w[k] >= W_DRY) { dry = false; break; } }
      if (dry) {
        for (let i = iS, k = j * n + iS; i < iE; i++, k++) {
          ux[k] = 0; fx[k] = 0; uz[k] = 0; fz[k] = 0;
          let o = 0, f;
          if (i > 0) { f = fx[k - 1]; if (f < 0) o -= f; }
          if (j > 0) { f = fz[k - n]; if (f < 0) o -= f; }
          const wk = w[k];
          sc[k] = o > wk ? wk / o : 1;
        }
        continue;
      }
      allDry = false;
      let mkc = -1;   // the lumps under the next cell, worked out already for the edge to it
      for (let i = iS, k = j * n + iS; i < iE; i++, k++) {
        const wk=w[k];
        // A face can transport at most the upstream depth above the higher
        // of its two beds. When both sides are below the film threshold,
        // even a steep slope cannot produce flux. Clear stale momentum but
        // leave the film for infiltration, sediment and rain routing.
        if(wk<=W_FILM && (i>=iLast || w[k+1]<=W_FILM) && (j>=jLast || w[k+n]<=W_FILM)){
          ux[k]=uz[k]=fx[k]=fz[k]=0;
          sc[k]=1;mkc=-1;continue;
        }
        const hk = h[k], sk = hk + wk;
        // the small lumps act on shallow water as a little extra height under it, fading out as it deepens. It is
        // each cell's own (not shared by an edge), so still water can come to rest against it instead of
        // circling for ever (a pool behind a dam stays calm, and stays put)
        // (not in the sea, the lake or the river, which hold their own level: there it would only pump water round)
        const mk = mkc >= 0 ? mkc : wk < W_MICRO_D && shore[k] !== 255 ? rough[k] * (W_MICRO - wk * W_MICRO_I) : 0;
        mkc = -1;
        if (i < iLast) {
          const k2 = k + 1, w2 = w[k2];
          if (wk <= W_FILM && w2 <= W_FILM) { ux[k] = 0; fx[k] = 0; }
          else {
            const h2 = h[k2], s2 = h2 + w2, bed = hk > h2 ? hk : h2;
            let ds = sk - s2, u = ux[k];
            mkc = w2 < W_MICRO_D && shore[k2] !== 255 ? rough[k2] * (W_MICRO - w2 * W_MICRO_I) : 0;
            ds += mk - mkc;   // the ground's small lumps steer shallow water
            const dg = (ds > 0 ? sk : s2) - bed;
            if (dg < W_STICK_D) {
              const thr = W_STICK * (1 - dg / W_STICK_D) * (0.35 + rough[k] * 0.0051);   // uneven ground: the wet edge creeps out in fingers
              if (ds > thr) ds -= thr; else if (ds < -thr) ds += thr; else { ds = 0; u *= 0.5; }
            }
            if (hk - h2 > 0.22 && wk > 0.01 && sk > s2) ds += Math.min(1.5, hk - h2 - 0.22) * 0.55;
            else if (h2 - hk > 0.22 && w2 > 0.01 && s2 > sk) ds -= Math.min(1.5, h2 - hk - 0.22) * 0.55;
            u += gdt * ds;
            const d = (u > 0 ? sk : s2) - bed;
            if (d <= W_FILM) { u = 0; fx[k] = 0; }
            else {
              { const a = 1 + u * u * W_REST_IU2, c = d + 0.004;   // (the drags over one division: u / (K + rest / a + F / c))
                u = u * a * c / ((1 + lin + (d < W_STICK_D ? thin * (W_STICK_D - d) : 0)) * a * c + rest * c + (fric * (u < 0 ? -u : u) + visc) * a); }
              if (u > umax) u = umax; else if (u < -umax) u = -umax;
              if(this.logDrag)u/=1+.58*Math.max(this.logDrag[k],this.logDrag[k+1]);
              fx[k] = u * (d < W_DCAP ? d : W_DCAP) * cf;
            }
            ux[k] = u;
          }
        } else { ux[k] = 0; fx[k] = 0; }
        if (j < jLast) {
          const k2 = k + n, w2 = w[k2];
          if (wk <= W_FILM && w2 <= W_FILM) { uz[k] = 0; fz[k] = 0; }
          else {
            const h2 = h[k2], s2 = h2 + w2, bed = hk > h2 ? hk : h2;
            let ds = sk - s2, u = uz[k];
            ds += mk - (w2 < W_MICRO_D && shore[k2] !== 255 ? rough[k2] * (W_MICRO - w2 * W_MICRO_I) : 0);
            const dg = (ds > 0 ? sk : s2) - bed;
            if (dg < W_STICK_D) {
              const thr = W_STICK * (1 - dg / W_STICK_D) * (0.35 + rough[k] * 0.0051);   // uneven ground: the wet edge creeps out in fingers
              if (ds > thr) ds -= thr; else if (ds < -thr) ds += thr; else { ds = 0; u *= 0.5; }
            }
            if (hk - h2 > 0.22 && wk > 0.01 && sk > s2) ds += Math.min(1.5, hk - h2 - 0.22) * 0.55;
            else if (h2 - hk > 0.22 && w2 > 0.01 && s2 > sk) ds -= Math.min(1.5, h2 - hk - 0.22) * 0.55;
            u += gdt * ds;
            const d = (u > 0 ? sk : s2) - bed;
            if (d <= W_FILM) { u = 0; fz[k] = 0; }
            else {
              { const a = 1 + u * u * W_REST_IU2, c = d + 0.004;   // (the drags over one division: u / (K + rest / a + F / c))
                u = u * a * c / ((1 + lin + (d < W_STICK_D ? thin * (W_STICK_D - d) : 0)) * a * c + rest * c + (fric * (u < 0 ? -u : u) + visc) * a); }
              if (u > umax) u = umax; else if (u < -umax) u = -umax;
              if(this.logDrag)u/=1+.58*Math.max(this.logDrag[k],this.logDrag[k+n]);
              fz[k] = u * (d < W_DCAP ? d : W_DCAP) * cf;
            }
            uz[k] = u;
          }
        } else { uz[k] = 0; fz[k] = 0; }
        // 2b. no cell may give away more water than it holds
        let o = 0, f = fx[k];
        if (f > 0) o += f;
        f = fz[k]; if (f > 0) o += f;
        if (i > 0) { f = fx[k - 1]; if (f < 0) o -= f; }
        if (j > 0) { f = fz[k - n]; if (f < 0) o -= f; }
        sc[k] = o > wk ? wk / o : 1;
      }
    }
    fDry[b] = allDry ? 1 : 0;
  }

  recordFall(x, y, z, vx, vz, dh, a) {
    let idx = this.fallN;
    if (idx < 24) {
      this.fallN = idx + 1;
    } else {
      const score = a * dh;
      let minIdx = -1, minScore = score;
      for (let q = 0; q < 24; q++) {
        const s = this.falls[q * 7 + 5] * this.falls[q * 7 + 6];
        if (s < minScore) { minScore = s; minIdx = q; }
      }
      if (minIdx < 0) return;
      idx = minIdx;
    }
    const o = idx * 7;
    this.falls[o] = x; this.falls[o + 1] = y; this.falls[o + 2] = z;
    this.falls[o + 3] = vx; this.falls[o + 4] = vz;
    this.falls[o + 5] = dh; this.falls[o + 6] = a;
  }

  // 2c of stepWater for one block: move the water (and any sand it carries) across its edges
  wMoveBlock(b, iS, iE, jS, jE, collectFalls = false, rows=65535) {
    const n = this.n, nb = this.nb, dx = this.dx, hs = this.size * 0.5, ox = this.ox, oz = this.oz;
    const h = this.h, w = this.w, ux = this.ux, uz = this.uz, fx = this.fx, fz = this.fz, sc = this.wd;
    const sed = this.sed, sedMat = this.sedMat, act = this.act, wdirty = this.wdirty;
    // while it rains on the window (rainOn, weather.js) a thin sheet running (both sides shallower than RILL_D) doesn't
    // count toward keeping the block awake: the rain's own run-off (rainBand) moves the sheets on blocks at rest, so the
    // water step stays with the rivulets and ponds and doesn't spread over every wet block of the window
    const sheetMin = this.rainOn ? RILL_D : -1;
    const bi = b % nb, bj = (b / nb) | 0;
    let moved = 0, sedMoved = 0;
    for (let j = jS; j < jE; j++) {
      if(!(rows & (1<<(j-jS))))continue;
      for (let i = iS, k = j * n + iS; i < iE; i++, k++) {
        let f = fx[k];
        if (f !== 0) {
          const src = f > 0 ? k : k + 1, dst = f > 0 ? k + 1 : k;
          const sf = sc[src];
          if (sf < 1) { f *= sf; fx[k] = f; ux[k] *= sf; }
          const a = f > 0 ? f : -f;
          if (a > 0) {
            const ws = w[src], ss = sed[src];
            if (ss > 0) {
              const c = Math.min(ss, a * ss / ws);
              if (c > 0) {
                this.moveSed(src, dst, c);
                sedMoved = 1;
                if (i === iE - 1 && bi + 1 < nb) { wdirty[b + 1] = 1; this.sedBlock[b + 1] = 1; }
                else if (i === iS && f < 0 && bi > 0) this.sedBlock[b] = 1;
              }
            }
            if (collectFalls && a > 1e-5 && ws > 0.01) {
              const dh = h[src] - h[dst];
              if (dh > 0.22) {
                const si = f > 0 ? i : i + 1;
                const bx = (si + 0.5 + (f > 0 ? 0.35 : -0.35)) * dx - hs + ox;
                const bz = (j + 0.5) * dx - hs + oz;
                const bvz = j > 0 ? 0.5 * (uz[src] + uz[src - n]) : uz[src];
                this.recordFall(bx, h[src] + ws, bz, ux[k], bvz, dh, a);
              }
            }
            if (ws > sheetMin || w[dst] > sheetMin) moved += a;
            w[src] = ws - a; w[dst] += a;
          }
        }
        f = fz[k];
        if (f !== 0) {
          const src = f > 0 ? k : k + n, dst = f > 0 ? k + n : k;
          const sf = sc[src];
          if (sf < 1) { f *= sf; fz[k] = f; uz[k] *= sf; }
          const a = f > 0 ? f : -f;
          if (a > 0) {
            const ws = w[src], ss = sed[src];
            if (ss > 0) {
              const c = Math.min(ss, a * ss / ws);
              if (c > 0) {
                this.moveSed(src, dst, c);
                sedMoved = 1;
                if (j === jE - 1 && bj + 1 < nb) { wdirty[b + nb] = 1; this.sedBlock[b + nb] = 1; }
                else if (j === jS && f < 0 && bj > 0) this.sedBlock[b] = 1;
              }
            }
            if (collectFalls && a > 1e-5 && ws > 0.01) {
              const dh = h[src] - h[dst];
              if (dh > 0.22) {
                const sj = f > 0 ? j : j + 1;
                const bx = (i + 0.5) * dx - hs + ox;
                const bz = (sj + 0.5 + (f > 0 ? 0.35 : -0.35)) * dx - hs + oz;
                const bvx = i > 0 ? 0.5 * (ux[src] + ux[src - 1]) : ux[src];
                this.recordFall(bx, h[src] + ws, bz, bvx, uz[k], dh, a);
              }
            }
            if (ws > sheetMin || w[dst] > sheetMin) moved += a;
            w[src] = ws - a; w[dst] += a;
          }
        }
      }
    }
    act[b] += moved;
    if (sedMoved) { wdirty[b] = 1; this.sedBlock[b] = 1; }
    else if (moved > 0) wdirty[b] = 1;   // the surface is redrawn every frame it moves
  }

  // Subtle mass-conserving lateral sediment dispersion (~0.05 across flowing wet neighbors)
  wSedBlock(b, iS, iE, jS, jE, eR, eT) {
    const n = this.n, nb = this.nb;
    const w = this.w, sed = this.sed, sedMat = this.sedMat;
    const ux = this.ux, uz = this.uz, vx = this.vx, vz = this.vz, wdirty = this.wdirty;
    const iLast = eR ? iE : iE - 1, jLast = eT ? jE : jE - 1;
    const bi = b % nb, bj = (b / nb) | 0;
    let dirty = 0, anySed = 0;
    for (let j = jS; j < jE; j++) {
      for (let i = iS, k = j * n + iS; i < iE; i++, k++) {
        if (w[k] <= 0.01) continue;
        let sk = sed[k];
        if (sk > 1e-6) anySed = 1;
        if (i < iLast) {
          const k2 = k + 1, s2 = sed[k2];
          if (w[k2] > 0.01 && (sk > 1e-6 || s2 > 1e-6)) {
            const u = ux[k], v1 = vx[k], v2 = vx[k2], z0 = uz[k], z1 = vz[k], z2 = vz[k2];
            if ((u > 0.02 || u < -0.02) || (v1 > 0.02 || v1 < -0.02) || (v2 > 0.02 || v2 < -0.02) ||
                (z0 > 0.02 || z0 < -0.02) || (z1 > 0.02 || z1 < -0.02) || (z2 > 0.02 || z2 < -0.02)) {
              const d = 0.095 * (sk - s2);
              if (d > 1e-7) {
                const mv = d < sk ? d : sk;
                this.moveSed(k, k2, mv); sk = sed[k];
                dirty = 1;
                if (i === iE - 1 && bi + 1 < nb) { wdirty[b + 1] = 1; this.sedBlock[b + 1] = 1; }
              } else if (d < -1e-7) {
                const mv = -d < s2 ? -d : s2;
                this.moveSed(k2, k, mv); sk = sed[k];
                anySed = 1;
                dirty = 1;
                if (i === iE - 1 && bi + 1 < nb) { wdirty[b + 1] = 1; this.sedBlock[b + 1] = 1; }
              }
            }
          }
        }
        if (j < jLast) {
          const k2 = k + n, s2 = sed[k2];
          if (w[k2] > 0.01 && (sk > 1e-6 || s2 > 1e-6)) {
            const u = uz[k], v1 = vz[k], v2 = vz[k2], x0 = ux[k], x1 = vx[k], x2 = vx[k2];
            if ((u > 0.02 || u < -0.02) || (v1 > 0.02 || v1 < -0.02) || (v2 > 0.02 || v2 < -0.02) ||
                (x0 > 0.02 || x0 < -0.02) || (x1 > 0.02 || x1 < -0.02) || (x2 > 0.02 || x2 < -0.02)) {
              const d = 0.095 * (sk - s2);
              if (d > 1e-7) {
                const mv = d < sk ? d : sk;
                this.moveSed(k, k2, mv); sk = sed[k];
                dirty = 1;
                if (j === jE - 1 && bj + 1 < nb) { wdirty[b + nb] = 1; this.sedBlock[b + nb] = 1; }
              } else if (d < -1e-7) {
                const mv = -d < s2 ? -d : s2;
                this.moveSed(k2, k, mv); sk = sed[k];
                anySed = 1;
                dirty = 1;
                if (j === jE - 1 && bj + 1 < nb) { wdirty[b + nb] = 1; this.sedBlock[b + nb] = 1; }
              }
            }
          }
        }
      }
    }
    if (!anySed) this.sedBlock[b] = 0;
    if (dirty) wdirty[b] = 1;
  }

  // 3 of stepWater, the momentum carried along, for one block (ca: the upwind step's reach per speed, see stepWater).
  // First-order upwind, u . grad u: each of a wet cell's two edges takes on some of the speed of the edge upstream of
  // it, along the flow and across it. Worked out from this frame's speeds and applied once the block is done, so the
  // order of the cells doesn't matter.
  wAdvBlock(b, ca) {
    const n = this.n, nb = this.nb, B = BLOCK, w = this.w, ux = this.ux, uz = this.uz, advK = this.advK, advV = this.advV;
    const bi = b % nb, bj = (b / nb) | 0;
    const iS = bi * B, iE = Math.min(n, iS + B), jS = bj * B, jE = Math.min(n, jS + B);
    let an = 0;
    for (let j = jS; j < jE; j++) {
      for (let i = iS, k = j * n + iS; i < iE; i++, k++) {
        if (w[k] < 1e-4) continue;   // (the soaking pass takes the last 0.1 mm as dried up: no water to carry anything)
        const cu = 0.5 * (ux[k] + (i > 0 ? ux[k - 1] : 0));
        const cv = 0.5 * (uz[k] + (j > 0 ? uz[k - n] : 0));
        const sa = (cu < 0 ? -cu : cu) + (cv < 0 ? -cv : cv);
        if (sa <= W_ADV_MIN) continue;
        let u0 = ux[k];
        if (i < n - 1) {
          const v0 = j > 0 ? 0.25 * (uz[k] + uz[k + 1] + uz[k - n] + uz[k - n + 1]) : 0.5 * (uz[k] + uz[k + 1]);
          let cx = u0 * ca, cz = v0 * ca;
          if (cx > 0.45) cx = 0.45; else if (cx < -0.45) cx = -0.45;
          if (cz > 0.45) cz = 0.45; else if (cz < -0.45) cz = -0.45;
          const gx = u0 > 0 ? (i > 0 ? u0 - ux[k - 1] : 0) : ux[k + 1] - u0;
          const gz = v0 > 0 ? (j > 0 ? u0 - ux[k - n] : 0) : (j < n - 1 ? ux[k + n] - u0 : 0);
          const du = cx * gx + cz * gz;
          if (du !== 0) { advK[an] = k; advV[an++] = -du; }
        }
        u0 = uz[k];
        if (j < n - 1) {
          const v0 = i > 0 ? 0.25 * (ux[k] + ux[k + n] + ux[k - 1] + ux[k + n - 1]) : 0.5 * (ux[k] + ux[k + n]);
          let cz = u0 * ca, cx = v0 * ca;
          if (cx > 0.45) cx = 0.45; else if (cx < -0.45) cx = -0.45;
          if (cz > 0.45) cz = 0.45; else if (cz < -0.45) cz = -0.45;
          const gz = u0 > 0 ? (j > 0 ? u0 - uz[k - n] : 0) : uz[k + n] - u0;
          const gx = v0 > 0 ? (i > 0 ? u0 - uz[k - 1] : 0) : (i < n - 1 ? uz[k + 1] - u0 : 0);
          const du = cz * gz + cx * gx;
          if (du !== 0) { advK[an] = -1 - k; advV[an++] = -du; }
        }
      }
    }
    for (let q = 0; q < an; q++) { const e = advK[q]; if (e >= 0) ux[e] += advV[q]; else uz[-1 - e] += advV[q]; }
  }

  // 3 of stepWater for one block (C: the step's numbers, see stepWater; C[20] C[21] gather the deepest water and the
  // fastest flow)
  wSoakBlock(b, C) {
    const n = this.n, nb = this.nb, B = BLOCK, dx = this.dx;
    const h = this.h, w = this.w, m = this.m, ux = this.ux, uz = this.uz;
    const sed = this.sed, vx = this.vx, vz = this.vz, mat = this.mat, sedMat = this.sedMat;
    const act = this.act, rough = this.rough, shore = this.shore, wetB = this.wetBlock;
    const bCalm = this.bCalm, bKeep = this.bKeep, pack = this.pack, packK = PACK_SOAK / 255;
    const dt = C[8], film = C[10], smooth = C[11], eroMax = C[12], sea = C[13], seaUp = C[14], seaDown = C[15];
    const pushTop = C[16], pushA = C[17];
    const rU = this.riverFlow ? this.riverU : null, rV = this.riverV;
    let eW = false, eE = false, eS = false, eN = false;   // ground taken near the block's sides (see the wake at the end)
    const pushMark = this.pushN > 0 ? this.riverMark : null;
    const fedMark = this.bedFed ? this.riverMark : null, seep = BED_SEEP * dt;   // (row 96: see feedRiver)
    let seeped = 0, iceGrew = false;
    const iceA = ICE_RATE * dt * (1 - ICE_WARM * this.thaw);   // (row 95: freezing goes on on a warm afternoon, slower)
    const bi = b % nb, bj = (b / nb) | 0;
    const iS = bi * B, iE = Math.min(n, iS + B), jS = bj * B, jE = Math.min(n, jS + B);
    if (!wetB[b]) {
      // dry when last visited and still dry (no water, and no sea or river cell to top up): nothing to do. (The ring of
      // dry blocks round a river is a third of its blocks; a dry visit leaves no silt or flow behind on a dry cell, and
      // neither comes back without water.)
      let dry = true;
      for (let j = jS; j < jE && dry; j++) for (let k = j * n + iS, ke = j * n + iE; k < ke; k++) if (w[k] !== 0 || shore[k] === 255) { dry = false; break; }
      if (dry) { bCalm[b] = 1; bKeep[b] = 0; this.blockW[b] = 0; return; }
    }
    let level = true, bw = 0, wet = 0, moving = 0, soaked = false, eroded = 0, dropped = 0, bu = 0, soakSum = 0, topped = 0;
    for (let j = jS; j < jE; j++) {
      for (let i = iS, k = j * n + iS; i < iE; i++, k++) {
        let wk = w[k];
        if (shore[k] === 255 && pushMark !== null && pushMark[k] === 2) {
          // river water held back by a dam: the river keeps coming in, so it rises (and is never let down)
          if (h[k] + wk < pushTop) { wk += pushA; w[k] = wk; this.seaIn += pushA; topped += pushA; }
        } else if (shore[k] === 255) {
          // the sea holds its level: topped up gently where water has run off along a trench, let down again where
          // something pushed it up (a dump, a wading wheel), so it neither drains away nor floods the beach
          const dl = sea - h[k] - wk;
          if (dl > SEA_TOL) { const a = dl < seaUp ? dl : seaUp; wk += a; w[k] = wk; this.seaIn += a; topped += a; }
          else if (dl < -2 * SEA_TOL && wk > 0) {
            let a = -dl < seaDown ? -dl : seaDown;
            if (a > wk) a = wk;
            wk -= a; w[k] = wk; this.seaOut += a; topped += a;
          }
        }
        if (wk <= 0) {
          if (wk < 0) { this.lost -= wk; w[k] = 0; }
          if (sed[k] > 0) { this.settleAll(k); eroded = 1; }
          if (vx[k] !== 0 || vz[k] !== 0) { vx[k] = 0; vz[k] = 0; moving = 1; }
          continue;
        }
        // row 95: in winter a puddle on snow or ice freezes (not the river's or the lake's water), and stays as ice
        // (no thicker than ICE_MAX: water the river keeps spilling onto a bank freezes into a rim, not a wall)
        // (the sandbox stands in a snowy yard in winter, far null: a puddle anywhere in the box freezes; in the preserve
        // only on its snow. A warm afternoon slows the freezing (iceA) and thaws ice with no water on it: meltIce)
        if (ICE_ON && wk > ICE_MIN && shore[k] < 254 && (mat[k] === 4 || this.far === null || (this.ice !== null && this.iced(k)))) {
          if (this.ice === null) { this.ice = new Float32Array(this.n * this.n).fill(NaN); this.iceB = new Float32Array(this.n * this.n); }
          const ice = this.ice, was = this.iced(k);
          if (!was) { if (ice[k] !== ice[k]) this.iceList.push(k); this.iceB[k] = h[k]; }
          const room = ICE_MAX - (h[k] - this.iceB[k]);
          if (room > 0) {
            let a = wk - ICE_MIN < iceA ? wk - ICE_MIN : iceA; if (a > room) a = room;
            wk -= a; h[k] += a; this.frozen += a;
            ice[k] = h[k]; iceGrew = true;
          } else if (!was) { ice[k] = h[k]; iceGrew = true; }
        }
        // soak: dry ground drinks the puddle and darkens, fast at first and slower as it fills (gravel and sand
        // fast, soil slower, clay hardly at all, so water pools on clay); packed ground drinks slower than loose.
        // Soaked gravel (and a little soaked sand and soil) lets the water seep on down, except below the water
        // table (the sea's level), where the ground is full already.
        const mk = m[k], gk = mat[k];
        if(gk===KIND.snow && this.thaw>0 && wk>.001 && (!this.ice || !this.iced(k))){
          const melted=Math.min(this.mobileDepth(k),dt*this.thaw*.0018);
          if(melted>0){
            const water=melted*GROUND[gk].density/1000;
            h[k]-=melted;this.lose(k,melted);wk+=water;
            this.snowmelt=(this.snowmelt||0)+water;this.dirty[b]=1;
          }
        }
        if (h[k] > 0.01) {
          const pf = 1 - pack[k] * packK;
          const mx = G_MMAX[gk];   // (row 71: clay drinks only to its limit; the rest stands on it, and it goes slick)
          if (mk < mx) {
            const ps = G_PSI[gk], soak = Math.min(wk, dt * G_SOAK[gk] * pf * (mx - mk) * (1 - ps + ps * GA_K / (mk + GA_K)) * GA_N);
            wk -= soak;
            this.soaked += soak;
            m[k] = Math.min(mx, mk + soak / G_HOLD[gk]);
            soaked = true; soakSum += soak;
          }
          const dr = G_DRAIN[gk];
          // (not under the river either, shore 254: the ground there is full, the river runs on over it)
          if (dr > 0 && wk > 0 && h[k] > sea && shore[k] < 254) { const s2 = Math.min(wk, dr * pf * dt); wk -= s2; this.soaked += s2; soakSum += s2;
            if(s2>0 && (this.frame+k)%8===0)storeSeep(this,k,s2); }
        }
        // (row 96: ...unless the river no longer reaches it: then its bed drinks it, see feedRiver)
        if (fedMark !== null && shore[k] === 254 && fedMark[k] !== 3) { const s2 = wk < seep ? wk : seep; wk -= s2; this.soaked += s2; seeped++; }
        // puddles stay; only a paper-thin film dries up, so slopes don't glisten forever
        if (wk < 0.0025) { const f = Math.min(wk, film); wk -= f; this.dried += f; }
        if (wk < 1e-4) { this.dried += wk; wk = 0; }
        w[k] = wk;
        if (wk === 0) {
          if (sed[k] > 0) { this.settleAll(k); eroded = 1; }
          if (vx[k] !== 0 || vz[k] !== 0) { vx[k] = 0; vz[k] = 0; moving = 1; }
          continue;
        }
        // flow at the cell centre, eased over a few frames
        const cu = 0.5 * (ux[k] + (i > 0 ? ux[k - 1] : 0));
        const cv = 0.5 * (uz[k] + (j > 0 ? uz[k - n] : 0));
        // (the river's own water also carries its drawn current, bx bz, which is set aside for the erosion below)
        let bx = 0, bz = 0;
        if (rU !== null && (pushMark === null || pushMark[k] !== 2)) { bx = rU[k]; bz = rV[k]; }
        let a = vx[k] + (cu + bx - vx[k]) * smooth, c = vz[k] + (cv + bz - vz[k]) * smooth;
        let fa = a - bx, fc = c - bz;
        if (fa < 1e-3 && fa > -1e-3 && fc < 1e-3 && fc > -1e-3) { a = bx; c = bz; fa = 0; fc = 0; }
        vx[k] = a; vz[k] = c;
        const sp = Math.sqrt(fa * fa + fc * fc);
        if (sp > 0) moving = 1;
        // erosion: running water lifts sand and drops it again where it slows. How much it can carry grows with how
        // fast and deep it runs, and softer patches (rough) give way first, so the channel finds its own wandering line.
        // Each kind has its own speed to start moving (G_VC) and to stay afloat (G_VK), and drops out at its own pace
        // (G_SET): fine sand goes first, clay and gravel need fast water; gravel drops at once as a bar, sand as a fan,
        // clay drifts on and lays a delta far out. So a dam washes out by what it is made of.
        const dep = wk < 0.1 ? wk : 0.1, sk = sed[k], sm = sedMat[k];
        const f = Math.min(sk, this.fine[k]);
        const surface=this.surfaceKind(k);
        const cap = W_ERODE_CAP * Math.max(0, sp - W_ERODE_V0 * G_VC[surface]) * dep;
        const soft = 0.3 + rough[k] * 0.0055;   // 0.3 .. 1.7
        const heavy = sk > f ? fallOut(sk-f, sm, sp, dep, dt) : 0;
        const light = f > 0 ? fallOut(f, this.fineMat[k], sp, dep, dt) : 0;
        if (heavy + light > 0) {
          dropped += this.depositSediment(k, heavy, light);
        } else if (sk < cap) {
          const hk = h[k];
          if (hk > 0.1) {
            // steep beds (trench walls) give up sand more easily
            const g = Math.max(
              Math.abs(hk - h[i > 0 ? k - 1 : k]), Math.abs(hk - h[i < n - 1 ? k + 1 : k]),
              Math.abs(hk - h[j > 0 ? k - n : k]), Math.abs(hk - h[j < n - 1 ? k + n : k])) / dx;
            // gravel barely budges, clay and soil hold together better than sand
            const ge = this.mobility(k,surface) * soft;
            const take = Math.min((cap-sk)*dt*3*(.4+Math.min(1.5,g))*ge,eroMax*ge,this.mobileDepth(k));
            if (take > 0) {
              h[k] = hk - take; this.suspend(k, take, surface); eroded += take;
              this.sedBlock[b] = 1;
              if (i < iS + 3) eW = true; if (i >= iE - 3) eE = true; if (j < jS + 3) eS = true; if (j >= jE - 3) eN = true;
              if (gk !== this.under[k] || this.fresh[k] > 0) this.lose(k, take);
            }
          }
        }
        // the banks: the water undercuts the dry sides of its channel, most where it runs at them (the outside of
        // a bend), so a channel widens unevenly and swings from side to side as it goes. What falls in is carried
        // on and dropped where the water slows, building little bars that push the flow over again.
        // (only where a bank stands beside it: cutBanks needs ground above the water by a quarter cell, which in the
        // middle of a river or a pond is nowhere, and there it was a fifth of this pass)
        const bank = h[k] + wk + dx * 0.25;
        if (sp > W_ERODE_V0 && wk > 0.004 && ((i < n - 1 && h[k + 1] >= bank) || (i > 0 && h[k - 1] >= bank) || (j < n - 1 && h[k + n] >= bank) || (j > 0 && h[k - n] >= bank))) {
          const cut = this.cutBanks(k, i, j, fa / sp, fc / sp, sp, eroMax * W_BANK);
          if (cut > 0) { eroded += cut; if (i < iS + 4) eW = true; if (i >= iE - 4) eE = true; if (j < jS + 4) eS = true; if (j >= jE - 4) eN = true; }
        }
        bw += wk; wet++;
        if (wk > C[20]) C[20] = wk;
        if (level && wk > W_LVL_D) {   // (the edges to the next cells, across the block's side too)
          const s = h[k] + wk;
          if (i < n - 1) { const w2 = w[k + 1]; if (w2 > W_LVL_D && Math.abs(s - h[k + 1] - w2) > W_LVL) level = false; }
          if (j < n - 1) { const w2 = w[k + n]; if (w2 > W_LVL_D && Math.abs(s - h[k + n] - w2) > W_LVL) level = false; }
        }
        const um = Math.max(ux[k] < 0 ? -ux[k] : ux[k], uz[k] < 0 ? -uz[k] : uz[k]);
        if (um > bu) bu = um;
      }
    }
    if (bu > C[21]) C[21] = bu;
    bCalm[b] = bu < W_CALM_U && level ? 1 : 0;   // creeping too slowly to see, and lying level: let the block rest
    // water still soaking in fast enough to watch (a puddle on loose sand, anything on gravel): keep the block going
    // until it has gone. A slow soak (clay, packed ground, a pool on soaked sand) lets it rest, puddle and all. The
    // sea topping up keeps it going while it refills. (Per frame: this pass covers four.)
    bKeep[b] = (wet && ((!this.rainOn && soakSum > W_SOAK_KEEP * 4 * wet) || seeped > 0 || iceGrew) ? W_ACT * 2 : 0) + topped * 0.25;
    if (iceGrew) { this.dirty[b] = 1; this.iceVer++; }
    this.blockW[b] = bw;
    if (!wet && wetB[b]) this.clearEdges(b); // just ran dry: no stale flow left on its edges
    wetB[b] = wet > 0 ? 1 : 0;
    // silt settling out of slow water (clay drifts down for a long while) only wakes the slumps and redraws once
    // enough has landed to see (DROP_WAKE), not every frame for every grain
    if (dropped > 0) { const a = this.bDrop[b] + dropped; if (a > DROP_WAKE) { eroded += a; this.bDrop[b] = 0; } else this.bDrop[b] = a; }
    const busy = (bCalm[b] ? 0 : act[b]) + bKeep[b] > W_ACT;
    if (wet || moving) this.wdirty[b] = 1;
    if ((soaked && ((this.frame >> 2) & 1) === 0) || eroded > 1e-4) this.dirty[b] = 1;   // (a soak redrawn every 8 frames)
    // water changes how steep the sand may stand, so let moving wet blocks settle
    // (ground taken near a side can leave the slope across it too steep, so that neighbour looks too)
    if (eroded > 1e-4) this.wakeRing(bi, bj, eW, eE, eS, eN);
    else if (busy) this.awake[b] = 1;   // (every visit: every 4 frames)
  }

  // The preserve's river in the window (preserve.js, after every slide): { sx, sz } where it comes in (or its spring),
  // { ex, ez } where it goes out (or the lake), world units; null when the window holds no river.
  // A live river (r.live, the preserve's river from its spring): its water runs for real here. r.src lists where it
  // comes in ({ x, z, q: its flow in cubic units a paced second, ws: its water's surface there }: the spring, and
  // where it runs in over the window's edge), r.sink where it runs out over the edge ({ x, z, ws }); stepSprings does
  // the rest. A dam then simply holds the river back: the water pools behind it as it keeps coming in.
  setRiver(r) {
    this.river = r;
    this.pushN = 0; this.bedFed = false;
    if (this.riverMark) this.riverMark.fill(0);
    this.riverCurrent(r && r.pts ? r.pts : null);
    this.springs = null;
    if (!r || !r.live) return;
    // the cells of each way in and out: the channel's cells round it (below its water), else any round it
    const n = this.n, h = this.h, cells = (p, rad, below) => {
      const [ci, cj] = this.toCell(p.x, p.z), rc = rad / this.dx, all = [], low = [];
      for (let j = Math.max(0, Math.floor(cj - rc)); j <= Math.min(n - 1, Math.ceil(cj + rc)); j++)
        for (let i = Math.max(0, Math.floor(ci - rc)); i <= Math.min(n - 1, Math.ceil(ci + rc)); i++) {
          if ((i - ci) * (i - ci) + (j - cj) * (j - cj) > rc * rc) continue;
          all.push(j * n + i);
          if (h[j * n + i] < below) low.push(j * n + i);
        }
      return Int32Array.from(low.length >= 6 ? low : all);
    };
    const src = (r.src || []).map((p) => ({ q: p.q * SEASON_FLOW, top: p.ws + POOL_MAX, k: cells(p, Math.min(SPRING_R, p.r || SPRING_R), p.ws - 0.02) }));
    const sink = (r.sink || []).map((p) => ({ ws: p.ws, k: cells(p, (p.r || SPRING_R) + 1.5, p.ws + 0.3), kq: 0 }));
    // where it runs out, the next stretch takes the water as a stream does (Manning: flow as depth^(5/3)), not by holding
    // a level: set so the river's own depth there carries its whole flow out, it runs dry when a dam cuts the flow off
    // (row 73). The flow is shared between the ways out by how much channel each has.
    let qin = 0, cap = 0;
    for (const s of src) qin += s.q;
    for (const s of sink) { s.c = 0; for (const k of s.k) s.c += Math.max(OUT_D0, s.ws - h[k]) ** OUT_M; cap += s.c; }
    for (const s of sink) s.kq = cap > 0 ? qin / cap : 0;
    if (src.length || sink.length) this.springs = { src, sink };
    if(this.springs && r.background){
      // A moving window edge represents the next stretch of river. Index
      // its cells by wake block once so unrelated edits have constant cost.
      for(const group of [src,sink])for(const port of group){
        const blocks=new Map();
        for(const k of port.k){
          const b=((k/n/BLOCK)|0)*this.nb+((k%n/BLOCK)|0);
          let row=blocks.get(b);
          if(!row)blocks.set(b,row=[]);
          row.push(k);
        }
        port.blocks=Array.from(blocks,([b,keys])=>({b,keys:Int32Array.from(keys)}));
      }
    }
  }

  // The live river's water in and out (every frame while the window holds it; dt in paced seconds). Each way in
  // pours its flow evenly over its cells, but only into those whose water stands below the top (its own surface and
  // POOL_MAX: a river dammed up rises behind the dam until it spills over, or stops coming in at the top). Where the
  // river runs out over the window's edge, the water standing above its own level there drains away freely, with the
  // ground it carries, as if it ran on (the next stretch of the river, outside the window).
  stepSprings(dt) {
    if(this.river?.background)return this.stepRiverEdges(dt);
    const S = this.springs, h = this.h, w = this.w, sed = this.sed, n = this.n, nb = this.nb, B = BLOCK;
    const wakeAt = (k) => { const b = (((k / n) | 0) / B | 0) * nb + ((k % n) / B | 0); this.wake[b] = W_WAKE; this.wetBlock[b] = 1; this.wdirty[b] = 1; };
    let added = 0, taken = 0;
    // the ways in and the ways out take turns, a frame each, each with two frames' worth (their cells are many: the
    // river's whole width round each, thousands of cells, and every frame that was a fifth of the river's water step)
    const odd = (this.frame & 1) === 1;
    dt *= 2;
    if (!odd) for (const s of S.src) {
      const K = s.k;
      let cnt = 0;
      for (let q = 0; q < K.length; q++) if (h[K[q]] + w[K[q]] < s.top) cnt++;
      if (!cnt) continue;
      const a = s.q * this.springMul * dt / cnt;   // (q: cells x depth a paced second, like PUSH_MAX; springMul: its ground water, weather.js)
      for (let q = 0; q < K.length; q++) {
        const k = K[q];
        if (h[k] + w[k] >= s.top) continue;
        w[k] += a; added += a;
        if (q % 7 === 0) wakeAt(k);
      }
    }
    if (odd) for (const s of S.sink) {
      const K = s.k, lim = OUT_RATE * dt, kq = s.kq * dt;
      for (let q = 0; q < K.length; q++) {
        const k = K[q], wk = w[k];
        if (wk <= OUT_DRY) continue;
        // as a stream carries it on (its depth), and anything standing above the river's own level runs off freely
        const x = wk - OUT_DRY, c3 = Math.cbrt(x);   // (x ** OUT_M, 5/3, as x cbrt(x)^2: a third of the time)
        let a = kq * x * c3 * c3, up = h[k] + wk - s.ws;
        if (up > lim) up = lim;
        if (up > a) a = up;
        if (a <= 0) continue;
        if (a > wk - OUT_DRY) a = wk - OUT_DRY;
        if (sed[k] > 0) { const c = sed[k] * a / wk; sed[k] -= c; this.fine[k] *= 1 - a / wk; this.sedOut += c; }   // what it carries goes on with it (counted: sedOut)
        w[k] = wk - a; taken += a;
        if (q % 7 === 0) wakeAt(k);
      }
    }
    if (added > 0) { this.seaIn += added; this.waterTotal += added; this.waterOn = true; }
    if (taken > 0) { this.seaOut += taken; this.waterTotal -= taken; this.waterOn = true; }
  }

  // Ambient current is already present. Exchange only the departure
  // from local stage on disturbed blocks. A true headwater spring still
  // uses the discharge law above and can back up behind a dam.
  stepRiverEdges(dt){
    const out=(this.frame&1)!==0,ports=out?this.springs.sink:this.springs.src;
    let volume=0;
    for(const p of ports){
      const level=out?p.ws:p.top-POOL_MAX;
      const cap=2*dt*(out?OUT_RATE:p.q*this.springMul/Math.max(1,p.k.length));
      for(const {b,keys} of p.blocks){
        if(!this.wake[b])continue;
        let delta=0;
        for(let j=0;j<keys.length;j++){
          const k=keys[j],w=this.w[k],head=this.h[k]+w-level;
          // Ignore the residual film (2 mm) and small infiltration noise.
          if(Math.abs(head)<=OUT_DRY)continue;
          const a=out?Math.min(cap,head,w-OUT_DRY):Math.min(cap,-head);
          if(a<=1e-6)continue;
          if(out && this.sed[k]>0){
            const share=a/w;
            this.sedOut+=this.sed[k]*share;
            this.sed[k]*=1-share;this.fine[k]*=1-share;
          }
          this.w[k]=out?w-a:w+a;
          delta+=a;
        }
        if(delta>0){
          volume+=delta;
          this.blockW[b]+=out?-delta:delta;
          this.wetBlock[b]=1;this.wdirty[b]=1;
        }
      }
    }
    if(out){this.seaOut+=volume;this.waterTotal-=volume;}
    else{this.seaIn+=volume;this.waterTotal+=volume;}
  }

  bore(x,z,r,cut,limit,mo,bevel=.35) {
    const got = this.cutBelow(x,z,r,cut,limit,mo,{steep:true,bevel});
    if (!(got>0)) return 0;
    // The flights lift spoil out of the hole. Drop it on the nearest
    // available shoulders, including at an edge of a remote worksite.
    const spots=[];
    for(let i=0;i<8;i++) {
      const a=i*Math.PI/4+.14, px=x+Math.sin(a)*.99, pz=z+Math.cos(a)*.99;
      if (this.inside(px,pz,.36)) spots.push([px,pz]);
    }
    if (!spots.length) spots.push([x,z]);
    for(const [px,pz] of spots) this.returnCut(px,pz,.35,1/spots.length,mo.v,true);
    return got;
  }

  addUserSpring(x, z, flow = 12, grade = this.heightAt(x,z), alreadyDrilled=false) {
    if (!this.inside(x, z)) return;
    const q = Math.max(0, Math.min(12, flow));
    if (!q) return;
    if (this.userSprings.length >= 8) this.userSprings.shift();
    const h0 = this.heightAt(x, z);
    if(!alreadyDrilled)this.bore(x,z,.48,Math.max(.15,h0-.16),18,{});
    // Pressure head follows the original collar grade. Measuring from the
    // bottom strands the outlet below the first slump of wet gravel.
    this.userSprings.push({ x,z,q,top:Math.max(.24,grade+.09),r:.48 });
    this.waterOn = true;
    this.addWater(x, z, 0.42, 0.35);
    if (this.onUserSpring) this.onUserSpring(x, z);
  }

  stepUserSprings(dt) {
    if (!this.userSprings.length) return;
    const n = this.n, nb = this.nb, B = BLOCK, h = this.h, w = this.w, dx = this.dx;
    let added = 0;
    for (let s = 0; s < this.userSprings.length; s++) {
      const sp = this.userSprings[s];
      if (!this.inside(sp.x, sp.z)) continue;
      sp.emitting = false;
      const [ci, cj] = this.toCell(sp.x, sp.z);
      const rc = sp.r / dx, rc2 = rc * rc;
      const i0 = Math.max(0, Math.floor(ci - rc)), i1 = Math.min(n - 1, Math.ceil(ci + rc));
      const j0 = Math.max(0, Math.floor(cj - rc)), j1 = Math.min(n - 1, Math.ceil(cj + rc));
      let cnt = 0;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        if ((i - ci) * (i - ci) + (j - cj) * (j - cj) > rc2) continue;
        const k = j * n + i;
        if (h[k] + w[k] < sp.top) cnt++;
      }
      if (!cnt) continue;
      const a = Math.min(sp.q * WATER_PACE * dt / cnt, 0.025);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        if ((i - ci) * (i - ci) + (j - cj) * (j - cj) > rc2) continue;
        const k = j * n + i;
        const gap = sp.top - (h[k] + w[k]);
        if (gap <= 1e-6) continue;
        const add = Math.min(gap, a * Math.sqrt(Math.min(1, gap / 0.16)));
        sp.emitting = true;
        sp.released = (sp.released || 0) + add * dx * dx;
        w[k] += add;
        added += add;
        const b = ((j / B) | 0) * nb + ((i / B) | 0);
        this.blockW[b] += add;
        this.wetBlock[b] = 1;
        this.wake[b] = W_WAKE;
        this.wdirty[b] = 1;
      }
    }
    if (added > 0) {
      this.waterTotal += added;
      this.poured += added;
      this.waterOn = true;
    }
  }

  // The current drawn along the river (r.pts: its whole course in world units, spring first). The sim holds the
  // river's water at the lake's level rather than running it down the valley, so this is only drawn: vx, vz of its own
  // water cells (shore 255) carry it, the water's surface and foam flecks show it, and it moves no water and cuts
  // nothing. It runs along the course with the river's whole flow RIVER_Q through every stretch, faster in the deep
  // middle than by the banks (as depth^(2/3), as in a real stream) and quicker over a shallow ford, and fades out into
  // the pond it starts from and the lake it ends in. Worked out again whenever the window moves (a few milliseconds).
  riverCurrent(P) {
    const n = this.n, N = n * n, dx = this.dx, sh = this.shore, w = this.w, vx = this.vx, vz = this.vz;
    if (this.riverU === null) {
      if (P === null) return;
      this.riverU = new Float32Array(N); this.riverV = new Float32Array(N);
      this.riverD = new Float32Array(N).fill(1e9); this.riverS = new Float32Array(N);
      this.riverCells = new Int32Array(N); this.riverCN = 0;
    }
    const U = this.riverU, V = this.riverV, D = this.riverD, S = this.riverS, nb = this.nb, B = BLOCK, list = this.riverCells;
    // take the old current off (only drawn, so the water's own flow is kept)
    for (let q = 0; q < this.riverCN; q++) {
      const k = list[q];
      vx[k] -= U[k]; vz[k] -= V[k]; U[k] = 0; V[k] = 0; D[k] = 1e9;
      this.wdirty[((k / n / B) | 0) * nb + ((k % n) / B | 0)] = 1;
    }
    this.riverCN = 0; this.riverFlow = false;
    if (P === null) return;
    // On the expanded map a level reach can span the entire window. Blend
    // the same current as distant water into wet cells. The solver and dam
    // handling below use the separate physical velocities for erosion.
    const field=this.river?.current;
    if(field){
      const {axes,x0,z0,step,width,rows}=field, stride=width*2;
      for(let j=0;j<n;j++){
        const z=(this.oz+(j+.5-n/2)*dx-z0)/step, b=Math.floor(z), f=z-b;
        if(b<0||b>=rows-1)continue;
        for(let i=0,k=j*n;i<n;i++,k++){
          if(w[k]<=0 || sh[k]<254)continue;
          const x=(this.ox+(i+.5-n/2)*dx-x0)/step,a=Math.floor(x),t=x-a;
          if(a<0||a>=width-1)continue;
          const p=(b*width+a)*2,q=p+stride;
          const u=(1-f)*((1-t)*axes[p]+t*axes[p+2])+f*((1-t)*axes[q]+t*axes[q+2]);
          const v=(1-f)*((1-t)*axes[p+1]+t*axes[p+3])+f*((1-t)*axes[q+1]+t*axes[q+3]);
          if(!u&&!v)continue;
          list[this.riverCN++]=k;U[k]=u;V[k]=v;vx[k]+=u;vz[k]+=v;
          this.wdirty[Math.floor(j/B)*nb+Math.floor(i/B)]=1;
        }
      }
      this.riverFlow=this.riverCN>0;
      return;
    }
    // each held water cell near the course (list): how far from it (D), how far along it (S), which way it runs (U, V)
    let cn = 0;
    const R = RIVER_REACH, H = this.size / 2, x0 = this.ox - H, z0 = this.oz - H;
    let len = 0;
    for (let q = 0; q + 1 < P.length; q++) {
      const ax = P[q][0], az = P[q][1], ex = P[q + 1][0] - ax, ez = P[q + 1][1] - az, l = Math.hypot(ex, ez);
      const s0 = len; len += l;
      if (l <= 0) continue;
      const i0 = Math.max(0, Math.floor((Math.min(ax, ax + ex) - R - x0) / dx)), i1 = Math.min(n - 1, Math.ceil((Math.max(ax, ax + ex) + R - x0) / dx));
      const j0 = Math.max(0, Math.floor((Math.min(az, az + ez) - R - z0) / dx)), j1 = Math.min(n - 1, Math.ceil((Math.max(az, az + ez) + R - z0) / dx));
      const tx = ex / l, tz = ez / l;
      for (let j = j0; j <= j1; j++) for (let i = i0, k = j * n + i0; i <= i1; i++, k++) {
        if (sh[k] !== 255 || w[k] <= 0) continue;
        const px = x0 + (i + 0.5) * dx - ax, pz = z0 + (j + 0.5) * dx - az;
        let t = (px * tx + pz * tz);
        t = t < 0 ? 0 : t > l ? l : t;
        const qx = px - tx * t, qz = pz - tz * t, d = Math.sqrt(qx * qx + qz * qz);
        if (d < R && d < D[k]) { if (D[k] === 1e9) list[cn++] = k; D[k] = d; S[k] = s0 + t; U[k] = tx; V[k] = tz; }
      }
    }
    // the flow through each stretch: how much water each RIVER_BIN of the course carries at a speed of depth^(2/3)
    // (a stretch the window's edge cuts through is only partly here, so it takes the nearest whole stretch's)
    const nbin = Math.ceil(len / RIVER_BIN) + 2, K = new Float64Array(nbin), K2 = new Float64Array(nbin), cut = new Uint8Array(nbin);
    for (let q = 0; q < cn; q++) {
      const k = list[q], c = Math.cbrt(w[k]), bn = (S[k] / RIVER_BIN) | 0, i = k % n, j = (k / n) | 0;
      K[bn] += w[k] * c * c * dx * dx / RIVER_BIN;
      if (i < 2 || j < 2 || i > n - 3 || j > n - 3) cut[bn] = 1;
    }
    for (let b = 0; b < nbin; b++) {
      if (!cut[b]) continue;
      for (let e = 1; e < 12; e++) {
        if (b - e >= 0 && !cut[b - e] && K[b - e] > 0) { K[b] = K[b - e]; break; }
        if (b + e < nbin && !cut[b + e] && K[b + e] > 0) { K[b] = K[b + e]; break; }
      }
    }
    for (let b = 0; b < nbin; b++) K2[b] = (K[Math.max(0, b - 1)] + 2 * K[b] + K[Math.min(nbin - 1, b + 1)]) / 4;
    this.riverCN = cn;
    for (let q = 0; q < cn; q++) {
      const k = list[q], kb = K2[(S[k] / RIVER_BIN) | 0];
      const c = Math.cbrt(w[k]);
      let sp = kb > 1e-6 ? RIVER_Q * c * c / kb : 0;
      if (sp > RIVER_UMAX) sp = RIVER_UMAX;
      sp *= Math.max(0, Math.min(1, S[k] / RIVER_FADE, (len - S[k]) / RIVER_FADE));
      U[k] *= sp; V[k] *= sp;
      if (sp > 0) { vx[k] += U[k]; vz[k] += V[k]; this.riverFlow = true; this.wdirty[((k / n / B) | 0) * nb + ((k % n) / B | 0)] = 1; }
    }
  }

  // Which of the river's water is backed up behind a dam, every RIVER_EVERY frames while the water is awake: two floods
  // over the wet cells. The first, from where the river goes out, marks the water still joined to the way out at the
  // river's own level (1: it flows on as before). The second, from where the river comes in, marks the rest of the
  // water joined to it (2): held back by a dam, so the river's own cells there are topped up (stepWater) and the pool
  // rises. Their blocks are kept awake while it rises. Water joined to neither (a puddle, a dug pond) holds its level.
  stepRiver() {
    const n = this.n, N = n * n, w = this.w, h = this.h, shore = this.shore, R = this.river, L = this.seaLevel;
    if (this.riverMark === null) { this.riverMark = new Uint8Array(N); this.riverQ = new Int32Array(N); }
    const mark = this.riverMark, Q = this.riverQ;
    mark.fill(0);
    this.pushN = 0;
    if (R !== null && R.live && this.springs !== null) {
      if(R.background && !this.springs.src.some(p=>p.blocks.some(row=>this.wake[row.b]))){
        this.bedFed=false;
        return;
      }
      this.feedRiver();return;
    }
    if (R === null || L <= 0 || R.live) return;   // (a live river's water really comes in: stepSprings)
    const top = L + POOL_TOL;
    // flood from the river's wet cells within RIVER_SEED of (x, z), over wet neighbours (low ones only, for the way out)
    const flood = (x, z, v, low) => {
      const [ci, cj] = this.toCell(x, z), rc = RIVER_SEED / this.dx;
      const i0 = Math.max(0, Math.floor(ci - rc)), i1 = Math.min(n - 1, Math.ceil(ci + rc));
      const j0 = Math.max(0, Math.floor(cj - rc)), j1 = Math.min(n - 1, Math.ceil(cj + rc));
      let qe = 0;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const k = j * n + i;
        if (mark[k] || shore[k] !== 255 || w[k] < RIVER_WET || (low && h[k] + w[k] > top)) continue;
        if ((i - ci) * (i - ci) + (j - cj) * (j - cj) > rc * rc) continue;
        mark[k] = v; Q[qe++] = k;
      }
      for (let q = 0; q < qe; q++) {
        const k = Q[q], i = k % n;
        for (let e = 0; e < 4; e++) {
          if ((e === 0 && i === n - 1) || (e === 1 && i === 0)) continue;
          const k2 = e === 0 ? k + 1 : e === 1 ? k - 1 : e === 2 ? k + n : k - n;
          if (k2 < 0 || k2 >= N || mark[k2] || w[k2] < RIVER_WET || (low && h[k2] + w[k2] > top)) continue;
          mark[k2] = v; Q[qe++] = k2;
        }
      }
      return qe;
    };
    flood(R.ex, R.ez, 1, true);
    const fed = flood(R.sx, R.sz, 2, false);
    // the river's own cells held back (and not yet at the top) keep their blocks awake
    const nb = this.nb, B = BLOCK, ptop = L + POOL_MAX;
    let cnt = 0;
    for (let q = 0; q < fed; q++) {
      const k = Q[q];
      if (shore[k] !== 255) continue;
      cnt++;
      if (h[k] + w[k] < ptop) { const b = (((k / n) | 0) / B | 0) * nb + ((k % n) / B | 0); if (this.wake[b] < W_WAKE) this.wake[b] = W_WAKE; }
    }
    this.pushN = cnt;
    if (cnt) this.waterOn = true;
  }

  // Row 96: which of the live river's water its flow still reaches (riverMark 3): a flood from every way in over the
  // water joined to it. The river's own bed (shore 254) anywhere else has been cut off, by a dam or a wall across it,
  // and its water soaks away into the ground (BED_SEEP, wSoakBlock) as well as running on out, so the stretch below a
  // dam drains and dries to a damp bed, and fills again once the water reaches it.
  feedRiver() {
    const n = this.n, N = n * n, w = this.w, mark = this.riverMark, Q = this.riverQ;
    let qe = 0;
    for (const s of this.springs.src) { const K = s.k; for (let q = 0; q < K.length; q++) { const k = K[q]; if (mark[k] !== 3) { mark[k] = 3; Q[qe++] = k; } } }
    for (let q = 0; q < qe; q++) {
      const k = Q[q], i = k % n;
      if (i < n - 1) { const k2 = k + 1; if (mark[k2] !== 3 && w[k2] >= RIVER_WET) { mark[k2] = 3; Q[qe++] = k2; } }
      if (i > 0) { const k2 = k - 1; if (mark[k2] !== 3 && w[k2] >= RIVER_WET) { mark[k2] = 3; Q[qe++] = k2; } }
      if (k + n < N) { const k2 = k + n; if (mark[k2] !== 3 && w[k2] >= RIVER_WET) { mark[k2] = 3; Q[qe++] = k2; } }
      if (k >= n) { const k2 = k - n; if (mark[k2] !== 3 && w[k2] >= RIVER_WET) { mark[k2] = 3; Q[qe++] = k2; } }
    }
    this.bedFed = true;
  }

  // running water in cell k (flow direction ux, uz) bites into its dry, higher neighbours: up to `amt` of each, more
  // from the side the flow runs at and from softer ground, carried off as sediment. Returns how much it took.
  cutBanks(k, i, j, ux, uz, sp, amt) {
    const n = this.n, h = this.h, w = this.w, rough = this.rough, hk = h[k] + w[k];
    let got = 0;
    for (let q = 0; q < 4; q++) {
      const di = q === 0 ? 1 : q === 1 ? -1 : 0, dj = q === 2 ? 1 : q === 3 ? -1 : 0;
      const ii = i + di, jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= n || jj >= n) continue;
      const k2 = k + di + dj * n;
      if (this.shore[k2] === 255) continue;
      const rise = h[k2] - hk;   // a bank: its ground stands above this cell's water
      if (rise < this.dx * 0.25) continue;
      const toward = di * ux + dj * uz;            // -1 .. 1: the flow running straight at this bank
      const push = toward > 0 ? 0.25 + toward : 0.25 + toward * 0.2;
      if (push <= 0) continue;
      const g2 = this.surfaceKind(k2);
      const over = sp - W_ERODE_V0 * G_VC[g2];   // (each kind gives way only to water fast enough to lift it)
      if (over <= 0) continue;
      const p2 = this.pack[k2];
      let take = Math.min(this.mobileDepth(k2),rise*.35,
        amt*over*push*this.mobility(k2,g2)*(.2+rough[k2]*.0063));
      if (take <= 1e-6) continue;
      if(rise>this.dx*.85)take+=undermine(this,k2,take,rise);
      h[k2] -= take;
      if (g2 !== this.under[k2] || this.fresh[k2] > 0) this.lose(k2, take);
      if (p2) this.pack[k2] = take >= 0.02 ? 0 : p2 * (1 - take * 50);   // the slumped bank loosens, bite by bite
      this.suspend(k, take, g2);
      got += take;
      const nb = this.nb, b2 = ((jj / BLOCK) | 0) * nb + ((ii / BLOCK) | 0);
      this.sedBlock[((j / BLOCK) | 0) * nb + ((i / BLOCK) | 0)] = 1;
      this.dirty[b2] = 1; this.awake[b2] = 1;
    }
    return got;
  }

  // the deepest water in a block (for choosing how many substeps to take)
  blockMaxDepth(b) {
    const n = this.n, nb = this.nb, B = BLOCK, w = this.w;
    const iS = (b % nb) * B, jS = ((b / nb) | 0) * B, iE = Math.min(n, iS + B), jE = Math.min(n, jS + B);
    let d = 0;
    for (let j = jS; j < jE; j++) for (let k = j * n + iS, ke = j * n + iE; k < ke; k++) if (w[k] > d) d = w[k];
    return d;
  }

  clearEdges(b) {
    const n = this.n, nb = this.nb, B = BLOCK;
    const iS = (b % nb) * B, jS = ((b / nb) | 0) * B, iE = Math.min(n, iS + B), jE = Math.min(n, jS + B);
    for (let j = jS; j < jE; j++) {
      const k0 = j * n + iS, k1 = j * n + iE;
      this.ux.fill(0, k0, k1); this.uz.fill(0, k0, k1); this.fx.fill(0, k0, k1); this.fz.fill(0, k0, k1);
    }
  }

  // a block leaves the simulated region: its water stops where it is
  releaseBlock(b) {
    const n = this.n, nb = this.nb, B = BLOCK;
    const iS = (b % nb) * B, jS = ((b / nb) | 0) * B, iE = Math.min(n, iS + B), jE = Math.min(n, jS + B);
    const { ux, uz, fx, fz, vx, vz, sed, h } = this;
    const rU = this.riverFlow ? this.riverU : null, rV = this.riverV;
    let changed = false, sand = false;
    for (let j = jS; j < jE; j++) for (let k = j * n + iS, ke = j * n + iE; k < ke; k++) {
      ux[k] = 0; uz[k] = 0; fx[k] = 0; fz[k] = 0;
      const has = rU !== null && this.w[k] > 0, bx = has ? rU[k] : 0, bz = has ? rV[k] : 0;
      if (vx[k] !== bx || vz[k] !== bz) { vx[k] = bx; vz[k] = bz; changed = true; }
      if (sed[k] > 0) { this.settleAll(k); sand = true; }
    }
    if (changed) this.wdirty[b] = 1;
    if (sand) { this.dirty[b] = 1; this.awake[b] = 1; }
  }

  sleepWater() {
    const prevR = this.prevR, NB = this.nb * this.nb;
    for (let b = 0; b < NB; b++) if (prevR[b]) this.releaseBlock(b);
    prevR.fill(0);
    this.wake.fill(0);
    this.act.fill(0);
    this.maxU = 0; this.maxUp.fill(0);
    this.fallN = 0;
    this.waterOn = false;
  }

  // Moisture dries slowly and wicks a little into drier neighbours. One row of blocks is
  // handled each frame, so the cost is spread out instead of landing on one frame.
  stepMoisture(dt) {
    const n = this.n, m = this.m, nb = this.nb, B = BLOCK;
    const bj = this.frame % nb;
    const visit = Math.floor(this.frame / nb), mark = visit % 4 === 0, wake = visit % 10 === 0;
    const el = dt * nb; // time since this row was last visited
    const dry = 0.0007 * el; // soaked sand stays wet for about twenty minutes, like a real sandbox (weather hook: dryMul or dryB, faster in the sun)
    const j0 = bj * B, j1 = Math.min(n, j0 + B);
    this.soakResting(bj, el * WATER_PACE);
    // the loops are plain functions of the arrays (below the class): as loops in here V8 kept falling out of their
    // fast code every frame (tools/world/draws.mjs TIME=1)
    // (dryB: each block's own sun from weather.js, in place of the one dryMul)
    const total = this.dryB === null ? moistDry(m, this.w, this.mat, this.shore, j0 * n, j1 * n, dry * this.dryMul)
      : moistDryB(m, this.w, this.mat, this.shore, j0, j1, n, dry, this.dryB, bj * nb);
    if (total > 0) {
      // a little wicking into neighbours so wet edges blur
      moistWick(m, this.mat, this.shore, n, Math.max(1, j0), Math.min(n - 1, j1), Math.min(0.025, 0.02 * el));
      // drying lowers the resting angle, so piles may slump: redraw and wake damp blocks now and then
      if (mark || wake) moistMark(m, this.shore, n, nb, j0, j1, bj, mark ? this.dirty : null, wake ? this.awake : null);
    }
    this.moistBand[bj] = total;
    let t = 0;
    for (let q = 0; q < nb; q++) t += this.moistBand[q];
    this.moistTotal = t;
  }


  // Puddles whose water has gone still (asleep) go on soaking in, one row of blocks a frame (the row stepMoisture
  // visits; pdt: paced seconds since the last visit): packed ground and soil finish drinking what was left when the
  // water stopped moving, clay drinks its pool over many minutes. Nothing drains on down while it rests (that only
  // happens while the water moves), so a pool on soaked sand, a lake or a moat stays. It asks for a redraw (seepShow)
  // only when a puddle's edge has dried back, and then at most every few seconds.
  soakResting(bj, pdt) {
    const n = this.n, nb = this.nb, B = BLOCK, w = this.w, m = this.m, h = this.h, mat = this.mat;
    const shore = this.shore, pack = this.pack, packK = PACK_SOAK / 255, j0 = bj * B, j1 = Math.min(n, j0 + B);
    for (let bi = 0; bi < nb; bi++) {
      const b = bj * nb + bi;
      if (!this.wetBlock[b] || this.prevR[b]) continue;   // dry, or the water step is looking after it
      if (this.frame < this.rainAt[b]) continue;   // the weather's rain pass is doing it (rainBand)
      const i0 = bi * B, i1 = Math.min(n, i0 + B);
      let took = 0, wet = 0, edge = false;
      for (let j = j0; j < j1; j++) for (let k = j * n + i0, ke = j * n + i1; k < ke; k++) {
        const wk = w[k];
        if (wk <= 0) continue;
        wet++;
        const mk = m[k];
        const g = mat[k], mx = G_MMAX[g];
        if (mk >= mx || shore[k] === 255 || h[k] <= 0.01) continue;
        const ps = G_PSI[g];
        let a = pdt * G_SOAK[g] * (1 - pack[k] * packK) * (mx - mk) * (1 - ps + ps * GA_K / (mk + GA_K)) * GA_N, nw = wk - a;
        if (nw < 1e-4) { a = wk; nw = 0; wet--; }
        w[k] = nw; m[k] = Math.min(mx, mk + a / G_HOLD[g]); took += a;
        if (nw <= 0.004 && wk > 0.004) edge = true;
      }
      if (took <= 0) continue;
      this.blockW[b] -= took; this.waterTotal -= took; this.soaked += took;
      this.wdirty[b] = 1;
      if (!wet) { this.wetBlock[b] = 0; this.blockW[b] = 0; }
      if (edge) {
        this.dirty[b] = 1;   // the wet ground it left shows too
        if (this.frame - this.seepFrame > 240) { this.seepFrame = this.frame; this.seepShow = true; }
      }
    }
  }

  // ---------- the weather's rain (weather.js drives it) ----------
  // Rain, run-off and drying on one band of rows (bj: a row of blocks), done by the weather a band a frame while it has
  // anything to do here (every: 1, or 4 while only drying). el: seconds since this band was last done. r0, r1: the rain
  // (depth a second) along the band's top and bottom edge at each block's corners (nb + 1 each), from the clouds
  // overhead, so it is heavier under a thick cloud and lighter under its edge; ev: how fast standing water evaporates
  // over each block of the band (depth a second, from the sun on it). All of it is real water in the sim, in its books
  // (poured: the rain; soaked: what the ground drinks; dried: what the sun takes; seaOut: what falls on or runs into the
  // sea, the lake and the river, and off the preserve's window):
  //  - the rain falls on each cell. Light rain comes in drops (RAIN_DROP deep), so the ground darkens in spots first
  //    and they run together as it goes on; heavy rain wets every cell every time.
  //  - the ground drinks what it can, by its own kind, its packing and how wet it already is (the same soaking as a
  //    puddle's: GROUND soak and psi), and darkens as it does; soaked through, only what drains on down (drain) gets in.
  //    So sand and gravel drink a shower for a good while, soil less, and clay and rolled tracks shed it at once.
  //  - what the ground can't drink stays on top, and runs downhill: to the lowest of its four neighbours by the water's
  //    surface (and the ground's small lumps, which steer a thin sheet, as in stepWater, so rivulets wander), as far as
  //    it runs on that slope in the time (Manning's rule: deeper and steeper runs faster). A thin sheet gets part of the
  //    way to the next cell; where the sheets have gathered into a rivulet it runs several cells on down its line in a
  //    visit, spread along it (so the rivulet shows as a thread of water, thinner where it runs fast). A sheet thinner
  //    than the water step's own film (W_FILM), or on ground too flat for its stickiness (W_STICK), stays put, as
  //    stepWater keeps it. Where it stops, in a dip, a rut or a hole, a puddle starts and grows, and once it is full it
  //    spills over its lowest side and runs on; it runs into the sea, the lake and the river, and in the preserve off
  //    over the window's edge where the ground falls away.
  //  - standing water evaporates where the sun is on it (ev).
  // Water at rest stays asleep: only its soaking is done here (soakResting leaves those blocks alone meanwhile). st
  // gathers the band's totals (rain, sea, drunk, gone, out, moved, wet: the water standing on the band afterwards).
  // Water that is moving in the water step (a block it is awake on) gets its rain and evaporation here, and the rest
  // from the water step itself.
  rainBand(bj, el, every, r0, r1, ev, st) {
    const n = this.n, nb = this.nb, B = BLOCK, N = n * n;
    const h = this.h, w = this.w, m = this.m, mat = this.mat, pack = this.pack, shore = this.shore, rough = this.rough;
    const prevR = this.prevR, wetB = this.wetBlock, sea = this.seaLevel, dx = this.dx;
    if (this.rinc === null) this.rinc = new Float32Array(N);
    const inc = this.rinc, bW = this.rbW, bN = this.rbN, bF = this.rbF, bM = this.rbM;
    const pdt = el * WATER_PACE, packK = PACK_SOAK / 255;
    const sheet = RUN_K * pdt / dx;   // the share of a sheet that runs on in a visit, per depth^(2/3) x sqrt(slope)
    const j0 = bj * B, j1 = Math.min(n, j0 + B);
    const edgeOut = this.rock !== null;   // the preserve: the ground goes on past the window, and so does the water
    let rs = this.rseed | 0, rainIn = 0, rainSea = 0, drunk = 0, gone = 0, out = 0, moved = 0, wet = 0;
    let incLo = Math.max(0, j0 - 1), incHi = Math.min(n - 1, j1);   // the rows run-off has run on to
    bW.fill(0); bN.fill(0); bF.fill(0);
    for (let j = j0; j < j1; j++) {
      const fj = (j - j0 + 0.5) / B;
      for (let bi = 0; bi < nb; bi++) {
        const b = bj * nb + bi, awake = prevR[b] !== 0;
        const ra = r0[bi] + (r1[bi] - r0[bi]) * fj, rb = r0[bi + 1] + (r1[bi + 1] - r0[bi + 1]) * fj;
        if (ra <= 0 && rb <= 0 && !wetB[b]) continue;   // dry and no rain: nothing to do
        bF[bi] |= 4;
        const e = ev[bi] * el, i0 = bi * B, i1 = Math.min(n, i0 + B), dr = (rb - ra) / B;
        for (let i = i0, k = j * n + i0; i < i1; i++, k++) {
          // the rain on this cell (R: its share since the last visit; a: what lands now, a drop or the lot)
          const R = (ra + dr * (i - i0 + 0.5)) * el;
          let a = 0;
          if (R > 0) {
            if (R >= RAIN_DROP) a = R;
            else { rs ^= rs << 13; rs ^= rs >>> 17; rs ^= rs << 5; if ((rs >>> 0) * (RAIN_DROP / 4294967296) < R) a = RAIN_DROP; }
          }
          if (shore[k] >= 254) { rainSea += a; continue; }   // the sea, the lake and the river take it in (their own level)
          const w0 = w[k];
          let wk = w0 + a;
          rainIn += a;
          if (!awake && wk > 0 && h[k] > 0.01) {
            // the ground drinks (the water step does this itself where it runs)
            const mk = m[k], g = mat[k], pf = 1 - pack[k] * packK, ps = G_PSI[g], mx = G_MMAX[g];   // (row 71: clay only to its limit)
            let cap = mk < mx ? pdt * G_SOAK[g] * pf * (mx - mk) * (1 - ps + ps * GA_K / (mk + GA_K)) * GA_N : 0;
            if (w0 <= 0) {
              // bare ground: soaked through, it drains on down; and a drop meets ground that has drunk and drained
              // since the last one fell here (a / R visits' worth)
              if (mk > mx - 0.02 && h[k] > sea) cap += G_DRAIN[g] * pf * pdt;
              if (a > R) cap *= a / R;
            }
            const d = wk < cap ? wk : cap;
            if (d > 0) {
              const nm = mk + d / G_HOLD[g];
              m[k] = nm < mx ? nm : mx;
              bM[b] += m[k] - mk;
              drunk += d; wk -= d;
              if (wk < 1e-6) { drunk += wk; wk = 0; }
            }
          }
          if (wk > 0 && e > 0) { const t = wk < e ? wk : e; wk -= t; gone += t; if (wk < 1e-6) { gone += wk; wk = 0; } }
          if (!awake && wk > W_FILM) {
            // run-off: downhill to the lowest neighbour (the small lumps steer a thin sheet, as in stepWater)
            const mk0 = wk < W_MICRO_D ? rough[k] * (W_MICRO - wk * W_MICRO_I) : 0;
            const sk = h[k] + wk + mk0;
            let to = -1, bs = sk, bh = 0;
            for (let q = 0; q < 4; q++) {
              let kk;
              if (q === 0) { if (i === 0) continue; kk = k - 1; } else if (q === 1) { if (i === n - 1) continue; kk = k + 1; }
              else if (q === 2) { if (j === 0) continue; kk = k - n; } else { if (j === n - 1) continue; kk = k + n; }
              const w2 = w[kk] + inc[kk];
              const s2 = h[kk] + w2 + (w2 < W_MICRO_D && shore[kk] !== 255 ? rough[kk] * (W_MICRO - w2 * W_MICRO_I) : 0);
              if (s2 < bs) { bs = s2; to = kk; bh = h[kk]; }
            }
            if (edgeOut && (i === 0 || j === 0 || i === n - 1 || j === n - 1)) {
              // at the window's edge: the ground beyond goes on as it comes (the slope across the edge cell, continued)
              const hin = i === 0 ? h[k + 1] : i === n - 1 ? h[k - 1] : j === 0 ? h[k + n] : h[k - n];
              const s2 = 2 * h[k] - hin;
              if (s2 < bs) { bs = s2; to = -2; bh = s2; }
            }
            if (to !== -1) {
              const bed = h[k] > bh ? h[k] : bh, dg = sk - mk0 - bed;
              let drop = sk - bs;
              if (dg < W_STICK_D) drop -= W_STICK * (1 - (dg > 0 ? dg : 0) / W_STICK_D) * (0.35 + rough[k] * 0.0051);
              const dd = dg < wk ? dg : wk;
              if (drop > 0 && dd > W_FILM) {
                // how far it runs this visit, in cells: a thin sheet only part of the way to the next cell, a
                // gathered rivulet several cells on down its line (spread along it evenly, deepest where it slows)
                const f = sheet * Math.cbrt(dd * dd) * Math.sqrt(drop / dx);
                let q = f < 1 ? dd * f : dd;
                if (q > drop * 0.5) q = drop * 0.5;   // never past level with the lower side
                wk -= q; moved += q;
                const hops = f < 2 ? 1 : f < RUN_HOPS ? f | 0 : RUN_HOPS, share = q / hops;
                if (to === -2) out += q;
                else {
                  inc[to] += share;
                  let c = to, left = q - share;
                  for (let hp = 1; hp < hops; hp++) {
                    // on down the steepest way from c (by the water's surface, with what is on its way there)
                    const ci = c % n, cj = (c / n) | 0, wc = w[c] + inc[c];
                    const sc = h[c] + wc + (wc < W_MICRO_D && shore[c] !== 255 ? rough[c] * (W_MICRO - wc * W_MICRO_I) : 0);
                    let nx = -1, ns = sc;
                    for (let q2 = 0; q2 < 4; q2++) {
                      let kk;
                      if (q2 === 0) { if (ci === 0) continue; kk = c - 1; } else if (q2 === 1) { if (ci === n - 1) continue; kk = c + 1; }
                      else if (q2 === 2) { if (cj === 0) continue; kk = c - n; } else { if (cj === n - 1) continue; kk = c + n; }
                      const w2 = w[kk] + inc[kk];
                      const s2 = h[kk] + w2 + (w2 < W_MICRO_D && shore[kk] !== 255 ? rough[kk] * (W_MICRO - w2 * W_MICRO_I) : 0);
                      if (s2 < ns) { ns = s2; nx = kk; }
                    }
                    if (nx < 0 || shore[c] >= 254) break;   // a hollow (or the sea, the lake, the river): the rest stays here
                    c = nx; inc[c] += share; left -= share;
                    const cr = (c / n) | 0;
                    if (cr < incLo) incLo = cr; if (cr > incHi) incHi = cr;
                  }
                  if (left > 0) inc[c] += left;
                }
              }
            }
          }
          w[k] = wk;
          if (wk !== w0) {
            bW[bi] += wk - w0;
            if ((wk > 0.004) !== (w0 > 0.004)) bF[bi] |= 3;
            else if (wk > 0.004 && (wk - w0 > 5e-4 || w0 - wk > 5e-4)) bF[bi] |= 1;
          }
          if (wk > 0) { bN[bi]++; wet += wk; }
        }
      }
    }
    this.rseed = rs;
    // each block's water books, and what to redraw: the water that changed, the ground a puddle has spread over or
    // left, and the ground that has darkened (once enough has to show)
    const till = this.frame + (every + 1) * nb;
    for (let bi = 0; bi < nb; bi++) {
      if (!(bF[bi] & 4)) continue;
      const b = bj * nb + bi;
      this.rainAt[b] = till;
      this.blockW[b] += bW[bi];
      if (bN[bi] > 0) wetB[b] = 1;
      else if (!prevR[b]) { wetB[b] = 0; this.blockW[b] = 0; }
      if (bF[bi] & 1) this.wdirty[b] = 1;
      if (bF[bi] & 2) this.dirty[b] = 1;
      if (bM[b] > M_SHOW) { this.dirty[b] = 1; bM[b] = 0; }
    }
    // the run-off that ran on into the next cells (onto the rows either side of the band too)
    for (let j = incLo; j <= incHi; j++) {
      for (let k = j * n, ke = k + n; k < ke; k++) {
        const v = inc[k];
        if (v === 0) continue;
        inc[k] = 0;
        const w0 = w[k], b = ((j / B) | 0) * nb + (((k - j * n) / B) | 0);
        w[k] = w0 + v; wet += v;
        this.blockW[b] += v; wetB[b] = 1;
        if (w0 + v > 0.004) { this.wdirty[b] = 1; if (w0 <= 0.004) this.dirty[b] = 1; }
      }
    }
    this.poured += rainIn + rainSea; this.seaOut += rainSea + out;
    this.soaked += drunk; this.dried += gone;
    this.waterTotal += rainIn - drunk - gone - out;
    if (st) { st.rain += rainIn; st.sea += rainSea; st.drunk += drunk; st.gone += gone; st.out += out; st.moved += moved; st.wet += wet; }
    return moved;
  }

  // recompute the per-block water bookkeeping from w (after loading or clearing)
  resetWaterState(keepFlow=false) {
    this.mixCache=null;
    const n = this.n, nb = this.nb, B = BLOCK, NB = nb * nb, w = this.w;
    if(!keepFlow)for (const a of [this.ux, this.uz, this.fx, this.fz, this.vx, this.vz]) a.fill(0);
    if (this.riverFlow) { this.vx.set(this.riverU); this.vz.set(this.riverV); }   // the river's drawn current stays
    this.wake.fill(0); this.prevR.fill(0); this.inR.fill(0); this.act.fill(0);
    this.blockW.fill(0); this.wetBlock.fill(0); this.sedBlock.fill(0);
    this.pushN = 0;   // which river water is backed up is looked at again (stepRiver)
    if (this.ice !== null) { this.ice.fill(NaN); this.iceList.length = 0; this.iceStale = false; this.iceVer++; }   // (row 95: no ice)
    let t = 0;
    const sed = this.sed;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = j * n + i, v = w[k];
      if (sed[k] > 0) this.sedBlock[((j / B) | 0) * nb + ((i / B) | 0)] = 1;
      if (v <= 0) continue;
      const b = ((j / B) | 0) * nb + ((i / B) | 0);
      this.blockW[b] += v; this.wetBlock[b] = 1; t += v;
    }
    for (let b = 0; b < NB; b++) if (this.wetBlock[b]) this.wake[b] = W_WAKE;
    this.waterTotal = t;
    this.waterOn = t > 0;
    this.maxD = 0; this.maxU = 0;
    for (let k = 0; k < w.length; k++) if (w[k] > this.maxD) this.maxD = w[k];
    this.maxDp.fill(this.maxD); this.maxUp.fill(0);
    this.fallN = 0;
    this.bCalm.fill(0); this.bKeep.fill(0); this.bDrop.fill(0); this.fDry.fill(0);
  }

  // After the preserve's window slid (simwindow.js shift): the water's flow and its per-block state were moved over
  // with it; the blocks bi0..bi1 x bj0..bj1 (the new chunks and the seam beside them) are counted again and their water
  // woken, so it settles against the water that was already there. The rest of the water simply carries on (row 59).
  waterAfterShift(bi0, bi1, bj0, bj1,rest=null) {
    const n = this.n, nb = this.nb, B = BLOCK, w = this.w;
    this.fDry.fill(0);   // (not moved over with the rest: every block is worked in full once more)
    for (let bj = bj0; bj <= bj1; bj++) for (let bi = bi0; bi <= bi1; bi++) {
      const b = bj * nb + bi;
      let v = 0;
      for (let j = bj * B, je = Math.min(n, j + B); j < je; j++) for (let k = j * n + bi * B, ke = j * n + Math.min(n, bi * B + B); k < ke; k++) v += w[k];
      this.blockW[b] = v; this.wetBlock[b] = v > 0 ? 1 : 0;
      if (v > 0) { this.wake[b] = rest?.[b]?0:W_WAKE; this.wdirty[b] = 1; }
    }
    let t = 0, on = false;
    for (let b = 0; b < nb * nb; b++) { t += this.blockW[b]; if (this.wake[b]) on = true; }
    this.waterTotal = t;
    this.waterOn = on;
    // The overlapping blocks kept their sediment flags. Incoming live sites set theirs in SimWindow.
  }

  totalSand() { let s = 0; for (let k = 0; k < this.h.length; k++) s += this.h[k] + this.sed[k]; return s; }
  busy() {
    if (this.waterOn) return true;
    if (this.seepShow) { this.seepShow = false; return true; }
    for (let b = 0; b < this.awake.length; b++) if (this.awake[b]) return true;
    return false;
  }

  // ---------- save / load ----------
  serialize() {
    const N = this.n * this.n;
    const hq = new Uint16Array(N), mq = new Uint8Array(N);
    for (let k = 0; k < N; k++) { hq[k] = Math.min(65535, Math.round((this.h[k] + this.sed[k]) * 4000)); mq[k] = Math.round(this.m[k] * 255); }
    const wq = new Uint16Array(N);
    let anyW = false;
    for (let k = 0; k < N; k++) { wq[k] = Math.min(65535, Math.round(this.w[k] * 8000)); if (wq[k]) anyW = true; }
    const o = { n: this.n, size: this.size, h: b64(new Uint8Array(hq.buffer)), m: b64(mq) };
    if (anyW) o.w = b64(new Uint8Array(wq.buffer));
    o.g = b64(rleEncode(this.mat));   // kinds of ground: big patches, so a run-length list stays small
    // the second layer, only when some cell has one: the kind under it and how thick the top is
    let layered = false;
    for (let k = 0; k < N; k++) if (this.under[k] !== this.mat[k]) { layered = true; break; }
    if (layered) {
      const tq = new Uint16Array(N);
      for (let k = 0; k < N; k++) tq[k] = this.under[k] === this.mat[k] ? 0 : Math.max(1, Math.min(65535, Math.round(this.top[k] * 4000)));
      o.u = b64(rleEncode(this.under));
      o.t = b64(new Uint8Array(tq.buffer));
    }
    // how packed the ground is (in 16 steps, so the run-length list stays short) and the beach
    const pq = new Uint8Array(N);
    for (let k = 0; k < N; k++) pq[k] = this.pack[k] >> 4;
    o.c = b64(rleEncode(pq));
    if (this.seaLevel > 0) { o.sea = this.seaLevel; o.sh = b64(rleEncode(this.shore)); }
    return o;
  }
  deserialize(o) {
    if (!o || o.n !== this.n || o.size !== this.size) return false;
    const hb = unb64(o.h), mb = unb64(o.m);
    const N = this.n * this.n;
    if (hb.length !== N * 2 || mb.length !== N) return false;
    const hq = new Uint16Array(hb.buffer, hb.byteOffset, N);
    for (let k = 0; k < N; k++) { this.h[k] = hq[k] / 4000; this.m[k] = mb[k] / 255; this.w[k] = 0; }
    this.sed.fill(0); this.fine.fill(0); this.sedBlock.fill(0);
    if (o.w) {
      const wb = unb64(o.w);
      if (wb.length === N * 2) {
        const wq = new Uint16Array(wb.buffer, wb.byteOffset, N);
        for (let k = 0; k < N; k++) this.w[k] = wq[k] / 8000;
      }
    }
    // a save from before there were kinds of ground gets the starting patches (the shape of its sand is kept)
    if (!(o.g && rleDecode(unb64(o.g), this.mat))) this.paintGround(false);
    this.under.set(this.mat); this.top.fill(0); this.fresh.fill(0);
    if (o.u && o.t) {
      const tb = unb64(o.t), u = new Uint8Array(N);
      if (tb.length === N * 2 && rleDecode(unb64(o.u), u)) {
        const tq = new Uint16Array(tb.buffer, tb.byteOffset, N);
        for (let k = 0; k < N; k++) if (u[k] !== this.mat[k] && tq[k]) { this.under[k] = u[k]; this.top[k] = tq[k] / 4000; }
      }
    }
    // packing (an older save: a fresh sandbox's middling) and the beach (an older save has none)
    const pq = new Uint8Array(N);
    if (o.c && rleDecode(unb64(o.c), pq, 16)) for (let k = 0; k < N; k++) this.pack[k] = pq[k] * 17;
    else this.pack.fill(PACK_MID);
    this.shore.fill(0); this.seaLevel = -1;
    if (o.sh && o.sea > 0 && rleDecode(unb64(o.sh), this.shore, 256)) this.seaLevel = +o.sea;
    else this.shore.fill(0);
    this.sedMat.fill(0);
    this.resetWaterState();
    this.awake.fill(1);
    this.dirty.fill(1);
    return true;
  }
}

// run-length list of a byte array: value, run length (1..255), value, run length, ...
function rleEncode(a) {
  const out = [];
  for (let k = 0; k < a.length;) {
    const v = a[k];
    let r = 1;
    while (k + r < a.length && r < 255 && a[k + r] === v) r++;
    out.push(v, r);
    k += r;
  }
  return Uint8Array.from(out);
}
// fills dst from a run-length list; false (dst left alone) unless it is exactly the right size with valid kinds
// (values below max: by default the kinds of ground)
function rleDecode(src, dst, max = GROUND.length) {
  let total = 0;
  for (let q = 0; q + 1 < src.length; q += 2) { if (src[q] >= max) return false; total += src[q + 1]; }
  if (total !== dst.length || src.length % 2) return false;
  for (let q = 0, k = 0; q < src.length; q += 2) { dst.fill(src[q], k, k + src[q + 1]); k += src[q + 1]; }
  return true;
}

function b64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}
function unb64(str) {
  const s = atob(str);
  const u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
  return u8;
}

// moistDry with each block's own drying speed (dryB from b0, the band's first block: weather.js's sun on it)
function moistDryB(m, w, mat, shore, j0, j1, n, dry, dryB, b0) {
  const SW = 1 / 254, B = BLOCK;
  let total = 0;
  for (let j = j0; j < j1; j++) for (let i = 0, k = j * n; i < n; i++, k++) {
    const v = m[k], sh = shore[k];
    if (v <= 0 && !sh) continue;
    if (w[k] <= 0) {
      const g = mat[k], st = v * G_MST[g];
      const d = dryB[b0 + ((i / B) | 0)] * dry * G_DRY[g] * (st >= 1 ? 1 : st * st > DRY2_MIN ? st * st : DRY2_MIN);
      let nv = v > d ? v - d : 0;
      if (sh) { let f = sh === 255 ? 1 : sh * SW; if (f > G_MMAX[g]) f = G_MMAX[g]; if (nv < f) nv = f; }
      m[k] = nv;
    }
    else if (sh === 255) m[k] = G_MMAX[mat[k]];
    total += m[k];
  }
  return total;
}

// stepMoisture's three loops over one row of blocks (cells k0..ke): drying, returning the row's total wetness
function moistDry(m, w, mat, shore, k0, ke, dry) {
  const SW = 1 / 254;
  let total = 0;
  for (let k = k0; k < ke; k++) {
    const v = m[k], sh = shore[k];
    if (v <= 0 && !sh) continue;
    // gravel dries fast, soil slowly, clay very slowly; the sand by the sea never dries past its own wetness
    if (w[k] <= 0) {
      // two stages: full rate while the top is wet, then slower as the rest wicks up from below (G_MST: 1 / mStage)
      const g = mat[k], st = v * G_MST[g];
      const d = dry * G_DRY[g] * (st >= 1 ? 1 : st * st > DRY2_MIN ? st * st : DRY2_MIN);
      let nv = v > d ? v - d : 0;
      if (sh) { let f = sh === 255 ? 1 : sh * SW; if (f > G_MMAX[g]) f = G_MMAX[g]; if (nv < f) nv = f; }
      m[k] = nv;
    }
    // under a puddle it doesn't dry; it gets wet by drinking the puddle (stepWater), so clay under a pool stays
    // thirsty and the pool stays. The sea's bed is soaked through.
    else if (sh === 255) m[k] = G_MMAX[mat[k]];
    total += m[k];
  }
  return total;
}

// wicking: rows ja..jb-1 share a little (g) of their wetness with drier neighbours
function moistWick(m, mat, shore, n, ja, jb, g) {
  for (let j = ja; j < jb; j++) {
    for (let i = 1, k = j * n + 1; i < n - 1; i++, k++) {
      const v = m[k];
      if (v <= 0.02 || shore[k]) continue;   // the beach's wet sand keeps its water (it would wick on for ever)
      const share = v * g;
      let given = 0;
      if (m[k + 1] < v) { const nb = k + 1, mx = G_MMAX[mat[nb]], add = m[nb] + share > mx ? Math.max(0, mx - m[nb]) : share; if (add > 0) { m[nb] += add; given += add; } }
      if (m[k - 1] < v) { const nb = k - 1, mx = G_MMAX[mat[nb]], add = m[nb] + share > mx ? Math.max(0, mx - m[nb]) : share; if (add > 0) { m[nb] += add; given += add; } }
      if (m[k + n] < v) { const nb = k + n, mx = G_MMAX[mat[nb]], add = m[nb] + share > mx ? Math.max(0, mx - m[nb]) : share; if (add > 0) { m[nb] += add; given += add; } }
      if (m[k - n] < v) { const nb = k - n, mx = G_MMAX[mat[nb]], add = m[nb] + share > mx ? Math.max(0, mx - m[nb]) : share; if (add > 0) { m[nb] += add; given += add; } }
      m[k] = v - given;
    }
  }
}

// marks the row's still damp blocks for a redraw (dirty) and a settle (awake); either may be null
function moistMark(m, shore, n, nb, j0, j1, bj, dirty, awake) {
  const B = BLOCK, SW = 1 / 254;
  for (let bi = 0; bi < nb; bi++) {
    let any = false;
    const i0 = bi * B, i1 = Math.min(n, i0 + B);
    for (let j = j0; j < j1 && !any; j++) for (let k = j * n + i0, ke = j * n + i1; k < ke; k++) {
      // beach sand no wetter than it always is has nothing left to dry (so the game can rest)
      if (m[k] > 0.01 + (shore[k] === 255 ? 1 : shore[k] * SW)) { any = true; break; }
    }
    if (!any) continue;
    if (dirty !== null) dirty[bj * nb + bi] = 1;
    if (awake !== null) awake[bj * nb + bi] = 1;
  }
}
