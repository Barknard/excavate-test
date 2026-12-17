// A painted work area: a coarse grid of cells over the whole sandbox (CELL units square), the cells a finger has
// sprayed orange, plus how strongly each one still shows. Every Region uses the same grid, so cell indices can be
// shared between regions (merging a new stroke into an area that is already being worked, for example).
//   new Region(size)              an empty area over a sandbox `size` units across
//   stamp(x, z, r), line(...)     spray a disc / a fat line
//   contains(x, z, grow)          is (x, z) painted (or within `grow` of a painted cell)
//   bounds: i0..i1, j0..j1 (cells), count, area (units^2), version (bumps when cells are added)
//   info()                        centroid, long axis (ax, az), cross axis (bx, bz) and extents along each
//   runs(px, pz, dx, dz)          the painted stretches along a line, as [t0, t1] pairs
//   cover(spacing, cap)           work spots that cover every painted cell, about `spacing` apart
//   assign(items)                 gives each spot or pass (items with .to) the cells nearest to it, as item.cells
//   doneCells(cells), finishAll() the paint fades from worked cells / from all of it
//   tick(dt)                      eases the shown strength toward the wanted one; true while it changes
//   judge(x, z) -> bool           optional (set before painting): a machine that only works some ground (the feller
//                                 buncher: trees, the rock breaker: rock) says yes or no for each cell as it is painted;
//                                 bad[c] = 1 where it said no (paint.js draws those cells grey)
//   splitBad()                    takes the no cells out into a region of their own (to fade), or null if none
//   level(c), setLevel(c, L), topLevel()   how deep a cell digs or how high it builds, 1..LEVELS (row 41): the mouse
//                                 wheel's level, and one more for each extra painted pass over cells that already had
//                                 a dig (or build) order on them (input.js againLevel). lvl stays null while every cell
//                                 is at 1. Merging keeps the higher level; paint.js draws each level a little darker.
//   deepOf(cells, st)             how much deeper than usual those cells dig (world units): their highest level's
//                                 depth, or the stroke's own st.deep for a region with no levels (machines' workArea)
// Region.from(polygonOrRegion, size) turns an old outline polygon [{x, z}] into a Region.
//   stroke                        how the brush went (paint.js fills it in), or null: { x, z } where the stroke began,
//                                 base (the ground height there as the stroke began: the level a grading machine works
//                                 to), dx, dz (a unit vector, the way the brush went: the way the machine works).
//                                 Merging a newer stroke in makes it the one that sets the passes. near (+1 or -1,
//                                 approach.js): the side across the brush's way the work begins on (x, z then sit at
//                                 that edge, and x0, z0 keep where the brush began).
// strokeOf(reg) the stroke of a region with a usable direction (the long axis when the brush barely moved), or null.
// alongStroke(items, st)        sorts work items (spots or passes) to start at the stroke's start and go its way.
export const CELL = 0.5;
// each level past the first digs this much deeper than a painted job always did (the mouse wheel, input.js; input.js
// still has its own DEEP_STEP of the same size until it imports this one)
export const DEEP_STEP = 0.3;

// The grid's middle in the world. In the sandbox it is (0, 0). In the Nature Preserve the sim window slides over the map
// (simwindow.js), so a new Region is laid over the window as it is when the region is made (track(sand) points here at
// the sim), and keeps that place in the world after the window moves on. Regions made at different window places can
// still be merged: their cells are matched up by where they are in the world (the window moves in whole cells).
let SAND = null;
export function track(sand) { SAND = sand; }

export class Region {
  constructor(size, ox = SAND && Math.abs(SAND.size - size) < 1e-9 ? SAND.ox || 0 : 0, oz = SAND && Math.abs(SAND.size - size) < 1e-9 ? SAND.oz || 0 : 0) {
    this.size = size; this.half = size / 2;
    this.ox = ox; this.oz = oz;
    this.hx = this.half - ox; this.hz = this.half - oz;   // world x + hx = distance from the grid's low edge
    this.n = Math.ceil(size / CELL);
    const N = this.n * this.n;
    this.on = new Uint8Array(N);       // painted
    this.want = new Float32Array(N);   // how strongly it should show: 1 fresh, 0 worked
    this.cur = new Float32Array(N);    // how strongly it shows now (eases toward want)
    this.list = [];                     // painted cell indices
    this.i0 = this.n; this.i1 = -1; this.j0 = this.n; this.j1 = -1;
    this.version = 0;                   // bumps when cells are added
    this.fadeV = 0;                     // bumps when the shown strength changes
    this.easing = false;
    this.finished = false;
    this._info = null; this._infoV = -1;
    this.judge = null;                  // optional: (x, z) -> can the machine work there
    this.bad = null;                    // Uint8Array, 1 where the judge said no (made when first needed)
    this.nBad = 0;
    this.stroke = null;                 // how the brush went (see the notes at the top)
    this.lvl = null;                    // Uint8Array of levels (row 41), null while every cell is at level 1
  }

  // ---- levels (row 41): how deep a cell digs or how high it builds, 1..5 ----
  level(c) { return this.lvl && this.lvl[c] > 1 ? this.lvl[c] : 1; }
  setLevel(c, L) {
    if (L <= 1 && !this.lvl) return false;
    if (!this.lvl) this.lvl = new Uint8Array(this.n * this.n);
    if (this.lvl[c] === L) return false;
    this.lvl[c] = L;
    return true;
  }
  topLevel() { let t = 1; if (this.lvl) for (const c of this.list) if (this.lvl[c] > t) t = this.lvl[c]; return t; }
  deepOf(cells, st) {
    if (!this.lvl) return st && st.deep > 0 ? st.deep : 0;
    let t = 1;
    for (const c of cells || this.list) if (this.lvl[c] > t) t = this.lvl[c];
    return (t - 1) * DEEP_STEP;
  }

  get count() { return this.list.length; }
  get area() { return this.list.length * CELL * CELL; }
  get gone() { return this.finished && !this.easing; }

  cx(c) { return ((c % this.n) + 0.5) * CELL - this.hx; }
  cz(c) { return (((c / this.n) | 0) + 0.5) * CELL - this.hz; }
  same(o) { return o.n === this.n && o.ox === this.ox && o.oz === this.oz; }
  // the cell of this grid over cell c of region o (another place in the world when o was made at another window place)
  mapCell(o, c) { return this.same(o) ? c : this.cellOf(o.cx(c), o.cz(c)); }
  cellOf(x, z) {
    const i = Math.floor((x + this.hx) / CELL), j = Math.floor((z + this.hz) / CELL);
    return i < 0 || j < 0 || i >= this.n || j >= this.n ? -1 : j * this.n + i;
  }

  add(c, w = 1) {
    if (this.on[c]) { if (w > this.want[c]) { this.want[c] = w; this.easing = true; } return false; }
    this.on[c] = 1; this.want[c] = w; this.easing = true;
    this.list.push(c);
    if (this.judge && !this.judge(this.cx(c), this.cz(c))) { (this.bad || (this.bad = new Uint8Array(this.n * this.n)))[c] = 1; this.nBad++; }
    const i = c % this.n, j = (c / this.n) | 0;
    if (i < this.i0) this.i0 = i; if (i > this.i1) this.i1 = i;
    if (j < this.j0) this.j0 = j; if (j > this.j1) this.j1 = j;
    return true;
  }

  // spray a disc; returns how many new cells it painted
  stamp(x, z, r, margin = 0) {
    const n = this.n, lim = this.half - margin;
    const a0 = Math.max(0, Math.floor((x - r + this.hx) / CELL)), a1 = Math.min(n - 1, Math.floor((x + r + this.hx) / CELL));
    const b0 = Math.max(0, Math.floor((z - r + this.hz) / CELL)), b1 = Math.min(n - 1, Math.floor((z + r + this.hz) / CELL));
    let added = 0;
    for (let j = b0; j <= b1; j++) {
      const z0 = (j + 0.5) * CELL - this.hz;
      if (Math.abs(z0 - this.oz) > lim) continue;
      for (let i = a0; i <= a1; i++) {
        const x0 = (i + 0.5) * CELL - this.hx;
        if (Math.abs(x0 - this.ox) > lim) continue;
        const dx = x0 - x, dz = z0 - z;
        if (dx * dx + dz * dz <= r * r && this.add(j * n + i)) added++;
      }
    }
    if (added) this.version++;
    return added;
  }
  line(x0, z0, x1, z1, r, margin = 0) {
    const len = Math.hypot(x1 - x0, z1 - z0), steps = Math.max(1, Math.ceil(len / (CELL * 0.5)));
    let added = 0;
    for (let k = 0; k <= steps; k++) { const t = k / steps; added += this.stamp(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t, r, margin); }
    return added;
  }

  contains(x, z, grow = 0) {
    const c = this.cellOf(x, z);
    if (c >= 0 && this.on[c]) return true;
    if (!grow) return false;
    const g = Math.ceil(grow / CELL), n = this.n;
    const i = Math.floor((x + this.hx) / CELL), j = Math.floor((z + this.hz) / CELL);
    for (let b = Math.max(0, j - g); b <= Math.min(n - 1, j + g); b++)
      for (let a = Math.max(0, i - g); a <= Math.min(n - 1, i + g); a++) {
        const k = b * n + a;
        if (!this.on[k]) continue;
        if (Math.hypot(this.cx(k) - x, this.cz(k) - z) < grow + CELL * 0.5) return true;
      }
    return false;
  }

  // every cell of another region (same grid) joins this one
  merge(o) {
    let added = 0;
    let lv = false;
    for (const oc of o.list) {
      const c = this.mapCell(o, oc);
      if (c < 0) continue;
      const fresh = !this.on[c];
      if (this.add(c, o.on[oc] ? Math.max(o.want[oc], 0.001) : 1)) added++;
      if (fresh && o.cur[oc] > this.cur[c]) this.cur[c] = o.cur[oc];   // already showing: no blink
      const L = o.level(oc);
      if (L > this.level(c) && this.setLevel(c, L)) lv = true;   // painted again: the higher level (row 41)
    }
    this.finished = false;
    if (o.stroke) this.stroke = o.stroke;   // the newest stroke sets the passes
    if (added || lv) this.version++;
    return added;
  }
  // this region laid over o's grid (itself when they already share one)
  inFrameOf(o) {
    if (this.same(o)) return this;
    const r = new Region(o.size, o.ox, o.oz);
    for (const c of this.list) { const k = r.mapCell(this, c); if (k >= 0) { r.add(k, this.want[c]); r.cur[k] = this.cur[c]; r.setLevel(k, this.level(c)); } }
    r.stroke = this.stroke;
    r.version++;
    return r;
  }
  // the cells of this region that are not in `o`, as a new region
  minus(o) {
    const r = new Region(this.size, this.ox, this.oz);
    for (const c of this.list) { const k = o.mapCell(this, c); if (k < 0 || !o.on[k]) { r.add(c, this.want[c]); r.setLevel(c, this.level(c)); } }
    r.stroke = this.stroke;
    r.version++;
    return r;
  }

  // centroid, long axis and extents (like a polygon's principal axes)
  info() {
    if (this._info && this._infoV === this.version) return this._info;
    const L = this.list;
    let cx = 0, cz = 0;
    for (const c of L) { cx += this.cx(c); cz += this.cz(c); }
    const m = Math.max(1, L.length); cx /= m; cz /= m;
    let sxx = 0, szz = 0, sxz = 0;
    for (const c of L) { const dx = this.cx(c) - cx, dz = this.cz(c) - cz; sxx += dx * dx; szz += dz * dz; sxz += dx * dz; }
    const ang = 0.5 * Math.atan2(2 * sxz, sxx - szz);
    const ax = Math.cos(ang), az = Math.sin(ang), bx = -az, bz = ax;
    let amin = Infinity, amax = -Infinity, bmin = Infinity, bmax = -Infinity;
    const h = CELL * 0.5;
    for (const c of L) {
      const dx = this.cx(c) - cx, dz = this.cz(c) - cz;
      const a = dx * ax + dz * az, b = dx * bx + dz * bz;
      if (a - h < amin) amin = a - h; if (a + h > amax) amax = a + h;
      if (b - h < bmin) bmin = b - h; if (b + h > bmax) bmax = b + h;
    }
    if (!L.length) { amin = amax = bmin = bmax = 0; }
    this._info = { cx, cz, ax, az, bx, bz, amin, amax, bmin, bmax };
    this._infoV = this.version;
    return this._info;
  }

  // painted stretches along the line p + d t (d a unit vector), each [t0, t1]
  runs(px, pz, dx, dz) {
    const I = this.info();
    const R = Math.hypot(I.amax - I.amin, I.bmax - I.bmin) + 2;
    const t0 = (I.cx - px) * dx + (I.cz - pz) * dz - R, t1 = t0 + 2 * R;
    const step = CELL * 0.4, out = [];
    let start = null, lastIn = 0;
    for (let t = t0; t <= t1; t += step) {
      const inside = this.contains(px + dx * t, pz + dz * t);
      if (inside) { if (start === null) start = t; lastIn = t; }
      else if (start !== null && t - lastIn > CELL * 1.1) { out.push([start, lastIn]); start = null; }
    }
    if (start !== null) out.push([start, lastIn]);
    return out;
  }
  // the first and last crossing of a line, or null
  clip(px, pz, dx, dz) {
    const r = this.runs(px, pz, dx, dz);
    return r.length ? [r[0][0], r[r.length - 1][1]] : null;
  }

  // work spots on painted cells, about `spacing` apart, that leave no painted cell far from a spot.
  // Laid out in rows along the long axis (so a machine works across in order), then nudged to the middle of their cells.
  cover(spacing, cap = 60, margin = 0) {
    const I = this.info();
    let sp = spacing, spots;
    for (let tries = 0; tries < 8; tries++) {
      const cells = this.list.map((c) => {
        const x = this.cx(c), z = this.cz(c);
        const a = (x - I.cx) * I.ax + (z - I.cz) * I.az, b = (x - I.cx) * I.bx + (z - I.cz) * I.bz;
        const row = Math.round(b / sp);
        return { c, x, z, row, key: row * 1e4 + ((row & 1) ? -a : a) };
      });
      cells.sort((p, q) => p.key - q.key);
      spots = [];
      const bucket = new Map(), bs = sp;
      const kOf = (x, z) => Math.floor(x / bs) * 4096 + Math.floor(z / bs);
      const near = (x, z, d) => {
        const i = Math.floor(x / bs), j = Math.floor(z / bs);
        for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) {
          const l = bucket.get(a * 4096 + b);
          if (l) for (const s of l) if (Math.hypot(s.x - x, s.z - z) < d) return s;
        }
        return null;
      };
      for (const p of cells) {
        if (near(p.x, p.z, sp * 0.8)) continue;
        const s = { x: p.x, z: p.z, sx: 0, sz: 0, n: 0 };
        spots.push(s);
        const k = kOf(p.x, p.z);
        if (!bucket.has(k)) bucket.set(k, []);
        bucket.get(k).push(s);
      }
      if (spots.length <= cap) break;
      sp *= 1.25;
    }
    // one round of centring: each spot moves to the middle of the painted cells nearest it (but stays on paint)
    for (const c of this.list) {
      const x = this.cx(c), z = this.cz(c);
      let best = null, bd = Infinity;
      for (const s of spots) { const d = (s.x - x) ** 2 + (s.z - z) ** 2; if (d < bd) { bd = d; best = s; } }
      if (best) { best.sx += x; best.sz += z; best.n++; }
    }
    const lim = this.half - margin;
    const out = [];
    for (const s of spots) {
      let x = s.x, z = s.z;
      if (s.n) { const mx = s.sx / s.n, mz = s.sz / s.n; if (this.contains(mx, mz)) { x = mx; z = mz; } }
      out.push({ x: this.ox + Math.max(-lim, Math.min(lim, x - this.ox)), z: this.oz + Math.max(-lim, Math.min(lim, z - this.oz)) });
    }
    if (!out.length) out.push({ x: I.cx, z: I.cz });
    return out;
  }

  // each spot (or pass: an item with .to) gets the painted cells nearest to it in item.cells
  assign(items, cells = this.list) {
    for (const it of items) it.cells = [];
    if (!items.length) return;
    for (const c of cells) {
      const x = this.cx(c), z = this.cz(c);
      let best = null, bd = Infinity;
      for (const it of items) {
        let d;
        if (it.to) {
          const vx = it.to.x - it.x, vz = it.to.z - it.z, L = vx * vx + vz * vz || 1;
          const t = Math.max(0, Math.min(1, ((x - it.x) * vx + (z - it.z) * vz) / L));
          d = (it.x + vx * t - x) ** 2 + (it.z + vz * t - z) ** 2;
        } else d = (it.x - x) ** 2 + (it.z - z) ** 2;
        if (d < bd) { bd = d; best = it; }
      }
      best.cells.push(c);
    }
  }

  // the cells the judge said no to, taken out of this region into one of their own (the paint fades it, grey), or
  // null when there are none. This region keeps only the cells the machine can work (it may be left empty).
  splitBad() {
    if (!this.bad || !this.nBad) return null;
    const out = new Region(this.size, this.ox, this.oz), bad = this.bad;
    out.bad = new Uint8Array(this.n * this.n);
    const keep = [];
    for (const c of this.list) {
      if (bad[c]) { out.add(c, this.want[c]); out.cur[c] = this.cur[c]; out.bad[c] = 1; out.nBad++; }
      else keep.push(c);
    }
    out.version++;
    // this region again, with only the cells it keeps
    const want = keep.map((c) => this.want[c]), cur = keep.map((c) => this.cur[c]), lvl = keep.map((c) => this.level(c));
    for (const c of this.list) { this.on[c] = 0; this.want[c] = 0; this.cur[c] = 0; }
    this.list = []; this.i0 = this.n; this.i1 = -1; this.j0 = this.n; this.j1 = -1;
    this.judge = null; this.bad = null; this.nBad = 0; this.lvl = null;
    keep.forEach((c, k) => { this.add(c, want[k]); this.cur[c] = cur[k]; this.setLevel(c, lvl[k]); });
    this.version++;
    return out;
  }

  // the paint fades where the machine has done its work
  doneCells(cells) {
    if (!cells) return;
    for (const c of cells) if (this.on[c]) this.want[c] = 0;
    this.easing = true;
  }
  doneNear(x, z, r) {
    for (const c of this.list) if (Math.hypot(this.cx(c) - x, this.cz(c) - z) < r) this.want[c] = 0;
    this.easing = true;
  }
  finishAll() {
    for (const c of this.list) this.want[c] = 0;
    this.finished = true; this.easing = true;
  }

  tick(dt) {
    if (!this.easing) return false;
    const up = dt * 5, down = dt * 1.1;
    let still = false;
    for (const c of this.list) {
      const w = this.want[c], v = this.cur[c];
      if (v === w) continue;
      const nv = v < w ? Math.min(w, v + up) : Math.max(w, v - down);
      this.cur[c] = nv;
      if (nv !== w) still = true;
    }
    this.easing = still;
    this.fadeV++;
    return true;
  }

  static from(a, size) {
    if (!a) return null;
    if (a instanceof Region) return a;
    if (!Array.isArray(a) || a.length < 3) return null;
    const r = new Region(size);
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const p of a) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
    for (let z = Math.floor((z0 + r.hz) / CELL); z <= Math.floor((z1 + r.hz) / CELL); z++)
      for (let x = Math.floor((x0 + r.hx) / CELL); x <= Math.floor((x1 + r.hx) / CELL); x++) {
        if (x < 0 || z < 0 || x >= r.n || z >= r.n) continue;
        const c = z * r.n + x;
        if (inPolygon(r.cx(c), r.cz(c), a)) r.add(c);
      }
    if (!r.count) { let x = 0, z = 0; for (const p of a) { x += p.x; z += p.z; } const c = r.cellOf(x / a.length, z / a.length); if (c >= 0) r.add(c); }
    r.version++;
    return r.count ? r : null;
  }
}

// the stroke of a region, with a usable unit direction (when the brush barely moved, the patch's long axis, pointed
// away from where the stroke began), or null for a region nobody painted (a tap's dab, a team job's patch)
export function strokeOf(reg) {
  const st = reg && reg.stroke;
  if (!st) return null;
  if (st.dx || st.dz) return st;
  const I = reg.info();
  let ax = I.ax, az = I.az;
  if ((I.cx - st.x) * ax + (I.cz - st.z) * az < 0) { ax = -ax; az = -az; }
  return { ...st, dx: ax, dz: az };
}

// work items (spots { x, z } or passes { x, z, to }) put in stroke order: the stroke's start first, going its way.
// Passes: the lane through the start first, then the lanes beside it outward, each lane's stretches from the start
// end on. Spots: rows across the stroke, `row` apart, the row at the start first, each row swept back and forth.
// Each item gets seq (0, 1, 2, ...): the order a machine works them in (vehicles.js nextOrder).
export function alongStroke(items, st, row = 1.2) {
  if (!st || !items.length) return items;
  const ux = st.dx, uz = st.dz, vx = -uz, vz = ux;
  // (row 94) with a side to begin on (approach.js st.near), rows of spots are bands `row` deep from the first spot
  // along, and the first band begins on that side, the next back the other way
  let a0 = Infinity;
  if (st.near) for (const it of items) if (!it.to) a0 = Math.min(a0, (it.x - st.x) * ux + (it.z - st.z) * uz);
  const key = (it) => {
    const a = (it.x - st.x) * ux + (it.z - st.z) * uz;
    let b = (it.x - st.x) * vx + (it.z - st.z) * vz;
    if (st.near) b *= -st.near;
    if (it.to) { b = ((it.x + it.to.x) / 2 - st.x) * vx + ((it.z + it.to.z) / 2 - st.z) * vz; return Math.round(Math.abs(b) * 4) * 1e4 + (b < 0 ? 5e3 : 0) + a; }
    const r = st.near ? Math.floor((a - a0) / row + 0.25) : Math.round(a / row);
    return r * 1e4 + ((r & 1) ? -b : b);
  };
  const ks = new Map(items.map((it) => [it, key(it)]));
  items.sort((p, q) => ks.get(p) - ks.get(q));
  items.forEach((it, i) => { it.seq = i; });
  return items;
}

function inPolygon(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.z > z) !== (b.z > z) && x < (b.x - a.x) * (z - a.z) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

// is (x, z) inside an area that may be a Region or an old outline polygon
export function inArea(a, x, z, grow = 0) {
  if (!a) return false;
  if (a instanceof Region) return a.contains(x, z, grow);
  if (inPolygon(x, z, a)) return true;
  if (!grow) return false;
  for (let i = 0, j = a.length - 1; i < a.length; j = i++) {
    const p = a[i], q = a[j];
    const vx = q.x - p.x, vz = q.z - p.z, L = vx * vx + vz * vz || 1;
    const t = Math.max(0, Math.min(1, ((x - p.x) * vx + (z - p.z) * vz) / L));
    if (Math.hypot(p.x + vx * t - x, p.z + vz * t - z) < grow) return true;
  }
  return false;
}

// how wide a machine's paint brush is (world units of radius), about its working width
export const PAINT_R = {
  excavator: 1.0, backhoe: 0.9, bulldozer: 1.3, grader: 1.4, loader: 1.15, skidsteer: 0.85,
  dumptruck: 1.3, mixer: 1.1, roller: 1.1, watertruck: 1.4,
};
