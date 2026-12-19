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
    this.dirty.clear();
    this.grid.current.axes.fill(0);
    for(const p of this.sources)this.activate(p.k);
  }

  activate(k){
    if(this.seen[k])return;
    this.nodes[this.count++]=k;
    this.seen[k]=1;
  }

  level(k){
    return Math.max(this.grid.WS[k],this.grid.H[k]+this.edit[k])+this.depth[k];
  }

  step(){
    const g=this.grid,W=this.width,D=this.depth,S=this.load,axes=g.current.axes;
    for(const p of this.sources){
      if(D[p.k]>2.6)continue;
      D[p.k]+=p.rate;this.added+=p.rate;
    }
    const total=this.count;
    // Simultaneous fluxes. Cap outflow by inventory and head difference
    // so a steep descent cannot empty a node or overshoot a level pool.
    for(let i=0;i<total;i++){
      const k=this.nodes[i],d=D[k],x=k%W,z=k/W|0;
      if(d<.00001)continue;
      if(x===0||z===0||x===this.LX||z===this.LZ||g.H[k]<g.WS[k]-.12){
        this.out+=d;this.exported+=S[k];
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
      if(q>0){
        this.activate(to);
        this.waterDelta[to]+=q*(1-split);this.loadDelta[to]+=suspended*(1-split);
        if(split){
          this.activate(alt);
          this.waterDelta[alt]+=q*split;this.loadDelta[alt]+=suspended*split;
        }
      }
      const speed=.36*q/d;
      axes[2*k]=(to%W-x)*speed;
      axes[2*k+1]=((to/W|0)-z)*speed;
    }
    for(let i=0;i<this.count;i++){
      const k=this.nodes[i],old=D[k],bed=this.bedDelta[k];
      this.lastCut[k]=bed;
      D[k]=Math.max(0,old+this.waterDelta[k]);
      S[k]=Math.max(0,S[k]+this.loadDelta[k]);
      if(bed){
        this.wear[k]+=bed;g.H[k]+=bed;
      }
      if(Math.abs(old-D[k])>.001||bed||old<.005&&D[k]>=.005){
        const x=k%W,z=k/W|0;
        for(let j=Math.max(0,(z-1)/this.CN|0);j<=Math.min(this.NCZ-1,z/this.CN|0);j++)
          for(let a=Math.max(0,(x-1)/this.CN|0);a<=Math.min(this.NCX-1,x/this.CN|0);a++)
            this.dirty.add(j*this.NCX+a);
      }
      this.bedDelta[k]=this.waterDelta[k]=this.loadDelta[k]=0;
    }
    this.ticks++;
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
    const prev=s.streamArea||0;
    let area=0;
    for(let j=0;j<N;j+=side)for(let i=0;i<N;i+=side){
      const a=(z0+j/side)*W+x0+i/side,b=a+1,c=a+W,d=c+1;
      if(!this.seen[a]&&!this.seen[b]&&!this.seen[c]&&!this.seen[d])continue;
      const peak=Math.max(D[a],D[b],D[c],D[d]);
      if(peak<.003 && !prev)continue;
      const wet=peak>.004;
      if(wet)area++;
      const cut=erode && (E[a]||E[b]||E[c]||E[d]);
      for(let row=0;row<side;row++){
        const v=(row+.5)/side;
        for(let col=0,k=(j+row)*N+i;col<side;col++,k++){
          const u=(col+.5)/side,p=(1-u)*(1-v),q=u*(1-v),r=(1-u)*v,t=u*v;
          const block=((j+row)/B|0)*s.nb+((i+col)/B|0);
          if(cut){
            const delta=p*E[a]+q*E[b]+r*E[c]+t*E[d];
            const h=Math.max(s.rock[k],s.h[k]+delta);
            if(Math.abs(h-s.h[k])>.000001){
              s.h[k]=h;s.dirty[block]=1;
            }
          }
          const depth=p*D[a]+q*D[b]+r*D[c]+t*D[d];
          const bed=p*H[a]+q*H[b]+r*H[c]+t*H[d];
          const value=depth>.004?Math.max(0,depth+Math.max(-depth*.58,Math.min(depth*.45,bed-s.h[k]))-Math.max(0,s.h[k]-bed-.32)):0;
          if(value<=.004&&!s.stream[k])continue;
          s.stream[k]=value;
          s.streamX[k]=p*axes[2*a]+q*axes[2*b]+r*axes[2*c]+t*axes[2*d];
          s.streamZ[k]=p*axes[2*a+1]+q*axes[2*b+1]+r*axes[2*c+1]+t*axes[2*d+1];
          s.wdirty[block]=1;
        }
      }
    }
    s.streamArea=area;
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
