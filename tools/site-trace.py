"""Run from checkout: python tools/site-trace.py . --out ../candidate --seed 123.
Use a fresh browser per map, with no access to the player's saved origin."""
from playwright.sync_api import sync_playwright
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from pathlib import Path
import argparse, json, platform, time

args=argparse.ArgumentParser()
args.add_argument('root')
args.add_argument('--out',required=True)
args.add_argument('--seed',type=int,default=123)
args.add_argument('--seconds',type=int,default=60)
args.add_argument('--warm',type=int,default=15)
args.add_argument('--runs',type=int,default=1)
args.add_argument('--auto',action='store_true')
args.add_argument('--scenario',choices=['combined','idle','pan','water','dig','fleet','rain'],default='combined')
args.add_argument('--reverse',action='store_true')
a=args.parse_args()
class Server(SimpleHTTPRequestHandler):
 protocol_version='HTTP/1.1'
 def log_message(self,*args): pass
 def __init__(self,*args,**kw):super().__init__(*args,directory=a.root,**kw)
ThreadingHTTPServer.request_queue_size=128
server=ThreadingHTTPServer(('127.0.0.1',0),Server)
Thread(target=server.serve_forever,daemon=True).start()
base='http://127.0.0.1:'+str(server.server_port)+'/'
root=Path(a.out)
root.mkdir(exist_ok=True,parents=True)
script="""async ({seconds,scenario,auto})=>{
 const e=excavate,{sand:s,world:w,fleet:f}=e,cam=e.cam,cv=document.querySelector('#game');
 const gl=cv.getContext('webgl2'),dbg=gl.getExtension('WEBGL_debug_renderer_info');
 const gpu=dbg?gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL):null;
 let buckets={},metrics={},events=[],saves=[],frames=[],totals={},network=0;
 const tick=w.tick;
 const measure=(obj,key,name)=>{
   const fn=obj[key];
   obj[key]=function(...args){
     const t=performance.now();
     try{return fn.apply(this,args);}
     finally{buckets[name]=(buckets[name]||0)+performance.now()-t;}
   }
 };
 for(const [name,system] of w.systems)measure(system,'step',name);
 measure(f.mind,'beginFrame','search');
 measure(w,'advance','advance');
 const save=e.checkpoints.save.bind(e.checkpoints);
 e.checkpoints.save=(capture,urgent)=>{
   const x={tick:w.tick-tick},start=performance.now();
   const promise=save(()=>{const data=capture();x.capture=performance.now()-start;return data;},urgent);
   x.foreground=performance.now()-start;saves.push(x);
   promise.then(ok=>{x.ok=ok;x.total=performance.now()-start;});
   return promise;
 };
 const combined=scenario==='combined',doing=n=>combined||scenario===n;
 const first=new Map();
 const users=f.filter(m=>m.goTo&&!m.fixed&&!m.carrier&&m.kind!=='crane').slice(0,10);
 const seed=e.seed;
 cam.follow=null;
 if(doing('rain'))e.weather.set('rain',true);
 let pulses=0,dug=0;
 w.use('test input',(dt,t)=>{
   const k=w.tick-tick;
   if(doing('pan')){cam.target.x=(e.preserve?74:23)*Math.sin(k/100);cam.target.z=(e.preserve?57:21)*Math.cos(k/100);}
   if(doing('water')&&k%4===0&&k<=seconds*60){
     for(let i=0;i<150;i++){
       const x=(i%15-7)*1.38,z=(Math.floor(i/15)-5)*1.64;
       const land=e.preserve?.win?.sites?.at(x,z,true)??s;
       if(land.inside(x,z,.6)){land.addWater(x,z,.21,.32);pulses++;}
     }
   }
   if(doing('dig')&&k%15===0){
     const land=e.preserve?.win?.sites?.at(12,8,true)??s;
     const x=12+Math.sin(k/200),z=8;
     if(land.inside(x,z,2)){
       const parts=new Float64Array(land._gs.length),mo={};
       const amt=land.cutBelow(x,z,.46,land.heightAt(x,z)-.09,.4,mo,{parts});
       if(amt>0){
         for(let i=0;i<parts.length;i++)if(parts[i]>0)land.addMound(x+1,z,.45,parts[i],mo.v||0,i,true);
         dug+=amt;
       }
     }
   }
   if(doing('fleet')&&k===10){
     for(const [i,m] of users.entries()){
       const p=m.root.position;
       const issued=performance.now(),ok=m.goTo({x:3*i-13,z:(i%2?1:-1)*15});
       first.set(m,{i,x:p.x,z:p.z,ok,issued,ack:performance.now()-issued});
     }
   }
   for(const [m,r] of first)if(!r.moved&&Math.hypot(m.root.position.x-r.x,m.root.position.z-r.z)>.02)r.moved=performance.now()-r.issued;
   if(k%600===180&&!e.checkpoints.pending)e.saveNow(false);
   return scenario!=='idle';
 });
 let t0=await new Promise(requestAnimationFrame),last=t0;
 while(last-t0<seconds*1000){
   const now=await new Promise(requestAnimationFrame);
   const frame={ms:now-last,tick:w.tick-tick,quality:e.quality.level,px:cv.width,heap:performance.memory?.usedJSHeapSize,...buckets};
   frames.push(frame);
   for(const [key,val] of Object.entries(buckets))(metrics[key]??=[]).push(val);
   buckets={};last=now;
 }
 const elapsed=last-t0,ticks=w.tick-tick;
 for(let n=0;e.checkpoints.pending&&n<200;n++)await new Promise(r=>setTimeout(r,10));
 const summarize=vals=>{
   vals.sort((a,b)=>a-b);const q=p=>+vals[Math.ceil(p*vals.length)-1].toFixed(3);
   return [q(.5),q(.95),q(.99),q(1)];
 };
 const times=frames.map(x=>x.ms);
 return {gpu,seed,tick,ticks,elapsed,hz:ticks*1000/elapsed,pulses,dug,auto,scenario,
   frame:summarize(times),over:[34,50,100].map(n=>times.filter(t=>t>n).length),
   metrics:Object.fromEntries(Object.entries(metrics).map(([k,v])=>[k,summarize(v)])),saves,orders:[...first.values()],frames};
}"""
with sync_playwright() as pw:
 b=pw.chromium.launch(channel='chromium',headless=True,args=['--enable-webgl','--ignore-gpu-blocklist','--enable-gpu','--use-angle=d3d11','--enable-precise-memory-info'])
 try:
  for run in range(a.runs):
   for valley in ([True,False] if a.reverse else [False,True]):
    primary='preserve' if valley else 'sandbox'
    ctx=b.new_context(viewport={'width':1152,'height':720},device_scale_factor=1)
    page=ctx.new_page()
    errs=[]
    page.on('pageerror',lambda x:errs.append(str(x)[:400]))
    page.on('console',lambda x:errs.append(x.text[:500]) if x.type=='error' else None)
    # Use a fresh, temporary origin for normal storage with a controlled seed.
    def seeded(route):
     src=route.fetch()
     body=src.text().replace("new URLSearchParams(location.search).has('seed'));","false);")
     route.fulfill(response=src,body=body)
    page.route('**/src/main.js*',seeded)
    uri=base+'index.html?skip=1&season=summer&seed='+str(a.seed)+('&preserve=1&grow=1&haulers=1&depot=1' if valley else '')
    page.goto(uri,wait_until='domcontentloaded',timeout=60000)
    if not valley:page.locator('#pickSandbox').click(timeout=60000)
    page.wait_for_function('window.excavate?.fleet?.length>0',timeout=70000)
    try:page.locator('#bill-ask .no').click(timeout=4500)
    except Exception:pass
    page.evaluate("""auto=>{excavate.daylight.start();if(!auto){excavate.quality.sample=()=>false;excavate.quality.level=1;excavate.store.data.quality='1';dispatchEvent(new Event('resize'));}}""",a.auto)
    page.wait_for_timeout(1000*a.warm)
    assert page.evaluate('excavate.checkpoints.available')
    data=page.evaluate(script,{'seconds':a.seconds,'scenario':a.scenario,'auto':a.auto})
    data.update(errors=errs,platform=platform.platform(),browser=b.version,map=primary,version=page.locator('#build-badge').text_content(),warmup=a.warm)
    output=root/(primary+'-'+str(a.seed)+'-'+a.scenario+('-auto' if a.auto else '-locked')+'-'+str(run)+'.json')
    output.write_text(json.dumps(data),encoding='utf8')
    print(primary,data['frame'],round(data['hz'],2),data['over'],data['pulses'],len(data['saves']),len(errs),flush=True)
    ctx.close()
 finally:
  b.close()
  server.shutdown()
