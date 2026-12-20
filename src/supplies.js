import {GROUND,KIND,beginBite} from './materials.js';
import {discharge,roomFor} from './framework/cargo.js';
import {warn} from './framework/forces.js';
const goods=new Set([KIND.asphalt,KIND.asphaltemulsion,KIND.concrete]);
const feeds=new Set([KIND.gravel,KIND.cobbles,KIND.rubble,KIND.crushedstone,KIND.asphalt]);
const crush=new Set([KIND.rock,KIND.redrock,KIND.cobbles,KIND.rubble,KIND.gravel,KIND.concrete]);
const array=()=>new Float64Array(GROUND.length);
export function convert(material,mode){
  if(mode==='base' && feeds.has(material))return KIND.roadbase;
  if(mode==='crush' && crush.has(material))return KIND.crushedstone;
  return material;
}
// Reference volume is fixed to dry mass. Moisture stays with the solids.
// Product volume changes with density. Excess pore water drains at the tool.
export function processCut(m,x,z,r,depth,limit,mode){
  const s=m.sand,parts=beginBite(m),mo=m.mo||{};
  const got=s.cutBelow(x,z,r,s.heightAt(x,z)-depth,limit,mo,{parts,breaker:mode==='crush',steep:true,bevel:0});
  let changed=0;
  for(let k=0;k<parts.length;k++){
    const v=parts[k];if(!(v>0))continue;
    const g=convert(k,mode),out=v*GROUND[k].density/GROUND[g].density;
    const water=parts.sampled?parts.water[k]:v*mo.v;
    const wet=Math.min(GROUND[g].mMax,water/out);
    s.addMound(x,z,r*1.19,out,wet,g,true);
    if(water>wet*out+1e-7)s.addWater(x,z,r,(water-wet*out)*.3);
    if(g!==k){
      changed+=out;
      const ledger=m.fleet?.supplies?.ledger;
      if(ledger){ledger.processed[k]+=v;ledger.produced[g]+=out;}
    }
  }
  m.cutting=changed>0?1:0;
  return {got,changed};
}
export function withdraw(s,x,z,r,g,want,receive,{floor=.1,loose=true,avoid}={}){
  if(!s || !s.inside(x,z) || !(want>0))return 0;
  const [ci,cj]=s.toCell(x,z),rad=Math.ceil(r/s.dx),n=s.n;
  let moved=0;
  for(let j=Math.max(1,Math.floor(cj-rad));j<=Math.min(n-2,cj+rad) && moved<want-1e-8;j++){
    for(let i=Math.max(1,Math.floor(ci-rad));i<=Math.min(n-2,ci+rad) && moved<want-1e-8;i++){
      const k=j*n+i;
      if((ci-i)**2+(cj-j)**2>rad*rad || s.surfaceKind(k)!==g || (loose && s.pack[k]>128) || avoid?.has?.(k))continue;
      if(avoid?.contains && avoid.contains(...s.toWorld(i,j),.12))continue;
      const q=Math.min(s.mobileDepth(k),s.h[k]-floor,want-moved);
      if(!(q>1e-5))continue;
      const a=Math.min(q,receive(q,s.m[k],g));
      if(!(a>0))break;
      s.h[k]-=a;s.lose(k,a);moved+=a;
    }
  }
  if(moved)s.wakeCells(Math.max(0,Math.floor(ci-rad)),Math.max(0,Math.floor(cj-rad)),Math.min(n-1,Math.ceil(ci+rad)),Math.min(n-1,Math.ceil(cj+rad)));
  return moved;
}
export function pump(s,x,z,r,want){
  if(!s?.inside(x,z) || !(want>0))return 0;
  const [cx,cz]=s.toCell(x,z),R=Math.ceil(r/s.dx),n=s.n;let got=0;
  for(let j=Math.max(1,Math.floor(cz-R));j<=Math.min(n-2,cz+R)&&got<want;j++)
    for(let i=Math.max(1,Math.floor(cx-R));i<=Math.min(n-2,cx+R)&&got<want;i++){
      const k=j*n+i;
      if((i-cx)**2+(j-cz)**2>R*R || (s.ice && s.iced(k)))continue;
      const river=s.far?.store?.runoff;
      if(river && s.stream?.[k]>.01 && s.shore[k]!==255){
        const take=-river.exchange(s,i,j,-Math.min(want-got,s.stream[k]-.005));
        got+=take;s.stream[k]=Math.max(0,s.stream[k]-take);
      }
      if(s.w[k]<.012 || got>=want)continue;
      const a=Math.min(want-got,s.w[k]-.004);
      // A screened intake takes free water and leaves the suspended mass.
      s.setWaterCell(k,s.w[k]-a);s.dried-=a;got+=a;
    }
  return got;
}
export function useWater(m,q){
  const supplies=m.fleet?.supplies;
  if(!(m.tank>0) && supplies?.auto && m.sand.frame>=(m.nextPump||0)){
    supplies.refill(m);m.nextPump=m.sand.frame+90;
  }
  const v=Math.min(m.tank||0,q);
  if(!(v>0)){warn(m,'Empty tank · park by water and use Bins → Pump');return 0;}
  m.tank-=v;
  if(supplies)supplies.ledger.sprayed+=v;
  return v;
}
export class Supplies{
  constructor(s,fleet){
    this.s=s;this.fleet=fleet;this.auto=false;this.stock=array();this.pipe=0;
    this.ledger={hand:array(),handWater:0,processed:array(),produced:array(),ordered:array(),
      hauled:array(),placed:array(),pumped:0,sprayed:0};
    s.supplies=fleet.supplies=this;
    for(const m of fleet)if(m.kind==='watertruck'||m.kind==='mixer'){
      m.tankCapacity=(m.kind==='watertruck'?8:2.1)/s.dx**2;
      m.tank=m.tankCapacity;
    }
  }
  snapshot(){return {ledger:this.ledger,stock:this.stock,auto:this.auto,pipe:this.pipe};}
  restore(data){if(data)Object.assign(this,data);}
  order(g,units){
    if(g==='pipe'){this.pipe++;return 1;}
    if(!goods.has(g) || !Number.isFinite(units)||units<=0)return 0;
    this.stock[g]+=units;this.ledger.ordered[g]+=units;return units;
  }
  refill(m){
    const {x,z}=m.root.position,s=this.site(x,z);
    const q=pump(s,x,z,6.4,m.tankCapacity-m.tank);
    m.tank+=q;this.ledger.pumped+=q;return q;
  }
  site(x,z){return this.s.inside(x,z)?this.s:this.s.far?.sites?.at(x,z,true);}
  hand(g,v){
    if(g==='water')this.ledger.handWater+=v;
    else this.ledger.hand[g]+=v;
  }
  load(m,g,amount,source=null,auto=this.auto){
    let need=Math.min(amount,roomFor(m,GROUND,m.capacity,g,0));
    if(!(need>0))return 0;
    let total=0;
    const accept=(v,w,k)=>{const taken=m.receive(v,w,k);total+=taken;return taken;};
    if(goods.has(g)){
      if(auto && this.stock[g]<need)this.order(g,need-this.stock[g]);
      if(this.stock[g]>0)this.stock[g]-=accept(Math.min(need,this.stock[g]),GROUND[g].delivery.moisture,g);
    }
    if(total<need && source){
      const s=this.site(source.x,source.z);
      withdraw(s,source.x,source.z,source.r||4.3,g,need-total,accept,{floor:source.floor,avoid:source.avoid});
    }
    if(total<need && auto){
      const bin=this.fleet.depot?.find(g);
      if(bin){
        const s=this.site(bin.x,bin.z);
        withdraw(s,bin.x,bin.z,bin.r-.18,g,need-total,accept,{loose:false});
      }
    }
    this.ledger.hauled[g]+=total;return total;
  }
  // A road crew may take only what has been delivered to its staging
  // point. Direct dispatch from existing bins is opt-in.
  loadRoad(job,g,want,manual=false){
    const m=job.m,p=job.pts[0],side=job.pts[1],n=Math.hypot(side.x-p.x,side.z-p.z)||1;
    const source={x:p.x+(side.z-p.z)*6/n,z:p.z-(side.x-p.x)*6/n,r:2.7,avoid:job.seen};
    let got=0;
    for(const other of this.fleet){
      if(other===m || other.kind!=='dumptruck' || other.assignedTo || other.drive || other.target || other.carrier || !(other.loadK?.[g]>0))continue;
      const a=other.root.position;if(Math.hypot(a.x-p.x,a.z-p.z)>12)continue;
      got+=discharge(other,want-got,(v,w,k)=>m.receive(v,w,k),g,true);
    }
    this.ledger.hauled[g]+=got;
    if(manual){
      const bin=this.fleet.depot?.find(g);
      if(bin && got<want){
        const s=this.site(bin.x,bin.z);
        const n=withdraw(s,bin.x,bin.z,bin.r-.18,g,Math.min(want-got,roomFor(m,GROUND,m.capacity,g,0)),(v,w,k)=>m.receive(v,w,k),{loose:false});
        got+=n;this.ledger.hauled[g]+=n;
      }
    }
    if(got<want)got+=this.load(m,g,want-got,source);
    return got;
  }
}

export function sitePanel(e){
  const {fleet,road,sand:s}=e,S=fleet.supplies,dialog=document.querySelector('#stockyard');
  const el=document.createElement('details');el.id='site-supplies';
  el.innerHTML='<summary>Site supplies</summary><output></output><section></section><p class="ledger"></p>';
  const style=document.createElement('style');
  style.textContent=`
    #site-supplies{font:600 14px/1.4 system-ui;text-align:left;background:#f5ead0;border-radius:14px;margin:9px auto;padding:9px;color:#352517}
    #site-supplies summary{cursor:pointer;font-size:16px;padding:3px}
    #site-supplies section{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0}
    #site-supplies output{display:block;padding:4px}
    #site-supplies section button{display:block;min-height:38px;width:auto;font:750 13px system-ui;flex:1 0 126px;background:#fffdf7;border:2px solid #674928;border-radius:10px;padding:6px;color:#352517}
    #site-supplies button.active{background:#ffc442}#site-supplies .ledger{font-size:12px;line-height:1.45;margin:5px}
    #stockyard{overflow-y:auto;overscroll-behavior:contain;max-height:85dvh}
  `;document.head.append(style);
  dialog.querySelector('p').after(el);
  const tools=el.querySelector('section'),output=el.querySelector('output');
  const m3=v=>(v*s.dx*s.dx).toFixed(2)+' m³',total=a=>a.reduce((sum,v)=>sum+v,0);
  function draw(msg){
    const m=e.input.machine,breaker=fleet.find(v=>v.kind==='rockbreaker');
    output.textContent=msg||'Haul material to the road start, or send existing stock from a bin. Park near water to pump.';
    tools.replaceChildren();
    function action(label,fn,active=false){
      const a=document.createElement('button');a.textContent=label;a.type='button';a.classList.toggle('active',active);
      a.onclick=()=>{const message=fn();e.changed?.();draw(message);};tools.append(a);
    }
    action('Auto resupply '+(S.auto?'on':'off'),()=>{S.auto=!S.auto;return S.auto?'Uses existing bins and nearby water. Only manufactured goods are ordered.':'Manual supply restored.';},S.auto);
    for(const [k,label] of [[KIND.asphalt,'hot mix'],[KIND.concrete,'concrete'],[KIND.asphaltemulsion,'binder']]){
      action('Order '+label,()=>{S.order(k,6/s.dx**2);return 'Delivered 6 m³ of '+label;});
    }
    if(breaker)action(breaker.cutterMode==='crush'?'Breaker · Crush':'Breaker · Break',()=>{
      breaker.cutterMode=breaker.cutterMode==='crush'?'break':'crush';
      return breaker.cutterMode==='crush'?'Crushing pass on. Work gravel, rock, cobbles or rubble, then use the reclaimer for base.':'Normal breaking pass on.';
    },breaker.cutterMode==='crush');
    for(const v of fleet.filter(o=>o.tankCapacity))action('Pump · '+(v.kind==='watertruck'?'tanker':'mixer'),()=>{
      if(v.carrier||v.rigLock||v.drive)return 'Park on the bank before pumping.';
      const q=S.refill(v);return q?'Pumped '+m3(q):v.tank>=v.tankCapacity-.01?'Tank full':'Move within 6 m of open water.';
    });
    if(road.active && road.pass[4])action('Send '+GROUND[road.pass[3]].name,()=>{
      if(!road.waiting)return 'Wait for the crew to request stock.';
      const q=road.refill(true);
      return q?'Loaded '+m3(q):'No matching stock. Produce more on site or haul a load to the start.';
    },road.waiting);
    if(m && ['dumptruck','mixer'].includes(m.kind))action('Load nearby pile',()=>{
      if(m.carrier || m.rigLock || m.drive || m.assignedTo)return 'Choose a free, stationary truck.';
      const {x,z}=m.root.position;
      let v=0;
      for(const b of fleet.depot.piles)if(Math.hypot(b.x-x,b.z-z)<11){
        const a=S.site(b.x,b.z);
        v+=withdraw(a,b.x,b.z,b.r-.2,b.kind,roomFor(m,GROUND,m.capacity,b.kind,0),(q,w,k)=>m.receive(q,w,k),{loose:false});
        S.ledger.hauled[b.kind]+=v;if(v)break;
      }
      return v?'Loaded '+m3(v):'Park beside a stocked bin with spare capacity.';
    });
    e.environment?.controls(action);
    const L=S.ledger;
    el.querySelector('.ledger').textContent='Hot mix '+m3(S.stock[KIND.asphalt])+' · Concrete '+m3(S.stock[KIND.concrete])+
      ' · Binder '+m3(S.stock[KIND.asphaltemulsion])+' · Crushed here '+m3(L.produced[KIND.crushedstone])+' · Base made '+m3(L.produced[KIND.roadbase])+
      ' · Tanker '+m3(fleet.find(t=>t.kind==='watertruck')?.tank||0)+' · Hand tools '+m3(total(L.hand))+' + '+m3(L.handWater)+' water';
  }
  el.ontoggle=()=>draw();document.querySelector('#bins').addEventListener('click',()=>draw());
  return el;
}
