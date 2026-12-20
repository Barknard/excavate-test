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

test('springs prime dry beds once then taper even if a source is dammed',()=>{
  g.reset();
  const p=r.sources[0],W=r.width;
  for(const d of [-1,1,W,-W,W+1,W-1,1-W,-1-W])r.edit[p.k+d]=40;
  r.step();
  for(const src of r.sources)assert.equal(src.flow,src.rate*4);
  for(let n=0;n<320;n++)r.step();
  assert.ok(r.sources.every(src=>src.surge===0 && src.flow<=src.rate));
  assert.ok(r.sources.some(src=>src.reach>=8));
  assert.ok(r.depth[p.k]<=2.6 && p.reach===0);
  r.edit.fill(0);
  for(let n=0;n<20;n++)r.step();
  assert.equal(p.surge,0);
  g.reset();
});

test('water pours, stream flow and a tyre wake exchange volume once across scales',()=>{
  const s=new Sand(512,64);s.rock=new Float32Array(s.h.length);
  const win=new SimWindow(s,g);s.far=win;win.loadAll();
  const p=r.sources[0];
  for(let i=0;i<50;i++)r.advance(.1,s);
  while(win.update(p.x,p.z)){}
  const scale=(s.dx/r.CS)**2;
  const volume=()=>r.out+r.depth.reduce((a,b)=>a+b,0)+s.waterTotal*scale;
  const before=volume(),initial=s.sample(s.w,p.x,p.z);
  s.addWater(p.x,p.z,.25,12);
  assert.ok(s.sample(s.w,p.x,p.z)>initial);
  r.join(s);
  assert.ok(Math.abs(r.joined-12*scale)<1e-7);
  assert.ok(Math.abs(volume()-before-12*scale)<1e-7);
  const joined=r.joined;r.sync(s);r.join(s);assert.equal(r.joined,joined);
  const wake=s.moveWater(p.x,p.z,.28,p.x+2,p.z+2,.2);
  assert.ok(wake>0 && r.drawn>0);
  assert.ok(Math.abs(volume()-before-12*scale)<1e-7);
  const k=s.cellAt(p.x,p.z);
  s.shore[k]=255;s.w[k]=.2;s.waterTotal+=.2;
  r.join(s);
  assert.equal(s.w[k],Math.fround(.2));
  g.reset();
});

test('continuous river cross sections do not expose D8 direction strokes',()=>{
  g.reset();
  const s=new Sand(512,64);s.rock=new Float32Array(s.h.length);
  const win=new SimWindow(s,g);s.far=win;win.loadAll();
  const a=r.sources[0],W=r.width;
  s.ox=a.x;s.oz=a.z;s.h.fill(5);s.w.fill(0);
  const original=g.H.slice(),axes=g.current.axes;
  try{
    for(let y=-10;y<=10;y++)for(let x=-10;x<=10;x++){
      const k=a.k+y*W+x;
      g.H[k]=5;
      r.depth[k]=y===0?.18:0;
      r.course[k]=x%2?1:1+W;
      axes[2*k]=1.7;axes[2*k+1]=0;
    }
    r.sync(s);
    const h=s.stream.slice();
    const row=s.n/2*s.n;
    for(let x=40;x<s.n-40;x++){
      assert.ok(h[row+x]>.12);
      assert.ok(Math.abs(h[row+x]-h[row+x-1])<1e-6);
      assert.ok(Math.abs(s.streamX[row+x]-1.7)<.001);
    }
    const far=r.knot(a.k,{});
    assert.ok(Math.abs(far.d-h[row+256])<.002);
    assert.ok(Math.abs(far.x-1.7)<1e-5);
    r.course.fill(0);r.sync(s,true);
    assert.deepEqual(s.stream,h);
    s.h[row+256]+=1;r.sync(s,true);assert.equal(s.stream[row+256],0);
    r.depth.fill(0);r.sync(s,true);
    assert.equal(s.streamArea,0);assert.ok(!s.stream.some(Boolean));
  }finally{g.H.set(original);g.reset();}
});

test('summer mountain cover stays consistent near boulders and eliminates isolated snow tiles',()=>{
  const snow=4;
  let kept=0;
  for(let i=0;i<g.K.length;i++){
    if(g.K[i]===snow){
      kept++;
      if(g.drift[i])assert.ok(g.drift[i]>=13);
    }
  }
  assert.ok(kept>0);
  // Seed 123 has an isolated white patch beside a mountain tributary.
  const k=g.cellOf(-262,-646);
  assert.notEqual(g.K[k],snow);
  assert.notEqual(g.K0[k],snow);
});
