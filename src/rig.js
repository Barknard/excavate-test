// Plan-view kinematics. At low speed the fifth wheel sits over the drive
// tandem. Project the pin displacement across the trailer at mid-heading,
// so reversing an arc retraces it instead of accumulating projection drift.
export function trailerYaw(angle,dx,dz,length){
  const s=Math.sin(angle),c=Math.cos(angle);
  return 2*Math.atan2(dx*c-dz*s,2*length+dx*s+dz*c);
}
const clamp=(x,limit)=>Math.max(-limit,Math.min(limit,x));
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));

// Solve a small shooting problem before falling back to the obstacle search.
// First arc sets the hitch, second brings the cab around to follow the bed.
// Solve for the two locks and total backing distance. Rear targets finish
// straight. Cab moves may finish slightly bent to avoid a long run-up.
// Coordinates are local to the starting trailer, origin at the kingpin.
function predict(L,bend,pull,k0,split,u,reach){
  let x=0,z=0,h=bend,t=0,peak=Math.abs(bend);
  for(let i=0;i<3;i++){
    const d=i===0?pull:-u[2]*(i===1?split:1-split),k=i===0?k0:u[i-1]/L;
    const n=Math.ceil(Math.abs(d)/.4),ds=n?d/n:0,dh=ds*k;
    for(let j=0;j<n;j++){
      const dx=ds*Math.sin(h+dh*.5),dz=ds*Math.cos(h+dh*.5);
      t+=trailerYaw(t,dx,dz,L);
      x+=dx;z+=dz;h+=dh;
      peak=Math.max(peak,Math.abs(h-t));
    }
  }
  const a=reach<0?h:t;
  return [x-reach*Math.sin(a),z-reach*Math.cos(a),L*(h-t),peak];
}
function det(a,b,c){
  return a[0]*(b[1]*c[2]-b[2]*c[1])-a[1]*(b[0]*c[2]-b[2]*c[0])+a[2]*(b[0]*c[1]-b[1]*c[0]);
}
function solve(L,R,bend,pull,k0,split,reach,x,z,endBend=0){
  // Bounded Newton iteration with a finite-difference Jacobian.
  // u holds two curvatures scaled by trailer length, then distance.
  const u=[0,0,Math.max(1,pull-z-reach)];
  const run=()=>predict(L,bend,pull,k0,split,u,reach);
  const slope=(i,p)=>{
    u[i]+=.001;
    const q=run();
    u[i]-=.001;
    return [(q[0]-p[0])*1000,(q[1]-p[1])*1000,(q[2]-p[2])*1000];
  };
  for(let i=0;i<10;i++){
    const p=run(),e=[x-p[0],z-p[1],L*endBend-p[2]];
    if(Math.hypot(...e)<.055){
      if(p[3]>.96 || Math.max(Math.abs(u[0]),Math.abs(u[1]))>L/R)return;
      return [[pull,k0],[-u[2]*split,u[0]/L],[-u[2]*(1-split),u[1]/L]];
    }
    const a=slope(0,p),b=slope(1,p),c=slope(2,p),d=det(a,b,c);
    if(Math.abs(d)<1e-6)return;
    u[0]=clamp(u[0]+clamp(det(e,b,c)/d,L/R),L/R);
    u[1]=clamp(u[1]+clamp(det(a,e,c)/d,L/R),L/R);
    u[2]+=clamp(det(a,b,e)/d,5);
    if(u[2]<.25 || u[2]>48)return;
  }
}

// Yield even failed attempts so a crowded apron shares FleetMind's budget.
export function* backingPaths(start,goal,rig,pivot,R){
  const {x,z,h,bend}=start,a=h-bend;
  const target=goal.rear||goal,reach=(goal.rear?.reach??0)+pivot;
  const dx=target.x-x-pivot*Math.sin(h),dz=target.z-z-pivot*Math.cos(h);
  const side=dx*Math.cos(a)-dz*Math.sin(a),back=-dx*Math.sin(a)-dz*Math.cos(a)-reach;
  if(back< (goal.rear?-6:.35) || back>34 || Math.abs(side)>Math.max(7,back*.85))return;
  const L=rig.bogie,sign=Math.sign(side)||1;
  for(const pull of [0,2.5,5,8,12,16]){
    if(back+pull<.5)continue;
    const setup=Math.min(.85/R,.72/Math.max(1,pull));
    if(!goal.rear && pull>5)break;
    const locks=pull?[0,-sign*setup,sign*setup]:[0];
    for(const endBend of goal.rear?[0]:[0,-sign*.20,sign*.20]){
      for(const k of locks)for(const split of [.4,.55,.28]){
        yield solve(L,R,bend,pull,k,split,reach,side,-back-reach,endBend);
      }
    }
  }
}

export function reverseLock(k,actual,reference,L,R){
  // With signed travel ds, d(bend)/ds = k - sin(bend)/L. In reverse,
  // steer INTO positive error to catch the trailer before it folds.
  const error=wrap(actual-reference);
  return clamp(k+(.5+1/L)*error,1/R);
}
