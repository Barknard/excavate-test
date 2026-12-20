// node tools/water-work.mjs ../baseline202 [side] [ticks]
// Run identical substeps in a separate game checkout and the current one.
// Keep the input independent of both wall time and camera.
import {readFileSync} from 'node:fs';
import {installFlow} from '../src/framework/flow.js';
if(!process.argv.includes('--js'))await installFlow(readFileSync('src/framework/flow.wasm'));
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {Sand,WATER_PACE} from '../src/sim.js';
const {Sand:Original}=await import(pathToFileURL(resolve(process.argv[2],'src/sim.js')));
const n=+(process.argv[3]||384),ticks=+(process.argv[4]||120);
function make(cls,type){
  const s=new cls(n,n/6);
  let seed=123;
  const noise=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  s.roughSeed(123);
  s.fillRough(0,0,n,n);
  s.rainOn=type==='film';s.m.fill(.72);
  for(let k=0;k<s.w.length;k++){
    const x=k%n,z=(k/n)|0,u=noise(),v=noise();
    s.h[k]=2+.032*Math.sin(x/16)+.2*Math.sin(z/82)+v*.012;
    s.w[k]=type==='film'?(u<.98?u*.00251:u*.004):
      type==='pool'?.1+u*.004:(u<.12?.012:0);
    if(k%157===0){s.sed[k]=.0001;s.fine[k]=.00003;}
  }
  s.resetWaterState();
  return s;
}
const columns='h w m sed fine sedMat fineMat ux uz vx vz fx fz wd wetBlock sedBlock blockW wake prevR act inR wdirty dirty under mat top fresh'.split(' ');
const seconds=WATER_PACE/60;
const step=(s,t)=>{
  if(t%4===0){
    for(let i=0;i<150;i++)s.addWater((i%15-7)*1.38,((i/15|0)-5)*1.64,.21,.32);
  }
  s.frame++;
  const a=performance.now();
  s.stepWater(seconds);
  return performance.now()-a;
};
function check(a,b,t){
  for(const k of columns){
    const x=a[k],y=b[k];
    if(Buffer.compare(Buffer.from(x.buffer,x.byteOffset,x.byteLength),Buffer.from(y.buffer,y.byteOffset,y.byteLength))!==0){
      const n=x.findIndex((v,i)=>!Object.is(v,y[i]));
      assert.fail(k+' at tick '+t+' cell '+n+' ('+x[n]+' vs '+y[n]+')');
    }
  }
  for(const k of ['maxU','maxD','waterTotal','seeped','soaked','dried','lost','sedOut','fallN'])assert.equal(a[k],b[k],k);
}
function metrics(a){
  const list=a.slice(Math.min(12,a.length/3)).sort((a,b)=>a-b);
  return [.5,.95].map(q=>+list[Math.ceil(q*list.length)-1].toFixed(2));
}
for(const type of ['film','mixed','pool']){
  const a=make(Original,type),b=make(Sand,type);
  const first=[],last=[];
  for(let t=0;t<ticks;t++){
    if(t%2)last.push(step(b,t));
    first.push(step(a,t));
    if(!(t%2))last.push(step(b,t));
    if(t%10===0||t===ticks-1)check(a,b,t);
  }
  console.log(type,n,ticks,b.nativeFlow?.steps??'js','baseline',metrics(first),'current',metrics(last),'exact');
}
