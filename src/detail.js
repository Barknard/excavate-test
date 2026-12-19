// Shared detail for the construction machines: one texture atlas, one part builder that merges a rigid part into as few
// meshes as it can, a fine-detail level that hides itself when the camera is far out, and little detail pieces
// (bolts, decals, lights, hoses, the operator in his seat) that every machine uses.
//
// DB (detail builder) collects the pieces of one rigid part:
//   add(geo, color, x, y, z, rx, ry, rz, outline = true)   colour: hex, THREE.Color, 'vertex' (the piece's own colours),
//                                                          an atlas tile name ('hazard', 'glass', 'chevron', ...) or a
//                                                          material (plain toon colours and atlas textures are folded in;
//                                                          anything else, like clear glass, gets a mesh of its own)
//   addM(geo, color, matrix, outline), addT(geo, material or tile, x..rz, outline = false), bar(a, c, t), rod(a, c, r)
//   fine(true) ... fine(false): pieces added in between are fine detail (no outline, no shadow), drawn only up close
//   push(matrix) / pop(): place a whole group of pieces in a sub-frame
//   build(group, { thickness, shadows }) -> one toon mesh for the part (atlas + vertex colours), one outline hull,
//     one fine-detail mesh when there is any, and a mesh per other material (clear glass)
// Every machine shares one material for its body and one for its fine detail, so they draw with the same program.
import * as THREE from 'three';
import { toon, toonGradient, addOutlineNormals, outlineMaterial, drawHazard, drawGrille, drawGlass } from './toon.js';

// ------------------------------------------------------------------ palette (the same paints as the machines)
export const C = {
  Y: 0xf2b705, YD: 0xd99a00, DK: 0x3a3e45, BK: 0x1f2124, ST: 0xd7dce3, RD: 0xc8452f, RB: 0x2b2d30, WH: 0xf1efe8,
  OR: 0xee7a22, BL: 0x3d86c6, GR: 0x8a9097, CH: 0xeef1f4, AMB: 0xffa531, LR: 0xd84a3a,
  SKIN: 0xf1c19a, VEST: 0xff7a1a, REFL: 0xf6f3b0, JEAN: 0x3f5f93, BOOT: 0x5a3a22, HAT: 0xffcc00, CHEEK: 0xf29a8a,
  LENS: 0xfff6d0, SEAM: 0xc48a00, GAUGE: 0x2b2f35,
};
const TAU = Math.PI * 2;

// ------------------------------------------------------------------ level of detail
// Fine detail shows when the camera draws at least FINE.ppu screen pixels per world unit (the whole-site view and the
// far zoom levels hide it). PartMesh, the body of every part, measures the camera once a frame as it is drawn; FineMesh
// reads the result through its `visible` (a frame late at most, which nobody sees). FINE.force: true / false for tests.
export const FINE = { on: true, ppu: 24, frame: -1, force: null };
export class PartMesh extends THREE.Mesh {
  onBeforeRender(renderer, scene, camera) {
    const f = renderer.info.render.frame;
    if (f === FINE.frame) return;
    FINE.frame = f;
    if (FINE.force != null) { FINE.on = FINE.force; return; }
    if (!camera.isOrthographicCamera) { FINE.on = true; return; }
    const w = (camera.right - camera.left) / (camera.zoom || 1);
    const px = renderer.domElement.clientWidth || renderer.domElement.width;
    FINE.on = w > 0 ? px / w >= FINE.ppu : true;
  }
}
export class FineMesh extends THREE.Mesh {
  get visible() { return this._vis !== false && FINE.on; }
  set visible(v) { this._vis = v; }
  copy(src, recursive) { super.copy(src, recursive); this._vis = src._vis; return this; }
}

// ------------------------------------------------------------------ the atlas
// One 512 x 512 picture: the old glass, hazard and grille paintings, chevrons, number plates, a warning sign, fleet
// markings, gauges and a white corner that every plain-coloured piece samples (its colour comes from the vertex colours).
import { LIVERY_TILES, paintLivery } from './livery.js';
const AW = 512;
const TILES = {
  glass: [0, 0, 128, 128], hazard: [128, 0, 256, 64], grille: [128, 64, 128, 64], chevron: [256, 64, 128, 64],
  warn: [384, 0, 64, 64], gauge: [448, 0, 32, 32], screen: [480, 0, 32, 32], ...LIVERY_TILES,
  vent: [384, 96, 128, 32], tread: [0, 224, 128, 32], white: [448, 448, 64, 64],
};
for (let k = 1; k <= 12; k++) TILES['n' + k] = [((k - 1) % 8) * 64, 128 + Math.floor((k - 1) / 8) * 48, 64, 44];
let ATLAS = null;
function atlas() {
  if (ATLAS) return ATLAS;
  const c = document.createElement('canvas');
  c.width = c.height = AW;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, AW, AW);
  const tile = (name, draw) => { const [x, y, w, h] = TILES[name]; g.save(); g.translate(x, y); g.beginPath(); g.rect(0, 0, w, h); g.clip(); draw(g, w, h); g.restore(); };
  tile('glass', drawGlass);
  tile('hazard', drawHazard);
  tile('grille', drawGrille);
  tile('chevron', (g, w, h) => {
    g.fillStyle = '#f4f1ea'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#d23b2a';
    for (let x = -h; x < w + h; x += 32) { g.beginPath(); g.moveTo(x, h); g.lineTo(x + 16, h); g.lineTo(x + 16 + h, 0); g.lineTo(x + h, 0); g.closePath(); g.fill(); }
  });
  tile('warn', (g, w, h) => {
    g.fillStyle = '#26221d'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#ffc21a'; g.beginPath(); g.moveTo(w / 2, 6); g.lineTo(w - 5, h - 7); g.lineTo(5, h - 7); g.closePath(); g.fill();
    g.fillStyle = '#26221d'; g.fillRect(w / 2 - 3.5, 22, 7, 20); g.fillRect(w / 2 - 3.5, 46, 7, 6);
  });
  tile('gauge', (g, w, h) => {
    g.fillStyle = '#2b2f35'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#f4f1ea'; g.beginPath(); g.arc(w / 2, h / 2, 12, 0, TAU); g.fill();
    g.strokeStyle = '#d23b2a'; g.lineWidth = 2.5; g.beginPath(); g.moveTo(w / 2, h / 2); g.lineTo(w / 2 + 8, h / 2 - 6); g.stroke();
  });
  tile('screen', (g, w, h) => {
    g.fillStyle = '#2b2f35'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#7fd18f'; g.fillRect(4, 6, w - 8, h - 12);
    g.fillStyle = '#3f8a50'; g.fillRect(7, 10, 10, 3); g.fillRect(7, 16, 16, 3);
  });
  paintLivery(g);
  tile('vent', (g, w, h) => {
    g.fillStyle = '#2f3237'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#121416';
    for (let x = 6; x < w - 4; x += 10) g.fillRect(x, 5, 5, h - 10);
  });
  tile('tread', (g, w, h) => {
    g.fillStyle = '#2b2d30'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#17181a';
    for (let x = -h; x < w + h; x += 22) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 9, 0); g.lineTo(x + 9 + h * 0.5, h); g.lineTo(x + h * 0.5, h); g.closePath(); g.fill(); }
  });
  for (let k = 1; k <= 12; k++) tile('n' + k, (g, w, h) => {
    g.fillStyle = '#26221d'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#f4f1ea'; g.beginPath(); g.roundRect ? g.roundRect(3, 3, w - 6, h - 6, 7) : g.rect(3, 3, w - 6, h - 6); g.fill();
    g.fillStyle = '#26221d'; g.font = 'bold 30px Arial Black, Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(String(k).padStart(2, '0'), w / 2, h / 2 + 2);
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  const rect = {};
  for (const [k, [x, y, w, h]] of Object.entries(TILES)) {
    const i = k === 'white' ? 16 : 1.5;   // a little inset so neighbouring tiles never bleed in
    rect[k] = [(x + i) / AW, 1 - (y + h - i) / AW, (w - 2 * i) / AW, (h - 2 * i) / AW];
  }
  ATLAS = { tex: t, rect };
  return ATLAS;
}
export const tileRect = (name) => atlas().rect[name] || atlas().rect.white;

let MAT = null;
export function partMaterial() {
  if (MAT) return MAT;
  MAT = toon(0xffffff, { vertexColors: true, map: atlas().tex });
  // merge.js puts pieces that take shadows and pieces that do not (receiveShadow false) into one mesh: a vertex with
  // aNoShadow = 1 ignores the sun's shadow map. Meshes without the attribute read 0 and take shadows as before.
  MAT.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aNoShadow;\nvarying float vNoShadow;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvNoShadow = aNoShadow;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vNoShadow;')
      .replace('#include <map_fragment>', '#include <map_fragment>\nif (diffuseColor.a < .36) discard;')
      .replace('#include <lights_fragment_begin>', ShaderChunkLights())
      .replace('#include <opaque_fragment>', `
        vec3 eye = isOrthographic ? vec3(0.,0.,1.) : normalize(vViewPosition);
        float edge = pow(1.0-clamp(dot(normal,eye),0.,1.),3.);
        float sky = smoothstep(-0.18,0.85,inverseTransformDirection(normal, viewMatrix).y);
        outgoingLight *= mix(vec3(.83,.81,.80),vec3(1.04,1.04,1.06),sky);
        outgoingLight += (0.045+0.16*sky) * edge * sqrt(max(outgoingLight,vec3(0.)));
        #include <opaque_fragment>`);
  };
  MAT.customProgramCacheKey = () => 'enamel3';
  return MAT;
}
let LIGHTS = null;
function ShaderChunkLights() {
  if (LIGHTS) return LIGHTS;
  const src = THREE.ShaderChunk.lights_fragment_begin;
  LIGHTS = src.split('( directLight.visible && receiveShadow )').join('( directLight.visible && receiveShadow && vNoShadow < 0.5 )');
  return LIGHTS;
}

// glass you can see the driver through: a pale blue wash with two shine streaks
let CLEAR = null;
export function clearGlass() {
  if (CLEAR) return CLEAR;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 0, 128, 128);
  gr.addColorStop(0, 'rgba(205,236,248,0.2)'); gr.addColorStop(1, 'rgba(120,180,210,0.28)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  g.fillStyle = 'rgba(255,255,255,0.6)';
  g.beginPath(); g.moveTo(14, 128); g.lineTo(30, 128); g.lineTo(96, 0); g.lineTo(80, 0); g.fill();
  g.fillStyle = 'rgba(255,255,255,0.4)';
  g.beginPath(); g.moveTo(58, 128); g.lineTo(66, 128); g.lineTo(128, 20); g.lineTo(128, 4); g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  CLEAR = new THREE.MeshPhongMaterial({ map:t, specular:0xbde1ff, shininess:56, transparent:true, depthWrite:false });
  CLEAR.onBeforeCompile = sh => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', `
      vec3 viewRay = isOrthographic ? vec3(0.,0.,1.) : normalize(vViewPosition);
      float fresnel = pow(1.-abs(dot(normal,viewRay)),3.);
      float sky = smoothstep(-.15,.48,inverseTransformDirection(reflect(-viewRay,normal),viewMatrix).y);
      outgoingLight *= mix(vec3(.22,.39,.5),vec3(.81,1.,1.1),sky);
      diffuseColor.a = min(.83,diffuseColor.a + .11 + .37*fresnel);
      #include <opaque_fragment>`);
  };
  return CLEAR;
}

// Roof accessory module with a fleet mark, rain channels and a shaded front lip.
// The rear quarter stays clear for vehicle-specific beacon and aerial mounts.
export function roofKit(b, x, y, z, w, d, paint, livery = true) {
  const box = (a,h,l) => new THREE.BoxGeometry(a,h,l);
  if (livery) {
    // Compact canopies get the high-contrast silhouette. Broad clear
    // roofs can carry the original stacked signature at working zoom.
    const side=Math.min(w*.65,d*.70);
    if (side>=.77) decal(b,'company',side,side,x,y+.007,z+d*.10,'y');
    else emblem(b,x,y+.007,z+d*.12,side);
  }
  b.add(box(w+.09,.044,.19),C.BK,x,y-.045,z+d*.5+.089,.15,0,0,false);
  b.add(box(w+.1,.025,.18),paint,x,y-.014,z+d*.5+.085,.15,0,0,false);
  for (const side of [-1,1]) {
    b.add(box(.033,.037,d*.61),paint,x+side*w*.39,y+.015,z+d*.1,0,0,0,false);
    workLight(b,x+side*w*.4,y-.105,z+d*.5+.068,1,.77);
    b.add(box(.055,.065,d+.03),C.BK,x+side*w*.486,y-.11,z,0,0,0,false);
  }
}

// ------------------------------------------------------------------ merging
const _n3 = new THREE.Matrix3(), _v3 = new THREE.Vector3(), _col = new THREE.Color();
const NORMALS = new WeakSet();
function ready(geo) {
  if (!NORMALS.has(geo)) { if (!geo.attributes.normal) geo.computeVertexNormals(); NORMALS.add(geo); }
  return geo;
}
// list: [{ geo, matrix, color, rect }]; atlas: write uv into the atlas (tile rect, or the white corner) and colours
function merge(list, atlased) {
  let count = 0;
  for (const it of list) { ready(it.geo); count += it.geo.index ? it.geo.index.count : it.geo.attributes.position.count; }
  const pos = new Float32Array(count * 3), nrm = new Float32Array(count * 3);
  const uv = atlased ? new Float32Array(count * 2) : null, col = atlased ? new Float32Array(count * 3) : null;
  const white = atlased ? tileRect('white') : null;
  let o = 0;
  for (const it of list) {
    const g = it.geo, P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, I = g.index, K = g.attributes.color;
    const n = I ? I.count : P.count, m = it.matrix;
    if (m) _n3.getNormalMatrix(m);
    let cr = 1, cg = 1, cb = 1;
    const vert = it.color === 'vertex' && K;
    if (atlased && !vert) { const c0 = it.color; if (c0 && c0.isColor) _col.copy(c0); else _col.set(c0 == null || c0 === 'vertex' ? 0xffffff : c0); cr = _col.r; cg = _col.g; cb = _col.b; }
    const r = it.rect;
    for (let k = 0; k < n; k++) {
      const i = I ? I.getX(k) : k, j = o + k;
      _v3.fromBufferAttribute(P, i); if (m) _v3.applyMatrix4(m);
      pos[j * 3] = _v3.x; pos[j * 3 + 1] = _v3.y; pos[j * 3 + 2] = _v3.z;
      _v3.fromBufferAttribute(N, i); if (m) _v3.applyMatrix3(_n3).normalize();
      nrm[j * 3] = _v3.x; nrm[j * 3 + 1] = _v3.y; nrm[j * 3 + 2] = _v3.z;
      if (atlased) {
        if (r && U) {
          const u = Math.min(1, Math.max(0, U.getX(i))), v = Math.min(1, Math.max(0, U.getY(i)));
          uv[j * 2] = r[0] + u * r[2]; uv[j * 2 + 1] = r[1] + v * r[3];
        } else { uv[j * 2] = white[0] + white[2] * 0.5; uv[j * 2 + 1] = white[1] + white[3] * 0.5; }
        if (vert) { col[j * 3] = K.getX(i); col[j * 3 + 1] = K.getY(i); col[j * 3 + 2] = K.getZ(i); }
        else { col[j * 3] = cr; col[j * 3 + 1] = cg; col[j * 3 + 2] = cb; }
      }
    }
    o += n;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  if (atlased) { out.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); out.setAttribute('color', new THREE.BufferAttribute(col, 3)); }
  else out.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  out.computeBoundingSphere();
  return out;
}

// ------------------------------------------------------------------ the part builder
const _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), ONE = new THREE.Vector3(1, 1, 1), UP = new THREE.Vector3(0, 1, 0);
export function mat(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  _e.set(rx, ry, rz, 'YXZ'); _q.setFromEuler(_e); _p.set(x, y, z);
  return new THREE.Matrix4().compose(_p, _q, ONE);
}
const WHITE = new THREE.Color(1, 1, 1);
const folds = (m) => m.isMeshToonMaterial && !m.transparent && !m.vertexColors && (!m.map || (m.map.userData && m.map.userData.atlas));

export class DB {
  constructor(thickness = 0.02) { this.col = []; this.fn = []; this.ol = []; this.sep = new Map(); this.fineMode = false; this.stack = []; this.frame = null; this.thick = thickness; }
  fine(on = true) { this.fineMode = on; return this; }
  push(m) { this.stack.push(this.frame); this.frame = this.frame ? this.frame.clone().multiply(m) : m.clone(); return this; }
  pop() { this.frame = this.stack.pop() || null; return this; }
  add(geo, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, outline = true) { return this.addM(geo, color, mat(x, y, z, rx, ry, rz), outline); }
  addM(geo, color, m, outline = true) {
    if (this.frame) m = this.frame.clone().multiply(m);
    let it;
    if (color && color.isMaterial) {
      if (!folds(color)) {
        if (!this.sep.has(color)) this.sep.set(color, []);
        this.sep.get(color).push({ geo, matrix: m });
        if (outline && !this.fineMode) this.ol.push({ geo, matrix: m });
        return this;
      }
      it = color.map ? { geo, matrix: m, color: WHITE, rect: tileRect(color.map.userData.atlas) } : { geo, matrix: m, color: color.color };
    } else if (typeof color === 'string' && color !== 'vertex') it = { geo, matrix: m, color: WHITE, rect: tileRect(color) };
    else it = { geo, matrix: m, color };
    (this.fineMode ? this.fn : this.col).push(it);
    if (outline && !this.fineMode) this.ol.push({ geo, matrix: m });
    return this;
  }
  addT(geo, material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, outline = false) { return this.addM(geo, material, mat(x, y, z, rx, ry, rz), outline); }
  // fine-detail shorthands (never outlined)
  f(geo, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) { const w = this.fineMode; this.fineMode = true; this.add(geo, color, x, y, z, rx, ry, rz, false); this.fineMode = w; return this; }
  // a straight bar or rod from a to c (lattice members, links, rails, arms)
  bar(a, c, t, color, outline = true) { return this.addM(new THREE.BoxGeometry(t, 1, t), color, span(a, c), outline); }
  rod(a, c, r, color, outline = true, seg = 6) { return this.addM(new THREE.CylinderGeometry(r, r, 1, seg, 1), color, span(a, c), outline); }
  build(group, { thickness = this.thick, shadows = true } = {}) {
    if (this.col.length) {
      const mesh = new PartMesh(merge(this.col, true), partMaterial());
      mesh.castShadow = shadows; mesh.receiveShadow = shadows;
      group.add(mesh);
    }
    for (const [m, list] of this.sep) {
      const mesh = new THREE.Mesh(merge(list, false), m);
      mesh.castShadow = false; mesh.receiveShadow = shadows;
      if (m.transparent) mesh.renderOrder = 2;
      group.add(mesh);
    }
    if (this.ol.length && thickness > 0) {
      const o = new THREE.Mesh(addOutlineNormals(merge(this.ol, false)), outlineMaterial(thickness));
      o.renderOrder = -1;
      group.add(o);
    }
    if (this.fn.length) {
      const mesh = new FineMesh(merge(this.fn, true), partMaterial());
      mesh.castShadow = false; mesh.receiveShadow = shadows;
      group.add(mesh);
    }
    return group;
  }
}
// default outline weights of the old builders
export class ExcavatorPB extends DB { constructor() { super(0.022); } }
export class CranePB extends DB { constructor() { super(0.018); } }

const _a = new THREE.Vector3(), _c = new THREE.Vector3();
// a unit-length piece along y stretched from a to c
export function span(a, c) {
  _a.set(a[0], a[1], a[2]); _c.set(c[0], c[1], c[2]);
  const d = _c.clone().sub(_a), len = d.length() || 1e-3;
  const q = new THREE.Quaternion().setFromUnitVectors(UP, d.multiplyScalar(1 / len));
  return new THREE.Matrix4().compose(_a.clone().add(_c).multiplyScalar(0.5), q, new THREE.Vector3(1, len, 1));
}

// ------------------------------------------------------------------ shared geometry (made once)
const G = {};
const geo = (k, make) => G[k] || (G[k] = make());
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (r, h, seg = 12, r2) => new THREE.CylinderGeometry(r2 ?? r, r, h, seg);
export function rbox(w, h, d, r = 0.04) {
  r = Math.min(r, w / 2 - 0.002, h / 2 - 0.002, d / 2 - 0.002);
  const s = new THREE.Shape();
  const x = -w / 2 + r, y = -h / 2 + r, W = w - 2 * r, H = h - 2 * r;
  s.moveTo(x, y); s.lineTo(x + W, y); s.lineTo(x + W, y + H); s.lineTo(x, y + H); s.lineTo(x, y);
  const g = new THREE.ExtrudeGeometry(s, { depth: Math.max(0.001, d - 2 * r), bevelEnabled: true, bevelThickness: r, bevelSize: r, bevelSegments: 2, curveSegments: 4 });
  g.translate(0, 0, -(d - 2 * r) / 2);
  return g;
}
export function tube(points, r, seg = 16, radial = 6) {
  const c = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  return new THREE.TubeGeometry(c, seg, r, radial, false);
}
const BOLT = () => geo('bolt', () => cyl(1, 1, 6));             // a hex head, scaled per use
const DOT = () => geo('dot', () => new THREE.SphereGeometry(1, 6, 4));
const PLANE = () => geo('plane', () => new THREE.PlaneGeometry(1, 1));
const UNIT = () => geo('unit', () => box(1, 1, 1));

// orientation that turns +y (a cylinder's axis) to the given axis: 'x', '-x', 'y', '-y', 'z', '-z'
const AX = { x: [0, 0, -Math.PI / 2], '-x': [0, 0, Math.PI / 2], y: [0, 0, 0], '-y': [Math.PI, 0, 0], z: [Math.PI / 2, 0, 0], '-z': [-Math.PI / 2, 0, 0] };
const scaled = (x, y, z, rx, ry, rz, sx, sy, sz) => {
  _e.set(rx, ry, rz, 'XYZ'); _q.setFromEuler(_e); _p.set(x, y, z);
  return new THREE.Matrix4().compose(_p, _q, new THREE.Vector3(sx, sy, sz));
};

// ---------- fasteners ----------
// one bolt head standing out of a face whose outward normal is `axis`
export function bolt(b, x, y, z, axis = 'z', s = 1, color = C.DK) {
  const [rx, ry, rz] = AX[axis];
  const w = b.fineMode; b.fineMode = true;
  b.addM(BOLT(), color, scaled(x, y, z, rx, ry, rz, 0.018 * s, 0.022 * s, 0.018 * s), false);
  b.fineMode = w;
}
// bolt heads round a pin or hub: centre on the face, the face's outward normal `axis`, ring radius r
export function boltRing(b, x, y, z, axis, r, n = 6, s = 1, color = C.DK, a0 = 0) {
  const a = axis.replace('-', '');
  for (let k = 0; k < n; k++) {
    const t = a0 + k / n * TAU, c = Math.cos(t) * r, d = Math.sin(t) * r;
    if (a === 'x') bolt(b, x, y + c, z + d, axis, s, color);
    else if (a === 'y') bolt(b, x + c, y, z + d, axis, s, color);
    else bolt(b, x + c, y + d, z, axis, s, color);
  }
}
export function boltLine(b, p0, p1, n, axis = 'z', s = 1, color = C.DK) {
  for (let k = 0; k < n; k++) {
    const t = n === 1 ? 0.5 : k / (n - 1);
    bolt(b, p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t, p0[2] + (p1[2] - p0[2]) * t, axis, s, color);
  }
}
// a raised panel seam: a thin rectangle of strips on a face (axis: the face's outward normal)
export function seam(b, x, y, z, w, h, axis = 'z', color = C.SEAM, t = 0.014) {
  const a = axis.replace('-', ''), sg = axis[0] === '-' ? -1 : 1, o = 0.004 * sg;
  const wf = b.fineMode; b.fineMode = true;
  const put = (cx, cy, sx, sy) => {
    if (a === 'z') b.addM(UNIT(), color, scaled(x + cx, y + cy, z + o, 0, 0, 0, sx, sy, 0.012), false);
    else if (a === 'x') b.addM(UNIT(), color, scaled(x + o, y + cy, z + cx, 0, 0, 0, 0.012, sy, sx), false);
    else b.addM(UNIT(), color, scaled(x + cx, y + o, z + cy, 0, 0, 0, sx, 0.012, sy), false);
  };
  put(0, h / 2, w, t); put(0, -h / 2, w, t); put(w / 2, 0, t, h); put(-w / 2, 0, t, h);
  b.fineMode = wf;
}
// a flat picture from the atlas on a face: plane facing `axis`; ry spins it about its own normal
export function decal(b, tile, w, h, x, y, z, axis = 'z', spin = 0) {
  const R = { z: [0, 0, 0], '-z': [0, Math.PI, 0], x: [0, Math.PI / 2, 0], '-x': [0, -Math.PI / 2, 0], y: [-Math.PI / 2, 0, 0], '-y': [Math.PI / 2, 0, 0] }[axis];
  _e.set(R[0], R[1], R[2] + spin, 'YXZ'); _q.setFromEuler(_e); _p.set(x, y, z);
  b.addM(PLANE(), tile, new THREE.Matrix4().compose(_p, _q, new THREE.Vector3(w, h, 1)), false);
}
// louvres: a dark frame with slanted slats across a face
export function louvres(b, x, y, z, w, h, axis = 'x', n = 5) {
  const a = axis.replace('-', ''), sg = axis[0] === '-' ? -1 : 1;
  decal(b, 'vent', w, h, x + (a === 'x' ? 0.003 * sg : 0), y, z + (a === 'z' ? 0.003 * sg : 0), axis);
  const wf = b.fineMode; b.fineMode = true;
  for (let k = 0; k < n; k++) {
    const yy = y - h / 2 + (k + 0.5) * h / n;
    if (a === 'x') b.addM(UNIT(), C.DK, scaled(x + 0.012 * sg, yy, z, 0, 0, 0.5 * sg, 0.012, h / n * 0.55, w * 0.96), false);
    else b.addM(UNIT(), C.DK, scaled(x, yy, z + 0.012 * sg, -0.5 * sg, 0, 0, w * 0.96, h / n * 0.55, 0.012), false);
  }
  b.fineMode = wf;
}

// ---------- lights ----------
// a tail-light cluster facing `dir` along z (+1 front, -1 back): housing, red lens, amber indicator
export function tailLight(b, x, y, z, dir = -1, s = 1) {
  b.add(rbox(0.2 * s, 0.1 * s, 0.05, 0.015), C.BK, x, y, z, 0, 0, 0, false);
  b.add(box(0.1 * s, 0.07 * s, 0.02), C.LR, x - 0.04 * s, y, z + dir * 0.03, 0, 0, 0, false);
  b.add(box(0.05 * s, 0.07 * s, 0.02), C.AMB, x + 0.06 * s, y, z + dir * 0.03, 0, 0, 0, false);
}
// a square work light on a little bracket, looking along `dir` z
export function workLight(b, x, y, z, dir = 1, s = 1) {
  b.add(rbox(0.13 * s, 0.11 * s, 0.08 * s, 0.02), C.DK, x, y, z);
  b.add(box(0.1 * s, 0.075 * s, 0.01), C.LENS, x, y, z + dir * 0.042 * s, 0, 0, 0, false);
  b.f(box(0.03, 0.06 * s, 0.03), C.DK, x, y - 0.075 * s, z - dir * 0.01);
}

// ---------- cab furniture ----------
// the driver: seated with hips at (x, y, z), facing +z turned by ry; hands reach `reach` forward to the controls
export function operator(b, x, y, z, { ry = 0, s = 1, vest = C.VEST, hat = C.HAT, reach = 0.24, wheel = true } = {}) {
  b.push(scaled(x, y, z, 0, ry, 0, s, s, s));
  const sph = (r) => new THREE.SphereGeometry(r, 12, 9);
  // legs: thighs forward along the seat, shins down, boots
  for (const sx of [-1, 1]) {
    b.add(rbox(0.1, 0.09, 0.26, 0.035), C.JEAN, sx * 0.065, 0.04, 0.1, 0, 0, 0, false);
    b.add(rbox(0.09, 0.24, 0.09, 0.03), C.JEAN, sx * 0.065, -0.07, 0.22, -0.1, 0, 0, false);
    b.add(rbox(0.1, 0.07, 0.15, 0.03), C.BOOT, sx * 0.065, -0.19, 0.27, 0, 0, 0, false);
  }
  // body in a hi-vis vest with reflective bands
  b.add(rbox(0.26, 0.3, 0.17, 0.06), vest, 0, 0.22, -0.03, -0.1, 0, 0);
  b.add(box(0.265, 0.035, 0.175), C.REFL, 0, 0.16, -0.025, -0.1, 0, 0, false);
  b.add(box(0.265, 0.035, 0.175), C.REFL, 0, 0.27, -0.035, -0.1, 0, 0, false);
  b.add(cyl(0.045, 0.06, 8), C.SKIN, 0, 0.39, -0.04, 0, 0, 0, false);
  // arms out to the wheel or the levers
  for (const sx of [-1, 1]) {
    const sh = [sx * 0.15, 0.32, -0.03], el = [sx * 0.17, 0.18, 0.08], hd = [sx * (wheel ? 0.1 : 0.15), 0.24, reach];
    b.rod(sh, el, 0.038, vest, false, 8);
    b.rod(el, hd, 0.032, C.SKIN, false, 8);
    b.addM(DOT(), C.SKIN, scaled(hd[0], hd[1], hd[2], 0, 0, 0, 0.042, 0.042, 0.042), false);
  }
  // a big round toy head, cheeks, eyes and a hard hat with a brim (top of the hat 0.65 above the hips)
  b.add(sph(0.118), C.SKIN, 0, 0.5, -0.02);
  b.add(new THREE.SphereGeometry(0.13, 12, 6, 0, TAU, 0, Math.PI / 2), hat, 0, 0.52, -0.025);
  b.add(cyl(0.17, 0.02, 14), hat, 0, 0.525, 0.0, 0.08, 0, 0, false);
  const wf = b.fineMode; b.fineMode = true;
  b.addM(UNIT(), hat, scaled(0, 0.648, -0.025, 0, 0, 0, 0.035, 0.022, 0.22), false);    // ridge on the hat
  for (const sx of [-1, 1]) {
    b.addM(DOT(), C.BK, scaled(sx * 0.04, 0.51, 0.09, 0, 0, 0, 0.016, 0.021, 0.012), false);
    b.addM(DOT(), C.CHEEK, scaled(sx * 0.07, 0.465, 0.075, 0, 0, 0, 0.025, 0.016, 0.012), false);
  }
  b.addM(new THREE.TorusGeometry(0.034, 0.008, 4, 8, Math.PI), C.BK, scaled(0, 0.462, 0.1, 0, 0, Math.PI, 1, 1, 1), false); // a smile
  b.fineMode = wf;
  b.pop();
}
// the whole driver's corner of a cab whose floor is at y (w x h x d, centred on x, z): seat on a post, dashboard with a
// wheel (or two joysticks with lever: true) and the driver. The camera looks down at about 40 degrees, so the driver sits
// well forward with the head in the middle of the windscreen, where it shows under the roof edge
export function driver(b, { x = 0, y, z, w, h, d, lever = false, hat = C.HAT, vest = C.VEST } = {}) {
  const wide = w > 1.4, dx = wide ? x + w * 0.22 : x;
  const s = 0.74 * Math.min(1, h / 1.0), sy = y + h * 0.6 - 0.65 * s;
  const hz = z + d / 2 - 0.32, wz = z + d / 2 - 0.23, dy = sy + 0.24 * s - 0.24;
  const post = (px) => b.add(box(0.12, Math.max(0.02, sy - 0.12 - y), 0.12), C.DK, px, (y + sy - 0.12) / 2, hz - 0.02, 0, 0, 0, false);
  seat(b, dx, sy, hz - 0.02, s); post(dx);
  dash(b, dx, dy, wz + 0.13, Math.min(0.62, w * 0.55), { wheel: !lever });
  b.add(box(Math.min(0.62, w * 0.55) * 0.5, Math.max(0.02, dy - 0.11 - y), 0.1), C.DK, dx, (y + dy - 0.11) / 2, wz + 0.15, 0, 0, 0, false);
  operator(b, dx, sy, hz, { s, wheel: !lever, reach: (wz + (lever ? 0.06 : 0) - hz) / s, hat, vest });
  if (wide) {
    seat(b, x - w * 0.22, sy, hz - 0.02, s); post(x - w * 0.22);
    b.add(rbox(w * 0.36, 0.22, 0.14, 0.03), C.DK, x - w * 0.22, dy, wz + 0.13, 0, 0, 0, false);
  }
}
// a cushioned seat with armrests: cushion top at (x, y, z)
export function seat(b, x, y, z, s = 1, color = C.BK) {
  b.add(rbox(0.36 * s, 0.08, 0.32 * s, 0.03), color, x, y - 0.04, z, 0, 0, 0, false);
  b.add(rbox(0.36 * s, 0.42 * s, 0.1, 0.04), color, x, y + 0.2 * s, z - 0.17 * s, -0.12, 0, 0, false);
  b.add(box(0.12, 0.14, 0.12), C.DK, x, y - 0.15, z, 0, 0, 0, false);
  const wf = b.fineMode; b.fineMode = true;
  for (const sx of [-1, 1]) b.add(box(0.05, 0.04, 0.24 * s), C.DK, x + sx * 0.2 * s, y + 0.1, z + 0.02);
  b.fineMode = wf;
}
// a dashboard console in front of the driver with gauges, a steering wheel or levers
export function dash(b, x, y, z, w = 0.6, { wheel = true, dir = 1 } = {}) {
  b.add(rbox(w, 0.22, 0.14, 0.03), C.DK, x, y, z, 0, 0, 0, false);
  const wf = b.fineMode; b.fineMode = true;
  decal(b, 'gauge', 0.07, 0.07, x - 0.1, y + 0.06, z - dir * 0.072, dir > 0 ? '-z' : 'z');
  decal(b, 'gauge', 0.07, 0.07, x + 0.1, y + 0.06, z - dir * 0.072, dir > 0 ? '-z' : 'z');
  decal(b, 'screen', 0.09, 0.07, x, y + 0.05, z - dir * 0.072, dir > 0 ? '-z' : 'z');
  b.fineMode = wf;
  if (wheel) {
    b.add(cyl(0.018, 0.2, 6), C.BK, x, y + 0.15, z - dir * 0.08, -0.55 * dir, 0, 0, false);
    b.add(new THREE.TorusGeometry(0.1, 0.016, 5, 16), C.BK, x, y + 0.24, z - dir * 0.13, Math.PI / 2 - 0.55 * dir, 0, 0, false);
  } else {
    for (const sx of [-1, 1]) {
      b.add(cyl(0.012, 0.16, 6), C.BK, x + sx * 0.18, y + 0.16, z - dir * 0.05, -0.3 * dir, 0, 0, false);
      b.addM(DOT(), C.RD, scaled(x + sx * 0.18, y + 0.24, z - dir * 0.08, 0, 0, 0, 0.026, 0.026, 0.026), false);
    }
  }
}
// a rear-view mirror on an arm from (x, y, z) out to side sx (+1 left / -1 right of the machine)
export function mirror(b, x, y, z, sx = 1, len = 0.3) {
  b.rod([x, y, z], [x + sx * len, y + 0.12, z + 0.02], 0.012, C.DK, true, 6);
  b.add(rbox(0.05, 0.18, 0.13, 0.02), C.DK, x + sx * len, y + 0.2, z + 0.02);
  b.add(box(0.012, 0.14, 0.1), 'glass', x + sx * (len + 0.027), y + 0.2, z + 0.02, 0, 0, 0, false);
}
// a wiper resting on the glass (face normal +z), arm from the pivot up and across
export function wiper(b, x, y, z, len = 0.4, ang = 0.5, dir = 1) {
  const wf = b.fineMode; b.fineMode = true;
  b.add(box(0.014, len, 0.012), C.BK, x, y + Math.cos(ang) * len / 2, z + dir * 0.012, 0, 0, ang);
  b.add(box(0.03, 0.03, 0.02), C.BK, x - Math.sin(ang) * 0.0, y, z + dir * 0.012);
  b.fineMode = wf;
}
// a grab handle along a line (two stand-offs and a bar)
export function grab(b, p0, p1, color = C.YD, r = 0.016) {
  b.rod(p0, p1, r, color, true, 6);
}
// stepped treads hung under a door
export function steps(b, x, y0, z, n = 2, w = 0.28, gap = 0.2, color = C.DK) {
  for (let k = 0; k < n; k++) b.add(box(w, 0.025, 0.16), color, x, y0 + k * gap, z);
  const wf = b.fineMode; b.fineMode = true;
  for (const dx of [-w / 2, w / 2]) b.add(box(0.02, gap * (n - 1) + 0.06, 0.02), color, x + dx, y0 + gap * (n - 1) / 2, z);
  b.fineMode = wf;
}

// ---------- body furniture ----------
// a rugged toolbox with a lid seam and two latches, on a side face whose outward normal is +-x
export function toolbox(b, x, y, z, w, h, d, sx = 1, color = C.DK) {
  b.add(rbox(w, h, d, 0.02), color, x, y, z);
  seam(b, x + sx * w / 2, y + h * 0.28, z, d * 0.92, 0.001, sx > 0 ? 'x' : '-x', C.BK, 0.012);
  const wf = b.fineMode; b.fineMode = true;
  for (const dz of [-d * 0.28, d * 0.28]) b.add(box(0.016, 0.05, 0.04), C.ST, x + sx * (w / 2 + 0.008), y + h * 0.2, z + dz);
  b.fineMode = wf;
}
// a fuel tank cap with its little chain lug
export function fuelCap(b, x, y, z, axis = 'y') {
  const [rx, ry, rz] = AX[axis];
  b.addM(cyl(1, 1, 10), C.BK, scaled(x, y, z, rx, ry, rz, 0.05, 0.04, 0.05), false);
  const wf = b.fineMode; b.fineMode = true;
  b.addM(cyl(1, 1, 10), C.DK, scaled(x, y, z, rx, ry, rz, 0.032, 0.05, 0.032), false);
  b.fineMode = wf;
}
// a hydraulic hose from point to point, sagging a little in the middle
export function hose(b, pts, r = 0.018, color = C.BK) {
  b.add(tube(pts, r, Math.max(8, pts.length * 5), 5), color, 0, 0, 0, 0, 0, 0, false);
}
// a fixed hydraulic cylinder from a to c: barrel (2/3) and a chrome rod
export function ram(b, a, c, r = 0.05, color = C.Y) {
  const m = [a[0] + (c[0] - a[0]) * 0.62, a[1] + (c[1] - a[1]) * 0.62, a[2] + (c[2] - a[2]) * 0.62];
  b.rod(a, m, r, color, true, 10);
  b.rod(m, c, r * 0.5, C.CH, false, 8);
  b.rod([m[0] - (c[0] - a[0]) * 0.03, m[1] - (c[1] - a[1]) * 0.03, m[2] - (c[2] - a[2]) * 0.03], m, r * 1.15, C.DK, false, 10);
}
// a pin boss: steel pin end with a retaining plate and two bolts, on a face whose normal is `axis`
export function pinBoss(b, x, y, z, axis = 'x', r = 0.06) {
  const [rx, ry, rz] = AX[axis];
  const wf = b.fineMode; b.fineMode = true;
  b.addM(cyl(1, 1, 10), C.ST, scaled(x, y, z, rx, ry, rz, r, 0.03, r), false);
  b.fineMode = wf;
  boltRing(b, x, y, z, axis, r * 0.55, 2, 0.7, C.DK, 0.6);
}
// a little livery stripe band: dark line over an orange line, along x (w wide) on a face with normal `axis`
export function stripe(b, x, y, z, w, axis = 'z', len = 'x') {
  const sg = axis[0] === '-' ? -1 : 1, a = axis.replace('-', ''), o = 0.005 * sg;
  const put = (yy, hh, c) => {
    if (a === 'z') b.addM(UNIT(), c, scaled(x, y + yy, z + o, 0, 0, 0, w, hh, 0.012), false);
    else b.addM(UNIT(), c, scaled(x + o, y + yy, z, 0, 0, 0, 0.012, hh, w), false);
  };
  put(0.026, 0.03, C.BK); put(-0.012, 0.03, C.OR);
}
// the machine's fleet number on a white plate, and the panel graphics
export function number(b, n, x, y, z, axis = 'z', s = 1) { decal(b, 'n' + n, 0.24 * s, 0.165 * s, x, y, z, axis); }
export function emblem(b,x,y,z,size,axis='y',light=false) {
  decal(b,light?'ridgeLight':'ridge',size,size*704/844,x,y,z,axis);
}
export function wordmark(b,x,y,z,axis,w,light=false) {
  decal(b,light?'nameLight':'name',w,w*174/1216,x,y,z,axis);
}
export function brand(b, x, y, z, axis = 'z', w = 0.5, light = false) { decal(b, light?'brandLight':'brand', w, w * 81 / 336, x, y, z, axis); }
export function warn(b, x, y, z, axis = 'z', s = 0.12) { decal(b, 'warn', s, s, x, y, z, axis); }
export function chevrons(b, w, h, x, y, z, axis = '-z') { decal(b, 'chevron', w, h, x, y, z, axis); }

// ---------- running gear ----------
// a road wheel's extra bits for wheel(): bead ring, valve, rim holes. Axis along x, outer face toward sx.
export function wheelExtras(b, r, w, sx, x, y, z) {
  const face = x + sx * w * 0.42;
  const wf = b.fineMode; b.fineMode = true;
  b.addM(new THREE.TorusGeometry(1, 0.06, 4, 20), C.DK, scaled(face + sx * 0.012, y, z, 0, Math.PI / 2, 0, r * 0.62, r * 0.62, r * 0.62), false);
  for (let k = 0; k < 6; k++) {
    const a = (k + 0.5) / 6 * TAU;
    b.addM(cyl(1, 1, 8), C.DK, scaled(face + sx * 0.008, y + Math.cos(a) * r * 0.43, z + Math.sin(a) * r * 0.43, 0, 0, Math.PI / 2, r * 0.07, 0.02, r * 0.07), false);
  }
  b.addM(cyl(1, 1, 6), C.CH, scaled(face + sx * 0.02, y + r * 0.52, z + r * 0.1, 0, 0, Math.PI / 2 - sx * 0.6, 0.012, 0.07, 0.012), false);
  b.fineMode = wf;
}
