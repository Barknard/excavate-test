// Row 81 (Eddie Dec 16: "a dragable road build ... each base layer is wider then the top layer. widest dirt, then
// clay, then gravel, then asphalt", and then "Add sand too"): the road a finger draws. Lane U owns the drawing and its ghost; the crew's build
// (buildjob.js, lane C) builds it.
//   ROAD                          metres across each layer, widest at the bottom
//   LAYERS                        the layers bottom to top: [{ id, width, color }]
//   new RoadLine(clip)            .add(x, z) -> true when the line changed; .pts (the eased centre line, a point about
//                                 every STEP m), .raw (where the finger went), .length, .ok (long enough), .clear()
//   sample(pts, step)             the line again with a point every `step` m
//   bands(pts, size)              { dirt, clay, sand, gravel, asphalt }: a Region (region.js grid) for each layer's cells
//   new RoadGhost(sand)           the see-through plan on the ground: .mesh, .set(pts), .fade() (then .gone),
//                                 .update(dt) -> true while it changes, .dispose()
// The line follows the finger with its bends rounded (over about TURN_R of line, so a grader and a roller can follow
// it) and goes back to wherever a finger returns over it. It stays inside the play area (clip(x, z) from the caller).
import * as THREE from 'three';
import { Region } from './region.js';

export const ROAD = { dirt: 6.0, clay: 5.2, sand: 4.4, gravel: 3.6, asphalt: 2.8 };
export const LAYERS = [
  { id: 'dirt', width: ROAD.dirt, color: 0x9a7350 },
  { id: 'clay', width: ROAD.clay, color: 0xad8866 },
  { id: 'sand', width: ROAD.sand, color: 0xe2c48a },
  { id: 'gravel', width: ROAD.gravel, color: 0x9a9a96 },
  { id: 'asphalt', width: ROAD.asphalt, color: 0x3c3f44 },
];
export const STEP = 0.5;        // m between points of the centre line
export const MIN_LEN = 6;       // m: a shorter line is no road (it fades away)
export const MAX_LEN = 60;      // m: the line stops growing here
export const TURN_R = 3;        // m of line each bend is rounded over

// the line again with a point every `step` m (straight between the points given)
export function sample(pts, step = STEP) {
  if (pts.length < 2) return pts.map((p) => ({ x: p.x, z: p.z }));
  const out = [{ x: pts[0].x, z: pts[0].z }];
  let carry = 0;
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1], b = pts[k], d = Math.hypot(b.x - a.x, b.z - a.z);
    let s = step - carry;
    while (s <= d) { out.push({ x: a.x + (b.x - a.x) * s / d, z: a.z + (b.z - a.z) * s / d }); s += step; }
    carry = d - (s - step);
  }
  const L = pts[pts.length - 1], E = out[out.length - 1];
  if (Math.hypot(L.x - E.x, L.z - E.z) > step * 0.3) out.push({ x: L.x, z: L.z });
  return out;
}

export function lengthOf(pts) { let s = 0; for (let k = 1; k < pts.length; k++) s += Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z); return s; }

export class RoadLine {
  constructor(clip = null) { this.clip = clip; this.clear(); }
  clear() { this.raw = []; this.pts = []; this.length = 0; }
  get ok() { return this.length >= MIN_LEN; }
  // a finger point: the raw line follows the finger a point every STEP m; pts is that line eased (bends rounded)
  add(x, z) {
    if (this.clip) { const c = this.clip(x, z); if (!c) return false; x = c.x; z = c.z; }
    const P = this.raw;
    if (!P.length) { P.push({ x, z }); this.ease(); return true; }
    // the finger back over the line it drew: the line goes back to there (a finger that changes its mind)
    for (let k = P.length - 4; k >= 0; k--) if (Math.hypot(P[k].x - x, P[k].z - z) < 0.8) { P.length = k + 1; this.ease(); return true; }
    let grew = false;
    for (let guard = 0; guard < 400; guard++) {
      const e = P[P.length - 1], dx = x - e.x, dz = z - e.z, d = Math.hypot(dx, dz);
      if (d < STEP || lengthOf(P) + STEP > MAX_LEN) break;
      P.push({ x: e.x + dx / d * STEP, z: e.z + dz / d * STEP }); grew = true;
    }
    if (grew) this.ease();
    return grew;
  }
  // round the bends: a running mean over about TURN_R of line (three times), the ends kept where the finger put them
  ease() {
    let P = this.raw.map((q) => ({ x: q.x, z: q.z }));
    const w = Math.max(1, Math.round(TURN_R / STEP));
    for (let pass = 0; pass < 3 && P.length > 2; pass++) {
      const Q = P.map((q) => ({ x: q.x, z: q.z }));
      for (let i = 1; i < P.length - 1; i++) {
        const h = Math.min(w, i, P.length - 1 - i);   // narrower near the ends, so they stay put
        let sx = 0, sz = 0; for (let k = i - h; k <= i + h; k++) { sx += P[k].x; sz += P[k].z; }
        Q[i].x = sx / (2 * h + 1); Q[i].z = sz / (2 * h + 1);
      }
      P = Q;
    }
    this.pts = P.length > 1 ? sample(P, STEP) : P;
    this.length = lengthOf(this.pts);
  }
}

// each layer's cells: every cell whose middle is within half the layer's width of the line
export function bands(pts, size) {
  const out = {};
  const P = sample(pts, 0.25);
  for (const L of LAYERS) {
    const r = new Region(size), h = L.width / 2;
    for (const p of P) r.stamp(p.x, p.z, h);
    r.version++;
    out[L.id] = r;
  }
  return out;
}

// the plan on the ground: one see-through ribbon per layer, widest lowest, following the ground
export class RoadGhost {
  constructor(sand) {
    this.sand = sand;
    this.mesh = new THREE.Group(); this.mesh.name = 'roadGhost';
    this.mats = LAYERS.map((L, k) => new THREE.MeshBasicMaterial({ color: L.color, transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 - k, polygonOffsetUnits: -2 - k }));
    this.strips = LAYERS.map((L, k) => { const m = new THREE.Mesh(new THREE.BufferGeometry(), this.mats[k]); m.renderOrder = 3 + k; m.frustumCulled = false; this.mesh.add(m); return m; });
    this.show = 0; this.want = 0; this.gone = false; this.n = 0;
  }
  set(pts) {
    const P = sample(pts, STEP);
    this.n = P.length; this.want = P.length >= 2 ? 1 : 0;
    if (P.length < 2) { for (const s of this.strips) s.visible = false; return; }
    LAYERS.forEach((L, k) => {
      const h = L.width / 2, lift = 0.04 + 0.015 * k, pos = new Float32Array(P.length * 6), idx = [];
      for (let i = 0; i < P.length; i++) {
        const a = P[Math.max(0, i - 1)], b = P[Math.min(P.length - 1, i + 1)];
        let tx = b.x - a.x, tz = b.z - a.z; const d = Math.hypot(tx, tz) || 1; tx /= d; tz /= d;
        for (const sd of [-1, 1]) {
          const x = P[i].x - tz * h * sd, z = P[i].z + tx * h * sd, o = i * 6 + (sd > 0 ? 3 : 0);
          pos[o] = x; pos[o + 1] = this.sand.heightAt(x, z) + lift; pos[o + 2] = z;
        }
        if (i) { const q = (i - 1) * 2; idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
      }
      const g = this.strips[k].geometry;
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(idx); g.computeBoundingSphere();
      this.strips[k].visible = true;
    });
  }
  fade() { this.want = 0; this.fading = true; }
  update(dt) {
    if (this.gone) return false;
    const was = this.show;
    this.show += Math.max(-dt * 1.5, Math.min(dt * 3, this.want - this.show));
    this.mats.forEach((m, k) => { m.opacity = this.show * (0.15 + 0.055 * k); });
    if (this.fading && this.show <= 0.001) { this.gone = true; this.mesh.visible = false; }
    return this.show !== was;
  }
  dispose() { for (const s of this.strips) s.geometry.dispose(); for (const m of this.mats) m.dispose(); if (this.mesh.parent) this.mesh.parent.remove(this.mesh); }
}
