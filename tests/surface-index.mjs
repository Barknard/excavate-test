import {test} from 'node:test';
import assert from 'node:assert/strict';
import {blockTriangles,selectWetBlocks} from '../src/framework/terrain-index.js';

test('block order retains every terrain face and winding, including partial blocks',()=>{
  for(const n of [2,15,16,17,31,66,512,768]){
    const {indices,starts}=blockTriangles(n,16),nb=Math.ceil(n/16);
    assert.equal(indices.length,(n-1)**2*6);
    const wet=new Uint8Array(nb*nb).map((_,k)=>+(k%3!==1));
    const selected=new Uint32Array(indices.length),count=selectWetBlocks(selected,indices,starts,wet);
    const seen=new Uint8Array(n*n);
    for(let i=0;i<indices.length;i+=6){
      const a=indices[i];
      if(a>=n*(n-1)||a%n>=n-1||seen[a]++||
          indices[i+1]!==a+n||indices[i+2]!==a+1||indices[i+3]!==a+1||
          indices[i+4]!==a+n||indices[i+5]!==a+n+1)assert.fail('invalid face at '+a);
    }
    for(let j=0;j<count;j+=6)seen[selected[j]]++;
    for(let y=0;y<n-1;y++)for(let x=0;x<n-1;x++){
      if(seen[y*n+x]!==1+wet[(y>>4)*nb+(x>>4)])assert.fail('wet block mismatch');
    }
    wet.fill(0);
    assert.equal(selectWetBlocks(selected,indices,starts,wet),0);
    wet.fill(1);
    assert.equal(selectWetBlocks(selected,indices,starts,wet),indices.length);
    assert.deepEqual(selected,indices);
  }
});
