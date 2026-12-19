// The Nature Preserve's plants and stones: pines and leafy trees in the forest, big trees in the jungle, snowy pines on
// the mountain, palms on the beach, cacti in the desert, reeds in the swamp and along the water, flowers and pebbles in
// the meadow, boulders in the canyon and on the mountain. Toy style: a few low-poly pieces, flat toon colours and a
// bold outline.
//
// Cheap, for a 2019 iPad: every kind is one InstancedMesh whose geometry holds the model and its outline (a copy
// pushed out along smoothed normals and turned inside out, drawn in ink by the same material), so one draw call a kind.
// The instances are sorted by chunk; only the chunks round what is on screen are copied into the instance buffer, so
// nothing far off screen is drawn. Zoomed out, the small kinds go and the big ones swap to a plainer model with no
// outline that shares the same instance buffer.
//
// Stage 3 (fell.js knocks them down): every kind keeps its list of instances (items: x, z, y, y0, s, yaw, chunk,
// alive), and remove(kind, i) takes one away. A plant whose ground is dug out from under it (or piled over a small one)
// is reported to onGround(kind, i, how) while resit runs: 'under' (dug away) or 'over' (buried).
//
// API: new Flora(store, sand)   .group (add to the scene)   .update(view {x, z, r}, span) -> true when it redrew
//      .resit()  sits the plants in the sim window back on its ground (after digging)   .stats   .remove(kind, i)
//      .revive()  every plant back as the world made it   .kinds[name].mesh.geometry (fell.js draws a falling tree with it)
import * as THREE from 'three';
import { toon, OUTLINE_COLOR } from './toon.js';
import { B, G, hash2, vnoise, smooth } from './biomes.js';
import { basin, CHUNK, NCX, NCZ, MAP_X0, MAP_Z0, MAP_X1, MAP_Z1, YARD, WATER } from './chunks.js';
import { season } from './season.js';

// Row 55: the plants follow the season, picked once at load (season.js; summer is the look they always had). Winter:
// the leafy trees stand bare with snow along their branches, the pines on snowy ground carry snow, the bushes are
// snow-capped and there are no flowers on the snow (the jungle, the desert and the beach have no winter: chunks.js
// lays no snow there, and their plants stay as they are). Autumn: the leafy trees turn gold, orange and red, the bushes
// rust, the flowers thin out. Spring: fresh green with blossom, and many more flowers in the meadow.
const SEASON = season.now;
const SNOW = 0xf3f7fb;   // the snow skin's colour (materials.js)

const TAU = Math.PI * 2;
const SMALL_SPAN = 64;     // zoomed out wider than this, the small kinds hide
const LOD_SPAN = 72;       // and the big kinds swap to their plain model
const SINK = 0.08;         // how far a plant sits into the ground (so it never floats on a slope)

// ------------------------------------------------------------------ material
const VERT_PARS = 'attribute vec3 oNormal;\nattribute float aHull;\nvarying float vHull;\n';
const FRAG_PARS = 'varying float vHull;\nuniform vec3 uInk;\n';
let MAT = null;
export function material() {
  if (MAT) return MAT;
  const m = new THREE.MeshLambertMaterial({vertexColors:true});
  const ink = new THREE.Color(OUTLINE_COLOR);
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uInk = { value: ink };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + VERT_PARS)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  transformed += oNormal * aHull;\n  vHull = aHull > 0.0 ? 1.0 : 0.0;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + FRAG_PARS)
      .replace('#include <opaque_fragment>', '#include <opaque_fragment>\n  if (vHull > 0.5) gl_FragColor = vec4(uInk, 1.0);');
  };
  m.customProgramCacheKey = () => 'flora-1';
  MAT = m;
  return m;
}

// ------------------------------------------------------------------ models
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const ball = (r, w = 6, h = 4) => new THREE.SphereGeometry(r, w, h);
const cyl = (r0, r1, h, n = 6) => new THREE.CylinderGeometry(r0, r1, h, n);
const cone = (r, h, n = 7) => new THREE.ConeGeometry(r, h, n);
const rock = (r) => new THREE.DodecahedronGeometry(r, 0);

export class Kit {
  constructor() { this.pieces = []; }
  // o: { rx, ry, rz, s (number or [x, y, z]), ol (outline, default true) }
  add(geo, color, x = 0, y = 0, z = 0, o = {}) {
    const s = o.s ?? 1, sc = Array.isArray(s) ? s : [s, s, s];
    _m4.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(o.rx || 0, o.ry || 0, o.rz || 0, 'YXZ')), _s.set(sc[0], sc[1], sc[2]));
    this.pieces.push({ geo, color, matrix: _m4.clone(), ol: o.ol !== false });
    return this;
  }
  build(thick) {
    const col = new THREE.Color(), ink = new THREE.Color(OUTLINE_COLOR);
    const prep = this.pieces.map((pc) => {
      const g = pc.geo.index ? pc.geo.toNonIndexed() : pc.geo.clone();
      g.deleteAttribute('uv');
      g.computeVertexNormals();
      g.applyMatrix4(pc.matrix);
      return g;
    });
    let nb = 0, nh = 0;
    prep.forEach((g, i) => { nb += g.attributes.position.count; if (thick > 0 && this.pieces[i].ol) nh += g.attributes.position.count; });
    // outline normals: averaged over a piece's vertices that share a position, so the hull has no gaps
    const n = nb + nh;
    const pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3), clr = new Float32Array(n * 3);
    const onrm = new Float32Array(n * 3), hull = new Float32Array(n);
    let o = 0;
    prep.forEach((g, i) => {
      const P = g.attributes.position.array, N = g.attributes.normal.array;
      col.set(this.pieces[i].color);
      for (let v = 0; v < P.length; v += 3, o++) {
        pos.set(P.subarray(v, v + 3), o * 3); nrm.set(N.subarray(v, v + 3), o * 3);
        clr[o * 3] = col.r; clr[o * 3 + 1] = col.g; clr[o * 3 + 2] = col.b;
      }
    });
    if (nh) prep.forEach((g, i) => {
      if (!this.pieces[i].ol) return;
      const P = g.attributes.position.array, N = g.attributes.normal.array, sum = new Map();
      const key = (v) => Math.round(P[v] * 2000) + ',' + Math.round(P[v + 1] * 2000) + ',' + Math.round(P[v + 2] * 2000);
      for (let v = 0; v < P.length; v += 3) {
        const k = key(v);
        let s = sum.get(k);
        if (!s) sum.set(k, (s = [0, 0, 0]));
        s[0] += N[v]; s[1] += N[v + 1]; s[2] += N[v + 2];
      }
      for (let t = 0; t < P.length; t += 9) for (const v of [t, t + 6, t + 3]) {   // turned inside out
        const s = sum.get(key(v)), l = Math.hypot(s[0], s[1], s[2]) || 1;
        pos.set(P.subarray(v, v + 3), o * 3); nrm.set(N.subarray(v, v + 3), o * 3);
        clr[o * 3] = ink.r; clr[o * 3 + 1] = ink.g; clr[o * 3 + 2] = ink.b;
        onrm[o * 3] = s[0] / l; onrm[o * 3 + 1] = s[1] / l; onrm[o * 3 + 2] = s[2] / l;
        hull[o] = thick;
        o++;
      }
    });
    prep.forEach((g) => g.dispose());
    for (const pc of this.pieces) pc.geo.dispose();
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(clr, 3));
    geo.setAttribute('oNormal', new THREE.BufferAttribute(onrm, 3));
    geo.setAttribute('aHull', new THREE.BufferAttribute(hull, 1));
    geo.computeBoundingSphere();
    return geo;
  }
}

const BARK = 0x7a4e2c, BARK2 = 0x6b4a2e;
// row 55: the leafy trees' and the bushes' three greens by season
const LEAF = { summer: [0x4e7936, 0x82a348, 0x345f32], spring: [0x6cbc52, 0x86cf66, 0x5fae48], autumn: [0xe58a2e, 0xd2582c, 0xe8b23c] };
const BUSH = { summer: [0x4f9a42, 0x5fae4c, 0x478c3b], spring: [0x5fae4c, 0x76c25c, 0x52a044], autumn: [0xb8662e, 0xcf7f36, 0xa5552a], winter: [0x4a7444, 0x557f4c, 0x41683c] };
// a bare winter crown: the trunk carries on up and forks into branches, each with a line of snow on top
function bareCrown(k) {
  k.add(cyl(0.07, 0.12, 1.0), BARK, 0, 1.85, 0);
  for (let i = 0; i < 6; i++) {
    const a = i * 2.2 + 0.4, up = 0.5 + (i % 3) * 0.18, L = 0.85 - (i % 3) * 0.14, y = 1.3 + (i % 3) * 0.3;
    const tilt = Math.PI / 2 - up, d = [Math.cos(a) * Math.sin(tilt), Math.cos(tilt), Math.sin(a) * Math.sin(tilt)];
    const br = cyl(0.03, 0.06, L, 5).rotateZ(-tilt).rotateY(-a);
    k.add(br, BARK, d[0] * L / 2, y + d[1] * L / 2, d[2] * L / 2);
    const sn = cyl(0.04, 0.05, L * 0.7, 5).rotateZ(-tilt).rotateY(-a);
    k.add(sn, SNOW, d[0] * L * 0.55, y + d[1] * L * 0.55 + 0.05, d[2] * L * 0.55, { ol: false });
  }
  k.add(ball(0.11, 6, 3), SNOW, 0, 2.36, 0, { s: [1, 0.5, 1], ol: false });
}
function pineModel(k, snow) {
  k.add(cyl(0.12, 0.17, 0.9), BARK, 0, 0.45, 0);
  const tiers = [[1.0, 1.3, 1.25], [0.78, 1.1, 1.95], [0.55, 0.95, 2.55]];
  const greens = snow ? [0x2c6b4f, 0x31775a, 0x3a8364] : [0x2f7a43, 0x37894b, 0x42985a];
  tiers.forEach(([r, h, y], i) => {
    k.add(cone(r*.86,h,9),greens[i],0,y,0,{ol:false});
    for(let j=0;j<7;j++) {
      const a=j*2.4+i*1.47, d=r*(.53+.13*Math.sin(j*4));
      k.add(cone(.34*r,h*.66,5), greens[(i+j)%3], Math.sin(a)*d,y-h*.17,Math.cos(a)*d,
        {rx:-Math.cos(a)*.68,rz:Math.sin(a)*.68,ol:false});
    }
    if (snow) k.add(cone(r * 0.62, h * 0.5), 0xf4f8fb, 0, y + h * 0.27, 0, { ol: false });
  });
}
// every kind: its model, its plain far model (or null: hidden when zoomed out), outline thickness, whether it is small
const KINDS = {
  pine: {
    model(k) { pineModel(k, false); }, thick: 0.05,
    far(k) { k.add(cyl(0.14, 0.16, 0.9, 4), BARK, 0, 0.45, 0); k.add(cone(1.0, 2.4, 5), 0x37894b, 0, 1.9, 0); },
  },
  snowpine: {
    model(k) { pineModel(k, true); }, thick: 0.05,
    far(k) { k.add(cone(1.0, 2.4, 5), 0x31775a, 0, 1.7, 0); k.add(cone(0.5, 0.9, 5), 0xf4f8fb, 0, 2.55, 0); },
  },
  leafy: {
    model(k) {
      k.add(cyl(0.13, 0.19, 1.4), BARK, 0, 0.7, 0);
      if (SEASON === 'winter') { bareCrown(k); return; }
      const [a, b, c] = LEAF[SEASON] || LEAF.summer;
      for(let j=0;j<14;j++) {
        const t=j*2.4, y=1.42+j*.087, d=.72*(1-j/19)+.13*Math.sin(j*3.9);
        const x=Math.cos(t)*d, z=Math.sin(t)*d;
        if(j<6) k.add(cyl(.04,.078,.88,5).rotateZ(-.83).rotateY(-t),BARK2,x*.48,1.33,z*.48,{ol:false});
        k.add(new THREE.DodecahedronGeometry(.37+.14*Math.sin(t+1.2)),j<4?c:j%3?a:b,x,y,z,
          {s:[1.23,.84,1.15],ry:t,rx:t*.31,ol:false});
      }
      if (SEASON === 'spring') for (let i = 0; i < 12; i++) {   // blossom
        const t = i * 2.4, v = Math.cos(i * 0.9) * 0.75, r = Math.sqrt(1 - v * v) * 0.86;
        k.add(ball(0.08, 5, 3), i % 3 ? 0xffb3cf : 0xfff4f8, Math.cos(t) * r, 1.85 + v * 0.86, Math.sin(t) * r, { ol: false });
      }
    }, thick: 0.045,
    far(k) {
      k.add(cyl(0.15, 0.18, 1.4, 4), BARK, 0, 0.7, 0);
      if (SEASON === 'winter') { k.add(cyl(0.05, 0.12, 1.1, 4), BARK, 0, 1.9, 0); k.add(cone(0.7, 0.9, 5), 0x8a6a4c, 0, 2.1, 0, { s: [1, 1, 1] }); return; }
      k.add(ball(0.95, 5, 3), (LEAF[SEASON] || LEAF.summer)[0], 0, 1.85, 0);
    },
  },
  bigtree: {
    model(k) {
      k.add(cyl(0.22, 0.36, 2.7, 7), BARK2, 0, 1.35, 0);
      for (let a = 0; a < 3; a++) k.add(cone(0.22, 0.7, 4), BARK2, Math.sin(a * 2.1) * 0.32, 0.3, Math.cos(a * 2.1) * 0.32, { rz: Math.sin(a * 2.1) * 0.5, rx: -Math.cos(a * 2.1) * 0.5 });
      k.add(ball(1, 8, 5), 0x2f8a3a, 0, 3.0, 0, { s: [1.7, 0.75, 1.6] });
      k.add(ball(1, 8, 5), 0x3c9c45, 0.6, 3.5, -0.3, { s: [1.15, 0.6, 1.1] });
      k.add(ball(1, 7, 5), 0x45a84d, -0.7, 3.3, 0.45, { s: [0.9, 0.5, 0.9] });
    }, thick: 0.06,
    far(k) { k.add(cyl(0.25, 0.34, 2.7, 4), BARK2, 0, 1.35, 0); k.add(ball(1, 5, 3), 0x2f8a3a, 0, 3.1, 0, { s: [1.8, 0.85, 1.7] }); },
  },
  palm: {
    model(k) {
      let x = 0, y = 0, a = 0;
      for (let i = 0; i < 4; i++) {   // a gently curving trunk, ringed
        a += 0.09;
        const h = 0.72, cx = x + Math.sin(a) * h / 2, cy = y + Math.cos(a) * h / 2;
        k.add(cyl(0.11, 0.14, h), i % 2 ? 0xa8814f : 0x96703f, cx, cy, 0, { rz: -a });
        x += Math.sin(a) * h; y += Math.cos(a) * h;
      }
      for (let i = 0; i < 7; i++) {
        const r = (i / 7) * TAU;
        k.add(new THREE.BoxGeometry(0.34, 0.05, 1.35), i % 2 ? 0x3f9e3a : 0x4caf45, x + Math.sin(r) * 0.6, y - 0.12, Math.cos(r) * 0.6, { ry: r, rx: 0.42 });
      }
      for (let i = 0; i < 3; i++) k.add(ball(0.1, 6, 4), 0x6b4423, x + Math.sin(i * 2.1) * 0.14, y - 0.16, Math.cos(i * 2.1) * 0.14);
    }, thick: 0.035,
    far(k) { k.add(cyl(0.12, 0.14, 2.9, 4), 0x96703f, 0.2, 1.45, 0, { rz: -0.14 }); k.add(cone(1.2, 0.5, 6), 0x3f9e3a, 0.4, 2.8, 0); },
  },
  cactus: {
    model(k) {
      const g = 0x3f9a4c, g2 = 0x4aa957;
      k.add(cyl(0.22, 0.25, 1.5, 7), g, 0, 0.75, 0); k.add(ball(0.22, 7, 3), g, 0, 1.5, 0);
      k.add(cyl(0.11, 0.11, 0.34, 6), g2, 0.3, 0.72, 0, { rz: Math.PI / 2 }); k.add(cyl(0.11, 0.11, 0.5, 6), g2, 0.45, 0.95, 0); k.add(ball(0.11, 6, 4), g2, 0.45, 1.2, 0);
      k.add(cyl(0.1, 0.1, 0.3, 6), g2, -0.28, 0.95, 0, { rz: Math.PI / 2 }); k.add(cyl(0.1, 0.1, 0.34, 6), g2, -0.42, 1.1, 0); k.add(ball(0.1, 6, 4), g2, -0.42, 1.27, 0);
      k.add(ball(0.08, 6, 4), 0xf27aa8, 0, 1.73, 0, { ol: false });
    }, thick: 0.035,
    far(k) { k.add(cyl(0.24, 0.26, 1.6, 5), 0x3f9a4c, 0, 0.8, 0); },
  },
  boulder: {
    model(k) {
      k.add(rock(0.7), 0xdedad2, 0, 0.32, 0, { s: [1, 0.68, 0.9], ry: 0.3 });
      k.add(rock(0.38), 0xcfcac1, 0.72, 0.15, 0.25, { s: [1, 0.7, 1] });
    }, thick: 0.045,
    far(k) { k.add(rock(0.75), 0xdedad2, 0.1, 0.3, 0, { s: [1.1, 0.7, 1] }); },
  },
  bush: {
    model(k) {
      const [a, b, c] = BUSH[SEASON] || BUSH.summer;
      k.add(ball(0.42), a, 0, 0.3, 0, { s: [1, 0.8, 1] });
      k.add(ball(0.32), b, 0.36, 0.22, 0.12, { s: [1, 0.8, 1] });
      k.add(ball(0.3), c, -0.3, 0.22, -0.16, { s: [1, 0.8, 1] });
      if (SEASON === 'winter') {   // snow on top of each ball
        k.add(ball(0.36, 6, 3), SNOW, 0, 0.5, 0, { s: [1, 0.4, 1], ol: false });
        k.add(ball(0.27, 6, 3), SNOW, 0.36, 0.36, 0.12, { s: [1, 0.4, 1], ol: false });
        k.add(ball(0.25, 6, 3), SNOW, -0.3, 0.35, -0.16, { s: [1, 0.4, 1], ol: false });
      }
    }, thick: 0.03, small: true,
  },
  reeds: {
    model(k) {
      for (let i = 0; i < 7; i++) {
        const a = i * 2.4, r = 0.08 + (i % 3) * 0.08, h = 0.8 + (i % 4) * 0.16;
        k.add(cone(0.035, h, 4), i % 2 ? 0x6f9a3f : 0x82ad4a, Math.sin(a) * r, h / 2, Math.cos(a) * r, { rz: Math.sin(a) * 0.12, rx: -Math.cos(a) * 0.12, ol: false });
        if (i % 2 === 0) k.add(cyl(0.045, 0.045, 0.2, 5), 0x6b4423, Math.sin(a) * r * 1.1, h * 0.74, Math.cos(a) * r * 1.1);
      }
    }, thick: 0.02, small: true,
  },
  flowers: {
    model(k) {
      const heads = [0xf25c5c, 0xffd23f, 0xffffff, 0xb57ee0, 0xff9a3c, 0xffd23f];
      for (let i = 0; i < 6; i++) {
        const a = i * 2.3, r = 0.12 + (i % 3) * 0.1, x = Math.sin(a) * r, z = Math.cos(a) * r, h = 0.2 + (i % 3) * 0.05;
        k.add(cyl(0.014, 0.014, h, 3), 0x4f9a3e, x, h / 2, z, { ol: false });
        k.add(ball(0.065, 5, 3), heads[i], x, h + 0.03, z, { s: [1, 0.7, 1] });
      }
      for (let i = 0; i < 4; i++) k.add(cone(0.04, 0.22, 3), 0x5fae4c, Math.sin(i * 1.7) * 0.2, 0.11, Math.cos(i * 1.7) * 0.2, { ol: false });
    }, thick: 0, small: true,
  },
  pebbles: {
    model(k) {
      k.add(rock(0.13), 0xb0aba2, 0, 0.05, 0, { s: [1, 0.6, 1] });
      k.add(rock(0.09), 0x9d978c, 0.2, 0.03, 0.1, { s: [1, 0.6, 1] });
      k.add(rock(0.07), 0x8f897f, -0.12, 0.03, 0.18, { s: [1, 0.6, 1] });
    }, thick: 0.015, small: true,
  },
};
export const FLORA_KINDS = Object.keys(KINDS);

// ------------------------------------------------------------------ where things grow
// per area: [kind, chance per spot] (a spot is a jittered 1.6-unit grid cell). The chances are picked against the
// spot's mix of areas, so the plants thin out and blend across the borders as the ground does.
const GROW = [];
GROW[B.MEADOW] = [['flowers', 0.11], ['pebbles', 0.025], ['bush', 0.025], ['leafy', 0.015]];
GROW[B.FOREST] = [['pine', 0.46], ['leafy', 0.2], ['bush', 0.06], ['flowers', 0.015], ['pebbles', 0.015]];
GROW[B.JUNGLE] = [['bigtree', 0.26], ['leafy', 0.12], ['bush', 0.2], ['flowers', 0.03]];
GROW[B.MOUNTAIN] = [['snowpine', 0.16], ['boulder', 0.05], ['pebbles', 0.04]];
GROW[B.CANYON] = [['boulder', 0.07], ['pebbles', 0.04], ['cactus', 0.012]];
GROW[B.DESERT] = [['cactus', 0.04], ['pebbles', 0.012], ['boulder', 0.008]];
GROW[B.BEACH] = [['palm', 0.09], ['pebbles', 0.01]];
GROW[B.SWAMP] = [['reeds', 0.22], ['bush', 0.05], ['leafy', 0.03]];
if (SEASON === 'spring') { GROW[B.MEADOW][0][1] = 0.17; GROW[B.FOREST][3][1] = 0.03; }
const TALL = new Set(['pine', 'snowpine', 'leafy', 'bigtree', 'palm']);
const ROCKY = new Set(['boulder', 'pebbles']);
// a boulder's colour by area: grey on the mountain, red in the canyon, sandy in the desert
const ROCK_TINT = { [B.MOUNTAIN]: [0.78, 0.76, 0.73], [B.CANYON]: [0.92, 0.55, 0.38], [B.DESERT]: [0.95, 0.84, 0.66] };

export class Flora {
  constructor(store, sand = null) {
    this.store = store; this.sand = sand;
    this.group = new THREE.Group(); this.group.name = 'flora';
    this.kinds = {};
    this.stats = { instances: 0, shown: 0, drawCalls: 0, buildMs: 0, copies: 0 };
    const t0 = Date.now();
    const lists = this.place();
    for (const name of FLORA_KINDS) this.make(name, lists[name]);
    this.key = '';
    this.span = 0;
    this.stats.buildMs = Date.now() - t0;
  }

  place() {
    const st = this.store, Wd = st.world, seed = st.seed, lists = {};
    for (const k of FLORA_KINDS) lists[k] = [];
    const w = new Float64Array(8);
    const geo = st.geo && st.geo.on ? st.geo : null;
    const rate = {};
    for (const [x0,x1,z0,z1,SP] of [[basin.MAP_X0,basin.MAP_X1,basin.MAP_Z0,basin.MAP_Z1,1.6],[MAP_X0,MAP_X1,MAP_Z0,MAP_Z1,5]]) {
    for (let gz=z0+SP/2;gz<z1;gz+=SP) for (let gx=x0+SP/2;gx<x1;gx+=SP) {
      const h1 = hash2(gx * 7.1, gz * 7.3, seed + 301), h2 = hash2(gx * 5.3, gz * 9.1, seed + 303);
      const x = gx + (h1 - 0.5) * SP * 0.9, z = gz + (h2 - 0.5) * SP * 0.9;
      if (x < MAP_X0 + 1.5 || x > MAP_X1 - 1.5 || z < MAP_Z0 + 1.5 || z > MAP_Z1 - 1.5) continue;
      if (SP>2 && st.regionAt(x,z)!==st) continue;
      const yd = Wd.yardDist(x, z);
      if (yd < YARD + 2.5 || (Math.abs(x)<29 && Math.abs(z)<28)) continue;                                         // organic super-ellipse yard stays clear
      if (Wd.trackNear(x, z, 2.5) > 0.05) continue;                           // and the tracks
      const wet = st.waterAt(x, z);
      if (wet > 0.0) continue;
      if (geo && geo.rockAt(x, z)) continue;   // row 60: the bare rock round the spring and the river's boulders (geology.js)
      const slope = st.slopeAt(x, z);
      if(Wd.wild && Wd.benches.some(q=>(x-q.x)**2*.72+(z-q.z)**2<32*32))continue;
      if (slope > (Wd.wild?1.18:.9)) continue;

      const g = st.kindAt(x, z);
      const soilWet = st.moisture(x,z);
      Wd.weights(x, z, w);
      const cl = Wd.climate(x, z);

      let near = 0;
      for (const [dx, dz] of [[1.3, 0], [-1.3, 0], [0, 1.3], [0, -1.3]]) if (st.waterAt(x + dx, z + dz) > 0.02) near++;

      for (const k of FLORA_KINDS) rate[k] = 0;
      for (let q = 0; q < 8; q++) {
        const wq = w[q];
        if (wq <= 1e-4) continue;
        for (const [kind, p] of GROW[q]) rate[kind] += wq * p;
      }

      // Continuous climate & moisture modulation across 15-30 m ecotones
      const alpineTree = 1 - smooth((cl.E - 3.6) / 3.2);
      const moistTree = smooth((cl.M - 0.24) / 0.24);
      const moistLush = smooth((cl.M - 0.20) / 0.24);

      rate.pine = rate.pine * moistTree * smooth((0.68 - cl.T) / 0.24) * (0.35 + 0.65 * alpineTree)
        + 0.035 * w[B.MEADOW] * smooth((0.46 - cl.T) / 0.18) * smooth((cl.M - 0.52) / 0.18);
      rate.snowpine = rate.snowpine * (0.25 + 0.75 * smooth((0.42 - cl.T) / 0.22)) * (1 - smooth((cl.E - 7.5) / 4.5));
      rate.leafy *= smooth((cl.T - 0.22) / 0.20) * smooth((cl.M - 0.28) / 0.22) * alpineTree;
      rate.bigtree *= smooth((cl.T - 0.60) / 0.16) * smooth((cl.M - 0.50) / 0.20) * alpineTree;
      rate.palm *= smooth((cl.T - 0.48) / 0.18);
      if (g !== G.SAND) rate.palm *= (g === G.SOIL && w[B.BEACH] > 0.15) ? 0.35 * smooth((w[B.BEACH] - 0.15) / 0.35) : 0;

      rate.cactus = rate.cactus * smooth((0.44 - cl.M) / 0.18) * smooth((cl.T - 0.46) / 0.20)
        + 0.006 * smooth((0.30 - cl.M) / 0.16) * smooth((cl.T - 0.62) / 0.18) * w[B.MEADOW];
      if (g === G.MUD || g === G.SNOW || g === G.GREYCLAY || g === G.ROCK || g === G.RED) rate.cactus = 0;

      rate.bush = rate.bush * (0.35 + 0.65 * moistLush) * smooth((cl.T - 0.15) / 0.18) * (0.4 + 0.6 * alpineTree)
        + 0.018 * smooth((0.42 - cl.T) / 0.18) * smooth((cl.T - 0.18) / 0.14) * w[B.MOUNTAIN]
        + 0.012 * w[B.CANYON] * smooth((cl.M - 0.24) / 0.16);
      rate.flowers *= moistLush * smooth((cl.T - 0.24) / 0.18) * (0.35 + 0.65 * alpineTree);

      const reedClim = smooth((cl.M - 0.26) / 0.25) * smooth((cl.T - 0.18) / 0.18);
      rate.reeds *= smooth((soilWet - 0.28) / 0.35) * reedClim;
      if (near > 0) rate.reeds = Math.max(rate.reeds, 0.22 * reedClim * (0.55 + 0.45 * Math.min(1, near / 2)));
      else if (soilWet > 0.55 && cl.M > 0.62) rate.reeds += 0.06 * smooth((soilWet - 0.55) / 0.30) * reedClim;

      rate.boulder += 0.035 * smooth((slope - 0.24) / 0.32) * (w[B.MOUNTAIN] + w[B.CANYON] + w[B.FOREST] * 0.4 + w[B.MEADOW] * 0.2);
      if (g === G.GRAVEL) rate.pebbles += 0.018;

      const stand = Wd.stand(x,z);
      const closed = .26+stand*1.70;
      const shore = smooth((soilWet-.25)/.30)*(1-smooth(slope/.39));
      // Mature groves, sunlit openings, shrub margins and a narrow wet fringe.
      rate.pine *= closed; rate.leafy *= closed; rate.bigtree *= closed;
      rate.leafy += shore*.105*(.35+stand)*alpineTree;
      rate.bush *= .58+1.28*(1-Math.abs(stand*2-1));
      rate.flowers *= 1.9-1.55*stand;
      rate.reeds += shore*.19*reedClim;
      rate.pebbles += .06*(1-stand)*(w[B.CANYON]+w[B.MOUNTAIN]+w[B.DESERT]);
      rate.boulder *= .48+1.3*stand;
      if(Wd.wild && SP>2){
        rate.boulder+=.21*smooth((slope-.21)/.47)*(w[B.MOUNTAIN]+w[B.CANYON]);
        rate.pebbles+=.10*smooth((slope-.15)/.48);
      }

      // Season shifts (continuous pine <-> snowpine via snowProb, tropical evergreen shift, frost fade)
      if (SEASON === 'winter') {
        const sp = Wd.snowProb(x, z, slope);
        const snowShift = Math.max(g === G.SNOW ? 0.92 : 0, sp);
        const pShift = rate.pine * snowShift;
        rate.pine -= pShift; rate.snowpine += pShift;
        rate.flowers *= g === G.SNOW ? 0 : 1 - smooth((sp - 0.15) / 0.45);
        rate.reeds *= g === G.SNOW ? 0 : 1 - smooth((sp - 0.35) / 0.40);
        const tropKeep = smooth((w[B.JUNGLE] - 0.20) / 0.35) * smooth((cl.T - 0.62) / 0.14);
        const lShift = rate.leafy * tropKeep;
        rate.leafy -= lShift; rate.bigtree += lShift;
      } else {
        const alpShift = Math.max(g === G.SNOW ? 0.85 : 0, smooth((0.18 - cl.T) / 0.12));
        const pShift = rate.pine * alpShift;
        rate.pine -= pShift; rate.snowpine += pShift;
        if (SEASON === 'autumn') rate.flowers *= 0.35;
      }

      // Keep the high alpine snowfield open & readable
      rate.snowpine *= 1 - 0.58 * Math.max(g === G.SNOW ? 0.85 : 0, smooth((cl.E - 2.8) / 2.5));

      // Yard apron & track verge density tapering, plus rock/steep-slope exclusions
      const yardTaper = smooth((yd - (YARD + 2.5)) / 5.5);
      const trackTaper = 1 - Wd.trackNear(x, z, 5.0) * 0.55;
      const edgeFade = yardTaper * trackTaper;
      const tallYardFade = smooth((yd - (YARD + 3.2)) / 5.5);
      const rockyOnly = g === G.ROCK || g === G.RED || slope > 0.45;
      for (const k of FLORA_KINDS) {
        if (rockyOnly && !ROCKY.has(k)) { rate[k] = 0; continue; }
        rate[k] *= TALL.has(k) ? edgeFade * tallYardFade : edgeFade;
      }

      let pick = null, acc = 0;
      const roll = hash2(gx * 1.9, gz * 4.7, seed + 307);
      for (const k of FLORA_KINDS) { acc += rate[k]; if (roll < acc) { pick = k; break; } }
      if (!pick) continue;

      const h4 = hash2(gx * 2.3, gz * 6.1, seed + 309);
      let s = TALL.has(pick) ? 0.55 + h4 * 0.68 + stand*.27 : 0.75 + h4 * 0.6;
      if (pick === 'boulder') s = 0.6 + h4 * h4 * 1.6;
      if (TALL.has(pick)) {
        const alpScale = 0.56 + 0.44 * smooth((cl.T - 0.08) / 0.22);
        const aridScale = 0.64 + 0.36 * smooth((cl.M - 0.24) / 0.22);
        const ydScale = 0.72 + 0.28 * yardTaper;
        const slScale = 0.76 + 0.24 * (1 - smooth((slope - 0.20) / 0.25));
        s *= alpScale * aridScale * ydScale * slScale;
      } else if (pick === 'bush') {
        s *= (0.72 + 0.28 * smooth((cl.M - 0.22) / 0.22)) * (0.75 + 0.25 * smooth((cl.T - 0.14) / 0.18));
      }

      const c = [1, 1, 1];
      if (ROCKY.has(pick)) {
        const wM = w[B.MOUNTAIN], wC = w[B.CANYON], wD = w[B.DESERT];
        const wO = Math.max(0, 1 - wM - wC - wD);
        const rM = ROCK_TINT[B.MOUNTAIN], rC = ROCK_TINT[B.CANYON], rD = ROCK_TINT[B.DESERT];
        c[0] = wM * rM[0] + wC * rC[0] + wD * rD[0] + wO;
        c[1] = wM * rM[1] + wC * rC[1] + wD * rD[1] + wO;
        c[2] = wM * rM[2] + wC * rC[2] + wD * rD[2] + wO;
      }
      const v = 0.92 + hash2(gx, gz, seed + 311) * 0.14;   // a little difference between neighbours
      // row 55 autumn: each leafy tree turns its own way, some redder, some more golden
      if (SEASON === 'autumn' && pick === 'leafy') { const t = hash2(gx * 4.1, gz * 1.9, seed + 317); if (t < 0.33) { c[1] = 0.78; c[2] = 0.8; } else if (t > 0.66) { c[0] = 1.02; c[1] = 1.12; c[2] = 0.9; } }
      lists[pick].push({ x, z, y: st.heightAt(x, z), s, yaw: h4 * TAU * 7, c: [c[0] * v, c[1] * v, c[2] * (0.94 + (v - 0.92))] });
    }
    }
    return lists;
  }

  make(name, list) {
    const K = KINDS[name];
    const kit = new Kit(); K.model(kit);
    const geo = kit.build(K.thick);
    const N = Math.max(1, list.length);
    // sorted by chunk, so a chunk's plants are one run of the arrays
    const chunk = (p) => Math.floor((p.z - MAP_Z0) / CHUNK) * NCX + Math.floor((p.x - MAP_X0) / CHUNK);
    list.sort((a, b) => chunk(a) - chunk(b));
    const n = list.length, NC = NCX * NCZ;
    const items = {
      n, x: new Float32Array(n), z: new Float32Array(n), y: new Float32Array(n), y0: new Float32Array(n), s: new Float32Array(n), yaw: new Float32Array(n),
      chunk: new Uint16Array(n), alive: new Uint8Array(n).fill(1),
    };
    const start = new Uint32Array(NC + 1);
    const mats = new Float32Array(n * 16), cols = new Float32Array(n * 3);
    list.forEach((p, i) => {
      items.x[i] = p.x; items.z[i] = p.z; items.y[i] = p.y; items.y0[i] = p.y; items.s[i] = p.s; items.yaw[i] = p.yaw; items.chunk[i] = chunk(p);
      start[items.chunk[i] + 1]++;
      cols.set(p.c, i * 3);
    });
    for (let c = 0; c < NC; c++) start[c + 1] += start[c];
    const mesh = new THREE.InstancedMesh(geo, material(), N);
    mesh.count = 0; mesh.frustumCulled = false; mesh.castShadow = TALL.has(name); mesh.receiveShadow = true;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3).setUsage(THREE.DynamicDrawUsage);
    mesh.name = 'flora-' + name;
    this.group.add(mesh);
    let lod = null;
    if (K.far) {
      const fk = new Kit(); K.far(fk);
      lod = new THREE.InstancedMesh(fk.build(0), material(), N);
      lod.instanceMatrix = mesh.instanceMatrix; lod.instanceColor = mesh.instanceColor;   // the same instances
      lod.count = 0; lod.frustumCulled = false; lod.visible = false; lod.receiveShadow = true;
      lod.name = 'flora-' + name + '-far';
      this.group.add(lod);
    }
    const k = { name, small: !!K.small, items, start, mats, cols, mesh, lod, dirty: true };
    for (let i = 0; i < n; i++) this.matrix(k, i);
    this.kinds[name] = k;
    this.stats.instances += n;
  }

  matrix(k, i) {
    const it = k.items, s = it.s[i];
    _m4.compose(_p.set(it.x[i], it.y[i] - SINK * s, it.z[i]), _q.setFromAxisAngle(_s.set(0, 1, 0), it.yaw[i]), _s.set(s, s, s));
    _m4.toArray(k.mats, i * 16);
  }

  // Project the actual tree stands onto two height bands. Water samples
  // these along the reflected ray so panning does not move the treeline.
  crownMap() {
    if (this.crowns && !this.crownDirty) return this.crowns;
    const scale=1, w=NCX*CHUNK*scale, h=NCZ*CHUNK*scale;
    if (!this.crowns) {
      this.crowns=new THREE.DataTexture(new Uint8Array(w*h*2),w,h,THREE.RGFormat);
      this.crowns.magFilter=this.crowns.minFilter=THREE.LinearFilter;
    }
    const data=this.crowns.image.data;
    data.fill(0);
    for (const name of TALL) {
      const it=this.kinds[name].items;
      for(let i=0;i<it.n;i++) {
        if(!it.alive[i]) continue;
        const x=(it.x[i]-MAP_X0)*scale, z=(it.z[i]-MAP_Z0)*scale;
        const r=scale*it.s[i]*(name==='bigtree' ? 1.65 : name==='leafy' && SEASON==='winter' ? .38 : 1);
        for(let j=Math.max(0,Math.floor(z-r));j<Math.min(h,z+r);j++)
          for(let k=Math.max(0,Math.floor(x-r));k<Math.min(w,x+r);k++){
            const q=1-((j+.5-z)**2+(k+.5-x)**2)/(r*r);
            if(q<=0) continue;
            const a=(j*w+k)*2;
            data[a]=Math.max(data[a],Math.min(255,q*720));
            if(name==='bigtree'||it.s[i]>1.07) data[a+1]=Math.max(data[a+1],Math.min(255,q*400));
          }
      }
    }
    this.crownDirty=false;
    this.crowns.needsUpdate=true;
    return this.crowns;
  }

  // stage 3: a plant taken away (knocked down, dug up)
  remove(kind, i) {
    const k = this.kinds[kind];
    if (!k || !k.items.alive[i]) return;
    k.items.alive[i] = 0;
    if (TALL.has(kind)) this.crownDirty = true;
    k.dirty = true;
  }

  // sit the plants in the sim window on its ground as it is now (dug or filled), a few hundred height samples
  resit() {
    const s = this.sand;
    if (!s || !s.far) return false;
    let moved = false;
    const half = s.size / 2 - 0.2;
    for (const name of FLORA_KINDS) {
      const k = this.kinds[name], it = k.items;
      for (const c of this.windowChunks()) {
        for (let i = k.start[c]; i < k.start[c + 1]; i++) {
          if (Math.abs(it.x[i] - s.ox) > half || Math.abs(it.z[i] - s.oz) > half) continue;
          if (!it.alive[i]) continue;
          const surface=s.heightAt(it.x[i],it.z[i]);
          // Let fill occlude stationary stones. Their current seat only
          // moves down when the ground is removed from beneath them.
          const y=ROCKY.has(name)?Math.min(it.y[i],surface):surface;
          if (Math.abs(y - it.y[i]) < 0.02) continue;
          it.y[i] = y; this.matrix(k, i); k.dirty = true; moved = true;
          // dug out from under it, or (a small one) buried: fell.js decides what happens
          if (this.onGround && !ROCKY.has(name)) {
            const d = y - it.y0[i], sz = it.s[i];
            if (d < -(k.small ? 0.12 : 0.5) * Math.max(0.7, sz)) this.onGround(name, i, 'under');
            else if (k.small && d > 0.3) this.onGround(name, i, 'over');
          }
        }
      }
    }
    return moved;
  }

  windowChunks() {
    const s = this.sand, out = [];
    const cx0 = Math.floor((s.ox - s.size / 2 - MAP_X0) / CHUNK), cz0 = Math.floor((s.oz - s.size / 2 - MAP_Z0) / CHUNK);
    const nn = Math.round(s.size / CHUNK);
    for (let j = 0; j < nn; j++) for (let i = 0; i < nn; i++) {
      const cx = cx0 + i, cz = cz0 + j;
      if (cx >= 0 && cz >= 0 && cx < NCX && cz < NCZ) out.push(cz * NCX + cx);
    }
    return out;
  }

  // every frame (cheap when nothing changed): which chunks are round the view, and which models show
  update(view, span) {
    const small = span <= SMALL_SPAN, far = span > LOD_SPAN;
    const r = view.r + 4;
    const box = this.clipBox ??= new THREE.Box3();
    const cx0 = Math.max(0, Math.floor((view.x - r - MAP_X0) / CHUNK)), cx1 = Math.min(NCX - 1, Math.floor((view.x + r - MAP_X0) / CHUNK));
    const cz0 = Math.max(0, Math.floor((view.z - r - MAP_Z0) / CHUNK)), cz1 = Math.min(NCZ - 1, Math.floor((view.z + r - MAP_Z0) / CHUNK));
    const chunks = [];
    for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) {
      // the chunk's nearest point to the view's middle
      const qx = Math.max(MAP_X0 + cx * CHUNK, Math.min(view.x, MAP_X0 + (cx + 1) * CHUNK));
      const qz = Math.max(MAP_Z0 + cz * CHUNK, Math.min(view.z, MAP_Z0 + (cz + 1) * CHUNK));
      if (Math.hypot(qx - view.x, qz - view.z) > r) continue;
      if (view.clip) {
        const x = MAP_X0 + cx * CHUNK, z = MAP_Z0 + cz * CHUNK;
        box.min.set(x-4, -1, z-4);
        box.max.set(x+CHUNK+4, this.store.top+12, z+CHUNK+4);
        if (!view.clip.intersectsBox(box)) continue;
      }
      chunks.push(cz * NCX + cx);
    }
    const key = chunks.join(',') + (small ? 's' : '') + (far ? 'f' : '');
    let any = false;
    for (const name of FLORA_KINDS) any = this.kinds[name].dirty || any;
    if (key === this.key && !any) return false;
    this.key = key;
    let shown = 0, calls = 0;
    for (const name of FLORA_KINDS) {
      const k = this.kinds[name], it = k.items, M = k.mesh.instanceMatrix.array, C = k.mesh.instanceColor.array;
      const on = small || !k.small;
      let n = 0;
      if (on) for (const c of chunks) {
        for (let i = k.start[c]; i < k.start[c + 1]; i++) {
          if (!it.alive[i]) continue;
          M.set(k.mats.subarray(i * 16, i * 16 + 16), n * 16);
          C[n * 3] = k.cols[i * 3]; C[n * 3 + 1] = k.cols[i * 3 + 1]; C[n * 3 + 2] = k.cols[i * 3 + 2];
          n++;
        }
      }
      k.dirty = false;
      const useLod = far && k.lod;
      k.mesh.count = n; k.mesh.visible = n > 0 && !useLod;
      if (k.lod) { k.lod.count = n; k.lod.visible = n > 0 && useLod; }
      if (n) {
        k.mesh.instanceMatrix.clearUpdateRanges(); k.mesh.instanceMatrix.addUpdateRange(0, n * 16); k.mesh.instanceMatrix.needsUpdate = true;
        k.mesh.instanceColor.clearUpdateRanges(); k.mesh.instanceColor.addUpdateRange(0, n * 3); k.mesh.instanceColor.needsUpdate = true;
        calls++;
      }
      shown += n;
    }
    this.stats.shown = shown; this.stats.drawCalls = calls; this.stats.copies++;
    return true;
  }

  // the world as new (the grown-ups' smooth button): every plant back where it grew
  revive() {
    this.crownDirty = true;
    for (const name of FLORA_KINDS) {
      const k = this.kinds[name], it = k.items;
      for (let i = 0; i < it.n; i++) { it.alive[i] = 1; if (it.y[i] !== it.y0[i]) { it.y[i] = it.y0[i]; this.matrix(k, i); } }
      k.dirty = true;
    }
  }

  // the instances by kind, for the grown-ups' numbers
  counts() {
    const o = {};
    for (const name of FLORA_KINDS) o[name] = this.kinds[name].items.n;
    return o;
  }

  memory() {
    let b = 0;
    for (const name of FLORA_KINDS) {
      const k = this.kinds[name];
      b += k.mats.byteLength + k.cols.byteLength + k.mesh.instanceMatrix.array.byteLength + k.mesh.instanceColor.array.byteLength;
      for (const a of Object.values(k.items)) if (a && a.byteLength) b += a.byteLength;
      for (const g of [k.mesh.geometry, k.lod && k.lod.geometry]) if (g) for (const a of Object.values(g.attributes)) b += a.array.byteLength;
    }
    return b;
  }
}
