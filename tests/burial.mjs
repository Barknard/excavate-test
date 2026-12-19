import {test} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {Sand} from '../src/sim.js';
import {KIND,GROUND,stoneKind,cargoTypes} from '../src/materials.js';
registerHooks({resolve(name,ctx,next){
  return name==='three'?{url:new URL('../vendor/three.min.js',import.meta.url).href,shortCircuit:true}:next(name,ctx);
}});
const {LoadHeap}=await import('../src/loadheap.js');
const {stoneCovered,Destruction}=await import('../src/fell.js');

test('every ground recipe provides finite loose grain controls',()=>{
  assert.equal(GROUND.length,cargoTypes.length);
  for(const row of cargoTypes){
    assert.equal(row.length,10);
    assert.ok(row.every(Number.isFinite));
  }
  assert.ok(cargoTypes[KIND.sand][0]<cargoTypes[KIND.soil][0]);
  assert.ok(cargoTypes[KIND.gravel][1]>cargoTypes[KIND.sand][1]);
});

test('a continuous wet pour uses the matching bed recipe and moisture',async()=>{
  const {FlowSurface}=await import('../src/isoflow.js');
  const s=new FlowSurface();
  for(const g of [KIND.sand,KIND.silt,KIND.concrete,KIND.mud,KIND.asphaltemulsion]){
    s.clear();s.drop(0,2,0,g,.625,.12);s.finish();
    assert.ok(s.count>0);
    const a=s.mesh.geometry.attributes,recipe=cargoTypes[g];
    assert.equal(a.cargo.getW(0),.625);
    assert.deepEqual([...a.cargo.array.slice(0,3),...a.families.array.slice(0,3),
      ...a.surfaceLook.array.slice(0,4)],recipe.map(Math.fround));
  }
});

test('stationary boulder stays down through burial, exposure and excavation',()=>{
  let surface=2;
  const t={k:'boulder',x:0,z:0,y:1.92,sink:.08,spec:{h:1},st:'out',vy:0,chk:0};
  const scene={toys:[t],ground:()=>surface,place(){},fleet:[],particles:{dust(){}},touch:()=>true};
  const tick=()=>Destruction.prototype.physics.call(scene,1/60);
  for(let i=0;i<160;i++){surface+=.01;tick();assert.equal(t.y,1.92);}
  assert.equal(t.st,'buried');
  assert.equal(stoneCovered(t,2.2),false);
  assert.equal(t.st,'out');
  assert.equal(t.vy,0);
  surface=1.75;
  for(let i=0;i<30;i++)tick();
  assert.ok(Math.abs(t.y-1.67)<1e-6);
});

test('fine fill does not lift a stone on a sloping triangle or alter its seat on removal',()=>{
  const s=new Sand(32,4),k=s.cellAt(0,0);
  s.mat.fill(KIND.rock);s.under.fill(KIND.rock);s.h.fill(1);
  s.h[k]=1.125;
  const seat=()=>s.drawnAt(0,0,false,true),base=seat();
  for(const a of [.001,.001,.01,.25]){
    for(const i of [k-1,k-s.n]){s.h[i]+=a;s.cover(i,KIND.sand,a);}
    assert.ok(Math.abs(seat()-base)<1e-5);
    assert.ok(s.drawnAt(0,0)>base);
  }
  for(const i of [k-1,k-s.n]){s.h[i]-=.262;s.lose(i,.262);}
  assert.ok(Math.abs(seat()-base)<1e-5);
});

test('a loose veneer cannot take underlying rock with it in a single slide',()=>{
  const s=new Sand(32,4),k=s.cellAt(0,0);
  s.h.fill(1);s.mat.fill(KIND.rock);s.under.fill(KIND.rock);
  s.h[k]=2.01;s.cover(k,KIND.sand,.01);
  s.awake.fill(1);
  s.settle();
  assert.ok(s.h[k]>=1.99999 && s.h[k]<2.01);
  assert.ok(Math.abs(s.h.reduce((a,b)=>a+b,0)-1025.01)<1e-4);
});

test('a sand cap preserves the underlying recipe and an exposed crown never rides the surface',()=>{
  for(let g=0;g<GROUND.length;g++){
    if(!stoneKind(g))continue;
    const h=new LoadHeap({w:1,l:1,nx:4,nz:4,cap:100,fullH:1});
    h.add(45,0,.5,.16,g);
    h.kind.fill(g);h.h.fill(.4);h.cv.fill(.4);
    const l=h.layer;
    l.rebuild=false;
    l.bodies=[{g,id:1,x:0,z:.5,r:.08,u:0,v:0,ry:0,spin:0}];
    const q=l.cell(0,.5),col=h.col.slice(q*3,q*3+3);
    const draw=()=>{l.update(1/60);return l.batch.mesh.instanceMatrix.array[13];};
    const y=draw();
    h.capStone(q,KIND.sand,h.h[q]);h.h[q]+=.008;h.cv.fill(.408);
    h.col.fill(1);l.rebuild=false;
    assert.ok(draw()<=y);
    assert.equal(l.batch.mesh.count,1);
    h.h[q]=.7;h.cv.fill(.7);draw();
    assert.equal(l.batch.mesh.count,0);
    h.h[q]=.3;h.cv.fill(.3);h.exposeStone(q);
    assert.equal(h.kind[q],g);assert.equal(h.substrate[q],null);
    assert.deepEqual(h.col.slice(q*3,q*3+3),col);
    l.rebuild=false;
    assert.ok(draw()<y);
  }
});
