import * as T from 'three';
import {noise} from './granular.js';

// Short waves on top of the volume-conserving depth grid. Wet impacts
// depress the centre and spread a damped ring. Residue follows the last
// wetted height on metal, independently of the current free surface.
export class Paste {
  constructor(h){
    const n=h.foot.length, p=h.edge.length;
    this.z=new Float32Array(n);
    this.v=new Float32Array(n);
    this.history=new Float32Array(p);
    this.life=0;
    const geo=new T.BufferGeometry(),idx=[];
    this.pos=new T.BufferAttribute(new Float32Array(p*6),3);
    this.col=new T.BufferAttribute(new Float32Array(p*6),3);
    geo.setAttribute('position',this.pos);
    geo.setAttribute('color',this.col);
    for(let i=0;i<p;i++){
      const a=i*2,b=(a+2)%(p*2);
      idx.push(a,b,a+1,a+1,b,b+1);
    }
    geo.setIndex(idx);
    this.mesh=new T.Mesh(geo,new T.MeshLambertMaterial({side:T.DoubleSide,vertexColors:true}));
    this.mesh.name='Wet contact'; this.mesh.frustumCulled=false;
    this.clear();h.mesh.add(this.mesh);
  }
  hit(h,x,z,a,paste){
    const i=(x+h.w/2)/h.dx,j=z/h.dz;
    const force=Math.min(1.35,Math.sqrt(a/h.cap)*4.7)*paste;
    for(let r=Math.max(0,Math.floor(j)-4);r<=Math.min(h.nz,j+4);r++)
      for(let c=Math.max(0,Math.floor(i)-4);c<=Math.min(h.nx,i+4);c++){
        const d=(c-i)**2+(r-j)**2,q=r*(h.nx+1)+c;
        this.v[q]=T.MathUtils.clamp(this.v[q]+force*(d*.39-1)*Math.exp(-d*.39),-1.3,1.3);
      }
    this.life=1.5;
  }
  step(h,dt){
    const z=this.z,v=this.v,W=h.nx+1;
    this.life=Math.max(0,this.life-dt);
    const step=Math.min(.016,dt/2), damp=Math.exp(-step*7);
    for(let pass=0;pass<2;pass++){
      for(let j=0,k=0;j<=h.nz;j++)for(let i=0;i<=h.nx;i++,k++){
        const lap=(i?z[k-1]:z[k])+(i<h.nx?z[k+1]:z[k])+(j?z[k-W]:z[k])+(j<h.nz?z[k+W]:z[k])-4*z[k];
        v[k]=(v[k]+step*(270*lap-38*z[k]))*damp;
      }
      for(let k=0;k<z.length;k++)z[k]=T.MathUtils.clamp(z[k]+v[k]*step,-.053,.053);
    }
    if(!this.life){v.fill(0);z.fill(0);}
  }
  film(h,dt){
    const a=h.mesh.geometry.attributes, p=this.pos,c=this.col;
    let visible=false;
    for(let i=0;i<h.edge.length;i++){
      const k=h.edge[i],j=Math.floor(k/(h.nx+1)),q=k%(h.nx+1),r=noise(i*937);
      const lip=j===0?h.wZ0:j===h.nz?h.wZ1:h.wX;
      const bottom=Math.max(h.foot[k],h.cv[k]-.016);
      const paste=a.surfaceLook.getW(k);
      const wet=paste>.3 && h.cv[k]>h.foot[k]+.006;
      const mark=Math.min(lip-.006,h.cv[k]+(.007+.028*r)*paste);
      const top=this.history[i]=wet?Math.max(mark,this.history[i]-dt*(.012+.065*r)):bottom;
      const x=(q*h.dx-h.w/2)*.997,z=h.l*.0015+j*h.dz*.997;
      p.setXYZ(i*2,x,bottom,z);p.setXYZ(i*2+1,x,Math.max(bottom,top),z);
      if(top>bottom)visible=true;
      const color=a.color.array;
      for(let t=0;t<3;t++){
        const value=color[k*3+t];
        c.array[i*6+t]=value*.75;c.array[i*6+t+3]=value*(.66+r*.43);
      }
    }
    p.needsUpdate=c.needsUpdate=true;
    this.mesh.visible=visible;
  }
  clear(){
    this.z.fill(0);this.v.fill(0);this.history.fill(-1);this.mesh.visible=false;this.life=0;
  }
}
