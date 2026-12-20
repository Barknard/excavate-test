// The sounds of the place itself, under the machines: wind, running water, the sea, and birds in the trees.
// Web Audio blends synthesis with irregular stream takes at low levels: a bed the children barely notice,
// never a tune and never a reward. What plays follows where the camera looks, a couple of times a second:
//   wind   always a little; stronger up high (the peaks, the snowfield, the canyon rims) and when zoomed far out
//   water  a babbling brook where water moves near the middle of the view (the river, a hose trench, a breach)
//   sea    a slow wash of small waves where there is a lot of still water in view (the beach, the lake, a big pond)
//   birds  chirps now and then in the meadow, the woods, the jungle and the swamp; fewer as the sun goes down
// It costs nothing until the sound is unlocked, and its few nodes are made once. The day's end fades it with the
// rest (audio.fadeAll), so the evening goes quiet.

import { MotorMix } from './motorsound.js';
import { season } from './season.js';

const SEASON = season.now;
const LOOK = 0.5;          // seconds between looks round the view
const R = 10;              // world units round the view's middle that count for water
const TC = 1.2;            // seconds the levels take to follow (slow, so nothing jumps)

export class Ambience {
  // focus(): the world point the camera looks at; zoom(): world units across the screen; world: the preserve's
  // World (biome weights, heights), or null in the sandbox
  constructor({ audio, sand, daylight, focus, zoom, world = null, base = 0 }) {
    this.audio = audio; this.sand = sand; this.daylight = daylight;
    this.focus = focus; this.zoom = zoom; this.world = world; this.base = base;
    this.t = LOOK; this.birdT = 2; this.built = false;
    this.lv = { wind: 0, brook: 0, sea: 0, birds: 0 };
  }

  build() {
    const A = this.audio, c = A.ctx;
    this.out = c.createGain(); this.out.gain.value = 1; this.out.connect(A.master);
    // wind: brown noise through a wide band that wanders, plus a soft high whistle of it over the ground
    const w = c.createBufferSource(); w.buffer = A.brown; w.loop = true;
    this.windBP = c.createBiquadFilter(); this.windBP.type = 'bandpass'; this.windBP.frequency.value = 380; this.windBP.Q.value = 0.7;
    this.windG = c.createGain(); this.windG.gain.value = 0;
    w.connect(this.windBP).connect(this.windG).connect(this.out);
    const wh = c.createBufferSource(); wh.buffer = A.noise; wh.loop = true;
    this.whBP = c.createBiquadFilter(); this.whBP.type = 'bandpass'; this.whBP.frequency.value = 1400; this.whBP.Q.value = 6;
    this.whG = c.createGain(); this.whG.gain.value = 0;
    wh.connect(this.whBP).connect(this.whG).connect(this.out);
    // brook: white noise through three narrow bands whose pitches hop about (the bubbling), over a soft hiss
    const b = c.createBufferSource(); b.buffer = A.noise; b.loop = true;
    this.brookG = c.createGain(); this.brookG.gain.value = 0;
    const hiss = c.createBiquadFilter(); hiss.type = 'bandpass'; hiss.frequency.value = 2600; hiss.Q.value = 0.5;
    const hg = c.createGain(); hg.gain.value = 0.25;
    b.connect(hiss).connect(hg).connect(this.brookG);
    this.bub = [520, 830, 1250].map((f) => {
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = 9;
      const g = c.createGain(); g.gain.value = 0.9;
      b.connect(bp).connect(g).connect(this.brookG);
      return { bp, f };
    });
    this.brookG.connect(this.out);
    // sea: low brown noise whose level swells and falls like small waves coming in
    const s = c.createBufferSource(); s.buffer = A.brown; s.loop = true;
    const sl = c.createBiquadFilter(); sl.type = 'lowpass'; sl.frequency.value = 700;
    this.swell = c.createGain(); this.swell.gain.value = 0.5;
    this.seaG = c.createGain(); this.seaG.gain.value = 0;
    s.connect(sl).connect(this.swell).connect(this.seaG).connect(this.out);
    for (const n of [w, wh, b, s]) n.start(0, Math.random() * 1.5);
    this.falls=new MotorMix(A,this.out,null,1);
    this.wave = 0;
    this.built = true;
  }

  // a couple of times a second: what is round the view, and the levels to match
  update(dt) {
    const A = this.audio;
    if (!A.ready || !A.ctx) return;
    if (!this.built) this.build();
    const c = A.ctx, now = c.currentTime;
    // the swell of the small waves, and the brook's bubbles, move all the time
    this.wave += dt;
    if (this.lv.sea > 0.01 && this.wave > 2.6 + Math.random()) {
      this.wave = 0;
      this.swell.gain.setTargetAtTime(1, now, 0.6);
      this.swell.gain.setTargetAtTime(0.35, now + 1.3, 0.9);
    }
    if (this.lv.brook > 0.01) for (const q of this.bub) if (Math.random() < dt * 9) q.bp.frequency.setTargetAtTime(q.f * (0.75 + Math.random() * 0.6), now, 0.03);
    // birds sing now and then
    if (this.lv.birds > 0.02 && (this.birdT -= dt) <= 0) {
      this.chirp(this.lv.birds);
      this.birdT = (1.2 + Math.random() * 4.5) / (0.4 + this.lv.birds);
    }
    if ((this.t += dt) < LOOK) return;
    this.t = 0;
    const L = this.look();
    this.lv = L;
    this.windG.gain.setTargetAtTime(L.wind * 0.05, now, TC);
    this.whG.gain.setTargetAtTime(Math.max(0, L.wind - 0.35) * 0.012, now, TC);
    this.windBP.frequency.setTargetAtTime(260 + L.wind * 260 + Math.random() * 160, now, 2.5);
    this.whBP.frequency.setTargetAtTime(1100 + Math.random() * 700, now, 3);
    this.brookG.gain.setTargetAtTime(L.brook * 0.035, now, TC);
    if (L.brook > .12) A.field.play('river', 1-.48*L.drop, this.brookG,1.12-.23*L.depth);
    this.falls.drive('falls',L.drop*.14,.91+.21*L.drop-.14*L.depth,1700+L.drop*2900,.48);
    this.seaG.gain.setTargetAtTime(L.sea * 0.05, now, TC);
  }

  // what is in view: water moving and still, height, the kind of land, and how far out the camera is
  look() {
    const s = this.sand, f = this.focus(), z = Math.max(8, this.zoom() || 16);
    const near = Math.max(0, Math.min(1, 1.25 - z / 70));    // zoomed far out: the small sounds fade under the wind
    let moving = 0, still = 0, n = 0, energy=0, column=0;
    if (s.inside(f.x, f.z, -R)) {
      for (let dz = -R; dz <= R; dz += 1.25) for (let dx = -R; dx <= R; dx += 1.25) {
        if (dx * dx + dz * dz > R * R) continue;
        const x = f.x + dx, zz = f.z + dz;
        n++;
        if (!s.inside(x, zz, 0)) continue;
        const k = s.cellAt(x, zz);
        if(k<0)continue;
        const d=s.waterDepth?s.waterDepth(k):s.w[k];
        if(d<.008)continue;
        const share=s.streamArea?Math.min(1,s.stream[k]/d):0;
        const vx=(s.vx?.[k]||0)*(1-share)+(share?s.streamX[k]*share:0);
        const vz=(s.vz?.[k]||0)*(1-share)+(share?s.streamZ[k]*share:0);
        const v=Math.hypot(vx,vz);
        if(s.shore?.[k]===255 || v<=.02){still++;continue;}
        moving++;column+=d;
        // Height lost along the actual current, not altitude above sea level.
        const x1=x+vx*1.5/v,z1=zz+vz*1.5/v;
        if(!s.inside(x1,z1,0))continue;
        const fall=Math.max(0,s.surfaceAt(x,zz)-s.surfaceAt(x1,z1));
        energy+=Math.min(1,fall*1.6)*Math.min(1,v/2)*Math.min(1,d*9);
      }
    }
    n = Math.max(1, n);
    const brook = Math.min(1, (moving / n) * 7) * near;
    const sea = Math.min(1, Math.max(0, still / n - 0.12) * 2.5) * (0.4 + 0.6 * near);
    let wind = 0.18 + (1 - near) * 0.25, birds = 0;
    const g = s.inside(f.x, f.z, 0) ? s.heightAt(f.x, f.z) : this.base;
    let brookOut = brook, seaOut = sea;
    if (this.world) {
      // The static legacy river uses proximity. Live sources need moving water.
      const rv = this.world.riverAt(f.x, f.z), rd = Math.max(0,rv.d-rv.hw+2.4), riv = Math.max(0, Math.min(1, 1 - (rd - 2.4) / 9));
      if(!this.world.runoff)brookOut = Math.max(brook, riv * (0.45 + 0.55 * near));
      seaOut = Math.max(0, sea - riv * 0.7);
      const W = this.world.weights(f.x, f.z);
      // meadow, forest, jungle, mountain, canyon, desert, beach, swamp
      birds = (W[0] * 0.55 + W[1] * 1 + W[2] * 1 + W[7] * 0.7 + W[6] * 0.15) * near;
      wind += (W[3] * 0.25 + W[4] * 0.15 + W[5] * 0.12 + W[6] * 0.1);
      wind += Math.max(0, Math.min(0.45, (g - this.base) / 40));
    } else {
      wind += Math.max(0, Math.min(0.2, (g - this.base) / 30));
    }
    // Actual brink flux catches narrow cascades between the wide samples.
    // Only nearby drops add energy. Water out of view stays quiet.
    for(let i=0;i<s.fallN;i++){
      const j=7*i,r=Math.hypot(f.x-s.falls[j],f.z-s.falls[j+2]);
      if(r<R)energy+=Math.min(.9,s.falls[j+5]*s.falls[j+6]*.36)*(1-r/R);
    }
    const dusk = this.daylight ? this.daylight.mix || 0 : 0;
    birds *= Math.max(0, 1 - dusk * 1.6);
    // row 55: the season (season.js): few birds and a little more wind in winter (the jungle keeps its birds: it has
    // no winter), the most birdsong in spring
    if (SEASON === 'winter') { birds *= this.world ? 0.15 + 0.85 * (this.world.weights(f.x, f.z)[2] || 0) : 0.15; wind += 0.06; }
    else if (SEASON === 'spring') birds = birds * 1.3 + 0.03;
    else if (SEASON === 'autumn') birds *= 0.7;
    return { drop:near*Math.min(1,energy/6),depth:Math.min(1,column/Math.max(1,moving)),wind: Math.min(1, wind), brook: brookOut, sea: seaOut, birds: Math.min(1, birds) };
  }

  // one small bird: a few quick whistled notes, a different little song each time
  chirp(v) {
    const A = this.audio, c = A.ctx, t0 = c.currentTime + 0.02;
    const kind = Math.floor(Math.random() * 3), base = 2600 + Math.random() * 1800;
    const notes = kind === 0 ? 2 + Math.floor(Math.random() * 3) : kind === 1 ? 2 : 6 + Math.floor(Math.random() * 5);
    const pan = c.createStereoPanner ? c.createStereoPanner() : null;
    const g = c.createGain(); g.gain.value = 0;
    const o = c.createOscillator(); o.type = 'sine';
    if (pan) { pan.pan.value = Math.random() * 1.4 - 0.7; o.connect(g).connect(pan).connect(this.out); } else o.connect(g).connect(this.out);
    const peak = 0.012 * (0.5 + v * 0.5);
    let t = t0;
    for (let q = 0; q < notes; q++) {
      const len = kind === 2 ? 0.045 : 0.09 + Math.random() * 0.05;
      const f0 = kind === 1 ? (q === 0 ? base * 1.25 : base) : base * (0.85 + Math.random() * 0.3);
      o.frequency.setValueAtTime(f0, t);
      o.frequency.exponentialRampToValueAtTime(f0 * (kind === 0 ? 1.35 : kind === 1 ? 0.92 : 1.1), t + len);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(peak, t + len * 0.25);
      g.gain.linearRampToValueAtTime(0, t + len);
      t += len + (kind === 2 ? 0.012 : 0.05 + Math.random() * 0.06);
    }
    o.start(t0); o.stop(t + 0.05);
    o.onended = () => { for (const nd of [o, g, pan]) { if (nd) try { nd.disconnect(); } catch (e) { /* ignore */ } } };
  }
}
