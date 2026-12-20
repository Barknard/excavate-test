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
   start=js("""const j=e.road;
    if(!j.start([{x:-12,z:-4},{x:-12,z:4}],'ditch'))throw Error(j.last);
    j.speed=6;
    let step=0;
    while(j.active&&step++<9000){
     F.mind.beginFrame();j.tick(1/60,step/60);e.particles.grains.update(1/60);F.mind.scheduled=false;
     if(j.mode==='operate'&&j.m.kind==='backhoe'&&j.i===2&&j.field.cycle?.carrying&&j.m.load>0)break;
    }
    return [step,j.mode,j.stage,j.i,j.field.cut,j.crew?.get('dumptruck').load,await e.saveNow(),e.checkpoints.status];""")
   print('saved',valley,start,flush=True)
   assert start[1]=='operate' and start[6] and start[2]==0 and start[3]==2
   load(valley)
   end=js("""const j=e.road;
    if(!j.active)throw Error('project lost '+e.checkpoints.status);
    const mark=[j.mode,j.stage,j.i,j.field.cut,j.crew.get('dumptruck').load];
    j.speed=6;let step=0;
    while(j.active&&step++<12000){
     F.mind.beginFrame();j.tick(1/60,step/60);e.particles.grains.update(1/60);F.mind.scheduled=false;
    }
    return [mark,j.active,j.last,j.failure,j.mode,j.stage,j.field.cut,j.field.hauled,step,F.mind.board.bookings.size, F.filter(m=>m.assignedTo===j).length];""")
   print('loaded',valley,end,flush=True)
   assert end[0][2]>=start[3] and not end[1] and end[2].startswith('Pit + ditch complete') and end[7]>0 and end[-1]==end[-2]==0,end
   assert not errors,errors[:1]
 finally:
  print('errors',errors[:5],flush=True)
  b.close()
  server.shutdown()
