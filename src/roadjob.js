import {obstacleName,workObstruction,holdText} from './framework/obstruction.js';
import {discharge} from './framework/cargo.js';
import {ORDERS,projectPicker,fieldLayout,surveyField,beginField,stepField} from './fieldorders.js';
import {WorkZone} from './workzone.js';
import {along,heading} from './framework/schedule.js';
import {pose,matches,itinerary,managerTrip,roadTrip,sweep,startLeg,advanceLeg,rest} from './dispatch.js';
import {KIND,GROUND} from './materials.js';
import {inBank} from './biomes.js';
import {sample,lengthOf} from './roadline.js';

// Station widths and loose lift depths are game-scale. A station is
// changed only as the assigned tool reaches it. Rollers never paint.
export const passes=[
  ['grader','Grade & crown',6,KIND.soil,0,89],
  ['padfoot','Compact subgrade',5.2,null,0,206],
  ['dumptruck','Spread road base',4.4,KIND.roadbase,.135,65],
  ['roller','Roll base',4.4,null,0,214],
  ['dumptruck','Lay crushed stone',3.6,KIND.crushedstone,.088,74],
  ['roller','Seat aggregate',3.6,null,0,226],
  ['dumptruck','Lay hot mix',2.8,KIND.asphalt,.066,52],
  ['roller','Finish asphalt',2.8,null,0,247]
];
const dist=(p,q)=>Math.hypot(p.x-q.x,p.z-q.z);
export function roadCells(s,p,q){
  const dx=q.x-p.x,dz=q.z-p.z,L=Math.hypot(dx,dz)||1;
  const [cx,cz]=s.toCell(p.x,p.z),r=Math.ceil(3.05/s.dx);
  const cells=[];
  // A narrow transverse strip per station. Deduplication at bends is
  // done per lift. The crossfall sheds water to the exposed shoulders.
  const visited=new Set();
  for(let along=-.13;along<=.13;along+=s.dx*.49)for(let a=-3;a<3;a+=s.dx*.58){
    const i=Math.round(cx+(along*dx+a*dz)/L/s.dx),j=Math.round(cz+(along*dz-a*dx)/L/s.dx);
    if(i<0||i>=s.n||j<0||j>=s.n)continue;
    const k=j*s.n+i;if(visited.has(k))continue;visited.add(k);
    cells.push({k,d:Math.abs(a)});
  }
  return {cells,cx,cz,r};
}
export class RoadJob{
  constructor(sand,fleet,scene){
    this.field=null;
    this.zone=new WorkZone(scene,sand);
    this.s=sand;this.fleet=fleet;this.mind=fleet.mind;
    const panel=this.panel=document.createElement('div');
    panel.id='road-project';
    panel.style.cssText='position:fixed;top:66px;left:50%;transform:translateX(-50%);z-index:7;max-width:88vw;width:max-content;background:#20282cf2;color:#fff6d9;font:600 14px system-ui;padding:9px 14px;border-radius:12px;box-shadow:0 3px 10px #0004;';
    panel.hidden=true;panel.innerHTML='<span></span> <button type="button" aria-label="Stop site project" style="background:#ffcb53;border:0;border-radius:7px;padding:6px 10px;margin-left:8px;color:#272113;font-weight:bold">Stop</button><progress style="display:block;width:100%;height:7px;accent-color:#ffc23d;margin-top:5px" max="8"></progress>';
    panel.querySelector('button').onclick=()=>this.stop();
    this.speed=1;
    const rate=document.createElement('button');
    rate.style.cssText='margin:0 6px;padding:6px 9px;border:0;border-radius:6px;font-weight:bold;';
    rate.type='button';rate.title='Change crew speed';rate.textContent='1×';
    rate.onclick=()=>{this.speed=this.speed===1?3:this.speed===3?6:1;rate.textContent=this.speed+'×';};
    panel.insertBefore(rate,panel.lastChild);this.rate=rate;
    document.body.appendChild(panel);this.picker=projectPicker(this);
  }
  get tasks(){return this.field?ORDERS[this.field.type].tasks:passes;}
  get label(){return this.field?ORDERS[this.field.type].label:'Road';}
  tell(msg,value){
    if(!this.active&&this.picking){this.picker.hint.textContent=msg;return;}
    if(this.last===msg)return;
    this.last=msg;clearTimeout(this.hide);
    const p=this.panel;p.hidden=false;
    p.firstChild.textContent=msg;this.rate.hidden=!this.active;
    p.lastChild.style.display=value==null?'none':'block';
    p.lastChild.value=value??0;
    p.querySelector('button').hidden=!this.active;
    if(!this.active)this.hide=setTimeout(()=>{p.hidden=true;this.last=''},4600);
  }
  start(points,type='road'){
    if(this.active){this.tell('Finish or stop the current site project',this.stage);return false;}
    const s=this.s;
    const fail=msg=>{this.tell(msg);return false;};
    if(!Object.hasOwn(ORDERS,type))return fail('Choose a project');
    this.field=type==='road'?null:fieldLayout(type,points);
    if(type!=='road'&&!this.field)return fail(ORDERS[type].hint);
    const pts=this.field?.pts??sample(points,.2);
    if(type==='spring' && s.userSprings.some(q=>dist(this.field.centre,q)<1.2))return fail('Choose a spot away from an existing spring');
    if(!this.field&&(pts.length<2||lengthOf(pts)<5.9))return fail('Draw at least 6 m of road');
    if(lengthOf(pts)>60.1)return fail('Build in sections of up to 60 m');
    const fleet=this.fleet;
    for(const p of pts){
      if(!s.inside(p.x,p.z,3.3))return fail('Centre the route in the work area first');
      if(inBank(p.x,p.z,3))return fail('Leave clearance around the bins');
      if(s.sample(s.w,p.x,p.z)>.12)return fail('Choose dry ground for the crew');
      if(!this.mind.clearStep(null,p.x,p.z,2.9))return fail('Move equipment clear of the route');
      p.y=s.heightAt(p.x,p.z);
    }
    const obstruction=workObstruction(fleet,pts,type==='road'?3:type==='ditch'?.62:1.25);
    if(obstruction){
      const name=obstacleName(obstruction);
      return fail(name+' in the work area · '+(obstruction.tree?'use the feller buncher or move the project':'clear it or move the project'));
    }
    // Check exactly the same footprint that the grader will touch.
    for(let i=0;i<pts.length;i++){
      const {cells}=roadCells(s,pts[i],pts[i+1]||pts[i-1]);
      for(const {k} of cells)if(s.w[k]>.12)return fail('Drain the route and shoulders before grading');
    }
    const boss=fleet.find(m=>m.kind==='pickup' && this.mind.idle(m));
    if(!boss)return fail('Free the site pickup for the survey');
    for(const kind of new Set(this.tasks.map(p=>p[0]))){
      if(!this.candidates(kind).length)return fail('Need an idle '+kind+' for this project');
    }
    if(!this.mind.claim(this,pts.filter((_,i)=>!(i%5)).map(p=>({x:p.x,z:p.z,r:2.8}))))return fail('Keep the loading lane clear');
    this.mind.reserve(this,boss);this.picker.el.hidden=true;this.panel.lastChild.max=this.tasks.length;
    pts.forEach((p,i)=>{const a=pts.slice(Math.max(0,i-5),i+6);p.grade=a.reduce((t,x)=>t+x.y,0)/a.length;});
    Object.assign(this,{orderId:null,boss,waiting:false,missing:null,pts,crew:new Map([['pickup',boss]]),active:true,
      stage:0,i:0,pass:this.tasks[0],m:boss,centre:pts[pts.length>>1],mode:'survey',seen:new Set(),leg:null,
      timer:0,reverseSite:false,legacy:null,failure:null,resumeAt:null,prepared:null,manager:null,schedule:[],plans:new Map(),repair:null,retry:0,markTime:0});
    this.mind.report(this,'survey',boss,'Check access, shoulders and work clearances');
    this.find=managerTrip(boss,pts);
    this.status();return true;
  }
  candidates(kind){
    return this.fleet.filter(m=>m.kind===kind && (!m.load || kind==='dumptruck' && m.loadK?.[KIND.roadbase]>0) &&
      !m.incoming && this.mind.idle(m));
  }
  *survey(){
    if(this.field)return yield* surveyField(this);
    const roles=['dumptruck','grader','padfoot','roller'];
    const poses=new Map([[this.boss,this.manager.post]]);
    const need=passes.map(()=>0),seen=passes.map(()=>new Set());
    for(let i=0;i<this.pts.length;i++){
      const {cells}=roadCells(this.s,this.pts[i],this.pts[i+1]||this.pts[i-1]);
      for(const {k,d} of cells){
        if(this.s.w[k]>.12)return 'Drain the route and shoulders';
        for(const j of [2,4,6])if(d<=passes[j][2]/2 && !seen[j].has(k)){
          seen[j].add(k);need[j]+=passes[j][4];
        }
      }
      if(i%32===31)yield;
    }
    for(const kind of roles){
      const options=[];
      if(this.plans.has(kind))continue;
      const candidates=(this.crew.has(kind)?[this.crew.get(kind)]:this.candidates(kind)).sort((a,b)=>dist(a.root.position,this.pts[0])-dist(b.root.position,this.pts[0]));
      for(const m of candidates){
        const trip=yield* roadTrip(m,this.pts,poses,kind==='dumptruck'?[need[2],need[4],need[6]]:null);
        if(trip)options.push({m,trip});
        yield;
      }
      options.sort((a,b)=>a.trip.score-b.trip.score);
      const chosen=options.find(q=>q.m.assignedTo===this || this.mind.reserve(this,q.m));
      if(!chosen && !this.reverseSite && !this.legacy){
        for(const [role,m] of this.crew)if(m!==this.boss){
          this.mind.release(this,m);this.crew.delete(role);
        }
        this.reverseSite=true;
        this.pts.reverse();
        this.plans.clear();
        this.mind.report(this,'check',this.boss,'Checking opposite end for '+kind);
        yield;return yield* this.survey();
      }
      if(!chosen)return 'No clear '+kind+' route · allow turning space at both ends';
      this.crew.set(kind,chosen.m);this.plans.set(kind,chosen.trip);
    }
    let start=0;
    this.schedule=passes.map(([kind,label,,,depth],i)=>{
      const m=this.crew.get(kind),trip=this.plans.get(kind);
      const trips=depth?Math.ceil(need[i]/m.capacity):1;
      const row={label,who:m.spec.label,kind,volume:need[i],start,trips,seconds:trip.seconds*trips};
      start+=row.seconds;return row;
    });
    return true;
  }
  snapshot(){
    const data={};
    for(const key of ['stage','pts','i','mode','seen','beganAt','courseWet','retry','speed','missing',
      'waiting','reverseSite','timer','manager','schedule','plans','leg','returnEmpty','dest','legacy','failure','resumeAt','field']){
      if(this[key]!=null)data[key]=this[key];
    }
    if(this.mode==='operate' && this.m.kind==='trencher' && this.m.volume>0){
      data.field={...this.field,chain:{pose:pose(this.m),volume:this.m.volume}};
    }
    const id=m=>this.fleet.indexOf(m);
    data.crew=[...this.crew].map(([role,m])=>[role,id(m)]);
    data.worker=id(this.m);
    if(this.prepared)data.prepared={index:id(this.prepared.m),leg:this.prepared.leg};
    return data;
  }
  restore(data){
    const {crew,worker,prepared,...state}=data;
    this.field=data.field??null;this.panel.lastChild.max=this.tasks.length;this.picker.el.hidden=true;
    this.failure=this.resumeAt=this.find=this.repair=null;this.retry=0;
    const byId=new Map(crew.map(([k,i])=>[k,this.fleet[i]]));
    if(!byId.has('pickup')){
      // Old saves did not send a pickup. Keep station ownership and the
      // actual stock. Obtain a new survey before resuming the old pass.
      this.legacy={stage:data.stage,i:data.i,seen:data.seen,waiting:data.waiting,missing:data.missing};
      const boss=this.fleet.find(m=>m.kind==='pickup');
      byId.set('pickup',boss);
      this.pts=data.pts;this.stage=0;this.i=0;this.mode='survey';this.timer=0;
      this.leg=this.manager=null;this.plans=new Map();this.schedule=[];this.waiting=false;
    }else Object.assign(this,state);
    this.crew=byId;this.boss=byId.get('pickup');this.active=true;
    this.m=this.fleet[worker]||this.boss;this.pass=this.tasks[Math.min(this.tasks.length-1,this.stage)];
    this.centre=this.pts[this.pts.length>>1];this.prepared=prepared?{m:this.fleet[prepared.index],leg:prepared.leg}:null;
    this.mind.claim(this,this.pts.filter((_,i)=>i%5===0).map(q=>({x:q.x,z:q.z,r:2.8})));
    for(const m of byId.values()){
      m.orders.length=0;this.mind.assignments.set(m,this);m.assignedTo=this;
    }
    if(this.manager){
      this.zone.layout(this.pts,this.manager.post,3.58,this.field);
      this.zone.reveal(['home','survey','mark'].includes(this.mode)?0:1);
    }
    if(this.mode==='survey' && !this.schedule.length){
      this.find=this.manager?this.survey():managerTrip(this.boss,this.pts);
    }
    for(const {m,leg} of [this,this.prepared].filter(Boolean)){
      if(!leg?.route)continue;
      const remaining=leg.route.slice(leg.ri);
      if(remaining.length)remaining[0]={...remaining[0],d:remaining[0].d-Math.sign(remaining[0].d)*leg.rd};
      m.drive=leg;m.state='driving';m.voice?.start();
      this.mind.board.bookings.set(m,{owner:this,zone:sweep(m,pose(m),remaining),until:this.mind.board.clock});
    }
    if(this.mode==='operate'){
      const m=this.m;
      if(m.kind==='driller'&&this.s.userSprings.some(q=>dist(q,this.field.centre)<.55&&!q.released)){
        m.steps.length=0;m.target=m.drive=null;m.state='ready';this.timer=0;
        this.status();return;
      }
      m.steps.length=0;m.target=m.drive=null;
      if(m.kind==='backhoe'&&m.load>0){
        this.field.cycle??={cut:0,completed:0};
        this.field.cycle.carrying=true;
      }
      if(m.kind==='trencher'&&this.field.chain){
        const trip=this.plans.get(m.kind);
        const p=this.field.chain.pose;
        if(dist(p,trip.exit)<.42){
          this.mode='return';this.leg=null;this.i=1;
        }else{
          const reach=dist(trip.entry,trip.marks[0]);
          const mark=along(p,p.h,reach);
          trip.entry=p;Object.assign(trip.marks[0],mark);this.mode='approach';this.leg=null;
        }
      }else if(m.kind==='driller'&&this.s.userSprings.some(q=>dist(q,this.field.centre)<.55&&q.released>0)
          ||m.kind==='dumptruck'&&this.field.hauled>0&&m.load<.001){
        this.mode='return';this.leg=null;this.i=1;
      }else{
        this.mode='approach';this.leg=null;
      }
    }
    this.rate.textContent=this.speed+'×';this.status();
  }
  status(){
    if(this.waiting){this.tell('Need '+GROUND[this.missing].name+' · deliver near start or open Bins → Site supplies',this.stage);return;}
    if(this.mode==='survey'||this.mode==='mark'){
      this.tell(this.mode==='mark'?'Site pickup · marking work limits and staging':'Site pickup · surveying · '+this.plans.size+'/'+(this.field?this.tasks.length:4)+' routes checked',0);return;
    }
    if(this.mode==='pack'||this.mode==='home'){this.tell(this.mode==='pack'?'Collecting cones':'Site pickup · returning to depot',this.tasks.length);return;}
    if(this.mode==='loadbay'){this.tell(this.m.spec.label+' · lining up with the backhoe',this.stage);return;}
    const n=this.field?this.plans.get(this.m.kind).marks.length:this.pts.length;
    const progress=this.i/n;
    const action=this.m.kind==='backhoe'?'Cut '+(this.i+1)+' of '+n:this.m.kind==='driller'?'Checking flow':
      this.m.kind==='dumptruck'?'Tipping':'Cutting channel';
    const label=this.mode==='return'?'Clearing lane':this.mode==='approach'?'Approaching':
      this.mode==='operate'?action:Math.floor(100*progress)+'%';
    const next=this.schedule[this.stage+1];
    this.tell((this.stage+1)+'/'+this.tasks.length+' · '+this.pass[1]+' · '+label+(next?' · Next '+next.who:''),this.stage+progress);
  }
  stop(msg){
    if(this.crew)for(const m of this.crew.values()){
      if(m.berth)this.mind.releaseBay(m);
      this.mind.release(this,m);m.managedTruck=null;
      if(this.field && m===this.m && this.mode==='operate'){m.stopNow();continue;}
      rest(m);
    }
    this.mind.lanes.delete(this);this.mind.board.cancel(this);this.zone.clear();
    this.active=false;this.crew=this.m=this.find=this.leg=this.repair=this.prepared=null;
    this.last='';clearTimeout(this.hide);this.panel.hidden=true;
    this.picker.show(this.picking);
    if(msg)this.tell(msg);
    else this.picker.hint.textContent=ORDERS[this.selected].hint;
  }
  next(){
    if(this.stage>=this.tasks.length){
      this.mode='pack';this.timer=0;this.m=this.boss;this.status();return;
    }
    this.pass=this.tasks[this.stage];this.m=this.crew.get(this.pass[0]);
    this.i=0;this.seen=new Set();this.depart();
  }
  depart(){
    this.mode='approach';this.beganAt=this.i;this.returnEmpty=false;
    const m=this.m,trip=this.plans.get(m.kind);
    this.mind.report(this,'step',this.boss,this.pass[1],m);
    if(this.pass[4]){
      this.refill();
      this.courseWet=m.loadMoist;
      if(!(m.loadK?.[this.pass[3]]>=Math.min(12,this.pass[4]*this.pass[2]*.28/this.s.dx**2))){this.pauseSupply();return;}
    }
    if(this.prepared?.m===m){
      this.leg=this.prepared.leg;this.prepared=null;
    }else if(matches(m,trip.bay??trip.home,trip.bay ? .16 : .02))this.leg=startLeg(this,m,trip.approach,trip.entry,'approach');
    else this.leg=null;
    this.status();
  }
  work(i){
    const pts=this.pts,s=this.s,p=pts[i],q=pts[i+1]||pts[i-1],m=this.m;
    const {cells,cx,cz,r}=roadCells(s,p,q);
    const [kind,,width,g,depth,pack]=this.pass;
    const todo=cells.filter(({k,d})=>!this.seen.has(k) && d<=width/2);
    const need=todo.length*depth;
    // A station commits atomically. A short load doesn't mark it visited.
    if(depth && need>0){
      const have=m.loadK?.[g]??0;
      const loose=m.loadMat==null && !m.loadK?.some(Boolean);
      if((loose?m.load:have)+1e-8<need)return false;
      if(loose)m.load-=need;
      else if(discharge(m,need,()=>{},g,true)<need-1e-7)return false;
      if(this.fleet?.supplies)this.fleet.supplies.ledger.placed[g]+=need;
    }
    const windrow=new Float64Array(GROUND.length),water=new Float64Array(GROUND.length);
    if(kind==='grader')for(const {k,d} of todo){
      const y=Math.max(s.rock?.[k]??.05,p.grade+.035-.023*d);
      const cut=s.h[k]-y;
      if(cut>0){
        const part=new Float64Array(GROUND.length);s.biteKinds(k,cut,part);
        for(let j=0;j<part.length;j++)if(part[j]){windrow[j]+=part[j];water[j]+=part[j]*s.m[k];}
        s.h[k]=y;s.lose(k,cut);
      }
    }
    for(const {k,d} of todo){
      this.seen.add(k);
      if(kind==='grader'){
        let diff=p.grade+.035-.023*d-s.h[k];
        for(let j=0;j<windrow.length && diff>0;j++)if(windrow[j]>0){
          const fill=Math.min(windrow[j],diff),wet=water[j]/windrow[j];
          s.h[k]+=fill;s.cover(k,j,fill);s.m[k]=wet;windrow[j]-=fill;water[j]-=wet*fill;diff-=fill;
        }
        if(s.mat[k]===KIND.grass)s.setGround(k,KIND.soil);
      }else if(depth){
        s.h[k]+=depth;s.cover(k,g,depth);s.m[k]=this.courseWet??GROUND[g].delivery.moisture;
      }else if(this.stage>1){
        const course=passes[this.stage-1];
        if(s.mat[k]!==course[3])continue;
        // Lateral squeeze is swept to the shoulder. Packing also changes
        // bearing and expansion without deleting solids from the site.
        const squeeze=Math.min(s.mobileDepth(k),course[4]*.105*Math.max(0,1-s.pack[k]/255));
        if(squeeze>0){
          windrow[course[3]]+=squeeze;water[course[3]]+=squeeze*s.m[k];
          s.h[k]-=squeeze;s.lose(k,squeeze);
        }
      }
      s.pack[k]=pack;
      this.fleet?.environment?.roadCell(s,k,this.stage);
    }
    const dx=q.x-p.x,dz=q.z-p.z,len=Math.hypot(dx,dz)||1;
    for(let j=0;j<windrow.length;j++)if(windrow[j]>0){
      const side=i%2?1:-1,off=side*3.29;
      const x=p.x+dz*off/len,z=p.z-dx*off/len;
      if(s.inside(x,z,.3))s.addMound(x,z,.19,windrow[j],water[j]/windrow[j],j,true);
      else s.addMound(p.x,p.z,.22,windrow[j],water[j]/windrow[j],j,true);
    }
    s.wakeCells(cx-r,cz-r,cx+r,cz+r);
    return true;
  }

  refill(manual=false){
    if(!this.active || !this.pass[4] || !this.m)return 0;
    const m=this.m,g=this.pass[3],v=(this.pts.length-this.i)*.2*this.pass[2]*this.pass[4]/this.s.dx**2;
    const got=this.fleet.supplies?.loadRoad(this,g,Math.max(0,v*1.12+10-(m.loadK?.[g]||0)),manual)||0;
    if(got>0){this.waiting=false;this.missing=null;this.courseWet=m.loadMoist;this.status();}
    return got;
  }
  pauseSupply(){
    this.waiting=true;this.missing=this.pass[3];this.retry=0;this.m.work=0;this.m.v=0;
    this.m.tilt=0;this.m.animateMore(.016);this.m.voice?.setWork(0);this.status();
  }
  tick(dt,time){
    if(!this.active)return false;
    if(this.waiting){
      if((this.retry-=dt)<=0){this.retry=1.5;this.refill();}
      return true;
    }
    // Planning stays on a bounded real-time budget even at 6x.
    if(this.find){
      const q=this.find.next();
      if(q.done){
        this.find=null;
        if(!this.manager){
          if(!q.value){this.stop('Site pickup needs a clear route and parking bay');return false;}
          this.manager=q.value;
          this.leg=startLeg(this,this.boss,q.value.approach,q.value.post,'survey');
          this.find=this.survey();
        }else if(q.value!==true){
          // Survey rejected the work. The pickup must drive home, even
          // when it was still en route as the last route check ended.
          this.failure=q.value;this.find=null;this.mode='home';this.leg=null;
          this.mind.board.clear(this,this.boss);
          this.mind.report(this,'wait',this.boss,q.value);
          this.tell(q.value+' · returning to depot',0);return true;
        }
      }
      this.status();
    }
    if(this.repair){
      const r=this.repair.next();
      if(r.done){
        this.repair=null;
        if(r.value)this.leg=startLeg(this,this.m,r.value,this.dest,this.mode);
        if(!this.leg){this.retry=2;this.tell(this.recheck?this.recheck+' · clear the route':'Clear the route for '+this.m.spec.label,this.stage);}
        else this.status();
      }
      return true;
    }
    if(this.retry>0){this.retry-=dt;return true;}
    for(let n=0;n<this.speed && this.active && !this.waiting && !this.repair;n++){
      if(!this.step(dt,time))break;
    }
    return this.active;
  }
  retryLeg(dest){
    this.recheck=this.leg?.hold||'';
    this.dest=dest;
    this.leg=null;
    this.mind.report(this,'wait',this.m,'Checking a new route',this.boss);
    this.repair=itinerary(this.m,pose(this.m),dest);
    this.tell((this.recheck?this.recheck+' · finding a detour':'Rechecking access · '+this.m.spec.label),this.stage);
    return false;
  }
  realign(index,trip){
    this.mode='align';this.resumeAt=index;
    const point=index>0?trip.work[index-1]:trip.entry;
    const dest={x:point.x,z:point.z,h:point.h,tail:point.h-(point.bend||0)};
    this.m.v=this.m.work=0;
    return this.retryLeg(dest);
  }
  step(dt,time){
    this.timer+=dt;
    const m=this.m,mode=this.mode,trip=this.plans.get(m.kind);
    if(mode==='survey' && !this.manager)return false;
    if(mode==='mark'||mode==='pack'){
      const f=Math.min(1,this.timer/Math.min(6,1.45+.012*this.pts.length));
      this.zone.reveal(mode==='mark'?f:1-f);
      if(f<1)return true;
      if(mode==='mark'){
        this.mind.report(this,'plan',this.boss,this.label+' · crew and routes ready',this.crew.get(this.tasks[0][0]));
        if(this.legacy){
          const old=this.legacy;this.legacy=null;
          Object.assign(this,old);this.pass=passes[this.stage];this.m=this.crew.get(this.pass[0]);
          this.mode='approach';this.beganAt=this.i;this.returnEmpty=false;
          if(!this.waiting)this.depart();else this.status();
        }else this.next();
      }else{
        this.mode='home';this.leg=startLeg(this,m,this.manager.exit,this.manager.home,'home');this.status();
      }
      return true;
    }
    if(mode==='operate'){
      const result=stepField(this,dt,time);
      if(result==='busy')return true;
      if(result==='next')return beginField(this);
      if(result!=='done')this.failure=result;
      this.mode='return';this.timer=0;
      this.mind.board.clear(this,m);
      this.leg=matches(m,trip.exit)?startLeg(this,m,trip.leave,trip.home,'return'):null;
      this.status();return true;
    }
    if(mode==='align'){
      if(!this.leg)return this.retryLeg(this.dest);
      const result=advanceLeg(this,m,this.leg,dt,time);
      if(result==='repair')return this.retryLeg(this.dest);
      if(result==='held')this.tell(this.leg.hold+' · '+m.spec.label,this.stage);
      if(result!=='arrived')return result==='moving';
      const index=this.resumeAt;
      const work=startLeg(this,m,trip.work.slice(index),trip.exit,'work');
      if(!work){this.tell('Waiting for a clear work lane',this.stage);return false;}
      work.base=index;
      this.leg=work;this.mode='work';this.resumeAt=null;this.status();return true;
    }
    if(mode==='work'){
      const leg=this.leg;
      if(!leg)return false;
      const stationIndex=(leg.base||0)+leg.ri;
      if(stationIndex===this.i && !this.returnEmpty){
        const station=this.pts[this.i];
        const tool=m.trailer?along({x:m.tow.px,z:m.tow.pz},m.towAngle,trip.tool-m.spec.pivot):
          along(m.root.position,m.heading,trip.tool);
        if(dist(tool,station)>.24){
          return this.realign(stationIndex,trip);
        }
        if(this.s.sample(this.s.w,station.x,station.z)>.12){
          this.tell('Holding · drain water ahead of '+m.spec.label,this.stage);return false;
        }
        if(this.work(this.i)){this.i++;this.status();}
        else if(this.i>this.beganAt)this.returnEmpty=true;
        else {this.pauseSupply();return false;}
      }
      if(stationIndex===this.pts.length-1){
        this.mode='return';this.timer=0;
        this.leg=startLeg(this,m,trip.leave,trip.home,'return');
        this.status();return true;
      }
      const doing=!this.returnEmpty && stationIndex+1>=this.i;
      const result=advanceLeg(this,m,leg,dt,time,doing,true);
      if(result==='repair')return this.realign(Math.min(stationIndex+1,this.i),trip);
      if(result==='held'){
        this.tell((leg.hold||holdText(m))+' · '+m.spec.label,this.stage);return false;
      }
      return true;
    }
    const target=mode==='loadbay'?trip.bay:mode==='survey'?this.manager.post:mode==='home'?this.manager.home:
      mode==='approach'?trip.entry:trip.home;
    if(!this.leg)return this.retryLeg(target);
    const result=advanceLeg(this,m,this.leg,dt,time);
    if(result==='repair')return this.retryLeg(target);
    if(result==='held'){this.tell((this.leg.hold||holdText(m))+' · '+m.spec.label,this.stage);return false;}
    if(!this.field && mode==='return' && this.i===this.pts.length)this.stageNext(dt,time);
    if(result!=='arrived')return true;
    this.mind.board.clear(this,m);
    m.v=m.turn=m.work=0;m.drive=null;
    if(mode==='survey'){
      if(this.find)return false;
      this.zone.layout(this.pts,this.manager.post,3.58,this.field);
      this.timer=0;this.mode='mark';this.leg=null;
      this.status();return true;
    }
    this.leg=null;
    if(mode==='home'){
      if(this.failure){this.stop(this.failure);return false;}
      this.mind.report(this,'complete',m,this.label+' · site clear');
      this.stop(this.field?this.label+' complete · site clear':'Road complete · 8 passes');return false;
    }
    if(mode==='loadbay'){
      m.state='ready';m.voice?.setWork(0);this.field.truckReady=true;
      this.m=this.crew.get('backhoe');
      this.mind.report(this,'go',this.boss,'Bed positioned · begin excavation',this.m);
      return beginField(this);
    }
    if(mode==='approach'){
      if(this.field && m.kind==='backhoe' && !this.field.truckReady){
        const truck=this.m=this.crew.get('dumptruck'),haul=this.plans.get('dumptruck');
        m.state='ready';m.voice?.setWork(0);this.mode='loadbay';
        this.leg=startLeg(this,truck,haul.empty,haul.bay,'loadbay');
        this.mind.report(this,'go',this.boss,'Backhoe in position · bring in the truck',truck);
        this.status();return true;
      }
      if(this.field)return beginField(this);
      this.leg=startLeg(this,m,trip.work,trip.exit,'work');
      if(!this.leg){this.tell('Awaiting lane clearance',this.stage);return false;}
      this.mode='work';m.state='working';this.status();return true;
    }
    rest(m);this.mind.report(this,'clear',m,'Lane clear',this.boss);
    if(this.field){
      this.stage=this.failure?this.tasks.length:this.stage+1;
      this.next();return true;
    }
    if(this.i<this.pts.length){this.depart();return true;}
    if(m.kind==='dumptruck' && m.load>0){
      const a=this.pts[0],b=this.pts[1],q=along(a,heading(a,b),0,6);
      if(this.s.inside(q.x,q.z,.6))discharge(m,m.load,(v,w,k)=>this.s.addMound(q.x,q.z,.52,v,w,k));
    }
    this.stage++;this.next();return true;
  }
  stageNext(dt,time){
    const next=passes[this.stage+1];
    if(!next||next[4])return;
    if(!this.prepared){
      if(this.timer<.45)return;
      this.timer=0;
      const m=this.crew.get(next[0]),trip=this.plans.get(next[0]);
      if(!matches(m,trip.home,.02))return;
      // Release occupied pavement behind the departing driver. The
      // incoming machine gets a head start only if the sweeps separate.
      const curr=this.leg,a=curr.route.slice(curr.ri);
      if(a.length)a[0]={...a[0],d:a[0].d-Math.sign(a[0].d)*curr.rd};
      const booking=this.mind.board.bookings.get(this.m);
      if(booking)booking.zone=sweep(this.m,pose(this.m),a);
      const leg=startLeg(this,m,trip.approach,trip.entry,'stage');
      if(!leg)return;
      this.prepared={m,leg};
      this.mind.report(this,'go',this.boss,'Stage for '+next[1],m);
    }
    const {m,leg}=this.prepared;
    if(!leg.arrived){
      const result=advanceLeg(this,m,leg,dt,time);
      if(result==='arrived'){leg.arrived=true;m.v=m.turn=0;}
    }
  }
}
