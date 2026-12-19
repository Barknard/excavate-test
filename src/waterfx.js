// Water you can watch (Eddie's pick "W2"): white foam flecks carried along by the current, rings that
// spread out where water pours in or a grain plops in, on top of the sparkles and lacy shore foam that the
// water surface draws itself (terrain.js). Splashes come from particles.js.
//
// Public API:
//   new WaterFx(sand)   .group goes in the scene; .uniforms.uScale is set with the zoom, .uniforms.uTint with the light
//   ring(x, z, r0)      a ring that spreads out from x,z
//   update(dt)          returns true while anything is showing
//   Row 95: the winter's ice (sim.js ice[]): a pale, glassy sheet over every iced cell, one draw call while there is any
import * as THREE from 'three';
import { BLOCK, WATER_PACE } from './sim.js';

const FLECKS = 420, RINGS = 14, FALL_P = 220, G_ACCEL = 9.81;
// row 95: the most iced cells the sheet draws (four corners each, so the corner indices fit in 16 bits), how far above
// the ground it sits, and how often (frames) it looks again for ice dug away or buried while nothing new froze
const ICE_Q = 16000, ICE_LIFT = 0.006, ICE_LOOK = 30, ICE_GAP = 6;

export class WaterFx {
  constructor(sand) {
    this.sand = sand;
    this.group = new THREE.Group();
    // ---- foam flecks: one draw call of soft white dots that ride the water ----
    this.pos = new Float32Array(FLECKS * 3);
    this.vel = new Float32Array(FLECKS * 2);
    this.size = new Float32Array(FLECKS);
    this.alpha = new Float32Array(FLECKS);
    this.life = new Float32Array(FLECKS);
    this.max = new Float32Array(FLECKS);
    this.nAlive = 0; this.next = 0;
    const geo = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aSize = new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage);
    this.aAlpha = new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.aPos); geo.setAttribute('aSize', this.aSize); geo.setAttribute('aAlpha', this.aAlpha);
    this.uniforms = { uScale: { value: 50 }, uTint: { value: new THREE.Color(1, 1, 1) } };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false,
      vertexShader: `
        attribute float aSize; attribute float aAlpha; uniform float uScale; varying float vA;
        void main(){ vA = aAlpha; gl_PointSize = max(1.5, aSize * uScale); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `
        uniform vec3 uTint; varying float vA;
        void main(){
          vec2 d = gl_PointCoord - 0.5; float r = length(d);
          float a = vA * .67 * (1.0 - smoothstep(0.13, 0.5, r));
          if (a < 0.01) discard;
          gl_FragColor = vec4(vec3(0.97, 0.99, 1.0) * uTint, a);
          #include <colorspace_fragment>
        }`,
    });
    this.flecks = new THREE.Points(geo, mat);
    this.flecks.frustumCulled = false;
    this.flecks.renderOrder = 3;
    this.group.add(this.flecks);
    // ---- dynamic waterfall droplets + splash-crown bursts (FALL_P = 220) ----
    this.fPos = new Float32Array(FALL_P * 3);
    this.fVel = new Float32Array(FALL_P * 3);
    this.fSize = new Float32Array(FALL_P);
    this.fAlpha = new Float32Array(FALL_P);
    this.fLife = new Float32Array(FALL_P);
    this.fMax = new Float32Array(FALL_P);
    this.fState = new Uint8Array(FALL_P);
    this.fAlive = 0; this.fNext = 0; this.fSpawnIdx = 0; this.fallRingClock = 0;
    const fgeo = new THREE.BufferGeometry();
    this.aFPos = new THREE.BufferAttribute(this.fPos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aFSize = new THREE.BufferAttribute(this.fSize, 1).setUsage(THREE.DynamicDrawUsage);
    this.aFAlpha = new THREE.BufferAttribute(this.fAlpha, 1).setUsage(THREE.DynamicDrawUsage);
    fgeo.setAttribute('position', this.aFPos); fgeo.setAttribute('aSize', this.aFSize); fgeo.setAttribute('aAlpha', this.aFAlpha);
    this.fallDrops = new THREE.Points(fgeo, mat);
    this.fallDrops.frustumCulled = false;
    this.fallDrops.renderOrder = 4;
    this.fallDrops.visible = false;
    this.group.add(this.fallDrops);
    // ---- rings: thin white circles that spread and fade ----
    const rgeo = new THREE.RingGeometry(0.86, 1, 40, 1);
    rgeo.rotateX(-Math.PI / 2);
    this.rings = [];
    for (let k = 0; k < RINGS; k++) {
      const m = new THREE.Mesh(rgeo, new THREE.MeshBasicMaterial({ color: 0xf4fbff, transparent: true, opacity: 0, depthWrite: false, fog: false }));
      m.visible = false; m.renderOrder = 3; m.frustumCulled = false;
      m.userData = { t: 0, life: 1, r0: 0.1, r1: 1, x: 0, z: 0 };
      this.group.add(m);
      this.rings.push(m);
    }
    this.ringNext = 0; this.ringsAlive = 0;
    this.pourClock = 0;
    this.wetList = new Int32Array(sand.nb * sand.nb);
    this.tint = this.uniforms.uTint.value;
    // ---- row 95: the ice sheet ----
    const ig = new THREE.BufferGeometry();
    this.icePos = new Float32Array(ICE_Q * 4 * 3); this.iceNrm = new Float32Array(ICE_Q * 4 * 3);
    ig.setAttribute('position', new THREE.BufferAttribute(this.icePos, 3).setUsage(THREE.DynamicDrawUsage));
    ig.setAttribute('normal', new THREE.BufferAttribute(this.iceNrm, 3).setUsage(THREE.DynamicDrawUsage));
    const ix = new Uint16Array(ICE_Q * 6);
    for (let q = 0; q < ICE_Q; q++) ix.set([q * 4, q * 4 + 2, q * 4 + 1, q * 4 + 1, q * 4 + 2, q * 4 + 3], q * 6);
    ig.setIndex(new THREE.BufferAttribute(ix, 1));
    ig.setDrawRange(0, 0);
    // glassy and pale blue: it takes the day's light (uTint), shows the sky brighter at a low angle and a soft glint of
    // the sun, with faint frosty streaks frozen into it (fixed to the ground, so nothing flickers)
    const im = new THREE.ShaderMaterial({
      uniforms: { uTint: this.uniforms.uTint }, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      vertexShader: `
        varying vec3 vN; varying vec3 vW;
        void main(){ vN = normal; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `
        uniform vec3 uTint; varying vec3 vN; varying vec3 vW;
        float h2(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
        void main(){
          vec3 n = normalize(vN), v = normalize(cameraPosition - vW), L = normalize(vec3(0.45, 0.8, 0.35));
          float fr = pow(1.0 - max(dot(n, v), 0.0), 3.0);
          float sp = pow(max(dot(reflect(-L, n), v), 0.0), 36.0);
          float st = h2(floor(vW.xz * vec2(3.0, 0.7) + vec2(0.0, floor(vW.x * 1.7)))) ;
          vec3 c = mix(vec3(0.74, 0.87, 0.95), vec3(0.93, 0.97, 1.0), 0.35 * fr + 0.12 * step(0.82, st));
          c *= 0.82 + 0.18 * max(dot(n, L), 0.0);
          c += vec3(0.55) * sp;
          gl_FragColor = vec4(c * uTint, 0.78 + 0.15 * fr);
          #include <colorspace_fragment>
        }`,
    });
    this.iceMesh = new THREE.Mesh(ig, im);
    this.iceMesh.frustumCulled = false; this.iceMesh.renderOrder = 2; this.iceMesh.visible = false;
    this.group.add(this.iceMesh);
    this.iceVer = -1; this.iceLook = 0; this.iceN = 0;
  }

  // Row 95: lay the ice sheet over the iced cells again (sim.js iceCells). Each iced cell is a quad between its corners;
  // a corner stands at the highest iced cell round it, so neighbouring cells join into one smooth sheet.
  buildIce() {
    const s = this.sand, n = s.n, dx = s.dx, H = s.size / 2, x0 = (s.ox || 0) - H, z0 = (s.oz || 0) - H, h = s.h;
    const L = s.iceCells(), P = this.icePos, Nr = this.iceNrm;
    const cornerH = (ci, cj, own) => {
      let m = own;
      for (let dj = -1; dj <= 0; dj++) for (let di = -1; di <= 0; di++) {
        const i = ci + di, j = cj + dj;
        if (i < 0 || j < 0 || i >= n || j >= n) continue;
        const k = j * n + i;
        if (h[k] > m && s.iced(k)) m = h[k];
      }
      return m + ICE_LIFT;
    };
    let q = 0;
    for (let t = 0; t < L.length && q < ICE_Q; t++) {
      const k = L[t];
      if (!s.iced(k)) continue;
      const i = k % n, j = (k / n) | 0, hk = h[k];
      const a = cornerH(i, j, hk), b = cornerH(i + 1, j, hk), c = cornerH(i, j + 1, hk), d = cornerH(i + 1, j + 1, hk);
      const xa = x0 + i * dx, za = z0 + j * dx, o = q * 12;
      P[o] = xa; P[o + 1] = a; P[o + 2] = za;
      P[o + 3] = xa + dx; P[o + 4] = b; P[o + 5] = za;
      P[o + 6] = xa; P[o + 7] = c; P[o + 8] = za + dx;
      P[o + 9] = xa + dx; P[o + 10] = d; P[o + 11] = za + dx;
      let nx = -((b - a) + (d - c)) * 0.5, nz = -((c - a) + (d - b)) * 0.5, ny = dx;
      const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
      for (let v = 0; v < 4; v++) { Nr[o + v * 3] = nx; Nr[o + v * 3 + 1] = ny; Nr[o + v * 3 + 2] = nz; }
      q++;
    }
    const g = this.iceMesh.geometry;
    // (only the part in use goes up to the GPU)
    for (const a of [g.attributes.position, g.attributes.normal]) { a.clearUpdateRanges(); a.addUpdateRange(0, Math.max(1, q * 12)); a.needsUpdate = true; }
    g.setDrawRange(0, q * 6);
    this.iceMesh.visible = q > 0;
    this.iceN = q;
  }

  ring(x, z, r0 = 0.15, grow = 1.0, life = 1.1, opacity = 0.6) {
    const m = this.rings[this.ringNext];
    this.ringNext = (this.ringNext + 1) % RINGS;
    if (!m.visible) this.ringsAlive++;
    Object.assign(m.userData, { t: 0, life, r0, r1: r0 + grow, x, z, op: opacity });
    m.visible = true;
    m.position.set(x, this.sand.surfaceAt(x, z) + 0.012, z);
    m.scale.setScalar(r0);
    m.material.opacity = 0;
  }

  clear() {
    this.life.fill(0); this.alpha.fill(0); this.nAlive = 0;
    this.fLife.fill(0); this.fAlpha.fill(0); this.fState.fill(0); this.fAlive = 0; this.fallRingClock = 0;
    this.fallDrops.visible = false;
    for (const m of this.rings) m.visible = false;
    this.ringsAlive = 0;
    this.sand.pours.length = 0;
    this.aAlpha.needsUpdate = true;
    this.aFAlpha.needsUpdate = true;
  }

  addFallDrop(x, y, z, vx, vz, dh) {
    let i = this.fNext;
    for (let t = 0; t < FALL_P; t++) { if (this.fState[i] === 0) break; i = (i + 1) % FALL_P; }
    if (this.fState[i] !== 0) return;
    this.fNext = (i + 1) % FALL_P;
    this.fAlive++;
    const i3 = i * 3, dx = this.sand.dx;
    this.fPos[i3] = x + (Math.random() - 0.5) * dx;
    this.fPos[i3 + 1] = y + 0.02;
    this.fPos[i3 + 2] = z + (Math.random() - 0.5) * dx;
    let hsp = Math.hypot(vx, vz) * WATER_PACE;
    const dirX = hsp > 1e-4 ? vx * WATER_PACE / hsp : 0;
    const dirZ = hsp > 1e-4 ? vz * WATER_PACE / hsp : 0;
    hsp = Math.min(2.2, Math.max(0.45, hsp)) * (0.8 + Math.random() * 0.45);
    this.fVel[i3] = dirX * hsp + (Math.random() - 0.5) * 0.28;
    this.fVel[i3 + 1] = 0.12 + Math.random() * 0.3;
    this.fVel[i3 + 2] = dirZ * hsp + (Math.random() - 0.5) * 0.28;
    this.fSize[i] = 0.065 + Math.random() * 0.06;
    const tFlight = Math.sqrt(2 * Math.max(0.22, dh) / G_ACCEL);
    this.fLife[i] = this.fMax[i] = Math.max(0.6, tFlight * 1.6);
    this.fAlpha[i] = 0.85;
    this.fState[i] = 1;
  }

  addFleck(x, z, vx, vz, life) {
    let i = this.next;
    for (let t = 0; t < FLECKS; t++) { if (this.life[i] <= 0) break; i = (i + 1) % FLECKS; }
    if (this.life[i] > 0) return;
    this.next = (i + 1) % FLECKS;
    this.nAlive++;
    this.pos[i * 3] = x; this.pos[i * 3 + 2] = z; this.pos[i * 3 + 1] = this.sand.surfaceAt(x, z) + 0.01;
    this.vel[i * 2] = vx; this.vel[i * 2 + 1] = vz;
    this.size[i] = 0.017 + Math.random() ** 2 * 0.048;
    this.life[i] = this.max[i] = life;
    this.alpha[i] = 0;
  }

  update(dt) {
    const s = this.sand, n = s.n, dx = s.dx, H = s.size / 2;
    let busy = false;
    // row 95: the ice sheet, again whenever ice froze or the window moved, and now and then for ice dug away or buried
    if (s.ice) {
      // (while it freezes, at most every ICE_GAP frames: a bank the river keeps wetting freezes a little each frame)
      this.iceLook++;
      if ((s.iceVer !== this.iceVer && this.iceLook >= ICE_GAP) || (s.iceList.length && this.iceLook >= ICE_LOOK)) {
        const grew = s.iceVer !== this.iceVer;
        this.iceVer = s.iceVer; this.iceLook = 0;
        this.buildIce();
        if (grew) busy = true;
      }
    } else if (this.iceMesh.visible) { this.iceMesh.visible = false; this.iceN = 0; }
    // rings where water is being poured (a new one about every 0.18 s, at the newest pour)
    this.pourClock += dt;
    if (s.pours.length) {
      if (this.pourClock > 0.18) {
        const L = s.pours.length;
        this.ring(s.pours[L - 3], s.pours[L - 2], Math.max(0.12, s.pours[L - 1] * 0.5), 0.9 + Math.random() * 0.3, 1.0 + Math.random() * 0.3, 0.6);
        this.pourClock = 0;
        // fresh foam where the water lands
        for (let k = 0; k < 3; k++) {
          const a = Math.random() * 6.283, sp = 0.15 + Math.random() * 0.25;
          this.addFleck(s.pours[L - 3] + Math.cos(a) * 0.15, s.pours[L - 2] + Math.sin(a) * 0.15, Math.cos(a) * sp, Math.sin(a) * sp, 1 + Math.random() * 0.8);
        }
      }
      s.pours.length = 0;
    }
    // dynamic player-dug cliff waterfall droplets + splash crowns from sand.falls
    this.fallRingClock += dt;
    const fn = s.fallN || 0;
    if (fn > 0 && this.fAlive < FALL_P) {
      const falls = s.falls;
      const spawnN = Math.min(12, Math.max(2, Math.ceil(fn * 1.25)));
      for (let q = 0; q < spawnN && this.fAlive < FALL_P; q++) {
        const b = (this.fSpawnIdx++ % fn) * 7;
        this.addFallDrop(falls[b], falls[b + 1], falls[b + 2], falls[b + 3], falls[b + 4], falls[b + 5]);
      }
    }
    if (this.fAlive > 0) {
      busy = true;
      this.fallDrops.visible = true;
      const FP = this.fPos, FV = this.fVel;
      for (let i = 0; i < FALL_P; i++) {
        const st = this.fState[i];
        if (st === 0) continue;
        const l = (this.fLife[i] -= dt);
        const i3 = i * 3;
        FV[i3 + 1] -= G_ACCEL * dt;
        const px = (FP[i3] += FV[i3] * dt);
        const py = (FP[i3 + 1] += FV[i3 + 1] * dt);
        const pz = (FP[i3 + 2] += FV[i3 + 2] * dt);
        if (st === 1) {
          const inBox = s.inside(px, pz);
          const surf = inBox ? s.surfaceAt(px, pz) : -999;
          if (py <= surf) {
            FP[i3 + 1] = surf + 0.02;
            const ang = Math.random() * 6.283185;
            const rSp = 0.55 + Math.random() * 1.15;
            FV[i3] = Math.cos(ang) * rSp;
            FV[i3 + 1] = 0.85 + Math.random() * 1.25;
            FV[i3 + 2] = Math.sin(ang) * rSp;
            this.fState[i] = 2;
            this.fLife[i] = this.fMax[i] = 0.28 + Math.random() * 0.22;
            this.fSize[i] *= 1.15;
            this.fAlpha[i] = 0.9;
            if (this.fallRingClock > 0.14 && inBox && s.sample(s.w, px, pz) > 0.008) {
              this.ring(px, pz, 0.12, 0.75 + Math.random() * 0.35, 0.85 + Math.random() * 0.3, 0.55);
              this.fallRingClock = 0;
            }
          } else if (l <= 0) {
            this.fState[i] = 0; this.fLife[i] = 0; this.fAlpha[i] = 0; this.fAlive--;
          } else {
            const age = this.fMax[i] - l;
            this.fAlpha[i] = 0.85 * Math.min(1, age * 12);
          }
        } else {
          const surf = s.inside(px, pz) ? s.surfaceAt(px, pz) - 0.04 : -999;
          if (l <= 0 || py < surf) {
            this.fState[i] = 0; this.fLife[i] = 0; this.fAlpha[i] = 0; this.fAlive--;
          } else {
            this.fAlpha[i] = 0.9 * (l / this.fMax[i]);
          }
        }
      }
      this.aFPos.needsUpdate = this.aFSize.needsUpdate = this.aFAlpha.needsUpdate = true;
    } else if (this.fallDrops.visible) {
      this.fallDrops.visible = false;
    }
    // new flecks where the water is running, and a few along the shore
    if (s.waterOn && this.nAlive < FLECKS - 8) {
      const nb = s.nb, list = this.wetList;
      let L = 0;
      for (let b = 0; b < nb * nb; b++) if (s.wetBlock[b] && s.wake[b]) list[L++] = b;
      if (L) {
        let made = 0;
        for (let tries = 0; tries < 30 && made < 4; tries++) {
          const b = list[(Math.random() * L) | 0];
          const i = (b % nb) * BLOCK + ((Math.random() * BLOCK) | 0), j = ((b / nb) | 0) * BLOCK + ((Math.random() * BLOCK) | 0);
          if (i >= n || j >= n) continue;
          const k = j * n + i, w = s.w[k];
          if (w < 0.006) continue;
          const sp = Math.hypot(s.vx[k], s.vz[k]) * WATER_PACE;
          const chance = Math.min(0.9, Math.max(0, (sp - 0.12) * 1.4)) + (w < 0.03 ? 0.06 : 0);
          if (Math.random() >= chance) continue;
          this.addFleck((i + Math.random()) * dx - H + (s.ox || 0), (j + Math.random()) * dx - H + (s.oz || 0), 0, 0, 1.0 + Math.random() * 1.2);
          made++;
        }
      }
    }
    // move the flecks with the current
    if (this.nAlive) {
      busy = true;
      const P = this.pos;
      for (let i = 0; i < FLECKS; i++) {
        if (this.life[i] <= 0) continue;
        let l = (this.life[i] -= dt);
        const i3 = i * 3;
        let x = P[i3], z = P[i3 + 2];
        const w = s.inside(x, z) ? s.sample(s.w, x, z) : 0;
        if (w < 0.004) l = this.life[i] = Math.min(l, 0.15);   // ran aground: fade out quickly
        if (l <= 0) { this.life[i] = 0; this.alpha[i] = 0; this.nAlive--; continue; }
        const ux = s.sample(s.vx, x, z) * WATER_PACE, uz = s.sample(s.vz, x, z) * WATER_PACE;
        // eased toward the local current, with a little wobble of its own
        const e = Math.min(1, dt * 3);
        this.vel[i * 2] += (ux - this.vel[i * 2]) * e; this.vel[i * 2 + 1] += (uz - this.vel[i * 2 + 1]) * e;
        x += this.vel[i * 2] * dt; z += this.vel[i * 2 + 1] * dt;
        P[i3] = x; P[i3 + 2] = z;
        P[i3 + 1] = s.inside(x, z) ? s.surfaceAt(x, z) + 0.01 : P[i3 + 1];
        const age = this.max[i] - l;
        this.alpha[i] = 0.85 * Math.min(1, age * 6) * Math.min(1, l * 2.5);
      }
      this.aPos.needsUpdate = this.aAlpha.needsUpdate = this.aSize.needsUpdate = true;
    }
    // spread and fade the rings
    if (this.ringsAlive) {
      busy = true;
      for (const m of this.rings) {
        if (!m.visible) continue;
        const u = m.userData;
        u.t += dt;
        const k = u.t / u.life;
        if (k >= 1) { m.visible = false; this.ringsAlive--; continue; }
        const ease = 1 - (1 - k) * (1 - k);
        m.scale.setScalar(u.r0 + (u.r1 - u.r0) * ease);
        m.position.y = s.surfaceAt(u.x, u.z) + 0.012;
        m.material.opacity = u.op * Math.min(1, k * 8) * (1 - k);
        m.material.color.setRGB(0.96 * this.tint.r, 0.98 * this.tint.g, this.tint.b);
      }
    }
    return busy;
  }
}
