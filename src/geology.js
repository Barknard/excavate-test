// Row 60 (ground half): the Nature Preserve's rock round its spring and along its river (see geology-research.md).
// A ledge waterfall: the spring now rises in a little head pool on a shelf of bare rock and spills over a notch (the
// lip) down a sheer face into its pool, which is scoured deeper under the fall. The shelf is a horseshoe of rock (the
// amphitheater a fall cuts as it wears back upstream) round the pool's upslope side, tapering down at its two ends
// beside the outlet. Fallen blocks (talus) lie at the foot of its flanks, and boulders line the river's banks below,
// biggest by the pool and smaller downstream, partly buried, all bare rock.
//
// Everything here is a pure function of the world (its seed): apply(x, z, base, out) turns the ground as biomes.js
// lays it (base) into the ground with the rock, so chunks.js can lay it on the coarse grid and again, sharp, at the
// fine detail of a chunk. Lane N reads the fall from here (fall) and asks rockAt() before placing a plant.

import { G, smooth, rng } from './biomes.js';

export const FALL = 1.3;          // how far the lip stands above the pool's water (world units)
const SHELF = 0.3;                // the shelf's top above the head pool's water
const FACE = 0.35;                // the face's width from the pool's edge to the shelf's top (nearly sheer)
const ARC0 = 70 * Math.PI / 180;  // the horseshoe: full height this far either side of straight upslope...
const ARC1 = 112 * Math.PI / 180; // ...down to nothing here (the outlet's side is open)
const OUT0 = 2.6, OUT1 = 4.6;     // past the pool's edge the shelf runs this far, then eases into the hillside
const HEAD_R = 1.0;               // the head pool's radius, its middle this far past the pool's edge (r + HEAD_AT)
const HEAD_AT = 1.7, HEAD_D = 0.32;
const LIP_AT = 0.2, NOTCH = 0.7, NOTCH_D = 0.12;   // the lip's place past the pool's edge, the notch's half width, its water
const SCOUR = 0.35, SCOUR_R = 1.7; // the plunge pool: this much deeper right under the fall, easing out over this far
const SILL = 0.3, SILL_D = 0.06;  // the pool's outlet: a rock sill this far either way across the rim, its middle this far under the pool's water
const BANK_S = [2, 45];           // boulders along the banks: from this far down the river (past the bowl) to this far
const BOX = 4;                    // lookup buckets (world units)

export class Geology {
  // world: biomes.js World (its river, tracks, lake and yard)
  constructor(world) {
    const R = world.river, S = R.spring, P = R.pts, n = P.length;
    this.world = world;
    this.on = !!S && n > 2;
    this.boulders = [];
    if (!this.on) { this.x0 = this.x1 = this.z0 = this.z1 = 0; return; }
    const k6 = Math.min(6, n - 1);
    let dx = P[k6][0] - P[0][0], dz = P[k6][1] - P[0][1];
    const dl = Math.hypot(dx, dz) || 1;
    dx /= dl; dz /= dl;
    this.sx = S.x; this.sz = S.z; this.r = S.r; this.ws = S.ws;
    this.ux = -dx; this.uz = -dz;                      // straight upslope from the pool (away from the outlet)
    this.hws = S.ws + FALL;                             // the head pool's water
    this.top = this.hws + SHELF;                        // the shelf's top
    const r = S.r;
    this.hx = S.x + this.ux * (r + HEAD_AT); this.hz = S.z + this.uz * (r + HEAD_AT);
    this.lx = S.x + this.ux * (r + LIP_AT); this.lz = S.z + this.uz * (r + LIP_AT);
    this.fx = S.x + this.ux * (r - 0.55); this.fz = S.z + this.uz * (r - 0.55);   // where the falling water lands
    // the outlet: where the river's course crosses the pool's rim, a sill of rock holds the pool full (the stream
    // steps down off it: the first step of a step-pool channel, made of its biggest stones)
    let k = 1;
    while (k < n - 1 && Math.hypot(P[k][0] - S.x, P[k][1] - S.z) < r) k++;
    const da = Math.hypot(P[k - 1][0] - S.x, P[k - 1][1] - S.z), db = Math.hypot(P[k][0] - S.x, P[k][1] - S.z);
    const ft = db > da ? Math.min(1, Math.max(0, (r - da) / (db - da))) : 1;
    this.ox = P[k - 1][0] + (P[k][0] - P[k - 1][0]) * ft; this.oz = P[k - 1][1] + (P[k][1] - P[k - 1][1]) * ft;
    let tx = P[k][0] - P[k - 1][0], tz = P[k][1] - P[k - 1][1];
    const tl = Math.hypot(tx, tz) || 1;
    this.tx = tx / tl; this.tz = tz / tl; this.ohw = R.hw[k] + 0.8;
    // what Lane N draws the fall from: the lip, where it lands, how far it drops, the water at the top and the bottom
    this.fall = { lip: [this.lx, this.lz], foot: [this.fx, this.fz], head: [this.hx, this.hz, HEAD_R], drop: FALL, top: this.hws, bottom: S.ws, dir: [dx, dz], width: NOTCH * 2 };
    this.placeBoulders(world, R, S);
    // the box everything here lies in (chunks.js skips the rest of the map)
    let x0 = S.x - r - OUT1 - 1, x1 = S.x + r + OUT1 + 1, z0 = S.z - r - OUT1 - 1, z1 = S.z + r + OUT1 + 1;
    for (const b of this.boulders) { x0 = Math.min(x0, b.x - b.r); x1 = Math.max(x1, b.x + b.r); z0 = Math.min(z0, b.z - b.r); z1 = Math.max(z1, b.z + b.r); }
    this.x0 = x0; this.x1 = x1; this.z0 = z0; this.z1 = z1;
    // buckets for the boulders
    this.bx0 = Math.floor(x0 / BOX); this.bz0 = Math.floor(z0 / BOX);
    this.bnx = Math.floor(x1 / BOX) - this.bx0 + 1; this.bnz = Math.floor(z1 / BOX) - this.bz0 + 1;
    this.buckets = Array.from({ length: this.bnx * this.bnz }, () => []);
    for (const b of this.boulders) {
      const i0 = Math.floor((b.x - b.r) / BOX) - this.bx0, i1 = Math.floor((b.x + b.r) / BOX) - this.bx0;
      const j0 = Math.floor((b.z - b.r) / BOX) - this.bz0, j1 = Math.floor((b.z + b.r) / BOX) - this.bz0;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) this.buckets[j * this.bnx + i].push(b);
    }
  }

  // may a boulder sit at (x, z) with radius rb? (clear of the yard, the tracks, the lake, the channel and the others)
  clear(W, x, z, rb, wet) {
    const m = W.map;
    if (x < m.x0 + 3 || x > m.x1 - 3 || z < m.z0 + 3 || z > m.z1 - 3) return false;
    if (Math.max(Math.abs(x), Math.abs(z)) < W.yard + 7 + rb) return false;
    if (W.trackNear(x, z, rb + 1.5) > 0.02) return false;
    if (W.lakeAt(x, z) < 1.2) return false;
    const rv = W.riverAt(x, z);
    if (!wet && rv.d < rv.hw + 0.15 + rb * 0.4) return false;
    if (wet && rv.d < rv.hw - 0.35) return false;
    for (const b of this.boulders) if (Math.hypot(b.x - x, b.z - z) < b.r + rb + 0.15) return false;
    return true;
  }

  placeBoulders(W, R, S) {
    const rnd = rng(W.seed, 'boulders'), P = R.pts, n = P.length, r = S.r, o = {};
    const add = (x, z, rb, wet) => {
      if (!this.clear(W, x, z, rb, wet)) return;
      const hb = rb * (0.6 + rnd() * 0.3);
      // (squashed a little along a random way, so no two look alike)
      const a = rnd() * Math.PI, sq = 0.75 + rnd() * 0.25;
      this.boulders.push({ x, z, r: rb, hb, ca: Math.cos(a), sa: Math.sin(a), sq, h0: W.sample(x, z, o, 0, true).h - rb * 0.15 });
    };
    // talus at the foot of the bowl's two flanks (never in the fall's line)
    for (const side of [-1, 1]) {
      const cnt = 2 + ((rnd() * 2) | 0);
      for (let q = 0; q < cnt; q++) {
        const ang = side * (ARC0 + 0.05 + rnd() * (ARC1 - ARC0 - 0.05)), rho = r + 0.1 + rnd() * 0.7;
        const c = Math.cos(ang), s = Math.sin(ang);
        const ex = this.ux * c - this.uz * s, ez = this.ux * s + this.uz * c;
        add(S.x + ex * rho, S.z + ez * rho, 0.5 + rnd() * 0.35, true);
      }
    }
    // the banks: a boulder every unit or two each side, biggest by the pool, smaller downstream (and fewer)
    const nb = Math.min(n - 2, BANK_S[1]);
    for (const side of [-1, 1]) {
      let k = Math.max(1, Math.round(r + BANK_S[0])) + rnd() * 1.5;
      while (k < nb) {
        const kk = k | 0, f = k / BANK_S[1];
        const tx = P[kk + 1][0] - P[kk - 1][0], tz = P[kk + 1][1] - P[kk - 1][1], tl = Math.hypot(tx, tz) || 1;
        const nx = -tz / tl * side, nz = tx / tl * side, hw = R.hw[kk];
        const rb = (1.0 - 0.5 * f) * (0.7 + rnd() * 0.5);
        const off = hw + 0.25 + rb * 0.55 + rnd() * rnd() * 2.6;
        add(P[kk][0] + nx * off, P[kk][1] + nz * off, rb, false);
        // now and then a small one at the water's edge (a step in the bed's side)
        if (rnd() < 0.22) { const rs = 0.3 + rnd() * 0.15; add(P[kk][0] + nx * (hw - 0.05), P[kk][1] + nz * (hw - 0.05), rs, true); }
        k += 1.1 + rnd() * 1.6 + f * 1.8;
      }
    }
  }

  // inside the box?
  near(x, z) { return this.on && x >= this.x0 && x <= this.x1 && z >= this.z0 && z <= this.z1; }

  // The ground at (x, z) from the ground as laid there (base): out.h the height, out.rock true where it is bare rock
  // (its rock's top at the surface), out.ws the water's surface where this sets one (else NaN), out.g the kind on top
  // (-1: leave it as it was). Returns out.
  apply(x, z, base, out) {
    out.h = base; out.rock = false; out.ws = NaN; out.g = -1;
    if (!this.near(x, z)) return out;
    let h = base;
    const ox = x - this.sx, oz = z - this.sz, r = this.r, rr = ox * ox + oz * oz, far = r + OUT1 + 0.5;
    if (rr < far * far) {
      const rho = Math.sqrt(rr);
      // the horseshoe: how far round from straight upslope (1 in the middle, 0 on the outlet's side)
      const cs = rho > 1e-6 ? (ox * this.ux + oz * this.uz) / rho : 1;
      const ang = Math.acos(cs < -1 ? -1 : cs > 1 ? 1 : cs);
      const arc = 1 - smooth((ang - ARC0) / (ARC1 - ARC0));
      if (arc > 0) {
        // the profile across it: the face up from the pool's edge, the shelf, then down into the hillside
        const e = rho - (r - 0.1);
        const up = smooth(e / FACE), down = 1 - smooth((rho - r - OUT0) / (OUT1 - OUT0));
        const prof = base + (this.top - base) * up * down * arc;
        if (prof > h + 0.01) { h = prof; out.rock = true; }
        else if (up * down * arc > 0.5 && rho > r - 0.1) out.rock = true;   // (where the hill stands higher: still its rock)
      }
      // the pool's own water round it (as biomes.js has it), set here so the head pool's does not blur down the face
      if (rho < r + 4) out.ws = this.ws;
      // the sill across the outlet (lowest in the middle, where the water goes over)
      const al = (x - this.ox) * this.tx + (z - this.oz) * this.tz, cr = Math.abs((x - this.ox) * this.tz - (z - this.oz) * this.tx);
      if (al > -SILL && al < SILL && cr < this.ohw) {
        const q = cr / this.ohw, sill = this.ws - SILL_D + 0.07 * q * q;
        const a = smooth((1 - Math.abs(al) / SILL) * 2.5);
        const v = h + (sill - h) * a;
        if (v > h + 0.005) { h = v; out.rock = true; }
      }
      // the plunge pool, scoured deeper under the fall
      if (rho < r) {
        const df = Math.sqrt((x - this.fx) * (x - this.fx) + (z - this.fz) * (z - this.fz));
        if (df < SCOUR_R) { h -= SCOUR * (1 - (df / SCOUR_R) * (df / SCOUR_R)); out.g = G.GRAVEL; }
      }
      // the head pool on the shelf, and the notch from it to the lip
      const dh = Math.sqrt((x - this.hx) * (x - this.hx) + (z - this.hz) * (z - this.hz));
      if (dh < HEAD_R + 0.2) {
        const t = dh / HEAD_R, bed = t < 1 ? this.hws - HEAD_D * (1 - t * t) : this.hws + (dh - HEAD_R) * 2;
        if (bed < h) { h = bed; out.rock = true; }
        if (t < 1) out.ws = this.hws;
      }
      // (the notch: a capsule from the head pool's middle to the lip)
      const vx = this.lx - this.hx, vz = this.lz - this.hz, vl = vx * vx + vz * vz;
      const s0 = ((x - this.hx) * vx + (z - this.hz) * vz) / vl, s = s0 < 0 ? 0 : s0 > 1 ? 1 : s0;
      const dn = Math.sqrt((x - this.hx - vx * s) * (x - this.hx - vx * s) + (z - this.hz - vz * s) * (z - this.hz - vz * s));
      if (dn < NOTCH + 0.2) {
        const bed = this.hws - NOTCH_D + Math.max(0, dn - NOTCH) * 0.8;
        if (bed < h) { h = bed; out.rock = true; }
        if (dn < NOTCH && s0 < 1 && h < this.hws) out.ws = this.hws;   // (none past the lip: it falls)
      }
    }
    // the boulders
    const i = Math.floor(x / BOX) - this.bx0, j = Math.floor(z / BOX) - this.bz0;
    if (i >= 0 && j >= 0 && i < this.bnx && j < this.bnz) {
      for (const b of this.buckets[j * this.bnx + i]) {
        const dx = x - b.x, dz = z - b.z;
        const a = dx * b.ca + dz * b.sa, c = (-dx * b.sa + dz * b.ca) / b.sq;
        const d2 = (a * a + c * c) / (b.r * b.r);
        if (d2 >= 1) continue;
        const top = b.h0 + b.hb * Math.sqrt(1 - d2);
        if (top > h) { h = top; out.rock = true; }
      }
    }
    if (out.rock) out.g = G.ROCK;
    out.h = h;
    return out;
  }

  // is (x, z) on bare rock this makes (the shelf, its face, a boulder)? For Lane N's plants and animals: none on it.
  rockAt(x, z, base) {
    if (!this.near(x, z)) return false;
    return this.apply(x, z, base ?? this.world.sample(x, z, this._o || (this._o = {}), 0, true).h, this._a || (this._a = {})).rock;
  }
}
