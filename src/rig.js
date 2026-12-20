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

// A single pull followed by two locks cannot reach a nearly lateral bay.
// Solve a forward S and a backing S together. The residual is measured at
// the trailer tail, final bend, optional trailer yaw and largest bend during
// either leg. Unknowns are normalized lock fractions and reverse distance.
// One trial at a time is passed back to the time-sliced collision planner.
// For a requested bay heading, integrate from BOTH ends in forward
// gear and match at the gear change. This keeps long reverse derivatives
// conditioned. Reverse the goal half only after matching both pin poses.
function arcPart(p,u,j,r,d,fine){
  if(!d)return;
  const n=Math.ceil(Math.abs(d)/(fine?.29:.74)),ds=d/n,dh=ds*u[j]/r;
  for(let k=0;k<n;k++){
    const a=p.h+dh*.5,dx=ds*Math.sin(a),dz=ds*Math.cos(a);
    p.t+=trailerYaw(p.t,dx,dz,p.L);
    p.x+=dx;p.z+=dz;p.h+=dh;
    if(Math.abs(p.h-p.t)>Math.abs(p.peak))p.peak=p.h-p.t;
  }
}
function fitDock(L,R,bend,reach,side,back,face,pull,fwd,rev){
  const aim=face!=null,n=aim?6:4,slots=aim?6:4;
  const u=Array(slots).fill(0);u.push(Math.max(2,pull+back)/L);
  const d=aim?[pull*fwd*.72,pull*.28,pull*(1-fwd)*.72,0,0,0]:[pull*fwd,pull*(1-fwd),0,0];
  const sample=(u,finish=false)=>{
    const A={x:0,z:0,h:bend,t:0,peak:bend,L},r=L*u[slots];
    if(aim){
      d[3]=-r*rev*.72;d[4]=-r*.28;d[5]=-r*(1-rev)*.72;
      const B={x:side+reach*Math.sin(face),z:-back+reach*(Math.cos(face)-1),h:face,t:face,peak:0,L};
      for(let i=0;i<3;i++){
        arcPart(A,u,i,R,d[i],finish);
        arcPart(B,u,5-i,R,-d[5-i],finish);
      }
      return [A.x-B.x,A.z-B.z,L*wrap(A.h-B.h),L*wrap(A.t-B.t),
        3*L*(A.peak-clamp(A.peak,Math.max(.92,Math.abs(bend)))),3*L*(B.peak-clamp(B.peak,.9))];
    }
    d[2]=-r*rev;d[3]=-r*(1-rev);
    for(let j=0;j<4;j++)arcPart(A,u,j,R,d[j],finish);
    return [A.x-reach*Math.sin(A.t)-side,A.z+back+reach*(1-Math.cos(A.t)),L*(A.h-A.t),
      3*L*(A.peak-clamp(A.peak,Math.max(.89,Math.abs(bend))))];
  };
  for(let it=0;it<15;it++){
    const p=sample(u,aim && it>4);
    if(Math.hypot(...p)<(aim?.0005:.05) && Math.hypot(...sample(u,true))<(aim?.001:.11))
      return d.map((v,i)=>[v,u[i]/R]);
    // Damped least squares: solve (J J' + lambda I) y = -error,
    // then project J' y onto the vehicle's steering limits.
    const J=[];
    for(let j=0;j<=slots;j++){
      const prev=u[j];u[j]+=.0001;
      const a=sample(u,aim && it>4);u[j]=prev;
      for(let r=0;r<n;r++)a[r]=(a[r]-p[r])*1e4;
      J.push(a);
    }
    const A=[];
    for(let r=0;r<n;r++){
      const v=[];
      for(let c=0;c<n;c++){
        let val=r===c?.17:0;
        for(let j=0;j<=slots;j++)val+=J[j][r]*J[j][c];
        v[c]=val;
      }
      v[n]=-p[r];A.push(v);
    }
    for(let r=0;r<n;r++){
      const a=A[r],scale=a[r];
      for(let c=r;c<=n;c++)a[c]/=scale;
      for(let i=0;i<n;i++)if(i!==r){
        const b=A[i],f=b[r];for(let c=r;c<=n;c++)b[c]-=f*a[c];
      }
    }
    let step=0;
    for(let j=0;j<=slots;j++){
      let delta=0;
      for(let r=0;r<n;r++)delta+=A[r][n]*J[j][r];
      const v=u[j]+clamp(delta,.54);
      const next=j===slots?Math.min(54/L,Math.max(2/L,v)):clamp(v,.98);
      step+=Math.abs(next-u[j]);u[j]=next;
    }
    if(step<.00001)break;
  }
}
export function* dockPaths(start,goal,rig,pivot,R,pre=false){
  if(!goal.rear)return;
  const {x,z,h,bend}=start,a=h-bend,L=rig.bogie;
  const {x:X,z:Z,reach,face}=goal.rear;
  const dx=X-x-pivot*Math.sin(h),dz=Z-z-pivot*Math.cos(h);
  const side=dx*Math.cos(a)-dz*Math.sin(a),back=-dx*Math.sin(a)-dz*Math.cos(a)-reach-pivot;
  if(back>36 || back < -34 || Math.abs(side)>33)return;
  const min=Math.max(2,2-back,Math.abs(side)*.48);
  for(let pull=min;pull<=Math.max(face==null?31:43,min+9);pull+=2.45){
    for(const [f,r] of [[.52,.43],[.33,.56],[.67,.27],[.28,.32]]){
      yield fitDock(L,R,bend,reach+pivot,side,back,face==null?null:wrap(face-a),pull,f,r);
    }
  }

  // A short reverse before the set-up creates swing room when the nose
  // would otherwise run out of yard. Propagate the trailer, never teleport.
  if(!pre && face!=null){
    for(const clear of [7,13,18]){
      for(const turn of [0,.42,-.42]){
      const k=clamp(Math.sin(bend)/L+(bend+turn*Math.sign(side))/clear,1/R),u={x:x+pivot*Math.sin(h),z:z+pivot*Math.cos(h),h,t:a,peak:bend,L};
      arcPart(u,[k*R],0,R,-clear,true);
      if(Math.abs(u.peak)>.99)continue;
      const v={x:u.x-pivot*Math.sin(u.h),z:u.z-pivot*Math.cos(u.h),h:u.h,bend:u.h-u.t};
      for(const path of dockPaths(v,goal,rig,pivot,R,true))yield path?[[-clear,k],...path]:null;
      }
    }
  }
}

// Signed cross-track and heading errors at the trailer tandem. With a
// reversing trailer a positive lateral error needs a positive trailer yaw,
// created by a negative bend. The inner loop catches that bend at the pin.
export function trackReverse(k,bend,ref,tow,L,R){
  const yaw=wrap(tow.heading-ref.t);
  const side=(tow.x-ref.x)*Math.cos(ref.t)-(tow.z-ref.z)*Math.sin(ref.t);
  const correction=clamp(1.74*yaw-.70*side/Math.sqrt(L),.26);
  return reverseLock(k,bend,wrap(ref.h-ref.t)+correction,L,R);
}
export function advanceReference(p,d,k){
  const a=p.h+d*k*.5,dx=d*Math.sin(a),dz=d*Math.cos(a);
  p.t+=trailerYaw(p.t,dx,dz,p.L);p.x+=dx;p.z+=dz;p.h+=d*k;
}
