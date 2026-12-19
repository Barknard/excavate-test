import * as THREE from 'three';
import { RoadRoller } from './roller.js';
import { KIND } from '../materials.js';
import { LAMPS } from '../lights.js';
import { CB, HEFT, cyl, torus, sphere, tube, rod, marker, clamp } from './kit.js';

const shell=0xfff0cd, carbon=0x102837, jade=0x089785, jade2=0x075565, mango=0xffad18, coral=0xff522b;
const sides=[-1,1];
const loam=new Set([KIND.soil,KIND.sand,KIND.coarsesand,KIND.peat,KIND.silt,KIND.clay,KIND.greyclay]);
function joint(parent,name,x,y,z) {
  const o=new THREE.Group(); o.name=name; o.position.set(x,y,z); parent.add(o); return o;
}
const oval=(x,y,z)=>sphere(1,20,12).scale(x,y,z);
function vane(side,points,depth=.06) {
  const shape=new THREE.Shape(points.map(([x,z])=>new THREE.Vector2(x*side,-z)));
  return new THREE.ExtrudeGeometry(shape,{depth,bevelEnabled:true,bevelSegments:2,bevelSize:.018,bevelThickness:.018})
    .rotateX(-Math.PI/2);
}
function wing(hull,s) {
  const w=joint(hull,'wing'+s,s*1.57,.08,.36), b=new CB();
  // Swept carbon spars, hinged outer flight feathers and orange visibility tips.
  b.add(vane(s,[[0,.95],[.92,.64],[1.88,.12],[1.41,-.12],[.33,-1.05],[0,-.91]]),jade2);
  b.add(vane(s,[[0,.98],[.93,.67],[1.91,.13],[1.37,.18],[.47,.48],[0,.52]],.04),shell,0,.09,0);
  for(let j=0;j<6;j++) {
    const x=.05+j*.24, z=.44-j*.056, reach=2.37-j*.25;
    const f=joint(w,'quill'+s+'_'+j,s*x,.13,z), q=new CB();
    q.add(vane(s,[[0,0],[.23,.04],[.42,-reach*.66],[.29,-reach],[.09,-reach*.76]],.045),j%2?jade:jade2);
    q.add(vane(s,[[.12,-reach*.70],[.4,-reach*.61],[.29,-reach],[.19,-reach*.86]],.018),j%2?mango:coral,0,.066,0);
    q.add(tube([[s*.09,.075,0],[s*.22,.086,-reach*.39],[s*.29,.082,-reach*.72]],.016,7),shell);
    q.add(cyl(.066,.062,8),mango,s*.1,.087,0);
    q.build(f);
  }
  b.add(rod(.09,1.7),carbon,0,.1,.04);
  b.build(w);
}
function fan(hull,s,end) {
  const name=s+'_'+end;
  const mount=joint(hull,'duct'+name,s*1.065,.045,end*.67);
  const b=new CB();
  b.add(torus(.508,.081,32),carbon,0,0,0,Math.PI/2);
  b.add(torus(.513,.047,32),shell,0,.077,0,Math.PI/2);
  b.add(torus(.47,.019,32),mango,0,.061,0,Math.PI/2);
  for(let j=0;j<3;j++){
    const a=j*Math.PI*2/3;
    b.add(rod(.025,.91,7),jade2,0,-.053,0,0,a);
  }
  b.add(cyl(.125,.16,16,.089),carbon,0,.042,0);
  b.add(oval(.09,.06,.09),coral,0,.125,0);
  b.build(mount);
  const blades=joint(mount,'rotor'+name,0,.035,0), r=new CB();
  for(let j=0;j<5;j++){
    const a=j*Math.PI*.4;
    r.add(oval(.061,.017,.194),jade,sin(a)*.25,0,Math.cos(a)*.25,0,a,s*end*.24,false);
    r.add(oval(.046,.017,.04),mango,sin(a)*.398,0,Math.cos(a)*.398,0,a,0,false);
  }
  r.build(blades);
}
const sin=Math.sin;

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

export class Kestrel extends RoadRoller {
  static SPEC={...RoadRoller.SPEC,kind:'kestrel',label:'Kestrel Reef',speed:2.65,turnR:1.35,
    prints:null,press:null,dust:null,radius:2.32,halfSize:{x:1.84,y:2.25,z:1.92},
    discs:[[.64,1.62],[-.65,1.62]],hits:[[0,.5,0],[0,1.46,1],[1.26,1.42,0],[-1.26,1.42,0],[0,1.45,-1.5]]};
  static buildTemplate() {
    const root=new THREE.Group(), h=joint(root,'ray',0,.53,0), b=new CB();
    b.add(oval(.68,.32,1.74),carbon,0,.015,0);
    b.add(oval(.62,.34,1.59),shell,0,.118,.025);
    b.add(oval(.455,.28,1.16),jade2,0,.265,-.16);
    b.add(oval(.48,.243,.55),carbon,0,.217,1.104);
    b.add(oval(.29,.125,.405),0x20bdb7,0,.365,1.135);
    b.add(oval(.16,.14,.22),mango,0,.15,1.565);
    for(let i=0;i<6;i++){
      const z=.52-i*.29, y=.513-.091*(z+.14)**2;
      b.add(oval(.323-.024*i,.092,.168),i===0?coral:i%2?jade:shell,0,y,z,-.18);
    }
    for(const s of sides){
      // Curled forward fins frame the stereo survey lenses.
      b.add(tube([[s*.32,.05,1.12],[s*.75,.14,1.49],[s*.76,.285,1.85],[s*.48,.32,2.05]],.079),mango);
      b.add(oval(.155,.143,.196),jade2,s*.358,.18,1.433);
      b.add(oval(.104,.091,.107),0x7dfce0,s*.375,.20,1.55);
      b.add(oval(.048,.064,.054),carbon,s*.383,.216,1.61);
      b.add(tube([[s*.37,-.09,1.21],[s*1.04,.012,1.31],[s*1.62,.024,1.05],[s*1.62,.024,-1.06],[s*.38,-.11,-1.34]],.078),jade);
      b.add(tube([[s*.34,-.13,1.12],[s*.47,-.39,.7],[s*.47,-.39,-1.04],[s*.37,-.12,-1.21]],.047),carbon);
      b.add(rod(.065,1.14),mango,s*.46,-.36,-.12);
      for(const end of sides) fan(h,s,end);
      wing(h,s);
      const pod=joint(h,'pod'+s,s*.34,-.103,-.48),q=new CB();
      q.add(oval(.215,.211,.72),coral,0,-.074,0);
      for(let i=-2;i<=2;i++) q.add(torus(.209,.022,12),mango,0,-.073,i*.174);
      q.add(rod(.127,.319),carbon,0,-.071,-.68);
      q.build(pod);
      // Twin rudders and a segmented trailing sensor boom.
      b.add(vane(s,[[.16,-1.04],[.77,-1.51],[.94,-2.25],[.22,-1.74]]),coral,0,.06,0,0,0,s*.53);
    }
    let tail=h;
    for(let i=0;i<5;i++) {
      tail=joint(tail,'tail'+i,0,i?0:.08,i?-.252:-1.42);
      const q=new CB();
      q.add(oval(.135-.012*i,.094,.196),i%2?mango:jade2,0,0,-.125);
      if(i===4) for(const s of sides) q.add(vane(s,[[0,0],[.44,-.08],[.53,-.42],[0,-.26]],.025),jade);
      q.build(tail);
    }
    marker(h,'beaconAt',0,.58,.65);
    b.build(h);
    return root;
  }
  rig() {
    this.ray=this.part('ray'); this.lift=0; this.spin=0; this.seeded=0; this.open=0;
    this.wings=sides.map(s=>({s,wing:this.part('wing'+s),pod:this.part('pod'+s),
      feathers:Array.from({length:6},(_,i)=>this.part('quill'+s+'_'+i)),
      fans:sides.map(end=>({end,duct:this.part('duct'+s+'_'+end),rotor:this.part('rotor'+s+'_'+end)}))}));
    this.tail=Array.from({length:5},(_,i)=>this.part('tail'+i));
    this.animate(0,0);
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
  animate(dt,time) {
    const on=this.state!=='asleep' && this.state!=='sleeping';
    if(!this.steps[0]?.work || !this.v) this.work=0;
    const fly=on && !LAMPS.reduced, t=fly?time:0;
    this.lift+=((on?1:0)-this.lift)*(1-Math.exp(-dt*3.5));
    this.open+=((this.work>.1?1:0)-this.open)*Math.min(1,dt*6);
    this.steerVis+=(clamp(this.kappa*this.v*25,-1,1)-this.steerVis)*Math.min(1,dt*6);
    this.spin=(this.spin+(fly?dt*(15+this.rpm*11)*this.lift:0))%(2*Math.PI);
    this.ray.position.y=.49+1.09*this.lift+(fly?.038*sin(2.3*t):0);
    this.ray.rotation.z=-this.steerVis*.19;
    for(const {s,wing,pod,feathers,fans} of this.wings){
      wing.rotation.z=s*(1.37-1.22*this.lift+.047*sin(2*t)*this.lift);
      pod.rotation.y=-s*this.open*.88;
      for(const {end,duct,rotor} of fans){
        rotor.rotation.y=s*end*this.spin;
        duct.rotation.x=clamp(this.v*5,-.32,.32);
      }
      feathers.forEach((f,j)=>{f.rotation.y=-s*(.18*j/5+.14*this.open);f.rotation.x=.07+this.lift*.09*sin(t*2-j*.39);});
    }
    this.tail.forEach((q,i)=>{q.rotation.y=.095*sin(t*2-i*.57)*this.lift+.092*this.steerVis;q.rotation.x=.026*sin(t*2-i*.28);});
  }
}
export const KESTREL={cls:Kestrel,spec:Kestrel.SPEC,heft:HEFT.kestrel,actions:['drive','survey','seed']};
