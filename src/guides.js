import * as T from 'three';
import {isCrane,base,anchors,inspect} from './lifts.js';
import {chart,radiusFor,hookLoad,propReach} from './framework/lifting.js';

function label(name){
  const el=document.createElement('div');
  el.id=name;
  el.style.cssText='position:fixed;pointer-events:none;z-index:6;white-space:nowrap;color:#fff7dc;background:#1b252de8;border:1px solid #ffffff4a;border-radius:7px;box-shadow:0 2px 5px #0004;font:700 12px/1.15 system-ui;font-variant-numeric:tabular-nums;padding:5px 8px;display:none';
  document.body.append(el);
  return el;
}
const hide=el=>el.style.display='none';
function show(el,x,y,text){
  if(el.textContent!==text)el.textContent=text;
  el.style.display='block';
  el.style.transform='translate(-50%,-50%)';
  el.style.left=Math.round(Math.max(90,Math.min(innerWidth-90,x)))+'px';
  el.style.top=Math.round(Math.max(40,Math.min(innerHeight-62,y)))+'px';
}
const N=192;
function hoop(scene,color,opacity){
  const g=new T.BufferGeometry(),a=new T.BufferAttribute(new Float32Array(N*2*3),3);
  a.setUsage(T.DynamicDrawUsage);g.setAttribute('position',a);
  const line=new T.LineSegments(g,new T.LineBasicMaterial({color,transparent:true,opacity,depthTest:false,depthWrite:false}));
  line.frustumCulled=false;line.renderOrder=6;line.visible=false;scene.add(line);
  return line;
}
function place(line,b,r,s,dashed=false){
  line.visible=r>0;
  if(!line.visible)return;
  const a=line.geometry.attributes.position,L=(s.bound??s.size/2)-.05;
  let count=0,prev;
  for(let j=0;j<=N;j++){
    const angle=2*Math.PI*j/N,x=b.x+r*Math.sin(angle),z=b.z+r*Math.cos(angle);
    if(Math.max(Math.abs(x),Math.abs(z))>L){prev=null;continue;}
    const y=s.heightAt(x,z)+.08;
    if(prev && (!dashed || j%3!==0)){
      a.setXYZ(count++,...prev);a.setXYZ(count++,x,y,z);
    }
    prev=[x,y,z];
  }
  line.geometry.setDrawRange(0,count);a.needsUpdate=true;
}

export class WorkGuides{
  constructor(scene){
    this.reach=hoop(scene,0x60ffcd,1);
    this.outer=hoop(scene,0xffda78,.75);
    this.inner=hoop(scene,0xffb64c,.88);
    this.info=label('crane-radius');this.cut=label('cut-depth');
    this.ruler=document.createElement('div');
    this.ruler.style.cssText='pointer-events:none;display:none;position:fixed;z-index:5;border-block:2px solid #fff1bb;width:10px;background:linear-gradient(90deg,transparent 4px,#fff1bb 4px 6px,transparent 6px);filter:drop-shadow(0 1px 1px black)';
    document.body.append(this.ruler);
    this.point=new T.Vector3();
  }
  update(input,F,terrain,closed){
    const m=input.machine,s=input.sand;
    const crane=!closed && isCrane(m);
    const was=this.inner.visible || this.cut.style.display!=='none';
    if(!crane){
      this.reach.visible=this.inner.visible=this.outer.visible=false;
      hide(this.info);this.key=null;
    }else{
      const b=base(m),a=chart(m),q=F.lifts.jobs.get(m),pipe=F.environment?.jobs;
      const over=input.hoverMachine;
      const candidate=over && !isCrane(over) && !over.trailer && !over.fixed ? over:null;
      const prop=m.held || m.task?.prop,job=pipe && F[pipe.c]===m?pipe:null;
      const load=q && q.phase!=='stow'?F[q.m]:prop||job?null:candidate;
      const kg=load?hookLoad(load,.12):job?.q?.kg||0;
      const key=[m.kind,b.x.toFixed(2),b.z.toFixed(2),Math.round(kg),!!prop?.spec?.heavy,Math.floor(performance.now()/180)].join('/');
      if(key!==this.key){
        this.key=key;
        const support=inspect(m,anchors(m));
        const safe=kg?radiusFor(m,kg,support):propReach(m,prop?.spec);
        this.limit=safe;
        place(this.reach,b,safe,s);
        place(this.inner,b,a.min,s,true);
        place(this.outer,b,safe<a.max-.05?a.max:0,s,true);
        this.title=kg && !support?'Check crane supports':!safe?'Load too heavy':
          (kg?(kg/1000).toFixed(1)+' t  ·  ':'Reach  ')+safe.toFixed(safe%1?1:0)+' m';
        this.info.style.color=safe?'#99ffda':'#ffbf80';
      }
      const [x,y]=input.screenOf(this.point.set(b.x,b.y+(m.kind==='crane'?8:4.5),b.z));
      if(x>-40 && x<innerWidth+40 && y>-40 && y<innerHeight+40)show(this.info,x,y-45,this.title);
      else hide(this.info);
    }
    const h=input.hover,sample=h && !closed && !crane && !input.tool && !input.hoverMachine?h:
      !closed && m?.kind==='trencher' && m.lastCut?m.lastCut:null;
    const grade=terrain.ref||terrain.grade;
    if(sample && grade && s.inside(sample.x,sample.z,.25)){
      const {x,z}=sample,top=s.sample(grade,x,z),bottom=s.heightAt(x,z),delta=top-bottom;
      if(delta>.065 && s.sample(s.w,x,z)<.18){
        const [px,py]=input.screenOf(this.point.set(x,bottom,z));
        const [,ty]=input.screenOf(this.point.set(x,top,z));
        if(px>0 && px<innerWidth && py>0 && py<innerHeight){
          const r=this.ruler;
          r.style.display='block';r.style.left=Math.round(px-5)+'px';
          r.style.top=Math.round(ty-1)+'px';r.style.height=Math.max(4,Math.round(py-ty))+'px';
          show(this.cut,px+(px>innerWidth-145?-66:66),ty-12,'Cut  '+delta.toFixed(2)+' m');
          const id=[Math.round(px),Math.round(py),delta.toFixed(2)].join('/');
          const changed=this.cutKey!==id;this.cutKey=id;
          return changed;
        }
      }
    }
    this.cutKey=null;hide(this.cut);hide(this.ruler);
    return was!==this.inner.visible;
  }
}
