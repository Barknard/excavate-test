import {test} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
registerHooks({resolve(name,ctx,next){
  return name==='three'?{url:new URL('../vendor/three.min.js',import.meta.url).href,shortCircuit:true}:next(name,ctx);
}});
const {planRoute}=await import('../src/nav.js');
const {Cabover,Longnose,rollPair}=await import('../src/machines/semi.js');
const {BlueDumpTruck,GreenDumpTruck}=await import('../src/machines/dumptruck.js');
const {PIN,TAIL,BOGIE,HEIGHT,followHitch}=await import('../src/transport.js');
const {overlapAt}=await import('../src/contact.js');
const specs=[Cabover,Longnose,BlueDumpTruck,GreenDumpTruck].map(c=>c.SPEC);
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
function rig(spec,bend=0){
  return {spec,heading:bend,towAngle:0,root:{position:{x:0,z:0}},fleet:[],kind:spec.kind,
    discs:spec.discs,radius:spec.radius,trailer:spec.tub||{bogie:BOGIE,tail:TAIL}};
}
const {Group}=await import('three');
const {reverseLock}=await import('../src/rig.js');
const {HITCH}=await import('../src/framework/hitch.js');
function pair(){
  const group=new Group();
  for(const x of [.95,-.95]){
    const spin=new Group();spin.position.x=x;group.add(spin);
  }
  return group;
}
test('parked wheels stay still on all bogie lengths and reverse undoes the turn',()=>{
  for(const spec of specs){
    const m=rig(spec),L=m.trailer.bogie,axle=pair();
    let p={x:0,z:0},s=followHitch(null,p,0,L);
    for(let i=0;i<500;i++){
      s=followHitch(s,p,0,L);assert.equal(s.travel,0);
    }
    const path=[];
    for(let i=0;i<=160;i++){
      const h=i/180;
      path.push({x:18*(1-Math.cos(h)),z:18*Math.sin(h),h});
    }
    for(const q of [...path,...path.slice(0,-1).reverse()]){
      const t=followHitch(s,q,q.h,L),yaw=wrap(t.heading-s.heading);
      rollPair(axle,t.travel,yaw,.42);
      const [a,b]=axle.children;
      if(q===path.at(-1))assert.ok(Math.abs(wrap(b.rotation.x-a.rotation.x)-1.90*t.heading/.42)<1e-6);
      assert.ok(Math.abs(Math.hypot(t.x-q.x,t.z-q.z)-L)<1e-5);
      s=t;
    }
    for(const hub of axle.children)assert.ok(Math.abs(hub.rotation.x)<1e-7);
    assert.equal(axle.rotation.x,0);
  }
});

function driven(spec,bend=0){
  const cls=[Cabover,Longnose,BlueDumpTruck,GreenDumpTruck].find(c=>c.SPEC===spec);
  const m=Object.assign(Object.create(cls.prototype),rig(spec,bend),{
    sand:{bound:90},dt:.025,slip:0,grip:1,slow:1,load:0,blockT:0,turn:0,v:0,
    kt:0,kf:0,orders:[],steps:[],travel:0,spins:[new Group(),new Group(),pair(),pair()],
    wFL:{position:{x:.88,z:1.35}},wFR:{position:{x:-.88,z:1.35}},
    clampXZ:(x,z)=>[x,z],trackMove(){},afterMove(){},collides(){return false;},
  });
  m.trailer={...m.trailer,weight:3.7,point(d){
    return {x:m.tow.px-d*Math.sin(m.towAngle),z:m.tow.pz-d*Math.cos(m.towAngle)};
  }};
  m.sync=()=>{
    const p=m.root.position,h=m.heading;
    const pin={x:p.x+PIN*Math.sin(h),z:p.z+PIN*Math.cos(h)};
    m.tow=followHitch(m.tow,pin,m.tow?h:0,m.trailer.bogie);m.towAngle=m.tow.heading;
  };
  m.sync();
  return m;
}

for(const spec of specs)test(spec.label+' backs to the tail, follows the bend and finishes aligned under variable grip',()=>{
  for(const [offset,dist,start] of [[0,15,0],[2,12,0],[-3,10,0],[1,5,0],[3,7,.28],[0,8,-.55],[0,7,.8],[5,18,0]]){
    const m=driven(spec,start),reach=spec.tipReach||TAIL-PIN;
    const p=m.trailer.point(reach+PIN);
    const rear={x:p.x+offset,z:p.z-dist,reach};
    const rt=planRoute(m,{rear,tol:.32},{lim:80});
    assert.ok(rt?.found);
    assert.ok(rt.length<=3);
    assert.ok(rt.at(-1).d<0);
    if(!offset&&!start)assert.deepEqual(rt.map(v=>[v.d,v.k]),[[-15,0]]);
    if(offset===2)assert.ok(rt.at(-2).k*rt.at(-1).k<0);
    const s={k:'drive',t:0,rear,x:0,z:-dist,rev:true,must:true};
    m.takeRoute(s,rt,spec.speed);
    let changes=0,dir=0;
    for(let i=0;i<5500 && !s.arrived && !s.done;i++){
      m.grip=.76+.26*Math.sin(i/80);
      s.t+=m.dt;
      m.driveStep(m.dt,s);
      m.sync();
      if(m.v && dir && Math.sign(m.v)!==dir)changes++;
      if(m.v)dir=Math.sign(m.v);
      assert.ok(Math.abs(wrap(m.heading-m.towAngle))<1.06);
    }
    assert.ok(s.arrived && changes<=1,`${offset}, ${dist}, ${start}, ${s.t}`);
    assert.ok(m.rearError(rear)<.12);
    assert.ok(Math.abs(wrap(m.heading-m.towAngle))<.02);
  }
});

test('steering corrects a developing reverse error and respects both steering stops',()=>{
  for(const spec of specs){
    const R=spec.turnR,L=rig(spec).trailer.bogie;
    for(const start of [-.42,.42]){
      let b=start;
      for(let i=0;i<210;i++){
        const k=reverseLock(0,b,0,L,R);
        assert.ok(Math.abs(k)<=1/R);
        b-=.05*(k-Math.sin(b)/L);
      }
      assert.ok(Math.abs(b)<.01);
    }
  }
});

test('all four tail footprints block contact, and an obstructed dock is not a successful route',()=>{
  for(const spec of specs){
    const m=driven(spec),L=m.trailer.tail-PIN;
    const o={root:{position:{x:0,z:-L+1}},radius:1.2,fixed:true};
    m.fleet.push(o);
    assert.ok(overlapAt(m,0,0,0)>1);
    o.root.position.z=-L-8;
    assert.equal(overlapAt(m,0,0,0),0);
    const rear={x:0,z:-L-8,reach:L};
    assert.ok(!planRoute(m,{rear,tol:.32},{lim:80,maxExp:140})?.found);
    m.steps=[{k:'drive',t:0,rev:true,must:true,done:true,x:0,z:0,rear},{k:'anim',dur:1,fn(){throw Error('tipped');}}];
    m.runSteps(.02);
    assert.equal(m.steps.length,0);
  }
});

test('ramp dispatch can leave a squeezed start but cannot drive closer or stop inside another vehicle',async()=>{
  const {FleetMind}=await import('../src/fleetmind.js');
  const other={root:{position:{x:0,z:0}},radius:1.2,heading:0};
  const m={root:{position:{x:0,z:2.35}},heading:0,sand:{bound:64,sample:()=>0,heightAt:()=>0,groundFeel:()=>({firm:1})}};
  m.fleet=[other,m];
  const mind=new FleetMind(m.fleet);
  mind.profile=()=>({size:{box:{hx:1.45}},drive:{turnR:0},heft:{track:true}});
  assert.ok(!mind.clearStep(m,0,2.3));
  assert.ok(mind.clearStep(m,0,2.4));
  const search=mind.approach(m,{x:0,z:10});
  let r;
  do { r=search.next(); } while(!r.done);
  assert.ok(r.value?.length>0);
  assert.equal(r.value.at(-1).z,10);
  assert.ok(!mind.clearStep(m,0,0));
});

test('ordinary reverse moves still aim at the cab and a manual pull forward can undo a tight bend',()=>{
  for(const spec of specs){
    const m=driven(spec);
    const rt=planRoute(m,{x:0,z:-18,tol:.5},{lim:80});
    assert.ok(rt.found && rt.length===1 && rt[0].d===-18);
    const st={hand:true};
    for(let i=0;i<600;i++){m.moveBy(-.04,-.04/spec.turnR,st,true);m.sync();}
    assert.ok(Math.abs(wrap(m.heading-m.towAngle))<=HITCH.stop);
    const before=Math.abs(m.heading-m.towAngle);
    for(let i=0;i<150;i++){m.moveBy(.04,0,st,false);m.sync();}
    assert.ok(Math.abs(m.heading-m.towAngle)<before);
  }
});

test('a sloped road tilts the tube while the hubs roll independently of cab vibration',()=>{
  const m=driven(BlueDumpTruck.SPEC);
  m.root=new Group();m.deck=new Group();
  m.deck.position.set(0,HEIGHT,PIN);m.root.add(m.deck);
  const axle=pair();axle.position.set(0,.42-HEIGHT,-m.trailer.bogie);
  m.deck.add(axle);m.axles=[axle];m.sand.heightAt=x=>.11*x;
  m.align();
  assert.ok(Math.abs(axle.rotation.z-Math.atan(.11))<1e-7);
  for(let i=0;i<60;i++){
    m.root.rotation.z=.01*Math.cos(i);
    m.align();
    assert.equal(axle.children[0].rotation.x,0);
    assert.equal(axle.children[1].rotation.x,0);
  }
  m.root.position.z=-.21;
  m.align();
  for(const hub of axle.children)assert.ok(Math.abs(hub.rotation.x+.5)<.002);
  assert.equal(axle.rotation.x,0);
});

const {crosses,dockLane,intersect}=await import('../src/framework/lanes.js');
for(const spec of specs)test(spec.label+' clears a sideways bay with a specified heading and reserves the swept trailer',()=>{
  const m=driven(spec,.2),reach=m.trailer.tail-PIN;
  m.root.position.z=10;m.tow=null;m.sync();
  const p=m.trailer.point(m.trailer.tail),rear={x:p.x+10,z:p.z,reach,face:0};
  const rt=planRoute(m,{rear,tol:.32},{lim:30});
  assert.ok(rt?.found);
  const points=dockLane(m,rt);
  assert.ok(intersect(points,[{x:rear.x,z:rear.z,r:.55}]));
  assert.ok(intersect(points,[{x:0,z:10,r:.25}]));
  assert.ok(!intersect(points,[{x:27,z:-12,r:.5}]));
  const lane=[{x:p.x,z:p.z-1.3,r:1}];
  assert.ok(crosses(lane,m,0,9,m.heading));
  assert.ok(!crosses(lane,m,0,10.5,m.heading));
  const step={k:'drive',t:0,rev:true,must:true,x:0,z:10,rear};
  m.takeRoute(step,rt,spec.speed);
  for(let i=0;i<6000 && !step.arrived && !step.done;i++){
    step.t+=m.dt;m.grip=.82+.15*Math.cos(i/60);m.driveStep(m.dt,step);m.sync();
  }
  assert.ok(step.arrived);assert.ok(m.rearError(rear)<.12);
  assert.ok(Math.abs(m.towAngle)<.01 && Math.abs(m.heading)<.02);
});
test('crossing rigs queue, release, and do not leave a phantom reservation',async()=>{
  const {FleetMind}=await import('../src/fleetmind.js');
  const a=driven(specs[0]),b=driven(specs[1]),mind=new FleetMind([a,b]);
  const route=[{d:-7,k:0}];route.found=true;
  const s={route},t={route};
  assert.ok(mind.book(a,s,.05));assert.ok(!mind.book(b,t,.05));assert.ok(t.yielding);
  mind.releaseBay(a);t.retry=0;assert.ok(mind.book(b,t,.05));mind.releaseBay(b);
  assert.equal(mind.lanes.size,0);
});

test('all four drivers catch a small hitch and axle disturbance while reversing',()=>{
  for(const spec of specs){
    const m=driven(spec),p=m.trailer.point(m.trailer.tail);
    const rear={x:p.x,z:p.z-19,reach:m.trailer.tail-PIN,face:0};
    const rt=planRoute(m,{rear,tol:.32},{lim:45});
    assert.ok(rt?.found);
    const step={k:'drive',t:0,rev:true,must:true,x:0,z:0,rear};
    m.takeRoute(step,rt,spec.speed);
    let perturbed=false;
    for(let i=0;i<6000&&!step.arrived&&!step.done;i++){
      step.t+=m.dt;m.driveStep(m.dt,step);m.sync();
      if(!perturbed&&m.root.position.z< -1.8){
        m.root.position.x+=.12;m.heading+=.022;m.sync();perturbed=true;
      }
    }
    assert.ok(perturbed && step.arrived,spec.label+' did not recover');
    assert.ok(m.rearError(rear)<.32,spec.label+' missed by '+m.rearError(rear));
    assert.ok(Math.abs(m.towAngle)<.08);
  }
});

test('pointing straight back never sends the cab forward first',()=>{
  for(const spec of specs){
    const m=driven(spec),p=m.trailer.point(m.trailer.tail);
    for(const d of [1.3,7,19]){
      const rear={x:p.x+.01,z:p.z-d,reach:m.trailer.tail-PIN,face:.01};
      const path=planRoute(m,{rear,tol:.32},{lim:60});
      assert.ok(path.found && path.length===1 && path[0].d<0 && path[0].k===0,spec.label);
    }
  }
});
test('end dumps drive through a side drop and pull forward to a point beneath the tub',()=>{
  for(const spec of specs.slice(2)){
    const m=rig(spec),reach=spec.tipReach;
    const drop=(x,z)=>planRoute(m,{rear:{x,z,reach,through:true},tol:.32},{lim:62});
    const side=drop(18,3);
    assert.ok(side?.found && side.every(mv=>mv.d>0));
    assert.ok(side.reduce((d,mv)=>d+mv.d,0)<34);
    const ahead=drop(0,-5);
    assert.ok(ahead?.found && ahead.length===1);
    assert.ok(Math.abs(ahead[0].d-(reach-5))<.02);
  }
});

test('a directional move satisfies both cab and trailing endpoint on every rig',()=>{
  for(const spec of specs){
    const m=rig(spec),reach=m.trailer.tail-PIN;
    const face=.62,cab={x:14,z:28};
    const rear={face,cab,reach,through:true,x:cab.x-reach*Math.sin(face),z:cab.z-reach*Math.cos(face)};
    const rt=planRoute(m,{rear,tol:.32},{lim:70});
    assert.ok(rt?.found);
    const q=rt.at(-1);
    const x=q.x+PIN*Math.sin(q.h)-(reach+PIN)*Math.sin(q.h-q.bend);
    const z=q.z+PIN*Math.cos(q.h)-(reach+PIN)*Math.cos(q.h-q.bend);
    assert.ok(Math.hypot(q.x-cab.x,q.z-cab.z)<.36);
    assert.ok(Math.hypot(x-rear.x,z-rear.z)<.32);
    assert.ok(Math.abs(wrap(q.h-face))<.054 && Math.abs(wrap(q.h-q.bend-face))<.085);
  }
});

test('all four tractors share the smoke budget across both cab outlets',()=>{
  for(const Truck of [Cabover,Longnose,BlueDumpTruck,GreenDumpTruck]){
    const m=Object.create(Truck.prototype),cab=new Group(),pulses=[];
    m.exhaustTip=new Group();m.exhaustLeft=new Group();
    cab.add(m.exhaustTip,m.exhaustLeft);
    m.exhaustTip.position.x=1;m.exhaustLeft.position.x=-1;
    cab.position.z=4;cab.rotation.y=Math.PI/2;
    m.particles={exhaust(pos,count,size){pulses.push([pos.z,count,size]);}};
    m.puff(8,.32);
    m.puff(1,.12);m.puff(1,.12);
    m.puff(3,.28);m.puff(3,.28);
    assert.deepEqual(pulses,[[5,4,.32],[3,4,.32],[3,1,.12],[5,1,.12],
      [5,1,.28],[3,2,.28],[5,2,.28],[3,1,.28]],Truck.SPEC.label);
  }
});

test('all tractors turn almost perpendicular with a continuous kingpin and can recover on either side',()=>{
  for(const spec of specs)for(const side of [-1,1]){
    const m=driven(spec),drive={hand:true};
    let peak=0;
    for(let j=0;j<2250;j++){
      const h=m.towAngle;
      m.moveBy(.045,side*.045/spec.turnR,drive,false);m.sync();
      const bend=Math.abs(wrap(m.heading-m.towAngle));
      peak=Math.max(peak,bend);
      assert.ok(bend<=HITCH.stop+1e-8);
      assert.ok(Math.abs(wrap(m.towAngle-h))<.01);
      assert.ok(Math.abs(Math.hypot(m.tow.x-m.tow.px,m.tow.z-m.tow.pz)-m.trailer.bogie)<1e-7);
      if(peak>HITCH.plan)break;
    }
    assert.ok(peak>=HITCH.plan,spec.label+' peaked at '+peak);
    for(let j=0;j<120;j++){m.moveBy(-.045,side*.045/spec.turnR,drive,true);m.sync();}
    assert.ok(Math.abs(wrap(m.heading-m.towAngle))<=HITCH.stop+1e-8);
    for(let j=0;j<500;j++){m.moveBy(.055,-side*.055/spec.turnR,drive,false);m.sync();
      if(Math.abs(wrap(m.heading-m.towAngle))<.5)break;
    }
    assert.ok(Math.abs(wrap(m.heading-m.towAngle))<.5,'must pull out of the turn');
  }
});

test('four rigs and the dozer read one validated portable motion profile',async()=>{
  const {motionProfiles:p,validateProfiles,carrier}=await import('../src/framework/vehicle-profiles.js');
  const {Bulldozer}=await import('../src/machines/bulldozer.js');
  const {emptyKg}=await import('../src/framework/forces.js');
  assert.equal(validateProfiles(),5);
  const profiles=[p.cabover,p.longnose,p.tandem,p.tridem];
  for(const [i,s] of specs.entries()){
    const m=profiles[i];
    assert.equal(m,s.motion);
    assert.equal(m.speed,s.speed);
    assert.equal(m.turnR,s.turnR);
    assert.equal(m.bogie,s.tub?.bogie??BOGIE);
    assert.equal(m.tail,s.tub?.tail??TAIL);
    assert.equal(m.pin,PIN);
    assert.equal(m.tareKg,emptyKg({spec:s}));
    assert.deepEqual(m.backing,s.backing);
    assert.ok(Object.isFrozen(m.backing));
    if(s.tipper)assert.equal(s.capacity,m.capacity);
    else assert.equal(m.capacityKg,carrier.capacityKg);
  }
  assert.equal(Bulldozer.SPEC.motion,p.bulldozer);
  assert.throws(()=>validateProfiles([p.cabover,p.cabover]),/id/);
  for(const bad of [{pin:Infinity},{turnR:0},{axles:-1},{bogie:123},{backing:{}},{speed:NaN}])
    assert.throws(()=>validateProfiles([{...p.tandem,...bad}]));
});
