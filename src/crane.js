import {operatorFor} from './framework/operators.js';
// The tower crane: one big toy crane standing in the middle of the sandbox. It never drives anywhere; it swings its
// long jib round, runs the trolley in and out along it and lets the hook down on its cable to pick up a rock, a stick
// or a toy and set it down somewhere else.
//
//   tap a rock, stick or toy  the jib swings round, the trolley runs out, the hook comes down, hooks on (a clink) and
//                             lifts it up with a gentle sway, then waits holding it
//   tap the sand              holding something: it carries it over, lowers it gently and lets go (a soft thump and a
//                             puff of dust, or a splash). Nothing on the hook: the hook goes there and dips down, and
//                             hooks anything lying within a small radius
//   taps queue up like any machine's orders; a drag with the crane picked counts as a tap where the finger lifts
//   flatbed truck             holding something, a tap just beside a flatbed's deck sets it on the deck. The flatbed
//                             can also call the crane (loadOnto): it lifts the thing nearest the truck onto the deck
//
// It speaks the shared Machine API (see the head of vehicles.js): kind 'crane', root, state, orders, target, command,
// stopNow, cancelOrders, park/unpark, isAwake/wake/sleep, tapOnMachine, hitPoints, radius, discs, halfSize. Its base is
// a disc in the fleet, so the other machines drive and plan routes round it like round any parked machine; `fixed`
// marks it as never moving (the excavator, which has no collision of its own, steers round it with the helpers below).
// The base rests on the sand surface (it settles if the sand under it is dug away). Main gives it `props` (the Extras),
// which owns the things it lifts; while one hangs on the hook it is in state 'held' and this file places it.
//
// Calm by design: slow swings, a damped pendulum sway, gentle sounds, a beacon well under 3 pulses a second. When it is
// still and nothing sways, update() returns false straight away, so the picture can go quiet.
import * as THREE from 'three';
import { toon, addOutlineNormals, outlineMaterial, hazardTexture, glassTexture } from './toon.js';
import { Beacon, mergeColored } from './beacon.js';
import * as D from './detail.js';
import * as FD from './fleetdetail.js';

// ------------------------------------------------------------------ palette (as the other machines)
const Y = 0xf2b705, YD = 0xd99a00, DK = 0x3a3e45, BK = 0x1f2124, ST = 0xd7dce3, RD = 0xd8402f, WH = 0xf6f3ea;
const CONC = 0xc3beb3, CONCD = 0xa39e94, SKIN = 0xf1c19a, VEST = 0xff7a1a;

const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const wrapAngle = (a) => { while (a > Math.PI) a -= TAU; while (a < -Math.PI) a += TAU; return a; };
const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

// ------------------------------------------------------------------ sizes (world units, from the sand under the base)
const PAD = 3.0, PAD_H = 0.5;              // concrete footing
const MAST_W = 0.9, MAST_TOP = 7.0;        // slim yellow lattice mast
const SLEW_Y = 7.2;                        // the slewing top turns on a ring at the top of the mast
const JB = 0.3, JT = 0.72;                 // jib bottom chords and top chord, above the slewing ring
import {TOWER} from './framework/lifting.js';
const JIB_L = TOWER.max+1.2, CJIB_L = 7.0;          // jib and counter-jib lengths
const APEX = 2.7;                          // tower head above the slewing ring
const SHEAVE = SLEW_Y + JB - 0.42;         // where the cable leaves the trolley
const HB = 1.04;                           // cable end to the bottom of the hook's bowl
const STRAP = 0.18;                        // the little sling between the hook and a load
const R_MIN = TOWER.min, R_MAX = TOWER.max;             // trolley reach
const L_MIN = 0.7;
const TRAVEL = 5.0;                        // hook bowl height above the base while carrying (clears every machine)
const SLEEP_AFTER = 25, MAX_TAPS = 8, LIGHTS_FOR = 3.5;
const HOOK_R = 1.3;                        // a tap this close to something hooks it

// ------------------------------------------------------------------ builders
let VC = null;
function vcMat() { return VC || (VC = toon(0xffffff, { vertexColors: true })); }
const _mq = new THREE.Quaternion(), _me = new THREE.Euler(), _mp = new THREE.Vector3(), ONE = new THREE.Vector3(1, 1, 1), UP = new THREE.Vector3(0, 1, 0);
function mat(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  _me.set(rx, ry, rz, 'YXZ'); _mq.setFromEuler(_me); _mp.set(x, y, z);
  return new THREE.Matrix4().compose(_mp, _mq, ONE);
}
// one rigid part (detail.js): one toon mesh on the shared atlas, one outline hull, fine detail drawn only up close,
// and a mesh for the clear pane; bar(a, c, t) and rod(a, c, r) draw straight members between two points
const CB = D.CranePB;
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (r, h, seg = 14, r2) => new THREE.CylinderGeometry(r2 ?? r, r, h, seg);
function rbox(w, h, d, r = 0.04) {
  r = Math.min(r, w / 2 - 0.002, h / 2 - 0.002, d / 2 - 0.002);
  const s = new THREE.Shape();
  const x = -w / 2 + r, y = -h / 2 + r, W = w - 2 * r, H = h - 2 * r;
  s.moveTo(x, y); s.lineTo(x + W, y); s.lineTo(x + W, y + H); s.lineTo(x, y + H); s.lineTo(x, y);
  const g = new THREE.ExtrudeGeometry(s, { depth: Math.max(0.001, d - 2 * r), bevelEnabled: true, bevelThickness: r, bevelSize: r, bevelSegments: 2, curveSegments: 4 });
  g.translate(0, 0, -(d - 2 * r) / 2);
  return g;
}

let SHARED = null;
function shared() {
  if (SHARED) return SHARED;
  SHARED = {
    hazard: toon(0xffffff, { map: hazardTexture() }),
    glass: toon(0xffffff, { map: glassTexture() }),
    pane: new THREE.MeshToonMaterial({ color: 0xbfe4f2, transparent: true, opacity: 0.32, depthWrite: false }),
  };
  return SHARED;
}

// the footing and the mast (they never move)
function buildTower() {
  const g = new THREE.Group();
  const b = new CB(), S = shared();
  // concrete footing, a deep skirt so a dug hole beside it never shows daylight under it, and hazard stripes round it
  b.add(rbox(PAD, PAD_H, PAD, 0.06), CONC, 0, PAD_H / 2, 0);
  b.add(box(PAD - 0.12, 1.6, PAD - 0.12), CONCD, 0, -0.78, 0, 0, 0, 0, false);
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI / 2;
    b.addT(box(PAD - 0.3, 0.16, 0.02), S.hazard, Math.sin(a) * (PAD / 2 + 0.006), PAD_H * 0.55, Math.cos(a) * (PAD / 2 + 0.006), 0, a, 0);
  }
  // ballast blocks either side with lifting eyes
  for (const sx of [-1, 1]) {
    b.add(rbox(0.62, 0.42, 2.3, 0.05), CONCD, sx * 1.05, PAD_H + 0.21, 0);
    for (const z of [-0.7, 0.7]) b.add(new THREE.TorusGeometry(0.07, 0.022, 5, 10), DK, sx * 1.05, PAD_H + 0.46, z, 0, Math.PI / 2, 0);
  }
  // mast feet
  const h = MAST_W / 2;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    b.add(box(0.34, 0.1, 0.34), YD, sx * h, PAD_H + 0.05, sz * h);
    for (const bx of [-0.11, 0.11]) b.add(cyl(0.03, 0.08, 6), BK, sx * h + bx, PAD_H + 0.13, sz * h + 0.11, 0, 0, 0, false);
  }
  // the lattice mast: four chords, a tie and a diagonal on every face of every section
  const y0 = PAD_H + 0.1, n = 7, sec = (MAST_TOP - y0) / n;
  const C = [[-h, -h], [h, -h], [h, h], [-h, h]];
  for (const [x, z] of C) b.bar([x, y0, z], [x, MAST_TOP, z], 0.11, Y);
  for (let k = 0; k < n; k++) {
    const ya = y0 + k * sec, yb = ya + sec;
    for (let f = 0; f < 4; f++) {
      const p = C[f], q = C[(f + 1) % 4];
      b.bar([p[0], yb, p[1]], [q[0], yb, q[1]], 0.06, Y);
      if (k % 2) b.bar([p[0], ya, p[1]], [q[0], yb, q[1]], 0.05, YD);
      else b.bar([q[0], ya, q[1]], [p[0], yb, p[1]], 0.05, YD);
    }
  }
  // a ladder up the inside and a little rest platform half way
  for (const sx of [-1, 1]) b.bar([sx * 0.13, y0, h - 0.12], [sx * 0.13, MAST_TOP - 0.1, h - 0.12], 0.035, ST, false);
  for (let y = y0 + 0.3; y < MAST_TOP - 0.2; y += 0.35) b.bar([-0.13, y, h - 0.12], [0.13, y, h - 0.12], 0.022, ST, false);
  b.add(box(MAST_W + 0.3, 0.05, MAST_W + 0.3), DK, 0, y0 + 4 * sec, 0);
  // the fixed half of the slewing ring
  b.add(cyl(0.64, 0.16, 20), DK, 0, MAST_TOP + 0.08, 0);
  b.add(box(MAST_W + 0.16, 0.12, MAST_W + 0.16), Y, 0, MAST_TOP - 0.02, 0);
  FD.craneTower(b, { PAD, PAD_H, MAST_W, MAST_TOP, y0, n, sec });
  b.build(g);
  return g;
}

// everything that turns: slewing deck, cab with its operator, tower head, jib, counter-jib, counterweights, winch
function buildTop() {
  const g = new THREE.Group();
  const b = new CB(), S = shared();
  b.add(cyl(0.66, 0.14, 20), BK, 0, 0.07, 0);                            // the turning half of the ring
  b.add(rbox(1.5, 0.26, 1.5, 0.05), Y, 0, 0.27, 0);                       // slewing deck
  b.add(box(1.2, 0.04, 1.6), DK, 0, 0.42, -0.25);                         // walkway plate
  // tower head: four legs up to a cap, with ties
  const hh = 0.42, ap = [0, APEX, 0];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.bar([sx * hh, 0.4, sz * hh], [sx * 0.07, APEX - 0.05, sz * 0.07], 0.085, Y);
  for (const y of [1.0, 1.75]) {
    const w = hh * (1 - (y - 0.4) / (APEX - 0.45)) + 0.07 * (y - 0.4) / (APEX - 0.45);
    for (let k = 0; k < 4; k++) {
      const a = [[-1, -1], [1, -1], [1, 1], [-1, 1]][k], c = [[-1, -1], [1, -1], [1, 1], [-1, 1]][(k + 1) % 4];
      b.bar([a[0] * w, y, a[1] * w], [c[0] * w, y, c[1] * w], 0.045, YD);
    }
  }
  b.add(box(0.3, 0.12, 0.3), DK, 0, APEX + 0.02, 0);
  b.add(cyl(0.09, 0.32, 12).rotateZ(Math.PI / 2), ST, 0, APEX - 0.12, 0);   // pendant sheave
  // jib: two bottom chords and a top chord, with diagonals on both sloping faces and ties underneath
  const jx = 0.36, z0 = 0.55, n = Math.round(JIB_L - z0), sec = (JIB_L - z0) / n;
  b.bar([-jx, JB, z0], [-jx, JB, JIB_L], 0.09, Y); b.bar([jx, JB, z0], [jx, JB, JIB_L], 0.09, Y);
  b.bar([0, JB + JT, z0], [0, JB + JT, JIB_L], 0.085, Y);
  for (let k = 0; k < n; k++) {
    const za = z0 + k * sec, zb = za + sec, zm = (za + zb) / 2;
    for (const sx of [-1, 1]) { b.bar([sx * jx, JB, za], [0, JB + JT, zm], 0.045, YD); b.bar([0, JB + JT, zm], [sx * jx, JB, zb], 0.045, YD); }
    b.bar([-jx, JB, zb], [jx, JB, zb], 0.04, YD);
  }
  b.bar([-jx, JB, JIB_L], [0, JB + JT, JIB_L], 0.07, Y); b.bar([jx, JB, JIB_L], [0, JB + JT, JIB_L], 0.07, Y);
  b.add(box(0.95, 0.16, 0.16), RD, 0, JB - 0.02, JIB_L - 0.3);           // trolley stop
  b.add(box(0.95, 0.16, 0.16), RD, 0, JB - 0.02, R_MIN - 0.55);
  // jib root: a stout box frame on the deck
  b.add(box(0.86, 0.85, 0.7), Y, 0, 0.75, 0.55);
  // pendants from the tower head to the jib and to the counter-jib
  for (const z of [11, 22, 32]) for (const sx of [-1, 1]) b.rod([sx * 0.06, APEX - 0.1, 0.05], [sx * 0.04, JB + JT + 0.04, z], 0.018, DK, false);
  for (const sx of [-1, 1]) b.rod([sx * 0.06, APEX - 0.1, -0.05], [sx * 0.5, JB + 0.5, -CJIB_L + 0.5], 0.02, DK, false);
  // counter-jib: side beams, cross members, a walkway and rails
  for (const sx of [-1, 1]) {
    b.add(box(0.12, 0.24, CJIB_L - 0.4), Y, sx * 0.5, JB + 0.12, -CJIB_L / 2 - 0.2);
    b.rod([sx * 0.62, JB + 0.62, -0.6], [sx * 0.62, JB + 0.62, -CJIB_L + 0.3], 0.02, YD, false);
    for (let z = -0.8; z > -CJIB_L + 0.2; z -= 1.3) b.rod([sx * 0.62, JB + 0.24, z], [sx * 0.62, JB + 0.62, z], 0.018, YD, false);
  }
  for (let z = -0.8; z > -CJIB_L; z -= 1.1) b.add(box(1.0, 0.08, 0.1), YD, 0, JB + 0.02, z);
  b.add(box(0.95, 0.03, CJIB_L - 1.2), DK, 0, JB + 0.2, -CJIB_L / 2 - 0.4, 0, 0, 0, false);
  // winch drum with its motor, and the electrics box
  b.add(cyl(0.25, 0.66, 16).rotateZ(Math.PI / 2), DK, 0, JB + 0.5, -3.4);
  for (const sx of [-1, 1]) b.add(cyl(0.3, 0.05, 16).rotateZ(Math.PI / 2), YD, sx * 0.35, JB + 0.5, -3.4);
  for (let k = -2; k <= 2; k++) b.add(new THREE.TorusGeometry(0.255, 0.018, 4, 14).rotateY(Math.PI / 2), ST, k * 0.1, JB + 0.5, -3.4, 0, 0, 0, false);
  b.add(rbox(0.42, 0.42, 0.5, 0.05), Y, 0.62, JB + 0.48, -3.4);
  b.add(cyl(0.05, 0.12, 8).rotateZ(Math.PI / 2), BK, 0.88, JB + 0.48, -3.4);
  b.add(rbox(0.6, 0.6, 0.45, 0.04), WH, 0, JB + 0.52, -2.2);
  b.add(box(0.2, 0.06, 0.02), RD, 0, JB + 0.62, -1.97, 0, 0, 0, false);
  // counterweight blocks hanging off the end
  for (let k = 0; k < 3; k++) {
    const z = -CJIB_L + 0.55 + k * 0.4;
    b.add(rbox(1.25, 1.15, 0.36, 0.04), CONC, 0, JB - 0.2, z);
    b.add(box(1.27, 0.1, 0.38), YD, 0, JB + 0.18, z, 0, 0, 0, false);
  }
  // the cab, on the right of the jib root, its big window looking out along the jib
  const cx = 0.98, cy = 0.42, cz = 0.75, cw = 0.86, ch = 1.05, cd = 1.0;
  b.add(box(cw, 0.08, cd), DK, cx, cy + 0.04, cz);                         // floor
  b.add(rbox(cw + 0.06, 0.1, cd + 0.1, 0.04), Y, cx, cy + ch + 0.05, cz);   // roof
  b.add(box(cw, ch, 0.06), Y, cx, cy + ch / 2, cz - cd / 2 + 0.03);          // back wall
  b.add(box(0.06, ch, cd), Y, cx - cw / 2 + 0.03, cy + ch / 2, cz);          // inner wall
  // outer wall: a frame round a side window
  b.add(box(0.06, 0.35, cd), Y, cx + cw / 2 - 0.03, cy + 0.18, cz);
  b.add(box(0.06, 0.12, cd), Y, cx + cw / 2 - 0.03, cy + ch - 0.06, cz);
  for (const z of [cz - cd / 2 + 0.05, cz + cd / 2 - 0.05]) b.add(box(0.07, ch, 0.1), Y, cx + cw / 2 - 0.03, cy + ch / 2, z);
  b.addT(box(0.02, ch - 0.5, cd - 0.2), S.glass, cx + cw / 2 - 0.01, cy + 0.35 + (ch - 0.47) / 2, cz);
  // front: posts, a low panel, and a clear pane so the operator shows through
  for (const sx of [-1, 1]) b.add(box(0.08, ch, 0.08), Y, cx + sx * (cw / 2 - 0.04), cy + ch / 2, cz + cd / 2 - 0.04);
  b.add(box(cw, 0.28, 0.06), Y, cx, cy + 0.14, cz + cd / 2 - 0.03);
  b.add(box(cw, 0.08, 0.08), Y, cx, cy + ch - 0.04, cz + cd / 2 - 0.04);
  b.addT(box(cw - 0.12, ch - 0.38, 0.015), S.pane, cx, cy + 0.28 + (ch - 0.36) / 2, cz + cd / 2 - 0.02);
  b.add(box(0.7, 0.05, 0.05), BK, cx, cy + ch - 0.18, cz + cd / 2 + 0.02, 0, 0, 0, false);   // wiper rail
  // the operator: seat, orange vest, a face and a yellow hard hat, hands on the levers
  b.add(rbox(0.36, 0.1, 0.34, 0.03), BK, cx, cy + 0.36, cz - 0.05);
  b.add(rbox(0.34, 0.36, 0.08, 0.03), BK, cx, cy + 0.56, cz - 0.24);
  b.add(rbox(0.3, 0.34, 0.22, 0.05), VEST, cx, cy + 0.6, cz - 0.08);
  b.add(box(0.31, 0.04, 0.23), 0xf6f3b0, cx, cy + 0.62, cz - 0.08, 0, 0, 0, false);
  b.add(new THREE.SphereGeometry(0.11, 12, 9), SKIN, cx, cy + 0.88, cz - 0.06);
  b.add(new THREE.SphereGeometry(0.125, 12, 6, 0, TAU, 0, Math.PI / 2), 0xffcc00, cx, cy + 0.92, cz - 0.06);
  b.add(cyl(0.16, 0.02, 14), 0xffcc00, cx, cy + 0.92, cz - 0.04, 0, 0, 0, false);
  for (const sx of [-1, 1]) {
    b.add(new THREE.SphereGeometry(0.02, 6, 5), BK, cx + sx * 0.045, cy + 0.9, cz + 0.045, 0, 0, 0, false);
    b.add(cyl(0.012, 0.2, 6), BK, cx + sx * 0.2, cy + 0.5, cz + 0.12, 0.3, 0, 0, false);
    b.add(new THREE.SphereGeometry(0.03, 8, 6), RD, cx + sx * 0.2, cy + 0.6, cz + 0.15, 0, 0, 0, false);
  }
  // a little floodlight on the cab roof
  b.add(box(0.14, 0.1, 0.08), DK, cx + 0.2, cy + ch + 0.15, cz + 0.4);
  b.add(new THREE.CircleGeometry(0.04, 10), 0xfff2c0, cx + 0.2, cy + ch + 0.15, cz + 0.441, 0, 0, 0, false);
  // A maintenance walk with toe rail, access hoops and bolted section joints.
  b.add(box(.31,.035,JIB_L-1.5),ST,-.56,JB+.04,JIB_L/2);
  for(let z=.8;z<JIB_L-.6;z+=1.54){
    b.add(box(.029,.54,.029),YD,-.7,JB+.3,z);
  }
  for(const y of [.31,.56])b.add(box(.033,.031,JIB_L-1.5),YD,-.7,JB+y,JIB_L/2);
  for(let z=4;z<JIB_L;z+=4){
    for(const side of [-1,1]){
      b.add(box(.14,.14,.22),YD,side*jx,JB,z);
      b.add(cyl(.044,.18,8).rotateZ(Math.PI/2),ST,side*jx,JB,z);
    }
    b.add(box(.14,.14,.19),YD,0,JB+JT,z);
  }
  for(let j=0;j<5;j++)b.add(box(.13,.13,.45),j%2?WH:RD,0,JB+JT,JIB_L-.24-j*.45);
  for(const side of [-1,1]){
    b.add(cyl(.17,.07,16).rotateZ(Math.PI/2),DK,side*.16,JB+.15,JIB_L-.28);
    b.add(cyl(.065,.09,8).rotateZ(Math.PI/2),ST,side*.16,JB+.15,JIB_L-.28);
    b.rod([side*.16,JB+.305,JIB_L-.28],[side*.16,JB+.31,-3.4],.014,DK,false);
  }
  FD.craneTop(b, { cx, cy, cz, cw, ch, cd, JB, CJIB_L });
  b.build(g);
  return g;
}

// the trolley that runs along under the jib, with its wheels on the bottom chords and the sheaves the cable runs over
function buildTrolley() {
  const g = new THREE.Group(), b = new CB();
  for (const sx of [-1, 1]) {
    b.add(box(0.06, 0.34, 0.74), Y, sx * 0.47, -0.12, 0);
    for (const z of [-0.24, 0.24]) b.add(cyl(0.075, 0.06, 12).rotateZ(Math.PI / 2), DK, sx * 0.36, 0.1, z);
  }
  b.add(rbox(0.98, 0.14, 0.7, 0.03), Y, 0, -0.27, 0);
  b.add(box(0.98, 0.05, 0.12), RD, 0, -0.27, 0.36, 0, 0, 0, false);
  FD.craneTrolley(b);
  for (const sx of [-1, 1]) b.add(cyl(0.12, 0.05, 14).rotateZ(Math.PI / 2), ST, sx * 0.11, -0.4, 0);
  b.build(g);
  return g;
}

// the hook block: red and white stripes, sheave cheeks, a swivel, a steel hook with a yellow safety latch
function buildBlock() {
  const g = new THREE.Group(), b = new CB();
  const w = 0.52, d = 0.3;
  for (let k = 0; k < 5; k++) b.add(box(w, 0.11, d), k % 2 ? WH : RD, 0, -0.06 - k * 0.11, 0, 0, 0, 0, false);
  b.add(rbox(w + 0.02, 0.58, d + 0.02, 0.05), RD, 0, -0.3, 0, 0, 0, 0, true);   // outline shell (drawn behind the stripes)
  for (const sz of [-1, 1]) {
    b.add(cyl(0.17, 0.03, 16).rotateX(Math.PI / 2), DK, 0, -0.17, sz * (d / 2 + 0.02), 0, 0, 0, false);
    b.add(cyl(0.05, 0.04, 10).rotateX(Math.PI / 2), ST, 0, -0.17, sz * (d / 2 + 0.04), 0, 0, 0, false);
  }
  b.add(cyl(0.1, 0.07, 12), DK, 0, -0.64, 0);                  // swivel nut
  b.add(cyl(0.055, 0.18, 10), ST, 0, -0.74, 0);                // shank
  const R = 0.16, tubeR = 0.052, cy = -0.86 - R + 0.02;
  const hook = new THREE.TorusGeometry(R, tubeR, 8, 20, Math.PI * 1.45).rotateZ(1.9);
  b.add(hook, ST, 0, cy, 0);
  const tipA = 1.9 + Math.PI * 1.45;
  b.add(new THREE.SphereGeometry(tubeR * 1.15, 10, 8), ST, Math.cos(tipA) * R, cy + Math.sin(tipA) * R, 0);
  // the safety latch: a little yellow tongue from the shank across the mouth of the hook
  const a0 = [Math.cos(1.75) * R, cy + Math.sin(1.75) * R + 0.02, 0], a1 = [Math.cos(tipA) * R - 0.01, cy + Math.sin(tipA) * R + 0.04, 0];
  b.bar(a0, a1, 0.035, 0xffc21a);
  FD.craneBlock(b, w, d);
  b.build(g, { thickness: 0.016 });
  return g;
}

// ------------------------------------------------------------------ steering round fixed things (for the excavator)
// the first fixed machine whose disc (grown by myR) the straight line from (px, pz) to (gx, gz) cuts through:
// returns a waypoint beside it, round the nearer side; otherwise the goal itself
export function aroundFixed(fleet, self, px, pz, gx, gz, myR, out = [0, 0]) {
  out[0] = gx; out[1] = gz;
  if (!fleet) return out;
  for (const o of fleet) {
    if (!o.fixed || o === self) continue;
    const c = o.root.position, R = (o.radius || 1.8) + myR + 0.35;
    const vx = gx - px, vz = gz - pz, L2 = vx * vx + vz * vz;
    if (L2 < 1e-6) continue;
    const t = clamp(((c.x - px) * vx + (c.z - pz) * vz) / L2, 0, 1);
    const qx = px + vx * t - c.x, qz = pz + vz * t - c.z, d = Math.hypot(qx, qz);
    if (d >= R || t <= 0 || t >= 1) continue;
    let nx = qx, nz = qz;
    if (d < 1e-3) { const l = Math.sqrt(L2); nx = -vz / l; nz = vx / l; } else { nx /= d; nz /= d; }
    out[0] = c.x + nx * (R + 0.6); out[1] = c.z + nz * (R + 0.6);
    return out;
  }
  return out;
}
// moves a point out of every fixed machine's disc (grown by myR); true if it moved
export function clearOfFixed(fleet, self, p, myR) {
  let moved = false;
  if (!fleet) return false;
  for (const o of fleet) {
    if (!o.fixed || o === self) continue;
    const c = o.root.position, R = (o.radius || 1.8) + myR;
    const dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz);
    if (d >= R) continue;
    const nx = d > 1e-4 ? dx / d : 1, nz = d > 1e-4 ? dz / d : 0;
    p.x = c.x + nx * R; p.z = c.z + nz * R; moved = true;
  }
  return moved;
}

// one smooth axis: runs toward its goal at up to vmax, speeding up and slowing down at acc (no overshoot to speak of)
function axis(o, dt, wrap = false) {
  const e = wrap ? wrapAngle(o.goal - o.x) : o.goal - o.x;
  const want = Math.sign(e) * Math.min(o.vmax, Math.sqrt(2 * o.acc * Math.abs(e)) * 0.95);
  const dv = clamp(want - o.v, -o.acc * dt, o.acc * dt);
  o.v += dv;
  o.x += o.v * dt;
  if (wrap) o.x = wrapAngle(o.x);
  const e2 = wrap ? wrapAngle(o.goal - o.x) : o.goal - o.x;
  if (Math.abs(e2) < 2e-3 && Math.abs(o.v) < o.acc * dt * 2) { o.x = o.goal; o.v = 0; }
  return o.v !== 0;
}
// where an axis would come to rest if it started braking now
const brakeAt = (o, wrap = false) => { const s = o.v * Math.abs(o.v) / (2 * o.acc); return wrap ? wrapAngle(o.x + s) : o.x + s; };

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _dir = [0, 0], _w = [0, 0];

// ------------------------------------------------------------------ the crane
export class TowerCrane {
  constructor({ sand, audio, particles, fleet, dotTexture, home = { x: 0, z: 0 }, recipe }) {
    this.recipe = recipe;
    this.sand = sand; this.audio = audio; this.particles = particles; this.fleet = fleet || [];
    this.kind = 'crane'; this.operator=operatorFor(this); this.label = 'Tower Crane'; this.action = 'lift';
    this.fixed = true;
    this.radius = 1.75;                     // the footing (other machines keep off it)
    this.discs = [[0, 1.75]];
    this.halfSize = { x: PAD / 2 + 0.05, y: SLEW_Y + APEX + 0.35, z: PAD / 2 + 0.05 };
    this.boxOffset = { x: 0, y: 0, z: 0 };
    this.home = { x: home.x, z: home.z, heading: 0 };
    this.heading = 0;
    this.state = 'asleep';
    this.orders = []; this.target = null; this.drive = null; this.task = null; this.phase = null;
    this.parked = false; this.parkWanted = false; this.selected = false;
    this.area = null; this.helping = null; this.job = null; this.haulMate = null; this.keepClear = null;
    this.load = 0; this.capacity = 0;
    this.idle = 0; this.t = 0; this.brakeT = 0; this.lights = 0; this.litFor = 0; this.quiet = false;
    this.props = null; this.held = null; this.attach = 0; this.attachFrom = new THREE.Vector3();
    // jib angle (the jib points along (sin, cos) on x, z), trolley reach, cable length
    const restAngle=sand.far ? -.63 : Math.PI*.75; // keep the bin labels in view
    this.slew = { x: restAngle, v: 0, goal: restAngle, vmax: 0.4, acc: 0.2 };
    this.reach = { x: 9, v: 0, goal: 9, vmax: 3.0, acc: 0.95 };
    this.cable = { x: SHEAVE - HB - TRAVEL, v: 0, goal: SHEAVE - HB - TRAVEL, vmax: 2.0, acc: 1.6 };
    // the hook's sway on its cable: angles toward +x and +z, and how fast they change
    this.sw = { ax: 0, az: 0, wx: 0, wz: 0 };
    this.pv = [0, 0];   // the cable top's speed last frame (its change is what swings the hook)
    this.groundT = 0;

    this.root = new THREE.Group();
    this.root.name = 'crane';
    this.root.position.set(home.x, this.baseGround(), home.z);
    this.tower = buildTower(); this.root.add(this.tower);
    this.top = buildTop(); this.top.position.y = SLEW_Y; this.root.add(this.top);
    this.trolley = buildTrolley(); this.trolley.position.y = JB; this.top.add(this.trolley);
    // the hook hangs from a pivot under the trolley (in the root's frame, so it sways in world directions)
    this.pivot = new THREE.Group(); this.root.add(this.pivot);
    this.yawG = new THREE.Group(); this.pivot.add(this.yawG);
    const cb = new CB();
    for (const sx of [-1, 1]) cb.add(cyl(0.024, 1, 6).translate(0, -0.5, 0), DK, sx * 0.1, 0, 0);
    this.cableMesh = cb.build(new THREE.Group(), { thickness: 0.012, shadows: false });
    for (const c of this.cableMesh.children) c.frustumCulled = false;
    this.yawG.add(this.cableMesh);
    this.block = buildBlock(); this.yawG.add(this.block);
    const sl = new CB();
    sl.add(cyl(0.025, STRAP + 0.04, 6).translate(0, -STRAP / 2, 0), 0x5a3a22, 0, -HB + 0.02, 0);
    sl.add(new THREE.TorusGeometry(0.07, 0.022, 5, 12).rotateX(Math.PI / 2), 0x5a3a22, 0, -HB - STRAP + 0.02, 0);
    this.sling = sl.build(new THREE.Group(), { thickness: 0.01, shadows: false });
    this.sling.visible = false;
    this.block.add(this.sling);
    // the amber beacon on top of the tower head
    this.beacon = new Beacon({ dotTexture: dotTexture || (particles && particles.dotTexture) || null, scale: 1.15, drop: SLEW_Y + APEX, ground: (x, z) => this.sand.heightAt(x, z) });
    this.beacon.group.position.set(0, APEX + 0.08, 0);
    this.top.add(this.beacon.group);
    this.voice = audio && typeof audio.craneVoice === 'function' ? audio.craneVoice({ at: this.root.position }) : null;
    this.hp = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    this.pose(0);
    this.root.updateMatrixWorld(true);
  }

  // ---------------- where things are ----------------
  baseGround() {
    const s = this.sand, x = this.home.x, z = this.home.z, k = PAD * 0.36;
    return (s.heightAt(x, z) * 2 + s.heightAt(x + k, z + k) + s.heightAt(x - k, z + k) + s.heightAt(x + k, z - k) + s.heightAt(x - k, z - k)) / 6;
  }
  // the cable length that puts the bottom of the hook's bowl at world height y
  cableFor(y) { return clamp(this.root.position.y + SHEAVE - HB - y, L_MIN, this.root.position.y + SHEAVE - HB + 0.2); }
  hookY() { return this.root.position.y + SHEAVE - this.cable.x - HB; }
  // world x, z under the trolley for a jib angle and reach
  trolleyXZ(a = this.slew.x, r = this.reach.x, out = _w) {
    const p = this.root.position;
    out[0] = p.x + Math.sin(a) * r; out[1] = p.z + Math.cos(a) * r;
    return out;
  }
  // the bottom of the hook (with the sway), in world coordinates
  hookWorld(out = _a) {
    this.swingQuat(_q);
    out.set(0, -(this.cable.x + HB), 0).applyQuaternion(_q);
    const [x, z] = this.trolleyXZ();
    out.x += x; out.z += z; out.y += this.root.position.y + SHEAVE;
    return out;
  }
  swingQuat(q) {
    this.pivot.rotation.set(-this.sw.az, 0, this.sw.ax);
    return q.setFromEuler(this.pivot.rotation);
  }
  // for main's camera: keep the hook in view (it is where the work is), on the sand under it
  focusAt(out) {
    const [x, z] = this.trolleyXZ();
    if (out) { out.x = x; out.z = z; return out; }
    return { x, z };
  }

  // ---------------- shared machine API ----------------
  hitPoints() {
    const p = this.root.position, hp = this.hp;
    hp[0].set(p.x, p.y + 0.8, p.z);
    hp[1].set(p.x, p.y + 3.6, p.z);
    hp[2].set(p.x, p.y + SLEW_Y + 0.9, p.z);
    hp[3].set(p.x + Math.sin(this.slew.x) * 0.98, p.y + SLEW_Y + 1.0, p.z + Math.cos(this.slew.x) * 0.98);   // the cab
    // the hook block picks the crane too, unless the crane is already picked (then a tap there is a tap on the sand)
    if (this.selected) return hp.slice(0, 4);
    this.hookWorld(hp[4]); hp[4].y += 0.7;
    return hp;
  }
  isAwake() { return this.state !== 'asleep' && this.state !== 'sleeping' && !this.parked; }
  tapOnMachine() {
    if (this.parked) return;
    this.idle = 0; this.litFor = 0; this.quiet = false;
    if (this.state === 'asleep' || this.state === 'sleeping') this.wake();
    else this.honk();
  }
  honk() {
    if (this.parked || !this.voice || !this.isAwake()) return;
    const now = performance.now();
    if (now - (this.honkAt || -9e9) < 1100) return;
    this.honkAt = now;
    this.voice.horn();
  }
  wake() {
    if (this.parked) return;
    if (this.state !== 'asleep' && this.state !== 'sleeping') return;
    this.state = 'waking'; this.t = 0; this.idle = 0; this.litFor = 0; this.quiet = false;
    if (this.voice) this.voice.start();
  }
  sleep() {
    if (this.state === 'asleep') return;
    this.task = null; this.phase = null; this.target = null;
    this.state = 'sleeping'; this.t = 0;
    this.halt();
    if (this.voice) this.voice.stop();
  }
  command(world) {
    if (this.parked) return false;
    const s = this.sand, ox = s.bound != null ? 0 : (s.ox || 0), oz = s.bound != null ? 0 : (s.oz || 0);
    const lim = (s.bound ?? s.size / 2) - 0.4;
    const x = clamp(world.x, ox - lim, ox + lim), z = clamp(world.z, oz - lim, oz + lim);
    const p = new THREE.Vector3(x, this.sand.heightAt(x, z), z);
    p.order = true;
    this.orders.push(p);
    if (this.orders.length > MAX_TAPS) this.orders.shift();
    this.idle = 0; this.litFor = 0; this.quiet = false;
    if (this.state === 'asleep' || this.state === 'sleeping') this.wake();
    else if (this.state === 'ready') this.nextOrder();
    return true;
  }
  workArea() { return false; }   // a painted stroke is its job where the finger lifts (input.js: command there)
  // a tap with the crane picked (input.js): just swing the hook over there, nothing picked up or set down
  goTo(world) {
    if (this.parked) return false;
    const s = this.sand, ox = s.bound != null ? 0 : (s.ox || 0), oz = s.bound != null ? 0 : (s.oz || 0);
    const lim = (s.bound ?? s.size / 2) - 0.4;
    const x = clamp(world.x, ox - lim, ox + lim), z = clamp(world.z, oz - lim, oz + lim);
    const p = new THREE.Vector3(x, this.sand.heightAt(x, z), z);
    p.order = true; p.go = true;
    this.orders = this.orders.filter((o) => !o.go);
    this.idle = 0; this.litFor = 0; this.quiet = false;
    // swinging over to an earlier tap's spot: turn to this one straight away (a newer tap never waits behind an older)
    if (this.state === 'working' && this.task && this.task.go) { this.startTask(p); return true; }
    this.orders.unshift(p);   // busy lifting or setting down: this is the next thing it does
    if (this.state === 'asleep' || this.state === 'sleeping') this.wake();
    else if (this.state === 'ready') this.nextOrder();
    return true;
  }
  cancelOrders() { this.orders.length = 0; }
  stopNow() {
    this.cancelOrders(); this.parkWanted = false;
    if (this.state === 'asleep' || this.state === 'sleeping' || this.state === 'waking') return;
    if (this.held && this.attach < 1) this.attach = 1;
    this.task = null; this.phase = null; this.target = null;
    this.brakeT = 2.5; this.limits();
    this.halt();
    this.state = 'ready'; this.idle = 0; this.litFor = 0;
  }
  park() {
    this.parkWanted = true;
    this.cancelOrders();
    if (this.state === 'asleep') { this.parked = true; return; }
    if (this.state === 'ready' || this.state === 'waking') this.sleep();
  }
  unpark() { this.parked = false; this.parkWanted = false; }
  nextOrder() {
    if (!this.orders.length) return false;
    this.startTask(this.orders.shift());
    return true;
  }
  // brake every axis to a gentle stop where it is
  halt() {
    this.slew.goal = brakeAt(this.slew, true);
    this.reach.goal = clamp(brakeAt(this.reach), R_MIN, R_MAX);
    this.cable.goal = clamp(brakeAt(this.cable), L_MIN, this.cableFor(-1e9));
  }

  // ---------------- orders ----------------
  holding() { return this.held && this.held.st === 'held' ? this.held : null; }
  // the flatbed truck calls (vehicles.js): lift `prop` (or whatever is already on the hook) onto its deck
  loadOnto(m, prop) {
    if (this.parked || this.parkWanted || !m) return false;
    if (!this.holding()) {
      if (!prop || prop.st !== 'out') return false;
      const p = new THREE.Vector3(prop.x, prop.y, prop.z); p.order = true; p.pick = prop; p.forTruck = m;
      this.orders.push(p);
    }
    const d = new THREE.Vector3(m.root.position.x, m.root.position.y, m.root.position.z); d.order = true; d.onto = m;
    this.orders.push(d);
    this.idle = 0; this.litFor = 0; this.quiet = false;
    if (this.state === 'asleep' || this.state === 'sleeping') this.wake();
    else if (this.state === 'ready') this.nextOrder();
    return true;
  }
  loadingFor(m) {
    const T = this.task;
    if (T && (T.onto === m || T.forTruck === m)) return true;
    return this.orders.some((o) => o.onto === m || o.forTruck === m);
  }
  // the truck was sent off or stopped: what it asked for is forgotten (a thing already on the hook stays there)
  forget(m) {
    for (let i = this.orders.length - 1; i >= 0; i--) if (this.orders[i].onto === m || this.orders[i].forTruck === m) this.orders.splice(i, 1);
    const T = this.task;
    if (T && T.forTruck === m) T.forTruck = null;
    if (T && T.onto === m) { T.onto = null; if (T.drop) { this.dropSpot(T); this.phase = 'up'; this.t = 0; } }
  }
  // a flatbed whose deck is right beside (x, z), with room for what the hook holds
  deckNear(x, z) {
    const t = this.holding();
    if (!t) return null;
    for (const m of this.fleet) {
      if (typeof m.deckSpot !== 'function' || m.parked) continue;
      const c = m.local(0, -0.6);
      if (Math.hypot(c.x - x, c.z - z) < 2.3 && m.deckSpot(t)) return m;
    }
    return null;
  }
  startTask(p) {
    if (p.onto && !this.holding()) { this.target = null; this.jobDone(); return; }   // nothing came up to load
    this.target = p;
    this.state = 'working'; this.t = 0; this.idle = 0;
    const T = this.task = { x: p.x, z: p.z, drop: !p.go && !!this.holding(), prop: null, tries: 0, onto: null, forTruck: p.forTruck || null, go: !!p.go };
    if (!T.drop && !T.go && this.props) {
      const t = p.pick && p.pick.st === 'out' ? p.pick : this.props.hookable(p.x, p.z, HOOK_R);
      if (t && Math.hypot(t.x - this.root.position.x, t.z - this.root.position.z) < R_MAX + 0.8) T.prop = t;
    }
    // set down on a flatbed's deck: the truck asked, or the tap was right beside its deck
    if (T.drop) T.onto = p.onto || this.deckNear(p.x, p.z);
    if (T.drop) this.dropSpot(T);
    this.phase = 'up';
  }
  // where to set the load down: within reach, inside the sandbox and not on top of a machine (then right beside it)
  dropSpot(T) {
    if (T.onto) {
      const q = T.onto.deckSpot(this.holding());
      if (q) { T.dx = q.x; T.dz = q.z; T.dy = q.y; return; }
      T.onto = null;   // no room after all: set it down on the sand
    }
    const t = this.holding(), s = this.sand, P = this.props;
    const ox = s.bound != null ? 0 : (s.ox || 0), oz = s.bound != null ? 0 : (s.oz || 0);
    const r = t ? t.spec.r : 0.5, lim = (s.bound ?? s.size / 2) - r - 0.2;
    let x = T.x, z = T.z;
    for (let k = 0; k < 4; k++) {
      [x, z] = this.reachable(x, z);
      x = clamp(x, ox - lim, ox + lim); z = clamp(z, oz - lim, oz + lim);
      if (!P || !P.clearance) break;
      const c = P.clearance(x, z, _dir) - (r * 0.6 + 0.35);
      if (c >= 0) break;
      x += _dir[0] * (-c + 0.05); z += _dir[1] * (-c + 0.05);
    }
    T.dx = x; T.dz = z;
  }
  // for the mouse cursor (input.js): over (x, z), 'hook' when there is something there the hook can pick up, 'far'
  // when the hook can't reach it, otherwise null (a tap there only swings the hook over, or sets down what it holds)
  hookHint(x, z) {
    const p = this.root.position, d = Math.hypot(x - p.x, z - p.z);
    if (d > R_MAX + 0.8) return 'far';
    if (this.holding() || !this.props || !this.props.hookable) return null;
    const t = this.props.hookable(x, z, HOOK_R);
    return t && Math.hypot(t.x - p.x, t.z - p.z) < R_MAX + 0.8 ? 'hook' : null;
  }
  // the nearest point the hook can reach
  reachable(x, z) {
    const p = this.root.position, dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz);
    if (d < 1e-4) return [p.x + Math.sin(this.slew.x) * R_MIN, p.z + Math.cos(this.slew.x) * R_MIN];
    const r = clamp(d, R_MIN, R_MAX);
    return [p.x + dx / d * r, p.z + dz / d * r];
  }
  // aim the jib and trolley at a point
  aimAt(x, z) {
    const [qx, qz] = this.reachable(x, z), p = this.root.position;
    this.slew.goal = Math.atan2(qx - p.x, qz - p.z);
    this.reach.goal = Math.hypot(qx - p.x, qz - p.z);
  }
  // calm speeds: the jib swings slower the further out the trolley is, so the hook never races across the sand
  limits() {
    const r = Math.max(4, this.reach.x), k = this.brakeT > 0 ? 1.8 : 1;   // the stop sign brakes a little firmer
    this.slew.vmax = Math.min(0.5, 6 / r);
    this.slew.acc = Math.min(0.24, 0.95 / r) * k;
    this.reach.acc = 0.95 * k;
  }
  settled(o, tol) { return Math.abs(o.goal - o.x) < tol && Math.abs(o.v) < 0.02; }
  travelCable() {
    // high enough to clear the machines, and never lower than a little over the sand under the hook
    const t = this.holding(), hang = t ? STRAP + t.spec.h : 0;
    const [x, z] = this.trolleyXZ();
    const g = this.sand.inside(x, z) ? this.sand.surfaceAt(x, z) : this.root.position.y;
    return Math.min(this.cableFor(this.root.position.y + TRAVEL), this.cableFor(g + hang + 2.9));
  }

  runTask(dt) {
    const T = this.task;
    if (!T) { this.jobDone(); return; }
    this.t += dt;
    const P = this.props;
    if (T.prop && T.prop.st !== 'out') T.prop = null;   // somebody else got it, or the sand covered it
    switch (this.phase) {
      case 'up': {
        this.cable.goal = this.travelCable();
        if (this.cable.x <= this.cable.goal + 0.45) { this.phase = 'move'; this.t = 0; }
        break;
      }
      case 'move': {
        this.cable.goal = this.travelCable();
        if (T.drop) this.aimAt(T.dx, T.dz);
        else if (T.prop) this.aimAt(T.prop.x, T.prop.z);
        else this.aimAt(T.x, T.z);
        if (this.cable.x <= this.cable.goal + 0.45 || this.t > 30) {
          // the hook starts down as the trolley comes in to the last stretch (it finishes lining up on the way)
          const [gx, gz] = this.trolleyXZ(this.slew.goal, this.reach.goal, _dir), ax = gx, az = gz;
          const [cx, cz] = this.trolleyXZ();
          if (Math.hypot(ax - cx, az - cz) < 1.4 || this.t > 40) {
            if (T.go) { if (this.settled(this.slew, 0.02) || this.t > 40) this.jobDone(); break; }   // a move: the hook is there
            if (T.drop) {
              // a machine may have parked on the spot meanwhile: set down beside it instead
              const ox = T.dx, oz = T.dz;
              this.dropSpot(T);
              if (Math.hypot(T.dx - ox, T.dz - oz) > 0.3 && (T.tries++ < 3)) break;
            }
            this.phase = 'down'; this.t = 0;
          }
        }
        break;
      }
      case 'down': {
        const t = this.holding();
        const [x, z] = this.trolleyXZ();
        let want;
        if (t && T.onto) want = Math.max(T.dy, this.surfaceUnder(x, z, t.spec.r * 0.5)) + STRAP + t.spec.h + 0.03;   // onto the deck
        else if (t) want = this.surfaceUnder(x, z, t.spec.r * 0.5) + STRAP + t.spec.h + 0.03;
        else if (T.prop) want = T.prop.y + T.prop.spec.h + STRAP;
        else want = this.surfaceUnder(x, z, 0.3) + 0.9;
        this.cable.vmax = 1.8;
        this.cable.goal = this.cableFor(want);
        if (T.drop) this.aimAt(T.dx, T.dz);
        else if (T.prop) this.aimAt(T.prop.x, T.prop.z);   // (a floating duck drifts)
        const tol = 0.05 / Math.max(3, this.reach.x);
        if ((this.settled(this.cable, 0.02) && this.settled(this.slew, tol) && this.settled(this.reach, 0.05)) || this.t > 14) { this.phase = 'settle'; this.t = 0; }
        break;
      }
      case 'settle': {
        // the operator waits for the sway to die down before hooking on or letting go
        const L = this.cable.x + HB, off = Math.hypot(this.sw.ax, this.sw.az) * L;
        if (off > 0.08 && this.t < 2.5) break;
        const t = this.holding();
        if (t) {
          // onto a flatbed's deck: it rides from now on (if the truck has gone, go round again to the sand)
          if (T.onto && !T.onto.takeProp(t)) { T.onto = null; this.dropSpot(T); this.phase = 'up'; this.t = 0; break; }
          this.held = null; this.attach = 0;
          this.sling.visible = false;
          if (P && !T.onto) P.release(t);
          if (this.voice) this.voice.thump(!!t.spec.heavy);
        } else {
          let prop = T.prop;
          if (!prop && P && T.tries < 2) {
            // nothing chosen: anything lying close under the hook?
            const h = this.hookWorld();
            const near = P.hookable(h.x, h.z, HOOK_R);
            if (near) { T.prop = near; T.tries++; this.phase = 'move'; this.t = 0; break; }
          }
          if (prop) {
            P.hold(prop);
            this.held = prop; this.attach = 0;
            this.attachFrom.set(prop.x, prop.y, prop.z);
            prop.yawOff = wrapAngle(prop.yaw - this.slew.x);
            this.sling.visible = true;
            if (this.voice) this.voice.clink();
          }
        }
        this.phase = 'after'; this.t = 0;
        break;
      }
      case 'after':
        if (this.t > 0.55) { this.phase = 'rise'; this.t = 0; }
        break;
      case 'rise': {
        this.cable.vmax = 1.5;   // a loaded lift goes gently
        this.cable.goal = this.travelCable();
        // with another tap waiting it goes straight on (that order starts by lifting anyway)
        if (this.orders.length || this.settled(this.cable, 0.03) || this.t > 12) { this.cable.vmax = 2.0; this.jobDone(); }
        break;
      }
      default: this.jobDone();
    }
  }
  // the highest of the sand or water under a small patch (so a load is set down on top of a bump, not into it)
  surfaceUnder(x, z, r) {
    const s = this.sand;
    if (!s.inside(x, z)) return this.root.position.y;
    let h = s.surfaceAt(x, z);
    if (r > 0.05) for (const [a, b] of [[r, 0], [-r, 0], [0, r], [0, -r]]) if (s.inside(x + a, z + b)) h = Math.max(h, s.surfaceAt(x + a, z + b));
    return h;
  }
  jobDone() {
    this.task = null; this.phase = null; this.target = null;
    this.cable.vmax = 2.0;
    if (this.parkWanted) { this.sleep(); return; }
    if (this.orders.length) { this.nextOrder(); return; }
    this.state = 'ready'; this.idle = 0; this.litFor = 0;
  }

  // ---------------- every frame ----------------
  update(dt, time) {
    dt = Math.min(dt, 0.05);
    // the base rests on the sand: a few times a second, see whether the sand under it moved
    let moved = false;
    if ((this.groundT -= dt) <= 0) {
      this.groundT = 0.5;
      const g = this.baseGround();
      if (Math.abs(g - this.root.position.y) > 0.01) { this.root.position.y = g; moved = true; }
    }
    if (this.quiet && !moved) {
      // standing still with the beacon off and nothing swaying: costs nothing (only the sleep clock runs)
      if (this.state === 'ready') {
        this.idle += dt;
        if (this.orders.length) { this.quiet = false; this.nextOrder(); }
        else if (this.idle > SLEEP_AFTER || this.parkWanted) this.sleep();
        else return false;
        this.quiet = false;
      } else if (this.state === 'asleep') return false;
      else this.quiet = false;
    }
    switch (this.state) {
      case 'waking':
        this.t += dt;
        if (this.t > 1.0) {
          this.state = 'ready'; this.idle = 0; this.litFor = 0;
          if (this.parkWanted) this.sleep();
          else if (this.orders.length) this.nextOrder();
        }
        break;
      case 'ready':
        this.idle += dt; this.litFor += dt;
        if (this.orders.length) this.nextOrder();
        else if (this.idle > SLEEP_AFTER || this.parkWanted) this.sleep();
        break;
      case 'sleeping':
        this.t += dt;
        if (this.t > 1.2) { this.state = 'asleep'; if (this.parkWanted) this.parked = true; }
        break;
      case 'working':
        this.runTask(dt);
        break;
    }
    if (this.held && this.held.st !== 'held') { this.held = null; this.sling.visible = false; }   // the sandbox was raked smooth
    const running = this.state === 'working' || this.state === 'waking' || this.state === 'ready';
    // the jib, the trolley and the cable
    if (this.brakeT > 0) this.brakeT -= dt;
    this.limits();
    let busy = moved;
    const was = [this.slew.x, this.reach.x, this.cable.x];
    if (running || this.state === 'sleeping') {
      busy = axis(this.slew, dt, true) || busy;
      busy = axis(this.reach, dt) || busy;
      busy = axis(this.cable, dt) || busy;
    }
    const sway = this.swing(dt);
    busy = sway || busy;
    if (this.attach < 1 && this.held) { this.attach = Math.min(1, this.attach + dt / 0.35); busy = true; }
    this.pose(dt);
    // sounds: a motor whine for the swing and the trolley, the winch ticking for the cable
    if (this.voice) {
      const tip = Math.abs(this.slew.v) * Math.max(3, this.reach.x) / 4 + Math.abs(this.reach.v) / 3;
      this.voice.setMotion(running ? Math.min(1, tip) : 0, running ? Math.min(1, Math.abs(this.cable.v) / 1.4) : 0);
    }
    // the beacon turns while the crane works, and for a little while after
    const lit = running && (this.state !== 'ready' || this.litFor < LIGHTS_FOR || this.orders.length > 0);
    this.lights += ((lit ? 1 : 0) - this.lights) * Math.min(1, dt * 2.2);
    if (!lit && this.lights < 0.01) this.lights = 0;
    const bb = this.beacon.update(dt, time, this.lights);
    busy = busy || bb || this.state === 'waking' || this.state === 'sleeping' || this.state === 'working' || (this.state === 'ready' && this.orders.length > 0);
    if (was[0] !== this.slew.x || was[1] !== this.reach.x || was[2] !== this.cable.x) busy = true;
    this.quiet = !busy && (this.state === 'ready' || this.state === 'asleep');
    if (this.quiet && this.voice) this.voice.setMotion(0, 0);
    return busy;
  }

  // the hook (and what it carries) swings like a pendulum when the trolley speeds up, slows down or the jib turns
  swing(dt) {
    const S = this.sw;
    const a = this.slew.x, r = this.reach.x, sa = Math.sin(a), ca = Math.cos(a);
    const vx = this.reach.v * sa + r * this.slew.v * ca, vz = this.reach.v * ca - r * this.slew.v * sa;
    // (the axes speed up and slow down smoothly, so this stays small; capped all the same)
    const Ax = clamp((vx - this.pv[0]) / Math.max(dt, 1e-3), -1.2, 1.2), Az = clamp((vz - this.pv[1]) / Math.max(dt, 1e-3), -1.2, 1.2);
    this.pv[0] = vx; this.pv[1] = vz;
    const t = this.holding();
    const Lp = this.cable.x + HB * 0.7 + (t ? STRAP + t.spec.h * 0.5 : 0);
    const k = 9.8 / Lp, c = t ? 1.5 : 1.7;
    const quietNow = Math.abs(Ax) < 1e-4 && Math.abs(Az) < 1e-4 && Math.abs(S.ax) < 4e-4 && Math.abs(S.az) < 4e-4 && Math.abs(S.wx) < 4e-4 && Math.abs(S.wz) < 4e-4;
    if (quietNow) { S.ax = S.az = S.wx = S.wz = 0; return false; }
    const n = dt > 0.02 ? 2 : 1, h = dt / n;
    for (let i = 0; i < n; i++) {
      S.wx += (-k * S.ax - Ax / Lp - c * S.wx) * h; S.ax += S.wx * h;
      S.wz += (-k * S.az - Az / Lp - c * S.wz) * h; S.az += S.wz * h;
    }
    S.ax = clamp(S.ax, -0.32, 0.32); S.az = clamp(S.az, -0.32, 0.32);
    return true;
  }

  pose() {
    const a = this.slew.x, r = this.reach.x, L = this.cable.x;
    this.top.rotation.y = a;
    this.trolley.position.z = r;
    this.pivot.position.set(Math.sin(a) * r, SHEAVE, Math.cos(a) * r);
    this.pivot.rotation.set(-this.sw.az, 0, this.sw.ax);
    this.yawG.rotation.y = a;
    this.cableMesh.scale.y = L;
    this.block.position.y = -L;
    const t = this.holding();
    if (t) {
      // the load hangs under the hook, turning with the jib and swaying with the cable
      t.yaw = a + (t.yawOff || 0);
      this.swingQuat(_q);
      _b.set(0, -(L + HB + STRAP + t.spec.h), 0).applyQuaternion(_q);
      const [x, z] = this.trolleyXZ();
      _b.x += x; _b.z += z; _b.y += this.root.position.y + SHEAVE;
      _q2.setFromAxisAngle(UP, t.yaw);
      if (this.attach < 1) {
        const e = ease(this.attach);
        _b.lerpVectors(this.attachFrom, _b, e);
        t.obj.quaternion.slerp(_q.multiply(_q2), e);
      } else t.obj.quaternion.copy(_q.multiply(_q2));
      t.x = _b.x; t.y = _b.y; t.z = _b.z;
      t.obj.position.copy(_b);
    }
  }
}
