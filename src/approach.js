// Row 94 (Eddie, Dec 17 00:04Z: "the angle that a vehicle appraoches a task, make it the easiest angle. it seems to take
// hard sides to start for some rason"). A painted patch is worked the way the brush went (row 16) and graded to the
// ground height where it began (row 17); both stay. What is free is the side across the brush's way a machine starts
// on: the lanes nearest it first (dozer, grader, roller) or the first row of spots begun at its end (excavator, loader,
// skid steer, backhoe). Until now that came from the brush alone: the lane through where it began, then out to one side
// and back across to the other, and every row of spots begun at the same end, so a machine standing on the other side
// drove round the patch to its far edge before it started (the hard side). Now each side is scored from the machine's
// profile (machines/profile.js: the drive there and the turn to face the brush's way, with the tool's reach), with a
// cost for a start another machine stands on or works by, and the cheaper side is where the work begins.
//
//   easeStroke(m, reg, fleet)   sets reg.stroke for machine m: the start moved across to the edge on the cheaper side
//                               (x, z; where the brush began is kept in x0, z0, its ground height in base as before)
//                               and near (+1 or -1: which side across, region.js alongStroke begins each row there).
//                               Returns { side, cost: [costA, costB] } or null when there is nothing to choose.
// tools/approachcheck.mjs measures it (seeds 1-6, before -> after: see its notes).
import { strokeOf } from './region.js';
import { profileOf, driveTime, turnTime } from './machines/profile.js';

const CLAIM_R = 3.2;    // another machine within this of a start: someone is there
const CLAIM_S = 6;      // seconds added for a start someone stands on or works by
const KEEP_S = 1.0;     // closer than this, the two sides count as the same (then: the side the machine is on)

function wrap(a) { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; }

export function easeStroke(m, reg, fleet) {
  const st0 = reg && reg.stroke, st = st0 && strokeOf(reg);
  if (!st || !m || !m.root || !reg.list || reg.list.length < 2) return null;
  const ux = st.dx, uz = st.dz, vx = -uz, vz = ux;
  const ox = st0.x0 ?? st0.x, oz = st0.z0 ?? st0.z;   // where the brush began (kept from an earlier choice)
  // the patch across the brush's way, near its start (the first 2.5 m along): the edges a first lane or row runs at
  let a0 = Infinity;
  for (const c of reg.list) a0 = Math.min(a0, (reg.cx(c) - ox) * ux + (reg.cz(c) - oz) * uz);
  let bLo = Infinity, bHi = -Infinity;
  for (const c of reg.list) {
    const a = (reg.cx(c) - ox) * ux + (reg.cz(c) - oz) * uz;
    if (a > a0 + 2.5) continue;
    const b = (reg.cx(c) - ox) * vx + (reg.cz(c) - oz) * vz;
    bLo = Math.min(bLo, b); bHi = Math.max(bHi, b);
  }
  if (!(bHi - bLo > 0.9)) return null;   // one lane wide: no sides to choose between
  const p = profileOf(m), pos = m.root.position, h = m.heading || 0;
  const want = Math.atan2(ux, uz);
  const cost = (b) => {
    // the first work: at the start end, at that edge (a pass begins just short of the paint; a spot at the edge)
    const x = ox + ux * a0 + vx * b, z = oz + uz * a0 + vz * b;
    let t = 0;
    if (p) {
      if (p.drive.spinsInPlace) {
        // tracks and skid steers: drive there, turn on the spot to face the brush's way
        const d = Math.hypot(x - pos.x, z - pos.z), arrive = d > 0.5 ? Math.atan2(x - pos.x, z - pos.z) : h;
        t += driveTime(p, [[pos.x, pos.z], [x, z]], { heading: h }) + turnTime(p, wrap(want - arrive));
      } else {
        // wheels: come onto it lined up, from a turning circle back along the brush's way (the turns between the legs
        // and any three-point turn are driveTime's)
        const R = p.drive.turnR, lx = x - ux * R, lz = z - uz * R;
        t += driveTime(p, [[pos.x, pos.z], [lx, lz], [x, z]], { heading: h });
      }
    } else t += Math.hypot(x - pos.x, z - pos.z);
    for (const o of fleet || []) {
      if (o === m || !o.root) continue;
      const q = o.root.position;
      if (Math.hypot(q.x - x, q.z - z) < CLAIM_R) { t += CLAIM_S; break; }
    }
    return t;
  };
  const cHi = cost(bHi), cLo = cost(bLo);
  // the clearly easier side; near enough the same, the side the machine is on (from straight off the start end, where
  // both mean turning round, the brush's own order: +v lanes first for passes, the -v end first for spots)
  const mb = (pos.x - ox) * vx + (pos.z - oz) * vz - (bLo + bHi) / 2;
  const side = cHi + KEEP_S < cLo ? 1 : cLo + KEEP_S < cHi ? -1 : Math.abs(mb) > 0.6 ? Math.sign(mb) : 0;
  if (!side) return { side: 0, cost: [cHi, cLo] };
  const b = side > 0 ? bHi : bLo;
  Object.assign(st0, { x0: ox, z0: oz, x: ox + vx * b, z: oz + vz * b, dx: ux, dz: uz, near: side });
  return { side, cost: [cHi, cLo] };
}
