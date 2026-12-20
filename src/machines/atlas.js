import * as T from 'three';
import {ATLAS_CHART,onSite,propReach} from '../framework/lifting.js';
import { wordmark } from '../detail.js';
import {Machine} from './machine.js';
import {TRUCK_COMMON} from './truckbase.js';
import {CB,BK,DK,ST,WH,CH,AMB,LR,HEFT,box,rbox,pin,cyl,torus,cab,lamp,marker,lampMarker,steerWheel,wrapAngle,clamp} from './kit.js';

const paint=0xf5ac13, accent=0xcc4124, axleZ=[4.83,3.53,2.23,.88,-.88,-2.23,-3.53,-4.83];
const pivot=-2.35, high=3.36, closed=9.55, stow=.028;
const group=(parent,name,x,y,z)=>{
  const g=new T.Group();g.name=name;g.position.set(x,y,z);parent.add(g);return g;
};
const feet=[[-1,-3.02],[1,-3.02],[-1,3.02],[1,3.02]];
const spec={...TRUCK_COMMON,kind:'mobilecrane',action:'lift',label:'Atlas 8 · Heavy mobile crane',
  speed:2.24,turnR:7.35,pivot:0,radius:6.95,foot:{l:4.63,w:1.21},
  halfSize:{x:1.6,y:3.96,z:6.87},boxOffset:{x:0,y:0,z:.37},
  discs:[-5,-3,-1,1,3,5,6].map(z=>[z,1.6]),hits:[-5,-2,1,4,6].map(z=>[0,1.56,z]),
  prints:{...TRUCK_COMMON.prints,at:axleZ.flatMap(z=>[[-1.27,z],[1.27,z]]),w:.45},
  voice:{kind:'diesel',pitch:.66,gain:.49}};
const easing=k=>k*k*(3-2*k);
const smooth=(dur,fn)=>({k:'anim',dur,fn(k){fn(easing(k));this.work=.78;return .78;}});

export class Atlas extends Machine{
  static SPEC=spec;
  constructor(options){super(options,spec);}
  static buildTemplate(){
    const root=new T.Group(),b=new CB();
    b.add(rbox(2.83,.79,12.8,.1),DK,0,1.04,.08);
    b.add(rbox(3.09,.23,12.62,.055),paint,0,1.4,.12);
    for(const side of [-1,1]){
      b.add(box(.12,.24,12.35),BK,side*1.47,1.23,.05);
      for(let j=0;j<8;j++){
        const z=axleZ[j];
        steerWheel(root,'ax'+side+'_'+j,side*1.27,.591,.48,z,side,WH);
        b.add(box(.19,.11,1.13),paint,side*1.48,1.33,z);
        b.add(box(.04,.09,.19),AMB,side*1.558,1.25,z);
      }
      for(let i=0;i<4;i++)b.add(box(.17,.08,.66),CH,side*1.47,.56+i*.22,5.83);
      for(let j=-2;j<=2;j++)b.add(box(.16,.25,.09),WH,side*.9+.19*j,.92,-6.37,0,0,-.45);
      b.add(box(.53,.19,.12),LR,1.13*side,1.28,-6.36);
      lampMarker(root,side>0?0:1,lamp(b,1.05*side,1.15,6.5));
    }
    b.add(rbox(2.91,.42,1.82,.085),accent,0,1.54,5.54);
    cab(b,{livery:false,y:1.72,z:5.55,w:2.87,h:1.03,d:1.78,frame:accent,roof:WH,mirror:2});
    b.add(box(1.17,.23,.1),BK,0,1.31,6.5);
    b.add(rbox(2.68,.7,2.5,.05),paint,0,1.88,2.43);
    for(let side of [-1,1])for(let j=0;j<11;j++)b.add(box(.045,.4,.074),DK,side*1.35,1.91,1.49+j*.17,.16);
    // Fixed on the carrier, so the perimeter stays marked as the house slews.
    for(const side of [-1,1]){
      marker(root,side<0?'corner0':'corner1',side*1.29,2.84,6.21);
      b.add(cyl(.13,.32),DK,side*1.39,1.65,-6.01);
      marker(root,side<0?'corner2':'corner3',side*1.39,1.81,-6.01);
    }
    marker(root,'exhaustAt',1.26,2.35,1.46);
    b.add(cyl(1.4,.48,32),BK,0,1.7,pivot);
    b.build(root);
    feet.forEach(([side,z],i)=>{
      const leg=group(root,'jack'+i,side*1.3,1.02,z),a=new CB();
      a.add(cyl(.22,.98),accent,0,0,0);
      a.add(cyl(.156,.73),CH,0,-.47,0);
      a.add(rbox(.85,.14,.85,.05),DK,0,-.89,0);
      a.add(box(.48,.12,.48),WH,0,.49,0);
      a.build(leg);
      const strut=group(root,'beam'+i,side*1.05,1.14,z),f=new CB();
      f.add(box(1,.32,.43),paint,side*.5,0,0);f.build(strut);
    });
    const house=group(root,'super',0,high,pivot),c=new CB();
    c.add(rbox(3.06,.55,4.74,.13),paint,0,-1.14,-.38);
    for(let j=0;j<4;j++)c.add(rbox(3.12,.37,1.54,.08),j===3?accent:DK,0,-.76+j*.395,-2.47);
    for(let j=-3;j<=3;j++)c.add(box(.17,.32,.07),WH,j*.4,.42,-3.23,0,0,.49);
    cab(c,{x:1.04,y:-.93,z:1.11,w:1.13,h:1.38,d:1.61,frame:paint,roof:WH,mirror:1});
    c.add(pin(.47,1.71),CH,0,0,0);
    for(let j=0;j<2;j++)c.add(pin(.36,1.96),BK,0,-.32,-.83-.67*j);
    // Wound winch cable, drum flanges, guards, service ladder and slew bolts.
    for(const z of [-.83,-1.50]){
      for(let i=-6;i<=6;i++)c.add(pin(.366,.067),i%2?ST:DK,i*.078,-.32,z);
      for(const sx of [-1,1])c.add(pin(.41,.062),paint,sx*.57,-.32,z);
    }
    for(const sx of [-1,1]){
      for(let j=0;j<5;j++)c.add(box(.04,.56,.04),DK,1.49*sx,-.6,-1.69+j*.43);
      c.add(box(.06,.06,1.87),WH,1.49*sx,-.29,-.85);
      for(let j=0;j<4;j++)c.add(pin(.066,.14),CH,sx*1.555,-.76+j*.395,-2.47);
    }
    for(let j=0;j<6;j++)c.add(box(.05,.04,.48),ST,-1.55,-1.09+.22*j,1.41);
    for(const z of [1.16,1.66])c.add(box(.04,1.54,.04),DK,-1.55,-.45,z);
    for(let i=0;i<20;i++){
      const h=i*Math.PI/10;c.add(cyl(.055,.08,6),CH,1.31*Math.sin(h),-1.36,1.31*Math.cos(h));
    }
    c.build(house);
    for(const sx of [-1,1]){
      const a=new CB(),ram=group(house,'ram'+sx,sx*.48,-.98,.51);
      a.add(cyl(.105,.62,12),DK,0,.31,0);
      a.add(cyl(.09,.40,12),CH,0,.8,0);
      a.add(cyl(.124,.054,12),paint,0,.606,0);
      a.build(ram);
    }
    const boom=group(house,'luff',0,0,0);
    for(let i=0;i<5;i++){
      const arm=group(boom,'tube'+i,0,0,0),a=new CB(),w=1.01-.144*i;
      a.add(rbox(w,w,closed,.064),i===0?paint:i===4?accent:WH,0,0,closed/2);
      a.add(rbox(w+.1,w+.1,.41,.045),BK,0,0,closed-.27);
      a.add(box(w+.11,w+.11,.095),paint,0,0,closed-.27);
      if(!i)for(const side of [-1,1]){
        wordmark(a,side*.511,0,7.59,side>0?'x':'-x',2.44);
        a.add(box(.055,.41,3.43),DK,side*.51,0,4.43);
        for(let j=0;j<6;j++)a.add(box(.06,.38,.19),paint,.514*side,0,3.32+j*.45,.43);
      }
      for(const sx of [-1,1]){
        a.add(box(.025,.07,closed-.68),ST,sx*(w/2+.005),w*.32,(closed-.68)/2);
        a.add(pin(.065,.067),CH,sx*(w+.09)/2,0,closed-.37);
      }
      if(i===4){
        a.add(pin(.3,.82),DK,0,0,closed);
        for(let j=-2;j<=2;j++)a.add(pin(.33,.075),j%2?ST:BK,j*.14,0,closed);
        for(const sx of [-1,1]){
          a.add(rbox(.09,.73,.83,.04),paint,sx*.412,0,closed-.07);
          a.add(pin(.133,.14),ST,sx*.43,0,closed);
          a.add(pin(.067,.155),BK,sx*.43,0,closed);
        }
      }
      a.build(arm);
    }
    const rope=group(house,'wire',0,0,0),w=new CB();
    for(const side of [-1,1])w.add(cyl(.027,1,6),BK,.124*side,-.5,0);
    w.build(rope);
    const hook=group(house,'block',0,0,0),h=new CB();
    h.add(rbox(.57,.52,.42,.075),accent,0,.56,0);
    h.add(pin(.175,.61),CH,0,.58,0);
    h.add(torus(.17,.052,13,6),BK,0,.16,0);h.build(hook);
    return root;
  }
  rig(){
    this.house=this.part('super');this.boom=this.part('luff');this.wire=this.part('wire');this.block=this.part('block');
    this.rams=[this.part('ram-1'),this.part('ram1')];
    this.segments=Array.from({length:5},(_,i)=>this.part('tube'+i));
    this.jacks=feet.map((_,i)=>[this.part('jack'+i),this.part('beam'+i)]);
    this.axles=axleZ.flatMap((z,i)=>[-1,1].map(side=>{const w=this.part('ax'+side+'_'+i);return {z,side,w,spin:w.children[0]};}));
    this.yaw=0;this.elevation=stow;this.extension=0;this.out=0;this.rope=1.34;this.tip=new T.Vector3();
    this.animate(.016);
  }
  get props(){return this.fleet.props||this.extras;}
  get anchored(){return !!(this.held || this.out>.001 || this.lifting);}
  workProfile(){return {reach:[ATLAS_CHART.min,ATLAS_CHART.max],supports:8.7,boom:ATLAS_CHART.boom};}
  levelK(){return this.out;}
  readyTick(){if(this.anchored)this.idle=0;}
  makeWay(o){return !this.anchored && super.makeWay(o);}
  goTo(...args){return !this.anchored&&super.goTo(...args);}
  moveBy(...args){return this.anchored?0:super.moveBy(...args);}
  onStop(){
    if(this.held)this.props.release(this.held);
    this.held=null;this.lifting=false;this.out=this.yaw=this.extension=0;this.elevation=stow;this.rope=1.34;
    this.fleet.mind.lanes.delete(this);this.animate(.016);
  }
  hookHint(x,z){return this.held?null:this.props?.hookable(x,z,1)?'hook':null;}
  plan(target){
    const prop=this.held, item=prop||this.props?.hookable(target.x,target.z,1.15);
    if(!item){this.note?.('Hook · Tap a loose rock, stick or log');return [];}
    const at=prop?target:item, base=this.local(0,pivot);
    const x=at.x-base.x,z=at.z-base.z,r=Math.hypot(x,z);
    const reach=propReach(this,item.spec);
    if(prop && (!onSite(this.sand,at.x,at.z,.65) || !this.fleet.mind.clearStep(this,at.x,at.z,item.spec.r||.55) ||
      Math.hypot(at.x-this.root.position.x,at.z-this.root.position.z)<3.2)){
      this.note?.('Choose an open landing spot');return [];
    }
    if(r<3.5||r>reach){this.note?.('Move the carrier · hook radius 3.5–'+reach+' m');return [];}
    const s=this.sand,p=this.root.position;
    const pads=feet.map(([side,z])=>({...this.local(side*4.3,z),r:.66}));
    if(pads.some(q=>!onSite(s,q.x,q.z,.6)||Math.abs(s.heightAt(q.x,q.z)-p.y)>.49||
      s.sample(s.w,q.x,q.z)>.06||s.groundFeel(q.x,q.z).firm<.25||!this.fleet.mind.clearStep(this,q.x,q.z,.58))||
      !this.fleet.mind.claim(this,pads)){
      this.note?.('Find firm, level ground · allow 9 m for outriggers');return [];
    }
    const yaw=wrapAngle(Math.atan2(x,z)-this.heading);
    const len=Math.max(closed,Math.hypot(r,7.6)),elev=Math.acos(r/len);
    const liftY=p.y+high+Math.sin(elev)*len;
    const pickupY=(prop?s.heightAt(at.x,at.z):item.y)+item.spec.h+.045;
    const low=liftY-pickupY;
    if(low<1.3){this.note?.('Boom needs more clearance');if(!prop)this.fleet.mind.lanes.delete(this);return [];}
    this.lifting=true;
    const initial=this.yaw,da=wrapAngle(yaw-initial),angle=this.elevation,ext=this.extension;
    const pickX=at.x,pickZ=at.z;
    const a=[];
    if(!prop)a.push(smooth(1.55,k=>this.out=k));
    a.push(smooth(Math.max(1.85,Math.abs(da)*2.35,Math.abs(len-closed-ext)/3.2),k=>{
      this.elevation=angle+(elev-angle)*k;
      this.yaw=initial+da*k;
      this.extension=ext+(len-closed-ext)*k;
    }),smooth((low-1.34)/2.6+.22,k=>this.rope=1.34+(low-1.34)*k),
    {k:'call',fn:()=>{
      if(prop){this.held=null;this.props.release(item);}
      else if(item.st==='out'&&Math.hypot(item.x-pickX,item.z-pickZ)<1.12){
        this.props.hold(item);this.held=item;
        this.note?.('Load secured · tap the landing spot');
      }
    }},smooth((low-1.34)/2.2+.18,k=>this.rope=low+(1.34-low)*k));
    a.push({k:'call',fn:()=>{if(this.held)this.steps.splice(0,2);}},smooth(Math.max(1.85,Math.abs(yaw)*2.35,(len-closed)/3.2),k=>{
      if(this.held)return;
      this.extension=(len-closed)*(1-k);this.elevation=elev+(stow-elev)*k;this.yaw=yaw*(1-k);
    }),smooth(1.4,k=>{if(!this.held)this.out=1-k;}),
    {k:'call',fn:()=>{this.lifting=false;if(!this.held)this.fleet.mind.lanes.delete(this);}});
    return a;
  }
  animate(dt){
    const k=this.v?this.kappa:0;
    this.steerVis+=(k-this.steerVis)*Math.min(1,dt*6);
    for(const {z,side,w,spin} of this.axles){
      w.rotation.y=Math.atan2(z*this.steerVis,1-side*1.27*this.steerVis);spin.rotation.x=this.travel/.591;
    }
    for(let i=0;i<4;i++){
      const [leg,beam]=this.jacks[i],side=feet[i][0];
      leg.position.x=side*(1.3+3*this.out);leg.position.y=1.31-.35*this.out;beam.scale.x=.25+3*this.out;
    }
    this.house.rotation.y=this.yaw;this.boom.rotation.x=-this.elevation;
    for(let i=1;i<5;i++)this.segments[i].position.z=i*this.extension/4;
    const length=closed+this.extension;
    for(const ram of this.rams){
      const y=.98+3.55*Math.sin(this.elevation),z=3.55*Math.cos(this.elevation)-.51;
      ram.rotation.x=Math.atan2(z,y);ram.scale.y=Math.hypot(y,z);
    }
    this.wire.position.set(0,length*Math.sin(this.elevation),length*Math.cos(this.elevation));
    const speed=Math.min(1,Math.abs(this.rope-(this.lastWire??this.rope))/Math.max(.001,dt)/1.4);
    this.lastWire=this.rope;
    this.voice?.machinery?.('hoist',speed*(this.held||this.vehicleLift||this.rigLock?.89:.57),.86+.22*speed);
    this.wire.scale.y=Math.max(.08,this.rope-.5);
    this.block.position.copy(this.wire.position);this.block.position.y-=this.rope;
    if(this.held){
      const t=this.held;
      this.block.localToWorld(this.tip.set(0,-t.spec.h,0));
      t.x=this.tip.x;t.y=this.tip.y;t.z=this.tip.z;t.obj.position.copy(this.tip);
    }
  }
}
export const ATLAS={cls:Atlas,spec,heft:HEFT.mobilecrane,actions:['drive','lift']};
