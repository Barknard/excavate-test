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
