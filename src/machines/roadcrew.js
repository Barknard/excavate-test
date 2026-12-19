import { emblem as fleetBadge } from '../detail.js';
// Three strip tools. Share the roller's lane planner, reversing and contact
// solver. Tools are sampled by distance so throughput is independent of FPS.
import * as THREE from 'three';
import { RoadRoller } from './roller.js';
import { LoadHeap } from '../loadheap.js';
import { KIND } from '../materials.js';
import { CB, BK, DK, ST, WH, OR, Y, TAU, HEFT, box, rbox, cyl, steerWheel, cab, marker, lamp, lampMarker, tailLamps, stack, mats } from './kit.js';

function spec(kind,label,speed,pitch) {
  return {...RoadRoller.SPEC, kind,label,speed,voice:{kind:'diesel',pitch,gain:.42}};
}

export class Padfoot extends RoadRoller {
  static SPEC = spec('padfoot','Padfoot Compactor',1.13,.88);
  static buildTemplate() {
    const root=super.buildTemplate(), drum=root.getObjectByName('drum'), b=new CB();
    for(let row=0;row<7;row++) for(let j=0;j<10;j++) {
      const a=(j+.5*(row%2))*TAU/10;
      b.add(box(.145,.12,.125),DK,(row-3)*.255,.575*Math.cos(a),.575*Math.sin(a),a,0,0,false);
    }
    b.build(drum);
    root.getObjectByName("front").userData.contact.radius=.639;
    const guard=new CB();
    guard.add(rbox(1.35,.105,1.04),OR,0,2.10,-.27);
    for(const x of [-.52,.52]) guard.add(box(.08,.70,.07),OR,x,1.57,.08);
    fleetBadge(guard,-.1,2.159,-.2,.71);
    guard.build(root);
    return root;
  }
  rollTool(dt,v) {
    if (!v) return .2;
    this.work=.84; this.vibOn=.25;
    this.rollAcc+=Math.abs(v);
    if(this.rollAcc<.16) return .76;
    this.rollAcc%=.16;
    this.stagger=!this.stagger;
    for(let i=-3;i<=3;i++) {
      const p=this.local(i*.255,.95+((i&1)===Number(this.stagger) ? .09 : -.09)), s=this.sand;
      if(!s.inside(p.x,p.z,.2)) continue;
      const g=s.materialAt(p.x,p.z);
      const cohesive=g===KIND.clay || g===KIND.greyclay || g===KIND.silt || g===KIND.soil;
      s.packAt(p.x,p.z,.16,cohesive ? .98 : .76,cohesive ? .72 : .23);
      if(cohesive) this.terrain?.stamp(p.x,p.z,this.heading,.12,.11,.18);
    }
    return .8;
  }
}

// A hydrostatic chassis with a front hopper or a mid-mounted milling rotor.
class StripMachine extends RoadRoller {
  static buildTemplate(S) {
    const hopper=S.kind==='spreader', paint=hopper ? 0x159b92 : OR;
    const root=new THREE.Group(), b=new CB(), z=hopper?-.52:.56;
    b.add(rbox(1.55,.51,3.19),paint,0,.79,0);
    b.add(box(1.62,.14,3.12),DK,0,1.07,0);
    cab(b,{y:1.14,z,w:1.33,h:1.12,d:1.10,frame:paint,roof:WH});
    const hood=hopper?-1.32:-.78;
    b.add(rbox(1.34,.53,hopper ? .49:1.18),paint,0,1.36,hood);
    const exhaust=stack(b,.61,1.61,hood,.70);
    for(const sign of [-1,1]) {
      b.addT(box(.028,.29,hopper ? .38:.88),mats().grille,sign*.68,1.35,hood);
      b.add(box(.1,.16,3.12),WH,sign*.78,.91,0);
      b.add(box(.31,.08,.78),DK,sign*.89,.52,z);
      for(const at of [-1.12,1.12]) b.add(rbox(.52,.10,1.04),paint,sign*.79,1.06,at);
      lampMarker(root,sign>0?1:0,lamp(b,sign*.55,2.16,z+.60));
    }
    tailLamps(b,root,.56,.82,-1.62,.18,.09,'in');
    marker(root,'beaconAt',-.44,2.36,z-.22);
    marker(root,'exhaustAt',...exhaust);
    const rotor=new THREE.Group(); rotor.name='toolRotor';
    rotor.position.set(0,hopper ? .40:.29,hopper?1.35:0);
    const t=new CB();
    t.add(cyl(hopper ? .13:.285,1.91,16).rotateZ(Math.PI/2),DK);
    for(let i=0;i<13;i++) for(let j=0;j<4;j++) {
      const a=i*.47+j*TAU/4,r=hopper ? .14:.30;
      t.add(box(.115,.08,.065),ST,(i-6)*.147,Math.cos(a)*r,Math.sin(a)*r,a,0,0,false);
    }
    t.build(rotor); root.add(rotor);
    if(hopper) {
      b.add(box(1.96,.15,1.24),DK,0,1.14,.88);
      for(const sign of [-1,1]) {
        b.add(box(.09,.78,1.34),paint,sign*.91,1.47,.88,0,0,-sign*.31);
        b.add(box(1.79,.73,.085),paint,0,1.47,.88+sign*.605,sign*.13,0,0);
      }
      b.addT(box(1.84,.14,.05),mats().hazard,0,1.48,1.56);
    } else {
      for(const sign of [-1,1]) {
        b.add(rbox(.17,.63,1.08),paint,sign*.97,.43,0);
        b.add(cyl(.215,.08,16).rotateZ(Math.PI/2),DK,sign*1.075,.40,0);
        b.addT(box(.025,.14,.9),mats().hazard,sign*1.07,.70,0);
      }
      b.add(rbox(1.99,.24,.97),OR,0,.68,0);
      b.addT(box(1.43,.15,.04),mats().hazard,0,.78,1.61);
    }
    b.build(root);
    for (const z of [-1.13,1.13]) for (const x of [-.82,.82])
      steerWheel(root, (z>0?'nose':'rear')+(x>0?'R':'L'), x,.49,.36,z,Math.sign(x),Y);
    return root;
  }
  rig() {
    this.wheels=['noseL','noseR','rearL','rearR'].map(name=>({
      hub:this.part(name), spin:this.part(name+'Spin')
    }));
    this.rotor=this.part('toolRotor');
    if (this.spec.kind==='spreader') {
      this.chips=new LoadHeap({w:1.61,l:1.01,nx:13,nz:9,cap:CHIPS,fullH:.45,wallH:.61});
      this.loadMesh=this.chips.mesh;
      this.loadMesh.name='loadMesh';
      this.loadMesh.position.set(0,1.22,.375);
      this.root.add(this.loadMesh);
    }
  }
  animate(dt) {
    // The chassis turns about its centre. Each tyre steers round its
    // own kingpin, with the inside tyre tracing the shorter arc.
    const k=THREE.MathUtils.clamp(this.kappa,-1/this.spec.turnR,1/this.spec.turnR);
    this.steerVis+=(k-this.steerVis)*(1-Math.exp(-dt*9));
    const delta=this.travel-(this.lastTravel || 0);
    this.lastTravel=this.travel;
    for (const {hub,spin} of this.wheels) {
      const a=1-hub.position.x*this.steerVis, b=hub.position.z*this.steerVis;
      hub.rotation.y=Math.atan2(b,a);
      spin.rotation.x+=delta*Math.hypot(a,b)/.49;
    }
    this.rotor.rotation.x+=dt*this.work*(this.chips?7:18);
    if(this.chips) {
      this.chips.sync(this.aggregate || 0,.04,KIND.crushedstone);
      this.chips.draw();
    }
    else this.rotor.position.y=.41-.12*this.work;
  }
  rollTool(dt,v) {
    if (!v) return .2;
    this.work=.9;
    this.rollAcc+=Math.abs(v);
    if(this.rollAcc<.13) return .82;
    this.rollAcc%=.13;
    for(let i=-4;i<=4;i++) {
      const p=this.local(i*.207,this.chips?1.35:0);
      if(this.sand.inside(p.x,p.z,.27)) this.applyStrip(p.x,p.z);
    }
    return .82;
  }
}

export class Reclaimer extends StripMachine {
  static SPEC=spec('reclaimer','Road Reclaimer',1.04,.79);
  applyStrip(x,z) {
    const s=this.sand, g=s.materialAt(x,z);
    if([KIND.rock,KIND.redrock,KIND.snow,KIND.concrete,KIND.mud,KIND.peat,KIND.asphaltemulsion].includes(g)) return;
    const got=s.cutBelow(x,z,.175,s.heightAt(x,z)-.075,.32,this.mo,{steep:true,bevel:0});
    if(!got) return;
    const mix=[KIND.asphalt,KIND.gravel,KIND.cobbles,KIND.crushedstone,KIND.rubble].includes(this.mo.mat);
    if (mix) this.audio?.touch('gravel',x,z,.38);
    s.addMound(x,z,.225,got,this.mo.v,mix?KIND.roadbase:this.mo.mat,true);
    if(Math.random()<.07) this.particles?.dust({x,y:s.heightAt(x,z)+.04,z},1);
  }
}

const CHIPS=210;
export class Spreader extends StripMachine {
  static SPEC=spec('spreader','Chip Spreader',1.28,1.03);
  constructor(opts) { super(opts); this.aggregate=CHIPS; }
  applyStrip(x,z) {
    const s=this.sand, g=s.materialAt(x,z);
    // Refill by driving the hopper across a gravel stockpile.
    if((this.refilling || this.aggregate<CHIPS*.35) && this.aggregate<CHIPS && (g===KIND.gravel || g===KIND.crushedstone) && s.pack[s.cellAt(x,z)]<115) {
      this.refilling=true;
      this.aggregate+=s.cutBelow(x,z,.20,s.heightAt(x,z)-.09,Math.min(.4,CHIPS-this.aggregate),this.mo);
      return;
    }
    this.refilling=false;
    if(!this.aggregate || g===KIND.crushedstone || s.sample(s.w,x,z)>.03) return;
    const amount=Math.min(.092,this.aggregate);
    s.addMound(x,z,.178,amount,.04,KIND.crushedstone,true);
    this.aggregate-=amount;
    this.audio?.touch('gravel',x,z,.23);
  }
}

export const ROAD_CREW=[Padfoot,Reclaimer,Spreader].map(cls=>({
  cls, spec:cls.SPEC, heft:HEFT[cls.SPEC.kind],
  actions:['drive','survey',cls===Padfoot?'roll':cls===Reclaimer?'reclaim':'spread']
}));
