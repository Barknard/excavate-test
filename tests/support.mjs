import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Group} from '../vendor/three.min.js';
import {tread,seatWheel,supportY,bedding} from '../src/support.js';
import {trackSag,SAG_N} from '../src/ride.js';

function remote(h){
  const root=new Group();
  root.position.y=h;
  const sand={inside:()=>false,heightAt:()=>0,drawnAt:()=>h};
  return {root,sand};
}
const near=(a,b,eps=.0001)=>assert.ok(Math.abs(a-b)<eps,`${a} != ${b}`);

test('offscreen wheel stays seated on regional ground at full tread radius',()=>{
  const m=remote(3.5),node=new Group();
  m.root.add(node);
  const c={node,r:.44,...tread(.44,.32),py:.44,off:0,hub:[0,0,0],roll:0};
  node.position.y=c.py;
  assert.ok(c.radius>.47);
  for(let i=0;i<12;i++)seatWheel(m,c,.2);
  assert.ok(node.position.y>=c.radius && node.position.y<c.radius+.004);
  near(bedding(m,0,0,c.r),0);
  assert.equal(tread(.5,.45,0).radius,.5);
});

test('a steering tyre sits on its uphill shoulder and follows the forward contact arc',()=>{
  const h=(x,z)=>2+x*.23+z*.24;
  const y=supportY({drawnAt:h},0,0,1,0,0,.45,.18);
  near(y,2+.23*.18+.45*Math.sqrt(1+.24**2),.003);
});

test('wheel sink stays shallow on loose soil and zero on an adjacent hard cell',()=>{
  const m={sand:{inside:()=>true,groundFeel:x=>({sink:x>0?0:.26}),sample:()=>.1},heft:{sinkAt:()=>.12}};
  assert.equal(bedding(m,1,0,.4),0);
  assert.ok(bedding(m,-1,0,.4)>0 && bedding(m,-1,0,.4)<.02);
});

test('crawler shoes clear regional ground, outer edges and the end wraps',()=>{
  for(const [x,z] of [[0,0],[.79,0],[.62,.87]]){
    const m=remote(4);
    const sag=[new Float32Array(SAG_N),new Float32Array(SAG_N)];
    for(const row of sag)row.fill(-.12);
    const high=(a,b)=>4+(x && Math.abs(a-x)<.02 && Math.abs(b-z)<.025 ? .11 : 0);
    m.sand.drawnAt=high;
    trackSag(m,sag,.62,.78,1,.17,.033,.2);
    assert.ok(m.root.position.y>=4.033);
    if(x)assert.ok(m.root.position.y>4.10);
    else assert.ok(sag.every(row=>row.every(v=>Math.abs(v)<1e-5)));
  }
});
