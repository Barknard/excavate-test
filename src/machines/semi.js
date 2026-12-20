import {hitchAtPose} from '../framework/chassis.js';
import {motionProfiles} from '../framework/vehicle-profiles.js';
import {seatWheel,tread} from '../support.js';
import { brand as fleetPlate, emblem } from '../detail.js';
import {HITCH} from '../framework/hitch.js';
import {reverseLock,trailerYaw,trackReverse,advanceReference} from '../rig.js';
import * as T from 'three';
import { TruckBase, TRUCK_COMMON, truckWheels } from './truckbase.js';
import { CB, HEFT, BK, DK, WH, ST, CH, AMB, LR, box, rbox, rod, mats, cab, marker, cyl, tube, lamp,
  lampMarker, tailMarkers, axle, clamp, wrapAngle } from './kit.js';
import { DECK, TAIL, PIN, BOGIE, HEIGHT, RUN, Transport } from '../transport.js';

const sea=0x058487, ember=0xb93421;
function profile(kind,label){
  const motion=motionProfiles[kind],{short,speed,turnR,backing}=motion;
  return {...TRUCK_COMMON,kind,label,short,action:'transport',alwaysLit:true,
    motion,speed,turnR,pivot:motion.pin,backing,
    voice:{kind:'diesel',pitch:short?.81:.69,gain:short?.47:.51},
    halfSize:{x:1.16,y:2.65,z:short?2.35:2.81},boxOffset:{x:0,y:0,z:short?0:.46},
    discs:[[short?1.35:2.24,1.05],[.58,1.08],[PIN,1.12]],radius:short?2.5:3.32};
}
// Build both pipes into the tractor's existing mesh. Measure from the
// rear cab posts so a change in cab depth never moves a stack onto the tank.
function cabExhaust(b,root,cabBox,roof,short){
  const rear=cabBox.z-cabBox.d/2,z=rear+.02;
  const pipeX=cabBox.w/2+.126,top=roof+(short?.37:.54);
  for(const side of [-1,1]){
    const x=side*pipeX;
    // Inboard downpipe above the step, into the lower cab rather than
    // through the fuel tank behind it.
    b.add(tube([[x-side*.22,.925,z],[x-side*.082,.936,z],[x,1.015,z],[x,1.14,z]],.059,7),DK);
    b.add(cyl(.064,top-1.12,12),short?DK:ST,x,(1.12+top)/2,z);
    b.add(cyl(.086,.76,12),ST,x,1.52,z,0,0,0,false);
    for(const y of [1.16,1.88])b.add(cyl(.093,.04,12),DK,x,y,z,0,0,0,false);
    for(const y of [1.32,roof-.24]){
      const r=y<1.9?.095:.075;
      b.add(box(.17,.063,.074),DK,x-side*.108,y,z);
      b.add(cyl(r,.056,12),BK,x,y,z,0,0,0,false);
      b.f(box(.031,.036,.039),CH,x+side*(r-.004),y,z);
    }
    for(let j=0;j<5;j++)b.f(box(.009,.029,.075),DK,x+side*.082,1.45+.074*j,z);
    // Rolled steel lip and a dark bore, with the emitter on the outlet.
    b.add(cyl(.071,.05,12),CH,x,top-.025,z,0,0,0,false);
    b.add(cyl(.055,.008,12),BK,x,top,z,0,0,0,false);
    marker(root,side>0?'exhaustAt':'exhaustLeft',x,top+.005,z);
  }
}
export function tractor(root,s,paint){
  const b=new CB(), short=s.short, z=short?1.39:1.19, nose=short?2.24:3.17;
  const chrome=short?WH:CH;
  for(const side of [-1,1]){
    b.add(box(.16,.24,nose+1.92),BK,side*.46,.65,(nose-2.14)/2);
    b.add(rod(.22,.84,16),chrome,side*.84,.61,.04);
    for(const dz of [-.25,.3])b.add(rod(.235,.065,16),DK,side*.84,.61,dz);
    b.add(rbox(.44,.1,.95,.04),paint,side*.88,.98,short?1.35:2.18);
    for(let i=0;i<2;i++)b.add(box(.26,.06,.54),ST,side*1.02,.48+i*.2,.53);
    b.add(box(.46,.32,.06),BK,side*.87,.45,-2);
  }
  const d=short?1.62:1.32;
  b.add(rbox(1.92,.54,d,.09),paint,0,1.15,z);
  const cabBox={y:1.39,z,w:1.87,h:short?1.04:.9,d,frame:paint,roof:chrome,mirror:2,livery:false};
  const roof=cab(b,cabBox);
  cabExhaust(b,root,cabBox,roof,short);
  if(!short){
    b.add(rbox(1.29,.72,1.68,.13),paint,0,1.11,2.28);
    b.add(box(.08,.03,1.56),CH,0,1.47,2.3);
    for(const side of [-1,1])b.add(rod(.135,.83,12).rotateX(Math.PI/2),CH,side*.77,1.23,1.65);
  }
  b.add(rbox(2.13,.21,.22,.055),chrome,0,.49,nose);
  b.add(box(1.18,short?.63:.94,.12),chrome,0,short?.96:1.06,nose-.05);
  b.addT(box(1.06,short?.51:.83,.04),mats().grille,0,short?.96:1.06,nose+.028);
  for(let i=-3;i<=3;i++)b.add(box(.034,.07+(short?.43:.73),.04),CH,.14*i,short?.96:1.06,nose+.055);
  for(const side of [-1,1]){
    b.add(rbox(.44,.38,.26,.06),paint,side*.81,.81,nose-.1);
    lampMarker(root,side===1?0:1,lamp(b,side*.81,.84,nose+.04,1,1.22));
    b.add(box(.41,.07,d-.04),chrome,side*.782,1.28,z);
    b.add(box(.05,.08,d-.05),chrome,side*.957,1.28,z);
  }
  for(let j=-2;j<=2;j++)b.add(box(.116,.076,.12),AMB,j*.32,roof+.017,z+d*.45);
  b.add(box(1.55,.08,.25),DK,0,roof+.06,z);
  marker(root,'lightBar',0,roof+.116,z);
  b.add(box(1.32,.18,1.4),DK,0,.88,PIN);
  for(const side of [-1,1]) fleetPlate(b,side*.966,1.095,z,side>0?'x':'-x',d*.73,paint!==0xe7e8e4);
  emblem(b,0,roof+.009,z+d*.254,d*.273);
  b.build(root);truckWheels(root,true);
  for(const k of ['wFL','wFR'])root.getObjectByName(k).position.z=s.motion.frontZ;
}
function platform(root,paint,motion){
  const deck=new T.Group();deck.name='fifthWheel';root.add(deck);
  deck.position.set(0,HEIGHT,PIN);
  const b=new CB(), mid=-TAIL+DECK/2;
  b.add(box(2.86,.18,DECK),DK,0,-.16,mid);
  b.add(box(1.18,.15,1.26),BK,0,-.13,-.18);
  for(let i=-5;i<=5;i++)b.add(box(.232,.08,DECK-.1),i%2?0x966342:0xb7804d,i*.239,-.04,mid);
  for(const side of [-1,1]){
    b.add(box(.15,.27,DECK),paint,side*1.396,-.135,mid);
    b.add(box(.36,.24,DECK-1),BK,side*.78,-.32,mid+.18);
    for(let j=0;j<22;j++){
      const z=-TAIL+.3+j*.729;
      b.add(box(.034,.08,.41),j%2?WH:AMB,side*1.482,-.115,z);
      if(j%2)b.add(box(.152,.042,.16),ST,side*1.397,.01,z);
    }
    for(let j=0;j<3;j++)b.add(box(.17,.035,1.36),WH,side*1.386,.01,-TAIL+DECK*(j+.5)/3);
    for(const z of [-3.1,-10])b.add(rbox(.64,.44,1.03,.048),ST,side*1.01,-.49,z);
  }
  for(let i=0;i<=3;i++)b.add(box(2.65,.025,.115),i%3?WH:AMB,0,.002,-TAIL+.07+(DECK-.14)*i/3);
  for(const x of [-1.16,1.16])b.add(box(.39,.1,.08),LR,x,-.14,-TAIL);
  b.build(deck);
  tailMarkers(deck,{x:1.15,y:-.14,z:-TAIL-.05,rx:.84,rw:.12});
  for(let j=0;j<motion.axles;j++){
    const a=axle(deck,'bogie'+j,[1.04,-1.04],.42,.57,-motion.bogie+(j-(motion.axles-1)*.5)*motion.spacing,ST,{dual:true,independent:true});
    delete a.userData.contact;a.position.y-=HEIGHT;
  }
  const ramp=new T.Group();ramp.name='ramp';deck.add(ramp);
  const leaf=new T.Group();leaf.name='rampLeaf';ramp.add(leaf);
  const length=Math.hypot(RUN,HEIGHT)/2;
  ramp.position.set(0,0,-TAIL);ramp.rotation.x=Math.PI/2;
  leaf.position.set(0,-.135,-length);leaf.rotation.x=-Math.PI;
  for(const outer of [false,true]){
    const rails=new CB(), y=outer?.135:0;
    // The knuckle is below the running surface so the two backs nest.
    rails.add(rod(.081,2.85,12),BK,0,0,0,0,Math.PI/2,0);
    for(const side of [-1,1]){
      const x=side*.71,len=outer?length-.44:length;
      rails.add(box(1.27,.094,len-.04),DK,x,y-.061,-len/2);
      for(const dx of [-.565,.565])rails.add(box(.108,.124,len-.04),paint,x+dx,y-.072,-len/2);
      for(let j=0;j<10;j++)rails.add(box(1.19,.037,.081),j%4?ST:AMB,x,y-.009,-.12-j*(len-.24)/9);
      rails.add(rod(.096,.1,12),ST,side*1.39,0,0,0,Math.PI/2,0);
      if(outer){
        const toe=box(1.26,.111,.44),a=toe.attributes.position;
        for(let i=0;i<a.count;i++)if(a.getZ(i)<0)a.setY(i,.047+.14*a.getY(i));
        toe.computeVertexNormals();
        rails.add(toe,AMB,x,y-.057,-length+.22);
      }
    }
    rails.build(outer?leaf:ramp);
  }

}
const point=new T.Vector3(),rot=new T.Euler(),orientation=new T.Quaternion();
export function rollPair(axle,d,yaw,radius){
  // Local +X is the inside of a positive turn. Both tires stay parallel
  // to the trailer. Multi-axle groups scrub laterally on tight bends.
  for(let i=0;i<2;i++){
    const hub=axle.children[i];
    hub.rotation.x=wrapAngle(hub.rotation.x+(d-hub.position.x*yaw)/radius);
  }
}
// The same hitch, steering and anti-jackknife rules serve equipment
// trailers and end dumps. Only the body dimensions and payload differ.
export const Articulated=Base=>class extends Base {
  rig(){
    super.rig();
    this.exhaustLeft=this.part('exhaustLeft');
    this.nextLeft=false;
  }
  puff(n,size){
    // Split the existing smoke budget and alternate individual pulses.
    const half=Math.floor(n/2),extra=n%2;
    const left=half+(this.nextLeft?extra:0);
    if(extra)this.nextLeft=!this.nextLeft;
    if(left)this.particles.exhaust(this.exhaustLeft.getWorldPosition(point),left,size);
    if(n>left)super.puff(n-left,size);
  }
  collides(x,z,h){
    const state=hitchAtPose(this.tow,x,z,h,this.spec.motion);
    const limit=this.sand.bound-1.52;
    const tail=this.trailer.tail-this.trailer.bogie;
    if(Math.abs(state.x-tail*Math.sin(state.heading))>limit||Math.abs(state.z-tail*Math.cos(state.heading))>limit){
      this.blocker=null;this.holdReason='Trailer at map edge';return true;
    }
    return super.collides(x,z,h);
  }
  readyTick(...args){if(this.trailer?.locked)this.idle=0;else if(this.spec.tipper)super.readyTick(...args);}
  makeWay(o){return !this.trailer?.locked&&super.makeWay(o);}
  goTo(...a){this.backMessage="";return !this.trailer?.locked&&super.goTo(...a);}
  goPlan(p){
    if(!p.backIn && Number.isFinite(p.face)){
      const reach=this.trailer.tail-PIN;
      const tail={x:p.x-Math.sin(p.face)*reach,z:p.z-Math.cos(p.face)*reach};
      const steps=this.approachRear(tail,reach,{alignRig:true});
      Object.assign(steps[0].rear,{face:p.face,cab:{x:p.x,z:p.z},through:true});
      steps[0].x=p.x;steps[0].z=p.z;
      return steps;
    }
    if(!p.backIn)return super.goPlan(p);
    const approach=this.approachRear(p,this.trailer.tail-PIN,{backIn:true});
    if(Number.isFinite(p.face))approach[0].rear.face=p.face;
    return approach;
  }
  moveBy(d,dh,s,back){
    const t=this.trailer;
    if(t.locked){this.v=this.turn=0;return 0;}
    const bend=wrapAngle(this.heading-this.towAngle);
    const mv=s?.route?.[s.ri];
    if(d<0 && !s?.hand){
      if(mv?.d<0){
        // Reference bend advances with actual distance, including stops,
        // payload, terrain drag and the shared give-way speed limit.
        if(!s.rd){
          const a=s.ri?s.route[s.ri-1]:s.initialPose;
          s.reference={h:a.h,t:a.h-mv.bend0,L:t.bogie,x:a.x+PIN*Math.sin(a.h),z:a.z+PIN*Math.cos(a.h)};
        }
        dh=d*trackReverse(mv.k,bend,s.reference,this.tow,t.bogie,this.spec.turnR);
      }else{
        // Short unplanned moves (giving way or clearing an obstacle)
        // should unwind a bend instead of letting it grow on full lock.
        const want=clamp(-dh/Math.abs(d)*this.spec.turnR*.18,-.18,.18);
        dh=d*reverseLock(0,bend,-want,t.bogie,this.spec.turnR);
      }
    }
    const curve=Math.min(1,Math.abs(dh/Math.max(.00001,Math.abs(d)))*this.spec.turnR);
    let rolling=0;
    let share=(d<0?this.spec.backing.ratio:1)/(1+.095*t.weight+.26*Math.abs(bend)+.21*curve);
    // Ease speed at the inside corner without changing the requested curvature.
    share/=1+Math.max(0,Math.abs(bend)-1.06)*1.45;
    const cruise=mv ? Math.abs(d)*share : 0;
    if(mv && Math.sign(d)===Math.sign(mv.d)){
      const rem=Math.max(0,Math.abs(mv.d)-s.rd);
      if(this.dt>0){
        const gear=Math.sign(d);
        // Brake to rest for a direction change or a steering change that
        // must be made while stationary. Carry speed across smooth joins.
        let stopping=rem;
        for(let i=s.ri+1;i<s.route.length;i++){
          const step=s.route[i];
          if(Math.sign(step.d)!==gear||Math.abs(step.k-s.route[i-1].k)>.012)break;
          stopping+=Math.abs(step.d);
        }
        const launch=this.spec.backing.launch/(1+.10*t.weight);
        const limit=share*Math.abs(d)/this.dt;
        const brake=Math.min(this.forces?.brake??1.6,launch*1.55);
        const safe=Math.sqrt(2*brake*stopping);
        const v=Math.min(limit,(s.driveRate||0)+launch*this.dt,safe);
        share=v*this.dt/Math.max(Math.abs(d),1e-9);
        // Finishing a short ramp sample may use a fraction of the tick.
        // Preserve the commanded speed into the next sample. A real
        // traffic stop still zeroes it. Never accelerate across a shift.
        if(stopping>rem && rem<Math.abs(d)*share*this.grip)rolling=v;
      }
      share=Math.min(share,rem/Math.max(1e-9,Math.abs(d)*this.grip));
    }
    this.axleTravel=0;
    const turn=clamp(dh,-Math.abs(d)/this.spec.turnR,Math.abs(d)/this.spec.turnR);
    const ds=d*share;
    let steer=turn*share;
    if(ds>0 && Math.abs(bend)>HITCH.roll-.1 && steer*bend>0){
      // At full lock let the cab follow a safe wider circle instead
      // of stopping the entire vehicle at the maximum hitch angle.
      const limit=Math.sin(Math.abs(bend))/t.bogie+Math.max(0,HITCH.roll-Math.abs(bend))*2;
      steer=clamp(steer,-ds*limit,ds*limit);
    }
    const next=bend+steer-trailerYaw(0,ds*Math.sin(bend+steer/2),ds*Math.cos(bend+steer/2),t.bogie);
    // Never force the passive bogie sideways at the articulation stop.
    if(Math.abs(next)>HITCH.stop && Math.abs(next)>Math.abs(bend)){
      this.v=this.turn=0;this.blockT+=this.dt;return 0;
    }
    const moved=super.moveBy(d*share,steer,s,back,cruise);
    if(rolling && Math.abs(this.axleTravel)+1e-6<Math.abs(ds*this.grip))rolling=0;
    if(mv && this.dt>0)s.driveRate=moved?
      Math.max(rolling,Math.abs(this.axleTravel)/(this.dt*Math.max(.05,this.grip))):0;
    if(moved){
      if(mv?.d<0 && d<0){
        advanceReference(s.reference,this.axleTravel,mv.k);
      }
      for(const i of [2,3])rollPair(this.spins[i],this.axleTravel,this.turn,.44);
      for(let i=0;i<2;i++){
        const wheel=i?this.wFR:this.wFL,spin=this.spins[i];
        const path=Math.hypot(this.axleTravel-wheel.position.x*this.turn,(wheel.position.z-PIN)*this.turn);
        spin.rotation.x=wrapAngle(spin.rotation.x+Math.sign(moved)*path/.44);
      }
    }
    return moved;
  }
  animate(dt){
    this.animateMore(dt);
    const k=clamp(this.v && this.axleTravel ? this.turn/this.axleTravel : 0,-1/this.spec.turnR,1/this.spec.turnR),L=this.wFL.position.z-PIN;
    this.steerAxle??=0;
    const goal=this.drive?.wheelTarget??k,slew=this.spec.backing.slew;
    this.steerAxle+=clamp(goal-this.steerAxle,-slew*dt,slew*dt);
    const steer=this.steerAxle;
    this.wFL.rotation.y=Math.atan2(L*steer,1-.88*steer);
    this.wFR.rotation.y=Math.atan2(L*steer,1+.88*steer);
  }
  align(dt=0){
    // Sleeping rigs still check for an excavation under the trailer. Avoid
    // walking the complete bogie footprint every tick on a parked fleet.
    if(dt && this.quiet && !this.easing && !this.transport?.locked && this.tow){
      const p=this.root.position;
      if(this.axleCheck>0 && p.x===this.checkX && p.z===this.checkZ &&
         p.y===this.checkY && this.heading===this.checkHeading){
        this.axleCheck-=dt;return;
      }
      this.axleCheck=.09;
      this.checkX=p.x;this.checkY=p.y;this.checkZ=p.z;this.checkHeading=this.heading;
    }else this.axleCheck=0;
    this.root.updateMatrixWorld(true);
    // Use the simulation pivot in plan view. Decouple diesel shake,
    // chassis roll and squat from the path of the kingpin.
    const p=this.root.position;
    const state=hitchAtPose(this.tow,p.x,p.z,this.heading,this.spec.motion);
    // Height belongs to the suspension. The moving model cannot change
    // the trailer yaw, position or rolling distance in plan view.
    const pinY=this.deck.getWorldPosition(point).y;
    const yaw=this.tow && Math.hypot(state.px-this.tow.px,state.pz-this.tow.pz)<3?
      wrapAngle(state.heading-this.tow.heading):0;
    this.towAngle=state.heading;this.tow=state;this._feetF=-1;
    const rear=this.sand.heightAt(state.x,state.z)+HEIGHT;
    const pitch=clamp(Math.atan2(rear-pinY,this.trailer.bogie),-.29,.29);
    this.deck.parent.getWorldQuaternion(this.deck.quaternion).invert().multiply(orientation.setFromEuler(rot.set(pitch,state.heading,0,'YXZ')));
    this.deck.updateMatrixWorld(true);
    const pr=this.spec.prints,roll=state.travel/Math.cos(pitch);
    this.tireDistance=(this.tireDistance||0)+Math.abs(roll);
    const stamp=this.terrain && pr && this.tireDistance>=pr.pitch;
    if(stamp)this.tireDistance%=pr.pitch;
    const cos=Math.cos(state.heading),sin=Math.sin(state.heading);
    let lift=0;
    for(const a of this.axles){
      rollPair(a,roll,yaw,.42);
      const w=a.children[0].position.x;
      const p=point.set(0,.42-HEIGHT,a.position.z).applyMatrix4(this.deck.matrixWorld);
      const x=w*cos,z=-w*sin;
      if(stamp){
        for(const side of [-1,1]){
          const tx=p.x+side*x,tz=p.z+side*z;
          if(this.sand.inside(tx,tz,.3))this.terrain.stamp(tx,tz,state.heading,this.spec.tipper?.51:.57,pr.l,pr.a*this.heft.mark);
        }
      }
      const c=a.support??={node:a,bogie:true,py:.42-HEIGHT,xs:[w,-w],hub:[0,0,0],
        ...tread(.42,this.spec.tipper?.51:.57),r:.42,off:0,roll:0};
      lift=Math.max(lift,seatWheel(this,c,1)/(-a.position.z));
    }
    // A crest under just one bogie can exhaust suspension travel. Pitch
    // about the kingpin, preserving hitch position and independent roll.
    if(lift>.0005){
      const angle=Math.min(.29,pitch+lift/Math.cos(pitch));
      this.deck.parent.getWorldQuaternion(this.deck.quaternion).invert().multiply(orientation.setFromEuler(rot.set(angle,state.heading,0,'YXZ')));
      this.deck.updateMatrixWorld(true);
      for(const a of this.axles)seatWheel(this,a.support,1);
    }
  }
};
export class Cabover extends Articulated(TruckBase){
  static SPEC=profile('cabover','Tide · Cabover');
  constructor(o){super(o,new.target.SPEC);this.trailer=this.transport=new Transport(this);this.align();}
  static buildTemplate(s){
    const root=new T.Group(),paint=s.short?sea:ember;
    tractor(root,s,paint);platform(root,paint,s.motion);return root;
  }
  rigMore(){
    this.deck=this.part('fifthWheel');this.tail=this.part('ramp');
    this.axles=Array.from({length:this.spec.motion.axles},(_,i)=>this.part('bogie'+i));
    this.towAngle=this.heading;this.tailLeaf=this.part('rampLeaf');
  }
  workMore(){return {positions:3,deck:DECK,ramp:RUN,kingpin:PIN,bogie:BOGIE};}
  update(dt,time){
    const active=super.update(dt,time);
    this.align(dt);this.transport.step(dt);
    return active || this.transport.locked;
  }
  focusAt(){return this.transport.point(12);}
  hitPoints(){
    const pts=super.hitPoints().slice();
    for(let i=1;i<17;i+=2)pts.push(this.deck.localToWorld(new T.Vector3(0,0,-i)));
    return pts;
  }
}
export class Longnose extends Cabover{
  static SPEC=profile('longnose','Canyon · Longnose');
}
export const SEMIS=[Cabover,Longnose].map(cls=>({cls,spec:cls.SPEC,heft:HEFT[cls.SPEC.kind],actions:['drive','transport']}));
