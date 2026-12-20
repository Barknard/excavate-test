import {Vector3} from 'three';
import {captureManeuver,restoreManeuver} from './framework/maneuver.js';
import {schema} from './site-store.js';
import {streamState,resetStreams} from './framework/streams.js';


const take=(o,names)=>Object.fromEntries(names.split(' ').filter(k=>o?.[k]!=null && typeof o[k]!=='function').map(k=>[k,o[k]]));
function apply(o,r){
  if(!o || !r)return;
  for(const [k,v] of Object.entries(r)){
    if(ArrayBuffer.isView(o[k]) && v?.length===o[k].length)o[k].set(v);
    else if(o[k] instanceof Map && v instanceof Map){o[k].clear();for(const [a,b] of v)o[k].set(a,b);}
    else Object.assign(o,{[k]:v});
  }
}
const fields='h mat m under top pack rock w shore fresh freshMat ux uz fx fz vx vz sed sedMat fine fineMat ice iceB iceList iceVer awake dryB wdirty sedBlock wetBlock blockW bCalm bDrop bKeep wake prevR inR act rlist rainAt rbM frame sweepDir settleTick waterOn waterTotal moistTotal moistBand poured soaked dried lost frozen snowmelt sedOut seeped seaIn seaOut rseed roughOff';
const storage='H R WS K U M P S Wm fine modified version';
const water='depth load lastCut edit wear seen nodes dirty course sources clock settled removed exported out added count ticks drawn joined cargo bedKind exportKinds siltIn';
const vehicle='load loadMat loadMoist loadK loadWater loadPack incoming _gOwe _gSpill hingeRate _dice tilt steer armA armB yaw deckYaw pourKind trailerYaw trailerH trailerAngle articulation hitchAngle tank tankCapacity stock mixVolume waterVolume cutterMode extension elevation rope stabilizers stab outrigger padsOut legs out towAngle jack boomAngle turretAngle cargoW';
const heaps='h kind wet covered substrate patch hummock look flowX flowZ texture families col lump tn ch total rng pv pr lv idle sx sz owe leanX leanZ';
const grains='serial st p v ax ang spin r vol moist gm rc frame t bounced still age free nFree alive hi recvN appearance';
const orderKeys='x y z move moveOnly go face backIn straight order driveOnly area haul seq deep cells depth pullOut targetX targetZ kind lift tip ramp dig raise turn reverse';
function plain(o,names){
  return Object.fromEntries(Object.entries(take(o,names)).filter(([,v])=>typeof v!=='object'||ArrayBuffer.isView(v)||Array.isArray(v)&&v.every(t=>typeof t!=='object')));
}
function order(p){return p && Number.isFinite(p.x+p.z)?plain(p,orderKeys):null;}
function saveFleet(fleet,preserve){
  const id=m=>fleet.indexOf(m);
  return fleet.map(m=>{
    const t=m.transport,q=t?.task;
    const trip=preserve?.travel.recs.get(m);
    return {kind:m.kind,pos:m.root.position.toArray(),heading:m.heading||0,
      tow:take(m.tow,"px pz x z heading travel"),state:plain(m,vehicle.split(" ").filter(k=>Object.hasOwn(m,k)).join(" ")),awake:m.state!=='asleep',home:take(m.home,'x z heading'),
      maneuver:captureManeuver(m),jobs:[m.transferHold?null:m.target,...m.orders||[]].map(order).filter(Boolean),
      held:m.transferHold && m.load>0?{truck:id(m.transferHold.truck),spot:order(m.transferHold.spot),ready:m.transferHold.ready}:null,
      drop:order(m.dropAt),autoDrop:order(m.autoDrop),trip:trip?.mode==='trip'?take(trip,'x z face finishLocal'):null,
      job:m.job?.kind?{...plain(m.job,'kind tries remaining loads next'),src:order(m.job.src),mate:id(m.job.mate)}:null,
      helping:id(m.helping),dumpZone:m.dumpZone?.map?.(order).filter(Boolean),
      heap:m.load>0?take(m.hheap||m.heap,heaps):null,
      riders:t?.riders.map(id),slots:t?.riders.map(r=>r.deckSlot),deck:m.deckRider?id(m.deckRider):null,
      ramp:t && {...take(t,'ramp open unloading'),queue:t.queue.map(id),
        task:q?{...take(q,'phase d speed exit x yaw'),m:id(q.m)}:null},
      extra:m.savePhysics?.()};
  });
}
function restoreFleet(fleet,rows,preserve){
  const target=p=>Object.assign(new Vector3(p.x,p.y||0,p.z),p);
  for(const [i,r] of rows.entries()){
    const m=fleet[i];apply(m,r.state);
    if(m.trailer && r.tow?.heading!=null)m.tow=r.tow;
    m.root.position.fromArray(r.pos);m.heading=r.heading;m.root.rotation.y=m.heading;
    if(m.home)Object.assign(m.home,r.home);
    if(r.heap){const h=m.hheap||m.heap;apply(h,r.heap);if(h){h.dirty=true;h.vOk=0;h.draw?.();}}
    if(r.drop)m.dropAt=target(r.drop);
    if(r.autoDrop)m.autoDrop=target(r.autoDrop);
    if(r.dumpZone)m.dumpZone=r.dumpZone.map(target);
    if(r.job)m.job={...r.job,mate:fleet[r.job.mate]||null};
    if(r.helping>=0)m.helping=fleet[r.helping];
    // An interrupted delivery has already been dug. Restore its receiver
    // and balance without replaying the excavation or any animation.
    if(r.held?.spot && m.load>0 && typeof m.planDump==='function'){
      const truck=fleet[r.held.truck];
      if(truck?.canReceive && truck.bedWorld)
        m.transferHold={truck,spot:r.held.spot,left:.6,ready:!!r.held.ready};
    }
    if(r.awake && m.state==='asleep')m.wake?.(true);
    m.root.updateMatrixWorld(true);
    if(m.trailer)m.align();
    if(m.transport && r.ramp){
      const {task,queue,...a}=r.ramp,t=m.transport;Object.assign(t,a);
      if(t.open||t.ramp>0)fleet.mind.claim(m,t.rampLane());
      t.riders=r.riders.map(n=>fleet[n]);t.queue=queue.map(n=>fleet[n]);
      for(const [j,child] of t.riders.entries()){child.carrier=m;child.deckSlot=r.slots[j]??j;}
      if(task){
        const child=fleet[task.m];
        if(task.phase==='approach')t.queue.unshift(child);
        else {t.task={...task,m:child,profile:fleet.mind.profile(child)};child.carrier=m;}
      }
      for(const child of [...t.riders,...t.queue,...(t.task?[t.task.m]:[])]){
        fleet.mind.assignments.set(child,m);child.assignedTo=m;
      }
    }
    if(r.deck!=null){
      const child=m.deckRider=fleet[r.deck];
      child.carrier=child.assignedTo=m;fleet.mind.assignments.set(child,m);
    }
    m.restorePhysics?.(r.extra);
  }
  for(const [i,r] of rows.entries()){
    const m=fleet[i];if(m.assignedTo)continue;
    if(r.trip)preserve?.travel.go(m,r.trip.x,r.trip.z,{kid:true,face:r.trip.face,finishLocal:r.trip.finishLocal});
    else if(r.jobs.length && m.orders){
      const jobs=r.jobs.map(target);m.wake?.(true);
      if(restoreManeuver(m,r.maneuver,jobs[0]))jobs.shift();
      m.orders.push(...jobs);
    }
  }
}
export function capture(e){
  const {sand:s,fleet,world,preserve:p,particles,cam,road,input,extras,builder}=e;
  const w=p?.win,r=p?.store,gr=particles.grains,J=builder.work.J;
  const region=p?{grid:take(r,storage),core:take(r.core,storage),runoff:take(r.runoff,water),current:r.current?.axes,
    win:take(w,'cx0 cz0 touched sig'),sites:[...w.sites.sites].map(site=>({cx:site.chunks[0].cx,cz:site.chunks[0].cz,
      size:Math.sqrt(site.chunks.length),ground:take(site.sand,fields)})),
    pools:w.sites.pools,siteTick:w.sites.tick,flora:Object.fromEntries(Object.entries(p.flora.kinds).map(([name,node])=>[name,node.items.alive])),
    debris:p.fell.toys.map(t=>take(t,'k kind model x z y yaw s tint hits st float vy')),
    stumps:p.fell.stumps.map(t=>take(t,'x z y f yaw'))}:null;
  return {schema,map:p?'preserve':'sandbox',seed:e.seed,tick:world.tick,random:world.seed,dice:streamState(),
    weather:{...take(e.weather,'left hold mode showerT breakT showerLen cover sun rain clock litC litS lift ha hum wa wv wind windSpeed windMean cl band sunBand'),force:e.weather?.force??null},
    daylight:take(e.daylight,'elapsed sunlight'),sand:take(s,fields),layers:take(s.layers,'buried films pours seconds lastUpdate deep toe failures mixes armour'),springs:s.userSprings,
    cam:{...take(cam,'span view elev'),target:cam.target.toArray()},region,
    fleet:saveFleet(fleet,p),extras:extras.serialize(),
    grains:gr.alive?{...take(gr,grains),recv:gr.recv.map(m=>fleet.indexOf(m))}:null,
    hand:{...take(input,'carry carryMat carryK carryMoist bucketMat carryWater'),at:order(input.carryAt)},
    road:road.active?road.snapshot():null,
    construction:J?{...take(J,'id seed placing painted t tick'),area:plain(J.area,'x z r w h size rot angle width depth')}:null,
    systems:e.extensions.map(o=>o.snapshot())};
}
export function restore(e,data){
  const {sand:s,fleet,world,preserve:p,particles,cam,road,input,extras,builder}=e;
  if(data.fleet.length!==fleet.length||data.fleet.some((r,i)=>r.kind!==fleet[i].kind))
    throw Error('Different fleet · saved site left intact');
  if(p){
    const r=p.store,b=data.region,w=p.win;
    apply(r,b.grid);apply(r.core,b.core);apply(r.runoff,b.runoff);if(b.current)r.current.axes.set(b.current);apply(w,b.win);w.place();w.job=null;
    w.sites.reset();w.sites.tick=b.siteTick;w.sites.pools=b.pools;
    for(const q of b.sites){
      const a=w.sites.open(q.cx,q.cz,q.size);const {ice,iceB,iceList,...ground}=q.ground;
      apply(a.sand,ground);a.sand.resetWaterState(true);
      apply(a.sand,take(q.ground,'awake bCalm bDrop bKeep prevR act wake inR rlist ice iceB iceList iceVer'));
    }
    for(const [name,alive] of Object.entries(b.flora))for(let i=0;i<alive.length;i++)
      if(!alive[i] && p.flora.kinds[name]?.items.alive[i])p.flora.remove(name,i);
    for(const t of b.debris){
      const a=t.kind?p.fell.addTree(t.kind,t.x,t.z,t.y,t.yaw,t.s,t.tint):
        p.fell.addToy(t.k,t.model,t.x,t.z,t.y,t.yaw,t.s,t.tint);
      if(a)Object.assign(a,t,{st:'out'});
    }
    for(const t of b.stumps)p.fell.addStump(t.x,t.z,t.y,t.f,t.yaw);
  }
  // resetWaterState clears ice lists and active flags in place. Do not
  // alias the checkpoint when restoring an initially ice-free map.
  const {ice,iceB,iceList,...ground}=data.sand;
  apply(s,ground);apply(s.layers,data.layers);s.userSprings.splice(0,s.userSprings.length,...data.springs);
  s.fillRough(0,0,s.n,s.n);s.resetWaterState(true);
  apply(s,take(data.sand,'awake bCalm bDrop bKeep prevR act wake inR rlist ice iceB iceList iceVer'));
  s.dirty.fill(1);s.wdirty.fill(1);
  if(p){
    p.store.runoff?.sync(s);
    p.far.restoreGround();
    // Place the detailed grid at the saved position, even if there is
    // no camera movement to trigger the normal streaming callback.
    p.terrain.onShift('jump');
    p.flora.resit?.();
  }
  extras.load(data.extras);
  const {at,...carry}=data.hand;apply(input,carry);if(at)input.carryAt=new Vector3(at.x,at.y||0,at.z);
  if(data.grains){
    const {recv,...g}=data.grains;apply(particles.grains,g);particles.grains.recv=recv.map(i=>fleet[i]||null);
    for(let i=0;i<=g.hi;i++)if(g.rc[i]>=0 && recv[g.rc[i]]<0)particles.grains.rc[i]=-1;
  }
  apply(e.weather,data.weather);apply(e.daylight,data.daylight);
  restoreFleet(fleet,data.fleet,p);
  if(data.road)road.restore(data.road);
  if(data.construction){
    const c=data.construction,W=builder.work,J=W.lay(c.id,c.area,c.seed,false);
    if(J){W.J=J;Object.assign(J,take(c,'placing painted t tick'));W.showX(true);W.showPlace(!!c.placing);builder.busy=true;}
  }
  e.extensions.forEach((o,i)=>o.restore(data.systems[i]));
  world.reset(data.random);world.tick=data.tick;resetStreams(data.seed,data.dice);
  Object.assign(cam,take(data.cam,'span view elev'));cam.target.fromArray(data.cam.target);cam.follow=null;
}
