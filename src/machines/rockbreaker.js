import {positionFor,readyAt,refuse,clearTool} from './positioning.js';
import {processCut,convert} from '../supplies.js';
import {stream} from '../framework/streams.js';
const simDice=stream('machines/rockbreaker');
import { KIND } from '../materials.js';
import * as THREE from 'three';
import * as D from '../detail.js';
import { anyNear, liftFor } from '../hull.js';
import { ringPoints, holdArm } from '../armclip.js';
import { groundLift } from '../tooldepth.js';
import { CHUNK, NCX, NCZ, MAP_X0, MAP_Z0 } from '../chunks.js';
import { trackSag, sagAt, SAG_N } from '../ride.js';
import { Region, inArea } from '../region.js';
import { Machine } from './machine.js';
import { BK, CB, DK, LR, RD, Ram, ST, TAU, TEMPLATES, Y, YD, box, cab, cyl, ease, lamp, lampMarker, tailLamps, marker, mats, pin, poseStep, precleaner, profile, propsOf, rails, rbox, solve2, stack, tube, wrapAngle, HEFT } from './kit.js';
import { AX_X } from './flatbed.js';
import { _lp } from './logtruck.js';

// ------------------------------------------------------------------ rock breaker
// A small tracked digger with a hydraulic hammer where the bucket would be. A tap on a rock or boulder: it drives up,
// swings its arm over and hammers (tap, tap, tap with little puffs of dust) until the rock cracks into a few smaller
// rocks; it goes on with the pieces in its reach, rocks to pebbles, pebbles to a patch of gravel ground. A tap on the
// sand: it hammers that spot a while, loosening it, then tamps it firm. Nothing flies far and nothing is loud.
const RK = { TX: 0.6, A: 0.72, R: 0.2, UY: 0.52, P0: [-0.16, 0.42, 0.5], L1: 1.45, L2: 1.0, HL: 1.06, TAP: 0.34, MAX: 12 };
const RK_REACH = RK.P0[2] + 1.7;
const RK_WORK = 1.0;          // the brush paints orange this near a rock (or on bare rock ground), grey elsewhere
// what each rock breaks into (a pebble breaks into gravel ground)
const BREAKS = { boulder: ['rock', 'rock2', 'pebble'], boulder2: ['rock', 'rock', 'pebble'], rock2: ['rock', 'pebble'], rock: ['pebble', 'pebble'], pebble: [] };
const RBRK = {
  kind: 'rockbreaker', label: 'Rock Breaker', action: 'break', steer: 'track', speed: 1.25, turnRate: 1.35,
  radius: 1.75, halfSize: { x: 0.95, y: 2.3, z: 1.65 }, boxOffset: { x: 0, y: 0, z: 0.5 },
  discs: [[0.42, 0.92], [-0.42, 0.92]], foot: { l: 0.85, w: 0.6 },
  voice: { pitch: 1.12, gain: 0.45, kind: 'tracks' },
  prints: { pitch: 0.2, at: [[0.6, 0.7], [0.6, 0], [0.6, -0.7], [-0.6, 0.7], [-0.6, 0], [-0.6, -0.7]], w: 0.34, l: 0.06, a: 0.22 },
  press: [[0.6, 0, 0.85, 0.17, 0.06], [-0.6, 0, 0.85, 0.17, 0.06]],
  dust: [[0.6, -1.0], [-0.6, -1.0]],
  hits: [[0, 0.7, 0], [0.3, 1.3, 0.2], [0, 0.9, -0.8], [-0.16, 1.2, 1.4]],
};
export class RockBreaker extends Machine {
  static SPEC = RBRK;
  constructor(o) {
    super(o, RBRK);
    this.pose = this.rest();
    this.bob = 0; this.kick = 0; this.breaks = 0;
    this.applyArm();
  }
  rest() { return { swing: 0, r: 1.25, y: 0.38 }; }

  static buildTemplate() {
    const root = new THREE.Group();
    const m = mats();
    const b = new CB();
    const { TX, A, R } = RK;
    // the undercarriage: two track frames with rollers and front idlers, a centre body and the turntable ring
    for (const sx of [-1, 1]) {
      const x = sx * TX;
      b.add(rbox(0.22, 0.22, A * 2 + 0.05, 0.05), Y, x, R, 0);
      for (const z of [-0.45, -0.15, 0.15, 0.45]) b.add(pin(0.075, 0.28), DK, x, 0.13, z);
      b.add(pin(0.055, 0.26), DK, x, 2 * R - 0.08, 0);
      b.add(box(0.04, 0.1, A * 1.5), DK, x + sx * 0.13, 0.18, 0);
      b.add(pin(0.19, 0.2), DK, x, R, A);
      b.add(pin(0.13, 0.24), BK, x, R, A);
      b.add(pin(0.05, 0.27), ST, x, R, A);
      D.boltRing(b, x + sx * 0.12, R, A, sx > 0 ? 'x' : '-x', 0.1, 5, 0.8);
    }
    b.add(rbox(0.9, 0.24, 1.1, 0.05), DK, 0, 0.36, 0);
    b.add(cyl(0.46, 0.08, 22), BK, 0, 0.49, 0);
    // a little dozer blade on the front of the undercarriage
    for (const sx of [-1, 1]) b.add(box(0.08, 0.08, 0.45), Y, sx * 0.35, 0.3, 0.72, 0.25, 0, 0);
    b.add(profile([[1.02, 0.04], [1.1, 0.04], [1.1, 0.3], [1.06, 0.36], [0.98, 0.32]], 1.5, 0.012), Y);
    b.add(box(1.5, 0.04, 0.05), ST, 0, 0.03, 1.1, 0, 0, 0, false);
    D.chevrons(b, 1.1, 0.1, 0, 0.2, 1.105, 'z');
    b.build(root);
    // sprockets at the back turn with the tracks
    for (let k = 0; k < 2; k++) {
      const sx = k ? 1 : -1;
      const spr = new THREE.Group(); spr.name = 'rspr' + k;
      spr.position.set(sx * TX, R, -A);
      const sp = new CB();
      sp.add(pin(0.18, 0.2), DK);
      sp.add(pin(0.09, 0.24), ST);
      for (let j = 0; j < 8; j++) { const a = j / 8 * TAU; sp.add(box(0.18, 0.055, 0.055), DK, 0, Math.cos(a) * 0.19, Math.sin(a) * 0.19, -a); }
      D.boltRing(sp, sx * 0.11, 0, 0, sx > 0 ? 'x' : '-x', 0.06, 5, 0.7);
      sp.build(spr, { thickness: 0.012 });
      root.add(spr);
    }

    // the upper: deck, counterweight, engine hood, cab with its operator, kingpost; it swings on the turntable
    const up = new THREE.Group(); up.name = 'upper';
    up.position.set(0, RK.UY, 0);
    const u = new CB();
    u.add(rbox(1.36, 0.16, 1.7, 0.05), Y, 0, 0.08, -0.12);
    u.add(rbox(1.36, 0.46, 0.42, 0.12), Y, 0, 0.36, -0.82);                        // counterweight
    u.add(box(1.2, 0.06, 0.3), YD, 0, 0.6, -0.82);
    u.addT(box(1.1, 0.1, 0.02), m.hazard, 0, 0.32, -1.035);
    for (const sx of [-1, 1]) u.add(box(0.1, 0.07, 0.03), LR, sx * 0.5, 0.48, -1.035, 0, 0, 0, false);
    tailLamps(u, up, 0.5, 0.48, -1.05, 0.1, 0.07, 'in');                            // brake and reverse lights (lights.js)
    u.add(rbox(0.6, 0.4, 0.95, 0.06), Y, -0.33, 0.36, -0.22);                     // engine hood
    u.add(box(0.5, 0.03, 0.85), YD, -0.33, 0.565, -0.22);
    u.addT(box(0.02, 0.22, 0.55), m.grille, -0.635, 0.36, -0.25);
    const ex = stack(u, -0.48, 0.56, -0.5, 0.3, 0.045);
    precleaner(u, -0.2, 0.56, -0.45);
    const roofY = cab(u, { x: 0.3, y: 0.16, z: 0.2, w: 0.72, h: 0.92, d: 0.88, mirror: 1, lever: true });
    u.add(rbox(0.3, 0.34, 0.34, 0.05), Y, RK.P0[0], RK.P0[1] - 0.12, RK.P0[2] - 0.06);   // kingpost
    u.add(pin(0.06, 0.36), ST, RK.P0[0], RK.P0[1], RK.P0[2]);
    u.add(box(0.14, 0.12, 0.14), DK, RK.P0[0], 0.2, RK.P0[2] + 0.18);              // boom ram lug
    const l0 = lamp(u, RK.P0[0] - 0.2, 0.55, RK.P0[2] + 0.06, 1, 0.8);
    rails(u, [[-0.62, 0.62, -0.62], [-0.64, 0.78, -0.5], [-0.64, 0.78, 0.1], [-0.62, 0.62, 0.2]], 0.016, DK);
    D.number(u, 3, 0.681, 0.42, -0.85, 'x', 0.55);
    D.number(u, 3, -0.681, 0.42, -0.85, '-x', 0.55);
    D.louvres(u, -0.636, 0.38, -0.65, 0.3, 0.2, '-x', 4);
    const l1 = lamp(u, 0.3, roofY - 0.02, 0.66, 1, 0.7);
    u.build(up);
    marker(up, 'beaconAt', 0.48, roofY, 0.02);
    marker(up, 'exhaustAt', ...ex);
    lampMarker(up, 0, l0, 1, 0.8);
    lampMarker(up, 1, l1, 1, 0.7);
    // the boom, the stick and the hammer
    const boom = new THREE.Group(); boom.name = 'rboom';
    boom.position.set(...RK.P0);
    const bm = new CB();
    const L1 = RK.L1, L2 = RK.L2;
    bm.add(profile([[-0.14, -0.1], [0.3, -0.08], [0.82, 0.1], [L1 - 0.1, -0.07], [L1 + 0.08, -0.04], [L1 + 0.08, 0.08], [L1 - 0.14, 0.12], [0.78, 0.34], [0.25, 0.18], [-0.14, 0.1]], 0.2), Y);
    bm.add(pin(0.05, 0.28), ST, 0, 0, L1);
    bm.add(box(0.1, 0.12, 0.12), DK, 0, 0.36, 0.72);                              // stick ram lug
    for (const hx of [-0.05, 0.05]) bm.add(tube([[hx, 0.12, 0.05], [hx, 0.3, 0.55], [hx, 0.32, 0.9], [hx, 0.14, L1 - 0.1]], 0.018), BK);
    D.stripe(bm, 0.101, 0.12, 0.55, 0.5, 'x', 'z');
    bm.build(boom);
    up.add(boom);
    const stick = new THREE.Group(); stick.name = 'rstick';
    stick.position.set(0, 0, L1);
    const sk = new CB();
    sk.add(profile([[-0.24, 0.05], [-0.14, 0.17], [0.4, 0.1], [L2 + 0.05, 0.05], [L2 + 0.05, -0.06], [0.4, -0.09], [-0.2, -0.07]], 0.15), Y);
    sk.add(pin(0.045, 0.24), ST, 0, 0, L2);
    sk.add(box(0.09, 0.1, 0.1), DK, 0, 0.15, -0.16);
    sk.add(box(0.08, 0.08, 0.1), DK, 0, 0.12, 0.45);
    for (const hx of [-0.05, 0.05]) sk.add(tube([[hx, 0.12, -0.1], [hx, 0.11, 0.5], [hx, 0.02, L2 - 0.1]], 0.016), BK);
    sk.build(stick);
    boom.add(stick);
    const ham = new THREE.Group(); ham.name = 'rhammer';
    ham.position.set(0, 0, L2);
    const hm = new CB();
    hm.add(rbox(0.26, 0.2, 0.3, 0.04), Y, 0, -0.06, 0.04);                       // mounting bracket
    hm.add(pin(0.045, 0.3), ST, 0, 0, 0);
    hm.add(box(0.1, 0.1, 0.1), DK, 0, 0.02, 0.17);
    hm.add(rbox(0.24, 0.6, 0.26, 0.06), DK, 0, -0.46, 0);                         // the hammer's body
    hm.add(box(0.25, 0.09, 0.27), RD, 0, -0.3, 0);                                // a red band
    hm.add(cyl(0.1, 0.12, 12), BK, 0, -0.8, 0);                                   // front head
    for (const sx of [-1, 1]) {
      D.boltLine(hm, [sx * 0.121, -0.22, 0.08], [sx * 0.121, -0.7, 0.08], 4, sx > 0 ? 'x' : '-x', 0.8);
      D.warn(hm, sx * 0.122, -0.55, -0.02, sx > 0 ? 'x' : '-x', 0.09);
    }
    D.hose(hm, [[0.06, -0.12, -0.12], [0.08, -0.06, -0.3], [0.06, 0.04, -0.45]], 0.016);
    hm.build(ham);
    const ch = new THREE.Group(); ch.name = 'rchisel';
    ch.position.set(0, -0.86, 0);
    const cc = new CB();
    cc.add(cyl(0.05, 0.18, 10), ST, 0, -0.09, 0);
    cc.add(cyl(0.012, 0.06, 10, 0.05), ST, 0, -0.21, 0);
    cc.build(ch, { thickness: 0.012 });
    ham.add(ch);
    stick.add(ham);
    root.add(up);
    return root;
  }

  // row 104: what its tool reaches and holds, for the router and job planner (machines/profile.js)
  workProfile() {
    return { reach: RK_REACH, workRadius: RK_WORK, hits: RK.MAX };
  }
  rig() {
    this.upper = this.part('upper'); this.rboom = this.part('rboom'); this.rstick = this.part('rstick'); this.rham = this.part('rhammer'); this.chisel = this.part('rchisel');
    this.spr = [this.part('rspr0'), this.part('rspr1')];
    this.boomRam = new Ram(this.upper, 0.055, 0.5, Y);
    this.stickRam = new Ram(this.rboom, 0.045, 0.45, Y);
    this.hamRam = new Ram(this.rstick, 0.035, 0.32, Y);
    this.t1 = new THREE.Vector3(); this.t2 = new THREE.Vector3();
    let g = TEMPLATES.get('rbShoe');
    if (!g) {
      const shoe = new CB();
      shoe.add(box(0.34, 0.05, 0.14), BK);
      shoe.add(box(0.34, 0.035, 0.03), BK, 0, -0.04, 0.025);
      shoe.add(box(0.04, 0.04, 0.08), DK, 0.08, 0.04, 0);
      shoe.add(box(0.04, 0.04, 0.08), DK, -0.08, 0.04, 0);
      g = new THREE.Group();
      shoe.build(g, { thickness: 0.01, shadows: false });
      TEMPLATES.set('rbShoe', g);
    }
    const { A, R } = RK;
    this.perim = 4 * A + 2 * Math.PI * R;
    this.shoeN = Math.round(this.perim / 0.15);
    this.shoeMeshes = [];
    for (const c of g.children) {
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
  feelTracks(k) { if (trackSag(this, this.sag, RK.TX, RK.A, k,.17,.033,RK.R)) this.layoutShoes(); }
  layoutShoes() {
    const d = this.dummy, P = this.perim, { A, R, TX } = RK;
    for (let t = 0; t < 2; t++) {
      const x = t ? TX : -TX, off = this.trackOffset[t];
      for (let i = 0; i < this.shoeN; i++) {
        let s = ((i / this.shoeN) * P - off) % P;
        if (s < 0) s += P;
        let y, z, ang;
        if (s < 2 * A) { z = A - s; y = 0.025 + sagAt(this.sag[t], z, A); ang = 0; }
        else if (s < 2 * A + Math.PI * R) { const a = (s - 2 * A) / R; z = -A - Math.sin(a) * R; y = R - Math.cos(a) * R + 0.025 * Math.cos(a); ang = a; }
        else if (s < 4 * A + Math.PI * R) { z = -A + (s - 2 * A - Math.PI * R); y = 2 * R - 0.025; ang = -Math.PI; }
        else { const a = (s - 4 * A - Math.PI * R) / R; z = A + Math.sin(a) * R; y = R + Math.cos(a) * R - 0.025 * Math.cos(a); ang = Math.PI + a; }
        d.position.set(x, y, z); d.rotation.set(ang, 0, 0); d.updateMatrix();
        for (const im of this.shoeMeshes) im.setMatrixAt(t * this.shoeN + i, d.matrix);
      }
    }
    for (const im of this.shoeMeshes) im.instanceMatrix.needsUpdate = true;
    this.spr[0].rotation.x = this.trackOffset[0] / RK.R;
    this.spr[1].rotation.x = this.trackOffset[1] / RK.R;
  }
  trackMove(moved, dh) {
    this.trackOffset[0] += moved + dh * RK.TX;
    this.trackOffset[1] += moved - dh * RK.TX;
    this.layoutShoes();
  }

  // pose: swing (the upper's turn), r, y (the hammer's pin from the boom's foot pin: out and up, in the swing plane);
  // the hammer hangs straight down from its pin, bob lifts it for each blow and kick pushes the chisel out.
  // The hammer and the stick never move further into another machine's body (row 66: it swung its hammer down into a
  // dump truck driving past): when the new pose would put them deeper in than the last one, the arm holds the last one,
  // and the truck, meeting a hammer that stands still, stops short of it
  applyArm() {
    this.setArm();
    // row 66: driving with the arm tucked, the hammer rode through a bank or a bump in the rock (0.13 m in): the arm
    // lifts that much (up to 0.6 m) while it drives, easing back down as the ground allows. Breaking is not driving:
    // the chisel works the rock then.
    const s0 = this.steps && this.steps[0], up = this.hamUp || 0;
    if (this.sand && this.root.parent && (up > 0 || (s0 && s0.k === 'drive'))) {
      this.root.updateMatrixWorld(true);
      const pts = this._gPts || (this._gPts = ringPoints(this.rham));
      const driving = s0 && s0.k === 'drive', lift = driving ? groundLift(this.sand, this.rham, pts, 0.04) : 0;
      const want = lift > 0 ? Math.min(0.6, up + lift) : !driving || !groundLift(this.sand, this.rham, pts, 0) ? Math.max(0, up - 0.02) : up;
      if (want !== up) { this.hamUp = want; this.setArm(); }
    }
    const st = this._clipHold || (this._clipHold = { ok: null, d: 0 });
    if (!this.fleet || !anyNear(this, 9)) { st.ok = null; st.d = 0; return; }
    const P = this._clipPts || (this._clipPts = [ringPoints(this.rham), ringPoints(this.rstick, new Set([this.rham]))]);
    this.upper.updateMatrixWorld(true);
    const q = this.pose, d = Math.max(liftFor(this, this.rham, P[0], 0.05), liftFor(this, this.rstick, P[1], 0.05));
    const keep = holdArm(st, d, [q.swing, q.r, q.y]);
    if (keep) { q.swing = keep[0]; q.r = keep[1]; q.y = keep[2]; this.setArm(); this.upper.updateMatrixWorld(true); }
  }
  setArm() {
    const p = this.pose;
    this.upper.rotation.y = p.swing;
    const [a1, s] = solve2(p.r, p.y + this.bob + (this.hamUp || 0), RK.L1, RK.L2);
    this.rboom.rotation.x = -a1;
    this.rstick.rotation.x = -(s - a1);
    this.rham.rotation.x = s;
    this.chisel.position.y = -0.86 - this.kick * 0.06;
    const A = this.t1, B = this.t2;
    A.set(RK.P0[0], 0.2, RK.P0[2] + 0.18);
    B.set(0, -0.1, 0.62).applyAxisAngle(AX_X, -a1).add(_lp.set(...RK.P0));
    this.boomRam.set(A, B);
    A.set(0, 0.36, 0.72);
    B.set(0, 0.15, -0.16).applyAxisAngle(AX_X, -(s - a1)); B.z += RK.L1;
    this.stickRam.set(A, B);
    A.set(0, 0.12, 0.45);
    B.set(0, 0.02, 0.17).applyAxisAngle(AX_X, s); B.z += RK.L2;
    this.hamRam.set(A, B);
  }
  animate() { this.applyArm(); }

  // the pose that puts the chisel's tip on a world point (x, y, z), or null when the arm cannot reach it from here
  aimAt(x, y, z) {
    this.model.updateWorldMatrix(true, false);
    const q = this.model.worldToLocal(_lp.set(x, y, z)), lx = q.x, lz = q.z, rho = Math.hypot(lx, lz), px = RK.P0[0];
    if (rho < Math.abs(px) + 0.6) return null;
    const swing = Math.atan2(lx, lz) - Math.asin(px / rho);
    const r = Math.sqrt(rho * rho - px * px) - RK.P0[2];
    const py = q.y + RK.HL - (RK.UY + RK.P0[1]);
    if (r < 0.75 || r > 2.25 || Math.abs(wrapAngle(swing)) > 1.7 || Math.hypot(r, py) > RK.L1 + RK.L2 - 0.06) return null;
    return { swing, r, y: py };
  }
  rockTop(t) { return t.y + t.spec.h * 0.88; }
  rockAt(x, z, r) {
    const P = propsOf(this);
    if (!P) return null;
    let best = null, bd = r;
    for (const t of P.toys) {
      if (t.st !== 'out' || !BREAKS[t.k]) continue;
      const d = Math.hypot(t.x - x, t.z - z) - t.spec.r * 0.4;
      if (d < bd) { bd = d; best = t; }
    }
    return best;
  }

  // ---- what it works: rock only. A painted patch is taken only where there is rock in it (boulders and rocks lying
  // there, or bare rock ground, kind 6 or 7); the brush paints orange there and grey elsewhere (input.js, paint.js).
  // the kind of ground at (x, z): the sim window's own, else the preserve's map
  kindAt(x, z) {
    const s = this.sand;
    if (s.inside(x, z) && typeof s.materialAt === 'function') return s.materialAt(x, z);
    const st = s.far && s.far.store;
    return st && st.kindAt ? st.kindAt(x, z) : 0;
  }
  rockGround(x, z) { const k = this.kindAt(x, z); return this.cutterMode==='crush'?convert(k,'crush')!==k:k===6 || k===7 || k===KIND.concrete || k===KIND.cobbles; }
  // a standing boulder (the preserve's flora, not yet a prop) within r of (x, z)
  boulderNear(x, z, r) {
    const P = propsOf(this), F = P && P.fell ? P.fell.flora : null, k = F && F.kinds ? F.kinds.boulder : null;
    if (!k || !k.start) return false;
    const it = k.items;
    const cx0 = Math.max(0, Math.floor((x - r - 1 - MAP_X0) / CHUNK)), cx1 = Math.min(NCX - 1, Math.floor((x + r + 1 - MAP_X0) / CHUNK));
    const cz0 = Math.max(0, Math.floor((z - r - 1 - MAP_Z0) / CHUNK)), cz1 = Math.min(NCZ - 1, Math.floor((z + r + 1 - MAP_Z0) / CHUNK));
    for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) {
      const ch = cz * NCX + cx;
      for (let i = k.start[ch]; i < k.start[ch + 1]; i++) {
        if (!it.alive[i]) continue;
        const rr = r + 0.45 * it.s[i], dx = it.x[i] - x, dz = it.z[i] - z;
        if (dx * dx + dz * dz < rr * rr) return true;
      }
    }
    return false;
  }
  // can the brush hand it this spot: a rock lying near (or a standing boulder), or bare rock ground under it
  canWorkAt(x, z) {
    const r = RK_WORK, P = propsOf(this);
    if (P) for (const t of P.toys) {
      if (t.st !== 'out' || !BREAKS[t.k] || Math.abs(t.x - x) > r + 1 || Math.abs(t.z - z) > r + 1) continue;
      if (Math.hypot(t.x - x, t.z - z) < r + t.spec.r * 0.4) return true;
    }
    return this.rockGround(x, z) || this.boulderNear(x, z, r);
  }
  // a tap on a rock with the rock breaker picked (row 40, input.js workTap): the rocks lying within R of the tap and the
  // standing boulders there, as { x, y, z, h, r, rock | boulder }, for the input to match against where the finger
  // touched the screen; workOn(t) drives up and breaks it (plan: rockAt, which makes a standing boulder a prop first)
  tapTargets(x, z, R) {
    const out = [], P = propsOf(this);
    if (P) for (const t of P.toys) {
      if (t.st !== 'out' || !BREAKS[t.k] || Math.abs(t.x - x) > R || Math.abs(t.z - z) > R) continue;
      if (Math.hypot(t.x - x, t.z - z) < R) out.push({ x: t.x, y: t.y, z: t.z, h: t.spec.h, r: t.spec.r, rock: t });
    }
    const F = P && P.fell ? P.fell.flora : null, k = F && F.kinds ? F.kinds.boulder : null;
    if (k && k.start) {
      const it = k.items;
      const cx0 = Math.max(0, Math.floor((x - R - MAP_X0) / CHUNK)), cx1 = Math.min(NCX - 1, Math.floor((x + R - MAP_X0) / CHUNK));
      const cz0 = Math.max(0, Math.floor((z - R - MAP_Z0) / CHUNK)), cz1 = Math.min(NCZ - 1, Math.floor((z + R - MAP_Z0) / CHUNK));
      for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) {
        const ch = cz * NCX + cx;
        for (let i = k.start[ch]; i < k.start[ch + 1]; i++) {
          if (!it.alive[i] || Math.hypot(it.x[i] - x, it.z[i] - z) > R) continue;
          out.push({ x: it.x[i], y: this.ground(it.x[i], it.z[i]), z: it.z[i], h: 0.9 * it.s[i], r: 0.75 * it.s[i], boulder: i });
        }
      }
    }
    return out;
  }
  workOn(t) {
    if (!t || (t.rock && t.rock.st !== 'out')) return false;
    return this.command(_lp.set(t.x, 0, t.z));
  }
  // only a patch with rock in it is taken; anything else is no job (the paint fades, it stays where it is)
  workArea(shape) {
    const reg = Region.from(shape, this.sand.size);
    if (!reg || !reg.count) return false;
    if (!this.areaRock(reg).length) return false;
    return super.workArea(reg);
  }
  // the work in a patch: each rock lying in it (standing boulders there become props first, fell.js), then spots on
  // the bare rock ground in it (o.ground: broken up into gravel)
  areaRock(reg) {
    const out = [], P = propsOf(this), I = reg.info();
    const rad = Math.max(I.amax - I.amin, I.bmax - I.bmin) / 2 + 1;
    if (P && P.fell && P.fell.promoteNear && this.boulderNear(I.cx, I.cz, rad)) P.fell.promoteNear(I.cx, I.cz, rad);
    if (P) for (const t of P.toys) {
      if (out.length >= 8) break;
      if (t.st === 'out' && BREAKS[t.k] && inArea(reg, t.x, t.z, 0.4 + t.spec.r * 0.4)) out.push({ x: t.x, z: t.z });
    }
    let n = 0;
    for (const sp of reg.cover(1.5, 24)) {
      if (n >= 8) break;
      if (!this.rockGround(sp.x, sp.z) || out.some((q) => Math.hypot(q.x - sp.x, q.z - sp.z) < 1.2)) continue;
      out.push({ x: sp.x, z: sp.z, ground: true }); n++;
    }
    return out;
  }
  planArea(reg) {
    const list = this.areaRock(reg);
    reg.assign(list);
    return list;
  }
  // bare rock ground: a few blows on two spots side by side; each bites a little of the rock loose, and the broken
  // bits lie there as gravel (sim.js cutBelow gives the preserve's rock back as gravel; poured rock is laid as gravel)
  rockSteps(x, z) {
    const [rx, rz] = [Math.cos(this.heading), -Math.sin(this.heading)];
    const out = [];
    for (const [sx, sz] of [[x, z], [x + rx * 0.34, z + rz * 0.34]]) {
      const at = () => ({ x: sx, y: this.ground(sx, sz), z: sz });
      out.push(poseStep(0.7, () => this.aimAt(sx, this.ground(sx, sz) + 0.25, sz) || {}));
      out.push(poseStep(0.3, () => this.aimAt(sx, this.ground(sx, sz), sz) || {}));
      out.push(this.blows(5, at, (p) => this.chip(p.x, p.z)));
    }
    out.push(poseStep(0.4, () => ({ y: this.pose.y + 0.3 })), poseStep(0.8, () => this.rest()));
    return out;
  }
  // one blow on rock: a chip of it broken loose, lying as gravel round the chisel
  chip(x, z) {
    const sand = this.sand, mo = this.mo;
    if (!sand.inside(x, z, 0.3)) return;
    const g = sand.heightAt(x, z);
    if(this.cutterMode==='crush'){
      const result=processCut(this,x,z,.36,.11,4,'crush');
      if(result.changed>0){this.audio?.touch?.('gravel',x,z,.62);this.particles.spray({x,y:g,z},2,KIND.crushedstone);}
      return;
    }
    const got = sand.cutBelow(x, z, 0.3, g - 0.05, 3, mo, {breaker:true});
    if (got > 0) sand.addMound(x, z, 0.55, got, mo.v, mo.mat === KIND.concrete ? KIND.rubble : 2);
    this.particles.spray({ x, y: g, z }, 4, 2);
    if (this.terrain) this.terrain.stamp(x, z, this.heading + simDice(), 0.16, 0.16, 0.2);
  }

  plan(o) {
    const rock = o.drop ? null : this.rockAt(o.x, o.z, 1.0);
    const y = () => (rock ? this.rockTop(rock) : this.ground(o.x, o.z));
    const onRock = !rock && (o.ground || o.area || this.cutterMode==='crush') && this.rockGround(o.x, o.z);
    if (o.area && !rock && !onRock) return [];   // a painted rock already cracked (it broke up with the one before)
    const work = rock ? () => this.breakSteps(rock) : onRock ? () => this.rockSteps(o.x, o.z) : () => this.tampSteps(o.x, o.z);
    const steps = [];
    const T = rock || o;
    if (!this.aimAt(T.x, y(), T.z) || !readyAt(this,T.x,T.z)) {
      const drive=positionFor(this,T.x,T.z,RK_REACH);
      if(!drive){refuse(this);return [];}
      steps.push(poseStep(0.5, () => this.rest()));
      steps.push(...drive);
    }
    steps.push({ k: 'call', fn() {
      if(!readyAt(this,T.x,T.z)||!this.aimAt(T.x,y(),T.z)){refuse(this);return;}
      this.breaks=0;this.steps.unshift(...work());
    } });
    return steps;
  }

  // a run of blows on whatever is under the chisel: each one a soft tap, a puff and a few chips (`hit` does the rest)
  blows(n, at, hit) {
    return { k: 'anim', dur: n * RK.TAP, fn(k, dt, s) {
      const ph = (s.t / RK.TAP) % 1, i = Math.floor(s.t / RK.TAP);
      // the hammer lifts slowly and drops quickly; the chisel jumps out as it lands
      this.bob = 0.07 * (ph < 0.72 ? ease(ph / 0.72) : 1 - (ph - 0.72) / 0.28);
      this.kick = ph < 0.15 ? 1 - ph / 0.15 : 0;
      if (i !== (s.i ?? -1) && i < n) {
        s.i = i;
        const p = at.call(this);
        // An available inverse-kinematics solution does not prove the
        // hammer reached it. A collision can hold the actual arm back.
        const tip=this.chisel.localToWorld(_lp.set(0,-.24,0));
        const miss=Math.hypot(tip.x-p.x,tip.z-p.z),gap=tip.y-p.y;
        if(miss>.13 || gap>.12 || !clearTool(this,p.x,p.z) || !this.aimAt(p.x,p.y,p.z)){
          // Cancel further impacts, including any queued final crack
          // or tamp. Keep this animation until runSteps consumes it.
          refuse(this);this.bob=this.kick=0;s.t=s.dur;
          this.steps.splice(1,Infinity,poseStep(.7,()=>this.rest()));return .2;
        }
        if (this.audio && this.audio.hammerTap) this.audio.hammerTap(0.8 + simDice() * 0.3);
        this.particles.tapPuff({ x: p.x, y: p.y, z: p.z });
        this.shake = Math.max(this.shake, 0.18);
        hit.call(this, p, i);
      }
      if (k >= 1) { this.bob = 0; this.kick = 0; }
      this.work = 0.8;
      return 0.7;
    } };
  }
  breakSteps(t) {
    const top = () => ({ x: t.x, y: this.rockTop(t), z: t.z });
    const gone = () => t.st !== 'out';
    return [
      poseStep(0.9, () => { const a = this.aimAt(t.x, this.rockTop(t) + 0.3, t.z); return a || {}; }),
      { k: 'call', fn() { if (gone() || !this.aimAt(t.x, this.rockTop(t), t.z)) { this.steps.length = 0; this.steps.push(poseStep(0.8, () => this.rest())); } } },
      poseStep(0.35, () => this.aimAt(t.x, this.rockTop(t), t.z) || {}),
      this.blows(t.spec.heavy ? 6 : 4, top, (p) => this.particles.spray({ x: p.x, y: p.y, z: p.z }, 3, 2)),
      { k: 'call', fn() { this.crack(t); } },
    ];
  }
  // the rock cracks: smaller pieces roll out (a pebble becomes gravel ground), then on to the next rock in reach
  crack(t) {
    const P = propsOf(this);
    if (!P || t.st !== 'out') { this.steps.unshift(poseStep(0.8, () => this.rest())); return; }
    const x = t.x, z = t.z, g = this.ground(x, z), kinds = BREAKS[t.k] || [];
    if (P.crack) P.crack(t, kinds); else { t.st = 'gone'; if (t.obj && t.obj.parent) t.obj.parent.remove(t.obj); }
    this.gravel(x, z, kinds.length ? 0.6 : 1.6, kinds.length ? 0.5 : 0.6);
    this.particles.dust({ x, y: g + 0.1, z }, kinds.length ? 3 : 2);
    this.particles.spray({ x, y: g + 0.15, z }, kinds.length ? 10 : 7, 2);
    if (this.audio && this.audio.bonk) this.audio.bonk(0.5, 0.7);
    this.shake = Math.max(this.shake, 0.3);
    this.breaks++;
    const next = this.breaks < RK.MAX ? this.nextRock(x, z) : null;
    this.steps.unshift(...(next ? this.breakSteps(next) : [poseStep(0.4, () => ({ y: this.pose.y + 0.3 })), poseStep(0.9, () => this.rest())]));
  }
  // broken rock lies as gravel: the skin of the ground round (x, z) and the rock's own bits become gravel
  gravel(x, z, vol, R) {
    const sand = this.sand, mo = this.mo;
    if (!sand.inside(x, z, 0.3)) return;
    const got = sand.cutBelow(x, z, R, sand.heightAt(x, z) - 0.025, 40, mo);
    sand.addMound(x, z, R + 0.08, got + vol, (mo.v || 0) * 0.5, 2);
  }
  // the biggest rock left within reach near (x, z)
  nextRock(x, z) {
    const P = propsOf(this);
    if (!P) return null;
    let best = null, bs = -Infinity;
    for (const t of P.toys) {
      if (t.st !== 'out' || !BREAKS[t.k]) continue;
      const d = Math.hypot(t.x - x, t.z - z);
      if (d > 1.8 || !this.aimAt(t.x, this.rockTop(t), t.z)) continue;
      const sc = t.spec.r * 3 - d;
      if (sc > bs) { bs = sc; best = t; }
    }
    return best;
  }
  // the sand: two spots side by side, a few blows each (the ground loosens), then tamped firm
  tampSteps(x, z) {
    const [rx, rz] = [Math.cos(this.heading), -Math.sin(this.heading)];
    const spots = [[x, z], [x + rx * 0.32, z + rz * 0.32]];
    const out = [];
    for (const [sx, sz] of spots) {
      const at = () => ({ x: sx, y: this.ground(sx, sz), z: sz });
      out.push(poseStep(0.7, () => this.aimAt(sx, this.ground(sx, sz) + 0.25, sz) || {}));
      out.push(poseStep(0.3, () => this.aimAt(sx, this.ground(sx, sz), sz) || {}));
      out.push(this.blows(5, at, (p) => this.loosen(p.x, p.z)));
    }
    out.push({ k: 'call', fn() {
      for (const [sx, sz] of spots) if (this.sand.inside(sx, sz, 0.3)) this.sand.packAt(sx, sz, 0.42, 0.7, 0.6);
      const [fx, fz] = this.fwd();
      if (this.sand.inside(x, z, 0.5)) this.sand.flattenRect(x, z, fx, fz, 0.35, 0.45, 0.2);
    } });
    out.push(poseStep(0.4, () => ({ y: this.pose.y + 0.3 })), poseStep(0.8, () => this.rest()));
    return out;
  }
  // one blow on the sand: a thin skin of it is broken loose and lies loose round the chisel
  loosen(x, z) {
    const sand = this.sand, mo = this.mo;
    if (!sand.inside(x, z, 0.3)) return;
    const g = sand.heightAt(x, z);
    const slab = sand.materialAt(x,z) === KIND.concrete;
    const got = sand.cutBelow(x, z, 0.26, g - (slab ? 0.13 : 0.012), 2.5, mo, { breaker:true });
    if (got > 0) sand.addMound(x, z, 0.5, got, mo.v, slab ? KIND.rubble : mo.mat);
    this.particles.spray({ x, y: g, z }, 3, got > 0 ? mo.mat : undefined);
    if (this.terrain) this.terrain.stamp(x, z, this.heading + simDice(), 0.16, 0.16, 0.2);
  }
  onStop() { this.bob = 0; this.kick = 0; this.steps.push(poseStep(0.9, () => this.rest())); }
  onSleep() { this.bob = 0; this.kick = 0; }
}

// ------------------------------------------------------------------ recipe
// What this machine is, in one place: its spec (size, speed, how much it holds), its weight and springs (HEFT), and
// the shared actions it does (actions.js). check.mjs builds every recipe before each push.
export const RECIPE = { cls: RockBreaker, spec: RBRK, heft: HEFT.rockbreaker, actions: ['drive', 'survey', 'break'] };
