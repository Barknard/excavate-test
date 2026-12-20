import {bedHeading,stagedBed,receiverBays} from '../framework/shuttle.js';
import {forwardBays} from '../rig.js';
import {planRoute} from '../nav.js';
import {steerFront} from '../framework/operators.js';
import { roomFor, inventory } from '../framework/cargo.js';
import * as THREE from 'three';
import { BUCKETERS, YIELD } from '../team.js';
import { GROUND } from '../materials.js';
import { AMB, BK, CH, DK, LR, ST, WH, Y, axle, box, cab, clamp, gridInside, lamp, loadKind, mat, mats, rbox, rod, stack, steerWheel, torus } from './kit.js';
import { Machine } from './machine.js';

// ======================================================================================================================
//                                     Trucks: dump truck, cement mixer, water truck
// ======================================================================================================================
export const TRUCK_COMMON = {
  steer: 'wheel', turnR: 3.0, pivot: -1.12, radius: 2.45, halfSize: { x: 1.14, y: 2.2, z: 2.33 }, boxOffset: { x: 0, y: 0, z: 0.06 },
  discs: [[1.25, 1.0], [-0.95, 1.12]], foot: { l: 1.4, w: 0.88 },
  prints: { pitch: 0.16, at: [[0.88, 1.35], [-0.88, 1.35], [0.88, -0.75], [-0.88, -0.75], [0.88, -1.5], [-0.88, -1.5]], w: 0.3, l: 0.06, a: 0.2 },
  dust: [[0.88, -1.9], [-0.88, -1.9]],
  hits: [[0, 1.3, 1.5], [0, 1.2, 0.0], [0, 1.2, -1.3]],
};
export function truckChassis(b, cabColor = Y) {
  const m = mats();
  for (const sx of [-1, 1]) b.add(box(0.14, 0.2, 4.15), DK, sx * 0.42, 0.62, 0.05);
  for (const z of [-1.8, -1.1, -0.2, 0.7]) b.add(box(0.84, 0.1, 0.1), DK, 0, 0.62, z, 0, 0, 0, false);
  b.add(rbox(1.92, 0.22, 0.18, 0.05), DK, 0, 0.5, 2.2);                             // bumper
  for (const sx of [-1, 1]) b.add(torus(0.05, 0.018, 8, 4), CH, sx * 0.5, 0.5, 2.3, Math.PI / 2, 0, 0, false);
  b.add(rbox(1.82, 0.42, 1.1, 0.06), cabColor, 0, 0.78, 1.55);                       // lower cab
  const roofY = cab(b, { y: 0.98, z: 1.55, w: 1.75, h: 0.9, d: 1.05, frame: cabColor, roof: cabColor, mirror: 2 });
  b.add(rbox(1.15, 0.36, 0.04, 0.02), DK, 0, 0.8, 2.1);
  b.addT(box(1.0, 0.3, 0.02), m.grille, 0, 0.8, 2.125);
  const l0 = lamp(b, 0.7, 0.76, 2.1), l1 = lamp(b, -0.7, 0.76, 2.1);
  for (const sx of [-1, 1]) {
    b.add(box(0.1, 0.06, 0.03), AMB, sx * 0.88, 0.76, 2.09, 0, 0, 0, false);
    b.add(box(0.3, 0.03, 0.18), DK, sx * 0.94, 0.45, 1.0);                          // steps
    b.add(box(0.42, 0.05, 0.95), DK, sx * 0.88, 0.94, 1.35);                        // front fenders
    b.add(box(0.42, 0.36, 0.03), BK, sx * 0.88, 0.42, -1.96);                       // mud flaps
    b.add(box(0.16, 0.1, 0.04), LR, sx * 0.72, 0.6, -2.18, 0, 0, 0, false);
    b.add(box(0.08, 0.1, 0.04), AMB, sx * 0.52, 0.6, -2.18, 0, 0, 0, false);
  }
  b.add(rod(0.2, 0.7, 14), CH, -0.82, 0.62, 0.4);                                    // fuel tank
  b.add(rod(0.21, 0.04, 14), DK, -0.82, 0.62, 0.06, 0, 0, 0, false);
  b.add(rod(0.21, 0.04, 14), DK, -0.82, 0.62, 0.74, 0, 0, 0, false);
  b.add(box(0.3, 0.3, 0.4), DK, 0.8, 0.6, 0.45);                                     // battery box
  b.add(rod(0.09, 0.5, 10), ST, 0.8, 0.6, -0.1);                                     // air tank
  b.add(box(1.8, 0.1, 0.08), DK, 0, 0.6, -2.16);                                     // rear light bar
  b.add(box(1.6, 0.1, 0.1), DK, 0, 0.42, -2.2);                                      // under-run bar
  const ex = stack(b, 0.75, 1.0, 0.9, 0.95, 0.06);
  const tail = { x: 0.72, y: 0.6, z: -2.2, w: 0.16, h: 0.1, rx: 0.52, rw: 0.08 };   // brake and reverse lights (kit.js tailMarkers)
  return { roofY, l0, l1, ex, tail };
}
export function truckWheels(root, independent = false) {
  steerWheel(root, 'wFL', 0.88, 0.44, 0.32, 1.35, 1, WH);
  steerWheel(root, 'wFR', -0.88, 0.44, 0.32, 1.35, -1, WH);
  axle(root, 'wR1', [0.88, -0.88], 0.44, 0.4, -0.75, WH, { dual: true, independent });
  axle(root, 'wR2', [0.88, -0.88], 0.44, 0.4, -1.5, WH, { dual: true, independent });
}

// row 87: how far beside an excavator's swing a truck's middle stands to be loaded: the house's swing radius, the
// truck's half width and a 0.5 m gap (a real loader keeps two feet or more off the tail swing), so the house turning
// to dig and to dump passes the truck's side. The bed then sits 3.8 to 4.2 m out, inside the arm's 4.5 m dump reach.
// The foreman's loading spot (foreman.js loadSpot) takes the same distance from here.
export const LOAD_GAP = 0.5;
export function loadLat(dig, truck) {
  const hr = dig && typeof dig.houseRadius === 'function' ? dig.houseRadius() : 2.1;
  const hw = truck && truck.spec && truck.spec.halfSize ? truck.spec.halfSize.x : 1.14;
  return Math.min(4.2, hr + hw + LOAD_GAP);
}

export class TruckBase extends Machine {
  // row 104: what its tool reaches and holds, for the router and job planner (machines/profile.js)
  workProfile() {
    // loaded beside an excavator: its middle loadLat(excavator, truck) out from the digger's (LOAD_GAP clear of the house)
    return { bed: this.spec.bed || null, loadGap: LOAD_GAP, capacity: this.capacity, ...this.workMore() };
  }
  workMore() { return {}; }
  rig() {
    this.wFL = this.part('wFL'); this.wFR = this.part('wFR');
    this.spins = [this.part('wFLSpin'), this.part('wFRSpin'), this.part('wR1'), this.part('wR2')];
    this._bed = new THREE.Vector3();
    this.tilt = 0;
    this.rigMore();
  }
  rigMore() {}
  animate(dt) {
    steerFront(this,dt);
    const a = this.travel / 0.44;
    for (const w of this.spins) w.rotation.x = a;
    this.animateMore(dt);
  }
  animateMore() {}
  // hauler API (dump truck and mixer)
  // (incoming: sand already on its way as grains thrown at the bed, grains.js)
  canReceive() { return this.capacity > 0 && this.state === 'ready' && !this.parked && this.tilt < 0.02 && inventory(this,GROUND).bulk + (this.incoming || 0) < this.capacity - 1; }
  bedWorld() {
    this.root.updateMatrixWorld(true);
    return this._bed.set(...this.spec.bed).applyMatrix4(this.root.matrixWorld);
  }
  receive(vol, moist = 0, mat = 0) {
    const a = Math.max(0, Math.min(vol, roomFor(this,GROUND,this.capacity,mat,moist)));
    if (a <= 0) return 0;
    this.loadMoist = (this.loadMoist * this.load + moist * a) / (this.load + a);
    loadKind(this, mat >= 0 && mat < GROUND.length ? mat | 0 : 0, a, moist);
    if (this.heap) this.heap.inboundWet = moist;
    this.load += a;
    this.idle = 0;
    return a;
  }
  // an empty, idle truck goes and waits beside a digger that is working
  readyTick(dt) {
    if (!this.spec.helps) return;
    this.helpT = (this.helpT || 0) - dt;
    if (this.helpT > 0) return;
    this.helpT = 1;
    for (const o of this.fleet) if (o.dockWith === this) { this.idle = 0; return; }
    if (this.fleet.foreman && this.fleet.foreman.holdTruck(this)) return;   // waiting in line for its turn (foreman.js)
    if (this.load >= this.fillAt()) {
      if (this.incoming > 0.01) return;   // the last grains of a pour still in the air: they land in the bed first
      if (this.haulNext && this.job) this.haulNext();
      else if (this.dumpZone && this.dumpZone.length) {
        const z = this.dumpZone[this.dumpNext++ % this.dumpZone.length];
        const p = new THREE.Vector3(z.x, this.ground(z.x, z.z), z.z); p.order = true; p.area = true; p.haul = true;
        if (z.cells) p.cells = z.cells;
        p.pullOut = !!this.atHelper;   // loaded beside a digger: drives out forward first (plan)
        this.atHelper = null; this.helpTries = 0;
        this.orders.push(p);
        if (this.job) this.job.tries = (this.job.tries || 0) + 1;   // a load on its way (counted off when it lands)
      }
      return;
    }
    // grains of a pour still in the air over its bed: it stays put until they land (it drove off to a new spot under a
    // falling bucketful, then the foreman sent it to tip once they had landed: cr_assist, row 106)
    if (this.incoming > 0.01) return;
    const dig = this.findDigger();
    if (!dig) { this.atHelper = null; return; }
    this.idle = 0;
    const spot = this.helperSpot(dig);
    if (!spot) return;
    const pos = this.root.position;
    // there (or as near as it could get after a few goes): the helper may start loading
    const tries = this.helpTries || 0;
    if (spot.staged || ((Math.hypot(spot.x - pos.x, spot.z - pos.z) < 1.5 || tries >= 3) && this.bedNear(dig))) { this.atHelper = dig; return; }
    // the spot beside the friend could not be reached: have the friend dig close to where the truck is instead
    if (tries >= 5 && this.job && this.job.mate === dig) { this.job.anchor = { x: pos.x, z: pos.z, near: true }; this.helpTries = 0; }
    this.atHelper = null;
    if (this.job && this.job.mate === dig) this.helpTries = (this.helpTries || 0) + 1;
    this.state = 'driving';
    this.steps = [];
    // (the lead-in point only from further off: a truck waiting in the foreman's line a few metres away drives straight in)
    const pos0 = this.root.position;
    // row 86 (crew, foreman.js): the foreman may give the truck a staging point (job.stage: x, z and a heading h) a few
    // metres off the loading spot. It drives there by an ordinary route, then makes one planned move into the spot,
    // so it pulls in beside the digger cleanly instead of weaving in on the route's last bends
    const stg = this.job && this.job.mate === dig && this.job.stage;
    if (stg && Number.isFinite(stg.x) && Number.isFinite(stg.z)) {
      if (Math.hypot(stg.x - pos0.x, stg.z - pos0.z) > 1.0 && Math.hypot(spot.x - pos0.x, spot.z - pos0.z) > 1.5) {
        const [sx, sz] = this.clampXZ(stg.x, stg.z, 0.5);
        this.steps.push(Number.isFinite(stg.h) ? { k: 'drive', x: sx, z: sz, face: stg.h, tol: 0.6 } : { k: 'drive', x: sx, z: sz, tol: 0.6 });
      }
    } else if (spot.pre && !(this.job && this.job.side && Math.hypot(spot.x - pos0.x, spot.z - pos0.z) < 7)) this.steps.push({ k: 'drive', x: spot.pre[0], z: spot.pre[1], tol: 0.6 });
    // beside a digger the truck backs in, bed first under the arm, so it drives out forward when full (row 49: on site the
    // truck swings past and reverses in; the route plans the swing, nav.js); a bucket machine's truck just drives up
    if(spot.checked && !this.steps.length){
      const drive=this.approachRear({x:spot.bx,z:spot.bz},-this.spec.bed[2])[0];
      drive.rear.face=spot.heading;drive.rear.through=true;
      drive.asidePath=spot.checked;drive.legsDone=true;
      this.steps.push(drive);
    }else if(Number.isFinite(spot.face)){
      this.steps.push(...this.goPlan(spot));
    }else if (spot.bed) this.steps.push(...this.approachRear(spot, spot.bed));
    else this.steps.push({ k: 'drive', x: spot.x, z: spot.z, tol: 0.4 });
  }
  // backed in beside a digger and loaded: drive out forward a little before heading off (row 49, as on site), when the
  // way ahead is clear; else the route to the tip plans its own way out
  pullOut(d) {
    return { k: 'call', fn() {
      const [fx, fz] = this.fwd(), p = this.root.position;
      for (const t of [0.8, 1.6, d]) if (this.collides(p.x + fx * t, p.z + fz * t, this.heading)) return;
      const [x, z] = this.clampXZ(p.x + fx * d, p.z + fz * d, 0.5);
      if (Math.hypot(x - p.x - fx * d, z - p.z - fz * d) > 0.2) return;   // the sandbox's edge ahead
      this.steps.unshift({ k: 'drive', x, z, tol: 0.3, noRoute: true });
    } };
  }
  findDigger() {
    // the friend on its team first, whatever it is doing right now
    const mate = this.job && this.job.mate;
    if (mate && mate.root && !mate.parked && mate.state !== 'asleep' && mate.state !== 'sleeping') return mate;
    let best = null, bd = 28;
    const p = this.root.position;
    for (const o of this.fleet) {
      if (o === this || !o.root) continue;
      const isExc = typeof o.dig === 'function' && typeof o.digArea === 'function';
      const ok = (isExc && o.feedsTrucks && (o.state === 'digging' || (o.state === 'driving' && o.target)))
        || (o.kind === 'loader' && (o.state === 'working' || o.state === 'driving') && o.target && !o.target.go && (!o.dockWith || o.dockWith===this) && (!o.helping || o.helping===this));
      if (!ok) continue;
      const d = Math.hypot(o.root.position.x - p.x, o.root.position.z - p.z);
      if (d < bd) { bd = d; best = o; }
    }
    return best;
  }
  helperSpot(dig) {
    const p = this.root.position, e = dig.root.position;
    const team = this.job && this.job.mate === dig;
    // bringing loads: wait on the side of the dig toward where the loads go, so the way there is clear
    const Z = team && this.job.kind === 'bring' && this.dumpZone && this.dumpZone.length ? this.dumpZone[this.dumpNext % this.dumpZone.length] : null;
    if (dig.kind === 'loader' || dig.kind === 'skidsteer') {
      const T = (team && this.job.src) || dig.target || e;
      const B=this.bedWorld();
      if(stagedBed(T,B,bedHeading(this),dig.kind==='skidsteer',Z))return {x:p.x,z:p.z,staged:true};
      if(this.kind==='dumptruck' && T!==e && !T.go && this.spec.bed){
        const reach=Math.max(.3,-this.spec.bed[2]),R=this.spec.turnR;
        const previous=this._loadingBay;
        const same=previous && previous.dig===dig && Math.hypot(previous.x-T.x,previous.z-T.z)<1;
        if(same && Math.hypot(previous.goal.bx-B.x,previous.goal.bz-B.z)<.5)
          return {x:p.x,z:p.z,staged:true};
        const heading=same?previous.h:dig.heading;
        const cab={x:p.x,z:p.z,h:this.heading,bend:this.heading-bedHeading(this)};
        if(this.trailer && this.spec.tub && !same && !this.job?.stage){
          const options=forwardBays(cab,T,heading,this.spec,dig.kind==='skidsteer',Z);
          for(const bay of options.slice(0,4)){
            const path=bay.path.map(([d,k])=>({d,k}));
            const checked=planRoute(this,{x:bay.x,z:bay.z,tol:.1},{lim:(this.sand.bound??this.sand.size/2)-2,path});
            if(!checked)continue;
            this._loadingBay={x:T.x,z:T.z,h:heading,goal:bay,dig,tries:1};
            return {...bay,checked};
          }
        }
        const choices=receiverBays(T,heading,cab,reach,R,dig.kind==='skidsteer',Z);
        for(const bay of choices){
          if(same && previous.tries>=1 && Math.hypot(previous.goal.x-bay.x,previous.goal.z-bay.z)<.1)continue;
          if(same && previous.tries>=3)break;
          const [x,z]=this.clampXZ(bay.x,bay.z,2.5);
          if(Math.hypot(x-bay.x,z-bay.z)>.01 || !this.sand.inside(bay.bx,bay.bz,reach+1))continue;
          if(this.crowd(x,z,dig)>.05 || this.crowd(bay.bx,bay.bz,dig)>.05)continue;
          this._loadingBay={x:T.x,z:T.z,h:heading,goal:bay,dig,tries:same?previous.tries+1:1};
          return bay;
        }
      }
      // well clear of where it scoops and backs out (a bucket machine wedged against the truck cannot turn free)
      const far = team ? (dig.kind === 'skidsteer' ? 5.8 : 6.6) : (dig.kind === 'skidsteer' ? 4.4 : 5.5);
      let vx = p.x - T.x, vz = p.z - T.z;
      const d = Math.hypot(vx, vz);
      let ux = vx, uz = vz, ul = d;
      if (Z) { ux = Z.x - T.x; uz = Z.z - T.z; ul = Math.hypot(ux, uz); }
      // already a short drive from the dig (on the right side): stay put (a truck that keeps shuffling only gets in the way)
      if (d > far - 1.5 && d < far + 2.5 && (!Z || vx * ux + vz * uz > 0.3 * d * ul)) return { x: p.x, z: p.z };
      if (ul > 0.1) { vx = ux / ul; vz = uz / ul; } else { vx = 1; vz = 0; }
      const [x, z] = this.clampXZ(T.x + vx * far, T.z + vz * far, 0.5);
      return { x, z };
    }
    // beside the excavator (or the backhoe's swing), broadside, bed in reach of its dump swing
    let dx, dz;
    const back = dig.kind === 'backhoe';
    const tgt = dig.target || (team && this.job.src);
    if (tgt) { dx = tgt.x - e.x; dz = tgt.z - e.z; } else { dx = Math.sin(dig.heading || 0) * (back ? -1 : 1); dz = Math.cos(dig.heading || 0) * (back ? -1 : 1); }
    const dl = Math.hypot(dx, dz) || 1; dx /= dl; dz /= dl;
    // still on its way: meet it where it will stand to dig, not where it is now
    const st = back ? 4.2 : 3.2;
    const e2 = tgt && dl > st + 2 ? { x: tgt.x - dx * st, z: tgt.z - dz * st } : e;
    const E = back ? { x: e2.x + dx * 1.62, z: e2.z + dz * 1.62 } : e2;   // the backhoe swings round a pivot behind its cab
    let sx = dz, sz = -dx;
    const R = Z || p;
    if ((R.x - E.x) * sx + (R.z - E.z) * sz < 0) { sx = -sx; sz = -sz; }
    // the foreman's loading side (double-side loading: one truck each side of the digger, foreman.js)
    const sd = team && this.job.side;
    if (sd && sx * sd.x + sz * sd.z < 0) { sx = -sx; sz = -sz; }
    // bodies now touch instead of passing through: close enough that the bed stays in the arm's dump reach (under 4 m
    // from the excavator's swing) even when the truck comes in nose first the other way, but clear of its tracks
    // the truck's middle goes level with the swing: it may drive in or back in, and either way the bed (a metre behind
    // the middle) stays in reach
    const lat = back ? 3.0 : loadLat(dig, this);
    const [x, z] = this.clampXZ(E.x + sx * lat, E.z + sz * lat, 0.5);
    // beside an excavator (x, z) is where the bed goes: the truck backs it in there (bed: how far the bed sits behind the
    // truck's middle). A backhoe walks on along its trench between loads: its truck keeps the drive-up spot (it comes in
    // backing already, and a bed backed in beside the trench ahead is in the backhoe's way)
    if (back) return { x, z, pre: this.clampXZ(x - dx * 3.5, z - dz * 3.5, 0.5) };
    return { x, z, bed: Math.max(0.3, -this.spec.bed[2]), pre: this.clampXZ(x - dx * 3.5, z - dz * 3.5, 0.5) };
  }
  planArea(poly) {
    const spots = gridInside(poly, 2.2, 6);
    if (this.capacity > 0) { this.dumpZone = spots; this.dumpNext = 0; }
    return spots;
  }
  cancelOrders() { super.cancelOrders(); this.dumpZone = null; }
  // how full the bed gets before it drives off: about two goes of the friend filling it (a toddler should not wait long)
  fillAt() {
    const m = this.job && this.job.mate;
    const factor=this.load>0?this.load/inventory(this,GROUND).bulk:1;
    return factor*(m && this.job.kind === 'bring' ? clamp((YIELD[m.kind] || 40) * 2, 56, this.capacity * 0.7) : this.capacity * 0.9);
  }
  // a helper waits for this before each scoop: parked beside it and ready to take sand
  readyForLoad(h) { return this.atHelper === h && this.canReceive() && this.bedNear(h); }
  // close enough for this friend to fill: in an arm's swing of a digger; a short drive for a bucket machine
  bedNear(h) {
    const b = this.bedWorld(), e = h.root.position;
    if (h.kind === 'backhoe') {
      // its arm swings from a pivot behind the cab and tips no further than this (else the sand goes on the ground)
      const px = e.x - Math.sin(h.heading) * 1.62, pz = e.z - Math.cos(h.heading) * 1.62;
      // (3.4: the bucket tips 3 m out at most; a bed further off, after the backhoe stepped on along its trench, got its
      // load dropped short, back into the trench, so the truck pulls up again)
      return Math.hypot(b.x - px, b.z - pz) < 3.4;
    }
    // an excavator tips into a bed under 4.5 m from its swing (any further and the sand lands beside the truck)
    return Math.hypot(b.x - e.x, b.z - e.z) < (BUCKETERS.includes(h.kind) ? 12 : 4.3);
  }
}

