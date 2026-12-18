// Draws the sand heightfield and the water on top of it.
import * as THREE from 'three';
import { BLOCK, WATER_PACE, GROUND } from './sim.js';
import { toonGradient } from './toon.js';
import { season } from './season.js';
import { DAMP_KNOTS } from './damp.js';
import { LAMP, LAMP_GLSL } from './lights.js';

const FLOOR = new THREE.Color('#7d98ab');
const DIG_MAX = (255 / 64).toFixed(4);   // the dig byte's full scale in world units (DIG_BYTE below)
// ground colours per kind (see GROUND in sim.js), as dry + (damp - dry) * t1 + (soaked - damp) * t2,
// with t1 = 0..1 over moisture 0..0.5 and t2 = 0..1 over 0.5..1. Linear in the table, so borders blend by weights.
const NMAT = Math.max(11, GROUND.length);
const G_D = new Float32Array(NMAT * 3), G_E = new Float32Array(NMAT * 3), G_F = new Float32Array(NMAT * 3);
const GREY_FALLBACK = ['#8c918b', '#676f6b', '#464f4e'];
for (let q = 0; q < NMAT; q++) {
  const cols = (GROUND[q] && GROUND[q].col) || GREY_FALLBACK;
  const [a, b, c] = cols.map((h) => new THREE.Color(h));
  G_D.set([a.r, a.g, a.b], q * 3); G_E.set([b.r - a.r, b.g - a.g, b.b - a.b], q * 3); G_F.set([c.r - b.r, c.g - b.g, c.b - b.b], q * 3);
}

// Pre-baked toroidal tileable noise & Voronoi stone DataTextures: computed once on CPU (~12 ms total) so the terrain
// fragment shader replaces expensive per-pixel noise/Voronoi loops and dFdx/dFdy derivatives with 2-3 hardware-filtered
// texture lookups, giving 60 FPS and safe Metal/WebGL2 compilation on older iPads.
const TEX_N = 256;
let DETAIL_TEX = null, GRAVEL_TEX = null, WHITE_TEX = null;
const clampU8 = (v) => (v <= 0 ? 0 : v >= 255 ? 255 : v | 0);
function wrapHash(ix, iy, p, seed) {
  const x = ((ix % p) + p) % p, y = ((iy % p) + p) % p;
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function tileNoise(u, v, p, seed) {
  const px = u * p, py = v * p;
  const x0 = Math.floor(px), y0 = Math.floor(py);
  const fx = px - x0, fy = py - y0;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = wrapHash(x0, y0, p, seed), b = wrapHash(x0 + 1, y0, p, seed);
  const c = wrapHash(x0, y0 + 1, p, seed), d = wrapHash(x0 + 1, y0 + 1, p, seed);
  const x1 = a + (b - a) * sx, x2 = c + (d - c) * sx;
  return x1 + (x2 - x1) * sy;
}
function makeDataTex(data) {
  const t = new THREE.DataTexture(data, TEX_N, TEX_N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.colorSpace = THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}
function whiteMarksTex() {
  if (WHITE_TEX) return WHITE_TEX;
  const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  WHITE_TEX = t;
  return t;
}
function getDetailTex() {
  if (DETAIL_TEX) return DETAIL_TEX;
  const N = TEX_N, total = N * N;
  const H = new Float32Array(total), out = new Uint8Array(total * 4);
  for (let y = 0; y < N; y++) {
    const v = y / N;
    for (let x = 0; x < N; x++) {
      const u = x / N, k = y * N + x;
      const mac = 0.52 * tileNoise(u, v, 4, 11) + 0.30 * tileNoise(u, v, 8, 37) + 0.18 * tileNoise(u, v, 16, 73);
      const fin = 0.48 * tileNoise(u, v, 32, 109) + 0.34 * tileNoise(u, v, 64, 151) + 0.18 * wrapHash(x, y, N, 197);
      H[k] = 0.62 * mac + 0.38 * fin;
      out[k * 4] = clampU8(mac * 255);
      out[k * 4 + 1] = clampU8(fin * 255);
    }
  }
  const mask = N - 1;
  for (let y = 0; y < N; y++) {
    const ym = ((y - 1) & mask) * N, yp = ((y + 1) & mask) * N, yr = y * N;
    for (let x = 0; x < N; x++) {
      const k = yr + x;
      const dhx = H[yr + ((x + 1) & mask)] - H[yr + ((x - 1) & mask)];
      const dhz = H[yp + x] - H[ym + x];
      out[k * 4 + 2] = clampU8(128 + dhx * 860);
      out[k * 4 + 3] = clampU8(128 + dhz * 860);
    }
  }
  DETAIL_TEX = makeDataTex(out);
  return DETAIL_TEX;
}
function voronoiPeriodic(px, py, G, seed) {
  const nx = Math.floor(px), ny = Math.floor(py), fx = px - nx, fy = py - ny;
  let d1 = 9, d2 = 9, bestX = 0, bestY = 0;
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const ix = nx + i, iy = ny + j;
      const ox = 0.5 + 0.72 * (wrapHash(ix, iy, G, seed) - 0.5);
      const oy = 0.5 + 0.72 * (wrapHash(ix, iy, G, seed + 53) - 0.5);
      const rx = i + ox - fx, ry = j + oy - fy;
      const d = rx * rx + ry * ry;
      if (d < d1) { d2 = d1; d1 = d; bestX = ix; bestY = iy; }
      else if (d < d2) d2 = d;
    }
  }
  const s1 = Math.sqrt(d1), s2 = Math.sqrt(d2);
  return { edge: s2 - s1, id: wrapHash(bestX, bestY, G, seed + 97) };
}
function getGravelTex() {
  if (GRAVEL_TEX) return GRAVEL_TEX;
  const N = TEX_N, total = N * N, gh = new Float32Array(total), out = new Uint8Array(total * 4);
  const ss = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  for (let y = 0; y < N; y++) {
    const v = y / N;
    for (let x = 0; x < N; x++) {
      const u = x / N, k = y * N + x;
      const c = voronoiPeriodic(u * 10, v * 10, 10, 31);
      const f = voronoiPeriodic(u * 20 + 0.37, v * 20 + 0.71, 20, 89);
      const useC = ss(0.05, 0.17, c.edge) * ss(0.22, 0.40, c.id);
      const edge = f.edge + (c.edge - f.edge) * useC;
      const stId = useC >= 0.5 ? c.id : f.id;
      const stRand = wrapHash(Math.floor(stId * 256), 7, 256, 17);
      const crev = ss(0.0, 0.095, edge);
      const facet = Math.min(1, edge * 1.65) * (0.76 + 0.24 * stRand);
      gh[k] = crev * (0.35 + 0.65 * facet);
      const shade = Math.max(0, Math.min(1, 0.64 + 0.40 * crev));
      out[k * 4] = clampU8(shade * 255);
      out[k * 4 + 1] = clampU8(stId * 255);
    }
  }
  const mask = N - 1;
  for (let y = 0; y < N; y++) {
    const ym = ((y - 1) & mask) * N, yp = ((y + 1) & mask) * N, yr = y * N;
    for (let x = 0; x < N; x++) {
      const k = yr + x;
      const dgx = gh[yr + ((x + 1) & mask)] - gh[yr + ((x - 1) & mask)];
      const dgz = gh[yp + x] - gh[ym + x];
      out[k * 4 + 2] = clampU8(128 + dgx * 620);
      out[k * 4 + 3] = clampU8(128 + dgz * 620);
    }
  }
  GRAVEL_TEX = makeDataTex(out);
  return GRAVEL_TEX;
}

export class Terrain {
  // opts.kinds: draw every kind of ground in GROUND (the Nature Preserve's snow, mud, rock, red rock, grass, asphalt and grey clay too,
  // read from extra vertex attributes, gmat2, gmat3, gmat4); without it the sandbox's four kinds, rock, asphalt (gmat2) and grey clay (gmat3)
  constructor(sand, opts = {}) {
    this.sand = sand;
    const XK = !!opts.kinds, XR = !XK, NK = GROUND.length;
    const OLD_LOOK = typeof location !== 'undefined' && /[?&]look=old(&|$)/.test(location.search || '');
    // Row 42: the far ground's shower (damp.js). The rain wets the sim window's ground cell by cell; the far ground
    // takes what damp.js says the sim would show at each vertex: the wetness now of its kind of ground resting at its
    // own wetness (blended between the few resting wetnesses damp.js follows). Off (uDampOn 0) in the window, and while
    // no shower has wet anything.
    const NJ = DAMP_KNOTS.length, kn = DAMP_KNOTS.map((v) => v.toFixed(4));
    const xDV = XK ? `
float dampM = color.r;
if (uDampOn > 0.5 && color.r < ${kn[NJ - 1]}) {
  float wv[${NK}];
  wv[1] = gmat.x; wv[2] = gmat.y; wv[3] = gmat.z; wv[4] = gmat2.x; wv[5] = gmat2.y; wv[6] = gmat2.z; wv[7] = gmat2.w; wv[8] = gmat3.x; wv[9] = gmat4.x;${NK > 10 ? ' wv[10] = gmat4.y;' : ''}
  wv[0] = max(0.0, 1.0 - gmat.x - gmat.y - gmat.z - gmat2.x - gmat2.y - gmat2.z - gmat2.w - gmat3.x - gmat4.x - gmat4.y);
  float dk[${NJ}];
  for (int j = 0; j < ${NJ}; j++) dk[j] = 0.0;
  for (int k = 0; k < ${NK}; k++) for (int j = 0; j < ${NJ}; j++) dk[j] += wv[k] * uDamp[k * ${NJ} + j];
  float m = color.r, f = dk[${NJ - 1}];
${DAMP_KNOTS.slice(1).map((v, j) => `  ${j ? 'else ' : ''}if (m < ${kn[j + 1]}) f = mix(dk[${j}], dk[${j + 1}], (m - ${kn[j]}) / ${(DAMP_KNOTS[j + 1] - DAMP_KNOTS[j]).toFixed(4)});`).join('\n')}
  dampM = max(m, f);
}` : '';
    this.rockKind = XR;
    const n = sand.n;
    const N = n * n;
    const pos = new Float32Array(N * 3), nrm = new Float32Array(N * 3), col = new Float32Array(N * 3), uv = new Float32Array(N * 2);
    const half0 = sand.size / 2;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = j * n + i;
      let [x, z] = sand.toWorld(i, j);
      // the outermost row reaches right to the wooden wall, so no gap shows at the edge
      if (i === 0) x = -half0; if (i === n - 1) x = half0;
      if (j === 0) z = -half0; if (j === n - 1) z = half0;
      pos[k * 3] = x; pos[k * 3 + 2] = z;
      uv[k * 2] = (x + half0) / sand.size; uv[k * 2 + 1] = 1 - (z + half0) / sand.size;
    }
    this.prevH = new Float32Array(N).fill(-1);
    const idx = new Uint32Array((n - 1) * (n - 1) * 6);
    let o = 0;
    for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
      const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
      idx[o++] = a; idx[o++] = c; idx[o++] = b;
      idx[o++] = b; idx[o++] = c; idx[o++] = d;
    }
    // a little fixed grain so the sand never looks like plastic
    this.grain = new Float32Array(N);
    let s = 11;
    for (let k = 0; k < N; k++) { s = (s * 16807) % 2147483647; this.grain[k] = (s / 2147483647 - 0.5) * 0.07; }

    const geo = new THREE.BufferGeometry();
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    this.pos = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.nrm = new THREE.BufferAttribute(nrm, 3).setUsage(THREE.DynamicDrawUsage);
    this.col = new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.pos);
    geo.setAttribute('normal', this.nrm);
    geo.setAttribute('color', this.col);
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    // which kind of ground each vertex is: soil, gravel, clay as 0 or 255 (none: sand). Four bytes a vertex keeps
    // the buffer aligned (three-byte vertex formats are slow on some iPad drivers); the fourth is how packed the
    // ground is (sim.js pack), so rolled ground looks a touch smoother and darker.
    this.gmat = new THREE.BufferAttribute(new Uint8Array(N * 4), 4, true).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('gmat', this.gmat);
    // the sandbox's rock (gmat2.z), asphalt (gmat2.w), dig depth (gmat2.y), rough (gmat2.x) and grey clay (gmat3.x), four bytes for alignment
    if (XR) {
      this.gmat2 = new THREE.BufferAttribute(new Uint8Array(N * 4), 4, true).setUsage(THREE.DynamicDrawUsage);
      this.gmat3 = new THREE.BufferAttribute(new Uint8Array(N * 4), 4, true).setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('gmat2', this.gmat2);
      geo.setAttribute('gmat3', this.gmat3);
    }
    // Row 45 (Eddie: "i want to see the ground getting visibly deeper when i dig"): how far each spot lies below the
    // ground as it was laid (DIG_BYTE a unit, in gmat2.y here; the preserve's window and far ground keep it in
    // gmat3.z, with how much loose ground is left over the rock in gmat3.w). The shader darkens a hole's floor the
    // deeper it goes and shows the layers on its walls. The sandbox's ground as laid: the fresh fill (setRef).
    this.ref = XR ? Float32Array.from(sand.h) : null;
    this.refN = sand.fillN || 0;

    // track prints and finger marks live in a texture laid over the sand; they wear away where sand moves
    this.marksPx = 1024;
    if (opts.noMarks) {
      this.marksCanvas = null;
      this.mctx = null;
      this.marks = whiteMarksTex();
    } else {
      this.marksCanvas = document.createElement('canvas');
      this.marksCanvas.width = this.marksCanvas.height = this.marksPx;
      this.mctx = this.marksCanvas.getContext('2d');
      if (this.mctx) { this.mctx.fillStyle = '#ffffff'; this.mctx.fillRect(0, 0, this.marksPx, this.marksPx); }
      this.marks = new THREE.CanvasTexture(this.marksCanvas);
      this.marks.colorSpace = THREE.SRGBColorSpace;
      this.marks.anisotropy = 4;
    }
    this.marksDirty = 0;
    this.marksFade = 0;
    // made here, not on first use, so every Terrain keeps one shape and V8 keeps update() in fast code
    this.marksLive = 0.5; this.marksClock = 0.5; this.marksFade = 0.5;   // (fractions from the start: see sim.js DOUBLE_FIELDS)
    this.marksLive = 0; this.marksClock = 0; this.marksFade = 0; this.inked = null;
    this.bend = null; this.spans = null; this.sandArrs = null; this.waterArrs = null;
    this.lastH = null; this.lastW = null; this.lastMat = null; this.sbHit = false;
    this.hRect = new Int32Array(sand.nb * sand.nb * 4);   // each block's cells whose height changed this frame (for the dent measure)   // what each cell was last drawn with (sandBlock)
    this.wStale0 = sand.n; this.wStale1 = -1;   // water rows that missed a redraw while the water was off (update)
    const half = sand.size / 2;
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 4, 0), half * 1.75);
    geo.boundingBox = new THREE.Box3(new THREE.Vector3(-half, -1, -half), new THREE.Vector3(half, 12, half));

    this.contour = { value: 1 };   // elevation lines on (1) or off (0)
    const mat = OLD_LOOK
      ? new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient(), map: this.marks })
      : new THREE.MeshPhongMaterial({ vertexColors: true, map: this.marks, specular: new THREE.Color(0x8a8278), shininess: 28 });
    // Pack all custom varyings into 5 vecs (XK) or 4 vecs (XR) so total varyings stay <= 12 (safe on WebGL2/Metal mobile).
    const xV = XK
      ? `\nattribute vec4 gmat2;\nattribute vec4 gmat3;\nattribute vec4 gmat4;\nvarying vec4 vMat2;\nvarying vec3 vM4D;\nuniform float uDamp[${NK * DAMP_KNOTS.length}];\nuniform float uDampOn;`
      : '\nattribute vec4 gmat2;\nattribute vec4 gmat3;\nvarying vec2 vAG;';
    const xVm = XK
      ? `\nvMat = gmat.xyz;\nvHPGR = vec4(transformed.y, gmat.w, gmat3.x, gmat3.y);\nvXZD = vec4(transformed.xz, gmat3.zw);\nvMat2 = gmat2;${xDV}\nvM4D = vec3(gmat4.xy, dampM);`
      : '\nvMat = gmat.xyz;\nvHPGR = vec4(transformed.y, gmat.w, gmat2.z, gmat2.x);\nvXZD = vec4(transformed.xz, gmat2.y, 1.0);\nvAG = vec2(gmat2.w, gmat3.x);';
    const xF = XK
      ? '\nvarying vec4 vMat2;\nvarying vec3 vM4D;'
      : '\nvarying vec2 vAG;';
    const unpackF = `
          float vH = vHPGR.x;
          float vPack = vHPGR.y;
          float vRough = vHPGR.w;
          vec2 vXZ = vXZD.xy;
          vec2 vDig = vXZD.zw;` + (XK
      ? '\n          float vGrass = vHPGR.z;\n          vec2 vMat4 = vM4D.xy;\n          float vDampM = vM4D.z;'
      : '\n          float vRock = vHPGR.z;\n          float vAsph = vAG.x;\n          float vGrey = vAG.y;');
    const xW = XK ? `
          vec4 gm2 = clamp(vMat2 + (gs2 - 0.5) * 2.4 * vMat2 * (1.0 - vMat2), 0.0, 1.0);
          float gg = clamp(vGrass + (gs2 - 0.5) * 2.4 * vGrass * (1.0 - vGrass), 0.0, 1.0);
          float ga = smoothstep(0.35, 0.65, vMat4.x);
          float gc = clamp(vMat4.y + (gs2 - 0.5) * 2.4 * vMat4.y * (1.0 - vMat4.y), 0.0, 1.0);
          float gx = gm2.x + gm2.y + gm2.z + gm2.w + gg + ga + gc;` : `
          vec4 gm2 = vec4(0.0, 0.0, clamp(vRock + (gs2 - 0.5) * 2.4 * vRock * (1.0 - vRock), 0.0, 1.0), 0.0);
          float gg = 0.0;
          // row 81: asphalt keeps a clean edge (a laid course, not a blend of kinds)
          float ga = smoothstep(0.35, 0.65, vAsph);
          float gc = clamp(vGrey + (gs2 - 0.5) * 2.4 * vGrey * (1.0 - vGrey), 0.0, 1.0);
          float gx = gm2.z + ga + gc;`;
    const xC = ` + gm2.x * (uGD[4] + uGE[4] * gt1 + uGF[4] * gt2) + gm2.y * (uGD[5] + uGE[5] * gt1 + uGF[5] * gt2)
            + gm2.z * (uGD[6] + uGE[6] * gt1 + uGF[6] * gt2) + gm2.w * (uGD[7] + uGE[7] * gt1 + uGF[7] * gt2) + gg * (uGD[8] + uGE[8] * gt1 + uGF[8] * gt2) + ga * (uGD[9] + uGE[9] * gt1 + uGF[9] * gt2) + gc * (uGD[10] + uGE[10] * gt1 + uGF[10] * gt2)`;
    // row 55 autumn: the grass is fallen leaves (materials.js), flecked with red, yellow and brown leaves, each its own
    const LEAVES = season.now !== 'autumn' ? '' : `
            if (gg > 0.001) {
              vec2 lc = floor(vXZ * 11.0 + vec2(sandHash(floor(vXZ * 3.0)), 0.0));
              float lh = sandHash(lc + 41.0), lon = step(0.3, sandHash(lc + 3.0));
              vec3 lt = lh < 0.35 ? vec3(1.18, 0.62, 0.5) : lh < 0.65 ? vec3(1.14, 1.02, 0.52) : vec3(0.8, 0.68, 0.58);
              gl_FragColor.rgb *= mix(vec3(1.0), lt, gg * 0.65 * lon);
            }`;
    const xG = `
            // snow: smooth, with a few sparkles
            sp += gm2.x * (0.985 + 0.02 * gs2 + 0.06 * step(0.993, gs));
            // mud: smooth, a little blotchy
            sp += gm2.y * (0.93 + 0.07 * gs2 + 0.02 * gs);
            // grey clay: smooth putty grain
            sp += gc * (0.96 + 0.04 * gs2 + 0.02 * gs);
            // rock: chunky blocks, each its own grey, in rows like bedded stone
            if (gm2.z + gm2.w > 0.001) {
              vec2 rc = vec2(dot(vXZ, vec2(-0.75, 0.95)) * 1.3 + vH * 0.25, dot(vXZ, vec2(0.95, 0.75)) * 1.3 + vH * 1.9);
              rc.x += 3.0 * sandHash(vec2(floor(rc.y), 3.0));
              vec2 rid = floor(rc), rf = fract(rc), rw = fwidth(rc);
              float rh = sandHash(rid + 31.0);
              float jx = (1.0 - smoothstep(rw.x * 0.8, rw.x * 1.8 + 0.05, rf.x)) * step(0.4, sandHash(rid + 17.0));
              float jy = (1.0 - smoothstep(rw.y * 0.8, rw.y * 1.8 + 0.04, rf.y)) * (0.55 + 0.45 * sandHash(rid + 7.0));
              float crack = max(jx, jy) * (1.0 - smoothstep(0.3, 0.7, rw.x + rw.y));
              float ledge = smoothstep(0.72, 0.97, rf.y);
              float band = 0.5 + 0.5 * sin(vH * 6.5 + 3.0 * sandHash(floor(vXZ * 0.4) + 5.0));
              sp += gm2.z * (0.8 + 0.2 * rh + 0.07 * ledge + 0.03 * gs - 0.36 * crack) + gm2.w * (0.84 + 0.09 * rh + 0.11 * band + 0.03 * gs - 0.16 * crack);
              gl_FragColor.rgb *= mix(vec3(1.0), vec3(0.95, 0.98, 1.04), gm2.z);
            }
            // grass: fine blades, a few darker tufts
            if (gg > 0.001) sp += gg * (0.91 + 0.13 * sandHash(floor(vXZ * 26.0) + 9.0) - 0.08 * step(0.88, gs2) + 0.03 * gs);${LEAVES}
            // asphalt: fine dark stone chips with a few light ones, loose mix coarse and lumpy
            if (ga > 0.001) {
              float ah = sandHash(floor(vXZ * 40.0) + 13.0);
              sp += ga * (0.9 + 0.1 * gs2 + 0.08 * ah + 0.18 * step(0.94, ah) - 0.06 * step(0.8, gs) * (1.0 - smoothstep(0.55, 1.0, vPack)));
            }`;
    // elevation lines fade on rock (its cracks are enough) and on snow (clean white reads as snow)
    const xL = ' * max(0.0, 1.0 - 0.85 * (gm2.z + gm2.w) - 0.7 * gm2.x)';
    // snow: bright white in the sun, cool blue where it turns from the sun or lies in a shadow
    const xS = XK ? `
          if (gm2.x > 0.001) {
            float lit = dot(outgoingLight, vec3(1.0)) / max(dot(diffuseColor.rgb, vec3(1.0)), 1e-3);
            gl_FragColor.rgb *= mix(vec3(1.0), vec3(0.8, 0.9, 1.12), gm2.x * clamp((1.1 - lit) * 2.2, 0.0, 1.0));
          }` : '';
    // the layers under the preserve's topsoil (soil and grass): clay from about half a unit down, then gravel from about
    // one and a half, and grey stone close over the rock
    const xP = XK ? `
          float soilF = (gm.x + gg) / gtot;
          vec3 clayC = uGD[3] + uGE[3] * gt1 + uGF[3] * gt2, gravC = uGD[2] + uGE[2] * gt1 + uGF[2] * gt2, rockC = uGD[6] + uGE[6] * gt1 + uGF[6] * gt2;
          gcol = mix(gcol, mix(clayC, gravC, smoothstep(1.45, 1.75, dig)), soilF * 0.78 * smoothstep(0.42, 0.7, dig));
          gcol = mix(gcol, rockC * 0.92, 0.75 * (1.0 - smoothstep(0.08, 0.6, overRock)) * smoothstep(0.08, 0.3, dig) * (1.0 - (gm2.z + gm2.w) / gtot));` : '';
    const xPStd = XK ? `
          float soilF = w1 + w8;
          vec3 clayC = uGD[3] + uGE[3] * gt1 + uGF[3] * gt2, gravC = uGD[2] + uGE[2] * gt1 + uGF[2] * gt2, rockC = uGD[6] + uGE[6] * gt1 + uGF[6] * gt2;
          gcol = mix(gcol, mix(clayC, gravC, smoothstep(1.45, 1.75, dig)), soilF * 0.78 * smoothstep(0.42, 0.7, dig));
          gcol = mix(gcol, rockC * 0.92, 0.75 * (1.0 - smoothstep(0.08, 0.6, overRock)) * smoothstep(0.08, 0.3, dig) * (1.0 - (w6 + w7)));` : '';
    const AUTUMN_STD = season.now !== 'autumn' ? '' : `
          vec2 lc = floor(p3 * 11.0 + vec2(sandHash(floor(p3 * 3.0)), 0.0));
          float lh = sandHash(lc + 41.0), lon = step(0.3, sandHash(lc + 3.0));
          vec3 lt = lh < 0.35 ? vec3(1.18, 0.62, 0.5) : lh < 0.65 ? vec3(1.14, 1.02, 0.52) : vec3(0.8, 0.68, 0.58);
          matTint += (lt - vec3(1.0)) * (w8 * 0.65 * lon);`;
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 gmat;\nvarying vec4 vHPGR;\nvarying vec4 vXZD;\nvarying vec3 vMat;' + xV)
        .replace('#include <begin_vertex>', '#include <begin_vertex>' + xVm);
      if (OLD_LOOK) {
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', `#include <common>\nvarying vec4 vHPGR;\nvarying vec4 vXZD;\nvarying vec3 vMat;\nuniform float uContour;\nuniform vec3 uGD[${NMAT}];\nuniform vec3 uGE[${NMAT}];\nuniform vec3 uGF[${NMAT}];\nuniform vec3 uFloor;\nfloat sandHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }` + xF)
          .replace('#include <color_fragment>', `${unpackF}
            float gs = sandHash(floor(vXZ * 34.0));
            float gs2 = sandHash(floor(vXZ * 13.0) + 7.0);
            vec3 gm = clamp(vMat + (gs2 - 0.5) * 2.4 * vMat * (1.0 - vMat), 0.0, 1.0);${xW}
            float sw = max(0.0, 1.0 - gm.x - gm.y - gm.z - gx);
            float gtot = max(1.0, sw + gm.x + gm.y + gm.z + gx);
            float dig0 = vDig.x * ${DIG_MAX}, dig = dig0 + (gs2 - 0.5) * 0.14 * step(0.02, dig0), overRock = vDig.y * ${DIG_MAX};
            float mo = ${XK ? 'vDampM' : 'vColor.r'};
            mo = max(mo, sw / gtot * (0.3 * smoothstep(0.15, 0.5, dig) + 0.25 * smoothstep(0.5, 2.0, dig)));
            float gt1 = min(mo * 2.0, 1.0), gt2 = max(mo * 2.0 - 1.0, 0.0);
            vec3 gcol = sw * (uGD[0] + uGE[0] * gt1 + uGF[0] * gt2) + gm.x * (uGD[1] + uGE[1] * gt1 + uGF[1] * gt2)
              + gm.y * (uGD[2] + uGE[2] * gt1 + uGF[2] * gt2) + gm.z * (uGD[3] + uGE[3] * gt1 + uGF[3] * gt2)${xC};
            gcol /= gtot;${xP}
            diffuseColor.rgb *= mix(gcol, uFloor, vColor.g) * (1.0 + vColor.b);
            float wall = 1.0 - dot(normalize(vNormal), normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz));
            diffuseColor.rgb *= (1.0 - 0.42 * (1.0 - exp(-0.6 * max(0.0, dig0 - 0.12))) * (1.0 - 0.6 * vColor.g)) * (1.0 - 0.2 * smoothstep(0.06, 0.3, wall) * smoothstep(0.1, 0.45, dig0));
            diffuseColor.rgb *= 1.03 - 0.1 * vPack * vPack;`)
          .replace('#include <dithering_fragment>', `#include <dithering_fragment>
            float sp = 0.965 + 0.05 * gs + 0.03 * gs2 + 0.06 * step(0.985, gs);
            if (sw < 0.999) {
              sp *= sw;
              if (gm.x > 0.001) sp += gm.x * (0.9 + 0.12 * sandHash(floor(vXZ * 22.0) + 3.0) + 0.04 * gs - 0.1 * step(0.86, gs2));
              sp += gm.z * (0.975 + 0.025 * gs2 + 0.02 * gs);
              if (gm.y > 0.001) {
                vec2 pc = vXZ * 8.0, pid = floor(pc);
                float ph = sandHash(pid + 11.0), ph2 = sandHash(pid + 23.0);
                vec2 po = vec2(sandHash(pid + 1.3), sandHash(pid + 5.1)) - 0.5;
                vec2 pf = fract(pc) - 0.5 - po * 0.2;
                float peb = 1.0 - smoothstep(0.24, 0.4, length(pf));
                sp += gm.y * (mix(0.72, 0.84 + 0.3 * ph, peb) + 0.05 * peb * (0.2 - pf.y) + 0.03 * gs);
                gl_FragColor.rgb *= mix(vec3(1.0), vec3(1.0 + 0.08 * (ph2 - 0.5), 1.0, 1.0 - 0.08 * (ph2 - 0.5)), gm.y * peb);
              }${xG}
            }
            gl_FragColor.rgb *= mix(sp, 1.0, 0.55 * smoothstep(0.55, 1.0, vPack));
            float cv5 = vH * 2.0;
            float fw5 = max(fwidth(cv5), 1e-4);
            float dd5 = abs(fract(cv5 + 0.5) - 0.5);
            float ln5 = 1.0 - smoothstep(fw5 * 0.6, fw5 * 1.9, dd5);
            float slope = fwidth(vH) / max(fwidth(vXZ.x) + fwidth(vXZ.y), 1e-5);
            float c = ln5 * 0.3 * (1.0 - smoothstep(0.3, 0.5, slope)) * (1.0 - smoothstep(0.2, 0.65, vRough)) * smoothstep(0.02, 0.08, vH) * uContour${xL};
            gl_FragColor.rgb = mix(gl_FragColor.rgb, gl_FragColor.rgb * vec3(0.62, 0.5, 0.38), c);${xS}`);
      } else {
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', `#include <common>
varying vec4 vHPGR;
varying vec4 vXZD;
varying vec3 vMat;
uniform float uContour;
uniform vec3 uGD[${NMAT}];
uniform vec3 uGE[${NMAT}];
uniform vec3 uGF[${NMAT}];
uniform vec3 uFloor;
uniform sampler2D uDetailTex;
uniform sampler2D uGravelTex;${xF}
float sandHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}`)
          .replace('#include <color_fragment>', `${unpackF}
          // Derivatives strictly unconditional at top of shader so Metal/ANGLE never see divergent fwidth/dFdx.
          vec2 fXZ = fwidth(vXZ);
          float fwH = fwidth(vH);
          vec2 p3 = vec2(vXZ.x + vH * 0.45, vXZ.y - vH * 0.35);
          vec4 dtM = texture2D(uDetailTex, p3 * 0.14);
          vec4 dtF = texture2D(uDetailTex, p3 * 0.62 + vec2(0.37, 0.19));
          float mac = dtM.r, fin = dtF.g;
          float wall = clamp(1.0 - dot(normalize(vNormal), normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz)), 0.0, 1.0);
          float wallSteep = smoothstep(0.14, 0.55, wall);
          float bn = (mac - 0.5) * 0.65;
          float rw1 = vMat.x, rw2 = vMat.y, rw3 = vMat.z;
          ${XK ? 'float rw4 = vMat2.x, rw5 = vMat2.y, rw6 = vMat2.z, rw7 = vMat2.w, rw8 = vGrass, rw9 = vMat4.x, rw10 = vMat4.y;' : 'float rw4 = 0.0, rw5 = 0.0, rw6 = vRock, rw7 = 0.0, rw8 = 0.0, rw9 = vAsph, rw10 = vGrey;'}
          float rw0 = max(0.0, 1.0 - (rw1 + rw2 + rw3 + rw4 + rw5 + rw6 + rw7 + rw8 + rw9 + rw10));
          float w0 = clamp(rw0 + bn * rw0 * (1.0 - rw0), 0.0, 1.0);
          float w1 = clamp(rw1 + bn * rw1 * (1.0 - rw1), 0.0, 1.0);
          float w2 = clamp(rw2 + bn * rw2 * (1.0 - rw2), 0.0, 1.0);
          float w3 = clamp(rw3 + bn * rw3 * (1.0 - rw3), 0.0, 1.0);
          float w4 = clamp(rw4 + bn * rw4 * (1.0 - rw4), 0.0, 1.0);
          float w5 = clamp(rw5 + bn * rw5 * (1.0 - rw5), 0.0, 1.0);
          float w6 = clamp(rw6 + bn * rw6 * (1.0 - rw6), 0.0, 1.0);
          float w7 = clamp(rw7 + bn * rw7 * (1.0 - rw7), 0.0, 1.0);
          float w8 = clamp(rw8 + bn * rw8 * (1.0 - rw8), 0.0, 1.0);
          float w9 = smoothstep(0.35, 0.65, rw9);
          float w10 = clamp(rw10 + bn * rw10 * (1.0 - rw10), 0.0, 1.0);
          float nonA = w0 + w1 + w2 + w3 + w4 + w5 + w6 + w7 + w8 + w10;
          if (nonA > 1e-5) {
            float sNonA = (1.0 - w9) / nonA;
            w0 *= sNonA; w1 *= sNonA; w2 *= sNonA; w3 *= sNonA;
            w4 *= sNonA; w5 *= sNonA; w6 *= sNonA; w7 *= sNonA;
            w8 *= sNonA; w10 *= sNonA;
          } else {
            w9 = 1.0;
          }
          float dig0 = vDig.x * ${DIG_MAX};
          float dig = dig0 + (mac - 0.5) * 0.14 * step(0.02, dig0);
          float overRock = vDig.y * ${DIG_MAX};
          float matMo = ${XK ? 'vDampM' : 'vColor.r'};
          matMo = max(matMo, w0 * (0.3 * smoothstep(0.15, 0.5, dig) + 0.25 * smoothstep(0.5, 2.0, dig)));
          float gt1 = min(matMo * 2.0, 1.0), gt2 = max(matMo * 2.0 - 1.0, 0.0);
          vec3 gcol = w0 * (uGD[0] + uGE[0] * gt1 + uGF[0] * gt2)
                    + w1 * (uGD[1] + uGE[1] * gt1 + uGF[1] * gt2)
                    + w2 * (uGD[2] + uGE[2] * gt1 + uGF[2] * gt2)
                    + w3 * (uGD[3] + uGE[3] * gt1 + uGF[3] * gt2)
                    + w4 * (uGD[4] + uGE[4] * gt1 + uGF[4] * gt2)
                    + w5 * (uGD[5] + uGE[5] * gt1 + uGF[5] * gt2)
                    + w6 * (uGD[6] + uGE[6] * gt1 + uGF[6] * gt2)
                    + w7 * (uGD[7] + uGE[7] * gt1 + uGF[7] * gt2)
                    + w8 * (uGD[8] + uGE[8] * gt1 + uGF[8] * gt2)
                    + w9 * (uGD[9] + uGE[9] * gt1 + uGF[9] * gt2)
                    + w10 * (uGD[10] + uGE[10] * gt1 + uGF[10] * gt2);${xPStd}
          if (w8 > 0.001) gcol = mix(gcol, uGD[1] + uGE[1] * gt1 + uGF[1] * gt2, w8 * smoothstep(0.28, 0.68, wall) * 0.72);
          float strata = sin(vH * 5.2 + mac * 2.4) * 0.5 + 0.5;
          float packSmooth = smoothstep(0.55, 1.0, vPack);
          float sp = 0.0;
          float wetSheen = 0.0;
          float sWet = clamp(matMo, 0.0, 1.0);
          vec2 bumpXZ = vec2(0.0);
          vec3 matTint = vec3(1.0);
          if (w0 > 0.001) {
            float ripple = sin(p3.x * 20.0 + mac * 3.2) * 0.5 + 0.5;
            float rWave = ripple * ripple - 0.5;
            sp += w0 * (0.97 + 0.055 * rWave + 0.075 * (fin - 0.5));
            bumpXZ += w0 * (1.0 - 0.55 * sWet) * (vec2(cos(p3.x * 20.0 + mac * 3.2) * 0.08, 0.0) + (dtF.ba - 0.5) * 0.14);
            wetSheen += w0 * mix(0.03, 0.45, sWet);
          }
          if (w1 > 0.001) {
            float humus = smoothstep(0.74, 0.92, fin);
            sp += w1 * (0.90 + 0.16 * (mac - 0.5) + 0.11 * (fin - 0.5) - 0.13 * humus);
            bumpXZ += w1 * ((dtM.ba - 0.5) * 0.24 + (dtF.ba - 0.5) * 0.22);
            wetSheen += w1 * mix(0.04, 0.55, sWet);
          }
          if (w2 > 0.001) {
            vec4 gv = texture2D(uGravelTex, p3 * 0.46);
            float stId = gv.g;
            vec3 stTone = stId < 0.28 ? vec3(0.84, 0.90, 0.99)
                        : stId < 0.62 ? vec3(1.11, 1.06, 0.95)
                        : stId < 0.86 ? vec3(0.78, 0.77, 0.80)
                        : vec3(1.18, 1.15, 1.10);
            vec3 grTint = mix(vec3(0.76, 0.74, 0.71), stTone, gv.r);
            matTint += (grTint - vec3(1.0)) * (w2 * w2);
            sp += w2 * (mix(0.74, 1.06, gv.r) + 0.06 * (fin - 0.5));
            bumpXZ += w2 * (gv.ba - 0.5) * 0.52;
            wetSheen += w2 * mix(0.08, 0.56, sWet);
          }
          if (w3 > 0.001) {
            float cWet = smoothstep(0.15, 0.85, sWet);
            sp += w3 * (0.95 + 0.10 * (mac - 0.5) + 0.13 * (strata - 0.5) * wallSteep + 0.04 * (fin - 0.5));
            bumpXZ += w3 * ((dtM.ba - 0.5) * 0.22 * (1.0 - 0.65 * cWet) + vec2(0.0, (strata - 0.5) * 0.14 * wallSteep));
            wetSheen += w3 * mix(0.06, 0.80, cWet);
          }
          if (w4 > 0.001) {
            float sparkle = step(0.955, fin);
            sp += w4 * (0.99 + 0.035 * (mac - 0.5) + 0.045 * sparkle);
            bumpXZ += w4 * (dtM.ba - 0.5) * 0.12;
            wetSheen += w4 * mix(0.18, 0.45, sWet);
          }
          if (w5 > 0.001) {
            sp += w5 * (0.95 + 0.10 * (mac - 0.5) + 0.04 * (fin - 0.5));
            bumpXZ += w5 * (dtM.ba - 0.5) * 0.16 * (1.0 - 0.5 * sWet);
            wetSheen += w5 * mix(0.18, 0.88, sWet);
          }
          if (w6 + w7 > 0.001) {
            vec2 rc = vec2(dot(vXZ, vec2(-0.75, 0.95)) * 1.3 + vH * 0.25, dot(vXZ, vec2(0.95, 0.75)) * 1.3 + vH * 1.9);
            rc.x += 3.0 * sandHash(vec2(floor(rc.y), 3.0));
            vec2 rid = floor(rc), rf = fract(rc);
            vec2 rw = vec2(abs(fXZ.x * 0.975) + abs(fXZ.y * 1.235) + fwH * 0.25, abs(fXZ.x * 1.235) + abs(fXZ.y * 0.975) + fwH * 1.9);
            float rh = sandHash(rid + 31.0);
            float jx = (1.0 - smoothstep(rw.x * 0.8, rw.x * 1.8 + 0.05, rf.x)) * step(0.4, sandHash(rid + 17.0));
            float jy = (1.0 - smoothstep(rw.y * 0.8, rw.y * 1.8 + 0.04, rf.y)) * (0.55 + 0.45 * sandHash(rid + 7.0));
            float crack = max(jx, jy) * (1.0 - smoothstep(0.3, 0.7, rw.x + rw.y));
            float ledge = smoothstep(0.72, 0.97, rf.y);
            float band = 0.5 + 0.5 * sin(vH * 6.5 + 3.0 * (mac - 0.5));
            sp += w6 * (0.82 + 0.20 * rh + 0.08 * ledge + 0.04 * (fin - 0.5) - 0.40 * crack)
                + w7 * (0.85 + 0.10 * rh + 0.13 * band + 0.04 * (fin - 0.5) - 0.18 * crack);
            matTint += (vec3(0.95, 0.98, 1.04) - vec3(1.0)) * w6;
            bumpXZ += (w6 + w7) * (dtF.ba - 0.5) * 0.22;
            wetSheen += (w6 + w7) * mix(0.06, 0.48, sWet);
          }
          if (w8 > 0.001) {
            float darkTuft = smoothstep(0.72, 0.92, fin);
            sp += w8 * (0.94 + 0.13 * (mac - 0.5) + 0.10 * (fin - 0.5) - 0.08 * darkTuft);
            bumpXZ += w8 * (dtF.ba - 0.5) * 0.20;
            wetSheen += w8 * mix(0.04, 0.35, sWet);${AUTUMN_STD}
          }
          if (w9 > 0.001) {
            float unrolled = 1.0 - smoothstep(0.45, 0.95, vPack);
            float glint = smoothstep(0.86, 0.97, fin);
            sp += w9 * (0.94 + 0.08 * (fin - 0.5) + 0.14 * glint - 0.06 * unrolled * (mac - 0.5));
            bumpXZ += w9 * (dtF.ba - 0.5) * 0.24 * (0.20 + 0.80 * unrolled);
            wetSheen += w9 * mix(mix(0.12, 0.22, 1.0 - unrolled), 0.85, sWet);
          }
          if (w10 > 0.001) {
            float gWet = smoothstep(0.12, 0.80, sWet);
            sp += w10 * (0.95 + 0.10 * (mac - 0.5) + 0.09 * (strata - 0.5) * wallSteep + 0.03 * (fin - 0.5));
            bumpXZ += w10 * ((dtM.ba - 0.5) * 0.20 * (1.0 - 0.65 * gWet) + vec2(0.0, (strata - 0.5) * 0.12 * wallSteep));
            wetSheen += w10 * mix(0.08, 0.88, gWet);
          }
          diffuseColor.rgb *= mix(gcol, uFloor, vColor.g) * (1.0 + vColor.b);
          diffuseColor.rgb *= mix(matTint * mix(sp, 1.0, 0.55 * packSmooth), vec3(1.0), vColor.g);
          float mAmt = 0.35 * w0 + 1.0 * w1 + 0.9 * (w3 + w10) + 0.45 * w2;
          diffuseColor.rgb *= 1.0 + ((mac - 0.5) * 0.18 + (fin - 0.5) * 0.07) * mAmt;
          diffuseColor.rgb *= vec3(1.0 - 0.08 * wallSteep, 1.0 - 0.12 * wallSteep, 1.0 - 0.15 * wallSteep);
          diffuseColor.rgb *= (1.0 - 0.42 * (1.0 - exp(-0.6 * max(0.0, dig0 - 0.12))) * (1.0 - 0.6 * vColor.g))
                            * (1.0 - 0.20 * smoothstep(0.06, 0.3, wall) * smoothstep(0.1, 0.45, dig0));
          diffuseColor.rgb *= 1.03 - 0.10 * vPack * vPack;`)
          .replace('#include <specularmap_fragment>', `#include <specularmap_fragment>
          specularStrength = clamp(wetSheen + 0.15 * smoothstep(0.6, 1.0, vPack), 0.02, 0.95);`)
          .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          {
            vec3 bRight = normalize((viewMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz);
            vec3 bFwd   = normalize((viewMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz);
            normal = normalize(normal - (bRight * bumpXZ.x + bFwd * bumpXZ.y) * (1.0 - 0.55 * packSmooth));
          }`)
          .replace('#include <dithering_fragment>', `#include <dithering_fragment>
          {
            float cv5 = vH * 2.0;
            float fw5 = max(fwH * 2.0, 1e-4);
            float dd5 = abs(fract(cv5 + 0.5) - 0.5);
            float ln5 = 1.0 - smoothstep(fw5 * 0.6, fw5 * 1.9, dd5);
            float slope = fwH / max(fXZ.x + fXZ.y, 1e-5);
            float c = ln5 * 0.3 * (1.0 - smoothstep(0.3, 0.5, slope)) * (1.0 - smoothstep(0.2, 0.65, vRough)) * smoothstep(0.02, 0.08, vH) * uContour * max(0.0, 1.0 - 0.85 * (w6 + w7) - 0.7 * w4);
            gl_FragColor.rgb = mix(gl_FragColor.rgb, gl_FragColor.rgb * vec3(0.62, 0.5, 0.38), c);
            ${XK ? `
            if (w4 > 0.001) {
              float lit = dot(outgoingLight, vec3(1.0)) / max(dot(diffuseColor.rgb, vec3(1.0)), 1e-3);
              gl_FragColor.rgb *= mix(vec3(1.0), vec3(0.8, 0.9, 1.12), w4 * clamp((1.1 - lit) * 2.2, 0.0, 1.0));
            }` : ''}
          }`);
      }
      sh.uniforms.uContour = this.contour;
      sh.uniforms.uGD = { value: G_D.subarray(0, NMAT * 3) }; sh.uniforms.uGE = { value: G_E.subarray(0, NMAT * 3) }; sh.uniforms.uGF = { value: G_F.subarray(0, NMAT * 3) };
      sh.uniforms.uFloor = { value: FLOOR };
      if (!OLD_LOOK) {
        sh.uniforms.uDetailTex = { value: getDetailTex() };
        sh.uniforms.uGravelTex = { value: getGravelTex() };
      }
      if (XK) { sh.uniforms.uDamp = this.damp; sh.uniforms.uDampOn = this.dampOn; }
    };
    this.damp = { value: new Float32Array(NK * NJ) };   // the far ground's shower (farterrain.js points it at damp.js's numbers)
    this.dampOn = { value: 0 };
    mat.customProgramCacheKey = () => 'sand-contours3-ground-dig1' + (OLD_LOOK ? '-old' : '-phong') + (XK ? '-kinds' : '-rock');
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = true;

    // water: same grid, its own see-through layer
    const wpos = new Float32Array(N * 3), wdep = new Float32Array(N);
    wpos.set(pos);
    const wgeo = new THREE.BufferGeometry();
    // (perf pass) the water draws only the blocks that hold water and the ring round them: its own index, rebuilt from the
    // full grid's when a block goes wet or dry, so a dry sandbox sends no water triangles at all (it sent all 522k)
    this.qidx = idx;
    this.widx = new THREE.BufferAttribute(new Uint32Array(idx.length), 1).setUsage(THREE.DynamicDrawUsage);
    wgeo.setIndex(this.widx);
    wgeo.setDrawRange(0, 0);
    this.wB = new Uint8Array(sand.nb * sand.nb); this.wBOn = new Uint8Array(sand.nb * sand.nb); this.wBChanged = true;
    this.wpos = new THREE.BufferAttribute(wpos, 3).setUsage(THREE.DynamicDrawUsage);
    this.wdep = new THREE.BufferAttribute(wdep, 1).setUsage(THREE.DynamicDrawUsage);
    // flow velocity of the water at each vertex (world units per second), so the surface can show the current
    this.wflow = new THREE.BufferAttribute(new Float32Array(N * 2), 2).setUsage(THREE.DynamicDrawUsage);
    wgeo.setAttribute('position', this.wpos);
    wgeo.setAttribute('depth', this.wdep);
    wgeo.setAttribute('flow', this.wflow);
    wgeo.boundingSphere = geo.boundingSphere.clone();
    this.waterUniforms = { uTime: { value: 0 }, uTint: { value: new THREE.Color(1, 1, 1) }, ...LAMP };   // LAMP: the machines' lamps (lights.js)
    const wmat = new THREE.ShaderMaterial({
      uniforms: this.waterUniforms,
      transparent: true,
      depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
      vertexShader: `
        attribute float depth; attribute vec2 flow;
        varying float vD; varying vec3 vP; varying vec2 vF; varying vec3 vV;
        void main(){ vD = depth; vP = position; vF = flow; vec4 mv = modelViewMatrix * vec4(position,1.0); vV = mv.xyz; gl_Position = projectionMatrix * mv; }`,
      // Water (Eddie, Dec 15: "more realistic", keeping W2's foam and ripples). Light is soaked up with depth (Beer's
      // law): a shallow film is nearly clear and the bed shows through with a soft aqua tint and gently moving caustic
      // light, deeper water turns blue-green and hides the bed. The ripples are carried along by the current, soft on
      // still water and stronger where it runs; their flanks catch a little sky sheen and small sun glints. White water
      // where it runs fast (down a drop), and a lacy rim along the shore. No screen derivatives (no blocky pixels).
      fragmentShader: `
        uniform float uTime; uniform vec3 uTint;
        varying float vD; varying vec3 vP; varying vec2 vF; varying vec3 vV;${LAMP_GLSL}
        float wHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float wNoise(vec2 p){
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = wHash(i), b = wHash(i + vec2(1.0, 0.0)), c = wHash(i + vec2(0.0, 1.0)), d = wHash(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }
        void main(){
          float d = max(vD, 0.0);
          float sp = length(vF);
          float moving = smoothstep(0.04, 0.45, sp);
          // ripples: two copies of a soft pattern carried downstream at half the water speed, each restarting while the
          // other is at full weight (the blend keeps the contrast steady, no pulsing); over still water a slow breeze
          float t0 = fract(uTime * 0.8), t1 = fract(uTime * 0.8 + 0.5);
          float k0 = 1.0 - abs(1.0 - 2.0 * t0), k1 = 1.0 - k0, kn = inversesqrt(k0 * k0 + k1 * k1);
          vec2 carry = vF * 1.625;              // pattern units moved over one 1.25 s cycle
          vec2 p = vP.xz * 2.6 + vec2(uTime * 0.07, -uTime * 0.05) * (1.0 - moving);
          vec2 a0 = p - carry * t0, a1 = p - carry * t1 + vec2(3.7, 1.9);
          float b0 = wNoise(a0), b1 = wNoise(a1);
          float n0 = b0 * 0.65 + wNoise(a0 * 2.3 + vec2(17.0, 5.0)) * 0.35, n1 = b1 * 0.65 + wNoise(a1 * 2.3 + vec2(17.0, 5.0)) * 0.35;
          float n = 0.5 + (n0 * k0 + n1 * k1 - 0.5) * kn;
          // how far the ripples tilt toward the sun's glint (a step of the big ripples toward it): sheen and glints
          vec2 o = vec2(0.1, 0.16);
          float tilt = ((wNoise(a0 + o) - b0) * k0 + (wNoise(a1 + o) - b1) * k1) * kn;
          // colour: soaked-up light with depth
          float absorb = 1.0 - exp(-d * 9.0);
          vec3 c = mix(vec3(0.58, 0.84, 0.82), vec3(0.11, 0.4, 0.5), absorb);
          float a = mix(0.16, 0.9, absorb);
          // caustics: a soft web of light dancing on a shallow bed
          float shallow = smoothstep(0.008, 0.035, d) * (1.0 - smoothstep(0.07, 0.22, d)) * (1.0 - 0.6 * moving);
          if (shallow > 0.01) {
            vec2 q = vP.xz * 3.1 - vF * uTime * 0.5;
            float ca = wNoise(q + vec2(uTime * 0.23, uTime * 0.17)), cb = wNoise(q * 1.13 + vec2(5.2, 1.3) - vec2(uTime * 0.19, -uTime * 0.21));
            float web = 1.0 - smoothstep(0.0, 0.16, abs(ca - cb));
            c += vec3(0.2, 0.22, 0.18) * web * shallow;
            a = max(a, 0.3 * web * shallow);
          }
          // the ripples: lighter crests and darker troughs, soft on still water, stronger where it runs
          float rk = 0.35 + 0.65 * moving;
          c += vec3(0.07, 0.09, 0.09) * smoothstep(0.55, 0.85, n) * rk;
          c -= vec3(0.04, 0.04, 0.02) * (1.0 - smoothstep(0.15, 0.45, n)) * rk;
          // sky sheen on the flanks that face the sky, a shade darker on the ones turned away, and small sun glints
          c = mix(c, vec3(0.84, 0.93, 1.0), clamp(tilt * 2.2, 0.0, 0.3) * (0.4 + 0.6 * absorb));
          c *= 1.0 - clamp(-tilt * 0.8, 0.0, 0.12);
          float glint = smoothstep(0.13, 0.2, tilt * (0.8 + 0.4 * moving)) * smoothstep(0.015, 0.05, d) * 0.6;
          // white water where it runs fast (down a drop it always does), broken up by the streaks
          float foam = smoothstep(0.55, 1.5, sp);
          float fm = foam * smoothstep(0.35, 0.75, n + foam * 0.3);
          // a lacy white rim along every shore, busier where the water is running
          float edge = 1.0 - smoothstep(0.004, 0.035, vD);
          float shore = 0.0;
          if (edge > 0.0) {
            float lace = wNoise(vP.xz * 7.0 + vec2(uTime * 0.25, -uTime * 0.2)) * 0.6 + wNoise(vP.xz * 15.0 - uTime * 0.3) * 0.4;
            shore = edge * smoothstep(0.45 - 0.12 * moving, 0.66 - 0.12 * moving, lace);
          }
          float white = max(shore * 0.8, fm * 0.75);
          c = mix(c, vec3(0.96, 0.99, 1.0), white);
          c += vec3(1.0, 0.98, 0.92) * glint * (1.0 - white);
          a = max(a, max(white, glint) * 0.92);
          if (vD < 0.004) discard;
          // the machines' headlights and beacons on the water (lights.js): tinted by the water, stronger where it is deep
          vec3 lamp = lampLight(vV, viewMatrix[1].xyz);
          c += lamp * mix(vec3(0.5, 0.62, 0.62), vec3(0.3, 0.5, 0.56), absorb);
          a = max(a, min(0.6, dot(lamp, vec3(0.25)) * absorb));
          gl_FragColor = vec4(c * uTint, a);
          #include <colorspace_fragment>
        }`,
    });
    this.water = new THREE.Mesh(wgeo, wmat);
    this.water.renderOrder = 2;
    this.water.visible = false;
    this.updateAll();
  }

  // ---- marks on the sand ----
  toPx(x, z) { const s = this.sand.size; return [(x + s / 2) / s * this.marksPx, (z + s / 2) / s * this.marksPx]; }

  // one track-shoe print: a short dark bar across the track
  stamp(x, z, heading, w, l, alpha = 0.32) {
    const c = this.mctx; if (!c) return;
    this.marksLive = 150;
    const [px, py] = this.toPx(x, z);
    const k = this.marksPx / this.sand.size;
    c.save();
    c.translate(px, py);
    c.rotate(-heading);
    c.fillStyle = `rgba(120, 92, 60, ${alpha})`;
    c.fillRect(-w * k / 2, -l * k / 2, w * k, l * k);
    c.restore();
    this.ink(px, py, Math.max(w, l) * k);
    this.marksDirty++;
  }

  // a soft line, for the hand-drawn trench rim
  line(x0, z0, x1, z1, r, alpha = 0.12) {
    const c = this.mctx; if (!c) return;
    this.marksLive = 150;
    const [a, b] = this.toPx(x0, z0), [d, e] = this.toPx(x1, z1);
    c.strokeStyle = `rgba(120, 92, 60, ${alpha})`;
    c.lineWidth = r * 2 * this.marksPx / this.sand.size;
    c.lineCap = 'round';
    c.beginPath(); c.moveTo(a, b); c.lineTo(d, e); c.stroke();
    const steps = Math.ceil(Math.hypot(d - a, e - b) / INK_TILE) + 1;
    for (let t = 0; t <= steps; t++) this.ink(a + (d - a) * t / steps, b + (e - b) * t / steps, c.lineWidth);
    this.marksDirty++;
  }

  // which 32-pixel tiles of the marks canvas hold any marks: digging where there are none (most of the sand) wipes
  // nothing, so the whole 1024 x 1024 texture is not sent to the GPU again and again while a hole is dug
  ink(px, py, size) {
    const T = this.marksPx / INK_TILE, inked = this.inked || (this.inked = new Uint8Array(T * T)), r = size / 2 + 2;
    const x0 = Math.max(0, Math.floor((px - r) / INK_TILE)), x1 = Math.min(T - 1, Math.floor((px + r) / INK_TILE));
    const y0 = Math.max(0, Math.floor((py - r) / INK_TILE)), y1 = Math.min(T - 1, Math.floor((py + r) / INK_TILE));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) inked[y * T + x] = 1;
  }

  eraseCell(i, j) {
    const c = this.mctx; if (!c) return;
    const cell = this.marksPx / this.sand.n, T = this.marksPx / INK_TILE;
    const tx = Math.floor(i * cell / INK_TILE), ty = Math.floor(j * cell / INK_TILE);
    if (!this.inked || !this.inked[ty * T + tx]) return;
    c.fillStyle = '#ffffff';
    c.fillRect(i * cell - cell, j * cell - cell, cell * 3, cell * 3);
    this.marksDirty++;
  }

  clearMarks() {
    if (!this.mctx) return;
    this.mctx.fillStyle = '#ffffff'; this.mctx.fillRect(0, 0, this.marksPx, this.marksPx);
    this.prevH.fill(-1);
    if (this.inked) this.inked.fill(0);
    this.marksDirty++;
  }

  // called every frame: old marks slowly wear away, and the texture is re-sent at most ten times a second
  updateMarks(dt) {
    this.marksFade += dt;
    this.marksLive = Math.max(0, this.marksLive - dt);
    if (this.marksFade > 6 && this.mctx && this.marksLive > 0) {
      this.marksFade = 0;
      this.mctx.fillStyle = 'rgba(255,255,255,0.05)';
      this.mctx.fillRect(0, 0, this.marksPx, this.marksPx);
      this.marksDirty++;
    }
    this.marksClock += dt;
    if (this.marksDirty && this.marksClock > 0.15) { this.marks.needsUpdate = true; this.marksDirty = 0; this.marksClock = 0; return true; }
    return false;
  }

  // A dry vertex beside water carries the water's surface on under the sand (with a depth below zero), so the water's
  // edge is drawn where its surface meets the sloping sand: a smooth shoreline instead of the cells' stair steps.
  shoreVertex(k, i, j) {
    const s = this.sand, n = s.n, w = s.w, h = s.h;
    let sf = -1;
    if (i > 0 && w[k - 1] > 0.004) sf = Math.max(sf, h[k - 1] + w[k - 1]);
    if (i < n - 1 && w[k + 1] > 0.004) sf = Math.max(sf, h[k + 1] + w[k + 1]);
    if (j > 0 && w[k - n] > 0.004) sf = Math.max(sf, h[k - n] + w[k - n]);
    if (j < n - 1 && w[k + n] > 0.004) sf = Math.max(sf, h[k + n] + w[k + n]);
    if (sf < 0 || sf > h[k]) return;
    this.wpos.array[k * 3 + 1] = sf;
    this.wdep.array[k] = sf - h[k];
  }

  updateAll() {
    this.sand.dirty.fill(1);
    this.update(true);
  }

  // the sandbox's ground as laid, for how deep each spot is dug (row 45): taken again after each fresh fill (sim.js fillN)
  setRef() { if (this.ref) this.ref.set(this.sand.h); }

  // refresh only the parts of the mesh whose sand changed
  update(force = false) {
    const s = this.sand, n = s.n, nb = s.nb, B = BLOCK, M = ROUGH_REACH;
    if (this.ref && (s.fillN || 0) !== this.refN) { this.refN = s.fillN || 0; this.setRef(); force = true; }
    if (this.gmat2 && !this.bend) this.bend = new Float32Array(n * n);
    // per band of block rows, the vertex columns touched (c0 > c1: none), so only those parts of the rows go up: the
    // sand's (one cell round each block, for the normals), the dent measure's (three cells round), the water's
    const sp = this.spans || (this.spans = { c0: new Int32Array(nb), c1: new Int32Array(nb), y0: new Int32Array(nb), y1: new Int32Array(nb), v0: new Int32Array(nb), v1: new Int32Array(nb), q0: new Int32Array(nb), q1: new Int32Array(nb), r0: new Int32Array(nb), r1: new Int32Array(nb), w0: new Int32Array(nb), w1: new Int32Array(nb) });
    sp.c0.fill(n); sp.c1.fill(-1); sp.y0.fill(n); sp.y1.fill(-1); sp.v0.fill(n); sp.v1.fill(-1); sp.q0.fill(n); sp.q1.fill(-1); sp.r0.fill(n); sp.r1.fill(-1); sp.w0.fill(n); sp.w1.fill(-1);
    let anyWater = false, anySand = false;
    const wetNow = s.waterTotal > 0 || s.waterOn;
    const did = this.didB || (this.didB = new Uint8Array(nb * nb));
    for (let bj = 0; bj < nb; bj++) for (let bi = 0; bi < nb; bi++) {
      const b = bj * nb + bi;
      if (!s.dirty[b] && !force) continue;
      s.dirty[b] = 0;
      if (this.sandBlock(b, bi, bj, sp, force)) anyWater = true;
      if (!this.sbHit) continue;
      anySand = true;
      if (this.gmat2 && this.hRect[b * 4 + 1] >= 0) did[b] = 1;
    }
    // the dent measure for the elevation lines (roughFrom) reaches three cells round each changed block: worked out
    // once for each run of changed blocks along a row of blocks (side by side they share most of it), not block by block
    if (anySand && this.gmat2) this.roughRuns(did, sp);
    // the water layer only goes up while there is water to draw; rows changed while it was all dry go up when water
    // comes back (digging in a dry sandbox sends the sand alone)
    const wet = anyWater || wetNow || this.water.visible;
    const sandArrs = this.sandArrs || (this.sandArrs = this.gmat3 ? [[this.pos, 3], [this.nrm, 3], [this.col, 3], [this.gmat, 4], [this.gmat3, 4]] : [[this.pos, 3], [this.nrm, 3], [this.col, 3], [this.gmat, 4]]);
    const waterArrs = this.waterArrs || (this.waterArrs = [[this.wpos, 3], [this.wdep, 1], [this.wflow, 2]]);
    const g2Arrs = this.gmat2 ? [[this.gmat2, 4]] : null;
    if (anySand) {
      for (let bj = 0; bj < nb; bj++) {
        if (sp.c1[bj] < sp.c0[bj]) continue;
        const r0 = sp.y0[bj], r1 = sp.y1[bj];
        this.queueRows(sandArrs, r0, r1, sp.c0[bj], sp.c1[bj]);
        if (g2Arrs && sp.r1[bj] >= sp.r0[bj]) this.queueRows(g2Arrs, sp.q0[bj], sp.q1[bj], sp.r0[bj], sp.r1[bj]);
        if (wet) this.queueRows(waterArrs, r0, r1, sp.c0[bj], sp.c1[bj]);
        else { this.wStale0 = Math.min(this.wStale0, r0); this.wStale1 = Math.max(this.wStale1, r1); }
      }
      if (anyWater) this.water.visible = true;
    }
    // water that moved over unchanged sand: refresh just the water layer (cheap; the sand stays as it is)
    const wd = s.wdirty;
    let wAny = false;
    if (wd) for (let bj = 0; bj < nb; bj++) for (let bi = 0; bi < nb; bi++) {
      const b = bj * nb + bi;
      if (!wd[b]) continue;
      wd[b] = 0;
      wAny = true;
      if (this.waterBlock(b, bi, bj, sp)) anyWater = true;
    }
    if (wAny) {
      for (let bj = 0; bj < nb; bj++) if (sp.w1[bj] >= sp.w0[bj]) this.queueRows(waterArrs, sp.v0[bj], sp.v1[bj], sp.w0[bj], sp.w1[bj]);
      if (anyWater) this.water.visible = true;
    }
    // water is back after dry digging: send the rows it missed
    // (the test is written so V8 has seen every part of it each frame: as it was, it fell out of fast code every frame)
    const stale = this.wStale1 >= 0;
    if (stale && (anyWater || wetNow)) {
      for (const [a, c] of waterArrs) queueSpan(a, this.wStale0 * n * c, (this.wStale1 - this.wStale0 + 1) * n * c);
      this.wStale0 = n; this.wStale1 = -1;
    }
    if (s.waterTotal <= 0 && this.water.visible && !anySand && !wAny) {
      // nothing changed and no water left anywhere
      this.water.visible = false;
    }
    if (s.waterOn || s.waterTotal > 0) this.water.visible = true;
    if (this.wBChanged) this.wetIndex();
    return anySand || wAny;
  }

  // update() for one block whose sand changed: the mesh's rows, normals, colour inputs and water over it. Returns
  // whether any water shows there. (Its own method so V8 keeps update() in fast code: as one big loop it fell out of
  // it every frame; tools/world/draws.mjs TIME=1)
  sandBlock(b, bi, bj, sp, full) {
    const s = this.sand, n = s.n, B = BLOCK;
    const h = s.h, m = s.m, w = s.w, dx = s.dx, gmat = s.mat, ga = this.gmat.array, pk = s.pack, g2 = this.gmat2 ? this.gmat2.array : null, g3 = this.gmat3 ? this.gmat3.array : null;
    const pos = this.pos.array, nrm = this.nrm.array, col = this.col.array;
    const wpos = this.wpos.array, wdep = this.wdep.array, wflow = this.wflow.array, vx = s.vx, vz = s.vz;
    const J0 = Math.max(0, bj * B - 1), J1 = Math.min(n - 1, (bj + 1) * B);
    const I0 = Math.max(0, bi * B - 1), I1 = Math.min(n - 1, (bi + 1) * B);
    const lh = this.lastH || (this.lastH = new Float32Array(n * n)), lw = this.lastW || (this.lastW = new Float32Array(n * n));
    const lm = this.lastMat || (this.lastMat = new Uint8Array(n * n));
    const bi0 = bi * B, bi1 = bi0 + B - 1, bj0 = bj * B, bj1 = bj0 + B - 1;
    let i0 = I0, i1 = I1, j0 = J0, j1 = J1;
    let bw = 0;   // any water drawn in this block or the cells round it (the water's index, see wetIndex)
    if (!full) {
      // row 76: only the cells that changed since this block was last drawn, and the ones round them (their normals and
      // shore lean on their neighbours), are written and sent. A block is often marked when nothing in it moved, and a
      // dig changes a few dozen of its cells, not all 324. A cell's own colour inputs are read back from the mesh's
      // arrays (moisture, packing, kind of ground, the water's flow); height and water depth, which its neighbours'
      // normals and shore lean on, from copies only the block owning the cell keeps (lastH, lastW), since the block
      // beside it may already have redrawn it as part of its ring without redrawing its neighbours on this side
      const prevH = this.prevH, P = WATER_PACE;
      let x0 = n, x1 = -1, y0 = n, y1 = -1, hx0 = n, hx1 = -1, hy0 = n, hy1 = -1;
      for (let j = J0; j <= J1; j++) for (let i = I0, k = j * n + I0; i <= I1; i++, k++) {
        const wk = w[k], hk = h[k];
        if (wk > 0.004) bw = 1;
        let hc = pos[k * 3 + 1] !== hk, wc = false;
        if (i >= bi0 && i <= bi1 && j >= bj0 && j <= bj1) {
          if (lh[k] !== hk) { lh[k] = hk; hc = true; }
          if (lw[k] !== wk) { lw[k] = wk; wc = true; }
        }
        if (hc) { if (i < hx0) hx0 = i; if (i > hx1) hx1 = i; if (j < hy0) hy0 = j; if (j > hy1) hy1 = j; }
        const c = hc || wc || col[k * 3] !== m[k] || gmat[k] !== lm[k] || (pk && ga[k * 4 + 3] !== pk[k])
          || (vx && (wflow[k * 2] !== Math.fround(vx[k] * P) || wflow[k * 2 + 1] !== Math.fround(vz[k] * P)));
        if (c) {
          if (prevH[k] < 0) prevH[k] = hk;
          if (i < x0) x0 = i; if (i > x1) x1 = i; if (j < y0) y0 = j; if (j > y1) y1 = j;
        }
      }
      if (this.wB[b] !== bw) { this.wB[b] = bw; this.wBChanged = true; }
      const hr = this.hRect; hr[b * 4] = hx0; hr[b * 4 + 1] = hx1; hr[b * 4 + 2] = hy0; hr[b * 4 + 3] = hy1;
      this.sbHit = x1 >= 0;
      if (x1 < 0) return bw;
      i0 = Math.max(I0, x0 - 1); i1 = Math.min(I1, x1 + 1); j0 = Math.max(J0, y0 - 1); j1 = Math.min(J1, y1 + 1);
    } else { const hr = this.hRect; hr[b * 4] = I0; hr[b * 4 + 1] = I1; hr[b * 4 + 2] = J0; hr[b * 4 + 3] = J1; }
    this.sbHit = true;
    if (i0 < sp.c0[bj]) sp.c0[bj] = i0; if (i1 > sp.c1[bj]) sp.c1[bj] = i1;
    if (j0 < sp.y0[bj]) sp.y0[bj] = j0; if (j1 > sp.y1[bj]) sp.y1[bj] = j1;
    let bw2 = 0;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const k = j * n + i;
      const hk = h[k];
      lm[k] = gmat[k];
      if (full) { lh[k] = hk; lw[k] = w[k]; }
      pos[k * 3 + 1] = hk;
      const ph = this.prevH[k];
      if (ph >= 0 && Math.abs(hk - ph) > 0.035) { this.eraseCell(i, j); this.prevH[k] = hk; }
      else if (ph < 0) this.prevH[k] = hk;
      const hl = h[i > 0 ? k - 1 : k], hr = h[i < n - 1 ? k + 1 : k];
      const hd = h[j > 0 ? k - n : k], hu = h[j < n - 1 ? k + n : k];
      let nx = (hl - hr), ny = 2 * dx, nz = (hd - hu);
      const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
      nrm[k * 3] = nx / l; nrm[k * 3 + 1] = ny / l; nrm[k * 3 + 2] = nz / l;
      // colour inputs for the shader (see groundColour): moisture, how much the blue floor shows (dug to the bottom),
      // the fixed grain; and which kind of ground this vertex is. The shader turns these into the colour, and the
      // kinds blend smoothly across the cells where they meet.
      col[k * 3] = m[k];
      col[k * 3 + 1] = hk < 0.06 ? 1 - hk / 0.06 : 0;
      col[k * 3 + 2] = this.grain[k];
      const q = gmat[k], k4 = k * 4;
      ga[k4] = q === 1 ? 255 : 0; ga[k4 + 1] = q === 2 ? 255 : 0; ga[k4 + 2] = q === 3 ? 255 : 0; ga[k4 + 3] = pk ? pk[k] : 128;
      if (g2) { g2[k4 + 2] = q === 6 ? 255 : 0; g2[k4 + 3] = q === 9 ? 255 : 0; g2[k4 + 1] = digByte(this.ref[k] - hk); }   // (9: asphalt, row 81)
      if (g3) { g3[k4] = q === 10 ? 255 : 0; }
      const wk = w[k];
      // hide dry vertices just under the sand so the water edge meets the sand cleanly
      wpos[k * 3 + 1] = wk > 0.004 ? hk + wk : hk - 0.03;
      wdep[k] = wk;
      if (wk <= 0.004) this.shoreVertex(k, i, j);
      if (vx) { wflow[k * 2] = vx[k] * WATER_PACE; wflow[k * 2 + 1] = vz[k] * WATER_PACE; }
      if (wk > 0.004) bw2 = 1;
    }
    if (!full) return bw;
    if (this.wB[b] !== bw2) { this.wB[b] = bw2; this.wBChanged = true; }
    return bw2;
  }

  // the dent measure (roughFrom, into gmat2's first byte) three cells round each run of changed blocks (did: the blocks
  // sandBlock just did; cleared here) along each row of blocks
  roughRuns(did, sp) {
    const s = this.sand, n = s.n, nb = s.nb, B = BLOCK, M = ROUGH_REACH, h = s.h, bend = this.bend, g2 = this.gmat2.array, hr = this.hRect;
    for (let bj = 0; bj < nb; bj++) {
      for (let bi = 0; bi < nb; bi++) {
        if (!did[bj * nb + bi]) continue;
        let be = bi;
        while (be + 1 < nb && did[bj * nb + be + 1]) be++;
        // row 76: only as far as the dent measure reaches (M cells) round the cells whose height changed
        let x0 = n, x1 = -1, y0 = n, y1 = -1;
        for (let q = bi; q <= be; q++) {
          const b = bj * nb + q; did[b] = 0;
          if (hr[b * 4] < x0) x0 = hr[b * 4]; if (hr[b * 4 + 1] > x1) x1 = hr[b * 4 + 1];
          if (hr[b * 4 + 2] < y0) y0 = hr[b * 4 + 2]; if (hr[b * 4 + 3] > y1) y1 = hr[b * 4 + 3];
        }
        const I0 = Math.max(0, x0 - M), I1 = Math.min(n - 1, x1 + M), J0 = Math.max(0, y0 - M), J1 = Math.min(n - 1, y1 + M);
        bendField(h, n, I0 - 1, I1 + 1, J0 - 1, J1 + 1, bend);
        for (let j = J0; j <= J1; j++) for (let i = I0, k = j * n + I0; i <= I1; i++, k++) g2[k * 4] = roughFrom(bend, n, i, j);
        if (I0 < sp.r0[bj]) sp.r0[bj] = I0; if (I1 > sp.r1[bj]) sp.r1[bj] = I1;
        if (J0 < sp.q0[bj]) sp.q0[bj] = J0; if (J1 > sp.q1[bj]) sp.q1[bj] = J1;
        bi = be;
      }
    }
  }


  // update() for one block whose water alone moved: the water layer over unchanged sand. Returns whether any water
  // shows there.
  waterBlock(b, bi, bj, sp) {
    const s = this.sand, n = s.n, B = BLOCK;
    const h = s.h, w = s.w, wpos = this.wpos.array, wdep = this.wdep.array, wflow = this.wflow.array, vx = s.vx, vz = s.vz, lw = this.lastW;
    const J0 = Math.max(0, bj * B - 1), J1 = Math.min(n - 1, (bj + 1) * B);
    const I0 = Math.max(0, bi * B - 1), I1 = Math.min(n - 1, (bi + 1) * B);
    const bi0 = bi * B, bi1 = bi0 + B - 1, bj0 = bj * B, bj1 = bj0 + B - 1, P = WATER_PACE;
    // row 76: as sandBlock, only the cells whose water changed and the ones round them (the shore leans on them). Water
    // depth is checked against the copy the block owning the cell keeps (lastW), the flow against what was drawn
    let bw = 0, x0 = n, x1 = -1, y0 = n, y1 = -1;
    for (let j = J0; j <= J1; j++) for (let i = I0, k = j * n + I0; i <= I1; i++, k++) {
      const wk = w[k];
      if (wk > 0.004) bw = 1;
      let c = wflow[k * 2] !== Math.fround(vx[k] * P) || wflow[k * 2 + 1] !== Math.fround(vz[k] * P);
      if (lw === null) c = true;
      else if (i >= bi0 && i <= bi1 && j >= bj0 && j <= bj1 && lw[k] !== wk) { lw[k] = wk; c = true; }
      if (c) { if (i < x0) x0 = i; if (i > x1) x1 = i; if (j < y0) y0 = j; if (j > y1) y1 = j; }
    }
    if (this.wB[b] !== bw) { this.wB[b] = bw; this.wBChanged = true; }
    if (x1 < 0) return bw;
    const i0 = Math.max(I0, x0 - 1), i1 = Math.min(I1, x1 + 1), j0 = Math.max(J0, y0 - 1), j1 = Math.min(J1, y1 + 1);
    if (i0 < sp.w0[bj]) sp.w0[bj] = i0; if (i1 > sp.w1[bj]) sp.w1[bj] = i1;
    if (j0 < sp.v0[bj]) sp.v0[bj] = j0; if (j1 > sp.v1[bj]) sp.v1[bj] = j1;
    for (let j = j0; j <= j1; j++) for (let i = i0, k = j * n + i0; i <= i1; i++, k++) {
      const wk = w[k];
      wpos[k * 3 + 1] = wk > 0.004 ? h[k] + wk : h[k] - 0.03;
      wdep[k] = wk;
      if (wk <= 0.004) this.shoreVertex(k, i, j);
      wflow[k * 2] = vx[k] * WATER_PACE; wflow[k * 2 + 1] = vz[k] * WATER_PACE;
    }
    return bw;
  }

  // the water's index: the full grid's quads for every block that holds water or touches one that does (a block's flag
  // also counts the cells round it, so water just over its edge and the shore lifted beside it are always covered)
  wetIndex() {
    this.wBChanged = false;
    const s = this.sand, n = s.n, nb = s.nb, B = BLOCK, q = n - 1, wB = this.wB, on = this.wBOn, src = this.qidx, dst = this.widx.array;
    let same = true;
    for (let bj = 0; bj < nb; bj++) for (let bi = 0; bi < nb; bi++) {
      let v = 0;
      for (let y = bj > 0 ? bj - 1 : 0, y1 = bj < nb - 1 ? bj + 1 : bj; y <= y1 && !v; y++)
        for (let x = bi > 0 ? bi - 1 : 0, x1 = bi < nb - 1 ? bi + 1 : bi; x <= x1; x++) if (wB[y * nb + x]) { v = 1; break; }
      const b = bj * nb + bi;
      if (on[b] !== v) { on[b] = v; same = false; }
    }
    if (same) return;
    let o = 0;
    for (let bj = 0; bj < nb; bj++) {
      const r0 = bj * B, r1 = Math.min(q, r0 + B);
      for (let bi = 0; bi < nb; bi++) {
        if (!on[bj * nb + bi]) continue;
        const c0 = bi * B, c1 = Math.min(q, c0 + B);
        if (c1 <= c0) continue;
        for (let r = r0; r < r1; r++) { const a = (r * q + c0) * 6, e = (r * q + c1) * 6; dst.set(src.subarray(a, e), o); o += e - a; }
      }
    }
    this.widx.clearUpdateRanges(); this.widx.addUpdateRange(0, o); this.widx.needsUpdate = true;
    this.water.geometry.setDrawRange(0, o);
  }

  // queue rows r0..r1 of the given attributes for the GPU: just columns i0..i1 of each row (a shovel dab sends a few
  // thousand vertices, not whole 512-vertex rows), or the whole rows in one go, whichever costs less. Each separate
  // piece is a call into WebGL that costs about as much as sending CALL_BYTES more (with many machines busy the pieces
  // ran to well over a thousand calls a frame), so the slim attributes (one byte or one float a vertex) go up as whole
  // rows, and the fat ones (three floats) row by row only while the changed columns are a small part of the row.
  queueRows(arrs, r0, r1, i0, i1) {
    const n = this.sand.n, wide = i1 - i0 + 1, rows = r1 - r0 + 1;
    for (const [a, c] of arrs) {
      const bpv = c * a.array.BYTES_PER_ELEMENT;
      if (CALL_BYTES + rows * n * bpv <= rows * (CALL_BYTES + wide * bpv)) queueSpan(a, r0 * n * c, rows * n * c);
      else for (let r = r0; r <= r1; r++) queueSpan(a, (r * n + i0) * c, wide * c);
    }
  }
}

// one more call to send a piece of a vertex buffer costs about as much as sending this many more bytes in a call
// already made (measured in Chrome: about a microsecond a call, a quarter of a millisecond a megabyte)
const CALL_BYTES = 4096;

// Row 45: how deep a spot is dug, as a byte for the shader (DIG_BYTE a world unit, so up to about 4 units); the
// preserve's window and far ground use the same for how much loose ground is left over the rock
export const DIG_BYTE = 64;
export function digByte(d) { return d <= 0 ? 0 : d >= 255 / DIG_BYTE ? 255 : (d * DIG_BYTE + 0.5) | 0; }

// the marks canvas's tiles (pixels) for knowing where there are marks to wipe
const INK_TILE = 32;

// how far (cells) a change of the sand reaches into the vertex data: the dent measure below looks three cells round
const ROUGH_REACH = 3;

// How dented the ground is round each cell, for the elevation lines. bendField: the sand's bend over two cells (its
// height against the four cells two away) for cells i0..i1, j0..j1 (clamped to the grid), into out. roughFrom: the
// largest bend of a cell and its four neighbours as a byte, 0 on smooth ground up to 255 at a dent's rim (a bend of
// 0.03). Smooth fresh sand stays under about 0.005 (99 in 100 spots); a shovel dab reads 0.03 to 0.06 for six cells
// round it, so the lines step aside there instead of tracing it as a stack of rings. roughByte: both for one cell.
export function bendField(h, n, i0, i1, j0, j1, out) {
  const L = n - 1;
  if (i0 < 0) i0 = 0; if (j0 < 0) j0 = 0; if (i1 > L) i1 = L; if (j1 > L) j1 = L;
  for (let j = j0; j <= j1; j++) {
    const row = j * n, up = (j > 1 ? j - 2 : 0) * n, dn = (j < L - 1 ? j + 2 : L) * n;
    for (let i = i0; i <= i1; i++) {
      const b = h[row + i] - 0.25 * (h[row + (i > 1 ? i - 2 : 0)] + h[row + (i < L - 1 ? i + 2 : L)] + h[up + i] + h[dn + i]);
      out[row + i] = b < 0 ? -b : b;
    }
  }
}
export function roughFrom(bend, n, i, j) {
  const L = n - 1, k = j * n + i;
  let r = bend[k];
  if (i > 0 && bend[k - 1] > r) r = bend[k - 1];
  if (i < L && bend[k + 1] > r) r = bend[k + 1];
  if (j > 0 && bend[k - n] > r) r = bend[k - n];
  if (j < L && bend[k + n] > r) r = bend[k + n];
  return r >= 0.03 ? 255 : (r * 8500) | 0;
}
const _bend1 = { n: 0, a: null };
export function roughByte(h, n, i, j) {
  if (_bend1.n !== n) { _bend1.n = n; _bend1.a = new Float32Array(n * n); }
  bendField(h, n, i - 1, i + 1, j - 1, j + 1, _bend1.a);
  return roughFrom(_bend1.a, n, i, j);
}

// add a range to an attribute's GPU upload; if ranges pile up (frames that were not drawn), send it all instead
function queueSpan(a, start, count) {
  if (a.updateRanges.length > 600) { a.clearUpdateRanges(); a.addUpdateRange(0, a.array.length); a.needsUpdate = true; a.allQueued = true; return; }
  if (a.allQueued && a.updateRanges.length === 1 && a.updateRanges[0].count === a.array.length) { a.needsUpdate = true; return; }
  a.allQueued = false;
  a.addUpdateRange(start, count);
  a.needsUpdate = true;
}
