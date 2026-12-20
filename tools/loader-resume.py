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
  route.fulfill(response=src,body=body.replace("world.advance(elapsed,8)","false"))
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
   init="""const m=F.find(t=>t.kind===(p?'skidsteer':'loader')),truck=F.find(t=>t.spec?.tipper);
    F.obstacles=null;F._props=null;if(s.ground)s.ground.obstacleAt=()=>0;
    const step=t=>{F.mind.beginFrame(5);m.update(1/60,t/60);F.mind.scheduled=false;m.particles.grains.update(1/60);};
    """
   start=js(init+"""
    const {roomFor}=await import('./src/framework/cargo.js');
    const {GROUND}=await import('./src/materials.js');
    s.h.fill(4);s.rock?.fill(0);s.w.fill(0);s.under.fill(2);s.mat.fill(2);s.pack.fill(190);s.m.fill(.12);
    for(const [i,q] of F.entries())q.root.position.set(i%12*5-28,4,27+Math.floor(i/12)*6);
    for(const q of [m,truck]){
      q.stopNow();q.quiet=false;q.state='ready';q.parked=false;q.steps.length=0;q.t=q.idle=0;
      q.root.position.set(0,4,0);q.heading=0;q.root.rotation.set(0,0,0,'YXZ');q.root.updateMatrixWorld(true);
    }
    truck.tow=null;truck.align();const B=truck.bedWorld();
    truck.root.position.set(7.8-B.x,4,-3.5-B.z);truck.tow=null;truck.align();
    truck.receive(roomFor(truck,GROUND,truck.capacity,2,.12)-4,.12,2);
    m.takeGrain(m.capacity*.68,.12,2);
    m.state='working';m.target={x:0,z:2.4};m.planDump(m.target,false,truck);
    let t=0;
    while(t++<3600&&(m.target||m.steps.length))step(t);
    for(let i=0;i<100;i++)m.particles.grains.update(1/60);
    return [t,m.kind,m.load,truck.load,m.transferHold?.truck===truck,await e.saveNow()];""")
   print("save",valley,start,flush=True)
   assert start[4] and start[5] and start[2]>0 and start[0]<3600
   load(valley)
   end=js(init+"""
    const {discharge}=await import('./src/framework/cargo.js');
    const mark=[m.load,truck.load,m.transferHold?.truck===truck,m.orders.length];
    truck.state='ready';truck.parked=false;truck.tilt=0;truck.align();
    discharge(truck,truck.load,v=>v);
    let t=0;
    while(t++<3600&&(m.transferHold||m.target||m.steps.length||m.orders.length))step(t);
    for(let i=0;i<100;i++)m.particles.grains.update(1/60);
    return [mark,t,m.load,truck.load,m.state,!!m.transferHold];""",start)
   print("resume",valley,end,flush=True)
   assert start[2:4]==end[0][:2] and end[0][2:] == [True,0]
   assert end[1]<3600 and end[2]<.001 and .94<end[3]/start[2]<1.0001 and not end[5]
  assert not errors,errors
 finally:
  print("errors",errors[:3])
  b.close();server.shutdown()
