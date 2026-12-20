import {stream} from './framework/streams.js';
const simDice=stream('loadheap');
import { inventory } from './framework/cargo.js';
// Row 78 (lane W): the sand in a bucket or a truck bed, drawn from what actually went into it.
//
// A load used to be one mesh scaled by how full it was, so every load looked the same. A LoadHeap is a small
// heightfield of sand in the container's own frame: each catch or scoop lays its sand where it landed (a peak there),
// the heap slumps to its kind's angle of repose (wet sand stands steeper and stays lumpy), every column keeps the
// colour of what lies on top (mixed kinds, damp patches), a swing or a bump slops it toward one side and over the lip,
// and a dump takes it from the lip end first so the rest slides down after it. The continuous bulk carries
// all volume. Nearby loads add a collision layer and a wetted contact line.
//
// The machine keeps its own load (the sand's true amount, as before); the heap follows it:
//   const heap = new LoadHeap({ w, l, nx, nz, cap, fullH, wallH, lip, floor })   in the container's frame:
//     x across (-w/2..w/2), z along (0..l), y up from the floor; cap: the machine's capacity (load units); fullH: the
//     heap's mean height when it holds cap; wallH: the sides' height (sand above it at an edge spills; wallX, wallZ0,
//     wallZ1: the sides, the z = 0 end and the z = l end where they differ); lip: the end the
//     sand leaves by ('z0' or 'z1'); floor(x, z): the floor's height there (default flat 0)
//   parent.add(heap.mesh)
//   heap.hit(x, z)                            where the last grain or scoop landed (container frame), for the next add
//   heap.sync(load, moist, mat, tilt)         once a frame: adds what came in at the last hit, takes what left from the
//                                             lip end; tilt (radians, lip end down) slides it toward the lip first
//   heap.slosh(ax, az)                        before sync: the container's acceleration this frame (m/s2, its frame):
//                                             the heap leans away from it; returns the sand pushed over a wall (load
//                                             units, 0 most frames), where in heap.sx, heap.sz; the machine throws it
//                                             as grains and calls heap.poured(v) with what left its load
//   heap.gravity(dx, dy, dz)                  for a container that turns (a bucket): world down in its frame
//   heap.surfaceAt(x, z)                      the sand's top there (container frame; -1e9 off the heap's area)
//   heap.pick(out)                            a column at the lip end that has sand (x into out.x), for a dump's stream
//   heap.draw()                               rebuilds the mesh if the sand moved (call after sync and slosh)

import * as THREE from 'three';
import { GrainLayer, field, noise } from './granular.js';
import { SoftLoad, softKind } from './softload.js';
import { Paste } from './paste.js';
import { cargoMaterial, cargoTypes } from './cargolook.js';
import { GROUND, GRADES, strengthAt, stoneKind, depositShape, depositWeight } from './materials.js';

const _c = new THREE.Color(), _wet = new THREE.Color(), _hv = new THREE.Vector3();
// slosh: a lean (push over g) under SLOSH_HOLD spills nothing; past it, this share of an edge's sand over the wall per
// frame per unit of lean past the most it has already slumped to goes over (tools/world/loadheap.mjs: a full bucket's
// swing loses under 5%, a hard stop dumps, a truck's ordinary haul loses a little once)
const SLOSH_HOLD = 0.05, SLOSH_K = 1.5, SLOSH_HARD = 0.3;   // (0.3 g: about the hardest an ordinary start, stop or turn
// pushes a truck; tools/world/loadheap.mjs and the truck-assist run, where it leans 0.2 g at most 9 frames in 10)
let SEEDS = 0;
const DI = [1, -1, 0, 0, 1, 1, -1, -1], DJ = [0, 0, 1, -1, 1, -1, 1, -1];

export class LoadHeap {
  constructor(o) {
    this.w = o.w; this.l = o.l; this.nx = o.nx || 12; this.nz = o.nz || 16;
    this.cap = o.cap; this.fullH = o.fullH; this.wallH = o.wallH ?? 1e9;
    // the walls' tops, each side its own where they differ (a loader's bucket: high back and sides, the lip at the floor)
    this.hold = o.hold ?? SLOSH_HOLD;   // the lean it shrugs off (a digger's bucket: 0.6, the most a swing leans it, so its swing
    // spills nothing: the crew's checks want nothing beside the dig, and the sand stays in for the truck)
    this.wX = o.wallX ?? this.wallH; this.wZ0 = o.wallZ0 ?? this.wallH; this.wZ1 = o.wallZ1 ?? this.wallH; this.lip = o.lip || 'z0';
    this.floorFn = o.floor || null;
    const nx = this.nx, nz = this.nz, N = nx * nz;
    this.dx = this.w / nx; this.dz = this.l / nz;
    // a column of h (metres) holds h * per of load
    this.per = this.cap / (this.fullH * N);
    this.h = new Float32Array(N); this.fl = new Float32Array(N);
    this.substrate=new Array(N);
    this.covered=new Float32Array(N);this.patch=new Float32Array(N);
    this.hummock=new Float32Array(N);
    this.look = new Float32Array(N*4);
    this.kind=new Uint8Array(N);
    this.impacts=new Float64Array(64*5);this.hitCount=0;
    this.flowX=new Float32Array(N); this.flowZ=new Float32Array(N);
    this.detail=true; this.motion=0; this.frameDt=1/60;
    this.texture = new Float32Array(N * 3);
    this.families = new Float32Array(N * 3);
    this.col = new Float32Array(N * 3); this.wet = new Float32Array(N); this.lump = new Float32Array(N); this.tn = new Float32Array(N).fill(0.75); this.ch = new Float32Array(N);
    this.tmp = new Float32Array(N); this.top = new Float32Array(N); this.kd = new Float32Array(8); this.kt = new Float32Array(8);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) this.fl[j * nx + i] = this.floorFn ? this.floorFn(this.cx(i), this.cz(j)) : 0;
    this.total = 0; this.hx = 0; this.hz = this.l / 2; this.hasHit = false;
    this.leanX = 0; this.leanZ = 0; this.pk = new Float32Array(4); this.sx = 0; this.sz = 0; this.owe = 0; this.gx0 = 0; this.gz0 = 0; this.gX = 0; this.gZ = 0;
    this.pv = 1; this.pr = 2.3; this.rk = 1; this.cf = 1; this.lv = 1; this.ea = 1; this.ec = 1; this.es = 0; this.nc = 1; this.co = new Float32Array(8); this.fr = 0; this.lph = 0; this.idle = 99; this.px = 0; this.pz = this.l / 2; this.ox = 0; this.oz = 0;
    this.dirty = true; this.rng = o.seed || ((Math.imul(++SEEDS, 0x85ebca6b) ^ (simDice() * 4294967296)) | 1);   // (its own dice, each game its own)
    // the mesh: (nx+1) x (nz+1) corners
    // Close the exposed cut at the lip down to the shell. The perimeter
    // follows the curved floor, even when the bucket tips towards the camera.
    const topCount=(nx+1)*(nz+1), edge=this.edge=[];
    for(let i=0;i<nx;i++) edge.push(i);
    for(let j=0;j<nz;j++) edge.push(j*(nx+1)+nx);
    for(let i=nx;i>0;i--) edge.push(nz*(nx+1)+i);
    for(let j=nz;j>0;j--) edge.push(j*(nx+1));
    const V = topCount + edge.length;
    this.foot = new Float32Array(topCount);
    for(let j=0;j<=nz;j++)for(let i=0;i<=nx;i++)
      this.foot[j*(nx+1)+i] = this.floorFn ? this.floorFn(i*this.dx-this.w/2,j*this.dz) : 0;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(V * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(V * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('surfaceLook',new THREE.BufferAttribute(new Float32Array(V*4),4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('families', new THREE.BufferAttribute(new Float32Array(V * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('cargo', new THREE.BufferAttribute(new Float32Array(V * 4), 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(V * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.transfer=[g.attributes.families,g.attributes.cargo,g.attributes.surfaceLook];
    const idx = new Uint16Array((nx * nz + edge.length) * 6);
    let m = 0;
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
      idx[m++] = a; idx[m++] = c; idx[m++] = b; idx[m++] = b; idx[m++] = c; idx[m++] = d;
    }
    for(let k=0;k<edge.length;k++){
      const n=(k+1)%edge.length;
      idx[m++]=edge[k]; idx[m++]=edge[n]; idx[m++]=topCount+k;
      idx[m++]=edge[n]; idx[m++]=topCount+n; idx[m++]=topCount+k;
    }
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    this.mesh = new THREE.Mesh(g, cargoMaterial(this));
    this.mesh.name = 'loadHeap'; this.mesh.castShadow = true; this.mesh.receiveShadow = true; this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.cv = new Float32Array(V);   // corner heights (top of the sand, or under the floor where there is none)
  }

  cx(i) { return -this.w / 2 + (i + 0.5) * this.dx; }
  cz(j) { return (j + 0.5) * this.dz; }
  rnd() { let s = this.rng; s ^= s << 13; s ^= s >>> 17; s ^= s << 5; this.rng = s; return ((s >>> 0) % 100000) / 100000; }

  hit(x, z) { this.hx = x; this.hz = z; this.hasHit = true; }
  // Capture the accepted amount only. Impacts on opposite sides or with
  // different recipes in one frame must not collapse onto the last hit.
  accepted(amount,wet,kind){
    if(!this.hasHit || !(amount>0) || this.hitCount>=64 || !(kind>=0))return;
    const p=this.impacts, i=5*this.hitCount++;
    p[i]=amount;p[i+1]=wet;p[i+2]=kind;p[i+3]=this.hx;p[i+4]=this.hz;
  }
  // the same from a world point (the particle sand, mpm.js, catching a grain on the steel): where it landed, heap frame
  hitWorld(X, Y, Z) {
    const v = this.mesh.worldToLocal(_hv.set(X, Y, Z));
    const ex = this.w * 0.42;
    this.hit(Math.max(-ex, Math.min(ex, v.x)), Math.max(this.l * 0.08, Math.min(this.l * 0.92, v.z)));
  }

  // the angle of repose of what lies in a column: its kind's, steeper damp, slumping when soaked
  tanAt(q) { return this.tn[q]; }

  // Re-roll only on an empty container. Material resting in it must keep
  // its features through pauses, zoom changes and subsequent top-ups.
  freshSurface(){
    this.seed=(this.rng^Math.imul(this.sequence=(this.sequence||0)+1,0x85ebca6b))>>>0;
    const seed=this.seed;
    this.covered.fill(0);this.substrate.fill(null);
    this.layer.seed=seed;
    this.mesh.material.userData.origin.value.set(noise(seed)*34,noise(seed+1)*34);
    const size=Math.min(this.w,this.l);
    for(let j=0,q=0;j<this.nz;j++)for(let i=0;i<this.nx;i++,q++){
      const x=this.cx(i)/size,z=this.cz(j)/size;
      this.patch[q]=field(seed,x*4,z*4);
      this.hummock[q]=.65*field(seed+5,x*2.6,z*2.6)+.35*field(seed+34,x*7,z*7);
    }
  }

  // Spread a catch around its actual impact. The envelope samples
  // different shoulders on each load, then normalises to the accepted amount.
  // Store the buried mineral surface in local bed coordinates. This is a
  // visual interface in a column, never extra volume in the load ledger.
  capStone(q,mat,depth){
    if(depth<=.001 || stoneKind(mat) || !stoneKind(this.kind[q]))return;
    const i=3*q,j=4*q;
    this.substrate[q]={height:depth,kind:this.kind[q],wet:this.wet[q],
      color:this.col.slice(i,i+3),texture:this.texture.slice(i,i+3),
      family:this.families.slice(i,i+3),look:this.look.slice(j,j+4),
      slope:this.tn[q],cohesion:this.ch[q],below:this.substrate[q]};
    this.kind[q]=mat;
    this.layer.rebuild=true;
  }
  exposeStone(q){
    let old=this.substrate[q];
    if(!old || this.h[q]>old.height+1e-6)return;
    while(old.below && this.h[q]<=old.below.height+1e-6)old=old.below;
    this.substrate[q]=old.below;
    this.kind[q]=old.kind;this.wet[q]=old.wet;
    this.col.set(old.color,q*3);this.texture.set(old.texture,q*3);
    this.families.set(old.family,q*3);this.look.set(old.look,q*4);
    this.tn[q]=old.slope;this.ch[q]=old.cohesion;
    this.layer.rebuild=true;
  }
  add(vol, x, z, moist, mat) {
    if (!(vol > 0)) return;
    if(!GROUND[mat])mat=0;
    const nx = this.nx, nz = this.nz, g = GROUND[mat];
    const gc = (mat===8 ? GROUND[1] : g).col, type = cargoTypes[mat] || cargoTypes[0];
    const blend = Math.min(2, Math.max(0, moist * 2)), loIndex = blend < 1 ? 0 : 1;
    _c.set(gc[loIndex]).lerp(_wet.set(gc[loIndex+1]), blend-loIndex);
    const tn = 0.9 + this.rnd() * 0.2;
    // its kind's angle of repose for a fresh heap: dry, damp (steepest), soaked (slumps)
    const grade=GRADES[mat]||GRADES[0], ang=strengthAt(mat,g.loose,moist);
    // (gravel rolls: its pieces run on past where sand would stop, so its heap lies lower and wider)
    const liquid = g.name==='asphalt emulsion', paste = type[9];
    const tA = liquid ? .001 : Math.tan(ang * Math.PI / 180) * (.77-.26*paste) * this.pv * (1 - 0.12 * (g.roll || 0));
    // how far past that it holds before it gives (its cohesion: a dry sand bite keeps a soft hump, damp soil a lump)
    const attached=this.mesh.children.length;
    this.layer ??= new GrainLayer(this);
    if(this.total<=1e-6)this.freshSurface();
    if(softKind(mat)){
      this.soft=true;
      this.skin??=new SoftLoad(this);
      if(this.skin.seed!==this.seed)this.skin.reseed(this);
      if(paste>.3)this.skin.hit(x,z,vol/this.cap);
    }
    this.layer.rebuild=true;
    this.motion=.82;
    if(paste>.1){
      this.paste ??= new Paste(this);
      this.paste.hit(this,x,z,vol,paste);
    }
    // The renderer skips sleeping vehicle roots. Newly attached meshes
    // still need the parked bucket's transform on their very first frame.
    if(attached!==this.mesh.children.length)this.mesh.updateWorldMatrix(true,true);
    const cA = .018 * Math.min(this.dx,this.dz) * (1-paste) * (g.coh || 2) * (0.5 + Math.min(1, moist) * 1.5) * this.cf;   // (this.cf: each pour packs its own way)
    // Distribute bulk prefills over their footprint. A whole bite arriving
    // in a single frame should never build a needle several metres high.
    const form=depositShape(mat,moist);
    const r = form.width*Math.max(Math.max(this.dx,this.dz)*this.pr*this.rk*(.85+this.rnd()*.3),
      Math.min(this.w,this.l)*(.68*Math.sqrt(vol/this.cap)+.46*paste));
    const ci = (x + this.w / 2) / this.dx - 0.5, cj = z / this.dz - 0.5;
    const elongation=this.ea*(1+grade.spread*(.16+.66*noise(this.seed+53)));
    const rc = Math.ceil(r*elongation*1.32 / Math.min(this.dx, this.dz)) + 1;
    let sw = 0;
    const T = this.tmp;
    for (let j = Math.max(0, Math.floor(cj) - rc); j <= Math.min(nz - 1, Math.ceil(cj) + rc); j++) for (let i = Math.max(0, Math.floor(ci) - rc); i <= Math.min(nx - 1, Math.ceil(ci) + rc); i++) {
      const ex = (i - ci) * this.dx, ez = (j - cj) * this.dz, eu = ex * this.ec + ez * this.es, ev = ez * this.ec - ex * this.es;
      const q=j*nx+i;
      const ax=Math.abs(eu/elongation),az=Math.abs(ev*elongation);
      const d=((1-form.block)*Math.hypot(ax,az)+form.block*Math.max(ax,az))/(r*(1+grade.spread*.6*this.patch[q]));
      const wv=d<1 ? depositWeight(d,this.hummock[q],form)*(.8+.4*this.rnd()) : 0;
      T[q] = wv; sw += wv;
    }
    if (sw <= 0) { const i = Math.min(nx - 1, Math.max(0, Math.round(ci))), j = Math.min(nz - 1, Math.max(0, Math.round(cj))); T[j * nx + i] = 1; sw = 1; }
    const dh = vol / this.per;   // metres of column, summed over the cells
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const q = j * nx + i, wv = T[q]; if (!wv) continue;
      T[q] = 0;
      const a = dh * wv / sw, h0 = this.h[q], k = a / (h0 + a + 1e-6);
      if(a>.00005)this.capStone(q,mat===8?1:mat,h0);
      this.h[q] = h0 + a;
      this.covered[q]+=a;
      const skinDepth=.006+.44*grade.radius;
      // A veneer colours the visible surface, even on a deep older load.
      const surface=Math.max(k,1-Math.exp(-a/skinDepth));
      if(h0<.002 || surface>.33 || (mat!==this.kind[q] && a>skinDepth*(.07+.055*this.patch[q])))this.kind[q]=mat===8 ? 1 : mat;
      const spread=Math.min(.53,a*6.2)*(1-.73*paste);
      this.flowX[q]+=spread*(i-ci)/rc; this.flowZ[q]+=spread*(j-cj)/rc;
      // the top takes the colour of what fell on it
      const c3 = q * 3;
      for(let j=0;j<4;j++) this.look[4*q+j]+=(type[6+j]-this.look[4*q+j])*surface;
      for (let j=0; j<3; j++) this.families[c3+j] += (type[j+3]-this.families[c3+j])*surface;
      for (let j=0; j<3; j++) this.texture[c3+j] += (type[j]-this.texture[c3+j])*surface;
      this.col[c3] += (_c.r * tn - this.col[c3]) * surface; this.col[c3 + 1] += (_c.g * tn - this.col[c3 + 1]) * surface; this.col[c3 + 2] += (_c.b * tn - this.col[c3 + 2]) * surface;
      this.wet[q] += (moist - this.wet[q]) * surface;
      const local=tA*(1+grade.spread*.71*this.hummock[q]);
      this.tn[q] += (local - this.tn[q]) * k; this.ch[q] += (cA - this.ch[q]) * k;
      // clods: a few centimetres in a dry load, fist-sized lumps in a wet one (each deposit its own)
      this.lump[q] = Math.min((1-paste)*(.018 + .046 * moist) * (g.lump || 1), this.lump[q] + a * (0.25 + moist) * (g.lump || 1) * this.rnd() * 3);
    }
    this.total += vol;
    this.dirty = true;
  }

  // take vol from the lip end (the columns nearest the lip first, across the row by how much each holds)
  take(vol) {
    const nx = this.nx, nz = this.nz;
    let left = Math.min(vol, this.total);
    this.total -= left;
    this.motion=.72;
    if(this.paste)this.paste.life=Math.max(.9,this.paste.life);
    if(this.layer)this.layer.rebuild=true;
    for (let r = 0; r < nz && left > 1e-9; r++) {
      const j = this.lip === 'z0' ? r : nz - 1 - r;
      let row = 0;
      for (let i = 0; i < nx; i++) row += this.h[j * nx + i];
      if (row <= 0) continue;
      const need = left / this.per, f = Math.min(1, need / row);
      for (let i = 0; i < nx; i++) { const q = j * nx + i; this.h[q] -= this.h[q] * f; this.exposeStone(q); if (this.h[q] < 1e-5) { this.h[q] = 0; this.lump[q] = 0; } }
      left -= row * f * this.per;
    }
    if (this.total < 1e-6) { this.total = 0; this.h.fill(0); this.lump.fill(0); this.substrate.fill(null);
      this.flowX.fill(0);this.flowZ.fill(0);this.layer?.clear();this.paste?.clear();this.motion=0;
      this.soft=false;this.skin?.update(this); }
    this.dirty = true;
  }

  // follow the machine's load: in at the last hit, out at the lip; tilt slides the heap toward the lip
  sync(load, moist, mat, tilt = 0) {
    // Use the incoming scoop for the new surface, even when a different
    // material still accounts for most of the load.
    if (this.inbound != null && load > this.total) {
      mat = this.inbound;
      moist = this.inboundWet ?? moist;
    }
    this.inbound = this.inboundWet = null;
    if (this.owe > load) this.owe = load;
    const d = load - this.owe - this.total;
    if (d > 1e-4) {
      this.pk.fill(0);   // (fresh sand on top has not slumped to any lean yet)
      // a new pour (a bite, a bucketful) after a pause: its own spread and angle (dry sand runs out flat one bucketful,
      // stands in a tight peak the next), and where nothing says where it lands, its own spot that wanders a little
      // while it runs in (not a fresh random spot each frame: those average out to one mound in the middle every time)
      if (this.idle > 40 || this.total <= 1e-6) {
        if (this.total <= 1e-6) this.lv = 0.9 + this.rnd() * 0.2;   // (each load its own: how steep it stands as a whole)
        this.pv = this.lv * (0.92 + this.rnd() * 0.16); this.pr = 1.4 + this.rnd() * 1.8; this.cf = 0.6 + this.rnd() * 0.9;
        this.px = (this.rnd() - 0.5) * this.w * 0.6; this.pz = this.l * (0.25 + this.rnd() * 0.5);
        // (and it comes in to one side of where it is aimed: a bite catches more on one side, a bucketful tips
        // off the high side of the bucket first)
        this.ox = (this.rnd() - 0.5) * this.w * (this.l < 1.5 ? 0.4 : 0.12); this.oz = (this.rnd() - 0.5) * this.l * (this.l < 1.5 ? 0.35 : 0.2);   // (a bucket catches a bite far more unevenly)
        // (not in a bucket with an open lip, a loader's: its bite comes in across the cutting edge, and its own dice,
        // loaderbase.js, already vary each scoop)
        if (this.wZ1 < 0.1 || this.wZ0 < 0.1) this.ox = this.oz = 0;
        // (row 78, each kind its own look: what sticks together comes in as clods, each landing in its own spot, so a
        // bucket of clay is two to four lumps, damp soil or wet sand one or two, dry sand and gravel one smooth heap)
        const gm = GROUND[mat | 0] || GROUND[0], stick = Math.min(1, (gm.coh || 2) / 12 + Math.max(0, moist - 0.3));
        this.nc = 1 + Math.floor(this.rnd() * (1 + 3 * stick * (gm.chunk || 0.5)));
        if (this.nc > 4) this.nc = 4;
        this.rk = this.nc > 1 ? 0.5 + 0.2 * this.rnd() : 1;
        for (let c = 0; c < this.nc; c++) { const sx = this.nc > 1 ? 0.4 : 0.12, sz = this.nc > 1 ? 0.4 : 0.3; this.co[c * 2] = (this.rnd() - 0.5) * this.w * sx; this.co[c * 2 + 1] = (this.rnd() - 0.5) * this.l * sz; }
        if (this.total <= 1e-6) this.lph = this.rnd() * 6.283;
        // (and each pour runs out further one way than the other: loose dry stuff most, clods hardly)
        const ang = this.rnd() * Math.PI; this.ec = Math.cos(ang); this.es = Math.sin(ang); this.ea = this.l < 1.5 ? 1 + this.rnd() * 0.7 * (1 - 0.6 * stick) : 1;   // (and its lumps in their own places)
      }
      this.idle = 0;
      let x = this.hx + this.ox, z = this.hz + this.oz;
      if (!this.hasHit) {
        this.px = Math.max(-this.w * 0.35, Math.min(this.w * 0.35, this.px + (this.rnd() - 0.5) * this.dx * 0.6));
        this.pz = Math.max(this.l * 0.15, Math.min(this.l * 0.85, this.pz + (this.rnd() - 0.5) * this.dz * 0.6));
        x = this.px; z = this.pz;
      }
      // (a little scatter round the hit: grains don't all land on one spot)
      x = Math.max(-this.w * 0.45, Math.min(this.w * 0.45, x + (this.rnd() - 0.5) * this.dx * 2));
      z = Math.max(this.l * 0.05, Math.min(this.l * 0.95, z + (this.rnd() - 0.5) * this.dz * 2));
      if (this.l < 1.5 || (this.nc > 1 && !this.hasHit)) {   // (in a bucket, even one heap lands off to its own side; in a bed, sand lies where its grain landed)
        const c = ((this.fr++ / 4) | 0) % this.nc; x = Math.max(-this.w * 0.3, Math.min(this.w * 0.3, x + this.co[c * 2])); z = Math.max(this.l * 0.15, Math.min(this.l * 0.85, z + this.co[c * 2 + 1])); }   // (kept off the walls: a heap moved to a wall would go over it at the first swing)
      let pending=d;
      for(let i=0;i<5*this.hitCount && pending>1e-9;i+=5){
        const p=this.impacts,v=Math.min(pending,p[i]);
        this.add(v,p[i+3],p[i+4],p[i+1],p[i+2]);
        pending-=v;
      }
      if(pending>1e-9)this.add(pending, x, z, moist, mat | 0);
      // Large transfers (including a prefilled hopper) must settle before
      // their first visible frame. Ordinary grains still use just two passes.
      if (d > this.cap*.12) {
        for (let i=0;i<20;i++) { this.relax(); if (!this.settling) break; }
      }
      this.hasHit = false;
    } else { this.idle++; if (d < -1e-4) this.take(-d); }
    this.hitCount=0;
    if (this.total <= 0) { this.mesh.visible = false; return; }
    const lz = this.lip === 'z0' ? -1 : 1;
    this.relax((tilt > 0.02 ? -lz * Math.tan(Math.min(tilt, 1.2)) : 0) + this.gZ, this.leanX + this.gX, this.leanZ);
  }

  // which way is down, for a container that turns every way (a bucket): world down (dx, dy, dz) in the heap's frame,
  // as the mesh's worldToLocal gives it (dy < 0 while its open side faces up). The heap slides that way.
  gravity(dx, dy, dz) {
    const k = dy < -0.2 ? -1 / dy : 5;
    this.gX = Math.max(-1.2, Math.min(1.2, -dx * k)); this.gZ = Math.max(-1.2, Math.min(1.2, -dz * k));
  }

  // slump: sand higher than its angle of repose over a neighbour runs down into it (a few passes; less once still).
  // sz0: the floor's slope along z (the bed tipped), lx, lz: the lean from a push
  relax(sz0 = 0, lx = 0, lz = 0) {
    const nx = this.nx, nz = this.nz, H = this.h, F = this.fl;
    const gz = sz0 + lz, gx = lx;
    // still, and leaning no more than when it last settled: nothing to do
    if (!this.dirty && !this.settling && Math.abs(gz - this.gz0) < 0.01 && Math.abs(gx - this.gx0) < 0.01) return;
    if(Math.abs(gx-this.gx0)+Math.abs(gz-this.gz0)>.025)this.motion=.72;
    this.gx0 = gx; this.gz0 = gz;
    let moved = 0;
    const KD = this.kd, KT = this.kt, T = this.top, L = this.lump, C = this.col, W = this.wet, TN = this.tn, CH = this.ch;
    for (let k = 0; k < 8; k++) { const ex = DI[k] * this.dx, ez = DJ[k] * this.dz; KD[k] = Math.hypot(ex, ez); KT[k] = gx * ex + gz * ez; }   // (the lean lowers the far side)
    for (let q = 0; q < T.length; q++) T[q] = F[q] + H[q] + L[q] * 0.5;
    for (let pass = 0; pass < 2; pass++) {
      for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
        const q = j * nx + i; if (H[q] <= 0) continue;
        const t = TN[q], c = CH[q];
        // A finite yield stress holds paste on the wall. Past yield it
        // shears more easily. Thin binder levels much faster than wet clay.
        const paste=this.look[4*q+3], edge=!i||!j||i===nx-1||j===nz-1;
        const hold=paste>.1 && paste<.97 ? paste*(edge ? .029:.008) : 0;
        // to each of the 8 round it (the diagonals too, so a heap comes out round, not a pyramid): what stands over
        // the slope it can hold there runs down
        for (let k = 0; k < 8; k++) {
          const ii = i + DI[k], jj = j + DJ[k];
          if (ii < 0 || jj < 0 || ii >= nx || jj >= nz) continue;
          const p = jj * nx + ii;
          const drop = T[q] - T[p] - KT[k] - t * KD[k] - c - hold;
          if (drop <= 1e-4) continue;
          const mobility=hold ? .26+.74*drop/(drop+.063) : 1;
          const available=this.substrate[q]?Math.max(0,H[q]-this.substrate[q].height):H[q];
          const m = Math.min(available, drop * (k < 4 ? 0.18 : 0.09)*mobility);
          if(m<=0){this.exposeStone(q);break;}
          const impulse=Math.min(.16,m*1.12);
          this.flowX[q]+=DI[k]*impulse;this.flowZ[q]+=DJ[k]*impulse;
          this.flowX[p]+=DI[k]*impulse;this.flowZ[p]+=DJ[k]*impulse;
          if(m>.00005)this.capStone(p,this.kind[q],H[p]);
          if(H[p]<.0001 || m>H[p])this.kind[p]=this.kind[q];
          if(H[p]<.001 && this.layer)this.layer.rebuild=true;
          this.covered[p]+=m;
          H[q] -= m; H[p] += m; T[q] -= m; T[p] += m; moved += m;
          const kq = m / (H[p] + 1e-6), face=Math.max(kq,1-Math.exp(-m/(.009+GRADES[this.kind[q]].radius*.5))), q3 = q * 3, p3 = p * 3;
          C[p3] += (C[q3] - C[p3]) * face; C[p3 + 1] += (C[q3 + 1] - C[p3 + 1]) * face; C[p3 + 2] += (C[q3 + 2] - C[p3 + 2]) * face;
          for(let i=0;i<4;i++) this.look[4*p+i]+=(this.look[4*q+i]-this.look[4*p+i])*face;
          for (let i=0; i<3; i++) this.families[p3+i] += (this.families[q3+i]-this.families[p3+i])*face;
          for (let i=0; i<3; i++) this.texture[p3+i] += (this.texture[q3+i]-this.texture[p3+i])*face;
          W[p] += (W[q] - W[p]) * face; TN[p] += (TN[q] - TN[p]) * kq; CH[p] += (CH[q] - CH[p]) * kq;
          if(this.substrate[q] && H[q]<=this.substrate[q].height+1e-6){this.exposeStone(q);break;}
          if (H[q] <= 0) break;
        }
      }
    }
    this.settling = moved > .0005;
    if (moved > 1e-4) this.dirty = true;
  }

  // a push: the container's acceleration in its own frame (m/s2; braking is az < 0 along a forward +z). The heap leans
  // away from it (sand runs to the front on a hard stop, to the outside on a turn); what then stands over a wall at the
  // edge goes over it. Returns that sand (load units, 0 most frames); where it went over: heap.sx, heap.sz. The machine
  // throws it out as grains (grains.pourLoad) and calls heap.poured(v) with what actually left the load.
  slosh(ax, az, hold=this.hold) {
    this.leanX += (Math.max(-0.6, Math.min(0.6, ax / 9.8)) - this.leanX) * 0.3;
    this.leanZ += (Math.max(-0.6, Math.min(0.6, az / 9.8)) - this.leanZ) * 0.3;
    if (Math.abs(this.leanX) < 0.02) this.leanX = 0;
    if (Math.abs(this.leanZ) < 0.02) this.leanZ = 0;
    if (this.total <= 0 || (!this.leanX && !this.leanZ)) return 0;
    const nx = this.nx, nz = this.nz, H = this.h, F = this.fl;
    // only over the walls on the downhill side of the lean (the sand runs away from the push: +lean to -x / -z), and
    // only as much as the lean is past what the heap shrugs off: a normal swing dribbles a little, a hard stop dumps
    // and only once for a lean it has already slumped to: sand that went over on a stop leaves the heap lying at the
    // slope that stop allows, so the next stop as hard spills nothing more, a harder one only what that extra lean moves
    // (a real load settles on the first few starts, stops and turns and then rides; before, every frame of a steady
    // lean took a share of what stood over the wall, so a truck lost 12% of a load on an ordinary haul)
    const PK = this.pk, kx = this.leanX > 0 ? 0 : 1, kz = this.leanZ > 0 ? 2 : 3;
    // A curled bucket banks the load against the back. A push towards
    // its lip must overcome the opposing component of gravity first.
    // Relaxation already handles a downhill surface. Count it only once.
    const lateral = Math.max(0,Math.abs(this.leanX)+Math.min(0,this.gX*Math.sign(this.leanX)));
    const longitudinal = Math.max(0,Math.abs(this.leanZ)+Math.min(0,this.gZ*Math.sign(this.leanZ)));
    const ex = lateral - Math.max(hold, PK[kx]), ez = longitudinal - Math.max(hold, PK[kz]);
    // past SLOSH_HARD (a hard stop, a quick swerve) the heap can't lie still at any slope and keeps running over for
    // as long as the lean lasts (never below the heap's own hold: a digger's bucket, hold 0.6, still spills nothing)
    const hard = Math.max(hold, SLOSH_HARD);
    const fx = Math.min(0.35, (Math.max(0, ex) + Math.max(0, lateral - hard)) * SLOSH_K);
    const fz = Math.min(0.35, (Math.max(0, ez) + Math.max(0, longitudinal - hard)) * SLOSH_K);
    if (ex > 0) PK[kx] = lateral;
    if (ez > 0) PK[kz] = longitudinal;
    if (!fx && !fz) return 0;
    const iD = this.leanX > 0 ? 0 : nx - 1, jD = this.leanZ > 0 ? 0 : nz - 1;
    let out = 0, sx = 0, sz = 0;
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const f = (fx && i === iD ? fx : 0) + (fz && j === jD ? fz : 0);
      if (!f) continue;
      const wt = j === 0 ? this.wZ0 : j === nz - 1 ? this.wZ1 : this.wX;
      const q = j * nx + i, over = F[q] + H[q] - wt;
      if (over <= 0) continue;
      const m = Math.min(H[q], over * f);
      H[q] -= m; this.exposeStone(q); out += m; sx += this.cx(i) * m; sz += this.cz(j) * m;
    }
    if (out <= 0) return 0;
    this.sx = sx / out; this.sz = sz / out;
    const v = out * this.per;
    this.total = Math.max(0, this.total - v);
    this.owe += v;
    this.dirty = true;
    return v;
  }
  // what of a spill actually left the machine's load (the rest leaves later; until then sync doesn't lay it back)
  poured(v) { this.owe = Math.max(0, this.owe - v); }

  surfaceAt(x, z) {
    const i = Math.floor((x + this.w / 2) / this.dx), j = Math.floor(z / this.dz);
    if (i < 0 || j < 0 || i >= this.nx || j >= this.nz) return -1e9;
    const q = j * this.nx + i;
    if (!this.mesh.visible || !this.h[q]) return this.fl[q]+this.h[q];
    if(this.skin?.mesh.visible)return this.skin.at(x,z,this);
    // Catch at the same two triangles the player sees.
    const a=j*(this.nx+1)+i,b=a+1,c=a+this.nx+1,d=c+1,v=this.cv;
    const u=(x+this.w/2)/this.dx-i,t=z/this.dz-j;
    return u+t<=1 ? v[a]*(1-u-t)+v[b]*u+v[c]*t : v[b]*(1-t)+v[c]*(1-u)+v[d]*(t+u-1);
  }

  pick(out) {
    const nx = this.nx, nz = this.nz;
    for (let r = 0; r < nz; r++) {
      const j = this.lip === 'z0' ? r : nz - 1 - r;
      let row = 0;
      for (let i = 0; i < nx; i++) row += this.h[j * nx + i];
      if (row <= 1e-5) continue;
      let u = this.rnd() * row;
      for (let i = 0; i < nx; i++) { u -= this.h[j * nx + i]; if (u <= 0) { out.x = this.cx(i) + (this.rnd() - 0.5) * this.dx; out.h = this.h[j * nx + i]; out.kind=this.kind[j*nx+i]; return true; } }
    }
    return false;
  }

  // Camera culling only controls visual detail. Bulk transport runs for
  // distant work and never depends on the number of visible instances.
  setDetail(on,dt){
    this.frameDt=Math.max(1/240,Math.min(.05,dt));
    if(this.detail===on)return;
    this.detail=on;
    if(!on && this.skin)this.skin.update(this);
    if(this.layer && !on){
      this.layer.shadow.image.data.fill(255);
      this.layer.shadow.needsUpdate=true;
    }
    if(this.layer){
      this.layer.batch.mesh.visible=on;
      if(on)this.layer.rebuild=true;
    }
    if(on && this.total>0){this.dirty=true;this.motion=.55;this.draw();}
  }
  tickLayer(){
    if(!this.layer)return;
    this.layer.batch.mesh.visible=this.detail;
    if(this.detail && this.total>0)this.layer.update(this.frameDt);
    else this.layer.rebuild=true;
    this.flowX.fill(0);this.flowZ.fill(0);
    this.motion=Math.max(0,this.motion-this.frameDt);
  }
  draw() {
    if(this.paste?.life && this.total>0){
      this.paste.step(this,this.frameDt);
      this.dirty=true;
    }
    if (!this.dirty) {
      if(this.motion>0)this.tickLayer();
      return;
    }
    this.dirty = false;
    const nx = this.nx, nz = this.nz, H = this.h, F = this.fl, L = this.lump, cv = this.cv;
    const g = this.mesh.geometry, pos = g.attributes.position.array, nor = g.attributes.normal.array, col = g.attributes.color.array;
    const cargo = g.attributes.cargo.array;
    let any = false;
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
      // the corner: mean of the sand round it; bare corners sit a little under the floor
      let s = 0, c = 0, f = 0, r = 0, gg = 0, b = 0, k = 0, soil=0, grit=0, detail=0, wet=0, gravel=0, rock=0, asphalt=0;
      let freq=0, rounded=0, fibre=0, paste=0;
      for (let b2 = -1; b2 <= 0; b2++) for (let a2 = -1; a2 <= 0; a2++) {
        const ii = i + a2, jj = j + b2; if (ii < 0 || jj < 0 || ii >= nx || jj >= nz) continue;
        const q = jj * nx + ii; f += F[q]; k++;
        if (H[q] > 1e-4) {
          freq+=this.look[4*q]; rounded+=this.look[4*q+1]; fibre+=this.look[4*q+2]; paste+=this.look[4*q+3];
          gravel+=this.families[q*3]; rock+=this.families[q*3+1]; asphalt+=this.families[q*3+2];
          soil+=this.texture[q*3]; grit+=this.texture[q*3+1]; detail+=this.texture[q*3+2]; wet+=this.wet[q];
          s += H[q] + L[q] * (.5+.5*this.patch[q]) +
            Math.min(H[q]*.26,GRADES[this.kind[q]].relief)*this.hummock[q]; c++; r += this.col[q * 3]; gg += this.col[q * 3 + 1]; b += this.col[q * 3 + 2]; }
      }
      const v = j * (nx + 1) + i, fl = f / k;
      // a corner on the heap's edge (some neighbours bare) sits lower, so the heap's rim slopes to the floor
      const floor=this.foot[v];
      cv[v] = c ? Math.max(floor+.001, fl+s/k) : floor-.009;
      if (c) {
        any = true;
        g.attributes.families.setXYZ(v,gravel/c,rock/c,asphalt/c);
        g.attributes.surfaceLook.setXYZW(v,freq/c,rounded/c,fibre/c,paste/c);
        const a = v*4;
        cargo[a]=soil/c; cargo[a+1]=grit/c; cargo[a+2]=detail/c; cargo[a+3]=wet/c;
        // Stable sub-cell relief. Only affect the display, never the load balance.
        const scale = Math.min(.023, s/k*.18) * (.68*grit+.48*soil)/c * (1-paste/c);
        if(paste>0 && this.paste)cv[v]+=this.paste.z[v]*paste/c;
        cv[v]=Math.max(floor+.001,cv[v]+scale*(2*noise(this.seed+v)-1));
        // Taper exposed edges to the lip. Retain the physical columns for
        // actual receiving, slosh and discharge through the opening.
        const slope=.69+.27*soil/c+.14*grit/c;
        const rim=Math.min(this.wX+slope*Math.min(i,nx-i)*this.dx,
          this.wZ0+slope*j*this.dz,this.wZ1+slope*(nz-j)*this.dz);
        cv[v]=Math.min(cv[v],Math.max(floor+.002,rim));
      }
      pos[v * 3] = -this.w / 2 + i * this.dx; pos[v * 3 + 1] = cv[v]; pos[v * 3 + 2] = j * this.dz;
      // Contact darkening at the shell and the toe of the heap.
      const gap=Math.min(i*this.dx,(nx-i)*this.dx,j*this.dz,(nz-j)*this.dz);
      const light=(1-.52*Math.exp(-gap/.084))*(1-.31*Math.exp(-Math.max(0,cv[v]-floor)/.045));
      if (c) { col[v*3]=r*light/c; col[v*3+1]=gg*light/c; col[v*3+2]=b*light/c; }
      else { col[v*3]=col[v*3+1]=col[v*3+2]=.032; }
    }
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
      const v = j * (nx + 1) + i;
      const hl = cv[i > 0 ? v - 1 : v], hr = cv[i < nx ? v + 1 : v], hd = cv[j > 0 ? v - nx - 1 : v], hu = cv[j < nz ? v + nx + 1 : v];
      const ax = hl - hr, az = hd - hu, ay = 2 * Math.min(this.dx, this.dz), l = Math.hypot(ax, ay, az);
      nor[v * 3] = ax / l; nor[v * 3 + 1] = ay / l; nor[v * 3 + 2] = az / l;
    }
    for(let i=0;i<this.edge.length;i++){
      const a=this.edge[i],b=this.foot.length+i;
      for(const attr of this.transfer)
        attr.copyAt(b,attr,a);
      pos[b*3]=pos[a*3];pos[b*3+1]=Math.min(cv[a],this.foot[a]-.003);pos[b*3+2]=pos[a*3+2];
      for(let t=0;t<3;t++) col[b*3+t]=col[a*3+t]*.51;
      g.attributes.normal.setXYZ(b,i<nx?0:i<nx+nz?1:i<2*nx+nz?0:-1,0,i<nx?-1:i<nx+nz?0:i<2*nx+nz?1:0);
    }
    g.attributes.surfaceLook.needsUpdate = true;
    g.attributes.families.needsUpdate = true;
    g.attributes.cargo.needsUpdate = true;
    g.attributes.position.needsUpdate = true; g.attributes.normal.needsUpdate = true; g.attributes.color.needsUpdate = true;
    this.mesh.visible = any;
    if(this.skin && any)this.skin.update(this);
    if(this.paste && any)this.paste.film(this,this.frameDt);
    if(any)this.tickLayer();
  }
}

// the floor of a bucket's inside, from its shell's inner face: pts [[z, y], ...] in order of z; z -> y
export function shellFloor(pts) {
  return (z) => {
    if (z <= pts[0][0]) return pts[0][1];
    for (let k = 1; k < pts.length; k++) if (z <= pts[k][0]) { const a = pts[k - 1], b = pts[k], t = (z - a[0]) / (b[0] - a[0] || 1); return a[1] + (b[1] - a[1]) * t; }
    return pts[pts.length - 1][1];
  };
}

// A bucket's heap, once a frame: down is wherever the bucket hangs (it turns every way), the bucket's own swing and
// jolts lean the heap and slop the top over the edge as real grains (from machine m's load, grains.pourLoad), and it
// follows m's load. Nothing made: two pooled vectors on the heap and the module's scratch.
const _bp = new THREE.Vector3(), _bd = new THREE.Vector3(), _bm = new THREE.Matrix4();
export function stepBucket(m, H, dt) {
  const M = H.mesh;
  if (m.load <= 0 && H.total <= 0) { M.visible = false; H.vOk = 0; return; }
  if (!H.p0) { H.p0 = new THREE.Vector3(); H.v0 = new THREE.Vector3(); H.vOk = 0; }
  M.updateWorldMatrix(true, false);
  _bm.copy(M.matrixWorld).invert();
  _bd.set(0, -1, 0).transformDirection(_bm);
  H.gravity(_bd.x, _bd.y, _bd.z);
  M.getWorldPosition(_bp);
  if (dt > 0) {
    _bd.copy(_bp).sub(H.p0).divideScalar(dt);
    if (H.vOk > 1) {
      const ax = (_bd.x - H.v0.x) / dt, ay = (_bd.y - H.v0.y) / dt, az = (_bd.z - H.v0.z) / dt, a = Math.min(40, Math.hypot(ax, ay, az));
      H.v0.copy(_bd);
      // A landing or sudden stop can throw a load. A single interpolated
      // frame of the suspension must not behave like prolonged braking.
      // Resolve in the bucket frame before filtering. Keep the liquid
      // floor and the stronger hold of enclosed tools.
      _bd.set(ax,ay,az).transformDirection(_bm).multiplyScalar(a);
      const blend=-Math.expm1(-dt/.065);
      H.ax+=(_bd.x-H.ax)*blend;H.az+=(_bd.z-H.az)*blend;
      const id=m.loadMat|0,g=GROUND[id];
      const slope=g && g.name!=='asphalt emulsion' ?
        Math.tan(strengthAt(id,g.loose,m.loadMoist||0)*Math.PI/180) : 0;
      const hold=Math.max(H.hold,Math.min(.29,.28*slope));
      const v=H.slosh(H.ax,H.az,hold);
      if (v > 0 && m.particles) {
        _bd.set(H.sx, H.sz < H.dz ? H.wZ0 : H.sz > H.l - H.dz ? H.wZ1 : H.wX, H.sz); M.localToWorld(_bd);
        H.poured(m.particles.grains.pourLoad(m, v, _bd.x, _bd.y, _bd.z, H.v0.x, H.v0.y, H.v0.z, 0.12, null, true));
      }
    } else { H.ax=H.az=0; H.v0.copy(_bd); H.vOk++; }
    H.p0.copy(_bp);
  }
  H.sync(inventory(m,GROUND).bulk, m.loadMoist || 0, m.loadMat | 0);
  H.draw();
}

// a machine's own dice (row 78: each bite its own depth, reach, drag and fill), so the game's dice stay as they were
export function dice(o) {
  let s = o._dice || (Math.imul(++SEEDS, 0x2545f491) | 1);
  s ^= s << 13; s ^= s >>> 17; s ^= s << 5; o._dice = s;
  return (s >>> 0) / 4294967296;
}
