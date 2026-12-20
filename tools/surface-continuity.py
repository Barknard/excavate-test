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
  route.fulfill(response=src,body=body)
 page.route('**/src/main.js*',seeded)
 def load(valley,flags='&seed=949988338'):
  page.goto(base+'index.html?skip=1&season='+season+flags+('&preserve=1&grow=1&haulers=1&depot=1' if valley else ''),wait_until='domcontentloaded')
  if not valley:page.locator('#pickSandbox').click(timeout=30000)
  page.wait_for_function('window.excavate?.fleet?.length > 0',timeout=50000)
  try:page.locator('#bill-ask .no').click(timeout=5500)
  except Exception:pass
  page.wait_for_timeout(280)
 def js(code,arg=None):return page.evaluate('async arg=>{const e=excavate,s=e.sand,p=e.preserve,F=e.fleet;'+code+'}',arg)
 try:
  season='summer'
  load(True)
  page.set_viewport_size({'width':1098,'height':1029})
  def measure(label):
   page.wait_for_function("!excavate.terrain.pending.length && !excavate.preserve.win.busy",timeout=60000)
   data=js("""
    const {domain,basin}=await import('./src/chunks.js');
    const compare=(mesh,g)=>{
      const {LX,LZ,CN,NCX,NCZ,CS}=g;
      const K=mesh.store.K,a=mesh.gmat2.array;
      let missed=0,count=0,white=0,height=0;
      for(let j=0;j<LZ;j++)for(let i=0;i<LX;i++){
        const n=CN+1,base=((j/CN|0)*NCX+(i/CN|0))*(n*n+4*n),v=base+(j%CN)*n+i%CN;
        if(mesh.store.H[j*(LX+1)+i]>68)continue;
        const snow=K[j*LX+i]===4;
        if(snow)white++;if(snow!==(a[v*4]>127))missed++;
        const chunk=(j/CN|0)*NCX+(i/CN|0);
        if(mesh.built[chunk]===mesh.store.version[chunk]&&!mesh.store.runoff?.dirty.has(chunk)&&
           Math.abs(mesh.pos.array[3*v+1]-mesh.store.H[j*(LX+1)+i])>.005)height++;
        count++;
      }
      return {missed,count,white,height};
    };
    const slots=e.terrain.slots;
    if(slots.some(sl=>sl.cx<p.win.cx0||sl.cz<p.win.cz0||sl.cx>=p.win.cx0+4||sl.cz>=p.win.cz0+4||!sl.built))throw Error('misplaced detailed grid');
    return [e.checkpoints.status,s.ox,s.oz,e.cam.span,compare(p.far,domain),compare(p.far.core,basin),
      s.mat.reduce((n,k)=>n+(k===4),0)];""")
   print(label,data,flush=True)
   page.screenshot(path='../'+sys.argv[2]+'-'+label+'.png')
   return data
  js("""e.cam.follow=null;e.cam.target.set(-110,p.store.heightAt(-110,-126),-126);e.cam.span=85;window.dispatchEvent(new Event('resize'));""")
  page.wait_for_timeout(2550)
  a=measure('before')
  assert js("return await e.saveNow()")
  season='winter'
  load(True)
  page.wait_for_timeout(2500)
  bdata=measure('resume')
  js("e.cam.span=49;e.cam.target.set(-160,p.store.heightAt(-160,-164),-164);window.dispatchEvent(new Event('resize'))")
  page.wait_for_timeout(2700)
  c=measure('pan')
  assert bdata[0].startswith('Resumed')
  assert all(m['missed']==0 and m['height']==0 for d in [bdata,c] for m in d[4:6]),'stale regional mesh'
  assert not errors,errors
 finally:
  print('errors',errors[:5],flush=True)
  b.close();server.shutdown()
