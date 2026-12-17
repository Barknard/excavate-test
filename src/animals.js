// Small gentle animals for the Nature Preserve: toy-style, low poly, in the game's toon look. All calm: they wander in
// their home area, graze, turn to look at a machine working nearby, and step or hop softly out of the way when one comes
// close. They are never hit or squashed: a machine heading their way (judged a second or so ahead) sends them off at a
// trot that is quicker than any machine, and if they are cornered they hop clear in one soft bound, or fade gently away
// and come back a little later. Tap one and it does a small happy wiggle with a quiet call.
//
//  forest    deer (a spotted fawn) and squirrels     meadow   rabbits and butterflies
//  lake      ducks, a mother with her ducklings      beach    a sea turtle and a crab family
//  desert    lizards                                  mountain mountain goats
//  swamp     frogs and a pond turtle                  jungle   toucans and monkeys
//  canyon    a hawk circling high up
//
// Cheap, for a 2019 iPad: every kind is one InstancedMesh (body and outline baked into one geometry, so one draw call per
// kind, plus one in the shadow pass), and the legs, heads, tails, wings and eyes move in the vertex shader from two small
// per-animal attributes. The thinking is a few height samples and a short loop over the machines a frame. Animals well
// off screen freeze and are hidden; when nothing else on the site is busy they stop wandering and update() returns false,
// so the picture can go quiet (as crew.js does). A tap still gets its happy wiggle.
//
// API: createAnimals({ scene, sand, height, water, inside, areas, fleet, audio, camera, view, playing })
//   scene    the group of animal meshes is added here
//   sand     optional: a Sand from sim.js (heights, water and bounds come from it when the functions below are not given)
//   height   (x, z) -> ground height        water  (x, z) -> water depth        inside  (x, z) -> true if on the map
//   areas    [{ kind, x, z, r, n }]: kind is a biome ('forest', 'meadow', 'lake', 'river', 'beach', 'desert',
//            'mountain', 'swamp', 'jungle', 'canyon') for its usual mix, or one animal kind ('deer', 'duck', ...)
//            with n of them (default per kind)
//   fleet    the machines (root.position, heading, radius, kind, root.userData.busy)
//   audio    optional: audio.animal(pitch, shape) for the tap call
//   camera   optional: turns a tapped ground point into a ray along the view, and gives the default view
//   view     optional: () => { x, z, r } the part of the world on screen (animals beyond it freeze and hide)
//   playing  optional: () => true while the day runs (no wandering when paused or asleep; moving clear never stops)
// returns { group, animals, update(dt, sceneBusy) -> busy, tap(rayOrPoint) -> true if an animal was tapped,
//           stats() -> { animals, shown, drawCalls }, dispose() }
//   update's sceneBusy: pass true when the picture is being drawn anyway, so the flying animals keep flying
import * as THREE from 'three';
import { toon, OUTLINE_COLOR } from './toon.js';

const TAU = Math.PI * 2;
const AZ = Math.PI / 4;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const rnd = (a, b) => a + Math.random() * (b - a);
const LIVELY = 6;            // seconds they keep wandering after the last machine stops
const HIDE_BEYOND = 7;       // units past the edge of the screen where animals freeze and hide
const TOO_SMALL = 48;        // zoomed out past this view radius the animals are a few pixels: all hidden
const REACH = { excavator: 6.2, backhoe: 5.2, crane: 2.4 };   // a working arm reaches past the machine's footprint
const INK = 0x2a2118;
const AHEAD = [0, 0.6, 1.2];   // seconds ahead a machine's path is checked

// ------------------------------------------------------------------ shaders
// Every vertex carries its part (0 body, 1 head, 2 and 3 legs swinging forward and back in turn, 4 tail wagging side to
// side, 5 and 6 right and left wing or arm lifting, 7 and 8 legs or flippers sweeping sideways, 9 tail flicking up) and
// the pivot it turns about. Eyes also carry their middle, for blinking. The outline is a copy of the outlined pieces,
// pushed out along smoothed normals and turned inside out, drawn in ink in the same draw call.
const VERT_PARS = /* glsl */`
attribute vec4 aPart;
attribute vec4 aEye;
attribute vec3 oNormal;
attribute float aHull;
attribute vec4 aAnim;    // per animal: gait phase, leg swing (radians), head yaw, head pitch
attribute vec4 aAnim2;   // per animal: wing lift, tail angle, fade (1 shown, 0 gone), eyes open (1 open)
varying float vHull;
varying float vFade;
mat3 anRX(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
mat3 anRY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
mat3 anRZ(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }
mat3 anPart() {
  int id = int(aPart.x + 0.5);
  float sw = sin(aAnim.x) * aAnim.y;
  if (id == 1) return anRY(aAnim.z) * anRX(aAnim.w);
  if (id == 2) return anRX(sw);
  if (id == 3) return anRX(-sw);
  if (id == 4) return anRY(aAnim2.y);
  if (id == 5) return anRZ(aAnim2.x);
  if (id == 6) return anRZ(-aAnim2.x);
  if (id == 7) return anRY(sw);
  if (id == 8) return anRY(-sw);
  if (id == 9) return anRX(-aAnim2.y);
  return mat3(1.0);
}
`;
const VERT_MAIN = /* glsl */`
  vec3 anP = transformed;
  if (aEye.w > 0.5) anP.y = aEye.y + (anP.y - aEye.y) * max(aAnim2.w, 0.12);
  transformed = aPart.yzw + anR * (anP - aPart.yzw) + anR * oNormal * aHull;
  vHull = aHull > 0.0 ? 1.0 : 0.0;
  vFade = aAnim2.z;
`;
const FRAG_PARS = /* glsl */`
varying float vHull;
varying float vFade;
uniform vec3 uInk;
float anDither(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
`;

let MAT = null;
function material() {
  if (MAT) return MAT;
  const m = toon(0xffffff, { vertexColors: true });
  const ink = new THREE.Color(OUTLINE_COLOR);
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uInk = { value: ink };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + VERT_PARS)
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n  mat3 anR = anPart();\n  objectNormal = anR * objectNormal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + VERT_MAIN);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + FRAG_PARS)
      .replace('void main() {', 'void main() {\n  if (vFade < 0.995 && vFade <= anDither(gl_FragCoord.xy)) discard;')
      .replace('#include <opaque_fragment>', '#include <opaque_fragment>\n  if (vHull > 0.5) gl_FragColor = vec4(uInk, 1.0);');
  };
  m.customProgramCacheKey = () => 'animals-1';
  MAT = m;
  return m;
}

// ------------------------------------------------------------------ building the models
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _sc = new THREE.Vector3();
const ball = (r, w = 10, h = 7) => new THREE.SphereGeometry(r, w, h);
const dome = (r, w = 12) => new THREE.SphereGeometry(r, w, 4, 0, TAU, 0, Math.PI / 2);
const box = (x, y, z) => new THREE.BoxGeometry(x, y, z);
const cyl = (r0, r1, h, n = 7) => new THREE.CylinderGeometry(r0, r1, h, n);
const cone = (r, h, n = 7) => new THREE.ConeGeometry(r, h, n);

class Kit {
  constructor() { this.pieces = []; this.cur = 0; this.piv = [0, 0, 0]; }
  part(id, piv = [0, 0, 0]) { this.cur = id; this.piv = piv; return this; }
  // o: { rx, ry, rz, s (number or [x, y, z]), ol (outline, default true), part, piv }
  add(geo, color, x = 0, y = 0, z = 0, o = {}) {
    const s = o.s ?? 1, sc = Array.isArray(s) ? s : [s, s, s];
    _m4.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(o.rx || 0, o.ry || 0, o.rz || 0, 'YXZ')), _sc.set(sc[0], sc[1], sc[2]));
    this.pieces.push({ geo, color, matrix: _m4.clone(), part: o.part ?? this.cur, piv: o.piv || this.piv, ol: o.ol !== false, eye: o.eye || null });
    return this;
  }
  // a shiny black eye with a little white glint, both closing together when it blinks
  eye(x, y, z, r, color = INK) {
    this.add(ball(r, 8, 6), color, x, y, z, { ol: false, eye: [x, y, z] });
    this.add(ball(r * 0.36, 6, 4), 0xffffff, x + Math.sign(x) * r * 0.2, y + r * 0.42, z + r * 0.72, { ol: false, eye: [x, y, z] });
    return this;
  }
  build(thick) {
    const col = new THREE.Color();
    const prep = this.pieces.map((pc) => {
      const g = pc.geo.index ? pc.geo.toNonIndexed() : pc.geo.clone();
      if (!g.attributes.normal) g.computeVertexNormals();
      g.applyMatrix4(pc.matrix);
      return g;
    });
    let nb = 0, nh = 0;
    prep.forEach((g, i) => { nb += g.attributes.position.count; if (this.pieces[i].ol) nh += g.attributes.position.count; });
    // outline normals: averaged over vertices of the same part that share a position, so the hull has no gaps
    const sum = new Map();
    const key = (pt, x, y, z) => pt + ':' + Math.round(x * 2000) + ',' + Math.round(y * 2000) + ',' + Math.round(z * 2000);
    prep.forEach((g, i) => {
      if (!this.pieces[i].ol) return;
      const P = g.attributes.position.array, N = g.attributes.normal.array, pt = this.pieces[i].part;
      for (let v = 0; v < P.length; v += 3) {
        const k = key(pt, P[v], P[v + 1], P[v + 2]);
        let s = sum.get(k);
        if (!s) sum.set(k, (s = [0, 0, 0]));
        s[0] += N[v]; s[1] += N[v + 1]; s[2] += N[v + 2];
      }
    });
    const n = nb + nh;
    const pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3), clr = new Float32Array(n * 3);
    const apart = new Float32Array(n * 4), aeye = new Float32Array(n * 4), onrm = new Float32Array(n * 3), hull = new Float32Array(n);
    let o = 0;
    const put = (pc, P, N, v, hullPass) => {
      pos[o * 3] = P[v]; pos[o * 3 + 1] = P[v + 1]; pos[o * 3 + 2] = P[v + 2];
      nrm[o * 3] = N[v]; nrm[o * 3 + 1] = N[v + 1]; nrm[o * 3 + 2] = N[v + 2];
      clr[o * 3] = col.r; clr[o * 3 + 1] = col.g; clr[o * 3 + 2] = col.b;
      apart[o * 4] = pc.part; apart[o * 4 + 1] = pc.piv[0]; apart[o * 4 + 2] = pc.piv[1]; apart[o * 4 + 3] = pc.piv[2];
      if (pc.eye && !hullPass) { aeye[o * 4] = pc.eye[0]; aeye[o * 4 + 1] = pc.eye[1]; aeye[o * 4 + 2] = pc.eye[2]; aeye[o * 4 + 3] = 1; }
      if (hullPass) {
        const s = sum.get(key(pc.part, P[v], P[v + 1], P[v + 2]));
        const l = Math.hypot(s[0], s[1], s[2]) || 1;
        onrm[o * 3] = s[0] / l; onrm[o * 3 + 1] = s[1] / l; onrm[o * 3 + 2] = s[2] / l;
        hull[o] = thick;
      }
      o++;
    };
    prep.forEach((g, i) => {
      const pc = this.pieces[i], P = g.attributes.position.array, N = g.attributes.normal.array;
      col.set(pc.color);
      for (let v = 0; v < P.length; v += 3) put(pc, P, N, v, false);
    });
    prep.forEach((g, i) => {
      const pc = this.pieces[i];
      if (!pc.ol) return;
      const P = g.attributes.position.array, N = g.attributes.normal.array;
      col.set(INK);
      for (let v = 0; v < P.length; v += 9) { put(pc, P, N, v, true); put(pc, P, N, v + 6, true); put(pc, P, N, v + 3, true); }   // turned inside out
    });
    prep.forEach((g) => g.dispose());
    for (const pc of this.pieces) pc.geo.dispose();
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(clr, 3));
    geo.setAttribute('aPart', new THREE.BufferAttribute(apart, 4));
    geo.setAttribute('aEye', new THREE.BufferAttribute(aeye, 4));
    geo.setAttribute('oNormal', new THREE.BufferAttribute(onrm, 3));
    geo.setAttribute('aHull', new THREE.BufferAttribute(hull, 1));
    geo.computeBoundingSphere();
    return geo;
  }
}

// Each model faces +z with its feet at y = 0 (fliers: the body's middle at y = 0). Sizes are toy sizes, not real ones.
const M = {
  deer(k) {
    const tan = 0xc98a4b, cream = 0xf3dfbd, dark = 0x4a3220;
    k.add(ball(1, 12, 8), tan, 0, 0.58, 0, { s: [0.17, 0.165, 0.3] });
    k.add(ball(1, 10, 6), cream, 0, 0.51, 0.02, { s: [0.13, 0.1, 0.22] });
    for (const [x, z] of [[0.07, 0.1], [-0.06, 0.02], [0.08, -0.08], [-0.05, -0.15], [0.01, -0.03]]) k.add(ball(0.03, 6, 4), 0xfff6e6, x, 0.725, z, { s: [1, 0.4, 1], ol: false });
    k.part(9, [0, 0.66, -0.27]).add(ball(1, 8, 6), 0xfffaf0, 0, 0.67, -0.31, { s: [0.05, 0.07, 0.04], rx: -0.4 });
    for (const [sx, sz, pt] of [[1, 1, 2], [-1, -1, 2], [-1, 1, 3], [1, -1, 3]]) {
      const x = sx * 0.085, z = sz * 0.17;
      k.part(pt, [x, 0.5, z]);
      k.add(cyl(0.034, 0.026, 0.46), tan, x, 0.27, z);
      k.add(cyl(0.028, 0.034, 0.06), dark, x, 0.03, z);
    }
    k.part(1, [0, 0.62, 0.22]);
    k.add(cyl(0.065, 0.09, 0.38), tan, 0, 0.8, 0.3, { rx: 0.42 });
    k.add(ball(1, 12, 8), tan, 0, 1.0, 0.38, { s: [0.125, 0.12, 0.145] });
    k.add(ball(1, 10, 6), cream, 0, 0.95, 0.5, { s: [0.07, 0.065, 0.085] });
    k.add(ball(0.032, 6, 4), INK, 0, 0.97, 0.585, { ol: false });
    for (const s of [-1, 1]) {
      k.add(ball(1, 8, 5), tan, s * 0.12, 1.1, 0.33, { s: [0.04, 0.095, 0.022], rz: -s * 0.95, rx: -0.2 });
      k.add(ball(1, 6, 4), 0xf2b8a8, s * 0.125, 1.1, 0.345, { s: [0.025, 0.065, 0.01], rz: -s * 0.95, rx: -0.2, ol: false });
      k.eye(s * 0.075, 1.02, 0.47, 0.032);
    }
    return { thick: 0.016 };
  },
  goat(k) {
    const white = 0xf3f0e8, horn = 0x9d9488, dark = 0x3d342c;
    k.add(ball(1, 12, 8), white, 0, 0.55, 0, { s: [0.2, 0.19, 0.29] });
    k.add(ball(1, 8, 6), white, 0, 0.47, 0.02, { s: [0.17, 0.12, 0.24], ol: false });
    k.part(9, [0, 0.64, -0.26]).add(cone(0.05, 0.12, 6), white, 0, 0.7, -0.3, { rx: -0.7 });
    for (const [sx, sz, pt] of [[1, 1, 2], [-1, -1, 2], [-1, 1, 3], [1, -1, 3]]) {
      const x = sx * 0.1, z = sz * 0.16;
      k.part(pt, [x, 0.46, z]);
      k.add(cyl(0.045, 0.035, 0.42), white, x, 0.25, z);
      k.add(cyl(0.036, 0.042, 0.07), dark, x, 0.035, z);
    }
    k.part(1, [0, 0.62, 0.2]);
    k.add(cyl(0.08, 0.1, 0.3), white, 0, 0.76, 0.28, { rx: 0.5 });
    k.add(ball(1, 12, 8), white, 0, 0.92, 0.36, { s: [0.12, 0.12, 0.14] });
    k.add(ball(1, 10, 6), white, 0, 0.87, 0.48, { s: [0.075, 0.07, 0.08] });
    k.add(ball(0.025, 6, 4), 0x7a5a50, 0, 0.88, 0.555, { ol: false });
    k.add(cone(0.035, 0.12, 6), white, 0, 0.75, 0.47, { rx: Math.PI });
    for (const s of [-1, 1]) {
      k.add(cone(0.032, 0.16, 6), horn, s * 0.06, 1.06, 0.31, { rx: -0.55, rz: -s * 0.25 });
      k.add(ball(1, 6, 4), white, s * 0.14, 0.97, 0.33, { s: [0.075, 0.025, 0.035], rz: s * 0.3 });
      k.eye(s * 0.072, 0.95, 0.455, 0.028, 0x3a2a14);
    }
    return { thick: 0.016 };
  },
  squirrel(k) {
    const fur = 0xc8642d, light = 0xf6dfb8, tail = 0xe08a45;
    k.add(ball(1, 10, 8), fur, 0, 0.16, 0, { s: [0.1, 0.14, 0.11], rx: -0.3 });
    k.add(ball(1, 8, 6), light, 0, 0.15, 0.06, { s: [0.07, 0.1, 0.06], rx: -0.3, ol: false });
    for (const s of [-1, 1]) {
      k.add(ball(1, 6, 4), fur, s * 0.06, 0.03, 0.0, { s: [0.04, 0.035, 0.08] });
      k.add(ball(0.028, 6, 4), light, s * 0.045, 0.17, 0.1, { ol: false });
    }
    // the big curled tail: a thick arc up the back with a curl at the top, a pale tip
    k.part(9, [0, 0.08, -0.08]);
    k.add(new THREE.TorusGeometry(0.11, 0.055, 6, 12, Math.PI * 1.35), tail, 0, 0.2, -0.17, { ry: Math.PI / 2, rz: -0.55 });
    k.add(ball(1, 8, 6), tail, 0, 0.09, -0.14, { s: [0.06, 0.06, 0.07] });
    k.add(ball(1, 8, 6), light, 0, 0.27, -0.08, { s: [0.05, 0.05, 0.05] });
    k.part(1, [0, 0.26, 0.04]);
    k.add(ball(1, 10, 8), fur, 0, 0.33, 0.07, { s: [0.095, 0.09, 0.1] });
    k.add(ball(1, 8, 6), light, 0, 0.31, 0.13, { s: [0.06, 0.05, 0.05], ol: false });
    k.add(ball(0.017, 6, 4), INK, 0, 0.325, 0.177, { ol: false });
    for (const s of [-1, 1]) {
      k.add(cone(0.03, 0.08, 5), fur, s * 0.055, 0.43, 0.05, { rz: -s * 0.25 });
      k.eye(s * 0.048, 0.35, 0.145, 0.022);
    }
    return { thick: 0.011 };
  },
  rabbit(k) {
    const fur = 0xc9b8a3, light = 0xfbf6ee, pink = 0xf2a6a6;
    k.add(ball(1, 12, 8), fur, 0, 0.14, -0.02, { s: [0.14, 0.13, 0.17] });
    k.add(ball(1, 8, 6), light, 0, 0.11, 0.04, { s: [0.1, 0.08, 0.12], ol: false });
    for (const s of [-1, 1]) {
      k.add(ball(1, 6, 4), fur, s * 0.08, 0.03, -0.02, { s: [0.04, 0.03, 0.09] });
      k.add(ball(1, 6, 4), light, s * 0.05, 0.03, 0.12, { s: [0.03, 0.025, 0.04] });
    }
    k.part(9, [0, 0.14, -0.17]).add(ball(0.05, 8, 6), 0xffffff, 0, 0.17, -0.2);
    k.part(1, [0, 0.2, 0.1]);
    k.add(ball(1, 12, 8), fur, 0, 0.27, 0.15, { s: [0.105, 0.095, 0.1] });
    k.add(ball(1, 8, 6), light, 0, 0.24, 0.22, { s: [0.055, 0.04, 0.04], ol: false });
    k.add(ball(0.017, 6, 4), pink, 0, 0.265, 0.248, { ol: false });
    for (const s of [-1, 1]) {
      k.add(ball(1, 8, 6), fur, s * 0.045, 0.42, 0.1, { s: [0.035, 0.12, 0.022], rz: -s * 0.18, rx: -0.25 });
      k.add(ball(1, 6, 4), pink, s * 0.046, 0.42, 0.112, { s: [0.02, 0.09, 0.01], rz: -s * 0.18, rx: -0.25, ol: false });
      k.eye(s * 0.058, 0.295, 0.215, 0.021);
    }
    return { thick: 0.012 };
  },
  butterfly(k) {
    const body = 0x3a2a22;
    k.add(cyl(0.016, 0.012, 0.16, 6), body, 0, 0, 0, { rx: Math.PI / 2 });
    k.add(ball(0.022, 6, 4), body, 0, 0.005, 0.09);
    for (const s of [-1, 1]) {
      k.add(cyl(0.003, 0.003, 0.09, 3), body, s * 0.025, 0.04, 0.13, { rx: 0.7, rz: -s * 0.4, ol: false });
      k.part(s > 0 ? 5 : 6, [s * 0.01, 0, 0]);
      k.add(ball(1, 8, 3), 0xffffff, s * 0.085, 0, 0.035, { s: [0.085, 0.004, 0.075], ry: s * 0.35 });
      k.add(ball(1, 8, 3), 0xffffff, s * 0.065, 0, -0.05, { s: [0.06, 0.004, 0.05], ry: -s * 0.4 });
      k.add(ball(1, 6, 3), 0x2a2118, s * 0.11, 0.004, 0.05, { s: [0.018, 0.003, 0.018], ol: false });
      k.part(0);
    }
    return { thick: 0.008 };
  },
  duck(k) {
    const body = 0xe8e0cf, chest = 0xa0623a, head = 0x2f8a4e, bill = 0xf2a33a, wing = 0xb7a58b;
    k.add(ball(1, 12, 8), body, 0, 0.15, 0, { s: [0.15, 0.115, 0.21] });
    k.add(ball(1, 8, 6), chest, 0, 0.16, 0.1, { s: [0.12, 0.1, 0.11] });
    k.add(cone(0.06, 0.12, 6), 0x3b3a36, 0, 0.21, -0.2, { rx: -1.0 });
    for (const [s, pt] of [[1, 2], [-1, 3]]) {
      k.part(pt, [s * 0.06, 0.08, 0]);
      k.add(cyl(0.012, 0.012, 0.08, 4), bill, s * 0.06, 0.04, 0, { ol: false });
      k.add(box(0.06, 0.012, 0.07), bill, s * 0.06, 0.006, 0.02);
    }
    for (const [s, pt] of [[1, 5], [-1, 6]]) k.part(pt, [s * 0.11, 0.2, 0]).add(ball(1, 8, 5), wing, s * 0.12, 0.17, -0.03, { s: [0.04, 0.07, 0.14] });
    k.part(1, [0, 0.2, 0.12]);
    k.add(cyl(0.045, 0.055, 0.1), head, 0, 0.25, 0.15, { rx: 0.2 });
    k.add(ball(1, 10, 8), head, 0, 0.33, 0.16, { s: [0.085, 0.085, 0.095] });
    k.add(cyl(0.05, 0.05, 0.018, 8), 0xffffff, 0, 0.255, 0.155, { rx: 0.2, ol: false });
    k.add(ball(1, 8, 5), bill, 0, 0.31, 0.27, { s: [0.045, 0.018, 0.065] });
    for (const s of [-1, 1]) k.eye(s * 0.055, 0.35, 0.21, 0.017);
    return { thick: 0.012 };
  },
  duckling(k) {
    const fuzz = 0xffd84a, bill = 0xf2973a;
    k.add(ball(1, 10, 7), fuzz, 0, 0.085, 0, { s: [0.085, 0.075, 0.105] });
    k.add(cone(0.03, 0.05, 5), fuzz, 0, 0.11, -0.1, { rx: -1.1 });
    for (const [s, pt] of [[1, 2], [-1, 3]]) k.part(pt, [s * 0.035, 0.04, 0]).add(box(0.035, 0.01, 0.045), bill, s * 0.035, 0.005, 0.015);
    for (const [s, pt] of [[1, 5], [-1, 6]]) k.part(pt, [s * 0.06, 0.1, 0]).add(ball(1, 6, 4), 0xf5c636, s * 0.07, 0.09, -0.01, { s: [0.02, 0.035, 0.06] });
    k.part(1, [0, 0.12, 0.05]);
    k.add(ball(1, 10, 7), fuzz, 0, 0.175, 0.06, { s: [0.065, 0.062, 0.065] });
    k.add(ball(1, 6, 4), bill, 0, 0.16, 0.13, { s: [0.03, 0.012, 0.035] });
    for (const s of [-1, 1]) k.eye(s * 0.035, 0.19, 0.105, 0.013);
    return { thick: 0.009 };
  },
  seaturtle(k) {
    const shell = 0x4e9a6a, plate = 0x3c7c55, skin = 0xa7d8a8, belly = 0xf0e3b5;
    k.add(dome(1, 14), shell, 0, 0.06, 0, { s: [0.27, 0.13, 0.31] });
    k.add(ball(1, 12, 4), belly, 0, 0.06, 0, { s: [0.26, 0.035, 0.3] });
    for (const [x, z, r] of [[0, 0.05, 0.08], [0.11, -0.04, 0.06], [-0.11, -0.04, 0.06], [0.1, 0.12, 0.05], [-0.1, 0.12, 0.05], [0, -0.14, 0.06]]) {
      const y = 0.06 + 0.13 * Math.sqrt(Math.max(0, 1 - (x / 0.27) ** 2 - (z / 0.31) ** 2));
      k.add(ball(r, 8, 4), plate, x, y - 0.012, z, { s: [1, 0.35, 1], ol: false });
    }
    for (const [s, pt] of [[1, 7], [-1, 8]]) {
      k.part(pt, [s * 0.2, 0.06, 0.13]).add(ball(1, 8, 4), skin, s * 0.3, 0.05, 0.12, { s: [0.15, 0.022, 0.06], ry: -s * 0.45 });
      k.part(0).add(ball(1, 6, 4), skin, s * 0.2, 0.05, -0.24, { s: [0.08, 0.02, 0.04], ry: s * 0.6 });
    }
    k.part(1, [0, 0.08, 0.26]);
    k.add(ball(1, 10, 7), skin, 0, 0.1, 0.36, { s: [0.075, 0.065, 0.095] });
    for (const s of [-1, 1]) k.eye(s * 0.048, 0.125, 0.41, 0.019);
    return { thick: 0.013 };
  },
  crab(k) {
    const red = 0xe2553a, dark = 0xb53a27;
    k.add(ball(1, 12, 7), red, 0, 0.12, 0, { s: [0.2, 0.09, 0.15] });
    for (const s of [-1, 1]) {
      k.add(cyl(0.014, 0.014, 0.09, 5), red, s * 0.05, 0.22, 0.1, { ol: false });
      k.eye(s * 0.05, 0.27, 0.1, 0.026);
      k.part(s > 0 ? 5 : 6, [s * 0.15, 0.12, 0.08]);
      k.add(box(0.12, 0.04, 0.04), red, s * 0.2, 0.12, 0.11, { ry: s * 0.5 });
      k.add(ball(1, 8, 5), dark, s * 0.26, 0.13, 0.18, { s: [0.07, 0.05, 0.06] });
      [-0.08, 0, 0.08].forEach((z, i) => {
        const pt = (i % 2 === 0) === (s > 0) ? 7 : 8;
        k.part(pt, [s * 0.15, 0.11, z]).add(box(0.15, 0.025, 0.025), dark, s * 0.22, 0.075, z, { rz: s * -0.55 });
      });
      k.part(0);
    }
    return { thick: 0.012 };
  },
  lizard(k) {
    const green = 0x7ccf4f, belly = 0xe9f08a, spot = 0xf29b38;
    k.add(ball(1, 10, 6), green, 0, 0.07, 0, { s: [0.08, 0.05, 0.19] });
    k.add(ball(1, 8, 4), belly, 0, 0.045, 0, { s: [0.06, 0.025, 0.16], ol: false });
    for (const [x, z] of [[0.03, 0.06], [-0.035, -0.02], [0.025, -0.1]]) k.add(ball(0.018, 6, 4), spot, x, 0.115, z, { s: [1, 0.4, 1], ol: false });
    for (const [sx, sz, pt] of [[1, 1, 7], [-1, -1, 7], [-1, 1, 8], [1, -1, 8]]) {
      const x = sx * 0.06, z = sz * 0.1;
      k.part(pt, [x, 0.06, z]);
      k.add(cyl(0.016, 0.014, 0.09, 5), green, x + sx * 0.05, 0.045, z, { rz: sx * 1.1 });
      k.add(ball(1, 6, 4), green, x + sx * 0.095, 0.012, z + 0.01, { s: [0.025, 0.012, 0.03] });
    }
    k.part(4, [0, 0.065, -0.16]).add(cyl(0.042, 0.006, 0.34, 6), green, 0, 0.055, -0.32, { rx: Math.PI / 2 + 0.06 });
    k.part(1, [0, 0.075, 0.16]);
    k.add(ball(1, 10, 6), green, 0, 0.085, 0.24, { s: [0.065, 0.048, 0.09] });
    k.add(box(0.05, 0.006, 0.02), 0x2a2118, 0, 0.068, 0.315, { ol: false });
    for (const s of [-1, 1]) k.eye(s * 0.045, 0.115, 0.26, 0.022);
    return { thick: 0.011 };
  },
  frog(k) {
    const green = 0x5cbf3a, belly = 0xdaf2a6, dark = 0x3e8f2a;
    k.part(1, [0, 0.08, 0]);
    k.add(ball(1, 12, 8), green, 0, 0.09, 0, { s: [0.13, 0.085, 0.13] });
    k.add(ball(1, 8, 5), belly, 0, 0.07, 0.04, { s: [0.1, 0.055, 0.1], ol: false });
    for (const [x, z] of [[0.05, -0.05], [-0.06, -0.02], [0, -0.09]]) k.add(ball(0.022, 6, 4), dark, x, 0.165, z, { s: [1, 0.35, 1], ol: false });
    k.add(box(0.1, 0.006, 0.01), 0x2a2118, 0, 0.085, 0.13, { ol: false });
    for (const s of [-1, 1]) {   // big round eyes on top: a green lid, a white eyeball, a black pupil
      k.add(ball(0.06, 10, 7), green, s * 0.065, 0.16, 0.05);
      k.add(ball(0.048, 10, 7), 0xffffff, s * 0.07, 0.185, 0.07, { ol: false, eye: [s * 0.07, 0.185, 0.07] });
      k.eye(s * 0.075, 0.19, 0.105, 0.025);
    }
    k.part(0);
    for (const s of [-1, 1]) {
      k.add(ball(1, 8, 5), green, s * 0.12, 0.05, -0.05, { s: [0.05, 0.04, 0.09] });
      k.add(ball(1, 6, 4), dark, s * 0.13, 0.01, 0.02, { s: [0.04, 0.012, 0.05] });
      k.add(cyl(0.018, 0.016, 0.07, 5), green, s * 0.07, 0.035, 0.09);
      k.add(ball(1, 6, 4), dark, s * 0.075, 0.006, 0.11, { s: [0.03, 0.01, 0.03] });
    }
    return { thick: 0.011 };
  },
  turtle(k) {
    const shell = 0x7b6a3a, plate = 0x5c4f26, rim = 0xd9c27a, skin = 0xa8b84f;
    k.add(dome(1, 12), shell, 0, 0.07, 0, { s: [0.19, 0.13, 0.23] });
    k.add(cyl(1, 1, 1, 14), rim, 0, 0.07, 0, { s: [0.2, 0.025, 0.24] });
    for (const [x, z, r] of [[0, 0.02, 0.06], [0.08, -0.06, 0.045], [-0.08, -0.06, 0.045], [0.07, 0.09, 0.04], [-0.07, 0.09, 0.04]]) {
      const y = 0.07 + 0.13 * Math.sqrt(Math.max(0, 1 - (x / 0.19) ** 2 - (z / 0.23) ** 2));
      k.add(ball(r, 8, 4), plate, x, y - 0.01, z, { s: [1, 0.35, 1], ol: false });
    }
    for (const [sx, sz, pt] of [[1, 1, 2], [-1, -1, 2], [-1, 1, 3], [1, -1, 3]]) {
      const x = sx * 0.12, z = sz * 0.13;
      k.part(pt, [x, 0.07, z]).add(cyl(0.032, 0.03, 0.08, 6), skin, x, 0.035, z);
    }
    k.part(0).add(cone(0.02, 0.06, 5), skin, 0, 0.05, -0.25, { rx: -1.5 });
    k.part(1, [0, 0.07, 0.18]);
    k.add(ball(1, 10, 7), skin, 0, 0.1, 0.27, { s: [0.06, 0.055, 0.075] });
    for (const s of [-1, 1]) k.eye(s * 0.04, 0.12, 0.31, 0.017);
    return { thick: 0.012 };
  },
  toucan(k) {
    const black = 0x26262b, chest = 0xfff3c4, beak = 0xff9a1a, tip = 0xe8452c, ring = 0x5cb8ff, foot = 0x6d8aa6;
    k.add(ball(1, 10, 8), black, 0, 0.22, 0, { s: [0.1, 0.14, 0.11], rx: -0.3 });
    k.add(ball(1, 8, 6), chest, 0, 0.28, 0.065, { s: [0.075, 0.075, 0.05], ol: false });
    k.add(box(0.07, 0.02, 0.16), black, 0, 0.11, -0.12, { rx: 0.7 });
    for (const s of [-1, 1]) k.add(box(0.03, 0.08, 0.05), foot, s * 0.04, 0.04, 0.02);
    for (const [s, pt] of [[1, 5], [-1, 6]]) k.part(pt, [s * 0.08, 0.3, 0]).add(ball(1, 8, 5), black, s * 0.095, 0.22, -0.03, { s: [0.03, 0.1, 0.085], rx: -0.3 });
    k.part(1, [0, 0.3, 0.02]);
    k.add(ball(1, 10, 8), black, 0, 0.37, 0.03, { s: [0.085, 0.085, 0.09] });
    k.add(ball(1, 10, 6), beak, 0, 0.355, 0.17, { s: [0.04, 0.05, 0.12] });
    k.add(ball(1, 8, 5), tip, 0, 0.345, 0.27, { s: [0.022, 0.03, 0.03] });
    k.add(box(0.012, 0.03, 0.18), 0x7fcf6a, 0, 0.39, 0.16, { ol: false });
    for (const s of [-1, 1]) {
      k.add(ball(1, 8, 5), ring, s * 0.062, 0.385, 0.07, { s: [0.012, 0.03, 0.03], ol: false });
      k.eye(s * 0.07, 0.385, 0.075, 0.016);
    }
    return { thick: 0.012 };
  },
  monkey(k) {
    const fur = 0x8a5a33, face = 0xebc99c;
    k.add(ball(1, 10, 8), fur, 0, 0.18, 0, { s: [0.12, 0.14, 0.11] });
    k.add(ball(1, 8, 6), face, 0, 0.17, 0.065, { s: [0.08, 0.09, 0.05], ol: false });
    for (const s of [-1, 1]) {
      k.add(ball(1, 8, 5), fur, s * 0.07, 0.06, 0.07, { s: [0.05, 0.045, 0.09] });
      k.add(ball(0.03, 6, 4), face, s * 0.07, 0.035, 0.15);
    }
    k.part(4, [0, 0.08, -0.1]);
    k.add(cyl(0.02, 0.02, 0.2, 5), fur, 0, 0.06, -0.19, { rx: Math.PI / 2 });
    k.add(cyl(0.02, 0.018, 0.16, 5), fur, 0, 0.13, -0.3, { rx: 0.2 });
    k.add(ball(0.03, 6, 4), fur, 0, 0.21, -0.27);
    for (const [s, pt] of [[1, 5], [-1, 6]]) {
      k.part(pt, [s * 0.1, 0.25, 0.02]);
      k.add(cyl(0.025, 0.022, 0.18, 5), fur, s * 0.13, 0.16, 0.03, { rz: s * 0.15 });
      k.add(ball(0.032, 6, 4), face, s * 0.145, 0.07, 0.04);
    }
    k.part(1, [0, 0.29, 0]);
    k.add(ball(1, 12, 8), fur, 0, 0.39, 0.02, { s: [0.11, 0.1, 0.1] });
    k.add(ball(1, 10, 6), face, 0, 0.375, 0.085, { s: [0.08, 0.07, 0.045], ol: false });
    k.add(ball(1, 8, 5), face, 0, 0.35, 0.115, { s: [0.045, 0.03, 0.03] });
    k.add(box(0.03, 0.005, 0.01), 0x5a3a22, 0, 0.343, 0.145, { ol: false });
    for (const s of [-1, 1]) {
      k.add(ball(1, 8, 5), fur, s * 0.115, 0.4, 0.01, { s: [0.045, 0.045, 0.015] });
      k.add(ball(1, 6, 4), face, s * 0.118, 0.4, 0.02, { s: [0.028, 0.028, 0.008], ol: false });
      k.eye(s * 0.035, 0.395, 0.12, 0.018);
    }
    return { thick: 0.012 };
  },
  hawk(k) {
    const brown = 0x7a4a2a, head = 0xf1e6cf, beak = 0xf5c242, tail = 0xb55a2c, tip = 0x3b2a1e;
    k.add(ball(1, 10, 7), brown, 0, 0, 0, { s: [0.09, 0.08, 0.22] });
    k.add(ball(1, 8, 5), 0xe3cfa8, 0, -0.025, 0.04, { s: [0.06, 0.05, 0.13], ol: false });
    k.add(ball(1, 10, 3), tail, 0, 0, -0.27, { s: [0.09, 0.012, 0.11] });
    k.part(1, [0, 0.02, 0.15]);
    k.add(ball(0.085, 10, 7), head, 0, 0.04, 0.21);
    k.add(cone(0.028, 0.08, 5), beak, 0, 0.025, 0.3, { rx: Math.PI / 2 + 0.3 });
    for (const s of [-1, 1]) k.eye(s * 0.045, 0.065, 0.26, 0.017);
    for (const [s, pt] of [[1, 5], [-1, 6]]) {
      k.part(pt, [s * 0.06, 0.02, 0]);
      k.add(ball(1, 10, 3), brown, s * 0.33, 0.02, 0, { s: [0.3, 0.016, 0.11] });
      k.add(ball(1, 8, 3), tip, s * 0.6, 0.02, -0.02, { s: [0.06, 0.013, 0.075] });
    }
    return { thick: 0.016 };
  },
};

// gait: walk, hop, fly (flutter), soar (circle high)   medium: land, both (shallow water too), water (swims, waddles
// ashore), air   s: toy scale   walk / run: units a second strolling and moving clear   stride: units a full step cycle
// swing: leg swing (radians)   hopH, hopLen: a hop's height and length   shy: extra room kept from a machine
// step: biggest height change over half a unit   graze: head down to nibble   h, r: tap size   voice: [pitch, shape]
// side: walks sideways (crab)   leap: can bound clear when cornered   draft: how deep it sits when swimming
const KINDS = {
  deer: { gait: 'walk', medium: 'land', s: 0.95, walk: 0.7, run: 2.9, stride: 0.75, swing: 0.5, shy: 1.8, step: 0.4, graze: 1.35, h: 1.1, r: 0.4, voice: [0.8, 0], leap: 1 },
  goat: { gait: 'walk', medium: 'land', s: 0.95, walk: 0.6, run: 2.7, stride: 0.6, swing: 0.5, shy: 1.6, step: 0.95, graze: 1.2, h: 1.05, r: 0.4, voice: [0.95, 2], leap: 1 },
  squirrel: { gait: 'hop', medium: 'land', s: 1.35, walk: 1.0, run: 3.0, hopH: 0.13, hopLen: 0.32, shy: 1.4, step: 0.5, graze: 0.4, h: 0.45, r: 0.2, voice: [1.7, 1], leap: 1 },
  rabbit: { gait: 'hop', medium: 'land', s: 1.3, walk: 0.9, run: 3.0, hopH: 0.15, hopLen: 0.4, shy: 1.5, step: 0.45, graze: 0.5, h: 0.5, r: 0.22, voice: [1.4, 0], leap: 1 },
  butterfly: { gait: 'fly', medium: 'air', s: 1.7, walk: 0.7, run: 1.8, shy: 1.2, h: 0.1, r: 0.2, voice: [2.1, 1] },
  duck: { gait: 'walk', medium: 'water', s: 1.25, walk: 0.5, run: 2.6, stride: 0.3, swing: 0.6, shy: 1.4, step: 0.35, graze: 0.7, h: 0.42, r: 0.25, voice: [1.0, 3], leap: 1, draft: 0.09, waddle: 1 },
  duckling: { gait: 'walk', medium: 'water', s: 1.25, walk: 0.6, run: 2.7, stride: 0.2, swing: 0.7, shy: 1.4, step: 0.35, graze: 0.5, h: 0.25, r: 0.15, voice: [1.9, 0], leap: 1, draft: 0.05, waddle: 1 },
  seaturtle: { gait: 'walk', medium: 'both', s: 1.25, walk: 0.35, run: 1.2, stride: 0.5, swing: 0.45, shy: 2.4, step: 0.35, graze: 0.25, h: 0.25, r: 0.35, voice: [0.75, 0], leap: 0, draft: 0.12 },
  crab: { gait: 'walk', medium: 'both', s: 1.15, walk: 0.8, run: 2.7, stride: 0.25, swing: 0.45, shy: 1.4, step: 0.4, h: 0.3, r: 0.25, voice: [1.3, 1], leap: 1, side: 1, draft: 0.3 },
  lizard: { gait: 'walk', medium: 'land', s: 1.25, walk: 1.0, run: 3.2, stride: 0.3, swing: 0.6, shy: 1.4, step: 0.5, h: 0.15, r: 0.25, voice: [1.8, 1], leap: 1 },
  frog: { gait: 'hop', medium: 'both', s: 1.3, walk: 0.8, run: 2.8, hopH: 0.2, hopLen: 0.5, shy: 1.4, step: 0.5, h: 0.22, r: 0.2, voice: [0.6, 2], leap: 1, draft: 0.06 },
  turtle: { gait: 'walk', medium: 'both', s: 1.25, walk: 0.3, run: 1.1, stride: 0.3, swing: 0.5, shy: 2.4, step: 0.35, graze: 0.3, h: 0.22, r: 0.27, voice: [0.85, 0], leap: 0, draft: 0.1 },
  toucan: { gait: 'hop', medium: 'land', s: 1.4, walk: 0.8, run: 2.8, hopH: 0.12, hopLen: 0.3, shy: 1.4, step: 0.5, graze: 0.5, h: 0.5, r: 0.22, voice: [1.15, 1], leap: 1, flap: 1.1 },
  monkey: { gait: 'hop', medium: 'land', s: 1.35, walk: 0.9, run: 3.0, hopH: 0.1, hopLen: 0.35, shy: 1.4, step: 0.6, h: 0.55, r: 0.25, voice: [1.35, 0], leap: 1, flap: 2.2 },
  hawk: { gait: 'soar', medium: 'air', s: 1.5, walk: 1.7, run: 1.7, shy: 0, h: 0.1, r: 0.7, voice: [1.6, 4] },
};

// the usual mix in each kind of land: [kind, how many, { young, n, s }] (young follow their parent in a line)
export const BIOMES = {
  forest: [['deer', 1, { young: 'deer', n: 1, s: 0.7 }], ['deer', 1], ['squirrel', 3]],
  meadow: [['rabbit', 3], ['butterfly', 3]],
  lake: [['duck', 1, { young: 'duckling', n: 3 }], ['duck', 1]],
  river: [['duck', 1, { young: 'duckling', n: 2 }]],
  beach: [['seaturtle', 1], ['crab', 1, { young: 'crab', n: 2, s: 0.6 }]],
  desert: [['lizard', 3]],
  mountain: [['goat', 1, { young: 'goat', n: 1, s: 0.65 }], ['goat', 1]],
  swamp: [['frog', 3], ['turtle', 1]],
  jungle: [['toucan', 2], ['monkey', 2]],
  canyon: [['hawk', 1], ['lizard', 1]],
};
BIOMES.snow = BIOMES.mountain;
const DEFAULT_N = { deer: 2, goat: 2, squirrel: 2, rabbit: 3, butterfly: 3, duck: 2, duckling: 3, seaturtle: 1, crab: 3, lizard: 2, frog: 3, turtle: 1, toucan: 2, monkey: 2, hawk: 1 };
export const ANIMAL_KINDS = Object.keys(KINDS);

// ------------------------------------------------------------------ the animals
export function createAnimals({ scene, sand = null, height, water, inside, areas = [], fleet = [], audio = null, camera = null, view, playing } = {}) {
  const H = height || (sand ? (x, z) => sand.heightAt(x, z) : () => 0);
  const W = water || (sand ? (x, z) => sand.sample(sand.w, x, z) : () => 0);
  const IN = inside || (sand ? (x, z) => sand.inside(x, z, 1.2) : () => true);
  const isPlaying = playing || (() => true);
  const camDir = new THREE.Vector3(-Math.sin(AZ), -0.6, -Math.cos(AZ)).normalize();
  const viewOf = view || (() => {
    if (!camera) return { x: 0, z: 0, r: 1e6 };
    camera.getWorldDirection(camDir);
    const t = -camera.position.y / (camDir.y || -1);
    return { x: camera.position.x + camDir.x * t, z: camera.position.z + camDir.z * t, r: camera.isOrthographicCamera ? (camera.right - camera.left) / 2 / camera.zoom : 30 };
  });

  const MC = [];   // the machines, as the animals see them
  let velT = 0, siteBusy = false, anyMoving = false;
  const group = new THREE.Group(); group.name = 'animals';
  if (scene) scene.add(group);
  const list = [];
  const meshes = new Map();   // kind -> { mesh, anim, anim2, n, dirty }

  // ---- spawning ----
  function okAt(sp, x, z) {
    if (!IN(x, z)) return false;
    if (sp.medium === 'air' || sp.medium === 'water') return true;
    const w = W(x, z);
    return sp.medium === 'land' ? w < 0.035 : w < 0.45;
  }
  // another walker or swimmer already standing there (birds in the air do not count)
  function crowded(sp, sc, x, z, self) {
    if (sp.medium === 'air') return false;
    for (const q of list) {
      if (q === self || q.mode === 'away' || q.sp.medium === 'air' || q.leader === self || (self && self.leader === q)) continue;
      const room = (sp.r * sc + q.sp.r * q.s) * 1.15 + 0.15;
      if (Math.abs(q.x - x) < room && Math.abs(q.z - z) < room && Math.hypot(q.x - x, q.z - z) < room) return true;
    }
    return false;
  }
  function spotIn(sp, area, wantWater, clearOf = 2.2) {
    let fall = null;
    for (let t = 0; t < 40; t++) {
      const a = rnd(0, TAU), r = area.r * Math.sqrt(Math.random());
      const x = area.x + Math.sin(a) * r, z = area.z + Math.cos(a) * r;
      if (!okAt(sp, x, z) || hard(x, z) < clearOf) continue;
      if (t < 30 && crowded(sp, sp.s, x, z, null)) continue;
      if (wantWater && W(x, z) < 0.12 && t < 30) { fall = fall || [x, z]; continue; }
      return [x, z];
    }
    return fall;
  }
  function add(kind, area, leader = null, scale = 1) {
    const sp = KINDS[kind];
    if (!sp) return null;
    let at = null;
    if (leader) {
      const prev = list.filter((q) => q.leader === leader).pop() || leader;
      at = [prev.x - Math.sin(prev.yaw) * 0.4 + rnd(-0.05, 0.05), prev.z - Math.cos(prev.yaw) * 0.4];
      if (!okAt(sp, at[0], at[1])) at = [leader.x, leader.z];
    } else at = spotIn(sp, area, sp.medium === 'water');
    if (!at) at = [area.x, area.z];
    const a = {
      kind, sp, area, leader, s: sp.s * scale * rnd(0.93, 1.07), x: at[0], z: at[1], y: 0, yaw: leader ? leader.yaw : rnd(0, TAU),
      mode: 'rest', t: rnd(0.5, 4), tx: 0, tz: 0, v: 0, want: 0, dx: 0, dz: 1, fleeT: 0,
      phase: rnd(0, TAU), amp: 0, lift: 0, sy: 1, pitch: 0, roll: 0, hy: 0, hp: 0, wy: 0, wp: 0, tail: 0, flap: 0,
      fade: 1, eye: 1, blink: rnd(1, 5), happy: 0, look: null, near: false, swim: false, ph: rnd(0, TAU),
      alt: 0, talt: 0, landed: false, ang: rnd(0, TAU), rad: 0, cy: 0, leapT: 0, leapDur: 0, l0: [0, 0, 0], l1: [0, 0, 0], arc: 0, color: null,
    };
    if (sp.gait === 'fly') {
      a.alt = rnd(0.4, 1.1); a.talt = a.alt; a.tx = a.x; a.tz = a.z;
      a.color = new THREE.Color().setHSL([0.08, 0.13, 0.58, 0.85, 0.0][list.length % 5], 0.85, 0.62);
    }
    if (sp.gait === 'soar') { a.rad = Math.max(2.5, area.r * 0.7); a.cy = H(area.x, area.z); }
    a.y = groundY(a);
    list.push(a);
    if (!meshes.has(kind)) meshes.set(kind, null);
    return a;
  }
  gather(0);
  for (const ar of areas) {
    const mix = BIOMES[ar.kind];
    if (mix) {
      for (const [kind, n, fam] of mix) for (let i = 0; i < n; i++) {
        const lead = add(kind, ar);
        if (lead && fam) for (let j = 0; j < fam.n; j++) add(fam.young, ar, lead, fam.s ?? 1);
      }
    } else if (KINDS[ar.kind]) for (let i = 0; i < (ar.n ?? DEFAULT_N[ar.kind] ?? 1); i++) add(ar.kind, ar);
  }

  // one instanced mesh per kind
  const cap = {};
  for (const a of list) cap[a.kind] = (cap[a.kind] || 0) + 1;
  for (const kind of meshes.keys()) {
    const kit = new Kit();
    const { thick } = M[kind](kit);
    const geo = kit.build(thick);
    const n = cap[kind];
    const anim = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage);
    const anim2 = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aAnim', anim); geo.setAttribute('aAnim2', anim2);
    const mesh = new THREE.InstancedMesh(geo, material(), n);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.count = 0; mesh.visible = false;
    mesh.frustumCulled = false;   // the animals hide themselves when off screen
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.name = 'animal-' + kind;
    if (kind === 'butterfly') mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage);
    group.add(mesh);
    meshes.set(kind, { mesh, anim, anim2, dirty: true });
  }

  // ---- ground and water ----
  function groundY(a) {
    const sp = a.sp, h = H(a.x, a.z);
    if (sp.medium === 'air') return h;
    const w = sp.draft ? W(a.x, a.z) : 0;
    a.swim = !!sp.draft && w > sp.draft * a.s;
    return a.swim ? h + w - sp.draft * a.s : h;
  }
  function stepOk(sp, x0, z0, x1, z1) {
    if (!okAt(sp, x1, z1)) return false;
    if (W(x1, z1) > 0.05 && sp.medium !== 'land') return true;
    const d = Math.hypot(x1 - x0, z1 - z0) || 0.01;
    return Math.abs(H(x1, z1) - H(x0, z0)) <= sp.step * Math.max(1, d / 0.5);
  }

  // ---- the machines: where they are, where they are heading, how much room they need ----
  function gather(dt) {
    velT += dt;
    const upd = velT >= 0.1;
    siteBusy = false; anyMoving = false;
    MC.length = fleet.length;
    for (let i = 0; i < fleet.length; i++) {
      const m = fleet[i], p = m.root.position;
      let c = MC[i];
      if (!c || c.m !== m) c = MC[i] = { m, x: p.x, z: p.z, px: p.x, pz: p.z, vx: 0, vz: 0, rad: 2, keep: 2 };
      // working: busy and not a sleeping machine settling on its springs
      const busy = !!m.root.userData.busy, work = busy && m.state !== 'asleep' && m.state !== 'sleeping' && !m.parked;
      if (work) { anyMoving = true; siteBusy = true; }
      if (upd) { const k = 1 / velT; c.vx = (p.x - c.px) * k; c.vz = (p.z - c.pz) * k; c.px = p.x; c.pz = p.z; }
      if (busy && (Math.abs(c.vx) > 0.05 || Math.abs(c.vz) > 0.05)) anyMoving = true;
      c.x = p.x; c.z = p.z;
      c.rad = m.radius ?? 1.9;
      c.keep = work ? Math.max(c.rad, REACH[m.kind] || 0) : c.rad;
      if (!busy && upd) { c.vx = 0; c.vz = 0; }
    }
    if (upd) velT = 0;
  }
  // the room left between (x, z) and the nearest machine's keep-off circle, now and a second or so ahead (out: way out)
  function threat(x, z, shy, out) {
    let worst = 1e9;
    for (const c of MC) {
      // far off: a cheap bound is enough (it can only be the nearest if nothing is close)
      const sp = Math.abs(c.vx) + Math.abs(c.vz), dx0 = Math.abs(x - c.x), dz0 = Math.abs(z - c.z), reach = c.keep + shy + sp * 1.2 + 4;
      if (dx0 > reach || dz0 > reach) {
        const e = Math.max(dx0, dz0) - c.keep - shy - sp * 1.2;
        if (e < worst) { worst = e; if (out) { const d = Math.hypot(x - c.x, z - c.z) || 1; out[0] = (x - c.x) / d; out[1] = (z - c.z) / d; } }
        continue;
      }
      for (const t of AHEAD) {
        const cx = c.x + c.vx * t, cz = c.z + c.vz * t, dx = x - cx, dz = z - cz, d = Math.hypot(dx, dz);
        const e = d - c.keep - shy * (t ? 0.8 : 1);
        if (e < worst) { worst = e; if (out) { out[0] = d > 1e-6 ? dx / d : 1; out[1] = d > 1e-6 ? dz / d : 0; } }
        if (!c.vx && !c.vz) break;
      }
    }
    return worst;
  }
  function hard(x, z, ahead = 0) {   // how far outside the nearest machine's own footprint (now, or now and a moment ahead)
    let best = 1e9;
    for (const c of MC) {
      let e = Math.hypot(x - c.x, z - c.z) - c.rad;
      if (ahead && (c.vx || c.vz)) e = Math.min(e, Math.hypot(x - c.x - c.vx * ahead, z - c.z - c.vz * ahead) - c.rad);
      if (e < best) best = e;
    }
    return best;
  }

  // ---- getting clear ----
  function pickFlee(a, now) {
    let best = -1e9, bx = 0, bz = 0;
    const sh = a.sp.shy * a.s;
    for (let k = 0; k < 12; k++) {
      const ang = (k / 12) * TAU + a.ph, ux = Math.sin(ang), uz = Math.cos(ang);
      const px = a.x + ux * 1.3, pz = a.z + uz * 1.3;
      if (!stepOk(a.sp, a.x, a.z, px, pz)) continue;
      let sc = threat(px, pz, sh);
      const out = Math.hypot(px - a.area.x, pz - a.area.z) - a.area.r - 2;
      if (out > 0) sc -= out * 0.2;
      if (sc > best) { best = sc; bx = ux; bz = uz; }
    }
    if (best < now + 0.05) return false;
    a.dx = bx; a.dz = bz; a.mode = 'flee'; a.fleeT = 0.3; a.want = a.sp.run; a.look = null; a.happy = 0;
    return true;
  }
  function cornered(a) {
    const sp = a.sp;
    if (sp.leap) {
      let best = 0.3, bx = 0, bz = 0;
      for (let k = 0; k < 16; k++) for (const d of [2.2, 3.0, 3.8]) {
        const ang = (k / 16) * TAU, x = a.x + Math.sin(ang) * d, z = a.z + Math.cos(ang) * d;
        if (!okAt(sp, x, z)) continue;
        const sc = threat(x, z, sp.shy * a.s) - d * 0.05;
        if (sc > best) { best = sc; bx = x; bz = z; }
      }
      if (best > 0.3) {
        const d = Math.hypot(bx - a.x, bz - a.z);
        a.mode = 'leap'; a.leapT = 0; a.leapDur = 0.45 + d * 0.07; a.arc = 0.45 + d * 0.15;
        a.l0[0] = a.x; a.l0[1] = a.y; a.l0[2] = a.z; a.l1[0] = bx; a.l1[2] = bz;
        a.dx = (bx - a.x) / d; a.dz = (bz - a.z) / d; a.v = 0; a.want = 0; a.happy = 0;
        return;
      }
    }
    a.mode = 'fadeOut'; a.v = 0; a.want = 0; a.happy = 0;
  }
  // back after fading away: a quiet spot at home, well clear of the machines
  function comeBack(a) {
    const at = spotIn(a.sp, a.area, a.sp.medium === 'water', 4);
    if (!at) { a.t = rnd(4, 8); return false; }
    a.x = at[0]; a.z = at[1]; a.y = groundY(a); a.mode = 'fadeIn'; a.fade = 0; a.t = rnd(1, 3); a.v = 0;
    return true;
  }

  // ---- wandering ----
  function choose(a, active) {
    const sp = a.sp, ar = a.area;
    a.look = null;
    if (a.leader) {
      const L = a.leader;
      if (L.mode === 'away' || L.mode === 'fadeOut') { a.mode = 'rest'; a.t = 0.5; return; }
      const k = list.filter((q) => q.leader === L).indexOf(a) + 1;
      a.tx = L.x - Math.sin(L.yaw) * 0.42 * k * (L.s / 1.2); a.tz = L.z - Math.cos(L.yaw) * 0.42 * k * (L.s / 1.2);
      if (Math.hypot(a.tx - a.x, a.tz - a.z) > 0.25 && okAt(sp, a.tx, a.tz)) { a.mode = 'walk'; a.want = Math.min(sp.run, Math.max(sp.walk, L.v + 0.2)); a.t = 0.6; }
      else { a.mode = 'rest'; a.t = rnd(0.3, 0.8); }
      return;
    }
    // a machine working nearby is worth a look
    let near = null, nd = 9;
    for (const c of MC) { const d = Math.hypot(c.x - a.x, c.z - a.z) - c.rad; if (d < nd && c.m.root.userData.busy) { nd = d; near = c.m; } }
    const r = Math.random();
    if (near && r < 0.45) { a.mode = 'look'; a.look = near; a.t = rnd(2.5, 5); return; }
    if (sp.graze && r < 0.7) { a.mode = 'graze'; a.t = rnd(2.5, 6); return; }
    for (let t = 0; t < 8; t++) {
      const ang = rnd(0, TAU), rr = ar.r * Math.sqrt(Math.random());
      let x = ar.x + Math.sin(ang) * rr, z = ar.z + Math.cos(ang) * rr;
      if (Math.hypot(x - a.x, z - a.z) > 4) { const d = Math.hypot(x - a.x, z - a.z); x = a.x + (x - a.x) / d * 4; z = a.z + (z - a.z) / d * 4; }
      if (!okAt(sp, x, z) || threat(x, z, sp.shy * a.s + 0.8) < 0 || (t < 6 && crowded(sp, a.s, x, z, a))) continue;
      if (sp.medium === 'water' && W(x, z) < 0.12 && t < 6 && W(a.x, a.z) > 0.12) continue;   // ducks keep to the water once in it
      a.tx = x; a.tz = z; a.mode = 'walk'; a.want = sp.walk * rnd(0.85, 1.1); a.t = 12;
      return;
    }
    a.mode = 'rest'; a.t = rnd(1, 3);
  }

  // ---- one ground animal's step ----
  const _o = [0, 0];
  function stepGround(a, dt, active, time) {
    const sp = a.sp;
    let moved = false;
    if (a.mode === 'leap') {
      a.leapT += dt;
      const k = Math.min(1, a.leapT / a.leapDur);
      a.x = a.l0[0] + (a.l1[0] - a.l0[0]) * k; a.z = a.l0[2] + (a.l1[2] - a.l0[2]) * k;
      const gy = groundY(a);
      a.y = a.l0[1] + (gy - a.l0[1]) * k + a.arc * 4 * k * (1 - k);
      a.yaw = turn(a.yaw, Math.atan2(a.dx, a.dz) - (sp.side ? Math.PI / 2 : 0), dt * 12);
      a.pitch = -0.5 * Math.cos(k * Math.PI);
      a.amp = sp.swing || 0; a.phase = Math.PI / 2;
      a.lift = 0; a.sy = 1 + 0.08 * Math.sin(k * Math.PI);
      if (k >= 1) { a.mode = 'rest'; a.t = rnd(0.4, 1); a.pitch = 0; a.amp = 0; a.sy = 0.88; }
      return true;
    }
    // 1. safety first, whether the site is busy or not: out of a machine's way, out of deep water
    if (anyMoving || a.mode === 'flee') {
      const hd = hard(a.x, a.z, sp.run < 2 ? 1.2 : 0.5) - (sp.r * a.s);   // slow ones look further ahead
      if (hd < 0.4) { cornered(a); return true; }
      const th = threat(a.x, a.z, sp.shy * a.s, _o);
      if (th < 0) {
        if (a.mode !== 'flee' || (a.fleeT -= dt) <= 0) {
          if (!pickFlee(a, th) && (th < -0.4 || hd < 1.2)) { cornered(a); return true; }
        }
      } else if (a.mode === 'flee') { a.mode = 'rest'; a.t = rnd(0.6, 1.5); a.want = 0; a.look = nearestMachine(a); }
    }
    if ((a.chk = (a.chk || 0) - dt) <= 0) {
      a.chk = 0.3;
      if (a.mode === 'out' && (okAt(sp, a.x, a.z) || (a.fleeT -= 0.3) <= 0)) { a.mode = 'rest'; a.t = rnd(0.5, 1.5); a.want = 0; }
      else if (!okAt(sp, a.x, a.z) && a.mode !== 'flee' && a.mode !== 'out') {
        // the ground went under water (or off the map): walk out, or bound out
        let best = -1;
        for (let k = 0; k < 8; k++) {
          const ang = (k / 8) * TAU, x = a.x + Math.sin(ang) * 1.2, z = a.z + Math.cos(ang) * 1.2;
          if (okAt(sp, x, z)) { best = ang; break; }
        }
        if (best >= 0) { a.mode = 'out'; a.fleeT = 3; a.dx = Math.sin(best); a.dz = Math.cos(best); a.want = sp.walk * 1.5; }
        else cornered(a);
        return true;
      }
    }
    // 2. wandering, only while the site is busy (and a little after)
    if (a.mode !== 'flee' && a.mode !== 'out') {
      if (!active) {
        if (a.mode === 'walk') { a.mode = 'rest'; a.t = rnd(0.5, 2); }
        a.want = 0;
      } else if (a.mode === 'walk') {
        if (a.leader && (a.t -= dt) <= 0) choose(a, active);
        const dx = a.tx - a.x, dz = a.tz - a.z, d = Math.hypot(dx, dz);
        if (d < 0.2 || (a.t -= dt) <= -12) { a.mode = 'rest'; a.t = a.leader ? rnd(0.2, 0.6) : rnd(1.5, 5); a.want = 0; }
        else {
          a.dx = dx / d; a.dz = dz / d;
          if (!a.leader) a.want = Math.min(a.want || sp.walk, sp.walk * (0.5 + d));
          // keep a little room from the others
          for (const q of list) {
            if (q === a || q.mode === 'away' || Math.abs(q.x - a.x) > 1 || Math.abs(q.z - a.z) > 1 || q.sp.medium === 'air') continue;
            const ex = a.x - q.x, ez = a.z - q.z, e = Math.hypot(ex, ez), room = (a.sp.r * a.s + q.sp.r * q.s) * 0.8;
            if (e < room && e > 1e-4) { a.dx += ex / e * (room - e) * 2; a.dz += ez / e * (room - e) * 2; }
          }
          const L = Math.hypot(a.dx, a.dz) || 1; a.dx /= L; a.dz /= L;
          if (!stepOk(sp, a.x, a.z, a.x + a.dx * 0.45, a.z + a.dz * 0.45)) { a.mode = 'rest'; a.t = rnd(0.5, 1.5); a.want = 0; }
        }
      } else if ((a.t -= dt) <= 0) choose(a, active);
    }
    // 3. move
    const want = a.mode === 'walk' || a.mode === 'flee' || a.mode === 'out' ? a.want : 0;
    a.v += (want - a.v) * Math.min(1, dt * (a.mode === 'flee' ? 9 : 5));
    if (a.v < 0.02 && want === 0) a.v = 0;
    if (a.v > 0) {
      const sw = a.swim ? 0.6 : 1;
      const nx = a.x + a.dx * a.v * sw * dt, nz = a.z + a.dz * a.v * sw * dt;
      if (a.mode === 'flee' || a.mode === 'out' ? IN(nx, nz) && (sp.medium !== 'land' || W(nx, nz) < 0.08 || a.mode === 'out') : okAt(sp, nx, nz)) { a.x = nx; a.z = nz; }
      a.yaw = turn(a.yaw, Math.atan2(a.dx, a.dz) - (sp.side ? Math.PI / 2 : 0), dt * (a.mode === 'flee' ? 12 : 6));
      moved = true;
    }
    // 4. pose
    const gy = groundY(a);
    if (Math.abs(gy - a.y) > 0.0005) { a.y += (gy - a.y) * Math.min(1, dt * 10); moved = true; }
    return poseGround(a, dt, active, time) || moved;
  }
  function nearestMachine(a) {
    let best = null, bd = 10;
    for (const c of MC) { const d = Math.hypot(c.x - a.x, c.z - a.z); if (d < bd) { bd = d; best = c.m; } }
    return best;
  }

  const camYaw = () => Math.atan2(-camDir.x, -camDir.z);
  function poseGround(a, dt, active, time) {
    const sp = a.sp;
    let busy = a.v > 0;
    const moving = a.v > 0;
    // legs and hops
    if (sp.gait === 'hop') {
      const hopping = moving || Math.abs(Math.sin(a.phase)) > 1e-4;
      if (hopping) {
        const next = a.phase + dt * Math.PI * Math.max(a.v, sp.walk * 0.8) / sp.hopLen * (a.mode === 'flee' ? 0.75 : 1);
        // standing still: finish the hop in the air and land (a slow frame may step right over the landing)
        a.phase = !moving && Math.floor(next / Math.PI) > Math.floor(a.phase / Math.PI) ? Math.floor(next / Math.PI) * Math.PI : next;
        const k = Math.abs(Math.sin(a.phase));
        a.lift = sp.hopH * a.s * k * (a.mode === 'flee' ? 1.4 : 1);
        a.sy = 1 + 0.12 * (k - 0.35);
        a.pitch = -0.3 * Math.cos(a.phase % Math.PI) * Math.min(1, a.v / sp.walk + 0.3);
        busy = true;
      } else { a.lift = 0; a.pitch = ease0(a.pitch, dt * 8); }
      a.amp = 0;
    } else if (sp.gait === 'walk') {
      const target = (a.swim ? 0.3 : sp.swing || 0) * Math.min(1, a.v / sp.walk);
      if (moving || a.amp > 0.001) {
        a.phase += dt * TAU * Math.max(a.v, 0.3) / sp.stride * (a.swim ? 0.5 : 1);
        busy = true;
      }
      a.amp += (target - a.amp) * Math.min(1, dt * 6);
      if (!moving && a.amp < 0.002) a.amp = 0;
      a.lift = moving && !a.swim ? 0.015 * a.s * Math.abs(Math.sin(a.phase)) : 0;
      a.roll = sp.waddle && moving && !a.swim ? 0.14 * Math.sin(a.phase) : ease0(a.roll, dt * 6);
      if (a.swim) a.lift = 0.012 * Math.sin(time * 2.2 + a.ph) * (active || a.happy > 0 ? 1 : 0);
      if (a.pitch) a.pitch = ease0(a.pitch, dt * 6);
    }
    // squash eases back to 1
    if (sp.gait !== 'hop' || !moving) { const s0 = a.sy; a.sy += (1 - a.sy) * Math.min(1, dt * 8); if (Math.abs(a.sy - 1) < 0.002) a.sy = 1; if (a.sy !== s0) busy = true; }
    // head: graze, look at a machine, look at the camera when tapped, or straight ahead
    let wy = 0, wp = 0;
    if (a.happy > 0) {
      a.happy -= dt; busy = true;
      const h = a.happy;
      wy = clamp(wrap(camYaw() - a.yaw), -1.0, 1.0); wp = -0.35;
      a.yaw = turn(a.yaw, camYaw() - wy * 0.5, dt * 3);
      if (!a.swim && sp.gait !== 'soar') { a.lift = Math.max(a.lift, 0.1 * a.s * Math.abs(Math.sin(h * 9)) * Math.min(1, h)); a.sy = 1 + 0.08 * Math.sin(h * 18) * Math.min(1, h); }
      a.tail = Math.sin(h * 16) * 0.55 * Math.min(1, h);
      a.flap = (sp.flap || 0.9) * (0.5 + 0.5 * Math.sin(h * 20)) * Math.min(1, h * 2);
      a.eye = h > 0.25 && h < 1.4 ? 0.15 : 1;
      if (a.happy <= 0) { a.happy = 0; a.eye = 1; }
    } else {
      if (a.mode === 'graze' && active) { wp = sp.graze + 0.12 * Math.sin(time * 3 + a.ph); wy = 0.15 * Math.sin(time * 0.7 + a.ph); }
      else if (a.mode === 'look' && a.look) {
        const lp = a.look.root.position;
        const rel = wrap(Math.atan2(lp.x - a.x, lp.z - a.z) - a.yaw);
        if (Math.abs(rel) > 1.1 && active) { a.yaw = turn(a.yaw, a.yaw + rel, dt * 2); busy = true; }
        wy = clamp(rel, -1.1, 1.1); wp = -0.12;
      } else if (a.mode === 'flee' && a.look) wy = 0;
      const t0 = a.tail, f0 = a.flap;
      a.tail = moving && sp.gait === 'walk' ? Math.sin(a.phase) * 0.25 : ease0(a.tail, dt * 6);
      a.flap = ease0(a.flap, dt * 6);
      if (a.tail !== t0 || a.flap !== f0) busy = true;
    }
    const hy0 = a.hy, hp0 = a.hp;
    a.hy += (wy - a.hy) * Math.min(1, dt * 4); a.hp += (wp - a.hp) * Math.min(1, dt * 4);
    if (Math.abs(a.hy - wy) < 0.002) a.hy = wy;
    if (Math.abs(a.hp - wp) < 0.002) a.hp = wp;
    if (a.hy !== hy0 || a.hp !== hp0) busy = true;
    // blink now and then, only while the site is busy
    if (active && a.happy <= 0) {
      if ((a.blink -= dt) <= 0) { a.eye = 0.1; if (a.blink < -0.12) { a.eye = 1; a.blink = rnd(2, 6); } }
      busy = true;   // breathing
      a.breath = 1 + 0.025 * Math.sin(time * 2.4 + a.ph);
    } else if (a.happy <= 0) { if (a.eye !== 1) busy = true; a.eye = 1; if (a.breath !== 1) busy = true; a.breath = 1; }
    return busy;
  }

  // ---- fliers ----
  function stepButterfly(a, dt, flying, time) {
    if (!flying && a.happy <= 0) return false;
    const sp = a.sp;
    a.phase += dt * (a.landed ? 2.2 : 21);
    const k = 0.5 + 0.5 * Math.sin(a.phase);
    a.flap = a.landed ? 0.2 + 0.7 * k : 0.15 + 1.05 * k;
    // a machine close by: up and away
    if (anyMoving && threat(a.x, a.z, sp.shy, _o) < 0) {
      a.landed = false; a.talt = 2.0; a.tx = a.x + _o[0] * 3; a.tz = a.z + _o[1] * 3; a.want = sp.run;
    }
    if (a.happy > 0) { a.happy -= dt; a.flap = 0.15 + 1.1 * (0.5 + 0.5 * Math.sin(a.phase * 1.4)); a.talt = Math.max(a.talt, 1.2); a.landed = false; }
    if (a.landed) {
      if ((a.t -= dt) <= 0) { a.landed = false; a.talt = rnd(0.5, 1.3); }
    } else {
      const dx = a.tx - a.x, dz = a.tz - a.z, d = Math.hypot(dx, dz);
      if (d < 0.25) {
        if (Math.random() < 0.35 && okAt(KINDS.rabbit, a.x, a.z)) { a.talt = 0.02; }
        const ang = rnd(0, TAU), rr = a.area.r * Math.sqrt(Math.random());
        a.tx = a.area.x + Math.sin(ang) * rr; a.tz = a.area.z + Math.cos(ang) * rr; a.want = sp.walk;
        if (a.talt > 0.05) a.talt = rnd(0.4, 1.3);
      } else {
        const sp2 = (a.want || sp.walk) * Math.min(1, d + 0.3);
        a.x += (dx / d) * sp2 * dt + Math.sin(time * 3.1 + a.ph) * 0.25 * dt;
        a.z += (dz / d) * sp2 * dt + Math.cos(time * 2.7 + a.ph) * 0.25 * dt;
        a.yaw = turn(a.yaw, Math.atan2(dx, dz), dt * 4);
      }
      a.alt += (a.talt - a.alt) * Math.min(1, dt * 1.5);
      if (a.talt <= 0.05 && a.alt < 0.06) { a.landed = true; a.t = rnd(2, 5); a.alt = 0.02; }
      if (a.want > sp.walk) a.want = Math.max(sp.walk, a.want - dt * 0.5);
    }
    const g = Math.max(H(a.x, a.z), H(a.x, a.z) + W(a.x, a.z));
    a.y = g + a.alt + (a.landed ? 0 : 0.07 * Math.sin(time * 5 + a.ph));
    a.pitch = a.landed ? 0 : -0.25; a.roll = 0;
    return true;
  }
  function stepHawk(a, dt, flying, time) {
    if (!flying && a.happy <= 0) return false;
    const sp = a.sp;
    a.ang += dt * sp.walk / a.rad;
    a.x = a.area.x + Math.sin(a.ang) * a.rad; a.z = a.area.z + Math.cos(a.ang) * a.rad;
    a.yaw = a.ang + Math.PI / 2;
    a.roll = -0.32;
    a.phase += dt;
    const cyc = a.phase % 7;
    a.flap = cyc < 1.6 ? 0.35 * Math.sin(cyc * TAU / 0.8) : 0.06 * Math.sin(time * 1.3 + a.ph);
    let dip = 0;
    if (a.happy > 0) { a.happy -= dt; const h = a.happy; dip = -0.6 * Math.sin(Math.min(1, h / 1.6) * Math.PI); a.roll = -0.32 + 0.35 * Math.sin(h * 9); a.flap = 0.4 * Math.sin(h * 12); }
    a.y = a.cy + 6.5 + 0.3 * Math.sin(time * 0.4 + a.ph) + dip;
    a.pitch = 0;
    return true;
  }

  // ---- drawing: copy the shown animals into their kind's instanced mesh ----
  const _mat = new THREE.Matrix4(), _pos = new THREE.Vector3(), _quat = new THREE.Quaternion(), _scl = new THREE.Vector3(), _eu = new THREE.Euler();
  function write() {
    const counts = {};
    for (const [kind, k] of meshes) { if (k.dirty) counts[kind] = 0; }
    for (const a of list) {
      const k = meshes.get(a.kind);
      if (!k.dirty || !a.near || a.mode === 'away') continue;
      const i = counts[a.kind]++;
      const br = a.breath || 1;
      _pos.set(a.x, a.y + a.lift, a.z);
      _quat.setFromEuler(_eu.set(a.pitch, a.yaw, a.roll, 'YXZ'));
      _scl.set(a.s, a.s * a.sy * br, a.s);
      _mat.compose(_pos, _quat, _scl).toArray(k.mesh.instanceMatrix.array, i * 16);
      const A = k.anim.array, B = k.anim2.array;
      A[i * 4] = a.phase; A[i * 4 + 1] = a.amp; A[i * 4 + 2] = a.hy; A[i * 4 + 3] = a.hp;
      B[i * 4] = a.flap; B[i * 4 + 1] = a.tail; B[i * 4 + 2] = a.fade; B[i * 4 + 3] = a.eye;
      if (k.mesh.instanceColor && a.color) a.color.toArray(k.mesh.instanceColor.array, i * 3);
    }
    let any = false;
    for (const [kind, k] of meshes) {
      if (!k.dirty) continue;
      k.dirty = false; any = true;
      const n = counts[kind];
      k.mesh.count = n; k.mesh.visible = n > 0;
      if (n) {
        k.mesh.instanceMatrix.clearUpdateRanges(); k.mesh.instanceMatrix.addUpdateRange(0, n * 16); k.mesh.instanceMatrix.needsUpdate = true;
        k.anim.clearUpdateRanges(); k.anim.addUpdateRange(0, n * 4); k.anim.needsUpdate = true;
        k.anim2.clearUpdateRanges(); k.anim2.addUpdateRange(0, n * 4); k.anim2.needsUpdate = true;
        if (k.mesh.instanceColor) k.mesh.instanceColor.needsUpdate = true;
      }
    }
    return any;
  }

  // ---- the frame ----
  let lively = 0, time = 0, first = true, lastView = '';
  const costs = { frames: 0, ms: 0 };
  function update(dt, sceneBusy = false) {
    const t0 = performance.now();
    dt = Math.min(dt, 0.1);
    time += dt;
    gather(dt);
    const play = isPlaying();
    if (siteBusy && play) lively = LIVELY; else lively = Math.max(0, lively - dt);
    const active = play && lively > 0;
    const flying = active || (sceneBusy && play);
    const v = viewOf();
    const tooFar = v.r > TOO_SMALL;
    const vkey = (v.x / 2 | 0) + ',' + (v.z / 2 | 0) + ',' + (v.r | 0);
    const viewMoved = vkey !== lastView; lastView = vkey;
    for (const a of list) {
      if (viewMoved || first) {
        const near = !tooFar && Math.hypot(a.x - v.x, a.z - v.z) < v.r + HIDE_BEYOND + (a.sp.gait === 'soar' ? a.rad + 4 : 0);
        if (near !== a.near) {
          a.near = near; meshes.get(a.kind).dirty = true;
          // coming into view: if the ground changed or a machine sits here while it was away, it moved off quietly
          if (near && a.sp.medium !== 'air' && a.mode !== 'away' && (!okAt(a.sp, a.x, a.z) || hard(a.x, a.z) < 1)) {
            const at = spotIn(a.sp, a.area, a.sp.medium === 'water', 3);
            if (at) { a.x = at[0]; a.z = at[1]; a.y = groundY(a); a.mode = 'rest'; a.t = rnd(0.5, 2); }
          }
        }
      }
      if (!a.near) continue;
      let ch = false;
      if (a.mode === 'away') {
        if ((a.t -= dt) <= 0 && (flying || anyMoving) && comeBack(a)) ch = true;
      } else if (a.mode === 'fadeOut') {
        a.fade -= dt / 0.4; a.v = 0;
        if (a.fade <= 0) { a.fade = 0; a.mode = 'away'; a.t = rnd(6, 12); }
        poseGround(a, dt, false, time);
        ch = true;
      } else if (a.sp.gait === 'fly') ch = stepButterfly(a, dt, flying, time);
      else if (a.sp.gait === 'soar') ch = stepHawk(a, dt, flying, time);
      else {
        if (a.mode === 'fadeIn') { a.fade = Math.min(1, a.fade + dt / 0.8); if (a.fade >= 1) { a.mode = 'rest'; } ch = true; }
        ch = stepGround(a, dt, active, time) || ch;
      }
      if (ch) meshes.get(a.kind).dirty = true;
    }
    first = false;
    const busy = write();
    costs.frames++; costs.ms += performance.now() - t0;
    return busy;
  }

  // ---- a tap: the animal under the finger does a little happy wiggle ----
  const _ray = new THREE.Ray(), _c = new THREE.Vector3(), _tmp = new THREE.Vector3();
  function tap(p) {
    if (!p) return false;
    if (p.direction && p.origin) _ray.copy(p);
    else {
      if (camera) camera.getWorldDirection(camDir);
      _ray.origin.set(p.x, p.y ?? H(p.x, p.z), p.z).addScaledVector(camDir, -80);
      _ray.direction.copy(camDir);
    }
    let best = null, bt = 1e9;
    for (const a of list) {
      if (!a.near || a.mode === 'away' || a.mode === 'fadeOut' || a.fade < 0.5) continue;
      const sp = a.sp;
      _c.set(a.x, a.y + a.lift + sp.h * a.s * 0.45, a.z);
      const t = _tmp.copy(_c).sub(_ray.origin).dot(_ray.direction);
      if (t < 0) continue;
      const d = _ray.distanceToPoint(_c), R = Math.max(0.45, sp.r * a.s + 0.25, sp.h * a.s * 0.5);
      if (d < R && t < bt) { bt = t; best = a; }
    }
    if (!best) return false;
    const a = best;
    if (a.mode === 'flee' || a.mode === 'leap') return true;   // busy getting clear: no wiggle just now
    a.happy = a.sp.gait === 'soar' ? 1.6 : 1.5;
    if (a.mode === 'walk' || a.mode === 'graze') { a.mode = 'rest'; a.t = rnd(1.8, 3); a.want = 0; }
    a.blink = rnd(2, 5);
    meshes.get(a.kind).dirty = true;
    if (audio && audio.animal) audio.animal(a.sp.voice[0] * (a.s < a.sp.s * 0.85 ? 1.25 : 1), a.sp.voice[1]);
    return true;
  }

  function stats() {
    let shown = 0, calls = 0;
    for (const k of meshes.values()) if (k.mesh.visible && k.mesh.count) { shown += k.mesh.count; calls++; }
    return { animals: list.length, shown, drawCalls: calls, shadowCalls: calls, kinds: meshes.size, msPerFrame: costs.frames ? costs.ms / costs.frames : 0 };
  }

  function dispose() {
    if (group.parent) group.parent.remove(group);
    for (const k of meshes.values()) { k.mesh.geometry.dispose(); k.mesh.dispose && k.mesh.dispose(); }
    meshes.clear(); list.length = 0;
  }

  return { group, animals: list, update, tap, stats, dispose, costs };
}

function ease0(v, k) { const n = v - v * Math.min(1, k); return Math.abs(n) < 0.002 ? 0 : n; }
function wrap(d) { while (d > Math.PI) d -= TAU; while (d < -Math.PI) d += TAU; return d; }
function turn(a, b, k) { return a + wrap(b - a) * Math.min(1, k); }

// ------------------------------------------------------------------ test address: ?animals=1 puts a mix in the sandbox
// X: the sandbox's own pieces (scene, camera, sand, fleet, audio, crew, input, view, playing, from main.js). The sandbox
// is left as it is; the animals join the crew's update and the tap the toys and workers already get.
export function sandboxTest(X) {
  const { scene, sand, fleet, audio, camera, view, playing, crew, input } = X;
  const areas = [   // the sandbox's own shallow water runs along its west edge: the lake, beach and swamp sit by it
    { kind: 'lake', x: -29.8, z: 3, r: 2.2 },
    { kind: 'beach', x: -26.5, z: -6, r: 2.5 },
    { kind: 'swamp', x: -27.5, z: 9.5, r: 2.5 },
    { kind: 'forest', x: -14, z: -2, r: 3 },
    { kind: 'meadow', x: -6, z: 7, r: 3.5 },
    { kind: 'desert', x: 6, z: -12, r: 3 },
    { kind: 'mountain', x: -12, z: -12, r: 3 },
    { kind: 'jungle', x: -16, z: 10, r: 3 },
    { kind: 'canyon', x: 0, z: -2, r: 5 },
  ];
  const animals = createAnimals({ scene, sand, fleet, audio, camera, view, playing, areas });
  const u0 = crew.update.bind(crew);
  crew.update = (dt, time) => { const b = u0(dt, time); return animals.update(dt, b) || b; };
  const hooks = input.hooks, p0 = hooks.poke;
  hooks.poke = (w) => animals.tap(w) | (p0 ? p0(w) : false);
  if (window.excavate) window.excavate.animals = animals;
  return animals;
}
