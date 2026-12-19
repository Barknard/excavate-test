// Four equally spaced takes per file. Decode once, then start a fresh source
// for each actual contact. No audio service, timers or fixed playback cycle.
const banks = {
  // seconds per take, minimum gap, level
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

  // A change of direction alone shouldn't vent a valve every frame.
  pressure(owner, flow, bus, scale = 1) {
    if (flow > .48) owner.peakFlow = Math.max(owner.peakFlow || 0, flow);
    if (flow < .1 && owner.peakFlow) {
      this.play('valve', owner.peakFlow * scale, bus);
      owner.peakFlow = 0;
    }
  }
}
