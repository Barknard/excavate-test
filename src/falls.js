// Row 60 (water half): the Nature Preserve's waterfall. The spring rises in its head pool on the rock shelf and spills
// over the notch in the lip, a drop of FALL units into its pool (the rock is geology.js's, lane W). This draws the
// falling water as a gravity-accelerated nappe sheet with Kelvin-Helmholtz breakup, ballistic lip/splash-crown droplets,
// energetic radial whitewater churn rings where it lands, and a soft mist drifting up from the foot with the wind.
//
// The fall runs on the real water: while the lip is in the sim window the sheet is as full as the water running over
// the notch, else the spring's whole flow (the river is running).
//
// Public API: new Waterfall(fall, sand) (fall: geology.js Geology.fall), .group goes in the scene,
//   .update(dt, wind, tint) returns true while it is on screen, large enough to see and running.
import * as THREE from 'three';
import { BLOCK } from './sim.js';

const SEG_X = 6, SEG_Y = 14;   // the sheet's grid (across, down)
const MIST = 36;               // mist puffs
const DROPS = 96;              // ballistic lip droplets (first half) + splash-crown droplets at foot (second half)
const G_ACCEL = 9.81;          // gravity (m/s^2)
const SPREAD = 0.25;           // the sheet widens this much (a share of its width) by the time it lands
const FOOT_R = 0.6;            // the churn's radius at the foot
const FLOW_EASE = 0.5;         // how fast the sheet follows the water over the lip (a share a second)

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

const NOISE = `
  float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y); }`;

export class Waterfall {
  constructor(fall, sand) {
    this.fall = fall; this.sand = sand;
    this.group = new THREE.Group();
    this.flow = 1; this.t = 0; this.seenAt = -1; this.px = 0; this.frame = 0;
    const [lx, lz] = fall.lip, [fx, fz] = fall.foot;
    const ax = fx - lx, az = fz - lz, L = Math.hypot(ax, az) || 1, dx = ax / L, dz = az / L;
    const cx = -dz, cz = dx, W = fall.width || 1.2;
    this.lx = lx; this.lz = lz; this.fx = fx; this.fz = fz;
    this.dx = dx; this.dz = dz; this.cx = cx; this.cz = cz; this.L = L; this.W = W;
    this.tFall = Math.sqrt(2 * Math.max(0.25, fall.drop) / G_ACCEL);
    this.vLip = L / this.tFall;
    this.u = {
      uTime: { value: 0 }, uFlow: { value: 1 }, uTint: { value: new THREE.Color(1, 1, 1) }, uViewH: { value: 800 },
    };
    // ---- the sheet: lip to foot, curving down as water off a ledge does (level at the lip, ever steeper) ----
    const pos = new Float32Array((SEG_X + 1) * (SEG_Y + 1) * 3), uv = new Float32Array((SEG_X + 1) * (SEG_Y + 1) * 2), idx = [];
    for (let j = 0; j <= SEG_Y; j++) {
      const s = j / SEG_Y, y = fall.top - fall.drop * s * s, half = W * 0.5 * (1 + SPREAD * s);
      for (let i = 0; i <= SEG_X; i++) {
        const a = i / SEG_X - 0.5, k = j * (SEG_X + 1) + i;
        pos[k * 3] = lx + dx * L * s + cx * 2 * a * half;
        pos[k * 3 + 1] = y + 0.01;
        pos[k * 3 + 2] = lz + dz * L * s + cz * 2 * a * half;
        uv[k * 2] = i / SEG_X; uv[k * 2 + 1] = s;
        if (i < SEG_X && j < SEG_Y) idx.push(k, k + SEG_X + 1, k + 1, k + 1, k + SEG_X + 1, k + SEG_X + 2);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeBoundingSphere();
    const sheetMat = new THREE.ShaderMaterial({
      uniforms: this.u, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `
        uniform float uTime; uniform float uFlow; uniform vec3 uTint; varying vec2 vUv;
        ${NOISE}
        void main(){
          // gravity-accelerated nappe flow: speed scales as sqrt(0.35 + v), clear glassy aqua over the lip
          // breaking up via Kelvin-Helmholtz shear streaks into frothy whitewater sheets and torn irregular ribbons
          float v = vUv.y, spd = sqrt(0.35 + v);
          float fl = v * (0.7 + 0.9 * v);
          float kh = vn(vec2(vUv.x * 7.5 + sin(v * 7.0 - uTime * 3.8) * 0.35 * v, fl * 3.4 - uTime * 4.8 * spd));
          float rib = vn(vec2(vUv.x * 22.0 + (kh - 0.5) * 0.9, fl * 6.8 - uTime * 6.8 * spd));
          float st = kh * 0.62 + rib * 0.38;
          float edge = smoothstep(0.0, 0.16, vUv.x) * (1.0 - smoothstep(0.84, 1.0, vUv.x));
          // torn irregular water ribbons as the nappe accelerates toward the plunge pool
          float breakup = smoothstep(0.24, 0.88, v);
          float ribbonMask = mix(1.0, smoothstep(0.24, 0.62, st + 0.18 * uFlow), breakup);
          float body = smoothstep(0.42 - 0.38 * uFlow, 0.72 - 0.35 * uFlow, st * edge + 0.32 * uFlow);
          float foam = smoothstep(0.28, 0.92, v) * 0.58 + smoothstep(0.50, 0.82, st) * 0.42;
          float a = uFlow * edge * body * ribbonMask * (0.58 + 0.34 * st) * smoothstep(0.0, 0.05, v);
          if (a < 0.01) discard;
          vec3 aqua = vec3(0.42, 0.78, 0.88);
          vec3 white = vec3(0.97, 0.99, 1.0);
          vec3 c = mix(aqua, white, clamp(foam + st * 0.25, 0.0, 1.0));
          gl_FragColor = vec4(c * uTint, a);
          #include <colorspace_fragment>
        }`,
    });
    this.sheet = new THREE.Mesh(g, sheetMat);
    this.sheet.renderOrder = 4;
    // (drawn at all: the frame it was, and how many pixels a unit takes there, so the fall animates only on screen)
    const v2 = new THREE.Vector2(), wp = new THREE.Vector3(fx, fall.bottom, fz), cp = new THREE.Vector4();
    this.sheet.onBeforeRender = (renderer, scene, camera) => {
      renderer.getDrawingBufferSize(v2);
      this.u.uViewH.value = v2.y;
      cp.set(wp.x, wp.y, wp.z, 1).applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix);
      this.px = camera.projectionMatrix.elements[5] * v2.y * 0.5 / Math.max(1e-6, cp.w);
      this.seenAt = this.frame;
    };
    this.group.add(this.sheet);
    // ---- the churn at the foot: energetic radially expanding whitewater foam rings on the plunge pool ----
    const dg = new THREE.CircleGeometry(FOOT_R, 28);
    dg.rotateX(-Math.PI / 2);
    const churnMat = new THREE.ShaderMaterial({
      uniforms: this.u, transparent: true, depthWrite: false,
      vertexShader: `varying vec2 vP; void main(){ vP = position.xz / ${FOOT_R.toFixed(2)}; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `
        uniform float uTime; uniform float uFlow; uniform vec3 uTint; varying vec2 vP;
        ${NOISE}
        void main(){
          float r = length(vP);
          vec2 dir = r > 1e-4 ? vP / r : vec2(1.0, 0.0);
          float n1 = vn(vP * 4.5 - dir * uTime * 2.4);
          float n2 = vn(vP * 9.0 + vec2(uTime * 1.5, -uTime * 1.9));
          float rings = 0.5 + 0.5 * sin((r * 4.8 - uTime * 3.4) * 6.28318 * 0.35 + n1 * 4.0);
          float core = 1.0 - smoothstep(0.0, 0.52, r);
          float ringBand = smoothstep(0.25, 0.85, rings) * (1.0 - smoothstep(0.42, 1.0, r));
          float boil = smoothstep(0.28, 0.78, n1 * 0.55 + n2 * 0.45 + core * 0.45);
          float a = uFlow * (core * 0.68 + ringBand * 0.58) * boil * (1.0 - smoothstep(0.72, 1.0, r));
          if (a < 0.01) discard;
          gl_FragColor = vec4(vec3(0.97, 0.99, 1.0) * uTint, a);
          #include <colorspace_fragment>
        }`,
    });
    this.churn = new THREE.Mesh(dg, churnMat);
    this.churn.position.set(fx, fall.bottom + 0.02, fz);
    this.churn.renderOrder = 4;
    this.group.add(this.churn);
    // ---- ballistic lip droplets + splash-crown droplets (DROPS = 96) ----
    this.dp = new Float32Array(DROPS * 3); this.dv = new Float32Array(DROPS * 3);
    this.ds = new Float32Array(DROPS); this.da = new Float32Array(DROPS);
    this.dl = new Float32Array(DROPS); this.dxm = new Float32Array(DROPS);
    const drg = new THREE.BufferGeometry();
    this.aDP = new THREE.BufferAttribute(this.dp, 3).setUsage(THREE.DynamicDrawUsage);
    this.aDS = new THREE.BufferAttribute(this.ds, 1).setUsage(THREE.DynamicDrawUsage);
    this.aDA = new THREE.BufferAttribute(this.da, 1).setUsage(THREE.DynamicDrawUsage);
    drg.setAttribute('position', this.aDP); drg.setAttribute('aSize', this.aDS); drg.setAttribute('aAlpha', this.aDA);
    const dropsMat = new THREE.ShaderMaterial({
      uniforms: this.u, transparent: true, depthWrite: false,
      vertexShader: `
        attribute float aSize; attribute float aAlpha; uniform float uViewH; varying float vA;
        void main(){ vA = aAlpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(aSize * projectionMatrix[1][1] * uViewH * 0.5 / max(0.05, gl_Position.w), 1.5, 48.0); }`,
      fragmentShader: `
        uniform vec3 uTint; varying float vA;
        void main(){ float r = length(gl_PointCoord - 0.5); float a = vA * (1.0 - smoothstep(0.18, 0.5, r));
          if (a < 0.01) discard; gl_FragColor = vec4(vec3(0.97, 0.99, 1.0) * uTint, a);
          #include <colorspace_fragment>
        }`,
    });
    this.drops = new THREE.Points(drg, dropsMat);
    this.drops.frustumCulled = false;
    this.drops.renderOrder = 5;
    this.group.add(this.drops);
    for (let i = 0; i < DROPS; i++) this.spawnDrop(i, Math.random());
    // ---- the mist: a few big, faint puffs rising from the foot and drifting off with the wind ----
    this.mp = new Float32Array(MIST * 3); this.mv = new Float32Array(MIST * 3);
    this.ms = new Float32Array(MIST); this.ma = new Float32Array(MIST);
    this.ml = new Float32Array(MIST); this.mx = new Float32Array(MIST);
    const mg = new THREE.BufferGeometry();
    this.aMP = new THREE.BufferAttribute(this.mp, 3).setUsage(THREE.DynamicDrawUsage);
    this.aMS = new THREE.BufferAttribute(this.ms, 1).setUsage(THREE.DynamicDrawUsage);
    this.aMA = new THREE.BufferAttribute(this.ma, 1).setUsage(THREE.DynamicDrawUsage);
    mg.setAttribute('position', this.aMP); mg.setAttribute('aSize', this.aMS); mg.setAttribute('aAlpha', this.aMA);
    const mistMat = new THREE.ShaderMaterial({
      uniforms: this.u, transparent: true, depthWrite: false,
      vertexShader: `
        attribute float aSize; attribute float aAlpha; uniform float uViewH; varying float vA;
        void main(){ vA = aAlpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(aSize * projectionMatrix[1][1] * uViewH * 0.5 / gl_Position.w, 1.0, 160.0); }`,
      fragmentShader: `
        uniform vec3 uTint; varying float vA;
        void main(){ float r = length(gl_PointCoord - 0.5); float a = vA * (1.0 - smoothstep(0.1, 0.5, r));
          if (a < 0.005) discard; gl_FragColor = vec4(vec3(0.95, 0.97, 1.0) * uTint, a);
          #include <colorspace_fragment>
        }`,
    });
    this.mist = new THREE.Points(mg, mistMat);
    this.mist.frustumCulled = false;
    this.mist.renderOrder = 5;
    this.group.add(this.mist);
    for (let i = 0; i < MIST; i++) this.puff(i, Math.random());   // (already drifting when the preserve opens)
  }

  spawnDrop(i, age = 0) {
    const i3 = i * 3;
    let life;
    if (i < (DROPS >> 1)) {
      const off = (Math.random() - 0.5) * this.W * 0.92;
      this.dp[i3] = this.lx + this.cx * off;
      this.dp[i3 + 1] = this.fall.top + 0.02;
      this.dp[i3 + 2] = this.lz + this.cz * off;
      const hsp = this.vLip * (0.82 + Math.random() * 0.36);
      const lat = (Math.random() - 0.5) * 0.32;
      this.dv[i3] = this.dx * hsp + this.cx * lat;
      this.dv[i3 + 1] = (Math.random() - 0.35) * 0.4;
      this.dv[i3 + 2] = this.dz * hsp + this.cz * lat;
      life = this.tFall * (1.05 + Math.random() * 0.25);
      this.ds[i] = 0.06 + Math.random() * 0.06;
    } else {
      const a = Math.random() * Math.PI * 2, r0 = 0.08 + Math.random() * FOOT_R * 0.45;
      this.dp[i3] = this.fx + Math.cos(a) * r0;
      this.dp[i3 + 1] = this.fall.bottom + 0.03;
      this.dp[i3 + 2] = this.fz + Math.sin(a) * r0;
      const vr = 0.75 + Math.random() * 1.25;
      this.dv[i3] = Math.cos(a) * vr;
      this.dv[i3 + 1] = 1.5 + Math.random() * 1.9;
      this.dv[i3 + 2] = Math.sin(a) * vr;
      life = 0.36 + Math.random() * 0.28;
      this.ds[i] = 0.055 + Math.random() * 0.055;
    }
    this.dxm[i] = life;
    this.dl[i] = life * (1 - age);
    const t = life * age;
    this.dp[i3] += this.dv[i3] * t;
    this.dp[i3 + 1] += this.dv[i3 + 1] * t - 0.5 * G_ACCEL * t * t;
    this.dp[i3 + 2] += this.dv[i3 + 2] * t;
    this.dv[i3 + 1] -= G_ACCEL * t;
  }

  // mist puff i from the foot (age: how far through its life it starts)
  puff(i, age = 0) {
    const [fx, fz] = this.fall.foot, a = Math.random() * Math.PI * 2, r = Math.random() * FOOT_R * 0.8;
    const life = 3.5 + Math.random() * 2.5;
    this.mx[i] = life; this.ml[i] = life * (1 - age);
    this.mp[i * 3] = fx + Math.cos(a) * r; this.mp[i * 3 + 1] = this.fall.bottom + 0.05; this.mp[i * 3 + 2] = fz + Math.sin(a) * r;
    this.mv[i * 3] = Math.cos(a) * 0.08; this.mv[i * 3 + 1] = 0.12 + Math.random() * 0.12; this.mv[i * 3 + 2] = Math.sin(a) * 0.08;
    // (started part way: moved on as far as it would have got)
    const t = life * age;
    for (let c = 0; c < 3; c++) this.mp[i * 3 + c] += this.mv[i * 3 + c] * t;
  }

  // how much water runs over the lip now (0..1): the sim's water at the notch while it is in the window, else the
  // spring's whole flow
  flowNow() {
    const s = this.sand, [lx, lz] = this.fall.lip;
    if (!s || !s.inside || !s.inside(lx, lz) || !s.w) return 1;
    return smooth(0.004, 0.04, s.sample(s.w, lx, lz));
  }

  update(dt, wind = [1, 0], tint = null) {
    this.frame++;
    const want = this.flowNow();
    this.flow += (want - this.flow) * Math.min(1, dt * FLOW_EASE);
    if (this.flow < 0.003 && want < 0.003) this.flow = 0;
    this.u.uFlow.value = this.flow;
    if (tint) this.u.uTint.value.copy(tint);
    this.group.visible = this.flow > 0;
    // only while on screen and big enough to see does it move (and keep the picture drawing)
    const live = this.flow > 0 && this.frame - this.seenAt <= 2 && this.px > 4;
    if (!live) return false;
    this.t += dt;
    this.u.uTime.value = this.t;
    for (let i = 0; i < DROPS; i++) {
      let l = (this.dl[i] -= dt);
      const i3 = i * 3;
      this.dv[i3 + 1] -= G_ACCEL * dt;
      this.dp[i3] += this.dv[i3] * dt;
      this.dp[i3 + 1] += this.dv[i3 + 1] * dt;
      this.dp[i3 + 2] += this.dv[i3 + 2] * dt;
      if (l <= 0 || this.dp[i3 + 1] <= this.fall.bottom) { this.spawnDrop(i, 0); l = this.dl[i]; }
      const k = 1 - l / this.dxm[i];
      this.da[i] = 0.85 * this.flow * smooth(0, 0.12, k) * (1 - smooth(0.75, 1, k));
    }
    this.aDP.needsUpdate = this.aDS.needsUpdate = this.aDA.needsUpdate = true;
    // subtle mass-conserving plunge-pool sediment boil at the impact ring
    const s = this.sand;
    if (this.flow > 0.05 && s && s.inside && s.inside(this.fx, this.fz) && s.w) {
      const n = s.n, nb = s.nb, dx = s.dx;
      const [ci, cj] = s.toCell(this.fx, this.fz), rc = (FOOT_R * 1.25) / dx;
      const i0 = Math.max(0, Math.floor(ci - rc)), i1 = Math.min(n - 1, Math.ceil(ci + rc));
      const j0 = Math.max(0, Math.floor(cj - rc)), j1 = Math.min(n - 1, Math.ceil(cj + rc));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const d = Math.hypot(i - ci, j - cj) / rc;
        if (d > 1) continue;
        const k = j * n + i;
        if (s.w[k] <= 0.015) continue;
        const floor = s.rock !== null ? s.rock[k] : 0.05;
        const avail = s.h[k] - floor;
        if (avail <= 0.01 || s.sed[k] >= 0.08) continue;
        const ds = Math.min(avail - 0.01, (0.08 - s.sed[k]) * 0.5, 0.004 * this.flow * dt * (1 - d * 0.6));
        if (ds > 0) {
          s.h[k] -= ds; s.sed[k] += ds; s.sedMat[k] = s.mat[k];
          if (s.mat[k] !== s.under[k] || s.fresh[k] > 0) s.lose(k, ds);
          const b = ((j / BLOCK) | 0) * nb + ((i / BLOCK) | 0);
          s.wdirty[b] = 1;
          if (s.wake[b] < 8) { s.wake[b] = 8; s.waterOn = true; }
        }
      }
    }
    const wx = wind[0] * 0.18, wz = wind[1] * 0.18;
    for (let i = 0; i < MIST; i++) {
      let l = (this.ml[i] -= dt);
      if (l <= 0) { this.puff(i); l = this.ml[i]; }
      const k = 1 - l / this.mx[i], i3 = i * 3;
      // rising slower as it spreads, eased into the wind
      const e = Math.min(1, dt * 0.6);
      this.mv[i3] += (wx - this.mv[i3]) * e; this.mv[i3 + 2] += (wz - this.mv[i3 + 2]) * e; this.mv[i3 + 1] *= 1 - dt * 0.25;
      this.mp[i3] += this.mv[i3] * dt; this.mp[i3 + 1] += this.mv[i3 + 1] * dt; this.mp[i3 + 2] += this.mv[i3 + 2] * dt;
      this.ms[i] = 0.35 + 0.9 * k;
      this.ma[i] = 0.16 * this.flow * smooth(0, 0.25, k) * (1 - smooth(0.55, 1, k));
    }
    this.aMP.needsUpdate = this.aMS.needsUpdate = this.aMA.needsUpdate = true;
    return true;
  }
}
