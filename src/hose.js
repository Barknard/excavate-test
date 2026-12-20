import {stream} from './framework/streams.js';
const simDice=stream('hose');
// The garden hose on a standpipe at one corner of the sandbox.
// A tap turns the red wheel and water runs for a while, then the tap turns itself off.
// Tap again while it runs and it turns off.
import * as THREE from 'three';
import { toon, PartBuilder } from './toon.js';
import { RIM_TOP } from './scenery.js';
import { BED } from './sim.js';

const RUN = 12;          // seconds of water per tap
const FLOW = 14;         // water added per second (sand height units x cells)

export class Hose {
  constructor({ sand, audio, particles, x, z, y, dir }) {
    this.sand = sand; this.audio = audio; this.particles = particles;
    const H = sand.size / 2;
    this.group = new THREE.Group();
    this.base = new THREE.Vector3();
    this.base.set(x ?? (-H - 0.75), y ?? (BED - 0.1), z ?? (H + 0.75));
    this.group.position.copy(this.base);
    // inward direction across the box diagonal
    this.dir = (dir ? dir.clone() : new THREE.Vector3(1, 0, -1)).normalize();
    this.group.rotation.y = Math.atan2(this.dir.x, this.dir.z);

    const pb = new PartBuilder();
    const pipe = toon(0x9aa3ab), red = toon(0xd8352a), green = toon(0x3f9a3a), brass = toon(0xd9a441), conc = toon(0xb9b2a6);
    pb.add(new THREE.CylinderGeometry(0.42, 0.5, 0.22, 20), conc, 0, 0.11, 0);
    pb.add(new THREE.CylinderGeometry(0.09, 0.09, 1.9, 14), pipe, 0, 1.15, 0);
    pb.add(new THREE.CylinderGeometry(0.12, 0.12, 0.12, 14), pipe, 0, 2.1, 0);
    // spout pointing into the box
    pb.add(new THREE.CylinderGeometry(0.07, 0.07, 0.38, 12).rotateX(Math.PI / 2), brass, 0, 1.85, 0.22);
    // green hose coil hanging on the pipe
    for (let k = 0; k < 3; k++) pb.add(new THREE.TorusGeometry(0.34 - k * 0.02, 0.055, 8, 28), green, 0, 1.0 - k * 0.1, -0.16, 0.25, 0, 0);
    // hose running from the spout over the rim to the nozzle
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 1.85, 0.4), new THREE.Vector3(0, 1.35, 0.75), new THREE.Vector3(0, RIM_TOP + 0.25, 1.15),
      new THREE.Vector3(0, RIM_TOP + 0.45, 1.6), new THREE.Vector3(0, RIM_TOP + 0.4, 1.95)]);
    pb.add(new THREE.TubeGeometry(curve, 30, 0.055, 8), green, 0, 0, 0);
    pb.add(new THREE.CylinderGeometry(0.075, 0.06, 0.32, 12).rotateX(Math.PI / 2 - 0.35), brass, 0, RIM_TOP + 0.35, 2.12);
    // the rim clip that holds it
    pb.add(new THREE.BoxGeometry(0.22, 0.14, 0.34), toon(0x555b60), 0, RIM_TOP + 0.15, 1.15);
    pb.build(this.group, { thickness: 0.03 });

    // the tap wheel turns, so it is its own part
    this.wheel = new THREE.Group();
    const wb = new PartBuilder();
    wb.add(new THREE.TorusGeometry(0.2, 0.045, 8, 20), red, 0, 0, 0);
    for (let k = 0; k < 3; k++) wb.add(new THREE.BoxGeometry(0.4, 0.05, 0.05), red, 0, 0, 0, 0, 0, k * Math.PI / 3);
    wb.add(new THREE.CylinderGeometry(0.06, 0.06, 0.1, 12).rotateX(Math.PI / 2), red, 0, 0, 0);
    wb.build(this.wheel, { thickness: 0.025 });
    this.wheel.position.set(0, 2.25, 0);
    this.wheel.rotation.x = -Math.PI / 2;
    this.group.add(this.wheel);

    this.group.updateMatrixWorld(true);
    this.nozzle = this.group.localToWorld(new THREE.Vector3(0, RIM_TOP + 0.38, 2.3));
    this.spoutDir = this.dir.clone().multiplyScalar(1.5).add(new THREE.Vector3(0, 0.9, 0));
    this.landing = new THREE.Vector3(this.base.x + this.dir.x * 3.0406, 0, this.base.z + this.dir.z * 3.0406);
    this.on = 0;          // seconds of water left
    this.spin = 0;
  }

  hitPoints() { return [this.group.localToWorld(new THREE.Vector3(0, 1.6, 0)), this.group.localToWorld(new THREE.Vector3(0, RIM_TOP + 0.3, 1.9))]; }

  tap() {
    // a second tap turns the water off again
    if (this.on > 0) { this.stop(); return true; }
    this.on = RUN;
    this.spin = 1;
    this.audio.valve();
    return true;
  }

  stop() { if (this.on > 0) { this.on = 0; this.spin = 1; this.audio.valve(); this.audio.setHose(0); } }

  update(dt) {
    let busy = false;
    if (this.spin > 0) { this.spin = Math.max(0, this.spin - dt * 1.5); this.wheel.rotation.z += dt * 6 * this.spin * (this.on > 0 ? 1 : -1); busy = true; }
    if (this.on > 0) {
      const before = this.on;
      this.on = Math.max(0, this.on - dt);
      // flow eases in and out so the stream starts and stops gently
      const f = Math.min(1, (RUN - this.on) / 0.8, this.on / 1.5);
      this.audio.setHose(f);
      this.particles.water(this.nozzle, this.spoutDir, simDice() < f * dt * 60 ? 2 : 0);
      const p = this.landing;
      if (!this.sand.inBounds || this.sand.inBounds(p.x, p.z)) {
        const wx = p.x + (simDice() - 0.5) * 0.3, wz = p.z + (simDice() - 0.5) * 0.3;
        if (!this.sand.inBounds || this.sand.inBounds(wx, wz)) {this.sand.supplies?.hand('water',FLOW*f*dt);this.sand.addWater(wx,wz,.35,FLOW*f*dt);}
        if (simDice() < dt * 4 * f) this.particles.dust({ x: p.x, y: this.sand.surfaceAt(p.x, p.z) + 0.05, z: p.z }, 1);
      }
      if (this.on === 0 && before > 0) { this.spin = 1; this.audio.valve(); this.audio.setHose(0); }
      busy = true;
    }
    return busy;
  }
}
