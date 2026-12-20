async e=>{
  const F=e.fleet,s=e.sand,all=F.slice(),rows=[];
  const pickup=all.find(t=>t.kind==='pickup');
  const {overlapAt}=await import('./src/contact.js');
  const reset=(m,x,z,h)=>{
    m.stopNow();m.quiet=false;m.state='ready';m.parked=false;m.t=m.idle=0;m.steps.length=0;
    m.blockT=m.steerAxle=m.steerVis=m.v=m.turn=m.kappa=m._spd=m.kt=m.kf=0;
    m.esc=m.giveWay=m._asideFrom=m._waitingOn=m._asideFor=m.napAfter=null;
    m.slow=m.grip=1;m._feetF=-1;m._wc=null;
    m.root.position.set(x,4,z);m.heading=h;m.root.rotation.set(0,h,0,'YXZ');m.root.updateMatrixWorld(true);
  };
  let t=20000;
  F.obstacles=null;F._props=null;if(s.ground)s.ground.obstacleAt=()=>0;
  const tell=F.tell;
  for(const m of all.filter(t=>t.kind==='driller'||t.kind==='rockbreaker')){
    const drill=m.kind==='driller';
    for(const [id,x,z,ph,obstacle] of [
      ['direct',0,-8,0],['long',0,-19,0],['reverse',0,-.6,0],['close',0,-1.81,0],['left',-8,-1,1],['right',8,-1,-1],
      ['parked left',0,-8,0,-.75],['parked right',0,-8,0,.75],
      ['denied',0,-8,0,0],['late closure',0,-8,0],['tree',0,-8,0],
      ['flooded',0,-8,0],['mid work',0,-8,0],['bad support',0,-8,0]
    ]){
      const denied=['denied','late closure','tree','flooded','bad support'].includes(id);
      const messages=[];
      F.tell=msg=>messages.push(msg);
      F.splice(0,F.length,m);F.mind.routes.clear();
      s.h.fill(4);s.rock?.fill(0);s.w.fill(0);s.under.fill(drill?2:6);s.mat.fill(drill?2:6);
      s.top.fill(1);s.pack.fill(190);s.m.fill(.12);
      if(id==='flooded')s.w.fill(4);
      if(s.ground)s.ground.obstacleAt=(x,z)=>id==='tree'&&Math.hypot(x,z)<.4?1:0;
      if(id==='bad support'){
        // Continuous cross-slope steeper than a level working stance.
        for(let i=0;i<s.n;i++)for(let k=i;k<s.h.length;k+=s.n)
          s.h[k]=4+Math.max(-3,Math.min(3,(s.ox+(i+.5)*s.dx-s.size/2)*.56));
      }
      reset(m,x,z,ph);m.pose=m.rest();m.animate(.1);
      if(obstacle!=null){
        reset(pickup,obstacle,obstacle?-3.55:0,Math.PI/2);
        pickup.parked=true;pickup.state='asleep';F.push(pickup);
      }
      const pts=[],p=m.root.position;
      const bore=s.bore,chip=m.chip,source=s.addUserSpring;
      let opened=0;
      s.addUserSpring=function(...args){opened++;return source.apply(this,args)};
      if(drill)s.bore=function(x,z,...args){pts.push([x,z,p.x,p.z]);return bore.call(this,x,z,...args)};
      else m.chip=function(x,z){pts.push([x,z,p.x,p.z,!!this.aimAt(x,this.ground(x,z),z)]);return chip.call(this,x,z)};
      const begin=performance.now();
      m.startOrder({x:0,z:0,ground:true,drop:true});
      const planMs=performance.now()-begin;
      let distance=0,collision=0,j=0,changed=false;
      for(;j<2400&&(m.steps.length||m.target);j++){
        if(id==='mid work'&&pts.length)m._noGo=[{x:0,z:0,r:3.7}];
        if(id==='late closure' && !changed && m.state==='working'&&j>40){
          changed=true;m._noGo=[{x:0,z:0,r:3.7}];
        }
        const a=p.x,b=p.z;
        F.mind.beginFrame(5);m.update(1/60,++t/60);F.mind.scheduled=false;
        distance+=Math.hypot(a-p.x,b-p.z);
        if(obstacle!=null && overlapAt(m,p.x,p.z,m.heading,0,false)>.025)collision++;
      }
      s.addUserSpring=source;
      if(drill)s.bore=bore;else m.chip=chip;
      m._noGo=null;
      const err=pts.length?Math.hypot(...pts[0].slice(0,2)):null;
      rows.push({id:m.kind+' '+id,planMs,time:j/60,distance,collision,err,position:[p.x,p.z,m.heading],messages,work:pts.length,
        opened,ok:id==='mid work'?pts.length===1 && !opened && !!messages.length:
          denied?!pts.length && !opened && !!messages.length && j<1800 && (id!=='tree'||messages.some(msg=>msg.includes('Tree'))):
          (!drill||opened===1) && pts.length>0 && err<.16 && pts.every(a=>a[4]!==false) && !collision && j<2150});
    }
  }
  F.tell=tell;F.splice(0,F.length,...all);
  return rows;
}