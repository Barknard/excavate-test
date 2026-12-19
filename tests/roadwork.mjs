import {test} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {Sand} from '../src/sim.js';
import {GROUND,KIND,depositShape,depositWeight,restitution} from '../src/materials.js';
registerHooks({resolve(name,ctx,next){
  return name==='three'?{url:new URL('../vendor/three.min.js',import.meta.url).href,shortCircuit:true}:next(name,ctx);
}});
const {FleetMind}=await import('../src/fleetmind.js');
const {passes,RoadJob}=await import('../src/roadjob.js');
const {WellDriller}=await import('../src/machines/driller.js');

test('route searches share frames and cancelled orders never advance',()=>{
  const mind=new FleetMind([]);let visits=0;
  function* path(){visits++;yield;visits++;return 31;}
  const a={search:path()},b={search:path()},m={steps:[a,b]};
  mind.beginFrame(0);mind.plan(m,a);mind.plan(m,b);
  m.steps.shift();mind.beginFrame(50);
  assert.equal(visits,2);
  assert.equal(mind.plan(m,b).value,31);
  assert.equal(mind.routes.size,0);
});

test('all 20 deposits have finite bounded profiles and moisture dissipates impact',()=>{
  const distinct=new Set();
  for(const [i,g] of GROUND.entries()){
    const shape=depositShape(i,g.delivery.moisture);
    distinct.add(JSON.stringify(shape));
    assert.equal(depositWeight(1,0,shape),0);
    for(const offset of [-1,0,1]){
      let prev=Infinity;
      for(let d=0;d<1;d+=.1){
        const n=depositWeight(d,offset,shape);assert.ok(n>0&&n<prev,g.name);prev=n;
      }
    }
    for(const bed of GROUND.keys()){
      const dry=restitution(i,bed,0,255),wet=restitution(i,bed,1,255);
      assert.ok(wet>=0 && wet<=dry && dry<1);
    }
  }
  assert.ok(distinct.size>=18);
  assert.ok(restitution(KIND.rock,KIND.rock,0,255)>restitution(KIND.rock,KIND.mud,0,40));
});

test('a bit above grade produces no hole, spray, or spring, including at the end of the stroke',()=>{
  for(const grade of [2.1,3.5,7]){
    const calls=[];let y=grade+.03;
    const m={pose:{},mo:{},shake:0,dmast:{rotation:{}},dhead:{position:{}},
      clampXZ:()=>[0,0],drillTipWorld:()=>[0,0],dauger:{localToWorld(p){
        assert.equal(p.y,-1.67);p.set(.2,y,.1);
      }},sand:{inside:()=>true,heightAt:()=>grade,bore(x,z,r,h){calls.push(['cut',x,z,h]);return 1;},
        addUserSpring(){calls.push('spring');}},particles:{spray(){calls.push('spray');}}};
    const [,stroke,end]=WellDriller.prototype.drillSteps.call(m,0,0);
    stroke.fn.call(m,1,1/60,{});end.fn.call(m);
    assert.deepEqual(calls,[]);
    y=grade-.08;stroke.fn.call(m,.5,1/60,{});end.fn.call(m);
    assert.deepEqual(calls,[['cut',.2,.1,y],'spray','spring']);
  }
});

test('road passes compact distinct courses on the actual terrain without double placing',()=>{
  const s=new Sand(128,16);s.h.fill(3.5);
  const job=Object.assign(Object.create(RoadJob.prototype),{s,pts:[{x:0,z:0,grade:3.5},{x:1,z:0,grade:3.5}],
    m:{load:1000,loadK:new Float64Array(GROUND.length)}});
  const k=s.cellAt(0,0);
  for(const [i,pass] of passes.entries()){
    Object.assign(job,{stage:i,pass,seen:new Set()});
    const before=s.h[k];job.work(0);
    assert.equal(s.pack[k],pass[5]);
    if(pass[4]){assert.equal(s.mat[k],pass[3]);assert.ok(s.h[k]>before);}
    else if(i>1)assert.ok(s.h[k]<before);
    const h=s.h[k];job.work(0);assert.equal(s.h[k],h);
  }
  assert.equal(s.mat[k],KIND.asphalt);
  assert.equal(s.under[k],KIND.crushedstone);
  assert.equal(s.h[s.cellAt(0,4)],3.5);
});

test('a falling aggregate can bounce on its real bed beyond the active camera window',async()=>{
  const {Grains}=await import('../src/grains.js');
  const s=new Sand(64,8);
  s.bound=100;
  const lookups=[];
  s.far={store:{kindAt(){return KIND.rock;}},sample(a){
    lookups.push(a);
    return a===s.h?3:a===s.pack?210:0;
  }};
  const g=new Grains(s,{});
  const i=g.spawn(28,3.06,18,0,-6,0,.04,.03,0,1,KIND.gravel);
  g.update(1/60);
  assert.ok(g.v[i*3+1]>0);
  assert.ok(lookups.includes(s.m)&&lookups.includes(s.pack));
});

test('off-camera continuum parcels settle into the owning patch without volume loss',async()=>{
  const {Mpm}=await import('../src/mpm.js');
  const local=new Sand(64,8);local.ox=80;local.h.fill(3);
  const main=new Sand(64,8);main.far={sites:{at:()=>local}};
  const bed=local.totalSand();
  const job={sand:main,dropped:0};
  Mpm.prototype.settleParcel.call(job,80,0,.4,1,.1,KIND.silt);
  assert.equal(job.dropped,0);
  assert.ok(Math.abs(local.totalSand()-bed-1)<.00001);
});
