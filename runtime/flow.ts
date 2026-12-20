// One private linear memory per full resolution map. Small remote patches
// keep the normal JS arrays. No worker, copies or memory growth per tick.
interface Solver {
  memory:WebAssembly.Memory;
  capacity():number;
  base():number;
  flow(n:number,x0:number,x1:number,z0:number,z1:number,flags:number,
       g:number,cf:number,max:number,lin:number,visc:number,rest:number,fric:number,thin:number):number;
}
let program:WebAssembly.Module|undefined;
export async function installFlow(bytes:BufferSource) {
  program=await WebAssembly.compile(bytes);
}
export function allocateFlow(n:number){
  if(!program || n<384 || n>768 || !Number.isInteger(n))return;
  try {
    const solver=new WebAssembly.Instance(program).exports as unknown as Solver;
    const base=solver.base(), stride=solver.capacity(), count=n*n, {buffer}=solver.memory;
    if(stride!==768*768 || base<0 || base+stride*31>buffer.byteLength || typeof solver.flow!=='function')return;
    const floats=(i:number)=>new Float32Array(buffer,base+i*stride*4,count);
    const bytes=(i:number)=>new Uint8Array(buffer,base+(28+i)*stride,count);
    return {h:floats(0),w:floats(1),wd:floats(2),ux:floats(3),uz:floats(4),fx:floats(5),fz:floats(6),
      rough:bytes(0),shore:bytes(1),logs:bytes(2),rows:new Uint16Array(Math.ceil(n/16)**2),
      flow:solver.flow,steps:0};
  }catch{return;}
}
// Start alongside the browser's ordinary module imports. A slow connection,
// an older offline cache, or a browser without WASM keeps the JS solver.
const loading = typeof window!=='undefined' && typeof WebAssembly!=='undefined' &&
  !new URLSearchParams(location.search).has('noWasm') && new URLSearchParams(location.search).get('benchFlow')==='1'
    ? fetch('./src/framework/flow.wasm').then(async r=>{if(r.ok)await installFlow(await r.arrayBuffer());}).catch(()=>{})
    : Promise.resolve();
export const flowReady=loading;
