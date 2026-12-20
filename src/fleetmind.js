import {DispatchBoard} from './framework/schedule.js';
import {crosses,intersect,dockLane} from './framework/lanes.js';
// One dispatcher on the fleet clock. Shared profiles, access lanes and
// reservations live here. Machine drivers still own steering and tool work.
import {profileOf} from './machines/profile.js';
import {obstacleDiscs,feet} from './contact.js';
import {BANKS} from './biomes.js';
import {isFree} from './team.js';

export class FleetMind {
  constructor(fleet){
    this.fleet=fleet;
    this.assignments=new Map();
    this.lanes=new Map();
    this.board=new DispatchBoard();
    this.routes=new Map();
    this.completed=new WeakMap();
  }
  // A single fair queue per *display frame*, even on a four-tick catch-up.
  // Only run searches requested by a live drive step. A cancelled order
  // cannot install a stale plan on a different machine or a later order.
  beginFrame(ms=2.4){
    this.scheduled=true;
    const end=performance.now()+ms;
    while(this.routes.size && performance.now()<end){
      const [search,job]=this.routes.entries().next().value;
      this.routes.delete(search);
      if(job.step[job.field]!==search || !job.m.steps.includes(job.step))continue;
      const r=search.next();
      if(r.done)this.completed.set(search,r);
      else this.routes.set(search,job);
    }
  }
  plan(m,step,field="search"){
    const search=step[field];
    if(!this.scheduled)return search.next();
    const result=this.completed.get(search);
    if(result){this.completed.delete(search);return result;}
    if(!this.routes.has(search))this.routes.set(search,{m,step,field});
    return {done:false};
  }
  report(owner,type,m,detail='',partner=null){
    const event=this.board.signal(owner,m,type,detail);
    if(partner && partner!==m)this.fleet.radio?.event?.(type,m,partner);
    return event;
  }
  profile(m){return profileOf(m);}
  idle(m){
    return !m.vehicleLift && !m.rigLock && isFree(m) && !m.fixed && !m.hand && !m.drive && !m.steps?.length &&
      !m.pendingArea && !this.fleet.travel?.driving(m) && !this.assignments.has(m);
  }
  reserve(owner,m){
    if(!this.idle(m)||owner===m)return false;
    this.assignments.set(m,owner);
    m.assignedTo=owner;
    return true;
  }
  release(owner,m){
    if(this.assignments.get(m)!==owner)return false;
    this.assignments.delete(m);
    m.assignedTo=null;
    return true;
  }
  // A reservation only excludes new arrivals. Always let a vehicle exit.
  admits(m,x,z,h){
    for(const [other,q] of this.board.bookings){
      if(other!==m && m.assignedTo!==q.owner && crosses(q.zone,m,x,z,h))return false;
    }
    for(const [owner,points] of this.lanes){
      if(owner===m || m.assignedTo===owner || m.rigLock===owner)continue;
      if(crosses(points,m,x,z,h))return false;
    }
    return true;
  }
  claim(owner,points){
    for(const [other,lane] of this.lanes)
      if(other!==owner && owner?.assignedTo!==other && intersect(points,lane))return false;
    this.lanes.set(owner,points);return true;
  }
  releaseBay(m){
    if(m.berth && this.lanes.get(m)===m.berth)this.lanes.delete(m);
    m.berth=null;
  }
  book(m,s,dt){
    if(s.booked===s.route && m.berth)return true;
    if(s.retry>0){s.retry-=dt;return false;}
    if(s.preview!==s.route){
      s.sweep=dockLane(m,s.resumeRoute===s.route?s.remaining:s.route);s.preview=s.route;
      s.remaining=s.resumeRoute=null;
      this.releaseBay(m);
    }
    if(this.claim(m,s.sweep)){
      m.berth=s.sweep;s.booked=s.route;s.queuedFor=0;s.yielding=false;
      return true;
    }
    s.retry=.36;s.queuedFor=(s.queuedFor||0)+.36;
    if(!s.yielding)this.fleet.tell?.('Waiting for another crew to clear the trailer path',m);
    s.yielding=true;
    if(s.queuedFor>65){s.done=true;this.fleet.tell?.('Trailer path still reserved. Choose another approach.',m);}
    return false;
  }
  tipZone(m){
    const a=m.towAngle??m.heading,fx=Math.sin(a),fz=Math.cos(a);
    const p=m.trailer?m.trailer.point(m.trailer.tail+.87):m.local(0,-3.05);
    const points=[-.52,.46,1.45].map(d=>({x:p.x-d*fx,z:p.z-d*fz,r:1.17}));
    for(const q of points)if(!this.clearStep(m,q.x,q.z,q.r))return 'Clear vehicles from behind the tailgate';
    if(!this.claim(m,points))return 'Another crew has the discharge area';
    m.berth=points;return '';
  }
  clearStep(m,x,z,r=this.profile(m).size.box.hx){
    for(const o of this.fleet){
      if(o===m||o.carrier||o.suspendedBy)continue;
      const q=o.root.position;
      if(Math.hypot(q.x-x,q.z-z)>(o.trailer?22:Math.max(9,(o.radius||2)+r+1)))continue;
      const sn=Math.sin(o.heading),cs=Math.cos(o.heading);
      for(const [d,w,u] of feet(o)){
        const dx=x-q.x-d*sn-u*cs,dz=z-q.z-d*cs+u*sn;
        const dist2=dx*dx+dz*dz;
        if(dist2<(w+r-.04)**2){
          if(!m)return false;
          // Another dispatched vehicle can cross while we wait. If it
          // enters our clearance buffer, allow only separating motion.
          const p=m.root.position;
          if(dist2<=(dx+p.x-x)**2+(dz+p.z-z)**2+1e-10)return false;
        }
      }
    }
    return true;
  }
  // Local staging paths use the same fleet/tool footprints as normal traffic.
  // The caller can resume the bounded search on subsequent simulation ticks.
  *approach(m,goal,blocked=[]){
    const p=m.root.position,s=m.sand,profile=this.profile(m);
    const radius=Math.max(.74,(profile.size.box?.hx||1)+.35);
    const start={x:p.x,z:p.z,g:0,rank:0,h:m.heading};
    const length=Math.hypot(goal.x-p.x,goal.z-p.z);
    const step=Math.max(.74,length/92), lim=(s.bound||s.size/2)-radius-.4;
    const discs=obstacleDiscs(m),zones=new Map(),span=4;
    const id=(i,j)=>i*65536+j;
    for(let a=0;a<discs.length;a+=3){
      const x=discs[a],z=discs[a+1],r=discs[a+2]+radius+.13;
      for(let i=Math.floor((x-r)/span);i<=Math.floor((x+r)/span);i++)
        for(let j=Math.floor((z-r)/span);j<=Math.floor((z+r)/span);j++){
          const key=id(i,j);if(!zones.has(key))zones.set(key,[]);
          zones.get(key).push({x,z,r,start2:(p.x-x)**2+(p.z-z)**2});
        }
    }
    const check=(x,z,fromX,fromZ)=>{
      if(Math.max(Math.abs(x),Math.abs(z))>lim || !this.admits(m,x,z))return false;
      if(blocked.some(a=>(x-a.x)**2+(z-a.z)**2<a.r*a.r))return false;
      for(const b of BANKS){
        const u=(x-b.x)*b.dz-(z-b.z)*b.dx,v=(x-b.x)*b.dx+(z-b.z)*b.dz;
        if(Math.abs(u)<5*b.keys.length+radius && Math.abs(v)<5+radius)return false;
      }
      const zone=zones.get(id(Math.floor(x/span),Math.floor(z/span)));
      if(zone)for(const d of zone){
        const dist2=(x-d.x)**2+(z-d.z)**2;
        if(dist2>=d.r*d.r)continue;
        // The goal always needs full space. On departure, the same
        // outward-only exception as clearStep allows a blocked replan.
        if(fromX===undefined || d.start2>=d.r*d.r ||
           dist2<=(fromX-d.x)**2+(fromZ-d.z)**2+1e-10)return false;
      }
      return s.sample(s.w,x,z)<.23;
    };
    const open=[start],seen=new Map();
    for(let n=0;n<8500 && open.length;n++){
      if(n%160===159)yield;
      let best=0;
      for(let i=1;i<open.length;i++)if(open[i].rank<open[best].rank)best=i;
      const q=open[best];open[best]=open.at(-1);open.pop();
      if(Math.hypot(goal.x-q.x,goal.z-q.z)<step*1.21 && check(goal.x,goal.z)){
        const path=[goal];
        for(let t=q;t.prev;t=t.prev)path.push(t);
        // Remove stair-steps where a clear chord fits. Keep a short
        // straight approach at the tail for wheels to line up.
        path.reverse();
        const route=[];
        let from=start;
        for(let j=0;j<path.length;){
          let to=j;
          for(let a=Math.min(path.length-1,j+12);a>j;a--){
            const dx=path[a].x-from.x,dz=path[a].z-from.z;
            const n=Math.ceil(Math.hypot(dx,dz)/.33);
            let ok=true,y=s.heightAt(from.x,from.z);
            for(let k=1;k<=n;k++){
              const x=from.x+dx*k/n,z=from.z+dz*k/n,h=s.heightAt(x,z);
              if(!check(x,z,x-dx/n,z-dz/n)||Math.abs(h-y)>.143){ok=false;break;}
              y=h;
            }
            if(ok){to=a;break;}
          }
          from=path[to];route.push(from);j=to+1;
        }
        return route;
      }
      const base=s.heightAt(q.x,q.z);
      for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++){
        if(!i&&!j)continue;
        const x=q.x+i*step,z=q.z+j*step,key=id(Math.round(x/step),Math.round(z/step));
        const h=Math.atan2(i,j),d=Math.hypot(i,j)*step;
        const cost=q.g+d+(.28+profile.drive.turnR*.27)*(1-Math.cos(h-q.h));
        if((seen.get(key)??Infinity)<=cost || !check(x,z,q.x,q.z))continue;
        const rise=Math.abs(s.heightAt(x,z)-base);
        if(rise>d*(profile.heft.track?.58:.39))continue;
        let clear=true;
        for(let t=.52;t<d;t+=.52)if(!check(q.x+t*(x-q.x)/d,q.z+t*(z-q.z)/d,q.x,q.z)){clear=false;break;}
        if(!clear)continue;
        const feel=s.groundFeel(x,z),g=cost+rise+d*(1-feel.firm)*.28;
        if((seen.get(key)??Infinity)<=g)continue;
        seen.set(key,g);
        open.push({x,z,h,g,prev:q,rank:g+Math.hypot(goal.x-x,goal.z-z)*1.17});
      }
    }
    return null;
  }
}
