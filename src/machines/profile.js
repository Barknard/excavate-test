import {operatorFor,travelGear} from '../framework/operators.js';
// Row 104: one profile per machine, for the router and the job planner (crew lane): how big it is, how fast it goes
// forward and back, how quickly it gets going and stops, how it turns (a turning circle for wheels, a turn on the spot
// for tracks and skid steers), how soon a tap gets it moving, what slopes and wet ground it can take, and what its
// tool reaches (dig, dump and swing reach, blade or bucket width, load, one work cycle), with the clearances it wants
// round it when parked and when it comes up to a job.
//
// Everything here comes from the game itself, never from a second copy of its numbers: the sizes are measured once per
// kind from the machine's own model, the driving numbers are the same ones the driving code uses (Machine.driveStep,
// Heft.traction, the excavator's EX), and the work numbers come from each machine's workProfile(). The drive model is
// checked against real driving (dry and soaked sand) by tools/profilecheck.mjs, which fails when a profile drifts more
// than 15% from how the machine really moves.
//
//   profileOf(m)                  the profile of machine m (a fleet member), made once per kind and kept
//   profileOfKind(kind)           the same by kind, once any machine of that kind has had its profile made
//   loadOf(m)                     how loaded m is now (0..1), for the loaded option below
//   speedOn(p, opts)              steady speed (m/s) on given going: { slope (rise over run, + uphill), ground ('sand',
//                                 'soil', 'gravel', 'clay', 'snow', 'mud', 'rock', 'grass', 'asphalt'), wet (0..1),
//                                 pack (0..255, 128 plain), puddle (standing water depth), loaded (0..1 of a full load),
//                                 reverse }; 0 when it cannot climb it
//   maxClimb(p, opts)             the steepest slope (rise over run) it climbs on that going before it stalls
//   turnTime(p, angle, opts)      seconds to turn by angle (rad): on the spot for tracks and skid steers, on the
//                                 move round its turning circle for wheels (the arc's time)
//   driveTime(p, path, opts)      seconds to drive a path ([[x, z], ...] from where it stands, or a distance) from a
//                                 standstill, with pulling away, easing in at the end and the turns between legs
//   reactTime(m)                  seconds from a tap that gives it an order to it starting to move, as it stands now
//   stopDistance(p, v)            how far it rolls on easing to a stop from speed v
import { HITCH } from '../framework/hitch.js';
import { HEFT, WAKE_GO } from './kit.js';
import { Heft } from '../ride.js';
import { GROUND, feelOf } from '../materials.js';
import { meshesOf, pointsOf } from '../hull.js';

export const PROFILE_VERSION = 1;

// the driving code's own constants (Machine.driveStep, followRoute, Heft.traction): kept here once, read from here
// by profilecheck, so a change to the driving that is not made here shows up as drift
export const DRIVE = {
  ease: { track: [0.35, 1.6], skid: [0.35, 1.6], wheel: [0.3, 1.3] },   // speed near the end: a + dist * k (m/s)
  revK: { wheel: 0.75, track: 1, skid: 1 },   // fallback for tooling with no identified chassis
  thr0: 0.2, thrK: 2.2,                       // pulling away: from thr0 of full speed, rising thrK / heavy a second
  tol: { wheel: 0, track: 0.12, skid: 0.12 },   // where it stops short of the goal (a wheeled route runs to its end)
  aim: 0.12,                                  // tracks: turn on the spot until within this of the way (rad)
  fullStart: 1.9,                             // woken with no order: the whole start-up before it is ready
};

const cache = new Map();
const kindOf = (m) => m.kind || (m.spec && m.spec.kind) || m.constructor.name.toLowerCase();

// the machine's size from its own model, in its own frame (x across, z ahead, y up), its arms and tools as they rest
function measure(m) {
  const pts = m.root ? pointsOf(meshesOf(m.root, new Set()), m.root, 0.15, false) : [];
  const a = [Infinity, Infinity, Infinity], b = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pts.length; i += 3) for (let k = 0; k < 3; k++) { a[k] = Math.min(a[k], pts[i + k]); b[k] = Math.max(b[k], pts[i + k]); }
  if (!(b[0] > a[0])) return null;
  let r = 0;
  for (let i = 0; i < pts.length; i += 3) r = Math.max(r, Math.hypot(pts[i], pts[i + 2]));
  const f = (v) => Math.round(v * 100) / 100;
  return { length: f(b[2] - a[2]), width: f(b[0] - a[0]), height: f(b[1] - a[1]), top: f(b[1]), front: f(b[2]), back: f(-a[2]), side: f(Math.max(b[0], -a[0])), sweep: f(r) };
}

// what each machine's spec says, or the excavator's (it has its own drive, excavator.js EX)
function driveSpec(m) {
  const S = m.constructor.EX || m.spec || {};
  return { steer: S.steer || 'track', speed: S.speed || 1, turnR: S.turnR || 0, turnRate: S.turnRate || 0, pivot: S.pivot || 0,
    ease: S.ease, tol: S.tol, aim: S.aim, turnGrip: S.turnGrip !== false, load: S.load, label: S.label, action: S.action };
}

export function profileOf(m) {
  if (!m) return null;
  const kind = kindOf(m);
  const key=m.spec?.tipper?m.spec.look:kind;
  if (cache.has(key)) return cache.get(key);
  const S = m.spec || {}, D = driveSpec(m),operator=operatorFor(m);
  const H0 = m.heft || new Heft(HEFT[kind] || {}), hl = (m.heftSpec && m.heftSpec.load) ?? (HEFT[kind] && HEFT[kind].load) ?? D.load ?? 0;
  const hs = { mass: H0.mass0, spread: H0.spread, track: H0.track, tread: H0.tread, load: hl };
  const box = S.halfSize || m.halfSize, off = S.boxOffset || m.boxOffset || { x: 0, z: 0 };
  const size = measure(m) || {};
  const heavy = Math.min(2.2, Math.max(0.45, hs.mass / 1.3));
  const work = typeof m.workProfile === 'function' ? m.workProfile() : {};
  const steer = D.steer;
  const p = {
    version: PROFILE_VERSION, kind, label: D.label || kind, steer,
    size: {
      ...size,
      // the box it keeps others out of (contact.js), half sizes about its middle, and the circle it fits in
      box: box ? { hx: box.x, hz: box.z, cx: off.x || 0, cz: off.z || 0 } : null,
      radius: S.radius ?? m.radius ?? size.sweep,
    },
    drive: {
      speed: D.speed,                                       // top speed on flat dry going (m/s)
      operator,
      reverse: D.speed * (operator?.reverse ?? DRIVE.revK[steer] ?? 1),          // backing
      turnR: D.turnR,                                       // wheels: tightest turning circle's radius (m)
      turnRate: D.turnRate,                                 // tracks, skid steers: turning on the spot (rad/s)
      pivot: D.pivot,                                       // where along it the rear axle turns about (m)
      accelT: (1 - DRIVE.thr0) * heavy / DRIVE.thrK,        // standstill to full speed (s)
      ease: D.ease || DRIVE.ease[steer] || DRIVE.ease.track,   // easing in: speed a + dist * k near the end
      tol: D.tol ?? DRIVE.tol[steer] ?? 0.12,               // how near the goal counts as there
      aim: D.aim ?? DRIVE.aim,                              // turning on the spot: until within this of the way (rad)
      turnGrip: D.turnGrip,                                 // whether soft going slows its turn on the spot
      articulated:!!m.trailer, wheelbase:m.trailer?m.wFL.position.z-D.pivot:undefined,
      articulation:m.trailer?{...S.backing,limit:HITCH.stop,planningLimit:HITCH.plan,tailSwing:m.trailer.tail-m.trailer.bogie}:undefined, bogie:m.trailer?.bogie, tail:m.trailer?.tail,
      spinsInPlace: steer !== 'wheel',
    },
    heft: { mass: hs.mass, spread: hs.spread, track: !!hs.track, tread: hs.tread, load: hs.load, heavy },
    react: { wake: WAKE_GO, fullStart: DRIVE.fullStart },
    capacity: m.capacity || S.capacity || work.capacity || 0,
    work,
    clear: {
      park: work.parkGap ?? 0.5,   // gap it wants beyond its box when parked beside another (m)
      approach: work.stand ?? (box ? box.z + Math.abs(off.z || 0) + 0.5 : 2),   // middle to the job when working it
    },
    action: D.action || null,
  };
  cache.set(key, p);
  return p;
}

export function profileOfKind(kind) { return cache.get(kind) || null; }

// how loaded machine m is now, 0..1 (for speedOn's loaded): what its springs carry over its own weight (a full water
// tank, a drum of concrete, a bucket or bed of sand), against a full load
export function loadOf(m) {
  const p = profileOf(m), H = m.heft;
  if (!p || !H || !(p.heft.load > 0)) return 0;
  return Math.min(1, Math.max(0, (H.mass - H.mass0) / p.heft.load));
}

// ---------------------------------------------------------------- the going
const _feel = {};
function going(opts = {}) {
  let gi = 0;
  if (typeof opts.ground === 'number') gi = opts.ground;
  else if (opts.ground) { gi = GROUND.findIndex((g) => g.name === opts.ground); if (gi < 0) gi = 0; }
  const f = feelOf(gi, opts.wet || 0, opts.pack, _feel);
  return { firm: f.firm, grip: f.grip, state: f.state, puddle: Math.min(1, (opts.puddle || 0) * 8) };
}
// a Heft like the machine's, sat on that going: what Heft.traction makes of it once it has settled
function settle(p, opts, climb) {
  const H = new Heft({ mass: p.heft.mass, spread: p.heft.spread, track: p.heft.track, tread: p.heft.tread });
  if (opts.loaded) H.carry(p.heft.load * Math.min(1, Math.max(0, opts.loaded)));
  const g = going(opts);
  const sand = { groundFeel: () => g, inside: () => true, sample: () => g.puddle / 8, w: null };
  H.sense(sand, 0, 0);
  const dt = 1 / 30, v = opts.reverse ? -0.01 : 0.01;
  for (let i = 0; i < 150; i++) H.traction(dt, climb, v);
  return H;
}
const sinOf = (grade) => grade / Math.sqrt(1 + grade * grade);

// the going's share of top speed (Heft.base: 0 where it stalls)
function baseOn(p, opts) {
  const H = settle(p, opts, sinOf(opts.slope || 0));
  return H.stall > 0.5 ? 0 : Math.min(1,H.base);
}
export function speedOn(p, opts = {}) {
  return (opts.reverse ? p.drive.reverse : p.drive.speed) * baseOn(p, opts);
}

export function maxClimb(p, opts = {}) {
  const g = going(opts);
  const H = new Heft({ mass: p.heft.mass, spread: p.heft.spread, track: p.heft.track, tread: p.heft.tread });
  if (opts.loaded) H.carry(p.heft.load * Math.min(1, Math.max(0, opts.loaded)));
  const avail = Math.max(0.15, g.grip - g.puddle * 0.2) * (H.track ? 1.35 : H.tread);
  // Heft.traction stalls where up * (1 + 0.35 heavy) + puddle * 0.15 passes 1.15 x the grip there is
  const up = Math.max(0, (1.15 * avail - g.puddle * 0.15) / (1 + 0.35 * H.heavy));
  return up >= 1 ? Infinity : up / Math.sqrt(1 - up * up);
}

export function turnTime(p, angle, opts = {}) {
  const a = Math.abs(angle);
  if (p.drive.spinsInPlace) {
    const H = settle(p, opts, 0);
    return a / (p.drive.turnRate * (p.drive.turnGrip ? H.turnGo : 1));
  }
  return a * p.drive.turnR / Math.max(0.1, speedOn(p, opts));
}

// a straight run of length d from a standstill, top speed top on going that gives base of it (pulling away from
// thr0, easing in near the end, as Machine.driveStep and Heft.traction do)
function runTime(p, d, top, base) {
  if (!(d > 0)) return 0;
  const [ea, ek] = p.drive.ease, rate = DRIVE.thrK / p.heft.heavy, dt = 1 / 60;
  let x = 0, t = 0, thr = DRIVE.thr0;
  const stop = d - p.drive.tol;
  while (x < stop && t < 600) {
    const left = d - x;
    const s = Math.min(top, ea + left * ek) * base * thr;
    x += Math.min(left, s * dt);
    thr = Math.min(1, thr + dt * rate);
    t += dt;
  }
  return t;
}

export function driveTime(p, path, opts = {}) {
  const base = baseOn(p, opts), v = p.drive.speed * base;
  if (!(v > 0)) return Infinity;
  if (typeof path === 'number') return runTime(p, path, p.drive.speed, base);
  let t = 0, h = opts.heading;
  for (let i = 1; i < path.length; i++) {
    const dx = path[i][0] - path[i - 1][0], dz = path[i][1] - path[i - 1][1], d = Math.hypot(dx, dz);
    if (d < 1e-6) continue;
    let want = Math.atan2(dx, dz),speed=p.drive.speed;
    if (h !== undefined) {
      const angle=Math.abs(Math.atan2(Math.sin(want-h),Math.cos(want-h)));
      if(travelGear(p.drive.operator,p.drive,d,angle,null,Math.min(1,opts.loaded||0))<0){
        want+=Math.PI;speed=p.drive.reverse;
      }
      let e = want - h;
      while (e > Math.PI) e -= Math.PI * 2;
      while (e < -Math.PI) e += Math.PI * 2;
      if (p.drive.spinsInPlace) { if (Math.abs(e) > p.drive.aim) t += turnTime(p, e, opts); }
      else if (Math.abs(e) > 0.05) {
        // wheels: round the turning circle (the arc replaces a little of the straight); too sharp for one arc, a
        // three-point turn (back and forward again about a turning circle's length each)
        const R = p.drive.turnR, cut = Math.min(d, R * Math.tan(Math.min(Math.abs(e), 1.4) / 2));
        if (Math.abs(e) > 2) t += runTime(p, R, p.drive.reverse, base) + runTime(p, R, p.drive.speed, base);
        t += (Math.abs(e) * R - cut) / v;
      }
    }
    t += runTime(p, d, speed, base);
    h = want;
  }
  return t;
}

export function stopDistance(p, v) {
  // easing in: speed a + left * k, so from speed v it starts easing (v - a) / k before the goal
  const [a, k] = p.drive.ease;
  return Math.max(0, (v - a) / k);
}

export function reactTime(m) {
  switch (m.state) {
    case 'asleep': case 'sleeping': return WAKE_GO;
    case 'waking': return Math.max(0, WAKE_GO - (m.t || 0));
    default: return 0;
  }
}

// the profile as plain numbers for a table (tools, the grown-ups' notes)
export function profileRow(p) {
  return { kind: p.kind, steer: p.steer, length: p.size.length, width: p.size.width, height: p.size.height, speed: p.drive.speed,
    reverse: p.drive.reverse, turnR: p.drive.turnR, turnRate: p.drive.turnRate, accelT: +p.drive.accelT.toFixed(2),
    climbDry: +maxClimb(p, { ground: 'sand' }).toFixed(2), climbWet: +maxClimb(p, { ground: 'sand', wet: 1 }).toFixed(2), capacity: p.capacity };
}
