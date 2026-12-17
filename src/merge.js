// Rigid merging: a whole machine (or any group of rigid moving parts) drawn in a handful of draw calls.
//
// Every machine is built from many small rigid parts (chassis, cab, boom, each wheel, rams, the beacon, ...), each one
// a few meshes (body, outline, fine detail, glass). mergeRig(root) gathers the meshes under root that share a look into
// one mesh per look, and lets every part keep moving on its own: the merged mesh is a SkinnedMesh whose "bones" are the
// original meshes themselves, each vertex tied to exactly one of them. The originals stay in the scene graph just as
// they were (names, pivots, references, .visible, raycasting all keep working; animation code is untouched), they are
// only no longer drawn: each now fails every frustum test. Each frame the merged mesh reads every
// part's world matrix; a part that is hidden (itself or a parent .visible = false) is folded to a point, so it
// disappears from the merged mesh too. A part whose material, geometry, shadow flags or draw order is changed later by
// other code (loads that change colour, say) drops out of the merged mesh for good and draws itself again as before.
//
//   mergeRig(root, { exclude(mesh) -> true to leave a mesh alone }) -> the rig (or null when there was nothing to merge)
//
// What becomes one mesh: every piece on the shared machine paint (detail.js partMaterial, and plain white
// vertex-coloured toon pieces, folded onto the atlas's white corner), fine detail included (its parts fold away when
// the camera is far out, as before) and pieces that take no shadow marked per vertex (aNoShadow); all outlines (their
// thickness baked into the outline normals, so different weights share one draw); and one mesh per other material
// (glass, lamp lenses, the beacon's dome and rotor).
// Shadows: everything that casts a shadow goes into one more mesh that only the shadow pass draws, so a machine costs
// one shadow draw whatever its materials.
import * as THREE from 'three';
import { PartMesh, FineMesh, tileRect, partMaterial } from './detail.js';
import { outlineMaterial } from './toon.js';

// a vertex tied to one bone skips the other three bone look-ups (every vertex here is; real skinned models still work)
(function fastRigidSkinning() {
  const C = THREE.ShaderChunk;
  if (!C || /RIGID_FAST/.test(C.skinbase_vertex)) return;
  C.skinbase_vertex = [
    '#ifdef USE_SKINNING',
    '\tmat4 boneMatX = getBoneMatrix( skinIndex.x ); // RIGID_FAST',
    '\tmat4 boneMatY = boneMatX;',
    '\tmat4 boneMatZ = boneMatX;',
    '\tmat4 boneMatW = boneMatX;',
    '\tif ( skinWeight.x < 0.999 ) {',
    '\t\tboneMatY = getBoneMatrix( skinIndex.y );',
    '\t\tboneMatZ = getBoneMatrix( skinIndex.z );',
    '\t\tboneMatW = getBoneMatrix( skinIndex.w );',
    '\t}',
    '#endif',
  ].join('\n');
})();

// ------------------------------------------------------------------ the renderer hooks
// The merged meshes learn the renderer the first time one is drawn (for the frame count). The camera's frustum is
// told apart from the shadow camera's by who asks: a mesh that casts no shadow is only ever tested against the
// camera's, and the shadow-only mesh (tested after them, it is added last) says no to that one.
let RENDERER = null;
const MAIN_FRUSTA = new WeakSet();
function hooks(renderer) { RENDERER = renderer; }
const frameNow = () => (RENDERER ? RENDERER.info.render.frame : -1);

// a part that is no longer drawn by itself never passes a frustum test (the camera's or the shadow camera's);
// raycasts do not ask, so they are unaffected
const NEVER = () => false;
const NOWHERE = new THREE.Sphere(new THREE.Vector3(1e9, 1e9, 1e9), -1e9);
const _fs = new THREE.Sphere();

class MergedMesh extends THREE.SkinnedMesh {
  get boundingSphere() { return this.rig ? this.rig.sphere() : null; }
  set boundingSphere(v) { /* the rig keeps it */ }
  raycast() { /* the parts themselves answer raycasts */ }
  intersectsFrustum(f) {
    if (this.shadowOnly) { if (MAIN_FRUSTA.has(f)) return false; } else MAIN_FRUSTA.add(f);
    return f.intersectsSphere(_fs.copy(this.rig.sphere()).applyMatrix4(this.matrixWorld));
  }
  onBeforeRender(renderer) { hooks(renderer); }
}
class PartMerged extends MergedMesh {
  onBeforeRender(renderer, scene, camera) { hooks(renderer); PartMesh.prototype.onBeforeRender.call(this, renderer, scene, camera); }
}

// ------------------------------------------------------------------ what may be merged
const OUTLINE_KEY = /^outline([-+\d.e]+):(\d+)$/;
function outlineInfo(m) {
  if (!m.isMeshBasicMaterial || m.side !== THREE.BackSide || !Object.prototype.hasOwnProperty.call(m, 'customProgramCacheKey')) return null;
  const r = OUTLINE_KEY.exec(m.customProgramCacheKey());
  return r ? { t: +r[1], color: +r[2] } : null;
}
const PLAIN = ['isMeshToonMaterial', 'isMeshBasicMaterial', 'isMeshLambertMaterial', 'isMeshPhongMaterial', 'isMeshStandardMaterial'];
const plainMaterial = (m) => m && !Array.isArray(m) && !m.isShaderMaterial && PLAIN.some((k) => m[k]) && !(m.alphaTest > 0) && !m.alphaMap && !m.displacementMap;
// a plain white vertex-coloured toon paint draws exactly like the shared atlas paint sampling its white corner
function foldsIntoPart(m, geo) {
  const P = partMaterial();
  if (m === P) return true;
  return m.isMeshToonMaterial && m.vertexColors && !m.map && !m.transparent && m.opacity === 1 && m.side === THREE.FrontSide &&
    m.color.r === 1 && m.color.g === 1 && m.color.b === 1 && m.gradientMap === P.gradientMap && !m.emissiveMap &&
    m.emissive.r === 0 && m.emissive.g === 0 && m.emissive.b === 0 && !m.normalMap && !m.bumpMap && !m.lightMap && !m.aoMap &&
    m.fog === P.fog && m.flatShading === P.flatShading && m.onBeforeCompile === P.onBeforeCompile &&
    !!geo.attributes.color;
}
const BASE_OBR = THREE.Object3D.prototype.onBeforeRender;
function mergeable(o) {
  if (!o.isMesh || o.isSkinnedMesh || o.isInstancedMesh || o.isMergedPart) return false;
  if (o.frustumCulled === false || o.boundingSphere !== undefined || Object.prototype.hasOwnProperty.call(o, 'intersectsFrustum')) return false;
  if (o.onBeforeRender !== BASE_OBR && !(o instanceof PartMesh)) return false;
  const g = o.geometry, m = o.material;
  if (!g || !g.isBufferGeometry || !g.attributes.position || !plainMaterial(m)) return false;
  if (Object.keys(g.morphAttributes).length) return false;
  // (geometry groups only matter with a material array, which is left alone above)
  if (g.drawRange.start !== 0 || g.drawRange.count < (g.index ? g.index.count : g.attributes.position.count)) return false;
  for (const a of Object.values(g.attributes)) if (a.usage !== THREE.StaticDrawUsage) return false;
  return true;
}

// Plain unlit paints (lamp lenses, the beacon's rotor): several of them, each keeping its own live colour, drawn as
// one mesh. Each vertex knows its paint (aSlot) and takes that material's colour (read live every draw, so lights that
// brighten still do); a one-sided piece in a mesh drawn from both sides hides its back faces as before.
const UNLIT_SLOTS = 8;
function unlitTinted(m) {
  return m.isMeshBasicMaterial && !m.transparent && m.opacity === 1 && m.blending === THREE.NormalBlending && m.side !== THREE.BackSide &&
    !m.map && !m.alphaMap && !m.envMap && !m.lightMap && !m.aoMap && !m.specularMap && !m.polygonOffset && m.depthTest && m.depthWrite &&
    m.colorWrite && !m.wireframe && m.onBeforeCompile === THREE.Material.prototype.onBeforeCompile && !Object.prototype.hasOwnProperty.call(m, 'customProgramCacheKey');
}
function unlitMaterial(slots, fog, double) {
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, fog, side: double ? THREE.DoubleSide : THREE.FrontSide });
  const tints = slots.map((m) => m.color);
  while (tints.length < UNLIT_SLOTS) tints.push(new THREE.Color(1, 1, 1));
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTint = { value: tints };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aSlot;\nuniform vec3 uTint[ ' + UNLIT_SLOTS + ' ];\nvarying vec3 vTint;\nvarying float vSingle;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSingle = aSlot > 15.5 ? 1.0 : 0.0;\nvTint = uTint[ int( mod( aSlot, 16.0 ) + 0.5 ) ];');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTint;\nvarying float vSingle;')
      .replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'if ( vSingle > 0.5 && ! gl_FrontFacing ) discard;\n\tvec4 diffuseColor = vec4( diffuse * vTint, opacity );');
  };
  mat.customProgramCacheKey = () => 'mergedUnlit' + UNLIT_SLOTS;
  return mat;
}

// ------------------------------------------------------------------ building one merged geometry
const _n3 = new THREE.Matrix3();
const ATTRS = { position: 3, normal: 3, uv: 2, color: 3, oNormal: 3, aNoShadow: 1, aSlot: 1 };
// list: [{ src (mesh), bone, flip, oScale, uvFix, noShadow }]; names: the attributes to write
function build(list, names) {
  let count = 0;
  for (const it of list) { const g = it.src.geometry; count += g.index ? g.index.count : g.attributes.position.count; }
  const out = {};
  for (const n of names) out[n] = new Float32Array(count * ATTRS[n]);
  const si = new Uint16Array(count * 4), sw = new Uint8Array(count * 4);
  let o = 0;
  for (const it of list) {
    const g = it.src.geometry, I = g.index, n = I ? I.count : g.attributes.position.count;
    for (const name of names) {
      const size = ATTRS[name], dst = out[name];
      if (name === 'aNoShadow') { dst.fill(it.noShadow ? 1 : 0, o, o + n); continue; }
      if (name === 'aSlot') { dst.fill(it.slot + (it.single ? 16 : 0), o, o + n); continue; }
      let A = g.attributes[name], scale = 1;
      if (name === 'oNormal') { scale = it.oScale; if (!A) A = g.attributes.normal; }
      const fill = name === 'uv' && it.uvFix ? it.uvFix : name === 'color' ? [1, 1, 1] : name === 'normal' ? [0, 0, 1] : [0, 0, 0];
      const take = A ? Math.min(size, A.itemSize) : 0;
      for (let k = 0; k < n; k++) {
        let kk = k;
        if (it.flip) { const r = k % 3; kk = r === 1 ? k + 1 : r === 2 ? k - 1 : k; }
        const i = I ? I.getX(kk) : kk, d = (o + k) * size;
        if (name === 'uv' && it.uvFix) { dst[d] = fill[0]; dst[d + 1] = fill[1]; continue; }
        for (let c = 0; c < size; c++) dst[d + c] = c < take ? A.getComponent(i, c) * scale : fill[c];
      }
    }
    for (let k = 0; k < n; k++) { si[(o + k) * 4] = it.bone; sw[(o + k) * 4] = 255; }
    o += n;
  }
  const geo = new THREE.BufferGeometry();
  for (const n of names) geo.setAttribute(n, new THREE.BufferAttribute(out[n], ATTRS[n]));
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4, true));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);   // the rig keeps the real one, in the mesh's sphere
  return geo;
}

// ------------------------------------------------------------------ the rig
const _inv = new THREE.Matrix4(), _id = new THREE.Matrix4();
class Rig {
  constructor(root, recs) {
    this.root = root; this.recs = recs; this.stamp = 0; this.sphereFrame = -2; this.updFrame = -9;
    this._sphere = new THREE.Sphere();
    this.skeleton = new THREE.Skeleton(recs.map((r) => r.src), recs.map(() => _id));
    this.skeleton.computeBoneTexture();
    this.skeleton.update = () => this.update();
    this.meshes = [];
  }
  // is this part drawn now (itself and every parent up to the rig's root visible), and is it still as it was merged?
  alive(r) {
    const s = r.src;
    if (r.dead) return false;
    if (s.material !== r.mat || s.geometry !== r.geo || s.castShadow !== r.cast || s.receiveShadow !== r.recv || s.renderOrder !== r.ro ||
        s.frustumCulled === false || s.intersectsFrustum !== NEVER || this.changed(r)) {
      // changed by other code since: it leaves the merged mesh and draws itself again, as before
      r.dead = true;
      if (s.intersectsFrustum === NEVER) delete s.intersectsFrustum;
      return false;
    }
    if (!s.visible) return false;
    const st = this.stamp;
    let n = s.parent;
    const path = this._path || (this._path = []);
    path.length = 0;
    let vis = true;
    while (n && n !== this.root) {
      if (n.__rigStamp === st) { vis = n.__rigVis; break; }
      path.push(n);
      if (!n.visible) { vis = false; break; }
      n = n.parent;
    }
    if (!n) vis = false;   // taken off the machine
    for (const p of path) { p.__rigStamp = st; p.__rigVis = vis; }
    return vis;
  }
  changed(r) {
    const A = r.geo.attributes, v = r.vers;
    for (let k = 0; k < r.names.length; k++) if (A[r.names[k]] && A[r.names[k]].version !== v[k]) return true;
    if (r.geo.index && r.geo.index.version !== r.iver) return true;
    if (r.det !== (detSign(r.src.matrixWorld) * detSign(this.root.matrixWorld))) return true;   // turned inside out
    return r.fold && (r.mat.color.r !== 1 || r.mat.color.g !== 1 || r.mat.color.b !== 1);
  }
  // the bone matrices: each part's world matrix, or nothing at all for a hidden part (uploaded only when they change)
  update() {
    this.stamp++; this.updFrame = frameNow();
    const S = this.skeleton, M = S.boneMatrices, recs = this.recs;
    let diff = false;
    for (let b = 0; b < recs.length; b++) {
      const r = recs[b], o = b * 16;
      if ((r.on = this.alive(r))) {
        const e = r.src.matrixWorld.elements;
        for (let k = 0; k < 16; k++) if (M[o + k] !== e[k]) { M[o + k] = e[k]; diff = true; }
      } else if (M[o + 15] !== 0 || M[o] !== 0 || M[o + 12] !== 0) {
        for (let k = 0; k < 16; k++) M[o + k] = 0;
        diff = true;
      }
    }
    if (diff && S.boneTexture) S.boneTexture.needsUpdate = true;
  }
  // a sphere (in the root's frame) round the parts as they stand now, worked out once a frame, for frustum culling
  sphere() {
    const f = frameNow();
    if (f === this.sphereFrame && f !== -1) return this._sphere;
    this.sphereFrame = f;
    // which parts show: as the last bone update found them, unless that was a while ago (all culled: then look now)
    const fresh = f !== -1 && f - this.updFrame <= 1;
    if (!fresh) this.stamp++;
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (const r of this.recs) {
      if (!(fresh ? r.on : this.alive(r))) continue;
      const e = r.src.matrixWorld.elements, c = r.c;
      const cx = e[0] * c.x + e[4] * c.y + e[8] * c.z + e[12], cy = e[1] * c.x + e[5] * c.y + e[9] * c.z + e[13], cz = e[2] * c.x + e[6] * c.y + e[10] * c.z + e[14];
      const sc = Math.sqrt(Math.max(e[0] * e[0] + e[1] * e[1] + e[2] * e[2], e[4] * e[4] + e[5] * e[5] + e[6] * e[6], e[8] * e[8] + e[9] * e[9] + e[10] * e[10]));
      const rr = r.r * sc;
      if (cx - rr < x0) x0 = cx - rr; if (cx + rr > x1) x1 = cx + rr;
      if (cy - rr < y0) y0 = cy - rr; if (cy + rr > y1) y1 = cy + rr;
      if (cz - rr < z0) z0 = cz - rr; if (cz + rr > z1) z1 = cz + rr;
    }
    const s = this._sphere;
    if (x0 > x1) { s.center.copy(NOWHERE.center); s.radius = NOWHERE.radius; return s; }
    _inv.copy(this.root.matrixWorld).invert();
    s.center.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2).applyMatrix4(_inv);
    s.radius = Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 / Math.max(1e-6, this.root.matrixWorld.getMaxScaleOnAxis()) + 0.3;   // a little spare: culling may read last frame's pose
    return s;
  }
}
const detSign = (m) => (m.determinant() < 0 ? -1 : 1);

// ------------------------------------------------------------------ mergeRig
export function mergeRig(root, { exclude = null } = {}) {
  root.updateMatrixWorld(true);
  const P = partMaterial();
  const white = tileRect('white'), whiteUV = [white[0] + white[2] * 0.5, white[1] + white[3] * 0.5];
  const buckets = new Map(), shadows = new Map(), recs = [];
  const skip = (o) => { for (let n = o; n && n !== root; n = n.parent) if (n.userData && n.userData.noMerge) return true; return false; };
  const found = [];
  root.traverse((o) => { if (mergeable(o) && !skip(o) && !(exclude && exclude(o))) found.push(o); });
  const rootDet = detSign(root.matrixWorld);
  for (const o of found) {
    const m = o.material, g = o.geometry, ro = o.renderOrder, recv = o.receiveShadow ? 1 : 0;
    const ol = outlineInfo(m);
    let key, kind, uvFix = null, fold = false;
    if (ol) { key = 'O' + ol.color + '|' + ro; kind = 'O'; if (!g.attributes.oNormal) continue; }
    else if (foldsIntoPart(m, g) && (m === P ? !!g.attributes.uv && !!g.attributes.color : true)) {
      // the shared paint, fine detail included (a fine part's `visible` folds it away when the camera is far out),
      // pieces that take no shadow marked per vertex (detail.js partMaterial reads aNoShadow)
      fold = m !== P;
      if (fold) uvFix = whiteUV;
      kind = 'P';
      key = 'P|' + ro;
    } else if (o instanceof FineMesh) continue;   // fine detail on some other paint: leave it be
    else if (unlitTinted(m)) { kind = 'U'; key = 'U' + (m.fog ? 1 : 0) + '|' + ro; }
    else { kind = 'M'; key = 'M' + m.id + '|' + recv + '|' + ro; }
    if (!g.boundingSphere) g.computeBoundingSphere();
    const names = Object.keys(ATTRS).filter((n) => g.attributes[n]);
    const det = detSign(o.matrixWorld) * rootDet;
    const rec = { src: o, mat: m, geo: g, cast: o.castShadow, recv: o.receiveShadow, ro, fold, det, names, vers: names.map((n) => g.attributes[n].version), iver: g.index ? g.index.version : 0, c: g.boundingSphere.center.clone(), r: Math.max(0, g.boundingSphere.radius), dead: false };
    const bone = recs.length;
    recs.push(rec);
    let B = buckets.get(key);
    if (B && kind === 'U' && !B.slots.includes(m) && B.slots.length >= UNLIT_SLOTS) { key += '|' + recs.length; B = null; }
    if (!B) buckets.set(key, (B = { kind, mat: m, recv, ro, list: [], ol, slots: [] }));
    let slot = 0;
    if (kind === 'U') { slot = B.slots.indexOf(m); if (slot < 0) { slot = B.slots.length; B.slots.push(m); } }
    const flip = det < 0;
    B.list.push({ src: o, bone, flip, uvFix, noShadow: !o.receiveShadow, slot, single: m.side !== THREE.DoubleSide, oScale: ol ? ol.t / (B.ol ? B.ol.t : ol.t) : 1 });
    if (o.castShadow && !ol) {
      const side = m.shadowSide != null ? 'S' + m.shadowSide : 's' + m.side;
      let S = shadows.get(side);
      if (!S) shadows.set(side, (S = { side: m.side, shadowSide: m.shadowSide, list: [] }));
      S.list.push({ src: o, bone, flip });
    }
  }
  if (!recs.length) return null;
  const rig = new Rig(root, recs);
  const add = (mesh, recv, ro) => {
    mesh.rig = rig; mesh.name = 'merged';
    mesh.receiveShadow = !!recv; mesh.castShadow = false; mesh.renderOrder = ro;
    mesh.bindMode = THREE.AttachedBindMode;
    mesh.bind(rig.skeleton, _id);
    root.add(mesh);
    rig.meshes.push(mesh);
  };
  for (const B of buckets.values()) {
    let mesh;
    if (B.kind === 'O') {
      mesh = new MergedMesh(build(B.list, ['position', 'normal', 'oNormal']), outlineMaterial(B.ol.t, B.ol.color));
    } else if (B.kind === 'P') {
      const names = ['position', 'normal', 'uv', 'color'];
      if (B.list.some((it) => it.noShadow)) names.push('aNoShadow');
      mesh = new PartMerged(build(B.list, names), P);
      B.recv = 1;
    } else if (B.kind === 'U') {
      mesh = new MergedMesh(build(B.list, ['position', 'normal', 'color', 'aSlot']), unlitMaterial(B.slots, B.mat.fog, B.list.some((it) => !it.single)));
    } else {
      const m = B.mat, names = ['position', 'normal'];
      if (m.map || m.alphaMap || m.lightMap || m.aoMap || m.normalMap || m.bumpMap || m.emissiveMap || m.specularMap || m.matcap) names.push('uv');
      if (m.vertexColors) names.push('color');
      mesh = new MergedMesh(build(B.list, names), m);
    }
    add(mesh, B.recv, B.ro);
  }
  // the shadow casters: one mesh only the shadow pass draws
  for (const S of shadows.values()) {
    const mat = new THREE.MeshBasicMaterial({ side: S.side, colorWrite: false, depthWrite: false });
    if (S.shadowSide != null) mat.shadowSide = S.shadowSide;
    const mesh = new MergedMesh(build(S.list, ['position']), mat);
    add(mesh, 0, 0);
    mesh.castShadow = true; mesh.shadowOnly = true; mesh.name = 'merged-shadow';
  }
  // the originals are no longer drawn themselves
  for (const r of recs) r.src.intersectsFrustum = NEVER;
  rig.update();
  return rig;
}
