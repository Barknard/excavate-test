import {stagedBed,shuttlePaths} from './framework/shuttle.js';
import {alleyDocks,offsetDock,predictBody} from './framework/docking.js';
import {trailerYaw,HITCH} from './framework/hitch.js';
export {trailerYaw,reverseLock,trackReverse,advanceReference} from './framework/hitch.js';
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
      if(p[3]>HITCH.plan || Math.max(Math.abs(u[0]),Math.abs(u[1]))>L/R)return;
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
function fitDock(L,R,bend,reach,side,back,face,pull,fwd,rev,forward=0,limit=.92,controls=null){
  const aim=face!=null,n=aim?6:4,slots=aim?6:4;
  const u=Array(slots).fill(0);u.push(Math.max(2,forward?forward-pull:pull+back)/L);
  const d=aim?[pull*fwd*.72,pull*.28,pull*(1-fwd)*.72,0,0,0]:[pull*fwd,pull*(1-fwd),0,0];
  const sample=(u,finish=false)=>{
    const A={x:0,z:0,h:bend,t:0,peak:bend,L},r=(forward?-L:L)*u[slots];
    if(aim){
      d[3]=-r*rev*.72;d[4]=-r*.28;d[5]=-r*(1-rev)*.72;
      const B={x:side+reach*Math.sin(face),z:-back+reach*(Math.cos(face)-1),h:face,t:face,peak:0,L};
      for(let i=0;i<3;i++){
        arcPart(A,u,controls?controls[i]:i,R,d[i],finish);
        arcPart(B,u,controls?controls[5-i]:5-i,R,-d[5-i],finish);
      }
      return [A.x-B.x,A.z-B.z,L*wrap(A.h-B.h),L*wrap(A.t-B.t),
        3*L*(A.peak-clamp(A.peak,Math.max(limit,Math.abs(bend)))),3*L*(B.peak-clamp(B.peak,limit-.02))];
    }
    d[2]=-r*rev;d[3]=-r*(1-rev);
    for(let j=0;j<4;j++)arcPart(A,u,j,R,d[j],finish);
    return [A.x-reach*Math.sin(A.t)-side,A.z+back+reach*(1-Math.cos(A.t)),L*(A.h-A.t),
      3*L*(A.peak-clamp(A.peak,Math.max(.89,Math.abs(bend))))];
  };
  for(let it=0;it<15;it++){
    const p=sample(u,aim && it>4);
    if(Math.hypot(...p)<(aim?.0005:.05) && Math.hypot(...sample(u,true))<(aim?.001:.11))
      return controls?coalesce(d,u,R,controls):d.map((v,i)=>[v,u[i]/R]);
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
        let val=r===c?(controls&&it>=3?.0001:.17):0;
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
function coalesce(d,u,R,indices){
  const path=[];
  for(let i=0;i<d.length;i++){
    if(!d[i])continue;
    const k=u[indices[i]]/R,last=path[path.length-1];
    if(last&&last[1]===k&&last[0]*d[i]>0)last[0]+=d[i];
    else path.push([d[i],k]);
  }
  return path;
}
// Fit the two trailer poses together. Tying adjacent lock fractions removes
// unnecessary stops for steering. The ordinary swept-body replay must still
// approve each candidate, including the reverse-only one.
function* closeDock(L,R,bend,reach,side,back,yaw){
  const min=Math.max(0,2-back);
  const estimate=Math.cbrt(32*Math.abs(side)*L*R)-back;
  const first=Math.max(1,min,Math.floor(estimate)-1.5);
  const setups=[
    [.60,.50,[0,1,1,3,4,5]],
    [.33,.56,[0,0,1,3,3,5]],
    [.52,.43,[0,1,1,3,3,5]],
    [.41,.50,[0,0,0,3,4,5]],
    // Near a blocked nose the extra steering phase can shorten the pull-up.
    [.67,.27,[0,1,2,3,4,5]]
  ];
  if(min===0){
    for(const split of [.48,.36,.6])
      yield fitDock(L,R,bend,reach,side,back,yaw,0,.5,split,0,.92,setups[0][2]);
  }
  for(let pull=first;pull<=Math.min(14,first+6);pull+=1){
    const trials=[];
    for(const [a,b,pattern] of setups){
      const path=fitDock(L,R,bend,reach,side,back,yaw,pull,a,b,0,.92,pattern);
      if(path)trials.push(path);else yield null;
    }
    yield* trials.sort((a,b)=>driveCost(a,R)-driveCost(b,R));
  }
}

export function* dockPaths(start,goal,rig,pivot,R,pre=false){
  if(!goal.rear)return;
  const {x,z,h,bend}=start,a=h-bend,L=rig.bogie;
  const {x:X,z:Z,reach,face}=goal.rear;
  const dx=X-x-pivot*Math.sin(h),dz=Z-z-pivot*Math.cos(h);
  const side=dx*Math.cos(a)-dz*Math.sin(a),back=-dx*Math.sin(a)-dz*Math.cos(a)-reach-pivot;
  if(!pre && face!=null){
    const angle=wrap(face-a),tail=reach+pivot;
    const tx=side+tail*Math.sin(angle),tz=-back+tail*(Math.cos(angle)-1);
    const room=Math.hypot(tx,tz);
    if(room<14 && Math.abs(tz)<6 && Math.abs(angle)<.49 && Math.abs(bend)<.45){
      yield offsetDock(L,R,bend,tx,tz,angle,.97,true);
      for(const lock of [.97,.85,.72])yield offsetDock(L,R,bend,tx,tz,angle,lock);
    }
    if(room<55 && (!goal.rear.cab || tx*Math.sign(angle)<4))
      yield* alleyDocks(L,R,bend,tx,tz,angle,true);
  }
  if(back>36 || back < (goal.rear.cab?-65:-34) || Math.abs(side)>(goal.rear.cab?54:33))return;
  // A directional Move is a pose for both axles. Fit a continuous
  // forward arrival first. Back in deliberately keeps its reverse finish.
  if(goal.rear.cab && !pre){
    const yaw=wrap(face-a);
    const run=Math.hypot(side+reach*Math.sin(yaw),back+reach*(1-Math.cos(yaw)));
    if(run>5)for(const split of [.52,.33,.7])for(const f of [.42,.65]){
      yield fitDock(L,R,bend,reach+pivot,side,back,yaw,run*split,f,.48,run);
    }
  }
  if(!pre&&!goal.rear.cab&&face!=null&&back>=-1&&back<=23&&Math.abs(side)<=3.25&&
      Math.abs(bend)<.25&&Math.abs(wrap(face-a))<.2){
    yield* closeDock(L,R,bend,reach+pivot,side,back,wrap(face-a));
  }
  const min=Math.max(2,2-back,Math.abs(side)*.48);
  if(!pre && goal.rear.cab && Math.hypot(side,back)<12){
    // Compare alternate front/rear steering splits in short overlapping
    // intervals. Curvature and articulation are checked again in replay.
    for(let pull=min;pull<Math.min(33,min+27);pull+=1.3){
      const trials=[];
      for(const [f,r] of [[.52,.48],[.38,.62],[.28,.32],[.6,.42]]){
        const path=fitDock(L,R,bend,reach+pivot,side,back,wrap(face-a),pull,f,r,0,HITCH.plan-.035);
        if(path)trials.push(path);
        else yield null;
      }
      yield* trials.sort((x,y)=>driveCost(x,R)-driveCost(y,R));
    }
  }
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
      if(Math.abs(u.peak)>HITCH.plan)continue;
      const v={x:u.x-pivot*Math.sin(u.h),z:u.z-pivot*Math.cos(u.h),h:u.h,bend:u.h-u.t};
      for(const path of dockPaths(v,goal,rig,pivot,R,true))yield path?[[-clear,k],...path]:null;
      }
    }
  }
}

// The front axle and the tailgate are different goals. A normal drop may
// drive through the mark. Explicit Back in still finishes in reverse.
// Find a tangent from the turning circle to the target, then correct for
// the trailer's remaining offset as the hitch straightens on the tangent.
export function throughPaths(start,goal,rig,pivot,R,wide=true){
  const rear=goal.rear,mark=rear||goal;
  const reach=pivot+(rear?.reach||0);
  const L=rig?.bogie,base={x:start.x+pivot*Math.sin(start.h),z:start.z+pivot*Math.cos(start.h),
    t:start.h-(start.bend||0),h:start.h,peak:start.bend||0,L};
  const paths=[];
  const step=(q,d,k)=>{
    if(rig)arcPart(q,[k],0,1,d,true);
    else{
      const h=q.h+d*k;
      q.x+=(Math.cos(q.h)-Math.cos(h))/k;
      q.z+=(Math.sin(h)-Math.sin(q.h))/k;
      q.t=q.h=h;
    }
  };
  function link(p,r,lead){
    const x=mark.x-p.x-r*Math.cos(p.h),z=mark.z-p.z+r*Math.sin(p.h);
    const dist=Math.hypot(x,z);
    if(dist<Math.abs(r)-.00001)return;
    const a=Math.atan2(x,z);
    let offset=0,extra=0;
    for(let pass=0;pass<5;pass++){
      const theta=a+Math.asin(clamp((r-offset)/dist,1));
      let angle=wrap(theta-p.h);
      if(Math.abs(angle)<1e-6)angle=0;
      if(angle*r<0)angle+=Math.sign(r)*2*Math.PI;
      if(Math.abs(angle)>4.6)return;
      const q={...p},d=angle*r;
      if(d>.00001)step(q,d,1/r);
      if(Math.abs(q.peak)>HITCH.plan)return;
      const straight=x*Math.sin(theta)+z*Math.cos(theta)+reach-extra;
      if(straight<-.001)return;
      const bend=rig?2*Math.atan(Math.tan((q.h-q.t)/2)*Math.exp(-straight/L)):0;
      const shift=rear?reach*Math.sin(bend):0;
      const shrink=rear?reach*(1-Math.cos(bend)):0;
      if(Math.abs(offset-shift)+Math.abs(shrink-extra)<.035){
        if(rear && (Math.abs(bend)>.175 ||
           (rear.face!=null && Math.abs(wrap(theta-bend-rear.face))>.027)))return;
        const path=lead.slice();
        if(d>.0001)path.push([d,1/r]);
        if(straight>.0001)path.push([straight,0]);
        if(path.length)paths.push(path);
        return;
      }
      offset=shift;extra=shrink;
    }
  }
  for(const sign of [-1,1]){
    for(const f of (wide?[1,1.2,1.45,1.65,1.85,2.1,2.5,2.9,4,8]:[1,1.6,2.1,2.9,4.5]))link(base,sign*f*R,[]);
    if(wide && rig)for(const d of [.65*R,1.7*R]){
      const q={...base};
      step(q,d,0);
      for(const f of [1.25,1.7,2.25])link(q,sign*f*R,[[d,0]]);
    }
    if(wide)for(const turn of [.35,.7,1.13,1.52]){
      const q={...base},k=sign/R,d=turn*R;
      step(q,d,k);
      if(Math.abs(q.peak)>HITCH.plan)continue;
      link(q,-sign*R,[[d,k]]);
      link(q,-sign*1.6*R,[[d,k]]);
    }
  }
  return paths.sort((a,b)=>driveCost(a,R)-driveCost(b,R));
}
export function driveCost(path,R){
  let cost=0,last=0,prev=0,back=0;
  for(const [d,k] of path){
    if(d<0)back-=d;
    cost+=Math.abs(d)*(d>0?1:1.58)+.48*R*Math.abs(k-prev);
    if(last*d<0)cost+=2.4;
    last=d;prev=k;
  }
  return cost+Math.max(0,back-5)*1.5;
}

// Local solution for a facing waypoint on a rigid chassis. Each S bend
// spends part of the lateral displacement. Close the longitudinal error
// by varying that split before considering a straight at the gear change.
export function parkingPaths(start,goal,R,pivot=0) {
  const dx=goal.x-start.x,dz=goal.z-start.z,c=Math.cos(start.h),s=Math.sin(start.h);
  const angle=goal.face-start.h;
  const x=dx*c-dz*s+pivot*Math.sin(angle),z=dx*s+dz*c+pivot*(Math.cos(angle)-1),side=Math.sign(x)||1;
  const yaw=side*wrap(goal.face-start.h),width=Math.abs(x),paths=[];
  if(!Number.isFinite(yaw)||Math.abs(yaw)>.74||width>3*R||R<=0)return paths;
  const C=Math.cos(yaw),S=Math.sin(yaw);
  const low=Math.max(0,width-R*(1+C)),high=Math.min(2*R,width-R*(1-C));
  if(high<low)return paths;
  function parts(u,save=false){
    const a=Math.acos(clamp(1-u/(2*R),1)),b=Math.acos(clamp((1+C-(width-u)/R)/2,1));
    const delta=z-R*(2*(Math.sin(a)-Math.sin(b))-S);
    if(save){
      const k=side/R;
      const q=[[R*a,k],[R*a,-k],[delta,0],[-R*b,k],[-R*(b+yaw),-k]].filter(([d])=>Math.abs(d)>.001);
      if(q.length)paths.push(q);
    }
    return delta;
  }
  let lo=low,hi=high;
  for(let i=0;i<18;i++){
    const mid=(lo+hi)/2;
    if(parts(mid)>0)lo=mid;else hi=mid;
  }
  parts((lo+hi)/2,true);
  for(const f of [0,1,.25,.5,.75])parts(low+f*(high-low),true);
  return paths.sort((a,b)=>driveCost(a,R)-driveCost(b,R));
}

// External/internal tangents between the start and finish turning circles.
// Derive the circles at the steering pivot, even for a virtual future start.
export function tangentPaths(start,goal,R,pivot=0,allowReverse=true){
  const paths=[],mod=x=>((x%(2*Math.PI))+2*Math.PI)%(2*Math.PI);
  function centre(q,h,offset,r){
    return [q.x+offset*Math.sin(h)+r*Math.cos(h),q.z+offset*Math.cos(h)-r*Math.sin(h)];
  }
  for(const dir of allowReverse?[1,-1]:[1]){
    const off=pivot;
    for(const i of [1,-1])for(const j of [1,-1]){
      const [x,z]=centre(start,start.h,off,i*R),[X,Z]=centre(goal,goal.face,off,j*R);
      const dx=X-x,dz=Z-z,w=(j-i)*R,len2=dx*dx+dz*dz-w*w;
      if(len2< -1e-7)continue;
      const run=dir*Math.sqrt(Math.max(0,len2));
      const tangent=Math.atan2(dx,dz)-Math.atan2(w,run);
      const a=mod(dir*i*(tangent-start.h)+1e-9),b=mod(dir*j*(goal.face-tangent)+1e-9);
      if(a>4.9 || b>4.9 || (dir<0 && Math.abs(run)+R*(a+b)>9))continue;
      const path=[[dir*a*R,i/R],[run,0],[dir*b*R,j/R]].filter(([d])=>Math.abs(d)>.0001);
      if(path.length)paths.push(path);
    }
  }
  return paths.sort((a,b)=>driveCost(a,R)-driveCost(b,R));
}


// Plan an approach to either side of a cut. Starting a rig in reverse
// just to achieve a nominal parking coordinate is unnecessary if it can
// pull through to an accessible bed pose. Only generate bounded curves.
// The caller collision checks finalists with the ordinary route sampler.
export function forwardBays(start,pile,h,spec,compact=false,exit=null){
  const R=spec.turnR,L=spec.tub.bogie,pivot=spec.pivot,reach=-spec.bed[2];
  const c=Math.cos(h),s=Math.sin(h),trials=[];
  const min=compact?5.7:6.6,ideal=compact?6.5:7.45;
  const distance=Math.hypot(start.x-pile.x,start.z-pile.z);
  const setback=compact?4.45:5.95;
  for(const side of [-1,1])for(const direction of [1,-1]){
    for(const yaw of [0,-.22,.22,-.42,.42]){
      const face=h+yaw+(direction<0?Math.PI:0);
      for(const [width,back] of [[ideal,setback],[ideal,setback-2.5],[ideal+1.8,setback-2],[min,setback+.9]]){
        const x=pile.x+side*c*width-s*back+reach*Math.sin(face);
        const z=pile.z-side*s*width-c*back+reach*Math.cos(face);
        const chord=Math.hypot(x-start.x,z-start.z);
        if(chord>distance+11 || chord<.3)continue;
        for(const path of tangentPaths(start,{x,z,face},R,pivot,false)){
          const len=path.reduce((n,[d])=>n+d,0);
          if(len>distance+12 || len>1.5*chord+2)continue;
          const q=predictBody(start,path,L,pivot,reach);
          if(q.peak>HITCH.plan-.055 || Math.abs(q.bend)>.19)continue;
          const u=q.bx-pile.x,v=q.bz-pile.z;
          if(!stagedBed(pile,{x:q.bx,z:q.bz},q.heading,compact,exit))continue;
          const off=(u*c-v*s)*side,behind=-(u*s+v*c);
          const yawError=Math.abs(Math.sin(q.heading-h));
          if(off<min-.35||behind<2.15||behind>setback+2.1||yawError>.49)continue;
          const exitAngle=exit?Math.abs(wrap(Math.atan2(exit.x-x,exit.z-z)-face)):0;
          q.cost=driveCost(path,R)+.55*R*exitAngle+Math.abs(off-ideal)+.8*Math.abs(behind-setback)+
            3*yawError+6*Math.abs(q.bend);
          q.path=path;
          trials.push(q);
        }
      }
    }
  }
  const ranked=trials.sort((a,b)=>a.cost-b.cost);
  const pullback=compact?1.7:4.1;
  const origin={x:pile.x-s*pullback,z:pile.z-c*pullback,h};
  const setups=[];
  for(const q of ranked.slice(0,12)){
    const sign=(pile.x-q.bx)*Math.cos(q.heading)-(pile.z-q.bz)*Math.sin(q.heading)>0?-1:1;
    const face=wrap(q.heading+sign*Math.PI/2);
    const stage=compact?4.86:5.64;
    const line={x:q.bx-stage*Math.sin(face),z:q.bz-stage*Math.cos(face),face};
    const approaches=shuttlePaths(origin,line,compact?1.45:2.6,compact?1.4:.52);
    if(!approaches.length)continue;
    q.cost+=.8*approaches[0].reduce((t,a)=>t+Math.abs(a.d),0);
    setups.push(q);
  }
  return setups.sort((a,b)=>a.cost-b.cost);
}
