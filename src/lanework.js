// Working a lane the way it is done on site (row 49). A dozer pushes forward, then backs straight up the lane it just
// cut to start the next push, shifting over a blade width as it backs; a snowplow does the same in a lot; a roller rolls
// a strip forward and back on the same line. None of them turns round between passes. (machine-moves-research.md)
import { askAside } from './contact.js';

const TAU = Math.PI * 2;
const wrap = (a) => { a = (a + Math.PI) % TAU; return a < 0 ? a + Math.PI : a - Math.PI; };

// true when a lane's start (x, z), worked heading `face`, lies behind the machine and it already faces the lane's way:
// it backs up to it instead of turning round, driving there and turning round again
export function backToLane(m, x, z, face) {
  const h = m.heading, p = m.root.position, dx = x - p.x, dz = z - p.z;
  const lz = dx * Math.sin(h) + dz * Math.cos(h), lx = dx * Math.cos(h) - dz * Math.sin(h);
  return lz < -1.0 && Math.abs(wrap(face - h)) < 0.7 && Math.abs(lx) < Math.max(3, -lz * 0.9);
}

// One frame of backing up along a lane: the step's (x, z) is where the machine's middle ends, s.face the lane's worked
// heading. It reverses on a gentle curve onto the lane's line (chasing a point on the line a little way behind it), so
// a shift of a lane or two happens while it backs, and it arrives straight on the line, facing the lane's way. Tracks
// may square up a little on the spot when the shift is too steep for a curve; wheels stay within their lock.
// Returns the distance moved (negative), as driveStep does.
export function laneBack(m, dt, s) {
  const p = m.root.position, S = m.spec, wheel = S.steer === 'wheel';
  const ux = Math.sin(s.face), uz = Math.cos(s.face);
  const ex = p.x - s.x, ez = p.z - s.z;
  const a = ex * ux + ez * uz;   // how far it still has to back
  if (s.maxT === undefined) s.maxT = Math.abs(a) / Math.max(0.3, S.speed * 0.4) + 10;
  m.v = 0; m.turn = 0;
  if (s.t > s.maxT) { s.done = true; return 0; }
  const turnRate = S.turnRate || 1.2;
  if (a < 0.08) {
    // there: a crawler squares up exactly (a degree or two); wheels go straight on from here
    const he = wrap(s.face - m.heading);
    if (!wheel && Math.abs(he) > 0.03) { m.turnBy(Math.sign(he) * Math.min(Math.abs(he), dt * turnRate), s); return 0; }
    s.arrived = true; return 0;
  }
  const look = wheel ? Math.max(2.4, S.turnR * 1.3) : 3.0;
  const ca = a - look;   // (past the goal near the end: it stays straight right to the stop)
  const wx = s.x + ux * ca - p.x, wz = s.z + uz * ca - p.z;
  const hr = m.heading + Math.PI, sr = Math.sin(hr), cr = Math.cos(hr);
  const lz = wx * sr + wz * cr, lx = wx * cr - wz * sr;   // the chased point in the frame of its tail
  let k = 2 * lx / Math.max(0.25, lx * lx + lz * lz);
  const kmax = wheel ? 1 / S.turnR : 1 / 1.6;
  if (!wheel && (lz < 0.5 || Math.abs(k) > kmax * 1.5)) {
    // too crooked for a curve (a short lane and a big shift): turn on the spot just enough to back toward the point
    const e = wrap(Math.atan2(wx, wz) + Math.PI - m.heading);
    if (Math.abs(e) > 0.05) { m.turnBy(Math.sign(e) * Math.min(Math.abs(e), dt * turnRate), s); return 0; }
    k = 0;
  }
  k = Math.max(-kmax, Math.min(kmax, k));
  const speed = (s.speed || S.speed) * (m.slow ?? 1) * 0.8;
  const v = Math.min(a + 0.05, dt * Math.min(speed, 0.3 + a * 1.3));
  return m.moveBy(-v, k * v, s, true);
}

// the drive step of a machine that works lanes: a lane step backs along the lane (laneBack). Stopped by a machine
// standing about with nothing to do, it radios it to move aside and waits (contact.js askAside); stopped by anything
// else, it drives there the usual way instead (finding a way round, giving way: Machine.driveStep)
export function laneStep(m, dt, s, usual) {
  if (s.lane && m.blockT > 0.4 && (s.asks || 0) < 14) {
    m.blockT = 0;
    const a = askAside(m, m.blocker);
    if (a) { if (a !== 2) s.asks = (s.asks || 0) + 1; s.maxT += 0.5; m.v = 0; m.turn = 0; return 0; }
    s.asks = 99;
  }
  if (s.lane && !(m.blockT > 0.4) && !s.hold) return laneBack(m, dt, s);
  if (s.lane) { s.lane = false; s.maxT = undefined; s.t = 0; }
  return usual(dt, s);
}

// A painted stroke's lanes in working order for a machine that backs up between them: the lane through the stroke's
// start first (the painted-direction rule), then lane by lane outward to one side (the side with fewer lanes first, so
// the one move across to the other side is short), then lane by lane outward to the other. Region's own order goes
// out alternately to both sides, which would have it back across one more lane every time. Each lane's stretches stay
// in the brush's order. items: passes with .to and .seq (alongStroke), changed in place.
export function sweepLanes(items, st) {
  if (!st || items.length < 2) return items;
  const vx = -st.dz, vz = st.dx;
  const lane = (it) => Math.round((((it.x + it.to.x) / 2 - st.x) * vx + ((it.z + it.to.z) / 2 - st.z) * vz) * 2) / 2;
  const along = (it) => (it.x - st.x) * st.dx + (it.z - st.z) * st.dz;
  const first = items.reduce((b, it) => (it.seq < b.seq ? it : b), items[0]);
  const b0 = lane(first);
  let up = 0, down = 0;
  const lanes = new Set(items.map(lane));
  for (const b of lanes) { if (b > b0) up++; else if (b < b0) down++; }
  const sd = up <= down ? 1 : -1;   // this side first
  const key = (it) => {
    const b = lane(it), o = (b - b0) * sd;
    return (o >= 0 ? o : 1000 - o) * 1e4 + along(it);
  };
  const ks = new Map(items.map((it) => [it, key(it)]));
  items.sort((p, q) => ks.get(p) - ks.get(q));
  items.forEach((it, i) => { it.seq = i; });
  return items;
}

// A painted stroke's passes for a machine that turns round at the end of each pass instead of backing up (a water
// truck: its spray bar is at the back, so every pass is driven forward). Lane by lane across the patch in the same
// order as sweepLanes (the lane through the stroke's start first, then outward to one side, then the other), and every
// other lane driven the other way, so a pass ends where the next one starts: it turns round at the end onto the lane
// beside and works back, as a water truck does on site, never driving dry back up the patch to start each pass from the
// same side. A lane driven the other way also takes its stretches in the other order. items: passes with .to and .seq
// (Machine.planPasses), changed in place; st: the painted stroke (null: Machine.planPasses already alternates).
export function turnLanes(items, st) {
  if (!st || items.length < 2) return items;
  sweepLanes(items, st);
  const vx = -st.dz, vz = st.dx;
  const lane = (it) => Math.round((((it.x + it.to.x) / 2 - st.x) * vx + ((it.z + it.to.z) / 2 - st.z) * vz) * 2) / 2;
  const groups = [];
  for (const it of items) {
    const g = groups[groups.length - 1];
    if (g && g.lane === lane(it)) g.list.push(it); else groups.push({ lane: lane(it), list: [it] });
  }
  const out = [];
  groups.forEach((g, i) => {
    if (i % 2 === 1) {
      g.list.reverse();
      for (const it of g.list) { const { x, z } = it; it.x = it.to.x; it.z = it.to.z; it.to = { x, z }; }
    }
    out.push(...g.list);
  });
  out.forEach((it, i) => { it.seq = i; items[i] = it; });
  return items;
}
