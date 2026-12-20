import {grossKg,emptyKg} from './framework/forces.js';
import {freeSlot,semiKg} from './framework/lifting.js';
import {trailerYaw} from './rig.js';
import {Vector3} from 'three';
import {clamp,wrapAngle} from './machines/kit.js';

export const PIN=-1.12, HEIGHT=1.17, DECK=16.2, TAIL=16.84, BOGIE=14.64, RUN=5.3;
const LENGTH=Math.hypot(RUN,HEIGHT);
const STAGE=TAIL+RUN+3.25, PLACES=3;
export function followHitch(previous,p,h,bogie=BOGIE){
  let travel=0;
  if(previous && Math.hypot(p.x-previous.px,p.z-previous.pz)<3){
    // A parked tractor can bounce on its springs. Only plan-view pin
    // motion rolls the tires. Measure along the actual bogie's tangent.
    const target=previous.heading+trailerYaw(previous.heading,p.x-previous.px,p.z-previous.pz,bogie);
    h=wrapAngle(h+clamp(wrapAngle(target-h),-1.1,1.1));
    const mid=previous.heading+.5*wrapAngle(h-previous.heading);
    travel=(p.x-previous.px)*Math.sin(mid)+(p.z-previous.pz)*Math.cos(mid);
  }
  return {heading:h,x:p.x-bogie*Math.sin(h),z:p.z-bogie*Math.cos(h),travel,px:p.x,pz:p.z};
}
const temp=new Vector3();
const ease=t=>t*t*(3-2*t);
export class Transport {
  constructor(host){
    this.host=host;this.riders=[];this.queue=[];this.ramp=0;this.message='';
    this.open=false;this.unloading=false;this.task=null;
  }
  get bogie(){return BOGIE;}
  get tail(){return TAIL;}
  get mind(){return this.host.fleet.mind;}
  get locked(){return this.open||this.ramp>0||!!this.task||this.queue.length>0;}
  get weight(){return this.riders.reduce((a,m)=>a+this.mind.profile(m).heft.mass*grossKg(m)/emptyKg(m),0);}
  get stopped(){
    const m=this.host;
    return !m.drive && !m.target && !m.orders.length && !m.steps.length && Math.abs(m.v)<.001 &&
      !m.parked && !m.fleet.travel?.driving(m);
  }
  get requested(){return this.riders.length+this.queue.length+(this.task&&!this.unloading?1:0);}
  fits(m){
    const staged=[...this.riders,...this.queue];
    if(this.task)staged.push(this.task.m);
    if(this.host.rigLock || staged.reduce((sum,p)=>sum+grossKg(p),grossKg(m))>semiKg)return false;
    if(this.riders.some((r,i)=>(r.deckSlot??i)!==i))return false;
    if(((!m.spec||!m.animate)&&m.kind!=='excavator') || m.trailer || m.kind==='crane' || m.cargo?.length ||
      m.load>.001 || m.incoming>0 || m.logs?.length || !this.mind.idle(m))return false;
    const p=this.mind.profile(m),b=p.size.box;
    return b && b.hx<=1.46 && b.hz<=2.69 && p.drive.speed>0;
  }
  // Positive d measures distance back from the fifth wheel.
  point(d,x=0,y=0){return this.host.deck.localToWorld(new Vector3(x,y,-d));}
  safe(p){
    const s=this.host.sand;
    return Math.max(Math.abs(p.x),Math.abs(p.z))<s.bound-1.75 && s.sample(s.w,p.x,p.z)<.16 &&
      s.groundFeel(p.x,p.z).firm>.19;
  }
  clear(p,r,except=null){
    for(const m of this.host.fleet){
      if(m===this.host||m===except||m.carrier)continue;
      const q=m.root.position;
      if(Math.hypot(q.x-p.x,q.z-p.z)<r+Math.min(2.6,m.radius||2))return false;
      if(m.trailer)for(let d=1;d<m.trailer.tail;d+=2){
        const a=m.trailer.point(d);if(Math.hypot(a.x-p.x,a.z-p.z)<r+1.6)return false;
      }
    }
    return true;
  }
  rampLane(){
    const lane=[];
    for(let d=TAIL+1;d<=STAGE+.5;d+=1){
      const p=this.point(d);p.r=1.72;lane.push(p);
    }
    return lane;
  }
  extend(){
    if(this.open)return true;
    if(!this.stopped){this.message='Stop before lowering the ramp';return false;}
    const lane=this.rampLane();
    for(const p of lane){
      const drop=p.y-this.host.sand.heightAt(p.x,p.z);
      if(!this.safe(p)||drop<.15||drop>2.06||!this.clear(p,1.36)){
        this.message='Find level ground with room behind';return false;
      }
    }
    const {run,drop}=this.contact();
    for(const side of [-1.18,0,1.18]){
      for(let j=1;j<=10;j++){
        const p=this.point(TAIL+run*j/10,side,-drop*j/10);
        const gap=p.y-this.host.sand.heightAt(p.x,p.z);
        if(!this.safe(p)||gap<-.04||(j===10&&gap>.11)){
          this.message='Move to a flat loading apron';return false;
        }
      }
    }
    if(!this.mind.claim(this.host,lane)){this.message='Another vehicle has this lane';return false;}
    this.open=true;this.message='';this.host.wake();return true;
  }
  request(m){
    if(this.unloading||this.requested>=PLACES||!this.fits(m)||!this.extend())return false;
    if(!this.mind.reserve(this.host,m))return false;
    if(m.kind==='excavator'&&m.isAwake())m.audio.engineStop();
    m.parked=true;this.queue.push(m);this.message='';return true;
  }
  stow(){
    for(const m of this.queue)this.release(m);
    this.queue.length=0;
    if(this.task?.phase==='approach'){this.release(this.task.m);this.task=null;}
    if(this.task){this.finishOne=true;return;}
    this.open=this.unloading=false;
  }
  unload(){
    if(this.host.rigLock||this.task||this.queue.length||!this.riders.length||!this.extend())return false;
    this.unloading=true;this.message='';return true;
  }
  release(m){
    this.mind.release(this.host,m);m.parked=false;m.carrier=null;m.deckSlot=null;m.parkWanted=false;m._body=null;m._feetF=-1;m._wc=null;
    m.state='asleep';m.quiet=false;m.v=m.kappa=m.turn=0;m.voice?.stop();
    m.placeOnGround(1);m.root.updateMatrixWorld(true);m.wake(true);
  }
  slot(m,i){return TAIL-DECK+(i+.5)*DECK/3+(m.boxOffset?.z||0);}
  exit(){
    // Fan out, leaving the middle lane until the final machine.
    for(const side of (this.riders.length===1?[0,1,-1]:[1,-1,0])){
      for(const extra of [0,3,6,9]){
        const d=STAGE+(side?2.9:0)+extra,x=side*4.05,p=this.point(d,x);
        if(!this.safe(p)||!this.clear(p,2.37))continue;
        if(!side && this.riders.length>1 && extra<6)continue;
        let ok=true;
        for(let t=.1;t<=1;t+=.1){
          const q=this.point(STAGE+(d-STAGE)*t,x*ease(t));
          if(!this.safe(q)||!this.clear(q,1.36)){ok=false;break;}
        }
        if(ok)return {d,x};
      }
    }
    return null;
  }
  start(){
    if(this.unloading){
      const exit=this.exit();
      if(!exit){this.unloading=false;this.message='Move equipment clear of the exit';return;}
      const m=this.riders.pop();
      this.task={m,phase:'reverse',d:this.slot(m,m.deckSlot??this.riders.length),exit};
      m.voice?.start();
    }else if(this.queue.length){
      const m=this.queue.shift();
      this.task={m,phase:'approach',search:this.mind.approach(m,this.point(STAGE+2.6)),speed:0};
      m.voice?.start();
    }else return;
    this.task.profile=this.mind.profile(this.task.m);
  }
  tickApproach(q,dt){
    const m=q.m,p=m.root.position,D=q.profile.drive;
    if(q.search){
      const result=q.search.next();if(!result.done)return;
      if(!result.value){
        this.message='No clear route for '+m.label;this.release(m);this.task=null;return;
      }
      q.search=null;q.path=result.value;q.path.push(this.point(STAGE));
    }
    const a=q.path[0],dx=a.x-p.x,dz=a.z-p.z,dist=Math.hypot(dx,dz);
    // The contact solver can push a long body back even if its centre
    // cleared a narrow gap. Learn the blocked edge and route around it.
    if(q.target!==a || dist<q.best-.09){
      q.target=a;q.best=dist;q.lastGain=this.clock;
    }else if(dist>.035 && this.clock-q.lastGain>3.8){
      q.blocked??=[];
      if(q.blocked.length>=4){
        this.message='Route obstructed for '+m.label;this.release(m);this.task=null;return;
      }
      const r=1.65;
      q.blocked.push({x:p.x+dx*r/dist,z:p.z+dz*r/dist,r:r-.05});
      q.search=this.mind.approach(m,this.point(STAGE+2.6),q.blocked);
      q.speed=0;q.target=null;return;
    }
    const want=dist>.02?Math.atan2(dx,dz):this.host.towAngle;
    const error=wrapAngle(want-m.heading), rate=D.spinsInPlace?(D.turnRate||1.35):Math.max(.65,D.speed/D.turnR);
    const turn=clamp(error,-dt*rate*1.5,dt*rate*1.5);
    const feel=m.sand.groundFeel(p.x,p.z);
    const top=Math.min(4.15,D.speed*1.57)*(.58+.42*feel.grip)*Math.max(0,Math.cos(error));
    q.speed=Math.min(top,q.speed+dt*D.speed/Math.max(.15,D.accelT));
    const move=Math.min(dist,q.speed*dt);
    if(dist>.02 && move>0){
      const t=move/dist;
      const x=p.x+t*dx,z=p.z+t*dz;
      if(!this.mind.admits(m,x,z)||!this.mind.clearStep(m,x,z)){
        if((q.wait=(q.wait||0)+dt)>1.5){q.search=this.mind.approach(m,this.point(STAGE+2.6),q.blocked);q.wait=0;
          if((q.tries=(q.tries||0)+1)>2){this.message='Approach blocked';this.release(m);this.task=null;}}
        return;
      }
      q.wait=0;p.x=x;p.z=z;
    }
    m.heading=wrapAngle(m.heading+turn);
    m.placeOnGround(.72);this.roll(m,dt,move,turn);
    if(dist<.035){
      if(q.path.length>1)q.path.shift();
      else if(Math.abs(error)<.035){m.carrier=this.host;q.phase='climb';q.d=STAGE;}
    }
  }
  roll(m,dt,v,turn=0){
    m.v=v;m.turn=turn;m.travel=(m.travel||0)+v;m.kappa=v?clamp(turn/v,-.4,.4):0;
    if(m.kind==='excavator'){
      m.trackOffset[0]+=v-turn*.91;m.trackOffset[1]+=v+turn*.91;
      m.pose.swing*=1-Math.min(1,dt*3);
      for(const [k,v] of [['r',1.91],['y',.53],['th',-2.4]])m.pose[k]+=(v-m.pose[k])*Math.min(1,dt*3);
      m.layoutShoes();m.applyPose(false);
    }else{
      m.trackMove(v,turn);
      m.animate(dt,this.clock);m.voice?.setEngine(.47,true);
    }
    m.root.updateMatrixWorld(true);
  }
  // Intersect the rigid ramp arc with the actual ground. The deck
  // transform includes bogie pitch, so solve in trailer coordinates.
  contact(){
    let lo=0,hi=2.45;
    for(let i=0;i<12;i++){
      const drop=(hi+lo)/2,run=Math.sqrt(LENGTH*LENGTH-drop*drop);
      const p=this.point(TAIL+run,0,-drop);
      if(p.y>this.host.sand.heightAt(p.x,p.z)+.018)lo=drop;else hi=drop;
    }
    return {drop:lo,run:Math.sqrt(LENGTH*LENGTH-lo*lo)};
  }
  pose(m,d,x=0,yaw=0){
    const deck=this.host.deck,s=this.host.sand;
    const sample=(at)=>{
      const t=clamp((at-TAIL)/this.run,0,1);
      const p=deck.localToWorld(temp.set(x,-this.drop*t,-at));
      if(at>TAIL+this.run)p.y=s.heightAt(p.x,p.z);
      return p.y;
    };
    const wheel=m.spec?.foot?.l||1.25;
    const front=sample(d-wheel),back=sample(d+wheel);
    const p=deck.localToWorld(temp.set(x,0,-d));
    m.heading=wrapAngle(this.host.towAngle+yaw);
    m.root.position.set(p.x,(front+back)/2+.018,p.z);
    m.root.rotation.set(Math.atan2(back-front,2*wheel),m.heading,0,'YXZ');
    m.root.updateMatrixWorld(true);
  }
  step(dt){
    this.clock=(this.clock||0)+dt;
    if(!this.locked){
      this.host.tail.visible=true;
      if(this.host.drive)this.message='';
      if(!this.riders.length)return;
    }
    const h=this.host;
    const prev=this.ramp;
    this.ramp=clamp(prev+(this.open?1:-1)*dt/3.6,0,1);
    if(!this.ramp && prev)this.mind.lanes.delete(h);
    if(this.ramp!==prev)h.voice?.setWork(.64);
    if(this.ramp!==prev || !this.run || (this.open && this.ramp===1)){
      const {drop,run}=this.contact();
      this.drop=drop;this.run=run;
      const t=this.ramp,angle=-Math.atan2(drop,run);
      // First swing the folded pair clear. Unfold from below the
      // knuckle, then lower the straight traction rails to the apron.
      h.tail.visible=true;
      h.tail.position.set(0,0,-TAIL);
      h.tail.rotation.x=Math.PI/2-.78*ease(Math.min(1,t/.68))
        +(angle-Math.PI/2+.78)*ease(clamp((t-.5)/.5,0,1));
      if(h.tailLeaf)h.tailLeaf.rotation.x=-Math.PI*(1-ease(Math.min(1,t/.84)));
    }
    for(let i=0;i<this.riders.length;i++)this.pose(this.riders[i],this.slot(this.riders[i],this.riders[i].deckSlot??i));
    if(this.ramp!==1)return;
    if(!this.task)this.start();
    const q=this.task;if(!q)return;
    if(q.phase==='approach'){this.tickApproach(q,dt);return;}
    const m=q.m, reverse=q.phase==='reverse', end=reverse?q.exit.d:this.slot(m,freeSlot(this));
    const speed=1.36*(reverse?q.profile.drive.reverse:q.profile.drive.speed);
    const v=clamp(q.d-end,-dt*Math.min(2.8,speed),dt*Math.min(2.8,speed));
    q.d-=v;
    let x=0,yaw=0;
    if(reverse && q.d>STAGE){
      const span=q.exit.d-STAGE,u=(q.d-STAGE)/span;
      x=q.exit.x*ease(u);yaw=-Math.atan2(q.exit.x*6*u*(1-u),span);
    }
    this.pose(m,q.d,x,yaw);this.roll(m,dt,v);
    if(Math.abs(end-q.d)>.001)return;
    if(reverse)this.release(m);
    else {m.voice?.stop();m.v=0;m.deckSlot=freeSlot(this);this.riders.push(m);}
    this.task=null;
    if(this.finishOne || (reverse?!this.riders.length:!this.queue.length)){
      this.finishOne=false;this.stow();
    }
  }
}
