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
 def load(valley,flags='&seed=123'):
  page.goto(base+'index.html?skip=1&season=summer'+flags+('&preserve=1&grow=1&haulers=1&depot=1' if valley else ''),wait_until='domcontentloaded')
  if not valley:page.locator('#pickSandbox').click(timeout=30000)
  page.wait_for_function('window.excavate?.fleet?.length > 0',timeout=50000)
  try:page.locator('#bill-ask .no').click(timeout=5500)
  except Exception:pass
  page.wait_for_timeout(280)
 def js(code,arg=None):return page.evaluate('async arg=>{const e=excavate,s=e.sand,p=e.preserve,F=e.fleet;'+code+'}',arg)
 try:

  for valley in [True,False]:
   load(valley)
   print('site',js("return [s.ox,s.oz,s.size,F.filter(o=>['pickup','dumptruck','roller','padfoot','grader'].includes(o.kind)).map(o=>[o.kind,Math.round(o.root.position.x),Math.round(o.root.position.z),+o.heading.toFixed(2)])]"),flush=True)
   for x,z,dx,dz in [(0,-4,0,8),(-4,0,8,0),(-12,-4,0,8),(8,-8,0,12),(-6,12,12,0)]:
    result=js("""const j=e.road,r=e.supplies,[x,z,dx,dz]=arg;const pts=[{x,z},{x:x+dx,z:z+dz}],blocked=false;
    const ok=j.start(pts);
   j.speed=6;let step=0,events=[],last='';
   while(j.active && step++<16000){
     F.mind.beginFrame();j.tick(1/60,step/60);F.mind.scheduled=false;
     if(j.waiting){
       events.push([j.stage,j.i,'short',j.m.load]);
       const v=j.refill(true); if(!(v>0)){events.push(j.last);break;}
       if(events.filter(q=>q[2]==='short').length>32)break;
     }
     if(j.stage+j.mode!==last){events.push([step,j.stage,j.mode,j.m?.kind]);last=j.stage+j.mode;}
   }
   if(!blocked && ok && j.stage===8 && !j.active){
     if(j.zone.group.visible||F.mind.board.bookings.size||F.some(m=>m.assignedTo===j))throw Error('incomplete cleanup');
     if(j.schedule.length!==8 || !F.mind.board.events.some(q=>q.type==='plan'))throw Error('no survey');
   }
   return [blocked,ok,j.active,j.stage,j.last,j.reverseSite,step,j.mode,j.cursor,j.i,events.slice(-20),j.m?.kind,j.leg?.ri,j.leg?.stuck,j.m?.blocker?.kind,j.m?.root.position.toArray(),r.ledger.placed.reduce((a,b)=>a+b)*s.dx**2,Array.from(r.ledger.hauled).filter(v=>v>0)];
   """,[x,z,dx,dz])
    print(x,z,result[:10],result[11:16],flush=True)
    if result[2] or result[3]==8:break
   assert result[1] and not result[2] and result[3]==8
   assert not errors,errors[:1]
 finally:
  print('errors',errors[:5],flush=True)
  b.close()
  server.shutdown()
