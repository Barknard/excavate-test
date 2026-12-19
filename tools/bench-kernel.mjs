import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {installKernel,fillTerrain} from '../src/framework/kernel.js';
import {gritAt,roughAt} from '../src/sim.js';

await installKernel(readFileSync('src/framework/terrain.wasm'));
const size=128, stride=512, rough=new Uint8Array(stride*size), grit=rough.slice();
const a=rough.slice(), b=rough.slice();
function js(x,z) {
  for(let j=0;j<size;j++) for(let i=0;i<size;i++) {
    const k=j*stride+i;
    a[k]=Math.round(roughAt(x+i,z+j)*255);
    b[k]=Math.round(gritAt(x+i,z+j)*255);
  }
}
const wasm=(x,z)=>fillTerrain(x,z,stride,0,size,size,rough,grit);
for (const [x,z] of [[-300,220],[0,0],[89217,-89473],[-198300,198300]]) {
  js(x,z); assert.ok(wasm(x,z)); assert.deepEqual(rough,a); assert.deepEqual(grit,b);
}
function median(fn) {
  const t=[];
  for(let i=0;i<65;i++) {
    const start=performance.now();
    fn(-300+i*128,-120-i*128);
    if(i>=10)t.push(performance.now()-start);
  }
  return t.sort((a,b)=>a-b)[27];
}
console.log({jsMs:median(js),wasmMs:median(wasm)});
