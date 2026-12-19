import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Sand } from '../src/sim.js';
import { SimWindow } from '../src/simwindow.js';
import { domain, basin, ChunkStore, BASE } from '../src/chunks.js';
import { KIND } from '../src/materials.js';

function setup(){
  const s=new Sand(512,64);
  s.rock=new Float32Array(s.h.length);
  const w=new SimWindow(s,new ChunkStore(123));
  s.far=w;s.bound=876;w.loadAll();
  return {s,w};
}
function move(w,x,z,limit=17){
  let ticks=0;
  while(w.update(x,z))assert.ok(++ticks<=limit);
  assert.ok(w.sand.inside(x,z,2));
}
test('100x Preserve uses a fixed-size local simulation, retaining edits across disjoint regions',()=>{
  assert.equal(domain.NCX*domain.NCZ,100*basin.NCX*basin.NCZ);
  const {s,w}=setup();
  const here=s.cellAt(3,2);
  s.h[here]+=1;const original=s.h[here];
  s.dirty.fill(1);w.noteChanges();
  const x=802,z=708;
  const remote=w.sites.at(x,z,true);
  const k=remote.cellAt(x,z);
  remote.h[k]-=.11;
  const h=remote.h[k];
  w.update(x,z);
  remote.w[k]=.46;remote.vx[k]=.26;
  move(w,x,z);
  assert.equal(w.sites.sites.size,0);
  const local=s.cellAt(x,z);
  assert.equal(s.h[local],h);
  assert.equal(s.w[local],remote.w[k]);
  assert.equal(s.vx[local],remote.vx[k]);
  assert.equal(s.h.length,512**2);
  move(w,-828,-799);move(w,0,0);
  assert.equal(s.h[here],original);
  assert.equal(s.h.every(Number.isFinite),true);
});
test('open-front bunkers retain a fresh deposit and do not count the divider as sand',()=>{
  const {s,w}=setup();
  const bins=w.store.world.piles;
  assert.equal(new Set(bins.map(p=>p.kind)).size,16);
  assert.deepEqual(bins.slice(0,4).map(p=>p.name),['sand','soil','gravel','rock']);
  const volume=p=>{
    let v=0;
    for(let i=-37;i<37;i++)for(let j=-37;j<37;j++){
      const k=s.cellAt(p.x+(i+.5)*s.dx,p.z+(j+.5)*s.dx);
      v+=Math.max(0,s.h[k]-BASE)*s.dx*s.dx;
    }
    return v;
  };
  for(const p of bins){
    move(w,p.x,p.z,30);
    assert.equal(s.materialAt(p.x,p.z),p.kind,p.name);
    assert.ok(volume(p)>20,p.name+" "+volume(p));
    assert.equal(s.rock[s.cellAt(p.x-p.dx*p.r,p.z-p.dz*p.r)]>BASE+2,true);
    assert.ok(s.h[s.cellAt(p.x+p.dx*3,p.z+p.dz*3)]<=BASE+.01);
  }
  const [sand,soil]=bins;
  move(w,sand.x,sand.z,30);
  const before=volume(sand),adjacent=volume(soil);
  s.addMound(sand.x-.6*sand.dx+1.35*sand.dz,sand.z-.6*sand.dz-1.35*sand.dx,.82,44,.1,KIND.sand,true);
  assert.ok(volume(sand)>before+.6);
  assert.equal(volume(soil),adjacent);
  const amount=volume(sand);
  s.dirty.fill(1);w.noteChanges();
  move(w,-781,736);move(w,sand.x,sand.z,30);
  assert.equal(volume(sand),amount);
});

test('regional centres, catchment and routes extend well outside the depot at both resolutions',()=>{
  const store=new ChunkStore(123),w=store.world;
  assert.equal(store.core.world,w);
  assert.equal(w.scale,10);
  for(const [i,b] of w.biomes.entries()){
    if(!i)continue;
    assert.ok(b.r>200 && Math.hypot(b.x,b.z)>350,b.name);
    assert.ok(w.weights(b.x,b.z)[i]>.15,b.name);
  }
  for(const t of w.tracks){
    assert.deepEqual(t.pts[0],[0,0]);
    assert.ok(t.len.at(-1)>300);
    assert.ok(w.trackDist(...t.end)<.01);
    assert.ok(t.prof.every(Number.isFinite));
  }
  const r=w.river,i=Math.floor(r.pts.length*.51),p=r.pts[i];
  assert.ok(w.riverAt(...p).d<.01 && r.hw[i]>8);
  assert.ok(w.lake.rx>80 && w.lake.rz>60);
  const s=new Sand(64,8);s.ox=p[0];s.oz=p[1];s.w.fill(.3);
  s.shore=new Uint8Array(64*64).fill(254);
  s.setRiver({pts:r.pts,current:store.current,live:true});
  assert.ok(s.riverCN>1500 && s.riverFlow);
  s.setRiver(null);
  assert.ok(s.vx.every(x=>!x)&&s.vz.every(x=>!x));
});
test('ambient river stays balanced across camera travel, and an actual disturbance wakes it',()=>{
  const {s,w}=setup(),r=w.store.world.river;
  const [x,z]=r.pts[Math.floor(r.pts.length*.5)];
  move(w,x,z);
  const river={pts:r.pts,current:w.store.current,live:true,background:true,
    src:[{x,z,ws:s.heightAt(x,z)+s.sample(s.w,x,z),q:r.flow,r:1}]};
  s.setRiver(river);
  const k=s.cellAt(x,z),depth=s.w[k];
  assert.ok(depth>0 && s.riverCN>500);
  for(let i=0;i<15;i++)s.step(1/60);
  assert.equal(s.waterOn,false);
  assert.equal(s.w[k],depth);
  s.addWater(x,z,.85,5);s.step(1/60);
  assert.ok(s.waterOn && s.w[k]>depth);
  s.dirty.fill(1);w.noteChanges();
  const elevated=s.w[k],motion=s.ux[k];
  move(w,0,0);move(w,x,z);
  const kk=s.cellAt(x,z);
  assert.equal(s.w[kk],elevated);
  assert.equal(s.ux[kk],motion);
  assert.ok(s.waterOn);
});
