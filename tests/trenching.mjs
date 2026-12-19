import {test} from 'node:test';
import {registerHooks} from 'node:module';
import {LIVERY_TILES} from '../src/livery.js';
import assert from 'node:assert/strict';
import {Sand,GROUND} from '../src/sim.js';
import {KIND} from '../src/materials.js';
import {CHAIN,chainBite,pullLine,engagement} from '../src/trenching.js';

function bed(g,dx=.125){
  const s=new Sand(64,64*dx);
  s.h.fill(2);s.mat.fill(g);s.under.fill(g);s.pack.fill(0);
  return s;
}
const near=(a,b,t=1e-5)=>assert.ok(Math.abs(a-b)<t,`${a} != ${b}`);
const out={x:-1.33,z:0},tip={x:0,y:1.4,z:0};
test('chain profile aligns both ends of a reverse pass at different depths and headings',()=>{
  for(const deep of [.2,.51,.94,2]) for(const [x,z] of [[0,6],[4,-6],[-5,0]]) {
    const run=pullLine({x:0,z:0,deep},{x,z});
    near(run.approach.x+Math.sin(run.heading)*run.reach,0);
    near(run.finish.z+Math.cos(run.heading)*run.reach,z);
    near(CHAIN.length*Math.sin(run.angle)+CHAIN.tooth-CHAIN.pivotY,Math.min(deep,CHAIN.depth));
  }
  assert.equal(pullLine(tip,tip),null);
  assert.ok(engagement(CHAIN).angle>Math.PI/4);
});
test('raised chain and invalid outlet leave the ground and loose grains alone',()=>{
  const s=bed(KIND.soil);let loose=0;
  s.grainCut=()=>loose++;
  assert.equal(chainBite(s,{x:0,y:2+CHAIN.tooth+.001,z:0},out,.1),0);
  assert.equal(chainBite(s,tip,{x:3.99,z:0},.1),0);
  assert.equal(loose,0);
  assert.equal(s.totalSand(),8192);
});
test('side auger conserves cut, spoil and suspended sediment for every recipe wet and dry on both grids',()=>{
  for(const dx of [1/8,1/6]) for(const wet of [false,true]) for(const g of GROUND.keys()){
    const s=bed(g,dx);
    if(wet){s.w.fill(.15);s.resetWaterState();}
    const before=s.totalSand();
    const v=chainBite(s,tip,out,CHAIN.interval);
    assert.ok(v>0 && v<=CHAIN.capacity*CHAIN.interval+1e-6);
    assert.ok(s.heightAt(0,0)<2);
    assert.ok(s.heightAt(out.x,out.z)>2);
    near(s.totalSand()*dx*dx,before*dx*dx);
    near(s.heightAt(1.33,0),2);
  }
});
test('a trench cuts across a shallow cap, preserves the two kinds and respects a protected bin floor',()=>{
  const s=bed(KIND.clay);
  for(let k=0;k<s.h.length;k++){s.h[k]+=.11;s.cover(k,KIND.gravel,.11);}
  s.binBase=new Float32Array(s.h.length).fill(1.8);
  const returned=new Float64Array(GROUND.length),add=s.addMound.bind(s);
  s.addMound=(x,z,r,v,m,g,whole)=>{returned[g]+=v;add(x,z,r,v,m,g,whole);};
  const before=s.totalSand();
  let cut=0;
  for(let i=0;i<15;i++)cut+=chainBite(s,tip,out,CHAIN.interval);
  near(cut,(returned[KIND.gravel]+returned[KIND.clay])*s.dx*s.dx);
  assert.ok(returned[KIND.gravel]>0 && returned[KIND.clay]>0);
  assert.ok(s.h.every(h=>h>1.79999));
  near(s.totalSand()*s.dx*s.dx,before*s.dx*s.dx);
});

test('narrow cuts keep the original centre line when the shared planner offsets the brush',async()=>{
  registerHooks({resolve(name,ctx,next){
    return name==='three'?{url:new URL('../vendor/three.min.js',import.meta.url).href,shortCircuit:true}:next(name,ctx);
  }});
  const {Trencher}=await import('../src/machines/trencher.js');
  const plan=Trencher.prototype.planArea;
  const planStroke={x:-.6,z:2.4,x0:0,z0:2,ex:4,ez:-1};
  assert.deepEqual(plan.call({planStroke}),[{x:0,z:2,to:{x:4,z:-1}}]);
});

test('fleet graphics have independent space in the shared 512px atlas',()=>{
  const used=[[0,0,512,224],[0,224,128,32],[448,448,64,64]];
  for(const [name,tile] of Object.entries(LIVERY_TILES)){
    const [x,y,w,h]=tile;
    assert.ok(x>=0 && y>=0 && w>0 && h>0 && x+w<=512 && y+h<=512,name);
    for(const [a,b,c,d] of used)assert.ok(x>=a+c || a>=x+w || y>=b+d || b>=y+h,name);
    used.push(tile);
  }
});
