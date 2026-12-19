import * as T from 'three';
import {surfaceMaps,strataGLSL,scanByKind} from './strata.js';
import { gravelTones, rubbleTones, GROUND, KIND, GRADES as grains, gradeRadius, stoneKind } from './materials.js';
export {grains};
const vec=new T.Vector3(), rot=new T.Quaternion(), angles=new T.Euler(), scl=new T.Vector3(), matrix=new T.Matrix4();
const color=new T.Color();
export function noise(n) {
  let a=Math.imul(n^(n>>>16),0x7feb352d);
  a=Math.imul(a^(a>>>15),0x846ca68b);
  return ((a^(a>>>16))>>>0)/4294967296;
}
// Smooth, non-periodic fields in tool or world coordinates. Sampling
// neighbouring lattice sites avoids parallel bands tied to vertex numbers.
export function field(seed,x,z){
  const i=Math.floor(x), j=Math.floor(z), ax=x-i, az=z-j;
  const a=ax*ax*(3-2*ax), b=az*az*(3-2*az);
  const k=seed+Math.imul(i,73856093)+Math.imul(j,19349663);
  return 2*((1-b)*((1-a)*noise(k)+a*noise(k+73856093))+
    b*((1-a)*noise(k+19349663)+a*noise(k+93205756)))-1;
}
export function pieceScale(out,g,r,id){
  const p=grains[g],v=noise(id+409), w=noise(id+114);
  const blade=g===KIND.peat && w>.45;
  const slab=(g===KIND.rubble||g===KIND.redrock) && w<.48;
  // Distinct shape families at the same sieve radius, with no change
  // to the physical load volume. Rounded cobbles, flakes and fracture are
  // also used by the scatter and the in-flight fragment batch.
  if(g===KIND.cobbles)return out.set(r*(.94+.35*v),r*(.5+.44*w),r*(1.06-.23*v));
  if(g===KIND.clay||g===KIND.greyclay)return out.set(r*(1.15+.34*v),r*(.2+.31*w),r*(.58+.41*w));
  if(g===KIND.crushedstone||g===KIND.roadbase)return out.set(r*(.78+.63*v),r*(.39+.51*w),r*(1.16-.54*v));
  if(g===KIND.rubble||g===KIND.redrock){
    if(w<.35)return out.set(r*1.48,r*(.19+.16*v),r*(.51+.52*v));
    if(w>.74)return out.set(r*(1.12+.55*v),r*.52,r*.44);
  }
  const stretch=blade?2.04:slab?1.26:.75+.57*v;
  const flat=blade?.23:slab?.52:.69+.57*w;
  return out.set(r*stretch,r*p.thick*flat,r*(blade?.14:slab?.66:1.22-.53*v));
}
export const tones=GROUND.map((g,i)=>(i===KIND.grass ? GROUND[KIND.soil] : g).col.map(x=>new T.Color(x)));
export function mineral(c,g,wet,id) {
  const row=tones[g]||tones[0], w=Math.min(1,Math.max(0,wet))*2, i=w>=1?1:0;
  c.copy(row[i]).lerp(row[i+1],w-i);
  const v=noise(id+2211),t=noise(id+633);
  const hard=g===KIND.gravel || g===KIND.cobbles || g===KIND.crushedstone || g===KIND.rock;
  const tint=(r,b,a)=>{c.r*=r;c.g*=b;c.b*=a;};
  if(g===KIND.rubble || GROUND[g]?.texture===2){
    const palette=g===KIND.rubble?rubbleTones:gravelTones;
    let i=0;
    while(t>=palette[i][0])i++;
    const a=palette[i];
    tint(a[1],a[2],a[3]);
    return c.multiplyScalar(.63+.74*v);
  }else if(hard)tint(.83+t*.37,.95+t*.08,1.2-t*.43);
  else if(g===KIND.peat && noise(id+114)>.45)tint(2.1,1.78,1.25);
  else if(g===KIND.soil||g===KIND.peat)tint(.64+.65*t,.66+.6*t,.75+.55*t);
  return c.multiplyScalar(hard ? .40+1.22*v:.65+.67*v);
}

// One draw per container. Each instance has its own shape, spin and mineral
// tone. Reconstruct face normals after deformation so broken faces catch light.
export class Fragments {
  constructor(max,subdivisions=1){
    const geo=new T.IcosahedronGeometry(1,subdivisions);
    this.shape=new T.InstancedBufferAttribute(new Float32Array(max*4),4).setUsage(T.DynamicDrawUsage);
    geo.setAttribute('nature',this.shape);
    const m=new T.MeshLambertMaterial();
    m.onBeforeCompile=s=>{
      const link='varying vec3 vFace; varying vec3 vStone; varying vec4 vNature;\n';
      s.vertexShader=link+'attribute vec4 nature;\n'+s.vertexShader.replace('#include <begin_vertex>',`
        vNature=nature;
        float jag=1.-nature.y;
        vec3 transformed=position;
        float boxScale=1./max(abs(position.x),max(abs(position.y),abs(position.z)));
        transformed*=mix(1.,boxScale,jag*.7);
        float rough=sin(dot(position,vec3(5.8,8.3,4.6))+nature.x*86.);
        transformed*=1.+rough*(.035+.13*jag);
        vec3 cut=normalize(vec3(.2+fract(nature.x*53.),fract(nature.x*17.)-.5,fract(nature.x*7.)-.5));
        transformed-=cut*max(0.,dot(cut,transformed)-.42-.36*fract(nature.x*39.))*jag;
        transformed.z+=jag*(nature.x-.5)*.53*transformed.x;
        // Independent chipped corners and opposing fracture planes.
        vec3 edge=vec3(-cut.z,cut.x,cut.y);
        transformed-=edge*max(0.,dot(edge,transformed)-.35-.47*fract(67.*nature.x))*jag;
        transformed.y+=jag*(.13*transformed.z+.21*(fract(nature.x*71.)-.5)*transformed.x);
        transformed.x*=1.+.22*jag*transformed.z;
        transformed.z*=1.-.2*jag*transformed.y;
        vStone=transformed;
      `).replace('#include <project_vertex>',`#include <project_vertex>
        vFace=mvPosition.xyz;`);
      Object.assign(s.uniforms,surfaceMaps);
      s.fragmentShader=link+strataGLSL+s.fragmentShader.replace('#include <color_fragment>',`
        #include <color_fragment>
        // Different cuts through the mineral scan on each piece. Mips
        // remove high-frequency speckle when a stone spans only a pixel.
        vec2 uv=(vStone.xy+vec2(.59,-.73)*vStone.z)*.18+vNature.x*vec2(7.,19.);
        vec2 uvx=dFdx(uv),uvy=dFdy(uv);
        vec4 fleck=vec4(0.);
        if(uBedReady>.5 && max(length(uvx),length(uvy))<.17)
          fleck=fieldSample(uv,vNature.w,uvx,uvy);
        float a=vNature.z;
        float faceLight=smoothstep(-.22,.78,vStone.y);
        float occlusion=mix(.82,mix(.23,1.12,faceLight),a);
        diffuseColor.rgb*=clamp(1.+fleck.r*1.71,.34,1.76)*occlusion;
        diffuseColor.rgb*=vec3(1.+.44*fleck.g,1.,1.-.41*fleck.g);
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
    const i=this.count++,p=grains[g];
    rot.setFromEuler(angles.set(rx,ry,rz,'YXZ'));
    pieceScale(scl,g,r,id);
    this.mesh.setMatrixAt(i,matrix.compose(vec.set(x,y,z),rot,scl));
    this.shape.setXYZW(i,noise(id),p.round,contact,scanByKind[g]);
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
// The same occlusion kernel follows a stone on terrain or in a moving bed.
// u, v and radii are fractions of the texture extent, never screen pixels.
export function stampContact(data,n,u,v,rx,rz,strength){
  const cx=n*u,cz=n*v,dx=1/Math.max(1.2,1.59*n*rx),dz=1/Math.max(1.2,1.56*n*rz);
  const x1=Math.min(n-1,cx+1/dx),z1=Math.min(n-1,cz+1/dz);
  for(let z=Math.max(0,Math.floor(cz-1/dz));z<=z1;z++){
    const a=1-((z+.5-cz)*dz)**2;
    for(let x=Math.max(0,Math.floor(cx-1/dx));x<=x1;x++){
      const w=(a-((x+.5-cx)*dx)**2)*strength;
      if(w>0)data[z*n+x]=Math.max(30,data[z*n+x]*(1-w));
    }
  }
}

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
  // Each sample has a source patch and a burial depth. Retain the exposed
  // pieces when another shovel lands elsewhere. Replace pieces that are under
  // the new surface, even where the first pieces rolled away from the peak.
  seedSurface(){
    const h=this.h,b=this.bodies,area=h.w*h.l;
    const ids=this.ids??=new Set();
    ids.clear();
    let used=0;
    for(const v of b){
      const q=this.cell(v.x,v.z);
      if(h.h[q]<.001)continue;
      // Keep exposed crowns through a thin cap. The depth test in update
      // hides each stone at its own height as the new surface rises.
      const base=h.substrate[q];
      const capped=v.seat!=null && base?.kind===v.g && h.kind[q]!==v.g;
      if(capped ? h.h[q]-base.height>1.6*v.r*grains[v.g].thick :
          h.kind[q]!==v.g || h.covered[v.origin]>=v.bury)continue;
      ids.add(v.slot);b[used++]=v;
    }
    b.length=used;
    const present=this.present??=new Uint8Array(grains.length);
    present.fill(0);
    for(let q=0;q<h.h.length;q++)if(h.h[q]>.001)present[h.kind[q]]=1;
    for(let g=0;g<present.length;g++){
      const p=grains[g];if(!present[g]||!p.cover)continue;
      const count=Math.min(this.batch.max,Math.ceil(area*p.cover/(2.38*p.radius*p.radius)));
      for(let i=0;i<count && b.length<this.batch.max;i++){
        const slot=g*2048+i;
        if(ids.has(slot))continue;
        const base=this.seed+Math.imul(slot,0x9e3779b1);
        const x=(noise(base+11)-.5)*h.w,z=noise(base+31)*h.l;
        const q=this.cell(x,z);
        if(h.h[q]<.001 || h.kind[q]!==g)continue;
        const id=(base+Math.imul(1+Math.floor(h.covered[q]/p.radius),0x85ebca6b))>>>0;
        const u=noise(id+97)+.21*h.patch[q];
        const r=Math.min(h.w*.158,h.l*.158,gradeRadius(g,u));
        const a=(noise(id+42)-.5)*.72,bias=(noise(id+83)-.5)*.72;
        b.push({id,slot,origin:q,bury:h.covered[q]+p.radius*(1.1+2.25*noise(id+104)),
          g,x:x+a*r,z:z+bias*r,r,u:0,v:0,ry:6.28*noise(id+57),height:0,spin:0});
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
      if(v.seat!=null && h.kind[q]!==v.g && h.substrate[q]?.kind===v.g){
        // Neither cap flow nor its slope can impart momentum to the base.
        v.u=v.v=0;
        continue;
      }
      const k=(q/h.nx|0)*(h.nx+1)+q%h.nx, d=k+h.nx+1, cv=h.cv;
      const sx=(cv[k+1]+cv[d+1]-cv[k]-cv[d])/(2*h.dx);
      const sz=(cv[d+1]+cv[d]-cv[k]-cv[k+1])/(2*h.dz);
      const ax=sx+h.gx0,az=sz+h.gz0,len=Math.sqrt(ax*ax+az*az);
      const kick=Math.min(1,(h.flowX[q]**2+h.flowZ[q]**2)*12);
      const friction=Math.max(p.friction,h.tn[q]+.16)+h.wet[q]*.18;
      const slip=Math.max(0,len-friction*(1-.17*kick))/Math.max(1,len);
      const lock=Math.min(1,dt*(4+6*p.friction));
      if(!slip && !kick){v.u*=1-lock;v.v*=1-lock;}
      // The grid may move a column through many solver passes in one
      // tick. Limit advection to a fraction of a piece per rendered frame.
      const drag=Math.exp(-step*(8+friction*9));
      const carry=.056*(.46+.68*r/p.radius)*Math.min(1,60*step);
      v.u=clamp(v.u*drag-ax*slip*step*7+Math.tanh(h.flowX[q])*carry,-1.3,1.3);
      v.v=clamp(v.v*drag-az*slip*step*7+Math.tanh(h.flowZ[q])*carry,-1.3,1.3);
      v.x+=v.u*step;v.z+=v.v*step;
      const bound=r*1.16;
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
      const lim=(v.g===KIND.peat?1.65:1.24)*r;
      v.x=clamp(v.x,-half+lim,half-lim);v.z=clamp(v.z,lim,h.l-lim);
      const q=this.cell(v.x,v.z);if(h.h[q]<.001)continue;
      const speed=Math.hypot(v.u,v.v);
      if(speed>.025)active=true;
      v.spin+=Math.min(1.1,speed*step/r);
      const y=h.surfaceAt(v.x,v.z);
      const edge=Math.min(half-Math.abs(v.x),v.z,h.l-v.z);
      const thick=grains[v.g].thick, recess=Math.min(1,edge/(r*2));
      const soft=!!h.skin?.mesh.visible && grains[v.g].cover<.25;
      let height=y+(noise(v.id+49)*.51+(soft?-.31:.036))*r*thick*
        (v.g===KIND.peat && noise(v.id+114)>.45?.19:1);
      if(stoneKind(v.g)){
        // Surface smoothing uses neighbouring columns. A sand mound next
        // door must not hoist the older stones on its interpolated shoulder.
        height=Math.min(height,v.seat??Infinity);
        v.seat=height;
        if(height+r*thick<y || (h.kind[q]!==v.g && h.substrate[q]?.kind!==v.g))continue;
      }
      // Project a soft occlusion footprint into the bed's own coordinates.
      // It rotates with the bucket and disappears with the last grain.
      stampContact(shadow,128,(v.x-.18*r)/h.w+.5,(v.z+.14*r)/h.l,
        r/h.w,r/h.l,Math.min(1,r/.03)*(soft?.19:.76));
      const wet=h.kind[q]===v.g?h.wet[q]:h.substrate[q]?.wet??h.wet[q];
      this.batch.put(v.id,v.g,wet,v.x,height,v.z,r,
        -.65*Math.atan(v.sz)+.25*Math.sin(v.spin+v.ry),v.ry+.41*v.spin,
        .65*Math.atan(v.sx)+.23*Math.cos(v.spin+v.ry),.71+.29*recess);
    }
    this.shadow.needsUpdate=true;
    this.batch.finish();
    return active;
  }
}
