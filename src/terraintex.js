// Lazy-baked mipmapped procedural PBR-grade DataTextures for terrain & water.
// Computed once on CPU on first request (~40-60 ms total) so fragment shaders never run
// per-pixel Voronoi or multi-octave noise loops on mobile/iPad WebGL2 GPUs.
import * as THREE from 'three';

let GRAVEL_TEX = null;
let ROCK_TEX = null;
let SOIL_TEX = null;
let MACRO_TEX = null;
let WATER_TEX = null;

const clampU8 = (v) => (v <= 0 ? 0 : v >= 255 ? 255 : v | 0);
const clamp01 = (v) => (v <= 0 ? 0 : v >= 1 ? 1 : v);
const ss = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

function wrapHash(ix, iy, p, seed) {
  let x = ix % p; if (x < 0) x += p;
  let y = iy % p; if (y < 0) y += p;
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

// Reusable 4-float output buffer for voronoiPeriodic: [edgeDist, cellId, d1Sqrt, facetTilt]
const _v0 = new Float64Array(4);
const _v1 = new Float64Array(4);
const _v2 = new Float64Array(4);

function voronoiPeriodic(px, py, G, seed, jitter, out) {
  const nx = Math.floor(px), ny = Math.floor(py);
  const fx = px - nx, fy = py - ny;
  let d1 = 9, d2 = 9, bx = 0, by = 0, brx = 0, bry = 0;
  for (let j = -1; j <= 1; j++) {
    const iy = ny + j;
    for (let i = -1; i <= 1; i++) {
      const ix = nx + i;
      const ox = 0.5 + jitter * (wrapHash(ix, iy, G, seed) - 0.5);
      const oy = 0.5 + jitter * (wrapHash(ix, iy, G, seed + 53) - 0.5);
      const rx = i + ox - fx, ry = j + oy - fy;
      const d = rx * rx + ry * ry;
      if (d < d1) {
        d2 = d1; d1 = d; bx = ix; by = iy; brx = rx; bry = ry;
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  const s1 = Math.sqrt(d1), s2 = Math.sqrt(d2);
  const id = wrapHash(bx, by, G, seed + 97);
  const a1 = wrapHash(bx, by, G, seed + 193) * 6.2831853;
  out[0] = s2 - s1;
  out[1] = id;
  out[2] = s1;
  out[3] = brx * Math.cos(a1) + bry * Math.sin(a1);
}

function makeDataTex(data, size) {
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.colorSpace = THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

function writeSobel(H, N, out, gain, ch0, ch1) {
  const mask = N - 1;
  for (let y = 0; y < N; y++) {
    const ym = ((y - 1) & mask) * N, yr = y * N, yp = ((y + 1) & mask) * N;
    for (let x = 0; x < N; x++) {
      const xm = (x - 1) & mask, xp = (x + 1) & mask;
      const sx = (H[ym + xp] + 2 * H[yr + xp] + H[yp + xp]) - (H[ym + xm] + 2 * H[yr + xm] + H[yp + xm]);
      const sz = (H[yp + xm] + 2 * H[yp + x] + H[yp + xp]) - (H[ym + xm] + 2 * H[ym + x] + H[ym + xp]);
      const k4 = (yr + x) * 4;
      out[k4 + ch0] = clampU8(128 + sx * 0.25 * gain);
      out[k4 + ch1] = clampU8(128 + sz * 0.25 * gain);
    }
  }
}

// 1. Gravel (512x512): 3 overlapping angular periodic Voronoi crushed-stone octaves
// (14-cell cobbles, 28-cell crushed stone, 56-cell basalt/limestone chips),
// R: strong inter-stone cavity AO (0.18..1.0), G: mineral ID, B,A: Sobel normal slopes.
export function getGravelTex() {
  if (GRAVEL_TEX) return GRAVEL_TEX;
  const N = 512, total = N * N;
  const gh = new Float32Array(total);
  const out = new Uint8Array(total * 4);
  for (let y = 0; y < N; y++) {
    const v = y / N;
    for (let x = 0; x < N; x++) {
      const u = x / N, k = y * N + x;
      const wu = u + 0.016 * (tileNoise(u, v, 7, 13) - 0.5);
      const wv = v + 0.016 * (tileNoise(u, v, 7, 41) - 0.5);
      voronoiPeriodic(wu * 14, wv * 14, 14, 31, 0.78, _v0);
      voronoiPeriodic(wu * 28 + 0.37, wv * 28 + 0.71, 28, 89, 0.80, _v1);
      voronoiPeriodic(u * 56 + 0.19, v * 56 + 0.63, 56, 173, 0.82, _v2);

      // Coarse 14-cell cobbles dominate where edge is clear & cell selected; medium & fine fill interstices
      const cMask = ss(0.035, 0.15, _v0[0]) * ss(0.26, 0.44, _v0[1]);
      const mMask = ss(0.025, 0.12, _v1[0]) * ss(0.18, 0.34, _v1[1]);

      const hCoarse = ss(0.0, 0.14, _v0[0]) * (0.68 + 0.22 * _v0[1] + 0.26 * _v0[3]);
      const hMed = ss(0.0, 0.13, _v1[0]) * (0.56 + 0.24 * _v1[1] + 0.22 * _v1[3]);
      const hFine = ss(0.0, 0.14, _v2[0]) * (0.38 + 0.26 * _v2[1] + 0.18 * _v2[3]);

      let h = hFine;
      h = h + (Math.max(h, hMed) - h) * mMask;
      h = h + (Math.max(h, hCoarse) - h) * cMask;
      // Subtle surface micro-fracture on facets
      const chip = tileNoise(u, v, 64, 211) * 0.08 + wrapHash(x, y, N, 251) * 0.03;
      const edge = cMask > 0.5 ? _v0[0] : mMask > 0.5 ? _v1[0] : _v2[0];
      const crev = ss(0.0, 0.11, edge);
      const stId = cMask > 0.5 ? _v0[1] : mMask > 0.5 ? _v1[1] : _v2[1];
      const facetH = clamp01(h * (0.88 + 0.18 * crev) + chip * crev);
      gh[k] = facetH;

      // Strong inter-stone cavity AO: 0.18 in crevices up to 1.0 on raised stone facets
      const ao = clamp01(0.18 + 0.82 * Math.pow(crev, 0.72) * (0.62 + 0.38 * facetH));
      out[k * 4] = clampU8(ao * 255);
      out[k * 4 + 1] = clampU8(stId * 255);
    }
  }
  writeSobel(gh, N, out, 860, 2, 3);
  GRAVEL_TEX = makeDataTex(out, N);
  return GRAVEL_TEX;
}

// 2. Rock (512x512): angular cleaved Voronoi fractures + warped horizontal sedimentary strata ledges
// + deep dark fissure cracks. R: high-relief height/AO (0.15..1.0), G: block/strata mineral ID, B,A: chiseled normal slopes.
export function getRockTex() {
  if (ROCK_TEX) return ROCK_TEX;
  const N = 512, total = N * N;
  const rh = new Float32Array(total);
  const out = new Uint8Array(total * 4);
  for (let y = 0; y < N; y++) {
    const v = y / N;
    for (let x = 0; x < N; x++) {
      const u = x / N, k = y * N + x;
      const warpU = 0.032 * (tileNoise(u, v, 4, 19) - 0.5) + 0.014 * (tileNoise(u, v, 12, 47) - 0.5);
      const warpV = 0.028 * (tileNoise(u, v, 4, 71) - 0.5) + 0.012 * (tileNoise(u, v, 12, 103) - 0.5);
      // Angular cleaved fractures (8x8 primary blocks, 16x16 secondary splinters)
      voronoiPeriodic((u + warpU) * 8, (v + warpV) * 8, 8, 61, 0.84, _v0);
      voronoiPeriodic((u - warpU * 0.6) * 16 + 0.29, (v + warpV * 0.8) * 16 + 0.51, 16, 131, 0.80, _v1);

      // Warped horizontal sedimentary strata ledges along v (vertical axis in triplanar XY/ZY)
      const strataWarp = 0.08 * (tileNoise(u, v, 4, 157) - 0.5) + 0.03 * (tileNoise(u, v, 16, 191) - 0.5);
      const sy = (v + strataWarp) * 10.0;
      const sLayer = Math.floor(sy);
      const sPhase = sy - sLayer;
      // Stepped ledge: sharp dark undercut at bottom (0..0.14), chiseled terrace face above
      const ledgeStep = ss(0.02, 0.16, sPhase) * (1.0 - 0.28 * sPhase);
      const strataId = wrapHash(sLayer, 3, 64, 223);

      // Deep dark fissure cracks along primary & secondary cleavage seams
      const fissure1 = ss(0.0, 0.065, _v0[0]);
      const fissure2 = 0.35 + 0.65 * ss(0.0, 0.045, _v1[0]);
      const fissure = fissure1 * fissure2;

      const microGrain = tileNoise(u, v, 32, 263) * 0.10 + tileNoise(u, v, 64, 293) * 0.06;
      const blockBody = clamp01(0.45 + 0.22 * _v0[1] + 0.32 * _v0[3] + 0.16 * _v1[3]);
      const relief = clamp01(fissure * (0.52 * blockBody + 0.36 * ledgeStep + 0.12) + microGrain * fissure);
      rh[k] = relief;

      const ao = clamp01(0.15 + 0.85 * Math.pow(fissure, 0.85) * (0.45 + 0.55 * relief));
      const toneId = clamp01(0.58 * _v0[1] + 0.28 * strataId + 0.14 * _v1[1]);
      out[k * 4] = clampU8(ao * 255);
      out[k * 4 + 1] = clampU8(toneId * 255);
    }
  }
  writeSobel(rh, N, out, 940, 2, 3);
  ROCK_TEX = makeDataTex(out, N);
  return ROCK_TEX;
}

// 3. Soil (512x512): multi-scale crumbly organic earth clods + fine quartz sand grain
// + subtle non-periodic ripple relief. R: clod/relief height & AO, G: fine sand/grass fiber, B,A: micro-relief normal slopes.
export function getSoilTex() {
  if (SOIL_TEX) return SOIL_TEX;
  const N = 512, total = N * N;
  const sh = new Float32Array(total);
  const out = new Uint8Array(total * 4);
  for (let y = 0; y < N; y++) {
    const v = y / N;
    for (let x = 0; x < N; x++) {
      const u = x / N, k = y * N + x;
      const wu = u + 0.025 * (tileNoise(u, v, 6, 23) - 0.5);
      const wv = v + 0.025 * (tileNoise(u, v, 6, 59) - 0.5);
      // Crumbly organic earth clods (two warped Voronoi scales + organic fBm)
      voronoiPeriodic(wu * 12, wv * 12, 12, 43, 0.85, _v0);
      voronoiPeriodic(wu * 24 + 0.41, wv * 24 + 0.17, 24, 107, 0.85, _v1);

      const clod1 = ss(0.0, 0.22, _v0[0]) * (0.55 + 0.25 * _v0[1] + 0.25 * _v0[3]);
      const clod2 = ss(0.0, 0.20, _v1[0]) * (0.50 + 0.30 * _v1[1] + 0.20 * _v1[3]);
      const organic = 0.55 * tileNoise(u, v, 16, 139) + 0.30 * tileNoise(u, v, 32, 179) + 0.15 * tileNoise(u, v, 64, 227);

      // Subtle non-periodic wind/water ripple relief (warped multi-directional, no parallel 1D stripes)
      const rw = tileNoise(u, v, 4, 271) * 1.4 + tileNoise(u, v, 8, 307) * 0.6;
      const ripA = Math.sin((u * 5.0 + v * 3.0 + rw) * 6.2831853) * 0.5 + 0.5;
      const ripB = Math.sin((u * 3.0 - v * 6.0 + rw * 0.8) * 6.2831853) * 0.5 + 0.5;
      const ripple = 0.55 * ripA + 0.45 * ripB;

      // Fine quartz sand grain + grass fiber texture
      const fineGrain = 0.48 * tileNoise(u, v, 64, 331) + 0.32 * tileNoise(u, v, 128, 367) + 0.20 * wrapHash(x, y, N, 401);
      const fiber = 0.5 * tileNoise(u * 2.0, v * 0.5, 32, 433) + 0.5 * fineGrain;

      const relief = clamp01(0.42 * clod1 + 0.24 * clod2 + 0.24 * organic + 0.10 * ripple);
      sh[k] = clamp01(0.76 * relief + 0.24 * fineGrain);

      const clodAO = clamp01(0.24 + 0.76 * relief);
      const grainOut = clamp01(0.65 * fineGrain + 0.35 * fiber);
      out[k * 4] = clampU8(clodAO * 255);
      out[k * 4 + 1] = clampU8(grainOut * 255);
    }
  }
  writeSobel(sh, N, out, 640, 2, 3);
  SOIL_TEX = makeDataTex(out, N);
  return SOIL_TEX;
}

// 4. Macro (256x256): R: non-repeating broad color/moisture mottle, G: organic domain-warp border field,
// B: dry clay desiccation crack web, A: mineral mica sparkle.
export function getMacroTex() {
  if (MACRO_TEX) return MACRO_TEX;
  const N = 256, total = N * N;
  const out = new Uint8Array(total * 4);
  for (let y = 0; y < N; y++) {
    const v = y / N;
    for (let x = 0; x < N; x++) {
      const u = x / N, k = y * N + x;
      const mottle = 0.44 * tileNoise(u, v, 2, 11) + 0.30 * tileNoise(u, v, 4, 37)
                   + 0.17 * tileNoise(u, v, 8, 73) + 0.09 * tileNoise(u, v, 16, 113);
      const warp = 0.46 * tileNoise(u, v, 3, 149) + 0.34 * tileNoise(u, v, 6, 181)
                 + 0.20 * tileNoise(u, v, 12, 211);

      // Dry clay desiccation crack web: domain-warped Voronoi plates (1.0 on plate, 0.0 in crack)
      const cu = u + 0.035 * (tileNoise(u, v, 4, 241) - 0.5);
      const cv = v + 0.035 * (tileNoise(u, v, 4, 277) - 0.5);
      voronoiPeriodic(cu * 10, cv * 10, 10, 313, 0.78, _v0);
      voronoiPeriodic(cu * 20 + 0.33, cv * 20 + 0.61, 20, 353, 0.80, _v1);
      const plate1 = ss(0.0, 0.055, _v0[0]);
      const plate2 = 0.45 + 0.55 * ss(0.0, 0.04, _v1[0]);
      const crackWeb = clamp01(plate1 * plate2);

      // Mineral mica sparkle: sparse high-contrast crystalline glints
      const h1 = wrapHash(x, y, N, 397);
      const h2 = wrapHash(x >> 1, y >> 1, N >> 1, 419);
      const mica = h1 > 0.94 ? clamp01((h1 - 0.94) / 0.06) : h2 * 0.28;

      out[k * 4] = clampU8(mottle * 255);
      out[k * 4 + 1] = clampU8(warp * 255);
      out[k * 4 + 2] = clampU8(crackWeb * 255);
      out[k * 4 + 3] = clampU8(mica * 255);
    }
  }
  MACRO_TEX = makeDataTex(out, N);
  return MACRO_TEX;
}

// 5. Water (256x256): R,G: capillary/gravity wave normal slopes centered at 128,
// B: wave crest height, A: sharp refractive periodic Voronoi underwater caustics network.
export function getWaterTex() {
  if (WATER_TEX) return WATER_TEX;
  const N = 256, total = N * N;
  const wh = new Float32Array(total);
  const out = new Uint8Array(total * 4);
  for (let y = 0; y < N; y++) {
    const v = y / N;
    for (let x = 0; x < N; x++) {
      const u = x / N, k = y * N + x;
      // Multi-octave gravity & capillary waves
      const gWave = 0.42 * tileNoise(u, v, 4, 17) + 0.30 * tileNoise(u, v, 8, 53);
      const cWave = 0.18 * tileNoise(u, v, 16, 97) + 0.10 * tileNoise(u, v, 32, 137);
      const dirCap = 0.06 * Math.sin((u * 8.0 + v * 5.0 + tileNoise(u, v, 4, 163)) * 6.2831853);
      const h = clamp01(gWave + cWave + dirCap);
      wh[k] = h;
      out[k * 4 + 2] = clampU8(h * 255);

      // Sharp refractive periodic Voronoi underwater caustics network
      const wu = u + 0.025 * (tileNoise(u, v, 4, 199) - 0.5);
      const wv = v + 0.025 * (tileNoise(u, v, 4, 233) - 0.5);
      voronoiPeriodic(wu * 6, wv * 6, 6, 269, 0.80, _v0);
      voronoiPeriodic(wu * 10 + 0.43, wv * 10 + 0.27, 10, 311, 0.82, _v1);
      const c0 = Math.pow(1.0 - ss(0.0, 0.13, _v0[0]), 2.6);
      const c1 = Math.pow(1.0 - ss(0.0, 0.14, _v1[0]), 2.4);
      const caustic = clamp01(c0 * 0.72 + c1 * 0.52 + c0 * c1 * 0.45);
      out[k * 4 + 3] = clampU8(caustic * 255);
    }
  }
  writeSobel(wh, N, out, 680, 0, 1);
  WATER_TEX = makeDataTex(out, N);
  return WATER_TEX;
}
