// Quick-build scene "nature" as plan data: its shape (how high each cell should end up, its zone, its kind of ground and
// water) and the steps the fleet takes to build it. buildplan.js lays it out, buildjob.js runs the steps.
import { SAND, SOIL, GRAVEL, CLAY, Z, TAU, clamp, sstep, mix, bump, plain } from './kit.js';

export const id = 'nature';

// a pond with a sandy bank, a stream dug down to it from a little spring, a soil meadow, rocks, sticks and trees
export function shape(ra, rb, rnd) {
  const flip = rnd() < 0.5 ? 1 : -1;
  const Ps = [0.6 * ra * flip, -0.55 * rb], Pp = [-0.48 * ra * flip, 0.36 * rb];
  const rp = clamp(0.25 * Math.min(ra, rb), 1.5, 2.5);
  let Dx = Ps[0] - Pp[0], Dz = Ps[1] - Pp[1];
  const dl = Math.hypot(Dx, Dz); Dx /= dl; Dz /= dl;
  const Pe = [Pp[0] + Dx * rp * 0.5, Pp[1] + Dz * rp * 0.5];
  const L = Math.hypot(Pe[0] - Ps[0], Pe[1] - Ps[1]), ux = (Pe[0] - Ps[0]) / L, uz = (Pe[1] - Ps[1]) / L, nx = -uz, nz = ux;
  const A = Math.min(1.3, 0.1 * L), WL = -0.12, CW = 0.42;
  const NP = 48, path = new Float32Array(NP * 2);
  for (let q = 0; q < NP; q++) {
    const s = q / (NP - 1), off = A * Math.sin(TAU * 1.2 * s) * (1 - 0.6 * s) * Math.sin(Math.PI * Math.min(1, s * 3));
    path[q * 2] = Ps[0] + ux * L * s + nx * off; path[q * 2 + 1] = Ps[1] + uz * L * s + nz * off;
  }
  const near = (a, b) => {
    let bd = 1e9, bs = 0;
    for (let q = 0; q < NP; q++) { const d = (a - path[q * 2]) ** 2 + (b - path[q * 2 + 1]) ** 2; if (d < bd) { bd = d; bs = q; } }
    return [Math.sqrt(bd), bs / (NP - 1)];
  };
  const trees = [];
  for (let tries = 0; tries < 60 && trees.length < 5; tries++) {
    const t = rnd() * TAU, q = 0.6 + rnd() * 0.28, a = Math.cos(t) * ra * q, b = Math.sin(t) * rb * q;
    if (near(a, b)[0] < 1.8 || Math.hypot(a - Pp[0], b - Pp[1]) < rp + 1.8 || Math.hypot(a - Ps[0], b - Ps[1]) < 1.6) continue;
    if (trees.some(([, x, z]) => Math.hypot(x - a, z - b) < 2.2)) continue;
    trees.push([trees.length < 2 ? 'tree' : 'bush', a, b, 0.75 + rnd() * 0.3]);
  }
  const along = (s, side) => { const q = Math.round(s * (NP - 1)); return [path[q * 2] + nx * side, path[q * 2 + 1] + nz * side]; };
  const props = [['rock', ...along(0.3, 1.1)], ['stick', ...along(0.6, -1.4)], ['log', Pp[0] - Dx * 0.2 + nx * (rp + 1.1), Pp[1] - Dz * 0.2 + nz * (rp + 1.1)]];
  return {
    props, trees,
    spring: { a: Ps[0], b: Ps[1], rate: 2.4, secs: 50 },
    cell(a, b, o) {
      plain(o);
      const qp = Math.hypot(a - Pp[0], b - Pp[1]) / rp;
      if (qp < 1.5) {
        o.mode = 1; o.f = sstep(1.5, 1.25, qp); o.z = qp < 1 ? Z.pond : Z.lip;
        o.S = 0.12 * bump((qp - 1.15) / 0.3);
        if (qp < 1) { const t = 1 - qp * qp; o.S = Math.min(o.S, -0.58 * t * (0.7 + 0.3 * t)); }
        if (qp < 0.95) { o.g = CLAY; o.u = SOIL; o.t = 0.15; o.m = 1; } else { o.g = SAND; o.u = SOIL; o.t = 0.12; o.m = 0.35; }
        if (qp < 1.02 && o.S < WL) o.W = WL;
        return;
      }
      const qs = Math.hypot(a - Ps[0], b - Ps[1]) / 0.7;
      if (qs < 1.2) { o.mode = 2; o.z = Z.spring; o.S = -0.3 * bump(qs / 1.2); o.g = CLAY; o.u = SOIL; o.t = 0.12; o.m = 1; return; }
      const [d, s] = near(a, b);
      if (d < CW + 0.45) {
        o.mode = 2; o.z = Z.stream;
        o.S = -(0.26 + 0.12 * s) * Math.max(0, 1 - (d / (CW + 0.45)) ** 2);
        o.g = d < CW + 0.1 ? CLAY : SOIL; o.u = SOIL; o.t = 0.12; o.m = 0.8;
        return;
      }
      // the meadow: soil, laid where the grader passes (its height stays as it is)
      if (Math.hypot(a / ra, b / rb) < 0.78 && d > CW + 1.2 && qp > 1.9 && qs > 2) { o.z = Z.meadow; o.g = SOIL; o.u = SOIL; o.m = 0.3; }
    },
  };
}

export const steps = [
  { id: 'pond', kind: 'dig', zones: ['pond', 'lip'], sel: 'cut', machines: ['excavator', 'backhoe'], n: 1, spoil: 'bank', kinds: ['pond', 'lip'], budget: 150 },
  { id: 'bank', kind: 'spoil', of: 'pond', zones: ['lip'], sel: 'fill' },
  { id: 'stream', kind: 'dig', zones: ['stream', 'spring'], sel: 'cut', machines: ['backhoe', 'excavator', 'skidsteer'], n: 1, kinds: ['stream', 'spring'], budget: 150 },
  { id: 'meadow', kind: 'grade', how: 'area', zones: ['meadow'], machines: ['grader'], paint: 'top', kinds: ['meadow'], budget: 120 },
  { id: 'water', kind: 'water', zones: ['pond'], machines: ['watertruck'], after: ['pond'], budget: 90 },
  { id: 'spring', kind: 'spring', after: ['stream', 'pond'] },
  { id: 'rocks', kind: 'props', after: ['stream'], budget: 110 },
  { id: 'trees', kind: 'trees', after: ['meadow'] },
];
