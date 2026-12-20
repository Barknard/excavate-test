import {carrier} from './vehicle-profiles.js';
// Low-speed kingpin geometry in metres and radians. No scene or device state.
// Plan with margin before the steering taper and mechanical limit. A nearly
// perpendicular tractor can still pull out, even from a restored position.
const degree=Math.PI/180;
export const HITCH=Object.freeze({plan:85*degree,roll:87*degree,stop:89*degree});
export const BOGIE=carrier.bogie;
function signed(a){
  while(a>Math.PI)a-=2*Math.PI;
  while(a< -Math.PI)a+=2*Math.PI;
  return a;
}
// Plan-view kinematics. At low speed the fifth wheel sits over the drive
// tandem. Project the pin displacement across the trailer at mid-heading,
// so reversing an arc retraces it instead of accumulating projection drift.
export function trailerYaw(angle,dx,dz,length){
  const s=Math.sin(angle),c=Math.cos(angle);
  return 2*Math.atan2(dx*c-dz*s,2*length+dx*s+dz*c);
}
const clamp=(x,limit)=>Math.max(-limit,Math.min(limit,x));
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));

export function followHitch(previous,p,h,bogie=BOGIE){
  let travel=0;
  if(previous && Math.hypot(p.x-previous.px,p.z-previous.pz)<3){
    // A parked tractor can bounce on its springs. Only plan-view pin
    // motion rolls the tires. Measure along the actual bogie's tangent.
    const target=previous.heading+trailerYaw(previous.heading,p.x-previous.px,p.z-previous.pz,bogie);
    h=signed(h+clamp(signed(target-h),HITCH.stop));
    const mid=previous.heading+.5*signed(h-previous.heading);
    travel=(p.x-previous.px)*Math.sin(mid)+(p.z-previous.pz)*Math.cos(mid);
  }
  return {heading:h,x:p.x-bogie*Math.sin(h),z:p.z-bogie*Math.cos(h),travel,px:p.x,pz:p.z};
}

export function reverseLock(k,actual,reference,L,R){
  // With signed travel ds, d(bend)/ds = k - sin(bend)/L. In reverse,
  // steer INTO positive error to catch the trailer before it folds.
  const error=wrap(actual-reference);
  return clamp(k+(.5+1/L)*error,1/R);
}

// Signed cross-track and heading errors at the trailer tandem. With a
// reversing trailer a positive lateral error needs a positive trailer yaw,
// created by a negative bend. The inner loop catches that bend at the pin.
export function trackReverse(k,bend,ref,tow,L,R){
  const yaw=wrap(tow.heading-ref.t);
  const side=(tow.x-ref.x)*Math.cos(ref.t)-(tow.z-ref.z)*Math.sin(ref.t);
  const correction=clamp(1.74*yaw-.70*side/Math.sqrt(L),.26);
  return reverseLock(k,bend,wrap(ref.h-ref.t)+correction,L,R);
}
export function advanceReference(p,d,k){
  const a=p.h+d*k*.5,dx=d*Math.sin(a),dz=d*Math.cos(a);
  p.t+=trailerYaw(p.t,dx,dz,p.L);p.x+=dx;p.z+=dz;p.h+=d*k;
}
