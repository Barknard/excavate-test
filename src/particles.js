// A pool of soft particles: sand spray, billowing dust, exhaust plumes, water drops with splashes and mist.
// One draw call for all of it. Nothing allocates per frame, and every particle fades in and out (no popping).
//
// Public API (used by other files):
//   new Particles(sand)
//   .points, .uniforms.{uScale,uMap,uTint}, .dotTexture
//   spray(p, n)               sand flicked up by the bucket teeth
//   trickle(p, n)             a few grains dribbling off something
//   pour(p, groundY, n, wet)  sand pouring out of the bucket (wet 0..1 darkens it)
//   dust(p, n)                n soft layered dust billows that grow, rise a little and drift on the breeze
//   exhaust(p, n, size)       n smoke puffs; bigger size = engine under load = darker, bigger plume
//   water(p, v, n)            n water drops thrown with velocity v; they splash and mist when they land
//   update(dt)                returns true while anything is alive
// Added:
//   tapPuff(p)                a small soft ring of dust puffs where a finger taps (p.y optional)
//   splash(p, n = 6)          a water splash at p: n tiny droplets plus a little fine mist (p.y optional)
// Round 3 (Eddie's G2 + W2 picks):
//   .grains   big chunky sand grains (grains.js); spray, trickle and pour now throw mostly those
//   .waterfx  foam flecks and spreading rings on the water (waterfx.js)
//   spill(p, vol, moist, n, speed, up, dirx, dirz)  throw real sand (vol already taken from the world) as grains
//   drop(p, vol, moist, n, spread)                  let real sand fall as a stream of grains
//   (spill and drop take one more, last argument: what catches the grains in the air, a truck's bed or a bucket,
//    see grains.js; the grains' sand then goes into that load instead of onto the ground)
//   fines(p, n, wet, mat)                           a few fine specks falling with a pour of real grains (for show)
// Row 69: what the worked ground adds by itself, by kind and wetness (worked(p, n, mat); spray and pour call it):
//   dry sand, soil, clay and red rock: a puff of dust in their own colour; damp ground: no dust (it holds together);
//   soupy sand, mud and slick clay: wet clods thrown up; snow: a white powder puff; gravel: extra stones and a little
//   grit; rock: grey chips and rock dust; grass: torn green bits and dark soil; standing water: a splash and a ring.
//   woodChips(p, n, s): pale chips and sawdust where a tree is cut or pushed over (fell.js).
// Kinds of ground: spray, trickle, pour, spill and drop read p.mat (optional, an index into GROUND in sim.js) for
// what the sand is made of; it tints the grains and specks and is laid down where real sand lands. Without it
// they take the look of the ground under p.
import * as THREE from 'three';
import { softDotTexture } from './toon.js';
import { Grains } from './grains.js';
import { WaterFx } from './waterfx.js';
import { feelOf, GROUND, stoneKind } from './materials.js';

const MAX = 1400;
// kinds
const DEAD = 0, GRAIN = 1, DUST = 2, SMOKE = 3, DROP = 4, SETTLE = 5, MIST = 6, DROPLET = 7;

const C_SAND = [0.86, 0.72, 0.47], C_SAND_WET = [0.62, 0.48, 0.3];
// fine specks per kind of ground (sand, soil, gravel, clay), dry and wet
// sand, soil, gravel, clay, snow, mud, rock, red rock, grass
// Derive the entire palette from the registry, including later materials.
const finePalette = i => GROUND.map(g => new THREE.Color(g.col[i]).convertLinearToSRGB().toArray());
const C_FINE = finePalette(0), C_FINE_WET = finePalette(2);
const C_DUST = [0.9, 0.82, 0.66], C_DUST_LIGHT = [0.97, 0.92, 0.8];
const C_SMOKE_LIGHT = [0.84, 0.83, 0.82];
// dust per kind of ground: the plain dust mixed halfway to the kind's own speck colour (row 69)
const C_DUSTK = C_FINE.map((c) => c.map((v, q) => (C_DUST[q] + v) * 0.5));
const C_DUSTK_LIGHT = C_FINE.map((c) => c.map((v, q) => (C_DUST_LIGHT[q] * 2 + v) / 3));
const C_SNOW = [0.97, 0.98, 1.0], C_WOOD = [0.86, 0.72, 0.5], C_BARK = [0.45, 0.33, 0.22], C_SAWDUST = [0.93, 0.85, 0.68];
const C_TURF = [0.38, 0.55, 0.24];
const TOUCH_NAME = GROUND.map(g => g.name);
const SAND_K = 0, SOIL_K = 1, GRAVEL_K = 2, CLAY_K = 3, SNOW_K = 4, MUD_K = 5, ROCK_K = 6, RED_K = 7, GRASS_K = 8;
const C_WATER = [0.62, 0.86, 0.95], C_WATER_LIGHT = [0.8, 0.94, 1.0], C_MIST = [0.9, 0.97, 1.0];
// a gentle breeze toward the right of the screen, slowly breathing in strength
const WIND_X = 0.17, WIND_Z = -0.11;

// A lumpy, cloud-like sprite with a feathered rim (never a hard edge).
function puffTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  let s = 11;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const blob = (x, y, r, a) => {
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(255,255,255,${a})`);
    gr.addColorStop(0.6, `rgba(255,255,255,${a * 0.55})`);
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  };
  blob(64, 64, 44, 0.8);
  for (let k = 0; k < 7; k++) {
    const a = k / 7 * Math.PI * 2 + rnd() * 0.5, d = 17 + rnd() * 9, r = 19 + rnd() * 8;
    blob(64 + Math.cos(a) * d, 64 + Math.sin(a) * d, r, 0.5 + rnd() * 0.3);
  }
  g.globalCompositeOperation = 'destination-in';
  const f = g.createRadialGradient(64, 64, 0, 64, 64, 63);
  f.addColorStop(0, 'rgba(0,0,0,1)'); f.addColorStop(0.55, 'rgba(0,0,0,1)'); f.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = f; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

export class Particles {
  constructor(sand) {
    this.sand = sand;
    this.dotTexture = softDotTexture();
    this.puffTexture = puffTexture();
    this.pos = new Float32Array(MAX * 3);
    this.vel = new Float32Array(MAX * 3);
    this.col = new Float32Array(MAX * 3);
    this.size = new Float32Array(MAX);
    this.alpha = new Float32Array(MAX);
    this.aux = new Float32Array(MAX * 2);   // billow flag, sprite rotation
    this.life = new Float32Array(MAX);
    this.max = new Float32Array(MAX);
    this.kind = new Uint8Array(MAX);
    this.grow = new Float32Array(MAX);
    this.peak = new Float32Array(MAX);      // full opacity for this particle
    this.spin = new Float32Array(MAX);
    this.tmp = [0, 0, 0];
    this._feel = {};
    this.audio = null;        // row 69: audio.js, for the sound of what is worked (audio.touch); set by main.js / fell.js
    this.next = 0;            // no free slot below this one
    this.hi = -1;             // the highest slot in use
    this.alive = 0;
    this.time = 0;
    this.grains = new Grains(sand, this);
    this.waterfx = new WaterFx(sand);
    const geo = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage);
    this.aSize = new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage);
    this.aAlpha = new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage);
    this.aAux = new THREE.BufferAttribute(this.aux, 2).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.aPos);
    geo.setAttribute('color', this.aCol);
    geo.setAttribute('size', this.aSize);
    geo.setAttribute('alpha', this.aAlpha);
    geo.setAttribute('aux', this.aAux);
    this.attrs = [[this.aPos, 3], [this.aCol, 3], [this.aSize, 1], [this.aAlpha, 1], [this.aAux, 2]];
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 100);
    this.uniforms = {
      uScale: { value: 40 }, uMap: { value: this.dotTexture }, uPuff: { value: this.puffTexture },
      uTint: { value: new THREE.Color(1, 1, 1) },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: `
        attribute float size; attribute float alpha; attribute vec3 color; attribute vec2 aux;
        uniform float uScale; varying vec3 vC; varying float vA; varying vec2 vX;
        void main(){ vC = color; vA = alpha; vX = aux;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = alpha > 0.0 ? size * uScale : 0.0; }`,
      fragmentShader: `
        uniform sampler2D uMap; uniform sampler2D uPuff; uniform vec3 uTint;
        varying vec3 vC; varying float vA; varying vec2 vX;
        void main(){
          vec3 c = vC; float a;
          if (vX.x > 0.5) {
            // billow: rotated cloud sprite, lit softly from the upper left so it reads as a little volume
            vec2 pc = gl_PointCoord - 0.5;
            float s = sin(vX.y), k = cos(vX.y);
            mat2 R = mat2(k, s, -s, k);
            vec2 r = R * pc;
            a = texture2D(uPuff, r + 0.5).a;
            float b = texture2D(uPuff, r + 0.5 + R * vec2(-0.05, -0.065)).a;
            c *= clamp(0.93 + (a - b) * 1.5 + dot(pc, vec2(-0.6, -0.8)) * 0.24, 0.74, 1.14);
          } else a = texture2D(uMap, gl_PointCoord).a;
          a *= vA;
          if (a < 0.008) discard;
          gl_FragColor = vec4(c * uTint, a); }`,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
  }

  // Returns the slot used, or -1 when the pool is full (new particles are dropped rather than
  // stealing a live one, so nothing ever vanishes mid-air).
  spawn(kind, x, y, z, vx, vy, vz, size, life, color, grow = 0, peak = 1, jit = 0) {
    if (this.alive >= MAX) return -1;
    // the lowest free slot: the live particles stay packed at the start of the pool, so a frame draws and sends the
    // GPU only that part (see updatePoints)
    let i = this.next;
    while (i < MAX && this.kind[i]) i++;
    if (i >= MAX) return -1;
    this.next = i + 1;
    if (i > this.hi) this.hi = i;
    this.alive++;
    this.kind[i] = kind;
    const i3 = i * 3;
    this.pos[i3] = x; this.pos[i3 + 1] = y; this.pos[i3 + 2] = z;
    this.vel[i3] = vx; this.vel[i3 + 1] = vy; this.vel[i3 + 2] = vz;
    const d = jit ? (Math.random() - 0.5) * jit * 2 : 0;
    for (let c = 0; c < 3; c++) this.col[i3 + c] = color[c] + d + (jit ? (Math.random() - 0.5) * jit * 0.6 : 0);
    this.size[i] = size; this.life[i] = life; this.max[i] = life; this.grow[i] = grow;
    this.peak[i] = peak; this.alpha[i] = 0;
    const billow = kind === DUST || kind === SMOKE || kind === MIST;
    this.aux[i * 2] = billow ? 1 : 0;
    this.aux[i * 2 + 1] = Math.random() * 6.283;
    this.spin[i] = billow ? (Math.random() - 0.5) * 0.7 : 0;
    return i;
  }

  rnd(a) { return (Math.random() - 0.5) * a; }

  // the ground or water as drawn (row 67); 0 outside the sandbox (the preserve has its far ground there)
  ground(x, z) { const s = this.sand; return s.far || s.inside(x, z) ? s.drawnAt(x, z, true) : 0; }

  // sand flicked up by teeth or a blade: mostly big chunky grains, with a few fine specks between them
  // the kind of ground for p: mat if given, else p.mat, else -1 (unknown: the look of the ground under p)
  kindOf(p, mat) { const g = mat ?? p.mat; return g >= 0 && g < C_FINE.length ? g : -1; }
  fineColour(p, g, wet) { if (g < 0) g = this.sand.materialAt(p.x, p.z); return (wet ? C_FINE_WET : C_FINE)[g] || C_SAND; }

  spray(p, n, mat) {
    // The actual cut already travels into the bucket. Add only local
    // contact feedback, never a second ball of simulated cargo.
    if(this.time < this.nextCut) return;
    this.nextCut=this.time+.11;
    this.worked(p, Math.min(4,n), this.kindOf(p,mat), true);
  }
  trickle(p, n, mat) {
    const g = this.kindOf(p, mat);
    const wet=GROUND[g]?.delivery.moisture??.2;
    for (let k = 0; k < n; k++) {
      const gr = this.grains, r = gr.size(wet);
      gr.spawn(p.x + this.rnd(0.4), p.y, p.z + this.rnd(0.4), this.rnd(0.3), -0.2, this.rnd(0.3), r, 0, wet, undefined, g);
    }
  }
  pour(p, groundY, n, wet = 0, mat) {
    const g = this.kindOf(p, mat), c = this.fineColour(p, g, wet > 0.4);
    this.grains.drop(p.x, p.y, p.z, 0, wet, Math.max(1, Math.round(n * 0.6)), 0.5, g);
    const fine = stoneKind(g) ? 0 : Math.round(n * 0.4);
    for (let k = 0; k < fine; k++) this.spawn(GRAIN, p.x + this.rnd(0.5), p.y + this.rnd(0.15), p.z + this.rnd(0.5), this.rnd(0.3), -0.5 - Math.random(), this.rnd(0.3), 0.11 + Math.random() * 0.07, 2, c, 0, 1, 0.05);
    // dust where a dry load lands, in the load's own colour (gravel makes none, a wet load none, snow a white puff)
    const gk = g < 0 ? this.sand.materialAt(p.x, p.z) : g;
    this.touch(TOUCH_NAME[gk], p.x, p.z, n / 10, wet > 0.6 ? 'soupy' : wet > 0.3 ? 'damp' : 'dry');
    if (gk === SNOW_K) { if (Math.random() < 0.5) this.powder({ x: p.x, y: groundY + 0.05, z: p.z }, 1); }
    else if (Math.random() < 0.4 && wet < 0.6 && gk !== GRAVEL_K && gk !== MUD_K) this.dust({ x: p.x, y: groundY + 0.1, z: p.z }, 1, gk);
  }
  // real sand thrown as grains: the caller has already taken vol out of the world, and it lands where the grains do
  spill(p, vol, moist, n, speed = 2, up = 3, dirx = 0, dirz = 0, mat, to = null) { this.grains.fling(p.x, p.y, p.z, vol, moist, n, speed, up, dirx, dirz, this.kindOf(p, mat), to); }
  drop(p, vol, moist, n, spread = 0.4, mat, to = null) { this.grains.drop(p.x, p.y, p.z, vol, moist, n, spread, this.kindOf(p, mat), to); }
  fines(p, n, wet = 0, mat) {
    if(wet>.44 || this.time<this.nextFine || !GROUND[mat]?.delivery.ballistic) return;
    this.nextFine=this.time+.085;
    const c=this.fineColour(p,mat,false);
    this.spawn(GRAIN,p.x+this.rnd(.21),p.y,p.z+this.rnd(.15),this.rnd(.12),-.72,this.rnd(.12),.033,.53,c,0,.65,.02);
  }

  // Layered billows: a wide faint base puff that hugs the ground, and often a brighter one that rises over it.
  // g (optional): the kind of ground it rises from, which tints it (row 69)
  dust(p, n, g = -1) {
    const s=this.sand;
    if(!s.inside(p.x,p.z) || s.sample(s.w,p.x,p.z)>.006 || s.sample(s.m,p.x,p.z)>.34) return;
    if(g<0) g=s.materialAt(p.x,p.z);
    if(!GROUND[g]?.delivery.ballistic || g===SNOW_K || g===9 || g===14) return;
    if(this.time<this.nextDust) return;
    this.nextDust=this.time+.075;
    const c0 = g >= 0 && g < C_DUSTK.length ? C_DUSTK[g] : C_DUST, c1 = g >= 0 && g < C_DUSTK.length ? C_DUSTK_LIGHT[g] : C_DUST_LIGHT;
    for (let k = 0; k < n; k++) {
      const x = p.x + this.rnd(0.3), y = p.y + 0.05, z = p.z + this.rnd(0.3);
      this.spawn(DUST, x, y, z, this.rnd(0.5), 0.1 + Math.random() * 0.12, this.rnd(0.5), 0.16 + Math.random() * 0.08, .84 + Math.random() * .36, c0, .24, .15, 0.05);
      if (Math.random() < 0.55) this.spawn(DUST, x + this.rnd(0.18), y + 0.1, z + this.rnd(0.18), this.rnd(0.35), 0.28 + Math.random() * 0.2, this.rnd(0.35), 0.11 + Math.random() * 0.06, .75 + Math.random() * .4, c1, .19, .16, 0.04);
    }
  }
  // snow kicked up: a bright powder puff that bursts out low and settles quickly
  powder(p, n) {
    for (let k = 0; k < n; k++) {
      const a = Math.random() * 6.283, sp = 0.3 + Math.random() * 0.4;
      this.spawn(DUST, p.x + this.rnd(0.2), p.y + 0.06, p.z + this.rnd(0.2), Math.cos(a) * sp, 0.25 + Math.random() * 0.25, Math.sin(a) * sp, 0.22 + Math.random() * 0.1, 0.9 + Math.random() * 0.4, C_SNOW, 0.45, 0.5, 0.02);
    }
  }

  // Row 69: what the ground being worked at p adds by itself (see the top). n: how hard it is worked (a spray's n);
  // g: the kind being worked, or -1 for the ground under p. Its wetness is the ground's there (or soaked under water).
  worked(p, n, g = -1, silentCut = false) {
    const s = this.sand;
    if (!s.inside(p.x, p.z)) return;
    if (g < 0) g = s.materialAt(p.x, p.z);
    const water = s.sample(s.w, p.x, p.z), y = p.y === undefined ? this.ground(p.x, p.z) : p.y;
    const f = feelOf(g, water > 0.02 ? 1 : s.sample(s.m, p.x, p.z), undefined, this._feel), st = f.state;
    const q = Math.max(1, Math.round(n * 0.35));
    // its sound (audio.js rate-limits each kind): water when it is in water, else the ground's own, wet or dry
    if(!silentCut || water>.03)this.touch(water > 0.03 ? 'water' : TOUCH_NAME[g], p.x, p.z, n / 8, water > 0.03 ? 'flooded' : st);
    if (water > 0.03) {   // working in standing water: it splashes, whatever is under it
      this.splash({ x: p.x, y: s.heightAt(p.x, p.z) + water, z: p.z }, Math.min(8, 2 + q));
      if (this.waterfx) this.waterfx.ring(p.x, p.z, 0.08);
      return;
    }
    if (g === SNOW_K) { if(st!=='dry') return; this.powder({ x: p.x, y, z: p.z }, Math.min(3, q)); return; }
    if (g === GRAVEL_K) {
      this.grains.chips(p.x, y + 0.015, p.z, 1, 0.2, .43, GRAVEL_K);
      if (st === 'dry' && Math.random() < 0.25) this.dust({ x: p.x, y, z: p.z }, 1, GRAVEL_K);
      return;
    }
    if (g === ROCK_K || g === RED_K) {
      const c = C_FINE[g];
      for (let k = 0; k < Math.min(5, q + 1); k++) this.spawn(GRAIN, p.x, y + 0.05, p.z, this.rnd(.91), .62 + Math.random() * .48, this.rnd(.91), .031 + Math.random() * .016, 1.2, c, 0, 1, 0.08);
      if (st !== 'flooded' && water <= 0.03) this.dust({ x: p.x, y, z: p.z }, 1, g);
      return;
    }
    if (g === GRASS_K) {   // torn turf: green bits that flutter down slowly, and dark soil under them
      for (let k = 0; k < Math.min(5, q + 1); k++) this.spawn(GRAIN, p.x + this.rnd(0.3), y + 0.08, p.z + this.rnd(0.3), this.rnd(1), 1 + Math.random(), this.rnd(1), 0.07 + Math.random() * 0.04, 1.4, C_TURF, 0, 1, 0.08);
      this.grains.chips(p.x, y + 0.05, p.z, Math.min(2, q), 0.5, 1.2, SOIL_K);
      return;
    }
    if (g === MUD_K || st === 'soupy' || st === 'mud' || st === 'slick') {   // wet clods, thrown up heavy, no dust
      const c = C_FINE_WET[g] || C_SAND_WET;
      for (let k = 0; k < Math.min(5, q + 1); k++) this.spawn(GRAIN, p.x + this.rnd(0.2), y + 0.06, p.z + this.rnd(0.2), this.rnd(.56), .4 + Math.random() * .36, this.rnd(.56), .043 + Math.random() * .03, 1.4, c, 0, 1, 0.04);
      return;
    }
    // dry ground of a dusty kind gives a puff in its own colour; damp ground holds together and gives none
    if (st === 'dry') {
      const odds = g === SAND_K ? 0.45 : g === SOIL_K ? 0.6 : g === CLAY_K ? 0.35 : 0.5;
      if (Math.random() < odds * Math.min(1.5, n / 4)) this.dust({ x: p.x, y, z: p.z }, 1, g);
    }
  }

  // the sound of something worked at (x, z), strength 0..1, state its wetness (materials.js feelOf state, or
  // 'flooded'; audio.js picks squelch, slush or splash from it). Nothing when no audio is set.
  touch(kind, x, z, v, state) {
    const A = this.audio;
    if (A && A.touch) A.touch(kind, x, z, v < 0.2 ? 0.2 : v > 1 ? 1 : v, state);
  }

  // a tree cut or pushed over at (p.x, p.z): pale wood chips and bark flicked out, and a puff of sawdust (row 69)
  woodChips(p, n, sc = 1) {
    this.touch('chips', p.x, p.z, n / 8);
    for (let k = 0; k < n; k++) {
      const a = Math.random() * 6.283, sp = (0.8 + Math.random() * 1.2) * Math.min(1.4, sc);
      this.spawn(GRAIN, p.x + Math.cos(a) * 0.15 * sc, p.y, p.z + Math.sin(a) * 0.15 * sc, Math.cos(a) * sp, 1.2 + Math.random() * 1.2, Math.sin(a) * sp, 0.06 + Math.random() * 0.05, 1.3, k % 3 ? C_WOOD : C_BARK, 0, 1, 0.06);
    }
    this.spawn(DUST, p.x, p.y, p.z, this.rnd(0.3), 0.15, this.rnd(0.3), 0.22 * sc, 1.4, C_SAWDUST, 0.3, 0.32, 0.04);
  }

  // size ~0.12 is idling, ~0.35 is a hard push: the harder it works the darker and bigger the plume.
  exhaust(p, n, size) {
    const load = Math.min(1, Math.max(0, (size - 0.12) / 0.23));
    const g = 0.47 - 0.2 * load, c = this.tmp;
    for (let k = 0; k < n; k++) {
      c[0] = g; c[1] = g * 0.985; c[2] = g * 0.96;
      this.spawn(SMOKE, p.x + this.rnd(0.05), p.y, p.z + this.rnd(0.05), this.rnd(0.25), 0.8 + Math.random() * 0.6, this.rnd(0.25), size * 1.1, 1.7 + Math.random() * 0.8, c, size * 1.1 + 0.1, 0.4 + 0.12 * load, 0.035);
      if (Math.random() < 0.6) {
        const g2 = g + 0.08;
        c[0] = g2; c[1] = g2 * 0.985; c[2] = g2 * 0.96;
        this.spawn(SMOKE, p.x + this.rnd(0.12), p.y + 0.06, p.z + this.rnd(0.12), this.rnd(0.35), 0.55 + Math.random() * 0.4, this.rnd(0.35), size * 0.75, 1.4 + Math.random() * 0.7, c, size * 1.1 + 0.08, 0.3 + 0.1 * load, 0.035);
      }
    }
  }

  water(p, v, n) {
    for (let k = 0; k < n; k++) this.spawn(DROP, p.x, p.y, p.z, v.x + this.rnd(0.35), v.y + this.rnd(0.25), v.z + this.rnd(0.35), 0.07 + Math.random() * 0.04, 2, C_WATER, 0, 1, 0.03);
  }

  splash(p, n = 6) {
    const y = (p.y === undefined ? this.ground(p.x, p.z) : p.y) + 0.03;
    for (let k = 0; k < n; k++) {
      const a = Math.random() * 6.283, sp = 0.5 + Math.random() * 0.7;
      this.spawn(DROPLET, p.x, y, p.z, Math.cos(a) * sp, 1.1 + Math.random() * 1.1, Math.sin(a) * sp, 0.035 + Math.random() * 0.025, 0.9, C_WATER_LIGHT, 0, 0.95, 0.02);
    }
    const m = 1 + (n > 3 ? 1 : 0) + (n > 8 ? 1 : 0);
    for (let k = 0; k < m; k++) this.spawn(MIST, p.x + this.rnd(0.2), y + 0.04, p.z + this.rnd(0.2), this.rnd(0.3), 0.15 + Math.random() * 0.15, this.rnd(0.3), 0.14 + Math.random() * 0.08, 0.8 + Math.random() * 0.4, C_MIST, 0.32, 0.3, 0.03);
  }

  tapPuff(p) {
    const y = (p.y === undefined ? this.ground(p.x, p.z) : p.y) + 0.04;
    const n = 8, a0 = Math.random() * 6.283;
    for (let k = 0; k < n; k++) {
      const a = a0 + k / n * 6.283, c = Math.cos(a), s = Math.sin(a), sp = 0.6 + Math.random() * 0.2;
      this.spawn(DUST, p.x + c * 0.1, y, p.z + s * 0.1, c * sp, 0.1 + Math.random() * 0.08, s * sp, 0.12 + Math.random() * 0.04, 0.9 + Math.random() * 0.3, C_DUST, 0.3, 0.32, 0.05);
    }
  }

  kill(i) { this.kind[i] = DEAD; this.alpha[i] = 0; this.alive--; if (i < this.next) this.next = i; }

  // everything in the air disappears at once (sand reset): grains vanish without leaving sand, since the sand is about to be smoothed anyway
  clear() {
    for (let i = 0; i < MAX; i++) if (this.kind[i]) this.kill(i);
    this.aAlpha.needsUpdate = true;
    this.grains.clear();
    this.waterfx.clear();
  }

  // a falling thing reached the ground: it rests and fades instead of vanishing
  land(i, k, x, g, z) {
    this.kind[i] = SETTLE;
    if(k===GRAIN && this.pos[i*3+1]<g-.12){this.kill(i);return;}
    this.pos[i * 3 + 1] = g + 0.01;
    this.life[i] = this.max[i] = k === GRAIN ? 0.28 : 0.16;
    this.peak[i] = this.alpha[i];
    if (k === GRAIN) {
      if (Math.random() < 0.07) this.spawn(DUST, x, g + 0.03, z, this.rnd(0.25), 0.08, this.rnd(0.25), 0.08, 0.7, C_DUST, 0.24, 0.2, 0.05);
    } else if (k === DROP) {
      const r = Math.random();
      if (r < 0.5) this.spawn(MIST, x + this.rnd(0.1), g + 0.05, z + this.rnd(0.1), this.rnd(0.25), 0.12 + Math.random() * 0.1, this.rnd(0.25), 0.12 + Math.random() * 0.06, 0.7 + Math.random() * 0.3, C_MIST, 0.3, 0.22, 0.03);
      const nd = r < 0.3 ? 2 : 1;
      for (let d = 0; d < nd; d++) {
        const a = Math.random() * 6.283, sp = 0.4 + Math.random() * 0.5;
        this.spawn(DROPLET, x, g + 0.03, z, Math.cos(a) * sp, 0.8 + Math.random() * 0.8, Math.sin(a) * sp, 0.03 + Math.random() * 0.02, 0.7, C_WATER_LIGHT, 0, 0.9, 0.02);
      }
    }
  }

  update(dt) {
    const more = this.grains.update(dt) | this.waterfx.update(dt);
    return this.updatePoints(dt) || !!more;
  }

  updatePoints(dt) {
    if (!this.alive) { if (this.hi >= 0) { this.hi = -1; this.points.geometry.setDrawRange(0, 0); } return false; }
    this.time += dt;
    const P = this.pos, V = this.vel, C = this.col;
    const wx = WIND_X * (0.75 + 0.25 * Math.sin(this.time * 0.37));
    const wz = WIND_Z * (0.75 + 0.25 * Math.sin(this.time * 0.23 + 1.3));
    const lighten = Math.min(1, dt * 0.7);
    let hi = -1;
    const top0 = this.hi;
    for (let i = 0; i <= top0; i++) {
      const k = this.kind[i];
      if (!k) continue;
      this.life[i] -= dt;
      if (this.life[i] <= 0) { this.kill(i); continue; }
      hi = i;
      const i3 = i * 3;
      const t = this.life[i] / this.max[i];   // 1 at birth, 0 at the end
      const age = this.max[i] - this.life[i];
      if (k === GRAIN || k === DROP || k === DROPLET) {
        V[i3 + 1] -= 9 * dt;
        P[i3] += V[i3] * dt; P[i3 + 1] += V[i3 + 1] * dt; P[i3 + 2] += V[i3 + 2] * dt;
        const x = P[i3], z = P[i3 + 2];
        const g = this.ground(x, z);
        this.alpha[i] = this.peak[i] * Math.min(1, age * 20) * Math.min(1, t * 4);
        if (P[i3 + 1] < g) this.land(i, k, x, g, z);
      } else if (k === SETTLE) {
        this.alpha[i] = this.peak[i] * t;
        // An already deposited speck can fall or be buried, never ride new fill.
        const g=this.sand.drawnAt(P[i3],P[i3+2])+.01;
        P[i3+1]=Math.min(P[i3+1],g);
        this.size[i] *= 1 - dt * 1.5;
      } else {
        // billows: drag, a slow rise, eased growth, and the breeze carrying them more as they age
        const drag = k === SMOKE ? 0.6 : (k === MIST ? 1.2 : 1.5);
        const f = 1 - drag * dt;
        V[i3] *= f; V[i3 + 2] *= f; V[i3 + 1] *= 1 - 0.5 * dt;
        const w = (1 - t) * (k === SMOKE ? 1.4 : 1);
        P[i3] += (V[i3] + wx * w) * dt; P[i3 + 1] += V[i3 + 1] * dt; P[i3 + 2] += (V[i3 + 2] + wz * w) * dt;
        this.size[i] += this.grow[i] * dt * (0.35 + t);
        this.aux[i * 2 + 1] += this.spin[i] * dt;
        let fin = Math.min(1, age / (k === MIST ? 0.12 : 0.22));
        fin = fin * fin * (3 - 2 * fin);
        let fout = Math.min(1, t * 2.2);
        fout = fout * fout * (3 - 2 * fout);
        this.alpha[i] = this.peak[i] * fin * fout;
        if (k === SMOKE) { // smoke lightens toward a soft pale grey as it rises and thins
          C[i3] += (C_SMOKE_LIGHT[0] - C[i3]) * lighten;
          C[i3 + 1] += (C_SMOKE_LIGHT[1] - C[i3 + 1]) * lighten;
          C[i3 + 2] += (C_SMOKE_LIGHT[2] - C[i3 + 2]) * lighten;
        }
      }
    }
    // draw and send only the packed live part of the pool (a few hundred points, not all 1400)
    // (anything spawned during the loop, a puff where a grain landed, sits above top0 and is drawn from the next frame)
    const top = Math.max(top0, this.hi) + 1;
    this.hi = Math.max(hi, this.hi > top0 ? this.hi : -1);
    this.points.geometry.setDrawRange(0, top);
    for (const [a, c] of this.attrs) { a.clearUpdateRanges(); a.addUpdateRange(0, top * c); a.needsUpdate = true; }
    return true;
  }
}
