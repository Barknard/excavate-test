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