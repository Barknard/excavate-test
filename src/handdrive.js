import {operators,trackScale,burden} from './framework/operators.js';
// Row 107 (Eddie: "possible to let me drive any vehicle manually with the arrow keys if i have it highlighted?").
// With a machine picked, the arrow keys drive it: up forward, down back, left and right steer. Wheeled machines steer
// round their own turning circle (spec.turnR, the rear axle following, backing turns the other way as a real one does);
// tracked machines and skid steers turn on the spot (spec.turnRate) and steer as they go. Speed, pulling away, grip on
// wet or soft ground, stalling on a slope too steep, slowing for what is in the way, never into a swinging digger, and
// stopping at anything solid are the machine's own (Machine.feelTraction, moveBy and turnBy; the excavator's own
// feelTraction, traffic and blocked), so it drives by hand just as it drives itself (row 104's profiles measure the same).
//
// While it is driven, its own job waits (Machine.update and Excavator.update skip their state machine while
// `m.hand.drives(m)`). When it is put down (the X, Escape, a click on empty ground, picking another machine) or given a
// new order (a tap or a painted patch), it lets go: a job it was in the middle of starts that part again from wherever
// it now stands (its orders kept), or, moved only a little, simply carries on.
//
//   const H = new HandDrive();
//   H.take(m)          start driving m (wakes it if it was asleep: the keys work once it is up)
//   H.set(f, s)        this frame's keys: f forward (+1) or back (-1), s left (+1) or right (-1), 0 for none
//   H.release()        let go (the job carries on)
//   m.hand.drives(m)   true while m is driven and up (the machines ask this each frame)
import { blocked, traffic, bump, moved as movedNow, overlapAt, GAP } from './contact.js';

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const toward = (v, to, up, down, dt) => {
  const r = (Math.abs(to) > Math.abs(v) && Math.sign(to || 1) === Math.sign(v || to || 1)) ? up : down;
  return v < to ? Math.min(to, v + r * dt) : Math.max(to, v - r * dt);
};
// a foot on the throttle: pulls away over about half a second, eases off a little quicker
const THR_UP = 2.2, THR_DOWN = 3.5;
// the steering wheel: about a third of a second from straight to full lock, back to straight a little quicker
const STEER_UP = 3, STEER_DOWN = 4.5;
// how far (m) or how much turning (rad) makes a job start its part again from the new spot when let go
const MOVED = 1.2, TURNED = 0.6;
const EX_SPEED = 1.6, EX_TURN = 1.4;   // the excavator's own (excavator.js updateDrive)

// something solid a little way ahead (another machine, the crane's footing, a big prop) at this speed: ease off to a
// creep, as a driver would, so it comes up to it gently and stops there rather than nosing in at full speed
const LOOK_T = 0.45, LOOK_MIN = 0.25, CREEP = 0.15, BRAKE = 6;
function ahead(m, dir, v) {
  const p = m.root.position, h = m.heading, L = (LOOK_MIN + v * LOOK_T) * dir;
  return overlapAt(m, p.x + Math.sin(h) * L, p.z + Math.cos(h) * L, h, GAP) > overlapAt(m, p.x, p.z, h, GAP) + 1e-5;
}

export function canHand(m) {
  return !!m && !m.anchored && m.kind !== 'crane' && !m.parked && (typeof m.moveBy === 'function' || typeof m.updateDrive === 'function');
}

export class HandDrive {
  constructor() {
    this.m = null; this.f = 0; this.s = 0;
    this.thr = 0; this.steer = 0; this.pv = 0;
    this.moved = 0; this.turned = 0;
    // passed to moveBy as its step: a hand drive never pulls over or backs off for anyone on its own (giveWay), and
    // stalls on a slope too steep like any drive (feelTraction's stuckOnSlope looks for m.drive)
    this.step0 = { k: 'drive', hand: true, giveWay: true, t: 0, x: 0, z: 0 };
  }

  take(m) {
    if (!canHand(m)) return false;
    if (this.m === m) return true;
    if (this.m) this.release();
    this.m = m; m.hand = this;
    this.thr = 0; this.steer = 0; this.pv = 0; this.moved = 0; this.turned = 0;
    if (m.state === 'asleep' || m.state === 'sleeping') m.wake();
    return true;
  }

  set(f, s) { this.f = f; this.s = s; }

  // driven this frame: picked, and up (not asleep, nodding off or still waking)
  drives(m) {
    if (this.m !== m) return false;
    const st = m.state;
    return st !== 'asleep' && st !== 'sleeping' && st !== 'waking';
  }

  get busy() { return !!this.m && (this.f !== 0 || this.s !== 0 || this.thr !== 0 || this.steer !== 0); }

  // ---------- the machines (machines/machine.js) ----------
  step(m, dt) {
    const S = m.spec, wheel = S.steer === 'wheel';
    m.idle = 0;
    m.feelTraction(dt);   // (before v is cleared: pulling away builds up while it keeps going, Heft.traction)
    m.v = 0; m.turn = 0;
    this.thr = toward(this.thr, this.f, THR_UP, THR_DOWN, dt);
    if (Math.abs(this.thr) > CREEP && ahead(m, Math.sign(this.thr), Math.abs(this.thr) * S.speed)) this.thr = toward(this.thr, Math.sign(this.thr) * CREEP, 0, BRAKE, dt);
    this.steer = toward(this.steer, this.s, STEER_UP, STEER_DOWN, dt);
    if (Math.abs(this.thr) < 1e-3 && !this.f) this.thr = 0;
    if (Math.abs(this.steer) < 1e-3 && !this.s) this.steer = 0;
    const st = this.step0, pos = m.root.position;
    st.x = pos.x; st.z = pos.z; st.t += dt;
    m.drive = this.thr ? st : null;
    let load = 0.25;
    if (this.thr) {
      // The shared motion controller owns reverse speed for each chassis.
      const sp = S.speed;
      const d = this.thr * sp * dt;
      const dh = wheel ? d * this.steer / S.turnR : this.steer * (S.turnRate || 1) * dt * 0.6;   // (tracks: left turns it left, going either way)
      const h0 = m.heading, x0 = pos.x, z0 = pos.z;
      m.moveBy(d, dh, st, d < 0);
      this.moved += Math.hypot(pos.x - x0, pos.z - z0); this.turned += Math.abs(wrap(m.heading - h0));
      load = 0.6;
    } else if (this.steer && !wheel) {
      // tracks and skid steers: on the spot
      const h0 = m.heading;
      m.turnBy(this.steer * (S.turnRate || 1) * dt, st);
      this.turned += Math.abs(wrap(m.heading - h0));
      load = 0.5;
    }
    if (Math.abs(m.v) > 0) load = Math.min(1, load + Math.max(0, m.climb) * 0.8 + m.slip * 0.3);   // the engine works harder uphill
    return load;
  }

  // ---------- the excavator (excavator.js) ----------
  stepEx(m, dt) {
    const pos = m.root.position;
    m.idle = 0;
    m.dt = Math.min(dt, 0.05);
    this.thr = toward(this.thr, this.f, THR_UP, THR_DOWN, dt);
    if (Math.abs(this.thr) > CREEP && ahead(m, Math.sign(this.thr), Math.abs(this.thr) * EX_SPEED)) this.thr = toward(this.thr, Math.sign(this.thr) * CREEP, 0, BRAKE, dt);
    this.steer = this.s;
    if (Math.abs(this.thr) < 1e-3 && !this.f) this.thr = 0;
    const pv = this.pv; this.pv = 0;
    let moving = 0;
    // the arm carried in close while it drives (as when it drives itself), unless it is in the middle of a scoop
    if (m.state === 'ready' || m.state === 'driving' || m.state === 'parking') {
      const p = m.pose, ready = m.readyPose(), k = Math.min(1, dt * 3);
      p.r += (ready.r - p.r) * k; p.y += (ready.y - p.y) * k; p.th += (ready.th - p.th) * k;
    }
    if (this.steer && Math.abs(this.thr) < 0.2) {
      // turning on the spot
      const st = this.steer * EX_TURN * dt*(1-.28*burden(m));
      if (blocked(m, pos.x, pos.z, m.heading + st)) m.blockT = (m.blockT || 0) + dt;
      else {
        m.blockT = 0; m.heading += st; m.turnTracks(st); movedNow(m);
        this.turned += Math.abs(st); moving = 0.6;
      }
    } else if (this.thr) {
      const dir = Math.sign(this.thr);
      m.feelTraction(dir, pv);
      let v = Math.abs(this.thr) * EX_SPEED * dt * m.grip;
      const dh=this.steer*EX_TURN*dt*.5;
      const scale=trackScale(operators.excavator,m.constructor.EX,v*dir,dh,dt,burden(m))*traffic(m,v*dir,dh,dt);
      v*=scale;
      const nh=m.heading+dh*scale;
      if (v > 1e-6 && blocked(m, pos.x + Math.sin(nh) * v * dir, pos.z + Math.cos(nh) * v * dir, nh)) {
        if (!m.blockT) bump(m, m.blocker, m.spd || 0);
        m.blockT = (m.blockT || 0) + dt;
        v = 0;
      }
      m.spd = v / (dt || 1 / 60);
      if (v > 1e-6) {
        m.blockT = 0;
        this.turned += Math.abs(wrap(nh - m.heading));
        m.heading = nh;
        movedNow(m);
        this.pv = v * dir;
        pos.x += Math.sin(m.heading) * v * dir;
        pos.z += Math.cos(m.heading) * v * dir;
        m.turnTracks(dh*scale,v*dir);
        this.moved += v;
        moving = 1;
      }
    }
    m.exV = this.pv;
    // a drive of its own while it rolls (when it had none), so the excavator keeps its pull-away going (it rests the
    // heft when it has no drive) and other machines see it on its way
    if (this.pv && !m.drive) m.drive = this.step0;
    else if (!this.pv && m.drive === this.step0) m.drive = null;
    m.layoutShoes();
    m.placeOnGround(Math.min(1, m.dt * 8));
    return { moving, load: moving ? 0.7 : 0.25 };
  }

  // ---------- letting go ----------
  release() {
    const m = this.m;
    if (!m) return;
    this.m = null; this.f = 0; this.s = 0; this.thr = 0; this.steer = 0; this.pv = 0;
    if (m.hand === this) m.hand = null;
    m.v = 0; m.turn = 0;
    const far = this.moved > MOVED || this.turned > TURNED;
    if (typeof m.updateDrive === 'function' && typeof m.moveBy !== 'function') return this.resumeEx(m, far);
    m.drive = null; m.blockT = 0;
    if (!far) {
      // hardly moved: carry on as it was (a drive plans its way again from here)
      const s = m.steps && m.steps[0];
      if (s && s.k === 'drive') { s.route = null; s.offPlan = true; }
      return;
    }
    // moved: whatever part of its job it was in the middle of starts again from here, the rest of its orders kept
    const T = m.target, keep = m.orders.slice(), busy = T || (m.steps && m.steps.length);
    if (!busy) return;
    if (m.stopNow) m.stopNow();   // the machine's own tidy-up (bucket down, arm in), then it is ready again
    if (T) m.orders.unshift(T);
    for (const o of keep) if (!m.orders.includes(o)) m.orders.push(o);
  }

  resumeEx(m, far) {
    m.blockT = 0;
    if (m.drive === this.step0) m.drive = null;
    const st = m.state;
    if (st === 'driving' || st === 'parking') { if (m.drive) { m.drive.detour = null; m.drive.hold = null; } return; }
    if (!far || st === 'ready' || st === 'asleep' || st === 'sleeping' || st === 'waking' || st === 'stowing') return;
    // in the middle of a dig, holding or helping: that spot is dug again from where it now stands
    const T = m.target, keep = m.orders.slice(), q = m.queued;
    m.stopNow();
    if (T && !T.go) m.orders.push(T);
    for (const o of keep) if (!m.orders.includes(o)) m.orders.push(o);
    m.queued = q;
  }
}
