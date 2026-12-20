import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Sand,GROUND} from '../src/sim.js';
import {KIND} from '../src/materials.js';
import {SimWindow} from '../src/simwindow.js';
import {ChunkStore} from '../src/chunks.js';
import {registerHooks} from 'node:module';
registerHooks({resolve(name,ctx,next){
  return name==='three'?{url:new URL('../vendor/three.min.js',import.meta.url).href,shortCircuit:true}:next(name,ctx);
}});
const {RoadJob}=await import('../src/roadjob.js');

function plot(g,dx=.125) {
  const s=new Sand(32,32*dx);
  s.mat.fill(g);s.under.fill(g);s.pack.fill(0);s.h.fill(2);
  return s;
}
const sum=a=>a.reduce((v,x)=>v+x,0);
const near=(x,y,tol=.00001)=>assert.ok(Math.abs(x-y)<tol,x+' vs '+y);

test('underwater cuts and redumps conserve bed, load and cloud for every material on both grids',()=>{
  for(const dx of [.125,1/6]) for(const g of GROUND.keys()) {
    const s=plot(g,dx),m={},parts=new Float64Array(GROUND.length);
    s.w.fill(.16);s.resetWaterState();
    const before=s.totalSand();
    const v=s.cutBelow(0,0,.46,1.7,10,m,{parts});
    assert.ok(v>0,GROUND[g].name);near(sum(parts),v);
    near(parts[g===KIND.grass?KIND.soil:g],v);
    near(s.totalSand()+v,before,.0001);
    s.addMound(.95,0,.4,v,m.v,m.mat,true);
    near(s.totalSand(),before,.0001);
    for(let i=0;i<20;i++)s.step(1/60);
    near(s.totalSand()+s.sedOut,before,.006);
    assert.ok(s.sed.every((v,i)=>v>=0 && s.fine[i]>=0 && s.fine[i]<=v+1e-6));
  }
});

test('submerged tyres discriminate beds and respect compaction, curing and solid floors',()=>{
  const stir=(g,pack=0,base='',age=0)=>{
    const s=plot(g);
    if(base)s[base]=s.h.slice();
    s.w.fill(.2);s.pack.fill(pack);
    if(age){for(let i=0;i<s.h.length;i++)s.setGround(i,g);s.layers.seconds=age;}
    const got=s.churn(0,0,.3,.01);
    near(sum(s.sed),got);near(s.totalSand(),2048,.0001);
    return got;
  };
  const amounts=GROUND.map((_,i)=>stir(i));
  assert.ok(amounts[KIND.silt]>amounts[KIND.gravel] && amounts[KIND.gravel]>amounts[KIND.rock],amounts.join(','));
  assert.ok(stir(KIND.sand,248)<stir(KIND.sand));
  assert.equal(stir(KIND.concrete,0,'',160),0);
  for(const base of ['binBase','rock'])assert.equal(stir(KIND.sand,0,base),0);
});

test('a single undercut can only carry the exposed layer, including fine veneers',()=>{
  for(const t of [.002,.006]){
    const s=plot(KIND.rock),k=16*s.n+16;
    s.h[k+1]+=.4;s.w[k]=.1;
    s.h[k+1]+=t;s.cover(k+1,KIND.silt,t);
    const cut=s.cutBanks(k,16,16,1,0,8,1);
    near(cut,t);near(s.fine[k],t);assert.equal(s.fineMat[k],KIND.silt);
    assert.equal(s.mat[k+1],KIND.rock);
    near(s.h[k+1],2.4);
  }
});

test('removing the last wet silt does not turn underlying stone into a second silt cloud',()=>{
  const s=plot(KIND.rock),k=16*s.n+16;
  s.h[k]+=.01;s.cover(k,KIND.silt,.01);s.w[k]=.2;
  const v=s.cutBelow(...s.toWorld(16,16),.05,2,1,{}, {breaker:true});
  near(v,.01);near(s.h[k],2);near(s.sed[k],0);
});

test('flow cannot scour below the floor of a stock bin',()=>{
  const s=plot(KIND.silt);
  s.binBase=s.h.slice();s.addWater(0,0,1.1,70);
  for(let f=0;f<36;f++)s.step(1/60);
  near(Math.min(...s.h),2);near(sum(s.sed),0);
});

test('a wet shoulder prevents the road crew grading through a pond',()=>{
  const s=new Sand(128,16);s.ox=80;
  const k=s.cellAt(80,2);s.w[k]=.2;
  const job={s,fleet:[],mind:{clearStep:()=>true},tell(msg){this.msg=msg;}};
  RoadJob.prototype.start.call(job,[{x:77,z:0},{x:83,z:0}]);
  assert.match(job.msg,/Drain/);
});

test('a thin wash of fines survives leaving and returning to a Preserve tile',()=>{
  const s=new Sand(512,64);s.rock=new Float32Array(s.h.length);
  const w=new SimWindow(s,new ChunkStore(123));s.far=w;w.loadAll();
  const k=s.cellAt(-22,-6);
  s.h[k]+=.002;s.cover(k,KIND.silt,.002);w.noteChanges();
  w.slideNow('x',1);w.slideNow('x',-1);
  near(s.fresh[k],.002);assert.equal(s.freshMat[k],KIND.silt);
  // Incoming rows and wrapped columns must match a full world recompute.
  for(const [axis,dir] of [['x',-1],['z',1],['x',1],['z',-1]]){
    w.slideNow(axis,dir);
    const r=s.rough.slice(),g=s.grit.slice();
    s.fillRough(0,0,s.n,s.n);
    assert.ok(r.every((v,i)=>s.rough[i]===v && s.grit[i]===g[i]));
  }
  const {lake,river}=w.store.world;
  for(const [x,z] of [[lake.x,lake.z],[lake.x-lake.rx,lake.z],...[.2,.5,.82].map(t=>river.pts[Math.floor(river.pts.length*t)])]){
    for(let n=0;w.update(x,z);n++)assert.ok(n<80);
    const y=s.h.slice(),d=s.w.slice();
    assert.ok(d.some(v=>v>.01));
    for(let i=0;i<45;i++)s.step(1/60);
    assert.ok(s.w.every((v,i)=>v===d[i] && s.h[i]===y[i]));
  }
});

test('a drill through two beds puts both kinds on its shoulders',()=>{
  const s=plot(KIND.clay);
  for(let k=0;k<s.h.length;k++){s.h[k]+=.045;s.cover(k,KIND.gravel,.045);}
  const landed=new Float64Array(GROUND.length),real=s.addMound.bind(s);
  s.addMound=(x,z,r,v,m,g,whole)=>{landed[g]+=v;real(x,z,r,v,m,g,whole);};
  const before=s.totalSand(),v=s.bore(0,0,.36,1.64,20,{});
  near(sum(landed),v);near(s.totalSand(),before,.0001);
  assert.ok(landed[KIND.gravel]>0 && landed[KIND.clay]>0,landed.join(','));
});

test('rolling a gravel crown onto a clay shoulder keeps the displaced gravel',()=>{
  const s=plot(KIND.clay);
  for(let j=12;j<20;j++)for(let i=12;i<16;i++){
    const k=j*s.n+i;s.h[k]+=.2;s.cover(k,KIND.gravel,.2);
  }
  const start=s.totalSand();
  s.flattenRect(0,0,1,0,.5,.5,.35);
  near(s.totalSand(),start,.0001);
  const k=16*s.n+17;
  assert.equal(s.mat[k],KIND.gravel);
  near(s.top[k],.035);
});

test('a local cut never switches on a distant river inlet or outlet',()=>{
  const s=new Sand(256,32);
  s.h.fill(2);s.m.fill(1);s.shore.fill(254);s.w.fill(.25);s.resetWaterState();s.wake.fill(0);s.waterOn=false;
  s.setRiver({live:true,background:true,src:[{x:-13,z:0,q:90,r:1,ws:2.25}],
    sink:[{x:13,z:0,r:1,ws:2.25}]});
  s.cutBelow(0,0,.4,1.86,1.8,{});
  for(let i=0;i<10;i++)s.step(1/60);
  near(s.seaIn,0);near(s.seaOut,0);
  near(s.w[s.cellAt(-13,0)],.25);near(s.w[s.cellAt(13,0)],.25);
  // A reached boundary still exchanges water in the proper direction.
  const a=s.cellAt(-13,0),b=s.cellAt(13,0);
  s.w[a]=.12;s.w[b]=.35;s.wake.fill(2);
  s.frame=20;s.stepSprings(.01);s.frame++;s.stepSprings(.01);
  assert.ok(s.w[a]>.12 && s.w[a]<=.25 && s.w[b]<.35 && s.w[b]>=.25);
});

test('an advancing blade cannot shave through a hill or cut under the tracks',()=>{
  for(const dx of [1/6,1/8]){
    const s=new Sand(128,128*dx);
    s.h.fill(5);s.mat.fill(KIND.sand);
    const st={passFloor:new Map(),maxDepth:.4,band:1.6*dx,roll:.07};
    const mass=()=>s.h.reduce((a,b)=>a+b,0);
    const m=mass();
    for(let i=0;i<=240;i++)s.bladePush(st,0,-2+i/60,0,1,1,2,.62);
    assert.ok(Math.min(...s.h)>=4.59999);
    assert.ok(s.heightAt(0,0)<4.7);
    // The top of a full blade can spill back, but cannot cut here.
    assert.ok(s.heightAt(0,-3)>=5);
    assert.equal(s.heightAt(0,-4),5);
    assert.ok(Math.abs(mass()-m)<.002);
  }
});

test('track pressure redistributes a bounded depth without losing the material',()=>{
  const s=new Sand(128,16);
  s.mat.fill(KIND.sand);s.h.fill(4);
  const k=s.cellAt(0,0);
  s.h[k]=6;
  for(let i=0;i<20;i++)s.flattenRect(0,0,0,1,1.15,.24,.12,.024/20);
  assert.ok(s.h[k]>5.975 && s.h[k]<5.98);
  assert.ok(Math.abs(s.h.reduce((a,b)=>a+b,0)-4*s.h.length-2)<.001);
});
