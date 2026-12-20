// Four equally spaced takes per file. Decode once, then start a fresh source
// for each actual contact. No audio service, timers or fixed playback cycle.
const banks = {
  // seconds per take, minimum gap, level
  chain: [4.15,.6,.18],
  hoist: [4.15,.8,.14],
  valve: [1.1, 1.7, .082],
  splash: [1.1, .62, .19],
  mud: [.9, .55, .145],
  cut: [1.25, .85, .134],
  load: [1.5, 2, .096],
  river: [4, 2.9, 1.45], // through the existing low-level brook bus
};
const path = key => 'sounds/f-' + key + '.mp3';
export const fieldFiles = Object.keys(banks).map(path);

export class FieldAudio {
  constructor(audio) {
    this.audio = audio;
    this.last = {};
    this.next = {};
    this.active = 0;
  }

  play(key, strength, bus, pitch = 1) {
    const a = this.audio;
    if (!a.ready || a.muted || a.volume <= .01 || !bus || strength < .04 || this.active >= 5) return false;
    const t = a.ctx.currentTime;
    if (t < this.next[key]) return false;
    const buffer = a.samples[path(key)]?.buf;
    if (!buffer) return false;
    const [length, gap, level] = banks[key];
    const prev = this.last[key];
    const index = prev == null ? Math.floor(Math.random()*4) : (prev + 1 + Math.floor(Math.random()*3)) % 4;
    const river = key === 'river';
    const rate = Math.max(.84, Math.min(1.16, pitch * (.94 + Math.random()*.12)));
    const offset = index * length + (river ? Math.random()*.38 : 0);
    const duration = Math.min(buffer.duration - offset, river ? 3.5 : length - .012) / rate;
    if (duration < .2) return false;
    const src = a.ctx.createBufferSource(), g = a.ctx.createGain();
    src.buffer = buffer;
    src.playbackRate.value = rate;
    const v = Math.min(1, strength) * level * (.84 + Math.random()*.16);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(v, t + (river ? .7 : .009));
    g.gain.setValueAtTime(v, t + duration * (river ? .7 : .85));
    g.gain.linearRampToValueAtTime(0, t + duration);
    src.connect(g).connect(bus);
    src.onended = () => { g.disconnect(); this.active--; };
    src.start(t, offset);
    src.stop(t + duration);
    this.active++;
    this.last[key] = index;
    this.next[key] = t + gap * (1 + Math.random() * (river ? .28 : .55));
    return true;
  }

  // Real cutter and winch motion gates a separate, short region of a
  // different field take. Start and end are ramped, playback never loops.
  machinery(owner,key,strength,pitch){
    const a=this.audio;
    if(!owner || !a.ready)return;
    const t=a.ctx.currentTime,voice=owner.motionVoice;
    const moving=strength>.055 && !a.muted && a.volume>.01;
    if(voice && (!moving||voice.key!==key)){
      voice.g.gain.cancelScheduledValues(t);
      voice.g.gain.setTargetAtTime(0,t,.035);voice.src.stop(t+.18);
      owner.motionVoice=null;
    }
    if(!moving)return;
    const [length,,level]=banks[key];
    const gain=level*Math.min(1,strength),speed=Math.max(.75,Math.min(1.32,pitch||1));
    if(owner.motionVoice && t<voice.until){
      if(Math.abs(voice.pitch-speed)>.026){voice.src.playbackRate.setTargetAtTime(speed,t,.16);voice.pitch=speed;}
      if(t<voice.until-.18 && Math.abs(strength-voice.strength)>.07){
        voice.g.gain.setTargetAtTime(gain,t,.12);voice.strength=strength;
      }
      return;
    }
    const buffer=a.samples[path(key)]?.buf;
    if(!buffer||this.active>=6)return;
    const take=this.last[key]==null?Math.floor(Math.random()*4):(this.last[key]+1+Math.floor(Math.random()*3))%4;
    this.last[key]=take;
    const src=a.ctx.createBufferSource(),g=a.ctx.createGain(),dur=1.45+Math.random()*.91;
    src.buffer=buffer;src.playbackRate.value=speed;
    g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(gain,t+.095);
    g.gain.setValueAtTime(gain,t+dur-.16);g.gain.linearRampToValueAtTime(0,t+dur);
    src.connect(g).connect(owner.bus);
    const v=owner.motionVoice={src,g,key,strength,pitch:speed,until:t+dur-.16};
    this.active++;
    src.onended=()=>{g.disconnect();this.active--;if(owner.motionVoice===v)owner.motionVoice=null;};
    src.start(t,take*length+.14+Math.random()*.6);src.stop(t+dur);
  }

  // A change of direction alone shouldn't vent a valve every frame.
  pressure(owner, flow, bus, scale = 1) {
    if (flow > .48) owner.peakFlow = Math.max(owner.peakFlow || 0, flow);
    if (flow < .1 && owner.peakFlow) {
      this.play('valve', owner.peakFlow * scale, bus);
      owner.peakFlow = 0;
    }
  }
}
