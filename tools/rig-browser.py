from playwright.sync_api import sync_playwright
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from threading import Thread
import sys,json,subprocess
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
 failures=[]
 ctx=b.new_context(viewport={'width':1152,'height':720},device_scale_factor=1)
 page=ctx.new_page()
 page.on('pageerror',lambda e:errors.append(str(e)[:300]))
 page.on('console',lambda m:errors.append(m.text[:400]) if m.type=='error' else None)
 if 'reference' in sys.argv:
  for path in ['src/rig.js','src/machines/machine.js','src/machines/semi.js','src/nav.js']:
   data=subprocess.check_output(['git','show','d433524:'+path])
   page.route('**/'+path+'*',lambda route,request,body=data:route.fulfill(status=200,body=body,content_type='application/javascript'))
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
   flags='&seed=123'
   if 'chips' in sys.argv:flags+='&chips=1'
   if 'forge' in sys.argv:flags+='&forge=1'
   load(valley,flags)
   page.set_default_timeout(115000)
   if 'operators' in sys.argv:
    options=dict(suites=sys.argv[sys.argv.index('operators')+1].split(','))
    if '--ref' in sys.argv:
     options['refs']=json.loads(Path(sys.argv[sys.argv.index('--ref')+1]).read_text('utf8'))
    checker='point-checks.js' if 'position' in options['suites'] else 'operator-checks.js'
    cases=js("return ("+Path(__file__).with_name(checker).read_text('utf8')+")(e,arg)",options)
    if '--out' in sys.argv:
     suffix='-preserve.json' if valley else '-sandbox.json'
     Path(sys.argv[sys.argv.index('--out')+1]+suffix).write_text(json.dumps(cases,indent=2),'utf8')
    print(valley,len(cases),'failed',sum(not q['ok'] for q in cases),[q['id'] for q in cases if not q['ok']][:30],flush=True)
    assert cases and not errors,errors
    failures.extend(q['id'] for q in cases if not q['ok'])
    if '--both' not in sys.argv:assert not failures,failures
    continue
   cases=js("""const rigs=F.filter(m=>m.trailer),all=F.slice(),rows=[];
    const {feet,overlapAt}=await import('./src/contact.js');
    const {planRoute}=await import('./src/nav.js');
    const wrap=x=>Math.atan2(Math.sin(x),Math.cos(x)),rnd=x=>Math.round(x*1000)/1000;
    s.h.fill(4);s.rock?.fill(0);s.w.fill(0);s.under.fill(2);s.mat.fill(2);s.pack.fill(190);s.m.fill(.12);
    F.obstacles=null;F._props=null; if(s.ground){s.ground.obstacleAt=()=>0;}
    let frames=80000;
    const start=(m,x,z,bend)=>{
      m.stopNow();m.forces=null;m.quiet=false;m.state='ready';m.parked=false;m.t=m.idle=0;m.blockT=0;m.esc=null;m.giveWay=null;m.slow=m.grip=1;
      m.root.position.set(x,4,z);m.heading=bend;m.root.rotation.set(0,bend,0,'YXZ');m.tow=null;m.align();
      m.tow.heading=m.towAngle=0;m.align();
    };
    const test=(team,side,dist,bend,profile)=>{
      F.splice(0,F.length,...team);
      const jobs=team.map((m,i)=>{
        const x=(i-(team.length-1)/2)*9;
        start(m,x,10,bend);
        if(arg.loaded&&m.spec.tipper&&m.load<=0)m.receive(m.capacity*.72,.24,2);
        if(arg.loaded&&m.transport&&!m.transport.riders.length){
          const v=all.find(t=>t.kind===(m.kind==='cabover'?'skidsteer':'loader'));
          m.transport.riders.push(v);v.carrier=m;v.deckSlot=1;
        }
        const a=m.trailer.point(m.trailer.tail),target={x:a.x+(profile==='pairs'&&i%2?-side:side),z:a.z-dist};
        const rt=planRoute(m,{rear:{...target,face:arg.aim?0:undefined,reach:m.trailer.tail-m.spec.pivot},tol:.32},{lim:s.bound-1.52});
        return {target,m,plan:!!rt?.found,moves:rt?.length,flips:0,dir:0,peak:0,ms:0,tries:0,lateral:0,rub:0,wobble:0,reverse:0,forward:0,stopped:0};
      });
      for(const j of jobs)j.accept=j.m.goTo(j.target,{backIn:true,face:arg.aim?0:undefined});
      for(let n=0;n<7500;n++){
        F.mind.beginFrame(5);
        let moving=0;frames++;
        for(const j of jobs){
          const m=j.m,x=m.tow.x,z=m.tow.z,h=m.tow.heading;
          m.update(1/60,frames/60);
          if(!j.end){
            if(Math.abs(m.v)>.00001){if(j.dir && j.dir!==Math.sign(m.v))j.flips++;j.dir=Math.sign(m.v);}
            if(Math.abs(m.v)>.00001){
              if(m.v<0)j.reverse+=Math.abs(m.axleTravel);else j.forward+=Math.abs(m.axleTravel);
            }else j.stopped++;
            j.peak=Math.max(j.peak,Math.abs(wrap(m.heading-m.towAngle)));
            j.tries=Math.max(j.tries,m.steps[0]?.routeTries||0);
            const a=h+wrap(m.tow.heading-h)*.5;
            j.lateral+=Math.abs((m.tow.x-x)*Math.cos(a)-(m.tow.z-z)*Math.sin(a));
            if(m.trailer.locked)throw Error('locked');
            if(!m.steps.length&&!m.orders.length&&!m.target||n===7499)j.end=n+1;
            else moving++;
          }
        }
        F.mind.scheduled=false;
        if(!moving)break;
      }
      for(const {m,target,plan,moves,flips,peak,tries,end,lateral,accept,forward,reverse,stopped} of jobs){
        const err=m.rearError({...target,reach:m.trailer.tail-m.spec.pivot}),bendFinal=Math.abs(wrap(m.heading-m.towAngle));
        const ok=(!arg.aim||Math.abs(wrap(m.towAngle))<.09)&&err<.35 && bendFinal<.3 && flips<=3;
        rows.push({map:!!p,name:m.spec.label,profile,side,dist,bend,plan,moves,accept,ok,err:rnd(err),final:rnd(bendFinal),peak:rnd(peak),flips,tries,secs:rnd(end/60),forward:rnd(forward),reverse:rnd(reverse),stopped:rnd(stopped/60),lateral:rnd(lateral),status:m.backMessage});
      }
    };
    for(const m of rigs){
      for(const [side,dist,bend] of [[.65,7,0],[-.65,7,0],[.1,9,0],[.45,16,0],[0,8,0],[3,7,0],[-3,10,.28],[5,7,-.4],[7,4,0],[6,1,0],[-4,5,.75],[0,12,-.92],[9,14,0],[10,18,-.3],[-7,1,.25],[1,2,0],[2,0,.55],[12,2,.1],[10,0,.2],[14,14,.2]])test([m],side,dist,bend,'single');
    }
    for(const t of [[0,8,0],[2,10,.12],[-2,8,-.28]])test(rigs,...t,'pairs');
    // Crossing, occupied at the same instant if neither yields. Test the real
    // controller / contact system rather than handing it a planned route.
    for(const pair of [rigs.filter(m=>m.transport),rigs.filter(m=>m.spec.tipper)]){
      if(pair.length!==2)throw Error('profile count');
      F.splice(0,F.length,...pair);
      const targets=pair.map((m,i)=>{
        const a=i*Math.PI/2,u=Math.sin(a),v=Math.cos(a);
        start(m,27*u,27*v,0);m.heading=a;m.root.rotation.y=a;m.tow=null;m.align();
        const p=m.trailer.point(m.trailer.tail),goal={x:p.x-34*u,z:p.z-34*v,face:a,reach:m.trailer.tail-m.spec.pivot};
        m.goTo(goal,{backIn:true,face:a});return goal;
      });
      let waited=false;
      for(let n=0;n<7800;n++){
        F.mind.beginFrame(5);frames++;
        for(const m of pair){
          m.update(1/60,frames/60);waited||=!!m.steps[0]?.yielding;
          const p=m.root.position;
          if(overlapAt(m,p.x,p.z,m.heading)>.001)throw Error('trailer collision');
        }
        F.mind.scheduled=false;
        if(pair.every(m=>!m.steps.length&&!m.orders.length&&!m.target))break;
      }
      const left=pair.map((m,i)=>m.rearError(targets[i]));
      if(!waited||left.some(d=>d>.35)||pair.some(m=>F.mind.lanes.has(m)))throw Error('crossing '+JSON.stringify({waited,left,lanes:F.mind.lanes.size}));
    }
    F.splice(0,F.length,...all);return rows;""",dict(aim='face' in sys.argv,loaded='loaded' in sys.argv))

   if '--out' in sys.argv:
    with open(sys.argv[sys.argv.index('--out')+1]+('-preserve.json' if valley else '-sandbox.json'),'w',encoding='utf8') as target:
     json.dump(cases,target)
   for name in sorted(set(row['name'] for row in cases)):
    r=[row for row in cases if row['name']==name]
    print(valley,name,len(r),'planned',sum(q['plan'] for q in r),'finished',sum(q['ok'] for q in r),'worst slip',max(q['lateral'] for q in r),'failed offsets',[(q['side'],q['dist']) for q in r if not q['ok']])
   assert not errors,errors
   assert all(row["ok"] for row in cases),[r for r in cases if not r["ok"]]
  assert not failures,failures
 finally:
  print('errors',errors[:5],flush=True)
  b.close()
  server.shutdown()
