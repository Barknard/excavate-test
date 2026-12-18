// The site crew: four little workers in hard hats and hi-vis vests who stroll about the sandbox while the machines
// work. One carries a clipboard (and jots notes while he watches), one has a walkie-talkie he raises to his ear when the
// machines chat on the radio nearby (and he answers the crane), one carries a traffic cone and one a shovel.
//
//  - they stroll calmly between spots on screen, round the edge of the sandbox and out to watch a busy machine from a
//    safe way off, stop a while, then go on; tap one and he waves
//  - they keep well clear of the machines: a machine heading their way (judged from where it is going, a second or so
//    ahead) makes them step briskly aside; the machines never have to steer round them
//  - they never walk into water or down into a steep hole, and walk out of one dug or flooded under their feet
//  - they only walk while something on the site is busy (a machine moving, or for a few seconds after the last one
//    stops). When everything is still they finish their step and stand, and update() returns false, so the picture
//    can go quiet and the battery rests. A tap still gets a wave.
//
// Cheap: each worker is five rigid parts (body, two legs, two arms) of one vertex-coloured mesh plus outline each, and
// all four are then drawn as one mesh, one outline and one shadow (merge.js; each part still swings on its own). The
// walk is the legs and arms swinging, and the thinking is a few height samples and a short loop over the machines'
// footprint discs a frame. Off screen they are frustum-culled.
//
// API: new Crew({ sand, fleet, view, playing, extras })   .group goes in the scene
//   update(dt, time) -> busy   poke(worldPoint) -> true if a worker was tapped   heard(x, z, seconds, who)
//   walkie() -> the worker with the radio (a speaker for radio.js: kind 'worker', root)   people (for tests)
import * as THREE from 'three';
import { toon, addOutlineNormals, outlineMaterial } from './toon.js';
import { mergeColored } from './beacon.js';
import { mergeRig } from './merge.js';

const AZ = Math.PI / 4;
const TO_CAM = [Math.sin(AZ), Math.cos(AZ)];      // on the ground, toward the viewer
const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
function winBounds(s, m) {
  const ox = s.ox || 0, oz = s.oz || 0, hw = s.size / 2 - m;
  if (s.bound == null) return [ox - hw, ox + hw, oz - hw, oz + hw];
  const hb = s.bound - m;
  return [Math.max(-hb, ox - hw), Math.min(hb, ox + hw), Math.max(-hb, oz - hw), Math.min(hb, oz + hw)];
}
const rnd = (a, b) => a + Math.random() * (b - a);
const WALK = 1.05;           // strolling speed, units a second
const SIDESTEP = 2.4;        // stepping out of a machine's way
const KEEP = 2.6;            // how far from a machine's edge they like to stand
const LIVELY = 6;            // seconds they keep strolling after the last machine stops

// ------------------------------------------------------------------ the little people
let VC = null;
const vcMat = () => VC || (VC = toon(0xffffff, { vertexColors: true }));
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _one = new THREE.Vector3(1, 1, 1);
class Kit {   // coloured pieces merged into one mesh and one outline
  constructor() { this.col = []; this.ol = []; }
  add(geo, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, outline = true) {
    const matrix = _m4.clone().compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _one);
    this.col.push({ geo, matrix, color });
    if (outline) this.ol.push({ geo, matrix });
    return this;
  }
  build(group, shadow) {
    const mesh = new THREE.Mesh(mergeColored(this.col), vcMat());
    mesh.castShadow = !!shadow; mesh.receiveShadow = true;
    group.add(mesh);
    if (this.ol.length) {
      const o = new THREE.Mesh(addOutlineNormals(mergeColored(this.ol, false)), outlineMaterial(0.016));
      o.renderOrder = -1;
      group.add(o);
    }
    return group;
  }
}
const box = (x, y, z) => new THREE.BoxGeometry(x, y, z);
const sph = (r, w = 10, h = 7) => new THREE.SphereGeometry(r, w, h);
const cyl = (r0, r1, h, n = 10) => new THREE.CylinderGeometry(r0, r1, h, n);

const INK = 0x2a2118;
const LOOKS = [
  { role: 'clip', vest: 0x9be33a, stripe: 0xf3f6f0, hat: 0xf4f1e8, skin: 0xc68a5e, pants: 0x3b5a8a, boot: 0x5a3a22, voice: 1.3 },
  { role: 'walkie', vest: 0xffd21f, stripe: 0xf3f6f0, hat: 0xff8a1f, skin: 0xf1c19a, pants: 0x4a4f57, boot: 0x3a2a1c, voice: 1.3 },
  { role: 'cone', vest: 0xff7a1a, stripe: 0xf6f3b0, hat: 0xffcc00, skin: 0x8d5a3b, pants: 0x3b5a8a, boot: 0x5a3a22, voice: 1.3 },
  { role: 'shovel', vest: 0xff7a1a, stripe: 0xf6f3b0, hat: 0x3a8ee6, skin: 0xe0a97e, pants: 0x6b4a2e, boot: 0x3a2a1c, voice: 1.3 },
];

function personModel(L) {
  const root = new THREE.Group();
  const b = new Kit();
  b.add(box(0.36, 0.42, 0.22), L.vest, 0, 0.78, 0);                                      // vest
  for (const y of [0.71, 0.86]) b.add(box(0.372, 0.04, 0.232), L.stripe, 0, y, 0, 0, 0, 0, false);
  b.add(box(0.34, 0.1, 0.2), L.pants, 0, 0.55, 0);                                         // belt line
  b.add(sph(0.14, 12, 9), L.skin, 0, 1.1, 0);                                              // head
  for (const s of [-1, 1]) b.add(sph(0.022, 6, 4), INK, s * 0.05, 1.12, 0.13, 0, 0, 0, false);
  b.add(new THREE.SphereGeometry(0.16, 12, 6, 0, TAU, 0, Math.PI / 2), L.hat, 0, 1.17, 0); // hard hat
  b.add(cyl(0.21, 0.21, 0.025, 14), L.hat, 0, 1.17, 0.02);
  b.add(box(0.03, 0.05, 0.3), L.hat, 0, 1.31, 0, 0, 0, 0, false);                          // the ridge on top
  if (L.role === 'shovel') {                                                               // a shovel over the shoulder
    b.add(cyl(0.022, 0.022, 1.05, 6), 0x9a5f2c, 0.2, 1.05, -0.05, -1.05, 0, 0);
    b.add(box(0.17, 0.2, 0.03), 0x8a949e, 0.2, 1.27, -0.57, -1.05 - 0.2, 0, 0);
    b.add(box(0.12, 0.035, 0.035), 0x5e3a1c, 0.2, 0.77, 0.44, -1.05, 0, 0, false);
  }
  b.build(root, true);
  const legs = [], arms = [];
  for (const s of [-1, 1]) {
    const leg = new THREE.Group();
    new Kit().add(box(0.12, 0.5, 0.13), L.pants, 0, -0.26, 0).add(box(0.14, 0.1, 0.21), L.boot, 0, -0.51, 0.03).build(leg, false);
    leg.position.set(s * 0.09, 0.57, 0); root.add(leg); legs.push(leg);
    const arm = new THREE.Group();
    const k = new Kit().add(box(0.1, 0.4, 0.1), L.vest, 0, -0.2, 0).add(sph(0.055, 8, 6), L.skin, 0, -0.43, 0);
    if (s < 0 && L.role === 'clip') {                                                      // clipboard in the left hand
      k.add(box(0.24, 0.3, 0.025), 0x9a6a38, 0.02, -0.5, 0.06, 0, 0, 0);
      k.add(box(0.2, 0.24, 0.006), 0xfbfaf4, 0.02, -0.51, 0.075, 0, 0, 0, false);
      k.add(box(0.08, 0.03, 0.02), 0x8a949e, 0.02, -0.36, 0.08, 0, 0, 0, false);
    }
    if (s > 0 && L.role === 'walkie') {                                                    // a walkie-talkie in the right hand
      k.add(box(0.07, 0.13, 0.05), 0x22262b, 0, -0.47, 0.05);
      k.add(cyl(0.009, 0.009, 0.12, 5), 0x22262b, 0.022, -0.35, 0.05, 0, 0, 0, false);
      k.add(box(0.04, 0.03, 0.006), 0x9fd36a, 0, -0.44, 0.077, 0, 0, 0, false);
    }
    if (s > 0 && L.role === 'cone') {                                                      // a traffic cone, held by its top
      k.add(cyl(0.025, 0.11, 0.28, 10), 0xff6a13, 0, -0.62, 0.02);
      k.add(cyl(0.055, 0.075, 0.05, 10), 0xfbfaf4, 0, -0.6, 0.02, 0, 0, 0, false);
      k.add(box(0.24, 0.03, 0.24), 0xff6a13, 0, -0.77, 0.02);
    }
    if (s > 0 && L.role === 'shovel') k.add(box(0.07, 0.07, 0.07), L.skin, 0, -0.43, 0, 0, 0, 0, false);
    k.build(arm, false);
    arm.position.set(s * 0.235, 0.96, 0); root.add(arm); arms.push(arm);
  }
  return { root, legs, arms };
}

// ------------------------------------------------------------------ the crew
export class Crew {
  constructor({ sand, fleet, view, playing, extras = null }) {
    this.sand = sand; this.fleet = fleet; this.extras = extras;
    this.view = view || (() => ({ x: 0, z: 0, r: 12 }));
    this.playing = playing || (() => true);
    this.group = new THREE.Group(); this.group.name = 'crew';
    this.people = LOOKS.map((L, i) => {
      const m = personModel(L);
      this.group.add(m.root);
      m.root.visible = false;
      return {
        ...m, i, kind: 'worker', role: L.role, voice: L.voice, halfSize: { x: 0.25, y: 1.05, z: 0.2 },
        x: 0, z: 0, y: 0, yaw: 0, tx: null, tz: 0, placed: false, mode: 'stand', think: rnd(0.5, 3), stay: 0,
        look: null, walk: 0, sp: 0, vx: 0, vz: 0, wave: 0, waveCd: rnd(15, 30), radio: 0, radioT: 0, flee: 0, fx: 0, fz: 0,
        write: 0, swing: 0, faceCam: 0,
      };
    });
    mergeRig(this.group);   // all four drawn in one mesh and one outline, each arm and leg still swinging (merge.js)
    this.feet = new Float32Array(4 * 64); this.nFeet = 0;   // x, z, r, machine index
    this.vel = new Map();                                     // machine -> { x, z, vx, vz }
    this.velT = 0;
    this.lively = 0;
    this.siteBusy = false;
  }

  walkie() { const p = this.people[1]; return p && p.placed ? p : null; }

  // a chat on the radio nearby (or by him): the radio man lifts his walkie-talkie to his ear
  heard(x, z, sec, who) {
    const p = this.people[1];
    if (!p.placed) return;
    if (who === p || Math.hypot(p.x - x, p.z - z) < 18) { p.radioT = Math.max(p.radioT, sec + 0.4); if (who === p) p.wave = 0; }
  }

  // a tap: the worker under the finger waves (the finger lands behind a standing figure: the camera looks down)
  poke(w) {
    if (!w) return false;
    let hit = false;
    for (const p of this.people) {
      if (!p.placed || !p.root.visible) continue;
      const bx = -TO_CAM[0], bz = -TO_CAM[1];
      const dx = w.x - p.x, dz = w.z - p.z, along = clamp(dx * bx + dz * bz, 0, 1.4);
      if (Math.hypot(dx - bx * along, dz - bz * along) < 0.6) { p.wave = 2.6; p.waveCd = rnd(15, 30); p.look = null; p.faceCam = 2.6; hit = true; }
    }
    return hit;
  }

  // ---- the machines: footprint discs and how fast each is going ----
  gather(dt) {
    let n = 0;
    const f = this.feet;
    this.velT += dt;
    const upd = this.velT >= 0.1;
    let busy = false;
    for (let mi = 0; mi < this.fleet.length; mi++) {
      const m = this.fleet[mi];
      const p = m.root.position, h = m.heading || 0, s = Math.sin(h), c = Math.cos(h);
      if (m.root.userData.busy && m.state !== 'asleep' && m.state !== 'sleeping' && !m.parked) busy = true;   // not a sleeping machine settling
      if (m.discs) for (const [zb, rb] of m.discs) { if (n < 64) { f[n * 4] = p.x + s * zb; f[n * 4 + 1] = p.z + c * zb; f[n * 4 + 2] = rb; f[n * 4 + 3] = mi; n++; } }
      else if (n < 64) { f[n * 4] = p.x; f[n * 4 + 1] = p.z; f[n * 4 + 2] = m.radius ?? 1.9; f[n * 4 + 3] = mi; n++; }
      if (upd) {
        let v = this.vel.get(m);
        if (!v) { v = { x: p.x, z: p.z, vx: 0, vz: 0 }; this.vel.set(m, v); }
        const k = 1 / this.velT;
        v.vx = (p.x - v.x) * k; v.vz = (p.z - v.z) * k; v.x = p.x; v.z = p.z;
      }
    }
    if (upd) this.velT = 0;
    this.nFeet = n;
    return busy;
  }
  // distance from (x, z) to the nearest machine's edge, ahead by `ahead` seconds of its travel; out = the way out
  clearance(x, z, ahead = 0, out = null) {
    let best = 1e9, bx = 0, bz = 0;
    const f = this.feet;
    for (let k = 0; k < this.nFeet; k++) {
      let cx = f[k * 4], cz = f[k * 4 + 1];
      if (ahead) { const v = this.vel.get(this.fleet[f[k * 4 + 3]]); if (v) { cx += v.vx * ahead; cz += v.vz * ahead; } }
      const dx = x - cx, dz = z - cz, d = Math.hypot(dx, dz), e = d - f[k * 4 + 2];
      if (e < best) { best = e; bx = d > 1e-6 ? dx / d : 1; bz = d > 1e-6 ? dz / d : 0; }
    }
    if (out) { out[0] = bx; out[1] = bz; out[2] = best; }
    return best;
  }
  // a moving machine whose path comes near (x, z) in the next second or so: which way to step (sideways off its path)
  danger(x, z, out) {
    let worst = 1e9;
    for (const [m, v] of this.vel) {
      const sp = Math.hypot(v.vx, v.vz);
      if (sp < 0.15) continue;
      const p = m.root.position, rr = (m.radius || 1.9) + 1.3;
      if (Math.hypot(p.x - x, p.z - z) > rr + sp * 1.8 + 1) continue;
      for (const t of [0.4, 0.9, 1.5]) {
        const cx = p.x + v.vx * t, cz = p.z + v.vz * t, d = Math.hypot(x - cx, z - cz) - rr;
        if (d < 0 && d < worst) {
          worst = d;
          // step to the side of its path that we are already on
          const ux = v.vx / sp, uz = v.vz / sp, side = (x - p.x) * uz - (z - p.z) * ux >= 0 ? 1 : -1;
          out[0] = uz * side; out[1] = -ux * side;
        }
      }
    }
    return worst < 0;
  }

  // ---- ground: no water, no steep holes ----
  okAt(x, z) {
    const s = this.sand;
    return s.inside(x, z, 1.4) && s.sample(s.w, x, z) < 0.015;
  }
  // can a worker standing at (x, z) step toward (ux, uz)? looks half a unit ahead
  stepOk(x, z, ux, uz) {
    const s = this.sand, ax = x + ux * 0.5, az = z + uz * 0.5;
    if (!this.okAt(ax, az)) return false;
    const h0 = s.heightAt(x, z), h1 = s.heightAt(ax, az);
    if (h1 - h0 < -0.26 || h1 - h0 > 0.4) return false;      // a steep bank down into a hole, or a wall
    return true;
  }
  // a pit: the spot is well below the ground round it
  pit(x, z) {
    const s = this.sand, h = s.heightAt(x, z);
    let a = 0;
    for (const [dx, dz] of [[1.6, 0], [-1.6, 0], [0, 1.6], [0, -1.6]]) a += s.heightAt(x + dx, z + dz);
    return h < a / 4 - 0.45;
  }
  goodSpot(x, z, me) {
    if (!this.okAt(x, z) || this.pit(x, z) || this.clearance(x, z) < KEEP + 0.4) return false;
    for (const q of this.people) {
      if (q === me || !q.placed) continue;
      if (Math.hypot(q.x - x, q.z - z) < 1.4 || (q.tx != null && Math.hypot(q.tx - x, q.tz - z) < 1.6)) return false;
    }
    const k = this.extras && this.extras.worker;
    if (k && k.placed && Math.hypot(k.x - x, k.z - z) < 1.4) return false;
    return true;
  }

  place(p, v) {
    const [minX, maxX, minZ, maxZ] = winBounds(this.sand, 2);
    for (let t = 0; t < 30; t++) {
      const a = (p.i / this.people.length) * TAU + rnd(-0.6, 0.6), r = v.r * rnd(0.45, 0.85);
      const x = clamp(v.x + Math.sin(a) * r, minX, maxX), z = clamp(v.z + Math.cos(a) * r, minZ, maxZ);
      if (t < 25 && !this.goodSpot(x, z, p)) continue;
      p.x = x; p.z = z; p.y = this.sand.heightAt(x, z); p.yaw = Math.atan2(v.x - x, v.z - z);
      p.placed = true; p.root.visible = true;
      return true;
    }
    return false;
  }

  // where to go next: out to watch a busy machine, or a stroll somewhere on screen (often near the sandbox's edge)
  choose(p, v) {
    const s = this.sand, [minX, maxX, minZ, maxZ] = winBounds(s, 1.8);
    const bLim = (s.bound ?? s.size / 2) - 1.8, bx = s.bound != null ? 0 : (s.ox || 0), bz = s.bound != null ? 0 : (s.oz || 0);
    const busy = this.fleet.filter((m) => m.root.userData.busy && m.state !== 'asleep' && !m.parked && m.kind !== 'crane' && Math.hypot(m.root.position.x - v.x, m.root.position.z - v.z) < v.r + 4);
    const watchy = { clip: 0.75, walkie: 0.55, cone: 0.35, shovel: 0.45 }[p.role];
    for (let t = 0; t < 8; t++) {
      let x, z, look = null;
      if (busy.length && Math.random() < watchy) {
        look = busy[(Math.random() * busy.length) | 0];
        const mp = look.root.position;
        let a = Math.atan2(p.x - mp.x, p.z - mp.z) + rnd(-0.9, 0.9);
        if (t > 3) a = rnd(0, TAU);
        const r = (look.radius || 2) + KEEP + rnd(1, 2.5);
        x = mp.x + Math.sin(a) * r; z = mp.z + Math.cos(a) * r;
      } else if (Math.random() < 0.35 && (Math.abs(v.x - bx) + v.r > bLim || Math.abs(v.z - bz) + v.r > bLim)) {
        // along the edge of the sandbox that is on screen
        const alongX = Math.abs(v.z - bz) + v.r > bLim;
        const e = alongX ? bz + Math.sign((v.z - bz) || 1) * (bLim - 0.4) : bx + Math.sign((v.x - bx) || 1) * (bLim - 0.4);
        const o = (alongX ? v.x : v.z) + rnd(-0.8, 0.8) * v.r;
        x = alongX ? o : e; z = alongX ? e : o;
      } else {
        const a = rnd(0, TAU), r = v.r * Math.sqrt(rnd(0.05, 0.75));
        x = v.x + Math.sin(a) * r; z = v.z + Math.cos(a) * r;
      }
      x = clamp(x, minX, maxX); z = clamp(z, minZ, maxZ);
      if (Math.hypot(x - p.x, z - p.z) < 1.5 || !this.goodSpot(x, z, p)) continue;
      p.tx = x; p.tz = z; p.look = look; p.mode = 'walk';
      p.stay = look ? rnd(4, 9) : rnd(2, 6);
      return true;
    }
    return false;
  }

  update(dt, time) {
    dt = Math.min(dt, 0.1);
    const siteBusy = this.gather(dt);
    const playing = this.playing();
    if (siteBusy && playing) this.lively = LIVELY; else this.lively = Math.max(0, this.lively - dt);
    const active = playing && this.lively > 0;
    const v = this.view();
    const s = this.sand;
    let busy = false;
    for (const p of this.people) {
      if (!p.placed) { if (!this.place(p, v)) continue; busy = true; }
      // well out of sight while the site is busy: slip round to just past the edge of the screen and walk in from there
      if (active && p.flee <= 0 && Math.hypot(p.x - v.x, p.z - v.z) > v.r + 12) {
        const a = Math.atan2(p.x - v.x, p.z - v.z);
        const [minX, maxX, minZ, maxZ] = winBounds(s, 2);
        const x = clamp(v.x + Math.sin(a) * (v.r + 3), minX, maxX), z = clamp(v.z + Math.cos(a) * (v.r + 3), minZ, maxZ);
        if (this.okAt(x, z) && this.clearance(x, z) > KEEP) { p.x = x; p.z = z; p.y = s.heightAt(x, z); p.tx = null; p.mode = 'stand'; p.think = 0; }
      }
      let ux = 0, uz = 0, want = 0;
      // 1. safety first, even when the site is quiet: out of a machine's way, out of water or a hole
      const clr = this.clearance(p.x, p.z, 0, _d);
      if (clr < 1.3) { p.flee = 0.5; p.fx = _d[0]; p.fz = _d[1]; }
      else if (this.danger(p.x, p.z, _d)) { p.flee = 0.6; p.fx = _d[0]; p.fz = _d[1]; }
      else if (!this.okAt(p.x, p.z) || this.pit(p.x, p.z)) {
        // walk up out of it: the best way of eight
        let bs = -1e9;
        for (let k = 0; k < 8; k++) {
          const a = k / 8 * TAU, x = p.x + Math.sin(a) * 1.2, z = p.z + Math.cos(a) * 1.2;
          const sc = s.heightAt(x, z) - s.sample(s.w, x, z) * 20 - (s.inside(x, z, 1.4) ? 0 : 50);
          if (sc > bs) { bs = sc; p.fx = Math.sin(a); p.fz = Math.cos(a); }
        }
        p.flee = 0.3;
      }
      if (p.flee > 0) {
        p.flee -= dt;
        ux = p.fx; uz = p.fz; want = SIDESTEP;
        p.mode = 'stand'; p.tx = null; p.think = rnd(0.5, 1.5); p.wave = 0;
      } else if (active) {
        // 2. the stroll
        if (p.mode === 'walk' && p.tx != null) {
          const dx = p.tx - p.x, dz = p.tz - p.z, d = Math.hypot(dx, dz);
          if (d < 0.35) { p.mode = 'stand'; p.tx = null; p.think = p.stay; }
          else {
            ux = dx / d; uz = dz / d; want = Math.min(WALK, 0.4 + d);
            // steer round machines and the other workers
            if (clr < KEEP + 0.6) { const k = (KEEP + 0.6 - clr) * 1.2; ux += _d[0] * k; uz += _d[1] * k; }
            for (const q of this.people) {
              if (q === p || !q.placed) continue;
              const ex = p.x - q.x, ez = p.z - q.z, e = Math.hypot(ex, ez);
              if (e < 0.9 && e > 1e-4) { ux += ex / e * (0.9 - e) * 2; uz += ez / e * (0.9 - e) * 2; }
            }
            const L = Math.hypot(ux, uz) || 1; ux /= L; uz /= L;
            if (!this.stepOk(p.x, p.z, ux, uz)) { p.mode = 'stand'; p.tx = null; p.think = rnd(0.3, 1); want = 0; }
          }
        } else if ((p.think -= dt) <= 0) {
          p.think = rnd(1.5, 3);
          if (!this.choose(p, v)) p.mode = 'stand';
        }
      } else if (p.mode === 'walk') { p.mode = 'stand'; p.tx = null; p.think = rnd(0.5, 2); }
      // 3. move: ease the speed, take the step if the ground allows
      p.sp += (want - p.sp) * Math.min(1, dt * 6);
      if (p.sp < 0.02 && want === 0) p.sp = 0;
      if (p.sp > 0) {
        if (want > 0) { p.vx = ux; p.vz = uz; }
        const nx = p.x + p.vx * p.sp * dt, nz = p.z + p.vz * p.sp * dt;
        if (p.flee > 0 ? s.inside(nx, nz, 1.2) && s.sample(s.w, nx, nz) < 0.04 : this.okAt(nx, nz)) { p.x = nx; p.z = nz; }
        p.yaw = turn(p.yaw, Math.atan2(p.vx, p.vz), dt * 8);
        p.walk += dt * p.sp * 6.5;
        busy = true;
      } else {
        // standing: face the machine being watched, or the camera after a wave
        let fx = null, fz = 0;
        if (p.faceCam > 0) { p.faceCam -= dt; fx = p.x + TO_CAM[0]; fz = p.z + TO_CAM[1]; }
        else if (p.look) { fx = p.look.root.position.x; fz = p.look.root.position.z; }
        if (fx != null) {
          const yw = turn(p.yaw, Math.atan2(fx - p.x, fz - p.z), dt * 3);
          if (Math.abs(yw - p.yaw) > 0.002) { p.yaw = yw; busy = true; }
        }
        const lk = p.look;
        if (active && lk && lk.root.userData.busy && Math.hypot(lk.root.position.x - p.x, lk.root.position.z - p.z) < 9 && (p.waveCd -= dt) < 0) {
          p.wave = 2; p.waveCd = rnd(20, 40);
        }
      }
      // 4. pose
      p.y += (s.heightAt(p.x, p.z) - p.y) * Math.min(1, dt * 10);
      busy = this.pose(p, dt, time, active) || busy;
      p.root.position.set(p.x, p.y, p.z);
      p.root.rotation.set(0, p.yaw, 0);
    }
    return busy;
  }

  pose(p, dt, time, active) {
    let busy = false;
    const sw = Math.sin(p.walk) * Math.min(1, p.sp / WALK);
    p.legs[0].rotation.x = sw * 0.6; p.legs[1].rotation.x = -sw * 0.6;
    const L = p.arms[0], R = p.arms[1];
    // left arm: swings, or holds the clipboard up in front
    if (p.role === 'clip') L.rotation.set(-0.85 + sw * 0.1, 0, 0.15);
    else L.rotation.set(-sw * 0.5, 0, 0);
    // right arm
    if (p.wave > 0) {
      p.wave -= dt; busy = true;
      R.rotation.set(0, 0, 2.5 + 0.35 * Math.sin(time * 9));
      return busy;
    }
    if (p.role === 'walkie') {
      const want = p.radioT > 0 ? 1 : 0;
      if (p.radioT > 0) p.radioT -= dt;
      const r0 = p.radio;
      p.radio += clamp(want - p.radio, -dt * 3, dt * 3);
      if (p.radio !== r0) busy = true;
      const k = p.radio * p.radio * (3 - 2 * p.radio);
      // hand up by the ear, the radio by the cheek
      R.rotation.set(sw * 0.5 * (1 - k) - 2.3 * k, 0, -0.1 * k);
      return busy;
    }
    if (p.role === 'clip' && active && p.sp === 0 && p.look) {
      // jotting a note
      R.rotation.set(-0.95 + Math.sin(time * 7) * 0.06, 0, -0.25);
      busy = true;
      return busy;
    }
    if (p.role === 'shovel') { R.rotation.set(-1.17 + sw * 0.06, 0, -0.05); return busy; }   // holding the handle on the shoulder
    R.rotation.set(p.role === 'cone' ? sw * 0.2 : sw * 0.5, 0, p.role === 'cone' ? 0.05 : 0);
    return busy;
  }
}

function turn(a, b, k) {
  let d = b - a;
  while (d > Math.PI) d -= TAU;
  while (d < -Math.PI) d += TAU;
  return a + d * Math.min(1, k);
}
const _d = [0, 0, 0];
