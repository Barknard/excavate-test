// Row 89 (Eddie Dec 16: "the more time you go over a spot with the brush, the more you dig or fill"): the brush works
// like an airbrush. While a machine's stroke is being painted, every painted cell under the brush soaks up time, more
// at the brush's middle than at its rim, and each STEP seconds of soak is one more level there (region.js levels, the
// same 1..LEVELS the mouse wheel and the depth gauge use): a deeper dig, a higher fill. The paint goes darker as each
// level comes (paint.js draws levels darker; a level change bumps the region's version so it redraws). A quick pass
// stays at the wheel's level (1 until a grown-up turns the wheel: row 35); holding the brush on a spot keeps building
// it up from there, a level each STEP, to the top level. Lane U owns this; region.js (levels) and paint.js (drawing) are used as they are.
//   const A = new Airbrush()
//   A.start(reg, base, top)      a new stroke region; base: the level a quick pass gives (the wheel's), top: the highest
//   A.soak(x, z, r, dt) -> bool  the brush sat at (x, z), radius r, for dt seconds; true when a cell went up a level
//   A.dwelt                      the most soak any cell got (seconds): a still hold counts as a real stroke
//   A.stop()                     the stroke ended
import { CELL } from './region.js';

export const STEP = 0.7;          // seconds of soak at the brush's middle for each level past the first (a 3 m/s drag stays at 1)
export const RIM = 0.25;          // how much the brush's rim soaks, against its middle

export class Airbrush {
  constructor() { this.reg = null; this.hold = null; this.base = 1; this.top = 5; this.dwelt = 0; }
  start(reg, base = 1, top = 5) {
    this.reg = reg; this.top = Math.max(1, top | 0); this.base = Math.max(1, Math.min(this.top, base | 0)); this.dwelt = 0;
    const N = reg ? reg.n * reg.n : 0;
    this.hold = N ? new Float32Array(N) : null;
  }
  stop() { this.reg = null; this.hold = null; }
  soak(x, z, r, dt) {
    const reg = this.reg, H = this.hold;
    if (!reg || !H || !(dt > 0) || typeof reg.setLevel !== 'function') return false;
    const n = reg.n, C = CELL;
    const a0 = Math.max(0, Math.floor((x - r + reg.hx) / C)), a1 = Math.min(n - 1, Math.floor((x + r + reg.hx) / C));
    const b0 = Math.max(0, Math.floor((z - r + reg.hz) / C)), b1 = Math.min(n - 1, Math.floor((z + r + reg.hz) / C));
    let up = false;
    for (let j = b0; j <= b1; j++) {
      const zc = (j + 0.5) * C - reg.hz;
      for (let i = a0; i <= a1; i++) {
        const xc = (i + 0.5) * C - reg.hx, q = ((xc - x) ** 2 + (zc - z) ** 2) / (r * r);
        if (q > 1) continue;
        const c = j * n + i;
        if (!reg.on[c] || (reg.bad && reg.bad[c])) continue;
        const h = (H[c] += dt * (RIM + (1 - RIM) * (1 - q)));
        if (h > this.dwelt) this.dwelt = h;
        const L = Math.min(this.top, this.base + Math.floor(h / STEP));
        if (L > reg.level(c) && reg.setLevel(c, L)) up = true;
      }
    }
    if (up) reg.version++;
    return up;
  }
}
