// Row 70 (Lane W part): the terrain query for route planning. One place that answers "what is the ground like here,
// and what does it cost this machine to drive over it", for the sandbox and the whole Nature Preserve alike: inside
// the sim window from the live fine cells (what was just dug, poured or flooded), beyond it from the chunk store's
// coarse grid. Lane C's planners (travel.js, nav.js, foreman.js) read it; Lane V's machine limits can replace the
// mover numbers below (moverOf) as row 49 lands.
//
// Every sand has one: sand.ground (sim.js makes it; preserve.js adds the big map, its tracks and its plants).
//   at(x, z, out?, e?)     the ground at a point, filled into out (no new object when out is given):
//       on      on the playable ground (inside the sandbox's walls; inside the preserve's bounds)
//       fine    from the live sim window (else the coarse grid)
//       h       height of the ground; slope: rise over run (sx, sz: its two parts), measured e units each way (0.6)
//       kind    kind of ground on top (materials.js GROUND: 0 sand, 1 soil, 2 gravel, 3 clay, 4 snow, 5 mud, 6 rock,
//               7 red, 8 grass); under: the kind below it
//       water   depth of water standing or running there; wet: moisture 0 dry .. 1 soaked (standing water counts 1)
//       pack    0 loose .. 255 rolled hard (128 undisturbed)
//       firm    how little it gives under a load, grip: how well a wheel holds, 0..1 (materials.js feelOf)
//       state   'dry', 'damp', 'flooded', or soaked by kind: 'soupy' sand, 'mud' soil (and mud), 'slick' clay, 'slush'
//               snow, 'soaked' gravel, rock and grass (row 71)
//       road    1 on a dirt track or its turning pad, 2 in the yard (preserve), 0 elsewhere
//       obstacle 0 clear, 1 a tree (a way round is nicer), 2 a boulder (no way through)
//   moverOf(m)             a machine's driving numbers: { kind, tracked, skid, halfW, halfL, maxSlope, maxWade, plow }
//   cost(x, z, mv)         what a unit of driving there costs mv: 1 on firm level ground, more for slope, water, soft or
//                          slippery ground and trees, less on a track; Infinity where mv cannot go
//   fillGrid(x0, z0, nx, nz, cell, mv, out?)  a coarse grid of the same, cell centres from (x0, z0): out.cost, kind,
//                          slope, water, wet, firm (Float32Array / Uint8Array, reused when out is passed back)
//   line(x0, z0, x1, z1, mv, step?)  driving straight from one point to the other: { cost, blocked: {x, z} | null }
// Values are read live at the call: a planner that wants them fixed for one plan keeps its own copy (fillGrid).
import { GROUND, feelOf } from './materials.js';

export const SAND = 0, SOIL = 1, GRAVEL = 2, CLAY = 3, SNOW = 4, MUD = 5, ROCK = 6, RED = 7, GRASS = 8;
const TREES = ['bigtree', 'pine', 'leafy', 'palm', 'snowpine', 'cactus'];
const BUCKET = 4;           // world units a side of the plants' lookup cells
const TREE_R = 1.2;         // how near a tree's trunk counts as the tree
const STEEP_TRACK = 0.62, STEEP_SKID = 0.5, STEEP_WHEEL = 0.45;   // rise over run: about 32, 27 and 24 degrees
const WADE_TRACK = 0.35, WADE_WHEEL = 0.25;                       // water deeper than this is out

// Row 71: how fast each kind of machine still goes on flat soaked ground, against dry soil ('soupy' sand, 'mud' soil
// and mud, 'slick' clay), from the play lane's grip numbers (ride.js Heft, lane/play 397822f; tracks the middle of
// their spread). A route over it costs 1 over that, so a wheeled truck pays about 1.5 for mud and a dozer about 1.2.
// (The slopes each one stalls on are the crew lane's no-go in nav.js; the slope term in cost stays as a soft extra.)
const WET_SPEED = {
  //       tracks skid  pickup roller loader wheels
  soupy: [0.85, 0.72, 0.78, 0.61, 0.67, 0.69],
  mud:   [0.83, 0.68, 0.74, 0.56, 0.62, 0.64],
  slick: [0.90, 0.86, 0.88, 0.80, 0.83, 0.85],
};
const wetClass = (kind, tracked, skid) => tracked ? 0 : skid ? 1 : kind === 'pickup' ? 2 : kind === 'roller' ? 3 : kind === 'loader' || kind === 'mixer' ? 4 : 5;

// a machine's numbers for driving: Lane V's machine limits (m.limits.climb, .wade; row 49) when set, else by steering
export function moverOf(m) {
  const S = (m && m.spec) || {}, hs = (m && m.halfSize) || S.halfSize || { x: 1, z: 1.5 };
  const L = (m && m.limits) || S.limits || null;   // Lane V's per-machine limits (row 49): climb, wade
  const tracked = S.steer === 'track' || (!S.steer && m && m.kind === 'excavator'), skid = S.steer === 'skid';
  return {
    kind: m ? m.kind : '', tracked, skid, halfW: hs.x, halfL: hs.z,
    maxSlope: L && L.climb > 0 ? L.climb : tracked ? STEEP_TRACK : skid ? STEEP_SKID : STEEP_WHEEL,
    maxWade: L && L.wade > 0 ? L.wade : tracked ? WADE_TRACK : WADE_WHEEL,
    plow: !!m && m.kind === 'snowplow',
    wetClass: wetClass(m ? m.kind : '', tracked, skid),
  };
}

export class GroundQuery {
  constructor(sand) {
    this.sand = sand;
    this.store = null; this.flora = null; this.bound = 0; this.yard = 0;
    this.track = null; this.tx0 = 0; this.tz0 = 0; this.tnx = 0; this.tnz = 0;
    this.plants = null;   // the plants' lookup (built on first use)
    this._g = {}; this._f = {};
  }

  // the preserve's big map (preserve.js): the chunk store, its plants, the bounds the machines keep to, the yard
  world({ store, flora, bound, yard }) {
    this.store = store; this.flora = flora || null; this.bound = bound || 0; this.yard = yard || 0;
    this.plants = null;
    // the dirt tracks and their turning pads, as 1 unit cells over the map
    const w = store.world || {}, T = w.tracks || [];
    // Tracks still belong to the central basin. Remote sites reuse this read-only lookup.
    const reach=Math.min(bound,104);
    const x0 = Math.floor(-reach - 2), z0 = Math.floor(-reach - 2), nx = Math.ceil(2 * reach + 4), nz = nx;
    this.tx0 = x0; this.tz0 = z0; this.tnx = nx; this.tnz = nz;
    const tr = this.track = new Uint8Array(nx * nz);
    const stamp = (x, z, r) => {
      const i0 = Math.max(0, Math.floor(x - r - x0)), i1 = Math.min(nx - 1, Math.floor(x + r - x0));
      const j0 = Math.max(0, Math.floor(z - r - z0)), j1 = Math.min(nz - 1, Math.floor(z + r - z0));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const cx = x0 + i + 0.5 - x, cz = z0 + j + 0.5 - z;
        if (cx * cx + cz * cz <= r * r) tr[j * nx + i] = 1;
      }
    };
    for (const t of T) { for (const p of t.pts) stamp(p[0], p[1], 2.2); if (t.end) stamp(t.end[0], t.end[1], 4.6); }
  }

  // the plants that stand in the way: boulders and trees, in BUCKET cells (each entry: kind, index)
  buildPlants() {
    const F = this.flora && this.flora.kinds;
    const P = this.plants = new Map();
    if (!F) return P;
    const add = (name, hard) => {
      const it = F[name] && F[name].items;
      if (!it) return;
      for (let q = 0; q < it.n; q++) {
        const key = Math.floor(it.x[q] / BUCKET) * 65536 + Math.floor(it.z[q] / BUCKET);
        let L = P.get(key);
        if (!L) P.set(key, L = []);
        L.push(it, q, hard);
      }
    };
    add('boulder', 2);
    for (const k of TREES) add(k, 1);
    return P;
  }
  // 0 clear, 1 a tree, 2 a boulder at (x, z)
  obstacleAt(x, z) {
    if (!this.flora) return 0;
    const P = this.plants || this.buildPlants();
    let best = 0;
    const bx = Math.floor(x / BUCKET), bz = Math.floor(z / BUCKET);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const L = P.get((bx + a) * 65536 + (bz + b));
      if (!L) continue;
      for (let q = 0; q < L.length; q += 3) {
        const it = L[q], i = L[q + 1], hard = L[q + 2];
        if (hard <= best || !it.alive[i]) continue;
        const r = hard === 2 ? 0.7 + it.s[i] * 0.6 : TREE_R, dx = it.x[i] - x, dz = it.z[i] - z;
        if (dx * dx + dz * dz < r * r) best = hard;
      }
    }
    return best;
  }

  roadAt(x, z) {
    if (this.yard && Math.abs(x) < this.yard - 1 && Math.abs(z) < this.yard - 1) return 2;
    const T = this.track;
    if (!T) return 0;
    const i = Math.floor(x - this.tx0), j = Math.floor(z - this.tz0);
    return i >= 0 && j >= 0 && i < this.tnx && j < this.tnz ? T[j * this.tnx + i] : 0;
  }

  at(x, z, out = {}, e = 0.6) {
    const s = this.sand, st = this.store;
    out.on = st ? Math.abs(x) < this.bound && Math.abs(z) < this.bound : s.inside(x, z, 0.3);
    const fine = out.fine = s.inside(x, z, 0.2);
    out.h = s.heightAt(x, z);
    const sx = (s.heightAt(x + e, z) - s.heightAt(x - e, z)) / (2 * e), sz = (s.heightAt(x, z + e) - s.heightAt(x, z - e)) / (2 * e);
    out.sx = sx; out.sz = sz; out.slope = Math.sqrt(sx * sx + sz * sz);
    let kind, under, wet, water, pack;
    if (fine || !st) {
      const k = s.cellAt(x, z);
      if (k < 0) { kind = 0; under = 0; wet = 0; water = 0; pack = 128; }
      else {
        kind = s.mat[k]; under = s.under[k]; water = s.sample(s.w, x, z); pack = s.pack[k];
        wet = s.w[k] > 0.02 ? 1 : s.m[k];
      }
    } else {
      const local = st.regionAt(x,z), c = local.cellOf(x, z);
      kind = local.K[c]; under = local.U[c]; wet = local.M[c] / 255; water = st.waterAt(x, z); pack = local.P[c];
      if (water > 0.02) wet = 1;
    }
    out.kind = kind; out.under = under; out.water = water; out.wet = wet; out.pack = pack;
    feelOf(kind, wet, pack, out);
    if (water > 0.1) out.state = 'flooded';   // else feelOf's: dry, damp, or the kind's own soaked word (soupy, mud, slick, slush, soaked)
    out.road = st ? this.roadAt(x, z) : 0;
    out.obstacle = this.obstacleAt(x, z);
    return out;
  }

  // what a unit of driving at (x, z) costs mover mv (moverOf): Infinity where it cannot go
  cost(x, z, mv, g = this.at(x, z, this._g)) {
    if (!g.on || g.obstacle === 2 || g.slope > mv.maxSlope || g.water > mv.maxWade) return Infinity;
    let c = 1 + g.slope * g.slope * (mv.tracked ? 10 : 16);
    if (g.water > 0.03) c += 1.5 + g.water * 12;
    const ws = WET_SPEED[g.state];
    if (ws) c += 1 / ws[mv.wetClass ?? wetClass(mv.kind, mv.tracked, mv.skid)] - 1;   // soaked: the flat slowdown (row 71)
    else {
      const soft = 0.5 - g.firm;
      if (soft > 0) c += soft * (mv.tracked ? 1 : 5);
      const slip = 0.75 - g.grip;
      if (slip > 0 && !mv.tracked) c += slip * 4;
    }
    if (!mv.tracked) c += g.slope * (1 - g.grip) * 8;   // (row 71: a slick slope is worse than a slick flat)
    if (g.kind === SNOW && !mv.tracked && !mv.plow) c += 0.8;
    if (g.obstacle === 1) c += mv.tracked ? 2 : 4;
    if (g.road) c *= g.road === 2 ? 0.45 : 0.4;
    return c;
  }

  fillGrid(x0, z0, nx, nz, cell, mv, out = {}) {
    const N = nx * nz;
    if (!out.cost || out.cost.length !== N) {
      out.cost = new Float32Array(N); out.slope = new Float32Array(N); out.water = new Float32Array(N);
      out.wet = new Float32Array(N); out.firm = new Float32Array(N); out.kind = new Uint8Array(N);
    }
    out.x0 = x0; out.z0 = z0; out.nx = nx; out.nz = nz; out.cell = cell;
    const g = this._f, e = Math.max(0.6, cell / 2);
    for (let j = 0, k = 0; j < nz; j++) for (let i = 0; i < nx; i++, k++) {
      this.at(x0 + (i + 0.5) * cell, z0 + (j + 0.5) * cell, g, e);
      out.cost[k] = this.cost(0, 0, mv, g);
      out.slope[k] = g.slope; out.water[k] = g.water; out.wet[k] = g.wet; out.firm[k] = g.firm; out.kind[k] = g.kind;
    }
    return out;
  }

  line(x0, z0, x1, z1, mv, step = 0.5) {
    const L = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.ceil(L / step)), d = L / n;
    let cost = 0;
    for (let q = 0; q <= n; q++) {
      const t = q / n, x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
      const c = this.cost(x, z, mv);
      if (c === Infinity) return { cost: Infinity, blocked: { x, z } };
      cost += c * (q === 0 || q === n ? d / 2 : d);
    }
    return { cost, blocked: null };
  }
}
