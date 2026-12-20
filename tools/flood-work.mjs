// Compare complete steps on one real exported gameplay state, not a screen capture.
// Usage: node tools/flood-work.mjs ../flood23.excavate ../baseline202 40
import {Sand,WATER_PACE} from '../src/sim.js';
import {readSite} from './read-site.mjs';
import {resolve} from 'node:path';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {installFlow} from '../src/framework/flow.js';
import assert from 'node:assert/strict';
const [file,root,count='40']=process.argv.slice(2);
const {Sand:Original}=await import(pathToFileURL(resolve(root,'src/sim.js')));
if(process.argv.includes('--wasm'))await installFlow(readFileSync('src/framework/flow.wasm'));
function init(cls){
  const r=readSite(file),s=new cls(768,128);
  assert.equal(r.map,'sandbox');
  for(const [k,v] of Object.entries({...r.sand,...r.qa})){
    if(ArrayBuffer.isView(s[k]))s[k].set(v);
    else s[k]=v;
  }
  Object.assign(s.layers,r.layers);
  if(!r.qa?.rough)s.fillRough(0,0,s.n,s.n);
  return s;
}
const a=init(Original),b=init(Sand);
if(process.argv.includes('--ignore-traces')){
  // Isolate the deliberate surface identity correction from the throughput
  // comparison. Old code let a 10^-96 m speck of dust erase millimetres.
  const cover=a.cover.bind(a);
  a.cover=(k,g,q)=>{if(q>1e-12)cover(k,g,q);};
}
const runs=[[],[]];
function step(s,i,k){
  if(k%4===0)for(let j=0;j<150;j++)s.addWater((j%15-7)*1.38,((j/15|0)-5)*1.64,.21,.32);
  const t=performance.now();
  if(process.argv.includes('--whole'))s.step(1/60);
  else {s.frame++;s.stepWater(WATER_PACE/60);}
  runs[i].push(performance.now()-t);
}
function check(k){
  for(const name of 'h mat under top w m sed fine ux uz vx vz fx fz wetBlock sedBlock wake act'.split(' ')){
    const x=a[name],y=b[name];
    if(Buffer.compare(Buffer.from(x.buffer,x.byteOffset,x.byteLength),Buffer.from(y.buffer,y.byteOffset,y.byteLength))){
      const j=x.findIndex((v,i)=>!Object.is(v,y[i]));
      throw Error('Mismatch '+name+' tick '+k+' cell '+j+' '+x[j]+' vs '+y[j]);
    }
  }
  // Sparse list ordering can differ after a zero share is removed.
  // Compare actual species by cell for both settling classes.
  let max=0,delta=0;
  const state=new Float64Array(32);
  for(let j=0;j<a.h.length;j++){
    for(const fine of [false,true]){
      const mass=fine?a.fine[j]:Math.max(0,a.sed[j]-a.fine[j]);
      if(!mass)continue;
      if((fine?a.fineMat[j]:a.sedMat[j])!==(fine?b.fineMat[j]:b.sedMat[j])){
        const id=a.layers.key(j)*2+(fine?1:0);
        if(!a.layers.mixes.has(id)&&!b.layers.mixes.has(id)){max=Math.max(max,mass);delta+=2*mass;}
      }
    }
  }
  for(const id of new Set([...a.layers.mixes.keys(),...b.layers.mixes.keys()])){
    const f=Math.abs(id%2),world=(id-f)/2,x=((world+524288)%1048576+1048576)%1048576-524288;
    const cell=((world-x)/1048576+384)*768+x+384;
    assert.equal(a.layers.key(cell)*2+f,id);
    const total=f?a.fine[cell]:Math.max(0,a.sed[cell]-a.fine[cell]);
    state.fill(0);
    for(const s of [a,b]){
      const parts=s.layers.mixes.get(id),sign=s===a?1:-1;
      if(parts)for(let i=0;i<parts.length;i+=2)state[parts[i]]+=sign*parts[i+1];
      else state[(f?s.fineMat:s.sedMat)[cell]]+=sign;
    }
    for(const v of state){
      const d=Math.abs(v)*total;
      max=Math.max(d,max);delta+=d;
    }
  }
  console.log(k,'mixes',a.layers.mixes.size,b.layers.mixes.size,'species max height',max,'absolute volume difference',delta/36);
  assert.ok(max<1e-9 && delta/36<1e-7);
  for(const name of ['lost','waterTotal','soaked','dried','sedOut','maxU','maxD'])assert.equal(b[name],a[name]);
}
for(let k=0;k<+count;k++){
  if(k%2)step(b,1,k);
  step(a,0,k);
  if(!(k%2))step(b,1,k);
  if(k===0||k%20===19||k+1===+count)check(k);
}
console.log(count,b.nativeFlow?.steps??'js','grids exact, mixtures bounded');
for(const sample of runs){
  const s=sample.slice(7).sort((a,b)=>a-b);
  console.log([.5,.95,1].map(q=>s[Math.ceil(q*s.length)-1].toFixed(2)));
}
