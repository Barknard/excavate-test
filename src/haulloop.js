// Row 91 (Eddie: "for load and sdump. it should be an infinate circuit that is made for the drivers"): the haul loop.
// Every truck carrying for a loader (an excavator's crew, or any other machine that fills a hauler) drives the same
// round: wait in line short of the loader, back in, get loaded, drive out forward, the haul road to the tip, tip, the
// way back to the line. The haul road and the way back are two lanes side by side, a truck's width and a gap apart, so
// a full truck going out and an empty one coming back keep to their own side and never meet nose to nose: the road out
// on the side the loaded truck drives out toward, the way back on the other.
// Nothing here knows which machines these are: the lane's width and the room to turn come from the hauler's own
// profile (machines/profile.js, row 104), the spots from whoever asks (foreman.js for the excavator crews).
//   haulRoad(m, from {x, z, h}, dump {x, z}, avoid) -> { pts, n } or null when the tip is too close for a road, or the
//                                                      road would pass through one of avoid's circles
//   backRoad(m, from {x, z}, to {x, z}, n, avoid)   -> pts (none: the same)
// avoid: [{ x, z, r }], what the lanes must keep clear of (the loader itself, where it will stand next): a road that
// cannot is left to the hauler's own route planning, which goes round
// Each point is somewhere the hauler can stand (nav.js snapGoal: on ground it can drive, clear of other machines); a
// point with nowhere near to stand is left out and the route between its neighbours finds the way.
import { profileOf } from './machines/profile.js';
import { snapGoal } from './nav.js';

const SPACING = 6;     // m between points along a lane (a few truck lengths: the route between them stays in the lane)
const GAP = 1.4;       // m between the two lanes' trucks, body to body

// the hauler's lane: as wide as its body plus the gap; how far it drives straight before turning, and how far short of
// the tip the road ends so it has room to swing round and back up to it
export function laneOf(m) {
  const P = profileOf(m), B = P && P.size && P.size.box;
  const hx = B ? B.hx : (m.halfSize ? m.halfSize.x : 1.2), hz = B ? B.hz : (m.halfSize ? m.halfSize.z : 2.4);
  const R = (P && P.drive && P.drive.turnR) || m.spec && m.spec.turnR || 0;
  return { w: 2 * hx + GAP, out: Math.max(4, hz + R * 0.6), stop: Math.max(5, R + hz + 1) };
}

function stand(m, x, z, h) {
  const G = snapGoal(m, x, z, { r: 2, h });
  return G ? { x: G.x, z: G.z } : null;
}

// from where it was loaded (h: the way it faces, so the way it drives out) to just short of the tip
// (the lane itself, from its first point to its last, keeps outside every circle of avoid; the drive onto it from beside
// the loader, and off it to the line, are short and the hauler's own)
function clear(pts, avoid) {
  if (!avoid || !avoid.length || !pts.length) return true;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[Math.max(0, i - 1)], q = pts[i], dx = q.x - p.x, dz = q.z - p.z, L2 = dx * dx + dz * dz;
    for (const c of avoid) {
      const u = L2 > 1e-6 ? Math.max(0, Math.min(1, ((c.x - p.x) * dx + (c.z - p.z) * dz) / L2)) : 0;
      if (Math.hypot(c.x - p.x - dx * u, c.z - p.z - dz * u) < c.r) return false;
    }
  }
  return true;
}

export function haulRoad(m, from, dump, avoid) {
  const L = laneOf(m), hw = L.w / 2;
  const fx = Math.sin(from.h), fz = Math.cos(from.h);
  const X = { x: from.x + fx * L.out, z: from.z + fz * L.out };
  let ax = dump.x - X.x, az = dump.z - X.z;
  const len = Math.hypot(ax, az);
  if (len < L.stop + 3) return null;   // the tip is right there: it backs straight up to it, no road
  ax /= len; az /= len;
  // the road out keeps to the side the truck drives out toward
  let nx = az, nz = -ax;
  if (nx * fx + nz * fz < 0) { nx = -nx; nz = -nz; }
  const pts = [];
  const x0 = stand(m, X.x, X.z, from.h);
  if (x0) pts.push(x0);
  const run = len - L.stop, k = Math.max(1, Math.round(run / SPACING));
  for (let i = 1; i <= k; i++) {
    const s = run * i / k, p = stand(m, X.x + ax * s + nx * hw, X.z + az * s + nz * hw, Math.atan2(ax, az));
    if (p) pts.push(p);
  }
  if (!clear(pts, avoid)) return null;
  return { pts, n: { x: nx, z: nz } };
}

// from the tip back to the line: the other lane (opposite the road out's side n)
export function backRoad(m, from, to, n, avoid) {
  const L = laneOf(m), hw = L.w / 2;
  let bx = to.x - from.x, bz = to.z - from.z;
  const len = Math.hypot(bx, bz);
  if (len < 8) return [];
  bx /= len; bz /= len;
  // the side away from the road out, square to the way back
  let ox = -n.x, oz = -n.z;
  const along = ox * bx + oz * bz;
  ox -= along * bx; oz -= along * bz;
  let ol = Math.hypot(ox, oz);
  if (ol < 0.3) { ox = bz; oz = -bx; ol = 1; if (ox * -n.x + oz * -n.z < 0) { ox = -ox; oz = -oz; } }
  ox /= ol; oz /= ol;
  const pts = [], end = len - 4, k = Math.max(1, Math.round((end - 3) / SPACING));
  for (let i = 0; i <= k; i++) {
    const s = 3 + (end - 3) * i / k, p = stand(m, from.x + bx * s + ox * hw, from.z + bz * s + oz * hw, Math.atan2(bx, bz));
    if (p) pts.push(p);
  }
  return clear(pts, avoid) ? pts : [];
}
