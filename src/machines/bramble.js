import { emblem as fleetBadge } from '../detail.js';
import * as THREE from 'three';
import { RoadRoller } from './roller.js';
import { KIND, GROUND } from '../materials.js';
import { LAMPS } from '../lights.js';
import { CB, HEFT, cyl, torus, sphere, tube, rbox, marker, clamp } from './kit.js';

const enamel=0xed5b16, brass=0xffb22b, ink=0x213235, cream=0xffefbf;
const sides=[-1,1];
const loam=new Set([KIND.soil,KIND.sand,KIND.coarsesand,KIND.peat,KIND.silt,KIND.clay,KIND.greyclay]);
function joint(parent,name,x,y,z) {
  const o=new THREE.Group(); o.name=name; o.position.set(x,y,z); parent.add(o); return o;
}
const oval=(x,y,z)=>sphere(1,20,12).scale(x,y,z);
const sin=Math.sin;
const up=new THREE.Vector3(0,1,0);
// The two links are aligned to a solved knee. Build them along local Y.
function link(parent,name,length,top){
  const group=joint(parent,name,0,0,0),b=new CB();
  b.add(cyl(.096,length,10),ink,0,length/2,0);
  b.add(cyl(.146,length*.64,8,.122),top?enamel:brass,0,length*.37,0);
  b.add(cyl(.15,.055,8),cream,0,length*.58,0);
  b.add(cyl(.075,length*.35,10),0xafb9b2,0,length*.79,0);
  b.add(oval(.16,.15,.16),ink);
  b.add(oval(.102,.10,.102),brass,.096,0,0);
  b.build(group);
}
// Two draw calls for a bounded trail. Plants disappear if their soil is cut away.
export class Meadow {
  constructor(scene,sand) {
    this.s=sand; this.sites=[]; this.cursor=0; this.timer=0;
    this.pose=new THREE.Object3D();
    this.stems=new THREE.InstancedMesh(cyl(.014,.18,5).translate(0,.09,0),new THREE.MeshLambertMaterial({color:0x43853a}),420);
    this.heads=new THREE.InstancedMesh(new THREE.IcosahedronGeometry(.067,0).scale(1,.64,1).translate(0,.18,0),new THREE.MeshLambertMaterial(),420);
    for(const m of [this.stems,this.heads]) {m.count=0;m.frustumCulled=false;scene.add(m);}
    this.colors=[0xffb12c,0xff6850,0xffed98,0xfff6db,0xc995ff].map(c=>new THREE.Color(c));
  }
  sprout(x,z){
    const i=this.cursor++%420;
    this.sites[i]={x:x+.22*sin(i*25.97),z:z+.21*sin(i*4.74),age:0,scale:.68+.57*Math.abs(sin(i*14.5))};
  }
  update(dt) {
    if(!this.sites.length || (this.timer-=dt)>0) return;
    const step=.09-this.timer; this.timer=.09;
    const p=this.pose,s=this.s;
    let n=0;
    for(let i=0;i<this.sites.length;i++){
      const a=this.sites[i]; if(!a || !s.inside(a.x,a.z,.3)) continue;
      const k=s.cellAt(a.x,a.z);
      if(s.mat[k]!==KIND.grass || s.w[k]>.05){this.sites[i]=null; continue;}
      a.age=Math.min(1,a.age+step);
      p.position.set(a.x,s.heightAt(a.x,a.z),a.z);
      p.scale.setScalar(a.scale*(LAMPS.reduced?1:a.age));
      p.rotation.set(.24*sin(i),i*.73,.18*sin(i*9));p.updateMatrix();
      this.stems.setMatrixAt(n,p.matrix);this.heads.setMatrixAt(n,p.matrix);
      this.heads.setColorAt(n++,this.colors[(i*7)%5]);
    }
    for(const m of [this.stems,this.heads]){m.count=n;m.instanceMatrix.needsUpdate=true;}
    if(n) this.heads.instanceColor.needsUpdate=true;
  }
}

export class Bramble extends RoadRoller {
  static SPEC={...RoadRoller.SPEC,kind:'bramble',label:'Bramble',speed:1.76,turnR:1.2,
    prints:null,press:null,dust:null,radius:2.2,halfSize:{x:1.9,y:2.52,z:1.99},
    voice:{pitch:1.28,gain:.18,kind:'small'},
    discs:[[.62,1.54],[-.62,1.54]],hits:[[0,.76,0],[0,1.67,0],[1.17,.65,0],[-1.17,.65,0],[0,1,1.31]]};
  static buildTemplate(){
    const root=new THREE.Group(),b=new CB(),h=joint(root,'orchard',0,0,0);
    b.add(rbox(1.48,.56,2.53,.19),ink,0,.86,0);
    b.add(rbox(1.67,.38,2.58,.15),enamel,0,1.13,0);
    b.add(cyl(.87,.19,24,.79),brass,0,1.35,-.08);
    b.add(cyl(.75,.08,24),0x66412a,0,1.45,-.08);
    const glass=new THREE.Mesh(new THREE.SphereGeometry(.786,24,16,0,Math.PI*2,0,Math.PI/2),
      new THREE.MeshPhongMaterial({color:0x80ffe4,transparent:true,opacity:.24,shininess:95,depthWrite:false}));
    glass.scale.y=1.26;glass.position.set(0,1.43,-.08);h.add(glass);
    for(let i=0;i<6;i++){
      const a=i*Math.PI/3;
      const arch=Array.from({length:9},(_,j)=>{
        const v=j*Math.PI/16;
        return [.8*Math.cos(v)*sin(a),1.43+sin(v),-.08+.8*Math.cos(v)*Math.cos(a)];
      });
      b.add(tube(arch,.026),brass);
    }
    b.add(cyl(.18,.065,12),ink,0,2.43,-.08);
    b.add(cyl(.136,.059,12),brass,0,2.48,-.08);
    // A living specimen under the observation dome and twin seed cartridges.
    for(let i=0;i<7;i++){
      const a=i*2.4,r=i*.047,x=sin(a)*r,z=Math.cos(a)*r-.08,y=2.15-i*.071;
      b.add(tube([[0,1.45,-.08],[x*.48,y-.17,z],[x,y,z]],.026,6),0x548422);
      for(const d of sides)b.add(oval(.157,.065,.092),i%2?0x559e26:0xb4e430,x+.113*d,y,z,0,a*.1,d*.63);
      if(i%3===0)b.add(oval(.081,.091,.081),0xff5530,x,y+.095,z);
    }
    b.add(rbox(1.1,.56,.64,.2),cream,0,1.11,1.29);
    b.add(rbox(.97,.39,.28,.128),ink,0,1.16,1.51);
    for(const d of sides){
      b.add(oval(.097,.113,.06),0x6fffe7,d*.235,1.17,1.637);
      b.add(tube([[d*.37,1.25,1.19],[d*.57,1.62,1.25],[d*.66,1.75,1.42]],.031),ink);
      b.add(oval(.068,.068,.068),brass,d*.66,1.75,1.42);
      b.add(cyl(.296,.94,12,.23),cream,d*.45,1.05,-1.19);
      for(const y of [.67,1.36,1.52])b.add(cyl(.303,.08,12),brass,d*.45,y,-1.19);
      const arm=joint(h,'sow'+d,d*.42,.65,-1.13),c=new CB();
      c.add(tube([[0,0,0],[d*.14,-.14,-.28],[d*.68,-.19,-.33]],.077),ink);
      c.add(cyl(.15,.29,10,.095),enamel,d*.68,-.27,-.33);
      c.build(arm);
      for(let j=0;j<3;j++){
        const id=d+'_'+j;
        link(root,'thigh'+id,.84,true);
        link(root,'shin'+id,1.09,false);
        const foot=joint(root,'foot'+id,0,0,0),q=new CB();
        q.add(cyl(.204,.13,10,.17),ink,0,-.045,0);
        q.add(cyl(.177,.065,10,.096),enamel,0,.05,0);
        q.build(foot);
      }
    }
    marker(h,'beaconAt',0,1.5,-1.07);
    for(const d of sides) fleetBadge(b,d*.45,1.565,-1.19,.39);
    b.build(h);
    return root;
  }
  rig(){
    this.seeded=0;this.open=0;this.stride=0;this.orchard=this.part('orchard');
    this.legs=[];this.arms=[];
    for(const d of sides){
      this.arms.push(this.part('sow'+d));
      for(let j=0;j<3;j++){
        const id=d+'_'+j;
        this.legs.push({d,j,upper:this.part('thigh'+id),lower:this.part('shin'+id),foot:this.part('foot'+id)});
      }
    }
    this.animate(0);
  }
  afterMove() {}
  puff() {}
  workProfile() {return {drumWidth:3.2};}
  rollTool(dt,v) {
    if(!v) return .16;
    this.rollAcc+=Math.abs(v); this.work=.8;
    if(this.rollAcc>.19){
      this.rollAcc%=.19;
      const s=this.sand;
      for(const side of [-1,0,1]){
        const {x,z}=this.local(side*(1+.11*sin(this.travel*2.5)),-.78);
        if(!s.inside(x,z,.84)) continue;
        const count=s.treat(x,z,.68,KIND.grass,0,loam);
        this.seeded+=count;
        if(count>0) this.meadow?.sprout(x,z);
      }
    }
    return .64;
  }
  animate(dt){
    if(!this.steps[0]?.work || !this.v)this.work=0;
    // Two tripod groups touch down per metre of gait.
    const beat=Math.floor(this.travel*2);
    if(this.lastBeat!==undefined && this.lastBeat!==beat && this.v){
      const {x,z}=this.root.position;
      this.audio?.touch?.(this.sand.sample(this.sand.w,x,z)>.03?'water':GROUND[this.sand.materialAt(x,z)].name,x,z,.15);
    }
    this.lastBeat=beat;
    const k=1-Math.exp(-dt*10);
    this.open+=((this.work>.1?1:0)-this.open)*k;
    this.stride+=(Math.min(1,Math.abs(this.v)/Math.max(.001,dt)*1.7)-this.stride)*k;
    this.orchard.position.y=.036*this.stride*sin(this.travel*4*Math.PI);
    this.arms.forEach((a,i)=>a.rotation.y=sides[i]*(1-this.open)*1.47);
    for(const {j,d,upper,lower,foot} of this.legs){
      const phase=((this.travel+(j+(d>0?1:0))*.5)%1+1)%1;
      const swing=phase<.5?0:sin(phase*2*Math.PI-Math.PI);
      const reach=(phase<.5?.25-phase:phase-.75)*this.stride*clamp(1-d*this.kappa*1.3,.45,1.45);
      const hip=upper.position.set(d*.64,.9+this.orchard.position.y,(1-j)*.82);
      const toe=foot.position.set(d*(j===1?1.68:1.4),.115+.29*swing*this.stride,(1-j)*1.25+reach);
      const axis=new THREE.Vector3().subVectors(toe,hip),len=axis.length();axis.normalize();
      const out=new THREE.Vector3(d,0,(1-j)*.29);
      out.addScaledVector(axis,-axis.dot(out)).normalize();
      const t=(.84**2-1.09**2+len**2)/(2*len);
      const knee=lower.position.copy(hip).addScaledVector(axis,t).addScaledVector(out,Math.sqrt(Math.max(0,.84**2-t**2)));
      upper.quaternion.setFromUnitVectors(up,axis.subVectors(knee,hip).normalize());
      lower.quaternion.setFromUnitVectors(up,axis.subVectors(toe,knee).normalize());
    }
  }
}
export const BRAMBLE={cls:Bramble,spec:Bramble.SPEC,heft:HEFT.bramble,actions:['drive','survey','seed']};
