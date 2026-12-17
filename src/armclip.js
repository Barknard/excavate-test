// Row 66 (collision audit), the arm side: point sets that keep a digger's arm out of the other machines' bodies
// (liftFor in hull.js measures how far they press in). boxPoints there takes a part's box corners only; these look closer.
import { boxPoints, meshesOf, pointsOf } from './hull.js';

// points along the edges of a part's meshes (not the parts hung on it: skip), about `step` apart, in its own frame,
// flat [x, y, z, ...]: a bucket's mouth takes in a hopper's rim between its corners, so its corners alone miss it
export function edgePoints(obj, skip = new Set(), step = 0.3) {
  const P = pointsOf(meshesOf(obj, skip), obj, step, false), out = [], seen = new Set();
  for (let i = 0; i < P.length; i += 3) {
    const key = Math.round(P[i] / step * 2) + ',' + Math.round(P[i + 1] / step * 2) + ',' + Math.round(P[i + 2] / step * 2);
    if (!seen.has(key)) { seen.add(key); out.push(P[i], P[i + 1], P[i + 2]); }
  }
  return out;
}

// boxPoints, plus `rings` more rings of the box's eight side points between its bottom and its top: a tall thin part
// (a boom, a hammer) can cross a truck's bed side with its top above the rim and its bottom under the bed
export function ringPoints(obj, skip = new Set(), rings = 2) {
  const out = boxPoints(obj, skip);
  if (!out.length) return out;
  const a = [Infinity, Infinity, Infinity], b = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < out.length; i += 3) for (let k = 0; k < 3; k++) { a[k] = Math.min(a[k], out[i + k]); b[k] = Math.max(b[k], out[i + k]); }
  const mx = (a[0] + b[0]) / 2, mz = (a[2] + b[2]) / 2;
  for (let k = 1; k <= rings; k++) {
    const y = a[1] + (b[1] - a[1]) * k / (rings + 1);
    out.push(a[0], y, a[2], b[0], y, a[2], a[0], y, b[2], b[0], y, b[2], mx, y, a[2], mx, y, b[2], a[0], y, mz, b[0], y, mz);
  }
  return out;
}

// an arm that lifting cannot clear (a mixer's drum stands taller than the arm reaches) holds still rather than go
// deeper in: `d` is how deep its points are now. Returns the pose to keep (the last one that went no deeper) or null
// to take the new one. `st` holds the last good pose and depth between frames.
export function holdArm(st, d, pose) {
  if (st.ok && d > 0.01 && d > st.d + 0.003) return st.ok;
  st.ok = pose; st.d = d;
  return null;
}

// the box of a part's own meshes (not the parts hung on it: skip), in its own frame: [minx, miny, minz, maxx, maxy, maxz]
export function ownBox(obj, skip = new Set()) {
  const P = pointsOf(meshesOf(obj, skip), obj, 10, false), b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) { b[k] = Math.min(b[k], P[i + k]); b[k + 3] = Math.max(b[k + 3], P[i + k]); }
  return b;
}
