// The rotating amber beacon on top of every machine: a real rotating-mirror light. An amber glass dome with a bulb
// and a parabolic reflector turning inside it, a soft beam that sweeps round, a warm glow that swells each time
// the beam swings toward the camera, and real amber light sweeping over everything round it: the ground, its own
// machine's roof and bonnet, the machines and trees nearby (a lamp of lights.js, drawn by the shared lamp term of
// toon.js). The light turns with the reflector: a soft spot with an all-round spill, which does not reach under the
// machine's own body (its footprint, the occ option).
//
// Photosensitive safety (hard rule, toddlers): one reflector turning at 0.8 revolutions per second gives 0.8 soft
// pulses per second toward the viewer (well under 3 per second), every change is smooth (no on/off flashing),
// the glow sprite stays small and the light it casts is soft and only a few units across.
//
// Never through solid things: the glow and the beam are only drawn while the lamp itself can be seen. Each lit beacon
// asks the GPU, every few frames, whether a small disc just in front of its bulb passes the depth test against
// everything already drawn (a WebGL2 occlusion query wrapped round one tiny draw that writes no colour and no
// depth): the machine's own bed, cab guard or raised bucket, another machine, the crane, a hill. The answer comes a
// frame or two later and the glow and beam fade out or in over about a tenth of a second, so a lamp that goes behind
// something dims away instead of shining through it. Cost: one tiny draw every few frames per lit beacon and no
// waiting on the GPU (a result is only read once it is ready). Without WebGL2 queries the lamp counts as always seen.
// (The same probe serves the site pickup's light bar: Probe, below.)
//
// API:
//   const b = new Beacon({ dotTexture, scale = 1, drop = 2.0, reach, occ })
//     dotTexture  soft round sprite texture (particles.dotTexture)
//     scale       size of the whole lamp (1 = sized for the excavator roof)
//     drop        height of the lamp's base above the ground, in world units (sets how far its light reaches)
//     reach       how far its light reaches (default from drop)
//     occ         optional footprint its light does not reach under: { obj, hx, hz, cx, cz } (lights.js addLamp)
//   b.group                 Object3D to parent on a roof; origin at the base of the light
//   b.update(dt, time, on)  on 0..1; returns true while the beacon is lit or fading
//   new Probe(group, y, tick) the visibility probe alone: probe.look(dt) -> 0..1 how much is seen; probe.off()
// Also exported: mergeColored(list) (merge pieces carrying a per-piece colour into one vertex-coloured geometry).
import * as THREE from 'three';
import { toon, addOutlineNormals, outlineMaterial } from './toon.js';
import { addLamp, watchScene, LAMPS } from './lights.js';

// 0.8 turns a second: each soft swell toward the viewer lasts half as long again as it did at 1.2 (Eddie: "make that
// effect longer by 50%")
const SPIN_HZ = 0.8;
// row 84 (Eddie: "all the beacon lights for all the vehicles are in perfect unison ... i do not want that"): each
// beacon's motor runs a little fast or slow (up to 6% either way, so 0.75 to 0.85 turns a second, still smooth and
// slow) and starts at its own angle, like real beacons from different makers: they drift in and out of step. Its own
// dice (not Math.random: the game's seeded dice stay as they were)
let beaconSeed = 0x9e3779b9;
function beaconDie() {
  beaconSeed = (beaconSeed + 0x6d2b79f5) | 0;
  let t = beaconSeed;
  t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const TAU = Math.PI * 2;
const BULB_Y = 0.118;
// horizontal direction from the scene toward the camera; starts at the game's corner view (+x, +z) and follows the real
// camera, read from it whenever a beacon's probe is drawn
const VIEW = { x: Math.SQRT1_2, z: Math.SQRT1_2 };

// ---------- can the lamp be seen? (occlusion queries) ----------
// One small disc, facing the camera, a little in front of the bulb (so the lamp's own dome and reflector never count
// as being in the way). It writes no colour and no depth; it only asks whether any of its pixels pass the depth test.
const PROBE_VS = `
uniform float uR;
uniform float uPull;
void main() {
  vec4 c = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  float s = length(modelViewMatrix[0].xyz);
  c.xy += position.xy * uR * s;
  c.z += uPull * s;
  gl_Position = projectionMatrix * c;
}`;
const PROBE_FS = 'void main() { gl_FragColor = vec4(0.0); }';
let GL = null, QUERIES = null;   // the WebGL2 context (learnt on the first probe draw); false when queries are missing
function queriesOn(renderer) {
  if (QUERIES !== null) return QUERIES;
  const gl = renderer && renderer.getContext ? renderer.getContext() : null;
  QUERIES = !!(gl && typeof gl.createQuery === 'function' && typeof gl.beginQuery === 'function' && gl.ANY_SAMPLES_PASSED_CONSERVATIVE !== undefined);
  if (QUERIES) GL = gl;
  return QUERIES;
}

// ---------- vertex-coloured merging (shared with vehicles.js) ----------
// list: [{ geo, matrix, color (THREE.Color, hex, or 'vertex' to keep the piece's own colour attribute) }]
export function mergeColored(list, withColor = true) {
  let count = 0;
  const prepared = list.map(({ geo, matrix }) => {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    if (matrix) g.applyMatrix4(matrix);
    count += g.attributes.position.count;
    return g;
  });
  const pos = new Float32Array(count * 3), nrm = new Float32Array(count * 3);
  const col = withColor ? new Float32Array(count * 3) : null;
  const uv = new Float32Array(count * 2);
  const c = new THREE.Color();
  let o = 0;
  prepared.forEach((g, n) => {
    const k = g.attributes.position.count;
    pos.set(g.attributes.position.array, o * 3);
    nrm.set(g.attributes.normal.array, o * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array, o * 2);
    if (col) {
      const src = list[n].color;
      if (src === 'vertex' && g.attributes.color) col.set(g.attributes.color.array, o * 3);
      else {
        if (src && src.isColor) c.copy(src); else c.set(src === 'vertex' || src == null ? 0xffffff : src);
        for (let i = 0; i < k; i++) { col[(o + i) * 3] = c.r; col[(o + i) * 3 + 1] = c.g; col[(o + i) * 3 + 2] = c.b; }
      }
    }
    o += k;
    g.dispose();
  });
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (col) out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.computeBoundingSphere();
  return out;
}

const M = new THREE.Matrix4();
const at = (x = 0, y = 0, z = 0) => M.clone().makeTranslation(x, y, z);

// ---------- shared pieces, built once ----------
let S = null;
function shared() {
  if (S) return S;
  S = {};
  // the foot: a dark round base with a bright chrome ring and a little gasket
  const foot = [
    { geo: new THREE.CylinderGeometry(0.09, 0.1, 0.04, 20), matrix: at(0, 0.02, 0), color: 0x2f3237 },
    { geo: new THREE.CylinderGeometry(0.086, 0.086, 0.016, 20), matrix: at(0, 0.048, 0), color: 0xd7dce3 },
    { geo: new THREE.CylinderGeometry(0.081, 0.084, 0.012, 20), matrix: at(0, 0.062, 0), color: 0x3a3e45 },
  ];
  S.footGeo = mergeColored(foot);
  S.footMat = toon(0xffffff, { vertexColors: true });
  // the amber dome: a straight-sided lens with a rounded top
  const prof = [[0.079, 0.062], [0.079, 0.13], [0.076, 0.158], [0.066, 0.186], [0.049, 0.206], [0.026, 0.218], [0.0, 0.221]]
    .map(([r, y]) => new THREE.Vector2(r, y));
  S.domeGeo = new THREE.LatheGeometry(prof, 22);
  // outline hull of foot + dome, one draw call
  const ol = mergeColored([{ geo: S.footGeo }, { geo: S.domeGeo }], false);
  S.outlineGeo = addOutlineNormals(ol);
  // rotor: chrome parabolic reflector, bulb, and the spindle (vertex colours, unlit)
  const refl = new THREE.SphereGeometry(0.056, 14, 8, 0, TAU, 0, Math.PI / 2).rotateX(-Math.PI / 2).scale(1, 1.05, 0.7);
  S.rotorGeo = mergeColored([
    { geo: refl, matrix: at(0, BULB_Y, 0.004), color: new THREE.Color(1.0, 0.86, 0.55) },
    { geo: new THREE.SphereGeometry(0.021, 10, 8), matrix: at(0, BULB_Y, 0.012), color: new THREE.Color(1.0, 1.0, 0.9) },
    { geo: new THREE.CylinderGeometry(0.008, 0.012, 0.06, 6), matrix: at(0, 0.085, -0.01), color: new THREE.Color(0.35, 0.33, 0.3) },
  ]);
  // the beam: an open cone along +z with a 0..1 coordinate along its length
  const L = 1.35, R0 = 0.035, R1 = 0.36, rs = 18, ls = 8;
  const bp = [], bn = [], bt = [], bi = [];
  for (let j = 0; j <= ls; j++) {
    const t = j / ls, r = R0 + (R1 - R0) * t, z = 0.02 + L * t;
    for (let i = 0; i <= rs; i++) {
      const a = i / rs * TAU, ca = Math.cos(a), sa = Math.sin(a);
      bp.push(ca * r, sa * r, z);
      const k = (R1 - R0) / L; const nl = Math.hypot(1, k);
      bn.push(ca / nl, sa / nl, -k / nl);
      bt.push(t);
    }
  }
  for (let j = 0; j < ls; j++) for (let i = 0; i < rs; i++) {
    const a = j * (rs + 1) + i, b = a + rs + 1;
    bi.push(a, b, a + 1, b, b + 1, a + 1);
  }
  S.beamGeo = new THREE.BufferGeometry();
  S.beamGeo.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3));
  S.beamGeo.setAttribute('normal', new THREE.Float32BufferAttribute(bn, 3));
  S.beamGeo.setAttribute('aT', new THREE.Float32BufferAttribute(bt, 1));
  S.beamGeo.setIndex(bi);
  S.beamGeo.computeBoundingSphere();
  // the visibility probe: a little disc (8 sides), drawn after everything solid, writing nothing
  S.probeGeo = new THREE.CircleGeometry(1, 8);
  S.probeMat = new THREE.ShaderMaterial({
    uniforms: { uR: { value: 0.045 }, uPull: { value: 0.12 } },
    vertexShader: PROBE_VS, fragmentShader: PROBE_FS,
    // (one-sided on purpose: a two-sided see-through mesh is drawn twice; this disc is built facing the camera anyway)
    transparent: true, depthWrite: false, depthTest: true, colorWrite: false, fog: false,
  });
  return S;
}

const BEAM_VS = `
attribute float aT;
varying float vT;
varying float vEdge;
void main() {
  vT = aT;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vec3 n = normalize(normalMatrix * normal);
  vec3 v = projectionMatrix[2][3] == 0.0 ? vec3(0.0, 0.0, 1.0) : normalize(-mv.xyz);
  vEdge = abs(dot(n, v));
  gl_Position = projectionMatrix * mv;
}`;
const BEAM_FS = `
uniform vec3 uColor;
uniform float uI;
varying float vT;
varying float vEdge;
void main() {
  float along = pow(1.0 - vT, 1.7) * smoothstep(0.0, 0.12, vT);
  float a = uI * along * pow(vEdge, 1.6);
  gl_FragColor = vec4(uColor, a);
}`;

// ---------- the visibility probe (see the top of this file) ----------
export class Probe {
  constructor(group, y, tick) {
    const s = shared();
    this.seen = 1;      // 0..1, eased: how much of the lamp the camera sees
    this.seenWant = 1;  // the latest answer from the GPU
    this.query = null; this.asking = false; this.waiting = false;
    this.tick = tick ?? ((Math.random() * 3) | 0);   // its own frame count (a random start spreads the probes over frames)
    this.mesh = new THREE.Mesh(s.probeGeo, s.probeMat);
    this.mesh.position.y = y;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -5;   // first among the see-through things: only solid things are in the depth buffer yet
    this.mesh.visible = false;
    this.mesh.onBeforeRender = (renderer, scene, camera) => this.begin(renderer, camera);
    this.mesh.onAfterRender = () => this.end();
    group.add(this.mesh);
  }
  // the probe's draw is wrapped in an occlusion query (one at a time per probe; the answer is read in look)
  begin(renderer, camera) {
    const e = camera.matrixWorld.elements, hl = Math.hypot(e[8], e[10]);
    if (hl > 1e-3) { VIEW.x = e[8] / hl; VIEW.z = e[10] / hl; }
    if (this.waiting || !queriesOn(renderer)) return;
    if (!this.query) this.query = GL.createQuery();
    GL.beginQuery(GL.ANY_SAMPLES_PASSED_CONSERVATIVE, this.query);
    this.asking = true;
  }
  end() {
    this.mesh.visible = false;
    if (!this.asking) return;
    GL.endQuery(GL.ANY_SAMPLES_PASSED_CONSERVATIVE);
    this.asking = false; this.waiting = true;
  }
  // read the answer once the GPU has it (never waits for it), and ask again every third frame or so
  look(dt) {
    if (this.waiting) {
      if (GL.getQueryParameter(this.query, GL.QUERY_RESULT_AVAILABLE)) {
        this.seenWant = GL.getQueryParameter(this.query, GL.QUERY_RESULT) ? 1 : 0;
        this.waiting = false;
      }
    } else if (QUERIES !== false && ++this.tick % 3 === 0) this.mesh.visible = true;
    this.seen += (this.seenWant - this.seen) * Math.min(1, dt * 10);
    return this.seen;
  }
  off() { this.mesh.visible = false; this.seen = this.seenWant = 1; }   // asks afresh when it next lights up
}
// the horizontal direction toward the camera (followed from the last probe drawn)
export const viewDir = () => VIEW;

// the light a beacon casts: amber, a soft spot turning with the reflector and a share all round
const BEAM_TILT = 0.30;   // the light's spot points this far down (radians): it sweeps the ground round the machine
export class Beacon {
  constructor({ dotTexture, scale = 1, drop = 2.0, reach = 0, occ = null, led = false } = {}) {
    this.led = led;
    this.pulses = beaconDie() < 0.5 ? 2 : 3;
    const s = shared();
    this.drop = drop;
    this.scale = scale;
    // (the probe's start is drawn before the reflector's angle, the order the dice were drawn in before lights.js, so
    // the game's fixed-dice tests see the same world)
    const tick = (Math.random() * 3) | 0;
    this.level = 0;
    this.angle = (Math.random() + beaconDie()) % 1 * TAU;
    this.spinHz = SPIN_HZ * (0.94 + 0.12 * beaconDie());   // (row 84: each its own speed)
    this.lit = true; // force the first update to settle the off look
    const g = this.group = new THREE.Group();
    g.scale.setScalar(scale);

    const foot = new THREE.Mesh(s.footGeo, s.footMat);
    foot.castShadow = true;
    g.add(foot);
    const ol = new THREE.Mesh(s.outlineGeo, outlineMaterial(0.012));
    ol.renderOrder = -1;
    g.add(ol);

    this.rotor = new THREE.Group();
    g.add(this.rotor);
    this.rotorMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
    if (led) {
      const chips = new THREE.InstancedMesh(new THREE.BoxGeometry(0.027,0.048,0.014), this.rotorMat, 10);
      this.rotorMat.vertexColors = false;
      for (let i = 0; i < 10; i++) {
        const a = TAU * i / 10;
        chips.setMatrixAt(i, new THREE.Matrix4().makeRotationY(a).setPosition(Math.sin(a)*0.057, BULB_Y, Math.cos(a)*0.057));
      }
      this.rotor.add(chips);
    } else this.rotor.add(new THREE.Mesh(s.rotorGeo, this.rotorMat));
    this.beamMat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(1.0, 0.6, 0.16) }, uI: { value: 0 } },
      vertexShader: BEAM_VS, fragmentShader: BEAM_FS,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    this.beam = new THREE.Mesh(s.beamGeo, this.beamMat);
    this.beam.position.y = BULB_Y;
    this.beam.rotation.x = BEAM_TILT; // a touch downward, like a real lamp mounted on a roof
    this.beam.renderOrder = 3;
    this.beam.frustumCulled = false;
    this.rotor.add(this.beam);

    this.domeMat = new THREE.MeshPhongMaterial({
      color: 0xff9a14, transparent: true, opacity: 0.62, depthWrite: false,
      specular: 0xfff6d9, shininess: 96, emissive: 0x662400
    });
    this.domeMat.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', `
        #include <normal_fragment_maps>
        float ribs = sin(atan(vViewPosition.x,vViewPosition.z)*42.0 + vViewPosition.y*530.0);
        float rim = 1.0 - abs(dot(normal,normalize(vViewPosition)));
        normal = normalize(normal + vec3(0.,ribs*0.075,0.));
        diffuseColor.a *= clamp(0.56+rim*0.88+0.09*ribs,0.42,1.);
      `);
    };
    this.dome = new THREE.Mesh(s.domeGeo, this.domeMat);
    this.dome.renderOrder = 2;
    g.add(this.dome);

    this.glowMat = new THREE.SpriteMaterial({ map: dotTexture || null, color: 0xffa531, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
    this.glow = new THREE.Sprite(this.glowMat);
    this.glow.position.y = BULB_Y + 0.01;
    this.glow.renderOrder = 4;
    g.add(this.glow);

    this.probe = new Probe(g, BULB_Y, tick);

    // the light it casts (lights.js): from the bulb, along the turning reflector, out to about twice its height
    this.lamp = addLamp({ obj: g, at: [0, BULB_Y, 0], dir: [0, 0, 1], color: 0xff8f2a, power: 2.6, kind: 'beacon',
      reach: reach || Math.min(12, 5 + drop * 1.8), cone: led ? null : [40, 9], spill: led ? 1 : 0.09, occ });
    this.show(false);
  }

  show(v) {
    this.beam.visible = v; this.glow.visible = v;
    if (!v) this.probe.off();
  }

  update(dt, time, on = 1) {
    on = on > 1 ? 1 : on < 0 ? 0 : on;
    this.level += (on - this.level) * Math.min(1, dt * 4);
    const L = this.level;
    if (L < 0.003 && on <= 0) {
      if (this.lit) {
        this.lit = false;
        this.level = 0;
        this.lamp.i = 0;
        this.show(false);
        this.domeMat.color.setRGB(0.54, 0.35, 0.1);
        this.domeMat.opacity = 0.7;
        this.domeMat.emissive.setScalar(0);
        this.rotorMat.color.setRGB(0.42, 0.4, 0.38);
      }
      return false;
    }
    if (!this.lit) { this.lit = true; this.show(true); }
    if (!this.hooked) this.hooked = watchScene(this.group);
    const seen = this.probe.look(dt);
    // the motor spins up and down with the power
    const spin = Math.min(1, L * 1.4);
    if (this.led) {
      this.angle = (this.angle + dt * (0.62 + this.spinHz * 0.25)) % 1;
      const period = 0.14;
      const phase = this.angle % period;
      const burst = this.angle < period * this.pulses;
      const peak = burst ? Math.sin(Math.PI * Math.min(phase / 0.1, 1)) ** 2 : 0;
      const pulse = LAMPS.reduced ? 0.34 : peak;
      this.envelope = (this.envelope || 0) + (Number(burst) - (this.envelope || 0)) * (1 - Math.exp(-dt * 19));
      this.lamp.i = L * (LAMPS.reduced ? 0.23 : 0.08 + 0.72 * this.envelope);
      this.rotorMat.color.setRGB(0.45 + 3*pulse, 0.18 + 1.4*pulse, 0.06 + 0.52*pulse);
      this.domeMat.emissive.setRGB(0.22 + pulse, 0.06 + 0.36*pulse, 0.008);
      this.domeMat.color.setHex(0xff9d18);
      this.domeMat.opacity = 0.51;
      this.beam.visible = false;
      this.glow.visible = seen > 0.01;
      this.glowMat.opacity = L * seen * (0.10 + 0.72*pulse);
      this.glow.scale.setScalar(0.38 + 0.32*pulse);
      return true;
    }
    this.angle = (this.angle + dt * TAU * this.spinHz * spin) % TAU;
    this.rotor.rotation.y = this.angle;
    const lx = Math.sin(this.angle), lz = Math.cos(this.angle);
    const ct = Math.cos(BEAM_TILT);
    this.lamp.dir.set(lx * ct, -Math.sin(BEAM_TILT), lz * ct);
    this.lamp.spill = LAMPS.reduced ? 1 : .09;
    this.lamp.i = L * (LAMPS.reduced ? 0.25 : 1);

    // how squarely the beam points at the camera, from the beacon's world orientation (last frame's matrix)
    const e = this.group.matrixWorld.elements;
    const wx = e[0] * lx + e[8] * lz, wz = e[2] * lx + e[10] * lz;
    const hl = Math.hypot(wx, wz) || 1;
    const eye = this.lamp.eye || VIEW;
    const f = Math.max(0, (wx * eye.x + wz * eye.z) / hl);
    const face = LAMPS.reduced ? 0.18 : f ** 8;
    this.domeMat.emissive.setRGB(L*(0.35+face), L*(0.09+0.46*face), L*face*0.08);
    this.beamMat.uniforms.uI.value = L * (0.12 + 0.55*LAMPS.haze + 0.18*LAMPS.dark) * (0.65 + 0.35*face) * seen;
    this.glowMat.opacity = L * (0.22 + 0.62 * face) * seen;
    this.glow.visible = seen > 0.01;
    this.beam.visible = this.glow.visible && !LAMPS.reduced;
    const gs = 0.36 + 0.3 * face;
    this.glow.scale.set(gs, gs, 1);
    const d = 0.55 + 0.45 * L, b = 0.1 * face * L;
    this.domeMat.color.setRGB(Math.min(1, d + b), Math.min(1, (0.35 + 0.33 * L) + b * 0.8), 0.1 + 0.1 * L);
    this.domeMat.opacity = 0.7 - 0.12 * L;
    const r = 0.42 + 0.58 * L;
    this.rotorMat.color.setRGB(r, r, r);
    return true;
  }
}

// ---------- the site manager's light bar (rows 50, 72, 75) ----------
// A full-width amber bar across the pickup's roof in place of the round beacon: N amber lens sections (6 on the pickup)
// under a clear cover, dark end caps. It flashes the way a real amber warning bar does (row 75, Eddie: "realistic
// light effects ... the right strobe patterns ... the light flashes need to hit off all surfaces, like the rotating
// beacons"): the bar steps through the patterns real bars ship with (a bar's "cycle all" mode), each for a few seconds:
//   quad alternating   the left half bursts four quick flashes, then the right half
//   double alternating two quick flashes a side
//   center and outside the middle pair and the four outer sections take turns, four flashes each
//   sweep              the sections fire one after another left to right and back, like a traffic advisor
//   triple all         every section three quick flashes together, then a rest
// Each flash of a lens is a sharp near-white peak (about 50 ms, three frames) with dim lit amber between, a soft glow
// blooming over the section.
// The light it throws (a lamp of lights.js, the same lamp term as the beacons, stronger than a beacon at its peak):
// amber all round from the side that is bursting, so the ground, its own roof and bonnet, the machines, trees and
// water nearby flash with each burst and the light jumps from side to side as the bar alternates.
// Photosensitive safety (hard rule, toddlers): on the big lit areas a whole burst is one flash: the scene light rises
// at the start of a burst, holds while it lasts (a ripple under 10% of its level inside it, which does not count as a
// flash) and eases off after it, and every pattern keeps bursts at most 2.5 a second over the whole bar, with a dark moment between patterns (real
// SAE J845 amber bars burst 1 to 2 times a second a side), under the limit of 3 flashes a second. Only the small
// lenses and their glows flash at a real bar's quick rate inside a burst. barFlashes() below measures it.
// Never through solid things: the glows use the same occlusion probe as the beacon; the lenses and cover are ordinary
// depth-tested meshes. Cheap: the sections are one instanced mesh with a colour each (one draw), the base and caps one
// mesh, the cover one, and the glows ride the shared lamp glow batch of lights.js (no draw of their own). Its own dice
// (not Math.random: the game's seeded dice stay as they were) and no allocation per frame.
// API as Beacon: new LightBar({ dotTexture, width, n, occ }), group, update(dt, time, on) -> lit or fading
const FL_ON = 0.05, FL_RISE = 0.012, FL_FADE = 0.022;   // one lens flash: up in 12 ms, held to 50 ms, gone in about 40
const PAT_SECS = 5.5;   // how long each pattern runs before the next
const PAT_REST = 0.45;  // a dark moment between two patterns (so the change never squeezes in an extra flash)
// a pattern: its cycle (s) and its bursts: [start in the cycle (s), sections ('L' left half, 'R' right, 'C' centre
// pair, 'O' outer four, 'A' all, or a section index list), flashes, flash period (s)]; 'sweep' fires one section at a
// time across and back
const PATTERNS = [
  { name: 'quad alternating', cycle: 0.86, bursts: [[0, 'L', 4, 0.085], [0.43, 'R', 4, 0.085]] },
  { name: 'double alternating', cycle: 0.8, bursts: [[0, 'L', 2, 0.1], [0.4, 'R', 2, 0.1]] },
  { name: 'center and outside', cycle: 0.86, bursts: [[0, 'C', 4, 0.085], [0.43, 'O', 4, 0.085]] },
  { name: 'sweep', cycle: 1.2, sweep: 0.075 },
  { name: 'triple all', cycle: 0.75, bursts: [[0, 'A', 3, 0.09]] },
];
let BS = null, BAR_SEED = 0x2f6b1d;
function barShared() {
  if (BS) return BS;
  BS = { seg: new THREE.BoxGeometry(1, 1, 1) };
  return BS;
}
// a small dice of its own (mulberry32)
function barDice(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
// which sections a burst names, as a bit mask
function groupMask(g, n) {
  const h = n >> 1, all = (1 << n) - 1;
  if (Array.isArray(g)) return g.reduce((m, k) => m | (1 << k), 0);
  if (g === 'L') return (1 << h) - 1;
  if (g === 'R') return all & ~((1 << h) - 1);
  if (g === 'C') return n % 2 ? 1 << h : (1 << (h - 1)) | (1 << h);
  if (g === 'O') return all & ~groupMask('C', n);
  return all;
}
// the bar's state at time t into a pattern (no allocation): out.lens (bit mask of the sections lit now, each at the
// peak of a quick flash), out.burst (bit mask of the sections whose burst is under way: the scene light's envelope),
// out.since (s since this burst began, or -1), out.ripple (0..1, the quick flashes inside the burst)
function patternAt(P, t, n, out) {
  out.lens = 0; out.burst = 0; out.since = -1; out.ripple = 0;
  if (t < 0) return out;
  const tc = t % P.cycle;
  if (P.sweep) {
    const steps = 2 * n - 2, s = P.sweep, k0 = Math.floor(tc / s);
    if (k0 < steps) {
      const k = k0 < n ? k0 : 2 * n - 2 - k0, u = tc - k0 * s;
      out.burst = (1 << n) - 1; out.since = tc; out.sweepAt = k + u / s;
      const f = u < FL_RISE ? u / FL_RISE : u < FL_ON ? 1 : Math.max(0, 1 - (u - FL_ON) / FL_FADE);
      if (f > 0) { out.lens = 1 << k; out.ripple = f; }
    }
    return out;
  }
  const M = (P._m || (P._m = {}))[n] || (P._m[n] = P.bursts.map((B) => groupMask(B[1], n)));
  for (let i = 0; i < P.bursts.length; i++) {
    const [b0, , nf, per] = P.bursts[i], u = tc - b0, len = (nf - 1) * per + FL_ON + FL_FADE;
    if (u < 0 || u >= len) continue;
    const mask = M[i];
    out.burst |= mask; out.since = u;
    const k = Math.min(nf - 1, Math.floor(u / per)), v = u - k * per;
    const f = v < FL_RISE ? v / FL_RISE : v < FL_ON ? 1 : Math.max(0, 1 - (v - FL_ON) / FL_FADE);
    if (f > 0 && v < per) { out.lens |= mask; out.ripple = Math.max(out.ripple, f); }
  }
  return out;
}
const _pat = { lens: 0, burst: 0, since: -1, ripple: 0, sweepAt: 0 };
export class LightBar {
  constructor({ dotTexture, width = 1.4, n = 6, occ = null } = {}) {
    const bs = barShared();
    this.n = n; this.width = width;
    const tick = (Math.random() * 3) | 0;   // (drawn first, as a beacon's: see Beacon)
    this.level = 0; this.lit = true;
    this.dice = barDice(BAR_SEED = (BAR_SEED * 1103515245 + 12345) >>> 0);
    // where it is in its patterns (each bar starts at its own pattern and phase, so two bars never flash together)
    this.pat = (this.dice() * PATTERNS.length) | 0;
    this.patT = this.dice() * PAT_SECS;
    this.t = 0;
    // each section: time since its last lens flash began, how bright now (0..1), lens flashes counted (for the checks)
    this.since = new Float32Array(n).fill(9); this.flash = new Float32Array(n); this.flashes = new Uint32Array(n);
    this.lensWas = 0;
    // the light on the scene: its envelope (0..1), the side it comes from (x along the bar)
    this.env = 0; this.glowX = 0; this.burstWas = 0;
    const g = this.group = new THREE.Group();
    const sw = width / n;
    // the lens sections: one instanced mesh, a colour per section
    this.segMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.segs = new THREE.InstancedMesh(bs.seg, this.segMat, n);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(sw * 0.86, 0.07, 0.17), p = new THREE.Vector3();
    for (let k = 0; k < n; k++) { p.set(-width / 2 + sw * (k + 0.5), 0.045, 0); m4.compose(p, q, sc); this.segs.setMatrixAt(k, m4); this.segs.setColorAt(k, new THREE.Color(0.3, 0.1, 0.015)); }
    this.segs.frustumCulled = false;
    g.add(this.segs);
    // the dark base and end caps under and round the lenses, and a thin dark divider between sections (one merged mesh)
    const parts = [{ geo: new THREE.BoxGeometry(width + 0.04, 0.025, 0.22), matrix: at(0, 0.0125, 0), color: 0x2a2d31 }];
    for (const sx of [-1, 1]) parts.push({ geo: new THREE.BoxGeometry(0.05, 0.1, 0.22), matrix: at(sx * (width / 2 + 0.03), 0.05, 0), color: 0x2a2d31 });
    for (let k = 1; k < n; k++) parts.push({ geo: new THREE.BoxGeometry(sw * 0.1, 0.075, 0.18), matrix: at(-width / 2 + sw * k, 0.047, 0), color: 0x2a2d31 });
    const base = new THREE.Mesh(mergeColored(parts), toon(0xffffff, { vertexColors: true }));
    base.castShadow = true;
    g.add(base);
    // the clear cover
    this.coverMat = new THREE.MeshBasicMaterial({ color: 0xffd9a0, transparent: true, opacity: 0.14, depthWrite: false });
    const cover = new THREE.Mesh(bs.seg, this.coverMat);
    cover.scale.set(width + 0.02, 0.09, 0.21); cover.position.y = 0.05; cover.renderOrder = 2;
    g.add(cover);
    // the glows: a soft bloom over each section while it flashes, drawn with every other lamp glow in the one shared
    // batch of lights.js (VehicleLights adds these records to its own): no draw of its own
    this.glows = [];
    for (let k = 0; k < n; k++) this.glows.push({ m: g, lens: false, gcol: new THREE.Color(0xffc060), op: 0, ox: -width / 2 + sw * (k + 0.5), oy: 0.13, oz: 0.04, size: 0.75 });   // (above the cover: not hidden in its own lens)
    this.probe = new Probe(g, 0.06, tick);   // the visibility probe, as the beacon's
    // the light it casts (lights.js): amber all round from the side that bursts, brighter than a beacon at its peak and
    // reaching further (a beacon on the pickup's roof reaches about 8.5)
    this.lamp = addLamp({ obj: g, at: [0, 0.06, 0], color: 0xff9a30, power: 2.3, kind: 'bar', reach: 9.5, spill: 1, occ });
  }
  get pattern() { return PATTERNS[this.pat].name; }
  update(dt, time, on = 1) {
    on = on > 1 ? 1 : on < 0 ? 0 : on;
    this.level += (on - this.level) * Math.min(1, dt * 4);
    const L = this.level, n = this.n, c = _barC;
    if (L < 0.003 && on <= 0) {
      if (this.lit) {
        this.lit = false; this.level = 0; this.lamp.i = 0; this.env = 0; this.lensWas = 0; this.burstWas = 0;
        c.setRGB(0.3, 0.1, 0.015);
        for (let k = 0; k < n; k++) { this.segs.setColorAt(k, c); this.flash[k] = 0; this.since[k] = 9; this.glows[k].op = 0; }
        this.segs.instanceColor.needsUpdate = true;
        this.probe.off();
      }
      return false;
    }
    this.lit = true;
    const seen = this.probe.look(dt);
    // the pattern: runs while powered up; the next one after PAT_SECS, started at the top of its cycle
    let P = PATTERNS[this.pat];
    if (on > 0.5) {
      this.t += dt; this.patT += dt;
      if (this.patT >= PAT_SECS && this.t % P.cycle < dt * 1.5) { this.pat = (this.pat + 1) % PATTERNS.length; this.patT = 0; this.t = -PAT_REST; P = PATTERNS[this.pat]; }
    }
    const S = on > 0.5 ? patternAt(P, this.t, n, _pat) : (_pat.lens = 0, _pat.burst = 0, _pat.ripple = 0, _pat);
    const sw = this.width / n, dark = 1 + 0.4 * LAMPS.dark;
    let sx = 0, sn = 0;
    for (let k = 0; k < n; k++) {
      const bit = 1 << k, lit = (S.lens & bit) !== 0;
      if (lit && !(this.lensWas & bit)) { this.since[k] = 0; this.flashes[k]++; }
      this.since[k] += dt;
      // the lens: snaps up with the flash, falls off fast after it (a few frames), dim lit amber between
      const f = lit ? Math.max(S.ripple, this.flash[k]) : this.flash[k] * Math.exp(-dt / 0.02);
      this.flash[k] = f;
      const v = L * (LAMPS.reduced ? 0.28 : f);
      c.setRGB(Math.min(1, 0.3 + 0.15 * L + 0.7 * v), Math.min(1, 0.1 + 0.05 * L + 0.62 * v), 0.015 + 0.35 * v * v);
      this.segs.setColorAt(k, c);
      this.glows[k].op = v > 0.02 ? Math.min(1, v * seen * dark) : 0;
      if (S.burst & bit) { sx += -this.width / 2 + sw * (k + 0.5); sn++; }
    }
    this.lensWas = S.lens;
    this.segs.instanceColor.needsUpdate = true;
    // the light on the scene: one flash a burst. It rises in about 30 ms when a burst begins, holds while it lasts (a
    // ripple of 6% with the quick lens flashes, under the 10% that counts as a flash) and eases off after it (about 90 ms)
    const burst = S.burst !== 0;
    if (burst) {
      this.env += (1 - this.env) * Math.min(1, dt / 0.03);
      // it comes from the side that is bursting (the sweep: from the section firing now)
      this.glowX = P.sweep ? -this.width / 2 + sw * (S.sweepAt + 0.5) : sx / sn;
    } else this.env *= Math.exp(-dt / 0.09);
    this.burstWas = S.burst;
    this.lamp.at.x = LAMPS.reduced ? 0 : this.glowX * 1.3;   // (a little out past the bar's end: the light reads as coming from that side)
    this.lamp.i = LAMPS.reduced ? L * 0.22 : L * (0.1 + 0.9 * this.env * (0.94 + 0.06 * (burst ? S.ripple : 0)));
    return true;
  }
}
const _barC = new THREE.Color();
// the bar's flash count for the checks: bursts a second on the big lit areas, over a whole pattern cycle each
// (a burst is one flash there, see the top of this section)
export function barFlashes() {
  return PATTERNS.map((P) => ({ name: P.name, perSec: +((P.sweep ? 1 : new Set(P.bursts.map((b) => b[0])).size) / P.cycle).toFixed(2) }));
}
