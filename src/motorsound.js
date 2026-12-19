// type of exhaust under load, pitch at governed speed, exhaust cutoff,
// response time, tyre contact. Shared blocks can have very different stacks.
const builds={
  excavator:   ['plant',.93,1700,.29,0],
  bulldozer:   ['v8',.84,1380,.39,0],
  trencher:    ['plant',1.08,1620,.42,0],
  driller:     ['plant',.98,1280,.36,0],
  rockbreaker: ['plant',1.12,2150,.21,0],
  feller:      ['plant',1.04,1650,.32,0],
  skidsteer:   ['compact',1.16,2560,.14,.82],
  backhoe:     ['compact',.91,1710,.21,.9],
  roller:      ['compact',.87,1200,.38,.43],
  padfoot:     ['compact',.81,1320,.42,.38],
  bramble:     ['compact',1.24,1100,.16,0],
  loader:      ['plant',.91,1930,.22,1],
  grader:      ['plant',1.01,1490,.29,.87],
  reclaimer:   ['v8',.98,1560,.37,.68],
  pickup:      ['gas',1.1,2680,.12,.67],
  flatbed:     ['lug',1.09,1560,.22,.86],
  cabover:     ['lug',1.03,1810,.23,.96],
  longnose:    ['lug',.88,2450,.34,1],
  dumptruck:   ['lug',.96,1340,.3,.96],
  tandem:      ['lug',.92,1870,.3,1],
  tridem:      ['lug',.83,2110,.36,1.06],
  mixer:       ['lug',1.07,1230,.33,.95],
  logtruck:    ['lug',.94,2190,.28,1],
  watertruck:  ['lug',1.04,1390,.31,.9],
  snowplow:    ['lug',.98,1740,.26,.84],
  mobilecrane: ['v8',.79,1190,.47,1.08],
};
const path=k=>'sounds/f-'+k+'.mp3';
export const motorFiles=['torque','tread','compact','plant','lug','v8','gas','pave','sod','stone','loam','falls'].map(path);

// Rolling bed, rolling level, cutoff, cutting texture, pitch, bite length,
// number of aggregate impacts. Wetness and speed modulate these in play.
export const surfaces={
  sand:              ['tread',.13,1800,'sand',1.04,.39,0],
  soil:              ['loam',.17,1240,'loam',.93,.35,1],
  gravel:            ['tread',.28,3600,'gravel',1.1,.28,4],
  clay:              ['loam',.15,720,'clay',.87,.44,0],
  snow:              ['sod',.16,1680,'snow',1.07,.38,2],
  mud:               ['loam',.21,500,'mud',.94,.36,0],
  rock:              ['pave',.21,1870,'rock',.81,.24,1],
  'red rock':        ['pave',.19,2430,'stone',1.06,.27,3],
  grass:             ['sod',.24,3200,'sod',.92,.46,1],
  asphalt:           ['pave',.14,1260,'stone',.72,.3,1],
  'grey clay':       ['loam',.19,610,'clay',.71,.52,0],
  silt:              ['loam',.12,910,'sand',.74,.51,0],
  'coarse sand':     ['tread',.21,2810,'sand',.91,.36,2],
  peat:              ['sod',.21,780,'loam',.72,.56,0],
  cobbles:           ['stone',.18,1230,'rock',.65,.34,3],
  'crushed stone':   ['stone',.23,3130,'stone',1.18,.32,5],
  'road base':       ['tread',.18,2080,'gravel',.84,.33,2],
  concrete:          ['pave',.18,1570,'rock',1.16,.22,2],
  rubble:            ['stone',.26,2270,'stone',.82,.48,4],
  'asphalt emulsion':['loam',.11,410,'mud',.68,.58,0],
};

export function motorProfile(id,steer){
  const [family,pitch,hz,tau,tyres]=builds[id]||builds.loader;
  const crawler=steer?steer==='track':tyres===0 && id!=='bramble';
  return {family,pitch,hz,tau,crawler,tyres:crawler?0:tyres};
}

// Short, non-periodic excerpts. One shared rate signal follows changes in
// rpm through each overlap. Only three sources including lookahead per bed.
const fadeIn=Float32Array.from({length:33},(_,i)=>Math.sin(Math.PI*i/64));
const fadeOut=fadeIn.slice().reverse();
export function soundBed(c,rec,start,pad=0,random=Math.random){
  const output=c.createGain(),rate=c.createConstantSource(),live=new Map();
  const length=rec.len && rec.len+pad<=rec.buf.duration?rec.len:rec.buf.duration-2*pad;
  const long=length>6,span=Math.min(length*.40,long?5.9:1.42);
  const overlap=span*.25;
  let next=start,stopped=false,last=-1;
  rate.offset.value=1;rate.start(start);
  function schedule(relay=rate.connect(c.createGain())){
    if(stopped)return;
    const at=Math.max(c.currentTime,next),duration=span*(.72+.28*random());
    const src=c.createBufferSource(),env=c.createGain();
    src.buffer=rec.buf;
    const u=last<0?random():(last+.26+.48*random())%1;
    last=u;
    const offset=pad+u*(length-1.64*duration);
    src.playbackRate.value=0;
    relay.connect(src.playbackRate);
    src.connect(env).connect(output);
    env.gain.setValueCurveAtTime(fadeIn,at,overlap);
    env.gain.setValueCurveAtTime(fadeOut,at+duration-overlap,overlap);
    src.onended=()=>{
      // Each lane owns its own rate output. When a browser releases a
      // finished parameter early, disconnecting all outputs is still safe.
      relay.disconnect();
      src.disconnect();env.disconnect();live.delete(src);
      if(!stopped)schedule(relay);
      else if(!live.size){rate.disconnect();output.disconnect();}
    };
    src.start(at,offset);src.stop(at+duration);
    live.set(src,at+duration);
    next=at+duration-overlap;
  }
  schedule();schedule();schedule();
  return {playbackRate:rate.offset,connect:dest=>output.connect(dest),stop(when=c.currentTime){
    if(stopped)return;
    stopped=true;
    rate.stop(when);
    for(const [s,end] of live)if(end>when)s.stop(when);
  }};
}

// Load is independent of wheel speed. Keep playback alive across throttle
// lifts so the same grains continue through a quick reversal of effort.
export class MotorMix{
  constructor(audio,bus,profile,gain){
    this.audio=audio;this.bus=bus;this.profile=profile;this.gain=gain;
    this.layers=new Map();
  }
  drive(name,level,pitch,hz,tau){
    const a=this.audio,c=a.ctx,t=c.currentTime;
    if(a.muted || a.volume===0)level=0;
    let v=this.layers.get(name);
    if(!v){
      if(level<.004 || a.muted || a.volume===0)return;
      const rec=a.samples[path(name)];
      if(!rec)return;
      const bed=soundBed(c,rec,t,.16),tone=c.createBiquadFilter(),out=c.createGain();
      tone.frequency.value=hz;tone.Q.value=-3;out.gain.value=0;
      bed.playbackRate.value=pitch;
      bed.connect(tone).connect(out).connect(this.bus);
      this.layers.set(name,v={bed,tone,out,level:-1,pitch,hz,last:t});
    }
    if(level>.001)v.last=t;
    else if(t-v.last>2){this.release(v,t);this.layers.delete(name);return;}
    if(Math.abs(level-v.level)>.003 || (!level&&v.level)){
      v.out.gain.setTargetAtTime(level*this.gain,t,level>v.level?tau:tau*1.3);
      v.level=level;
    }
    if(Math.abs(pitch-v.pitch)>.009){v.bed.playbackRate.setTargetAtTime(pitch,t,tau);v.pitch=pitch;}
    if(Math.abs(hz-v.hz)>40){v.tone.frequency.setTargetAtTime(hz,t,tau);v.hz=hz;}
  }
  engine(rpm,effort){
    const p=this.profile,x=Math.max(0,Math.min(1,(effort-.04)/.96));
    const blend=Math.sin(x*Math.PI/2),r=Math.min(1,rpm);
    const speed=p.pitch*(.79+.26*r-.075*blend);
    this.drive(p.family,.71*blend,speed,p.hz*(.62+.38*blend),p.tau);
    if(p.family==='lug')this.drive('torque',(.18+.21*r)*Math.cos(x*Math.PI/2),speed,p.hz*.73,p.tau);
    return 1-.62*blend;
  }
  travel(v,firm,wet,grain,material,depth=0){
    const [bed,gain,cut]=surfaces[material]||surfaces.soil;
    const contact=this.profile.crawler ? .55 : this.profile.tyres;
    const ford=Math.min(1,depth*3.3);
    // Retire old surfaces even on boundaries with repeated reversals.
    for(const [name,layer] of this.layers){
      if(layer.rolling && name!==bed)this.drive(name,0,layer.pitch,layer.hz,.095);
    }
    this.drive(bed,contact*gain*Math.sqrt(v)*(1-.34*wet)*(1-.65*ford),
      .65+.44*v+.08*firm,Math.max(290,cut*(1-.42*wet-.34*ford)),.095);
    const l=this.layers.get(bed);
    if(l)l.rolling=true;
    this.drive('falls',.34*ford*v,.99-.25*ford,3500-2200*ford,.12);
  }
  release(v,t){
    v.out.gain.setTargetAtTime(0,t,.085);v.bed.stop(t+.54);
  }
  stop(){
    for(const v of this.layers.values())this.release(v,this.audio.ctx.currentTime);
    this.layers.clear();
  }
}
