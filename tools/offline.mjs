// Package static files that are loaded by URL and derive the offline manifest
// from Vite's actual output, including lazy chunks.
import {cpSync,readFileSync,writeFileSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
for(const name of ['sounds','icons','media','vendor','manifest.webmanifest','src/framework/terrain.wasm','src/framework/flow.wasm','BUILD.txt'])
  cpSync(name,'dist/'+name,{recursive:true});
// Keep the manifest at the scope root so start_url and icons resolve there.
writeFileSync('dist/index.html', readFileSync('dist/index.html','utf8')
  .replace(/href="\.\/assets\/manifest-[^"]+\.webmanifest"/,'href="./manifest.webmanifest"'));
const paths = readdirSync('dist',{recursive:true,withFileTypes:true}).filter(f=>f.isFile())
  .map(f=>(f.parentPath+'/'+f.name).replaceAll('\\','/').replace(/^dist\//,'./')).filter(p=>!p.endsWith('.mp4')).sort();
const digest = createHash('sha256');
for(const name of paths) digest.update(name).update(readFileSync('dist/'+name));
// The trailer is served separately and stays out of the offline install.
cpSync('trailer','dist/trailer',{recursive:true});
const worker=readFileSync('sw.js','utf8');
writeFileSync('dist/sw.js',worker.slice(0,worker.indexOf('const CACHE'))+"const CACHE = PREFIX+'dist-"+digest.digest('hex').slice(0,12)+"';\nconst FILES = "+
  JSON.stringify(['./',...paths])+";\n"+worker.slice(worker.indexOf('self.addEventListener')));
