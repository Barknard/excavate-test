import {stream} from '../framework/streams.js';
const simDice=stream('machines/backhoe');
import { transferLoad, emptyAt, inventory, roomFor } from '../framework/cargo.js';
import { GROUND } from '../materials.js';
import { beginBite, collectBite } from '../materials.js';
import * as THREE from 'three';
import * as D from '../detail.js';
import * as FD from '../fleetdetail.js';
import { alongStroke } from '../region.js';
import { cutFloor, newBedSpot, bedSpot } from '../bite.js';
import { LIM, Machine, _w } from './machine.js';
import { BK, CB, DK, LR, Ram, ST, Y, YD, axle, box, cab, clamp, cyl, ease, gridInside, lamp, lampMarker, tailLamps, lerp, lerpAngle, loadKind, loadLook, marker, mats, pin, pointInPolygon, precleaner, profile, rbox, stack, steerWheel, tube, wrapAngle, HEFT } from './kit.js';
import { loaderBucket } from './loaderbase.js';
import { partLocal } from '../grains.js';
import { LoadHeap, shellFloor, stepBucket, dice } from '../loadheap.js';
import { anyNear, boxPoints, liftFor } from '../hull.js';
import { groundLift } from '../tooldepth.js';
import { truckComing } from '../team.js';
import { setUnloadSpot, unloadSpotOf } from '../teamup.js';

// ======================================================================================================================
//                                                    Backhoe loader
// ======================================================================================================================
const BH = { SW: [0, 0.92, -1.62], P0z: 0.2, P0y: 0.15, L1: 1.6, L2: 1.2 };
const SWING_MAX = 1.45;   // how far the swing turns either side of straight back (rad, about 83 degrees)
const BH_TEETH = new THREE.Vector3(0, -0.09, 0.6), BH_CUT = new THREE.Vector3(0, -0.03, 0.34);
const BH_LOAD = new THREE.Vector3(0, 0.08, 0.27);   // the middle of the load in the bucket (bucket frame)
// the inside of the hoe's bucket (row 78): its shell's inner face, bucket frame, z -> y
const BH_IN = shellFloor([[-0.05, 0.04], [0.02, 0.19], [0.16, 0.3], [0.32, 0.3], [0.46, 0.2], [0.53, 0.04], [0.56, -0.03]].map(([z, y]) => [0.26 + (z - 0.26) * 0.88, 0.11 + (y - 0.11) * 0.86]));
// a bite fills the bucket over about this long of its drag, a share of it thrown up into the bucket as grains
const BH_FILL_T = 0.8, BH_TOSS = 0.4;
const BACKHOE = {
  kind: 'backhoe', label: 'Backhoe', action: 'dig', steer: 'wheel', speed: 1.6, turnR: 2.7, capacity: 14, pivot: -0.65,
  radius: 2.45, halfSize: { x: 1.25, y: 3.0, z: 2.73 }, boxOffset: { x: 0, y: 0, z: -0.27 },
  discs: [[0.65, 1.0], [-0.75, 1.1]], foot: { l: 0.85, w: 0.8 },
  voice: { pitch: 1.05, gain: 0.45, kind: 'diesel' },
  prints: { pitch: 0.17, at: [[0.78, 0.95], [-0.78, 0.95], [0.82, -0.65], [-0.82, -0.65]], w: 0.3, l: 0.06, a: 0.2 },
  dust: [[0.82, -1.0], [-0.82, -1.0]],
  hits: [[0, 1.0, 0.6], [0, 1.6, -0.35], [0, 1.2, -1.8], [0, 0.6, 1.9]],
  // row 106: how far its stabilizers level it ([pitch, roll], rad, machine.js): side to side the inner leg slides out
  // STAB_TELE 0.45 m across the 2.06 m between the two feet (asin 0.22); nose to tail the front bucket and the legs
  // share it, the same 0.22 as row 97 gave every machine
  levelMax: [0.22, Math.asin(0.45 / 2.06)],
};
const BH_VISIT = 0.3;   // about how deep one visit's three scoops dig a spot (a deeper Dig digs again, orderDone)

// row 97: how far the inner leg of a stabilizer slides out (m), and how high its pad rests over the sand as built
const STAB_TELE = 0.45, STAB_HOVER = 0.01;

export class Backhoe extends Machine {
  static SPEC = BACKHOE;
  constructor(o) {
    super(o, BACKHOE);
    this.pose = { swing: 0, ...this.tuck() };
    this.stab = 0; this.front = 0;
    this.applyArm();
  }
  tuck() { return { r: 0.8, y: 1.05, th: 0.6 }; }

  static buildTemplate() {
    const root = new THREE.Group();
    const m = mats();
    const b = new CB();
    b.add(rbox(0.9, 0.4, 2.6, 0.06), Y, 0, 0.72, -0.1);
    b.add(rbox(0.88, 0.55, 0.95, 0.08), Y, 0, 1.06, 0.82);                         // hood
    b.add(box(0.8, 0.04, 0.9), YD, 0, 1.34, 0.82);
    b.add(rbox(0.7, 0.42, 0.06, 0.02), DK, 0, 1.0, 1.29);
    b.addT(box(0.6, 0.34, 0.02), m.grille, 0, 1.0, 1.33);
    for (const sx of [-1, 1]) b.addT(box(0.02, 0.2, 0.5), m.grille, sx * 0.445, 1.08, 0.8);
    const l0 = lamp(b, 0.3, 1.25, 1.27), l1 = lamp(b, -0.3, 1.25, 1.27);
    const ex = stack(b, 0.3, 1.33, 0.58, 0.5);
    precleaner(b, -0.28, 1.33, 0.62);
    b.add(rbox(1.1, 0.2, 1.15, 0.05), Y, 0, 0.9, -0.35);
    const roofY = cab(b, { y: 1.0, z: -0.35, w: 1.05, h: 1.0, d: 1.1, mirror: 2 });
    for (const sx of [-1, 1]) {
      b.add(box(0.42, 0.05, 1.05), Y, sx * 0.82, 1.1, -0.65);                      // rear fenders
      b.add(box(0.42, 0.25, 0.05), Y, sx * 0.82, 0.98, -0.14, 0.45, 0, 0);
      b.add(box(0.36, 0.05, 0.6), DK, sx * 0.78, 0.72, 0.95);                       // front fenders
      b.add(box(0.15, 0.3, 0.3), Y, sx * 0.55, 0.92, -1.35);                       // stabilizer mounts
      b.add(box(0.1, 0.07, 0.03), LR, sx * 0.3, 1.0, -1.58, 0, 0, 0, false);
    }
    tailLamps(b, root, 0.3, 1.0, -1.595, 0.1, 0.07);                                // brake and reverse lights (lights.js)
    b.add(rbox(0.7, 0.5, 0.38, 0.06), Y, 0, 0.86, -1.42);                           // kingpost frame
    b.addT(box(0.62, 0.12, 0.02), m.hazard, 0, 0.7, -1.62);
    b.add(box(0.26, 0.03, 0.16), DK, 0.62, 0.5, 0.0);
    FD.backhoeBody(b);
    // front loader arms with the bucket
    b.build(root);
    marker(root, 'beaconAt', -0.3, roofY, -0.7);
    marker(root, 'exhaustAt', ...ex);
    lampMarker(root, 0, l0); lampMarker(root, 1, l1);

    const la = new THREE.Group(); la.name = 'larms';
    la.position.set(0, 1.25, 0.32);
    const a = new CB();
    for (const sx of [-1, 1]) a.add(profile([[-0.1, 0.07], [0.8, 0.1], [1.66, 0.05], [1.66, -0.08], [0.8, -0.06], [-0.1, -0.07]], 0.1), Y, sx * 0.55, 0, 0);
    a.add(pin(0.05, 1.2), Y, 0, 0, 1.2);
    const lb = new THREE.Group(); lb.position.set(0, 0, 1.66); lb.rotation.x = -0.45;
    const lbb = new CB();
    loaderBucket(lbb, 1.8, 0.8, 0);
    lbb.build(lb);
    a.build(la);
    la.add(lb);
    root.add(la);
    for (const sx of [-1, 1]) {
      const g = new THREE.Group(); g.name = sx > 0 ? 'stabL' : 'stabR';
      g.position.set(sx * 0.62, 0.95, -1.35);
      const s = new CB();
      s.add(box(0.12, 0.8, 0.14), Y, 0, -0.4, 0);
      s.add(cyl(0.035, 0.5, 8), ST, -sx * 0.06, -0.3, 0.1, 0, 0, 0, false);
      s.add(pin(0.05, 0.2), ST);
      FD.backhoeStab(s, sx);
      s.build(g, { thickness: 0.016 });
      // row 97: the inner leg and its pad slide out of the leg (STAB_TELE), so a leg reaches further down on a slope
      const t = new THREE.Group(); t.name = sx > 0 ? 'teleL' : 'teleR';
      t.position.y = -0.83;
      const u = new CB();
      u.add(box(0.09, 0.5, 0.11), ST, 0, 0.25, 0);
      u.add(box(0.3, 0.05, 0.3), DK, 0, 0, 0);
      u.build(t, { thickness: 0.016 });
      g.add(t);
      root.add(g);
    }
    steerWheel(root, 'wFL', 0.78, 0.34, 0.26, 0.95, 1, Y);
    steerWheel(root, 'wFR', -0.78, 0.34, 0.26, 0.95, -1, Y);
    axle(root, 'wR', [0.82, -0.82], 0.52, 0.36, -0.65, Y);

    // the backhoe: swing post, boom, stick and bucket (the swing group faces backward)
    const sw = new THREE.Group(); sw.name = 'swing';
    sw.position.set(...BH.SW);
    const sp = new CB();
    sp.add(rbox(0.32, 0.55, 0.3, 0.05), Y, 0, 0.1, 0.12);
    sp.add(pin(0.06, 0.42), ST, 0, 0.15, 0.2);
    sp.add(pin(0.05, 0.4), ST, 0, -0.12, 0.3);
    sp.add(cyl(0.06, 0.7, 10), ST, 0, 0.1, -0.02, 0, 0, 0, false);
    sp.build(sw);
    const boom = new THREE.Group(); boom.name = 'hboom';
    boom.position.set(0, BH.P0y, BH.P0z);
    const bm = new CB();
    const L1 = BH.L1, L2 = BH.L2;
    bm.add(profile([[-0.15, -0.1], [0.3, 0.16], [0.9, 0.36], [L1 - 0.1, 0.12], [L1 + 0.1, 0.06], [L1 + 0.1, -0.08], [0.9, 0.16], [0.35, -0.02], [-0.15, -0.12]], 0.22), Y);
    bm.add(pin(0.055, 0.32), ST, 0, 0, L1);
    bm.add(pin(0.045, 0.4), ST, 0, 0.42, 0.95);
    for (const hx of [-0.06, 0.06]) bm.add(tube([[hx, 0.12, 0.05], [hx, 0.36, 0.6], [hx, 0.4, 1.05], [hx, 0.2, L1 - 0.1]], 0.02), BK);
    FD.backhoeBoom(bm, L1);
    bm.build(boom);
    const stick = new THREE.Group(); stick.name = 'hstick';
    stick.position.set(0, 0, L1);
    const sk = new CB();
    sk.add(profile([[-0.3, 0.04], [-0.2, 0.2], [0.5, 0.11], [L2 + 0.05, 0.05], [L2 + 0.05, -0.07], [0.5, -0.1], [-0.25, -0.08]], 0.16), Y);
    sk.add(pin(0.045, 0.28), ST, 0, 0, L2);
    sk.add(pin(0.04, 0.26), ST, 0, 0.18, -0.22);
    FD.backhoeStick(sk, L2);
    sk.build(stick);
    const bucket = new THREE.Group(); bucket.name = 'hbucket';
    bucket.position.set(0, 0, L2);
    const bb = new CB();
    const shell = [[-0.05, 0.04], [0.02, 0.19], [0.16, 0.3], [0.32, 0.3], [0.46, 0.2], [0.53, 0.04], [0.56, -0.03]];
    const inner = shell.map(([z, y]) => [0.26 + (z - 0.26) * 0.88, 0.11 + (y - 0.11) * 0.86]).reverse();
    bb.add(profile([...shell, ...inner], 0.5), Y);
    for (const sx of [-1, 1]) bb.add(profile([...shell, [0.56, -0.04], [-0.05, -0.04]], 0.025), YD, sx * 0.26, 0, 0);
    for (let k = 0; k < 4; k++) bb.add(cyl(0.03, 0.1, 6, 0.008).rotateX(Math.PI / 2 + 1.19), ST, -0.18 + k * 0.12, -0.07, 0.58, 0, 0, 0, false);
    bb.add(pin(0.04, 0.3), ST);
    FD.backhoeBucket(bb);
    bb.build(bucket);
    const blob = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 8), m.sand);
    blob.name = 'hload'; blob.visible = false; blob.castShadow = true;
    blob.position.set(0, 0.06, 0.27);
    bucket.add(blob);
    stick.add(bucket); boom.add(stick); sw.add(boom); root.add(sw);
    return root;
  }

  // row 104: what its tool reaches and holds, for the router and job planner (machines/profile.js)
  workProfile() {
    // the hoe swings SWING_MAX either side of straight back from its swing post (BH.SW, behind the middle); boom and
    // stick together reach L1 + L2 from it. The front bucket loads like a small loader.
    return { digStandOff:-BH.SW[2]+1.9, reachBack: -BH.SW[2] + BH.P0z + BH.L1 + BH.L2, swing: SWING_MAX * 2, capacity: this.capacity, visitDepth: BH_VISIT,
      fillT: BH_FILL_T, outriggers: true };
  }
  rig() {
    this.swing = this.part('swing'); this.hboom = this.part('hboom'); this.hstick = this.part('hstick'); this.hbucket = this.part('hbucket');
    // the load in the hoe's bucket (row 78): a heap of what went in (loadheap.js), lying in the shell with its open side
    // up (its frame is the bucket's turned over); it stands in for the model's old blob (same name)
    const old = this.part('hload');
    this.hheap = new LoadHeap({ w: 0.46, l: 0.56, nx: 8, nz: 9, cap: this.capacity, fullH: 0.22, wallH: 0.05, hold: 0.6, lip: 'z1', floor: (x, z) => -BH_IN(z - 0.03) });
    this.hload = this.hheap.mesh; this.hload.name = 'hload';
    this.hload.rotation.z = Math.PI; this.hload.position.set(0, 0, -0.03);
    old.parent.add(this.hload); old.removeFromParent();
    this.larms = this.part('larms');
    this.stabs = [this.part('stabL'), this.part('stabR')];
    this.teles = [this.part('teleL'), this.part('teleR')]; this.teleX = [0, 0];
    this.stabFoot = [0.5, 0.5];
    this.wFL = this.part('wFL'); this.wFR = this.part('wFR');
    this.spins = [this.part('wFLSpin'), this.part('wFRSpin')]; this.wR = this.part('wR');
    this.boomRam = new Ram(this.swing, 0.06, 0.6, Y);
    this.stickRam = new Ram(this.hboom, 0.055, 0.55, Y);
    this.bucketRam = new Ram(this.hstick, 0.045, 0.45, Y);
    this.t1 = new THREE.Vector3(); this.t2 = new THREE.Vector3(); this.t3 = new THREE.Vector3();
  }

  solveArm(r, y) {
    const dz = r - BH.P0z, dy = y - BH.P0y, L1 = BH.L1, L2 = BH.L2;
    let D = Math.hypot(dz, dy);
    const Dmin = Math.abs(L1 - L2) + 0.08, Dmax = L1 + L2 - 0.02;
    const k = D < Dmin ? Dmin / (D || 1) : D > Dmax ? Dmax / D : 1;
    const tz = dz * k, ty = dy * k;
    D = Math.hypot(tz, ty);
    const base = Math.atan2(ty, tz);
    const c = clamp((L1 * L1 + D * D - L2 * L2) / (2 * L1 * D), -1, 1);
    const a1 = base + Math.acos(c);
    const s = Math.atan2(ty - L1 * Math.sin(a1), tz - L1 * Math.cos(a1));
    return [a1, s];
  }
  // the arm in its pose; its bucket and stick never go into another machine's body (hull.js): the arm lifts clear, so
  // over a dump truck the bucket stops above the bed's rim and tips from there
  applyArm() {
    this.setArm();
    if (!this.fleet || !anyNear(this, 10)) return;
    const P = this._clipPts || (this._clipPts = [boxPoints(this.hbucket), boxPoints(this.hstick, new Set([this.hbucket]))]);
    for (let k = 0; k < 3; k++) {
      const lift = Math.max(liftFor(this, this.hbucket, P[0], 0.08), liftFor(this, this.hstick, P[1], 0.1));
      if (lift <= 0.001 || this.pose.y > 2.8) break;   // (no higher than the arm reaches up)
      this.pose.y = Math.min(2.8, this.pose.y + lift);
      this.setArm();
    }
  }
  setArm() {
    const p = this.pose;
    // (the swing turns a little short of square to either side: further, its casting meets the machine's back; row 66)
    p.swing = clamp(p.swing, -SWING_MAX, SWING_MAX);
    this.swing.rotation.y = Math.PI + p.swing;
    const [a1, s] = this.solveArm(p.r, p.y);
    this.hboom.rotation.x = -a1;
    this.hstick.rotation.x = -(s - a1);
    this.hbucket.rotation.x = -(p.th - s);
    // rams follow their pins
    this.swing.updateMatrixWorld(true);
    const A = this.t1, B = this.t2;
    A.set(0, -0.12, 0.3);
    B.set(0, 0.3, 0.75); this.hboom.localToWorld(B); this.swing.worldToLocal(B);
    this.boomRam.set(A, B);
    A.set(0, 0.42, 0.95);
    B.set(0, 0.18, -0.22); this.hstick.localToWorld(B); this.hboom.worldToLocal(B);
    this.stickRam.set(A, B);
    A.set(0, 0.14, 0.2);
    B.set(0, 0.24, -0.05); this.hbucket.localToWorld(B); this.hstick.worldToLocal(B);
    this.bucketRam.set(A, B);
    this.larms.rotation.x = lerp(0.42, 0.66, this.front);
    // each stabilizer leg reaches for the sand under its own foot: further down into a dip, splayed up onto a bank
    const sf = this.stabFoot || (this.stabFoot = [0.5, 0.5]);
    if (this.stab > 0.01) {
      this.root.updateMatrix();
      const e = this.root.matrix.elements, sand = this.sand;
      for (let k = 0; k < 2; k++) {
        const x = (k ? -1 : 1) * 1.03, z = -1.35;
        const wx = e[0] * x + e[8] * z + e[12], wy = e[1] * x + e[9] * z + e[13], wz = e[2] * x + e[10] * z + e[14];
        const rel = sand.heightAt(wx, wz) - wy;
        const want = clamp(0.5 + rel * 1.3, 0.08, 1.05);
        sf[k] += (want - sf[k]) * Math.min(1, (this.dt || 1 / 60) * 6);
      }
    }
    const near = this.stab > 0.01 && this.fleet && anyNear(this, 8);
    for (let k = 0; k < 2; k++) {
      const S = this.stabs[k];
      let a = lerp(2.5, sf[k], this.stab);
      S.rotation.z = (k ? -1 : 1) * a;
      // row 97: with the leg as far down as it swings, the inner leg slides on out until the pad is on the sand (the
      // machine jacked up level on a slope stands higher off its downhill side)
      const T = this.teles[k], tx = this.teleX;
      if (this.stab > 0.01 && this.sand) {
        T.position.y = -0.83 - tx[k];
        T.updateMatrixWorld(true);
        const w = (this._tw || (this._tw = new THREE.Vector3())).set(0, -0.025, 0);
        T.localToWorld(w);
        const gap = w.y - this.sand.heightAt(w.x, w.z) + (this.padSink || 0) - STAB_HOVER;   // (row 106: a pad sunk into wet ground)
        const want = clamp(tx[k] + gap, 0, STAB_TELE) * this.stab;
        tx[k] += (want - tx[k]) * Math.min(1, (this.dt || 1 / 60) * 6);
      } else tx[k] *= 0.8;
      T.position.y = -0.83 - tx[k];
      if (!near) continue;
      // a leg never comes down into another machine standing beside it (hull.js): it stays up as far as it has to
      const P = this._stabPts || (this._stabPts = boxPoints(S));
      for (let n = 0; n < 6; n++) {
        S.updateMatrixWorld(true);
        if (liftFor(this, S, P, 0.05) <= 0.001) break;
        a = lerp(a, 2.5, 0.4);
        S.rotation.z = (k ? -1 : 1) * a;
      }
    }
  }

  // target point -> swing angle, radius from the swing axis and height in the swing frame
  polar(x, z) {
    const [lx, lz] = this.toLocal(x, z);
    const tx = lx - BH.SW[0], tz = lz - BH.SW[2];
    return { swing: Math.atan2(-tx, -tz), r: Math.hypot(tx, tz) };
  }
  pivotY() { return this.root.position.y + BH.SW[1]; }
  // the ground under the arm at (swing, r), as a height in the swing's own frame: on a slope the machine stands
  // tilted on its legs, and a height taken from pivotY() alone leaves the bucket skimming above the sand behind it
  armGround(swing, r) {
    const w = this.worldAt(swing, r, this.t3);
    w.y = this.ground(w.x, w.z);
    const P = this.swing.parent;
    P.updateMatrixWorld(true);
    P.worldToLocal(w);
    return w.y - this.swing.position.y;
  }
  worldAt(swing, r, out) {
    const a = Math.PI + swing;
    return this.local(BH.SW[0] + Math.sin(a) * r, BH.SW[2] + Math.cos(a) * r, out);
  }

  armStep(dur, target, during) {
    return { k: 'anim', dur, fn(k, dt, s) {
      if (!s.from) { s.from = { ...this.pose }; s.to = target.call(this, s); }
      const e = ease(k), f = s.from, t = s.to, p = this.pose;
      if (t.swing !== undefined) p.swing = lerpAngle(f.swing, t.swing, e);
      if (t.r !== undefined) p.r = lerp(f.r, t.r, e);
      if (t.y !== undefined) p.y = lerp(f.y, t.y, e);
      if (t.th !== undefined) p.th = lerp(f.th, t.th, e);
      // row 67: no arm move (reaching out, dropping in, lifting clear, swinging over a heap) takes the bucket deeper
      // into the ground than a cut: it rides up over what is in the way
      if (this.sand) {
        this.applyArm(); this.root.updateMatrixWorld(true);
        const lift = groundLift(this.sand, this.hbucket, this._gPts || (this._gPts = boxPoints(this.hbucket, new Set(), 1)), 0.3);
        if (lift > 0.005) p.y += lift;
      }
      this.work = 0.7;
      return (during && during.call(this, k, dt, s)) || 0.6;
    } };
  }

  plan(o) {
    const R = this.workProfile().digStandOff;
    const steps = [this.armStep(0.5, () => ({ swing: 0, ...this.tuck() }))];
    steps.push(...this.trenchStep(o, R));
    if (o.help) steps.push(this.holdStep(o));   // helping: wait for the truck before digging
    steps.push({ k: 'anim', dur: 1.0, fn(k) { this.stab = ease(k); this.front = ease(k); this.work = 0.6; return 0.6; } });
    steps.push({ k: 'call', fn() {
      const pol = this.polar(o.x, o.z);
      const g = this.ground(o.x, o.z) - this.pivotY();
      // dump side: lower ground, not inside a marked area, not onto waiting spots
      let best = null, bs = Infinity;
      for (const sd of [1, -1]) {
        const sw = o.managed ? sd * 1.45 : pol.swing + sd * 1.45;
        const w = this.worldAt(sw, 2.0, _w);
        let sc = this.sand.inside(w.x, w.z, 0.8) ? this.ground(w.x, w.z) : 99;
        if(o.managed && sd!==o.spoilSide)sc+=3;
        if (this.keepClear && pointInPolygon(w.x, w.z, this.keepClear)) sc += 50;
        for (const q of this.orders) if (Math.hypot(q.x - w.x, q.z - w.z) < 1.2) sc += 20;
        if (sc < bs) { bs = sc; best = sw; }
      }
      const W = this.worldAt(best, 2.0, this.t3);
      // where each bite goes: a truck of its team in reach of the swing, else the ground beside (Dp.ground). Looked at
      // again before every swing (dumpReady), so a truck that pulls in (or leaves) between bites is seen.
      const Dp = { ground: { sw: best, rd: 2.0, gd: this.ground(W.x, W.z) - this.pivotY() }, truck: null };
      this.dumpReady(Dp, false);
      const list = [];
      for (let k = o.cycle?.completed??0; k < 3; k++) {
        const r = clamp(pol.r + 0.45 - k * 0.45, 1.3, 2.6);
        const cycle = this.scoop(pol.swing, r, Math.min(g, this.armGround(pol.swing, r)), Dp);
        // The bite was already debited if a checkpoint captured the raised
        // bucket. Start with the lift and finish this same transfer once.
        const carrying = o.cycle?.carrying && k===o.cycle.completed;
        list.push(...(carrying ? cycle.slice(3) : cycle));
        if(o.cycle)list.push({k:'call',fn(){
          o.cycle.completed=k+1;
          o.cycle.carrying=false;
        }});
      }
      list.push(this.armStep(0.9, () => ({ swing: 0, ...this.tuck() })));
      list.push({ k: 'anim', dur: 0.9, fn(k) { this.stab = 1 - ease(k); this.front = 1 - ease(k); return 0.5; } });
      this.steps.unshift(...list);
    } });
    return steps;
  }
  // where the next bite goes (Dp: sw, rd, gd, truck): a truck of its team standing in reach of the swing gets the sand;
  // else the ground beside. Returns false while the bucket should be held up for a truck of its team on its way
  // (wait: true), unless it has waited a very long time (a truck that cannot get in).
  // the unload spot of this machine's task (teamup.js): set one (x null: take the child's away), or where it is now
  setUnloadSpot(x, z, opt) { return setUnloadSpot(this, x, z, opt); }
  get unloadSpot() { return unloadSpotOf(this); }
  dumpReady(Dp, wait = true) {
    const tr = this.managedTruck || this.helping || this.haulMate;
    if (tr && tr.canReceive && tr.canReceive()) {
      const B0 = tr.bedWorld(), bc = this.polar(B0.x, B0.z);
      // (row 78: each bucketful let go over its own spot on the bed, the reach check kept on the bed's middle. A bed
      // whose middle is in reach takes the bucketful even when its own spot, drawn up to 0.24 m off the middle, lies
      // just past 3.5 m: the hoe held a full bucket 120 s over a truck standing right there, its middle at 3.2 m)
      const B = bedSpot(this, tr, this._bs || (this._bs = { x: 0, y: 0, z: 0 })), bp = this.polar(B.x, B.z);
      bp.r = bc.r > 1.0 && bc.r < 3.5 ? clamp(bp.r, 1.05, 3.4) : bc.r;
      // (the bucket tips 3 m out at most: a bed further off waits for the truck to pull up, rather than spill short)
      if (bp.r > 1.0 && bp.r < 3.5) { Dp.sw = bp.swing; Dp.rd = clamp(bp.r, 1.4, 3.0); Dp.gd = B.y - this.pivotY() + 0.2; Dp.truck = tr; return true; }
    }
    Object.assign(Dp, Dp.ground); Dp.truck = null;
    return !wait || !truckComing(this);
  }

  scoop(sDig, r, g, Dp) {
    newBedSpot(this, 0.8);   // (row 78: where over a truck's bed this bucketful goes)
    // row 78: no two bites the same: how deep, how far in, how long a drag, how full and a little to one side
    const B = 0.48, depth = 0.25 + 0.3 * dice(this), reach = 0.3 + 0.3 * dice(this), drag = 0.4 + 0.35 * dice(this);
    const fill = 0.55 + 0.45 * dice(this), curl = -2.4 - 0.3 * dice(this);
    sDig += (dice(this) - 0.5) * 0.12;
    return [
      this.armStep(0.8, () => ({ swing: sDig, r: r + reach, y: g + B + 0.6, th: -1.25 })),
      this.armStep(0.45, () => ({ r: r + reach, y: g + B - 0.1, th: -1.35 }), function (k) { if (k > 0.9 && !this.bit) { this.bit = true; if (this.voice) this.voice.rev(); } }),
      { k: 'anim', dur: 1.3, fn(k, dt, s) {
        this.bit = false;
        if (!s.from) s.from = { ...this.pose };
        const p = this.pose, f = s.from;
        p.r = lerp(f.r, r - drag, k);
        p.y = lerp(f.y, g + 0.45, k) - depth * Math.sin(k * Math.PI);
        p.th = lerp(f.th, curl, k);
        this.applyArm();
        this.root.updateMatrixWorld(true);
        const parts=beginBite(this); let got = 0, mw = 0, gk = 0, km = 0;
        const mo = this.mo;
        // no more than the bucket fills by in a frame, nor than it still has room for (grains on their way count)
        const room = Math.max(0, Math.min(this.capacity * fill - inventory(this,GROUND).bulk - (this.incoming || 0), this.capacity * dt / BH_FILL_T));
        for (const q of [BH_TEETH, BH_CUT]) {
          const w = this.hbucket.localToWorld(this.t3.copy(q));
          if (!this.sand.inside(w.x, w.z, 0.3)) continue;
          const c = this.sand.cutBelow(w.x, w.z, 0.3, Math.max(0, cutFloor(this, w.x, w.z, w.y)), room - got, mo, {parts});   // (row 77: not under a dig's floor)
          got += c; mw += c * mo.v;
          if (c > gk) { gk = c; km = mo.mat; }
        }
        if (got > 0) {
          // part of the bite rolls up over the teeth into the bucket as grains (caught there: takeGrain), the rest is in
          if(this.target?.cycle){
            this.target.cycle.cut+=got*this.sand.dx**2;
            this.target.cycle.carrying=true;
          }
          const m = mw / got, t = this.hbucket.localToWorld(this.t3.copy(BH_TEETH)), tx = t.x, tz = t.z;
          const ty = Math.max(t.y, this.sand.heightAt(tx, tz)) + 0.04;
          const C = this.hbucket.localToWorld(this.t3.copy(BH_LOAD));
          collectBite(this,parts,m,(amount,kind,moisture)=>this.particles.grains.toss(amount * (this.particles.grains.share ? this.particles.grains.share(this, BH_TOSS) : BH_TOSS), tx, ty, tz, C.x, C.y + 0.08, C.z, moisture, kind, this, 0.25, 0.2));
          if (simDice() < 0.3) this.particles.spray(this.hbucket.localToWorld(this.t3.copy(BH_TEETH)), 2, km);
        }
        // row 67: what the teeth could not take is not dragged through: the bucket rides up over it, no deeper in the
        // ground than a cut
        for (let q = 0; q < 2; q++) {
          const pts = this._gPts || (this._gPts = boxPoints(this.hbucket, new Set(), 1));
          this.hbucket.updateMatrixWorld(true);
          const lift = groundLift(this.sand, this.hbucket, pts, 0.25);
          if (lift <= 0.005) break;
          p.y += lift; this.applyArm(); this.root.updateMatrixWorld(true);
        }
        this.work = 1;
        return 1;
      } },
      this.armStep(0.7, () => ({ r: r - 0.2, y: Math.max(g, Dp.gd) + B + 1.0, th: -2.6 })),
      // full bucket up: with no truck in reach yet but one of its team on its way, hold it here until the truck is in
      { k: 'anim', dur: 120, fn(k, dt, s) { this.idle = 0; if (this.dumpReady(Dp) || this.parkWanted) s.t = s.dur; return 0.3; } },
      this.armStep(1.0, () => ({ swing: Dp.sw, r: Dp.rd, y: Dp.gd + B + 0.8 })),
      this.armStep(1.0, () => ({ th: -0.4 }), function (k, dt) {
        if (k < 0.3 || this.load <= 0) return 0.5;
        this.root.updateMatrixWorld(true);
        const w = this.hbucket.localToWorld(this.t3.copy(BH_TEETH)), wx = w.x, wy = w.y, wz = w.z;
        const c = this.hbucket.localToWorld(this.t3.copy(BH_CUT));
        let want = this.capacity * dt / 0.55;
        const truck = Dp.truck;
        if (truck && typeof truck.catchGrain !== 'function') {
          // a hauler without a bed that catches grains: straight in
          const took = truck.canReceive() ? transferLoad(this,truck,want) : 0;
          want -= took;
        }
        // the load runs out over the lip as real grains: into the truck's bed (which catches them), else onto the ground
        if (want > 0) this.particles.grains.pourLoad(this, want, (wx + c.x) / 2, wy, (wz + c.z) / 2, (wx - c.x) * 0.8, -0.4, (wz - c.z) * 0.8, 0.2, truck && truck.catchGrain ? truck : null);
        _w.set(wx, wy, wz);
        this.particles.fines(_w, 1, this.loadMoist, this.loadMat);
        return 0.5;
      }),
    ];
  }

  // grains thrown up into the bucket while it bites (grains.js toss): caught round the load, which takes them
  catchGrain(x, y, z, frame) {
    if (this.state !== 'working') return false;
    const v = partLocal(this, this.hbucket, x, y, z, frame);
    if (Math.hypot(v.x * 0.8, v.y - BH_LOAD.y, v.z - BH_LOAD.z) >= 0.32) return false;
    this.hheap.hit(-v.x, v.z + 0.03);   // (its sand lies where it came in)
    return true;
  }
  takeGrain(vol, moist, mat) {
    const a = Math.max(0, Math.min(vol, roomFor(this,GROUND,this.capacity,mat,moist)));
    if (a <= 0) return 0;
    this.loadMoist = (this.loadMoist * this.load + moist * a) / (this.load + a);
    loadKind(this, mat >= 0 ? mat : this.loadMat, a, moist);
    this.load += a;
    return a;
  }

  planArea(poly) {
    const s = gridInside(poly, 1.7, 6), st = this.planStroke;
    if (!st) return s;
    for (const q of s) q.dir = [st.dx, st.dz];   // the way the trench runs (row 49: it digs along it, stepping forward)
    return alongStroke(s, st, 1.7);
  }
  // Getting the hoe end onto spot o (row 49). Along a painted trench a backhoe faces the way the trench runs and digs
  // behind itself: lined up already with the next spot just behind, it drives straight forward a short way (the hoe
  // trails behind, as on site); from further off it drives in forward, lined up, so the rear lands on the spot; a spot
  // well off to the side of where it stands gets the usual backing in.
  trenchStep(o, R) {
    if (!o.dir) return this.approachRear(o, R);
    const [ux, uz] = o.dir, face = Math.atan2(ux, uz);
    const [cx, cz] = this.clampXZ(o.x + ux * R, o.z + uz * R);
    if (Math.hypot(cx - (o.x + ux * R), cz - (o.z + uz * R)) > 0.3) return this.approachRear(o, R);
    const [lx, lz] = this.toLocal(cx, cz), lined = Math.abs(wrapAngle(face - this.heading)) < 0.3;
    // (a spot a little to one side of its line, the next one across the trench, is dug from the line with the swing)
    if (lined && Math.abs(lx) < 1.3 && lz > -0.6 && lz < 3.6) {
      if (Math.abs(lz) < 0.25) return [];
      const [fx, fz] = this.fwd(), p = this.root.position;
      return [{ k: 'drive', x: p.x + fx * lz, z: p.z + fz * lz, rev: lz < 0, tol: 0.2 }];
    }
    const p = this.root.position;
    if (Math.hypot(cx - p.x, cz - p.z) > 4) return [{ k: 'drive', x: cx, z: cz, face, tol: 0.3 }];
    return this.approachRear(o, R);
  }
  // a Dig set deeper (input.js, the mouse wheel): the spot is dug again until it is that much deeper than one visit
  // (three scoops take about BH_VISIT off the ground the spot had when it was painted, T.y)
  orderDone(T) { if (T) this.spotAgain(T, T.y - BH_VISIT - (T.deep || 0)); }

  dropLoad() {
    if (this.load <= 0) return;
    this.root.updateMatrixWorld(true);
    const w = this.hbucket.localToWorld(this.t3.copy(BH_TEETH));
    emptyAt(this,clamp(w.x, -LIM - 1, LIM + 1), clamp(w.z, -LIM - 1, LIM + 1), 0.5);
  }
  onSleep() { this.stab = 0; this.front = 0; }
  levelK() { return this.stab * 0.9; }   // row 97: its legs and front bucket down level it on a slope (machine.js)
  onStop() {
    const s0 = this.stab, f0 = this.front;
    this.steps.push(this.armStep(0.9, () => ({ swing: 0, ...this.tuck() })),
      { k: 'anim', dur: 0.9, fn(k) { this.stab = s0 * (1 - ease(k)); this.front = f0 * (1 - ease(k)); return 0.5; } });
  }

  animate(dt) {
    const st = clamp(Math.atan(1.6 * this.kappa), -0.5, 0.5);
    this.steerVis += (st - this.steerVis) * Math.min(1, dt * 5);
    this.wFL.rotation.y = this.wFR.rotation.y = this.steerVis;
    this.spins[0].rotation.x = this.spins[1].rotation.x = this.travel / 0.34;
    this.wR.rotation.x = this.travel / 0.52;
    if (this.state === 'sleeping' || this.state === 'waking' || this.state === 'driving' || this.state === 'parking') {
      const t = this.tuck(), p = this.pose, k = Math.min(1, dt * 2);
      p.swing = lerpAngle(p.swing, 0, k); p.r = lerp(p.r, t.r, k); p.y = lerp(p.y, t.y, k); p.th = lerp(p.th, t.th, k);
      if (this.state === 'sleeping') { this.stab = Math.max(0, this.stab - dt); this.front = Math.max(0, this.front - dt); }
    }
    this.applyArm();
    stepBucket(this, this.hheap, dt);   // (row 78: the heap in the hoe's bucket)
  }
}

// ------------------------------------------------------------------ recipe
// What this machine is, in one place: its spec (size, speed, how much it holds), its weight and springs (HEFT), and
// the shared actions it does (actions.js). check.mjs builds every recipe before each push.
export const RECIPE = { cls: Backhoe, spec: BACKHOE, heft: HEFT.backhoe, actions: ['drive', 'survey', 'dig', 'dump'] };
