import {stream} from './framework/streams.js';
const simDice=stream('mpm');
// Row 67, Eddie's pick (Dec 16): sand that moves as one body, the grain board's method 7 (MLS-MPM, material points).
// Behind ?grains=mpm while it is fitted into the iPad 2019 budget; off, nothing here runs.
//
// What it is. Sand that is on the move (poured from a bucket or a bed, thrown off the teeth, sliding off a heap) is a
// cloud of material points. Each point carries a little real sand (vol, cell-height units as everywhere in sim.js), its
// velocity, its deformation F and the affine velocity C (MLS-MPM, Hu et al. 2018). Every substep the points splat mass
// and momentum to a background grid (spacing DX), the grid nodes take gravity and the ground (the heightfield is a
// rough floor: no going in, Coulomb friction along it), and the points read their new velocity back. Sand is elastic
// until it yields on a Drucker-Prager cone (Klar et al. 2016): squeezed it holds, sheared past its friction angle it
// flows, pulled apart it falls loose. So a pour spreads into a cone at its angle of repose, and a heap that is too
// steep slides as one slumping mass, not as single grains.
//
// Where it rests the sand goes back into the ground: a point that has hardly moved for MELT seconds hands its sand to
// the heightfield under it (sand.addMound), so nothing is lost and the points stay few. The ground under a resting
// heap rises as it melts, and the points above settle on it.
//
// The grids: each frame the points are grouped into clusters (2 m tiles that hold points, joined to their neighbours),
// and each cluster gets a small dense grid over its points. So the cost is per point, wherever they are on the map.
//
// Cost control: at most CAP points. A frame that ran long (stepMs over MS) melts the oldest resting points early.
//
// Public API (same shape as grains.js's, which hands its real-sand grains here when the flag is on):
//   new Mpm(sand)              .mesh goes in the scene
//   add(x, y, z, vx, vy, vz, vol, moist, mat, to)   real sand as points (one point per PV of sand); to: a catcher
//   step(dt)                    one frame
//   inFlight()                  sand in the points (for tests)

import * as THREE from 'three';
import { cargoMaterial, cargoTypes, streamMesh, streamRecipe } from './cargolook.js';

import { GROUND, frictionTan } from './sim.js';

export const MPM = typeof location !== 'undefined' && /[?&]grains=mpm\b/.test(location.search || '');

export const DX = 0.2;                 // grid spacing (world units)
const INV = 1 / DX;
const PVOL = DX * DX * DX;             // a point's volume (one point a cell)
const CAP = +(typeof process !== 'undefined' && process.env && process.env.MPM_CAP) || 1600;
const TILE = 2;                        // cluster tiles (world units)
const TH = 1024;                       // tile hash slots (power of two)
const CL = 9;                          // per cluster: x0 y0 z0 sx sy sz node base, ground base, has a grid
const GRAV = 10.5;
const RHO = 1;                         // density (mass = RHO * PVOL)
const E = 150, NU = 0.3;              // stiffness (per unit density): the speed of sound sqrt(E) x the substep stays near a quarter of DX; a 1 m heap squeezes about 7%
const MU = E / (2 * (1 + NU)), LA = E * NU / ((1 + NU) * (1 - 2 * NU));
const SUB = 4;                         // substeps a frame (at 60 fps)
const MELT = 0.35, STILL_V = 0.35;     // a point slower than STILL_V for MELT seconds goes back into the ground
const MAXAGE = 6;                      // the longest a point stays a point
const MS = 1.5;                        // a frame's step over this: melt the oldest resting points early
const HIDE = new THREE.Matrix4().makeScale(0, 0, 0);
const TOOLS = ['blade', 'bucket', 'hbucket', 'plow'];   // the steel of the machine being driven that pushes points
const PUSH_FULL = 0.85;                // past this share of CAP, a blade's cut builds its heap in the ground as before
const PUSH_CAP = +(globalThis.process?.env?.MPM_PUSHCAP) || 300; // a blade's heap as points stops growing here (iPad 2019 budget)
const SK = 64, SKD = 0.1;               // the skin (drawn surface over packed points): SK x SK cells of SKD, centred on them
const SK_PACK = 0.55;                  // a point this packed (see dn) is part of the body under the skin; looser ones stay lumps
const TOOL_V = 8;                      // a tool faster than this (m/s) jumped (a reset, a teleport): it pushes nothing

// friction angle from the ground kind and wetness: tan of the steepest stable slope, as sim.js's settle uses
function alphaOf(tan) {
  const fa = Math.min(50, Math.max(10, Math.atan(tan) * 180 / Math.PI + 5)), sp = Math.sin(fa * Math.PI / 180);
  return Math.sqrt(2 / 3) * 2 * sp / (3 - sp);
}

export class Mpm {
  constructor(sand, opt = {}) {
    this.sand = sand;
    const N = this.cap = opt.cap || CAP;
    this.n = 0;
    this.x = new Float32Array(N * 3); this.x0 = new Float32Array(N * 3); this.v = new Float32Array(N * 3);
    this.C = new Float32Array(N * 9); this.F = new Float32Array(N * 9); this.T = new Float32Array(N * 6);
    this.vol = new Float32Array(N); this.moist = new Float32Array(N); this.mat = new Int8Array(N);
    this.still = new Float32Array(N); this.age = new Float32Array(N); this.al = new Float32Array(N);
    this.rc = new Int16Array(N).fill(-1); this.recv = [];
    this.tint = new Float32Array(N); this.rot = new Float32Array(N * 4);
    // the grids (see clusters): tiles, clusters, a pool of nodes for all the clusters' dense grids, and their ground
    this.tk = new Int32Array(TH * 2); this.tv = new Int32Array(TH); this.th = new Int32Array(TH); this.nt = 0;
    this.ti = new Int32Array(N); this.pc = new Int32Array(N); this.stk = new Int32Array(TH);
    this.cl = new Int32Array(TH * CL); this.nCl = 0;
    this.pool = opt.pool || 120000; this.cpool = 24000; this.colUsed = 0;
    this.gm = new Float32Array(this.pool); this.gv = new Float32Array(this.pool * 3);
    this.gh = new Float32Array(this.cpool); this.gn = new Float32Array(this.cpool * 2);
    this.dn = new Float32Array(N);         // how packed each point sits (grid mass round it over its own): drawn bigger when packed
    // the driven machine's steel (see tools): per tool its part, its box in the part's frame, its world matrix now and a
    // frame ago, the inverse, and its world bounds
    this.drv = null; this.tools = []; this.fdt = 1 / 60;
    this.owe = 0; this.oweAge = 0; this.oweP = new Float64Array(4); this.pushed = 0;
    this.stepMs = 0; this.melted = 0; this.dropped = 0; this.overflow = 0;
    this.frame = 0;
    this.pushCap = PUSH_CAP; this.pv = PVOL / (sand.dx * sand.dx);
    this.mesh = streamMesh(N);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false; this.mesh.castShadow = false; this.mesh.receiveShadow = false;
    const c = new THREE.Color(1, 1, 1);
    for (let i = 0; i < N; i++) { this.mesh.setMatrixAt(i, HIDE); this.mesh.setColorAt(i, c); }
    this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0; this.mesh.visible = false;   // (an empty mesh is no draw call)
    this.gcol = GROUND.map((g,i) => (i===8 ? GROUND[1] : g).col.map((h) => new THREE.Color(h)));
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._p = new THREE.Vector3(); this._s = new THREE.Vector3();
    this._c = new THREE.Color();
    // the skin: one smooth surface over the packed points (the board's filled body), one draw call; lone points stay lumps
    const V = SK + 1;
    this.sh = new Float32Array(V * V); this.sm = new Uint8Array(V * V); this.sm2 = new Uint8Array(V * V);
    this.sc = new Float32Array(V * V * 3); this.sw = new Float32Array(V * V);
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(V * V * 3), 3).setUsage(THREE.DynamicDrawUsage));
    sg.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(V * V * 3), 3).setUsage(THREE.DynamicDrawUsage));
    sg.setAttribute('cargo', new THREE.BufferAttribute(new Float32Array(V * V * 4), 4).setUsage(THREE.DynamicDrawUsage));
    sg.setAttribute('surfaceLook',new THREE.BufferAttribute(new Float32Array(V*V*4),4).setUsage(THREE.DynamicDrawUsage));
    sg.setAttribute('families', new THREE.BufferAttribute(new Float32Array(V * V * 3), 3).setUsage(THREE.DynamicDrawUsage));
    sg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(V * V * 3), 3).setUsage(THREE.DynamicDrawUsage));
    sg.setIndex(new THREE.BufferAttribute(new Uint16Array(SK * SK * 6), 1).setUsage(THREE.DynamicDrawUsage));
    sg.setDrawRange(0, 0);
    this.skin = new THREE.Mesh(sg, cargoMaterial());
    this.skin.frustumCulled = false; this.skin.castShadow = false; this.skin.receiveShadow = true; this.skin.visible = false;
  }

  // real sand as points: vol is split into points of about PV each (the last one smaller); each point keeps the sand
  // it carries. Returns the sand that went in (all of it, or what fitted under the cap: the rest the caller lays down).
  add(x, y, z, vx, vy, vz, vol, moist = 0.2, mat = -1, to = null, jit = 0) {
    const s = this.sand, PV = PVOL / (s.dx * s.dx);
    let put = 0;
    const k = Math.max(1, Math.round(vol / PV));
    const m = mat >= 0 ? mat : s.materialAt(x, z);
    // (row 98: each kind's own friction, damp and soaked, from materials.js phi, as the height field uses)
    const al = alphaOf(GROUND[m] ? frictionTan(m, moist) : 0.75);
    let ri = -1;
    if (to) { ri = this.recv.indexOf(to); if (ri < 0) { ri = this.recv.length; this.recv.push(to); } }
    for (let q = 0; q < k; q++) {
      if (this.n >= this.cap) { this.overflow++; break; }
      const i = this.n++, i3 = i * 3, i9 = i * 9, a = vol / k;
      // packed in a small clod round (x, y, z), so a stream lands as a body, not a spray (board: 3 x 3 clods)
      const ox = k > 1 ? ((q % 3) - 1) * DX * 0.9 + (simDice() - 0.5) * DX * 0.4 : 0;
      const oy = k > 1 ? (Math.floor(q / 9) * DX * 0.9) : 0;
      const oz = k > 1 ? ((Math.floor(q / 3) % 3) - 1) * DX * 0.9 + (simDice() - 0.5) * DX * 0.4 : 0;
      this.x[i3] = x + ox; this.x[i3 + 1] = y + oy; this.x[i3 + 2] = z + oz;
      this.v[i3] = vx + (simDice() - 0.5) * jit; this.v[i3 + 1] = vy + (simDice() - 0.5) * jit; this.v[i3 + 2] = vz + (simDice() - 0.5) * jit;
      this.C.fill(0, i9, i9 + 9); this.F.fill(0, i9, i9 + 9); this.F[i9] = this.F[i9 + 4] = this.F[i9 + 8] = 1;
      this.T.fill(0, i * 6, i * 6 + 6);
      this.vol[i] = a; this.moist[i] = moist; this.mat[i] = m; this.al[i] = al;
      this.still[i] = 0; this.age[i] = 0; this.rc[i] = ri; this.tint[i] = simDice(); this.dn[i] = 0;
      const u = simDice() * 6.283, w = simDice() * 2 - 1, r = Math.sqrt(1 - w * w), h = simDice() * 3.14;
      this.rot[i * 4] = r * Math.cos(u) * Math.sin(h); this.rot[i * 4 + 1] = w * Math.sin(h); this.rot[i * 4 + 2] = r * Math.sin(u) * Math.sin(h); this.rot[i * 4 + 3] = Math.cos(h);
      if (to) to.incoming = (to.incoming || 0) + a;
      put += a;
    }
    return put;
  }

  // ---------------------------------------------------------------- the driven machine's steel
  // Its blade, bucket or plow is a solid box (from its meshes, in the part's own frame). In the grid every node inside
  // it moves with the steel, so the points in front ride ahead of it, heap up and spill round it, as on the board.
  toolOf(o) {
    let b = o.userData.mpmBox;
    if (!b) {
      o.updateWorldMatrix(true, true);
      const inv = new THREE.Matrix4().copy(o.matrixWorld).invert(), box = new THREE.Box3(), mb = new THREE.Box3(), m = new THREE.Matrix4();
      o.traverse((c) => {
        if (!c.isMesh || !c.geometry) return;
        if (!c.geometry.boundingBox) c.geometry.computeBoundingBox();
        mb.copy(c.geometry.boundingBox).applyMatrix4(m.multiplyMatrices(inv, c.matrixWorld)); box.union(mb);
      });
      b = o.userData.mpmBox = box.isEmpty() ? null : [box.min.x, box.min.y, box.min.z, box.max.x, box.max.y, box.max.z];
    }
    return b ? { o, b, M: new Float64Array(16), P: new Float64Array(16), I: new Float64Array(16), w: new Float64Array(6), sp: 0, fresh: true } : null;
  }

  // once a frame: which machine is driven, and where its steel is now and was a frame ago
  toolsFrame(F, dt) {
    const m = F ? F.find((q) => q && q.selected) || null : null;
    if (m !== this.drv) {
      this.drv = m; this.tools.length = 0;
      if (m) for (const k of TOOLS) { const o = m[k]; if (o && o.isObject3D) { const t = this.toolOf(o); if (t) this.tools.push(t); } }
    }
    this.fdt = Math.max(1 / 240, Math.min(dt, 1 / 20));
    const im = _m4;
    for (const t of this.tools) {
      t.o.updateWorldMatrix(true, false);
      t.P.set(t.M); t.M.set(t.o.matrixWorld.elements);
      if (t.fresh) { t.P.set(t.M); t.fresh = false; }
      im.fromArray(t.M).invert(); t.I.set(im.elements);
      const b = t.b, M = t.M, w = t.w;
      w[0] = w[1] = w[2] = Infinity; w[3] = w[4] = w[5] = -Infinity;
      for (let c = 0; c < 8; c++) {
        const lx = b[c & 1 ? 3 : 0], ly = b[c & 2 ? 4 : 1], lz = b[c & 4 ? 5 : 2];
        for (let a = 0; a < 3; a++) { const v = M[a] * lx + M[4 + a] * ly + M[8 + a] * lz + M[12 + a]; if (v < w[a]) w[a] = v; if (v > w[3 + a]) w[3 + a] = v; }
      }
      for (let a = 0; a < 3; a++) { w[a] -= DX; w[3 + a] += DX; }
      const P = t.P, M_ = t.M;
      t.sp = Math.hypot(M_[12] - P[12], M_[13] - P[13], M_[14] - P[14]) / this.fdt;
      if (t.sp > TOOL_V) { t.P.set(t.M); t.sp = 0; }
    }
  }

  // near a moving tool (within 0.6 of its bounds): points there wait to go back into the ground until it stops
  byTool(X, Y, Z) {
    for (const t of this.tools) {
      if (t.sp < 0.05) continue;
      const w = t.w;
      if (X > w[0] - 0.6 && X < w[3] + 0.6 && Y > w[1] - 0.6 && Y < w[4] + 0.6 && Z > w[2] - 0.6 && Z < w[5] + 0.6) return true;
    }
    return false;
  }

  // (X, Y, Z) inside one of the driven machine's tools (its bucket's box, a point's width round it)
  inTool(X, Y, Z) {
    for (const t of this.tools) {
      const w = t.w;
      if (X < w[0] || X > w[3] || Y < w[1] || Y > w[4] || Z < w[2] || Z > w[5]) continue;
      const I = t.I, b = t.b, e = DX;
      const lx = I[0] * X + I[4] * Y + I[8] * Z + I[12], ly = I[1] * X + I[5] * Y + I[9] * Z + I[13], lz = I[2] * X + I[6] * Y + I[10] * Z + I[14];
      if (lx > b[0] - e && lx < b[3] + e && ly > b[1] - e && ly < b[4] + e && lz > b[2] - e && lz < b[5] + e) return true;
    }
    return false;
  }

  // the steel's speed at world point (X, Y, Z) into out, if the point is inside a tool's box (true); else false
  toolAt(X, Y, Z, out) {
    for (const t of this.tools) {
      const w = t.w;
      if (X < w[0] || X > w[3] || Y < w[1] || Y > w[4] || Z < w[2] || Z > w[5]) continue;
      const I = t.I, b = t.b, e = DX * 0.5;
      const lx = I[0] * X + I[4] * Y + I[8] * Z + I[12], ly = I[1] * X + I[5] * Y + I[9] * Z + I[13], lz = I[2] * X + I[6] * Y + I[10] * Z + I[14];
      if (lx < b[0] - e || lx > b[3] + e || ly < b[1] - e || ly > b[4] + e || lz < b[2] - e || lz > b[5] + e) continue;
      const P = t.P, k = 1 / this.fdt;
      out[0] = (X - (P[0] * lx + P[4] * ly + P[8] * lz + P[12])) * k;
      out[1] = (Y - (P[1] * lx + P[5] * ly + P[9] * lz + P[13])) * k;
      out[2] = (Z - (P[2] * lx + P[6] * ly + P[10] * lz + P[14])) * k;
      return true;
    }
    return false;
  }

  // A blade's cut (sim.js bladePush, through grains.js): when it is the driven machine's, the cut sand comes up as
  // points just in front of the edge, moving on with it, and the steel pushes them from then on. Returns how high the
  // points stand against the blade over cutY (sim.js keeps it as the heap's face), or -1: not ours, or the points are
  // full (the cut goes into the ground's heap as before).
  push(cx, cz, fx, fz, halfW, cutY, got, moist, mat, adv) {
    if (!this.tools.length || this.n >= Math.min(PUSH_CAP, this.cap * PUSH_FULL)) return -1;
    let near = false;
    for (const t of this.tools) { const w = t.w, mx = (w[0] + w[3]) / 2, mz = (w[2] + w[5]) / 2; if (Math.hypot(mx - cx, mz - cz) < halfW + 1) { near = true; break; } }
    if (!near) return -1;
    const s = this.sand, PV = PVOL / (s.dx * s.dx), rx = fz, rz = -fx;
    const sp = Math.min(4, adv / this.fdt), vx = fx * sp, vz = fz * sp;
    const to = this.drv && this.drv.takeGrain ? this.drv : null;   // (a bucket takes what it pushes into it)
    this.owe += got; this.oweAge = 0;
    const o = this.oweP; o[0] = cx; o[1] = cz; o[2] = moist; o[3] = mat;
    while (this.owe >= PV && this.n < Math.min(PUSH_CAP + 40, this.cap)) {
      const l = (simDice() * 2 - 1) * halfW * 0.92, a = DX * (0.4 + simDice() * 1.4);
      const x = cx + fx * a + rx * l, z = cz + fz * a + rz * l;
      if (!s.inside(x, z, 0.1)) break;
      const y = Math.max(cutY, s.heightAt(x, z)) + DX * (0.5 + simDice() * 0.8);
      this.add(x, y, z, vx, 0, vz, PV, moist, mat, to, 0);
      this.owe -= PV; this.pushed++;
    }
    // the heap: the highest point in the strip just ahead of the blade
    let top = cutY;
    const x = this.x;
    for (let p = 0; p < this.n; p++) {
      const ex = x[p * 3] - cx, ez = x[p * 3 + 2] - cz, a = ex * fx + ez * fz;
      if (a < 0 || a > 1.2) continue;
      const l = ex * rx + ez * rz;
      if (l < -halfW || l > halfW) continue;
      if (x[p * 3 + 1] > top) top = x[p * 3 + 1];
    }
    return Math.max(0, top - cutY);
  }

  // everything back into the ground where it is (a restart clears the ground after)
  clear() { for (let i = this.n - 1; i >= 0; i--) this.melt(i); this.mesh.count = 0; this.mesh.visible = false; this.skin.visible = false; }

  inFlight() { let v = this.owe; for (let i = 0; i < this.n; i++) v += this.vol[i]; return v; }

  // the last point moves into slot i
  remove(i) {
    const l = --this.n;
    if (i === l) return;
    const i3 = i * 3, l3 = l * 3, i9 = i * 9, l9 = l * 9;
    this.x.copyWithin(i3, l3, l3 + 3); this.v.copyWithin(i3, l3, l3 + 3);
    this.C.copyWithin(i9, l9, l9 + 9); this.F.copyWithin(i9, l9, l9 + 9); this.T.copyWithin(i * 6, l * 6, l * 6 + 6);
    this.rot.copyWithin(i * 4, l * 4, l * 4 + 4);
    this.vol[i] = this.vol[l]; this.moist[i] = this.moist[l]; this.mat[i] = this.mat[l]; this.al[i] = this.al[l];
    this.still[i] = this.still[l]; this.age[i] = this.age[l]; this.rc[i] = this.rc[l]; this.tint[i] = this.tint[l]; this.dn[i] = this.dn[l];
  }

  // Use the same ownership rule as ballistic grains across camera jumps.
  settleParcel(x,z,r,volume,moist,kind){
    const main=this.sand;
    const s=main.inside(x,z)?main:main.far?.sites?.at(x,z,true);
    if(s?.inside(x,z))s.addMound(x,z,r,volume,moist,kind,true);
    else this.dropped+=volume;
  }
  // a point goes back into the ground under it (or into its catcher)
  melt(i) {
    const s = this.sand, i3 = i * 3, x = this.x[i3], z = this.x[i3 + 2];
    const ri = this.rc[i];
    if (ri >= 0) { const to = this.recv[ri]; if (to) to.incoming = Math.max(0, (to.incoming || 0) - this.vol[i]); }
    this.settleParcel(x,z,DX*.7,this.vol[i],this.moist[i],this.mat[i]);
    this.melted++;
    this.remove(i);
  }

  // ---------------------------------------------------------------- the grids
  // Points are grouped each frame into clusters: TILE x TILE metre tiles that hold points, joined to their neighbours.
  // Each cluster gets its own dense grid over its points' bounds (plus a margin for the frame's motion), so a pour at
  // each end of the sandbox is two small grids, not one big one.
  clusters(dt) {
    const n = this.n, x = this.x, T = this.tk, TV = this.tv, tile = this.ti;
    T.fill(0x7fffffff); this.nt = 0;
    const tileOf = (tx, tz) => {
      let h = ((tx * 73856093) ^ (tz * 19349663)) & (TH - 1);
      for (;;) {
        if (T[h * 2] === 0x7fffffff) { T[h * 2] = tx; T[h * 2 + 1] = tz; TV[h] = -1; this.th[this.nt++] = h; return h; }
        if (T[h * 2] === tx && T[h * 2 + 1] === tz) return h;
        h = (h + 1) & (TH - 1);
      }
    };
    for (let p = 0; p < n; p++) tile[p] = tileOf(Math.floor(x[p * 3] / TILE), Math.floor(x[p * 3 + 2] / TILE));
    // components over occupied tiles (8 neighbours)
    let nc = 0;
    const st = this.stk;
    const find = (tx, tz) => {
      let h = ((tx * 73856093) ^ (tz * 19349663)) & (TH - 1);
      for (;;) { if (T[h * 2] === 0x7fffffff) return -1; if (T[h * 2] === tx && T[h * 2 + 1] === tz) return h; h = (h + 1) & (TH - 1); }
    };
    for (let q = 0; q < this.nt; q++) {
      const h0 = this.th[q]; if (TV[h0] >= 0) continue;
      const c = nc++; TV[h0] = c; let sp = 0; st[sp++] = h0;
      while (sp) {
        const h = st[--sp], tx = T[h * 2], tz = T[h * 2 + 1];
        for (let dz = -1; dz <= 1; dz++) for (let dxx = -1; dxx <= 1; dxx++) {
          if (!dxx && !dz) continue;
          const g = find(tx + dxx, tz + dz); if (g >= 0 && TV[g] < 0) { TV[g] = c; st[sp++] = g; }
        }
      }
    }
    // each cluster's bounds in nodes, and its grid in the pool
    const L = this.cl; L.fill(0, 0, nc * CL);
    for (let c = 0; c < nc; c++) { L[c * CL] = L[c * CL + 1] = L[c * CL + 2] = 1e9; L[c * CL + 3] = L[c * CL + 4] = L[c * CL + 5] = -1e9; }
    const v = this.v, reach = dt * 1.0;
    for (let p = 0; p < n; p++) {
      const c = TV[tile[p]]; this.pc[p] = c;
      const p3 = p * 3, o = c * CL;
      for (let a = 0; a < 3; a++) {
        const lo = (x[p3 + a] + Math.min(0, v[p3 + a] * reach)) * INV, hi = (x[p3 + a] + Math.max(0, v[p3 + a] * reach)) * INV;
        if (lo < L[o + a]) L[o + a] = lo; if (hi > L[o + 3 + a]) L[o + 3 + a] = hi;
      }
    }
    let used = 0;
    for (let c = 0; c < nc; c++) {
      const o = c * CL;
      const x0 = Math.floor(L[o]) - 2, y0 = Math.floor(L[o + 1]) - 2, z0 = Math.floor(L[o + 2]) - 2;
      const sx = Math.floor(L[o + 3]) + 4 - x0, sy = Math.floor(L[o + 4]) + 4 - y0, sz = Math.floor(L[o + 5]) + 4 - z0;
      const nn = sx * sy * sz;
      L[o] = x0; L[o + 1] = y0; L[o + 2] = z0; L[o + 3] = sx; L[o + 4] = sy; L[o + 5] = sz; L[o + 6] = used; L[o + 7] = this.colUsed;
      if (used + nn > this.pool || this.colUsed + sx * sz > this.cpool) { L[o + 8] = 0; this.overflow++; continue; }
      L[o + 8] = 1; used += nn;
      // the ground under each node column, sampled once a frame: height and slope
      const s = this.sand, gb = this.colUsed; this.colUsed += sx * sz;
      for (let kz = 0; kz < sz; kz++) for (let kx = 0; kx < sx; kx++) {
        const wx = (x0 + kx) * DX, wz = (z0 + kz) * DX, q = gb + kz * sx + kx;
        if (s.inside(wx, wz, 0.2)) {
          this.gh[q] = s.heightAt(wx, wz);
          this.gn[q * 2] = (s.heightAt(wx + 0.12, wz) - s.heightAt(wx - 0.12, wz)) / 0.24;
          this.gn[q * 2 + 1] = (s.heightAt(wx, wz + 0.12) - s.heightAt(wx, wz - 0.12)) / 0.24;
        } else { this.gh[q] = -1e9; this.gn[q * 2] = this.gn[q * 2 + 1] = 0; }
      }
    }
    this.nCl = nc;
    return nc;
  }

  // ---------------------------------------------------------------- one frame
  // body: grains.js, whose machine bodies (drums) the points are kept out of, as its grains are
  step(dt, body = null) {
    this.toolsFrame(body && body.fleet, dt);
    // a push that ended with less than a point's sand owed: that sand goes back into the ground where the blade was
    if (this.owe > 0 && (this.oweAge += dt) > 0.25) { const o = this.oweP; this.settleParcel(o[0],o[1],DX,this.owe,o[2],o[3]); this.owe = 0; }
    if (!this.n) { if (this.mesh.count) { this.mesh.count = 0; this.mesh.visible = false; this.skin.visible = false; } return false; }
    const t0 = performance.now();
    this.frame++;
    const sub = SUB, h = Math.min(dt, 1 / 30) / sub;
    const { x, v, C, T, gm, gv, pc, cl: L } = this;
    const mass = RHO * PVOL, vk = -h * 4 * INV * INV * PVOL, k4 = 4 * INV * INV;
    const wx = _wx, wy = _wy, wz = _wz;
    this.colUsed = 0;
    const x0 = this.x0; x0.set(x.subarray(0, this.n * 3));
    const nc = this.clusters(dt);
    for (let st = 0; st < sub; st++) {
      for (let c = 0; c < nc; c++) { const o = c * CL; if (L[o + 8]) { const b = L[o + 6], nn = L[o + 3] * L[o + 4] * L[o + 5]; gm.fill(0, b, b + nn); gv.fill(0, b * 3, (b + nn) * 3); } }
      // P2G
      for (let p = 0; p < this.n; p++) {
        const o = pc[p] * CL; if (!L[o + 8]) continue;
        const x0 = L[o], y0 = L[o + 1], z0 = L[o + 2], sx = L[o + 3], sy = L[o + 4], sz = L[o + 5], base = L[o + 6], syx = sy * sx;
        const p3 = p * 3, p9 = p * 9, p6 = p * 6;
        const X = x[p3] * INV, Y = x[p3 + 1] * INV, Z = x[p3 + 2] * INV;
        const bx = Math.floor(X - 0.5), by = Math.floor(Y - 0.5), bz = Math.floor(Z - 0.5);
        const ix = bx - x0, iy = by - y0, iz = bz - z0;
        if (ix < 0 || iy < 0 || iz < 0 || ix > sx - 3 || iy > sy - 3 || iz > sz - 3) continue;   // (left its grid this frame)
        const fx = X - bx, fy = Y - by, fz = Z - bz;
        wx[0] = 0.5 * (1.5 - fx) ** 2; wx[1] = 0.75 - (fx - 1) ** 2; wx[2] = 0.5 * (fx - 0.5) ** 2;
        wy[0] = 0.5 * (1.5 - fy) ** 2; wy[1] = 0.75 - (fy - 1) ** 2; wy[2] = 0.5 * (fy - 0.5) ** 2;
        wz[0] = 0.5 * (1.5 - fz) ** 2; wz[1] = 0.75 - (fz - 1) ** 2; wz[2] = 0.5 * (fz - 0.5) ** 2;
        const t00 = T[p6], t01 = T[p6 + 1], t02 = T[p6 + 2], t11 = T[p6 + 3], t12 = T[p6 + 4], t22 = T[p6 + 5];
        const a00 = vk * t00 + mass * C[p9], a01 = vk * t01 + mass * C[p9 + 1], a02 = vk * t02 + mass * C[p9 + 2];
        const a10 = vk * t01 + mass * C[p9 + 3], a11 = vk * t11 + mass * C[p9 + 4], a12 = vk * t12 + mass * C[p9 + 5];
        const a20 = vk * t02 + mass * C[p9 + 6], a21 = vk * t12 + mass * C[p9 + 7], a22 = vk * t22 + mass * C[p9 + 8];
        const mvx = mass * v[p3], mvy = mass * v[p3 + 1], mvz = mass * v[p3 + 2];
        const n0 = base + iz * syx + iy * sx + ix;
        for (let k = 0; k < 3; k++) {
          const dz = (k - fz) * DX, wk = wz[k];
          for (let j = 0; j < 3; j++) {
            const dy = (j - fy) * DX, wjk = wy[j] * wk, nr = n0 + k * syx + j * sx;
            const bxv = mvx + a01 * dy + a02 * dz, byv = mvy + a11 * dy + a12 * dz, bzv = mvz + a21 * dy + a22 * dz;
            for (let i = 0; i < 3; i++) {
              const dx = (i - fx) * DX, w = wx[i] * wjk, n = nr + i, n3 = n * 3;
              gm[n] += w * mass;
              gv[n3] += w * (bxv + a00 * dx);
              gv[n3 + 1] += w * (byv + a10 * dx);
              gv[n3 + 2] += w * (bzv + a20 * dx);
            }
          }
        }
      }
      // grid: velocity, gravity, the ground
      const gh = this.gh, gn = this.gn, gdv = GRAV * h, tv = _tv;
      for (let c = 0; c < nc; c++) {
        const o = c * CL; if (!L[o + 8]) continue;
        const x0 = L[o], z0 = L[o + 2], y0 = L[o + 1], sx = L[o + 3], sy = L[o + 4], sz = L[o + 5], base = L[o + 6], cb = L[o + 7];
        // (only clusters that reach a tool's bounds test their nodes against it)
        let nT = 0;
        for (const t of this.tools) { const w = t.w; if (w[3] >= x0 * DX && w[0] <= (x0 + sx) * DX && w[4] >= y0 * DX && w[1] <= (y0 + sy) * DX && w[5] >= z0 * DX && w[2] <= (z0 + sz) * DX) nT++; }
        for (let kz = 0; kz < sz; kz++) for (let kx = 0; kx < sx; kx++) {
          const q = cb + kz * sx + kx, g = gh[q];
          const nx0 = -gn[q * 2], nz0 = -gn[q * 2 + 1], nl = Math.sqrt(nx0 * nx0 + 1 + nz0 * nz0), nx = nx0 / nl, ny = 1 / nl, nz = nz0 / nl;
          for (let ky = 0; ky < sy; ky++) {
            const nd = base + (kz * sy + ky) * sx + kx, m = gm[nd];
            if (m <= 0) continue;
            const n3 = nd * 3, im = 1 / m;
            let vx = gv[n3] * im, vy = gv[n3 + 1] * im - gdv, vz = gv[n3 + 2] * im;
            const Yw = (y0 + ky) * DX;
            if (Yw < g + DX * 0.5) {
              // the ground: no going in, and Coulomb friction along it (sand on sand)
              if (Yw < g - DX * 1.5) { vx = vy = vz = 0; }
              else {
                const vn = vx * nx + vy * ny + vz * nz;
                if (vn < 0) {
                  vx -= vn * nx; vy -= vn * ny; vz -= vn * nz;
                  const tv = Math.sqrt(vx * vx + vy * vy + vz * vz);
                  if (tv > 0) { const f = Math.max(0, tv + 0.8 * vn) / tv; vx *= f; vy *= f; vz *= f; }
                }
              }
            }
            // the driven machine's steel: nodes inside it move with it
            if (nT && this.toolAt((x0 + kx) * DX, Yw, (z0 + kz) * DX, tv)) { vx = tv[0]; vy = tv[1]; vz = tv[2]; }
            gv[n3] = vx; gv[n3 + 1] = vy; gv[n3 + 2] = vz;
          }
        }
      }
      // G2P, and the sand's plasticity
      for (let p = 0; p < this.n; p++) {
        const o = pc[p] * CL, p3 = p * 3, p9 = p * 9;
        const x0 = L[o], y0 = L[o + 1], z0 = L[o + 2], sx = L[o + 3], sy = L[o + 4], sz = L[o + 5], base = L[o + 6], syx = sy * sx;
        const X = x[p3] * INV, Y = x[p3 + 1] * INV, Z = x[p3 + 2] * INV;
        const bx = Math.floor(X - 0.5), by = Math.floor(Y - 0.5), bz = Math.floor(Z - 0.5);
        const ix = bx - x0, iy = by - y0, iz = bz - z0;
        if (!L[o + 8] || ix < 0 || iy < 0 || iz < 0 || ix > sx - 3 || iy > sy - 3 || iz > sz - 3) {
          // off every grid this frame: it flies on alone
          v[p3 + 1] -= GRAV * h; x[p3] += v[p3] * h; x[p3 + 1] += v[p3 + 1] * h; x[p3 + 2] += v[p3 + 2] * h; continue;
        }
        const fx = X - bx, fy = Y - by, fz = Z - bz;
        wx[0] = 0.5 * (1.5 - fx) ** 2; wx[1] = 0.75 - (fx - 1) ** 2; wx[2] = 0.5 * (fx - 0.5) ** 2;
        wy[0] = 0.5 * (1.5 - fy) ** 2; wy[1] = 0.75 - (fy - 1) ** 2; wy[2] = 0.5 * (fy - 0.5) ** 2;
        wz[0] = 0.5 * (1.5 - fz) ** 2; wz[1] = 0.75 - (fz - 1) ** 2; wz[2] = 0.5 * (fz - 0.5) ** 2;
        let dm = 0, nvx = 0, nvy = 0, nvz = 0, b00 = 0, b01 = 0, b02 = 0, b10 = 0, b11 = 0, b12 = 0, b20 = 0, b21 = 0, b22 = 0;
        const n0 = base + iz * syx + iy * sx + ix;
        for (let k = 0; k < 3; k++) {
          const dz = (k - fz) * DX, wk = wz[k];
          for (let j = 0; j < 3; j++) {
            const dy = (j - fy) * DX, wjk = wy[j] * wk, nr = n0 + k * syx + j * sx;
            let sx0 = 0, sy0 = 0, sz0 = 0;   // the row's sums: weight x velocity, and weight x velocity x dx
            for (let i = 0; i < 3; i++) {
              const w = wx[i] * wjk, n3 = (nr + i) * 3, dx = (i - fx) * DX;
              const gx = w * gv[n3], gy = w * gv[n3 + 1], gz = w * gv[n3 + 2];
              nvx += gx; nvy += gy; nvz += gz;
              b00 += gx * dx; b10 += gy * dx; b20 += gz * dx;
              sx0 += gx; sy0 += gy; sz0 += gz; dm += w * gm[nr + i];
            }
            b01 += sx0 * dy; b11 += sy0 * dy; b21 += sz0 * dy;
            b02 += sx0 * dz; b12 += sy0 * dz; b22 += sz0 * dz;
          }
        }
        C[p9] = b00 * k4; C[p9 + 1] = b01 * k4; C[p9 + 2] = b02 * k4; C[p9 + 3] = b10 * k4; C[p9 + 4] = b11 * k4; C[p9 + 5] = b12 * k4; C[p9 + 6] = b20 * k4; C[p9 + 7] = b21 * k4; C[p9 + 8] = b22 * k4;
        v[p3] = nvx; v[p3 + 1] = nvy; v[p3 + 2] = nvz;
        if (st === sub - 1) this.dn[p] = dm / mass;
        x[p3] += nvx * h; x[p3 + 1] += nvy * h; x[p3 + 2] += nvz * h;
        this.plastic(p, h);
      }
    }
    // the machines: out of their bodies, as grains.js keeps its grains (from above onto the roof, from the side back out)
    if (body && body.nM) {
      const gr = DX * 0.6;
      for (let p = 0; p < this.n; p++) {
        const p3 = p * 3, ri = this.rc[p];
        body.bodyHit(p, x[p3], x[p3 + 1], x[p3 + 2], x0[p3], x0[p3 + 1], x0[p3 + 2], gr, ri >= 0 ? this.recv[ri] : null, x, v);
      }
    }
    // rest, catch, melt, age
    const s = this.sand;
    for (let p = this.n - 1; p >= 0; p--) {
      const p3 = p * 3, px = x[p3], py = x[p3 + 1], pz = x[p3 + 2];
      this.age[p] += dt;
      const sp = Math.hypot(v[p3], v[p3 + 1], v[p3 + 2]);
      this.still[p] = sp < STILL_V && !this.byTool(px, py, pz) ? this.still[p] + dt : 0;
      const ri = this.rc[p];
      if (ri >= 0) {
        const to = this.recv[ri];
        let got = to && this.age[p] > 0.08 && to.catchGrain && to.catchGrain(px, py, pz, this.frame);
        // (the driven machine's bucket: its steel carries what it was thrown, so reaching the steel is caught, and its
        // heap, row 78, grows where the grain came down)
        if (!got && to === this.drv && this.age[p] > 0.08 && this.inTool(px, py, pz)) { got = true; const H = to.hheap || to.heap; if (H && H.hitWorld) H.hitWorld(px, py, pz); }
        if (got) {
          const took = to.takeGrain ? to.takeGrain(this.vol[p], this.moist[p], this.mat[p]) : 0;
          (to.hheap||to.heap)?.accepted?.(took,this.moist[p],this.mat[p]);
          to.incoming = Math.max(0, (to.incoming || 0) - this.vol[p]);
          this.vol[p] -= took; this.rc[p] = -1;
          if (this.vol[p] <= 1e-6) { this.remove(p); continue; }
        }
      }
      if (!s.inside(px, pz, 0.05) || py < -50) { this.melt(p); continue; }
      const g = s.heightAt(px, pz);
      if (py < g - DX) { this.melt(p); continue; } // a covered parcel joins the bed once
      if (this.still[p] > MELT || this.age[p] > MAXAGE) this.melt(p);
    }
    const ms = performance.now() - t0;
    this.stepMs = this.stepMs * 0.9 + ms * 0.1;
    // past the budget: the slowest, oldest points go back into the ground first
    if (this.stepMs > MS && this.n > 64) {
      let k = Math.ceil(this.n * 0.08);
      for (let p = this.n - 1; p >= 0 && k > 0; p--) if (this.still[p] > 0.05) { this.melt(p); k--; }
    }
    this.draw();
    return this.n > 0;
  }

  // F <- (I + h C) F; Drucker-Prager return mapping in the singular values (Hencky strain); store the Kirchhoff stress
  plastic(p, h) {
    const C = this.C, F = this.F, T = this.T, p9 = p * 9;
    const c00 = 1 + h * C[p9], c01 = h * C[p9 + 1], c02 = h * C[p9 + 2], c10 = h * C[p9 + 3], c11 = 1 + h * C[p9 + 4], c12 = h * C[p9 + 5], c20 = h * C[p9 + 6], c21 = h * C[p9 + 7], c22 = 1 + h * C[p9 + 8];
    const f00 = F[p9], f01 = F[p9 + 1], f02 = F[p9 + 2], f10 = F[p9 + 3], f11 = F[p9 + 4], f12 = F[p9 + 5], f20 = F[p9 + 6], f21 = F[p9 + 7], f22 = F[p9 + 8];
    const n00 = c00 * f00 + c01 * f10 + c02 * f20, n01 = c00 * f01 + c01 * f11 + c02 * f21, n02 = c00 * f02 + c01 * f12 + c02 * f22;
    const n10 = c10 * f00 + c11 * f10 + c12 * f20, n11 = c10 * f01 + c11 * f11 + c12 * f21, n12 = c10 * f02 + c11 * f12 + c12 * f22;
    const n20 = c20 * f00 + c21 * f10 + c22 * f20, n21 = c20 * f01 + c21 * f11 + c22 * f21, n22 = c20 * f02 + c21 * f12 + c22 * f22;
    // pulled apart (det F >= 1, so the Hencky trace is >= 0): sand has no glue, so no stress and no stretch is kept.
    // F = I stands in for F's rotation: the material is isotropic, so the next stress doesn't depend on it.
    const det = n00 * (n11 * n22 - n12 * n21) - n01 * (n10 * n22 - n12 * n20) + n02 * (n10 * n21 - n11 * n20);
    if (det >= 1) {
      F[p9] = 1; F[p9 + 1] = 0; F[p9 + 2] = 0; F[p9 + 3] = 0; F[p9 + 4] = 1; F[p9 + 5] = 0; F[p9 + 6] = 0; F[p9 + 7] = 0; F[p9 + 8] = 1;
      const p6 = p * 6; T[p6] = T[p6 + 1] = T[p6 + 2] = T[p6 + 3] = T[p6 + 4] = T[p6 + 5] = 0;
      return;
    }
    // A = F^T F, its eigen pairs (Jacobi): A = V diag(s^2) V^T
    let a00 = n00 * n00 + n10 * n10 + n20 * n20, a01 = n00 * n01 + n10 * n11 + n20 * n21, a02 = n00 * n02 + n10 * n12 + n20 * n22;
    let a11 = n01 * n01 + n11 * n11 + n21 * n21, a12 = n01 * n02 + n11 * n12 + n21 * n22, a22 = n02 * n02 + n12 * n12 + n22 * n22;
    const V = _V; V[0] = 1; V[1] = 0; V[2] = 0; V[3] = 0; V[4] = 1; V[5] = 0; V[6] = 0; V[7] = 0; V[8] = 1;
    for (let sw = 0; sw < 4; sw++) {
      const off = a01 * a01 + a02 * a02 + a12 * a12;
      if (off < 1e-12 * (a00 * a00 + a11 * a11 + a22 * a22 + 1e-20)) break;
      // (p, q) = (0,1), (0,2), (1,2)
      for (let r = 0; r < 3; r++) {
        let apq, app, aqq, P, Q;
        if (r === 0) { apq = a01; app = a00; aqq = a11; P = 0; Q = 1; } else if (r === 1) { apq = a02; app = a00; aqq = a22; P = 0; Q = 2; } else { apq = a12; app = a11; aqq = a22; P = 1; Q = 2; }
        if (Math.abs(apq) < 1e-14) continue;
        const th = (aqq - app) / (2 * apq), t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
        // rotate A
        if (r === 0) {
          const b02 = c * a02 - s * a12, b12 = s * a02 + c * a12;
          a00 = app - t * apq; a11 = aqq + t * apq; a01 = 0; a02 = b02; a12 = b12;
        } else if (r === 1) {
          const b01 = c * a01 - s * a12, b21 = s * a01 + c * a12;
          a00 = app - t * apq; a22 = aqq + t * apq; a02 = 0; a01 = b01; a12 = b21;
        } else {
          const b01 = c * a01 - s * a02, b02 = s * a01 + c * a02;
          a11 = app - t * apq; a22 = aqq + t * apq; a12 = 0; a01 = b01; a02 = b02;
        }
        for (let k = 0; k < 3; k++) { const vp = V[k * 3 + P], vq = V[k * 3 + Q]; V[k * 3 + P] = c * vp - s * vq; V[k * 3 + Q] = s * vp + c * vq; }
      }
    }
    const s0 = Math.sqrt(Math.max(a00, 1e-8)), s1 = Math.sqrt(Math.max(a11, 1e-8)), s2 = Math.sqrt(Math.max(a22, 1e-8));
    let e0 = Math.log(s0), e1 = Math.log(s1), e2 = Math.log(s2);
    const tr = e0 + e1 + e2;
    if (tr >= 0) { e0 = e1 = e2 = 0; }   // pulled apart: sand has no glue, it falls loose
    else {
      const m = tr / 3, d0 = e0 - m, d1 = e1 - m, d2 = e2 - m, dn = Math.sqrt(d0 * d0 + d1 * d1 + d2 * d2);
      const dg = dn + (3 * LA + 2 * MU) / (2 * MU) * tr * this.al[p];
      if (dg > 0 && dn > 1e-9) { const k = dg / dn; e0 -= k * d0; e1 -= k * d1; e2 -= k * d2; }
    }
    // F' = F V diag(exp(e)/s) V^T; U = F V diag(1/s); tau = U diag(2 mu e + la tr e) U^T
    const r0 = Math.exp(e0) / s0, r1 = Math.exp(e1) / s1, r2 = Math.exp(e2) / s2;
    // M = V diag(r) V^T
    const m00 = V[0] * V[0] * r0 + V[1] * V[1] * r1 + V[2] * V[2] * r2, m01 = V[0] * V[3] * r0 + V[1] * V[4] * r1 + V[2] * V[5] * r2;
    const m02 = V[0] * V[6] * r0 + V[1] * V[7] * r1 + V[2] * V[8] * r2, m11 = V[3] * V[3] * r0 + V[4] * V[4] * r1 + V[5] * V[5] * r2;
    const m12 = V[3] * V[6] * r0 + V[4] * V[7] * r1 + V[5] * V[8] * r2, m22 = V[6] * V[6] * r0 + V[7] * V[7] * r1 + V[8] * V[8] * r2;
    F[p9] = n00 * m00 + n01 * m01 + n02 * m02; F[p9 + 1] = n00 * m01 + n01 * m11 + n02 * m12; F[p9 + 2] = n00 * m02 + n01 * m12 + n02 * m22;
    F[p9 + 3] = n10 * m00 + n11 * m01 + n12 * m02; F[p9 + 4] = n10 * m01 + n11 * m11 + n12 * m12; F[p9 + 5] = n10 * m02 + n11 * m12 + n12 * m22;
    F[p9 + 6] = n20 * m00 + n21 * m01 + n22 * m02; F[p9 + 7] = n20 * m01 + n21 * m11 + n22 * m12; F[p9 + 8] = n20 * m02 + n21 * m12 + n22 * m22;
    const te = e0 + e1 + e2, t0 = 2 * MU * e0 + LA * te, t1 = 2 * MU * e1 + LA * te, t2 = 2 * MU * e2 + LA * te;
    // U columns: F_trial v_k / s_k
    const u00 = (n00 * V[0] + n01 * V[3] + n02 * V[6]) / s0, u10 = (n10 * V[0] + n11 * V[3] + n12 * V[6]) / s0, u20 = (n20 * V[0] + n21 * V[3] + n22 * V[6]) / s0;
    const u01 = (n00 * V[1] + n01 * V[4] + n02 * V[7]) / s1, u11 = (n10 * V[1] + n11 * V[4] + n12 * V[7]) / s1, u21 = (n20 * V[1] + n21 * V[4] + n22 * V[7]) / s1;
    const u02 = (n00 * V[2] + n01 * V[5] + n02 * V[8]) / s2, u12 = (n10 * V[2] + n11 * V[5] + n12 * V[8]) / s2, u22 = (n20 * V[2] + n21 * V[5] + n22 * V[8]) / s2;
    const p6 = p * 6;
    T[p6] = u00 * u00 * t0 + u01 * u01 * t1 + u02 * u02 * t2;
    T[p6 + 1] = u00 * u10 * t0 + u01 * u11 * t1 + u02 * u12 * t2;
    T[p6 + 2] = u00 * u20 * t0 + u01 * u21 * t1 + u02 * u22 * t2;
    T[p6 + 3] = u10 * u10 * t0 + u11 * u11 * t1 + u12 * u12 * t2;
    T[p6 + 4] = u10 * u20 * t0 + u11 * u21 * t1 + u12 * u22 * t2;
    T[p6 + 5] = u20 * u20 * t0 + u21 * u21 * t1 + u22 * u22 * t2;
  }

  // The skin (the board's method 7 drawing): MPM points are samples of one body of sand, so the packed ones are drawn
  // as one smooth surface. Each packed point raises a round cap over the columns round it; small holes close (grow by a
  // cell, shrink back); the edge slopes down into the ground. Only cells with sand are drawn.
  drawSkin() {
    const n = this.n, x = this.x, V = SK + 1, H = this.sh, Mk = this.sm, M2 = this.sm2, Cc = this.sc, Wt = this.sw;
    if (!this.inSkin || this.inSkin.length < this.cap) this.inSkin = new Uint8Array(this.cap);
    const IS = this.inSkin;
    // where: the middle of the packed points
    let ax = 0, az = 0, k = 0;
    for (let p = 0; p < n; p++) { IS[p] = 0; if (this.dn[p] >= SK_PACK) { ax += x[p * 3]; az += x[p * 3 + 2]; k++; } }
    const g = this.skin.geometry;
    if (k < 4) { this.skin.visible = false; return; }
    const ox = Math.round((ax / k) / SKD) * SKD - SK * SKD / 2, oz = Math.round((az / k) / SKD) * SKD - SK * SKD / 2;
    // Keep the surface of a dense moving pour consistent with the truck and ground.
    const attrs=g.attributes.cargo.array, family=g.attributes.families.array;
    const detail=g.attributes.surfaceLook.array;
    attrs.fill(0); family.fill(0); detail.fill(0);
    H.fill(-1e9); Wt.fill(0); Cc.fill(0); Mk.fill(0); M2.fill(0);
    let i0 = V, i1 = -1, j0 = V, j1 = -1;   // (the covered box: the loops below stay in it)
    const R = DX * 0.95, R2 = R * R, rc = Math.ceil(R / SKD), lift = DX * 0.62 * 0.55;
    for (let p = 0; p < n; p++) {
      if (this.dn[p] < SK_PACK) continue;
      const px = x[p * 3], py = x[p * 3 + 1] + lift, pz = x[p * 3 + 2];
      const ci = Math.round((px - ox) / SKD), cj = Math.round((pz - oz) / SKD);
      if (ci < 0 || cj < 0 || ci > SK || cj > SK) continue;
      IS[p] = 1;
      if (ci - rc < i0) i0 = ci - rc; if (ci + rc > i1) i1 = ci + rc; if (cj - rc < j0) j0 = cj - rc; if (cj + rc > j1) j1 = cj + rc;
      const look=cargoTypes[this.mat[p]] || cargoTypes[0];
      const gc = this.gcol[this.mat[p]] || this.gcol[0], col = this.grainTint(gc,this.moist[p]), tn = 0.92 + this.tint[p] * 0.16;
      for (let j = Math.max(0, cj - rc); j <= Math.min(SK, cj + rc); j++) for (let i = Math.max(0, ci - rc); i <= Math.min(SK, ci + rc); i++) {
        const dx = ox + i * SKD - px, dz = oz + j * SKD - pz, d2 = dx * dx + dz * dz;
        if (d2 >= R2) continue;
        const q = j * V + i, h = py + Math.sqrt(R2 - d2) * 0.7, w = 1 - d2 / R2;
        if (h > H[q]) H[q] = h;
        for(let j=0;j<3;j++) {
          attrs[q*4+j]+=look[j]*w;
          family[q*3+j]+=look[3+j]*w;
        }
        attrs[q*4+3]+=this.moist[p]*w;
        for(let j=0;j<4;j++) detail[q*4+j]+=look[6+j]*w;
        Wt[q] += w; Cc[q * 3] += col.r * tn * w; Cc[q * 3 + 1] += col.g * tn * w; Cc[q * 3 + 2] += col.b * tn * w;
      }
    }
    if (i1 < 0) { this.skin.visible = false; return; }
    i0 = Math.max(0, i0 - 2); j0 = Math.max(0, j0 - 2); i1 = Math.min(SK, i1 + 2); j1 = Math.min(SK, j1 + 2);
    // covered columns; close small holes (grow, then shrink)
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const q = j * V + i; Mk[q] = H[q] > -1e8 ? 1 : 0; }
    const morph = (A, B, grow) => {
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        let v = grow ? 0 : 1;
        for (let b = -1; b <= 1 && v === (grow ? 0 : 1); b++) for (let a = -1; a <= 1; a++) {
          const ii = i + a, jj = j + b, m = ii < 0 || jj < 0 || ii >= V || jj >= V ? 0 : A[jj * V + ii];
          if (grow ? m : !m) { v = grow ? 1 : 0; break; }
        }
        B[j * V + i] = v;
      }
    };
    morph(Mk, M2, true); morph(M2, Mk, false);
    // heights: filled holes take their neighbours' mean, covered cells are smoothed once; the edge ring sits just under the ground
    const pos = g.attributes.position.array, nor = g.attributes.normal.array, colA = g.attributes.color.array, s = this.sand;
    const T = M2;   // (reused: 1 = drawn vertex)
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const q = j * V + i;
      if (Mk[q] && H[q] < -1e8) {   // a closed hole
        let t = 0, c = 0, r = 0, gg = 0, bb = 0;
        for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const ii = i + a, jj = j + b; if (ii < 0 || jj < 0 || ii >= V || jj >= V) continue; const qq = jj * V + ii; if (H[qq] > -1e8) { t += H[qq]; c++; if (Wt[qq] > 0) { r += Cc[qq * 3] / Wt[qq]; gg += Cc[qq * 3 + 1] / Wt[qq]; bb += Cc[qq * 3 + 2] / Wt[qq]; } } }
        if (c) { H[q] = t / c; Wt[q] = 1; Cc[q * 3] = r / c; Cc[q * 3 + 1] = gg / c; Cc[q * 3 + 2] = bb / c; } else Mk[q] = 0;
      }
    }
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const q = j * V + i, X = ox + i * SKD, Z = oz + j * SKD;
      let edge = !Mk[q];
      if (edge) { let near = false; for (let b = -1; b <= 1 && !near; b++) for (let a = -1; a <= 1; a++) { const ii = i + a, jj = j + b; if (ii >= 0 && jj >= 0 && ii < V && jj < V && Mk[jj * V + ii]) { near = true; break; } } T[q] = near ? 1 : 0; }
      else T[q] = 1;
      let y;
      if (!T[q]) y = 0;
      else {
        const gy = s.inside(X, Z) ? s.heightAt(X, Z) : 0;
        if (edge) { y = gy - 0.03; let r = 0, gg = 0, bb = 0, c = 0; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const ii = i + a, jj = j + b; if (ii < 0 || jj < 0 || ii >= V || jj >= V) continue; const qq = jj * V + ii; if (Mk[qq] && Wt[qq] > 0) { r += Cc[qq * 3] / Wt[qq]; gg += Cc[qq * 3 + 1] / Wt[qq]; bb += Cc[qq * 3 + 2] / Wt[qq]; c++; } } if (c) { Cc[q * 3] = r / c; Cc[q * 3 + 1] = gg / c; Cc[q * 3 + 2] = bb / c; Wt[q] = 1; } }
        else {
          let t = 0, c = 0;
          for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const ii = i + a, jj = j + b; if (ii < 0 || jj < 0 || ii >= V || jj >= V) continue; const qq = jj * V + ii; if (Mk[qq] && H[qq] > -1e8) { t += H[qq] * (a || b ? 1 : 4); c += a || b ? 1 : 4; } }
          y = Math.max(gy + 0.02, c ? t / c : H[q]);
          // (next to the edge: halfway down, so the body's rim slopes into the ground rather than standing as a wall)
          let rim = false; for (let b = -1; b <= 1 && !rim; b++) for (let a = -1; a <= 1; a++) { const ii = i + a, jj = j + b; if (ii < 0 || jj < 0 || ii >= V || jj >= V || !Mk[jj * V + ii]) { rim = true; break; } }
          if (rim) y = gy + 0.02 + (y - gy - 0.02) * 0.45;
        }
      }
      pos[q * 3] = X; pos[q * 3 + 1] = y; pos[q * 3 + 2] = Z;
      const w = Wt[q] || 1;
      for(let j=0;j<3;j++) { attrs[q*4+j]/=w; family[q*3+j]/=w; }
      for(let j=0;j<4;j++) detail[q*4+j]/=w;
      attrs[q*4+3]/=w;
      colA[q * 3] = Cc[q * 3] / w; colA[q * 3 + 1] = Cc[q * 3 + 1] / w; colA[q * 3 + 2] = Cc[q * 3 + 2] / w;
    }
    // normals from the heights; triangles over cells whose four corners are drawn
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const q = j * V + i; if (!T[q]) continue;
      const hl = pos[(j * V + (i > 0 && T[q - 1] ? i - 1 : i)) * 3 + 1], hr = pos[(j * V + (i < SK && T[q + 1] ? i + 1 : i)) * 3 + 1];
      const hd = pos[((j > 0 && T[q - V] ? j - 1 : j) * V + i) * 3 + 1], hu = pos[((j < SK && T[q + V] ? j + 1 : j) * V + i) * 3 + 1];
      const nx = hl - hr, nz = hd - hu, ny = 2 * SKD, l = Math.hypot(nx, ny, nz);
      nor[q * 3] = nx / l; nor[q * 3 + 1] = ny / l; nor[q * 3 + 2] = nz / l;
    }
    const idx = g.index.array; let m = 0;
    for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
      const a = j * V + i, b = a + 1, c = a + V, d = c + 1;
      if (!T[a] || !T[b] || !T[c] || !T[d] || !(Mk[a] || Mk[b] || Mk[c] || Mk[d])) continue;
      idx[m++] = a; idx[m++] = c; idx[m++] = b; idx[m++] = b; idx[m++] = c; idx[m++] = d;
    }
    g.setDrawRange(0, m);
    this.skin.visible = m > 0;
    g.attributes.surfaceLook.needsUpdate = g.attributes.cargo.needsUpdate = g.attributes.families.needsUpdate = true;
    g.attributes.position.needsUpdate = true; g.attributes.normal.needsUpdate = true; g.attributes.color.needsUpdate = true; g.index.needsUpdate = true;
  }

  grainTint(gc,w) {
    const u=Math.max(0,Math.min(2,w*2)), i=u<1?0:1;
    return this._c.copy(gc[i]).lerp(gc[i+1],u-i);
  }

  draw() {
    this.drawSkin();
    const M = this.mesh, m = this._m, q = this._q, P = this._p, S = this._s, c = this._c;
    const r = DX * 0.48;
    for (let i = 0; i < this.n; i++) {
      const i3 = i * 3, i4 = i * 4;
      P.set(this.x[i3], this.x[i3 + 1] + r * 0.4, this.x[i3 + 2]);
      q.set(this.rot[i4], this.rot[i4 + 1], this.rot[i4 + 2], this.rot[i4 + 3]);
      // lone points are lumps; packed ones sit just under the skin (drawSkin) and only their tops show, as texture
      const pk = this.inSkin[i] ? 1 : 0, k = (0.85 + this.tint[i] * 0.3) * (1 - 0.25 * pk);
      S.set(r * k, r * k * (0.8 - 0.2 * pk), r * k);
      m.compose(P, q, S); M.setMatrixAt(i, m);
      const gc = this.gcol[this.mat[i]] || this.gcol[0], w = this.moist[i];
      streamRecipe(M,i,this.mat[i],w,true);
      this.grainTint(gc,w).multiplyScalar(0.92 + this.tint[i] * 0.16); M.setColorAt(i, c);
    }
    M.geometry.attributes.mineralLayer.needsUpdate=M.geometry.attributes.recipe.needsUpdate=true;
    M.count = this.n; M.visible = this.n > 0;
    M.instanceMatrix.needsUpdate = true; if (M.instanceColor) M.instanceColor.needsUpdate = true;
  }
}
const _m4 = new THREE.Matrix4(), _tv = new Float64Array(3);
const _V = new Float64Array(9), _wx = new Float64Array(3), _wy = new Float64Array(3), _wz = new Float64Array(3);
