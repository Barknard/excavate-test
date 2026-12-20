// The Nature Preserve, stage 4: long drives across the big map.
//
//  planning   a search over the whole map in 1 unit cells (A*, eight ways out of each cell), run a slice a frame so a
//             long plan never makes a frame hitch. Dirt tracks, their turning pads and the yard are cheap; meadow
//             costs more; slopes cost more the steeper they are; water costs a lot and deep water, cliffs, rock walls,
//             boulders and machines standing about are out (their own body circles, contact.js feet, widened by the
//             driver's half width, with a little extra cost beside them). The cell path is smoothed (never into a cell
//             that is out) and laid out again as points one unit apart; points close to something parked are "tight".
//  driving    the machine follows the path with its own steering (vehicles.js driveStep, or the excavator's own
//             drive): a "carrot" a few units ahead along the path is its goal, moved every frame. Bumps, giving
//             way, pulling aside and detours all stay the machines' own. Pushed off the path, stuck a while or stopped
//             by something standing on the way: plan again from where it is, round what stopped it (a few times), else
//             stop calmly. A truck whose path starts tight (its row in the yard) first lets its own turning planner
//             (vehicles.js routeSearch) get it out to where the path opens up, then the carrot takes over.
//  following  the convoy (convoy.js) uses the same driving along a trail the leader leaves behind it, with a point
//             on the trail it may not drive past (it waits there, standing, until the leader moves on). Stuck on the
//             trail a while: a planned way round to a point a little further on, then back on the trail.
//  the ground each area gives the machines (areaFeel): mud is slippery (wheels spin, turns are slow, dark clods
//             fly), snow is slow, loose sand bogs heavy trucks a little. From GROUND's grip and firmness numbers,
//             gentle, never to a stop. Only in the preserve; the sandbox is unchanged.
//
// API (preserve.js makes one): new Travel({ sand, store, fleet, flora })
//   go(m, x, z, { then, map })  drive m there (then(m, ok) once it is there, or gave up)
//   follow(m, trail, limit, ahead, from)  drive m along trail ({ x: [], z: [], s: [] }) up to limit() (convoy.js)
//   progress(m)                 how far along its trail a follower is
//   stop(m)  driving(m)  update(dt) -> busy

import { MAP_X0, MAP_Z0, MAP_X1, MAP_Z1, WATER, YARD } from './chunks.js';
import { settled, feet } from './contact.js';

const NX = MAP_X1 - MAP_X0, NZ = MAP_Z1 - MAP_Z0, NC = NX * NZ;   // 1 unit cells
const SLICE = 1200;            // search steps a frame (all plans together)
const MAX_EXP = 60000;         // a plan gives up past this many (it takes the best part way)
const STEEP = 0.62;            // steeper than this (rise over run) no machine drives
const DEEP = 0.3;              // deeper water than this is out (the fords are about 0.1)
const TRACK_C = 0.35, YARD_C = 0.45;
const SQ2 = Math.SQRT2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const wrap = (a) => { a = (a + Math.PI) % (Math.PI * 2); return a < 0 ? a + Math.PI : a - Math.PI; };

class Heap {
  constructor(n) { this.k = new Int32Array(n); this.f = new Float32Array(n); this.n = 0; }
  push(k, f) {
    let i = this.n++;
    while (i > 0) { const p = (i - 1) >> 1; if (this.f[p] <= f) break; this.k[i] = this.k[p]; this.f[i] = this.f[p]; i = p; }
    this.k[i] = k; this.f[i] = f;
  }
  pop() {
    const top = this.k[0], n = --this.n;
    if (n > 0) {
      const lk = this.k[n], lf = this.f[n];
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && this.f[c + 1] < this.f[c]) c++;
        if (this.f[c] >= lf) break;
        this.k[i] = this.k[c]; this.f[i] = this.f[c]; i = c;
      }
      this.k[i] = lk; this.f[i] = lf;
    }
    return top;
  }
}

export class Travel {
  constructor({ sand, store, fleet, flora }) {
    this.sand = sand; this.store = store; this.fleet = fleet; this.flora = flora;
    this.lim = (sand.bound ?? 78) - 3;
    // the tracks, their pads and the yard, as cheap cells
    this.track = new Uint8Array(NC);
    const T = store.world.tracks || [];
    for (const t of T) {
      for (const [x, z] of t.pts) this.stamp(x, z, 2.2, 1);
      this.stamp(t.end[0], t.end[1], 4.6, 2);
    }
    // per plan: each cell's cost (0: not yet worked out), the extra things in the way, the search itself
    this.raw = new Float32Array(NC); this.rawStamp = new Uint32Array(NC);
    this.eff = new Float32Array(NC); this.effStamp = new Uint32Array(NC);
    this.obs = new Float32Array(NC); this.obsList = [];
    this.g = new Float32Array(NC); this.from = new Int32Array(NC); this.seen = new Uint32Array(NC);
    this.heap = new Heap(Math.min(NC * 2,MAX_EXP * 8));
    this.ep = 1;
    this.recs = new Map();
    this.budget = SLICE;
    this.seq = 0;
    this.stats = { plans: 0, exp: 0, maxExp: 0, fails: 0, replans: 0 };
  }

  stamp(x, z, r, v) {
    const i0 = Math.max(0, Math.floor(x - r - MAP_X0)), i1 = Math.min(NX - 1, Math.floor(x + r - MAP_X0));
    const j0 = Math.max(0, Math.floor(z - r - MAP_Z0)), j1 = Math.min(NZ - 1, Math.floor(z + r - MAP_Z0));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const cx = MAP_X0 + i + 0.5, cz = MAP_Z0 + j + 0.5;
      if ((cx - x) ** 2 + (cz - z) ** 2 <= r * r) this.track[j * NX + i] = Math.max(this.track[j * NX + i], v);
    }
  }

  // ---------------- the ground ----------------
  height(x, z) { return this.sand.heightAt(x, z); }   // the window's real ground, else the coarse grid
  water(x, z) { const s = this.sand; return s.inside(x, z) ? s.sample(s.w, x, z) : this.store.waterAt(x, z); }

  // one cell's own cost per unit (Infinity: no way), worked out once a plan
  rawCost(k) {
    if (this.rawStamp[k] === this.ep) return this.raw[k];
    this.rawStamp[k] = this.ep;
    const i = k % NX, j = (k / NX) | 0, x = MAP_X0 + i + 0.5, z = MAP_Z0 + j + 0.5;
    let c;
    if (Math.abs(x) > this.lim || Math.abs(z) > this.lim) c = Infinity;
    else {
      const hx = (this.height(x + 0.8, z) - this.height(x - 0.8, z)) / 1.6, hz = (this.height(x, z + 0.8) - this.height(x, z - 0.8)) / 1.6;
      const gr = Math.hypot(hx, hz), w = this.water(x, z);
      if (gr > STEEP || w > DEEP) c = Infinity;
      else {
        c = 1 + gr * gr * 14 + (w > 0.03 ? 1.5 + w * 12 : 0);
        const t = this.track[k];
        if (t) c *= TRACK_C;
        else if (Math.max(Math.abs(x), Math.abs(z)) < YARD - 1) c *= YARD_C;
      }
    }
    this.raw[k] = c;
    return c;
  }
  // with room round it: a cell next to one that is out is out too, and one two away costs a little more
  cost(k) {
    if (this.effStamp[k] === this.ep) return this.eff[k];
    this.effStamp[k] = this.ep;
    let c = this.rawCost(k) + this.obs[k];
    const x=MAP_X0+k%NX+.5,z=MAP_Z0+Math.floor(k/NX)+.5;
    // Outer forests are queried only where the search actually goes.
    if(c<Infinity && (Math.abs(x)>98 || z< -82 || z>98)){
      const plant=this.sand.ground.obstacleAt(x,z);
      if(plant)c+=plant===2||this.spareTrees?Infinity:2.5;
    }
    if (c < Infinity) {
      const i = k % NX, j = (k / NX) | 0;
      let near = 0;
      for (let dj = -2; dj <= 2 && c < Infinity; dj++) for (let di = -2; di <= 2; di++) {
        if (!di && !dj) continue;
        const ii = i + di, jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= NX || jj >= NZ) { near = Math.max(near, 1); continue; }
        const q = jj * NX + ii, r = this.rawCost(q);
        if (r === Infinity) {
          if (Math.abs(di) <= 1 && Math.abs(dj) <= 1) { c = Infinity; break; }
          near = 1;
        }
      }
      if (c < Infinity && near) c += 1.2;
    }
    this.eff[k] = c;
    return c;
  }

  // the things standing on the map this plan: boulders, standing machines (not m), the crane's footing, logs and rocks
  markObstacles(m, learned) {
    for (const k of this.obsList) this.obs[k] = 0;
    this.obsList.length = 0;
    const add = (x, z, r, v) => {
      const i0 = Math.max(0, Math.floor(x - r - MAP_X0)), i1 = Math.min(NX - 1, Math.floor(x + r - MAP_X0));
      const j0 = Math.max(0, Math.floor(z - r - MAP_Z0)), j1 = Math.min(NZ - 1, Math.floor(z + r - MAP_Z0));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const cx = MAP_X0 + i + 0.5, cz = MAP_Z0 + j + 0.5, d = Math.hypot(cx - x, cz - z);
        if (d > r) continue;
        const k = j * NX + i;
        if (!this.obs[k]) this.obsList.push(k);
        this.obs[k] = Math.max(this.obs[k], d < r * 0.6 ? v : v * 0.4);
      }
    };
    for(let x=-10;x<=10;x+=5)for(let z=-10;z<=-5;z++)add(x,z,.82,Infinity);
    for(let x=-10;x<=10;x++)add(x,-10,.82,Infinity);
    const F = this.flora && this.flora.kinds;
    if (F && F.boulder) { const it = F.boulder.items; for (let q = 0; q < it.n; q++) if (it.alive[q] && Math.abs(it.x[q])<=101 && it.z[q]>=-85 && it.z[q]<=101) add(it.x[q], it.z[q], 0.7 + it.s[q] * 0.6, Infinity); }
    const mr = m.radius || 1.8;
    const mw = Math.max(...feet(m).slice(0, m.nBody || 9).map((d) => Math.abs(d[2] || 0) + d[1])) + 0.25;   // the mover's half width and a little room
    // trees tip, but a way round is nicer; a machine too light for trees (the site pickup: spareTrees) only goes round
    const spare = this.spareTrees = !!(m.spareTrees || (m.spec && m.spec.spareTrees));
    for (const kd of ['bigtree', 'pine', 'leafy', 'palm', 'snowpine', 'cactus']) {
      const it = F && F[kd] && F[kd].items;
      if (it) for (let q = 0; q < it.n; q++) if (it.alive[q] && Math.abs(it.x[q])<=101 && it.z[q]>=-85 && it.z[q]<=101) { add(it.x[q], it.z[q], 1.2, 2.5); if (spare) add(it.x[q], it.z[q], 1.25, Infinity); }
    }
    for (const o of this.fleet) {
      if (o === m || !o.root) continue;
      if (o.kind !== 'crane' && (!settled(o) || this.recs.has(o))) continue;
      const p = o.root.position;
      if (o.kind === 'crane') { add(p.x, p.z, 2.2 + mr * 0.35, Infinity); continue; }
      // its body as circles along its length, and a bucket resting on the ground (contact.js feet: a parked truck is
      // long and thin, one big circle would close the yard rows)
      const h = o.heading || 0, sn = Math.sin(h), cs = Math.cos(h);
      for (const d of feet(o)) {
        const x = p.x + sn * d[0] + cs * (d[2] || 0), z = p.z + cs * d[0] - sn * (d[2] || 0);
        add(x, z, d[1] + mw, Infinity);
        add(x, z, d[1] + mw + 1.6, 2.5);   // and a little room beside it, when there is a choice
      }
    }
    const toys = this.fleet.props && this.fleet.props.toys;
    if (toys) for (const t of toys) if (t.st === 'out' && t.spec && t.spec.heavy) add(t.x, t.z, (t.spec.r || 0.5) + mr * 0.4, Infinity);
    // what stopped this trip before, a little wider each time (the yard rows are tight)
    if (learned) for (const q of learned) add(q.x, q.z, q.r + mw, Infinity);
    // round where it stands now nothing counts (it is already there: it only has to drive off)
    const sp = m.root.position, R0 = mr * 0.6 + 0.4;
    for (const k of this.obsList) {
      const x = MAP_X0 + (k % NX) + 0.5, z = MAP_Z0 + ((k / NX) | 0) + 0.5;
      if (Math.hypot(x - sp.x, z - sp.z) < R0) this.obs[k] = 0;
    }
  }

  // ---------------- the search ----------------
  // a generator: yields while it works, returns { x: [], z: [], s: [] } (points a unit apart) or null
  *search(m, gx, gz, learned) {
    this.ep++;
    if (this.ep > 0xfffffff0) { this.ep = 1; this.rawStamp.fill(0); this.effStamp.fill(0); this.seen.fill(0); }
    const ep = this.ep;
    this.markObstacles(m, learned);
    const p = m.root.position;
    const cell = (x, z) => clamp(Math.floor(z - MAP_Z0), 0, NZ - 1) * NX + clamp(Math.floor(x - MAP_X0), 0, NX - 1);
    const k0 = cell(p.x, p.z);
    let gk = cell(gx, gz);
    const sk = k0;
    // a goal on a cliff, in the lake or on a boulder: the nearest open cell to it
    if (this.cost(gk) === Infinity) {
      let best = -1, bd = Infinity;
      const gi = gk % NX, gj = (gk / NX) | 0;
      for (let r = 1; r <= 14 && best < 0; r++) {
        for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
          if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
          const ii = gi + di, jj = gj + dj;
          if (ii < 0 || jj < 0 || ii >= NX || jj >= NZ) continue;
          const q = jj * NX + ii;
          if (this.cost(q) === Infinity) continue;
          const d = di * di + dj * dj;
          if (d < bd) { bd = d; best = q; }
        }
        if (r % 4 === 0) yield null;
      }
      if (best < 0) return null;
      gk = best;
    }
    const tx = gk % NX, tz = (gk / NX) | 0;
    const H = this.heap;
    H.n = 0;
    const hw = Math.hypot(gx-p.x,gz-p.z)>125 ? 1.55 : .5;   // a little greedy: long plans stay quick, and the tracks still win
    const heur = (k) => { const dx = (k % NX) - tx, dz = ((k / NX) | 0) - tz; return Math.hypot(dx, dz) * hw; };
    this.g[sk] = 0; this.from[sk] = -1; this.seen[sk] = ep;
    H.push(sk, heur(sk));
    const closed = this.closed || (this.closed = new Uint32Array(NC));
    let exp = 0, found = false, best = sk, bh = heur(sk);
    const DI = [1, -1, 0, 0, 1, 1, -1, -1], DJ = [0, 0, 1, -1, 1, -1, 1, -1];
    while (H.n) {
      const k = H.pop();
      if (closed[k] === ep) continue;
      closed[k] = ep;
      if (k === gk) { found = true; break; }
      exp++;
      if (--this.budget <= 0) { yield null; }
      if (exp > MAX_EXP) break;
      const hk = heur(k);
      if (hk < bh) { bh = hk; best = k; }
      const i = k % NX, j = (k / NX) | 0, ck = k === sk ? Math.min(this.cost(k), 3) : this.cost(k);
      for (let d = 0; d < 8; d++) {
        const ii = i + DI[d], jj = j + DJ[d];
        if (ii < 0 || jj < 0 || ii >= NX || jj >= NZ) continue;
        const q = jj * NX + ii;
        if (closed[q] === ep) continue;
        const cq = this.cost(q);
        if (cq === Infinity) continue;
        if (d >= 4 && (this.cost(j * NX + ii) === Infinity || this.cost(jj * NX + i) === Infinity)) continue;   // no cutting corners
        const ng = this.g[k] + (d >= 4 ? SQ2 : 1) * (ck === Infinity ? cq : (ck + cq) * 0.5);
        if (this.seen[q] === ep && ng >= this.g[q]) continue;
        this.seen[q] = ep; this.g[q] = ng; this.from[q] = k;
        H.push(q, ng + heur(q));
      }
    }
    this.stats.plans++; this.stats.exp += exp; this.stats.maxExp = Math.max(this.stats.maxExp, exp);
    const end = found ? gk : best;
    if (!found) this.stats.fails++;
    if (end === sk) return null;
    // the cell path, start to end
    const cells = [];
    for (let k = end; k >= 0; k = this.from[k]) { cells.push(k); if (k === sk) break; }
    cells.reverse();
    const xs = [p.x], zs = [p.z];
    for (let q = 1; q < cells.length; q++) { xs.push(MAP_X0 + (cells[q] % NX) + 0.5); zs.push(MAP_Z0 + ((cells[q] / NX) | 0) + 0.5); }
    if (found) { const [ex, ez] = this.goalPoint(gx, gz, gk); xs[xs.length - 1] = ex; zs[zs.length - 1] = ez; }
    // smoothed, but never into a cell that is out (a narrow way between parked machines stays its own shape)
    const kOf = (x, z) => clamp(Math.floor(z - MAP_Z0), 0, NZ - 1) * NX + clamp(Math.floor(x - MAP_X0), 0, NX - 1);
    const out = (x, z) => this.cost(kOf(x, z)) === Infinity && kOf(x, z) !== k0;
    const P = resample(smoothLine(xs, zs, out), 1);
    // tight: something that is out within a couple of cells (steer() then aims closer, so it does not cut the corner)
    P.tight = P.s.map((_, i) => {
      const k = kOf(P.x[i], P.z[i]), ci = k % NX, cj = (k / NX) | 0;
      for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
        const ii = ci + di, jj = cj + dj;
        if (ii < 0 || jj < 0 || ii >= NX || jj >= NZ) continue;
        const q = jj * NX + ii;
        if (q !== k0 && this.obs[q] === Infinity) return 1;
      }
      return 0;
    });
    return P;
  }
  // the tapped point itself when it is open ground, else the open cell found for it
  goalPoint(gx, gz, gk) {
    const k = clamp(Math.floor(gz - MAP_Z0), 0, NZ - 1) * NX + clamp(Math.floor(gx - MAP_X0), 0, NX - 1);
    if (k === gk) return [clamp(gx, -this.lim, this.lim), clamp(gz, -this.lim, this.lim)];
    return [MAP_X0 + (gk % NX) + 0.5, MAP_Z0 + ((gk / NX) | 0) + 0.5];
  }

  // ---------------- driving ----------------
  driving(m) { return this.recs.has(m); }
  stop(m) {
    const r = this.recs.get(m);
    if (!r) return;
    this.recs.delete(m);
    this.release(r);
    r.phase = 'done';
  }
  // let go of a machine we are driving: it stops where it is
  release(r) {
    const m = r.m, st = r.step;
    m.aim = null;
    r.step = null;
    if (!st) return;
    if (m.steps) {
      if (m.steps.includes(st)) { st.hold = false; st.arrived = true; st.x = m.root.position.x; st.z = m.root.position.z; }
    } else if (m.drive === st) { m.drive = null; m.state = 'ready'; m.idle = 0; }
  }

  go(m, x, z, opts = {}) {
    if (!m || !m.root || m.kind === 'crane' || m.parked) return false;
    this.stop(m);
    if (m.cancelOrders) m.cancelOrders();
    // row 92: a child's own long drive (no `then`: homing and the crew's trips pass one) plans ahead of the others
    this.recs.set(m, { m, mode: 'trip', x, z, face:opts.face, finishLocal:opts.finishLocal, phase: 'wait', tries: 0, then: opts.then || null, stopped: false, t: 0, s: 0, kid: opts.kid ?? !opts.then, at: ++this.seq });
    m.idle = 0;
    return true;
  }

  // the convoy: drive along `trail` (the leader's way: { x, z, s }), never past limit(), keeping clear of ahead()
  follow(m, trail, limit, ahead, from = -1) {
    if (!m || !m.root || m.kind === 'crane' || m.parked) return false;
    this.stop(m);
    if (m.cancelOrders) m.cancelOrders();
    this.recs.set(m, { m, mode: 'follow', trail, limit, ahead, phase: 'wait', tries: 0, stopped: false, t: 0, s: from, best: Math.max(0, from), stall: 0 });
    m.idle = 0;
    return true;
  }
  // a convoy's leader eases off while the line behind it catches up (1: its own speed)
  pace(m, k) { const r = this.recs.get(m); if (r) r.pace = k; }
  // how far along its trail a follower is (-1: not following one)
  progress(m) {
    const r = this.recs.get(m);
    return r && r.mode === 'follow' && r.phase === 'go' ? r.s : -1;
  }

  // every frame (preserve.js), after the machines moved: true while any drive is under way
  update(dt) {
    this.budget = SLICE;
    let busy = false;
    // row 92 (Eddie: "quite a delay in a series of actions and commands"): the machine a child just sent plans first.
    // Searches share one set of arrays, so only one runs at a time; a crew or homing search under way when a child's
    // drive is waiting to plan is put back (it starts over after), instead of the child's machine waiting it out.
    const recs = [...this.recs.values()].sort((a, b) => (b.kid ? b.at : 0) - (a.kid ? a.at : 0));
    const S0 = this.searching;
    if (S0 && !S0.kid && S0.phase === 'plan' && recs.some((r) => r.kid && r !== S0 && (r.phase === 'plan' || (r.phase === 'wait' && r.mode === 'trip' && this.readyNow(r.m))))) {
      S0.search = null; S0.phase = 'wait'; this.searching = null; this.stats.yielded = (this.stats.yielded || 0) + 1;
    }
    for (const r of recs) {
      busy = true;
      r.t += dt;
      const m = r.m;
      if (r.phase === 'wait' && !this.getReady(r)) continue;
      if (r.phase === 'plan') {
        if (hasJob(m) || m.parked) { this.drop(r, false); continue; }
        // one search at a time: they share the search's arrays (g, from, seen, closed), so two searches taking turns
        // across frames would mix up each other's paths (a loop in `from`); the others wait their turn
        if (this.searching && this.searching !== r && this.recs.get(this.searching.m) === this.searching && this.searching.phase === 'plan') continue;
        this.searching = r;
        const st = r.search.next();
        if (!st.done) continue;
        this.searching = null;
        r.search = null;
        const path = st.value;
        if (!path || path.s[path.s.length - 1] < 0.6) { this.drop(r, this.near(r, 2.5)); continue; }
        r.path = path; r.s = 0; r.best = 0; r.stall = 0; r.fresh = true;
        r.phase = 'go';
        if (!this.installed(r)) this.install(r);
        if (r.phase !== 'go') continue;
      }
      if (r.phase === 'go') this.steer(r, dt);
    }
    return busy;
  }

  // awake and free to set off this frame (its plan would start now)
  readyNow(m) { return !m.parked && m.state !== 'asleep' && m.state !== 'sleeping' && m.state !== 'waking' && m.state !== 'stowing' && isFree(m); }
  // wake it, or have it put down what it was doing; then start the plan (trips) or the following
  getReady(r) {
    const m = r.m;
    if (m.parked) { this.drop(r, false); return false; }
    if (m.state === 'asleep' || m.state === 'sleeping') { if (!r.woke) { r.woke = true; m.wake(); } return false; }
    if (m.state === 'waking' || m.state === 'stowing') return false;
    if (!isFree(m)) {
      if (r.stopped) { if (r.t > 15) this.drop(r, false); return false; }
      r.stopped = true;
      if (m.stopNow) m.stopNow();
      return false;
    }
    if (r.mode === 'trip') { this.plan(r); return false; }
    r.phase = 'go';
    return true;
  }
  plan(r) {
    r.phase = 'plan';
    r.exitDone = false;
    // what it learned on the way, and the spots it got itself stuck on lately (foreman.js stuckTick)
    const ng = r.m._noGo;
    r.search = this.search(r.m, r.x, r.z, ng && ng.length ? (r.learned || []).concat(ng) : r.learned);
  }
  // what stopped it (standing still, so a new plan has to go round it): its body, kept for this trip's plans
  learn(r) {
    const m = r.m, b = m.blocker;
    if (!b || !b.root || b === m || (!b.prop && !settled(b))) return;
    const bp = b.root.position, mp = m.root.position;
    if (Math.hypot(bp.x - mp.x, bp.z - mp.z) > (m.radius || 2) + (b.ext || b.radius || 2) + 2) return;   // an old one
    const L = r.learned || (r.learned = []);
    const n = L.filter((q) => q.o === b).length, pad = 0.35 + 0.35 * Math.min(n, 3);
    if (L.length > 40) L.splice(0, L.length - 40);
    if (b.w) { for (let j = 0; j + 2 < b.w.length; j += 3) L.push({ o: b, x: b.w[j], z: b.w[j + 1], r: b.w[j + 2] + pad }); return; }
    const p = b.root.position, h = b.heading || 0, sn = Math.sin(h), cs = Math.cos(h);
    for (const d of feet(b)) L.push({ o: b, x: p.x + sn * d[0] + cs * (d[2] || 0), z: p.z + cs * d[0] - sn * (d[2] || 0), r: d[1] + pad });
  }
  near(r, d) { const p = r.m.root.position; return Math.hypot(p.x - r.x, p.z - r.z) < d; }

  drop(r, ok) {
    if (r.rejoin && !hasJob(r.m) && !r.m.parked) {
      // a follower that went round something on its own: back on the trail, from where it got to
      this.release(r);
      const b = r.rejoin;
      Object.assign(r, { mode: 'follow', phase: 'wait', rejoin: null, path: null, step: null, stopped: false, t: 0,
        s: ok ? b.s : -1, best: ok ? b.s : 0, stall: 0, tries: 0, learned: null });
      return;
    }
    this.recs.delete(r.m);
    this.release(r);
    r.phase = 'done';
    if (r.then) r.then(r.m, ok);
  }

  // our drive step on the machine (vehicles.js steps, or the excavator's drive); false when it is busy with its own
  install(r) {
    const m = r.m, S = m.spec || {};
    if (hasJob(m)) { this.drop(r, false); return false; }
    if (!isFree(m)) return false;
    const p = m.root.position;
    let st;
    const ex = m.steps && S.steer === 'wheel' && r.mode === 'trip' && !r.exitDone && this.exitPoint(r);
    r.exitDone = true;
    if(m.steps && S.steer==='wheel' && r.mode==='trip' && r.path && r.finishLocal){
      // Bind one fixed lookahead leg to a hitch-aware route. Moving the
      // target every frame makes an articulated driver reverse repeatedly
      // when the target drifts inside its minimum turning circle.
      const P=r.path, end=P.s[P.s.length-1];
      const offset=Math.min(end,Math.max(26,62-r.tries*9));
      const [x,z]=this.at(P,offset);
      st={k:'drive',x,z,trip:true,exit:true,segment:true,tol:1.4,maxT:125,speed:S.speed};
      m.steps=[st];m.kt=m.kf=m.kb=0;
    }else if (ex) {
      // a truck squeezed in among parked machines (its row in the yard): its own turning planner (vehicles.js) gets it
      // out to where the way is open, then the carrot takes over
      st = { k: 'drive', x: ex[0], z: ex[1], trip: true, exit: true, tol: 1.0, maxT: 45, speed: (S.speed || 1.6) * 1.1 };
      m.steps = [st];
    } else if (m.steps) {
      st = { k: 'drive', x: p.x, z: p.z, trip: true, noRoute: true, tol: 0.7, maxT: 1e9, speed: (S.speed || 1.6) * 1.25 };
      m.steps = [st];
    } else {
      st = { x: p.x, z: p.z, aside: true, trip: true };
      m.drive = st;
    }
    m.target = null; m.state = 'driving'; m.t = 0; m.idle = 0;
    r.step = st; r.speed0 = st.speed;
    return true;
  }
  // where a tight start of the path opens out (a few units on), or null when it starts open
  exitPoint(r) {
    const P = r.path;
    if (!P || !P.tight) return null;
    const i0 = this.idx(P, Math.max(0, r.s)), iE = this.idx(P, r.s + 6);
    let any = false;
    for (let i = i0; i <= iE; i++) if (P.tight[i]) { any = true; break; }
    if (!any) return null;
    const n = P.s.length;
    let i = this.idx(P, r.s + 6);
    while (i < n - 1 && P.s[i] < r.s + 14 && (P.tight[i] || P.tight[i + 1])) i++;
    r.s = P.s[i];
    return [P.x[i], P.z[i]];
  }
  installed(r) {
    const m = r.m, st = r.step;
    if (!st) return false;
    return m.steps ? m.steps.includes(st) && !st.arrived && !st.done : m.drive === st && m.state === 'driving';
  }

  // the carrot: where along the path to aim, moved every frame
  steer(r, dt) {
    const m = r.m, p = m.root.position;
    if(r.mode==='trip' && r.finishLocal && m.steps &&
       (!r.step?.exit || r.step.segment && !r.step.t && r.path.s.at(-1)<138) &&
       !m.steps[0]?.giveWay && this.near(r,m.spec?.steer==='wheel'?110:20)){
      this.stop(m);
      m.goTo({x:r.x,z:r.z},Number.isFinite(r.face)?{face:r.face}:{});
      return;
    }
    const P = r.mode === 'follow' ? r.trail : r.path;
    const n = P.s.length;
    if (n < 2) { this.hold(r); return; }
    // progress along the path: the nearest point a little behind to a good way ahead of where we were
    let bd = Infinity, bs = Math.max(0, r.s);
    const i0 = r.s < 0 ? 0 : Math.max(0, this.idx(P, r.s - 3)), i1 = r.s < 0 ? n - 1 : Math.min(n - 1, this.idx(P, r.s + 14) + 1);
    for (let i = i0; i < i1; i++) {
      const ax = P.x[i], az = P.z[i], ex = P.x[i + 1] - ax, ez = P.z[i + 1] - az, l2 = ex * ex + ez * ez;
      const t = clamp(l2 > 0 ? ((p.x - ax) * ex + (p.z - az) * ez) / l2 : 0, 0, 1);
      const d = Math.hypot(ax + ex * t - p.x, az + ez * t - p.z);
      if (d < bd) { bd = d; bs = P.s[i] + (P.s[i + 1] - P.s[i]) * t; }
    }
    if (r.s < 0) r.s = bs;             // joining a trail: from the nearest point of all of it
    else if (bd < 4.5 && bs > r.s) r.s = bs;
    const last = P.s[n - 1];
    let end = last;
    if (r.mode === 'follow') {
      end = Math.min(r.limit(), last);
      // caught up with our place in the line (or the one ahead is close): wait here; go again once there is room
      const room = end - r.s, a = r.ahead && r.ahead();
      const gap = a && a.root ? ((a.radius || 2) + (m.radius || 2)) * 0.85 + 0.5 : 0;
      const close = a && a.root && Math.hypot(a.root.position.x - p.x, a.root.position.z - p.z) < (r.holding ? gap + 1.5 : gap);
      if (close || room < (r.holding ? 3.2 : 1.6)) { this.hold(r); return; }
      r.holding = false;
      if (r.step) r.step.hold = false;
    }
    if (r.step && r.step.exit) {
      if (this.installed(r)) { m.aim = r.step; m.idle = 0; r.stall = 0; return; }
      // out (or as far as its planner got it): on along the path from here
      if(r.step.segment){
        if(hasJob(m)){this.drop(r,false);return;}
        if(!isFree(m))return;
        if(r.step.done && !r.step.arrived){
          this.learn(r);
          if(++r.tries>4){this.drop(r,false);return;}
        }else r.tries=0;
        r.step=null;this.plan(r);return;
      }
      r.step = null; r.s = -1; r.best = 0;
      if (hasJob(m)) { this.drop(r, false); return; }
      if (!isFree(m)) return;
      this.install(r);
      return;
    }
    if (!this.installed(r)) {
      // our step ended: there, or stopped by something it could not get past, or the child gave it a job
      if (r.mode === 'trip' && (last - r.s < 1.2 || this.near(r, 1.6))) { this.drop(r, true); return; }
      if (hasJob(m)) { this.drop(r, false); return; }
      if (!isFree(m)) return;   // finishing a shuffle of its own (giving way): carry on after
      if (r.mode === 'trip' && !r.fresh) {
        // a breath first (whatever stopped it may move on), then a new plan round what is standing there now
        if ((r.pause = (r.pause || 0) + dt) < 1.2) return;
        r.pause = 0;
        if (++r.tries > 8) { this.drop(r, this.near(r, 4)); return; }
        this.learn(r);
        this.stats.replans++; this.plan(r); return;
      }
      if (!this.install(r)) return;
      if (r.step.exit) { r.fresh = false; m.aim = r.step; return; }
    }
    r.fresh = false;
    // backed out of a spot it got stuck on (foreman.js stuckTick): plan again round it
    if (m._replan && r.mode === 'trip') {
      m._replan = false;
      if (++r.tries > 8) { this.drop(r, this.near(r, 4)); return; }
      this.stats.replans++; r.stall = 0; r.best = 0;
      this.plan(r);
    }
    // stuck, or pushed well off the path: plan again from here, a few times
    if (r.s > r.best + 0.5) { r.best = r.s; r.stall = 0; } else r.stall += dt;
    if (r.mode === 'trip' && (bd > 6 || r.stall > 16)) {
      if (++r.tries > 8) { this.drop(r, this.near(r, 4)); return; }
      this.stats.replans++; r.stall = 0; r.best = 0;
      if (bd <= 6) this.learn(r);
      this.plan(r);   // the machine keeps on toward the old carrot while it thinks
    }
    if (r.mode === 'follow' && r.stall > 10 && !r.holding) {
      // stuck on its way along the trail (something parked by it, a tight squeeze): a planned way round to a point a
      // little further on, then back on the trail from there
      r.stall = 0;
      const s2 = Math.min(end, r.s + 10);
      if (s2 > r.s + 2) {
        const [x, z] = this.at(P, s2);
        const back = { s: s2 };
        this.release(r);
        Object.assign(r, { mode: 'trip', x, z, phase: 'wait', tries: 5, stopped: false, t: 0, s: 0, best: 0, rejoin: back, path: null, step: null });
        this.stats.replans++;
        return;
      }
    }
    const S = m.spec || {}, R = S.turnR || 0;
    let look = S.steer === 'wheel' ? Math.max(4, R * 1.45) : r.finishLocal?5.2:3.2;
    // squeezing past parked machines: aim close, so the corner is not cut into them
    if (P.tight) for (let i = this.idx(P, r.s), e = this.idx(P, r.s + look); i <= e; i++) if (P.tight[i]) { look = S.steer === 'wheel' ? 2.2 : r.finishLocal?2.25:1.6; break; }
    if(m.trailer){
      const tight=look<3;
      look=tight?Math.max(4,R*.9):Math.min(12,R*1.7);
      r.pace=tight?.62:1;
    }
    const [cx, cz] = this.at(P, Math.min(end, r.s + look));
    const st = r.step;
    if (!st) return;
    st.x = cx; st.z = cz;
    if (m.steps) { st.turned = 0; if (r.speed0) st.speed = r.speed0 * (r.pace || 1); }
    m.aim = st;
    m.idle = 0;
  }
  // a follower with nowhere to go yet: it stands where it is, engine running (still giving way to anyone)
  hold(r) {
    const m = r.m;
    r.holding = true;
    m.aim = null; m.idle = 0;
    if (hasJob(m)) { this.drop(r, false); return; }
    if (m.steps) {
      if (!this.installed(r) && isFree(m)) this.install(r);
      if (r.step) { r.step.hold = true; r.step.x = m.root.position.x; r.step.z = m.root.position.z; }
    } else if (this.installed(r)) { m.drive = null; m.state = 'ready'; r.step = null; }
  }

  idx(P, s) {
    // points are about a unit apart: start near s and walk to it
    const n = P.s.length;
    let i = clamp(Math.floor(s), 0, n - 1);
    while (i > 0 && P.s[i] > s) i--;
    while (i < n - 1 && P.s[i + 1] <= s) i++;
    return i;
  }
  at(P, s) {
    const n = P.s.length, i = this.idx(P, s);
    if (i >= n - 1) return [P.x[n - 1], P.z[n - 1]];
    const t = clamp((s - P.s[i]) / Math.max(1e-6, P.s[i + 1] - P.s[i]), 0, 1);
    return [P.x[i] + (P.x[i + 1] - P.x[i]) * t, P.z[i] + (P.z[i + 1] - P.z[i]) * t];
  }
}

// a job of its own (the child's order, a painted patch, helping a friend): it is not ours to drive any more
function hasJob(m) {
  return !!(m.target || (m.orders && m.orders.length) || m.queued || m.parkWanted || (m.helping && m.helping !== undefined));
}
// awake with nothing on
function isFree(m) {
  if (m.state !== 'ready') return false;
  return !(m.steps && m.steps.length) && !hasJob(m);
}

// a cell path made smooth: corners rounded by averaging each point with its neighbours (the ends stay put)
function smoothLine(xs, zs, out) {
  let x = xs.slice(), z = zs.slice();
  const n = x.length;
  for (let pass = 0; pass < 4; pass++) {
    const nx = x.slice(), nz = z.slice();
    for (let i = 1; i < n - 1; i++) {
      const a = Math.max(0, i - 2), b = Math.min(n - 1, i + 2);
      let sx = 0, sz = 0;
      for (let q = a; q <= b; q++) { sx += x[q]; sz += z[q]; }
      nx[i] = sx / (b - a + 1); nz[i] = sz / (b - a + 1);
      if (out && out(nx[i], nz[i])) { nx[i] = x[i]; nz[i] = z[i]; }
    }
    x = nx; z = nz;
  }
  return { x, z };
}
// points `step` apart along a line, with the distance along it
function resample(L, step) {
  const X = [L.x[0]], Z = [L.z[0]], S = [0];
  let acc = 0, px = L.x[0], pz = L.z[0], tot = 0;
  for (let i = 1; i < L.x.length; i++) {
    const ax = px, az = pz, bx = L.x[i], bz = L.z[i];
    let seg = Math.hypot(bx - ax, bz - az);
    if (seg < 1e-6) continue;
    let t0 = 0;
    while (acc + seg * (1 - t0) >= step) {
      const need = step - acc, t = t0 + need / seg;
      const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
      tot += step; X.push(x); Z.push(z); S.push(tot);
      acc = 0; t0 = t;
    }
    acc += seg * (1 - t0);
    px = bx; pz = bz;
  }
  const lx = L.x[L.x.length - 1], lz = L.z[L.z.length - 1];
  const d = Math.hypot(lx - X[X.length - 1], lz - Z[Z.length - 1]);
  if (d > 1e-3) { X.push(lx); Z.push(lz); S.push(tot + d); }
  return { x: X, z: Z, s: S };
}

// ---------------- the ground each area gives ----------------
// m.grip, m.turnGrip and m.slip after the machine's own feel of the ground (vehicles.js feelTraction, and the
// excavator's through preserve.js): mud slippery, snow slow, loose dry sand heavy going for heavy trucks. Eased in and
// out, and never below about half speed, so nothing is ever stuck for good. Only on the preserve's map.
const SNOW = 4, MUD = 5, SANDK = 0;
export function areaFeel(m, dt) {
  const s = m.sand;
  if (!s || s.far === null || s.far === undefined) return;
  const p = m.root.position;
  const kind=s.materialAt(p.x,p.z), wet=s.sample(s.m,p.x,p.z);
  const {firm,grip}=s.groundFeel(p.x,p.z,m._areaFeel??={});
  const soft = clamp((0.75 - firm) / 0.4, 0, 1);
  const H = m.heft, hv = H ? H.heavy : 1, track = H && H.track, tread = H && H.tread > 1 ? H.tread : 1;
  // slippery: how far the grip falls short of good dirt's (tracks and 4x4 mud tyres feel it less)
  const slick = kind === MUD || grip < 0.5 ? clamp((0.62 - grip) / 0.22, 0, 1) * (track ? 0.6 : 1) / (tread * tread) : 0;
  const drag = kind === SNOW ? 0.32 * (0.5 + soft) / tread : 0;
  // (the trucks and the heavy wheeled machines; tracks spread the weight; the yard's own sand is packed)
  const yard = Math.max(Math.abs(p.x), Math.abs(p.z)) < YARD;
  const bog = kind === SANDK && wet < 0.45 && !yard ? 0.36 * soft * clamp((hv - 0.7) / 0.8, 0, 1) * (track ? 0.35 : 1) : 0;
  const A = m._area || (m._area = { go: 1, turn: 1, slip: 0 });
  const e = Math.min(1, (dt || 1 / 60) * 2.5);
  A.go += ((1 - drag) * (1 - bog) * (1 - 0.2 * slick) - A.go) * e;
  A.turn += ((1 - 0.4 * slick) * (1 - 0.4 * drag) - A.turn) * e;
  A.slip += (Math.max(0.6 * slick, bog * 1.6) - A.slip) * e;
  m.grip = (m.grip ?? 1) * Math.max(0.5, A.go);
  if (m.turnGrip !== undefined) m.turnGrip *= Math.max(0.55, A.turn);
  if (m.slip !== undefined) m.slip = Math.max(m.slip, A.slip);
  // mud flies off spinning wheels
  const v = Math.abs(m.v || m.exV || 0);
  if (slick > 0.2 && v > 1e-4 && m.particles && m.particles.spill && s.inside(p.x, p.z, 0.3) && Math.random() < slick * (dt || 0.016) * 5) {
    const h = m.heading, f = (m.spec && m.spec.foot) || { l: 1.3, w: 0.9 }, side = Math.random() < 0.5 ? 1 : -1;
    const dir = m.reversing ? -1 : 1, lz = -dir * f.l * 0.9, lx = side * f.w;
    const x = p.x + Math.sin(h) * lz + Math.cos(h) * lx, z = p.z + Math.cos(h) * lz - Math.sin(h) * lx;
    if (s.inside(x, z, 0.2)) m.particles.spill({ x, y: s.heightAt(x, z) + 0.12, z }, 0, 0.9, 2, 1.4, 1.8, -Math.sin(h) * dir, -Math.cos(h) * dir);
  }
}

export { wrap as wrapAngle };
