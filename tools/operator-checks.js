// Passed to Playwright in an isolated test session. Commands enter the
// same goTo, scheduled planner, traffic and physics code as live play.
// For comparison only, replace the selected path with a vetted external
// reference AFTER replaying it in the same collision checker.
async (e,options)=>{
  const {sand:s,fleet:F}=e,all=[...F],rows=[],suites=options.suites;
  const {overlapAt}=await import('./src/contact.js');
  const {operatorFor}=await import('./src/framework/operators.js');
  const {planRoute}=await import('./src/nav.js');
  const wrap=x=>Math.atan2(Math.sin(x),Math.cos(x)),rad=x=>Math.abs(wrap(x));
  const rigs=all.filter(m=>m.trailer),parked=all.filter(m=>m.kind==='dumptruck'&&!m.trailer);
  s.h.fill(4);s.rock?.fill(0);s.w.fill(0);s.under.fill(2);s.mat.fill(2);s.pack.fill(190);s.m.fill(.12);
  F.obstacles=null;F._props=null;if(s.ground)s.ground.obstacleAt=()=>0;
  let frame=80000;
  const reset=(m,x=0,z=0,h=0)=>{
    m.stopNow();m.forces=null;m.quiet=false;m.state='ready';m.parked=false;m.t=m.idle=0;
    m.blockT=m.steerAxle=m.hingeRate=m.steerVis=m.v=m.turn=m.kappa=m._spd=m.kt=m.kf=0;
    m.esc=m.giveWay=m._asideFrom=m._waitingOn=m._asideFor=m.napAfter=null;
    m.slow=m.grip=1;m._feetF=-1;m._wc=null;
    m.root.position.set(x,4,z);m.heading=h;m.root.rotation.set(0,h,0,'YXZ');
    if(m.trailer){m.tow=null;m.align();}
    m.root.updateMatrixWorld(true);
  };
  const passengers=[];
  const load=m=>{
    if(m.spec.tipper&&m.load<=0)m.receive(m.capacity*.72,.24,2);
    if(m.transport&&!m.transport.riders.length){
      const v=all.find(t=>t.kind===(m.kind==='cabover'?'skidsteer':'loader'));
      m.transport.riders.push(v);v.carrier=m;v.deckSlot=1;passengers.push(v);
    }
  };
  function measure(m,id,goal,opts,reference){
    const runs=[],t=m.trailer,original=m.takeRoute;
    let used=false;
    if(reference)m.takeRoute=function(step,rt,speed){
      if(!used){
        const path=reference.path.map(([d,k])=>({d,k}));
        rt=planRoute(m,{rear:step.rear,tol:.32},{path,lim:s.bound-1.52});
        if(!rt?.found)throw Error('Independent path blocked '+id);
        used=true;
      }
      return original.call(this,step,rt,speed);
    };
    const command=m.root.position.clone().set(goal.x,4,goal.z);
    const accept=m.goTo(command,opts);
    const digging=m.kind==='excavator',spec=m.constructor.EX||m.spec;
    let maxSpeed=0,maxSpin=0;
    let dir=0,changes=0,fwd=0,rev=0,peak=0,slip=0,hit=0,tries=0,straight=0,samples=0;
    let lastWheel=0,lastSteer=0,swaps=0,biggest=0,first=-1,wait=0,rest=0,longest=0,ms=0;
    const trace=[];
    for(;samples<9000;samples++){
      const prev=t?m.tow:null,old=m.heading,oldX=m.root.position.x,oldZ=m.root.position.z;
      const start=performance.now();
      F.mind.beginFrame(5);m.update(1/60,++frame/60);F.mind.scheduled=false;
      ms+=performance.now()-start;
      const step=m.steps?.[0],a=m.heading;
      const turnStep=rad(a-old);
      maxSpin=Math.max(maxSpin,turnStep*60);
      if(step?.route&&!runs.includes(step.route))runs.push(step.route);
      if(Math.abs(digging?m.exV:m.v)>.000001){
        const d=digging?m.exV:m.axleTravel,h=t?m.tow.heading:a;
        if(first<0)first=samples;
        if(dir&&dir!==Math.sign(d))changes++;
        dir=Math.sign(d);
        if(dir>0)fwd+=Math.abs(d);else rev+=Math.abs(d);
        const bend=rad(a-h),steer=wrap(a-old)/d;
        maxSpeed=Math.max(maxSpeed,Math.abs(d)*60);
        peak=Math.max(peak,bend);
        straight=dir<0&&rad(h-opts.face)<.025&&bend<.036&&Math.abs(steer)<.012?straight+Math.abs(d):0;
        const turn=Math.sign(m.turn);
        if(Math.abs(steer)>.02&&lastSteer!==turn){if(lastSteer)swaps++;lastSteer=turn;}
        biggest=Math.max(biggest,Math.abs(steer-lastWheel));lastWheel=steer;
        if(t){
          const mid=prev.heading+wrap(h-prev.heading)/2;
          slip+=Math.abs((m.tow.x-prev.x)*Math.cos(mid)-(m.tow.z-prev.z)*Math.sin(mid));
        }else if(spec.steer==='wheel'){
          const mid=old+wrap(a-old)/2,pivot=m.spec.pivot||0;
          slip+=Math.abs((m.root.position.x-oldX)*Math.cos(mid)-(m.root.position.z-oldZ)*Math.sin(mid)+2*pivot*Math.sin(wrap(a-old)/2));
        }
        if(F.length>1)hit=Math.max(hit,overlapAt(m,m.root.position.x,m.root.position.z,a));
        rest=0;
        if(samples%20===0)trace.push([samples,m.root.position.x,m.root.position.z,a,h,d,steer]);
      }else{wait++;longest=Math.max(longest,++rest);}
      tries=Math.max(tries,step?.routeTries||0);
      if(samples>3&&!m.steps?.length&&!m.orders.length&&!m.target&&!m.drive)break;
    }
    if(reference)m.takeRoute=original;
    const heading=m.heading,tail=t?m.towAngle:heading;
    const err=opts.backIn?m.rearError({...goal,reach:t.tail-m.spec.pivot}):Math.hypot(m.root.position.x-goal.x,m.root.position.z-goal.z);
    const yaw=opts.face==null?0:rad(tail-opts.face),bend=rad(heading-tail);
    const ok=!!accept&&err<.36&&yaw<.08&&bend<.1&&slip<.007&&samples<9000&&hit<.01&&(!reference||used);
    const paths=runs.map(rt=>rt.map(({k,d})=>[d,k]));
    const result={id,ok,maxSpeed,maxSpin,err,yaw,bend,hit,slip,peak,straight,fwd,rev,changes,swaps,biggest,tries,seconds:(samples+1)/60,first:first/60,wait:wait/60,longest:longest/60,ms,paths,trace};
    rows.push(result);return result;
  }
  if(suites.includes('alley'))for(const m of rigs){
    for(const side of [-1,1])for(const crowded of [false,true]){
      F.splice(0,F.length,m,...(crowded?parked:[]));reset(m);load(m);
      const x=side*(m.trailer.tail+8),z=8,face=-side*Math.PI/2;
      if(crowded)parked.forEach((o,i)=>{reset(o,x-side*2,z+(i?3.9:-3.9),face);o.parked=true;});
      const r=measure(m,m.spec.label+' '+side+' '+crowded,{x,z},{face,backIn:true});
      r.ok&&=r.changes===1&&r.straight>1.7&&r.tries===1&&r.peak<1.4;
    }
  }
  if(suites.includes('offset'))for(const ref of options.refs){
    const m=rigs.find(v=>v.kind===ref.name||v.spec.motion.id==='end-dump-'+ref.name);
    const [x,z,face]=ref.target;
    const test=(name,path)=>{
      F.splice(0,F.length,m);reset(m);
      return measure(m,[ref.name,...ref.target,name].join(' '),{x,z},{face},path);
    };
    const a=test('optimizer',ref),b=test('operator',null);
    b.ratio=(b.fwd+b.rev)/(a.fwd+a.rev);b.timeRatio=b.seconds/a.seconds;
    b.ok&&=b.ratio<1.15&&b.timeRatio<1.15&&b.changes<=1&&b.tries===1;
  }
  // The alley cases used real vehicles as deck payloads. Unload those
  // fixtures before issuing independent driving orders to their riders.
  for(const v of passengers){
    const riders=v.carrier.transport.riders;
    riders.splice(riders.indexOf(v),1);v.carrier=null;v.deckSlot=null;
  }
  if(suites.includes('fleet')){
    for(const m of all){
      const op=operatorFor(m);
      if(!op)throw Error('Missing operator '+m.kind);
      if(op.steering==='stationary'){
        rows.push({id:m.kind,ok:m.kind==='crane'&&!m.drive});continue;
      }
      F.splice(0,F.length,m);
      const label=m.spec?.label||m.kind;
      const targets=[[4,12,.4],[-4,12,-.4],[0,-3,0]];
      for(const [x,z,face] of targets){
        reset(m);F.mind.routes.clear();
        const r=measure(m,label+' '+x+'/'+z,{x,z},{face});
        r.steering=op.steering;
        r.ok&&=m.operator===op&&r.changes<=1;
        if(z<0)r.ok&&=r.fwd<.1&&r.rev>2.6;
      }
    }
  }
  if(suites.some(s=>['shuttle','cycle','collect','interrupt','return'].includes(s))){
    const resume=suites.includes('return'),interrupt=resume||suites.includes('interrupt'),collect=suites.includes('collect'),cycle=collect||suites.includes('cycle');
    const {discharge,roomFor}=await import('./src/framework/cargo.js');
    const {GROUND}=await import('./src/materials.js');
    const dumpers=all.filter(t=>t.kind==='dumptruck');
    for(const m of all.filter(t=>t.kind==='loader'||!collect&&t.kind==='skidsteer')){
      for(const truck of dumpers)for(const side of [1,-1])for(const bend of collect?[0,1]:(truck.trailer&&!interrupt?[0,.75]:[0])){
        const full=interrupt&&side===-1;
        F.splice(0,F.length,m,truck);
        F.mind.routes.clear();s.h.fill(4);
        for(const o of F){
          discharge(o,o.load,v=>v);
          reset(o);o.steps.length=0;o.tilt=0;o.idle=0;o.incoming=0;o.heap.vOk=0;o.heap.sync(0,.12,2);o.drive=null;
        }
        const tx=side*(collect?17.2:7.8),tz=collect?(bend?10:-19):-3.5;
        reset(truck,0,0,collect?(bend?-side*1.3:0):bend*side);truck.steps.length=0;
        const align=()=>{
          if(truck.trailer){truck.tow=null;truck.align();truck.tow.heading=truck.towAngle=collect?truck.heading:0;truck.align();}
          truck.root.updateMatrixWorld(true);
        };
        align();
        const b=truck.bedWorld();
        truck.root.position.x+=tx-b.x;truck.root.position.z+=tz-b.z;align();
        const L=m.spec.L,a=m.root.position;
        m.armA=L.C[0];m.tilt=L.C[1];m.animate(.5);
        if(full)truck.receive(roomFor(truck,GROUND,truck.capacity,2,.12)-4,.12,2);
        const home={x:truck.root.position.x,z:truck.root.position.z,face:truck.heading};
        const existing=truck.load;
        // Record a reproducible per-machine bite sequence. The optional
        // second series forces varied partial fills independent of UI timing.
        if(suites.includes('bites'))m._dice=(0x1a23ed+rows.length*0x77ab1)|0;
        const biteSeed=m._dice??null;
        let interruptedAt=null;
        let start=0;truck.helpT=0;truck.waitsFor=truck.atHelper=truck._loadingBay=null;
        if(!truck.canReceive())throw Error('Missing receiver '+truck.kind);
        if(cycle){
          const z=m.lipLocal(...L.G)[0]+.4;
          a.z=-3.8;m.root.updateMatrixWorld(true);
          s.addMound(0,z,1.8,34,.16,2);
          m.command({x:0,z});
          m.helping=truck;
        }else{
          start=m.takeGrain(m.capacity*.68,.12,2);
          m.state='working';m.helping=truck;m.target={x:0,z:2.4};
          m.planDump(m.target);
        }
        const grains=m.particles.grains,pour=grains.pourLoad;
        let spread=0,aimed=0,firstTip=null,lastTip=null;
        const spills=[];
        grains.pourLoad=function(o,want,x,y,z,vx,vy,vz,jitter,to,spill){
          const v=pour.call(this,o,want,x,y,z,vx,vy,vz,jitter,to,spill);
          if(to===truck&&v>0){
            firstTip??=[x,y,z,o.armA,o.tilt];lastTip=[x,y,z,o.armA,o.tilt];
            aimed+=v;
          }else if(o===m){
            spread+=v;
            if(v>0)spills.push([frameEnd/60,v,want,m.armA,m.tilt,m.v,m.heap.ax,m.heap.az,m.load]);
          }
          return v;
        };
        let dist=0,hit=0,dir=0,changes=0,rev=0,first=0,dump=null,frameEnd=0;
        const trace=[];
        const frames=collect?6900:3600;
        for(let j=0;j<frames;j++){
          const x=a.x,z=a.z,h=m.heading;
          if(interrupt && !full && aimed>start*.22 && interruptedAt==null){
            interruptedAt=aimed;
            truck.goTo({x:truck.root.position.x,z:truck.root.position.z+10});
          }
          if(interruptedAt!=null)truck.update(1/60,frame/60);
          F.mind.beginFrame(5);m.update(1/60,++frame/60);
          if(cycle){
            truck.update(1/60,frame/60);
            start=Math.max(start,m.load);
          }
          F.mind.scheduled=false;
          m.particles.grains.update(1/60);
          const d=Math.hypot(a.x-x,a.z-z);
          if(d>.00001){
            const gear=(a.x-x)*Math.sin(h)+(a.z-z)*Math.cos(h)<0?-1:1;
            if(!first)first=gear;
            changes+=Number(dir&&gear!==dir);dir=gear;
            if(gear<0)rev+=d;
            dist+=d;
          }
          if(m.blockT>.01)hit++;
          if(!dump&&m.tilt<-.24&&m.armA>0)dump=[a.x,a.z,h,m.armA,Math.asin(Math.abs(Math.cos(h-(truck.towAngle??truck.heading))))];
          if(j%30===0)trace.push([j/60,a.x,a.z,m.heading,m.armA,m.load,truck.load,m.drive?.ri,truck.root.position.x,truck.root.position.z,truck.heading,truck.towAngle]);
          frameEnd=j;
          if(!m.steps.length&&!m.target)break;
        }
        for(let j=0;j<75;j++)m.particles.grains.update(1/60);
        const portion=start?(truck.load-existing)/start:0;grains.pourLoad=pour;
        let resumed=false,second=0,received=0;
        const held=m.load,paused=!!m.transferHold;
        if(resume && paused){
          // A stationary truck gains capacity after a controlled discharge,
          // or drives back to its original bay after pulling away.
          if(full)discharge(truck,truck.load,v=>v);
          const before=truck.load;
          let returning=full;
          for(let j=0;j<4800;j++){
            F.mind.beginFrame(5);
            if(!returning && truck.state==='ready'){
              truck.goTo(home);
              returning=true;
            }
            if(!full)truck.update(1/60,frame/60);
            m.update(1/60,++frame/60);
            F.mind.scheduled=false;
            m.particles.grains.update(1/60);
            if(!m.transferHold)resumed=true;
            if(j%30===0)trace.push([(frameEnd+j)/60,a.x,a.z,m.heading,m.armA,m.load,truck.load,m.drive?.ri,truck.root.position.x,truck.root.position.z,truck.heading,truck.towAngle]);
            second=j/60;
            if(resumed&&!m.steps.length&&!m.target)break;
          }
          for(let j=0;j<75;j++)m.particles.grains.update(1/60);
          received=(truck.load-before)/held;
        }
        const endBed=truck.bedWorld(),drift=Math.hypot(endBed.x-tx,endBed.z-tz);
        rows.push({id:[m.kind,truck.spec.label,side,bend].join(' '),first,changes,rev,dist,hit,dump,portion,
          drift,spread,spills,aimed,biteSeed,firstTip,lastTip,start,interruptedAt,left:start?m.load/start:0,time:frameEnd/60,trace,
          resumed,second,received,held,
          ok:resume?paused && held>start*.2 && resumed && !m.transferHold && received>.94 && second<79 &&
            Math.abs(aimed+held+spread-start)<.001:interrupt?paused && m.load>start*.2 && aimed>0 && (full||aimed===interruptedAt) && hit===0 &&
            Math.abs(aimed+m.load+spread-start)<.001 && frameEnd<frames-1:portion>.94&&(collect?drift>2:drift<.15)&&first===(cycle?1:-1)&&changes<=(cycle?3:2)&&hit===0&&dump?.[4]<.1&&frameEnd<frames-1});
        m.helping=null;
      }
      if(resume){
        const truck=F[1],a=m.root.position;
        discharge(m,m.load,v=>v);
        const held=m.takeGrain(.23,.12,2);
        const hold={truck,spot:{x:0,z:2},left:0,ready:true};
        m.transferHold=hold;
        m.readyTick(.1);
        rows.push({id:m.kind+' small remainder',ok:held>0 && held<.5 && !m.transferHold && m.steps.length>0});
        // Stop is an emergency empty-and-reset action. A player move
        // while waiting is a different operation. Preserve the test load.
        m.steps.length=0;m.target=null;m.state='ready';m.dockWith=null;
        m.transferHold=hold;
        const accepted=m.goTo({x:a.x,z:a.z+5});
        rows.push({id:m.kind+' override',ok:accepted && !m.transferHold && m.target?.go && m.load===held});
        m.stopNow();
      }
    }
  }
  F.splice(0,F.length,...all);
  return rows;
}
