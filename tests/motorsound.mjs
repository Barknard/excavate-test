import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,statSync} from 'node:fs';
import {motorFiles,surfaces,motorProfile,MotorMix,soundBed} from '../src/motorsound.js';
import {GROUND} from '../src/materials.js';
import {Ambience} from '../src/ambience.js';

test('each terrain has a distinct contact and cut, with offline sound assets',()=>{
  const profiles=GROUND.map(g=>surfaces[g.name]);
  assert.ok(profiles.every(Boolean));
  for(const a of [0,3])assert.equal(new Set(profiles.map(p=>p.slice(a,a+3).join())).size,GROUND.length);
  const worker=readFileSync('sw.js','utf8');
  for(const path of [...motorFiles,'src/motorsound.js']){
    assert.ok(statSync(path).size>1000);
    assert.ok(worker.includes("'./"+path+"'"));
  }
});

function rig(){
  const nodes=[];
  const param=()=>({value:0,setTargetAtTime(v){this.value=v;},setValueCurveAtTime(){}});
  const node=()=>({connect(dest){return dest;},disconnect(){},offset:param(),playbackRate:param(),gain:param(),
    frequency:param(),Q:param(),start(t,offset){this.t=t;this.off=offset;},stop(t){this.end=t;}});
  const ctx={currentTime:0,createGain:node,createConstantSource:node,createBiquadFilter:node,createBufferSource(){
    const n=node();nodes.push(n);return n;
  }};
  const samples=Object.fromEntries(motorFiles.map(f=>[f,{buf:{duration:20}}]));
  return {ctx,samples,nodes};
}

test('overlapping excerpts vary, stay inside the recording and finish after stop',()=>{
  const {nodes,ctx}=rig();
  let stopped=false;
  const control=ctx.createConstantSource();
  control.stop=()=>{stopped=true;};
  control.disconnect=param=>{if(stopped)assert.equal(param,undefined);};
  ctx.createConstantSource=()=>control;
  let seed=123;
  const bed=soundBed(ctx,{buf:{duration:2.3},len:2},0,.15,()=> (seed=seed*16807%2147483647)/2147483647);
  for(let i=0;i<80;i++){
    const n=nodes[i];
    assert.equal(nodes.length-i,3);
    assert.ok(!n.loop && n.off>=.15 && n.off+(n.end-n.t)*1.64<=2.15);
    assert.ok(n.end>nodes[i+1].t);
    ctx.currentTime=n.end;
    n.onended();
  }
  assert.equal(new Set(nodes.map(n=>n.off)).size,nodes.length);
  // Stopping the control can release all Param connections before a
  // queued excerpt reports that it has ended.
  bed.stop(ctx.currentTime+.3);
  for(const n of nodes.slice(-3))n.onended();
  assert.equal(nodes.length,83);
});

test('load changes at fixed speed crossfade in both directions without retriggering',()=>{
  const a=rig(),m=new MotorMix(a,{},motorProfile('longnose','wheel'),.5);
  m.engine(.45,.2);
  const lug=m.layers.get('lug'),light=m.layers.get('torque'),A=lug.level,B=light.level;
  for(let i=0;i<60;i++)m.engine(.45,.2+i*.012);
  assert.ok(lug.level>A && light.level<B);
  m.engine(.45,.2);assert.equal(lug.level,A);assert.equal(light.level,B);
  assert.equal(a.nodes.length,6);
  m.travel(1,.4,.1,1,'grass');m.travel(1,.4,.1,1,'asphalt',.4);
  assert.equal(m.layers.get('sod').level,0);
  assert.ok(m.layers.get('pave').level>0 && m.layers.get('falls').level>0);
  m.stop();assert.equal(m.layers.size,0);
  assert.equal(motorProfile('skidsteer','skid').crawler,false);
  assert.equal(motorProfile('bulldozer','track').crawler,true);
  assert.notEqual(motorProfile('pickup').family,motorProfile('mobilecrane').family);
  assert.notDeepEqual(motorProfile('tandem'),motorProfile('tridem'));
});

test('ambience follows water depth and downhill loss on either grid, silent falls in still water',()=>{
  let grade=0;
  const sand={inside:()=>true,cellAt:()=>0,waterDepth:()=>.35,streamArea:1,stream:[.35],
    streamX:[3],streamZ:[0],vx:[0],vz:[0],heightAt:()=>99,surfaceAt:x=>100-grade*x};
  const a=new Ambience({sand,focus:()=>({x:0,z:0}),zoom:()=>13});
  assert.equal(a.look().drop,0);
  grade=.8;
  const stream=a.look();assert.ok(stream.drop>.7 && stream.depth>.3);
  sand.streamArea=0;sand.vx[0]=3;
  assert.equal(a.look().drop,stream.drop);
  sand.vx[0]=0;assert.equal(a.look().drop,0);
});

test('Bill has a cached cue and a letter onset for each lesson action',async()=>{
  const {lesson}=await import('../src/lesson.js');
  const worker=readFileSync('sw.js','utf8');
  assert.equal(lesson.length,8);
  for(const [key,caption,times] of lesson){
    assert.ok(caption.length>0);
    assert.equal(key.length,times.length);
    assert.ok(times.every((t,i)=>t>0 && (!i||times[i-1]<t)));
  }
  for(const key of ['hello',...lesson.map(s=>s[0]),'done']){
    const path='sounds/bill-'+key+'.mp3';
    assert.ok(statSync(path).size>25000);
    assert.ok(worker.includes("'./"+path+"'"));
  }
  assert.ok(worker.includes("'./src/lesson.js'"));
});
