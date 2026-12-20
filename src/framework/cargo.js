// load and loadK are conserved bank-volume units (one metre times cell area).
// Packing changes pore space, never the number of units. Keep water as a
// separate moment so a partial pour doesn't give the driest grains free water.
export function areaOf(m) { return (m.sand?.dx || 1/6)**2; }
export function expansion(g,wet=0,pack=0) {
  const swell=g.swell??(g.name==='snow'?.32:g.density>2200?.05:
    g.name==='peat'?.27:g.roll>.4?.10:.16);
  return 1+swell*(1-.42*Math.min(1,wet))*(1-Math.min(1,pack));
}
export function inventory(m,table,out=m._inventory??={}) {
  const parts=m.loadK, water=m.loadWater, packing=m.loadPack;
  let dry=0,added=0,bulk=0,total=0;
  if(m.load>0 && parts)for(let k=0;k<parts.length;k++){
    const q=parts[k]; if(!(q>0))continue;
    const g=table[k]||table[0],wet=water?water[k]/q:m.loadMoist||0;
    dry+=q*(g.density||1600);added+=q*wet*300;
    bulk+=q*expansion(g,wet,packing?packing[k]/q:0);total+=q;
  }
  const missing=Math.max(0,(m.load||0)-total);
  if(missing){
    const g=table[m.loadMat]||table[0],wet=m.loadMoist||0;
    dry+=missing*(g.density||1600);added+=missing*wet*300;bulk+=missing*expansion(g,wet);
  }
  const a=areaOf(m);
  out.dryKg=dry*a;out.waterKg=added*a;out.kg=(dry+added)*a;
  out.bulk=bulk;out.looseM3=bulk*a;out.bankM3=(m.load||0)*a;
  return out;
}
export function roomFor(m,table,capacity,k,wet){
  const spare=capacity-inventory(m,table).bulk;
  return Math.max(0,spare/expansion(table[k]||table[0],wet));
}
export function addPart(o,table,k,v,wet=o.loadMoist||0,pack=0) {
  const t=o.loadK??=new Float64Array(table.length);
  const w=o.loadWater??=new Float64Array(table.length);
  const p=o.loadPack??=new Float64Array(table.length);
  if(!(o.load>1e-9)){t.fill(0);w.fill(0);p.fill(0);o.loadMat=k;}
  t[k]+=v;w[k]+=v*wet;p[k]+=v*pack;
  if(t[k]>t[o.loadMat|0])o.loadMat=k;
}
// Write to the destination first. A full or interrupted receiver leaves the
// remainder on the source. Keep the selected kind at the physical lip first.
export function discharge(o,want,receive,kind,only=false){
  if(!(o.load>0 && want>0))return 0;
  const t=o.loadK,w=o.loadWater,p=o.loadPack,h=o.hheap||o.heap;
  let left=Math.min(want,o.load),moved=0;
  if(kind==null){
    const lip=o._lip??={};
    kind=h?.pick?.(lip)?lip.kind:o.loadMat;
  }
  while(left>1e-10){
    let count=t?.[kind]||0;
    if(!count && !only){kind=o.loadMat;count=t?.[kind]||0;}
    if(!count && only && kind!==o.loadMat)return moved;
    const q=Math.min(left,count||o.load),wet=count && w?w[kind]/count:o.loadMoist||0;
    const packed=count && p?p[kind]/count:0;
    const used=receive(q,wet,kind,packed);
    const a=used===undefined?q:Math.min(q,Math.max(0,used));
    if(!(a>0))break;
    const water=(o.loadMoist||0)*o.load-a*wet;
    o.load=Math.max(0,o.load-a);
    o.loadMoist=o.load>1e-9?Math.max(0,water/o.load):0;
    left-=a;moved+=a;
    if(count){
      t[kind]=Math.max(0,count-a);
      if(w)w[kind]=wet*t[kind];
      if(p)p[kind]=packed*t[kind];
      let best=0;
      for(let i=1;i<t.length;i++)if(t[i]>t[best])best=i;
      if(t[best]>0)o.loadMat=best;
    }
    if(only || a<q)break;
    kind=o.loadMat;
  }
  if(o.load<1e-9){o.load=0;o.loadMoist=0;o._gOwe=o._gSpill=0;t?.fill(0);w?.fill(0);p?.fill(0);}
  return moved;
}
export function transferLoad(m,to,want){
  return discharge(m,want,(q,wet,k)=>to.receive(q,wet,k));
}
export function emptyAt(m,x,z,r){
  discharge(m,m.load,(v,wet,k)=>{m.sand.addMound(x,z,r,v,wet,k);});
}
// Moments of the simulated columns, including lateral displacement on turns.
export function loadCentre(m,table){
  const h=m.hheap||m.heap, c=m._loadCentre??={};
  let weight=0,x=0,z=0,y=0;
  if(h?.h && m.load>0)for(let i=0;i<h.h.length;++i){
    const d=h.h[i];if(!(d>0))continue;
    const a=d*((table[h.kind[i]]?.density||1600)+300*(h.wet[i]||0));
    x+=h.cx(i%h.nx)*a;z+=(h.cz(Math.floor(i/h.nx))-h.l*.5)*a;
    y+=(h.fl[i]+d*.5)*a;weight+=a;
  }
  c.x=x/(weight||1);c.z=z/(weight||1);c.y=y/(weight||1);
  return c;
}
