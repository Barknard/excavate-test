// Cartoon look shared by everything: banded toon shading, bold dark outlines, a few painted textures.
import * as THREE from 'three';

export const OUTLINE_COLOR = 0x2a2118;

let gradient;
export function toonGradient() {
  if (gradient) return gradient;
  // three soft bands: shade, mid, lit
  const data = new Uint8Array([105, 105, 105, 255, 175, 175, 175, 255, 235, 235, 235, 255, 255, 255, 255, 255]);
  gradient = new THREE.DataTexture(data, 4, 1, THREE.RGBAFormat);
  gradient.minFilter = gradient.magFilter = THREE.NearestFilter;
  gradient.generateMipmaps = false;
  gradient.needsUpdate = true;
  return gradient;
}

export function toon(color, extra = {}) {
  return new THREE.MeshToonMaterial({ color, gradientMap: toonGradient(), ...extra });
}

const outlineMats = new Map();
export function outlineMaterial(thickness = 0.03, color = OUTLINE_COLOR) {
  const key = thickness + ':' + color;
  if (outlineMats.has(key)) return outlineMats.get(key);
  const mat = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uThick = { value: thickness };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uThick;\nattribute vec3 oNormal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed += oNormal * uThick;');
  };
  mat.customProgramCacheKey = () => 'outline' + key;
  outlineMats.set(key, mat);
  return mat;
}

// Normals averaged across vertices that share a position, so the pushed-out hull has no gaps at hard edges.
export function addOutlineNormals(geo) {
  const pos = geo.attributes.position;
  const nrm = geo.attributes.normal;
  const map = new Map();
  const key = (i) => `${Math.round(pos.getX(i) * 1000)},${Math.round(pos.getY(i) * 1000)},${Math.round(pos.getZ(i) * 1000)}`;
  for (let i = 0; i < pos.count; i++) {
    const k = key(i);
    let v = map.get(k);
    if (!v) map.set(k, (v = [0, 0, 0]));
    v[0] += nrm.getX(i); v[1] += nrm.getY(i); v[2] += nrm.getZ(i);
  }
  const out = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const v = map.get(key(i));
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    out[i * 3] = v[0] / l; out[i * 3 + 1] = v[1] / l; out[i * 3 + 2] = v[2] / l;
  }
  geo.setAttribute('oNormal', new THREE.BufferAttribute(out, 3));
  return geo;
}

// Merge many small pieces into one geometry per material to keep draw calls low.
export function mergeGeometries(list) {
  let count = 0;
  const prepared = list.map(({ geo, matrix }) => {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    if (matrix) g.applyMatrix4(matrix);
    count += g.attributes.position.count;
    return g;
  });
  const pos = new Float32Array(count * 3), nrm = new Float32Array(count * 3), uv = new Float32Array(count * 2);
  let o = 0;
  for (const g of prepared) {
    pos.set(g.attributes.position.array, o * 3);
    nrm.set(g.attributes.normal.array, o * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array, o * 2);
    o += g.attributes.position.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.computeBoundingSphere();
  return out;
}

// Collects pieces for one rigid part, then builds one mesh per material plus one outline mesh.
export class PartBuilder {
  constructor() { this.byMat = new Map(); this.all = []; }
  add(geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, outline = true) {
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')),
      new THREE.Vector3(1, 1, 1));
    return this.addM(geo, mat, m, outline);
  }
  addM(geo, mat, matrix, outline = true) {
    if (!this.byMat.has(mat)) this.byMat.set(mat, []);
    this.byMat.get(mat).push({ geo, matrix });
    if (outline) this.all.push({ geo, matrix });
    return this;
  }
  build(group, { thickness = 0.022, shadows = true } = {}) {
    for (const [mat, list] of this.byMat) {
      const mesh = new THREE.Mesh(mergeGeometries(list), mat);
      mesh.castShadow = shadows;
      mesh.receiveShadow = shadows;
      group.add(mesh);
    }
    if (this.all.length && thickness > 0) {
      const g = addOutlineNormals(mergeGeometries(this.all));
      const o = new THREE.Mesh(g, outlineMaterial(thickness));
      o.renderOrder = -1;
      group.add(o);
    }
    return group;
  }
}

// ---------- painted textures ----------

function canvasTex(w, h, draw, repeat) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); }
  return t;
}

// The painters are shared with the machines' texture atlas (detail.js), which copies them into one picture; a texture
// made here carries userData.atlas so the machine part builders can fold it into that atlas instead of a mesh of its own.
const tagged = (t, key) => { t.userData.atlas = key; return t; };

export function drawHazard(g, w, h) {
  g.fillStyle = '#f2b705'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#26221d';
  for (let x = -h; x < w + h; x += 48) {
    g.beginPath(); g.moveTo(x, h); g.lineTo(x + 24, h); g.lineTo(x + 24 + h, 0); g.lineTo(x + h, 0); g.closePath(); g.fill();
  }
}
export function hazardTexture() { return tagged(canvasTex(256, 64, drawHazard), 'hazard'); }

export function drawGrille(g, w, h) {
  g.fillStyle = '#3a3d42'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#17191c';
  for (let y = 6; y < h - 4; y += 8) g.fillRect(6, y, w - 12, 4);
}
export function grilleTexture() { return tagged(canvasTex(128, 64, drawGrille), 'grille'); }

export function glassTexture() { return tagged(canvasTex(128, 128, drawGlass), 'glass'); }
export function drawGlass(g, w, h) {
  {
    const gr = g.createLinearGradient(0, 0, w, h);
    gr.addColorStop(0, '#bfe4f2'); gr.addColorStop(1, '#5f9fbf');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(255,255,255,0.55)';
    g.beginPath(); g.moveTo(w * 0.15, h); g.lineTo(w * 0.35, h); g.lineTo(w * 0.85, 0); g.lineTo(w * 0.65, 0); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.3)';
    g.beginPath(); g.moveTo(w * 0.45, h); g.lineTo(w * 0.52, h); g.lineTo(w, h * 0.15); g.lineTo(w, 0.02 * h); g.fill();
  }
}

export function woodTexture() {
  return canvasTex(256, 64, (g, w, h) => {
    g.fillStyle = '#c98f52'; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(110,62,25,0.35)'; g.lineWidth = 2;
    for (let y = 8; y < h; y += 11) {
      g.beginPath(); g.moveTo(0, y);
      for (let x = 0; x <= w; x += 16) g.lineTo(x, y + Math.sin(x * 0.05 + y) * 2);
      g.stroke();
    }
    g.fillStyle = 'rgba(80,45,20,0.5)';
    g.beginPath(); g.ellipse(w * 0.7, h * 0.45, 7, 4, 0, 0, Math.PI * 2); g.fill();
  }, [1, 1]);
}

export function grassTexture() {
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#8cc665'; g.fillRect(0, 0, w, h);
    let s = 3;
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let k = 0; k < 260; k++) {
      const x = rnd() * w, y = rnd() * h;
      g.strokeStyle = rnd() < 0.5 ? 'rgba(70,130,60,0.55)' : 'rgba(170,215,120,0.6)';
      g.lineWidth = 2;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x - 3, y - 8); g.moveTo(x, y); g.lineTo(x + 3, y - 7); g.stroke();
    }
  }, [14, 14]);
}

export function softDotTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.5, 'rgba(255,255,255,0.7)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  return t;
}
