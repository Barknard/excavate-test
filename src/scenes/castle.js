// Quick-build scene "castle" as plan data: its shape (how high each cell should end up, its zone, its kind of ground and
// water) and the steps the fleet takes to build it. buildplan.js lays it out, buildjob.js runs the steps.
import { SAND, SOIL, GRAVEL, CLAY, Z, TAU, clamp, sstep, mix, bump, plain } from './kit.js';

export const id = 'castle';

// a damp sand castle (a keep and four towers) inside a round moat of water
export function shape(ra, rb, rnd) {
  const K = clamp(0.17 * Math.min(ra, rb), 1.1, 1.5), HK = 0.5, TR = 0.52, HT = HK + 0.28;
  const MI = K * Math.SQRT2 + TR + 0.65, MO = MI + 1.0, WL = -0.1;
  const corner = (a, b) => Math.min(Math.hypot(Math.abs(a) - K, Math.abs(b) - K), 9);
  return {
    props: [['pebble', -MO - 0.9, MO * 0.4], ['stick', MO * 0.6, MO + 0.9]],
    towers: [[K, K], [-K, K], [K, -K], [-K, -K]],
    cell(a, b, o) {
      plain(o);
      const ax = Math.abs(a), bz = Math.abs(b), e = Math.max(ax, bz), e4 = Math.hypot(a, b);
      if (e4 > MO + 1.0) return;
      o.mode = 1; o.f = sstep(MO + 1.0, MO + 0.5, e4); o.g = SAND; o.u = SAND; o.m = 0.6;
      let S = 0;
      if (e < K + 0.45) { o.z = Z.keep; S = HK * sstep(K + 0.45, K, e); if (e < K && e > K - 0.32) S += 0.16 * (Math.sin((ax > bz ? b : a) * Math.PI / 0.5) > 0 ? 1 : 0); else if (e <= K - 0.32) S = HK - 0.1; }
      const tc = corner(a, b);
      if (tc < TR + 0.4) { o.z = Z.tower; S = Math.max(S, tc < TR - 0.25 ? HT - 0.08 : HT * sstep(TR + 0.4, TR, tc)); }
      if (e4 > MI - 0.4 && e4 < MO + 0.5) { o.z = Z.moat; S = Math.min(S, -0.42 * bump((e4 - (MI + MO) / 2) / ((MO - MI) / 2 + 0.4))); }
      if (S < WL && e4 > MI - 0.6 && e4 < MO + 0.6) { o.W = WL; o.m = 1; }
      o.S = S;
    },
  };
}

// like a real sand castle: the moat is dug and its sand heaped in the middle, loaders top up the keep and towers,
// the mixer pours the towers, then the moat is filled
export const steps = [
  { id: 'moat', kind: 'dig', zones: ['moat'], sel: 'cut', machines: ['excavator', 'backhoe'], n: 2, spoil: 'heap', kinds: ['moat'], budget: 120 },
  { id: 'heap', kind: 'spoil', of: 'moat', zones: ['keep', 'tower'], sel: 'fill', kinds: ['keep'] },
  { id: 'fill', kind: 'fill', zones: ['keep', 'tower'], sel: 'fill', machines: ['loader', 'skidsteer'], n: 1, after: ['moat'], kinds: ['keep', 'tower'], budget: 70 },
  { id: 'towers', kind: 'pour', zones: ['tower'], machines: ['mixer'], after: ['moat'], budget: 70 },
  { id: 'water', kind: 'water', zones: ['moat'], machines: ['watertruck'], after: ['fill', 'towers'], budget: 80 },
  { id: 'rocks', kind: 'props', after: ['moat'], budget: 100 },
];
