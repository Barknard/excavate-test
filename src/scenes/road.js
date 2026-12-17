// Quick-build scene "road" as plan data: its shape (how high each cell should end up, its zone, its kind of ground and
// water) and the steps the fleet takes to build it. buildplan.js lays it out, buildjob.js runs the steps.
import { SAND, SOIL, GRAVEL, CLAY, Z, TAU, clamp, sstep, mix, bump, plain } from './kit.js';

export const id = 'road';

// a curving road across the view, a little raised: gravel on top, soil shoulders
export function shape(ra, rb, rnd) {
  const amp = rb * (0.18 + 0.1 * rnd()) * (rnd() < 0.5 ? -1 : 1), ph = (rnd() - 0.5) * 1.2, fr = Math.PI * 0.85 / ra;
  const HW = 1.1, SW = 0.7, LIFT = 0.12, A0 = -ra * 0.9, A1 = ra * 0.9;
  const mid = (a) => amp * Math.sin(fr * a + ph);
  return {
    props: [['pebble', -ra * 0.5, 0], ['rock', ra * 0.45, 0]].map(([k, a]) => [k, a, mid(a) + (HW + SW + 0.9) * (a < 0 ? 1 : -1)]),
    line: (n) => { const out = []; for (let k = 0; k <= n; k++) { const a = A0 + (A1 - A0) * k / n; out.push([a, mid(a)]); } return out; },
    cell(a, b, o) {
      plain(o);
      if (a < A0 - 0.5 || a > A1 + 0.5) return;
      const bc = mid(a), sl = amp * fr * Math.cos(fr * a + ph);
      const d = Math.abs(b - bc) / Math.sqrt(1 + sl * sl);   // distance across the road
      if (d > HW + SW + 0.35) return;
      const end = sstep(A0 - 0.5, A0 + 0.6, a) * sstep(A1 + 0.5, A1 - 0.6, a);
      o.mode = 2; o.S = LIFT * sstep(HW + SW, HW + 0.05, d) * end; o.m = 0.1;
      if (d < HW) { o.z = Z.road; o.g = GRAVEL; o.u = SOIL; o.t = 0.22; } else { o.z = Z.shoulder; o.g = SOIL; o.u = SOIL; }
    },
  };
}

// the grader levels the band (soil), loaders and the dump truck fill the low spots, the roller packs it (gravel)
export const steps = [
  { id: 'grade', kind: 'grade', how: 'area', zones: ['road', 'shoulder'], machines: ['grader'], paint: 'under', kinds: ['shoulder'], budget: 120 },
  { id: 'fill', kind: 'fill', zones: ['road', 'shoulder'], sel: 'fill', machines: ['loader', 'skidsteer'], n: 2, budget: 100 },
  { id: 'bring', kind: 'bring', zones: ['road'], sel: 'fill', machines: ['dumptruck'], budget: 100 },
  // the water truck damps the new fill first, as real crews do, so the roller packs it hard (skipped without one)
  { id: 'wet', kind: 'wet', zones: ['road'], machines: ['watertruck'], after: ['fill', 'bring'], budget: 45 },
  { id: 'roll', kind: 'roll', zones: ['road'], machines: ['roller'], after: ['fill', 'bring', 'wet'], paint: 'top', kinds: ['road'], budget: 110 },
  { id: 'rocks', kind: 'props', after: ['fill'], budget: 120 },
];
