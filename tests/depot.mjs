import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Sand} from '../src/sim.js';
import {KIND} from '../src/materials.js';
import {planDepot} from '../src/depotplan.js';

test('depot has separate outward approaches across 128 Sandbox patch layouts',()=>{
  const s=new Sand(128,64);
  for(let seed=1;seed<=128;seed++){
    let state=seed;
    const random=()=>((state=(Math.imul(1664525,state)+1013904223)>>>0)/4294967296);
    s.patches=s.makePatches(seed);
    const bays=planDepot(s,random,19,[]);
    assert.ok(bays.length>=19,'seed '+seed+' has '+bays.length);
    for(let i=0;i<bays.length;i++){
      const {x,z,heading:h}=bays[i];
      assert.ok(x*Math.sin(h)+z*Math.cos(h)>15);
      for(let j=0;j<i;j++) assert.ok(Math.hypot(bays[j].x-x,bays[j].z-z)>4.1);
      for(let d=0;d<=5;d++)assert.equal(s.keepOff(x+d*Math.sin(h),z+d*Math.cos(h),1),false);
    }
  }
});

test('selective meadow pass skips roads and water and does not stack turf',()=>{
  const s=new Sand(64,8);
  s.h.fill(2);s.mat.fill(KIND.soil);
  const allow=new Set([KIND.soil]);
  const road=s.cellAt(-.25,0), pool=s.cellAt(.25,0);
  s.mat[road]=KIND.asphalt;s.w[pool]=.2;
  assert.ok(s.treat(0,0,1,KIND.grass,0,allow)>0);
  assert.equal(s.treat(0,0,1,KIND.grass,0,allow),0);
  assert.equal(s.mat[road],KIND.asphalt);
  assert.equal(s.mat[pool],KIND.soil);
  assert.equal(s.mat[s.cellAt(0,0)],KIND.grass);
  assert.ok(s.h.every(h=>h===2));
});
