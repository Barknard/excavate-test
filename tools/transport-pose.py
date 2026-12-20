from pathlib import Path
from playwright.sync_api import sync_playwright
import sys
root=Path.cwd().parent
base='local'
if base=='local':
 from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
 from threading import Thread
 class Handler(SimpleHTTPRequestHandler):
  def log_message(self,*a):pass
 ThreadingHTTPServer.request_queue_size=120
 server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
 Thread(target=server.serve_forever,daemon=True).start()
 base='http://127.0.0.1:'+str(server.server_port)+'/'
with sync_playwright() as p:
 b=p.chromium.launch(channel='chromium',headless=True,args=['--enable-webgl','--ignore-gpu-blocklist','--enable-gpu','--use-angle=d3d11'])
 page=b.new_page(viewport={'width':1152,'height':768},has_touch=True)
 errors=[]
 page.on('pageerror',lambda e:errors.append(e.stack[:600]))
 page.on('console',lambda e:errors.append(e.text[:500]) if e.type=='error' else None)
 try:
  page.goto(base+'index.html?preserve=1&skip=1&grow=1&season=summer&seed=123&depot=1&haulers=1',wait_until="domcontentloaded",timeout=80000)
  page.wait_for_function("!!window.excavate?.fleet?.mind",timeout=45000)
  page.locator('#bill-ask .no').tap(timeout=18000)
  page.wait_for_timeout(1800)
  page.evaluate("()=>{window.rigs=excavate.fleet.filter(m=>m.transport);excavate.cam.follow=null}")
  page.evaluate("""async()=>{
    // Independent pre-extraction reference, retained after the cutover.
    const {followHitch}=await import('./src/transport.js');
    function advanceChassis(x,z,h,d,turn,pin){
      const mid=h+.5*turn,heading=h+turn;
      return {x:x+Math.sin(h)*pin+Math.sin(mid)*d-Math.sin(heading)*pin,
        z:z+Math.cos(h)*pin+Math.cos(mid)*d-Math.cos(heading)*pin,heading};
    }
    const hitchAtPose=(prev,x,z,h,spec)=>followHitch(prev,{
      x:x+spec.pin*Math.sin(h),z:z+spec.pin*Math.cos(h)},h,spec.bogie);
    window.shadow=[];
    for(const m of rigs){
      const v={kind:m.kind,error:0,pin:0,samples:0,idleDrift:0,pitch:0,turn:0,back:0,forward:0,loaded:0};
      shadow.push(v);
      const align=m.align,move=m.moveBy;
      m.moveBy=function(...args){
        const {x,z}=m.root.position,h=m.heading;
        const result=move.apply(m,args);
        if(result){
          const expected=advanceChassis(x,z,h,m.axleTravel,m.turn,m.spec.pivot);
          v.error=Math.max(v.error,Math.hypot(expected.x-m.root.position.x,expected.z-m.root.position.z),
                   Math.abs(Math.sin(expected.heading-m.heading)));
          v.turn+=Math.abs(m.turn);
          if(m.axleTravel<0)v.back-=m.axleTravel;
          else v.forward+=m.axleTravel;
          if(m.transport.riders.length===3)v.loaded++;
        }
        return result;
      };
      m.align=function(...args){
        const {x,z}=m.root.position,old=m.tow;
        const q=hitchAtPose(old,x,z,m.heading,m.spec.motion);
        const result=align.apply(m,args);
        const a=m.tow;
        v.pin=Math.max(v.pin,Math.abs(a.heading-q.heading),Math.hypot(a.x-q.x,a.z-q.z),Math.hypot(a.px-q.px,a.pz-q.pz));
        if(old&&q.px===old.px&&q.pz===old.pz&&old!==a)v.idleDrift=Math.max(v.idleDrift,Math.abs(a.travel));
        v.samples++;v.pitch=Math.max(v.pitch,Math.abs(m.pitch||0));
        return result;
      };
    }
  }""")
  page.evaluate('''async()=>{
    window.traces=[];
    const f=excavate.fleet, mind=f.mind, prev=mind.approach;
    const {obstacleDiscs}=await import('./src/contact.js');
    mind.approach=function*(m,g,blocked){
     const trace={kind:m.kind,from:m.root.position.toArray(),to:g.toArray(),r:mind.profile(m).size.box.hx,blocked:blocked?.slice()};
     const obs=obstacleDiscs(m);let nearest=100;
     for(let i=0;i<obs.length;i+=3)nearest=Math.min(nearest,Math.hypot(m.root.position.x-obs[i],m.root.position.z-obs[i+1])-obs[i+2]-trace.r);
     trace.clearance=nearest;
     traces.push(trace);
     const path=yield*prev.call(mind,m,g,blocked);
     trace.n=path?.length??0;
     return path;
    }
  }''')
  for kind,workers in [('cabover',['excavator','loader','skidsteer']),('longnose',['bulldozer','roller','trencher'])]:
   if not page.locator('.m-'+kind).first.is_visible():
    page.locator('#showFleet').tap()
    page.locator('#tools select').select_option('Haul')
   page.locator('.m-'+kind).first.tap(timeout=12000)
   page.wait_for_selector('#hauler:visible',timeout=7000)
   assert page.evaluate("!excavate.cam.follow")
   if not page.locator('#hauler .load').is_visible():page.locator('#showDeck').tap()
   page.locator('#hauler .load').tap()
   for name in workers:
    page.locator('#hauler [data-kind="'+name+'"]').first.tap(timeout=5500)
   print(kind,page.locator('#hauler').inner_text(),flush=True)
  if page.locator('#hauler .focus').is_visible():page.locator('#hauler .focus').tap()
  page.wait_for_timeout(1450)
  page.screenshot(path=str(root/'ramp-open-shadow23.png'))
  print('loading',page.evaluate("""()=>{
    for(let i=0;i<18500 && rigs.some(h=>h.transport.locked);i++){
      for(const h of rigs)h.update(1/60,i/60+30);
    }
    return rigs.map(h=>[h.transport.message,h.transport.riders.map(m=>m.kind),h.transport.task && ((q)=>[q.m.kind,q.phase,q.m.root.position.toArray(),q.m.heading,q.speed,q.profile.drive,q.path?.length,q.path?.[0]?.x,q.path?.[0]?.z,q.wait,q.tries,q.d])(h.transport.task),h.lights,h.vlights.on,h.transport.weight])
  }"""),flush=True)
  page.wait_for_timeout(600)
  page.screenshot(path=str(root/'three-secured-shadow23.png'))
  print('paths',page.evaluate("traces"),flush=True)
  assert page.evaluate("rigs.every(h=>h.transport.riders.length===3 && h.vlights.on && !h.transport.locked)")
  print('driving',page.evaluate("""()=>{
   window.passengers=rigs.flatMap(h=>h.transport.riders);
   for(const [i,h] of rigs.entries()){
     h.goal=h.transport.point(h.transport.tail+7,i?-.65:.65);
     h.goTo(h.goal,{backIn:true});
   }
   for(let i=0;i<6000 && rigs.some(h=>!h.transport.stopped);i++){
      excavate.fleet.mind.beginFrame();
      for(const h of rigs)h.update(1/60,i/60+400);
   }
   return rigs.map(h=>{const q=h.transport.point(h.transport.tail);h.miss=Math.hypot(q.x-h.goal.x,q.z-h.goal.z);
     return [h.kind,h.miss,h.transport.stopped,h.heading-h.towAngle,h.state,h.blocker?.kind,h.backMessage]})
  }"""),flush=True)
  page.wait_for_timeout(650)
  page.screenshot(path=str(root/'loaded-back-shadow23.png'))
  assert page.evaluate("rigs.every(h=>h.miss<.15 && h.transport.stopped && h.transport.riders.length===3)")
  for kind in ['cabover','longnose']:
   if not page.locator('.m-'+kind).first.is_visible():
    page.locator('#showFleet').tap()
    page.locator('#tools select').select_option('Haul')
   page.locator('.m-'+kind).first.tap()
   if not page.locator('#hauler .unload').is_visible():page.locator('#showDeck').tap()
   page.locator('#hauler .unload').tap(timeout=4000)
  print('unloading',page.evaluate("""()=>{
    for(let i=0;i<5200&&rigs.some(h=>h.transport.locked);i++)for(const h of rigs)h.update(1/60,i/60+500);
    return [rigs.map(h=>[h.transport.message,h.transport.riders.length]),passengers.map(m=>[m.kind,m.state,m.parked,m.assignedTo?.kind]),excavate.fleet.mind.lanes.size]
  }"""),flush=True)
  assert page.evaluate("passengers.every(m=>!m.parked && !m.assignedTo && !m.carrier && m.goTo(m.root.position.clone().addScalar(.7)))")
  print('workers accept new orders',flush=True)
  results=page.evaluate("shadow")
  print('pose',results,flush=True)
  for v in results:
   assert v['samples']>100 and v['error']<1e-9 and v['pin']<1e-9 and v['loaded']>100 and v['idleDrift']<1e-12
   assert v['back']>5 and v['turn']>.05
  page.wait_for_timeout(1200)
 finally:
  print('errors',errors[:4],flush=True)
  page.screenshot(path=str(root/'arrival-shadow23.png'))
  b.close()
 assert not errors
