import { emblem as fleetBadge } from '../detail.js';
import * as THREE from 'three';
import * as FD from '../fleetdetail.js';
import { Machine } from './machine.js';
import { laneStep, sweepLanes } from '../lanework.js';
import { GROUND, KIND } from '../materials.js';
import { BK, CB, CH, DK, LR, ST, TAU, Y, YD, axle, box, clamp, cyl, lamp, lampMarker, tailLamps, marker, mats, pin, rails, rbox, stack, torus, wrapAngle, HEFT } from './kit.js';

// ======================================================================================================================
//                                                    Road roller
// ======================================================================================================================
const ROLLER = {
  kind: 'roller', label: 'Road Roller', action: 'roll', steer: 'wheel', speed: 1.3, turnR: 2.4,
  radius: 2.1, halfSize: { x: 1.1, y: 2.35, z: 1.65 }, boxOffset: { x: 0, y: 0, z: -0.08 },
  discs: [[0.9, 1.08], [-0.85, 1.05]], foot: { l: 0.95, w: 0.9 },
  voice: { pitch: 1.1, gain: 0.4, kind: 'diesel' },
  prints: { pitch: 0.18, at: [[0.72, -0.95], [-0.72, -0.95]], w: 0.4, l: 0.05, a: 0.1 },
  press: [[0.72, -0.95, 0.35, 0.2, 0.08], [-0.72, -0.95, 0.35, 0.2, 0.08]],
  dust: [[0.72, -1.3], [-0.72, -1.3]],
  hits: [[0, 1.0, -0.8], [0, 1.6, -0.3], [0, 0.6, 0.95]],
};
// Row 103: the drum vibrates while it rolls a strip, as a vibratory roller's does (and stops when it stands, so it never
// shakes a hole in one spot). amp: how far the drum shivers (m); reach: how far beside and ahead of the drum the shaking
// carries (m); every: how often it looks round for loose ground (s); tan: a slope of loose ground that steep (about 30
// degrees, where dry sand rests at 38) gives way and slides down; size: how big a slide (m); hop: loose grains dancing
// at the drum's ends (one every this many s)
// Row 106: the slope that gives way is no longer one figure for every ground. Shaken grains settle a little flatter
// than the same stuff heaped up at rest, so it is settle x the ground's own loose angle of repose (materials.js GROUND
// loose: dry, dampest, soaked, by its moisture as feelOf reads it): dry sand 33 -> 30 degrees (tan 0.58, as before),
// damp sand up to 48 degrees, gravel 35, dry soil 32. tan stays as the figure for ground with no entry.
const VIB = { amp: 0.012, reach: [1.15, 2.0], every: 0.3, tan: 0.58, settle: 0.91, size: 0.2, hop: 0.08 };
// the slope (tan) that loose ground of kind g at moisture wet gives way at under the drum's shaking
export function vibTan(g, wet) {
  const G = GROUND[g];
  if (!G || !G.loose) return VIB.tan;
  const L = G.loose, u = wet >= G.mMax ? 1 : wet <= 0 ? 0 : wet / G.mMax, p = G.mPeak;
  const ang = u <= p ? L[0] + (L[1] - L[0]) * u / p : L[1] + (L[2] - L[1]) * (u - p) / (1 - p);
  return Math.tan(ang * VIB.settle * Math.PI / 180);
}
// the kinds of ground a shaking drum makes slide (loose grains; clay, mud, rock, turf, snow and road hold)
const VIB_LOOSE = new Set([KIND.sand, KIND.soil, KIND.gravel, KIND.coarsesand, KIND.crushedstone, KIND.roadbase, KIND.rubble]);
// (the shiver and the dancing grains are only for show: they draw on their own dice, so shaking never changes what else
// happens in the game; where to look for a slide uses them too, so a slide lands the same way each run)
let dice = 2654435769;
const ownDice = () => { dice ^= dice << 13; dice ^= dice >>> 17; dice ^= dice << 5; return (dice >>> 0) / 4294967296; };

export class RoadRoller extends Machine {
  static SPEC = ROLLER;
  constructor(o) { super(o, new.target.SPEC); this.rollAcc = 0; this.vib = 0; this.vibOn = 0; this.vibT = 0; this.hopT = 0; }

  static buildTemplate() {
    const root = new THREE.Group();
    const m = mats();
    const b = new CB();
    b.add(box(0.4, 0.35, 0.3), DK, 0, 0.75, 0.1);                                   // hinge
    b.add(rbox(1.2, 0.45, 1.5, 0.06), Y, 0, 0.82, -0.85);
    b.add(rbox(1.15, 0.52, 1.0, 0.08), Y, 0, 1.28, -1.2);
    b.add(box(1.05, 0.04, 0.95), YD, 0, 1.55, -1.2);
    b.addT(box(0.8, 0.34, 0.02), m.grille, 0, 1.26, -1.71);
    b.addT(box(1.1, 0.12, 0.02), m.hazard, 0, 0.84, -1.61);
    for (const sx of [-1, 1]) {
      b.addT(box(0.02, 0.24, 0.6), m.grille, sx * 0.585, 1.3, -1.2);
      b.add(box(0.12, 0.08, 0.03), LR, sx * 0.45, 1.05, -1.61, 0, 0, 0, false);
      b.add(box(0.5, 0.05, 0.8), Y, sx * 0.72, 1.07, -0.95);                       // fenders
    }
    tailLamps(b, root, 0.45, 1.05, -1.625, 0.12, 0.08, 'in');                       // brake and reverse lights (lights.js)
    // operator platform under a canopy
    b.add(box(1.1, 0.06, 0.7), DK, 0, 1.06, -0.25);
    b.add(rbox(0.36, 0.4, 0.12, 0.04), BK, 0, 1.42, -0.5);
    b.add(rbox(0.36, 0.08, 0.32, 0.03), BK, 0, 1.22, -0.36);
    b.add(cyl(0.03, 0.42, 8), DK, 0, 1.28, 0.02, -0.4, 0, 0);
    b.add(torus(0.13, 0.016, 14, 5), BK, 0, 1.48, 0.07, -1.0, 0, 0, false);
    for (const [px, pz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) b.add(box(0.07, 0.98, 0.07), DK, px * 0.56, 1.56, -0.27 + pz * 0.36);
    b.add(rbox(1.3, 0.08, 0.98, 0.03), Y, 0, 2.08, -0.27);
    for (const sx of [-1, 1]) rails(b, [[sx * 0.56, 1.1, 0.1], [sx * 0.62, 1.35, 0.15], [sx * 0.62, 1.35, -0.62]], 0.018, DK);
    const ex = stack(b, 0.4, 1.55, -1.45, 0.45);
    const l0 = lamp(b, 0.42, 2.02, 0.12), l1 = lamp(b, -0.42, 2.02, 0.12);
    FD.rollerBody(b);
    if(this.SPEC.kind!=='padfoot')fleetBadge(b,-.10,2.126,-.20,.71);
    b.build(root);
    marker(root, 'beaconAt', 0.3, 2.12, -0.5);
    marker(root, 'exhaustAt', ...ex);
    lampMarker(root, 0, l0); lampMarker(root, 1, l1);
    axle(root, 'wR', [0.72, -0.72], 0.5, 0.42, -0.95, Y, { lugs: 0 });
    // front frame with the steel drum in its yoke
    const front = new THREE.Group(); front.name = 'front';
    front.position.set(0, 0, 0.15);
    front.userData.contact = { r: 0.55, radius:.56, xs: [0.95, -0.95], hub: [0, 0.55, 0.8] };   // the drum's yoke rocks over ridges
    const f = new CB();
    for (const sx of [-1, 1]) {
      f.add(box(0.08, 0.72, 0.95), Y, sx * 1.04, 0.72, 0.8);
      f.add(box(0.1, 0.12, 0.12), DK, sx * 1.04, 0.55, 0.8);
    }
    f.add(rbox(2.2, 0.18, 0.55, 0.05), Y, 0, 1.16, 0.75);
    f.addT(box(2.0, 0.12, 0.02), m.hazard, 0, 1.16, 1.03);
    f.add(box(1.95, 0.05, 0.06), DK, 0, 0.38, 1.38);                                 // scraper bar
    f.add(pin(0.025, 1.9), ST, 0, 1.05, 1.06, 0, 0, 0, false);                       // spray bar
    f.add(box(0.4, 0.3, 0.3), DK, 0, 0.75, 0.0);
    FD.rollerFront(f);
    f.build(front);
    const drum = new THREE.Group(); drum.name = 'drum';
    drum.position.set(0, 0.55, 0.8);
    const dm = new CB();
    dm.add(cyl(0.55, 1.9, 30).rotateZ(Math.PI / 2), ST);
    for (const sx of [-1, 1]) {
      dm.add(cyl(0.56, 0.05, 30).rotateZ(Math.PI / 2), DK, sx * 0.93, 0, 0);
      dm.add(cyl(0.2, 0.07, 14).rotateZ(Math.PI / 2), Y, sx * 0.97, 0, 0);
      for (let k = 0; k < 5; k++) { const a = k / 5 * TAU; dm.add(cyl(0.04, 0.06, 6).rotateZ(Math.PI / 2), CH, sx * 0.98, Math.cos(a) * 0.32, Math.sin(a) * 0.32, 0, 0, 0, false); }
    }
    FD.rollerDrum(dm);
    dm.build(drum);
    front.add(drum);
    root.add(front);
    return root;
  }

  // row 104: what its tool reaches and holds, for the router and job planner (machines/profile.js)
  workProfile() {
    return { drumWidth: 1.9 };   // (the drum's yoke, userData.contact xs: 0.95 each side)
  }
  rig() { this.front = this.part('front'); this.drum = this.part('drum'); this.wR = this.part('wR'); }

  plan(o) {
    const pos = this.root.position;
    let ux = o.x - pos.x, uz = o.z - pos.z;
    const d = Math.hypot(ux, uz);
    const steps = [];
    if (o.to) {
      // a strip is rolled forward and then back on the same line, as a roller works on site: it never turns round on
      // what it rolls. It comes onto the strip lined up with it (a painted stroke: its way); just back from the strip
      // beside, still facing the job's way, it eases over into this one as it rolls forward (overlapping the last).
      const face = Math.atan2(o.to.x - o.x, o.to.z - o.z), [lx, lz] = this.toLocal(o.x, o.z);
      // (the strip must be long enough to ease over that far without a hard turn: about 4.5 m along for each 1.6 m over)
      const L = Math.hypot(o.to.x - o.x, o.to.z - o.z);
      const beside = Math.abs(wrapAngle(face - this.heading)) < 0.5 && lz > -1.5 && lz < 2.5 && Math.abs(lx) < Math.min(6, 0.4 * L);
      if (!beside) steps.push({ k: 'drive', x: o.x, z: o.z, face, tol: 0.5 });
      steps.push(beside ? { k: 'drive', x: o.to.x, z: o.to.z, face, work: true, tool: this.rollTool, tol: 0.35, workRoute: false }
        : { k: 'drive', x: o.to.x, z: o.to.z, work: true, tool: this.rollTool, tol: 0.35 });
      steps.push({ k: 'drive', x: o.x, z: o.z, face, lane: true, work: true, tool: this.rollTool, tol: 0.35 });
      return steps;
    }
    if (d < 2.5) { [ux, uz] = this.fwd(); steps.push({ k: 'drive', x: pos.x + ux * 3, z: pos.z + uz * 3, work: true, tool: this.rollTool, tol: 0.3 }); }
    else steps.push({ k: 'drive', x: o.x, z: o.z, work: true, tool: this.rollTool, tol: 0.35 });
    steps.push(this.straight(-2.4, { work: true, tool: this.rollTool }));
    steps.push(this.straight(2.4, { work: true, tool: this.rollTool }));
    return steps;
  }
  // strips side by side, each rolled forward and back, all the same way round (a painted stroke: strip by strip from its
  // start outward, lanework.js sweepLanes). 1.6 apart under a 1.85 drum: each overlaps the last a little.
  planArea(poly) { return sweepLanes(this.planPasses(poly, 1.6, { ext0: 0.6, ext1: 0.6, oneWay: true }), this.planStroke); }
  // rolling back along the strip (lanework.js laneStep); every other drive as usual
  driveStep(dt, s) { return laneStep(this, dt, s, (d, q) => super.driveStep(d, q)); }

  // the drum evens out and presses down whatever it rolls over, leaving a smooth band
  rollTool(dt, v) {
    const av = Math.abs(v);
    if (av <= 1e-4) return 0.5;
    if (av > 0.004) { this.vibOn = 0.25; this.shakeNear(dt); }   // row 103: rolling, the drum vibrates
    const h = this.heading, fx = Math.sin(h), fz = Math.cos(h);
    const C = this.local(0, 0.95);
    // rolling back over the strip it just rolled: where the band under the drum is already flat there is nothing to
    // press (and nothing for the ground to redraw), so it only rolls
    if (v < 0 && this.flatUnder(C.x, C.z, fx, fz)) { this.work = 0.6; return 0.65; }
    if (this.sand.inside(C.x, C.z, 0.8)) this.sand.flattenRect(C.x, C.z, fx, fz, 0.32, 0.95, 0.35);
    this.rollAcc += av;
    if (this.terrain && this.rollAcc > 0.1) {
      this.rollAcc = 0;
      if (this.sand.inside(C.x, C.z, 0.8)) this.terrain.stamp(C.x, C.z, h, 1.85, 0.12, 0.05);
    }
    this.work = 0.6;
    return 0.65;
  }

  // Row 103: the vibrating drum shakes the ground round it. Every VIB.every s it feels one spot beside or ahead of the
  // drum (VIB.reach); loose ground standing steeper there than shaken grains can hold (VIB.tan) slides down a little
  // (sim.js slump), so a heap or a bank next to the strip slumps as the roller goes by
  shakeNear(dt) {
    if ((this.vibT -= dt) > 0 || !this.sand) return;
    this.vibT = VIB.every;
    const S = this.sand, h = this.heading, fx = Math.sin(h), fz = Math.cos(h);
    const C = this.local(0, 0.95), r = VIB.reach[0] + (VIB.reach[1] - VIB.reach[0]) * ownDice();
    // a spot round the drum: either side of it or ahead of it, wherever the drum is going
    const a = (ownDice() - 0.5) * Math.PI * 1.6 + (ownDice() < 0.5 ? Math.PI / 2 : -Math.PI / 2);
    const lx = Math.sin(a) * r, lz = Math.abs(Math.cos(a)) * r * (this.v < 0 ? -0.6 : 0.6);
    const x = C.x + fz * lx + fx * lz, z = C.z - fx * lx + fz * lz, e = 0.15;
    if (!S.inside(x, z, 0.6) || !VIB_LOOSE.has(S.materialAt(x, z))) return;
    const st = S.groundFeel(x, z, this._vf || (this._vf = {})).state;
    if (st !== 'dry' && st !== 'damp') return;
    const gx = (S.heightAt(x + e, z) - S.heightAt(x - e, z)) / (2 * e), gz = (S.heightAt(x, z + e) - S.heightAt(x, z - e)) / (2 * e);
    const g = Math.hypot(gx, gz), k = S.cellAt ? S.cellAt(x, z) : -1;
    if (g < (k >= 0 && S.m ? vibTan(S.mat[k], S.m[k]) : VIB.tan)) return;
    const [ci, cj] = S.toCell(x, z);
    const R = Math.random;
    Math.random = ownDice;
    try { S.slump(Math.round(ci), Math.round(cj), -gx / g, -gz / g, VIB.size); } finally { Math.random = R; }
    this.slumps = (this.slumps || 0) + 1;
  }

  // is the ground under the drum's band (0.95 either side of its middle, x, z) within 4 mm of level?
  flatUnder(x, z, fx, fz) {
    let lo = Infinity, hi = -Infinity;
    for (const [a, b] of [[0, 0], [0.3, 0.9], [-0.3, 0.9], [0.3, -0.9], [-0.3, -0.9]]) {
      const px = x + fx * a + fz * b, pz = z + fz * a - fx * b;
      if (!this.sand.inside(px, pz, 0.2)) return false;
      const g = this.sand.heightAt(px, pz);
      lo = Math.min(lo, g); hi = Math.max(hi, g);
    }
    return hi - lo < 0.004;
  }

  animate(dt) {
    const st = clamp(this.kappa * 1.1, -0.45, 0.45);
    this.steerVis += (st - this.steerVis) * Math.min(1, dt * 4);
    this.front.rotation.y = this.steerVis;
    this.drum.rotation.x = this.travel / 0.55;
    this.wR.rotation.x = this.travel / 0.5;
    // row 103: the drum shivers on its mounts while it vibrates, winding up and down over about a quarter second,
    // and loose grains dance at its ends
    this.vibOn -= dt;
    const want = this.vibOn > 0 && this.state === 'working' ? 1 : 0;
    this.vib += (want - this.vib) * Math.min(1, dt * 5);
    if (this.vib < 0.01) { if (this.vib > 0) { this.vib = 0; this.drum.position.set(0, 0.55, 0.8); } return; }
    const A = VIB.amp * this.vib;
    this.drum.position.set((ownDice() - 0.5) * A * 0.5, 0.55 + (ownDice() - 0.5) * A * 2, 0.8 + (ownDice() - 0.5) * A);
    if ((this.hopT -= dt) <= 0 && this.particles && this.sand) {
      this.hopT = VIB.hop / this.vib;
      const sx = ownDice() < 0.5 ? -1 : 1, P = this.local(sx * (1.0 + ownDice() * 0.3), 0.95 + (ownDice() - 0.5) * 0.9);
      if (this.sand.inside(P.x, P.z) && VIB_LOOSE.has(this.sand.materialAt(P.x, P.z))) {
        const pt = this.particles, c = pt.fineColour(P, -1, false), y = this.ground(P.x, P.z) + 0.02;
        const R = Math.random;
        Math.random = ownDice;
        try { pt.spawn(1, P.x, y, P.z, (ownDice() - 0.5) * 0.4, 0.6 + ownDice() * 0.6, (ownDice() - 0.5) * 0.4, 0.06 + ownDice() * 0.04, 0.5, c, 0, 1, 0); } finally { Math.random = R; }
      }
    }
  }
}

// ------------------------------------------------------------------ recipe
// What this machine is, in one place: its spec (size, speed, how much it holds), its weight and springs (HEFT), and
// the shared actions it does (actions.js). check.mjs builds every recipe before each push.
export const RECIPE = { cls: RoadRoller, spec: ROLLER, heft: HEFT.roller, actions: ['drive', 'survey', 'roll'] };
