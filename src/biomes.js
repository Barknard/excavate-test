// The Nature Preserve's land, made from a seed (a new random one every visit, see preserve.js): heights, the rock under the loose
// ground, the kind of ground on top and under it, wetness, how packed it is, and where the water lies. chunks.js asks
// this for every coarse lattice point and cell once at the start; flora.js and the animals ask it where things grow.
//
// Layout (north is -z, east is +x), round the gravel yard in the middle:
//   north: a mountain range: three tall rocky peaks (bare rock faces, snowy tops) standing on a broad snowfield with a
//          clear snow line round it, and a gravel scree apron below that down to the meadow
//   north east: red rock canyon (flat topped mesas with sheer walls, a rubble floor the track runs along)
//   east: desert dunes        south east: lake with a sandy beach        south: swamp (mud and puddles)
//   south west: jungle        west: forest        round the yard: meadow
//   a river from a spring at the mountain's foot: no set course. Each seed puts the spring somewhere new, and a quick
//   erosion pass (see makeRiver) lets its water find its own way down to the lake (or off the map's edge), carving
//   its channel as it goes. Every area (where it lies, its size, the mountain's peaks, the lake) moves with the seed.
// Dirt tracks run from the yard out to every area, with a gentle slope all the way and shallow fords where they cross
// the river. The lake and the swamp's puddles sit at one level, WATER_LEVEL; the river's surface runs down from its
// spring to that level (sample() gives each spot's water surface, out.ws, so the drawn water outside the sim window
// and the real sim water inside it always meet).
//
// Kinds of ground are indices into GROUND in sim.js: 0 sand, 1 soil, 2 gravel, 3 clay, 4 snow, 5 mud, 6 rock,
// 7 red rock, 8 grass.

import { GROUND, KIND, GRADES, depositShape } from './materials.js';

export const G = { SAND: 0, SOIL: 1, GRAVEL: 2, CLAY: 3, SNOW: 4, MUD: 5, ROCK: 6, RED: 7, GRASS: 8, GREYCLAY: 10 };
export const WATER_LEVEL = 2.95;      // the lake, the river, the pond and the puddles (the yard is at 3.5)
const L = WATER_LEVEL;

// ---------------- noise ----------------
function hash2(i, j, s) {
  let x = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(s, 1442695041)) | 0;
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}
export { hash2 };
export function vnoise(x, z, s) {
  const i = Math.floor(x), j = Math.floor(z);
  let fx = x - i, fz = z - j;
  fx = fx * fx * (3 - 2 * fx); fz = fz * fz * (3 - 2 * fz);
  const a = hash2(i, j, s), b = hash2(i + 1, j, s), c = hash2(i, j + 1, s), d = hash2(i + 1, j + 1, s);
  return (a + (b - a) * fx) * (1 - fz) + (c + (d - c) * fx) * fz;   // 0..1
}
export function fbm(x, z, s) { return vnoise(x, z, s) * 0.6 + vnoise(x * 2.03, z * 2.03, s + 17) * 0.28 + vnoise(x * 4.1, z * 4.1, s + 29) * 0.12; }
export const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
// each part of the world draws its own numbers from the map's seed and its own name (the mountain, the lake, the
// spring...), so one seed always makes the same world and a new seed moves every part of it
export function subSeed(seed, name) {
  let x = (seed | 0) ^ 0x2545f491;
  for (let i = 0; i < name.length; i++) x = Math.imul(x ^ name.charCodeAt(i), 0x01000193);
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b); x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  return (x ^ (x >>> 16)) >>> 1;
}
// a stream of numbers 0..1 for one part of the world
export function rng(seed, name) {
  let a = subSeed(seed, name) || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;

// ---------------- the areas ----------------
// Climate-coherent arrangement along Temperature T(x,z), Moisture M(x,z), and Relief E(x,z) gradients:
//   - Altitudinal chain (center -> W/NW -> N-NW): Meadow -> Forest -> Alpine Scree -> Mountain Rock -> Alpine Snow
//   - Aridity / Rain-Shadow chain (center -> E/NE): Meadow -> Dry Scrub -> Red Clay Badlands -> Red-Rock Canyon -> Desert Dunes
//   - Hydrological chain (center -> S/SE & SW): Meadow -> Damp Grey-Clay Lowland -> Marsh/Swamp -> Beach -> Lake (and humid Forest -> Jungle in SW)
export const BIOMES = [
  { name: 'meadow' },                                   // temperate Piedmont heart round the yard
  { name: 'forest', x: -58, z: -14, r: 42 },             // cool-temperate moist woodland (W-NW foothills)
  { name: 'jungle', x: -62, z: 54, r: 34 },              // warm humid tropical forest (SW, far from snow)
  { name: 'mountain', x: -22, z: -57, r: 42 },           // cold elevated alpine range (N-NW)
  { name: 'canyon', x: 62, z: -38, r: 34 },              // warm-dry rain-shadow mesas (NE)
  { name: 'desert', x: 74, z: 14, r: 32 },               // hot parched dunes in eastern rain shadow (E)
  { name: 'beach', x: 44, z: 68, r: 28 },                // warm sandy lake shore (SE)
  { name: 'swamp', x: -12, z: 68, r: 25 },               // warm-temperate inundated wetland (S, far from desert)
];
export const B = { MEADOW: 0, FOREST: 1, JUNGLE: 2, MOUNTAIN: 3, CANYON: 4, DESERT: 5, BEACH: 6, SWAMP: 7 };
const NB = BIOMES.length;

const LAKE = { x: 46, z: 68, rx: 22, rz: 15, depth: 1.3 };
const VALLEY = 2.6;   // the water's valleys reach up this far above the water, no higher (the mountain stays whole)
// The river (makeRiver): its spring at the mountain's foot pours SPRING_Q (in the sim's own measure: cells x depth a
// paced second; the sim pours this into the window, see sim.js stepSprings) into a little pool, and the water finds its
// own way down from there.
export const SPRING_Q = 100;   // (40 until Dec 15, then 50: Eddie asked for about 25% more flow; doubled Dec 16 so a dam fills in a minute or two)
const SPRING = { r: 3.2, depth: 0.45, up: [1.3, 2.3] };   // the pool, and how high above the yard the spring may rise
const RIVER_HW = [1.6, 2.3];  // the river's half width: narrow where it runs steep, wider where it is slow
const RIVER_D = [0.18, 0.28];  // its depth in the middle: shallow where steep, deeper where slow
const LEVEE = 4;              // beside the channel the banks stand at least a little above the river's water
const ROUTE = 2;              // the coarse grid the water finds its way over (world units)
// the river's bed and its spring's pool are cobbles on rock a little way down (the stream has long washed the fine stuff
// out): the live water (sim.js) still cuts its banks and carves wherever it is let loose, but its own bed only this far
// down, so the spring never digs itself a pit and the river never saws a canyon in an afternoon
const BED_ARMOUR = 0.3;
const BANK_GREEN = 6;         // the grass this far past the river's damp bank (and the lake's beach) is kept damp and lush
const ERODE_K = 6, ERODE_T = 160, ERODE_DEP = 0.5;   // the erosion pass: rate, steps, share of the load dropped in hollows

// The mountain range (heights above the yard). A broad snowfield (an oval, wider east to west) rises gently from the
// meadow, so machines can drive up onto it, and out of it stand three steep peaks with ridges running down them, the
// middle one the tallest. The snowfield is all snow above SNOW_UP (a clean line that only wobbles a little), with a
// gravel scree band just below it; the peaks are bare rock where steep, with snow caps above CAP_UP.
const MT = { x: -22, z: -56, sx: 1.3, rim: 34, mid: 14, apron: 4.4, top: 2.6 };
const PEAKS = [
  { x: -22, z: -63, sx: 1.15, r: 12.0, h: 30, k: 0.3 },   // the big one in the middle
  { x: -44, z: -60, sx: 1.1, r: 8.5, h: 18, k: 4.1 },     // west
  { x: -1, z: -62, sx: 1.1, r: 9.0, h: 21, k: 7.7 },      // east
];
const SNOW_UP = 3.4;   // the snow line, above the yard
const SCREE = 1.2;     // the gravel scree band just under the snow line
const CAP_UP = 18;     // above this even the steep rock wears snow (the peaks' caps)

// the dirt tracks, from inside the yard out to each area (the last point is a flat turning pad)
const TRACK_KEYS = [
  { to: 'mountain', pts: [[0, -16], [-4, -26], [-12, -34], [-18, -38]] },
  { to: 'canyon', pts: [[15, -13], [28, -22], [42, -30], [54, -36], [62, -42]] },
  { to: 'desert', pts: [[16, 2], [34, 5], [50, 9], [64, 12]] },
  { to: 'beach', pts: [[15, 15], [24, 28], [32, 42], [36, 50]] },
  { to: 'swamp', pts: [[-2, 16], [-5, 32], [-8, 48], [-10, 60]] },
  { to: 'jungle', pts: [[-15, 15], [-28, 26], [-42, 38], [-54, 48]] },
  { to: 'forest', pts: [[-16, -2], [-32, -6], [-46, -10], [-58, -12]] },
];
// Bank centres and face directions are shared by both maps, structures,
// terrain, dispatch and the material finder. Only bulk stock goes in bays.
// Outside the vehicle lanes, with a cross aisle halfway down each bank.
export const BANKS=[
  {x:-57,z:-21.8,dx:1,dz:0,keys:['sand','soil','gravel','rock']},
  {x:-57,z:21.8,dx:1,dz:0,keys:['peat','silt','grey clay','clay']},
  {x:57,z:-21.8,dx:-1,dz:0,keys:['mud','coarse sand','road base','crushed stone']},
  {x:57,z:21.8,dx:-1,dz:0,keys:['asphalt','cobbles','red rock','rubble']}
];
export const PILES=BANKS.flatMap(({x,z,dx,dz,keys},bank)=>keys.map((name,i)=>{
  const u=(i-(keys.length-1)/2)*10;
  return {kind:KIND[name.replaceAll(' ','')],name,x:x+dz*u,z:z-dx*u,r:5,dx,dz,bank};
}));
export function pileRecipes(seed){
  return PILES.map(p=>{
    const slope=Math.tan(GROUND[p.kind].loose[0]*Math.PI/180)*PILE_STEEP;
    const key=seed+5549+97*p.kind,grade=GRADES[p.kind];
    const form=depositShape(p.kind,GROUND[p.kind].delivery.moisture);
    return {...p,form,slope,top:slope*p.r*.86,key,shoulder:(vnoise(1,2,key)-.5)*1.86,
      lean:(vnoise(6,11,key)-.5)*.44,split:.36+grade.spread*1.26,relief:grade.relief};
  });
}
export function inBank(x,z,margin=0){
  return BANKS.some(b=>Math.abs((x-b.x)*b.dx+(z-b.z)*b.dz)<=5+margin &&
    Math.abs((x-b.x)*b.dz-(z-b.z)*b.dx)<=b.keys.length*5+margin);
}
export function binWall(x,z){
  for(const bank of BANKS){
    const {dx,dz}=bank,u=(x-bank.x)*dz-(z-bank.z)*dx,v=(x-bank.x)*dx+(z-bank.z)*dz;
    const half=bank.keys.length*5;
    if(v>=-5.25&&v<5&&Math.abs(u)<half+.25&&
      (v< -4.75||Math.abs(u+half-10*Math.round((u+half)/10))<.25))return true;
  }
  return false;
}
// Seed a bay only on first generation. Saved edits always win on re-entry.
export function seedYard(A,n,o,x0,z0,width,dx,piles,base){
  const floor=A.rock||A.binBase, out={};
  for(const bank of BANKS){
    const hz=bank.keys.length*5+.5, rx=bank.dx?5.5:hz,rz=bank.dx?hz:5.5;
    const i0=Math.max(0,Math.floor((bank.x-rx-x0)/dx)),i1=Math.min(width,Math.ceil((bank.x+rx-x0)/dx));
    const j0=Math.max(0,Math.floor((bank.z-rz-z0)/dx)),j1=Math.min(width,Math.ceil((bank.z+rz-z0)/dx));
    for(let j=j0;j<j1;j++)for(let i=i0;i<i1;i++){
      const x=x0+(i+.5)*dx,z=z0+(j+.5)*dx,k=o+j*n+i;
      const wall=binWall(x,z),heap=stockAt(piles,x,z,out),p=heap.p;
      const g=wall?KIND.concrete:p?.kind??KIND.gravel;
      A.h[k]=base+(wall?3.21:heap.h);
      if(floor)floor[k]=wall?A.h[k]:base;
      A.mat[k]=g;A.under[k]=wall?g:KIND.gravel;
      A.top[k]=wall||g===KIND.gravel?0:heap.h;A.pack[k]=wall?255:p?20:190;
      A.m[k]=p&&!wall?GROUND[g].delivery.moisture:0;
      A.w[k]=0;if(A.shore)A.shore[k]=0;
    }
  }
}
function stockAt(piles,x,z,out){
    for (const p of piles) {
      const dx=((x-p.x)*p.dz-(z-p.z)*p.dx)/1.82, dz=((x-p.x)*p.dx+(z-p.z)*p.dz+1.55)/1.36;
      if(Math.abs(dx)>=2.48 || dz<=-2.49 || dz>=2.5)continue;
      // Two overlapping drops in each bay, biased to different sides.
      const a=dx-p.shoulder-p.lean*dz,b=dz+.81;
      const crown=1.77-.15*a*a-.17*b*b;
      const second=1.5-.25*(a+1.65*p.split)**2-.28*(b-1.04)**2;
      const rough=fbm(dx*1.15,dz*1.15,p.key)-.5;
      const face=p.slope*(2.46-dz)*(1+.16*rough)-.065*(dx+p.lean)**2;
      const {block,lobes,width,soft}=p.form;
      const broken=vnoise(dx*2.37,dz*2.37,p.key+37)-.5;
      const rim=Math.max(0,1-Math.abs(dx)*.4);
      const bench=1.54-.43*Math.max(Math.abs(a),Math.abs(b)*.72);
      const peak=Math.max(crown,second)*(1-block)+block*bench;
      const shoulder=.54*rim*Math.max(0,1-Math.abs(dz+.4+p.lean));
      const section=peak*(1.16-.22*width)+shoulder*lobes+rough*(.13+6*p.relief)+broken*lobes*.48;
      out.h=1.35*Math.max(0,Math.min(2.12,section*(1-soft*.21)+.19,face));
      if(!out.h)continue;
      out.p = p;
      return out;
    }
    out.h=0; out.p = null;
    return out;
  }

const PILE_STEEP = 0.88;   // its sides' slope, of its kind's loose (dry) angle's
const TRACK_HW = 2.6, TRACK_FADE = 4.2, PAD_R = 5.5, MAX_GRADE = 0.13;
// the eight neighbours on a grid, and how far each is
const DI8 = [1, -1, 0, 0, 1, 1, -1, -1], DJ8 = [0, 0, 1, -1, 1, -1, 1, -1], DL8 = [1, 1, 1, 1, Math.SQRT2, Math.SQRT2, Math.SQRT2, Math.SQRT2];

// a Catmull-Rom curve through key points, sampled about every `step` units
function curve(keys, step) {
  const out = [];
  for (let k = 0; k < keys.length - 1; k++) {
    const p0 = keys[Math.max(0, k - 1)], p1 = keys[k], p2 = keys[k + 1], p3 = keys[Math.min(keys.length - 1, k + 2)];
    const n = Math.max(1, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / step));
    for (let s = 0; s < n; s++) {
      const t = s / n, t2 = t * t, t3 = t2 * t;
      const f = (a, b, c, d) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (3 * b - a - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push(keys[keys.length - 1].slice());
  return out;
}

// a polyline with a bounding box, for distance queries: { pts, box: [x0, z0, x1, z1], len: [length at each point] }
function line(pts, pad) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  const len = [0];
  for (let k = 0; k < pts.length; k++) {
    const [x, z] = pts[k];
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
    if (k) len.push(len[k - 1] + Math.hypot(x - pts[k - 1][0], z - pts[k - 1][1]));
  }
  return { pts, box: [x0 - pad, z0 - pad, x1 + pad, z1 + pad], len, pad };
}
// distance from (x, z) to a polyline and how far along it the nearest point is: [d, s]
function nearest(L_, x, z, out) {
  const b = L_.box;
  if (x < b[0] || x > b[2] || z < b[1] || z > b[3]) { out[0] = 1e9; out[1] = 0; return out; }
  const P = L_.pts, gr = L_.grid;
  let bd = 1e18, bs = 0, list = null, nk = P.length - 1;
  if (gr) {   // only the stretches near this spot's bucket (see bucket)
    list = gr.cells[Math.min(gr.nz - 1, ((z - gr.z0) / gr.s) | 0) * gr.nx + Math.min(gr.nx - 1, ((x - gr.x0) / gr.s) | 0)];
    if (!list) { out[0] = 1e9; out[1] = 0; return out; }
    nk = list.length;
  }
  for (let q = 0; q < nk; q++) {
    const k = list ? list[q] : q;
    const ax = P[k][0], az = P[k][1], dx = P[k + 1][0] - ax, dz = P[k + 1][1] - az;
    const l2 = dx * dx + dz * dz;
    let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = ax + dx * t - x, ez = az + dz * t - z, d2 = ex * ex + ez * ez;
    if (d2 < bd) { bd = d2; bs = L_.len[k] + t * Math.sqrt(l2); }
  }
  out[0] = Math.sqrt(bd); out[1] = bs;
  return out;
}
// a long line's stretches sorted into square buckets (side `size`), each holding every stretch that comes within the
// line's reach (its box pad) of it, so nearest() looks at a few stretches instead of all of them
function bucket(L_, size) {
  const b = L_.box, nx = Math.max(1, Math.ceil((b[2] - b[0]) / size)), nz = Math.max(1, Math.ceil((b[3] - b[1]) / size));
  const pad = L_.pad, P = L_.pts, cells = new Array(nx * nz).fill(null);
  for (let k = 0; k < P.length - 1; k++) {
    const i0 = Math.max(0, Math.floor((Math.min(P[k][0], P[k + 1][0]) - pad - b[0]) / size)), i1 = Math.min(nx - 1, Math.floor((Math.max(P[k][0], P[k + 1][0]) + pad - b[0]) / size));
    const j0 = Math.max(0, Math.floor((Math.min(P[k][1], P[k + 1][1]) - pad - b[1]) / size)), j1 = Math.min(nz - 1, Math.floor((Math.max(P[k][1], P[k + 1][1]) + pad - b[1]) / size));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) (cells[j * nx + i] ||= []).push(k);
  }
  L_.grid = { x0: b[0], z0: b[1], s: size, nx, nz, cells: cells.map((c) => (c ? Int32Array.from(c) : null)) };
  return L_;
}
// a point every unit along a polyline (its first and last points kept)
function resample(path) {
  const P = [path[0].slice()];
  let carry = 0;
  for (let k = 0; k + 1 < path.length; k++) {
    const [ax, az] = path[k], dx = path[k + 1][0] - ax, dz = path[k + 1][1] - az, l = Math.hypot(dx, dz);
    let t = 1 - carry;
    for (; t <= l; t += 1) P.push([ax + dx * t / l, az + dz * t / l]);
    carry = l - (t - 1);
  }
  const e = path[path.length - 1], q = P[P.length - 1];
  if (Math.hypot(e[0] - q[0], e[1] - q[1]) > 0.3) P.push(e.slice());
  return P;
}
// a small binary heap of indices, lowest key first (the river's priority flood)
class Heap {
  constructor(n, key) { this.a = new Int32Array(n); this.n = 0; this.key = key; }
  push(v) {
    const a = this.a, k = this.key;
    let i = this.n++;
    while (i > 0) { const p = (i - 1) >> 1; if (k[a[p]] <= k[v]) break; a[i] = a[p]; i = p; }
    a[i] = v;
  }
  pop() {
    const a = this.a, k = this.key, top = a[0], v = a[--this.n], n = this.n;
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= n) break;
      if (c + 1 < n && k[a[c + 1]] < k[a[c]]) c++;
      if (k[a[c]] >= k[v]) break;
      a[i] = a[c]; i = c;
    }
    if (n > 0) a[i] = v;
    return top;
  }
}

export class World {
  // m: { x0, x1, z0, z1 } the map, base: the yard's ground level, yard: the yard's half size
  constructor(seed, m, base, yard, wild=false) {
    this.wild=wild;
    this.seed = seed; this.map = m; this.base = base; this.yard = yard;
    this.water = L;
    this._n = [0, 0];
    this._pile = { h: 0, p: null };
    this._w = new Float64Array(NB);
    this._rv = { d: 1e9, ws: L, hw: 2, dep: 0.2 };
    this._cl = { E: 0, T: 0.5, M: 0.5 };
    this._clX = NaN; this._clZ = NaN;
    this.units = 1;
    this.layout();
    // the tracks: first as lines only (the river finds its way round them, and the canyon's mesas keep clear of them
    // while it does), then each with a height profile along it: the land's own height (without the mesas), smoothed
    // and kept to a gentle grade, starting level with the yard and ending on a flat pad
    const lines = this.trackKeys.map((t) => {
      const L_ = line(curve(t.pts, 1), TRACK_HW + TRACK_FADE + PAD_R + 2);
      L_.to = t.to;
      L_.end = t.pts[t.pts.length - 1];
      return L_;
    });
    this.tracks = lines;
    // The highland preset has no channel geometry or routing graph.
    this.river = wild ? {...line([],0),spring:{x:1e8,z:1e8,r:0,depth:0,ws:L}} : this.makeRiver();
    this.tracks = undefined;
    this._clX = NaN; this._clZ = NaN;   // invalidate climate cache once river riparian field exists
    for (const L_ of lines) {
      const P = L_.pts, n = P.length, raw = new Float64Array(n);
      for (let k = 0; k < n; k++) raw[k] = this.land(P[k][0], P[k][1]);
      const prof = new Float64Array(n);
      for (let k = 0; k < n; k++) {
        let s = 0, c = 0;
        for (let q = Math.max(0, k - 7); q <= Math.min(n - 1, k + 7); q++) { s += raw[q]; c++; }
        prof[k] = s / c;
      }
      // the first few points are in the yard: level with it
      for (let k = 0; k < n; k++) if (this.yardDist(P[k][0], P[k][1]) < yard) prof[k] = base;
      // no ford is dug deeper than the river's shallow crossing: the track dips no lower than the water near the river
      for (let k = 0; k < n; k++) {
        const rv = this.riverAt(P[k][0], P[k][1]);
        if (rv.d < rv.hw + 3) prof[k] = Math.max(prof[k], rv.ws + 0.05);
      }
      for (let pass = 0; pass < 2; pass++) {
        for (let k = 1; k < n; k++) prof[k] = clamp(prof[k], prof[k - 1] - MAX_GRADE, prof[k - 1] + MAX_GRADE);
        for (let k = n - 2; k >= 0; k--) prof[k] = clamp(prof[k], prof[k + 1] - MAX_GRADE, prof[k + 1] + MAX_GRADE);
        for (let k = 0; k < n; k++) if (this.yardDist(P[k][0], P[k][1]) < yard) prof[k] = base;
      }
      L_.prof = prof;
    }
    this.tracks = lines;
    // the areas for the animals and the plants: each biome's middle and reach (the meadow: round the yard)
    this.areas = this.biomes.map((b, q) => (q === 0 ? { kind: 'meadow', x: 0, z: 0, r: 34 } : { kind: b.name, x: b.x, z: b.z, r: b.r }));
    // the yard's stockpiles (row 62): each with its sides' slope and its peak's height above the yard
    this.piles=pileRecipes(this.seed);
  }

  // Where everything lies for this seed: each area a little off its usual spot (BIOMES) and a little bigger or smaller,
  // the lake moved and reshaped, the mountain range moved with its peaks each moved, taller or lower, wider or
  // narrower, and the tracks bent to reach them. Each part draws from its own stream of the seed (rng).
  layout() {
    const s = this.seed;
    this.biomes = BIOMES.map((b) => {
      if (b.x === undefined) return { ...b };
      const r = rng(s, 'area ' + b.name);
      return { ...b, x: b.x + (r() - 0.5) * 12, z: b.z + (r() - 0.5) * 12, r: b.r * (0.9 + r() * 0.2) };
    });
    const rl = rng(s, 'lake');
    this.lake = { x: LAKE.x + (rl() - 0.5) * 12, z: LAKE.z + (rl() - 0.5) * 8, rx: LAKE.rx * (0.85 + rl() * 0.25), rz: LAKE.rz * (0.85 + rl() * 0.2), depth: LAKE.depth, k1: 1 + (rl() - 0.5) * 4, k2: 2 + (rl() - 0.5) * 4 };
    const beach = this.biomes[B.BEACH];
    beach.x = BIOMES[B.BEACH].x + this.lake.x - LAKE.x; beach.z = BIOMES[B.BEACH].z + this.lake.z - LAKE.z;   // it lies by the lake
    const rm = rng(s, 'mountain'), mdx = (rm() - 0.5) * 8, mdz = (rm() - 0.5) * 6;
    this.mt = { ...MT, x: MT.x + mdx, z: MT.z + mdz };
    this.peaks = PEAKS.map((P) => ({ ...P, x: P.x + mdx + (rm() - 0.5) * 8, z: P.z + mdz + (rm() - 0.5) * 5, h: P.h * (0.85 + rm() * 0.3), r: P.r * (0.9 + rm() * 0.2), k: P.k + rm() * 10 }));
    const mtn = this.biomes[B.MOUNTAIN];
    mtn.x = BIOMES[B.MOUNTAIN].x + mdx; mtn.z = BIOMES[B.MOUNTAIN].z + mdz;   // the area follows its range
    // each track's points move with the area it runs to, the more the further out they are (the start stays in the yard)
    this.trackKeys = TRACK_KEYS.map((t) => {
      const q = BIOMES.findIndex((b) => b.name === t.to), dx = this.biomes[q].x - BIOMES[q].x, dz = this.biomes[q].z - BIOMES[q].z;
      const n = t.pts.length;
      return { to: t.to, pts: t.pts.map(([x, z], k) => [x + dx * k / (n - 1), z + dz * k / (n - 1)]) };
    });
  }

  // Organic super-ellipse distance from the yard center (p = 4.5 squircle: keeps parked fleet at ±14 and stockpiles
  // dead level inside, while domain-warped fBM feathers the outer apron organically into tracks & meadow).
  yardDist(x, z) {
    const ax = Math.abs(x), az = Math.abs(z);
    const p = 4.5;
    const r = Math.pow(Math.pow(ax, p) + Math.pow(az, p), 1 / p);
    const outer = smooth((r - (this.yard - 2.5)) / 4.5);
    if (outer <= 0) return r;
    const n = (fbm(x / 9, z / 9, this.seed + 503) - 0.5) * 2.8 + (vnoise(x / 3.2, z / 3.2, this.seed + 509) - 0.5) * 1.1;
    return r + n * outer;
  }

  // Smooth yard flattening weight: 1 inside the core yard, 0 outside the organic apron.
  yardMask(x, z) {
    return 1 - smooth((this.yardDist(x, z) - this.yard) / 6);
  }

  // Analytical mountain relief estimate above base (without mutating this._peak), used by climate(x, z).
  mountainRelief(x, z) {
    const MT_ = this.mt;
    const d = Math.hypot((x - MT_.x) / MT_.sx, z - MT_.z);
    if (d >= MT_.rim + 10) return 0;
    const a = smooth((MT_.rim - d) / (MT_.rim - MT_.mid));
    let h = MT_.apron * a + MT_.top * smooth((MT_.mid - d) / 10);
    let pk = 0;
    for (const P of this.peaks) {
      const dx = (x - P.x) / P.sx, dz = z - P.z, r = Math.hypot(dx, dz) + 1e-6;
      const t = 1 - r / (P.r * 1.05);
      if (t > 0) {
        const v = P.h * Math.pow(t, 1.2);
        if (v > pk) pk = v;
      }
    }
    return h + pk;
  }

  // Continuous Whittaker environmental fields at (x, z):
  //   E: macro relief relative to yard base (metres)
  //   T: temperature 0..1 (0 = freezing alpine .. 1 = hot arid/tropical)
  //   M: moisture 0..1 (0 = parched desert .. 1 = inundated wetland/lake)
  climate(x, z, out = this._cl) {
    if (x === this._clX && z === this._clZ) {
      if (out !== this._cl) { out.E = this._cl.E; out.T = this._cl.T; out.M = this._cl.M; }
      return out;
    }
    const s = this.seed, m = this.map;
    const wx = x + (vnoise(x / 31, z / 31, s + 97) - 0.5) * 14;
    const wz = z + (vnoise(x / 31, z / 31, s + 99) - 0.5) * 14;
    const zn = clamp((wz - m.z0) / (m.z1 - m.z0), 0, 1);

    // 1. Macro relief E(x, z)
    const mtE = this.mountainRelief(x, z);
    const ld = this.lakeAt(x, z);
    const swB = this.biomes[B.SWAMP];
    const swEnv = smooth((z - (swB.z - 36)) / 32) * (1 - smooth((Math.hypot(x - swB.x, z - swB.z) - 8) / 30));
    const cnyB = this.biomes[B.CANYON];
    const cnyEnv = 1 - smooth((Math.hypot(x - cnyB.x, z - cnyB.z) / cnyB.r - 0.45) / 0.6);
    const lakeDip = ld < 1.15 ? -this.lake.depth * (1 - smooth(ld / 1.15)) : 0;
    const baseRelief = (fbm(x / 26, z / 26, s + 3) - 0.5) * 0.7;
    const E = mtE + baseRelief + cnyEnv * 0.35 + lakeDip + swEnv * (L - this.base + 0.15);

    // 2. Temperature T(x, z): North-to-South gradient + eastern arid warmth + SW tropical warmth + lapse cooling
    const tMacro = lerp(0.24, 0.78, smooth(zn * 1.05))
      + 0.28 * smooth((wx + 4) / 68)
      + 0.11 * smooth((wz - 18) / 45) * smooth((-12 - wx) / 52)
      - 0.08 * swEnv
      - 0.06 * (1 - smooth((ld - 0.7) / 0.8));
    const tWarp = (fbm(wx / 32, wz / 32, s + 101) - 0.5) * 0.10;
    const lapse = 0.048 * Math.max(0, mtE - 0.35);
    const T = clamp(tMacro + tWarp - lapse, 0, 1);

    // 3. Moisture M(x, z): West-to-East precipitation gradient - mountain rain shadow + jungle humidity + riparian
    const mMacro = lerp(0.68, 0.24, smooth((wx + 32) / 110))
      + 0.16 * smooth((wz - 10) / 45) * smooth((-10 - wx) / 50);
    const rsX = smooth((wx - (this.mt.x + 24)) / 44);
    const rsZ = 1 - smooth((wz - 22) / 36);
    const rainShadow = -0.14 * rsX * rsZ;
    const mWarp = (fbm(wx / 28, wz / 28, s + 107) - 0.5) * 0.11;
    let mRip = 0.58 * (1 - smooth((ld - 0.85) / 0.85)) + 0.42 * swEnv;
    if (this.river) {
      const dr = this.riverAt(x, z).d;
      mRip = Math.max(mRip, 0.42 * (1 - smooth((dr - 1.5) / 10)));
    }
    const M = clamp(mMacro + rainShadow + mWarp + mRip, 0, 1);

    this._cl.E = E; this._cl.T = T; this._cl.M = M;
    this._clX = x; this._clZ = z;
    if (out !== this._cl) { out.E = E; out.T = T; out.M = M; }
    return out;
  }

  // Distance from (x, z) to the nearest track centerline or turning pad.
  trackDist(x, z) {
    if (!this.tracks) return 1e9;
    let trD = 1e9;
    for (const T of this.tracks) {
      nearest(T, x, z, this._n); this._n[0] *= this.units;
      let d = this._n[0];
      const dp = this.units * Math.hypot(x - T.end[0], z - T.end[1]);
      if (dp < PAD_R + TRACK_FADE && dp - PAD_R + TRACK_HW < d) d = Math.max(0, dp - PAD_R + TRACK_HW);
      if (d < trD) trD = d;
    }
    return trD;
  }

  // Continuous winter snow probability 0..1 from temperature T(x, z), snow-drift noise, slope fade, organic
  // super-ellipse yard apron, and feathered track clearing (replaces boolean NO_SNOW & square yard wall).
  snowProb(x, z, slope = 0, trackDist = undefined) {
    const s = this.seed;
    const cl = this.climate(x, z);
    const drift = (fbm(x / 10, z / 10, s + 521) - 0.5) * 0.09 + (vnoise(x / 3.2, z / 3.2, s + 523) - 0.5) * 0.04;
    const tTerm = smooth(((1 - cl.T) + drift - 0.375) / 0.18);
    if (tTerm <= 0) return 0;
    const slopeFade = smooth((slope - 0.44) / 0.22);
    if (slopeFade >= 1) return 0;
    const yd = this.yardDist(x*this.units, z*this.units);
    const yardWob = (vnoise(x / 3.5, z / 3.5, s + 529) - 0.5) * 2.2;
    const yardClear = smooth((yd - (this.yard + 0.6 + yardWob)) / 3.6);
    if (yardClear <= 0) return 0;
    const trD = trackDist !== undefined ? trackDist : this.trackDist(x, z);
    const trWob = (vnoise(x / 3.5, z / 3.5, s + 533) - 0.5) * 1.4;
    const trackClear = smooth((trD - (TRACK_HW + 0.5 + trWob)) / 2.0);
    return clamp(tTerm * (1 - slopeFade) * yardClear * trackClear, 0, 1);
  }

  // The river: no set course. Its spring rises somewhere on the mountain's apron (a new spot and height every seed)
  // and its water finds its own way down and carves its own channel, in a quick pass at the start:
  //   1. the land on a coarse grid (ROUTE units), with soft and hard patches (the water wanders round the hard ones),
  //      the yard walled off and every track a low bump to cross (so the water crosses them but never runs along one)
  //   2. the way down: a priority flood in from every way out (the lake, the map's edge) gives each spot of the grid
  //      the neighbour its water runs on to, filling any hollow it meets up to its lip, and so how much ground drains
  //      through each spot (the flow grows downstream as the land around drains into the river)
  //   3. the spring's water follows that way down to the lake (or off the map's edge), smoothed into a curve
  //   4. the channel: worn along its course by the water (transport-limited stream power: the water takes ground from
  //      the rises and drops it in the hollows, the more the more water runs there), so it cuts down through the rises
  //      in its way and settles to a fall that is steep by the spring and gentle where more water runs, then is kept
  //      at least a little below its banks and never rising downstream
  // Returns the course as a line (see line) with, every point along it (one unit apart), the water's surface (ws),
  // the depth in the middle (dep) and the half width (hw); the spring with its pool; and where it ends (lake: true
  // when it runs into the lake, else off the map's edge).
  makeRiver() {
    const s = this.seed, m = this.map, base = this.base, yard = this.yard, G = ROUTE;
    const nx = Math.floor((m.x1 - m.x0) / G) + 1, nz = Math.floor((m.z1 - m.z0) / G) + 1, N = nx * nz;
    const e = new Float32Array(N), way = new Uint8Array(N), hard = new Float32Array(N), rs = subSeed(s, 'river ground');
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const x = m.x0 + i * G, z = m.z0 + j * G, k = j * nx + i;
      let v = this.land(x, z) + (fbm(x / 9, z / 9, rs) - 0.5) * 0.6;
      // the yard stays dry: walled off, with the ground round it leaning gently away (so the water keeps its distance
      // without running along the wall)
      const yd = this.yardDist(x, z) - yard;
      if (yd < 10) v += 60; else if (yd < 30) v += (30 - yd) * 0.03;
      if (this.trackNear(x, z, 1) > 0.5) v += 0.35;
      e[k] = v;
      hard[k] = 0.15 + 2 * vnoise(x / 6, z / 6, rs + 3) ** 2;
      if (this.lakeAt(x, z) < 0.9) way[k] = 1;
      else if (i === 0 || j === 0 || i === nx - 1 || j === nz - 1) way[k] = 2;
    }
    // 2. the priority flood: from the ways out (the lake lowest of all), always on from the lowest spot reached so far
    const F = new Float32Array(N), to = new Int32Array(N).fill(-1), order = new Int32Array(N), heap = new Heap(N, F);
    for (let k = 0; k < N; k++) if (way[k]) { F[k] = way[k] === 1 ? L - 1 : e[k]; to[k] = k; heap.push(k); }
    let no = 0;
    while (heap.n) {
      const c = heap.pop(), ci = c % nx, cj = (c / nx) | 0;
      order[no++] = c;
      for (let d = 0; d < 8; d++) {
        const ii = ci + DI8[d], jj = cj + DJ8[d];
        if (ii < 0 || jj < 0 || ii >= nx || jj >= nz) continue;
        const k = jj * nx + ii;
        if (to[k] >= 0) continue;
        // (across a filled hollow the water takes the way of least resistance through soft and hard ground, not a
        // straight line: each step costs a little, more on hard ground)
        to[k] = c; F[k] = Math.max(e[k], F[c] + 2e-3 * DL8[d] * hard[k]);
        heap.push(k);
      }
    }
    const A = new Float32Array(N).fill(1);   // ground draining through each spot (grid cells)
    for (let q = no - 1; q >= 0; q--) { const c = order[q]; if (to[c] !== c) A[to[c]] += A[c]; }
    // 3. the spring: a random way round the mountain's southern side, at a random height on its apron, clear of the
    // tracks, the yard and the map's edge
    const rsp = rng(s, 'spring'), mt = this.mt;
    let sx = mt.x - 18, sz = mt.z + 22, up = SPRING.up[0];
    for (let tries = 0; tries < 40; tries++) {
      const ang = (0.12 + rsp() * 0.76) * Math.PI, u = SPRING.up[0] + rsp() * (SPRING.up[1] - SPRING.up[0]);
      let ok = false;
      for (let d = mt.mid; d < mt.rim + 8; d += 0.5) {
        const x = mt.x + Math.cos(ang) * d * mt.sx, z = mt.z + Math.sin(ang) * d;
        if (this.land(x, z) - base > u) continue;
        ok = this.trackNear(x, z, 9) < 0.02 && this.yardDist(x, z) > yard + 10 && x > m.x0 + 14 && x < m.x1 - 14 && z > m.z0 + 14;
        if (ok) { sx = x; sz = z; up = u; }
        break;
      }
      if (ok) break;
    }
    const cellOf = (x, z) => clamp(Math.round((z - m.z0) / G), 0, nz - 1) * nx + clamp(Math.round((x - m.x0) / G), 0, nx - 1);
    let c = cellOf(sx, sz);
    let path = [[sx, sz]];
    for (let guard = 0; guard < N && to[c] !== c; guard++) { c = to[c]; path.push([m.x0 + (c % nx) * G, m.z0 + ((c / nx) | 0) * G]); }
    const lake = way[c] === 1;
    // smoothed into a curve (corners cut three times over), then a point every unit along it, to just inside the lake
    for (let it = 0; it < 3; it++) {
      const o = [path[0]];
      for (let k = 0; k + 1 < path.length; k++) {
        const [ax, az] = path[k], [bx, bz] = path[k + 1];
        o.push([ax * 0.75 + bx * 0.25, az * 0.75 + bz * 0.25], [ax * 0.25 + bx * 0.75, az * 0.25 + bz * 0.75]);
      }
      o.push(path[path.length - 1]);
      path = o;
    }
    // a point every unit along it, and then the bends: running water wears the outside of every bend and builds up
    // the inside, so a channel never stays straight. Each stretch swings a little to one side and back (a slow
    // wander from the seed, none at the spring and the mouth, and never toward the yard)
    let P = resample(path);
    const total = P.length, rb = subSeed(s, 'river bends'), sw = 3 + rng(s, 'river swing')() * 2.5;
    path = P.map(([x, z], k) => {
      const a = P[Math.max(0, k - 3)], c2 = P[Math.min(total - 1, k + 3)], tx = c2[0] - a[0], tz = c2[1] - a[1], tl = Math.hypot(tx, tz) || 1;
      let off = (vnoise(k / 19, 0.5, rb) - 0.5) * 2 * sw + (vnoise(k / 8, 3.5, rb) - 0.5) * 1.6;
      off *= smooth(k / 14) * smooth((total - 1 - k) / 14);
      const nx2 = x - tz / tl * off, nz2 = z + tx / tl * off;
      if (Math.max(Math.abs(nx2), Math.abs(nz2)) < Math.max(Math.abs(x), Math.abs(z))) off = 0;
      return [x - tz / tl * off, z + tx / tl * off];
    });
    P = resample(path);
    if (lake) { const k = P.findIndex((p) => this.lakeAt(p[0], p[1]) < 0.86); if (k > 1) P.length = k + 1; }
    const n = P.length;
    // 4. the channel along it: the ground (a little smoothed), the water running there (the spring's own, and the
    // ground draining in), and the bed worn into grade
    const g = new Float64Array(n), q = new Float64Array(n);
    for (let k = 0; k < n; k++) { g[k] = this.land(P[k][0], P[k][1]); q[k] = Math.max(k ? q[k - 1] : 0, A[cellOf(P[k][0], P[k][1])]); }
    const gs = new Float64Array(n);
    for (let k = 0; k < n; k++) { let a = 0, b = 0; for (let t = Math.max(0, k - 3); t <= Math.min(n - 1, k + 3); t++) { a += g[t]; b++; } gs[k] = a / b; }
    const head = base + up - SPRING.depth, end = lake ? L - RIVER_D[1] : gs[n - 1] - 0.5;
    const kap = new Float64Array(n);
    const qEnd = q[n - 1];
    for (let k = 0; k < n; k++) kap[k] = 1 + 3 * Math.sqrt(q[k] / qEnd);    // how much ground the water can move: more where more water runs
    const b = Float64Array.from(gs);
    b[0] = head; b[n - 1] = end;
    // implicit steps of the transport (a tridiagonal solve each step: steady however long the step)
    const lo = new Float64Array(n), di = new Float64Array(n), hi = new Float64Array(n), rhs = new Float64Array(n);
    for (let st = 0; st < ERODE_T; st++) {
      for (let k = 1; k < n - 1; k++) {
        const kl = 0.5 * (kap[k - 1] + kap[k]) * ERODE_K, kr = 0.5 * (kap[k] + kap[k + 1]) * ERODE_K;
        lo[k] = -kl; hi[k] = -kr; di[k] = 1 + kl + kr; rhs[k] = b[k];
      }
      lo[0] = 0; hi[0] = 0; di[0] = 1; rhs[0] = head; lo[n - 1] = 0; hi[n - 1] = 0; di[n - 1] = 1; rhs[n - 1] = end;
      for (let k = 1; k < n; k++) { const w = lo[k] / di[k - 1]; di[k] -= w * hi[k - 1]; rhs[k] -= w * rhs[k - 1]; }
      b[n - 1] = rhs[n - 1] / di[n - 1];
      for (let k = n - 2; k >= 0; k--) b[k] = (rhs[k] - hi[k] * b[k + 1]) / di[k];
      // the water drops some of what it carries in the hollows it fills on its way (the deposition the steps above
      // leave out): the bed in a hollow comes part way back up toward its lip
      let load = 0;
      for (let k = 1; k < n - 1; k++) {
        const was = gs[k];
        if (b[k] < was) load += (was - b[k]) * 0.002;
        const lip = Math.min(b[k - 1], b[k + 1]);
        if (b[k] < lip && load > 0) { const f = Math.min(load, (lip - b[k]) * ERODE_DEP); b[k] += f; load -= f; }
      }
    }
    // kept a little below its banks everywhere, and worn on down to a smooth fall that never rises downstream and
    // never flattens out: the lowest bent-up line under it (its lower hull), steep by the spring and gentle below
    const ws = new Float64Array(n), dep = new Float64Array(n), hw = new Float64Array(n), rw = rng(s, 'river width');
    for (let k = 0; k < n; k++) b[k] = Math.min(b[k], gs[k] - 0.3);
    b[0] = Math.min(b[0], head);
    const hull = [];
    for (let k = 0; k < n; k++) {
      while (hull.length > 1) {
        const a = hull[hull.length - 2], c = hull[hull.length - 1];
        if ((c - a) * (b[k] - b[a]) - (b[c] - b[a]) * (k - a) > 0) break;
        hull.pop();
      }
      hull.push(k);
    }
    for (let h = 0; h + 1 < hull.length; h++) {
      const a = hull[h], c = hull[h + 1];
      for (let k = a + 1; k < c; k++) b[k] = b[a] + (b[c] - b[a]) * (k - a) / (c - a);
    }
    for (let k = 1; k < n; k++) b[k] = Math.min(b[k], b[k - 1] - 0.0008);
    let wob = rw() * 6;
    for (let k = 0; k < n; k++) {
      const a = Math.max(0, k - 4), c2 = Math.min(n - 1, k + 4), sl = (b[a] - b[c2]) / Math.max(1, c2 - a);
      const t = smooth((sl - 0.004) / 0.02);
      wob += 0.08;
      dep[k] = lerp(RIVER_D[1], RIVER_D[0], t);
      hw[k] = lerp(RIVER_HW[1], RIVER_HW[0], t) * (0.9 + 0.2 * vnoise(wob, 0.5, rs + 5));
      ws[k] = Math.max(L, b[k] + dep[k]);
    }
    for (let k = 1; k < n; k++) ws[k] = Math.min(ws[k], ws[k - 1]);
    for (let k = 0; k < n; k++) { ws[k] = Math.max(ws[k], L); dep[k] = Math.max(dep[k], ws[k] - b[k]); }
    const R = bucket(line(P, RIVER_HW[1] + 16), 8);
    // Curvature vectors point toward the inside of each bend.
    R.bx = new Float32Array(n); R.bz = new Float32Array(n);
    for (let k=4; k<n-4; k++) for (let axis=0; axis<2; axis++) {
      const v = (P[k-4][axis]+P[k+4][axis]-2*P[k][axis])*.44;
      (axis ? R.bz : R.bx)[k] = clamp(v,-1,1);
    }
    R.ws = ws; R.dep = dep; R.hw = hw; R.lake = lake; R.flow = SPRING_Q;
    R.spring = { x: sx, z: sz, r: SPRING.r, depth: SPRING.depth, ws: ws[0] };
    return R;
  }

  // the river at (x, z): how far from its middle line (d), and there its water's surface (ws), its depth in the middle
  // (dep) and its half width (hw). Shared: read it before asking again.
  riverAt(x, z) {
    const R = this.river, o = this._rv;
    nearest(R, x, z, this._n);
    o.d = this._n[0]; o.bend = 0;
    if (o.d >= 1e8) { o.ws = L; o.hw = RIVER_HW[0]; o.dep = 0; return o; }
    const t = clamp(this._n[1], 0, R.ws.length - 1), k = Math.min(R.ws.length - 2, t | 0), f = t - k;
    if (o.d < 12) {
      const dx = x-lerp(R.pts[k][0],R.pts[k+1][0],f), dz = z-lerp(R.pts[k][1],R.pts[k+1][1],f);
      o.bend = clamp((dx*lerp(R.bx[k],R.bx[k+1],f)+dz*lerp(R.bz[k],R.bz[k+1],f))/Math.max(1,Math.hypot(dx,dz)),-1,1);
    }
    o.ws = lerp(R.ws[k], R.ws[k + 1], f); o.hw = lerp(R.hw[k], R.hw[k + 1], f); o.dep = lerp(R.dep[k], R.dep[k + 1], f);
    return o;
  }

  // how far (x, z) is from the river's middle line (ambience.js: the brook's sound)
  riverDist(x, z) { return nearest(this.river, x, z, this._n)[0]; }

  // Continuous climate-coherent area weights w[0..7] (sums to 1) with wide 15-30 m domain-warped ecotone rims.
  weights(x, z, w = this._w) {
    const s = this.seed;
    const cl = this.climate(x, z);
    const wx = x + (vnoise(x / 23, z / 23, s + 41) - 0.5) * 18 + (vnoise(x/7,z/8,s+42)-.5)*3.2;
    const wz = z + (vnoise(x / 23, z / 23, s + 43) - 0.5) * 18 + (vnoise(x/9,z/6,s+44)-.5)*3.6;
    let sum = 0;
    for (let q = 1; q < NB; q++) {
      const b = this.biomes[q];
      const d = Math.hypot(wx - b.x, wz - b.z) / b.r;
      let v = 1 - smooth((d - 0.45) / 0.81);
      if (v > 0) {
        // Climate envelope gating prevents incompatible biomes (Desert vs Swamp, Snow vs Jungle) from touching
        if (q === B.FOREST) v *= smooth((0.68 - cl.T) / 0.24) * smooth((cl.M - 0.36) / 0.24);
        else if (q === B.JUNGLE) v *= smooth((cl.T - 0.645) / 0.14) * smooth((cl.M - 0.54) / 0.22);
        else if (q === B.MOUNTAIN) v *= smooth((0.55 - cl.T) / 0.24);
        else if (q === B.CANYON) v *= smooth((0.42 - cl.M) / 0.22) * smooth((cl.T - 0.32) / 0.22);
        else if (q === B.DESERT) v *= smooth((0.45 - cl.M) / 0.24) * smooth((cl.T - 0.52) / 0.22);
        else if (q === B.BEACH) v *= smooth((cl.T - 0.46) / 0.22);
        else if (q === B.SWAMP) v *= smooth((cl.M - 0.55) / 0.24) * smooth((1.4 - cl.E) / 1.6);
      }
      w[q] = v; sum += v;
    }
    w[0] = Math.max(0, 1 - sum);
    sum += w[0];
    for (let q = 0; q < NB; q++) w[q] /= sum;
    return w;
  }

  // the canyon's mesas: 0 on the floor, 1 on top (sheer walls between), with the track's way through kept clear
  mesa(x, z) {
    const s = this.seed;
    const n = fbm(x / 15, z / 15, s + 61);
    const p = smooth((n - 0.49) / 0.04) * 0.7 + smooth((n - 0.62) / 0.035) * 0.3;
    // the track runs along the canyon floor: no mesa within reach of it
    if (!this.tracks) return 0;   // (while the tracks are laid out: they run along the canyon floor)
    const t = this.trackNear(x, z, 9);
    return p * (1 - t);
  }
  // 1 on a track (or within `extra` of its edge), fading out beyond
  trackNear(x, z, extra) {
    let best = 0;
    for (const T of this.tracks) {
      nearest(T, x, z, this._n); this._n[0] *= this.units;
      const d = Math.min(this._n[0], this.units * Math.hypot(x - T.end[0], z - T.end[1]) - PAD_R + TRACK_HW);
      const v = 1 - smooth((d - TRACK_HW - extra * 0.4) / (extra * 0.6 + 0.01));
      if (v > best) best = v;
    }
    return best;
  }

  // Both forest litter and canopy placement sample this field.
  stand(x,z) { return smooth((fbm(x/14,z/11,this.seed+1513)-.32)/.37); }

  // each area's own height (above or below the yard's level) at (x, z)
  biomeHeight(q, x, z) {
    const s = this.seed;
    switch (q) {
      case B.MEADOW: return (fbm(x / 26, z / 26, s + 3) - 0.5) * 0.7 + (vnoise(x / 7, z / 7, s + 4) - 0.5) * 0.12;
      case B.FOREST: return 0.9 + (fbm(x / 19, z / 19, s + 5) - 0.5) * 2.6;
      case B.JUNGLE: return 0.7 + (fbm(x / 14, z / 14, s + 7) - 0.5) * 2.6;
      case B.MOUNTAIN: return this.mountain(x, z);
      case B.CANYON: return 0.25 + this.mesa(x, z) * 5.2 + (vnoise(x / 6, z / 6, s + 11) - 0.5) * 0.25;
      case B.DESERT: {
        const warp = vnoise(x / 21, z / 21, s + 13) * 5;
        const ph = (x * 0.8 + z * 0.6) / 5.2 + warp;
        const ridge = 0.5 + 0.5 * Math.sin(ph) + 0.18 * Math.sin(ph * 2 + 1.3);
        return 0.5 + 1.25 * ridge * (0.55 + 0.45 * vnoise(x / 17, z / 17, s + 14));
      }
      case B.BEACH: return 0.15 + (vnoise(x / 13, z / 13, s + 15) - 0.5) * 0.4;
      case B.SWAMP: return L - this.base + 0.22 + (vnoise(x / 6, z / 6, s + 16) - 0.5) * 0.1;
    }
    return 0;
  }

  // the mountain range's height above the yard at (x, z) (see MT and PEAKS). Also leaves in this._peak how far into
  // the nearest peak's foot the spot is (0 at the foot, 1 at the summit, below 0 outside), for the scree and rock
  mountain(x, z) {
    const s = this.seed, MT_ = this.mt;
    // the snowfield: a gentle apron up from the rim, then a gentle rise to the middle
    const d = Math.hypot((x - MT_.x) / MT_.sx, z - MT_.z);
    const a = smooth((MT_.rim - d) / (MT_.rim - MT_.mid));
    let h = MT_.apron * a + MT_.top * smooth((MT_.mid - d) / 10) + (fbm(x / 12, z / 12, s + 9) - 0.5) * 0.8 * a;
    // the peaks: each a steep cone whose reach varies round it (by direction, so there is no seam), which makes spurs
    // and gullies run down from the summit; the tallest of them wins where they meet, so saddles lie between them
    let pk = 0, near = -9;
    for (const P of this.peaks) {
      const dx = (x - P.x) / P.sx, dz = z - P.z, r = Math.hypot(dx, dz) + 1e-6;
      const ux = dx / r, uz = dz / r;
      const reach = P.r * (0.74 + 0.4 * vnoise(ux * 1.7 + P.k, uz * 1.7 - P.k, s + 90) + 0.1 * vnoise(ux * 4 + P.k, uz * 4, s + 91));
      const t = 1 - r / reach;
      if (t > near) near = t;
      if (t <= 0) continue;
      // chunky faces: ridged noise cuts gullies, stronger toward the foot where the faces are tallest
      const rid = 1 - Math.abs(vnoise(x / 4.5, z / 4.5, s + 92) * 2 - 1);
      const v = P.h * Math.pow(t, 1.2) * (0.9 + 0.2 * rid) + (vnoise(x / 2.2, z / 2.2, s + 93) - 0.5) * 1.2 * smooth(t * 4);
      if (v > pk) pk = v;
    }
    this._peak = near;
    return h + pk;
  }

  // the land before the water and the tracks are cut into it (and the yard levelled)
  land(x, z) {
    const w = this.weights(x, z);
    let h = this.base;
    for (let q = 0; q < NB; q++) if (w[q] > 1e-4) h += w[q] * this.biomeHeight(q, x, z);
    // a soft rim of hills round the edge of the map
    const m = this.map, e = Math.min(x - m.x0, m.x1 - x, z - m.z0, m.z1 - z);
    if (e < 12) { const t = 1 - e / 12; h += 2.4 * t * t; }
    return h;
  }

  // how far outside the lake's shore (x, z) is, in world units (negative inside), and the depth fraction inside
  lakeAt(x, z) {
    const K = this.lake, dx = (x - K.x) / K.rx, dz = (z - K.z) / K.rz, th = Math.atan2(dz, dx);
    const d = Math.hypot(dx, dz) / (1 + 0.08 * Math.sin(3 * th + K.k1) + 0.05 * Math.sin(5 * th + K.k2));
    return d;
  }

  // the yard's stockpile at (x, z), if any: its height above the yard there in out.h, its kind in out.p (null: none)
  pileAt(x,z,out){return stockAt(this.piles,x,z,out);}

  // Multi-scale domain-warped ecotone dither in roughly [-0.40, +0.40].
  _dither(x, z, off) {
    const s = this.seed;
    return (fbm(x / 7.5, z / 7.5, s + off) - 0.5) * 0.55 + (vnoise(x / 1.9, z / 1.9, s + off + 13) - 0.5) * 0.25;
  }

  // Everything at a spot. out: { h, rock, g, u, wet, shore, pack, water, b (main area), track, river }
  // slope: how steep the land is there (for snow and bare rock); heightOnly: stop once out.h is known
  sample(x, z, out, slope = 0, heightOnly = false) {
    const base = this.base, s = this.seed, w = this.weights(x, z);
    const cl = this.climate(x, z);
    this._peak = -9;   // (the mountain's height sets it, where the mountain reaches)
    let h = this.base;
    for (let q = 0; q < NB; q++) if (w[q] > 1e-4) h += w[q] * this.biomeHeight(q, x, z);
    const m = this.map, e = Math.min(x - m.x0, m.x1 - x, z - m.z0, m.z1 - z);
    if (e < 12) { const t = 1 - e / 12; h += 2.4 * t * t; }

    // the tracks: the land eased toward each track's gentle profile
    let tr = 0, trH = h, trD = 1e9;
    for (const T of this.tracks) {
      nearest(T, x, z, this._n); this._n[0] *= this.units;
      let d = this._n[0], sAlong = this._n[1];
      const dp = this.units * Math.hypot(x - T.end[0], z - T.end[1]);
      if (dp < PAD_R + TRACK_FADE && dp - PAD_R + TRACK_HW < d) { d = Math.max(0, dp - PAD_R + TRACK_HW); sAlong = T.len[T.len.length - 1]; }
      if (d >= TRACK_HW + TRACK_FADE) continue;
      const v = 1 - smooth((d - TRACK_HW) / TRACK_FADE);
      if (v > tr) {
        const Ls = T.len, P = T.prof;
        let k = 0;
        while (k < Ls.length - 2 && Ls[k + 1] < sAlong) k++;
        const f = Ls[k + 1] > Ls[k] ? clamp((sAlong - Ls[k]) / (Ls[k + 1] - Ls[k]), 0, 1) : 0;
        tr = v; trH = lerp(P[k], P[k + 1], f);
      }
      if (d < trD) trD = d;
    }
    // Cross-slope gullies, sheltered hummocks and wind-aligned dune crests.
    const relief = fbm(x/4.5,z/3.7,s+1441)-.5;
    const crest = 1-Math.abs(vnoise((x+z*.55)/5,z/11,s+1443)*2-1);
    h += relief*(.24+.52*w[B.FOREST]+.61*w[B.JUNGLE]+.82*w[B.CANYON]);
    h += (crest*crest-.32)*(w[B.MOUNTAIN]*1.46+w[B.CANYON]*.65);
    const dune = .5+.5*Math.sin(x*1.12+z*.91+vnoise(x/8,z/7,s+1445)*3.8);
    h += w[B.DESERT]*(dune*dune-.36)*.46;
    // Small ridges and hollows stay at machine scale as the watersheds expand.
    if (this.units > 1) h += (fbm(x*this.units/23,z*this.units/21,s+1737)-.5) *
      (.34+1.45*w[B.FOREST]+1.2*w[B.JUNGLE]+2.1*w[B.MOUNTAIN]+.8*w[B.DESERT]);
    if (tr > 0) {
      // Crown the road between two worn wheel paths.
      const rut = 1-smooth(Math.abs(trD-.88)/.39);
      h = lerp(h,trH+.055*(1-smooth(trD/2.5))-rut*(.04+.048*(relief+.5)),tr);
    }

    // the water: the river (shallow fords where a track crosses) and its spring's pool, each cut below its own water
    // surface, then the lake and the swamp's puddles at the lake's level
    const rv = this.riverAt(x, z), dr = rv.d, rws = rv.ws, ford = 1 - smooth((trD - TRACK_HW) / 3);
    const rDepth = lerp(rv.dep, 0.1, ford), hw = rv.hw * (1 + 0.15 * ford);
    const eb = dr - hw;   // past the water's edge: a low damp bank, then the valley side (no reach past VALLEY)
    const bend = rv.bend*(1-ford);
    const bar = Math.max(0,bend), bank = Math.max(0,-bend);
    const bedFraction = Math.max(0,1-(dr/hw)**2);
    const shelf = smooth(eb/1.5)*(1-smooth((eb-2)/5));
    // Low riffle crests alternate with scoured pools along the channel.
    // The crossing profile and nominal water surface stay unchanged.
    const riffle = eb<0 ? (.23*Math.sin(x*.49+z*.37+relief*2)+.17*relief)*(1-ford) : 0;
    const riverBed = eb < 0 ? rws-rDepth*bedFraction*(1-.54*bend)*(1+riffle)
      : rws+.05+(eb<3 ? eb*.08 : .24+(eb-3)*.22)
        + shelf*((.78+relief*.44)*bank-.18*bar+.14*relief)*(1-ford);
    const SP = this.river.spring, dpd = Math.hypot(x - SP.x, z - SP.z);
    const poolBed = dpd < SP.r ? SP.ws - SP.depth * (1 - (dpd / SP.r) ** 2) : SP.ws + 0.05 + (dpd - SP.r) * 0.2;
    const K = this.lake, ld = this.lakeAt(x, z), lr = (K.rx + K.rz) / 2;
    const beachDist = (ld-1)*lr;
    const lakeBed = ld < 1 ? L-K.depth*(1-ld*ld) :
      L+.04+beachDist*.085+smooth(beachDist/2)*(.19*relief+.12*Math.sin(beachDist*2.1+relief*3));
    const dry = h;
    if (riverBed < h) h = riverBed + (h - riverBed) * smooth((riverBed - rws - VALLEY) / 2);
    if (poolBed < h) h = poolBed + (h - poolBed) * smooth((poolBed - SP.ws - VALLEY) / 2);
    if (lakeBed < h) h = lakeBed + (h - lakeBed) * smooth((lakeBed - L - VALLEY) / 2);
    // the swamp: low flat mud, standing puddles in the hollows
    const ws = w[B.SWAMP];
    let puddle = 0;
    if (ws > 0.05) {
      const pn = fbm(x / 9, z / 9, s + 71);
      puddle = smooth((pn - 0.52) / 0.16);
      const target = L + 0.14 + (vnoise(x / 5, z / 5, s + 72) - 0.5) * .13-.39*puddle+relief*.30;
      h = lerp(h, Math.min(h, target), smooth(ws * 1.6));
    }
    // the banks: beside the river (and round its spring's pool) the ground stands at least a little above its water,
    // so it keeps to its channel (above the lake's level only: at its mouth it runs into the lake)
    const inPool = dpd < SP.r, up = smooth((rws - L) / 0.08);
    if (up > 0 && eb >= 0 && dr < hw + LEVEE && !inPool) h = Math.max(h, lerp(h, rws + 0.05 + eb * 0.06, up));
    if (!inPool && dpd < SP.r + LEVEE && eb >= 0) h = Math.max(h, SP.ws + 0.05 + (dpd - SP.r) * 0.06);
    // each spot's water surface: the river's (and its pool's) beside them, the lake's level everywhere else
    out.ws = inPool || dpd < SP.r + LEVEE ? SP.ws : dr < hw + LEVEE ? rws : L;
    // the yard: dead level inside organic super-ellipse, smoothly feathered outside
    const yDist = this.yardDist(x*this.units, z*this.units);
    const yd = 1 - smooth((yDist - this.yard) / 6);
    h = h + (base - h) * yd;
    const wx=x*this.units,wz=z*this.units;
    const bay=Math.abs(wx)<64 && Math.abs(wz)<44 && inBank(wx,wz,.5);
    if(bay)h=base;
    const pile = bay ? this.pileAt(wx,wz,this._pile).p : null;
    if (pile) h += this._pile.h;
    // An independent family of folded ridges and eroded benches. Keep
    // the depot, coast and wetlands, with gentle foothills between them.
    let exposure=0, uplift=0,bench;
    if(this.wild && yDist>this.yard && ld>1){
      const fringe=smooth((yDist-this.yard)/63)*smooth((ld-1)/.44)*(1-.96*w[B.SWAMP]);
      const warp=fbm(wx/108,wz/127,s+8081)-.5;
      const u=wx+warp*68, v=wz+38*(vnoise(wx/87,wz/82,s+8082)-.5);
      const ridge=1-Math.abs(2*fbm(u/147,v/94,s+8083)-1);
      const crag=1-Math.abs(2*vnoise(u/37,v/58,s+8085)-1);
      const undulation=fbm(u/173,v/181,s+8090);
      const massif=w[B.MOUNTAIN],desert=w[B.DESERT],mesa=w[B.CANYON];
      const spur=1-Math.abs(vnoise(u/68,v/135,s+8105)*2-1);
      const high=massif*(22+74*ridge**2+9*crag**3+22*spur*spur);
      const benches=mesa*(8+8*spur*spur+15*smooth((undulation-.28)*15)+16*smooth((undulation-.48)*24)+12*smooth((undulation-.61)*15));
      const wind=desert*(2+6*(.5+.5*Math.cos(.15*wx+.063*wz+warp*5))**2);
      const folds=(.4+w[B.MEADOW]*.68+w[B.FOREST]*1.66+w[B.JUNGLE]*1.97)*
        (1.5+11*undulation*undulation+6.2*ridge*ridge+1.5*crag**3);
      uplift=fringe*(high+benches+wind+folds);
      // Ease cuts on the established approach roads at machine scale.
      h+=uplift*(1-.15*tr);
      // Irregular scarps outside the drivable terrace. Preserve the lake
      // waterline, wetland hollows and the entire original depot.
      for(const site of this.benches||[]){
        const dx=wx-site.x,dz=wz-site.z;
        if(Math.abs(dx)>143||Math.abs(dz)>128)continue;
        const radius=Math.hypot(dx*.85,dz)+6*warp+4*(crag-.5);
        const mask=1-smooth((radius-29)/82);
        if(mask<=0)continue;
        h=lerp(h,site.level+.01*dx+.006*dz+.18*(undulation-.5),mask*smooth((ld-1)/.3));
        if(radius<34+4*crag)bench=site;
      }
      exposure=fringe*(.55*crag+.8*massif+.75*mesa+.3*ridge)*(1-tr);
    }
    h = Math.max(1.2, h);
    out.h = h;
    if (heightOnly) return out;

    // ---- the ground (continuous physical properties + multi-scale warped ecotones; zero switch(b) cuts) ----
    let b = 0, bw = 0;
    for (let q = 0; q < NB; q++) if (w[q] > bw) { bw = w[q]; b = q; }
    out.b = b; out.track = trD; out.river = dr;
    out.water = h < out.ws - 0.002;

    const rag = vnoise(x / 3, z / 3, s + 81) - 0.5;
    const lakeOut = (ld - 1) * lr;
    const upElev = dry - base;

    // Continuous base moisture from biome weights + climate lowland wetness + swamp puddles + riparian/lake edges
    let wet = w[B.MEADOW] * (0.06 + 0.14 * cl.M)
      + w[B.FOREST] * 0.22
      + w[B.JUNGLE] * 0.46
      + w[B.MOUNTAIN] * 0.08
      + w[B.CANYON] * 0.01
      + w[B.DESERT] * 0.00
      + w[B.BEACH] * 0.06
      + w[B.SWAMP] * 0.80;
    wet += clamp((cl.M - 0.56) * 0.36, 0, 0.22);
    if (ws > 0.02) wet += 0.22 * puddle * smooth(ws * 1.4);

    // Riparian & lake shoreline dampness (applies continuously across soil/grass/sand, not gated on g === GRASS)
    const bankNear = Math.min(dr - hw - 1.4, lakeOut - 7) - rag;
    let ripWet = 0;
    if (bankNear < BANK_GREEN) ripWet = 0.5 * (1 - smooth(bankNear / BANK_GREEN));
    if (lakeOut < 7 + rag * 3) ripWet = Math.max(ripWet, 0.85 * (1 - smooth(lakeOut / 3.2)));
    if (dr < hw + 1.4 + rag) ripWet = Math.max(ripWet, 0.55 * (1 - smooth((dr - hw) / 1.6)));
    if (dpd < SP.r + 1.6 + rag) ripWet = Math.max(ripWet, 0.32 * (1 - smooth((dpd - SP.r) / 2.2)));
    wet = Math.max(wet, ripWet);

    // Smooth track and yard moisture blending
    const trMask = 1 - smooth((trD - (TRACK_HW - 0.2)) / 2.0);
    if (trMask > 0) wet = lerp(wet, 0.05, trMask);
    const ydApron = 1 - smooth((yDist - (this.yard - 0.8)) / 5.0);
    if (ydApron > 0) wet = lerp(wet, 0.0, ydApron);

    // Resting shore moisture (0..254 dry, 255 open still water)
    let shore = 0;
    if (ripWet > 0.04) shore = Math.round(ripWet * 254);
    if (ws > 0.05 || cl.M > 0.72) {
      const swShore = clamp(ws * 0.75 + clamp((cl.M - 0.72) * 1.2, 0, 0.4), 0, 0.78);
      shore = Math.max(shore, Math.round(swShore * 254));
    }

    // Default Piedmont ground & dipping subsurface strata (u):
    // Upland Piedmont exposes NC Red Clay (G.CLAY) under loam; damp lowlands expose NC Grey/Gley Clay (G.GREYCLAY).
    let g = G.GRASS, u = G.SOIL, pack = 128, depth = 8;
    const clayStrata = cl.M < 0.70 ? smooth((0.66 - cl.M) / 0.26) * smooth((w[B.MEADOW] + w[B.CANYON] * 0.9 + w[B.FOREST] * 0.45 - 0.12) / 0.45) + (vnoise(x / 11, z / 11, s + 201) - 0.5) * 0.42 : 0;
    const greyStrata = cl.M > 0.48 ? smooth((cl.M - 0.58) / 0.22) * smooth((w[B.SWAMP] * 1.4 + w[B.JUNGLE] * 0.45 + w[B.MEADOW] * 0.35 - 0.18) / 0.45) + (vnoise(x / 10, z / 10, s + 207) - 0.5) * 0.40 : 0;
    if (greyStrata > 0.54) u = G.GREYCLAY;
    else if (clayStrata > 0.54) u = G.CLAY;

    // 1. Yard & stockpiles (organic super-ellipse apron: gravel -> compacted soil -> meadow)
    if (yDist < this.yard - 0.8) {
      g = G.GRAVEL; u = G.GRAVEL; wet = 0; shore = 0; pack = 190;
      if (pile && this._pile.h > 0.03) { g = pile.kind; u = pile.kind; pack = 20; }
    } else if (out.water) {
      wet = 1; shore = out.ws > L + 0.01 ? 254 : 255;
      if (dr < hw + 0.5) { g = G.GRAVEL; u = G.GRAVEL; }
      else if (ld < 1.02) { g = G.SAND; u = G.SAND; }
      else if (dpd < SP.r + 0.5) { g = G.GRAVEL; u = G.GRAVEL; }
      else { g = G.MUD; u = greyStrata > 0.35 ? G.GREYCLAY : G.MUD; }
    } else if (yDist < this.yard + 4.2 && ydApron + this._dither(x, z, 511) * 0.7 > 0.38) {
      const aScore = ydApron + this._dither(x, z, 511) * 0.7;
      if (aScore > 0.64) { g = G.GRAVEL; u = G.SOIL; pack = Math.round(lerp(145, 188, ydApron)); }
      else { g = G.SOIL; u = u === G.CLAY ? G.CLAY : G.SOIL; pack = Math.round(lerp(135, 175, ydApron)); }
      wet = lerp(wet, 0.02, ydApron);
    } else if (trD < TRACK_HW + 1.1 + rag * 0.8 && trMask + this._dither(x, z, 519) * 0.65 > 0.45) {
      g = G.SOIL; u = u === G.CLAY || u === G.GREYCLAY ? u : G.SOIL;
      pack = Math.round(lerp(145, 215, trMask));
    } else if (lakeOut < 5.5 + rag * 2.5) {
      g = G.SAND; u = G.SAND; pack = 140;
    } else if (dr < hw + 1.4 + rag) {
      const rEdge = 1 - smooth((dr - (hw + 0.4)) / 1.4) + this._dither(x, z, 527) * 0.45;
      g = rEdge > 0.55 ? G.SAND : G.SOIL;
      u = u === G.GREYCLAY ? G.GREYCLAY : G.SOIL;
    } else if (dpd < SP.r + 1.6 + rag) {
      g = G.GRAVEL; u = G.GRAVEL;
    } else if (slope > 0.55 + rag * 0.1 && Math.max(w[B.MOUNTAIN], w[B.CANYON]) > 0.02) {
      g = u = w[B.CANYON] > w[B.MOUNTAIN] ? G.RED : upElev > CAP_UP + rag * 4 ? G.SNOW : G.ROCK;
      depth = 0; wet = 0;
    } else {
      // ---- Continuous Multi-Material Ecotone Synthesis ----
      const wM = w[B.MOUNTAIN], wC = w[B.CANYON], wD = w[B.DESERT], wS = w[B.SWAMP], wB = w[B.BEACH];
      const wF = w[B.FOREST], wJ = w[B.JUNGLE];

      // Forest / Jungle / Meadow floor litter & soil patches
      const soilN = (wF + wJ > 0.05) ? this._dither(x, z, 193) * 0.65 : (vnoise(x / 4, z / 4, s + 193) - 0.5) * 0.55;
      const soilPatch = smooth((wF * 0.28 + wJ * 0.36 + 0.10 - (1 - cl.M) * 0.06) * 1.4) + soilN;
      if (soilPatch > 0.66) g = G.SOIL;

      // Altitudinal Chain: Meadow / Forest -> Subalpine -> Alpine Scree Gravel -> Mountain Rock -> Alpine Snow
      if (wM > 0.04 || cl.T < 0.28) {
        const snowLine = SNOW_UP + (fbm(x / 12, z / 12, s + 87) - 0.5) * 1.8 + (vnoise(x / 3.2, z / 3.2, s + 88) - 0.5) * 0.7;
        const snowBand = smooth((upElev - (snowLine - 0.8)) / 1.6) * smooth((wM - 0.06) / 0.24) + this._dither(x, z, 263) * 0.5;
        const screeBand = smooth((upElev - (snowLine - SCREE - 1.0)) / 1.5) * smooth((wM - 0.04) / 0.20) + this._dither(x, z, 269) * 0.55;
        if (slope > 0.60 + rag * 0.18 && wM > 0.08) {
          g = G.ROCK; u = G.ROCK; depth = 0; wet = 0;
        } else if (snowBand > 0.58) {
          g = G.SNOW; u = G.ROCK; depth = 1;
          if (this._peak > -0.14 && vnoise(x / 2.6, z / 2.6, s + 88) > 0.56) { g = G.GRAVEL; depth = 0.6; }
        } else if (screeBand > 0.52) {
          g = G.GRAVEL; u = wM > 0.18 ? G.ROCK : G.SOIL; depth = 0.6;
        } else if (wM > 0.10) {
          const subD = smooth((wM - 0.10) / 0.30) + this._dither(x, z, 271) * 0.65;
          if (subD > 0.64) { g = G.GRAVEL; u = G.SOIL; depth = 2; }
          else if (subD > 0.44) { g = G.SOIL; u = clayStrata > 0.46 ? G.CLAY : G.SOIL; depth = 2.5; }
        }
      }

      // Aridity / Rain-Shadow Chain: Meadow -> Dry Scrub Soil -> Red Clay & Gravel Badlands -> Red-Rock Canyon -> Desert Dunes
      const arid = smooth((0.36 - cl.M) / 0.26);
      if (wD > 0.02 || arid > 0.22) {
        const dScore = smooth(wD * 1.15 + arid * 0.25) + this._dither(x, z, 211);
        if (dScore > 0.76) {
          g = G.SAND; u = G.SAND;
        } else if (dScore > 0.54) {
          g = G.SAND; u = (fbm(x / 8, z / 8, s + 213) > 0.52 ? G.SAND : clayStrata > 0.42 ? G.CLAY : G.SOIL);
        } else if (dScore > 0.30) {
          g = (clayStrata > 0.48 && vnoise(x / 4.2, z / 4.2, s + 215) > 0.52) ? G.CLAY : G.SOIL;
          u = clayStrata > 0.38 ? G.CLAY : G.SOIL;
        }
      }

      if (wC > 0.02) {
        const ms = this.mesa(x, z);
        const cScore = smooth(wC * 1.2) + this._dither(x, z, 223);
        if ((ms > 0.02 || slope > 0.46) && wC > 0.12) {
          g = G.RED; u = G.RED; depth = 0;
        } else if (cScore > 0.74) {
          g = vnoise(x / 5, z / 5, s + 85) > 0.68 ? G.SAND : G.RED;
          u = G.RED; depth = 0.45;
        } else if (cScore > 0.46) {
          // Intermediate Canyon <-> Meadow talus & NC Red Clay badlands
          const talus = fbm(x / 4.5, z / 4.5, s + 227) + (vnoise(x / 1.8, z / 1.8, s + 229) - 0.5) * 0.25;
          if (talus > 0.58) g = G.GRAVEL;
          else if (talus > 0.28) g = G.CLAY;
          else g = G.RED;
          u = wC > 0.22 ? G.RED : G.CLAY; depth = 0.7;
        } else if (cScore > 0.24) {
          g = vnoise(x / 4, z / 4, s + 233) > 0.45 ? G.CLAY : G.SOIL;
          u = G.CLAY; depth = 1.5;
        }
      }

      // Beach <-> Lake / Meadow / Desert sandy fringe
      if (lakeOut < 15 + rag * 4 || wB > 0.10) {
        const bProx = 1 - smooth((lakeOut - 5) / 10);
        const bScore = Math.max(bProx, smooth(wB * 0.9) - 0.15) + this._dither(x, z, 251);
        if (bScore > 0.62) { g = G.SAND; u = G.SAND; }
        else if (bScore > 0.38 && g !== G.RED && g !== G.SNOW) {
          g = G.SOIL; u = fbm(x / 7, z / 7, s + 253) > 0.45 ? G.SAND : G.SOIL;
        }
      }

      // Hydrological Chain: Meadow -> Damp Lowland over NC Grey Clay -> Marsh Grass/Grey Clay -> Swamp Mud
      if (wS > 0.02 || cl.M > 0.66) {
        const sScore = smooth(wS * 1.35 + clamp((cl.M - 0.68) / 0.28, 0, 0.32)) + this._dither(x, z, 239);
        if (sScore > 0.74) {
          g = G.MUD; u = vnoise(x / 5, z / 5, s + 95) > 0.45 ? G.GREYCLAY : G.MUD;
        } else if (sScore > 0.50) {
          g = vnoise(x / 4.2, z / 4.2, s + 94) > 0.42 ? G.GREYCLAY : G.MUD;
          u = G.GREYCLAY;
        } else if (sScore > 0.28) {
          g = vnoise(x / 3.2, z / 3.2, s + 86) > 0.55 ? G.GREYCLAY : G.GRASS;
          u = G.GREYCLAY;
        }
      }
    }

    // Excavatable deposits follow drainage and exposure. Preserve the channel armour.
    if (!out.water && yDist>this.yard+2 && trD>TRACK_HW+.6 && depth>0) {
      const grain = vnoise(x/2.8,z/2.4,s+1497);
      if (eb>=0 && eb<1.3+bar*2.9+rag && !inPool) {
        g = bank>.27 ? (grain>.44 ? G.CLAY : KIND.cobbles) :
          bar>.20 ? (grain>.48 ? KIND.coarsesand : KIND.silt) : (grain>.63 ? G.GRAVEL : G.SAND);
        u = bank>.27 ? G.CLAY : G.GREYCLAY;
        wet = Math.max(wet,.48*(1-smooth(eb/4)));
      } else if (g===G.SAND && lakeOut<7 && grain>.56) {
        g = lakeOut<1.5 ? KIND.cobbles : KIND.coarsesand;
      } else if (w[B.SWAMP]>.20 && wet>.37 && grain+.3*puddle>.50) {
        g=KIND.peat; u=G.GREYCLAY; pack=72;
      } else if (g===G.GRASS && (w[B.FOREST]+w[B.JUNGLE])>.16 && this.stand(x*this.units,z*this.units)+rag*.4>.53) {
        g=G.SOIL; u=cl.M>.64 ? G.GREYCLAY : G.CLAY; pack=95;
      } else if ((g===G.GRAVEL || g===G.SOIL) && w[B.MOUNTAIN]+w[B.CANYON]>.17 && grain>.43) {
        g=KIND.cobbles;
      } else if (g===G.SAND && w[B.DESERT]>.25 && dune>.66 && grain>.34) g=KIND.coarsesand;
    }

    if(bay){
      g=u=pile?.kind??G.GRAVEL;wet=pile?GROUND[g].delivery.moisture:0;
      pack=pile?20:190;out.water=false;shore=0;
    }
    // Clamp continuous moisture strictly <= GROUND[g].mMax (and <= 255 in uint8 encoding)
    const gMax = (GROUND[g] && GROUND[g].mMax) || 1;
    wet = clamp(wet, 0, gMax);
    if (!out.water) shore = clamp(shore, 0, Math.min(254, Math.round(gMax * 254)));

    // a rock layer under the mountain and the canyon (rock holds any slope; loose ground on top slumps as usual)
    const wr = Math.max(w[B.MOUNTAIN], w[B.CANYON]);
    out.rock = depth === 0 ? h : Math.max(0, h - lerp(8, depth, smooth(wr * 1.8)));
    if (shore === 254 && g === G.GRAVEL) out.rock = Math.max(out.rock, h - BED_ARMOUR);   // the river's cobble bed (BED_ARMOUR)
    if(this.wild && uplift>.1 && !out.water && !bay){
      // Bedding follows geological elevation, dipping obliquely across
      // the slope. The same bands reappear on separated cliff faces.
      const band=h+.029*wx-.017*wz+2.2*Math.sin(wx*.039+wz*.018);
      const phase=band/8-Math.floor(band/8);
      const rust=(phase<.18 && w[B.MOUNTAIN]<.55) || (w[B.CANYON]>.45 && phase<.85);
      const stone=rust?G.RED:G.ROCK;
      const cap=phase<.18||phase>.84;
      const cover=Math.max(.06,1.8+1.5*relief+(cap?-.78:.6)-.73*exposure);
      out.rock=Math.max(.2,h-cover);
      if(tr<.6 && (slope>.62 || exposure>.73 && slope>(cap?.18:.38))){
        g=u=stone;out.rock=h;pack=249;
      }else if(tr<.45 && h>75 && w[B.MOUNTAIN]>.28 && slope<.39){
        g=G.SNOW;u=stone;out.rock=h-.32;pack=110;
      }else if(tr<.6 && (slope>.32||exposure>.92)){
        g=phase<.28?KIND.cobbles:phase<.6?KIND.crushedstone:G.GRAVEL;u=stone;pack=116;
      }else if(g!==G.GRASS && g!==G.SNOW)u=stone;
      // Looser lenses collect in low ground, with a different material
      // below the first cut. Retain naturally wet areas and road surfaces.
      const lens=vnoise(wx/28,wz/19,s+8107);
      if(slope<.23 && tr<.25 && h<23 && !bench){
        if(w[B.SWAMP]>.34)g=lens<.34?G.MUD:lens<.68?KIND.peat:G.GREYCLAY;
        else if(w[B.DESERT]>.42)g=lens<.57?G.SAND:KIND.coarsesand;
        else if(w[B.BEACH]>.42)g=lens<.58?G.SAND:lens<.77?KIND.coarsesand:KIND.cobbles;
        else if(lens>.69)g=wet>.28?KIND.silt:G.CLAY;
        else if(lens<.25)g=wet>.25?G.GREYCLAY:G.SOIL;
      }
      if(bench){
        g=bench.top;u=bench.sub;pack=86;
        if(lens>.71)g=bench.sub;
        out.rock=Math.max(.3,h-2.8-1.9*lens);
        wet=bench.name==='swamp'?.61:bench.name==='desert'?.05:wet;
      }
      wet=clamp(wet,0,GROUND[g].mMax||1);
    }
    out.g = g; out.u = u; out.wet = wet; out.shore = shore; out.pack = pack;
    return out;
  }
}


// Both terrain resolutions query a single regional layout. Distances reported to
// machines are in world units. Heights, working widths and stockpiles stay local.
export class RegionalWorld {
  constructor(seed,map,base,yard,scale,wild=false) {
    this.wild=wild;
    Object.assign(this,{seed,map,base,yard,scale});
    const w=this.source=new World(seed,{x0:map.x0/scale,x1:map.x1/scale,z0:map.z0/scale,z1:map.z1/scale},base,yard,wild);
    w.units=scale;
    const area=b=>b.x==null ? {...b} : {...b,x:b.x*scale,z:b.z*scale,r:b.r*scale};
    this.biomes=w.biomes.map(area);
    // Wide, gently graded working terraces at the shoulders of the hills.
    // Each has a second excavatable layer below its surface.
    this.benches=w.benches=[];
    if(wild)for(const [name,title,offset,level,top,sub] of [
      ['mountain','Glacial bench',-122,65,G.GRAVEL,KIND.cobbles],
      ['forest','Woodland clearing',81,21,G.SOIL,G.CLAY],
      ['canyon','Red clay shelf',-108,34,G.CLAY,G.RED],
      ['desert','Dune field',83,13,KIND.coarsesand,G.SAND],
      ['jungle','Alluvial flats',-83,9,KIND.silt,G.GREYCLAY],
      ['swamp','Peat bog',64,3.35,KIND.peat,G.MUD]
    ]){
      const b=this.biomes.find(q=>q.name===name);
      if(!b)continue;
      const x=clamp(b.x+offset,map.x0+105,map.x1-105),z=clamp(b.z-offset*.49,map.z0+102,map.z1-102);
      if(Math.hypot(x,z)<155)continue;
      this.benches.push({name,title,x,z,level,top,sub});
    }
    this.areas=w.areas.map(area);
    this.peaks=w.peaks.map(area);
    const l=w.lake;
    this.lake={...l,x:l.x*scale,z:l.z*scale,rx:l.rx*scale,rz:l.rz*scale};
    this.piles=w.piles;
    this.water=w.water;
    this._rv={};
    // Densify paths for routing, flow and the map, leaving the climate solver
    // on the original, compact, deterministic spline network.
    function expand(t,pad,step,fields=[]) {
      const pts=[], attrs={};
      for (const name of fields) attrs[name]=[];
      for(let i=1;i<t.pts.length;i++){
        const [x,z]=t.pts[i-1], [u,v]=t.pts[i];
        const n=Math.max(1,Math.ceil(Math.hypot(u-x,v-z)*scale/step));
        for(let k=i===1?0:1;k<=n;k++){
          pts.push([scale*lerp(x,u,k/n),scale*lerp(z,v,k/n)]);
          for(const name of fields) attrs[name].push(lerp(t[name][i-1],t[name][i],k/n)*(name==='hw'?scale:1));
        }
      }
      return {...line(pts,pad),...attrs};
    }
    w.tracks=w.tracks.map(t=>({...bucket(line([[0,0],...t.pts],2),2),end:t.end,to:t.to,prof:[base,...t.prof]}));
    this.tracks=w.tracks.map(t=>{
      const path=expand(t,12,1,['prof']);
      return {...path,end:path.pts.at(-1),to:t.to};
    });
    const r=w.river;
    this.river=wild ? {pts:[],flow:0,spring:null} : {...expand(r,48,2,['ws','dep','hw','bx','bz']),lake:r.lake,flow:r.flow,spring:area(r.spring)};
  }
  weights(x,z,out){return this.source.weights(x/this.scale,z/this.scale,out);}
  climate(x,z,out){return this.source.climate(x/this.scale,z/this.scale,out);}
  lakeAt(x,z){return this.source.lakeAt(x/this.scale,z/this.scale);}
  trackNear(x,z,extra){return this.source.trackNear(x/this.scale,z/this.scale,extra);}
  trackDist(x,z){return this.source.trackDist(x/this.scale,z/this.scale);}
  snowProb(x,z,slope,dist){return this.source.snowProb(x/this.scale,z/this.scale,slope,dist);}
  riverAt(x,z){
    if(this.runoff)return this.runoff.nearest(x,z,this._rv);
    const o=Object.assign(this._rv,this.source.riverAt(x/this.scale,z/this.scale));
    o.d*=this.scale; o.hw*=this.scale;
    return o;
  }
  riverDist(x,z){if(this.runoff)return this.riverAt(x,z).d;return this.source.riverDist(x/this.scale,z/this.scale)*this.scale;}
  yardDist(x,z){return this.source.yardDist(x,z);}
  yardMask(x,z){return this.source.yardMask(x,z);}
  pileAt(x,z,out){return this.source.pileAt(x,z,out);}
  stand(x,z){return this.source.stand(x,z);}
  sample(x,z,out,slope,heightOnly){return this.source.sample(x/this.scale,z/this.scale,out,slope,heightOnly);}
}
