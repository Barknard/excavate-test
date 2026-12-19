import * as T from 'three';
import {KIND,GRADES} from './materials.js';
import {noise,field} from './granular.js';

const soft=new Set([KIND.sand,KIND.coarsesand,KIND.snow,KIND.clay,KIND.greyclay,KIND.mud,KIND.concrete,KIND.silt,KIND.asphaltemulsion]);
export const softKind=g=>soft.has(g)?GRADES[g].relief:0;

// A connected top skin for powders, cohesive lumps and paste. Keep the
// coarse rim vertices untouched so the curved metal and edge strip still fit.
export class SoftLoad {
  constructor(h){
    const nx=this.nx=h.nx*3,nz=this.nz=h.nz*3,n=(nx+1)*(nz+1);
    const geo=new T.BufferGeometry(), base=h.mesh.geometry;
    this.base=base;this.pairs=[];
    this.y=new Float32Array(n);this.relief=new Float32Array(n);
    this.fold=new Float32Array(n);this.age=0;
    for(const [name,attr] of Object.entries(base.attributes)){
      const a=new T.BufferAttribute(new Float32Array(n*attr.itemSize),attr.itemSize);
      geo.setAttribute(name,a);
      if(name!=='position' && name!=='normal')this.pairs.push([attr.array,a.array,a.itemSize]);
    }
    const idx=[];
    for(let j=0,k=0;j<=nz;j++)for(let i=0;i<=nx;i++,k++){
      const x=i*h.w/nx,z=j*h.l/nz;
      geo.attributes.position.setXYZ(k,x-h.w/2,0,z);
      if(i<nx && j<nz)idx.push(k,k+nx+1,k+1,k+1,k+nx+1,k+nx+2);
    }
    geo.setIndex(idx);
    this.mesh=new T.Mesh(geo,h.mesh.material);this.mesh.name='Cohesive surface';
    this.mesh.castShadow=this.mesh.receiveShadow=true;this.mesh.frustumCulled=false;
    h.mesh.add(this.mesh);
  }
  reseed(h){
    const seed=this.seed=h.seed, angle=6.28*noise(seed+109),cs=Math.cos(angle),sn=Math.sin(angle);
    for(let j=0,k=0;j<=this.nz;j++)for(let i=0;i<=this.nx;i++,k++){
      const x=i*h.w/this.nx,z=j*h.l/this.nz;
      const u=cs*x+sn*z,v=cs*z-sn*x;
      const warp=field(seed+5,u*3.1,v*3.1);
      const rough=field(seed+11,11*u,11*v);
      this.relief[k]=.83*warp+.33*field(seed+32,6*u,6*v)+.15*rough;
      const shear=field(seed+18,3*u,8*v+warp*1.36);
      this.fold[k]=.48*warp+.69*shear+.26*rough-.39*Math.exp(-28*shear*shear);
    }
  }
  hit(x,z,v){
    this.x=x;this.z=z;this.strength=Math.min(.067,.038+Math.sqrt(v)*.24);this.age=.001;
  }
  update(h){
    const geo=this.mesh.geometry,nx=this.nx,nz=this.nz, W=h.nx+1;
    const p=geo.attributes.position.array, tint=geo.attributes.color.array, y=this.y;
    const enabled=h.detail && h.soft;
    this.mesh.visible=enabled;
    const first=enabled?h.nx*h.nz*6:0;
    this.base.setDrawRange(first,this.base.index.count-first);
    if(!enabled){this.age=0;return;}
    if(this.age)this.age+=h.frameDt;
    if(this.age>.7)this.age=0;
    for(let j=0,k=0;j<=nz;j++)for(let i=0;i<=nx;i++,k++){
      const col=Math.min(h.nx-1,i/3|0),row=Math.min(h.nz-1,j/3|0);
      const s=col+row*W,q=col+row*h.nx, u=i/3-col,v=j/3-row;
      const a=(1-u)*(1-v),b=u*(1-v),c=(1-u)*v,d=u*v;
      for(const [src,dst,size] of this.pairs)for(let r=0;r<size;r++){
        const t=s*size+r;
        dst[k*size+r]=a*src[t]+b*src[t+size]+c*src[t+W*size]+d*src[t+(W+1)*size];
      }
      const cv=h.cv,g=h.kind[q],amount=softKind(g);
      let top=a*cv[s]+b*cv[s+1]+c*cv[s+W]+d*cv[s+W+1];
      if(i>0 && j>0 && i<nx && j<nz && amount && h.h[q]>.002){
        const floor=a*h.foot[s]+b*h.foot[s+1]+c*h.foot[s+W]+d*h.foot[s+W+1];
        const crest=g===KIND.snow || g===KIND.sand || g===KIND.coarsesand?this.relief[k]:this.fold[k];
        const tone=1+Math.min(.22,amount*3.4)*crest;
        for(let t=0;t<3;t++)tint[k*3+t]*=tone;
        const fade=Math.min(1,i*.5,j*.5,(nx-i)*.5,(nz-j)*.5,h.h[q]*13);
        let detail=amount*crest;
        if(this.age && h.look[q*4+3]>.3){
          const r=Math.hypot(p[k*3]-this.x,p[k*3+2]-this.z);
          const wave=(r-.125-this.age*.63)/.074;
          const w=Math.exp(-this.age*6),rim=Math.exp(-wave*wave),core=Math.exp(-r*r/.012);
          detail+=this.strength*w*(.91*rim-core);
          const shade=1+fade*w*(.24*rim-.48*core);
          for(let b=0;b<3;b++)tint[3*k+b]*=shade;
        }
        top=Math.max(floor+.001,top+detail*fade);
      }
      y[k]=p[k*3+1]=top;
    }
    geo.computeVertexNormals();
    for(const a of Object.values(geo.attributes))a.needsUpdate=true;
  }
  at(x,z,h){
    const u=(x/h.w+.5)*this.nx,v=z/h.l*this.nz;
    const i=Math.min(this.nx-1,u|0),j=Math.min(this.nz-1,v|0);
    const a=j*(this.nx+1)+i,c=a+this.nx+1,dx=u-i,dz=v-j,y=this.y;
    return dx+dz<=1 ? y[a]*(1-dx-dz)+y[a+1]*dx+y[c]*dz : y[a+1]*(1-dz)+y[c]*(1-dx)+y[c+1]*(dx+dz-1);
  }
}
