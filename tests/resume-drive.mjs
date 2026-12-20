import test from 'node:test';
import assert from 'node:assert/strict';
import {captureManeuver,restoreManeuver} from '../src/framework/maneuver.js';

function vehicle(){
  const route=[{d:4,k:.2,x:2,z:3,h:.5,bend0:0,bend:.4},{d:-6,k:.1,x:3,z:2,h:.7,bend0:.4,bend:.3}];
  route.found=true;
  return {kind:'longnose',spec:{motion:{id:'longnose'}},trailer:{bogie:7},target:{x:15,z:-7,go:true},
    steps:[{k:'drive',x:13,z:6,ri:1,rd:2.5,t:3,maxT:42,route,
      initialPose:{x:2,z:-1,h:0},reference:{x:1,z:-1,h:.1,t:.2,L:7},rear:{reach:10,x:15,z:-7}}],
    v:-.9,steerAxle:.3};
}
test('rebuilds a reservation using only the untravelled part of an articulated route',()=>{
  const m=vehicle(),r=JSON.parse(JSON.stringify(captureManeuver(m)));
  m.steps=[];m.v=0;
  assert.ok(restoreManeuver(m,r,m.target));
  assert.equal(m.steps[0],m.drive);
  assert.equal(m.v,-.9);
  assert.equal(m.drive.remaining.length,1);
  assert.equal(m.drive.remaining[0].d,-3.5);
  assert.equal(m.drive.route[1].d,-6);
  assert.equal(m.drive.reference.t,.2);
});
test('rejects stale, malformed or inconsistent drives before changing a machine',()=>{
  for(const mutate of [r=>r.drive.ri=99,r=>r.profile='cabover',r=>r.reference.L=6,
    r=>r.drive.rd=6.1,r=>r.route[1].k=NaN,r=>r.rear.x=Infinity,r=>delete r.reference]){
    const m=vehicle(),r=captureManeuver(m),before=structuredClone(m);
    mutate(r);
    assert.equal(restoreManeuver(m,r,m.target),false);
    assert.deepEqual(m,before);
  }
});
test('manual, managed, occupied and queued moves re-enter normal job planning',()=>{
  for(const mutate of [m=>m.hand={drives:()=>true},m=>m.assignedTo={},m=>m.carrier={},
    m=>m.steps[0].route.blockers=[{}],m=>m.steps.push({}),m=>m.steps=null]){
    const m=vehicle();mutate(m);
    assert.equal(captureManeuver(m),null);
  }
});
