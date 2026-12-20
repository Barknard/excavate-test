// Pure plan-view coordinates. Height, suspension, diesel shake and tyre
// animation are applied in the view. Keep signed axle travel in metres.
import {followHitch} from './hitch.js';

export function advanceChassis(x,z,heading,travel,turn,pivot=0,out={}){
  const h=heading+turn,mid=heading+turn/2;
  out.x=x+Math.sin(heading)*pivot+Math.sin(mid)*travel-Math.sin(h)*pivot;
  out.z=z+Math.cos(heading)*pivot+Math.cos(mid)*travel-Math.cos(h)*pivot;
  out.heading=h;
  return out;
}

export function hitchAtPose(previous,x,z,heading,profile){
  const pin={x:x+profile.pin*Math.sin(heading),z:z+profile.pin*Math.cos(heading)};
  return followHitch(previous,pin,heading,profile.bogie);
}
// Predict the part of a committed route the axle can travel before it
// stops or shifts gear. The first segment uses the live steering command.
// A fresh drive, hand controls or a detour can have no applicable route.
export function approachPose(x,z,heading,pivot,dir,curvature,drive,look,out={}){
  const route=drive?.route,first=drive?.ri,active=route?.[first];
  let travelled=0;
  if(active && active.d*dir>0 && !drive.hand){
    for(let i=first;i<route.length && travelled<look;i++){
      const arc=route[i];
      if(arc.d*dir<=0)break;
      const available=Math.abs(arc.d)-(i===first?(drive.rd||0):0);
      if(available<=0)continue;
      const d=Math.min(available,look-travelled);
      advanceChassis(x,z,heading,d*dir,d*dir*(i===first?curvature:arc.k),pivot,out);
      x=out.x;z=out.z;heading=out.heading;
      travelled+=d;
    }
  }else{
    advanceChassis(x,z,heading,dir*look,curvature*dir*look,pivot,out);
    travelled=look;
  }
  out.distance=travelled;
  return out;
}
