// Run with node tools/physics-audit.mjs. Synthetic closed patches isolate
// interactions independently of frame rate, world seed and rendering.
import {registerHooks} from 'node:module';
import {Sand,GROUND} from '../src/sim.js';
import {KIND,loadKind} from '../src/materials.js';
import {payload} from '../src/framework/fleet.js';
import {chainBite,CHAIN} from '../src/trenching.js';
import {World} from '../src/framework/world.js';
registerHooks({resolve(name,ctx,next){
  return name==='three'?{url:new URL('../vendor/three.min.js',import.meta.url).href,shortCircuit:true}:next(name,ctx);
}});
const {passes,RoadJob}=await import('../src/roadjob.js');
const {Trencher}=await import('../src/machines/trencher.js');
const sum=a=>a.reduce((x,y)=>x+y,0);
let seed=907;
Math.random=()=>((seed=(1664525*seed+1013904223)>>>0)/4294967296);
function bed(mat,dx=.125,n=48){
  const s=new Sand(n,dx*n);
  s.mat.fill(mat);s.under.fill(mat);s.h.fill(2);s.pack.fill(80);
  return s;
}
const r={};
for(const dx of [.125,1/6]){
 let cases=0,worst=0,fail=0,missed=0;
 for(const lower of GROUND.keys())for(const upper of GROUND.keys())for(const wet of [false,true]){
   const s=bed(lower,dx,32);
   for(let i=0;i<s.h.length;i++){s.h[i]+=.09;s.cover(i,upper,.09);}
   if(wet){s.w.fill(.1);s.resetWaterState();}
   const before=s.totalSand(),side=new Set();
   const mound=s.addMound.bind(s);
   s.addMound=(x,z,r,v,m,g,w)=>{side.add(g);mound(x,z,r,v,m,g,w);};
   for(let i=0;i<8;i++)chainBite(s,{x:0,z:0,y:1.45},{x:-1.32,z:0},CHAIN.interval);
   const error=Math.abs(s.totalSand()-before)*dx*dx;
   worst=Math.max(worst,error);
   if(!(error<.00001))fail++;
   if(upper!==lower && !side.has(upper===KIND.grass?KIND.soil:upper))missed++;
   cases++;
 }
 r[dx]={cases,worst,fail,missed};
}
// Same physical bucket capacity in game units. A nearly 50/50 mix should
// change its effective mass continuously when one more grain lands.
const mix=(a,b,f)=>{
  const m={load:0,loadMoist:0};
  for(const [k,v] of [[a,f],[b,100-f]]){loadKind(m,k,v,0);m.load+=v;}
  return {engine:payload(m,GROUND,100),weighted:(GROUND[a].density*f+GROUND[b].density*(100-f))/160000};
};
r.snowRock=[49.9,50.1].map(f=>mix(KIND.snow,KIND.rock,f));
r.soilGravel=[49.9,50.1].map(f=>mix(KIND.soil,KIND.gravel,f));
r.road=[];
for(const i of [0,2,4,6]){
 const s=bed(KIND.soil,.125,128),before=s.totalSand();
 const job=Object.assign(Object.create(RoadJob.prototype),{s,stage:i,pass:passes[i],seen:new Set(),pts:[{x:0,z:0,grade:2.1},{x:.2,z:0,grade:2.1}],m:{load:0,loadK:new Float64Array(GROUND.length)}});
 job.work(0);
 r.road.push([passes[i][1],(s.totalSand()-before)*s.dx*s.dx]);
}
r.clock=[60,30,15,10,5].map(fps=>{
 const w=new World({seed:3});
 for(let i=0;i<fps*10;i++)w.advance(Math.min(.1,1/fps));
 return [fps,w.tick*w.dt];
});
// Cut a slot, then pulse water through it. Compare loose sand, a more
// cohesive bank, fine soil, rock, and the uncut control after five seconds.
r.channel=[];
for(const g of [null,KIND.sand,KIND.clay,KIND.silt,KIND.rock]){
 const s=bed(g??KIND.sand,.125,96), before=s.totalSand();
 const depth=()=>2-s.heightAt(0,0);
 let cut=0;
 if(g!==null)for(let i=0;i<106;i++){
   const z=-3+i*6/105;
   cut+=chainBite(s,{x:0,y:2-CHAIN.depth+CHAIN.tooth,z},{x:-CHAIN.outlet,z:z+.82},CHAIN.interval);
 }
 const initial=depth();
 for(let i=0;i<300;i++){
   if(i<60)s.addWater(0,-2.45,.42,1.35);
   s.step(1/60);
 }
 let far=0;
 for(let j=0;j<s.n;j++)for(let i=0;i<s.n;i++)if(s.toWorld(i,j)[1]>.5)far+=s.w[j*s.n+i];
 r.channel.push({bed:g===null?'flat':GROUND[g].name,cut,initial,final:depth(),far:far*s.dx**2,sediment:sum(s.sed)*s.dx**2,drift:(s.totalSand()+s.sedOut-before)*s.dx**2});
}
const plan=Trencher.prototype.planArea;
r.curvedStroke=plan.call({planStroke:{x:0,z:0,dx:.707,dz:.707,ex:5,ez:5}});
console.log(JSON.stringify(r,null,2));
