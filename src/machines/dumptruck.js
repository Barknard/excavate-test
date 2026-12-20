import {motionProfiles} from '../framework/vehicle-profiles.js';
import {tipFailure,warn} from '../framework/forces.js';
import {stream} from '../framework/streams.js';
const simDice=stream('machines/dumptruck');
import { inventory } from '../framework/cargo.js';
import { GROUND } from '../materials.js';
import * as THREE from 'three';
import {Articulated,tractor} from './semi.js';
import {HEIGHT,PIN} from '../transport.js';
import {axle} from './kit.js';
import * as FD from '../fleetdetail.js';
import { DIGGERS, recruit, greet, helpOrder, letGo, areasOf, sourceSpot, haulAwaySpots } from '../team.js';
import { dropFor, sandSpots, showAuto, pileAxes, setUnloadSpot, unloadSpotOf } from '../teamup.js';
import { TRUCK_COMMON, TruckBase, truckChassis, truckWheels } from './truckbase.js';
import { BL, CB, CH, DK, RD, Ram, ST, TAU, Y, box, clamp, ease, lampMarker, tailMarkers, marker, mats, pin, HEFT } from './kit.js';
import { _w } from './machine.js';
import { partLocal } from '../grains.js';
import { LoadHeap } from '../loadheap.js';
import { plant } from './plant.js';
import { SLIDE, slideStep, gateStep } from './slide.js';

const _hp = { x: 0, h: 0 };
// Row 106: the load in the bed. BED_GRIP: the most the truck's tyres can push or brake it (g), so a frame where the drive
// stands still between two legs is not felt as a 1 g jolt; BED_HOLD: the lean (g) sand heaped over the bed's sides
// shrugs off, so ordinary starts, stops and turns (about 0.25 g) keep it and a hard stop still slops some over
// (lanes/vehicles2/spill.mjs; cr_assist: a load lost about 15% on the road with the default 0.05)
const BED_GRIP = 0.35, BED_HOLD = 0.25;

// still free and waiting beside (or driving over to) the digger it picked
const waiting = (t) => !t.parked && !t.job && !t.target && !t.orders.length && (t.state === 'ready' || t.state === 'driving');

// ------------------------------------------------------------------ dump truck
// bedColor: the tipper body's paint; look: its own model template (template() in kit.js keeps one per look); tray: its
// picture on the tool bar (tbicons.js), so four trucks are four different buttons
const DUMP = {
  ...TRUCK_COMMON, kind: 'dumptruck', label: 'Red Dump Truck', action: 'haul', speed: 2.1, capacity: 140, helps: true,
  voice: { pitch: 0.72, gain: 0.5, kind: 'big' },
  bed: [0, 1.62, -0.75], PIV: [0, 0.95, -2.05], TIP: 0.87,   // (TIP: the bed tips to 50 degrees, as far as a real rear dump goes; was 54, Eddie Dec 17)
  // row 91 (Eddie Dec 17 02:11Z, the tilt looked too dramatic): the bed rises over RAISE_T s and comes down over LOWER_T s
  // (were 2.4 and 2.0) at a steady hydraulic pace, easing in and out over the first and last TIP_RAMP of the move
  // (tipEase), so it is never faster than 1.33 times its average (the old ease peaked at 1.5 times a shorter move's)
  RAISE_T: 3.6, LOWER_T: 3.0, TIP_RAMP: 0.25,
  bedColor: RD, look: 'dumptruck', tray: 'dumptruck-red',
};
// how far through a bed move (0 to 1) at k of its time: a steady pace with a gentle start and stop over ramp of it each
// end, the way a hydraulic ram moves (most at full speed, 1 / (1 - ramp) times the average)
function tipEase(k, ramp) {
  if (k <= 0) return 0;
  if (k >= 1) return 1;
  const v = 1 / (1 - ramp);
  if (k < ramp) return 0.5 * v * k * k / ramp;
  if (k > 1 - ramp) return 1 - 0.5 * v * (1 - k) * (1 - k) / ramp;
  return 0.5 * v * ramp + v * (k - ramp);
}
export class DumpTruck extends TruckBase {
  static SPEC = DUMP;
  // each painted truck below passes its own spec (new.target: the class being made)
  constructor(o) { super(o, new.target.SPEC || DUMP); this.tray = this.spec.tray; }
  onStop() {
    const t0 = this.tilt;
    if (t0 > 0.01) this.steps.push({ k: 'anim', dur: 1.2, fn(k) { this.tilt = t0 * (1 - ease(k)); return 0.5; } });
  }

  static buildTemplate(spec = DUMP) {
    const BC = spec.bedColor ?? RD;   // the bed's paint (its ribs, rails and hinges stay dark)
    const root = new THREE.Group();
    const frame=spec.tipper?tipperFrame(root,spec):root;
    if(!spec.tipper){
    const b = new CB();
    const c = truckChassis(b, Y);
    FD.truck(b, 7);
    b.add(box(0.2, 0.18, 0.3), DK, 0, 0.8, -2.0);                                   // bed hinge
    b.add(box(0.3, 0.2, 0.25), DK, 0, 0.55, 0.5);                                   // ram mount
    b.build(root);
    marker(root, 'beaconAt', -0.55, c.roofY, 1.25);
    marker(root, 'exhaustAt', ...c.ex);
    lampMarker(root, 0, c.l0); lampMarker(root, 1, c.l1); tailMarkers(root, c.tail);
    truckWheels(root);
    }
    // the tipper body
    const bed = new THREE.Group(); bed.name = 'bed';
    bed.position.set(...spec.PIV);
    const d = new CB();
    const BL=spec.tub?.length??2.6, BW=spec.tub?.width??1.95, BH2=spec.tub?.height??.62;
    d.add(box(BW, 0.08, BL), BC, 0, 0.04, BL / 2);
    for (const sx of [-1, 1]) {
      d.add(box(0.06, BH2, BL), BC, sx * (BW / 2 - 0.03), BH2 / 2 + 0.04, BL / 2);
      d.add(box(0.1, 0.08, BL + 0.05), DK, sx * (BW / 2 - 0.03), BH2 + 0.06, BL / 2);
      for (const z of (spec.tipper?Array.from({length:10},(_,i)=>.29+i*(BL-.58)/9):[.35,.95,1.55,2.15])) d.add(box(0.05, BH2, 0.08), DK, sx * (BW / 2 + 0.02), BH2 / 2 + 0.04, z);
      d.add(box(0.12, 0.1, BL), DK, sx * 0.42, -0.04, BL / 2);
    }
    d.add(box(BW, 1.04, 0.08), BC, 0, 0.52, BL);                                    // front wall
    d.add(box(BW, 0.06, 0.6), BC, 0, 1.04, BL + 0.28);                              // cab guard
    for (const x of [-0.6, 0, 0.6]) d.add(box(0.06, 0.06, 0.6), DK, x, 1.0, BL + 0.28, 0, 0, 0, false);
    d.add(box(BW + 0.06, 0.08, 0.08), DK, 0, 1.06, BL + 0.58);
    FD.dumpBed(d, BL, BW, BH2);
    d.build(bed);
    const gate = new THREE.Group(); gate.name = 'gate';
    gate.position.set(0, BH2 + 0.04, -0.02);
    const g = new CB();
    g.add(box(BW - 0.08, BH2, 0.06), BC, 0, -BH2 / 2, 0);
    g.add(box(BW - 0.08, 0.06, 0.08), DK, 0, -BH2 + 0.03, -0.02);
    for (const sx of [-1, 1]) g.add(pin(0.04, 0.14), ST, sx * (BW / 2 - 0.1), 0, 0);
    FD.dumpGate(g, BW, BH2);
    g.build(gate);
    bed.add(gate);
    const load = new THREE.Mesh(new THREE.SphereGeometry(1, 18, 10, 0, TAU, 0, Math.PI / 2), mats().sand);
    load.name = 'loadMesh'; load.visible = false; load.castShadow = true;
    load.position.set(0, 0.08, BL / 2);
    bed.add(load);
    frame.add(bed);
    return root;
  }

  // ---------- teamwork ----------
  // A job is either 'bring' (loads of sand to where it was sent, filled by a digging friend it calls over) or 'away'
  // (carrying a digger's sand away from the digger's painted area). this.dumpZone holds where the loads go.
  // A tap: bring a load of sand here (a bed that is already partly full goes there straight away).
  command(world) {
    if (this.parked) return false;
    if (this.job && this.job.kind === 'away') this.endJob();
    const [x, z] = this.clampXZ(world.x, world.z, 0.5);
    this.bring([{ x, z, cells: null }], 1);
    return true;
  }
  // a painted area is where the loads go: one load for each part of it (up to three; built up higher with the mouse
  // wheel, input.js: that many times more, up to eight); the paint fades as each lands
  planArea(reg) {
    if (this.job && this.job.kind === 'away') this.endJob();
    const zone = reg.cover(2.2, 6, 1.5);
    reg.assign(zone);
    const lift = this.planStroke && this.planStroke.lift > 1 ? Math.round(this.planStroke.lift) : 1;
    this.bring(zone, Math.min(8, clamp(zone.length, 1, 3) * lift), true);
    return [];
  }
  // Where its loads go (the only order a dump truck takes from the child: a dump zone). Carrying a digger's sand: that
  // task's unload spot (teamup.js, shared by the digger and its trucks). Otherwise this truck's own loads: the next one
  // goes there (one it carries now, or one a friend fills for it, as a painted dump zone). x null: the child's spot
  // of the task is taken away.
  setUnloadSpot(x, z, opt) {
    const j = this.job;
    if ((j && j.kind === 'away' && j.mate) || x === null || x === undefined) return setUnloadSpot(this, x, z, opt);
    if (this.parked) return null;
    const [cx, cz] = this.clampXZ(x, z, 0.5), p = this.root.position;
    const S = sandSpots(pileAxes(cx, cz, p.x, p.z, this.heading), this.sand);
    if (j && j.kind === 'bring' && !j.build) { this.dumpZone = S; this.dumpNext = 0; }
    else if (!j) this.bring(S, 1);
    return unloadSpotOf(this);
  }
  get unloadSpot() { return unloadSpotOf(this); }
  bring(spots, loads, isArea = false) {
    let j = this.job;
    if (!j) { j = this.job = { kind: 'bring', left: 0, mate: null, src: null, tryT: 0, lonely: 0 }; this.dumpZone = []; this.dumpNext = 0; }
    if (!this.dumpZone) { this.dumpZone = []; this.dumpNext = 0; }
    for (const s of spots) this.dumpZone.push(s);
    if (isArea) j.area = this.area;
    j.left = Math.min(8, j.left + loads);
    j.tryT = 0;
    if (this.load > this.capacity * 0.1 && !this.hauling()) this.haulNext();
    this.idle = 0;
    if (this.state === 'asleep' || this.state === 'sleeping') this.wake();
    else if (this.state === 'ready' && this.orders.length) this.nextOrder();
  }
  hauling() { return this.orders.some((o) => o.haul) || !!(this.target && this.target.haul); }
  haulNext() {
    const j = this.job;
    let z = this.dumpZone && this.dumpZone.length ? this.dumpZone[this.dumpNext++ % this.dumpZone.length] : null;
    if (j) j.tries = (j.tries || 0) + 1;
    // could not get through to where the loads go after several goes: tip it just behind, here. Far from that spot
    // (boxed in for a moment, say between the crane's footing and another truck) it keeps trying a while longer first:
    // a load tipped in the middle of the site is a heap in everyone's way
    const q0 = this.root.position, far = z && Math.hypot(z.x - q0.x, z.z - q0.z) > 8;
    if (!z || (j && j.tries > (far ? 12 : 4))) {
      const [fx, fz] = this.fwd(), q = this.root.position;
      const tail=this.trailer?.point(this.trailer.tail+.81);
      const [x,zz]=this.clampXZ(tail?.x??q.x-fx*3.2,tail?.z??q.z-fz*3.2,.5);
      z = { x, z: zz, cells: null };
    }
    const p = new THREE.Vector3(z.x, this.ground(z.x, z.z), z.z); p.order = true; p.area = true; p.haul = true;
    if (z.cells) p.cells = z.cells;
    p.pullOut = !!this.atHelper;   // loaded beside a digger: drives out forward first (plan)
    this.orders.push(p);
    this.atHelper = null; this.helpTries = 0;
  }
  // a load has landed: the bed went from carrying sand to (nearly) empty
  landed() {
    const j = this.job;
    if (this.load > this.capacity * 0.1) { j.bedFull = true; return false; }
    if (this.load > this.capacity * 0.05 || !j.bedFull) return false;
    j.bedFull = false; j.tries = 0;
    return true;
  }
  // called by a digger that has a painted area and nobody to carry its sand
  haulAway(dig) {
    if (this.job || this.parked || !dig.area) return false;
    // the task's unload spot (teamup.js): the child's flag, or the spot the team picked before; else a spot picked
    // now, kept on the digger (and shown as its flag) for every load of the task from now on
    let F = dropFor(dig, this);
    if (!F) {
      const S = haulAwaySpots(this.sand, this.fleet, dig.area);
      if (!S.length) return false;
      const I = dig.area.info();
      showAuto(dig, pileAxes(S[0].x, S[0].z, I.cx, I.cz));
      F = dropFor(dig);
    }
    const zone = F ? sandSpots(F, this.sand) : haulAwaySpots(this.sand, this.fleet, dig.area);
    if (!zone.length) return false;
    this.job = { kind: 'away', mate: dig, left: Infinity, src: null };
    dig.haulMate = this;
    this.dumpZone = zone; this.dumpNext = 0;
    greet(this.fleet, dig, this);
    return true;
  }
  endJob() {
    const j = this.job;
    if (!j) return;
    this.job = null;
    if (j.mate) { if (j.mate.helping === this) letGo(j.mate); if (j.mate.haulMate === this) j.mate.haulMate = null; }
    this.atHelper = null; this.helpTries = 0;
    if (!this.hauling()) this.dumpZone = null;
  }
  cancelOrders() { this.endJob(); super.cancelOrders(); }
  // An idle, empty truck goes and waits beside a working digger (truckbase.js readyTick). With four trucks only one
  // waits beside each digger: a digger another truck already waits for (or is on its way to) is left to that truck.
  // A truck on a team job always goes to its own friend.
  findDigger() {
    const dig = super.findDigger();
    const mine = dig && this.job && this.job.mate === dig;
    if (dig && !mine && this.fleet.some((t) => t !== this && t.waitsFor === dig && t.kind === 'dumptruck' && waiting(t))) { this.waitsFor = null; return null; }
    this.waitsFor = dig;
    return dig;
  }
  update(dt, time) { if (this.job) this.teamTick(Math.min(dt, 0.05)); return super.update(dt, time); }
  // a few times a second: keep the friend busy, call one if there is none, and end the job when it is done
  teamTick(dt) {
    const j = this.job;
    this.teamT = (this.teamT || 0) - dt;
    if (this.teamT > 0) return;
    this.teamT = 0.25;
    if (this.parked || this.parkWanted || this.state === 'asleep' || this.state === 'sleeping') { this.endJob(); return; }
    const hauling = this.hauling(), m = j.mate;
    if (this.landed() && j.kind === 'bring') j.left--;
    if (j.kind === 'away') {
      const busy = m && !m.parked && m.state !== 'asleep' && m.state !== 'sleeping' && (m.orders.some((o) => o.area) || !!(m.target && m.target.area));
      if (busy) { this.idle = 0; return; }
      // the digger has finished: take what is in the bed away, then the job is over
      if (hauling) return;
      if (this.load > this.capacity * 0.1) { if (this.state === 'ready') { this.haulNext(); this.nextOrder(); } return; }
      this.endJob();
      return;
    }
    // loads still to fill (one on its way counts as done): none left lets the friend go; the job ends once the bed is empty
    if (j.left - (hauling ? 1 : 0) <= 0) {
      if (m) { letGo(m); j.mate = null; }
      if (hauling) return;
      if (this.load > this.capacity * 0.1) { if (this.state === 'ready') { this.haulNext(); this.nextOrder(); } return; }
      this.endJob();
      return;
    }
    if (m && (m.helping !== this || m.parked)) j.mate = null;   // the child gave the helper its own job
    if (!j.mate) {
      j.tryT -= 0.25; j.skipT = (j.skipT || 0) - 0.25;
      if (j.tryT <= 0) {
        j.tryT = 2;
        const p = this.root.position, h = recruit(this.fleet, p.x, p.z, DIGGERS, (o) => o !== j.skip || (j.skipT || 0) <= 0);
        if (h) { j.mate = h; j.everMate = true; h.helping = this; j.src = null; this.helpTries = 0; greet(this.fleet, this, h); }
      }
      if (!j.mate) {
        // nobody free to help for a while: take what is in the bed (it may still wait beside a digger at work)
        j.lonely += 0.25;
        if (j.lonely > 8 && !hauling && this.state === 'ready' && this.load > this.capacity * 0.1) { j.lonely = 0; this.haulNext(); this.nextOrder(); }
        // nobody at all to fill it and an empty bed: just drive over there (a tap still does something), then stop
        else if (j.lonely > 6 && !hauling && this.state === 'ready' && !j.everMate) { j.left = 0; this.haulNext(); this.nextOrder(); }
        return;
      }
    }
    j.lonely = 0;
    const h = j.mate;
    h.idle = 0; this.idle = 0;
    // a friend that has not moved or scooped for a long while is stuck: let it go and look for another
    const hp = h.root.position, w = j.watch;
    if (!w || w.h !== h || Math.hypot(hp.x - w.x, hp.z - w.z) > 0.4 || Math.abs(h.load - w.load) > 0.5 || this.hauling() || this.atHelper !== h) {
      j.watch = { h, x: hp.x, z: hp.z, load: h.load, t: 0 };
    } else if ((w.t += 0.25) > 30) {
      letGo(h); j.mate = null; j.skip = h; j.skipT = 40; j.watch = null;
      return;
    }
    // one scoop at a time, where the sand is, a little way from where the loads are going
    const pending = h.orders.some((o) => o.help === this) || !!(h.target && h.target.help === this);
    if (pending || h.state === 'waking') return;
    // the last go brought nothing (out of reach, a wall, a hole): two of those and it digs somewhere new
    const got = this.load + h.load;
    if (j.gave !== undefined && !this.hauling()) j.dry = Math.abs(got - j.gave) > 1 ? 0 : (j.dry || 0) + 1;
    j.gave = got;
    if (j.dry >= 2 && j.anchor) { (j.shun || (j.shun = [])).push(j.anchor); if (j.shun.length > 4) j.shun.shift(); j.anchor = null; j.dry = 0; }
    const avoid = areasOf(this.fleet), Z = this.dumpZone[this.dumpNext % this.dumpZone.length];
    // dig round one spot (the anchor) so the friend and the truck stay put; a truck that could not get beside the
    // friend sets the anchor near itself instead
    const A = j.anchor;
    let s = A ? sourceSpot(this.sand, this.fleet, A.x, A.z, A.near ? { r0: 3.5, r1: 6, step: 0.75, avoid, keep: [h], shun: j.shun } : { r1: 1.8, step: 0.6, avoid, keep: [h], from: j.src || A }) : null;
    const fresh = !s || A.near;
    if (!s) s = sourceSpot(this.sand, this.fleet, Z.x, Z.z, { r0: 5.5, r1: 10, step: 1, avoid, keep: [h], shun: j.shun });
    if (s) { if (fresh) j.anchor = { x: s.x, z: s.z }; j.src = s; helpOrder(h, s.x, s.z, this); }
  }

  rigMore() {
    this.bed = this.part('bed'); this.gate = this.part('gate');
    // row 78: the load is a heap of the sand that went in (loadheap.js), laid where each grain landed, so no two loads
    // look alike; it stands in for the model's old mound (same name, so hulls and paint still pass it by)
    const old = this.part('loadMesh');
    this.heap = new LoadHeap({ w:(this.spec.tub?.width??1.95)-.11, l:(this.spec.tub?.length??2.6)-.12, nx:16,nz:this.spec.tipper?48:20,cap:this.capacity,fullH:this.spec.tipper?.53:.42,wallH:(this.spec.tub?.height??.62)-.06, hold: BED_HOLD, lip: 'z0' });
    this.loadMesh = this.heap.mesh; this.loadMesh.name = 'loadMesh';
    this.loadMesh.position.set(0, 0.08, 0.06);
    old.parent.add(this.loadMesh); old.removeFromParent();
    this.bedRam = this.deck?new Ram(this.deck,.128,.61,CH,[-.42,.42]):new Ram(this.model,.1,.5,CH);
    this._a = new THREE.Vector3(0, 0.5, 0.5); this._b = new THREE.Vector3();
    if(this.deck)this._a.set(0,-.13,-.35);
    this.spd0 = 0; this.ax = 0; this.az = 0;
    this.slide = {}; this.gateS = {}; this.gateA = 0;   // row 102 (slide.js)
    this.applyBed();
  }
  applyBed() {
    const th = -this.tilt, P = this.spec.PIV;
    this.bed.rotation.x = th;
    this.gate.rotation.x = this.gateA || 0;   // row 102: the tailgate hangs from its top hinge and swings (gateStep)
    const y0 = -0.02, z0 = this.spec.tipper?this.spec.tub.length-.57:2.3;
    this._b.set(0, P[1] + y0 * Math.cos(th) - z0 * Math.sin(th), P[2] + y0 * Math.sin(th) + z0 * Math.cos(th));
    this.bedRam.set(this._a, this._b);
  }
  // the heap follows the load: what came in lies where it landed, what left went from the tailgate end; a hard stop, a
  // quick start or a sharp turn leans it, and a full heap slops over the side as real grains
  sloshLoad(dt) {
    const H = this.heap;
    if (dt > 0) {
      const spd = this.v / dt, a = (spd - this.spd0) / dt, lat = spd * this.turn / dt;
      this.spd0 = spd;
      const G = BED_GRIP * 9.8;
      this.az += (clamp(a, -G, G) - this.az) * 0.3; this.ax += (clamp(-lat, -G, G) - this.ax) * 0.3;
      const v = this.tilt < 0.02 ? H.slosh(this.ax, this.az) : 0;
      if (v > 0) {
        _w.set(H.sx, 0.08 + H.wallH, H.sz + 0.06); this.bed.localToWorld(_w);
        const h = this.heading, fx = Math.sin(h), fz = Math.cos(h), out = H.sx > 0.8 ? 1 : H.sx < -0.8 ? -1 : 0;
        const got = this.particles.grains.pourLoad(this, v, _w.x, _w.y, _w.z, fx * spd + fz * out * 0.6, 0.2, fz * spd - fx * out * 0.6, 0.12, null, true);
        H.poured(got);
      }
    }
    H.sync(inventory(this,GROUND).bulk, this.loadMoist || 0, this.loadMat | 0, this.tilt);
    H.draw();
  }

  // Tipping: the bed rises, the load slides out over the tailgate as a stream of real grains for as long as it takes
  // (the bed stays up until it is empty, a few seconds), and the bed comes down. The heap behind the truck is built by
  // the grains themselves, each laying its sand where it lands (grains.js), so it grows as the stream runs.
  plan(o) {
    return [
      ...(o.pullOut ? [this.pullOut(2.4)] : []),
      ...(o.managed?[]:this.approachRear(o,this.spec.tipReach??2.75,{delivery:true})),
      { k:'call', fn(){
        const message=tipFailure(this)||this.fleet?.mind?.tipZone?.(this);
        if(message){warn(this,message);this.stopNow();}
      }},
      { k: 'anim', dur: this.spec.RAISE_T, fn(k, dt) { if (!this.plantMap) plant(this, true); this.tilt = tipEase(k, this.spec.TIP_RAMP) * this.spec.TIP; this.pour(dt); this.work = 0.8; return 0.85; } },
      { k: 'anim', dur: 8, fn(k, dt, s) { this.pour(dt); if (s.t > 1.2 && this.load <= 0) s.t = s.dur; this.work = 0.6; return 0.7; } },
      { k: 'anim', dur: this.spec.LOWER_T, fn(k, dt) { this.tilt = (1 - tipEase(k, this.spec.TIP_RAMP)) * this.spec.TIP; this.pour(dt, k > 0.4 ? 4 : 1.5); this.work = 0.6; if (k >= 1){plant(this,false);this.fleet?.mind?.releaseBay?.(this);} return 0.6; } },
      ...(o.managed?[]:[this.straight(1.8)]),
    ];
  }
  // sand slides out of the tipped bed behind the truck: grains of it, thrown from the tailgate (the bed's hinge end,
  // across its width), faster the steeper the bed. boost: a quicker run (the last of it as the bed comes down).
  // Row 102: while the bed rises and stands up the load slides out in stages, a slab at a time, as its material allows
  // (slide.js); as the bed comes down (boost) whatever is left runs out steadily as before.
  pour(dt, boost = 1) {
    if (this.load <= 0) { this.slide.rush = 0; return; }
    if((this.tipCheck=(this.tipCheck||0)-dt)<=0){
      this.tipCheck=.13;
      const message=tipFailure(this);
      if(message){warn(this,message);this.stopNow();return;}
    }
    let want;
    if (boost > 1) {
      if (this.tilt < 0.3 && boost < 2) return;
      want = this.capacity * dt / 3.6 * boost * clamp((this.tilt - 0.25) / 0.5, 0.25, 1.3);
    } else {
      want = slideStep(this.slide, dt, Math.max(0, this.tilt - this.pitch), this.loadMat | 0, this.loadMoist || 0, this.load, this.capacity, this.spec.slide || SLIDE);
      if (!(want > 0)) return;
    }
    const G = this.particles.grains, h = this.towAngle??this.heading, fx = Math.sin(h), fz = Math.cos(h);
    // from the heap's tailgate end: where the sand still lies across it, as high as it stands (so each dump runs out its
    // own way and lays its own heap on the ground)
    const got = this.heap.pick(_hp);
    const lx = got ? clamp(_hp.x, -0.8, 0.8) : (simDice() - 0.5) * 1.5, ly = 1.02 + (got ? Math.min(0.4, _hp.h) : simDice() * 0.3 * Math.min(1, this.load / (this.capacity * 0.4)));
    const T = this.deck?this.bed.localToWorld(new THREE.Vector3(lx,ly-.95,-.07)):this.local(lx,-2.12), sp = (0.7 + 0.9 * clamp(this.tilt, 0, 1)) * (1 + 0.4 * (this.slide.rush || 0));   // (a slab rushes out faster)
    const outlet=this.deck?T.y:this.root.position.y+ly;
    const out = G.pourLoad(this, want, T.x, outlet, T.z, -fx * sp, -0.3, -fz * sp, 0.22, null);
    if (!out) return;
    const P = this.deck?this.trailer.point(this.trailer.tail+.8):this.local(0,-2.7-this.tilt*.3);
    _w.set(T.x,outlet,T.z);
    if (simDice() < 0.5) this.particles.fines(_w, 1, this.loadMoist, this.loadMat);
    if (this.loadMat !== 2 && this.loadMoist < 0.5 && simDice() < dt * 6) { _w.set(P.x, this.ground(P.x, P.z) + 0.1, P.z); this.particles.dust(_w, 1); }
  }
  // Grains thrown at the bed (a digger's pour, grains.js): caught where they reach the heap in the bed (or the floor),
  // and their sand goes into the load, so the heap grows grain by grain. Not while the bed is up.
  catchGrain(x, y, z, frame) {
    if (this.tilt > 0.05 || this.parked) return false;
    const v = partLocal(this, this.bed, x, y, z, frame);
    if (Math.abs(v.x)>this.heap.w/2 || v.z < .06 || v.z>this.heap.l+.06 || v.y > 1.2) return false;
    const top = this.heap.surfaceAt(v.x, v.z - 0.06);
    if (v.y >= 0.1 + Math.max(0, top)) return false;
    this.heap.hit(v.x, v.z - 0.06);   // (its sand lies where it landed)
    // (row 86: where on the truck it landed, for the jolt it gives the springs)
    const p = this.root.position, h = this.heading, dx = x - p.x, dz = z - p.z;
    this._hitL = dx * Math.sin(h) + dz * Math.cos(h); this._hitS = dx * Math.cos(h) - dz * Math.sin(h);
    return true;
  }
  // row 106 (C's find): whether a load let go at world (x, z) falls into the bed: over its floor, at least inset m in from
  // its walls (catchGrain's bounds), with the bed down. The excavator checks the spot its bucket would tip at (reachOf)
  overBed(x, z, inset = 0) {
    if (this.tilt > 0.05 || this.parked) return false;
    this.bed.updateWorldMatrix(true, false);
    const v = (this._ob || (this._ob = new THREE.Vector3())).set(x, this.bedWorld().y, z).applyMatrix4((this._obM || (this._obM = new THREE.Matrix4())).copy(this.bed.matrixWorld).invert());
    return Math.abs(v.x)<this.heap.w/2-inset && v.z>.06+inset && v.z<this.heap.l+.06-inset;
  }
  takeGrain(vol, moist, mat) {
    const a = this.receive(vol, moist, mat >= 0 ? mat : this.loadMat);
    if (a > 0) this.thud(a, this._hitL ?? -1.1, this._hitS ?? 0);
    return a;
  }
  // row 86 (Eddie: "the truck rocks and heaves based on the heavy load. and you see it sink a bit and compress in the
  // weight"): sand landing in the bed knocks the body down on its springs where it lands (the tail dips, the near side
  // dips), and a whole bucketful dropped in at once (about a third of the bed) heaves it a few centimetres and rocks it,
  // settling with a bounce. The load's weight itself squats it lower (machine.js heftPose)
  thud(vol, l, side) {
    const R = this.ride;
    if (!R) return;
    const f = Math.min(0.5, vol / this.capacity), K = this.heftSpec.thud;
    R.vy -= K.y * f;
    R.vp += K.p * f * Math.max(-2, Math.min(2, l));
    R.vr -= K.r * f * Math.max(-1, Math.min(1, side));
    this.quiet = false;
  }
  dropLoad() { /* the load stays in the bed */ }
  // (the gate hangs plumb, so it feels how far the truck stands nose up too: pitch is plus nose down)
  animateMore(dt) { this.gateA = gateStep(this.gateS, Math.min(dt, 0.05), this.tilt, this.slide.rush || 0, (this.spec.slide || SLIDE).gate, -this.pitch); this.applyBed(); this.sloshLoad(Math.min(dt, 0.05)); }
}

// Keep the dumptruck job API. The contact planner uses the same articulated
// chain as a transporter, with a much shorter tandem or tridem under the tub.
function endDump(name,color,short){
  const motion=short?motionProfiles.tandem:motionProfiles.tridem;
  const {length,tail,bogie,height,width}=motion.tub;
  const spec={...DUMP,tipper:true,short,bedColor:color,look:'dumptruck-'+name,tray:'dumptruck-'+name,
    motion,backing:motion.backing,
    label:(short?'Blue':'Green')+' End Dump',speed:motion.speed,turnR:motion.turnR,
    radius:short?2.7:3.35,halfSize:{x:1.25,y:2.7,z:short?2.35:2.81},
    boxOffset:{x:0,y:0,z:short?0:.46},discs:[[short?1.3:2.21,1.1],[.42,1.1],[PIN,1.15]],
    bed:[0,HEIGHT+.15+height,PIN-tail+length*.5],PIV:[0,.15,-tail],TIP:.82,
    tipReach:tail-PIN+.81,RAISE_T:short?5.1:5.8,LOWER_T:4.4,capacity:motion.capacity,
    voice:{kind:'big',pitch:short?.68:.61,gain:.54},
    heft:{...HEFT.dumptruck,mass:short?1.89:2.14,spread:1.43,load:short?2.43:2.78,heavy:true,
      shift:{p:.018,y:.07,at:-1,back:.45}},
    tub:{length,width,height,tail,bogie}};
  return class EndDump extends Articulated(DumpTruck){
    static SPEC=spec;
    constructor(o){
      super(o);
      const host=this;
      this.trailer={tail,bogie,
        get weight(){return inventory(host,GROUND).kg/((host.sand.dx||1/6)**2*1600*host.capacity)*spec.heft.load;},
        get locked(){return host.tilt>.01;},
        point(d,x=0,y=0){return host.deck.localToWorld(new THREE.Vector3(x,y,-d));}};
      this.align();
    }
    workMore(){return {...spec.tub,kingpin:PIN,tipReach:spec.tipReach,raise:spec.RAISE_T,lower:spec.LOWER_T,parkGap:1.3};}
    bedWorld(){return this.bed.localToWorld(this._bed.set(0,height+.04,length*.5));}
    update(dt,time){
      const busy=super.update(dt,time);
      this.align(dt);return busy;
    }
    hitPoints(){
      const pts=super.hitPoints().slice();
      for(let d=1;d<tail;d+=1.6)pts.push(this.trailer.point(d));
      return pts;
    }
    rigMore(){
      this.deck=this.part('fifthWheel');
      this.axles=Array.from({length:motion.axles},(_,i)=>this.part('bogie'+i));
      this.towAngle=this.heading;
      super.rigMore();
    }
  };
}

function tipperFrame(root,s){
  tractor(root,s,s.short?0xe7e8e4:0x243745);
  const deck=new THREE.Group();deck.name='fifthWheel';root.add(deck);
  deck.position.set(0,HEIGHT,PIN);
  const {tail,bogie}=s.tub,b=new CB(),count=s.motion.axles;
  for(const side of [-1,1]){
    b.add(box(.21,.26,tail+.26),DK,side*.73,-.061,-tail/2+.16);
    b.add(box(.22,.18,.26),ST,side*.76,.11,-tail);
    for(let j=0;j<9;j++)b.add(box(.07,.08,.34),j%2?Y:ST,side*1.19,.06,-tail+.39+j*(tail-.85)/8);
    b.add(box(.32,.38,.045),DK,side*.99,-.48,-tail+.17);
  }
  for(let z=.4;z<tail;z+=1.3)b.add(box(2.22,.14,.11),DK,0,.02,-z);
  b.add(box(2.4,.19,.19),DK,0,-.12,-tail);
  b.build(deck);
  tailMarkers(deck,{x:1,y:-.12,z:-tail-.11,rx:.85,rw:.12});
  for(let i=0;i<count;i++){
    const a=axle(deck,'bogie'+i,[.95,-.95],.42,.51,-bogie+(i-(count-1)*.5)*s.motion.spacing,ST,{dual:true,independent:true});
    delete a.userData.contact;a.position.y-=HEIGHT;
  }
  return deck;
}
function painted(name, color) {
  const Name = name[0].toUpperCase() + name.slice(1);
  const spec = { ...DUMP, label: Name + ' Dump Truck', bedColor: color, look: 'dumptruck-' + name, tray: 'dumptruck-' + name };
  const C = class extends DumpTruck { static SPEC = spec; };
  Object.defineProperty(C, 'name', { value: Name + 'DumpTruck' });
  return C;
}
export const YellowDumpTruck = painted('yellow', 0xf7c823);
export const BlueDumpTruck = endDump('blue',BL,true);
export const GreenDumpTruck = endDump('green',0x3f9c4e,false);
export const DUMP_TRUCKS = [YellowDumpTruck, DumpTruck, BlueDumpTruck, GreenDumpTruck];

// ------------------------------------------------------------------ recipe
// What this machine is, in one place: its spec (size, speed, how much it holds), its weight and springs (HEFT), and
// the shared actions it does (actions.js). check.mjs builds every recipe before each push.
export const RECIPE = { cls: DumpTruck, spec: DUMP, heft: HEFT.dumptruck, actions: ['drive', 'survey', 'haul', 'dump'] };
