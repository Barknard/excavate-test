import * as T from 'three';
import { GROUND, KIND } from './materials.js';

// Mean visible radius, roundness, coverage, static friction, relative thickness.
// Fines below the resolution of a stone use the continuous bed and moving grain spray.
const sizes = {
  sand:[.012,.6,0,.65,.52], 'coarse sand':[.016,.55,0,.64,.65],
  soil:[.037,.49,.54,.74,.71], peat:[.038,.36,.53,.79,.52],
  clay:[.064,.72,0,.87,.52], 'grey clay':[.06,.72,0,.88,.51],
  mud:[.048,.83,0,.81,.4], silt:[.021,.79,0,.72,.39],
  snow:[.047,.85,0,.67,.61], gravel:[.034,.42,.97,.42,.80],
  cobbles:[.088,.95,1,.29,.82], 'crushed stone':[.043,.16,1,.66,.73],
  'road base':[.031,.29,.62,.59,.64], rock:[.094,.18,.98,.6,.79],
  'red rock':[.086,.15,.97,.63,.74], rubble:[.105,.04,.93,.7,.55],
  asphalt:[.026,.25,.5,.75,.59], concrete:[.022,.74,0,.8,.45],
  'asphalt emulsion':[0,1,0,.1,.1]
};
export const grains=GROUND.map(g=>sizes[g.name]||sizes.soil);
const vec=new T.Vector3(), rot=new T.Quaternion(), angles=new T.Euler(), scl=new T.Vector3(), matrix=new T.Matrix4();
const color=new T.Color();
export function noise(n) {
  let a=Math.imul(n^(n>>>16),0x7feb352d);
  a=Math.imul(a^(a>>>15),0x846ca68b);
  return ((a^(a>>>16))>>>0)/4294967296;
}
export const tones=GROUND.map((g,i)=>(i===KIND.grass ? GROUND[KIND.soil] : g).gcol.map(x=>new T.Color(x)));
export function mineral(c,g,wet,id) {
  const row=tones[g]||tones[0], w=Math.min(1,Math.max(0,wet))*2, i=w>=1?1:0;
  c.copy(row[i]).lerp(row[i+1],w-i);
  const v=noise(id+2211),t=noise(id+633);
  const hard=g===KIND.gravel || g===KIND.cobbles || g===KIND.crushedstone || g===KIND.rock;
  const tint=(r,b,a)=>{c.r*=r;c.g*=b;c.b*=a;};
  if(g===KIND.rubble){
    if(t<.28) tint(1.12,.56,.34);
    else if(t<.61)tint(.57,.78,.91);
    else tint(1.16,1.23,1.25);
  }else if(hard)tint(.83+t*.37,.95+t*.08,1.2-t*.43);
  return c.multiplyScalar(hard ? .46+1.06*v:.73+.51*v);
}

// One draw per container. Each instance has its own shape, spin and mineral
// tone. Reconstruct face normals after deformation so broken faces catch light.
export class Fragments {
  constructor(max,subdivisions=1){
    const geo=new T.IcosahedronGeometry(1,subdivisions);
    this.shape=new T.InstancedBufferAttribute(new Float32Array(max*3),3).setUsage(T.DynamicDrawUsage);
    geo.setAttribute('nature',this.shape);
    const m=new T.MeshLambertMaterial();
    m.onBeforeCompile=s=>{
      const link='varying vec3 vFace; varying vec3 vStone; varying vec3 vNature;\n';
      s.vertexShader=link+'attribute vec3 nature;\n'+s.vertexShader.replace('#include <begin_vertex>',`
        vNature=nature;
        float jag=1.-nature.y;
        vec3 transformed=position;
        float boxScale=1./max(abs(position.x),max(abs(position.y),abs(position.z)));
        transformed*=mix(1.,boxScale,jag*.7);
        float rough=sin(dot(position,vec3(5.8,8.3,4.6))+nature.x*86.);
        transformed*=1.+rough*(.035+.13*jag);
        transformed.z+=jag*.20*transformed.x;
        transformed.y+=.09*jag*transformed.z;
        vStone=transformed;
      `).replace('#include <project_vertex>',`#include <project_vertex>
        vFace=mvPosition.xyz;`);
      s.fragmentShader=link+s.fragmentShader.replace('#include <color_fragment>',`
        #include <color_fragment>
        vec3 spot=floor(vStone*(14.+9.*vNature.x));
        float dust=fract(sin(dot(spot,vec3(13.7,23.1,71.5)))*18376.31);
        float a=vNature.z;
        diffuseColor.rgb*=(.88+.24*dust)*mix(.22,1.11,smoothstep(-.38,.71,vStone.y)*a+(1.-a)*.78);
      `).replace('#include <normal_fragment_begin>',`
        #include <normal_fragment_begin>
        vec3 face=normalize(cross(dFdx(vFace),dFdy(vFace)));
        normal=normalize(mix(face,normal,.13+.83*vNature.y));
      `);
    };
    this.mesh=new T.InstancedMesh(geo,m,max);
    this.mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    this.mesh.setColorAt(0,color);
    this.mesh.instanceColor.setUsage(T.DynamicDrawUsage);
    this.mesh.receiveShadow=true;
    this.mesh.name='Loose pieces';this.mesh.frustumCulled=false;
    this.max=max;this.mesh.count=this.count=0;
  }
  put(id,g,wet,x,y,z,r,rx,ry,rz,shade=1,contact=1){
    if(this.count>=this.max || r<.001)return;
    const i=this.count++,p=grains[g],v=noise(id+409);
    rot.setFromEuler(angles.set(rx,ry,rz,'YXZ'));
    scl.set(r*(.84+.38*v),r*p[4]*(.86+.22*noise(id+114)),r*(1.13-.42*v));
    this.mesh.setMatrixAt(i,matrix.compose(vec.set(x,y,z),rot,scl));
    this.shape.setXYZ(i,noise(id),p[1],contact);
    this.mesh.setColorAt(i,mineral(color,g,wet,id).multiplyScalar(shade));
  }
  finish(){
    this.mesh.count=this.count;
    for(const attr of [this.shape,this.mesh.instanceMatrix,this.mesh.instanceColor]){
      attr.clearUpdateRanges();
      if(this.count){attr.addUpdateRange(0,this.count*attr.itemSize);attr.needsUpdate=true;}
    }
    this.count=0;
  }
}

const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
// A moving layer follows the conservative bulk solver. A stone is a sample of
// that volume, never credited to a machine a second time. Surface advection
// uses the actual inter-cell flux, with independent rolling and contact.
export class GrainLayer {
  constructor(h){
    const n=Math.ceil(Math.min(1950,h.w*h.l*530+96));
    this.batch=new Fragments(n);
    h.mesh.add(this.batch.mesh);
    this.h=h;
    this.gridStep=.235;
    this.width=Math.ceil(h.w/this.gridStep)+2;
    this.first=new Int32Array(this.width*(Math.ceil(h.l/this.gridStep)+2));
    this.next=new Int32Array(n);
    this.bodies=[];
    this.seed=h.rng>>>0;
    const pixels=new Uint8Array(128*128).fill(255);
    this.shadow=new T.DataTexture(pixels,128,128,T.RedFormat);
    this.shadow.magFilter=this.shadow.minFilter=T.LinearFilter;
    this.shadow.needsUpdate=true;
    h.mesh.material.userData.shade.value=this.shadow;
    this.rebuild=true;
  }
  clear(){
    this.shadow.image.data.fill(255);this.shadow.needsUpdate=true;
    this.bodies.length=0;this.batch.finish();this.rebuild=true;
  }
  cell(x,z){
    const h=this.h;
    return clamp(Math.floor(z/h.dz),0,h.nz-1)*h.nx+clamp(Math.floor((x+h.w*.5)/h.dx),0,h.nx-1);
  }
  // A stratified reservoir gives each size grade a different spacing. Keep
  // surviving particles when another shovel load covers part of the bed.
  seedSurface(){
    const h=this.h,b=this.bodies,area=h.w*h.l;
    let used=0;
    for(const v of b){
      const q=this.cell(v.x,v.z);
      if(h.h[q]>.001 && h.kind[q]===v.g)b[used++]=v;
    }
    b.length=used;
    const present=this.present??=new Uint8Array(grains.length);
    present.fill(0);
    for(let q=0;q<h.h.length;q++) if(h.h[q]>.001)present[h.kind[q]]=1;
    const ids=this.ids??=new Set();
    ids.clear();for(const v of b)ids.add(v.id);
    for(let g=0;g<present.length;g++){
      const p=grains[g]; if(!present[g]||!p[2])continue;
      const spacing=Math.max(Math.sqrt(area/this.batch.max),p[0]*1.54/Math.sqrt(p[2]));
      const nx=Math.max(1,Math.floor(h.w/spacing)),nz=Math.max(1,Math.floor(h.l/spacing));
      for(let j=0;j<nz;j++)for(let i=0;i<nx && b.length<this.batch.max;i++){
        const id=this.seed+g*13007+j*nx+i;
        if(ids.has(id))continue;
        const x=(i+.17+.66*noise(id+11))*h.w/nx-h.w/2,z=(j+.17+.66*noise(id+31))*h.l/nz;
        const q=this.cell(x,z);
        if(h.h[q]<.001 || h.kind[q]!==g)continue;
        const r=Math.min(h.w*.16,h.l*.16,p[0]*(.61+.90*noise(id+97)));
        b.push({id,g,x,z,r,u:0,v:0,rx:0,rz:0,ry:6.28*noise(id+57),height:0,spin:0});
      }
    }
    this.rebuild=false;
  }
  update(dt){
    const h=this.h,b=this.bodies;
    if(this.rebuild)this.seedSurface();
    const half=h.w/2, step=Math.min(.034,dt), head=this.first,next=this.next,W=this.width;
    let active=false;
    head.fill(-1);
    for(let i=0;i<b.length;i++){
      const v=b[i],q=this.cell(v.x,v.z),p=grains[v.g],r=v.r;
      const k=(q/h.nx|0)*(h.nx+1)+q%h.nx, d=k+h.nx+1, cv=h.cv;
      const sx=(cv[k+1]+cv[d+1]-cv[k]-cv[d])/(2*h.dx);
      const sz=(cv[d+1]+cv[d]-cv[k]-cv[k+1])/(2*h.dz);
      const ax=sx+h.gx0,az=sz+h.gz0,len=Math.sqrt(ax*ax+az*az);
      const kick=Math.min(1,(h.flowX[q]**2+h.flowZ[q]**2)*12);
      const friction=Math.max(p[3],h.tn[q]+.16)+h.wet[q]*.18;
      const slip=Math.max(0,len-friction*(1-.17*kick))/Math.max(1,len);
      const lock=Math.min(1,dt*(4+6*p[3]));
      if(!slip && !kick){v.u*=1-lock;v.v*=1-lock;}
      const drag=Math.exp(-step*(5+friction*7));
      v.u=clamp(v.u*drag-ax*slip*step*7+Math.tanh(h.flowX[q])*.14,-1.3,1.3);
      v.v=clamp(v.v*drag-az*slip*step*7+Math.tanh(h.flowZ[q])*.14,-1.3,1.3);
      v.x+=v.u*step;v.z+=v.v*step;
      const bound=r*1.04;
      v.x=clamp(v.x,-half+bound,half-bound);v.z=clamp(v.z,bound,h.l-bound);
      const a=h.surfaceAt(v.x,v.z),depth=Math.max(0,Math.min(h.h[q],a-h.fl[q]+.012));
      v.rad=Math.min(r,depth*1.48);
      v.height=a;
      v.sx=sx;v.sz=sz;
      const cell=(1+Math.floor((v.x+half)/this.gridStep))+(1+Math.floor(v.z/this.gridStep))*W;
      // One projected separation pass resolves neighbour contacts in a local
      // hash. Include height so stones can pass above one another on a slope.
      for(let dz=-W;dz<=W;dz+=W)for(let dx=-1;dx<=1;dx++){
        for(let j=head[cell+dx+dz];j>=0;j=next[j]){
          const o=b[j],x=v.x-o.x,z=v.z-o.z,y=a-o.height,sep=.87*(v.rad+o.rad);
          const dist=x*x+z*z+y*y;
          if(dist>=sep*sep || dist<1e-10)continue;
          const force=Math.min(.38,(sep/Math.sqrt(dist)-1)*.43);
          v.x+=x*force;v.z+=z*force;o.x-=x*force;o.z-=z*force;
          const impulse=Math.min(0,((v.u-o.u)*x+(v.v-o.v)*z)/dist)*.53;
          v.u-=impulse*x;v.v-=impulse*z;o.u+=impulse*x;o.v+=impulse*z;
        }
      }
      next[i]=head[cell];head[cell]=i;
    }
    const shadow=this.shadow.image.data;
    shadow.fill(255);
    for(const v of b){
      const r=v.rad;if(r<.002)continue;
      const lim=1.12*r;
      v.x=clamp(v.x,-half+lim,half-lim);v.z=clamp(v.z,lim,h.l-lim);
      const q=this.cell(v.x,v.z);if(h.h[q]<.001)continue;
      const speed=Math.hypot(v.u,v.v);
      if(speed>.025)active=true;
      v.spin+=Math.min(1.1,speed*step/r);
      const y=h.surfaceAt(v.x,v.z);
      const edge=Math.min(half-Math.abs(v.x),v.z,h.l-v.z);
      const thick=grains[v.g][4], recess=Math.min(1,edge/(r*2));
      const height=y+(noise(v.id+49)*.41+.112)*r*thick;
      // Project a soft occlusion footprint into the bed's own coordinates.
      // It rotates with the bucket and disappears with the last grain.
      const cx=128*((v.x-.18*r)/h.w+.5),cz=128*(v.z+.14*r)/h.l;
      const dx=1/Math.max(1.2,204*r/h.w),dz=1/Math.max(1.2,199*r/h.l);
      for(let z=Math.max(0,Math.floor(cz-1/dz));z<=Math.min(127,cz+1/dz);z++){
        const a=1-((z+.5-cz)*dz)**2;
        for(let x=Math.max(0,Math.floor(cx-1/dx));x<=Math.min(127,cx+1/dx);x++){
          const w=(a-((x+.5-cx)*dx)**2)*Math.min(1,r/.03);
          if(w>0)shadow[z*128+x]=Math.max(30,shadow[z*128+x]*(1-w*.76));
        }
      }
      this.batch.put(v.id,v.g,h.wet[q],v.x,height,v.z,r,
        -.65*Math.atan(v.sz)+.25*Math.sin(v.spin+v.ry),v.ry+.41*v.spin,
        .65*Math.atan(v.sx)+.23*Math.cos(v.spin+v.ry),.71+.29*recess);
    }
    this.shadow.needsUpdate=true;
    this.batch.finish();
    return active;
  }
}
