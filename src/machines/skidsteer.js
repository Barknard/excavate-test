import * as THREE from 'three';
import * as D from '../detail.js';
import * as FD from '../fleetdetail.js';
import { LoaderBase, loadBlob, loaderBucket } from './loaderbase.js';
import {compactRocker,rockerPose} from '../framework/shuttle.js';
import { edgePoints } from '../armclip.js';
import { BK, CB, DK, LR, Ram, Y, YD, box, lamp, lampMarker, tailLamps, marker, mats, pin, profile, rbox, rod, stack, steerWheel, HEFT } from './kit.js';

const _m = new THREE.Matrix4();

// ------------------------------------------------------------------ skid steer
const SK = {
  kind: 'skidsteer', label: 'Skid Steer', action: 'scoop', steer: 'skid', speed: 2.4, turnRate: 2.6, capacity: 15,
  radius: 1.3, halfSize: { x: 0.82, y: 1.85, z: 1.15 }, boxOffset: { x: 0, y: 0, z: 0.37 },
  discs: [[0.05, 0.95]], foot: { l: 0.42, w: 0.62 },
  voice: { pitch: 1.35, gain: 0.4, kind: 'small' },
  prints: { pitch: 0.14, at: [[0.62, 0.42], [-0.62, 0.42], [0.62, -0.42], [-0.62, -0.42]], w: 0.2, l: 0.06, a: 0.2 },
  dust: [[0.62, -0.7], [-0.62, -0.7]],
  hits: [[0, 0.8, -0.1], [0, 1.3, 0], [0, 0.5, 1.0]],
  L: { pivot: [1.15, -0.4], armL: 1.55, lip: [0.48, -0.28], G: [-0.58, 0], C: [-0.42, 0.55], M: [0.0, 0.5], H: [0.85, 0.5], dumpTilt: -0.95,
    width: 1.35, depth: 0.12, run: 1.2, digSpeed: 0.9, back: 1.4, truck: false, dumpReach: 1.5, blob: 0.67 },
};
export class SkidSteer extends LoaderBase {
  static SPEC = SK;
  constructor(o) { super(o, SK); }

  static buildTemplate() {
    const root = new THREE.Group();
    const m = mats();
    const b = new CB();
    b.add(rbox(0.95, 0.45, 1.45, 0.06), Y, 0, 0.48, 0);                            // body tub
    b.add(rbox(0.9, 0.36, 0.5, 0.06), Y, 0, 0.86, -0.5);                            // engine
    b.addT(box(0.7, 0.26, 0.02), m.grille, 0, 0.82, -0.76);
    b.add(box(0.7, 0.06, 0.04), DK, 0, 0.62, -0.75);
    for (const sx of [-1, 1]) {
      b.add(box(0.1, 0.07, 0.03), LR, sx * 0.38, 1.0, -0.76, 0, 0, 0, false);
      b.add(box(0.06, 0.24, 1.2), DK, sx * 0.5, 0.42, 0);                           // chain cases
    }
    tailLamps(b, root, 0.38, 1.0, -0.775, 0.1, 0.07);                                // brake and reverse lights (lights.js)
    // ROPS cage: dark bars, side screens, roof, front door glass
    const cy = 0.7, ch = 0.82, cz = 0.05;
    for (const [px, pz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) b.add(box(0.07, ch, 0.07), DK, px * 0.38, cy + ch / 2, cz + pz * 0.34);
    for (const sx of [-1, 1]) {
      b.addT(box(0.02, ch * 0.75, 0.6), D.clearGlass(), sx * 0.38, cy + ch * 0.5, cz);
      for (let k = 0; k < 4; k++) b.add(box(0.012, ch * 0.75, 0.012), BK, sx * 0.395, cy + ch * 0.5, cz - 0.24 + k * 0.16, 0, 0, 0, false);
    }
    b.addT(box(0.72, ch * 0.8, 0.02), D.clearGlass(), 0, cy + ch * 0.48, cz + 0.35);
    b.add(rbox(0.86, 0.08, 0.82, 0.03), Y, 0, cy + ch + 0.04, cz);
    b.add(rbox(0.32, 0.34, 0.1, 0.03), BK, 0, cy + 0.3, cz - 0.2);
    b.add(box(0.04, 0.2, 0.04), BK, 0.16, cy + 0.2, cz + 0.12, 0.3, 0, 0, false);
    b.add(box(0.04, 0.2, 0.04), BK, -0.16, cy + 0.2, cz + 0.12, 0.3, 0, 0, false);
    FD.skidBody(b);
    // arm towers at the back
    const link=new THREE.Group(),plate=new CB(),r=compactRocker;
    link.name='rocker';
    link.position.set(0,r.y,r.z);
    for (const sx of [-1,1]){
      b.add(profile([[-.70,.58],[-.38,.58],[-.26,1.8],[-.43,1.83],[-.64,1.13]],.105),Y,sx*.5,0,0);
      b.add(pin(.088,.16),YD,sx*.525,r.y,r.z);
      plate.add(profile([[-.13,-.66],[.035,-.66],[.085,0],[-.075,0]],.095),DK,sx*.606,0,0);
      for(const [y,z] of [[0,0],[-.65,-.05]]){
        plate.add(pin(.084,.12),Y,sx*.617,y,z);
        plate.add(pin(.042,.14),BK,sx*.621,y,z);
      }
    }
    plate.build(link);root.add(link);
    const ex = stack(b, -0.28, 1.0, -0.62, 0.25, 0.04);
    const l0 = lamp(b, 0.3, cy + ch - 0.06, cz + 0.4, 1, 0.8), l1 = lamp(b, -0.3, cy + ch - 0.06, cz + 0.4, 1, 0.8);
    D.emblem(b,-.07,cy+ch+.085,cz+.055,.54);
    b.build(root);
    marker(root, 'beaconAt', 0.22, cy + ch + 0.08, cz - 0.22);
    marker(root, 'exhaustAt', ...ex);
    lampMarker(root, 0, l0, 1, 0.8); lampMarker(root, 1, l1, 1, 0.8);
    for (const [n, x, z] of [['wFL', 0.62, 0.42], ['wFR', -0.62, 0.42], ['wRL', 0.62, -0.42], ['wRR', -0.62, -0.42]]) steerWheel(root, n, x, 0.3, 0.22, z, Math.sign(x), DK, { lugs: 12 });

    const arms = new THREE.Group(); arms.name = 'arms';
    arms.position.set(0, SK.L.pivot[0], SK.L.pivot[1]);
    const a = new CB();
    const L = SK.L.armL;
    for (const sx of [-1, 1]) a.add(profile([[-0.1, 0.08], [0.45, 0.22], [1.1, 0.12], [L + 0.06, 0.06], [L + 0.06, -0.08], [1.1, -0.04], [0.45, 0.06], [-0.1, -0.08]], 0.1), Y, sx * 0.6, 0, 0);
    a.add(pin(0.05, 1.3), Y, 0, 0.0, L - 0.15);
    for (const sx of [-1, 1]) a.add(rod(0.045, 0.4), YD, sx * 0.35, 0.18, L - 0.25, -0.35, 0, 0);
    FD.loaderArms(a, 0.6, L, 0.1);
    a.build(arms);
    const bucket = new THREE.Group(); bucket.name = 'bucket';
    bucket.position.set(0, 0, L);
    const bk = new CB();
    loaderBucket(bk, SK.L.width, 0.67, 5);
    bk.build(bucket);
    loadBlob(bucket, 0.67, SK.L.width);
    arms.add(bucket);
    root.add(arms);
    return root;
  }

  rigMore() {
    this.rocker=this.part('rocker');
    this.wheels = ['wFL', 'wFR', 'wRL', 'wRR'].map((n) => this.part(n + 'Spin'));
    this.liftRam = new Ram(this.model, 0.05, 0.45, Y, [-0.56, 0.56]);
    this._a1 = new THREE.Vector3(0, 0.55, -0.2); this._b1 = new THREE.Vector3();
    this.side = [0, 0];
  }
  pivotAt(a){return rockerPose(a,this._lift??={});}
  positionArm(){
    const q=this.pivotAt(this.armA);
    this.rocker.rotation.x=-q.angle;
    this.arms.position.set(0,q.y,q.z);
    super.positionArm();
  }
  applyRams() {
    const L = this.spec.L, th = -this.armA, c = Math.cos(th), s = Math.sin(th);
    const y0 = -0.06, z0 = 0.75;
    this._b1.set(0,this.arms.position.y + y0*c - z0*s,this.arms.position.z + y0*s + z0*c);
    this.liftRam.set(this._a1, this._b1);
  }
  // the bucket never curls back into the machine's own tub (x 0.475, y 0.255 to 0.705, z 0.725 each way): low and
  // curled, the arms come up until its back plate clears the tub's front (row 66 self-clip)
  applyArms() {
    super.applyArms();
    if (this.armA > -0.38) return;
    const P = this._ownPts || (this._ownPts = edgePoints(this.bucket, new Set(), 0.08));
    for (let k = 0; k < 8; k++) {
      this.arms.rotation.x = -this.armA; this.bucket.rotation.x = this.armA - this.tilt;
      this.arms.updateMatrix(); this.bucket.updateMatrix();
      _m.multiplyMatrices(this.arms.matrix, this.bucket.matrix);
      const e = _m.elements;
      let d = 0;
      for (let i = 0; i < P.length; i += 3) {
        const x = P[i], y = P[i + 1], z = P[i + 2];
        const ly = e[1] * x + e[5] * y + e[9] * z + e[13], lz = e[2] * x + e[6] * y + e[10] * z + e[14];
        if (ly > 0.23 && ly < 0.73 && lz < 0.75 && Math.abs(e[0] * x + e[4] * y + e[8] * z + e[12]) < 0.5) d = Math.max(d, 0.75 - lz);
      }
      if (d <= 0.001) break;
      this.armA += Math.min(0.12, d * 0.9 + 0.01);
    }
    this.arms.rotation.x = -this.armA; this.bucket.rotation.x = this.armA - this.tilt;
    this.applyRams();
  }
  trackMove(moved, dh) { this.side[0] += moved + dh * 0.62; this.side[1] += moved - dh * 0.62; }
  animate() {
    const a = this.side[0] / 0.3, b = this.side[1] / 0.3;
    this.wheels[0].rotation.x = this.wheels[2].rotation.x = a;
    this.wheels[1].rotation.x = this.wheels[3].rotation.x = b;
    this.applyArms();
  }
}

// ------------------------------------------------------------------ recipe
// What this machine is, in one place: its spec (size, speed, how much it holds), its weight and springs (HEFT), and
// the shared actions it does (actions.js). check.mjs builds every recipe before each push.
export const RECIPE = { cls: SkidSteer, spec: SK, heft: HEFT.skidsteer, actions: ['drive', 'survey', 'dig', 'carry', 'dump'] };
