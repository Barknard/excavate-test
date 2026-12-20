import * as THREE from 'three';
import {along,heading,distance} from './framework/schedule.js';

// Ground-following field marks. Instance counts reveal the survey in
// order and run backwards at cleanup. No terrain or collision edits.
export class WorkZone{
  constructor(scene,sand){
    this.s=sand;
    this.group=new THREE.Group();this.group.name='Survey stakes';
    scene?.add(this.group);
    this.layers=[];
    const mesh=(geometry,color,n=128)=>{
      const mat=new THREE.MeshStandardMaterial({color,roughness:.93,metalness:0});
      const b=new THREE.InstancedMesh(geometry,mat,n);
      b.frustumCulled=false;b.receiveShadow=true;b.count=0;
      this.group.add(b);this.layers.push(b);return b;
    };
    this.base=mesh(new THREE.BoxGeometry(.48,.067,.48),0x262732);
    this.cone=mesh(new THREE.CylinderGeometry(.045,.2,.62,12),0xff5707);
    this.band=mesh(new THREE.CylinderGeometry(.083,.113,.107,12),0xfff9df);
    this.base.castShadow=this.cone.castShadow=true;
    this.chalk=mesh(new THREE.BoxGeometry(1,1,1),0xffcc38,640);
    this.white=mesh(new THREE.BoxGeometry(1,1,1),0xf8f3db,640);
    this.obj=new THREE.Object3D();
    this.clear();
  }
  clear(){this.group.visible=false;this.count=0;for(const b of this.layers){b.count=0;b.ticks=[];}}
  layout(pts,post,width=3.58,field=null){
    this.clear();
    const s=this.s,o=this.obj;
    const put=(b,p,dy,w=1,h=1,d=1,pitch=0)=>{
      if(!s.inside(p.x,p.z,.1) || b.ticks.length>=b.instanceMatrix.count)return;
      o.position.set(p.x,s.heightAt(p.x,p.z)+dy,p.z);
      o.rotation.set(-pitch,p.h,0,'YXZ');o.scale.set(w,h,d);o.updateMatrix();
      b.setMatrixAt(b.ticks.length,o.matrix);b.ticks.push(this.count);
    };
    const cone=p=>{
      put(this.base,p,.048);put(this.cone,p,.392);put(this.band,p,.512);
    };
    const dash=(p,b=this.chalk,len=.52,w=.105)=>{
      const a=along(p,p.h,-len/2),z=along(p,p.h,len/2);
      const dy=s.heightAt(z.x,z.z)-s.heightAt(a.x,a.z);
      put(b,p,.047,w,.026,Math.hypot(dy,len),Math.atan2(dy,len));
    };
    const h=heading(pts[0],pts[1]),last=pts.length-1;
    let interval=0,since=0;
    for(let i=0;i<=last;i++){
      if(i){const d=distance(pts[i-1],pts[i]);interval+=d;since+=d;}
      if(i!==0 && i!==last && interval<.86)continue;
      const a=heading(pts[Math.max(0,i-1)],pts[Math.min(last,i+1)]);
      for(const side of [-1,1]){
        if(!i || since>=3.4 || (i===last && since>1.4))cone(along(pts[i],a,0,side*width));
        dash(along(pts[i],a,0,side*(width-.39)));
      }
      if(since>=3.4)since=0;
      interval=0;this.count++;
    }
    if(field?.stock){
      for(const q of [field.bay,field.stock]){
        for(const side of [-1,1])for(const end of [-1,1]){
          const point=along(q,q.h,2.45*end,1.68*side);
          if(q===field.stock)cone(point);
          dash(along(point,q.h,-end*.58),this.white,1.16,.12);
          dash({...along(point,q.h,0,-side*.44),h:q.h+Math.PI/2},this.white,.88,.12);
        }
        this.count++;
      }
    }
    // The foreman's bay and stop bar identify the correct end to enter.
    for(const f of [-2.7,2.7])for(const side of [-1,1]){
      dash(along(post,post.h,f-Math.sign(f)*.48,1.55*side),this.white,.96);
      dash({...along(post,post.h,f,1.06*side),h:post.h+Math.PI/2},this.white,.98);
      this.count++;
    }
    for(const side of [-1,1]){
      dash({...along(pts[0],h,-1.1,.93*side),h:h+Math.PI/2},this.white,1.8,.17);
      dash({...along(pts[0],h,-2.5,.32*side),h:h-side*.76},this.white,.98,.15);
    }
    this.count++;
    for(const b of this.layers)b.instanceMatrix.needsUpdate=true;
  }
  reveal(f){
    this.group.visible=f>0;
    for(const b of this.layers){
      let n=0;while(n<b.ticks.length && b.ticks[n]<this.count*f)n++;
      b.count=n;
    }
  }
}
