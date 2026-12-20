import {test} from 'node:test';
import assert from 'node:assert/strict';
import {stageSnapshot,openStore} from '../src/site-store.js';
import {World} from '../src/framework/world.js';

test('staging copies live subviews precisely, transfers only scratch, reuses the returned buffer',()=>{
  const data=new Float32Array(4096).map((v,i)=>i/8),h=data.subarray(1,3000);
  const w=new Int16Array(4098).fill(-190),markers=new Uint8Array(73).fill(31);
  const packet=()=>({sand:{h,markers},region:{sites:[{ground:{w}}],current:data,grid:{fine:new Map([[1,h]])}}});
  const r=packet(),buffer=stageSnapshot(r);
  assert.notEqual(buffer,data.buffer);
  const isolated=structuredClone({r,buffer},{transfer:[buffer]});
  assert.equal(buffer.byteLength,0);
  assert.deepEqual(isolated.r.sand.h,h);
  assert.deepEqual(isolated.r.region.sites[0].ground.w,w);
  assert.deepEqual(isolated.r.region.grid.fine.get(1),h);
  h[0]=-1;w[0]=17;markers[0]=18;
  assert.equal(isolated.r.sand.h[0],1/8);
  assert.equal(isolated.r.region.sites[0].ground.w[0],-190);
  assert.equal(isolated.r.sand.markers[0],31);
  const next=packet();
  assert.equal(stageSnapshot(next,isolated.buffer),isolated.buffer);
  assert.equal(next.sand.h[0],-1);
  assert.equal(next.region.sites[0].ground.w[0],17);
});

test('the clock accounts for time lost to clamping and every deferred tick',()=>{
  const w=new World({rate:60,maxSteps:4});
  let calls=0;
  w.use('first',()=>++calls).use('second',()=>++calls);
  for(let i=0;i<50;i++){
    w.advance(.1,0);
    assert.ok(Math.abs(w.elapsed-w.discarded-w.tick*w.dt-w.remainder)<1e-9);
  }
  assert.equal(w.deferredFrames,50);assert.equal(w.tick,50);
  w.advance(0);assert.equal(calls,106);
  assert.ok(Math.abs(w.elapsed-w.discarded-w.tick*w.dt)<1e-9);
  w.reset(11);assert.equal(w.elapsed+w.discarded+w.deferredFrames,0);
});

test('an explicit practice seed never writes or clears a real slot',async()=>{
  const s=openStore('preserve',true);
  assert.equal(await s.load(),null);
  assert.equal(await s.save(()=>assert.fail('unexpected snapshot')),false);
  assert.equal(await s.clear(),true);
  assert.equal(await s.exportSite(()=>assert.fail('unexpected export')),false);
});