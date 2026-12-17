// How damp a shower has left the open ground of the Nature Preserve (row 42, Eddie: "why is there a weird big box
// shadow?").
//
// The rain (extras.js) wets the sim window's ground cell by cell, and the window's ground dries again as sim.js dries
// it. The far ground outside the window is never simulated, so before this it stayed dry in a shower: the window,
// damp and darker, stood out as a big dark square with hard straight edges for the twenty minutes the ground took
// to dry. This runs the very same wetting and drying for open ground that only the rain has wet, per kind of ground
// (gravel dries fast, clay slowly) and for a few resting wetnesses (a cell never dries below the wetness it rests at:
// sim.js shore, chunks.js fillInto), so the far ground's shader can show what the sim would show at any spot
// (farterrain.js, terrain.js), and chunks that leave or come into the window carry it with them (chunks.js). The
// window and the land round it then always match.
//
// The numbers are those of extras.js (rain: 0.018 a second at a full shower, up to 0.82) and sim.js stepMoisture
// (0.0007 a second x dryRate x dryMul, two stages below mStage, never slower than DRY2_MIN of the full rate).
import { GROUND } from './materials.js';

const RAIN_ADD = 0.018, RAIN_CAP = 0.82, DRY = 0.0007, DRY2_MIN = 0.2;
const G_DRY = Float32Array.from(GROUND, (g) => g.dryRate), G_MST = Float32Array.from(GROUND, (g) => 1 / g.mStage);
// rows 43, 44 (weather.js with sim.js rainBand: the rain is real water): each kind drinks what it can of the rain, as
// rainBand has it soak in (sim.js: soak x (mMax - m) x the suction term x GA_N a paced second, held as hold per unit of
// wetness), up to its own limit (row 71: clay stops short)
const PACE = 0.45, GA_K = 0.12, GA_N = 1.2;   // (sim.js WATER_PACE, GA_K, GA_N)
const G_SOAK = Float32Array.from(GROUND, (g) => g.soak), G_PSI = Float32Array.from(GROUND, (g) => g.psi);
const G_HOLD = Float32Array.from(GROUND, (g) => g.hold), G_MMAX = Float32Array.from(GROUND, (g) => g.mMax);
// the resting wetnesses followed (between them the shader blends): dry, a little damp (grass rests at 0.08), damp,
// wet, and the rain's own top. Wetter than the top, a spot is wetter than any shower makes it, and stays as it is.
export const DAMP_KNOTS = [0, 0.1, 0.25, 0.5, RAIN_CAP];
const NJ = DAMP_KNOTS.length;

export class RainDamp {
  constructor() {
    const NK = GROUND.length;
    // v[g * NJ + j]: the wetness now of open ground of kind g that rests at DAMP_KNOTS[j]
    this.v = new Float32Array(NK * NJ);
    this.reset();
  }
  reset() {
    for (let g = 0; g < GROUND.length; g++) for (let j = 0; j < NJ; j++) this.v[g * NJ + j] = DAMP_KNOTS[j];
    this.any = false;
  }
  // rain: the shower's level now (0..1), dryMul: the sim's drying speed (weather.js: faster in a sunny spell),
  // depth: with the real rain (weather.js rows 43, 44), how much falls a second where the play is (null: the old drawn
  // shower, extras.js). Returns true while anything is damper than it rests (so the far ground keeps drawing as it dries).
  step(dt, rain, dryMul = 1, depth = null) {
    if (depth !== null) rain = depth > 1e-7 ? 1 : 0;
    if (!this.any && rain <= 0.001) return false;
    const v = this.v;
    let any = false;
    for (let g = 0; g < GROUND.length; g++) for (let j = 0; j < NJ; j++) {
      const k = g * NJ + j, rest = DAMP_KNOTS[j];
      let x = v[k];
      if (depth !== null) {
        const mx = G_MMAX[g];
        if (depth > 1e-7 && x < mx) {
          const ps = G_PSI[g], cap = PACE * G_SOAK[g] * (mx - x) * (1 - ps + ps * GA_K / (x + GA_K)) * GA_N;
          x = Math.min(mx, x + (depth < cap ? depth : cap) * dt / G_HOLD[g]);
        }
      } else if (rain > 0.001 && x < RAIN_CAP) x = Math.min(RAIN_CAP, x + RAIN_ADD * rain * dt);
      const st = x * G_MST[g];
      x -= DRY * dt * dryMul * G_DRY[g] * (st >= 1 ? 1 : st * st > DRY2_MIN ? st * st : DRY2_MIN);
      if (x <= rest || (rain <= 0.001 && x < rest + 0.002)) x = rest; else any = true;   // dry again: back to rest
      v[k] = x;
    }
    this.any = any;
    return true;
  }
  // the wetness now of open ground of kind g that rests at wetness m (m itself when no shower has touched it)
  at(g, m) {
    if (!this.any || m >= RAIN_CAP) return m;
    let j = 0;
    while (j < NJ - 2 && m > DAMP_KNOTS[j + 1]) j++;
    const a = DAMP_KNOTS[j], t = (m - a) / (DAMP_KNOTS[j + 1] - a), k = g * NJ + j;
    return Math.max(m, this.v[k] + (this.v[k + 1] - this.v[k]) * t);
  }
}
