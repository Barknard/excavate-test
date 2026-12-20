// Plan a bucket shuttle in the plane of the pile. Pull straight clear,
// turn in reverse, change direction once, finish turning in forward gear
// and arrive on a straight line normal to the receiver. R is the minimum
// turning radius of this machine at the hinge or track midpoint.
export function shuttlePaths(start,goal,R,clear=0){
  const c=Math.cos(start.h),s=Math.sin(start.h);
  const dx=goal.x-start.x,dz=goal.z-start.z;
  const delta=goal.face-start.h;
  const angle=Math.atan2(Math.sin(delta),Math.cos(delta));
  const side=Math.sign(angle),a=Math.abs(angle),paths=[];
  if(!(R>0) || a<.18 || a>2.8)return paths;
  const x=side*(dx*c-dz*s),z=dx*s+dz*c;
  const C=Math.cos(a),S=Math.sin(a);
  for(const factor of [1,1.25,1.65]){
    const r=R*factor;
    for(let i=1;i<20;i++){
      // The two opposite steering arcs change heading in the same sense.
      const b=a*i/20;
      const u=r*(2*Math.cos(b)-1-C),v=r*(S-2*Math.sin(b));
      const straight=(x-u)/S,back=v+C*straight-z;
      if(back<clear || straight<.65 || back>8 || straight>12)continue;
      const path=[{d:-back,k:0},{d:-b*r,k:-side/r},
        {d:(a-b)*r,k:side/r},{d:straight,k:0}].filter(q=>Math.abs(q.d)>.005);
      const score=back*1.09+straight+a*r+.5*Math.abs(b-a*.5);
      paths.push({path,score});
    }
  }
  return paths.sort((l,r)=>l.score-r.score).map(p=>p.path);
}

// A trailer body can face away from its tractor. A stationary or rigid
// receiver has its own heading. The correct reference for all bed offsets
// is the body that will physically catch the grains.
export function bedHeading(truck){
  return truck.trailer && Number.isFinite(truck.towAngle)?truck.towAngle:truck.heading||0;
}

// Side linkage for the compact vertical-lift machine. The upper pivot
// rotates on a fixed-length rocker as the main arm rises. Low digging
// geometry is unchanged. Both the model and the bucket lip use this pose.
export const compactRocker=Object.freeze({y:1.8,z:-.35,length:Math.hypot(.65,.05),sweep:1.80});
export function rockerPose(a,out={}){
  const k=compactRocker,t=Math.max(0,Math.min(1,a/.72));
  const turn=k.sweep*t*t*(3-2*t);
  const s=Math.sin(turn),c=Math.cos(turn);
  out.y=k.y-.65*c-.05*s;
  out.z=k.z+.65*s-.05*c;
  out.angle=turn;
  return out;
}

// A loader must see the side of the bed. Distance to the truck hood can
// be misleading by a whole trailer. A useful side-on station remains
// useful even after the cab turns or the loader starts its next scoop.
export function stagedBed(source,bed,heading,compact=false,destination=null){
  const x=bed.x-source.x,z=bed.z-source.z;
  const d=Math.hypot(x,z);
  if(d<(compact?4.35:5.4)||d>11.3)return false;
  const side=x*Math.cos(heading)-z*Math.sin(heading);
  if(Math.abs(side)<(compact?3.8:4.5)||Math.abs(side)<.61*d)return false;
  if(destination){
    const u=destination.x-source.x,v=destination.z-source.z;
    if(x*u+z*v<-.25*Math.hypot(u,v)*d)return false;
  }
  return true;
}

// Build a line of work in the loader's frame. Try both sides and both
// cab directions. Put the body where the loader can reach it and then
// project forward to the driven axle. The route planner must still prove
// the approach, including the trailer, before the truck moves.
export function receiverBays(pile,h,cab,reach,R,compact,exit){
  const c=Math.cos(h),s=Math.sin(h),bays=[];
  const setback=compact?4.45:5.95,sideOffset=compact?6.4:7.45;
  for(const side of [-1,1])for(const facing of [1,-1]){
    const bx=pile.x+side*c*sideOffset-s*setback;
    const bz=pile.z-side*s*sideOffset-c*setback;
    const x=bx+facing*s*reach,z=bz+facing*c*reach;
    const face=Math.atan2(facing*s,facing*c);
    const distance=Math.hypot(x-cab.x,z-cab.z);
    const bearing=Math.atan2(x-cab.x,z-cab.z);
    const angle=a=>Math.abs(Math.atan2(Math.sin(a),Math.cos(a)));
    const departure=exit?angle(Math.atan2(exit.x-x,exit.z-z)-face):0;
    const approach=angle(cab.h-bearing)+angle(bearing-face);
    const back=angle(cab.h-bearing-Math.PI)+angle(bearing-face-Math.PI);
    const cost=Math.min(distance+R*approach,1.7*distance+R*back+1.6)+.55*R*departure;
    bays.push({x,z,face,bx,bz,cost});
  }
  return bays.sort((a,b)=>a.cost-b.cost);
}
