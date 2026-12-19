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
        assert.ok(Math.abs(h.surfaceAt(0,.44)-h.cv[mid])<1e-4);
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
