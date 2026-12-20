import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {operators,operatorFor,arcSpeed,burden,plannedSpeed,trackScale,travelGear,wheelAngle,routeSeconds,trafficScale} from '../src/framework/operators.js';
import {motionProfiles} from '../src/framework/vehicle-profiles.js';
import {advanceChassis,approachPose} from '../src/framework/chassis.js';
registerHooks({resolve(name,ctx,next){
  return name==='three'?{url:new URL('../vendor/three.min.js',import.meta.url).href,shortCircuit:true}:next(name,ctx);
}});
const {advance}=await import('../src/nav.js');
const {parkingPaths}=await import('../src/rig.js');
const {RECIPES}=await import('../src/vehicles.js');
const {BlueDumpTruck,GreenDumpTruck}=await import('../src/machines/dumptruck.js');
const {Excavator}=await import('../src/excavator.js');
const {Feller}=await import('../src/feller.js');

test('every registered chassis and variant has an explicit operator',()=>{
  const specs=[...RECIPES.map(r=>r.spec),BlueDumpTruck.SPEC,GreenDumpTruck.SPEC,
    Excavator.EX,Feller.SPEC||{kind:'feller',steer:'track'},{kind:'crane'}];
  for(const spec of specs){
    const op=operatorFor({spec});
    assert.ok(op,spec.kind);
    assert.ok(Object.isFrozen(op));
    assert.equal(op.steering==='stationary',spec.kind==='crane');
    if(spec.steer==='track'||spec.steer==='skid')assert.ok(op.halfGauge>0);
  }
  for(const p of Object.values(motionProfiles).filter(p=>p.backing)){
    assert.equal(operatorFor({spec:{kind:'dumptruck',motion:p}}).reverse,p.backing.ratio);
  }
});

test('rear contact axis rolls both ways and agrees with the sweep and planner',()=>{
  for(const spec of RECIPES.map(r=>r.spec).filter(s=>s.turnR)){
    for(const side of [-1,1])for(const gear of [-1,1]){
      const pivot=spec.pivot||0,k=side/spec.turnR,ds=gear*.1,h=1;
      const q=advanceChassis(0,0,h,ds,ds*k,pivot);
      const mid=h+ds*k/2;
      const slip=q.x*Math.cos(mid)-q.z*Math.sin(mid)+2*pivot*Math.sin(ds*k/2);
      assert.ok(Math.abs(slip)<1e-10,spec.kind);
      const [x,z]=advance(0,0,h,ds,k,pivot,1);
      const look=approachPose(0,0,h,pivot,gear,k,null,.1);
      assert.ok(Math.hypot(x-q.x,z-q.z,x-look.x,z-look.z)<1e-9,spec.kind);
      const reset=advanceChassis(x,z,q.heading,-ds,-ds*k,pivot);
      assert.ok(Math.hypot(reset.x,reset.z,reset.heading-h)<1e-9);
    }
  }
});
test('inside and outside wheels share a turn centre in both directions',()=>{
  for(const side of [-1,1]){
    const k=side/3,hubs=[side*.88,-side*.88];
    const angles=hubs.map(x=>wheelAngle(k,x,1.35,-1.12));
    assert.ok(Math.abs(angles[0])>Math.abs(angles[1]));
    for(let i=0;i<2;i++)assert.ok(Math.abs(2.47/Math.tan(angles[i])+hubs[i]-1/k)<1e-10);
  }
});
test('rigid angled parking solves for the real pivot, including mirrored moves',()=>{
  for(const pivot of [-1.12,-.65,-1.05,0])for(const side of [-1,1]){
    const target={x:side*3,z:.15,face:side*.18};
    const path=parkingPaths({x:0,z:0,h:0},target,3,pivot)[0];
    let q=[0,0,0];
    for(const [d,k] of path)q=advance(...q,d,k,pivot,60);
    assert.ok(Math.hypot(q[0]-target.x,q[1]-target.z,q[2]-target.face)<.003);
  }
});
test('liquid surge, raised load and upcoming turns lower the approach limit before steering',()=>{
  const m={operator:operators.watertruck,spec:{speed:1.9,turnR:3},tankCapacity:100,tank:50};
  const s={route:[{d:3,k:0},{d:8,k:1/3}],ri:0,rd:0};
  const v=plannedSpeed(m,s,11);
  s.rd=2.83;
  const half=plannedSpeed(m,s,8.17);
  m.tank=0;
  assert.ok(half<plannedSpeed(m,s,8.17)&&half<v);
  assert.ok(plannedSpeed(m,s,.01)<.25);
  assert.equal(burden({forces:{payload:.5}}),1);
  for(const op of [operators.loader,operators.mixer,operators.mobilecrane,operators.logtruck]){
    assert.ok(arcSpeed(op,m.spec,1,.32,1)<arcSpeed(op,m.spec,1,.32,0));
    assert.ok(arcSpeed(op,m.spec,-1,0,0)<m.spec.speed);
  }
});
test('short retreat weighs the final heading and outer track speed',()=>{
  const m=operators.skidsteer,S={speed:2.4,turnRate:2.6};
  assert.equal(travelGear(m,S,3,Math.PI,Math.PI,0),-1);
  assert.equal(travelGear(m,S,3,Math.PI,0,0),1);
  assert.equal(travelGear(m,S,28,Math.PI,null,0),1);
  const step=trackScale(m,S,.04,.025,1/60,0);
  assert.ok((.04+.025*m.halfGauge)*step<=.04+1e-8);
  assert.ok(step<1);
});

test('traffic is a speed ceiling, independent of frame rate and launch acceleration',()=>{
  for(const hz of [30,60,120]){
    let v=0;
    for(let t=0;t<hz*2;t++){
      const d=(v+1/hz)/hz;
      v=d*trafficScale(.3,d,2.6/hz)*hz;
    }
    assert.ok(Math.abs(v-.78)<1e-9);
    assert.equal(trafficScale(0,-.01,.05),0);
    assert.equal(trafficScale(.3,-.01,.05),1);
    assert.equal(trafficScale(.3,.05),.3);
  }
});
test('dispatch accounts for bends, gear changes, rolling joins, work speed and payload',()=>{
  const profile=motionProfiles.tandem;
  const rig={operator:operators[profile.id],spec:profile,trailer:{weight:0}};
  const path=(...ds)=>ds.map(d=>({d,k:0}));
  const run=(...ds)=>routeSeconds(rig,path(...ds));
  const t=run(24);
  assert.ok(t>24/profile.speed && t<16);
  assert.ok(Math.abs(run(8,8,8)-t)<1e-8);
  assert.ok(run(12,-12)>t+profile.backing.shift);
  assert.ok(run(-24)>t);
  assert.ok(routeSeconds(rig,path(24),1.2)>t);
  assert.ok(routeSeconds(rig,[{d:12,k:1/profile.turnR},{d:12,k:-1/profile.turnR}])>t);
  rig.trailer.weight=3;
  assert.ok(run(24)>t);
  assert.equal(routeSeconds({kind:'crane',spec:{}},path(1)),Infinity);
  assert.equal(routeSeconds(rig,[]),0);
});
