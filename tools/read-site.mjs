// Inspect a local QA export without copying it into the player database.
import {readFileSync,statSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {validateSite} from '../src/site-store.js';
const cap=256*1024*1024;
const types={Uint8Array,Uint8ClampedArray,Int8Array,Uint16Array,Int16Array,Uint32Array,Int32Array,Float32Array,Float64Array};
export function readSite(path){
  if(statSync(path).size>cap)throw Error('Site too large');
  const file=readFileSync(path),split=file.indexOf(10);
  if(split<0 || split>4096)throw Error('Unknown export');
  const h=JSON.parse(file.subarray(0,split).toString());
  const payload=file.subarray(split+1);
  if(h.format!=='Excavate'||h.version!==1||h.endian!=='little'||h.size!==payload.length||
     !['preserve','sandbox'].includes(h.map)||!['none','gzip'].includes(h.compression))throw Error('Unsupported site header');
  if(createHash('sha256').update(payload).digest().join('.')!==h.sha256)throw Error('Damaged checkpoint');
  const decoded=h.compression==='gzip'?gunzipSync(payload,{maxOutputLength:cap}):payload;
  const end=decoded.readUInt32LE()+4;
  if(end>decoded.length)throw Error('Short descriptor');
  let start=end;
  const site=JSON.parse(decoded.subarray(4,end).toString(),(_,v)=>{
    if(!v||typeof v!=='object')return v;
    if(v._bytes){
      if(!Object.hasOwn(types,v._bytes)||v.offset!==start-end||!Number.isSafeInteger(v.count)||v.count<0)
        throw Error('Invalid page descriptor');
      const type=types[v._bytes],size=v.count*type.BYTES_PER_ELEMENT;
      if(size>decoded.length-start)throw Error('Short page');
      const at=decoded.byteOffset+start;
      start+=size;
      return new type(decoded.buffer.slice(at,at+size));
    }
    if(v._pairs)return new Map(v._pairs);
    if(v._values)return new Set(v._values);
    if(v._number)return Number(v._number);
    return v;
  });
  if(start!==decoded.length||!validateSite(site,h.map)||site.schema!==h.schema||site.seed!==h.seed||site.tick!==h.tick)
    throw Error('Invalid site state');
  return site;
}
