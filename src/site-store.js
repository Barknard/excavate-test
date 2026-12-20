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
export function openStore(map,isolated=false){
  const store={map,isolated,available:false,status:isolated?'Practice site · no autosave':'Opening local site',pending:false};
  let seq=0,worker,waiting=new Map();
  const fail=msg=>{
    store.available=false;store.status=msg;
    for(const resolve of waiting.values())resolve(null);
    waiting.clear();worker?.terminate();worker=null;store.onError?.(msg);
  };
  function send(task,data){
    return new Promise(resolve=>{
      const id=++seq;waiting.set(id,resolve);
      try{worker.postMessage({id,map,task,data});}
      catch(e){fail('Save failed · '+e.message);}
    });
  }
  store.load=async()=>{
    if(isolated)return null;
    try{
      worker=new Worker(new URL('./site-worker.js',import.meta.url),{type:'module'});
      worker.onerror=()=>fail('Site storage unavailable · this game is temporary');
      worker.onmessage=({data:{id,value,error}})=>{
        if(error){fail(error);return;}
        waiting.get(id)?.(value);waiting.delete(id);
      };
      const result=await send('load');
      if(!result)return null;
      store.available=true;store.recovered=result.recovered;
      store.status=result.recovered?'Recovered previous checkpoint':result.site?'Resumed local site':'Autosave on';
      return result.site;
    }catch{fail('Site storage unavailable · this game is temporary');return null;}
  };
  store.save=async(build,urgent=false)=>{
    if(!store.available || (store.pending && !urgent))return false;
    try{
      const record=build();
      if(!validateSite(record,map))throw Error('Invalid site state');
      store.pending=true;
      const ok=await send('save',record);
      if(ok)store.status='Saved locally · '+new Date().toLocaleTimeString();
      return !!ok;
    }catch(e){fail('Last checkpoint kept · '+e.message);return false;}
    finally{store.pending=waiting.size>0;}
  };
  store.clear=async()=>{
    if(isolated)return true;
    if(!store.available)return false;
    store.available=false;
    return !!await send('clear');
  };
  return store;
}
