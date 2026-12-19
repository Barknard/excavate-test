import {surface,bedding} from './support.js';
// How a machine sits on the sand and rides over it: a soft suspension, so a machine tips up a dune, noses down into a
// hole, rocks side to side over a ridge and settles with a little bounce, instead of sliding over the bumps.
//
//   const ride = new Ride(halfLength, halfWidth, { samples, freq, damp })
//   ride.aim(groundFn, x, z, heading)   where the body wants to be: resting on the highest points under its feet
//   ride.snap()                         jump straight there (spawning, waking)
//   ride.step(dt)                       spring toward the aim; returns true while still moving
//   ride.y, ride.pitch, ride.roll       the body's height above y = 0 and its tilt (radians)
//
// The aim is a plane fitted through samples along both sides (tracks or wheels), lifted so the body rests on the
// highest of them, the way a track bridges a small dip but tips over a crest. Pitch follows the same sign as the old
// placeOnGround: front higher -> negative rotation.x.
//
// The sprung body on top of that (set by the machine through Heft, below):
//   ride.oy, ride.op, ride.or   extra height and tilt the springs give it (a load squats it, a raised bucket dips the
//                               nose, braking dives it); added to the aim, so they spring in and out with a bounce
//   ride.lean                   how much further than the slope the body leans on a side slope (the springs give on
//                               the low side): 0.12 is 12% more roll
//   ride.maxP, ride.maxR        the most it ever tilts: on anything steeper it rests on the high points at that tilt
//                               instead of following the slope, so nothing ever tips over (it is a toddler game)
//   ride.gp, ride.gr            the slope of the ground itself (not capped, no body lean), for grip and speed
//   ride.tune(freq, damp)       softer or stiffer springs
//   heavy (option, row 82)      a big tracked machine: its tracks bridge lumps and its weight takes a moment to rise
//                               over one, so the lift over a lump or a spill comes on at most HEAVY_UP a second, the
//                               tilt follows the averaged footprint (smoothed over HEAVY_T), and it may press further
//                               into loose sand before the body is shoved up (nothing jumps in one frame)
const TILT_P = 0.5, TILT_R = 0.36;
const KEEP_OUT = 0.08, LAG = 0.06;   // row 67: the most an end or a corner of the body may dip into the ground as it rocks (a full load squats it 0.05)
// (row 67: at rest the underside may touch the ground this much before the body tips or lifts: a whisker of touch is
// no clip, and moving the body for it changed how trucks climb, the cr_feller log truck)
const TOUCH = 0.06;
const HEAVY_UP = 0.4, HEAVY_DOWN = 0.8, HEAVY_T = 0.28, HEAVY_KEEP = 0.16, HEAVY_FOOT = 0.12, HEAVY_SHOVE = 0.6;

export class Ride {
  constructor(halfL, halfW, { samples = 5, freq = 2.4, damp = 0.38, pts = null, heavy = false } = {}) {
    this.heavy = !!heavy; this.tyBase = 0; this.se = 0; this.sp = 0; this.sr = 0; this.hs = false;
    this.halfL = halfL; this.halfW = halfW;
    this.ls = [];
    for (let i = 0; i < samples; i++) this.ls.push(samples === 1 ? 0 : -halfL + (2 * halfL * i) / (samples - 1));
    let sl = 0; for (const l of this.ls) sl += l * l;
    this.sumL2 = Math.max(1e-6, sl * 2);
    this.sumW2 = halfW * halfW * 2 * samples;
    this.w = 2 * Math.PI * freq; this.z = damp;
    this.y = 0; this.vy = 0; this.pitch = 0; this.vp = 0; this.roll = 0; this.vr = 0;
    this.ty = 0; this.tp = 0; this.tr = 0;
    this.oy = 0; this.op = 0; this.or = 0; this.lean = 0; this.maxP = TILT_P; this.maxR = TILT_R;
    this.gp = 0; this.gr = 0;
    this.g = new Float32Array(samples * 2);
    this.under = null; this.ug = null; this.uNeed = 0;
    // where the wheels meet the ground [l, side, give, ...]: not part of the fitted plane, but the body is lifted so none
    // goes further into the ground than its springs give (a crest between the axles, a pile under the last one)
    this.pts = pts && pts.length ? Float32Array.from(pts) : null;
    this.gpt = this.pts ? new Float32Array(this.pts.length / 3) : null;
  }

  aim(ground, x, z, heading) {
    const fx = Math.sin(heading), fz = Math.cos(heading), rx = Math.cos(heading), rz = -Math.sin(heading);
    const { ls, halfW, g } = this;
    let sum = 0, sl = 0, sw = 0, k = 0;
    for (const side of [halfW, -halfW]) for (const l of ls) {
      const v = ground(x + fx * l + rx * side, z + fz * l + rz * side);
      g[k++] = v; sum += v; sl += v * l; sw += v * side;
    }
    const a = sum / k;
    let b = sl / this.sumL2, c = sw / this.sumW2;
    const gp = -Math.atan(b), gr = Math.atan(c);
    this.gp = gp; this.gr = gr;
    // steeper than the cap: rest on the high points at the capped tilt (the low end floats) rather than tip further
    const cp = gp > this.maxP ? this.maxP : gp < -this.maxP ? -this.maxP : gp;
    const cr = gr > this.maxR ? this.maxR : gr < -this.maxR ? -this.maxR : gr;
    if (cp !== gp) b = -Math.tan(cp);
    if (cr !== gr) c = Math.tan(cr);
    let lift = 0; k = 0;
    for (const side of [halfW, -halfW]) for (const l of ls) { lift = Math.max(lift, g[k++] - (a + b * l + c * side)); }
    const P = this.pts;
    if (P) for (let i = 0, j = 0; i < P.length; i += 3, j++) {
      const l = P[i], sd = P[i + 1], v = this.gpt[j] = ground(x + fx * l + rx * sd, z + fz * l + rz * sd);
      lift = Math.max(lift, v - (a + b * l + c * sd) - P[i + 2]);
    }
    this.ty = a + lift + this.oy; this.tyBase = a + this.oy;
    const tp = cp + this.op, tr = cr * (1 + this.lean) + this.or;
    this.tp = tp > this.maxP ? this.maxP : tp < -this.maxP ? -this.maxP : tp;
    this.tr = tr > this.maxR ? this.maxR : tr < -this.maxR ? -this.maxR : tr;
    if (this.under) this.clear(ground, x, z, fx, fz, rx, rz);
  }

  // Row 67: the body's underside beyond its feet (a loader's counterweight, a truck's bumpers and tyre edges, a
  // dozer's rear) must not go into the ground. Each point of this.under (l, side, h: forward, to its side, height of
  // the underside above the feet) that the ground comes over tips the body about the far end of its feet (it rests on
  // that overhang, the way a real machine bellies out on a bank), within the tilt caps; whatever is left lifts it.
  clear(ground, x, z, fx, fz, rx, rz) {
    const U = this.under, n = U.length / 3, G = this.ug;
    for (let i = 0, k = 0; i < n; i++, k += 3) G[i] = ground(x + fx * U[k] + rx * U[k + 1], z + fz * U[k] + rz * U[k + 1]);
    const worst = () => {
      const sp = Math.sin(this.tp), cp = Math.cos(this.tp), sr = Math.sin(this.tr), cr = Math.cos(this.tr);
      let w = 0, wi = -1;
      for (let i = 0, k = 0; i < n; i++, k += 3) {
        const need = G[i] - (this.ty + U[k + 2] * cr * cp + U[k + 1] * sr * cp - U[k] * sp) - TOUCH;
        if (need > w) { w = need; wi = i; }
      }
      this.uNeed = w; return wi;
    };
    let wi = worst();
    if (wi < 0) return;
    // tip (pitch) about the far end of the feet when the worst point overhangs them
    const l = U[wi * 3];
    if (Math.abs(l) > this.halfL + 0.05) {
      const lp = l > 0 ? -this.halfL : this.halfL;
      let np = Math.asin(Math.max(-0.99, Math.min(0.99, Math.sin(this.tp) - this.uNeed / (l - lp))));
      np = np > this.maxP ? this.maxP : np < -this.maxP ? -this.maxP : np;
      this.ty += lp * (Math.sin(np) - Math.sin(this.tp));
      this.tp = np;
      wi = worst();
      if (wi < 0) return;
    }
    // roll about the far side of the feet
    const s2 = U[wi * 3 + 1];
    if (Math.abs(s2) > this.halfW + 0.05) {
      const sp = s2 > 0 ? -this.halfW : this.halfW;
      let nr = Math.asin(Math.max(-0.99, Math.min(0.99, Math.sin(this.tr) + this.uNeed / (s2 - sp))));
      nr = nr > this.maxR ? this.maxR : nr < -this.maxR ? -this.maxR : nr;
      this.ty -= sp * (Math.sin(nr) - Math.sin(this.tr));
      this.tr = nr;
      wi = worst();
      if (wi < 0) return;
    }
    this.ty += this.uNeed;
  }

  // the underside points from a body's grid (hull.js gridOf: columns from lo to hi in the body's own frame, x to its
  // side, z forward): the lowest underside in each half-metre bin round its outline, where that bin reaches past the
  // feet (the feet already rest on the ground). Parts at or below the feet's bottom count as at it (tyres sink a
  // little into sand on purpose).
  setUnder(g, bin = 0.5, top = 1.4) {
    const pts = [];
    if (g) {
      const { x0, z0, nx, nz, cell, lo } = g;
      const bx = Math.max(1, Math.round(nx * cell / bin)), bz = Math.max(1, Math.round(nz * cell / bin));
      for (let bj = 0; bj < bz; bj++) for (let bi = 0; bi < bx; bi++) {
        if (bi > 0 && bi < bx - 1 && bj > 0 && bj < bz - 1) continue;
        const i0 = Math.floor(bi * nx / bx), i1 = Math.floor((bi + 1) * nx / bx), j0 = Math.floor(bj * nz / bz), j1 = Math.floor((bj + 1) * nz / bz);
        let m = Infinity;
        for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) { const v = lo[j * nx + i]; if (v < m) m = v; }
        if (!(m < top)) continue;
        const side = bi === 0 ? x0 + cell * 0.5 : bi === bx - 1 ? x0 + (nx - 0.5) * cell : x0 + (i0 + i1) * 0.5 * cell;
        const l = bj === 0 ? z0 + cell * 0.5 : bj === bz - 1 ? z0 + (nz - 0.5) * cell : z0 + (j0 + j1) * 0.5 * cell;
        if (Math.abs(l) <= this.halfL + 0.05 && Math.abs(side) <= this.halfW + 0.05) continue;
        pts.push(l, side, Math.max(0, m));
      }
    }
    this.under = pts.length ? new Float32Array(pts) : null;
    this.ug = new Float32Array(pts.length / 3);
    this.uNeed = 0;
  }

  tune(freq, damp) { this.w = 2 * Math.PI * freq; this.z = damp; }

  snap() {
    this.y = this.ty; this.pitch = this.tp; this.roll = this.tr;
    this.se = this.ty - this.tyBase; this.sp = this.tp; this.sr = this.tr; this.hs = true;
    this.vy = this.vp = this.vr = 0;
  }

  step(dt) {
    dt = Math.min(dt, 0.05);
    const n = Math.max(1, Math.ceil(dt * this.w / 0.35)), h = dt / n;
    const w2 = this.w * this.w, c = 2 * this.z * this.w;
    // row 82: a heavy machine's aim, eased: the lift over lumps and spills (what the aim adds above the ground's own
    // plane) rises and falls at a walking pace, and the tilt follows the footprint smoothed over HEAVY_T
    let TY = this.ty, TP = this.tp, TR = this.tr;
    if (this.heavy) {
      if (!this.hs) { this.hs = true; this.se = this.ty - this.tyBase; this.sp = this.tp; this.sr = this.tr; }
      const e = this.ty - this.tyBase - this.se, up = HEAVY_UP * dt, dn = HEAVY_DOWN * dt;
      this.se += e > up ? up : e < -dn ? -dn : e;
      const k = 1 - Math.exp(-dt / HEAVY_T);
      this.sp += (this.tp - this.sp) * k; this.sr += (this.tr - this.sr) * k;
      TY = this.tyBase + this.se; TP = this.sp; TR = this.sr;
    }
    for (let i = 0; i < n; i++) {
      this.vy += (w2 * (TY - this.y) - c * this.vy) * h; this.y += this.vy * h;
      this.vp += (w2 * (TP - this.pitch) - c * this.vp) * h; this.pitch += this.vp * h;
      this.vr += (w2 * (TR - this.roll) - c * this.vr) * h; this.roll += this.vr * h;
    }
    // never sink into the sand by more than a whisker on the way down
    if (this.y < TY - 0.06) { this.y = TY - 0.06; if (this.vy < 0) this.vy *= -0.3; }
    // row 67: nor rock or pitch so far on the springs (a knock, a bucketful dropped in the bed) that an end or a corner
    // of the body goes into the ground it last aimed over: the body rides up over it instead (the feet and wheels: below)
    if (this.under) {
      // (the springs may lag the ground's own tilt only a little: on a steep climb a lagging nose drives the blade or
      // bucket into the slope ahead)
      const ep = this.pitch - TP, er = this.roll - TR;
      if (ep > LAG) { this.pitch = TP + LAG; if (this.vp > 0) this.vp = 0; } else if (ep < -LAG) { this.pitch = TP - LAG; if (this.vp < 0) this.vp = 0; }
      if (er > LAG) { this.roll = TR + LAG; if (this.vr > 0) this.vr = 0; } else if (er < -LAG) { this.roll = TR - LAG; if (this.vr < 0) this.vr = 0; }
      const U = this.under, G = this.ug, sp = Math.sin(this.pitch), cp = Math.cos(this.pitch), sr = Math.sin(this.roll), cr = Math.cos(this.roll);
      let w = 0;
      for (let i = 0, k = 0; i < G.length; i++, k += 3) {
        const d = G[i] - (this.y + U[k + 2] * cr * cp + U[k + 1] * sr * cp - U[k] * sp);
        if (d > w) w = d;
      }
      const ko = this.heavy ? HEAVY_KEEP : KEEP_OUT;
      // (a heavy machine is shoved up at most HEAVY_SHOVE a second: the loose sand gives under it meanwhile)
      if (w > ko) { this.y += this.heavy ? Math.min(w - ko, HEAVY_SHOVE * dt) : w - ko; if (this.vy < 0) this.vy = 0; }
    }
    // nor tip a corner into it while the body swings to a new tilt (it stopped on a slope, sand piled under one end):
    // the body rides up over the high corner and keeps swinging from there
    const tb = -Math.tan(this.pitch), tc = Math.tan(this.roll), { ls, halfW, g } = this;
    let lift = 0, k = 0;
    const ft = this.heavy ? HEAVY_FOOT : 0.06;
    for (const side of [halfW, -halfW]) for (const l of ls) lift = Math.max(lift, g[k++] + this.oy - (this.y + tb * l + tc * side) - ft);
    const P = this.pts;
    if (P) for (let i = 0, j = 0; i < P.length; i += 3, j++) lift = Math.max(lift, this.gpt[j] + this.oy - (this.y + tb * P[i] + tc * P[i + 1]) - P[i + 2] - ft);
    if (lift > 0) {
      if (this.heavy) { this.y += Math.min(lift, HEAVY_SHOVE * dt); if (this.vy < 0) this.vy = 0; }
      else { this.y += lift; if (this.vy < 0) this.vy *= -0.3; }
    }
    return !this.settled();
  }

  settled() {
    return Math.abs(this.vy) < 2e-3 && Math.abs(this.vp) < 2e-3 && Math.abs(this.vr) < 2e-3 &&
      Math.abs(this.ty - this.y) < 2e-3 && Math.abs(this.tp - this.pitch) < 2e-3 && Math.abs(this.tr - this.roll) < 2e-3 &&
      (!this.heavy || (Math.abs(this.ty - this.tyBase - this.se) < 2e-3 && Math.abs(this.tp - this.sp) < 2e-3 && Math.abs(this.tr - this.sr) < 2e-3));
  }
}

// A knock from outside (two machines bumping, see contact.js): a kick to the springs' speeds, so the body bobs and
// rocks a moment and settles by itself. dy in units a second, dp (nose down) and dr (roll) in radians a second.
export function jolt(ride, dy, dp, dr) {
  if (!ride) return;
  ride.vy += dy; ride.vp += dp; ride.vr += dr;
}

// Driving through water: each wheel or track corner that is in water pushes a bow wave out to its side, throws up a
// few drops, and stirs a pinch of sand into the water (which the flow carries off and drops where it slows).
// x, z: machine centre; h: heading; hl, hw: half length and half width of the footprint; dist: distance moved (signed).
export function wade(sand, particles, x, z, h, hl, hw, dist, machine) {
  const d = Math.abs(dist);
  if (d < 1e-4) return false;
  if (!sand.waterOn && !sand.waterTotal && !sand.streamArea) {
    machine?.audio?.travelContact?.(machine, d, 0);
    return false;
  }
  const fx = Math.sin(h), fz = Math.cos(h), rx = Math.cos(h), rz = -Math.sin(h), dir = dist > 0 ? 1 : -1;
  let depth = 0;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const lx = sx * hw, lz = sz * hl * 0.85;
    const px = x + fx * lz + rx * lx, pz = z + fz * lz + rz * lx;
    if (!sand.inside(px, pz, 0.3)) continue;
    const wd = sand.sample(sand.w, px, pz);
    if (wd < 0.008) continue;
    depth = Math.max(depth, wd);
    // the leading corners shove water forward and out to their own side
    if (sz === dir) {
      const tx = px + fx * dir * 0.55 + rx * sx * 0.55, tz = pz + fz * dir * 0.55 + rz * sx * 0.55;
      sand.moveWater(px, pz, 0.3, tx, tz, Math.min(0.6, d * 4));
      if (particles && Math.random() < Math.min(1, d * 40 * Math.min(1, wd * 12))) {
        particles.splash({ x: px + fx * dir * 0.2, y: sand.heightAt(px, pz) + wd, z: pz + fz * dir * 0.2 }, 2 + ((wd * 30) | 0));
      }
    }
    sand.churn(px, pz, 0.28, d * 0.06 * Math.min(1, wd * 8));
  }
  machine?.audio?.travelContact?.(machine, d, depth);
  return depth > 0;
}

// Support both shoe edges, the rollers and the curved wraps. The centre
// of the shoe is above its lowest grouser. Correct the carrier position
// before allowing the bottom run to droop into a hollow.
export const SAG_N = 13;
export function trackSag(m,sag,tx,A,k,half=.17,cleat=.033,R=.2) {
  const root=m.root,s=m.sand;
  root.updateMatrix();
  const e=root.matrix.elements;
  const samples=m.shoeSupport??=new Float32Array(2*SAG_N);
  const sink=bedding(m,e[12],e[14],.36);
  const bottom=cleat+.003-sink;
  let lift=0,change=0;
  for(let t=0;t<2;t++){
    const centre=t?tx:-tx;
    for(let i=-3;i<SAG_N+3;i++){
      const wrap=i<0?-i:i>=SAG_N?i-SAG_N+1:0;
      const a=wrap*.22;
      const z=wrap?(i<0?1:-1)*(A+Math.sin(a)*(R+cleat)):A-2*A*i/(SAG_N-1);
      const y=wrap?(R+cleat)*(1-Math.cos(a))-bottom:-bottom;
      let need=-Infinity;
      for(let edge=-1;edge<=1;edge++){
        const x=centre+half*edge;
        const wx=e[0]*x+e[4]*y+e[8]*z+e[12],wz=e[2]*x+e[6]*y+e[10]*z+e[14];
        need=Math.max(need,surface(s,wx,wz)-(e[1]*x+e[5]*y+e[9]*z+e[13]));
      }
      if(!wrap)samples[t*SAG_N+i]=need;
      lift=Math.max(lift,need);
    }
  }
  root.position.y+=lift;
  if(lift>0)root.updateMatrix();
  for(let t=0;t<2;t++)for(let i=0;i<SAG_N;i++){
    const j=t*SAG_N+i,was=sag[t][i];
    // Bridge small gaps and keep the shoe ends on the sprocket tangents.
    const high=i===0||i===SAG_N-1?lift:Math.max(samples[j-1],samples[j],samples[j+1]);
    const want=Math.max(-.09,Math.min(0,(high-lift)/Math.max(.65,e[5])));
    const nv=want>=was?want:was+(want-was)*k;
    change=Math.max(change,Math.abs(nv-was));sag[t][i]=nv;
  }
  return change>.0005;
}
export function sagAt(sag, z, A) {
  const f = Math.min(1, Math.max(0, (A - z) / (2 * A))) * (SAG_N - 1), i = Math.min(SAG_N - 2, f | 0), u = f - i;
  return sag[i] + (sag[i + 1] - sag[i]) * u;
}

// ---------------------------------------------------------------------------------------------------------------------
// Weight, ground and the sprung body. How heavy a machine is right now (its own weight plus what it carries) and how
// the ground under it feels decide how far its wheels sink, how deep a rut it leaves, how quickly it pulls away, how
// it climbs and when its wheels spin; how it moves decides how its body squats, dives, rolls and sloshes on its springs.
//
//   const H = new Heft({ mass, spread, track, bounce, lean, freq, damp, slosh })
//     mass     its own weight (1 is a middling machine); spread: how widely tracks or a wide drum spread it (1 = tyres)
//     bounce   how lively its springs are (1 = tyres, 0.3 = tracks or a heavy drum); lean: extra roll on side slopes
//     freq, damp  its springs when empty; slosh: 1 for a tank of water
//     tread    tyres that grip soft, wet and slippery ground better than plain ones (1; the site pickup's 4x4 mud tyres 1.35)
//   H.ride = ride           the springs it tunes (a heavier load rides lower, slower and with less bounce)
//   H.carry(extra)          the weight of the load now
//   H.sense(sand, x, z)     look at the ground under it (sand.groundFeel when the sand has it, else plain dry sand)
//   H.traction(dt, climb, v)   speed and grip this frame: H.go (driving), H.turnGo (turning on the spot), H.slip
//                           (wheels spinning, 0..1), H.stall (too steep for its grip, 0..1: it stops and slides back)
//   H.state, H.bog          the wet ground state under it (sand.groundFeel's: 'dry', 'damp', 'soupy', 'mud', 'slick',
//                           ...) and how boggy that is (BOG, 0..1): row 71, wheels slow and spin in mud and soupy sand,
//                           tracks hold far better, slick clay gives little grip (so slopes stall)
//   H.rest(dt)              a frame standing still (it loses its way, so the next start pulls away again)
//   H.sinkAt(r, w)          how far a wheel of radius r sinks here (row 100: from the ground's own sink and its press);
//                           w: standing water under that wheel
//   H.rutDepth, H.mark      how deep a rut its tyres cut here (0 on firm ground), how dark its prints are (1 = usual)
//   H.motion(dt, v, kappa)  squat, dive, roll in turns and tank slosh from how it moves (dt 0 resets); true while
//                           the body still sways
//   H.py, H.pp, H.pr        the pose its load and arms give it (set by the machine): drop, nose down, roll
//   H.apply(ride)           hand the pose and the sway to the springs
const clampH = (v, a, b) => (v < a ? a : v > b ? b : v);
const DRY = { firm: 0.4, grip: 0.75 };
const THR0 = 0.2;   // pulling away starts at this share of full speed
const SLURRY = 0.6; // how much softer the ground goes under standing water
// row 100: how hard a loaded tyre presses (Heft press) for the ground's own sink figure; the deepest rut
const SINK_REF = 1.6, RUT_MAX = 0.045;
// row 71: how boggy each wet ground state is (mud and soupy sand drag and spin wheels; slick clay mostly lacks grip,
// which its low grip already says; slush clogs a little). Tracks feel about a third of it (TRACK_BOG).
export const BOG = { mud: 1, soupy: 0.85, slush: 0.6, slick: 0.35, soaked: 0.2, flooded: 1 };
const WHEEL_BOG = 0.34, TRACK_BOG = 0.1, WHEEL_BOG_SPIN = 0.22, TRACK_BOG_SPIN = 0.05;

export class Heft {
  constructor({ mass = 1, spread = 1, track = false, bounce = 1, lean = 0.1, freq = 2.6, damp = 0.32, slosh = 0, tread = 1 } = {}) {
    this.tread = tread;
    this.mass0 = mass; this.mass = mass; this.spread = spread; this.track = track; this.bounce = bounce; this.lean = lean;
    this.freq = freq; this.damp = damp; this.sloshK = slosh; this.fill = 1;
    this.ride = null; this.tuned = false;
    this.feel = { firm: DRY.firm, grip: DRY.grip };
    this.soft0 = 0.875; this.soft = 0.875; this.gripG = DRY.grip; this.puddle = 0;
    this.state = 'dry'; this.bog = 0; this.bogE = 0; this.drag = 0;
    this.go = 1; this.base = 1; this.turnGo = 1; this.slip = 0; this.stall = 0;
    this.thr = 1; this.thrDir = 0;
    this.sp = 0; this.acc = 0; this.kap = 0; this.dp = 0; this.dr = 0; this.swaying = false;
    this.sx = 0; this.sz = 0; this.svx = 0; this.svz = 0;
    this.py = 0; this.pp = 0; this.pr = 0;
  }
  // 0.45 (a skid steer) .. 2.2 (a loaded truck): how hard it is to get going, to climb and to stop
  get heavy() { return clampH(this.mass / 1.3, 0.45, 2.2); }
  // how hard it presses on the ground for its footprint (tracks and wide drums spread the weight)
  get press() { return clampH(this.mass / this.spread / 1.15, 0.35, 2.2); }
  // (row 100 tried ruts as a share of the sink, deeper on soaked ground and under full loads; that changed the narrow
  // gap's traffic enough to fail its gate, 21 of 24 with a 7.8 s standoff, so ruts stay on the old rule while the
  // tyres themselves still sink by each ground's own figure)
  // (row 106: none where the ground cannot sink at all, by its own sink figure: ice, rock, concrete, road, even under a
  // puddle, which only softens ground that gives)
  get rutDepth() { return this.sinkG === 0 ? 0 : Math.min(RUT_MAX, 0.035 * Math.max(0, this.press * this.soft - 0.55)); }
  get mark() { return clampH(1 + 0.8 * (this.press * this.soft - 0.6), 0.7, 1.8); }

  carry(extra) {
    const m = this.mass0 + Math.max(0, extra);
    if (this.tuned && Math.abs(m - this.mass) < 0.005) return;
    this.mass = m; this.tuned = true;
    const r = Math.sqrt(this.mass0 / m);
    if (this.ride) this.ride.tune(this.freq * r, Math.min(0.85, this.damp / r));
  }

  sense(sand, x, z) {
    const f = this.feel;
    if (sand.groundFeel) {
      const g = sand.groundFeel(x, z, f);
      if (g && g !== f) { f.firm = g.firm; f.grip = g.grip; f.state = g.state; f.sink = g.sink; }
      if (!Number.isFinite(f.firm)) f.firm = DRY.firm;
      if (!Number.isFinite(f.grip)) f.grip = DRY.grip;
    } else { f.firm = DRY.firm; f.grip = DRY.grip; f.state = 'dry'; }
    this.state = f.state || 'dry';
    this.bog = BOG[this.state] || 0;
    const w = sand.inside(x, z) ? sand.sample(sand.w, x, z) : 0;
    this.puddle = Math.min(1, w * 8);
    // loose dry sand and wet clay are soft (1), packed soil middling, gravel hard (0); under a puddle it turns to slurry
    this.soft0 = clampH((0.75 - f.firm) / 0.4, 0, 1);
    this.soft = this.soft0 + this.puddle * SLURRY;
    this.gripG = Math.max(0.15, f.grip - this.puddle * 0.2);
    this.sinkG = f.state === 'icy' ? 0 : Number.isFinite(f.sink) ? f.sink : undefined;   // (ice: no sink at all)
  }

  // row 100: how far its tyres or tracks sink here: the ground's own sink for a loaded tyre (materials.js GROUND sink:
  // dry sand some, damp sand firm, soaked sand and wet clay deep, gravel and rock hardly; rolled ground less, fresh dug
  // more) times how hard it presses for its footprint (heavier and loaded deeper, wide tracks shallower), deeper still
  // under standing water
  sinkHere(w) { return this.sinkG * this.press / SINK_REF * (1 + Math.min(1, w * 8) * SLURRY); }
  sinkAt(r, w) {
    // (it eases toward the deepest a tyre goes, 0.3 of its radius: a heavier load still sinks a little further)
    if (this.sinkG !== undefined) { const c = r * 0.3; return c * (1 - Math.exp(-this.sinkHere(w) / c)); }
    const s = this.soft0 + Math.min(1, w * 8) * SLURRY;
    return r * Math.min(0.3, 0.1 * this.press * s * s);
  }

  traction(dt, climb, v) {
    const T = this.track, hv = this.heavy;
    // pulling away: a heavy machine takes a moment to get up to speed, and each change of direction starts again
    const sg = v > 1e-5 ? 1 : v < -1e-5 ? -1 : 0;
    if (sg) {
      if (sg !== this.thrDir) { this.thrDir = sg; this.thr = THR0; } else this.thr = Math.min(1, this.thr + dt * 2.2 / hv);
    }
    const up = climb > 0 ? climb : 0, down = climb < 0 ? -climb : 0;
    // uphill is slow (slower when heavy), downhill a touch quicker; firm ground is a little quicker than loose sand,
    // puddles drag tyres more than tracks, and a heavy machine ploughs a little through soft going
    let g = 1 - up * (T ? 1.1 : 1.6) * (0.75 + 0.25 * hv) + down * 0.3;
    g += (1 - Math.min(1, this.soft)) * 0.1 - this.puddle * (T ? 0.12 : 0.3 / this.tread) * (0.7 + 0.3 * hv)
      - Math.max(0, this.soft - 0.5) * 0.12 * Math.max(0, hv - 1);
    // row 71: mud and soupy sand drag at wheels (less with mud tyres, more when heavy); tracks ride over most of it
    const k = Math.min(1, dt * 4);
    this.bogE += (this.bog - this.bogE) * k;
    const B = this.bogE, bogDrag = B * (T ? TRACK_BOG : WHEEL_BOG / this.tread) * (0.7 + 0.3 * hv);
    this.drag = bogDrag;   // (row 106: the engine feels it too, machine.js)
    // grip: what the climb, the slurry and pulling away ask of the ground, against what the ground can give
    const avail = this.gripG * (T ? 1.35 : this.tread);
    const needC = up * (1 + 0.35 * hv) + this.puddle * 0.15;
    const need = needC + this.puddle * 0.2 + (1 - this.thr) * 0.35 * hv * (T ? 0.5 : 1)
      + B * (T ? TRACK_BOG_SPIN : WHEEL_BOG_SPIN / this.tread);
    this.slip += (clampH((need / avail - 0.4) / 0.6, 0, 1) - this.slip) * k;
    this.stall += (clampH((needC / avail - 1.15) / 0.35, 0, 1) - this.stall) * k;
    // (tracks pivot on the spot as well in mud as on dirt, the mud letting them slide round; wheels feel half the drag)
    this.turnGo += (clampH(g - (T ? 0 : bogDrag * 0.5), 0.45, 1.2) - this.turnGo) * k;
    this.base += (clampH(g - bogDrag, 0.4, 1.2) * (1 - 0.88 * this.stall) - this.base) * k;
    this.go = this.base * this.thr;
  }

  rest(dt) {
    if (this.thr > THR0) this.thr = Math.max(THR0, this.thr - dt * 4);
    if (this.thr <= THR0) this.thrDir = 0;
  }

  motion(dt, v, kappa) {
    if (!(dt > 0)) {
      this.sp = this.acc = this.kap = this.dp = this.dr = 0;
      this.sx = this.sz = this.svx = this.svz = 0;
      return (this.swaying = false);
    }
    const ps = this.sp;
    this.sp += (v / dt - this.sp) * Math.min(1, dt * 7);
    this.acc += ((this.sp - ps) / dt - this.acc) * Math.min(1, dt * 9);
    this.kap += ((v > 1e-5 || v < -1e-5 ? kappa : 0) - this.kap) * Math.min(1, dt * 4);
    // a light machine pitches and rolls more on its springs than the same machine loaded
    const lat = this.sp * this.sp * this.kap, B = this.bounce * Math.sqrt(this.mass0 / this.mass);
    // squat pulling away (nose up), dive braking (nose down), roll out of a turn
    let dp = clampH(-this.acc * 0.006 * B, -0.03 * B, 0.03 * B);
    let dr = clampH(lat * 0.025 * B, -0.035 * B, 0.035 * B);
    let wet = false;
    if (this.sloshK) {
      // the water in the tank surges forward on braking, back on pulling away and outward in a turn, and rocks the
      // body for a few seconds after (half a tank sloshes most)
      const W = 2 * Math.PI * 0.9, Z = 0.12, n = Math.max(1, Math.ceil(dt / 0.02)), h = dt / n;
      for (let i = 0; i < n; i++) {
        this.svz += (-W * W * this.sz - 2 * Z * W * this.svz - this.acc * 0.2) * h; this.sz += this.svz * h;
        this.svx += (-W * W * this.sx - 2 * Z * W * this.svx + lat * 0.25) * h; this.sx += this.svx * h;
      }
      const f = this.fill, amp = this.sloshK * Math.min(1, f * 3) * (1 - 0.55 * f * f);
      dp += clampH(this.sz, -0.05, 0.05) * amp; dr += clampH(this.sx, -0.05, 0.05) * amp;
      wet = Math.abs(this.sz) + Math.abs(this.sx) + (Math.abs(this.svz) + Math.abs(this.svx)) * 0.2 > 4e-4;
      if (!wet) this.sx = this.sz = this.svx = this.svz = 0;
    }
    const busy = wet || Math.abs(this.sp) > 2e-3 || Math.abs(this.acc) > 2e-3;
    if (!busy) { this.sp = this.acc = this.kap = 0; dp = dr = 0; }
    this.dp = dp; this.dr = dr;
    return (this.swaying = busy);
  }

  apply(ride) { ride.oy = this.py; ride.op = this.pp + this.dp; ride.or = this.pr + this.dr; ride.lean = this.lean; }
  // true when the pose or sway differs from what the springs were last given (the springs need a nudge)
  changed(ride) { return Math.abs(this.py - ride.oy) + Math.abs(this.pp + this.dp - ride.op) + Math.abs(this.pr + this.dr - ride.or) > 1e-3; }
}

// A heavy tyre on soft ground leaves a rut: a shallow groove from (x0, z0) to (x1, z1) with the sand pushed up to both
// sides (cut with sand.cutBelow and heaped with sand.addMound: no sand made or lost). Each stroke cuts to `depth`
// below the untouched ground just ahead of it (that ground's slope carried back), so a long drive leaves an even
// groove rather than one that deepens along the way; driving the same line again deepens it until it is `max` below
// its own sides. The groove is at least a few cells wide, as the cut's rounded edge leaves nothing on a narrower one.
const RUT_MO = { v: 0, mat: 0 };
export function rut(sand, x0, z0, x1, z1, r, depth, max = 0.05) {
  if (depth < 0.004 || !sand.cutBelow || !sand.addMound || !sand.inside(x0, z0, 0.6) || !sand.inside(x1, z1, 0.6)) return;
  const len = Math.hypot(x1 - x0, z1 - z0);
  if (len < 1e-3 || len > 1.5) return;
  const dx = sand.dx || 0.125, rr = Math.max(r, dx * 2.4);
  const ux = (x1 - x0) / len, uz = (z1 - z0) / len, px = -uz, pz = ux;
  const sides = (sand.heightAt(x1 + px * rr * 2.4, z1 + pz * rr * 2.4) + sand.heightAt(x1 - px * rr * 2.4, z1 - pz * rr * 2.4)) / 2;
  if (sides - sand.heightAt(x1, z1) > max) return;
  const steps = Math.max(1, Math.ceil(len / (dx * 0.6))), a = rr + dx;
  const cap = 0.06 * (rr / dx) ** 2, off = rr * 1.25, mo = RUT_MO;
  for (let s = 1; s <= steps; s++) {
    const t = s / steps, x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
    if (!sand.inside(x, z)) continue;
    const h1 = sand.heightAt(x + ux * a, z + uz * a), h2 = sand.heightAt(x + ux * 2 * a, z + uz * 2 * a);
    const ref = h1 - (h2 - h1);   // the ground here before the groove, from the slope ahead
    const got = sand.cutBelow(x, z, rr, Math.max(ref - depth, sand.heightAt(x, z) - 2 * depth), cap, mo);
    if (sand.packAt) sand.packAt(x, z, rr * 0.8, 0.62, 0.35);   // the tyre packs the bottom of its groove a little
    if (got <= 0) continue;
    sand.returnCut(x + px * off, z + pz * off, rr * 0.8, 0.5, mo.v);
    sand.returnCut(x - px * off, z - pz * off, rr * 0.8, 0.5, mo.v);
  }
}
