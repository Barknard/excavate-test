import * as THREE from 'three';
import * as D from '../detail.js';
import { trackSag, sagAt, SAG_N } from '../ride.js';
import { Region } from '../region.js';
import { Machine } from './machine.js';
import { BK, CB, DK, LR, RD, Ram, ST, TAU, TEMPLATES, Y, YD, box, cab, cyl, ease, lamp, lampMarker, lerp, marker, mats, pin, poseStep, precleaner, rbox, rails, stack, tailLamps, tube, HEFT } from './kit.js';

// ------------------------------------------------------------------ well driller
// A tracked rotary well-drilling rig: drives up to a spot, lowers four corner outrigger jacks, raises its tall
// hinged drill mast vertical, spins its helical steel auger down into the ground throwing dirt spray until it taps
// the water table (starting a live artesian spring with a geyser splash), then retracts and stows its mast.
const DR = {
  TX: 0.62, A: 0.78, R: 0.2,
  MAST_Y: 1.18, MAST_Z: 1.18, MAST_STOW: -0.92,
  HEAD_TOP: 1.56, HEAD_BOT: 0.05, HEAD_Z: 0.27,
  REACH: 1.45, WORK_R: 0.85, HITS: 10,
  OUT_AT: [[0.76, 0.90], [-0.76, 0.90], [0.76, -0.84], [-0.76, -0.84]],
};
const _axX = new THREE.Vector3(1, 0, 0);
const _lp = new THREE.Vector3();

const DRL = {
  kind: 'driller', label: 'Well Driller', action: 'drill', steer: 'track', speed: 1.25, turnRate: 1.35,
  radius: 1.75, halfSize: { x: 1.0, y: 2.6, z: 1.65 }, boxOffset: { x: 0, y: 0, z: 0.2 },
  discs: [[0.45, 0.92], [-0.45, 0.92]], foot: { l: 0.85, w: 0.62 }, levelMax: [0.18, 0.18],
  voice: { pitch: 0.92, gain: 0.48, kind: 'tracks' },
  prints: { pitch: 0.2, at: [[0.62, 0.72], [0.62, 0], [0.62, -0.72], [-0.62, 0.72], [-0.62, 0], [-0.62, -0.72]], w: 0.34, l: 0.06, a: 0.22 },
  press: [[0.62, 0, 0.9, 0.17, 0.06], [-0.62, 0, 0.9, 0.17, 0.06]],
  dust: [[0.62, -1.0], [-0.62, -1.0]],
  hits: [[0, 0.9, 0], [0.35, 1.3, -0.15], [0, 1.1, -0.9], [0, 2.0, 1.15]],
};

export class WellDriller extends Machine {
  static SPEC = DRL;
  constructor(o) {
    super(o, DRL);
    this.pose = this.rest();
    this.spin = 0;
    this.spinVel = 0;
    this.outrigger = 0;
    this.applyPose();
  }
  rest() { return { mast: DR.MAST_STOW, head: DR.HEAD_TOP, out: 0 }; }

  static buildTemplate() {
    const root = new THREE.Group();
    const m = mats();
    const b = new CB();
    const { TX, A, R, MAST_Y, MAST_Z, HEAD_Z, OUT_AT } = DR;

    // tracked undercarriage: twin track frames, bottom/carrier rollers, front idlers, carbody, mast crossbeam
    for (const sx of [-1, 1]) {
      const x = sx * TX;
      b.add(rbox(0.22, 0.22, A * 2 + 0.06, 0.05), Y, x, R, 0);
      for (const z of [-0.52, -0.26, 0, 0.26, 0.52]) b.add(pin(0.075, 0.28), DK, x, 0.13, z);
      b.add(pin(0.055, 0.26), DK, x, 2 * R - 0.08, 0);
      b.add(box(0.04, 0.1, A * 1.5), DK, x + sx * 0.13, 0.18, 0);
      b.add(pin(0.19, 0.2), DK, x, R, A);
      b.add(pin(0.13, 0.24), BK, x, R, A);
      b.add(pin(0.05, 0.27), ST, x, R, A);
      D.boltRing(b, x + sx * 0.12, R, A, sx > 0 ? 'x' : '-x', 0.1, 5, 0.8);
    }
    b.add(rbox(0.94, 0.24, 1.25, 0.05), DK, 0, 0.36, 0);

    // carrier deck, engine/compressor housing, operator cab, control stand, outrigger sleeves
    b.add(rbox(1.44, 0.16, 2.08, 0.05), Y, 0, 0.56, 0.04);
    b.add(rbox(1.42, 0.34, 0.26, 0.06), Y, 0, 0.72, -0.90);                        // rear bumper/counterweight
    b.addT(box(1.16, 0.10, 0.02), m.hazard, 0, 0.65, -1.035);
    for (const sx of [-1, 1]) b.add(box(0.10, 0.07, 0.03), LR, sx * 0.52, 0.78, -1.035, 0, 0, 0, false);
    tailLamps(b, root, 0.52, 0.78, -1.05, 0.10, 0.07, 'in');

    // left engine & rotary air compressor pack
    b.add(rbox(0.66, 0.52, 1.26, 0.06), Y, -0.34, 0.90, -0.32);
    b.add(box(0.56, 0.03, 1.14), YD, -0.34, 1.165, -0.32);
    b.addT(box(0.02, 0.26, 0.68), m.grille, -0.675, 0.90, -0.34);
    D.louvres(b, -0.676, 0.92, -0.78, 0.34, 0.22, '-x', 4);
    const ex = stack(b, -0.50, 1.16, -0.78, 0.32, 0.045);
    precleaner(b, -0.22, 1.16, -0.72);
    rails(b, [[-0.66, 1.20, -0.82], [-0.68, 1.36, -0.70], [-0.68, 1.36, 0.22], [-0.66, 1.20, 0.30]], 0.016, DK);

    // drill operator console & hydraulic manifold on front-left deck
    b.add(rbox(0.38, 0.34, 0.48, 0.04), DK, -0.40, 0.81, 0.56);
    for (const lz of [0.46, 0.58]) b.add(cyl(0.014, 0.20, 6), ST, -0.40, 1.05, lz, 0.2, 0, 0, false);
    for (const lz of [0.46, 0.58]) b.add(cyl(0.024, 0.04, 8), RD, -0.40, 1.15, lz + 0.02, 0.2, 0, 0, false);

    // compact operator cab on the right so the stowed mast clears beside/above it cleanly
    const roofY = cab(b, { x: 0.36, y: 0.64, z: -0.18, w: 0.60, h: 0.82, d: 0.82, mirror: 1, lever: true });

    // front mast trunnion & ram anchor lugs
    b.add(rbox(0.46, 0.44, 0.34, 0.04), Y, 0, 0.98, MAST_Z);
    b.add(pin(0.055, 0.52), ST, 0, MAST_Y, MAST_Z);
    b.add(box(0.56, 0.12, 0.16), DK, 0, 0.68, 0.52);

    // 4 fixed outer outrigger housings at corners
    for (const [ox, oz] of OUT_AT) {
      b.add(cyl(0.068, 0.46, 10), Y, ox, 0.56, oz);
      b.add(box(0.16, 0.10, 0.10), DK, ox * 0.84, 0.56, oz);
    }

    D.number(b, 8, 0.722, 0.72, -0.82, 'x', 0.55);
    D.number(b, 8, -0.722, 0.72, -0.82, '-x', 0.55);
    D.brand(b, 0.36, 0.70, 0.98, 'z', 0.36);
    const l0 = lamp(b, -0.42, 0.72, 1.06, 1, 0.8);
    const l1 = lamp(b, 0.36, roofY - 0.02, 0.24, 1, 0.7);
    b.build(root);

    marker(root, 'beaconAt', 0.46, roofY, -0.24);
    marker(root, 'exhaustAt', ...ex);
    lampMarker(root, 0, l0, 1, 0.8);
    lampMarker(root, 1, l1, 1, 0.7);

    // sprockets at the back turn with the tracks
    for (let k = 0; k < 2; k++) {
      const sx = k ? 1 : -1;
      const spr = new THREE.Group(); spr.name = 'dspr' + k;
      spr.position.set(sx * TX, R, -A);
      const sp = new CB();
      sp.add(pin(0.18, 0.2), DK);
      sp.add(pin(0.09, 0.24), ST);
      for (let j = 0; j < 8; j++) { const a = j / 8 * TAU; sp.add(box(0.18, 0.055, 0.055), DK, 0, Math.cos(a) * 0.19, Math.sin(a) * 0.19, -a); }
      D.boltRing(sp, sx * 0.11, 0, 0, sx > 0 ? 'x' : '-x', 0.06, 5, 0.7);
      sp.build(spr, { thickness: 0.012 });
      root.add(spr);
    }

    // 4 telescoping corner outrigger jack legs (dout0..dout3)
    OUT_AT.forEach(([ox, oz], idx) => {
      const og = new THREE.Group(); og.name = 'dout' + idx;
      og.position.set(ox, 0.36, oz);
      const ob = new CB();
      ob.add(cyl(0.042, 0.44, 10), ST, 0, 0.22, 0);
      ob.add(rbox(0.24, 0.05, 0.24, 0.02), DK, 0, 0.025, 0);
      ob.build(og, { thickness: 0.012 });
      root.add(og);
    });

    // hinged tall drill mast (dmast)
    const mast = new THREE.Group(); mast.name = 'dmast';
    mast.position.set(0, MAST_Y, MAST_Z);
    const mb = new CB();
    for (const sx of [-1, 1]) {
      mb.add(box(0.055, 2.26, 0.08), Y, sx * 0.15, 0.88, 0.06);
      mb.add(box(0.04, 2.20, 0.04), ST, sx * 0.15, 0.88, 0.12);
    }
    for (const yy of [-0.18, 0.28, 0.74, 1.20, 1.66, 1.98]) {
      mb.add(box(0.32, 0.045, 0.06), DK, 0, yy, 0.02);
    }
    mb.add(rbox(0.34, 0.12, 0.28, 0.03), Y, 0, 2.02, 0.12);                      // crown sheave head
    mb.add(pin(0.06, 0.18), ST, 0, 2.02, 0.20);
    mb.add(box(0.42, 0.12, 0.12), DK, 0, 0.85, -0.06);                             // mast ram lug
    mb.add(tube([[0.10, 0.0, 0.02], [0.14, 0.75, -0.04], [0.12, 1.50, -0.02], [0.06, 1.94, 0.14]], 0.018), BK);
    D.stripe(mb, 0.179, 1.10, 0.06, 0.70, 'x', 'y');
    D.warn(mb, -0.179, 0.55, 0.06, '-x', 0.09);
    mb.build(mast);
    root.add(mast);

    // sliding rotary drive head (dhead)
    const head = new THREE.Group(); head.name = 'dhead';
    head.position.set(0, DR.HEAD_TOP, HEAD_Z);
    const hb = new CB();
    hb.add(rbox(0.28, 0.34, 0.30, 0.04), DK, 0, 0, 0);
    hb.add(box(0.30, 0.07, 0.32), RD, 0, 0.08, 0);                                 // red warning collar
    hb.add(rbox(0.36, 0.28, 0.14, 0.02), Y, 0, 0, -0.16);                          // guide carriage
    hb.add(cyl(0.10, 0.18, 12), ST, 0, 0.25, 0);                                   // top rotary motor
    hb.add(cyl(0.06, 0.10, 12), DK, 0, -0.19, 0);                                  // spindle chuck
    for (const sx of [-1, 1]) D.boltLine(hb, [sx * 0.142, -0.10, 0.08], [sx * 0.142, 0.12, 0.08], 3, sx > 0 ? 'x' : '-x', 0.8);
    hb.build(head);
    mast.add(head);

    // dark-steel helical auger drill stem (dauger)
    const auger = new THREE.Group(); auger.name = 'dauger';
    auger.position.set(0, 0, 0);
    const ab = new CB();
    ab.add(cyl(0.042, 1.42, 10), DK, 0, -0.88, 0);                                 // central kelly stem
    ab.add(cyl(0.068, 0.10, 12), ST, 0, -0.22, 0);                                 // upper drive collar
    // helical spiral flights around the stem (5 turns)
    const helix = [];
    const turns = 5, segs = 44, rF = 0.125;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const a = t * turns * TAU;
      helix.push([Math.cos(a) * rF, -1.48 + t * 1.14, Math.sin(a) * rF]);
    }
    ab.add(tube(helix, 0.024, 48), DK);
    // carbide pilot bit & twin cutter wings
    ab.add(cyl(0.012, 0.14, 10, 0.065), ST, 0, -1.60, 0);
    for (const sx of [-1, 1]) ab.add(box(0.09, 0.06, 0.03), ST, sx * 0.05, -1.53, 0, 0, 0, sx * 0.35);
    ab.build(auger, { thickness: 0.012 });
    head.add(auger);

    return root;
  }

  workProfile() {
    return { reach: DR.REACH, workRadius: DR.WORK_R, hits: DR.HITS };
  }

  rig() {
    this.dmast = this.part('dmast');
    this.dhead = this.part('dhead');
    this.dauger = this.part('dauger');
    this.dout = [0, 1, 2, 3].map((i) => this.part('dout' + i));
    this.spr = [this.part('dspr0'), this.part('dspr1')];
    this.mastRam = new Ram(this.model, 0.045, 0.72, Y, [-0.22, 0.22]);
    this.t1 = new THREE.Vector3();
    this.t2 = new THREE.Vector3();

    let g = TEMPLATES.get('drShoe');
    if (!g) {
      const shoe = new CB();
      shoe.add(box(0.34, 0.05, 0.14), BK);
      shoe.add(box(0.34, 0.035, 0.03), BK, 0, -0.04, 0.025);
      shoe.add(box(0.04, 0.04, 0.08), DK, 0.08, 0.04, 0);
      shoe.add(box(0.04, 0.04, 0.08), DK, -0.08, 0.04, 0);
      g = new THREE.Group();
      shoe.build(g, { thickness: 0.01, shadows: false });
      TEMPLATES.set('drShoe', g);
    }
    const { A, R } = DR;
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

  feelTracks(k) { if (trackSag(this, this.sag, DR.TX, DR.A, k)) this.layoutShoes(); }

  layoutShoes() {
    const d = this.dummy, P = this.perim, { A, R, TX } = DR;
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
    this.spr[0].rotation.x = this.trackOffset[0] / DR.R;
    this.spr[1].rotation.x = this.trackOffset[1] / DR.R;
  }

  trackMove(moved, dh) {
    this.trackOffset[0] += moved + dh * DR.TX;
    this.trackOffset[1] += moved - dh * DR.TX;
    this.layoutShoes();
  }

  levelK() { return this.outrigger || 0; }

  applyPose() {
    const p = this.pose;
    if (!p) return;
    if (this.dmast) this.dmast.rotation.x = p.mast;
    if (this.dhead) this.dhead.position.y = p.head;
    if (this.dauger) this.dauger.rotation.y = this.spin;
    this.outrigger = p.out;
    if (this.dout) {
      const oy = lerp(0.36, 0.02, p.out);
      for (const og of this.dout) if (og) og.position.y = oy;
    }
    if (this.mastRam) {
      this.t1.set(0, 0.68, 0.52);
      this.t2.set(0, 0.85, -0.06).applyAxisAngle(_axX, p.mast).add(_lp.set(0, DR.MAST_Y, DR.MAST_Z));
      this.mastRam.set(this.t1, this.t2);
    }
  }

  animate(dt) {
    if (this.spinVel > 0) this.spin = (this.spin + this.spinVel * (dt || 0)) % TAU;
    this.applyPose();
  }

  drillTipWorld() {
    const [fx, fz] = this.fwd();
    const p = this.root.position;
    return [p.x + fx * DR.REACH, p.z + fz * DR.REACH];
  }

  // complete drill sequence at world (x, z): drive/align over (tx, tz) if needed, lower outriggers & raise mast (0.65 s),
  // spin auger & plunge downward (2.2 s) with progressive steep cuts + spray/dust + tock, tap water table (addUserSpring +
  // water geyser + valve audio), retract auger (0.45 s), raise outriggers & tilt mast back (0.75 s)
  drillSteps(x, z) {
    const [tx, tz] = this.clampXZ(x, z, 0.8);
    let collarGrade,contact=null;
    const tip=new THREE.Vector3();
    const [bx, bz] = this.drillTipWorld();
    const steps = [];
    if (Math.hypot(bx - tx, bz - tz) > 0.45) {
      if (this.pose.mast > DR.MAST_STOW + 0.05 || this.pose.out > 0.05) {
        steps.push(poseStep(0.55, () => this.rest()));
      }
      steps.push(...this.approachFront({ x: tx, z: tz }, DR.REACH));
    }
    steps.push(
      poseStep(0.65, () => ({ mast: 0, head: DR.HEAD_TOP, out: 1 }), () => {
        this.work = 0.5;
        return 0.55;
      }),
      {
        k: 'anim', dur: 2.2, fn(k, dt, s) {
          this.spinVel = 24;
          this.pose.mast = 0;
          this.pose.out = 1;
          this.pose.head = lerp(DR.HEAD_TOP, DR.HEAD_BOT, ease(k));
          // Evaluate this frame's pose before reading the bit. The carbide
          // pilot is centred 1.60 m below the drive and extends another .07.
          this.dmast.rotation.x=0;
          this.dhead.position.y=this.pose.head;
          this.dauger.localToWorld(tip.set(0,-1.67,0));
          const sand=this.sand, x=tip.x, z=tip.z;
          if(sand?.inside(x,z,.32)){
            const g=sand.heightAt(x,z);
            const penetration=g-tip.y;
            if(penetration>.002 && (s.lastCut===undefined || s.lastCut-tip.y>.033 || k>=1)){
              const radius=Math.min(.265,.09+Math.max(0,(collarGrade??g)-tip.y)*.57);
              const got=sand.bore(x,z,radius,Math.max(.05,tip.y),8,this.mo);
              if(got>0){
                s.lastCut=tip.y;
                collarGrade??=g;
                contact={x,z};
                this.particles?.spray?.({x,y:g+.025,z},Math.min(4,Math.ceil(got*3)),this.mo.mat);
                if(!s.struck || s.struck-tip.y>.11){
                  this.audio?.tock?.();s.struck=tip.y;
                  this.shake=Math.max(this.shake,.1);
                }
              }
            }
          }
          if (k >= 1) this.spinVel = 12;
          this.work = 0.95;
          return 0.85;
        },
      },
      {
        k: 'call', fn() {
          if(!contact)return;
          const sand = this.sand, {x:tx,z:tz}=contact;
          if (sand && sand.inside(tx, tz, 0.3)) {
            const g = sand.heightAt(tx, tz);
            if (typeof sand.addUserSpring === 'function') sand.addUserSpring(tx,tz,12,collarGrade,true);
            if (this.particles && this.particles.water) {
              for (let i = 0; i < 14; i++) {
                this.particles.water({ x: tx + (Math.random() - 0.5) * 0.25, y: g + 0.18 + Math.random() * 0.25, z: tz + (Math.random() - 0.5) * 0.25 }, { x: Math.random()-0.5, y: 1.7 + Math.random(), z: Math.random()-0.5 }, 1);
              }
            }
            // The water jet is separate from actual spoil emitted at the cutting point.
          }
          if (this.audio && this.audio.valve) this.audio.valve();
          this.shake = Math.max(this.shake, 0.28);
        },
      },
      poseStep(0.45, () => ({ mast: 0, head: DR.HEAD_TOP, out: 1 }), () => {
        this.spinVel = 10;
        this.work = 0.6;
        return 0.55;
      }),
      { k: 'call', fn() { this.spinVel = 0; } },
      poseStep(0.75, () => this.rest(), () => {
        this.spinVel = 0;
        this.work = 0.35;
        return 0.45;
      }),
    );
    return steps;
  }

  onOrder(t) { return this.drillSteps(t.x, t.z); }

  plan(o) { return this.drillSteps(o.x, o.z); }

  areaSteps(reg) { return this.planArea(reg); }

  planArea(poly) {
    const reg = poly instanceof Region ? poly : Region.from(poly, this.sand.size);
    if (!reg || !reg.count) return [];
    const raw = reg.cover(3.6, 3, 0.6);
    const out = [];
    for (const sp of raw) {
      if (out.length >= 3) break;
      if (out.some((q) => Math.hypot(q.x - sp.x, q.z - sp.z) < 2.6)) continue;
      out.push({ x: sp.x, z: sp.z, seq: sp.seq });
    }
    if (!out.length) {
      const I = reg.info();
      out.push({ x: I.cx, z: I.cz, seq: 0 });
    }
    return out;
  }

  onStop() {
    this.spinVel = 0;
    this.steps.push(poseStep(0.65, () => this.rest()));
  }
  onSleep() { this.spinVel = 0; }
}

// ------------------------------------------------------------------ recipe
export const RECIPE = { cls: WellDriller, spec: DRL, heft: HEFT.driller, actions: ['drive', 'survey', 'drill'] };
