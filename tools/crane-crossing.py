from playwright.sync_api import sync_playwright
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from threading import Thread
import sys
# python tools/crane-contact.py . from the repo root.
# Exercise ground contact on every lift tick with the complete vehicle list.
# No production fix is implied. This does not authorize ignoring an actual impact.
if len(sys.argv)==1:sys.argv.append('.')
class Handler(SimpleHTTPRequestHandler):
 protocol_version='HTTP/1.1'
 def log_message(self,*a):
  if '404' in str(a):print(str(a)[:150],flush=True)
 def __init__(self,*a,**k):super().__init__(*a,directory=sys.argv[1],**k)
ThreadingHTTPServer.request_queue_size=128
server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
Thread(target=server.serve_forever,daemon=True).start()
base='http://127.0.0.1:'+str(server.server_port)+'/'

import json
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

  outputs=[]
  for valley in [False,True]:
   load(valley)
   print(page.locator("#build-badge").text_content(),flush=True)
   for tower in [False,True]:
    rows=js("""const {settle}=await import('./src/contact.js');
    const {base,swingPoint}=await import('./src/lifts.js');
    const {dimensions}=await import('./src/framework/lifting.js');
    const l=e.lifts,c=F.find(m=>m.kind===(arg?'crane':'mobilecrane')),d=F.find(m=>m.kind===(arg?'pickup':'dumptruck')&&!m.trailer),tr=F.find(m=>m.transport),rows=[];

    s.w.fill(0);s.h.fill(4);s.rock?.fill(0);s.mat.fill(2);s.under.fill(2);s.pack.fill(210);s.m.fill(.09);
    F.obstacles=null;F._props=null;if(s.ground)s.ground.obstacleAt=()=>0;
    const pos=(m,x,z,h=0)=>{m.stopNow?.();m.root.position.set(x,4,z);m.heading=h;m.root.rotation.set(0,h,0,'YXZ');m.state='asleep';m.parked=false;m.quiet=true;m.root.updateMatrixWorld(true);m._feetF=-1;if(m.trailer){m.tow=null;m.align();}};
    for(let j=0;j<F.length;j++)if(![c,d,tr].includes(F[j]))pos(F[j],17+(j%6)*7,-38+Math.floor(j/6)*17);
    pos(c,-19,0);pos(d,-5,-6);pos(tr,-10,13);if(!arg)d.receive(50,.27,3);
    const init=tr.root.position.clone();
    let i=0;
    function advance(n){
     const by={};
     for(let j=0;j<n;j++){
       const q=l.jobs.get(c);
       if(!q)break;
       const a=by[q.phase]??={count:0,step:0,drift:0,high:0};
       const orig=tr.root.position.clone();
       const beforeY=d.root.position.y;
       settle(F,500+(++i)/60,1/60);
       const change=Math.hypot(tr.root.position.x-orig.x,tr.root.position.z-orig.z);
       a.step=Math.max(a.step,change);if(change>1e-5)a.count++;
       a.drift=Math.max(a.drift,Math.hypot(tr.root.position.x-init.x,tr.root.position.z-init.z));
       if(change>1e-5)a.high=Math.max(a.high,beforeY-4);
       l.update(1/60);
       if(q.phase==='hold'&&q.deck<0)break;
     }
     return by;
    }
    const blocker=F.find(m=>m.kind==='roller');
    const started=l.start(c,d),pickup=advance(1800),placed=l.place(c,tr);
    if(!started||!placed)throw Error(l.message);
    const q=l.jobs.get(c);
    for(let k=0;k<900&&q.phase!=='swing';k++)l.update(1/60);
    if(q.phase!=='swing')throw Error(q.phase);
    const path=swingPoint(base(c),q.from,q.goal,.47,q.clear);
    // A late crossing after the planned clearance check. Test the narrow-
    // phase stop above a raised surface and check that the load stays still.
    const old=blocker.root.position.clone();let moved=0,held=false;
    for(let k=0;k<420&&q.phase==='swing';k++){
      const prev=d.root.position.clone();
      blocker.root.position.set(path.x+Math.max(0,9-.15*k),path.y-dimensions(blocker).h+.19,path.z);
      l.update(1/60);
      if(q.phase==='hold'){
        held=true;
        for(let z=0;z<15;z++){l.update(1/60);moved=Math.max(moved,prev.distanceTo(d.root.position));}
      }
    }
    blocker.root.position.copy(old);
    if(!held)throw Error('Missed late crossing '+q.phase);
    const reroute=l.place(c,tr),land=advance(2100);
    return {tower:arg,held,moved,reroute,loaded:d.carrier===tr,drift:tr.root.position.distanceTo(init),reason:l.message};""",tower)
    print(valley,rows,flush=True)
    outputs.append(rows)
   Path('../crane-cross.json').write_text(json.dumps(outputs,indent=1))
  assert not errors,errors[:2]
  assert all(r["loaded"] and r["held"] and r["moved"]<1e-5 and r["drift"]<1e-4 for r in outputs), "Overhead contact still displaces the host or aborts the lift"
 finally:
  print('errors',errors[:5],flush=True)
  b.close()
  server.shutdown()
