import {holdText} from './framework/obstruction.js';
import {routeSeconds} from './framework/operators.js';
import {along,heading,distance} from './framework/schedule.js';
import {itinerary,pose,sweep} from './dispatch.js';
import {pullLine} from './trenching.js';
import {sample} from './roadline.js';
import {intersect} from './framework/lanes.js';

export const ORDERS={
  road:{label:'Road',hint:'Drag at least 6 m across clear ground'},
  spring:{label:'Spring',point:true,hint:'Choose a dry spot for the drill rig',tasks:[['driller','Drill a spring']]},
  pit:{label:'Pit',point:true,hint:'Choose the centre of the pit',tasks:[['backhoe','Excavate the pit'],['dumptruck','Haul spoil']]},
  ditch:{label:'Pit + ditch',hint:'Drag a straight ditch from the pit, 6–24 m',tasks:[['backhoe','Excavate the pit'],['dumptruck','Haul spoil'],['trencher','Cut the outlet']]}
};

export function projectPicker(job){
  const el=document.createElement('div');el.id='crew-orders';
  el.setAttribute('role','group');el.setAttribute('aria-label','Site manager projects');
  el.hidden=true;
  const css=document.createElement('style');
  css.textContent=`
    #crew-orders{position:fixed;left:50%;top:clamp(54px,9svh,78px);transform:translateX(-50%);max-width:96vw;
      z-index:8;filter:drop-shadow(0 3px 5px #0004);background:#29251d;color:#f9efdb;border-radius:15px;padding:5px;text-align:center}
    #crew-orders:not([hidden]){display:grid;grid-template-columns:repeat(4,auto);gap:3px}
    #crew-orders button{font:750 clamp(12px,2.7vw,15px) system-ui;color:inherit;background:#484137;
      border:none;min-height:38px;border-radius:10px;padding:4px clamp(7px,2vw,16px);white-space:nowrap;cursor:pointer}
    #crew-orders button[aria-pressed=true]{background:#ffc644;color:#322713}
    #crew-orders output{grid-column:1 / -1;font:600 13px/1.3 system-ui;padding:3px 4px}
    #road-project{box-sizing:border-box;max-width:min(92vw,640px)!important}
    #road-project:not([hidden]){display:grid;grid-template-columns:1fr auto auto;align-items:center}
    #road-project progress{grid-column:1/-1}
    #road-project button{min-height:34px;cursor:pointer}
    @media(max-width:920px){
      body:has(#crew-orders:not([hidden]),#road-project:not([hidden])) :is(.order-log,.order-bubble){top:calc(env(safe-area-inset-top,0px) + 166px)!important}
      #road-project{font-size:13px!important;line-height:1.3!important;padding:7px 9px!important}
    }
    @media(max-height:520px){
      #crew-orders{top:3px}#crew-orders button{min-height:32px}
      body:has(#crew-orders:not([hidden]),#road-project:not([hidden])) .order-log:not(.history){display:none}
    }
  `;
  document.head.appendChild(css);
  const hint=document.createElement('output');
  const buttons=[];
  function choose(type){
    job.selected=type;
    for(const b of buttons)b.setAttribute('aria-pressed',String(b.value===type));
    hint.textContent=ORDERS[type].hint;
    clearTimeout(job.hide);job.panel.hidden=true;job.last='';
  }
  for(const [type,{label}] of Object.entries(ORDERS)){
    const b=document.createElement('button');b.type='button';b.value=type;
    b.textContent=label;b.onclick=()=>choose(type);
    buttons.push(b);el.appendChild(b);
  }
  el.appendChild(hint);document.body.appendChild(el);
  choose('road');
  return {show(on){job.picking=on;el.hidden=!on||!!job.active;},el,hint};
}

export function fieldLayout(type,points){
  const a=points[0],b=points.at(-1);
  if(!a)return null;
  const centre={x:a.x,z:a.z};
  if(type==='ditch'){
    const length=distance(a,b);
    if(length<5.9||length>24.1||!Number.isFinite(length))return null;
    const h=heading(a,b);
    if(points.some(q=>Math.abs((q.x-a.x)*Math.cos(h)-(q.z-a.z)*Math.sin(h))>.65))return null;
    return {type,centre,pts:sample([a,b],.2),end:{x:b.x,z:b.z},h};
  }
  return {type,centre,pts:sample([along(a,0,-1.6),along(a,0,1.6)],.2),h:0};
}

function* fieldTrip(job,m,poses){
  const field=job.field,home=pose(m),p=field.centre;
  const plant=m.kind==='trencher',pit=m.kind==='backhoe';
  const pull=plant && pullLine(p,field.end);
  const face=field.end?field.h+Math.PI:heading(home,p)+(pit?Math.PI:0);
  const offsets=plant?[0]:[0,Math.PI/2,-Math.PI/2,Math.PI,.785,-.785,2.356,-2.356];
  const reach=pit?m.workProfile().digStandOff:plant?pull.reach:m.workProfile().reach;
  for(const offset of offsets){
    const h=plant?pull.heading:face+offset;
    const entry=plant?{...pull.approach,h}:along(p,h,pit?reach:-reach);
    const exit=plant?{...pull.finish,h}:entry;
    const s=job.s;
    if(![entry,exit].every(q=>s.inside(q.x,q.z,1.9)&&s.sample(s.w,q.x,q.z)<.1))continue;
    if(distance(job.manager.post,entry)<4.2||distance(job.manager.post,exit)<4.2)continue;
    const path=plant?[{d:-distance(entry,exit),k:0}]:[];
    const work=plant?yield* itinerary(m,entry,exit,poses,path):[];
    if(!work)continue;
    const approach=yield* itinerary(m,home,entry,poses);
    if(!approach)continue;
    const leave=yield* itinerary(m,exit,home,poses);
    if(!leave)continue;
    const seconds=routeSeconds(m,approach)+routeSeconds(m,work,1.68)+routeSeconds(m,leave);
    const marks=pit?[0,-.86,.86,-.43,.43,0].map(side=>({...along(p,h,0,side),dir:[Math.sin(h),Math.cos(h)]})):
      [plant?{...p,to:field.end}:{...p}];
    for(const mark of marks)mark.y=s.heightAt(mark.x,mark.z);
    return {home,entry,exit,approach,work,leave,seconds,marks};
  }
  return null;
}

export function* surveyField(job){
  const poses=new Map([[job.boss,job.manager.post]]);
  const schedule=[];
  let start=0;
  for(const [kind,label] of job.tasks){
    if(kind==='dumptruck'){
      const haul=job.plans.get(kind)??(yield* planSpoil(job,poses));
      if(!haul)return 'Leave a clear loading bay beside the pit and space to tip';
      job.plans.set(kind,haul);
    }
    const m=job.crew.get(kind)??job.candidates(kind)[0];
    if(!m)return 'Need an idle '+kind;
    const trip=job.plans.get(kind)??(yield* fieldTrip(job,m,poses));
    if(!trip)return 'No safe approach for '+m.spec.label+' · allow space at both ends';
    if(m.assignedTo!==job&&!job.mind.reserve(job,m))return 'Crew became busy · try again';
    job.crew.set(kind,m);job.plans.set(kind,trip);
    const row={label,kind,who:m.spec.label,start,seconds:trip.seconds};
    schedule.push(row);start+=row.seconds;
    yield;
  }
  job.schedule=schedule;
  return true;
}

export function beginField(job){
  const m=job.m,trip=job.plans.get(m.kind),mark=trip.marks[job.i];
  const space=sweep(m,pose(m),trip.work);
  if(!job.mind.board.reserve(job,m,space,trip.seconds,intersect))return false;
  // Run the ordinary drill, articulated hoe or chain. Their cutting edges
  // are the only writers of material, spoil and spring pressure.
  m.drive=null;m.v=m.turn=0;m.state='ready';m.quiet=false;
  const order={...mark,order:true,managed:true};
  if(m.kind==='trencher')order.priorVolume=job.field.chain?.volume??0;
  if(m.kind==='backhoe'){
    m.managedTruck=job.crew.get('dumptruck');
    m.managedTruck.state='ready';
    order.spoilSide=job.field.spoilSide??1;
    order.cycle=job.field.cycle??={completed:0,cut:0,carrying:false};
  }
  if(m.kind==='dumptruck')job.field.hauled??=m.load*job.s.dx**2;
  m.startOrder(order);
  if(m.kind==='trencher'&&m.steps[0]?.k==='drive')m.steps.shift();
  job.mode='operate';job.timer=0;job.status();
  return true;
}

export function stepField(job,dt,time){
  const m=job.m,trip=job.plans.get(m.kind),p=job.field.centre;
  m.update(dt,time);
  if(m.target||m.steps.length||m.orders.length){
    if(m.blockT>1.25)job.tell(holdText(m)+' · '+m.spec.label,job.stage);
    return 'busy';
  }
  if(m.kind==='driller'){
    const source=job.s.userSprings.find(q=>distance(q,p)<.55);
    if(!source)return 'Bit could not open the spring';
    if(!source.released){
      if(job.timer<9)return 'busy';
      return 'Well drilled · water head too low to flow';
    }
  }else if(m.kind==='dumptruck'){
    if(!(job.field.hauled>0))return 'Truck did not receive any spoil';
    if(m.load>.001)return 'Truck kept the load · check the discharge area';
  }else if(m.kind==='trencher'){
    if(!(m.volume>0)||distance(m.root.position,trip.exit)>.42)return 'Ditch incomplete · check the cutting line';
  }else{
    if(m.incoming>1e-5 || m.managedTruck?.incoming>1e-5){
      if(job.timer>52)return 'Bucket transfer interrupted · check access';
      return 'busy';
    }
    job.field.cut=(job.field.cut||0)+(job.field.cycle?.cut||0);
    delete job.field.cycle;
    if(job.i===trip.marks.length-1)m.managedTruck=null;
    if(job.i===trip.marks.length-1&&!(job.field.cut>0))return 'No soil removed · check for hard ground';
  }
  job.i++;
  if(job.i<trip.marks.length)return 'next';
  return 'done';
}

// The hoe and the bed need to fit together. Check travel to the loading
// pose, room for the hoe to pull clear, the loaded haul and the empty exit.
function* planSpoil(job,poses){
  const hoe=job.crew.get('backhoe'),dig=job.plans.get('backhoe'),p=dig.entry;
  const trucks=job.candidates('dumptruck').filter(m=>!m.trailer && !m.load)
    .sort((a,b)=>distance(p,a.root.position)-distance(p,b.root.position));
  const waiting=new Map(poses);waiting.set(hoe,p);
  for(const m of trucks){
    const home=pose(m);
    for(const side of [-1,1])for(const ahead of [1,-1]){
      const h=p.h+(ahead<0?Math.PI:0);
      const centre=along(p,p.h,-2.35,side*2.85);
      const bay=along(centre,h,-m.spec.bed[2]);
      if(!job.s.inside(bay.x,bay.z,2.5)||distance(bay,job.manager.post)<4.8)continue;
      const empty=yield* itinerary(m,home,bay,waiting);
      if(!empty)continue;
      const next=new Map(poses);next.set(m,bay);
      const pullout=yield* itinerary(hoe,p,dig.home,next);
      if(!pullout)continue;
      for(const d of [10,8,13]){
        const entry=along(bay,h,d);
        const tip=along(entry,h,-(m.spec.tipReach??2.75));
        if(!job.s.inside(entry.x,entry.z,2.6)||distance(tip,job.manager.post)<5 ||
          job.pts.some(q=>distance(q,tip)<4.7)||job.s.sample(job.s.w,tip.x,tip.z)>.04||
          !job.mind.clearStep(null,tip.x,tip.z,2))continue;
        const approach=yield* itinerary(m,bay,entry,poses,[{d,k:0}]);
        if(!approach)continue;
        const leave=yield* itinerary(m,entry,home,poses);
        if(!leave)continue;
        if(!job.mind.reserve(job,m))break;
        job.crew.set('dumptruck',m);job.field.spoilSide=-side;
        job.field.stock=tip;job.field.bay=bay;
        dig.leave=pullout;
        const seconds=routeSeconds(m,empty)+routeSeconds(m,approach)+routeSeconds(m,leave);
        return {home,bay,empty,entry,exit:entry,approach,work:[],leave,marks:[tip],seconds};
      }
      yield;
    }
  }
  return null;
}
