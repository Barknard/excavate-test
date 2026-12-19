import {test} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {Sand} from '../src/sim.js';
import {GROUND,KIND,feelOf,packEase} from '../src/materials.js';
registerHooks({resolve(name,ctx,next){
  return name==='three'?{url:new URL('../vendor/three.min.js',import.meta.url).href,shortCircuit:true}:next(name,ctx);
}});
const {FleetMind}=await import('../src/fleetmind.js');
const {followHitch,BOGIE,TAIL,Transport,RUN,HEIGHT}=await import('../src/transport.js');
const {Group}=await import('three');

test('all surface recipes have bounded moisture response and consistent legacy endpoints',()=>{
  assert.equal(GROUND.length,20);
  GROUND.forEach((g,i)=>{
    assert.deepEqual([g.firm,g.wetFirm,g.grip,g.wetGrip],[g.firmK[0],g.firmK[2],g.gripK[0],g.gripK[2]],g.name);
    for(const u of [0,.13,g.mPeak,.89,1])for(const p of [0,94,255]){
      const f=feelOf(i,g.mMax*u,p,{});
      assert.ok(f.grip>0&&f.grip<=1&&f.firm>=0&&f.firm<=1&&f.sink>=0&&packEase(i,g.mMax*u)>=0,g.name);
    }
  });
  const g=n=>GROUND[KIND[n]];
  assert.ok(g('gravel').drain>g('sand').drain&&g('sand').drain>g('clay').drain);
  assert.ok(g('roadbase').seep<g('gravel').seep&&g('silt').settle<g('sand').settle);
  assert.ok(g('cobbles').vc>g('gravel').vc&&g('cobbles').roll>g('crushedstone').roll);
});

test('a fresh concrete surface on a cured bed yields again and an ice contact clears residual sink',()=>{
  const s=new Sand(32,4),k=s.cellAt(0,0);
  s.h.fill(2);s.cover(k,KIND.concrete,.12);s.layers.seconds+=200;
  assert.equal(s.layers.cure(k),1);
  s.cover(k,KIND.concrete,.12);assert.equal(s.layers.cure(k),0);
  s.ice=new Float32Array(s.h.length);s.ice[k]=s.h[k];
  assert.equal(s.groundFeel(0,0,{sink:.4}).sink,0);
});
test('articulated axle centre follows inside a bend and preserves the drawbar length',()=>{
  let p={x:0,z:0},state=followHitch(null,p,0);
  for(let i=1;i<=480;i++){
    const h=i*Math.PI/960;
    p={x:22*(1-Math.cos(h)),z:22*Math.sin(h)};
    const prev=state;state=followHitch(prev,p,h);
    assert.ok(Math.abs(Math.hypot(state.x-p.x,state.z-p.z)-BOGIE)<1e-6);
    assert.ok(state.travel>0&&state.heading<h&&Math.abs(state.heading-prev.heading)<.01);
  }
  assert.ok(Math.hypot(state.x-22,state.z)<21);
  assert.ok(Math.abs(Math.atan2(HEIGHT,RUN)*180/Math.PI-12.5)<.2);
});
test('exclusive dispatch, crossing lanes, ownership and release apply across the fleet',()=>{
  const a={},b={},w={state:'ready',root:{position:{x:0,z:0}}},mind=new FleetMind([w]);
  assert.ok(mind.reserve(a,w));assert.ok(!mind.reserve(b,w));
  assert.ok(mind.claim(a,[{x:5,z:0,r:2}]));
  assert.ok(!mind.claim(b,[{x:4,z:1,r:2}]));
  assert.ok(mind.admits(w,5,0));assert.ok(!mind.release(b,w));
  assert.ok(mind.release(a,w));assert.ok(!mind.admits(w,5,0));
  assert.ok(mind.reserve(b,w));
});
test('a wet, obstructed or moving loading site rejects extension and an empty ramp stows',()=>{
  const sand=new Sand(512,64);sand.h.fill(2);
  const fleet=[],host={deck:new Group(),tail:new Group(),fleet,sand,orders:[],steps:[],v:1,wake(){}};
  host.deck.position.y=2+HEIGHT;
  fleet.mind=new FleetMind(fleet);
  const t=new Transport(host);assert.ok(!t.extend());
  host.v=0;sand.w.fill(.8);assert.ok(!t.extend());
  sand.w.fill(0);fleet.push({root:{position:{x:0,z:-20}}});assert.ok(!t.extend());
  fleet.pop();assert.ok(t.extend());
  host.tailLeaf=new Group();host.deck.add(host.tail);host.tail.add(host.tailLeaf);
  const len=Math.hypot(RUN,HEIGHT)/2,tip=new Group();
  host.tailLeaf.position.set(0,-.135,-len);
  tip.position.set(0,.135,-len);host.tailLeaf.add(tip);
  const v=tip.position.clone();
  for(let i=0;i<225;i++){
    t.step(1/60);tip.getWorldPosition(v);
    assert.ok(v.y>=2,'toe cleared ground');
    assert.equal(host.tail.scale.z,1);
    assert.equal(host.tailLeaf.scale.z,1);
  }
  assert.ok(Math.abs(v.y-2.018)<.002);
  assert.ok(Math.abs(v.z+TAIL+t.run)<.001);
  const rider={root:new Group(),spec:{foot:{l:.45}}};host.towAngle=0;
  for(const dir of [1,-1]){
    for(let j=0;j<=40;j++){
      const f=dir>0?j/40:1-j/40;
      t.pose(rider,TAIL+f*t.run);
      assert.ok(Math.abs(rider.root.position.y-(2+HEIGHT-t.drop*f+.018))<.065);
    }
  }
  assert.equal(t.ramp,1);assert.ok(t.locked);
  t.stow();assert.ok(t.locked);
  for(let i=0;i<225;i++)t.step(1/60);
  assert.equal(t.ramp,0);assert.ok(!t.locked);assert.equal(fleet.mind.lanes.size,0);
});

test('both orientations of bulk bins support dispatch, restock, layered cuts and a fixed floor',async()=>{
  const {seedYard,pileRecipes,binWall}=await import('../src/biomes.js');
  const {depotTake,depotDump}=await import('../src/team.js');
  const s=new Sand(768,128),piles=pileRecipes(123),fleet=[];
  s.h.fill(3.5);s.binBase=new Float32Array(s.h.length);
  seedYard(s,s.n,0,-64,-64,s.n,s.dx,piles,3.5);
  fleet.depot={piles,amount:()=>50,full:()=>50};
  for(const p of piles){
    const take=depotTake(fleet,s,0,0,p.kind);
    assert.equal(take?.depot,p,p.name);
    assert.equal(s.materialAt(take.x,take.z),p.kind);
    for(const q of depotDump(fleet,s,p.kind,0,0)){
      assert.ok(!binWall(q.x,q.z));
      assert.ok((q.x-p.x)*p.dx+(q.z-p.z)*p.dz>0);
    }
    const parts=new Float64Array(GROUND.length),mo={};
    const got=s.cutBelow(p.x,p.z,.55,3.1,1000,mo,{parts});
    assert.ok(got>0 && parts[p.kind]>got-.001,p.name);
    const x=p.x-p.r*p.dx,z=p.z-p.r*p.dz;
    assert.ok(binWall(x,z));
    const k=s.cellAt(x,z),base=s.h[k];
    s.cutBelow(x,z,.45,0,1000,mo);
    assert.equal(s.h[k],base);
  }
});

test('a pinned ramp approach excludes the blocked edge on its next search',()=>{
  const host={deck:new Group(),fleet:[]},m={root:new Group()},a={x:3,z:0};
  host.fleet.mind={approach:(v,end,blocked)=>({v,end,blocked})};
  const t=new Transport(host),q={m,profile:{drive:{}},target:a,path:[a],lastGain:0,best:3};
  t.clock=4;t.tickApproach(q,1/60);
  assert.equal(q.search.v,m);assert.equal(q.search.blocked.length,1);
  const b=q.search.blocked[0];
  assert.ok(b.x>b.r && b.x<3 && b.z===0);
});
