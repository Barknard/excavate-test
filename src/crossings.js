import {KIND,GROUND} from './materials.js';
import {portions,clearMix} from './sediment.js';
import {saturation} from './subsoil.js';

// Units are metres, seconds and cubic metres. Short, round culverts use a
// reduced orifice equation. Both mouths use the same solver, including
// backwater. Only water above the controlling invert can pass.
export const bore=.40,outer=.48;
const area=Math.PI*bore*bore*.25;
export function pipeSection(s,a,b){
  const dx=b.x-a.x,dz=b.z-a.z,l=Math.hypot(dx,dz);
  if(l<2.4||l>10)return 'Choose ends 2.4 to 10 m apart';
  if(!s.inside(a.x,a.z,1.3)||!s.inside(b.x,b.z,1.3))return 'Keep both ends inside the work area';
  const sample=(p)=>s.h[s.cellAt(p.x,p.z)];
  a={x:a.x,z:a.z,y:sample(a)};b={x:b.x,z:b.z,y:sample(b)};
  if(Math.abs(a.y-b.y)>l*.22)return 'Grade a gentler bed for the pipe';
  let cut=0,n=0,high=0;
  for(let u=.1;u<.91;u+=.1){
    const x=a.x+dx*u,z=a.z+dz*u,y=a.y+(b.y-a.y)*u;
    const bed=sample({x,z}),side=Math.max(...[-1,1].map(j=>s.heightAt(x+j*dz/l*1.1,z-j*dx/l*1.1)));
    if(side-bed>.21)cut++;
    high=Math.max(high,bed-y);n++;
  }
  if(cut<n*.5||high>.23)return 'Cut a continuous trench first. Choose both ends along its floor';
  const mid={x:(a.x+b.x)/2,z:(a.z+b.z)/2,y:(a.y+b.y+outer)/2};
  return {a,b,mid,l,kg:Math.round(210+165*l),muck:Array(GROUND.length).fill(0),
    clog:0,ice:0,flow:0,through:0,scour:0,cover:0,spill:0,blocked:false};
}
export function discharge(pipe,up,tail,depth){
  const head=up-Math.max(tail,pipe.a.y+.04,pipe.b.y+.04);
  if(head<=0||depth<=0)return 0;
  const open=Math.max(0,1-pipe.clog-pipe.ice)*(pipe.blocked?.08:1);
  return area*open*Math.min(1,depth/bore)**1.45*Math.sqrt(19.62*head/(2.1+.032*pipe.l/bore));
}
function mouth(s,p){
  const k=s.cellAt(p.x,p.z),n=s.n;
  if(k<0)return null;
  let head=0,depth=0,log=false,frozen=false;
  const cells=[];
  for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++){
    const c=k+i+j*n;
    if((k%n+i)<0||k%n+i>=n||c<0||c>=s.h.length)continue;
    if(s.logDrag?.[c])log=true;
    if(s.ice && s.iced(c))frozen=true;
    if(s.h[c]>p.y+outer*.9 && s.w[c]<.002)continue;
    head+=s.h[c]+s.w[c];depth+=s.w[c];cells.push(c);
  }
  if(!cells.length)return null;
  return {s,k,cells,log,frozen,head:head/cells.length,depth:depth/cells.length,total:depth};
}
// Subtract a proportional sample. Split by original species even across
// different owners of fine-grid work areas. Trapped solids stay in the pipe.
function transfer(pipe,A,k,B,to,q,hold){
  const s=A.s,t=B.s,part=q/s.w[k],dx2=s.dx*s.dx;
  const sediment=s.sed[k];
  if(sediment>0){
    const fine=Math.min(sediment,s.fine[k]);
    for(const f of [true,false]){
      const load=(f?fine:sediment-fine)*part;
      if(!(load>0))continue;
      const mix=portions(s,k,f)||[f?s.fineMat[k]:s.sedMat[k],1];
      const caught=Math.min(load*(f?.045:.38),hold.free/dx2);
      for(let i=0;i<mix.length;i+=2){
        const g=mix[i],r=mix[i+1];
        pipe.muck[g]+=r*caught*dx2;
        if(load>caught)t.suspend(to,(load-caught)*r,g);
      }
      hold.free=Math.max(0,hold.free-caught*dx2);
      if(part>.99999999)clearMix(s,k,f);
    }
    s.sed[k]*=1-part;s.fine[k]*=1-part;
  }
  s.setWaterCell(k,Math.max(0,s.w[k]-q));s.dried-=q;
  t.setWaterCell(to,t.w[to]+q);t.poured-=q;
}
export function drain(pipe,at,dt){
  const a=mouth(at(pipe.a),pipe.a),b=mouth(at(pipe.b),pipe.b);
  pipe.flow=0;pipe.blocked=!!(a?.log||b?.log);
  pipe.buried=!a||!b;
  const s=at(pipe.mid);
  pipe.cover=s.h[s.cellAt(pipe.mid.x,pipe.mid.z)]-pipe.mid.y-outer*.5;
  const centre=s.cellAt(pipe.mid.x,pipe.mid.z);
  pipe.spill=Math.max(0,s.w[centre]-.025);
  if(a?.frozen||b?.frozen)pipe.ice=Math.min(.99,pipe.ice+dt*.14);
  else if(s.thaw || s.ice===null)pipe.ice=Math.max(0,pipe.ice-dt*.06);
  if(!a||!b)return;
  const [A,B]=a.head>=b.head?[a,b]:[b,a],t=B.s;
  const dx2=t.dx**2;
  const q=discharge(pipe,A.head,B.head,A.depth);
  const amount=Math.min(q*dt/dx2,A.total*.65,
    Math.max(0,A.head-B.head)/(1/A.cells.length+1/B.cells.length));
  if(!(amount>1e-8))return;
  const cap=area*Math.min(.65,pipe.l*.15),hold={free:cap*(1-pipe.clog)};
  let j=0;
  for(const k of A.cells){
    const v=A.s.w[k]*amount/A.total;
    if(v>0)transfer(pipe,A,k,B,B.cells[(j++)%B.cells.length],v,hold);
  }
  pipe.clog=Math.min(1,1-hold.free/cap);pipe.through+=amount*dx2;
  pipe.flow=(A===a?1:-1)*amount*dx2/dt;
  const k=B.k,g=t.mat[k],jet=Math.abs(pipe.flow)/area;
  const loss=Math.min(t.mobileDepth(k),.008*dt*Math.max(0,jet-.42)**1.5*t.mobility(k,g));
  if(loss>1e-7){
    t.lose(k,loss);t.h[k]-=loss;t.suspend(k,loss,g);pipe.scour+=loss*dx2;
    const x=k%t.n,z=Math.floor(k/t.n);t.wakeCells(x,z,x,z);
  }
}
export function clean(pipe,s){
  const x=pipe.a.x+(pipe.b.z-pipe.a.z)/pipe.l,z=pipe.a.z-(pipe.b.x-pipe.a.x)/pipe.l;
  if(!s.inside(x,z,.25))return 0;
  let total=0;
  pipe.muck.forEach((q,g)=>{
    if(q>0){s.addMound(x,z,.24,q/s.dx**2,.88,g,true);total+=q;pipe.muck[g]=0;}
  });
  pipe.clog=0;return total;
}
// A locally weakened road yields into its shoulders. No rut deletes mass.
// New asphalt restores the rut but must come from existing manufactured stock.
export function wearCell(s,k,q,pressure=0,dt=0){
  if(s.mat[k]!==KIND.asphalt)return;
  const wet=Math.max(s.m[k],saturation(s,k),Math.min(1,s.w[k]*9));
  const ice=s.ice && s.iced(k);
  if(ice)q.frost=true;
  const thaw=q.frost&&!ice;
  if(thaw)q.frost=false;
  const flood=Math.max(0,s.w[k]-.035);
  const damage=(thaw?.012:0)+pressure*(.00018+.0016*wet**2)*(2-s.pack[k]/255)+
    dt*(.0025*flood+.00052*wet*Math.hypot(s.ux[k],s.uz[k]));
  const v=Math.min(s.mobileDepth(k),.055-q.loss,damage);
  if(!(v>1e-6))return;
  const i=k%s.n,j=Math.floor(k/s.n),d=Math.round(.92/s.dx),b=i+d<s.n?k+d:k-d;
  if(b<0)return;
  q.loss+=v;s.h[k]-=v;s.lose(k,v);
  s.h[b]+=v;s.cover(b,KIND.asphalt,v);
  s.pack[k]=Math.max(62,Math.round(s.pack[k]-v*2400));
  s.wakeCells(i-d,j,i+d,j);
}
export function patch(s,k,q,stock){
  const v=Math.min(q.loss,stock[KIND.asphalt]);
  if(!(v>0) || s.w[k]>.035||s.ice&&s.iced(k))return 0;
  if(s.mat[k]!==KIND.asphalt)return 0;
  q.loss-=v;s.h[k]+=v;s.cover(k,KIND.asphalt,v);s.pack[k]=228;
  stock[KIND.asphalt]-=v;
  const i=k%s.n,j=Math.floor(k/s.n);s.wakeCells(i,j,i,j);return v;
}
