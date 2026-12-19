export { planDepot } from './depotplan.js';
import * as THREE from 'three';

// One draped mesh, never a collision surface. Erase paint in a cut,
// under fill and in standing water. The storage yard can still be dug up.
export function paintDepot(scene,sand,fleet){
  const slots=fleet.filter(m=>m.kind!=='crane').map(m=>m.home);
  const c=document.createElement('canvas'); c.width=256;c.height=512;
  const ctx=c.getContext('2d');
  ctx.fillStyle='rgba(29,40,45,.23)'; ctx.fillRect(11,64,234,422);
  ctx.fillStyle='#fff2c1';
  for(const x of [10,237]){
    ctx.fillRect(x,71,9,376);ctx.fillRect(x,462,9,28);
  }
  ctx.fillRect(10,482,236,8);
  ctx.fillStyle='#3e4142';ctx.fillRect(36,444,184,27);
  ctx.fillStyle='#ffbc28';
  for(let x=36;x<206;x+=34){ctx.beginPath();ctx.moveTo(x,471);ctx.lineTo(x+14,444);ctx.lineTo(x+31,444);ctx.lineTo(x+17,471);ctx.fill();}
  ctx.lineJoin='round'; ctx.lineWidth=14;ctx.strokeStyle='#fff5ce';
  ctx.beginPath();ctx.moveTo(78,51);ctx.lineTo(128,18);ctx.lineTo(178,51);ctx.stroke();
  const map=new THREE.CanvasTexture(c);map.colorSpace=THREE.SRGBColorSpace;
  const pos=[],uv=[],idx=[],base=[],color=[];
  for(const {x,z,heading} of slots){
    const sn=Math.sin(heading),cs=Math.cos(heading);
    for(let j=0;j<=24;j++) for(let i=0;i<=12;i++){
      const v=pos.length/3, u=(i-6)*.29, d=(12-j)*.29+.35;
      const X=x+u*cs+d*sn, Z=z-u*sn+d*cs, y=sand.heightAt(X,Z);
      pos.push(X,y+.025,Z);base.push(y);uv.push(i/12,1-j/24);color.push(1,1,1,1);
      if(i<12 && j<24)idx.push(v,v+1,v+13,v+13,v+1,v+14);
    }
  }
  const g=new THREE.BufferGeometry();
  for(const [k,data,size] of [['position',pos,3],['uv',uv,2],['color',color,4]])
    g.setAttribute(k,new THREE.Float32BufferAttribute(data,size));
  g.setIndex(idx);
  const mesh=new THREE.Mesh(g,new THREE.MeshBasicMaterial({map,transparent:true,opacity:.87,vertexColors:true,
    depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-1}));
  scene.add(mesh);
  let timer=0;
  return dt=>{
    if((timer-=dt)>0)return;
    timer=.4;
    const p=g.attributes.position, a=g.attributes.color;
    let changed=false;
    for(let v=0;v<p.count;v++){
      const x=p.getX(v),z=p.getZ(v);
      if(!sand.inside(x,z,.3)){ if(a.getW(v)){a.setW(v,0);changed=true;} continue; }
      const h=sand.heightAt(x,z), alpha=Math.abs(h-base[v])<.095 && sand.w[sand.cellAt(x,z)]<.01 ? 1:0;
      if(Math.abs(p.getY(v)-h-.025)>.008 || a.getW(v)!==alpha){
        p.setY(v,h+.025);a.setW(v,alpha);changed=true;
      }
    }
    if(changed)p.needsUpdate=a.needsUpdate=true;
  };
}

import {CB,box,rbox,mats} from './machines/kit.js';
import {BASE} from './chunks.js';

export function buildBins(scene,piles){
  const b=new CB(),root=new THREE.Group();
  root.name='Aggregate bunkers';
  root.position.y=BASE;
  for(let i=0;i<5;i++){
    const x=-10+5*i;
    for(let j=0;j<4;j++)for(let k=0;k<3;k++){
      b.add(rbox(.46,.74,1.32,.024),[0xa7a59b,0xbcb9ac,0xd1cfc0][k],x,.36+.74*k,-9.62+j*1.32);
    }
    b.add(box(.5,.09,5.33),0xf3e6c5,x,2.24,-7.64);
    b.add(box(.51,2.28,.32),0x35383b,x,1.14,-5);
    for(let k=0;k<5;k++)b.add(box(.525,.21,.34),0xffb523,x,.31+k*.44,-5);
  }
  for(const [i,p] of piles.entries()){
    for(let k=0;k<3;k++)b.add(rbox(4.55,.74,.48,.02),[0x969687,0xb4b4aa,0xd3cfbc][k],p.x,.36+.74*k,-10);
    b.add(box(4.55,.11,.5),0xe4decb,p.x,2.24,-10);
    const c=document.createElement('canvas');c.width=512;c.height=100;
    const g=c.getContext('2d');g.fillStyle='#243238';g.fillRect(0,0,512,100);
    g.fillStyle='#ffbd25';g.fillRect(4,4,98,92);
    g.font='bold 64px Arial';g.textAlign='center';g.fillStyle='#21272a';g.fillText('0'+(i+1),53,73);
    g.fillStyle='#fff5dc';g.fillText(p.name.toUpperCase(),305,73);
    const map=new THREE.CanvasTexture(c);map.colorSpace=THREE.SRGBColorSpace;
    b.add(box(4,.8,.15),0x303436,p.x,2.64,-10);
    const sign=new THREE.Mesh(new THREE.PlaneGeometry(3.95,.77),new THREE.MeshBasicMaterial({map}));
    sign.position.set(p.x,2.64,-9.91);root.add(sign);
  }
  b.build(root);scene.add(root);
}
