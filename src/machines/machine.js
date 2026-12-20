import {operatorFor,arcSpeed,plannedSpeed,burden,trackScale,travelGear,trafficScale} from '../framework/operators.js';
import {advanceChassis} from '../framework/chassis.js';
import {forceState} from '../framework/forces.js';
import {loadCentre} from '../framework/cargo.js';
import {stream} from '../framework/streams.js';
const simDice=stream('machines/machine');
import {seatWheel,surface} from '../support.js';
import { payload } from '../framework/fleet.js';
import { GROUND as materialTypes } from '../materials.js';
import * as THREE from 'three';
import { VehicleLights } from '../lights.js';
import { legsFor, routeSearch } from '../nav.js';
import { areaFeel } from '../travel.js';
import { settle, settled, takenBy, overlapAt, blocked, traffic, bump, backOff, sideStep, clearOf, clearDestination, askAside, takeGiveWay, passGiveWay, standoff, moved as movedNow } from '../contact.js';
import { Ride, Heft, rut, wade } from '../ride.js';
import { gridOf, solidsOf, hullsOf } from '../hull.js';
import { Region, strokeOf, alongStroke } from '../region.js';
import { DIGGERS, recruit, letGo, freshPart } from '../team.js';
import { strainStep } from './strain.js';
import { easeTargets, plantedHeight, plantStep } from './plant.js';
import { shiftPose } from './shift.js';
import { HEFT, MAX_TAPS, WAKE_GO, NAP_AFTER, SLEEP_AFTER, ZERO_END, clamp, clipLine, gatherContacts, gridInside, polyInfo, template, wrapAngle } from './kit.js';
// row 67: the body's own grid for its underside (ride.js setUnder), one per kind. Made here and not through hullsOf, which
// would fix the machine's hull before its model is finished (a log truck's crane then clashed with its own deck)
const UNDER = new Map();
function underGrid(m) {
  if (!m.root) return null;
  const id=m.spec?.motion?.id||m.kind;
  if (UNDER.has(id)) return UNDER.get(id);
  const [hs, ts] = solidsOf(m);
  if (!hs.includes(m.root)) { UNDER.set(id, null); return null; }
  m.root.updateMatrixWorld(true);
  const g = gridOf(m.root, new Set([...hs.filter((o) => o !== m.root), ...ts.map(([, o]) => o)]), 0.2, true) || null;
  UNDER.set(id, g);
  return g;
}

// ======================================================================================================================
//                                                    Machine (base)
// ======================================================================================================================
export const _v = new THREE.Vector3(), _w = new THREE.Vector3();
export let LIM = 30;
// a work pass stopped by something this long in all, getting no nearer its end, is over (s)
const WORK_STALL = 4;
// row 87: room kept between a machine driving past and the circle an excavator's house sweeps
const HOUSE_CLEAR = 0.4;
// row 97: the most stabilizers or outriggers tip a machine back toward level (rad, about 13 degrees). Row 106: a
// machine's own spec.levelMax ([pitch, roll], from its legs' travel and spread) wins; this is the default
const LEVEL_MAX = 0.22;
// row 106: how much engine load the ground's drag adds (a wheeled machine in deep mud drags about 0.35: half again)
const DRAG_LOAD = 1.5;
// Row 106: the pads stand on what is under them. On wet ground (soaked sand, mud, slick clay: any boggy state) a pad
// sinks by the ground's sink figure (materials.js sink, as a loaded tyre does) x PAD_SPREAD (a pad spreads the weight
// wider than a tyre): the machine stands that much lower and the leg travel spent pushing it in (PAD_TRAVEL, about a
// leg's stroke) no longer lifts, so it comes less far back to level. On ice a pad skids, so it levels PAD_ICE as far.
// Dry and damp ground hold a pad as before.
const PAD_SPREAD = 0.6, PAD_TRAVEL = 0.45, PAD_ICE = 0.5;

export class Machine {
  // Once assembly is complete, the chassis contact grid can also drive
  // underbody clearance. Build it before an entire crew wakes in one tick.
  prepareContacts(){
    const key=this.spec?.motion?.id||this.kind;
    const chassis=hullsOf(this).find(h=>h.obj===this.root);
    UNDER.set(key,chassis?.g||null);
    if(this.ride){
      this.ride.setUnder(chassis?.g||null);
      this.underSet=true;
    }
  }
  constructor(opts, spec) {
    const { sand, audio, particles, terrain, home, fleet, dotTexture } = opts;
    this.sand = sand; this.audio = audio; this.particles = particles; this.terrain = terrain || null;
    this.fleet = fleet || [];
    this.dotTexture = dotTexture || (particles && particles.dotTexture) || null;
    this.recipe = opts.recipe;
    this.spec = spec;
    this.recipe = opts.recipe;
    this.kind = spec.kind; this.operator=operatorFor(this); this.label = spec.label; this.action = spec.action;
    this.radius = spec.radius; this.halfSize = spec.halfSize; this.boxOffset = spec.boxOffset || { x: 0, y: 0, z: 0 };
    this.discs = spec.discs;
    this.capacity = spec.capacity || 0;
    this.root = new THREE.Group();
    this.root.name = spec.kind;
    this.body = new THREE.Group();
    this.root.add(this.body);
    this.home = home ? { x: home.x, z: home.z, heading: home.heading || 0 } : { x: 0, z: 0, heading: 0 };
    this.heading = this.home.heading;
    this.root.position.set(this.home.x, 0, this.home.z);
    this.pitch = 0; this.roll = 0;
    this.state = 'asleep';
    this.target = null; this.drive = null; this.orders = []; this.steps = [];
    this.keepClear = null;
    this.parked = false; this.parkWanted = false; this.selected = false;
    this.idle = 0; this.t = 0; this.lights = 0; this.rpm = 0; this.work = 0; this.shake = 0; this.quiet = false;
    this.load = 0; this.loadMoist = 0; this.loadMat = 0;   // loadMat: the kind of ground in the load (0 sand, 1 soil, 2 gravel, 3 clay)
    this.v = 0; this.turn = 0; this.kappa = 0; this.steerVis = 0; this.reversing = false;
    this.travel = 0; this.printAcc = 0; this.pressAcc = 0; this.blockT = 0; this.kt = 0; this.kb = 0; this.kf = 0; this.lastTry = 0;
    this.hp = [];
    this.dt = 1 / 60; this.slow = 1;
    this.mo = { v: 0 };
    LIM = (sand.bound ?? sand.size / 2) - 2;   // bound: half the sandbox (the Nature Preserve: most of its map)

    this.model = template(spec.look || spec.kind, () => this.constructor.buildTemplate(spec));   // look: a painted variant (dumptruck.js)
    this.body.add(this.model);
    this.rig();
    this.contacts = gatherContacts(this.model);
    this.sinkY = 0; this.grip = 1; this.turnGrip = 1; this.slip = 0; this.climb = 0; this.wet = 0;
    this.heftSpec = spec.heft || HEFT[spec.kind] || {};
    this.heft = new Heft(this.heftSpec);
    this.rutAt = null; this.rutAcc = 0;
    this.addInstanceParts();
    this.voice = audio && typeof audio.machineVoice === 'function' ? audio.machineVoice({ ...(spec.voice || {}), id: spec.kind, steer: spec.steer, engine: spec.tipper ? (spec.short ? "tandem" : "tridem") : spec.kind, at: this.root.position }) : null;
    this.placeOnGround(1);
    this.root.updateMatrixWorld(true);
  }

  part(name) { return this.model.getObjectByName(name); }

  // per-instance things: the lights (headlights, brake and reverse lights, beacon or light bar: lights.js finds their
  // markers on the model), exhaust tip, hit points
  addInstanceParts() {
    const s = this.spec;
    // the beacon's light does not reach under the machine's own body (its selection box seen from above)
    const hs = this.halfSize, bo = this.boxOffset;
    const occ = hs ? { obj: this.root, hx: hs.x * 0.92, hz: hs.z * 0.92, cx: bo.x, cz: bo.z } : null;
    this.vlights = new VehicleLights(this, { model: this.model, mount: this.body, dotTexture: this.dotTexture, beaconScale: s.beaconScale || 1, occ });
    this.beacon = this.vlights.top;
    this.exhaustTip = this.part('exhaustAt') || this.body;
    this.hitLocal = (s.hits || [[0, 0.8, 0]]).map(([x, y, z]) => new THREE.Vector3(x, y, z));
    this.hp = this.hitLocal.map(() => new THREE.Vector3());
  }

  rig() { /* subclasses: find named parts, add rams and instanced tracks */ }

  // ======================= helpers =======================
  ground(x, z) { return this.sand.heightAt(x, z); }
  fwd() { return [Math.sin(this.heading), Math.cos(this.heading)]; }
  // a point in the machine's ground frame (ignores pitch and roll) -> world x,z (written into out)
  local(lx, lz, out = _v) {
    const h = this.heading, p = this.root.position;
    out.x = p.x + Math.sin(h) * lz + Math.cos(h) * lx;
    out.z = p.z + Math.cos(h) * lz - Math.sin(h) * lx;
    out.y = 0;
    return out;
  }
  // world x,z -> machine frame [lx, lz]
  toLocal(x, z) {
    const h = this.heading, p = this.root.position;
    const dx = x - p.x, dz = z - p.z;
    return [dx * Math.cos(h) - dz * Math.sin(h), dx * Math.sin(h) + dz * Math.cos(h)];
  }
  clampXZ(x, z, m = 0) { const L = LIM - m; return [clamp(x, -L, L), clamp(z, -L, L)]; }

  // sits on the sand through a soft suspension (ride.js): k >= 1 jumps straight there, otherwise it springs there.
  // Tracks are sampled all along their length; wheels at the axles and in between. On top of the ground's own tilt the
  // springs carry the load's pose and the body's sway (squat, dive, roll in turns, slosh): see Heft in ride.js.
  placeOnGround(k) {
    const ps = this.root.position, f = this.spec.foot, H = this.heft, dt = this.dt || 1 / 60;
    if (!this.ride) {
      const track = this.spec.steer === 'track';
      // the samples reach out to where the tyres meet the sand (a little past the outer axles), never short of the
      // foot, so a pile under the last axle lifts the body instead of swallowing the wheel (tracks: the foot is the run)
      let hl = f.l;
      for (const c of this.contacts || []) hl = Math.max(hl, Math.abs(c.pz + c.hub[2]) + c.r * 0.45);
      const pts = [];
      for (const c of this.contacts || []) for (const e of c.xs || ZERO_END) for (const dl of [-0.35, 0, 0.35]) {
        // off its bottom the tyre's curve clears a little more ground; past that the wheel tucks up 0.12 (feelGround)
        pts.push(c.pz + c.hub[2] + dl * c.r, c.px + e + c.hub[0], 0.12 + c.r - Math.sqrt(c.r * c.r * (1 - dl * dl)));
      }
      this.ride = new Ride(hl, f.w, { samples: track ? 5 : 3, freq: H.freq, damp: H.damp, pts, heavy: !!this.heftSpec.heavy });
      H.ride = this.ride;
      this.groundFn = (x, z) => plantedHeight(this, x, z, surface(this.sand,x,z));   // (plant.js: sand piled against a standing truck does not lift it)
    }
    const R = this.ride;
    // row 67: the body's underside past its feet keeps out of the ground (ride.js clear); taken from the body's own grid
    // the first time it rides after it is built (the model's tools are in place by then)
    if (!this.underSet && k < 1) { this.underSet = true; R.setUnder(underGrid(this)); }
    if (k >= 1) { H.sense(this.sand, ps.x, ps.z); H.motion(0); } else H.motion(dt, this.v, this.kappa);
    H.apply(R);
    R.aim(this.groundFn, ps.x, ps.z, this.heading);
    easeTargets(this, R, dt);   // (plant.js: a planted truck's pose changes slowly)
    if (k >= 1) R.snap(); else R.step(dt);
    ps.y = R.y - this.sinkY; this.pitch = R.pitch; this.roll = R.roll;
    // row 97: stabilizers or outriggers down (levelK, 0..1) jack the body up level on a slope, as far as their travel
    // goes (LEVEL_MAX): the downhill side rises, the uphill side stays on the ground
    const lv = this._lv = this.levelK ? this.levelK() : 0;
    this.padSink = 0;
    if (lv > 0.001) {
      const LM = this.spec.levelMax;
      let mp = LM ? LM[0] : LEVEL_MAX, mr = LM ? LM[1] : LEVEL_MAX, pad = 0;
      if (H.state === 'icy') { mp *= PAD_ICE; mr *= PAD_ICE; }
      else if (H.bog > 0 && H.feel.sink > 0) {
        pad = H.feel.sink * PAD_SPREAD;
        const t = Math.max(0, 1 - pad / PAD_TRAVEL);
        mp *= t; mr *= t;
      }
      const dp = clamp(this.pitch * lv, -mp, mp), dr = clamp(this.roll * lv, -mr, mr);
      this.pitch -= dp; this.roll -= dr;
      this.padSink = pad * lv;
      ps.y += Math.abs(Math.sin(dp)) * R.halfL + Math.abs(Math.sin(dr)) * R.halfW - this.padSink;
    }
    this.root.rotation.set(this.pitch, this.heading, this.roll, 'YXZ');
    if (this.contacts) this.feelGround(k >= 1 ? 1 : Math.min(1, (this.dt || 1 / 60) * 12));
  }

  // Every wheel, axle and track reaches for the sand under it on its own: a wheel drops into a dip or tucks up over a
  // bump, an axle rocks side to side over a ridge (as a real loader's rear axle swings), tyres sink into wet sand and
  // drag the whole machine a little lower, and a track's bottom run sags into hollows between its rollers.
  feelGround(k) {
    let lift=0,sink=0,n=0;
    for(const c of this.contacts){
      lift=Math.max(lift,seatWheel(this,c,k));
      sink+=c.sink;n++;
    }
    if(lift>0){
      this.root.position.y+=lift;
      // Do not carry the other axles into the air with an overloaded spring.
      for(const c of this.contacts){
        c.off=Math.max(-.2,c.off-lift);
        c.node.position.y=c.py+c.off;
        seatWheel(this,c,1);
      }
    }
    // tracks (no wheels of their own to feel with) settle a little into soft ground as a whole
    if (n) this.sinkY += (sink / n * 0.7 - this.sinkY) * k * 0.5;
    else this.sinkY += (this.heft.sinkAt(0.4, this.heft.puddle / 8) - this.sinkY) * k * 0.5;
    this.feelTracks(k);
  }
  feelTracks() {}

  // How the ground and the machine's weight change the going (see Heft.traction): uphill is slow and slower still
  // loaded, downhill a touch quicker, firm ground a little quicker, puddles drag tyres more than tracks, a heavy machine
  // pulls away slowly, and when the climb (or pulling away on slippery ground) asks more grip than the ground has, the
  // wheels spin (they turn faster than the machine moves); too steep, and it stops and rolls gently back down.
  feelTraction(dt) {
    const p = this.root.position, sand = this.sand, H = this.heft, R = this.ride;
    H.sense(sand, p.x, p.z);
    const dir = this.reversing ? -1 : 1;
    const climb = -Math.sin(R ? R.gp : this.pitch) * dir;
    H.traction(dt, climb, this.v);
    const q=forceState(this,dt,climb);
    this.grip = H.go*q.slow; this.turnGrip = H.turnGo*Math.sqrt(q.slow); this.slip = Math.max(H.slip,q.slip);
    this.climb += (climb - this.climb) * Math.min(1, dt * 4);
    this.wet = Math.max(H.puddle, sand.inside(p.x, p.z) ? sand.sample(sand.m, p.x, p.z) : 0);
    areaFeel(this, dt);   // the preserve: mud slippery, snow slow, loose sand heavy going for heavy trucks (travel.js)
    if (H.stall > 0.05 && this.drive) this.stuckOnSlope(dt, dir);
  }

  // stuck on a slope too steep for its grip: the wheels (or tracks) spin on the spot throwing grit, and past that it
  // rolls gently back down (never over: the springs cap the tilt)
  stuckOnSlope(dt, dir) {
    const H = this.heft, p = this.root.position, S = this.spec, h = this.heading;
    const fx = Math.sin(h), fz = Math.cos(h), spin = dir * S.speed * dt * H.stall * 0.8;
    this.travel += spin;
    if (S.steer === 'track') this.trackMove(spin * 0.6, 0);
    const f = S.foot;
    if (f && this.particles.spill && simDice() < H.stall * dt * 6) {
      const side = simDice() < 0.5 ? 1 : -1, lz = -dir * f.l * 0.9, lx = side * f.w;
      const x = p.x + fx * lz + Math.cos(h) * lx, z = p.z + fz * lz - Math.sin(h) * lx;
      if (this.sand.inside(x, z, 0.2)) this.particles.spill({ x, y: this.ground(x, z) + 0.12, z }, 0, Math.max(0.15, this.wet), 3, 1.6, 2.2, -fx * dir, -fz * dir);
    }
    const back = (H.stall - 0.6) / 0.4;
    if (back <= 0) return;
    const d = -dir * 0.3 * back * dt;
    const [nx, nz] = this.clampXZ(p.x + fx * d, p.z + fz * d);
    if (!this.collides(nx, nz, h, this.drive && this.drive.ignore)) { p.x = nx; p.z = nz; }
  }

  hitPoints() {
    // the root sits straight in the scene, so its own matrix is its world matrix (no need to walk the whole model)
    this.root.updateMatrix();
    for (let i = 0; i < this.hitLocal.length; i++) this.hp[i].copy(this.hitLocal[i]).applyMatrix4(this.root.matrix);
    return this.hp;
  }

  // ======================= commands =======================
  isAwake() { return this.state !== 'asleep' && this.state !== 'sleeping' && !this.parked; }

  tapOnMachine() {
    if (this.parked) return;
    this.idle = 0;
    if (this.state === 'asleep' || this.state === 'sleeping') this.wake();
    else if (this.voice) { this.voice.rev(); this.honk(); }
    this.shake = Math.max(this.shake, 0.4);
  }

  // a soft toot when someone taps the cab (not more than about once a second)
  honk() {
    if (this.parked || !this.voice || !this.isAwake()) return;
    const now = performance.now();
    if (now - (this.honkAt || -9e9) < 1100) return;
    this.honkAt = now;
    this.voice.horn();
  }

  wake() {
    if (this.parked) return;
    if (this.state !== 'asleep' && this.state !== 'sleeping') return;
    this.state = 'waking';
    this.t = 0; this.idle = 0; this.quiet = false; this.puffed = false;
    if (this.voice) this.voice.start();
    this.onWake();
  }

  sleep() {
    if (this.state === 'asleep') return;
    this.dropLoad();
    this.steps.length = 0;
    this.target = null; this.drive = null;
    this.state = 'sleeping';
    this.t = 0;
    if (this.voice) this.voice.stop();
    this.onSleep();
  }

  command(world) {
    if (this.parked) return false;
    if (this.helping) letGo(this);   // the child's own order wins over helping a friend
    const [x, z] = this.clampXZ(world.x, world.z, 0.5);
    const p = new THREE.Vector3(x, this.ground(x, z), z);
    p.order = true;
    this.orders.push(p);
    const taps = this.orders.filter((o) => !o.area);
    if (taps.length > MAX_TAPS) this.orders.splice(this.orders.indexOf(taps[0]), 1);
    this.idle = 0;
    if (this.state === 'asleep' || this.state === 'sleeping') this.wake();
    else if (this.state === 'ready') this.nextOrder();
    else if (!this.target && this.steps[0] && (this.steps[0].aside || this.steps.some((q) => q.trip))) { this.steps.length = 0; this.drive = null; this.v = 0; this.nextOrder(); }   // only moving aside, or on a long drive (travel.js): go now
    return true;
  }

  // a tap on the ground with the machine picked (input.js): just drive there, no job. Jobs come only from painting a
  // patch with the brush (workArea, or the job ring's choice for it). One move waits at a time (a newer tap replaces
  // it), and a move under way turns to the newer spot at once.
  goTo(world, opts = null) {
    if (this.parked || this.rigLock || this.vehicleLift || this.carrier) return false;
    if(this.berth)this.fleet.mind.releaseBay(this);
    const T = this.fleet.travel;
    if (T && T.driving && T.driving(this)) T.stop(this);   // the preserve: a long drive under way ends here
    if (this.helping) letGo(this);   // the child's own order wins over helping a friend
    if (this.job && this.endJob) this.endJob();
    const [x, z] = this.clampXZ(world.x, world.z, 0.5);
    const p = new THREE.Vector3(x, this.ground(x, z), z);
    p.order = true; p.go = true;
    if (this.trailer && opts?.backIn) p.backIn = true;
    if (world.straight) p.straight = true;   // a move that keeps its straight line, no ground route (the grip check's test lane)
    const face = opts && Number.isFinite(opts.face) ? opts.face : (Number.isFinite(world.face) ? world.face : undefined);
    if (face !== undefined) p.face = face;
    for (let i = this.orders.length - 1; i >= 0; i--) if (this.orders[i].go) this.orders.splice(i, 1);
    this.idle = 0; this.napAfter = null;
    if (this.state === 'asleep' || this.state === 'sleeping') { this.orders.push(p); this.wake(); return true; }
    if (this.state === 'ready' || this.state === 'waking') { this.orders.push(p); if (this.state === 'ready') this.nextOrder(); return true; }
    if ((this.target && this.target.go) || (!this.target && this.steps[0] && (this.steps[0].aside || this.steps.some((q) => q.trip)))) {
      // on a move already (or only moving aside, or on a long drive): head for the new spot now
      this.steps.length = 0; this.drive = null; this.v = 0; this.reversing = false; this.kt = 0; this.kb = 0; this.kf = 0; this.esc = null;
      if (this.state === 'parking') this.state = 'driving';
      this.target = null;
      this.startOrder(p);
      return true;
    }
    // busy with a painted action or parking: re-queue the interrupted action so it resumes after the move, tidy tool, and drive at once
    const wasAction = !!(this.target && !this.target.go);
    if (wasAction) this.orders.unshift(this.target);
    this.steps.length = 0; this.drive = null; this.v = 0; this.reversing = false; this.slow = 1; this.kt = 0; this.kb = 0; this.kf = 0; this.esc = null; this.work = 0;
    if (this.state === 'parking') this.state = 'driving';
    this.target = null;
    this.startOrder(p);
    if (wasAction) this.prepareTravel();
    return true;
  }
  // the steps of a move: drive to the spot (the tools stay as they are; every job ends with them tucked in)
  goPlan(p) { return [{ k: 'drive', x: p.x, z: p.z, tol: Number.isFinite(p.face)?.09:.5, ...(p.straight ? { straight: true } : {}), ...(p.face !== undefined ? { face: p.face, parking: Number.isFinite(p.face) && this.spec.steer==='wheel' && !this.trailer && !p.straight } : {}) }]; }

  // a painted Region (or an old outline polygon): plan the machine's job over exactly the painted cells.
  // Paint added while it is still working there joins the area, and only the new (or already worked) part is planned.
  workArea(shape) {
    if (this.parked) return false;
    const reg = Region.from(shape, this.sand.size);
    if (!reg || !reg.count) return false;
    if (this.helping) letGo(this);
    let part = reg;
    if (this.area && !this.area.finished && this.area !== reg) {
      const r2 = reg.inFrameOf(this.area);   // the window may have moved since the area was painted (the preserve)
      part = freshPart(r2, this.area);
      this.area.merge(r2);
    } else this.area = reg;
    this.keepClear = this.area;
    // how the brush went (region.js stroke): passes go the way it went, from where it began, and grading machines
    // work to the ground height where it began (p.base). The newest stroke sets them for the part it adds.
    if (part !== reg && !part.stroke) part.stroke = reg.stroke;
    const st = this.planStroke = strokeOf(part);
    let list;
    try { list = part.count ? this.planArea(part) : []; } finally { this.planStroke = null; }
    if (list.length && !list.every((o) => o.cells)) part.assign(list);
    const seq0 = this.seqN = (this.seqN || 0) + 1000;
    for (const o of list) {
      const [x, z] = this.clampXZ(o.x, o.z, 0.5);
      const p = new THREE.Vector3(x, this.ground(x, z), z);
      p.order = true; p.area = true;
      if (st) { p.base = st.base; if (o.seq !== undefined) p.seq = seq0 + o.seq; }
      // dug deeper (the mouse wheel's depth, input.js, or cells painted again: their level, row 41): the level it works
      // to is that much under the stroke's start. The depth is the deepest level among this pass's or spot's own cells
      // (region.js deepOf; the stroke's st.deep where the area has no levels)
      const deep = part.deepOf ? part.deepOf(o.cells, st) : (st && st.deep > 0 ? st.deep : 0);
      if (deep > 0) { p.deep = deep; if (st) p.base = st.base - deep; }
      if (o.to) p.to = { x: clamp(o.to.x, -LIM, LIM), z: clamp(o.to.z, -LIM, LIM) };
      if (o.dumpAt) p.dumpAt = { x: clamp(o.dumpAt.x, -LIM, LIM), z: clamp(o.dumpAt.z, -LIM, LIM) };
      if (o.cells) p.cells = o.cells;
      if (o.haul) p.haul = true;
      if (o.dir) p.dir = o.dir;   // the way a trench runs (backhoe.js)
      this.orders.push(p);
    }
    this.idle = 0;
    if (this.state === 'asleep' || this.state === 'sleeping') this.wake();
    else if (this.state === 'ready') this.nextOrder();
    this.afterArea();
    return true;
  }
  // a digger with a painted area and nobody to haul calls a free, empty dump truck to carry the sand away
  afterArea() {
    if (!DIGGERS.includes(this.kind) || this.haulMate || !this.area) return;
    const I = this.area.info();
    const t = recruit(this.fleet, I.cx, I.cz, ['dumptruck'], (m) => m.load < m.capacity * 0.1);
    if (t && t.haulAway) t.haulAway(this);
  }
  // a helper holds still before each scoop until the machine it helps is ready for the load (ends early if let go)
  holdStep(o) {
    return { k: 'anim', dur: 90, fn(k, dt, s) {
      const h = o.help;
      if (this.helping !== h || !h) { this.steps.length = 0; s.t = s.dur; return 0.3; }
      this.idle = 0;
      if (h.readyForLoad && h.readyForLoad(this)) s.t = s.dur;
      return 0.3;
    } };
  }

  // A pass of a painted stroke (T: its order, with .to and .base) that still stands well above the level it works to
  // (a blade cuts only so deep in one go) is done again, right away, before the next lane: up to `most` more times,
  // while more than `left` of the painted ground along it stands over `tol` above that level. `lead`: how far ahead
  // of the machine's middle its blade works (the pass's first stretch is where it drives on).
  passAgain(T, lead, most, left = 0.25, tol = 0.08) {
    if (T && T.deep > 0) most += Math.min(10, Math.ceil(T.deep / 0.15));   // set deeper: more goes to get down there
    if (!T || !T.to || T.base === undefined || (T.rep || 0) >= most) return false;
    const L = Math.hypot(T.to.x - T.x, T.to.z - T.z);
    if (L < 0.5) return false;
    const ux = (T.to.x - T.x) / L, uz = (T.to.z - T.z) / L, A = this.area;
    let n = 0, high = 0;
    for (let d = lead + 0.3; d < L + lead - 0.4; d += 0.4) {
      const x = T.x + ux * d, z = T.z + uz * d;
      if (!this.sand.inside(x, z, 0.3) || (A && !A.contains(x, z))) continue;
      n++;
      if (this.ground(x, z) > T.base + tol) high++;
    }
    if (!n || high / n <= left) return false;
    // (row 83) a pass done again that brought hardly any of the line down is not done a third time: the same line over
    // and over looks stuck. The next lane (or the next painted stroke) carries on instead.
    if (T.rep > 0 && T.high !== undefined && T.high - high / n < 0.05) return false;
    const p = new THREE.Vector3(T.x, T.y, T.z);
    p.order = true; p.area = true; p.to = T.to; p.base = T.base; p.rep = (T.rep || 0) + 1; p.high = high / n;
    if (T.deep) p.deep = T.deep;
    if (T.cells) p.cells = T.cells;
    if (T.seq !== undefined) p.seq = T.seq - 0.5;
    this.orders.unshift(p);
    return true;
  }
  // the next pass of a painted job goes the same way as the one just done and starts behind the machine (the next
  // lane, or the same one again): back straight down the strip just worked to it, `over` short of its start, rather
  // than turning round at the far end where the pile (and whatever stands there) is. null when that does not fit.
  backAlong(start, face, over = 0) {
    const [lx, lz] = this.toLocal(start.x, start.z);
    if (lz > -2 || Math.abs(lx) > -lz * 0.35 || Math.abs(wrapAngle(face - this.heading)) > 0.45) return null;
    const [x, z] = this.clampXZ(start.x - Math.sin(face) * over, start.z - Math.cos(face) * over);
    return { k: 'drive', x, z, rev: true, tol: 0.3 };
  }
  // A spot of a painted Dig that was set deeper than usual (T.deep, the mouse wheel's depth, input.js) is dug again,
  // right away, while the ground round it still stands over `floor`: up to a few more times, more the deeper it was
  // set. A spot at the usual depth is dug once, as always.
  spotAgain(T, floor, r = 0.6, tol = 0.06) {
    if (!T || !(T.deep > 0) || T.go || T.fill || T.help || T.haul || (this.orders[0] && this.orders[0].go)) return false;
    if ((T.rep || 0) >= 1 + Math.min(8, Math.ceil(T.deep / 0.2))) return false;
    let g = 0, n = 0;
    for (const [a, b] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) {
      if (!this.sand.inside(T.x + a, T.z + b, 0.2)) continue;
      g += this.ground(T.x + a, T.z + b); n++;
    }
    if (!n || g / n <= floor + tol) return false;
    const p = T.clone();
    for (const k of ['order', 'area', 'base', 'deep', 'cells', 'dumpAt', 'to']) if (T[k] !== undefined) p[k] = T[k];
    p.rep = (T.rep || 0) + 1;
    if (T.seq !== undefined) p.seq = T.seq - 0.5;
    this.orders.unshift(p);
    return true;
  }

  // parallel passes across an area (bulldozer, grader, roller, water truck); spots for the others
  planArea(poly) {
    const spots = gridInside(poly, 1.6, 10);
    return this.planStroke ? alongStroke(spots, this.planStroke, 1.6) : spots;
  }
  planPasses(poly, spacing, { ext0 = 0.6, ext1 = 0.6, oneWay = false, cap = 10 } = {}) {
    const I = polyInfo(poly);
    // drive along the long axis; with one-way pushes, push toward the side with more room. A painted stroke
    // (planStroke, see workArea): every pass goes the way the brush went, the lane through its start first.
    let ax = I.ax, az = I.az;
    const st = this.planStroke;
    if (st) { ax = st.dx; az = st.dz; oneWay = true; }
    else if (oneWay) {
      const endA = [I.cx + ax * (I.amax + 2), I.cz + az * (I.amax + 2)], endB = [I.cx + ax * (I.amin - 2), I.cz + az * (I.amin - 2)];
      const roomA = LIM - Math.max(Math.abs(endA[0]), Math.abs(endA[1])), roomB = LIM - Math.max(Math.abs(endB[0]), Math.abs(endB[1]));
      if (roomB > roomA) { ax = -ax; az = -az; }
    }
    const bx = -az, bz = ax;
    let bmin = Infinity, bmax = -Infinity;
    for (const c of poly.list) { const b = (poly.cx(c) - I.cx) * bx + (poly.cz(c) - I.cz) * bz; bmin = Math.min(bmin, b - 0.25); bmax = Math.max(bmax, b + 0.25); }
    const n = clamp(Math.ceil((bmax - bmin) / spacing), 1, cap);
    const out = [];
    let k = 0;
    for (let i = 0; i < n; i++) {
      const o = bmin + (i + 0.5) * (bmax - bmin) / n;
      const qx = I.cx + bx * o, qz = I.cz + bz * o;
      // one pass for every painted stretch along this line (a curvy or broken patch gets several short ones)
      for (const c of poly.runs(qx, qz, ax, az)) {
        if (out.length >= cap + 4) break;
        let s0 = c[0] - ext0, s1 = c[1] + ext1;
        if (s1 - s0 < 2) { const m = (s0 + s1) / 2; s0 = m - 1; s1 = m + 1; }
        let sx = qx + ax * s0, sz = qz + az * s0, ex = qx + ax * s1, ez = qz + az * s1;
        if (!oneWay && k % 2 === 1) { [sx, ex] = [ex, sx]; [sz, ez] = [ez, sz]; }
        out.push({ x: sx, z: sz, to: { x: ex, z: ez } });
        k++;
      }
    }
    if (!out.length) out.push({ x: I.cx - ax, z: I.cz - az, to: { x: I.cx + ax, z: I.cz + az } });
    return st ? alongStroke(out, st) : out;
  }
  planSpotsWithDump(poly, spacing, cap) {
    const I = polyInfo(poly);
    const spots = gridInside(poly, spacing, cap);
    if (this.planStroke) alongStroke(spots, this.planStroke, spacing);   // from where the stroke began, its way
    return spots.map((s) => {
      let dx = s.x - I.cx, dz = s.z - I.cz;
      let d = Math.hypot(dx, dz);
      if (d < 0.3) { dx = I.bx; dz = I.bz; d = 1; }
      dx /= d; dz /= d;
      const c = clipLine(poly, s.x, s.z, dx, dz);
      const t = c ? Math.max(0, c[1]) + 2.0 : 2.5;
      return { x: s.x, z: s.z, seq: s.seq, dumpAt: { x: s.x + dx * t, z: s.z + dz * t } };
    });
  }

  nextOrder() {
    if (!this.orders.length) { this.keepClear = null; return false; }
    const pos = this.root.position;
    let bi = 0;
    if (this.orders[0].area && this.orders[0].seq !== undefined) {
      // a painted stroke's passes and spots: in stroke order (seq, region.js alongStroke), not nearest first
      let bs = Infinity;
      for (let i = 0; i < this.orders.length; i++) {
        const o = this.orders[i];
        if (!o.area) break;
        if (o.seq !== undefined && o.seq < bs) { bs = o.seq; bi = i; }
      }
    } else if (this.orders[0].area) {
      let bd = Infinity;
      for (let i = 0; i < this.orders.length; i++) {
        const o = this.orders[i];
        if (!o.area) break;
        const d = Math.hypot(o.x - pos.x, o.z - pos.z) + (this.orderCost ? this.orderCost(o) : 0);   // (feller.js: awkward spots later)
        if (d < bd) { bd = d; bi = i; }
      }
    }
    const [p] = this.orders.splice(bi, 1);
    this.startOrder(p);
    return true;
  }

  startOrder(p) {
    this.napAfter = null;   // a real order: it stays awake for it
    this.target = p;
    this.steps = (p.go ? this.goPlan(p) : this.plan(p)) || [];
    this.state = 'driving';
    this.t = 0;
  }

  plan() { return []; }

  cancelOrders() {
    if(this.berth)this.fleet.mind.releaseBay(this); this.orders.length = 0; this.keepClear = null; if (this.helping) letGo(this); }
  orderDone() {}

  // the stop sign: forget every order, finish nothing, tidy up (bucket down, arm in) and wait right here
  stopNow() {
    if(this.berth)this.fleet.mind.releaseBay(this);
    this.cancelOrders(); this.parkWanted = false;
    if (this.state === 'asleep' || this.state === 'sleeping' || this.state === 'waking') return;
    this.dropLoad();
    this.steps.length = 0; this.target = null;
    this.v = 0; this.drive = null; this.reversing = false; this.slow = 1; this.kt = 0; this.kb = 0; this.kf = 0; this.esc = null;
    if (this.state === 'parking') this.state = 'driving';
    this.onStop();
    if (this.steps.length) this.state = 'working'; else this.jobDone();
  }
  onStop() {}

  park() {
    this.parkWanted = true; this.napAfter = null;
    this.cancelOrders();
    if (this.state === 'asleep') { this.parked = true; return; }
    if (this.state === 'ready' || this.state === 'waking' || (this.state === 'driving' && !this.target)) this.startPark();
  }
  unpark() { this.parked = false; this.parkWanted = false; this.napAfter = null; }

  startPark() {
    this.dropLoad();
    this.state = 'parking';
    this.target = null;
    this.steps = [{ k: 'drive', x: this.home.x, z: this.home.z, face: this.home.heading, tol: 0.3 }];
    this.prepareTravel();
  }

  jobDone() {
    const T = this.target;
    if (T && T.cells && this.area) this.area.doneCells(T.cells);   // the paint fades where this part is done
    if (T && !T.go) this.orderDone(T);
    this.target = null; this.drive = null; this.v = 0; this.idle = 0;
    this.reversing = false;
    if (this.state === 'parking') { this.sleep(); return; }
    this.onJobDone(!!(T && T.go));
    if (this.parkWanted) { this.startPark(); return; }
    if (this.orders.length) { this.nextOrder(); return; }
    this.state = 'ready';
    this.keepClear = null;
  }

  // hooks
  onWake() {}
  onSleep() {}
  onJobDone() {}
  dropLoad() {}
  prepareTravel() {}
  animate() {}
  readyTick() {}

  // ======================= steps =======================
  // { k:'drive', x, z, rev, work, tool(dt, v, step), speed, tol, face, ignore }
  // { k:'anim', dur, fn(k, dt, step) }   { k:'call', fn() }   { k:'wait', dur }
  runSteps(dt) {
    for (let guard = 0; guard < 6; guard++) {
      const s = this.steps[0];
      if (!s) { this.jobDone(); return 0.2; }
      if (s.k !== 'call') break;
      this.steps.shift();
      s.fn.call(this);
    }
    const s = this.steps[0];
    if (!s) return 0.2;
    if (this.state !== 'parking') this.state = s.k === 'drive' && !s.work ? 'driving' : 'working';
    s.t = (s.t || 0) + dt;
    let load = 0.35;
    if (s.k === 'drive') {
      // a long drive across the site: the ground route's legs go in front of it, planned from here (nav.js legsFor;
      // a work pass, a lane backed up or a nudge keeps its own line)
      if(!s.checkedLane){
        this.drive=s;s.checkedLane=true;
        s.vacating=clearDestination(this,s);
      }
      if(s.vacating?.makingWay?.() && (s.waitLane=(s.waitLane||0)+dt)<32){
        s.t-=dt;this.v=0;return .25;
      }
      if (!s.legsDone && !s.straight && !s.work && !s.lane && !s.pass && !s.rev && !s.touch && !s.giveWay && !s.hold) { const L = legsFor(this, s); if (L) { if(s.legSearch)s.t-=dt;this.steps.unshift(...L); return 0.35; } }
      this.drive = s;
      if ((s.must || s.goalT) && !s.detour) {
        // getting no nearer the work (boxed in by machines standing round it): after a while stop trying, calmly
        const G = s.goalT || (s.goalT = s.rear ? { x: s.rear.x, z: s.rear.z } : { x: s.x, z: s.z });
        const gd = this.trailer && s.rear ? this.rearError(s.rear) : Math.hypot(this.root.position.x - G.x, this.root.position.z - G.z);
        if (this.trailer && (s.route && this.v || s.search) || s.bestD === undefined || gd < s.bestD - 0.5) { s.bestD = gd; s.stall = 0; }
        else if ((s.stall = (s.stall || 0) + dt) > 25) s.done = true;
      }
      if (s.work && !s.detour) {
        // a work pass pressed against something that stays put (the crane, a parked machine), only jiggling there and
        // never stopped long enough at a time to count as blocked: stopped by it for WORK_STALL s in all, no 0.3 m nearer
        // its end meanwhile, and the pass is over (a bulldozer pressed on the crane's foot for the rest of the test)
        const wd = Math.hypot(this.root.position.x - s.x, this.root.position.z - s.z);
        if (s.wBest === undefined || wd < s.wBest - 0.3) { s.wBest = wd; s.wStall = 0; }
        else if (this.blockT > 0 && (s.wStall = (s.wStall || 0) + dt) > WORK_STALL) s.done = true;
      }
      const r = this.driveStep(dt, s);
      if (s.tool) load = Math.max(load, s.tool.call(this, dt, r, s) || 0.5);
      else load = r ? 0.6 : 0.35;
      // Never send an end dump on to the tipping animation after a
      // blocked or abandoned rear approach, even if the cab is close.
      if (this.berth && (s.done || s.arrived))this.fleet.mind.releaseBay(this);
      if (this.trailer && s.rear && (s.done || s.arrived) &&
          (!this.docked(s.rear))){
        s.done=true;s.arrived=false;
        if(s.backIn)this.backMessage='No clear approach · Allow more room';
      }
      if(s.done && !s.arrived && (s.delivery || s.alignRig)){
        this.fleet?.tell?.(s.delivery?'Cannot reach the drop safely. Load kept. Choose a clear approach.':'No room to line up the trailer. Allow more space behind the cab.',this);
        this.endJob?.();
      }
      if (s.done && !s.arrived && s.must && (s.delivery || (this.trailer && s.rear) || Math.hypot(this.root.position.x - s.x, this.root.position.z - s.z) > 1.4)) {
        // could not get to where the work is (something parked in the way): drop this job rather than work in the wrong spot
        this.steps.length = 0; this.v = 0; this.drive = null; this.reversing = false; this.slow = 1; this.kt = 0; this.kb = 0; this.kf = 0;
        return load;
      }
      if (s.arrived || s.done) { this.steps.shift(); this.v = 0; this.drive = null; this.reversing = false; this.slow = 1; this.kt = 0; this.kb = 0; this.kf = 0; }
    } else if (s.k === 'anim') {
      const k = Math.min(1, s.t / s.dur);
      load = s.fn.call(this, k, dt, s) || 0.45;
      if (s.t >= s.dur) this.steps.shift();
    } else if (s.k === 'wait') {
      if (s.t >= s.dur || (s.until && s.t > 0.5 && s.until.call(this, s))) this.steps.shift();
    } else this.steps.shift();
    return load;
  }

  // ======================= driving =======================
  // moves the machine toward the step's goal; returns the distance moved this frame (signed)
  driveStep(dt, s) {
    const pos = this.root.position, S = this.spec;
    [s.x, s.z] = this.clampXZ(s.x, s.z);
    const dx = s.x - pos.x, dz = s.z - pos.z;
    const dist = Math.hypot(dx, dz);
    const tol = s.tol ?? (S.steer === 'wheel' ? 0.3 : 0.12);
    const limit=(s.speed || S.speed) * (this.slow ?? 1) / (1 + 0.12 * payload(this, materialTypes, this.capacity));
    const speed=this.forces && !s.leg && !s.pass && !s.route ? Math.min(limit,Math.sqrt(.08+2*this.forces.brake*Math.max(0,dist-tol))) : limit;
    if (s.maxT === undefined) s.maxT = dist / Math.max(0.3, speed * 0.6) * 2.5 + 8;   // room for slow climbs
    this.v = 0; this.turn = 0;
    if (s.t > s.maxT || Math.abs(s.turned || 0) > 5.8) { s.done = true; return 0; }   // out of time, or going round in circles
    if(s.asidePath && !s.route && !s.routeDone){this.takeRoute(s,s.asidePath,speed);s.asidePath=null;}
    if (s.giveWay && s.t > (s.turnout?s.maxT:9)) { s.done = true; return 0; }   // pulling over is a short shuffle, never a long drive
    if (s.hold) {
      // waiting in a convoy line (travel.js): standing still, but still pulling over for anyone who asks
      s.t = 0; this.blockT = 0; this._spd = 0;
      const gw = this.giveWay && takeGiveWay(this);
      if (gw && !this.pullAside(gw.from, s) && !gw.asked) passGiveWay(gw.from, this);
      return 0;
    }
    // stuck behind another machine: back off a little, go round it, and give up on this leg after a few tries
    if (s.offPlan) { s.offPlan = false; if (s.route) s.route = null; }   // nudged aside by a bump: plan again from here
    if (this.blockT > 0.4) {
      this.blockT = 0;
      // nosing up to something on purpose (a loader to a truck's side) or backing off to give way: as far as it goes
      if (s.touch || s.giveWay) { s.arrived = true; this.kb = 0; return 0; }
      // a machine standing about with nothing to do (awake, asleep or parked): it is radioed, moves aside, and this
      // one waits for it (while it wakes and drives clear, that wait is not counted as another try)
      if ((s.asks || 0) < 14) {
        const a = askAside(this, this.blocker);
        if (a) { if (a !== 2) s.asks = (s.asks || 0) + 1; s.maxT += 0.5; return 0; }
        s.asks = (s.asks || 0) + 1;
      }
      // nose to nose with a machine on its way somewhere: the lesser claim pulls aside, the other waits a little for it
      const so = (s.standoffs = (s.standoffs || 0) + 1) < 10 ? standoff(this, this.blocker) : 0;
      if (so > 0) { if (this.pullAside(this.blocker, s)) return 0; passGiveWay(this.blocker, this); return 0; }
      if (so < 0) return 0;
      // the spot itself taken (our body there would stand on what stopped us), not just something on the way to it
      const occupied = takenBy(this, this.blocker, s.x, s.z, s.face);
      // a machine only passing over the spot: wait for it (a while) instead of giving the spot up
      if (occupied && !settled(this.blocker) && (s.waits = (s.waits || 0) + 1) < 20) return 0;
      s.blocks = (s.blocks || 0) + 1;
      if (occupied || s.blocks > (s.detour ? 3 : 7)) { s.done = true; this.kb = 0; return 0; }
      if (S.steer === 'wheel') {
        // wriggle free: the short move (ahead or back, straight or on full lock) that is open and gets nearest the goal
        if((this.trailer||s.parking) && !s.noRoute && s.blocks<=4){
          s.route=s.search=null;s.routeDone=false;this.kf=this.kt=0;return 0;
        }
        if(s.parking){s.done=true;this.fleet?.tell?.('Clear the parking approach.',this);return 0;}
        this.esc = this.escape(s);
        if (!this.esc) { s.done = true; return 0; }
        this.kt = 0; this.kf = 1.1;
        // working as it goes but stopped twice: plan a way round instead of steering straight back into it
        if (s.work && s.blocks >= 2) s.workRoute = true;
        // a planned route: plan again from wherever the wriggle leaves us, round whatever was in the way
        if (this.routeWanted(s)) { s.route = null; return 0; }
      }
      if (!s.detour && (s.detours || 0) < 2 && s.blocks >= 2 && this.blocker) {
        s.detours = (s.detours || 0) + 1;
        const w = this.detourPoint(this.blocker, s);
        if (w) { this.steps.unshift({ k: 'drive', x: w[0], z: w[1], detour: true, tol: 0.7, maxT: 9, ignore: s.ignore }); return 0; }
      }
    }

    if(s.shuttle && s.route && S.steer!=='wheel'){
      const move=this.followRoute(dt,s,speed);
      if(move!==undefined)return move;
    }
    if (S.steer !== 'wheel') {
      if (dist < tol) {
        if (s.face !== undefined) {
          const e = wrapAngle(s.face - this.heading);
          if (Math.abs(e) > 0.04) { this.turnBy(Math.sign(e) * Math.min(Math.abs(e), dt * S.turnRate), s); return 0; }
        }
        s.arrived = true; return 0;
      }
      let want = Math.atan2(dx, dz), dir = 1;
      if(s.rev)dir=-1;
      else if(!s.work&&!s.pass&&!s.leg){
        dir=s.gear??=travelGear(this.operator,S,dist,Math.abs(wrapAngle(want-this.heading)),
          s.face==null?null:wrapAngle(s.face-want),burden(this));
      }
      if(dir<0)want+=Math.PI;
      const e = wrapAngle(want - this.heading);
      if (Math.abs(e) > 0.12) { this.turnBy(Math.sign(e) * Math.min(Math.abs(e), dt * S.turnRate), s); return 0; }
      const v = Math.min(dist, dt * Math.min(speed, 0.35 + dist * 1.6));
      return this.moveBy(v * dir, e * Math.min(1, dt * 4), s);
    }

    // wheeled: pure pursuit with a turning radius, backing up (with opposite lock) when the goal is too tight
    const R = S.turnR;
    if (this.kf > 0 && this.esc) {
      this.kf -= dt;
      const v = dt * speed * 0.6 * this.esc[0];
      return this.moveBy(v, v * this.esc[1] / R, s, v < 0);
    }
    if (this.routeWanted(s)) {
      const r = this.followRoute(dt, s, speed);
      if (r !== undefined) return r;
    }
    const h = this.heading, fx = Math.sin(h), fz = Math.cos(h), rx = Math.cos(h), rz = -Math.sin(h);
    let gx = dx, gz = dz, line = false;
    if (s.face !== undefined && !s.rev) {
      // must end up facing a set way (a loader lining its bucket up on the tapped spot, or a Move waypoint with facing):
      // follow the line into the goal, chasing a point a little way along it, so the wheels come in straight
      const ux = Math.sin(s.face), uz = Math.cos(s.face);
      const along = -(dx * ux + dz * uz), lat = -(dx * uz - dz * ux);
      const he = wrapAngle(s.face - h);
      const faceTol = s.must ? 0.22 : 0.30;
      const latTol = s.must ? 0.35 : Math.max(0.35, tol * 0.85);
      if (((along > -0.15 && Math.abs(lat) < latTol) || (!s.must && dist < tol)) && Math.abs(he) < faceTol) { s.arrived = true; return 0; }
      if (!s.must && (s.shuffles || 0) >= 3 && dist < Math.max(1.5, tol * 3) && Math.abs(he) < 0.45) { s.arrived = true; return 0; }
      if (along > -0.1 || (along > -1.2 && Math.abs(he) > 0.9)) {
        // overshot, or right on top of it facing the wrong way: re-plan a 3-point turn if possible, else back off along the line
        s.redo = (s.redo || 0) + 1; s.maxT += 12;
        if (s.redo > 3) { s.arrived = true; return 0; }
        if (Math.abs(he) > 0.9 && !s.noRoute && (s.routeTries || 0) < 4 && s.routeDone) {
          s.routeDone = false; s.route = null;
          return 0;
        }
        const back = R * 1.2 + 1.5;
        const [bx, bz] = this.clampXZ(s.x - ux * back, s.z - uz * back);
        this.steps.unshift({ k: 'drive', x: bx, z: bz, rev: true, tol: 0.5, maxT: 10, ignore: s.ignore });
        return 0;
      }
      const ca = along + R * 0.9 + Math.abs(lat) * 0.8;   // the chased point runs on past the goal, so the wheels straighten up on arrival
      gx = s.x + ux * ca - pos.x; gz = s.z + uz * ca - pos.z;
      line = true;
    } else if (dist < tol) { s.arrived = true; return 0; }
    // a leg of a ground route: follow the leg's line (from where the leg began to its end), chasing a point a few metres
    // along it, rather than steering one long arc at the far end (that swung a truck metres wide of the line, round the
    // very things the route went round). Row 70 route-following, Lane U.
    if (s.leg && !line && !s.rev) {
      if (s.lx0 === undefined) { s.lx0 = pos.x; s.lz0 = pos.z; }
      const ux = s.x - s.lx0, uz = s.z - s.lz0, len = Math.hypot(ux, uz);
      if (len > 1) {
        const look = Math.max(3, R * 1.5), at = ((pos.x - s.lx0) * ux + (pos.z - s.lz0) * uz) / len + look;
        if (at < len) { gx = s.lx0 + ux / len * at - pos.x; gz = s.lz0 + uz / len * at - pos.z; }
      }
    }
    let lz = gx * fx + gz * fz, lx = gx * rx + gz * rz;
    // a leg of a ground route is a point to pass, not a spot to park on: once it is beside or behind within a turn's
    // reach the leg is done (no backing and filling to touch it); the next leg or the trip's own step takes over
    if (s.leg && dist < R * 2 && (lz < 0.5 || 2 * Math.abs(lx) * R > 0.94 * (lx * lx + lz * lz))) { s.arrived = true; return 0; }
    // the last metre after a planned route (or with none to be had): a driver stops near enough rather than shuffling
    // to and fro to touch the spot. Each to-and-fro counts (s.shuffles); after the second, near enough is there.
    if (!line && !s.must && (s.shuffles || 0) >= 2 && dist < Math.max(1.2, tol * 2.5)) { s.arrived = true; return 0; }
    // a backing leg whose goal is well in front (an earlier leg was cut short): just drive to it
    if (s.rev && lz > 1.0 && Math.abs(lx) < lz) s.rev = false;
    const dir = s.rev ? -1 : 1;
    const pz = dir*(S.pivot||0);
    if (s.rev) { lz = -lz; lx = -lx; }
    const ax = lx, az = lz - pz;
    const inCircle = 2 * Math.abs(ax) * R > 0.94 * (ax * ax + az * az);   // needs a tighter turn than the steering allows
    if (this.kf > 0 && this.esc) {
      this.kf -= dt;
      const v = dt * speed * 0.6 * this.esc[0];
      return this.moveBy(v, v * this.esc[1] / R, s, v < 0);
    }
    // nearly there and roughly lined up: roll on until level with the goal rather than circling round it
    if (!line && dist < 1.7 && Math.abs(lx) < 0.75 && lz > -0.1 && this.kt <= 0) {
      if (lz < 0.08) { s.arrived = true; return 0; }
      const v = Math.min(lz, dt * Math.min(speed, 0.35 + dist * 1.4));
      return this.moveBy(v * dir, v * clamp(2 * lx / Math.max(2.5, lx * lx + lz * lz), -0.5 / R, 0.5 / R), s);
    }
    const tight = inCircle || (az < 0 && dist < R * 2.2);
    // the planned route already driven (the planner did its best) and near: it would take backing and filling to touch it
    if (this.kt <= 0 && tight && !line && !s.must && s.routeDone && dist < Math.max(2.5, tol * 2)) { s.arrived = true; return 0; }
    if (this.kt <= 0 && tight && dist > tol * 1.5) { this.kt = 2.2; s.shuffles = (s.shuffles || 0) + 1; }
    if (this.kt > 0) {
      this.kt -= dt;
      if (az > 0.3 && Math.abs(ax) < az * 0.9 && !inCircle) this.kt = 0;
      else {
        const v = dt * speed * 0.7;
        const kap = -Math.sign(ax || 1) / R;
        return this.moveBy(-v * dir, -v * kap, s, true);
      }
    }
    const look = Math.max(ax * ax + az * az, (Math.abs(pz) + 0.9) ** 2, 0.5);
    const kap = az < -0.2 ? Math.sign(ax || 1) / R : clamp(2 * ax / look, -1 / R, 1 / R);
    const v = Math.min(dist, dt * Math.min(speed, 0.35 + dist * 1.4));
    return this.moveBy(v * dir, v * kap, s);
  }

  // rotate in place (crawlers and skid steers)
  turnBy(dh, s) {
    dh *= this.turnGrip;
    if(this.operator?.halfGauge && this.dt>0)dh*=trackScale(this.operator,this.spec,0,dh,this.dt,burden(this));   // turning on the spot: the going counts, pulling away does not
    if (this.collides(this.root.position.x, this.root.position.z, this.heading + dh)) { this.blockT += this.dt; return; }
    this.blockT = 0;
    this.heading = wrapAngle(this.heading + dh);
    this.turn = dh;
    movedNow(this);
    this.travelTurn(dh);
  }

  // move d along the heading (negative = backward) while turning by dh
  moveBy(d, dh, s, backing = false, cruise = 0) {
    this.holdReason='';
    d*=this.grip;dh*=this.grip;
    // The trailer controller already applies its gear, load and steering limits.
    if(this.operator && !this.trailer && this.dt>0 && Math.abs(d)>1e-9){
      const op=this.operator,load=burden(this);
      const scale=op.halfGauge ? trackScale(op,this.spec,d,dh,this.dt,load)
        : Math.min(1,arcSpeed(op,this.spec,Math.sign(d),dh/d,load)*this.dt/Math.abs(d));
      d*=scale;dh*=scale;
    }
    // Don't run past a steering or gear change on particularly firm ground.
    const planned=s?.route?.[s.ri];
    if(planned && Number.isFinite(s.rd) && !this.trailer && Math.abs(d)>1e-9){
      const scale=Math.min(1,Math.max(0,Math.abs(planned.d)-s.rd)/Math.abs(d));
      d*=scale;dh*=scale;
    }
    // look ahead first (contact.js): slow for whatever is in the way, and give way to a machine with a better claim
    const k = traffic(this, d, dh, this.dt);
    const gw = this.giveWay && takeGiveWay(this);
    if (gw && s?.managed) {
      // Dispatch owns the route. Report the blockage instead of injecting
      // an unscheduled drive into the ordinary job queue.
      this.v = this.turn = this._spd = 0;
      this.blocker = gw.from;
      this.blockT += this.dt;
      return 0;
    }
    if (gw && !(s && s.giveWay)) {
      // face to face with a machine that goes first: pull over beside its way and let it by, then carry on
      this.v = 0; this.turn = 0; this._spd = 0;
      if (this.pullAside(gw.from, s)) return 0;
      // nowhere to pull over to: ask the other to (once), else back off a little and come again
      if (!gw.asked) passGiveWay(gw.from, this);
      else {
        const b = backOff(this, gw.dir);
        if (b) { this.steps.unshift({ k: 'drive', x: b[0], z: b[1], rev: gw.dir > 0, tol: 0.25, maxT: 5, noRoute: true, giveWay: true }); if (s) s.route = null; }
      }
      return 0;
    }
    // never into a swinging excavator's reach: stop at the edge until it holds its swing (foreman.js)
    if (k <= 0 || (this.fleet.foreman && this.fleet.foreman.swingGate(this, d, dh) <= 0)) {
      this.blocker=k<=0?this._ahead?.who||this.waitFor:null;
      if(k>0)this.holdReason='Waiting for excavator swing';
      this.v = 0; this.turn = 0; this._spd = 0;
      return 0;
    }
    const factor=trafficScale(k,d,cruise*this.grip);
    d *= factor; dh *= factor;
    const pos = this.root.position;
    // A gear change reverses travel, not the position of the axle.
    const pivot=this.spec.pivot || 0;
    const next=advanceChassis(pos.x,pos.z,this.heading,d,dh,pivot,this._proposal??={});
    const nh=next.heading;
    const [nx,nz]=this.clampXZ(next.x,next.z);
    this.lastTry = d;
    if (this.collides(nx, nz, nh)) {
      // stopped by something: a soft bump if it came in at a fair speed (contact.js), then the blocked logic takes over
      if (this.blockT === 0) bump(this, this.blocker, this._spd);
      this.blockT += this.dt; this.v = 0; this._spd = 0;
      return 0;
    }
    this.blockT = 0; this.blocker = null;
    if (s) s.turned = (s.turned || 0) + dh;
    const moved = Math.hypot(nx - pos.x, nz - pos.z) * Math.sign(d);
    this._spd = Math.abs(moved) / (this.dt || 1 / 60);
    movedNow(this);
    pos.x = nx; pos.z = nz;
    this.heading = wrapAngle(nh);
    this.axleTravel=d;
    this.v = moved;
    this.turn = dh;
    this.reversing = d < 0;
    if (Math.abs(d) > 1e-5) this.kappa = dh / d;
    this.travel += moved * (1 + this.slip * 1.5);   // spinning wheels turn faster than the machine goes
    this.trackMove(moved, dh);
    this.afterMove(Math.abs(moved), backing);
    return moved;
  }

  // giving way to o (contact.js sideStep): pull over beside its way, wait there until it has gone by (or a while),
  // then carry on with the step `s`, planned afresh from wherever this leaves us
  pullAside(o, s) {
    const q = o && sideStep(this, o);
    if (!q) return false;
    this.steps.unshift(
      { k: 'drive', x: q[0], z: q[1], tol: 0.3, maxT: 10, giveWay: true, asidePath:q[5], turnout:!!q[5] },
      { k: 'wait', dur: 9, until() { return clearOf(this, o, q[2], q[3]); } });
    if (s && s.k === 'drive') { s.routeDone=false;s.route = null; s.search = null; s.bestD = undefined; s.stall = 0; s.blocks = 0; }
    this.kt = 0; this.kf = 0;
    return true;
  }
  // standing about with nothing to do and in o's way: move aside for it (contact.js askAside, o radios first). Asleep
  // (or parked) it wakes up for it, drives clear and dozes off again there a moment later, unless an order comes first
  // (this.napAfter remembers it was asleep, and whether it was parked).
  makeWay(o) {
    const dozing = this.state === 'asleep' || this.state === 'sleeping';
    if (this.target || this.steps.length || this.orders.length || this.job || this.helping || this.atHelper || this.pendingArea) return false;
    if (!dozing && this.state !== 'ready') return false;
    if (!dozing && this.parkWanted && !this.napAfter) return false;   // on its way home to park
    if (this.fleet.travel && this.fleet.travel.driving && this.fleet.travel.driving(this)) return false;
    const q = sideStep(this, o, true);
    if (!q) return false;
    this.steps = [{ k: 'drive', x: q[0], z: q[1], rev: !!q[4], tol: 0.5, maxT: 12, giveWay: true, aside: true, asidePath:q[5], turnout:!!q[5] }];
    this._asideFrom = o;   // contact.js blocked: it may graze o a little while it gets out of o's way
    this.idle = 0; this.t = 0;
    if (dozing) {
      if (!this.napAfter) this.napAfter = { parked: this.parked, parkWanted: this.parkWanted };
      this.parked = false; this.parkWanted = false;
      this.wake();
    } else this.state = 'driving';
    return true;
  }
  // still getting out of the way (waking for it, or driving aside): contact.js lets the one that asked wait for it
  makingWay() { return !!(this.steps[0] && this.steps[0].aside) && (this.state === 'waking' || this.state === 'driving'); }
  // back to sleep where it moved aside to (parked again if it was parked)
  napAgain() {
    const n = this.napAfter;
    this.napAfter = null;
    if (!n) return;
    this.parkWanted = n.parkWanted;
    this.sleep();
  }

  // row 87: a hauler coming to be loaded by digger o (its job's mate, or o's haul truck): it backs in to the loading spot
  // at the edge of the swing (o swings round it), so the room kept from a digger it only drives past is not kept from o
  loadsAt(o) { return !!((this.job && this.job.mate === o) || o.haulMate === this || o.helping === this || this.helping === o); }
  // footprint test against every other machine, the crane's footing and the big props (contact.js): a move may not
  // press deeper in; turning on the spot beside something and moves that ease off always may. Bodies never pass
  // through each other, so `ignore` (kept for callers) no longer lets one machine drive into another.
  collides(nx, nz, nh) {
    if (blocked(this, nx, nz, nh)) return true;
    // row 87: nor into the circle an excavator's house sweeps as it turns (its counterweight's corners stand 2.1 m out,
    // past the body circles contact.js gives it): a truck backing in to be loaded stops at the edge of the swing
    // instead of nosing its corner in under the house ("the truck sits too close and is hit by the excavator"), with
    // HOUSE_CLEAR to spare (its body and bed overhang its box a little, and the curled-in arm hangs 2.3 m out)
    const F = this.fleet;
    if (!F || !this.spec || !this.spec.halfSize) return false;
    const p = this.root.position;
    for (const o of F) {
      if (o.carrier || o === this || o.kind !== 'excavator' || !o.root || typeof o.houseRadius !== 'function') continue;
      const q = o.root.position;
      if (Math.abs(q.x - nx) > 7 || Math.abs(q.z - nz) > 7) continue;
      const R = o.houseRadius() + (this.loadsAt(o) || !o.swinging() ? 0 : HOUSE_CLEAR);
      const next = this.intoDisc(q.x, q.z, R, nx, nz, nh);
      if (next > 0.01 && next > this.intoDisc(q.x, q.z, R, p.x, p.z, this.heading || 0) + 1e-5) { this.blocker = o; return true; }
    }
    return false;
  }
  // how far a disc (cx, cz, r) reaches into this machine's box (spec.halfSize, boxOffset) if it stood at (x, z, h)
  intoDisc(cx, cz, r, x, z, h) {
    const hs = this.spec.halfSize, oz = (this.spec.boxOffset && this.spec.boxOffset.z) || 0;
    const s = Math.sin(h), c = Math.cos(h), dx = cx - x, dz = cz - z;
    const lx = dx * c - dz * s, lz = dx * s + dz * c - oz;
    const ex = Math.max(0, Math.abs(lx) - hs.x), ez = Math.max(0, Math.abs(lz) - hs.z);
    return r - Math.hypot(ex, ez);
  }

  // wheeled drives to a spot plan a route first (forward and reverse arcs, three-point turns), then drive it
  routeWanted(s) {
    if (this.spec.steer !== 'wheel' || s.noRoute || s.routeDone || s.detour || (s.rev && !s.rear)) return false;
    if (s.work && s.workRoute === undefined) {
      // working as it goes (rolling, spraying, grading): just steer there, unless the spot is behind or too tight to reach
      const [lx, lz] = this.toLocal(s.x, s.z), R = this.spec.turnR, az = lz - (this.spec.pivot || 0);
      s.workRoute = lz < 0.5 || 2 * Math.abs(lx) * R > 0.94 * (lx * lx + az * az);
    }
    return !s.work || s.workRoute;
  }
  routeGoal(s) {
    if (s.parking) return {x:s.x,z:s.z,face:s.face,tol:.15,parking:true};
    if (s.rear) return { rear: s.rear, tol: 0.32 };
    if (s.face !== undefined) {
      // a spot just short of the line into the goal, already lined up; the line-following below brings it in straight
      const st = 1.5, ux = Math.sin(s.face), uz = Math.cos(s.face);
      const [x, z] = this.clampXZ(s.x - ux * st, s.z - uz * st);
      return { x, z, face: s.face, tol: 0.4 };
    }
    return { x: s.x, z: s.z, tol: Math.max(0.3, s.tol ?? 0.3) };
  }
  followRoute(dt, s, speed) {
    const pos = this.root.position;
    if(!s.route && this.berth)this.fleet.mind.releaseBay(this);
    if (!s.route && s.search) {
      // still thinking it over (a long plan runs a slice per frame): stand still meanwhile
      const r = this.fleet?.mind?.plan(this,s) ?? s.search.next();
      if (!r.done) {s.t-=dt;return 0;}
      s.search = null;
      return this.takeRoute(s, r.value, speed);
    }
    if (!s.route) {
      s.routeTries = (s.routeTries || 0) + 1;
      if ((s.parking || this.trailer) && s.routeTries>5){s.done=true;return 0;}
      if (s.routeTries > 5) { s.noRoute = true; return s.rear ? this.rearFallback(s) : undefined; }
      const goal = this.routeGoal(s);
      if (s.rear) {
        const r = s.rear;
        if (this.trailer ? this.docked(r) : this.rearError(r)<.45) { s.arrived = true; return 0; }
      } else if (Math.hypot(pos.x - goal.x, pos.z - goal.z) < goal.tol && (goal.face === undefined || Math.abs(wrapAngle(goal.face - this.heading)) < (s.parking?.052:.3))) {
        if(s.parking){s.arrived=true;return 0;}
        s.routeDone = true; return undefined;
      }
      s.search = routeSearch(this, goal, { lim: LIM, ignore: s.ignore, partial: true, cooperate:(this.target?.go || s.delivery || s.segment) && !s.giveWay && !s.backIn && s.routeTries<=2, sliceMs:.65 });
      const r = this.fleet?.mind?.plan(this,s) ?? s.search.next();
      if (!r.done) { s.maxT = (s.maxT || 0) + 1; return 0; }
      s.search = null;
      const out = this.takeRoute(s, r.value, speed);
      if (out !== 0 || !s.route) return out;
    }
    if(s.route.blockers){
      // A driver can roll toward a distant turn while the crew clears it.
      // A booked docking manoeuvre waits before reserving the whole bay.
      if(s.rear && s.route.blockers.some(o=>o.makingWay?.()) && (s.laneWait=(s.laneWait||0)+dt)<38){
        s.t-=dt;s.stall=0;return 0;
      }
      s.route.blockers=null;
    }
    if(this.trailer && s.rear && this.fleet.mind?.book && !this.fleet.mind.book(this,s,dt)){
      s.t-=dt;s.stall=0;return 0;
    }
    const rt = s.route, mv = rt[s.ri];
    if (!mv) {
      if(this.berth)this.fleet.mind.releaseBay(this);
      s.route = null;
      if (s.rear) {
        const r = s.rear;
        const e = this.rearError(r);
        if (this.trailer ? this.docked(r) : e<.5) { s.arrived = true; return 0; }
        if ((s.routeTries || 0) >= 3) { if(this.trailer||s.delivery)s.done=true;else s.arrived=true;return 0; }
        return 0;   // not quite there (part of the way, or pushed off line): plan again from here
      }
      if(s.parking){
        if(Math.hypot(pos.x-s.x,pos.z-s.z)<.18 && Math.abs(wrapAngle(s.face-this.heading))<.06)s.arrived=true;
        else if(s.routeTries>=3){s.done=true;this.fleet?.tell?.('Parking path blocked. Clear the approach.',this);}
        return 0;
      }
      if(this.trailer && !rt.found && s.routeTries>=3){s.done=true;return 0;}
      if (rt.found || (s.routeTries || 0) >= 3) s.routeDone = true;
      return s.routeDone ? undefined : 0;
    }
    if(this.trailer){
      // Transfer steering lock while stopped at a tight steering reversal.
      // Actual curvature and the front wheel pose must agree when rolling.
      s.wheelTarget=mv.k;
      if(s.shiftUntil>s.t){s.driveRate=0;return 0;}
      if(s.ri!==s.steered && this.steerAxle!=null && Math.abs(mv.k-this.steerAxle)>.012){
        s.driveRate=0;return 0;
      }
      s.steered=s.ri;
    }else if(s.shiftUntil>s.t)return 0;
    const dir = Math.sign(mv.d), rem = Math.abs(mv.d) - s.rd;
    // ease off toward a change of direction or the end
    let runLeft = rem;
    for (let j = s.ri + 1; j < rt.length && Math.sign(rt[j].d) === dir; j++) runLeft += Math.abs(rt[j].d);
    let requested=dt*Math.min(speed,.3+runLeft*1.3);
    if(!this.trailer&&this.operator)requested=Math.min(requested,dt*plannedSpeed(this,s,runLeft));
    // A rig has its own reverse ratio, acceleration and axle stopping
    // distance. Feed the speed limit to it once, without a second gear cut.
    if(s.shuttle){
      // A loaded bucket must ease off the pile instead of jumping from
      // zero to cruise speed in one tick.
      const shift=s.ri>0 && !s.rd && dir*rt[s.ri-1].d<0;
      const launch=this.operator.brake*(1-.22*burden(this));
      requested=Math.min(requested,dt*((shift?0:s.driveRate||0)+dt*launch));
    }
    if(this.trailer)requested=dt*speed;
    // Articulated rigs cap the distance after payload and grip reductions.
    const v = this.trailer ? requested : Math.min(rem,requested);
    const moved = this.moveBy(dir * v, dir * v * mv.k, s, dir < 0);
    if(s.shuttle)s.driveRate=moved ? Math.abs(this.axleTravel)/Math.max(.001,dt*this.grip) : 0;
    if (moved === 0 && v > 1e-6) return 0;   // something in the way: the blocked logic above deals with it
    s.rd += Math.abs(this.axleTravel);
    if (s.rd >= Math.abs(mv.d) - 1e-4) {
      s.ri++; s.rd = 0;
      if(rt[s.ri] && Math.sign(rt[s.ri].d)!==dir)
        s.shiftUntil=s.t+(this.spec.backing?.shift??(this.operator?.job==='shuttle'?.21:.38));
      // pushed off the plan (a bump, the edge, grip): plan again from here
      if (Math.hypot(pos.x - mv.x, pos.z - mv.z) > 0.45 || Math.abs(wrapAngle(mv.h - this.heading)) > 0.3 ||
          (this.trailer && Math.abs(wrapAngle(this.heading-this.towAngle-mv.bend))>.1)) s.route = null;
    }
    return moved;
  }
  takeRoute(s, route, speed) {
    if(!route && s.parking){s.done=true;this.fleet?.tell?.('Parking path blocked. Clear the approach.',this);return 0;}
    if (!route && this.trailer && (!s.trip || s.segment)){
      s.done=true;
      if(!s.rear)this.fleet?.tell?.('Route blocked. Give the trailer more turning room.',this);
      return 0;
    }
    if (!route) { s.noRoute = true; return s.rear ? this.rearFallback(s) : undefined; }
    if(route.blockers){
      this._swept=route.swept;
      try{
        for(const o of route.blockers)askAside(this,o);
      }finally{this._swept=null;route.swept=null;}
      s.laneWait=0;
    }
    s.route = route; s.ri = 0; s.rd = 0; s.turned = 0;
    let len = 0;
    for (const mv of route) len += Math.abs(mv.d);
    // pulling over the long way round (boxed in): rather stay put and wait
    if (s.giveWay && !s.turnout && len > 8) { s.route = null; s.done = true; return 0; }
    s.maxT = Math.max(s.maxT || 0, s.t + len / Math.max(0.3, speed * 0.45) + 8);
    if(this.trailer){
      s.steered=-1;s.driveRate=0;s.initialPose={x:this.root.position.x,z:this.root.position.z,h:this.heading};
      const mass=this.trailer.weight||0;
      const duration=route.reduce((a,v)=>a+Math.abs(v.d)*(v.d<0?3.5:1.6),0);
      const stops=route.reduce((n,a,i)=>n+Number(i===0||a.d*route[i-1].d<0||Math.abs(a.k-route[i-1].k)>.012),0);
      s.maxT=Math.max(s.maxT,s.t+duration*(1+.095*mass)/Math.max(.3,speed)+10+stops*2.8);
    }
    if (s.rear && route.found) { const e = route[route.length - 1]; s.x = e.x; s.z = e.z; }
    return 0;
  }
  // no route found: the old way, drive past and back up
  rearFallback(s) {
    if(this.trailer||s.delivery){s.done=true;return 0;}
    const r = s.rear;
    this.steps.shift();
    const { rear, route, ri, rd, routeTries, noRoute, search, t, maxT, turned, k, x, z, rev, tol, must, ...extra } = s;
    this.steps.unshift(...this.approachRearOld({ x: r.x, z: r.z }, r.reach, extra));
    return 0;
  }

  escape(s) {
    const pos = this.root.position, R = this.spec.turnR, len = 0.8;
    let best = null, bs = Infinity;
    for (const d of [1, -1]) for (const k of [0, 1, -1]) {
      const dh = d * len * k / R, mh = this.heading + dh / 2;
      const nx = pos.x + Math.sin(mh) * d * len, nz = pos.z + Math.cos(mh) * d * len;
      if (this.collides(nx, nz, this.heading + dh, s.ignore)) continue;
      const sc = Math.hypot(s.x - nx, s.z - nz) + (d < 0 ? 0.25 : 0) + simDice() * 0.3;
      if (sc < bs) { bs = sc; best = [d, k]; }
    }
    return best;
  }

  detourPoint(o, s) {
    const pos = this.root.position, op = o.root.position;
    const bx = pos.x - op.x, bz = pos.z - op.z, d = Math.hypot(bx, bz) || 1;
    const off = (o.radius ?? 1.9) + this.radius * 0.8 + 0.8;
    // the leg there must clear the obstacle with our widest part (a low bucket too): when close, the point swings
    // round toward our side until the straight line to it clears; too close for any line to clear, back away first
    let side = 0;
    for (const f of this._feet || []) side = Math.max(side, Math.abs(f[2]) + f[1]);
    const C = (o.radius ?? 1.9) + (side || this.radius * 0.6) + 0.15;
    if (d < C + 0.05) {
      const wx = clamp(pos.x + bx / d * 1.8, -LIM, LIM), wz = clamp(pos.z + bz / d * 1.8, -LIM, LIM);
      return [wx, wz];
    }
    const a0 = Math.atan2(bx, bz);
    let best = null, bd = Infinity;
    for (const sd of [1, -1]) {
      let wx = 0, wz = 0;
      for (let th = Math.PI / 2; th > 0.2; th -= 0.15) {
        const a = a0 + sd * th;
        wx = op.x + Math.sin(a) * off; wz = op.z + Math.cos(a) * off;
        const lx = wx - pos.x, lz = wz - pos.z, t = clamp(-(bx * lx + bz * lz) / (lx * lx + lz * lz || 1), 0, 1);
        if (Math.hypot(bx + lx * t, bz + lz * t) >= C) break;
      }
      if (Math.abs(wx) > LIM || Math.abs(wz) > LIM) continue;
      let c = Math.hypot(wx - pos.x, wz - pos.z) + Math.hypot(s.x - wx, s.z - wz);
      if (overlapAt(this, wx, wz, Math.atan2(wx - pos.x, wz - pos.z), 0.1) > 0) c += 40;   // that side is taken too
      if (c < bd) { bd = c; best = [wx, wz]; }
    }
    return best;
  }

  travelTurn(dh) {
    const w = this.spec.foot.w;
    this.trackMove(0, dh);
    this.afterMove(Math.abs(dh) * w, false);
  }
  trackMove() {}

  // heavy tyres on soft ground cut ruts along the rear wheel lines (the rear wheels carry the load): grooves with the
  // sand pushed up beside them, deeper the heavier the machine and the softer the ground (none on firm ground)
  cutRuts(dist, pr) {
    if ((this.rutAcc += dist) < 0.3) return;
    this.rutAcc = 0;
    if (!this.rutLine) {
      let zr = 0, xr = 0;
      for (const [x, z] of pr.at) { zr = Math.min(zr, z); xr = Math.max(xr, Math.abs(x)); }
      this.rutLine = { z: zr, x: xr, r: pr.w * 0.5 };
    }
    const L = this.rutLine, p = this.root.position, h = this.heading, depth = Math.min(.052,this.heft.rutDepth*(this.forces?.rut||1));
    const fx = Math.sin(h), fz = Math.cos(h), rx = Math.cos(h) * L.x, rz = -Math.sin(h) * L.x;
    const cx = p.x + fx * L.z, cz = p.z + fz * L.z, o = this.rutAt || (this.rutAt = [0, 0, 0, 0, 0]);
    if (o[4] && depth >= 0.004) {
      rut(this.sand, o[0], o[1], cx + rx, cz + rz, L.r, depth);
      rut(this.sand, o[2], o[3], cx - rx, cz - rz, L.r, depth);
    }
    o[0] = cx + rx; o[1] = cz + rz; o[2] = cx - rx; o[3] = cz - rz; o[4] = 1;
  }

  // prints, pressed sand and a little dust after any movement
  afterMove(dist, backing) {
    const S = this.spec, p = this.root.position, h = this.heading;
    const fx = Math.sin(h), fz = Math.cos(h), rx = Math.cos(h), rz = -Math.sin(h);
    this.fleet?.environment?.traffic(this,dist);
    this.printAcc += dist;
    const pr = S.prints, H = this.heft;
    if (pr && this.terrain) {
      const a = pr.a * H.mark;   // heavier, softer: deeper, darker prints
      while (this.printAcc > pr.pitch) {
        this.printAcc -= pr.pitch;
        for (const [px, pz] of pr.at) {
          const x = p.x + fx * pz + rx * px, z = p.z + fz * pz + rz * px;
          if (this.sand.inside(x, z, 0.2)) this.terrain.stamp(x, z, h, pr.w, pr.l, a);
        }
      }
    } else if (this.printAcc > 1) this.printAcc = 0;
    // tracks and tyres press the sand a little (volume kept, height evened)
    this.pressAcc += dist;
    if (S.press && this.pressAcc > 0.12) {
      this.pressAcc = 0;
      const ks = clamp(0.6 + 0.4 * (this.forces?.pressure||H.press), 0.5, 1.4);   // a heavy machine presses harder
      for (const [px, pz, hl, hw, st] of S.press) {
        const x = p.x + fx * pz + rx * px, z = p.z + fz * pz + rz * px;
        // A contact patch passes over the same cell many times. Limit total
        // redistribution per traversal. Pressure can still increase packing.
        const settle = .024 * Math.min(1, .12 / (2 * hl));
        const axle = this.forces ? clamp(2 * (pz > 0 ? this.forces.front : this.forces.rear) / this.forces.kg, .45, 1.55) : 1;
        if (this.sand.inside(x, z, 0.5)) this.sand.flattenRect(x, z, fx, fz, hl, hw, st * ks * axle, settle);
      }
    }
    if (this.heftSpec.ruts && pr) this.cutRuts(dist, pr);
    // spinning tyres or slipping tracks throw a spray of grit (dark wet clods off wet sand) back from the drive wheels
    const f = S.foot;
    if (f && dist > 0 && this.slip > 0.15 && simDice() < this.slip * dist * 30 && this.particles.spill) {
      const back = this.v < 0 ? 1 : -1, side = simDice() < 0.5 ? 1 : -1;
      const lz = back * f.l * 0.9, lx = side * f.w;
      const x = p.x + fx * lz + rx * lx, z = p.z + fz * lz + rz * lx;
      if (this.sand.inside(x, z, 0.2)) this.particles.spill({ x, y: this.ground(x, z) + 0.12, z }, 0, Math.max(0.15, this.wet), 2 + ((this.slip * 4) | 0), 1.2 + this.slip * 2, 2.2, fx * back, fz * back);
    }
    // through water: a bow wave, drops flying and sand stirred up (and no dust off wet ground)
    if (f && dist > 0 && wade(this.sand, this.particles, p.x, p.z, h, f.l, f.w, this.v < 0 ? -dist : dist, this)) return;
    if (dist > 0 && simDice() < dist * 9) {
      const d = S.dust || [[0, -1]];
      const q = d[(simDice() * d.length) | 0];
      const dz = this.v < 0 ? -q[1] : q[1];
      const x = p.x + fx * dz + rx * q[0], z = p.z + fz * dz + rz * q[0];
      this.particles.dust({ x, y: this.ground(x, z) + 0.05, z }, 1);
    }
  }

  // ======================= update =======================
  update(dt, time) {
    settle(this.fleet, time, dt);   // once a frame for everyone: bodies that overlap are pushed apart (contact.js)
    if (this.state === 'asleep' && this.quiet) {
      // asleep costs almost nothing; still settle onto the sand if someone digs or piles under it
      // (row 83: one with springs eases down or up onto the new ground on them, a frame at a time, rather than jumping)
      if (this.easing) { this.placeOnGround(0.5); if (this.ride.settled()) this.easing = false; return true; }
      this.gcheck = (this.gcheck || 0) - dt;
      if (this.gcheck > 0) return false;
      this.gcheck = 0.5;
      const p = this.root.position, g = this.ground(p.x, p.z);
      if (this.lastG !== undefined && Math.abs(g - this.lastG) < 0.02) return false;
      this.lastG = g;
      if (this.ride) { this.easing = true; this.placeOnGround(0.5); return true; }
      this.placeOnGround(1);
      return true;
    }
    dt = Math.min(dt, 0.05);
    this.dt = dt;
    this.t += dt;
    let load = 0;
    if (this.hand && this.hand.drives(this)) load = this.hand.step(this, dt);   // driven by hand with the arrow keys (handdrive.js, row 107): its own job waits
    else switch (this.state) {
      case 'asleep':
        break;
      case 'waking':
        this.shake = Math.max(0, 1 - this.t / 1.1) * (this.t > 0.15 ? 1 : 0);
        if (this.t > 0.3 && !this.puffed) { this.puffed = true; this.puff(8, 0.32); }
        this.lights = Math.min(1, Math.max(0, (this.t - 0.4) * 3));
        load = 0.3;
        // row 92: woken by an order it pulls away at once, its start-up shake, puff and lamps finishing as it goes; woken
        // with nothing to do, or to make way for another machine, it runs through the whole start-up (a truck that made
        // way 1.5 s early dozed off where it still blocked the digger: p_exblock_truck)
        if (this.t > 1.9 || (this.t > WAKE_GO && this.orders.length)) {
          this.state = 'ready'; this.idle = 0;
          if (this.steps[0] && this.steps[0].aside) { this.state = 'driving'; this.t = 0; }   // woken to make way
          else if (this.parkWanted) this.startPark();
          else if (this.orders.length) this.nextOrder();
        }
        break;
      case 'ready':
        this.idle += dt;
        load = 0.15;
        if (this.orders.length) this.nextOrder();
        else if (this.napAfter) {
          // made way while asleep: dozes off again where it got to, unless something gave it work meanwhile
          if (this.job || this.helping || this.target || this.steps.length) this.napAfter = null;
          else if (this.idle > NAP_AFTER) this.napAgain();
        }
        else {
          this.readyTick(dt);
          if (this.state === 'ready' && this.idle > SLEEP_AFTER) this.sleep();
        }
        break;
      case 'sleeping':
        this.lights = Math.max(0, 1 - this.t / 1.2);
        if (this.t > 2.0) { this.state = 'asleep'; if (this.parkWanted) this.parked = true; }
        break;
      default: // driving, working, parking
        this.feelTraction(dt);
        load = this.runSteps(dt);
        // the engine works harder uphill, spinning, and dragging through mud or soupy sand (row 106: the drag the
        // ground puts on its wheels or tracks, ride.js, so it lugs and puffs there too, strain.js)
        if (Math.abs(this.v) > 0) load = Math.min(1, load + (this.forces?.lug||0)*.35 + Math.max(0, this.climb) * 0.8 + this.slip * 0.3 + (this.heft ? this.heft.drag : 0) * DRAG_LOAD);
        break;
    }
    const running = this.state !== 'asleep' && this.state !== 'sleeping';
    this.rpm += ((running ? load : 0) - this.rpm) * Math.min(1, dt * 2.5);
    const moving = Math.min(1, Math.abs(this.v) / (dt * this.spec.speed + 1e-6) + Math.abs(this.turn) / (dt * 2 + 1e-6) * 0.5);
    if (this.voice) {
      this.voice.setEngine(this.rpm, running);
      this.voice.setWork(running ? this.work : 0);
      const at=this.root.position;
      const surface=materialTypes[this.sand.materialAt(at.x,at.z)];
      this.voice.setMove(running ? moving : 0, surface.firm, this.wet, surface.grain,surface.name,moving?this.sand.sample(this.sand.w,at.x,at.z):0);
      this.voice.beepReverse(running && this.reversing && Math.abs(this.v) > 0);
    }
    strainStep(this, dt, load, running);   // row 101: working hard, the engine lugs and puffs (strain.js)
    plantStep(this, dt);   // a truck standing still stands on the ground it stopped on (plant.js)
    if (!running) this.work = 0;
    else if (this.state !== 'waking' && this.lights < 1) this.lights = Math.min(1, this.lights + dt * 3);   // (pulled away mid start-up)

    this.animate(dt, time);

    // a running diesel shivers; a big shake on start-up
    const sh = (running ? 0.005 : 0) + this.shake * 0.025;
    this.body.position.set((simDice() - 0.5) * sh, (simDice() - 0.5) * sh, 0);
    this.body.rotation.z = (simDice() - 0.5) * sh * 0.4;
    if (this.state !== 'waking') this.shake = Math.max(0, this.shake - dt * 1.5);

    // lamps and beacon
    // The manager's light bar and running lights use independent power.
    if (this.spec.alwaysLit) this.lights = 1;
    const beaconBusy = this.vlights.update(dt, time, running || this.spec.alwaysLit ? this.lights : 0);

    if (running && this.state !== 'waking' && simDice() < dt * (0.8 + this.rpm * 5)) this.puff(1, 0.1 + this.rpm * 0.12);
    // the load and the arms set the springs' pose; while the body still squats, dives or sloshes keep riding
    this.heftPose(dt);
    if (!this.v) this.heft.rest(dt);
    const H = this.heft, sway = this.ride && (H.swaying || H.changed(this.ride));
    const lvGo = this.levelK && Math.abs(this.levelK() - (this._lv || 0)) > 0.002;   // (row 97: legs going down or up)
    if (Math.abs(this.v) > 0 || Math.abs(this.turn) > 0 || this.state === 'waking' || this.state === 'working' || sway || lvGo || (this.ride && !this.ride.settled())) this.placeOnGround(0.5);
    else if (this.ride && (this.rideT = (this.rideT || 0) - dt) <= 0) {
      // standing still: look every quarter second whether the sand moved under it, and ride down or up if it did
      this.rideT = 0.25;
      const ps = this.root.position;
      this.ride.aim(this.groundFn, ps.x, ps.z, this.heading);
      if (!this.ride.settled()) this.placeOnGround(0.5);
    }
    if (this.state === 'asleep' && !beaconBusy && this.lights <= 0 && this.shake <= 0 && !H.swaying && (!this.ride || this.ride.settled())) this.quiet = true;
    return true;
  }

  // What the load and the arms do on the springs. The load's weight (bucket, bed, drum, tank) makes the machine
  // heavier: slower to pull away and to climb, deeper into soft ground, stiffer and lower on its springs. Where the
  // weight sits tilts it: a full dump bed squats the tail, a full bucket raised high dips the loader's nose, the backhoe
  // leans toward its swung-out hoe (its legs take most of that).
  heftPose(dt) {
    const H = this.heft, S = this.heftSpec.shift;
    let fr = payload(this, materialTypes, this.capacity), l = S ? S.at || 0 : 0, sd = 0;
    if (S) switch (this.kind) {
      case 'dumptruck': case 'mixer': {
        // the bed or drum sits over the rear wheels; tipping the bed slides the load further back
        // (row 86: a full dump bed sinks it 10 cm on its springs, the tail more than the nose; the wheels stay on the
        // ground, feelGround, so the body is seen to come down over them)
        if (this.kind === 'dumptruck') l *= 1 + (S.back || 0) * clamp(this.tilt || 0, 0, 1);
        break;
      }
      case 'watertruck': {
        // the tank empties as it sprays and fills back up while it waits
        H.fill = clamp((this.tank||0)/(this.tankCapacity||1),0,1);
        fr = H.fill;
        break;
      }
      case 'flatbed': case 'logtruck': {
        // rocks and logs on the deck (or the log truck's bunk) weigh the tail down a little
        fr = clamp(this.cargoW || 0, 0, 1);
        break;
      }
      case 'loader': case 'skidsteer': {
        // the bucket out front, carried further ahead as it rises
        const L = this.spec.L, up = clamp(((this.armA ?? L.C[0]) - L.G[0]) / (L.H[0] - L.G[0]), 0, 1.2);
        l += S.raise * up;
        break;
      }
      case 'backhoe': {
        // the hoe swung out behind (its legs, once down, take most of it)
        const p = this.pose;
        if (!p) { l = 0; break; }
        const a = Math.PI + p.swing, R = clamp(p.r / S.reach, 0.3, 1.3) * (1 - S.legs * (this.stab || 0));
        l = R * Math.cos(a); sd = R * Math.sin(a);
        break;
      }
      case 'rockbreaker': {
        // the heavy hammer, swung round and reached out past where it rests (tucked in, the counterweight balances it)
        const p = this.pose, R = p ? clamp((p.r - this.rest().r) / S.reach, 0, 1.2) : 0;
        l = R * Math.cos(p ? p.swing : 0); sd = R * Math.sin(p ? p.swing : 0);
        break;
      }
      case 'bulldozer': {
        // the heap rolling in front of the blade, as high as it stands against it
        fr = clamp((this.berm || 0) / (this.bermFull || 1), 0, 1);
        break;
      }
    }
    if(this.load>0 && this.heap){
      const c=loadCentre(this,materialTypes);
      l+=c.z/this.heap.l;sd+=c.x/this.heap.w;
    }
    shiftPose(H, S, fr, l, sd);
    if(this.transport)fr=Math.min(1.4,this.transport.weight/3.5);
    H.carry((this.heftSpec.load || 0) * fr);
  }

  puff(n, size) { this.particles.exhaust(this.exhaustTip.getWorldPosition(_w), n, size); }

  // ---------------------------------------------- approach helpers (return step lists)
  // stand so the front faces T with the reference point `reach` ahead of the machine's centre
  approachFront(T, reach, extra = {}) {
    const p = this.root.position;
    let ux = T.x - p.x, uz = T.z - p.z, d = Math.hypot(ux, uz);
    if (d < 0.05) { [ux, uz] = this.fwd(); d = 1; } else { ux /= d; uz /= d; }
    const [cx, cz] = this.clampXZ(T.x - ux * reach, T.z - uz * reach);
    const face = Math.atan2(T.x - cx, T.z - cz);
    const out = [];
    if (this.spec.steer === 'wheel') return [{ k: 'drive', x: cx, z: cz, face, must: true, ...extra }];   // the route plans any backing off
    out.push({ k: 'drive', x: cx, z: cz, face, must: true, ...extra });
    return out;
  }
  // stand so the rear faces T, `reach` behind the centre (trucks, the backhoe): drive past, then back up to it
  docked(r){
    return this.rearError(r)<.35 && (!r.cab || (Math.hypot(this.root.position.x-r.cab.x,this.root.position.z-r.cab.z)<.42 &&
      Math.abs(wrapAngle(this.heading-r.face))<.065)) && Math.abs(wrapAngle(this.heading-this.towAngle))<.21 &&
      (r.face==null||Math.abs(wrapAngle(this.towAngle-r.face))<.09);
  }
  rearError(r){
    const p=this.root.position,h=this.heading;
    if(this.trailer){
      const v=this.trailer.point(r.reach+this.spec.pivot);
      return Math.hypot(v.x-r.x,v.z-r.z);
    }
    return Math.hypot(p.x-Math.sin(h)*r.reach-r.x,p.z-Math.cos(h)*r.reach-r.z);
  }
  approachRear(T, reach, extra = {}) {
    if (this.spec.steer !== 'wheel') return this.approachRearOld(T, reach, extra);
    // planned when the step starts: which way round to come in, where to stop, and the backing in
    const [fx, fz] = this.fwd();
    const [cx, cz] = this.clampXZ(T.x + fx * reach, T.z + fz * reach);
    return [{ k: 'drive', x: cx, z: cz, rear: { x: T.x, z: T.z, reach, through:!!extra.delivery }, rev: true, tol: 0.3, must: true, ...extra }];
  }
  approachRearOld(T, reach, extra = {}) {
    const p = this.root.position;
    const [lx, lz] = this.toLocal(T.x, T.z);
    if (lz < -reach * 0.6 && Math.abs(lx) < -lz * 0.5) {
      const [fx, fz] = this.fwd();
      const [cx, cz] = this.clampXZ(T.x + fx * reach, T.z + fz * reach);
      return [{ k: 'drive', x: cx, z: cz, rev: true, tol: 0.3, must: true, ...extra }];
    }
    let ux = p.x - T.x, uz = p.z - T.z, d = Math.hypot(ux, uz);
    if (d < 0.05) { const f = this.fwd(); ux = -f[0]; uz = -f[1]; d = 1; } else { ux /= d; uz /= d; }
    // come in from the side with the most room (another machine may be parked on the straight line)
    let best = Infinity, bu = [ux, uz];
    for (const a of [0, 0.5, -0.5, 1.0, -1.0, 1.6, -1.6, 2.4, -2.4]) {
      const c = Math.cos(a), sn = Math.sin(a);
      const vx = ux * c - uz * sn, vz = ux * sn + uz * c;
      const cost = Math.abs(a) * 1.5 + this.crowd(T.x - vx * (reach + 2.8), T.z - vz * (reach + 2.8), extra.ignore) * 12
        + this.crowd(T.x - vx * reach, T.z - vz * reach, extra.ignore) * 25;
      if (cost < best) { best = cost; bu = [vx, vz]; }
    }
    [ux, uz] = bu;
    let [ax, az] = this.clampXZ(T.x - ux * (reach + 2.8), T.z - uz * (reach + 2.8));
    const [cx, cz] = this.clampXZ(T.x - ux * reach, T.z - uz * reach);
    const tries = extra.tries || 0;
    return [
      { k: 'drive', x: ax, z: az, tol: 0.45, ...extra },
      { k: 'call', fn() {
        const [qx, qz] = this.toLocal(T.x, T.z);
        if (Math.hypot(this.root.position.x - ax, this.root.position.z - az) < 1.2 || qz < -reach * 0.6 || tries >= 2)
          this.steps.unshift({ k: 'drive', x: cx, z: cz, rev: true, tol: 0.3, must: true, ...extra });
        else this.steps.unshift(...this.approachRearOld(T, reach, { ...extra, tries: tries + 1 }));
      } },
    ];
  }
  // how crowded a standing spot is: 0 when free, up to 1 per machine overlapping it, 1 more when off the sand
  crowd(x, z, ignore) {
    let c = 0;
    const [qx, qz] = this.clampXZ(x, z);
    if (Math.hypot(qx - x, qz - z) > 0.3) c += 1;
    for (const o of this.fleet) {
      if (o === this || !o.root || o === ignore) continue;
      const r = (o.radius ?? 1.9) + this.radius * 0.85;
      const d = Math.hypot(o.root.position.x - x, o.root.position.z - z);
      if (d < r) c += 1 - d / r * 0.5;
    }
    return c;
  }
  // drive straight ahead (or back) by d from wherever the machine is when the step starts
  straight(d, extra = {}) {
    return { k: 'call', fn() { const [fx, fz] = this.fwd(); const p = this.root.position; const [x, z] = this.clampXZ(p.x + fx * d, p.z + fz * d); this.steps.unshift({ k: 'drive', x, z, rev: d < 0, tol: 0.2, ...extra }); } };
  }

  // ---------------------------------------------- haulers
  findHauler(maxDist = 10, minRoom = 5) {
    let best = null, bd = maxDist;
    const p = this.root.position;
    for (const o of this.fleet) {
      if (o === this || typeof o.canReceive !== 'function' || !o.canReceive()) continue;
      if (o.capacity - o.load < minRoom) continue;
      const b = o.bedWorld();
      const d = Math.hypot(b.x - p.x, b.z - p.z);
      if (d < bd) { bd = d; best = o; }
    }
    return best;
  }
}

// a hauler near (x,z) that can take sand (for the excavator's dump step)
export function findReceiver(fleet, x, z, reach = 1.4) {
  for (const o of fleet) {
    if (typeof o.canReceive !== 'function' || !o.canReceive()) continue;
    const b = o.bedWorld();
    if (Math.hypot(b.x - x, b.z - z) < reach) return o;
  }
  return null;
}
