// Shared by compact tracked tools. Stop on the right side of the mark
// and recheck the worksite once stationary, before touching the ground.
import {workingPosition,pointClear} from '../framework/positioning.js';
import {feet,overlapAt} from '../contact.js';
import {moverOf} from '../ground.js';
import {hardGround,noGoAt} from '../nav.js';

function fleetDiscs(m){
  const out=[];
  for(const o of m.fleet||[]){
    if(o===m || o.carrier || !o.root)continue;
    const p=o.root.position,c=Math.cos(o.heading||0),s=Math.sin(o.heading||0);
    for(const [z,r,x] of feet(o))out.push(p.x+s*z+c*x,p.z+c*z-s*x,r);
  }
  return out;
}

function supported(m,x,z,h){
  const sand=m.sand,ground=sand.ground;
  if(noGoAt(m,x,z)||overlapAt(m,x,z,h,.08,true)>.01)return false;
  const c=Math.cos(h),s=Math.sin(h),limits=moverOf(m),g={};
  // Check both ends of both tracks / stabilizers. A low average slope
  // can still hide a pad hanging over a pit or in deep water.
  let low=Infinity,high=-Infinity;
  for(const a of [-.76,.76])for(const b of [-.84,.9]){
    const px=x+a*c+b*s,pz=z-a*s+b*c;
    if(noGoAt(m,px,pz))return false;
    if(ground?.at){
      ground.at(px,pz,g);
      if(!g.on||g.obstacle||g.water>limits.maxWade||g.slope>limits.maxSlope)return false;
    }else if(!sand.inside(px,pz,.25))return false;
    const y=g.h??sand.heightAt(px,pz);
    low=Math.min(low,y);high=Math.max(high,y);
  }
  return high-low<(m.kind==='driller'?.34:.58);
}

function markProblem(m,x,z,discs){
  if(noGoAt(m,x,z))return 'The work area is closed. Choose a clear mark.';
  const prop=m.sand.ground?.obstacleAt?.(x,z);
  if(prop===1)return 'Tree at the mark. Clear the tree first.';
  if(prop===2 && m.kind==='driller')return 'Rock at the mark. Send the breaker first.';
  if(!pointClear(x,z,discs))return 'Move the vehicle away from the mark.';
  return '';
}
export function clearTool(m,x,z){
  return !markProblem(m,x,z,fleetDiscs(m));
}
export function readyAt(m,x,z){
  const a=m.root.position;
  return clearTool(m,x,z) && supported(m,a.x,a.z,m.heading);
}
export function refuse(m){
  const t=m.target;
  const why=t && markProblem(m,t.x,t.z,fleetDiscs(m));
  const deep=t && m.sand.ground?.at?.(t.x,t.z,{})?.water>moverOf(m).maxWade;
  m.fleet?.tell?.(why||(deep?'Water too deep. Move to dry ground.':
    'No safe working position. Leave level room for both tracks and the tool.'),m);
}
export function positionFor(m,x,z,reach){
  const p=m.root.position,discs=fleetDiscs(m);
  if(markProblem(m,x,z,discs))return null;
  const hard=hardGround(m);
  const check=end=>!hard?.(end.x,end.z)&&supported(m,end.x,end.z,end.face);
  const transit=(a,b)=>{
    const n=Math.ceil(Math.hypot(b.x-a.x,b.z-a.z)/.55);
    for(let i=1;i<=n;i++){
      const x=a.x+(b.x-a.x)*i/n,z=a.z+(b.z-a.z)*i/n;
      if(hard?.(x,z)||m.sand.ground?.obstacleAt?.(x,z))return false;
    }
    return true;
  };
  const q=workingPosition({x:p.x,z:p.z,h:m.heading},{x,z},reach,discs,check,transit);
  if(!q)return null;
  const steps=[];
  if(q.via)steps.push({k:'drive',...q.via,must:true,tol:.1,legsDone:true});
  steps.push({k:'drive',...q.end,must:true,tol:.045,legsDone:!!q.via});
  return steps;
}
