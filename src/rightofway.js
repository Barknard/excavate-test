// Excavate's right of way (Lane C, row 108). Eddie: "if there are >2 vehciles trying to move in the same space, we need
// a rule to assign a primary for the other to follow until it out of the way. then, we get another primary then,
// another, etc. unless there is a more optimal way so noone gets stuck like they do now".
//
// Four times a second (the foreman's look round the site) every machine on a drive books the strip of ground it will
// drive over next: from where it stands, along its planned route and its next drives, a few seconds of driving ahead
// (machine profile, row 104: its box for its width, its top speed for how far). Two strips that cross, or that meet
// nose to nose, are the same space wanted twice, and one machine is given it (the primary):
//   - a machine standing in the other's way already (its body on the other's strip) and the other not on its: it goes
//     on through and out of the way;
//   - otherwise the better claim: driven by a child > carrying a load > already rolling > just setting off, then the
//     one that has waited longest, then the lower number in the fleet.
// Every machine wanting space a primary has booked waits for it, a little short of where the strips meet, and goes as
// soon as the primary's strip no longer reaches it: the primary drives out of the way, the next one is given the
// space, then the next, and so on. Machines going the same way along the same strip simply follow one another
// (contact.js keeps the gap). A machine already standing on a primary's strip when they meet pulls over beside its way
// or backs off a little (contact.js giving way) instead of waiting there. Never stuck behind it for good:
//   - a primary that has not moved for STALL s is the cause of the wait, not its cure: whatever stops it (another
//     machine) is asked to give way, and its waiters are let go for a moment;
//   - nobody waits more than WAIT_MAX s at a time for one primary (it then goes carefully, contact.js keeps them apart).
// A machine standing about awake with nothing to do on a mover's strip, a little way ahead of it, is asked to move aside
// before the mover reaches it (one that got where it was sent first and stopped in the next one's way). The time a
// machine spends following a slower one along its way is added to its drive's time, as a wait is.
// Left out: work passes, nosing up to a truck, giving way and convoy lines (their own rules), the crew round one digger
// (the foreman's loading dance), parked and sleeping machines.
//   const row = new RightOfWay(fleet, crewOf); row.tick(now)   (foreman.update)
//   row.gate(m) -> 0 hold still this frame, 1 go on                (foreman.swingGate, asked by moveBy before each move)
import { profileOf, loadOf } from './machines/profile.js';
import { passGiveWay, askAside, settled } from './contact.js';

const STEP = 0.75;          // m between the points of a booked strip
const AHEAD_T = 3.5;        // s of driving booked ahead
const AHEAD_MIN = 5, AHEAD_MAX = 14;   // m (a slow crawler still books past its own nose; a fast truck not across the site)
const SIDE = 0.4;           // m kept clear beside a machine's half width
const STOP = 1.4;           // m short of where the strips meet that a waiting machine stops (past its own nose)
const STALL = 1.5;            // s a primary may stand still before its waiters stop waiting on it
const WAIT_MAX = 14;        // s at most waiting for one primary
const ASK_EVERY = 2.5;      // s between asking the same machine to pull over
const AGE = 6;       // claim gained per second waited
const IDLE_AHEAD = 7;       // m past its own nose within which a mover has an idle machine on its strip asked aside
const SAME_WAY = 0.55;      // cos of the angle under which two machines go the same way (follow, no waiting)

const hyp = Math.hypot;
const halfW = (P) => (P && P.size && P.size.box ? P.size.box.hx : 1.2);
const halfL = (P) => (P && P.size && P.size.box ? P.size.box.hz : 2);

export class RightOfWay {
  constructor(fleet, crewOf = null) {
    this.fleet = fleet; this.crewOf = crewOf;
    this.now = 0;
    this.on = [];             // this look's movers
    this.stats = { looks: 0, pairs: 0, waits: 0, asides: 0, stalls: 0, timeouts: 0, locks: 0, idle: 0, ms: 0, maxMovers: 0 };
  }

  // a machine on a drive that the rules here are for (null: leave it to its own rules)
  mover(m) {
    if (!m.root || m.fixed || m.prop || m.parked || m.kind === 'crane') return null;
    const s = m.steps && m.steps[0];
    const hand = !!(m.hand && typeof m.hand.drives === 'function' && m.hand.drives(m));
    if (!hand && (!s || s.k !== 'drive' || s.hold || s.work || s.touch || s.lane || s.pass || s.giveWay || s.aside || s.search)) return null;
    if (!hand && m.state !== 'driving') return null;
    const convoy = !!(this.fleet.travel && typeof this.fleet.travel.driving === 'function' && this.fleet.travel.driving(m));
    return { m, s, hand, convoy };
  }

  // the strip m will drive over next: points from where it stands along its route and next drives, AHEAD_T s of it
  strip(M) {
    const m = M.m, p = m.root.position, P = profileOf(m);
    // as far as it gets in AHEAD_T s at its top speed (booking by the pace it creeps at in a crowd was tried: more bumps)
    const L = Math.min(AHEAD_MAX, Math.max(AHEAD_MIN, ((P && P.drive && P.drive.speed) || 2) * AHEAD_T)) + halfL(P);
    const way = [[p.x, p.z]];
    if (M.hand) {
      const dir = m.reversing ? -1 : 1;
      if (Math.abs(m._spd || 0) > 0.2) way.push([p.x + Math.sin(m.heading) * L * dir, p.z + Math.cos(m.heading) * L * dir]);
    } else {
      const s = M.s;
      if (s.route) for (let j = s.ri || 0; j < s.route.length; j++) way.push([s.route[j].x, s.route[j].z]);
      for (const q of m.steps) {
        if (q.k !== 'drive') break;
        if (q.x !== undefined) way.push([q.x, q.z]);
        if (q.giveWay || q.work) break;
      }
    }
    const pts = [[p.x, p.z, 0, Math.sin(m.heading) * (m.reversing ? -1 : 1), Math.cos(m.heading) * (m.reversing ? -1 : 1)]];
    // (evenly every STEP along the whole way)
    let d = 0, next = STEP;
    for (let i = 1; i < way.length && d < L; i++) {
      const [ax, az] = way[i - 1], [bx, bz] = way[i], l = hyp(bx - ax, bz - az);
      if (l < 1e-3) continue;
      const ux = (bx - ax) / l, uz = (bz - az) / l;
      for (; next <= d + l + 1e-6 && next <= L; next += STEP) { const t = next - d; pts.push([ax + ux * t, az + uz * t, next, ux, uz]); }
      d += l;
    }
    if (pts.length > 1) { pts[0][3] = pts[1][3]; pts[0][4] = pts[1][4]; }
    M.pts = pts; M.w = halfW(P) + SIDE;
    // its body where it stands: three circles along it (nose, middle, tail)
    const hl = halfL(P), hw = halfW(P), off = Math.max(0, hl - hw), fx = Math.sin(m.heading), fz = Math.cos(m.heading);
    const cz = (P && P.size && P.size.box && P.size.box.cz) || 0;
    M.body = [[p.x + fx * (cz + off), p.z + fz * (cz + off)], [p.x + fx * cz, p.z + fz * cz], [p.x + fx * (cz - off), p.z + fz * (cz - off)]];
    M.bw = hw + 0.15; M.hl = hl;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const q of pts) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < z0) z0 = q[1]; if (q[1] > z1) z1 = q[1]; }
    const e = hl + M.w;
    M.bb = [x0 - e, x1 + e, z0 - e, z1 + e];
    return M;
  }

  // how far along A's strip it first meets B (B's strip or B's body): { d, i } or null
  meet(A, B) {
    const r = A.w + B.w, rb = A.w + B.bw, pa = A.pts, pb = B.pts;
    for (let i = 1; i < pa.length; i++) {
      const [x, z] = pa[i];
      for (const c of B.body) if ((x - c[0]) ** 2 + (z - c[1]) ** 2 < rb * rb) return { d: pa[i][2], i };
      for (let j = 1; j < pb.length; j++) {
        const dx = x - pb[j][0], dz = z - pb[j][1];
        if (dx * dx + dz * dz < r * r) return { d: pa[i][2], i, j };
      }
    }
    return null;
  }
  // is A's body standing on B's strip?
  onStrip(A, B) {
    const r = A.bw + B.w, pb = B.pts;
    for (let j = 1; j < pb.length; j++) for (const c of A.body) if ((c[0] - pb[j][0]) ** 2 + (c[1] - pb[j][1]) ** 2 < r * r) return true;
    return false;
  }

  claim(M) {
    const m = M.m, W = m._rowW;
    let k = 0;
    if (M.hand) k += 1e4;
    if (m.capacity > 0 && loadOf(m) > 0.1) k += 1000;
    if (M.convoy) k += 300;
    if (W && W.moving) k += 100;
    k += Math.min(60, (W && W.waited) || 0) * AGE;   // a long wait counts toward going next
    const i = this.fleet.indexOf(m);
    return k - i * 0.01;
  }

  // ---------------------------------------------------------------- the look, four times a second
  tick(now) {
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    const dt = Math.max(0, now - this.now);
    this.now = now;
    const on = [];
    for (const m of this.fleet) {
      // how it has been getting on (rolling, or standing a while)
      const p = m.root && m.root.position;
      if (!p) continue;
      const W = m._rowW || (m._rowW = { x: p.x, z: p.z, still: 0, moving: false, waited: 0 });
      if (hyp(p.x - W.x, p.z - W.z) > 0.25) { W.x = p.x; W.z = p.z; W.still = 0; W.moving = true; }
      else if ((W.still += dt) > 0.8) W.moving = false;
      const M = this.mover(m);
      if (!M) { m._row = null; W.waited = 0; continue; }
      on.push(this.strip(M));
    }
    this.on = on;
    if (on.length > this.stats.maxMovers) this.stats.maxMovers = on.length;
    for (const M of on) M.key = this.claim(M);
    // the best claims first: each takes its strip unless a machine already given space wants the same space
    on.sort((a, b) => b.key - a.key);
    const go = [];
    for (const M of on) {
      const m = M.m;
      let wait = null;
      for (const G of go) {
        if (G.waiting) continue;
        if (G.bb[0] > M.bb[1] || G.bb[1] < M.bb[0] || G.bb[2] > M.bb[3] || G.bb[3] < M.bb[2]) continue;
        if (this.crewOf && this.crewOf(m) && this.crewOf(m) === this.crewOf(G.m)) continue;   // the foreman's dance
        this.stats.pairs++;
        const a = this.meet(M, G);
        if (!a) continue;
        const b = this.meet(G, M);
        // going the same way where they meet: one follows the other
        if (b) {
          const pa = M.pts[a.i], pb = G.pts[b.i];
          if (pa[3] * pb[3] + pa[4] * pb[4] > SAME_WAY) continue;
        }
        const mIn = this.onStrip(M, G), gIn = this.onStrip(G, M);
        // M standing in G's way and G not in M's: M goes on through (out of G's way) and G waits instead
        if (mIn && !gIn && !M.hand && !G.hand) { G.waiting = { for: M, at: b ? b.d : 0 }; continue; }
        wait = { for: G, at: a.d, in: mIn };
        break;
      }
      M.waiting = wait;
      go.push(M);
    }
    // a primary that is not getting anywhere is no reason to wait on it
    for (const M of on) {
      const w = M.waiting, m = M.m, W = m._rowW;
      if (!w || M.hand || M.convoy) { m._row = null; W.waited = 0; continue; }
      const G = w.for, gW = G.m._rowW;
      if (gW && !gW.moving && gW.still > STALL) {
        this.stats.stalls++;
        // whatever is stopping it: asked to pull over (unless that is M itself, which then backs off below)
        const bk = G.m.blocker;
        if (bk && bk !== m && bk.root && !bk.fixed && !bk.prop && this.asked(bk, G.m)) this.stats.asides++;
        if (bk !== m) { m._row = null; continue; }
        w.in = true;
      }
      if (w.in) {
        // standing on the primary's strip: pull over beside its way or back off a little (contact.js), not wait there
        if (this.asked(m, G.m)) this.stats.asides++;
        m._row = null;
        continue;
      }
      // short of where they meet: carry on up to a little short of it, then hold
      if (w.at > M.hl + STOP + STEP) { m._row = null; continue; }
      W.waited += dt;
      if (W.waited > WAIT_MAX) { this.stats.timeouts++; m._row = null; continue; }
      if (!m._row || m._row.for !== G.m) this.stats.waits++;
      m._row = { for: G.m, t: now };
    }
    // two machines standing nose to nose, each waiting on the other (or on one that waits on it): the lesser claim pulls
    // over or backs off a little (contact.js giving way), so the other can go
    for (const M of on) {
      const m = M.m, W = m._rowW;
      if (W.moving || W.still < STALL || M.hand) continue;
      const o = (this.waiting(m) && m._row.for) || m.waitFor || m.blocker;
      // an empty truck that pulled up beside m to be loaded (truckbase.js helps: a loader driving somewhere counts as a
      // digger) and now stands in m's way while m only drives past: it is not being loaded, so it stops waiting for m
      // and moves aside like any machine standing about (contact.js askAside)
      if (o && o.atHelper === m && !(o.steps && o.steps.length) && this.now - (o._rowHelp || -99) >= ASK_EVERY) {
        o._rowHelp = this.now; o.atHelper = null;
        if (askAside(m, o)) { this.stats.asides++; this.stats.locks++; }
        continue;
      }
      if (!o || !o.root || o.fixed || o.prop || !o._rowW || o._rowW.moving || !o.steps || !o.steps[0] || o.steps[0].k !== 'drive') continue;
      const O = on.find((q) => q.m === o);
      if (!O) continue;
      const low = O.hand || M.key < O.key ? M : O, high = low === M ? O : M;
      if (low.hand || low.convoy) continue;
      if (this.asked(low.m, high.m)) { this.stats.asides++; this.stats.locks++; low.m._row = null; }
    }
    // a machine standing about awake with nothing to do on a mover's strip a little way ahead (one that got where it
    // was sent first, say, and stopped in the way of the next): asked to move aside now, before the mover reaches it,
    // rather than nosed into and shoved along at a crawl. Parked and dozing machines are left to be asked when reached.
    if (on.length) for (const o of this.fleet) {
      if (o.state !== 'ready' || o.parked || o.fixed || o.prop || !o.root || (o.steps && o.steps.length) || typeof o.makeWay !== 'function') continue;
      if (this.now - (o._rowIdle || -99) < ASK_EVERY) continue;
      const op = o.root.position, P = profileOf(o), hl = halfL(P), hw = halfW(P), off = Math.max(0, hl - hw);
      const fx = Math.sin(o.heading || 0), fz = Math.cos(o.heading || 0), cz = (P && P.size && P.size.box && P.size.box.cz) || 0;
      const body = [[op.x + fx * (cz + off), op.z + fz * (cz + off)], [op.x + fx * cz, op.z + fz * cz], [op.x + fx * (cz - off), op.z + fz * (cz - off)]];
      for (const M of on) {
        if (M.m === o || M.hand || op.x < M.bb[0] || op.x > M.bb[1] || op.z < M.bb[2] || op.z > M.bb[3]) continue;
        if (this.crewOf && this.crewOf(o) && this.crewOf(o) === this.crewOf(M.m)) continue;
        // a truck paired to help this digger (teamup.js helping) waits where it is to be loaded: moving it off spoils the load
        if (o.helping === M.m || M.m.helping === o || (o.haul && o.haul.truck === M.m) || (M.m.haul && M.m.haul.truck === o)) continue;
        const r = hw + 0.15 + M.w, near = M.hl + IDLE_AHEAD;
        let hit = false;
        for (let j = 1; j < M.pts.length && !hit; j++) {
          if (M.pts[j][2] > near) break;
          for (const c of body) if ((c[0] - M.pts[j][0]) ** 2 + (c[1] - M.pts[j][1]) ** 2 < r * r) { hit = true; break; }
        }
        if (!hit) continue;
        o._rowIdle = this.now;
        if (askAside(M.m, o)) { this.stats.asides++; this.stats.idle++; }
        break;
      }
    }
    this.stats.looks++;
    if (t0) this.stats.ms += performance.now() - t0;
  }
  // m asked to pull over for g (at most every ASK_EVERY s)
  asked(m, g) {
    if (this.now - (m._rowAsk || -99) < ASK_EVERY) return false;
    m._rowAsk = this.now;
    passGiveWay(m, g);
    return true;
  }

  // moveBy asks before each move (through foreman.swingGate): 0 holds still this frame
  gate(m) {
    const r = m._row, s = m.drive, dt = m.dt || 1 / 60;
    // following a machine going the same way at its slower pace (contact.js): the time that costs is not the drive's
    // own either, so a truck behind a slow one is not given up as out of time metres short of where it was sent
    const a = m._ahead, o = a && a.who;
    if (s && !s.giveWay && o && m._traf < 1 && !o.prop && !o.fixed && !o.parked && !settled(o)) s.maxT = (s.maxT || 0) + dt * (1 - m._traf);
    if (!r || this.now - r.t > 0.6) return 1;
    if (s && (s.giveWay || s.aside)) return 1;
    // the wait is not the drive's time running out, nor its getting no nearer
    if (s) { s.maxT = (s.maxT || 0) + dt; if (s.stall) s.stall = Math.max(0, s.stall - dt); }
    return 0;
  }
  waiting(m) { const r = m._row; return !!(r && this.now - r.t <= 0.6); }
}
