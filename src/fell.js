import {supportLog,logResistance} from './subsoil.js';
// The Nature Preserve, stage 3: everything gives way, gently. No fire, no explosions: soft falls and a puff of dust.
//
//  trees     a machine that pushes into a standing tree (its body, or a loader's, skid steer's or excavator's bucket
//            hanging low) tips it over: a slow, soft fall from its stump, a whump and a puff of dust and leaves, and it
//            lies as a log. The stump stays; dig the ground out from under it and it pops out as a short log of its own.
//            A tree whose ground is dug away from under it tips over by itself. A cactus tips and is gone. Bushes,
//            reeds and flowers are simply flattened where a machine drives.
//  logs      lie on the ground as props: machines push them along, they float on water, the tower crane hooks them and
//            the log truck's grapple loads them onto its bunk (both find them through the props, see below).
//  rocks     machines bump into boulders instead of driving through. The rock breaker cracks them (it finds them as
//            props), and so does any digger hitting one a few times: a boulder cracks into a few smaller rocks, small
//            rocks into pebbles, and a pebble into a patch of gravel ground. Machines driving over a pebble crush it.
//
// Cheap, for a 2019 iPad: standing trees and boulders stay in flora.js's instanced meshes until something touches
// them. Only those near a machine are handed to contact.js as obstacles (each machine keeps a short list of what is
// round it, refreshed when it has driven a little way). Logs, stumps and rocks are drawn as one instanced mesh per
// model; a falling tree is a one-instance mesh with its kind's own geometry and material (the same shader program).
// Nothing is allocated per frame, and when nothing moves update() reports idle.
//
// Props: the machines and the crane find things to lift or break through one props object (fleet.props, the crane's
// props and contact.js's fleet._props): this file's Props joins the sandbox extras' toys (the rocks and sticks lying
// in the yard) and the preserve's own (logs and rocks) in one list, and hands hold, release and crack to whichever
// owns the toy. Toys here keep the extras' shape (k, spec {h, r, heavy, prop, floats}, obj, x, y, z, yaw, st, vy).
//
// API: new Destruction({ sand, store, flora, fleet, extras, particles, audio, scene })
//      update() -> busy (once a frame, from preserve.js)   reset()   props   toys   stats()
//      fellTree(kind, i, dx, dz)   promote(i) (a standing boulder becomes a prop)   crack(t, kinds)
//      liftTree(x, z, r) -> a standing tree picked up whole (row 58: the hand), release(t, how) sets it down: planted
//      upright ('plant', or nothing) or tipped over where it stands ('fall', or { dx, dz }: the way it goes over)
import * as THREE from 'three';
import { Kit, material } from './flora.js';
import { feet, frameNo } from './contact.js';
import { CHUNK, NCX, NCZ, MAP_X0, MAP_Z0, MAP_X1, MAP_Z1 } from './chunks.js';

const TAU = Math.PI * 2;
const SINK = 0.08;                 // flora.js: how far a plant sits into the ground
const GRAIN = 1;                   // particles.js: a flung bit that falls and lands
const NEAR = 7;                    // standing trees and boulders this near a machine are obstacles
const CAND = NEAR + 2;             // each machine's list of what is round it reaches this far
const REFRESH = 1.6;               // and is made again when the machine has gone this far
const GRAVEL = 2;                  // sim.js ground kind
const ROCK = 6;                    // (rock: its chips and grey dust when a boulder is knocked, row 69)
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const ease = (t) => t * t * (3 - 2 * t);

// trees that tip: trunk radius (for bumping), length of the log they leave, height of the top, the log's model,
// the colour of their leaves (the puff when they land)
const TREES = {
  pine: { trunk: 0.17, len: 1.7, top: 3.1, log: 'logPine', leaf: [0.24, 0.52, 0.3] },
  snowpine: { trunk: 0.17, len: 1.65, top: 3.0, log: 'logPine', leaf: [0.93, 0.96, 0.98] },
  leafy: { trunk: 0.19, len: 1.5, top: 2.6, log: 'logPine', leaf: [0.38, 0.68, 0.3] },
  bigtree: { trunk: 0.36, len: 2.1, top: 3.8, log: 'logBig', leaf: [0.22, 0.56, 0.26] },
  palm: { trunk: 0.14, len: 2.2, top: 2.9, log: 'logPalm', leaf: [0.3, 0.64, 0.26] },
  cactus: { trunk: 0.25, len: 0, top: 1.7, log: null, leaf: [0.27, 0.62, 0.32] },
};
const SMALL = ['bush', 'reeds', 'flowers'];
const SMALL_LEAF = { bush: [0.33, 0.62, 0.27], reeds: [0.47, 0.63, 0.28], flowers: [0.95, 0.75, 0.3] };
const BIG = [...Object.keys(TREES), 'boulder'];
// what a rock breaks into here (a pebble: gravel ground). Same names as the rock breaker's, so it can work on them
const BREAKS = { boulder: ['rock', 'rock2', 'pebble'], rock2: ['rock', 'pebble'], rock: ['pebble', 'pebble'], pebble: [] };
const ROCKS = new Set(Object.keys(BREAKS));
// A buried stone stays at its seat until excavated. Disable pickup,
// wheel contact and breaking while hidden. Never use the prize pop-up.
export function stoneCovered(t,surface){
  const cover=surface-(t.y+(t.sink||0));
  if(cover>t.spec.h+.025){
    t.st='buried';t.vy=0;t.float=false;return true;
  }
  if(t.st==='buried'){t.st='out';t.vy=0;}
  return false;
}
const DIGGERS = new Set(['bulldozer', 'loader', 'skidsteer', 'excavator', 'backhoe', 'snowplow']);   // (the rock breaker has its hammer)
const TOOLS = new Set(['loader', 'skidsteer', 'excavator']);

// ------------------------------------------------------------------ models (toy style, as flora.js)
const BARK = 0x7a4e2c, BARK2 = 0x6b4a2e, WOOD = 0xe6c690, RING = 0xc89f64;
const cyl = (r0, r1, h, n = 8) => new THREE.CylinderGeometry(r0, r1, h, n);
const rock = (r) => new THREE.DodecahedronGeometry(r, 0);
const cone = (r, h, n = 5) => new THREE.ConeGeometry(r, h, n);
const X = Math.PI / 2;
function logModel(k, r, len, bark, ringed) {
  if (ringed) {
    const n = 4, l = len / n;
    for (let i = 0; i < n; i++) k.add(cyl(r * 0.95, r, l + 0.01, 8), i % 2 ? 0xa8814f : 0x96703f, -len / 2 + l * (i + 0.5), r, 0, { rz: X });
  } else k.add(cyl(r * 0.9, r, len, 9), bark, 0, r, 0, { rz: X });
  for (const s of [-1, 1]) {
    k.add(cyl(r * 0.84, r * 0.84, 0.02, 9), WOOD, s * (len / 2 + 0.006), r, 0, { rz: X, ol: false });
    k.add(cyl(r * 0.4, r * 0.4, 0.022, 7), RING, s * (len / 2 + 0.008), r, 0, { rz: X, ol: false });
  }
}
// h: height, r: reach from the middle, sink: how far it settles into the ground (all at scale 1), thick: outline
const MODELS = {
  logPine: { h: 0.36, r: 0.78, sink: 0.03, thick: 0.03, make(k) {
    logModel(k, 0.18, 1.5, BARK, false);
    k.add(cyl(0.03, 0.045, 0.28, 5), BARK, 0.3, 0.38, 0.06, { rz: -0.55 });
    k.add(cone(0.07, 0.16, 4), 0x4f9a3e, 0.4, 0.52, 0.08, { rz: -0.5, ol: false });
  } },
  logBig: { h: 0.64, r: 0.95, sink: 0.05, thick: 0.04, make(k) {
    logModel(k, 0.32, 1.8, BARK2, false);
    k.add(cyl(0.05, 0.08, 0.4, 5), BARK2, -0.35, 0.66, -0.08, { rz: 0.5, rx: 0.3 });
  } },
  logPalm: { h: 0.28, r: 1.02, sink: 0.02, thick: 0.025, make(k) { logModel(k, 0.14, 2.0, 0, true); } },
  stump: { h: 0.31, r: 0.3, sink: 0.02, thick: 0.03, make(k) {
    k.add(cyl(0.2, 0.25, 0.3, 9), BARK, 0, 0.15, 0);
    k.add(cyl(0.185, 0.185, 0.02, 9), WOOD, 0, 0.305, 0, { ol: false });
    k.add(cyl(0.08, 0.08, 0.024, 7), RING, 0, 0.308, 0, { ol: false });
    for (let a = 0; a < 3; a++) k.add(cone(0.09, 0.3, 4), BARK, Math.sin(a * 2.1) * 0.22, 0.05, Math.cos(a * 2.1) * 0.22, { rz: Math.sin(a * 2.1) * 1.2, rx: -Math.cos(a * 2.1) * 1.2 });
  } },
  boulder: { h: 0.8, r: 0.9, sink: SINK, thick: 0.045, make(k) {   // the very model of flora.js's boulder
    k.add(rock(0.7), 0xdedad2, 0, 0.32, 0, { s: [1, 0.68, 0.9], ry: 0.3 });
    k.add(rock(0.38), 0xcfcac1, 0.72, 0.15, 0.25, { s: [1, 0.7, 1] });
  } },
  rock2: { h: 0.56, r: 0.62, sink: 0.04, thick: 0.035, make(k) {
    k.add(rock(0.42), 0xdedad2, 0, 0.27, 0, { s: [1, 0.72, 0.88], ry: 0.4 });
    k.add(rock(0.22), 0xcfcac1, 0.44, 0.12, 0.12, { s: [1, 0.75, 1] });
  } },
  rock: { h: 0.46, r: 0.4, sink: 0.03, thick: 0.03, make(k) { k.add(rock(0.36), 0xd8d4cc, 0, 0.23, 0, { s: [1, 0.68, 0.9], ry: 0.7 }); } },
  pebble: { h: 0.24, r: 0.28, sink: 0.02, thick: 0.02, make(k) {
    k.add(rock(0.2), 0xd2cec6, 0, 0.12, 0, { s: [1, 0.62, 1] });
    k.add(rock(0.11), 0xc4bfb6, 0.21, 0.06, 0.08, { s: [1, 0.62, 1] });
  } },
};

// Row 61 (Eddie: "when rock breaker gets to work... it should make gravel, not vanish rocks"). The pieces a rock breaks
// into are much smaller than it was (a boulder's three pieces hold about a fifth of its stone), and a pebble's gravel
// patch was only a thin skin, so most of every rock simply went. Now none of it goes: what the pieces do not hold
// lies round where the rock cracked as a heap of gravel ground, the very same stone (each model's volume below, from
// its shapes: a dodecahedron of radius r holds about 1.01 r cubed).
const DODECA = 1.012;
const ROCK_VOL = {   // world units cubed at scale 1
  boulder: DODECA * (0.7 ** 3 * 0.68 * 0.9 + 0.38 ** 3 * 0.7),
  rock2: DODECA * (0.42 ** 3 * 0.72 * 0.88 + 0.22 ** 3 * 0.75),
  rock: DODECA * 0.36 ** 3 * 0.68 * 0.9,
  pebble: DODECA * (0.2 ** 3 * 0.62 + 0.11 ** 3 * 0.62),
};
// how much stone a rock (a prop: model and scale) holds, world units cubed
export function rockVolume(t) { const v = ROCK_VOL[t.model || t.k]; return v ? v * t.s * t.s * t.s : 0; }
// lay vol (world units cubed) of broken stone round (x, z) as a heap of gravel ground (a real heap of the sim's ground,
// which then settles to gravel's angle of repose). Returns what was laid (0 outside the sim window).
export function rubble(sand, x, z, r, vol) {
  if (!(vol > 0) || !sand.inside(x, z, 0.3)) return 0;
  const cells = vol / (sand.dx * sand.dx);   // (sim.js addMound: height x cells)
  sand.addMound(x, z, Math.max(0.5, r), cells, 0, GRAVEL);
  return vol;
}

// ------------------------------------------------------------------ scratch (nothing allocated per frame)
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _v = new THREE.Vector3(), _s = new THREE.Vector3();
const _n = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), _ax = new THREE.Vector3(), _c = new THREE.Color();
const CIRC = new Float64Array(3 * 12);   // a machine's circles in the world: x, z, r
const EMPTY = [];
const DUST_P = { x: 0, y: 0, z: 0 };
const AWAY = [0, 0];

// one instanced mesh for every thing of a model (logs, stumps, rocks): entries { obj, tint, sig }
class Pool {
  constructor(group, name, geo) {
    this.group = group; this.name = name; this.geo = geo;
    this.items = []; this.mesh = null; this.cap = 0; this.dirty = true;
    this.grow(16);
  }
  grow(cap) {
    const old = this.mesh;
    const m = new THREE.InstancedMesh(this.geo, material(), cap);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3).setUsage(THREE.DynamicDrawUsage);
    m.count = 0; m.visible = false; m.frustumCulled = false; m.castShadow = false; m.receiveShadow = true;
    m.name = 'fell-' + this.name;
    if (old) { this.group.remove(old); old.dispose(); }
    this.group.add(m);
    this.mesh = m; this.cap = cap; this.dirty = true;
  }
  add(e) { e.sig = NaN; this.items.push(e); if (this.items.length > this.cap) this.grow(this.cap * 2); this.dirty = true; }
  remove(e) { const i = this.items.indexOf(e); if (i >= 0) { this.items.splice(i, 1); this.dirty = true; } }
  // copy what moved into the instance buffer; false when nothing changed
  sync() {
    const I = this.items;
    let ch = this.dirty;
    for (let k = 0; k < I.length; k++) {
      const e = I[k], o = e.obj, p = o.position, q = o.quaternion;
      const sig = p.x + p.y * 3.1 + p.z * 7.3 + q.x * 11.7 + q.y * 13.9 + q.z * 17.3 + q.w * 19.1 + o.scale.x * 5.3 + (o.visible ? 0 : 0.5);
      if (sig !== e.sig) { e.sig = sig; ch = true; }
    }
    if (!ch) return false;
    this.dirty = false;
    const mesh = this.mesh, M = mesh.instanceMatrix.array, C = mesh.instanceColor.array;
    let n = 0;
    for (let k = 0; k < I.length; k++) {
      const e = I[k];
      if (!e.obj.visible) continue;
      e.obj.updateMatrix();
      e.obj.matrix.toArray(M, n * 16);
      C[n * 3] = e.tint[0]; C[n * 3 + 1] = e.tint[1]; C[n * 3 + 2] = e.tint[2];
      n++;
    }
    mesh.count = n; mesh.visible = n > 0;
    if (n) {
      mesh.instanceMatrix.clearUpdateRanges(); mesh.instanceMatrix.addUpdateRange(0, n * 16); mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor.clearUpdateRanges(); mesh.instanceColor.addUpdateRange(0, n * 3); mesh.instanceColor.needsUpdate = true;
    }
    return true;
  }
}

// ------------------------------------------------------------------ the props everyone shares
export class Props {
  constructor(extras, fell) {
    this.extras = extras; this.fell = fell;
    this.list = []; this.key = -1; this.exN = -1; this.ex0 = null; this.ex1 = null;
  }
  get toys() {
    const E = this.extras ? this.extras.toys : EMPTY, F = this.fell.toys;
    if (this.key !== this.fell.ver || this.exN !== E.length || this.ex0 !== E[0] || this.ex1 !== E[E.length - 1]) {
      const L = this.list;
      L.length = 0;
      for (let k = 0; k < E.length; k++) L.push(E[k]);
      for (let k = 0; k < F.length; k++) L.push(F[k]);
      this.key = this.fell.ver; this.exN = E.length; this.ex0 = E[0]; this.ex1 = E[E.length - 1];
    }
    return this.list;
  }
  // the tower crane's tap: anything lying near (a standing boulder there becomes a prop first)
  hookable(x, z, r) {
    this.fell.promoteNear(x, z, r);
    const a = this.extras ? this.extras.hookable(x, z, r) : null, b = this.fell.hookable(x, z, r);
    if (!a || !b) return a || b;
    return Math.hypot(a.x - x, a.z - z) - a.spec.r * 0.5 <= Math.hypot(b.x - x, b.z - z) - b.spec.r * 0.5 ? a : b;
  }
  hold(t) { if (t.loose) this.fell.hold(t); else if (this.extras) this.extras.hold(t); }
  // row 58: the hand picks up a standing tree whole (null when none is within r of x, z)
  liftTree(x, z, r) { return this.fell.liftTree(x, z, r); }
  release(t, how) { if (t.loose) this.fell.release(t, how); else if (this.extras) this.extras.release(t); }
  crack(t, kinds) { return t.loose ? this.fell.crack(t, kinds) : this.extras ? this.extras.crack(t, kinds) : []; }
  clearance(x, z, out) { return this.extras && this.extras.clearance ? this.extras.clearance(x, z, out) : 1e9; }
}

// ------------------------------------------------------------------ destruction
export class Destruction {
  constructor({ sand, store, flora, fleet, extras, particles, audio, scene }) {
    this.sand = sand; this.store = store; this.flora = flora; this.fleet = fleet;
    this.particles = particles; this.audio = audio;
    if (audio && particles && !particles.audio) particles.audio = audio;   // row 69: the sound of what is worked
    this.group = new THREE.Group(); this.group.name = 'destruction';
    if (scene) scene.add(this.group);
    this.pools = {};
    for (const name in MODELS) { const kit = new Kit(); MODELS[name].make(kit); this.pools[name] = new Pool(this.group, name, kit.build(MODELS[name].thick)); }
    this.toys = []; this.ver = 0;          // logs and rocks lying about (props)
    this.stumps = [];                      // { obj, tint, x, z, y, f, chk }
    this.falls = []; this.spare = {};      // trees falling, and their meshes for reuse
    this.obs = new Map();                  // standing trees and boulders as contact.js obstacles, made when first near
    this.near = [];                        // the obstacles handed out this frame
    this.sf = sand.frame; this.time = 0; this.sound = {};
    this.counts = { felled: 0, cracked: 0, gravel: 0, gravelVol: 0, flattened: 0, stumpsOut: 0, lifted: 0 };
    this.mo = { v: 0, mat: 0 };
    this.props = new Props(extras, this);
    fleet.props = this.props; fleet._props = this.props;
    const crane = fleet.find((m) => m.kind === 'crane');
    if (crane) crane.props = this.props;
    fleet.obstacles = (out) => this.obstacles(out);
    fleet.surveyProps=(from,to,pad)=>this.surveyProps(from,to,pad);
    flora.onGround = (kind, i, how) => this.onGround(kind, i, how);
    for (const m of fleet) this.hookMachine(m);
  }

  // the rock breaker looks for rocks among the props: standing boulders round where it looks become props first
  hookMachine(m) {
    if (m.kind !== 'rockbreaker' || typeof m.rockAt !== 'function' || m._fellHook) return;
    m._fellHook = true;
    const self = this, rockAt = m.rockAt, nextRock = m.nextRock;
    m.rockAt = function (x, z, r) { self.promoteNear(x, z, r + 0.4); return rockAt.call(this, x, z, r); };
    if (typeof nextRock === 'function') m.nextRock = function (x, z) { self.promoteNear(x, z, 2.2); return nextRock.call(this, x, z); };
  }

  // ---------------- standing trees and boulders as obstacles ----------------
  ob(kind, i) {
    const key = BIG.indexOf(kind) * 1048576 + i;
    let o = this.obs.get(key);
    if (o) return o;
    const it = this.flora.kinds[kind].items, s = it.s[i], x = it.x[i], z = it.z[i];
    const tree = !!TREES[kind];
    o = { prop: true, fixed: true, flora: true, tree, kind: tree ? 'tree' : 'boulder', fk: kind, i, x, z, s,
      root: { position: { x, z } }, heading: 0, radius: 0.8, ext: 1, w: null, stamp: -1, pressF: -9, doneF: -9, lastPressF: -9, hitT: -9, toolF: -9 };
    if (tree) {
      const r = TREES[kind].trunk * s * 1.25 + 0.08;
      o.w = [x, z, r]; o.radius = r; o.ext = r;
    } else {
      const a = it.yaw[i], r0 = 0.66 * s, r1 = 0.3 * s, d = 0.66 * s;
      o.w = [x, z, r0, x + Math.cos(a) * d, z - Math.sin(a) * d, r1]; o.radius = 0.8 * s; o.ext = d + r1;
    }
    this.obs.set(key, o);
    return o;
  }
  alive(o) { return this.flora.kinds[o.fk].items.alive[o.i] === 1; }

  // what is round a machine (made again when it has gone a little way): big ones (obstacles) and small plants
  cand(m) {
    let c = m._fell;
    if (!c) c = m._fell = { x: 1e9, z: 1e9, big: [], small: [] };
    const p = m.root.position;
    if (Math.abs(p.x - c.x) < REFRESH && Math.abs(p.z - c.z) < REFRESH) return c;
    c.x = p.x; c.z = p.z; c.big.length = 0; c.small.length = 0;
    const R = CAND, F = this.flora;
    const cx0 = Math.max(0, Math.floor((p.x - R - MAP_X0) / CHUNK)), cx1 = Math.min(NCX - 1, Math.floor((p.x + R - MAP_X0) / CHUNK));
    const cz0 = Math.max(0, Math.floor((p.z - R - MAP_Z0) / CHUNK)), cz1 = Math.min(NCZ - 1, Math.floor((p.z + R - MAP_Z0) / CHUNK));
    for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) {
      const ch = cz * NCX + cx;
      for (let q = 0; q < BIG.length; q++) {
        const k = F.kinds[BIG[q]], it = k.items;
        for (let i = k.start[ch]; i < k.start[ch + 1]; i++) {
          if (!it.alive[i] || Math.abs(it.x[i] - p.x) > R || Math.abs(it.z[i] - p.z) > R) continue;
          c.big.push(this.ob(BIG[q], i));
        }
      }
      for (let q = 0; q < SMALL.length; q++) {
        const k = F.kinds[SMALL[q]], it = k.items;
        for (let i = k.start[ch]; i < k.start[ch + 1]; i++) {
          if (!it.alive[i] || Math.abs(it.x[i] - p.x) > R || Math.abs(it.z[i] - p.z) > R) continue;
          c.small.push(q, i);
        }
      }
    }
    return c;
  }

  // A planner needs trees all the way to its destination. Live contact
  // deliberately has a much smaller search radius. Keep their caches apart.
  surveyProps(a,b,pad){
    const result=[];
    if(!Number.isFinite(a.x+a.z+b.x+b.z+pad))return result;
    const x0=Math.max(0,Math.floor((Math.min(a.x,b.x)-pad-MAP_X0)/CHUNK));
    const x1=Math.min(NCX-1,Math.floor((Math.max(a.x,b.x)+pad-MAP_X0)/CHUNK));
    const z0=Math.max(0,Math.floor((Math.min(a.z,b.z)-pad-MAP_Z0)/CHUNK));
    const z1=Math.min(NCZ-1,Math.floor((Math.max(a.z,b.z)+pad-MAP_Z0)/CHUNK));
    const dx=b.x-a.x,dz=b.z-a.z,len=dx*dx+dz*dz||1;
    for(let z=z0;z<=z1;z++)for(let x=x0;x<=x1;x++){
      const chunk=z*NCX+x;
      const cx=MAP_X0+(x+.5)*CHUNK-a.x,cz=MAP_Z0+(z+.5)*CHUNK-a.z;
      const t=clamp((cx*dx+cz*dz)/len,0,1);
      if((cx-t*dx)**2+(cz-t*dz)**2>(pad+CHUNK*.71)**2)continue;
      for(const name of BIG){
        const k=this.flora.kinds[name],it=k.items;
        for(let i=k.start[chunk];i<k.start[chunk+1];i++){
          if(!it.alive[i])continue;
          const u=it.x[i]-a.x,v=it.z[i]-a.z,f=clamp((u*dx+v*dz)/len,0,1);
          if((u-f*dx)**2+(v-f*dz)**2<=pad*pad)result.push(this.ob(name,i));
        }
      }
    }
    return result;
  }

  // contact.js asks once a frame (fleet.obstacles): every standing tree and boulder near a machine
  obstacles(out) {
    const F = frameNo(), N = this.near;
    N.length = 0;
    for (const m of this.fleet) {
      if (!m.root || m.kind === 'crane' || m.fixed) continue;
      // A semi's bogie and tail can be well beyond the cab contact
      // radius. Carry the live query back along the actual trailer yaw.
      if(m.trailer && m.tow){
        const pin=m.tow,n=Math.ceil(m.trailer.tail/6);
        const samples=m._towObstacles??=[];
        for(let i=1;i<=n;i++){
          const q=samples[i]??={root:{position:{}}},p=q.root.position,d=m.trailer.tail*i/n;
          p.x=pin.px-d*Math.sin(pin.heading);p.z=pin.pz-d*Math.cos(pin.heading);
          for(const o of this.cand(q).big){
            if(o.stamp===F||!this.alive(o)||(o.x-p.x)**2+(o.z-p.z)**2>NEAR*NEAR)continue;
            o.stamp=F;out.push(o);N.push(o);
          }
        }
      }
      const p = m.root.position, c = this.cand(m);
      for (let k = 0; k < c.big.length; k++) {
        const o = c.big[k];
        if (o.stamp === F) continue;
        const dx = o.x - p.x, dz = o.z - p.z;
        if (dx * dx + dz * dz > NEAR * NEAR || !this.alive(o)) continue;
        o.stamp = F;
        out.push(o); N.push(o);
      }
    }
  }

  // ---------------- once a frame ----------------
  update() {
    const fr = this.sand.frame;
    if(!this.dragAt || fr-this.dragAt>=6){logResistance(this.sand,this.toys);this.dragAt=fr;}
    const dt = clamp((fr - this.sf) / 60, 0, 0.1);
    this.sf = fr; this.time += dt;
    this.props.key = -1;   // the shared list is made again when next asked (the sandbox's toys may have changed)
    const F = frameNo();
    let busy = false;
    // which machines moved since the last frame (they flatten plants and push logs)
    for (const m of this.fleet) {
      if (!m.root || m.kind === 'crane') continue;
      const p = m.root.position, h = m.heading || 0;
      const mv = p.x !== m._flx || p.z !== m._flz || h !== m._flh;
      m._flx = p.x; m._flz = p.z; m._flh = h;
      m._flMoved = mv || (TOOLS.has(m.kind) && !!m.root.userData.busy);
    }
    // pressed this frame (contact.js marks what stopped a machine): a tree tips, a boulder takes a knock
    for (let k = 0; k < this.near.length; k++) {
      const o = this.near[k];
      if (o.pressF !== F || o.doneF === F) continue;
      o.doneF = F;
      if (!this.alive(o)) continue;
      const m = o.pressM;
      if (o.tree) this.fellFrom(o, m);
      else if (m && DIGGERS.has(m.kind) && this.pressed(o, F)) { const t = this.promote(o.i); if (t) this.hit(t, m.kind === 'bulldozer' ? 2 : 1); }
    }
    for (let k = this.toys.length - 1; k >= 0; k--) {
      const t = this.toys[k], o = t._ob;
      if (!o || o.pressF !== F || o.doneF === F || t.st !== 'out') continue;
      o.doneF = F;
      if (t.k === 'tree') { this.toppleFrom(t, o.pressM); continue; }   // a tree set down by the hand: pushed over
      if (o.pressM && DIGGERS.has(o.pressM.kind) && this.pressed(t, F)) this.hit(t, o.pressM.kind === 'bulldozer' ? 2 : 1);
    }
    this.tools(F);
    this.flatten();
    busy = this.physics(dt) || busy;
    busy = this.updateFalls(dt) || busy;
    busy = this.updateStumps(dt) || busy;
    for (const name in this.pools) busy = this.pools[name].sync() || busy;
    return busy;
  }

  // a machine's footprint circles in the world (body, and a low bucket), into CIRC; returns how many numbers
  circles(m) {
    const Fm = feet(m), p = m.root.position, h = m.heading || 0, s = Math.sin(h), c = Math.cos(h);
    let n = 0;
    for (let i = 0; i < Fm.length && n < CIRC.length; i++) {
      const d = Fm[i];
      CIRC[n++] = p.x + s * d[0] + c * d[2]; CIRC[n++] = p.z + c * d[0] - s * d[2]; CIRC[n++] = d[1];
    }
    return n;
  }

  // a bucket (loader, skid steer, excavator) hanging low: trees it touches tip, rocks it hits take a knock
  tools(F) {
    for (const m of this.fleet) {
      if (!TOOLS.has(m.kind) || !m.root) continue;
      const Fm = feet(m), nb = m.nBody || 0;
      if (Fm.length <= nb) continue;
      const p = m.root.position, h = m.heading || 0, s = Math.sin(h), c = Math.cos(h);
      for (let i = nb; i < Fm.length; i++) {
        const d = Fm[i], x = p.x + s * d[0] + c * d[2], z = p.z + c * d[0] - s * d[2], r = d[1];
        for (let k = 0; k < this.near.length; k++) {
          const o = this.near[k];
          if (!this.alive(o) || !this.touches(o.w, x, z, r)) continue;
          if (o.tree) this.fellFrom(o, m, x, z);
          else if (this.toolHit(o, m, F)) { const t = this.promote(o.i); if (t) this.hit(t, 1); }
        }
        for (let k = this.toys.length - 1; k >= 0; k--) {
          const t = this.toys[k];
          if (t.st !== 'out') continue;
          if (t.k === 'tree') {
            const l = r + t.discs[0][1], dx = t.x - x, dz = t.z - z;
            if (dx * dx + dz * dz < l * l) this.toppleFrom(t, m, x, z);
            continue;
          }
          if (!ROCKS.has(t.k)) continue;
          const l = r + t.spec.r * 0.7, dx = t.x - x, dz = t.z - z;
          if (dx * dx + dz * dz < l * l && this.toolHit(t, m, F)) this.hit(t, 1);
        }
      }
    }
  }
  touches(w, x, z, r) {
    for (let j = 0; j < w.length; j += 3) {
      const l = r + w[j + 2], dx = w[j] - x, dz = w[j + 1] - z;
      if (dx * dx + dz * dz < l * l) return true;
    }
    return false;
  }
  // a knock from a bucket: as it first touches, then every second or so while it keeps working there
  toolHit(o, m, F) {
    const enter = o.toolF < F - 3;
    o.toolF = F;
    if (!enter && !(this.time - o.hitT > 1.1 && m.root.userData.busy)) return false;
    o.hitT = this.time;
    return true;
  }
  // a knock from a machine pushing on it: as it first presses, then every so often while it keeps pushing
  pressed(o, F) {
    const edge = o.lastPressF < F - 3;
    o.lastPressF = F;
    if (!edge && this.time - o.hitT < 0.9) return false;
    o.hitT = this.time;
    return true;
  }

  // ---------------- trees ----------------
  // pushed over by machine m (touching at x, z): it falls away from the machine, the way it was going
  fellFrom(o, m, cx, cz) {
    const d = this.awayFrom(o.x, o.z, m, cx, cz);
    this.fellTree(o.fk, o.i, d[0], d[1]);
  }
  // a tree toy (one set down by the hand) pushed over the same way
  toppleFrom(t, m, cx, cz) {
    const d = this.awayFrom(t.x, t.z, m, cx, cz);
    this.topple(t, d[0], d[1]);
  }
  // the way a tree at (x, z) goes over when machine m pushes it (touching at cx, cz): away from it, the way it was going
  awayFrom(x, z, m, cx, cz) {
    let dx = 0, dz = 0;
    if (m && m.root) {
      const p = m.root.position;
      dx = x - (cx ?? p.x); dz = z - (cz ?? p.z);
      const l = Math.hypot(dx, dz) || 1;
      dx /= l; dz /= l;
      const fs = Math.sign(m.v || m.lastTry || 1) || 1, fx = Math.sin(m.heading || 0) * fs, fz = Math.cos(m.heading || 0) * fs;
      if (fx * dx + fz * dz > -0.2) { dx = dx * 0.55 + fx * 0.45; dz = dz * 0.55 + fz * 0.45; }
    }
    if (Math.hypot(dx, dz) < 0.1) { const a = Math.random() * TAU; dx = Math.sin(a); dz = Math.cos(a); }
    AWAY[0] = dx; AWAY[1] = dz;
    return AWAY;
  }

  // tree i of a kind tips over toward (dx, dz): a stump stays, the tree falls slowly and softly, then lies as a log
  fellTree(kind, i, dx, dz) {
    const T = TREES[kind], F = this.flora, k = F.kinds[kind];
    if (!T || !k || !k.items.alive[i]) return false;
    const it = k.items, x = it.x[i], z = it.z[i], y = it.y[i], s = it.s[i], yaw = it.yaw[i];
    F.remove(kind, i);
    this.fall(kind, x, y, z, s, yaw, k.cols.subarray(i * 3, i * 3 + 3), dx, dz, true);
    return true;
  }

  // a tree of a kind standing at (x, y, z) goes over toward (dx, dz): slowly and softly, then it lies as a log. A
  // stump stays where it broke (stump false: one set down by the hand goes over whole, roots and all)
  fall(kind, x, y, z, s, yaw, col, dx, dz, stump) {
    const T = TREES[kind], k = this.flora.kinds[kind];
    const l = Math.hypot(dx, dz) || 1;
    dx /= l; dz /= l;
    this.counts.felled++;
    // how far it tips: until its crown rests on the ground where it lands
    const reach = T.top * s * 0.72, g0 = this.ground(x, z), g1 = this.ground(x + dx * reach, z + dz * reach);
    const tmax = clamp(Math.atan2(reach, g1 - g0 + 0.42 * s * (kind === 'cactus' ? 0.5 : 1)), 1.05, 1.85);
    let mesh = (this.spare[kind] || EMPTY).pop();
    if (!mesh) {
      mesh = new THREE.InstancedMesh(k.mesh.geometry, material(), 1);
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(3), 3);
      mesh.frustumCulled = false; mesh.castShadow = false; mesh.receiveShadow = true; mesh.name = 'fell-tree-' + kind;
    }
    mesh.instanceColor.array[0] = col[0]; mesh.instanceColor.array[1] = col[1]; mesh.instanceColor.array[2] = col[2];
    mesh.instanceColor.needsUpdate = true;
    mesh.count = 1; mesh.visible = true;
    this.group.add(mesh);
    const f = { kind, x, y: y - SINK * s, z, s, yaw, dx, dz, t: 0, phase: 0, tmax, mesh, theta: 0, axis: new THREE.Vector3(dz, 0, -dx) };
    this.falls.push(f);
    this.poseFall(f);
    // the stump (a cactus leaves none)
    if (T.log && stump) this.addStump(x, z, y, T.trunk / 0.2 * s * 1.05, yaw);
    // its sound: the whole fall as one (audio.js treefall), or the creak now and a whump when it lands
    f.loud = this.touch('treefall', x, z, 0.6 + 0.4 * Math.min(1, s));
    if (!f.loud) this.sfx('creak', 0.8 + 0.3 * Math.min(1, s));
    this.sfx('rustle', 0.6);
    this.leaves(f, 0.55, 0.95, 4, 1.2);
    // where it breaks at the foot: wood chips, bark and a puff of sawdust (a cactus: green bits) (row 69); one set
    // down whole: a little soil off its roots
    DUST_P.x = x; DUST_P.y = g0 + (stump ? 0.3 * s : 0.05); DUST_P.z = z;
    if (T.log && stump) this.particles.woodChips(DUST_P, Math.round(5 + 4 * Math.min(1.5, s)), s);
    else this.particles.worked(DUST_P, 4, T.log ? -1 : 8);
    return f;
  }

  poseFall(f) {
    _q.setFromAxisAngle(f.axis, f.theta).multiply(_q2.setFromAxisAngle(UP, f.yaw));
    _m4.compose(_v.set(f.x, f.y, f.z), _q, _s.set(f.s, f.s, f.s));
    f.mesh.setMatrixAt(0, _m4);
    f.mesh.instanceMatrix.needsUpdate = true;
  }

  updateFalls(dt) {
    const L = this.falls;
    if (!L.length) return false;
    for (let k = L.length - 1; k >= 0; k--) {
      const f = L[k];
      f.t += dt;
      if (f.phase === 0) {
        // a slow start (it leans, creaking), then it goes over a little quicker, and lands softly
        const u = Math.min(1, f.t / 1.7);
        f.theta = f.tmax * (0.55 * u * u + 0.45 * ease(u));
        if (u >= 1) { f.phase = 1; f.t = 0; this.landed(f); }
      } else if (f.phase === 1) {
        const v = Math.min(1, f.t / 0.45);   // one small soft bounce
        f.theta = f.tmax - 0.07 * Math.sin(Math.PI * v) * (1 - v * 0.3);
        if (v >= 1) { f.phase = 2; f.t = 0; f.theta = f.tmax; }
      } else if (f.phase === 2) {
        if (f.t > 0.55) {
          // a puff of leaves and it is a log lying there
          this.becomeLog(f);
          L.splice(k, 1);
          f.mesh.visible = false; f.mesh.count = 0;
          this.group.remove(f.mesh);
          (this.spare[f.kind] || (this.spare[f.kind] = [])).push(f.mesh);
          continue;
        }
      }
      this.poseFall(f);
    }
    return true;
  }

  // it touched down: a soft whump, dust along where it lies and a few leaves
  landed(f) {
    const T = TREES[f.kind], len = T.top * f.s;
    for (const a of [0.15, 0.5, 0.85]) {
      const x = f.x + f.dx * len * a, z = f.z + f.dz * len * a;
      DUST_P.x = x; DUST_P.y = this.ground(x, z) + 0.05; DUST_P.z = z;
      this.particles.dust(DUST_P, a === 0.5 ? 3 : 2);
    }
    this.leaves(f, 0.5, 1, 10, 1.6);
    if (!f.loud) this.sfx('whump', 0.6 + 0.4 * Math.min(1, f.s));
  }

  // leafy bits flung up between a and b of the tree's height (along where it lies now)
  leaves(f, a, b, n, up) {
    const P = this.particles, T = TREES[f.kind], c = T.leaf, len = T.top * f.s;
    const st = Math.sin(f.theta), ct = Math.cos(f.theta);
    for (let k = 0; k < n; k++) {
      const u = a + (b - a) * Math.random(), d = len * u;
      const x = f.x + f.dx * d * st + (Math.random() - 0.5) * 0.8 * f.s, z = f.z + f.dz * d * st + (Math.random() - 0.5) * 0.8 * f.s;
      const y = f.y + d * ct + 0.2;
      P.spawn(GRAIN, x, y, z, (Math.random() - 0.5) * 1.4, up * (0.5 + Math.random() * 0.8), (Math.random() - 0.5) * 1.4, 0.06 + Math.random() * 0.05, 1.6, c, 0, 1, 0.06);
    }
  }

  becomeLog(f) {
    const T = TREES[f.kind];
    this.leaves(f, 0.45, 1, 12, 1.3);
    this.sfx('rustle', 0.8);
    if (!T.log) {   // a cactus: a puff and it is gone
      DUST_P.x = f.x + f.dx * 0.8 * f.s; DUST_P.z = f.z + f.dz * 0.8 * f.s; DUST_P.y = this.ground(DUST_P.x, DUST_P.z) + 0.05;
      this.particles.dust(DUST_P, 3);
      return;
    }
    const M = MODELS[T.log], sc = clamp(f.s * T.len / (M.r * 2), 0.6, 1.5), half = M.r * sc;
    const x = f.x + f.dx * (half + 0.22 * f.s), z = f.z + f.dz * (half + 0.22 * f.s);
    this.addToy('log', T.log, x, z, this.ground(x, z) - M.sink * sc, Math.atan2(-f.dz, f.dx), sc, null);
  }

  // ---------------- stumps ----------------
  addStump(x, z, y, f, yaw) {
    const obj = new THREE.Object3D();
    obj.position.set(x, y - MODELS.stump.sink * f - 0.03, z); obj.scale.setScalar(f);
    obj.quaternion.setFromAxisAngle(UP, yaw);
    const v = 0.95 + Math.random() * 0.1;
    const e = { obj, tint: [v, v, v], x, z, y, f, yaw, chk: 0.3 };
    this.stumps.push(e);
    this.pools.stump.add(e);
  }
  // dug out from under: it pops up and lies as a short log; buried under a pile: gone
  updateStumps(dt) {
    let busy = false;
    const s = this.sand;
    for (let k = this.stumps.length - 1; k >= 0; k--) {
      const e = this.stumps[k];
      if ((e.chk -= dt) > 0) continue;
      e.chk = 0.3;
      if (!s.inside(e.x, e.z, 0.3)) continue;
      const g = s.heightAt(e.x, e.z);
      if (g < e.y - 0.16 * e.f) {
        this.stumps.splice(k, 1); this.pools.stump.remove(e);
        const t = this.addToy('log', 'stump', e.x, e.z, Math.max(g, e.y - 0.2), e.yaw, e.f, e.tint);
        t.vy = 1.5;
        this.particles.grains.chips(e.x, g + 0.1, e.z, 6, s.sample(s.m, e.x, e.z), 1.2);
        DUST_P.x = e.x; DUST_P.y = g + 0.05; DUST_P.z = e.z;
        this.particles.dust(DUST_P, 2);
        this.sfx('pop', 0.8);
        this.counts.stumpsOut++;
        busy = true;
      } else if (g > e.y + 0.34 * e.f + 0.05) {
        this.stumps.splice(k, 1); this.pools.stump.remove(e);
      }
    }
    return busy;
  }

  // ---------------- small plants ----------------
  // flowers, bushes and reeds under a machine that moved are flattened
  flatten() {
    const F = this.flora;
    for (const m of this.fleet) {
      if (!m._flMoved || !m._fell || !m._fell.small.length) continue;
      const S = m._fell.small, n = this.circles(m), p = m.root.position, R = (m._reach || 3) + 0.6;
      for (let k = 0; k < S.length; k += 2) {
        const name = SMALL[S[k]], i = S[k + 1], it = F.kinds[name].items;
        if (!it.alive[i]) continue;
        const x = it.x[i], z = it.z[i];
        if (Math.abs(x - p.x) > R || Math.abs(z - p.z) > R) continue;
        const pr = 0.3 * it.s[i];
        for (let j = 0; j < n; j += 3) {
          const l = CIRC[j + 2] + pr, dx = CIRC[j] - x, dz = CIRC[j + 1] - z;
          if (dx * dx + dz * dz >= l * l) continue;
          F.remove(name, i);
          this.counts.flattened++;
          const c = SMALL_LEAF[name], g = it.y[i] + 0.15;
          for (let q = 0; q < 3; q++) this.particles.spawn(GRAIN, x, g, z, (Math.random() - 0.5) * 1.2, 0.8 + Math.random() * 0.8, (Math.random() - 0.5) * 1.2, 0.05 + Math.random() * 0.03, 1.2, c, 0, 1, 0.05);
          this.sfx('rustle', 0.35);
          break;
        }
      }
    }
  }

  // flora.js: ground dug from under a plant, or piled over a small one
  onGround(kind, i, how) {
    if (TREES[kind]) {
      if (how !== 'under') return;
      // it tips toward the lower side (where the ground was dug)
      const it = this.flora.kinds[kind].items, x = it.x[i], z = it.z[i], d = 0.7;
      let dx = this.ground(x - d, z) - this.ground(x + d, z), dz = this.ground(x, z - d) - this.ground(x, z + d);
      if (Math.hypot(dx, dz) < 0.02) { const a = Math.random() * TAU; dx = Math.sin(a); dz = Math.cos(a); }
      this.fellTree(kind, i, dx, dz);
    } else if (kind !== 'boulder') this.flora.remove(kind, i);   // gone with the dug ground, or under the pile
  }

  // ---------------- trees picked up whole (row 58: the hand) ----------------
  // the nearest standing tree within r of (x, z), lifted out of the ground whole: no stump and no fall. It is a toy
  // held up (st 'held') that whoever holds it moves by its obj, drawn by its kind's own instanced mesh; release(t)
  // sets it down again. Null when there is none (bushes, reeds and flowers are not lifted).
  liftTree(x, z, r) {
    const F = this.flora;
    let bk = null, bi = -1, bt = null, bd = Infinity;
    const R = r + 0.6;
    const cx0 = Math.max(0, Math.floor((x - R - MAP_X0) / CHUNK)), cx1 = Math.min(NCX - 1, Math.floor((x + R - MAP_X0) / CHUNK));
    const cz0 = Math.max(0, Math.floor((z - R - MAP_Z0) / CHUNK)), cz1 = Math.min(NCZ - 1, Math.floor((z + R - MAP_Z0) / CHUNK));
    for (const kind in TREES) {
      const k = F.kinds[kind];
      if (!k) continue;
      const it = k.items, tr = TREES[kind].trunk;
      for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) {
        const ch = cz * NCX + cx;
        for (let i = k.start[ch]; i < k.start[ch + 1]; i++) {
          if (!it.alive[i]) continue;
          const d = Math.hypot(it.x[i] - x, it.z[i] - z) - tr * it.s[i] * 1.25;
          if (d < r && d < bd) { bd = d; bk = kind; bi = i; }
        }
      }
    }
    for (const t of this.toys) {   // one set down earlier, standing where it was put
      if (t.k !== 'tree' || t.st !== 'out') continue;
      const d = Math.hypot(t.x - x, t.z - z) - TREES[t.kind].trunk * t.s * 1.25;
      if (d < r && d < bd) { bd = d; bt = t; bk = null; }
    }
    let t = bt;
    if (bk) {
      const k = F.kinds[bk], it = k.items, s = it.s[bi];
      F.remove(bk, bi);
      t = this.addTree(bk, it.x[bi], it.z[bi], it.y[bi], it.yaw[bi], s, k.cols.subarray(bi * 3, bi * 3 + 3));
    } else if (!t) return null;
    this.hold(t);
    // up it comes: soil off its roots, a rustle of leaves
    const g = this.ground(t.x, t.z);
    DUST_P.x = t.x; DUST_P.y = g + 0.05; DUST_P.z = t.z;
    this.particles.worked(DUST_P, 5);
    this.leaves({ kind: t.kind, x: t.x, y: t.y, z: t.z, s: t.s, dx: 0, dz: 0, theta: 0 }, 0.6, 1, 5, 0.8);
    this.sfx('rustle', 0.7);
    this.counts.lifted++;
    return t;
  }

  // a tree as a toy: standing at (x, z) on ground y, its kind's own model, size, turn and colour
  addTree(kind, x, z, y, yaw, s, col) {
    const T = TREES[kind], k = this.flora.kinds[kind], model = 'tree:' + kind;
    let pool = this.pools[model];
    if (!pool) {
      const geo = k.mesh.geometry;
      if (!geo.boundingBox) geo.computeBoundingBox();
      pool = this.pools[model] = new Pool(this.group, model, geo);
      const b = geo.boundingBox;
      pool.h = b.max.y; pool.r = Math.max(-b.min.x, b.max.x, -b.min.z, b.max.z);
    }
    const obj = new THREE.Object3D();
    obj.scale.setScalar(s);
    const trunk = T.trunk * s * 1.25 + 0.08;
    const spec = { h: pool.h * s, r: pool.r * s, heavy: true, prop: true, floats: false, draft: 0, floatD: 1e9 };
    const t = { k: 'tree', kind, model, s, spec, obj, x, z, y: y - SINK * s, yaw, st: 'out', vy: 0, hop: 0, float: false, loose: true,
      tint: [col[0], col[1], col[2]], soft: false, discs: [[0, trunk]], sink: SINK * s, chk: 0, hits: 0, sig: NaN, wob: 0,
      lastPressF: -9, toolF: -9, hitT: -9, turning: false, crush: 0, plantG: y };
    this.toys.push(t); this.ver++;
    pool.add(t);
    this.place(t, true);
    return t;
  }

  // a tree toy goes over toward (dx, dz) from where it stands, roots and all, and lies as a log (a cactus: gone)
  topple(t, dx, dz) {
    if (t.k !== 'tree' || t.st === 'gone') return false;
    if (!(Math.hypot(dx, dz) > 0.05)) { const a = Math.random() * TAU; dx = Math.sin(a); dz = Math.cos(a); }
    this.removeToy(t);
    this.fall(t.kind, t.x, this.ground(t.x, t.z), t.z, t.s, t.yaw, t.tint, dx, dz, false);
    return true;
  }

  // set down gently: it stands upright where it is, its roots in the ground again
  plant(t) {
    t.st = 'out'; t.vy = 0; t.hop = 0; t.float = false;
    const g = this.ground(t.x, t.z);
    t.y = g - t.sink; t.plantG = g;
    this.place(t, true);
    DUST_P.x = t.x; DUST_P.y = g + 0.05; DUST_P.z = t.z;
    if (this.water(t.x, t.z) > 0.03) this.particles.splash(DUST_P, 5);
    else this.particles.worked(DUST_P, 4);
    this.leaves({ kind: t.kind, x: t.x, y: t.y, z: t.z, s: t.s, dx: 0, dz: 0, theta: 0 }, 0.6, 1, 3, 0.5);
    this.sfx('rustle', 0.5);
    this.ver++;
  }

  // ---------------- rocks ----------------
  // a standing boulder becomes a prop (the same model, size, colour and place: nothing shows)
  promote(i) {
    const F = this.flora, k = F.kinds.boulder, it = k.items;
    if (!it.alive[i]) return null;
    F.remove('boulder', i);
    const s = it.s[i];
    const t = this.addToy('boulder', 'boulder', it.x[i], it.z[i], it.y[i] - SINK * s, it.yaw[i], s, Array.from(k.cols.subarray(i * 3, i * 3 + 3)));
    stoneCovered(t,this.ground(t.x,t.z));
    const o = this.obs.get(BIG.indexOf('boulder') * 1048576 + i);
    if (o) { t.lastPressF = o.lastPressF; t.toolF = o.toolF; t.hitT = o.hitT; }   // a push or a bucket already on it goes on as one
    return t;
  }
  // standing boulders within r of (x, z) become props
  promoteNear(x, z, r) {
    const F = this.flora, k = F.kinds.boulder, it = k.items, R = r + 1.6;
    const cx0 = Math.max(0, Math.floor((x - R - MAP_X0) / CHUNK)), cx1 = Math.min(NCX - 1, Math.floor((x + R - MAP_X0) / CHUNK));
    const cz0 = Math.max(0, Math.floor((z - R - MAP_Z0) / CHUNK)), cz1 = Math.min(NCZ - 1, Math.floor((z + R - MAP_Z0) / CHUNK));
    for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) {
      const ch = cz * NCX + cx;
      for (let i = k.start[ch]; i < k.start[ch + 1]; i++) {
        if (!it.alive[i]) continue;
        if (Math.hypot(it.x[i] - x, it.z[i] - z) - 0.45 * it.s[i] < r) this.promote(i);
      }
    }
  }
  // how many knocks a rock takes before it cracks
  need(t) { return t.k === 'boulder' ? (t.s < 0.9 ? 2 : t.s < 1.5 ? 3 : 4) : t.k === 'rock2' ? 2 : 1; }
  // one knock: a puff and a few chips; enough of them and it cracks
  hit(t, n) {
    if (t.st !== 'out') return;
    t.hits = (t.hits || 0) + n;
    const g = this.ground(t.x, t.z);
    DUST_P.x = t.x; DUST_P.y = t.y + t.spec.h * 0.6; DUST_P.z = t.z;
    this.particles.tapPuff(DUST_P);
    this.particles.spray(DUST_P, 3, ROCK);
    this.sfx('knock', 0.7);
    t.wob = 0.35;
    if (t.hits < this.need(t)) return;
    const kinds = BREAKS[t.k] || [];
    const x = t.x, z = t.z, s = t.s;
    this.crack(t, kinds);
    if (!kinds.length) this.gravel(x, z, s);
    DUST_P.x = x; DUST_P.y = g + 0.1; DUST_P.z = z;
    this.particles.dust(DUST_P, kinds.length ? 3 : 2);
    this.particles.spray(DUST_P, kinds.length ? 8 : 6, GRAVEL);
    this.particles.worked(DUST_P, 6, ROCK);
  }
  // a rock breaks into the given kinds, rolling out a little round where it lay (none: it just goes)
  crack(t, kinds) {
    const i = this.toys.indexOf(t);
    if (i < 0 || t.st !== 'out') return [];
    this.removeToy(t, i);
    this.counts.cracked++;
    this.sfx('crack', 0.5 + 0.5 * Math.min(1, t.s));
    const out = [], d = t.spec.r * 0.45;
    // the pieces' sizes first, so the stone they do not hold can lie under them as gravel (row 61)
    const parts = [];
    let kept = 0;
    for (let n = 0; n < kinds.length; n++) {
      const kk = kinds[n];
      if (!MODELS[kk]) continue;
      const sc = clamp(t.s * (0.72 + Math.random() * 0.16), 0.45, 1.8);   // a little smaller than what it broke from
      const v = rockVolume({ model: kk, s: sc });
      parts.push([kk, sc, n]); kept += v;
    }
    const rest = rockVolume(t) - kept;
    if (rest > 0) { this.counts.gravelVol += rubble(this.sand, t.x, t.z, t.spec.r * 0.9, rest); this.counts.gravel++; }
    for (const [kk, sc, n] of parts) {
      const a = t.yaw + (n + 0.5) / kinds.length * TAU, x = t.x + Math.sin(a) * d, z = t.z + Math.cos(a) * d;
      const p = this.addToy(kk, kk, x, z, Math.max(this.ground(x, z), t.y) + 0.05, t.yaw + n * 2.1, sc, t.tint);
      p.vy = 1.1;
      out.push(p);
    }
    return out;
  }
  // the skin of the ground round (x, z) is broken up into gravel too (the pebble's own stone was laid by crack)
  gravel(x, z, s) {
    const sand = this.sand, mo = this.mo;
    if (!sand.inside(x, z, 0.4)) return;
    const R = 0.45 + 0.2 * s;
    const got = sand.cutBelow(x, z, R, sand.heightAt(x, z) - 0.025, 40, mo);
    sand.addMound(x, z, R + 0.08, got, (mo.v || 0) * 0.5, GRAVEL);
    this.sfx('crunch', 0.7);
  }

  // ---------------- props: logs and rocks lying about ----------------
  addToy(k, model, x, z, y, yaw, sc, tint) {
    const M = MODELS[model];
    const obj = new THREE.Object3D();
    obj.scale.setScalar(sc);
    const v = 0.93 + Math.random() * 0.12;
    const spec = { h: M.h * sc, r: M.r * sc, heavy: k !== 'pebble', prop: true, floats: k === 'log', draft: M.h * sc * 0.45, floatD: M.h * sc * 0.55 };
    const t = { k, model, s: sc, spec, obj, x, z, y, yaw, st: 'out', vy: 0, hop: 0, float: false, loose: true,
      tint: tint ? tint.slice() : [v, v, v], soft: k !== 'boulder', discs: null, sink: M.sink * sc, chk: 0, hits: 0, sig: NaN, wob: 0,
      lastPressF: -9, toolF: -9, hitT: -9, turning: false, crush: 0 };
    if (k === 'boulder') t.discs = [[0, 0.66 * sc], [0.66 * sc, 0.3 * sc]];
    x = clamp(x, MAP_X0 + 1, MAP_X1 - 1); z = clamp(z, MAP_Z0 + 1, MAP_Z1 - 1); t.x = x; t.z = z;
    this.toys.push(t); this.ver++;
    this.pools[model].add(t);
    this.place(t, true);
    return t;
  }
  removeToy(t, i = this.toys.indexOf(t)) {
    if (i >= 0) this.toys.splice(i, 1);
    t.st = 'gone';
    this.pools[t.model].remove(t);
    this.ver++;
  }
  hookable(x, z, r) {
    let best = null, bd = Infinity;
    for (const t of this.toys) {
      if (t.st !== 'out') continue;
      const d = Math.hypot(t.x - x, t.z - z) - t.spec.r * 0.5;
      if (d < r && d < bd) { bd = d; best = t; }
    }
    return best;
  }
  hold(t) { t.st = 'held'; t.vy = 0; t.hop = 0; t.float = false; t.on = null; }
  release(t, how) {
    if (t.st !== 'held') return;
    if (t.k === 'tree') {   // row 58: planted upright, or (thrown, or a hard landing) it goes over where it stands
      if (how && (how === 'fall' || how.fall || how.dx !== undefined || how.dz !== undefined)) this.topple(t, how.dx || 0, how.dz || 0);
      else this.plant(t);
      return;
    }
    t.st = 'out'; t.vy = 0; t.hop = 0;
    const g = this.ground(t.x, t.z);
    DUST_P.x = t.x; DUST_P.y = g + 0.05; DUST_P.z = t.z;
    const wet = this.water(t.x, t.z) > 0.03;
    if (wet) this.particles.splash(DUST_P, 6);
    else this.particles.dust(DUST_P, t.spec.heavy ? 3 : 2);
    this.touch(wet ? 'water' : t.k === 'log' ? 'log' : 'rock', t.x, t.z, t.spec.heavy ? 0.7 : 0.4);
  }

  ground(x, z) { return this.sand.heightAt(x, z); }
  water(x, z) {
    const s = this.sand;
    return s.inside(x, z) ? s.sample(s.w, x, z) : this.store.waterAt(x, z);
  }

  // lying on the ground, tilted to its slope (a log along its length), turned to its yaw
  place(t, snap) {
    const o = t.obj;
    o.position.set(t.x, t.y, t.z);
    if(!snap && ROCKS.has(t.k) && this.ground(t.x,t.z)>t.y+t.sink+.012){t.turning=false;return;}
    let nx = 0, nz = 0;
    if (!t.float && t.k !== 'tree') {   // (a tree stands up straight whatever the slope)
      const d = Math.max(0.3, t.spec.r * 0.6);
      nx = clamp((this.ground(t.x - d, t.z) - this.ground(t.x + d, t.z)) / (2 * d), -0.7, 0.7);
      nz = clamp((this.ground(t.x, t.z - d) - this.ground(t.x, t.z + d)) / (2 * d), -0.7, 0.7);
    }
    if(t.bridge && !t.float){
      nx=-t.endSlope*Math.cos(t.yaw);nz=t.endSlope*Math.sin(t.yaw);
    }
    _q.setFromUnitVectors(UP, _n.set(nx, 1, nz).normalize()).multiply(_q2.setFromAxisAngle(UP, t.yaw));
    if (t.wob > 0) _q.multiply(_q2.setFromAxisAngle(_ax.set(1, 0, 0), Math.sin(t.wob * 40) * t.wob * 0.12));
    if (snap) o.quaternion.copy(_q); else o.quaternion.slerp(_q, 0.3);
    t.turning = !snap && o.quaternion.angleTo(_q) > 0.01;
  }

  // what lies about: falls, settles, floats, and is pushed along by the machines
  physics(dt) {
    let busy = false;
    const s = this.sand;
    for (let k = this.toys.length - 1; k >= 0; k--) {
      const t = this.toys[k];
      if (t.st !== 'out' && t.st!=='buried') continue;
      const stone=ROCKS.has(t.k);
      const surface=stone?this.ground(t.x,t.z):0;
      const cover=stone?surface-t.y-t.sink:0;
      if(stone && stoneCovered(t,surface))continue;
      let moved = false;
      // machines push it along (a boulder is too heavy: they bump it instead), and roll over a pebble (it crushes)
      if (t.soft && cover<.04) for (const m of this.fleet) {
        if (!m._flMoved || !m.root) continue;
        const p = m.root.position, R = (m._reach || 3) + t.spec.r + 0.3;
        if (Math.abs(p.x - t.x) > R || Math.abs(p.z - t.z) > R) continue;
        const n = this.circles(m);
        if (this.push(t, n)) {
          moved = true;
          if (t.k === 'pebble' && t.crush > 0.5) { const x = t.x, z = t.z, sc = t.s; this.crack(t, EMPTY); this.gravel(x, z, sc); break; }
        }
      }
      if (t.st !== 'out') { busy = true; continue; }
      const g=this.ground(t.x,t.z),wd=t.spec.floats?this.water(t.x,t.z):0;
      const support=t.k==='log' && t.model!=='stump'?supportLog(s,t,g):g;
      const rest=support-t.sink;
      if (t.k === 'tree' && g < t.plantG - 0.5 * Math.max(0.7, t.s)) {   // its ground dug out from under it: over it goes
        const d = 0.7, dx = this.ground(t.x - d, t.z) - this.ground(t.x + d, t.z), dz = this.ground(t.x, t.z - d) - this.ground(t.x, t.z + d);
        this.topple(t, dx, dz);
        busy = true;
        continue;
      }
      t.float = t.spec.floats && wd > t.spec.floatD+support-g;
      if (t.float) {
        const want = g + wd - t.spec.draft + Math.sin(this.time * 2 + t.x) * 0.012;
        t.y += (want - t.y) * Math.min(1, dt * 4); t.vy = 0;
        if (s.inside(t.x, t.z)) { t.x += s.sample(s.vx, t.x, t.z) * 0.6 * dt; t.z += s.sample(s.vz, t.x, t.z) * 0.6 * dt; }
        t.yaw += Math.sin(this.time * 0.4 + t.z) * dt * 0.2;
        moved = true;
      } else if (t.y > rest + 0.004 || t.vy > 0 || (stone && t.vy<0 && t.y>rest)) {
        t.vy -= 9.8 * dt; t.y += t.vy * dt;
        if (t.y <= rest) {
          if (t.vy < -1.6) {
            DUST_P.x = t.x; DUST_P.y = g + 0.05; DUST_P.z = t.z;
            this.particles.dust(DUST_P, t.spec.heavy ? 2 : 1);
            if (!this.touch(t.k === 'log' ? 'log' : 'rock', t.x, t.z, Math.min(1, -t.vy / 4))) this.sfx(t.k === 'log' ? 'thud' : 'tick', Math.min(1, -t.vy / 4));
          }
          t.y = rest; t.vy = 0;
        }
        moved = true;
      } else if (!stone && t.y < rest - 0.004) {
        t.y = rest;   // ground piled under it lifts it
        moved = true;
      } else if ((t.chk -= dt) <= 0) {
        t.chk = 0.5;
        if (Math.abs(g - (t.lastG ?? g)) > 0.01) moved = true;   // the ground under it changed (dug, flattened)
        t.lastG = g;
      }
      if (t.wob > 0) { t.wob = Math.max(0, t.wob - dt); moved = true; }
      if (moved) {
        t.x = clamp(t.x, MAP_X0 + 1, MAP_X1 - 1); t.z = clamp(t.z, MAP_Z0 + 1, MAP_Z1 - 1);
        this.place(t, false);
        busy = true;
      } else if (t.turning) { this.place(t, false); busy = true; }   // still easing round to lie on its slope
    }
    return busy;
  }

  // pushed out of a machine's circles (CIRC, n numbers): a log along its length (it turns as it is pushed off
  // centre), anything else as a disc. True if it moved.
  push(t, n) {
    let moved = false;
    t.crush = 0;
    if (t.k === 'log' && t.model !== 'stump') {
      const hl = t.spec.r * 0.92, lr = t.spec.h * 0.5, ax = Math.cos(t.yaw), az = -Math.sin(t.yaw);
      for (let j = 0; j < n; j += 3) {
        const cx = CIRC[j], cz = CIRC[j + 1], cr = CIRC[j + 2];
        const along = clamp((cx - t.x) * ax + (cz - t.z) * az, -hl, hl);
        const px = t.x + ax * along, pz = t.z + az * along, dx = px - cx, dz = pz - cz, d = Math.hypot(dx, dz), l = cr + lr;
        if (d >= l) continue;
        const ux = d > 1e-5 ? dx / d : 1, uz = d > 1e-5 ? dz / d : 0, pen = l - d;
        t.x += ux * pen; t.z += uz * pen;
        // a push off the middle turns it: the push across the log, times how far from the middle it lands
        const across = -ux * az + uz * ax;
        t.yaw -= clamp(along / hl * across * pen * 0.9, -0.08, 0.08);
        moved = true;
      }
    } else {
      const tr = t.spec.r * 0.62;
      for (let j = 0; j < n; j += 3) {
        const cx = CIRC[j], cz = CIRC[j + 1], l = CIRC[j + 2] + tr, dx = t.x - cx, dz = t.z - cz, d = Math.hypot(dx, dz);
        if (d >= l) continue;
        const ux = d > 1e-5 ? dx / d : 1, uz = d > 1e-5 ? dz / d : 0, pen = l - d;
        t.x += ux * pen; t.z += uz * pen; t.yaw += pen * 1.5;
        t.crush = Math.max(t.crush, pen / Math.max(0.05, tr));
        moved = true;
      }
      if(moved && ROCKS.has(t.k)){
        // A real horizontal push can roll a stone up a gentle slope.
        t.y=Math.max(t.y,Math.min(t.y+.035,this.ground(t.x,t.z)-t.sink));
      }
    }
    return moved;
  }

  // ---------------- sounds: quiet and soft (audio.js's own building blocks) ----------------
  // audio.js's own sound for a kind of touch (row 69, lane A), true if it sounded
  touch(kind, x, z, v) { const A = this.audio; return !!(A && A.touch && A.touch(kind, x, z, v)); }

  sfx(kind, v = 1) {
    const A = this.audio;
    if (!A || !A.ready || !A.ctx) return;
    const t = A.ctx.currentTime;
    if (t - (this.sound[kind] ?? -9) < (kind === 'rustle' || kind === 'tick' ? 0.3 : 0.2)) return;
    this.sound[kind] = t;
    v = clamp(v, 0.1, 1);
    try {
      switch (kind) {
        case 'creak': {   // wood leaning over: a low, slow, wobbly groan, very quiet
          const c = A.ctx, o = c.createOscillator(), lp = c.createBiquadFilter(), g = c.createGain(), l = c.createOscillator(), lg = c.createGain();
          o.type = 'sawtooth'; o.frequency.setValueAtTime(96, t); o.frequency.linearRampToValueAtTime(68, t + 1.1);
          lp.type = 'lowpass'; lp.frequency.value = 380; lp.Q.value = 3;
          l.frequency.value = 9; lg.gain.value = 5; l.connect(lg).connect(o.frequency);
          g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.02 * v, t + 0.25); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.2);
          o.connect(lp).connect(g).connect(A.master);
          o.start(t); l.start(t); o.stop(t + 1.25); l.stop(t + 1.25);
          break;
        }
        case 'rustle': A.burst(t, 0.5, 'bandpass', 2600, 0.022 * v, 0.7, 7); break;
        case 'whump': A.thump(t, 0.13 * v, 52); A.burst(t, 0.55, 'lowpass', 420, 0.045 * v, 0.6, 0); A.burst(t + 0.03, 0.4, 'bandpass', 2400, 0.018 * v, 0.8, 9); break;
        case 'thud': A.thump(t, 0.07 * v, 70); break;
        case 'tick': A.burst(t, 0.06, 'bandpass', 1600, 0.025 * v, 1.4, 0); break;
        case 'knock': if (A.hammerTap) A.hammerTap(0.55 * v); else A.thump(t, 0.08 * v, 110); break;
        case 'crack': A.thump(t, 0.08 * v, 92); A.burst(t, 0.09, 'bandpass', 1100, 0.045 * v, 1.6, 0); A.burst(t + 0.07, 0.05, 'highpass', 2800, 0.016 * v, 0.8, 0); A.burst(t + 0.12, 0.2, 'bandpass', 1500, 0.022 * v, 1.0, 0); break;
        case 'crunch': A.burst(t, 0.22, 'bandpass', 1800, 0.03 * v, 1.2, 0); A.burst(t + 0.08, 0.16, 'bandpass', 1200, 0.022 * v, 1.2, 0); break;
        case 'pop': A.thump(t, 0.07 * v, 120); A.burst(t, 0.3, 'lowpass', 600, 0.035 * v, 0.7, 0); break;
        default: break;
      }
    } catch (e) { /* a sound is never worth an error */ }
  }

  // ---------------- the world as new (the grown-ups' smooth button) ----------------
  reset() {
    for (const t of this.toys) { t.st = 'gone'; this.pools[t.model].remove(t); }
    this.toys.length = 0; this.ver++;
    for (const e of this.stumps) this.pools.stump.remove(e);
    this.stumps.length = 0;
    for (const f of this.falls) { f.mesh.visible = false; this.group.remove(f.mesh); (this.spare[f.kind] || (this.spare[f.kind] = [])).push(f.mesh); }
    this.falls.length = 0;
    for (const m of this.fleet) if (m._fell) m._fell.x = 1e9;   // what is round each machine is looked up again
  }

  stats() {
    return { ...this.counts, toys: this.toys.length, stumps: this.stumps.length, falling: this.falls.length, near: this.near.length,
      draws: Object.values(this.pools).filter((p) => p.mesh.visible).length + this.falls.length };
  }
}
