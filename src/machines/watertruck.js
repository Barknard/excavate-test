import {useWater} from '../supplies.js';
import {stream} from '../framework/streams.js';
const simDice=stream('machines/watertruck');
import * as THREE from 'three';
import * as FD from '../fleetdetail.js';
import { TRUCK_COMMON, TruckBase, truckChassis, truckWheels } from './truckbase.js';
import { BL, CB, CH, DK, ST, WH, Y, box, cyl, ladder, lampMarker, tailMarkers, marker, pin, rails, rod, sphere, tube, HEFT } from './kit.js';
import { _w } from './machine.js';
import { turnLanes } from '../lanework.js';

// ------------------------------------------------------------------ water truck
const WATER = {
  ...TRUCK_COMMON, kind: 'watertruck', label: 'Water Truck', action: 'spray', speed: 1.9, capacity: 0, helps: false,
  halfSize: { x: 1.14, y: 2.45, z: 2.38 }, boxOffset: { x: 0, y: 0, z: 0.02 },
  voice: { pitch: 0.95, gain: 0.45, kind: 'diesel' },
};
const NOZZLES = [-0.66, -0.22, 0.22, 0.66];
const WT_LANE = 1.7;  // how far apart its passes over a painted area run (one lane of spray each)
const WT_BAR = 2.7;   // how far behind the water truck's middle its spray bar waters
export class WaterTruck extends TruckBase {
  static SPEC = WATER;
  constructor(o) { super(o, WATER); this.spraying = 0; this._vel = new THREE.Vector3(); }

  static buildTemplate() {
    const root = new THREE.Group();
    const b = new CB();
    const c = truckChassis(b, Y);
    FD.truck(b, 9);
    // the tank, with white bands, a walkway and a hatch
    b.add(rod(0.72, 2.5, 22).scale(1, 0.86, 1), BL, 0, 1.45, -0.82);
    for (const z of [0.42, -2.07]) b.add(sphere(0.72, 18, 8).scale(1, 0.86, 0.16), BL, 0, 1.45, z);
    for (const z of [-1.7, -0.82, 0.06]) b.add(rod(0.735, 0.1, 22).scale(1, 0.86, 1), WH, 0, 1.45, z, 0, 0, 0, false);
    b.add(box(0.5, 0.04, 2.3), DK, 0, 2.08, -0.82);
    b.add(cyl(0.18, 0.1, 12), DK, 0, 2.13, -0.35);
    rails(b, [[0.28, 2.08, -1.9], [0.28, 2.32, -1.7], [0.28, 2.32, 0.0], [0.28, 2.08, 0.2]], 0.018, ST);
    ladder(b, -0.6, 0.45, 2.05, -2.22, 0.24, ST);
    b.add(box(0.4, 0.35, 0.35), DK, 0.0, 0.62, -1.75);                              // pump
    b.add(tube([[0, 0.62, -1.9], [0, 0.55, -2.1], [0, 0.5, -2.22]], 0.04), DK);
    // rear spray bar with nozzles, and a little front sprayer on the bumper
    b.add(pin(0.04, 1.7), DK, 0, 0.5, -2.25);
    for (const x of NOZZLES) b.add(cyl(0.035, 0.1, 8, 0.02).rotateX(0.7), CH, x, 0.45, -2.3, 0, 0, 0, false);
    b.add(cyl(0.04, 0.16, 8), CH, 0.55, 0.62, 2.3, 1.2, 0, 0, false);
    FD.waterTank(b);
    b.build(root);
    marker(root, 'beaconAt', -0.55, c.roofY, 1.25);
    marker(root, 'exhaustAt', ...c.ex);
    lampMarker(root, 0, c.l0); lampMarker(root, 1, c.l1); tailMarkers(root, c.tail);
    truckWheels(root);
    return root;
  }

  // It drives to where it is sent with its tap shut, and sprays only over its destination: a painted pass from end to
  // end (the bar is at the back, so it drives on until the bar has crossed the far end), or one spot, stopping with
  // the bar over it. sprayTool shuts the tap wherever the bar is not over that ground.
  plan(o) {
    if (o.to) {
      let ux = o.to.x - o.x, uz = o.to.z - o.z;
      const d = Math.hypot(ux, uz) || 1; ux /= d; uz /= d;
      const [ex, ez] = this.clampXZ(o.to.x + ux * WT_BAR, o.to.z + uz * WT_BAR, 0.5);
      // a lead-in point a few metres back on the pass's own line first (unless it is already lined up on it), so it
      // turns round before the pass and drives the lane straight: coming at the start from the side, it would still be
      // turning as the bar reached the paint and water the lane beside it instead
      const p = this.root.position, [fx, fz] = this.fwd();
      const back = (o.x - p.x) * ux + (o.z - p.z) * uz, side = Math.abs((p.x - o.x) * uz - (p.z - o.z) * ux);
      const lined = back > 0.5 && side < 0.4 && fx * ux + fz * uz > 0.97;
      const [lx, lz] = this.clampXZ(o.x - ux * 3.5, o.z - uz * 3.5, 0.5);
      return [
        ...(lined ? [] : [{ k: 'drive', x: lx, z: lz, face: Math.atan2(ux, uz), tol: 0.8 }]),
        { k: 'drive', x: o.x, z: o.z, face: Math.atan2(ux, uz), tol: 0.4, noRoute: true },
        { k: 'drive', x: ex, z: ez, work: true, tool: this.sprayTool, speed: 1.1, tol: 0.4 },
      ];
    }
    const p = this.root.position;
    let ux = o.x - p.x, uz = o.z - p.z;
    const d = Math.hypot(ux, uz);
    if (d > 0.5) { ux /= d; uz /= d; } else [ux, uz] = this.fwd();
    const [sx, sz] = this.clampXZ(o.x + ux * WT_BAR, o.z + uz * WT_BAR, 0.5);
    // from far off, the ground route (nav.js) may bring it in from another side: it goes first to a point a few metres
    // back on the straight line, and drives the last bit straight so the bar at its back stops over the spot
    const [lx, lz] = this.clampXZ(o.x - ux * 4, o.z - uz * 4, 0.5);
    return [
      ...(d > 12 ? [{ k: 'drive', x: lx, z: lz, face: Math.atan2(ux, uz), tol: 0.8 }] : []),
      { k: 'drive', x: sx, z: sz, tol: 0.4, noRoute: true },
      { k: 'anim', dur: 3.5, fn(k, dt, s) { return this.sprayTool(dt, 0, s); } },
    ];
  }
  workMore() { return { barBehind: WT_BAR, lane: WT_LANE }; }   // row 104 (machines/profile.js)
  // lanes side by side, back and forth: it sprays one, turns round at its end onto the next and sprays that one coming
  // back (row 49; lanework.js turnLanes). A painted stroke's first lane goes the brush's way.
  planArea(poly) { return turnLanes(this.planPasses(poly, WT_LANE, { ext0: 0.5, ext1: 0.5 }), this.planStroke); }

  // is the spray bar's point (x, z) over where it was sent: the painted area for a pass, near the spot for one spot
  sprayHere(x, z) {
    const T = this.target;
    if (!T) return false;
    if (T.area && this.area) return this.area.contains(x, z, 0.35);
    return Math.hypot(x - T.x, z - T.z) < 1.7;
  }

  sprayTool(dt, v, s) {
    const FLOW = 9;
    const h = this.heading, fx = Math.sin(h), fz = Math.cos(h);
    let on = 0;
    for (const sd of [-0.5, 0.5]) {
      const P = this.local(sd, -2.75);
      if (!this.sprayHere(P.x, P.z)) continue;
      if(!this.sand.inside(P.x,P.z,.3))continue;
      const amount=useWater(this,FLOW*dt/2);
      if(amount>0){on++;this.sand.addWater(P.x,P.z,.5,amount);}
    }
    if (!on) { this.work = 0.35; return 0.45; }   // not over the destination yet (or past it): the tap stays shut
    this.spraying = 1;
    const y = this.root.position.y + 0.45;
    for (const x of NOZZLES) {
      if (simDice() > 0.75) continue;
      const P = this.local(x, -2.32);
      _w.set(P.x, y, P.z);
      this._vel.set(-fx * 1.1 + Math.cos(h) * x * 0.7, -0.4, -fz * 1.1 - Math.sin(h) * x * 0.7);
      this.particles.water(_w, this._vel, 1);
    }
    if (simDice() < dt * 6) { const P = this.local((simDice() - 0.5) * 1.6, -2.8); this.particles.splash({ x: P.x, z: P.z }, 3); }
    this.work = 0.6;
    return 0.65;
  }
  animateMore() { this.spraying = 0; }
}

// ------------------------------------------------------------------ recipe
// What this machine is, in one place: its spec (size, speed, how much it holds), its weight and springs (HEFT), and
// the shared actions it does (actions.js). check.mjs builds every recipe before each push.
export const RECIPE = { cls: WaterTruck, spec: WATER, heft: HEFT.watertruck, actions: ['drive', 'survey', 'spray'] };
