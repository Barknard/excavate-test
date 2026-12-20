import {validateSite} from './site-store.js';
// Serialization, compression, integrity checks and IndexedDB all run outside
// the animation loop. The two revisions commit in a single transaction.
let db,lastGood,chain=Promise.resolve();
const types={Uint8Array,Uint8ClampedArray,Int8Array,Uint16Array,Int16Array,Uint32Array,Int32Array,Float32Array,Float64Array};
const asPromise=req=>new Promise((resolve,reject)=>{
  req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
  req.onblocked=()=>reject(Error('Close other game tabs to enable saves'));
});
async function digest(data){
  const hash=await crypto.subtle.digest('SHA-256',data);
  return Array.from(new Uint8Array(hash)).join('.');
}
async function encode(r){
  const buffers=[];let offset=0;
  const desc=JSON.stringify(r,(_,v)=>{
    if(ArrayBuffer.isView(v)){
      const a={_bytes:v.constructor.name,offset,count:v.length};
      buffers.push(v);offset+=v.byteLength;return a;
    }
    if(v instanceof Map)return {_pairs:Array.from(v)};
    if(v instanceof Set)return {_values:Array.from(v)};
    if(typeof v==='number' && !Number.isFinite(v))return {_number:String(v)};
    return v;
  });
  const json=new TextEncoder().encode(desc);
  const blob=new Blob([new Uint32Array([json.length]),json,...buffers]);
  const zipped=typeof CompressionStream!=='undefined';
  const data=zipped?await new Response(blob.stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer():await blob.arrayBuffer();
  return {data,zipped,checksum:await digest(data)};
}
async function decode(item,map){
  if(!item)return null;
  try{
    if(await digest(item.data)!==item.checksum)return null;
    const data=item.zipped?await new Response(new Blob([item.data]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer():item.data;
    const n=new Uint32Array(data,0,1)[0];
    const out=JSON.parse(new TextDecoder().decode(new Uint8Array(data,4,n)),(_,v)=>{
      if(v?._bytes){
        const C=types[v._bytes],start=4+n+v.offset;
        const a=new C(data.slice(start,start+v.count*C.BYTES_PER_ELEMENT));
        if(a.length!==v.count)throw Error('Short array');return a;
      }
      if(v?._pairs)return new Map(v._pairs);
      if(v?._values)return new Set(v._values);
      if(v?._number)return Number(v._number);
      return v;
    });
    return validateSite(out,map)?out:null;
  }catch{return null;}
}
async function run({task,map,data}){
  if(!db){
    const req=indexedDB.open('excavate-sites-20',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('checkpoints');
    db=await asPromise(req);
  }
  const key=map+'.previous';
  if(task==='load'){
    const get=k=>asPromise(db.transaction('checkpoints').objectStore('checkpoints').get(k));
    lastGood=await get(map);
    let site=await decode(lastGood,map);
    if(site)return {site};
    const backup=await get(key);
    site=await decode(backup,map);
    if(!site && (lastGood||backup))throw Error('Site unreadable · original saves protected');
    lastGood=backup;return {site,recovered:!!site};
  }
  if(task==='export'){
    const {data:payload,zipped,checksum}=await encode(data);
    const header={format:'Excavate',version:1,map,schema:data.schema,tick:data.tick,seed:data.seed,
      endian:'little',size:payload.byteLength,compression:zipped?'gzip':'none',sha256:checksum};
    return new Blob([JSON.stringify(header)+'\n',payload],{type:'application/octet-stream'});
  }
  if(task!=='save' && task!=='clear')throw Error('Unknown storage operation');
  const item=task==='save'?await encode(data):null;
  const tx=db.transaction('checkpoints','readwrite'),store=tx.objectStore('checkpoints');
  const done=new Promise((resolve,reject)=>{
    tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error('Write interrupted'));
  });
  if(item){
    if(lastGood)store.put(lastGood,key);
    store.put(item,map);
  }else{store.delete(map);store.delete(key);}
  await done;lastGood=item;return true;
}
self.onmessage=({data})=>{
  const {id,buffer}=data;
  const reply=message=>postMessage({id,buffer,...message},buffer?[buffer]:[]);
  chain=chain.then(()=>run(data)).then(value=>reply({value}),
    e=>reply({error:'Autosave paused · '+e.message,quota:data.task==='save' && e.name==='QuotaExceededError'}));
};
