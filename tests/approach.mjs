import {test} from 'node:test';
import assert from 'node:assert/strict';
import {approachPose,advanceChassis} from '../src/framework/chassis.js';
import {dockPaths} from '../src/rig.js';
import {motionProfiles} from '../src/framework/vehicle-profiles.js';

test('look ahead ends at the shift, including a turn with less than 45 cm left',()=>{
  const drive={route:[{d:1.5444,k:-.1106},{d:-2.64,k:.127}],ri:0,rd:1.12027};
  const expected=advanceChassis(-3.887,15.705,.29016,.42413,-.1106*.42413,-1.12);
  const into={};
  for(const distance of [.45,.9,1.5,2.4]){
    const v=approachPose(-3.887,15.705,.29016,-1.12,1,-.1106,drive,distance,into);
    assert.equal(into,v);
    assert.ok(Math.abs(v.distance-.42413)<1e-10);
    assert.ok(Math.abs(v.heading-expected.heading)<1e-10);
    assert.ok(Math.hypot(v.x-expected.x,v.z-expected.z)<1e-10);
  }
  assert.equal(drive.rd,1.12027);
});
test('look ahead follows next steering lock in the current gear, then stops',()=>{
  for(const dir of [-1,1]){
    const drive={route:[{d:dir,k:.02},{d:1.4*dir,k:-.15}],ri:0,rd:.8};
    const a=advanceChassis(0,0,0,.2*dir,.01*.2*dir,-.75);
    const b=advanceChassis(a.x,a.z,a.heading,1.4*dir,-.15*1.4*dir,-.75);
    const q=approachPose(0,0,0,-.75,dir,.01,drive,2.4);
    assert.ok(Math.hypot(q.x-b.x,q.z-b.z)<1e-9&&Math.abs(q.distance-1.6)<1e-9);
    assert.equal(approachPose(0,0,0,-.75,-dir,.01,drive,2.4).distance,2.4);
    assert.equal(approachPose(0,0,0,-.75,dir,.01,null,2.4).distance,2.4);
  }
});
test('a 65 cm correction over 7 m fits the short approach on both sides',()=>{
  for(const [type,limit] of [['cabover',6.6],['longnose',7.6],['tandem',4.2],['tridem',5.1]]){
    const p=motionProfiles[type],reach=p.tail-p.pin;
    for(const side of [-.65,.65]){
      const paths=dockPaths({x:0,z:0,h:0,bend:0},{rear:{x:side,z:-7-reach,reach,face:0}},p,p.pin,p.turnR);
      let chosen;
      for(const trial of paths)if(trial){chosen=trial;break;}
      assert.ok(chosen);
      assert.ok(chosen.every(([d,k])=>Math.abs(d)>.1&&Math.abs(k)*p.turnR<=1));
      const pos=chosen.filter(([d])=>d>0).reduce((sum,[d])=>sum+d,0);
      assert.ok(pos<=limit,type+' '+pos);
      assert.ok(chosen.at(-1)[0]<0&&chosen.filter(([d],i)=>i&&chosen[i-1][0]*d<0).length===1);
    }
  }
});
