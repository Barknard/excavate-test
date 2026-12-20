// Machine hulls: the solid shape of every machine's body, so that one machine's tools keep out of another's body
// (Eddie: "some of the parts clip between vehicles. lets prevent that. for example, the excavator boom and bucket clip
// through the dumptruck bed. that should not be possible").
//
// A hull is a solid object of a machine's model (its root, or a part that turns with the body, like an excavator's
// house) with the parts that move on their own (its tools: arms, booms, buckets, blades) taken out. It is kept as a
// grid of columns in the object's own frame: each column runs from the lowest to the highest bit of the model over it,
// and hollows (a truck's bed between its walls, the gap between a cab and a bed) are filled up to the lower of the walls
// round them, so a bucket down inside a bed's walls counts as inside the truck. One grid per kind of machine and hull
// (the four dump trucks share theirs), made from the model the first time it is asked for (a few milliseconds).
//
//   SOLIDS[kind](m) -> [[hull objects], { name: tool part }]   (kinds not listed: the root, no tools)
//   gridOf(obj, skip, cell, faces) -> the columns of obj (skip: objects whose subtrees are left out; faces: points
//                                    across every face too, not only along the edges: the fine grid of tools/clip.mjs)
//   hullsOf(m) -> [{ obj, g }]       the machine's hulls with their grids
//   sinkInto(self, x, y, z, r)       how far up the point (x, y, z), kept r clear of everything, must go to be clear of
//                                    every other machine's body (0: it is clear); sunk.who is that machine
// Cost: a few machines near the point, a handful of grid cells each. The tools/clip.mjs check (stage "clip" of
// tools/check.mjs) uses the same hull objects.
import * as THREE from 'three';
import { FineMesh } from './detail.js';

// Keep the trailer and raised bed in their own local frames. A deck
// rotating behind a cab must not become part of the cab's suspension.
export const SOLIDS = {
  cabover:m=>[[m.root,m.deck,m.tail],{}],
  longnose:m=>[[m.root,m.deck,m.tail],{}],
  dumptruck:m=>[[m.root,m.deck,m.bed,m.gate],{}],
  excavator: (m) => [[m.lower, m.upper], { boom: m.boom, stick: m.stick, bucket: m.bucket }],
  backhoe: (m) => [[m.root], { swing: m.swing, boom: m.hboom, stick: m.hstick, bucket: m.hbucket, arms: m.larms, stabL: m.stabs && m.stabs[0], stabR: m.stabs && m.stabs[1] }],
  loader: (m) => [[m.root], { arms: m.arms, bucket: m.bucket }],
  skidsteer: (m) => [[m.root], { arms: m.arms, bucket: m.bucket }],
  bulldozer: (m) => [[m.root], { blade: m.blade }],
  grader: (m) => [[m.root], { blade: m.blade }],
  rockbreaker: (m) => [[m.root, m.upper], { boom: m.rboom, stick: m.rstick, hammer: m.rham }],
  trencher: (m) => [[m.root], { bar:m.bar, screw:m.screw }],
  driller: (m) => [[m.root], { mast: m.dmast, head: m.dhead, auger: m.dauger, out0: m.dout && m.dout[0], out1: m.dout && m.dout[1], out2: m.dout && m.dout[2], out3: m.dout && m.dout[3] }],
  feller: (m) => [[m.root, m.upper], { boom: m.fboom, stick: m.fstick, head: m.fhang }],
  logtruck: (m) => [[m.root], { boom: m.kboom, jib: m.kjib, grab: m.kgrab }],
  snowplow: (m) => [[m.root], { plow: m.plow }],
  mixer: (m) => [[m.root], { turret: m.turret, boom1: m.boom1, boom2: m.boom2, boom3: m.boom3, hose: m.hoseG, hoseL: m.hoseL, leg0: m.legG && m.legG[0], leg1: m.legG && m.legG[1], leg2: m.legG && m.legG[2], leg3: m.legG && m.legG[3] }],
  crane: (m) => [[m.tower], { hook: m.block }],
};
export function solidsOf(m) {
  const f = SOLIDS[m.kind] || ((q) => [[q.root], {}]);
  const [h, t] = f(m);
  return [h.filter(Boolean), Object.entries(t).filter(([, o]) => o)];
}

// the meshes that make up object o (leaving out the subtrees in `skip`, hidden ones, loads, the merged draw meshes)
export function meshesOf(o, skip) {
  const out = [];
  const walk = (n) => {
    if (n !== o && skip.has(n)) return;
    if (!n.visible || n.name === 'loadMesh' || n.name === 'hload') return;   // (a load's heap is not body)
    // (the fine detail, bolts and hoses on the surface, and the outlines, a shell just round the shape, add nothing)
    if (n.isMesh && !n.isSprite && !(n instanceof FineMesh) && !(n.material && n.material.side === THREE.BackSide) && !(n.name || '').startsWith('merged') && n.geometry && n.geometry.attributes.position) out.push(n);
    for (const c of n.children) walk(c);
  };
  walk(o);
  return out;
}

const _inv = new THREE.Matrix4(), _m = new THREE.Matrix4();
const _a = new THREE.Vector3();
// points on the meshes, in the frame of `frame`, flat [x, y, z, ...]: along every edge (step apart), and across every
// face too when `faces`
export function pointsOf(meshes, frame, step, faces) {
  frame.updateMatrixWorld(true);
  _inv.copy(frame.matrixWorld).invert();
  const out = [];
  let V = new Float32Array(0);
  for (const me of meshes) {
    _m.multiplyMatrices(_inv, me.matrixWorld);
    const P = me.geometry.attributes.position, I = me.geometry.index, n = I ? I.count : P.count, e = _m.elements;
    // every vertex into the frame once
    if (V.length < P.count * 3) V = new Float32Array(P.count * 3);
    for (let v = 0; v < P.count; v++) {
      const x = P.getX(v), y = P.getY(v), z = P.getZ(v);
      V[v * 3] = e[0] * x + e[4] * y + e[8] * z + e[12]; V[v * 3 + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]; V[v * 3 + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
    }
    for (let t = 0; t + 2 < n; t += 3) {
      const a = 3 * (I ? I.getX(t) : t), b = 3 * (I ? I.getX(t + 1) : t + 1), c = 3 * (I ? I.getX(t + 2) : t + 2);
      const L = Math.max(Math.hypot(V[a] - V[b], V[a + 1] - V[b + 1], V[a + 2] - V[b + 2]), Math.hypot(V[b] - V[c], V[b + 1] - V[c + 1], V[b + 2] - V[c + 2]), Math.hypot(V[c] - V[a], V[c + 1] - V[a + 1], V[c + 2] - V[a + 2]));
      const k = L < step ? 1 : Math.ceil(L / step);
      if (k === 1) { out.push(V[a], V[a + 1], V[a + 2], V[b], V[b + 1], V[b + 2], V[c], V[c + 1], V[c + 2]); continue; }
      const put = (p, q, r) => out.push(V[a] * p + V[b] * q + V[c] * r, V[a + 1] * p + V[b + 1] * q + V[c + 1] * r, V[a + 2] * p + V[b + 2] * q + V[c + 2] * r);
      if (faces) { for (let s = 0; s <= k; s++) for (let u = 0; u <= k - s; u++) put(s / k, u / k, 1 - (s + u) / k); }
      else for (let s = 0; s < k; s++) { const f = s / k; put(1 - f, f, 0); put(0, 1 - f, f); put(f, 0, 1 - f); }
    }
  }
  return out;
}

// the columns of a hull (see the head comment): { x0, z0, nx, nz, cell, lo, hi, R }
export function gridOf(obj, skip, cell = 0.2, faces = false) {
  const P = pointsOf(meshesOf(obj, skip), obj, cell * 0.7, faces);
  if (!P.length) return null;
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < P.length; i += 3) { x0 = Math.min(x0, P[i]); x1 = Math.max(x1, P[i]); z0 = Math.min(z0, P[i + 2]); z1 = Math.max(z1, P[i + 2]); }
  const nx = Math.floor((x1 - x0) / cell) + 1, nz = Math.floor((z1 - z0) / cell) + 1;
  const lo = new Float32Array(nx * nz).fill(Infinity), hi = new Float32Array(nx * nz).fill(-Infinity);
  for (let i = 0; i < P.length; i += 3) {
    const k = Math.floor((P[i + 2] - z0) / cell) * nx + Math.floor((P[i] - x0) / cell);
    if (P[i + 1] < lo[k]) lo[k] = P[i + 1];
    if (P[i + 1] > hi[k]) hi[k] = P[i + 1];
  }
  // fill the hollows along a line of cells: up to the lower of the highest walls on either side
  const H = new Float32Array(Math.max(nx, nz)), L = new Float32Array(Math.max(nx, nz));
  const fill = (n, at) => {
    let m = -Infinity, l = Infinity;
    for (let i = 0; i < n; i++) { const k = at(i); m = Math.max(m, hi[k]); l = Math.min(l, lo[k]); H[i] = m; L[i] = l; }
    m = -Infinity; l = Infinity;
    for (let i = n - 1; i >= 0; i--) {
      const k = at(i); m = Math.max(m, hi[k]); l = Math.min(l, lo[k]);
      const top = Math.min(H[i], m);
      if (top > hi[k]) { hi[k] = top; lo[k] = Math.min(lo[k], Math.max(L[i], l)); }
    }
  };
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 0; j < nz; j++) fill(nx, (i) => j * nx + i);
    for (let i = 0; i < nx; i++) fill(nz, (j) => j * nx + i);
  }
  const R = Math.max(Math.hypot(x0, z0), Math.hypot(x1, z0), Math.hypot(x0, z1), Math.hypot(x1, z1));
  return { x0, z0, nx, nz, cell, lo, hi, R };
}

// a machine's hulls with their grids (one grid per kind and hull: the same model gives the same grid)
const GRIDS = new Map();
export function hullsOf(m) {
  if (m._hulls) return m._hulls;
  if (!m.root) return (m._hulls = []);
  const [hs, ts] = solidsOf(m);
  const skip = new Set([...hs, ...ts.map(([, o]) => o)]);
  m.root.updateMatrixWorld(true);
  m._hulls = [];
  m._hullR = 0;
  hs.forEach((obj, i) => {
    const key = (m.spec?.motion?.id || m.kind) + ':' + i;
    let g = GRIDS.get(key);
    // (across faces too: a mixer's drum is big faces between few edges, row 66)
    if (g === undefined) { g = gridOf(obj, skip, 0.2, true); GRIDS.set(key, g); }
    if (!g) return;
    m._hulls.push({ obj, g });
    // (how far the hull reaches from the machine's middle, for a quick first test)
    obj.getWorldPosition(_a);
    m._hullR = Math.max(m._hullR, g.R + Math.hypot(_a.x - m.root.position.x, _a.z - m.root.position.z));
  });
  return m._hulls;
}

// how far up the point must go to be r clear of every other machine's body (see the head comment)
export const sunk = { who: null };
const _p = new THREE.Vector3();
export function sinkInto(self, x, y, z, r = 0.1) {
  let need = 0;
  sunk.who = null;
  const fleet = self.fleet;
  if (!fleet) return 0;
  for (const o of fleet) {
    if (o === self || !o.root) continue;
    const q = o.root.position;
    const R = o._hulls ? o._hullR : 8;
    if (Math.abs(q.x - x) > R + r || Math.abs(q.z - z) > R + r) continue;
    for (const { obj, g } of hullsOf(o)) {
      _inv.copy(obj.matrixWorld).invert();
      _p.set(x, y, z).applyMatrix4(_inv);
      const c = g.cell, i0 = Math.max(0, Math.floor((_p.x - r - g.x0) / c)), i1 = Math.min(g.nx - 1, Math.floor((_p.x + r - g.x0) / c));
      const j0 = Math.max(0, Math.floor((_p.z - r - g.z0) / c)), j1 = Math.min(g.nz - 1, Math.floor((_p.z + r - g.z0) / c));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const k = j * g.nx + i;
        // (a column the point is under, like a crane's jib, is no matter: only one it would sink into from above)
        if (_p.y < g.lo[k] - r) continue;
        const d = g.hi[k] + r - _p.y;
        if (d > need) { need = d; sunk.who = o; }
      }
    }
  }
  return need;
}

// the corners of a part's own box (its meshes, not the parts hung on it: skip), and the middles of its bottom edges,
// in its own frame, flat [x, y, z, ...]: the points a machine keeps out of the others' bodies (liftFor)
// rings: that many more rings of the same eight points between the bottom and the top (a tall thin tool, a hammer, can
// cross a truck's bed side with its top above the rim and its bottom under the bed: toolsInto)
export function boxPoints(obj, skip = new Set(), rings = 0) {
  const P = pointsOf(meshesOf(obj, skip), obj, 10, false);
  if (!P.length) return [];
  const a = [Infinity, Infinity, Infinity], b = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) { a[k] = Math.min(a[k], P[i + k]); b[k] = Math.max(b[k], P[i + k]); }
  const out = [], mx = (a[0] + b[0]) / 2, mz = (a[2] + b[2]) / 2;
  for (const x of [a[0], b[0]]) for (const y of [a[1], b[1]]) for (const z of [a[2], b[2]]) out.push(x, y, z);
  for (const y of [a[1], b[1]]) out.push(mx, y, a[2], mx, y, b[2], a[0], y, mz, b[0], y, mz);
  for (let k = 1; k <= rings; k++) {
    const y = a[1] + (b[1] - a[1]) * k / (rings + 1);
    out.push(a[0], y, a[2], b[0], y, a[2], a[0], y, b[2], b[0], y, b[2], mx, y, a[2], mx, y, b[2], a[0], y, mz, b[0], y, mz);
  }
  return out;
}
// how far up the points (flat, in obj's frame, obj's world matrix up to date) must go to be r clear of every other
// machine's body (0: they are clear); sunk.who is that machine. The part is carried into each nearby hull's frame once
// (one matrix product per hull), not point by point
const _ph = new THREE.Matrix4();
export function liftFor(self, obj, pts, r = 0.1) {
  let need = 0;
  sunk.who = null;
  const fleet = self.fleet;
  if (!fleet || !pts.length) return 0;
  const W = obj.matrixWorld.elements, px = W[12], pz = W[14];
  // (the part's own reach from its origin, once)
  let ext = obj._ptsExt;
  if (ext === undefined || obj._ptsFor !== pts) {
    ext = 0;
    for (let i = 0; i < pts.length; i += 3) ext = Math.max(ext, Math.hypot(pts[i], pts[i + 1], pts[i + 2]));
    obj._ptsExt = ext; obj._ptsFor = pts;
  }
  for (const o of fleet) {
    if (o === self || !o.root) continue;
    const q = o.root.position, R = (o._hulls ? o._hullR : 8) + ext + r;
    if (Math.abs(q.x - px) > R || Math.abs(q.z - pz) > R) continue;
    for (const { obj: h, g } of hullsOf(o)) {
      _ph.copy(h.matrixWorld).invert().multiply(obj.matrixWorld);
      const e = _ph.elements, c = g.cell;
      for (let i = 0; i < pts.length; i += 3) {
        const x = pts[i], y = pts[i + 1], z = pts[i + 2];
        const lx = e[0] * x + e[4] * y + e[8] * z + e[12], ly = e[1] * x + e[5] * y + e[9] * z + e[13], lz = e[2] * x + e[6] * y + e[10] * z + e[14];
        const i0 = Math.max(0, Math.floor((lx - r - g.x0) / c)), i1 = Math.min(g.nx - 1, Math.floor((lx + r - g.x0) / c));
        if (i0 > i1) continue;
        const j0 = Math.max(0, Math.floor((lz - r - g.z0) / c)), j1 = Math.min(g.nz - 1, Math.floor((lz + r - g.z0) / c));
        for (let j = j0; j <= j1; j++) for (let k = j * g.nx + i0, kk = j * g.nx + i1; k <= kk; k++) {
          // (a column the point is under, like a crane's jib, is no matter: only one it would sink into from above)
          if (ly < g.lo[k] - r) continue;
          const d = g.hi[k] + r - ly;
          if (d > need) { need = d; sunk.who = o; }
        }
      }
    }
  }
  return need;
}
// is any other machine's middle within d of this one's (a cheap first test before liftFor)
export function anyNear(self, d) {
  if (!self.fleet || !self.root) return false;
  const p = self.root.position;
  for (const o of self.fleet) if (o !== self && o.root && Math.abs(o.root.position.x - p.x) < d && Math.abs(o.root.position.z - p.z) < d) return true;
  return false;
}

// The tools that keep out of the others' bodies by themselves (they lift clear: the excavator's and the backhoe's arm,
// a loader's raised bucket; a loader's low bucket is in its footprint, contact.js). Every other tool (a backhoe's
// stabilisers, a mixer's pump boom and legs, blades, a log truck's crane) stands where it is: a machine driving up must stop short
// of it (toolsInto, contact.js blocked).
const LIFTS = { excavator: ['boom', 'stick', 'bucket'], backhoe: ['boom', 'stick', 'bucket'], loader: ['arms', 'bucket'], skidsteer: ['arms', 'bucket'] };
// A lifting tool lifts only while its machine works: driving, parked or asleep the arm is stowed and stands where it
// is like any other (row 66: a mixer drove its drum into a parked excavator's bucket, too tall to lift over)
const AT_WORK = new Set(['digging', 'holding', 'working']);
function fixedTools(o) {
  if (!o._fixedTools) {
    if (!o.root) return [];
    const [hs, ts] = solidsOf(o), skip = new Set([...hs, ...ts.map(([, q]) => q)]), L = LIFTS[o.kind] || [];
    const all = ts.map(([n, q]) => ({ n, obj: q, pts: boxPoints(q, skip, 2) })).filter((t) => t.pts.length);
    o._fixedTools = all.filter((t) => !L.includes(t.n));
    o._allTools = all;
  }
  return AT_WORK.has(o.state) ? o._fixedTools : o._allTools;
}
// how deep a standing tool would be inside a body if m stood at (x, z) facing h (0: none): the tools of the machines
// nearby inside m's body, or m's own standing tools (a blade, a chute) inside another machine's; toolHit.who is the
// other machine
export const toolHit = { who: null };
const _rel = new THREE.Matrix4(), _ri = new THREE.Matrix4(), _hi = new THREE.Matrix4(), _rot = new THREE.Matrix4();
export function toolsInto(m, x, z, h) {
  toolHit.who = null;
  if (!m.fleet || !m.root) return 0;
  const own = ownToolsInto(m, x, z, h), ownWho = toolHit.who;
  let deep = 0, hulls = null, u = null;
  // m moved to (x, z) and turned to h: its own tilt kept (a truck rolled on a slope), the turn added about the up axis
  const dh = h - (m.heading || 0), c = Math.cos(dh), s = Math.sin(dh), y0 = m.root.position.y;
  for (const o of m.fleet) {
    if (o === m || !o.root || Math.abs(o.root.position.x - x) > 13 || Math.abs(o.root.position.z - z) > 13) continue;
    const T = fixedTools(o);
    if (!T.length) continue;
    if (!hulls) {
      hulls = hullsOf(m);
      if (!hulls.length) return 0;
      _ri.copy(m.root.matrixWorld).invert();
      _rot.copy(m.root.matrixWorld).setPosition(0, 0, 0).invert(); u = _rot.elements;
    }
    for (const t of T) {
      if (!t.obj.visible) continue;
      const e = t.obj.matrixWorld.elements, P = t.pts;
      for (const { obj, g } of hulls) {
        // the hull's place on the machine now (an excavator's house turned as it is), m moved to (x, z, h)
        _rel.multiplyMatrices(_ri, obj.matrixWorld).invert();
        const r = _rel.elements;
        for (let i = 0; i < P.length; i += 3) {
          const ax = e[0] * P[i] + e[4] * P[i + 1] + e[8] * P[i + 2] + e[12] - x;
          const wy = e[1] * P[i] + e[5] * P[i + 1] + e[9] * P[i + 2] + e[13] - y0;
          const az = e[2] * P[i] + e[6] * P[i + 1] + e[10] * P[i + 2] + e[14] - z;
          const wx = ax * c - az * s, wz = ax * s + az * c;   // the turn taken off, then into m's own (tilted) frame
          const lx = u[0] * wx + u[4] * wy + u[8] * wz, ly = u[1] * wx + u[5] * wy + u[9] * wz, lz = u[2] * wx + u[6] * wy + u[10] * wz;
          const hx = r[0] * lx + r[4] * ly + r[8] * lz + r[12], hy = r[1] * lx + r[5] * ly + r[9] * lz + r[13], hz = r[2] * lx + r[6] * ly + r[10] * lz + r[14];
          const i0 = Math.floor((hx - g.x0) / g.cell), j0 = Math.floor((hz - g.z0) / g.cell);
          if (i0 < 0 || j0 < 0 || i0 >= g.nx || j0 >= g.nz) continue;
          const k = j0 * g.nx + i0, d = Math.min(g.hi[k] - hy, hy - g.lo[k]);
          if (d > deep) { deep = d; toolHit.who = o; }
        }
      }
    }
  }
  if (own > deep) { toolHit.who = ownWho; return own; }
  return deep;
}
function ownToolsInto(m, x, z, h) {
  const T = fixedTools(m);
  if (!T.length) return 0;
  let deep = 0, inv = false, f = null;
  const dh = h - (m.heading || 0), c = Math.cos(dh), s = Math.sin(dh), y0 = m.root.position.y;
  for (const o of m.fleet) {
    if (o === m || !o.root || Math.abs(o.root.position.x - x) > 13 || Math.abs(o.root.position.z - z) > 13) continue;
    if (!inv) { _ri.copy(m.root.matrixWorld).invert(); _rot.copy(m.root.matrixWorld).setPosition(0, 0, 0); f = _rot.elements; inv = true; }
    for (const { obj, g } of hullsOf(o)) {
      _hi.copy(obj.matrixWorld).invert();
      const q = _hi.elements;
      for (const t of T) {
        if (!t.obj.visible) continue;
        _rel.multiplyMatrices(_ri, t.obj.matrixWorld);   // the tool in m's own frame
        const e = _rel.elements, P = t.pts;
        for (let i = 0; i < P.length; i += 3) {
          const lx = e[0] * P[i] + e[4] * P[i + 1] + e[8] * P[i + 2] + e[12], ly = e[1] * P[i] + e[5] * P[i + 1] + e[9] * P[i + 2] + e[13];
          const lz = e[2] * P[i] + e[6] * P[i + 1] + e[10] * P[i + 2] + e[14];
          // m moved to (x, z, h): its own tilt kept, the turn added about the up axis
          const ax = f[0] * lx + f[4] * ly + f[8] * lz, wy = y0 + f[1] * lx + f[5] * ly + f[9] * lz, az = f[2] * lx + f[6] * ly + f[10] * lz;
          const wx = x + ax * c + az * s, wz = z - ax * s + az * c;
          const hx = q[0] * wx + q[4] * wy + q[8] * wz + q[12], hy = q[1] * wx + q[5] * wy + q[9] * wz + q[13], hz = q[2] * wx + q[6] * wy + q[10] * wz + q[14];
          const i0 = Math.floor((hx - g.x0) / g.cell), j0 = Math.floor((hz - g.z0) / g.cell);
          if (i0 < 0 || j0 < 0 || i0 >= g.nx || j0 >= g.nz) continue;
          const k = j0 * g.nx + i0, d = Math.min(g.hi[k] - hy, hy - g.lo[k]);
          if (d > deep) { deep = d; toolHit.who = o; }
        }
      }
    }
  }
  return deep;
}
