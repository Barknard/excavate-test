// The Nature Preserve's ground, kept for the whole map: a coarse height grid (0.5 units in the basin, 4 elsewhere) that always exists,
// the kind of ground and its wetness per coarse cell, and the full 0.125 unit detail of every chunk that has been
// played on (dug, driven over, poured on). Chunks never played on are rebuilt from the coarse grid when needed, so
// the same seed always gives the same world (biomes.js lays the land out: the yard, the nine areas, the river, the
// lake and the tracks). Beside the heights it keeps the water's surface at every lattice point (WS: the lake's level,
// or the river's own where the river runs, which falls from its spring down to the lake). Beside the heights it keeps the rock under the loose ground (mountain and canyon: rock holds
// any slope), the kind of ground on top and under it, how packed and how wet it is, and where the water lies.
//
// Central basin: x from -96 to 96, z from -80 to 96 (192 x 176 units), cut into 16 x 16 unit chunks (12 x 11 of them).
// The yard sits round the world's middle (0, 0), which is a chunk corner, so a 64 x 64 sim window centred on the
// yard lines up with whole chunks. North is -z, east is +x.

import {Watershed} from './watershed.js';
import {BLOCK} from './sim.js';
import { RegionalWorld, seedYard, WATER_LEVEL, G, B, hash2, vnoise } from './biomes.js';
import { RainDamp } from './damp.js';
import { Geology } from './geology.js';
import { season } from './season.js';

export const CHUNK = 16;              // world units a chunk
export const FINE = 128;              // fine cells a chunk side (0.125 units, the sandbox's own cell)
export const CS = 4;                // coarse cell (world units)
export const CN = CHUNK / CS;         // coarse cells a chunk side
export const MAP_X0 = -960, MAP_Z0 = -880, NCX = 120, NCZ = 110;
export const MAP_X1 = MAP_X0 + NCX * CHUNK, MAP_Z1 = MAP_Z0 + NCZ * CHUNK;
export const LX = NCX * CN, LZ = NCZ * CN;   // coarse cells across the map (480 x 440)
export const BASE = 3.5;              // the ground level of the yard (the sandbox's fresh sand depth)
export const YARD = 72;               // the gravel yard: super-ellipse half-width from (0, 0)
export const PACK_MID = 128;
export const domain = { CS,CN,MAP_X0,MAP_Z0,MAP_X1,MAP_Z1,NCX,NCZ,LX,LZ };
export const basin = { CS:.5, CN:32, MAP_X0:-96, MAP_Z0:-80, MAP_X1:96, MAP_Z1:96, NCX:12, NCZ:11, LX:384, LZ:352 };
export const BX=(basin.MAP_X0-MAP_X0)/CHUNK, BZ=(basin.MAP_Z0-MAP_Z0)/CHUNK;
export const central=(x,z)=>x>=BX && x<BX+basin.NCX && z>=BZ && z<BZ+basin.NCZ;
import { KIND } from './materials.js';
const MAX_FINE = 48;                  // LRU cap on cached fine chunk details in RAM

// ---------------- the world (biomes.js makes it from the seed) ----------------
export const WATER = WATER_LEVEL;     // the lake and the puddles sit at this level (the river runs down to it: WS)
const GRASS_T = 0.06;                 // how thick the grass lies on the soil
// Row 55 winter (season.js): snow lies this thick over cold land, feathered via continuous snowProb() across warm
// hillsides and around the rounded super-ellipse yard apron and dirt tracks; dry enough to plow and pile as snow (SNOW_M)
const SNOW_T = 0.22, SNOW_M = 0.12;
const GROUND_LAYER = 0.004;           // as in sim.js: thinner than this, a top layer is not there at all
const STEEP = 0.6;                    // steeper than this (about 31 degrees) fresh ground is held by its rock

// Both regions use identical simulation cells. Only the distant sampling interval changes.
function lattice({ CS,CN,MAP_X0,MAP_Z0,MAP_X1,MAP_Z1,NCX,NCZ,LX,LZ }) {
const SUB = FINE / CN, SHIFT = Math.log2(SUB);
const CRW = [];
for (let s = 0; s < SUB; s++) {
  const t = (s + 0.5) / SUB;
  const t2 = t * t, t3 = t2 * t;
  CRW.push([-0.5 * t3 + t2 - 0.5 * t, 1.5 * t3 - 2.5 * t2 + 1, -1.5 * t3 + 2 * t2 + 0.5 * t, 0.5 * t3 - 0.5 * t2]);
}


// Catmull-Rom sample of a lattice (stride W) for fine cell (gi, gj) of the whole map (the lattice point q holds the
// coarse corner at fine cell 4q): rows rr, the x weights wx, the z weights wz, a 4-float scratch
function crAt(A, W, q, rr, wx, wz, col) {
  const qq0 = Math.max(0, q - 1), qq2 = Math.min(LX, q + 1), qq3 = Math.min(LX, q + 2);
  for (let a = 0; a < 4; a++) { const row = rr[a] * W; col[a] = A[row + qq0] * wx[0] + A[row + q] * wx[1] + A[row + qq2] * wx[2] + A[row + qq3] * wx[3]; }
  return col[0] * wz[0] + col[1] * wz[1] + col[2] * wz[2] + col[3] * wz[3];
}

return class Grid {
  constructor(seed = 7,core=null,defer=false,wild=false) {
    this.core=core;
    this.seed = seed;
    this.seaLevel = WATER;
    this.world = core?.world || new RegionalWorld(seed, { x0: domain.MAP_X0, x1: domain.MAP_X1, z0: domain.MAP_Z0, z1: domain.MAP_Z1 }, BASE, YARD, 10,wild);
    // coarse lattice: heights and the rock's top at the corners of the coarse cells ((LX+1) x (LZ+1)); per cell: the
    // kind on top (K) and under it (U), wetness (M), how packed (P), the least wetness it keeps (S, 255: open water)
    // and whether it is under water (Wm)
    this.W = LX + 1;
    const NL = (LX + 1) * (LZ + 1), NC = LX * LZ;
    this.H = new Float32Array(NL);
    this.R = new Float32Array(NL);
    // row 60: the rock round the spring and the boulders by the river (geology.js), and what it changed on the lattice
    // (GA: the heights, GR: the rock's top), so a chunk's detail can lay it again sharp from the ground under it; the
    // kinds as biomes.js laid them (K0, U0), for the loose ground round a boulder
    this.geo = null;
    this.GA = new Float32Array(NL); this.GR = new Float32Array(NL);
    this.GT = new Uint8Array(NC);    // the coarse cells whose detail the rock touches (the rest skip it)
    this.WS = new Float32Array(NL);   // the water's surface at each lattice point (see sample's out.ws)
    this.K = new Uint8Array(NC); this.U = new Uint8Array(NC); this.M = new Uint8Array(NC);
    this.P = new Uint8Array(NC); this.S = new Uint8Array(NC); this.Wm = new Uint8Array(NC);
    this.K0 = new Uint8Array(NC); this.U0 = new Uint8Array(NC);
    this.fine = new Map();       // chunk index -> saved detail (only chunks that were played on)
    this.modified=new Uint8Array(NCX*NCZ);
    this.version = new Uint32Array(NCX * NCZ);   // bumps when a chunk's coarse ground changes (far meshes redraw)
    const t0 = typeof performance !== 'undefined' ? Date.now() : 0;
    if(!defer){
      for(const _ of this.generate()){} // synchronous path for tools and tests
      this.finish(t0);
    }
  }
  finish(t0){
    this.current=channelGrid(this,{CS,LX,LZ,MAP_X0,MAP_Z0});
    this.genMs = Date.now() - t0;
    this.pristine = ['H', 'R', 'WS', 'K', 'U', 'M', 'P', 'S', 'Wm'].map((k) => [k, this[k].slice()]);
    this.H0 = this.pristine[0][1];   // the ground as laid (row 45: how deep each spot has been dug)
    this.damp = new RainDamp();      // what a shower has left on open ground (row 42, damp.js)
  }

  // the world as the seed made it again (the grown-ups' smooth button)
  reset() {
    for (const [k, a] of this.pristine) this[k].set(a);
    this.fine.clear();this.modified.fill(0);
    for (let c = 0; c < NCX * NCZ; c++) this.version[c]++;
  }

  *generate() {
    const Wd = this.world, W = this.W, H = this.H, R = this.R, o = {};
    let top = 0;
    for (let r = 0; r <= LZ; r++) for (let q = 0; q <= LX; q++) {
      if(!q && !(r%8)) yield 0 + .38*r/LZ;
      const v = Wd.sample(MAP_X0 + q * CS, MAP_Z0 + r * CS, o, 0, true).h;
      H[r * W + q] = v; this.WS[r * W + q] = o.ws;
      if (v > top) top = v;
    }
    const geo = this.geo = this.core?.geo || new Geology(Wd), ga = {}, rockAt = new Uint8Array(H.length);
    if (geo.on) {
      const q0 = Math.max(0, Math.floor((geo.x0 - MAP_X0) / CS)), q1 = Math.min(LX, Math.ceil((geo.x1 - MAP_X0) / CS));
      const r0 = Math.max(0, Math.floor((geo.z0 - MAP_Z0) / CS)), r1 = Math.min(LZ, Math.ceil((geo.z1 - MAP_Z0) / CS));
      for (let r = r0; r <= r1; r++) for (let q = q0; q <= q1; q++) {
        const k = r * W + q;
        geo.apply(MAP_X0 + q * CS, MAP_Z0 + r * CS, H[k], ga);
        this.GA[k] = ga.h - H[k]; H[k] = ga.h;
        if (ga.ws === ga.ws) this.WS[k] = ga.ws;
        if (ga.rock) rockAt[k] = 1;
        if (ga.h > top) top = ga.h;
        // (a cell's detail reads the lattice two points either way: mark every cell this point reaches)
        if (ga.rock || this.GA[k] !== 0 || ga.ws === ga.ws && Math.abs(ga.ws - geo.ws) > 1e-6) {
          for (let b = Math.max(0, r - 2); b <= Math.min(LZ - 1, r + 1); b++) for (let a = Math.max(0, q - 2); a <= Math.min(LX - 1, q + 1); a++) this.GT[b * LX + a] = 1;
        }
      }
    }
    this.top = top;
    // the rock (it needs the slope: steep mountain sides are bare rock)
    for (let r = 0; r <= LZ; r++) for (let q = 0; q <= LX; q++) {
      if(!q && !(r%8)) yield .38 + .18*r/LZ;
      const k = r * W + q, x = MAP_X0 + q * CS, z = MAP_Z0 + r * CS, wb = Wd.weights(x, z);
      if (!Wd.wild && wb[B.MOUNTAIN] < 0.002 && wb[B.CANYON] < 0.002) { R[k] = Math.max(0, H[k] - 8); continue; }   // no rock near the top here
      const gx = (H[r * W + Math.min(LX, q + 1)] - H[r * W + Math.max(0, q - 1)]) / (2 * CS);
      const gz = (H[Math.min(LZ, r + 1) * W + q] - H[Math.max(0, r - 1) * W + q]) / (2 * CS);
      Wd.sample(x, z, o, Math.hypot(gx, gz));
      R[k] = Math.min(o.rock, H[k]);
    }
    for (let k = 0; k < rockAt.length; k++) if (rockAt[k]) { this.GR[k] = H[k] - R[k]; R[k] = H[k]; }
    for (let r = 0; r < LZ; r++) for (let q = 0; q < LX; q++) {
      if(!q && !(r%8)) yield .56 + ((Wd.wild && this.core) ? .36 : .44)*r/LZ;
      const k = r * W + q, a = H[k], b = H[k + 1], c = H[k + W], d = H[k + W + 1];
      const gx = ((b - a) + (d - c)) / (2 * CS), gz = ((c - a) + (d - b)) / (2 * CS);
      const slope = Math.hypot(gx, gz);
      const xc = MAP_X0 + (q + 0.5) * CS, zc = MAP_Z0 + (r + 0.5) * CS;
      Wd.sample(xc, zc, o, slope);
      const cell = r * LX + q;
      this.K[cell] = o.g; this.U[cell] = o.u; this.K0[cell] = o.g; this.U0[cell] = o.u; this.M[cell] = Math.min(255, Math.round(o.wet * 255));
      this.P[cell] = o.pack; this.S[cell] = o.shore;
      if (geo.near(xc, zc)) {
        geo.apply(xc, zc, o.h, ga);
        if (ga.g >= 0) { this.K[cell] = ga.g; this.U[cell] = ga.g; }
        if (ga.ws === ga.ws) { this.M[cell] = 255; this.S[cell] = 254; }
      }
      const WS = this.WS;
      this.Wm[cell] = (a + b + c + d) * 0.25 < (WS[k] + WS[k + 1] + WS[k + W] + WS[k + W + 1]) * 0.25 - 0.004 ? 1 : 0;
      if (season.now === 'winter') this.snowOn(cell, xc, zc, o, slope);
    }
    // Meter-scale relief atlas, shared by reference, excavation and revisits.
    // Signed millimetres. Anchor the 4 m nodes so loading a detailed tile
    // cannot turn a natural ripple into a user-built dam.
    if(Wd.wild && this.core){
      // Summer snow survives in connected pockets. A lone flat sample
      // between steep, exposed faces used to paint a bright 4 m square.
      if(season.now==='summer'){
        // Test both surface maps against the same unfiltered field. The
        // fine terrain near boulders reads K0 and must agree with distant K.
        const raw=this.K0.slice();
        // A smooth cover field lets neighbouring samples define the edge of
        // a drift. A sharp kind lookup made even a small patch a square.
        this.drift=new Uint8Array(raw.length);
        for(let z=0;z<LZ;z++)for(let x=0;x<LX;x++){
          const c=z*LX+x;
          if(H[z*W+x]<70)continue;
          let count=0;
          for(let j=Math.max(z-2,0);j<=Math.min(z+2,LZ-1);j++)
            for(let i=Math.max(x-2,0);i<=Math.min(x+2,LX-1);i++)if(raw[j*LX+i]===G.SNOW)count++;
          this.drift[c]=count;
          if(raw[c]===G.SNOW && count<13){
            const stone=this.U0[c]===G.RED?G.RED:G.ROCK;
            this.K0[c]=this.U0[c]=stone;
            if(this.K[c]===G.SNOW){this.K[c]=this.U[c]=stone;this.P[c]=228;}
          }
        }
      }
      const stride=LX*4+1,field=this.relief=new Int16Array(stride*(LZ*4+1));
      for(let z=0;z<LZ*4;z++){
        if(!(z%48))yield .92+.08*z/(LZ*4);
        for(let x=0;x<LX*4;x++){
          if(!(x%4 || z%4))continue;
          const i=x>>2,j=z>>2,k=j*W+i,idx=j*LX+i;
          const height=H[k],hard=height-R[k]<.42;
          if(height<2 || this.P[idx]>150&&!hard)continue;
          const scale=height<4?38:hard?320:height>28?165:69;
          field[z*stride+x]=Math.round(scale*(vnoise(x*.37,z*.49,this.seed+924)-.5));
        }
      }
    }
  }
  reliefAt(i,j){
    const x=(i+.5)*.125,z=(j+.5)*.125,a=x|0,b=z|0,u=x-a,v=z-b;
    const stride=LX*4+1,k=b*stride+a,r=this.relief;
    return .001*((1-v)*(r[k]*(1-u)+r[k+1]*u)+v*(r[k+stride]*(1-u)+r[k+stride+1]*u));
  }

  // row 55 winter: a snow skin on coarse cell `cell` (at xc, zc; o: the world's sample there), over what was on top
  snowOn(cell, xc, zc, o, slope = this.slopeAt(xc, zc)) {
    const g = this.K[cell], u = this.U[cell];
    if (o.water || this.Wm[cell] || this.M[cell] > 200) return;
    if (g === G.ROCK || g === G.RED || u === G.ROCK || u === G.RED || g === G.SNOW) return;
    const p = this.world.snowProb(xc, zc, slope, o.track);
    if (p <= 0) return;
    const drift = (vnoise(xc / 2.6, zc / 2.6, this.seed + 541) - 0.5) * 0.42 + (vnoise(xc / 1.0, zc / 1.0, this.seed + 547) - 0.5) * 0.14;
    if (p < 0.5 + drift) return;
    const under = g === G.GRASS ? u : g;
    this.K[cell] = this.K0[cell] = G.SNOW; this.U[cell] = this.U0[cell] = under;
    this.M[cell] = Math.min(255, Math.min(this.M[cell], Math.round(SNOW_M * 255)));
    this.S[cell] = Math.min(254, Math.min(this.S[cell], Math.round(SNOW_M * 254)));
  }

  static chunkOf(x, z) { return [Math.floor((x - MAP_X0) / CHUNK), Math.floor((z - MAP_Z0) / CHUNK)]; }
  static inMap(x, z) { return x >= MAP_X0 && x <= MAP_X1 && z >= MAP_Z0 && z <= MAP_Z1; }

  // bilinear coarse height at world (x, z) (clamped to the map)
  heightAt(x, z) {
    let u = (x - MAP_X0) / CS, v = (z - MAP_Z0) / CS;
    u = u < 0 ? 0 : u > LX - 1e-6 ? LX - 1e-6 : u;
    v = v < 0 ? 0 : v > LZ - 1e-6 ? LZ - 1e-6 : v;
    const q = Math.floor(u), r = Math.floor(v), a = u - q, b = v - r, W = this.W, k = r * W + q, H = this.H;
    return (H[k] * (1 - a) + H[k + 1] * a) * (1 - b) + (H[k + W] * (1 - a) + H[k + W + 1] * a) * b;
  }
  cellOf(x, z) {
    const q = Math.min(LX - 1, Math.max(0, Math.floor((x - MAP_X0) / CS))), r = Math.min(LZ - 1, Math.max(0, Math.floor((z - MAP_Z0) / CS)));
    return r * LX + q;
  }
  kindAt(x, z) { return this.K[this.cellOf(x, z)]; }
  // water depth at (x, z) as the coarse grid has it (0 on dry land)
  waterAt(x, z) { return this.Wm[this.cellOf(x, z)] ? Math.max(0, this.surfaceAt(x, z) - this.heightAt(x, z)) : 0; }
  // the water's surface at (x, z) as the coarse grid has it (bilinear, clamped to the map): the lake's level, or the
  // river's where it runs
  surfaceAt(x, z) {
    let u = (x - MAP_X0) / CS, v = (z - MAP_Z0) / CS;
    u = u < 0 ? 0 : u > LX - 1e-6 ? LX - 1e-6 : u;
    v = v < 0 ? 0 : v > LZ - 1e-6 ? LZ - 1e-6 : v;
    const q = Math.floor(u), r = Math.floor(v), a = u - q, b = v - r, W = this.W, k = r * W + q, H = this.WS;
    return (H[k] * (1 - a) + H[k + 1] * a) * (1 - b) + (H[k + W] * (1 - a) + H[k + W + 1] * a) * b;
  }
  // how steep the coarse ground is at (x, z) (rise over run)
  slopeAt(x, z) {
    const e = CS;
    return Math.hypot(this.heightAt(x + e, z) - this.heightAt(x - e, z), this.heightAt(x, z + e) - this.heightAt(x, z - e)) / (2 * e);
  }

  // Row 45: the height of the ground as laid (the same smooth curve fillInto makes it with) at the fine cells of a
  // V x V patch whose first cell is fine cell (gi0, gj0) of the whole map, into out (row stride V)
  refInto(gi0, gj0, V, out) {
    const W = this.W, H = this.H0, col = new Float64Array(4), rr = [0, 0, 0, 0], geo = this.geo, ga = {}, dxf = CHUNK / FINE;
    for (let b = 0; b < V; b++) {
      const gj = Math.min(LZ * SUB - 1, gj0 + b), r = gj >> SHIFT, wz = CRW[gj & (SUB-1)];
      rr[0] = Math.max(0, r - 1); rr[1] = r; rr[2] = Math.min(LZ, r + 1); rr[3] = Math.min(LZ, r + 2);
      for (let a = 0; a < V; a++) {
        const gi = Math.min(LX * SUB - 1, gi0 + a), q = gi >> SHIFT, wx = CRW[gi & (SUB-1)];
        let h = crAt(H, W, q, rr, wx, wz, col);
        // (row 60: the rock laid sharp, as fillInto lays it)
        const x = MAP_X0 + (gi + 0.5) * dxf, z = MAP_Z0 + (gj + 0.5) * dxf;
        if (geo !== null && geo.near(x, z)) h = geo.apply(x, z, h - crAt(this.GA, W, q, rr, wx, wz, col), ga).h;
        out[b * V + a] = this.relief?h+this.reliefAt(gi,gj):h;
      }
    }
  }

  // Row 42: a chunk coming into the sim window gets the shower's dampness (damp.js) on its open ground, as the far
  // ground has shown it; one going out keeps only the wetness the shower does not explain (a puddle's, the water
  // truck's), so the far ground goes on drying it with the rest of the land instead of keeping it wet for ever. A
  // cell's resting wetness: the least it keeps (A.shore, x 1/254; 255 the lake).
  dampIn(A, n, o) {
    const D = this.damp;
    if (!D.any || !A.shore) return;
    for (let j = 0; j < FINE; j++) for (let k = o + j * n, ke = k + FINE; k < ke; k++) {
      if (A.w[k] > 0) continue;
      const sh = A.shore[k], d = D.at(A.mat[k], sh === 255 ? 1 : sh / 254);
      if (A.m[k] < d) A.m[k] = d;
    }
  }
  dampOut(m, mat, shore, N) {
    const D = this.damp;
    if (!D.any) return;
    for (let k = 0; k < N; k++) {
      const f = shore ? (shore[k] === 255 ? 1 : shore[k] / 254) : 0;
      if (m[k] > f && m[k] <= D.at(mat[k], f) + 0.02) m[k] = f;
    }
  }

  touchFine(ci, s) {
    this.fine.delete(ci);
    this.fine.set(ci, s);
  }

  // A chunk's detail, written into sand-shaped arrays (row stride `n`, starting at cell `o`): the saved detail if the
  // chunk was played on, otherwise rebuilt from the coarse grid (smooth heights and rock, kinds with slightly ragged
  // borders, water up to the water level wherever the ground lies below it). A.rock and A.shore are filled when the
  // arrays have them. Returns true when the chunk brings water with it.
  fillInto(cx, cz, A, n, o) {
    const ci = cz * NCX + cx;
    const saved = this.fine.get(ci);
    // A fresh tile already has an equilibrium surface and an ambient current.
    if(n===FINE){
      A.ambient=!saved && !this.modified[ci];
      A.momentum=saved?.momentum;
      A.settling=saved?.settling;
    }
    if(saved?.momentum && A.ux){
      for(const key in saved.momentum)for(let j=0;j<FINE;j++){
        const off=j*FINE;
        A[key]?.set(saved.momentum[key].subarray(off,off+FINE),o+j*n);
      }
    }
    if (saved) {
      this.touchFine(ci, saved);
      for (let j = 0; j < FINE; j++) {
        const s = j * FINE, d = o + j * n;
        A.h.set(saved.h.subarray(s, s + FINE), d); A.m.set(saved.m.subarray(s, s + FINE), d);
        A.mat.set(saved.mat.subarray(s, s + FINE), d); A.under.set(saved.under.subarray(s, s + FINE), d);
        A.pack.set(saved.pack.subarray(s, s + FINE), d);
        if (saved.top) A.top.set(saved.top.subarray(s, s + FINE), d); else A.top.fill(0, d, d + FINE);
        if (saved.w) A.w.set(saved.w.subarray(s, s + FINE), d); else A.w.fill(0, d, d + FINE);
        if (A.rock) { if (saved.rock) A.rock.set(saved.rock.subarray(s, s + FINE), d); else A.rock.fill(0, d, d + FINE); }
        if (A.shore) { if (saved.shore) A.shore.set(saved.shore.subarray(s, s + FINE), d); else A.shore.fill(0, d, d + FINE); }
        if(saved.fresh && A.freshMat){
          A.fresh.set(saved.fresh.subarray(s,s+FINE),d);
          A.freshMat.set(saved.freshMat.subarray(s,s+FINE),d);
        }else A.fresh.fill(0,d,d+FINE);
      }
      this.dampIn(A, n, o);
      return !!saved.w;
    }
    const W = this.W, H = this.H, R = this.R, WS = this.WS, M = this.M, P = this.P, S = this.S, seed = this.seed;
    const q0 = cx * CN, r0 = cz * CN, col = new Float64Array(4), rr = [0, 0, 0, 0];
    // row 60: in the rock's box the ground under it is laid again and the rock on it, sharp (geology.js); the loose
    // ground round it keeps the kinds biomes.js gave it
    const geo = this.geo, X0 = MAP_X0 + cx * CHUNK, Z0 = MAP_Z0 + cz * CHUNK;
    const box = geo !== null && geo.on && X0 <= geo.x1 && X0 + CHUNK >= geo.x0 && Z0 <= geo.z1 && Z0 + CHUNK >= geo.z0;
    const K = box ? this.K0 : this.K, U = box ? this.U0 : this.U, GA = this.GA, GR = this.GR, ga = {}, DXF = CHUNK / FINE;
    let wet = false;
    for (let j = 0; j < FINE; j++) {
      const r = r0 + (j >> SHIFT), wz = CRW[j & (SUB-1)];
      rr[0] = Math.max(0, r - 1); rr[1] = r; rr[2] = Math.min(LZ, r + 1); rr[3] = Math.min(LZ, r + 2);
      const gj = cz * FINE + j;
      for (let i = 0; i < FINE; i++) {
        const q = q0 + (i >> SHIFT), wx = CRW[i & (SUB-1)];
        const k = o + j * n + i, gi = cx * FINE + i;
        let h = crAt(H, W, q, rr, wx, wz, col);
        let rk = crAt(R, W, q, rr, wx, wz, col);
        if(this.relief){const delta=this.reliefAt(gi,gj);h+=delta;rk+=delta;}
        let gk = -1, gws = NaN;
        if (box) {
          const x = MAP_X0 + (gi + 0.5) * DXF, z = MAP_Z0 + (gj + 0.5) * DXF;
          if (this.GT[r * LX + q] && geo.near(x, z)) {
            geo.apply(x, z, h - crAt(GA, W, q, rr, wx, wz, col), ga);
            rk -= crAt(GR, W, q, rr, wx, wz, col);
            h = ga.h; gws = ga.ws;
            if (ga.rock) { rk = h; gk = G.ROCK; }
          }
        }
        rk = rk < 0 ? 0 : rk > h ? h : rk;
        A.h[k] = h;
        // kind and wetness: the coarse cell's, nudged a cell or two at random so borders look ragged, not stepped
        const hj = hash2(gi, gj, seed + 21);
        const ji = ((hj * 5) | 0) - 2, jj = (((hj * 25) | 0) % 5) - 2;
        const cq = Math.min(LX - 1, Math.max(0, (gi + ji) >> SHIFT)), cr = Math.min(LZ - 1, Math.max(0, (gj + jj) >> SHIFT));
        let c = cr * LX + cq, thawed=false;
        if(this.relief && h>8 && !this.modified[ci]){
          // Choose continuous geological contacts on untouched uplands.
          // Vote across neighbouring cell centres in world coordinates
          // so snow tongues and exposed rock follow relief across seams.
          const x=(gi+.5)/SUB-.5,z=(gj+.5)/SUB-.5;
          const i=Math.max(0,Math.min(LX-2,Math.floor(x))),j=Math.max(0,Math.min(LZ-2,Math.floor(z)));
          const a=j*LX+i,b=a+1,d=a+LX,e=d+1;
          if(K[a]!==K[b]||K[a]!==K[d]||K[a]!==K[e]||this.drift && K[a]===G.SNOW){
            const u=Math.min(1,Math.max(0,x-i)),v=Math.min(1,Math.max(0,z-j));
            const w0=(1-u)*(1-v),w1=u*(1-v),w2=(1-u)*v,w3=u*v;
            const noise=.4*(vnoise(gi*.058,gj*.058,seed+85)-.5)+.075*(hj-.5);
            let best=-Infinity;
            for(let f=0;f<4;f++){
              const pick=f===0?a:f===1?b:f===2?d:e,k=K[pick];
              const sum=(k===K[a]?w0:0)+(k===K[b]?w1:0)+(k===K[d]?w2:0)+(k===K[e]?w3:0);
              const score=sum+noise*(k===G.SNOW?1:k===G.ROCK?-1:k===G.RED?.85:0);
              if(score>best){best=score;c=pick;}
            }
            if(this.drift && K[c]===G.SNOW && h>75){
              const coverage=this.drift[a]*w0+this.drift[b]*w1+this.drift[d]*w2+this.drift[e]*w3;
              const drift=vnoise(gi*.024,gj*.024,seed+912)-.5;
              thawed=coverage+6*drift+noise*5<15;
            }
          }
        }
        let g = K[c], u = U[c];
        if(thawed)g=u=u===G.RED?G.RED:G.ROCK;
        if (gk >= 0) { g = gk; u = gk; }
        // how thick the top layer is: grass a thin skin on its soil, loose ground on rock down to the rock
        let t = 0;
        if (g !== u) {
          t = u === G.ROCK || u === G.RED ? h - rk : g === G.SNOW ? SNOW_T : GRASS_T;
          if (t < GROUND_LAYER) { g = u; t = 0; }
        }
        A.mat[k] = g; A.under[k] = u; A.top[k] = t;
        A.pack[k] = thawed && gk<0 ? 228 : P[c];
        if (A.rock) A.rock[k] = rk;
        // water up to its surface there (the river's own falls along it; it runs, so it is not held like the lake's)
        const ws = gws === gws ? gws : crAt(WS, W, q, rr, wx, wz, col), river = ws > WATER + 0.01;
        const w = h < ws ? ws - h : 0;
        A.w[k] = w;
        if (w > 0) wet = true;
        const mi = M[r * LX + q];
        A.m[k] = w > 0 ? 1 : mi / 255;
        // the least wetness it keeps: at least its own, so the world as made rests (nothing slowly drying for minutes)
        if (A.shore) { const sv = S[c]; A.shore[k] = w > 0 ? (river ? 254 : 255) : sv === 255 ? 230 : Math.min(254, Math.max(sv, Math.ceil(mi * 254 / 255))); }
      }
      const d = o + j * n;
      A.fresh.fill(0, d, d + FINE);
    }
    // ground steeper than loose ground stands is held by its rock (so a fresh chunk does not slump as it comes in):
    // on rock the loose skin goes, elsewhere the rock comes up to the surface under the grass or soil
    if (A.rock) {
      const lim = STEEP * CHUNK / FINE;
      for (let j = 0; j < FINE; j++) for (let i = 0; i < FINE; i++) {
        const k = o + j * n + i, h = A.h[k];
        if (h - A.rock[k] < GROUND_LAYER) continue;
        const e = i > 0 ? A.h[k - 1] : h, wv = i < FINE - 1 ? A.h[k + 1] : h;
        const nn = j > 0 ? A.h[k - n] : h, s = j < FINE - 1 ? A.h[k + n] : h;
        if (Math.abs(h - e) < lim && Math.abs(h - wv) < lim && Math.abs(h - nn) < lim && Math.abs(h - s) < lim) continue;
        A.rock[k] = h;
        const u = A.under[k];
        if (u === G.ROCK || u === G.RED) { A.mat[k] = u; A.top[k] = 0; }
      }
    }
    // Build the wall as a structural sill with actual depth and a continuous floor.
    // Both water and loose material can overtop it. The mesh covers only the sill.
    if(!this.core && X0<64 && X0+CHUNK>-64 && Z0<44 && Z0+CHUNK>-44)
      seedYard(A,n,o,X0,Z0,FINE,DXF,this.world.piles,BASE);
    this.dampIn(A, n, o);
    return wet;
  }

  // keep a chunk's detail from sand-shaped arrays (it was played on), and refresh its coarse ground to match
  saveFrom(cx, cz, A, n, o) {
    const ci = cz * NCX + cx, N = FINE * FINE;
    let s = this.fine.get(ci);
    if (!s) s = { h: new Float32Array(N), m: new Float32Array(N), mat: new Uint8Array(N), under: new Uint8Array(N), pack: new Uint8Array(N), top: null, w: null, rock: null, shore: null };
    this.touchFine(ci, s);
    // A visit is not an edit. Save the precise blocks still in motion,
    // including the all-asleep case, for local and remote handoffs.
    if(A.awake){
      const side=FINE/BLOCK,start=Math.floor(o/n/BLOCK)*A.nb+Math.floor(o%n/BLOCK);
      s.settling??=new Uint8Array(side*side);
      for(let row=0;row<side;row++){
        const at=start+row*A.nb;
        s.settling.set(A.awake.subarray(at,at+side),row*side);
      }
    }
    let suspended=false,layered = false, wet = false, rocky = false, shored = false, dust = false;
    for (let j = 0; j < FINE; j++) {
      const d = j * FINE, a = o + j * n;
      s.h.set(A.h.subarray(a, a + FINE), d); s.m.set(A.m.subarray(a, a + FINE), d);
      s.mat.set(A.mat.subarray(a, a + FINE), d); s.under.set(A.under.subarray(a, a + FINE), d);
      s.pack.set(A.pack.subarray(a, a + FINE), d);
      for (let i = 0; i < FINE; i++) {
        const k = a + i;
        if (A.under[k] !== A.mat[k]) layered = true;
        if (A.w[k] > 0) wet = true;
        if (A.rock && A.rock[k] > 0) rocky = true;
        if (A.shore && A.shore[k]) shored = true;
        if (A.fresh?.[k]>0) dust = true;
        if(A.sed?.[k]>0)suspended=true;
      }
    }
    const keep = (on, cur, src, T) => {
      if (!on) return null;
      const out = cur || new T(N);
      for (let j = 0; j < FINE; j++) out.set(src.subarray(o + j * n, o + j * n + FINE), j * FINE);
      return out;
    };
    s.fresh = keep(dust,s.fresh,A.fresh,Float32Array);
    s.freshMat = keep(dust,s.freshMat,A.freshMat,Uint8Array);
    s.top = keep(layered, s.top, A.top, Float32Array);
    s.w = keep(wet, s.w, A.w, Float32Array);
    // Preserve the dynamic velocities in the same bounded LRU as depth.
    // Fluxes are recomputed. Ambient current is removed before eviction.
    if((wet || suspended) && A.ux && A.uz){
      const prev=s.momentum;
      s.momentum={};
      for(const key of ['ux','uz','vx','vz','fx','fz'])
        s.momentum[key]=keep(true,prev?.[key],A[key],Float32Array);
      if(suspended)for(const key of ['sed','sedMat','fine','fineMat'])
        s.momentum[key]=keep(true,prev?.[key],A[key],A[key].constructor);
    }else s.momentum=null;
    s.rock = keep(rocky, s.rock, A.rock, Float32Array);
    s.shore = keep(shored, s.shore, A.shore, Uint8Array);
    this.dampOut(s.m, s.mat, s.shore, N);
    this.coarseFrom(cx, cz, A, n, o);
    while (this.fine.size > MAX_FINE) {
      let drop = -1;
      for (const k of this.fine.keys()) {
        if (!this.fine.get(k).momentum?.sed && !(this.isChunkActive && this.isChunkActive(k % NCX, (k / NCX) | 0))) { drop = k; break; }
      }
      if (drop < 0) break;
      this.fine.delete(drop);
    }
  }

  // the coarse ground of a chunk from its detail (sand-shaped arrays): corner heights from the fine cells round each
  // corner (inside this chunk), kind, wetness and water from the middle of each coarse cell
  coarseFrom(cx, cz, A, n, o) {
    const W = this.W, H = this.H, h = A.h;
    const q0 = cx * CN, r0 = cz * CN;
    for (let r = 0; r <= CN; r++) for (let q = 0; q <= CN; q++) {
      // the corner sits between fine cells 4q-1 and 4q (clamped to this chunk)
      const i0 = Math.max(0, q * SUB - 1), i1 = Math.min(FINE - 1, q * SUB), j0 = Math.max(0, r * SUB - 1), j1 = Math.min(FINE - 1, r * SUB);
      const a = o + j0 * n, b = o + j1 * n;
      H[(r0 + r) * W + q0 + q] = (h[a + i0] + h[a + i1] + h[b + i0] + h[b + i1]) * 0.25;
      // the water's surface there, from the wet cells round the corner (a dam's pool, the river's new level)
      let ws = 0, nw = 0;
      for (const kk of [a + i0, a + i1, b + i0, b + i1]) if (A.w[kk] > 0.005) { ws += h[kk] + A.w[kk]; nw++; }
      if (nw) this.WS[(r0 + r) * W + q0 + q] = ws / nw;
    }
    for (let r = 0; r < CN; r++) for (let q = 0; q < CN; q++) {
      const k = o + (r * SUB + SUB/2) * n + q * SUB + SUB/2, c = (r0 + r) * LX + q0 + q;
      // (wetness the shower explains is left out, as in the saved detail: see dampOut)
      let mk = A.m[k];
      if (this.damp.any && A.w[k] <= 0) { const f = A.shore ? (A.shore[k] === 255 ? 1 : A.shore[k] / 254) : 0; if (mk > f && mk <= this.damp.at(A.mat[k], f) + 0.02) mk = f; }
      this.K[c] = A.mat[k]; this.U[c] = A.under[k]; this.M[c] = Math.round(Math.min(1, mk) * 255);
      this.P[c] = A.pack[k];
      if (A.shore) this.S[c] = A.shore[k];
      this.Wm[c] = A.w[k] > 0.005 || A.w[k - 1] > 0.005 || A.w[k - n - 1] > 0.005 || A.w[k - n] > 0.005 ? 1 : 0;
    }
    this.modified[cz*NCX+cx]=1;
    this.version[cz * NCX + cx]++;
  }
}

}

// One direction field for both the overview and the live water surface.
// Rasterise once per resolution instead of scanning the full-width river
// against every fine cell whenever the camera crosses a tile boundary.
function channelGrid(store,{CS,LX,LZ,MAP_X0,MAP_Z0}){
  const river=store.world.river, pts=river.pts;
  const axes=new Float32Array(store.H.length*2), best=new Float32Array(store.H.length).fill(Infinity);
  for(let n=1;n<pts.length;n++){
    const [x,z]=pts[n], dx=x-pts[n-1][0],dz=z-pts[n-1][1];
    const scale=.065/Math.max(.001,Math.hypot(dx,dz)), r=river.hw[n]+.55;
    for(let j=Math.max(0,Math.floor((z-r-MAP_Z0)/CS));j<=Math.min(LZ,(z+r-MAP_Z0)/CS);j++)
      for(let i=Math.max(0,Math.floor((x-r-MAP_X0)/CS));i<=Math.min(LX,(x+r-MAP_X0)/CS);i++){
        const d=(MAP_X0+i*CS-x)**2+(MAP_Z0+j*CS-z)**2,k=j*store.W+i;
        if(d>=best[k]||d>r*r)continue;
        best[k]=d;axes[2*k]=dx*scale;axes[2*k+1]=dz*scale;
      }
  }
  return {axes,x0:MAP_X0,z0:MAP_Z0,step:CS,width:store.W,rows:LZ+1};
}
const Basin = lattice(basin);
export class ChunkStore extends lattice(domain) {
  static async prepare(seed,report,wild=false){
    // Build one catchment, yielding between batches so the intro can paint.
    const store=new ChunkStore(seed,true,wild);
    for(const grid of [store.core,store]){
      const local=grid===store.core,t0=Date.now();
      let due=performance.now()+28;
      for(const fraction of grid.generate())if(performance.now()>=due){
        await report(local ? .4*fraction : .4+.6*fraction);
        due=performance.now()+28;
      }
      grid.finish(t0);
    }
    store.link();
    return store;
  }
  constructor(seed=7,defer=false,wild=false) {
    super(seed,new Basin(seed,null,defer,wild),defer);
    if(!defer)this.link();
  }
  link(){
    this.geo=this.core.geo;
    if(this.world.wild)this.world.runoff=this.runoff=new Watershed(this,domain);
    this.core.damp=this.damp;
    // Retain worked bin tiles even after a long trip exhausts the cache.
    this.core.isChunkActive=(x,z)=>(z>=2 && z<=7 && (x===2||x===9)) || this.isChunkActive?.(x+BX,z+BZ);
  }
  reset(){super.reset();this.core.reset();this.runoff?.reset();}
  regionAt(x,z){return Basin.inMap(x,z)?this.core:this;}
  moisture(x,z){const g=this.regionAt(x,z);return g.M[g.cellOf(x,z)]/255;}
  heightAt(x,z){return Basin.inMap(x,z)?this.core.heightAt(x,z):super.heightAt(x,z);}
  surfaceAt(x,z){return Basin.inMap(x,z)?this.core.surfaceAt(x,z):super.surfaceAt(x,z);}
  kindAt(x,z){return Basin.inMap(x,z)?this.core.kindAt(x,z):super.kindAt(x,z);}
  waterAt(x,z){return Basin.inMap(x,z)?this.core.waterAt(x,z):Math.max(super.waterAt(x,z),this.runoff?.sample(this.runoff.depth,x,z)||0);}
  slopeAt(x,z){return Basin.inMap(x,z)?this.core.slopeAt(x,z):super.slopeAt(x,z);}
  fillInto(x,z,A,n,o){
    return central(x,z)?this.core.fillInto(x-BX,z-BZ,A,n,o):super.fillInto(x,z,A,n,o);
  }
  saveFrom(x,z,A,n,o){
    return central(x,z)?this.core.saveFrom(x-BX,z-BZ,A,n,o):super.saveFrom(x,z,A,n,o);
  }
  coarseFrom(x,z,A,n,o){
    return central(x,z)?this.core.coarseFrom(x-BX,z-BZ,A,n,o):super.coarseFrom(x,z,A,n,o);
  }
  refInto(i,j,V,out){
    if(central(i/FINE,j/FINE))return this.core.refInto(i-BX*FINE,j-BZ*FINE,V,out);
    super.refInto(i,j,V,out);
  }
}
