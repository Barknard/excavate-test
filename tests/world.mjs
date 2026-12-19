import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Sand,GROUND} from '../src/sim.js';
import {KIND,feelOf} from '../src/materials.js';
import {slideStep,breakAngle} from '../src/machines/slide.js';
import {SimWindow} from '../src/simwindow.js';
import {ChunkStore} from '../src/chunks.js';

function box(g=0,n=32) {
  const s=new Sand(n,n/8);
  s.h.fill(2);s.pack.fill(128);s.mat.fill(g);s.under.fill(g);
  return s;
}
const mass=s=>s.h.reduce((a,h,k)=>a+h+s.sed[k],0)+s.sedOut;
test('all ordered layer pairs preserve depth and recover the original bed',()=>{
  for(let bed=0;bed<GROUND.length;bed++) for(let cargo=0;cargo<GROUND.length;cargo++){
    const s=box(bed,16),k=s.cellAt(0,0);
    s.h[k]+=.20; s.cover(k,cargo,.20);
    const material=cargo===KIND.grass?KIND.soil:cargo;
    assert.equal(s.mat[k],material);
    const parts=new Float64Array(GROUND.length);
    s.biteKinds(k,.22,parts);
    assert.ok(Math.abs(parts.reduce((a,b)=>a+b,0)-.22)<.00001);
    s.h[k]-=.20; s.lose(k,.200001);
    assert.equal(s.mat[k],bed);
  }
});
test('water, packing, wheel feel, drying and transport on every material',()=>{
  for(let q=0;q<GROUND.length;q++) {
    const s=box(q), g=GROUND[q], k=s.cellAt(0,0);
    for(const wet of [0,g.mMax*.5,g.mMax]) {
      const f=feelOf(q,wet,64,{});
      for(const key of ['firm','grip','sink']) assert.ok(Number.isFinite(f[key]),g.name+' '+key);
    }
    s.m.fill(.18); s.packAt(0,0,.7,.96,1); assert.ok(s.pack[k]>=128,g.name);
    const before=mass(s);
    s.addWater(0,0,.43,12);
    for(let i=0;i<48;i++) s.step(1/60);
    s.dryMul=3;
    for(let i=0;i<48;i++) s.step(1/60);
    assert.ok(Math.abs(mass(s)-before)<.006,g.name);
    for(const arr of [s.h,s.w,s.m,s.sed,s.fine])
      assert.ok(arr.every(v=>Number.isFinite(v)&&v>=-.00001),g.name);
  }
});
test('a repeated turf stroke is a skin, torn sod becomes loose soil',()=>{
  const s=box(KIND.soil), k=s.cellAt(0,0);
  for(let i=0;i<8;i++) s.treat(0,0,.9,KIND.grass,13);
  assert.equal(s.h[k],2); assert.equal(s.mat[k],KIND.grass);
  const out={}; s.cutBelow(0,0,.5,1.85,20,out);
  assert.equal(out.mat,KIND.soil); assert.equal(s.mat[k],KIND.soil);
  s.addMound(0,0,.4,4,.15,KIND.grass); assert.equal(s.mat[k],KIND.soil);
});
test('emulsion creeps downhill then bonds, hot mix responds to rolling',()=>{
  const s=box(KIND.gravel);
  for(let k=0;k<s.h.length;k++)s.h[k]-=(k%s.n)*.018;
  s.treat(0,0,.32,KIND.asphaltemulsion,4);
  const start=mass(s), count=s.layers.films.size;
  for(let i=0;i<15;i++)s.stepFilm();
  assert.ok(s.layers.films.size>count);
  s.layers.seconds=46; s.stepFilm();
  assert.ok(s.mat.includes(KIND.asphalt)); assert.equal(s.layers.films.size,0);
  assert.ok(Math.abs(mass(s)-start)<.001);
  assert.ok(feelOf(KIND.asphalt,0,20,{}).sink>feelOf(KIND.asphalt,0,200,{}).sink);
});
test('a tipped load clears its tailgate at dry, damp and saturated moisture',()=>{
  for(const [kind,g] of GROUND.entries()) {
    for(const v of Object.values(g.delivery)) assert.ok(v>=0 && v<=1);
    for(const moisture of [0,g.mPeak*g.mMax,g.mMax]) {
      const state={}, angle=breakAngle(kind,moisture);
      assert.ok(angle>=0 && angle<=.8,g.name);
      let left=100;
      for(let f=0; f<1800 && left>1e-5; f++) {
        const out=slideStep(state,1/60,.93,kind,moisture,left,100);
        assert.ok(out>=0 && out<=left);
        left-=out;
      }
      assert.ok(left<1e-5,g.name);
    }
  }
});
test('submerged deposits conserve volume across every bed and cargo pair',()=>{
  for(const [bed,b] of GROUND.entries()) for(const [cargo,g] of GROUND.entries()){
    const s=box(bed,16);
    s.addWater(0,0,.75,23);
    const start=mass(s);
    s.addMound(0,0,.36,1,g.delivery.moisture,cargo,true);
    for(let i=0;i<15;i++) s.step(1/60);
    assert.ok(Math.abs(mass(s)-start-1)<.001,b.name+' / '+g.name);
  }
});
test('auger spoil stays beside the bore and the head clears the original collar',()=>{
  const s=box(KIND.gravel), start=mass(s);
  for(let j=1;j<=6;j++) s.bore(0,0,.42,2-j*.09,8,{});
  s.addUserSpring(0,0,12,2);
  assert.ok(Math.abs(start-mass(s))<.001);
  assert.ok(s.userSprings[0].top>2 && s.userSprings[0].top<2.13);
  for(let i=0;i<120;i++) s.step(1/30);
  assert.ok(s.sample(s.w,0,0)>.01);
  assert.ok(Math.abs(start-mass(s))<.007);
});
test('Preserve seeds have valid channels, sediment, yard and materials',()=>{
  for(const seed of [123,845,23455,393933]) {
    const st=new ChunkStore(seed);
    assert.ok(st.H.every(Number.isFinite)); assert.ok(st.K.every(k=>!!GROUND[k]));
    assert.ok(st.K.includes(KIND.cobbles)); assert.ok(st.K.includes(KIND.peat));
    const R=st.world.river;
    assert.ok(R.bx.some(a=>Math.abs(a)>.01));
    assert.ok(R.ws.every((v,i)=>!i||v<=R.ws[i-1]));
    assert.equal(st.kindAt(0,0),KIND.gravel);
  }
});
test('shared remote site survives staged re-entry including latest water and cut',()=>{
  const s=box(0,512); s.rock=new Float32Array(s.h.length);
  const w=new SimWindow(s,new ChunkStore(123)); s.far=w; s.bound=78; w.loadAll();
  const x=38,z=-23,site=w.sites.at(x,z,true);
  assert.notEqual(s,site); assert.equal(site,w.sites.at(x+1,z));
  site.addUserSpring(x,z);
  for(let i=0;i<30;i++)w.sites.step(1/30);
  w.update(x,0); assert.ok(w.busy);
  site.addWater(x,z,.4,3);
  const suspended=site.sample(site.sed,x,z);
  const depth=site.sample(site.w,x,z),h=site.heightAt(x,z), key=site.layers.key(site.cellAt(x,z));
  assert.ok(depth>0);
  while(w.busy)w.update();
  assert.equal(w.sites.sites.size,0); assert.equal(s.heightAt(x,z),h);
  assert.equal(s.sample(s.sed,x,z),suspended);
  assert.equal(s.sample(s.w,x,z),depth); assert.equal(s.layers.key(s.cellAt(x,z)),key);
});
