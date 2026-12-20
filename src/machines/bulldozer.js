import {motionProfiles} from '../framework/vehicle-profiles.js';
import {stream} from '../framework/streams.js';
const simDice=stream('machines/bulldozer');
import * as THREE from 'three';
import * as FD from '../fleetdetail.js';
import { trackSag, sagAt, SAG_N } from '../ride.js';
import { Machine, _w } from './machine.js';
import { boxPoints } from '../hull.js';
import { groundLift } from '../tooldepth.js';
import { backToLane, laneStep, sweepLanes } from '../lanework.js';
import { BK, CB, DK, LR, Ram, ST, TAU, TEMPLATES, Y, YD, box, cab, clamp, cyl, ease, lamp, lampMarker, tailLamps, lerp, marker, mats, pin, precleaner, profile, rails, rbox, sphere, stack, tube, HEFT } from './kit.js';

// ======================================================================================================================
//                                                    Bulldozer
// ======================================================================================================================
const motion=motionProfiles.bulldozer;
const DZ = { TX: motion.halfGauge, A: motion.footLength, R: motion.rollerRadius, BLADE_Z: motion.bladeZ, BW: motion.bladeWidth, PIV: [0, 0.35, -0.05] };
// the blade at work (sim.js bladePush): it cuts at most CUT below each patch as it first enters a pass (deeper ground takes
// another pass), the heap stands at most HMAX high against it before spilling over, and a pass is pushed again (up to
// REPEAT more times) while more than LEFT of it still stands above the level it works to
const DZ_CUT = motion.cut, DZ_HMAX = motion.heap, DZ_REPEAT = 2, DZ_LEFT = 0.25;
// (row 83) a push that was not painted bites this deep under the ground where it starts, so sand really leaves the strip
const DZ_BITE = 0.105;
const DOZER = {
  kind: 'bulldozer', label: 'Bulldozer', action: 'push', steer: 'track', motion, speed: motion.speed, turnRate: motion.turnRate,
  radius: 2.05, halfSize: { x: 1.22, y: 2.2, z: 1.95 }, boxOffset: { x: 0, y: 0, z: 0 },
  discs: [[0.8, 1.28], [-0.6, 1.15]], foot: { l: 1.0, w: 0.8 },
  voice: { pitch: 0.78, gain: 0.55, kind: 'tracks' },
  prints: { pitch: 0.22, at: [[0.8, 1.0], [0.8, 0], [0.8, -1.0], [-0.8, 1.0], [-0.8, 0], [-0.8, -1.0]], w: 0.46, l: 0.07, a: 0.26 },
  press: [[0.8, 0, 1.15, 0.24, 0.07], [-0.8, 0, 1.15, 0.24, 0.07]],
  dust: [[0.8, -1.3], [-0.8, -1.3]],
  hits: [[0, 0.9, 0.3], [0, 1.5, -0.5], [0, 0.4, 1.7], [0, 0.6, -1.3]],
};
export class Bulldozer extends Machine {
  static SPEC = DOZER;
  constructor(o) { super(o, DOZER); this.bladeT = 1; this.berm = 0; this.bermFull = DZ_HMAX; this.trackOffset = [0, 0]; }

  static buildTemplate() {
    const root = new THREE.Group();
    const m = mats();
    const b = new CB();
    const { TX, A, R, BW } = DZ;
    for (const sx of [-1, 1]) {
      const x = sx * TX;
      b.add(rbox(0.3, 0.3, A * 2 + 0.05, 0.05), Y, x, R, 0);
      for (const z of [-0.66, -0.22, 0.22, 0.66]) b.add(pin(0.095, 0.36), DK, x, 0.17, z);
      for (const z of [-0.4, 0.4]) b.add(pin(0.075, 0.34), DK, x, 2 * R - 0.12, z);
      b.add(box(0.05, 0.12, A * 1.6), DK, x + sx * 0.17, 0.2, 0);
      b.add(box(0.64, 0.05, 2.35), Y, x, 2 * R + 0.1, 0);                         // fender over the track
      b.add(box(0.03, 0.1, 2.35), YD, x + sx * 0.32, 2 * R + 0.07, 0);
      b.add(box(0.1, 0.18, 0.22), DK, x + sx * 0.26, 0.35, -0.05);                 // push-arm trunnion
      // idler (front, static) with spokes
      b.add(pin(0.24, 0.26), DK, x, R, A);
      b.add(pin(0.17, 0.3), BK, x, R, A);
      b.add(pin(0.07, 0.34), ST, x, R, A);
    }
    b.add(rbox(1.05, 0.42, 2.3, 0.06), Y, 0, 0.56, -0.05);                         // main frame
    b.add(box(0.9, 0.08, 1.4), DK, 0, 0.3, 0.4);                                   // belly guard
    b.add(rbox(1.0, 0.5, 1.15, 0.06), Y, 0, 1.0, 0.55);                            // engine hood
    b.add(box(0.92, 0.04, 1.1), YD, 0, 1.26, 0.55);
    b.add(rbox(0.94, 0.54, 0.06, 0.02), DK, 0, 0.98, 1.1);                          // radiator surround
    b.addT(box(0.8, 0.42, 0.02), m.grille, 0, 0.98, 1.135);
    for (const sx of [-1, 1]) b.addT(box(0.02, 0.22, 0.6), m.grille, sx * 0.505, 1.0, 0.5);
    const ex = stack(b, -0.26, 1.25, 0.72, 0.62);
    precleaner(b, 0.28, 1.25, 0.82);
    const l0 = lamp(b, 0.36, 1.33, 1.06), l1 = lamp(b, -0.36, 1.33, 1.06);
    // cab on a deck
    b.add(rbox(1.1, 0.2, 1.1, 0.05), Y, 0, 0.74, -0.5);
    const roofY = cab(b, { y: 0.82, z: -0.5, w: 1.0, h: 1.06, d: 1.0, mirror: 2, lever: true });
    rails(b, [[0.56, 1.05, -0.95], [0.6, 1.5, -0.8], [0.6, 1.5, -0.2], [0.56, 1.05, -0.06]]);
    rails(b, [[-0.56, 1.05, -0.95], [-0.6, 1.5, -0.8], [-0.6, 1.5, -0.2], [-0.56, 1.05, -0.06]]);
    b.add(box(0.26, 0.03, 0.16), DK, 0.66, 0.56, -0.1);
    // fuel tank, stripes and lights at the back
    b.add(rbox(1.0, 0.42, 0.36, 0.06), Y, 0, 0.92, -1.2);
    b.add(cyl(0.05, 0.05, 10), DK, 0.3, 1.15, -1.2);
    b.addT(box(0.9, 0.13, 0.02), m.hazard, 0, 0.88, -1.39);
    for (const sx of [-1, 1]) b.add(box(0.12, 0.08, 0.03), LR, sx * 0.38, 1.04, -1.39, 0, 0, 0, false);
    tailLamps(b, root, 0.38, 1.04, -1.405, 0.12, 0.08, 'in');                       // brake and reverse lights (lights.js)
    // rear ripper: brackets, arms, beam and three shanks, carried raised (tips clear of the ground: it only rips when
    // lowered, and this one never is)
    for (const sx of [-1, 1]) {
      b.add(box(0.12, 0.32, 0.26), DK, sx * 0.35, 0.55, -1.3);
      b.add(box(0.1, 0.1, 0.55), Y, sx * 0.35, 0.47, -1.55, 0.45, 0, 0);
    }
    b.add(rbox(0.95, 0.16, 0.18, 0.04), Y, 0, 0.36, -1.8);
    for (const x of [-0.35, 0, 0.35]) {
      b.add(box(0.08, 0.5, 0.12), DK, x, 0.44, -1.84, -0.15, 0, 0);
      b.add(cyl(0.05, 0.14, 6, 0.012).rotateX(-2.4), ST, x, 0.2, -1.8);
    }
    FD.dozerBody(b);
    b.build(root);
    marker(root, 'beaconAt', 0.3, roofY, -0.78);
    marker(root, 'exhaustAt', ...ex);
    lampMarker(root, 0, l0); lampMarker(root, 1, l1);

    // sprockets (rear) turn with the tracks
    for (let k = 0; k < 2; k++) {
      const sx = k ? 1 : -1;
      const spr = new THREE.Group(); spr.name = 'spr' + k;
      spr.position.set(sx * TX, R, -A);
      const sp = new CB();
      sp.add(pin(0.24, 0.28), DK);
      sp.add(pin(0.12, 0.32), ST);
      for (let j = 0; j < 10; j++) { const a = j / 10 * TAU; sp.add(box(0.26, 0.07, 0.07), DK, 0, Math.cos(a) * 0.26, Math.sin(a) * 0.26, -a); }
      for (let j = 0; j < 6; j++) { const a = j / 6 * TAU; sp.add(pin(0.022, 0.34), ST, 0, Math.cos(a) * 0.08, Math.sin(a) * 0.08, 0, 0, 0, false); }
      FD.dozerSprocket(sp, sx);
      sp.build(spr, { thickness: 0.014 });
      root.add(spr);
    }

    // the blade on its push arms, pivoting at the track frames
    const blade = new THREE.Group(); blade.name = 'blade';
    blade.position.set(...DZ.PIV);
    const bl = new CB();
    const bz = DZ.BLADE_Z - DZ.PIV[2], by = -DZ.PIV[1];  // cutting edge, relative to the pivot
    for (const sx of [-1, 1]) {
      bl.add(box(0.12, 0.14, 1.7), Y, sx * 1.04, by + 0.3, 0.85, -0.06, 0, 0);
      bl.add(sphere(0.08), DK, sx * 1.0, by + 0.35, bz - 0.15);
    }
    const front = [], back = [];
    for (let i = 0; i <= 8; i++) {
      const t = i / 8, y = by + t * 0.8;
      const c = Math.sin(t * Math.PI) * 0.09;
      front.push([bz + 0.08 - c + t * t * 0.08, y]);
      back.push([bz - 0.02 - c + t * t * 0.06, y]);
    }
    bl.add(profile([...front, ...back.reverse()], BW, 0.012), Y);
    bl.add(box(BW, 0.07, 0.06), ST, 0, by + 0.035, bz + 0.09);                      // cutting edge
    for (const sx of [-1, 1]) bl.add(profile([[bz - 0.12, by], [bz + 0.12, by], [bz + 0.14, by + 0.4], [bz + 0.16, by + 0.8], [bz - 0.06, by + 0.8], [bz - 0.12, by + 0.3]], 0.05), YD, sx * (BW / 2 + 0.02), 0, 0);
    for (let i = 0; i < 5; i++) bl.add(box(0.05, 0.62, 0.12), YD, -0.9 + i * 0.45, by + 0.4, bz - 0.12);
    bl.add(box(BW * 0.9, 0.05, 0.14), Y, 0, by + 0.82, bz + 0.1);                   // spill guard
    bl.add(box(BW * 0.8, 0.1, 0.1), YD, 0, by + 0.25, bz - 0.12);
    bl.add(tube([[0.95, by + 0.35, 0.3], [0.75, by + 0.5, 1.0], [0.55, by + 0.55, bz - 0.15]], 0.035), Y);
    FD.dozerBlade(bl, by, bz, BW);
    bl.build(blade);
    // a rolling log of sand in front of the blade
    const rg = new THREE.CylinderGeometry(1, 1, BW * 0.82, 12, 1).rotateZ(Math.PI / 2);
    const pa = rg.attributes.position;
    for (let i = 0; i < pa.count; i++) {
      const x = pa.getX(i), y = pa.getY(i), z = pa.getZ(i);
      const k = 0.85 + 0.3 * (0.5 + 0.5 * Math.sin(x * 7.3 + Math.atan2(z, y) * 3));
      pa.setY(i, y * k); pa.setZ(i, z * k);
    }
    rg.computeVertexNormals();
    const roll = new THREE.Mesh(rg, m.sand);
    roll.name = 'roll'; roll.castShadow = true; roll.receiveShadow = true;
    roll.position.set(0, by + 0.1, bz + 0.28);
    roll.visible = false;
    blade.add(roll);
    root.add(blade);
    return root;
  }

  // row 104: what its tool reaches and holds, for the router and job planner (machines/profile.js)
  workProfile() {
    return { bladeWidth: DZ.BW, bladeAhead: DZ.BLADE_Z, cutDepth: DZ_CUT, bladeLoad: DZ_HMAX, passes: DZ_REPEAT };
  }
  rig() {
    const { TX, A, R } = DZ;
    this.blade = this.part('blade');
    this.sandRoll = this.part('roll');
    this.spr = [this.part('spr0'), this.part('spr1')];
    this.liftRam = new Ram(this.model, 0.065, 0.55, Y, [-0.62, 0.62]);
    this._ra = new THREE.Vector3(0, 1.12, 1.02); this._rb = new THREE.Vector3();
    // track shoes: both sides in one instanced mesh (plus its outline)
    let g = TEMPLATES.get('dozerShoe');
    if (!g) {
      const shoe = new CB();
      shoe.add(box(0.5, 0.065, 0.17), BK);
      shoe.add(box(0.5, 0.05, 0.035), BK, 0, -0.05, 0.03);
      shoe.add(box(0.05, 0.05, 0.1), DK, 0.11, 0.05, 0);
      shoe.add(box(0.05, 0.05, 0.1), DK, -0.11, 0.05, 0);
      g = new THREE.Group();
      shoe.build(g, { thickness: 0.012, shadows: false });
      TEMPLATES.set('dozerShoe', g);
    }
    this.perim = 4 * A + 2 * Math.PI * R;
    this.shoeN = Math.round(this.perim / 0.19);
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
    this.applyBlade();
  }

  feelTracks(k) {
    if (trackSag(this, this.sag, DZ.TX, DZ.A, k,.25,.04,DZ.R)) this.layoutShoes();
  }

  layoutShoes() {
    const d = this.dummy, P = this.perim, { A, R, TX } = DZ;
    for (let t = 0; t < 2; t++) {
      const x = t ? TX : -TX, off = this.trackOffset[t];
      for (let i = 0; i < this.shoeN; i++) {
        let s = ((i / this.shoeN) * P - off) % P;
        if (s < 0) s += P;
        let y, z, ang;
        if (s < 2 * A) { z = A - s; y = 0.035 + sagAt(this.sag[t], z, A); ang = 0; }
        else if (s < 2 * A + Math.PI * R) { const a = (s - 2 * A) / R; z = -A - Math.sin(a) * R; y = R - Math.cos(a) * R + 0.035 * Math.cos(a); ang = a; }
        else if (s < 4 * A + Math.PI * R) { z = -A + (s - 2 * A - Math.PI * R); y = 2 * R - 0.035; ang = -Math.PI; }
        else { const a = (s - 4 * A - Math.PI * R) / R; z = A + Math.sin(a) * R; y = R + Math.cos(a) * R - 0.035 * Math.cos(a); ang = Math.PI + a; }
        d.position.set(x, y, z); d.rotation.set(ang, 0, 0); d.updateMatrix();
        for (const im of this.shoeMeshes) im.setMatrixAt(t * this.shoeN + i, d.matrix);
      }
    }
    for (const im of this.shoeMeshes) im.instanceMatrix.needsUpdate = true;
    this.spr[0].rotation.x = this.trackOffset[0] / 0.26;
    this.spr[1].rotation.x = this.trackOffset[1] / 0.26;
  }

  trackMove(moved, dh) {
    this.trackOffset[0] += moved + dh * DZ.TX;
    this.trackOffset[1] += moved - dh * DZ.TX;
    this.layoutShoes();
  }

  // Solve for the cutting edge on the actual lift arm, including chassis pitch and roll.
  edgeAt(y) {
    this.blade.parent.updateWorldMatrix(true, false);
    const a = this.blade.parent.matrixWorld.elements;
    const y0 = a[13] + a[5] * DZ.PIV[1] + a[9] * DZ.PIV[2];
    const by = -DZ.PIV[1], bz = DZ.BLADE_Z - DZ.PIV[2];
    let lo = -0.65, hi = 0.24;
    for (let i = 0; i < 12; i++) {
      const t = (lo + hi) / 2;
      const h = y0 + (by * a[5] + bz * a[9]) * Math.cos(t) + (by * a[9] - bz * a[5]) * Math.sin(t);
      if (h > y) lo = t; else hi = t;
    }
    this.blade.rotation.x = (lo + hi) / 2;
    return this.blade.localToWorld(_w.set(0, by, bz));
  }

  placeOnGround(k) {
    super.placeOnGround(k);
    if (this.drive?.blade && this.drive.work) this.applyBlade();
  }

  applyBlade() {
    const cutting = this.drive?.work && this.drive.blade;
    if (cutting) this.edgeAt(this.drive.cut);
    let a = cutting ? this.blade.rotation.x : -(this.bladeT ?? 1) * 0.3;
    this.blade.rotation.x = a;
    // row 67: the blade never goes deeper in the ground than a cut (into a heap's face or up a bank it rises over it,
    // up to twice its raised height). Lowered to push, it cuts where the pass says (pushTool).
    if (!cutting && this.sand && (this.bladeT ?? 1) > 0.5) {
      const pts = this._gPts || (this._gPts = boxPoints(this.blade, new Set(), 1));
      const arm = Math.hypot(DZ.BLADE_Z - DZ.PIV[2], DZ.PIV[1]) || 1.5;
      for (let k = 0; k < 4 && a > -0.65; k++) {
        this.blade.updateMatrixWorld(true);
        const lift = groundLift(this.sand, this.blade, pts, 0.25);
        if (lift <= 0.001) break;
        a = Math.max(-0.65, a - clamp(lift / arm, 0.01, 0.2));
        this.blade.rotation.x = a;
      }
    }
    // ram rod end on the blade's back, in the model frame
    const by = -DZ.PIV[1], bz = DZ.BLADE_Z - DZ.PIV[2];
    const ly = by + 0.62, lz = bz - 0.15;
    this._rb.set(0, DZ.PIV[1] + ly * Math.cos(a) - lz * Math.sin(a), DZ.PIV[2] + ly * Math.sin(a) + lz * Math.cos(a));
    this.liftRam.set(this._ra, this._rb);
  }

  bladeTo(target, dur) {
    return { k: 'anim', dur, fn(k, dt, s) { if (s.from === undefined) s.from = this.bladeT; this.bladeT = lerp(s.from, target, ease(k)); this.work = 0.5; return 0.5; } };
  }

  plan(p) {
    const pos = this.root.position;
    let start = null, end;
    if (p.to) { start = p; end = p.to; }
    else {
      let ux = p.x - pos.x, uz = p.z - pos.z;
      const d = Math.hypot(ux, uz);
      if (d < 2) {
        if (d > 0.3) { ux /= d; uz /= d; } else [ux, uz] = this.fwd();
        end = { x: pos.x + ux * 3, z: pos.z + uz * 3 };
      } else {
        ux /= d; uz /= d;
        end = { x: p.x, z: p.z };
        if (d > 11) start = { x: p.x - ux * 10, z: p.z - uz * 10 };
      }
    }
    const steps = this.bladeT < 0.98 ? [this.bladeTo(1, 0.4)] : [];
    if (start) {
      // the next pass starts back along the lane it just pushed (or the one beside it): it backs straight up to it, as
      // a dozer does on site, rather than turning round, driving there and turning round again (lanework.js laneBack)
      const face = Math.atan2(end.x - start.x, end.z - start.z);
      const lane = backToLane(this, start.x, start.z, face);
      steps.push({ k: 'drive', x: start.x, z: start.z, face, tol: 0.15, lane });
    }
    steps.push(this.bladeTo(0, 0.6));
    steps.push({ k: 'drive', x: end.x, z: end.z, work: true, tool: this.pushTool, speed: 1.1, tol: 0.15 });
    steps.push(this.bladeTo(1, 0.6));
    steps.push(this.straight(-1.0));
    return steps;
  }

  planArea(poly) {
    // a painted stroke: the blade's edge starts just short of where the paint starts and stops a little past where it
    // ends, so the heap it pushes is left as a pile just beyond the paint
    // (lanes in order across the patch, so it only ever backs over to the lane beside: lanework.js sweepLanes)
    if (this.planStroke) return sweepLanes(this.planPasses(poly, DZ.BW * 0.85, { ext0: DZ.BLADE_Z + 0.25, ext1: 0.6 - DZ.BLADE_Z, oneWay: true, cap: 10 }), this.planStroke);
    return this.planPasses(poly, DZ.BW * 0.85, { ext0: 0.8, ext1: 1.4, oneWay: true, cap: 10 });
  }

  // backing up a lane between pushes (lanework.js laneStep); every other drive as usual
  driveStep(dt, s) { return laneStep(this, dt, s, (d, q) => super.driveStep(d, q)); }

  // a pass that still stands well above its level (it cuts only DZ_CUT deep in one go) is pushed again
  orderDone(T) { this.passAgain(T, DZ.BLADE_Z, DZ_REPEAT, DZ_LEFT); }

  // The blade really pushes (sim.js bladePush): it cuts to the level the pass works to (a painted stroke: the ground
  // height where the stroke began; otherwise just under the ground where the pass starts), carries what it cut as a
  // real heap of sand in front of it that grows as it goes, spills off its ends into ridges and over its top when it
  // is full, fills hollows on the way up to that level, and leaves the heap as a pile where the push ends.
  pushTool(dt, v, s) {
    if (v <= 1e-4) return 0.6;
    const { BW, BLADE_Z } = DZ;
    const h = this.heading, fx = Math.sin(h), fz = Math.cos(h), rx = Math.cos(h), rz = -Math.sin(h);
    const P = this.local(0, BLADE_Z);
    const px = P.x, pz = P.z;
    const dx = this.sand.dx;
    if (!s.blade) {
      // Read the unworked grade once. The moving wedge of spoil is not the ground profile.
      s.blade = { band: 1.6 * dx, passFloor: new Map(), maxDepth: DZ_CUT };
      s.origin = { x: px, z: pz };
      s.profile = [];
      const length = Math.hypot(s.x - px, s.z - pz) + BLADE_Z + 1;
      for (let j = 0; j * dx < length; j++) {
        let mean = 0, high = -Infinity;
        for (let i = -2; i <= 2; i++) {
          const l = i * (BW / 2 - 0.1) * 0.5;
          const h0 = this.ground(px + rx * l + fx * j * dx, pz + rz * l + fz * j * dx);
          mean += h0 / 5;
          high = Math.max(high, h0);
        }
        s.profile.push({ mean, high });
      }
      s.grade = this.target?.base ?? s.profile[0].mean - DZ_BITE;
    }
    const d = Math.hypot(px - s.origin.x, pz - s.origin.z);
    const read = a => s.profile[Math.min(s.profile.length - 1, Math.round(a / dx))];
    const bed = read(d), ahead = read(d + 0.35);
    const desired = Math.max(0.02, bed.high - DZ_CUT, ahead.high - DZ_CUT - 0.13,
      Math.min(s.grade, bed.mean - DZ_BITE));
    const level = s.cut === undefined ? desired : clamp(desired, s.cut - dt * 0.8, s.cut + dt * 1.15);
    const edge = this.edgeAt(level);
    s.cut = edge.y;
    s.blade.roll = this.blade.matrixWorld.elements[1];
    const B = this.bo || (this.bo = {});
    const got = this.sand.bladePush(s.blade, edge.x, edge.z, fx, fz, BW / 2 - 0.08, s.cut, DZ_HMAX, B);
    this.berm = B.face;
    const G = this.particles.grains;
    if (got > 0 && G) {
      const y = s.cut + B.face;
      // grains tumbling off the blade's ends as the heap spills out sideways
      if (B.side > 0 && simDice() < 0.15 + Math.min(0.6, B.side * 0.08)) {
        const sd = simDice() < 0.5 ? 1 : -1, ex = px + rx * sd * (BW / 2 + 0.1) + fx * 0.25, ez = pz + rz * sd * (BW / 2 + 0.1) + fz * 0.25;
        G.roll(ex, ez, rx * sd * 0.8 + fx * 0.3, rz * sd * 0.8 + fz * 0.3, B.moist, B.mat);
      }
      // the heap's crest boiling over as it rolls forward, and grains spilling over the top when it is full
      if (B.face > 0.08 && simDice() < dt * (2 + 14 * B.face)) {
        const l = (simDice() - 0.5) * (BW - 0.4);
        G.chips(px + rx * l + fx * (0.15 + B.face * 0.6), y + 0.05, pz + rz * l + fz * (0.15 + B.face * 0.6), 2, B.moist, 1.0 + B.face, B.mat);
      }
      if (B.top > 0 && simDice() < 0.5) {
        const l = (simDice() - 0.5) * (BW - 0.5);
        G.fling(px + rx * l, y + 0.15, pz + rz * l, 0, B.moist, 2, 1.0, 1.2, -fx, -fz, B.mat);
      }
      if (simDice() < dt * 5) { _w.set(px + fx * 0.6, this.ground(px, pz) + 0.1, pz + fz * 0.6); this.particles.dust(_w, 1); }
    }
    const k = clamp(B.face / DZ_HMAX, 0, 1);
    this.slow = 1 - 0.5 * k;
    this.work = clamp(0.3 + 0.6 * k + got / 25, 0.3, 1);
    return 0.75 + 0.25 * k;
  }

  onJobDone() { this.slow = 1; this.berm = 0; }
  onSleep() { this.berm = 0; }

  animate(dt) {
    this.applyBlade();
    // the heap in front of the blade is real sand now (pushTool, sim.js bladePush): the old pretend log stays hidden
    this.sandRoll.visible = false;
  }
}

// ------------------------------------------------------------------ recipe
// What this machine is, in one place: its spec (size, speed, how much it holds), its weight and springs (HEFT), and
// the shared actions it does (actions.js). check.mjs builds every recipe before each push.
export const RECIPE = { cls: Bulldozer, spec: DOZER, heft: HEFT.bulldozer, actions: ['drive', 'survey', 'dig', 'push'] };
