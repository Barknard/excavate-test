import test from 'node:test';
import assert from 'node:assert/strict';
import {holdText,workObstruction} from '../src/framework/obstruction.js';

test('a stalled project identifies the blocker without inventing traffic',()=>{
  for(const [kind,label] of [['tree','Tree'],['boulder','Boulder'],['log','Fallen log'],['rock','Rock']]){
    const text=holdText({blocker:{kind,prop:true,fixed:true}});
    assert.ok(text.includes(label)&&!text.toLowerCase().includes('traffic'));
  }
  assert.equal(holdText({waitFor:{spec:{label:'Blue End Dump'}}}),'Waiting for Blue End Dump');
  assert.equal(holdText({holdReason:'Reserved lane',blocker:{tree:true}}),'Reserved lane');
  assert.equal(holdText({}),'Checking clearance');
});
test('inspect actual road width along a curve and skip unrelated scenery inside its bounding box',()=>{
  const tree={w:[5,5,.3]},rock={w:[15,8,1,12.5,7,.7]};
  const f={obstacles(){},surveyProps(){return [tree,rock];}};
  const pts=[{x:0,z:0},{x:10,z:0},{x:10,z:7},{x:10,z:10}];
  assert.equal(workObstruction(f,pts,3),rock);
  assert.equal(workObstruction(f,pts,1),null);
  assert.equal(workObstruction([],pts,3),null);
});
