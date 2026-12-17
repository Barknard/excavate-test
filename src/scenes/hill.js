// Quick-build scene "hill" as plan data: its shape (how high each cell should end up, its zone, its kind of ground and
// water) and the steps the fleet takes to build it. buildplan.js lays it out, buildjob.js runs the steps.
import { SAND, SOIL, GRAVEL, CLAY, Z, TAU, clamp, sstep, mix, bump, plain } from './kit.js';

export const id = 'hill';

// a soil hill with a gravel path winding up it, the sand for it dug from a shallow pit beside it
export function shape(ra, rb, rnd) {
  const side = rnd() < 0.5 ? 1 : -1;
  const R = clamp(Math.min(0.38 * Math.min(ra, rb), 0.32 * ra), 2.4, 3.6), Hm = clamp(0.28 * R, 0.7, 1.0);
  const hx = side * (ra - R - 0.6) * 0.92, hz = 0;
  const H = (r) => (r < R ? Hm * 0.5 * (1 + Math.cos(Math.PI * r / R)) : 0);
  const vol = Hm * Math.PI * R * R * (0.5 - 2 / (Math.PI * Math.PI));
  // the pit: an ellipse on the other side, about as much sand as the hill needs
  const pa = clamp(0.3 * ra, 1.8, 3.2), pb = clamp(Math.sqrt(vol / 0.33 / Math.PI) ** 2 / pa, 2, 0.8 * rb), PD = clamp(vol / (0.5 * Math.PI * pa * pb), 0.35, 0.8);
  const px = -side * (ra - pa - 0.4) * 0.9, pz = 0;
  const turns = 1.1, TH = TAU * turns, th0 = rnd() * TAU, dir = rnd() < 0.5 ? 1 : -1;
  const r0 = R * 0.92, r1 = R * 0.3, PW = 0.55;
  const props = [];
  for (let n = 0; n < 3; n++) { const t = th0 + dir * (n * 2.1 + 0.4); props.push([n === 1 ? 'boulder2' : 'rock', hx + Math.cos(t) * (R + 0.9), hz + Math.sin(t) * (R + 0.9)]); }
  return {
    props, hill: { x: hx, z: hz, R },
    spiral: (step) => {   // points up the path, from its foot
      const out = [];
      for (let t = 0; t <= TH; t += step / Math.max(1, r0 - (r0 - r1) * t / TH)) { const r = r0 - (r0 - r1) * t / TH, th = th0 + dir * t; out.push([hx + Math.cos(th) * r, hz + Math.sin(th) * r]); }
      return out;
    },
    cell(a, b, o) {
      plain(o);
      const qa = a - hx, qb = b - hz, r = Math.hypot(qa, qb);
      if (r < R + 0.4) {
        o.mode = 2; o.z = Z.hill;
        let S = H(r);
        if (r < R * 0.82) { o.g = SOIL; o.u = SOIL; o.m = 0.3; }
        const rel = ((dir * (Math.atan2(qb, qa) - th0)) % TAU + TAU) % TAU;
        let best = 1e9, rs = 0;
        for (let k = 0; k < 2; k++) {
          const t = rel + k * TAU;
          if (t > TH) break;
          const rr = r0 - (r0 - r1) * t / TH, dd = Math.abs(r - rr);
          if (dd < best) { best = dd; rs = rr; }
        }
        const f = sstep(PW + 0.3, PW, best);
        if (f > 0) S = mix(S, H(rs) + 0.02, f);
        if (f > 0.5) { o.z = Z.path; o.g = GRAVEL; o.u = SOIL; o.t = 0.18; o.m = 0.15; }
        o.S = S;
        return;
      }
      const q = Math.hypot((a - px) / pa, (b - pz) / pb);
      if (q < 1.1) { o.mode = 2; o.z = Z.borrow; o.S = -PD * Math.max(0, 1 - q * q) * sstep(1.1, 0.95, q); }
    },
  };
}

export const steps = [
  { id: 'dig', kind: 'dig', zones: ['borrow'], sel: 'cut', machines: ['excavator', 'backhoe'], n: 2, spoil: 'pile', budget: 160 },
  { id: 'pile', kind: 'spoil', of: 'dig', zones: ['hill', 'path'], sel: 'fill' },
  { id: 'fill', kind: 'fill', zones: ['hill', 'path'], sel: 'fill', machines: ['loader', 'skidsteer'], n: 2, budget: 150 },
  { id: 'push', kind: 'push', how: 'inward', zones: ['hill'], machines: ['bulldozer'], after: ['dig'], paint: 'top', kinds: ['hill'], budget: 80 },
  { id: 'path', kind: 'grade', how: 'spiral', zones: ['path'], machines: ['grader'], after: ['push'], paint: 'top', kinds: ['path'], budget: 70 },
  { id: 'rocks', kind: 'props', after: ['push'], budget: 110 },
];
