import * as T from 'three';
import {ATLAS_CHART,chart,onSite,dimensions,hookLoad,reachError,freeSlot,deckError,allocate,detach,board,liftObstacle} from './framework/lifting.js';

const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
const clamp=(x,l,h)=>Math.min(h,Math.max(l,x));
const smooth=t=>t*t*(3-2*t);
const lerp=(a,b,t)=>a+(b-a)*t;
const Y=new T.Vector3(0,1,0),tmp=new T.Vector3(),end=new T.Vector3();
function slings(scene){
  const group=new T.Group(),cable=new T.CylinderGeometry(.032,.032,1,7);
  const web=new T.MeshStandardMaterial({color:0xf56a16,roughness:.77});
  for(let i=0;i<4;i++){const strap=new T.Mesh(cable,web);strap.castShadow=true;group.add(strap);}
  group.visible=false;group.name='Four leg lifting harness';scene.add(group);return group;
}
function cords(group,m,apex){
  const {w,l,h,offset}=dimensions(m);
  group.visible=true;
  group.children.forEach((strap,i)=>{
    m.root.localToWorld(end.set((i&1?1:-1)*w*.9,h*.57,offset+(i<2?1:-1)*l*.72));
    strap.position.copy(end).lerp(apex,.5);tmp.subVectors(apex,end);
    strap.scale.y=tmp.length();strap.quaternion.setFromUnitVectors(Y,tmp.normalize());
  });
}
export function isCrane(m){return m?.kind==='mobilecrane'||m?.kind==='crane';}
const still=m=>!m.drive && !m.target && !m.orders?.length && !m.steps?.length &&
  Math.abs(m.v||0)<.001 && !m.fleet?.travel?.driving(m);
function point(p,yaw){return {x:p.x,y:p.y,z:p.z,yaw};}
export function base(c){
  const p=c.root.position,arm=c.kind==='crane'?0:-2.35;
  return {x:p.x+arm*Math.sin(c.heading),z:p.z+arm*Math.cos(c.heading),y:p.y};
}
export function polar(b,p){return {a:Math.atan2(p.x-b.x,p.z-b.z),r:Math.hypot(p.x-b.x,p.z-b.z)};}
export function swingPoint(b,A,B,t,y){
  const u=polar(b,A),v=polar(b,B);
  const a=u.a+wrap(v.a-u.a)*t,r=lerp(u.r,v.r,t);
  return {x:b.x+Math.sin(a)*r,y,z:b.z+Math.cos(a)*r,yaw:A.yaw+wrap(B.yaw-A.yaw)*t};
}
export function anchors(c){
  const pts=[],p=c.root.position,tower=c.kind==='crane',a=c.heading;
  for(const i of [-1,1])for(const j of [-1,1]){
    const side=i*(tower?1.06:4.3),along=j*(tower?1.06:3.02);
    pts.push({x:p.x+side*Math.cos(a)+along*Math.sin(a),z:p.z-side*Math.sin(a)+along*Math.cos(a),r:tower?.32:.61});
  }
  return pts;
}
export function inspect(c,pts){
  let lo=Infinity,hi=-Infinity,weak=1;
  const s=c.sand,tower=c.kind==='crane';
  for(const p of pts){
    if(!onSite(s,p.x,p.z,.65) || s.sample(s.w,p.x,p.z)>.09)return 0;
    const y=s.heightAt(p.x,p.z);
    lo=Math.min(lo,y);hi=Math.max(hi,y);
    weak=Math.min(weak,s.groundFeel(p.x,p.z).firm);
    if(!tower && !c.fleet.mind.clearStep(c,p.x,p.z,.55))return 0;
  }
  if(hi-lo>(tower?.58:.51)||weak<(tower?.18:.23))return 0;
  return clamp(.69+.58*weak-.36*(hi-lo),.6,1);
}
function deckSpot(host,m,slot){
  const t=host.transport;
  if(t)return point(t.point(t.slot(m,slot),0,.025),host.towAngle??host.heading);
  return point(host.deckPoint(0,.134,1.53-dimensions(m).offset),host.heading);
}
export function cranePose(c,p,height,dt,k=1){
  const b=base(c),{a,r}=polar(b,p),y=p.y+height;
  if(c.kind==='crane'){
    for(const [control,x] of [[c.slew,a],[c.reach,r],[c.cable,c.cableFor(y)]]){
      control.x=control.goal=x;control.v=0;
    }
    c.sw.ax=c.sw.az=c.sw.wx=c.sw.wz=0;c.pose();return c.hookWorld(new T.Vector3());
  }
  const rise=Math.max(9.8,y-b.y+1.9);
  const L=Math.hypot(r,rise);
  c.out=clamp(k*3,0,1);c.yaw=wrap(a-c.heading);
  c.extension=clamp(L-9.55,0,ATLAS_CHART.boom-9.55);
  c.elevation=lerp(.028,Math.atan2(rise,r),k);
  c.rope=lerp(1.34,Math.max(1.18,3.36+b.y+rise-y),k);
  c.animate(dt);c.root.updateMatrixWorld(true);
  return c.block.getWorldPosition(new T.Vector3());
}
function landing(c,m,p,except){
  const {w,l}=dimensions(m),s=c.sand;
  let lo=Infinity,hi=-Infinity;
  for(const i of [-1,1])for(const j of [-1,1]){
    const x=p.x+i*w*.81*Math.cos(p.yaw)+j*l*.75*Math.sin(p.yaw);
    const z=p.z-i*w*.81*Math.sin(p.yaw)+j*l*.75*Math.cos(p.yaw);
    if(!onSite(s,x,z,.3) || s.sample(s.w,x,z)>.23 || s.groundFeel(x,z).firm<.14)return 'Find dry, firm ground for all four corners';
    const h=s.heightAt(x,z);lo=Math.min(lo,h);hi=Math.max(hi,h);
  }
  if(hi-lo>.56)return 'Choose a more level landing';
  if(!c.fleet.mind.clearStep(m,p.x,p.z,Math.max(w,l*.76)))return 'Clear a larger landing area';
  p.y=hi+.02;return '';
}
function pathCheck(q,F,goal,deck){
  const c=F[q.c],m=F[q.m],b=base(c),s=c.sand;
  const A=q.current,B=goal,{w,l}=dimensions(m);
  const pads=anchors(c),support=inspect(c,pads);
  if(!support)return 'Firm up the crane pads or drain the standing water';
  const pts=[...pads,{...q.origin,r:w+.3}],kg=hookLoad(m,.12);
  let y=Math.max(A.y,B.y+.42);
  const n=Math.max(4,Math.ceil((Math.abs(wrap(polar(b,B).a-polar(b,A).a))*chart(c).max+Math.abs(polar(b,B).r-polar(b,A).r))/.85));
  for(let i=0;i<=n;i++){
    const p=swingPoint(b,A,B,i/n,0),r=polar(b,p).r;
    const error=reachError(c,r,kg,support);
    if(error)return error;
    if(!onSite(s,p.x,p.z,w))return 'Keep the lift in the active work area';
    const rad=Math.hypot(w,l)*.84;
    if(c.kind==='mobilecrane'){
      const dx=p.x-c.root.position.x,dz=p.z-c.root.position.z;
      if(Math.abs(dx*Math.cos(c.heading)-dz*Math.sin(c.heading))<rad+1.58 &&
        Math.abs(dx*Math.sin(c.heading)+dz*Math.cos(c.heading))<rad+6.8)y=Math.max(y,b.y+4.9);
    }
    for(const [x,z] of [[0,0],[w,l],[w,-l],[-w,l],[-w,-l]])y=Math.max(y,s.heightAt(p.x+x,p.z+z)+.48);
    for(const o of F){
      if(o===m || o===c)continue;
      const top=liftObstacle(m,p,o,.06);
      if(top===-Infinity)continue;
      if(!still(o) && !o.carrier)return 'Wait for the moving vehicle to clear the swing';
      y=Math.max(y,top+.5);
    }
    pts.push({x:p.x,z:p.z,r:rad+.28});
  }
  if(y+q.h>b.y+(c.kind==='crane'?5.32:12.6))return 'Not enough headroom · choose a clearer arc';
  if(!F.mind.claim(c,pts))return 'Another crew has reserved this swing path';
  q.clear=y;q.lane=pts;return '';
}

// Only machine indices and finite state cross a save boundary. A source
// remains reserved until set-down so Stop can bring the load back.
export class Lifts {
  constructor(fleet,scene){
    this.F=fleet;this.jobs=new Map();this.lines=new Map();
    for(const c of fleet)if(isCrane(c))this.lines.set(c,slings(scene));
  }
  tell(text){this.message=text;this.F.tell?.(text);return false;}
  choose(c,m,ground){
    if(!isCrane(c))return false;
    if(this.jobs.has(c)){
      if(m===c)this.stop(c);
      else this.place(c,m,ground);
      return true;
    }
    if(!m || m===c)return false;
    this.start(c,m);return true;
  }
  start(c,m){
    const F=this.F,source=m.carrier;
    if(!isCrane(c) || c===m || c.rigLock || c.vehicleLift || c.held || c.lifting || c.task || c.assignedTo || !still(c))
      return this.tell('Stop the crane and free its hook first');
    if(isCrane(m)||m.fixed || m.trailer || m.deckRider || m.cargo?.length || m.logs?.length)
      return this.tell('Use a single vehicle with secured material, without a trailer or other vehicles');
    if(!still(m) || m.rigLock || m.assignedTo && !source || m.hand?.drives?.(m) || m.incoming>.0001 || (m.kind==="dumptruck" || m.kind==="flatbed") && m.tilt>.04 || m.crew || m.job)
      return this.tell('Stop the vehicle, lower its bed and finish its current job first');
    if(source && (!still(source) || source.rigLock || source.transport?.locked ||
      source.transport && !source.transport.riders.includes(m)))return this.tell('Park and stow the carrier first');
    const b=base(c),pads=anchors(c),support=inspect(c,pads);
    if(!support)return this.tell('Crane needs firm, level supports · leave 9 m for mobile pads');
    const origin=point(m.root.position,m.heading),h=dimensions(m).h+.66;
    const {a,r}=polar(b,origin),kg=hookLoad(m,.12);
    const error=reachError(c,r,kg,support);
    if(error)return this.tell(error);
    if(!onSite(c.sand,origin.x,origin.z,.5))return this.tell('Keep the crane and vehicle inside the site');
    const up=Math.max(origin.y+.79,b.y+(c.kind==='crane'?1.89:2.8));
    if(up+h>b.y+(c.kind==='crane'?5.32:12.6))return this.tell('Not enough overhead clearance');
    const lane=[...pads,{...origin,r:dimensions(m).w+.42}];
    if(!F.mind.claim(c,lane))return this.tell('Clear the crane work zone first');
    const tower=c.kind==='crane';
    const initial=tower?c.hookWorld(new T.Vector3()):c.block.getWorldPosition(new T.Vector3());
    const start=point(initial,0);start.y-=h;
    const q={c:F.indexOf(c),m:F.indexOf(m),origin,h,source:F.indexOf(source),slot:m.deckSlot??0,
      current:{...origin},start,phase:'reach',t:0,deck:-1,up,lane,attached:false,
      dur:Math.max(2.5,Math.abs(wrap(a-polar(b,start).a))*2.6,Math.abs(r-polar(b,start).r)/4),
      sway:0,sv:0,check:0,paused:false};
    this.lock(q);this.tell('Rigging '+(kg/1000).toFixed(1)+' t · choose a deck or open ground');
    return true;
  }
  lock(q){
    const F=this.F,c=F[q.c],m=F[q.m],truck=F[q.source];
    this.jobs.set(c,q);c.vehicleLift=true;c.parked=false;c.idle=0;c.state='working';
    if(truck)truck.rigLock=c;
    if(q.deck>=0)F[q.deck].rigLock=c;
    // Even during approach the selected machine belongs to the lift.
    if(!truck || q.attached){detach(F,m);allocate(F,c,m);}
    m.rigLock=c;m.suspendedBy=q.attached?c:null;F.mind.lanes.set(c,q.lane);
    if(m.kind==='excavator')m.audio?.engineStop?.();
    c.voice?.start?.();
  }
  place(c,host,ground){
    const F=this.F,q=this.jobs.get(c);if(!q)return false;
    if(q.phase==='stow')return this.tell('Hook returning to rest');
    if(q.phase!=='hold' && !q.paused){
      if(['reach','lower','raise'].includes(q.phase)){
        q.queued={id:F.indexOf(host),ground:ground?point(ground,0):null};
        this.tell('Landing selected · checking clearance after pickup');return true;
      }
      return this.tell('Lift in progress · use Stop to return the load');
    }
    const m=F[q.m];
    if(host===m)return this.tell('Choose a deck or a clear landing');
    if(host?.rigLock && host.rigLock!==c)return this.tell('Another crane is using this deck');
    let goal,slot=0;
    if(host){
      if(host.transport)slot=host===F[q.source]?q.slot:freeSlot(host.transport);
      const error=deckError(host,m,slot);if(error)return this.tell(error);
      goal=deckSpot(host,m,slot);
    }else{
      if(!ground)return this.tell('Choose firm ground or a carrier');
      goal=point(ground,q.current.yaw);
      const error=landing(c,m,goal);if(error)return this.tell(error);
    }
    const error=pathCheck(q,F,goal,host);
    if(error)return this.tell(error);
    if(q.deck>=0 && q.deck!==q.source)F[q.deck].rigLock=null;
    if(host)host.rigLock=c;
    q.deck=F.indexOf(host);q.targetSlot=slot;q.goal=goal;q.from={...q.current};q.paused=false;
    q.phase='clear';q.t=0;q.startSway=q.sway||0;
    this.tell('Route clear · hoisting to '+(host?'deck '+(slot+1):'ground'));return true;
  }
  stop(c){
    const q=this.jobs.get(c);if(!q)return;
    if(q.phase==='stow')return;
    if(!q.attached){this.finish(q,true);return;}
    const source=this.F[q.source];
    q.paused=true;
    if(!this.place(c,source,source?null:q.origin)){
      q.phase='hold';q.queued=null;
      this.tell('Load held · restore firm supports or choose a clear landing');
    }
  }
  finish(q,cancel=false){
    const F=this.F,c=F[q.c],m=F[q.m];
    if(!cancel){
      if(q.deck>=0)board(F,F[q.deck],m,q.targetSlot);
      else{
        detach(F,m);m.root.position.set(q.goal.x,q.goal.y,q.goal.z);m.heading=q.goal.yaw;
        m.root.rotation.set(0,m.heading,0,'YXZ');m.parked=false;m.v=0;m.state='asleep';
        m.quiet=false;m._body=null;m._feetF=-1;m._wc=null;m.placeOnGround?.(1);
        m.wake?.(true);
      }
    }else if(q.source<0){detach(F,m);m.parked=false;}
    for(const id of [q.source,q.deck])if(F[id])F[id].rigLock=null;
    m.rigLock=m.suspendedBy=null;m._feetF=-1;this.lines.get(c).visible=false;q.attached=false;
    const heap=m.hheap||m.heap;if(heap)heap.vOk=0;
    q.phase='stow';q.t=0;q.paused=false;
    q.stowed={yaw:c.yaw,extension:c.extension,elevation:c.elevation,rope:c.rope,out:c.out,cable:c.cable?.x};
    q.deck=q.source=-1;
    this.tell(cancel?'Lift cancelled':m.carrier?'Secured on deck · ready to travel':'Set down · controls released');
  }
  stow(c,q,dt){
    const t=smooth(Math.min(1,q.t/2.45)),a=q.stowed;
    if(c.kind==='crane'){
      c.cable.goal=c.cable.x=lerp(a.cable,1.6,t);c.pose();
    }else{
      c.out=a.out*(1-smooth(clamp((t-.65)/.35,0,1)));
      c.yaw=a.yaw*(1-t);c.elevation=lerp(a.elevation,.028,t);
      c.rope=lerp(a.rope,1.34,t);c.extension=a.extension*(1-t);c.animate(dt);
    }
    if(t>=1){
      this.F.mind.lanes.delete(c);this.jobs.delete(c);c.vehicleLift=false;
      c.work=0;c.voice?.setWork?.(0);c.voice?.stop?.();c.state='ready';c.t=c.idle=0;c.quiet=false;
    }
  }
  update(dt){
    for(const [c,q] of this.jobs){
      const F=this.F,m=F[q.m],b=base(c);
      q.t+=dt;
      if(q.phase==='stow'){this.stow(c,q,dt);continue;}
      if((q.check-=dt)<=0){
        q.check=.15;
        const support=inspect(c,anchors(c));
        const error=!support?'Pads losing support · firm up or drain the ground':
          reachError(c,polar(b,q.attached?q.current:q.origin).r,hookLoad(m,Math.abs(q.sway)),support);
        if(error){
          if(!q.paused)this.tell(error);
          if(!q.attached){this.finish(q,true);continue;}
          q.paused=true;
        }else q.paused=false;
      }
      if(q.paused){q.t-=dt;c.voice?.setMotion?.(0,0);c.voice?.machinery?.("hoist",0);continue;}
      let p=q.current,k=1;
      const step=(duration,next)=>{
        const u=clamp(q.t/duration,0,1);
        if(u===1){q.t=0;q.phase=next;}
        return smooth(u);
      };
      const stage=q.phase,previousSway=q.sway;
      if(stage==='reach'){
        const t=step(q.dur,'lower');k=t;
        p=swingPoint(b,q.start,q.origin,t,lerp(q.start.y,q.up,t));
      }else if(stage==='lower'){
        const t=step(Math.max(.6,(q.up-q.origin.y)/1.55),'raise');
        p={...q.origin,y:lerp(q.up,q.origin.y,t)};
        if(t===1){
          detach(F,m);allocate(F,c,m);q.attached=true;m.suspendedBy=c;m._feetF=-1;
        }
      }else if(stage==='raise'){
        const t=step(Math.max(.85,(q.up-q.origin.y)/1.2),'hold');
        p={...q.origin,y:lerp(q.origin.y,q.up,t)};
        if(t===1)this.tell('Secured · choose a carrier or a ground landing');
      }else if(stage==='clear'){
        const t=step(Math.max(.3,Math.abs(q.clear-q.from.y)/1.55),'swing');
        p={...q.from,y:lerp(q.from.y,q.clear,t)};
        // Take lateral tension out of a held sling over the hoist stroke.
        q.sway=(q.startSway||0)*(1-t);
        q.swingTime=Math.max(1.25,Math.abs(wrap(polar(b,q.goal).a-polar(b,q.from).a))*3.3,
          Math.hypot(q.goal.x-q.from.x,q.goal.z-q.from.z)/4.2);
      }else if(stage==='swing'){
        const t=step(q.swingTime,'settle');
        p=swingPoint(b,q.from,q.goal,t,q.clear);
        q.sv+=(-7.2*q.sway-2.6*q.sv+.55*(1-2*t))*dt;q.sway+=q.sv*dt;
      }else if(stage==='settle'){
        q.sv+=(-8*q.sway-4*q.sv)*dt;q.sway+=q.sv*dt;
        if(q.t>.65 && Math.abs(q.sway)<.018){q.phase='land';q.t=0;}
      }else if(stage==='land'){
        const deck=F[q.deck];
        const error=deck?deckError(deck,m,q.targetSlot):landing(c,m,q.goal);
        if(deck && !error){
          const live=deckSpot(deck,m,q.targetSlot);
          if(Math.hypot(live.x-q.goal.x,live.z-q.goal.z)>.08 || Math.abs(wrap(live.yaw-q.goal.yaw))>.035){
            q.phase='hold';q.t=0;this.tell('Deck moved · choose the landing again');continue;
          }
          q.goal=live;
        }
        if(error){q.phase='hold';this.tell(error);continue;}
        const t=step(Math.max(.75,(q.clear-q.goal.y)/1.14),'release');
        p={...q.goal,y:lerp(q.clear,q.goal.y,t)};q.sway*=1-t;
      }
      if(q.attached && (stage==='swing'||stage==='settle'||stage==='land'||stage==='clear'&&q.startSway)){
        const a=polar(b,p).a;
        const at={x:p.x+Math.cos(a)*q.sway,z:p.z-Math.sin(a)*q.sway,yaw:p.yaw};
        const low=p.y-Math.abs(q.sway)*(dimensions(m).w+.45*dimensions(m).l);
        let obstacle=null;
        for(const other of F){
          if(other===c||other===m || (stage==='land'&&other===F[q.deck]))continue;
          if(liftObstacle(m,at,other,.015)>low-.015){obstacle=other;break;}
        }
        if(obstacle){
          // Reject the entire candidate state. Resetting the angle here
          // moved the suspended machine sideways on the next hold tick.
          q.phase='hold';q.sway=previousSway;q.sv=q.t=0;q.queued=null;
          this.tell('Lift held · clear the swing path or choose another landing');
          continue;
        }
      }
      const speed=Math.min(1,Math.abs(q.current.y-p.y)/Math.max(.001,dt)/1.35);
      c.voice?.setMotion?.(stage==='swing'?.62:0,speed);
      c.voice?.setEngine?.(stage==='hold'?.2:.62,true);
      c.voice?.setLoad?.(q.attached?Math.min(1,.25+hookLoad(m)/24000):.12);
      q.current=p;
      const apex=cranePose(c,p,q.h,dt,k);
      c.work=stage==='hold'?0:.76;c.voice?.setWork?.(c.work);
      if(q.attached){
        const a=polar(b,p).a;
        m.heading=p.yaw;m.root.rotation.set(q.sway*.42,p.yaw,-q.sway,'YXZ');
        m.root.position.set(p.x+Math.cos(a)*q.sway,p.y,p.z-Math.sin(a)*q.sway);
        m.root.updateMatrixWorld(true);cords(this.lines.get(c),m,apex);
      }
      if(q.phase==='release')this.finish(q);
      if(q.phase==='hold' && q.queued){
        const {id,ground}=q.queued;q.queued=null;this.place(c,F[id],ground);
      }
    }
    return !!this.jobs.size;
  }
  snapshot(){return [...this.jobs.values()];}
  restore(rows=[]){
    for(const q of rows){
      const c=this.F[q.c];
      if(q.phase==='stow'){this.jobs.set(c,q);this.F.mind.lanes.set(c,q.lane);c.vehicleLift=true;continue;}
      this.lock(q);
    }
  }
}
