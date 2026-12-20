import assert from 'node:assert/strict';
import {Sand} from '../src/sim.js';
import {GROUND,KIND} from '../src/materials.js';
import {discharge} from '../src/crossings.js';
import {storeSeep,saturation,undermine} from '../src/subsoil.js';
import {rut} from '../src/ride.js';
// A small basin test isolates the pipe equation from camera and render time.
// The full cell model including sediment is checked in tests/universal.mjs.
function flood(clog){
  let storage=0,spill=0,peak=0,drained=0,rain=0;
  const p={clog,ice:0,a:{y:0},b:{y:-.06},l:6};
  for(let i=0;i<1800;i++){
    const t=i*.05,water=t<25?.05*(.11+.57*Math.sin(Math.PI*t/25)**2):0;
    rain+=water;storage+=water;
    const h=storage/12;
    const q=Math.min(storage,.05*discharge(p,h,-.05,h));
    storage-=q;drained+=q;
    const over=Math.min(storage,.05*3.2*Math.max(0,storage/12-.59)**1.5);
    spill+=over;storage-=over;peak=Math.max(peak,storage/12);
  }
  assert.ok(Math.abs(rain-(storage+drained+spill))<1e-8);
  return {clog,rain,peak,spill,storage,drained};
}
const storm=[1,.82,0].map(flood);
assert.ok(storm[0].spill>storm[1].spill && storm[1].spill>storm[2].spill);
const cuts=[];
for(const dx of [1/6,1/8])for(const g of [KIND.soil,KIND.gravel,KIND.clay,KIND.silt,KIND.peat,KIND.grass,KIND.rock]){
  const s=new Sand(96,dx*96);s.h.fill(2);s.mat.fill(g);s.under.fill(g);s.m.fill(.12);
  const k=s.cellAt(0,0),f=()=>[s.biteFraction(k,.1),s.groundFeel(0,0).grip,s.mobility(k,g)];
  const dry=f();storeSeep(s,k,.2);const wet=f(),deep=saturation(s,k);
  assert.ok(wet[1]<=dry[1]+1e-6);
  const bank=Array.from({length:45},()=>undermine(s,k,.011,.62)).findIndex(v=>v>0)+1;
  const before=s.totalSand(),ruts=[];
  for(let i=1;i<=10;i++){
    rut(s,-.55,0,.55,0,.18,.027);
    if(i===1||i===3||i===10)ruts.push([i,2-s.heightAt(0,0),s.pack[k]]);
  }
  const drift=(s.totalSand()-before)*dx*dx;
  assert.ok(Math.abs(drift)<1e-5);
  cuts.push({dx,kind:GROUND[g].name,dry,wet,deep,bank,ruts,drift});
}
console.log(JSON.stringify({storm,cuts},null,2));
