import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {lesson} from '../src/lesson.js';
import {instruction,invitationChoice,narration} from '../src/lessonvoice.js';
import {registerHooks} from 'node:module';
registerHooks({resolve(name,ctx,next){
  return name==='three'?{url:new URL('../vendor/three.min.js',import.meta.url).href,shortCircuit:true}:next(name,ctx);
}});
const {Input}=await import('../src/input.js');

test('both input modes have playable voice cues for every lesson step',()=>{
  for(const mouse of [true,false]){
    for(const [key,text,times] of lesson){
      const normal=narration(key,mouse,true);
      const brief=narration(key,mouse,false);
      assert.ok(existsSync(normal.file),normal.file);
      assert.equal(normal.file,brief.file);
      assert.equal(normal.offset,0);
      assert.equal(normal.duration,undefined);
      assert.equal((normal.letters||times).length,key.length);
      assert.ok(brief.offset>0 || brief.duration>0);
      assert.ok(!brief.letters);
      const caption=instruction(text,mouse);
      assert.doesNotMatch(caption,mouse?/tap|lift/i:/click/i);
      if(key!=='dig')assert.equal(normal.file.includes('click'),mouse);
    }
    for(const key of ['hello','done']){
      const intro=narration(key,mouse,false);
      assert.ok(existsSync(intro.file));
      assert.equal(intro.offset,0);
      assert.equal(intro.duration,undefined);
    }
  }
});

test('Bill highlights only the choice being described, including after replay',()=>{
  assert.deepEqual([0,2.8,3,4.82,5.12,5.4,6.81,7.1,0].map(invitationChoice),
    ['','','yes','yes','','no','no','','']);
});

function touchBench(){
  const i=Object.create(Input.prototype);
  const calls=[];
  Object.assign(i,{ptrs:new Map(),canvas:{getBoundingClientRect:()=>({bottom:500,width:800,height:500}),setPointerCapture(){}},
    hooks:{touched(){},panelOpen:()=>false,wake(){},panBy(){calls.push('pan');}},
    sel:'water',cornerCombo:()=>false,checkCornerHold(){},hoverAt(){},
    beginAction(p){p.mode='water';calls.push('start');},toolUp(){calls.push('release');}});
  const event=(id,x=300)=>({pointerType:'touch',pointerId:id,clientX:x,clientY:250,preventDefault(){}});
  return {i,calls,event};
}

test('two fingers or cancellation before a press commits leave material alone',()=>{
  const {i,calls,event}=touchBench();
  i.down(event(1));i.down(event(2,460));i.up(event(1));i.up(event(2));
  i.down(event(3));i.cancel(event(3));
  assert.deepEqual(calls,[]);
  assert.equal(i.ptrs.size,0);
});

test('a short tap acts once and one-finger camera mode never pours',()=>{
  const {i,calls,event}=touchBench();
  i.down(event(1));i.up(event(1));
  assert.deepEqual(calls,['start','release']);
  i.panMap=true;
  i.down(event(2));i.move(event(2,370));i.up(event(2,370));
  assert.deepEqual(calls,['start','release','pan']);
});
