import * as THREE from 'three';
import * as FD from '../fleetdetail.js';
import { LoaderBase, loadBlob, loaderBucket } from './loaderbase.js';
import { AMB, CB, DK, LR, Ram, ST, Y, YD, axle, box, cab, clamp, ladder, lamp, lampMarker, tailLamps, marker, mats, pin, precleaner, profile, rails, rbox, stack, HEFT } from './kit.js';

// ------------------------------------------------------------------ wheel loader
const WL = {
  kind: 'loader', label: 'Wheel Loader', action: 'scoop', steer: 'wheel', speed: 1.8, turnR: 2.6, capacity: 40,
  radius: 2.6, halfSize: { x: 1.1, y: 2.35, z: 2.62 }, boxOffset: { x: 0, y: 0, z: 0.42 },
  discs: [[0.9, 1.05], [-1.0, 1.1]], foot: { l: 0.9, w: 0.85 },
  voice: { pitch: 0.85, gain: 0.5, kind: 'big' },
  prints: { pitch: 0.17, at: [[0.85, 0.75], [-0.85, 0.75], [0.85, -1.05], [-0.85, -1.05]], w: 0.32, l: 0.07, a: 0.2 },
  dust: [[0.85, -1.4], [-0.85, -1.4]],
  hits: [[0, 1.0, -0.9], [0, 1.6, -0.55], [0, 0.8, 0.6], [0, 0.6, 1.9]],
  // (the lift arms pivot high on the loader tower, 1.8 up, and are 2.2 long, as on a real loader: from 1.35 up and 1.9
  // long the tipped bucket's lip hung below a dump truck's side wall and outside it, and half of each load fell beside
  // the truck. G, C and M keep the bucket where it was over the ground; H lifts it over the side, and it tips 0.6 rad,
  // enough to empty, with the lip still over the bed)
  L: { pivot: [1.8, 0.25], armL: 2.2, lip: [0.72, -0.42], G: [-0.69, 0], C: [-0.478, 0.55], M: [-0.162, 0.5], H: [0.73, 0.5], dumpTilt: -0.6,
    width: 2.0, depth: 0.18, run: 1.8, digSpeed: 0.7, back: 2.0, truck: true, dumpReach: 2.25, blob: 1 },
};
// row 103: the most the loader bends at its middle hinge (radians, between the two halves), and the back frame's share
// of the bend (the front turns by the rest): about half each, as the hinge sits about midway between the axles
const WL_BEND = 0.34, WL_REAR = 0.45;
export class WheelLoader extends LoaderBase {
  static SPEC = WL;
  constructor(o) { super(o, WL); }

  static buildTemplate() {
    const root = new THREE.Group();
    const m = mats();
    // ---- rear frame: cab, engine, counterweight (its own group: it swings the other way from the front when the
    // loader steers, both halves turning about the hinge, row 103)
    const rear = new THREE.Group(); rear.name = 'rear';
    root.add(rear);
    const b = new CB();
    b.add(box(0.5, 0.35, 0.3), DK, 0, 0.65, -0.08);                                // hinge
    b.add(rbox(1.1, 0.45, 1.8, 0.06), Y, 0, 0.76, -1.1);
    b.add(rbox(1.1, 0.22, 1.0, 0.05), Y, 0, 0.92, -0.55);
    const roofY = cab(b, { y: 1.02, z: -0.55, w: 1.05, h: 1.0, d: 0.95, mirror: 2 });
    b.add(rbox(1.0, 0.52, 0.9, 0.07), Y, 0, 1.24, -1.45);
    b.add(box(0.9, 0.04, 0.85), YD, 0, 1.51, -1.45);
    b.addT(box(0.72, 0.32, 0.02), m.grille, 0, 1.22, -1.91);
    for (const sx of [-1, 1]) b.addT(box(0.02, 0.24, 0.55), m.grille, sx * 0.505, 1.25, -1.45);
    b.add(rbox(1.25, 0.6, 0.3, 0.08), Y, 0, 0.82, -2.0);                           // counterweight
    b.addT(box(1.1, 0.14, 0.02), m.hazard, 0, 0.94, -2.16);
    for (const sx of [-1, 1]) {
      b.add(box(0.12, 0.08, 0.03), LR, sx * 0.48, 1.15, -2.16, 0, 0, 0, false);
      b.add(box(0.44, 0.05, 0.95), Y, sx * 0.85, 1.02, -1.05);                     // rear fenders
      b.add(box(0.44, 0.22, 0.05), Y, sx * 0.85, 0.92, -0.58, 0.4, 0, 0);
    }
    tailLamps(b, rear, 0.48, 1.15, -2.175, 0.12, 0.08, 'in');                       // brake and reverse lights (lights.js)
    const ex = stack(b, -0.3, 1.5, -1.3, 0.45);
    precleaner(b, 0.3, 1.5, -1.25);
    ladder(b, 0.6, 0.3, 1.0, -0.15);
    rails(b, [[0.55, 1.1, -1.85], [0.58, 1.6, -1.6], [0.58, 1.6, -1.1]]);
    const l0 = lamp(b, 0.38, roofY + 0.06, -0.04), l1 = lamp(b, -0.38, roofY + 0.06, -0.04);
    FD.loaderBody(b);
    b.build(rear);
    marker(rear, 'beaconAt', 0, roofY, -0.85);
    marker(rear, 'exhaustAt', ...ex);
    lampMarker(rear, 0, l0); lampMarker(rear, 1, l1);
    axle(rear, 'wR', [0.85, -0.85], 0.48, 0.36, -1.05, Y);

    // ---- front frame (articulates at the hinge): loader tower, axle, fenders
    const front = new THREE.Group(); front.name = 'front';
    const f = new CB();
    f.add(box(0.5, 0.3, 0.3), DK, 0, 0.62, 0.1);
    f.add(rbox(0.85, 0.4, 1.0, 0.06), Y, 0, 0.62, 0.48);
    f.add(box(1.3, 0.16, 0.22), DK, 0, 0.48, 0.75);
    for (const sx of [-1, 1]) {
      f.add(box(0.12, 1.42, 0.36), Y, sx * 0.5, 1.24, 0.25);                       // tower plates (up to the arm pivot)
      f.add(box(0.44, 0.05, 0.8), Y, sx * 0.85, 1.02, 0.75);                       // fenders
      f.add(box(0.44, 0.2, 0.05), Y, sx * 0.85, 0.94, 1.16, -0.5, 0, 0);
      f.add(box(0.1, 0.06, 0.03), AMB, sx * 0.85, 1.06, 1.13, 0, 0, 0, false);
    }
    f.add(pin(0.07, 1.18), ST, 0, WL.L.pivot[0], WL.L.pivot[1]);
    f.add(box(0.3, 0.3, 0.3), DK, 0, 1.0, 0.55);                                    // tilt ram mount
    FD.loaderFront(f);
    f.build(front);
    axle(front, 'wF', [0.85, -0.85], 0.48, 0.36, 0.75, Y);
    root.add(front);

    // ---- lift arms with the Z-bar bell crank, and the bucket
    const arms = new THREE.Group(); arms.name = 'arms';
    arms.position.set(0, WL.L.pivot[0], WL.L.pivot[1]);
    const a = new CB();
    const L = WL.L.armL;
    for (const sx of [-1, 1]) a.add(profile([[-0.12, 0.1], [0.5, 0.2], [1.3, 0.1], [L + 0.08, 0.08], [L + 0.08, -0.1], [1.3, -0.14], [0.5, -0.06], [-0.12, -0.1]], 0.14), Y, sx * 0.5, 0, 0);
    a.add(pin(0.075, 1.0), Y, 0, -0.02, 1.0);
    a.add(profile([[0.95, 0.0], [1.0, 0.5], [1.18, 0.5], [1.15, 0.0]], 0.16), DK);    // bell crank
    a.add(box(0.1, 0.08, 0.95), DK, 0, 0.42, 1.55, 0.25, 0, 0);                        // tilt link
    for (const sx of [-1, 1]) a.add(pin(0.06, 0.2), ST, sx * 0.5, 0, L);
    FD.loaderArms(a, 0.5, L, 0.14);
    a.build(arms);
    const bucket = new THREE.Group(); bucket.name = 'bucket';
    bucket.position.set(0, 0, L);
    const bk = new CB();
    loaderBucket(bk, WL.L.width, 1, 7);
    bk.build(bucket);
    loadBlob(bucket, 1, WL.L.width);
    arms.add(bucket);
    front.add(arms);
    return root;
  }

  rigMore() {
    this.front = this.part('front'); this.rear = this.part('rear');
    this.wF = this.part('wF'); this.wR = this.part('wR');
    this.liftRam = new Ram(this.front, 0.07, 0.6, Y, [-0.55, 0.55]);
    this.tiltRam = new Ram(this.front, 0.075, 0.55, Y, [0]);
    this._a1 = new THREE.Vector3(0, 0.62, 0.62); this._b1 = new THREE.Vector3();
    this._a2 = new THREE.Vector3(0, 1.05, 0.6); this._b2 = new THREE.Vector3();
  }
  applyRams() {
    const L = this.spec.L, th = -this.armA, c = Math.cos(th), s = Math.sin(th);
    const tr = (y0, z0, out) => out.set(0, L.pivot[0] + y0 * c - z0 * s, L.pivot[1] + y0 * s + z0 * c);
    this.liftRam.set(this._a1, tr(-0.12, 0.85, this._b1));
    this.tiltRam.set(this._a2, tr(0.45, 1.08, this._b2));
  }
  animate(dt) {
    // steering bends the loader at its middle hinge (row 103): the front frame turns into the curve and the back
    // frame, cab and engine with it, swings the other way, each by its share of the bend, so the back wheels follow
    // the front ones round instead of the whole back end staying straight. The bend between the two halves goes no
    // further than WL_BEND (the lift arms swing back into the cab front past it, row 66)
    const st = clamp(this.kappa * 1.2, -WL_BEND, WL_BEND);
    // The hinge carries the bucket. Starting a bend with an immediate
    // jump in hinge velocity gave the load a sideways kick. Integrate
    // a critically damped steering actuator, also through gear changes.
    const w=6.2,decay=Math.exp(-w*dt),error=this.steerVis-st;
    const v=this.hingeRate||0,q=v+w*error;
    this.steerVis=st+(error+q*dt)*decay;
    this.hingeRate=(v-w*q*dt)*decay;
    this.front.rotation.y = this.steerVis * (1 - WL_REAR);
    this.rear.rotation.y = -this.steerVis * WL_REAR;
    const a = this.travel / 0.48;
    this.wF.rotation.x = a; this.wR.rotation.x = a;
    this.applyArms();
  }
}

// ------------------------------------------------------------------ recipe
// What this machine is, in one place: its spec (size, speed, how much it holds), its weight and springs (HEFT), and
// the shared actions it does (actions.js). check.mjs builds every recipe before each push.
export const RECIPE = { cls: WheelLoader, spec: WL, heft: HEFT.loader, actions: ['drive', 'survey', 'dig', 'carry', 'dump'] };
