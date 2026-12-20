import {KIND,GROUND} from './materials.js';
// The height field has no overhangs. Store water in the upper subsoil and
// accumulate toe loss until a finite slice of bank can no longer stand.
export function roots(s,k){
  const g=s.mat[k];
  if(g===KIND.grass)return 1;
  if(!s.ground?.flora)return 0;
  const n=s.n,x=(k%n+.5-n/2)*s.dx+(s.ox||0),z=(Math.floor(k/n)+.5-n/2)*s.dx+(s.oz||0);
  return s.ground.obstacleAt(x,z)===1?.84:0;
}
export function storeSeep(s,k,water){
  const L=s.layers;
  if(!(water>0) || s.shore[k]>=254)return;
  const key=L.key(k),table=L.deep;
  const cap=.025+.4*GROUND[s.under[k]].hold;
  const before=table.get(key);
  const elapsed=before?Math.max(0,L.seconds-before.at):0;
  const held=before?before.q*Math.exp(-elapsed*(.0007+.002*GROUND[s.under[k]].seep)):0;
  table.set(key,{q:Math.min(cap,held+water),at:L.seconds,cap});
}
export function saturation(s,k){
  const L=s.layers;
  if(!L.deep.size)return 0;
  const a=L.deep.get(L.key(k));if(!a)return 0;
  return a.q/a.cap*Math.exp(-Math.max(0,L.seconds-a.at)*(.0007+.002*GROUND[s.under[k]].seep));
}
export function exposeSeep(s,k,depth){
  const L=s.layers;if(!L.deep.size || depth<.0001)return;
  const key=L.key(k),a=L.deep.get(key);if(!a)return;
  const held=saturation(s,k)*a.cap,q=held*Math.min(1,depth/.24);
  a.q=held-q;a.at=L.seconds;
  if(a.q<1e-7)L.deep.delete(key);
  if(q>0){s.setWaterCell(k,s.w[k]+q);s.poured-=q;s.soaked-=q;}
}
export function undermine(s,k,cut,rise){
  const L=s.layers,key=L.key(k),root=roots(s,k);
  const mat=GROUND[s.mat[k]],wet=Math.max(s.m[k],saturation(s,k));
  const hold=(.042+Math.min(.23,mat.hc[1]*.18)+.11*s.pack[k]/255+.14*root)*(1-.53*wet);
  const old=L.toe.get(key),loss=(old?Math.max(0,old.q-(L.seconds-old.at)*.00032):0)+cut;
  if(loss<hold){L.toe.set(key,{q:loss,at:L.seconds});return 0;}
  L.toe.delete(key);
  const slump=Math.min(s.mobileDepth(k)-cut,rise*(.12+.26*wet)*(1-.45*root),.245);
  if(slump>0){L.failures++;return slump;}
  return 0;
}
export function supportLog(s,t,ground){
  const arm=t.spec.r*.82,dx=arm*Math.cos(t.yaw),dz=-arm*Math.sin(t.yaw);
  const a=s.heightAt(t.x-dx,t.z-dz),b=s.heightAt(t.x+dx,t.z+dz);
  const y=Math.max(ground,(a+b)*.5);
  t.bridge=y-ground>.08;t.endSlope=(b-a)/Math.max(.01,arm*2);
  return y;
}
export function logResistance(s,toys){
  let drag=s.logDrag;
  if(drag)for(const k of s.logCells)drag[k]=0;
  if(s.logCells)s.logCells.length=0;
  for(const t of toys){
    if(t.st!=='out'||t.k!=='log'||t.model==='stump'||!s.inside(t.x,t.z))continue;
    if(!drag){drag=s.logDrag=new Uint8Array(s.h.length);s.logCells=[];}
    const dx=Math.cos(t.yaw),dz=-Math.sin(t.yaw);
    for(let u=-t.spec.r*.9;u<t.spec.r*.9;u+=s.dx*.78){
      const x=t.x+dx*u,z=t.z+dz*u;if(!s.inside(x,z))continue;
      const k=s.cellAt(x,z);
      if(t.y+(t.endSlope||0)*u>s.h[k]+s.w[k]+.04)continue;
      if(!drag[k])s.logCells.push(k);
      drag[k]=t.float?1:2;
    }
  }
}
