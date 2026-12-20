import * as T from 'three';
import {base,anchors,inspect,cranePose,swingPoint,isCrane,polar} from './lifts.js';
import {reachError} from './framework/lifting.js';
import {outer,pipeSection,drain,clean,patch,wearCell} from './crossings.js';
import {KIND} from './materials.js';

const smooth=t=>t*t*(3-2*t);
const clamp=x=>Math.max(0,Math.min(1,x));
const Y=new T.Vector3(0,1,0),tmp=new T.Vector3(),anchor=new T.Vector3();
const lerp=(a,b,t)=>a+t*(b-a);
function hardware(scene,q){
  const mesh=new T.Group();
  const D=new T.Vector3(q.b.x-q.a.x,q.b.y-q.a.y,q.b.z-q.a.z);
  const l=D.length(),rock=new T.MeshStandardMaterial({color:0x999791,roughness:.97,side:T.DoubleSide});
  const bore=new T.MeshStandardMaterial({color:0x292e30,side:T.DoubleSide,roughness:1});
  const ring=new T.MeshStandardMaterial({color:0xc5bfad,roughness:.88});
  const add=(r,h,at,m)=>{
    const a=new T.Mesh(new T.CylinderGeometry(r,r,h,24,1,true),m);
    a.position.y=at;a.castShadow=true;a.receiveShadow=true;mesh.add(a);
  };
  add(outer/2,l,0,rock);add(.20,l,0,bore);
  for(const side of [-1,1]){
    add(.266,.115,side*(l*.5-.055),ring);
    const rim=new T.Mesh(new T.RingGeometry(.20,.266,24),ring);
    rim.rotation.x=Math.PI/2;rim.position.y=side*l*.5;mesh.add(rim);
  }
  for(let j=-l*.5+1.5;j<l*.5-.2;j+=1.5)add(.25,.057,j,ring);
  mesh.quaternion.setFromUnitVectors(Y,D.normalize());mesh.position.copy(q.mid);
  mesh.name='Reinforced concrete culvert';scene.add(mesh);
  return mesh;
}
function straps(scene){
  const r=new T.Group(),web=new T.MeshStandardMaterial({color:0xff801d,roughness:.82});
  const geo=new T.CylinderGeometry(.029,.029,1,6);
  r.add(new T.Mesh(geo,web),new T.Mesh(geo,web));scene.add(r);r.visible=false;return r;
}
export class Environment {
  constructor(e,scene){
    this.e=e;this.scene=scene;this.pipes=[];this.jobs=null;this.storm=null;
    this.road=new Map();this.damaged=new Set();this.cursor=0;this.bands=[];
    this.web=straps(scene);this.meshes=new Map();this.work=0;
    this.at=p=>e.fleet.supplies.site(p.x,p.z);
  }
  snapshot(){
    return {pipes:this.pipes,storm:this.storm,road:this.road,damaged:this.damaged,jobs:this.jobs,work:this.work};
  }
  restore(r){
    if(!r)return;
    Object.assign(this,r);this.bands=[...this.road.values()];
    for(const q of this.pipes)this.meshes.set(q,hardware(this.scene,q));
    if(this.jobs)this.lock(this.jobs);
  }
  tell(msg){this.message=msg;this.e.fleet.tell(msg);return false;}
  controls(action){
    const e=this.e,S=e.fleet.supplies,c=e.input.machine;
    action('Order pipe ('+S.pipe+')',()=>{S.order('pipe');return 'Pipe delivered. Cut a trench and select either crane.';});
    action(this.pick?'Cancel pipe':'Place pipe',()=>{
      if(this.pick){this.pick=null;return 'Placement cancelled';}
      if(!isCrane(c))return 'Select a crane first, then choose Place pipe.';
      if(this.jobs || c.vehicleLift || c.rigLock || c.held || c.task || c.drive)return 'Park the crane and free the hook.';
      if(!S.pipe)return 'Order a manufactured pipe first.';
      this.pick={c};document.querySelector('#stockyard').close();
      this.tell('Pipe placement · choose the upstream end of the trench');return this.message;
    },!!this.pick);
    action('Storm test',()=>{
      if(this.storm)return 'Storm in progress · '+Math.ceil(this.storm.left)+' s left';
      this.pick={rain:true};document.querySelector('#stockyard').close();
      this.tell('Choose a point upstream for 25 seconds of storm runoff');return this.message;
    },!!this.storm);
    if(this.pipes.length){
      action('Inspect crossing',()=>this.report(this.closest()));
      action('Clear silt',()=>{
        const q=this.closest(),v=clean(q,this.at(q.a));
        return 'Cleared '+(v*1000).toFixed(1)+' L to bank. '+this.report(q);
      });
    }
    action('Patch road',()=>{
      if(!this.damaged.size)return 'No worn paving to repair.';
      if(!S.stock[KIND.asphalt])return 'Order hot mix to patch the road.';
      let amount=0;
      for(const key of this.damaged){
        const cell=this.road.get(key),s=this.at(cell);
        amount+=patch(s,s.cellAt(cell.x,cell.z),cell,S.stock);
        if(cell.loss<1e-8)this.damaged.delete(key);
        if(!S.stock[KIND.asphalt])break;
      }
      return amount?'Patched with '+(amount*e.sand.dx**2*1000).toFixed(1)+' L hot mix.':'Drain, thaw or rebuild the damaged road first.';
    });
  }
  closest(){
    const t=this.e.cam.target,d=q=>Math.hypot(q.mid.x-t.x,q.mid.z-t.z);
    return this.pipes.reduce((a,b)=>d(a)<d(b)?a:b);
  }
  report(q){
    const status=q.buried?'Uncover the pipe mouths':q.blocked?'Remove log at mouth':q.ice>.05?'Icing':
      q.spill?'Overtopping':q.cover<.12?'Backfill the centre, keep ends open':'Covered';
    return status+' · '+(q.flow*1000).toFixed(0)+' L/s · '+Math.round(q.clog*100)+'% silt · '+(q.scour*1000).toFixed(1)+' L scoured';
  }
  tap(p){
    if(!this.pick)return false;
    if(!p || !this.e.sand.inside(p.x,p.z,1.4)){this.tell('Choose a spot on the ground');return true;}
    const {c,a,rain}=this.pick;
    if(rain){
      this.pick=null;this.storm={x:p.x,z:p.z,left:25,water:0};
      this.tell('Storm runoff · 25 s');return true;
    }
    if(c!==this.e.input.machine){this.pick=null;return false;}
    if(!a){this.pick.a={x:p.x,z:p.z};this.tell('Choose the other end along the same trench');return true;}
    this.pick=null;this.place(c,a,p);return true;
  }
  stop(c){
    if(this.pick){this.pick=null;this.tell('Placement cancelled');return true;}
    if(!this.jobs||this.e.fleet[this.jobs.c]!==c)return false;
    this.jobs.cancel=true;return true;
  }
  place(c,a,b){
    const F=this.e.fleet,s=this.e.sand,S=F.supplies;
    if(!isCrane(c)||c.drive||c.steps?.length||c.orders?.length||c.target||c.vehicleLift||c.rigLock||c.held||
       c.lifting||c.task||c.assignedTo||F.travel?.driving(c)||this.jobs)return this.tell('Park the crane and free the hook');
    if(!S.pipe)return this.tell('Order pipe in Site supplies');
    const q=pipeSection(s,a,b);
    if(typeof q==='string')return this.tell(q);
    if(this.pipes.some(p=>Math.hypot(q.mid.x-p.mid.x,q.mid.z-p.mid.z)<(q.l+p.l)*.32))return this.tell('Keep crossings apart');
    const pads=anchors(c),support=inspect(c,pads),o=base(c);
    if(!support)return this.tell('Firm up the crane pads before placement');
    const dx=(b.z-a.z)/q.l,dz=-(b.x-a.x)/q.l;
    const side=(q.mid.x-o.x)*dx+(q.mid.z-o.z)*dz<0?-1:1;
    const start={x:q.mid.x+side*dx*1.55,z:q.mid.z+side*dz*1.55,yaw:0};
    if(!s.inside(start.x,start.z,.5))return this.tell('Leave room to stage the pipe alongside');
    const lane=[...pads];let top=-Infinity;
    for(let j=0;j<=4;j++){
      const p=swingPoint(o,start,{...q.mid,yaw:0},j/4,0);
      const error=reachError(c,polar(o,p).r,q.kg,support);
      if(error)return this.tell(error);
      for(let i=-.5;i<=.501;i+=.1){
        const x=p.x+(b.x-a.x)*i,z=p.z+(b.z-a.z)*i;
        if(!s.inside(x,z,.29)||!F.mind.clearStep(null,x,z,.31))return this.tell('Clear the trench and adjacent staging space');
        if(j===0||j===4)lane.push({x,z,r:.94});
        top=Math.max(top,s.heightAt(x,z)-(q.b.y-q.a.y)*i);
      }
    }
    start.y=top+.28;
    if(top+2.8>o.y+(c.kind==='crane'?5.32:12.6))return this.tell('Move to a higher crane pad');
    if(!F.mind.claim(c,lane))return this.tell('Another crew is using this lane');
    S.pipe--;this.lock({q,c:F.indexOf(c),lane,start,t:0,high:top+1.35});
    this.tell('Placing culvert · Stop returns unplaced pipe');return true;
  }
  lock(job){
    this.jobs=job;const c=this.e.fleet[job.c];
    c.rigLock=c;c.parked=false;c.voice?.start?.();this.e.fleet.mind.lanes.set(c,job.lane);
    this.meshes.set(job.q,hardware(this.scene,job.q));
  }
  rig(dt){
    const j=this.jobs,F=this.e.fleet,c=F[j.c],{q,start,high}=j;
    const mesh=this.meshes.get(q);
    if(j.t<8 && !j.cancel && !inspect(c,anchors(c))){
      if(!j.paused)this.tell('Placement paused · restore pad support or Stop to return the pipe');
      j.paused=true;return;
    }
    j.paused=false;j.t+=dt;
    if(j.cancel && j.t<8){j.t=8;j.returned=true;F.supplies.pipe++;mesh.visible=false;}
    const t=j.t,u=smooth(clamp((t-4)/2.25));
    const pos=swingPoint(base(c),start,{...q.mid,yaw:0},u,t<4?
      lerp(start.y,high,smooth(clamp((t-2.5)/1.5))):lerp(high,q.mid.y,smooth(clamp((t-6.25)/1.75))));
    mesh.position.copy(pos);
    const k=smooth(Math.min(clamp(t/2.5),clamp((10.5-t)/2.5)));
    c.voice?.setMotion?.(t>4&&t<6.25?.68:0,Math.min(1,Math.abs((j.height??pos.y)-pos.y)/dt));
    j.height=pos.y;c.voice?.setEngine?.(.46,true);
    const apex=cranePose(c,pos,1.41,dt,k);c.work=.7;c.voice?.setWork?.(.7);
    this.web.visible=t>=2.45&&t<8;
    if(this.web.visible)this.web.children.forEach((strap,i)=>{
      mesh.localToWorld(anchor.set(0,(i?.28:-.28)*q.l,0));
      strap.position.copy(anchor).lerp(apex,.5);tmp.subVectors(apex,anchor);
      strap.scale.y=tmp.length();strap.quaternion.setFromUnitVectors(Y,tmp.normalize());
    });
    if(t>=10.5){
      if(j.returned){this.scene.remove(mesh);this.meshes.delete(q);this.tell('Pipe returned to stock');}
      else{this.pipes.push(q);this.tell('Pipe seated · backfill and pave across the middle. Leave both ends clear.');}
      if(c.kind==='mobilecrane'){c.yaw=c.out=c.extension=0;c.elevation=.028;c.rope=1.34;c.animate(dt);}
      c.rigLock=null;c.work=0;c.voice?.setWork?.(0);c.voice?.stop?.();F.mind.lanes.delete(c);this.jobs=null;
    }
  }
  roadCell(s,k,stage){
    if(stage!==7)return;
    const id=s.layers.key(k),old=this.road.get(id);
    if(old){old.loss=0;this.damaged.delete(id);return;}
    const q={id,x:(s.ox||0)+(k%s.n+.5-s.n/2)*s.dx,z:(s.oz||0)+(Math.floor(k/s.n)+.5-s.n/2)*s.dx,loss:0};
    this.road.set(id,q);this.bands.push(q);
  }
  traffic(m,d){
    if(!this.road.size || !d || (m.wearDist=(m.wearDist||0)+Math.abs(d))<.15)return;
    m.wearDist=0;
    const p=m.root.position,a=m.heading,w=(m.halfSize?.x||1)*.8;
    for(const side of [-1,1]){
      const x=p.x+side*w*Math.cos(a),z=p.z-side*w*Math.sin(a);
      const s=this.e.sand.inside(x,z)?this.e.sand:this.e.sand.far?.sites?.activeAt(x,z);
      if(!s)continue;
      const k=s.cellAt(x,z),q=this.road.get(s.layers.key(k));
      if(!q)continue;
      wearCell(s,k,q,(m.forces?.pressure||1)*(1+2*(m.forces?.slip||0)));
      if(q.loss>0)this.damaged.add(q.id);
    }
  }
  update(dt){
    if(this.jobs)this.rig(dt);
    const r=this.storm;
    if(r){
      const v=dt*(.11+.57*Math.sin(Math.PI*r.left/25)**2);
      const s=this.e.sand;s.addWater(r.x,r.z,1.16,v/s.dx**2);
      r.water+=v;r.left-=dt;
      if(r.left<=0){this.work+=r.water;this.storm=null;this.tell('Storm ended · '+r.water.toFixed(1)+' m³ runoff');}
    }
    for(const q of this.pipes)drain(q,this.at,dt);
    const n=this.bands.length,count=Math.min(120,Math.ceil(n*dt*.6));
    for(let i=0;i<count;i++){
      const cell=this.bands[this.cursor++%n];
      const s=this.e.sand.inside(cell.x,cell.z)?this.e.sand:this.e.sand.far?.sites?.activeAt(cell.x,cell.z);
      if(!s)continue;
      wearCell(s,s.cellAt(cell.x,cell.z),cell,0,dt*n/count);
      if(cell.loss>0)this.damaged.add(cell.id);
    }
    return !!(this.jobs||r||this.pipes.some(q=>q.flow));
  }
}
