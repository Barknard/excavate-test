// Quick build: a little scene (a lake, a road, a hill, a nature corner, a sand castle or a quarry) in front of the
// camera. A scene card lays the plan on the sand as a soft see-through ghost; the player drags it where they want it
// and presses the big green check, and the fleet builds it for real (buildplan.js, buildjob.js): diggers dig, trucks
// haul, the bulldozer, grader and roller shape, the water truck fills and the crane sets the rocks. Tapping the same
// card again (or the little x on the plan) stops the build.
//
// Public API: new Builder({ sand, extras, fleet, audio, depth, camera, canvas }), .group (the plan, trees and bushes:
//   add it to the scene)
//   .build(id, area, { instant, go })  id one of SCENES; area { x, z, ra, rb }: the middle of the view and how far
//                     the scene may reach along screen right (ra) and screen down (rb), in world units (see buildArea
//                     in main.js). The plan first waits on the sand for the player to drag it where they want it (or
//                     tap a spot), turn it with the round arrow and press the big green check (.go()); only then do
//                     the machines build it. go: true builds it at once where it lies (tests, the console);
//                     instant: true (a hidden grown-up option) morphs the sand into it at once instead.
//   .placing (the plan waits for the check)     .go() the check     .turn() the round arrow
//   .release(m, keepChild)  the child took machine m over: it drops its build work     .cancel() stops the build
//   .onChange(id | null)    set it to hear when a build starts or ends (the picker marks the card)
//   .update(dt) -> true while anything moves     .clear() (the sandbox was reset)     .busy (a scene is growing)
//
// The instant morph spreads out from the middle over about three seconds: each cell eases from its old height to its new one
// over DUR seconds, starting a little later the further out it is. Only the cells still moving are touched, and each
// 16 x 16 block is touched every other frame (half the blocks one frame, the other half the next), so a scene costs
// about as much to draw as a machine digging. Building again over a scene replaces it, and the reset smooths it away.
import * as THREE from 'three';
import { BLOCK } from './sim.js';
import { toon, PartBuilder } from './toon.js';
import { BuildWork } from './buildjob.js';

export const SCENES = ['lake', 'road', 'hill', 'nature', 'castle', 'quarry'];
const AX = Math.SQRT1_2, AZ = -Math.SQRT1_2;   // screen right, on the ground (as in main.js)
const BX = Math.SQRT1_2, BZ = Math.SQRT1_2;    // screen down, on the ground
const DUR = 0.9;      // seconds each cell takes to reach its new height
const SPREAD = 1.5;   // seconds from the middle starting to the edge starting
const WDUR = 1.0;     // seconds the water takes to rise once the ground is done (a flat surface rising, so it hardly flows)
const ODUR = 0.3;     // seconds the water already standing in the scene takes to drain away first
const MARGIN = 2.2;   // world units past the scene where it blends into the sand around it
import {KIND} from './materials.js';
import {inBank} from './biomes.js';
const SAND = 0, SOIL = 1, GRAVEL = 2, CLAY = 3;
const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
const bump = (x) => (x > -1 && x < 1 ? (1 - x * x) * (1 - x * x) : 0);

// ------------------------------------------------------------------ the scenes
// Each scene is made once per build: make(ra, rb, rnd) returns { cell(a, b, o), props, trees, spring }.
// cell fills o for the point (a along screen right, b along screen down, world units from the middle):
//   o.S  height above the base level        o.g  kind on top (-1: leave the ground's kind as it is)
//   o.u  kind under the top layer            o.t  thickness of the top layer (when u differs from g)
//   o.m  moisture (-1: leave as it is)       o.W  water surface above the base level (-Infinity: no water)
// props: [toy kind, a, b] dropped on the sand at the end (extras.js toys the crane can lift);
// trees: ['tree' | 'bush', a, b, size]; spring: { a, b, rate, secs }: water welling up there for a while.
function plain(o) { o.S = 0; o.g = -1; o.u = -1; o.t = 0; o.m = -1; o.W = -Infinity; }

const MAKERS = {
  // a bowl with a clay bottom full of water, a sandy beach round it, rocks and a log on the shore
  lake(ra, rb, rnd) {
    const la = ra * 0.54, lb = rb * 0.5, D = clamp(0.14 * Math.min(la, lb), 0.5, 0.8);
    const p1 = rnd() * TAU, p2 = rnd() * TAU;
    const shore = (th) => 1 + 0.07 * Math.sin(3 * th + p1) + 0.04 * Math.sin(5 * th + p2);
    const WL = -0.1;
    const at = (q, th) => [Math.cos(th) * la * q, Math.sin(th) * lb * q];
    const props = [], th0 = rnd() * TAU;
    [['rock', 1.28], ['rock2', 1.32], ['pebble', 1.22], ['log', 1.42], ['stick', 1.3], ['pebble', 1.25]].forEach(([k, q], n) => props.push([k, ...at(q * shore(th0 + n * 1.05), th0 + n * 1.05)]));
    return {
      props,
      cell(a, b, o) {
        plain(o);
        const th = Math.atan2(b / lb, a / la);
        const q = Math.hypot(a / la, b / lb) / shore(th);
        o.g = SAND; o.u = SAND; o.m = 0.08;
        if (q < 1) {
          const s = 1 - q * q;
          o.S = -D * s * (0.75 + 0.25 * s);
        }
        o.S += 0.24 * bump((q - 1.14) / 0.32);   // the beach rim
        if (q < 0.93) { o.g = CLAY; o.u = SAND; o.t = 0.2; o.m = 1; }
        else if (q < 1.25) o.m = 0.45 * sstep(1.25, 0.95, q);
        if (q < 1.02 && o.S < WL) o.W = WL;
      },
    };
  },

  // a curving gravel road across the view, a little raised, with neat soil shoulders
  road(ra, rb, rnd) {
    const amp = rb * (0.2 + 0.12 * rnd()) * (rnd() < 0.5 ? -1 : 1), ph = (rnd() - 0.5) * 1.2, fr = Math.PI * 0.85 / ra;
    const HW = 1.15, SW = 0.75, LIFT = 0.16;
    return {
      props: [['pebble', -ra * 0.5, 0], ['rock', ra * 0.45, 0]].map(([k, a]) => [k, a, amp * Math.sin(fr * a + ph) + (HW + SW + 0.9) * (a < 0 ? 1 : -1)]),
      cell(a, b, o) {
        plain(o);
        const bc = amp * Math.sin(fr * a + ph), sl = amp * fr * Math.cos(fr * a + ph);
        const d = Math.abs(b - bc) / Math.sqrt(1 + sl * sl);   // distance across the road
        o.S = LIFT * sstep(HW + SW, HW + 0.05, d);
        o.m = 0.1;
        if (d < HW) { o.g = GRAVEL; o.u = KIND.roadbase; o.t = 0.22; }
        else if (d < HW + SW + 0.35) { o.g = SOIL; o.u = SOIL; }
      },
    };
  },

  // a big soil hill with a gravel path winding up it, sand round its foot
  hill(ra, rb, rnd) {
    const R = Math.min(ra, rb) * 0.88, Hm = clamp(0.42 * R, 1.4, 2.8);
    const H = (r) => (r < R ? Hm * 0.5 * (1 + Math.cos(Math.PI * r / R)) : 0);
    const turns = 1.3, TH = TAU * turns, th0 = rnd() * TAU, dir = rnd() < 0.5 ? 1 : -1;
    const r0 = R * 0.95, r1 = R * 0.16, PW = 0.62;
    const props = [];
    for (let n = 0; n < 3; n++) { const t = th0 + dir * (n * 2.2 + 0.4); props.push([n === 1 ? 'boulder2' : 'rock', Math.cos(t) * R * 1.08, Math.sin(t) * R * 1.08]); }
    return {
      props,
      cell(a, b, o) {
        plain(o);
        const r = Math.hypot(a, b);
        let S = H(r);
        if (r < R * 0.8) { o.g = SOIL; o.u = SOIL; o.m = 0.3; }
        if (r < R + 0.6) {
          // the path: the nearest turn of the spiral, its height flat across, so it is a shelf cut into the hill
          const rel = ((dir * (Math.atan2(b, a) - th0)) % TAU + TAU) % TAU;
          let best = 1e9, rs = 0;
          for (let k = 0; k < 2; k++) {
            const t = rel + k * TAU;
            if (t > TH) break;
            const rr = r0 - (r0 - r1) * t / TH, dd = Math.abs(r - rr);
            if (dd < best) { best = dd; rs = rr; }
          }
          const f = sstep(PW + 0.3, PW, best);
          if (f > 0) S = mix(S, H(rs) + 0.02, f);
          if (f > 0.5) { o.g = GRAVEL; o.u = SOIL; o.t = 0.18; o.m = 0.15; }
        }
        if (r > R * 0.8 && r < R * 1.12 && o.g !== GRAVEL) { o.g = SAND; o.u = SAND; o.m = 0.1; }
        o.S = S;
      },
    };
  },

  // a soft meadow sloping down to a pond, a stream running from a spring into it, a sandy bank, rocks, sticks and trees
  nature(ra, rb, rnd) {
    const flip = rnd() < 0.5 ? 1 : -1;
    const Ps = [0.6 * ra * flip, -0.55 * rb], Pp = [-0.48 * ra * flip, 0.36 * rb];
    const rp = clamp(0.27 * Math.min(ra, rb), 1.5, 2.8);
    let Dx = Ps[0] - Pp[0], Dz = Ps[1] - Pp[1];
    const dl = Math.hypot(Dx, Dz); Dx /= dl; Dz /= dl;
    const Pe = [Pp[0] + Dx * rp * 0.5, Pp[1] + Dz * rp * 0.5];   // the stream ends in the pond
    const L = Math.hypot(Pe[0] - Ps[0], Pe[1] - Ps[1]), ux = (Pe[0] - Ps[0]) / L, uz = (Pe[1] - Ps[1]) / L, nx = -uz, nz = ux;
    const A = Math.min(1.5, 0.11 * L), DROP = 1.1, WL = -0.12, CW = 0.4;
    const NP = 72, path = new Float32Array(NP * 2);
    for (let q = 0; q < NP; q++) {
      const s = q / (NP - 1), off = A * Math.sin(TAU * 1.2 * s) * (1 - 0.6 * s) * Math.sin(Math.PI * Math.min(1, s * 3));
      path[q * 2] = Ps[0] + ux * L * s + nx * off; path[q * 2 + 1] = Ps[1] + uz * L * s + nz * off;
    }
    const tilt = (a, b) => DROP * (1 - clamp(((a - Ps[0]) * ux + (b - Ps[1]) * uz) / L, -0.25, 1));
    const ph = [rnd() * TAU, rnd() * TAU];
    const near = (a, b) => {   // distance to the stream and how far along it (0 at the spring, 1 in the pond)
      let bd = 1e9, bs = 0;
      for (let q = 0; q < NP; q++) { const d = (a - path[q * 2]) ** 2 + (b - path[q * 2 + 1]) ** 2; if (d < bd) { bd = d; bs = q; } }
      return [Math.sqrt(bd), bs / (NP - 1)];
    };
    // trees and bushes near the edges of the scene, clear of the stream and the pond
    const trees = [], props = [];
    for (let tries = 0; tries < 60 && trees.length < 6; tries++) {
      const t = rnd() * TAU, q = 0.62 + rnd() * 0.3, a = Math.cos(t) * ra * q, b = Math.sin(t) * rb * q;
      if (near(a, b)[0] < 1.8 || Math.hypot(a - Pp[0], b - Pp[1]) < rp + 1.8 || Math.hypot(a - Ps[0], b - Ps[1]) < 1.6) continue;
      if (trees.some(([, x, z]) => Math.hypot(x - a, z - b) < 2.2)) continue;
      trees.push([trees.length < 2 ? 'tree' : 'bush', a, b, 0.75 + rnd() * 0.3]);
    }
    const along = (s, side) => { const q = Math.round(s * (NP - 1)); return [path[q * 2] + nx * side, path[q * 2 + 1] + nz * side]; };
    props.push(['rock', ...along(0.22, 1.0)], ['pebble', ...along(0.45, -0.95)], ['rock2', ...along(0.66, 1.1)]);
    props.push(['stick', ...along(0.34, -1.5)], ['branch', ...along(0.8, 1.6)], ['log', Pp[0] - Dx * 0.2 + nx * (rp + 1.1), Pp[1] - Dz * 0.2 + nz * (rp + 1.1)]);
    return {
      props, trees,
      spring: { a: Ps[0], b: Ps[1], rate: 2.2, secs: 40 },
      cell(a, b, o) {
        plain(o);
        const [d, s] = near(a, b);
        const qp = Math.hypot(a - Pp[0], b - Pp[1]) / rp;
        const calm = sstep(0.6, 2.4, d) * sstep(1.1, 1.9, qp);
        let S = tilt(a, b) + 0.17 * Math.sin(a * 0.55 + ph[0]) * Math.cos(b * 0.62 + ph[1]) * calm;
        S += 0.13 * bump((qp - 1.15) / 0.32);   // a low lip round the pond, so it holds what the stream brings
        o.g = SOIL; o.u = SOIL; o.m = 0.3;
        // the stream: a channel whose bed falls steadily from the spring to the pond
        const bed = DROP * (1 - s) - 0.2;
        if (d < CW + 0.65 && qp > 0.6) {
          const inC = bed + 0.08 * (d / CW) ** 2;
          S = d < CW ? inC : mix(bed + 0.08, Math.max(S, bed + 0.2), sstep(CW, CW + 0.65, d));
          if (d < CW + 0.12) { o.g = CLAY; o.u = SOIL; o.t = 0.12; o.m = 0.8; if (d < CW * 0.75) o.W = S + 0.035; }
        }
        // the spring: a little pool at the top
        const qs = Math.hypot(a - Ps[0], b - Ps[1]) / 0.65;
        if (qs < 1.4) { S = Math.min(S, bed - 0.08 * bump(qs / 1.4) + 0.02); if (qs < 1.1) { o.g = CLAY; o.u = SOIL; o.t = 0.12; o.m = 1; } }
        // the pond, with a sandy bank
        if (qp < 1) { const t = 1 - qp * qp; S = Math.min(S, -0.62 * t * (0.7 + 0.3 * t)); }
        if (qp < 0.95) { o.g = KIND.silt; o.u = KIND.greyclay; o.t = 0.15; o.m = 1; }
        else if (qp < 1.5 && o.g !== CLAY) { o.g = SAND; o.u = SOIL; o.t = 0.12; o.m = 0.35; }
        if (qp < 1.02 && S < WL) o.W = WL;
        o.S = S;
      },
    };
  },

  // a damp sand castle with four towers and battlements, a moat full of water and a ramp over it to the gate
  castle(ra, rb, rnd) {
    const K = clamp(0.26 * Math.min(ra, rb), 1.4, 2.3), HK = 1.15, TR = 0.72, HT = HK + 0.55;
    const MI = K * Math.SQRT2 + TR + 0.55, MO = MI + 1.2, WL = -0.1;   // the round moat's inner and outer edge
    const corner = (a, b) => Math.min(Math.hypot(Math.abs(a) - K, Math.abs(b) - K), 9);
    return {
      props: [['pebble', -MO - 0.9, MO * 0.4], ['stick', MO * 0.6, MO + 0.9]],
      cell(a, b, o) {
        plain(o);
        o.g = SAND; o.u = SAND; o.m = 0.6;
        const ax = Math.abs(a), bz = Math.abs(b);
        const e = Math.max(ax, bz), e4 = Math.hypot(a, b);   // square (the keep) and round (the moat)
        let S = 0;
        // the keep: a block with sloping sides (damp sand stands steep) and battlements round its top edge
        if (e < K + 0.45) {
          S = HK * sstep(K + 0.45, K, e);
          if (e < K && e > K - 0.32) S += 0.24 * (Math.sin((ax > bz ? b : a) * Math.PI / 0.5) > 0 ? 1 : 0);
          else if (e <= K - 0.32) S = HK - 0.12;   // the courtyard, a little lower than the walls
        }
        // round towers at the corners, with their own battlements
        const tc = corner(a, b);
        if (tc < TR + 0.4) {
          let T = HT * sstep(TR + 0.4, TR, tc);
          if (tc < TR && tc > TR - 0.25) { const ang = Math.atan2(bz - K, ax - K); T += 0.22 * (Math.sin(ang * 8) > 0 ? 1 : 0); }
          else if (tc <= TR - 0.25) T = HT - 0.1;
          S = Math.max(S, T);
        }
        // the moat
        if (e4 > MI - 0.4 && e4 < MO + 0.5) S = Math.min(S, -0.48 * bump((e4 - (MI + MO) / 2) / ((MO - MI) / 2 + 0.4)));
        // the ramp at the front: up from the far side of the moat to the gate
        if (b > 0 && ax < 0.62 + 0.3 && b < MO + 0.9) {
          const f = sstep(0.62 + 0.3, 0.62, ax), R = HK * sstep(MO + 0.9, K + 0.1, b) - 0.02;
          if (b > K - 0.32) S = mix(S, Math.max(R, -0.02), f);
        }
        if (S < WL && e4 > MI - 0.6 && e4 < MO + 0.6) { o.W = WL; o.m = 1; }
        o.S = S;
      },
    };
  },

  // a quarry: a pit stepped down in terraces with a ramp to the bottom, clay at the bottom, a gravel heap beside it
  quarry(ra, rb, rnd) {
    const pa = ra * 0.6, pb = rb * 0.58, side = rnd() < 0.5 ? 1 : -1;
    const hx = -side * ra * 0.72, hz = -rb * 0.55, hr = clamp(0.24 * Math.min(ra, rb), 1.5, 2.4);
    const STEP = 0.55;
    return {
      props: [['boulder', -side * pa * 0.25, pb * 0.15], ['rock2', side * pa * 0.1, -pb * 0.3], ['rock', -side * pa * 0.55, pb * 0.55]],
      cell(a, b, o) {
        plain(o);
        const q = Math.hypot(a / pa, b / pb);
        o.g = SOIL; o.u = SAND; o.t = 0.35; o.m = 0.2;
        let S = 0, level = 0;
        if (q < 1) {
          // three terraces, each riser a soft slope
          const x = (1 - q) * 4;
          level = Math.min(3, Math.floor(x));
          S = -STEP * (level + (level < 3 ? sstep(0.5, 1, x - level) : 0));
          o.g = level >= 2 ? CLAY : GRAVEL; o.u = CLAY; o.t = 0.15; o.m = 0.25;
          if (level >= 3) { o.g = CLAY; o.u = CLAY; o.m = 0.6; }
        }
        // the ramp: from the rim at one side down to the bottom, cut and filled straight
        const rx = side * a, rz = b - pb * 0.05;
        if (Math.abs(rz) < 1.0 && rx > pa * 0.2 && rx < pa * 1.15) {
          const R = -STEP * 3 * sstep(pa * 1.15, pa * 0.25, rx), f = sstep(1.0, 0.72, Math.abs(rz));
          S = mix(S, R, f);
          if (f > 0.5) { o.g = GRAVEL; o.u = CLAY; o.t = 0.18; }
        }
        // the gravel heap
        const qh = Math.hypot(a - hx, b - hz) / hr;
        if (qh < 1) { S = Math.max(S, 1.25 * (1 - qh * qh) ** 1.3); o.g = KIND.crushedstone; o.u = KIND.rubble; o.t = .55; o.m = 0.1; }
        if (q < 0.25 && S < -STEP * 3 + 0.1) o.W = -STEP * 3 + 0.08;
        o.S = S;
      },
    };
  },
};

// ------------------------------------------------------------------ trees and bushes (Nature only)
let TPL = null;
function plantTemplates() {
  if (TPL) return TPL;
  const make = (fn) => { const pb = new PartBuilder(); fn(pb); return pb.build(new THREE.Group(), { thickness: 0.02 }); };
  const trunk = toon(0x8b5a2b), leaf = toon(0x4f9a42), leaf2 = toon(0x67b350), bush = toon(0x5e9e48), bush2 = toon(0x76b85a);
  TPL = {
    tree: make((pb) => {
      pb.add(new THREE.CylinderGeometry(0.09, 0.13, 1.1, 9), trunk, 0, 0.55, 0);
      pb.add(new THREE.SphereGeometry(0.62, 14, 10), leaf, 0, 1.45, 0);
      pb.add(new THREE.SphereGeometry(0.46, 14, 10), leaf2, 0.36, 1.2, 0.2);
      pb.add(new THREE.SphereGeometry(0.42, 14, 10), leaf2, -0.33, 1.25, -0.16);
    }),
    bush: make((pb) => {
      pb.add(new THREE.SphereGeometry(0.38, 12, 9), bush, 0, 0.28, 0);
      pb.add(new THREE.SphereGeometry(0.29, 12, 9), bush2, 0.32, 0.22, 0.13);
      pb.add(new THREE.SphereGeometry(0.27, 12, 9), bush2, -0.29, 0.2, -0.1);
    }),
  };
  return TPL;
}

// ------------------------------------------------------------------ the builder
export class Builder {
  constructor({ sand, extras, fleet, audio, depth = 3.5, camera = null, canvas = null }) {
    this.sand = sand; this.extras = extras; this.fleet = fleet || []; this.audio = audio; this.depth = depth;
    this.camera = camera; this.canvas = canvas;
    this.onChange = null;
    this.work = new BuildWork(this);   // the fleet building a scene (buildjob.js)
    this.group = new THREE.Group(); this.group.name = 'build';
    this.job = null;       // the scene being grown
    this.plants = [];      // trees and bushes standing in the sand
    this.toys = [];        // the rocks, sticks and logs a scene dropped (taken away when the next one is built)
    this.springs = [];     // water welling up for a while
    this.drops = [];       // rocks and sticks still to drop in: { k, x, z, at (seconds from now) }
    this.busy = false;
  }

  // build scene id in area { x, z, ra, rb } (see the top of this file): the same scene again stops the build
  build(id, area, { instant = false, go = false } = {}) {
    const make = MAKERS[id];
    if (!make || !area) return false;
    if (!instant) {
      if (this.work.id === id) { this.work.cancel(); return false; }
      if (id === 'nature') plantTemplates();   // made once now, not in the frame the trees go in
      const ok = this.work.start(id, area, { place: !go });
      this.busy = this.work.active;
      return ok;
    }
    if (this.work.active) this.work.drop();
    if (this.job) this.finish();
    const s = this.sand, n = s.n, dx = s.dx, half = s.size / 2;
    // the scene's size: what fits on the screen, not too small and never so big it is a chore to undo
    const ra = clamp(area.ra * 0.86, 4.5, 11), rb = clamp(area.rb * 0.8, 4.5, 11);
    const ext = 1 + MARGIN / Math.min(ra, rb);
    const ex = Math.hypot(ra * AX, rb * BX) * ext, ez = Math.hypot(ra * AZ, rb * BZ) * ext;
    const cx = clamp(area.x, -half + ex + 0.4, half - ex - 0.4) || 0, cz = clamp(area.z, -half + ez + 0.4, half - ez - 0.4) || 0;
    let seed = (Math.random() * 2147483646 + 1) | 0;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const sc = make(ra, rb, rnd);
    if (sc.trees && sc.trees.length) plantTemplates();  // made once now, not in the frame the scene finishes
    const [ci0, cj0] = s.toCell(cx - ex, cz - ez), [ci1, cj1] = s.toCell(cx + ex, cz + ez);
    const i0 = Math.max(0, Math.floor(ci0)), i1 = Math.min(n - 1, Math.ceil(ci1)), j0 = Math.max(0, Math.floor(cj0)), j1 = Math.min(n - 1, Math.ceil(cj1));
    // the base level the scene sits on: between the sand there now and a fresh fill, so it neither floats nor sinks
    let sum = 0, cnt = 0;
    for (let j = j0; j <= j1; j += 2) for (let i = i0; i <= i1; i += 2) { sum += s.h[j * n + i]; cnt++; }
    const base = clamp(0.5 * (cnt ? sum / cnt : this.depth) + 0.5 * this.depth, this.depth - 0.7, this.depth + 0.5);
    // every cell the scene touches: where it starts and ends, and when it moves
    const cap = (i1 - i0 + 1) * (j1 - j0 + 1);
    const J = {
      id, sc, cx, cz, ra, rb, base, t: 0, i0, j0, i1, j1, end: 0, propsDone: false,
      idx: new Int32Array(cap), h0: new Float32Array(cap), hT: new Float32Array(cap), m0: new Float32Array(cap), mT: new Float32Array(cap),
      w0: new Float32Array(cap), wT: new Float32Array(cap), delay: new Float32Array(cap), ep: new Float32Array(cap), wa: new Float32Array(cap),
      g: new Int8Array(cap), u: new Uint8Array(cap), tt: new Float32Array(cap), kset: new Uint8Array(cap), wgt: new Float32Array(cap), N: 0, wN: 0, dmax: 0,
    };
    const o = {};
    let maxEnd = 0;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = (i + 0.5) * dx - half, z = (j + 0.5) * dx - half;
      const ox = x - cx, oz = z - cz, a = ox * AX + oz * AZ, b = ox * BX + oz * BZ;
      const p = Math.hypot(a / ra, b / rb);
      if (p >= ext) continue;
      const wx=x+s.ox,wz=z+s.oz;
      if(inBank(wx,wz,.5))continue;
      const wgt = p <= 1 ? 1 : sstep(ext, 1, p);
      sc.cell(a, b, o);
      const k = j * n + i, c = J.N++;
      J.idx[c] = k; J.wgt[c] = wgt;
      J.h0[c] = s.h[k] + s.sed[k]; s.sed[k] = 0; s.fine[k] = 0;
      J.hT[c] = Math.max(0.05, J.h0[c] + (base + o.S - J.h0[c]) * wgt);
      J.m0[c] = s.m[k]; J.mT[c] = o.m >= 0 ? mix(s.m[k], o.m, wgt) : s.m[k];
      J.w0[c] = s.w[k];
      J.wT[c] = o.W > -1e9 && wgt > 0.5 ? Math.max(0, base + o.W - J.hT[c]) : 0;
      J.g[c] = o.g >= 0 && wgt >= 0.5 ? o.g : -1; J.u[c] = o.u >= 0 ? o.u : o.g >= 0 ? o.g : 0; J.tt[c] = o.t;
      // inside the scene, ground it does not colour is plain sand, so a new scene never shows bits of the last one
      if (J.g[c] < 0 && wgt >= 0.5 && (s.mat[k] !== SAND || s.under[k] !== SAND)) { J.g[c] = SAND; J.u[c] = SAND; J.tt[c] = 0; }
      // from the middle outward, a little ragged so the front does not read as a ring
      const fr = ((Math.imul(i, 374761393) + Math.imul(j, 668265263)) >>> 0) / 4294967296;
      J.delay[c] = 0.1 + SPREAD * Math.min(1, p / ext) + 0.18 * fr;
      maxEnd = Math.max(maxEnd, J.delay[c] + DUR);
      if (J.wT[c] > 0) { J.wN++; J.dmax = Math.max(J.dmax, J.wT[c]); }
    }
    J.morphEnd = maxEnd; J.end = maxEnd + (J.wN ? WDUR : 0);
    J.wList = new Int32Array(J.wN); for (let c = 0, q = 0; c < J.N; c++) if (J.wT[c] > 0) J.wList[q++] = c;
    J.oList = []; for (let c = 0; c < J.N; c++) if (J.w0[c] > 0) J.oList.push(c);
    J.od = 0;
    J.touched = new Uint8Array(s.nb * s.nb);
    this.job = J;
    this.busy = true;
    // the last scene's loose bits go: its rocks and sticks, its plants, its spring
    for (const t of this.toys) this.dropToy(t);
    this.toys.length = 0;
    for (const p of this.plants) this.group.remove(p.obj);
    this.plants.length = 0;
    this.springs.length = 0; this.drops.length = 0;
    if (this.audio && this.audio.whoosh) this.audio.whoosh();
    return true;
  }

  dropToy(t) {
    const e = this.extras;
    if (!e || t.st === 'held') return;
    e.group.remove(t.obj); t.st = 'gone';
    const q = e.toys.indexOf(t);
    if (q >= 0) e.toys.splice(q, 1);
  }

  // the sandbox was reset: the scene's leftovers go with it
  clear() {
    this.work.drop();
    this.job = null; this.busy = false;
    for (const t of this.toys) this.dropToy(t);
    this.toys.length = 0;
    for (const p of this.plants) this.group.remove(p.obj);
    this.plants.length = 0;
    this.springs.length = 0; this.drops.length = 0;
  }

  // jump to the end of the scene being grown (a new one was picked before it finished)
  finish() { if (this.job) { this.job.t = this.job.end + 1; this.step(this.job, true); this.done(this.job); } }

  // the child took machine m over (an order of its own, or its stop sign): it drops its part of the build
  release(m, keepChild = true) { this.work.release(m, keepChild); }
  cancel() { this.work.cancel(); }
  // placing (see buildjob.js): the plan waits on the sand for the player to move it, turn it and press the check
  get placing() { return this.work.placing; }
  go() { return this.work.go(); }
  turn() { this.work.turn(); }
  // for the build job: a tree or bush grows in at (x, z); a spring wells up there for a while
  plant(k, x, z, sz) {
    const T = plantTemplates(), s = this.sand;
    if (!T[k] || !s.inside(x, z)) return;
    const obj = T[k].clone(true);
    for (const ch of obj.children) ch.castShadow = true;
    obj.position.set(x, s.heightAt(x, z), z);
    obj.rotation.y = Math.random() * TAU;
    obj.scale.setScalar(0.01);
    this.group.add(obj);
    this.plants.push({ obj, x, z, s: sz, r: (k === 'tree' ? 0.42 : 0.45) * sz, grow: 0, fall: 0, fx: 0, fz: 0, chk: 0, k, yaw: obj.rotation.y });
  }
  spring(x, z, rate, secs) { this.springs.push({ x, z, rate, left: secs, t: 0 }); }

  update(dt) {
    dt = Math.min(dt, 0.1);
    let busy = this.work.update(dt);
    const J = this.job;
    if (J) {
      J.t += dt;
      this.step(J, false);
      if (J.t >= J.end) this.done(J);
      busy = true;
    }
    busy = this.updateSprings(dt) || busy;
    busy = this.updatePlants(dt) || busy;
    this.busy = !!this.job || this.work.active;
    return busy;
  }

  // one frame of the morph: every cell still moving eases toward its new height (half the blocks each frame)
  step(J, all) {
    const s = this.sand, n = s.n, B = BLOCK, nb = s.nb, h = s.h, m = s.m, w = s.w, t = J.t;
    const par = this.flip = (this.flip || 0) ^ 1;
    const touched = J.touched;
    // the water that was here drains away first, before the ground moves under it (so it never sloshes)
    if (J.od < 1 && J.oList.length) {
      const d = Math.min(1, t / ODUR), dd = d - J.od;
      for (const c of J.oList) { const k = J.idx[c]; if (w[k] > 0) s.setWaterCell(k, Math.max(0, w[k] - J.w0[c] * dd)); }
      J.od = d;
    }
    for (let c = 0; c < J.N; c++) {
      const p = (t - J.delay[c]) / DUR;
      if (p <= 0) continue;
      const k = J.idx[c], i = k % n, j = (k / n) | 0;
      const ep0 = J.ep[c];
      if (ep0 >= 1 && J.kset[c]) continue;
      if (!all && ((((i >> 4) + (j >> 4)) & 1) !== par) && p < 1) continue;
      const e = p >= 1 ? 1 : p * p * p * (p * (p * 6 - 15) + 10);
      if (e !== ep0) {
        h[k] = J.h0[c] + (J.hT[c] - J.h0[c]) * e;
        m[k] = J.m0[c] + (J.mT[c] - J.m0[c]) * e;
        J.ep[c] = e;
      }
      if (!J.kset[c] && e >= 0.5) {
        J.kset[c] = 1;
        const g = J.g[c];
        if (g >= 0) s.setGround(k, g, J.u[c], J.tt[c]);
      }
      touched[((j / B) | 0) * nb + ((i / B) | 0)] = 1;
    }
    // the blocks that changed: redraw, let the sand settle, let water flow
    for (let b = 0; b < touched.length; b++) {
      if (!touched[b]) continue;
      touched[b] = 0;
      s.dirty[b] = 1; s.awake[b] = 1;
      if (s.wetBlock[b]) { s.wake[b] = 40; s.waterOn = true; s.wdirty[b] = 1; }
    }
    // once the ground is done the new water rises as one flat surface, so it barely needs to flow anywhere
    if (J.wN && t > J.morphEnd) {
      const f = Math.min(1, (t - J.morphEnd) / WDUR), e = f * f * (3 - 2 * f), drop = (1 - e) * J.dmax;
      for (let q = 0; q < J.wN; q++) {
        const c = J.wList[q], want = J.wT[c] - drop;
        if (want > J.wa[c]) { const k = J.idx[c]; s.setWaterCell(k, w[k] + want - J.wa[c]); J.wa[c] = want; }
      }
    }
  }

  // the scene is done: every kind of ground set exactly (anything that slid while it grew is tidied), then its
  // rocks and sticks drop in, trees grow and the spring starts
  done(J) {
    const s = this.sand, n = s.n, nb = s.nb, B = BLOCK;
    for (let c = 0; c < J.N; c++) {
      const g = J.g[c], k = J.idx[c];
      if (g < 0 || (s.mat[k] === g && s.under[k] === J.u[c])) continue;
      s.setGround(k, g, J.u[c], J.tt[c]);
      s.dirty[(((k / n) | 0) / B | 0) * nb + ((k % n) / B | 0)] = 1;
    }
    // let the whole scene settle once more (only the blocks whose look changed are redrawn)
    for (let bj = (J.j0 / B) | 0; bj <= ((J.j1 / B) | 0); bj++) for (let bi = (J.i0 / B) | 0; bi <= ((J.i1 / B) | 0); bi++) s.awake[bj * nb + bi] = 1;
    const toWorld = (a, b) => [J.cx + a * AX + b * BX, J.cz + a * AZ + b * BZ];
    // toys already lying in the scene come up onto the new ground
    if (this.extras) for (const t of this.extras.toys) {
      if (t.st !== 'out') continue;
      const a = (t.x - J.cx) * AX + (t.z - J.cz) * AZ, b = (t.x - J.cx) * BX + (t.z - J.cz) * BZ;
      if (Math.hypot(a / J.ra, b / J.rb) < 1.2 && s.inside(t.x, t.z)) t.y = Math.max(t.y, s.heightAt(t.x, t.z));
    }
    const lim = s.size / 2 - 0.8;
    // its rocks and sticks drop in one after another
    (J.sc.props || []).forEach(([k, a, b], q) => {
      const [x, z] = toWorld(a, b);
      if (Math.abs(x) <= lim && Math.abs(z) <= lim) this.drops.push({ k, x, z, at: 0.1 + q * 0.18 });
    });
    const T = J.sc.trees && J.sc.trees.length ? plantTemplates() : null;
    for (const [k, a, b, sz] of J.sc.trees || []) {
      const [x, z] = toWorld(a, b);
      if (Math.abs(x) > lim || Math.abs(z) > lim) continue;
      const obj = T[k].clone(true);
      for (const ch of obj.children) ch.castShadow = true;
      obj.position.set(x, s.heightAt(x, z), z);
      obj.rotation.y = Math.random() * TAU;
      obj.scale.setScalar(0.01);
      this.group.add(obj);
      this.plants.push({ obj, x, z, s: sz, r: (k === 'tree' ? 0.42 : 0.45) * sz, grow: -0.25 * this.plants.length, fall: 0, fx: 0, fz: 0, chk: 0, k, yaw: obj.rotation.y });
    }
    if (J.sc.spring) { const sp = J.sc.spring, [x, z] = toWorld(sp.a, sp.b); this.springs.push({ x, z, rate: sp.rate, left: sp.secs, t: 0 }); }
    this.job = null;
  }

  // a spring wells up for a while, so the stream runs; it fades out at the end
  updateSprings(dt) {
    if (this.drops.length) {
      for (const d of this.drops) {
        if ((d.at -= dt) > 0 || !this.extras || !this.extras.addToy) continue;
        const s = this.sand;
        this.toys.push(this.extras.addToy(d.k, d.x, d.z, s.heightAt(d.x, d.z) + 0.6 + Math.random() * 0.4, Math.random() * TAU, 'out'));
      }
      this.drops = this.drops.filter((d) => d.at > 0);
      if (!this.springs.length) return true;
    }
    if (!this.springs.length) return false;
    for (const sp of this.springs) {
      sp.left -= dt; sp.t += dt;
      const f = Math.min(1, sp.t / 1.5) * Math.min(1, Math.max(0, sp.left) / 6);
      if (f > 0) this.sand.addWater(sp.x, sp.z, 0.32, sp.rate * f * dt);
    }
    this.springs = this.springs.filter((sp) => sp.left > 0);
    return true;
  }

  // plants grow in, follow the sand, and a machine driving into one knocks it over (it stays lying there)
  updatePlants(dt) {
    if (!this.plants.length) return false;
    const s = this.sand, ex = this.extras, dir = [0, 0];
    let busy = false;
    for (const p of this.plants) {
      const o = p.obj;
      if (p.grow < 1) { p.grow = Math.min(1, p.grow + dt / 0.8); const g = Math.max(0, p.grow), e = 1 + 0.25 * Math.sin(g * Math.PI) * (1 - g); o.scale.setScalar(p.s * Math.max(0.01, g * e)); busy = true; }
      if ((p.chk -= dt) <= 0) {
        p.chk = 0.12;
        if (s.inside(p.x, p.z)) { const y = s.heightAt(p.x, p.z) - 0.04; if (Math.abs(o.position.y - y) > 0.004) { o.position.y = y; busy = true; } }
        if (!p.fall && ex && ex.clearance && ex.clearance(p.x, p.z, dir) < p.r) { p.fall = 0.001; p.fx = dir[0]; p.fz = dir[1]; }
      }
      if (p.fall > 0 && p.fall < 1) {
        // tips over away from the machine, with a little bounce at the end
        p.fall = Math.min(1, p.fall + dt / 0.7);
        const f = p.fall, ang = (Math.PI / 2 - 0.12) * (f * f) - 0.1 * Math.sin(Math.PI * Math.max(0, f - 0.8) / 0.2) * (f > 0.8 ? 1 : 0);
        _ax.set(p.fz, 0, -p.fx).normalize();
        _q.setFromAxisAngle(_ax, ang);
        _q2.setFromAxisAngle(_up, p.yaw);
        o.quaternion.copy(_q).multiply(_q2);
        busy = true;
      }
    }
    return busy;
  }
}
const _ax = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
