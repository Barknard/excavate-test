export { planDepot } from './depotplan.js';
import * as THREE from 'three';

// One draped mesh, never a collision surface. Erase paint in a cut,
// under fill and in standing water. The storage yard can still be dug up.
export function paintDepot(scene,sand,fleet){
  const slots=fleet.filter(m=>m.kind!=='crane').map(m=>({...m.home,tipper:!!m.spec?.tipper,long:!!m.transport,heavy:m.kind==="mobilecrane"}));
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
  // The long bays share a draw with the ordinary stalls. Mark their
  // runway with a separate strip of alternating chevrons behind the deck.
  const pos=[],uv=[],idx=[],base=[],color=[];
  for(const {x,z,heading,long,heavy,tipper} of slots){
    const sn=Math.sin(heading),cs=Math.cos(heading);
    if(long){
      for(let j=0;j<10;j++)for(const side of [-1,1]){
        const v=pos.length/3;
        for(let k=0;k<4;k++){
          const u=side*((k%2)*.68+2.25),d=-17.55-j*1.09-(k>>1)*.34-(k%2)*.36;
          const X=x+u*cs+d*sn,Z=z-u*sn+d*cs,y=sand.heightAt(X,Z);
          pos.push(X,y+.038,Z);base.push(y);uv.push(.04,.45);color.push(1,.63,.04,1);
        }
        idx.push(v,v+1,v+2,v+2,v+1,v+3,v+2,v+1,v,v+3,v+1,v+2);
      }
    }
    for(let j=0;j<=24;j++) for(let i=0;i<=12;i++){
      const v=pos.length/3, u=(i-6)*(long?.62:tipper?.43:heavy?.437:.34), d=tipper?4.6-j*.675:heavy?9.6-j*.77:long?5.6-j*1.47:(12-j)*.29+.35;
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
  let timer=0,quarter=0;
  return dt=>{
    if((timer-=dt)>0)return;
    timer=.1;
    const p=g.attributes.position, a=g.attributes.color;
    let changed=false;
    const start=Math.floor(p.count*quarter/4),end=Math.floor(p.count*(quarter+1)/4);
    quarter=(quarter+1)%4;
    for(let v=start;v<end;v++){
      const x=p.getX(v),z=p.getZ(v);
      if(!sand.inside(x,z,.3))continue;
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

import {BANKS} from './biomes.js';
import {GROUND} from './materials.js';
const number=i=>String(i+1).padStart(2,'0');
export function buildBins(scene,piles){
  for(const [idx,bank] of BANKS.entries()){
    const b=new CB(),root=new THREE.Group(),half=bank.keys.length*2.5;
    root.name='Aggregate bunkers '+idx;
    root.position.set(bank.x,BASE,bank.z);
    root.scale.set(2,1.5,2);
    root.rotation.y=Math.atan2(bank.dx,bank.dz);
    for(let x=-half;x<=half;x+=5){
      for(let j=0;j<4;j++)for(let k=0;k<3;k++){
        b.add(rbox(.46,.74,1.32,.024),[0xa7a59b,0xbcb9ac,0xd1cfc0][k],x,.36+.74*k,-2.12+j*1.32);
      }
      b.add(box(.5,.09,5.33),0xf3e6c5,x,2.24,-.14);
      b.add(box(.51,2.28,.32),0x35383b,x,1.14,2.5);
      for(let k=0;k<5;k++)b.add(box(.525,.21,.34),0xffb523,x,.31+k*.44,2.5);
    }
    for(const [i,p] of piles.entries()){
      if(p.bank!==idx)continue;
      const x=((p.x-bank.x)*bank.dz-(p.z-bank.z)*bank.dx)/2;
      for(let k=0;k<3;k++)b.add(rbox(4.55,.74,.48,.02),[0x969687,0xb4b4aa,0xd3cfbc][k],x,.36+.74*k,-2.5);
      b.add(box(4.55,.11,.5),0xe4decb,x,2.24,-2.5);
      const c=document.createElement('canvas');c.width=512;c.height=100;
      const g=c.getContext('2d');g.fillStyle='#243238';g.fillRect(0,0,512,100);
      g.fillStyle='#ffbd25';g.fillRect(4,4,98,92);
      g.font='bold 64px Arial';g.textAlign='center';g.fillStyle='#21272a';g.fillText(number(i),53,73);
      g.fillStyle='#fff5dc';g.fillText(p.name.toUpperCase(),305,73,382);
      const map=new THREE.CanvasTexture(c);map.colorSpace=THREE.SRGBColorSpace;
  // The long bays share a draw with the ordinary stalls. Mark their
  // runway with a separate strip of alternating chevrons behind the deck.
      b.add(box(4,.8,.15),0x303436,x,2.64,-2.5);
      const sign=new THREE.Mesh(new THREE.PlaneGeometry(3.95,.77),new THREE.MeshBasicMaterial({map}));
      const side=bank.dx<0?-1:1;
      sign.position.set(x,2.64,-2.5+side*.095);
      if(side<0)sign.rotation.y=Math.PI;
      root.add(sign);
    }
    b.build(root);scene.add(root);
  }
}

export function binFinder(piles,choose){
  const open=document.createElement('button'),panel=document.createElement('dialog');
  open.id='bins';open.textContent='Bins';open.title='Find a stockpile';
  panel.className='bin-list';panel.id='stockyard';
  panel.innerHTML='<h2>Stockyard<button aria-label="Close">×</button></h2><p>Visit a bin and select its material. Tap a pile with the shovel, then tap where to drop it.</p><div></div><h3>Snow and surface tools</h3><div></div>';
  const [bins,tools]=panel.querySelectorAll('div');
  function card(row,label,k,p){
    const btn=document.createElement('button'),swatch=document.createElement('span');
    swatch.style.cssText='width:75%;height:9px;border-radius:5px;border:1px solid #34251350;background:'+GROUND[k].col[0];
    btn.dataset.kind=k;btn.append(swatch,label);
    btn.onclick=()=>{panel.close();choose(k,p);};
    row.append(btn);
  }
  piles.forEach((p,i)=>card(bins,number(i)+' '+p.name,p.kind,p));
  GROUND.forEach(({name},k)=>{if(!piles.some(p=>p.kind===k))card(tools,name==='grass'?'Turf':name,k);});
  panel.querySelector('button').onclick=()=>panel.close();
  open.onclick=()=>panel.showModal();
  document.body.append(open,panel);
}
