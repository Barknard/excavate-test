import {test} from 'node:test';
import assert from 'node:assert/strict';
import {World} from '../src/framework/world.js';
import {Quality} from '../src/framework/quality.js';
import {payload,registerVehicle,spawnVehicle,roofFor} from '../src/framework/fleet.js';
import {registerGround} from '../src/framework/earth.js';
import {Sand} from '../src/sim.js';
import {GROUND,KIND,MATERIAL_FIELDS} from '../src/materials.js';
import {readFileSync,existsSync} from 'node:fs';

const flat = () => {
  const s = new Sand(64,8);
  s.h.fill(2); s.pack.fill(128); s.rough.fill(127);
  return s;
};
const mass = s => s.h.reduce((total,h,k)=>total+h+s.sed[k],0) + s.sedOut;
const near = (a,b,tol=.0002) => assert.ok(Math.abs(a-b)<tol, a+' versus '+b);

test('a tight frame budget defers only complete ticks and bounds catch-up',()=>{
  const w=new World(), calls=[];
  w.use('first',()=>calls.push(1)).use('second',()=>calls.push(2));
  for(let i=0;i<5;i++)w.advance(.1,0);
  assert.deepEqual(calls,[1,2,1,2,1,2,1,2,1,2]);
  w.advance(0);
  assert.equal(w.tick,8);
});

test('bounded fixed clock, repeatable random stream, slower systems',()=>{
  const w=new World({seed:17});
  const v=w.random(); w.reset(17); assert.equal(w.random(),v);
  let n=0;
  w.use('rain',dt=>{near(dt,1/30);n++},2);
  for(let i=0;i<144;i++)w.advance(1/144);
  assert.equal(n,30); w.advance(10); assert.equal(w.tick,64);
  assert.throws(()=>w.use('rain',()=>{}));
});
test('all materials are complete and support a new derived recipe',()=>{
  assert.equal(GROUND.length,20);
  for(const g of GROUND)for(const field of MATERIAL_FIELDS)assert.ok(g[field]!=null,g.name+' '+field);
  const table=GROUND.slice();
  const id=registerGround(table,'test fill',1,{density:1400});
  assert.equal(table[id].density,1400); assert.equal(table[id].texture,1);
  assert.throws(()=>registerGround(table,'test fill',1,{}));
});
test('vehicle registry, mixed optics and wet payload',()=>{
  class Cart { constructor({sand}) { this.sand=sand; } }
  registerVehicle('cart',{cls:Cart,spec:{steer:'wheel'},actions:['drive']});
  const s=flat(), c=spawnVehicle('cart',{sand:s});
  assert.equal(c.sand,s); assert.equal(c.recipe.mobility,'wheel');
  assert.deepEqual(['excavator','driller','watertruck'].map(roofFor),['rotor','led','bar']);
  c.load=5; c.loadMat=KIND.peat;
  const light=payload(c,GROUND,10); c.loadMat=KIND.gravel;
  const heavy=payload(c,GROUND,10); c.loadMoist=1;
  assert.ok(heavy>light && payload(c,GROUND,10)>heavy);
});
test('a deep cut accounts for several buried layers and exposes the right kind',()=>{
  const s=flat(), k=s.cellAt(0,0);
  s.cover(k,KIND.peat,.15); s.cover(k,KIND.gravel,.12); s.cover(k,KIND.silt,.08);
  const parts=new Float64Array(GROUND.length); s.biteKinds(k,.29,parts);
  near(parts[KIND.peat],.09); near(parts[KIND.gravel],.12);
  s.lose(k,.29); assert.equal(s.mat[k],KIND.peat); near(s.top[k],.06);
  s.lose(k,.1); assert.equal(s.mat[k],0);
});
test('all bucket materials conserve mass through a cut, side ridges and dump',()=>{
  for(let g=0;g<GROUND.length;g++){
    const s=flat(); s.mat.fill(g); s.under.fill(g);
    const start=mass(s), out={};
    const amount=s.cutBelow(0,0,.52,1.72,8,out);
    assert.equal(out.mat,g===KIND.grass ? KIND.soil : g);
    const load=s.spillEdges(0,0,0,1,.52,amount,.3,g);
    assert.ok(load<amount); near(mass(s)+load,start);
    s.addMound(1.5,0,.55,load,.3,g,true); near(mass(s),start);
  }
});
test('fine and coarse mass move together then settle at different rates',()=>{
  const s=flat(), k=s.cellAt(0,0);
  s.suspend(k,.2,KIND.silt); s.suspend(k,.2,KIND.gravel);
  s.moveSed(k,k+1,.12); near(s.fine[k+1],.06);
  const before=mass(s);
  // Still water isolates settling from new grains picked up by an advancing wave.
  s.w.fill(.18); s.resetWaterState(); s.sedBlock.fill(1);
  for(let i=0;i<45;i++)s.step(1/60);
  const sum=a=>a.reduce((x,y)=>x+y,0);
  const f=sum(s.fine), c=sum(s.sed)-f;
  assert.ok(f>c && c>=-1e-6,JSON.stringify({f,c}));
  for(let i=0;i<s.h.length;i++)s.settleAll(i);
  near(mass(s),before,.005);
});
test('a spreading wave and erosion conserve bed plus suspended mass',()=>{
  const s=flat(), start=mass(s);
  s.addWater(0,0,2,180);
  for(let i=0;i<90;i++)s.step(1/60);
  near(mass(s),start,.005);
});
test('pressure well stops under backwater and resumes after draining',()=>{
  const s=flat();s.addUserSpring(0,0);const sp=s.userSprings[0];
  s.w.fill(1);s.stepUserSprings(1/60);assert.equal(sp.emitting,false);
  s.w.fill(0);s.stepUserSprings(1/60);assert.equal(sp.emitting,true);
  for(let i=0;i<10;i++)s.addUserSpring(i/8,1);
  assert.equal(s.userSprings.length,8);
});
test('curing increases resistance but still allows a breaker',()=>{
  const cut=(seconds,breaker)=>{
    const s=flat();
    const k=s.cellAt(0,0);s.setGround(k,KIND.concrete);
    s.m[k] = .4;
    s.layers.update(seconds,KIND.concrete);
    near(s.layers.cure(k),Math.min(1,seconds/150));
    s.h[k]=2.3;
    return s.cutBelow(0,0,.25,2,1,{}, {breaker});
  };
  const fresh=cut(0,false), hard=cut(151,false);
  assert.ok(fresh>hard*10 && cut(151,true)>hard*10 && cut(75,false)<fresh);
});
test('cold and drying delay setting, cured surfaces do not rut under a roller',()=>{
  const s=flat(), k=s.cellAt(0,0);
  s.setGround(k,KIND.concrete);s.h[k]=2.35;
  s.layers.update(150,KIND.concrete,.72);
  assert.ok(s.layers.cure(k)>.55 && s.layers.cure(k)<.72);
  s.roll(0,0,.4); s.flattenRect(0,0,1,0,.5,.5,.8);
  near(s.h[k],2.35);
});
test('quality drops under sustained load and recovers slowly',()=>{
  const q=new Quality();
  for(let i=0;i<180;i++)q.sample(.035);
  assert.equal(q.level,0);
  for(let i=0;i<3000;i++)q.sample(1/60);
  assert.equal(q.level,2);
});
test('offline manifest only includes existing assets',()=>{
  const js=readFileSync('sw.js','utf8');
  const manifest=js.slice(js.indexOf('const FILES'),js.indexOf('self.addEventListener'));
  const files=Array.from(manifest.matchAll(/'([.]\/[^']*)'/g),m=>m[1]);
  assert.ok(files.length>90);
  for(const f of files)assert.ok(existsSync(f),f);
  assert.equal(files.length,new Set(files).size);
});
