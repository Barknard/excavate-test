// Vehicle lights: one shared module for the lamps of every machine (and the crane's beacon).
//
// Every vehicle gets four kinds of light, driven from its own state:
//   headlights     warm white, on while it runs; they light what is in front of it (the ground, its own bucket or
//                  blade, the next machine, the trees) in a soft cone
//   brake lights   red, on when it slows down or stops (and for a moment after it stops), a faint tail glow while it runs
//   reverse lights white, on while it backs up; they light the ground behind it
//   the top light  the rotating amber beacon (beacon.js), or, on the site manager's pickup, a full-width amber light bar
//                  whose 6 sections flash in a real bar's patterns, its light jumping side to side (beacon.js LightBar)
// A machine's model only marks where its lamps sit (markers, kit.js): 'lamp0', 'lamp1'... (headlights), 'brake0'...,
// 'rev0'..., and 'beaconAt' or 'lightBar'. A new machine gets all four kinds of light just by adding the markers;
// VehicleLights finds them, adds the lenses and glows, and drives them. Speed, braking and backing up are read from the
// machine's own movement (its root and heading), so it works the same for every machine.
//
// Light on the surroundings: each lamp is a light of the shared lamp term in every lit material (LAMP, below). The
// pool here gathers every lit lamp each frame, just before the picture is drawn (the scene's onBeforeRender), and gives
// the slots to the ones that matter most: bright, near the middle of the view. How dark it is comes from the scene's
// own sun (its height and strength), so the lamps need nothing from the daylight code. By day only DAY_SLOTS slots are
// handed out (the beacons still show a little, headlights do not), rising to all LAMP_N as the sun sets. Cost on the CPU: a few matrix
// sums per lit lamp per frame; on the GPU: a short loop per lit pixel over the slots in use (it stops at the first
// empty one).
//
// Photosensitive rule: the beacons turn at 0.8 a second and every change of their light is smooth; the light bar's
// light on the scene flashes once a burst, at most about 2.5 bursts a second (beacon.js LightBar), only its small
// lenses flash faster.
//
// API:
//   addLamp({ obj, at, dir, color, power, kind, reach, cone: [edge, core] (degrees, omit: all round), spill, occ })
//     -> the lamp (set lamp.i 0..1 each frame, lamp.dir in obj's frame); removeLamp(lamp)
//     kind: 'beacon' | 'bar' | 'head' | 'tail' (how much it shows by day)
//     occ:  { obj, hx, hz, cx, cz } a footprint (in obj's x/z, half sizes and centre) the lamp does not reach under
//   watchScene(obj) the scene obj is in starts handing out the slots before each draw (true once it is in one)
//   LAMPS.dark  0 (full day) .. 1 (dusk), as last seen; LAMPS.used  slots in use last frame
//   new VehicleLights(host, { model, mount, dotTexture, beaconScale, occ })   host: root, heading, reversing (optional)
//     .update(dt, time, on) -> true while any of its lights is lit or fading; on 0..1 (0 when the machine sleeps)
//     .top   the Beacon or LightBar
//   lampAt(parent, kind, i, [x, y, z], { dir, s, w, h }) a marker ('lamp' | 'brake' | 'rev')
import * as THREE from 'three';
import { roofFor } from './framework/fleet.js';
import { Beacon, LightBar } from './beacon.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// ---------------------------------------------------------------- the lamp term in every lit material
// Real three.js lights are too costly for up to twenty machines with four kinds of lamp each (every light is looped by
// every lit material, a change in their number recompiles every shader, and the toon shading looks each one up in the
// gradient texture). Instead one small term is added to every lit material's shader (toon, lambert, phong, standard,
// physical: the machines, the ground, the trees, the crane, the props, the animals) through the shared light chunks:
// it sums the lamps in the slots, passed as six small uniform arrays that every material shares (one typed array each,
// so nothing is copied or recompiled). Each lamp is a soft spot (or all round) with a smooth falloff to its range, a
// soft cone, an all-round share (a rotating beacon's spill), and optionally the footprint of its own machine: below the
// lamp's base and inside that box (under the machine's own body) it does not reach. The loop stops at the first empty
// slot, so by day, with only a few slots handed out, it costs little.
//   lampP[i]  view-space position, w = 1 / range^2 (0: no more lamps)
//   lampC[i]  colour times intensity, w = cosine of the cone's edge (below -1.5: all round)
//   lampD[i]  view-space direction, w = 1 / (cosine of the cone's core - cosine of its edge)
//   lampR[i]  view-space base of the lamp (the top of its machine), w = all-round share (0..1), plus 2 with a footprint
//   lampA[i], lampB[i]  the footprint: view-space x and z axes over the half sizes, w = the base's offset along them
// Water (terrain.js) adds lampLight() to its own shader with ...LAMP in its uniforms.
// Uniform capacity stays fixed so quality changes never recompile the shaders.
export const LAMP_N = 16;
const lampArr = () => ({ value: new Float32Array(LAMP_N * 4) });
export const LAMP = { lampBlock: lampArr(), lampP: lampArr(), lampC: lampArr(), lampD: lampArr(), lampR: lampArr(), lampA: lampArr(), lampB: lampArr() };
export const LAMP_GLSL = `
#define LAMP_N ${LAMP_N}
uniform vec4 lampP[ LAMP_N ];
uniform vec4 lampC[ LAMP_N ];
uniform vec4 lampD[ LAMP_N ];
uniform vec4 lampR[ LAMP_N ];
uniform vec4 lampA[ LAMP_N ];
uniform vec4 lampB[ LAMP_N ];
uniform vec4 lampBlock[ LAMP_N ];
vec3 lampResponse(vec3 P, vec3 N, float gloss) {
  vec3 eye = isOrthographic ? vec3(0.,0.,1.) : normalize(-P);
	vec3 sum = vec3( 0.0 );
	vec3 up = viewMatrix[ 1 ].xyz;
	for ( int i = 0; i < LAMP_N; i ++ ) {
		vec4 lp = lampP[ i ];
		if ( lp.w <= 0.0 ) break;
		vec3 L = lp.xyz - P;
		float f = 1.0 - dot( L, L ) * lp.w;
		if ( f <= 0.0 ) continue;
		vec3 l = normalize( L );
		float k = f * f * smoothstep( -0.1, 0.45, dot( N, l ) );
		vec4 lc = lampC[ i ];
		vec4 lr = lampR[ i ];
		float occ = step( 1.5, lr.w );
		float fl = lr.w - 2.0 * occ;
		if ( lc.w > -1.5 ) {
			vec4 ld = lampD[ i ];
			float c = clamp( ( dot( - l, ld.xyz ) - lc.w ) * ld.w, 0.0, 1.0 );
			k *= fl + ( 1.0 - fl ) * c * c * ( 3.0 - 2.0 * c );
		}
		if ( occ > 0.5 ) {
			vec3 q = P - lr.xyz;
			vec4 a = lampA[ i ], b = lampB[ i ];
			float e = max( abs( dot( q, a.xyz ) + a.w ), abs( dot( q, b.xyz ) + b.w ) );
			k *= max( smoothstep( 0.9, 1.15, e ), smoothstep( - 0.3, - 0.06, dot( q, up ) ) );
		}
		// Soft shadows from nearby machine hulls, in the same space as the lamps.
    if (i < 3) {
      for (int j=0;j<3;j++) {
        vec4 block = lampBlock[i*3+j];
        if (block.w <= 0.) break;
        vec3 delta = block.xyz - P;
        float along = dot(delta,l);
        if (along > block.w && along < length(L)-0.1) {
          float radius = length(delta-l*along)/block.w;
          k *= mix(0.09,1.,smoothstep(0.68,1.18,radius));
        }
      }
    }
    float spec = pow(clamp(dot(N,normalize(l+eye)),0.,1.),mix(18.,105.,gloss));
    sum += lc.rgb * k * (1.0 + gloss * 5.0 * spec) / (1.0 + 0.085 * dot(L,L));
	}
  return sum;
}
vec3 lampLight(vec3 P, vec3 N) { return lampResponse(P, N, 0.16); }
`;
(function lampChunks() {
  const C = THREE.ShaderChunk, SL = THREE.ShaderLib;
  if (!C || !C.lights_pars_begin || /lampLight/.test(C.lights_pars_begin)) return;
  C.lights_pars_begin += LAMP_GLSL;
  C.lights_fragment_end += '\nreflectedLight.directDiffuse += lampLight( geometryPosition, geometryNormal ) * material.diffuseColor;\n';
  for (const k of ['toon', 'lambert', 'phong', 'standard', 'physical']) if (SL[k]) Object.assign(SL[k].uniforms, LAMP);
})();

// ---------------------------------------------------------------- the pool of lamps
// how much of each kind shows by day and at dusk (times its power): headlights do not show in bright sun
const DAY = { beacon: [0.45, 0.8], bar: [0.45, 0.8], head: [0, 1.0], tail: [0.3, 0.8] };
const ALL = new Set();
export const LAMPS = { dark: 0, used: 0, all: ALL, quality: 1, focus: null, reduced: false, haze: 0 };
const blocker = new THREE.Vector3();
function shadows(scene, lamp, slot, view) {
  const data = LAMP.lampBlock.value;
  let count = 0;
  for (const root of scene.children) {
    if (!root.userData.machine || !root.visible || root === lamp.occ?.obj) continue;
    const p = root.position;
    const r = root.userData.lightRadius || 0.85;
    if ((p.x-lamp.wx)**2 + (p.z-lamp.wz)**2 > lamp.reach**2) continue;
    blocker.set(p.x, p.y+r, p.z).applyMatrix4(view);
    const offset = (slot*3+count)*4;
    blocker.toArray(data, offset);
    data[offset+3] = r;
    if (++count === 3) break;
  }
}

export function addLamp({ obj, at = [0, 0, 0], dir = null, color = 0xffffff, power = 1, kind = 'head', reach = 6, cone = null, spill = 0, occ = null }) {
  const L = {
    kind, obj, at: new THREE.Vector3(...at), dir: dir ? new THREE.Vector3(...dir) : null, color: new THREE.Color(color), power, day: DAY[kind] || DAY.head,
    reach, cosOut: cone ? Math.cos(cone[0] * Math.PI / 180) : -2, cosIn: cone ? Math.cos(cone[1] * Math.PI / 180) : 1, spill, occ,
    i: 0, k: 0, score: 0, sel: false, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0,
  };
  ALL.add(L);
  return L;
}
export function removeLamp(L) { ALL.delete(L); }

// draws hook: the scene calls frame() just before it is drawn (the camera's matrices are fresh then)
const HOOKED = new WeakSet();
export function watchScene(o) {
  let s = o;
  while (s.parent) s = s.parent;
  if (!s.isScene || HOOKED.has(s)) return !!s.isScene;
  HOOKED.add(s);
  const before = s.onBeforeRender;
  s.onBeforeRender = function (renderer, scene, camera, target) {
    before.call(this, renderer, scene, camera, target);
    if (camera) frame(camera, scene);
    drawLamps(scene);
  };
  return true;
}

const cands = [];
const byScore = (a, b) => b.score - a.score;
const P = LAMP.lampP.value, C = LAMP.lampC.value, Dv = LAMP.lampD.value, R = LAMP.lampR.value, A = LAMP.lampA.value, B = LAMP.lampB.value;
// how dark it is, from the scene's sun (the shadow-casting directional light): 0 with the sun high and strong (day),
// about 0.6 in the golden hour, 1 at dusk with the sun low and weak
let SUN = null;
function darkness(scene) {
  if (!SUN || SUN.parent !== scene) { SUN = null; for (const o of scene.children) if (o.isDirectionalLight && o.castShadow) { SUN = o; break; } }
  if (!SUN) return 0;
  const p = SUN.position, t = SUN.target.position, dy = p.y - t.y, h = Math.hypot(p.x - t.x, p.z - t.z);
  const elev = Math.atan2(dy, h) * 180 / Math.PI;
  return clamp(Math.max((50 - elev) / 40, 1 - SUN.intensity / 2.2), 0, 1);
}
function frame(camera, scene) {
  const dark = LAMPS.dark = darkness(scene);
  const slots = [4, 8, 16][LAMPS.quality];
  LAMP.lampBlock.value.fill(0);
  const M = camera.matrixWorldInverse.elements;
  const z = camera.zoom || 1;
  const ortho = !!camera.isOrthographicCamera;
  const hw = ortho ? (camera.right - camera.left) / (2 * z) : 0, hh = ortho ? (camera.top - camera.bottom) / (2 * z) : 0;
  cands.length = 0;
  for (const L of ALL) {
    const k = L.i > 0 ? L.i * L.power * (L.day[0] + L.day[1] * dark) : 0;
    if (k < 0.05) { L.sel = false; continue; }
    const e = L.obj.matrixWorld.elements, p = L.at;
    const wx = e[0] * p.x + e[4] * p.y + e[8] * p.z + e[12], wy = e[1] * p.x + e[5] * p.y + e[9] * p.z + e[13], wz = e[2] * p.x + e[6] * p.y + e[10] * p.z + e[14];
    if (camera.isPerspectiveCamera) {
      const eye = L.eye || (L.eye = new THREE.Vector3());
      eye.set(camera.position.x - wx, 0, camera.position.z - wz).normalize();
    } else L.eye = null;
    const vx = M[0] * wx + M[4] * wy + M[8] * wz + M[12], vy = M[1] * wx + M[5] * wy + M[9] * wz + M[13], vz = M[2] * wx + M[6] * wy + M[10] * wz + M[14];
    let off;
    if (ortho) {
      if (Math.abs(vx) > hw + L.reach || Math.abs(vy) > hh + L.reach) { L.sel = false; continue; }
      off = (vx * vx + vy * vy) / (hh * hh + 1e-6);
    } else {
      if (vz > L.reach || Math.abs(vx)*camera.projectionMatrix.elements[0] > -vz + L.reach*3 || Math.abs(vy)*camera.projectionMatrix.elements[5] > -vz + L.reach*3) continue;
      off = (vx*vx + vy*vy) / (vz*vz + 1e-6);
    }
    L.k = k; L.wx = wx; L.wy = wy; L.wz = wz; L.vx = vx; L.vy = vy; L.vz = vz;
    L.score = k * L.reach * (L.sel ? 1.4 : 1) / (1 + off);   // a lamp that has a slot keeps it unless another clearly beats it
    if (L.kind === 'bar' || L.kind === 'beacon') {
      L.score *= LAMPS.focus && L.occ?.obj === LAMPS.focus ? 12 : 1.8;
    }
    cands.push(L);
  }
  if (cands.length > slots || LAMPS.quality > 0) cands.sort(byScore);
  const n = Math.min(slots, cands.length);
  for (let j = n; j < cands.length; j++) cands[j].sel = false;
  for (let j = 0; j < n; j++) {
    const L = cands[j], o = j * 4;
    L.sel = true;
    if (j < [0,1,3][LAMPS.quality]) shadows(scene, L, j, camera.matrixWorldInverse);
    P[o] = L.vx; P[o + 1] = L.vy; P[o + 2] = L.vz; P[o + 3] = 1 / (L.reach * L.reach);
    C[o] = L.color.r * L.k; C[o + 1] = L.color.g * L.k; C[o + 2] = L.color.b * L.k; C[o + 3] = L.dir ? L.cosOut : -2;
    const e = L.obj.matrixWorld.elements;
    if (L.dir) {
      const d = L.dir;
      const wx = e[0] * d.x + e[4] * d.y + e[8] * d.z, wy = e[1] * d.x + e[5] * d.y + e[9] * d.z, wz = e[2] * d.x + e[6] * d.y + e[10] * d.z;
      let x = M[0] * wx + M[4] * wy + M[8] * wz, y = M[1] * wx + M[5] * wy + M[9] * wz, zz = M[2] * wx + M[6] * wy + M[10] * wz;
      const l = Math.hypot(x, y, zz) || 1;
      Dv[o] = x / l; Dv[o + 1] = y / l; Dv[o + 2] = zz / l; Dv[o + 3] = 1 / Math.max(1e-3, L.cosIn - L.cosOut);
    }
    // the footprint (under its own machine): the lamp's base (its obj's origin), the box's axes over its half sizes
    const F = L.occ;
    if (F) {
      const bx = e[12], by = e[13], bz = e[14];
      R[o] = M[0] * bx + M[4] * by + M[8] * bz + M[12]; R[o + 1] = M[1] * bx + M[5] * by + M[9] * bz + M[13]; R[o + 2] = M[2] * bx + M[6] * by + M[10] * bz + M[14];
      R[o + 3] = 2 + L.spill;
      const f = F.obj.matrixWorld.elements;
      const cx = f[0] * F.cx + f[8] * F.cz + f[12], cz = f[2] * F.cx + f[10] * F.cz + f[14];
      axis(A, o, M, f[0], f[2], F.hx, bx - cx, bz - cz);
      axis(B, o, M, f[8], f[10], F.hz, bx - cx, bz - cz);
    } else R[o + 3] = L.spill;
  }
  for (let j = n; j < LAMP_N; j++) P[j * 4 + 3] = 0;
  LAMPS.used = n;
}
// one footprint axis: horizontal unit (ax, az) over the half size h, in view space; w = the base's offset along it
function axis(T, o, M, ax, az, h, dx, dz) {
  const l = Math.hypot(ax, az) || 1, x = ax / l / h, z = az / l / h;
  T[o] = M[0] * x + M[8] * z; T[o + 1] = M[1] * x + M[9] * z; T[o + 2] = M[2] * x + M[10] * z;
  T[o + 3] = dx * x + dz * z;
}

// ---------------------------------------------------------------- markers
export function lampAt(parent, kind, i, [x, y, z], { dir = kind === 'lamp' ? 1 : -1, s = 1, w = 0.1, h = 0.07 } = {}) {
  const m = new THREE.Object3D();
  m.name = kind + i; m.position.set(x, y, z);
  m.userData.dir = dir; m.userData.s = s; m.userData.w = w; m.userData.h = h;
  parent.add(m);
  return m;
}
const markers = (model, kind) => { const out = []; let m; while ((m = model.getObjectByName(kind + out.length))) out.push(m); return out; };

// ---------------------------------------------------------------- the lamps drawn: three draws for the whole fleet
// Every lens and every glow of every vehicle is drawn by one shared batch per scene, not one mesh or sprite each (with
// twenty machines a sprite per lamp was about thirty more draw calls at dusk, and the lenses of a few machines drew
// one by one too). Just before each draw (the same onBeforeRender as the lamp pool, matrices fresh) the batch walks
// every vehicle's lamp markers once: a marker that is drawn (it and every parent visible, in this scene) puts its lens
// into one of two instanced meshes (round headlight lenses, flat brake and reverse lenses; unlit, tinted per lamp) and,
// while its glow shows, a glow into one instanced quad that turns to face the camera (soft dot, added light, the same
// look as the old sprites, fog included). Nothing is added to the machines' own models, so their merged meshes are
// a little smaller too.
let G = null;
function geos() {
  if (G) return G;
  G = {
    head: new THREE.CircleGeometry(0.045, 12),
    rect: new THREE.PlaneGeometry(1, 1),
    seg: new THREE.BoxGeometry(1, 1, 1),
  };
  return G;
}
const ALL_VL = new Set();                      // every VehicleLights
const BATCH = new WeakMap();                   // scene -> its batch
let DOT = null;                                // the glows' soft dot (every vehicle passes the same particles texture)
const GLOW_VS = `
attribute vec4 aPos;
attribute vec4 aCol;
varying vec2 vUv;
varying vec4 vCol;
#include <fog_pars_vertex>
void main() {
	vUv = uv;
	vCol = aCol;
	vec4 mvPosition = viewMatrix * vec4( aPos.xyz, 1.0 );
	mvPosition.xy += position.xy * aPos.w;
	gl_Position = projectionMatrix * mvPosition;
	#include <fog_vertex>
}
`;
const GLOW_FS = `
uniform sampler2D map;
varying vec2 vUv;
varying vec4 vCol;
#include <fog_pars_fragment>
void main() {
	vec4 t = texture2D( map, vUv );
	gl_FragColor = vec4( vCol.rgb * t.rgb, vCol.a * t.a );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
}
`;
const noRay = () => {};
function lensMesh(geo, cap) {
  const m = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ color: 0xffffff }), cap);
  m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
  m.instanceColor.setUsage(THREE.DynamicDrawUsage);
  m.frustumCulled = false; m.raycast = noRay; m.count = 0; m.visible = false;
  m.name = 'lampLenses'; m.userData.lamps = true;
  return m;
}
function glowGeo(cap) {
  const g = new THREE.InstancedBufferGeometry(), q = geos().rect;
  g.index = q.index;
  g.setAttribute('position', q.attributes.position);
  g.setAttribute('uv', q.attributes.uv);
  g.setAttribute('aPos', new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('aCol', new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage));
  g.instanceCount = 0;
  return g;
}
function makeBatch(scene) {
  const S = geos();
  const glow = new THREE.Mesh(glowGeo(32), new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { map: { value: null } }]),
    vertexShader: GLOW_VS, fragmentShader: GLOW_FS,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: true,
  }));
  glow.frustumCulled = false; glow.raycast = noRay; glow.renderOrder = 4; glow.visible = false;
  glow.name = 'lampGlows'; glow.userData.lamps = true;
  return { scene, round: lensMesh(S.head, 32), flat: lensMesh(S.rect, 32), glow, cap: 32 };
}
// grow an instanced mesh to hold n (a new buffer; the old one is let go)
function growLens(m, n) {
  let cap = m.instanceMatrix.count;
  if (n <= cap) return m;
  while (cap < n) cap *= 2;
  const g = lensMesh(m.geometry, cap), p = m.parent;
  g.instanceMatrix.array.set(m.instanceMatrix.array); g.instanceColor.array.set(m.instanceColor.array);
  if (p) { p.remove(m); p.add(g); }
  m.material.dispose(); m.dispose();
  return g;
}
const _m = new THREE.Matrix4();
// is o drawn (it and every parent visible) in this scene; each answer is kept for the frame on the object itself
// (_lampF, _lampV), so the lamps of one machine walk up their shared parents once
let STAMP = 0;
function shown(o, scene) {
  if (o._lampF === STAMP) return o._lampV;
  const v = o === scene ? true : !o.visible || !o.parent ? false : shown(o.parent, scene);
  o._lampF = STAMP; o._lampV = v;
  return v;
}
function putLens(mesh, i, e, L) {
  const a = mesh.instanceMatrix.array, c = mesh.instanceColor.array, o = i * 16, sx = L.flip ? -L.sx : L.sx, sz = L.flip ? -L.sz : L.sz;
  a[o] = e[0] * sx; a[o + 1] = e[1] * sx; a[o + 2] = e[2] * sx; a[o + 3] = 0;
  a[o + 4] = e[4] * L.sy; a[o + 5] = e[5] * L.sy; a[o + 6] = e[6] * L.sy; a[o + 7] = 0;
  a[o + 8] = e[8] * sz; a[o + 9] = e[9] * sz; a[o + 10] = e[10] * sz; a[o + 11] = 0;
  a[o + 12] = e[12]; a[o + 13] = e[13]; a[o + 14] = e[14]; a[o + 15] = 1;
  const k = i * 3, col = L.col;
  c[k] = col.r; c[k + 1] = col.g; c[k + 2] = col.b;
}
function drawLamps(scene) {
  let B = BATCH.get(scene);
  if (!B) BATCH.set(scene, (B = makeBatch(scene)));
  for (const m of [B.round, B.flat, B.glow]) if (m.parent !== scene) scene.add(m);
  let nr = 0, nf = 0, ng = 0;
  STAMP++;
  for (const V of ALL_VL) {
    if (!shown(V.host.root, scene)) {
      let top = V.host.root; while (top.parent) top = top.parent;
      if (top.isScene && top !== scene) ALL_VL.delete(V);   // a scene that is gone (a test's)
      continue;
    }
    for (const L of V.lamps) {
      if (!shown(L.m, scene)) continue;
      const e = L.m.matrixWorld.elements;
      if (L.lens === false) { /* a glow alone (the light bar's sections) */ } else if (L.round) { if (nr >= B.round.instanceMatrix.count) B.round = growLens(B.round, nr + 1); putLens(B.round, nr++, e, L); }
      else { if (nf >= B.flat.instanceMatrix.count) B.flat = growLens(B.flat, nf + 1); putLens(B.flat, nf++, e, L); }
      if (L.op <= 0.01) continue;
      if (ng >= B.cap) {
        let cap = B.cap; while (cap <= ng) cap *= 2;
        const g = glowGeo(cap), old = B.glow.geometry;
        g.attributes.aPos.array.set(old.attributes.aPos.array); g.attributes.aCol.array.set(old.attributes.aCol.array);
        B.glow.geometry = g; old.dispose(); B.cap = cap;
      }
      const P = B.glow.geometry.attributes.aPos.array, Cc = B.glow.geometry.attributes.aCol.array, o = ng * 4, x = L.ox, y = L.oy, z = L.oz;
      P[o] = e[0] * x + e[4] * y + e[8] * z + e[12]; P[o + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]; P[o + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
      P[o + 3] = L.size * Math.sqrt(e[0] * e[0] + e[1] * e[1] + e[2] * e[2]);
      Cc[o] = L.gcol.r; Cc[o + 1] = L.gcol.g; Cc[o + 2] = L.gcol.b; Cc[o + 3] = L.op;
      ng++;
    }
  }
  for (const [m, n] of [[B.round, nr], [B.flat, nf]]) {
    m.count = n; m.visible = n > 0;
    if (n) {
      m.instanceMatrix.clearUpdateRanges(); m.instanceMatrix.addUpdateRange(0, n * 16); m.instanceMatrix.needsUpdate = true;
      m.instanceColor.clearUpdateRanges(); m.instanceColor.addUpdateRange(0, n * 3); m.instanceColor.needsUpdate = true;
    }
  }
  const gg = B.glow.geometry;
  gg.instanceCount = ng; B.glow.visible = ng > 0;
  B.glow.material.uniforms.map.value = DOT;
  if (ng) for (const k of ['aPos', 'aCol']) { const at = gg.attributes[k]; at.clearUpdateRanges(); at.addUpdateRange(0, ng * 4); at.needsUpdate = true; }
}
const setGlows = (list, op) => { for (const L of list) L.op = op; };

// ---------------------------------------------------------------- one vehicle's lights
const HEAD_ON = [1.0, 0.96, 0.76], HEAD_OFF = [0.42, 0.41, 0.36];
export class VehicleLights {
  constructor(host, { model, mount = null, dotTexture = null, beaconScale = 1, occ = null } = {}) {
    this.host = host;
    this.on = 0; this.brake = 0; this.rev = 0; this.spd = 0; this.hold = 0; this.px = null; this.pz = 0; this.hooked = false;
    // headlights: a round lens and a soft glow at each marker; one light between them. Brake and reverse lights: a
    // flat lens over the housing at each marker, and a glow. Each is a record the shared batch draws (drawLamps).
    if (dotTexture) DOT = dotTexture;
    this.lamps = [];
    this.headCol = new THREE.Color(...HEAD_OFF);
    this.brakeCol = new THREE.Color(0x5a1610);
    this.revCol = new THREE.Color(0x8c8b86);
    const lamp = (m, round, col, glowHex, size, off) => {
      const dir = m.userData.dir || (round ? 1 : -1), s = m.userData.s || 1;
      const L = {
        m, round, flip: dir < 0, col, gcol: new THREE.Color(glowHex), op: 0, ox: 0, oy: 0, oz: off * dir,
        sx: round ? s : m.userData.w || 0.1, sy: round ? s : m.userData.h || 0.07, sz: round ? s : 1, size: round ? size * s : size,
      };
      this.lamps.push(L);
      return L;
    };
    const heads = markers(model, 'lamp'), brakes = markers(model, 'brake'), revs = markers(model, 'rev');
    this.headGlow = heads.map((m) => lamp(m, true, this.headCol, 0xfff2c0, 0.5, 0.04));
    this.brakeGlow = brakes.map((m) => lamp(m, false, this.brakeCol, 0xff3a24, 0.34, 0.03));
    this.revGlow = revs.map((m) => lamp(m, false, this.revCol, 0xfff6e6, 0.34, 0.03));
    ALL_VL.add(this);
    // the light they cast: one for the headlights, one for the tail (brake red and reverse white mixed)
    const mid = (list) => { const v = new THREE.Vector3(); for (const m of list) v.add(m.position); return v.divideScalar(list.length); };
    if (heads.length) {
      const dir = heads[0].userData.dir || 1, p = mid(heads.filter((m) => m.parent === heads[0].parent));
      this.headL = addLamp({ obj: heads[0].parent, at: [p.x, p.y, p.z], dir: [0, -0.16, dir], color: 0xfff0d2, power: 1.1, kind: 'head', reach: 7.5, cone: [34, 12], spill: 0.03 });
    }
    const tails = brakes.length ? brakes : revs;
    if (tails.length) {
      const p = mid(tails.filter((m) => m.parent === tails[0].parent));
      this.tailL = addLamp({ obj: tails[0].parent, at: [p.x, p.y, p.z], dir: [0, -0.4, tails[0].userData.dir || -1], power: 1, kind: 'tail', reach: 4, cone: [60, 24], spill: 0.12 });
    }
    // the top light: the site pickup's light bar, or the rotating beacon
    const bar = model.getObjectByName('lightBar'), bm = model.getObjectByName('beaconAt');
    const type = host.recipe?.roof || roofFor(host.kind);
    if (type === 'bar' && !bar && bm) {
      bm.position.x = 0;
      bm.position.y += 0.025;
    }
    if (model.getObjectByName('corner0')) {
      this.corners = Array.from({length:4}, (_,i) => {
        const socket=model.getObjectByName('corner'+i);
        const lamp=new Beacon({dotTexture,scale:.96,drop:socket.position.y,occ});
        lamp.angle=(i===0 || i===3)?0:Math.PI;
        socket.add(lamp.group);
        return lamp;
      });
      this.top=this.corners[0];
    } else if (bar || (type === 'bar' && bm)) {
      const socket = bar || bm;
      this.top = new LightBar({ dotTexture, width: socket.userData.w || 1.42, n: socket.userData.n || 6, occ });
      socket.add(this.top.group);
      for (const L of this.top.glows) this.lamps.push(L);   // (its section glows, drawn in the shared batch)
    } else {
      this.top = new Beacon({ dotTexture, led: type === 'led', scale: beaconScale, drop: bm ? bm.position.y : 2, occ });
      (bm || mount || model).add(this.top.group);
    }
  }

  // forward speed from the machine's own movement; brake when it slows hard or has just stopped; reverse when backing
  motion(dt, on) {
    const h = this.host, p = h.root.position, hd = h.heading || 0;
    if (this.px === null || dt <= 0) { this.px = p.x; this.pz = p.z; return; }
    const fwd = ((p.x - this.px) * Math.sin(hd) + (p.z - this.pz) * Math.cos(hd)) / dt;
    this.px = p.x; this.pz = p.z;
    const was = Math.abs(this.spd);
    this.spd += (clamp(fwd, -8, 8) - this.spd) * Math.min(1, dt * 10);
    const sp = Math.abs(this.spd), slowing = (was - sp) / dt;
    if (sp > 0.2) this.hold = 1.4; else this.hold = Math.max(0, this.hold - dt);
    // once on, the brake light stays on at least half a second (no flicker while it eases round a bend)
    if (on > 0 && ((slowing > 0.45 && sp > 0.03) || (sp < 0.12 && this.hold > 0))) this.brakeT = 0.6;
    else this.brakeT = Math.max(0, (this.brakeT || 0) - dt);
    const brake = on > 0 && this.brakeT > 0;
    const rev = on > 0 && (this.spd < -0.06 || (!!h.reversing && sp > 0.02 && this.spd < 0.02));
    this.brake += ((brake ? 1 : 0) - this.brake) * Math.min(1, dt * (brake ? 12 : 4));
    this.rev += ((rev ? 1 : 0) - this.rev) * Math.min(1, dt * (rev ? 10 : 4));
    if (this.brake < 0.004 && !brake) this.brake = 0;
    if (this.rev < 0.004 && !rev) this.rev = 0;
  }

  update(dt, time, on = 0) {
    if (!this.hooked) this.hooked = watchScene(this.host.root);
    on = clamp(on, 0, 1);
    this.on = on;
    this.motion(dt, on);
    const dark = LAMPS.dark;
    this.headCol.setRGB(HEAD_OFF[0] + (HEAD_ON[0] - HEAD_OFF[0]) * on, HEAD_OFF[1] + (HEAD_ON[1] - HEAD_OFF[1]) * on, HEAD_OFF[2] + (HEAD_ON[2] - HEAD_OFF[2]) * on);
    setGlows(this.headGlow, 0.45 * on * (1 + 0.5 * dark));
    // the tail lamps glow a little whenever it runs, bright red when braking
    const br = this.brake, rv = this.rev, tail = on * (0.25 + 0.2 * dark);
    const red = Math.max(tail, br);
    this.brakeCol.setRGB(0.35 + 0.65 * red, 0.09 + 0.13 * red, 0.06 + 0.08 * red);
    this.revCol.setRGB(0.55 + 0.45 * rv, 0.54 + 0.46 * rv, 0.52 + 0.45 * rv);
    setGlows(this.brakeGlow, 0.62 * br + 0.22 * tail * dark);
    setGlows(this.revGlow, 0.6 * rv);
    if (this.headL) this.headL.i = on;
    if (this.tailL) {
      const t = br + rv, w = t > 0 ? rv / t : 0;
      this.tailL.color.setRGB(1, 0.16 + 0.8 * w, 0.1 + 0.8 * w);
      this.tailL.reach = 3 + 2.5 * w;
      this.tailL.i = Math.min(1, t) * (0.75 + 0.25 * w);
    }
    let topBusy = this.top.update(dt, time, on);
    if(this.corners)for(let i=1;i<4;i++)topBusy=this.corners[i].update(dt,time,on)||topBusy;
    return topBusy || on > 0 || br > 0 || rv > 0;
  }
}
