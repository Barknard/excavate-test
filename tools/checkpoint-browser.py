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
 def load(valley,flags='&seed=123'):
  page.goto(base+'index.html?skip=1&season=summer'+flags+('&preserve=1&grow=1&haulers=1&depot=1' if valley else ''),wait_until='domcontentloaded')
  if not valley:page.locator('#pickSandbox').click(timeout=30000)
  page.wait_for_function('window.excavate?.fleet?.length > 0',timeout=50000)
  try:page.locator('#bill-ask .no').click(timeout=5500)
  except Exception:pass
  page.wait_for_timeout(280)
 def js(code,arg=None):return page.evaluate('async arg=>{const e=excavate,s=e.sand,p=e.preserve,F=e.fleet;'+code+'}',arg)
 def worker(route):
  src=route.fetch()
  hook="""if(task==='save'&&data.testFailure==='quota')throw new DOMException('No room','QuotaExceededError');
  const item=task==='save'?"""
  body=src.text().replace("const item=task==='save'?",hook).replace("store.put(item,map);","store.put(item,map);if(data.testFailure==='interrupt')tx.abort();")
  assert hook in body
  route.fulfill(response=src,body=body)
 page.route('**/src/site-worker.js*',worker)
 try:
  for valley in [False,True]:
   load(valley)
   result=js("""const {capture}=await import('./src/site.js'),{openStore}=await import('./src/site-store.js');
   const map=e.checkpoints.map,slot=openStore(map);
   await slot.load();
   const count=[],len=s.h.length,source=s.h;
   const next=(t,testFailure)=>()=>{count.push(t);return {...capture(e.session),tick:t,testFailure};};
   const first=slot.save(next(123)),second=slot.save(next(124)),third=slot.save(next(125),true);
   const calls=await Promise.all([first,second,third]);
   if(source!==s.h||source.length!==len||count.join()!=='123,125'||!calls.every(Boolean))throw Error('capture queue '+JSON.stringify({count,calls}));
   const quota=await slot.save(next(126,'quota'));
   if(quota||!slot.quota||!slot.available||slot.pending)throw Error('quota '+slot.status);
   const file=await slot.exportSite(next(127));
   const bytes=new Uint8Array(await file.arrayBuffer()),i=bytes.indexOf(10),header=JSON.parse(new TextDecoder().decode(bytes.subarray(0,i))),payload=bytes.slice(i+1);
   const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',payload));
   if(header.map!==map||header.tick!==127||header.sha256!==hash.join('.')||header.size!==payload.length)throw Error('export damaged');
   const read=async()=>{const inst=openStore(map),r=await inst.load();return [r?.tick,!!inst.recovered];};
   const afterQuota=await read();
   if(!await slot.retry(next(128))||slot.quota)throw Error('retry failed');
   const afterRetry=await read();
   if(await slot.save(next(129,'interrupt')))throw Error('aborted write succeeded');
   const afterAbort=await read();
   await new Promise((resolve,reject)=>{
     const open=indexedDB.open('excavate-sites-20');
     open.onsuccess=()=>{
       const db=open.result,tx=db.transaction('checkpoints','readwrite');
       tx.objectStore('checkpoints').put({data:new Uint8Array([1]).buffer,checksum:'broken'},map);
       tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>reject(tx.error);
     };
   });
   const afterDamage=await read();
   return [afterQuota,afterRetry,afterAbort,afterDamage,header.size,s.h.length,count];""")
   print('recover',valley,result,flush=True)
   assert result[:4]==[[125,False],[128,False],[128,False],[125,True]]
  assert not errors,errors
 finally:
  b.close()
  server.shutdown()
