// Short approaches for track-mounted point tools. Work backwards from
// the mark. Angles use the game's +Z heading and metres in the XZ plane.
const angle=x=>Math.abs(Math.atan2(Math.sin(x),Math.cos(x)));
const segment=(p,q,discs,r)=>{
  const x=q.x-p.x,z=q.z-p.z,den=x*x+z*z;
  for(let i=0;i<discs.length;i+=3){
    const dx=discs[i]-p.x,dz=discs[i+1]-p.z;
    const t=den?Math.max(0,Math.min(1,(x*dx+z*dz)/den)):0;
    if((dx-t*x)**2+(dz-t*z)**2<(discs[i+2]+r)**2)return false;
  }
  return true;
};
export function pointClear(x,z,discs,r=.28){
  return segment({x,z},{x,z},discs,r);
}
export function workingPosition(start,mark,reach,discs,check,transit){
  const dx=mark.x-start.x,dz=mark.z-start.z,d=Math.hypot(dx,dz);
  const bearing=d>.001?Math.atan2(dx,dz):start.h;
  const sx=Math.sin(bearing),sz=Math.cos(bearing);
  let best=null;
  const offer=(end,via)=>{
    const a=via||start;
    const h1=via?Math.atan2(via.x-start.x,via.z-start.z):null;
    const h2=Math.atan2(end.x-a.x,end.z-a.z);
    const last=Math.hypot(end.x-a.x,end.z-a.z);
    const reverse=last<2.5 && angle(h2-start.h)>2.4 && !via;
    const line=reverse?h2+Math.PI:h2;
    const cost=last+(via?Math.hypot(via.x-start.x,via.z-start.z)+angle(h1-start.h)+.4:0)
      +angle(line-(h1??start.h))+angle(end.face-line);
    if(best&&best.cost<=cost)return;
    if(via&&(!segment(start,via,discs,1.57)||!transit(start,via)))return;
    if(!segment(a,end,discs,1.57)||!transit(a,end)||!check(end))return;
    best={via,end,cost};
  };
  for(let i=0;i<16;i++){
    const face=bearing+(i%2?1:-1)*Math.ceil(i/2)*Math.PI/8;
    const end={x:mark.x-reach*Math.sin(face),z:mark.z-reach*Math.cos(face),face};
    // The shared long-distance navigator handles the portion outside
    // this site. Always check the final footprint, even for remote jobs.
    if(d>15){
      if(check(end))return {end,via:null};
      continue;
    }
    offer(end,null);
    if(!i&&best)return best;
    // Two possible clear flanks. Direct is preferred when it works.
    for(const width of [3.6,-3.6,5.5,-5.5]){
      const along=Math.min(d*.6,Math.max(1,d-reach));
      offer(end,{x:start.x+along*sx+width*sz,z:start.z+along*sz-width*sx});
    }
  }
  return best;
}
