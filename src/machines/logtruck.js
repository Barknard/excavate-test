import * as THREE from 'three';
import { toon } from '../toon.js';
import * as D from '../detail.js';
import * as FD from '../fleetdetail.js';
import { inArea } from '../region.js';
import { pileSlots, pileAxes, showAuto } from '../teamup.js';
import { TRUCK_COMMON, TruckBase, truckChassis, truckWheels } from './truckbase.js';
import { BK, CB, CH, DK, GR, GRN, GRND, OR, Ram, ST, Y, YD, box, cyl, lampMarker, tailMarkers, marker, pin, poseStep, propsOf, rbox, rod, solve2, sphere, torus, tube, wrapAngle, HEFT } from './kit.js';
import { AX_X, AX_Y, _fq, _fq2 } from './flatbed.js';
import { anyNear, liftFor } from '../hull.js';
import { askAside } from '../contact.js';
import { ringPoints, edgePoints, holdArm } from '../armclip.js';

// ------------------------------------------------------------------ log truck
// A green truck with a log bunk (two bolsters with tall stakes) and a knuckle-boom crane behind the cab. A tap by
// logs or sticks: it parks beside each one, its grapple picks it up and lays it on the bunk (up to five). A tap away
// from any wood (or its job ring's Dump) with a load on: it parks beside that spot and the grapple lays the load down
// there in a neat little fan. Its own grapple does all the lifting (no tower crane needed).
// row 106: what standing turned away from a log, or where its body would be blocked, adds to a stand spot's cost (standBy)
const STAND_TURN = 2, STAND_BLOCKED = 20;
const LT = { COLZ: 0.62, COLY: 1.06, PIVY: 0.72, L1: 1.45, L2: 1.45, HANG: 0.46, BUNK_Y: 0.95, BUNK_Z: -0.85, SIDE: 2.05, NEAR: 3.0,
  // a deck place the jaws miss by more than LAY_MISS: a machine within LAY_ASK of it is asked to move over (the crane
  // waits up to LAY_WAIT s), then the truck parks beside it again; after LAY_TRIES goes the log is laid where it hangs
  LAY_MISS: 0.7, LAY_ASK: 4.5, LAY_WAIT: 8, LAY_TRIES: 3,
  // standing still before a log goes down: no move over STILL_MOVE m for STILL_FRAMES frames (waits LAY_SETTLE_MAX s at most)
  STILL_MOVE: 0.004, STILL_FRAMES: 8, LAY_SETTLE_MAX: 3 };
const LT_SLOTS = [[-0.46, 0], [0, 0], [0.46, 0], [-0.23, 0.33], [0.23, 0.33]];
const LT_BOLSTERS = [-0.3, -1.4];
const LT_WOOD = ['log', 'stick', 'branch'];
const LT_CHAIN = {};          // the chains' shared geometry and paint (made with the first log truck)
const LT_STAGE = 1.0;         // how near a staging spot is near enough
const LOGT = {
  ...TRUCK_COMMON, kind: 'logtruck', label: 'Log Truck', action: 'logs', speed: 2.0, capacity: 0, helps: false,
  halfSize: { x: 1.14, y: 3.0, z: 2.33 },
  voice: { pitch: 0.8, gain: 0.48, kind: 'big' },
  hits: [...TRUCK_COMMON.hits, [0, 2.2, 0.62]],
  bed: [0, 1.1, -0.85],
};
export const _lp = new THREE.Vector3();
// how far the crane's booms (slew, main boom angle a1, outer boom angle s) reach into the truck's own cab, in the
// truck's frame: the cab is x 0.875 each way, y 0.57 to 1.93, z 1.025 to 2.075 (truckChassis), widened by a boom's half
// thickness and its mirrors
const CAB = { x: 1.0, y0: 0.5, y1: 2.04, z0: 0.92, z1: 2.18 };
function cabCut(slew, a1, s) {
  const sx = Math.sin(slew), cz = Math.cos(slew), y0 = LT.COLY + LT.PIVY;
  let worst = 0;
  for (let k = 1; k <= 16; k++) {
    const t = k <= 8 ? k / 8 : (k - 8) / 8;
    const h = k <= 8 ? LT.L1 * t * Math.cos(a1) : LT.L1 * Math.cos(a1) + LT.L2 * t * Math.cos(s);
    const y = y0 + (k <= 8 ? LT.L1 * t * Math.sin(a1) : LT.L1 * Math.sin(a1) + LT.L2 * t * Math.sin(s));
    const x = h * sx, z = LT.COLZ + h * cz;
    if (Math.abs(x) < CAB.x && y > CAB.y0 && y < CAB.y1 && z > CAB.z0 && z < CAB.z1) worst = Math.max(worst, Math.min(CAB.y1 - y, CAB.x - Math.abs(x), z - CAB.z0));
  }
  return worst;
}
export class LogTruck extends TruckBase {
  static SPEC = LOGT;
  constructor(o) {
    super(o, LOGT);
    this.pose = this.rest();
    this.applyCrane();
  }
  rest() { return { slew: Math.PI, r: 1.3, y: 0.62, yaw: Math.PI / 2, open: 0.3 }; }

  static buildTemplate() {
    const root = new THREE.Group();
    const b = new CB();
    const c = truckChassis(b, GRN);
    FD.truck(b, 5);
    // the bunk: rails along the frame, two bolsters with tall orange stakes in pockets, little chain hooks
    for (const sx of [-1, 1]) b.add(box(0.1, 0.1, 2.5), DK, sx * 0.62, 0.77, -0.9);
    for (const z of LT_BOLSTERS) {
      b.add(rbox(2.02, 0.14, 0.22, 0.03), GR, 0, 0.88, z);
      for (const sx of [-1, 1]) {
        b.add(box(0.17, 0.24, 0.17), DK, sx * 0.95, 0.9, z, 0, 0, 0, false);
        b.add(rbox(0.1, 1.05, 0.1, 0.03), OR, sx * 0.97, 1.48, z, 0, 0, -sx * 0.05);
        b.add(cyl(0.07, 0.06, 10), DK, sx * 1.0, 2.01, z, 0, 0, -sx * 0.05);
        b.add(torus(0.045, 0.012, 10, 4), CH, sx * 1.04, 0.8, z, 0, Math.PI / 2, 0, false);
        D.stripe(b, sx * 1.025, 1.75, z, 0.1, 'x', 'z');
      }
      D.boltLine(b, [-0.8, 0.95, z + 0.11], [0.8, 0.95, z + 0.11], 5, 'z', 0.8);
    }
    // a low headboard between the crane and the bunk, and a rear bumper beam
    for (const sx of [-1, 1]) b.add(box(0.08, 0.72, 0.08), GRN, sx * 0.85, 1.12, 0.18);
    b.add(box(1.78, 0.08, 0.08), GRN, 0, 1.46, 0.18);
    for (let k = -2; k <= 2; k++) b.add(box(0.03, 0.62, 0.03), DK, k * 0.3, 1.12, 0.18, 0, 0, 0, false);
    // the crane's pedestal with folded outrigger legs
    b.add(rbox(0.72, 0.3, 0.6, 0.05), DK, 0, 0.86, LT.COLZ);
    b.add(cyl(0.3, 0.06, 18), BK, 0, 1.03, LT.COLZ);
    b.add(rbox(2.1, 0.15, 0.18, 0.04), Y, 0, 0.76, LT.COLZ - 0.28);
    for (const sx of [-1, 1]) {
      b.add(rbox(0.13, 0.42, 0.13, 0.03), Y, sx * 1.0, 0.52, LT.COLZ - 0.28);
      b.add(box(0.24, 0.04, 0.24), DK, sx * 1.0, 0.3, LT.COLZ - 0.28);
      b.add(cyl(0.03, 0.3, 8), ST, sx * 0.94, 0.55, LT.COLZ - 0.2, 0, 0, 0, false);
      D.warn(b, sx * 1.07, 0.6, LT.COLZ - 0.28, sx > 0 ? 'x' : '-x', 0.1);
    }
    b.build(root);
    marker(root, 'beaconAt', -0.55, c.roofY, 1.25);
    marker(root, 'exhaustAt', ...c.ex);
    lampMarker(root, 0, c.l0); lampMarker(root, 1, c.l1); tailMarkers(root, c.tail);
    truckWheels(root);

    // the knuckle-boom crane: a turning column, the main boom and the outer boom, and the grapple on its rotator
    const base = new THREE.Group(); base.name = 'kbase';
    base.position.set(0, LT.COLY, LT.COLZ);
    const slew = new THREE.Group(); slew.name = 'kslew';
    const sl = new CB();
    sl.add(cyl(0.24, 0.14, 16), DK, 0, 0.07, 0);
    sl.add(cyl(0.13, LT.PIVY, 14), GRN, 0, LT.PIVY / 2, 0);
    sl.add(rbox(0.3, 0.26, 0.34, 0.05), GRN, 0, LT.PIVY, 0);
    sl.add(pin(0.06, 0.38), ST, 0, LT.PIVY, 0);
    sl.add(box(0.12, 0.14, 0.12), DK, 0, LT.PIVY - 0.42, 0.14);                  // ram lug
    for (const sx of [-1, 1]) sl.add(cyl(0.012, 0.22, 6), BK, sx * 0.08, 0.3, -0.15, 0.3, 0, 0, false);   // two little levers
    D.hose(sl, [[0.1, 0.1, -0.1], [0.14, 0.4, -0.1], [0.1, LT.PIVY - 0.1, -0.05]], 0.018);
    sl.build(slew);
    base.add(slew);
    const boom = new THREE.Group(); boom.name = 'kboom';
    boom.position.set(0, LT.PIVY, 0);
    const bm = new CB();
    bm.add(rbox(0.17, 0.19, LT.L1 + 0.22, 0.04), GRN, 0, 0, LT.L1 / 2);
    bm.add(box(0.12, 0.05, LT.L1 - 0.3), GRND, 0, 0.1, LT.L1 / 2, 0, 0, 0, false);
    bm.add(pin(0.05, 0.26), ST, 0, 0, LT.L1);
    bm.add(box(0.1, 0.12, 0.1), DK, 0, 0.14, 0.35);                             // outer ram lug
    D.hose(bm, [[0.1, 0.05, 0.05], [0.11, 0.08, LT.L1 * 0.5], [0.1, 0.02, LT.L1 - 0.05]], 0.016);
    D.hose(bm, [[-0.1, 0.05, 0.05], [-0.11, 0.08, LT.L1 * 0.5], [-0.1, 0.02, LT.L1 - 0.05]], 0.016);
    D.number(bm, 5, 0.088, 0, LT.L1 * 0.45, 'x', 0.5);
    bm.build(boom);
    slew.add(boom);
    const jib = new THREE.Group(); jib.name = 'kjib';
    jib.position.set(0, 0, LT.L1);
    const jb = new CB();
    jb.add(rbox(0.14, 0.16, LT.L2 - 0.3, 0.035), GRN, 0, 0, (LT.L2 - 0.3) / 2);
    jb.add(box(0.1, 0.11, 0.42), ST, 0, 0, LT.L2 - 0.22);                         // telescope section
    jb.add(box(0.12, 0.13, 0.1), DK, 0, 0.12, -0.16);                            // ram lug behind the knuckle
    jb.add(pin(0.045, 0.2), ST, 0, 0, LT.L2);
    jb.add(rbox(0.16, 0.06, 0.16, 0.02), DK, 0, -0.06, LT.L2);
    D.hose(jb, [[0.08, 0.04, 0.0], [0.08, 0.05, LT.L2 - 0.4]], 0.014);
    jb.build(jib);
    boom.add(jib);
    // the grapple: hung on the outer boom's tip (placed each frame), a rotator, the hub and two curved jaws
    const grab = new THREE.Group(); grab.name = 'kgrab';
    const gb = new CB();
    gb.add(sphere(0.05, 8, 6), DK, 0, 0, 0);
    gb.add(box(0.05, 0.1, 0.05), DK, 0, -0.06, 0);
    gb.add(cyl(0.07, 0.1, 12), BK, 0, -0.12, 0);
    gb.add(rbox(0.36, 0.1, 0.16, 0.03), DK, 0, -0.21, 0);
    for (const sz of [-1, 1]) gb.add(rod(0.03, 0.4, 8).rotateY(Math.PI / 2), ST, 0, -0.22, sz * 0.05, 0, 0, 0, false);
    gb.build(grab);
    for (let k = 0; k < 2; k++) {
      const sz = k ? -1 : 1;
      const j = new THREE.Group(); j.name = 'kjaw' + k;
      j.position.set(0, -0.22, sz * 0.05);
      const jw = new CB();
      for (const tx of [-0.13, 0.13]) jw.add(tube([[tx, 0, 0], [tx, -0.13, sz * 0.17], [tx, -0.3, sz * 0.15], [tx, -0.42, sz * 0.02]], 0.026, 10), Y);
      jw.add(box(0.3, 0.045, 0.045), YD, 0, -0.13, sz * 0.17);
      jw.add(box(0.3, 0.035, 0.035), YD, 0, -0.3, sz * 0.15, 0, 0, 0, false);
      jw.build(j, { thickness: 0.012 });
      grab.add(j);
    }
    slew.add(grab);
    root.add(base);
    return root;
  }

  rigMore() {
    this.kbase = this.part('kbase'); this.kslew = this.part('kslew'); this.kboom = this.part('kboom'); this.kjib = this.part('kjib'); this.kgrab = this.part('kgrab');
    this.jaws = [this.part('kjaw0'), this.part('kjaw1')];
    this.mainRam = new Ram(this.kslew, 0.055, 0.5, GRN);
    this.jibRam = new Ram(this.kboom, 0.045, 0.45, GRN);
    this.r1 = new THREE.Vector3(); this.r2 = new THREE.Vector3();
    this.cargo = []; this.cargoW = 0; this.held = null;
    // a full load is chained down (two chains over the logs, a yellow binder on each): the picture of "full"
    if (!LT_CHAIN.geo) { LT_CHAIN.geo = new THREE.TorusGeometry(0.97, 0.032, 6, 20, Math.PI); LT_CHAIN.bind = new THREE.BoxGeometry(0.1, 0.16, 0.12); LT_CHAIN.m = toon(0x4a4e55); LT_CHAIN.y = toon(Y); }
    this.chains = new THREE.Group(); this.chains.visible = false;
    for (const dz of [0.38, -0.42]) {
      const c = new THREE.Mesh(LT_CHAIN.geo, LT_CHAIN.m);
      c.position.set(0, LT.BUNK_Y - 0.04, LT.BUNK_Z + dz); c.scale.set(1, 0.82, 1);
      const k = new THREE.Mesh(LT_CHAIN.bind, LT_CHAIN.y);
      k.position.set(0.86, LT.BUNK_Y + 0.42, LT.BUNK_Z + dz);
      this.chains.add(c, k);
    }
    this.root.add(this.chains);
  }
  get logCap() { return LT_SLOTS.length; }
  isFull() { return this.cargo.length >= LT_SLOTS.length; }
  // the chains go on with a little cinch and a clink when the bunk is full, and come off when the unloading starts
  chainUp() {
    const full = this.isFull() && !this.held;
    if (full === this.chains.visible) return;
    this.chains.visible = full;
    if (full) {
      this.chains.scale.set(1.25, 1.25, 1);
      this.cinch = 0.35;
      this.shake = Math.max(this.shake, 0.25);
      if (this.audio && this.audio.bonk) this.audio.bonk(0.22, 1.7);
    }
  }
  // the crane's pose: slew (radians, 0 = forward over the cab), r, y (the grapple's hanging pin from the boom's foot:
  // out and up), yaw (the grapple's turn, truck frame), open (0 shut .. 1 wide)
  applyCrane() {
    const p = this.pose;
    if (!p || !this.kslew) return;
    this.kslew.rotation.y = p.slew;
    let [a1, s] = solve2(p.r, p.y, LT.L1, LT.L2);
    // reaching low in front, the booms would cut through the truck's own cab (whose roof stands higher than the boom's
    // foot): the main boom comes up until both booms clear the cab, and the outer boom aims down at the spot from there
    if (Math.cos(p.slew) > -0.2 && cabCut(p.slew, a1, s) > 0) {
      for (let b = a1 + 0.04; b < 1.45; b += 0.04) {
        const s2 = Math.atan2(p.y - LT.L1 * Math.sin(b), p.r - LT.L1 * Math.cos(b));
        if (cabCut(p.slew, b, s2) <= 0) { a1 = b; s = s2; break; }
      }
    }
    this.kboom.rotation.x = -a1;
    this.kjib.rotation.x = -(s - a1);
    this.kgrab.position.set(0, LT.PIVY + LT.L1 * Math.sin(a1) + LT.L2 * Math.sin(s), LT.L1 * Math.cos(a1) + LT.L2 * Math.cos(s));
    this.kgrab.rotation.y = wrapAngle(p.yaw - p.slew);
    this.jaws[0].rotation.x = -0.55 * p.open;
    this.jaws[1].rotation.x = 0.55 * p.open;
    // the rams follow their lugs: column to main boom, main boom to the outer boom's knuckle
    const A = this.r1, B = this.r2;
    A.set(0, LT.PIVY - 0.42, 0.14);
    B.set(0, -0.12, 0.62).applyAxisAngle(AX_X, -a1); B.y += LT.PIVY;
    this.mainRam.set(A, B);
    A.set(0, 0.14, 0.35);
    B.set(0, 0.12, -0.16).applyAxisAngle(AX_X, -(s - a1)); B.z += LT.L1;
    this.jibRam.set(A, B);
  }
  // the grapple and the outer boom never move further into another machine (row 66: it reached down beside a feller
  // buncher and into its house): when the new pose would put them deeper in than the last one, the crane holds the last
  animateMore() {
    this.applyCrane();
    const st = this._clipHold || (this._clipHold = { ok: null, d: 0 });
    if (!this.fleet || !anyNear(this, 9)) { st.ok = null; st.d = 0; return; }
    const P = this._clipPts || (this._clipPts = [ringPoints(this.kgrab), edgePoints(this.kjib, new Set(), 0.4)]);
    this.kbase.updateMatrixWorld(true);
    const q = this.pose, d = Math.max(liftFor(this, this.kgrab, P[0], 0.05), liftFor(this, this.kjib, P[1], 0.05));
    const keep = holdArm(st, d, [q.slew, q.r, q.y]);
    if (keep) { q.slew = keep[0]; q.r = keep[1]; q.y = keep[2]; this.applyCrane(); this.kbase.updateMatrixWorld(true); }
  }
  update(dt, time) {
    const r = super.update(dt, time);
    if (r && (this.held || this.cargo.length)) this.placeCargo();
    if (r || this.chains.visible) this.chainUp();
    if (this.cinch > 0) { this.cinch = Math.max(0, this.cinch - dt); const k = 1 + this.cinch * 0.7; this.chains.scale.set(k, k, 1); return true; }
    return r;
  }

  // ---------- reach ----------
  // the crane pose that puts the grapple's jaws round a world point (x, y = the middle of the thing, z)
  // (in the crane base's own frame, so a truck standing on a slope still reaches the right spot)
  polarOf(x, y, z) {
    this.kbase.updateWorldMatrix(true, false);
    const q = this.kbase.worldToLocal(_lp.set(x, y, z));
    return { slew: Math.atan2(q.x, q.z), r: Math.hypot(q.x, q.z), y: q.y + LT.HANG - LT.PIVY };
  }
  reaches(x, y, z) {
    const p = this.polarOf(x, y, z);
    if (!(p.r > 1.0 && Math.hypot(p.r, p.y) < LT.L1 + LT.L2 - 0.08)) return false;
    // a spot low in front that the booms could only reach through the cab counts as out of reach: it parks beside it
    if (Math.cos(p.slew) <= -0.2) return true;
    const [a1, s] = solve2(p.r, p.y, LT.L1, LT.L2);
    return cabCut(p.slew, a1, s) <= 0;
  }
  // how high a thing's middle sits over its base
  midOf(t) { return Math.max(0.05, t.spec.h * 0.5); }
  // which way the grapple turns to hold a thing lying at world yaw a (the nearer of the two ways round)
  yawFor(a) {
    const cur = this.pose.yaw, y = wrapAngle(a - this.heading);
    return Math.abs(wrapAngle(y - cur)) <= Math.PI / 2 ? y : wrapAngle(y + Math.PI);
  }
  freeSlot() { const used = new Set(this.cargo.map((c) => c.slot)); for (let k = 0; k < LT_SLOTS.length; k++) if (!used.has(k)) return k; return -1; }
  slotPoint(k, out = _lp) {
    const [sx, sy] = LT_SLOTS[k];
    this.root.updateMatrix();
    return out.set(sx, LT.BUNK_Y + sy, LT.BUNK_Z).applyMatrix4(this.root.matrix);
  }
  // wood lying out within r of (x, z), nearest first
  woodNear(x, z, r, skipDecked = false) {
    const P = propsOf(this);
    if (!P) return [];
    return P.toys.filter((t) => t.st === 'out' && LT_WOOD.includes(t.k) && !(skipDecked && t.decked) && Math.hypot(t.x - x, t.z - z) < r + t.spec.r * 0.5)
      .sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z));
  }

  // ---------- standing beside a spot ----------
  // a place to park so (x, z) is out to one side of the crane, about LT.SIDE away (the side with more room)
  standBy(x, z) {
    const p = this.root.position;
    let ux = x - p.x, uz = z - p.z, d = Math.hypot(ux, uz);
    if (d < 3) { [ux, uz] = this.fwd(); } else { ux /= d; uz /= d; }
    let best = null, bc = Infinity;
    // either side, facing toward the spot or away from it (the crane's column then still stands SIDE beside it). A place
    // its body would stand in another machine or under an excavator's swinging house is one it cannot drive into: it
    // edged back and forth there for half a minute (row 106, cr_logs), so that place costs the most
    for (const fw of [1, -1]) for (const sd of [1, -1]) {
      const fx = ux * fw, fz = uz * fw, nx = uz * sd, nz = -ux * sd;
      const sx = x - fx * LT.COLZ - nx * LT.SIDE, sz = z - fz * LT.COLZ - nz * LT.SIDE;
      const [cx, cz] = this.clampXZ(sx, sz, 1.0);
      const h = Math.atan2(fx, fz);
      const cost = this.crowd(cx, cz) * 10 + Math.hypot(cx - sx, cz - sz) * 4 + Math.hypot(cx - p.x, cz - p.z) * 0.05
        + (fw < 0 ? STAND_TURN : 0) + (this.collides(cx, cz, h) ? STAND_BLOCKED : 0);
      if (cost < bc) { bc = cost; best = [cx, cz, h]; }
    }
    return best;
  }
  // stopped and settled: not driving, and the body has not moved or rocked over the last few frames (STILL_FRAMES)
  standingStill() {
    const p = this.root.position, w = this._still || (this._still = { x: p.x, z: p.z, n: 0 });
    const moved = Math.hypot(p.x - w.x, p.z - w.z) > LT.STILL_MOVE;
    w.x = p.x; w.z = p.z;
    w.n = moved || Math.abs(this.v || 0) > 0.01 || this.drive ? 0 : w.n + 1;
    return w.n >= LT.STILL_FRAMES;
  }
  // the other machine standing nearest (x, z), within r
  nearestTo(x, z, r) {
    let best = null, bd = r;
    for (const m of this.fleet || []) {
      if (m === this || !m.root) continue;
      const d = Math.hypot(m.root.position.x - x, m.root.position.z - z);
      if (d < bd) { bd = d; best = m; }
    }
    return best;
  }
  // drive beside the spot unless the crane already reaches it from here, then `then` (a step list maker)
  goBeside(x, z, y, then, tries = 0) {
    return { k: 'call', fn() {
      if (this.reaches(x, y(), z) || tries >= 2) { this.steps.unshift(...then.call(this)); return; }
      const [sx, sz, face] = this.standBy(x, z);
      const leg = { k: 'drive', x: sx, z: sz, tol: 0.45 };
      if (tries) leg.face = face;   // second go: come in lined up
      this.steps.unshift(poseStep(0.6, () => this.rest()), leg, this.goBeside(x, z, y, then, tries + 1));
    } };
  }

  // ---------- picking up and laying down ----------
  take(t) {
    const P = propsOf(this);
    if (!P || t.st !== 'out') return false;
    // the jaws have to be round it (it may have been nudged away, or be out of reach)
    this.kgrab.updateWorldMatrix(true, false);
    const G = this.kgrab.localToWorld(_lp.set(0, -LT.HANG, 0));
    if (Math.hypot(G.x - t.x, G.z - t.z) > 0.5 + t.spec.r * 0.3 || Math.abs(G.y - (t.y + this.midOf(t))) > 0.45) return false;
    if (P.hold) P.hold(t); else t.st = 'held';
    this.held = { t, mid: this.midOf(t) };
    this.shake = Math.max(this.shake, t.spec.heavy ? 0.3 : 0.12);
    this.weigh();
    return true;
  }
  pickSteps(t) {
    const mid = this.midOf(t);
    const at = (up) => () => ({ ...this.polarOf(t.x, t.y + mid + up, t.z), yaw: this.yawFor(t.yaw) });
    return [
      poseStep(1.5, () => ({ ...at(0.55)(), open: 1 })),
      poseStep(0.8, at(0)),
      poseStep(0.5, () => ({ open: 0 })),
      { k: 'call', fn() {
        if (!this.take(t)) { this.steps.unshift(poseStep(0.5, () => ({ y: this.pose.y + 0.5, open: 0.3 }))); return; }
        const slot = this.freeSlot();
        if (slot < 0) { this.steps.unshift(...this.laySteps(this.root.position.x, this.root.position.z, true)); return; }
        const S = () => this.slotPoint(slot);
        this.steps.unshift(
          poseStep(0.8, () => ({ y: this.pose.y + 0.8 })),
          poseStep(1.6, () => { const q = S(); return { ...this.polarOf(q.x, q.y + this.held.mid + 0.5, q.z), yaw: Math.PI / 2 }; }),
          poseStep(0.7, () => { const q = S(); return this.polarOf(q.x, q.y + this.held.mid, q.z); }),
          poseStep(0.4, () => ({ open: 1 })),
          { k: 'call', fn() { this.stow(slot); } },
        );
      } },
    ];
  }
  // what the grapple holds goes onto the bunk: it rides from now on
  stow(slot) {
    const h = this.held;
    this.held = null;
    if (!h || h.t.st !== 'held') return;
    const t = h.t;
    t.st = 'ride'; t.on = this; t.vy = 0; t.hop = 0; t.float = false;
    this.cargo.push({ t, slot });
    const q = this.slotPoint(slot);
    if (this.particles) this.particles.dust({ x: q.x, y: q.y + 0.05, z: q.z }, t.spec.heavy ? 2 : 1);
    if (this.audio && this.audio.bonk) this.audio.bonk(t.spec.heavy ? 0.5 : 0.25, t.spec.heavy ? 0.8 : 1.2);
    this.shake = Math.max(this.shake, t.spec.heavy ? 0.3 : 0.1);
    this.weigh();
  }
  // lay everything on the bunk down round (x, z), top layer first, in a little fan pointing away from the truck
  // slots (teamup.js pileSlots): the exact place and way round for each log, a neat deck at an unload point
  laySteps(x, z, holding = false, slots = null) {
    const out = [];
    const n = this.cargo.length + (holding && this.held ? 1 : 0);
    let k = 0;
    const spot = (i) => {
      if (slots && slots[i]) return slots[i];
      const C = this.local(0, LT.COLZ, new THREE.Vector3());
      let rx = x - C.x, rz = z - C.z;
      const d = Math.hypot(rx, rz) || 1; rx /= d; rz /= d;
      const tx = -rz, tz = rx, off = (i - (n - 1) / 2) * 0.46, back = (i % 2) * 0.28 - 0.14;
      return { x: x + tx * off + rx * back, z: z + tz * off + rz * back, yaw: Math.atan2(-rz, rx) };
    };
    const lay = (i, tries = 0) => [
      poseStep(1.6, () => { const s = spot(i); return { ...this.polarOf(s.x, this.ground(s.x, s.z) + this.held.mid + 0.55, s.z), yaw: this.yawFor(s.yaw) }; }),
      poseStep(0.7, () => { const s = spot(i); return this.polarOf(s.x, this.ground(s.x, s.z) + this.held.mid + 0.04, s.z); }),
      { k: 'call', fn() {
        // a deck place the jaws never got to (the crane held short of a machine parked by the pile, or it is out of
        // reach from here): the log is not dropped beside the truck; it lifts, parks beside that place and lays it again
        const S = slots && slots[i], h = this.held;
        const miss = S && h && tries < LT.LAY_TRIES && Math.hypot(h.t.x - S.x, h.t.z - S.z) > LT.LAY_MISS;
        // first: a machine standing by the place is radioed to move over, and the crane waits for it
        const o = miss && !tries ? this.nearestTo(S.x, S.z, LT.LAY_ASK) : null;
        if (o && askAside(this, o)) {
          this.steps.unshift(poseStep(0.7, () => ({ y: this.pose.y + 0.7 })),
            { k: 'wait', dur: LT.LAY_WAIT, until() { return !(typeof o.makingWay === 'function' && o.makingWay()); } }, ...lay(i, tries + 1));
          return;
        }
        const b = miss ? this.standBy(S.x, S.z) : null;
        if (b) {
          this.steps.unshift(poseStep(0.7, () => ({ y: this.pose.y + 0.7 })), poseStep(0.6, () => this.rest()),
            { k: 'drive', x: b[0], z: b[1], tol: 0.45, face: tries ? b[2] : undefined }, ...lay(i, tries + 1));
          return;
        }
        // a full stop before the jaws open: no log is put down while the truck still rolls or rocks (a nudge from a
        // log or a machine waits until it has settled again)
        this.steps.unshift({ k: 'wait', dur: LT.LAY_SETTLE_MAX, until() { return this.standingStill(); } },
          poseStep(0.4, () => ({ open: 1 })), { k: 'call', fn() { this.letGo(S); } });
      } },
    ];
    if (holding && this.held) out.push(...lay(k++));
    const order = this.cargo.slice().sort((a, b) => b.slot - a.slot);
    for (const c of order) {
      const i = k++;
      out.push({ k: 'call', fn() {
        if (!this.cargo.includes(c) || c.t.st !== 'ride' || c.t.on !== this) return;
        const q = () => this.slotPoint(c.slot);
        this.steps.unshift(
          poseStep(1.4, () => { const p = q(); return { ...this.polarOf(p.x, p.y + this.midOf(c.t) + 0.5, p.z), yaw: Math.PI / 2, open: 1 }; }),
          poseStep(0.6, () => { const p = q(); return this.polarOf(p.x, p.y + this.midOf(c.t), p.z); }),
          poseStep(0.45, () => ({ open: 0 })),
          { k: 'call', fn() {
            const j = this.cargo.indexOf(c);
            if (j < 0) return;
            this.cargo.splice(j, 1);
            const P = propsOf(this);
            if (P && P.hold) P.hold(c.t); else c.t.st = 'held';
            c.t.on = null;
            this.held = { t: c.t, mid: this.midOf(c.t) };
            this.weigh();
            this.steps.unshift(poseStep(0.7, () => ({ y: this.pose.y + 0.7 })), ...lay(i));
          } },
        );
      } });
    }
    out.push(poseStep(1.2, () => this.rest()));
    return out;
  }
  // the grapple opens over the ground: what it held drops the last few centimetres onto the sand
  letGo(S = null) {
    const h = this.held;
    this.held = null;
    if (!h) return;
    const t = h.t;
    if (t.st !== 'held') return;
    // on a deck: the log settles square into its place (the jaws are there, give or take a few centimetres)
    if (S && Math.hypot(t.x - S.x, t.z - S.z) < 0.7) { t.x = S.x; t.z = S.z; t.yaw = S.yaw; }
    t.decked = !!S;   // delivered to an unload point: a team's pickup leaves it there
    const P = propsOf(this);
    if (P && P.release) P.release(t); else { t.st = 'out'; t.vy = 0; }
    this.weigh();
  }
  weigh() {
    let w = 0;
    for (const c of this.cargo) w += c.t.spec.heavy ? 0.3 : 0.1;
    if (this.held) w += this.held.t.spec.heavy ? 0.15 : 0.05;
    this.cargoW = Math.min(1, w);
  }
  placeCargo() {
    this.root.updateMatrix();
    const C = this.cargo;
    _fq.copy(this.root.quaternion).multiply(_fq2.setFromAxisAngle(AX_Y, Math.PI / 2));
    for (let i = C.length - 1; i >= 0; i--) {
      const t = C[i].t;
      if (t.st !== 'ride' || t.on !== this) { C.splice(i, 1); this.weigh(); continue; }   // the sand was raked
      const P = this.slotPoint(C[i].slot);
      t.x = P.x; t.y = P.y; t.z = P.z; t.yaw = this.heading + Math.PI / 2;
      t.obj.position.copy(P);
      t.obj.quaternion.copy(_fq);
    }
    const h = this.held;
    if (h) {
      const t = h.t;
      if (t.st !== 'held') { this.held = null; this.weigh(); return; }
      this.kgrab.updateWorldMatrix(true, false);
      const P = this.kgrab.localToWorld(_lp.set(0, -LT.HANG, 0));
      t.x = P.x; t.z = P.z; t.y = P.y - h.mid; t.yaw = this.heading + this.pose.yaw;
      t.obj.position.set(t.x, t.y, t.z);
      t.obj.quaternion.setFromAxisAngle(AX_Y, t.yaw);
    }
  }

  // ---------- orders ----------
  // planned when the order starts running (the job ring's Dump marks the order just after it is queued)
  plan(o) { return [{ k: 'call', fn() { this.steps.unshift(...this.planNow(o)); } }]; }
  planNow(o) {
    // a staging spot (the feller's team: wait back from the deck until there is a full load to fetch)
    if (o.stage) return [{ k: 'drive', x: o.x, z: o.z, tol: LT_STAGE }];
    // a load to lay down (an unload point, the feller's haul, a tap with the flag): a neat deck there
    if (o.drop) {
      if (this.cargo.length || this.held) return this.unloadSteps(o.pile || this.pileAt(o.x, o.z));
      return o.area ? [] : [{ k: 'drive', x: o.x, z: o.z, tol: 0.6 }];
    }
    const steps = [];
    const room = LT_SLOTS.length - this.cargo.length;
    const near = this.woodNear(o.x, o.z, LT.NEAR, !!o.help);   // a team pickup leaves delivered logs where they are
    // its own fetching job (a painted patch with wood in it): a full bunk goes to the unload point and comes back
    const own = !o.help && !!o.area && this.woodJob;
    if (own && room <= 0 && near.length) return [...this.unloadSteps(this.ownDrop(o)), { k: 'call', fn() { this.steps.unshift(...this.planNow(o)); } }];
    const wood = near.slice(0, Math.max(0, room));
    if (wood.length) {
      for (const t of wood) {
        steps.push({ k: 'call', fn() {
          if (t.st !== 'out' || this.freeSlot() < 0) return;
          this.steps.unshift(this.goBeside(t.x, t.z, () => t.y + this.midOf(t), () => (t.st === 'out' ? this.pickSteps(t) : [])));
        } });
      }
      steps.push(poseStep(1.2, () => this.rest()));
      if (own) steps.push({ k: 'call', fn() { this.steps.unshift(...this.afterFetch(o)); } });
      return steps;
    }
    if (own) return this.afterFetch(o);
    if (this.cargo.length) {
      steps.push(this.goBeside(o.x, o.z, () => this.ground(o.x, o.z) + 0.2, () => this.laySteps(o.x, o.z)));
      return steps;
    }
    if (o.area) return [];
    return [{ k: 'drive', x: o.x, z: o.z, tol: 0.6 }];
  }
  // after a fetch on its own job: a full bunk, or the job's last spot with logs on, goes to the unload point
  afterFetch(o) {
    const more = this.orders.some((q) => q.area && !q.help);
    if (!this.cargo.length || (more && !this.isFull())) return [];
    return this.unloadSteps(this.ownDrop(o));
  }
  // where its own loads go: the flag the child planted, else a landing a little way past the patch toward home
  ownDrop(o = null) {
    if (this.dropAt) return this.dropAt;
    const L = this.landing, S = this.sand;
    if (L && S.inside(L.x, L.z, 2)) return L;
    const I = this.area && this.area.info ? this.area.info() : null;
    const fx = I ? I.cx : (o ? o.x : this.root.position.x), fz = I ? I.cz : (o ? o.z : this.root.position.z);
    const rad = I ? Math.max(I.amax - I.amin, I.bmax - I.bmin) / 2 : 1.5;
    let ux = this.home.x - fx, uz = this.home.z - fz;
    const d = Math.hypot(ux, uz);
    if (d < 1) { [ux, uz] = this.fwd(); ux = -ux; uz = -uz; } else { ux /= d; uz /= d; }
    let best = null;
    for (const R of [rad + 6, rad + 7.5, rad + 4.5, rad + 9, rad + 3.5]) {
      const x = fx + ux * R, z = fz + uz * R;
      if (S.inside(x, z, 4) && S.sample(S.w, x, z) < 0.03) { best = { x, z }; break; }
    }
    if (!best) { const [x, z] = this.clampXZ(fx + ux * (rad + 4), fz + uz * (rad + 4), 3); best = { x, z }; }
    this.landing = pileAxes(best.x, best.z, fx, fz);
    showAuto(this, this.landing);
    return this.landing;
  }
  // a deck at (x, z) with no flag there: the logs lie across the way the truck came (kept for the next load)
  pileAt(x, z) {
    const P = this.pile;
    if (P && Math.hypot(P.x - x, P.z - z) < 1.2) return P;
    const p = this.root.position;
    this.pile = pileAxes(x, z, p.x, p.z, this.heading);
    return this.pile;
  }
  // unload at a deck: park along the line beside the next free places (the crane's column level with their middle,
  // the truck's side toward them), take the chains off, and lay each log square into its place
  unloadSteps(pile) {
    return [{ k: 'call', fn() {
      const n = this.cargo.length + (this.held ? 1 : 0);
      if (!n) return;
      const P = propsOf(this);
      const sl = pileSlots(P ? P.toys : [], pile, n);
      if (sl.length < n) { this.steps.unshift(this.goBeside(pile.x, pile.z, () => this.ground(pile.x, pile.z) + 0.2, () => this.laySteps(pile.x, pile.z, true))); return; }
      let cx = 0, cz = 0;
      for (const q of sl) { cx += q.x; cz += q.z; }
      cx /= n; cz /= n;
      // (it faces the way it is already going along the line, so it comes in without a turn by the logs; a little
      // further out than when it loads, so its wheels clear the logs' ends)
      const bx = -pile.az, bz = pile.ax, p0 = this.root.position, W = LT.SIDE + 0.35;
      const f = (cx - pile.ax * W - p0.x) * bx + (cz - pile.az * W - p0.z) * bz >= 0 ? 1 : -1;
      const [sx, sz] = this.clampXZ(cx - pile.ax * W - bx * f * LT.COLZ, cz - pile.az * W - bz * f * LT.COLZ, 1.0);
      if (this.fleet.radio && this.helping) this.fleet.radio.event('dump', this, this.helping);
      this.unloads = (this.unloads || 0) + 1;
      // in along the line from behind (never across the deck), and away from it after: on ahead and out to the side
      // away from the logs before it turns, so its wheels never shove the deck out of line
      // (a lead-in point on its line a little behind the spot, so the last metres are straight)
      const [qx, qz] = this.clampXZ(sx - bx * f * 4.5, sz - bz * f * 4.5, 1.0);
      const [ox, oz] = this.clampXZ(sx + bx * f * 4.5 - pile.ax * 2.6, sz + bz * f * 4.5 - pile.az * 2.6, 1.0);
      const [rx, rz] = this.clampXZ(sx + bx * f * 2.0 - pile.ax * 7.5, sz + bz * f * 2.0 - pile.az * 7.5, 1.0);   // turned round
      const lead = Math.hypot(p0.x - sx, p0.z - sz) > 3 ? [{ k: 'drive', x: qx, z: qz, tol: 0.8 }] : [];
      this.steps.unshift(poseStep(0.6, () => this.rest()), ...lead, { k: 'drive', x: sx, z: sz, tol: 0.22, face: Math.atan2(bx * f, bz * f) },
        { k: 'call', fn() { this.steps.unshift(...this.laySteps(cx, cz, true, sl), { k: 'drive', x: ox, z: oz, tol: 1.0 }, { k: 'drive', x: rx, z: rz, tol: 1.2 }); } });
    } }];
  }
  // a painted patch: every bit of wood lying in it is fetched (a full load at a time to the unload point); with
  // nothing to fetch and a load on, it lays the load there
  planArea(reg) {
    const P = propsOf(this), I = reg.info();
    const out = [];
    if (P) for (const t of P.toys) if (t.st === 'out' && LT_WOOD.includes(t.k) && inArea(reg, t.x, t.z, 0.3) && out.length < 14) out.push({ x: t.x, z: t.z });
    this.woodJob = out.length > 0;
    if (!out.length) out.push({ x: I.cx, z: I.cz });
    return out;
  }
  onStop() {
    if (this.held) {
      const h = this.held;
      this.steps.push(poseStep(0.6, () => ({ y: this.pose.y - 0.2 })), poseStep(0.3, () => ({ open: 1 })), { k: 'call', fn() { if (this.held === h) this.letGo(); } });
    }
    this.steps.push(poseStep(1.0, () => this.rest()));
  }
  dropLoad() { if (this.held) this.letGo(); }
  cancelOrders() { super.cancelOrders(); }
}

// ------------------------------------------------------------------ recipe
// What this machine is, in one place: its spec (size, speed, how much it holds), its weight and springs (HEFT), and
// the shared actions it does (actions.js). check.mjs builds every recipe before each push.
export const RECIPE = { cls: LogTruck, spec: LOGT, heft: HEFT.logtruck, actions: ['drive', 'survey', 'lift', 'carry', 'haul', 'dump'] };
