// The world around the sand: wooden sandbox frame, grass, and quiet building-site props in the corners.
// Only the cones answer a tap (a little wobble); everything else is just there to look at.
//
// Public API (used by other files): new Scenery(size), .group, .coneAt(worldPoint, maxDist), .update(dt), RIM_TOP.
// Added (internal builders, all called from the constructor):
//   sandbags(x, z, ry)  planks(x, z, ry)  barrels(x, z, ry)  wheelbarrow(x, z, ry)  toolbox(x, z, ry)
//   bucketAndSpade(x, z, ry)  siteSign(x, z, ry)  rocks(x, z, s)  coneRow(x, z, dx, dz, n)
//   scatter()  grass tufts, little flower patches and pebbles, instanced so they cost 4 draw calls in all
// The new static props share one material palette and are merged into one mesh per material
// (plus one outline mesh), so together they cost about 18 draw calls whatever their number.
// Every prop stays outside the sand and its frame, and at least 2 units from the hose standpipe.
import * as THREE from 'three';
import { toon, PartBuilder, woodTexture, grassTexture, hazardTexture } from './toon.js';
import { BED } from './sim.js';
import { season } from './season.js';

// Row 55 (Eddie: "All four, follow the calendar"): the ground round the sandbox follows the season, picked once when the
// game loads (season.js). Summer is the look it always had. Winter: the grass ring lies under snow, the colour of the
// preserve's snow skin, with a low bank of shovelled snow along the bare earth path round the box, so the sand and its
// frame stay clear to dig; the trees are bare with snow along their branches, the bushes snow-capped, no flowers, a few
// dry grass tufts poking through. Autumn: a golden, faded grass with fallen leaves, orange and red trees. Spring: fresh
// grass, many more flowers, blossom on the trees. Nothing here moves with the season during play.
const SEASON = season.now;
const SNOW = 0xf3f7fb;   // as the preserve's snow ('#f3f7fb', materials.js)

function seasonTex(draw) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  draw(c.getContext('2d'), 256, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(14, 14);
  return t;
}
// snow: smooth white with soft blue hollows and a few sparkles
function snowTexture() {
  return seasonTex((g, w, h) => {
    g.fillStyle = '#f3f7fb'; g.fillRect(0, 0, w, h);
    let s = 5;
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let k = 0; k < 40; k++) {
      const x = rnd() * w, y = rnd() * h, r = 10 + rnd() * 26;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, 'rgba(196,214,236,0.35)'); gr.addColorStop(1, 'rgba(196,214,236,0)');
      g.fillStyle = gr; g.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
    g.fillStyle = 'rgba(255,255,255,0.95)';
    for (let k = 0; k < 70; k++) g.fillRect(rnd() * w, rnd() * h, 1.5, 1.5);
  });
}
// autumn grass: faded gold-green blades with leaves lying in it
function autumnGrassTexture() {
  return seasonTex((g, w, h) => {
    g.fillStyle = '#a9b65e'; g.fillRect(0, 0, w, h);
    let s = 7;
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let k = 0; k < 240; k++) {
      const x = rnd() * w, y = rnd() * h;
      g.strokeStyle = rnd() < 0.5 ? 'rgba(120,128,52,0.55)' : 'rgba(214,198,110,0.6)';
      g.lineWidth = 2;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x - 3, y - 8); g.moveTo(x, y); g.lineTo(x + 3, y - 7); g.stroke();
    }
    const leaf = ['#e0782c', '#c9452c', '#e8b23a', '#b8662e'];
    for (let k = 0; k < 26; k++) {
      g.save(); g.translate(rnd() * w, rnd() * h); g.rotate(rnd() * 6.3);
      g.fillStyle = leaf[Math.floor(rnd() * leaf.length)];
      g.beginPath(); g.ellipse(0, 0, 5, 2.6, 0, 0, 6.3); g.fill();
      g.restore();
    }
  });
}
// spring grass: a brighter, fresher green
function springGrassTexture() {
  return seasonTex((g, w, h) => {
    g.fillStyle = '#93d167'; g.fillRect(0, 0, w, h);
    let s = 3;
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let k = 0; k < 260; k++) {
      const x = rnd() * w, y = rnd() * h;
      g.strokeStyle = rnd() < 0.5 ? 'rgba(78,148,62,0.5)' : 'rgba(184,228,128,0.65)';
      g.lineWidth = 2;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x - 3, y - 8); g.moveTo(x, y); g.lineTo(x + 3, y - 7); g.stroke();
    }
  });
}

// A big flat ground plane with a square hole where the sand box sits (so it never shows inside a deep hole),
// built from four strips whose texture coordinates match one plane of side `full`, so textures tile as before.
function ringPlane(full, hole) {
  const h = hole / 2, f = full / 2, parts = [];
  for (const [x0, x1, y0, y1] of [[-f, f, h, f], [-f, f, -f, -h], [-f, -h, -h, h], [h, f, -h, h]]) {
    const g = new THREE.PlaneGeometry(x1 - x0, y1 - y0);
    g.translate((x0 + x1) / 2, (y0 + y1) / 2, 0);
    const p = g.attributes.position, uv = g.attributes.uv;
    for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) + f) / full, (p.getY(i) + f) / full);
    parts.push(g);
  }
  const out = new THREE.BufferGeometry();
  const pos = [], nor = [], uvs = [], idx = [];
  for (const g of parts) {
    const base = pos.length / 3;
    pos.push(...g.attributes.position.array); nor.push(...g.attributes.normal.array); uvs.push(...g.attributes.uv.array);
    for (const k of g.index.array) idx.push(base + k);
  }
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  out.setIndex(idx);
  return out;
}

export const RIM_TOP = 1.35;

const _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(1, 1, 1);
function mat4(x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  _e.set(rx, ry, rz, 'YXZ');
  return new THREE.Matrix4().compose(_v.set(x, y, z), _q.setFromEuler(_e), _s.set(sx, sy, sz));
}

// Places pieces of many props into one PartBuilder; at() starts a prop, push()/pop() nest a sub-frame.
class Kit {
  constructor() { this.pb = new PartBuilder(); this.base = new THREE.Matrix4(); this.stack = []; }
  at(x, z, ry = 0, s = 1) { this.base.copy(mat4(x, -0.1, z, 0, ry, 0, s, s, s)); this.stack.length = 0; return this; }
  push(x, y, z, rx = 0, ry = 0, rz = 0) { this.stack.push(this.base.clone()); this.base.multiply(mat4(x, y, z, rx, ry, rz)); return this; }
  pop() { this.base.copy(this.stack.pop()); return this; }
  add(geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, outline = true, sx = 1, sy = 1, sz = 1) {
    this.pb.addM(geo, mat, this.base.clone().multiply(mat4(x, y, z, rx, ry, rz, sx, sy, sz)), outline);
    return this;
  }
}

// Merge pieces that each carry one flat colour into a single geometry with a colour attribute.
function mergeColored(list) {
  const parts = list.map(({ geo, matrix, color }) => {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    if (matrix) g.applyMatrix4(matrix);
    return { g, color };
  });
  let n = 0;
  for (const p of parts) n += p.g.attributes.position.count;
  const pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3), col = new Float32Array(n * 3);
  let o = 0;
  for (const { g, color } of parts) {
    const c = g.attributes.position.count;
    pos.set(g.attributes.position.array, o * 3);
    nrm.set(g.attributes.normal.array, o * 3);
    for (let i = 0; i < c; i++) { col[(o + i) * 3] = color.r; col[(o + i) * 3 + 1] = color.g; col[(o + i) * 3 + 2] = color.b; }
    o += c;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.computeBoundingSphere();
  return out;
}

// A friendly text-free site sign: a little yellow digger and a sand pile.
function signTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 168;
  const g = c.getContext('2d');
  const rr = (x, y, w, h, r) => {
    g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  };
  g.fillStyle = '#f28c28'; rr(0, 0, 256, 168, 18); g.fill();
  g.fillStyle = '#fff6d8'; rr(11, 11, 234, 146, 12); g.fill();
  g.save(); rr(11, 11, 234, 146, 12); g.clip();
  g.fillStyle = '#e7b96d'; g.beginPath(); g.ellipse(200, 158, 62, 32, 0, Math.PI, 0); g.fill();
  g.fillStyle = '#8cc665'; g.fillRect(11, 140, 234, 20);
  g.restore();
  g.lineJoin = 'round'; g.lineCap = 'round'; g.strokeStyle = '#2a2118';
  // tracks
  g.lineWidth = 5; g.fillStyle = '#4a4a4a'; rr(36, 112, 104, 26, 13); g.fill(); g.stroke();
  g.fillStyle = '#9aa1a8';
  for (const x of [52, 76, 100, 124]) { g.beginPath(); g.arc(x, 125, 7, 0, Math.PI * 2); g.fill(); }
  // body and cab
  g.fillStyle = '#f2b705';
  g.beginPath(); g.rect(46, 82, 84, 30); g.fill(); g.stroke();
  g.beginPath(); g.rect(54, 48, 42, 36); g.fill(); g.stroke();
  g.lineWidth = 3; g.fillStyle = '#bfe4f2'; g.beginPath(); g.rect(62, 55, 26, 19); g.fill(); g.stroke();
  // arm (outlined) and bucket
  g.lineWidth = 15; g.beginPath(); g.moveTo(118, 88); g.lineTo(160, 50); g.lineTo(198, 94); g.stroke();
  g.lineWidth = 8; g.strokeStyle = '#f2b705'; g.stroke();
  g.strokeStyle = '#2a2118'; g.lineWidth = 5; g.fillStyle = '#8a9097';
  g.beginPath(); g.moveTo(186, 90); g.lineTo(214, 98); g.lineTo(206, 124); g.lineTo(184, 112); g.closePath(); g.fill(); g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export class Scenery {
  constructor(size) {
    this.size = size;
    this.group = new THREE.Group();
    this.group.position.y = BED;   // the ground sits BED above the box floor: the sand inside is that much deeper
    this.cones = [];
    this.spots = [];           // [x, z, radius] footprints, so scattered grass keeps out of the props
    this.seed = 20261214;
    const S = size, t = 0.32;
    const wood = woodTexture();
    const woodMat = toon(0xffffff, { map: wood });
    const capMat = toon(0xe8b47a);
    const postMat = toon(0xb57a42);

    // grass
    const grassMat = toon(0xffffff, { map: SEASON === 'winter' ? snowTexture() : SEASON === 'autumn' ? autumnGrassTexture() : SEASON === 'spring' ? springGrassTexture() : grassTexture() });
    const grass = new THREE.Mesh(ringPlane(Math.max(120, size * 4), S + 0.5), grassMat);
    grass.rotation.x = -Math.PI / 2;
    grass.position.y = -0.1;
    grass.receiveShadow = true;
    this.group.add(grass);
    // a ring of bare earth round the box
    const earth = new THREE.Mesh(ringPlane(S + 2.6, S + 0.5), toon(0xc9a877));
    earth.rotation.x = -Math.PI / 2;
    earth.position.y = -0.09;
    earth.receiveShadow = true;
    this.group.add(earth);

    // frame
    const fr = new PartBuilder();
    const h = RIM_TOP + 0.1;
    for (const [x, z, w, d] of [[0, -(S / 2 + t / 2), S + 2 * t, t], [0, S / 2 + t / 2, S + 2 * t, t], [-(S / 2 + t / 2), 0, t, S], [S / 2 + t / 2, 0, t, S]]) {
      fr.add(new THREE.BoxGeometry(w, h, d), woodMat, x, h / 2 - 0.1, z);
      // the wall carries on down below the grass to the box floor, seen only from inside a deep hole by the wall
      fr.add(new THREE.BoxGeometry(w, BED + 0.02, d), postMat, x, -0.1 - BED / 2, z, 0, 0, 0, false);
      fr.add(new THREE.BoxGeometry(w + 0.08, 0.1, d + 0.12), capMat, x, RIM_TOP + 0.05, z);
    }
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) fr.add(new THREE.BoxGeometry(0.46, h + 0.2, 0.46), postMat, sx * (S / 2 + t / 2), (h + 0.2) / 2 - 0.1, sz * (S / 2 + t / 2));
    // plank seams
    for (let k = 1; k < 3; k++) {
      const y = k * h / 3 - 0.1;
      for (const [x, z, w, d] of [[0, -(S / 2 + t) - 0.005, S + 2 * t, 0.02], [0, S / 2 + t + 0.005, S + 2 * t, 0.02], [-(S / 2 + t) - 0.005, 0, 0.02, S], [S / 2 + t + 0.005, 0, 0.02, S]])
        fr.add(new THREE.BoxGeometry(w, 0.025, d), postMat, x, y, z, 0, 0, 0, false);
    }
    const frame = new THREE.Group();
    fr.build(frame, { thickness: 0.04 });
    this.group.add(frame);
    // the box floor, only seen where the sand is dug right down
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(S, S), toon(0x7d98ab));
    floor.rotation.x = -Math.PI / 2; floor.position.y = -BED - 0.01; floor.receiveShadow = true;
    this.group.add(floor);

    const H = S / 2;
    // the hose standpipe lives at this corner (see hose.js): keep it clear
    this.spots.push([-H - 0.75, H + 0.75, 2.0]);
    // props: placed off the middle of each side, where the screen corners are empty
    this.fence(-H - 4.2, 0, Math.PI / 2, 7);
    this.cone(-H - 1.6, -2.2); this.cone(-H - 1.4, 1.4); this.cone(-H - 2.4, 3.2);
    this.pipes(-1.5, -H - 2.6);
    this.hut(3.2, -H - 4.4);
    this.cone(1.8, -H - 1.5);
    this.bush(H + 2.4, -1.5, 1.1); this.bush(H + 2.0, 2.6, 0.8); this.bush(H + 4.5, 0.4, 1.3);
    this.barrier(H + 1.6, 0.6, Math.PI / 2);
    this.tree(-2.6, H + 3.6);
    this.bush(1.2, H + 2.2, 0.9);
    this.cone(-0.6, H + 1.5); this.cone(2.8, H + 1.7);
    this.tree(-H - 5.5, -H - 5.0, 1.2);
    this.tree(H + 5.2, H + 5.4, 1.3);
    this.tree(H + 6.5, -H - 6.0, 1.1);
    this.tree(-H - 6.5, H + 6.0, 1.0);

    // ---- more site detail: one shared palette, merged into a handful of meshes ----
    this.pal = {
      wood: toon(0xffffff, { map: woodTexture() }), woodDark: toon(0xa8703c),
      burlap: toon(0xdcc38e), burlap2: toon(0xc9ad78),
      blue: toon(0x3f86d1), red: toon(0xe0483a), redDark: toon(0xb23a2c), yellow: toon(0xf2c12e), green: toon(0x3fae5a),
      band: toon(0x2b4a73), metal: toon(0x8a9097), rubber: toon(0x2f2f33), sand: toon(0xe3c48a), concrete: toon(0xb9b2a6),
      signWhite: toon(0xf4f1e8), signPic: toon(0xffffff, { map: signTexture() }),
      rock: toon(0x9d978c), rock2: toon(0x847e74),
    };
    this.kit = new Kit();
    // far side (top of the screen): taller things are fine here, they never hide the sand
    this.wheelbarrow(-9.6, -H - 2.1, 0.5);
    this.planks(-6.0, -H - 2.4, 0.08);
    this.siteSign(6.6, -H - 2.2, Math.PI / 4);
    this.coneRow(9.0, -H - 1.4, 1.2, 0, 3);
    this.rocks(-H - 1.8, -H - 1.9, 1.0);
    this.sandbags(-H - 2.1, -6.6, Math.PI / 2);
    this.rocks(-H - 2.1, -10.0, 1.2);
    this.barrels(-H - 2.5, 6.6, 0.3);
    // near side (bottom of the screen): only low things, so nothing covers the sandbox
    this.toolbox(H + 1.9, -6.4, 0.6);
    this.rocks(H + 2.3, 6.2, 0.9);
    this.rocks(H + 3.1, -10.2, 1.1);
    this.bucketAndSpade(5.6, H + 1.8, Math.PI / 4);
    this.rocks(-7.2, H + 2.1, 1.0);
    this.rocks(9.5, H + 2.7, 0.8);
    const props = new THREE.Group();
    this.kit.pb.build(props, { thickness: 0.03 });
    this.group.add(props);
    this.kit = null;

    this.scatter();
  }

  rand() { return (this.seed = (this.seed * 16807) % 2147483647) / 2147483647; }

  add(pb, x, z, ry = 0, s = 1, thick = 0.035, r = 0.95 * s) {
    const g = new THREE.Group();
    pb.build(g, { thickness: thick });
    g.position.set(x, -0.1, z);
    g.rotation.y = ry;
    g.scale.setScalar(s);
    this.group.add(g);
    this.spots.push([x, z, r]);
    return g;
  }

  cone(x, z) {
    const pb = new PartBuilder();
    pb.add(new THREE.BoxGeometry(0.5, 0.06, 0.5), toon(0x2b2b2b), 0, 0.03, 0);
    pb.add(new THREE.ConeGeometry(0.2, 0.7, 18), toon(0xf26b1d), 0, 0.41, 0);
    pb.add(new THREE.CylinderGeometry(0.115, 0.145, 0.14, 18), toon(0xffffff), 0, 0.42, 0, 0, 0, 0, false);
    const g = this.add(pb, x, z, Math.random() * 3, 1, 0.035, 0.5);
    this.cones.push({ g, wob: 0, phase: Math.random() * 6 });
  }

  fence(x, z, ry, len) {
    const pb = new PartBuilder();
    const m = toon(0xc08a50);
    const n = Math.round(len / 1.2);
    for (let k = 0; k <= n; k++) pb.add(new THREE.BoxGeometry(0.14, 1.0, 0.14), m, -len / 2 + k * len / n, 0.5, 0);
    pb.add(new THREE.BoxGeometry(len, 0.12, 0.06), m, 0, 0.75, 0.08);
    pb.add(new THREE.BoxGeometry(len, 0.12, 0.06), m, 0, 0.4, 0.08);
    this.add(pb, x, z, ry, 1, 0.035, 0.4);
    for (let k = 0; k <= n; k++) {
      const u = -len / 2 + k * len / n;
      this.spots.push([x + Math.cos(ry) * u, z - Math.sin(ry) * u, 0.4]);
    }
  }

  pipes(x, z) {
    const pb = new PartBuilder();
    const c = [toon(0xd9632b), toon(0x8a9097), toon(0xd9632b)];
    const pos = [[-0.32, 0.25], [0.32, 0.25], [0, 0.78]];
    for (let k = 0; k < 3; k++) {
      pb.add(new THREE.CylinderGeometry(0.27, 0.27, 2.6, 20, 1, true).rotateZ(Math.PI / 2), c[k], 0, pos[k][1], pos[k][0]);
      pb.add(new THREE.CylinderGeometry(0.18, 0.18, 2.62, 20, 1, true).rotateZ(Math.PI / 2), toon(0x3a3a3a, { side: THREE.BackSide }), 0, pos[k][1], pos[k][0], 0, 0, 0, false);
    }
    pb.add(new THREE.BoxGeometry(0.15, 0.12, 1.2), toon(0x8b5a2b), -0.9, 0.06, 0);
    pb.add(new THREE.BoxGeometry(0.15, 0.12, 1.2), toon(0x8b5a2b), 0.9, 0.06, 0);
    this.add(pb, x, z, 0.2, 1, 0.035, 1.5);
  }

  hut(x, z) {
    const pb = new PartBuilder();
    pb.add(new THREE.BoxGeometry(2.0, 1.6, 1.5), toon(0x4f87b8), 0, 0.8, 0);
    const roof = new THREE.CylinderGeometry(0.01, 1.35, 0.6, 4, 1).rotateY(Math.PI / 4).scale(1.1, 1, 0.85);
    pb.add(roof, toon(SEASON === 'winter' ? SNOW : 0x9b3d2e), 0, 1.9, 0);
    pb.add(new THREE.BoxGeometry(0.6, 1.1, 0.04), toon(0x2f5f8a), 0.4, 0.55, 0.77);
    pb.add(new THREE.BoxGeometry(0.5, 0.4, 0.04), toon(0xbfe4f2), -0.5, 1.0, 0.77);
    this.add(pb, x, z, -0.3, 1, 0.035, 1.4);
  }

  bush(x, z, s = 1) {
    const pb = new PartBuilder();
    // row 55: an evergreen-ish bush keeps its shape all year; its colours and what lies on it follow the season
    const [c1, c2] = SEASON === 'autumn' ? [0xb8662e, 0xd9893a] : SEASON === 'winter' ? [0x4e7a48, 0x5e8a52] : SEASON === 'spring' ? [0x62a84a, 0x82c460] : [0x5e9e48, 0x76b85a];
    const m = toon(c1), m2 = toon(c2);
    pb.add(new THREE.SphereGeometry(0.6, 14, 10), m, 0, 0.45, 0);
    pb.add(new THREE.SphereGeometry(0.45, 14, 10), m2, 0.5, 0.35, 0.2);
    pb.add(new THREE.SphereGeometry(0.42, 14, 10), m2, -0.45, 0.32, -0.15);
    if (SEASON === 'winter') {   // snow lying on top of each ball
      const w = toon(SNOW);
      pb.add(new THREE.SphereGeometry(0.5, 14, 8).scale(1, 0.42, 1), w, 0, 0.86, 0, 0, 0, 0, false);
      pb.add(new THREE.SphereGeometry(0.36, 12, 8).scale(1, 0.42, 1), w, 0.5, 0.64, 0.2, 0, 0, 0, false);
      pb.add(new THREE.SphereGeometry(0.34, 12, 8).scale(1, 0.42, 1), w, -0.45, 0.6, -0.15, 0, 0, 0, false);
    } else if (SEASON === 'spring') {   // little pink and white flowers dotted over it
      const pk = toon(0xff9cc2), wt = toon(0xffffff);
      for (let k = 0; k < 9; k++) {
        const a = k * 2.4, y = 0.45 + Math.cos(k * 1.3) * 0.3, r = Math.sqrt(Math.max(0, 0.36 - (y - 0.45) ** 2)) + 0.02;
        pb.add(new THREE.SphereGeometry(0.07, 6, 4), k % 2 ? pk : wt, Math.cos(a) * r, y, Math.sin(a) * r, 0, 0, 0, false);
      }
    }
    this.add(pb, x, z, Math.random() * 3, s, 0.035, 1.0 * s);
  }

  tree(x, z, s = 1) {
    const pb = new PartBuilder();
    pb.add(new THREE.CylinderGeometry(0.14, 0.2, 1.6, 10), toon(0x8b5a2b), 0, 0.8, 0);
    if (SEASON === 'winter') {
      // row 55: bare in winter: the trunk carries on up and forks into branches, each with a line of snow on top
      const bark = toon(0x7a5232), w = toon(SNOW);
      pb.add(new THREE.CylinderGeometry(0.09, 0.14, 1.0, 8), bark, 0, 2.05, 0);
      for (let k = 0; k < 6; k++) {
        const a = k * 2.2 + 0.4, up = 0.5 + (k % 3) * 0.18, L = 0.9 - (k % 3) * 0.15, y = 1.45 + (k % 3) * 0.32;
        const tilt = Math.PI / 2 - up, cx = Math.cos(a) * Math.sin(tilt) * L / 2, cz = Math.sin(a) * Math.sin(tilt) * L / 2, cy = y + Math.cos(tilt) * L / 2;
        const br = new THREE.CylinderGeometry(0.035, 0.07, L, 6).rotateZ(-tilt).rotateY(-a);
        pb.add(br, bark, cx, cy, cz);
        const sn = new THREE.CylinderGeometry(0.045, 0.06, L * 0.75, 6).rotateZ(-tilt).rotateY(-a);
        pb.add(sn, w, cx * 1.1, cy + 0.06, cz * 1.1, 0, 0, 0, false);
      }
      pb.add(new THREE.SphereGeometry(0.12, 8, 6).scale(1, 0.5, 1), w, 0, 2.56, 0, 0, 0, 0, false);
    } else {
      const [c1, c2] = SEASON === 'autumn' ? [[0xe07a2c, 0xd04a2c, 0xe9b23c][Math.floor(Math.random() * 3)], 0xe89a3a] : SEASON === 'spring' ? [0x5fae4a, 0x7cc45c] : [0x4f9a42, 0x67b350];
      pb.add(new THREE.SphereGeometry(0.95, 16, 12), toon(c1), 0, 2.2, 0);
      pb.add(new THREE.SphereGeometry(0.7, 16, 12), toon(c2), 0.55, 1.85, 0.3);
      pb.add(new THREE.SphereGeometry(0.65, 16, 12), toon(c2), -0.5, 1.9, -0.25);
      if (SEASON === 'spring') {   // blossom
        const pk = toon(0xffb3cf), wt = toon(0xfff4f8);
        for (let k = 0; k < 16; k++) {
          const a = k * 2.4, v = Math.cos(k * 0.9) * 0.8, r = Math.sqrt(1 - v * v) * 0.96;
          pb.add(new THREE.SphereGeometry(0.09, 6, 4), k % 3 ? pk : wt, Math.cos(a) * r, 2.2 + v * 0.96, Math.sin(a) * r, 0, 0, 0, false);
        }
      }
    }
    this.add(pb, x, z, Math.random() * 3, s, 0.04, 0.5 * s);
  }

  barrier(x, z, ry) {
    const pb = new PartBuilder();
    const tex = hazardTexture();
    tex.repeat.set(2, 1); tex.wrapS = THREE.RepeatWrapping;
    pb.add(new THREE.BoxGeometry(0.1, 0.9, 0.1), toon(0x8a9097), -0.9, 0.45, 0);
    pb.add(new THREE.BoxGeometry(0.1, 0.9, 0.1), toon(0x8a9097), 0.9, 0.45, 0);
    pb.add(new THREE.BoxGeometry(2.1, 0.25, 0.06), toon(0xffffff, { map: tex }), 0, 0.72, 0);
    pb.add(new THREE.BoxGeometry(0.5, 0.06, 0.4), toon(0x555555), -0.9, 0.03, 0);
    pb.add(new THREE.BoxGeometry(0.5, 0.06, 0.4), toon(0x555555), 0.9, 0.03, 0);
    this.add(pb, x, z, ry, 1, 0.035, 1.2);
  }

  // ---------- merged props ----------

  sandbags(x, z, ry) {
    const k = this.kit.at(x, z, ry), P = this.pal;
    const bag = new THREE.SphereGeometry(0.5, 12, 8);
    const rows = [[-0.82, 0.16], [0, 0.16], [0.82, 0.16], [-0.41, 0.45], [0.41, 0.45], [0, 0.74]];
    rows.forEach(([bx, by], i) => k.add(bag, i % 2 ? P.burlap2 : P.burlap, bx, by, (this.rand() - 0.5) * 0.06, 0, (this.rand() - 0.5) * 0.16, 0, true, 0.43, 0.17, 0.25));
    this.spots.push([x, z, 1.4]);
  }

  planks(x, z, ry) {
    const k = this.kit.at(x, z, ry), P = this.pal;
    const batten = new THREE.BoxGeometry(0.14, 0.08, 1.1), plank = new THREE.BoxGeometry(2.4, 0.1, 0.3);
    for (let l = 0; l < 4; l++) {
      const y = l * 0.19;
      k.add(batten, P.woodDark, -0.85, y + 0.04, 0); k.add(batten, P.woodDark, 0.85, y + 0.04, 0);
      const zs = l === 3 ? [-0.17, 0.17] : [-0.34, 0, 0.34];
      for (const pz of zs) k.add(plank, P.wood, (this.rand() - 0.5) * 0.14, y + 0.13, pz, 0, (this.rand() - 0.5) * 0.04, 0);
    }
    this.spots.push([x, z, 1.4]);
  }

  barrel(mat, lying) {
    const k = this.kit, P = this.pal;
    if (lying) k.push(0, 0.36, 0, 0, 0, Math.PI / 2).push(0, -0.5, 0);
    k.add(new THREE.CylinderGeometry(0.36, 0.36, 1.0, 20), mat, 0, 0.5, 0);
    const band = new THREE.CylinderGeometry(0.375, 0.375, 0.06, 20);
    k.add(band, P.band, 0, 0.24, 0, 0, 0, 0, false); k.add(band, P.band, 0, 0.76, 0, 0, 0, 0, false);
    k.add(new THREE.CylinderGeometry(0.3, 0.3, 0.02, 20), P.metal, 0, 1.005, 0, 0, 0, 0, false);
    k.add(new THREE.CylinderGeometry(0.05, 0.05, 0.05, 10), P.metal, 0.17, 1.03, 0.08);
    if (lying) k.pop().pop();
  }

  barrels(x, z, ry) {
    const k = this.kit.at(x, z, ry), P = this.pal;
    this.barrel(P.blue, false);
    k.push(0.78, 0, 0.18); this.barrel(P.red, false); k.pop();
    k.push(0.35, 0, -0.95, 0, 0.35, 0); this.barrel(P.yellow, true); k.pop();
    this.spots.push([x + 0.3, z - 0.2, 1.4]);
  }

  wheelbarrow(x, z, ry) {
    const k = this.kit.at(x, z, ry), P = this.pal;
    const tub = new THREE.CylinderGeometry(0.62, 0.42, 0.36, 4, 1).rotateY(Math.PI / 4);
    k.add(tub, P.green, -0.05, 0.62, 0, 0, 0, 0, true, 1.2, 1, 0.8);
    k.add(new THREE.CylinderGeometry(0.58, 0.58, 0.04, 4).rotateY(Math.PI / 4), P.sand, -0.05, 0.77, 0, 0, 0, 0, false, 1.2, 1, 0.8);
    k.add(new THREE.SphereGeometry(0.4, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), P.sand, -0.05, 0.78, 0, 0, 0, 0, true, 1.1, 0.35, 0.72);
    k.add(new THREE.TorusGeometry(0.17, 0.065, 8, 18), P.rubber, 0.78, 0.24, 0);
    k.add(new THREE.CylinderGeometry(0.08, 0.08, 0.18, 12).rotateX(Math.PI / 2), P.yellow, 0.78, 0.24, 0);
    const handle = new THREE.BoxGeometry(1.75, 0.07, 0.07), grip = new THREE.CylinderGeometry(0.045, 0.045, 0.2, 8).rotateZ(Math.PI / 2);
    const leg = new THREE.BoxGeometry(0.06, 0.44, 0.06);
    for (const s of [-1, 1]) {
      k.add(handle, P.woodDark, 0.05, 0.42, s * 0.3, 0, 0, -0.16);
      k.add(grip, P.red, -0.9, 0.57, s * 0.3, 0, 0, -0.16);
      k.add(leg, P.metal, -0.45, 0.22, s * 0.3);
    }
    this.spots.push([x, z, 1.2]);
  }

  toolbox(x, z, ry) {
    const k = this.kit.at(x, z, ry), P = this.pal;
    k.add(new THREE.BoxGeometry(0.72, 0.3, 0.36), P.red, 0, 0.15, 0);
    k.add(new THREE.BoxGeometry(0.75, 0.07, 0.39), P.redDark, 0, 0.335, 0);
    k.add(new THREE.BoxGeometry(0.36, 0.045, 0.05), P.metal, 0, 0.47, 0);
    for (const s of [-1, 1]) {
      k.add(new THREE.BoxGeometry(0.04, 0.1, 0.04), P.metal, s * 0.16, 0.42, 0, 0, 0, 0, false);
      k.add(new THREE.BoxGeometry(0.07, 0.07, 0.02), P.yellow, s * 0.22, 0.29, 0.19, 0, 0, 0, false);
    }
    // a hammer left lying beside it
    k.push(0.62, 0, 0.2, 0, 0.5, 0);
    k.add(new THREE.BoxGeometry(0.42, 0.045, 0.06), P.woodDark, 0, 0.03, 0);
    k.add(new THREE.BoxGeometry(0.08, 0.08, 0.2), P.metal, 0.22, 0.045, 0);
    k.pop();
    this.spots.push([x + 0.2, z, 0.8]);
  }

  bucketAndSpade(x, z, ry) {
    const k = this.kit.at(x, z, ry), P = this.pal;
    k.add(new THREE.CylinderGeometry(0.24, 0.18, 0.34, 18), P.yellow, 0, 0.17, 0);
    k.add(new THREE.TorusGeometry(0.24, 0.025, 6, 20), P.yellow, 0, 0.34, 0, Math.PI / 2, 0, 0, false);
    k.add(new THREE.CylinderGeometry(0.22, 0.22, 0.02, 18), P.sand, 0, 0.3, 0, 0, 0, 0, false);
    k.add(new THREE.SphereGeometry(0.2, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), P.sand, 0, 0.3, 0, 0, 0, 0, false, 1, 0.45, 1);
    k.add(new THREE.TorusGeometry(0.24, 0.014, 6, 16, Math.PI), P.metal, 0, 0.34, 0, 0, 0, 0, false);
    // the spade, lying on the ground
    k.push(0.5, 0, 0.12, 0, -0.6, 0);
    k.add(new THREE.CylinderGeometry(0.028, 0.028, 0.5, 8).rotateZ(Math.PI / 2), P.blue, 0, 0.035, 0);
    k.add(new THREE.BoxGeometry(0.05, 0.045, 0.18), P.blue, -0.26, 0.035, 0);
    k.add(new THREE.BoxGeometry(0.22, 0.03, 0.2), P.red, 0.34, 0.025, 0);
    k.pop();
    this.spots.push([x + 0.2, z, 0.8]);
  }

  siteSign(x, z, ry) {
    const k = this.kit.at(x, z, ry), P = this.pal;
    for (const s of [-1, 1]) {
      k.add(new THREE.BoxGeometry(0.09, 1.55, 0.09), P.metal, s * 0.58, 0.775, 0);
      k.add(new THREE.BoxGeometry(0.3, 0.12, 0.3), P.concrete, s * 0.58, 0.06, 0);
    }
    k.add(new THREE.BoxGeometry(1.45, 0.98, 0.06), P.signWhite, 0, 1.3, 0);
    k.add(new THREE.PlaneGeometry(1.32, 0.86), P.signPic, 0, 1.3, 0.032, 0, 0, 0, false);
    this.spots.push([x, z, 1.0]);
  }

  rocks(x, z, s = 1) {
    const k = this.kit.at(x, z, this.rand() * 6, s), P = this.pal;
    const ico = new THREE.IcosahedronGeometry(1, 0);
    k.add(ico, P.rock, 0, 0.1, 0, 0.3, 0, 0.2, true, 0.36, 0.24, 0.3);
    k.add(ico, P.rock2, 0.4, 0.05, 0.16, 0.5, 0.4, 0, true, 0.2, 0.15, 0.18);
    k.add(ico, P.rock, -0.32, 0.03, -0.24, 0.1, 1.2, 0.4, true, 0.15, 0.11, 0.13);
    this.spots.push([x, z, 0.7 * s]);
  }

  // tappable cones in a line (each one wobbles like the others)
  coneRow(x, z, dx, dz, n) {
    for (let i = 0; i < n; i++) this.cone(x + dx * i, z + dz * i);
  }

  // ---------- scattered ground detail (instanced) ----------

  instanced(geo, mat, items, useColor) {
    const mesh = new THREE.InstancedMesh(geo, mat, items.length);
    const m = new THREE.Matrix4();
    items.forEach((it, i) => {
      m.copy(mat4(it.x, it.y, it.z, it.rx, it.ry, it.rz, it.sx, it.sy, it.sz));
      mesh.setMatrixAt(i, m);
      if (useColor) mesh.setColorAt(i, it.color);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    this.group.add(mesh);
    return mesh;
  }

  scatter() {
    const H = this.size / 2, R = H + 10, rnd = () => this.rand();
    const clear = (x, z, pad) => {
      for (const [sx, sz, sr] of this.spots) { const dx = x - sx, dz = z - sz; if (dx * dx + dz * dz < (sr + pad) * (sr + pad)) return false; }
      return true;
    };
    const edge = (x, z) => Math.max(Math.abs(x), Math.abs(z));

    // grass tufts: five blades, dark at the root and light at the tips
    const blades = [];
    for (let b = 0; b < 5; b++) {
      const h = 0.2 + (b % 3) * 0.06, a = b / 5 * Math.PI * 2 + 0.3, tilt = 0.25 + (b % 2) * 0.18;
      const geo = new THREE.ConeGeometry(0.035, h, 3, 1).translate(0, h / 2, 0);
      blades.push({ geo, matrix: mat4(Math.cos(a) * 0.03, 0, Math.sin(a) * 0.03, Math.sin(a) * tilt, 0, -Math.cos(a) * tilt), color: new THREE.Color(1, 1, 1) });
    }
    const tuftGeo = mergeColored(blades);
    // row 55: dry straw tufts poking through the snow in winter, faded gold ones in autumn
    const [r0, t0] = SEASON === 'winter' ? [0x8c7a4e, 0xd9c894] : SEASON === 'autumn' ? [0x7c8a3c, 0xd2be6a] : [0x4f8f3c, 0xa6d872];
    const root = new THREE.Color(r0), tip = new THREE.Color(t0), tc = new THREE.Color();
    const tp = tuftGeo.attributes.position, tcol = tuftGeo.attributes.color;
    for (let i = 0; i < tp.count; i++) {
      tc.copy(root).lerp(tip, Math.min(1, Math.max(0, tp.getY(i) / 0.3)));
      tcol.setXYZ(i, tc.r, tc.g, tc.b);
    }
    const tufts = [];
    const TUFTS = SEASON === 'winter' ? 70 : 340;
    for (let tries = 0; tufts.length < TUFTS && tries < 6000; tries++) {
      const x = (rnd() * 2 - 1) * R, z = (rnd() * 2 - 1) * R, e = edge(x, z);
      if (e < H + 1.45) continue;
      if (rnd() > 1.15 - (e - H) / (R - H)) continue;      // thicker near the sandbox, sparser far out
      if (!clear(x, z, 0.15)) continue;
      const s = 0.9 + rnd() * 0.7, v = 0.88 + rnd() * 0.22;
      tufts.push({ x, y: -0.1, z, ry: rnd() * 6.3, sx: s, sy: s * (0.8 + rnd() * 0.4), sz: s, color: new THREE.Color(v, v * (0.97 + rnd() * 0.06), v * 0.95) });
    }
    this.instanced(tuftGeo, toon(0xffffff, { vertexColors: true }), tufts, true);

    // flowers in little patches: stems and yellow middles in one mesh, coloured petals in another
    const green = new THREE.Color(0x4c9a3e), mid = new THREE.Color(0xf6c233), white = new THREE.Color(1, 1, 1);
    const stemGeo = mergeColored([
      { geo: new THREE.CylinderGeometry(0.012, 0.015, 0.23, 5).translate(0, 0.115, 0), color: green },
      { geo: new THREE.SphereGeometry(0.04, 6, 3), matrix: mat4(0.035, 0.07, 0, 0, 0, 0.5, 1, 0.25, 0.45), color: green },
      { geo: new THREE.SphereGeometry(0.03, 8, 5), matrix: mat4(0, 0.245, 0, 0, 0, 0, 1, 0.6, 1), color: mid },
    ]);
    const petals = [];
    for (let p = 0; p < 5; p++) {
      const a = p / 5 * Math.PI * 2;
      petals.push({ geo: new THREE.SphereGeometry(0.045, 7, 4), matrix: mat4(Math.cos(a) * 0.045, 0.235, Math.sin(a) * 0.045, 0, -a, 0, 1, 0.35, 0.62), color: white });
    }
    const headGeo = mergeColored(petals);
    const palette = [0xffffff, 0xff9cc2, 0xffd23f, 0xc7a4ff, 0x8fd3ff, 0xff8a65].map((c) => new THREE.Color(c));
    const flowers = [];
    const PATCHES = SEASON === 'winter' ? 0 : SEASON === 'autumn' ? 5 : SEASON === 'spring' ? 34 : 18;
    for (let tries = 0, patches = 0; patches < PATCHES && tries < 800; tries++) {
      const cx = (rnd() * 2 - 1) * (H + 8), cz = (rnd() * 2 - 1) * (H + 8), e = edge(cx, cz);
      if (e < H + 1.9 || !clear(cx, cz, 0.5)) continue;
      patches++;
      const col = palette[Math.floor(rnd() * palette.length)];
      const n = 3 + Math.floor(rnd() * 4);
      for (let f = 0; f < n; f++) {
        const x = cx + (rnd() - 0.5) * 1.0, z = cz + (rnd() - 0.5) * 1.0;
        if (edge(x, z) < H + 1.5 || !clear(x, z, 0.1)) continue;
        const s = 1.3 + rnd() * 0.5;
        flowers.push({ x, y: -0.1, z, rx: (rnd() - 0.5) * 0.3, ry: rnd() * 6.3, rz: (rnd() - 0.5) * 0.3, sx: s, sy: s * (0.85 + rnd() * 0.3), sz: s, color: col });
      }
    }
    if (flowers.length) {
      this.instanced(stemGeo, toon(0xffffff, { vertexColors: true }), flowers, false);
      this.instanced(headGeo, toon(0xffffff), flowers, true);
    }

    // row 55 autumn: fallen leaves on the grass, thickest under the trees and along the earth path
    if (SEASON === 'autumn') {
      const leafCol = [0xe0782c, 0xc9452c, 0xe8b23a, 0xb8662e, 0xd4612a].map((c) => new THREE.Color(c));
      const leaves = [];
      const trees = this.spots.filter((p) => p[2] >= 0.5);
      for (let tries = 0; leaves.length < 420 && tries < 8000; tries++) {
        let x, z;
        if (rnd() < 0.55 && trees.length) {   // under a tree or a bush
          const [tx, tz, tr] = trees[Math.floor(rnd() * trees.length)], a = rnd() * 6.3, d = Math.sqrt(rnd()) * (tr + 1.8);
          x = tx + Math.cos(a) * d; z = tz + Math.sin(a) * d;
        } else { x = (rnd() * 2 - 1) * (H + 9); z = (rnd() * 2 - 1) * (H + 9); }
        if (edge(x, z) < H + 0.6) continue;
        const s = 0.8 + rnd() * 0.6;
        leaves.push({ x, y: -0.085 + rnd() * 0.01, z, rx: (rnd() - 0.5) * 0.4, ry: rnd() * 6.3, rz: (rnd() - 0.5) * 0.4, sx: s, sy: s, sz: s, color: leafCol[Math.floor(rnd() * leafCol.length)] });
      }
      const leafGeo = new THREE.CircleGeometry(0.11, 7).rotateX(-Math.PI / 2).scale(1, 1, 0.55);
      this.instanced(leafGeo, toon(0xffffff, { side: THREE.DoubleSide }), leaves, true);
    }

    // row 55 winter: a low bank of shovelled snow along the outside of the bare earth path round the box (the path and
    // the sand stay clear), lumpy and broken where a prop stands
    if (SEASON === 'winter') {
      const lumps = [];
      const Hb = H + 1.42;
      for (let k = 0, n = 150; k < n; k++) {
        const u = (k + rnd() * 0.6) / n * 4, side = Math.floor(u), f = (u - side) * 2 - 1;
        const along = f * (Hb + 0.3), out = Hb + rnd() * 0.35;
        const [x, z] = side === 0 ? [along, -out] : side === 1 ? [out, along] : side === 2 ? [-along, out] : [-out, -along];
        if (!clear(x, z, 0.25)) continue;
        const s = 0.55 + rnd() * 0.55;
        lumps.push({ x, y: -0.12, z, ry: rnd() * 6.3, sx: s * (1.2 + rnd() * 0.6), sy: s * (0.32 + rnd() * 0.18), sz: s, color: new THREE.Color(SNOW) });
      }
      this.instanced(new THREE.SphereGeometry(0.42, 10, 6), toon(SNOW), lumps, false);
    }

    // pebbles on the bare earth ring
    const pebbles = [];
    const stone = [0xa39d92, 0x8c867b, 0xbfb29b, 0x9a8f80].map((c) => new THREE.Color(c));
    for (let tries = 0; pebbles.length < 90 && tries < 2000; tries++) {
      const x = (rnd() * 2 - 1) * (H + 1.25), z = (rnd() * 2 - 1) * (H + 1.25);
      if (edge(x, z) < H + 0.58 || !clear(x, z, 0)) continue;
      const s = 0.6 + rnd() * 0.8;
      pebbles.push({ x, y: -0.08, z, rx: rnd() * 3, ry: rnd() * 6.3, rz: rnd() * 3, sx: s * (0.8 + rnd() * 0.5), sy: s * 0.6, sz: s, color: stone[Math.floor(rnd() * stone.length)] });
    }
    this.instanced(new THREE.IcosahedronGeometry(0.07, 0), toon(0xffffff), pebbles, true);
  }

  coneAt(worldPoint, maxDist) {
    let best = null, bd = maxDist;
    for (const c of this.cones) {
      const d = Math.hypot(c.g.position.x - worldPoint.x, c.g.position.z - worldPoint.z);
      if (d < bd) { bd = d; best = c; }
    }
    return best;
  }

  update(dt) {
    let busy = false;
    for (const c of this.cones) {
      if (c.wob <= 0) continue;
      busy = true;
      c.wob = Math.max(0, c.wob - dt * 0.9);
      c.phase += dt * 14;
      c.g.rotation.x = Math.sin(c.phase) * 0.22 * c.wob;
      c.g.rotation.z = Math.cos(c.phase * 0.9) * 0.12 * c.wob;
    }
    return busy;
  }
}
