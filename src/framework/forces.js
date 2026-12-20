import {motionProfiles} from './vehicle-profiles.js';
import {inventory,loadCentre} from './cargo.js';
import {GROUND} from '../materials.js';
// Game chassis masses in kg, distinct from Heft's dimensionless suspension
// tuning. Design ratings are for Excavate machines only.
export const tare={
  skidsteer:3100,pickup:2300,loader:7900,backhoe:8550,excavator:13500,
  trencher:4800,bulldozer:motionProfiles.bulldozer.tareKg,grader:15400,dumptruck:8400,mixer:12500,
  watertruck:9200,roller:8300,padfoot:10400,driller:11900,rockbreaker:12400,
  reclaimer:18800,bramble:5600,logtruck:12600,feller:15100,snowplow:9300,
  flatbed:6900,mobilecrane:58500,crane:97000,cabover:motionProfiles.cabover.tareKg,longnose:motionProfiles.longnose.tareKg
};
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
export function emptyKg(m){
  if(m.spec?.motion)return m.spec.motion.tareKg;
  return m.spec?.tipper?(m.capacity>500?motionProfiles.tridem:motionProfiles.tandem).tareKg:tare[m.kind]||8000;
}
export function cargoKg(m){
  return inventory(m,GROUND).kg+(m.tank||0)*(m.sand?.dx||1/6)**2*1000+
    (m.logs?.length||0)*840+(m.cargo?.length||0)*610+(m.hopperKg||0);
}
export function grossKg(m){
  let kg=emptyKg(m)+cargoKg(m);
  for(const rider of m.transport?.riders||[])kg+=emptyKg(rider)+cargoKg(rider);
  if(m.deckRider)kg+=emptyKg(m.deckRider)+cargoKg(m.deckRider);
  return kg;
}
export function reactions(kg,frontShare,side,out={}){
  const f=clamp(frontShare,.06,.94),r=1-f,left=clamp(.5-side,.06,.94);
  out.front=kg*f;out.rear=kg*r;
  out.fl=out.front*left;out.fr=out.front-out.fl;
  out.rl=out.rear*left;out.rr=out.rear-out.rl;
  return out;
}
export function forceState(m,dt,grade=0){
  const q=m.forces??={},p=m.root.position,s=m.sand,H=m.heft;
  const box=m.halfSize||m.spec?.halfSize,hw=box?.x||1,hz=box?.z||1.7;
  const kg=grossKg(m),payload=1-emptyKg(m)/kg;
  const c=loadCentre(m,GROUND),speed=(m.v||0)/Math.max(dt,.001);
  const yaw=(m.turn||0)/Math.max(dt,.001),roll=m.ride?.gr??m.roll??0;
  const accel=clamp((speed-(q.prev??speed))/Math.max(dt,.001),-4,3);
  q.prev=speed;q.kg=kg;q.payload=payload;q.grade=grade;
  q.accel=(q.accel||0)*.8+.2*accel;
  const high=1+Math.min(1.8,(m.tilt||0)*payload*3)+Math.max(0,c.y)*payload;
  const bias=m.kind==='loader'||m.kind==='skidsteer'?.34:m.kind==='excavator'?.16:-.25;
  q.side=(c.x*payload+high*(Math.sin(roll)+speed*yaw/9.81))/(2*hw);
  const front=.51+payload*(bias+c.z/(2*hz))-high*(grade+q.accel/9.81)/(2*hz);
  reactions(kg,front,q.side,q);
  // Four samples at footprint extremes, plus the independent trailer bogie.
  // Reuse the contact patch for a short run along the same soil.
  const a=m.heading||0,fx=Math.sin(a),fz=Math.cos(a);
  if(q.x==null || Math.hypot(p.x-q.x,p.z-q.z)>.16 || Math.abs(q.a-a)>.04 || (q.age+=dt)>.19){
    q.age=0;q.x=p.x;q.z=p.z;q.a=a;
    let mu=0,firm=0,least=1,weight=0;
    for(let i=0;i<(m.tow?6:4);i++){
      const rear=i>=2,bogie=i>=4,side=i%2?1:-1;
      const d=hz*(rear?-.62:.62),x=bogie?m.tow.x+side*hw*Math.cos(m.towAngle):p.x+fx*d+side*hw*.76*fz;
      const z=bogie?m.tow.z-side*hw*Math.sin(m.towAngle):p.z+fz*d-side*hw*.76*fx;
      const f=s.groundFeel(x,z),support=clamp(f.firm??.5,.04,1);
      const load=bogie?q.rear*.44:[q.fl,q.fr,q.rl,q.rr][i];
      mu+=load*(f.grip??.7);firm+=load*support;weight+=load;least=Math.min(least,support);
    }
    q.mu=clamp(mu/weight,.11,1);q.firm=firm/weight;q.weakest=least;
  }
  q.pressure=clamp((H?.press||1)*Math.max(q.fl,q.fr,q.rl,q.rr)*4/kg,.3,3.5);
  const demand=Math.max(0,grade)+Math.max(0,q.accel)/9.81+.07*(1-q.firm)*q.pressure;
  const grip=Math.max(.08,q.mu*(H?.track?1.26:1));
  const slip=clamp((demand/grip-.5)*1.45,0,1);
  q.slip=(q.slip||0)+Math.min(1,dt*6)*(slip-(q.slip||0));
  q.brake=Math.max(.42,Math.min(4.2,grip*7.1)*(1-.38*payload)+grade*6);
  q.stop=speed*speed/(2*q.brake)+Math.abs(speed)*.18;
  q.lug=clamp(demand*(1+payload)*1.3+q.slip*.46,0,1);
  const unstable=Math.abs(q.side)>.31 || front<.12 || q.weakest<.13 && payload>.35;
  q.slow=clamp((1-.46*q.slip)*(1-.29*payload*Math.max(0,1-q.firm))*
    (unstable?.38:1)/(1+Math.max(0,-grade)*payload*2),.25,1);
  q.rut=clamp(q.pressure*(1+q.slip*.9)*(H?.track?.62:1),.38,2.4);
  if(unstable && payload>.12)warn(m,'Unbalanced load · crawl to firmer, level ground');
  return q;
}
export function warn(m,msg){
  if(!m)return;
  const now=m.sand?.frame||0;
  if(m.caution===msg && Math.abs(now-(m.cautionAt||0))<270)return;
  m.caution=msg;m.cautionAt=now;m.fleet?.tell?.(msg,m);
}
export function tipFailure(m){
  if(!(m.load>0))return '';
  const body=m.tow||m.root.position,yaw=m.towAngle??m.heading,s=m.sand;
  const co=Math.cos(yaw),si=Math.sin(yaw);
  let low=Infinity,high=-Infinity,weak=1,wet=0,cross=0;
  for(const z of [-1.15,1.15]){
    let first;
    for(const x of [-.93,.93]){
      const X=body.x+co*x+si*z,Z=body.z-si*x+co*z,y=s.heightAt(X,Z);
      low=Math.min(low,y);high=Math.max(high,y);
      if(first!=null)cross=Math.max(cross,Math.abs(y-first));
      first=y;weak=Math.min(weak,s.groundFeel(X,Z).firm);
      wet=Math.max(wet,s.sample(s.w,X,Z));
    }
  }
  const c=loadCentre(m,GROUND),f=cargoKg(m)/grossKg(m);
  if(weak<.14 || wet>.23)return 'Bed held down · move off soft or flooded ground';
  if(high-low>.84 || cross+Math.abs(c.x)*f>.36)return 'Bed held down · move to a level spot';
  if(m.tow && Math.cos(yaw-m.heading)<.93)return 'Bed held down · straighten the trailer';
  return '';
}
