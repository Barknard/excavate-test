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


  for valley in [False,True]:
   load(valley)
   for type in ['spring','ditch','pit']:
    print('start',valley,type,flush=True)
    result=js("""
      const j=e.road,points=[{x:-12,z:-4},{x:-12,z:4}];
      if(arg==='pit')points[0]={x:-8,z:13};
      if(arg==='spring')points[0]={x:16,z:8};
      const ok=j.start(points,arg);
      let step=0,changes=[],mode='',event=0;
      j.speed=6;
      while(j.active&&step++<16000){
        F.mind.beginFrame();j.tick(1/60,step/60);e.particles.grains.update(1/60);if(s.userSprings.length)s.stepUserSprings(1/60);F.mind.scheduled=false;
        if(j.mode+j.stage!==mode){
          changes.push([step,j.stage,j.mode,j.m?.kind]);
          mode=j.mode+j.stage;
        }
      }
      return [ok,j.active,j.stage,j.last,j.failure,step,j.m?.kind,j.leg?.ri,j.i,j.m?.root.position.toArray(),j.field?.cut,j.field?.hauled,s.userSprings.length,F.find(m=>m.kind==='trencher').volume,changes.slice(-11),F.mind.board.bookings.size,F.filter(m=>m.assignedTo===j).length,F.filter(m=>m.kind==='backhoe').map(m=>[m.incoming,m.load,m.state,m.steps.length,m.orders.length])];
    """,type)
    print(result,flush=True)
    assert result[0] and not result[1] and result[4] is None,result
    assert result[2]=={'spring':1,'pit':2,'ditch':3}[type]
    if type=='spring':
     assert result[12]==1 and js('return s.userSprings[0].released>0')
    else:
     assert result[10]>.1 and result[11]>.1 and result[11]<=result[10]+.001
     if type=='ditch':assert result[13]>.1
    assert not result[15] and not result[16]
   assert not errors,errors[:1]
 finally:
  print('errors',errors[:5],flush=True)
  b.close()
  server.shutdown()
