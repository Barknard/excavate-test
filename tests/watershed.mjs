import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ChunkStore} from '../src/chunks.js';
import {Sand} from '../src/sim.js';
import {SimWindow} from '../src/simwindow.js';

const g=new ChunkStore(123,false,true),r=g.runoff;
test('unrouted springs move water and solids offscreen, respect bedrock and reset dry',()=>{
  assert.equal(g.world.river.pts.length,0);
  assert.equal(r.sources.length,4);
  assert.ok(g.top>95);
  assert.equal(r.depth.some(Boolean),false);
  for(let n=0;n<600;n++)r.advance(.1);
  assert.ok(r.count>350 && r.removed>0 && r.settled>0);
  let w=r.out,m=r.exported;
  for(const k of r.nodes.subarray(0,r.count)){
    assert.ok(r.depth[k]>=0 && r.load[k]>=0 && g.H[k]>=g.R[k]-.0001);
    w+=r.depth[k];m+=r.load[k]+r.wear[k];
  }
  assert.ok(Math.abs(w-r.added)<1e-7 && Math.abs(m)<1e-7);
  g.reset();assert.equal(r.ticks,0);assert.ok(!r.depth.some(Boolean));
});
test('a raised obstruction diverts the first flux',()=>{
  const k=r.sources[0].k;
  r.step();
  const next=[1,-1,r.width,-r.width,r.width-1,r.width+1,-r.width-1,-r.width+1].map(i=>k+i);
  const to=next.find(i=>r.depth[i]>0);
  assert.ok(to);
  g.reset();r.edit[to]=20;r.step();
  assert.equal(r.depth[to],0);assert.ok(next.some(i=>r.depth[i]>0));
  g.reset();
});
test('pan to a running stream and back to resting dirt without reactivating the bed',()=>{
  const s=new Sand(512,64);s.rock=new Float32Array(s.h.length);
  const win=new SimWindow(s,g);s.far=win;win.loadAll();
  const move=(x,z)=>{let i=0;while(win.update(x,z))assert.ok(++i<=18);};
  s.awake.fill(0);
  const i=s.cellAt(4,5);s.h[i]+=.33;const level=s.h[i];win.noteChanges();
  const p=r.sources[0];for(let i=0;i<80;i++)r.advance(.1,s);
  move(p.x,p.z);
  assert.ok(s.sample(s.w,p.x,p.z)>.04);
  const mass=r.added,ticks=r.ticks;
  move(0,0);assert.equal(r.added,mass);assert.equal(r.ticks,ticks);
  assert.ok(!s.awake.some(Boolean));assert.equal(s.streamArea,0);
  for(let n=0;n<60;n++)s.step(1/60);
  assert.equal(s.h[i],level);
  const x=i%s.n,z=i/s.n|0;s.wakeCells(x,z,x,z);
  for(let n=0;n<15;n++)s.step(1/60);
  assert.ok(s.h[i]<level);
});
