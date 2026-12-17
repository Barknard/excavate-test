// The winch: a drum on a machine's front, a steel cable and a hook. Written once here so any machine can have one
// (the site pickup has the first, machines/pickup.js). What a machine needs for it:
//   its model: a 'winchAt' marker (the fairlead, where the cable leaves the drum), and if it likes a 'winchDrum' group
//              (turns as the cable goes out and in, about its x axis) and a 'winchHook' group (the hook resting on the
//              fairlead, hidden while the cable is out)
//   addWinch(Class) gives the class:
//     winchArea(reg)     a painted patch: pull what is in it. A stuck machine first, then any machine standing about
//                        (asleep, waiting, or trying to drive), then a log or a small rock (never a boulder, never a
//                        machine busy at its own work). true when it took the job.
//     winchAt(x, z)      the same at one spot
//     winchSteps(W)      the steps of one job (the machine's plan() hands its winch orders here): drive up facing the
//                        thing, cable out (the hook slides out over the ground to it), hook on, pull (slow and steady:
//                        a machine until it is out of the soft ground or hole it was stuck in, a log or rock a few
//                        steps toward the winch), unhook, cable back in
//     winchTick(dt)      every frame from the machine's animate(): the drum, the cable and the hook. If the job is cut
//                        short (the stop sign, a new order) it lets go and reels the cable in by itself.
//     winching           the job under way (or reeling in), or null
// Exported too: stuck(m) (is a machine stuck: wheels spinning on a slope too steep for its grip, sunk in soft
// ground, or down in a hole), winchable(t) (a prop the winch can drag), and the numbers in WINCH.
// The machine being pulled stands still under its own power while the cable has it: a drive it was trying stays,
// held (the convoy's wait, machine.js driveStep). Let go, a machine that was stuck stops where it was pulled to (its
// drive ends: going on the same way would take it straight back into the mud); one that was only in the way goes on.
// It rolls on its own wheels as it is dragged (its wheels turn) and settles on its springs.
// Cheap: the cable is one instanced mesh of a few straight pieces and the hook one small mesh, made the first time
// and shown only while the cable is out (two draw calls then, none otherwise); nothing is allocated per frame.
import * as THREE from 'three';
import { blocked, moved, feet } from './contact.js';
import { propsOf } from './machines/kit.js';

export const WINCH = {
  reach: 9,          // the most cable there is: further than this, the machine drives nearer first
  stand: 6,          // how far from a machine it stops to winch it (fairlead to hook); from a log or rock: dragTo further
  out: 3.2,          // cable paid out a second
  in: 3.6,           // reeled back in a second (nothing on it)
  pull: 0.8,         // how fast it pulls a machine (units a second): slow and steady
  drag: 1.0,         // and a log or a rock
  freeMin: 2.2,      // a stuck machine is pulled at least this far, and on until it stands free
  pullMax: 9,        // and never more than this (pulled up close and still stuck: it backs off and pulls again, twice at most)
  back: 3.5,         // how far it backs off to pull again
  dragTo: 3.4,       // a log or a rock is dragged this far toward the winch (its "nearby spot")
  close: 1.5,        // it stops pulling this near the fairlead
  turn: 0.5,         // how fast a dragged machine swings round to follow the cable (radians per unit pulled)
};
const SEG = 8;        // straight pieces in the drawn cable
const DRUM_R = 0.07;  // the drum's radius (how far it turns per unit of cable)
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const wrap = (a) => { a = (a + Math.PI) % (Math.PI * 2); return a < 0 ? a + Math.PI : a - Math.PI; };
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _p = new THREE.Vector3(), _q = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0), _dir = new THREE.Vector3(), _m = new THREE.Matrix4(), _qt = new THREE.Quaternion(), _s = new THREE.Vector3();

// ------------------------------------------------------------------ what can be pulled
// a machine is stuck when its wheels or tracks spin on a slope too steep for its grip, it has sunk into soft wet
// ground, or it stands down in a hole with steep sides
export function stuck(m) {
  if (!m || !m.root || !m.heft) return false;
  const H = m.heft;
  if (H.stall > 0.25 || (m.drive && m.slip > 0.55) || (m.sinkY || 0) > 0.07) return true;
  return inHole(m);
}
// lower than the ground all round it by a good step (a pit it drove into, or was dug in round)
function inHole(m) {
  const p = m.root.position, s = m.sand;
  if (!s || !s.inside(p.x, p.z, 0.5)) return false;
  const f = (m.spec && m.spec.foot) || { l: 1.2, w: 0.8 }, r = Math.max(f.l, f.w) + 1.6, g0 = s.heightAt(p.x, p.z);
  let up = 0, n = 0;
  for (let k = 0; k < 8; k++) {
    const a = k / 8 * Math.PI * 2, x = p.x + Math.cos(a) * r, z = p.z + Math.sin(a) * r;
    if (!s.inside(x, z, 0.2)) continue;
    n++; if (s.heightAt(x, z) - g0 > 0.4) up++;
  }
  return n >= 6 && up >= n - 1;
}
// a machine the winch may take: not itself, not the crane, not parked away, and not busy at its own work (a digger
// mid-scoop is left alone) unless it is stuck
function pullable(w, o) {
  if (!o || o === w || !o.root || o.fixed || o.kind === 'crane' || o.parked || o.towedBy) return false;
  if (stuck(o)) return true;
  const s = o.steps && o.steps[0];
  return !s || s.k === 'drive' || o.state === 'ready' || o.state === 'asleep' || o.state === 'sleeping';
}
// a prop the winch can drag: a log, a stick or a small rock lying out (a boulder is far too heavy)
export function winchable(t) {
  return !!(t && t.st === 'out' && t.spec && (t.spec.prop || t.k === 'stick' || t.k === 'branch') && !/^boulder/.test(t.k) && (t.spec.r || 0.5) <= 1.3);
}

// the end of machine o the cable hooks onto: its front or back, whichever faces w. [local z, world x, world z]
function hitch(o, wx, wz, out) {
  const p = o.root.position, h = o.heading, fx = Math.sin(h), fz = Math.cos(h);
  const hs = o.halfSize || { z: 1.5 }, bo = o.boxOffset || { z: 0 };
  const front = (wx - p.x) * fx + (wz - p.z) * fz >= 0;
  const lz = front ? bo.z + hs.z - 0.1 : bo.z - hs.z + 0.1;
  out.x = p.x + fx * lz; out.z = p.z + fz * lz;
  out.y = (o.sand ? o.sand.heightAt(out.x, out.z) : p.y) + 0.55;
  return lz;
}

// what in this patch (or near this spot) the winch should take: { who } a machine, { toy } a prop, or null
function findTarget(w, contains, cx, cz) {
  let best = null, bs = -Infinity;
  for (const o of w.fleet) {
    if (!pullable(w, o)) continue;
    const p = o.root.position;
    let inside = contains(p.x, p.z);
    if (!inside) for (const d of feet(o).slice(0, o.nBody || 9)) {
      const s = Math.sin(o.heading), c = Math.cos(o.heading);
      if (contains(p.x + s * d[0] + c * (d[2] || 0), p.z + c * d[0] - s * (d[2] || 0))) { inside = true; break; }
    }
    if (!inside) continue;
    const sc = (stuck(o) ? 100 : 50) - Math.hypot(p.x - cx, p.z - cz);
    if (sc > bs) { bs = sc; best = { who: o }; }
  }
  if (best) return best;
  const P = propsOf(w);
  if (P && P.toys) for (const t of P.toys) {
    if (!winchable(t) || !contains(t.x, t.z)) continue;
    const sc = -Math.hypot(t.x - cx, t.z - cz);
    if (sc > bs) { bs = sc; best = { toy: t }; }
  }
  return best;
}

// ------------------------------------------------------------------ the cable and the hook, drawn
export class Cable {
  constructor(scene) {
    const mat = new THREE.MeshLambertMaterial({ color: 0x3b3f45 });
    const g = new THREE.CylinderGeometry(0.022, 0.022, 1, 6, 1, true).translate(0, 0.5, 0);
    this.line = new THREE.InstancedMesh(g, mat, SEG);
    this.line.frustumCulled = false; this.line.castShadow = false;
    this.line.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // the hook: a yellow J on a short steel shank (one merged geometry)
    const j = new THREE.TorusGeometry(0.085, 0.026, 5, 10, Math.PI * 1.35).rotateZ(Math.PI * 0.9).translate(0, -0.12, 0);
    const sh = new THREE.CylinderGeometry(0.03, 0.03, 0.12, 6).translate(0, -0.02, 0);
    this.hook = new THREE.Mesh(mergeTwo(j, sh), new THREE.MeshLambertMaterial({ color: 0xf2b705 }));
    this.hook.frustumCulled = false;
    this.line.visible = this.hook.visible = false;
    scene.add(this.line, this.hook);
  }
  hide() { this.line.visible = this.hook.visible = false; }
  // draw from a to b; sag: 0 taut .. 1 slack (droops toward the ground but never through it)
  draw(a, b, sag, ground, yaw) {
    const L = a.distanceTo(b);
    this.line.visible = this.hook.visible = true;
    let px = a.x, py = a.y, pz = a.z;
    const drop = sag * Math.min(0.5, L * 0.12);
    for (let i = 1; i <= SEG; i++) {
      const t = i / SEG, x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
      let y = a.y + (b.y - a.y) * t - drop * 4 * t * (1 - t);
      if (i < SEG && ground) y = Math.max(y, ground(x, z) + 0.03);
      _dir.set(x - px, y - py, z - pz);
      const l = _dir.length();
      if (l > 1e-5) _qt.setFromUnitVectors(_up, _dir.multiplyScalar(1 / l)); else _qt.identity();
      _m.compose(_p.set(px, py, pz), _qt, _s.set(1, Math.max(l, 1e-4), 1));
      this.line.setMatrixAt(i - 1, _m);
      px = x; py = y; pz = z;
    }
    this.line.instanceMatrix.needsUpdate = true;
    this.hook.position.copy(b);
    this.hook.rotation.set(0, yaw, 0);
  }
}
function mergeTwo(a, b) {
  const ga = a.toNonIndexed(), gb = b.toNonIndexed(), out = new THREE.BufferGeometry();
  for (const n of ['position', 'normal']) {
    const A = ga.attributes[n].array, B = gb.attributes[n].array, C = new Float32Array(A.length + B.length);
    C.set(A); C.set(B, A.length);
    out.setAttribute(n, new THREE.BufferAttribute(C, 3));
  }
  return out;
}

// ------------------------------------------------------------------ the machine's side
const METHODS = {
  winchArea(reg) {
    if (!reg || !reg.count) return false;
    const I = reg.info();
    return this.winchOn(findTarget(this, (x, z) => reg.contains(x, z, 0.3), I.cx, I.cz));
  },
  winchAt(x, z) {
    return this.winchOn(findTarget(this, (px, pz) => Math.hypot(px - x, pz - z) < 2.2, x, z));
  },
  // a job for what was found: it takes over from whatever this machine was doing (the child's newest wish wins)
  winchOn(T) {
    if (!T || this.parked) return false;
    const W = { who: T.who || null, toy: T.toy || null, phase: 'go', len: 0, moved: 0, slack: 1, held: null, spin: 0 };
    if (this.stopNow) this.stopNow();
    const at = W.who ? W.who.root.position : W.toy;
    const p = new THREE.Vector3(at.x, this.ground(at.x, at.z), at.z);
    p.order = true; p.winch = W;
    this.orders.push(p);
    this.idle = 0;
    if (this.state === 'asleep' || this.state === 'sleeping') this.wake();
    else if (this.state === 'ready') this.nextOrder();
    return true;
  },

  // ---- the steps of one job ----
  winchSteps(W) {
    const here = () => W.who ? hitch(W.who, this.root.position.x, this.root.position.z, _q) : (_q.set(W.toy.x, 0, W.toy.z), 0);
    here();
    const stand = W.who ? WINCH.stand : WINCH.dragTo + WINCH.close + (W.toy.spec.r || 0.4) + 0.3;
    const steps = this.approachFront({ x: _q.x, z: _q.z }, this.fairleadZ() + stand, { tol: 0.8 });
    for (const s of steps) { s.must = false; s.winch = W; }
    steps.push(
      { k: 'call', fn() {
        // close enough? the cable reaches this far
        const a = this.fairlead(_a); here();
        if (!this.winchGone(W) && Math.hypot(_q.x - a.x, _q.z - a.z) <= WINCH.reach) { W.phase = 'out'; this.winching = W; return; }
        this.steps.length = 0;   // out of reach (boxed in on the way): no job
        if (this.honk) this.honk();
      } },
      // cable out: the hook slides out over the ground to the thing
      { k: 'anim', dur: 30, winch: W, fn(k, dt, s) {
        if (W.phase !== 'out') { s.t = s.dur; return 0.3; }
        const a = this.fairlead(_a); here();
        const D = Math.hypot(_q.x - a.x, _q.z - a.z);
        W.len = Math.min(D, W.len + WINCH.out * dt);
        if (W.len >= D - 0.02) { W.phase = 'on'; s.t = s.dur; this.hookOn(W); }
        this.work = 0.3;
        return 0.35;
      } },
      this.pullStepOf(W),
      // cable in: the hook comes home over the ground
      { k: 'anim', dur: 30, winch: W, fn(k, dt, s) {
        if (this.reelIn(W, dt)) s.t = s.dur;
        this.work = 0.3;
        return 0.35;
      } },
    );
    return steps;
  },

  // pull: slow and steady, the cable taut. Pulled up close and still stuck: back off (the cable paying out) and again
  pullStepOf(W) {
    return { k: 'anim', dur: 40, winch: W, fn(k, dt, s) {
      if (W.phase !== 'on' && W.phase !== 'pull') { s.t = s.dur; return 0.3; }
      W.phase = 'pull'; W.slack += (0 - W.slack) * Math.min(1, dt * 3);
      const r = this.pullStep(W, dt);
      if (r === 'again') {
        W.again = (W.again || 0) + 1; s.t = s.dur;
        const [fx, fz] = this.fwd(), p = this.root.position, [bx, bz] = this.clampXZ(p.x - fx * WINCH.back, p.z - fz * WINCH.back, 1);
        this.steps.splice(1, 0, { k: 'drive', x: bx, z: bz, rev: true, tol: 0.4, maxT: 9, winch: W }, this.pullStepOf(W));
      } else if (!r) { W.phase = 'off'; s.t = s.dur; this.hookOff(W); }
      this.work = 0.8; this.shake = Math.max(this.shake || 0, 0.12);
      return 0.85;
    } };
  },
  // where the cable leaves (the fairlead marker, in the world), and how far ahead of the centre that is
  fairlead(out) {
    const f = this.winchFair || (this.winchFair = this.part('winchAt'));
    if (f) return f.getWorldPosition(out);
    return this.local(0, this.fairleadZ(), out).setY(this.root.position.y + 0.6);
  },
  fairleadZ() {
    if (this._fairZ !== undefined) return this._fairZ;
    const f = this.part('winchAt');
    let z = (this.halfSize ? this.halfSize.z : 2) + (this.boxOffset ? this.boxOffset.z : 0);
    if (f) { z = 0; for (let o = f; o && o !== this.model; o = o.parent) z += o.position.z; }   // (no turns in between)
    return (this._fairZ = z);
  },
  // the thing went away (a machine parked or taken by the crane, a prop picked up or broken)
  winchGone(W) {
    if (W.who) return !W.who.root || W.who.parked;
    return !W.toy || W.toy.st !== 'out';
  },
  hookOn(W) {
    W.start = W.who ? { x: W.who.root.position.x, z: W.who.root.position.z } : { x: W.toy.x, z: W.toy.z };
    if (!W.who) return;
    const o = W.who;
    o.towedBy = this;
    W.wasStuck = stuck(o);
    // trying to drive: it holds still while the cable has it. Once let go, a machine that was only standing in the way
    // goes on; one that was stuck stops there (driving on the same way would only take it back into the mud)
    const s = o.drive || (o.steps && o.steps[0] && o.steps[0].k === 'drive' ? o.steps[0] : null);
    if (s && !s.hold) { s.hold = true; W.held = s; }
    if (o.state === 'asleep' && o.wake) { o.quiet = false; }
  },
  hookOff(W) {
    const o = W.who;
    if (!o) return;
    if (o.towedBy === this) o.towedBy = null;
    if (W.held) { W.held.hold = false; W.held.t = 0; if (W.wasStuck) W.held.done = true; W.held = null; }
    if (o.placeOnGround) o.placeOnGround(1);
  },
  // one frame of pulling; false when it is done (free, far enough, too near, or something in the way)
  pullStep(W, dt) {
    if (this.winchGone(W)) return false;
    const a = this.fairlead(_a);
    if (W.who) {
      const o = W.who, p = o.root.position;
      const lz = hitch(o, a.x, a.z, _q);
      let ux = a.x - _q.x, uz = a.z - _q.z;
      const d = Math.hypot(ux, uz);
      if (W.moved >= WINCH.pullMax) return false;
      if (W.moved >= WINCH.freeMin && !stuck(o)) return false;
      if (d < WINCH.close + 0.02) return (W.again || 0) < 2 && stuck(o) ? 'again' : false;
      ux /= d; uz /= d;
      const step = Math.min(WINCH.pull * dt, d - WINCH.close);
      // the hooked end swings round to follow the cable
      const want = lz >= 0 ? Math.atan2(ux, uz) : Math.atan2(-ux, -uz);
      const dh = clamp(wrap(want - o.heading), -WINCH.turn * step, WINCH.turn * step);
      let nx = p.x + ux * step, nz = p.z + uz * step, nh = o.heading + dh;
      if (blocked(o, nx, nz, nh)) {
        nh = o.heading;
        if (blocked(o, nx, nz, nh)) return false;   // something in the way: it stops there, calmly
      }
      p.x = nx; p.z = nz; o.heading = nh;
      o.travel += lz >= 0 ? -step : step;           // its wheels turn as it is dragged
      o.v = 0; o.idle = 0; o.quiet = false; o.rideT = 0; o.gcheck = 0;
      moved(o);
      o.placeOnGround(0.5);
      W.moved += step;
      W.len = Math.max(0, d - step);
      this.dragDust(_q.x, _q.z, step, dt);
      return true;
    }
    const t = W.toy;
    let ux = a.x - t.x, uz = a.z - t.z;
    const d = Math.hypot(ux, uz);
    if (d < WINCH.close + (t.spec.r || 0.4) || W.moved >= WINCH.dragTo) return false;
    ux /= d; uz /= d;
    const step = Math.min(WINCH.drag * dt, WINCH.dragTo - W.moved);
    t.x += ux * step; t.z += uz * step;
    // a log swings round to trail behind the cable (it lies along its own x axis)
    if (/log|stick|branch/.test(t.k)) {
      let want = Math.atan2(-uz, ux);
      if (Math.abs(wrap(want - t.yaw)) > Math.PI / 2) want += Math.PI;
      t.yaw += clamp(wrap(want - t.yaw), -1.2 * step, 1.2 * step);
    }
    const s = this.sand, g = s.heightAt(t.x, t.z);
    t.y = g - (t.sink || 0); t.vy = 0;
    placeProp(this, t);
    W.moved += step;
    W.len = Math.max(0, d - step);
    this.dragDust(t.x, t.z, step, dt);
    return true;
  },
  // a little dust (or a splash of mud) where the thing scrapes along
  dragDust(x, z, step, dt) {
    if (!this.particles || !this.sand.inside(x, z, 0.3) || Math.random() > dt * 4) return;
    const s = this.sand, y = s.heightAt(x, z) + 0.05;
    if (s.sample(s.m, x, z) > 0.5 && this.particles.spill) this.particles.spill({ x, y, z }, 0, 0.9, 1, 0.8, 1.2, 0, 0);
    else if (this.particles.dust) this.particles.dust({ x, y, z }, 1);
  },
  // reel the cable in a frame; true once it is all in
  reelIn(W, dt) {
    if (W.phase === 'pull' || W.phase === 'on') this.hookOff(W);
    if (W.phase !== 'in') { W.phase = 'in'; W.slack = Math.max(W.slack, 0.6); W.inFrom = null; }
    W.len = Math.max(0, W.len - WINCH.in * dt);
    if (W.len <= 0.01) { W.len = 0; W.phase = 'done'; return true; }
    return false;
  },

  // ---- every frame: the drum turns with the cable, the cable and the hook are drawn ----
  winchTick(dt) {
    const W = this.winching;
    if (!W) return;
    // cut short (the stop sign, a new order): let go and reel in on its own
    const s = this.steps && this.steps[0];
    if (W.phase !== 'done' && W.phase !== 'in' && !(s && s.winch === W)) this.reelIn(W, 0);
    if (W.phase === 'in' && !(s && s.winch === W)) this.reelIn(W, dt);
    const drum = this.winchDrum !== undefined ? this.winchDrum : (this.winchDrum = this.part('winchDrum') || null);
    const hk = this.winchHookPart !== undefined ? this.winchHookPart : (this.winchHookPart = this.part('winchHook') || null);
    if (drum) { drum.rotation.x += (W.len - (W.lastLen ?? 0)) / DRUM_R; }
    W.lastLen = W.len;
    if (W.phase === 'done' || W.len <= 0.005) {
      if (this.cable) this.cable.hide();
      if (hk) hk.visible = true;
      if (W.phase === 'done') this.winching = null;
      return;
    }
    if (!this.cable) {
      const scene = this.root.parent;
      if (!scene) return;
      this.cable = new Cable(scene);
    }
    if (hk) hk.visible = false;
    const a = this.fairlead(_a);
    // the hook's end: at the thing while it is hooked on; else W.len along the ground toward it (or back home)
    let tx, tz, ty;
    if (W.who && !this.winchGone(W)) { hitch(W.who, a.x, a.z, _b); tx = _b.x; tz = _b.z; ty = _b.y; }
    else if (W.toy && !this.winchGone(W)) { tx = W.toy.x; tz = W.toy.z; ty = W.toy.y + (W.toy.spec.h || 0.3) * 0.8; }
    else { const [fx, fz] = this.fwd(); tx = a.x + fx * W.len; tz = a.z + fz * W.len; ty = this.ground(tx, tz) + 0.1; }
    const D = Math.hypot(tx - a.x, tz - a.z) || 1e-3;
    const hooked = W.phase === 'on' || W.phase === 'pull';
    if (hooked) { _b.set(tx, ty, tz); W.len = D; }
    else {
      const f = Math.min(1, W.len / D), x = a.x + (tx - a.x) * f, z = a.z + (tz - a.z) * f;
      _b.set(x, Math.max(this.ground(x, z) + 0.1, f >= 0.999 ? ty : 0), z);
      if (W.len < 0.4) _b.lerpVectors(a, _b, W.len / 0.4);   // the last bit: up onto the fairlead
    }
    this.cable.draw(a, _b, hooked ? W.slack : 1, (x, z) => this.ground(x, z), Math.atan2(tx - a.x, tz - a.z));
  },
};

// give a machine class the winch (see the top)
export function addWinch(C) {
  for (const k of Object.keys(METHODS)) if (!Object.prototype.hasOwnProperty.call(C.prototype, k)) C.prototype[k] = METHODS[k];
  return C;
}

// put a dragged prop where it now is (the sandbox's extras or the preserve's logs and rocks, fell.js)
function placeProp(m, t) {
  const P = propsOf(m);
  const own = t.loose && P && P.fell ? P.fell : (P && P.extras) || P;
  if (own && typeof own.place === 'function' && t.loose) own.place(t, true);
  else if (own && typeof own.placeToy === 'function') own.placeToy(t);
}
