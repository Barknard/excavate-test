import {exportSediment} from './sediment.js';
// The regional solver runs on the actual elevation grid. No graph,
// channel length, destination, receiver list or downhill path is stored.
import {GROUND} from './materials.js';

export class Watershed {
  constructor(grid,domain) {
    Object.assign(this,domain);
    this.grid=grid;
    this.width=grid.W;
    const n=grid.H.length;
    for(const k of ['depth','load','waterDelta','loadDelta','bedDelta','lastCut','edit','wear'])
      this[k]=new Float64Array(n);
    this.seen=new Uint8Array(n);
    this.nodes=new Int32Array(n);
    this.dirty=new Set();
    this.course=new Int32Array(n);
    this.sources=[];
    // Choose spring heads on separate high shoulders, using only local
    // relief. No test for reachability of a lake or a map edge.
    for(const name of ['mountain','canyon','forest','jungle']){
      const b=grid.world.biomes.find(q=>q.name===name);
      if(!b)continue;
      let best=-Infinity,head;
      const W=this.width;
      for(let z=4;z<this.LZ-4;z+=2)for(let x=4;x<this.LX-4;x+=2){
        const px=this.MAP_X0+x*this.CS,pz=this.MAP_Z0+z*this.CS;
        const dist=Math.hypot(px-b.x,pz-b.z);
        if(dist>188||Math.max(Math.abs(px),Math.abs(pz))<155)continue;
        if(this.sources.some(p=>Math.hypot(p.x-px,p.z-pz)<145))continue;
        const k=z*W+x,h=grid.H[k],slope=(h-Math.min(grid.H[k+1],grid.H[k-1],grid.H[k+W],grid.H[k-W]))/this.CS;
        if(slope<.07||slope>.85||h<9)continue;
        const score=h-.045*dist-12*Math.abs(slope-.33)+Math.min(3,h-grid.R[k]);
        if(score>best){
          best=score;head={x:px,z:pz,k,h,name,rate:[.19,.14,.11,.16][this.sources.length]};
        }
      }
      if(head)this.sources.push(head);
    }
    this.reset();
  }

  reset(){
    for(const k of ['depth','load','waterDelta','loadDelta','bedDelta','lastCut','edit','wear','seen'])this[k].fill(0);
    this.ticks=this.count=this.added=this.out=this.exported=this.removed=this.settled=this.clock=0;
    this.dirty.clear();this.course.fill(0);
    this.grid.current.axes.fill(0);
    this.joined=this.drawn=0;this.siltIn=0;
    this.cargo=new Map();this.inbox=new Map();
    this.bedKind=new Uint8Array(this.depth.length);this.bedKind.fill(255);
    this.exportKinds=new Float64Array(GROUND.length);
    for(const p of this.sources){
      p.reach=0;p.surge=1;p.emitted=0;p.flow=0;
      this.activate(p.k);
    }
  }

  activate(k){
    if(this.seen[k])return;
    this.nodes[this.count++]=k;
    this.seen[k]=1;
  }

  level(k){
    return Math.max(this.grid.WS[k],this.grid.H[k]+this.edit[k])+this.depth[k];
  }

  batch(map,k){
    let row=map.get(k);
    if(!row){row=new Float64Array(GROUND.length);map.set(k,row);}
    return row;
  }
  // A node pays exactly the same split as the volume solver. The inbox is
  // separate so an upstream neighbour cannot move a parcel twice in one tick.
  sediment(k,mat,cut,settle,sent,to,alt,split){
    if(!(cut || settle || sent))return;
    const row=this.batch(this.cargo,k);
    if(cut)row[mat]+=cut;
    const mass=this.load[k]+cut;
    let weight=0,best=0,kind=mat;
    for(let g=0;g<row.length;g++)if(row[g]>0){
      const q=row[g]*GROUND[g].settle;weight+=q;
      if(q>best){best=q;kind=g;}
    }
    if(settle>0 && weight){
      this.bedKind[k]=kind;
      let used=0;
      for(let g=0;g<row.length;g++)if(row[g]>0){
        const portion=Math.min(row[g],settle*row[g]*GROUND[g].settle/weight);
        row[g]-=portion;used+=portion;
      }
      for(let g=0;g<row.length && used<settle;g++)if(row[g]>0){
        const part=Math.min(row[g],settle-used);row[g]-=part;used+=part;
      }
    }
    if(sent>0){
      const f=Math.min(1,sent/Math.max(1e-18,mass-settle));
      const a=this.batch(this.inbox,to),b=split?this.batch(this.inbox,alt):null;
      for(let g=0;g<row.length;g++)if(row[g]>0){
        const q=f*row[g];row[g]-=q;a[g]+=q*(1-split);if(b)b[g]+=q*split;
      }
    }
  }
  step(){
    const g=this.grid,W=this.width,D=this.depth,S=this.load,axes=g.current.axes;
    for(const p of this.sources){
      // Prime a dry catchment. Follow the previous tick's real discharge,
      // never a pre-planned line. Once established a dam cannot re-arm it.
      if(p.surge>0){
        let k=p.k,n=0;
        while(n<12 && this.course[k] && D[k]>.018){
          k+=this.course[k];n++;
        }
        p.reach=Math.max(p.reach,n);
        // A closed bowl must not remain in flood mode forever.
        if(p.reach>=8 || this.ticks>=140)p.surge=Math.max(0,p.surge-1/135);
      }
      const a=p.surge;
      p.flow=Math.min(Math.max(0,2.6-D[p.k]),p.rate*(1+3*a*a*(3-2*a)));
      D[p.k]+=p.flow;p.emitted+=p.flow;this.added+=p.flow;
    }
    const total=this.count;
    // Simultaneous fluxes. Cap outflow by inventory and head difference
    // so a steep descent cannot empty a node or overshoot a level pool.
    for(let i=0;i<total;i++){
      const k=this.nodes[i],d=D[k],x=k%W,z=k/W|0;
      if(d<.00001){
        this.course[k]=axes[2*k]=axes[2*k+1]=0;
        continue;
      }
      if(x===0||z===0||x===this.LX||z===this.LZ||g.H[k]<g.WS[k]-.12){
        this.out+=d;this.exported+=S[k];
        const row=this.cargo.get(k);
        if(row){for(let g=0;g<row.length;g++)this.exportKinds[g]+=row[g];row.fill(0);}
        this.waterDelta[k]-=d;this.loadDelta[k]-=S[k];continue;
      }
      const h=this.level(k);
      let best=0,to=k,second=0,alt=k;
      for(let j=-1;j<=1;j++)for(let a=-1;a<=1;a++){
        if(!(j||a))continue;
        const q=k+j*W+a;
        const drop=(h-this.level(q))*(a&&j?.70710678:1);
        if(drop>best){alt=to;second=best;best=drop;to=q;}
        else if(drop>second){alt=q;second=drop;}
      }
      const q=Math.min(.48*d,.24*best,.56*d*Math.sqrt(best));
      const cell=z*this.LX+x,mat=g.K[cell],soil=GROUND[mat];
      const power=q*best/this.CS;
      const capacity=Math.min(.14*d,power*.16);
      const cut=Math.max(0,Math.min(g.H[k]-g.R[k],.006,
        (capacity-S[k])*.25*soil.erode*(1-.67*g.P[cell]/255)));
      const settle=Math.min(S[k],Math.max(0,S[k]-capacity)*Math.min(.55,.12*soil.settle));
      this.removed+=cut;this.settled+=settle;
      this.bedDelta[k]=settle-cut;
      const mobile=S[k]+cut-settle,suspended=mobile*q/d;
      this.loadDelta[k]+=cut-settle-suspended;
      this.waterDelta[k]-=q;
      const split=second>best*.93?.32:0;
      this.sediment(k,mat,cut,settle,suspended,to,alt,split);
      if(q>0){
        this.activate(to);
        this.waterDelta[to]+=q*(1-split);this.loadDelta[to]+=suspended*(1-split);
        if(split){
          this.activate(alt);
          this.waterDelta[alt]+=q*split;this.loadDelta[alt]+=suspended*split;
        }
      }
      // Direction comes from the two actual fluxes. Limit the surface
      // tracer by head loss rather than using the accelerated clock.
      const speed=Math.min(5.4,Math.sqrt(19.62*best))*Math.min(1,2.45*q/d);
      const dx=(to%W-x)*(1-split)+(alt%W-x)*split;
      const dz=((to/W|0)-z)*(1-split)+((alt/W|0)-z)*split;
      const scale=speed/Math.max(.01,Math.sqrt(dx*dx+dz*dz));
      axes[2*k]+=(dx*scale-axes[2*k])*.46;
      axes[2*k+1]+=(dz*scale-axes[2*k+1])*.46;
      this.course[k]=speed>.31?to-k:0;
    }
    for(let i=0;i<this.count;i++){
      const k=this.nodes[i],old=D[k],bed=this.bedDelta[k];
      this.lastCut[k]=bed;
      D[k]=Math.max(0,old+this.waterDelta[k]);
      S[k]=Math.max(0,S[k]+this.loadDelta[k]);
      const pending=this.inbox.get(k);
      if(pending){
        const row=this.batch(this.cargo,k);
        for(let g=0;g<row.length;g++){row[g]+=pending[g];pending[g]=0;}
      }
      if(bed){
        this.wear[k]+=bed;g.H[k]+=bed;
      }
      if(Math.abs(old-D[k])>.001||bed||old<.005&&D[k]>=.005){
        const x=k%W,z=k/W|0;
        for(let j=Math.max(0,(z-2)/this.CN|0);j<=Math.min(this.NCZ-1,(z+1)/this.CN|0);j++)
          for(let a=Math.max(0,(x-2)/this.CN|0);a<=Math.min(this.NCX-1,(x+1)/this.CN|0);a++)
            this.dirty.add(j*this.NCX+a);
      }
      this.bedDelta[k]=this.waterDelta[k]=this.loadDelta[k]=0;
    }
    this.ticks++;
  }

  // Exchange depth in m between cell areas. Regional depth is the sole
  // owner of stream water. s.stream is a projection, never another stock.
  exchange(s,i,j,depth){
    const x=(s.ox-s.size/2-this.MAP_X0+(i+.5)*s.dx)/this.CS;
    const z=(s.oz-s.size/2-this.MAP_Z0+(j+.5)*s.dx)/this.CS;
    const k=(z|0)*this.width+(x|0),u=x%1,v=z%1,D=this.depth;
    // Prefer the nearest wet contributor, including narrow diagonal runs.
    let to=k,best=(1-u)*(1-v)*D[k];
    if(u*(1-v)*D[k+1]>best){to=k+1;best=u*(1-v)*D[to];}
    if((1-u)*v*D[k+this.width]>best){to=k+this.width;best=(1-u)*v*D[to];}
    if(u*v*D[k+this.width+1]>best)to=k+this.width+1;
    if(!(D[to]>0))return 0;
    const scale=(s.dx/this.CS)**2;
    const q=Math.max(-D[to],depth*scale);
    this.exchangeNode=to;D[to]+=q;
    if(q>0){this.joined+=q;this.added+=q;}
    else this.drawn-=q;
    return q/scale;
  }

  join(s){
    if(!s.streamArea || !(s.waterTotal>0))return;
    const B=s.n/s.nb;
    let sum=0;
    for(let b=0;b<s.blockW.length;b++){
      if(!(s.blockW[b]>0))continue;
      const x=b%s.nb*B,z=(b/s.nb|0)*B;
      let take=0;
      for(let j=z;j<z+B;j++)for(let i=x,k=j*s.n+x;i<x+B;i++,k++){
        if(!(s.w[k]>0 && s.stream[k]>.004) || s.shore[k]===255)continue;
        const q=this.exchange(s,i,j,s.w[k]);
        if(!q)continue;
        s.w[k]=0;take+=q;
        if(s.sed[k]>0){
          const node=this.exchangeNode,row=this.batch(this.cargo,node),scale=(s.dx/this.CS)**2;
          exportSediment(s,k,(g,v)=>{const a=v*scale;row[g]+=a;this.load[node]+=a;this.siltIn+=a;});
        }
      }
      if(take){
        s.blockW[b]=Math.max(0,s.blockW[b]-take);
        s.wdirty[b]=1;sum+=take;
      }
    }
    s.waterTotal=Math.max(0,s.waterTotal-sum);
    s.seaOut+=sum;
  }

  advance(dt,s){
    this.clock+=dt;
    if(this.clock+1e-9<.1)return;
    this.clock-=.1;
    // Sample edited ground at grid nodes. Unchanged fine terrain should
    // never change flow just because it came into the camera window.
    const g=this.grid;
    if(s && this.ticks%3===0){
      for(let z=s.oz-s.size/2+this.CS;z<s.oz+s.size/2;z+=this.CS)
        for(let x=s.ox-s.size/2+this.CS;x<s.ox+s.size/2;x+=this.CS){
          const k=(z-this.MAP_Z0)/this.CS*this.width+(x-this.MAP_X0)/this.CS;
          if(!this.seen[k] && !this.seen[k-1] && !this.seen[k+1] &&
             !this.seen[k-this.width] && !this.seen[k+this.width])continue;
          const diff=s.heightAt(x,z)-g.H[k];
          this.edit[k]=Math.abs(diff)>.055?diff:0;
        }
    }
    if(s)this.join(s);
    this.step();
    if(s)this.sync(s,true);
  }

  // The high resolution window samples the regional inventory. It never
  // pays it into a second solver or saves the same stream twice.
  sync(s,erode=false){
    const D=this.depth,W=this.width,N=s.n,B=N/s.nb,side=this.CS/s.dx;
    const x0=(s.ox-s.size/2-this.MAP_X0)/this.CS,z0=(s.oz-s.size/2-this.MAP_Z0)/this.CS;
    const axes=this.grid.current.axes,H=this.grid.H,E=this.lastCut;
    if(!s.stream){
      for(const field of ['stream','streamX','streamZ'])s[field]=new Float32Array(N*N);
    }
    if(!erode){
      s.stream.fill(0);s.streamX.fill(0);s.streamZ.fill(0);
    }
    // Reconstruct one continuous depth and momentum field. A streamline
    // is a flux direction, never a strip of visible water on its own.
    // Cubic basis sums to one, has nonnegative weights and agrees at
    // patch edges. Cache weights per grid ratio, convolve rows once.
    if(this.kernel?.length!==side*4){
      const w=this.kernel=new Float64Array(side*4);
      for(let i=0;i<side;i++){
        const x=(i+.5)/side,a=1-x;
        w[4*i]=a*a*a/6;w[4*i+1]=(4-6*x*x+3*x*x*x)/6;
        w[4*i+2]=(4-6*a*a+3*a*a*a)/6;w[4*i+3]=x*x*x/6;
      }
    }
    const weights=this.kernel,strip=this.strip??=new Float64Array(16);
    const patches=s.streamPatches??=new Uint8Array((N/side)**2);
    if(!erode)patches.fill(0);
    let area=0;
    for(let j=0;j<N;j+=side)for(let i=0;i<N;i+=side){
      const a=(z0+j/side)*W+x0+i/side,b=a+1,c=a+W,d=c+1;
      const cut=erode && (E[a]||E[b]||E[c]||E[d]);
      let peak=0;
      for(let y=-1;y<3;y++)for(let x=-1;x<3;x++)peak=Math.max(peak,D[a+y*W+x]||0);
      const patch=(j/side)*(N/side)+i/side;
      if(peak<.004 && !patches[patch] && !cut)continue;
      patches[patch]=peak>=.004?1:0;
      area+=patches[patch];
      for(let row=0;row<side;row++){
        const v=(row+.5)/side;
        if(peak>=.004)for(let x=0;x<4;x++){
          const idx=x*4;
          let water=0,second=0,mx=0,mz=0;
          for(let y=0,l=a+x-1-W;y<4;y++,l+=W){
            const depth=D[l];
            if(!depth)continue;
            const share=weights[4*row+y]*depth;
            water+=share;second+=share*depth;
            mx+=share*axes[2*l];mz+=share*axes[2*l+1];
          }
          strip[idx]=water;strip[idx+1]=second;strip[idx+2]=mx;strip[idx+3]=mz;
        }
        for(let col=0,k=(j+row)*N+i;col<side;col++,k++){
          const u=(col+.5)/side,p=(1-u)*(1-v),q=u*(1-v),r=(1-u)*v,t=u*v;
          const block=((j+row)/B|0)*s.nb+((i+col)/B|0);
          if(cut){
            const delta=p*E[a]+q*E[b]+r*E[c]+t*E[d];
            const h=Math.max(s.rock[k],s.h[k]+delta);
            if(Math.abs(h-s.h[k])>.000001){
              const change=h-s.h[k];s.h[k]=h;
              if(change<0)s.lose(k,-change);
              else{
                const closest=u<.5?(v<.5?a:c):(v<.5?b:d),g=this.bedKind[closest];
                if(g!==255)s.cover(k,g,change);
              }
              s.dirty[block]=1;
            }
          }
          const i4=col*4;
          const f=weights[i4],g=weights[i4+1],l=weights[i4+2],m=weights[i4+3];
          const depth=peak<.004?0:strip[0]*f+strip[4]*g+strip[8]*l+strip[12]*m;
          let value=0,vx=0,vz=0;
          if(depth>.003){
            const bed=p*H[a]+q*H[b]+r*H[c]+t*H[d];
            const second=strip[1]*f+strip[5]*g+strip[9]*l+strip[13]*m;
            const core=Math.min(1,1.7*depth*depth/Math.max(1e-8,second));
            const rise=s.h[k]-bed;
            // A shallow current follows the bed. A pond levels out.
            // Small-scale relief shifts the banks, solid banks block it.
            const pool=Math.max(0,Math.min(1,(depth-.17)*3.2));
            const relief=Math.max(-.22,Math.min(.22,rise));
            const channel=depth*(1.35-.35*pool)-relief*(.23+.77*pool)-Math.max(0,rise-.24);
            value=Math.max(0,channel*core*core);
            if(value>.004){
              vx=(strip[2]*f+strip[6]*g+strip[10]*l+strip[14]*m)/depth;
              vz=(strip[3]*f+strip[7]*g+strip[11]*l+strip[15]*m)/depth;
            }
          }
          if(value<=.004&&!s.stream[k])continue;
          s.stream[k]=value>.004?value:0;
          s.streamX[k]=vx;s.streamZ[k]=vz;
          s.wdirty[block]=1;
        }
      }
    }
    s.streamArea=area;
  }

  // Integer knot of the same cubic field for distant terrain. Reuse the
  // caller's output to keep rebuilding a watershed allocation-free.
  knot(k,out){
    const D=this.depth,W=this.width,F=this.grid.current.axes;
    let d=0,sq=0,x=0,z=0;
    for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++){
      const l=k+j*W+i,a=D[l];if(!a)continue;
      const w=a*(i?1:4)*(j?1:4)/36;
      d+=w;sq+=w*a;x+=w*F[l*2];z+=w*F[l*2+1];
    }
    const core=Math.min(1,1.7*d*d/Math.max(1e-8,sq));
    out.d=d*core*core*(1.35-.35*Math.min(1,Math.max(0,(d-.17)*3.2)));
    out.x=d?x/d:0;out.z=d?z/d:0;
    return out;
  }

  nearest(x,z,out){
    const cx=Math.round((x-this.MAP_X0)/this.CS),cz=Math.round((z-this.MAP_Z0)/this.CS);
    out.d=1e9;out.hw=2;out.dep=0;
    for(let j=cz-3;j<=cz+3;j++)for(let i=cx-3;i<=cx+3;i++){
      const k=j*this.width+i;
      if(this.depth[k]>.012){
        const d=Math.hypot(x-this.MAP_X0-i*this.CS,z-this.MAP_Z0-j*this.CS);
        if(d<out.d){out.d=d;out.dep=this.depth[k];out.ws=this.level(k);}
      }
    }
    return out;
  }

  sample(a,x,z){
    const xx=(x-this.MAP_X0)/this.CS,zz=(z-this.MAP_Z0)/this.CS;
    const i=Math.min(this.LX-1,Math.max(0,xx|0)),j=Math.min(this.LZ-1,Math.max(0,zz|0)),k=j*this.width+i;
    const f=xx-i,t=zz-j;
    return (1-t)*(a[k]*(1-f)+a[k+1]*f)+t*(a[k+this.width]*(1-f)+a[k+this.width+1]*f);
  }
}
