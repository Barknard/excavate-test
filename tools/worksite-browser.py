from playwright.sync_api import sync_playwright
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from threading import Thread
import sys
class Handler(SimpleHTTPRequestHandler):
 protocol_version='HTTP/1.1'
 def log_message(self,*a):
  if '404' in str(a):print(str(a)[:150],flush=True)
 def __init__(self,*a,**k):super().__init__(*a,directory=sys.argv[1],**k)
ThreadingHTTPServer.request_queue_size=128
server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
Thread(target=server.serve_forever,daemon=True).start()
base='http://127.0.0.1:'+str(server.server_port)+'/'
with sync_playwright() as p:
 b=p.chromium.launch(channel='chromium',headless=True,args=['--enable-webgl','--ignore-gpu-blocklist','--enable-gpu','--use-angle=d3d11','--autoplay-policy=no-user-gesture-required','--enable-precise-memory-info'])
 errors=[]
 ctx=b.new_context(viewport={'width':1152,'height':720},device_scale_factor=1)
 page=ctx.new_page()
 page.on('pageerror',lambda e:errors.append(str(e)[:300]))
 page.on('console',lambda m:errors.append(m.text[:400]) if m.type=='error' else None)
 # In this disposable browser allow saves for a pinned world.
 def seeded(route):
  src=route.fetch()
  body=src.text().replace("new URLSearchParams(location.search).has('seed'));","false);")
  route.fulfill(response=src,body=body)
 page.route('**/src/main.js*',seeded)
 def load(valley,flags='&seed=123'):
  page.goto(base+'index.html?skip=1&season=summer'+flags+('&preserve=1&grow=1&haulers=1&depot=1' if valley else ''),wait_until='domcontentloaded')
  if not valley:page.locator('#pickSandbox').click(timeout=30000)
  page.wait_for_function('window.excavate?.fleet?.length > 0',timeout=50000)
  try:page.locator('#bill-ask .no').click(timeout=5500)
  except Exception:pass
  page.wait_for_timeout(280)
 def js(code,arg=None):return page.evaluate('async arg=>{const e=excavate,s=e.sand,p=e.preserve,F=e.fleet;'+code+'}',arg)
 try:

  for valley in [False,True]:
   load(valley)
   page.locator('#bins').click()
   page.locator('#site-supplies summary').click()
   page.locator('#site-supplies button',has_text='Breaker').click()
   page.locator('#site-supplies button',has_text='Order binder').click()
   page.locator('#stockyard button[aria-label=Close]').click()
   print('controls',js("return [e.supplies.auto,F.find(m=>m.kind==='rockbreaker').cutterMode,e.supplies.ledger.ordered.reduce((a,b)=>a+b)*s.dx*s.dx]"))
   print('road test',js("""const j=e.road,r=e.supplies;
   const a=F.find(m=>m.kind==='grader'),b=F.find(m=>m.kind==='padfoot'),m=F.find(m=>m.kind==='dumptruck'),d=F.find(m=>m.kind==='roller');
   for(const o of F){o.root.position.set(26,3.5,-28+F.indexOf(o)*.25);o.heading=0;o.state='asleep';o.v=0;o.parked=false;}
   for(let i=0;i<s.h.length;i++){const x=i%s.n-s.n/2,z=(i/s.n|0)-s.n/2;if(Math.abs(x*s.dx)<24 && Math.abs(z*s.dx)<24){
    s.h[i]=3.5;s.pack[i]=172;s.mat[i]=s.under[i]=1;s.m[i]=.17;s.w[i]=0;if(s.rock)s.rock[i]=0;
   }}
   for(const [i,v] of [a,b,m,d].entries()){v.root.position.set(-12+i*7,3.5,-14);v.root.updateMatrixWorld(true)}
   const pk=F.find(v=>v.kind==='pickup');pk.root.position.set(-16,3.5,7);
   const red=F.filter(o=>o.kind==='dumptruck'&&!o.trailer)[1];red.root.position.set(15,3.5,-14);
   for(const v of F)if(v.trailer){v.tow=null;v.align();}
   const pts=[{x:0,z:-4},{x:0,z:4}];
   const blocked=j.start([{x:25,z:-20},{x:25,z:-4}]);
   const ok=j.start(pts);
   j.speed=6;
   for(let i=0;i<6000 && j.active;i++){
     F.mind.beginFrame();j.tick(1/60,i/60);F.mind.scheduled=false;
     if(j.waiting&&j.i>0) break;if(!j.active)throw Error(j.last);
     if(j.waiting) j.refill(true);
   }
   if(!j.waiting)throw Error('expected empty stock '+j.last+' ');
   return [j.stage,j.i,j.waiting,await e.saveNow()]"""))
   load(valley)
   print('resumed',js("""const j=e.road,r=e.supplies;
   const blocked=false,ok=j.active;
   if(!ok || !j.waiting || j.i===0)throw Error('job dropped '+[j.active,j.waiting,j.i]);
   j.speed=6;let step=0,events=[],last='';
   while(j.active && step++<16000){
     F.mind.beginFrame();j.tick(1/60,step/60);F.mind.scheduled=false;
     if(j.waiting){
       events.push([j.stage,j.i,'short',j.m.load]);
       const v=j.refill(true); if(!(v>0)){events.push(j.last);break;}
       if(events.length>80)break;
     }
     if(j.stage!==last){events.push(j.stage);last=j.stage;}
   }
   return [blocked,ok,j.active,j.stage,j.last,step,j.mode,j.cursor,j.i,events,r.ledger.placed.reduce((a,b)=>a+b)*s.dx**2,Array.from(r.ledger.hauled).filter(v=>v>0)];
   """),flush=True)
   assert js('return !e.road.active && e.road.stage===8')
   assert not errors,errors[:1]
 finally:
  print('errors',errors[:5],flush=True)
  b.close()
  server.shutdown()
