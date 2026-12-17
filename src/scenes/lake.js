// Quick-build scene "lake" as plan data: its shape (how high each cell should end up, its zone, its kind of ground and
// water) and the steps the fleet takes to build it. buildplan.js lays it out, buildjob.js runs the steps.
import { SAND, SOIL, GRAVEL, CLAY, Z, TAU, clamp, sstep, mix, bump, plain } from './kit.js';

export const id = 'lake';

// a bowl with a clay bottom, a sandy rim round it, the dug sand heaped up behind it, rocks and a log on the shore
export function shape(ra, rb, rnd) {
  const la = ra * 0.42, lb = rb * 0.4, D = clamp(0.11 * Math.min(la, lb), 0.36, 0.5);
  const p1 = rnd() * TAU, p2 = rnd() * TAU;
  const shore = (th) => 1 + 0.07 * Math.sin(3 * th + p1) + 0.04 * Math.sin(5 * th + p2);
  const WL = -0.12;
  const hb = -lb * 1.62, hr = clamp(0.2 * Math.min(ra, rb), 1.3, 2.0);   // the heap of dug sand, up the screen
  const at = (q, th) => [Math.cos(th) * la * q, Math.sin(th) * lb * q];
  const th0 = Math.PI * 0.3 + rnd() * 0.8;   // the rocks on the near side of the shore
  const props = [['rock', ...at(1.3 * shore(th0), th0)], ['log', ...at(1.36 * shore(th0 + 1.1), th0 + 1.1)], ['rock2', ...at(1.3 * shore(th0 - 1.2), th0 - 1.2)]];
  return {
    props,
    ring: (q) => { const out = []; for (let k = 0; k < 6; k++) { const th = k / 6 * TAU + p1; out.push(at(q * shore(th), th)); } return out; },
    cell(a, b, o) {
      plain(o);
      const th = Math.atan2(b / lb, a / la);
      const q = Math.hypot(a / la, b / lb) / shore(th);
      if (q < 1.38) {
        o.mode = 1; o.f = sstep(1.38, 1.12, q); o.z = q < 1 ? Z.lake : Z.rim;
        if (q < 1) { const s = 1 - q * q; o.S = -D * s * (0.75 + 0.25 * s); }
        o.S += 0.2 * bump((q - 1.15) / 0.3);
        o.g = SAND; o.u = SAND; o.m = 0.08;
        if (q < 0.93) { o.g = CLAY; o.u = SAND; o.t = 0.2; o.m = 1; }
        else if (q < 1.25) o.m = 0.45 * sstep(1.25, 0.95, q);
        if (q < 1.02 && o.S < WL) o.W = WL;
        return;
      }
      const qh = Math.hypot(a, b - hb) / hr;
      if (qh < 1) { o.mode = 2; o.z = Z.heap; o.S = 0.75 * (1 - qh * qh) ** 1.3; }
    },
  };
}

export const steps = [
  { id: 'dig', kind: 'dig', zones: ['lake', 'rim'], sel: 'cut', machines: ['excavator', 'backhoe'], n: 2, spoil: 'pile', kinds: ['lake'], budget: 180 },
  { id: 'pile', kind: 'spoil', of: 'dig', zones: ['rim', 'heap'], sel: 'fill' },
  { id: 'rim', kind: 'push', how: 'ring', zones: ['rim'], machines: ['bulldozer'], after: ['dig'], paint: 'top', kinds: ['rim'], budget: 90 },
  { id: 'water', kind: 'water', zones: ['lake'], machines: ['watertruck'], after: ['dig'], budget: 90 },
  { id: 'rocks', kind: 'props', after: ['dig'], budget: 110 },
];
