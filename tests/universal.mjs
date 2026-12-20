import test from 'node:test';
import assert from 'node:assert/strict';
import {GROUND,KIND,loadKind,collectBite,beginBite} from '../src/materials.js';
import {inventory,discharge,roomFor,loadCentre} from '../src/framework/cargo.js';
import {payload} from '../src/framework/fleet.js';
import {Sand} from '../src/sim.js';
const near=(a,b,t=1e-7)=>assert.ok(Math.abs(a-b)<t,a+' != '+b);
function put(o,k,q,w,p=0){
  o.loadMoist=(o.loadMoist*o.load+q*w)/(o.load+q);
  loadKind(o,k,q,w,p);o.load+=q;return q;
}
for(const dx of [1/6,1/8])test('mixed bed mass, pore water and partial transfers '+dx,()=>{
  const source={load:0,loadMoist:0,sand:{dx}},sink={load:0,loadMoist:0,sand:{dx}};
  let kg=0,water=0;
  for(let k=0;k<GROUND.length;k++){
    const v=.5+k,w=k/21;
    put(source,k,v,w,.2);
    kg+=v*GROUND[k].density*dx*dx;water+=300*w*v*dx*dx;
  }
  near(inventory(source,GROUND).waterKg,water);
  near(inventory(source,GROUND).dryKg,kg);
  const before=source.load;
  near(discharge(source,1,()=>0),0);near(source.load,before);
  const k=KIND.soil;
  near(discharge(source,1,(q,w,g)=>put(sink,g,q/2,w),k),.5);
  near(sink.loadMoist,k/21);
  while(source.load)discharge(source,3.7,(q,w,g,p)=>put(sink,g,q,w,p));
  near(inventory(sink,GROUND).kg,kg+water);
  near(sink.loadMoist*300*sink.load*dx*dx,water);
  near(inventory(source,GROUND).kg,0);
  assert.ok(inventory(sink,GROUND).bulk>sink.load);
  assert.equal(roomFor(sink,GROUND,1,0,0),0);
});
test('loaded response crosses a 50/50 blend smoothly',()=>{
  const f=q=>{const m={load:0,loadMoist:0};put(m,KIND.rock,q,0);put(m,KIND.snow,100-q,0);return payload(m,GROUND,100);};
  assert.ok(f(50.1)>f(49.9) && f(50.1)-f(49.9)<.004);
});
test('bite preserves wet and dry sides independently, load follows displaced pile',()=>{
  const s=new Sand(64,8),m={load:0,loadMoist:0,sand:s};
  s.h.fill(2);
  for(let k=0;k<s.h.length;k++){const a=k%64<32;s.mat[k]=s.under[k]=a?KIND.soil:KIND.gravel;s.m[k]=a?.8:.05;}
  const parts=beginBite(m),mo={};
  s.cutBelow(0,0,.8,1.7,50,mo,{parts});collectBite(m,parts,mo.v,()=>0);
  near(m.loadWater[KIND.soil]/m.loadK[KIND.soil],.8);
  near(m.loadWater[KIND.gravel]/m.loadK[KIND.gravel],.05);
  m.heap={h:[1,0],kind:[0,0],wet:[0,0],fl:[0,0],cx:i=>i-.5,cz:()=>.5,l:1,nx:2};
  near(loadCentre(m,GROUND).x,-.5);m.heap.h.reverse();near(loadCentre(m,GROUND).x,.5);
});

import {World} from '../src/framework/world.js';
import {stream,resetStreams,streamState} from '../src/framework/streams.js';
import {ChunkStore,FINE} from '../src/chunks.js';
test('bounded tick budget preserves work ratios and random streams',()=>{
  const run=(fps,seconds)=>{
    resetStreams(19);
    const w=new World({seed:19}),roll=stream('work');
    let travel=0,volume=0,wet=0;
    w.use('travel',dt=>{travel+=dt;}).use('load',dt=>{volume+=dt*roll();}).use('weather',dt=>{wet+=dt;},2);
    for(let i=0;i<fps*seconds;i++)w.advance(1/fps);
    const state=streamState(),next=roll();resetStreams(19,state);assert.equal(roll(),next);
    near(travel,wet);return [w.tick,travel,volume];
  };
  assert.deepEqual(run(60,1),run(20,1));
  assert.deepEqual(run(10,3),run(60,2));
});
test('dormant fine chunks retain fast and suspended fines and current',()=>{
  const store=new ChunkStore(123),s=new Sand(FINE,16),k=FINE*63+20;
  s.rock=new Float32Array(s.h.length);
  store.fillInto(0,0,s,FINE,0);s.w[k]=.5;s.ux[k]=1.2;s.vz[k]=-.4;
  s.sed[k]=.17;s.sedMat[k]=KIND.sand;s.fine[k]=.08;s.fineMat[k]=KIND.silt;
  const dry=s.h[k];store.saveFrom(0,0,s,FINE,0);
  const out=new Sand(2*FINE,32);store.fillInto(0,0,out,out.n,FINE);
  out.resetWaterState(true);const i=out.n*63+FINE+20;
  for(const key of ['sed','fine','sedMat','fineMat','ux','vz'])near(out[key][i],s[key][k]);
  near(out.h[i],dry);assert.ok(out.sedBlock.some(Boolean));
});

import {grossKg,reactions,forceState,tipFailure} from '../src/framework/forces.js';
test('corner reactions add up, cargo increases brake distance and a weak crossfall holds a tip',()=>{
  const sand=new Sand(128,16);sand.h.fill(3);sand.mat.fill(KIND.gravel);sand.pack.fill(230);
  const m={kind:'dumptruck',sand,root:{position:{x:0,z:0}},heading:0,v:.042,load:0,loadMoist:0};
  const q=reactions(4000,.45,.15);
  near(q.fl+q.fr+q.rl+q.rr,4000);assert.ok(q.rr>q.rl && q.rear>q.front);
  const dry=forceState(m,1/60,0).stop;
  put(m,KIND.gravel,130,.22);assert.ok(grossKg(m)>11000);
  assert.ok(forceState(m,1/60,0).stop>dry);
  assert.equal(tipFailure(m),'');
  for(let k=0;k<sand.h.length;k++)if(k%128>64)sand.h[k]+=.7;
  assert.match(tipFailure(m),/level/);
  sand.h.fill(3);assert.equal(tipFailure(m),'');
  sand.w.fill(.3);assert.match(tipFailure(m),/flooded/);
});

import {hookLoad,radiusFor,rated,reachError,freeSlot,deckError,detach,board} from '../src/framework/lifting.js';
test('rating responds to radius, weak pads, cargo and swing',()=>{
 const m={kind:'dumptruck',load:0,loadMoist:0,sand:{dx:1/6}},tower={kind:'crane'},atlas={kind:'mobilecrane'};
 const dry=hookLoad(m);put(m,KIND.gravel,103,.45);
 assert.ok(hookLoad(m,.24)>hookLoad(m) && hookLoad(m)>dry);
 assert.equal(reachError(tower,10,dry),'');assert.match(reachError(tower,10,hookLoad(m)),/limit/);
 assert.equal(reachError(atlas,12,hookLoad(m)),'');
 assert.match(reachError(atlas,12,hookLoad(m),.42),/limit/);
 assert.match(reachError(atlas,35,dry),/reach/);
 for(const c of [atlas,tower]){
   assert.equal(radiusFor(c),c===atlas?34:38);
   assert.equal(radiusFor(c,40000),0);
   for(const support of [.65,1]){
     const radius=radiusFor(c,9700,support);
     assert.ok(Math.abs(rated(c,radius,support)-9700)<.001);
     assert.match(reachError(c,radius+.1,9700,support),/limit/);
   }
 }
});
test('middle bay can be removed and replaced without shifting either neighbour',()=>{
 const F={mind:{assignments:new Map(),release:(o,m)=>{F.mind.assignments.delete(m);m.assignedTo=null;}}};
 const t={riders:[],pose(){},slot:(m,i)=>i},host={transport:t};
 for(let i=0;i<3;i++)board(F,host,{kind:'skidsteer',load:0},i);
 assert.equal(freeSlot(t),-1);
 const [front,mid,back]=t.riders;detach(F,mid);assert.equal(freeSlot(t),1);
 assert.equal(back.deckSlot,2);assert.equal(front.deckSlot,0);
 board(F,host,mid,1);assert.deepEqual(t.riders,[front,mid,back]);
 const small={kind:'flatbed'};
 assert.match(deckError(small,{kind:'loader',halfSize:{x:.85,z:1.4}},0),/weight/);
 assert.match(deckError(small,{kind:'pickup',halfSize:{x:.97,z:2.1}},0),/large/);
});

import {Supplies,withdraw,pump,useWater,processCut} from '../src/supplies.js';
import {storeSeep,exposeSeep,saturation,undermine,supportLog,logResistance} from '../src/subsoil.js';
import {exportSediment} from '../src/sediment.js';
function ground(kind=KIND.soil){
  const s=new Sand(96,12);s.h.fill(2);s.mat.fill(kind);s.under.fill(kind);return s;
}
test('a hand pour is separate, no raw orders and an empty tank cannot spray',()=>{
  const s=ground(),m={kind:'watertruck',sand:s,root:{position:{x:0,z:0}}},fleet=[m];m.fleet=fleet;
  const supplies=new Supplies(s,fleet);
  assert.equal(supplies.auto,false);
  for(const g of [KIND.soil,KIND.crushedstone,KIND.roadbase,KIND.rock])assert.equal(supplies.order(g,100),0);
  supplies.hand(KIND.gravel,3);near(supplies.stock[KIND.gravel],0);
  assert.equal(supplies.order(KIND.asphalt,100),100);near(supplies.stock[KIND.asphalt],100);
  m.tank=0;assert.equal(useWater(m,2),0);
  s.addWater(0,0,.42,13);
  const got=supplies.refill(m);near(s.waterTotal+got,13,1e-5);
  near(useWater(m,got*2),got);near(m.tank,0);
  assert.equal(pump(s,0,0,4.2,18),0);
  assert.equal(withdraw(s,0,0,1,KIND.crushedstone,2,v=>v),0);
});
test('crushing and recycling conserve dry kg despite different bulk densities',()=>{
  for(const [g,mode,dest] of [[KIND.cobbles,'crush',KIND.crushedstone],[KIND.gravel,'base',KIND.roadbase]]){
    const s=ground(g),ledger=new Supplies(s,[]).ledger,m={sand:s,fleet:{supplies:s.supplies}};
    const result=processCut(m,0,0,.6,.18,4,mode);
    assert.ok(result.changed>0);
    near(ledger.processed[g]*GROUND[g].density,ledger.produced[dest]*GROUND[dest].density);
    assert.ok(s.mat.some(k=>k===dest));
  }
});
test('undercutting, root reinforcement and seep release depend on local history',()=>{
  const s=ground(),k=s.cellAt(0,0);
  const dry=s.biteFraction(k,.1);
  storeSeep(s,k,.2);assert.ok(saturation(s,k)>.8);assert.ok(s.biteFraction(k,.1)>dry);
  exposeSeep(s,k,.24);assert.ok(s.w[k]>0);near(saturation(s,k),0);
  let failure=0;for(let i=0;i<20;i++)failure+=undermine(s,k,.012,.68);assert.ok(failure>.05);
  const bare=s.mobility(k,KIND.soil);s.ground.flora={};s.ground.obstacleAt=()=>1;
  assert.ok(s.mobility(k,KIND.soil)<bare*.65);
});
test('a log bridges its banks, then resists a flood at the opening',()=>{
  const s=ground(),t={x:0,z:0,y:2,st:'out',k:'log',spec:{r:1.3},yaw:0};
  for(let k=0;k<s.h.length;k++)if(Math.abs(k%s.n-s.n/2)<6)s.h[k]=1;
  near(supportLog(s,t,1),2);assert.equal(t.bridge,true);
  logResistance(s,[t]);assert.equal(s.logDrag[s.cellAt(0,0)],0);
  s.w.fill(1.1);logResistance(s,[t]);assert.ok(s.logCells.length>0);
  logResistance(s,[]);assert.ok(!s.logDrag.some(Boolean));
});
test('mixed suspension retains each sediment species through splits and export',()=>{
  const s=ground(),k=s.cellAt(0,0),q=k+1;
  const kinds=[KIND.sand,KIND.gravel,KIND.clay,KIND.silt];
  for(const g of kinds)s.suspend(k,.08,g);
  s.suspend(q,.07,KIND.cobbles);s.moveSed(k,q,.24);
  const out=new Float64Array(GROUND.length);
  for(const cell of [k,q])exportSediment(s,cell,(g,v)=>out[g]+=v);
  for(const g of kinds)near(out[g],.08);near(out[KIND.cobbles],.07);
  near(s.sedOut,.39);assert.equal(s.layers.mixes.size,0);
  s.suspend(k,.25,KIND.gravel);s.settleAll(k);
  assert.ok(s.layers.armour.size>0);near(s.sed[k],0);
  const shield=s.mobility(k,KIND.gravel);
  s.suspend(k,.26,KIND.silt);s.settleAll(k);
  assert.equal(s.layers.armour.size,0);assert.ok(s.mobility(k,KIND.gravel)>shield);

});

import {pipeSection,drain,clean,wearCell,patch,discharge as pipeFlow} from '../src/crossings.js';
function trench(){
  const s=ground(),a={x:0,z:-3},b={x:0,z:3};
  for(let k=0;k<s.h.length;k++)if(Math.abs(k%s.n-s.n/2)<4)s.h[k]=1.35;
  const pipe=pipeSection(s,a,b);
  assert.equal(typeof pipe,'object');
  return {pipe,s,at:()=>s,k:s.cellAt(0,-3),j:s.cellAt(0,3)};
}
const sum=a=>a.reduce((v,n)=>v+n,0);
test('a storm crosses the road without creating water, trapped grains stay on site',()=>{
  const {pipe,s,at,k,j}=trench();
  for(let d=-1;d<=1;d++)for(let u=-1;u<=1;u++){
    const i=k+d*s.n+u;
    s.setWaterCell(i,.63);s.suspend(i,.12,KIND.gravel);s.suspend(i,.04,KIND.clay);
  }
  const before=sum(s.h)+sum(s.sed),wet=sum(s.w),water=s.poured;
  for(let t=0;t<12;t++)drain(pipe,at,.05);
  assert.ok(pipe.through>0 && pipe.clog>0 && pipe.scour>0 && s.w[j]>0);
  near(sum(s.w),wet,1e-6);near(s.poured,water,1e-6);near(s.dried,0);
  near(sum(s.h)+sum(s.sed)+sum(pipe.muck)/s.dx**2,before,1e-5);
  assert.ok(clean(pipe,s)>0);near(pipe.clog,0);near(sum(s.h)+sum(s.sed),before,1e-5);
});
test('backwater reverses flow, debris, ice and buried ends limit it',()=>{
  const {pipe,s,at,k,j}=trench();
  for(let d=-1;d<=1;d++)for(let u=-1;u<=1;u++)s.setWaterCell(j+d*s.n+u,.4);
  drain(pipe,at,.05);assert.ok(pipe.flow<0);
  const q=pipeFlow(pipe,2,1.4,.4);
  pipe.blocked=true;assert.ok(pipeFlow(pipe,2,1.4,.4)<.1*q);pipe.blocked=false;
  pipe.ice=.93;assert.ok(pipeFlow(pipe,2,1.4,.4)<.1*q);
  for(let d=-1;d<=1;d++)for(let u=-1;u<=1;u++){
    const i=k+d*s.n+u;s.h[i]=2.02;s.setWaterCell(i,0);
  }
  drain(pipe,at,.05);assert.equal(pipe.buried,true);assert.equal(pipe.flow,0);
  assert.equal(typeof pipeSection(ground(),pipe.a,pipe.b),'string');
});
test('wet roads rut sooner, thaw weakens them and patching consumes measured hot mix',()=>{
  const s=ground(KIND.asphalt),k=s.cellAt(0,0),dry={loss:0},wet={loss:0},stock=new Float64Array(GROUND.length);
  wearCell(s,k,dry,1);s.m[k]=1;wearCell(s,k,wet,1);
  assert.ok(wet.loss>dry.loss*4);
  wet.frost=true;wearCell(s,k,wet);assert.ok(wet.loss>.012);
  near(patch(s,k,wet,stock),0);stock[KIND.asphalt]=.006;
  const was=wet.loss;near(patch(s,k,wet,stock),.006);
  near(wet.loss,was-.006);near(stock[KIND.asphalt],0);
});

test('a two-mineral plume survives repeated exchange, cache invalidation and burial',()=>{
  const s=ground(),x=s.cellAt(0,0),kinds=[KIND.gravel,KIND.sand,KIND.silt,KIND.clay];
  let prior=0;
  for(let k=x;k<x+12;k++){
    const g=(k%2)*2;
    s.suspend(k,.24,kinds[g]);s.suspend(k,.13,kinds[g+1]);
    prior+=s.sed[k];
  }
  for(let j=0;j<600;j++){
    const k=x+(j%12),v=x+((j*7+3)%12);
    s.moveSed(k,v,s.sed[k]*.27);
    if(j===270)s.resetWaterState(true);
  }
  const out=new Float64Array(GROUND.length);
  for(let k=x;k<x+12;k++)exportSediment(s,k,(g,q)=>out[g]+=q);
  near(sum(out),prior,2e-5);
  for(let i=0;i<4;i++)near(out[kinds[i]],6*(i%2?.13:.24),2e-5);
  near(s.layers.mixes.size,0);
});
test('a warm cache never changes coarse or fine pair fractions',()=>{
  for(const pair of [[KIND.clay,KIND.silt],[KIND.gravel,KIND.sand]]){
    const s=ground(),k=s.cellAt(0,0),j=k+1;
    s.suspend(k,.17,pair[0]);s.suspend(k,.31,pair[1]);s.suspend(j,.34,pair[1]);s.suspend(j,.08,pair[0]);
    for(let t=0;t<1000;t++){
      s.moveSed(k,j,s.sed[k]*.12);s.moveSed(j,k,s.sed[j]*.13);
      if(t===500)s.resetWaterState(true);
    }
    const out=new Float64Array(GROUND.length);
    for(const c of [k,j])exportSediment(s,c,(g,q)=>out[g]+=q);
    near(out[pair[0]],.25,2e-5);near(out[pair[1]],.65,2e-5);
  }
});

test('loading excludes a mixer work region and preserves rejected stock',()=>{
  const s=ground(KIND.gravel);s.pack.fill(0);
  const before=s.h.slice(),refuse=()=>0;
  assert.equal(withdraw(s,0,0,1,KIND.gravel,1,v=>v,{avoid:{contains:(x,z)=>Math.hypot(x,z)<1.1}}),0);
  assert.equal(withdraw(s,0,0,1,KIND.gravel,1,refuse),0);
  assert.deepEqual(s.h,before);
  assert.ok(withdraw(s,0,0,1,KIND.gravel,.5,v=>v)>0);
});
test('hook sweeps see trailer and cab as separate heights, including an articulated deck', async()=>{
  const {liftObstacle,footprintHit}=await import('../src/framework/lifting.js');
  const m={halfSize:{x:1,y:1.8,z:1.1}};
  const host={root:{position:{x:0,y:3,z:0}},heading:0,transport:{},spec:{short:true},
    towAngle:Math.PI/2,trailer:{tail:16.84,point:d=>({x:-d,y:4.17,z:-1.12})}};
  const deck=liftObstacle(m,{x:-9,z:-1,yaw:0},host);
  assert.ok(deck>4.1 && deck<4.3);
  assert.ok(liftObstacle(m,{x:0,z:1.5,yaw:.4},host)>5.9);
  assert.equal(liftObstacle(m,{x:0,z:-8,yaw:.4},host),-Infinity);
  const a={x:0,z:0,w:1,l:4,yaw:0},b={x:2.5,z:0,w:1,l:4,yaw:0};
  assert.equal(footprintHit(a,b),false);
  assert.equal(footprintHit(a,{...b,yaw:Math.PI/2}),true);
});

test('roundoff cannot erase a measurable surface film or spread phantom minerals',()=>{
  const s=ground(),k=s.cellAt(0,0),next=k+1;
  s.mat[k]=KIND.soil;s.under[k]=KIND.clay;s.top[k]=.37;
  s.cover(k,KIND.sand,.00294);
  s.cover(k,KIND.gravel,2.37e-96);
  assert.equal(s.freshMat[k],KIND.sand);
  near(s.fresh[k],.00294,1e-8);
  s.cover(k,KIND.sand,.0031);
  assert.equal(s.mat[k],KIND.sand);
  assert.equal(s.under[k],KIND.soil);
  near(s.top[k],.00604,1e-8);
  s.sed[k]=.075;s.sedMat[k]=KIND.sand;
  s.layers.mixes.set(2*s.layers.key(k),[KIND.sand,1,KIND.gravel,-2.7e-65,KIND.cobbles,6.1e-97]);
  s.moveSed(k,next,.025);
  assert.equal(s.layers.mixes.size,0);
  assert.equal(s.sedMat[next],KIND.sand);
  near(s.sed[k]+s.sed[next],.075,1e-7);
});
test('real trace minerals stay distinct during repeated cross-cell exchanges',()=>{
  const s=ground(),k=s.cellAt(0,0),d=k+1;
  for(const cell of [k,d])s.suspend(cell,.125,KIND.sand);
  s.suspend(k,.000001,KIND.gravel);
  for(let i=0;i<1000;i++){
    s.moveSed(k,d,.015625);
    s.moveSed(d,k,.015625);
  }
  for(const row of s.layers.mixes.values()){
    let sum=0;
    for(let j=1;j<row.length;j+=2){assert.ok(row[j]>0 && row[j]<1);sum+=row[j];}
    near(sum,1,1e-12);
  }
  const amounts=new Float64Array(GROUND.length);
  for(const cell of [k,d])exportSediment(s,cell,(g,v)=>amounts[g]+=v);
  near(amounts[KIND.sand],.25,1e-7);
  near(amounts[KIND.gravel],.000001,2e-11);
});