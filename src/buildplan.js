// Quick build with the real machines: the plan. A tapped scene card (lake, road, hill, nature, castle, quarry) is laid
// out on the sand in front of the camera as a soft see-through "ghost" (dig here, pile here, road here, flatten here,
// water here, rocks here), and buildjob.js then sends the fleet to build it for real.
//
//   makePlan(sand, id, area, rnd) -> plan     the target: for every sand cell the scene touches, the height it should
//                                             end up at, its zone (lake, rim, road, ...), the kind of ground and water
//   plan.cells(zones, sel)                    the work-area cells (region.js grid, CELL units) of some zones:
//                                             sel 'cut' (too high now), 'fill' (too low now), 'all', 'water'
//   plan.curAt(c), plan.surfAt(c)             the sand (or sand and water) height of a work-area cell now
//   new Ghost(plan, parts, { fadeIn })       the see-through overlay; .mesh (add it to the scene), .update(dt, sand)
//                                             -> true while it changes, .refresh() after part or cell states change,
//                                             .shift(ox, oz, sand) (slid while the player drags it), .fadeOut(), .dispose()
//   area.rot (0 to 3)                         quarter turns of the scene (the player's turn button while placing)
//
// The shapes are the old quick-build scenes (build.js), made a little smaller and gentler so a fleet of toy machines
// can really dig, haul and shape them in a few minutes. Each scene cell says how its height is meant:
//   mode 1  level: base + S, the base being the mean height of all mode 1 cells now (a lake's water must be level);
//           f blends from the sand as it is (0) to the shape (1) at the edges
//   mode 2  on top of the ground as it is (smoothed): a hill sits on the dunes, a road follows them
//   mode 0  the height stays as it is (only the kind of ground may change: a meadow's soil)
import * as THREE from 'three';
import { Region, CELL } from './region.js';

import { SAND, SOIL, GRAVEL, CLAY, Z, TAU, clamp, sstep, mix, bump, plain } from './scenes/kit.js';
import { ALL } from './scenes/index.js';
export { SAND, SOIL, GRAVEL, CLAY, Z };
const AX = Math.SQRT1_2, AZ = -Math.SQRT1_2;   // screen right, on the ground (as in main.js)
const BX = Math.SQRT1_2, BZ = Math.SQRT1_2;    // screen down, on the ground
const MARGIN = 2.2;
export const TOL = 0.1;   // a work-area cell this much too high (or too low) needs digging (or filling)

// ------------------------------------------------------------------ the scenes (work versions)
// make(ra, rb, rnd) -> { cell(a, b, o), props: [[kind, a, b]], trees, spring, rings }
// the scenes are plan data, one file each (scenes/*.js): their shapes here, their steps in RECIPES below
const SCENES = Object.fromEntries(ALL.map((s) => [s.id, s.shape]));

// ------------------------------------------------------------------ what each scene asks of the fleet
// One part per job, started once the parts it waits for (after) are done or skipped. Kinds:
//   dig    diggers work the too-high cells of the zones (workArea), round after round; spoil: where a dump truck that
//          helps carries the sand (the too-low cells of those zones, as dump spots)
//   spoil  "pile here" on the ghost: filled by the dig part it belongs to (of)
//   fill   a loader or skid steer scoops sand from outside the scene and tips it on the too-low cells
//   bring  a dump truck brings loads to the too-low cells (it calls a free digger to fill it)
//   push   a bulldozer: 'ring' passes round a lake's rim, 'inward' pushes up a hill, or 'area' passes
//   grade  a grader: 'area' passes or the 'spiral' path up a hill;  roll: the roller's passes
//          (paint: these lay the scene's kind of ground where they pass: 'top' its own, 'under' what lies under it)
//   water  the water truck sprays it full;  pour: the cement mixer pours wet sand;  props: the flatbed brings rocks and
//          the crane sets them down;  spring: water wells up;  trees: trees and bushes grow
// kinds: zones whose kind of ground (and wetness) is laid when the part is done. budget: seconds before it gives up.
export const RECIPES = Object.fromEntries(ALL.map((s) => [s.id, s.steps]));

// the ghost's colours for each kind of part (soft, see-through)
export const COLORS = {
  dig: 0xff8a3d, spoil: 0xffd23f, fill: 0xffd23f, bring: 0xffd23f, push: 0xe9b36a, grade: 0xb7bdc4, roll: 0x6f7a85,
  water: 0x3fa7f0, pour: 0xf2a3c0, props: 0xffffff, trees: 0x3f9a3a, spring: 0x3fa7f0, wet: 0x7cc3ee,
};
const MEADOW = 0x8fd46a;

// ------------------------------------------------------------------ the plan
export function makePlan(sand, id, area, rnd) {
  const make = SCENES[id];
  if (!make || !area) return null;
  const n = sand.n, dx = sand.dx, half = sand.size / 2;
  // a little smaller than the screen and never huge, so a fleet of toys can build it in a few minutes
  const ra = clamp(area.ra * 0.86, 4.5, 10), rb = clamp(area.rb * 0.8, 4.5, 9.5);
  const ext = 1 + MARGIN / Math.min(ra, rb);
  // area.rot: quarter turns (clockwise on screen) of the scene's own axes from screen right (a) and screen down (b)
  const rot = ((area.rot | 0) % 4 + 4) % 4, cs = [1, 0, -1, 0][rot], sn = [0, 1, 0, -1][rot];
  const ax = cs * AX + sn * BX, az = cs * AZ + sn * BZ, bx = -sn * AX + cs * BX, bz = -sn * AZ + cs * BZ;
  const ex = Math.hypot(ra * ax, rb * bx) * ext, ez = Math.hypot(ra * az, rb * bz) * ext;
  const ox0 = sand.ox || 0, oz0 = sand.oz || 0;   // the preserve's sim window sits at (ox, oz); the sandbox's at 0, 0
  const cx = ox0 + (clamp(area.x - ox0, -half + ex + 0.6, half - ex - 0.6) || 0), cz = oz0 + (clamp(area.z - oz0, -half + ez + 0.6, half - ez - 0.6) || 0);
  const sc = make(ra, rb, rnd);
  const [ci0, cj0] = sand.toCell(cx - ex, cz - ez), [ci1, cj1] = sand.toCell(cx + ex, cz + ez);
  const i0 = Math.max(0, Math.floor(ci0)), i1 = Math.min(n - 1, Math.ceil(ci1)), j0 = Math.max(0, Math.floor(cj0)), j1 = Math.min(n - 1, Math.ceil(cj1));
  // the work-area grid (region.js): CELL units, each one 4 x 4 sand cells
  const RG = new Region(sand.size), RN = RG.n, per = Math.round(CELL / dx);
  const ri0 = Math.floor(i0 / per), ri1 = Math.floor(i1 / per), rj0 = Math.floor(j0 / per), rj1 = Math.floor(j1 / per);
  const RW = ri1 - ri0 + 1, RH = rj1 - rj0 + 1;
  // the sand now, averaged over each work-area cell, and smoothed (the ground a road or hill follows)
  const avg = new Float32Array(RW * RH);
  for (let rj = 0; rj < RH; rj++) for (let ri = 0; ri < RW; ri++) {
    let s = 0;
    for (let j = (rj0 + rj) * per; j < (rj0 + rj + 1) * per; j++) for (let i = (ri0 + ri) * per; i < (ri0 + ri + 1) * per; i++) s += sand.h[j * n + i];
    avg[rj * RW + ri] = s / (per * per);
  }
  let ref = avg;
  for (let pass = 0; pass < 2; pass++) {
    const out = new Float32Array(RW * RH), R = 3;
    for (let rj = 0; rj < RH; rj++) for (let ri = 0; ri < RW; ri++) {
      let s = 0, c = 0;
      for (let b = Math.max(0, rj - R); b <= Math.min(RH - 1, rj + R); b++) for (let a = Math.max(0, ri - R); a <= Math.min(RW - 1, ri + R); a++) { s += ref[b * RW + a]; c++; }
      out[rj * RW + ri] = s / c;
    }
    ref = out;
  }
  const refAt = (i, j) => ref[(Math.floor(j / per) - rj0) * RW + (Math.floor(i / per) - ri0)];
  // every sand cell the scene shapes
  const cap = (i1 - i0 + 1) * (j1 - j0 + 1), o = {};
  const P = {
    id, sc, cx, cz, ra, rb, ext, ex, ez, rot, sand, RN, per,
    idx: new Int32Array(cap), rc: new Int32Array(cap), h0: new Float32Array(cap), hT: new Float32Array(cap), S: new Float32Array(cap),
    f: new Float32Array(cap), mode: new Uint8Array(cap), z: new Uint8Array(cap), g: new Int8Array(cap), u: new Uint8Array(cap), t: new Float32Array(cap),
    m: new Float32Array(cap), W: new Float32Array(cap), N: 0, base: 0,
  };
  let bs = 0, bn = 0;
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const x = (i + 0.5) * dx - half + ox0, z = (j + 0.5) * dx - half + oz0;
    const ox = x - cx, oz = z - cz, a = ox * ax + oz * az, b = ox * bx + oz * bz;
    if (Math.hypot(a / ra, b / rb) >= ext) continue;
    sc.cell(a, b, o);
    if (!o.mode && !o.z && o.g < 0) continue;
    const k = j * n + i, c = P.N++;
    P.idx[c] = k; P.rc[c] = Math.floor(j / per) * RN + Math.floor(i / per);
    P.h0[c] = sand.h[k]; P.S[c] = o.S; P.f[c] = o.f; P.mode[c] = o.mode; P.z[c] = o.z;
    P.g[c] = o.g; P.u[c] = o.u >= 0 ? o.u : Math.max(0, o.g); P.t[c] = o.t; P.m[c] = o.m; P.W[c] = o.W;
    if (o.mode === 1) { bs += sand.h[k] * o.f; bn += o.f; }
    if (o.mode === 2) P.hT[c] = refAt(i, j);   // the smoothed ground under it, for now
  }
  P.base = bn > 0 ? bs / bn : 0;
  for (let c = 0; c < P.N; c++) {
    const md = P.mode[c];
    if (md === 1) { P.hT[c] = Math.max(0.05, mix(P.h0[c], P.base + P.S[c], P.f[c])); if (P.W[c] > -1e9) P.W[c] += P.base; }
    else if (md === 2) { const r = P.hT[c]; P.hT[c] = Math.max(0.05, r + P.S[c]); if (P.W[c] > -1e9) P.W[c] += r; }
    else P.hT[c] = P.h0[c];
    if (P.W[c] > -1e9 && P.W[c] < P.hT[c] + 0.02) P.W[c] = -Infinity;
  }
  // the work-area cells: their mean target, zone (the most common), and water level
  const RC = new Map();   // region cell -> { c, n, h0, hT, zc: counts, wn, w }
  for (let c = 0; c < P.N; c++) {
    const r = P.rc[c];
    let e = RC.get(r);
    if (!e) { e = { c: r, n: 0, h0: 0, hT: 0, zc: new Map(), wn: 0, w: 0, f: 0 }; RC.set(r, e); }
    e.n++; e.h0 += P.h0[c]; e.hT += P.hT[c]; e.f += P.f[c];
    if (P.z[c]) e.zc.set(P.z[c], (e.zc.get(P.z[c]) || 0) + 1);
    if (P.W[c] > -1e9) { e.wn++; e.w += P.W[c]; }
  }
  const T = P.T = new Float32Array(RN * RN).fill(NaN);     // target mean height of each work-area cell
  const ZN = P.ZN = new Uint8Array(RN * RN);                 // its zone
  const WT = P.WT = new Float32Array(RN * RN).fill(NaN);    // its water level (NaN: no water)
  P.list = [];
  for (const e of RC.values()) {
    if (e.n < per * per * 0.5) continue;   // mostly outside the scene
    let zb = 0, zn = 0;
    for (const [zz, cnt] of e.zc) if (cnt > zn) { zn = cnt; zb = zz; }
    if (!zb) continue;
    T[e.c] = e.hT / e.n; ZN[e.c] = zb;
    if (e.wn > e.n * 0.5) WT[e.c] = e.w / e.wn;
    P.list.push(e.c);
  }
  P.toWorld = (a, b) => [cx + a * ax + b * bx, cz + a * az + b * bz];
  P.cells = (zones, sel = 'all') => {
    const zs = zones.map((k) => Z[k]), out = [];
    for (const c of P.list) {
      if (!zs.includes(ZN[c])) continue;
      const d = T[c] - P.curAt(c);
      if (sel === 'cut' && !(d < -TOL)) continue;
      if (sel === 'fill' && !(d > TOL)) continue;
      if (sel === 'water' && !(WT[c] === WT[c])) continue;
      out.push(c);
    }
    return out;
  };
  // the sand (or sand and water) height of a work-area cell now: the mean of its sand cells
  P.curAt = (c, water = false) => {
    const i0c = (c % RN) * per, j0c = ((c / RN) | 0) * per, h = sand.h, w = sand.w;
    let s = 0;
    for (let j = j0c; j < j0c + per; j++) for (let i = i0c; i < i0c + per; i++) { const k = j * n + i; s += h[k]; if (water) s += w[k]; }
    return s / (per * per);
  };
  P.surfAt = (c) => P.curAt(c, true);
  // how far the scene is from its plan: mean |now - target| over its cells (for tests)
  P.error = () => { let s = 0; for (const c of P.list) s += Math.abs(P.curAt(c) - T[c]); return P.list.length ? s / P.list.length : 0; };
  return P;
}

// ------------------------------------------------------------------ the ghost
// A soft see-through overlay draped on the sand: one vertex per work-area cell, tinted by the first part still to do
// there (dig, then water, say), brighter round the edges of each part, and faint diagonal stripes like a plan. Its
// colours ease when a part (or a cell of it) is done; its heights follow the sand a few rows each frame.
let STRIPES = null;
function stripes() {
  if (STRIPES) return STRIPES;
  const S = 32, d = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const v = ((x + y) % 16) < 8 ? 255 : 170, k = (y * S + x) * 4;
    d[k] = d[k + 1] = d[k + 2] = v; d[k + 3] = 255;
  }
  STRIPES = new THREE.DataTexture(d, S, S);
  STRIPES.wrapS = STRIPES.wrapT = THREE.RepeatWrapping;
  STRIPES.magFilter = THREE.LinearFilter; STRIPES.needsUpdate = true;
  return STRIPES;
}

// how high a ghost vertex sits: just over the highest sand (or water) around it, not only the sand right under it.
// The ghost's vertices are a work-area cell apart (CELL, 4 sand cells), so a ridge or the top of a hump between two
// of them used to poke up through the see-through overlay (it looked hidden under the hill, or flickered where the
// two met). The sand is a bilinear grid, so its highest point near a vertex is at one of the sand cells around it:
// the 4 x 4 nearest ones cover the vertex's own share of the overlay, half a work-area cell each way.
const LIFT = 0.08, NEAR = [-1.5, -0.5, 0.5, 1.5];   // in sand cells from the vertex
function topAt(sand, x, z) {
  const d = sand.dx || 0.125;
  let h = -Infinity;
  for (const a of NEAR) for (const b of NEAR) { const s = sand.surfaceAt(x + a * d, z + b * d); if (s > h) h = s; }
  return h + LIFT;
}

export class Ghost {
  // parts: the job's parts in order, each { kind, def, pos (Int32Array over the grid: index + 1 of a cell in the part),
  //   done (Uint8Array per cell of the part), state ('wait' | 'run' | 'done' | 'skip') }
  constructor(plan, parts, { fadeIn = true } = {}) {
    this.plan = plan; this.parts = parts;
    const RN = plan.RN;
    let i0 = RN, i1 = -1, j0 = RN, j1 = -1;
    const mark = new Uint8Array(RN * RN);
    const add = (c) => { mark[c] = 1; const i = c % RN, j = (c / RN) | 0; if (i < i0) i0 = i; if (i > i1) i1 = i; if (j < j0) j0 = j; if (j > j1) j1 = j; };
    for (const p of parts) if (p.cells) for (const c of p.cells) add(c);
    this.empty = i1 < 0;
    if (this.empty) { this.mesh = new THREE.Group(); return; }
    i0 = Math.max(0, i0 - 1); j0 = Math.max(0, j0 - 1); i1 = Math.min(RN - 1, i1 + 1); j1 = Math.min(RN - 1, j1 + 1);
    const W = i1 - i0 + 1, H = j1 - j0 + 1, NV = W * H;
    Object.assign(this, { i0, j0, W, H, NV });
    const gx = plan.sand.size / 2 - (plan.sand.ox || 0), gz = plan.sand.size / 2 - (plan.sand.oz || 0);   // world x + gx = distance from the grid's low edge
    this.bbox = { x0: i0 * CELL - gx, x1: (i1 + 1) * CELL - gx, z0: j0 * CELL - gz, z1: (j1 + 1) * CELL - gz };
    const pos = new Float32Array(NV * 3), uv = new Float32Array(NV * 2);
    this.col = new Float32Array(NV * 4);       // shown colour and alpha
    this.want = new Float32Array(NV * 4);      // the colour and alpha it eases toward
    this.cell = new Int32Array(NV);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const v = j * W + i, x = (i0 + i + 0.5) * CELL - gx, z = (j0 + j + 0.5) * CELL - gz;
      pos[v * 3] = x; pos[v * 3 + 2] = z; pos[v * 3 + 1] = topAt(plan.sand, x, z);
      uv[v * 2] = (x + z) * 0.25; uv[v * 2 + 1] = (z - x) * 0.25;
      this.cell[v] = (j0 + j) * RN + (i0 + i);
    }
    const idx = [];
    for (let j = 0; j < H - 1; j++) for (let i = 0; i < W - 1; i++) {
      const a = j * W + i, b = a + 1, c = a + W, d = c + 1;
      if (mark[this.cell[a]] || mark[this.cell[b]] || mark[this.cell[c]] || mark[this.cell[d]]) idx.push(a, c, b, b, c, d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(idx);
    this.mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, alphaMap: stripes(),
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8, fog: false });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.renderOrder = 3; this.mesh.frustumCulled = false; this.mesh.name = 'build-ghost';
    this.row = 0; this.easing = true; this.fade = 1; this.fading = false;
    this.tmp = new THREE.Color();
    this.refresh();
    this.col.set(this.want);
    if (fadeIn) for (let v = 0; v < NV; v++) this.col[v * 4 + 3] = 0;   // it fades in (not when it is only laid again)
  }
  // slide the whole overlay by (ox, oz) on the ground (the plan being dragged), its heights at once on the sand there
  shift(ox, oz, sand) {
    if (this.empty) return;
    this.mesh.position.set(ox, 0, oz);
    const pos = this.mesh.geometry.attributes.position, a = pos.array;
    for (let v = 0; v < this.NV; v++) a[v * 3 + 1] = topAt(sand, a[v * 3] + ox, a[v * 3 + 2] + oz);
    pos.needsUpdate = true;
  }

  // the part shown at a work-area cell: the first one that still has work to do there
  shownAt(c) {
    for (let k = 0; k < this.parts.length; k++) {
      const p = this.parts[k];
      if (!p.pos) continue;
      const q = p.pos[c];
      if (!q) continue;
      if (p.state === 'done' || p.state === 'skip') continue;
      if (p.done[q - 1]) continue;
      return k;
    }
    return -1;
  }
  // work out what every vertex should look like now (after the parts or their cells changed)
  refresh() {
    if (this.empty) return;
    const { W, H, want, cell } = this, show = this.show || (this.show = new Int16Array(this.NV));
    for (let v = 0; v < this.NV; v++) show[v] = this.shownAt(cell[v]);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const v = j * W + i, k = show[v];
      if (k < 0) { want[v * 4 + 3] = 0; continue; }
      const p = this.parts[k];
      // an edge: a neighbour shows another part (or nothing)
      const edge = (i > 0 && show[v - 1] !== k) || (i < W - 1 && show[v + 1] !== k) || (j > 0 && show[v - W] !== k) || (j < H - 1 && show[v + W] !== k);
      const hex = p.def.zones && p.def.zones[0] === 'meadow' ? MEADOW : (COLORS[p.kind] ?? 0xffffff);
      this.tmp.setHex(hex);
      want[v * 4] = this.tmp.r; want[v * 4 + 1] = this.tmp.g; want[v * 4 + 2] = this.tmp.b;
      want[v * 4 + 3] = (p.kind === 'props' || p.kind === 'trees' ? 0.6 : 0.42) + (edge ? 0.32 : 0) + (p.state === 'run' ? 0.06 : 0);
    }
    this.easing = true;
  }
  fadeOut() { this.fading = true; this.easing = true; }

  // ease the colours, follow the sand a few rows at a time; true while anything changes
  update(dt, sand) {
    if (this.empty) return false;
    let busy = false;
    if (this.fading) { this.fade = Math.max(0, this.fade - dt / 1.2); busy = true; }
    if (this.easing) {
      const col = this.col, want = this.want, k = Math.min(1, dt * 2.2), fa = this.fade;
      let still = false;
      for (let q = 0; q < this.NV * 4; q++) {
        const w = (q & 3) === 3 ? want[q] * fa : want[q];
        const d = w - col[q];
        if (d > 0.003 || d < -0.003) { col[q] += d * k; still = true; } else col[q] = w;
      }
      this.easing = still || this.fading;
      this.mesh.geometry.attributes.color.needsUpdate = true;
      busy = true;
    }
    // heights: a slice of rows each frame while the sand moves (machines at work), so it never floats or sinks
    if (sand.busy() || this.row < this.H) {
      const pos = this.mesh.geometry.attributes.position, a = pos.array, W = this.W, rows = Math.max(1, Math.ceil(this.H / 12));
      const ox = this.mesh.position.x, oz = this.mesh.position.z;
      for (let r = 0; r < rows; r++) {
        const j = this.row % this.H;
        for (let i = 0; i < W; i++) { const v = j * W + i; a[v * 3 + 1] = topAt(sand, a[v * 3] + ox, a[v * 3 + 2] + oz); }
        this.row++;
      }
      if (this.row > this.H * 1000) this.row = this.H;
      pos.needsUpdate = true;
      busy = true;
    }
    return busy;
  }
  get gone() { return this.empty || (this.fading && this.fade <= 0); }
  dispose() { if (this.mesh.geometry) this.mesh.geometry.dispose(); if (this.mat) this.mat.dispose(); }
}
