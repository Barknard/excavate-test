import {GROUND,KIND} from './materials.js';
// Fast path is a single kind in each settling class. Only mixed cells need
// a sparse list of normalized shares, indexed by world position.
// Coarse and fine totals are held separately in Float32. Ratios are
// doubles. Collapse roundoff at a pure end member without changing either
// total. This also repairs legacy mixtures when their chunk is first used.
const ROUND=32*Number.EPSILON;
function compact(s,k,f,a){
  let sum=0,end=0,best=0;
  for(let i=0;i<a.length;i+=2){
    const share=a[i+1];
    if(!(share>ROUND))continue;
    a[end]=a[i];a[end+1]=share;
    if(share>a[best+1])best=end;
    end+=2;sum+=share;
  }
  if(end)(f?s.fineMat:s.sedMat)[k]=a[best];
  if(end<=2){clearMix(s,k,f);return null;}
  a.length=end;
  if(sum!==1)for(let i=1;i<end;i+=2)a[i]/=sum;
  return a;
}
function key(s,k,f){return s.layers.key(k)*2+(f?1:0);}
function mass(s,k,f){return f?s.fine[k]:Math.max(0,s.sed[k]-s.fine[k]);}
const tag=(s,k,f)=>f?s.fineMat[k]:s.sedMat[k];
// World-keyed arrays own the data for saves and site handoff. The active
// grid caches only the same references. Invalidate on origin change.
function hot(s){
  if(!s.mixCache){
    const list=s.mixCache=new Array(s.h.length*2);
    if(!s.layers.mixes.size)list.fill(null);
  }
  return s.mixCache;
}
export function portions(s,k,f){
  const ix=k*2+(f?1:0),table=s.mixCache;
  if(!table && !s.layers.mixes.size)return null;
  const parts=table?.[ix];
  if(parts!==undefined)return parts;
  const saved=s.layers.mixes.get(key(s,k,f));
  return hot(s)[ix]=saved?compact(s,k,f,saved):null;
}
function put(s,k,f,arr){
  hot(s)[k*2+(f?1:0)]=arr;
  s.layers.mixes.set(key(s,k,f),arr);
}
export function clearMix(s,k,f){
  if(s.mixCache)s.mixCache[k*2+(f?1:0)]=null;
  s.layers.mixes.delete(key(s,k,f));
}
export function blend(s,k,f,incoming,g,parts){
  if(!(incoming>0))return;
  const labels=f?s.fineMat:s.sedMat,prior=portions(s,k,f);
  if(!prior && !parts && labels[k]===g)return;
  const old=mass(s,k,f);
  if(old<=1e-10){
    labels[k]=g;
    if(parts)put(s,k,f,parts.slice());else if(prior)clearMix(s,k,f);
    return;
  }
  const ratio=incoming/(old+incoming);
  if(ratio<=ROUND)return;
  if(ratio>=1-ROUND && !parts){
    labels[k]=g;if(prior)clearMix(s,k,f);return;
  }
  if(prior && prior.length===4){
    let first=-1;
    if(!parts)first=prior[0]===g?1:prior[2]===g?0:-1;
    else if(parts.length===4){
      if(parts[0]===prior[0] && parts[2]===prior[2])first=parts[1];
      else if(parts[0]===prior[2] && parts[2]===prior[0])first=parts[3];
    }
    if(first>=0){
      const q=prior[1]+(first-prior[1])*ratio;
      labels[k]=q>=.5?prior[0]:prior[2];
      if(q<=ROUND || q>=1-ROUND)clearMix(s,k,f);
      else {prior[1]=q;prior[3]=1-q;}
      return;
    }
  }
  const a=prior||[labels[k],1];
  for(let j=1;j<a.length;j+=2)a[j]*=1-ratio;
  const len=parts?parts.length:2;
  for(let j=0;j<len;j+=2){
    const mat=parts?parts[j]:g;
    let i=0;
    for(;i<a.length;i+=2)if(a[i]===mat)break;
    if(i===a.length)a.push(mat,0);
    a[i+1]+=(parts?parts[j+1]:1)*ratio;
  }
  let best=0,trace=false;
  for(let i=0;i<a.length;i+=2){
    if(a[i+1]<=ROUND)trace=true;
    if(a[i+1]>a[best+1])best=i;
  }
  if(trace){
    const reduced=compact(s,k,f,a);
    if(!prior && reduced)put(s,k,f,reduced);
    return;
  }
  labels[k]=a[best];if(!prior)put(s,k,f,a);
}
export function drift(s,src,dst,amount){
  const sed=s.sed,fine=s.fine,total=sed[src];
  if(src===dst || !(total>0 && amount>0))return;
  const v=Math.min(amount,total),prior=sed[dst],cache=s.mixCache;
  // For the common case of two neighbours sharing one settling class,
  // a transfer only changes the recipient ratio. Avoid reconstructing
  // or visiting any map, including for a pair of different minerals.
  if(v<total-1e-10 && prior>1e-10 && (fine[src]===0 || fine[src]===total)){
    const f=fine[src]!==0,labels=f?s.fineMat:s.sedMat;
    const left=cache?cache[2*src+(f?1:0)]:null,right=cache?cache[2*dst+(f?1:0)]:null;
    if(left===null && right===null && labels[src]===labels[dst] && (cache||!s.layers.mixes.size)){
      sed[src]=total-v;sed[dst]=prior+v;
      if(f){fine[src]=sed[src];fine[dst]+=v;}
      return;
    }
    if(left?.length===4 && right?.length===4){
      const a=left[0]===right[0]&&left[2]===right[2]?left[1]:
        left[0]===right[2]&&left[2]===right[0]?left[3]:-1;
      if(a>=0){
        const mass=f?fine[dst]:prior-fine[dst];
        const p=right[1]+(a-right[1])*v/(v+mass);
        labels[dst]=p>=.5?right[0]:right[2];
        if(p<=ROUND || p>=1-ROUND)clearMix(s,dst,f);
        else {right[1]=p;right[3]=1-p;}
        sed[src]=total-v;sed[dst]=prior+v;
        if(f){fine[src]=sed[src];fine[dst]+=v;}
        return;
      }
    }
  }
  const q=v*Math.min(1,fine[src]/total);
  if(q>0){
    const mix=portions(s,src,true);
    blend(s,dst,true,q,s.fineMat[src],mix);
    if(mix && fine[src]-q<1e-10)clearMix(s,src,true);
  }
  // Read both destination masses before changing either total.
  if(v>q){
    const mix=portions(s,src,false);
    blend(s,dst,false,v-q,s.sedMat[src],mix);
    if(mix && total-fine[src]-v+q<1e-10)clearMix(s,src,false);
  }
  sed[src]=total-v;sed[dst]+=v;fine[dst]+=q;
  fine[src]=Math.max(0,Math.min(sed[src],fine[src]-q));
}
function lay(s,k,g,q){
  if(!(q>0))return;
  s.cover(k,g,q);
  if(q<.0001 || g===KIND.snow)return;
  const L=s.layers,id=L.key(k),a=L.armour.get(id)||0;
  const next=(g===KIND.gravel||GROUND[g].settle>=2)?Math.min(1,a+q*8):Math.max(0,a-q*5);
  if(next>0)L.armour.set(id,next);else if(a)L.armour.delete(id);
}
// Within a class the fastest grains settle first. Reweight the remaining
// suspension instead of relabelling it when one constituent runs out.
export function dropFraction(s,k,f,q){
  const total=mass(s,k,f);
  if(!(q>0 && total>0))return;
  const parts=portions(s,k,f);
  if(!parts){lay(s,k,tag(s,k,f),q);return;}
  let left=Math.min(q,total),remain=total;
  for(let i=1;i<parts.length;i+=2)parts[i]*=total;
  while(left>1e-12){
    let j=-1;
    for(let i=0;i<parts.length;i+=2)
      if(parts[i+1]>0 && (j<0||GROUND[parts[i]].settle>GROUND[parts[j]].settle))j=i;
    if(j<0)break;
    const amount=Math.min(left,parts[j+1]);lay(s,k,parts[j],amount);
    left-=amount;remain-=amount;parts[j+1]-=amount;
    if(parts[j+1]<1e-12)parts.splice(j,2);
  }
  if(parts.length){
    let best=0;
    for(let i=1;i<parts.length;i+=2){
      parts[i]/=Math.max(1e-12,remain);if(parts[i]>parts[best+1])best=i-1;
    }
    (f?s.fineMat:s.sedMat)[k]=parts[best];
  }
  if(parts.length<=2 || remain<1e-9)clearMix(s,k,f);
  else if(parts.length===4 && (parts[1]<=ROUND || parts[1]>=1-ROUND))compact(s,k,f,parts);
}
export function exportSediment(s,k,put){
  for(const f of [false,true]){
    const v=mass(s,k,f);if(!(v>0))continue;
    const parts=portions(s,k,f);
    if(parts){
      for(let j=0;j<parts.length;j+=2)put(parts[j],v*parts[j+1]);
      clearMix(s,k,f);
    }else put(tag(s,k,f),v);
  }
  s.sedOut+=s.sed[k];s.sed[k]=s.fine[k]=0;
}
