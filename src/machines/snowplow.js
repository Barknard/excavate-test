import {stream} from '../framework/streams.js';
const simDice=stream('machines/snowplow');
import {beginBite} from '../materials.js';
import * as THREE from 'three';
import * as D from '../detail.js';
import * as FD from '../fleetdetail.js';
import { TRUCK_COMMON, TruckBase, truckChassis, truckWheels } from './truckbase.js';
import { BK, CB, DK, GR, OR, Ram, ST, TAU, WH, Y, YD, box, clamp, cyl, ease, lampMarker, tailMarkers, lerp, marker, mats, pin, profile, rbox, sphere, tube, HEFT } from './kit.js';
import { LIM, _w } from './machine.js';
import { backToLane, laneStep, sweepLanes } from '../lanework.js';

// ------------------------------------------------------------------ snowplow
// An orange truck with a big angled plow blade in front and a salt spreader behind. It plows like a gentle grader: the
// blade skims the loose top of the ground (and anything sticking up) and rolls it off the trailing end into a ridge
// beside its path, then turns the blade the other way for the next pass. The push only moves whatever loose ground is
// there (sand, soil, gravel, clay, or snow once the preserve has it), keeping its kind. The spinner behind throws a
// little salt while it plows.
const SP = { PZ: 2.8, HW: 1.38, A: 0.42, SKIM: 0.04, CAP: 50 };
const PLOWT = {
  ...TRUCK_COMMON, kind: 'snowplow', label: 'Snowplow', action: 'plow', speed: 1.9, capacity: 0, helps: false,
  radius: 3.05, halfSize: { x: 1.42, y: 2.2, z: 2.76 }, boxOffset: { x: 0, y: 0, z: 0.44 },
  discs: [[2.62, 1.25], [1.25, 1.0], [-0.95, 1.12]],
  voice: { pitch: 0.86, gain: 0.48, kind: 'big' },
  hits: [[0, 1.3, 1.5], [0, 1.2, 0.0], [0, 1.2, -1.3], [0, 0.55, 2.95]],
  bed: [0, 1.4, -1.1],
};
const SALT = [0.96, 0.96, 0.94];
export class Snowplow extends TruckBase {
  static SPEC = PLOWT;
  constructor(o) { super(o, PLOWT); this.bladeT = 1; this.plowA = SP.A; this.side = 1; this.plowing = 0; this.applyPlow(); }

  static buildTemplate() {
    const root = new THREE.Group();
    const m = mats();
    const b = new CB();
    const c = truckChassis(b, OR);
    FD.truck(b, 6);
    // plow mount on the front of the frame, and the lift ram's base
    for (const sx of [-1, 1]) b.add(box(0.12, 0.26, 0.3), DK, sx * 0.42, 0.55, 2.2);
    b.add(box(0.22, 0.12, 0.16), DK, 0, 0.62, 2.3);
    // the salt spreader: a V hopper of salt on the back of the frame, a grid on top, a chute down to the spinner
    const hop = profile([[-0.24, 0], [0.24, 0], [0.84, 0.72], [-0.84, 0.72]], 1.6, 0.02).rotateY(Math.PI / 2);
    b.add(hop, ST, 0, 0.78, -1.2);
    for (const sx of [-1, 1]) b.add(box(0.07, 0.07, 1.66), DK, sx * 0.84, 1.53, -1.2);   // the hopper's rim
    for (const sz of [-1, 1]) b.add(box(1.75, 0.07, 0.07), DK, 0, 1.53, -1.2 + sz * 0.8);
    b.add(box(1.6, 0.04, 1.5), WH, 0, 1.47, -1.2, 0, 0, 0, false);                 // the salt, heaped a little
    b.add(sphere(0.5, 14, 8).scale(1.4, 0.16, 1.3), WH, 0, 1.48, -1.2, 0, 0, 0, false);
    for (const k of [-1, 1]) b.add(box(0.025, 0.025, 1.6), GR, k * 0.42, 1.57, -1.2, 0, 0, 0, false);
    for (const sx of [-1, 1]) {
      b.add(box(0.06, 0.42, 0.06), DK, sx * 0.3, 0.9, -0.48);
      b.add(box(0.06, 0.42, 0.06), DK, sx * 0.3, 0.9, -1.92);
      D.stripe(b, sx * 0.86, 1.3, -1.2, 1.3, sx > 0 ? 'x' : '-x', 'z');
    }
    b.add(box(0.3, 0.16, 0.42), DK, 0, 0.72, -2.1);                                 // conveyor end
    b.add(box(0.2, 0.3, 0.18), ST, 0, 0.6, -2.3);                                   // chute
    D.warn(b, 0, 1.15, -2.0, '-z', 0.14);
    b.build(root);
    marker(root, 'beaconAt', -0.55, c.roofY, 1.25);
    marker(root, 'exhaustAt', ...c.ex);
    lampMarker(root, 0, c.l0); lampMarker(root, 1, c.l1); tailMarkers(root, c.tail);
    truckWheels(root);
    // the spinner disc that throws the salt
    const spin = new THREE.Group(); spin.name = 'spinner';
    spin.position.set(0, 0.42, -2.42);
    const sp = new CB();
    sp.add(cyl(0.24, 0.03, 18), DK);
    for (let k = 0; k < 4; k++) sp.add(box(0.4, 0.07, 0.025), Y, 0, 0.04, 0, 0, k * Math.PI / 4, 0);
    sp.add(cyl(0.04, 0.1, 8), ST, 0, 0.06, 0);
    sp.build(spin, { thickness: 0.012 });
    root.add(spin);
    // the plow: a push frame that lifts, with the curved blade turning on it (its arms start just ahead of the bumper,
    // so lifting does not run them up into the truck's front; row 66)
    const plow = new THREE.Group(); plow.name = 'plow';
    const pf = new CB();
    for (const sx of [-1, 1]) pf.add(tube([[sx * 0.42, 0.5, 2.34], [sx * 0.3, 0.44, 2.46], [sx * 0.1, 0.4, SP.PZ - 0.12]], 0.045), DK);
    pf.add(rbox(0.5, 0.12, 0.2, 0.03), DK, 0, 0.4, SP.PZ - 0.12);
    pf.add(box(0.12, 0.55, 0.12), DK, 0, 0.72, 2.42);                              // lift mast
    pf.add(pin(0.04, 0.2), ST, 0, 0.98, 2.42);
    for (const sx of [-1, 1]) pf.add(box(0.1, 0.1, 0.1), DK, sx * 0.34, 0.42, 2.42, 0, 0, 0, false);
    pf.build(plow);
    const mold = new THREE.Group(); mold.name = 'mold';
    mold.position.set(0, 0, SP.PZ);
    const ml = new CB();
    const fr = [], bk = [];
    for (let i = 0; i <= 8; i++) {
      const t = i / 8, y = 0.03 + t * 0.78, cv = Math.sin(t * Math.PI) * 0.13;
      fr.push([0.18 - cv + t * t * 0.14, y]);
      bk.push([0.08 - cv + t * t * 0.11, y]);
    }
    ml.add(profile([...fr, ...bk.reverse()], SP.HW * 2, 0.012), Y);
    ml.add(box(SP.HW * 2, 0.06, 0.06), ST, 0, 0.04, 0.19);                         // cutting edge
    for (let k = 0; k < 6; k++) ml.add(box(0.05, 0.5, 0.1), YD, -SP.HW + 0.25 + k * (SP.HW * 2 - 0.5) / 5, 0.38, -0.0);
    ml.add(box(SP.HW * 1.8, 0.07, 0.08), YD, 0, 0.22, 0.0);
    ml.add(box(SP.HW * 2.02, 0.05, 0.12), DK, 0, 0.83, 0.28);                      // top rubber flap rail
    for (const sx of [-1, 1]) {
      ml.add(profile([[0.0, 0.03], [0.22, 0.03], [0.34, 0.82], [0.06, 0.82]], 0.04), YD, sx * (SP.HW + 0.01), 0, 0);
      ml.add(cyl(0.014, 0.75, 6), BK, sx * (SP.HW - 0.06), 1.2, 0.1, 0, 0, 0, false);   // plow markers
      ml.add(sphere(0.045, 8, 6), OR, sx * (SP.HW - 0.06), 1.58, 0.1);
      ml.addT(box(0.36, 0.16, 0.02), m.hazard, sx * (SP.HW - 0.3), 0.58, 0.32, -0.45, 0, 0);
    }
    ml.add(box(0.36, 0.2, 0.16), DK, 0, 0.36, -0.08);                               // swivel
    D.boltLine(ml, [-SP.HW + 0.1, 0.06, 0.225], [SP.HW - 0.1, 0.06, 0.225], 9, 'z', 0.8);
    ml.build(mold);
    plow.add(mold);
    root.add(plow);
    return root;
  }
  workMore() { return { bladeWidth: SP.HW * 2, bladeAhead: SP.PZ }; }   // row 104 (machines/profile.js)
  rigMore() {
    this.plow = this.part('plow'); this.mold = this.part('mold'); this.spinner = this.part('spinner');
    this.liftRam = new Ram(this.model, 0.06, 0.32, DK);
    this.angRams = [new Ram(this.plow, 0.04, 0.4, Y), new Ram(this.plow, 0.04, 0.4, Y)];
    this.p1 = new THREE.Vector3(); this.p2 = new THREE.Vector3();
  }
  applyPlow() {
    if (!this.plow) return;
    const lift = (this.bladeT ?? 1) * 0.26, a = this.plowA;
    this.plow.position.y = lift;
    this.mold.rotation.y = a;
    const A = this.p1, B = this.p2;
    A.set(0, 0.64, 2.3); B.set(0, 0.98 + lift, 2.42);
    this.liftRam.set(A, B);
    const ca = Math.cos(a), sa = Math.sin(a);
    for (let k = 0; k < 2; k++) {
      const sx = k ? -1 : 1, mx = sx * 0.7, mz = -0.02;
      A.set(sx * 0.34, 0.42, 2.42);
      B.set(mx * ca + mz * sa, 0.36, SP.PZ - mx * sa + mz * ca);
      this.angRams[k].set(A, B);
    }
  }
  animateMore(dt) {
    this.applyPlow();
    this.plowing = Math.max(0, this.plowing - dt);
    if (this.plowing > 0) {
      this.spinner.rotation.y += dt * 16;
      if (this.particles.spawn && simDice() < 0.85) {
        const p = this.spinner.getWorldPosition(_w);
        const [fx, fz] = this.fwd();
        for (let k = 0; k < 2; k++) {
          const a = simDice() * TAU;
          this.particles.spawn(1, p.x, p.y, p.z, Math.cos(a) * 1.6 - fx * 0.8, 0.5 + simDice() * 0.6, Math.sin(a) * 1.6 - fz * 0.8, 0.045, 1.0, SALT, 0, 1, 0.02);
        }
      }
    }
  }
  bladeTo(target, dur) {
    return { k: 'anim', dur, fn(k, dt, s) { if (s.from === undefined) s.from = this.bladeT; this.bladeT = lerp(s.from, target, ease(k)); this.work = 0.4; return 0.45; } };
  }
  angleTo(target, dur) {
    return { k: 'anim', dur, fn(k, dt, s) { if (s.from === undefined) s.from = this.plowA; this.plowA = lerp(s.from, target, ease(k)); this.work = 0.4; return 0.45; } };
  }
  plan(p) {
    const pos = this.root.position;
    let start = null, end;
    if (p.to) { start = p; end = p.to; }
    else {
      let ux = p.x - pos.x, uz = p.z - pos.z;
      const d = Math.hypot(ux, uz);
      if (d < 3) { [ux, uz] = this.fwd(); end = { x: pos.x + ux * 4, z: pos.z + uz * 4 }; }
      else { ux /= d; uz /= d; end = { x: p.x, z: p.z }; if (d > 12) start = { x: p.x - ux * 10, z: p.z - uz * 10 }; }
    }
    // the blade rolls the ridge off toward the lanes still to plow, so each pass carries it on and the last leaves it
    // beyond the patch (a lone pass: the other way from last time, as before)
    const side = this.ridgeSide(p, start || pos, end);
    this.side = side || -this.side;
    const steps = this.bladeT < 0.98 ? [this.bladeTo(1, 0.4)] : [];
    if (start) {
      let dx = end.x - start.x, dz = end.z - start.z; const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d;
      // the next pass starts back along the lot: it backs up to it on a gentle curve, as a plow truck clears a lot
      // (push, back up, push the next strip), rather than looping round (lanework.js laneBack)
      const face = Math.atan2(dx, dz);
      steps.push({ k: 'drive', x: start.x, z: start.z, face, tol: 0.5, lane: backToLane(this, start.x, start.z, face) });
    }
    steps.push(this.angleTo(this.side * SP.A, 0.7));
    steps.push(this.bladeTo(0, 0.5));
    steps.push({ k: 'drive', x: end.x, z: end.z, work: true, tool: this.plowTool, speed: 1.2, tol: 0.35 });
    steps.push(this.bladeTo(1, 0.5));
    return steps;
  }
  // every pass the same way, backing up between them; a painted stroke's lanes one beside the next (lanework.js sweepLanes)
  planArea(poly) { return sweepLanes(this.planPasses(poly, SP.HW * 2 * Math.cos(SP.A) * 0.85, { ext0: 0.8, ext1: 0.8, oneWay: true }), this.planStroke); }
  // which side of this pass (1: right, -1: left) the next lane of the job lies, or 0 when there is none
  ridgeSide(p, a, b) {
    if (!p.area || !this.orders.length) return 0;
    let n = null, bs = Infinity;
    for (const o of this.orders) {
      if (!o.area || !o.to) continue;
      const k = o.seq !== undefined ? o.seq : Math.hypot(o.x - a.x, o.z - a.z);
      if (k < bs) { bs = k; n = o; }
    }
    if (!n) return 0;
    const L = Math.hypot(b.x - a.x, b.z - a.z) || 1, ux = (b.x - a.x) / L, uz = (b.z - a.z) / L;
    const side = ((n.x + n.to.x) / 2 - (a.x + b.x) / 2) * uz - ((n.z + n.to.z) / 2 - (a.z + b.z) / 2) * ux;
    return Math.abs(side) < 0.5 ? 0 : Math.sign(side);
  }
  // backing up the lot between passes (lanework.js laneStep); every other drive as usual
  driveStep(dt, s) { return laneStep(this, dt, s, (d, q) => super.driveStep(d, q)); }

  // skim the loose top along the blade: a thin even skin under the level of the untouched ground just ahead (so it
  // never digs in), hollows below that level get a little of it, and the rest rolls off the trailing end of the blade
  // into a ridge beside the path. Whatever kind the ground is (sand, gravel, snow), the ridge is that kind.
  plowTool(dt, v, s) {
    if (v <= 1e-4) return 0.6;
    const n = 7, a = this.plowA, ca = Math.cos(a), sa = Math.sin(a);
    const xs = this._px || (this._px = new Float32Array(n)), zs = this._pz || (this._pz = new Float32Array(n)), hs = this._ph || (this._ph = new Float32Array(n));
    let mean = 0;
    for (let i = 0; i < n; i++) {
      const l = -SP.HW + 0.18 + i * (2 * SP.HW - 0.36) / (n - 1);
      const P = this.local(l * ca, SP.PZ + 0.1 - l * sa);
      xs[i] = P.x; zs[i] = P.z; hs[i] = this.ground(P.x, P.z);
      const Q = this.local(l * ca, SP.PZ + 0.75 - l * sa);
      mean += this.ground(Q.x, Q.z);
    }
    mean /= n;
    if (s.level === undefined) {
      // a painted stroke: plow down to the ground height where the stroke began (never more than a few skims under
      // the ground ahead in one pass), the same level all along the pass
      const T = this.target;
      s.fixed = !!(T && T.base !== undefined);
      s.level = s.fixed ? Math.max(T.base, mean - SP.SKIM * 3) + SP.SKIM : mean;
    }
    if (!s.fixed) s.level += (mean - s.level) * Math.min(1, dt * 0.7);
    const lvl = s.level - SP.SKIM, mo = this.mo;
    const parts=beginBite(this),cut={parts};
    let got=0,mw=0,km=0;
    for (let i = 0; i < n; i++) {
      if (!this.sand.inside(xs[i], zs[i], 0.3)) continue;
      const g = this.sand.cutBelow(xs[i], zs[i], 0.24, lvl, SP.CAP - got, mo,cut);
      if(g>0){ got += g; mw += g * mo.v; }
    }
    for(let i=1;i<parts.length;i++)if(parts[i]>parts[km])km=i;
    const mixed=parts[km]<got-1e-8;
    let avail = got;
    const moist = got > 0 ? mw / got : 0;
    for (let i = 0; i < n && avail > 0; i++) {
      if (hs[i] < lvl - 0.015) {
        const put = Math.min((lvl - hs[i]) * 8, avail * 0.4);
        this.sand.returnCut(xs[i],zs[i],.24,put/got,moist,true,parts);
        avail -= put;
      }
    }
    if (avail > 0) {
      const sg = a >= 0 ? 1 : -1;
      const W = this.local(sg * (SP.HW * ca + 0.32), SP.PZ - sg * SP.HW * sa - 0.15);
      // (row 67, ?grains=mpm: the child's own plow spills it as sand points rolling off the blade's end)
      const G0 = this.particles.grains, [ofx, ofz] = this.fwd();
      const took = !mixed && G0 && G0.spill ? G0.spill(this, W.x, W.z, avail, moist, km, sg * ofz * 0.8 + ofx * 0.3, -sg * ofx * 0.8 + ofz * 0.3) : 0;
      if (took < avail) this.sand.returnCut(clamp(W.x, -LIM - 1, LIM + 1), clamp(W.z, -LIM - 1, LIM + 1), 0.34, (avail-took)/got, moist,true,parts);
      if (simDice() < 0.3) { _w.set(W.x, this.ground(W.x, W.z) + 0.25, W.z); this.particles.trickle(_w, 1, km); }
    }
    this.plowing = 0.4;
    this.work = clamp(0.3 + got / 12, 0.3, 1);
    return 0.7 + 0.3 * clamp(got / Math.max(dt, 1e-3) / 15, 0, 1);   // engine load: how fast the blade takes ground (row 101: a full cut lugs it)
  }
  onStop() {
    const b0 = this.bladeT;
    if (b0 < 0.99) this.steps.push({ k: 'anim', dur: 0.5, fn(k) { this.bladeT = lerp(b0, 1, ease(k)); return 0.4; } });
  }
  onJobDone() { this.plowing = 0; }
}

// ------------------------------------------------------------------ recipe
// What this machine is, in one place: its spec (size, speed, how much it holds), its weight and springs (HEFT), and
// the shared actions it does (actions.js). check.mjs builds every recipe before each push.
export const RECIPE = { cls: Snowplow, spec: PLOWT, heft: HEFT.snowplow, actions: ['drive', 'survey', 'push'] };
