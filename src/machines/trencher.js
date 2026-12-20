import * as THREE from 'three';
import * as D from '../detail.js';
import { CompactCrawler, CRAWLER, buildCrawler } from './crawler.js';
import { CHAIN as P, engagement, pullLine, chainBite } from '../trenching.js';
import { BK, CB, DK, ST, WH, OR, HEFT, TAU, box, rbox, pin, cab, marker,
  lamp, lampMarker, tailLamps, stack, tube, Ram, ease, wrapAngle } from './kit.js';

const TR = {
  ...CRAWLER, kind:'trencher', label:'Chain Trencher', action:'trench',
  steer:'track', speed:1.54, turnRate:1.26, radius:2.96,
  voice:{kind:'tracks',pitch:1.06,gain:.43},
  halfSize:{x:1.29,y:2.04,z:2.04},boxOffset:{x:-.19,y:0,z:.9},
  discs:[[-.48,.95],[.48,1.07],[1.15,.85],[1.99,.46],[2.63,.29]],
  hits:[[0,1,0],[0,.98,-.77],[0,.59,1.1],[0,.9,1.9],[0,1.1,2.69]]
};
const ink=0x26323d, red=0xbe4b24;
function joint(root,name,x,y,z) {
  const part=new THREE.Group(); part.name=name; part.position.set(x,y,z); root.add(part);
  return part;
}

export class Trencher extends CompactCrawler {
  static SPEC=TR;
  constructor(context){super(context,TR);}
  workProfile() {
    return {...P,reach:engagement(P).reach,workRadius:P.width/2,stand:engagement(P).reach};
  }

  static buildTemplate() {
    const root=new THREE.Group(), b=new CB();
    buildCrawler(b,root);
    b.add(rbox(1.59,.2,2.05),ink,0,.51,-.02);
    b.add(rbox(1.5,.46,1.7,.09),OR,0,.78,-.17);
    b.add(rbox(1.48,.36,.39,.065),red,0,.84,-.91);
    b.addT(box(1.25,.13,.025),'hazard',0,.84,-1.114);
    cab(b,{x:.19,y:.97,z:-.27,w:.97,h:.85,d:1.1,roof:WH,frame:ink,mirror:2,lever:true});
    b.add(rbox(.45,.47,1.33),red,-.5,1.06,-.16);
    D.louvres(b,-.731,1.12,-.24,1,.26,'-x');
    D.fuelCap(b,-.5,1.3,.25);
    const exhaust=stack(b,-.51,1.26,-.65,.55);
    marker(root,'exhaustAt',...exhaust);
    marker(root,'beaconAt',.51,1.91,-.65);
    for(const side of [-1,1]){
      const x=side*.75,axis=side>0?'x':'-x';
      D.brand(b,x+side*.008,.78,-.14,axis,1.09);
      b.add(box(.24,.08,1.69),ink,x,.58,-.15);
      b.add(rbox(.18,.45,.54),red,side*.37,.78,.77);
      b.add(pin(.21,.125),ST,side*.44,P.pivotY,P.pivotZ);
      D.boltRing(b,side*.505,P.pivotY,P.pivotZ,axis,.134,7,.84);
      lampMarker(root,side>0?1:0,lamp(b,side*.56,.92,.69,1,.87));
      b.add(tube([[side*.24,.94,.28],[side*.52,1.06,.48],[side*.48,.72,.87]],.032),BK);
    }
    tailLamps(b,root,.55,.65,-1.10,.13,.07,'in');
    // Guard above the discharge screw. The open end is on the operator's left.
    b.add(rbox(1.14,.082,.53),OR,-.86,.65,P.pivotZ);
    b.addT(box(1.08,.085,.018),'hazard',-.86,.62,P.pivotZ+.27);
    b.build(root);
    const screw=joint(root,'screw',0,.298,P.pivotZ), q=new CB();
    q.add(pin(.079,1.29),ink,-.84,0,0);
    for(let i=0;i<38;i++){
      const a=i*TAU*3/38;
      q.add(box(.052,.184,.13),ST,-.34-i*.028,.143*Math.cos(a),.143*Math.sin(a),a,-.23,0,false);
    }
    q.build(screw);
    const boom=joint(root,'bar',0,P.pivotY,P.pivotZ), a=new CB();
    a.add(rbox(.263,.25,P.length,.04),ink,0,0,P.length/2);
    for(const sign of [-1,1]) a.add(box(.22,.065,P.length),BK,0,sign*.149,P.length/2);
    for(const side of [-1,1]){
      a.add(rbox(.046,.195,P.length-.11),OR,side*.148,0,P.length/2);
    }
    for(const z of [0,P.length]){
      a.add(pin(.164,.324),BK,0,0,z);
      a.add(pin(.112,.35),ST,0,0,z);
      a.add(pin(.067,.37),red,0,0,z);
    }
    a.build(boom);
    return root;
  }

  rig() {
    super.rig();
    this.bar=this.part('bar');this.screw=this.part('screw');
    this.tooth=new THREE.Vector3();this.chute=new THREE.Vector3();
    this.liftAnchor=new THREE.Vector3(0,1.02,.39);this.link=new THREE.Vector3();
    this.lift=new Ram(this.model,.052,.57,OR,[-.21,.21]);
    this.phase=0;this.spin=0;this.volume=0;this.tick=0;
    this.teeth=new THREE.InstancedMesh(new THREE.BoxGeometry(.295,.092,.108),
      new THREE.MeshStandardMaterial({color:0x505965,roughness:.87}),32);
    this.teeth.frustumCulled=false;this.bar.add(this.teeth);
    this.setBar(P.stow);this.moveChain(0);
  }
  setBar(a) {
    this.bar.rotation.x=a;
    this.link.set(0,P.pivotY+.74*(-Math.sin(a))+.115*Math.cos(a),P.pivotZ+.74*Math.cos(a)+.115*Math.sin(a));
    this.lift.set(this.liftAnchor,this.link);
  }
  moveChain(distance) {
    const L=P.length,r=P.tooth-.046,arc=Math.PI*r,total=2*(L+arc);
    this.phase=(this.phase+distance)%total;
    this.screw.rotation.x-=distance/.19;
    const d=this.dummy;
    for(let i=0;i<this.teeth.count;i++){
      const t=(total*i/this.teeth.count+this.phase)%total;
      let z,y,a;
      if(t<L){z=t;y=r;a=0;}
      else if(t<L+arc){a=(t-L)/r;z=L+r*Math.sin(a);y=r*Math.cos(a);}
      else if(t<2*L+arc){z=2*L+arc-t;y=-r;a=Math.PI;}
      else{a=Math.PI+(t-2*L-arc)/r;z=r*Math.sin(a);y=r*Math.cos(a);}
      d.position.set((i%2?1:-1)*.117,y,z);
      d.rotation.set(a,0,0);d.updateMatrix();this.teeth.setMatrixAt(i,d.matrix);
    }
    this.teeth.instanceMatrix.needsUpdate=true;
  }
  animate(dt) {
    if(this.spin)this.moveChain(dt*this.spin*P.chainSpeed);
    this.chainContact=Math.max(0,(this.chainContact||0)-dt);
    this.voice?.machinery?.('chain',this.spin*(this.chainContact?.86:.16),.68+.37*this.spin-.1*(1-(this.slow||1)));
  }
  cut(dt) {
    this.tick+=dt;
    if(this.tick<P.interval-1e-8)return;
    const s=this.sand;
    this.bar.localToWorld(this.tooth.set(0,0,P.length));
    this.model.localToWorld(this.chute.set(-P.outlet,.28,P.pivotZ));
    const tip=this.tooth;
    const resistance=s.inside(tip.x,tip.z,P.width)?s.biteFraction(s.cellAt(tip.x,tip.z),P.depth*.42):.5;
    this.slow=Math.max(.31,Math.min(1,resistance*1.68));
    this.spin=.71+.29*this.slow;
    this.work=1.06-.36*this.slow;
    while(this.tick>=P.interval-1e-8){
      const v=chainBite(s,tip,this.chute,P.interval,P);
      if(v>.0001){this.chainContact=.17;this.lastCut={x:tip.x,z:tip.z};}this.volume+=v;
      this.tick-=P.interval;
    }
  }
  retract() {
    return {k:'anim',dur:.81,fn(t,dt,step){
      step.from??=this.bar.rotation.x;
      this.setBar(step.from+(P.stow-step.from)*ease(t));
      this.spin=1-t;this.slow=1;this.tick=0;
    }};
  }
  onStop() {
    this.spin=0;this.tick=0;
    if(this.bar.rotation.x>P.stow+.001)this.steps.push(this.retract());
  }
  planArea(area) {
    const st=this.planStroke;
    // The shared approach planner moves the first lane to a brush edge.
    // A narrow cutter works the actual centre line, never that offset.
    if(st && Number.isFinite(st.ex)){
      const x=st.x0??st.x,z=st.z0??st.z;
      if(Math.hypot(st.ex-x,st.ez-z)>.35)return [{x,z,to:{x:st.ex,z:st.ez}}];
    }
    return this.planPasses(area,20,{ext0:0,ext1:0,cap:1}).slice(0,1);
  }
  plan(mark) {
    const [fx,fz]=this.fwd();
    const run=pullLine(mark,mark.to||{x:mark.x-4*fx,z:mark.z-4*fz});
    if(!run)return [];
    const {approach,finish,angle,heading}=run;
    return [
      {k:'drive',...approach,face:heading,tol:.105,must:true},
      {k:'call',fn(){
        const p=this.root.position;
        if(Math.hypot(p.x-approach.x,p.z-approach.z)>.25 || Math.abs(wrapAngle(this.heading-heading))>.1){
          this.steps.length=0;return;
        }
        this.volume=mark.priorVolume??0;this.tick=0;this.spin=1;
      }},
      {k:'anim',dur:1.58,fn(t,dt){
        this.setBar(P.stow+(angle-P.stow)*ease(Math.min(1,t*1.18)));
        this.cut(dt);return .95;
      }},
      {k:'drive',...finish,rev:true,work:true,pass:true,straight:true,speed:P.feed,tol:.06,
        maxT:30+Math.hypot(finish.x-approach.x,finish.z-approach.z)*6,
        tool(dt,v,step){
          if(this.steps[0]!==step || Math.abs(wrapAngle(this.heading-heading))>.17){
            this.steps=[this.retract()];this.drive=null;
          } else if(v<0)this.cut(dt);
          return .93;
        }},
      this.retract()
    ];
  }
}

export const RECIPE={cls:Trencher,spec:TR,heft:HEFT.trencher,actions:['drive','survey','trench']};
