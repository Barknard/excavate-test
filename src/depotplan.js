// A radial motor pool. Empty sectors become through lanes. Reserve the
// departure corridor as well as the parked footprint before shuffling bays.
export function planDepot(sand,random,count,piles) {
  if(piles.length){
    // A clear central court, four cross aisles and loading space at both ends.
    const bays=[];
    for(const side of [-1,1]){
      for(let i=-3;i<=3;i++)bays.push({x:6*i,z:18*side,heading:side>0?Math.PI:0});
      for(let i=-2;i<=2;i++)bays.push({x:side<0?-16.2:18,z:6*i,heading:-side*Math.PI/2});
    }
    for(const bay of bays){bay.x*=2;bay.z*=2;}
    for(let i=bays.length-1;i>0;i--){
      const j=Math.floor(random()*(i+1));[bays[i],bays[j]]=[bays[j],bays[i]];
    }
    return bays;
  }
  const start=random()*Math.PI*2;
  let best=[];
  for(const [n,r] of [[24,16.75],[25,16.55],[24,15.86],[26,17.7],[28,19],[30,20.4],[32,21.6]]) {
    for(let turn=0;turn<6;turn++){
      if(piles.length && r>17.7)continue;
      const slots=[];
      for(let i=0;i<n;i++){
        const heading=(start+(i+turn/6)*Math.PI*2/n)%(2*Math.PI);
        const dx=Math.sin(heading),dz=Math.cos(heading);
        let ok=true;
        for(let d=-2;d<=5;d+=.75) {
          const x=dx*(r+d),z=dz*(r+d);
          if(!sand.inside(x,z,1.7) || (!sand.far && sand.keepOff(x,z,1.65)) ||
            piles.some(p=>Math.hypot(x-p.x,z-p.z)<p.r+1.6)) {ok=false;break;}
          for(const side of [-1,0,1]) if(sand.sample(sand.w,x+side*dz,z-side*dx)>.012) ok=false;
          if(!ok) break;
        }
        if(ok) slots.push({x:r*dx,z:r*dz,heading});
      }
      if(slots.length>best.length) best=slots;
      if(best.length>=count) break;
    }
    if(best.length>=count) break;
  }
  for(let i=best.length-1;i>0;i--){
    const j=Math.floor(random()*(i+1));
    [best[i],best[j]]=[best[j],best[i]];
  }
  return best;
}
