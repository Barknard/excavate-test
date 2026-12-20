// Report what actually stopped the drive. A planner timeout does not
// prove another vehicle occupies the route.
export function obstacleName(o){
  if(!o)return '';
  if(o.tree||o.kind==='tree')return 'Tree';
  if(o.kind==='log'||o.kind==='branch')return 'Fallen log';
  if(o.kind==='stump')return 'Stump';
  if(o.kind==='boulder'||o.kind==='boulder2')return 'Boulder';
  if(o.kind==='rock'||o.kind==='rock2'||o.kind==='pebble')return 'Rock';
  if(o.prop)return 'Object';
  return o.spec?.label||({crane:'Tower crane',excavator:'Excavator',mobilecrane:'Mobile crane'})[o.kind]||'Vehicle';
}
export function holdText(m){
  if(m.holdReason)return m.holdReason;
  const o=m.blocker||m.waitFor;
  if(o){
    const who=obstacleName(o);
    if(o.prop||o.fixed)return who+' blocking the route';
    return 'Waiting for '+who;
  }
  if(m.trailer?.locked)return 'Release the trailer before moving';
  return 'Checking clearance';
}
// Query only once per order. Use the sampled curved work line, never
// the shortcut between its ends. The depot must stay usable off camera.
export function workObstruction(fleet,points,radius){
  if(!points.length||!fleet.obstacles||!fleet.surveyProps)return null;
  let x=0,z=0;
  for(const p of points){x+=p.x;z+=p.z;}
  const centre={x:x/points.length,z:z/points.length};
  let reach=0;
  for(const p of points)reach=Math.max(reach,Math.hypot(p.x-centre.x,p.z-centre.z));
  const nearby=fleet.surveyProps(centre,centre,reach+radius+4);
  for(const p of points)for(const o of nearby){
    for(let i=0;i<o.w.length;i+=3)
      if((p.x-o.w[i])**2+(p.z-o.w[i+1])**2<(radius+o.w[i+2])**2)return o;
  }
  return null;
}
