import {KIND} from './materials.js';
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
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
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
  constructor(sand,fleet){
    this.s=sand;this.fleet=fleet;this.mind=fleet.mind;
    const panel=this.panel=document.createElement('div');
    panel.id='road-project';
    panel.style.cssText='position:fixed;top:66px;left:50%;transform:translateX(-50%);z-index:7;max-width:88vw;width:max-content;background:#20282cf2;color:#fff6d9;font:600 14px system-ui;padding:9px 14px;border-radius:12px;box-shadow:0 3px 10px #0004;';
    panel.hidden=true;panel.innerHTML='<span></span> <button type="button" aria-label="Stop road project" style="background:#ffcb53;border:0;border-radius:7px;padding:6px 10px;margin-left:8px;color:#272113;font-weight:bold">Stop</button><progress style="display:block;width:100%;height:7px;accent-color:#ffc23d;margin-top:5px" max="8"></progress>';
    panel.querySelector('button').onclick=()=>this.stop();
    this.speed=1;
    const rate=document.createElement('button');
    rate.style.cssText='margin:0 6px;padding:6px 9px;border:0;border-radius:6px;font-weight:bold;';
    rate.type='button';rate.title='Change road crew speed';rate.textContent='1×';
    rate.onclick=()=>{this.speed=this.speed===1?3:this.speed===3?6:1;rate.textContent=this.speed+'×';};
    panel.insertBefore(rate,panel.lastChild);this.rate=rate;
    document.body.appendChild(panel);
  }
  tell(msg,value){
    if(this.last===msg)return;
    this.last=msg;clearTimeout(this.hide);
    const p=this.panel;p.hidden=false;
    p.firstChild.textContent=msg;this.rate.hidden=!this.active;
    p.lastChild.style.display=value==null?'none':'block';
    p.lastChild.value=value??0;
    p.querySelector('button').hidden=!this.active;
    if(!this.active)this.hide=setTimeout(()=>{p.hidden=true;this.last=''},4600);
  }
  start(points){
    if(this.active){this.tell('Finish or stop the current road',this.stage);return false;}
    const s=this.s,pts=sample(points,.2);
    const fail=msg=>{this.tell(msg);return false;};
    if(pts.length<2||lengthOf(pts)<5.9)return fail('Draw at least 6 m of road');
    if(lengthOf(pts)>60.1)return fail('Build in sections of up to 60 m');
    const fleet=this.fleet;
    for(const p of pts){
      if(!s.inside(p.x,p.z,3.3))return fail('Centre the route in the work area first');
      if(inBank(p.x,p.z,3))return fail('Leave clearance around the bins');
      if(s.sample(s.w,p.x,p.z)>.12)return fail('Drain the route before grading');
      if(!this.mind.clearStep(null,p.x,p.z,2.9))return fail('Move equipment clear of the route');
      p.y=s.heightAt(p.x,p.z);
    }
    // Check exactly the same footprint that the grader will touch.
    for(let i=0;i<pts.length;i++){
      const {cells}=roadCells(s,pts[i],pts[i+1]||pts[i-1]);
      for(const {k} of cells)if(s.w[k]>.12)return fail('Drain the route and shoulders before grading');
    }
    const crew=new Map();
    for(const kind of new Set(passes.map(p=>p[0]))){
      const m=fleet.filter(m=>m.kind===kind && !m.load&&!m.incoming&&this.mind.idle(m))
        .sort((a,b)=>dist(a.root.position,pts[0])-dist(b.root.position,pts[0]))[0];
      if(!m)return fail('Need an idle '+kind+' for this road');
      crew.set(kind,m);
    }
    if(!this.mind.claim(this,pts.filter((_,i)=>!(i%5)).map(p=>({x:p.x,z:p.z,r:2.8}))))return fail('Keep the loading lane clear');
    for(const m of crew.values())this.mind.reserve(this,m);
    // Average over 2 m to remove wheel ruts without flattening the hills.
    pts.forEach((p,i)=>{const a=pts.slice(Math.max(0,i-5),i+6);p.grade=a.reduce((t,x)=>t+x.y,0)/a.length;});
    this.pts=pts;this.crew=crew;this.active=true;this.stage=0;
    this.centre=pts[pts.length>>1];this.next();return true;
  }
  next(){
    if(this.stage>=passes.length){this.stop('Road complete · 8 passes');return;}
    this.pass=passes[this.stage];this.m=this.crew.get(this.pass[0]);
    const m=this.m;
    this.home={x:m.root.position.x,z:m.root.position.z,h:m.heading};
    this.find=this.mind.approach(m,this.pts[0]);
    this.mode='approach';this.track=[];this.cursor=0;this.i=0;this.seen=new Set();
    this.stuck=0;this.status();
  }
  status(){
    const progress=this.i/this.pts.length;
    const label=this.mode==='return'?'Clearing lane':this.mode==='approach'?'Approaching':Math.floor(100*progress)+'%';
    this.tell((this.stage+1)+'/8 · '+this.pass[1]+' · '+label,this.stage+progress);
  }
  stop(msg){
    if(this.crew)for(const m of this.crew.values()){
      this.mind.release(this,m);
      m.v=m.turn=m.kappa=m.work=0;m.reversing=false;
      if(m.kind==='dumptruck'){m.tilt=0;m.animateMore(.016);}
      if(m.kind==='grader')m.bladeT=1;
      m.voice?.setWork(0);m.voice?.stop();m.state='asleep';m.idle=0;m.parked=false;
      m.animate(.016,0);m.root.userData.drawn=0;
    }
    this.mind.lanes.delete(this);
    this.active=false;this.crew=this.m=null;this.last='';clearTimeout(this.hide);this.panel.hidden=true;
    if(msg)this.tell(msg);
  }
  work(i){
    const pts=this.pts,s=this.s,p=pts[i],q=pts[i+1]||pts[i-1],m=this.m;
    const {cells,cx,cz,r}=roadCells(s,p,q);
    const [kind,,width,g,depth,pack]=this.pass;
    let used=0;
    for(const {k,d} of cells){
      if(this.seen.has(k)||d>width/2)continue;
      this.seen.add(k);
      if(kind==='grader'){
        const y=Math.max(s.rock?.[k]??.05,p.grade+.035-.023*d);
        const diff=y-s.h[k];s.h[k]=y;
        if(diff<0)s.lose(k,-diff);else s.cover(k,g,diff);
        if(s.mat[k]===KIND.grass)s.setGround(k,KIND.soil);
      }else if(depth){
        s.h[k]+=depth;s.cover(k,g,depth);used+=depth;
        s.m[k]=g===KIND.asphalt?.01:.09;
      }else if(this.stage>1){
        // Densification shortens the lift while keeping the interface fixed.
        const course=passes[this.stage-1];
        if(s.mat[k]!==course[3])continue;
        const settle=course[4]*.105*Math.max(0,1-s.pack[k]/255);
        s.h[k]-=settle;
        if(s.top[k]>0)s.top[k]=Math.max(.005,s.top[k]-settle);
      }
      s.pack[k]=pack;
    }
    if(used){
      m.load=Math.max(0,m.load-used);m.loadK[g]=m.load;
    }
    s.wakeCells(cx-r,cz-r,cx+r,cz+r);
  }

  tick(dt,time){
    if(!this.active)return false;
    dt*=this.speed;
    const m=this.m,profile=this.mind.profile(m).drive;
    if(this.find){
      const result=this.find.next();if(!result.done)return true;
      if(!result.value){this.stop('Route blocked · clear the approach and redraw');return false;}
      this.find=null;
      // Return over the reserved path. Reload at the supply point on long lifts.
      this.track=[this.home,...result.value];
      this.cursor=1;
      this.depart();
    }
    const pos=m.root.position;
    const returning=this.mode==='return',work=this.mode==='work',path=work?this.pts:this.track;
    const goal=path[this.cursor],d=dist(pos,goal);
    const want=d<.008?m.heading:Math.atan2(goal.x-pos.x,goal.z-pos.z)+(returning?Math.PI:0);
    const error=wrap(want-m.heading),rate=profile.spinsInPlace?1.56:1.12;
    const turn=Math.max(-rate*dt,Math.min(rate*dt,error));
    const speed=Math.min(work?1.8:3.3,profile.speed*(work?1:1.65));
    const step=Math.min(d,dt*speed*Math.max(0,Math.cos(error)));
    const dx=d?(goal.x-pos.x)*step/d:0,dz=d?(goal.z-pos.z)*step/d:0;
    if(!this.mind.clearStep(m,pos.x+dx,pos.z+dz)){
      this.stuck+=dt;
      if(this.stuck>1)this.tell('Waiting · clear the work lane',this.stage);
      if(this.stuck>18)this.stop('Road paused by traffic · clear the lane and redraw');
      return true;
    }
    if(this.stuck>1)this.status();
    this.stuck=0;
    pos.x+=dx;pos.z+=dz;m.heading=wrap(m.heading+turn);
    m.v=returning?-step:step;m.turn=turn;m.reversing=returning;
    m.kappa=step>.002?Math.max(-.4,Math.min(.4,turn/m.v)):0;
    m.travel+=m.v;m.trackMove?.(m.v,turn);
    m.work=work?.86:.23;m.placeOnGround(.6);
    if(m.kind==='grader')m.bladeT=work?0:1;
    if(m.kind==='dumptruck')m.tilt=Math.max(0,Math.min(.64,m.tilt+(work?dt:-dt)));
    m.animate(dt,time);m.voice?.setWork(m.work);
    if(d-step>.008)return true;
    if(work){
      if(this.cursor===this.i){this.work(this.i++);this.status();}
      this.cursor++;
      if(this.cursor>=this.pts.length || (this.pass[4] && m.load<12 && this.i===this.cursor)){
        this.track.push(...this.pts.slice(1,this.cursor));
        if(this.track.length===2 && this.cursor<2)this.track[1]=this.pts[0];
        this.cursor=this.track.length-2;this.mode='return';this.status();
      }
    }else if(returning){
      if(--this.cursor<0){
        if(Math.abs(wrap(this.home.h-m.heading))>.03){
          this.cursor=0;m.heading=wrap(m.heading+Math.max(-dt*1.2,Math.min(dt*1.2,wrap(this.home.h-m.heading))));return true;
        }
        m.v=m.turn=m.work=0;m.voice?.stop();m.state='asleep';
        if(this.i<this.pts.length){
          this.track.length=this.approachLength;this.cursor=1;this.mode='approach';this.depart();
        }else{
          if(m.kind==='dumptruck'){m.load=0;m.loadK.fill(0);m.tilt=0;m.animateMore(.016);}
          this.stage++;this.next();
        }
      }
    }else if(++this.cursor>=path.length){this.mode='work';this.cursor=0;this.status();}
    return true;
  }
  depart(){
    const m=this.m;
    this.approachLength=this.track.length;
    m.state='working';m.voice?.start();m.lights=1;
    if(this.pass[4]){
      const [,,,g,depth]=this.pass;
      const volume=(this.pts.length-this.i)*.2*this.pass[2]*depth/this.s.dx**2;
      m.receive(Math.min(m.capacity-m.load,volume*1.08+12),g===KIND.asphalt?.01:.09,g);
    }
    this.status();
  }
}
