import {test} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {GROUND} from '../src/materials.js';

// Use the game's vendored renderer in Node, matching its browser import map.
registerHooks({resolve(name,ctx,next){
  return name==='three' ? {url:new URL('../vendor/three.min.js',import.meta.url).href,shortCircuit:true} : next(name,ctx);
}});
const {LoadHeap}=await import('../src/loadheap.js');
const {streamRecipe,streamMesh}=await import('../src/cargolook.js');
const bucket=()=>new LoadHeap({w:.7,l:.88,nx:10,nz:12,cap:60,fullH:.36,wallH:.06,lip:'z1',
  floor:(x,z)=>-.41+1.96*(z-.44)**2,seed:1337});

test('all materials stay finite through bucket tilt, retain volume, close at the rim and empty',()=>{
  const mesh=streamMesh(GROUND.length);
  for(const [i,m] of GROUND.entries()){
    streamRecipe(mesh,i,i,.48);
    const h=bucket();
    for(const f of [.35,.92]){
      h.hit(0,.45);h.sync(f*h.cap,.48,i);h.draw();
      for(const dz of [-.4,.2,.48,0]){
        h.gravity(.03,-1,dz);h.sync(f*h.cap,.48,i);h.draw();
        const a=h.mesh.geometry.attributes;
        for(const attr of Object.values(a)) assert.ok(attr.array.every(Number.isFinite),m.name);
        const volume=h.h.reduce((s,x)=>s+x,0)*h.per;
        assert.ok(Math.abs(volume-h.cap*f)<.002,m.name);
        for(const [j,v] of h.edge.entries()){
          assert.ok(h.cv[v]<=Math.max(.06,h.foot[v]+.002)+1e-5);
          assert.ok(a.position.getY(h.foot.length+j)<=h.foot[v]+1e-5);
        }
        const mid=6*11+5;
        const top=h.skin?.mesh.visible ? h.skin.y[18*31+15] : h.cv[mid];
        assert.ok(Math.abs(h.surfaceAt(0,.44)-top)<1e-4);
      }
    }
    h.sync(0,0,0);h.draw();assert.equal(h.mesh.visible,false);
  }
  assert.ok(mesh.geometry.attributes.recipe.array.every(Number.isFinite));
});
test('binder lies flatter than aggregate, with different visible grain sizes',()=>{
  function peak(name){
    const h=bucket();h.hit(0,.44);h.sync(39,.3,GROUND.findIndex(m=>m.name===name));
    for(let i=0;i<90;i++)h.relax();
    h.draw();return Math.max(...h.cv.slice(0,h.foot.length));
  }
  assert.ok(peak('asphalt emulsion')<peak('gravel'));
  const m=streamMesh(2);
  streamRecipe(m,0,0,.05);streamRecipe(m,1,14,.05);
  assert.ok(m.geometry.attributes.recipe.getX(0)<m.geometry.attributes.recipe.getX(1));
});

const {FlowSurface,Pour}=await import('../src/isoflow.js');
const {KIND}=await import('../src/materials.js');
const THREE=await import('three');

test('two simultaneous impacts stay distinct and only accepted volume moves',()=>{
  const h=new LoadHeap({w:1.84,l:2.48,nx:16,nz:20,cap:140,fullH:.42,wallH:.56,seed:123});
  h.hit(-.61,.42);h.accepted(5,.05,KIND.gravel);
  h.hit(.61,2.01);h.accepted(6,.5,KIND.peat);
  h.sync(11,.27,KIND.peat);h.draw();
  const left=3*16+2,right=16*16+13;
  assert.equal(h.kind[left],KIND.gravel);assert.equal(h.kind[right],KIND.peat);
  assert.ok(h.wet[right]>h.wet[left]+.25);
  assert.equal(h.hitCount,0);assert.equal(h.total,11);
  assert.ok(h.layer.batch.mesh.count>5);
  h.sync(11,.3,KIND.peat);h.draw();assert.equal(h.total,11);
});

test('loose pieces move with tilt, stay inside the shell, sleep and clear on empty',()=>{
  const h=bucket();h.hit(0,.44);h.sync(47,.1,KIND.gravel);h.draw();
  const layer=h.layer, before=layer.bodies.map(v=>[v.x,v.z]);
  assert.ok(before.length>40);
  for(let i=0;i<12;i++){h.gravity(-.68,-1,.24);h.sync(47,.1,KIND.gravel);h.draw();}
  let moved=0;
  for(const [i,v] of layer.bodies.entries()){
    if(before[i] && Math.hypot(v.x-before[i][0],v.z-before[i][1])>.008)moved++;
    assert.ok(Math.abs(v.x)<=h.w/2 && v.z>=0 && v.z<=h.l);
  }
  assert.ok(moved>8);
  assert.ok(layer.shadow.image.data.some(x=>x<160));
  const total=h.total;
  h.setDetail(false,.016);h.draw();
  assert.equal(layer.batch.mesh.visible,false);assert.equal(h.total,total);
  h.setDetail(true,.016);
  for(let i=0;i<120;i++)h.draw();
  const version=layer.batch.mesh.instanceMatrix.version;
  h.draw();assert.equal(version,layer.batch.mesh.instanceMatrix.version);
  h.sync(0,0,0);h.draw();
  assert.equal(layer.batch.mesh.count,0);assert.equal(layer.bodies.length,0);
  assert.equal(h.total,0);assert.ok(layer.shadow.image.data.every(v=>v===255));
});

test('paste impact relaxes and leaves wet contact only while loaded',()=>{
  const h=new LoadHeap({w:1,l:1,nx:12,nz:12,cap:40,fullH:.36,wallH:.55,seed:887});
  h.hit(.19,.52);h.sync(32,.68,KIND.concrete);h.draw();
  assert.ok(h.paste.z.some(z=>Math.abs(z)>.0001));
  for(let k=0;k<110;k++){h.sync(32,.68,KIND.concrete);h.draw();}
  assert.ok(h.paste.z.every(z=>z===0));
  assert.ok(h.paste.mesh.visible);
  h.sync(14,.68,KIND.concrete);h.draw();
  assert.ok(h.paste.mesh.geometry.attributes.position.array.every(Number.isFinite));
  assert.ok(Math.abs(h.h.reduce((n,x)=>n+x,0)*h.per-14)<.002);
  h.sync(0,0,0);h.draw();assert.equal(h.paste.mesh.visible,false);
});

test('joined stream has a closed continuous surface and works at remote coordinates',()=>{
  const s=new FlowSurface();
  for(let k=0;k<21;k++)s.drop(-810.2,2+.05*k,719.37,KIND.concrete,.65,.11);
  s.finish();assert.ok(s.count>50 && s.length>200);
  const edges=new Map();
  for(let i=0;i<s.length;i+=3)for(let j=0;j<3;j++){
    const a=s.faces[i+j],b=s.faces[i+(j+1)%3];
    assert.ok(a<s.count && b<s.count && a!==b);
    const k=Math.min(a,b)*20000+Math.max(a,b);
    edges.set(k,(edges.get(k)||0)+1);
  }
  assert.ok([...edges.values()].every(n=>n===2));
  for(let i=0;i<s.count;i++)assert.ok(Math.abs(s.pos[i*3]+810.2)<.18 && Math.abs(s.pos[i*3+2]-719.37)<.18);
  s.clear();assert.equal(s.mesh.visible,false);assert.equal(s.count,0);
});

test('a pump stream and a falling load share a frame without sharing volume',()=>{
  const group=new THREE.Group(), p=new Pour(group);
  p.begin();p.hose({x:1,y:3,z:2},1.5,KIND.concrete,.63,2);
  p.sample(8,KIND.sand,.14,4,2,5,.1,-4,0,0,.14);
  p.sample(7,KIND.cobbles,.14,6,2,5,.1,-4,0,0,.14);
  p.finish();
  assert.ok(p.skin.mesh.visible && p.fines.mesh.visible && p.chunks.mesh.count>0);
  p.clear();assert.equal(p.fines.mesh.visible,false);assert.equal(p.chunks.mesh.count,0);
});

test('world reset clears the stream, hose and carrier state after a contact pass',async()=>{
  const {Grains}=await import('../src/grains.js');
  const grains=new Grains({slideN:0},{});
  grains.queueHose({hoseOn:true},new THREE.Vector3(0,3,0),1,KIND.concrete,.6,.016);
  grains.update(.016);
  assert.ok(grains.pour.skin.mesh.visible);
  grains.contact();
  grains.sand.slideN=2;
  grains.clear();
  assert.equal(grains.hoses.size,0);
  assert.equal(grains.pour.skin.mesh.visible,false);
  assert.equal(grains.sand.slideN,0);
  assert.equal(grains.inFlight(),0);
});
