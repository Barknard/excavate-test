// Row 101 (vehicles 2): a machine working hard. When the load comes on (a dozer's blade filling, a grader or plow
// cutting a full windrow, a full truck or bucket pulling away, a climb) the diesel lugs and breathes out one dark puff
// from its stack. The sound side is audio.js machineVoice.setLoad (lane A); this module turns what the machine does into
// that 0..1 load and shows the puff in step with the sound's chuff. It also shows the puff when no sound plays (before
// the first tap, sound off), with the same easing and thresholds, so the picture does not depend on the speakers.
//
// Data, per machine (spec.strain, all optional; STRAIN_BASE otherwise):
//   from   how much of the step's engine load counts as easy work (a tool returns about 0.35 driving, 0.6-0.7 working,
//          up to 1 pushing a full blade); strain = (load - from) / (1 - from)
//   full   how much a full load (bucket, bed, drum, tank) adds while it pulls away or climbs
//   puff   [count, size] of the puff (bigger machines breathe out more)
// The excavator has its own engine code (excavator.js): its digging strain goes to setHydraulics (lane A) and to
// strainPuff here.
import { clamp } from './kit.js';

export const STRAIN_BASE = { from: 0.45, full: 0.5, puff: [4, 0.28] };
let dice = 2463534242;
const ownDice = () => { dice ^= dice << 13; dice ^= dice >>> 17; dice ^= dice << 5; return (dice >>> 0) / 4294967296; };
const RISE = 0.12, FALL = 0.05, CHUFF = 0.6, REARM = 0.3, GAP = 1.6;   // as audio.js machineVoice.setLoad, so they agree

// how hard machine m works this frame, 0..1, from the step's engine load (Machine.update) and what it carries
import {payload} from '../framework/fleet.js';
import {GROUND} from '../materials.js';
export function strainOf(m, dt, load, running) {
  if (!running || m.state === 'waking') return 0;
  const S = { ...STRAIN_BASE, ...(m.spec.strain || {}) };
  let v = (load - S.from) / (1 - S.from);
  const sp = Math.abs(m.v) / Math.max(1e-4, dt);   // metres a second this frame
  const prev = m._strainSp ?? sp;
  m._strainSp = sp;
  if (sp > 0.02 && m.capacity > 0 && m.load > 0) {
    // a full machine pulling away (still slow and gaining speed) or climbing works its engine hard
    const fr = payload(m,GROUND,m.capacity);
    const pulling = sp < m.spec.speed * 0.5 && sp > prev + 1e-3;
    v += S.full * fr * ((pulling ? 1 : 0) + clamp((m.climb || 0) * 4, 0, 1));
  }
  return clamp(v, 0, 1);
}

// once a frame from Machine.update: hands the strain to the machine's voice and puffs when the load comes on
export function strainStep(m, dt, load, running) {
  const v = strainOf(m, dt, load, running);
  strainPuff(m, v, !!(m.voice && m.voice.setLoad && m.voice.setLoad(v)), dt);
  return v;
}

// the puff: eased strain v (0..1) past CHUFF after dropping under REARM, at most one a GAP; or when the sound chuffed
// this frame (heard), so the two agree. m needs puff(n, size) and optionally spec.strain.puff; dt: this frame's seconds.
export function strainPuff(m, v, heard, dt) {
  const st = m._strain || (m._strain = { e: 0, armed: true, t: -9, c: 0 });
  st.c += dt;
  st.e += (v - st.e) * (v > st.e ? RISE : FALL);
  m.strainE = st.e;   // (read by the tests)
  if (st.e < REARM) st.armed = true;
  const seen = st.armed && st.e >= CHUFF && st.c >= st.t;
  if (!heard && !seen) return false;
  st.armed = false; st.t = st.c + GAP;
  const S = (m.spec && m.spec.strain && m.spec.strain.puff) || STRAIN_BASE.puff;
  // (a puff is only for show: it draws its smoke on its own dice, so puffing never changes what else happens in the
  // game; with the shared dice a puff moved the skid steer's later turns, tools/ycyclecheck.mjs)
  showPuff(m, S[0], S[1]);
  m.puffs = (m.puffs || 0) + 1;
  return true;
}

// row 106: the strain puff above draws its smoke on these dice, so how hard an engine works never moves the game's
// shared dice (they steer routes, bites and slides). The light exhaust a running engine breathes out (Machine.update,
// excavator.js) stays on the shared dice as it always was: moving it here reshuffled every later shared roll, and the
// gap check's seeds came out differently for nothing (lanes/vehicles2/r106-v-audit.md)
export function showPuff(m, n, size) {
  const R = Math.random;
  Math.random = ownDice;
  try { m.puff(n, size); } finally { Math.random = R; }
}
