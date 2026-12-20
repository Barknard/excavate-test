import {grossKg,cargoKg} from './forces.js';
import {loadCentre} from './cargo.js';
import {GROUND} from '../materials.js';
export const flatKg=5400,semiKg=36500;
export function dimensions(m){
  const b=m.spec?.halfSize||m.halfSize;
  return {w:b?.x||1,l:b?.z||1.8,h:b?.y||2.3,offset:m.boxOffset?.z||m.spec?.boxOffset?.z||0};
}
export function hookLoad(m,sway=0){
  const kg=grossKg(m),c=loadCentre(m,GROUND),size=dimensions(m);
  const eccentric=Math.min(1,Math.abs(c.x)/size.w+Math.abs(c.z)/size.l);
  const freeSurface=m.tank>0 && m.tank<m.tankCapacity ? .18 : 0;
  return (kg+145)*(1.04+Math.abs(sway)*.17+(freeSurface+.48*eccentric)*cargoKg(m)/kg);
}
// Fictional game equipment. The visible envelope is the inverse of the
// working load chart used for pickup and each sample along a swing.
export const TOWER={min:2.6,max:38,limit:15500,moment:124000};
export const ATLAS_CHART={min:3.5,max:34,limit:32000,moment:285000,boom:38};
export const chart=c=>c.kind==='crane'?TOWER:ATLAS_CHART;
export function rated(crane,r,support=1){
  const a=chart(crane);
  return Math.min(a.limit,a.moment/Math.max(1,r))*support;
}
export function radiusFor(crane,kg=0,support=1){
  const a=chart(crane);
  if(!(support>0) || kg>a.limit*support)return 0;
  const r=kg>0?Math.min(a.max,a.moment*support/kg):a.max;
  return r<a.min?0:r;
}
// The Preserve has a moving detailed window. Its height, water and
// bearing queries also work on stored terrain beyond the current view.
export const onSite=(s,x,z,pad)=>s.far?.store?
  Math.max(Math.abs(x),Math.abs(z))<=s.bound-pad:s.inside(x,z,pad);
export const propReach=(c,spec)=>c.kind==='mobilecrane' && spec?.heavy?19:chart(c).max;
export function reachError(crane,r,kg,support=1){
  const {min,max}=chart(crane);
  if(r<min||r>max)return 'Hook reach '+min+'–'+max+' m · move closer or farther away';
  const capacity=rated(crane,r,support);
  if(kg>capacity)return 'Lift needs '+(kg/1000).toFixed(1)+' t · limit '+(capacity/1000).toFixed(1)+' t here. Shorten reach or unload';
  return '';
}
export function freeSlot(t){
  for(let i=0;i<3;i++)if(!t.riders.some((m,j)=>(m.deckSlot??j)===i))return i;
  return -1;
}
export function deckError(host,m,slot){
  const t=host.transport,small=host.kind==='flatbed',size=dimensions(m);
  if(!small && !t)return 'Choose a flatbed or a low-loader';
  if(host.drive || host.target || host.steps?.length || host.orders?.length || host.assignedTo || host.fleet?.travel?.driving(host) ||
    host.tilt>.01 || Math.abs(host.v)>.001 || t?.locked)return 'Stop the carrier and stow its ramps first';
  if(small && (host.deckRider || host.cargo?.length))return 'Clear the flatbed first';
  if(t && (slot<0 || t.riders.some((r,i)=>(r.deckSlot??i)===slot)))return 'No free trailer bay';
  if(size.w>(small?1.02:1.46) || size.l>(small?1.53:2.69))return 'Too large for this deck · choose another landing';
  const kg=(t?.riders||[]).reduce((n,r)=>n+grossKg(r),grossKg(m));
  if(kg>(small?flatKg:semiKg))return 'Deck weight limit · unload cargo or use another truck';
  return '';
}
export function allocate(fleet,owner,m){
  fleet.mind.assignments.set(m,owner);m.assignedTo=owner;
  m.voice?.stop();m.parked=true;m.v=0;m.turn=0;
}
export function detach(fleet,m){
  const truck=m.carrier;
  if(truck?.transport){
    const a=truck.transport.riders,i=a.indexOf(m);if(i>=0)a.splice(i,1);
  }else if(truck){truck.deckRider=null;truck.cargoW=0;}
  if(m.assignedTo)fleet.mind.release(m.assignedTo,m);
  m.carrier=null;m.deckSlot=null;
}
export function board(fleet,host,m,slot){
  detach(fleet,m);allocate(fleet,host,m);m.carrier=host;m.deckSlot=slot;
  const t=host.transport;
  if(t){
    t.riders.push(m);t.riders.sort((a,b)=>a.deckSlot-b.deckSlot);
    t.pose(m,t.slot(m,slot));
  }else{
    host.deckRider=m;host.cargoW=grossKg(m)/flatKg;placeSmall(host);
  }
}
export function placeSmall(host){
  const m=host.deckRider;if(!m)return;
  const p=host.deckPoint(0,.134,1.53-dimensions(m).offset);
  m.heading=host.heading;m.root.position.copy(p);m.root.quaternion.copy(host.root.quaternion);
  m.root.updateMatrixWorld(true);
}
