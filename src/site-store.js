// One transactional pair per map. Slots never share data with seeded QA runs.
export const schema=20;
export function validateSite(r,map){
  if(!r || r.schema!==schema || r.map!==map || !Number.isSafeInteger(r.tick) || r.tick<0 ||
    !Number.isSafeInteger(r.seed)||r.seed<1 || !Array.isArray(r.fleet) || !r.fleet.length)return false;
  const n=map==='preserve'?512:768;
  for(const k of ['h','m','mat','w','pack','under','sed','top','fine','ux','uz'])
    if(r.sand?.[k]?.length!==n*n)return false;
  if(map==='preserve' && (!r.region?.grid || !r.region?.core || !r.region.win))return false;
  const held=new Set();
  for(let i=0;i<r.fleet.length;i++){
    const m=r.fleet[i];
    if(!m.kind || m.pos?.length!==3 || !m.pos.every(Number.isFinite)||!Number.isFinite(m.heading) ||
      (m.state.load??0)<0 || !Number.isFinite(m.state.load??0))return false;
    for(const id of [...(m.riders||[]),...(m.deck!=null?[m.deck]:[])]){
      if(id===i || !r.fleet[id] || held.has(id))return false;
      held.add(id);
    }
  }
  return Number.isFinite(r.cam?.span) && r.cam.span>0;
}
// Snapshot the large, mutable grids at one tick boundary. Only this staging
// storage crosses threads. The worker returns it after the transaction settles.
// Small fields, Sets and Maps still use structured clone for their exact types.
export function stageSnapshot(record,spare){
  const r=record.region,locations=[];
  let n=0;
  function stage(owner){
    if(!owner)return;
    for(const key in owner){
      const src=owner[key];
      if(!ArrayBuffer.isView(src)||src.byteLength<4096)continue;
      locations.push({owner,key,src,start:n});
      n+=Math.ceil(src.byteLength/8)*8;
    }
  }
  stage(record.sand);stage(record.grains);
  if(r){
    stage(r);stage(r.grid);stage(r.core);stage(r.runoff);stage(r.flora);stage(r.win);
    for(const s of r.sites)stage(s.ground);
  }
  if(!n)return null;
  const slab=spare?.byteLength>=n?spare:new ArrayBuffer(n);
  const bytes=new Uint8Array(slab);
  for(const {owner,key,src,start} of locations){
    bytes.set(new Uint8Array(src.buffer,src.byteOffset,src.byteLength),start);
    owner[key]=new src.constructor(slab,start,src.length);
  }
  return slab;
}
export function openStore(map,isolated=false){
  const store={map,isolated,available:false,status:isolated?'Practice site · no autosave':'Opening local site',pending:false,quota:false};
  let seq=0,worker,waiting=new Map(),spare=null,queued=null;
  const fail=msg=>{
    store.available=false;store.status=msg;store.quota=false;
    for(const resolve of waiting.values())resolve(null);
    waiting.clear();worker?.terminate();worker=null;spare=null;store.onError?.(msg);
  };
  function send(task,data,buffer=null){
    return new Promise(resolve=>{
      const id=++seq;waiting.set(id,resolve);
      try{worker.postMessage({id,map,task,data,buffer},buffer?[buffer]:[]);}
      catch(e){fail('Save failed · '+e.message);}
    });
  }
  store.load=async()=>{
    if(isolated)return null;
    try{
      worker=new Worker(new URL('./site-worker.js',import.meta.url),{type:'module'});
      worker.onerror=()=>fail('Site storage unavailable · this game is temporary');
      worker.onmessage=({data:{id,value,error,quota,buffer}})=>{
        if(!waiting.has(id))return;
        if(buffer && buffer.byteLength<=96*1024*1024)spare=buffer;
        if(quota){
          store.quota=true;store.status='Storage full · previous save kept. Free space and retry, or export this site.';
          store.onError?.(store.status);
        }else if(error){fail(error);return;}
        waiting.get(id)?.(value);waiting.delete(id);
      };
      const result=await send('load');
      if(!result)return null;
      store.available=true;store.recovered=result.recovered;
      store.status=result.recovered?'Recovered previous checkpoint':result.site?'Resumed local site':'Autosave on';
      return result.site;
    }catch{fail('Site storage unavailable · this game is temporary');return null;}
  };
  async function write(build,task){
    if(!store.available || (store.quota && task==='save'))return false;
    store.pending=true;store.onStatus?.();
    try{
      const record=build();
      if(!validateSite(record,map))throw Error('Invalid site state');
      const buffer=stageSnapshot(record,spare);
      spare=null;
      const result=await send(task,record,buffer);
      if(result && task==='save')store.status='Saved locally · '+new Date().toLocaleTimeString();
      return result||false;
    }catch(e){fail('Last checkpoint kept · '+e.message);return false;}
    finally{
      store.pending=false;
      if(queued){
        const q=queued;queued=null;
        write(q.build,'save').then(q.resolve);
      }
      if(!store.pending)store.onStatus?.();
    }
  }
  store.save=(build,urgent=false)=>{
    if(!store.available||store.quota)return Promise.resolve(false);
    if(!store.pending)return write(build,'save');
    // Share one pending request. Take its snapshot only when the worker returns.
    if(!queued){
      let resolve;
      const done=new Promise(r=>resolve=r);
      queued={build,done,resolve,urgent};
    }else if(urgent||!queued.urgent){queued.build=build;queued.urgent=urgent;}
    return queued.done;
  };
  store.retry=build=>{
    if(!store.quota||store.pending)return Promise.resolve(false);
    store.quota=false;
    return store.save(build,true);
  };
  store.exportSite=build=>store.pending?Promise.resolve(false):write(build,'export');
  store.clear=async()=>{
    if(isolated)return true;
    if(!store.available)return false;
    store.available=false;
    return !!await send('clear');
  };
  return store;
}
