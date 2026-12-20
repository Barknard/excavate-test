// Keep the same faces and diagonals, ordered by simulation block. This
// lets the wet pass copy whole runs and reuse neighbouring mesh vertices.
export function blockTriangles(n,block){
  if(!Number.isInteger(n)||n<2||!Number.isInteger(block)||block<1)throw RangeError('Grid size');
  const edge=n-1,nb=Math.ceil(n/block);
  const indices=new Uint32Array(edge*edge*6),starts=new Uint32Array(nb*nb+1);
  let at=0;
  for(let z=0;z<nb;z++)for(let x=0;x<nb;x++){
    starts[z*nb+x]=at;
    const i1=Math.min(edge,(x+1)*block),j1=Math.min(edge,(z+1)*block);
    for(let j=z*block;j<j1;j++)for(let i=x*block;i<i1;i++){
      const a=j*n+i,b=a+1,c=a+n;
      indices[at++]=a;indices[at++]=c;indices[at++]=b;
      indices[at++]=b;indices[at++]=c;indices[at++]=c+1;
    }
  }
  starts[nb*nb]=at;
  return {indices,starts};
}
export function selectWetBlocks(out,indices,starts,active){
  let count=0;
  for(let i=0;i<active.length;i++){
    if(!active[i])continue;
    const begin=starts[i];
    while(i+1<active.length && active[i+1])i++;
    const end=starts[i+1];
    out.set(indices.subarray(begin,end),count);
    count+=end-begin;
  }
  return count;
}