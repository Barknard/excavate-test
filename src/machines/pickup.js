import { emblem as fleetBadge, wordmark as fleetName } from '../detail.js';
import * as THREE from 'three';
import { Machine } from './machine.js';
import { BK, CB, CH, DK, LR, OR, RB, RD, ST, WH, Y, YD, AMB, axle, box, cab, clamp, cyl, lamp, lampMarker, tailMarkers, lightBarMarker, marker, mats, rbox, steerWheel, torus, tube, HEFT } from './kit.js';
import { addWinch } from '../winch.js';

// ======================================================================================================================
//                                              Site pickup (the site manager)
// ======================================================================================================================
// The site manager's pickup truck: a white Silverado-style 4x4 with a yellow stripe, a full-width amber light bar on the roof,
// two traffic cones, a toolbox and a spare wheel in the bed. A lifted 4x4: tall springs, big knobbly mud tyres, a
// snorkel, a black deer guard over the grille and a winch in the front bumper. Its tyres grip soft and slippery ground
// better than a plain truck's (HEFT tread, ride.js). Standing trees are too strong for it: it steers round them and
// never pushes one over (spareTrees: contact.js, the preserve's route planner in travel.js). It never digs or carries
// sand. It is the boss's truck:
//   - a quick build: once the plan is placed (buildjob.js), it drives the site first, a short loop with a few stops,
//     and at each stop it has a look at the ground (a soft ring spreads out under it while it looks). What it finds
//     (the kinds of ground, rock, how wet, standing water, how bumpy, rocks and trees lying there) goes to the foreman
//     (foreman.js), who puts the steps in order and shows them as picture cards (sitecards.js); then the fleet builds.
//   - a painted patch: the same survey of the patch, then the foreman plans the work for it (break rock, fell trees,
//     dig the high spots, spread, grade, wet if dry, roll) and hands the steps out one after the other on the radio.
//   - a tap on the sand: it just drives there, like any machine.
//   - the winch (its job ring's second picture, a hook on a cable): a patch painted over a stuck machine pulls it free
//     (out of the mud or the hole it is in); over a log or a small rock it drags it a few steps toward the truck.
//     The winch itself is shared code (winch.js), so another machine can be given one.
// Cheap: one template merged like every other machine (createFleet's mergeMachine), and the look ring is one small
// mesh shown only while it looks.
//
// API (on top of the shared Machine API, vehicles.js head):
//   surveyArea(region, done(found, complete)) -> true   drive the area and look at it; done is called once, with the
//                       foreman's findings (foreman.js newFound) and whether every stop was looked at
//   surveying (the survey under way, or null)       found (the findings so far)
const PICK = {
  kind: 'pickup', label: 'Site Pickup', action: 'survey', steer: 'wheel', speed: 2.7, turnR: 2.4, helps: false, capacity: 0,
  radius: 2.1, halfSize: { x: 1.0, y: 2.26, z: 2.12 }, boxOffset: { x: 0, y: 0, z: 0.08 },
  discs: [[1.0, 0.98], [-0.92, 0.98]], foot: { l: 1.1, w: 0.84 },
  voice: { pitch: 1.12, gain: 0.34, kind: 'diesel' },
  prints: { pitch: 0.2, at: [[0.84, 1.15], [-0.84, 1.15], [0.84, -1.05], [-0.84, -1.05]], w: 0.36, l: 0.08, a: 0.2 },
  dust: [[0.84, -1.5], [-0.84, -1.5]],
  hits: [[0, 1.37, 1.2], [0, 1.67, 0], [0, 1.37, -1.2]],
  spareTrees: true,   // trees are too strong for it: it goes round them (contact.js, travel.js)
  alwaysLit: true, beaconScale: 0.85,
};
// its springs: light and bouncy, a little lean in the turns (the other machines' weights are in kit.js HEFT)
// tread: its knobbly 4x4 tyres grip soft, wet and slippery ground about a third better than a plain truck's (ride.js)
if (!HEFT.pickup) HEFT.pickup = { mass: 0.75, spread: 1.15, bounce: 1.15, lean: 0.16, freq: 2.6, damp: 0.3, ruts: true, tread: 1.35 };

const LOOK = 1.6;          // seconds it stands and looks at each stop
const STOPS_MAX = 4;       // a few stops round the area, never more
const RING_R = 3.2;        // how far the look ring spreads
const LIFT = 0.22;         // the lift kit: the whole body stands this much higher on its springs
const WR = 0.5, WW = 0.4, WX = 0.84;   // the mud tyres: radius, width, how far out

export class PickupTruck extends Machine {
  static SPEC = PICK;
  constructor(o) {
    super(o, PICK); this.surveying = null; this.found = null; this.winching = null;
    this.spareTrees = true;
  }

  static buildTemplate() {
    // the 4x4 on its lift kit: the wheels, axles and springs on `top`, the whole body on `root`, LIFT higher
    const top = new THREE.Group();
    const root = new THREE.Group(); root.name = 'lifted'; root.position.y = LIFT; top.add(root);
    const m = mats();
    const b = new CB();
    // ladder frame and the body: one long white shell from the front bumper to the tailgate, a yellow stripe along it
    for (const sx of [-1, 1]) b.add(box(0.12, 0.14, 3.4), DK, sx * 0.4, 0.5, -0.05);
    b.add(rbox(1.64, 0.4, 3.76, 0.08), WH, 0, 0.8, -0.05);
    b.add(box(1.665, 0.075, 3.62), Y, 0, 0.723, -0.05, 0, 0, 0, false);
    // the hood, a touch lower than the cab's sills, with a bulge down the middle
    b.add(rbox(1.6, 0.2, 1.16, 0.08), WH, 0, 1.08, 1.2);
    b.add(rbox(0.6, 0.06, 1.0, 0.03), WH, 0, 1.19, 1.18);
    // the front: a big dark grille with a chrome bar, chrome bumper, headlights and amber corner lights
    b.add(rbox(1.3, 0.38, 0.06, 0.03), DK, 0, 0.88, 1.8);
    b.addT(box(1.16, 0.28, 0.02), m.grille, 0, 0.87, 1.835);
    b.add(box(1.24, 0.05, 0.03), CH, 0, 0.88, 1.85, 0, 0, 0, false);
    offRoadFront(b);   // a steel bumper with the winch in it, the deer guard, tow hooks, a skid plate
    b.add(rbox(1.72, 0.14, 0.16, 0.05), CH, 0, 0.6, -1.97);
    const l0 = lamp(b, 0.62, 0.95, 1.82), l1 = lamp(b, -0.62, 0.95, 1.82);
    for (const sx of [-1, 1]) {
      b.add(box(0.12, 0.06, 0.03), AMB, sx * 0.74, 0.78, 1.83, 0, 0, 0, false);
      b.add(box(0.1, 0.24, 0.04), LR, sx * 0.74, 0.9, -1.96, 0, 0, 0, false);       // tail lights
      b.add(box(0.12, 0.1, 1.0), DK, sx * 0.84, 0.86, 1.12);                        // wheel arch flares
      b.add(box(0.12, 0.1, 1.0), DK, sx * 0.84, 0.86, -1.04);
      b.add(box(0.16, 0.05, 1.05), DK, sx * 0.88, 0.58, 0.04);                       // running boards
      b.add(box(0.3, 0.26, 0.03), BK, sx * 0.72, 0.5, -1.62, 0, 0, 0, false);       // mud flaps
    }
    // the cab: glass all round, the site manager at the wheel (detail.js driver), mirrors both sides
    const roofY = cab(b, { y: 1.0, z: 0.02, w: 1.52, h: 0.74, d: 1.18, frame: WH, roof: WH, mirror: 2, livery: false });
    // the light bar on the roof: a dark rail across the whole roof, the amber light bar on it (lights.js LightBar)
    b.add(rbox(1.5, 0.07, 0.24, 0.03), DK, 0, roofY + 0.03, 0.1);
    for (const sx of [-1, 1]) b.add(box(0.06, 0.08, 0.06), DK, sx * 0.66, roofY + 0.0, 0.1, 0, 0, 0, false);
    // the bed: a dark floor, white sides and tailgate with dark rail caps, a cab guard
    b.add(box(1.5, 0.04, 1.28), DK, 0, 1.01, -1.26);
    for (const sx of [-1, 1]) {
      b.add(rbox(0.07, 0.36, 1.32, 0.03), WH, sx * 0.785, 1.18, -1.27);
      b.add(box(0.1, 0.03, 1.32), DK, sx * 0.785, 1.375, -1.27, 0, 0, 0, false);
    }
    b.add(rbox(1.6, 0.36, 0.07, 0.03), WH, 0, 1.18, -1.92);
    b.add(box(1.6, 0.03, 0.1), DK, 0, 1.375, -1.92, 0, 0, 0, false);
    b.add(box(0.36, 0.05, 0.02), CH, 0, 1.24, -1.96, 0, 0, 0, false);              // tailgate handle
    b.add(box(1.5, 0.3, 0.04), DK, 0, 1.18, -0.6);                                  // front wall of the bed
    // in the bed: two traffic cones (orange, a white band) and a yellow toolbox
    for (const [x, z] of [[0.38, -1.52], [0.08, -1.7]]) {
      b.add(box(0.26, 0.03, 0.26), OR, x, 1.045, z);
      b.add(cyl(0.11, 0.3, 10, 0.025), OR, x, 1.2, z);
      b.add(cyl(0.076, 0.06, 10, 0.055), WH, x, 1.22, z, 0, 0, 0, false);
    }
    b.add(rbox(0.5, 0.2, 0.26, 0.03), Y, -0.42, 1.13, -0.95);
    b.add(box(0.2, 0.03, 0.04), DK, -0.42, 1.245, -0.95, 0, 0, 0, false);
    b.add(rbox(0.12, 0.06, 0.08, 0.02), YD, -0.42, 1.27, -0.95, 0, 0, 0, false);
    // the tailpipe under the back bumper
    b.add(cyl(0.035, 0.24, 8).rotateX(Math.PI / 2), ST, -0.52, 0.42, -1.92, 0, 0, 0, false);
    fleetBadge(b,0,roofY+.008,-.307,.47);
    for(const sx of [-1,1]) fleetName(b,sx*.826,.85,.015,sx>0?'x':'-x',.77);
    offRoadBody(b, roofY);   // flares, rock sliders, snorkel, the spare wheel in the bed
    b.build(root);
    winchParts(root);   // the drum that turns, the hook on its fairlead (winch.js)
    lightBarMarker(root, [0, roofY + 0.065, 0.1], 1.42, 6);   // (6 strobe sections, row 72)
    marker(root, 'exhaustAt', -0.52, 0.42, -2.06);
    lampMarker(root, 0, l0); lampMarker(root, 1, l1);
    tailMarkers(root, { x: 0.74, y: 0.955, z: -1.98, w: 0.1, h: 0.13, rx: 0.74, ry: 0.83, rw: 0.1, rh: 0.08 });   // brake above, reverse below
    const wl = steerWheel(top, 'wFL', WX, WR, WW, 1.15, 1, ST, { lugs: 16 });
    const wr = steerWheel(top, 'wFR', -WX, WR, WW, 1.15, -1, ST, { lugs: 16 });
    const ra = axle(top, 'wR', [WX, -WX], WR, WW, -1.05, ST, { lugs: 16 });
    mudTread(wl.children[0], [0], 1); mudTread(wr.children[0], [0], -1); mudTread(ra, [WX, -WX], 0);
    liftKit(top);
    return top;
  }

  rig() {
    this.wFL = this.part('wFL'); this.wFR = this.part('wFR');
    this.spins = [this.part('wFLSpin'), this.part('wFRSpin'), this.part('wR')];
  }

  animate(dt) {
    const st = clamp(Math.atan(2.2 * this.kappa), -0.55, 0.55);
    this.steerVis += (st - this.steerVis) * Math.min(1, dt * 5);
    this.wFL.rotation.y = this.wFR.rotation.y = this.steerVis;
    const a = this.travel / WR;
    for (const w of this.spins) w.rotation.x = a;
    this.ringTick(dt);
    this.winchTick(dt);
  }

  // ------------------------------------------------------------------ the survey
  // a quick build (buildjob.js) or a painted patch (workArea): drive round it, stopping to look a few times
  surveyArea(shape, done = null) {
    const F = this.fleet.foreman;
    if (this.parked || !F) return false;
    this.surveying = { done, F, found: F.newFound(), stops: 0, looked: 0, quiet: !!done };
    this.found = this.surveying.found;
    if (!super.workArea(shape)) { this.surveying = null; return false; }
    if (this.surveying.quiet && this.area) { for (const c of this.area.list) { this.area.want[c] = 0; this.area.cur[c] = 0; } this.area.easing = false; this.area.fadeV++; }
    this.surveying.stops = this.orders.filter((o) => o.area).length + (this.target && this.target.area ? 1 : 0);
    return true;
  }
  // the job ring (jobring.js): Look (its own job, a painted patch is surveyed) or Winch (winch.js)
  ringArea(job, reg) { return job === 'winch' ? this.winchArea(reg) : this.workArea(reg); }
  ringTap(job, w) { return job === 'winch' ? this.winchAt(w.x, w.z) : this.command(w); }
  // painted with the brush: survey the patch, then the foreman plans its work (foreman.js planPatch)
  workArea(shape) {
    if (this.surveying && this.area) return false;   // one survey at a time
    return this.surveyArea(shape, null);
  }
  // a few stops round the area, each looking at the part of it nearest to it
  planArea(reg) {
    const I = reg.info(), cells = reg.list;
    const ra = Math.max(1, (I.amax - I.amin) / 2), rb = Math.max(1, (I.bmax - I.bmin) / 2);
    const n = clamp(Math.round((ra + rb) / 4.5) + 1, 2, STOPS_MAX);
    const pos = this.root.position, p0 = Math.atan2((pos.x - I.cx) * I.bx + (pos.z - I.cz) * I.bz, (pos.x - I.cx) * I.ax + (pos.z - I.cz) * I.az);
    const stops = [];
    for (let k = 0; k < n; k++) {
      const t = p0 + k / n * Math.PI * 2, a = Math.cos(t) * ra * 0.6, b2 = Math.sin(t) * rb * 0.6;
      const [x, z] = this.clampXZ(I.cx + I.ax * a + I.bx * b2, I.cz + I.az * a + I.bz * b2, 1);
      stops.push({ x, z, cells: [], seq: k });
    }
    // each cell goes to the stop nearest to it
    for (const c of cells) {
      const x = reg.cx(c), z = reg.cz(c);
      let best = stops[0], bd = Infinity;
      for (const s of stops) { const d = (s.x - x) ** 2 + (s.z - z) ** 2; if (d < bd) { bd = d; best = s; } }
      best.cells.push(c);
    }
    // (the stops are taken nearest first from where the truck is: round the loop)
    return stops.filter((s) => s.cells.length);
  }
  plan(o) {
    if (o.winch) return this.winchSteps(o.winch);
    if (!o.area) return [{ k: 'drive', x: o.x, z: o.z, tol: 0.5 }];
    return [
      { k: 'drive', x: o.x, z: o.z, tol: 1.0 },
      { k: 'anim', dur: LOOK, fn(k, dt, s) { return this.lookStep(k, s); } },
    ];
  }
  // stands and looks: the ring spreads under it, and at the end it has seen this stop's cells
  lookStep(k, s) {
    this.ringT = k;
    if (k >= 1 && !s.seen) {
      s.seen = true;
      const S = this.surveying, T = this.target;
      if (S && T && T.cells && this.area) { S.F.sample(this.area, T.cells, S.found); S.looked++; }
    }
    this.work = 0.25;
    return 0.3;
  }
  orderDone(T) {
    const S = this.surveying;
    if (S && T && T.area && !this.orders.some((o) => o.area)) this.endSurvey(true);
  }
  // the survey is over (all stops looked at, or the child took the truck away): the foreman gets what it found
  endSurvey(complete) {
    const S = this.surveying;
    if (!S) return;
    this.surveying = null;
    const reg = this.area;
    this.area = null; this.keepClear = null;
    if (S.done) S.done(S.found, complete);
    else if (reg && complete) S.F.planPatch(reg, S.found, this);
    if (complete && reg) this.standClear(reg);
  }
  // done looking: it drives a little way off the area and waits there, out of the crew's way, watching
  standClear(reg) {
    if (this.parked || !reg.count) return;
    const I = reg.info(), p = this.root.position;
    let ux = p.x - I.cx, uz = p.z - I.cz;
    const d = Math.hypot(ux, uz);
    if (d < 0.5) { ux = I.bx; uz = I.bz; } else { ux /= d; uz /= d; }
    const R = Math.max(I.amax - I.amin, I.bmax - I.bmin) / 2 + 3.6;
    const [x, z] = this.clampXZ(I.cx + ux * R, I.cz + uz * R, 1.5);
    this.goTo(new THREE.Vector3(x, 0, z));
  }
  cancelOrders() {
    const S = this.surveying;
    super.cancelOrders();
    if (S) this.endSurvey(false);
  }
  stopNow() { super.stopNow(); this.ringT = 0; }

  // the look ring: a soft circle on the ground spreading out from under the truck, once per stop
  ringTick() {
    const k = this.ringT || 0;
    if (!this.ring) {
      if (k <= 0) return;
      const g = new THREE.RingGeometry(0.86, 1, 40).rotateX(-Math.PI / 2);
      this.ringMat = new THREE.MeshBasicMaterial({ color: 0xffd25a, transparent: true, opacity: 0, depthWrite: false });
      this.ring = new THREE.Mesh(g, this.ringMat);
      this.ring.renderOrder = 2;
      this.ring.frustumCulled = false;
      this.root.parent ? this.root.parent.add(this.ring) : this.root.add(this.ring);
    }
    const on = k > 0 && k < 1 && this.state === 'working';
    this.ring.visible = on;
    if (!on) { this.ringT = 0; return; }
    const p = this.root.position, r = 0.8 + k * RING_R;
    if (this.ring.parent === this.root) this.ring.position.set(0, 0.06, 0);
    else this.ring.position.set(p.x, this.ground(p.x, p.z) + 0.06, p.z);
    this.ring.scale.set(r, 1, r);
    this.ringMat.opacity = 0.55 * Math.sin(Math.PI * k);
  }
}

// ------------------------------------------------------------------ the 4x4 parts
const TAU = Math.PI * 2;
// the front: a black steel bumper with the winch sitting in it (motor, drum, gear box, the fairlead it pays out
// through), red tow hooks at the corners, a skid plate under the nose, and the deer guard: two tall uprights up in
// front of the grille, three cross bars, and a wing round each headlight (the lamps stay clear between its bars)
function offRoadFront(b) {
  b.add(rbox(1.78, 0.22, 0.24, 0.04), DK, 0, 0.6, 1.9);
  b.add(box(1.7, 0.025, 0.2), BK, 0, 0.72, 1.9, 0, 0, 0, false);
  b.add(rbox(0.74, 0.05, 0.24, 0.02), BK, 0, 0.5, 2.08);                                // the winch cradle
  b.add(cyl(0.085, 0.16, 12).rotateZ(Math.PI / 2), DK, -0.24, 0.62, 2.1);              // its motor
  b.add(cyl(0.07, 0.03, 12).rotateZ(Math.PI / 2), BK, -0.335, 0.62, 2.1, 0, 0, 0, false);
  b.add(rbox(0.12, 0.17, 0.17, 0.02), DK, 0.22, 0.62, 2.1);                             // its gear box
  b.add(box(0.04, 0.05, 0.04), RD, 0.22, 0.73, 2.1, 0, 0, 0, false);                     // the red clutch knob
  for (const x of [-0.145, 0.145]) b.add(cyl(0.105, 0.02, 14).rotateZ(Math.PI / 2), DK, x, 0.62, 2.1, 0, 0, 0, false);   // drum ends
  b.add(rbox(0.3, 0.14, 0.05, 0.02), BK, 0, 0.6, 2.235);                               // the fairlead
  b.add(box(0.17, 0.035, 0.055), CH, 0, 0.6, 2.245, 0, 0, 0, false);
  b.add(box(0.035, 0.1, 0.055), CH, 0.1, 0.6, 2.245, 0, 0, 0, false);
  b.add(box(0.035, 0.1, 0.055), CH, -0.1, 0.6, 2.245, 0, 0, 0, false);
  b.add(box(1.1, 0.04, 0.55), DK, 0, 0.42, 1.66, -0.25, 0, 0);                          // skid plate
  for (const sx of [-1, 1]) {
    b.add(torus(0.05, 0.017, 10, 5), RD, sx * 0.7, 0.5, 2.05, 0, Math.PI / 2, 0);        // tow hook
    b.add(box(0.06, 0.05, 0.08), RD, sx * 0.7, 0.53, 2.0, 0, 0, 0, false);
    // the deer guard: an upright, a wing round the headlight, a foot on the bumper
    b.add(tube([[sx * 0.42, 0.52, 2.13], [sx * 0.42, 0.95, 2.11], [sx * 0.42, 1.17, 2.02], [sx * 0.4, 1.25, 1.86]], 0.036, 10), BK);
    b.add(tube([[sx * 0.42, 1.13, 2.05], [sx * 0.64, 1.13, 2.0], [sx * 0.8, 1.07, 1.95], [sx * 0.83, 0.88, 1.96], [sx * 0.79, 0.74, 2.0]], 0.03, 12), BK);
    b.add(tube([[sx * 0.42, 0.77, 2.12], [sx * 0.62, 0.77, 2.07], [sx * 0.79, 0.74, 2.0]], 0.03, 8), BK);
    b.add(rbox(0.12, 0.09, 0.12, 0.02), BK, sx * 0.42, 0.66, 2.07);
    b.add(rbox(0.05, 0.16, 0.06, 0.02), RB, sx * 0.42, 1.0, 2.15, 0, 0, 0, false);       // rubber push pads
  }
  for (const [y, z] of [[1.15, 2.04], [0.97, 2.11], [0.8, 2.12]]) b.add(cyl(0.031, 0.84, 8).rotateZ(Math.PI / 2), BK, 0, y, z);
  for (const x of [-0.14, 0.14]) b.add(cyl(0.026, 0.36, 8), BK, x, 0.97, 2.11);         // and two short verticals
}

// along the body: big black fender flares over the mud tyres, a snorkel up the passenger pillar, the spare wheel
// standing in the bed against the cab
function offRoadBody(b, roofY) {
  for (const sx of [-1, 1]) for (const wz of [1.15, -1.05]) {
    b.add(rbox(0.17, 0.09, 1.0, 0.03), BK, sx * 0.9, 0.92, wz);
    for (const e of [-1, 1]) b.add(rbox(0.17, 0.08, 0.32, 0.03), BK, sx * 0.9, 0.8, wz + e * 0.6, e * 0.75, 0, 0);
  }
  b.add(tube([[-0.86, 0.86, 0.98], [-0.87, 1.25, 0.88], [-0.86, roofY - 0.16, 0.7]], 0.05, 10), BK);
  b.add(rbox(0.14, 0.13, 0.2, 0.03), BK, -0.86, roofY - 0.06, 0.72);
  b.add(box(0.1, 0.05, 0.02), DK, -0.86, roofY - 0.04, 0.825, 0, 0, 0, false);
  const sx = 0.32, sy = 1.33, sz = -0.76;
  b.add(cyl(0.3, 0.18, 18).rotateX(Math.PI / 2), RB, sx, sy, sz);
  b.add(cyl(0.18, 0.19, 14).rotateX(Math.PI / 2), ST, sx, sy, sz, 0, 0, 0, false);
  b.add(cyl(0.07, 0.2, 10).rotateX(Math.PI / 2), DK, sx, sy, sz, 0, 0, 0, false);
  for (let k = 0; k < 10; k++) {
    const a = k / 10 * TAU;
    b.add(box(0.07, 0.05, 0.19), BK, sx + Math.cos(a) * 0.3, sy + Math.sin(a) * 0.3, sz, 0, 0, a - Math.PI / 2, false);
  }
  b.add(box(0.04, 0.32, 0.04), YD, sx, 1.18, -0.65, 0, 0, 0, false);                    // the strap that holds it
}

// the winch's moving parts (winch.js): the drum, which turns as the cable goes out and in, and the hook resting on
// the fairlead (hidden while the cable is out); 'winchAt' is where the cable leaves
function winchParts(root) {
  const dg = new THREE.Group(); dg.name = 'winchDrum'; dg.position.set(0, 0.62, 2.1); root.add(dg);
  const d = new CB();
  d.add(cyl(0.072, 0.27, 12).rotateZ(Math.PI / 2), ST, 0, 0, 0);
  for (let k = 0; k < 5; k++) d.add(torus(0.075, 0.012, 10, 4).rotateY(Math.PI / 2), DK, -0.1 + k * 0.05, 0, 0, 0, 0, 0, false);
  d.add(box(0.27, 0.02, 0.03), DK, 0, 0.074, 0, 0, 0, 0, false);
  d.build(dg);
  const hg = new THREE.Group(); hg.name = 'winchHook'; hg.position.set(0, 0.6, 2.28); root.add(hg);
  const h = new CB();
  h.add(new THREE.TorusGeometry(0.06, 0.018, 5, 10, Math.PI * 1.35).rotateZ(Math.PI * 0.9), Y, 0, -0.1, 0.02);
  h.add(cyl(0.022, 0.1, 6), ST, 0, -0.02, 0.02);
  h.build(hg);
  marker(root, 'winchAt', 0, 0.6, 2.27);
}

// knobbly shoulder blocks round each mud tyre's sidewalls (staggered, the way a real mud tyre's are)
function mudTread(g, xs, sx) {
  const b = new CB();
  for (const x of xs) {
    const o = sx || Math.sign(x);
    for (let k = 0; k < 12; k++) {
      const a = (k + 0.5) / 12 * TAU, side = k % 2 ? 1 : -1;
      b.add(box(0.07, 0.07, 0.14), BK, x + side * WW * 0.46, Math.cos(a) * WR * 0.92, Math.sin(a) * WR * 0.92, a, 0, 0, false);
      if (side === o) b.add(box(0.03, 0.05, 0.1), BK, x + o * WW * 0.52, Math.cos(a) * WR * 0.8, Math.sin(a) * WR * 0.8, a, 0, 0, false);
    }
  }
  b.build(g, { thickness: 0.018 });
}

// the lift kit, under the body: tall yellow coil springs and red shocks at each wheel, the axle housings with their
// round diffs, the drive shafts and the transfer case
function liftKit(top) {
  const b = new CB();
  for (const z of [1.15, -1.05]) for (const sx of [-1, 1]) {
    const x = sx * 0.5;
    for (let k = 0; k < 4; k++) b.add(torus(0.075, 0.017, 12, 4).rotateX(Math.PI / 2), Y, x, 0.57 + k * 0.065, z + 0.13, 0, 0, 0, false);
    b.add(cyl(0.032, 0.26, 8), RD, x - sx * 0.04, 0.74, z - 0.15);
    b.add(cyl(0.017, 0.16, 6), CH, x - sx * 0.04, 0.56, z - 0.15, 0, 0, 0, false);
  }
  b.add(cyl(0.065, 1.2, 10).rotateZ(Math.PI / 2), DK, 0, WR, 1.15);
  for (const z of [1.15, -1.05]) b.add(cyl(0.15, 0.16, 14).rotateX(Math.PI / 2), DK, 0.12, WR, z);
  b.add(cyl(0.035, 2.05, 8).rotateX(Math.PI / 2), ST, 0.08, 0.56, 0.05, 0, 0, 0, false);
  b.add(rbox(0.26, 0.2, 0.3, 0.03), DK, 0.08, 0.64, 0.15);
  b.build(top);
}

// ------------------------------------------------------------------ recipe
// What this machine is, in one place: its spec (size, speed), its weight and springs (HEFT), and the shared actions
// it does (actions.js). check.mjs builds every recipe before each push.
export const RECIPE = { cls: PickupTruck, spec: PICK, heft: HEFT.pickup, actions: ['drive', 'survey', 'winch'] };
addWinch(PickupTruck);   // winchArea, winchAt, winchSteps, winchTick (winch.js)
