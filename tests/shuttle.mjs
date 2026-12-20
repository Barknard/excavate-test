import test from 'node:test';
import assert from 'node:assert/strict';
import {shuttlePaths,bedHeading,stagedBed,receiverBays,compactRocker,rockerPose} from '../src/framework/shuttle.js';
import {forwardBays} from '../src/rig.js';
import {motionProfiles} from '../src/framework/vehicle-profiles.js';
import {advanceChassis} from '../src/framework/chassis.js';
import {bedSpot} from '../src/bite.js';

test('bucket staging mirrors and rotates a single reverse-to-forward maneuver',()=>{
  for(const side of [1,-1])for(const R of [1.45,2.6])for(const h of [0,1.7,-2.15]){
    const start={x:2,z:-7,h},c=Math.cos(h),s=Math.sin(h);
    const goal={x:2+side*2.4*c-3.5*s,z:-7-side*2.4*s-3.5*c,face:h+side*Math.PI/2};
    const paths=shuttlePaths(start,goal,R,1.4);
    assert.ok(paths.length>2);
    for(const path of paths){
      assert.ok(path[0].k===0&&path[0].d<=-1.4);
      assert.ok(path.at(-1).k===0&&path.at(-1).d>=.65);
      let changes=0,q={...start,heading:h};
      for(let i=0;i<path.length;i++){
        const {d,k}=path[i];
        if(i&&d*path[i-1].d<0)changes++;
        assert.ok(Math.abs(k)<=1/R);
        const n=Math.ceil(Math.abs(d)*20);
        for(let j=0;j<n;j++)q=advanceChassis(q.x,q.z,q.heading,d/n,d*k/n,0);
      }
      assert.equal(changes,1);
      assert.ok(Math.hypot(q.x-goal.x,q.z-goal.z)<.002);
      assert.ok(Math.abs(Math.sin(q.heading-goal.face))<1e-6);
    }
  }
});
test('facing down the bed uses the trailer, including zero heading',()=>{
  const receiver={heading:.87,towAngle:0,trailer:{},bedWorld:()=>({x:5,y:2,z:10})};
  const load={bedOff:{a:.4,c:.2}};
  assert.equal(bedHeading(receiver),0);
  assert.deepEqual(bedSpot(load,receiver,{}),{x:5.2,y:2,z:10.4});
  receiver.towAngle=Math.PI/2;
  assert.deepEqual(bedSpot(load,receiver,{},false),{x:5.4,y:2,z:10});
  receiver.trailer=null;
  assert.equal(bedHeading(receiver),.87);
});

test('staging is referenced to the body for all lengths and mirrored setups',()=>{
  for(const reach of [.75,5.77,6.295])for(const h of [0,.8,-2.4])for(const compact of [false,true]){
    const pile={x:8,z:1};
    const approaches=receiverBays(pile,h,{x:26,z:-16,h:.1},reach,reach>2?6:3,compact,null);
    assert.equal(approaches.length,4);
    let cost=-1;
    for(const pose of approaches){
      assert.ok(pose.cost>=cost);
      cost=pose.cost;
      const x=pose.x-reach*Math.sin(pose.face),z=pose.z-reach*Math.cos(pose.face);
      assert.ok(Math.hypot(x-pose.bx,z-pose.bz)<1e-8);
      assert.ok(stagedBed(pile,{x,z},pose.face,compact));
      assert.equal(stagedBed(pile,pile,pose.face,compact),false);
    }
  }
  assert.ok(!stagedBed({x:0,z:0},{x:0,z:6},0));
  assert.ok(!stagedBed({x:0,z:0},{x:20,z:5},0));
});
test('compact linkage keeps a fixed pin distance, the old cut position and useful high reach',()=>{
  const R=compactRocker;
  for(let i=-58;i<=115;i++){
    const a=i/100,q=rockerPose(a);
    assert.ok(Math.abs(Math.hypot(q.y-R.y,q.z-R.z)-R.length)<1e-8);
    if(i<=0)assert.ok(Math.hypot(q.y-1.15,q.z+.4)<1e-8);
  }
  const high=rockerPose(.72);
  assert.ok(high.z+1.55*Math.cos(.72)>1.38);
  assert.ok(high.y+1.55*Math.sin(.72)>2.87);
});

test('both end dumps can pull through from either side with a workable bed and a short exit',()=>{
  for(const m of [motionProfiles.tandem,motionProfiles.tridem]){
    const reach=m.tail-m.pin-m.tub.length/2;
    const spec={...m,pivot:m.pin,bed:[0,0,-reach]};
    for(const side of [1,-1])for(const ahead of [true,false])for(const h of [0,1.27,-2.2]){
      const c=Math.cos(h),s=Math.sin(h);
      const startH=h+(ahead?-1.3*side:0);
      const u=17.2*side,v=ahead?10:-19;
      const start={x:c*u+s*v+reach*Math.sin(startH),z:c*v-s*u+reach*Math.cos(startH),h:startH,bend:0};
      const pile={x:3.065*s,z:3.065*c};
      const best=forwardBays(start,pile,h,spec)[0];
      assert.ok(best);
      assert.ok(best.path.every(([d])=>d>0));
      assert.ok(best.path.reduce((sum,[d])=>sum+d,0)<26);
      assert.ok(Math.abs(best.bend)<.19&&best.peak<1.43);
      assert.ok(stagedBed(pile,{x:best.bx,z:best.bz},best.heading));
    }
  }
});
