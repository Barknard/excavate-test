// Big chunky sand grains (Eddie's pick "G2"): real little lumps of sand that fly off the shovel and the
// bucket teeth, bounce once, land and pile up, then tumble a short way down the slope.
//
// A grain can carry real sand. That sand is taken out of the world before the grain is thrown and put back
// (sand.addMound) exactly where it lands, so the total amount of sand never changes. Grains with no sand
// in them are only for show (the chips flicked up by a machine, the lumps rolling down a slide).
// If the pool is ever full, sand that wanted to fly is put down at once instead, so nothing is lost.
//
// One InstancedMesh, one draw call. Nothing allocates per frame.
//
// Public API:
//   new Grains(sand, particles)    .mesh goes in the scene
//   fling(x, y, z, vol, moist, n, speed, up, dirx, dirz, mat)  throw n grains outward (toward dir if given)
//   drop(x, y, z, vol, moist, n, spread, mat)                  let n grains fall from above, a pouring stream
//   chips(x, y, z, n, moist, speed, mat)                       grains for show only, flicked up
//   roll(x, z, dirx, dirz, moist, mat)                         one grain for show tumbling down a slope
//   stream(x, y, z, vx, vy, vz, vol, moist, n, jit, mat, to)    n grains of real sand thrown with velocity v (each a
//                                                               little different), a steady pouring stream; to: what
//                                                               catches them in the air (below), or null
//   pourLoad(o, want, x, y, z, vx, vy, vz, jit, to)            pour a machine's load out as a stream of real grains
//   toss(vol, x, y, z, tx, ty, tz, moist, mat, to)             a scoop's grains thrown up into the bucket
//   inFlight()                                                 sand still in the air (for tests)
//   update(dt)                                                 returns true while any grain is alive
//   setFleet(fleet)                                            the machines, whose bodies the grains bounce off
//                                                               (row 67; also picked up from pourLoad's machine)
//   mat (optional, last): the kind of ground (index into GROUND in sim.js). It colours and sizes the grains (gravel
//   comes off as bigger grey stones) and is laid down where real sand lands. Left out: grains take the colour of the
//   ground they start over, and their sand lands without changing the kind of ground.
//
// Catching: a grain may be thrown at something that catches it in the air: a truck's bed, a bucket (fling's, drop's
// and stream's last argument, `to`). Every frame each such grain asks to.catchGrain(x, y, z, frame) (true: it has
// reached the heap there) and then hands its sand over with to.takeGrain(vol, moist, mat), which returns how much it
// took (a full bed takes no more: the rest falls on, over the side). to.incoming is the sand on its way to it (kept
// here), so a bucket or bed does not ask for more than it can hold. A grain that misses lands on the ground as any
// other. partLocal() below helps a catchGrain: the grain in the own frame of the part that holds the load.

import * as THREE from 'three';
import { Pour } from './isoflow.js';
import { noise } from './granular.js';
import { streamMesh, streamRecipe } from './cargolook.js';
import { GROUND } from './sim.js';
import { KIND, gradeRadius, GRADES, stoneKind, strengthAt, GROUND as media, restitution } from './materials.js';
const cohesive = m => m===KIND.concrete || m===KIND.asphaltemulsion;
const downAxis=new THREE.Vector3(0,-1,0);
import { feet } from './contact.js';
import { Mpm, MPM } from './mpm.js';

const MAX = 720;
const FEWER = 0.65;   // bigger grains, fewer of them (see size)
const DEAD = 0, FLY = 1, ROLL = 2, REST = 3, PILE = 4;
// The hybrid (?grains=hybrid, grain-methods-research.md method 4; held behind the flag until Eddie picks): a grain
// that lands does not melt into the ground at once. It stays a real grain (PILE) carrying its sand, knocks against the
// other grains (position-based contacts, a spatial hash) and the ground, slides on a steep heap, and melts into the
// column under it once it has lain still a moment. A cap on how many lie about, and on the time the contacts take,
// keeps it inside the frame: past either, the oldest melt early. Off (the default): everything as before.
export const HYBRID = typeof location !== 'undefined' && /[?&]grains=hybrid\b/.test(location.search || '');
const MELT = 0.12;        // still this long (s), a lying grain melts into the ground
const PILE_AGE = 3;       // the longest a grain lies about
const PILE_CAP = 420;     // the most lying about at once (research: 400 to 600 on the iPad 2019 at 1.5 ms)
const COL_MS = 1.2;       // past this a frame, the contacts run every other frame and the oldest melt
const HB = 2048, HCELL = 0.3;   // the contact hash: buckets, cell size (world units)
const CR = 0.75;          // contact radius as a share of a grain's drawn size
const GRAV = 10.5;
// row 67: the machines' bodies the grains bounce off (see bodies): at most this many machines and drums, a body no
// taller than BODY_TOP above its base (cab and bed; an arm or boom held up high is not a body), and how fast a grain on
// a roof slides off it
const MBODY = 56, MDRUM = 160, BODY_TOP = 2.0, ROOF_SLIDE = 1.6;
// grain colours per kind of ground: dry, damp, soaked
import {mineral} from './granular.js';
const HIDE = new THREE.Matrix4().makeScale(0, 0, 0);
const CATCH_AGE = 0.08;   // a grain is caught only after this long in the air (it starts at the lip, right by the load)
const _cv = new THREE.Vector3();

// about how much sand one grain of a pour carries (cell-height units). A grain of this size (0.1 to 0.2 across) holds
// about as much sand as its own lump would, so a pour of real grains looks as big as the sand it moves.
export const GRAIN_VOL = 0.5;

// For a catcher's catchGrain: (x, y, z) in the own frame of `part` (a bucket or a tipper body). o keeps the part's
// inverse matrix for the frame (one inversion a frame, however many grains ask). The answer is shared: use it at once.
export function partLocal(o, part, x, y, z, frame) {
  if (o._gF !== frame || o._gP !== part) {
    o._gF = frame; o._gP = part;
    part.updateWorldMatrix(true, false);
    (o._gInv || (o._gInv = new THREE.Matrix4())).copy(part.matrixWorld).invert();
  }
  return _cv.set(x, y, z).applyMatrix4(o._gInv);
}

export class Grains {
  constructor(sand, particles) {
    this.sand = sand;
    this.particles = particles;
    this.mesh = streamMesh(MAX);
    this.serial=0;this.appearance=new Uint32Array(MAX);
    this.pour=new Pour(this.mesh);this.close=true;
    this.hoses=new Map();
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false; this.mesh.receiveShadow = false;
    this.mesh.renderOrder = 1;
    const c = new THREE.Color();
    for (let i = 0; i < MAX; i++) { this.mesh.setMatrixAt(i, HIDE); this.mesh.setColorAt(i, c.set(1, 1, 1)); }
    this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.st = new Uint8Array(MAX);
    this.p = new Float32Array(MAX * 3);
    this.v = new Float32Array(MAX * 3);
    this.ax = new Float32Array(MAX * 3);   // spin axis
    this.ang = new Float32Array(MAX);
    this.spin = new Float32Array(MAX);
    this.r = new Float32Array(MAX);
    this.vol = new Float32Array(MAX);
    this.moist = new Float32Array(MAX);
    this.gm = new Int8Array(MAX);          // kind of ground the grain's sand is (-1: lands without changing the ground)
    this.rc = new Int8Array(MAX).fill(-1); // what catches it in the air (an index into recv), -1: nothing
    this.recv = []; this.recvN = [];       // the catchers grains are on their way to, and how many to each
    this.frame = 0;
    this.t = new Float32Array(MAX);        // time left in the current state
    this.bounced = new Uint8Array(MAX);
    // the hybrid's: how long each has lain still, its age lying, the contact hash, how many lie about, timing
    this.hybrid = HYBRID;
    this.still = new Float32Array(MAX); this.age = new Float32Array(MAX);
    this.hHead = new Int32Array(HB); this.hNext = new Int32Array(MAX);
    this.pileN = 0; this.colMs = 0; this.colSkip = 0; this.contacts = 0;
    // row 67: the machines' bodies, as upright drums (contact.js's footprint circles, up to the body's height), rebuilt
    // each frame: [x, z, r, base, top] per drum, and per machine its bounds and drum range (see bodies, bodyHit)
    this.fleet = null; this.drum = new Float32Array(MDRUM * 5); this.nDrum = 0; this.hits = 0;
    this.mb = new Float32Array(MBODY * 4); this.mr = new Int16Array(MBODY * 2); this.mo = []; this.nM = 0;
    // row 67, the hybrid: buckets and blades take the lying grains too (sim.js cutBelow and bladePush call these); pb:
    // the lying grains' bounds last frame, so a cut far from them costs nothing
    this.pb = new Float32Array([Infinity, -Infinity, Infinity, -Infinity]); this.scooped = 0; this.pushed = 0;
    sand.grainCut = (x, z, r, cutY) => this.scoop(x, z, r, cutY);
    sand.grainPush = (cx, cz, fx, fz, halfW, step) => this.shove(cx, cz, fx, fz, halfW, step);
    // row 67, Eddie's pick (?grains=mpm, method 7): real sand in flight moves as material points (mpm.js); the lumps
    // with no sand in them (chips, rolls) stay grains here. Its mesh rides on this one, so the scene needs nothing new.
    this.mpm = MPM ? new Mpm(sand) : null;
    if (this.mpm) { this.mesh.add(this.mpm.mesh); this.mesh.add(this.mpm.skin); }
    if (this.mpm) sand.grainBlade = (cx, cz, fx, fz, halfW, cutY, got, moist, km, adv) => this.mpm.push(cx, cz, fx, fz, halfW, cutY, got, moist, km, adv);
    this.free = new Int32Array(MAX);
    for (let i = 0; i < MAX; i++) this.free[i] = MAX - 1 - i;
    this.nFree = MAX;
    this.alive = 0;
    this.hi = -1;
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._a = new THREE.Vector3();
    this._s = new THREE.Vector3(); this._pos = new THREE.Vector3(); this._c = new THREE.Color();
  }

  rnd(a) { return (Math.random() - 0.5) * a; }

  setFleet(fleet) { this.fleet = fleet || null; }

  // row 67, the hybrid: a bucket (or anything) cutting the ground down to cutY in a disc of radius r round (x, z) takes
  // the lying grains there with it: each goes back into the ground right where it lies (so the cut picks its sand up
  // in the same call) and is gone from view
  scoop(x, z, r, cutY) {
    if (!this.pileN) return;
    const B = this.pb, R = r + 0.3;
    if (x + R < B[0] || x - R > B[1] || z + R < B[2] || z - R > B[3]) return;
    const P = this.p, s = this.sand;
    for (let i = 0; i <= this.hi; i++) {
      if (this.st[i] !== PILE) continue;
      const i3 = i * 3, dx = P[i3] - x, dz = P[i3 + 2] - z, ri = r + this.r[i] * 0.5;
      if (dx * dx + dz * dz > ri * ri || P[i3 + 1] + this.r[i] * CR < cutY) continue;
      if (this.vol[i] > 0) this.deposit(P[i3], P[i3 + 2], this.vol[i], this.moist[i], this.gm[i]);
      this.vol[i] = 0; this.st[i] = REST; this.t[i] = 0.04;
      this.scooped++;
    }
  }

  // row 67, the hybrid: a blade (cutting edge's middle cx, cz, going fx, fz, half as wide as halfW, `step` forward since
  // last frame) pushes the lying grains in its way: those between the tracks and just past the edge are put in front
  // of it and go along at its speed, so they ride ahead with the heap
  shove(cx, cz, fx, fz, halfW, step) {
    if (!this.pileN || !(step > 0)) return;
    const B = this.pb, R = halfW + 1;
    if (cx + R < B[0] || cx - R > B[1] || cz + R < B[2] || cz - R > B[3]) return;
    const P = this.p, V = this.v, sp = Math.min(4, step * 60), rx = fz, rz = -fx;
    for (let i = 0; i <= this.hi; i++) {
      if (this.st[i] !== PILE) continue;
      const i3 = i * 3, dx = P[i3] - cx, dz = P[i3 + 2] - cz, gr = this.r[i] * CR;
      const a = dx * fx + dz * fz, b = dx * rx + dz * rz;
      if (a < -0.7 || a > step + gr || b > halfW + gr || b < -halfW - gr) continue;
      const na = step + gr + Math.random() * 0.06;
      P[i3] = cx + fx * na + rx * b; P[i3 + 2] = cz + fz * na + rz * b;
      const vf = V[i3] * fx + V[i3 + 2] * fz;
      if (vf < sp) { V[i3] += (sp - vf) * fx; V[i3 + 2] += (sp - vf) * fz; }
      this.still[i] = 0;
      this.pushed++;
    }
  }

  // row 67: the machines' bodies this frame, as upright drums (contact.js feet(): the body's circles, not a low bucket)
  bodies() {
    this.nDrum = 0; this.nM = 0;
    const F = this.fleet;
    if (!F) return;
    const D = this.drum, B = this.mb, R = this.mr, O = this.mo;
    for (let q = 0; q < F.length && this.nM < MBODY; q++) {
      const m = F[q];
      if (!m || !m.root || !m.spec || m.kind === 'crane') continue;
      const f = feet(m), nb = m.nBody || f.length, rp = m.root.position, h = m.heading || 0, sn = Math.sin(h), cs = Math.cos(h);
      const hs = m.halfSize || m.spec.halfSize, top = rp.y + Math.min(BODY_TOP, (hs ? hs.y : 2) * 0.8);
      const d0 = this.nDrum;
      let ext = 0;
      for (let k = 0; k < nb && this.nDrum < MDRUM; k++) {
        const c = f[k], o = this.nDrum++ * 5;
        D[o] = rp.x + sn * c[0] + cs * c[2]; D[o + 1] = rp.z + cs * c[0] - sn * c[2]; D[o + 2] = c[1]; D[o + 3] = rp.y - 0.2; D[o + 4] = top;
        const e = Math.sqrt(c[0] * c[0] + c[2] * c[2]) + c[1];
        if (e > ext) ext = e;
      }
      if (this.nDrum === d0) continue;
      const mo = this.nM * 4;
      B[mo] = rp.x; B[mo + 1] = rp.z; B[mo + 2] = ext + 0.3; B[mo + 3] = top;
      R[this.nM * 2] = d0; R[this.nM * 2 + 1] = this.nDrum; O[this.nM] = m;
      this.nM++;
    }
    // row 67: and the things lying out on the sand (the crane's rocks, the log, the toys: Extras, crane.props): each a
    // short drum the grains land on or bounce off, so none pass through a rock
    const cr = F.find((m) => m && m.kind === 'crane'), toys = cr && cr.props && cr.props.toys;
    if (toys) for (const t of toys) {
      if (this.nM >= MBODY || this.nDrum >= MDRUM) break;
      if (t.st !== 'out' || !t.spec || !(t.spec.h >= 0.15)) continue;
      const r = t.spec.r * 0.8, o = this.nDrum * 5, mo = this.nM * 4, top = t.y + t.spec.h;
      D[o] = t.x; D[o + 1] = t.z; D[o + 2] = r; D[o + 3] = t.y - 0.2; D[o + 4] = top;
      B[mo] = t.x; B[mo + 1] = t.z; B[mo + 2] = r + 0.3; B[mo + 3] = top;
      R[this.nM * 2] = this.nDrum; R[this.nM * 2 + 1] = ++this.nDrum; O[this.nM] = t;
      this.nM++;
    }
  }

  // row 67: keep grain i (at x, y, z; x0, y0, z0: where it was a step ago, gr: its size) out of the machines' bodies
  // (all but `skip`, the bed or bucket it is on its way to). From above it lands on the roof and slides off; from the
  // side it is put back outside and loses the speed it had into the body. A grain in the air is only stopped if it was
  // outside a step ago (one thrown from inside a body, as from a bucket tipped over the cab, flies on); one on the ground
  // (x0, z0 NaN) is always pushed out, so a machine shoves the grains it drives into aside.
  // Writes the new place to P (returns true if it moved).
  // (P, V: whose places and speeds; the material points' too, mpm.js)
  bodyHit(i, x, y, z, x0, y0, z0, gr, skip, P = this.p, V = this.v) {
    const B = this.mb, R = this.mr, D = this.drum, i3 = i * 3;
    let hit = false;
    for (let q = 0; q < this.nM; q++) {
      const mo = q * 4, lim = B[mo + 2];
      if (y > B[mo + 3] + gr) continue;
      const ex = x - B[mo], ez = z - B[mo + 1];
      if (ex > lim || ex < -lim || ez > lim || ez < -lim || this.mo[q] === skip) continue;
      for (let k = R[q * 2], ke = R[q * 2 + 1]; k < ke; k++) {
        const o = k * 5, r = D[o + 2] + gr * 0.5, top = D[o + 4];
        const dx = x - D[o], dz = z - D[o + 1], d2 = dx * dx + dz * dz;
        if (d2 >= r * r || y < D[o + 3] || y > top + gr * 0.6) continue;
        const roof = y0 >= top - 0.05, ex0 = x0 - D[o], ez0 = z0 - D[o + 1];
        if (!roof && ex0 * ex0 + ez0 * ez0 < r * r) continue;
        const d = Math.sqrt(d2), ux = d > 1e-4 ? dx / d : 1, uz = d > 1e-4 ? dz / d : 0;
        if (roof) {
          // on the roof: sits on it and slides off outward
          y = top + gr * 0.6;
          if (V[i3 + 1] < 0) V[i3 + 1] = 0;
          V[i3] = V[i3] * 0.6 + ux * ROOF_SLIDE; V[i3 + 2] = V[i3 + 2] * 0.6 + uz * ROOF_SLIDE;
        } else {
          // against the side: back outside, the speed into the body gone, a little off the rest
          x = D[o] + ux * r; z = D[o + 1] + uz * r;
          const vn = V[i3] * ux + V[i3 + 2] * uz;
          if (vn < 0) { V[i3] -= vn * ux * 1.2; V[i3 + 2] -= vn * uz * 1.2; }
          V[i3] *= 0.7; V[i3 + 2] *= 0.7;
        }
        hit = true;
      }
    }
    if (hit) { P[i3] = x; P[i3 + 1] = y; P[i3 + 2] = z; this.hits++; }
    return hit;
  }

  // put sand back softly: a wide, low patch, so a grain's worth of sand never makes a spike
  deposit(x, z, vol, moist, mat = -1) {
    if (!(vol > 0)) return;
    const main = this.sand;
    const s = main.far?.sites && !main.inside(x,z) ? main.far.sites.at(x,z,true) : main;
    const lim = s.size / 2 - 0.05, ox = s.ox || 0, oz = s.oz || 0;   // ox, oz: the box's middle (sim.js)
    x = ox + Math.max(-lim, Math.min(lim, x - ox)); z = oz + Math.max(-lim, Math.min(lim, z - oz));
    const grade=GRADES[mat]||GRADES[0];
    const spread=1+.45*grade.yieldShare+.19*(GROUND[mat]?.roll||0)-.42*grade.spread;
    const rc=spread*Math.sqrt(vol/(Math.PI*.02));          // cells: peak height about 0.04
    s.addMound(x, z, Math.min(0.7, Math.max(1.5, rc) * s.dx), vol, moist, mat);
  }

  colour(i, moist, g = 0) {
    const id=this.appearance[i];
    this.mesh.setColorAt(i,mineral(this._c,g,moist,id));
    this.colorsDirty = true;
  }

  spawn(x, y, z, vx, vy, vz, r, vol, moist, state = FLY, mat = -1, to = null) {
    if (this.mpm && state === FLY && vol > 0) {
      // (method 7: the sand goes as points; what doesn't fit under their cap goes straight where it was going)
      const put = this.mpm.add(x, y, z, vx, vy, vz, vol, moist, mat, to, 0);
      if (put < vol - 1e-7) { const rest = vol - put, took = to ? to.takeGrain(rest, moist, mat) : 0; this.deposit(x, z, rest - took, moist, mat); }
      return -1;
    }
    if (!this.nFree) {
      // no grain free: the sand goes straight where it was going (into the catcher, else the ground below)
      const took = to && vol > 0 ? to.takeGrain(vol, moist, mat) : 0;
      this.deposit(x, z, vol - took, moist, mat);
      return -1;
    }
    // the kind it is made of (or, for show, the kind of ground it starts over): its colour and size
    const g = mat >= 0 && mat < GROUND.length ? mat : this.sand.materialAt(x, z);
    r *= GROUND[g].grain;
    const i = this.free[--this.nFree];
    this.appearance[i]=Math.imul(++this.serial,0x9e3779b1);
    this.alive++;
    if (i > this.hi) this.hi = i;
    const i3 = i * 3;
    this.st[i] = state;
    this.p[i3] = x; this.p[i3 + 1] = y; this.p[i3 + 2] = z;
    this.v[i3] = vx; this.v[i3 + 1] = vy; this.v[i3 + 2] = vz;
    const a = this._a.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
    this.ax[i3] = a.x; this.ax[i3 + 1] = a.y; this.ax[i3 + 2] = a.z;
    this.ang[i] = Math.random() * 6.283;
    this.spin[i] = 4 + Math.random() * 8;
    this.r[i] = vol>0 ? r : r*.33; this.vol[i] = vol; this.moist[i] = moist;
    this.bounced[i] = 0;
    this.t[i] = state === ROLL ? 0.5 + Math.random() * 0.6 : 3;
    this.gm[i] = g;
    this.rc[i] = -1;
    if (to && vol > 0 && state === FLY) this.aim(i, to);
    const loose = g===8 ? 1 : g;
    streamRecipe(this.mesh,i,loose,moist);
    this.colour(i, moist, loose);
    return i;
  }

  // grain i is on its way to catcher `to`
  aim(i, to) {
    let k = this.recv.indexOf(to);
    if (k < 0) { k = this.recv.indexOf(null); if (k < 0) { if (this.recv.length >= 127) return; k = this.recv.length; this.recv.push(null); this.recvN.push(0); } this.recv[k] = to; }
    this.rc[i] = k; this.recvN[k]++;
    to.incoming = (to.incoming || 0) + this.vol[i];
  }
  // grain i is no longer on its way to anything (caught, landed, gone)
  release(i) {
    const k = this.rc[i];
    if (k < 0) return;
    this.rc[i] = -1;
    const o = this.recv[k];
    o.incoming = this.recvN[k] > 1 ? Math.max(0, (o.incoming || 0) - this.vol[i]) : 0;
    if (--this.recvN[k] <= 0) { this.recvN[k] = 0; this.recv[k] = null; }
  }

  // damp sand comes off in bigger clumps than dry sand. Eddie, Dec 15: "larger more visible particles": about one and
  // a half times the old size, and a third fewer of them (fling and drop), so the pool and the iPad's load stay the same
  size(moist) { return (0.1 + Math.random() * 0.085) * (1 + Math.min(1, moist) * 0.45); }

  fling(x, y, z, vol, moist, n, speed = 2, up = 3, dirx = 0, dirz = 0, mat = -1, to = null) {
    n = Math.max(1, Math.round(n * FEWER));
    const each = vol > 0 ? vol / n : 0, aimed = dirx || dirz;
    for (let k = 0; k < n; k++) {
      let cx, cz;
      if (aimed) { const a = Math.atan2(dirz, dirx) + this.rnd(1.6); cx = Math.cos(a); cz = Math.sin(a); }
      else { const a = Math.random() * 6.283; cx = Math.cos(a); cz = Math.sin(a); }
      const sp = speed * (0.45 + Math.random() * 0.8);
      this.spawn(x + this.rnd(0.2), y + 0.05 + Math.random() * 0.1, z + this.rnd(0.2), cx * sp, up * (0.55 + Math.random() * 0.6), cz * sp, this.size(moist), each, moist, FLY, mat, to);
    }
  }

  drop(x, y, z, vol, moist, n, spread = 0.4, mat = -1, to = null) {
    n = Math.max(1, Math.round(n * FEWER));
    const each = vol > 0 ? vol / n : 0;
    const drift=cohesive(mat) ? .075 : .5;
    if(cohesive(mat))spread*=.31;
    for (let k = 0; k < n; k++) {
      // staggered heights, so a pour arrives as a stream rather than all at once
      this.spawn(x + this.rnd(spread), y + Math.random() * 0.5, z + this.rnd(spread), this.rnd(drift), -0.3 - Math.random() * 0.8, this.rnd(drift), this.size(moist), each, moist, FLY, mat, to);
    }
  }

  // a steady stream of real sand: n grains sharing vol, all thrown about the same way (v) from about the same place
  // (jit: how far apart they start, and how much their speeds differ). No grains are left out here (unlike fling and
  // drop): the caller picks n from how much sand goes this frame (about GRAIN_VOL each, see stream users).
  stream(x, y, z, vx, vy, vz, vol, moist, n, jit = 0.2, mat = -1, to = null) {
    if (!(vol > 0) || n < 1) return;
    if(cohesive(mat))jit*=.31;
    const each = vol / n, sj = (cohesive(mat) ? .045 : .25) + jit;
    for (let k = 0; k < n; k++) {
      this.spawn(x + this.rnd(jit), y + this.rnd(jit * 0.5), z + this.rnd(jit), vx + this.rnd(sj), vy + this.rnd(sj * 0.6), vz + this.rnd(sj), this.size(moist), each, moist, FLY, mat, to);
    }
  }

  // Pour up to `want` of machine o's load (o.load, o.loadMoist, o.loadMat) out as a stream of real grains this frame,
  // from (x, y, z) at about velocity v: whole grains of about GRAIN_VOL each, so a slow pour throws a grain every few
  // frames rather than many tiny ones (what is owed is kept on o and thrown with the next grain; the last of the load
  // goes as it is). `to`: what catches them (a truck's bed), or null for the ground. Returns the sand thrown.
  pourLoad(o, want, x, y, z, vx, vy, vz, jit = 0.2, to = null) {
    if (this.fleet === null && o.fleet) this.fleet = o.fleet;   // (the machines, for row 67's bodies)
    const L = o.load;
    if (!(L > 1e-9) || !(want > 0)) { if (!(L > 1e-9)) o._gOwe = 0; return 0; }
    o._gOwe = (o._gOwe || 0) + Math.min(want, L);
    let v;
    if (o._gOwe >= L - 1e-6 || L < GRAIN_VOL * 0.5) v = L;
    else { const n = Math.floor(o._gOwe / GRAIN_VOL); if (!n) return 0; v = n * GRAIN_VOL; }
    o._gOwe = Math.max(0, o._gOwe - v);
    o.load = L - v > 1e-7 ? L - v : 0;
    const tally=o.loadK, h=o.hheap||o.heap;
    let left=v;
    const emit=(amount,kind)=>this.stream(x,y,z,vx,vy,vz,amount,o.loadMoist||0,
      Math.max(1,Math.round(amount/GRAIN_VOL)),jit,kind,to);
    if(tally && h){
      const lip=this.lipSample??={};
      let kind=h.pick?.(lip) ? lip.kind : o.loadMat;
      // Prefer what's at the lip. Never discharge more of a recipe than
      // was received. The remainder may cross into the next layer.
      while(left>1e-10){
        if(!(tally[kind]>0))kind=o.loadMat;
        if(!(tally[kind]>0))break;
        const part=Math.min(left,tally[kind]);
        tally[kind]-=part;left-=part;emit(part,kind);
        let most=0;
        for(let k=1;k<tally.length;k++)if(tally[k]>tally[most])most=k;
        if(!tally[most])break;
        o.loadMat=kind=most;
      }
    }
    if(left>0)emit(left,o.loadMat??-1);
    return v;
  }

  // A scoop's grains: throw `vol` just cut from the ground at (x, y, z) as grains of about `each` (a frame's bite too
  // small for a whole grain goes now and then, on average all of it) up into the bucket (`to`, which catches them: its takeGrain puts them in the load), aimed to reach (tx, ty, tz) in
  // about T seconds. Returns the sand thrown; the caller puts the rest straight into the load.
  toss(vol, x, y, z, tx, ty, tz, moist, mat, to, each = 0.3, T = 0.22) {
    // The rest stays against the cutting edge and is credited directly
    // to the load by the caller. Damp cohesive cuts rarely scatter.
    vol *= (.15 + .85*(GROUND[mat]?.delivery.ballistic ?? .4))*(1-.64*Math.min(1,moist));
    if (this.sand.sample(this.sand.w,x,z)>.02) return 0;
    T *= .78;
    const n = Math.min(3, Math.floor(vol / each + Math.random()));   // on average vol / each grains
    if (n < 1 || !(vol > 0)) return 0;
    const v = vol, vx = (tx - x) / T, vy = (ty - y) / T + 0.5 * GRAV * T, vz = (tz - z) / T;
    for (let k = 0; k < n; k++) this.spawn(x + this.rnd(.09), y + .015, z + this.rnd(.09), vx + this.rnd(.14), vy + this.rnd(.1), vz + this.rnd(.14), this.size(moist) * .46, v / n, moist, FLY, mat, to);
    return v;
  }

  // row 67, method 7 (?grains=mpm), the machine the child drives:
  // share: how much of its bucket's bite is thrown up into the bucket as sand points (all of it, while there's room;
  // otherwise `base`, as before). The points fly in, the bucket's steel carries them, and it takes them as its load.
  share(to, base) { const M = this.mpm; return M && to && to.selected && M.n < M.pushCap ? 1 : base; }
  // spill: what rolls off its blade's end (a grader's or plow's windrow) as points, moving (vx, vz) off the blade;
  // returns the sand taken (0: not ours or no room, the caller lays it down as before)
  spill(by, x, z, vol, moist, mat, vx, vz) {
    const M = this.mpm, s = this.sand;
    if (!M || !by || !by.selected || M.n >= M.pushCap || !(vol > 0) || !s.inside(x, z, 0.2)) {
      if (by && by._spill && by._spill.v > 0 && s.inside(x, z)) { s.addMound(x, z, 0.3, by._spill.v, moist, mat); by._spill.v = 0; }   // (what it still held)
      return 0;
    }
    const PV = M.pv, o = by._spill || (by._spill = { v: 0 });
    (this.spillers || (this.spillers = new Set())).add(by);
    o.v += vol;
    while (o.v >= PV && M.n < M.pushCap + 20) { M.add(x + this.rnd(0.15), s.heightAt(x, z) + 0.12 + Math.random() * 0.1, z + this.rnd(0.15), vx + this.rnd(0.2), 0.4, vz + this.rnd(0.2), PV, moist, mat, null, 0); o.v -= PV; }
    if (o.v > PV * 3) { s.addMound(x, z, 0.3, o.v - PV, moist, mat); o.v = PV; }   // (no room: the rest lies down)
    return vol;
  }

  chips(x, y, z, n, moist = 0.2, speed = 1.6, mat = -1) { this.fling(x, y, z, 0, moist, n, speed, .78, 0, 0, mat); }

  roll(x, z, dirx, dirz, moist = 0.2, mat = -1) {
    const s = this.sand;
    if (!s.inside(x, z, 0.1) || this.nFree < MAX * 0.25) return;
    const r = this.size(moist) * 0.9;
    this.spawn(x, s.heightAt(x, z) + r, z, dirx * 1.1, 0, dirz * 1.1, r, 0, moist, ROLL, mat);
  }

  queueHose(machine,p,y,g,wet,dt){
    let line=this.hoses.get(machine);
    if(!line){line={p:new THREE.Vector3(),time:0};this.hoses.set(machine,line);}
    line.p.copy(p);line.y=y;line.g=g;line.wet=wet;line.time+=dt;line.age=0;
  }

  clear() {
    this.hoses.clear();
    this.pour.clear();
    if (this.mpm) this.mpm.clear();
    if (this.spillers) { for (const o of this.spillers) o._spill.v = 0; this.spillers.clear(); }
    for (let i = 0; i <= this.hi; i++) if (this.st[i]) { this.release(i); this.vol[i] = 0; this.kill(i); }
    this.hi = -1; this.mesh.count = 0; this.sand.slideN = 0;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  inFlight() {
    let v = this.mpm ? this.mpm.inFlight() : 0;
    if (this.spillers) for (const o of this.spillers) v += o._spill.v;
    for (let i = 0; i <= this.hi; i++) if (this.st[i] === FLY || this.st[i] === PILE) v += this.vol[i];
    return v;
  }

  kill(i) {
    this.st[i] = DEAD;
    this.free[this.nFree++] = i;
    this.alive--;
    this.mesh.setMatrixAt(i, HIDE);
  }

  // the grain hit the ground for good: its sand joins the ground, and it tumbles a little way downhill
  land(i, x, g, z) {
    const s = this.sand, i3 = i * 3;
    this.release(i);
    const wet = s.inside(x, z) || s.far ? s.sample(s.w, x, z) : 0;
    if (this.hybrid && wet <= 0.02) {
      // (the hybrid: it lies as a grain, its sand still in it, until it melts in: see update's PILE)
      if (this.moist[i] < 0.45 && Math.random() < 0.06) this.particles.dust({ x, y: g, z }, 1, this.gm[i]);
      this.st[i] = PILE; this.still[i] = 0; this.age[i] = 0; this.p[i3 + 1] = g + this.r[i] * CR;
      return;
    }
    this.deposit(x, z, this.vol[i], wet > 0.02 ? 1 : this.moist[i], this.gm[i]);
    this.vol[i] = 0;
    if(cohesive(this.gm[i]) || this.gm[i]===KIND.mud){
      this.st[i]=REST;this.t[i]=.035;this.p[i3+1]=g-.04;return;
    }
    if (wet > 0.02) {   // plop into the water: a small splash, then it sinks out of sight
      if (Math.random() < 0.35) this.particles.splash({ x, y: g + wet, z }, 2);
      if (this.particles.waterfx) this.particles.waterfx.ring(x, z, 0.06);
      this.st[i] = REST; this.t[i] = 0.25; this.p[i3 + 1] = g;
      return;
    }
    if (this.moist[i] < 0.45 && Math.random() < 0.06) this.particles.dust({ x, y: g, z }, 1, this.gm[i]);
    this.st[i] = ROLL;
    this.t[i] = 0.2 + Math.random() * 0.4 + (1 - Math.min(1, this.moist[i] * 1.5)) * 0.3;   // dry grains roll further
    this.p[i3 + 1] = g + this.r[i] * 0.7;
  }

  // The hybrid's contacts: every flying or lying grain pushed out of every other it overlaps (half each way), the speed
  // into each other taken away and some of the sliding along (friction), so they heap instead of passing through
  contact() {
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    const P = this.p, V = this.v, St = this.st, R = this.r, head = this.hHead, next = this.hNext, inv = 1 / HCELL;
    head.fill(-1);
    for (let i = 0; i <= this.hi; i++) {
      const st = St[i];
      if (st !== FLY && st !== PILE) continue;
      const k = ((Math.floor(P[i * 3] * inv) * 73856093) ^ (Math.floor(P[i * 3 + 2] * inv) * 19349663)) & (HB - 1);
      next[i] = head[k]; head[k] = i;
    }
    let n = 0;
    // (two passes while few lie about, so a heap's grains settle out of each other; one past that, to keep the time)
    const passes = this.pileN < 120 ? 2 : 1;
    for (let it = 0; it < passes; it++) for (let i = 0; i <= this.hi; i++) {
      const st = St[i];
      if (st !== FLY && st !== PILE) continue;
      const i3 = i * 3, ci = Math.floor(P[i3] * inv), cj = Math.floor(P[i3 + 2] * inv), ri = R[i] * CR;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const k = (((ci + di) * 73856093) ^ ((cj + dj) * 19349663)) & (HB - 1);
        for (let j = head[k]; j >= 0; j = next[j]) {
          if (j <= i || (st === FLY && St[j] === FLY)) continue;   // (a pour's grains fly together: no knocks between them)
          const j3 = j * 3, dx = P[j3] - P[i3], dy = P[j3 + 1] - P[i3 + 1], dz = P[j3 + 2] - P[i3 + 2];
          const rs = ri + R[j] * CR, d2 = dx * dx + dy * dy + dz * dz;
          if (d2 >= rs * rs || d2 < 1e-12) continue;
          // a grain lying still under the heap is held by it: it gives way far less than one landing on it
          const wi = st === PILE && this.still[i] > 0.02 ? 0.15 : 1, wj = St[j] === PILE && this.still[j] > 0.02 ? 0.15 : 1;
          const ki = wi / (wi + wj), kj = wj / (wi + wj);
          const d = Math.sqrt(d2), nx = dx / d, ny = dy / d, nz = dz / d, c = rs - d;
          P[i3] -= nx * c * ki; P[i3 + 1] -= ny * c * ki; P[i3 + 2] -= nz * c * ki;
          P[j3] += nx * c * kj; P[j3 + 1] += ny * c * kj; P[j3 + 2] += nz * c * kj;
          const rvx = V[j3] - V[i3], rvy = V[j3 + 1] - V[i3 + 1], rvz = V[j3 + 2] - V[i3 + 2], vn = rvx * nx + rvy * ny + rvz * nz;
          if (vn < 0) {
            const tx = rvx - vn * nx, ty = rvy - vn * ny, tz = rvz - vn * nz, fr = 0.7;
            const ax = vn * nx + tx * fr, ay = vn * ny + ty * fr, az = vn * nz + tz * fr;
            V[i3] += ax * ki; V[i3 + 1] += ay * ki; V[i3 + 2] += az * ki;
            V[j3] -= ax * kj; V[j3 + 1] -= ay * kj; V[j3 + 2] -= az * kj;
          }
          // knocked hard: no longer lying still
          if (c > 0.03) { this.still[i] = 0; this.still[j] = 0; }
          n++;
        }
      }
    }
    this.contacts = n;
    if (t0) this.colMs = this.colMs * 0.8 + (performance.now() - t0) * 0.2;
  }

  update(dt) {
    const s = this.sand;
    // slides on steep slopes: a few loose grains tumble down them
    if (s.slideN) {
      for (let q = 0; q < s.slideN; q++) {
        const o = q * 4;
        this.roll(s.slides[o], s.slides[o + 1], s.slides[o + 2], s.slides[o + 3], 0.2);
      }
      s.slideN = 0;
    }
    let pts = false, bodied = false;
    if (this.mpm) { if (this.mpm.n) { this.bodies(); bodied = true; } pts = this.mpm.step(dt, this); }
    if (!this.alive && !this.hoses.size) { if (this.pour.active){this.pour.clear();this.pour.active=false;} if (this.mesh.count) { this.mesh.count = 0; } return pts; }
    this.pour.begin();this.pour.active=true;
    for(const [m,line] of this.hoses){
      if(line.age>.066 || !m.hoseOn){this.hoses.delete(m);continue;}
      this.pour.hose(line.p,line.y,line.g,line.wet,line.time);line.age+=dt;
    }
    if(!this.alive){this.mesh.count=0;this.pour.finish();return true;}
    const frame = ++this.frame;
    const P = this.p, V = this.v, lim = (s.far ? s.bound : s.size / 2) - 0.05, e = s.dx * 1.5;
    // A sliding window edge is not a wall. Land grains at their world coordinates.
    const ox = s.far ? 0 : s.ox || 0, oz = s.far ? 0 : s.oz || 0;
    let hi = -1, piles = 0, bx0 = Infinity, bx1 = -Infinity, bz0 = Infinity, bz1 = -Infinity;
    if (!bodied) this.bodies();
    const nM = this.nM;
    const hyb = this.hybrid, over = hyb && (this.pileN > PILE_CAP || this.colMs > COL_MS);
    if (hyb && this.alive > 1) {
      // contacts every frame, or every other frame while they run long
      if (this.colMs <= COL_MS || (++this.colSkip & 1)) this.contact();
      else this.colMs *= 0.9;
    }
    for (let i = 0; i <= this.hi; i++) {
      const st = this.st[i];
      if (!st) continue;
      const i3 = i * 3;
      let x = P[i3], y = P[i3 + 1], z = P[i3 + 2];
      let scale = this.r[i];
      // ROLL is a visual trace. Its volume has already been deposited.
      // Remove an overtaken trace without putting it on the new surface.
      if(st===ROLL && stoneKind(this.gm[i]) && s.drawnAt(x,z)>y-.32*scale){
        this.kill(i);continue;
      }
      if (st === FLY) {
        const xp = x, yp = y, zp = z;
        V[i3 + 1] -= GRAV * dt;
        x += V[i3] * dt; y += V[i3 + 1] * dt; z += V[i3 + 2] * dt;
        if (nM && this.bodyHit(i, x, y, z, xp, yp, zp, this.r[i], this.rc[i] >= 0 ? this.recv[this.rc[i]] : null)) { x = P[i3]; y = P[i3 + 1]; z = P[i3 + 2]; }
        // the sandbox walls: bounce back in
        if (x < ox - lim) { x = ox - lim; V[i3] = Math.abs(V[i3]) * 0.3; } else if (x > ox + lim) { x = ox + lim; V[i3] = -Math.abs(V[i3]) * 0.3; }
        if (z < oz - lim) { z = oz - lim; V[i3 + 2] = Math.abs(V[i3 + 2]) * 0.3; } else if (z > oz + lim) { z = oz + lim; V[i3 + 2] = -Math.abs(V[i3 + 2]) * 0.3; }
        this.ang[i] += this.spin[i] * dt;
        // on its way to a bed or a bucket: caught there, its sand goes into the load (what does not fit falls on)
        const ri = this.rc[i];

        if (ri >= 0 && 3 - this.t[i] > CATCH_AGE) {
          const o = this.recv[ri];
          if (o.catchGrain(x, y, z, frame)) {
            const v = this.vol[i];
            this.release(i);
            const took = v > 0 ? o.takeGrain(v, this.moist[i], this.gm[i]) : 0;
            const heap=o.hheap||o.heap;
            heap?.accepted?.(took,this.moist[i],this.gm[i]);
            if(took>0 && this.close && heap?.hasHit && (cohesive(this.gm[i])||this.gm[i]===KIND.mud)){
              const h=heap.surfaceAt(heap.hx,heap.hz);
              if(h> -2){
                const p=heap.mesh.localToWorld(_cv.set(heap.hx,h+.018,heap.hz));
                // Close the stream at the current contact, never at a previous world position.
                this.pour.skin.drop(p.x,p.y,p.z,this.gm[i],this.moist[i],.115);
              }
            }
            this.vol[i] = Math.max(0, v - took);
            if (this.vol[i] <= 1e-9) {
              // Already merged into the heap. A world-space rest here leaves
              // loose fragments hovering behind a moving bucket.
              this.vol[i] = 0; this.kill(i); continue;
            }
          }
        }
        const g = s.drawnAt(x, z);   // (row 67: the ground as drawn, so it lands on it, not in it)
        if (y - this.r[i] * 0.6 < g) {
          if (yp>=g && !this.bounced[i] && !cohesive(this.gm[i]) && this.gm[i]!==KIND.mud && V[i3 + 1] < -2.4 && s.sample(s.w, x, z) < 0.02) {
            // one hop: it skips off the sand and loses most of its speed
            this.bounced[i] = 1;
            y = g + this.r[i] * 0.6;
            const cell=s.cellAt(x,z),k=this.gm[i],grade=GRADES[k];
            // The camera may cross an entire region during a single fall.
            const wet=cell<0?s.sample(s.m,x,z):s.m[cell];
            const packed=cell<0?s.sample(s.pack,x,z):s.pack[cell];
            const bounce=restitution(k,s.materialAt(x,z),Math.max(this.moist[i],wet),packed);
            V[i3 + 1]*=-bounce;
            const retain=.84-.65*grade.friction;
            V[i3]*=retain;V[i3+2]*=retain;this.spin[i]*=retain;
          } else {
            P[i3] = x; P[i3 + 2] = z;
            this.land(i, x, g, z);
            y = P[i3 + 1];
          }
        }
        if ((this.t[i] -= dt) <= 0 && this.st[i] === FLY) { this.release(i); this.deposit(x, z, this.vol[i], this.moist[i], this.gm[i]); this.vol[i] = 0; this.kill(i); continue; }
      } else if (st === PILE) {
        // the hybrid: a grain lying on the ground or the heap, its sand still in it
        const yp = y;
        V[i3 + 1] -= GRAV * dt;
        x += V[i3] * dt; y += V[i3 + 1] * dt; z += V[i3 + 2] * dt;
        x = ox + Math.max(-lim, Math.min(lim, x - ox)); z = oz + Math.max(-lim, Math.min(lim, z - oz));
        if (nM && this.bodyHit(i, x, y, z, NaN, yp, NaN, this.r[i], null)) { x = P[i3]; y = P[i3 + 1]; z = P[i3 + 2]; }
        const g = s.drawnAt(x, z), cr = this.r[i] * CR;
        if(stoneKind(this.gm[i]) && yp<g){
          // Hybrid pieces still own their volume. Transfer it exactly once.
          this.deposit(x,z,this.vol[i],this.moist[i],this.gm[i]);
          this.vol[i]=0;this.kill(i);continue;
        }
        let sp2 = V[i3] * V[i3] + V[i3 + 2] * V[i3 + 2];
        if (y - cr <= g) {
          y = g + cr;
          if (V[i3 + 1] < 0) V[i3 + 1] = 0;
          // on the ground: it slides down a slope steeper than its kind lies at (damp sand stands steeper), else stops
          const gx = (s.drawnAt(x + e, z) - s.drawnAt(x - e, z)) / (2 * e), gz = (s.drawnAt(x, z + e) - s.drawnAt(x, z - e)) / (2 * e);
          const sl = Math.sqrt(gx * gx + gz * gz), mat=this.gm[i], grade=GRADES[mat],
            rest=Math.tan(strengthAt(mat,media[mat].loose,this.moist[i])*Math.PI/180);
          if (sl > rest) { const a = GRAV * 0.5 * (sl - rest) / sl * dt; V[i3] -= gx * a; V[i3 + 2] -= gz * a; }
          const f = Math.max(0, 1 - (3+17*grade.friction+grade.yieldShare*7+this.moist[i]*6)*dt);
          V[i3] *= f; V[i3 + 2] *= f;
          sp2 = V[i3] * V[i3] + V[i3 + 2] * V[i3 + 2];
        }
        this.ang[i] += Math.sqrt(sp2) / this.r[i] * dt * 0.5;
        // still a moment: it melts into the column under it (too many lying about, or the contacts running long: the
        // oldest go early)
        this.still[i] = sp2 + V[i3 + 1] * V[i3 + 1] < 0.06 ? this.still[i] + dt : 0;
        const age = (this.age[i] += dt);
        if (this.still[i] > MELT || age > PILE_AGE || (over && age > 0.35)) {
          this.deposit(x, z, this.vol[i], s.sample(s.w, x, z) > 0.02 ? 1 : this.moist[i], this.gm[i]);
          this.vol[i] = 0; this.st[i] = REST; this.t[i] = 0.2;
        } else {
          piles++;
          if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (z < bz0) bz0 = z; if (z > bz1) bz1 = z;
        }
      } else if (st === ROLL) {
        // roll down the slope: gravity along the ground, a lot of rolling friction
        const gx = (s.heightAt(x + e, z) - s.heightAt(x - e, z)) / (2 * e);
        const gz = (s.heightAt(x, z + e) - s.heightAt(x, z - e)) / (2 * e);
        V[i3] += -gx * GRAV * 0.7 * dt; V[i3 + 2] += -gz * GRAV * 0.7 * dt;
        const f = Math.max(0, 1 - (1+4.6*GRADES[this.gm[i]].friction+this.moist[i]*2)*dt);
        V[i3] *= f; V[i3 + 2] *= f;
        x = ox+Math.max(-lim, Math.min(lim, x-ox + V[i3] * dt)); z = oz+Math.max(-lim, Math.min(lim, z-oz + V[i3 + 2] * dt));
        if (nM && this.bodyHit(i, x, y, z, NaN, y, NaN, this.r[i], null)) { x = P[i3]; z = P[i3 + 2]; }
        // on the ground as drawn, lifted more on a slope so the lump sits on it rather than half in it (row 67)
        y = s.drawnAt(x, z) + this.r[i] * 0.7 * Math.min(1.6, Math.sqrt(1 + gx * gx + gz * gz));
        const sp = Math.hypot(V[i3], V[i3 + 2]);
        this.ang[i] += sp / this.r[i] * dt;
        if(stoneKind(this.gm[i]))y=Math.min(y,P[i3+1]);
        // rolling into water: it sinks
        if (s.sample(s.w, x, z) > 0.02) { this.st[i] = REST; this.t[i] = 0.25; }
        else if ((this.t[i] -= dt) <= 0) { this.st[i] = REST; this.t[i] = 0.35; }
      } else {
        // resting: it settles into the sand and disappears
        const t = (this.t[i] -= dt);
        if (t <= 0) { this.kill(i); continue; }
        const k = t / 0.35;
        scale *= 0.35 + 0.65 * k;
        y -= this.r[i] * 0.8 * dt / 0.35;
      }
      P[i3] = x; P[i3 + 1] = y; P[i3 + 2] = z;
      if((this.close || stoneKind(this.gm[i])) && (st===ROLL || st===PILE || st===REST) && this.gm[i]>=0 && this.pour.chunks.count<this.pour.chunks.max){
        const g=this.gm[i], r=gradeRadius(g,noise(this.appearance[i]+248));
        this.pour.chunks.put(this.appearance[i],g,this.moist[i],x,g===KIND.sand?y-.055:y-scale*.45,z,
          r*Math.min(1,this.t[i]*9+.12),this.ang[i],i,.2);
        this.mesh.setMatrixAt(i,HIDE);hi=i;continue;
      }
      if(st===FLY && (this.close || stoneKind(this.gm[i])) && this.pour.sample(this.appearance[i],this.gm[i],this.moist[i],x,y,z,
        V[i3],V[i3+1],V[i3+2],this.ang[i],scale)){
        this.mesh.setMatrixAt(i,HIDE); hi=i; continue;
      }
      // Viscous parcels stretch along their trajectory instead of tumbling.
      if (st===FLY && cohesive(this.gm[i]))
        this._q.setFromUnitVectors(downAxis,this._a.set(V[i3],V[i3+1],V[i3+2]).normalize());
      else this._q.setFromAxisAngle(this._a.set(this.ax[i3], this.ax[i3 + 1], this.ax[i3 + 2]), this.ang[i]);
      this._m.compose(this._pos.set(x, y, z), this._q, this._s.set(scale, scale * 0.85, scale));
      this.mesh.setMatrixAt(i, this._m);
      hi = i;
    }
    this.pour.finish();
    this.hi = hi;
    this.pileN = piles;
    this.pb[0] = bx0; this.pb[1] = bx1; this.pb[2] = bz0; this.pb[3] = bz1;
    this.mesh.count = hi + 1;
    // send the GPU only the grains in use (the pool's live end), not all 720
    const im = this.mesh.instanceMatrix;
    im.clearUpdateRanges(); im.addUpdateRange(0, (hi + 1) * 16); im.needsUpdate = true;
    if (this.colorsDirty) { this.mesh.geometry.attributes.mineralLayer.needsUpdate=this.mesh.geometry.attributes.recipe.needsUpdate = true; const ic = this.mesh.instanceColor; ic.clearUpdateRanges(); ic.addUpdateRange(0, (hi + 1) * 3); ic.needsUpdate = true; this.colorsDirty = false; }
    return this.alive > 0 || pts;
  }
}
