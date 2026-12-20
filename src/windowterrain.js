// The Nature Preserve's detailed ground: the sim window (simwindow.js) drawn the same way as the sandbox's terrain
// (terrain.js), with the very same toon material, ground colours, grain and elevation lines, but cut into 16 meshes,
// one per 16 x 16 unit chunk of the window, each fixed in world space. When the window slides one chunk, the four
// meshes that fell off one side are recycled for the four chunks coming in on the other side and rebuilt over the
// next frames (one a frame), while the far terrain (farterrain.js) still shows those chunks. The twelve that stay
// are not touched at all, so a slide costs no big upload.
//
// Each chunk mesh has 129 x 129 vertices: one per sim cell, placed on the cell's low corner, plus the next chunk's
// first row and column, so neighbouring meshes share their edges exactly. Skirts hang 3 units down from all four
// edges and hide any crack against the far terrain beside the window. Marks (track prints) live in one 1024 x 1024
// canvas that repeats every 64 units, so each spot of the 64 unit window has its own pixels; a chunk coming in gets
// its patch of the canvas wiped.
//
// Interface as Terrain: mesh, water (groups), contour, waterUniforms, update(), updateAll(), updateMarks(dt),
// clearMarks(), stamp(), line(), eraseCell(). Plus onShift() for the window and onChunkShown for the far terrain.
import { GROUND as profiles } from './materials.js';
import * as THREE from 'three';
import { Sand, WATER_PACE } from './sim.js';
import { Terrain, earthEdge, bendField, roughFrom, digByte, G_SED } from './terrain.js';
import { central, CHUNK, FINE, MAP_X0, MAP_Z0 } from './chunks.js';

const SLOTS = 4, V = FINE + 1, GV = V * V, SK = 4 * V, NV = GV + SK;
const SKIRT = 3;            // how far the skirts hang down
const REPEAT = 64;          // world units the marks canvas covers before it repeats
const QUIET_FRAMES = 12;    // a barely changed block is rewritten at least this often (see update)

// the toon ground material of terrain.js (its own copy, from a tiny Terrain), for the window and the far terrain
export function groundMaterials(contour) {
  const t = new Terrain(new Sand(16, 64), { kinds: true, noMarks: true });
  if (contour) t.contour = contour;   // the shader reads this object when it compiles (terrain.js onBeforeCompile)
  t.mesh.geometry.dispose(); t.water.geometry.dispose();
  t.mesh.material.userData.damp = t.damp; t.mesh.material.userData.dampOn = t.dampOn;   // the far ground's shower (row 42)
  return { material: t.mesh.material, waterMaterial: t.water.material, waterUniforms: t.waterUniforms, contour: t.contour };
}

// queue a GPU upload of elements [start, start + count) of a buffer attribute on top of any still waiting. three
// clears an attribute's ranges only once it uploads them, which it skips while the mesh is hidden or off screen, so
// ranges are never dropped here, only merged into one when many pile up
export function queueRange(a, start, count) {
  const r = a.updateRanges;
  if (r.length >= 8) {
    let s = start, e = start + count;
    for (const q of r) { s = Math.min(s, q.start); e = Math.max(e, q.start + q.count); }
    r.length = 0; start = s; count = e - s;
  }
  a.addUpdateRange(start, count);
  a.needsUpdate = true;
}

// fixed grain for a world cell, the same in every mesh that shows it (about -0.035..0.035, like terrain.js)
export function grainAt(gi, gj) {
  let h = Math.imul(gi | 0, 0x27d4eb2d) ^ Math.imul(gj | 0, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  return ((h >>> 0) / 4294967296 - 0.5) * 0.07;
}

export class WindowTerrain {
  constructor(sand, win, shown) {
    this.sand = sand; this.win = win;
    this.grade=new Float32Array(sand.h.length);
    this.bend = new Float32Array(sand.n * sand.n);   // the sand's bend, for the elevation lines' dent measure (terrain.js)
    // contour: the grown-ups' setting (main.js writes it); shown: what the shaders use (the preserve fades the lines
    // out when zoomed far out, where they would only darken the ground)
    this.contour = { value: 1 };
    const g = groundMaterials(shown);
    this.material = g.material; this.waterMaterial = g.waterMaterial; this.waterUniforms = g.waterUniforms; this.shown = g.contour;

    // marks
    this.marksPx = 1024;
    this.marksCanvas = document.createElement('canvas');
    this.marksCanvas.width = this.marksCanvas.height = this.marksPx;
    this.mctx = this.marksCanvas.getContext('2d');
    if (this.mctx) { this.mctx.fillStyle = '#ffffff'; this.mctx.fillRect(0, 0, this.marksPx, this.marksPx); }
    this.marks = new THREE.CanvasTexture(this.marksCanvas);
    this.marks.colorSpace = THREE.SRGBColorSpace;
    this.marks.wrapS = this.marks.wrapT = THREE.RepeatWrapping;
    this.marks.anisotropy = 4;
    this.material.map = this.marks;
    this.marksDirty = 0; this.marksFade = 0;

    // one index for every chunk mesh (grid and skirts, both ways round so the skirts show from either side), and one
    // for the water (the grid only)
    const idx = new Uint32Array((V - 1) * (V - 1) * 6 + 4 * (V - 1) * 12);
    let o = 0;
    for (let b = 0; b < V - 1; b++) for (let a = 0; a < V - 1; a++) {
      const p = b * V + a, q = p + 1, r = p + V, s = r + 1;
      idx[o++] = p; idx[o++] = r; idx[o++] = q; idx[o++] = q; idx[o++] = r; idx[o++] = s;
    }
    const gridCount = o;
    for (let side = 0; side < 4; side++) for (let t = 0; t < V - 1; t++) {
      const e0 = edgeVertex(side, t), e1 = edgeVertex(side, t + 1), s0 = GV + side * V + t, s1 = s0 + 1;
      idx[o++] = e0; idx[o++] = s0; idx[o++] = e1; idx[o++] = e1; idx[o++] = s0; idx[o++] = s1;
      idx[o++] = e0; idx[o++] = e1; idx[o++] = s0; idx[o++] = e1; idx[o++] = s1; idx[o++] = s0;
    }
    this.index = new THREE.BufferAttribute(idx, 1);
    this.waterQidx = idx.slice(0, gridCount);

    this.mesh = new THREE.Group(); this.mesh.name = 'window-terrain';
    this.water = new THREE.Group(); this.water.name = 'window-water';
    this.slots = [];
    for (let k = 0; k < SLOTS * SLOTS; k++) this.slots.push(this.makeSlot());
    this.grid = new Array(SLOTS * SLOTS).fill(null);   // window position (sz * 4 + sx) -> slot
    this.pending = [];                                  // slots waiting to be built (one a frame)
    this.onChunkShown = null;                           // (cx, cz, shown): a chunk's detailed mesh is up, or gone
    this.stats = { builds: 0, buildMs: 0, maxBuildMs: 0 };
    this.assignAll();
    this.updateAll();
  }

  makeSlot() {
    const geo = new THREE.BufferGeometry();
    geo.setIndex(this.index);
    const dyn = (a, c, norm) => new THREE.BufferAttribute(a, c, norm).setUsage(THREE.DynamicDrawUsage);
    const wsedArr = new Uint8Array(GV * 4);
    for (let i = 0; i < GV; i++) { wsedArr[i * 4] = 180; wsedArr[i * 4 + 1] = 120; wsedArr[i * 4 + 2] = 80; }
    const sl = {
      cx: -1, cz: -1, built: false, prevH: new Float32Array(GV),
      ref: new Float32Array(GV),   // the ground as laid under each vertex (row 45: how deep it is dug; see place)
      pos: dyn(new Float32Array(NV * 3), 3), nrm: dyn(new Float32Array(NV * 3), 3), col: dyn(new Float32Array(NV * 3), 3),
      gmat: dyn(new Uint8Array(NV * 4), 4, true), gmat2: dyn(new Uint8Array(NV * 4), 4, true), gmat3: dyn(new Uint8Array(NV * 4), 4, true), gmat4: dyn(new Uint8Array(NV * 4), 4, true),
      uv: dyn(new Float32Array(NV * 2), 2),
      wpos: dyn(new Float32Array(GV * 3), 3), wdep: dyn(new Float32Array(GV), 1), wflow: dyn(new Float32Array(GV * 2), 2),
      source: dyn(new Float32Array(GV*4),4), arrived: dyn(new Float32Array(GV),1),
      wsed: dyn(wsedArr, 4, true),
      widx: dyn(new Uint32Array(this.waterQidx.length), 1),
      wB: new Uint8Array(64), wBOn: new Uint8Array(64), wBDirty: false,
      r0: V, r1: -1, w0: V, w1: -1, full: false, rows: new Uint8Array(V), wrows: new Uint8Array(V),   // rows written since the last upload
    };
    geo.setAttribute('position', sl.pos); geo.setAttribute('normal', sl.nrm); geo.setAttribute('color', sl.col);
    geo.setAttribute('gmat', sl.gmat); geo.setAttribute('gmat2', sl.gmat2); geo.setAttribute('gmat3', sl.gmat3); geo.setAttribute('gmat4', sl.gmat4); geo.setAttribute('uv', sl.uv);
    geo.boundingBox = new THREE.Box3(); geo.boundingSphere = new THREE.Sphere();
    sl.mesh = new THREE.Mesh(geo, this.material);
    sl.mesh.receiveShadow = true; sl.mesh.castShadow = true; sl.mesh.visible = false; sl.mesh.matrixAutoUpdate = false;
    const wgeo = new THREE.BufferGeometry();
    wgeo.setAttribute('sourceWater',sl.source);
    wgeo.setAttribute('arrived',sl.arrived);
    wgeo.setIndex(sl.widx);
    wgeo.setDrawRange(0, 0);
    wgeo.setAttribute('position', sl.wpos); wgeo.setAttribute('depth', sl.wdep); wgeo.setAttribute('flow', sl.wflow); wgeo.setAttribute('wsed', sl.wsed);
    wgeo.boundingSphere = geo.boundingSphere;
    sl.water = new THREE.Mesh(wgeo, this.waterMaterial);
    sl.water.renderOrder = 2; sl.water.visible = false; sl.water.matrixAutoUpdate = false;
    this.mesh.add(sl.mesh); this.water.add(sl.water);
    return sl;
  }

  // every window position gets the slot of its chunk (a fresh start: all to be built)
  assignAll() {
    const W = this.win;
    for (let sz = 0; sz < SLOTS; sz++) for (let sx = 0; sx < SLOTS; sx++) {
      const sl = this.slots[sz * SLOTS + sx];
      this.setChunk(sl, W.cx0 + sx, W.cz0 + sz);
      this.grid[sz * SLOTS + sx] = sl;
    }
    this.pending = this.slots.slice();
  }

  // the slot now shows chunk (cx, cz): hidden until its build (which lays the vertices out, see place)
  setChunk(sl, cx, cz) {
    if (sl.built && this.onChunkShown) this.onChunkShown(sl.cx, sl.cz, false);
    sl.cx = cx; sl.cz = cz; sl.built = false; sl.placed = false;
    sl.wBOn.fill(0); sl.wBDirty = false; sl.water.geometry.setDrawRange(0, 0);
    sl.mesh.visible = false; sl.water.visible = false;
  }

  // lay a slot's vertices out over its chunk (positions, marks coordinates, grain)
  place(sl) {
    const cx = sl.cx, cz = sl.cz, x0 = MAP_X0 + cx * CHUNK, z0 = MAP_Z0 + cz * CHUNK, dx = this.sand.dx;
    const pos = sl.pos.array, uv = sl.uv.array, col = sl.col.array, wpos = sl.wpos.array;
    for (let b = 0; b < V; b++) for (let a = 0; a < V; a++) {
      const v = b * V + a, x = x0 + a * dx, z = z0 + b * dx;
      pos[v * 3] = x; pos[v * 3 + 2] = z; wpos[v * 3] = x; wpos[v * 3 + 2] = z;
      uv[v * 2] = x / REPEAT; uv[v * 2 + 1] = 1 - z / REPEAT;
      col[v * 3 + 2] = grainAt(cx * FINE + a, cz * FINE + b);
    }
    // the ground as laid, for how deep each spot is dug (row 45): the store's own curve through its first heights
    if (this.win.store.refInto) this.win.store.refInto(cx * FINE, cz * FINE, V, sl.ref);
    const top = (this.win.store.top || 12) + 2;
    sl.mesh.geometry.boundingBox.set(new THREE.Vector3(x0, -SKIRT - 1, z0), new THREE.Vector3(x0 + CHUNK, top, z0 + CHUNK));
    sl.mesh.geometry.boundingBox.getBoundingSphere(sl.mesh.geometry.boundingSphere);
    sl.prevH.fill(-1);
    sl.full = true; sl.placed = true;
  }

  // after the window slid (simwindow.js onShift): recycle the slots of the chunks that left
  onShift(ax, d) {
    if(ax==='jump'){
      this.clearMarks();this.assignAll();
      this.pending.sort((a,b)=>Math.hypot(a.cx-this.win.cx0-1.5,a.cz-this.win.cz0-1.5)-Math.hypot(b.cx-this.win.cx0-1.5,b.cz-this.win.cz0-1.5));
      return;
    }
    const W = this.win, free = [], keep = new Map();
    for (const sl of this.slots) {
      const sx = sl.cx - W.cx0, sz = sl.cz - W.cz0;
      if (sx >= 0 && sz >= 0 && sx < SLOTS && sz < SLOTS) keep.set(sz * SLOTS + sx, sl); else free.push(sl);
    }
    for (let k = 0; k < SLOTS * SLOTS; k++) {
      let sl = keep.get(k);
      if (!sl) {
        sl = free.pop();
        this.setChunk(sl, W.cx0 + (k % SLOTS), W.cz0 + ((k / SLOTS) | 0));
        this.clearChunkMarks(sl.cx, sl.cz);
        this.pending.push(sl);
      }
      this.grid[k] = sl;
    }
    // Refresh both the former border (now interior) and its replacement.
    // The regular dirty queue time-slices these bands during a fast pan.
    const nB=this.sand.nb;
    for(let j=0;j<nB;j++)for(let a=0;a<nB;a++){
      const k=ax==='x'?a:j;
      if((d>0?k:nB-1-k)<2 || (d>0?nB-1-k:k)>=8 && (d>0?nB-1-k:k)<10)
        this.sand.dirty[j*nB+a]=1;
    }
    // the chunk now on the far edge still shows the edge of the chunk that left beyond it: it reads its own last
    // cells there instead (on the near edge the new chunk's build refreshes its neighbour)
    if (d < 0) {
      const n = this.sand.n;
      if (ax === 'x') bendField(this.sand.h, n, n - 2, n - 1, 0, n - 1, this.bend); else bendField(this.sand.h, n, 0, n - 1, n - 2, n - 1, this.bend);
      for (let t = 0; t < n; t++) { if (ax === 'x') this.writeCell(n - 1, t); else this.writeCell(t, n - 1); }
    }
  }

  // ---- marks on the ground (world coordinates; the canvas repeats every 64 units) ----
  toPx(x, z) {
    const r = REPEAT, p = this.marksPx / r;
    return [(((x % r) + r) % r) * p, (((z % r) + r) % r) * p];
  }
  stamp(x, z, heading, w, l, alpha = 0.32) {
    const c = this.mctx; if (!c) return;
    this.marksLive = 150;
    const [px, py] = this.toPx(x, z), k = this.marksPx / REPEAT;
    c.save(); c.translate(px, py); c.rotate(-heading);
    c.fillStyle = `rgba(120, 92, 60, ${alpha})`;
    c.fillRect(-w * k / 2, -l * k / 2, w * k, l * k);
    c.restore();
    this.marksDirty++;
  }
  line(x0, z0, x1, z1, r, alpha = 0.12) {
    const c = this.mctx; if (!c) return;
    this.marksLive = 150;
    const [a, b] = this.toPx(x0, z0), d = a + (x1 - x0) * this.marksPx / REPEAT, e = b + (z1 - z0) * this.marksPx / REPEAT;
    c.strokeStyle = `rgba(120, 92, 60, ${alpha})`;
    c.lineWidth = r * 2 * this.marksPx / REPEAT; c.lineCap = 'round';
    c.beginPath(); c.moveTo(a, b); c.lineTo(d, e); c.stroke();
    this.marksDirty++;
  }
  // i, j: a cell of the sim window
  eraseCell(i, j) {
    const c = this.mctx; if (!c) return;
    const [x, z] = this.sand.toWorld(i, j), [px, py] = this.toPx(x, z), cell = this.marksPx / REPEAT * this.sand.dx;
    c.fillStyle = '#ffffff';
    c.fillRect(px - cell * 1.5, py - cell * 1.5, cell * 3, cell * 3);
    this.marksDirty++;
  }
  clearChunkMarks(cx, cz) {
    if (!this.mctx) return;
    const [px, py] = this.toPx(MAP_X0 + cx * CHUNK + 0.01, MAP_Z0 + cz * CHUNK + 0.01), s = CHUNK * this.marksPx / REPEAT;
    this.mctx.fillStyle = '#ffffff';
    this.mctx.fillRect(Math.floor(px / s) * s, Math.floor(py / s) * s, s, s);
    this.marksDirty++;
  }
  clearMarks() {
    if (!this.mctx) return;
    this.mctx.fillStyle = '#ffffff'; this.mctx.fillRect(0, 0, this.marksPx, this.marksPx);
    for (const sl of this.slots) sl.prevH.fill(-1);
    this.marksDirty++;
  }
  updateMarks(dt) {
    this.marksFade += dt;
    this.marksLive = Math.max(0, (this.marksLive || 0) - dt);
    if (this.marksFade > 6 && this.mctx && this.marksLive > 0) {
      this.marksFade = 0;
      this.mctx.fillStyle = 'rgba(255,255,255,0.05)';
      this.mctx.fillRect(0, 0, this.marksPx, this.marksPx);
      this.marksDirty++;
    }
    this.marksClock = (this.marksClock || 0) + dt;
    if (this.marksDirty && this.marksClock > 0.15) { this.marks.needsUpdate = true; this.marksDirty = 0; this.marksClock = 0; return true; }
    return false;
  }

  // ---- the ground ----
  // write window cell (i, j) into every vertex that shows it: its own, the chunk before's shared edge, and the extra
  // row and column on the window's far edges. water: only the water layer.
  writeCell(i, j, waterOnly = false) {
    const s = this.sand, n = s.n, k = j * n + i, h = s.h, w = s.w;
    const hk = h[k], wk = s.waterDepth(k), share = wk && s.streamArea ? Math.min(1,s.stream[k]/wk) : 0;
    // the water surface here (dry spots beside water carry its surface on under the sand: terrain.js shoreVertex)
    let wy = wk > 0.004 ? hk + wk : hk - 0.03, wdv = wk, wetv = wk > 0.004;
    if (wk <= 0.004) {
      let sf = -1;
      if (i > 0 && s.waterDepth(k - 1) > 0.004) sf = Math.max(sf, h[k - 1] + s.waterDepth(k - 1));
      if (i < n - 1 && s.waterDepth(k + 1) > 0.004) sf = Math.max(sf, h[k + 1] + s.waterDepth(k + 1));
      if (j > 0 && s.waterDepth(k - n) > 0.004) sf = Math.max(sf, h[k - n] + s.waterDepth(k - n));
      if (j < n - 1 && s.waterDepth(k + n) > 0.004) sf = Math.max(sf, h[k + n] + s.waterDepth(k + n));
      if (sf >= 0 && sf <= hk) { wy = sf; wdv = sf - hk; wetv = true; }
    }
    const fx=(share?s.vx[k]*(1-share)+s.streamX[k]*share:s.vx[k])*WATER_PACE;
    const fz=(share?s.vz[k]*(1-share)+s.streamZ[k]*share:s.vz[k])*WATER_PACE;
    const sk = s.sed && s.sed[k] ? s.sed[k] : 0, sq = sk > 0 && s.sedMat ? (s.fine[k] > sk*0.5 ? s.fineMat[k] : s.sedMat[k]) : 0;
    const q3 = sq * 3 < G_SED.length ? sq * 3 : 0;
    const sr = sk > 0 ? G_SED[q3] : 180, sg = sk > 0 ? G_SED[q3 + 1] : 120, sb = sk > 0 ? G_SED[q3 + 2] : 80;
    const sa = sk > 0 ? Math.min(255, Math.max(0, Math.round(sk * 255 / 0.032))) : 0;
    let nx = 0, ny = 1, nz = 0, mo = 0, fl = 0, q = 0, pk = 128, rough = 0, over = 255, cavity = 0;
    if (!waterOnly) {
      over = s.rock ? digByte(hk - s.rock[k]) : 255;   // row 45: the loose ground left over the rock
      const hl = h[i > 0 ? k - 1 : k], hr = h[i < n - 1 ? k + 1 : k], hd = h[j > 0 ? k - n : k], hu = h[j < n - 1 ? k + n : k];
      cavity = earthEdge(s,k,n,(hl+hr+hu+hd-4*hk)*160/s.dx);
      nx = hl - hr; ny = 2 * s.dx; nz = hd - hu;
      const l = Math.sqrt(nx * nx + ny * ny + nz * nz); nx /= l; ny /= l; nz /= l;
      mo = Math.max(s.m[k],share?Math.min(1,wk*15):0); fl = hk < 0.06 ? 1 - hk / 0.06 : 0; q = profiles[s.mat[k]].texture; pk = s.pack ? s.pack[k] : 128;
      rough = roughFrom(this.bend, n, i, j);
    }
    const X1 = i >> 7, A1 = i & 127, X2 = A1 === 0 && i > 0 ? X1 - 1 : i === n - 1 ? X1 : -1;
    const Z1 = j >> 7, B1 = j & 127, Z2 = B1 === 0 && j > 0 ? Z1 - 1 : j === n - 1 ? Z1 : -1;
    for (let zz = 0; zz < 2; zz++) {
      const Z = zz ? Z2 : Z1; if (Z < 0) continue;
      const b = zz ? FINE : B1;
      for (let xx = 0; xx < 2; xx++) {
        const X = xx ? X2 : X1; if (X < 0) continue;
        const a = xx ? FINE : A1, sl = this.grid[Z * SLOTS + X], v = b * V + a;
        const border=Math.min(i,j,n-1-i,n-1-j);
        let far=null,weight=0;
        if(border<32 && this.far?.boundary){
          far=this.far.boundary(sl,a,b,this.farPoint??={});
          const t=1-border/(central(sl.cx,sl.cz)?10:32);
          if(t<=0)far=null;
          weight=t*t*(3-2*t);
        }
        if (!waterOnly) {
          if (!xx && !zz) {
            const ph = sl.prevH[v];
            if (ph >= 0 && Math.abs(hk - ph) > 0.035) { this.eraseCell(i, j); sl.prevH[v] = hk; }
            else if (ph < 0) sl.prevH[v] = hk;
          }
          const pos = sl.pos.array, nrm = sl.nrm.array, col = sl.col.array, ga = sl.gmat.array, g2 = sl.gmat2.array;
          pos[v * 3 + 1] = far?hk+(far.y-hk)*weight:hk;
          nrm[v * 3] = nx; nrm[v * 3 + 1] = ny; nrm[v * 3 + 2] = nz;
          col[v * 3] = mo; col[v * 3 + 1] = fl;
          const v4 = v * 4;
          ga[v4] = q === 1 ? 255 : 0; ga[v4 + 1] = q === 2 ? 255 : 0; ga[v4 + 2] = q === 3 ? 255 : 0; ga[v4 + 3] = pk;
          g2[v4] = q === 4 ? 255 : 0; g2[v4 + 1] = q === 5 ? 255 : 0; g2[v4 + 2] = q === 6 ? 255 : 0; g2[v4 + 3] = q === 7 ? 255 : 0;
          const g3 = sl.gmat3.array, g4 = sl.gmat4.array;
          this.grade[k]=sl.ref[v];
          g3[v4] = q === 8 ? 255 : 0; g3[v4 + 1] = rough; g3[v4 + 2] = digByte(sl.ref[v] - hk); g3[v4 + 3] = over;
          g4[v4+3] = cavity;
          g4[v4+2] = s.mat[k] > 10 ? s.mat[k] : 0;
          g4[v4] = q === 9 ? 255 : 0; g4[v4 + 1] = q === 10 ? 255 : 0;
          if(far?.grid)blendGround(sl,v,far,weight);
          if (b < sl.r0) sl.r0 = b; if (b > sl.r1) sl.r1 = b; sl.rows[b] = 1;
        }
        sl.wpos.array[v * 3 + 1] = wy; sl.wdep.array[v] = wdv;
        if (wetv) sl.wet = true;   // this chunk has water to draw (it stays drawn until the chunk is built again)
        sl.wflow.array[v * 2] = fx; sl.wflow.array[v * 2 + 1] = fz;
        if(far){
          const dep=wdv+(far.d-wdv)*weight;
          sl.wpos.array[v*3+1]=wy+(far.y+far.d-wy)*weight;
          sl.wdep.array[v]=dep;
          sl.wflow.array[v*2]=fx+(far.vx-fx)*weight;sl.wflow.array[v*2+1]=fz+(far.vz-fz)*weight;
          if(dep>.004)sl.wet=true;
        }
        const ws = sl.wsed.array, w4 = v * 4;
        ws[w4] = sr; ws[w4 + 1] = sg; ws[w4 + 2] = sb; ws[w4 + 3] = sa;
        if (b < sl.w0) sl.w0 = b; if (b > sl.w1) sl.w1 = b; sl.wrows[b] = 1;
      }
    }
  }

  // what of block (bi, bj) of the window has changed enough to show since its vertices were written: 1 the sand,
  // 2 the water, 3 both (see update)
  moved(bi, bj, B, sandToo) {
    const s = this.sand, n = s.n, i0 = bi * B, j0 = bj * B;
    const sl = this.grid[(j0 >> 7) * SLOTS + (i0 >> 7)];   // a block lies inside one chunk
    if (!sl || !sl.built) return 3;
    let mv = sandToo ? 0 : 1;
    const h = s.h, w = s.w, m = s.m, vx = s.vx, vz = s.vz, sed = s.sed;
    const pos = sl.pos.array, col = sl.col.array, wdep = sl.wdep.array, wfl = sl.wflow.array, wsed = sl.wsed.array;
    for (let j = j0; j < j0 + B; j++) {
      for (let i = i0, k = j * n + i0, v = (j & 127) * V + (i0 & 127); i < i0 + B; i++, k++, v++) {
        // the sand moved: the whole block is written again, so its water need not be looked at (update)
        if (!(mv & 1) && (Math.abs(h[k] - pos[v * 3 + 1]) > 0.004 || Math.abs(m[k] - col[v * 3]) > 0.04)) return 3;
        if (mv & 2) continue;
        const wk = s.waterDepth(k), wv = wdep[v];
        const sa = sed && sed[k] ? Math.min(255, Math.round(sed[k] * 255 / 0.032)) : 0;
        if (((wk > 0.004 || wv > 0.004) && Math.abs(wk - wv) > 0.005) ||
          (vx && (Math.abs(vx[k] * WATER_PACE - wfl[v * 2]) > 0.06 || Math.abs(vz[k] * WATER_PACE - wfl[v * 2 + 1]) > 0.06)) ||
          Math.abs(sa - wsed[v * 4 + 3]) > 3) { mv |= 2; if (mv === 3) return 3; }
      }
    }
    return sandToo ? mv : mv & 2;
  }

  // just the dent measure (gmat3.y) of window cell (i, j), into every vertex that shows it (see writeCell)
  writeRough(i, j) {
    const n = this.sand.n, r = roughFrom(this.bend, n, i, j);
    const X1 = i >> 7, A1 = i & 127, X2 = A1 === 0 && i > 0 ? X1 - 1 : i === n - 1 ? X1 : -1;
    const Z1 = j >> 7, B1 = j & 127, Z2 = B1 === 0 && j > 0 ? Z1 - 1 : j === n - 1 ? Z1 : -1;
    for (let zz = 0; zz < 2; zz++) {
      const Z = zz ? Z2 : Z1; if (Z < 0) continue;
      const b = zz ? FINE : B1;
      for (let xx = 0; xx < 2; xx++) {
        const X = xx ? X2 : X1; if (X < 0) continue;
        const sl = this.grid[Z * SLOTS + X], v = b * V + (xx ? FINE : A1);
        if (!sl || sl.gmat3.array[v * 4 + 1] === r) continue;
        sl.gmat3.array[v * 4 + 1] = r;
        if (b < sl.r0) sl.r0 = b; if (b > sl.r1) sl.r1 = b; sl.rows[b] = 1;
      }
    }
  }

  // the skirts copy the edge vertices, 3 units lower. Only the edge vertices in rows written since the last copy
  // (r0..r1, every row when full): the rest have not changed (row 76)
  skirts(sl) {
    const pos = sl.pos.array, nrm = sl.nrm.array, col = sl.col.array, ga = sl.gmat.array, uv = sl.uv.array, g2 = sl.gmat2.array, g3 = sl.gmat3.array, g4 = sl.gmat4.array;
    const r0 = sl.full ? 0 : sl.r0, r1 = sl.full ? V - 1 : sl.r1;
    for (let side = 0; side < 4; side++) {
      // sides 0 and 1 are whole rows (0 and V - 1); sides 2 and 3 are columns, one vertex in each row
      const t0 = side < 2 ? 0 : r0, t1 = side < 2 ? V - 1 : r1;
      if (side === 0 && !(sl.full || sl.rows[0])) continue;
      if (side === 1 && !(sl.full || sl.rows[V - 1])) continue;
      for (let t = t0; t <= t1; t++) {
      const e = edgeVertex(side, t), s = GV + side * V + t;
      pos[s * 3] = pos[e * 3]; pos[s * 3 + 1] = pos[e * 3 + 1] - SKIRT; pos[s * 3 + 2] = pos[e * 3 + 2];
      nrm[s * 3] = nrm[e * 3]; nrm[s * 3 + 1] = nrm[e * 3 + 1]; nrm[s * 3 + 2] = nrm[e * 3 + 2];
      col[s * 3] = col[e * 3]; col[s * 3 + 1] = col[e * 3 + 1]; col[s * 3 + 2] = col[e * 3 + 2];
      for (let u = 0; u < 4; u++) { ga[s * 4 + u] = ga[e * 4 + u]; g2[s * 4 + u] = g2[e * 4 + u]; g3[s * 4 + u] = g3[e * 4 + u]; g4[s * 4 + u] = g4[e * 4 + u]; }
      uv[s * 2] = uv[e * 2]; uv[s * 2 + 1] = uv[e * 2 + 1];
      }
    }
  }

  // build one waiting chunk mesh from the sim
  build(sl) {
    this.far?.capture(sl,this.waterUniforms.uTime.value);
    const t0 = now(), W = this.win, n = this.sand.n;
    const sx = sl.cx - W.cx0, sz = sl.cz - W.cz0;
    if (sx < 0 || sz < 0 || sx >= SLOTS || sz >= SLOTS) return;   // slid away again before its turn
    if (!sl.placed) this.place(sl);
    const i0 = sx * FINE, j0 = sz * FINE;
    sl.wet = false;
    bendField(this.sand.h, n, i0 - 2, i0 + FINE + 2, j0 - 2, j0 + FINE + 2, this.bend);
    for (let j = j0; j <= j0 + FINE; j++) for (let i = i0; i <= i0 + FINE; i++) this.writeCell(Math.min(i, n - 1), Math.min(j, n - 1));
    sl.full = true; sl.built = true; sl.wBDirty = true;
    sl.mesh.visible = true;
    if (this.onChunkShown) this.onChunkShown(sl.cx, sl.cz, true);
    const ms = now() - t0;
    this.stats.builds++; this.stats.buildMs += ms; this.stats.maxBuildMs = Math.max(this.stats.maxBuildMs, ms);
  }

  updateSlotWater(sl, force = false) {
    const fading=sl.arrived.array[0]>0 && this.waterUniforms.uTime.value-sl.arrived.array[0]<.48;
    if (!sl.wBDirty && !force && !(sl.fading && !fading)) return;
    sl.fading=fading;
    sl.wBDirty = false;
    const wdep = sl.wdep.array, wB = sl.wB;
    wB.fill(0);
    for (let bz = 0; bz < 8; bz++) {
      const b0 = bz * 16, b1 = b0 + 16;
      for (let bx = 0; bx < 8; bx++) {
        const a0 = bx * 16, a1 = a0 + 16;
        let has = 0;
        for (let b = b0; b <= b1 && !has; b++) {
          const row = b * V;
          for (let a = a0; a <= a1; a++) if (wdep[row + a] > 0.004 || fading && sl.source.array[(row+a)*4+1]>.004) { has = 1; break; }
        }
        wB[bz * 8 + bx] = has;
      }
    }
    let diff = force ? 1 : 0;
    for (let bz = 0; bz < 8; bz++) for (let bx = 0; bx < 8; bx++) {
      let on = 0;
      for (let dz = -1; dz <= 1 && !on; dz++) {
        const nz = bz + dz; if (nz < 0 || nz >= 8) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = bx + dx; if (nx < 0 || nx >= 8) continue;
          if (wB[nz * 8 + nx]) { on = 1; break; }
        }
      }
      const idx = bz * 8 + bx;
      WB_ON[idx] = on;
      if (on !== sl.wBOn[idx]) diff = 1;
    }
    if (!diff) return;
    sl.wBOn.set(WB_ON);
    const src = this.waterQidx, dst = sl.widx.array;
    let o = 0;
    for (let bz = 0; bz < 8; bz++) for (let bx = 0; bx < 8; bx++) {
      if (!WB_ON[bz * 8 + bx]) continue;
      const r0 = bz * 16, r1 = r0 + 16, c0 = bx * 16;
      for (let r = r0; r < r1; r++) {
        const base = (r * FINE + c0) * 6;
        dst.set(src.subarray(base, base + 16 * 6), o);
        o += 16 * 6;
      }
    }
    if (o > 0) {
      sl.widx.clearUpdateRanges();
      sl.widx.addUpdateRange(0, o);
      sl.widx.needsUpdate = true;
    }
    sl.water.geometry.setDrawRange(0, o);
    sl.wet = o > 0;
  }

  updateAll() {
    this.sand.dirty.fill(1);
    this.update(true);
  }

  // refresh the chunk meshes where the sand changed; build at most one waiting chunk a frame (all of them when forced)
  update(force = false) {
    const s = this.sand, n = s.n, nb = s.nb, B = n / nb;
    let changed = false;
    while (this.pending.length && (force || !this.holdBuild)) {
      const sl = this.pending.shift();
      if (!sl.built) { this.build(sl); changed = true; }
      if (!force) break;
    }
    const d = s.dirty, wd = s.wdirty;
    const age = this.blockAge && this.blockAge.length === nb * nb ? this.blockAge : (this.blockAge = new Uint8Array(nb * nb));
    const offset=force ? 0 : this.cursor||0;
    let written=0;
    this.cursor=0;
    for(let q=0;q<nb*nb;q++){
      const bk=(q+offset)%(nb*nb),bi=bk%nb,bj=(bk/nb)|0;
      const sandToo = d[bk] || force;
      if (!sandToo && !(wd && wd[bk])) continue;
      // A waiting tile gets a full write in build(). Avoid rebuilding the
      // entire incoming strip twice on the very frame the window shifts.
      const tile=this.grid[(bj>>3)*SLOTS+(bi>>3)];
      if(!force && (!tile.built || tile.full)){
        d[bk]=0;if(wd)wd[bk]=0;age[bk]=0;
        continue;
      }
      if(!force && written>=96){this.cursor=bk;break;}
      // a block that has barely changed since it was drawn (a river's slow wear on its bed, its steady flow, ground
      // drying) waits, its flags left up, until the change shows or QUIET_FRAMES frames have gone by: a scan of its
      // cells instead of rewriting them every frame
      const j0 = Math.max(0, bj * B - 1), j1 = Math.min(n - 1, (bj + 1) * B);
      const i0 = Math.max(0, bi * B - 1), i1 = Math.min(n - 1, (bi + 1) * B);
      if (!force && age[bk] < QUIET_FRAMES) {
        const mv = this.moved(bi, bj, B, sandToo);
        if (!(mv & 1)) {
          // the sand waits (its flag left up); moving water alone is written now
          age[bk]++;
          if (mv & 2) { written++; if (wd) wd[bk] = 0; changed = true; for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) this.writeCell(i, j, true); }
          continue;
        }
      }
      written++; age[bk] = 0;
      d[bk] = 0; if (wd) wd[bk] = 0;
      changed = true;
      if (sandToo) bendField(s.h, n, bi * B - 4, (bi + 1) * B + 3, bj * B - 4, (bj + 1) * B + 3, this.bend);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) this.writeCell(i, j, !sandToo);
      // the dent measure for the elevation lines (terrain.js roughFrom) reaches three cells round the block
      if (sandToo) {
        const J0 = Math.max(0, bj * B - 3), J1 = Math.min(n - 1, (bj + 1) * B + 2), I0 = Math.max(0, bi * B - 3), I1 = Math.min(n - 1, (bi + 1) * B + 2);
        for (let j = J0; j <= J1; j++) for (let i = I0; i <= I1; i++) if (j < j0 || j > j1 || i < i0 || i > i1) this.writeRough(i, j);
      }
    }
    this.holdBuild = false;
    // send the GPU only the rows that changed, per chunk mesh
    const wet = s.waterOn || s.waterTotal > 0 || !!s.streamArea;
    for (const sl of this.slots) {
      if (!sl.built) { sl.r0 = sl.w0 = V; sl.r1 = sl.w1 = -1; sl.water.visible = false; sl.rows.fill(0); sl.wrows.fill(0); continue; }   // its build sends it all
      // water rows skipped while the whole window was dry are sent in full when water comes back
      if (wet && sl.waterStale) { sl.waterStale = false; sl.w0 = 0; sl.w1 = V - 1; sl.wfull = true; }
      if (sl.full) { sl.r0 = 0; sl.r1 = V - 1; sl.w0 = 0; sl.w1 = V - 1; }
      if (sl.r1 >= sl.r0) {
        // only the runs of rows written (scattered blocks of a slowly wearing river would otherwise send the whole chunk)
        const runs = sl.full ? null : rowRuns(sl.rows, sl.r0, sl.r1, 3);
        this.skirts(sl);
        for (const [a, c] of [[sl.pos, 3], [sl.nrm, 3], [sl.col, 3], [sl.gmat, 4], [sl.gmat2, 4], [sl.gmat3, 4], [sl.gmat4, 4]]) {
          if (sl.full) { a.clearUpdateRanges(); queueRange(a, 0, NV * c); }
          else { for (let q = 0; q < runs.length; q += 2) queueRange(a, runs[q] * V * c, (runs[q + 1] - runs[q] + 1) * V * c); queueRange(a, GV * c, SK * c); }
        }
        if (sl.full) { sl.uv.clearUpdateRanges(); sl.uv.needsUpdate = true; }
      }
      if (sl.w1 >= sl.w0 && !(wet || sl.full || sl.water.visible)) sl.waterStale = true;
      else if (sl.w1 >= sl.w0) {
        sl.wBDirty = true;
        const wruns = sl.full || sl.wfull ? null : rowRuns(sl.wrows, sl.w0, sl.w1, 3);
        for (const [a, c] of [[sl.wpos, 3], [sl.wdep, 1], [sl.wflow, 2], [sl.wsed, 4]]) {
          if (a.updateRanges.length > 8 || sl.full || sl.wfull) { a.clearUpdateRanges(); a.addUpdateRange(0, a.array.length); }
          else for (let q = 0; q < wruns.length; q += 2) a.addUpdateRange(wruns[q] * V * c, (wruns[q + 1] - wruns[q] + 1) * V * c);
          a.needsUpdate = true;
        }
      }
      this.updateSlotWater(sl, sl.full || sl.wfull);
      sl.r0 = sl.w0 = V; sl.r1 = sl.w1 = -1; sl.full = false; sl.wfull = false; sl.rows.fill(0); sl.wrows.fill(0);
      sl.water.visible = sl.built && (wet || sl.fading) && sl.wet;
    }
    return changed;
  }
}

const WB_ON = new Uint8Array(64);
// the runs of marked rows between r0 and r1 as [first, last, first, last, ...], gaps of up to `gap` rows bridged and at
// most 3 runs (the closest ones merged), so a few calls send what changed
const RUNS = [];
function rowRuns(mask, r0, r1, gap) {
  RUNS.length = 0;
  for (let r = r0; r <= r1; r++) {
    if (!mask[r]) continue;
    const L = RUNS.length;
    if (L && r - RUNS[L - 1] <= gap + 1) RUNS[L - 1] = r; else RUNS.push(r, r);
  }
  while (RUNS.length > 6) {
    let best = 1, bg = Infinity;
    for (let q = 1; q + 1 < RUNS.length; q += 2) { const g = RUNS[q + 1] - RUNS[q]; if (g < bg) { bg = g; best = q; } }
    RUNS.splice(best, 2);
  }
  if (!RUNS.length) RUNS.push(r0, r1);
  return RUNS;
}

// grid vertex t along edge side (0: low z row, 1: high z row, 2: low x column, 3: high x column)
function edgeVertex(side, t) {
  return side === 0 ? t : side === 1 ? (V - 1) * V + t : side === 2 ? t * V : t * V + V - 1;
}

// wall-clock milliseconds (the real clock in the test harness, which fakes performance.now)
const now = typeof process !== 'undefined' && process.hrtime ? () => Number(process.hrtime.bigint()) / 1e6 : () => performance.now();

// Interpolate the same regional triangle as boundary() for soil, snow,
// rock, compaction, normals and moisture. This affects graphics only.
// Leave the player's exact custom material and excavation recipe intact.
function blendAttribute(dst,src,index,t,count,sample,amount){
  const f=sample.f*amount,g=sample.g*amount,h=sample.h*amount;
  const a=sample.a*t,b=sample.b*t,c=sample.c*t;
  for(let i=0;i<count;i++){
    const k=index*t+i;
    dst[k]=dst[k]*(1-amount)+src[a+i]*f+src[b+i]*g+src[c+i]*h;
  }
}
function blendGround(sl,v,s,w){
  const far=s.grid;
  blendAttribute(sl.nrm.array,far.nrm.array,v,3,3,s,w);
  blendAttribute(sl.col.array,far.col.array,v,3,2,s,w);
  if(sl.gmat4.array[4*v+2]>10)return;
  blendAttribute(sl.gmat.array,far.gmat.array,v,4,4,s,w);
  blendAttribute(sl.gmat2.array,far.gmat2.array,v,4,4,s,w);
  blendAttribute(sl.gmat3.array,far.gmat3.array,v,4,2,s,w);
  blendAttribute(sl.gmat4.array,far.gmat4.array,v,4,2,s,w);
}
