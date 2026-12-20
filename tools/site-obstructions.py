from playwright.sync_api import sync_playwright
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from threading import Thread
import sys
# python tools/rig-browser.py . [face] [loaded] from the repo root.
# A controlled bare yard keeps parked props out of the precision test.
# Run local source to include real contacts, steering, suspension and jobs.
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
with sync_playwright() as p:
 b=p.chromium.launch(channel='chromium',headless=True,args=['--enable-webgl','--ignore-gpu-blocklist','--enable-gpu','--use-angle=d3d11','--autoplay-policy=no-user-gesture-required','--enable-precise-memory-info'])
 errors=[]
 ctx=b.new_context(viewport={'width':1152,'height':720},device_scale_factor=1)
 page=ctx.new_page()
 page.on('pageerror',lambda e:errors.append(str(e)[:300]))
 page.on('console',lambda m:errors.append(m.text[:400]) if m.type=='error' else None)
 def load(valley,flags='&seed=949988338'):
  page.goto(base+'index.html?skip=1&season=winter'+flags+('&preserve=1&grow=1&haulers=1&depot=1' if valley else ''),wait_until='domcontentloaded')
  if not valley:page.locator('#pickSandbox').click(timeout=30000)
  page.wait_for_function('window.excavate?.fleet?.length > 0',timeout=50000)
  try:page.locator('#bill-ask .no').click(timeout=5500)
  except Exception:pass
  page.wait_for_timeout(280)
 def js(code,arg=None):return page.evaluate('async arg=>{const e=excavate,s=e.sand,p=e.preserve,F=e.fleet;'+code+'}',arg)
 try:
  load(True)
  print("survey",js("""
    const {workObstruction}=await import('./src/framework/obstruction.js');
    const {obstacleDiscs}=await import('./src/contact.js');
    const origin={x:-145,z:-130},target={x:145,z:-130};
    const obs=F.surveyProps(origin,target,28);
    const truck=F.find(m=>m.kind==='pickup');
    const local=obstacleDiscs(truck),d=obstacleDiscs(truck,[],null,origin,target,28);
    const trees=p.flora.kinds.pine.items,rocks=p.flora.kinds.boulder.items;
    const first=it=>{const k=it.alive.findIndex(v=>v);return {x:it.x[k],z:it.z[k]};};
    const at=first(trees),bt=first(rocks);
    const tree=obs.find(o=>o.tree)||F.surveyProps(at,at,2).find(o=>o.tree);
    const rock=F.surveyProps(bt,bt,2).find(o=>!o.tree);
    console.log('test lane',at,bt,obs.length,d.length,local.length);
    if(!tree||!rock||d.length<=local.length)throw Error('missing route obstacles '+JSON.stringify([at,bt,obs.length,local.length,d.length,!!tree,!!rock]));
    for(const o of [tree,rock]){
      const pts=[{x:o.x-4,z:o.z},{x:o.x,z:o.z},{x:o.x+4,z:o.z}];
      if(!workObstruction(F,pts,.4))throw Error('remote obstacle missing');
    }
    // Confirm that a tree well behind the cab is still part of live contact.
    const m=F.find(m=>m.transport),a=m.root.position.clone(),h=m.heading;
    m.root.position.set(tree.x,4,tree.z+16);m.heading=0;m.tow=null;m.align();
    const near=[];p.fell.obstacles(near);
    const seen=near.includes(tree)||p.fell.near.some(o=>o===tree);
    if(!seen)throw Error('tail missed tree');
    return [obs.length,local.length/3,d.length/3,seen];
  """),flush=True)
  load(True)
  result=js("""
    const {settle}=await import('./src/contact.js');
    const {startLeg,advanceLeg}=await import('./src/dispatch.js');
    const {holdText}=await import('./src/framework/obstruction.js');
    const j=e.road,m=F.find(m=>m.kind==='pickup');
    const tree={kind:'tree',tree:true,fixed:true,prop:true,root:{position:{x:-12,z:0}},heading:0,
      w:[-12,0,.65],radius:.65,ext:1};
    F.obstacles=a=>a.push(tree);F.surveyProps=()=>[tree];
    const pts=[{x:-12,z:-4},{x:-12,z:4}];
    if(j.start(pts))throw Error('accepted road through tree');
    const refused=j.last;
    if(!refused.includes('Tree'))throw Error('wrong refusal '+refused);
    m.stopNow();m.state='ready';m.parked=false;
    m.root.position.set(-12,3.5,-7);m.heading=0;
    const leg=startLeg(j,m,[{d:14,k:0,x:-12,z:7,h:0}],{x:-12,z:7,h:0},'survey');
    if(!leg)throw Error('no leg');
    let msg='',t=0,r;
    for(;t<660;t++){
      F.mind.beginFrame();settle(F,500+t/60,1/60);
      r=advanceLeg(j,m,leg,1/60,t/60);
      F.mind.scheduled=false;
      if(r==='held')msg=leg.hold;
      if(r==='repair')break;
    }
    if(!msg.includes('Tree')||r!=='repair')throw Error(JSON.stringify([msg,r,leg.stuck,m.root.position,holdText(m)]));
    return [refused,msg,r,t,m.root.position.z];
  """)
  print("blocked",result,flush=True)
  assert not errors,errors
 finally:
  print("errors",errors[:3])
  b.close();server.shutdown()
