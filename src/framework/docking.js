// Low-speed tractor / single semitrailer. x points right, +z forward.
// Distances are signed kingpin travel. Steering is curvature in 1/m.
// Integrate db/ds = k - sin(b)/L exactly on a constant steering arc,
// using u = tan(b/2). Match two FORWARD predictions at the gear change
// so a small numerical error cannot grow over a long reverse.
// The caller separately checks the swept bodies, terrain and other crews.
function roll(p,d,k,L){
  const a=k*d/2,ds=a?d*Math.sin(a)/a:d;
  p.x+=ds*Math.sin(p.h+a);
  p.z+=ds*Math.cos(p.h+a);
  p.h+=2*a;
  const u=Math.tan(p.b/2),v=1/L,r=v*v-k*k,q=Math.sqrt(Math.abs(r));
  let c=1,t=d/2;
  if(q>1e-7){
    c=r>0?Math.cosh(q*t):Math.cos(q*t);
    t=(r>0?Math.sinh(q*t):Math.sin(q*t))/q;
  }
  p.b=2*Math.atan2((c-v*t)*u+k*t,c+v*t-k*t*u);
  p.peak=Math.max(p.peak,Math.abs(p.b));
}
function det(a,b,c){
  return a[0]*(b[1]*c[2]-b[2]*c[1])-a[1]*(b[0]*c[2]-b[2]*c[0])+a[2]*(b[0]*c[1]-b[1]*c[0]);
}

// Spread a steering reversal over both adjacent arcs. Midpoint samples
// preserve the total change of cab heading. The hitch path changes, so
// integrate these samples INSIDE the solver and replay them for collision,
// reservations and saved moves. Never fillet a path after checking it.
function steeringRamp(k0,k1,limit){
  const n=Math.ceil(Math.abs(k1-k0)/.011);
  const length=Math.min(limit,n*.073);
  const path=[];
  for(let i=0;i<n;i++)path.push([length/n,k0+(k1-k0)*(i+.5)/n]);
  return {edge:length*.5,path};
}
function triple(a,k,b,j,c,l,r,s){
  return [[a-r.edge,k],...r.path,[b-r.edge-s.edge,j],...s.path,[c-s.edge,l]];
}
function run(p,path,L){
  for(const [d,k] of path)roll(p,d,k,L);
}
function joined(a,b,side=1){
  return a.map(([d,k])=>[d,k*side]).concat(b.slice().reverse().map(([d,k])=>[-d,k*side]));
}

// A facing waypoint beside the truck. Join mirror steering sequences,
// sharing the middle distance. Heading continuity gives the lengths of
// the two opposing arcs. Solve the other three lengths for the pin and
// trailer angle. This avoids growing the apron one fixed step at a time.
export function offsetDock(L,R,bend,x,z,face,lock,rolling=false){
  const side=x-L*Math.sin(face);
  if(Math.abs(side)<.00001 || Math.abs(face)>.48 || Math.abs(bend)>.44)return;
  const k=Math.sign(Math.abs(side)<.45?x:side)*lock/R;
  const est=Math.cbrt(Math.max(.65,Math.abs(side))*L*R*2.1/lock);
  const u=[est*.62+z*.45,est*.47,est*.62-z*.45];
  const blend=rolling?Math.min(2.45,.49*est):0;
  const r=rolling?steeringRamp(k,-k,blend):null,s=rolling?steeringRamp(-k,k,blend):null;
  function predict(v,finish=false){
    const [a,c,f]=v,b=(a+f+2*c+(bend-face)/k)/2;
    const A={x:0,z:0,h:bend,b:bend,peak:Math.abs(bend)},B={x,z,h:face,b:0,peak:0};
    let pathA,pathB;
    if(rolling){
      pathA=triple(a,k,b,-k,c,k,r,s);
      pathB=triple(f,-k,b,k,c,-k,s,r);
      run(A,pathA,L);run(B,pathB,L);
    }else{
      roll(A,a,k,L);roll(A,b,-k,L);roll(A,c,k,L);
      roll(B,f,-k,L);roll(B,b,k,L);roll(B,c,-k,L);
    }
    if(finish){
      if(!(Math.min(a,b,c,f)>.24 && Math.max(A.peak,B.peak)<1.405 && b<17))return;
      if(rolling){
        if(Math.min(a,c,f)<r.edge+.12||b<r.edge+s.edge+.12)return;
        return joined(pathA,pathB);
      }
      return [[a,k],[b,-k],[c,k],[-c,-k],[-b,k],[-f,-k]];
    }
    return [A.x-B.x,A.z-B.z,L*(A.b-B.b)];
  }
  for(let j=0;j<9;j++){
    const e=predict(u);
    if(Math.hypot(...e)<.00005)return predict(u,true);
    const slope=i=>{
      const v=u.slice();v[i]+=.0001;
      return predict(v).map((y,i)=>(y-e[i])*1e4);
    };
    const a=slope(0),b=slope(1),c=slope(2),d=det(a,b,c);
    if(Math.abs(d)<.000001)return;
    const delta=[det(e,b,c)/d,det(a,e,c)/d,det(a,b,e)/d];
    const scale=Math.max(1,Math.hypot(...delta)/4);
    for(let i=0;i<3;i++)u[i]-=delta[i]/scale;
  }
}

// A bay across the direction of travel. Pass alongside, turn away and
// countersteer. The trailer keeps turning with straight steer wheels as
// the tractor reverses. Chase it BEFORE it is square and finish in line.
// The gear change, steering catch and straight lengths are determined
// by the two axle trajectories, never by a fixed point on a mirror.
export function* alleyDocks(L,R,bend,x,z,face,rolling=false){
  const side=Math.sign(face),yaw=Math.abs(face),h=side*bend;
  if(yaw<.73||yaw>2.33||Math.abs(h)>.64||yaw-h<.54)return;
  const den=Math.sin(yaw-h);
  if(den<.3)return;
  // Translate the entire forward and inverse setups to solve the two
  // straight leads. Their lengths drop out of the articulation equation.
  const smooth=(a,b)=>rolling?steeringRamp(a,b,2.35):{edge:0,path:[]};
  for(const factor of [1,1.25,1.6]){
    const paths=[];
    for(const f of [.08,.2,.32,-.04]){
      const theta=f*yaw,catchR=Math.max(R*1.045,L*.70)*factor;
      const B={x:x*side,z,h:yaw,b:0,peak:0};
      const chase=(yaw-theta)*catchR;
      const r=smooth(0,-1/catchR),s=smooth(-1/catchR,0);
      const end=triple(r.edge,0,chase,-1/catchR,s.edge,0,r,s);
      run(B,end,L);
      if(B.peak>1.34)continue;
      for(const radius of [Math.max(R*1.25,L*.83),R*1.06,Math.max(R*1.56,L*1.2)]){
        const k=1/radius,j=-1/(R*1.09);
        const first=smooth(0,k),second=smooth(k,j);
        for(const swing of [.96,1.16,.78,1.34,.62,1.48]){
          if(swing-Math.max(h,theta)<.12)continue;
          const A={x:0,z:0,h,b:h,peak:Math.abs(h)};
          const out=radius*(swing-h),back=R*1.09*(swing-theta);
          if(out<first.edge+second.edge+.1||back<second.edge+.1)continue;
          const start=triple(first.edge,0,out,k,back,j,first,second);
          run(A,start,L);
          if(A.b>=-.05||A.b<B.b||A.peak>1.34)continue;
          // Straight travel changes tan(b/2) by exp(-distance / L).
          const coast=L*Math.log(Math.tan(B.b/2)/Math.tan(A.b/2));
          if(coast<.32 || coast>1.55*L)continue;
          const dx=B.x+coast*Math.sin(theta)-A.x,dz=B.z+coast*Math.cos(theta)-A.z;
          const along=(dz*Math.sin(yaw)-dx*Math.cos(yaw))/den;
          const finish=(dz*Math.sin(h)-dx*Math.cos(h))/den;
          if(along<0 || along>56 || finish<1.8 || finish>38)continue;
          const path=joined(start,end,side);
          path[0][0]=along;
          path[start.length][0]=-coast;
          path[path.length-1][0]=-finish;
          const score=along+out+back+1.6*(coast+chase+finish)+2*Math.max(A.peak,B.peak)
            +3*Math.max(0,Math.min(5,L*.5)-finish);
          paths.push({path,cost:score});
        }
      }
    }
    paths.sort((a,b)=>a.cost-b.cost);
    for(const q of paths)yield q.path;
    yield null;
  }
}

// The loader sets a receiving area, so the truck may use a forward
// approach whose bed (not necessarily the cab) finishes on a good line.
// This prediction is never used as movement or as a collision bypass.
export function predictBody(start,path,L,pivot,reach){
  const p={x:start.x+pivot*Math.sin(start.h),z:start.z+pivot*Math.cos(start.h),
    h:start.h,b:start.bend||0,peak:Math.abs(start.bend||0)};
  run(p,path,L);
  const h=p.h-p.b,offset=reach+pivot;
  return {x:p.x-pivot*Math.sin(p.h),z:p.z-pivot*Math.cos(p.h),face:p.h,
    bx:p.x-offset*Math.sin(h),bz:p.z-offset*Math.cos(h),bend:p.b,peak:p.peak,heading:h};
}
