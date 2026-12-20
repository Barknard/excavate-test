import test from 'node:test';
import assert from 'node:assert/strict';
import {workingPosition,pointClear} from '../src/framework/positioning.js';

const valid=()=>true, mark={x:7,z:-4};
const same=(a,b)=>assert.ok(Math.abs(a-b)<1e-6);
const aimed=(q,reach)=>{
  same(q.end.x+Math.sin(q.end.face)*reach,mark.x);
  same(q.end.z+Math.cos(q.end.face)*reach,mark.z);
};

test('rotated near, reverse and remote setups preserve the tool target',()=>{
  for(const reach of [1.45,2.2])for(const h of [0,1.5,-2.9])for(const d of [.55,4,23]){
    const start={x:mark.x-Math.sin(h)*d,z:mark.z-Math.cos(h)*d,h};
    const q=workingPosition(start,mark,reach,[],valid,valid);
    assert.equal(q.via,null);
    aimed(q,reach);
  }
});
test('the clear flank changes sides around a parked vehicle',()=>{
  const start={x:7,z:-12,h:0};
  const paths=[1,-1].map(side=>workingPosition(start,mark,1.45,[7+side*.9,-7.5,1.4],valid,valid));
  for(const q of paths){assert.ok(q.via);aimed(q,1.45);}
  same(paths[0].via.x+paths[1].via.x,14);
  same(paths[0].cost,paths[1].cost);
});
test('an unsupported near stance can be changed without shifting the mark',()=>{
  const q=workingPosition({x:7,z:-12,h:0},mark,1.45,[],v=>v.x>7.7,valid);
  assert.ok(q.end.x>7.7);
  aimed(q,1.45);
});
test('no available support or no safe approach means no work',()=>{
  const start={x:7,z:-12,h:0};
  assert.equal(workingPosition(start,mark,1.45,[],()=>false,valid),null);
  assert.equal(workingPosition(start,mark,2.2,[],valid,()=>false),null);
  assert.equal(pointClear(7,-4,[7.2,-4,.7]),false);
  assert.ok(pointClear(7,-4,[10,-4,.7]));
});
