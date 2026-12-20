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
 def instrument(route):
  r=route.fetch()
  src=r.text()
  assert 'function Ys(s,t,e){let n=s[0];' in src
  src=src.replace('o.setValue(t,l.value,i)','(window.qaName=o.id,o.setValue(t,l.value,i))')
  src=src.replace('function Ys(s,t,e){let n=s[0];','function Ys(s,t,e){window.qaArray(s,t,e);let n=s[0];')
  route.fulfill(response=r,body=src)
 page.route('**/vendor/three.min.js*',instrument)
 page.add_init_script("""(()=>{
  window.snap={phase:'normal',frame:0,errors:[],uploads:{},first:{}};
  let s=window.snap;
  requestAnimationFrame(function tick(){s.frame++;requestAnimationFrame(tick)});
  window.qaArray=(v,count,size)=>{
    const array=v?.constructor?.name,first=v?.[0],key=window.qaName;
    const flat=typeof first==='number';
    const valid=flat?Array.from(v).every(Number.isFinite):
      Array.from(v).every(o=>typeof o?.toArray==='function'&&o.toArray().every(Number.isFinite));
    const note={array,count,size,actual:v?.length,key,frame:s.frame,phase:s.phase,valid};
    if(!valid||v.length<(flat?count*size:count))s.errors.push(note);
    s.uploads[s.phase]=(s.uploads[s.phase]||0)+1;
    s.first[s.phase+' '+key]??=note;
  };
 })()""")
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
   for variant in ['reset','lift','contact']:
    if variant!='reset':load(valley)
    rows=js("""const {settle}=await import('./src/contact.js');
    const l=e.lifts,c=F.find(m=>m.kind==='mobilecrane'),d=F.find(m=>m.kind==='dumptruck'&&!m.trailer),tr=F.find(m=>m.transport),rows=[];

    const next=()=>new Promise(requestAnimationFrame);
    window.snap.phase='reset';
    e.cam.follow=null;e.cam.span=36;e.cam.target.set(-12,4,2);window.dispatchEvent(new Event('resize'));
    s.w.fill(0);s.h.fill(4);s.rock?.fill(0);s.mat.fill(2);s.under.fill(2);s.pack.fill(210);s.m.fill(.09);
    F.obstacles=null;F._props=null;if(s.ground)s.ground.obstacleAt=()=>0;
    const pos=(m,x,z,h=0)=>{m.stopNow?.();m.root.position.set(x,4,z);m.heading=h;m.root.rotation.set(0,h,0,'YXZ');m.state='asleep';m.parked=false;m.quiet=true;m.root.updateMatrixWorld(true);m._feetF=-1;if(m.trailer){m.tow=null;m.align();}};
    for(let j=0;j<F.length;j++)if(![c,d,tr].includes(F[j]))pos(F[j],17+(j%6)*7,-38+Math.floor(j/6)*17);
    pos(c,-19,0);pos(d,-5,-6);pos(tr,-10,13);d.receive(50,.27,3);
    await next();await next();
    if(arg==='reset')return {probe:window.snap};
    window.snap.phase=arg;
    const init=tr.root.position.clone();
    let i=0;
    async function advance(n){
     const by={};
     for(let j=0;j<n;j++){
       const q=l.jobs.get(c);
       if(!q)break;
       const a=by[q.phase]??={count:0,step:0,drift:0,high:0};
       const orig=tr.root.position.clone();
       const beforeY=d.root.position.y;
       if(j%48===0)await next();
       if(arg==='contact')settle(F,500+(++i)/60,1/60);
       const change=Math.hypot(tr.root.position.x-orig.x,tr.root.position.z-orig.z);
       a.step=Math.max(a.step,change);if(change>1e-5)a.count++;
       a.drift=Math.max(a.drift,Math.hypot(tr.root.position.x-init.x,tr.root.position.z-init.z));
       if(change>1e-5)a.high=Math.max(a.high,beforeY-4);
       l.update(1/60);
       if(q.phase==='hold'&&q.deck<0)break;
     }
     return by;
    }
    const started=l.start(c,d),pickup=await advance(1800),placed=l.place(c,tr),land=await advance(1900);
    await next();await next();return {loaded:d.carrier===tr,probe:window.snap};""",variant)
    outputs.append(rows)
    print(valley,variant,rows.get('loaded'),rows['probe']['uploads'],rows['probe']['errors'][:1],flush=True)
    Path('../uniform-trace.json').write_text(json.dumps(outputs,indent=1))
    assert not rows['probe']['errors'] and rows.get('loaded',True)
    assert not errors,errors[:2]
 finally:
  print('errors',errors[:5],flush=True)
  b.close()
  server.shutdown()
