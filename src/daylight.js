// The light over the sandbox: bright day, then a slow golden hour, then dusk.
// There is no clock on screen. The only sign that play time is ending is the sky warming up.
// Row 55: the day's light follows the season (season.js, picked once at load): summer is the light it always was; a
// winter day is a low, pale sun in a cool sky with the snow throwing light back up; autumn is a warm, lower sun;
// spring a fresh, bright one. Only the daytime light changes: every season ends in the same golden hour and dusk.
import * as THREE from 'three';
import { season } from './season.js';

const DAY = {
  summer: { sun: '#fff3df', sunI: 2.2, elev: 55, sky: '#dfeeff', ground: '#c9b48a', hemiI: 1.4, bg: '#bfe3f5', tint: '#ffffff' },
  spring: { sun: '#fff8e8', sunI: 2.15, elev: 50, sky: '#e2f2ff', ground: '#b9c08a', hemiI: 1.42, bg: '#c4e8f7', tint: '#fbfff8' },
  autumn: { sun: '#ffe2b8', sunI: 2.05, elev: 40, sky: '#eee4d4', ground: '#bf9a6a', hemiI: 1.35, bg: '#cde0ea', tint: '#fff6ea' },
  winter: { sun: '#f3f6ff', sunI: 1.9, elev: 30, sky: '#e8f0fb', ground: '#e6edf5', hemiI: 1.6, bg: '#d6e6f2', tint: '#f4f8ff' },
};
const KEYS = {
  day:    DAY[season.now] || DAY.summer,
  golden: { sun: '#ffc46b', sunI: 2.0, elev: 25, sky: '#ffd9a8', ground: '#b08060', hemiI: 1.1, bg: '#f6c98f', tint: '#fff0d8' },
  dusk:   { sun: '#ff7a4a', sunI: 0.6, elev: 6,  sky: '#5a5f9a', ground: '#3a2f3a', hemiI: 0.9, bg: '#4a4f7e', tint: '#b9b2d8' },
};
if (season.now === 'winter') KEYS.golden.elev = 18;   // the winter sun is already low: its golden hour sits lower still
for (const k of Object.values(KEYS)) for (const f of ['sun', 'sky', 'ground', 'bg', 'tint']) k[f] = new THREE.Color(k[f]);

const WARM = 120;     // seconds of golden light before the end
const DUSK = 25;      // seconds from gold to dusk
const MORN_COL = new THREE.Color('#fff0d4');
const AFT_COL = new THREE.Color('#ffe6c2');

export class Daylight {
  constructor(scene, worldSize) {
    this.scene = scene;
    this.size = worldSize;
    this.hemi = new THREE.HemisphereLight(0xdfeeff, 0xc9b48a, 1.4);
    scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff3df, 2.2);
    this.sun.castShadow = true;
    const sh = this.sun.shadow;
    sh.mapSize.set(2048, 2048);
    sh.bias = -0.0005;
    sh.normalBias = 0.025;
    const cam = sh.camera;
    cam.left = -10; cam.right = 10; cam.top = 10; cam.bottom = -10; cam.near = 1; cam.far = 130;
    scene.add(this.sun);
    scene.add(this.sun.target);
    this.bg = new THREE.Color();
    this.tint = new THREE.Color(1, 1, 1);
    this.focus = new THREE.Vector3();
    this.sessionLength = 0;   // 0 = no timer (the default); a grown-up can set one
    this.sunlight = 'auto';
    this.orbitD = 45;
    this.reset();
  }

  reset() {
    this.elapsed = 0;          // seconds of play counted so far
    this.dayClock = 0;
    this.running = false;      // starts on the first touch
    this.over = false;
    this.sunrise = 1;          // 0..1 eases in after a new session
    this.mix = 0;
  }

  start() { this.running = true; }

  // where the shadows are needed most: the part of the site the camera is looking at
  setFocus(x, z) { this.focus.set(x, 0, z); }

  setExtent(r) {
    r = Math.max(8, Math.min(115, r));
    const sh = this.sun.shadow, sc = sh.camera;
    sc.left = -r; sc.right = r; sc.top = r; sc.bottom = -r;
    this.orbitD = Math.max(45, r * 1.25);
    sc.near = 1; sc.far = this.orbitD * 2 + r + 30;
    sh.bias = -0.0014;
    sh.normalBias = Math.max(0.06, r * 0.0035);
    sc.updateProjectionMatrix();
  }

  update(dt) {
    if (this.running && !this.over && !this.paused) {
      this.elapsed += dt;   // paused while the phone is upright
      if (this.sessionLength === 0 && this.sunlight === 'auto') this.dayClock = (this.dayClock + dt) % 720;
    }
    if (this.sunrise < 1) this.sunrise = Math.min(1, this.sunrise + dt / 4);
    const left = this.sessionLength > 0 ? this.sessionLength - this.elapsed : Infinity;
    let a, b, k;
    if (this.sunlight === 'dusk') { a=KEYS.golden; b=KEYS.dusk; k=.94; }
    else if (left > WARM) { a = KEYS.day; b = KEYS.day; k = 0; }
    else if (left > DUSK) { a = KEYS.day; b = KEYS.golden; k = 1 - (left - DUSK) / (WARM - DUSK); k = k * k * (3 - 2 * k); }
    else { a = KEYS.golden; b = KEYS.dusk; k = 1 - Math.max(0, left) / DUSK; k = k * k * (3 - 2 * k); }
    if (left <= 0 && !this.over) { this.over = true; this.justEnded = true; }
    this.mix = this.sunlight === 'dusk' ? .97 : left > WARM ? 0 : (left > DUSK ? 0.5 * k : 0.5 + 0.5 * k);

    const L = (f) => a[f].clone().lerp(b[f], k);
    const n = (f) => a[f] + (b[f] - a[f]) * k;
    // fade up from dusk when a new session starts
    const r = this.sunrise;
    const mixC = (c, f) => r < 1 ? KEYS.dusk[f].clone().lerp(c, r) : c;
    const mixN = (v, f) => r < 1 ? KEYS.dusk[f] + (v - KEYS.dusk[f]) * r : v;

    this.sun.color.copy(mixC(L('sun'), 'sun'));
    this.sun.intensity = mixN(n('sunI'), 'sunI');
    this.hemi.color.copy(mixC(L('sky'), 'sky'));
    this.hemi.groundColor.copy(mixC(L('ground'), 'ground'));
    this.hemi.intensity = mixN(n('hemiI'), 'hemiI');
    this.bg.copy(mixC(L('bg'), 'bg'));
    this.tint.copy(mixC(L('tint'), 'tint'));

    let elevDeg, azDeg;
    if (this.sunlight === 'dusk') {
      elevDeg = 9; azDeg = 34;
    } else if (this.sunlight === 'morning') {
      elevDeg = 28; azDeg = -58;
      if (left > WARM) this.sun.color.lerp(MORN_COL, 0.25);
    } else if (this.sunlight === 'noon') {
      elevDeg = 58; azDeg = -20;
    } else if (this.sunlight === 'afternoon') {
      elevDeg = 30; azDeg = 46;
      if (left > WARM) this.sun.color.lerp(AFT_COL, 0.30);
    } else if (this.sessionLength === 0) {
      const ang = this.dayClock * Math.PI * 2 / 720;
      azDeg = -12 - 36 * Math.cos(ang);
      elevDeg = Math.max(26, Math.min(60, mixN(n('elev'), 'elev') + 6 * Math.sin(ang)));
    } else {
      azDeg = -35 + 40 * this.mix;   // the sun swings round a little as it sets
      elevDeg = mixN(n('elev'), 'elev');
    }
    const elev = THREE.MathUtils.degToRad(elevDeg);
    const az = THREE.MathUtils.degToRad(azDeg);
    const d = this.orbitD || 45;
    const f = this.focus;
    this.sun.position.set(f.x + Math.cos(elev) * Math.sin(az) * d, Math.sin(elev) * d, f.z + Math.cos(elev) * Math.cos(az) * d);
    this.sun.target.position.copy(f);
    this.sun.target.updateMatrixWorld();
    return (this.mix > 0 && !this.over) || r < 1;
  }
}
