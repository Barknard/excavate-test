// The feller buncher: a tracked tree-cutting machine for the Nature Preserve. A yellow crawler with a guarded cab and
// a long boom; on the boom's end hangs the felling head: an upright frame with two pairs of curved grab arms and a
// round saw underneath. It drives up to a standing tree, the arms hug the trunk, the saw hums for a moment (a soft
// buzz, a sprinkle of sawdust), the arms let go and the tree tips slowly over in the direction the machine picked,
// lands with a soft whump and lies as a log. Then the head turns flat, picks the log up and lays it on a tidy row
// beside the work (the deck), every log side by side, pointing the same way. When it has nothing left to cut it calls
// the log truck on the walkie-talkie: the truck drives over, its own grapple loads the deck onto its bunk, carries the
// logs to the yard and lays them down there, and comes back while logs are left on the deck. Calm by design: nothing
// flies, the trees fall slowly, and the saw only ever touches a trunk.
//
// How it picks things (it knows the ground and how it works on it):
//   the deck      just outside the painted patch on the side toward the yard (where the truck comes from): dry,
//                 fairly flat ground with no trees on it (nor where the machine stands to lay the logs), inside the
//                 sand window, clear of other painted patches. Rows of four logs side by side, across the way in.
//   which tree    the order of the patch's trees is the fleet's usual nearest-first, so it works in from the edge it
//                 arrived at (and never drives through the stand to reach the far side first).
//   where to stand a ring of spots round the tree at the arm's comfortable reach: dry, not steep, no tree under its
//                 tracks, no other machine there, short to drive to, on the deck's side when it can.
//   which way it falls  away from the machine (never toward the cab or broadside), toward the deck when it can, and
//                 never onto another machine, the deck, water or the edge of the window; standing trees in the way
//                 count against a direction too.
//   the log truck called only once the cutting is done (no truck waiting under falling trees), and only a free one;
//                 a far one comes by the preserve's long drive (travel.js), loads, takes the logs to the yard, and
//                 comes back while any are left.
//
// =============================================== API (for the foreman and tests) ======================================
//  m.kind 'feller', the shared Machine API (vehicles.js head comment), plus:
//  m.fellArea(Region | polygon) -> bool   fell every standing tree painted, stacking each log on the deck (= workArea)
//  m.fellTree(target) -> bool             target: { x, z } (the nearest standing tree there) or { kind, i } (a flora tree)
//  m.stackArea(Region | polygon) -> bool  only gather the logs and sticks lying in the patch onto the deck
//  m.stackLog(toy) -> bool                put that one log on the deck
//  m.callTruck() -> the log truck or null calls a free log truck to haul the deck away (done by itself when m.autoHaul)
//  m.treesIn(Region | polygon) -> [{ kind, i, x, z, s }]   the standing trees it would fell there
//  m.canWorkAt(x, z) -> bool              a standing tree (or wood lying) near (x, z): the brush paints orange there,
//                                         grey elsewhere (input.js, paint.js); a patch with nothing to cut or gather is
//                                         no job at all (workArea false: the paint fades and it stays put)
//  m.tapTargets(x, z, R, job) -> [t]      what a tap near (x, z) could mean (row 40, input.js workTap): the standing trees
//                                         (not with Stack lit) and the wood lying within R, as { x, y, z, h, r, tree | log }
//  m.workOn(t) -> bool                    one of those tapped: drive there and cut it (or put it on the deck)
//  m.deckLogs() -> [toy]                  the logs lying on its deck now
//  m.busy (read only)                     true while it has trees or logs to do, holds a log, or its truck is hauling
//  m.autoHaul = true                      false: the foreman calls callTruck itself
//  m.bunch = true                         false: fell only, leave the logs where they land
//  m.deck { x, z, yaw, ax, az }           where its logs go (made with the first job), null before
//  callbacks (each optional, plain functions set by the caller):
//    m.onFelled({ kind, x, z, log })   a tree is down and lies as the log `log` (null for a cactus)
//    m.onStacked(log)                  a log was laid on the deck
//    m.onAreaDone()                    every order it had is done (before the truck is called)
//    m.onTruck(truck)                  a log truck was called and is on its way
//    m.onHauled({ truck, trips, ok })  the truck has taken the deck away (ok) or the haul ended early (!ok)
//  counts: m.stats { felled, stacked, trips, loads }
// ======================================================================================================================
import * as THREE from 'three';
import { Machine, NEW_MACHINES, MACHINE_CLASSES, MACHINE_KIT as K } from './vehicles.js';
import { tailLamps } from './machines/kit.js';
import * as D from './detail.js';
import { recruit, greet, letGo, areasOf } from './team.js';
import { dropFor, showAuto, hideAuto, pileAxes, aimDrop } from './teamup.js';   // the team's unload flag (teamup.js)
import { Region, inArea } from './region.js';
import { trackSag, sagAt, SAG_N } from './ride.js';
import { CHUNK, NCX, NCZ, MAP_X0, MAP_Z0 } from './chunks.js';
import { boxPoints } from './hull.js';
import { groundLift } from './tooldepth.js';

const { CB, rbox, box, cyl, pin, rod, sphere, profile, tube, torus, marker, cab, lamp, stack, precleaner, rails, Ram, lampMarker,
  solve2, poseStep, propsOf, AX_X, ease, clamp, wrapAngle } = K;
const { Y, YD, DK, BK, ST, RD, GR, CH, LR } = K.palette;
const TAU = Math.PI * 2, HALF = Math.PI / 2;

// the undercarriage (as the rock breaker's, a little longer), the upper, the boom foot, the two links of the arm, and
// the felling head: PIV the head's tilt pivot below the boom's tip pin, GY/GZ the middle of the grip (between the arm
// pairs, in front of the frame) from that pivot, SAW the saw's height below it
const FB = { TX: 0.64, A: 0.8, R: 0.21, UY: 0.55, P0: [-0.14, 0.46, 0.52], L1: 1.8, L2: 1.45, PIV: 0.24, GY: 0.5, GZ: 0.3, SAW: 1.08 };
const GRIP_H = 0.66;          // how high on the trunk the arms hug a standing tree (the saw under them then cuts right by the ground)
const STAND_TREE = 2.8;       // from the machine's middle to a tree it cuts
const STAND_LOG = 2.45;       // to a log it picks up
const STAND_DECK = 2.9;       // to a slot on the deck (back far enough that the tracks never nudge the row)
// The deck: logs side by side, all lying across the way to the work. Each row is four logs deep and grows toward the
// work, so the machine always lays the next log from the work side with every log already down beyond it (its
// tracks never touch the deck); a full row and the next one starts beside it, a log's length along.
const DECK_DEEP = 4, DECK_STEP = 0.55;
const DECK_ROWS = [0, 3.1, -3.1, 6.2, -6.2];
const WOOD = ['log', 'stick', 'branch'];
const WORK_R = 1.25;          // the brush paints orange this near a standing tree (or wood lying), grey further off
// the trees it fells (fell.js TREES): how tall (for picking a clear way to fall) and how thick
const TREES = { pine: { top: 3.1, trunk: 0.17 }, snowpine: { top: 3.0, trunk: 0.17 }, leafy: { top: 2.6, trunk: 0.19 }, bigtree: { top: 3.8, trunk: 0.36 }, palm: { top: 2.9, trunk: 0.14 } };
const KINDS = Object.keys(TREES);
// row 66: the grab arms close round a trunk until they touch it, not to their own fully shut shape (which hugs a trunk
// 0.21 m round). The arms' tube in the head's frame (pivot x 0.17, z 0.08, as the model builds them) and the trunk's
// middle there (0, gz); how far open (0..1) they stop for a trunk of radius R
const ARM_PTS = [[0.13, 0.12], [0.14, 0.3], [0.03, 0.44], [-0.12, 0.47]], ARM_R = 0.045, HUG_GAP = 0.01;
const PLATE_Z = 0.17;             // the butt plate's front face (head frame): a standing trunk's side rests against it
const SAW_THROAT = Math.PI / 3;   // the saw housing's open throat, either side of straight ahead (rad)
const DODGE = 0.6, DODGE_GAP = 0.08;   // driving: how far the upper may turn to keep the head off trunks, and the gap kept
const HUG = new Map();
function hugOpen(R, gz = 0.3) {
  const key = Math.round(R * 100) * 1000 + Math.round(gz * 100);
  if (HUG.has(key)) return HUG.get(key);
  let open = 0;
  for (; open < 1; open += 0.02) {
    const a = 0.95 * open, c = Math.cos(a), s = Math.sin(a);
    // (one arm, x mirrored: it opens outward, turning about its pivot away from the middle)
    if (ARM_PTS.every(([x, z]) => Math.hypot(0.17 + x * c + z * s, 0.08 - x * s + z * c - gz) >= R + ARM_R + HUG_GAP)) break;
  }
  HUG.set(key, open);
  return open;
}
// where in the yard the logs are taken (a free corner, clear of the parking rows); each trip lays its load on the next
const LOG_YARD = [[12, -12], [15, -9], [9, -15], [16, -15]];
// Hot logging (team-research.md): the log truck is teamed up with the feller as soon as trees are painted, waits this
// far back from the deck (on the way in, never under the trees), and comes in each time the deck holds a full load
const STAGE_BACK = 7.5;
const LOAD_LOGS = 5;          // one full truck load (the log truck's bunk, vehicles.js LT_SLOTS)
const SAWDUST = [0.93, 0.79, 0.52];
const GRAIN = 1;              // particles.js: a bit that falls and lands
const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

const SPEC = {
  kind: 'feller', label: 'Feller Buncher', action: 'fell', steer: 'track', speed: 1.2, turnRate: 1.3,
  radius: 1.8, halfSize: { x: 1.0, y: 2.5, z: 1.7 }, boxOffset: { x: 0, y: 0, z: 0.4 },
  discs: [[0.45, 0.95], [-0.45, 0.95]], foot: { l: 0.9, w: 0.64 },
  voice: { pitch: 1.0, gain: 0.46, kind: 'tracks' },
  prints: { pitch: 0.2, at: [[0.64, 0.75], [0.64, 0], [0.64, -0.75], [-0.64, 0.75], [-0.64, 0], [-0.64, -0.75]], w: 0.36, l: 0.06, a: 0.22 },
  press: [[0.64, 0, 0.9, 0.18, 0.06], [-0.64, 0, 0.9, 0.18, 0.06]],
  dust: [[0.64, -1.05], [-0.64, -1.05]],
  hits: [[0, 0.7, 0], [0.3, 1.4, 0.2], [0, 0.9, -0.8], [-0.14, 1.4, 1.3], [-0.14, 1.1, 2.3]],
};
// a crawler on its springs: heavy, wide tracks (see HEFT in vehicles.js)
K.HEFT.feller = { mass: 1.3, spread: 2.1, track: true, bounce: 0.32, lean: 0.04, freq: 2.3, damp: 0.45 };

const _v = new THREE.Vector3(), _g = new THREE.Vector3(), _q = new THREE.Quaternion(), UPV = new THREE.Vector3(0, 1, 0);
const _yd = new THREE.Vector3();
const _m = new THREE.Matrix4();
let SHOE = null;

export class Feller extends Machine {
  static SPEC = SPEC;
  constructor(o) {
    super(o, SPEC);
    this.pose = this.rest();
    this.sawV = 0; this.sawWant = 0;
    this.held = null;
    this.deck = null;
    this.haul = null;
    this.autoHaul = true; this.bunch = true;
    this.planned = new Map();
    this.stats = { felled: 0, stacked: 0, trips: 0, loads: 0 };
    this.onFelled = null; this.onStacked = null; this.onAreaDone = null; this.onTruck = null; this.onHauled = null;
    this.applyArm();
  }
  // the head tucked in front, upright, the arms a little open and the saw clear of the ground
  rest() { return { swing: 0, r: 1.35, y: 0.5, tilt: 0, rot: 0, open: 0.2 }; }

  // ================================================================= the model
  static buildTemplate() {
    const root = new THREE.Group();
    const m = K.mats();
    const b = new CB();
    const { TX, A, R } = FB;
    // the undercarriage: two track frames with rollers and front idlers, a centre body and the turntable ring
    for (const sx of [-1, 1]) {
      const x = sx * TX;
      b.add(rbox(0.24, 0.22, A * 2 + 0.05, 0.05), Y, x, R, 0);
      for (const z of [-0.5, -0.17, 0.17, 0.5]) b.add(pin(0.075, 0.3), DK, x, 0.13, z);
      b.add(pin(0.055, 0.28), DK, x, 2 * R - 0.08, 0);
      b.add(box(0.04, 0.1, A * 1.5), DK, x + sx * 0.14, 0.18, 0);
      b.add(pin(0.19, 0.22), DK, x, R, A);
      b.add(pin(0.13, 0.26), BK, x, R, A);
      b.add(pin(0.05, 0.29), ST, x, R, A);
      D.boltRing(b, x + sx * 0.13, R, A, sx > 0 ? 'x' : '-x', 0.1, 5, 0.8);
      D.boltLine(b, [x + sx * 0.125, R + 0.02, -0.55], [x + sx * 0.125, R + 0.02, 0.55], 5, sx > 0 ? 'x' : '-x', 0.8);
    }
    b.add(rbox(0.96, 0.26, 1.2, 0.05), DK, 0, 0.37, 0);
    b.add(cyl(0.5, 0.08, 22), BK, 0, 0.51, 0);
    b.build(root);
    // sprockets at the back turn with the tracks
    for (let k = 0; k < 2; k++) {
      const sx = k ? 1 : -1;
      const spr = new THREE.Group(); spr.name = 'fspr' + k;
      spr.position.set(sx * TX, R, -A);
      const sp = new CB();
      sp.add(pin(0.18, 0.22), DK);
      sp.add(pin(0.09, 0.26), ST);
      for (let j = 0; j < 8; j++) { const a = j / 8 * TAU; sp.add(box(0.2, 0.055, 0.055), DK, 0, Math.cos(a) * 0.19, Math.sin(a) * 0.19, -a); }
      D.boltRing(sp, sx * 0.12, 0, 0, sx > 0 ? 'x' : '-x', 0.06, 5, 0.7);
      sp.build(spr, { thickness: 0.012 });
      root.add(spr);
    }

    // the upper: deck, a big round-backed counterweight, engine hood, a guarded cab with its operator, the boom foot
    const up = new THREE.Group(); up.name = 'upper';
    up.position.set(0, FB.UY, 0);
    const u = new CB();
    u.add(rbox(1.44, 0.16, 1.8, 0.05), Y, 0, 0.08, -0.1);
    u.add(rbox(1.44, 0.5, 0.46, 0.16), Y, 0, 0.38, -0.86);                        // counterweight
    u.add(box(1.26, 0.06, 0.32), YD, 0, 0.64, -0.86);
    u.addT(box(1.16, 0.1, 0.02), m.hazard, 0, 0.34, -1.095);
    for (const sx of [-1, 1]) u.add(box(0.1, 0.07, 0.03), LR, sx * 0.54, 0.52, -1.095, 0, 0, 0, false);
    tailLamps(u, up, 0.54, 0.52, -1.11, 0.1, 0.07, 'in');                            // brake and reverse lights (lights.js)
    u.add(rbox(0.6, 0.44, 0.98, 0.06), Y, -0.37, 0.38, -0.24);                    // engine hood
    u.add(box(0.5, 0.03, 0.88), YD, -0.37, 0.605, -0.24);
    u.addT(box(0.02, 0.24, 0.56), m.grille, -0.675, 0.38, -0.27);
    const ex = stack(u, -0.52, 0.6, -0.52, 0.32, 0.045);
    precleaner(u, -0.24, 0.6, -0.48);
    const roofY = cab(u, { x: 0.33, y: 0.16, z: 0.22, w: 0.74, h: 0.96, d: 0.9, mirror: 1, lever: true });
    // forestry guarding: heavy bars over the front and side glass, a mesh roof cage, a stout rear post
    for (const gx of [0.12, 0.26, 0.4, 0.54]) u.add(box(0.025, 0.7, 0.025), DK, gx, 0.16 + 0.96 * 0.52, 0.22 + 0.47, 0, 0, 0, false);
    u.add(box(0.74, 0.03, 0.03), DK, 0.33, 0.16 + 0.96 * 0.86, 0.69, 0, 0, 0, false);
    for (const gz of [0.0, 0.22, 0.44]) u.add(box(0.025, 0.62, 0.025), DK, 0.72, 0.16 + 0.96 * 0.52, gz, 0, 0, 0, false);
    for (const gz of [-0.12, 0.08, 0.28, 0.48]) u.add(box(0.8, 0.03, 0.03), DK, 0.33, roofY + 0.05, gz);
    u.add(rbox(0.32, 0.36, 0.38, 0.05), Y, FB.P0[0], FB.P0[1] - 0.12, FB.P0[2] - 0.06);   // boom foot
    u.add(pin(0.065, 0.38), ST, FB.P0[0], FB.P0[1], FB.P0[2]);
    u.add(box(0.14, 0.12, 0.14), DK, FB.P0[0], 0.2, FB.P0[2] + 0.2);                      // boom ram lug
    const l0 = lamp(u, FB.P0[0] - 0.22, 0.6, FB.P0[2] + 0.06, 1, 0.8);
    rails(u, [[-0.66, 0.64, -0.66], [-0.68, 0.8, -0.52], [-0.68, 0.8, 0.12], [-0.66, 0.64, 0.22]], 0.016, DK);
    D.number(u, 7, 0.721, 0.44, -0.88, 'x', 0.55);
    D.number(u, 7, -0.721, 0.44, -0.88, '-x', 0.55);
    D.brand(u, 0.33, 0.12, 0.675, 'z', 0.4);
    D.louvres(u, -0.676, 0.4, -0.68, 0.3, 0.2, '-x', 4);
    D.stripe(u, 0.722, 0.2, -0.3, 0.9, 'x', 'z');
    D.stripe(u, -0.722, 0.2, -0.3, 0.9, '-x', 'z');
    D.fuelCap(u, -0.5, 0.62, -0.02);
    const l1 = lamp(u, 0.33, roofY - 0.02, 0.68, 1, 0.7);
    u.build(up);
    marker(up, 'beaconAt', 0.5, roofY + 0.05, 0.02);
    marker(up, 'exhaustAt', ...ex);
    lampMarker(up, 0, l0, 1, 0.8);
    lampMarker(up, 1, l1, 1, 0.7);

    // the boom and the stick
    const L1 = FB.L1, L2 = FB.L2;
    const boom = new THREE.Group(); boom.name = 'fboom';
    boom.position.set(...FB.P0);
    const bm = new CB();
    bm.add(profile([[-0.16, -0.11], [0.3, -0.09], [0.95, 0.1], [L1 - 0.1, -0.08], [L1 + 0.09, -0.05], [L1 + 0.09, 0.09], [L1 - 0.15, 0.13], [0.9, 0.38], [0.26, 0.2], [-0.16, 0.11]], 0.22), Y);
    bm.add(pin(0.055, 0.3), ST, 0, 0, L1);
    bm.add(box(0.1, 0.12, 0.12), DK, 0, 0.4, 0.82);                                // stick ram lug
    for (const hx of [-0.055, 0.055]) bm.add(tube([[hx, 0.12, 0.05], [hx, 0.33, 0.6], [hx, 0.36, 1.0], [hx, 0.15, L1 - 0.1]], 0.018), BK);
    D.stripe(bm, 0.111, 0.13, 0.62, 0.55, 'x', 'z');
    D.stripe(bm, -0.111, 0.13, 0.62, 0.55, '-x', 'z');
    bm.f(box(0.16, 0.012, 0.5), YD, 0, 0.36, 0.95);
    bm.build(boom);
    up.add(boom);
    const stick = new THREE.Group(); stick.name = 'fstick';
    stick.position.set(0, 0, L1);
    const sk = new CB();
    sk.add(profile([[-0.26, 0.05], [-0.15, 0.18], [0.45, 0.11], [L2 + 0.05, 0.06], [L2 + 0.05, -0.06], [0.45, -0.1], [-0.22, -0.08]], 0.17), Y);
    sk.add(pin(0.05, 0.27), ST, 0, 0, L2);
    sk.add(box(0.1, 0.1, 0.1), DK, 0, 0.16, -0.18);
    for (const hx of [-0.05, 0.05]) sk.add(tube([[hx, 0.13, -0.1], [hx, 0.12, 0.6], [hx, 0.03, L2 - 0.12]], 0.016), BK);
    D.boltLine(sk, [0.09, 0.0, 0.3], [0.09, 0.0, L2 - 0.3], 4, 'x', 0.8);
    sk.build(stick);
    boom.add(stick);

    // the felling head: hung on the stick's tip pin (kept upright each frame), a rotator, then the tilt joint
    const hang = new THREE.Group(); hang.name = 'fhang';
    hang.position.set(0, 0, L2);
    const hg = new CB();
    hg.add(pin(0.05, 0.32), ST, 0, 0, 0);
    hg.add(rbox(0.2, 0.2, 0.18, 0.04), DK, 0, -0.1, 0);
    hg.build(hang);
    stick.add(hang);
    const rot = new THREE.Group(); rot.name = 'frot';
    rot.position.set(0, -0.16, 0);
    const rt = new CB();
    rt.add(cyl(0.12, 0.08, 14), BK, 0, -0.02, 0);
    rt.add(cyl(0.09, 0.06, 12), DK, 0, -0.07, 0);
    rt.build(rot);
    hang.add(rot);
    const tilt = new THREE.Group(); tilt.name = 'ftilt';
    tilt.position.set(0, -(FB.PIV - 0.16), 0);
    const h = new CB();
    h.add(pin(0.045, 0.3), ST, 0, 0, 0);                                           // tilt pin
    h.add(rbox(0.46, 0.08, 0.34, 0.03), DK, 0, -0.06, 0.0);                        // top plate
    h.add(rbox(0.42, 0.88, 0.24, 0.05), Y, 0, -0.52, -0.04);                       // the frame
    h.add(box(0.3, 0.7, 0.03), YD, 0, -0.52, -0.17, 0, 0, 0, false);               // the back plate
    h.add(box(0.43, 0.07, 0.25), RD, 0, -0.2, -0.04);                              // a red band
    h.add(rbox(0.12, 0.6, 0.1, 0.03), DK, 0, -0.55, 0.12);                          // the butt plate the trunk rests on
    // the saw's housing, open at the front (row 66: the throat the trunk stands in as the blade cuts it; a whole disc
    // stood 0.16 m into the trunk), with its rim
    h.add(new THREE.CylinderGeometry(0.42, 0.42, 0.1, 22, 1, false, SAW_THROAT, TAU - 2 * SAW_THROAT), Y, 0, -FB.SAW + 0.08, 0.2);
    h.add(new THREE.CylinderGeometry(0.43, 0.43, 0.03, 22, 1, false, SAW_THROAT, TAU - 2 * SAW_THROAT), DK, 0, -FB.SAW + 0.02, 0.2, 0, 0, 0, false);
    for (const sx of [-1, 1]) {
      h.add(cyl(0.035, 0.36, 8), ST, sx * 0.12, -0.58, -0.1, 0, 0, 0, false);       // little arm rams
      D.warn(h, sx * 0.212, -0.75, -0.04, sx > 0 ? 'x' : '-x', 0.09);
      D.boltLine(h, [sx * 0.211, -0.3, 0.05], [sx * 0.211, -0.9, 0.05], 4, sx > 0 ? 'x' : '-x', 0.8);
    }
    D.hose(h, [[0.12, 0.0, -0.12], [0.2, -0.2, -0.2], [0.16, -0.45, -0.17]], 0.016);
    D.hose(h, [[-0.12, 0.0, -0.12], [-0.2, -0.2, -0.2], [-0.16, -0.45, -0.17]], 0.016);
    D.chevrons(h, 0.3, 0.08, 0, -FB.SAW + 0.08, -0.22, '-z');   // (on the housing's back: its front is the open throat)
    h.build(tilt);
    rot.add(tilt);
    // the saw blade (it spins under the housing) and its teeth
    const saw = new THREE.Group(); saw.name = 'fsaw';
    saw.position.set(0, -FB.SAW, 0.2);
    const sw = new CB();
    sw.add(cyl(0.38, 0.025, 24), ST, 0, 0, 0);
    sw.add(cyl(0.12, 0.04, 12), DK, 0, 0, 0);
    for (let j = 0; j < 16; j++) { const a = j / 16 * TAU; sw.add(box(0.05, 0.03, 0.04), BK, Math.sin(a) * 0.395, 0, Math.cos(a) * 0.395, 0, a, 0, false); }
    sw.build(saw, { thickness: 0.01 });
    tilt.add(saw);
    // the grab arms: an upper and a lower pair, each curving round in front of the frame to hug a trunk
    let n = 0;
    for (const ay of [-0.32, -0.74]) for (const sx of [-1, 1]) {
      const arm = new THREE.Group(); arm.name = 'farm' + n++;
      arm.position.set(sx * 0.17, ay, 0.08);
      const ab = new CB();
      ab.add(rbox(0.1, 0.12, 0.12, 0.03), DK, 0, 0, 0);
      ab.add(tube([[0, 0, 0], [sx * 0.13, 0, 0.12], [sx * 0.14, 0, 0.3], [sx * 0.03, 0, 0.44], [-sx * 0.12, 0, 0.47]], 0.042, 10), Y);
      ab.add(sphere(0.045, 8, 6), DK, -sx * 0.12, 0, 0.47);
      ab.build(arm, { thickness: 0.012 });
      tilt.add(arm);
    }
    root.add(up);
    return root;
  }

  // row 104: what its tool reaches and holds, for the router and job planner (machines/profile.js)
  workProfile() {
    return { standTree: STAND_TREE, standLog: STAND_LOG, standDeck: STAND_DECK, workRadius: WORK_R, truckLoad: LOAD_LOGS };
  }
  rig() {
    this.upper = this.part('upper'); this.fboom = this.part('fboom'); this.fstick = this.part('fstick');
    this.fhang = this.part('fhang'); this.frot = this.part('frot'); this.ftilt = this.part('ftilt'); this.fsaw = this.part('fsaw');
    this.arms = [0, 1, 2, 3].map((k) => this.part('farm' + k));
    this.spr = [this.part('fspr0'), this.part('fspr1')];
    this.boomRam = new Ram(this.upper, 0.058, 0.55, Y);
    this.stickRam = new Ram(this.fboom, 0.048, 0.5, Y);
    this.t1 = new THREE.Vector3(); this.t2 = new THREE.Vector3();
    if (!SHOE) {
      const shoe = new CB();
      shoe.add(box(0.36, 0.05, 0.14), BK);
      shoe.add(box(0.36, 0.035, 0.03), BK, 0, -0.04, 0.025);
      shoe.add(box(0.04, 0.04, 0.08), DK, 0.09, 0.04, 0);
      shoe.add(box(0.04, 0.04, 0.08), DK, -0.09, 0.04, 0);
      SHOE = new THREE.Group();
      shoe.build(SHOE, { thickness: 0.01, shadows: false });
    }
    const { A, R } = FB;
    this.perim = 4 * A + 2 * Math.PI * R;
    this.shoeN = Math.round(this.perim / 0.15);
    this.shoeMeshes = [];
    for (const c of SHOE.children) {
      const im = new THREE.InstancedMesh(c.geometry, c.material, this.shoeN * 2);
      im.castShadow = !(c.material.side === THREE.BackSide);
      im.frustumCulled = false;
      this.model.add(im);
      this.shoeMeshes.push(im);
    }
    this.dummy = new THREE.Object3D();
    this.trackOffset = [0, 0];
    this.sag = [new Float32Array(SAG_N), new Float32Array(SAG_N)];
    this.layoutShoes();
  }
  feelTracks(k) { if (trackSag(this, this.sag, FB.TX, FB.A, k)) this.layoutShoes(); }
  // the shoes run round each track (instanced: two draws for both tracks)
  layoutShoes() {
    const d = this.dummy, P = this.perim, { A, R, TX } = FB;
    for (let t = 0; t < 2; t++) {
      const x = t ? TX : -TX, off = this.trackOffset[t];
      for (let i = 0; i < this.shoeN; i++) {
        let s = ((i / this.shoeN) * P - off) % P;
        if (s < 0) s += P;
        let y, z, ang;
        if (s < 2 * A) { z = A - s; y = 0.025 + sagAt(this.sag[t], z, A); ang = 0; }
        else if (s < 2 * A + Math.PI * R) { const a = (s - 2 * A) / R; z = -A - Math.sin(a) * R; y = R - Math.cos(a) * R + 0.025 * Math.cos(a); ang = -a; }
        else if (s < 4 * A + Math.PI * R) { z = -A + (s - 2 * A - Math.PI * R); y = 2 * R - 0.025; ang = -Math.PI; }
        else { const a = (s - 4 * A - Math.PI * R) / R; z = A + Math.sin(a) * R; y = R + Math.cos(a) * R - 0.025 * Math.cos(a); ang = -Math.PI - a; }
        d.position.set(x, y, z); d.rotation.set(ang, 0, 0); d.updateMatrix();
        for (const im of this.shoeMeshes) im.setMatrixAt(t * this.shoeN + i, d.matrix);
      }
    }
    for (const im of this.shoeMeshes) im.instanceMatrix.needsUpdate = true;
    this.spr[0].rotation.x = this.trackOffset[0] / FB.R;
    this.spr[1].rotation.x = this.trackOffset[1] / FB.R;
  }
  trackMove(moved, dh) {
    this.trackOffset[0] += moved + dh * FB.TX;
    this.trackOffset[1] += moved - dh * FB.TX;
    this.layoutShoes();
  }

  // pose: swing (the upper's turn), r, y (the stick's tip pin from the boom's foot pin: out and up, in the swing plane),
  // tilt (0 the head upright for a standing trunk, pi/2 lying flat for a log), rot (the rotator's turn), open (the arms)
  applyArm() {
    const p = this.pose;
    if (!p || !this.upper) return;
    this.upper.rotation.y = p.swing;
    let [a1, s] = solve2(p.r, p.y + (this.headUp || 0), FB.L1, FB.L2);
    // row 67: the head (its saw and arms) never deeper in the ground than a cut: on a slope its uphill edge would go
    // into the bank, so it rides that much higher (a taller stump), easing back down as the ground allows
    if (this.sand && this.root.parent) {
      this.fboom.rotation.x = -a1; this.fstick.rotation.x = -(s - a1); this.fhang.rotation.x = s;
      this.root.updateMatrixWorld(true);
      const pts = this._headPts || (this._headPts = boxPoints(this.fhang, new Set(), 1));
      const lift = groundLift(this.sand, this.fhang, pts, 0.3);
      const up = this.headUp || 0, want = lift > 0 ? up + lift : up > 0 && !groundLift(this.sand, this.fhang, pts, 0.26) ? Math.max(0, up - 0.02) : up;
      if (want !== up) { this.headUp = Math.min(1, want); [a1, s] = solve2(p.r, p.y + this.headUp, FB.L1, FB.L2); }
    }
    this.fboom.rotation.x = -a1;
    this.fstick.rotation.x = -(s - a1);
    this.fhang.rotation.x = s;   // the head hangs upright whatever the arm does
    this.frot.rotation.y = p.rot;
    this.ftilt.rotation.x = p.tilt;
    for (let k = 0; k < 4; k++) this.arms[k].rotation.y = (k % 2 ? 1 : -1) * 0.95 * p.open;
    const A = this.t1, B = this.t2;
    A.set(FB.P0[0], 0.2, FB.P0[2] + 0.2);
    B.set(0, -0.11, 0.7).applyAxisAngle(AX_X, -a1).add(_v.set(...FB.P0));
    this.boomRam.set(A, B);
    A.set(0, 0.4, 0.82);
    B.set(0, 0.16, -0.18).applyAxisAngle(AX_X, -(s - a1)); B.z += FB.L1;
    this.stickRam.set(A, B);
  }
  animate(dt) {
    // the saw spins up quickly and runs down slowly
    this.sawV += (this.sawWant - this.sawV) * Math.min(1, dt * (this.sawWant > this.sawV ? 6 : 1.2));
    if (this.sawV > 0.01) this.fsaw.rotation.y += this.sawV * 34 * dt;
    this.dodgeTrunks(dt);
    this.applyArm();
  }
  // row 66: driving between standing trees, the head (out front at rest, 2.1 to 2.5 m from the middle) brushed the
  // trunks beside the path. While a drive step runs, the upper turns a little (at most DODGE either
  // way) to the nearest swing that keeps every point of the head (and a log in its grip) clear of the trunks near it
  dodgeTrunks(dt) {
    const s = this.steps && this.steps[0], p = this.pose;
    if (!s || s.k !== 'drive' || !p || !this.upper || !this.fhang || !this.root.parent) return;
    const T = this.treesAround(this.root.position.x, this.root.position.z, 4);
    let want = 0;
    if (T.length) {
      this.root.updateMatrixWorld(true);
      const key = Math.round(p.tilt * 4), C = this._dodgePts || (this._dodgePts = new Map());
      if (!C.has(key)) C.set(key, boxPoints(this.fhang, new Set(), 1));
      const H = C.get(key), U = this.upper, par = U.parent, pts = [];
      // the head's points in the upper's frame (they turn with it) and the trunks in the upper's parent's frame
      _m.copy(U.matrixWorld).invert().multiply(this.fhang.matrixWorld);
      for (let i = 0; i < H.length; i += 3) { _v.set(H[i], H[i + 1], H[i + 2]).applyMatrix4(_m); pts.push(_v.x, _v.z); }
      // a log held in the grip turns with the head: the corners and side middles of its box too
      const h = this.held, o = h && h.t && h.t.obj;
      if (o) {
        const L = h.pts || (h.pts = boxPoints(o, new Set(), 0));
        o.updateMatrixWorld(true);
        _m.copy(U.matrixWorld).invert().multiply(o.matrixWorld);
        for (let i = 0; i < L.length; i += 3) { _v.set(L[i], L[i + 1], L[i + 2]).applyMatrix4(_m); pts.push(_v.x, _v.z); }
      }
      const tr = [];
      for (const t of T) {
        const R = TREES[t.kind] ? TREES[t.kind].trunk * (t.s || 1) : 0.2;
        _v.set(t.x, 0, t.z); par.worldToLocal(_v);
        tr.push(_v.x - U.position.x, _v.z - U.position.z, (R + DODGE_GAP) ** 2);
      }
      const clear = (a) => {
        const c = Math.cos(a), sn = Math.sin(a);
        for (let i = 0; i < pts.length; i += 2) {
          const x = pts[i] * c + pts[i + 1] * sn, z = -pts[i] * sn + pts[i + 1] * c;
          for (let j = 0; j < tr.length; j += 3) if ((x - tr[j]) ** 2 + (z - tr[j + 1]) ** 2 < tr[j + 2]) return false;
        }
        return true;
      };
      if (!clear(0)) {
        // the clear swing nearest where the upper is now (turning in place the trunks sweep round: it keeps to the side
        // it took rather than flick from one side to the other), a little in favour of straight ahead
        const now = wrapAngle(p.swing);
        let best = Infinity; want = now;   // nowhere clear: hold still rather than sweep through
        for (let a = -DODGE; a <= DODGE + 1e-6; a += 0.05) {
          const cost = Math.abs(a - now) + 0.3 * Math.abs(a);
          if (cost < best && clear(a)) { best = cost; want = a; }
        }
      }
    }
    const d = wrapAngle(want - p.swing);
    p.swing += clamp(d, -dt * 2.4, dt * 2.4);
  }
  update(dt, time) {
    const r = super.update(dt, time);
    if (this.held && r) this.placeHeld();
    return r;
  }

  // ================================================================= reach
  // the arm pose that puts the stick's tip pin on a world point, or null when it cannot from here
  aimAt(x, y, z) {
    this.model.updateWorldMatrix(true, false);
    const q = this.model.worldToLocal(_v.set(x, y, z)), lx = q.x, lz = q.z, rho = Math.hypot(lx, lz), px = FB.P0[0];
    if (rho < Math.abs(px) + 0.5) return null;
    const swing = Math.atan2(lx, lz) - Math.asin(px / rho);
    const r = Math.sqrt(rho * rho - px * px) - FB.P0[2];
    const py = q.y - (FB.UY + FB.P0[1]);
    if (r < 0.7 || r > FB.L1 + FB.L2 - 0.12 || Math.abs(wrapAngle(swing)) > 1.9 || Math.hypot(r, py) > FB.L1 + FB.L2 - 0.06) return null;
    return { swing, r, y: py };
  }
  // the pose that puts the middle of the grip on a world point with the head tilted `tilt`; logYaw: the yaw a held log
  // should lie at (the rotator turns the head to it), or null to keep the head square to the arm
  gripPose(x, y, z, tilt, logYaw = null, gz = FB.GZ) {
    const ty = -FB.GY * Math.cos(tilt) - gz * Math.sin(tilt), tz = -FB.GY * Math.sin(tilt) + gz * Math.cos(tilt);
    let sw = this.aimAt(x, y + FB.PIV + FB.GY, z), rot = 0, a = null;
    sw = sw ? sw.swing : wrapAngle(Math.atan2(x - this.root.position.x, z - this.root.position.z) - this.heading);
    for (let it = 0; it < 4; it++) {
      const H = this.heading + sw;
      if (logYaw !== null) {
        // a log lies along the head's own up axis once the head is flat: turn the rotator to match (either end will do)
        rot = wrapAngle(logYaw + HALF - H);
        if (rot > HALF) rot -= Math.PI; else if (rot < -HALF) rot += Math.PI;
      }
      const ox = tz * Math.sin(rot), oz = tz * Math.cos(rot), oy = ty - FB.PIV;
      const dx = Math.sin(H) * oz + Math.cos(H) * ox, dz = Math.cos(H) * oz - Math.sin(H) * ox;
      a = this.aimAt(x - dx, y - oy, z - dz);
      if (!a) return null;
      sw = a.swing;
    }
    return { swing: a.swing, r: a.r, y: a.y, tilt, rot };
  }
  gripWorld(out = _g) {
    this.ftilt.updateWorldMatrix(true, false);
    return this.ftilt.localToWorld(out.set(0, -FB.GY, FB.GZ));
  }
  // the yaw of whatever the flat head holds (along the head's own up axis)
  heldYaw() {
    this.ftilt.updateWorldMatrix(true, false);
    _yd.set(0, 1, 0).transformDirection(this.ftilt.matrixWorld);
    return Math.atan2(-_yd.z, _yd.x);
  }
  carryPose() { return { swing: 0, r: 1.45, y: 0.62, tilt: HALF, rot: HALF }; }

  // ================================================================= the world round it
  dest() { const P = propsOf(this); return P && P.fell ? P.fell : null; }
  flora() { const d = this.dest(); return d ? d.flora : null; }
  alive(T) { const F = this.flora(); return !!F && F.kinds[T.kind] && F.kinds[T.kind].items.alive[T.i] === 1; }
  // standing trees (the kinds that fall into logs) within r of (x, z)
  treesAround(x, z, r) {
    const F = this.flora(), out = [];
    if (!F) return out;
    const cx0 = Math.max(0, Math.floor((x - r - MAP_X0) / CHUNK)), cx1 = Math.min(NCX - 1, Math.floor((x + r - MAP_X0) / CHUNK));
    const cz0 = Math.max(0, Math.floor((z - r - MAP_Z0) / CHUNK)), cz1 = Math.min(NCZ - 1, Math.floor((z + r - MAP_Z0) / CHUNK));
    for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) {
      const ch = cz * NCX + cx;
      for (const kind of KINDS) {
        const k = F.kinds[kind];
        if (!k || !k.start) continue;
        const it = k.items;
        for (let i = k.start[ch]; i < k.start[ch + 1]; i++) {
          if (!it.alive[i]) continue;
          const dx = it.x[i] - x, dz = it.z[i] - z;
          if (dx * dx + dz * dz < r * r) out.push({ kind, i, x: it.x[i], z: it.z[i], s: it.s[i] });
        }
      }
    }
    return out;
  }
  treesIn(shape) {
    const reg = shape instanceof Region ? shape : Region.from(shape, this.sand.size);
    if (!reg || !reg.count) return [];
    const I = reg.info(), rad = Math.max(I.amax - I.amin, I.bmax - I.bmin) / 2 + 2;
    return this.treesAround(I.cx, I.cz, rad).filter((t) => inArea(reg, t.x, t.z, 0.3));
  }
  // wood lying out within r of (x, z), nearest first
  woodNear(x, z, r) {
    const P = propsOf(this);
    if (!P) return [];
    return P.toys.filter((t) => t.st === 'out' && WOOD.includes(t.k) && Math.hypot(t.x - x, t.z - z) < r + t.spec.r * 0.3)
      .sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z));
  }
  water(x, z) { const s = this.sand; return s.inside(x, z) ? s.sample(s.w, x, z) : 0; }
  slope(x, z) { const g = (a, b) => this.ground(a, b); return Math.hypot(g(x + 0.8, z) - g(x - 0.8, z), g(x, z + 0.8) - g(x, z - 0.8)) / 1.6; }
  // how bad a spot is for the machine's body to stand on (or for the deck): off the window, water, steep, trees, machines
  spotCost(x, z, { trees = null, body = 1.3, self = true } = {}) {
    let c = 0;
    const [cx, cz] = this.clampXZ(x, z, 1.2);
    if (Math.hypot(cx - x, cz - z) > 0.1 || !this.sand.inside(x, z, 1.5)) c += 50;
    if (this.water(x, z) > 0.05) c += 14;
    c += this.slope(x, z) * 12;
    const T = trees || this.treesAround(x, z, body + 1.2);
    for (const t of T) {
      const d = Math.hypot(t.x - x, t.z - z) - (TREES[t.kind] ? TREES[t.kind].trunk * t.s * 1.25 : 0.2);
      if (d < body) c += 15; else if (d < body + 0.7) c += 2;
    }
    for (const o of this.fleet) {
      if ((self && o === this) || !o.root || o.kind === 'crane') continue;
      const d = Math.hypot(o.root.position.x - x, o.root.position.z - z);
      const r = (o.radius ?? 1.9) + body;
      if (d < r) c += 12 * (1 - d / r * 0.5);
    }
    return c;
  }
  // where to stand to work on (x, z) from `reach` away: the best of a ring of spots (prefer: a point it would rather
  // come from, such as the deck; axisYaw: a log lying there, stood square to so its ends are not under the tracks)
  standFor(x, z, reach, prefer = null, axisYaw = null) {
    const p = this.root.position;
    const T = this.treesAround(x, z, reach + 2.6);
    let best = null, bc = Infinity;
    for (let k = 0; k < 16; k++) {
      const a = k / 16 * TAU;
      const sx = x - Math.sin(a) * reach, sz = z - Math.cos(a) * reach;
      // the body, and the front of the tracks a little ahead of it
      let c = this.spotCost(sx, sz, { trees: T });
      c += this.spotCost(sx + Math.sin(a) * 0.7, sz + Math.cos(a) * 0.7, { trees: T, body: 0.9 }) * 0.5;
      for (const t of this.woodNear(sx, sz, 1.3)) if (!this.held || t !== this.held.t) c += 3;
      c += Math.hypot(sx - p.x, sz - p.z) * 0.12;
      if (prefer) c += Math.hypot(sx - prefer.x, sz - prefer.z) * 0.15;
      if (axisYaw !== null) c += Math.abs(Math.sin(a) * Math.cos(axisYaw) - Math.cos(a) * Math.sin(axisYaw)) * 9;
      if (c < bc) { bc = c; best = { x: sx, z: sz, face: a, cost: c }; }
    }
    return best;
  }

  // ================================================================= the deck
  // just outside the work, on the side the trucks come from: dry, flat, open ground
  chooseDeck(cx, cz, rad) {
    const toward = this.fleet.travel ? { x: 0, z: 0 } : this.home;   // the yard (the preserve), else where it lives
    let ux = toward.x - cx, uz = toward.z - cz, d = Math.hypot(ux, uz);
    if (d < 0.5) { const p = this.root.position; ux = p.x - cx; uz = p.z - cz; d = Math.hypot(ux, uz) || 1; }
    ux /= d; uz /= d;
    const avoid = areasOf(this.fleet).filter((a) => a !== this.area);
    let best = null, bc = Infinity;
    for (const da of [0, 0.35, -0.35, 0.7, -0.7, 1.05, -1.05, 1.4, -1.4, 2.0, -2.0, Math.PI]) {
      const c = Math.cos(da), s = Math.sin(da), vx = ux * c - uz * s, vz = ux * s + uz * c;
      for (const R of [rad + 4.2, rad + 5.4, rad + 6.8]) {
        const x = cx + vx * R, z = cz + vz * R;
        let cost = Math.abs(da) * 2.2 + R * 0.25;
        // where the logs lie (the first row and both neighbours), and where the machine stands to lay them
        for (const o of [0, 3.1, -3.1]) cost += this.spotCost(x - vz * o - vx * 0.8, z + vx * o - vz * 0.8, { body: 1.1 });
        cost += this.spotCost(x - vx * 3.7, z - vz * 3.7, { body: 1.3 }) * 0.7;
        for (const a of avoid) if (a.contains(x, z, 1.5)) cost += 25;
        if (cost < bc) { bc = cost; best = { x, z, vx, vz }; }
      }
    }
    if (!best) return null;
    // a points from the deck at the work, u along a row; a log lying along u has yaw atan2(-uz, ux) (fell.js: a
    // log's length runs along its own x)
    const ax = -best.vx, az = -best.vz, ux2 = -az, uz2 = ax;
    return { x: best.x, z: best.z, ax, az, ux: ux2, uz: uz2, yaw: Math.atan2(-uz2, ux2), logs: [] };
  }
  // one deck for one painted patch (however far across it the trees stand); a tap far from the last deck makes a new one
  ensureDeck(x, z, rad = 1.5) {
    const d = this.deck, A = this.area && !this.area.finished ? this.area : null;
    if (d && this.sand.inside(d.x, d.z, 2) && ((A && d.area === A) || Math.hypot(d.x - x, d.z - z) < rad + 10)) return d;
    this.deck = this.chooseDeck(x, z, rad);
    if (this.deck) this.deck.area = A;
    return this.deck;
  }
  slotPos(i) {
    const d = this.deck, row = DECK_ROWS[Math.floor(i / DECK_DEEP) % DECK_ROWS.length], j = i % DECK_DEEP;
    return { x: d.x + d.ux * row + d.ax * j * DECK_STEP, z: d.z + d.uz * row + d.az * j * DECK_STEP };
  }
  // the first slot with nothing lying on it
  freeSlot() {
    const P = propsOf(this), toys = P ? P.toys : [];
    for (let i = 0; i < DECK_DEEP * DECK_ROWS.length; i++) {
      const s = this.slotPos(i);
      let used = false;
      for (const t of toys) if ((t.st === 'out' || t.st === 'held') && WOOD.includes(t.k) && Math.hypot(t.x - s.x, t.z - s.z) < 0.3) { used = true; break; }
      if (!used) return s;
    }
    return null;
  }
  deckLogs() {
    const d = this.deck;
    if (!d) return [];
    return d.logs.filter((t) => t.st === 'out' && !t.decked && Math.hypot(t.x - d.x, t.z - d.z) < 8.5);   // not the delivered ones
  }

  // ================================================================= orders
  // the job ring: Cut (the natural job: fell, then stack) and Stack (gather the logs lying here)
  ringTap(job, w) { return job === 'stack' ? this.command(w, 'stack') : this.command(w); }
  ringArea(job, reg) { return job === 'stack' ? this.stackArea(reg) : this.fellArea(reg); }
  // which painted spot next (vehicles.js nextOrder adds this to the distance): a tree inside a digging excavator's
  // reach (the foreman's swing zones: it may be standing where the feller would) or over water from here waits till
  // the easy ones are done, by when the digger has often moved on
  orderCost(o) {
    let c = 0;
    const F = this.fleet.foreman;
    if (F && F.zones) for (const Z of F.zones) if (Z.owner !== this && Math.hypot(o.x - Z.x, o.z - Z.z) < Z.r + STAND_TREE) c += 14;
    const p = this.root.position;
    for (let k = 1; k < 6; k++) { const f = k / 6; if (this.water(p.x + (o.x - p.x) * f, p.z + (o.z - p.z) * f) > 0.05) { c += 8; break; } }
    return c;
  }
  fellArea(shape) { return this.areaAs('fell', shape); }
  // only a patch with something in it to cut (or, for Stack, to gather) is taken; anything else is no job
  workArea(shape) {
    const reg = shape instanceof Region ? shape : Region.from(shape, this.sand.size);
    if (!reg || !reg.count || !this.hasWorkIn(reg)) return false;
    const ok = super.workArea(reg);
    if (ok && (this.areaMode || 'fell') === 'fell') this.teamUp();   // a log truck joins the team at once
    return ok;
  }
  hasWorkIn(reg) {
    if ((this.areaMode || 'fell') === 'fell' && this.treesIn(reg).length) return true;
    const P = propsOf(this);
    if (!P) return false;
    const on = this.deck ? this.deck.logs : null;
    for (const t of P.toys) if (t.st === 'out' && WOOD.includes(t.k) && !(on && on.includes(t)) && inArea(reg, t.x, t.z, 0.3)) return true;
    return false;
  }
  // can the brush hand it this spot: a standing tree within reach of it, or wood lying there (cheap: one look at the
  // flora's chunk lists, no arrays made; it runs for every cell the brush paints and under the mouse)
  canWorkAt(x, z, job = 'fell') {
    const F = job === 'stack' ? null : this.flora(), r = WORK_R;   // (Stack: only wood lying counts)
    if (F) {
      const cx0 = Math.max(0, Math.floor((x - r - MAP_X0) / CHUNK)), cx1 = Math.min(NCX - 1, Math.floor((x + r - MAP_X0) / CHUNK));
      const cz0 = Math.max(0, Math.floor((z - r - MAP_Z0) / CHUNK)), cz1 = Math.min(NCZ - 1, Math.floor((z + r - MAP_Z0) / CHUNK));
      for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) {
        const ch = cz * NCX + cx;
        for (const kind of KINDS) {
          const k = F.kinds[kind];
          if (!k || !k.start) continue;
          const it = k.items;
          for (let i = k.start[ch]; i < k.start[ch + 1]; i++) {
            if (!it.alive[i]) continue;
            const dx = it.x[i] - x, dz = it.z[i] - z;
            if (dx * dx + dz * dz < r * r) return true;
          }
        }
      }
    }
    const P = propsOf(this);
    const on = this.deck ? this.deck.logs : null;   // (what lies on its own deck is done already)
    if (P) for (const t of P.toys) if (t.st === 'out' && WOOD.includes(t.k) && Math.abs(t.x - x) < r && Math.abs(t.z - z) < r && Math.hypot(t.x - x, t.z - z) < r && !(on && on.includes(t))) return true;
    return false;
  }
  stackArea(shape) { return this.areaAs('stack', shape); }
  areaAs(mode, shape) { this.areaMode = mode; try { return this.workArea(shape); } finally { this.areaMode = null; } }
  fellTree(target) {
    if (!target) return false;
    let x = target.x, z = target.z;
    if (target.kind && target.i !== undefined) {
      const F = this.flora(), k = F && F.kinds[target.kind];
      if (!k) return false;
      x = k.items.x[target.i]; z = k.items.z[target.i];
    }
    return this.command(_v.set(x, 0, z), 'fell');
  }
  stackLog(t) { return !!t && this.command(_v.set(t.x, 0, t.z), 'stack'); }
  // a tap on a tree (or a log) with the feller picked (row 40, input.js workTap): what is near the tap, for the input to
  // match against where the finger touched the screen, from foot to top
  tapTargets(x, z, R, job = 'fell') {
    const out = [];
    if (job !== 'stack') for (const T of this.treesAround(x, z, R)) {
      const D = TREES[T.kind] || TREES.pine;
      out.push({ x: T.x, y: this.ground(T.x, T.z), z: T.z, h: D.top * T.s, r: Math.max(0.5, D.top * T.s * 0.22), tree: T });
    }
    const on = this.deck ? this.deck.logs : null;
    for (const t of this.woodNear(x, z, R)) if (!(on && on.includes(t))) out.push({ x: t.x, y: t.y, z: t.z, h: t.spec.h + 0.15, r: t.spec.r, log: t });
    return out;
  }
  workOn(t) {
    if (!t) return false;
    if (t.tree) return this.alive(t.tree) && this.fellTree(t.tree);
    return !!t.log && t.log.st === 'out' && this.stackLog(t.log);
  }

  // a tap: what it is about is found when the order starts (a tree at the spot, else wood lying there)
  command(w, mode = 'fell') {
    const before = new Set(this.orders);
    if (this.target) before.add(this.target);
    const ok = super.command(w);
    if (!ok) return ok;
    const o = this.orders.find((q) => !before.has(q)) || (this.target && !before.has(this.target) ? this.target : null);
    if (o) o.mode = mode;
    return ok;
  }
  // a painted patch: one order for each standing tree in it (and each bit of wood lying there), the deck beside it
  planArea(reg) {
    const mode = this.areaMode || 'fell', I = reg.info();
    const rad = Math.max(I.amax - I.amin, I.bmax - I.bmin) / 2;
    if (!this.ensureDeck(I.cx, I.cz, rad)) return [];
    const out = [];
    const key = (x, z) => { const [cx, cz] = this.clampXZ(x, z, 0.5); return cx.toFixed(3) + ',' + cz.toFixed(3); };
    if (mode === 'fell') {
      const trees = this.treesAround(I.cx, I.cz, rad + 2).filter((t) => inArea(reg, t.x, t.z, 0.3)).slice(0, 24);
      for (const t of trees) { out.push({ x: t.x, z: t.z }); this.planned.set(key(t.x, t.z), { tree: t }); }
    }
    const P = propsOf(this);
    if (P && this.bunch) {
      const on = new Set(this.deckLogs());
      for (const t of P.toys) {
        if (out.length >= 30) break;
        if (t.st !== 'out' || !WOOD.includes(t.k) || on.has(t) || !inArea(reg, t.x, t.z, 0.3)) continue;
        out.push({ x: t.x, z: t.z }); this.planned.set(key(t.x, t.z), { log: t });
      }
    }
    // nothing to cut or gather here: no orders (the paint fades), so a crew that hands it a patch with no trees in it
    // (foreman.js) never has it rolling into the middle of the dig for nothing
    return out;
  }
  plan(o) { return [{ k: 'call', fn() { this.steps.unshift(...this.planNow(o)); } }]; }
  planNow(o) {
    let job = null;
    if (o.area) {
      const k = o.x.toFixed(3) + ',' + o.z.toFixed(3);
      job = this.planned.get(k) || null;
      this.planned.delete(k);
    }
    if (!job) {
      if ((o.mode || 'fell') === 'fell') {
        const T = this.treesAround(o.x, o.z, 1.6).sort((a, b) => Math.hypot(a.x - o.x, a.z - o.z) - Math.hypot(b.x - o.x, b.z - o.z))[0];
        if (T) job = { tree: T };
      }
      if (!job) {
        const w = this.woodNear(o.x, o.z, 1.4).filter((t) => !this.deck || !this.deck.logs.includes(t))[0];
        job = w ? { log: w } : null;
      }
    }
    if (job && job.tree) {
      if (!this.alive(job.tree)) return [];
      this.ensureDeck(job.tree.x, job.tree.z, 1.5);
      return this.fellSteps(job.tree);
    }
    if (job && job.log) {
      if (job.log.st !== 'out') return [];
      this.ensureDeck(job.log.x, job.log.z, 1.5);
      return this.carrySteps(job.log);
    }
    if (o.area) return [];
    // nothing to cut or carry there: just drive over (the head stays tucked in)
    return [K.poseStep(0.6, () => this.rest()), ...this.approachFront(o, 0.2)];
  }
  // area orders nearest to where it stands first (the fleet's usual), so it works in from the edge it reached
  onJobDone(move) {
    if (move || this.orders.length) return;   // (a move, a tap on the ground, is not a job: nothing to haul for it)
    if (this.onAreaDone) this.onAreaDone();
    if (this.autoHaul && this.deckLogs().length) this.callTruck();
    else if (this.haul && this.haul.state === 'wait' && this.haulAlive()) this.endHaul(true);   // nothing left to fetch
  }
  readyTick(dt) {
    // a truck was wanted but none was free: ask again now and then
    if (this.haulWanted && (this.askT = (this.askT || 0) - dt) <= 0) { this.askT = 3; this.callTruck(); }
  }

  // ================================================================= felling
  // drive to a good spot beside the tree, hug it, saw, let go, and see it fall the chosen way
  fellSteps(T) {
    const self = this;
    const gripY = () => this.ground(T.x, T.z) + GRIP_H;
    return [
      K.poseStep(0.6, () => this.rest()),
      this.goStand(T.x, T.z, STAND_TREE, () => this.gripPose(T.x, gripY(), T.z, 0), () => (this.alive(T) ? this.cutSteps(T, gripY) : [])),
    ];
  }
  // stand where the arm reaches (x, z) (`reachable` tells), then `then()`: the steps there. A second go from a fresh
  // spot if the first did not work out; past that it gives this one up.
  goStand(x, z, reach, reachable, then, tries = 0, axisYaw = null, far = 0) {
    return { k: 'call', fn() {
      if (reachable()) { this.steps.unshift(...then.call(this)); return; }
      // still a long way off (sent from across the map, or held up in the yard): drive over first, then pick the
      // spot; a slow trip is not one of its two tries at the spot
      const p = this.root.position, d = Math.hypot(x - p.x, z - p.z);
      if (d > reach + 6 && far < 4) {
        const k = (d - reach - 3) / d;
        this.steps.unshift(
          { k: 'drive', x: p.x + (x - p.x) * k, z: p.z + (z - p.z) * k, tol: 1.5 },
          this.goStand(x, z, reach, reachable, then, tries, axisYaw, far + 1));
        return;
      }
      if (tries >= 2) return;
      const s = this.standFor(x, z, reach + (tries ? -0.25 : 0), this.deck, axisYaw);
      if (!s) return;
      this.steps.unshift(
        { k: 'drive', x: s.x, z: s.z, face: s.face, tol: 0.22, must: true },
        this.goStand(x, z, reach, reachable, then, tries + 1, axisYaw, far));
    } };
  }
  cutSteps(T, gripY) {
    // row 66: the trunk sits in the throat with its side against the butt plate (a thick one further out than GZ, where
    // the head's frame went 0.17 m into it); the head comes in level at the cut's height from half a metre back, so the
    // saw meets the trunk only where it cuts (it came down the trunk from 0.4 m up before), and the arms close until
    // they touch the trunk
    const R = TREES[T.kind] ? TREES[T.kind].trunk * (T.s || 1) : 0.2, gz = Math.max(FB.GZ, PLATE_Z + R + HUG_GAP);
    const at = (back) => () => {
      const p = this.root.position, d = Math.hypot(T.x - p.x, T.z - p.z) || 1;
      return this.gripPose(T.x - (T.x - p.x) / d * back, gripY(), T.z - (T.z - p.z) / d * back, 0, null, gz) || {};
    };
    const hug = hugOpen(R, gz);
    return [
      K.poseStep(1.3, () => ({ ...at(R + 0.45)(), open: 1 })),
      K.poseStep(0.7, at(0)),
      K.poseStep(0.45, () => ({ open: hug }), (k, dt, s) => { if (!s.clunk) { s.clunk = true; this.clunk(0.5); } }),
      this.sawRun(T),
      { k: 'call', fn() { this.fall(T); } },
    ];
  }
  // the saw hums for a moment against the trunk: a soft buzz and a sprinkle of sawdust round the cut
  sawRun(T) {
    return { k: 'anim', dur: 1.9, fn(k, dt, s) {
      this.sawWant = k < 0.92 ? 1 : 0;
      this.work = 0.9;
      this.shake = Math.max(this.shake, 0.05);
      if ((s.dust = (s.dust || 0) - dt) <= 0 && k > 0.12) {
        s.dust = 0.07;
        const g = this.ground(T.x, T.z), y = g + GRIP_H - FB.GY - (FB.SAW - FB.GY) + 0.08;
        const a = Math.random() * TAU, r = 0.25 + Math.random() * 0.15;
        this.particles.spawn(GRAIN, T.x + Math.sin(a) * r, y, T.z + Math.cos(a) * r, Math.sin(a) * 0.5, 0.4 + Math.random() * 0.4, Math.cos(a) * 0.5, 0.035 + Math.random() * 0.025, 1.2, SAWDUST, 0, 1, 0.05);
      }
      if ((s.buzz = (s.buzz || 0) - dt) <= 0 && k < 0.9) { s.buzz = 0.45; this.sawSound(k < 0.15 ? 0.6 : 1); }
      return 0.75;
    } };
  }
  // the cut is through: the arms open, the head lifts clear, and the tree goes over slowly the chosen way
  fall(T) {
    const Dn = this.dest();
    this.sawWant = 0;
    if (!Dn || !this.alive(T)) { this.steps.unshift(K.poseStep(0.5, () => ({ open: 1 })), K.poseStep(0.9, () => this.rest())); return; }
    const [dx, dz] = this.fallWay(T);
    const seen = new Set(Dn.toys);
    Dn.fellTree(T.kind, T.i, dx, dz);
    this.stats.felled++;
    let log = null;
    this.steps.unshift(
      K.poseStep(0.45, () => ({ open: 1 })),
      K.poseStep(0.9, () => ({ y: this.pose.y + 0.55, r: Math.max(1.1, this.pose.r - 0.45) })),
      // until it lies there as a log (a cactus leaves none)
      { k: 'wait', dur: 6, until() { log = Dn.toys.find((t) => !seen.has(t) && t.k === 'log' && t.model !== 'stump' && t.st === 'out') || null; return !!log; } },
      { k: 'call', fn() {
        if (this.onFelled) this.onFelled({ kind: T.kind, x: T.x, z: T.z, log });
        if (log && this.bunch && this.deck) this.steps.unshift(...this.carrySteps(log));
        else this.steps.unshift(K.poseStep(0.9, () => this.rest()));
      } },
    );
  }
  // which way the tree falls: away from the machine, toward the deck when it can, clear of machines, the deck, water,
  // the window's edge and (as much as it can) other standing trees
  fallWay(T) {
    const p = this.root.position, L = (TREES[T.kind] ? TREES[T.kind].top : 3) * T.s;
    let mx = T.x - p.x, mz = T.z - p.z;
    const md = Math.hypot(mx, mz) || 1; mx /= md; mz /= md;
    let kx = 0, kz = 0;
    if (this.deck) { kx = this.deck.x - T.x; kz = this.deck.z - T.z; const kd = Math.hypot(kx, kz) || 1; kx /= kd; kz /= kd; }
    const near = this.treesAround(T.x, T.z, L + 1).filter((t) => t.kind !== T.kind || t.i !== T.i);
    let best = [mx, mz], bc = Infinity;
    for (let k = 0; k < 24; k++) {
      const a = k / 24 * TAU, dx = Math.sin(a), dz = Math.cos(a);
      const away = dx * mx + dz * mz;
      if (away < 0.35) continue;   // never back toward the cab, nor broadside past the arm
      let c = (1 - away) * 2.5;
      if (this.deck) c += (1 - (dx * kx + dz * kz)) * 1.2;
      for (const u of [0.35, 0.65, 0.95]) {
        const x = T.x + dx * L * u, z = T.z + dz * L * u;
        if (!this.sand.inside(x, z, 0.4)) c += 6;
        if (this.water(x, z) > 0.05) c += 2;
        for (const o of this.fleet) {
          if (o === this || !o.root) continue;
          if (Math.hypot(o.root.position.x - x, o.root.position.z - z) < (o.radius ?? 1.9) + 0.6) c += 40;
        }
        for (const t of near) if (Math.hypot(t.x - x, t.z - z) < 0.7) c += 2.5;
        if (this.deck && Math.hypot(this.deck.x - x, this.deck.z - z) < 3.2) c += 6;
      }
      if (c < bc) { bc = c; best = [dx, dz]; }
    }
    return best;
  }

  // ================================================================= bunching: logs onto the deck
  carrySteps(t) {
    const mid = () => Math.max(0.05, t.spec.h * 0.5);
    const at = (up) => () => this.gripPose(t.x, t.y + mid() + up, t.z, HALF, t.yaw) || {};
    const reachable = () => !!this.gripPose(t.x, t.y + mid(), t.z, HALF, t.yaw);
    return [
      K.poseStep(0.5, () => ({ ...this.rest(), tilt: HALF * 0.5 })),
      this.goStand(t.x, t.z, STAND_LOG, reachable, () => (t.st !== 'out' ? [] : [
        K.poseStep(1.4, () => ({ ...at(0.55)(), open: 1 })),
        K.poseStep(0.7, at(0)),
        K.poseStep(0.45, () => ({ open: 0 }), (k, dt, s) => { if (!s.clunk) { s.clunk = true; this.clunk(0.35); } }),
        { k: 'call', fn() {
          if (!this.take(t)) { this.steps.unshift(K.poseStep(0.5, () => ({ y: this.pose.y + 0.5, open: 0.4 })), K.poseStep(0.9, () => this.rest())); return; }
          this.steps.unshift(K.poseStep(1.0, () => this.carryPose()), ...this.laySteps());
        } },
      ]), 0, t.yaw),
    ];
  }
  // the grip has to be round it (it may have been nudged away)
  take(t) {
    const P = propsOf(this);
    if (!P || t.st !== 'out') return false;
    const G = this.gripWorld();
    if (Math.hypot(G.x - t.x, G.z - t.z) > 0.55 + t.spec.r * 0.25 || Math.abs(G.y - (t.y + t.spec.h * 0.5)) > 0.45) return false;
    if (P.hold) P.hold(t); else t.st = 'held';
    this.held = { t, mid: Math.max(0.05, t.spec.h * 0.5) };
    this.shake = Math.max(this.shake, 0.15);
    return true;
  }
  // with the log held: to the deck's next free slot, turn it to lie with the others, and set it down
  laySteps() {
    let S = null;
    const mid = () => (this.held ? this.held.mid : 0.2);
    const deckYaw = () => (this.deck ? this.deck.yaw : this.heading);
    const at = (up) => () => this.gripPose(S.x, this.ground(S.x, S.z) + mid() + up, S.z, HALF, deckYaw()) || {};
    return [{ k: 'call', fn() {
      if (!this.held) return;
      if (!this.deck) this.ensureDeck(this.root.position.x, this.root.position.z, 1.5);
      if (!this.deck) { this.steps.unshift(...this.putDown()); return; }
      S = this.freeSlot();
      if (!S) { this.steps.unshift(...this.putDown()); return; }   // the deck is full: down here, gently
      const d = this.deck;
      // stand on the work's side of the row, square to it, far enough back that the tracks never touch the logs
      const sx = S.x + d.ax * STAND_DECK, sz = S.z + d.az * STAND_DECK;
      const reach = () => !!this.gripPose(S.x, this.ground(S.x, S.z) + mid(), S.z, HALF, deckYaw());
      this.steps.unshift(
        { k: 'drive', x: sx, z: sz, face: Math.atan2(-d.ax, -d.az), tol: 0.25, must: true },
        { k: 'call', fn() {
          if (!this.held) return;
          if (!reach()) { this.steps.unshift(...this.putDown()); return; }
          this.steps.unshift(
            K.poseStep(1.4, at(0.5)),
            K.poseStep(0.8, at(0.03)),
            K.poseStep(0.4, () => ({ open: 1 })),
            { k: 'call', fn() { this.letGo(S, deckYaw()); } },
            K.poseStep(0.8, () => ({ y: this.pose.y + 0.5 })),
            K.poseStep(1.0, () => this.rest()));
        } });
    } }];
  }
  // the deck could not be reached: put the log down just in front, gently
  putDown() {
    return [
      K.poseStep(0.9, () => ({ y: this.pose.y - 0.45 })),
      K.poseStep(0.4, () => ({ open: 1 })),
      { k: 'call', fn() { this.letGo(null); } },
      K.poseStep(1.0, () => this.rest()),
    ];
  }
  // the arms open over the deck: the log drops the last few centimetres into its slot, square with the others
  letGo(S, yaw) {
    const h = this.held;
    this.held = null;
    if (!h || h.t.st !== 'held') return;
    const t = h.t;
    if (S) { t.x = S.x; t.z = S.z; t.yaw = yaw; }
    const P = propsOf(this);
    if (P && P.release) P.release(t); else { t.st = 'out'; t.vy = 0; }
    if (S && this.deck) {
      if (!this.deck.logs.includes(t)) this.deck.logs.push(t);
      t.decked = false;   // on the feller's deck now, not a delivered load
      this.stats.stacked++;
      if (this.audio && this.audio.bonk) this.audio.bonk(0.3, 0.9);
      if (this.onStacked) this.onStacked(t);
      this.deckGrew();
    }
  }
  placeHeld() {
    const h = this.held, t = h.t;
    if (t.st !== 'held') { this.held = null; return; }
    const G = this.gripWorld();
    t.x = G.x; t.z = G.z; t.y = G.y - h.mid; t.yaw = this.heldYaw();
    t.obj.position.set(t.x, t.y, t.z);
    t.obj.quaternion.setFromAxisAngle(UPV, t.yaw);
  }

  // ================================================================= the log truck
  // a free log truck comes to the deck, loads it, takes the logs to the yard and comes back while any are left
  callTruck() {
    if (this.haul && this.haulAlive()) {
      if (this.haul.state === 'wait' && this.deckLogs().length) this.toDeck();   // the partner waiting nearby comes in
      return this.haul.truck;
    }
    this.haul = null;
    const d = this.deck, logs = this.deckLogs();
    if (!d || !logs.length) { this.haulWanted = false; return null; }
    // a log truck the child teamed up with it (teamup.js assist) comes first
    const mine = this.fleet.find((m) => m.kind === 'logtruck' && m.assisting === this && !m.parked);
    const truck = mine || recruit(this.fleet, d.x, d.z, ['logtruck'], (m) => !m.cargo || !m.cargo.length);
    if (!truck) { this.haulWanted = true; return null; }
    this.haulWanted = false;
    hookTruck(truck);
    this.haul = { truck, trips: 0, misses: 0, t0: nowMs(), state: 'pick' };
    greet(this.fleet, this, truck);   // wakes it, the dotted line, and "come and get the logs?" on the radio
    if (this.onTruck) this.onTruck(truck);
    this.toDeck();
    return truck;
  }
  // Teams (teamup.js): painting trees pairs a free log truck with the feller straight away. It drives over and waits
  // back from the deck (H.state 'wait'), comes in for each full load as the deck fills (deckGrew), and takes the last
  // logs once the cutting is done: no truck sitting in the yard until the end, no truck under the falling trees.
  // want: the log truck the child teamed up with it (teamup.js assist), else the nearest free one
  teamUp(want = null) {
    if (!this.autoHaul || !this.deck || (this.haul && this.haulAlive())) return null;
    const d = this.deck;
    const mine = this.fleet.find((m) => m.kind === 'logtruck' && m.assisting === this && !m.parked);
    const truck = want || mine || recruit(this.fleet, d.x, d.z, ['logtruck'], (m) => !m.cargo || !m.cargo.length);
    if (!truck) return null;   // nobody free now: the deck calls one when it holds a load (callTruck, haulWanted)
    this.haulWanted = false;
    hookTruck(truck);
    this.haul = { truck, trips: 0, misses: 0, t0: nowMs(), state: 'wait' };
    greet(this.fleet, this, truck);
    if (this.onTruck) this.onTruck(truck);
    this.dropSpot();   // picked now, so its flag shows while the team works
    if (this.deckLogs().length >= this.loadSize()) this.toDeck(); else this.stage();
    return truck;
  }
  loadSize() { const tr = this.haul && this.haul.truck; return (tr && tr.logCap) || LOAD_LOGS; }
  cutting() { return !!(this.orders.length || this.target || this.held); }
  // wait on firm, dry ground back from the deck, on the side away from the trees
  stage() {
    const H = this.haul, d = this.deck;
    if (!H || !d) return;
    let at = null;
    for (const R of [STAGE_BACK, STAGE_BACK - 1.5, STAGE_BACK + 2, STAGE_BACK - 3]) {
      const x = d.x - d.ax * R, z = d.z - d.az * R;
      if (this.sand.inside(x, z, 2) && this.spotCost(x, z, { body: 1.6, self: false }) < 5) { at = { x, z }; break; }
    }
    if (!at) at = { x: d.x - d.ax * STAGE_BACK, z: d.z - d.az * STAGE_BACK };
    this.sendTruck(at.x, at.z, 'stage');
  }
  // a log was laid on the deck: a full load waiting is the truck's cue (or a new team's, if it has none)
  deckGrew() {
    if (!this.autoHaul || this.deckLogs().length < this.loadSize()) return;
    if (this.haul && this.haulAlive()) { if (this.haul.state === 'wait') this.toDeck(); return; }
    this.callTruck();
  }
  haulAlive() {
    const H = this.haul;
    if (!H) return false;
    const tr = H.truck, T = this.fleet.travel;
    return tr.helping === this || (!!T && H.leg && T.driving(tr));
  }
  // the next stop's order for the truck, marked as help for this machine (a child's own tap lets it go at once)
  // kind: 'pick' (load at the deck), 'drop' (unload; extra.pile: the deck to lay it on) or 'stage' (wait there)
  truckOrder(x, z, kind, extra = null) {
    const tr = this.haul.truck;
    const [cx, cz] = tr.clampXZ(x, z, 0.5);
    const p = new THREE.Vector3(cx, this.ground(cx, cz), cz);
    p.order = true; p.help = this; p.logs = kind;
    if (kind === 'drop') p.drop = true;
    if (kind === 'stage') p.stage = true;
    if (extra) Object.assign(p, extra);
    tr.helping = this;
    tr.orders.push(p);
    tr.idle = 0;
    if (tr.state === 'asleep' || tr.state === 'sleeping') tr.wake();
    else if (tr.state === 'ready') tr.nextOrder();
  }
  // a stop far off is a long drive first (the preserve's travel.js, round forests and rivers), then the order
  sendTruck(x, z, drop, extra = null) {
    const kind = drop === true ? 'drop' : drop ? drop : 'pick';
    const H = this.haul, tr = H.truck, T = this.fleet.travel, p = tr.root.position;
    H.state = kind === 'stage' ? 'wait' : kind;
    const far = Math.hypot(p.x - x, p.z - z) > 16 || !this.sand.inside(p.x, p.z, 1);
    if (!T || !far) { H.leg = null; this.truckOrder(x, z, kind, extra); return; }
    // travel drives only a machine with no job of its own: the team mark comes back on arrival
    tr.helping = null;
    // (the long drive ends short of where the logs lie: back from the deck, or on the near side of the unload deck)
    const P = extra && extra.pile, back = P ? 7 : 4.5;
    const ux = P ? P.ux ?? P.ax : kind !== 'pick' ? 0 : this.deck.ax, uz = P ? P.uz ?? P.az : kind !== 'pick' ? 0 : this.deck.az;
    const gx = x - ux * back, gz = z - uz * back;
    H.leg = kind;
    const ok = T.go(tr, gx, gz, { then: (m, arrived) => {
      if (this.haul !== H || H.truck !== m) return;
      H.leg = null;
      if (m.orders.length || m.target || m.parked) { this.endHaul(false); return; }   // somebody gave it something else
      if (kind === 'stage' && H.state === 'pick') { this.toDeck(); return; }   // a load got ready on the way: straight in
      this.truckOrder(x, z, kind, extra);
    } });
    if (!ok) { H.leg = null; this.truckOrder(x, z, kind, extra); return; }
    tr.orderAt = nowMs();   // the sand window follows the truck once nothing else is working
  }
  // the middle of the logs still on the deck nearest the first one (the truck's grapple fetches up to five from there)
  pickPoint() {
    const L = this.deckLogs();
    if (!L.length) return null;
    const a = L[0], near = L.slice().sort((p, q) => Math.hypot(p.x - a.x, p.z - a.z) - Math.hypot(q.x - a.x, q.z - a.z)).slice(0, 5);
    let x = 0, z = 0;
    for (const t of near) { x += t.x; z += t.z; }
    return { x: x / near.length, z: z / near.length };
  }
  toDeck() {
    const H = this.haul, q = this.pickPoint();
    if (!q) { this.endHaul(true); return; }
    H.state = 'pick';
    if (H.leg === 'stage') return;   // still on the long road to its waiting spot: it comes straight in on arrival
    const tr = H.truck;
    for (let i = tr.orders.length - 1; i >= 0; i--) if (tr.orders[i].stage) tr.orders.splice(i, 1);
    this.sendTruck(q.x, q.z, false);
  }
  // where this trip's load goes: the yard's log corner (the preserve) when the sand window takes it in, else a landing
  // in the window on the way there (or toward the truck's home in the sandbox): firm, dry, open ground clear of the
  // work and of the loads already laid there. In the window, so the truck is never left waiting out of sight.
  // A flag the child planted (on the feller or on its truck, teamup.js) wins; else the spot picked once per deck, so
  // the loads make one neat deck there, load after load (each with an axis: the logs lie along the way from the deck).
  dropSpot() {
    const H = this.haul, d = this.deck, W = this.sand;
    const F = dropFor(this, H.truck);
    if (F) {
      // a flag planted before the work began: the deck lines up with the way the loads come in (while it is empty)
      const P = propsOf(this), empty = !P || !P.toys.some((t) => t.st === 'out' && WOOD.includes(t.k) && Math.hypot(t.x - F.x, t.z - F.z) < 3);
      if (empty && d) aimDrop(F, d.x, d.z);
      return F;
    }
    if (d.drop) return d.drop;
    const s = this.landingSpot();
    d.drop = pileAxes(s.x, s.z, d.x, d.z);
    showAuto(this, d.drop);
    return d.drop;
  }
  landingSpot() {
    const H = this.haul, d = this.deck, W = this.sand;
    if (this.fleet.travel) {
      const [x, z] = LOG_YARD[0];
      if (W.inside(x, z, 6)) return { x, z };
    }
    const to = this.fleet.travel ? { x: LOG_YARD[0][0], z: LOG_YARD[0][1] } : H.truck.home;
    let ux = to.x - d.x, uz = to.z - d.z;
    const L = Math.hypot(ux, uz) || 1; ux /= L; uz /= L;
    let best = null, bc = Infinity;
    for (const da of [0, 0.4, -0.4, 0.8, -0.8, 1.3, -1.3]) {
      const c = Math.cos(da), s = Math.sin(da), vx = ux * c - uz * s, vz = ux * s + uz * c;
      for (const R of [8, 11, 14, 17, 20]) {
        if (R > L + 2) continue;
        const x = d.x + vx * R, z = d.z + vz * R;
        if (!W.inside(x, z, 6)) continue;
        let cost = this.spotCost(x, z, { body: 2.2, self: false }) + Math.abs(da) * 1.5 - R * 0.15;
        cost += this.woodNear(x, z, 3).length * 3;
        if (this.area && this.area.contains(x, z, 2.5)) cost += 30;
        for (const a of areasOf(this.fleet)) if (a !== this.area && a.contains(x, z, 2.5)) cost += 30;
        if (cost < bc) { bc = cost; best = { x, z }; }
      }
    }
    return best || { x: d.x + ux * 8, z: d.z + uz * 8 };
  }
  // the truck finished an order it was given for us (hookTruck): what next
  truckDone(tr, T) {
    const H = this.haul;
    if (!H || H.truck !== tr || tr.helping !== this) return;
    if (T.logs === 'pick') {
      if (tr.cargo && tr.cargo.length) {
        H.misses = 0;
        this.stats.loads++;
        if (this.fleet.radio) this.fleet.radio.event('full', tr, this);   // "full, off I go" / "roger"
        const s = this.dropSpot();
        this.sendTruck(s.x, s.z, true, { pile: s });
      } else if (++H.misses < 2 && this.deckLogs().length) this.toDeck();
      else this.endHaul(false);
    } else if (T.logs === 'drop') {
      H.trips++; this.stats.trips++;
      const left = this.deckLogs().length, cutting = this.cutting();
      if (H.trips >= 16 || (!left && !cutting)) this.endHaul(true);
      else if (left >= this.loadSize() || (left && !cutting)) this.toDeck();
      else this.stage();   // back to wait for the next full load
    } else if (T.logs === 'stage') {
      if (H.state === 'wait' && this.deckLogs().length >= this.loadSize()) this.toDeck();
    }
  }
  endHaul(ok) {
    const H = this.haul;
    if (!H) return;
    this.haul = null;
    hideAuto(this);
    if (H.truck.helping === this) letGo(H.truck);   // a little wave on the radio
    if (this.onHauled) this.onHauled({ truck: H.truck, trips: H.trips, ok });
  }

  // ================================================================= sounds and the rest
  clunk(v) { if (this.audio && this.audio.clunk) this.audio.clunk(v); }
  sawSound(v = 1) {
    const A = this.audio;
    if (!A || !A.ready || !A.ctx || A.muted || typeof A.burst !== 'function') return;
    try {
      const t = A.ctx.currentTime;
      // a soft, low buzz (filtered noise with a quick flutter), never a scream
      A.burst(t, 0.5, 'bandpass', 1250, 0.016 * v, 2.2, 26);
      A.burst(t, 0.5, 'lowpass', 380, 0.022 * v, 0.8, 19);
    } catch (e) { /* a sound is never worth an error */ }
  }
  get busy() { return !!(this.target || this.orders.length || this.held || this.steps.length || (this.haul && this.haulAlive())); }
  set busy(v) { /* read only: what it is doing says it */ }
  dropLoad() { if (this.held) this.letGo(null); }
  onStop() {
    this.sawWant = 0;
    if (this.held) {
      const h = this.held;
      this.steps.push(K.poseStep(0.7, () => ({ y: this.pose.y - 0.3 })), K.poseStep(0.3, () => ({ open: 1 })), { k: 'call', fn() { if (this.held === h) this.letGo(null); } });
    }
    this.steps.push(K.poseStep(1.0, () => this.rest()));
  }
  onSleep() { this.sawWant = 0; this.sawV = 0; }
}

// the log truck tells its feller when it has done an order it was given (once per truck: its own orderDone still runs)
function hookTruck(tr) {
  if (tr._fellerHook) return;
  tr._fellerHook = true;
  const done = tr.orderDone;
  tr.orderDone = function (T) {
    done.call(this, T);
    if (T && T.help && typeof T.help.truckDone === 'function') T.help.truckDone(this, T);
  };
}

// join the Nature Preserve's machines (beside the log truck, so they sit together in the tray and the yard)
if (!NEW_MACHINES.includes(Feller)) {
  const i = NEW_MACHINES.findIndex((C) => C.SPEC && C.SPEC.kind === 'logtruck');
  NEW_MACHINES.splice(i < 0 ? NEW_MACHINES.length : i + 1, 0, Feller);
}
MACHINE_CLASSES.Feller = Feller;
