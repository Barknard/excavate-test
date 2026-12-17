// Quick-build scene "quarry" as plan data: its shape (how high each cell should end up, its zone, its kind of ground and
// water) and the steps the fleet takes to build it. buildplan.js lays it out, buildjob.js runs the steps.
import { SAND, SOIL, GRAVEL, CLAY, Z, TAU, clamp, sstep, mix, bump, plain } from './kit.js';

export const id = 'quarry';

// a quarry: a pit stepped down in terraces, a ramp to the bottom, clay and a puddle at the bottom, the dug stone heaped
export function shape(ra, rb, rnd) {
  const pa = ra * 0.42, pb = rb * 0.4, side = rnd() < 0.5 ? 1 : -1, STEP = 0.24;
  const hx = -side * ra * 0.74, hz = -rb * 0.56, hr = clamp(0.22 * Math.min(ra, rb), 1.4, 2.2);
  return {
    props: [['boulder', -side * pa * 0.25, pb * 0.15], ['rock2', side * pa * 0.1, -pb * 0.3], ['rock', -side * pa * 0.55, pb * 0.55]],
    cell(a, b, o) {
      plain(o);
      const qh = Math.hypot(a - hx, b - hz) / hr;
      if (qh < 1) { o.mode = 2; o.z = Z.heap; o.S = 1.0 * (1 - qh * qh) ** 1.3; o.g = GRAVEL; o.u = GRAVEL; o.m = 0.1; return; }
      const q = Math.hypot(a / pa, b / pb);
      const rx = side * a, rz = b - pb * 0.05;
      const onRamp = Math.abs(rz) < 0.95 && rx > pa * 0.2 && rx < pa * 1.12;
      if (q > 1.15 && !onRamp) return;
      o.mode = 1; o.f = onRamp ? 1 : sstep(1.15, 1.0, q); o.z = Z.pit; o.g = SOIL; o.u = SAND; o.t = 0.3; o.m = 0.2;
      let S = 0;
      if (q < 1) {
        const x = (1 - q) * 4, level = Math.min(3, Math.floor(x));
        S = -STEP * (level + (level < 3 ? sstep(0.5, 1, x - level) : 0));
        o.g = level >= 2 ? CLAY : GRAVEL; o.u = CLAY; o.t = 0.15; o.m = level >= 3 ? 0.6 : 0.25;
        if (level >= 3) o.u = CLAY;
      }
      if (onRamp) {
        const R = -STEP * 3 * sstep(pa * 1.12, pa * 0.25, rx), f = sstep(0.95, 0.7, Math.abs(rz));
        S = mix(S, R, f);
        if (f > 0.5) { o.z = Z.ramp; o.g = GRAVEL; o.u = CLAY; o.t = 0.18; }
      }
      if (q < 0.25 && S < -STEP * 3 + 0.1) o.W = -STEP * 3 + 0.08;
      o.S = S;
    },
  };
}

export const steps = [
  { id: 'dig', kind: 'dig', zones: ['pit', 'ramp'], sel: 'cut', machines: ['excavator', 'backhoe'], n: 2, spoil: 'heap', kinds: ['pit'], budget: 190 },
  { id: 'heap', kind: 'spoil', of: 'dig', zones: ['heap'], sel: 'fill', kinds: ['heap'] },
  { id: 'ramp', kind: 'grade', how: 'area', zones: ['ramp'], machines: ['grader'], after: ['dig'], paint: 'top', kinds: ['ramp'], budget: 80 },
  { id: 'water', kind: 'water', zones: ['pit'], machines: ['watertruck'], after: ['dig'], budget: 70 },
  { id: 'rocks', kind: 'props', after: ['dig'], budget: 110 },
];
