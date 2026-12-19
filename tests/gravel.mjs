import {test} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {Sand} from '../src/sim.js';
import {KIND,GROUND,stoneKind,loadKind} from '../src/materials.js';
registerHooks({resolve(name,ctx,next){
  return name==='three'?{url:new URL('../vendor/three.min.js',import.meta.url).href,shortCircuit:true}:next(name,ctx);
}});
const {SurfaceScatter}=await import('../src/scatter.js');
const {stoneContacts}=await import('../src/earthlook.js');
const {Grains}=await import('../src/grains.js');
const {LoadHeap}=await import('../src/loadheap.js');

test('contact patch follows loose gravel and clears on packing or leaving the work view',()=>{
  const s=new Sand(128,16);
  s.h.fill(1);s.pack.fill(20);s.mat.fill(KIND.gravel);s.under.fill(KIND.gravel);
  const a=new SurfaceScatter(s), cam={view:'close',target:{x:0,z:0},span:6};
  for(const tier of [0,1,2]){
    a.closePieces(cam,tier);
    assert.ok(a.close.mesh.count>1000 && a.close.mesh.count<=a.close.max);
    assert.ok(stoneContacts.uStoneContact.value.image.data.some(v=>v<195));
  }
  cam.view='whole';a.closePieces(cam,2);
  assert.equal(stoneContacts.uStonePatch.value.w,0);
  s.pack.fill(255);cam.view='close';a.closePieces(cam,2);
  assert.equal(a.close.mesh.count,0);
  assert.ok(a.contact.image.data.every(v=>v===255));
});

test('every aggregate quick tap retains its selected kind on damp ground and accounts for the full volume',async()=>{
  const {Input}=await import('../src/input.js');
  const i=Object.create(Input.prototype),calls=[];
  i.brushVal=.8;
  i.hooks={stamp(){throw Error('attempted a sandcastle');},wake(){}};
  i.sand={dx:.125,heightAt:()=>2,addMound(x,z,r,v,m,k){calls.push([k,v,m]);}};
  i.tapHose=()=>false;i.chunk=()=>{};
  i.particles={drop(p,v,m,n,r,k){calls.push([k,v,m]);}};
  for(let k=0;k<GROUND.length;k++){
    if(!stoneKind(k))continue;
    calls.length=0;i.bucketMat=k;
    i.toolUp({mode:'bucket',cur:{x:0,z:0}},true);
    assert.equal(calls.length,2);
    assert.ok(calls.every(([g,v,m])=>g===k && v>0 && m===GROUND[k].delivery.moisture));
    assert.ok(Math.abs(calls[0][1]+calls[1][1]-Math.PI*(.8*i.brushR)**3*1.4/i.dx2)<1e-6);
  }
});

test('visual trickles and full-volume gravel both use the graded fragments even in overview',()=>{
  const s=new Sand(32,4),g=new Grains(s,{});
  for(const near of [false,true]){
    g.close=near;
    g.drop(0,3,0,0,.04,5,.1,KIND.gravel);
    g.update(1/60);
    const visible=g.pour.chunks.mesh.count;
    assert.ok(visible>0);
    g.drop(0,3,0,1,.04,5,.1,KIND.gravel);
    g.update(1/60);
    assert.ok(g.pour.chunks.mesh.count>visible);
    g.clear();
  }
});

test('a fresh dry bite retains its own moisture above a larger wet load',()=>{
  const heap=new LoadHeap({w:1,l:1,nx:12,nz:12,cap:100,fullH:.45});
  const o={heap,load:0};
  loadKind(o,KIND.soil,45,.85);o.load=45;
  heap.hit(-.32,.2);heap.sync(45,.85,KIND.soil);
  loadKind(o,KIND.gravel,15,.04);o.load+=15;
  assert.equal(o.loadMat,KIND.soil);
  heap.hit(.33,.8);heap.sync(60,.65,o.loadMat);heap.draw();
  assert.ok(heap.kind.some((k,q)=>k===KIND.gravel && heap.h[q]>.015 && heap.wet[q]<.12));
});

test('a bucket tap on a loose rock pours onto it without triggering the toy hop',async()=>{
  const {Extras}=await import('../src/extras.js');
  const {Input}=await import('../src/input.js');
  const toy={x:0,z:0,k:'rock',st:'out',spec:{r:.46,hop:.5},vy:0};
  const extras={toys:[toy],crabs:[],gull:{},worker:{}};
  let poured=false;
  const i=Object.assign(Object.create(Input.prototype),{
    hooks:{poke:(w,mode)=>Extras.prototype.poke.call(extras,w,mode)},
    tapHose:()=>false,tower:()=>{poured=true;},bucketMat:KIND.sand
  });
  i.toolUp({mode:'bucket',cur:{x:0,z:0}},true);
  assert.equal(toy.vy,0);
  assert.ok(poured);
});
