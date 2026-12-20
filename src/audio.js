// Original Web Audio synthesis, machine recordings and event-driven accents.
import { MotorMix, soundBed, motorFiles, motorProfile, surfaces } from './motorsound.js';
import { FieldAudio, fieldFiles } from './fieldaudio.js';

export class Audio {
  constructor() {
    this.ctx = null;
    this.field = new FieldAudio(this);
    this.volume = 0.55;   // parent setting, 0..1 (always well under the device maximum)
    this.muted = false;
    this.ready = false;
  }

  // must be called from a touch or click
  unlock() {
    try {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
        this.build();
      }
      if (this.ctx.state !== 'running') this.ctx.resume();
    } catch (e) { /* sound is optional */ }
  }

  suspend() { try { this.ctx && this.ctx.state === 'running' && this.ctx.suspend(); } catch (e) { /* ignore */ } }
  resume() { try { this.ctx && this.ctx.state !== 'running' && this.ctx.resume(); } catch (e) { /* ignore */ } }

  setVolume(v) {
    this.volume = v;
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : v * 0.6, this.ctx.currentTime, 0.2);
  }

  build() {
    const c = this.ctx;
    this.limiter = c.createDynamicsCompressor();
    this.limiter.threshold.value = -20; this.limiter.knee.value = 12; this.limiter.ratio.value = 8;
    this.limiter.attack.value = 0.01; this.limiter.release.value = 0.3;
    this.master = c.createGain();
    this.master.gain.value = 0;
    this.master.connect(this.limiter).connect(c.destination);
    this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume * 0.6, c.currentTime, 0.3);
    // row 85: the excavator's own sounds go through mainBus, which fades and pans with where it is on screen
    [this.mainBus, this.mainPan] = this.spatialBus();
    this.outBus = this.mainBus;
    this.excMotor=new MotorMix(this,this.mainBus,motorProfile('excavator'),.8);

    // shared noise
    const len = c.sampleRate * 2;
    const buf = c.createBuffer(1, len, c.sampleRate);
    const d = buf.getChannelData(0);
    let b = 0;
    this.brown = c.createBuffer(1, len, c.sampleRate);
    const bd = this.brown.getChannelData(0);
    for (let i = 0; i < len; i++) { d[i] = Math.random() * 2 - 1; b = (b + 0.02 * d[i]) / 1.02; bd[i] = b * 3.5; }
    this.noise = buf;

    // ---- diesel engine ----
    // A six-cylinder diesel recorded into a loop in code: one exhaust pulse per firing with a little
    // cylinder-to-cylinder unevenness, a ringing engine block, and the injector clatter diesels are known for.
    // Playback speed is engine speed, so the whole sound rises and falls together like a real engine.
    this._voiceBufs = this.makeEngineBuffers();
    const [bodyBuf, clatBuf] = this._voiceBufs;
    this.eng = c.createGain(); this.eng.gain.value = 0;
    this.engBody = c.createBufferSource(); this.engBody.buffer = bodyBuf; this.engBody.loop = true;
    this.engClat = c.createBufferSource(); this.engClat.buffer = clatBuf; this.engClat.loop = true;
    this.engLP = c.createBiquadFilter(); this.engLP.type = 'lowpass'; this.engLP.frequency.value = 420; this.engLP.Q.value = 0.6;
    const peak = c.createBiquadFilter(); peak.type = 'peaking'; peak.frequency.value = 120; peak.gain.value = 5; peak.Q.value = 1.1;
    this.clatG = c.createGain(); this.clatG.gain.value = 0;
    const clatHP = c.createBiquadFilter(); clatHP.type = 'highpass'; clatHP.frequency.value = 900;
    this.engBody.connect(peak).connect(this.engLP).connect(this.eng);
    this.engClat.connect(clatHP).connect(this.clatG).connect(this.eng);
    // exhaust roar under load
    const roar = c.createBufferSource(); roar.buffer = this.brown; roar.loop = true;
    const roarLP = c.createBiquadFilter(); roarLP.type = 'lowpass'; roarLP.frequency.value = 380;
    this.roarG = c.createGain(); this.roarG.gain.value = 0;
    roar.connect(roarLP).connect(this.roarG).connect(this.eng);
    // turbo whistle, very faint
    this.turbo = c.createOscillator(); this.turbo.type = 'sine'; this.turbo.frequency.value = 1900;
    this.turboG = c.createGain(); this.turboG.gain.value = 0;
    this.turbo.connect(this.turboG).connect(this.eng);
    this.eng.connect(this.dst());
    for (const s of [this.engBody, this.engClat, roar, this.turbo]) s.start();
    this.rate = 0.85;

    // ---- hydraulics: gear-pump whine that rises with engine speed and flow, plus a strain note under load ----
    this.hyd = c.createGain(); this.hyd.gain.value = 0;
    this.hydOsc = c.createOscillator(); this.hydOsc.type = 'triangle'; this.hydOsc.frequency.value = 150;
    this.hydOsc2 = c.createOscillator(); this.hydOsc2.type = 'triangle'; this.hydOsc2.frequency.value = 301;
    const hydBP = c.createBiquadFilter(); hydBP.type = 'bandpass'; hydBP.frequency.value = 620; hydBP.Q.value = 2.5;
    this.hydBP = hydBP;
    const g2 = c.createGain(); g2.gain.value = 0.25;
    this.hydOsc.connect(hydBP); this.hydOsc2.connect(g2).connect(hydBP);
    hydBP.connect(this.hyd);
    this.hyd.connect(this.dst());
    this.hydOsc.start();
    this.hydOsc2.start();
    this.hydV = 0;
    this.lugS = 0; this.loadX = 0; this.strainX = 0; this.lugArmed = true; this.chuffT = -9; this.surgeT = -9;   // row 101
    this.chuffs = [];   // row 101: when the last chuffs sounded, fleet wide (at most CHUFF_PER_S a second)

    // ---- continuous noise voices: scrape, pour, finger, hose, tracks ----
    this.scrape = this.noiseVoice('bandpass', 1300, 0.9, 'lowpass', 3000);
    this.pourV = this.noiseVoice('lowpass', 2200, 0.7, 'highpass', 300);
    this.pumps = new Set();   // row 88: the machine voices whose pump hum is sounding now (at most PUMP_MAX)
    this.outBus = null;   // the finger and the hose are the child's own, so they stay in the middle
    this.finger = this.noiseVoice('bandpass', 2600, 0.8, 'lowpass', 5000);
    this.hose = this.noiseVoice('bandpass', 1900, 0.6, 'highpass', 500);
    this.trackT = 0; this.beepT = 0;
    this.ready = true;
    this.loadSamples();
  }

  noiseVoice(t1, f1, q1, t2, f2) {
    const c = this.ctx;
    const src = c.createBufferSource(); src.buffer = this.noise; src.loop = true;
    src.loopStart = Math.random(); // decorrelate voices
    const a = c.createBiquadFilter(); a.type = t1; a.frequency.value = f1; a.Q.value = q1;
    const b = c.createBiquadFilter(); b.type = t2; b.frequency.value = f2;
    const g = c.createGain(); g.gain.value = 0;
    src.connect(a).connect(b).connect(g).connect(this.dst());
    src.start(0, Math.random());
    return { g, a, b };
  }

  set(param, v, tc = 0.08) { if (this.ready) param.setTargetAtTime(v, this.ctx.currentTime, tc); }

  makeEngineBuffers() {
    const c = this.ctx, sr = c.sampleRate;
    const F0 = 50;                    // firings per second at playback rate 1 (1000 rpm, six cylinders)
    const firings = 6 * 24;
    const len = Math.round(firings / F0 * sr);
    const body = new Float32Array(len), clat = new Float32Array(len);
    let seed = 3;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const cylAmp = [1.0, 0.86, 0.97, 0.9, 1.04, 0.83];
    const cylJit = [0, 0.04, -0.03, 0.02, -0.05, 0.03];
    for (let n = 0; n < firings; n++) {
      const cyl = n % 6;
      const t0 = (n + cylJit[cyl]) / F0;
      const a = cylAmp[cyl] * (0.88 + rnd() * 0.24);
      const i0 = Math.round(t0 * sr);
      // exhaust pulse: a sharp pop and a short low ring of the engine block
      const L = Math.round(0.09 * sr);
      for (let k = 0; k < L; k++) {
        const t = k / sr;
        const v = a * (Math.exp(-t / 0.0035) * (rnd() * 2 - 1) * 0.9
          + Math.exp(-t / 0.02) * Math.sin(2 * Math.PI * 92 * t) * 0.8
          + Math.exp(-t / 0.045) * Math.sin(2 * Math.PI * 47 * t) * 0.5);
        body[(i0 + k) % len] += v;
      }
      // injector knock just before the pulse
      const ic = Math.round((t0 - 0.0015) * sr);
      const ca = (0.5 + rnd() * 0.5) * a;
      const CL = Math.round(0.012 * sr);
      for (let k = 0; k < CL; k++) {
        const t = k / sr;
        clat[((ic + k) % len + len) % len] += ca * Math.exp(-t / 0.0013) * ((rnd() * 2 - 1) * 0.6 + Math.sin(2 * Math.PI * 2650 * t) * 0.7 + Math.sin(2 * Math.PI * 4100 * t) * 0.3);
      }
    }
    // gentle low-pass on the body so it rumbles instead of buzzing, then normalise both
    let y = 0;
    for (let i = 0; i < len * 2; i++) { const k = i % len; y += (body[k] - y) * 0.18; if (i >= len) body[k] = y; }
    for (const arr of [body, clat]) { let m = 0; for (const v of arr) m = Math.max(m, Math.abs(v)); for (let i = 0; i < len; i++) arr[i] /= m || 1; }
    const mk = (arr) => { const b = c.createBuffer(1, len, sr); b.getChannelData(0).set(arr); return b; };
    return [mk(body), mk(clat)];
  }

  // ---------- engine ----------
  // rpm: 0 at idle .. 1 at full work speed. Hydraulic load (setHydraulics) makes the engine bark harder.
  setEngine(rpm, running) {
    if (!this.ready) return;
    this.place(this.mainPlace || (this.mainPlace = { last: [-1, 9] }), this.mainBus, this.mainPan, this.mainAt);
    const bump = this.revT ? Math.max(0, 1 - (this.ctx.currentTime - this.revT) / 1.4) : 0;
    const surge = Math.max(0, 1 - (this.ctx.currentTime - this.surgeT) / 0.7);
    rpm = Math.min(1.25, rpm + Math.sin(bump * Math.PI) * 0.75 + Math.sin(surge * Math.PI) * 0.25);
    const lug = this.lugS;   // row 101: working hard, the engine lugs: a touch lower, deeper and louder
    const load = Math.min(1, this.hydV * 0.8 + rpm * 0.4 + lug * 0.3);
    this.rate = (0.85 + rpm * 0.95) * (1 - LUG_PITCH * lug);
    if (!this.starting && !this.stopping) {
      this.set(this.engBody.playbackRate, this.rate, 0.35);
      this.set(this.engClat.playbackRate, this.rate, 0.35);
      this.set(this.eng.gain, running ? (0.5 + load * 0.25 + lug * 0.12) * (this.excRec ? 0.5 : 1) : 0, 0.2);
    }
    const base=this.excMotor.engine(rpm,running?Math.max(lug,this.hydV*.63):0);
    if (this.excRec) {
      const on = running && !this.starting && !this.stopping;
      this.set(this.excG.gain, on ? (0.5 + load * 0.3 + lug * 0.12) * this.excLevel * base : 0, on ? 0.3 : 0.25);
      this.set(this.excRec.playbackRate, (0.92 + rpm * 0.25) * (1 - LUG_PITCH * 0.8 * lug), 0.35);
    }
    this.set(this.engLP.frequency, 380 + load * 900 + rpm * 300 + lug * 200, 0.25);
    this.set(this.clatG.gain, running ? (0.22 + rpm * 0.1) * (this.excRec ? 0.3 : 1) : 0, 0.2);
    this.set(this.roarG.gain, running ? load * 0.35 : 0, 0.3);
    this.set(this.turbo.frequency, 1700 + rpm * 1500, 0.8);
    this.set(this.turboG.gain, running ? 0.004 + rpm * 0.012 : 0, 0.8);
    // the pump turns with the engine
    this.set(this.hydOsc.frequency, 150 * this.rate, 0.3);
    this.set(this.hydOsc2.frequency, 301 * this.rate, 0.3);
  }

  engineStart() {
    if (!this.ready) return;
    const c = this.ctx, t = c.currentTime;
    this.starting = true;
    this.stopping = false;
    // starter motor cranking against compression, then it catches, flares and settles to idle
    const st = c.createOscillator(); st.type = 'sawtooth'; st.frequency.value = 95;
    const stBP = c.createBiquadFilter(); stBP.type = 'bandpass'; stBP.frequency.value = 420; stBP.Q.value = 1.4;
    const stG = c.createGain(); stG.gain.value = 0;
    const crank = c.createOscillator(); crank.frequency.value = 5.5;
    const crankG = c.createGain(); crankG.gain.value = 0.05;
    crank.connect(crankG).connect(stG.gain);
    st.connect(stBP).connect(stG).connect(this.mainBus);
    stG.gain.setValueAtTime(0, t); stG.gain.linearRampToValueAtTime(0.07, t + 0.05); stG.gain.setValueAtTime(0.07, t + 0.85); stG.gain.linearRampToValueAtTime(0, t + 1.0);
    st.frequency.setValueAtTime(80, t); st.frequency.linearRampToValueAtTime(110, t + 0.9);
    st.start(t); crank.start(t); st.stop(t + 1.05); crank.stop(t + 1.05);
    const R = [this.engBody.playbackRate, this.engClat.playbackRate];
    for (const r of R) {
      r.cancelScheduledValues(t); r.setValueAtTime(0.25, t);
      r.linearRampToValueAtTime(0.35, t + 0.85);
      r.linearRampToValueAtTime(1.45, t + 1.25);
      r.linearRampToValueAtTime(0.85, t + 2.2);
    }
    const g = this.eng.gain;
    g.cancelScheduledValues(t); g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(0.12, t + 0.3);
    g.linearRampToValueAtTime(0.18, t + 0.85);
    g.linearRampToValueAtTime(0.95, t + 1.2);
    g.linearRampToValueAtTime(0.52, t + 2.2);
    setTimeout(() => { this.starting = false; }, 2300);
  }

  engineStop() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    this.stopping = true;
    for (const r of [this.engBody.playbackRate, this.engClat.playbackRate]) {
      r.cancelScheduledValues(t); r.setValueAtTime(r.value, t);
      r.linearRampToValueAtTime(0.6, t + 0.6);
      r.linearRampToValueAtTime(0.18, t + 1.7);
    }
    const g = this.eng.gain;
    g.cancelScheduledValues(t); g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(0.4, t + 0.8);
    g.linearRampToValueAtTime(0, t + 1.8);
    this.thump(t + 1.65, 0.3, 38);
    setTimeout(() => { this.stopping = false; }, 1900);
  }

  rev() {
    if (!this.ready || this.starting || this.stopping) return;
    this.revT = this.ctx.currentTime;
  }

  // v: how fast the arm is moving (0..1); strain: bucket pushing hard into the sand (0..1)
  setHydraulics(v, strain = 0) {
    if (!this.ready) return;
    this.hydV = v;
    const hr = !this.hydRec && v > 0.05 && this.samples && this.samples[SOUND_FILES.extra.hydraulics.f];
    if (hr) { this.hydRecG = this.ctx.createGain(); this.hydRecG.gain.value = 0; this.hydRec = this.recording(hr, this.ctx.currentTime); this.hydRec.connect(this.hydRecG).connect(this.mainBus); this.hydRecL = hr.level; this.hydJit = 0.96 + Math.random() * 0.08; this.wander(this.hydRec.playbackRate); }
    // row 88: the pump hum comes in only once the arm really moves, eases in and out, and stays well under the engine
    const pv = v > 0.15 ? (v - 0.15) / 0.85 : 0;
    if (this.hydRec) { this.set(this.hydRecG.gain, pv * 0.2 * this.hydRecL, pv > 0 ? 0.3 : 0.45); this.set(this.hydRec.playbackRate, (0.9 + pv * 0.14 - strain * 0.04) * this.hydJit, 0.4); }
    this.set(this.hyd.gain, pv * 0.04 * (this.hydRec ? 0.3 : 1), 0.3);
    this.set(this.hydBP.frequency, (300 + pv * 220 - strain * 40) * this.rate, 0.3);
    this.field.pressure(this, v, this.mainBus);
    this.strainX = strain || 0;
    return this.mainLug();   // row 101: true on the frame the excavator chuffs
  }

  // ---------- row 101: engine strain and exhaust chuff ----------
  // audio.setLoad(v): the excavator working hard beyond its digging (climbing, a full heavy bucket); v 0..1 as in
  // machineVoice's setLoad. Its digging strain already arrives through setHydraulics, so this is optional. Returns
  // true on the call where it chuffs, so the caller can show the exhaust puff at the same moment.
  setLoad(v) {
    this.loadX = Math.max(0, Math.min(1, v || 0));
    return this.mainLug();
  }

  mainLug() {
    if (!this.ready) return false;
    const want = Math.max(this.loadX, Math.min(1, this.strainX * 1.6));
    this.lugS += (want - this.lugS) * (want > this.lugS ? 0.12 : 0.05);
    const t = this.ctx.currentTime;
    if (this.lugS < LUG_REARM) this.lugArmed = true;
    if (!this.lugArmed || this.lugS < LUG_CHUFF || t < this.chuffT || this.starting || this.stopping || !this.chuffSlot(t)) return false;
    this.lugArmed = false; this.chuffT = t + CHUFF_GAP; this.surgeT = t;
    this.via(this.mainBus, () => this.chuff(t, 0.9 + this.lugS * 0.3, 0.85));
    return true;
  }

  // fleet-wide: a chuff may sound now if fewer than CHUFF_PER_S sounded in the last second (and then it counts)
  chuffSlot(t) {
    const q = this.chuffs;
    while (q.length && t - q[0] > 1) q.shift();
    if (q.length >= CHUFF_PER_S) return false;
    q.push(t);
    return true;
  }

  // one exhaust chuff: the diesel's breath out when the load comes on: a soft low puff of air, a little breath on top
  // and a faint low knock of the stack. Short and gentle, well under the engine. v about 1; pitch per machine.
  chuff(t, v = 1, pitch = 1) {
    this.field.play('load', v, this.dst(), pitch);
    const c = this.ctx;
    const s = c.createBufferSource(); s.buffer = this.brown;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.7;
    lp.frequency.setValueAtTime(420 * pitch, t); lp.frequency.exponentialRampToValueAtTime(140 * pitch, t + 0.4);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.001, 0.075 * v), t + 0.025);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    s.connect(lp).connect(g).connect(this.dst());
    s.start(t, Math.random()); s.stop(t + 0.55);
    this.burst(t + 0.005, 0.22, 'bandpass', 650 * pitch, 0.012 * v, 0.8, 0);
    this.thump(t, 0.03 * v, 52 * pitch);
  }

  setTracks(v, firmness=1, wet=0, material, depth) {
    if (!this.ready) return;
    this.excMotor.travel(v,firmness,wet,1,material,depth);
    const now = this.ctx.currentTime;
    if (v > 0.05) {
      // steel track shoes clanking over the rollers, now and then a squeal
      if (now > this.trackT) {
        this.trackT = now + (.114 + Math.random()*.075) / v;
        this.via(this.mainBus, () => { this.metal(now, .024*v*(.48+.52*firmness)*(1-.32*wet), .78+.32*firmness+Math.random()*.18, .07); if (Math.random() < .12*firmness) this.squeal(now, 0.012 * v); });
      }
      // travel alarm, kept soft
      if (!this.beepT || now > this.beepT) {
        this.beepT = now + 1.0;
        this.via(this.mainBus, () => this.beep(now, 0.022));
      }
    }
  }

  setScrape(v) { if (this.ready) this.set(this.scrape.g.gain, v * 0.086, 0.06); }
  setPour(v) { if (this.ready) this.set(this.pourV.g.gain, v * 0.2, 0.15); }
  setFinger(v) { if (this.ready) this.set(this.finger.g.gain, Math.min(1, v) * 0.09, 0.05); }
  setHose(v) {
    if (!this.ready) return;
    this.set(this.hose.g.gain, v * 0.16, 0.3);
    this.set(this.hose.a.frequency, 1700 + Math.random() * 500, 0.2);
  }

  clunk(v = 1) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    this.thump(t, 0.32 * v, 75);
    this.metal(t, 0.09 * v, 0.8, 0.3);
    this.burst(t, 0.07, 'bandpass', 700, 0.1 * v, 2.5, 0);
  }

  // the rock breaker's hammer (vehicles.js): a soft, muffled tap, a low knock with a short gritty tick on top
  hammerTap(v = 1) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    this.thump(t, 0.13 * v, 110);
    this.burst(t, 0.05, 'bandpass', 1500, 0.05 * v, 1.8, 0);
    this.metal(t, 0.025 * v, 1.4, 0.12);
  }

  // a struck steel plate: a few inharmonic partials that ring and die away
  metal(t, v, pitch = 1, dur = 0.25) {
    const c = this.ctx;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.001, v), t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    g.connect(this.dst());
    for (const [f, a] of [[287, 1], [691, 0.6], [1163, 0.45], [1721, 0.3], [2580, 0.2]]) {
      const o = c.createOscillator(); o.frequency.value = f * pitch * (0.98 + Math.random() * 0.04);
      const og = c.createGain(); og.gain.value = a;
      o.connect(og).connect(g); o.start(t); o.stop(t + dur + 0.02);
    }
    this.burst(t, 0.03, 'highpass', 2500, v * 0.6, 0.7, 0);
  }

  squeal(t, v) {
    const c = this.ctx;
    const o = c.createOscillator(); o.type = 'triangle';
    o.frequency.setValueAtTime(950 + Math.random() * 300, t); o.frequency.linearRampToValueAtTime(1150 + Math.random() * 300, t + 0.25);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(v, t + 0.05); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    o.connect(g).connect(this.dst()); o.start(t); o.stop(t + 0.32);
  }

  beep(t, v) {
    const c = this.ctx;
    // a real back-up alarm's beep when it has loaded (SOUND_FILES.extra.beep), kept as soft as the code-made one
    const rec = this.samples && this.samples[SOUND_FILES.extra.beep];
    if (rec) { this.playClip(rec, t, v * 3, 1); return; }
    const o = c.createOscillator(); o.type = 'square'; o.frequency.value = 1040;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2200;
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(v, t + 0.02);
    g.gain.setValueAtTime(v, t + 0.42); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.46);
    o.connect(lp).connect(g).connect(this.dst()); o.start(t); o.stop(t + 0.5);
  }

  tock() { // plastic cone knock
    if (!this.ready) return;
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(); o.type = 'triangle'; o.frequency.setValueAtTime(320, t); o.frequency.exponentialRampToValueAtTime(220, t + 0.12);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    o.connect(g).connect(this.dst()); o.start(t); o.stop(t + 0.2);
  }

  // two machines touching (contact.js): a soft, round rubber-bumper "bonk", a falling note with a muffled thud under it.
  // v 0..1 (how hard), pitch: a little higher for a rock or a log. Never more than about four a second.
  bonk(v = 1, pitch = 1) {
    if (!this.ready) return;
    const c = this.ctx, t = c.currentTime;
    if (t - (this.bonkAt || -9) < 0.25) return;
    this.bonkAt = t;
    const a = 0.1 * Math.max(0.2, Math.min(1, v)), f = 230 * pitch * (0.94 + Math.random() * 0.12);
    const o = c.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 0.55, t + 0.16);
    const o2 = c.createOscillator(); o2.type = 'triangle';
    o2.frequency.setValueAtTime(f * 2.02, t); o2.frequency.exponentialRampToValueAtTime(f * 1.1, t + 0.1);
    const g2 = c.createGain(); g2.gain.value = 0.25;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900;
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(a, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);
    o.connect(lp); o2.connect(g2).connect(lp); lp.connect(g).connect(this.dst());
    o.start(t); o2.start(t); o.stop(t + 0.3); o2.stop(t + 0.3);
    this.thump(t, 0.12 * v, 70);
  }

  valve() { // the hose tap turning
    if (!this.ready) return;
    this.burst(this.ctx.currentTime, 0.25, 'bandpass', 2400, 0.05, 6, 0);
  }

  sleepy() { // the only answer to a tap once the sun has set: a soft hush
    if (!this.ready) return;
    this.burst(this.ctx.currentTime, 0.6, 'lowpass', 600, 0.05, 0.7, 0);
  }

  whoosh() { // a quick-build scene growing (build.js): a soft rising whoosh of sand and three faint sparkles
    if (!this.ready) return;
    const c = this.ctx, t = c.currentTime;
    const s = c.createBufferSource(); s.buffer = this.noise; s.loop = true;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.2;
    f.frequency.setValueAtTime(260, t); f.frequency.exponentialRampToValueAtTime(1300, t + 1.4); f.frequency.exponentialRampToValueAtTime(500, t + 3);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.07, t + 0.9); g.gain.exponentialRampToValueAtTime(0.0001, t + 3.1);
    s.connect(f).connect(g).connect(this.dst()); s.start(t, Math.random()); s.stop(t + 3.2);
    [1568, 2093, 2637].forEach((hz, i) => {
      const at = t + 2.4 + i * 0.16, o = c.createOscillator(), og = c.createGain(); o.type = 'sine'; o.frequency.value = hz;
      og.gain.setValueAtTime(0.0001, at); og.gain.exponentialRampToValueAtTime(0.025, at + 0.01); og.gain.exponentialRampToValueAtTime(0.0001, at + 0.5);
      o.connect(og).connect(this.dst()); o.start(at); o.stop(at + 0.55);
    });
  }

  thump(t, v, f) {
    const c = this.ctx;
    const o = c.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(f * 1.6, t); o.frequency.exponentialRampToValueAtTime(f, t + 0.12);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.001, v), t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    o.connect(g).connect(this.dst()); o.start(t); o.stop(t + 0.4);
  }

  burst(t, dur, type, f, v, q, wobble) {
    const c = this.ctx;
    const s = c.createBufferSource(); s.buffer = this.noise;
    const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
    if (wobble) { const l = c.createOscillator(); l.frequency.value = wobble; const lg = c.createGain(); lg.gain.value = f * 0.3; l.connect(lg).connect(fl.frequency); l.start(t); l.stop(t + dur + 0.05); }
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.001, v), t + Math.min(0.03, dur / 3));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(fl).connect(g).connect(this.dst());
    s.start(t, Math.random()); s.stop(t + dur + 0.05);
  }

  // a machine's horn: a soft two-note toot, never loud
  horn(pitch = 1, gain = 0.5) {
    if (!this.ready) return;
    const c = this.ctx, t = c.currentTime;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1300;
    const g = c.createGain(); g.gain.value = 0;
    lp.connect(g).connect(this.dst());
    const v = 0.035 * (0.6 + gain);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(v, t + 0.03);
    g.gain.setValueAtTime(v, t + 0.17); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    g.gain.setValueAtTime(0.0001, t + 0.28); g.gain.exponentialRampToValueAtTime(v, t + 0.31);
    g.gain.setValueAtTime(v, t + 0.5); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.58);
    for (const f of [392 * pitch, 494 * pitch]) {
      const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = f;
      o.connect(lp); o.start(t); o.stop(t + 0.62);
    }
  }

  // a rubber duck being squeezed: a quiet squeak
  squeak() {
    if (!this.ready) return;
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(); o.type = 'triangle';
    o.frequency.setValueAtTime(1050, t); o.frequency.linearRampToValueAtTime(1450, t + 0.07); o.frequency.linearRampToValueAtTime(1150, t + 0.16);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.03, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    o.connect(g).connect(this.dst()); o.start(t); o.stop(t + 0.2);
  }

  // a small animal tapped (animals.js): one quiet, soft call. shape 0 a rising peep, 1 a two-note chirp, 2 a low
  // wobbly bleat or croak, 3 a soft quack, 4 a hawk's far-off "kee-ah"; pitch 1 is middle, small animals higher
  animal(pitch = 1, shape = 0) {
    if (!this.ready || this.muted) return;
    const c = this.ctx, t = c.currentTime, f = 620 * pitch, fr = (o, at, v) => o.frequency.setValueAtTime(v, at);
    const dur = [0.16, 0.2, 0.32, 0.15, 0.55][shape] || 0.16, peak = shape === 2 || shape === 3 ? 0.022 : 0.028;
    const o = c.createOscillator(), g = c.createGain(), lp = c.createBiquadFilter();
    o.type = shape === 3 ? 'sawtooth' : shape === 0 || shape === 4 ? 'sine' : 'triangle';
    lp.type = 'lowpass'; lp.frequency.value = shape === 3 ? f * 1.8 : Math.min(6000, f * 4); lp.Q.value = shape === 3 ? 4 : 0.7;
    if (shape === 0) { fr(o, t, f * 0.9); o.frequency.exponentialRampToValueAtTime(f * 1.3, t + 0.12); }
    else if (shape === 1) { fr(o, t, f * 1.2); fr(o, t + 0.09, f * 1.4); }
    else if (shape === 2 || shape === 3) {
      fr(o, t, f * 0.5); o.frequency.linearRampToValueAtTime(f * 0.42, t + dur);
      const lfo = c.createOscillator(), lg = c.createGain(); lfo.frequency.value = shape === 2 ? 17 : 30; lg.gain.value = f * 0.03;
      lfo.connect(lg).connect(o.frequency); lfo.start(t); lfo.stop(t + dur + 0.05);
    } else { fr(o, t, f * 1.5); o.frequency.exponentialRampToValueAtTime(f * 0.95, t + dur); }
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + 0.025);
    if (shape === 1) { g.gain.exponentialRampToValueAtTime(0.002, t + 0.08); g.gain.exponentialRampToValueAtTime(peak, t + 0.11); }
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(lp).connect(g).connect(this.dst()); o.start(t); o.stop(t + dur + 0.05);
  }

  // ---------- walkie-talkie ----------
  // One line of machine radio chatter: a click and a soft squelch, a little burst of chipmunk babble (no real words:
  // buzzy vowels with pitch glides through two formant filters), squeezed into a narrow "radio" band with a touch of
  // fuzz and crackle, then a squelch tail and a click off. Every node is made for this one line and let go when it
  // ends (radioLive counts lines still sounding). It sits under the machines, through the same master and limiter.
  //   pitch: the speaker's voice (1 middle, small machines higher, big ones lower)
  //   syl: how many syllables (about eight a second)   tone: 'ask' rises at the end, 'tell' falls a little,
  //   'ok' is a short two-note "roger"   gain: 0..1 extra quietness
  //   returns how long the line lasts in seconds (0 when there is no sound to make)
  radioTalk({ pitch = 1, syl = 7, tone = 'tell', gain = 1 } = {}) {
    if (!this.ready || this.muted || this.volume <= 0.01) return 0;
    const c = this.ctx, R = Math.random, t0 = c.currentTime + 0.02;
    // the plan: syllables with their vowel, start and end pitch
    const VOW = [[800, 1250], [500, 1850], [330, 2250], [520, 950], [360, 820], [650, 1650]];
    const n = tone === 'ok' ? 2 : Math.max(3, syl | 0);
    const f0 = 300 * pitch * (0.94 + R() * 0.12);
    const plan = [];
    let t = t0 + 0.13;   // after the click and the squelch
    for (let k = 0; k < n; k++) {
      let d = tone === 'ok' ? (k ? 0.17 : 0.11) : 0.07 + R() * 0.055;
      if (tone !== 'ok' && k === n - 1) d += 0.05;
      let a = f0 * (0.9 + R() * 0.32), b = a * (0.86 + R() * 0.3);
      if (tone === 'ok') { a = f0 * (k ? 1.08 : 1.22); b = f0 * (k ? 0.8 : 1.16); }
      else if (k === n - 1) b = tone === 'ask' ? a * 1.45 : a * 0.84;
      plan.push({ t, d, v: VOW[(R() * VOW.length) | 0], a, b, cons: tone !== 'ok' && R() < 0.55 });
      t += d + 0.026 + R() * 0.03;
    }
    const tEnd = t + 0.13;
    // the radio: a narrow band and a soft fuzz
    if (!this.radioCurve) {
      const cv = new Float32Array(256);
      for (let i = 0; i < 256; i++) { const x = i / 127.5 - 1; cv[i] = Math.tanh(1.6 * x) / Math.tanh(1.6); }
      this.radioCurve = cv;
    }
    const out = c.createGain(); out.gain.value = 0.05 * gain;
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 480; hp.Q.value = 0.7;
    const sh = c.createWaveShaper(); sh.curve = this.radioCurve;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3000; lp.Q.value = 1.2;
    hp.connect(sh).connect(lp).connect(out).connect(this.dst());
    // the voice: one buzzy oscillator with a little wobble, through two formants
    const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f0;
    const vib = c.createOscillator(); vib.frequency.value = 6.5 + R() * 3;
    const vg = c.createGain(); vg.gain.value = f0 * 0.035;
    vib.connect(vg).connect(o.frequency);
    const F1 = c.createBiquadFilter(); F1.type = 'bandpass'; F1.Q.value = 4;
    const F2 = c.createBiquadFilter(); F2.type = 'bandpass'; F2.Q.value = 6;
    const g2 = c.createGain(); g2.gain.value = 0.7;
    const env = c.createGain(); env.gain.value = 0;
    o.connect(F1).connect(env); o.connect(F2).connect(g2).connect(env);
    env.connect(hp);
    // the noise: the clicks, the squelch, consonants and the odd crackle, all on one envelope
    const ns = c.createBufferSource(); ns.buffer = this.noise; ns.loop = true;
    const nbp = c.createBiquadFilter(); nbp.type = 'bandpass'; nbp.frequency.value = 2600; nbp.Q.value = 0.6;
    const ng = c.createGain(); ng.gain.value = 0;
    ns.connect(nbp).connect(ng).connect(hp);
    const V = 1, HISS = 0.035, SQ = 0.3;
    const e = env.gain, q = ng.gain;
    e.setValueAtTime(0, t0);
    q.setValueAtTime(0, t0); q.linearRampToValueAtTime(0.8, t0 + 0.003); q.linearRampToValueAtTime(0, t0 + 0.012);   // click on
    q.linearRampToValueAtTime(SQ, t0 + 0.035); q.linearRampToValueAtTime(HISS, t0 + 0.11);                          // squelch
    const S = 1.3 * (0.9 + R() * 0.2);   // chipmunk formants
    for (const s of plan) {
      o.frequency.setValueAtTime(s.a, s.t); o.frequency.linearRampToValueAtTime(s.b, s.t + s.d);
      F1.frequency.setValueAtTime(s.v[0] * S, s.t); F2.frequency.setValueAtTime(s.v[1] * S, s.t);
      e.setValueAtTime(0, s.t); e.linearRampToValueAtTime(V, s.t + 0.014);
      e.setValueAtTime(V, s.t + s.d - 0.028); e.linearRampToValueAtTime(0, s.t + s.d);
      if (s.cons) { q.setValueAtTime(HISS, s.t - 0.012); q.linearRampToValueAtTime(0.32, s.t - 0.005); q.linearRampToValueAtTime(HISS, s.t + 0.02); }
      const gap = s.t + s.d + 0.006;
      if (R() < 0.3) { q.setValueAtTime(0.5, gap); q.setValueAtTime(HISS, gap + 0.004); }   // a crackle
    }
    q.setValueAtTime(HISS, tEnd - 0.125); q.linearRampToValueAtTime(SQ * 0.7, tEnd - 0.11);                  // squelch tail
    q.linearRampToValueAtTime(0, tEnd - 0.02);
    q.linearRampToValueAtTime(0.6, tEnd - 0.017); q.linearRampToValueAtTime(0, tEnd - 0.008);               // click off
    for (const s of [o, vib, ns]) { s.start(t0); s.stop(tEnd); }
    this.radioLive = (this.radioLive || 0) + 1;
    o.onended = () => {
      this.radioLive--;
      for (const nd of [out, hp, sh, lp, o, vib, vg, F1, F2, g2, env, ns, nbp, ng]) { try { nd.disconnect(); } catch (err) { /* ignore */ } }
    };
    return tEnd - t0 + 0.02;
  }

  // soft rain: a hiss of fine drops over a low patter, 0..1
  setRain(v) {
    if (!this.ready) return;
    if (!this.rainG) {
      if (v <= 0) return;
      const c = this.ctx;
      const src = c.createBufferSource(); src.buffer = this.noise; src.loop = true;
      const hp = c.createBiquadFilter(); hp.type = 'bandpass'; hp.frequency.value = 3200; hp.Q.value = 0.4;
      const low = c.createBufferSource(); low.buffer = this.brown; low.loop = true;
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 500;
      const lg = c.createGain(); lg.gain.value = 0.35;
      this.rainG = c.createGain(); this.rainG.gain.value = 0;
      src.connect(hp).connect(this.rainG);
      low.connect(lp).connect(lg).connect(this.rainG);
      this.rainG.connect(this.dst());
      src.start(); low.start(0, Math.random());
      this.rainV = 0;
    }
    if (Math.abs(v - this.rainV) < 0.01) return;
    this.rainV = v;
    this.set(this.rainG.gain, v * 0.03, 0.3);
  }

  // the evening: everything fades to quiet
  fadeAll(target, tc = 1.5) { if (this.ready) this.set(this.master.gain, target, tc); }

  // ---------- row 69: the sound of the ground or thing a machine is working ----------
  // Where the view is, so far-off work sounds quieter (main.js calls it with the camera's target and the width of
  // ground in view; until it does, everything plays at full level). Cheap: three numbers.
  // rx, rz: the ground direction that is screen right (main.js's camera looks from +x +z, so right is (+x, -z)).
  listenAt(x, z, span, rx = Math.SQRT1_2, rz = -Math.SQRT1_2) { this.lx = x; this.lz = z; this.lspan = Math.max(4, span || 40); this.lrx = rx; this.lrz = rz; }

  // ---------- row 85: sound follows the camera ----------
  // Where a sound is against the view: g, how loud for its distance from the middle of the view (a machine at the
  // screen's edge is about 0.6, far off ones settle at SPATIAL_FLOOR, never silent), and pan, left -1 .. right 1 by
  // where it is on screen, kept short of the hard edges so no sound sits in one ear. null before main.js says where
  // the view is, or when the source has no place.
  spatial(x, z) {
    if (this.lx == null || x == null || z == null || !Number.isFinite(x) || !Number.isFinite(z)) return null;
    const dx = x - this.lx, dz = z - this.lz, span = this.lspan;
    const d = Math.sqrt(dx * dx + dz * dz) / (span * 0.7);
    const g = SPATIAL_FLOOR + (1 - SPATIAL_FLOOR) / (1 + d * d);
    const side = (dx * (this.lrx ?? Math.SQRT1_2) + dz * (this.lrz ?? -Math.SQRT1_2)) / (span * 0.55);
    return { g, pan: Math.max(-1, Math.min(1, side)) * SPATIAL_PAN };
  }

  // a gain (and a stereo panner where the browser has one) on its way to the master: one per moving sound source
  spatialBus() {
    const c = this.ctx;
    const bus = c.createGain(); bus.gain.value = 1;
    const pan = typeof c.createStereoPanner === 'function' ? c.createStereoPanner() : null;
    if (pan) bus.connect(pan).connect(this.master); else bus.connect(this.master);
    return [bus, pan];
  }

  // move a source's bus to where `at` is ({ x, z }, e.g. a machine's position, read live) or [x, z]; only touches the
  // audio graph when the level or the pan has really changed, so it is cheap to call every frame
  place(st, bus, pan, at) {
    if (!bus || !at) return;
    const x = Array.isArray(at) ? at[0] : at.x, z = Array.isArray(at) ? at[1] : at.z;
    const sp = this.spatial(x, z);
    if (!sp) return;
    const L = st.last;
    if (Math.abs(sp.g - L[0]) > 0.02) { L[0] = sp.g; this.set(bus.gain, sp.g, 0.15); }
    if (pan && Math.abs(sp.pan - L[1]) > 0.02) { L[1] = sp.pan; this.set(pan.pan, sp.pan, 0.15); }
  }

  // where the excavator's own sounds come from: its position (read live), e.g. audio.setMainAt(excavator.root.position)
  setMainAt(at) { this.mainAt = at || null; }

  // where a helper's sound goes: the master, or (inside via) the bus of the machine making it
  dst() { return this.outBus || this.master; }
  via(bus, fn) { const o = this.outBus; this.outBus = bus || null; try { fn(); } finally { this.outBus = o; } }

  // The cut solver reports the dominant material actually removed. Limit
  // contacts per patch so a bucket's three teeth sound like a single bite.
  bite(x,z,kind,amount,wet){
    if(!this.ready || this.muted || this.volume<=.01 || !surfaces[kind])return;
    const t=this.ctx.currentTime;
    if(t<(this.nextBite||0))return;
    const where=this.spatial(x,z);
    if(where && where.g<.23)return;
    const [,,cut,bank,pitch,length,impacts]=surfaces[kind];
    const v=Math.min(1,.38+Math.sqrt(amount)*.54)*(where?.g??1);
    const dur=length*(.8+.38*Math.random());
    this.nextBite=t+.055+dur*(.71+.35*Math.random());
    const files=SOUND_FILES.touch[bank];
    const rec=this.samples[files?files[Math.floor(Math.random()*files.length)]:'sounds/f-'+bank+'.mp3'];
    const c=this.ctx,tone=c.createBiquadFilter();
    tone.frequency.value=Math.max(360,cut*(1.65-.85*wet));
    const pan=c.createStereoPanner?.();
    if(pan){pan.pan.value=where?.pan||0;tone.connect(pan).connect(this.master);}
    else tone.connect(this.master);
    this.via(tone,()=>{
      if(rec)this.playSlice(rec,t,v*(files ? .105 : .3),dur,pitch*(1-.13*wet));
      this.sweep(t,dur,cut,Math.max(240,cut*.48),1.1,v*.037);
      if(impacts)this.crunch(t,impacts,dur*.68,cut,v*.021);
      else if(wet>.35)this.sweep(t,dur,590,160,3,v*.055,this.brown);
    });
  }

  travelContact(machine, distance, depth) {
    const state = machine.heft?.state;
    const key = depth >= .008 ? 'water' :
      state === 'mud' || state === 'soupy' || state === 'slick' ? 'mud' : null;
    if (machine.lastSurface !== key) {
      machine.lastSurface = key;
      machine.nextContact = 0;
    }
    if (!key || !this.ready || (machine.nextContact -= distance) > 0) return;
    machine.nextContact = .56 + Math.random() * .82;
    const { x, z } = machine.root.position;
    this.touch(key, x, z, key === 'water' ? Math.min(.95, .21 + depth * 3) : .34 + .25 * (machine.slip || 0),null,1.2-Math.min(.53,depth*1.3));
  }

  // audio.touch(kind, x, z, strength): a machine (or a falling tree, a dropped log) touches something and it makes its
  // own short sound. kind: 'sand' | 'soil' | 'dirt' | 'grass' | 'gravel' | 'rock' | 'redrock' | 'clay' | 'mud' |
  // 'snow' | 'water' | 'tree' (a creak) | 'treefall' (a tree coming down) | 'log' (a log or trunk set down) | 'wood'
  // (chips, a branch). x, z: where, in world units (for how far away it is). strength 0..1: how hard.
  // Safe to call every frame from many machines: each kind sounds at most every TOUCH_GAP seconds, at most
  // TOUCH_MAX at once, and nothing happens before the sound is unlocked. Unknown kinds are ignored.
  // state (optional): materials.js feelOf(kind, wet).state, so the sound matches what particles.worked shows: dry and
  // damp ground keeps its own sound, soupy / mud / slick ground squelches (clay keeps its thicker squelch), slush is
  // wet snow, soaked sand or soil sounds duller, and flooded ground (standing water) splashes.
  touch(kind, x = null, z = null, strength = 0.6, state = null, impactPitch=1) {
    if (!this.ready || this.muted || this.volume <= .01) return false;
    let k = TOUCH_ALIAS[kind] || kind;
    if (state && TOUCH[k] && !TOUCH_SOLID[k]) {
      if (state === 'flooded') k = 'water';
      else if (state === 'slush') k = 'slush';
      else if (state === 'soupy' || state === 'mud' || state === 'slick') k = k === 'clay' ? 'clay' : 'mud';
      else if (state === 'soaked' && k === 'sand') k = 'soil';
    }
    const spec = TOUCH[k];
    if (!spec) return false;
    const c = this.ctx, t = c.currentTime;
    if (!this.touchAt) { this.touchAt = {}; this.touchEnds = []; }
    if (t < (this.touchAt[k] || 0)) return false;
    this.touchEnds = this.touchEnds.filter((e) => e > t);
    if (this.touchEnds.length >= TOUCH_MAX) return false;
    let v = Math.max(0, Math.min(1, +strength || 0));
    if (this.lx !== undefined && x !== null && z !== null) {
      const d = Math.hypot(x - this.lx, z - this.lz) / (this.lspan * 0.6);
      v *= 1 / (1 + d * d);
    }
    if (v < 0.04) return false;
    this.touchAt[k] = t + spec.gap * (0.8 + Math.random() * 0.4);
    this.touchEnds.push(t + spec.dur);
    const accent = k === 'water' ? 'splash' : k === 'mud' ? 'mud' : null;
    const recs = (SOUND_FILES.touch[k] || []).map((f) => this.samples[f]).filter(Boolean);
    const rec = recs.length ? recs[Math.floor(Math.random() * recs.length)] : null;
    // pan it to where it is on screen (one short-lived panner, only when it is off to one side)
    const sp = x != null && this.lx != null && typeof c.createStereoPanner === 'function' ? this.spatial(x, z) : null;
    let pn = null;
    if (sp && Math.abs(sp.pan) > 0.05) { pn = c.createStereoPanner(); pn.pan.value = sp.pan; pn.connect(this.master); setTimeout(() => { try { pn.disconnect(); } catch (e) { /* gone */ } }, (Math.max(spec.dur, rec ? rec.buf.duration / 0.9 : 0) + 0.5) * 1000); }
    this.via(pn, () => {
      if (accent && this.field.play(accent, v, this.dst(),impactPitch)) return;
      if (rec && spec.slice) this.playSlice(rec, t, v * (spec.rec || 0.5), spec.dur);
      else if (rec) this.playClip(rec, t, v * (spec.rec || 0.5), (spec.rate || 1)*impactPitch);
      else spec.play(this, t, v);
    });
    return true;
  }

  // ---------- real recordings (sounds/) ----------
  // Fetched and decoded one at a time after the first tap, common sounds first, so start-up stays quick on the iPad;
  // until a file has loaded (or if it never does, e.g. offline before the first visit), the code-made sound plays.
  // this.samples[path] = { buf, level } where level evens out how loud each recording is (SOUND_LEVEL).
  loadSamples() {
    this.samples = this.samples || {};
    if (this.samplesStarted || typeof fetch !== 'function') return;
    this.samplesStarted = true;
    const one = (e) => (e && typeof e === 'object' ? e.f : e);
    const files = [...new Set([SOUND_FILES.machine.excavator.f, SOUND_FILES.extra.hydraulics.f, ...motorFiles, ...fieldFiles,
      ...Object.values(SOUND_FILES.machine).map(one), ...Object.values(SOUND_FILES.touch).flat(), ...Object.values(SOUND_FILES.extra).map(one)])].filter(Boolean);
    const base = (typeof document !== 'undefined' && document.baseURI) || '';
    const next = (i) => {
      if (i >= files.length) return;
      const f = files[i];
      fetch(base ? new URL(f, base).href : f).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(r.status)))
        .then((ab) => new Promise((res, rej) => { const p = this.ctx.decodeAudioData(ab, res, rej); if (p && p.then) p.then(res, rej); }))
        .then((buf) => {
          this.samples[f] = { buf, level: SOUND_LEVEL[f] || 1, len: SOUND_LOOP_LEN[f] || 0 };
          if (SOUND_FILES.machine.excavator && f === SOUND_FILES.machine.excavator.f) this.excavatorRecording(this.samples[f]);
        })
        .catch(() => { /* keep the code-made sound */ })
        .then(() => setTimeout(() => next(i + 1), 60));
    };
    next(0);
  }

  // Slow modulation on top of the shared RPM signal.
  wander(rate) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.type = 'sine'; o.frequency.value = 0.11 + Math.random() * 0.09; g.gain.value = 0.015;
    o.connect(g).connect(rate); o.start(c.currentTime);
    return o;
  }

  recording(rec,t) {
    return soundBed(this.ctx,rec,t,SOUND_PAD);
  }

  // the excavator's own recording, once loaded: it carries the engine and the code-made diesel sits under it
  excavatorRecording(rec) {
    if (this.excRec || !this.ready) return;
    const c = this.ctx;
    this.excG = c.createGain(); this.excG.gain.value = 0;
    this.excRec = this.recording(rec, c.currentTime + 0.05);
    this.excRec.connect(this.excG).connect(this.mainBus);
    this.excLevel = rec.level;
    this.wander(this.excRec.playbackRate);
  }

  // one whole short recording (a rock landing, a log thud, a squelch), a touch faster or slower each time
  playClip(rec, t, v, rate) {
    const c = this.ctx, b = rec.buf;
    const s = c.createBufferSource(); s.buffer = b; s.playbackRate.value = rate * (0.92 + Math.random() * 0.16);
    const g = c.createGain(); g.gain.value = Math.max(0.0001, v * rec.level);
    s.connect(g).connect(this.dst()); s.start(t); s.stop(t + b.duration / s.playbackRate.value + 0.05);
  }

  // one short piece of a recording (a material being worked): a random stretch with soft edges and a little pitch
  // wobble, so the same file never sounds the same twice
  playSlice(rec, t, v, dur, pitch=1) {
    const c = this.ctx, b = rec.buf;
    const rate=pitch*(.92+Math.random()*.16);
    const len = Math.min(b.duration/rate, Math.max(0.15, dur));
    const off = Math.random() * Math.max(0, b.duration - len*rate);
    const s = c.createBufferSource(); s.buffer = b; s.playbackRate.value = rate;
    const g = c.createGain(); const a = Math.max(0.001, v * rec.level);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(a, t + 0.015);
    g.gain.setValueAtTime(a, t + len * 0.6); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    s.connect(g).connect(this.dst()); s.start(t, off); s.stop(t + len + 0.05);
  }

  // a band of noise whose centre glides from f0 to f1 (squelch, splash, creak); v is the peak level
  sweep(t, dur, f0, f1, q, v, buf = this.noise) {
    const c = this.ctx;
    const s = c.createBufferSource(); s.buffer = buf;
    const fl = c.createBiquadFilter(); fl.type = 'bandpass'; fl.Q.value = q;
    fl.frequency.setValueAtTime(f0, t); fl.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.001, v), t + Math.min(0.04, dur / 4));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(fl).connect(g).connect(this.dst());
    s.start(t, Math.random()); s.stop(t + dur + 0.05);
  }

  // a cluster of tiny clicks: grains of gravel or crusted snow knocking together
  crunch(t, n, spread, f, v) {
    for (let i = 0; i < n; i++) this.burst(t + Math.random() * spread, 0.02 + Math.random() * 0.025, 'bandpass', f * (0.7 + Math.random() * 0.6), v * (0.5 + Math.random() * 0.5), 1.6, 0);
  }

  // a wooden creak: a slow buzzy tone dragged through a narrow band, the sound of fibres giving way
  creak(t, dur, f, v) {
    const c = this.ctx;
    const o = c.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(f, t); o.frequency.linearRampToValueAtTime(f * (0.75 + Math.random() * 0.2), t + dur);
    const lfo = c.createOscillator(); lfo.frequency.value = 9 + Math.random() * 6;
    const lg = c.createGain(); lg.gain.value = f * 0.08; lfo.connect(lg).connect(o.frequency);
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f * 4; bp.Q.value = 6;
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.001, v), t + dur * 0.3);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(bp).connect(g).connect(this.dst());
    o.start(t); lfo.start(t); o.stop(t + dur + 0.05); lfo.stop(t + dur + 0.05);
  }

  // a few water drops landing after a splash
  drops(t, n, v) {
    const c = this.ctx;
    for (let i = 0; i < n; i++) {
      const at = t + 0.08 + Math.random() * 0.35, f = 700 + Math.random() * 900;
      const o = c.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(f, at); o.frequency.exponentialRampToValueAtTime(f * 1.8, at + 0.05);
      const g = c.createGain(); g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(Math.max(0.001, v * (0.4 + Math.random() * 0.6)), at + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.07);
      o.connect(g).connect(this.dst()); o.start(at); o.stop(at + 0.09);
    }
  }

  // a truck's air brakes letting go when it stops: a soft hiss, never a blast
  airHiss(t, gain = 0.5) {
    if (!this.ready) return;
    const rec = this.samples && this.samples[SOUND_FILES.extra.airbrake];
    if (rec) { this.playClip(rec, t, 0.1 * (0.5 + gain), 1); return; }
    this.burst(t, 0.9, 'highpass', 3200, 0.022 * (0.5 + gain), 0.7, 0);
    this.burst(t + 0.05, 0.6, 'bandpass', 5200, 0.012 * (0.5 + gain), 1.2, 0);
  }

  // The part of a machine that sounds like that machine and no other (MACHINE_SOUND extra). Built with the voice, so
  // it only exists while the engine runs. Returns { update(t, gain, rpm, work, move), stop(t) } or null.
  extraLayer(type, pitch = 1) {
    if (!type) return null;
    const c = this.ctx, t0 = c.currentTime, A = this;
    const g = c.createGain(); g.gain.value = 0; g.connect(this.dst());
    const srcs = [];
    let last = -1, sloshT = t0 + 2;
    const lvl = (v, tc = 0.2) => { if (Math.abs(v - last) > 0.0008) { last = v; g.gain.setTargetAtTime(v, c.currentTime, tc); } };
    const noise = (buf, ftype, f, q) => {
      const s = c.createBufferSource(); s.buffer = buf; s.loop = true;
      const fl = c.createBiquadFilter(); fl.type = ftype; fl.frequency.value = f; fl.Q.value = q;
      s.connect(fl).connect(g); s.start(t0, Math.random()); srcs.push(s); return fl;
    };
    const osc = (wave, f, ftype, ff, q) => {
      const o = c.createOscillator(); o.type = wave; o.frequency.value = f;
      const fl = c.createBiquadFilter(); fl.type = ftype; fl.frequency.value = ff; fl.Q.value = q;
      o.connect(fl).connect(g); o.start(t0); srcs.push(o); return o;
    };
    let update;
    if (type === 'drum') {
      // the mixer's drum turning: a deep churning roll that swells once a turn, and now and then a slosh of concrete
      noise(this.brown, 'bandpass', 150, 1.1);
      const lfo = c.createOscillator(); lfo.frequency.value = 0.55;
      const lg = c.createGain(); lg.gain.value = 0;
      lfo.connect(lg).connect(g.gain); lfo.start(t0); srcs.push(lfo);
      update = (t, gain) => {
        lvl(gain * 0.07, 0.5); lg.gain.setTargetAtTime(gain * 0.035, t, 0.5);
        if (t > sloshT) { sloshT = t + 1.6 + Math.random() * 1.6; A.sweep(t, 0.6, 500, 220, 1.4, 0.02 * gain * 2, A.brown); }
      };
    } else if (type==='mill' || type==='auger' || type==='chips' || type==='feet') {
      const chip=type==='chips', drill=type==='auger', pads=type==='feet';
      const pitch0=chip?138:drill?72:pads?34:95;
      const motor=osc(pads?'triangle':'sawtooth',pitch0,'lowpass',pads?140:chip?310:610,.72);
      const hiss=noise(chip?this.noise:this.brown,'bandpass',chip?2500:660,1.3);
      let next=t0;
      update=(t,gain,r,work,move)=>{
        const drive=drill ? work : work*Math.min(1,move*3);
        lvl(gain*drive*(pads ? .12:chip ? .035:.042),.085);
        if(t<next || drive<.02) return;
        next=t+.054;
        motor.frequency.setTargetAtTime(pitch0*pitch*(.87+.62*r-.13*drive),t,.08);
        hiss.frequency.setTargetAtTime((chip?2500:drill?790:pads?180:1340)*(.87+Math.random()*.26),t,.06);
      };
    } else if (type === 'vibe') {
      // the roller's vibrating drum: a low, even hum under the engine while it rolls
      osc('sawtooth', 31 * pitch, 'lowpass', 150, 0.8);
      osc('square', 62 * pitch, 'lowpass', 220, 0.6);
      update = (t, gain, r, work, move) => lvl(gain * 0.09 * Math.min(1, move * 2.5));
    } else if (type === 'pump') {
      // the water truck's pump: a smooth whir with a little rushing water in it, while it sprays
      const o = osc('triangle', 290 * pitch, 'lowpass', 900, 0.7);
      noise(this.noise, 'bandpass', 1500, 1.2);
      update = (t, gain, r, work) => { lvl(gain * 0.03 * work); o.frequency.setTargetAtTime((260 + 90 * work) * pitch, t, 0.3); };
    } else if (type === 'saw') {
      // the feller's saw head: a spinning disc saw's hum that rises as it bites, kept soft
      const o = osc('sawtooth', 110 * pitch, 'bandpass', 1300, 4);
      const o2 = osc('sawtooth', 112.5 * pitch, 'bandpass', 1300, 4);
      update = (t, gain, r, work) => { lvl(gain * 0.018 * work); o.frequency.setTargetAtTime((100 + 50 * work) * pitch, t, 0.3); o2.frequency.setTargetAtTime((102 + 51 * work) * pitch, t, 0.3); };
    } else if (type === 'blade') {
      // a steel blade riding on the ground (grader, snowplow): a gritty scrape while it works and moves
      noise(this.noise, 'bandpass', 1700, 0.9);
      noise(this.brown, 'lowpass', 400, 0.7);
      update = (t, gain, r, work, move) => lvl(gain * 0.045 * work * Math.min(1, 0.25 + move * 1.5));
    } else if (type === 'gas') {
      // the pickup: a petrol engine is smoother than a diesel; a faint even purr on top in place of injector clatter
      osc('sawtooth', 88 * pitch, 'lowpass', 340, 0.7);
      update = (t, gain, r) => lvl(gain * (0.03 + 0.02 * r));
    } else return null;
    return {
      update,
      stop(t) {
        g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(g.gain.value, t); g.gain.linearRampToValueAtTime(0, t + 1.2);
        for (const s of srcs) { try { s.stop(t + 1.3); } catch (e) { /* already stopped */ } }
        setTimeout(() => { try { g.disconnect(); } catch (e) { /* ignore */ } }, 1600);
      },
    };
  }

  // ---------- the rest of the fleet ----------
  // A small, quiet diesel voice for one of the other machines: the same recorded-in-code six-cylinder loop as the
  // excavator, played at its own pitch, plus a soft hydraulic/load note, a travel rumble (track clank for crawlers)
  // and a gentle reverse beeper. Safe to make before the AudioContext exists: nothing is built until the sound is
  // unlocked, and every method is a no-op until then. Nodes only exist while the machine's engine runs, so sleeping
  // machines cost nothing. Levels sit well under the excavator's engine and everything goes through the limiter.
  //   kind: 'diesel' (wheeled), 'tracks' (crawler: clanks when moving), 'small' (light and buzzy), 'big' (deep)
  //   returns { setEngine(rpm0to1, running), start(), stop(), setWork(v), setMove(v), setLoad(v), beepReverse(on), rev(), horn() }
  // setLoad(v) (row 101): v 0..1, how hard it works beyond normal (0 easy, 1 flat out: digging in, pushing a heap,
  // climbing). The engine lugs (a few % lower, deeper, louder, a slight rough flutter) and when the load comes on
  // (past LUG_CHUFF after dropping under LUG_REARM) one exhaust chuff with a small rev surge. Returns true on the call
  // where it chuffs, so the machine can show its exhaust puff in step. At most one chuff per CHUFF_GAP s a machine.
  // id: the machine's kind (recipe name, e.g. 'bulldozer'); picks its own sound set from MACHINE_SOUND below. Without it
  // the voice is guessed from the recipe's voice numbers, and failing that it is the plain shared diesel.
  // at (optional): the machine's position, read live ({ x, z }, e.g. its root.position), or call setPos(x, z) instead;
  // without either it sounds from the middle of the view as before
  liftVoice(at,fan=false) {
    const A=this;
    let nodes;
    function start() {
      if (!A.ready || nodes) return;
      const [bus,pan]=A.spatialBus(), c=A.ctx, osc=c.createOscillator(), g=c.createGain();
      osc.frequency.value=87; g.gain.value=0;
      osc.connect(g).connect(bus); osc.start();
      nodes={bus,pan,osc,g,place:{last:[-1,9]},rpm:-1};
    }
    function stop() {
      if (!nodes) return;
      const {g,osc}=nodes;
      A.set(g.gain,0,.14);
      osc.stop(A.ctx.currentTime+.76);
      nodes=null;
    }
    return {
      start,stop,
      setEngine(rpm,running) {
        if (!running) return stop();
        start();
        if(!nodes) return;
        A.place(nodes.place,nodes.bus,nodes.pan,at);
        if(Math.abs(nodes.rpm-rpm)<.02) return;
        nodes.rpm=rpm;
        A.set(nodes.osc.frequency,83+rpm*59,.32);
        A.set(nodes.g.gain,.012+.024*rpm,.25);
      },
      setWork(v) {
        if(!fan && v>.5 && nodes) A.field.play('cut',.32,nodes.bus,.865);
      },
      horn() { A.via(nodes?.bus,()=>A.horn(1.21,.29)); },
      setMove(){},rev(){},beepReverse(){}
    };
  }

  machineVoice({ pitch = 1, gain = 0.5, kind = 'diesel', id = null, at = null, steer = null, engine = null } = {}) {
    if (id === "strata") return this.liftVoice(at);
    const A = this;
    gain = Math.max(0, Math.min(1, gain));
    engine=engine||id;
    if (id==='mobilecrane')id='dumptruck';
    if (id==='cabover')id='flatbed';
    if (id==='longnose')id='dumptruck';
    if (id === 'loader') id = 'wheelloader';
    id = id || VOICE_GUESS[`${kind}:${pitch}:${gain}`] || null;
    const profile=motorProfile(engine||id,steer);
    const P = Object.assign({}, MACHINE_SOUND_BASE, (id && MACHINE_SOUND[id]) || {});
    if(!profile.crawler)P.clat*=.17;
    const lpBase = (kind === 'big' ? 300 : kind === 'small' ? 560 : 400) * P.lp;
    const st = { n: null, want: false, rpm: 0, running: false, work: 0, move: 0, back: false, beepT: 0, clankT: 0, revT: -9, last: [-1, -1, -1, -1], hissT: -9, moved: 0, slosh: 0, at, load: 0, armed: true, chuffT: -9, surgeT: -9, fl: -1 };
    const now = () => A.ctx.currentTime;
    const set = (p, v, tc) => p.setTargetAtTime(v, now(), tc);
    const ent = id && (SOUND_FILES.machine[id] || SOUND_FILES.machine[{
      reclaimer:'wheelloader',trencher:'bulldozer',driller:'excavator',padfoot:'roller',bramble:'skidsteer'
    }[id]]);
    const attachRecording = (n, t, starting) => {
      const rec = ent && A.samples[ent.f];
      if (!rec) return;
      n.rec = rec;
      n.sg = A.ctx.createGain();
      n.sg.gain.value = 0;
      n.smp = A.recording(rec, t);
      n.drift = A.wander(n.smp.playbackRate);
      // Keep the block tone of each machine, roll off any mechanical
      // rattle baked into the old wheel recordings before the tyre layer.
      const tone=A.ctx.createBiquadFilter();
      tone.frequency.value=profile.crawler?2700:profile.hz*.52;
      tone.Q.value=-3;
      n.smp.connect(tone).connect(n.sg).connect(n.bus);
      if (starting) {
        n.sg.gain.setValueAtTime(0, t);
        n.sg.gain.linearRampToValueAtTime(gain * rec.level * .8, t + 1.1);
      }
      set(n.cg.gain, .12 * P.clat * .3, .22);
      n.flB = A.ctx.createGain();
      n.flB.gain.value = 0;
      n.fl.connect(n.flB).connect(n.sg.gain);
      st.fl = st.last[1] = -1;
    };
    const build = () => {
      if (!A.ready || st.n) return !!st.n;
      const c = A.ctx, t = c.currentTime;
      const [bodyBuf, clatBuf] = A._voiceBufs;
      const [bus, pan] = A.spatialBus();
      const out = c.createGain(); out.gain.value = 0;
      out.connect(bus);
      const body = c.createBufferSource(); body.buffer = bodyBuf; body.loop = true;
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = lpBase; lp.Q.value = 0.5;
      body.connect(lp).connect(out);
      const clat = c.createBufferSource(); clat.buffer = clatBuf; clat.loop = true;
      const chp = c.createBiquadFilter(); chp.type = 'highpass'; chp.frequency.value = 1000;
      const cg = c.createGain(); cg.gain.value = 0.12 * P.clat;
      clat.connect(chp).connect(cg).connect(out);
      // the machine's own part (MACHINE_SOUND extra): a turning mixer drum, a roller's vibrating drum, a water pump,
      // a saw head or a blade on the ground; and a faint turbo on the big ones
      let x = null; A.via(bus, () => { x = A.extraLayer(P.extra, pitch); });
      let tg = null, turbo = null;
      if (P.turbo) {
        turbo = c.createOscillator(); turbo.type = 'sine'; turbo.frequency.value = 2100 * P.turbo;
        tg = c.createGain(); tg.gain.value = 0;
        turbo.connect(tg).connect(out);
      }
      // hydraulic pump / load note
      const whine = c.createOscillator(); whine.type = 'triangle'; whine.frequency.value = 140 * pitch;
      const wbp = c.createBiquadFilter(); wbp.type = 'bandpass'; wbp.frequency.value = 560 * pitch; wbp.Q.value = 2.2;
      const wg = c.createGain(); wg.gain.value = 0;
      whine.connect(wbp).connect(wg).connect(bus);
      // travel rumble: low brown noise
      const rum = c.createBufferSource(); rum.buffer = A.brown; rum.loop = true;
      const rlp = c.createBiquadFilter(); rlp.type = 'lowpass'; rlp.frequency.value = profile.crawler ? 260 : 180;
      const rg = c.createGain(); rg.gain.value = 0;
      rum.connect(rlp).connect(rg).connect(bus);
      const off = Math.random() * 2;
      body.start(t, off); clat.start(t, off); whine.start(t); rum.start(t, Math.random());
      if (turbo) turbo.start(t);
      // crank, catch and settle (a quick version of the big engine's start)
      for (const r of [body.playbackRate, clat.playbackRate]) {
        r.setValueAtTime(0.3 * pitch, t);
        r.linearRampToValueAtTime(0.4 * pitch, t + 0.5);
        r.linearRampToValueAtTime(1.25 * pitch, t + 0.85);
        r.linearRampToValueAtTime(0.85 * pitch, t + 1.6);
      }
      out.gain.setValueAtTime(0, t);
      out.gain.linearRampToValueAtTime(gain * 0.12, t + 0.4);
      out.gain.linearRampToValueAtTime(gain * 0.42, t + 0.9);
      out.gain.linearRampToValueAtTime(gain * 0.26, t + 1.6);
      // row 101: the rough flutter of a lugging diesel, made silent and only turned up under load
      const fl = c.createOscillator(); fl.type = 'sine'; fl.frequency.value = (7 + Math.random() * 2) * pitch;
      const flA = c.createGain(); flA.gain.value = 0; fl.connect(flA).connect(out.gain);
      fl.start(t);
      st.n = { out, body, clat, lp, whine, wbp, wg, rum, rg, rlp, x, turbo, tg, cg, bus, pan, fl, flA, place: { last: [-1, 9] }, settle: t + 1.7 };
      st.n.motor=new MotorMix(A,bus,profile,gain);
      attachRecording(st.n, t + .5, true);
      st.fl = -1;
      st.last.fill(-1);
      return true;
    };
    const api = {
      start() {
        st.want = true;
        if (!A.ready) return;
        build();
      },
      stop() {
        st.want = false;
        if (!A.ready || !st.n) return;
        const n = st.n, t = now();
        st.n = null;
        for (const r of [n.body.playbackRate, n.clat.playbackRate]) {
          r.cancelScheduledValues(t); r.setValueAtTime(r.value, t);
          r.linearRampToValueAtTime(0.5 * pitch, t + 0.6); r.linearRampToValueAtTime(0.18 * pitch, t + 1.4);
        }
        for (const g of [n.out.gain, n.wg.gain, n.rg.gain]) { g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(0, t + 1.4); }
        if (n.sg) { n.sg.gain.cancelScheduledValues(t); n.sg.gain.setValueAtTime(n.sg.gain.value, t); n.sg.gain.linearRampToValueAtTime(0, t + 1.4); n.smp.playbackRate.linearRampToValueAtTime(0.7, t + 1.4); }
        if (n.hyg) { n.hyg.gain.cancelScheduledValues(t); n.hyg.gain.setValueAtTime(n.hyg.gain.value, t); n.hyg.gain.linearRampToValueAtTime(0, t + 0.6); }
        if(n.motionVoice)A.field.machinery(n,n.motionVoice.key,0);
        n.motor.stop();
        A.pumps.delete(n);
        for (const g of [n.flA.gain, n.flB && n.flB.gain]) if (g) { g.cancelScheduledValues(t); g.setValueAtTime(0, t); }
        for (const s of [n.body, n.clat, n.whine, n.rum, n.turbo, n.smp, n.drift, n.hy, n.hyw, n.fl]) { if (s) try { s.stop(t + 1.6); } catch (e) { /* already stopped */ } }
        if (n.x) n.x.stop(t);
        setTimeout(() => { try { n.out.disconnect(); n.wg.disconnect(); n.rg.disconnect(); n.bus.disconnect(); if (n.pan) n.pan.disconnect(); } catch (e) { /* ignore */ } }, 1900);
      },
      setEngine(rpm, running) {
        st.rpm = rpm; st.running = running;
        if (!A.ready) return;
        if (running && !st.n && st.want) build();
        if (!running && st.n) { api.stop(); return; }
        const n = st.n; if (!n) return;
        A.place(n.place, n.bus, n.pan, st.at);
        const t = now();
        if (t < n.settle) return;
        // Crossfade even if the engine started before its sample decoded.
        if (ent && !n.sg && A.samples[ent.f]) attachRecording(n, t, false);
        const bump = Math.max(0, 1 - (t - st.revT) / 1.2);
        const surge = Math.max(0, 1 - (t - st.surgeT) / 0.7);
        const r = Math.min(1.2, rpm + Math.sin(bump * Math.PI) * 0.6 + Math.sin(surge * Math.PI) * 0.25);
        const lug = st.load;
        const rate = (0.85 + r * 0.8) * (1 - LUG_PITCH * lug) * pitch;
        const blend=n.motor.engine(r,Math.max(lug,st.work*.62,Math.max(0,r-.38)*.51));
        const g = gain * (0.24 + 0.16 * r + 0.08 * st.work + 0.1 * lug)*blend;
        const L = st.last;
        if (Math.abs(rate - L[0]) > 0.01) { L[0] = rate; set(n.body.playbackRate, rate, 0.35); set(n.clat.playbackRate, rate, 0.35); set(n.whine.frequency, 140 * rate, 0.3); }
        if (Math.abs(g - L[1]) > 0.004) {
          L[1] = g;
          if (n.sg) { set(n.out.gain, g * 0.45, 0.25); set(n.sg.gain, g * n.rec.level * 1.6, 0.25); set(n.smp.playbackRate, (0.9 + r * 0.22) * (1 - LUG_PITCH * 0.8 * lug), 0.35); }
          else set(n.out.gain, g, 0.25);
        }
        const f = lpBase + r * 500 + st.work * 300 + lug * 250;
        if (Math.abs(f - L[2]) > 8) { L[2] = f; set(n.lp.frequency, f, 0.25); if (n.tg) set(n.tg.gain, gain * 0.004 * r * r, 0.4); }
        if (n.x) n.x.update(t, gain, r, st.work, st.move);
      },
      setWork(v) {
        v = Math.max(0, Math.min(1, v || 0));
        st.work = v;
        const n = st.n; if (!A.ready || !n) return;
        const wantsPump = v > .2 && A.samples[SOUND_FILES.extra.hydraulics.f] &&
          !A.pumps.has(n) && A.pumps.size < PUMP_MAX;
        const crossed = (v > .2) !== (st.last[3] > .2);
        if (!wantsPump && !crossed && Math.abs(v - st.last[3]) < .02 && !(v === 0 && st.last[3])) return;
        if (id !== 'pickup') A.field.pressure(n, v, n.bus, gain);
        st.last[3] = v;
        // a real hydraulic pump and valves under the work, made the first time the machine works
        const hr = wantsPump && A.samples[SOUND_FILES.extra.hydraulics.f];
        if (hr) { n.hyg = A.ctx.createGain(); n.hyg.gain.value = 0; n.hy = A.recording(hr, now()); n.hy.connect(n.hyg).connect(n.bus); n.hyl = hr.level; n.hyj = 0.95 + Math.random() * 0.1; n.hyw = A.wander(n.hy.playbackRate); }
        // row 88: the pump hum only when the work is real (v over 0.2), and at most PUMP_MAX machines hum at once
        const pv = v > 0.2 ? (v - 0.2) / 0.8 : 0;
        if (n.hy) {
          const on = pv > 0;
          if (on) A.pumps.add(n);
          else if (A.pumps.delete(n)) {
            n.hy.stop(now() + 1.6);
            n.hyw.stop(now() + 1.6);
          }
          set(n.hyg.gain, on ? pv * 0.12 * gain * n.hyl : 0, on ? 0.35 : 0.5);
          set(n.hy.playbackRate, (0.9 + pv * 0.12) * pitch * n.hyj, 0.4);
          if (!on) n.hy = n.hyw = n.hyg = null;
        }
        set(n.wg.gain, pv * 0.012 * gain * 2 * (n.hy ? 0.4 : 1), 0.3);
        set(n.wbp.frequency, (280 + pv * 180) * pitch, 0.3);
      },
      machinery(key,strength,pitch){
        if(st.n)A.field.machinery(st.n,key,strength,pitch);
      },
      setMove(v, firm=.65, wet=0, grain=1, material, depth) {
        v = Math.max(0, Math.min(1, v || 0));
        const n = st.n; if (!A.ready || !n) { st.move = v; return; }
        n.motor.travel(v,firm,wet,grain,material,depth);
        const roll=v*(.57+.31*grain+.21*firm+.17*wet);
        if (n.roll===undefined || Math.abs(roll-n.roll)>.018 || (!v && n.roll)) {
          n.roll=roll;
          set(n.rg.gain,roll*.165*gain,.12);
        }
        st.move=v;
        const cutoff=(profile.crawler?155:98)+firm*140+grain*54-wet*78;
        if (v && (!n.cutoff || Math.abs(cutoff-n.cutoff)>9)) {
          n.cutoff=cutoff; set(n.rlp.frequency,Math.max(75,cutoff),.13);
        }
        const t = now();
        if (profile.crawler && v > 0.05 && t > st.clankT) {
          st.clankT = t + (.14+.08*Math.random()) * P.clank / v;
          A.via(n.bus, () => A.metal(t, 0.008 * v * gain * 2 * (.5+.5*firm), (0.9 + Math.random() * 0.25) / P.clank, 0.06));
        }
        // air brakes: a soft hiss when a truck comes to a stop after a real drive
        if (v > 0.25) st.moved = t;
        if (P.air && v < 0.03 && t - st.moved < 1.2 && t > st.hissT) { st.hissT = t + 6; A.via(n.bus, () => A.airHiss(t, gain)); }
        if (st.back && P.beeper && t > st.beepT) { st.beepT = t + 1.0; A.via(n.bus, () => A.beep(t, 0.017 * gain * 2)); }
      },
      setLoad(v) {
        v = Math.max(0, Math.min(1, v || 0));
        // eased, so a one-frame spike neither lugs nor chuffs
        st.load += (v - st.load) * (v > st.load ? 0.12 : 0.05);
        const n = st.n; if (!A.ready || !n) return false;
        const t = now();
        if (Math.abs(st.load - st.fl) > 0.03) {
          st.fl = st.load;
          const d = st.load > 0.25 ? (st.load - 0.25) / 0.75 : 0;
          set(n.flA.gain, d * gain * (n.sg ? 0.045 : 0.07), 0.3);
          if (n.flB) set(n.flB.gain, d * gain * n.rec.level * 0.16, 0.3);
        }
        if (st.load < LUG_REARM) st.armed = true;
        if (!st.armed || st.load < LUG_CHUFF || t < st.chuffT || t < n.settle || !A.chuffSlot(t)) return false;
        st.armed = false; st.chuffT = t + CHUFF_GAP; st.surgeT = t;
        A.via(n.bus, () => A.chuff(t, gain * 2 * (0.8 + st.load * 0.3), pitch));
        return true;
      },
      beepReverse(on) {
        st.back = !!on;
        if (!on || !P.beeper || !A.ready || !st.n) return;
        const t = now();
        if (t > st.beepT) { st.beepT = t + 1.0; A.via(st.n.bus, () => A.beep(t, 0.017 * gain * 2)); }
      },
      rev() { if (A.ready) st.revT = now(); },
      // a soft two-note toot, never loud
      horn() { A.via(st.n && st.n.bus, () => A.horn(pitch, gain)); },
      setPos(x, z) { const p = st.pa || (st.pa = [0, 0]); p[0] = x; p[1] = z; st.at = p; },
    };
    return api;
  }

  // The tower crane's voice: no diesel at all, it is electric. A soft motor whine that rises with the swing and the
  // trolley, the winch going click-click-click as the cable runs, a clink when the hook takes hold and a soft thump
  // when a load is set down. Like machineVoice, safe before the AudioContext exists, and its continuous nodes only
  // exist while it is switched on.
  //   returns { start(), stop(), setMotion(whine0to1, winch0to1), clink(), thump(heavy), horn() }
  // at (optional): the crane's position, read live ({ x, z }), so it fades and pans with the camera
  craneVoice({ at = null } = {}) {
    const A = this;
    const st = { n: null, want: false, tickT: 0, last: -1, at, place: { last: [-1, 9] } };
    const now = () => A.ctx.currentTime;
    const set = (p, v, tc) => p.setTargetAtTime(v, now(), tc);
    const build = () => {
      if (!A.ready || st.n) return !!st.n;
      const c = A.ctx, t = c.currentTime;
      const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 150;
      const o2 = c.createOscillator(); o2.type = 'triangle'; o2.frequency.value = 302;
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 560; bp.Q.value = 3;
      const g = c.createGain(); g.gain.value = 0;
      const g2 = c.createGain(); g2.gain.value = 0.5;
      o.connect(bp); o2.connect(g2).connect(bp);
      const [bus, pan] = A.spatialBus();
      bp.connect(g).connect(bus);
      o.start(t); o2.start(t);
      st.n = { o, o2, bp, g, bus, pan };
      st.last = -1; st.place.last = [-1, 9];
      A.place(st.place, bus, pan, st.at);
      return true;
    };
    const api = {
      start() { st.want = true; if (A.ready) build(); },
      stop() {
        st.want = false;
        const n = st.n;
        if (!A.ready || !n) return;
        st.n = null;
        const t = now();
        if(n.motionVoice)A.field.machinery(n,'hoist',0);
        n.g.gain.cancelScheduledValues(t); n.g.gain.setValueAtTime(n.g.gain.value, t); n.g.gain.linearRampToValueAtTime(0, t + 0.6);
        for (const s of [n.o, n.o2]) { try { s.stop(t + 0.7); } catch (e) { /* already stopped */ } }
        setTimeout(() => { for (const x of [n.g, n.bus, n.pan]) { try { if (x) x.disconnect(); } catch (e) { /* ignore */ } } }, 1000);
      },
      setPos(x, z) { const p = st.pa || (st.pa = [0, 0]); p[0] = x; p[1] = z; st.at = p; },
      setMotion(whine, winch) {
        whine = Math.max(0, Math.min(1, whine || 0)); winch = Math.max(0, Math.min(1, winch || 0));
        if (!A.ready) return;
        if (!st.n) { if (st.want && (whine > 0.01 || winch > 0.01)) build(); else return; }
        const n = st.n; if (!n) return;
        A.place(st.place, n.bus, n.pan, st.at);
        A.field.machinery(n,'hoist',winch*.77,.82+.28*winch);
        const m = Math.max(whine, winch * 0.7);
        if (Math.abs(m - st.last) > 0.01) {
          st.last = m;
          set(n.g.gain, m * 0.016, 0.15);
          set(n.o.frequency, 150 + m * 120, 0.25); set(n.o2.frequency, 302 + m * 240, 0.25);
          set(n.bp.frequency, 560 + m * 500, 0.25);
        }
        // the winch drum: a little ratchet click for every turn's worth of cable
        const t = now();
        if (winch > 0.04 && t > st.tickT) {
          st.tickT = t + 0.13 / winch;
          A.metal(t, 0.006 + 0.006 * winch, 2.1 + Math.random() * 0.2, 0.05);
        }
      },
      // the hook taking hold: a bright little clink
      clink() {
        if (!A.ready) return;
        const t = now();
        A.metal(t, 0.03, 2.6, 0.32);
        A.metal(t + 0.07, 0.014, 3.1, 0.22);
      },
      // a load set down on the sand
      thump(heavy) {
        if (!A.ready) return;
        const t = now();
        A.thump(t, heavy ? 0.2 : 0.1, heavy ? 62 : 95);
        A.burst(t, 0.22, 'lowpass', 500, heavy ? 0.06 : 0.035, 0.7, 0);
      },
      horn() { A.horn(1.25, 0.35); },
    };
    return api;
  }
}

// ---------- row 68: each machine's own sound ----------
// Every machine has its own character on top of the shared diesel loop: lp (engine brightness), clat (injector
// clatter), clank (track clank spacing for crawlers: >1 slower and deeper), turbo (a faint whistle on the big ones),
// air (air brakes hiss when it stops), beeper (reverse beeper, only where the real machine has one) and extra (its own
// working part, Audio.extraLayer). The excavator and the tower crane have their own voices (setEngine, craneVoice).
const MACHINE_SOUND_BASE = { lp: 1, clat: 1, clank: 1, turbo: 0, air: false, beeper: true, extra: null };
const MACHINE_SOUND = {
  reclaimer: {lp:.84,clat:1.2,extra:'mill',turbo:.7},
  padfoot: {lp:.92,clat:.93,extra:'feet'},
  spreader: {lp:1.07,clat:.82,extra:'chips',air:true},
  trencher: {lp:.93,clat:1.18,clank:1.22,extra:'auger'},
  driller: {lp:.96,clat:1.05,extra:'auger'},
  bulldozer:   { lp: 0.85, clat: 0.8, clank: 1.35 },                         // deep, slow heavy track clank
  backhoe:     { lp: 1.15, clat: 1.3 },                                      // a bright, clattery farm-style diesel
  wheelloader: { lp: 0.95, clat: 0.9, turbo: 1 },                          // big diesel with a turbo
  skidsteer:   { lp: 1.3, clat: 1.6 },                                       // small and buzzy
  dumptruck:   { lp: 0.9, clat: 0.7, turbo: 0.85, air: true },             // big truck: turbo and air brakes
  mixer:       { lp: 0.95, clat: 0.8, air: true, extra: 'drum' },           // the drum always turning
  roller:      { lp: 1.05, clat: 1.1, extra: 'vibe' },                      // vibrating drum hum while it rolls
  grader:      { lp: 1.0, clat: 1.0, extra: 'blade' },                      // blade scraping while it grades
  flatbed:     { lp: 0.9, clat: 0.75, air: true },                          // road truck with air brakes
  logtruck:    { lp: 0.85, clat: 0.7, turbo: 0.8, air: true },              // heavy road truck
  pickup:      { lp: 1.35, clat: 0, beeper: false, extra: 'gas' },          // petrol engine, no beeper
  watertruck:  { lp: 0.95, clat: 0.85, air: true, extra: 'pump' },          // pump whir while it sprays
  snowplow:    { lp: 0.88, clat: 0.75, air: true, extra: 'blade' },         // plow blade on the snow
  rockbreaker: { lp: 1.05, clat: 1.1, clank: 0.85 },                        // lighter crawler; hammer is hammerTap
  feller:      { lp: 1.0, clat: 0.9, clank: 1.1, extra: 'saw' },            // saw head hum while felling
};
// Until each machine passes its kind as id, it is known by its recipe's voice numbers (machines/*.js). grader and
// watertruck share numbers; the grader wins until the id arrives.
const VOICE_GUESS = {
  'diesel:1.05:0.45': 'backhoe', 'tracks:0.78:0.55': 'bulldozer', 'big:0.72:0.5': 'dumptruck', 'diesel:0.84:0.45': 'flatbed',
  'diesel:0.95:0.45': 'grader', 'big:0.8:0.48': 'logtruck', 'diesel:0.9:0.45': 'mixer', 'diesel:1.18:0.32': 'pickup',
  'tracks:1.12:0.45': 'rockbreaker', 'diesel:1.1:0.4': 'roller', 'small:1.35:0.4': 'skidsteer', 'big:0.86:0.48': 'snowplow',
  'big:0.85:0.5': 'wheelloader', 'tracks:1:0.46': 'feller',
};

// ---------- real recordings (sounds/, credited in sounds/CREDITS.md and sources.md) ----------
// machine: kind -> one loop file { f, len } (cut by tools in the sound lane from Freesound CC0 recordings: a steady
// stretch crossfaded into a seamless loop, mono 22 kHz, levelled); touch: material kind -> files to take slices from.
// Everything above falls back to the code-made sounds for anything not listed or not loaded.
const SOUND_FILES = {
  machine: {
    excavator:   { f: 'sounds/m-excavator.mp3', len: 3.0 },
    bulldozer:   { f: 'sounds/m-bulldozer.mp3', len: 4.0 },
    backhoe:     { f: 'sounds/m-backhoe.mp3', len: 4.0 },
    wheelloader: { f: 'sounds/m-wheelloader.mp3', len: 2.0 },
    skidsteer:   { f: 'sounds/m-skidsteer.mp3', len: 4.0 },
    dumptruck:   { f: 'sounds/m-dumptruck.mp3', len: 4.0 },
    mixer:       { f: 'sounds/m-mixer.mp3', len: 4.0 },
    roller:      { f: 'sounds/m-roller.mp3', len: 4.0 },
    grader:      { f: 'sounds/m-grader.mp3', len: 4.0 },
    flatbed:     { f: 'sounds/m-flatbed.mp3', len: 4.0 },
    logtruck:    { f: 'sounds/m-logtruck.mp3', len: 4.0 },
    pickup:      { f: 'sounds/m-pickup.mp3', len: 4.0 },
    watertruck:  { f: 'sounds/m-watertruck.mp3', len: 4.0 },
    snowplow:    { f: 'sounds/m-snowplow.mp3', len: 4.0 },
    rockbreaker: { f: 'sounds/m-rockbreaker.mp3', len: 4.0 },
    feller:      { f: 'sounds/m-feller.mp3', len: 4.0 },
  },
  // the parts that aren't one machine's: back-up alarm beep, air brakes letting go, a low hydraulic pump hum (4 s loop)
  extra: { beep: 'sounds/x-beep.mp3', airbrake: 'sounds/x-airbrake.mp3', hydraulics: { f: 'sounds/x-pump.mp3', len: 4.0 } },
  touch: {
    sand: ['sounds/t-sand.mp3'],
    gravel: ['sounds/t-gravel1.mp3', 'sounds/t-gravel2.mp3', 'sounds/t-gravel3.mp3', 'sounds/t-gravel4.mp3'],
    rock: ['sounds/t-rock.mp3'],
    mud: ['sounds/t-mud1.mp3', 'sounds/t-mud2.mp3', 'sounds/t-mud3.mp3', 'sounds/t-mud4.mp3', 'sounds/t-mud5.mp3'],
    clay: ['sounds/t-mud1.mp3', 'sounds/t-mud2.mp3', 'sounds/t-mud3.mp3', 'sounds/t-mud4.mp3', 'sounds/t-mud5.mp3'],
    snow: ['sounds/t-snow1.mp3', 'sounds/t-snow2.mp3', 'sounds/t-snow3.mp3', 'sounds/t-snow4.mp3', 'sounds/t-snow5.mp3'],
    water: ['sounds/t-water.mp3'],
    treefall: ['sounds/t-treefall.mp3'],
    log: ['sounds/t-log1.mp3', 'sounds/t-log2.mp3', 'sounds/t-log3.mp3', 'sounds/t-log4.mp3', 'sounds/t-log5.mp3'],
  },
};
// seconds of padding around each machine loop (see loopSource), and each loop file's loop length by path
const SOUND_PAD = 0.15;
const SOUND_LOOP_LEN = {};
for (const e of [...Object.values(SOUND_FILES.machine), SOUND_FILES.extra.hydraulics]) SOUND_LOOP_LEN[e.f] = e.len;
// per-file loudness trim (1 = as processed); the files are already levelled when they are made, this is fine tuning
const SOUND_LEVEL = {};

// ---------- row 69: what each material sounds like when worked ----------
// gap: least seconds between two of the same kind; dur: how long one lasts (for the TOUCH_MAX count). Levels are
// small: these sit under the engines, and the limiter keeps the sum gentle.
const TOUCH_MAX = 6;
// row 88: at most this many working machines hum their hydraulic pump at once, so a busy site isn't a wall of pumps
const PUMP_MAX = 3;
// row 101: a lugging engine runs this much lower at full load; the load (eased) chuffs once it passes LUG_CHUFF after
// dropping under LUG_REARM; one machine chuffs at most every CHUFF_GAP s, the whole site at most CHUFF_PER_S a second
const LUG_PITCH = 0.06;
const LUG_CHUFF = 0.6;
const LUG_REARM = 0.3;
const CHUFF_GAP = 1.6;
const CHUFF_PER_S = 3;
// row 85: how quiet the farthest sounds get (never silent) and how far left or right a sound can sit (1 = one ear)
const SPATIAL_FLOOR = 0.15;
const SPATIAL_PAN = 0.75;
const TOUCH_ALIAS = { 'grey clay':'clay','red rock':'rock','asphalt emulsion':'mud', silt:'soil', 'coarse sand':'sand', peat:'mud', cobbles:'rock', 'crushed stone':'gravel', 'road base':'gravel', concrete:'rock', rubble:'gravel', asphalt: 'gravel', road: 'gravel', dirt: 'soil', earth: 'soil', grass: 'soil', greyclay: 'clay', redrock: 'rock', stone: 'rock', boulder: 'rock', splash: 'water', wood: 'chips', branch: 'chips' };
// things that sound like themselves whatever the ground's wetness
const TOUCH_SOLID = { tree: 1, treefall: 1, log: 1, chips: 1, water: 1 };
const TOUCH = {
  // slush: wet snow, a soft watery crunch
  slush: { gap: 0.22, dur: 0.4, play: (A, t, v) => { A.crunch(t, 3, 0.2, 1200, 0.015 * v); A.sweep(t, 0.3, 700, 260, 3, 0.04 * v, A.brown); } },
  // sand: a soft dry hiss as it slides
  sand: { rec: 0.35, slice: true, gap: 0.14, dur: 0.45, play: (A, t, v) => { A.sweep(t, 0.4 + v * 0.2, 3200, 1800, 0.8, 0.035 * v); } },
  // soil: a duller, lower hiss with a little body
  soil: { gap: 0.16, dur: 0.4, play: (A, t, v) => { A.sweep(t, 0.35, 1300, 700, 0.9, 0.04 * v); A.burst(t, 0.12, 'lowpass', 300, 0.03 * v, 0.7, 0); } },
  // gravel: many small stones knocking together
  gravel: { rec: 0.1, gap: 0.18, dur: 0.6, play: (A, t, v) => { A.crunch(t, 6 + Math.round(v * 6), 0.25, 2400, 0.03 * v); A.burst(t, 0.2, 'lowpass', 500, 0.02 * v, 0.7, 0); } },
  // rock: a sharp crack with a low knock under it, kept muffled
  rock: { rec: 0.22, gap: 0.35, dur: 0.9, play: (A, t, v) => { A.burst(t, 0.06, 'highpass', 1800, 0.05 * v, 0.7, 0); A.thump(t, 0.12 * v, 90); A.crunch(t + 0.05, 4, 0.2, 1500, 0.02 * v); } },
  // clay: a thick, sticky squelch that falls in pitch
  clay: { rec: 0.2, rate: 0.82, gap: 0.3, dur: 0.4, play: (A, t, v) => { A.sweep(t, 0.32, 650, 180, 5, 0.06 * v, A.brown); A.thump(t, 0.05 * v, 70); } },
  // mud: a wetter squelch with a bubble or two
  mud: { rec: 0.2, gap: 0.28, dur: 0.5, play: (A, t, v) => { A.sweep(t, 0.38, 800, 220, 4, 0.055 * v, A.brown); A.drops(t + 0.1, 2, 0.012 * v); } },
  // snow: a soft crusty crunch, lower and duller than gravel
  snow: { rec: 0.08, gap: 0.2, dur: 0.35, play: (A, t, v) => { A.crunch(t, 5 + Math.round(v * 4), 0.22, 1500, 0.025 * v); A.sweep(t, 0.25, 2200, 1200, 0.8, 0.015 * v); } },
  // water: a splash, then a few drops
  water: { rec: 0.18, gap: 0.5, dur: 1.2, play: (A, t, v) => { A.sweep(t, 0.35, 900, 2600, 0.9, 0.05 * v); A.drops(t, 2 + Math.round(v * 4), 0.02 * v); } },
  // a tree under load: one long creak of wood
  tree: { gap: 1.2, dur: 1.2, play: (A, t, v) => { A.creak(t, 0.9 + Math.random() * 0.5, 70 + Math.random() * 30, 0.03 * v); } },
  // a tree coming down: creak, the rush of branches, a heavy soft thud and a little crackle
  treefall: { rec: 0.3, gap: 2.5, dur: 6, play: (A, t, v) => {
    A.creak(t, 1.0, 60, 0.035 * v);
    A.sweep(t + 0.7, 1.1, 600, 2600, 0.6, 0.04 * v);
    A.thump(t + 1.75, 0.22 * v, 55);
    A.burst(t + 1.75, 0.4, 'lowpass', 450, 0.06 * v, 0.7, 0);
    A.crunch(t + 1.8, 7, 0.5, 2800, 0.015 * v);
  } },
  // a log set down or rolled: a hollow wooden thud
  log: { rec: 0.28, gap: 0.3, dur: 0.45, play: (A, t, v) => { A.thump(t, 0.15 * v, 105); A.sweep(t, 0.18, 420, 260, 3, 0.04 * v, A.brown); A.burst(t, 0.04, 'bandpass', 1800, 0.015 * v, 2, 0); } },
  // wood chips, sawdust or a branch snapping off
  chips: { gap: 0.2, dur: 0.3, play: (A, t, v) => { A.crunch(t, 4 + Math.round(v * 4), 0.15, 3200, 0.02 * v); } },
};
