import {stream} from '../framework/streams.js';
const simDice=stream('machines/loaderbase');
import { transferLoad, emptyAt, inventory, roomFor } from '../framework/cargo.js';
import { GROUND } from '../materials.js';
import { beginBite, collectBite } from '../materials.js';
import * as THREE from 'three';
import * as D from '../detail.js';
import * as FD from '../fleetdetail.js';
import {shuttlePaths,bedHeading} from '../framework/shuttle.js';
import {planRoute} from '../nav.js';
import { standOff } from '../contact.js';
import { ST, Y, YD, box, clamp, cyl, ease, lerp, loadKind, loadLook, mats, pin, pointInPolygon, profile, wrapAngle } from './kit.js';
import { LIM, Machine, _w } from './machine.js';
import { partLocal, GRAIN_VOL } from '../grains.js';
import { LoadHeap, shellFloor, stepBucket, dice } from '../loadheap.js';
import { anyNear, boxPoints, liftFor } from '../hull.js';
import { groundLift } from '../tooldepth.js';
import { newBedSpot, bedSpot } from '../bite.js';
import { truckComing } from '../team.js';
import { dropFor, autoUnload, sandSpots, setUnloadSpot, unloadSpotOf } from '../teamup.js';

// a scoop fills the bucket over about this long of its run (the bucket takes the ground bit by bit as it goes in, not
// all at once), this share of each bite is thrown up into the bucket as grains, and what the bucket cannot take yet is
// pushed along in front of it (sim.js bladePush), a heap that grows against the bucket, spills off its sides and over
// its top when it stands too high, and is left where the run ends
const FILL_T = 1.0, TOSS = 0.35;

// ======================================================================================================================
//                                     Loaders: wheel loader and skid steer share the scoop brain
// ======================================================================================================================
export function loaderBucket(b, w, s = 1, teeth = 7) {
  const outer = [[-0.12, 0.42], [-0.16, 0.1], [-0.1, -0.22], [0.08, -0.38], [0.4, -0.42], [0.72, -0.42]].map(([z, y]) => [z * s, y * s]);
  const inner = outer.map(([z, y]) => [0.26 * s + (z - 0.26 * s) * 0.86, (y) * 0.86 + 0.01 * s]).reverse();
  b.add(profile([...outer, ...inner], w, 0.012), Y);
  for (const sx of [-1, 1]) b.add(profile([...outer, [0.3 * s, 0.35 * s]], 0.04, 0.008), YD, sx * (w / 2), 0, 0);
  b.add(box(w, 0.04 * s, 0.14 * s), ST, 0, -0.41 * s, 0.66 * s);                  // cutting edge
  for (let k = 0; k < teeth; k++) b.add(cyl(0.035 * s, 0.14 * s, 6, 0.01).rotateX(Math.PI / 2), ST, -w / 2 + w * (k + 0.5) / teeth, -0.41 * s, 0.78 * s, 0, 0, 0, false);
  b.add(box(w, 0.05 * s, 0.18 * s), Y, 0, 0.43 * s, -0.08 * s);                    // spill guard
  for (const x of [-w * 0.3, w * 0.3]) b.add(box(0.05, 0.55 * s, 0.08 * s), YD, x, 0.1 * s, -0.16 * s, 0, 0, 0, false);
  for (const x of [-0.5 * s, 0.5 * s]) b.add(pin(0.06 * s, 0.26 * s), ST, x, 0, 0);
  b.add(pin(0.05 * s, 0.24 * s), ST, 0, 0.36 * s, -0.12 * s);
  FD.loaderBucket(b, w, s, teeth);
}
export function loadBlob(parent, s, w) {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10), mats().sand);
  mesh.name = 'loadMesh'; mesh.castShadow = true; mesh.visible = false;
  mesh.position.set(0, -0.1 * s, 0.3 * s);
  mesh.userData.w = w;
  parent.add(mesh);
}

export class LoaderBase extends Machine {
  constructor(o, spec) {
    super(o, spec);
    this.armA = spec.L.C[0]; this.tilt = spec.L.C[1];
    this.dockWith = null;
    this.applyArms();
  }
  // row 104: what its tool reaches and holds, for the router and job planner (machines/profile.js)
  workProfile() {
    const L = this.spec.L;
    return { bucketWidth: L.width, cutDepth: L.depth, digRun: L.run, dumpReach: L.dumpReach, backOff: L.back, intoTrucks: !!L.truck,
      capacity: this.capacity, fillT: FILL_T, stand: L.dumpReach };
  }
  rig() {
    this.arms = this.part('arms');
    this.bucket = this.part('bucket');
    // the load in the bucket (row 78): a heap of what went in (loadheap.js), on the bucket's floor, banked against its
    // back, sliding the way the bucket hangs; it stands in for the model's old blob (same name)
    const old = this.part('loadMesh'), L = this.spec.L, b = L.blob;
    const zb = -0.1 * b;
    const lo = [[-0.16, 0.1], [-0.1, -0.22], [0.08, -0.38], [0.4, -0.42], [0.72, -0.42]].map(([z, y]) => [0.26 * b + (z * b - 0.26 * b) * 0.86, y * b * 0.86 + 0.01 * b]);
    const fy = shellFloor(lo);
    this.heap = new LoadHeap({ w: L.width - 0.1, l: 0.74 * b, nx: 12, nz: 9, cap: this.capacity, fullH: 0.3 * b, wallX: 0.3 * b, wallZ0: 0.38 * b, wallZ1: -0.28 * b, lip: 'z1', floor: (x, z) => fy(z + zb) });
    this.loadMesh = this.heap.mesh; this.loadMesh.name = 'loadMesh';
    this.loadMesh.position.set(0, 0, zb);
    old.parent.add(this.loadMesh); old.removeFromParent();
    this.loadAim = new THREE.Vector3().copy(old.position);   // (where the bite's grains are aimed, bucket frame)
    this.rigMore();
  }
  update(dt, time) {
    const r = super.update(dt, time);
    stepBucket(this, this.heap, dt);   // (row 78: the heap in the bucket, once a frame)
    return r;
  }
  rigMore() {}
  // lip position relative to the machine for an arm angle and a bucket tilt: [z, y]
  lipLocal(a, t) {
    const L = this.spec.L;
    const q=this.pivotAt?.(a);
    const pz = (q?.z??L.pivot[1]) + L.armL * Math.cos(a), py = (q?.y??L.pivot[0]) + L.armL * Math.sin(a);
    const [lz, ly] = L.lip;
    return [pz + lz * Math.cos(t) - ly * Math.sin(t), py + ly * Math.cos(t) + lz * Math.sin(t)];
  }
  poseStep(P, dur, curlOut = false) {
    return { k: 'anim', dur, fn(k, dt, s) {
      if (s.from === undefined) s.from = [this.armA, this.tilt];
      // The cutting edge starts embedded in its own bite. Keep the
      // withdrawal continuous until the lip has rolled out of the cut.
      if(curlOut && k<.8)this._scoopF=2;
      const e = ease(k);
      this.armA = lerp(s.from[0], P[0], e); this.tilt = lerp(s.from[1], P[1], e);
      this.work = 0.6;
      return 0.55;
    } };
  }
  startOrder(o){
    this.transferHold=null;
    super.startOrder(o);
  }
  plan(o) {
    const L = this.spec.L;
    const lipG = this.lipLocal(L.G[0], L.G[1])[0];
    // the bucket's lip starts just short of the tapped spot and pushes on a little past it, so the bite is centred on
    // the tap (a bucket that fills up early, against a dune, used to take its whole load well short of the spot)
    // (row 78: each run in is a little longer or shorter, so no two bites are the same)
    const pre = Math.min(0.4, L.run * 0.5), runLen = Math.min(L.run, pre + 0.5 + 0.4 * dice(this));
    const steps = [this.poseStep(L.C, 0.4)];
    steps.push(...this.approachFront(o, lipG + pre));
    if (o.help) steps.push(this.holdStep(o));   // helping: wait for the truck (or drum) before scooping
    steps.push(this.poseStep(L.G, 0.6));
    let tries = 0;
    const aim = { k: 'call', fn() {
      // where the lip really is now: a wheeled machine can roll up at a slight angle or a little long or short
      const p = this.root.position, [fx, fz] = this.fwd();
      const lip = this.local(0, lipG);
      let vx = o.x - lip.x, vz = o.z - lip.z;
      const vl = Math.hypot(vx, vz);
      const fwdD = vx * fx + vz * fz, side = Math.abs(vx * fz - vz * fx);
      if ((side > 0.35 || fwdD < -0.1 || fwdD > pre + 0.6) && tries < 2) {
        // not lined up on the spot: come round again rather than scoop somewhere else
        tries++;
        this.steps.unshift(this.poseStep(L.C, 0.3), ...this.approachFront(o, lipG + pre), this.poseStep(L.G, 0.5), aim);
        return;
      }
      const ux = vl < 0.05 ? fx : vx / vl, uz = vl < 0.05 ? fz : vz / vl;
      const go = runLen - pre;
      const [x, z] = this.clampXZ(p.x + vx + ux * go, p.z + vz + uz * go);
      this.steps.unshift({ k: 'drive', x, z, work: true, tool: this.scoopTool, speed: L.digSpeed, tol: 0.08, spot: o });
    } };
    steps.push(aim);
    steps.push(this.poseStep(L.C, .92, true));
    // With a waiting receiver the planned reverse already includes a
    // straight pull clear. Do not insert a second stop halfway through.
    if(this.spec.steer==='wheel')steps.push({k:'call',fn(){
      if(this.load<.5 || o.fill || !(this.helping?.canReceive?.() || this.findHauler(12,4)))
        this.steps.unshift(this.straight(-L.back));
    }});
    steps.push({ k: 'call', fn() { this.planDump(o); } });
    return steps;
  }
  planArea(poly) { return this.planSpotsWithDump(poly, this.spec.L.width * 0.8, 12); }
  // a Dig set deeper (input.js, the mouse wheel): the spot is scooped again until its floor is down at the level
  orderDone(T) { if (T && T.base !== undefined) this.spotAgain(T, T.base - this.spec.L.depth); }

  scoopTool(dt, v, s) {
    this._scoopF = 3;   // (row 67: scooping, the bucket's lip is meant to be in the heap: applyArms leaves it there)
    const L = this.spec.L;
    if (v <= 1e-4) return 0.7;
    // Penetrate before curling. Move the sampling edge with the real lip
    // and lift it progressively under load, preserving painted grades.
    const fraction=inventory(this,GROUND).bulk/Math.max(1,this.capacity*(s.fill||1));
    const rack=ease((fraction-.10)/.65);
    if(s.base!==undefined && this.target?.base===undefined){
      this.armA=Math.max(this.armA,L.G[0]+.014*rack);
      this.tilt=Math.min(this.tilt+dt*.56,Math.max(this.tilt,L.G[1]+.12*rack));
    }
    const [lz,ly]=this.lipLocal(this.armA,this.tilt);
    if (s.spot && !s.reached) {
      // roll the open bucket up to the tapped spot before biting, so the load comes from there and not from short of it
      const c = this.local(0, lz);
      const dd = Math.hypot(c.x - s.spot.x, c.z - s.spot.z);
      const passing = s.best !== undefined && s.best < 0.8 && dd > s.best + 0.03;
      s.best = Math.min(s.best ?? 9, dd);
      if (dd > 0.3 && !passing) { this.work = 0.5; return 0.7; }
      s.reached = true;
    }
    if (s.base === undefined) {
      const c = this.local(0, lz); s.base = this.ground(c.x, c.z);s.entryLip=ly;
      // a painted stroke: dig a level floor, L.depth under the ground height where the stroke began (high spots give
      // more, a spot already that low gives nothing), never more than a few bites deep in one scoop
      const T = this.target, paint = T && T.base !== undefined && !T.fill;
      // row 78: a free bite is never the same twice: deeper or shallower, leaning to one side, filled more or less
      // (a painted floor stays level: only how full the bucket is changes there)
      s.fill = 0.6 + 0.4 * dice(this);
      s.lean = paint ? 0 : (dice(this) - 0.5) * 0.14;
      s.cut = Math.max(0.02, paint ? Math.max(T.base - L.depth, s.base - L.depth * 2.5) : s.base - L.depth * (0.65 + 0.7 * dice(this)));
    }
    const raise=Math.max(0,ly-(s.entryLip??ly));
    const cutY = s.cut + Math.min(raise,L.depth*.36);
    const parts=beginBite(this); let got = 0, mw = 0, gk = 0, km = 0;
    const mo = this.mo;
    const room = Math.max(0, Math.min(this.capacity * s.fill - inventory(this,GROUND).bulk - (this.incoming || 0), this.capacity * dt / FILL_T));
    for (let i = 0; i < 3; i++) {
      const c = this.local((i - 1) * L.width / 3, lz - 0.12);
      if (!this.sand.inside(c.x, c.z, 0.3)) continue;
      const g = this.sand.cutBelow(c.x, c.z, L.width / 4.5, Math.max(0.02, cutY + s.lean * (i - 1)), room - got, mo, {parts});
      got += g; mw += g * mo.v;
      if (g > gk) { gk = g; km = mo.mat; }
    }
    if (got > 0) {
      // part of the bite rolls up over the lip into the bucket as grains (caught there: takeGrain), the rest is in
      const m = mw / got, c = this.local((simDice() - 0.5) * L.width * 0.8, lz + 0.05), cx = c.x, cz = c.z;
      this.bucket.updateWorldMatrix(true, false);
      const C = this.bucket.localToWorld((this._lc || (this._lc = new THREE.Vector3())).copy(this.loadAim));
      collectBite(this,parts,m,(amount,kind,moisture)=>this.particles.grains.toss(amount * (this.particles.grains.share ? this.particles.grains.share(this, TOSS) : TOSS), cx, this.ground(cx, cz) + 0.04, cz, C.x + (cx - C.x) * 0.5, C.y + 0.1, C.z + (cz - C.z) * 0.5, moisture, kind, this, 0.3, 0.2));
      if (simDice() < 0.3) { _w.set(cx, this.ground(cx, cz) + 0.05, cz); this.particles.spray(_w, 2, km); }
    }
    // the rest of what stands in the bucket's way is pushed on in front of it
    const lip = this.local(0, lz), lx = lip.x, lzw = lip.z, h = this.heading, B = this.bo || (this.bo = {});
    const pushed = this.sand.bladePush(s.blade || (s.blade = {}), lx, lzw, Math.sin(h), Math.cos(h), L.width / 2 - 0.05, cutY, 0.75 * L.blob, B);
    const k = clamp(B.face / (0.75 * L.blob), 0, 1);
    // Start easing off with resistance, even on a shallow bite. A firm
    // face can halt penetration well before reaching nominal capacity.
    const stop=Math.max(fraction,Math.min(1,k*.68));
    this.slow=(1-.35*k)*(1-.66*ease((stop-.03)/.44));
    if (pushed > 0) {
      const G = this.particles.grains, rx = Math.cos(h), rz = -Math.sin(h);
      if (B.side > 0 && simDice() < 0.1 + Math.min(0.5, B.side * 0.08)) {
        const sd = simDice() < 0.5 ? 1 : -1, ex = lx + rx * sd * (L.width / 2 + 0.1), ez = lzw + rz * sd * (L.width / 2 + 0.1);
        G.roll(ex, ez, rx * sd * 0.8, rz * sd * 0.8, B.moist, B.mat);
      }
      if (B.face > 0.08 && simDice() < dt * (2 + 10 * B.face)) {
        const l = (simDice() - 0.5) * (L.width - 0.3);
        G.chips(lx + rx * l + Math.sin(h) * 0.2, cutY + B.face + 0.05, lzw + rz * l + Math.cos(h) * 0.2, 2, B.moist, 1.0, B.mat);
      }
    }
    this.work = clamp(0.4 + (got + pushed) / (dt * 60) + 0.4 * k, 0.4, 1);
    if (inventory(this,GROUND).bulk + (this.incoming || 0) >= this.capacity * s.fill - 0.5) s.done = true;
    // row 67: driven on into a heap's face taller than it can cut or push, the bucket is buried (the heap stands well
    // over it): it goes no further, it curls and backs out with what it has, as a real loader does
    else if (this.sand) {
      this.bucket.updateMatrixWorld(true);
      const pts = this._gPts || (this._gPts = boxPoints(this.bucket, new Set(), 1));
      // (the lip is meant to be in the heap while it fills: only once half full, or with the heap well over the bucket)
      if (groundLift(this.sand, this.bucket, pts, this.load >= this.capacity * 0.8 ? 0.3 : 0.9) > 0) {
        // buried at its first bite with next to nothing in it (a face left standing tall by the last scoop): it racks
        // the bucket up through the face for up to a second and fills from it, as a real loader does, rather than haul
        // a near empty bucket to the truck; buried again with that done, or once it holds a quarter, it backs out
        if (this.load < this.capacity * s.fill * 0.25 && (s.rack || 0) < L.depth * 1.5) { const d = L.depth * 1.5 * dt; s.rack = (s.rack || 0) + d; s.cut += d; }
        else s.done = true;
      }
    }
    return 1;
  }

  // grains thrown up into the bucket while it scoops (grains.js toss): caught round the load, which takes them
  // the unload spot of this machine's task (teamup.js): set one (x null: take the child's away), or where it is now
  setUnloadSpot(x, z, opt) { return setUnloadSpot(this, x, z, opt); }
  get unloadSpot() { return unloadSpotOf(this); }
  catchGrain(x, y, z, frame) {
    const L = this.spec.L, b = L.blob, v = partLocal(this, this.bucket, x, y, z, frame);
    if (!(Math.abs(v.x) < L.width / 2 && Math.hypot(v.y + 0.1 * b, v.z - 0.3 * b) < 0.45 * b)) return false;
    this.heap.hit(v.x, v.z + 0.1 * b);   // (its sand lies where it came in)
    return true;
  }
  takeGrain(vol, moist, mat) {
    const a = Math.max(0, Math.min(vol, roomFor(this,GROUND,this.capacity,mat,moist)));
    if (a <= 0) return 0;
    this.loadMoist = (this.loadMoist * this.load + moist * a) / (this.load + a);
    loadKind(this, mat >= 0 ? mat : this.loadMat, a, moist);
    this.load += a;
    return a;
  }

  sideDump(o) {
    const p = this.root.position;
    let ux = o.x - p.x, uz = o.z - p.z;
    const d = Math.hypot(ux, uz) || 1; ux /= d; uz /= d;
    let best = null, bs = Infinity;
    for (const off of [3.2, 4.4]) for (const sd of [1, -1]) {
      const x = o.x - uz * sd * off - ux * 1.0, z = o.z + ux * sd * off - uz * 1.0;
      let sc = Math.abs(x) < LIM - 1 && Math.abs(z) < LIM - 1 ? this.ground(x, z) + off * 0.05 : 99;
      if (this.keepClear && pointInPolygon(x, z, this.keepClear)) sc += 50;
      for (const q of this.orders) if (Math.hypot(q.x - x, q.z - z) < 1.6) sc += 20;
      if (sc < bs) { bs = sc; best = { x, z }; }
    }
    return best;
  }

  // where a bucketful goes when there is no truck: the task's unload spot (teamup.js) for a painted dig, the child's
  // flag or else the one the team picks (and keeps); its three tip spots in turn, so the loads spread into one long
  // heap. A tapped scoop goes there only to a planted flag (else just aside, sideDump); a Fill tips at its own spot.
  unloadAt(o) {
    if (o.fill) return null;
    const F = o.area ? dropFor(this) || autoUnload(this) : this.dropAt;
    if (!F) return null;
    const S = sandSpots(F, this.sand);
    return S[(this.dropN = (this.dropN || 0) + 1) % S.length];
  }
  planDump(o, again = false, receiver = null) {
    const L = this.spec.L;
    // nothing in the bucket (the spot was already dug out): just back out of the pile
    const out = !again && this.spec.steer !== 'wheel';
    if (this.load <= 1e-7 || (!receiver && this.load < GRAIN_VOL)) { if (out) this.steps.unshift(this.straight(-L.back)); return; }
    // the machine it is helping first; any hauler close by for a loader (or a skid steer with a truck on its team)
    const mate = this.helping && this.helping.canReceive && this.helping.canReceive() ? this.helping : null;
    // (a Fill order from the job ring, o.fill, always tips at its o.dumpAt, never into a truck)
    const truck = receiver || mate || (!o.fill && (L.truck || this.haulMate) ? this.findHauler(12, 4) : null);
    const steps = [];
    if (!truck && !o.fill && !again && truckComing(this)) {
      // a truck of its team is on its way: back out and wait with the full bucket rather than tip it on the ground,
      // then go to it
      this.steps.unshift({ k: 'anim', dur: 120, fn(k, dt, s) {
        this.idle = 0;
        const t = (this.helping && this.helping.canReceive && this.helping.canReceive()) || ((L.truck || this.haulMate) && this.findHauler(12, 4));
        if (t || this.parkWanted || !truckComing(this)) s.t = s.dur;
        return 0.3;
      } }, { k: 'call', fn() { this.planDump(o, true); } });
      if (out) this.steps.unshift(this.straight(-L.back));
      return;
    }
    if (truck) {
      this.transferHold=null;
      // (row 78: each bucketful tipped at its own place along the bed, fore or aft of the middle)
      if (!again) newBedSpot(this, 0.6);
      const B = bedSpot(this, truck, this._bs || (this._bs = { x: 0, y: 0, z: 0 }), false);
      const bodyH=bedHeading(truck);
      let nx = Math.cos(bodyH), nz = -Math.sin(bodyH);
      // which side of the truck: judged from where it will be once out of the pile (a skid steer plans before it backs)
      const p = this.root.position, back = out ? L.back : 0;
      const px = p.x - Math.sin(this.heading) * back, pz = p.z - Math.cos(this.heading) * back;
      if ((px - B.x) * nx + (pz - B.z) * nz < 0) { nx = -nx; nz = -nz; }
      // stand right up against the truck's side with the bucket raised over it: its body touches, never overlaps
      // (contact.js), and the raised bucket reaches over the side into the bed
      const reach = Math.max(L.dumpReach, standOff(this,truck,B.x,B.z,nx,nz,1.2,8,.03));
      const [ax, az] = this.clampXZ(B.x + nx * (reach + 2.4), B.z + nz * (reach + 2.4));
      const cx = B.x + nx * reach, cz = B.z + nz * reach;
      steps.push({ k: 'call', fn() { this.dockWith = truck; } });
      // Select the receiver's normal before leaving the cut. Evaluate
      // complete reverse/forward shuttles, including the bucket sweep.
      const hd = Math.atan2(-nx, -nz);
      const goal={x:ax,z:az,face:hd,parking:true,tol:.09};
      const turn=this.spec.turnR||1.45;
      const choices=shuttlePaths({x:p.x,z:p.z,h:this.heading},goal,turn,again ? .55 : L.back);
      let path=null;
      for(const option of choices.slice(0,8)){
        path=planRoute(this,goal,{lim:(this.sand.bound??this.sand.size/2)-2,path:option});
        if(path)break;
      }
      const stage=()=>({k:'drive',...goal,parking:this.spec.steer==='wheel'});
      if(path)steps.push({...stage(),shuttle:true,legsDone:true,asidePath:path});
      else {
        if(out)steps.push(this.backArc(B,L.back,L.back*2.2,0,{x:ax,z:az,h:hd}));
        steps.push(stage());
      }
      const sameBed=()=>{
        const v=truck.bedWorld();
        return truck.canReceive() && Math.hypot(v.x-B.x,v.z-B.z)<.55 &&
          Math.abs(wrapAngle(bedHeading(truck)-bodyH))<.08;
      };
      const hold=()=>{
        // Keep the loose material aboard until the receiver is safely
        // back in reach or the player gives a new job.
        this.transferHold={truck,spot:{x:o.x,z:o.z},left:1,ready:!truck.canReceive()};
        this.fleet?.tell?.('Load held · Bring a stationary truck with room back alongside.',this);
      };
      let tries=0;
      const nose={k:'call',fn(){
        const p=this.root.position;
        const [lx,lz]=this.toLocal(B.x,B.z);
        const lined=Math.hypot(p.x-ax,p.z-az)<.36 && Math.abs(wrapAngle(hd-this.heading))<.085 &&
          Math.abs(lx)<.32 && lz>reach;
        if(lined && sameBed()){
          // Raise while clear. Drive the last straight with no further
          // turnout or correction, and check the real receiver again.
          this.steps.unshift(this.poseStep(L.H,1.1),
            {k:'drive',x:cx,z:cz,tol:.045,speed:.79,touch:true,straight:true,noRoute:true},
            {k:'call',fn(){
              const [off,depth]=this.toLocal(B.x,B.z);
              if(sameBed() && Math.abs(off)<.42 && Math.abs(depth-reach)<.16 &&
                Math.abs(wrapAngle(hd-this.heading))<.1)this.steps.unshift(this.dumpStep(truck,sameBed,hold));
              else hold();
            }});
        }else if(tries++<1 && sameBed())this.steps.unshift(stage(),nose);
        else hold();
      }};
      steps.push(nose);
      // back away with the bucket still up (lowered against the truck it would sweep into the side), then lower it; a
      // skid steer backs straight off the truck's side and then on a curve that turns its nose back to the pile
      steps.push(this.spec.steer === 'wheel' ? this.straight(-2.6) : this.backArc(o, 2.6, 4.4, 1.2));
      steps.push(this.poseStep(L.C, 0.8));
      steps.push({ k: 'call', fn() {
        this.dockWith = null;
        // a skid steer has no route planner: if the truck stands between it and the pile (its nose toward the pile),
        // go round the truck's end rather than drive into it (row 49)
        if (this.spec.steer !== 'wheel') this.steps.unshift(...this.roundTruck(truck, o.x, o.z));
      } });
    } else {
      const D = this.unloadAt(o) || o.dumpAt || this.sideDump(o) || { x: o.x + 3, z: o.z };
      const reach = this.lipLocal(L.M[0], L.dumpTilt)[0];
      if (out) steps.push(this.backArc(D, L.back, L.back * 2.2));
      steps.push(...this.approachFront(D, reach));
      steps.push(this.poseStep(L.M, 0.8));
      steps.push(this.dumpStep(null));
      steps.push(this.poseStep(L.C, 0.7));
      steps.push(this.straight(-1.2));
    }
    this.steps.unshift(...steps);
  }

  // back up on a curve that turns the nose toward T (the site's V or Y: out of the pile, nose round to the truck, then
  // forward to it; out from the truck, nose round to the pile): at least `min` metres back, at most `max`, the first
  // `straight` of them straight (off a truck's side with the bucket up). It stops once the nose points at T, or when
  // something is in the way, and the drive that follows does the rest. With `dock` ({ x, z, h }: the spot to line up on
  // and the way to face there) it backs straight until a turn on full lock would end on that line, then turns onto it,
  // so the drive in is straight.
  backArc(T, min, max, straight = 0, dock = null) {
    return { k: 'anim', dur: 30, fn(k, dt, s) {
      const S = this.spec, p = this.root.position, h = this.heading;
      const R = S.turnR || 1.6;
      let e = wrapAngle(Math.atan2(T.x - p.x, T.z - p.z) - h);
      if (dock) e = wrapAngle(dock.h - h);
      if (s.side === undefined) { s.side = Math.sign(e) || 1; s.went = 0; s.stuck = 0; s.arc = !dock; }
      const turned = dock ? Math.abs(e) < 0.06 || e * s.side < 0 : Math.abs(e) < 0.15 || e * s.side < 0;
      const done = s.went >= max + (dock ? 3 : 0) || (s.went >= min && turned);
      if (done || s.stuck > 0.8) { s.t = s.dur; this.v = 0; return 0.3; }
      if (dock && !s.arc) {
        // where a full-lock turn from here to the docking way would end, and how far that is off the docking line
        const g = -R * s.side, ex = p.x + g * (Math.cos(h) - Math.cos(dock.h)), ez = p.z + g * (Math.sin(dock.h) - Math.sin(h));
        const lat = (ex - dock.x) * Math.cos(dock.h) - (ez - dock.z) * Math.sin(dock.h);
        if (s.went >= straight && (Math.abs(lat) < 0.25 || Math.abs(lat) > s.minLat + 0.05 || s.went >= max)) s.arc = true;
        s.minLat = Math.min(s.minLat ?? Infinity, Math.abs(lat));
      }
      // on full lock once off the truck (a wheel loader's articulated frame, a skid steer's skid: either way a curve,
      // never a spin on the spot); turning toward a point, the lock eases off as the nose comes round
      const lock = !s.arc || s.went < straight ? 0 : (dock ? 1 : clamp(Math.abs(e) / 0.5, 0.25, 1)) / R;
      const v = dt * (S.speed || 1.5) * 0.75 * clamp((s.t || 0) / 0.4 + 0.25, 0.25, 1);
      const moved = this.moveBy(-v, s.side * v * lock, s, true);
      if (Math.abs(moved) < v * 0.2) s.stuck += dt; else { s.stuck = 0; s.went += Math.abs(moved); }
      return 0.5;
    } };
  }

  // drive steps that take a machine round a truck's end when the straight line from here to (gx, gz) crosses the
  // truck's body (its discs' box, widened by this machine's own size): a corner past the end nearer the crossing on
  // this side, and if the rest still crosses, the corner past that end on the far side
  roundTruck(truck, gx, gz) {
    if (!truck || !truck.discs) return [];
    const D = truck.discs, my = this.discs ? Math.max(...this.discs.map((d) => Math.abs(d[0]) + d[1])) : 1;
    let lo = Infinity, hi = -Infinity, hw = 0;
    for (const [z, r] of D) { lo = Math.min(lo, z - r); hi = Math.max(hi, z + r); hw = Math.max(hw, r); }
    const m = my + 0.25, T = truck.root.position, h = truck.heading, ax = Math.sin(h), az = Math.cos(h);
    const loc = (x, z) => [(x - T.x) * ax + (z - T.z) * az, (x - T.x) * az - (z - T.z) * ax];
    const world = (a, l) => [T.x + ax * a + az * l, T.z + az * a - ax * l];
    // where the segment a-b (truck frame) first runs inside the widened box, as a fraction along it, or -1
    const cross = (a, b) => {
      let t0 = 0, t1 = 1;
      for (const [p, d, mn, mx] of [[a[0], b[0] - a[0], lo - m, hi + m], [a[1], b[1] - a[1], -hw - m, hw + m]]) {
        if (Math.abs(d) < 1e-9) { if (p < mn || p > mx) return -1; continue; }
        let u = (mn - p) / d, v = (mx - p) / d;
        if (u > v) [u, v] = [v, u];
        t0 = Math.max(t0, u); t1 = Math.min(t1, v);
        if (t0 > t1) return -1;
      }
      return t0;
    };
    const p = this.root.position, A = loc(p.x, p.z), G = loc(gx, gz);
    const t = cross(A, G);
    if (t < 0 || Math.abs(A[1]) < hw + m * 0.5 && A[0] > lo - m && A[0] < hi + m) return [];
    const ca = A[0] + (G[0] - A[0]) * t, end = Math.abs(ca - hi) < Math.abs(ca - lo) ? hi + m + 0.4 : lo - m - 0.4;
    const side = Math.sign(A[1]) || 1, steps = [], c1 = [end, side * (hw + m + 0.3)];
    const [x1, z1] = this.clampXZ(...world(...c1));
    steps.push({ k: 'drive', x: x1, z: z1, tol: 0.7 });
    if (cross(c1, G) >= 0) {
      const [x2, z2] = this.clampXZ(...world(end, -side * (hw + m + 0.3)));
      steps.push({ k: 'drive', x: x2, z: z2, tol: 0.7 });
    }
    return steps;
  }

  readyTick(dt){
    const hold=this.transferHold;
    if(!hold)return;
    if(this.load<=1e-7 || this.parked || this.parkWanted){this.transferHold=null;return;}
    this.idle=0;
    hold.left-=dt;
    if(hold.left>0)return;
    hold.left=.6;
    const t=hold.truck;
    if(!t.canReceive()){hold.ready=true;return;}
    const b=t.bedWorld(),p=this.root.position;
    if(Math.hypot(p.x-b.x,p.z-b.z)>12){hold.ready=true;return;}
    // A blocked staging point must not start an endless retry loop.
    // An intervening departure / return makes a fresh attempt useful.
    if(!hold.ready)return;
    this.target=hold.spot;
    this.planDump(hold.spot,true,t);
    this.state='working';this.t=0;
  }

  dumpStep(truck,sameBed,hold) {
    const L = this.spec.L;
    return { k: 'anim', dur: 1.4, fn(k, dt, s) {
      if(s.abortTilt!=null){
        this.tilt=lerp(s.abortTilt,L.H[1],ease(k));return .35;
      }
      if (s.from === undefined) s.from = this.tilt;
      this.tilt = lerp(s.from, L.dumpTilt, ease(k / 0.45));
      this.work = 0.5;
      if (k > 0.3 && this.load > 0) {
        let want = this.capacity * dt / (s.dur * 0.55);
        if(truck && sameBed){
          // Count grains in flight and the fractional amount accumulated
          // by pourLoad. No new grains leave after the receiver departs.
          const spare=roomFor(truck,GROUND,truck.capacity,this.loadMat,this.loadMoist)-
            (truck.incoming||0);
          if(!sameBed() || spare+1e-7<Math.min(GRAIN_VOL,this.load)){
            this._gOwe=0;hold();s.abortTilt=this.tilt;s.dur=.6;s.t=0;
            return .25;
          }
          want=Math.max(0,Math.min(want,spare-(this._gOwe||0)));
        }
        const [lz, ly] = this.lipLocal(this.armA, this.tilt);
        const P = this.local((simDice() - 0.5) * L.width * 0.8, lz - 0.1), px = P.x, pz = P.z;
        const y = this.root.position.y + ly;
        if (truck && typeof truck.catchGrain !== 'function') {
          // a hauler without a bed that catches grains (the mixer's drum): straight in
          const B = truck.bedWorld();
          const took = Math.hypot(B.x - px, B.z - pz) < 1.9 && truck.tilt < 0.05 ? transferLoad(this,truck,want) : 0;
          want -= took;
        }
        // the load slides off the lip as real grains: into the truck's bed (it catches them, its heap growing as they
        // land), else onto the ground, where they build the heap
        const h = this.heading, fx = Math.sin(h), fz = Math.cos(h);
        if (want > 0) this.particles.grains.pourLoad(this, want, px, y, pz, fx * 0.5, -0.3, fz * 0.5, 0.18, truck && truck.catchGrain ? truck : null);
        _w.set(px, y, pz);
        this.particles.fines(_w, 1, this.loadMoist, this.loadMat);
        if (this.voice && simDice() < dt * 2) this.voice.rev();
      }
      return 0.6;
    } };
  }

  dropLoad() {
    if (this.load <= 0) return;
    const [lz] = this.lipLocal(this.armA, this.tilt);
    const P = this.local(0, lz);
    emptyAt(this,clamp(P.x, -LIM - 1, LIM + 1), clamp(P.z, -LIM - 1, LIM + 1), this.spec.L.width * 0.3);
  }
  onJobDone() { this.dockWith = null; }
  onSleep() { this.transferHold=null;this.dockWith = null; }
  onStop() { this.transferHold=null;this.dockWith = null; this.steps.push(this.poseStep(this.spec.L.C, 0.6)); }

  positionArm(){
    this.arms.rotation.x=-this.armA;
    this.bucket.rotation.x=this.armA-this.tilt;
  }
  applyArms() {
    this.positionArm();
    // the bucket never goes into another machine's body (hull.js): over a dump truck's side it rises until it is clear
    // of the bed's rim, and tips from there
    if (this.fleet && anyNear(this, 9)) {
      const pts = this._clipPts || (this._clipPts = boxPoints(this.bucket));
      for (let k = 0; k < 4 && this.armA < 1.15; k++) {
        this.arms.updateMatrixWorld(true);
        const lift = liftFor(this, this.bucket, pts, 0.08);
        if (lift <= 0.001) break;
        this.armA = Math.min(1.15, this.armA + clamp(lift / (this.spec.L.armL * Math.max(0.3, Math.cos(this.armA))), 0.01, 0.25));
        this.positionArm();
      }
    }
    // row 67: nor deeper in the ground than a cut (carried low up a bank or into a heap's face, it rises over it)
    if (this._scoopF > 0) this._scoopF--;
    else if (this.sand) {
      const pts = this._gPts || (this._gPts = boxPoints(this.bucket, new Set(), 1));
      for (let k = 0; k < 4 && this.armA < 1.15; k++) {
        this.arms.updateMatrixWorld(true);
        const lift = groundLift(this.sand, this.bucket, pts, 0.25);
        if (lift <= 0.001) break;
        this.armA = Math.min(1.15, this.armA + clamp(lift / (this.spec.L.armL * Math.max(0.3, Math.cos(this.armA))), 0.01, 0.25));
        this.positionArm();
      }
    }
    this.applyRams();
  }
  applyRams() {}
}

