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
function move(w,x,z){
  let ticks=0;
  while(w.update(x,z))assert.ok(++ticks<=17);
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
    for(let i=-19;i<19;i++)for(let j=-19;j<19;j++){
      const k=s.cellAt(p.x+(i+.5)*s.dx,p.z+(j+.5)*s.dx);
      v+=Math.max(0,s.h[k]-BASE)*s.dx*s.dx;
    }
    return v;
  };
  for(const p of bins){
    assert.equal(s.materialAt(p.x,p.z),p.kind,p.name);
    assert.ok(volume(p)>20,p.name+" "+volume(p));
    assert.equal(s.rock[s.cellAt(p.x-p.dx*2.5,p.z-p.dz*2.5)]>BASE+2,true);
    assert.ok(s.h[s.cellAt(p.x+p.dx*2.6,p.z+p.dz*2.6)]<=BASE+.01);
  }
  const [sand,soil]=bins, before=volume(sand),adjacent=volume(soil);
  s.addMound(-6.15,-8.1,.82,44,.1,KIND.sand,true);
  assert.ok(volume(sand)>before+.6);
  assert.equal(volume(soil),adjacent);
  const amount=volume(sand);
  s.dirty.fill(1);w.noteChanges();
  move(w,-781,736);move(w,0,0);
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
