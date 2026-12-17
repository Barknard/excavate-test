// What every quick-build scene's shape is written with (scenes/*.js): kinds of ground, zones and soft-edge maths.
export const SAND = 0, SOIL = 1, GRAVEL = 2, CLAY = 3;
export const TAU = Math.PI * 2;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const mix = (a, b, t) => a + (b - a) * t;
export const bump = (x) => (x > -1 && x < 1 ? (1 - x * x) * (1 - x * x) : 0);
export const Z = { lake: 1, rim: 2, heap: 3, road: 4, shoulder: 5, hill: 6, path: 7, borrow: 8, pond: 9, lip: 10,
  stream: 11, spring: 12, meadow: 13, keep: 14, tower: 15, moat: 16, ramp: 17, pit: 18 };
export function plain(o) { o.S = 0; o.mode = 0; o.f = 1; o.z = 0; o.g = -1; o.u = -1; o.t = 0; o.m = -1; o.W = -Infinity; }
