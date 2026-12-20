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
   rows=js("""const m=F.find(o=>o.kind==='bulldozer'),rows=[];
   F.splice(0,F.length,m);F.obstacles=null;F._props=null;if(s.ground)s.ground.obstacleAt=()=>0;
   const {KIND}=await import('./src/materials.js');
   for(const type of ['flat','sand','trailer','rise','dip','bury']){
    m.stopNow();m.parking=m.parked=m.quiet=false;m.state='ready';m.heading=0;
    m.v=m.pitch=m.roll=m.work=m.blockT=0;m.bladeT=1;m.ride=null;m.forces=null;
    s.h.fill(4);s.mat.fill(KIND.sand);s.under.fill(KIND.sand);s.rock?.fill(0);s.w.fill(0);s.m.fill(.09);s.pack.fill(179);s.top.fill(0);
    m.root.position.set(0,4,0);m.placeOnGround(1);
    if(type==='rise'||type==='dip')for(let z=2.4;z<15;z+=s.dx)for(let x=-4;x<4;x+=s.dx)s.h[s.cellAt(x,z)]=4+(type==='dip'?-1:1)*Math.min(1.65,Math.max(0,(z-2.4)*.28));
    if(type==='sand'||type==='bury')s.addMound(0,type==='bury'?1:5,1.85,6.4/s.dx**2,.09,KIND.sand);
    if(type==='trailer')for(const [z,x,r,v,w] of [[4.35,-.14,1.68,126,.16],[5.33,.33,1.46,94,.2],[6.4,-.22,1.2,42,.12]])s.addMound(x,z,r,v,w,7);
    let largest=0,mis=0,embed=0,cut=0,moved=0,peak=0,bladeCut=0;
    const blade=s.bladePush;
    let limits;
    s.bladePush=(st,...args)=>{
      const r=blade.call(s,st,...args);
      limits=st.passFloor;
      return r;
    };
    const initial=s.h.slice(),P=m.root.position,edge=P.clone();
    m.command(P.clone().set(0,4,9));
    for(let i=0;i<2200;i++){
      F.mind.beginFrame(2.4);m.update(1/60,i/60);F.mind.scheduled=false;
      const t=m.steps?.[0];
      if(t?.work && t.blade && m.v>0){
        const y=m.blade.localToWorld(edge.set(0,-.35,1.8)).y;
        const idx=s.cellAt(P.x,P.z+1.75);
        mis=Math.max(mis,Math.abs(y-t.cut));largest=Math.max(largest,initial[idx]-t.cut);
        for(const x of [-.8,.8])for(const z of [-1,0,1]){
          const q=m.model.localToWorld(edge.set(x,0,z));
          embed=Math.max(embed,s.heightAt(q.x,q.z)-q.y);
        }
        peak=Math.max(peak,s.heightAt(P.x,P.z+1.75)-y);
      }
      if(i>10 && !m.target&&!m.drive&&!m.steps?.length&&!m.orders.length)break;
    }
    for(let k=0;k<s.h.length;k++){const d=initial[k]-s.h[k];if(d>0)moved+=d*s.dx**2;cut=Math.max(cut,d);}
    s.bladePush=blade;
    for(const [key,min] of limits){
      const ix=Math.round(key/1048576),iz=key-1048576*ix;
      const i=s.cellAt((ix+.5)*s.dx,(iz+.5)*s.dx);
      bladeCut=Math.max(bladeCut,min+0.4-s.h[i]);
    }
    rows.push([type,...[P.z,cut,largest,mis,peak,embed,moved,bladeCut].map(x=>+x.toFixed(3))]);
   }
   return rows;""")
   print(valley,rows,flush=True)
   for name,travel,cut,request,miss,peak,embed,moved,contact in rows:
    assert travel>7.8 and 0<cut<=.44 and contact<=.44 and miss<.035 and moved>0,(name,travel,cut,miss,moved)
   assert not errors,errors[:1]
 finally:
  print('errors',errors[:5],flush=True)
  b.close()
  server.shutdown()
