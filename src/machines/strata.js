import { emblem as fleetBadge } from '../detail.js';
import * as THREE from 'three';
import { LoadHeap } from '../loadheap.js';
import { RoadRoller } from './roller.js';
import { KIND } from '../materials.js';
import { LAMPS } from '../lights.js';
import { CB, HEFT, box, rbox, cyl, torus, profile, marker, lamp, lampMarker, tailLamps, mats } from './kit.js';

const ink=0x211937, steel=0x594b80, ice=0xe2c4ff, teal=0x8041d1, amber=0xff8e21, ion=0x56fff0;
const blocked = new Set([KIND.snow,KIND.mud,KIND.rock,KIND.redrock,KIND.concrete,KIND.asphaltemulsion]);

// A reversible paving head. Balance only material of the same kind across
// the grade bar. Hot mix is supplied by the sandbox like the material brush.
export function pave(s,x,z,h) {
  if (!s.inside(x,z,1.18)) return 0;
  const [u,v]=s.toCell(x,z), r=Math.ceil(1/s.dx);
  const sn=Math.sin(h), cs=Math.cos(h), row=[];
  let sum=0, n=0;
  for(let j=Math.round(v)-r;j<=Math.round(v)+r;j++) for(let i=Math.round(u)-r;i<=Math.round(u)+r;i++) {
    const dx=(i-u)*s.dx, dz=(j-v)*s.dx;
    if(Math.abs(dx*sn+dz*cs)>.135 || Math.abs(dx*cs-dz*sn)>.91) continue;
    const k=j*s.n+i, g=s.mat[k];
    if(s.w[k]>.006 || s.m[k]>.68 || s.h[k]<.1 || blocked.has(g)) continue;
    if(g===KIND.asphalt) { if(s.pack[k]<228) { s.pack[k]=228; s.wakeCells(i,j,i,j); } continue; }
    row.push(k); sum+=s.h[k]; n++;
  }
  if(!n) return 0;
  const mean=sum/n, stock=new Map();
  for(const k of row) {
    const g=s.mat[k];
    if(g!==KIND.gravel && g!==KIND.roadbase && g!==KIND.crushedstone) continue;
    const a=Math.min(.035, Math.max(0,s.h[k]-mean),s.top[k] || .035);
    if(a>0) {
      let pool=stock.get(g);
      if(!pool) stock.set(g,pool={volume:0,low:[]});
      pool.volume+=a;
    }
  }
  for(const [g,pool] of stock) {
    for(const k of row) if(s.mat[k]===g && s.h[k]<mean) pool.low.push(k);
    if(!pool.low.length) continue;
    for(const k of row) if(s.mat[k]===g && s.h[k]>mean) {
      const a=Math.min(.035,s.h[k]-mean,s.top[k] || .035);
      s.h[k]-=a; s.lose(k,a);
    }
    const a=pool.volume/pool.low.length;
    for(const k of pool.low) { s.h[k]+=a; s.cover(k,g,a); }
  }
  for(const k of row) {
    // Fictional instant bond under the enclosed deck. Never replace an
    // exposed, still-flowing emulsion film laid by the player.
    s.h[k]+=.006; s.cover(k,KIND.asphaltemulsion,.006);
    s.layers.films.delete(s.layers.key(k));
    const depth=Math.max(.045,Math.min(.096,.069+(mean-s.h[k])*.62));
    s.h[k]+=depth; s.cover(k,KIND.asphalt,depth);
    s.m[k]=0; s.pack[k]=232;
  }
  s.wakeCells(Math.round(u)-r,Math.round(v)-r,Math.round(u)+r,Math.round(v)+r);
  return n;
}

function field(uniforms) {
  const material=new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,
    uniforms:{bed:uniforms.uBed,frameSize:uniforms.uFrame,time:{value:0},power:{value:0}},
    vertexShader:`varying vec2 plane;
      void main(){plane=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec2 plane;
      uniform sampler2D bed;
      uniform vec2 frameSize;
      uniform float time,power;
      void main(){
        float d=length(plane);
        if(d>1.) discard;
        float phase=d*24.-time*5.;
        float env=smoothstep(.32,.57,d)*(1.-smoothstep(.7,1.,d))*power;
        float crest=pow(.5+.5*cos(phase),10.);
        vec3 glow=mix(vec3(.02,.38,.64),vec3(.28,1.,.9),crest);
        float alpha=env*(.08+.48*crest);
        if(frameSize.x>0.){
          vec2 dir=normalize(vec2(dFdx(d),dFdy(d))+vec2(.000001));
          vec2 uv=(gl_FragCoord.xy+dir*sin(phase)*env*min(6.,frameSize.y*.005))/frameSize;
          vec3 bent=sRGBTransferEOTF(texture2D(bed,uv)).rgb;
          glow=mix(bent,glow,.04+.26*crest);
          alpha=env*.88;
        }
        gl_FragColor=vec4(glow,alpha);
        #include <colorspace_fragment>
      }`
  });
  const mesh=new THREE.Mesh(new THREE.PlaneGeometry(4.5,5.45).rotateX(-Math.PI/2),material);
  mesh.position.y=.19; mesh.renderOrder=3; mesh.visible=false;
  return mesh;
}

export class Strata extends RoadRoller {
  static SPEC={...RoadRoller.SPEC,kind:'strata',label:'Strata Forge',speed:1.65,turnR:1.85,
    prints:null,press:null,action:'roll',radius:2.25,halfSize:{x:1.57,y:2.5,z:1.82},discs:[[.93,1.53],[-.93,1.53]]};
  static buildTemplate() {
    const root=new THREE.Group(), hull=new THREE.Group(), b=new CB();
    hull.name='carrier'; root.add(hull);
    // Uncrewed foundry. The throat below the floating crucible feeds
    // the reversible head. Four hollow induction rings carry the frame.
    b.add(cyl(.61,.4,8,.79),ink,0,.79,0);
    b.add(cyl(.81,.19,8,.76),teal,0,1.04,0);
    b.add(torus(.61,.068,32),amber,0,1.17,0,Math.PI/2);
    b.add(cyl(.53,.09,16),ink,0,1.17,0);
    b.add(torus(.4,.027,24),ion,0,1.23,0,Math.PI/2);
    for(const side of [-1,1]) {
      b.add(rbox(.19,.47,2.26),teal,side*.55,.91,0);
      b.add(profile([[-.54,.8],[-.59,1.56],[-.19,1.35],[.54,.96],[.31,.65]],.23),amber,side*.86,.09,0);
      b.add(profile([[-.5,1.55],[-.5,1.83],[.1,1.2]],.1),ink,side*.855,.11,0);
      b.add(box(.092,.15,.68),ion,side*.95,1.21,-.03,.6);
      b.add(rbox(.12,.38,.94),amber,side*.56,.99,-1.12,0,0,-side*.24);
      b.add(rbox(.15,.32,1.15),steel,side*.49,.93,1.12);
      lampMarker(hull,side>0?1:0,lamp(b,side*.42,1.04,1.67));
      for(const z of [-1.05,1.05]) {
        const x=side*1.08;
        b.add(rbox(.66,.17,.29),steel,side*.64,.85,z*.72,0,-side*Math.sign(z)*.48);
        b.add(torus(.417,.112,24),ink,x,.76,z,Math.PI/2);
        b.add(torus(.421,.062,24),teal,x,.86,z,Math.PI/2);
        b.add(torus(.394,.045,24),ion,x,.64,z,Math.PI/2);
        b.add(torus(.305,.026,24),ion,x,.83,z,Math.PI/2);
        b.add(new THREE.OctahedronGeometry(.163),ion,x,.795,z);
        for(let i=0;i<8;i++) {
          const a=i*Math.PI/4;
          b.add(box(.105,.105,.15),i%2?amber:ice,x+.452*Math.sin(a),.891,z+.452*Math.cos(a),0,a,0,false);
        }
      }
    }
    b.add(box(1.21,.17,1.1),ink,0,.71,-1.13);
    b.add(rbox(1.25,.44,.11),amber,0,.95,-1.62,-.18);
    b.addT(box(1.09,.16,.04),mats().hazard,0,.98,-1.69);
    b.add(profile([[.47,.84],[.84,1.08],[1.27,1.29],[1.77,.82],[1.51,.58]],.92),teal);
    b.add(box(.68,.1,.5),ink,0,1.117,1.49,.72);
    b.add(box(.47,.056,.26),ion,0,1.18,1.48,.72);
    b.add(rbox(1.21,.16,.11),amber,0,.75,1.7);
    tailLamps(b,hull,.46,.76,-1.72,.15,.08,'in');
    marker(hull,'beaconAt',0,1.26,1.18);
    fleetBadge(b,0,1.228,0,.48);
    b.build(hull);
    const deck=new THREE.Group(), d=new CB(); deck.name='screed'; root.add(deck);
    d.add(rbox(2.43,.16,.62),steel,0,.13,0);
    d.addT(box(2.23,.12,.04),mats().hazard,0,.16,.324);
    d.addT(box(2.23,.12,.04),mats().hazard,0,.16,-.324);
    for(const side of [-1,1]) {
      d.add(box(.14,.92,.18),teal,side*.63,.57,0);
      d.add(rbox(.12,.28,.8),amber,side*1.22,.16,0);
      d.add(cyl(.097,1.79).rotateZ(Math.PI/2),ink,0,.107,side*.31);
    }
    d.build(deck);
    return root;
  }
  rig() {
    this.hull=this.part('carrier'); this.deck=this.part('screed');
    this.wave=field(this.terrain?.waterUniforms || {uBed:{value:null},uFrame:{value:new THREE.Vector2()}});
    this.root.add(this.wave);
    this.hopper=new LoadHeap({w:1.02,l:.77,nx:10,nz:8,cap:60,fullH:.275,wallH:.4});
    this.loadMesh=this.hopper.mesh;
    this.loadMesh.name='loadMesh';
    this.loadMesh.position.set(0,.803,-1.54);
    this.hull.add(this.loadMesh);
    this.charge=60;
    for(let j=0;j<4;j++) for(let i=0;i<5;i++)
      this.hopper.add(3,(i-2)*.185,.105+j*.18,0,KIND.asphalt);
    for(let i=0;i<10;i++) this.hopper.relax();
    this.hopper.draw();
    const orbit=(geometry,color)=>{
      const node=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({color}));
      node.position.y=1.86; this.hull.add(node); return node;
    };
    this.core=orbit(new THREE.IcosahedronGeometry(.364,0),0xffab29);
    this.core.material=new THREE.MeshStandardMaterial({color:0xff9120,emissive:0xe44304,flatShading:true});
    this.cage=orbit(new THREE.IcosahedronGeometry(.378,0),0xffef8b);
    this.cage.material.wireframe=true;
    this.gyros=[orbit(torus(.52,.029,40),ion),orbit(torus(.603,.027,40),0xe99bff)];
    this.bands=Array.from({length:4},(_,i)=>{
      const side=i<2?1:-1, end=(i===1 || i===2)?-1:1;
      const ring=orbit(torus(.358,.034,24),i%2?0xffbd38:ion);
      ring.rotation.x=Math.PI/2;ring.position.set(side*1.08,.922,end*1.05);
      ring.material.transparent=true;
      return ring.material;
    });
    this.lift=0; this.paved=0; this.lastPass=-1;
  }
  afterMove() {} // No tyres, exhaust or ruts.
  puff() {}
  rollTool(dt,v) {
    if (!v) return .2;
    this.lastPass=this.t; this.work=.86; this.rollAcc+=Math.abs(v);
    if(this.rollAcc>=.10) {
      this.rollAcc%=.10;
      const p=this.root.position;
      const cells=pave(this.sand,p.x,p.z,this.heading);
      this.paved+=cells;
      this.charge=Math.max(12,this.charge-cells*.02);
    }
    return .82;
  }
  animate(dt,time) {
    if (this.t<this.lastPass || this.t-this.lastPass>.18 || !this.steps[0]?.work) this.work=0;
    const on=this.state!=='asleep' && this.state!=='sleeping';
    const moving=on && !LAMPS.reduced;
    this.lift+=((on?1:0)-this.lift)*(1-Math.exp(-dt*5));
    this.hull.position.y=-.19+.52*this.lift+(moving?.035*Math.sin(time*2.5):0);
    this.hull.rotation.z=moving ? -.09*this.steerVis : 0;
    this.steerVis+=(Math.max(-1,Math.min(1,this.kappa*this.v*40))-this.steerVis)*Math.min(1,dt*6);
    this.deck.position.y+=(this.work>.1 ? -.01-this.deck.position.y : .26-this.deck.position.y)*Math.min(1,dt*9);
    if(!this.work && this.charge<60) this.charge=Math.min(60,this.charge+dt*6);
    if(Math.abs(this.charge-this.hopper.total)>.4 || this.hopper.settling) {
      this.hopper.sync(this.charge,0,KIND.asphalt);
      this.hopper.draw();
    }
    const phase=moving ? time : 0;
    this.core.rotation.set(.3,phase*.65,.12);
    this.cage.rotation.copy(this.core.rotation);
    this.gyros[0].rotation.set(.91,phase*1.16,.43,'YXZ');
    this.gyros[1].rotation.set(-.58,-phase*.84,-.37,'YXZ');
    this.bands.forEach((mat,i)=>{
      mat.opacity=on ? .63+(moving?.36*Math.sin(phase*8+i*Math.PI/2):0) : .35;
    });
    this.wave.visible=moving && this.lift>.04;
    this.wave.material.uniforms.time.value=time;
    this.wave.material.uniforms.power.value=this.lift*(.78+.22*this.work);
  }
}
export const STRATA={cls:Strata,spec:Strata.SPEC,heft:HEFT.strata,actions:['drive','survey','pave']};
