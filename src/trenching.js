// Profile dimensions in site metres. The same geometry drives the chain,
// travel offsets, contact envelope, spoil outlet and fleet work profile.
export const CHAIN = Object.freeze({
  pivotZ:1.04, pivotY:.56, length:1.68, tooth:.21, width:.59, depth:.94,
  stow:-.31, feed:.83, chainSpeed:2.85, outlet:1.33, throwRadius:.43,
  capacity:.56, interval:1/15
});

export function engagement(p,depth=p.depth) {
  const angle=Math.asin(Math.min(.96,(p.pivotY+Math.min(p.depth,depth)-p.tooth)/p.length));
  return {angle,reach:p.pivotZ+Math.cos(angle)*p.length};
}

// Pull away from the starting tooth mark, so the carrier never needs
// to straddle an open trench. The discharge stays on the auger side.
export function pullLine(start,end,p=CHAIN) {
  const x=end.x-start.x,z=end.z-start.z,len=Math.hypot(x,z);
  if(len<.25)return null;
  const {angle,reach}=engagement(p,start.deep>0?start.deep:p.depth);
  const dx=x/len,dz=z/len;
  return {angle,reach,heading:Math.atan2(-dx,-dz),
    approach:{x:start.x+dx*reach,z:start.z+dz*reach},
    finish:{x:end.x+dx*reach,z:end.z+dz*reach}};
}

// A depth-limited bite uses the same shear, bedrock, wet suspension and
// stratigraphy rules as the buckets. The ledger remains in cell-height
// units until reported in cubic metres. Return every layer, including fines.
export function chainBite(s,tip,spoil,dt,profile=CHAIN) {
  const r=profile.width*.5;
  if(dt<=0 || !s.inside(tip.x,tip.z,r) ||
     !s.inside(spoil.x,spoil.z,profile.throwRadius+.2))return 0;
  const floor=tip.y-profile.tooth;
  if(floor>=s.heightAt(tip.x,tip.z))return 0;
  const wet={};
  const units=s.cutBelow(tip.x,tip.z,r,floor,profile.capacity*dt/(s.dx*s.dx),wet,{steep:true,bevel:.14});
  if(units>0)s.returnCut(spoil.x,spoil.z,profile.throwRadius,1,wet.v,true);
  return units*s.dx*s.dx;
}
