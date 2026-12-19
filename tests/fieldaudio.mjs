import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,statSync} from 'node:fs';
import {Audio} from '../src/audio.js';
import {fieldFiles} from '../src/fieldaudio.js';
import {wade} from '../src/ride.js';

function harness(){
  const a=new Audio(), nodes=[];
  const node=()=>({connect(){return this},disconnect(){},start(){},stop(){},playbackRate:{},
    gain:{setValueAtTime(){},linearRampToValueAtTime(){}}});
  a.ready=true;
  a.ctx={currentTime:0,createGain:node,createBufferSource(){
    const n=node();nodes.push(n);return n;
  }};
  a.samples=Object.fromEntries(fieldFiles.map(f=>[f,{buf:{duration:18}}]));
  return {a,nodes};
}

test('all field banks are present offline with the source modules',()=>{
  const worker=readFileSync('sw.js','utf8');
  for(const path of [...fieldFiles,'src/fieldaudio.js','src/cargolook.js','src/machines/strata.js']){
    assert.ok(statSync(path).size>0);
    assert.ok(worker.includes("'./"+path+"'"));
  }
});

test('no immediate repeat, retrigger or unbounded playback',()=>{
  const {a,nodes}=harness(), f=a.field;
  for(let i=0;i<60;i++){
    const prev=f.last.splash;
    assert.ok(f.play('splash',1,{}));
    assert.notEqual(f.last.splash,prev);
    assert.equal(f.play('splash',1,{}),false);
    nodes.at(-1).onended();
    a.ctx.currentTime+=2;
  }
  for(const key of ['splash','mud','cut','load','valve']) assert.ok(f.play(key,1,{}));
  assert.equal(f.play('river',1,{}),false);
});

test('silent controls and unavailable files suppress accents',()=>{
  const {a,nodes}=harness();
  a.muted=true;
  assert.equal(a.field.play('cut',1,{}),false);
  a.muted=false;a.volume=0;
  assert.equal(a.field.play('cut',1,{}),false);
  a.volume=.4;a.samples={};
  assert.equal(a.field.play('cut',1,{}),false);
  assert.equal(nodes.length,0);
});

test('hydraulic release needs a real stroke and re-arms after idle',()=>{
  const {a,nodes}=harness(), pump={};
  for(const v of [.2,0,.82,.78,.55]) a.field.pressure(pump,v,{});
  assert.equal(nodes.length,0);
  a.field.pressure(pump,.01,{});
  a.ctx.currentTime=5;
  a.field.pressure(pump,0,{});
  assert.equal(nodes.length,1);
});

test('one shallow-water sound per entry, with distinct clay contact',()=>{
  const a=new Audio(), events=[];
  a.ready=true;a.touch=(kind,x,z,v)=>events.push([kind,v]);
  const m={audio:a,root:{position:{x:0,z:0}},heft:{state:'dry'}};
  const s={inside:()=>true,sample:()=>.14,moveWater(){},churn(){}};
  const step=d=>wade(s,null,0,0,0,1,1,d,m);
  step(.1);s.waterOn=true;step(0);step(.01);step(.01);
  s.waterOn=false;m.heft.state='slick';step(-.05);
  assert.deepEqual(events.map(e=>e[0]),['water','mud']);
});
