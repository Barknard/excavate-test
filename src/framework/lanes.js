import {trailerYaw} from '../rig.js';
const span=4;
const key=(x,z)=>x+z*1048576;
const index=new WeakMap();
// Static reservations are immutable while held. Index each sampled point
// by the tiles its protection radius touches. No full lane scan per tyre.
function grid(points){
  let g=index.get(points);
  if(g)return g;
  g=new Map();index.set(points,g);
  for(const p of points){
    for(let i=Math.floor((p.x-p.r)/span);i<=Math.floor((p.x+p.r)/span);i++)
      for(let j=Math.floor((p.z-p.r)/span);j<=Math.floor((p.z+p.r)/span);j++){
        const k=key(i,j);let a=g.get(k);
        if(!a)g.set(k,a=[]);a.push(p);
      }
  }
  return g;
}
export function nearest(points,x,z,r){
  let best=Infinity;
  const g=grid(points);
  for(let i=Math.floor((x-r)/span);i<=Math.floor((x+r)/span);i++)
    for(let j=Math.floor((z-r)/span);j<=Math.floor((z+r)/span);j++){
      const a=g.get(key(i,j));if(!a)continue;
      for(const p of a){
        const d=(x-p.x)**2+(z-p.z)**2;
        if(d<(r+p.r)**2)best=Math.min(best,Math.sqrt(d)-p.r-r);
      }
    }
  return best;
}
export function intersect(a,b){
  if(b.length<a.length)[a,b]=[b,a];
  for(const p of a)if(nearest(b,p.x,p.z,p.r)<0)return true;
  return false;
}
export function enters(points,x,z,r,x0,z0){
  const d=nearest(points,x,z,r);
  return d<0 && d<nearest(points,x0,z0,r)-1e-6;
}
export function crosses(points,m,nx,nz,nh){
  const p=m.root.position,h=m.heading||0;
  if(nh==null)return enters(points,nx,nz,m.halfSize?.x||1,p.x,p.z);
  const a=Math.sin(h),b=Math.cos(h),sn=Math.sin(nh),cs=Math.cos(nh);
  const discs=m.spec?.discs||m.discs;
  if(!discs?.length){
    if(enters(points,nx,nz,m.halfSize?.x||1,p.x,p.z))return true;
  }else for(const [d,r,u=0] of discs){
    if(enters(points,nx+d*sn+u*cs,nz+d*cs-u*sn,r,p.x+d*a+u*b,p.z+d*b-u*a))return true;
  }
  const t=m.trailer,q=m.tow;
  if(!t||!q)return false;
  const x=nx+m.spec.pivot*sn,z=nz+m.spec.pivot*cs;
  const angle=q.heading+trailerYaw(q.heading,x-q.px,z-q.pz,t.bogie);
  for(let i=0;i<9;i++){
    const d=1.36+i*(t.tail-2.44)/8;
    if(enters(points,x-d*Math.sin(angle),z-d*Math.cos(angle),1.49,q.px-d*Math.sin(q.heading),q.pz-d*Math.cos(q.heading)))return true;
  }
  return false;
}
// Sweep the actual pin and towed axle path, also on forward pull-ups.
// One berth claim from start to stop, shared with cranes and open ramps.
export function dockLane(m,route,from=null){
  const t=m.trailer,P=m.spec.pivot,points=[],marked=new Set();
  const start=from??m.root.position;
  let h=from?.h??m.heading,a=from?(from.tail??h):m.towAngle,x=start.x+P*Math.sin(h),z=start.z+P*Math.cos(h);
  function add(x,z,r){
    const k=key(Math.round(x*2),Math.round(z*2));
    if(marked.has(k))return;marked.add(k);points.push({x,z,r});
  }
  function sample(){
    for(const [d,r] of m.spec.discs)add(x+(d-P)*Math.sin(h),z+(d-P)*Math.cos(h),r+.29);
    const s=Math.sin(a),c=Math.cos(a);
    for(let j=0;j<9;j++){
      const d=1.36+j*(t.tail-2.44)/8;add(x-s*d,z-c*d,1.68);
    }
  }
  sample();
  for(const mv of route){
    const n=Math.ceil(Math.abs(mv.d)/.65),ds=mv.d/n,dh=mv.k*ds;
    for(let i=0;i<n;i++){
      const dx=ds*Math.sin(h+.5*dh),dz=ds*Math.cos(h+.5*dh);
      a+=trailerYaw(a,dx,dz,t.bogie);h+=dh;x+=dx;z+=dz;sample();
    }
  }
  return points;
}
