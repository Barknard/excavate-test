import {WATER_PACE} from './sim.js';
// The Nature Preserve's far ground: every chunk of the map drawn from the regional grid (chunks.js), in one
// mesh and one draw call per region, with the sandbox's own toon material and ground colours (a copy of terrain.js's). Chunks
// whose detailed mesh is up in the sim window (windowterrain.js) are left out of it.
//
// Level of detail is picked per chunk through the index buffer alone (the vertices never change for it): full
// (every coarse point), a quarter (every second) or a sixteenth (every fourth), by how far the chunk is from what is
// on screen and by how many pixels a coarse cell covers at the zoom. Skirts hang down from every chunk's edges, so
// neighbours of different detail, and the window beside them, never show a crack.
//
// The water outside the window (the lake, the river, its spring's pool, the swamp's puddles) is a second mesh here: the
// coarse lattice laid at the water's surface (the store's WS: the lake's level, the river's falling one) wherever a
// coarse cell is under water, drawn with the window's own water
// material (the same colours, glints and lacy shore), so it meets the sim's real water at the window's edge.
import * as THREE from 'three';
import { GROUND } from './materials.js';
import { CHUNK, FINE, domain, basin, BX, BZ, central, WATER } from './chunks.js';
import { grainAt, queueRange } from './windowterrain.js';
import { digByte } from './terrain.js';

function gridMeshes({CS,CN,NCX,NCZ,LX,LZ,MAP_X0,MAP_Z0}) {
const P = CN + 1;                // lattice points a chunk side (33)
const CG = P * P, CV = CG + 4 * P;
const NC = NCX * NCZ;
const SKIRT = 3;

return class MeshGrid {
  constructor(store, material, waterMaterial = null) {
    this.store = store;
    const NV = NC * CV;
    const geo = new THREE.BufferGeometry();
    const dyn = (a, c, norm) => new THREE.BufferAttribute(a, c, norm).setUsage(THREE.DynamicDrawUsage);
    this.pos = dyn(new Float32Array(NV * 3), 3); this.nrm = dyn(new Float32Array(NV * 3), 3);
    this.col = dyn(new Float32Array(NV * 3), 3); this.gmat = dyn(new Uint8Array(NV * 4), 4, true);
    this.gmat2 = dyn(new Uint8Array(NV * 4), 4, true); this.gmat3 = dyn(new Uint8Array(NV * 4), 4, true); this.gmat4 = dyn(new Uint8Array(NV * 4), 4, true);
    geo.setAttribute('position', this.pos); geo.setAttribute('normal', this.nrm); geo.setAttribute('color', this.col);
    geo.setAttribute('gmat', this.gmat); geo.setAttribute('gmat2', this.gmat2); geo.setAttribute('gmat3', this.gmat3); geo.setAttribute('gmat4', this.gmat4);
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(NV * 2), 2));   // the marks map: one white pixel
    const maxIdx = NC * (CN * CN * 6 + 4 * CN * 12);
    this.idx = dyn(new Uint32Array(maxIdx), 1);
    geo.setIndex(this.idx);
    geo.boundingBox = new THREE.Box3(new THREE.Vector3(MAP_X0, -SKIRT - 2, MAP_Z0), new THREE.Vector3(MAP_X0 + NCX * CHUNK, (store.top || 12) + 2, MAP_Z0 + NCZ * CHUNK));
    geo.boundingSphere = geo.boundingBox.getBoundingSphere(new THREE.Sphere());
    // its own material: the window's toon ground with a blank marks map, pushed back a touch where the two overlap
    const white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    white.needsUpdate = true; white.colorSpace = THREE.SRGBColorSpace;
    material.map = white;
    material.polygonOffset = true; material.polygonOffsetFactor = 1; material.polygonOffsetUnits = 2;
    // the shower's dampness (row 42, damp.js): the shader reads the store's numbers straight from its array
    const ud = material.userData;
    if (ud.damp) ud.damp.value = store.damp.v;
    this.dampOn = ud.dampOn || { value: 0 };
    this.dampShown = new Float32Array(store.damp.v.length);
    this.mesh = new THREE.Mesh(geo, material);
    this.mesh.name = 'far-terrain';
    this.mesh.receiveShadow = true; this.mesh.matrixAutoUpdate = false;
    this.built = new Int32Array(NC).fill(-1);   // the store version each chunk was built from
    this.hidden = new Uint8Array(NC);           // the window shows this chunk in detail
    this.step = new Uint8Array(NC);             // the detail each chunk is drawn at (1, 2, 4), as last indexed
    this.want = new Uint8Array(NC).fill(1);
    this.showAll = false;                       // far views: every chunk, the window's too
    this.indexDirty = true;
    this.stats = { rebuilds: 0, indexed: 0, tris: 0, waterTris: 0 };
    // the water: one flat vertex per lattice point (no skirts), its depth below the water level (negative on land, so
    // the shore falls between lattice points), and each chunk's list of quads that hold any water
    const WV = NC * CG;
    this.wdep = dyn(new Float32Array(WV), 1);
    this.wquads = new Array(NC).fill(null);
    const wgeo = new THREE.BufferGeometry(), wpos = new Float32Array(WV * 3);
    for (let c = 0; c < NC; c++) {
      const q0 = (c % NCX) * CN, r0 = ((c / NCX) | 0) * CN;
      for (let b = 0; b < P; b++) for (let a = 0; a < P; a++) {
        const v = c * CG + b * P + a;
        wpos[v * 3] = MAP_X0 + (q0 + a) * CS; wpos[v * 3 + 1] = WATER; wpos[v * 3 + 2] = MAP_Z0 + (r0 + b) * CS;
      }
    }
    this.wpos = new THREE.BufferAttribute(wpos, 3);   // (its height: each lattice point's water surface, see buildWater)
    wgeo.setAttribute('position', this.wpos);
    wgeo.setAttribute('depth', this.wdep);
    this.wflow = new THREE.BufferAttribute(new Float32Array(WV * 2), 2);
    wgeo.setAttribute('flow', this.wflow);
    // Continue the river's direction beyond the solver. Leave ponds and lakes still.
    {
      const axes=store.current.axes;
      for(let i=0;i<WV;i++){
        const k=(wpos[i*3+2]-MAP_Z0)/CS*store.W+(wpos[i*3]-MAP_X0)/CS;
        this.wflow.array[i*2]=axes[k*2]*WATER_PACE; this.wflow.array[i*2+1]=axes[k*2+1]*WATER_PACE;
      }
    }
    const wsedArr = new Uint8Array(WV * 4);
    for (let k = 0; k < WV; k++) { wsedArr[k * 4] = 180; wsedArr[k * 4 + 1] = 120; wsedArr[k * 4 + 2] = 80; }
    wgeo.setAttribute('wsed', new THREE.BufferAttribute(wsedArr, 4, true));
    this.widx = dyn(new Uint32Array(NC * CN * CN * 6), 1);
    wgeo.setIndex(this.widx);
    wgeo.boundingBox = new THREE.Box3(new THREE.Vector3(MAP_X0, WATER - 0.1, MAP_Z0), new THREE.Vector3(MAP_X0 + NCX * CHUNK, (store.top || 12) + 2, MAP_Z0 + NCZ * CHUNK));
    wgeo.boundingSphere = wgeo.boundingBox.getBoundingSphere(new THREE.Sphere());
    this.water = new THREE.Mesh(wgeo, waterMaterial || new THREE.MeshBasicMaterial({ color: 0x5aa0d0, transparent: true, opacity: 0.7 }));
    this.water.name = 'far-water';
    this.water.renderOrder = 2; this.water.matrixAutoUpdate = false;
    for (let c = 0; c < NC; c++) this.buildChunk(c);
    this.pos.needsUpdate = this.nrm.needsUpdate = this.col.needsUpdate = this.gmat.needsUpdate = this.gmat2.needsUpdate = this.gmat3.needsUpdate = this.gmat4.needsUpdate = true;
    this.wdep.needsUpdate = true; this.wpos.needsUpdate = true;
  }

  // Stored chunk versions only mean anything within the world that issued
  // them. A fresh seasonal world may have identical counters and different
  // snow, soil, water and height. Rebuild on the loading screen, once.
  restoreGround(){
    for(let c=0;c<NC;c++)this.buildChunk(c);
    for(const a of [this.pos,this.col,this.nrm,this.gmat,this.gmat2,this.gmat3,this.gmat4,
                    this.wdep,this.wpos,this.wflow]){
      a.clearUpdateRanges();a.needsUpdate=true;
    }
    this.indexDirty=true;
  }

  // Sample the triangles used on the opposite side of the fine window.
  // Skirts can hide a dry crack but cannot join transparent surfaces.
  boundary(sl,i,j,out,cx=sl.cx,cz=sl.cz){
    const c=cz*NCX+cx;
    const x=i*CN/FINE,z=j*CN/FINE,q=Math.min(CN-1,x|0),r=Math.min(CN-1,z|0);
    const u=x-q,v=z-r,flip=u+v>1;
    const a=r*P+q,b=a+1,d=a+P,e=flip?d+1:a;
    const f=flip?u+v-1:1-u-v,g=flip?1-v:u,h=flip?1-u:v;
    const p=c*CV,y=this.pos.array,base=c*CG,D=this.wdep.array,F=this.wflow.array;
    out.grid=this;out.a=p+e;out.b=p+b;out.c=p+d;out.f=f;out.g=g;out.h=h;
    out.y=f*y[(p+e)*3+1]+g*y[(p+b)*3+1]+h*y[(p+d)*3+1];
    out.d=f*D[base+e]+g*D[base+b]+h*D[base+d];
    out.vx=f*F[2*(base+e)]+g*F[2*(base+b)]+h*F[2*(base+d)];
    out.vz=f*F[2*(base+e)+1]+g*F[2*(base+b)+1]+h*F[2*(base+d)+1];
    return out;
  }

  capture(sl,time,x=sl.cx,z=sl.cz){
    const c=z*NCX+x, base=c*CG, A=sl.source.array, H=this.wpos.array, D=this.wdep.array,F=this.wflow.array;
    sl.arrived.array.fill(time+.0001);
    sl.arrived.needsUpdate=true;
    if(!this.wquads[c]){
      A.fill(0);
    }else for(let j=0;j<=FINE;j++)for(let i=0;i<=FINE;i++){
      const u=i*CN/FINE,v=j*CN/FINE,q=Math.min(CN-1,u|0),r=Math.min(CN-1,v|0);
      const a=u-q,b=v-r,k=base+r*P+q, flip=a+b>1;
      const l=flip?k+P+1:k,m=k+1,n=k+P;
      const f=flip?a+b-1:1-a-b,g=flip?1-b:a,h=flip?1-a:b;
      const d=(j*(FINE+1)+i)*4;
      A[d]=H[l*3+1]*f+H[m*3+1]*g+H[n*3+1]*h;
      A[d+1]=D[l]*f+D[m]*g+D[n]*h;
      A[d+2]=F[2*l]*f+F[2*m]*g+F[2*n]*h;
      A[d+3]=F[2*l+1]*f+F[2*m+1]*g+F[2*n+1]*h;
    }
    sl.source.needsUpdate=true;
  }

  // far views: draw every chunk here (the window's detailed meshes are put away)
  setShowAll(on) { if (this.showAll !== on) { this.showAll = on; this.indexDirty = true; } }

  // the window's detailed mesh of chunk (cx, cz) is up (shown) or gone
  setHidden(cx, cz, on) {
    const c = cz * NCX + cx;
    if (c < 0 || c >= NC || this.hidden[c] === (on ? 1 : 0)) return;
    this.hidden[c] = on ? 1 : 0; this.indexDirty = true;
  }

  buildChunk(c) {
    const S = this.store, H = S.H, W = S.W, K = S.K, M = S.M, H0 = S.H0 || H, R = S.R;
    const cx = c % NCX, cz = (c / NCX) | 0, q0 = cx * CN, r0 = cz * CN, base = c * CV;
    const pos = this.pos.array, nrm = this.nrm.array, col = this.col.array, ga = this.gmat.array, g2 = this.gmat2.array, g3 = this.gmat3.array, g4 = this.gmat4.array;
    for (let b = 0; b < P; b++) for (let a = 0; a < P; a++) {
      const q = q0 + a, r = r0 + b, v = base + b * P + a, k = r * W + q;
      const y = H[k];
      pos[v * 3] = MAP_X0 + q * CS; pos[v * 3 + 1] = y; pos[v * 3 + 2] = MAP_Z0 + r * CS;
      const hl = H[q > 0 ? k - 1 : k], hr = H[q < LX ? k + 1 : k], hd = H[r > 0 ? k - W : k], hu = H[r < LZ ? k + W : k];
      let nx = (hl - hr) * 0.5, ny = CS, nz = (hd - hu) * 0.5;
      const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
      nrm[v * 3] = nx / l; nrm[v * 3 + 1] = ny / l; nrm[v * 3 + 2] = nz / l;
      // the cell this corner starts (clamped on the map's far edges) gives its kind and wetness
      const cell = Math.min(r, LZ - 1) * LX + Math.min(q, LX - 1), kind = K[cell], g = GROUND[kind].texture;
      col[v * 3] = M[cell] / 255; col[v * 3 + 1] = y < 0.06 ? 1 - y / 0.06 : 0; col[v * 3 + 2] = grainAt(q * 4, r * 4);
      ga[v * 4] = g === 1 ? 255 : 0; ga[v * 4 + 1] = g === 2 ? 255 : 0; ga[v * 4 + 2] = g === 3 ? 255 : 0; ga[v * 4 + 3] = S.P ? S.P[cell] : g === 2 ? 190 : 128;
      g2[v * 4] = g === 4 ? 255 : 0; g2[v * 4 + 1] = g === 5 ? 255 : 0; g2[v * 4 + 2] = g === 6 ? 255 : 0; g2[v * 4 + 3] = g === 7 ? 255 : 0;
      if(S.runoff && y>70 && q>0 && r>0 && q<LX && r<LZ){
        // A lattice corner borders four cells. One high snow cell should
        // not make an entire triangular face white on a distant cliff.
        const snow=((K[cell]===4)+(K[cell-1]===4)+(K[cell-LX]===4)+(K[cell-1-LX]===4))*.25;
        if(g===4||g===6 && snow>0){
          g2[v*4]=Math.round(255*snow);g2[v*4+2]=255-g2[v*4];
          col[v*3]=Math.max(col[v*3],Math.min(1,S.runoff.depth[k]*15));
        }
      }
      g3[v * 4] = g === 8 ? 255 : 0;
      g4[v * 4 + 2] = kind > 10 ? kind : 0;
      g4[v * 4] = g === 9 ? 255 : 0; g4[v * 4 + 1] = g === 10 ? 255 : 0;
      // row 45: how deep it is dug below the ground as laid, and the loose ground left over the rock (as the window)
      g3[v * 4 + 2] = digByte(H0[k] - y); g3[v * 4 + 3] = R ? digByte(y - R[k]) : 255;
    }
    this.buildWater(c);
    for (let side = 0; side < 4; side++) for (let t = 0; t < P; t++) {
      const e = base + edge(side, t), s = base + CG + side * P + t;
      pos[s * 3] = pos[e * 3]; pos[s * 3 + 1] = pos[e * 3 + 1] - SKIRT; pos[s * 3 + 2] = pos[e * 3 + 2];
      for (let u = 0; u < 3; u++) { nrm[s * 3 + u] = nrm[e * 3 + u]; col[s * 3 + u] = col[e * 3 + u]; }
      for (let u = 0; u < 4; u++) { ga[s * 4 + u] = ga[e * 4 + u]; g2[s * 4 + u] = g2[e * 4 + u]; g3[s * 4 + u] = g3[e * 4 + u]; g4[s * 4 + u] = g4[e * 4 + u]; }
    }
    this.built[c] = S.version[c];
  }

  // Row 42: the shower's dampness (damp.js) moves on; the far ground shows it. Returns true when it has moved far
  // enough to be seen since it was last drawn (so the picture rests between those steps while the ground dries).
  stepDamp(dt, rain, dryMul, depth = null) {   // (depth: the real rain a second, weather.js rows 43, 44; damp.js)
    const D = this.store.damp;
    if (!D.step(dt, rain, dryMul, depth) && !this.dampOn.value) return false;
    const on = D.any ? 1 : 0, sh = this.dampShown, v = D.v;
    let far = on !== this.dampOn.value;
    for (let k = 0; k < v.length && !far; k++) if (Math.abs(v[k] - sh[k]) > 0.01) far = true;
    this.dampOn.value = on;
    if (far) sh.set(v);
    return far;
  }

  // a chunk's water: each lattice point's depth (from the coarse heights, but only beside a cell that holds water, so
  // a dry hole dug below the water level stays dry) and the quads that have any
  buildWater(c) {
    const S = this.store, H = S.H, W = S.W, Wm = S.Wm, WS = S.WS, d = this.wdep.array, wp = this.wpos.array;
    const cx = c % NCX, cz = (c / NCX) | 0, q0 = cx * CN, r0 = cz * CN, base = c * CG;
    let any = false;
    for (let b = 0; b < P; b++) for (let a = 0; a < P; a++) {
      const q = q0 + a, r = r0 + b;
      let wet = false;
      for (let dr = -1; dr <= 0 && !wet; dr++) for (let dq = -1; dq <= 0; dq++) {
        const qq = q + dq, rr = r + dr;
        if (qq >= 0 && rr >= 0 && qq < LX && rr < LZ && Wm[rr * LX + qq]) { wet = true; break; }
      }
      const k=r*W+q,current=S.runoff?.knot(k,this.sampleFlow??={}),depth=current?.d||0;
      let ws=WS?WS[k]:WATER;
      if(S.runoff){
        if(depth>.004){ws=Math.max(wet?ws:0,H[k]+depth);wet=true;}
        else if(!wet)ws=H[k]-.04;
        const flow=this.wflow.array,v=(base+b*P+a)*2;
        flow[v]=current.x*WATER_PACE;
        flow[v+1]=current.z*WATER_PACE;
      }
      d[base + b * P + a] = wet ? ws - H[r * W + q] : S.runoff?-.04:-.2;
      wp[(base + b * P + a) * 3 + 1] = ws;
      if (wet) any = true;
    }
    let list = null;
    if (any) {
      const qs = [];
      for (let b = 0; b < CN; b++) for (let a = 0; a < CN; a++) {
        const p = base + b * P + a;
        if (d[p] > 0 || d[p + 1] > 0 || d[p + P] > 0 || d[p + P + 1] > 0) qs.push(p);
      }
      if (qs.length) list = Uint32Array.from(qs);
    }
    const prev=this.wquads[c];
    if((list || prev) && (!prev || !list || list.length!==prev.length || list.some((v,i)=>v!==prev[i])))this.indexDirty=true;
    this.wquads[c] = list;
  }

  // pick each chunk's detail and rebuild chunks whose coarse ground changed. view: { x, z, r } the patch of ground on
  // screen (centre and radius), ppu: pixels a world unit. Returns true when anything changed.
  update(view, ppu) {
    const S = this.store;
    let changed = false;
    // Rebuild the visible part of the wet frontier. Keep off-screen
    // changes queued until the player approaches. No global GPU uploads.
    if(S.runoff?.dirty.size){
      let count=0;
      for(const c of S.runoff.dirty){
        const x=MAP_X0+(c%NCX+.5)*CHUNK,z=MAP_Z0+((c/NCX|0)+.5)*CHUNK;
        if(Math.abs(x-view.x)>view.r+70||Math.abs(z-view.z)>view.r+70)continue;
        S.runoff.dirty.delete(c);
        this.buildChunk(c);
        for(const [a,k] of [[this.wpos,3],[this.wdep,1],[this.wflow,2],[this.pos,3],[this.nrm,3],[this.col,3],[this.gmat,4],[this.gmat2,4],[this.gmat3,4],[this.gmat4,4]]){
          const size=(a===this.pos||a===this.nrm||a===this.col||a===this.gmat||a===this.gmat2||a===this.gmat3||a===this.gmat4?CV:CG)*k;
          a.addUpdateRange(c*size,size);
          a.needsUpdate=true;
        }
        changed=true;
        if(++count>=14)break;
      }
    }
    // chunks whose coarse ground changed (their neighbours too: the corners on a shared edge belong to both),
    // one a frame (nine chunk builds, about 2 ms) so a slide that stores several chunks never lands in one frame
    let lo = -1, hi = -1, budget = 1;
    for (let c = 0; c < NC && budget > 0; c++) {
      if (this.built[c] === S.version[c]) continue;
      budget--;
      const cx = c % NCX, cz = (c / NCX) | 0;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const x = cx + dx, z = cz + dz;
        if (x < 0 || z < 0 || x >= NCX || z >= NCZ) continue;
        const n = z * NCX + x;
        const keep = this.built[n];
        this.buildChunk(n);
        if (n !== c) this.built[n] = keep;   // a neighbour still redraws for its own changes
        lo = lo < 0 ? n : Math.min(lo, n); hi = Math.max(hi, n);
      }
      this.built[c] = S.version[c];
      this.stats.rebuilds++;
    }
    if (hi >= 0) {
      for (const [a, k] of [[this.pos, 3], [this.nrm, 3], [this.col, 3], [this.gmat, 4], [this.gmat2, 4], [this.gmat3, 4], [this.gmat4, 4]]) {
        queueRange(a, lo * CV * k, (hi - lo + 1) * CV * k);
      }
      if(S.runoff)queueRange(this.wflow,lo*CG*2,(hi-lo+1)*CG*2);
      queueRange(this.wdep, lo * CG, (hi - lo + 1) * CG);
      queueRange(this.wpos, lo * CG * 3, (hi - lo + 1) * CG * 3);
      changed = true;
    }
    // detail: by the size of a coarse cell on screen, then coarser for chunks well off screen
    const px = CS * ppu, base = px >= 5 ? 1 : px >= 2.5 ? 2 : 4;
    const binX=Math.floor(view.x/8),binZ=Math.floor(view.z/8),binR=Math.ceil(view.r/8);
    if(!this.indexDirty && binX===this.binX && binZ===this.binZ && binR===this.binR && base===this.lod)return changed;
    this.binX=binX;this.binZ=binZ;this.binR=binR;this.lod=base;
    for (let c = 0; c < NC; c++) {
      const cx = c % NCX, cz = (c / NCX) | 0;
      const mx = MAP_X0 + (cx + 0.5) * CHUNK, mz = MAP_Z0 + (cz + 0.5) * CHUNK;
      const off = Math.sqrt((mx-view.x)**2+(mz-view.z)**2) - view.r - CHUNK * 0.71;
      this.want[c] = (off>48 || S.core && central(cx,cz)) ? 0 : off < CHUNK ? base : off < CHUNK * 3 ? Math.max(base, 2) : 4;
      if (this.want[c] !== this.step[c]) this.indexDirty = true;
    }
    if (this.indexDirty) { this.reindex(); changed = true; }
    return changed;
  }

  reindex() {
    const idx = this.idx.array;
    let o = 0;
    for (let c = 0; c < NC; c++) {
      const st = this.want[c];
      this.step[c] = st;
      if (!st || this.hidden[c] && !this.showAll) continue;
      const base = c * CV;
      for (let b = 0; b < CN; b += st) for (let a = 0; a < CN; a += st) {
        const p = base + b * P + a, q = p + st, r = p + st * P, s = r + st;
        idx[o++] = p; idx[o++] = r; idx[o++] = q; idx[o++] = q; idx[o++] = r; idx[o++] = s;
      }
      for (let side = 0; side < 4; side++) for (let t = 0; t < CN; t += st) {
        const e0 = base + edge(side, t), e1 = base + edge(side, t + st), s0 = base + CG + side * P + t, s1 = s0 + st;
        idx[o++] = e0; idx[o++] = s0; idx[o++] = e1; idx[o++] = e1; idx[o++] = s0; idx[o++] = s1;
        idx[o++] = e0; idx[o++] = e1; idx[o++] = s0; idx[o++] = e1; idx[o++] = s1; idx[o++] = s0;
      }
    }
    this.idx.clearUpdateRanges(); this.idx.addUpdateRange(0, o); this.idx.needsUpdate = true;
    this.mesh.geometry.setDrawRange(0, o);
    this.mesh.visible = o > 0;
    // the water: every quad that holds any, in chunks the window does not show
    const wi = this.widx.array;
    let w = 0;
    for (let c = 0; c < NC; c++) {
      const L = this.wquads[c];
      if (!this.step[c] || !L || (this.hidden[c] && !this.showAll)) continue;
      for (let k = 0; k < L.length; k++) {
        const p = L[k], q = p + 1, r = p + P, t = r + 1;
        wi[w++] = p; wi[w++] = r; wi[w++] = q; wi[w++] = q; wi[w++] = r; wi[w++] = t;
      }
    }
    this.widx.clearUpdateRanges(); this.widx.addUpdateRange(0, w); this.widx.needsUpdate = true;
    this.water.geometry.setDrawRange(0, w);
    this.water.visible = w > 0;
    this.stats.waterTris = w / 3;
    this.indexDirty = false;
    this.stats.indexed++; this.stats.tris = o / 3;
  }
}

// lattice point t along edge side (0: low z row, 1: high z row, 2: low x column, 3: high x column)
function edge(side, t) {
  return side === 0 ? t : side === 1 ? (P - 1) * P + t : side === 2 ? t * P : t * P + P - 1;
}

}

const Central=gridMeshes(basin);
export class FarTerrain extends gridMeshes(domain) {
  constructor(store,material,water){
    super(store,material,water);
    this.core=new Central(store.core,material,water);
  }
  restoreGround(){
    super.restoreGround();this.core.restoreGround();
  }
  boundary(sl,i,j,out){
    return central(sl.cx,sl.cz)?this.core.boundary(sl,i,j,out,sl.cx-BX,sl.cz-BZ):super.boundary(sl,i,j,out);
  }
  setHidden(x,z,on){
    if(central(x,z))this.core.setHidden(x-BX,z-BZ,on);
    else super.setHidden(x,z,on);
  }
  setShowAll(on){super.setShowAll(on);this.core.setShowAll(on);}
  update(view,ppu){
    const changed=this.core.update(view,ppu);
    return super.update(view,ppu)||changed;
  }
  flush(){
    if(this.indexDirty)super.reindex();
    if(this.core.indexDirty)this.core.reindex();
  }
  capture(sl,time){
    if(central(sl.cx,sl.cz))this.core.capture(sl,time,sl.cx-BX,sl.cz-BZ);
    else super.capture(sl,time);
  }
}
