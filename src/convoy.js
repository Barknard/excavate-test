// The Nature Preserve's "follow me": the rest of the fleet comes along behind the picked machine in a calm line.
//
// The leader leaves a trail (a point every half unit where it drove). Each follower has its place in the line: a
// point on the trail a set way behind the leader (room for the machines in between, plus a gap). Nobody sets off in
// a rush: each follower waits, parked, until the one ahead of it in the line has driven on past the place where it
// will join the trail (and left room). Then it drives over to that place (travel.js go, the long way round parked
// machines), joins, and follows the trail (travel.js follow) up to its place in the line, where it waits, engine
// running, until the leader moves on. It never drives closer than a gap to the machine just ahead of it, and the
// machines' own traffic rules (contact.js: slow for what is ahead, give way, pull aside) still hold, so nobody piles
// up.
//
// Released by pressing the button again, by the leader getting a job (a tap near it, a painted patch), by picking
// another machine, or by the yard button calling everyone home. Released followers stop calmly where they are.
//
// API: new Convoy({ travel, fleet })   start(lead)   stop()   on   lead   update(dt) -> busy
const STEP = 0.5;          // trail points this far apart
const GAP = 1.4;           // room between one machine's tail and the next one's nose (plus their sizes)
const OUT = 7;             // a follower joins the trail at least this far along it (clear of the leader's own spot)
const NEAR = 2.5;          // this close to its joining place: straight on to the trail

export class Convoy {
  constructor({ travel, fleet }) {
    this.travel = travel; this.fleet = fleet;
    this.lead = null; this.line = []; this.trail = null;
    this.onChange = null;
  }
  get on() { return !!this.lead; }

  start(lead) {
    this.stop();
    if (!lead || !lead.root || lead.kind === 'crane' || lead.parked) return false;
    const p = lead.root.position;
    this.lead = lead;
    this.trail = { x: [p.x], z: [p.z], s: [0] };
    // the line: nearest first; each one waits for its turn ('wait'), drives to the trail ('join'), then follows
    const others = this.fleet.filter((m) => m !== lead && m.root && m.kind !== 'crane' && !m.parked);
    others.sort((a, b) => dist(a, p) - dist(b, p));
    this.line = others.map((m) => ({ m, st: 'wait', back: 0, ahead: null, joinS: 0 }));
    this.spacing();
    if (this.onChange) this.onChange(true);
    return true;
  }
  // each one's place: room for everyone ahead of it
  spacing() {
    let back = 0, prev = this.lead;
    for (const f of this.line) { back += ((prev.radius || 2) + (f.m.radius || 2)) * 0.9 + GAP; f.back = back; f.ahead = prev; prev = f.m; }
  }

  length() { const s = this.trail.s; return s[s.length - 1]; }

  stop() {
    if (!this.lead) return;
    for (const f of this.line) if (f.st !== 'wait') this.travel.stop(f.m);
    this.travel.pace(this.lead, 1);
    this.line = []; this.lead = null; this.trail = null;
    if (this.onChange) this.onChange(false);
  }

  // how far along the trail a machine in the line is (the leader: the trail's end)
  along(m) {
    if (m === this.lead) return this.length();
    const f = this.line.find((q) => q.m === m);
    return f && f.st === 'follow' ? this.travel.progress(m) : -1;
  }

  // every frame (preserve.js): the trail grows behind the leader; followers set off one by one
  update() {
    const L = this.lead;
    if (!L) return false;
    // the leader given a job of its own (or put to bed, or no longer the picked machine): everyone is free again
    if (L.parked || L.parkWanted || L.target || (L.orders && L.orders.length) || !L.selected) { this.stop(); return true; }
    const T = this.travel, tr = this.trail, n = tr.x.length, p = L.root.position;
    const d = Math.hypot(p.x - tr.x[n - 1], p.z - tr.z[n - 1]);
    if (d >= STEP) { tr.x.push(p.x); tr.z.push(p.z); tr.s.push(tr.s[n - 1] + d); }
    let changed = false;
    for (let i = this.line.length - 1; i >= 0; i--) {
      const f = this.line[i], m = f.m;
      if (f.st === 'wait') {
        // the child gave it something else to do meanwhile: it leaves the line
        if (m.parked || m.target || (m.orders && m.orders.length) || T.driving(m)) { this.line.splice(i, 1); changed = true; }
        continue;
      }
      if (T.driving(m)) continue;
      this.line.splice(i, 1); changed = true;   // could not go on, or picked for something else
    }
    if (changed) this.spacing();
    // the leader eases off while the line behind it is strung out (the slowest machine sets the pace, gently)
    let lag = 0;
    for (const f of this.line) {
      if (f.st !== 'follow') continue;
      const a = this.along(f.ahead), b = this.along(f.m);
      if (a < 0 || b < 0) continue;
      const room = ((f.ahead.radius || 2) + (f.m.radius || 2)) * 0.9 + GAP;
      lag = Math.max(lag, a - b - room);
    }
    T.pace(L, Math.max(0.45, Math.min(1, 1 - (lag - 5) / 16)));
    // whose turn: the one ahead has gone on well past where this one joins, so there is room to pull in behind it
    for (const f of this.line) {
      if (f.st !== 'wait') continue;
      const lim = this.length() - f.back;
      if (lim < OUT) break;   // the leader has hardly moved yet: nobody sets off
      const q = nearestPoint(tr, f.m.root.position, OUT);
      const need = q.s + ((f.ahead.radius || 2) + (f.m.radius || 2)) * 0.9 + GAP;
      if (this.along(f.ahead) < need) break;   // in line order: the ones behind wait too
      f.joinS = q.s;
      const limit = () => this.length() - f.back, ahead = () => f.ahead;
      if (q.d < NEAR) { f.st = 'follow'; T.follow(f.m, tr, limit, ahead, q.s); }
      else {
        f.st = 'join';
        T.go(f.m, q.x, q.z, { then: (mm, ok) => {
          if (!this.line.includes(f) || f.st !== 'join') return;
          if (ok || Math.hypot(mm.root.position.x - q.x, mm.root.position.z - q.z) < 6) { f.st = 'follow'; T.follow(mm, tr, limit, ahead, q.s); }
        } });
      }
      break;   // one sets off at a time
    }
    return true;
  }
}

const dist = (m, p) => Math.hypot(m.root.position.x - p.x, m.root.position.z - p.z);
// the trail point nearest p, at least `from` along it
function nearestPoint(tr, p, from = 0) {
  let bd = Infinity, bi = tr.x.length - 1;
  for (let i = 0; i < tr.x.length; i++) {
    if (tr.s[i] < from) continue;
    const d = Math.hypot(tr.x[i] - p.x, tr.z[i] - p.z);
    if (d < bd) { bd = d; bi = i; }
  }
  return { x: tr.x[bi], z: tr.z[bi], s: tr.s[bi], d: Math.hypot(tr.x[bi] - p.x, tr.z[bi] - p.z) };
}
