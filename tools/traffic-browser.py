from playwright.sync_api import sync_playwright
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from threading import Thread
import sys
# python tools/traffic-browser.py . [yard|flat|offscreen|yield|cross|aim|parking] from the repo root.
# Yard preserves the depot. Other tests isolate traffic, aiming or distance.
# Run local source to include real contacts, steering, suspension and jobs.
if len(sys.argv)==1:sys.argv.append('.')
suite=sys.argv[2] if len(sys.argv)>2 else 'yard'
assert suite in ('yard','flat','offscreen','yield','cross','aim','parking')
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

  for valley in ([True] if suite=='offscreen' else [False,True]):
   load(valley)
   if suite=='yield':
    rows=js("""const {askAside,feet,overlapAt,settle}=await import('./src/contact.js');
    const roster=Array.from(F),q=roster.find(m=>m.kind==='pickup'),rows=[];
    s.h.fill(4);s.w.fill(0);s.rock?.fill(0);s.mat.fill(2);s.under.fill(2);s.pack.fill(190);s.m.fill(.12);
    F.obstacles=null;F._props=null;if(s.ground)s.ground.obstacleAt=()=>0;
    function place(m,x,z,h){
      m.stopNow?.();m.state='ready';m.parked=m.quiet=m.parkWanted=false;m.t=m.idle=m.blockT=m.kt=m.kb=m.kf=0;
      m.esc=m.giveWay=m._asideFrom=m._waitingOn=m._asideFor=m.napAfter=null;
      m.heading=h;m.root.position.set(x,4,z);m.root.rotation.set(0,h,0,'YXZ');m.root.updateMatrixWorld(true);m._feetF=-1;
      if(m.trailer){m.tow=null;m.align();}
    }
    for(const o of roster){
      if(o.kind==='crane')continue;
      const a=o===q?roster.find(m=>m.kind==='roller'):q;
      F.splice(0,F.length,a,o);F.mind.routes.clear();
      place(o,0,0,Math.PI/2);place(a,0,-13,0);
      const n=rows.length;
      let t=0,maxContact=0;
      a.goTo({x:0,z:0});
      for(;t<3200;t++){
        const now=100+n*60+t/60;
        F.mind.beginFrame(2.4);a.update(1/60,now);o.update(1/60,now);F.mind.scheduled=false;
        const p=a.root.position;maxContact=Math.max(maxContact,overlapAt(a,p.x,p.z,a.heading));
        if(t>4&&!a.steps?.length&&!a.orders.length&&!a.target&&!a.drive&&!o.makingWay?.())break;
      }
      const err=Math.hypot(a.root.position.x,a.root.position.z),b=o.root.position;
      rows.push([o.spec?.label||o.kind,o._asideFor===a,+b.x.toFixed(2),+b.z.toFixed(2),+err.toFixed(2),+maxContact.toFixed(3),Math.round(t/60),o.state]);
    }
    F.splice(0,F.length,...roster);return rows;""")
    print(valley,len(rows),sum(1 for r in rows if r[1] and r[4]<.7 and r[5]<.01),flush=True)
    for r in rows:print(*r,flush=True)
    assert not errors
    assert len(rows)>=24 and all(q[1] and q[4]<.7 and q[5]<.01 for q in rows)
    continue
   if suite=='cross':
    result=js("""const {overlapAt}=await import('./src/contact.js');
    const roster=Array.from(F),rigs=roster.filter(m=>m.trailer),rows=[];
    s.h.fill(4);s.w.fill(0);s.rock?.fill(0);s.mat.fill(2);s.under.fill(2);s.pack.fill(190);s.m.fill(.12);
    F.obstacles=null;F._props=null;if(s.ground)s.ground.obstacleAt=()=>0;
    const reset=(m,x,z,h)=>{
      m.stopNow?.();m.state='ready';m.parked=m.quiet=m.parkWanted=false;m.t=m.idle=m.blockT=m.kt=m.kb=m.kf=0;
      m.esc=m.giveWay=m._asideFrom=m._waitingOn=m._asideFor=m.napAfter=null;
      m.heading=h;m.root.position.set(x,4,z);m.root.rotation.set(0,h,0,'YXZ');m.root.updateMatrixWorld(true);m._feetF=-1;
      if(m.trailer){m.tow=null;m.align();}
    };
    for(const head of [false,true])for(const [a,b] of [[rigs[0],rigs[1]],[rigs[2],rigs[3]],[rigs[0],roster.find(m=>m.kind==='roller')],[roster.find(m=>m.kind==='pickup'),rigs[3]]]){
      F.splice(0,F.length,a,b);F.mind.routes.clear();
      const left=head?{x:0,z:-28}:{x:28,z:0},right={x:0,z:28};
      reset(a,0,-25,0);reset(b,head?0:-25,head?25:0,head?Math.PI:Math.PI/2);
      a.goTo(right);b.goTo(left);
      let max=0,t=0;const n=rows.length;
      for(;t<6200;t++){
        const now=100+n*120+t/60;
        F.mind.beginFrame(2.4);a.update(1/60,now);b.update(1/60,now);F.mind.scheduled=false;
        const p=a.root.position;max=Math.max(max,overlapAt(a,p.x,p.z,a.heading));
        if(t>5&&F.every(m=>!m.steps.length&&!m.orders.length&&!m.target&&!m.drive))break;
      }
      const dist=(m,g)=>+Math.hypot(m.root.position.x-g.x,m.root.position.z-g.z).toFixed(2);
      rows.push([head?'opposed':'cross',a.kind,b.kind,dist(a,right),dist(b,left),+max.toFixed(3),Math.round(t/60)]);
    }
    F.splice(0,F.length,...roster);return rows;""")
    for r in result:print(valley,*r,flush=True)
    assert not errors
    assert len(result)==8 and all(max(r[3],r[4])<.6 and r[5]<.01 for r in result)
    continue
   cases=js("""const {tapJob}=await import('./src/jobring.js'),{overlapAt}=await import('./src/contact.js');
   const rows=[],fleet=Array.from(F),starts=fleet.map(m=>({pos:m.root.position.clone(),h:m.heading}));
   const trucks=fleet.filter(m=>m.kind==='dumptruck');
   const run=(m,X,Z,job,tag,reset)=>{
     F.mind.routes.clear();
     m.stopNow();m.parked=false;m.quiet=false;m.state='ready';m.t=m.idle=m.blockT=m.kt=m.kb=m.kf=0;m.esc=m.giveWay=null;m.slow=m.grip=1;m.tilt=0;m.forces=null;
     m.heading=reset.h;m.root.position.copy(reset.pos);m.root.rotation.set(0,m.heading,0,'YXZ');m.root.updateMatrixWorld(true);
     if(m.trailer){m.tow=null;m.align();}
     const a=m.root.position,d=Math.hypot(a.x-X,a.z-Z);
     const goal=a.clone().set(X,s.heightAt(X,Z),Z),r={tag,name:m.spec.label||m.kind,job,x:X,z:Z,d};
     if(job==='dump' && !m.load)m.receive(m.capacity*.61,.15,2);
     r.load=m.load;
     const long=job==='move' && p && p.trip(m,goal,{});
     const ok=job==='aim'?m.goTo(goal,{face:tag}):long||tapJob(m,job,goal,{sand:s,fleet:F});r.long=!!long;
     let yaw=0,zig=0,first=-1,at=0,t=0,wait=0,dir=0,rev=0,fw=0,changes=0,err=999,hit=0,spent=0,tools=0,stopped=false,trace=[],traffic=new Set([m]);
     if(!ok)throw Error('no order');
     for(;t<8400;t++){
       const x=a.x,z=a.z,h=m.heading;
       F.mind.beginFrame(2.4);
       if(p)p.moveFleet(1/60);
       for(const o of fleet)if(o===m || (F.includes(o)&&(o.giveWay||o.steps?.length||o.drive||o.state==='waking'))){o.update(1/60,100+rows.length*150+t/60);traffic.add(o);}
       F.mind.scheduled=false;
       const q=Math.hypot(a.x-x,a.z-z),way=(a.x-x)*Math.sin(h)+(a.z-z)*Math.cos(h)<0?-1:1;
       if(q>.00001){
         if(first<0)first=t;
         const dh=Math.sin(m.heading-h);
         if(Math.abs(dh)>.00012){if(yaw&&yaw*dh<0)zig++;yaw=Math.sign(dh);}
         if(dir && way!==dir)changes++;
         if(way<0)rev+=q;else fw+=q;dir=way;
       }else wait++;
       if(t%180===0)trace.push([m.steps?.[0]?.route?.found,m.steps?.[0]?.routeTries,m.steps?.[0]?.search?1:0,Math.round(a.x),Math.round(a.z),m.steps?.[0]?.leg?'leg':m.steps?.[0]?.route?'local':m.state,m.blocker?.kind]);
       if(m.blockT>.01)hit++;
       if(job==='dump' && m.tilt>.001){tools++;err=m.rearError({x:X,z:Z,reach:m.spec.tipReach??2.75});break;}
       if(t>5 && !m.steps?.length && !m.target && !m.orders.length && !m.drive && !F.travel?.driving(m)){stopped=true;break;}
     }
     if(job==='move')err=Math.hypot(a.x-X,a.z-Z);
     if(job==='aim' && !m.trailer){r.cab=Math.hypot(a.x-X,a.z-Z);err=Math.max(r.cab/.6,Math.abs(Math.atan2(Math.sin(m.heading-tag),Math.cos(m.heading-tag)))/.25);}else if(job==='aim'){
       
       const reach=m.trailer.tail-m.spec.pivot;
       r.tail=m.rearError({x:X-reach*Math.sin(tag),z:Z-reach*Math.cos(tag),reach});
       r.cab=Math.hypot(a.x-X,a.z-Z);
       err=Math.max(r.tail/.35,r.cab/.42,Math.abs(Math.sin(m.towAngle-m.heading))/.1);
     }
     const row={...r,first:first/60,zig,err,fw,rev,changes,hit:hit/60,idle:wait/60,time:t/60,ok:err<(job==='aim'?1:job==='dump'?.6:1.65),stopped,trace,blocked:m.caution};
     rows.push(JSON.parse(JSON.stringify(row,(k,v)=>typeof v==='number'?+v.toFixed(2):v)));
     for(const o of traffic){
       F.travel?.stop(o);o.stopNow?.();o.quiet=false;o.state='ready';o.parked=false;
       const b=starts[fleet.indexOf(o)];o.root.position.copy(b.pos);o.heading=b.h;o.root.rotation.set(0,o.heading,0,'YXZ');o.root.updateMatrixWorld(true);o._asideFor=o._waitingOn=o._asideFrom=o.napAfter=null;o._feetF=-1;o._wc=null;
       if(o.trailer){o.tow=null;o.align();}
     }
   };
   const yard=arg==='yard';
   if(arg==='offscreen'){
     e.cam.follow=null;e.cam.span=10;e.cam.target.set(-45,4,-47);
     e.camera.position.set(-60,40,-60);e.camera.lookAt(e.cam.target);e.camera.updateMatrixWorld();
     for(const m of fleet.filter(m=>m.trailer)){
       const b=starts[fleet.indexOf(m)],sign=Math.sign(-b.pos.z);
       for(const [x,z] of [[0,sign*49],[22,sign*44]])run(m,x,z,'move','offscreen',b);
     }
     return rows;
   }
   if(yard){
     for(const m of fleet.filter(m=>['dumptruck','cabover','longnose','loader','pickup','bulldozer','trencher','roller','mobilecrane','grader','skidsteer'].includes(m.kind))){
       const b=starts[fleet.indexOf(m)];
       for(const [x,z] of [[-14,13],[16,-17],[0,24]]){
         if(Math.hypot(x-b.pos.x,z-b.pos.z)<5)continue;
         run(m,x,z,'move','yard',b);
         if(m.kind==='dumptruck')run(m,x,z,'dump','yard',b);
       }
     }
     return rows;
   }
   s.h.fill(4);s.w.fill(0);s.rock?.fill(0);s.mat.fill(2);s.under.fill(2);s.pack.fill(190);s.m.fill(.12);
   F.obstacles=null;F._props=null;if(s.ground)s.ground.obstacleAt=()=>0;
   for(const m of arg==='parking'?fleet.filter(m=>m.trailer||m.kind==='pickup'||m.kind==='dumptruck'):arg==='aim'?fleet.filter(m=>m.trailer):trucks){
     F.splice(0,F.length,m);
     if(arg==='parking'){
       for(const [x,z,face] of [[3,0,0],[-3,0,0],[2,1,0],[4,-1,0],[.85,0,0],[1.25,.15,0],[2,.25,.13],[3,0,.26],[3,1,-.18]])
         run(m,x,z,'aim',face,{h:0,pos:m.root.position.clone().set(0,4,0)});
       continue;
     }
     if(arg==='aim'){
       for(const [x,z,face] of [[0,18,0],[8,32,0],[14,28,.62],[0,-14,0],[-8,-16,0]])
         run(m,x,z,'aim',face,{h:0,pos:m.root.position.clone().set(0,4,0)});
       continue;
     }
     for(const [x,z] of [[0,18],[9,21],[18,3],[8,-24],[0,-30],[0,-5],[0,-14],[-20,-5]])run(m,x,z,'dump','flat',{h:0,pos:m.root.position.clone().set(0,4,0)});
   }
   F.splice(0,F.length,...fleet);return rows;""",suite)
   for n,q in enumerate(cases):print(n,q['name'],q['job'],q['x'],q['z'],q['ok'],q['fw'],q['rev'],q['changes'],q['time'],q['zig'],q['first'],flush=True)
   print(valley,'passed',sum(q['ok'] for q in cases),'/',len(cases),flush=True)
   assert not errors,errors[:2]
   assert len(cases)==dict(flat=32,yard=54,offscreen=8,aim=20,parking=63)[suite]
   if suite=='parking':assert all(r['stopped'] and r['changes']<=1 for r in cases)
   assert all(r['ok'] for r in cases),[r for r in cases if not r['ok']]
   if suite=='yard':
    assert all(r['changes']<=4 for r in cases),[(r['name'],r['changes']) for r in cases if r['changes']>4]
   if suite=='flat':
    assert all(r['rev']<.01 and r['changes']==0 for r in cases if r['z']>0)
   if suite=='offscreen':
    assert all(r['changes']<=2 and r['fw']+r['rev']<1.65*r['d'] for r in cases)
 finally:
  print('errors',errors[:5],flush=True)
  b.close()
  server.shutdown()
