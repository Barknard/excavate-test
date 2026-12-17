// Orange marking paint sprayed on the sand: the patch a finger is painting right now, and every machine's work area
// (a Region) until the machine has worked it and the paint has faded away. Each area is one small mesh laid over its
// painted cells, hugging the sand (it follows the surface as the sand changes), with soft edges and a speckled spray
// look from a tiny tiled texture. Meshes are only rebuilt when the paint or the sand under it changes.
// A machine that can only work some ground (the feller buncher: trees, the rock breaker: rock) judges each cell as the
// brush goes over it (begin's judge, region.js): where it can't work, the paint goes on grey instead of orange, so the
// child sees at once what the machine will take (input.js keeps only the orange part; the grey fades away).
// Also: a soft dotted orange line that links two machines for a moment when one calls the other to help.
// The work glow (row 40): a tap on a tree or a rock with the feller buncher or the rock breaker picked lights it up for
// about a second (glow): a soft warm glow round it and a soft ring on the ground at its foot, fading in and out.
import * as THREE from 'three';
import { Region, CELL } from './region.js';
import { LEVELS } from './depthgauge.js';

const ORANGE = new THREE.Color(0xff7a1a);
const DEEP = new THREE.Color(0xb83a12);   // the top level's paint (row 41): a deep burnt orange (levels between are blended)
const OPACITY = 0.62, OPACITY_TOP = 0.86, MAT_OPACITY = 0.86;   // how strongly level 1 and the top level show
const GREY = new THREE.Color(0xeae6de);   // painted where the machine can't work: a pale chalky wash that shows on grass, dirt and gravel
const LIFT = 0.04;
const RELAY = 2;                          // frames between re-lays of paint over sand that is moving (row 79)
const LINK_DOTS = 22, LINK_LIFE = 3.2;
const GLOW_LIFE = 1.15;                   // seconds a tapped tree or rock glows (row 40)

function speckleTexture() {
  const S = 64;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  if (g && g.createImageData && g.putImageData) {
    const img = g.createImageData(S, S), d = img.data;
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let k = 0; k < S * S; k++) {
      // mostly solid paint, a fine grain, and a sprinkle of misses and heavier droplets
      let v = 0.78 + rnd() * 0.22;
      const r = rnd();
      if (r < 0.07) v *= 0.35; else if (r > 0.97) v = 1;
      const q = Math.round(v * 255);
      d[k * 4] = d[k * 4 + 1] = d[k * 4 + 2] = q; d[k * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  return t;
}

// the way a brush stroke went, as a unit vector into st.dx, st.dz: from where it began toward the middle of all the
// points it went through (a straight stroke: its own way; a wiggly or curled one: toward where most of it lies).
// Left at 0, 0 when the brush hardly moved (region.js strokeOf then uses the patch's long axis).
function strokeWay(st, pts) {
  if (!st || !pts || pts.length < 2) return;
  let mx = 0, mz = 0;
  for (const q of pts) { mx += q.x - st.x; mz += q.z - st.z; }
  mx /= pts.length; mz /= pts.length;
  const e = pts[pts.length - 1], ex = e.x - st.x, ez = e.z - st.z;
  // a long straight stroke: its end sets the way exactly; otherwise the middle of its points
  const el = Math.hypot(ex, ez), ml = Math.hypot(mx, mz);
  const [vx, vz, l] = el > ml * 1.6 ? [ex, ez, el] : [mx, mz, ml];
  if (l < 0.2) return;
  st.dx = vx / l; st.dz = vz / l; st.ex = e.x; st.ez = e.z;
}

export class PaintLayer {
  constructor(sand) {
    this.sand = sand;
    this.group = new THREE.Group();
    this.group.renderOrder = 2;
    this.mat = new THREE.MeshBasicMaterial({
      color: 0xffffff, vertexColors: true, transparent: true, opacity: MAT_OPACITY, alphaMap: speckleTexture(),
      depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6,
    });
    this.shown = new Map();   // region -> { mesh, ver, fadeV, frame }
    this.stroke = null;       // { region, r, last, len, pts }
    this.lastT = 0;
    // the team link: a row of soft dots between two machines
    const dot = new THREE.CircleGeometry(0.09, 10).rotateX(-Math.PI / 2);
    this.linkMat = new THREE.MeshBasicMaterial({ color: ORANGE, transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 });
    this.linkMesh = new THREE.InstancedMesh(dot, this.linkMat, LINK_DOTS * 2);
    this.linkMesh.count = 0; this.linkMesh.frustumCulled = false;
    this.group.add(this.linkMesh);
    this.links = [];
    this._m = new THREE.Matrix4();
    this.glows = [];          // the work glow (row 40): { x, y, z, h, r, t }, made on first use (glowMeshes)
    this.glowLife = GLOW_LIFE;   // (tests and screenshots on a slow renderer may hold it longer)
  }

  ground(x, z) { const s = this.sand; return (s.inside(x, z) ? s.surfaceAt(x, z) : s.far ? s.heightAt(x, z) : 0) + LIFT; }
  // Row 79 (Eddie: "Even if elevation goes up, it should be shown the brush stroke on top most layer until activity is
  // done for that area"): a paint vertex sits just over the highest sand (or water) within one vertex spacing of it,
  // not on the sand right under it. Then every sand cell inside a quad lies under all four of its corners, so a heap
  // tipped on a fill, a pile rising between two vertices or a berm pushed up under a level stroke never pokes through
  // the paint (it used to bury the middle of a quad until the next re-height). On a dig the paint still goes down with
  // the ground (only a cell's own neighbourhood counts), hanging at most one spacing out over a hole's edge.
  top(x, z, rad) {
    const s = this.sand;
    if (!s.inside(x, z)) return this.ground(x, z);
    const [fi, fj] = s.toCell(x, z), n = s.n, H = s.h, Wt = s.w;
    const R = Math.max(1, Math.ceil(rad / s.dx)), st = R > 2 ? 2 : 1;   // a big region's coarse grid: every other cell
    const ci = Math.round(fi), cj = Math.round(fj);
    const a0 = Math.max(0, ci - R), a1 = Math.min(n - 1, ci + R), b0 = Math.max(0, cj - R), b1 = Math.min(n - 1, cj + R);
    let t = -Infinity;
    for (let j = b0; j <= b1; j += st) for (let i = a0; i <= a1; i += st) { const k = j * n + i, v = H[k] + Wt[k]; if (v > t) t = v; }
    return t > -Infinity ? t + LIFT : this.ground(x, z);
  }
  // has the sand under region r's paint changed lately: a sim block over it changed this frame (dirty: the terrain has
  // not redrawn it yet) or is still settling (awake)?
  stirred(r) {
    const s = this.sand, A = s.awake, D = s.dirty, nb = s.nb, B = s.n / nb;
    if (!A || !D) return true;
    const [fi0, fj0] = s.toCell((r.i0 - 1) * CELL - r.hx, (r.j0 - 1) * CELL - r.hz), [fi1, fj1] = s.toCell((r.i1 + 2) * CELL - r.hx, (r.j1 + 2) * CELL - r.hz);
    const bi0 = Math.max(0, Math.floor(fi0 / B) - 1), bi1 = Math.min(nb - 1, Math.floor(fi1 / B) + 1), bj0 = Math.max(0, Math.floor(fj0 / B) - 1), bj1 = Math.min(nb - 1, Math.floor(fj1 / B) + 1);
    for (let bj = bj0; bj <= bj1; bj++) for (let bi = bi0; bi <= bi1; bi++) if (A[bj * nb + bi] || D[bj * nb + bi]) return true;
    return false;
  }

  // ---------- the stroke a finger is painting ----------
  begin(p, r, judge = null) {
    // a stroke started beyond the preserve's sim window gets its own grid, centred near where it starts
    const s = this.sand, out = s.far && !s.inside(p.x, p.z, 0.05);
    const reg = out ? new Region(s.size, Math.round(p.x / 16) * 16, Math.round(p.z / 16) * 16) : new Region(s.size);
    reg.judge = judge;   // (x, z) -> can the picked machine work there: no paints grey
    // where the stroke began and the ground height there right now: the level a grading machine works to, starting
    // there (region.js stroke; end() adds the way the brush went)
    reg.stroke = { x: p.x, z: p.z, base: s.heightAt(p.x, p.z), dx: 0, dz: 0 };
    this.stroke = { region: reg, r, last: { x: p.x, z: p.z }, len: 0, pts: [{ x: p.x, z: p.z }] };
    this.stroke.region.stamp(p.x, p.z, r, 0.3);
  }
  to(p) {
    const s = this.stroke;
    if (!s) return false;
    const d = Math.hypot(p.x - s.last.x, p.z - s.last.z);
    if (d < CELL * 0.4) return false;
    s.region.line(s.last.x, s.last.z, p.x, p.z, s.r, 0.3);
    s.len += d;
    s.last = { x: p.x, z: p.z };
    s.pts.push(s.last);
    return true;
  }
  // lift the finger: the painted region and how long the stroke was. The region stays on show only if a machine takes it.
  end() {
    const s = this.stroke;
    this.stroke = null;
    if (!s) return null;
    strokeWay(s.region.stroke, s.pts);
    return { region: s.region, len: s.len, pts: s.pts, r: s.r };
  }
  cancel() { if (this.stroke) { this.stroke.region.finishAll(); this.loose.add(this.stroke.region); } this.stroke = null; }
  get painting() { return !!this.stroke; }
  get loose() { return this._loose || (this._loose = new Set()); }
  // a stroke nobody took: it fades away
  drop(region) { if (region) { region.finishAll(); this.loose.add(region); } }
  // a stroke that was merged into an area already on show: hide it at once (the area shows those cells now)
  forget(region) { if (region) { region.finished = true; region.easing = false; } }
  // an unpainted patch round (x, z), shown as nothing: the place a long drive goes to for a tapped tree or rock (input.js
  // workTap hands it to the preserve's areaTrip, which wants a patch to drive to)
  spot(x, z, r) {
    const s = this.sand, out = s.far && !s.inside(x, z, 0.05);
    const reg = out ? new Region(s.size, Math.round(x / 16) * 16, Math.round(z / 16) * 16) : new Region(s.size);
    reg.stamp(x, z, r);
    for (const c of reg.list) { reg.want[c] = 0; reg.cur[c] = 0; }
    reg.easing = false;
    return reg;
  }

  // ---------- the work glow (row 40) ----------
  // light up what a tap gave a machine to work: t { x, y (its foot), z, h (how tall), r (how wide) }
  glow(t) {
    if (!t || !Number.isFinite(t.x) || !Number.isFinite(t.z)) return;
    this.glowMeshes();
    const y = Number.isFinite(t.y) ? t.y : this.ground(t.x, t.z) - 0.04;
    // a newer tap's glow replaces the last; its age is read off the clock (t0), so it lasts about a second however
    // slowly the frames come
    this.glows = [{ x: t.x, y, z: t.z, h: Math.max(0.4, t.h || 1), r: Math.max(0.35, t.r || 0.6), t: 0, t0: performance.now() }];
  }
  glowMeshes() {
    if (this.glowSet) return;
    // one soft round spot texture: warm white in the middle, nothing at the edge
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d');
    if (g && g.createRadialGradient && g.fillRect) {
      const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.45, 'rgba(255,255,255,.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    }
    const tex = new THREE.CanvasTexture(c);
    const warm = 0xfff0b8;
    // the glow round the thing itself (a sprite: always facing the camera), the soft spot and the ring at its foot
    const aura = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: warm, transparent: true, opacity: 0, depthWrite: false }));
    const spot = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: tex, color: warm, transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }));
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 40).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }));
    for (const o of [aura, spot, ring]) { o.visible = false; o.renderOrder = 3; o.frustumCulled = false; this.group.add(o); }
    this.glowSet = { aura, spot, ring };
  }
  updateGlow() {
    const G = this.glowSet, w = this.glows[0];
    if (!G || (!w && !G.aura.visible)) return false;
    if (w) w.t = (performance.now() - w.t0) / 1000;
    if (!w || w.t >= this.glowLife) {
      this.glows.length = 0;
      G.aura.visible = G.spot.visible = G.ring.visible = false;
      return true;
    }
    // fades in quickly, holds, and fades out gently; the ring opens out a little as it goes
    const k = w.t / this.glowLife, a = Math.min(1, w.t / 0.15) * Math.min(1, (1 - k) / 0.55);
    const e = a * a * (3 - 2 * a);
    G.aura.position.set(w.x, w.y + w.h * 0.5, w.z);
    // wider and taller than the thing itself, so the soft light shows all round its edges
    G.aura.scale.set(w.r * 4.6 + 1.2, w.h * 1.8 + 1.2, 1);
    G.aura.material.opacity = 0.6 * e;
    G.spot.position.set(w.x, w.y + 0.06, w.z);
    G.spot.scale.setScalar(w.r * 3.2 + 0.6);
    G.spot.material.opacity = 0.5 * e;
    const rr = w.r * 1.25 + 0.35 + 0.25 * k;
    G.ring.position.set(w.x, w.y + 0.07, w.z);
    G.ring.scale.setScalar(rr);
    G.ring.material.opacity = 0.75 * e;
    G.aura.visible = G.spot.visible = G.ring.visible = true;
    return true;
  }

  // ---------- teamwork ----------
  link(a, b) {
    if (!a || !b || !a.root || !b.root) return;
    this.links = this.links.filter((l) => !(l.a === a && l.b === b) && !(l.a === b && l.b === a));
    this.links.push({ a, b, t: 0 });
    if (this.links.length > 2) this.links.shift();
  }

  update(fleet) {
    const now = performance.now();
    this.tickN = (this.tickN || 0) + 1;
    const dt = this.lastT ? Math.min(0.1, (now - this.lastT) / 1000) : 1 / 60;
    this.lastT = now;
    let changed = false;
    // which regions to show: the stroke, every machine's area, and leftovers still fading
    const want = this._want || (this._want = new Set());
    want.clear();
    if (this.stroke) want.add(this.stroke.region);
    if (fleet) for (const m of fleet) { if (m.area) want.add(m.area); if (m.pendingArea) want.add(m.pendingArea); }   // pendingArea: on its way there (preserve.js)
    // a truck's painted unload patch (jobring.js markDump): on show until a load is tipped there, then it fades
    if (fleet) for (const m of fleet) {
      const mk = m.dumpMark;
      if (!mk) continue;
      if (mk.live(m, dt)) want.add(mk.reg); else { m.dumpMark = null; this.drop(mk.reg); }
    }
    for (const r of this.loose) { if (r.gone) this.loose.delete(r); else want.add(r); }
    for (const r of this.shown.keys()) if (!want.has(r) && !r.gone) { r.finishAll(); this.loose.add(r); want.add(r); }
    const sandMoved = this.sand.busy();
    for (const r of want) {
      if (r.tick(dt)) changed = true;
      let e = this.shown.get(r);
      if (!e) { e = { mesh: null, ver: -1, fadeV: -1, frame: -99 }; this.shown.set(r, e); }
      if (e.ver !== r.version) { this.build(r, e); changed = true; }
      else if (e.fadeV !== r.fadeV) { this.recolor(r, e); changed = true; }
      // row 79: the sand under the paint moved (a dig, a dump, a slump): the paint follows it within a few frames, so a
      // rising fill never covers it; a full re-lay now and then catches the last settling after its block went quiet
      else if (e.mesh && e.mesh.visible && ((this.tickN - e.frame >= RELAY && this.stirred(r)) || (sandMoved && this.tickN - e.frame > 30))) { this.reheight(r, e); changed = true; }
    }
    for (const [r, e] of this.shown) {
      if (want.has(r) && !r.gone) continue;
      if (e.mesh) { this.group.remove(e.mesh); e.mesh.geometry.dispose(); }
      this.shown.delete(r); this.loose.delete(r); changed = true;
    }
    if (this.updateLinks(dt)) changed = true;
    if (this.updateGlow()) changed = true;
    return changed;
  }

  // ---------- the paint meshes ----------
  build(r, e) {
    e.ver = r.version; e.fadeV = r.fadeV; e.frame = this.tickN || 0;
    if (!r.count) { if (e.mesh) e.mesh.visible = false; return; }
    const span = Math.max(r.i1 - r.i0 + 1, r.j1 - r.j0 + 1) * CELL;
    const h = span > 18 ? CELL : CELL / 2;            // finer for small patches, coarser for big ones
    const x0 = (r.i0 - 1) * CELL - r.hx, z0 = (r.j0 - 1) * CELL - r.hz;
    const nx = Math.ceil(((r.i1 - r.i0 + 3) * CELL) / h) + 1, nz = Math.ceil(((r.j1 - r.j0 + 3) * CELL) / h) + 1;
    const pos = new Float32Array(nx * nz * 3), col = new Float32Array(nx * nz * 4), uv = new Float32Array(nx * nz * 2);
    const grey = r.bad && r.nBad;
    // levels (row 41): 0 at level 1 .. 1 at the top level, blended between cells like the strength; how strongly each
    // vertex shows (e.show) goes up with it. A region with no levels (region.js without row 41) stays at level 1.
    const lv = r.lvl && typeof r.level === 'function';
    const show = e.show && e.show.length === nx * nz ? e.show : (e.show = new Float32Array(nx * nz));
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i, x = x0 + i * h, z = z0 + j * h;
      pos[k * 3] = x; pos[k * 3 + 1] = this.top(x, z, h); pos[k * 3 + 2] = z;
      uv[k * 2] = x / 2.3; uv[k * 2 + 1] = z / 2.3;
      const g = grey ? this.badAt(r, x, z) : 0, L = lv ? this.levelAt(r, x, z) : 0;
      const cr = ORANGE.r + (DEEP.r - ORANGE.r) * L, cg = ORANGE.g + (DEEP.g - ORANGE.g) * L, cb = ORANGE.b + (DEEP.b - ORANGE.b) * L;
      col[k * 4] = cr + (GREY.r - cr) * g; col[k * 4 + 1] = cg + (GREY.g - cg) * g; col[k * 4 + 2] = cb + (GREY.b - cb) * g;
      show[k] = (OPACITY + (OPACITY_TOP - OPACITY) * L) / MAT_OPACITY;
    }
    e.nx = nx; e.nz = nz; e.x0 = x0; e.z0 = z0; e.h = h;
    let g = e.mesh ? e.mesh.geometry : null;
    if (g) g.dispose();
    g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 4));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    if (!e.mesh) { e.mesh = new THREE.Mesh(g, this.mat); e.mesh.frustumCulled = false; e.mesh.renderOrder = 2; this.group.add(e.mesh); }
    else e.mesh.geometry = g;
    e.mesh.visible = true;
    this.recolor(r, e, true);
  }

  // the strength of the paint at a world point: the painted cells blended smoothly (soft, sprayed edges)
  alphaAt(r, x, z) {
    const fx = (x + r.hx) / CELL - 0.5, fz = (z + r.hz) / CELL - 0.5;
    const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j, n = r.n;
    const get = (a, b) => (a < 0 || b < 0 || a >= n || b >= n ? 0 : r.cur[b * n + a]);
    const v = (get(i, j) * (1 - tx) + get(i + 1, j) * tx) * (1 - tz) + (get(i, j + 1) * (1 - tx) + get(i + 1, j + 1) * tx) * tz;
    return v <= 0 ? 0 : v >= 1 ? 1 : v * v * (3 - 2 * v);
  }

  // the level of the paint round a world point (row 41), 0 at level 1 .. 1 at the top level, blended over the painted
  // cells round it
  levelAt(r, x, z) {
    const fx = (x + r.hx) / CELL - 0.5, fz = (z + r.hz) / CELL - 0.5;
    const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j, n = r.n, O = r.on;
    let sw = 0, sl = 0;
    for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) {
      const ci = i + a, cj = j + b;
      if (ci < 0 || cj < 0 || ci >= n || cj >= n) continue;
      const c = cj * n + ci;
      if (!O[c]) continue;
      const w = (a ? tx : 1 - tx) * (b ? tz : 1 - tz) + 1e-4;
      sw += w; sl += w * (r.level(c) - 1);
    }
    return sw > 0 ? Math.min(1, sl / sw / (LEVELS - 1)) : 0;
  }

  // how much of the paint round a world point lies where the machine can't work (0 all orange .. 1 all grey)
  badAt(r, x, z) {
    const fx = (x + r.hx) / CELL - 0.5, fz = (z + r.hz) / CELL - 0.5;
    const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j, n = r.n, B = r.bad, O = r.on;
    let sw = 0, sb = 0;
    for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) {
      const ci = i + a, cj = j + b;
      if (ci < 0 || cj < 0 || ci >= n || cj >= n) continue;
      const c = cj * n + ci;
      if (!O[c]) continue;
      const w = (a ? tx : 1 - tx) * (b ? tz : 1 - tz) + 1e-4;
      sw += w; if (B[c]) sb += w;
    }
    return sw > 0 ? sb / sw : 0;
  }

  recolor(r, e, reindex = false) {
    e.fadeV = r.fadeV;
    const g = e.mesh && e.mesh.geometry;
    if (!g) return;
    const col = g.attributes.color.array, pos = g.attributes.position.array, nx = e.nx, nz = e.nz, show = e.show;
    let any = false;
    for (let k = 0; k < nx * nz; k++) {
      const a = this.alphaAt(r, pos[k * 3], pos[k * 3 + 2]) * (show ? show[k] : OPACITY / MAT_OPACITY);
      if (a > 0.01) any = true;
      if (!reindex && Math.abs(col[k * 4 + 3] - a) < 0.004) continue;
      col[k * 4 + 3] = a;
    }
    g.attributes.color.needsUpdate = true;
    e.mesh.visible = any;
    // only the quads with some paint are drawn
    if (reindex || !e.indexed || !r.easing) {
      const idx = [];
      for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
        const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
        if (col[a * 4 + 3] + col[b * 4 + 3] + col[c * 4 + 3] + col[d * 4 + 3] < 0.01) continue;
        idx.push(a, c, b, b, c, d);
      }
      g.setIndex(idx);
      e.indexed = true;
    }
  }

  reheight(r, e) {
    e.frame = this.tickN || 0;
    const g = e.mesh && e.mesh.geometry;
    if (!g) return;
    const pos = g.attributes.position.array;
    for (let k = 0; k < e.nx * e.nz; k++) pos[k * 3 + 1] = this.top(pos[k * 3], pos[k * 3 + 2], e.h);
    g.attributes.position.needsUpdate = true;
  }

  updateLinks(dt) {
    if (!this.links.length) { if (this.linkMesh.count) { this.linkMesh.count = 0; return true; } return false; }
    let c = 0, op = 0;
    for (const l of this.links) {
      l.t += dt;
      const a = Math.min(1, l.t / 0.4) * Math.min(1, (LINK_LIFE - l.t) / 1.2);
      op = Math.max(op, a);
      const p = l.a.root.position, q = l.b.root.position;
      const dx = q.x - p.x, dz = q.z - p.z, d = Math.hypot(dx, dz) || 1;
      // from just outside one machine to just outside the other, the dots drifting gently toward the helper
      const s0 = Math.min(d * 0.4, (l.a.radius || 1.5) * 0.8), s1 = Math.max(d * 0.6, d - (l.b.radius || 1.5) * 0.8);
      const gap = Math.max(0.45, (s1 - s0) / LINK_DOTS), shift = (l.t * 0.35) % gap;
      for (let s = s0 + shift; s < s1 && c < this.linkMesh.instanceMatrix.count; s += gap) {
        const x = p.x + dx / d * s, z = p.z + dz / d * s;
        this._m.makeTranslation(x, this.ground(x, z) + 0.02, z);
        this.linkMesh.setMatrixAt(c++, this._m);
      }
    }
    this.links = this.links.filter((l) => l.t < LINK_LIFE);
    this.linkMesh.count = c;
    this.linkMesh.instanceMatrix.needsUpdate = true;
    this.linkMat.opacity = 0.75 * op;
    return true;
  }
}
