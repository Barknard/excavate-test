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

const {Sand}=await import('../src/sim.js');
const {GRADES,gradeRadius,cuttingEffort,strengthAt,beginBite,collectBite,loadKind}=await import('../src/materials.js');
const {Grains}=await import('../src/grains.js');
const bed=()=>new LoadHeap({w:1.84,l:2.48,nx:16,nz:20,cap:140,fullH:.42,wallH:.56,seed:84639});
const near=(a,b,tol=1e-5)=>assert.ok(Math.abs(a-b)<tol,a+' versus '+b);

test('all recipes share a bounded grade and one moisture scale',()=>{
  for(const [k,g] of GROUND.entries()){
    const p=GRADES[k];
    assert.equal(g.gcol,g.col);
    assert.ok(Object.isFrozen(p) && Object.values(p).every(Number.isFinite));
    assert.ok(gradeRadius(k,0)<=p.radius && p.radius<=gradeRadius(k,1));
    near(strengthAt(k,g.phi,g.mPeak*g.mMax),g.phi[1]);
    near(strengthAt(k,g.loose,g.mMax),g.loose[2]);
    assert.ok(cuttingEffort(k,.45,.2,.9)>=cuttingEffort(k,.1,.2,.1));
  }
});

test('a layered cut retains both constituents through partial pours and a refill',()=>{
  const s=new Sand(64,8), out={}, h=bucket();
  s.h.fill(2);s.pack.fill(80);s.mat.fill(KIND.gravel);s.under.fill(KIND.soil);s.top.fill(.062);
  const m={load:0,loadMoist:0,heap:h},parts=beginBite(m);
  const start=s.h.reduce((a,b)=>a+b,0);
  const got=s.cutBelow(0,0,.52,1.58,22,out,{parts});
  near(start-s.h.reduce((a,b)=>a+b,0),got);
  assert.ok(parts[KIND.gravel]>0 && parts[KIND.soil]>0);
  near(parts[KIND.gravel]+parts[KIND.soil],got);
  collectBite(m,parts,.1,()=>0);
  const g=new Grains(s,{}), delivered=new Float64Array(GROUND.length);
  g.stream=(x,y,z,vx,vy,vz,v,w,n,j,k)=>{delivered[k]+=v;};
  h.sync(m.load,.1,m.loadMat);h.draw();
  g.pourLoad(m,m.load*.41,0,1,0,0,0,0);
  near(m.loadK.reduce((a,b)=>a+b),m.load);
  loadKind(m,KIND.rubble,2.7);m.load+=2.7;
  for(let i=0;i<200 && m.load;i++)g.pourLoad(m,.4,0,1,0,0,0,0);
  near(delivered[KIND.soil],parts[KIND.soil]);
  near(delivered[KIND.gravel],parts[KIND.gravel]);
  near(delivered[KIND.rubble],2.7);near(m.load,0);
});

test('repeated centred pours cover the peak and do not replay the same layout',()=>{
  const h=bed(), seeds=new Set(),centres=[];
  for(let t=0;t<4;t++){
    h.sync(0,0,0);h.draw();
    for(let i=0;i<12;i++){
      h.hit(0,1.24);h.accepted(8,.09,KIND.gravel);h.sync((i+1)*8,.09,KIND.gravel);h.draw();
    }
    for(let i=0;i<85;i++){h.sync(96,.09,KIND.gravel);h.draw();}
    const core=h.layer.bodies.filter(v=>Math.hypot(v.x,v.z-1.24)<.35 && v.rad>.01);
    assert.ok(core.length>40,core.length+' pieces at the centre');
    centres.push(core[0].id);seeds.add(h.seed);
    near(h.h.reduce((n,v)=>n+v,0)*h.per,96,.002);
    const version=h.layer.batch.mesh.instanceMatrix.version;
    h.draw();assert.equal(h.layer.batch.mesh.instanceMatrix.version,version);
  }
  assert.equal(seeds.size,4);assert.equal(new Set(centres).size,4);
});

test('new deposits change soft relief, zoom changes do not',()=>{
  const h=bed(),g=KIND.clay;
  h.sync(70,.28,g);h.draw();
  const first=h.skin.fold.slice(),uv=h.mesh.material.userData.origin.value.clone();
  h.setDetail(false,.016);h.setDetail(true,.016);
  assert.deepEqual(first,h.skin.fold);assert.ok(uv.equals(h.mesh.material.userData.origin.value));
  h.sync(0,0,g);h.sync(70,.28,g);h.draw();
  assert.notDeepEqual(first,h.skin.fold);assert.ok(!uv.equals(h.mesh.material.userData.origin.value));
});

test('a sleeping vehicle supplies its transform to newly attached cargo',()=>{
  const parent=new THREE.Group(), h=bed();
  parent.position.set(48,3,-22);parent.rotation.y=.5;
  parent.add(h.mesh);parent.updateMatrixWorld(true);
  for(const g of [KIND.gravel,KIND.mud]){
    h.sync(0,0,g);h.sync(64,.47,g);h.draw();
    for(const child of h.mesh.children)assert.ok(h.mesh.matrixWorld.equals(child.matrixWorld));
  }
});

test('all materials can be cut, carried and discharged under their own identity',()=>{
  for(const [k,g] of GROUND.entries()){
    const s=new Sand(64,8),out={},m={load:0,loadMoist:0,heap:bucket()};
    s.h.fill(2);s.mat.fill(k);s.under.fill(k);s.m.fill(.12);s.pack.fill(90);
    const parts=beginBite(m),got=s.cutBelow(0,0,.44,1.62,6,out,{parts});
    assert.ok(got>0 && got<=6.00001,g.name);collectBite(m,parts,.12,()=>0);
    const kind=k===KIND.grass?KIND.soil:k;
    near(m.loadK[kind],got);
    m.heap.sync(got,.12,kind);m.heap.draw();
    const grains=new Grains(s,{});
    let total=0;
    grains.stream=(x,y,z,vx,vy,vz,v,w,n,j,id)=>{assert.equal(id,kind);total+=v;};
    grains.pourLoad(m,got,0,0,0,0,0,0);
    near(total,got);near(m.load,0);
  }
});

test('a blade preserves both sides of a material boundary in its windrow',()=>{
  const s=new Sand(64,8), st={},cut=new Float64Array(GROUND.length),laid=cut.slice();
  s.h.fill(2);s.pack.fill(128);
  for(let k=0;k<s.h.length;k++)s.under[k]=s.mat[k]=(k%64<32?KIND.gravel:KIND.soil);
  const put=s.cover.bind(s);
  s.cover=(k,g,a)=>{laid[g]+=a;put(k,g,a);};
  s.bladePush(st,0,-.25,0,1,.82,1.76,.66);
  const got=s.bladePush(st,0,0,0,1,.82,1.76,.66);
  for(let k=0;k<s.h.length;k++)cut[k%64<32?KIND.gravel:KIND.soil]+=Math.max(0,2-s.h[k]);
  assert.ok(got>0 && laid[KIND.gravel]>0 && laid[KIND.soil]>0);
  near(laid[KIND.gravel],cut[KIND.gravel]);near(laid[KIND.soil],cut[KIND.soil]);
  near(s.h.reduce((a,v)=>a+v,0),8192);
});

test('rollback resists a push toward the lip while a hard jolt still spills a level bucket',()=>{
  function spill(dz,ax,az){
    const h=new LoadHeap({w:1,l:1,nx:8,nz:8,cap:20,fullH:.4,wallH:.03,lip:'z1',seed:13});
    h.sync(19,.1,2);
    h.gravity(0,-1,dz);
    let loss=0;
    for(let j=0;j<12;j++)loss+=h.slosh(ax,az);
    return loss;
  }
  assert.ok(spill(0,0,-5)>.2);
  assert.equal(spill(-.6,0,-5),0);
  assert.ok(spill(-.6,6,0)>.2);
});

test('a slosh over the wall cannot redirect an accumulating delivery grain',()=>{
  const g=new Grains(new Sand(64,8),{}),bed={},streams=[];
  const m={load:2,loadMoist:.14,loadMat:KIND.gravel};
  g.stream=(x,y,z,vx,vy,vz,v,w,n,j,k,to)=>streams.push([v,to===bed]);
  const request=(q,spill)=>g.pourLoad(m,q,0,1,0,0,0,0,.12,spill?null:bed,spill);
  near(request(.45,false),0);
  near(request(.08,true),0);
  near(request(.05,false),.5);
  near(request(.42,true),.5);
  near(request(.25,true),0);
  near(request(1,false),1);
  assert.deepEqual(streams,[[.5,true],[.5,false],[1,true]]);
  near(m.load,0);near(m._gOwe,0);near(m._gSpill,0);
});
