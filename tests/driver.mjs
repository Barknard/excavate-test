import test from 'node:test';
import assert from 'node:assert/strict';
import {alleyDocks,offsetDock} from '../src/framework/docking.js';
import {motionProfiles} from '../src/framework/vehicle-profiles.js';

// Independent midpoint integration at most 12 mm per step. No route or
// hitch code from the game is used for the expected wheel tracks.
function drive(path,{bogie:L,turnR:R},bend=0){
  let x=0,z=0,h=bend,b=bend,peak=0,len=0,shifts=0,gear=0;
  assert.ok(path?.length);
  const trace=[];
  for(const [d,k] of path){
    assert.ok(Math.abs(k)*R<=1+1e-6);
    if(d*gear<0)shifts++;
    gear=Math.sign(d);
    len+=Math.abs(d);
    const n=Math.ceil(Math.abs(d)/.012),ds=d/n;
    for(let j=0;j<n;j++){
      x+=ds*Math.sin(h+.5*ds*k);z+=ds*Math.cos(h+.5*ds*k);
      h+=ds*k;
      b+=ds*(k-Math.sin(b+.5*ds*(k-Math.sin(b)/L))/L);
      peak=Math.max(peak,Math.abs(b));
    }
    trace.push({x,z,h,t:h-b,b});
  }
  assert.equal(shifts,1);
  assert.ok(peak<1.41);
  return {x,z,h,b,len,trace};
}
for(const [name,p] of Object.entries(motionProfiles)){
  const {bogie:L,turnR:R}=p;
  if(!L)continue;
  test(name+' mirrored short facing offsets use one pull and match the independent open-yard benchmark',()=>{
    const ref={cabover:32.989,longnose:34.876,tandem:25.446,tridem:27.264};
    for(const x of [-4,-3,-1.25,-.85,.85,1.25,3,4]){
      const v=drive(offsetDock(L,R,0,x,0,0,.97),p);
      assert.ok(Math.hypot(v.x-x,v.z,v.h,v.b)<.0001);
      if(Math.abs(x)===3)assert.ok(v.len<ref[name]*1.05);
    }
  });
  test(name+' alley setup, straight steer, follow and square finish on either side',()=>{
    for(const side of [-1,1])for(const a of [1.32,Math.PI/2,1.79]){
      const angle=a*side,x=-8*side,z=10;
      const path=alleyDocks(L,R,0,x,z,angle).next().value;
      const {trace,...v}=drive(path,p);
      assert.ok(Math.hypot(v.x-x,v.z-z,v.h-angle,v.b)<.0001);
      assert.ok(path[2][0]>0 && path[3][0]<0 && path[3][1]===0);
      assert.ok(Math.abs(trace[3].b)>Math.abs(trace[2].b));
      assert.ok(side*trace[3].t<a-.03);
      assert.ok(Math.abs(trace[4].b)<.0001&&path[5][0]<-1.7&&path[5][1]===0);
    }
  });
}
test('rolling lock changes are solved into the approach before clearance checks',()=>{
  for(const p of Object.values(motionProfiles)){
    const {bogie:L,turnR:R}=p;
    if(!L)continue;
    for(const s of [-1,1]){
      const paths=[
        [offsetDock(L,R,0,s*3,0,0,.97,true),s*3,0,0],
        [alleyDocks(L,R,0,-s*8,10,s*Math.PI/2,true).next().value,-s*8,10,s*Math.PI/2]
      ];
      for(const [path,x,z,h] of paths){
        const v=drive(path,p);
        assert.ok(Math.hypot(v.x-x,v.z-z,v.h-h,v.b)<.0001);
        assert.ok(path.length<170);
        for(let i=1;i<path.length;i++){
          if(path[i][0]*path[i-1][0]>0)assert.ok(Math.abs(path[i][1]-path[i-1][1])<.012);
        }
      }
    }
  }
});
test('inapplicable setups leave the obstacle planner in control',()=>{
  assert.equal(offsetDock(8,5,0,0,4,0,.95),undefined);
  assert.equal(alleyDocks(8,5,0,0,0,0).next().done,true);
});
