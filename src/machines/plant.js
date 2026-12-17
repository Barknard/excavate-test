// Planted (Eddie, Dec 17: the truck shook and rode up while it dumped, "too dramatic and looks wrong"). A machine that
// stands still and works in one spot (a dump truck tipping its bed) stands on the ground it stopped on: sand it piles
// against its own tyres or under its bumper does not lift it, the way a real truck's heap just banks up against the
// tyres. Ground that falls away from under it still lets it down, settling (SAG) rather than dropping. Ends by itself as soon as the machine
// drives (or is shoved further than SHOVED).
//   plant(m, on)               start or stop standing planted
//   plantStep(m, dt)           each frame: a machine whose HEFT says plants stands planted once it has stood still a moment
//   easeTargets(m, R, dt)      after the springs' aim: a planted truck's rest pose changes only slowly (its own load
//                              squatting it onto a bump under the body shifts it gently, not in a jump)
//   plantedHeight(m, x, z, h)  the ground height h at x,z as the planted machine feels it (machine.js: ride and wheels)
export function plant(m, on) {
  m.plantMap = on ? new Map() : null;
  if (on) { const p = m.root.position; m.plantX = p.x; m.plantZ = p.z; }
}
export function plantedHeight(m, x, z, h) {
  const P = m.plantMap;
  if (!P) return h;
  // a planted truck nudged aside by another machine (contact.js settle) slides on the ground it stands on, so its
  // planted ground goes with it; shoved further than SHOVED it is driven off it, and planted afresh once it stands still
  const p = m.root.position, ox = p.x - m.plantX, oz = p.z - m.plantZ;
  if (m.v || P.size > 400 || Math.abs(ox) + Math.abs(oz) > SHOVED) { m.plantMap = null; m.stillT = 0; return h; }
  x -= ox; z -= oz;
  const k = Math.round(x * 20) * 100003 + Math.round(z * 20), was = P.get(k);
  if (was === undefined) { P.set(k, h); return h; }
  if (h < was) { const v = Math.max(h, was - SAG * (m.dt || 1 / 60)); P.set(k, v); return v; }   // it settles into a hole dug beside it, not drops
  return was;
}
const STILL = 0.4;   // seconds standing still before it is planted
const SAG = 0.12;     // metres a second a planted truck settles where the ground is dug away under it
const SHOVED = 0.3;   // metres a planted truck may be nudged aside before it counts as moved
export function plantStep(m, dt) {
  if (!m.heftSpec || !m.heftSpec.plants) return;
  const p = m.root.position, moved = Math.abs(p.x - (m.lastX ?? p.x)) + Math.abs(p.z - (m.lastZ ?? p.z)) > 1e-4;
  m.lastX = p.x; m.lastZ = p.z;
  // a truck held in traffic on its way somewhere (its next step a drive) is about to roll on, so it is not planted: only
  // one standing to be loaded, tipping, working or parked is. (Planting a waiting truck eased its pose by a hair, and
  // nothing piles against it there.)
  const st = m.steps && m.steps[0], onWay = !!(st && st.k === 'drive');
  m.stillT = m.v || moved || onWay ? 0 : (m.stillT || 0) + dt;
  if (m.plantEase) m.plantEase.acc = (m.plantEase.acc || 0) + dt;   // (time since its pose last eased: easeTargets)
  if (m.stillT >= STILL && !m.plantMap) plant(m, true);
}
const TURN = 0.035, RISE = 0.06;   // a planted truck's rest pose moves at most this fast (radians, metres a second)
export function easeTargets(m, R, dt) {
  const E = m.plantEase || (m.plantEase = { on: false });
  if (!m.plantMap) { E.on = false; return; }
  if (!E.on) { E.on = true; E.y = R.ty; E.p = R.tp; E.r = R.tr; return; }
  const t = Math.min(0.5, Math.max(dt, E.acc || 0)); E.acc = 0;
  const a = TURN * t, b = RISE * t;
  E.y += Math.max(-b, Math.min(b, R.ty - E.y)); E.p += Math.max(-a, Math.min(a, R.tp - E.p)); E.r += Math.max(-a, Math.min(a, R.tr - E.r));
  R.ty = E.y; R.tp = E.p; R.tr = E.r;
}
