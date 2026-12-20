import {stream} from './framework/streams.js';
const simDice=stream('weather');
// The weather over the site (Eddie: "lets add in an atmosphere layer. so far out zoom there are clouds sometimes and
// sometimes rain that you see puddles up water and sometimes sunny parts that dry it up. evaporation cycle!"; and then
// "rain should be more procedural and dynamic. not so scripted", "same for water overall", "when it rains, i can tell
// it's a layer and not real rain. the puddles don't interact with it. nothing forms over time. no little streams").
//
// Nothing here runs on a timetable. The weather is the sky's own state, moved on a little every frame:
//
//  air      how humid the air over the site is (hum, 0..1). It mixes slowly with the air round about (ha), which
//           wanders on its own over minutes, so some stretches of play are muggy and some are dry. The sun lifting
//           water off the puddles makes it more humid again (the evaporation cycle), and the clouds use it up as
//           they grow.
//  wind     a direction and a strength that both wander slowly; the clouds drift with it.
//  clouds   up to a dozen, each with its own place, size and water (q). One forms now and then where the air is humid
//           enough (more often the more humid it is, upwind of the play more often than not), grows while the air
//           feeds it, and thins and goes once the air is drier than it needs. Past Q_RAIN of water a cloud rains,
//           harder the thicker it is, and the rain uses its water up. So a shower is wherever a thick cloud is: it
//           comes over on the wind, it is heaviest under the cloud's middle and lighter at its edge, and it passes;
//           how long, how hard and how often it rains all come out of the air and the wind. Late in the play time the
//           air settles (as the day cools toward the golden hour), the clouds stop growing and the evening stays dry.
//           Nothing scary for a toddler: the rain is always soft (at most RAIN_TOP of a light shower), there is no
//           thunder and no flash, the sky stays light.
//           Drawn as soft clusters of puffs high over the map, one draw call (instanced billboards), only when zoomed
//           far out (fading as the camera comes in, so they never sit over the play); each lays a soft moving shadow
//           on the ground (a few lines added to the ground's own shader, skipped when there are none).
//  rain     real water in the sim, where the clouds are: one band of 16 rows of the sim a frame gets the rain falling
//           on it (sand.rainBand, sim.js: in drops at first, the ground darkening and drinking by its own kind, what
//           it can't drink running downhill as a sheet that gathers into rivulets, puddles starting in the dips and
//           growing, the rivulets handed to the water step itself). extras.js still draws the falling streaks round
//           the camera, dims the light and plays the soft rain sound, at the strength of the rain where the camera
//           looks; it no longer wets the ground itself.
//  sun      where no cloud is over it, the sun dries the ground (each block's own drying, sand.dryB) and evaporates
//           standing water (in the same band), more in dry air than in muggy air, less in the evening light.
//  springs  the rain over the map soaks down into the ground water, which drains away slowly; the preserve's spring
//           runs a little stronger while it is full (sand.springMul), so the river rises after a wet spell and falls.
//
// Cost: the band (16 rows of the sim) a frame while it rains on the window or run-off is still running, every fourth
// frame while puddles are only drying, only the sun's drying once the ground holds no standing water. The clouds are a
// few dozen numbers a frame and one small draw call when shown.
//
// API: new Weather({ scene, sand, extras, daylight, terrain, preserve, zoom, drawing, playing })
//   update(dt) -> busy
//   set(state, now)  test hook ('clear' | 'cloudy' | 'rain' | 'sunny'): steers the air and the clouds that way and
//                    holds them there until the next set (now: thick clouds right overhead at once, or none)
//   rainAt(x, z) (depth a second)   coverAt(x, z) (0..1)   sunAt(x, z) (0..1)
//   .state (what the sky is like where the camera looks)  .cover  .sun  .rain (extras' shower level)  .hum  .stats
//   setMode(mode) -> bool   .mode   WEATHER_MODES (row 54, the grown-ups' weather pick; lane U shows it in the parent
//                           controls and keeps the pick): 'sunny' (the default: dry air, no clouds, no rain),
//                           'random' (the air and the clouds go their own way, as above), 'cloudy' (the air holds
//                           clouds over the play, no rain), 'rain' (humid air, so thick clouds build and rain where
//                           they drift; the golden hour still stays dry). The sky moves to a pick at its own slow
//                           pace (clouds build or thin over tens of seconds), never a jump.
//   Needs sim.js's rain hooks (sand.rainBand, rows 43, 44); without them the shower is extras.js's drawn wetting again.
import * as THREE from 'three';
import { BLOCK } from './sim.js';
import { MAP_X0, MAP_X1, MAP_Z0, MAP_Z1 } from './chunks.js';
import { Waterfall } from './falls.js';
import { season } from './season.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const rnd = (a, b) => a + simDice() * (b - a);
const gauss = () => (simDice() + simDice() + simDice() + simDice() - 2) * 1.732;   // about N(0, 1)

// the air
const H_COND = 0.5;            // clouds grow where the air is more humid than this, and thin and go where it is drier
const H_T = 90;                // seconds for the site's air to mix with the air round about
const HA_MEAN = 0.64, HA_SIG = 0.12, HA_T = 280;   // the air round about: its usual humidity, how far and how slowly it wanders
const H_USE = 0.02;            // humidity a growing cloud of the usual size takes from the air, per unit of water it gains
const H_EVAP = 0.00025;        // humidity the sun's evaporation gives back, per unit of water (sim units: depth x cells)
const NO_RAIN_END = 100;       // the air settles over the last couple of minutes of play: the golden hour stays dry
const FORCED = { rain: 0.78, cloudy: 0.53, clear: 0.36, sunny: 0.22 };   // (set: the air's humidity it holds)
// the wind: its direction turns at a rate that wanders (radians a second, settling over WIND_T), its strength wanders
// round the usual (x 0.4 .. 1.6, over GUST_T)
const WIND_T = 70, WIND_TURN = 0.0009, GUST_T = 150, GUST_SIG = 0.05;
// clouds
const NC = 12, PUFFS = 6;      // the most clouds at once, puffs a cloud (72 billboards, one draw call)
const GROW = 0.12;             // how fast a cloud gains water, per unit of humidity over H_COND (and its own vigour)
const FADE = 2.5;              // ...and loses it in air drier than H_COND (x GROW)
const THIN = 0.002;            // a cloud spreads and thins this much of its water a second all the while
const Q_RAIN = 0.5, Q_FULL = 0.35;   // a cloud rains once it holds Q_RAIN of water, a full shower Q_FULL past that
const OUT_K = 0.004;           // the rain uses up this much of a cloud's water a second at a full shower
const SPAWN = 0.15;            // clouds forming a second, per unit of humidity over H_COND - 0.05
const SHADOW = 0.2;            // how much a cloud's shadow darkens the ground at most
const CLOUD_A = 0.62;          // the clouds' most opacity (always a little see-through, so nothing is hidden)
// the rain and the sun on the ground (depth units are the sim's: world units of water over a cell)
const RAIN_D = 0.0003;         // rain a second under a cloud raining a full shower (a soft one; more floods the window and
                               // keeps the water step busy on every block: 0.0012 was 47 ms a frame after a minute)...
const RAIN_TOP = 1.3;          // ...and at most this many times that, under the thickest clouds
const EVAP_D = 0.0005;         // standing water evaporated a second in full sun
const EVAP_AIR = 0.12;         // ...and in plain daylight air without the sun on it (x EVAP_D, less the more humid it is)
const DRY_SUN = 5;             // wet ground dries this many times faster again in full sun (sim.js stepMoisture)
const LIGHT_STEP = 0.08;       // how far the light moves between the redraws it asks for (about 1.5% of the sun's strength)
const SHOW_T = 4;              // the most seconds the drying puddles wait for a redraw when nothing else is drawn
const CLOUDS_DRAW = true;      // zoomed out in play, drifting clouds keep the picture drawing
// ground water (the preserve's spring): the rain over the map soaks down into it and it drains away over GW_T seconds;
// the spring runs up to SPRING_UP stronger when it is full (half way at GW_HALF)
const GW_T = 400, GW_HALF = 12, SPRING_UP = 0.35;

// row 54: the weather picks a grown-up can make (lane U's parent controls call setMode); 'sunny' is the default
export const WEATHER_MODES = ['sunny', 'random', 'cloudy', 'rain'];
const SETTLE = 0.03;           // late in the play time (or picked sunny) a cloud loses this much water a second as the air settles
const FADE_IN = 12;           // seconds a new cloud takes to fade in
const KEEP_COVER = 0.85, KEEP_RATE = 0.12, KEEP_AHEAD = 0.2;
const SHOWER = [40, 70], BREAK = [30, 50];   // the 'rain' pick: seconds of rain on the play, then a dry break (the ground drinks)       // the 'cloudy' and 'rain' picks keep a cloud forming upwind until about this much is over the play

export class Weather {
  constructor({ scene, sand, extras, daylight, terrain, preserve, zoom, drawing, playing }) {
    this.sand = sand; this.extras = extras; this.daylight = daylight; this.preserve = preserve;
    this.zoom = zoom || (() => 16);
    this.drawing = drawing || (() => true);
    this.playing = playing || (() => true);
    this.force = null; this.left = 0;   // (left: kept for old tests, which set it to hold a state; set() holds it now)
    this.hold = false;   // set() (the test hook) holds its state hard; a grown-up's pick (setMode) leaves the evening dry
    this.mode = 'sunny';   // row 54: sunny by default; the parent controls may pick another (setMode)
    this.showerT = 0; this.breakT = 0; this.showerLen = rnd(...SHOWER);   // the 'rain' pick's showers and breaks
    this.cover = 0; this.sun = 0; this.rain = 0; this.litC = 0; this.litS = 0; this.lift = 1;
    this.clock = 0;
    this.stats = { added: 0, evaporated: 0, drunk: 0, out: 0, moved: 0, woke: 0, drops: 0, formed: 0, ms: 0, frames: 0 };
    // the area the clouds live over (a little past the map's edges), their height and size, and how far upwind of
    // the play they mostly form
    if (preserve) {
      const m = 30;
      this.x0 = MAP_X0 - m; this.x1 = MAP_X1 + m; this.z0 = MAP_Z0 - m; this.z1 = MAP_Z1 + m;
      this.cy = (sand.yTop || 20) + 8; this.cr = [13, 21]; this.reach = 90;
    } else {
      this.x0 = -58; this.x1 = 58; this.z0 = -58; this.z1 = 58;
      this.cy = 15; this.cr = [9, 14]; this.reach = 50;
    }
    this.mapArea = (this.x1 - this.x0) * (this.z1 - this.z0);
    // the air: a little dry to start with, so the first clouds take a few minutes to build (then it is up to the air)
    this.ha = rnd(0.5, 0.72); this.hum = rnd(0.4, 0.5);
    this.force = 'sunny'; this.ha = this.hum = FORCED.sunny;   // row 54: the default pick (dry air, no clouds)
    const a = simDice() * Math.PI * 2;
    this.wa = a; this.wv = 0; this.wind = [Math.cos(a), Math.sin(a)];
    this.windMean = preserve ? 0.9 : 0.4;   // world units a second
    this.windSpeed = this.windMean;
    this.ground = 0;
    this.makeClouds(scene);
    this.patchGround([terrain && terrain.mesh && terrain.mesh.material, terrain && terrain.material, preserve && preserve.far && preserve.far.mesh && preserve.far.mesh.material]);
    // the rain band (see stepRain)
    const nb = sand.nb;
    this.band = -1; this.bandAt = new Float64Array(nb); this.tick = 0; this.sunBand = -1;
    this.r0 = new Float32Array(nb + 1); this.r1 = new Float32Array(nb + 1); this.ev = new Float32Array(nb); this.sunB = new Float32Array(nb);
    sand.dryB = new Float32Array(nb * nb).fill(1);
    this.bst = { rain: 0, sea: 0, drunk: 0, gone: 0, out: 0, moved: 0, wet: 0, woke: 0 };
    this.cyc = { moved: 0, wet: 0, rain: 0 }; this.last = { moved: 1, wet: 1, rain: 0 };   // this sweep of the bands so far, and the last whole sweep
    this.showT = 0; this.moved = 0; this.winRain = 0;
    // extras.js: the ground's wetting is the sim's now (rainBand), not a drawn layer (without sim.js's rain hooks the
    // drawn wetting stays, and the puddles are only the river's and the player's)
    this.real = typeof sand.rainBand === 'function';
    sand.rainSim = this.real;
    // row 60: the preserve's waterfall (falls.js), off the lip of the rock round its spring (geology.js), its mist on
    // this wind
    const geo = preserve && preserve.store && preserve.store.geo;
    this.falls = geo && geo.on && geo.fall ? new Waterfall(geo.fall, sand) : null;
    if (this.falls && scene) scene.add(this.falls.group);
    // row 55: what drifts down round the camera in this season (snow, leaves, blossom; nothing in summer)
    this.drift = season.now !== 'summer' && typeof window !== 'undefined' ? new Drift(season.now) : null;
    if (this.drift && scene) scene.add(this.drift.points);
  }

  // ---------------- the sky ----------------
  // test hook (window.excavate.weather.set('rain')): steer the air and the clouds that way, and hold them there
  set(state, now = false) {
    if (!this.steer(state, now, true)) return false;
    this.hold = true;
    return true;
  }

  // row 54: the grown-ups' weather pick. The air is steered that way and the sky follows at its own slow pace (the
  // clouds build or thin over tens of seconds), so a change is never sudden for the twins. 'random' lets the air go.
  setMode(mode) {
    if (!WEATHER_MODES.includes(mode)) return false;
    if (mode === this.mode && !this.hold) return true;
    this.mode = mode; this.hold = false;
    this.showerT = 0; this.breakT = 0;
    if (mode === 'random') this.force = null;
    else this.steer(mode, false, false);
    return true;
  }

  // the air steered toward a state (hard: at once, as the test hook does; else the site's air mixes toward it)
  steer(state, now, hard) {
    if (!FORCED[state]) return false;
    this.force = state;
    const T = FORCED[state];
    this.ha = T;
    if (hard) this.hum = state === 'rain' ? Math.max(this.hum, T) : T;
    else if (state !== 'clear' && state !== 'sunny') this.hum = Math.max(this.hum, Math.min(T, H_COND + 0.05));   // humid enough to build at once
    if (state === 'clear' || state === 'sunny') {
      if (hard) for (const cl of this.cl) if (cl.on) { if (now) cl.on = false; else cl.q = Math.min(cl.q, 0.2); }
    } else {
      // a few clouds right over where the camera looks (with now) or just upwind of it, building
      const v = this.view();
      for (let q = 0; q < (state === 'rain' ? 4 : 3); q++) {
        const up = now ? rnd(-0.15, 0.15) : rnd(0.05, 0.4), side = rnd(-0.35, 0.35);
        const x = v.x - this.wind[0] * up * this.reach - this.wind[1] * side * this.reach;
        const z = v.z - this.wind[1] * up * this.reach + this.wind[0] * side * this.reach;
        this.form(x, z, state === 'rain' ? (now ? rnd(0.75, 0.95) : rnd(0.35, 0.5)) : rnd(0.3, 0.45));
      }
    }
    if (now) {
      for (const cl of this.cl) if (cl.on) { cl.r = cl.q > Q_RAIN ? Math.min(RAIN_TOP, (cl.q - Q_RAIN) / Q_FULL) : 0; cl.f = 1; }
      this.updateClouds(0); this.viewSky();
      const R = this.extras && this.extras.rain;
      if (R) R.level = R.want = Math.min(1, this.rainView());
    }
    return true;
  }

  view() {
    const v = this.extras && this.extras.view ? this.extras.view() : null;
    return v || { x: this.sand.ox, z: this.sand.oz, r: 16 };
  }

  // a new cloud at x, z holding q of water (in the first free place)
  form(x, z, q) {
    const cl = this.cl.find((c) => !c.on);
    if (!cl) return null;
    cl.on = true; cl.x = clamp(x, this.x0 + 4, this.x1 - 4); cl.z = clamp(z, this.z0 + 4, this.z1 - 4);
    cl.q = q; cl.v = rnd(0.7, 1.35); cl.go = rnd(0.85, 1.15); cl.R0 = rnd(this.cr[0], this.cr[1]);
    cl.R = cl.R0 * (0.55 + 0.55 * Math.min(q, 1)); cl.r = 0; cl.a = 0; cl.f = 0; cl.ending = false;
    this.stats.formed++;
    return cl;
  }

  // the air, the wind and the clouds, moved on by dt (only while the site is being played)
  stepSky(dt) {
    const day = this.daylight, F = this.force;
    // the air round about wanders (slowly, round its usual), and the site's air mixes with it
    if (F) this.ha = FORCED[F];
    // a grown-up's 'cloudy' or 'rain' pick keeps the air humid enough for the clouds to build (they use it up as they grow)
    if (F && !this.hold && F !== 'clear' && F !== 'sunny') this.hum = Math.max(this.hum, F === 'rain' ? FORCED.rain - 0.1 : Math.min(FORCED[F], H_COND + 0.05));
    else this.ha = clamp(this.ha + (HA_MEAN - this.ha) * dt / HA_T + HA_SIG * Math.sqrt(2 * dt / HA_T) * gauss(), 0.15, 0.92);
    this.hum += (this.ha - this.hum) * Math.min(1, dt / H_T);
    // the warmth of the day stirs the air up and the clouds grow; it settles toward the evening
    const lift = F === 'rain' && this.hold ? 1 : day && day.sessionLength ? smooth(NO_RAIN_END * 0.6, NO_RAIN_END * 1.6, day.sessionLength - day.elapsed) : 1;
    this.lift = lift;
    // the wind turns and gusts, slowly
    this.wv += -this.wv * dt / WIND_T + WIND_TURN * Math.sqrt(dt) * gauss();
    this.wa += this.wv * dt;
    this.wind[0] = Math.cos(this.wa); this.wind[1] = Math.sin(this.wa);
    this.windSpeed = clamp(this.windSpeed + (this.windMean - this.windSpeed) * dt / GUST_T + GUST_SIG * this.windMean * Math.sqrt(dt) * gauss(), 0.4 * this.windMean, 1.6 * this.windMean);
    const wx = this.wind[0] * this.windSpeed, wz = this.wind[1] * this.windSpeed;
    // the clouds: they drift, grow or thin with the air, and rain once they are thick enough
    let mapRain = 0;
    const keepOn = !this.hold && (F === 'cloudy' || F === 'rain'), vw = keepOn ? this.view() : null, vx = vw ? vw.x : 0, vz = vw ? vw.z : 0;
    const R2ref = ((this.cr[0] + this.cr[1]) / 2) ** 2;
    for (const cl of this.cl) {
      if (!cl.on) continue;
      cl.x += wx * cl.go * dt; cl.z += wz * cl.go * dt;
      if (cl.x < this.x0 || cl.x > this.x1 || cl.z < this.z0 || cl.z > this.z1) { cl.on = false; continue; }   // gone off over the edge
      const dh = this.hum - H_COND;
      let grow = dh > 0 ? GROW * cl.v * lift * dh : GROW * FADE * dh;
      if (F === 'cloudy' && cl.q > 0.45) grow = Math.min(grow, this.hold ? 0 : -SETTLE);   // (cloudy: no rain)
      if (F === 'clear' || F === 'sunny') grow = Math.min(grow, this.hold ? -0.01 : -SETTLE);
      if (!this.hold && lift < 1) grow -= SETTLE * (1 - lift);
      // the 'cloudy' and 'rain' picks: a cloud that has drifted on past the play (or far off) thins away, so new ones
      // can form upwind and come over it in turn (there are only NC clouds)
      if (cl.ending) grow = Math.min(grow, -SETTLE);
      if (keepOn) {
        const ox = cl.x - vx, oz = cl.z - vz;
        if (ox * this.wind[0] + oz * this.wind[1] > cl.R * 1.6 || ox * ox + oz * oz > this.reach * this.reach) grow = Math.min(grow, -SETTLE);
      }   // the evening air settles: the clouds thin and the rain stops
      cl.r = cl.q > Q_RAIN ? Math.min(RAIN_TOP, (cl.q - Q_RAIN) / Q_FULL) : 0;
      cl.q += (grow - THIN * cl.q - OUT_K * cl.r) * dt;
      if (grow > 0) this.hum = Math.max(0, this.hum - grow * dt * H_USE * cl.R0 * cl.R0 / R2ref);
      if (cl.q <= 0.01) { cl.on = false; continue; }
      cl.R = cl.R0 * (0.55 + 0.55 * Math.min(cl.q, 1));
      mapRain += cl.r * Math.PI * cl.R * cl.R * 0.6;
    }
    // new clouds form where the air is humid enough: often beside a cloud that is already growing (they gather into
    // a bank of cloud, a storm), else upwind of the play more often than not (so they come over it), or anywhere
    let rate = SPAWN * Math.max(0, this.hum - H_COND + 0.05) * lift * (F === 'rain' ? 3 : 1);
    // the 'cloudy' and 'rain' picks keep the clouds coming over the play (a new one upwind while too little is overhead,
    // or for 'rain', while it isn't raining on the play)
    // the 'rain' pick: once it has rained on the play for a shower's length, a dry break before the next
    if (keepOn && F === 'rain') {
      if (this.breakT > 0) this.breakT -= dt;
      else if (this.rainView() > 0.3 && (this.showerT += dt) > this.showerLen) {
        this.breakT = rnd(...BREAK); this.showerT = 0; this.showerLen = rnd(...SHOWER);
        for (const cl of this.cl) if (cl.on && cl.r > 0) cl.ending = true;   // the showers overhead pass and thin
      }
    }
    // (cloudy: also when the sky just upwind, what comes over next, is thin, so the next cloud has faded in by then)
    const vk = keepOn ? this.view() : null, ahead = KEEP_AHEAD * this.reach;
    const keep = keepOn && lift > 0.5 && (F === 'rain' ? this.breakT <= 0 && this.rainView() < 0.9
      : this.cover < KEEP_COVER || this.coverAt(vk.x - this.wind[0] * ahead, vk.z - this.wind[1] * ahead) < KEEP_COVER);
    if (keep && simDice() < KEEP_RATE * dt) {
      // a big one, upwind in line with the play (for a shower some nearly over it: it fades in slowly, so it never pops
      // up; for cloud, beyond the sky that comes over next)
      const v = vk, up = F === 'rain' ? rnd(0, 0.4) : rnd(0.15, 0.4), side = rnd(-0.12, 0.12);
      const cl = this.form(v.x - this.wind[0] * up * this.reach - this.wind[1] * side * this.reach,
        v.z - this.wind[1] * up * this.reach + this.wind[0] * side * this.reach, F === 'rain' ? rnd(0.45, 0.6) : rnd(0.25, 0.4));
      if (cl) { cl.R0 *= 1.3; cl.go = rnd(0.6, 0.8); }
    } else if (simDice() < rate * dt) {
      const v = this.view(), u = simDice();
      let x, z, near = null;
      if (u < 0.45) { const grown = this.cl.filter((c) => c.on && c.q > 0.25); if (grown.length) near = grown[(simDice() * grown.length) | 0]; }
      if (near) {
        const a = simDice() * Math.PI * 2, d = near.R * rnd(0.8, 1.6);
        x = near.x + Math.cos(a) * d; z = near.z + Math.sin(a) * d;
      } else if (u < 0.8 || F === 'rain') {
        const up = F === 'rain' ? rnd(0, 0.5) : rnd(0.3, 1.2), side = rnd(-0.4, 0.4);
        x = v.x - this.wind[0] * up * this.reach - this.wind[1] * side * this.reach;
        z = v.z - this.wind[1] * up * this.reach + this.wind[0] * side * this.reach;
      } else { x = rnd(this.x0, this.x1); z = rnd(this.z0, this.z1); }
      this.form(x, z, rnd(0.04, 0.1));
    }
    // the ground water under the map: the rain over it soaks down, and it drains away slowly
    this.ground += (mapRain / this.mapArea * 60 - this.ground / GW_T) * dt;
    this.sand.springMul = 1 + SPRING_UP * this.ground / (this.ground + GW_HALF);
  }

  // the rain falling at x, z (depth a second): every raining cloud over it, heaviest under its middle
  rainAt(x, z) {
    let r = 0;
    for (const cl of this.cl) {
      if (!cl.on || cl.r <= 0) continue;
      const dx = x - cl.x, dz = z - cl.z, d2 = (dx * dx + dz * dz) / (cl.R * cl.R);
      if (d2 < 1) r += cl.r * (1 - smooth(0.2, 1, d2));
    }
    return r > 0 ? RAIN_D * Math.min(RAIN_TOP, r) : 0;
  }

  // the rain falling on the whole square x0, z0, size (depth a second, a mean over 6 x 6 spots)
  rainOver(x0, z0, size) {
    let r = 0;
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) r += this.rainAt(x0 + (i + 0.5) * size / 6, z0 + (j + 0.5) * size / 6);
    return r / 36;
  }

  // how much cloud is over x, z (0..1)
  coverAt(x, z) {
    let c = 0;
    for (const cl of this.cl) {
      if (!cl.on || cl.a <= 0) continue;
      const dx = x - cl.x, dz = z - cl.z, d2 = (dx * dx + dz * dz) / (cl.R * cl.R * 1.4);
      if (d2 < 1) c += cl.a * (1 - smooth(0.2, 1, d2)) * (0.6 + 0.4 * Math.min(1, cl.q / Q_RAIN));
    }
    return Math.min(1, c);
  }

  // how much sun is on x, z (0..1): none under cloud, less in muggy air and in the evening light
  sunAt(x, z, cover = this.coverAt(x, z)) {
    const day = this.daylight;
    return (1 - cover) * (0.45 + 0.55 * (1 - this.hum)) * (1 - 0.6 * (day ? day.mix : 0)) * (day && day.over ? 0.3 : 1);
  }

  // how hard it rains where the camera looks (1: a full shower)
  rainView() { const v = this.view(); return this.playing() ? this.rainAt(v.x, v.z) / RAIN_D : 0; }

  // the sky where the camera looks: how cloudy and how sunny (for the light)
  viewSky() {
    const v = this.view();
    this.cover = this.coverAt(v.x, v.z);
    this.sun = this.sunAt(v.x, v.z, this.cover);
  }

  get state() {
    return this.rainView() > 0.05 ? 'rain' : this.cover > 0.3 ? 'cloudy' : this.sun > 0.55 ? 'sunny' : 'clear';
  }

  update(dt) {
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    const playing = this.playing();
    if (playing) this.stepSky(dt);
    this.clock += dt;
    this.viewSky();
    // the light eases in small steps: a quick redraw each time it has moved a step, not a redraw every frame (battery)
    const easing = Math.abs(this.cover - this.litC) + Math.abs(this.sun - this.litS) > LIGHT_STEP;
    if (easing) { this.litC = this.cover; this.litS = this.sun; }
    // the shower drawn round the camera (extras.js): as hard as it rains where the camera looks
    const R = this.extras && this.extras.rain;
    if (R) {
      R.next = Infinity;
      R.want = Math.min(1, this.rainView());
      R.left = R.want > 0.05 ? 1 : 0;   // (an extras.js without the R.want hook: its shower on or off)
      this.rain = R.level;
    }
    const shown = this.updateClouds(dt);
    this.light();
    this.sand.evapMul = 0.3 + this.sun;   // thin films in running water dry with the sun and the air too (sim.js)
    // row 95: the sun's warmth on the ice (sim.js meltIce): in winter only on a sunny afternoon (the second half of the
    // day's play, before the golden hour), full in any warmer season
    const D = this.daylight;
    const pm = D && D.running && !D.over && D.elapsed > D.sessionLength * 0.5 && D.sessionLength - D.elapsed > 60;
    this.sand.thaw = season.now !== 'winter' ? 1 : pm ? Math.min(1, Math.max(0, (this.sun - 0.45) / 0.35)) : 0;
    const show = this.real ? this.stepRain(dt, playing) : (this.sand.dryMul = 1 + DRY_SUN * this.sun, false);   // (no rain hooks: the old drying)
    // row 42 (damp.js, the world lane's): the same shower and drying on the preserve's far ground, so the sim window
    // never stands out as a damp, dark square after a shower. The rain is passed as the shower's level and as its
    // depth a second where the camera looks (rainBand wets each kind of ground by what it drinks of that)
    const far = this.preserve && this.preserve.far, dryMul = 1 + DRY_SUN * this.sun;
    const dampMoved = far && far.stepDamp ? far.stepDamp(dt, this.rain, dryMul, this.real ? this.winRain : null) : false;
    const fallMoved = this.falls ? this.falls.update(dt, this.wind, this.daylight && this.daylight.tint) : false;
    if (this.drift) {
      // row 55: in winter what falls from the clouds is snow, so the rain's streaks round the camera (extras.js) are
      // not drawn; the snow drifting down shows it instead, as a light flurry when nothing is falling from the sky
      if (this.drift.mode === 'winter' && R && R.drops) R.drops.visible = false;
      this.drift.update(dt, this.view(), this.sand, this.wind, this.windSpeed, this.rain, this.zoom(), this.daylight);
    }
    if (typeof performance !== 'undefined') { this.stats.ms += performance.now() - t0; this.stats.frames++; }
    return fallMoved || (CLOUDS_DRAW && shown && playing) || (easing && playing) || this.rain > 0.001 || show || dampMoved;
  }

  // the light: a little softer under the clouds, a little warmer and brighter in the sun (after daylight.update, which
  // sets it all afresh each frame; extras.js dims it further for the shower itself)
  light() {
    const day = this.daylight;
    if (!day) return;
    const c = this.cover * (1 - this.rain), s = this.sun;
    if (c > 0.001) {
      day.sun.intensity *= 1 - 0.18 * c;
      day.bg.lerp(_cloudBg, 0.18 * c);
    }
    if (s > 0.001) {
      day.sun.intensity *= 1 + 0.1 * s;
      day.hemi.intensity *= 1 + 0.04 * s;
      day.tint.lerp(_sunTint, 0.12 * s);
      day.bg.lerp(_sunBg, 0.15 * s * (1 - day.mix));
    }
  }

  // ---------------- clouds, drawn ----------------
  makeClouds(scene) {
    const plane = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = plane.index; geo.setAttribute('position', plane.attributes.position);
    const NI = NC * PUFFS, puff = new Float32Array(NI * 4), idx = new Float32Array(NI);
    this.cl = [];
    for (let c = 0; c < NC; c++) {
      this.cl.push({ on: false, x: 0, z: 0, q: 0, v: 1, go: 1, R0: 10, R: 10, r: 0, a: 0, f: 0, ending: false });
      // the puffs, for a cloud of radius 1 (the shader scales them by the cloud's own size)
      for (let p = 0; p < PUFFS; p++) {
        const k = c * PUFFS + p, t = p / (PUFFS - 1) - 0.5;
        // a long low cloud: puffs in a row along x, the middle ones taller and bigger
        puff[k * 4] = t * 1.5 + rnd(-0.15, 0.15);
        puff[k * 4 + 1] = (0.5 - Math.abs(t)) * 0.45 + rnd(0, 0.1);
        puff[k * 4 + 2] = rnd(-0.3, 0.3);
        puff[k * 4 + 3] = 0.75 + (0.5 - Math.abs(t)) * 0.9 + rnd(-0.1, 0.1);
        idx[k] = c;
      }
    }
    geo.setAttribute('aPuff', new THREE.InstancedBufferAttribute(puff, 4));
    geo.setAttribute('aIdx', new THREE.InstancedBufferAttribute(idx, 1));
    geo.instanceCount = NI;
    this.clU = [];
    for (let c = 0; c < NC; c++) this.clU.push(new THREE.Vector4(0, 0, 0, 1));
    this.cloudU = { uCl: { value: this.clU }, uY: { value: this.cy }, uA: { value: 0 }, uTop: { value: new THREE.Color(1, 1, 1) }, uUnder: { value: new THREE.Color() }, uRainy: { value: new THREE.Color() } };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.cloudU, transparent: true, depthWrite: false, fog: false,
      // uCl: x, z, opacity (plus 2 x how hard it rains, 0..2, so a raining cloud's underside is a little greyer), size
      vertexShader: `attribute vec4 aPuff; attribute float aIdx; uniform vec4 uCl[${NC}]; uniform float uY;
        varying vec2 vUv; varying float vA; varying float vLift; varying float vRain;
        void main() {
          vec4 cl = uCl[int(aIdx + 0.5)];
          vec4 mv = modelViewMatrix * vec4(cl.x + aPuff.x * cl.w, uY + aPuff.y * cl.w, cl.y + aPuff.z * cl.w, 1.0);
          mv.xy += position.xy * aPuff.w * cl.w;
          vUv = position.xy; vA = fract(cl.z); vRain = floor(cl.z) * 0.25; vLift = aPuff.y / max(aPuff.w, 1e-3);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `uniform float uA; uniform vec3 uTop, uUnder, uRainy; varying vec2 vUv; varying float vA; varying float vLift; varying float vRain;
        void main() {
          float r = length(vUv) * 2.0;
          float a = (1.0 - smoothstep(0.35, 1.0, r)) * vA * uA;
          if (a < 0.004) discard;
          vec3 under = mix(uUnder, uRainy, clamp(vRain, 0.0, 1.0));
          vec3 col = mix(under, uTop, clamp(0.55 + vUv.y * 1.3 + vLift * 0.4, 0.0, 1.0));
          gl_FragColor = vec4(col, a);
        }`,
    });
    this.clouds = new THREE.Mesh(geo, mat);
    this.clouds.name = 'clouds';
    this.clouds.frustumCulled = false; this.clouds.visible = false; this.clouds.renderOrder = 8;
    this.clouds.matrixAutoUpdate = false;
    scene.add(this.clouds);
    // the shadows' uniforms, shared with the ground's shader (patchGround)
    this.shU = [];
    for (let c = 0; c < NC; c++) this.shU.push(new THREE.Vector4(0, 0, 1, 0));
    this.groundU = { uCloudSh: { value: this.shU }, uCloudOn: { value: 0 } };
    this.shAt = new Float32Array(NC * 2);   // where each shadow was drawn last (see stepRain)
  }

  updateClouds(dt) {
    const span = this.zoom();
    // shown only zoomed out: none at all in the close views, so they never sit over the play
    const zf = this.preserve ? smooth(34, 72, span) : smooth(28, 60, span);
    const day = this.daylight;
    // the sun's direction, for where the shadows fall
    let sx = 0.4, sy = 1, sz = 0.6;
    if (day) { const p = day.sun.position, q = day.sun.target.position; sx = p.x - q.x; sy = Math.max(1, p.y - q.y); sz = p.z - q.z; }
    const lift = this.cy - 3.5;
    let anyShadow = 0, any = 0, moved = 0;
    for (let c = 0; c < NC; c++) {
      const cl = this.cl[c];
      if (!cl.on) { cl.a = 0; this.clU[c].set(0, 0, 0, 1); this.shU[c].w = 0; continue; }
      // a cloud shows as it gathers water, and fades out near the edges of the area it lives over
      const e = Math.min(cl.x - this.x0, this.x1 - cl.x, cl.z - this.z0, this.z1 - cl.z);
      cl.f = Math.min(1, cl.f + dt / FADE_IN);   // a new cloud fades in, however much water it starts with (never a jump)
      cl.a = smooth(0.02, 0.3, cl.q) * smooth(cl.R * 0.3, cl.R * 1.6, e) * smooth(0, 1, cl.f);
      this.clU[c].set(cl.x, cl.z, Math.min(0.999, cl.a) + 2 * Math.round(Math.min(1, cl.r) * 2), cl.R);
      const s = SHADOW * cl.a * (1 - 0.6 * (day ? day.mix : 0)) * (0.7 + 0.3 * Math.min(1, cl.q / Q_RAIN));
      const shx = cl.x - sx / sy * lift, shz = cl.z - sz / sy * lift;
      this.shU[c].set(shx, shz, cl.R * 1.25, s);
      if (s > 0.002) moved = Math.max(moved, Math.abs(shx - this.shAt[c * 2]) + Math.abs(shz - this.shAt[c * 2 + 1]));
      anyShadow = Math.max(anyShadow, s); any = Math.max(any, cl.a);
    }
    this.groundU.uCloudOn.value = anyShadow > 0.002 ? 1 : 0;
    this.moved = moved;   // how far a shadow has drifted since it was last drawn (stepRain asks for a redraw now and then)
    const show = zf * any > 0.01;
    this.clouds.visible = show;
    if (show) {
      const u = this.cloudU;
      u.uA.value = CLOUD_A * zf;
      // soft white tops and light grey undersides, a little greyer under a raining cloud, warmed by the evening light
      const tint = day ? day.tint : _white;
      u.uTop.value.copy(_cloudTop).multiply(tint);
      u.uUnder.value.copy(_cloudUnder).multiply(tint);
      u.uRainy.value.copy(_rainUnder).multiply(tint);
    }
    return show;
  }

  // soft cloud shadows on the ground: a few lines added to the ground's toon shader (terrain.js and the preserve's
  // window and far ground), chained after its own onBeforeCompile. A dozen soft discs, skipped when there are none.
  patchGround(mats) {
    const seen = new Set();
    for (const mat of mats) {
      if (!mat || seen.has(mat) || typeof mat.onBeforeCompile !== 'function') continue;
      seen.add(mat);
      const prev = mat.onBeforeCompile, prevKey = mat.customProgramCacheKey ? mat.customProgramCacheKey.bind(mat) : () => '';
      const U = this.groundU;
      mat.onBeforeCompile = (sh, r) => {
        prev.call(mat, sh, r);
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec2 vCloudXZ;')
          .replace('#include <project_vertex>', '#include <project_vertex>\nvCloudXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', `#include <common>\nvarying vec2 vCloudXZ;\nuniform vec4 uCloudSh[${NC}];\nuniform float uCloudOn;`)
          .replace('#include <dithering_fragment>', `#include <dithering_fragment>
          if (uCloudOn > 0.5) {
            float cs = 0.0;
            for (int ci = 0; ci < ${NC}; ci++) {
              vec4 cc = uCloudSh[ci];
              vec2 cd = (vCloudXZ - cc.xy) / cc.z;
              cs += cc.w * (1.0 - smoothstep(0.2, 1.0, dot(cd, cd)));
            }
            gl_FragColor.rgb *= 1.0 - min(cs, 0.3);
          }`);
        sh.uniforms.uCloudSh = U.uCloudSh; sh.uniforms.uCloudOn = U.uCloudOn;
      };
      mat.customProgramCacheKey = () => prevKey() + '-clouds';
      mat.needsUpdate = true;
    }
    this.patched = seen.size;
  }

  // ---------------- the rain and the sun on the ground ----------------
  // One band of the sim (a row of blocks) a step: the rain falling on it from the clouds over it, at each block's
  // corners along its top and bottom edge, and the evaporation over each block from the sun on it, handed to
  // sand.rainBand (sim.js), which does the rest. The band's blocks also get their drying in the sun (sand.dryB, for
  // stepMoisture). A band a frame while it rains on the window or run-off is still running, every fourth frame while
  // puddles are only drying; with no standing water left, only the sun's drying (a row of blocks a frame). Returns
  // true now and then when something it changed is worth a redraw (when nothing else is drawing).
  stepRain(dt, playing) {
    const s = this.sand, n = s.n, nb = s.nb, B = BLOCK, dx = s.dx;
    const x0 = s.ox - s.size / 2, z0 = s.oz - s.size / 2;
    // does any raining cloud reach the window?
    let wet = false;
    if (playing) for (const cl of this.cl) {
      if (!cl.on || cl.r <= 0) continue;
      const ex = Math.max(0, Math.abs(cl.x - s.ox) - s.size / 2), ez = Math.max(0, Math.abs(cl.z - s.oz) - s.size / 2);
      if (ex * ex + ez * ez < cl.R * cl.R) { wet = true; break; }
    }
    this.winRain = wet ? this.rainOver(x0, z0, s.size) : 0;
    const L = this.last, busy = wet || L.moved > 1e-3;
    s.rainOn = busy;   // (sim.js: the water step leaves the thin sheets to rainBand meanwhile)
    this.showT += dt;
    if (!busy && L.wet < 0.05) { this.sunRow(); return false; }   // no standing water and no rain: only the sun's drying
    if (!busy && (this.tick = (this.tick + 1) % 4) !== 0) return false;
    const bj = this.band = (this.band + 1) % nb;
    const el = Math.min(3, this.clock - this.bandAt[bj]);
    this.bandAt[bj] = this.clock;
    if (el <= 0) return false;
    // the rain along the band's top and bottom edge, at each block's corners
    // (row 42: the window's ground drinks the shower as one, at the rain it gets on the whole, so the far ground round
    // it, which can't know where each cloud passed, wets just as the window's edge does: damp.js, winRain)
    // (row 95: in winter what falls is snow, so it puts no water on the ground: no puddles to freeze over the whole snow)
    const r0 = this.r0, r1 = this.r1, ev = this.ev, wr = wet && season.now !== 'winter' ? this.winRain : 0;
    r0.fill(wr); r1.fill(wr);
    const sun = this.sunRow(bj);
    // evaporation: the sun's, and a little in plain daylight air (less the more humid it is); none where it rains
    const air = EVAP_AIR * (1 - this.hum) * (this.daylight && this.daylight.over ? 0.3 : 1);
    for (let bi = 0; bi < nb; bi++) {
      const r = (r0[bi] + r0[bi + 1] + r1[bi] + r1[bi + 1]) * 0.25 / RAIN_D;
      ev[bi] = EVAP_D * (sun[bi] + air) * Math.max(0, 1 - 3 * r);
    }
    const st = this.bst;
    for (const k in st) st[k] = 0;
    s.rainBand(bj, el, busy ? 1 : 4, r0, r1, ev, st);
    const S = this.stats;
    S.added += st.rain + st.sea; S.evaporated += st.gone; S.drunk += st.drunk; S.out += st.out + st.sea; S.moved += st.moved; S.woke += st.woke;
    // the sun's evaporation makes the air more humid again (the evaporation cycle)
    this.hum = Math.min(1, this.hum + st.gone * H_EVAP);
    const C = this.cyc;
    C.moved += st.moved; C.wet += st.wet; C.rain += st.rain;
    if (bj === nb - 1) { L.moved = C.moved; L.wet = C.wet; L.rain = C.rain; C.moved = 0; C.wet = 0; C.rain = 0; }
    // a redraw now and then for the drying and the run-off (and for the shadows drifting), when nothing else draws
    if (this.showT > SHOW_T && (st.gone > 1e-3 || st.moved > 1e-3 || st.drunk > 1e-3 || this.moved > 0.5)) {
      this.showT = 0;
      for (let c = 0; c < NC; c++) { this.shAt[c * 2] = this.shU[c].x; this.shAt[c * 2 + 1] = this.shU[c].y; }
      return true;
    }
    return false;
  }

  // the sun on each block of one band (the next one in turn when bj is left out), for the ground's drying (sand.dryB)
  sunRow(bj = -1) {
    const s = this.sand, nb = s.nb, B = BLOCK, dx = s.dx, out = this.sunB;
    if (bj < 0) bj = this.sunBand = (this.sunBand + 1) % nb;
    const x0 = s.ox - s.size / 2, z = s.oz - s.size / 2 + (bj + 0.5) * B * dx;
    for (let bi = 0; bi < nb; bi++) {
      const v = this.sunAt(x0 + (bi + 0.5) * B * dx, z);
      out[bi] = v;
      s.dryB[bj * nb + bi] = 1 + DRY_SUN * v;
    }
    return out;
  }
}

const _white = new THREE.Color(1, 1, 1);
const _cloudTop = new THREE.Color('#ffffff'), _cloudUnder = new THREE.Color('#dfe6ef'), _rainUnder = new THREE.Color('#bcc8d6');
const _cloudBg = new THREE.Color('#cfdbe3'), _sunBg = new THREE.Color('#aedcf7'), _sunTint = new THREE.Color('#fff6e6');

// ---------------- row 55: snow, leaves and blossom drifting down ----------------
// Eddie: "All four, follow the calendar". Round whatever the camera looks at, a few hundred soft points drift down in
// the season's way: in winter snowflakes, a light flurry always and thicker while the clouds are letting it fall (the
// 'rain' then falls as snow: its water still reaches the ground in the sim, as wet snow would); in autumn leaves
// tumbling down, more in a breeze; in spring a few blossom petals. One draw call, moved in the shader (nothing to
// copy a frame), and never a reason to keep drawing: they move while the picture is being drawn anyway, and only the
// snow from the clouds (the shower) keeps it drawing, as the rain did. They fade out when zoomed far out.
const DRIFT = {
  winter: { n: 900, fall: 1.1, sway: 0.35, size: 0.1, base: 0.3, kind: 0 },
  autumn: { n: 120, fall: 0.9, sway: 0.9, size: 0.2, base: 0.55, kind: 1 },
  spring: { n: 70, fall: 0.6, sway: 0.7, size: 0.13, base: 0.5, kind: 2 },
};
class Drift {
  constructor(mode) {
    const D = this.D = DRIFT[mode];
    this.mode = mode; this.t = 0; this.wx = 0; this.wz = 0; this.den = D.base;
    const N = D.n, seed = new Float32Array(N * 4);
    for (let i = 0; i < N; i++) seed.set([simDice() * 2 - 1, simDice() * 2 - 1, simDice(), simDice()], i * 4);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    geo.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
    this.u = {
      uC: { value: new THREE.Vector3() }, uR: { value: 20 }, uT: { value: 0 }, uW: { value: new THREE.Vector2() },
      uA: { value: 0 }, uDen: { value: D.base }, uPx: { value: 800 }, uTint: { value: new THREE.Color(1, 1, 1) },
    };
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false, uniforms: this.u,
      vertexShader: `uniform vec3 uC; uniform vec2 uW; uniform float uR, uT, uDen, uPx; attribute vec4 seed;
        varying float vK, vRot;
        void main() {
          float H = 14.0, fall = ${D.fall.toFixed(3)} * (0.75 + 0.5 * seed.w), sway = ${D.sway.toFixed(3)};
          float ph = seed.z * 6.2832;
          float y = uC.y - 1.0 + H - mod(uT * fall + seed.z * H, H);
          float r2 = 2.0 * uR;
          float x = mod(seed.x * uR + uW.x + uR, r2) - uR + sin(uT * 0.9 + ph) * sway;
          float z = mod(seed.y * uR + uW.y + uR, r2) - uR + cos(uT * 0.7 + ph * 1.3) * sway * 0.7;
          vK = seed.w; vRot = uT * (1.0 + seed.w * 2.0) + ph;
          vec4 mv = modelViewMatrix * vec4(uC.x + x, y, uC.z + z, 1.0);
          gl_Position = projectionMatrix * mv;
          // uDen: the share of them out now (the rest wait off screen)
          // Perspective point sprites need the same depth divide as the position.
          // Bound the apparent size near the lens so the machine stays visible.
          float distanceScale = isOrthographic ? 1.0 : max(1.0,-mv.z);
          float pixels = ${D.size.toFixed(3)} * (0.7 + 0.6 * seed.w) * projectionMatrix[1][1] * uPx * .5 / distanceScale;
          float limitPx = uPx * ${D.kind===0 ? '0.009' : '0.022'};
          if (fract(seed.w * 7.13 + seed.z) < uDen && -mv.z > 1.2)
            gl_PointSize = clamp(pixels * ${D.kind===0 ? '0.61' : '1.0'}, 1.5, limitPx);
          else { gl_PointSize = 0.0; gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }
        }`,
      fragmentShader: `uniform float uA; uniform vec3 uTint; varying float vK, vRot;
        void main() {
          vec2 p = gl_PointCoord - 0.5;
          ${D.kind === 0 ? `
          float d = length(p);
          float a = 1.0 - smoothstep(0.15, 0.5, d);
          gl_FragColor = vec4(vec3(0.97, 0.985, 1.0) * uTint, a * uA);` : `
          float c = cos(vRot), s = sin(vRot);
          vec2 q = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
          float e = length(q / vec2(0.46, ${D.kind === 1 ? '0.24' : '0.3'}));
          if (e > 1.0) discard;
          vec3 col = ${D.kind === 1 ? `vK < 0.33 ? vec3(0.88, 0.47, 0.17) : vK < 0.66 ? vec3(0.8, 0.27, 0.17) : vec3(0.91, 0.7, 0.24)` : `vK < 0.6 ? vec3(1.0, 0.72, 0.82) : vec3(1.0, 0.95, 0.97)`};
          col *= mix(0.72, 1.0, 1.0 - smoothstep(0.7, 1.0, e));   // a darker rim, like the toy outline
          gl_FragColor = vec4(col * uTint, uA);`}
        }`,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false; this.points.renderOrder = 6; this.points.visible = false;
    this.points.name = 'season-drift';
  }

  // v: the view {x, z, r}; rain: the shower where the camera looks (0..1); span: world units across the screen
  update(dt, v, sand, wind, windSpeed, rain, span, day) {
    const D = this.D, u = this.u;
    this.t += dt;
    // the wind carries them along (snow and petals a little, leaves more)
    const carry = this.mode === 'autumn' ? 1.2 : 0.7;
    this.wx += wind[0] * windSpeed * carry * dt; this.wz += wind[1] * windSpeed * carry * dt;
    const want = this.mode === 'winter' ? D.base + (1 - D.base) * Math.min(1, rain * 1.3)
      : this.mode === 'autumn' ? D.base + 0.45 * Math.min(1, windSpeed / 1.5) : D.base;
    this.den += (want - this.den) * Math.min(1, dt / 3);
    const far = Math.max(0, Math.min(1, (span - 40) / 30));   // zoomed far out they fade away
    const a = (this.mode === 'winter' ? 0.9 : 1) * (1 - far);
    this.points.visible = a > 0.01;
    if (!this.points.visible) return;
    const gy = sand && sand.heightAt ? sand.heightAt(v.x, v.z) : 0;
    u.uC.value.set(v.x, Number.isFinite(gy) ? gy : 0, v.z); u.uR.value = v.r * 1.25 + 2; u.uT.value = this.t;
    u.uW.value.set(this.wx, this.wz); u.uA.value = a; u.uDen.value = this.den;
    u.uPx.value = (window.innerHeight || 800) * (window.devicePixelRatio || 1);
    if (day && day.tint) u.uTint.value.copy(day.tint);
  }
}
