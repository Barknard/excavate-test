"""Run from checkout: python tools/site-trace.py . --out ../candidate --seed 123.
Use a fresh browser per map, with no access to the player's saved origin."""
from playwright.sync_api import sync_playwright
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from pathlib import Path
import argparse, json, platform, time, subprocess

args=argparse.ArgumentParser()
args.add_argument('root')
args.add_argument('--out',required=True)
args.add_argument('--seed',type=int,default=123)
args.add_argument('--seconds',type=int,default=60)
args.add_argument('--warm',type=int,default=15)
args.add_argument('--runs',type=int,default=1)
args.add_argument('--auto',action='store_true')
args.add_argument('--scenario',choices=['combined','idle','pan','seams','water','dig','fleet','rain','remote'],default='combined')
args.add_argument('--map',choices=['both','preserve','sandbox'],default='both')
args.add_argument('--mode',choices=['play','simulation','draw'],default='play')
args.add_argument('--resume',action='store_true')
args.add_argument('--cpu',action='store_true')
args.add_argument('--reverse',action='store_true')
a=args.parse_args()
try:
 power=subprocess.check_output(['powercfg','/getactivescheme'],text=True,errors='replace').strip()
except (OSError,subprocess.CalledProcessError):power='unavailable'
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
script="""async ({seconds,scenario,auto,mode})=>{
 const e=excavate,{sand:s,world:w,fleet:f}=e,cam=e.cam,cv=document.querySelector('#game');
 const gl=cv.getContext('webgl2'),dbg=gl.getExtension('WEBGL_debug_renderer_info');
 const gpu=dbg?gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL):null;
 let buckets={},metrics={},events=[],saves=[],frames=[],totals={},network=0;
 const tick=w.tick,startLoss=w.discarded||0;
 const measure=(obj,key,name)=>{
   if(typeof obj?.[key]!=='function')return;
   const fn=obj[key];
   obj[key]=function(...args){
     const t=performance.now();
     try{return fn.apply(this,args);}
     finally{buckets[name]=(buckets[name]||0)+performance.now()-t;}
   }
 };
 for(const [name,system] of w.systems)measure(system,'step',name);
 for(const name of ['stepWater','settle','stepMoisture','stepSprings','stepUserSprings','seep'])measure(s,name,name);
 measure(e.preserve,'update','preserveDraw');
 measure(e.preserve?.store?.runoff,'advance','watershed');
 measure(s.layers,'update','layers');
 measure(f.mind,'beginFrame','search');
 measure(w,'advance','advance');
 measure(e.terrain,'update','terrainDraw');
 measure(e.terrain,'build','meshBuild');
 measure(e.preserve?.win,'shift','tileShift');
 measure(e.preserve?.win,'prepare','tilePrepare');
 measure(e.preserve?.win,'update','windowUpdate');
 measure(e.preserve?.win?.sites,'at','remoteLookup');
 measure(e.preserve?.store?.runoff,'sync','flowSync');
 measure(e.preserve?.far,'update','farTerrain');
 measure(e.scatter,'update','detail');
 for(const method of ['texImage2D','texSubImage2D','texImage3D','texSubImage3D'])measure(gl,method,'textureSubmission');
 const renderer=window.qaRenderer;
 const ext=gl.getExtension('EXT_disjoint_timer_query_webgl2'),pending=[];
 const consume=()=>{
   if(!ext)return;
   const invalid=gl.getParameter(ext.GPU_DISJOINT_EXT);
   while(pending.length){
     const [q,k]=pending[0];
     if(!invalid&&!gl.getQueryParameter(q,gl.QUERY_RESULT_AVAILABLE))break;
     const ms=invalid?0:gl.getQueryParameter(q,gl.QUERY_RESULT)/1e6;
     pending.shift();gl.deleteQuery(q);
     if(ms>0&&(Number.isFinite(ms))){
       (metrics.gpuMs??=[]).push(ms);
       if(frames[k])frames[k].gpuMs=ms;
     }
   }
 };
 if(renderer){
   const submit=renderer.render.bind(renderer);
   renderer.render=(...args)=>{
     if(mode==='simulation')return;
     const q=ext && pending.length<8 && frames.length%4===0?gl.createQuery():null;
     if(q)gl.beginQuery(ext.TIME_ELAPSED_EXT,q);
     const t=performance.now();
     try{return submit(...args);}
     finally{
       buckets.drawMs=(buckets.drawMs||0)+performance.now()-t;
       buckets.drawCalls=(buckets.drawCalls||0)+renderer.info.render.calls;
       buckets.triangles=(buckets.triangles||0)+renderer.info.render.triangles;
       if(q){gl.endQuery(ext.TIME_ELAPSED_EXT);pending.push([q,frames.length]);}
     }
   };
 }
 if(mode==='draw')w.advance=()=>true;
 const initial=f.map(m=>[m.kind,m.spec?.label,m.root.position.toArray(),m.heading]);
 const environment={viewport:[innerWidth,innerHeight],cpuThreads:navigator.hardwareConcurrency,
   memoryGB:navigator.deviceMemory??null,gpuTimer:!!ext,renderer:!!renderer,background:document.visibilityState};
 const send=Worker.prototype.postMessage;
 Worker.prototype.postMessage=function(...args){
   const t=performance.now();
   try{return send.apply(this,args);}
   finally{if(args[0]?.task==='save')buckets.workerHandoff=performance.now()-t;}
 };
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
 const before=e.preserve?.win.stats.slides||0;
 if(scenario==='seams'){
   cam.span=26;cam.view='close';
   window.dispatchEvent(new Event('resize'));
 }
 const remote=[[128,96],[-96,128],[96,-144]];
 if(doing('rain'))e.weather.set('rain',true);
 let pulses=0,dug=0;
 w.use('test input',(dt,t)=>{
   const k=w.tick-tick,ts=performance.now();
   if(doing('pan')){cam.target.x=(e.preserve?74:23)*Math.sin(k/100);cam.target.z=(e.preserve?57:21)*Math.cos(k/100);}
   if(scenario==='seams'){
     // Pan at walking and vehicle speeds through detailed boundaries.
     cam.target.x=(e.preserve?94:35)*Math.sin(k/420);
     cam.target.z=(e.preserve?76:31)*Math.sin(k/300+.25);
   }
   if(scenario==='remote'&&e.preserve&&k%15===0){
     for(const [x,z] of remote){
       const site=e.preserve.win.sites.at(x,z,true);
       if(site.inside(x,z,.6)){site.addWater(x,z,.35,.44);pulses++;}
     }
   }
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
   buckets.inputMs=(buckets.inputMs||0)+performance.now()-ts;
   return scenario!=='idle';
 });
 let t0=await new Promise(requestAnimationFrame),last=t0;
 while(last-t0<seconds*1000){
   const now=await new Promise(requestAnimationFrame);
   consume();
   const frame={span:cam.span,slides:e.preserve?.win?.stats?.slides,remote:e.preserve?.win?.sites?.sites?.size,sx:s.ox,sz:s.oz,remainder:w.remainder,discarded:w.discarded==null?null:w.discarded-startLoss,deferred:w.deferredFrames,height:cv.height,camX:cam.target.x,camZ:cam.target.z,live:renderer?{...renderer.info.memory}:null,ms:now-last,tick:w.tick-tick,quality:e.quality.level,px:cv.width,heap:performance.memory?.usedJSHeapSize,...buckets};
   frames.push(frame);
   for(const [key,val] of Object.entries(buckets))(metrics[key]??=[]).push(val);
   buckets={};last=now;
 }
 const elapsed=last-t0,ticks=w.tick-tick;
 for(let n=0;e.checkpoints.pending&&n<200;n++)await new Promise(r=>setTimeout(r,10));
 consume();
 const summarize=vals=>{
   vals.sort((a,b)=>a-b);const q=p=>+vals[Math.ceil(p*vals.length)-1].toFixed(3);
   return [q(.5),q(.95),q(.99),q(1)];
 };
 const times=frames.map(x=>x.ms);
 return {mode,flow:s.nativeFlow?.steps??null,slides:(e.preserve?.win.stats.slides||0)-before,environment,initial,gpu,seed,tick,ticks,elapsed,hz:ticks*1000/elapsed,pulses,dug,auto,scenario,
   frame:summarize(times),over:[34,50,100].map(n=>times.filter(t=>t>n).length),
   metrics:Object.fromEntries(Object.entries(metrics).map(([k,v])=>[k,summarize(v)])),saves,orders:[...first.values()],frames};
}"""
with sync_playwright() as pw:
 b=pw.chromium.launch(channel='chromium',headless=True,args=['--enable-webgl','--ignore-gpu-blocklist','--enable-gpu','--use-angle=d3d11','--enable-precise-memory-info'])
 try:
  for run in range(a.runs):
   for valley in ([True,False] if a.reverse else [False,True]):
    primary='preserve' if valley else 'sandbox'
    if a.map not in ('both',primary) or (a.scenario=='remote' and not valley):continue
    ctx=b.new_context(viewport={'width':1152,'height':720},device_scale_factor=1)
    page=ctx.new_page()
    errs=[]
    page.on('pageerror',lambda x:errs.append(str(x)[:400]))
    page.on('console',lambda x:errs.append(x.text[:500]) if x.type=='error' else None)
    # Use a fresh, temporary origin for normal storage with a controlled seed.
    def seeded(route):
     src=route.fetch()
     body=src.text().replace("new URLSearchParams(location.search).has('seed'));","false);")
     body=body.replace('window.excavate = { guides,','window.qaRenderer=renderer;window.excavate = { guides,')
     route.fulfill(response=src,body=body)
    # Observe time spent inside the disposable worker without touching the game.
    def worker(route):
     src=route.fetch()
     body=src.text().replace("const item=task==='save'?await encode(data):null;","const before=performance.now(),item=task==='save'?await encode(data):null,after=performance.now();")
     body=body.replace("await done;lastGood=item;return true;", "await done;lastGood=item;if(item)console.log('qa-commit',JSON.stringify([after-before,performance.now()-after]));return true;")
     route.fulfill(response=src,body=body)
    transactions=[]
    page.on('console',lambda m:transactions.append(json.loads(m.text[10:])) if m.text.startswith('qa-commit ') else None)
    page.route('**/src/site-worker.js*',worker)
    page.route('**/src/main.js*',seeded)
    uri=base+'index.html?skip=1&season=summer&seed='+str(a.seed)+('&preserve=1&grow=1&haulers=1&depot=1' if valley else '')
    page.goto(uri,wait_until='domcontentloaded',timeout=60000)
    if not valley:page.locator('#pickSandbox').click(timeout=60000)
    page.wait_for_function('window.excavate?.fleet?.length>0',timeout=70000)
    try:page.locator('#bill-ask .no').click(timeout=4500)
    except Exception:pass
    if a.resume:
     assert page.evaluate('excavate.saveNow()')
     page.reload(wait_until='domcontentloaded')
     if not valley:page.locator('#pickSandbox').click(timeout=60000)
     page.wait_for_function('window.excavate?.fleet?.length>0',timeout=80000)
     assert page.evaluate("excavate.checkpoints.status.startsWith('Resumed')")
     try:page.locator('#bill-ask .no').click(timeout=4500)
     except Exception:pass
    page.evaluate("""auto=>{excavate.daylight.start();if(!auto){excavate.quality.sample=()=>false;excavate.quality.level=1;excavate.store.data.quality='1';dispatchEvent(new Event('resize'));}}""",a.auto)
    page.wait_for_timeout(1000*a.warm)
    assert page.evaluate('excavate.checkpoints.available')
    transactions.clear()
    if a.cpu:
     profiler=ctx.new_cdp_session(page)
     profiler.send('Profiler.enable')
     profiler.send('Profiler.start')
    data=page.evaluate(script,{'seconds':a.seconds,'scenario':a.scenario,'auto':a.auto,'mode':a.mode})
    data.update(power=power,resumed=a.resume,encodeAndCommit=transactions,cpu=platform.processor(),errors=errs,platform=platform.platform(),browser=b.version,map=primary,version=page.locator('#build-badge').text_content(),warmup=a.warm)
    output=root/(primary+('-resume' if a.resume else '')+'-'+str(a.seed)+'-'+a.scenario+('-auto' if a.auto else '-locked')+'-'+a.mode+'-'+str(run)+'.json')
    if a.cpu:
     trace=profiler.send('Profiler.stop')['profile']
     output.with_suffix('.cpuprofile').write_text(json.dumps(trace),encoding='utf8')
    output.write_text(json.dumps(data),encoding='utf8')
    print(primary,data['frame'],round(data['hz'],2),data['over'],data['pulses'],len(data['saves']),len(errs),flush=True)
    ctx.close()
    if valley and a.scenario=='seams' and a.mode!='draw':assert data['slides']>0,'No terrain boundary crossed'
 finally:
  b.close()
  server.shutdown()
