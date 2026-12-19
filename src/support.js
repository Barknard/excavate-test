// Distances in metres. Surface queries follow the same triangle as the drawn
// terrain, including the Preserve's regional sampler outside the fine window.
export function surface(s,x,z) {
  return s.drawnAt ? s.drawnAt(x,z) : s.heightAt(x,z);
}

// The tyre carcass ends at r. The rotated lug boxes in kit.wheel extend
// past it, including their outside corners. Use a rotation-invariant envelope
// so the axle doesn't vibrate each time a tread block passes under it.
export function tread(r,w,lugs=14) {
  if(!lugs)return {radius:r,half:w*.42};
  const corner=w*.255*Math.sin(.42)+r*1.325/lugs*Math.cos(.42);
  return {radius:Math.hypot(r+Math.min(.03,r*.075),corner),
    half:w*.236+w*.255*Math.cos(.42)+r*1.325/lugs*Math.sin(.42)};
}

const arcs=[0,-.16,.16,-.32,.32,-.48,.48];
const curves=arcs.map(t=>Math.sqrt(1-t*t));
// A rolling cylinder around the actual world axle. Find the highest
// required hub height across the shoulders and the centre of the tread.
export function supportY(s,x,z,ax,ay,az,r,half){
  const len=Math.hypot(ax,az)||1,ux=ax/len,uz=az/len;
  let y=-Infinity;
  for(let i=0;i<arcs.length;i++){
    const d=r*arcs[i],v=r*curves[i];
    const px=x+ux*ay*v-uz*d,pz=z+uz*ay*v+ux*d;
    let h=surface(s,px,pz);
    if(half>0)h=Math.max(h,surface(s,px+ax*half,pz+az*half)-ay*half,
      surface(s,px-ax*half,pz-az*half)+ay*half);
    y=Math.max(y,h+v*len);
  }
  return y+.002;
}

// The rut is already in the height field. Only embed a small part of
// the tread in loose material. Compression never exposes the wheel rim.
const feel={};
export function bedding(m,x,z,r){
  const s=m.sand;
  if(!s.inside?.(x,z)||!m.heft?.sinkAt)return 0;
  const local=s.groundFeel?.(x,z,feel)?.sink;
  if(local===0)return 0;
  const pressure=m.heft.sinkAt(r,s.sample(s.w,x,z));
  return Math.min(.048*r,pressure*.22,local===undefined?Infinity:local*.32);
}

function need(m,c,e,side){
  const h=c.hub,dx=side+h[0],dy=h[1],dz=h[2];
  const x=e[12]+e[0]*dx+e[4]*dy+e[8]*dz;
  const y=e[13]+e[1]*dx+e[5]*dy+e[9]*dz;
  const z=e[14]+e[2]*dx+e[6]*dy+e[10]*dz;
  let height=supportY(m.sand,x,z,e[0],e[1],e[2],c.radius,c.half);
  // A stationary dumper may bank its own new heap against a wheel.
  if(m.plantMap && !c.bogie)height+=Math.min(0,m.groundFn(x,z)-surface(m.sand,x,z));
  const sink=bedding(m,x,z,c.r);
  c.sink+=sink;
  return height-y-sink;
}

// Solve the two ends together. Compression takes effect immediately,
// rebound eases down. The chassis takes contact beyond suspension travel.
export function seatWheel(m,c,k){
  const n=c.node,x=c.xs;
  const lo=c.bogie ? -.21 : -.2,hi=c.bogie ? .19 : .15,limit=c.bogie ? .17 : .22;
  let overflow=0;
  for(let i=0;i<3;i++){
    // A yoke steers inside its rocking carrier. Follow its heading too.
    const mount=c.yoke||n;
    mount.updateWorldMatrix(true,false);
    const e=mount.matrixWorld.elements;
    c.sink=0;
    const left=need(m,c,e,x?x[0]:0),right=x?need(m,c,e,x[1]):left;
    if(x)c.sink*=.5;
    const up=Math.max(.65,n.parent.matrixWorld.elements[5]);
    const old=c.roll;
    if(x){
      c.roll=Math.max(-limit,Math.min(limit,old+Math.atan2(left-right,up*(x[0]-x[1]))));
      n.rotation.z=c.roll;
    }
    const delta=x?(c.roll-old)*up:0;
    const raise=(x?Math.max(left-delta*x[0],right-delta*x[1]):left)/up;
    let travel=raise;
    if(c.yoke){
      // The raised centre of a lane can touch a wide drum between its ends.
      const ends=c.sink;
      for(let j=-5;j<=5;j++){
        const side=j*x[0]/6;
        travel=Math.max(travel,(need(m,c,e,side)-delta*side)/up);
      }
      c.sink=ends;
    }
    const target=Math.max(lo,c.off+travel*(travel<0?k:1));
    overflow=Math.max(0,target-hi)*up;
    c.off=Math.min(hi,target);
    n.position.y=c.py+c.off;
    if(Math.abs(delta)<.0001 && (Math.abs(travel)<.002 || (travel<0&&k<1) || overflow>0))break;
  }
  return overflow;
}
