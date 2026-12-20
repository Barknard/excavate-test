import {stream} from './framework/streams.js';
const simDice=stream('extras');
// Little things that make the sandbox feel alive. All calm: no score, no prizes, no reward sounds, nothing that
// flashes. Each one is cheap enough for a 2019 iPad (a handful of small models, a few height samples a frame).
//
//  toys      rubber ducks, dinosaur bones and a treasure chest buried in the sand. Dig the sand off one and it pops up
//            onto the surface; machines nudge it aside; a duck floats on water and drifts with the flow.
//  castles   the bucket tapped on wet sand turns out a sandcastle (tap a castle again for a tower on top). A machine
//            driving through it, water reaching it or the sand under it being dug away crumbles it back into sand.
//  helpers   a seagull that lands on the tallest pile, crabs that pop out of wet sand and scuttle sideways, and a
//            worker in a hard hat who keeps a safe distance from the machines and waves.
//  mud       machines driving through wet sand pick up mud splats, which wash off when they drive into water.
//  rain      now and then a gentle shower: the light dims, the sand darkens as it gets wet, puddles ripple.
//
// API: new Extras({ sand, fleet, particles, audio, daylight, view, asleep })  .group goes in the scene
//   update(dt, time) -> busy   poke(worldPoint) -> true if it touched a toy or a helper
//   stamp(worldPoint, brushR) -> true if a castle was made   onSelect(machine)   reset()   newDay()
//   serialize() / load(saved)   rain.level (0..1, for tests)
import * as THREE from 'three';
import { toon, PartBuilder } from './toon.js';
import { rubble, stoneCovered } from './fell.js';   // row 61: a cracked rock's lost stone lies as gravel

const AZ = Math.PI / 4;                                  // the camera's direction (as in main.js)
const TO_CAM = [Math.sin(AZ), Math.cos(AZ)];             // on the ground, toward the viewer
const RIGHT = [Math.cos(AZ), -Math.sin(AZ)];             // on the ground, screen right
const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ease = (t) => t * t * (3 - 2 * t);
const rnd = (a, b) => a + simDice() * (b - a);

// ------------------------------------------------------------------ models
let M = null;
function mats() {
  if (M) return M;
  M = {
    duck: toon(0xffd23f), orange: toon(0xff8a1f), black: toon(0x2a2118), white: toon(0xfbfaf4),
    bone: toon(0xf1e6c8), boneDark: toon(0x6f6048),
    wood: toon(0x9a5f2c), woodDark: toon(0x5e3a1c), gold: toon(0xf2c230), coin: toon(0xffd95a, { emissive: 0x4a3000 }),
    castle: toon(0xc7a066), castleDark: toon(0x6a4c2c), flag: toon(0xe94b3c, { side: THREE.DoubleSide }), stick: toon(0xeadbb4),
    gullWing: toon(0xb9c3cc), gullTip: toon(0x34383c),
    crab: toon(0xe2553a), crabDark: toon(0xb53a27),
    skin: toon(0xf1c19a), vest: toon(0xff7a1a), stripe: toon(0xf6f3b0), pants: toon(0x3b5a8a), boot: toon(0x5a3a22), hat: toon(0xffcc00),
    mud: toon(0x5a3d24),
    rockGrey: toon(0xa3a7ab), rockTan: toon(0xc9b38f), rockDark: toon(0x858b91), rockLight: toon(0xd8d2c4),
    bark: toon(0x7d5230), barkDark: toon(0x5a3a20), woodEnd: toon(0xe0c08a), leaf: toon(0x72c04c), leafDark: toon(0x4f9a35),
  };
  return M;
}
const sph = (r, sx = 1, sy = 1, sz = 1, w = 12, h = 9) => new THREE.SphereGeometry(r, w, h).scale(sx, sy, sz);
const box = (x, y, z) => new THREE.BoxGeometry(x, y, z);
const cyl = (r0, r1, h, n = 10) => new THREE.CylinderGeometry(r0, r1, h, n);
function built(fn, thick = 0.016) { const pb = new PartBuilder(); fn(pb, mats()); return pb.build(new THREE.Group(), { thickness: thick }); }

const TEMPLATES = new Map();
function template(kind, make) {
  let t = TEMPLATES.get(kind);
  if (!t) { t = make(); TEMPLATES.set(kind, t); }
  return t.clone(true);
}

// h: height, r: how far it reaches from its middle
const TOYS = {
  duck: { h: 0.6, r: 0.38, make: () => built((pb, m) => {
    pb.add(sph(1, 0.3, 0.22, 0.38), m.duck, 0, 0.21, 0);
    pb.add(sph(0.17), m.duck, 0, 0.45, 0.17);
    pb.add(new THREE.ConeGeometry(0.075, 0.17, 8).rotateX(Math.PI / 2), m.orange, 0, 0.42, 0.37);
    pb.add(new THREE.ConeGeometry(0.1, 0.2, 7), m.duck, 0, 0.33, -0.36, -0.95, 0, 0);
    for (const s of [-1, 1]) {
      pb.add(sph(1, 0.06, 0.11, 0.2), m.duck, s * 0.27, 0.25, -0.03);
      pb.add(sph(0.032), m.black, s * 0.085, 0.5, 0.29, 0, 0, 0, false);
    }
  }) },
  bone: { h: 0.24, r: 0.5, make: () => built((pb, m) => {
    pb.add(cyl(0.075, 0.075, 0.82, 9).rotateZ(Math.PI / 2), m.bone, 0, 0.12, 0);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) pb.add(sph(0.12), m.bone, sx * 0.43, 0.12, sz * 0.075);
  }) },
  skull: { h: 0.45, r: 0.45, make: () => built((pb, m) => {
    pb.add(sph(1, 0.3, 0.24, 0.34), m.bone, 0, 0.25, -0.06);
    pb.add(sph(1, 0.21, 0.15, 0.3), m.bone, 0, 0.17, 0.27);
    pb.add(box(0.3, 0.06, 0.4), m.bone, 0, 0.05, 0.2);
    pb.add(new THREE.ConeGeometry(0.06, 0.2, 7).rotateX(-0.5), m.bone, 0, 0.33, 0.33);
    for (const s of [-1, 1]) {
      pb.add(sph(0.075), m.boneDark, s * 0.15, 0.31, 0.11, 0, 0, 0, false);
      pb.add(sph(0.03), m.boneDark, s * 0.06, 0.24, 0.55, 0, 0, 0, false);
      for (let k = 0; k < 3; k++) pb.add(new THREE.ConeGeometry(0.028, 0.08, 5).rotateX(Math.PI), m.white, s * 0.13, 0.07, 0.24 + k * 0.1, 0, 0, 0, false);
    }
  }) },
  chest: { h: 0.66, r: 0.5, make: () => {
    const g = built((pb, m) => {
      pb.add(box(0.8, 0.4, 0.52), m.wood, 0, 0.2, 0);
      for (const x of [-0.28, 0.28]) pb.add(box(0.07, 0.42, 0.54), m.gold, x, 0.2, 0);
      pb.add(box(0.12, 0.14, 0.04), m.gold, 0, 0.32, 0.27);
      pb.add(box(0.72, 0.06, 0.44), m.coin, 0, 0.38, 0, 0, 0, 0, false);
      for (let k = 0; k < 5; k++) pb.add(cyl(0.06, 0.06, 0.02, 10), m.coin, -0.25 + k * 0.12, 0.42, (k % 2 ? 0.08 : -0.06), 0.3, 0, 0.2 * k, false);
    });
    const lid = built((pb, m) => {
      pb.add(new THREE.CylinderGeometry(0.26, 0.26, 0.8, 12, 1, false, 0, Math.PI).rotateZ(Math.PI / 2), m.wood, 0, 0, 0.26);
      for (const x of [-0.28, 0.28]) pb.add(new THREE.CylinderGeometry(0.27, 0.27, 0.07, 12, 1, false, 0, Math.PI).rotateZ(Math.PI / 2), m.gold, x, 0, 0.26);
    });
    lid.name = 'lid'; lid.position.set(0, 0.4, -0.26);
    g.add(lid);
    return g;
  } },
};
const TOY_SET = ['duck', 'duck', 'duck', 'bone', 'bone', 'skull', 'chest'];

// ---- things lying on the sand for the crane to pick up: smooth rocks, two big boulders, sticks and a log ----
// prop: lies on the surface from the start; sink: how far it settles into soaked sand; floats + draft: wood bobs on
// water (rocks sink); hop: how much a poke lifts it (a boulder only rocks); heavy: a deeper knock when it lands.
// A smooth river rock: a lumpy ball, flatter underneath, with smooth (ellipsoid) normals so the toon bands stay soft.
function rockGeo(r, sy, sz, seed) {
  const g = new THREE.SphereGeometry(1, 16, 11);
  const p = g.attributes.position, n = g.attributes.normal;
  let minY = 1e9;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 1 + 0.07 * Math.sin(x * 3.1 + seed) + 0.05 * Math.sin(y * 4.3 + seed * 2) + 0.05 * Math.sin(z * 5.7 + seed * 3);
    const X = x * k * r, Y = y * k * r * sy * (y < 0 ? 0.6 : 1), Z = z * k * r * sz;
    p.setXYZ(i, X, Y, Z);
    const a = r, b = r * sy * (y < 0 ? 0.6 : 1), c = r * sz;
    const nx = X / (a * a), ny = Y / (b * b), nz = Z / (c * c), l = Math.hypot(nx, ny, nz) || 1;
    n.setXYZ(i, nx / l, ny / l, nz / l);
    minY = Math.min(minY, Y);
  }
  g.translate(0, -minY - 0.02, 0);
  return g;
}
// Row 61 follow-up: how much stone each sandbox rock holds (world units cubed), from its rockGeo shapes: an ellipsoid
// r x r*sy x r*sz whose lower half is squashed to 0.6, so (4/3) pi r^3 sy sz 0.8. A rock the rock breaker cracks lays
// what its pieces don't hold as gravel ground (fell.js rubble), so no stone is lost.
const ellip = (r, sy, sz) => 4 / 3 * Math.PI * r * r * r * sy * sz * 0.8;
const ROCK_VOL = {
  pebble: ellip(0.27, 0.62, 0.8),
  rock: ellip(0.42, 0.64, 0.78),
  rock2: ellip(0.4, 0.72, 0.85) + ellip(0.22, 0.8, 0.9),
  boulder: ellip(0.78, 0.74, 0.86) + ellip(0.2, 0.7, 0.8),
  boulder2: ellip(0.7, 0.72, 0.92),
};
export const toyRockVolume = (k) => ROCK_VOL[k] || 0;
const leafGeo = () => sph(1, 0.16, 0.025, 0.09, 10, 6);
const PROPS = {
  pebble: { h: 0.27, r: 0.32, prop: true, sink: 0.04, hop: 0.7, make: () => built((pb, m) => pb.add(rockGeo(0.27, 0.62, 0.8, 1.3), m.rockGrey)) },
  rock: { h: 0.42, r: 0.46, prop: true, sink: 0.07, hop: 0.5, heavy: true, make: () => built((pb, m) => pb.add(rockGeo(0.42, 0.64, 0.78, 2.7), m.rockTan)) },
  rock2: { h: 0.46, r: 0.62, prop: true, sink: 0.08, hop: 0.4, heavy: true, make: () => built((pb, m) => {
    pb.add(rockGeo(0.4, 0.72, 0.85, 4.1), m.rockDark, -0.1, 0, 0);
    pb.add(rockGeo(0.22, 0.8, 0.9, 5.3), m.rockGrey, 0.38, 0, 0.08);
  }) },
  boulder: { h: 0.9, r: 0.82, prop: true, sink: 0.16, hop: 0, heavy: true, make: () => built((pb, m) => {
    pb.add(rockGeo(0.78, 0.74, 0.86, 6.2), m.rockGrey);
    pb.add(rockGeo(0.2, 0.7, 0.8, 7.7), m.rockDark, 0.62, 0, 0.42);
  }, 0.02) },
  boulder2: { h: 0.8, r: 0.74, prop: true, sink: 0.14, hop: 0, heavy: true, make: () => built((pb, m) => pb.add(rockGeo(0.7, 0.72, 0.92, 9.4), m.rockTan), 0.02) },
  stick: { h: 0.13, r: 0.75, prop: true, sink: 0.01, hop: 1, floats: true, draft: 0.06, floatD: 0.05, make: () => built((pb, m) => {
    pb.add(cyl(0.042, 0.055, 1.5, 7).rotateZ(Math.PI / 2), m.bark, 0, 0.055, 0);
    pb.add(cyl(0.022, 0.03, 0.46, 6).rotateZ(Math.PI / 2), m.bark, 0.38, 0.06, 0.15, 0, -0.62, 0);
    pb.add(leafGeo(), m.leaf, 0.62, 0.07, 0.36, 0, -0.9, 0);
  }, 0.012) },
  branch: { h: 0.14, r: 0.78, prop: true, sink: 0.01, hop: 1, floats: true, draft: 0.06, floatD: 0.05, make: () => built((pb, m) => {
    pb.add(cyl(0.04, 0.06, 1.3, 7).rotateZ(Math.PI / 2), m.barkDark, -0.1, 0.06, 0);
    pb.add(cyl(0.028, 0.04, 0.72, 6).rotateZ(Math.PI / 2), m.barkDark, 0.62, 0.06, -0.22, 0, 0.5, 0);
    pb.add(leafGeo(), m.leaf, 0.98, 0.07, -0.42, 0, 0.3, 0);
    pb.add(leafGeo(), m.leafDark, 0.42, 0.075, 0.16, 0, -1.1, 0);
  }, 0.012) },
  log: { h: 0.38, r: 0.66, prop: true, sink: 0.04, hop: 0.4, heavy: true, floats: true, draft: 0.16, floatD: 0.12, make: () => built((pb, m) => {
    pb.add(cyl(0.17, 0.19, 1.25, 12).rotateZ(Math.PI / 2), m.bark, 0, 0.18, 0);
    for (const s of [-1, 1]) pb.add(cyl(0.15, 0.16, 0.02, 12).rotateZ(Math.PI / 2), m.woodEnd, s * 0.63, 0.18, 0, 0, 0, 0, false);
    for (let k = 0; k < 4; k++) { const a = 0.6 + k * 1.5; pb.add(box(0.9 - k * 0.12, 0.025, 0.03), m.barkDark, -0.05 + (k % 2) * 0.1, 0.18 + Math.cos(a) * 0.185, Math.sin(a) * 0.185, a, 0, 0, false); }
    pb.add(cyl(0.02, 0.026, 0.3, 6), m.bark, 0.18, 0.46, 0.02, 0, 0, -0.4);
    pb.add(leafGeo(), m.leaf, 0.3, 0.6, 0.02, 0.5, 0, -0.5);
    pb.add(leafGeo(), m.leafDark, 0.12, 0.58, 0.1, -0.4, 1.4, 0.3);
  }) },
};
Object.assign(TOYS, PROPS);
// the start view shows the first few (they are scattered near the middle, under the crane's reach)
const PROP_SET = ['rock', 'stick', 'boulder', 'pebble', 'log', 'rock2', 'branch', 'pebble', 'rock', 'boulder2', 'stick'];

function castleGeometryGroup() {
  return built((pb, m) => {
    const g = new THREE.CylinderGeometry(0.42, 0.52, 0.62, 28, 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i), r = Math.hypot(x, z);
      if (r < 0.01) continue;
      const k = 1 + 0.04 * Math.cos(14 * Math.atan2(x, z));   // the ribs a sand bucket leaves
      p.setX(i, x * k); p.setZ(i, z * k);
    }
    g.computeVertexNormals();
    pb.add(g, m.castle, 0, 0.31, 0);
    for (let k = 0; k < 6; k++) { const a = k / 6 * TAU; pb.add(box(0.15, 0.15, 0.15), m.castle, Math.sin(a) * 0.34, 0.69, Math.cos(a) * 0.34, 0, a, 0); }
    pb.add(box(0.11, 0.16, 0.06), m.castleDark, 0, 0.3, 0.48, 0, 0, 0, false);
    pb.add(cyl(0.012, 0.012, 0.44, 5), m.stick, 0, 0.83, 0, 0, 0, 0, false);
    const flag = new THREE.BufferGeometry();
    flag.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0.24, -0.07, 0, 0, -0.14, 0], 3));
    flag.computeVertexNormals();
    pb.add(flag, m.flag, 0.012, 1.04, 0, 0, 0, 0, false);
  }, 0.018);
}
const CASTLE_H = 0.62;

function gullModel() {
  const root = new THREE.Group();
  root.add(built((pb, m) => {
    pb.add(sph(1, 0.15, 0.14, 0.3), m.white, 0, 0.32, 0);
    pb.add(box(0.17, 0.03, 0.15), m.gullWing, 0, 0.35, -0.33);
    for (const s of [-1, 1]) {
      pb.add(cyl(0.014, 0.014, 0.2, 5), m.orange, s * 0.05, 0.1, 0, 0, 0, 0, false);
      pb.add(box(0.07, 0.012, 0.08), m.orange, s * 0.05, 0.006, 0.03, 0, 0, 0, false);
    }
  }));
  const head = built((pb, m) => {
    pb.add(sph(0.11), m.white, 0, 0, 0);
    pb.add(new THREE.ConeGeometry(0.03, 0.14, 6).rotateX(Math.PI / 2), m.orange, 0, -0.01, 0.15);
    for (const s of [-1, 1]) pb.add(sph(0.02), m.black, s * 0.07, 0.03, 0.06, 0, 0, 0, false);
  });
  head.position.set(0, 0.46, 0.24); root.add(head);
  const wings = [];
  for (const s of [-1, 1]) {
    const w = built((pb, m) => {
      pb.add(box(0.5, 0.025, 0.2), m.gullWing, s * 0.25, 0, 0);
      pb.add(box(0.13, 0.027, 0.16), m.gullTip, s * 0.47, 0, -0.02);
    });
    w.position.set(s * 0.12, 0.37, 0.02); root.add(w); wings.push(w);
  }
  return { root, head, wings };
}

function crabModel() {
  const root = new THREE.Group();
  root.add(built((pb, m) => {
    pb.add(sph(1, 0.2, 0.09, 0.15), m.crab, 0, 0.12, 0);
    for (const s of [-1, 1]) {
      pb.add(cyl(0.014, 0.014, 0.09, 5), m.crab, s * 0.05, 0.22, 0.1, 0, 0, 0, false);
      pb.add(sph(0.026), m.black, s * 0.05, 0.27, 0.1, 0, 0, 0, false);
    }
  }, 0.012));
  const claws = [], legs = [];
  for (const s of [-1, 1]) {
    const c = built((pb, m) => {
      pb.add(box(0.12, 0.04, 0.04), m.crab, s * 0.05, 0, 0.03, 0, s * 0.5, 0);
      pb.add(sph(1, 0.07, 0.05, 0.06), m.crabDark, s * 0.11, 0.01, 0.1);
    }, 0.012);
    c.position.set(s * 0.15, 0.12, 0.08); root.add(c); claws.push(c);
    for (const z of [-0.08, 0, 0.08]) {
      const l = built((pb, m) => pb.add(box(0.15, 0.025, 0.025), m.crabDark, s * 0.07, -0.035, 0, 0, 0, s * -0.55), 0.01);
      l.position.set(s * 0.15, 0.11, z); root.add(l); legs.push(l);
    }
  }
  root.scale.setScalar(1.15);
  return { root, claws, legs };
}

function workerModel() {
  const root = new THREE.Group();
  root.add(built((pb, m) => {
    pb.add(box(0.36, 0.42, 0.22), m.vest, 0, 0.78, 0);
    for (const y of [0.71, 0.86]) pb.add(box(0.372, 0.04, 0.232), m.stripe, 0, y, 0, 0, 0, 0, false);
    pb.add(sph(0.14), m.skin, 0, 1.1, 0);
    for (const s of [-1, 1]) pb.add(sph(0.022), m.black, s * 0.05, 1.12, 0.13, 0, 0, 0, false);
    pb.add(new THREE.SphereGeometry(0.16, 12, 6, 0, TAU, 0, Math.PI / 2), m.hat, 0, 1.17, 0);
    pb.add(cyl(0.21, 0.21, 0.025, 14), m.hat, 0, 1.17, 0.02);
  }));
  const legs = [], arms = [];
  for (const s of [-1, 1]) {
    const l = built((pb, m) => { pb.add(box(0.12, 0.5, 0.13), m.pants, 0, -0.26, 0); pb.add(box(0.14, 0.1, 0.21), m.boot, 0, -0.51, 0.03); });
    l.position.set(s * 0.09, 0.57, 0); root.add(l); legs.push(l);
    const a = built((pb, m) => { pb.add(box(0.1, 0.4, 0.1), m.vest, 0, -0.2, 0); pb.add(sph(0.055), m.skin, 0, -0.43, 0); });
    a.position.set(s * 0.235, 0.96, 0); root.add(a); arms.push(a);
  }
  return { root, legs, arms };
}

// ------------------------------------------------------------------ the extras
export class Extras {
  constructor({ sand, fleet, particles, audio, daylight, view, asleep }) {
    this.sand = sand; this.fleet = fleet; this.particles = particles; this.audio = audio; this.daylight = daylight;
    this.view = view || (() => ({ x: 0, z: 0, r: 10 }));
    this.asleep = asleep || (() => false);
    this.group = new THREE.Group();
    this.group.name = 'extras';
    this.toys = []; this.castles = []; this.mud = new Map();
    this.feet = new Float32Array(3 * 64); this.nFeet = 0;
    this.rain = { level: 0, left: 0, next: rnd(150, 300), drops: null, sound: 0, ripT: 0, band: 0 };
    this.play = 0;   // seconds of play (only counts while the day runs)
    this.gull = null; this.crabs = []; this.worker = null;
    this.makeHelpers();
    this.makeRain();
  }

  // ---------------- saving ----------------
  serialize() {
    return {
      toys: this.toys.map((t) => [TOYS[t.k] ? t.k : 'duck', +t.x.toFixed(3), +t.z.toFixed(3), +t.y.toFixed(3), +t.yaw.toFixed(2), t.st === 'buried' ? 0 : 1]),
      castles: this.castles.filter((c) => c.st === 'up').map((c) => [+c.x.toFixed(3), +c.z.toFixed(3), +c.base.toFixed(3), +c.s.toFixed(3), +c.yaw.toFixed(2), c.level, c.parent ? this.castles.indexOf(c.parent) : -1]),
    };
  }
  load(saved) {
    this.clearToys(); this.clearCastles();
    const ok = saved && Array.isArray(saved.toys) && saved.toys.length;
    if (!ok) { this.buryToys(); this.scatterProps(); return; }
    for (const [k, x, z, y, yaw, out] of saved.toys) if (TOYS[k] && isFinite(x + z + y)) this.addToy(k, x, z, y, yaw, out ? 'out' : 'buried');
    if (!this.toys.some((t) => t.spec.prop)) this.scatterProps();   // a save from before the crane: rocks and sticks join in
    if (Array.isArray(saved.castles)) {
      const made = [];
      for (const [x, z, base, s, yaw, level, pi] of saved.castles) {
        if (!isFinite(x + z + base + s)) { made.push(null); continue; }
        made.push(this.addCastle(x, z, base, s, yaw, level | 0, pi >= 0 ? made[pi] || null : null, false));
      }
    }
  }
  reset() {   // fresh raked sand: new toys buried, every castle gone, helpers leave
    this.clearToys(); this.clearCastles();
    this.buryToys(); this.scatterProps();
    for (const c of this.crabs) if (c.st !== 'off') { c.st = 'off'; this.show(c.root, false); }
    if (this.gull && this.gull.st === 'stand') this.gullFlyOff();
  }
  newDay() { this.rain.left = 0; this.rain.next = this.play + rnd(150, 300); }

  // ---------------- footprints of the machines (discs), once a frame ----------------
  gatherFeet() {
    let n = 0;
    const f = this.feet;
    for (const m of this.fleet) {
      const p = m.root.position, h = m.heading || 0, s = Math.sin(h), c = Math.cos(h);
      if (m.discs) for (const [zb, rb] of m.discs) { if (n < 64) { f[n * 3] = p.x + s * zb; f[n * 3 + 1] = p.z + c * zb; f[n * 3 + 2] = rb; n++; } }
      else if (n < 64) { f[n * 3] = p.x; f[n * 3 + 1] = p.z; f[n * 3 + 2] = m.radius ?? 1.9; n++; }
    }
    this.nFeet = n;
  }
  // how far (x, z) is from the nearest machine's edge (negative inside), and the way out
  clearance(x, z, out) {
    let best = 1e9, bx = 0, bz = 0;
    const f = this.feet;
    for (let k = 0; k < this.nFeet; k++) {
      const dx = x - f[k * 3], dz = z - f[k * 3 + 1], d = Math.hypot(dx, dz), e = d - f[k * 3 + 2];
      if (e < best) { best = e; bx = d > 1e-6 ? dx / d : 1; bz = d > 1e-6 ? dz / d : 0; }
    }
    if (out) { out[0] = bx; out[1] = bz; }
    return best;
  }

  // perf pass 1: a thing out of sight (a buried toy, the gull away, a crab in its hole) is taken out of the scene
  // altogether rather than only hidden, so the renderer spends nothing on it each frame (three still works out the
  // place of every hidden node); it goes back in when it shows again. Only for what hangs off this group (a toy the
  // crane, the hand or a deck holds keeps its place).
  show(o, v) {
    o.visible = v;
    if (v) { if (!o.parent) this.group.add(o); }
    else if (o.parent === this.group) this.group.remove(o);
  }

  // ---------------- toys ----------------
  addToy(k, x, z, y, yaw, st) {
    const spec = TOYS[k];
    const obj = template('toy-' + k, spec.make);
    for (const c of obj.children) { c.castShadow = true; }
    this.show(obj, st !== 'buried');
    const t = { k, spec, obj, x, z, y, yaw, st, t: 0, vy: 0, y0: y, bob: simDice() * TAU, chk: simDice() * 0.2, q: new THREE.Quaternion(), lid: obj.getObjectByName('lid') };
    if (t.lid) t.lid.rotation.x = st === 'buried' ? 0 : -0.55;
    this.toys.push(t);
    this.placeToy(t);
    return t;
  }
  clearToys() { for (const t of this.toys) { this.group.remove(t.obj); t.st = 'gone'; } this.toys.length = 0; }
  // rocks, sticks and a log lying on the sand, mostly within the crane's reach, clear of the machines and each other
  scatterProps() {
    const s = this.sand, ox = s.ox || 0, oz = s.oz || 0;
    const bx = s.bound != null ? 0 : ox, bz = s.bound != null ? 0 : oz;
    const lim = (s.bound ?? s.size / 2) - 3;
    const taken = this.toys.map((t) => [t.x, t.z]);
    const crane = this.fleet.find((m) => m.kind === 'crane'), cx = crane ? crane.root.position.x : ox, cz = crane ? crane.root.position.z : oz;
    PROP_SET.forEach((k, n) => {
      for (let tries = 0; tries < 80; tries++) {
        const a = simDice() * TAU, d = n < 4 ? rnd(4.5, 9) : rnd(6, 23);
        const x = cx + Math.sin(a) * d, z = cz + Math.cos(a) * d;
        if (s.far && Math.abs(x)<12 && z> -12 && z< -2) continue;
        if (Math.abs(x - bx) > lim || Math.abs(z - bz) > lim) continue;
        if (taken.some(([p, q]) => Math.hypot(p - x, q - z) < 3)) continue;
        if (this.fleet.some((m) => Math.hypot(m.root.position.x - x, m.root.position.z - z) < (m.radius || 2) + 2.2)) continue;
        if (s.sample(s.w, x, z) > 0.02) continue;
        taken.push([x, z]);
        this.addToy(k, x, z, s.heightAt(x, z), simDice() * TAU, 'out');
        break;
      }
    });
  }
  // ---- for the crane: the nearest thing lying out on the sand within r of (x, z), and holding / letting go ----
  hookable(x, z, r) {
    let best = null, bd = Infinity;
    for (const t of this.toys) {
      if (t.st !== 'out') continue;
      const d = Math.hypot(t.x - x, t.z - z) - t.spec.r * 0.5;
      if (d < r && d < bd) { bd = d; best = t; }
    }
    return best;
  }
  hold(t) { t.st = 'held'; t.vy = 0; t.hop = 0; t.float = false; }
  release(t) {
    if (t.st !== 'held') return;
    t.st = 'out'; t.vy = 0; t.hop = 0;
    const s = this.sand, g = s.heightAt(t.x, t.z), wd = s.sample(s.w, t.x, t.z);
    if (wd > 0.03) this.particles.splash({ x: t.x, y: g + wd, z: t.z }, 6);
    else this.particles.dust({ x: t.x, y: g + 0.05, z: t.z }, t.spec.heavy ? 3 : 2);
  }
  // a rock broken up (the rock breaker, vehicles.js): it goes, and pieces of the given kinds roll out round where it
  // lay (none for a pebble: that one becomes gravel ground). Returns the new pieces.
  crack(t, kinds) {
    const i = this.toys.indexOf(t);
    if (i < 0 || t.st !== 'out') return [];
    this.toys.splice(i, 1); this.group.remove(t.obj); t.st = 'gone';
    const s = this.sand, d = t.spec.r * 0.45;
    const rest = toyRockVolume(t.k) - kinds.reduce((v, k) => v + toyRockVolume(k), 0);
    if (rest > 0) rubble(s, t.x, t.z, t.spec.r * 0.9, rest);   // row 61: the stone the pieces don't hold stays as gravel
    return kinds.map((k, n) => {
      const a = t.yaw + (n + 0.5) / kinds.length * TAU, x = t.x + Math.sin(a) * d, z = t.z + Math.cos(a) * d;
      const p = this.addToy(k, x, z, Math.max(s.heightAt(x, z), t.y) + 0.05, t.yaw + n * 2.1, 'out');
      p.vy = 1.1;
      return p;
    });
  }
  buryToys() {
    const s = this.sand, ox = s.ox || 0, oz = s.oz || 0, hw = s.size / 2 - 5;
    const hb = s.bound != null ? s.bound - 5 : Infinity;
    const minX = Math.max(-hb, ox - hw), maxX = Math.min(hb, ox + hw);
    const minZ = Math.max(-hb, oz - hw), maxZ = Math.min(hb, oz + hw);
    const taken = [];
    for (const k of TOY_SET) {
      const spec = TOYS[k];
      for (let tries = 0; tries < 60; tries++) {
        const x = rnd(minX, maxX), z = rnd(minZ, maxZ);
        if(s.far && Math.abs(x)<12 && z> -12 && z< -2)continue;
        if (taken.some(([a, b]) => Math.hypot(a - x, b - z) < 7)) continue;
        if (this.fleet.some((m) => Math.hypot(m.root.position.x - x, m.root.position.z - z) < 5)) continue;
        const g = s.heightAt(x, z), y = g - spec.h - rnd(0.3, 0.75);
        if (y < 0.05) continue;
        taken.push([x, z]);
        this.addToy(k, x, z, y, simDice() * TAU, 'buried');
        break;
      }
    }
  }
  placeToy(t) {
    t.obj.position.set(t.x, t.y, t.z);
    if(toyRockVolume(t.k) && this.sand.heightAt(t.x,t.z)>t.y+.012){
      t.q.copy(t.obj.quaternion);return;
    }
    // lie along the slope of the sand under it
    const s = this.sand, d = 0.3;
    let nx = 0, nz = 0;
    if (t.st !== 'buried' && s.inside(t.x, t.z, d)) {
      nx = clamp((s.heightAt(t.x - d, t.z) - s.heightAt(t.x + d, t.z)) / (2 * d), -0.6, 0.6);
      nz = clamp((s.heightAt(t.x, t.z - d) - s.heightAt(t.x, t.z + d)) / (2 * d), -0.6, 0.6);
      if (t.float) { nx *= 0.2; nz *= 0.2; }
    }
    _n.set(nx, 1, nz).normalize();
    _q1.setFromUnitVectors(_up, _n);
    _q2.setFromAxisAngle(_up, t.yaw);
    t.q.copy(_q1).multiply(_q2);
    t.obj.quaternion.slerp(t.q, 0.25);
  }
  updateToys(dt, time) {
    const s = this.sand;
    let busy = false;
    for (const t of this.toys) {
      const sp = t.spec;
      if (t.st === 'held' || t.st === 'ride') continue;   // the crane carries it (crane.js places it), or it rides on the flatbed's deck
      if (s.inBounds && !s.inBounds(t.x, t.z)) continue;
      const stone=!!toyRockVolume(t.k);
      if(stone){
        const was=t.st;
        if(stoneCovered(t,s.heightAt(t.x,t.z))){
          if(was!=='buried'){this.show(t.obj,false);busy=true;}
          continue;
        }
        if(was==='buried'){this.show(t.obj,true);busy=true;}
      }
      if (t.st === 'buried') {
        if ((t.chk -= dt) > 0) continue;
        t.chk = 0.2;
        const g = s.heightAt(t.x, t.z);
        this.show(t.obj, g < t.y + sp.h + 0.05);    // just the top of it peeks out of a hole
        if (g < t.y + sp.h * 0.55) {               // dug more than half free: up it comes
          t.st = 'pop'; t.t = 0; t.y0 = t.y; this.show(t.obj, true);
          this.particles.grains.chips(t.x, g + 0.05, t.z, 7, s.sample(s.m, t.x, t.z), 1.4);
          this.soft(0.05, 900);
        }
        continue;
      }
      const g = s.heightAt(t.x, t.z), wd = s.sample(s.w, t.x, t.z);
      if (t.st === 'pop') {
        busy = true;
        t.t += dt / 0.7;
        const e = Math.min(1, t.t);
        t.y = t.y0 + (Math.max(g, t.y0) - t.y0) * ease(e) + Math.sin(Math.PI * e) * 0.35;
        t.yaw += dt * 2.2 * (1 - e);
        if (t.lid) t.lid.rotation.x = -0.55 * ease(e);
        if (e >= 1) { t.st = 'out'; t.y = Math.max(g, t.y0); t.vy = 0; }
        this.placeToy(t);
        continue;
      }
      // out on the sand: machines nudge it aside
      let moved = false;
      const c = this.clearance(t.x, t.z, _dir) - sp.r * 0.6;
      if (c < 0 && (!stone || g-t.y<.04)) {
        t.x += _dir[0] * -c; t.z += _dir[1] * -c; t.yaw += -c * 1.5;
        if(stone)t.y=Math.max(t.y,Math.min(t.y+.035,s.heightAt(t.x,t.z)));
        else if (t.vy === 0 && t.y <= g + 0.01) t.vy = 0.9;
        moved = true;
      }
      const bx = s.bound != null ? 0 : (s.ox || 0), bz = s.bound != null ? 0 : (s.oz || 0);
      const lim = (s.bound ?? s.size / 2) - sp.r;
      t.x = clamp(t.x, bx - lim, bx + lim); t.z = clamp(t.z, bz - lim, bz + lim);
      t.float = sp.floats ? wd > sp.floatD : t.k === 'duck' && wd > 0.07;
      if (t.float) {
        // a duck (or a stick, or the log) floats, bobs and drifts with the water
        const want = g + wd - (sp.draft ?? 0.14) + Math.sin(time * 2 + t.bob) * 0.015;
        t.y += (want - t.y) * Math.min(1, dt * 4); t.vy = 0;
        t.x += s.sample(s.vx, t.x, t.z) * 0.7 * dt; t.z += s.sample(s.vz, t.x, t.z) * 0.7 * dt;
        t.yaw += Math.sin(time * 0.4 + t.bob) * dt * 0.3;
        moved = true;
      } else if (t.y > g + 0.005 || t.vy > 0 || (stone && t.vy<0 && t.y>g)) {
        t.vy -= 9.8 * dt; t.y += t.vy * dt;
        if (t.y <= g) {
          if (sp.prop && t.vy < -1.6 && wd < 0.03) { this.particles.dust({ x: t.x, y: g + 0.05, z: t.z }, sp.heavy ? 2 : 1); this.soft(sp.heavy ? 0.05 : 0.03, sp.heavy ? 420 : 700); }
          t.y = g; t.vy = !stone && t.vy < -2 && !sp.heavy ? -t.vy * 0.25 : 0;
        }
        moved = true;
      } else if (sp.sink && t.y > g - sp.sink * s.sample(s.m, t.x, t.z) + 0.003) {
        t.y -= Math.min(dt * 0.08, t.y - (g - sp.sink * s.sample(s.m, t.x, t.z)));   // settles slowly into soft wet sand
        moved = true;
      } else if (g > t.y + sp.h + 0.1) {
        t.st = 'buried'; t.chk = 0.2;             // sand piled right over it
      } else if (t.k === 'chest' && t.lid) t.lid.rotation.x += (-0.55 - t.lid.rotation.x) * Math.min(1, dt * 6);
      if (t.hop > 0) { t.hop -= dt; moved = true; }
      this.placeToy(t);
      if (moved || t.obj.quaternion.angleTo(t.q) > 0.01) busy = true;
    }
    return busy;
  }

  // ---------------- castles ----------------
  stamp(w, brushR) {
    const s = this.sand;
    if (!s.inside(w.x, w.z, 0.6)) return false;
    const wet = s.sample(s.m, w.x, w.z), wd = s.sample(s.w, w.x, w.z);
    if (wet < 0.35 || wd > 0.04) return false;     // dry sand won't hold a castle shape, and nothing stands in water
    // a tap on a castle puts a smaller tower on top of it
    let parent = null;
    for (const c of this.castles) if ((c.st === 'up' || c.st === 'rise') && c.level < 2 && Math.hypot(c.x - w.x, c.z - w.z) < 0.5 * c.s) { if (!parent || c.level > parent.level) parent = c; }
    let x = w.x, z = w.z, base, sc;
    if (parent) {
      sc = parent.s * 0.7; x = parent.x; z = parent.z; base = parent.base + CASTLE_H * parent.s * 0.98;
      if (this.castles.some((c) => c.parent === parent && (c.st === 'up' || c.st === 'rise'))) return true;   // already has one
    } else {
      sc = clamp(brushR / 0.8, 0.7, 1.5);
      const r = 0.4 * sc;
      base = Math.min(s.heightAt(x, z), s.heightAt(x + r, z), s.heightAt(x - r, z), s.heightAt(x, z + r), s.heightAt(x, z - r)) - 0.04;
      const roots = this.castles.filter((c) => c.st === 'up' && !c.parent);
      if (roots.length >= 16) this.crumble(roots[0]);
    }
    const c = this.addCastle(x, z, base, sc, parent ? parent.yaw : simDice() * TAU, parent ? parent.level + 1 : 0, parent, true);
    this.particles.trickle({ x, y: base + CASTLE_H * sc, z }, 4);
    this.soft(0.07, 520);
    return !!c;
  }
  addCastle(x, z, base, s, yaw, level, parent, fresh) {
    if (parent === undefined) parent = null;
    const obj = template('castle', castleGeometryGroup);
    obj.position.set(x, base, z); obj.rotation.y = yaw; obj.scale.setScalar(s);
    this.group.add(obj);
    const c = { x, z, base, s, yaw, level, parent, obj, st: fresh ? 'rise' : 'up', t: 0, vol: Math.PI * 0.47 * 0.47 * CASTLE_H * s * s * s * 0.9 / (this.sand.dx * this.sand.dx) };
    this.castles.push(c);
    return c;
  }
  clearCastles() { for (const c of this.castles) this.group.remove(c.obj); this.castles.length = 0; }
  crumble(c, quiet) {
    if (c.st === 'crumble' || c.st === 'gone') return;
    c.st = 'crumble'; c.t = 0;
    const y = c.base + CASTLE_H * c.s * 0.5;
    this.sand.addMound(c.x, c.z, 0.5 * c.s, c.vol * 0.55, 0.85);
    this.particles.spill({ x: c.x, y, z: c.z }, c.vol * 0.45, 0.85, 8 + Math.round(c.s * 6), 1.1, 1.4);
    if (!quiet) this.soft(0.08, 650);
  }
  updateCastles(dt) {
    const s = this.sand;
    let busy = false;
    for (const c of this.castles) {
      if (c.st === 'rise') {
        c.t += dt / 0.35; busy = true;
        const e = Math.min(1, c.t), sq = 1 + Math.sin(e * Math.PI) * 0.07;
        c.obj.scale.set(c.s * sq, c.s / sq, c.s * sq);
        if (e >= 1) { c.st = 'up'; c.obj.scale.setScalar(c.s); }
        continue;
      }
      if (c.st === 'crumble') {
        c.t += dt / 0.5; busy = true;
        const e = Math.min(1, c.t);
        c.obj.scale.set(c.s * (1 + 0.25 * e), c.s * (1 - 0.9 * e), c.s * (1 + 0.25 * e));
        if (e >= 1) { c.st = 'gone'; this.group.remove(c.obj); }
        continue;
      }
      if (c.st !== 'up') continue;
      if (c.parent && c.parent.st !== 'up' && c.parent.st !== 'rise') { this.crumble(c); continue; }
      if (this.clearance(c.x, c.z) < 0.34 * c.s) { this.crumble(c); continue; }    // a machine drove into it
      if (s.sample(s.w, c.x, c.z) > 0.05) { this.crumble(c); continue; }        // the water reached it
      const g = s.heightAt(c.x, c.z);
      if (!c.parent && g < c.base - 0.3) { this.crumble(c); continue; }        // the sand under it was dug away
      if (g > c.base + CASTLE_H * c.s * 0.9) {                                  // buried: it simply becomes part of the sand
        c.st = 'gone'; this.group.remove(c.obj); s.addMound(c.x, c.z, 0.5 * c.s, c.vol, 0.85);
      }
    }
    if (this.castles.some((c) => c.st === 'gone')) this.castles = this.castles.filter((c) => c.st !== 'gone');
    return busy;
  }

  // ---------------- mud on the machines ----------------
  updateMud(dt) {
    const s = this.sand, rain = this.rain.level;
    let busy = false;
    for (const m of this.fleet) {
      let d = this.mud.get(m);
      const p = m.root.position;
      if (!d) { d = { lvl: 0, x: p.x, z: p.z, sp: 0, spots: null, splats: [], shown: 0, chk: simDice() * 0.2, acc: 0 }; this.mud.set(m, d); }
      d.acc += dt;
      if ((d.chk -= dt) <= 0) {
        d.chk = 0.2;
        const el = d.acc; d.acc = 0;
        const speed = Math.hypot(p.x - d.x, p.z - d.z) / Math.max(1e-3, el);
        d.x = p.x; d.z = p.z;
        if (s.inside(p.x, p.z)) {
          const wd = s.sample(s.w, p.x, p.z), wet = s.sample(s.m, p.x, p.z);
          if (wd > 0.045) d.lvl -= el * (0.3 + Math.min(0.5, speed * 0.2));             // a drive through water washes it off
          else if (speed > 0.25 && wet > 0.55) d.lvl += el * 0.07 * Math.min(1, speed / 1.5) * (wet - 0.4) / 0.6;
        }
        if (rain > 0) d.lvl -= el * 0.012 * rain;
        d.lvl = clamp(d.lvl, 0, 1);
        const want = Math.floor(d.lvl * 8 + 0.15);
        if (want > d.shown && !d.spots) d.spots = this.mudSpots(m);
        const tgt = Math.min(want, d.spots ? d.spots.length : 0);
        while (d.splats.length < tgt) d.splats.push(this.makeSplat(d.spots[d.splats.length]));
        d.shown = tgt;
      }
      // splats pop on quickly and wash away more slowly
      for (let k = 0; k < d.splats.length; k++) {
        const sp = d.splats[k], to = k < d.shown ? 1 : 0;
        if (sp.a === to) continue;
        sp.a = to > sp.a ? Math.min(1, sp.a + dt / 0.25) : Math.max(0, sp.a - dt / 1.2);
        sp.mesh.visible = sp.a > 0.01;
        sp.mesh.scale.copy(sp.size).multiplyScalar(ease(sp.a));
        m.root.userData.drawn = 0; busy = true;
      }
    }
    return busy;
  }
  // spots on the lower sides of a machine, found by casting rays at its own surfaces (done once, when mud first comes)
  mudSpots(m) {
    const root = m.root;
    root.updateMatrixWorld(true);
    const meshes = [];
    root.traverse((o) => { if (o.isMesh && o.visible && o.material && o.material.isMeshToonMaterial && !o.material.transparent && o.material.side !== THREE.BackSide) meshes.push(o); });
    const hs = m.halfSize || { x: 1.3, y: 2.2, z: 2.2 }, bo = m.boxOffset || { x: 0, y: 0, z: 0 };
    const ray = new THREE.Raycaster(), spots = [];
    for (let k = 0; k < 28 && spots.length < 8; k++) {
      const side = k % 2 ? 1 : -1;
      const lz = bo.z + (((k * 0.618) % 1) * 2 - 1) * hs.z * 0.8, ly = 0.12 + ((k * 0.382) % 1) * hs.y * 0.42;
      _o.set(bo.x + side * (hs.x + 1.5), ly, lz); root.localToWorld(_o);
      _d.set(-side, 0, 0).transformDirection(root.matrixWorld);
      ray.set(_o, _d); ray.far = hs.x * 2 + 3;
      const hit = ray.intersectObjects(meshes, false)[0];
      if (!hit || !hit.face) continue;
      const obj = hit.object;
      const local = obj.worldToLocal(hit.point.clone());
      const n = hit.face.normal.clone();
      spots.push({ obj, p: local, n });
    }
    return spots;
  }
  makeSplat(spot) {
    if (!this.splatGeo) {
      const g = new THREE.IcosahedronGeometry(1, 1);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) { const k = 0.8 + 0.4 * Math.abs(Math.sin(p.getX(i) * 5.1 + p.getY(i) * 3.7)); p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.85, p.getZ(i) * 0.22); }
      g.computeVertexNormals();
      this.splatGeo = g;
    }
    const mesh = new THREE.Mesh(this.splatGeo, mats().mud);
    mesh.castShadow = false; mesh.receiveShadow = false;
    mesh.position.copy(spot.p).addScaledVector(spot.n, 0.01);
    mesh.quaternion.setFromUnitVectors(_z, spot.n);
    mesh.rotateZ(simDice() * TAU);
    const sz = rnd(0.09, 0.17);
    const size = new THREE.Vector3(sz * rnd(1, 1.5), sz, sz);
    mesh.visible = false; mesh.scale.set(0, 0, 0);
    spot.obj.add(mesh);
    return { mesh, size, a: 0 };
  }

  // ---------------- rain ----------------
  makeRain() {
    const N = 900;
    const seed = new Float32Array(N * 2 * 4);
    for (let i = 0; i < N; i++) {
      const x = simDice() * 2 - 1, z = simDice() * 2 - 1, ph = simDice();
      for (let e = 0; e < 2; e++) seed.set([x, z, ph, e], (i * 2 + e) * 4);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 2 * 3), 3));
    geo.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false,
      uniforms: { uC: { value: new THREE.Vector3() }, uR: { value: 20 }, uT: { value: 0 }, uA: { value: 0 } },
      vertexShader: `uniform vec3 uC; uniform float uR, uT; attribute vec4 seed; varying float vE;
        void main() {
          float top = 16.0, fall = 13.0, len = 0.75;
          float y = top - mod(uT * fall + seed.z * top, top) + seed.w * len;
          vec3 p = vec3(uC.x + seed.x * uR + seed.w * len * 0.12, y, uC.z + seed.y * uR);
          vE = seed.w;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: `uniform float uA; varying float vE;
        void main() { gl_FragColor = vec4(0.86, 0.92, 1.0, uA * (0.35 + 0.65 * vE)); }`,
    });
    const lines = new THREE.LineSegments(geo, mat);
    lines.frustumCulled = false; lines.visible = false; lines.renderOrder = 6;
    this.group.add(lines);
    this.rain.drops = lines;
  }
  updateRain(dt, time) {
    const R = this.rain, day = this.daylight, s = this.sand;
    const playing = day && day.running && !day.over && !this.asleep();
    if (playing) {
      if (R.left > 0) { R.left -= dt; if (R.left <= 0) R.next = this.play + rnd(200, 330); }
      else if (this.play > R.next && day.sessionLength - day.elapsed > 100) R.left = rnd(40, 60);
    } else R.left = Math.min(R.left, 0);
    // water hook (weather.js): R.want is how hard it rains where the camera looks (the clouds overhead), eased toward
    const want = R.want != null ? R.want : R.left > 0 ? 1 : 0;
    R.level = clamp(R.level + clamp(want - R.level, -dt / 6, dt / 7), 0, 1);
    this.audio.setRain && this.audio.setRain(R.level);
    const L = R.level;
    R.drops.visible = L > 0.01;
    if (L <= 0.001) return false;
    // the drops fall around whatever the camera is looking at
    const v = this.view();
    const u = R.drops.material.uniforms;
    u.uC.value.set(v.x, 0, v.z); u.uR.value = v.r * 1.25 + 2; u.uT.value = time; u.uA.value = 0.5 * L;
    // the day dims a little under the clouds
    if (day) {
      day.sun.intensity *= 1 - 0.45 * L;
      day.hemi.intensity *= 1 - 0.12 * L;
      day.bg.lerp(_grey, 0.5 * L);
      day.tint.lerp(_rainTint, 0.35 * L);
    }
    // the sand gets wet, one band of rows a frame (the same way the sand dries). water hook: not with the weather
    // (s.rainSim), whose rain wets the ground for real where it falls (sim.js rainBand)
    if (!s.rainSim) {
      const n = s.n, B = 16, nb = Math.ceil(n / B), bj = R.band = (R.band + 1) % nb;
      const el = dt * nb, add = 0.018 * L * el, cap = 0.82;
      const m = s.m;
      for (let k = bj * B * n, ke = Math.min(n, (bj + 1) * B) * n; k < ke; k++) if (m[k] < cap) m[k] = Math.min(cap, m[k] + add);
      if (bj === 0) R.visit = (R.visit || 0) + 1;
      if (R.visit % 2 === 0) for (let bi = 0; bi < nb; bi++) s.dirty[bj * nb + bi] = 1;   // redraw the band (every other pass)
    }
    // drops ring the puddles that are already there
    if ((R.ripT -= dt) < 0) {
      R.ripT = 0.12 / L;
      for (let k = 0; k < 4; k++) {
        const x = v.x + rnd(-v.r, v.r), z = v.z + rnd(-v.r, v.r);
        // weather hook: just the ring (sand.pours), no water added, so the drops never wake the water sim (the rain's
        // water itself falls in sim.js rainBand; waking every puddle it rings cost about a millisecond a frame)
        if (s.inside(x, z, 0.5) && s.sample(s.w, x, z) > 0.012) { if (s.pours.length < 24) s.pours.push(x, z, 0.12); break; }
      }
    }
    return true;
  }

  // ---------------- helpers ----------------
  makeHelpers() {
    const g = gullModel();
    this.show(g.root, false);
    this.gull = { ...g, st: 'away', t: 0, next: rnd(45, 80), p: new THREE.Vector3(), a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Vector3(), yaw: 0, dur: 5, idle: 0, look: 0, hopT: 2 };
    for (let k = 0; k < 2; k++) {
      const c = crabModel();
      this.show(c.root, false);
      this.crabs.push({ ...c, st: 'off', t: 0, x: 0, z: 0, y: 0, yaw: 0, dir: 1, speed: 0.7, life: 0, ph: simDice() * TAU, snap: 0 });
    }
    this.crabNext = rnd(14, 26);
    const w = workerModel();
    this.group.add(w.root);
    this.worker = { ...w, x: 0, z: 0, y: 0, yaw: 0, tx: null, tz: 0, side: 1, walk: 0, wave: 0, waveCd: 6, think: 0, placed: false, flee: false };
  }

  soft(v, f) {   // a quiet "pff" of sand
    const a = this.audio;
    if (!a.ready) return;
    a.burst(a.ctx.currentTime, 0.18, 'bandpass', f + simDice() * 200, v, 1.1, 0);
  }

  // a tap on the sand: toys hop, crabs hide, the gull flies off, the worker waves
  poke(w,tool) {
    if (!w) return false;
    let hit = false;
    for (const t of this.toys) {
      if (t.st !== 'out' || Math.hypot(t.x - w.x, t.z - w.z) > t.spec.r + 0.35) continue;
      // A pour targets the ground even when it lands directly on a stone.
      if(tool==='bucket' && toyRockVolume(t.k))continue;
      const hop = t.spec.hop ?? 1;
      t.vy = 1.6 * hop; t.hop = 0.6; t.yaw += 0.6 * hop; hit = true;
      if (t.k === 'duck' && this.audio.squeak) this.audio.squeak();
      else if (t.spec.prop) this.soft(0.035, t.spec.heavy ? 450 : 750);
      else if (t.k === 'chest' && t.lid) t.lid.rotation.x = -1.2;
      else this.soft(0.04, 800);
    }
    for (const c of this.crabs) if ((c.st === 'walk' || c.st === 'pop') && Math.hypot(c.x - w.x, c.z - w.z) < 0.9) { c.snap = 0.5; c.st = 'walk'; c.life = Math.min(c.life, 0.6); hit = true; }
    const g = this.gull;
    if (g.st === 'stand' && this.nearUpright(g.p.x, g.p.z, w, 0.6, 0.8)) { this.gullFlyOff(); hit = true; }
    const k = this.worker;
    if (k.placed && this.nearUpright(k.x, k.z, w, 1.4, 0.6)) { this.workerWave(3); hit = true; }
    return hit;
  }
  // a finger on something standing up lands on the sand behind it (the camera looks down at an angle)
  nearUpright(x, z, w, tall, r) {
    const bx = -TO_CAM[0], bz = -TO_CAM[1];
    const dx = w.x - x, dz = w.z - z, along = clamp(dx * bx + dz * bz, 0, tall);
    return Math.hypot(dx - bx * along, dz - bz * along) < r;
  }
  onSelect(m) {
    const k = this.worker;
    if (!m || !k.placed) return;
    k.look = m;
    if (Math.hypot(m.root.position.x - k.x, m.root.position.z - k.z) < 20) this.workerWave(2);
  }
  workerWave(sec) { const k = this.worker; if (k.wave <= 0) k.wave = sec; k.waveCd = rnd(18, 30); }

  // ---- seagull ----
  pickGullSpot(v) {
    const s = this.sand;
    let best = null, bh = -1;
    const r = v.r * 0.7;
    for (let i = 0; i < 9; i++) for (let j = 0; j < 9; j++) {
      const x = v.x + (i / 8 * 2 - 1) * r, z = v.z + (j / 8 * 2 - 1) * r;
      if (!s.inside(x, z, 1.5)) continue;
      const h = s.heightAt(x, z);
      if (h <= bh || s.sample(s.w, x, z) > 0.005 || this.clearance(x, z) < 3) continue;
      if (this.castles.some((c) => c.st === 'up' && Math.hypot(c.x - x, c.z - z) < 1)) continue;
      bh = h; best = [x, z];
    }
    return best;
  }
  gullFlyOff() {
    const g = this.gull;
    g.st = 'off'; g.t = 0; g.dur = 3.2;
    const a = simDice() * TAU;
    g.a.copy(g.p);
    g.c.set(g.p.x + Math.sin(a) * 22, g.p.y + 13, g.p.z + Math.cos(a) * 22);
    g.b.set(g.p.x + Math.sin(a) * 4, g.p.y + 1.2, g.p.z + Math.cos(a) * 4);
  }
  updateGull(dt, time, v, playing) {
    const g = this.gull, s = this.sand;
    if (g.st === 'away') {
      if (!playing || this.rain.level > 0) return false;
      if ((g.next -= dt) > 0) return false;
      const spot = this.pickGullSpot(v);
      if (!spot) { g.next = 10; return false; }
      const a = simDice() * TAU;
      g.c.set(spot[0], s.heightAt(spot[0], spot[1]), spot[1]);
      g.a.set(spot[0] + Math.sin(a) * 22, g.c.y + 12, spot[1] + Math.cos(a) * 22);
      g.b.set(spot[0] + Math.sin(a) * 5, g.c.y + 3.5, spot[1] + Math.cos(a) * 5);
      g.st = 'in'; g.t = 0; g.dur = 5;
      this.show(g.root, true);
    }
    if (g.st === 'in' || g.st === 'off') {
      g.t += dt / g.dur;
      const e = Math.min(1, g.t), u = g.st === 'in' ? 1 - (1 - e) * (1 - e) : e * e;
      bez(g.a, g.b, g.c, u, g.p);
      bez(g.a, g.b, g.c, Math.min(1, u + 0.02), _o);
      const dx = _o.x - g.p.x, dz = _o.z - g.p.z;
      if (dx * dx + dz * dz > 1e-6) g.yaw = Math.atan2(dx, dz);
      const landing = g.st === 'in' && e > 0.85;
      const flap = landing ? 0.9 : (Math.sin(time * 15) * (g.st === 'off' || e < 0.5 ? 0.65 : 0.25));
      for (let k = 0; k < 2; k++) { const w = g.wings[k], sgn = k ? 1 : -1; w.rotation.set(0, 0, sgn * flap); }
      if (e >= 1) {
        if (g.st === 'in') { g.st = 'stand'; g.t = 0; g.idle = rnd(20, 35); g.look = 0; }
        else { g.st = 'away'; this.show(g.root, false); g.next = rnd(70, 120); }
      }
    } else if (g.st === 'stand') {
      for (let k = 0; k < 2; k++) { const w = g.wings[k], sgn = k ? 1 : -1; w.rotation.set(0, -sgn * 1.35, sgn * -0.15); }
      g.t += dt;
      const gy = s.heightAt(g.p.x, g.p.z);
      if (!playing || this.rain.level > 0.05 || g.t > g.idle || this.clearance(g.p.x, g.p.z) < 2.5 || s.sample(s.w, g.p.x, g.p.z) > 0.01 || gy < g.p.y - 0.3) this.gullFlyOff();
      else {
        g.p.y += (gy - g.p.y) * Math.min(1, dt * 8);
        // look about, and now and then a little hop
        g.head.rotation.y = Math.sin(time * 0.9) * 0.6 * (Math.sin(time * 0.31) > 0 ? 1 : 0.2);
        g.head.rotation.x = Math.max(0, Math.sin(time * 1.7 + 1)) * 0.5 * (Math.sin(time * 0.23) > 0.6 ? 1 : 0);
        if ((g.hopT -= dt) < 0) {
          g.hopT = rnd(3, 7);
          const nx = g.p.x + Math.sin(g.yaw + rnd(-1, 1)) * 0.35, nz = g.p.z + Math.cos(g.yaw + rnd(-1, 1)) * 0.35;
          if (s.inside(nx, nz, 1.2)) { g.yaw = Math.atan2(nx - g.p.x, nz - g.p.z); g.p.x = nx; g.p.z = nz; g.p.y += 0.12; }
        }
      }
    }
    g.root.position.copy(g.p);
    g.root.rotation.set(0, g.yaw, 0);
    return true;
  }

  // ---- crabs ----
  updateCrabs(dt, time, v, playing) {
    const s = this.sand;
    let busy = false;
    if (playing && (this.crabNext -= dt) < 0) {
      this.crabNext = rnd(14, 28);
      const c = this.crabs.find((q) => q.st === 'off');
      if (c) {
        for (let tries = 0; tries < 25; tries++) {
          const x = v.x + rnd(-0.8, 0.8) * v.r, z = v.z + rnd(-0.8, 0.8) * v.r;
          if (!s.inside(x, z, 1) || s.sample(s.m, x, z) < 0.6 || s.sample(s.w, x, z) > 0.02 || this.clearance(x, z) < 4) continue;
          c.x = x; c.z = z; c.y = s.heightAt(x, z); c.st = 'pop'; c.t = 0; c.yaw = simDice() * TAU; c.dir = simDice() < 0.5 ? -1 : 1;
          c.life = rnd(5, 9); c.speed = 0.7; this.show(c.root, true);
          this.particles.grains.chips(x, c.y, z, 5, 0.9, 1.1);
          break;
        }
      }
    }
    for (const c of this.crabs) {
      if (c.st === 'off') continue;
      busy = true;
      const g = s.heightAt(c.x, c.z);
      let sink = 0;
      if (c.st === 'pop') { c.t += dt / 0.6; sink = (1 - ease(Math.min(1, c.t))) * 0.3; if (c.t >= 1) c.st = 'walk'; }
      else if (c.st === 'dig') {
        c.t += dt / 0.8; sink = ease(Math.min(1, c.t)) * 0.35;
        if (c.t >= 1) { c.st = 'off'; this.show(c.root, false); continue; }
      } else {
        c.life -= dt;
        // scuttle sideways; run from machines; turn back before dry sand or water
        const clr = this.clearance(c.x, c.z, _dir);
        if (clr < 3) { c.yaw = Math.atan2(-_dir[1], _dir[0]); c.dir = 1; c.speed = 1.7; c.life = Math.min(c.life, 1.5); }
        if (simDice() < dt * 0.3) c.dir = -c.dir;
        const sx = Math.cos(c.yaw) * c.dir, sz = -Math.sin(c.yaw) * c.dir;
        const nx = c.x + sx * c.speed * dt, nz = c.z + sz * c.speed * dt;
        if (!s.inside(nx, nz, 1) || s.sample(s.w, nx, nz) > 0.03 || (clr >= 3 && s.sample(s.m, nx, nz) < 0.4)) c.dir = -c.dir;
        else { c.x = nx; c.z = nz; }
        c.ph += dt * 18 * c.speed;
        if (c.life <= 0 || !playing) { c.st = 'dig'; c.t = 0; this.particles.grains.chips(c.x, g, c.z, 5, 0.9, 1.0); }
      }
      if (c.snap > 0) c.snap -= dt;
      const up = c.snap > 0 ? 0.9 : 0.15 * Math.max(0, Math.sin(time * 2 + c.ph));
      c.claws[0].rotation.set(-up, 0, 0.3 * up); c.claws[1].rotation.set(-up, 0, -0.3 * up);
      for (let k = 0; k < c.legs.length; k++) c.legs[k].rotation.y = Math.sin(c.ph + k * 1.7) * 0.35;
      c.y += (g - c.y) * Math.min(1, dt * 10);
      c.root.position.set(c.x, c.y - sink, c.z);
      c.root.rotation.set(0, c.yaw, 0);
    }
    return busy;
  }

  // ---- the worker ----
  updateWorker(dt, time, v, playing) {
    const k = this.worker, s = this.sand;
    const sel = this.fleet.find((m) => m.selected) || null;
    const focus = sel ? sel.root.position : null;
    const fx = focus ? focus.x : (k.placed ? k.x : v.x), fz = focus ? focus.z : (k.placed ? k.z : v.z);
    const wx = s.far ? 0 : s.ox || 0, wz = s.far ? 0 : s.oz || 0;
    if (!k.placed) {
      k.side = 1;
      const hw = s.size / 2 - 2, hb = s.bound != null ? s.bound - 2 : Infinity;
      const x = clamp(fx + RIGHT[0] * 6 + TO_CAM[0] * 2, Math.max(-hb, wx - hw), Math.min(hb, wx + hw));
      const z = clamp(fz + RIGHT[1] * 6 + TO_CAM[1] * 2, Math.max(-hb, wz - hw), Math.min(hb, wz + hw));
      k.x = x; k.z = z; k.y = s.heightAt(x, z); k.placed = true; k.yaw = Math.atan2(fx - x, fz - z);
    }
    let busy = false;
    // somewhere near the action, off to one side, a safe way from every machine
    if ((k.think -= dt) < 0) {
      k.think = 1.5;
      const ox = k.x - fx, oz = k.z - fz;
      if (Math.abs(ox * RIGHT[0] + oz * RIGHT[1]) > 2) k.side = Math.sign(ox * RIGHT[0] + oz * RIGHT[1]);
      let tx = fx + RIGHT[0] * 6 * k.side + TO_CAM[0] * 2.5, tz = fz + RIGHT[1] * 6 * k.side + TO_CAM[1] * 2.5;
      const hw = (s.far ? s.bound : s.size / 2) - 1.5, hb = s.bound != null ? s.bound - 1.5 : Infinity;
      const minX = Math.max(-hb, wx - hw), maxX = Math.min(hb, wx + hw);
      const minZ = Math.max(-hb, wz - hw), maxZ = Math.min(hb, wz + hw);
      if (tx < minX || tx > maxX || tz < minZ || tz > maxZ) { k.side = -k.side; tx = fx + RIGHT[0] * 6 * k.side + TO_CAM[0] * 2.5; tz = fz + RIGHT[1] * 6 * k.side + TO_CAM[1] * 2.5; }
      tx = clamp(tx, minX, maxX); tz = clamp(tz, minZ, maxZ);
      if (this.clearance(tx, tz) > 2 && s.sample(s.w, tx, tz) < 0.04) { k.tx = tx; k.tz = tz; }   // never aim for the sea or a pond
    }
    const clr = this.clearance(k.x, k.z, _dir);
    let vx = 0, vz = 0, sp = 0;
    if (clr < 1.8) { vx = _dir[0]; vz = _dir[1]; sp = 2.6; k.wave = 0; }        // a machine is coming: step well clear
    else if (playing && k.tx != null) {
      const dx = k.tx - k.x, dz = k.tz - k.z, d = Math.hypot(dx, dz);
      if (d > 0.6) { vx = dx / d; vz = dz / d; sp = Math.min(1.3, d); }
    }
    if (sp > 0) {
      const nx = k.x + vx * sp * dt, nz = k.z + vz * sp * dt;
      if ((s.far ? Math.max(Math.abs(nx), Math.abs(nz)) < s.bound - 1 : s.inside(nx, nz, 1)) && s.sample(s.w, nx, nz) < 0.06) {
        // never walk into a machine
        if (clr < 1.8 || this.clearance(nx, nz) >= Math.min(clr, 1.8)) { k.x = nx; k.z = nz; }
      }
      k.yaw = turn(k.yaw, Math.atan2(vx, vz), dt * 8);
      k.walk += dt * sp * 6;
      busy = true;
    } else {
      k.walk *= 0.8;
      const look = sel || k.look;
      if (look) k.yaw = turn(k.yaw, Math.atan2(look.root.position.x - k.x, look.root.position.z - k.z), dt * 3);
      // now and then he waves at a machine hard at work nearby
      if (playing && (k.waveCd -= dt) < 0) {
        const near = this.fleet.find((m) => m.root.userData.busy && Math.hypot(m.root.position.x - k.x, m.root.position.z - k.z) < 10);
        if (near) { k.look = near; this.workerWave(2.2); } else k.waveCd = 5;
      }
    }
    k.y += (s.heightAt(k.x, k.z) - k.y) * Math.min(1, dt * 10);
    const sw = Math.sin(k.walk) * Math.min(1, sp);
    k.legs[0].rotation.x = sw * 0.6; k.legs[1].rotation.x = -sw * 0.6;
    k.arms[0].rotation.set(-sw * 0.5, 0, 0);
    if (k.wave > 0) {
      k.wave -= dt; busy = true;
      k.arms[1].rotation.set(0, 0, 2.5 + 0.35 * Math.sin(time * 9));
    } else k.arms[1].rotation.set(sw * 0.5, 0, 0);
    k.root.position.set(k.x, k.y, k.z);
    k.root.rotation.set(0, k.yaw, 0);
    return busy;
  }

  makeView() { return this.view(); }

  update(dt, time) {
    const day = this.daylight;
    const playing = !!(day && day.running && !day.over) && !this.asleep();
    if (playing) this.play += dt;
    this.gatherFeet();
    const v = this.view();
    let busy = false;
    busy = this.updateToys(dt, time) || busy;
    busy = this.updateCastles(dt) || busy;
    busy = this.updateMud(dt) || busy;
    busy = this.updateRain(dt, time) || busy;
    busy = this.updateGull(dt, time, v, playing) || busy;
    busy = this.updateCrabs(dt, time, v, playing) || busy;
    busy = this.updateWorker(dt, time, v, playing) || busy;
    return busy;
  }
}

function bez(a, b, c, t, out) {
  const u = 1 - t;
  out.set(a.x * u * u + 2 * b.x * u * t + c.x * t * t, a.y * u * u + 2 * b.y * u * t + c.y * t * t, a.z * u * u + 2 * b.z * u * t + c.z * t * t);
  return out;
}
function turn(a, b, k) {
  let d = b - a;
  while (d > Math.PI) d -= TAU;
  while (d < -Math.PI) d += TAU;
  return a + d * Math.min(1, k);
}
const _up = new THREE.Vector3(0, 1, 0), _z = new THREE.Vector3(0, 0, 1), _n = new THREE.Vector3();
const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _o = new THREE.Vector3(), _d = new THREE.Vector3();
const _dir = [0, 0];
const _grey = new THREE.Color('#9fb0bd'), _rainTint = new THREE.Color('#c9d3e0');
