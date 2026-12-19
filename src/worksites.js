// Additional fine ground for active jobs beyond the main Preserve window.
// A chunk always belongs to exactly one solver. The camera isn't an input.
import { Sand, BLOCK } from './sim.js';
import { CHUNK, FINE, MAP_X0, MAP_Z0, NCX, NCZ } from './chunks.js';

const cxOf = x => Math.floor((x - MAP_X0) / CHUNK);
const czOf = z => Math.floor((z - MAP_Z0) / CHUNK);
const id = (cx,cz) => cz * NCX + cx;
const valid = (cx,cz) => cx >= 0 && cz >= 0 && cx < NCX && cz < NCZ;

export class Worksites {
  constructor(win) {
    this.win = win;
    this.sites = new Set();
    this.owners = new Map();
    this.pools = new Map();
    this.tick = 0;
  }

  reset() {
    this.sites.clear();
    this.owners.clear();
    this.pools.clear();
  }

  // Recent pours keep flowing after the window moves. Coalesce brush samples
  // by chunk, keeping the last few independent pours on low-memory devices.
  pour(x,z,seconds=30) {
    const key = id(cxOf(x),czOf(z));
    const until=Math.max(this.tick+30*seconds,this.pools.get(key)?.until||0);
    this.pools.delete(key);
    this.pools.set(key, {x,z,until});
    if (this.pools.size > 6) this.pools.delete(this.pools.keys().next().value);
  }

  activeAt(x,z) {
    const s=this.owners.get(id(cxOf(x),czOf(z)))?.sand;
    return s?.inside(x,z) ? s : null;
  }

  at(x,z,work = false) {
    const w = this.win, main = w.sand, cx = cxOf(x), cz = czOf(z);
    if (!valid(cx,cz) || w.slotOf(cx,cz) >= 0) return main;
    let site = this.owners.get(id(cx,cz));
    if (!site) {
      // Allow room for a bucket, blade or auger on either side of a seam.
      const x0 = Math.round((x-MAP_X0)/CHUNK)-1, z0 = Math.round((z-MAP_Z0)/CHUNK)-1;
      let wide = work;
      for (let j=z0; wide && j<=z0+1; j++) for (let i=x0; i<=x0+1; i++)
        if (!valid(i,j) || w.slotOf(i,j)>=0 || this.owners.has(id(i,j))) wide = false;
      site = wide ? this.open(x0,z0,2) : this.open(cx,cz,1);
    }
    site.last = this.tick;
    return site.sand;
  }

  open(cx,cz,size) {
    const {sand:main,store} = this.win;
    const s = new Sand(FINE*size, CHUNK*size);
    s.ox = MAP_X0 + (cx+size/2)*CHUNK;
    s.oz = MAP_Z0 + (cz+size/2)*CHUNK;
    s.bound = main.bound;
    s.yTop = main.yTop;
    s.rock = new Float32Array(s.n*s.n);
    s.roughOff = main.roughOff;
    s.fillRough(0,0,s.n,s.n);
    s.seaLevel = main.seaLevel;
    s.far = {store, sample:(arr,x,z) => arr===s.h ? main.heightAt(x,z) :
      arr===s.w ? main.sample(main.w,x,z) : arr===s.m ? main.sample(main.m,x,z) : 0};
    // The route map is read-only. Keep local query scratch and cell data.
    if(main.ground.store){
      const g=main.ground;
      if(!g.plants)g.buildPlants();
      for(const key of ['store','flora','bound','yard','track','tx0','tz0','tnx','tnz','plants'])s.ground[key]=g[key];
    }
    s.layers.buried = main.layers.buried;
    s.layers.pours = main.layers.pours;
    s.layers.films = main.layers.films;
    s.layers.lastUpdate = s.layers.seconds = main.layers.seconds;
    s.userSprings = main.userSprings;
    s.onUserSpring = (x,z) => main.onUserSpring?.(x,z);
    const site = {sand:s, chunks:[], last:this.tick, cursor:0};
    for (let j=0; j<size; j++) for (let i=0; i<size; i++) {
      const base = (j*s.n+i)*FINE;
      store.fillInto(cx+i,cz+j,s,s.n,base);
      const side=FINE/BLOCK;
      for(let r=0;r<side;r++){
        const start=(j*side+r)*s.nb+i*side;
        if(s.settling)s.awake.set(s.settling.subarray(r*side,(r+1)*side),start);
        else s.awake.fill(0,start,start+side);
      }
      site.chunks.push({cx:cx+i,cz:cz+j,base});
      this.owners.set(id(cx+i,cz+j),site);
    }
    s.resetWaterState();
    this.sites.add(site);
    return site;
  }

  // Called at 30 Hz, using elapsed game seconds. Remote geometry is only
  // published to the coarse map a chunk at a time.
  step(dt) {
    this.tick++;
    const {sand:main,store} = this.win;
    for (const sp of main.userSprings) this.at(sp.x,sp.z,true);
    for (const [key,p] of this.pools) {
      if (p.until < this.tick) this.pools.delete(key);
      else this.at(p.x,p.z);
    }
    for (const site of this.sites) {
      const s = site.sand;
      if (!this.win.busy && this.tick-site.last > 90) { this.close(site); continue; }
      s.dryMul = main.dryMul;
      s.evapMul = main.evapMul;
      s.step(dt);
      s.pours.length = s.slideN = 0;
      if (this.tick % 8 === 0) {
        const c = site.chunks[site.cursor++ % site.chunks.length];
        store.coarseFrom(c.cx,c.cz,s,s.n,c.base);
      }
    }
    return false;
  }

  close(site,incoming = []) {
    const s = site.sand;
    // The main solver receives water velocity and sediment directly. Only
    // dormant chunks need to settle suspended mass before going into storage.
    for (const c of site.chunks) {
      const slot = incoming.findIndex(([x,z]) => x===c.cx && z===c.cz);
      if (slot>=0) this.win.stage[slot].live = {s,base:c.base};
      else for (let j=0; j<FINE; j++) {
        const a = c.base + s.n*j;
        for (let i=a; i<a+FINE; i++) if (s.sed[i]>0) s.settleAll(i);
      }
    }
    for (const c of site.chunks) {
      this.win.store.saveFrom(c.cx,c.cz,s,s.n,c.base);
      this.owners.delete(id(c.cx,c.cz));
    }
    this.sites.delete(site);
  }

  // A shift takes several frames. Refresh staged cells at the point of
  // transfer, including any work done since their original prefetch.
  handoff(incoming) {
    if (!this.sites.size) return;
    const changed = new Set();
    for (const [x,z] of incoming) {
      const site = this.owners.get(id(x,z));
      if (!site) continue;
      for (const c of site.chunks) changed.add(id(c.cx,c.cz));
      this.close(site,incoming);
    }
    incoming.forEach(([x,z],i) => {
      if (changed.has(id(x,z))) this.win.prepare(x,z,i);
    });
  }
}
