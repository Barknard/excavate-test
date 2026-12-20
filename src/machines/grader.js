import {stream} from '../framework/streams.js';
const simDice=stream('machines/grader');
import {beginBite} from '../materials.js';
import * as THREE from 'three';
import * as FD from '../fleetdetail.js';
import { LIM, Machine, _w } from './machine.js';
import { backToLane, laneStep, sweepLanes } from '../lanework.js';
import { BK, CB, DK, LR, ST, TAU, Y, YD, axle, box, cab, clamp, cyl, ease, lamp, lampMarker, tailLamps, lerp, marker, mats, precleaner, profile, rbox, stack, steerWheel, torus, tube, HEFT } from './kit.js';

// ======================================================================================================================
//                                                    Motor grader
// ======================================================================================================================
const GR_A = 0.5, GR_HW = 1.3, GR_Z = 0.45;
const GR_CUT = 0.15;   // a painted stroke's pass cuts at most this far under the ground where it starts (then again)
const GRADER = {
  kind: 'grader', label: 'Motor Grader', action: 'grade', steer: 'wheel', speed: 1.7, turnR: 3.2, pivot: -1.2,
  radius: 2.4, halfSize: { x: 1.3, y: 2.3, z: 2.42 }, boxOffset: { x: 0, y: 0, z: 0.09 },
  discs: [[1.5, 0.95], [0.35, 1.22], [-1.15, 1.15]], foot: { l: 1.7, w: 0.95 },
  voice: { pitch: 0.95, gain: 0.45, kind: 'diesel' },
  prints: { pitch: 0.16, at: [[0.95, 2.05], [-0.95, 2.05], [0.95, -0.85], [-0.95, -0.85], [0.95, -1.55], [-0.95, -1.55]], w: 0.26, l: 0.06, a: 0.18 },
  press: [[0.95, -1.2, 0.6, 0.14, 0.05], [-0.95, -1.2, 0.6, 0.14, 0.05]],
  dust: [[0.95, -1.9], [-0.95, -1.9]],
  hits: [[0, 1.0, -1.0], [0, 1.5, -0.35], [0, 0.95, 1.3], [0, 0.6, 2.1]],
};
export class MotorGrader extends Machine {
  static SPEC = GRADER;
  constructor(o) { super(o, GRADER); this.bladeT = 1; this.bladeYaw = GR_A; }

  static buildTemplate() {
    const root = new THREE.Group();
    const m = mats();
    const b = new CB();
    // rear frame with tandem housings and the engine at the back
    b.add(rbox(1.1, 0.45, 1.9, 0.06), Y, 0, 0.8, -1.2);
    for (const sx of [-1, 1]) {
      b.add(rbox(0.16, 0.32, 1.05, 0.04), DK, sx * 0.72, 0.42, -1.2);
      b.add(box(0.42, 0.05, 1.25), Y, sx * 0.95, 0.9, -1.2);                     // fender over the tandems
      b.add(box(0.03, 0.12, 1.25), YD, sx * 1.15, 0.86, -1.2);
    }
    b.add(rbox(1.05, 0.52, 1.0, 0.07), Y, 0, 1.25, -1.6);
    b.addT(box(0.8, 0.36, 0.02), m.grille, 0, 1.22, -2.11);
    for (const sx of [-1, 1]) b.addT(box(0.02, 0.26, 0.6), m.grille, sx * 0.53, 1.24, -1.6);
    b.addT(box(1.0, 0.12, 0.02), m.hazard, 0, 0.82, -2.16);
    for (const sx of [-1, 1]) b.add(box(0.12, 0.08, 0.03), LR, sx * 0.4, 0.98, -2.12, 0, 0, 0, false);
    tailLamps(b, root, 0.4, 0.98, -2.135, 0.12, 0.08, 'out');                       // brake and reverse lights (lights.js)
    const ex = stack(b, 0.3, 1.5, -1.75, 0.5);
    precleaner(b, -0.3, 1.5, -1.4);
    // rear ripper
    b.add(box(1.3, 0.12, 0.14), DK, 0, 0.55, -2.2);
    for (const x of [-0.45, -0.15, 0.15, 0.45]) { b.add(box(0.06, 0.4, 0.09), DK, x, 0.36, -2.27); b.add(cyl(0.04, 0.1, 6, 0.01).rotateX(-2.6), ST, x, 0.14, -2.25); }
    // cab
    b.add(rbox(1.15, 0.24, 1.0, 0.05), Y, 0, 0.92, -0.35);
    const roofY = cab(b, { y: 1.02, z: -0.35, w: 1.1, h: 0.94, d: 0.95, mirror: 2 });
    b.add(box(0.25, 0.03, 0.16), DK, 0.66, 0.62, -0.3);
    b.add(box(0.25, 0.03, 0.16), DK, 0.66, 0.86, -0.3);
    // the long arched main frame running out to the front axle
    b.add(profile([[-0.05, 0.85], [0.4, 1.18], [1.25, 1.22], [1.95, 1.02], [2.28, 0.82], [2.28, 0.6], [1.9, 0.78], [1.2, 0.98], [0.45, 0.96], [0.05, 0.68]], 0.34), Y);
    b.add(box(1.7, 0.14, 0.18), DK, 0, 0.42, 2.05);                                // front axle
    for (const sx of [-1, 1]) b.add(box(0.1, 0.32, 0.12), DK, sx * 0.72, 0.55, 2.05, 0, 0, sx * 0.25);
    b.add(rbox(0.7, 0.26, 0.22, 0.05), Y, 0, 0.62, 2.38);                          // push block
    b.add(box(0.85, 0.08, 0.1), DK, 0, 1.0, 2.05);                                  // light bar
    const l0 = lamp(b, 0.32, 1.08, 2.08), l1 = lamp(b, -0.32, 1.08, 2.08);
    // drawbar to the circle, circle, lift cylinders
    for (const sx of [-1, 1]) b.add(tube([[sx * 0.1, 0.7, 1.95], [sx * 0.3, 0.64, 1.2], [sx * 0.48, 0.6, 0.55]], 0.05), Y);
    b.add(torus(0.55, 0.05, 24, 6), DK, 0, 0.6, GR_Z, Math.PI / 2, 0, 0);
    for (let k = 0; k < 16; k++) { const a = k / 16 * TAU; b.add(box(0.06, 0.05, 0.06), BK, Math.cos(a) * 0.6, 0.6, GR_Z + Math.sin(a) * 0.6, 0, -a, 0, false); }
    for (const sx of [-1, 1]) {
      b.add(cyl(0.06, 0.5, 10), Y, sx * 0.45, 0.98, 0.65, 0, 0, sx * 0.25);
      b.add(cyl(0.032, 0.35, 8), ST, sx * 0.55, 0.7, 0.6, 0, 0, sx * 0.25);
    }
    FD.graderBody(b);
    b.build(root);
    marker(root, 'beaconAt', 0.33, roofY, -0.6);
    marker(root, 'exhaustAt', ...ex);
    lampMarker(root, 0, l0); lampMarker(root, 1, l1);

    // the moldboard, turned on the circle
    const blade = new THREE.Group(); blade.name = 'blade';
    blade.position.set(0, 0.02, GR_Z);
    blade.rotation.y = GR_A;
    const bl = new CB();
    const fr = [], bk = [];
    for (let i = 0; i <= 8; i++) { const t = i / 8, y = t * 0.5, c = Math.sin(t * Math.PI) * 0.07; fr.push([0.2 - c + t * t * 0.05, y]); bk.push([0.13 - c + t * t * 0.04, y]); }
    bl.add(profile([...fr, ...bk.reverse()], GR_HW * 2, 0.01), Y);
    bl.add(box(GR_HW * 2, 0.05, 0.05), ST, 0, 0.025, 0.21);
    for (const sx of [-1, 1]) bl.add(box(0.04, 0.5, 0.16), YD, sx * GR_HW, 0.25, 0.14);
    for (const x of [-0.4, 0.4]) bl.add(box(0.08, 0.2, 0.1), DK, x, 0.58, 0.08);
    bl.add(box(GR_HW * 1.6, 0.06, 0.06), DK, 0, 0.42, 0.06);
    FD.graderBlade(bl, GR_HW);
    bl.build(blade);
    root.add(blade);

    steerWheel(root, 'wFL', 0.95, 0.4, 0.3, 2.05, 1, Y);
    steerWheel(root, 'wFR', -0.95, 0.4, 0.3, 2.05, -1, Y);
    axle(root, 'wR1', [0.95, -0.95], 0.4, 0.3, -0.85, Y);
    axle(root, 'wR2', [0.95, -0.95], 0.4, 0.3, -1.55, Y);
    return root;
  }

  // row 104: what its tool reaches and holds, for the router and job planner (machines/profile.js)
  workProfile() {
    return { bladeWidth: GR_HW * 2, bladeAhead: GR_Z, cutDepth: GR_CUT };
  }
  rig() {
    this.blade = this.part('blade');
    this.wFL = this.part('wFL'); this.wFR = this.part('wFR');
    this.spins = [this.part('wFLSpin'), this.part('wFRSpin'), this.part('wR1'), this.part('wR2')];
  }

  bladeTo(target, dur) {
    return { k: 'anim', dur, fn(k, dt, s) { if (s.from === undefined) s.from = this.bladeT; this.bladeT = lerp(s.from, target, ease(k)); return 0.45; } };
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
    const steps = [this.bladeTo(1, 0.4)];
    const work = { k: 'drive', x: end.x, z: end.z, work: true, tool: this.gradeTool, speed: 1.15, tol: 0.35 };
    if (start) {
      let dx = end.x - start.x, dz = end.z - start.z; const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d;
      const face = Math.atan2(dx, dz);
      // the next pass the same way, starting back where this one began: on a short pad a grader backs up the strip
      // with the blade raised and shifts over to the next lane as it backs, rather than turning round (row 49,
      // lanework.js laneBack). Otherwise it comes onto the start of the pass already lined up with it (boxed in there,
      // it gives up lining up after a while and starts from where it got to: the pass steers back onto its line).
      steps.push({ k: 'drive', x: start.x, z: start.z, face, tol: 0.5, goalT: { x: start.x, z: start.z }, lane: backToLane(this, start.x, start.z, face) });
      work.pass = { x: start.x, z: start.z, ux: dx, uz: dz, L: d };
    }
    // swing the moldboard on its circle so the windrow it leaves goes out of the strip (a painted pass)
    if (p.to) steps.push(this.swingTo(this.windrowSide(p, end), 0.7));
    steps.push(this.bladeTo(0, 0.6));
    steps.push(work);
    steps.push(this.bladeTo(1, 0.5));
    return steps;
  }

  // which side of the pass the windrow goes (+1: the machine's local +x): the side with less paint beside the pass
  // (so it lands outside the strip, or on a lane still to be graded, which carries it on outward); else away from
  // the painted patch's middle
  windrowSide(p, end) {
    const A = this.area;
    if (!A || !A.contains) return 1;
    let ux = end.x - p.x, uz = end.z - p.z; const L = Math.hypot(ux, uz) || 1; ux /= L; uz /= L;
    const rx = uz, rz = -ux, off = GR_HW * Math.cos(GR_A) + 0.35;
    let score = 0;
    for (let k = 0.15; k < 0.9; k += 0.15) {
      const x = p.x + ux * L * k, z = p.z + uz * L * k;
      if (A.contains(x + rx * off, z + rz * off)) score--;
      if (A.contains(x - rx * off, z - rz * off)) score++;
    }
    if (score) return Math.sign(score);
    const I = A.info(), b = ((p.x + end.x) / 2 - I.cx) * rx + ((p.z + end.z) / 2 - I.cz) * rz;
    return b < -0.2 ? -1 : 1;
  }
  swingTo(sd, dur) {
    return { k: 'anim', dur, fn(k, dt, s) {
      if (s.from === undefined) { s.from = this.bladeYaw; if (Math.abs(sd * GR_A - s.from) < 1e-3) s.t = s.dur; }
      this.bladeYaw = lerp(s.from, sd * GR_A, ease(k));
      return 0.45;
    } };
  }
  // on a pass along a lane: steer for a point a little way ahead on the lane's line, not straight at its far end, so
  // it grades the strip it was meant to even when it started off the line or got nudged
  followLane(s) {
    const L = s.pass;
    if (!L) return;
    const pos = this.root.position;
    const a = (pos.x - L.x) * L.ux + (pos.z - L.z) * L.uz;
    const t = Math.min(L.L, Math.max(0, a) + 3);
    s.x = L.x + L.ux * t; s.z = L.z + L.uz * t;
  }

  // every pass the same way, backing up between them; a painted stroke's lanes one beside the next (lanework.js sweepLanes)
  planArea(poly) { return sweepLanes(this.planPasses(poly, GR_HW * 2 * Math.cos(GR_A) * 0.85, { ext0: 0.8, ext1: 0.8, oneWay: true }), this.planStroke); }
  // backing up the pad between passes (lanework.js laneStep); every other drive as usual
  driveStep(dt, s) { return laneStep(this, dt, s, (d, q) => super.driveStep(d, q)); }
  // a painted stroke's pass that still stands above its level is graded again
  orderDone(T) { this.passAgain(T, GR_Z, 2, 0.2, 0.04); }

  // level a strip: to the ground height where a painted stroke began (each pass cutting at most GR_CUT, the same
  // level all along it), otherwise toward its running average height. Low spots get some of what it cuts and the
  // rest rolls off the trailing end of the angled blade into a windrow beside the pass.
  gradeTool(dt, v, s) {
    this.followLane(s);
    if (v <= 1e-4) return 0.6;
    const n = 7, ca = Math.cos(GR_A), sa = Math.sin(GR_A), sd = this.bladeYaw < 0 ? -1 : 1;
    const xs = this._gx || (this._gx = new Float32Array(n)), zs = this._gz || (this._gz = new Float32Array(n)), hs = this._gh || (this._gh = new Float32Array(n));
    let mean = 0;
    for (let i = 0; i < n; i++) {
      const sl = -GR_HW + 0.18 + i * (2 * GR_HW - 0.36) / (n - 1);
      const P = this.local(sd * sl * ca, GR_Z + 0.12 - sl * sa);
      xs[i] = P.x; zs[i] = P.z; hs[i] = this.ground(P.x, P.z);
      mean += hs[i];
    }
    mean /= n;
    if (s.level === undefined) {
      const T = this.target;
      s.fixed = !!(T && T.base !== undefined);
      s.level = s.fixed ? Math.max(T.base, mean - GR_CUT) : mean;
    }
    if (!s.fixed) s.level += (mean - s.level) * Math.min(1, dt * 0.7);
    const lvl = s.level, mo = this.mo;
    const parts=beginBite(this),cut={parts};
    let got=0,mw=0,km=0;
    for (let i = 0; i < n; i++) {
      if (!this.sand.inside(xs[i], zs[i], 0.3)) continue;
      const g = this.sand.cutBelow(xs[i], zs[i], 0.24, lvl + 0.01, 60 - got, mo,cut);
      if(g>0){ got += g; mw += g * mo.v; }
    }
    for(let i=1;i<parts.length;i++)if(parts[i]>parts[km])km=i;
    const mixed=parts[km]<got-1e-8;
    let avail = got;
    const moist = got > 0 ? mw / got : 0;
    for (let i = 0; i < n && avail > 0; i++) {
      if (hs[i] < lvl - 0.015) {
        const put = Math.min((lvl - hs[i]) * 8, avail * 0.5);
        this.sand.returnCut(xs[i],zs[i],.24,put/got,moist,true,parts);
        avail -= put;
      }
    }
    if (avail > 0) {
      const W = this.local(sd * (GR_HW * ca + 0.35), GR_Z - GR_HW * sa - 0.15);
      // (row 67, ?grains=mpm: the child's own grader spills it as sand points rolling off the blade's end)
      const G0 = this.particles.grains, [ofx, ofz] = this.fwd();
      const took = !mixed && G0 && G0.spill ? G0.spill(this, W.x, W.z, avail, moist, km, sd * ofz * 0.8 + ofx * 0.3, -sd * ofx * 0.8 + ofz * 0.3) : 0;
      if (took < avail) this.sand.returnCut(clamp(W.x, -LIM - 1, LIM + 1), clamp(W.z, -LIM - 1, LIM + 1), 0.32, (avail-took)/got, moist,true,parts);
      if (simDice() < 0.3) { _w.set(W.x, this.ground(W.x, W.z) + 0.25, W.z); this.particles.trickle(_w, 1, km); }
      // grains rolling off the blade's trailing end onto the windrow
      const G = this.particles.grains;
      if (G && simDice() < Math.min(0.6, avail * 0.08)) { const [fx, fz] = this.fwd(); G.roll(W.x, W.z, sd * fz * 0.6 + fx * 0.2, -sd * fx * 0.6 + fz * 0.2, moist, km); }
    }
    this.work = clamp(0.3 + got / 12, 0.3, 1);
    return 0.7 + 0.3 * clamp(got / Math.max(dt, 1e-3) / 15, 0, 1);   // engine load: how fast the blade takes ground (row 101: a full cut lugs it)
  }

  animate(dt) {
    this.blade.position.y = 0.02 + this.bladeT * 0.25;
    this.blade.rotation.y = this.bladeYaw;
    const st = clamp(Math.atan(2.9 * this.kappa), -0.5, 0.5);
    this.steerVis += (st - this.steerVis) * Math.min(1, dt * 5);
    this.wFL.rotation.y = this.wFR.rotation.y = this.steerVis;
    const a = this.travel / 0.4;
    for (const w of this.spins) w.rotation.x = a;
  }
}

// ------------------------------------------------------------------ recipe
// What this machine is, in one place: its spec (size, speed, how much it holds), its weight and springs (HEFT), and
// the shared actions it does (actions.js). check.mjs builds every recipe before each push.
export const RECIPE = { cls: MotorGrader, spec: GRADER, heft: HEFT.grader, actions: ['drive', 'survey', 'grade'] };
