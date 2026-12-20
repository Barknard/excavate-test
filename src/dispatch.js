import {holdText} from './framework/obstruction.js';
import {routeSeconds} from './framework/operators.js';
import {angle,along,distance,heading,toolCourse} from './framework/schedule.js';
import {routeSearch,advance} from './nav.js';
import {feet,askAside} from './contact.js';
import {forceState} from './framework/forces.js';
import {intersect,dockLane} from './framework/lanes.js';

export const pose=m=>({x:m.root.position.x,z:m.root.position.z,h:m.heading,tail:m.towAngle});
export const matches=(m,p,tol=.13)=>distance(m.root.position,p)<tol && Math.abs(angle(p.h-m.heading))<.05 &&
  (!m.trailer || Math.abs(angle(m.towAngle-(p.tail??p.h)))<.05);
function destination(m,to){
  if(!m.trailer)return {x:to.x,z:to.z,face:to.h,tol:.065,parking:true};
  const reach=m.trailer.tail-m.spec.pivot;
  return {rear:{...along(to,to.h,-reach),reach,cab:{x:to.x,z:to.z},face:to.h,through:true},tol:.15};
}
export function* itinerary(m,from,to,poses,path=null){
  if(!path && distance(from,to)<.04 && Math.abs(angle(from.h-to.h))<.025 &&
    (!m.trailer || Math.abs(angle((from.tail??from.h)-(to.tail??to.h)))<.025))return [];
  const s=m.sand,lim=(s.bound??s.size/2)-2;
  // The Preserve's 64 m editable tile is only a fraction of the driveable
  // map. Several depot bays are outside it even at the initial camera pose.
  if(Math.max(Math.abs(to.x),Math.abs(to.z))>lim)return null;
  const start=m.trailer?{...from,tail:from.tail??from.h}:from;
  const result=yield* routeSearch(m,destination(m,to),{lim,from:start,poses,path,sliceMs:.85,maxExp:m.trailer?2000:2900});
  if(!result?.found)return null;
  // A work tool may only operate from the final verified pose.
  const end=result.at(-1);
  if(!end || distance(end,to)>.15 || Math.abs(angle(end.h-to.h))>.055 ||
    m.trailer && Math.abs(angle(end.h-end.bend-(to.tail??to.h)))>.05)return null;
  return result;
}
export function sweep(m,from,route){
  if(m.trailer)return dockLane(m,route,from);
  const discs=feet(m),points=[];
  let {x,z,h}=from;
  const mark=()=>{
    const s=Math.sin(h),c=Math.cos(h);
    for(const [forward,r,side] of discs)points.push({x:x+forward*s+side*c,z:z+forward*c-side*s,r:r+.16});
  };
  mark();
  for(const mv of route){
    const n=Math.ceil(Math.abs(mv.d)/.55);
    for(let i=0;i<n;i++){
      [x,z,h]=advance(x,z,h,mv.d/n,mv.k,m.spec.pivot||0,3);
      mark();
    }
  }
  return points;
}
export function* managerTrip(m,pts,sideDistance=6.2){
  const home=pose(m),h=heading(pts[0],pts[1]),centre=pts[pts.length>>1];
  const spots=[];
  for(const side of [-1,1])for(const place of [centre,pts[0],pts.at(-1)]){
    const q=along(place,h,0,side*sideDistance);
    q.h=angle(h+(side>0?Math.PI:0));
    if(!pts.some(p=>distance(p,q)<5.4))spots.push(q);
  }
  spots.sort((a,b)=>distance(a,home)-distance(b,home));
  for(const post of spots){
    const approach=yield* itinerary(m,home,post);
    if(!approach)continue;
    const exit=yield* itinerary(m,post,home);
    if(exit)return {home,post,approach,exit};
    yield;
  }
  return null;
}
export function* roadTrip(m,pts,poses,volume){
  const home=pose(m),profile=m.fleet.mind.profile(m);
  const tool=m.kind==='dumptruck'?-(m.spec.tipReach??2.75):m.kind==='grader'?(profile.work?.bladeAhead??.45):.95;
  const course=toolCourse(pts,tool,m.spec.pivot||0,m.spec.turnR,!!m.trailer);
  if(!course)return null;
  const {entry,exit}=course;
  const work=yield* itinerary(m,entry,exit,poses,course.path);
  if(!work)return null;
  const approach=yield* itinerary(m,home,entry,poses);
  if(!approach)return null;
  yield;
  const leave=yield* itinerary(m,exit,home,poses);
  if(!leave)return null;
  const seconds=routeSeconds(m,approach)+routeSeconds(m,work,1.68)+routeSeconds(m,leave);
  const trips=volume?volume.reduce((n,v)=>n+Math.ceil(v/Math.max(m.capacity,1)),0):1;
  return {home,entry,exit,tool,approach,work,leave,seconds,score:seconds*trips};
}

export function startLeg(job,m,route,to,phase){
  if(!route)return null;
  const speed=m.spec.speed,step={t:0,x:to.x,z:to.z,parking:true,face:to.h,routeTries:1,phase,managed:true};
  const points=sweep(m,pose(m),route);
  if(!job.mind.board.reserve(job,m,points,routeSeconds(m,route),intersect))return null;
  if(route.length)m.takeRoute(step,route,speed);
  else {step.arrived=true;step.ri=0;step.rd=0;step.route=[];}
  m.state='driving';m.quiet=false;m.lights=1;m.voice?.start();m.drive=step;m.blockT=0;m.blocker=m.waitFor=null;m.holdReason='';
  return step;
}
export function rest(m){
  m.drive=null;m.v=m.turn=m.kappa=m.work=0;m.reversing=false;m._spd=0;
  m.voice?.setWork(0);m.voice?.stop();m.state='asleep';m.idle=0;m.parked=false;
  if(m.kind==='grader')m.bladeT=1;
  if(m.kind==='dumptruck')m.tilt=0;
  m.animate(.016,0);m.root.userData.drawn=0;
}
export function advanceLeg(job,m,leg,dt,time,work=false,station=false){
  const dest={x:leg.x,z:leg.z,h:leg.face};
  if(leg.arrived)return matches(m,dest,.16)?'arrived':'repair';
  if(!leg.route || leg.done)return 'repair';
  const mv=leg.route[leg.ri];
  if(!mv)return matches(m,dest,.16)?'arrived':'repair';
  const pos=m.root.position;
  const x=pos.x,z=pos.z;
  m.dt=dt;m.drive=leg;m._trafF=-1;
  leg.t+=dt;
  const forces=forceState(m,dt,-Math.sin(m.ride?.gp||0));
  m.v=0;m.turn=0;m.grip=Math.max(.35,1-forces.slip*.65);
  const speed=forces.slow*Math.min(m.spec.speed,work?1.68:3.4);
  // In a work pass the tool triggers one station per interval. The
  // controller still consumes true axle distance and enforces contact.
  if(station){
    const d=Math.min(mv.d-leg.rd,dt*speed);
    const moved=m.moveBy(d,d*mv.k,leg);
    if(moved)leg.rd+=Math.abs(m.axleTravel);
    if(leg.rd>=mv.d-1e-4){leg.ri++;leg.rd=0;}
  }else m.followRoute(dt,leg,speed);
  const moved=Math.hypot(pos.x-x,pos.z-z);
  if(moved>1e-5){
    if(leg.hold){leg.hold='';job.status?.();}
    leg.stuck=0;
  }
  else if(leg.t>=(leg.shiftUntil||0))leg.stuck=(leg.stuck||0)+dt;
  if(leg.stuck>.6 && m.blocker && !m.blocker.prop && !m.blocker.fixed && !(leg.nextAsk>leg.t)){
    askAside(m,m.blocker);leg.nextAsk=leg.t+2;
  }
  m.work=work?.86:.23;m.placeOnGround(.6);m.align?.(dt);
  if(m.kind==='grader')m.bladeT=work?0:1;
  if(m.kind==='dumptruck')m.tilt=Math.max(0,Math.min(.64,m.tilt+(work?dt:-dt)));
  m.animate(dt,time);m.voice?.setWork(m.work);
  if(leg.stuck>1)leg.hold=holdText(m);
  if(leg.stuck>5 || !leg.route || !station && m.blocker?.prop && leg.stuck>1.7)return 'repair';
  return leg.stuck>1?'held':'moving';
}
