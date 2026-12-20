// A local directed drive is resumable once its geometry is committed.
// Search iterators, references to other machines and lane caches are transient.
const fields='x z face tol t maxT rd ri steered shiftUntil driveRate wheelTarget routeTries turned rev must parking backIn legsDone straight'.split(' ');
const numeric=(a,keys)=>a&&keys.every(k=>Number.isFinite(a[k]));
const motionKey=m=>m.spec?.motion?.id||m.kind;
const pick=(a,keys)=>Object.fromEntries(keys.filter(k=>typeof a?.[k]==='boolean'||Number.isFinite(a?.[k])).map(k=>[k,a[k]]));
export function captureManeuver(m){
  const s=m.steps?.[0];
  if(!m.target?.go || m.assignedTo || m.carrier || m.vehicleLift || m.hand?.drives?.(m) ||
     m.steps?.length!==1 || s?.k!=='drive'||!s.route?.[s.ri] || s.route.blockers?.length ||
     s.done || s.arrived || s.work || s.aside || s.trip || s.managed || s.giveWay ||
     (!s.parking && !(s.rear&&m.trailer)))return null;
  const r={version:1,profile:motionKey(m),drive:pick(s,fields),
    controls:pick(m,['steerAxle','kappa','turn','v','axleTravel','reversing','_spd','slow','grip','travel']),
    found:!!s.route.found,
    route:s.route.map(a=>pick(a,['x','z','h','k','d','bend0','bend'])),
    initialPose:pick(s.initialPose,['x','z','h']),
    reference:pick(s.reference,['x','z','h','t','L'])};
  if(s.rear){
    r.rear=pick(s.rear,['x','z','reach','face','through']);
    if(s.rear.cab)r.rear.cab=pick(s.rear.cab,['x','z']);
  }
  return r;
}
export function restoreManeuver(m,r,goal){
  if(!goal?.go||r?.version!==1||!m.spec||motionKey(m)!==r.profile||m.assignedTo||m.carrier||m.trailer?.locked)return false;
  const {route,drive,initialPose,reference,controls,rear}=r;
  if(!Array.isArray(route)||route.length>1024||!numeric(drive,['x','z','ri','rd','t','maxT'])||
     !Number.isInteger(drive.ri)||!route[drive.ri]||drive.rd<0||drive.rd>Math.abs(route[drive.ri].d)+1e-4||
     route.some(a=>!numeric(a,['d','k','x','z','h'])||Math.abs(a.d)>500||Math.abs(a.k)>1))return false;
  if(rear){
    if(!m.trailer||!numeric(rear,['x','z','reach'])||!numeric(initialPose,['x','z','h'])||
       route.some(a=>!numeric(a,['bend','bend0'])))return false;
    if(drive.rd>0&&route[drive.ri].d<0 && (!numeric(reference,['x','z','h','t','L'])||
       Math.abs(reference.L-m.trailer.bogie)>1e-8))return false;
  }else if(!drive.parking||m.trailer)return false;
  const s={...pick(drive,fields),k:'drive',route,rear,initialPose,reference,legsDone:true};
  route.found=!!r.found;
  // Use only the untravelled part to reserve the lane again. When another
  // active job owns it the dispatcher holds and retries in the normal way.
  if(rear){
    const remaining=route.slice(s.ri);
    const a=remaining[0];
    remaining[0]={...a,d:a.d-Math.sign(a.d)*s.rd};
    s.remaining=remaining;s.resumeRoute=route;
  }
  m.target=goal;m.state='driving';m.parked=false;m.quiet=false;m.steps=[s];m.drive=s;
  Object.assign(m,pick(controls,['steerAxle','kappa','turn','v','axleTravel','reversing','_spd','slow','grip','travel']));
  return true;
}
