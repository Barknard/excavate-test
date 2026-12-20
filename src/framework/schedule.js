// Simulation units are metres, seconds, clockwise radians from +Z.
// Pure geometry shared by the site survey and the controller tests.
export const angle=a=>Math.atan2(Math.sin(a),Math.cos(a));
export const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
export function along(p,h,d,right=0){
  return {x:p.x+d*Math.sin(h)+right*Math.cos(h),z:p.z+d*Math.cos(h)-right*Math.sin(h),h};
}
export function heading(a,b){return Math.atan2(b.x-a.x,b.z-a.z);}

// Constrain a point fixed on the tool to the surveyed line. Integrate
// from the far end for a trailing tool to keep the solution stable.
export function toolCourse(pts,tool,pivot,radius,articulated=false){
  const offset=tool-pivot,last=pts.length-1,back=offset<0;
  if(last<1)return null;
  const start=back?last:0,step=back?-1:1,poses=[],path=[];
  let h=back?heading(pts[last-1],pts[last]):heading(pts[0],pts[1]);
  poses[start]=along(pts[start],h,-tool);
  for(let i=start;i+step>=0 && i+step<=last;i+=step){
    const j=i+step,k=Math.min(i,j),target=heading(pts[k],pts[k+1]);
    const ds=distance(pts[i],pts[j]);
    if(ds<.00001)return null;
    const error=angle(target-h);
    if(articulated && Math.abs(error)>.002)return null;
    // The axle travels along the bisector. Its perpendicular displacement
    // is zero, leaving only the rotation of the tool about that axle.
    const dh=2*Math.atan2(ds*Math.sin(error),2*Math.abs(offset)+ds*Math.cos(error));
    const length=ds*Math.cos(error-dh/2);
    if(length<=0 || Math.abs(dh)*radius>length+1e-6)return null;
    path[k]={d:length,k:step*dh/length};
    h=angle(h+dh);
    poses[j]=along(pts[j],h,-tool);
  }
  return {entry:poses[0],exit:poses[last],path,poses};
}
export function travelTime(route,speed,reverse=.65*speed){
  let seconds=0,dir=0;
  for(const {d} of route){
    if(dir*d<0)seconds+=.5;
    seconds+=Math.abs(d)/Math.max(.2,d<0?reverse:speed);
    dir=Math.sign(d);
  }
  return seconds;
}

// A live zone stays owned until a clearance event. Predictions only
// decide which safe approach to start first and feed the operator display.
export class DispatchBoard{
  constructor(){
    this.clock=0;this.events=[];this.bookings=new Map();this.next=0;
  }
  signal(owner,m,type,detail=''){
    const e={time:this.clock,order:owner.orderId??(owner.orderId=++this.next),
      machine:m?.spec?.label||m?.kind||'',type,detail};
    this.events.push(e);
    if(this.events.length>256)this.events.shift();
    return e;
  }
  reserve(owner,m,zone,estimate,conflicts){
    const old=this.bookings.get(m);
    if(old && old.owner!==owner)return false;
    for(const [other,q] of this.bookings){
      if(other!==m && conflicts(zone,q.zone))return false;
    }
    this.bookings.set(m,{owner,zone,until:this.clock+estimate});
    return true;
  }
  clear(owner,m){
    const q=this.bookings.get(m);
    if(q?.owner===owner)this.bookings.delete(m);
  }
  cancel(owner){
    for(const [m,q] of this.bookings)if(q.owner===owner)this.bookings.delete(m);
  }
}
