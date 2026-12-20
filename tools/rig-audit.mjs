// Run with 'face' to constrain the trailer heading and 'wide' for a larger pad.

import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
registerHooks({resolve(name,ctx,next){
  return name==='three'?{url:new URL('../vendor/three.min.js',import.meta.url).href,shortCircuit:true}:next(name,ctx);
}});
const {planRoute}=await import('../src/nav.js');
const {Cabover,Longnose,rollPair}=await import('../src/machines/semi.js');
const {BlueDumpTruck,GreenDumpTruck}=await import('../src/machines/dumptruck.js');
const {PIN,TAIL,BOGIE,HEIGHT,followHitch}=await import('../src/transport.js');
const {overlapAt}=await import('../src/contact.js');
const specs=[Cabover,Longnose,BlueDumpTruck,GreenDumpTruck].map(c=>c.SPEC);
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
function rig(spec,bend=0){
  return {spec,heading:bend,towAngle:0,root:{position:{x:0,z:0}},fleet:[],kind:spec.kind,
    discs:spec.discs,radius:spec.radius,trailer:spec.tub||{bogie:BOGIE,tail:TAIL}};
}
const goals=[[0,8,0],[3,7,0],[-3,10,.28],[5,7,-.4],[7,4,0],[6,1,0],[-4,5,.75],[0,12,-.92],[9,14,0],[10,18,-.3],[-7,1,.25],[1,2,0],[2,0,.55],[12,2,.1],[10,0,.2],[14,14,.2]];
for (const spec of specs){
  let fails=[],count=0,worst=0,twists=0,exp=0;
  for(let [side,dist,bend] of goals){
    const m=rig(spec,bend);m.root.position.z=10;
    const reach=m.trailer.tail-PIN;
    const tail={x:PIN*Math.sin(bend),z:10+PIN*Math.cos(bend)-m.trailer.tail},rear={x:tail.x+side,z:tail.z-dist,reach};
    if(process.argv.includes('face'))rear.face=0;
    const t=performance.now(),rt=planRoute(m,{rear,tol:.32},{lim:process.argv.includes('wide')?65:30});
    const elapsed=performance.now()-t;
    worst=Math.max(worst,elapsed);exp+=elapsed;
    if(!rt?.found){fails.push([side,dist]);continue;}
    if(rt.some((v,i)=>i&&v.d>0&&rt[i-1].d<0))twists++;
    count++;
    assert.ok(rt.at(-1).d<0);
  }
  console.log(spec.label,{count,fails,worst:Math.round(worst),ms:Math.round(exp),twists});
  assert.equal(fails.length,0,spec.label+' missed '+JSON.stringify(fails));
}
