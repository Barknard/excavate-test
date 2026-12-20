from playwright.sync_api import sync_playwright
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from threading import Thread
import sys
# python tools/hitch-browser.py . from the repo root.
# Measure trailer extremities at every permitted bend and drive both ways.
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
   checks=js("""const rigs=F.filter(m=>m.trailer),all=F.slice(),rows=[];
    const {settle}=await import('./src/contact.js');
    const {Vector3}=await import('three');
    s.h.fill(4);s.rock?.fill(0);s.w.fill(0);s.under.fill(2);s.mat.fill(2);s.pack.fill(190);s.m.fill(.12);
    F.obstacles=null;F._props=null;if(s.ground)s.ground.obstacleAt=()=>0;
    let tick=0;
    const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
    for(const m of rigs){
      F.splice(0,F.length,m);
      const left=m.exhaustLeft,right=m.exhaustTip;
      const rear=m.spec.short?.58:.53;
      if(!left || !right || left.parent!==m.model || right.parent!==m.model ||
         Math.abs(right.position.z-rear)>.05 || Math.abs(left.position.z-rear)>.05 ||
         Math.abs(left.position.x+right.position.x)>.001 || right.position.x<1 ||
         right.position.x+.095>m.halfSize.x || right.position.y<2.8)throw Error('Bad mounts '+m.spec.label);
      // Bound the actual trailer meshes at every pitch and yaw within
      // suspension and hitch limits. Max a*cos(t)+b*sin(t) over [-k,k].
      function peak(a,b,k){
        const t=Math.min(k,Math.max(-k,Math.atan2(b,a)));
        return a*Math.cos(t)+b*Math.sin(t);
      }
      const deck=m.deck,v=new Vector3();
      deck.updateWorldMatrix(true,true);
      const inv=deck.matrixWorld.clone().invert();
      let nose=-Infinity;
      deck.traverseVisible(obj=>{
        if(!obj.isMesh)return;
        const pos=obj.geometry.attributes.position,T=inv.clone().multiply(obj.matrixWorld);
        for(let i=0;i<pos.count;i++){
          v.fromBufferAttribute(pos,i).applyMatrix4(T);
          const forward=peak(peak(v.z,v.y,.29),v.x,89*Math.PI/180);
          nose=Math.max(nose,deck.position.z+forward);
        }
      });
      const clearance=right.position.z-.096-nose;
      if(!(clearance>.05))throw Error(m.spec.label+' forward gap '+clearance);
      let picked=0,minTurn=Infinity;
      for(const side of [-1,1]){
        m.stopNow();m.forces=null;m.quiet=false;m.parked=false;m.grip=m.slow=1;m.t=m.idle=m.blockT=0;m.state='ready';
        m.heading=0;m.root.position.set(0,4,0);m.root.rotation.set(0,0,0,'YXZ');m.tow=null;m.align();
        let high=0,rev=0;
        for(const dir of [1,-1]){
          for(let j=0;j<2400;j++){
            m.dt=1/60;settle(F,200+(++tick)/60,m.dt);
            const d=dir*.04;
            m.moveBy(d,side*d/m.spec.turnR,{hand:true},dir<0);
            m.root.rotation.y=m.heading;m.align(m.dt);
            const bend=Math.abs(wrap(m.heading-m.towAngle));
            if(dir===1){high=Math.max(high,bend);if(bend>1.49)break;}
            else {rev+=Math.abs(m.axleTravel);if(bend<.1)break;}
          }
          const smoke=[],particles=m.particles;
          m.particles={exhaust(p,n){smoke.push([p.clone(),n]);}};
          m.puff(8,.32);m.puff(1,.18);m.puff(1,.18);m.particles=particles;
          for(const nozzle of [left,right]){
            const pt=nozzle.getWorldPosition(new Vector3());
            const count=smoke.reduce((n,[p,k])=>n+(pt.distanceTo(p)<1e-6?k:0),0);
            if(count!==5)throw Error('Emitter drift or particle count changed');
          }
          picked++;
        }
        minTurn=Math.min(minTurn,high);if(high<1.48 || rev<2 || Math.abs(wrap(m.heading-m.towAngle))>.15)throw Error('Turn not exercised '+m.spec.label+' '+high+' '+rev);
      }
      rows.push([m.spec.label,+clearance.toFixed(3),picked,+(minTurn*180/Math.PI).toFixed(2)]);
    }
    F.splice(0,F.length,...all);return rows;""")
   print(valley,checks,flush=True)
   assert len(checks)==4 and not errors
 finally:
  print('errors',errors[:5],flush=True)
  b.close()
  server.shutdown()
