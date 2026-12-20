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
   init="""const rigs=F.filter(m=>m.trailer);
    F.obstacles=null;F._props=null;if(s.ground)s.ground.obstacleAt=()=>0;
    const pose=m=>[m.kind,m.drive?.ri,m.drive?.rd,m.steerAxle,m.towAngle,m.heading,m.root.position.x,m.root.position.z,m.drive?.t];
    const step=t=>{F.mind.beginFrame(5);for(const m of rigs)m.update(1/60,t/60);F.mind.scheduled=false};
    """
   start=js(init+"""
    const {captureManeuver}=await import('./src/framework/maneuver.js');
    s.h.fill(4);s.rock?.fill(0);s.w.fill(0);s.under.fill(2);s.mat.fill(2);s.pack.fill(190);s.m.fill(.12);
    for(const [i,m] of F.entries())if(!m.trailer)m.root.position.set(i%12*5-28,4,27+Math.floor(i/12)*6);
    const goals=rigs.map((m,i)=>{
      m.stopNow();m.quiet=false;m.state='ready';m.parked=false;m.t=m.idle=0;
      m.root.position.set(12*(i-1.5),4,10);m.heading=0;m.root.rotation.set(0,0,0,'YXZ');m.tow=null;m.align();
      if(m.spec.tipper)m.receive(m.capacity*.72,.24,2);
      const a=m.trailer.point(m.trailer.tail);
      return {x:a.x+(i%2?-.65:.65),z:a.z-7};
    });
    for(const [i,m] of rigs.entries())m.goTo(goals[i],{backIn:true,face:0});
    let t=0;
    while(t++<1500&&!rigs.every(m=>m.drive?.route?.[m.drive.ri]?.d<0&&m.drive.rd>.32))step(t);
    const status=rigs.map(m=>[pose(m),!!captureManeuver(m),m.steps.length,m.state,m.target?.go]);
    return [t,status,goals,await e.saveNow()];""")
   print("save",valley,start,flush=True)
   assert start[3] and len(start[1])==4 and all(row[1] for row in start[1])
   load(valley)
   end=js(init+"""
    const mark=rigs.map(pose);
    let t=arg[0];
    while(t++<3500&&rigs.some(m=>m.steps.length||m.orders.length||m.target))step(t);
    return [mark,t,rigs.map((m,i)=>{const a=m.trailer.point(m.trailer.tail),g=arg[2][i];
      return [Math.hypot(a.x-g.x,a.z-g.z),Math.abs(m.towAngle),m.state,m.load];}),F.mind.lanes.size];""",start)
   print('resume',valley,end,flush=True)
   assert all(a[0]==b[0] and all(u==v or abs(u-v)<1e-8 for u,v in zip(a[1:],b[1:])) for (a,*_),b in zip(start[1],end[0]))
   assert all(a<.15 and h<.025 for a,h,*_ in end[2]) and end[3]==0 and end[1]<3500
  assert not errors,errors
 finally:
  print("errors",errors[:3])
  b.close();server.shutdown()
