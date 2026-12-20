// Yard-speed operator practice. Geometry and absolute speeds belong to
// the vehicle spec. These preferences are game tunings, not OEM ratings.
// Select by chassis variant before kind (two end dumps share 'dumptruck').
import {motionProfiles} from './vehicle-profiles.js';

function practice(steering,job,reverse,corner,brake,retreat=0,halfGauge=0){
  return Object.freeze({steering,job,reverse,corner,brake,retreat,halfGauge});
}
function articulated({backing},job){
  return practice('fifth-wheel',job,backing.ratio,1/1.21,backing.launch*1.55);
}
const front=(job,reverse,corner,brake)=>practice('front',job,reverse,corner,brake);
const tracks=(job,reverse,retreat,gauge)=>practice('tracks',job,reverse,1,1.2,retreat,gauge);
export const operators=Object.freeze({
  'cabover':articulated(motionProfiles.cabover,'deck'),
  'longnose':articulated(motionProfiles.longnose,'deck'),
  'end-dump-tandem':articulated(motionProfiles.tandem,'tip'),
  'end-dump-tridem':articulated(motionProfiles.tridem,'tip'),
  dumptruck:front('tip',.74,.82,1.6),
  flatbed:front('deck',.71,.80,1.45),
  logtruck:front('logs',.68,.76,1.3),
  watertruck:front('spray',.74,.79,1.35),
  mixer:front('pour',.68,.74,1.23),
  snowplow:front('plow',.77,.80,1.42),
  pickup:front('survey',.77,.89,2.2),
  backhoe:front('rear-dig',.79,.79,1.45),
  grader:front('grade',.78,.77,1.25),
  loader:practice('hinge','shuttle',.91,.76,1.55),
  mobilecrane:practice('all-wheel','lift',.57,.66,.88),
  roller:practice('drum','compact',.96,.80,1.26),
  padfoot:practice('drum','compact',.92,.78,1.18),
  reclaimer:practice('all-wheel','mill',.72,.73,1.05),
  spreader:practice('all-wheel','spread',.68,.76,1.15),
  strata:practice('hover','pave',.68,.75,1.15),
  bramble:practice('walking','plant',.80,.80,1.36),
  skidsteer:practice('skid','shuttle',.88,1,1.7,5.5,.62),
  bulldozer:tracks('push',.96,5.5,motionProfiles.bulldozer.halfGauge),
  excavator:tracks('dig',.87,6,.95),
  feller:tracks('fell',.76,3.6,.64),
  driller:tracks('drill',.72,3.2,.62),
  rockbreaker:tracks('break',.82,3.7,.60),
  trencher:tracks('trench',.88,4.5,.62),
  crane:practice('stationary','lift',0,0,0)
});

export function operatorFor(m){
  return operators[m.spec?.motion?.id]||operators[m.kind||m.spec?.kind]||null;
}

export function burden(m){
  // Use actual payload fraction including riders, tools and loose cargo.
  const p=m.forces?.payload??0;
  const fill=m.tankCapacity>0?(m.tank||0)/m.tankCapacity:0;
  const surge=fill>0&&fill<1?4*fill*(1-fill):0;
  return Math.min(1,Math.max(0,p*2.4,surge,.65*fill,
    (m.held||m.deckRider||m.cargo?.length) ? .70 : 0));
}

// Maximum ground speed on the current arc. An operator brakes for a bend
// while still travelling straight. Arc lengths are measured at the pivot.
export function arcSpeed(op,spec,dir,k,load){
  const bend=Math.min(1,Math.abs(k)*(spec.turnR||0));
  const gear=dir<0?op.reverse:1;
  return spec.speed*gear*(1-bend*(1-op.corner+.16*load));
}
export function plannedSpeed(m,s,runLeft){
  const op=m.operator,route=s.route,step=route[s.ri],dir=Math.sign(step.d);
  const load=burden(m),spec=m.spec,brake=Math.max(.32,Math.min(m.forces?.brake??Infinity,op.brake*(1-.28*load)));
  let v=arcSpeed(op,spec,dir,step.k,load);
  let distance=Math.abs(step.d)-s.rd;
  for(let j=s.ri+1;j<route.length&&2*brake*distance<v*v;j++){
    const next=route[j];
    if(Math.sign(next.d)!==dir)break;
    const corner=arcSpeed(op,spec,dir,next.k,load);
    v=Math.min(v,Math.sqrt(corner*corner+2*brake*Math.max(0,distance)));
    distance+=Math.abs(next.d);
  }
  return Math.min(v,Math.sqrt(2*brake*Math.max(0,runLeft)));
}

// Limit belt travel by the outside belt, which moves faster on a bend.
// A pivot command may counter-rotate. Never turn a wheel chassis in place.
export function trackScale(op,spec,d,turn,dt,load){
  const outside=Math.abs(d)+op.halfGauge*Math.abs(turn);
  const limit=(1-load*.13)*dt*Math.max(spec.speed,spec.turnRate*op.halfGauge)*(d<0?op.reverse:1);
  return Math.min(1,limit/Math.max(1e-9,outside),dt*spec.turnRate*(1-.28*load)/Math.max(1e-9,Math.abs(turn)));
}

// Pick the lower-time heading once per leg, including the turn to work.
// Deliberate cutting direction always wins. Reverse is a short retreat.
export function travelGear(op,spec,distance,angle,finalTurn,load){
  if(!op?.retreat||distance>op.retreat*(1-.2*load))return 1;
  const rate=spec.turnRate*(1-.28*load);
  const go=(angle+Math.abs(finalTurn??0))/rate;
  const reverse=(Math.PI-angle+(finalTurn==null?0:Math.PI-Math.abs(finalTurn)))/rate+
    distance/spec.speed*(1/op.reverse-1)+.28;
  return reverse<go?-1:1;
}

// Steering about a common instantaneous centre, in either gear.
// The wheel on the inside must turn farther than the outside wheel.
export function wheelAngle(k,x,z,pivot=0){
  return Math.atan2((z-pivot)*k,1-x*k);
}
export function steerFront(m,dt){
  const k=m.v && Number.isFinite(m.kappa)?m.kappa:0;
  const pivot=m.spec.pivot||0;
  m.steerVis+=(k-m.steerVis)*Math.min(1,dt*9);
  for(const hub of [m.wFL,m.wFR])hub.rotation.y=wheelAngle(m.steerVis,hub.position.x,hub.position.z,pivot);
}

// Apply the traffic limit to cruise distance, never recursively to the
// previous tick's reduced launch speed. A hard stop always wins.
export function trafficScale(fraction,step,cruise){
  return cruise>0 && Math.abs(step)>1e-12 ? Math.min(1,fraction*cruise/Math.abs(step)) : fraction;
}

// Forecast time to compare complete approach + work + departure options.
// Speed limits propagate backwards through upcoming bends to the next
// stop. Then integrate a launch, cruise and brake profile forwards.
// A reservation is always released by actual clearance, never by the ETA.
export function routeSeconds(m,route,workLimit=Infinity){
  if(!route.length)return 0;
  const S=m.spec,op=m.operator||operatorFor(m);
  if(!op)return route.reduce((s,q)=>s+Math.abs(q.d)/Math.max(.2,S.speed),0);
  if(op.steering==='stationary')return Infinity;
  const load=burden(m),trailer=op.steering==='fifth-wheel';
  const brake=Math.max(.32,Math.min(m.forces?.brake??Infinity,op.brake*(1-.28*load)));
  const accel=trailer?S.backing.launch/(1+.1*(m.trailer?.weight||0)):Math.min(1.9,op.brake)*(1-.22*load);
  const max=new Float64Array(route.length),bound=new Float64Array(route.length+1);
  let seconds=0;
  for(let i=route.length-1;i>=0;i--){
    const a=route[i],before=route[i-1],k=a.k||0;
    const shift=before&&a.d*before.d<0;
    const steer=trailer?Math.abs(k-(before?.k||0)):0;
    let speed=arcSpeed(op,S,a.d,k,load);
    if(trailer)speed/=1+.26*Math.abs(a.bend||0)+.095*(m.trailer?.weight||0);
    if(op.halfGauge)speed/=1+op.halfGauge*Math.abs(k);
    max[i]=Math.min(workLimit,speed);
    if(shift||steer>.012||!i){
      seconds+=Math.max(shift?(S.backing?.shift??(op.job==='shuttle'?.21:.38)):0,steer>.012?steer/S.backing.slew:0);
    }else bound[i]=Math.min(max[i],Math.sqrt(bound[i+1]**2+2*brake*Math.abs(a.d)));
  }
  let v=0;
  for(let i=0;i<route.length;i++){
    const length=Math.abs(route[i].d),cap=max[i];
    const end=Math.min(bound[i+1],cap,Math.sqrt(v*v+2*accel*length));
    const peak=Math.min(cap,Math.sqrt((2*accel*brake*length+brake*v*v+accel*end*end)/(brake+accel)));
    const cruise=length-(peak*peak-v*v)/(2*accel)-(peak*peak-end*end)/(2*brake);
    seconds+=(peak-v)/accel+(peak-end)/brake+Math.max(0,cruise)/Math.max(.05,peak);
    v=end;
  }
  return seconds;
}
