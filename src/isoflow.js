import * as T from 'three';
import {cargoMaterial} from './cargolook.js';
import {KIND,gradeRadius,cargoTypes} from './materials.js';
import {Fragments,grains,noise,mineral} from './granular.js';

// Surface nets on occupied samples only. Contour the union of nearby parcels
// in 3D so ribbons can split, reunite and fall across one another. Material
// id is part of the grid address, keeping simultaneous pours separate.
const SIDE=65536,SLAB=SIDE*SIDE,BLOCK=SLAB*SIDE,ISO=.34,RES=.049;
const STRIDE=[1,SIDE,SLAB], LIMIT=12288, MAX_INDICES=LIMIT*8;
const c=new T.Color();
function changed(attr,count){
  attr.clearUpdateRanges();attr.addUpdateRange(0,count*attr.itemSize);attr.needsUpdate=true;
}
export class FlowSurface {
  constructor(){
    this.density=new Map();this.vertices=new Map();
    const g=new T.BufferGeometry();
    for(const k of ['position','normal','color'])g.setAttribute(k,new T.BufferAttribute(new Float32Array(LIMIT*3),3).setUsage(T.DynamicDrawUsage));
    g.setIndex(new T.BufferAttribute(new Uint16Array(MAX_INDICES),1).setUsage(T.DynamicDrawUsage));
    this.pos=g.attributes.position.array; this.normal=g.attributes.normal.array; this.col=g.attributes.color.array;
    this.faces=g.index.array;this.sum=new Uint8Array(LIMIT);
    this.source=new Float64Array(24000);
    this.ids=new Uint8Array(this.source.length);
    this.tone=new Float32Array(3*64);
    this.wet=new Float32Array(cargoTypes.length);
    for(const [name,n] of [['cargo',4],['surfaceLook',4],['families',3]]){
      g.setAttribute(name,new T.BufferAttribute(new Float32Array(LIMIT*n),n).setUsage(T.DynamicDrawUsage));
    }
    const mat=cargoMaterial();
    mat.side=T.DoubleSide;
    mat.defines={...mat.defines,FLOWING:1};
    this.mesh=new T.Mesh(g,mat);
    this.mesh.name='Flowing paste';this.mesh.visible=false;this.mesh.frustumCulled=false;
    this.clear();
  }
  clear(){
    this.density.clear();this.vertices.clear();this.active=this.count=this.length=this.blobs=0;
    this.mesh.visible=false;
  }
  drop(x,y,z,g,wet,radius,weight=1){
    if(this.blobs>=145 || this.active>this.source.length-256)return false;
    this.blobs++;
    mineral(c,g,wet,1);
    const t=g*3;
    this.wet[g]=wet;
    this.tone[t]=c.r;this.tone[t+1]=c.g;this.tone[t+2]=c.b;
    const a=x/RES,b=y/RES,d=z/RES,r=radius/RES,f=1/(r*r);
    for(let k=Math.ceil(d-r);k<=d+r;k++){
      const rz=(k-d)**2;
      for(let j=Math.ceil(b-r);j<=b+r;j++){
        const rr=rz+(j-b)**2;if(rr*f>=1)continue;
        const base=(k+32768)*SLAB+(j+32768)*SIDE+32768+g*BLOCK;
        for(let i=Math.ceil(a-r);i<=a+r;i++){
          const w=1-(rr+(i-a)**2)*f;
          if(w<=0)continue;
          const key=base+i,old=this.density.get(key)||0, value=old+weight*w*w;
          if(value>=ISO && old<ISO){
            this.ids[this.active]=g;this.source[this.active++]=key;
          }
          this.density.set(key,value);
        }
      }
    }
    return true;
  }
  vertex(key,x,y,z,axis,sign,t){
    let i=this.vertices.get(key);
    if(i===undefined){
      i=this.count++;this.vertices.set(key,i);this.sum[i]=0;
      const a=i*3,kind=t/3,look=cargoTypes[kind];
      const attrs=this.mesh.geometry.attributes;
      attrs.cargo.setXYZW(i,look[0],look[1],look[2],this.wet[kind]);
      attrs.families.setXYZ(i,look[3],look[4],look[5]);
      attrs.surfaceLook.setXYZW(i,look[6],look[7],look[8],look[9]);
      for(let b=0;b<3;b++){
        this.pos[a+b]=this.normal[a+b]=0;this.col[a+b]=this.tone[t+b];
      }
    }
    this.sum[i]++;const p=i*3;
    this.pos[p]+=x;this.pos[p+1]+=y;this.pos[p+2]+=z;
    this.normal[p+axis]+=sign;
    return i;
  }
  finish(){
    if(!this.active)return;
    for(let n=0;n<this.active && this.count<LIMIT-24 && this.length<MAX_INDICES-36;n++){
      const key=this.source[n],g=this.ids[n],addr=key-g*BLOCK;
      const x=addr%SIDE-32768,y=Math.floor(addr/SIDE)%SIDE-32768,z=Math.floor(addr/SLAB)-32768;
      const inside=this.density.get(key);
      for(let axis=0;axis<3;axis++)for(let sign=-1;sign<=1;sign+=2){
        const off=STRIDE[axis]*sign,out=this.density.get(key+off)||0;
        if(out>=ISO)continue;
        const t=sign*(inside-ISO)/(inside-out);
        const X=(x+(axis===0?t:0))*RES,Y=(y+(axis===1?t:0))*RES,Z=(z+(axis===2?t:0))*RES;
        const b=key+Math.min(0,off),u=STRIDE[(axis+(sign>0?1:2))%3],v=STRIDE[(axis+(sign>0?2:1))%3];
        const a=this.vertex(b,X,Y,Z,axis,sign,g*3),j=this.vertex(b-u,X,Y,Z,axis,sign,g*3);
        const k=this.vertex(b-u-v,X,Y,Z,axis,sign,g*3),l=this.vertex(b-v,X,Y,Z,axis,sign,g*3);
        const f=this.faces,i=this.length;
        f[i]=a;f[i+1]=j;f[i+2]=k;f[i+3]=a;f[i+4]=k;f[i+5]=l;this.length+=6;
      }
    }
    for(let i=0;i<this.count;i++){
      const a=3*i,s=1/this.sum[i],v=this.normal;
      if(!v[a]&&!v[a+1]&&!v[a+2])v[a+1]=1;
      const inv=1/Math.sqrt(v[a]**2+v[a+1]**2+v[a+2]**2);
      for(let q=0;q<3;q++){this.pos[a+q]*=s;v[a+q]*=inv;}
    }
    const geo=this.mesh.geometry;
    geo.setDrawRange(0,this.length); changed(geo.index,this.length);
    for(const a of Object.values(geo.attributes))changed(a,this.count);
    this.mesh.visible=this.length>0;
  }
}

// Fine grains are distributed along each parcel's own trajectory, so the
// stream accelerates and thins toward the bed without spraying the scene.
class Fines {
  constructor(){
    const g=new T.BufferGeometry();
    for(const k of ['position','color'])g.setAttribute(k,new T.BufferAttribute(new Float32Array(12288*3),3).setUsage(T.DynamicDrawUsage));
    const m=new T.PointsMaterial({size:1,vertexColors:true,sizeAttenuation:false});
    m.onBeforeCompile=s=>{
      s.vertexShader=s.vertexShader.replace('gl_PointSize = size;',`
        float h=abs(projectionMatrix[1][1])/max(1.,gl_Position.w);
        gl_PointSize=clamp(5.2*h,.8,2.4);`);
      s.fragmentShader=s.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
        vec2 p=gl_PointCoord-.5;
        if(dot(p,p)>.25)discard;`);
    };
    this.mesh=new T.Points(g,m);this.mesh.frustumCulled=false;this.mesh.name='Falling fines';
    this.mesh.visible=false;this.count=0;
  }
  put(id,g,wet,x,y,z,vx,vy,vz,n,r){
    const a=this.mesh.geometry.attributes;
    mineral(c,g,wet,id);
    for(let k=0;k<n && this.count<12288;k++){
      const key=id*101+k,u=noise(key),v=noise(key+203),t=(noise(key+414)-.5)*.036;
      const dx=(u+noise(key+601)-1)*r,dz=(v+noise(key+806)-1)*r;
      const w=.39+.74*noise(key+151);
      a.position.setXYZ(this.count,x+dx+t*vx,y+(noise(key+331)-.5)*r*1.9+t*vy,z+dz+t*vz);
      a.color.setXYZ(this.count++,c.r*w,c.g*w,c.b*w);
    }
  }
  finish(){
    const g=this.mesh.geometry;
    g.setDrawRange(0,this.count);
    if(this.count)for(const a of Object.values(g.attributes))changed(a,this.count);
    this.mesh.visible=this.count>0;this.count=0;
  }
}

export class Pour {
  constructor(parent){
    this.skin=new FlowSurface();this.fines=new Fines();this.chunks=new Fragments(3600);
    parent.add(this.skin.mesh,this.fines.mesh,this.chunks.mesh);
  }
  clear(){this.skin.clear();this.fines.count=this.chunks.count=0;this.fines.finish();this.chunks.finish();}
  begin(){this.skin.clear();}
  // Pump material is already metered onto the ground by the mixer. Rebuild
  // only the visible column between its live hose tip and the receiving face.
  hose(p,floor,g,wet,time){
    const length=Math.max(.045,Math.min(4,p.y-floor));
    const n=Math.ceil(length/.055);
    for(let i=0;i<=n;i++){
      const t=i/n,phase=time*17-i*.61, x=p.x+.013*Math.sin(phase)*t,z=p.z+.017*Math.cos(phase*.7)*t;
      if(g===KIND.concrete || g===KIND.mud || g===KIND.asphaltemulsion)
        this.skin.drop(x,p.y-length*t,z,g,wet,(.11-.023*t+.006*Math.cos(phase))*(i===n?1.29:1));
      else if(i%2===0)this.sample(Math.imul(i+Math.floor(time*30),0x9e3779b1),g,wet,x,p.y-length*t,z,0,-2,0,phase,.082);
    }
  }
  sample(id,g,wet,x,y,z,vx,vy,vz,spin,r){
    if(g===KIND.grass)g=KIND.soil;
    if(!grains[g])return false;
    const sand=g===KIND.sand || g===KIND.coarsesand || g===KIND.silt;
    const viscous=g===KIND.concrete||g===KIND.asphaltemulsion||g===KIND.mud;
    if(viscous){
      const radius=(g===KIND.asphaltemulsion?.077:g===KIND.concrete?.112:.128)*
        (.79+.42*noise(id+419));
      if(!this.skin.drop(x,y,z,g,wet,radius))return false;
      if(Math.abs(vy)>3.5)this.skin.drop(x-vx*.013,y-vy*.013,z-vz*.013,g,wet,radius*.88,.77);
      if(g!==KIND.mud)return true;
    }
    if(g===KIND.snow || g===KIND.greyclay || g===KIND.clay){
      this.fines.put(id,g,wet,x,y,z,vx,vy,vz,g===KIND.snow?32:11,.097);
      if(this.skin.drop(x,y,z,g,wet,gradeRadius(g,noise(id+3))*1.82,.66+wet*.27))return true;
    }
    if(sand){
      this.fines.put(id,g,wet,x,y,z,vx,vy,vz,g===KIND.silt?136:g===KIND.sand?172:115,Math.min(.154,r*.87+.025));
      // A dense stream occludes its own core. Its fringe remains individual grains.
      if(g===KIND.silt || wet>.28)this.skin.drop(x,y,z,g,wet,.072+.034*noise(id+61),.27+wet*.51);
      else if(g===KIND.coarsesand)for(let k=0;k<5;k++){
        const key=id*37+k;
        this.chunks.put(key,g,wet,x+.14*(noise(key)-.5),y+.13*(noise(key+7)-.5),z+.14*(noise(key+19)-.5),
          gradeRadius(g,noise(key+33)),spin,spin*.61,spin*.47,.93,0);
      }
      return true;
    }
    const p=grains[g];
    const n=viscous?1:p.radius>.075?1+(noise(id+77)>.32):4+Math.floor(noise(id+24)*7);
    // Reserve a graded piece per remaining simulation parcel. A busy
    // bucket should thin the fringe before changing the shape of the load.
    const pieces=this.chunks.count>this.chunks.max-1024 ? 1:n;
    if(this.chunks.count+pieces>this.chunks.max)return false;
    for(let j=0;j<pieces;j++){
      const s=id*47+j, f=j===0?0:r*.64, t=(noise(s+33)-.5)*.023;
      const radius=gradeRadius(g,noise(s+248));
      this.chunks.put(s,g,wet,x+f*(noise(s+5)-.5)+vx*t,y+f*(noise(s+17)-.5)+vy*t,z+f*(noise(s+87)-.5)+vz*t,
        radius,spin+6*noise(s+7),spin*.61+6*noise(s+3),spin*.47,.93,0);
    }
    if(p.radius<.068 && !viscous)this.fines.put(id,g,wet,x,y,z,vx,vy,vz,14,.113);
    return true;
  }
  finish(){this.skin.finish();this.fines.finish();this.chunks.finish();}
}
