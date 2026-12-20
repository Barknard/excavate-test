// Solid machines: they bump instead of driving through each other, and they look where they are going.
//
// Footprints. Every machine stands on a few circles along its body ([z, r, x] in its own frame: z forward, x to its
// right), fitted to the model; a loader's or skid steer's bucket and the excavator's bucket add circles while they hang
// low (a bucket raised over a truck's side does not count, so a digger can tip into a bed it stands beside), and so do
// a backhoe's stabiliser legs, which stand out past its body folded, swinging or down. The tower
// crane's footing and the big things lying on the sand (the two boulders, the log) are fixed obstacles.
//
//   feet(m)                    the footprint now: [[z, r, x], ...] (body first, then any low tool; m.nBody = body count)
//   overlapAt(m, x, z, h, gap) how far that footprint, put at (x, z, h), presses into everything else (summed over all
//                              pairs of circles, `gap` added to each pair); hit.who is then the deepest one
//   blocked(m, nx, nz, nh)     the move rule: a move may not press deeper in, except that turning on the spot may press up
//                              to TURN_TOL further (the bump below pushes it back out); moves that ease off always go
//   traffic(m, d, dt)          before a move: 0..1 of the speed to use. It looks ahead along the path, slows for whatever
//                              is there, and when two machines meet the one with the lower rank waits (rank: a load, a
//                              team job, the child's chosen machine go first); a waiting machine that is still in the
//                              other's way after a while backs off (m.giveWay is set: the machine's own code backs it up)
//   bump(m, who, speed)        a soft knock when a moving machine is stopped by something: a little jolt on the springs
//                              of both, a gentle "bonk" and a puff of dust (at most one per pair every couple of seconds)
//   standOff(m, o, bx, bz, ux, uz) how far from (bx, bz) along (ux, uz) m must stand, facing back, to clear o's body
//   settle(fleet, time, dt)    once a frame (the first machine to update calls it): any bodies that overlap are pushed
//                              apart, the heavier pushing the lighter more (Heft mass, load included); fixed things never
//                              move. Tools never push (a swinging arm does not shove a truck); idle machines are never
//                              touched once apart, so nothing jitters and the picture can go quiet.
//   obstacleDiscs(m, out)      every other footprint circle and fixed obstacle, flat [x, z, r, ...] (for route planning)
// Cheap enough for eleven machines on a 2019 iPad: every pair is first tested by bounding circles.
import {approachPose} from './framework/chassis.js';
import { HITCH } from './framework/hitch.js';
import { trailerYaw } from './rig.js';
import { jolt } from './ride.js';

export const GAP = 0.06;          // the gap a driving machine keeps from everything
const GRAZE = 0.1;               // any move may press this much (summed, gap included): settle slides it off
const TURN_TOL = 0.12;            // turning on the spot may press this much deeper (summed, gap included)
const ASIDE_TOL = 0.3;            // moving aside for the machine that asked may graze it this much (summed, gap included)
const RB_MID = 0.5, RB_R = 0.32, RB_REACH = 3.4;   // a rock breaker's hammer: its middle (down from its pin), a circle round it, and how far out it can be
const LOW = 1.2;                  // a bucket lower than this (above the machine's base) sweeps the ground
const LOOK = 2.4;                 // how far ahead a driving machine looks
const PUSH_MIN = 0.012;           // overlaps smaller than this are left alone (no jitter)
const PUSH_MAX = 0.09;            // the most a body is pushed in one frame (soft, not a snap)
const YIELD_BACK = 1.1;           // a machine that has waited this long and is still in the way pulls aside
const YIELD_MAX = 6;              // waiting for a crossing machine ends after this long
const CORNER = 0.35;           // the circles at a box's corners for the route planner (body())
const HEAD_LOW = 2.3;             // a felling head whose pin is lower than this (above the machine's base) is in the way
const HEAD_R0 = 0.55;             // and this wide round its pin (a head with no tilt part)
const HEAD_R = 0.62, HEAD_FWD = 0.2, HEAD_AXIS = [-0.3, -0.85];   // or two shapes this wide down the tilting head (its own frame)
const HEAD_REACH = 4.4;           // the furthest a felling head reaches from the feller's middle
// Row 87: an excavator's arm held up (boom, stick and bucket over LOW) still meets a machine taller than its underside:
// a truck creeping past drove into the boom or the bucket mid-swing. The arm as circles along it, each with its
// underside's height; they count against a moving machine whose top (TOPS, measured off the models: the highest point
// above its base) stands higher than that, and against nothing else (a bucket held over a truck's bed, clear of its
// rim, or over a low skid steer is no stop). The excavator's own geometry (excavator.js): boom foot pin, boom and stick
// lengths, the house's height on the tracks
const ARM_P0 = [0.85, 0.95], ARM_L1 = 2.7, ARM_L2 = 1.7, ARM_UP = 0.68, ARM_R = 0.34, ARM_BR = 0.62, ARM_BOOM = [0.4, 0.6, 0.8, 1], ARM_STICK = [0.33, 0.67, 1];
const TOPS = { excavator: 3.06, pickup: 2.62, bulldozer: 2.35, loader: 2.49, backhoe: 2.93, skidsteer: 1.82, grader: 2.43, dumptruck: 2.35, flatbed: 2.35, mixer: 3.31, watertruck: 2.43, roller: 2.34, logtruck: 3.5, feller: 3.03, rockbreaker: 2.47, snowplow: 2.35, trencher: 2.03, driller: 2.60 };

// bodies, fitted to the models (see the head comment): two or three circles as wide as the body along its length
const STAB_X = 0.62, STAB_L = 0.83;   // a backhoe's stabiliser mount (out from its middle) and leg length (backhoe.js)
const STAB_UP = 1.6;   // past this turn a leg is folded up for driving (row 66)
// a cement mixer's pump outriggers (pump.js LEGS: z of the front and back pair, sliding out from out0 to out1 beside
// it, as the mixer's legs go 0 .. 1): a circle round each jack's foot while they are out (row 66)
const MLEG_Z = [0.72, -2.0], MLEG_X0 = 0.55, MLEG_X1 = 1.72, MLEG_R = 0.26;
const BODY = {
  excavator: [[0.62, 1.28, 0], [-0.62, 1.28, 0]],
  bulldozer: [[0.72, 1.2, 0], [-0.74, 1.2, 0]],
  loader: [[0.55, 1.1, 0], [-0.3, 1.1, 0], [-1.07, 1.1, 0]],
  skidsteer: [[0, 0.82, 0]],
  backhoe: [[1.35, 1.08, 0], [0.12, 1.08, 0], [-0.95, 1.06, 0], [-2.1, 0.72, 0]],
  grader: [[1.6, 0.92, 0], [0.42, 1.22, 0], [-1.18, 1.15, 0]],
  dumptruck: [[1.22, 1.14, 0], [0.06, 1.14, 0], [-1.1, 1.14, 0]],
  mixer: [[1.22, 1.14, 0], [0.06, 1.14, 0], [-1.1, 1.14, 0], [-2.45, 0.68, 0]],
  watertruck: [[1.24, 1.14, 0], [0, 1.14, 0], [-1.22, 1.14, 0]],
  flatbed: [[1.22, 1.14, 0], [0.06, 1.14, 0], [-1.1, 1.14, 0]],
  roller: [[0.46, 1.1, 0], [-0.62, 1.1, 0]],
  logtruck: [[1.22, 1.14, 0], [0.06, 1.14, 0], [-1.1, 1.14, 0]],
  rockbreaker: [[0.42, 0.92, 0], [-0.42, 0.92, 0]],
  driller: [[0.45, 0.92, 0], [-0.45, 0.92, 0]],
  snowplow: [[2.62, 1.25, 0], [1.22, 1.14, 0], [0.06, 1.14, 0], [-1.1, 1.14, 0]],
  // the tower crane's square footing (3 m a side): a circle on each quarter, so its corners count too
  crane: [[0.75, 1.06, 0.75], [0.75, 1.06, -0.75], [-0.75, 1.06, 0.75], [-0.75, 1.06, -0.75]],
};
// big props the machines go round (st 'out' only: one the crane is carrying is in the air): [x, r] along the prop's
// own x axis (the log lies along it)
const PROPS = { boulder: [[0, 0.72]], boulder2: [[0, 0.66]], log: [[-0.36, 0.3], [0.36, 0.3]] };
// The true shapes: rounded boxes [zc, hz, xc, hx, r] in the machine's own frame (middle zc, xc; half length hz, half
// width hx; corners rounded by r), fitted to the models from above (row 66: the circles above leave a truck's corners
// 0.3 outside, so two trucks met corner into corner). Bodies touch bodies and props by these boxes; the circles stay
// for the route planners (nav, travel), the grains and the trees (fell.js), and a machine without a box.
const INSET = new Set(['pickup', 'backhoe', 'skidsteer', 'grader', 'dumptruck', 'flatbed', 'mixer', 'watertruck', 'roller', 'logtruck', 'feller']);   // (see body())
const BOX = {
  excavator: [[-0.01, 1.51, 0, 1.13, 0.05]],   // (its tracks; the house turns above them, see TURN)
  pickup: [[-0.04, 1.96, 0, 0.95, 0.05]],
  bulldozer: [[-1.64, 0.26, 0, 0.5, 0.05], [0.04, 1.33, 0, 1.09, 0.05], [1.66, 0.2, 0, 1.17, 0.05]],
  loader: [[-1.92, 0.26, 0, 0.58, 0.05], [-0.77, 0.8, 0, 1.05, 0.05]],
  backhoe: [[-0.84, 0.76, 0, 1.02, 0.05], [1.2, 1.19, 0, 0.94, 0.05]],
  skidsteer: [[0, 0.72, 0, 0.76, 0.05]],
  grader: [[-1.06, 1.2, 0, 1.22, 0.05], [0.56, 0.33, 0, 0.58, 0.05], [1.72, 0.74, 0, 1.13, 0.05]],
  dumptruck: [[0.04, 2.28, 0, 1.1, 0.05]],
  flatbed: [[0.04, 2.28, 0, 1.1, 0.05]],
  mixer: [[-2.81, 0.33, 0, 0.15, 0.05], [-0.04, 2.35, 0, 1.1, 0.05]],
  watertruck: [[0.01, 2.33, 0, 1.1, 0.05]],
  roller: [[-1.07, 0.6, 0, 0.95, 0.05], [-0.08, 0.29, 0, 0.6, 0.05]],
  logtruck: [[0.04, 2.28, 0, 1.1, 0.05]],
  feller: [[-0.01, 0.96, 0, 0.76, 0.05]],
  rockbreaker: [[0.09, 0.98, 0, 0.72, 0.05]],
  trencher: [[0,1.12,0,.86,.06]],
  driller: [[0.14, 1.18, 0, 0.78, 0.05]],
  snowplow: [[-2.49, 0.13, 0, 0.19, 0.05], [-0.06, 2.21, 0, 1.1, 0.05], [2.95, 0.71, 0, 1.39, 0.05]],
  // the tower crane's footing, 3 m square: its four circles (BODY) stand 0.3 out of its sides, so a truck going by
  // slowed for nothing; the box is its true edge
  crane: [[0, 1.45, 0, 1.45, 0.05]],
};
// parts that turn on their own pivot (a digger's house, an articulated front frame): [part, pivot z, pivot x, boxes in
// the part's own frame]; the boxes turn with the part
const TURN = {
  // The excavator's house (row 87, back from row 66 now trucks load 3.74 m off, clear of its swing): its tail is
  // rounded, not square, corners 1.95 from the pivot as measured off the model. The boom's foot, the one part of the
  // house further out (2.08, high up at the front), goes with the arm (see feet)
  excavator: ['upper', 0, 0, [[-0.21, 1.28, 0.02, 1.13, 0.15]]],
  feller: ['upper', 0, 0, [[-0.12, 0.95, 0.1, 0.79, 0.05]]],
  rockbreaker: ['upper', 0, 0, [[-0.06, 0.95, 0.1, 0.74, 0.05]]],
  loader: ['front', 0, 0, [[0.69, 0.7, 0, 1.05, 0.05]]],
  roller: ['front', 0.15, 0, [[0.8, 0.56, 0, 1.05, 0.05]]],
};

let FRAME = 1, lastTime = NaN;
export const hit = { who: null, depth: 0 };
export const frameNo = () => FRAME;   // the contact frame (bumped once a frame by settle)

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// ------------------------------------------------------------------ footprints
function body(m) {
  if (m._body) return m._body;
  let b = m.spec?.tipper ? null : BODY[m.kind];
  if (!b) b = m.discs ? m.discs.map(([z, r, x]) => [z, r, x || 0]) : [[0, m.radius ?? 1.9, 0]];
  m._body = b.map((d) => d.slice());
  m._nb0 = b.length;   // the fitted circles; the box corners follow
  // nav (old callers), extras (toys nudged aside) and createFleet read m.discs: give them the fitted body
  if (!m.fixed) m.discs = m._body.map(([z, r]) => [z, r]);
  // the corners of its boxes as small circles too: the route planner (nav.js, travel.js) sees circles, and a box's
  // square corners stand out of a chain of circles; with them a route keeps the room the move rule asks
  const CR = CORNER;
  for (const [zc, hz, xc, hx, r] of m.spec?.tipper ? [] : BOX[m.kind] || []) {
    if (hz + r < CR * 1.5 || hx + r < CR * 1.5) continue;
    // each circle passes through the box's corner, so the planner never sees less than the move rule (it stands a
    // little out of the box's sides near the corner, which only keeps a route a touch further off). Every machine
    // but the bulldozer, snowplow, rock breaker, crane and wheel loader (INSET) has its circles inside its box instead, touching its two
    // sides at the corner (short of the very corner by under 0.15, less than the 0.18 the planner keeps clear of every
    // circle): standing 0.1 out past a parked truck's sides, they made a backhoe zigzag its trench past the truck's front
    // corner (row 66). The bulldozer's grading pass needs its corners through the box corners, and the wheel loader's crossing
    // of mud and soupy sand slows the wrong way with them inset (grip check), so those five keep them
    const cin = INSET.has(m.kind) ? CR : CR * Math.SQRT1_2;
    const ez = hz + r - cin, ex = hx + r - cin;
    for (const sz of [1, -1]) for (const sx of [1, -1]) m._body.push([zc + sz * ez, CR, xc + sx * ex]);
  }
  let R = 0;
  for (const [z, r, x] of m._body) R = Math.max(R, Math.hypot(z, x) + r);
  for (const [zc, hz, xc, hx, r] of m.spec?.tipper ? [] : BOX[m.kind] || []) R = Math.max(R, Math.hypot(Math.abs(zc) + hz, Math.abs(xc) + hx) + r);
  const T = TURN[m.kind];
  if (T) for (const [zc, hz, xc, hx, r] of T[3]) R = Math.max(R, Math.hypot(T[1], T[2]) + Math.hypot(Math.abs(zc) + hz, Math.abs(xc) + hx) + r);
  m._bodyR = R;
  return m._body;
}

export function feet(m) {
  if(m.carrier){m.nBody=m._nhi=m._reach=m._bodyR=0;return [];}
  if (m._feetF === FRAME && m._feet) return m._feet;
  const B = body(m), out = m._feet || (m._feet = []);
  out.length = 0;
  for (const d of B) out.push(d);
  m.nBody = B.length;
  let R = m._bodyR;
  if(m.trailer){
    const a=m.towAngle-m.heading;
    for(let i=0;i<9;i++){
      const d=1.36+i*(m.trailer.tail-2.44)/8;
      out.push([m.spec.pivot-d*Math.cos(a),1.49,-d*Math.sin(a)]);
    }
    m.nBody=out.length;R=m._bodyR=m.trailer.tail+2.36;
  }
  // a bucket that hangs low sweeps the ground in front
  const T = m._tool || (m._tool = [[0, 0, 0], [0, 0, 0]]);
  if ((m.kind === 'loader' || m.kind === 'skidsteer') && m.spec && m.spec.L && typeof m.lipLocal === 'function' && m.armA !== undefined) {
    const L = m.spec.L, [lz, ly] = m.lipLocal(m.armA, m.tilt);
    if (ly < LOW) {
      const w = L.width, r = w / 4 + 0.04, z = lz - w * 0.2;
      T[0][0] = z; T[0][1] = r; T[0][2] = -w / 4;
      T[1][0] = z; T[1][1] = r; T[1][2] = w / 4;
      out.push(T[0], T[1]);
      R = Math.max(R, Math.hypot(z, w / 4) + r);
    }
  } else if (m.kind === 'backhoe' && m.stabs && Math.abs((m.stabs[0] && m.stabs[0].rotation.z) || 0) < STAB_UP) {
    // a backhoe's stabiliser legs stand out past its body beside its back wheels, folded up (they lean out), swinging
    // (straight out at the half-way point) or put down: a circle round each foot plate, from the leg's turn now
    for (let k = 0; k < 2; k++) {
      const a = Math.abs((m.stabs[k] && m.stabs[k].rotation.z) || 0), x = STAB_X + STAB_L * Math.sin(a);   // its foot plate (0.3 square) in a circle
      T[k][0] = -1.35; T[k][1] = 0.24; T[k][2] = k ? -x : x;
      R = Math.max(R, Math.hypot(1.35, x) + 0.24);
    }
    out.push(T[0], T[1]);
  } else if (m.kind === 'mixer' && m.legs > 0.01) {
    const x = MLEG_X0 + (MLEG_X1 - MLEG_X0) * Math.min(1, m.legs * 2);   // (ahead of the eased slide: never short of it)
    if (T.length < 4) T.push([0, 0, 0], [0, 0, 0]);
    for (let k = 0; k < 4; k++) {
      T[k][0] = MLEG_Z[k >> 1]; T[k][1] = MLEG_R; T[k][2] = k % 2 ? -x : x;
      R = Math.max(R, Math.hypot(MLEG_Z[k >> 1], x) + MLEG_R);
    }
    out.push(T[0], T[1], T[2], T[3]);
  } else if (m.kind === 'excavator' && m.pose && m.pose.y + 0.68 < LOW) {
    const p = m.pose, d = p.r - 0.1;
    T[0][0] = Math.cos(p.swing) * d; T[0][1] = 0.72; T[0][2] = Math.sin(p.swing) * d;
    out.push(T[0]);
    R = Math.max(R, d + 0.72);
  }
  if (m.fhang) R = Math.max(R, HEAD_REACH);
  if (m.kind === 'rockbreaker' && m.rham) R = Math.max(R, RB_REACH);
  // row 87: the excavator's arm when held up (the low bucket above covers it lower down)
  m._nhi = 0;
  if (m.kind === 'excavator' && m.pose && m.pose.y + ARM_UP >= LOW && typeof m.solveArm === 'function') R = Math.max(R, armUp(m));
  else if (m.kind === 'logtruck' && m.kslew && m.kboom && m.kjib) R = Math.max(R, craneUp(m));
  m._reach = R;
  m._feetF = FRAME;
  return out;
}

// the raised arm (row 87, see TOPS) into m._hi: [z, r, x, underside height over the base], m._nhi of them; returns how
// far it reaches from the machine's middle
function armUp(m) {
  const p = m.pose, [a1, sa] = m.solveArm(p.r, p.y), H = m._hi || (m._hi = Array.from({ length: 8 }, () => [0, 0, 0, 0]));
  const sw = Math.sin(p.swing), cw = Math.cos(p.swing);
  const ex = ARM_P0[0] + ARM_L1 * Math.cos(a1), ey = ARM_P0[1] + ARM_L1 * Math.sin(a1);
  let n = 0, R = 0;
  const put = (d, y, r) => {
    const c = H[n++]; c[0] = cw * d; c[1] = r; c[2] = sw * d; c[3] = y + ARM_UP - r * 0.8;
    if (d + r > R) R = d + r;
  };
  for (const t of ARM_BOOM) put(ARM_P0[0] + (ex - ARM_P0[0]) * t, ARM_P0[1] + (ey - ARM_P0[1]) * t, ARM_R);
  const wx = ex + ARM_L2 * Math.cos(sa), wy = ey + ARM_L2 * Math.sin(sa);
  for (const t of ARM_STICK) put(ex + (wx - ex) * t, ey + (wy - ey) * t, ARM_R);
  // the bucket hangs off the wrist toward its teeth (pose.th: the bucket's angle)
  const th = p.th === undefined ? -1.6 : p.th;
  put(wx + 0.45 * Math.cos(th), wy + 0.45 * Math.sin(th) - 0.1, ARM_BR);
  m._nhi = n;
  return R;
}

// a log truck's crane (logtruck.js LT: column at CR_Z, boom foot CR_Y over the base, booms CR_L1, CR_L2) into m._hi the
// same way, read off the parts as applyCrane left them (so its lift out of the cab counts too): the outer boom and the
// grapple hanging off its tip can stand out over a machine beside the truck, and one driving in under them stops
const CR_Z = 0.62, CR_Y = 1.78, CR_L1 = 1.45, CR_L2 = 1.45, CR_R = 0.13, CR_GRAB = 0.64;
function craneUp(m) {
  const w = m.kslew.rotation.y, a1 = -m.kboom.rotation.x, s = a1 - m.kjib.rotation.x, sw = Math.sin(w), cw = Math.cos(w);
  const H = m._hi || (m._hi = Array.from({ length: 8 }, () => [0, 0, 0, 0]));
  let n = 0, R = 0;
  const put = (d, y, r, under) => {
    const c = H[n++]; c[0] = CR_Z + cw * d; c[1] = r; c[2] = sw * d; c[3] = y - under;
    const e = Math.hypot(c[0], c[2]) + r; if (e > R) R = e;
  };
  const ex = CR_L1 * Math.cos(a1), ey = CR_Y + CR_L1 * Math.sin(a1);
  for (const t of [0.5, 1]) put(ex * t, CR_Y + (ey - CR_Y) * t, CR_R, CR_R * 0.8);
  const wx = ex + CR_L2 * Math.cos(s), wy = ey + CR_L2 * Math.sin(s);
  for (const t of [0.33, 0.67, 1]) put(ex + (wx - ex) * t, ey + (wy - ey) * t, CR_R, CR_R * 0.8);
  // the grapple under the tip, wider with its jaws open
  put(wx, wy, 0.24 + 0.12 * ((m.pose && m.pose.open) || 0), CR_GRAB);
  m._nhi = n;
  return R;
}

// world circles of a machine at a pose, into a flat array (returns the count of numbers written)
function place(F, x, z, h, out, from = 0, n = F.length) {
  const s = Math.sin(h), c = Math.cos(h);
  let k = 0;
  for (let i = from; i < n; i++) {
    const d = F[i];
    out[k++] = x + s * d[0] + c * d[2]; out[k++] = z + c * d[0] - s * d[2]; out[k++] = d[1];
  }
  return k;
}

// the shapes of a machine now, in its own frame: m._lp, 6 numbers each [zc, xc, r, hz, hx, turn] (a circle has hz = hx
// = 0), the body first (m._np of them), then any low tool (the circles feet() adds); returns the count
function shapes(m) {
  if(m.carrier){m._ns=m._np=m._nt=m._nT=0;return 0;}
  const F = feet(m), L = m._lp || (m._lp = new Float64Array(120));
  let k = 0;
  // End dumps share the rigid truck job name, but need every trailer
  // disc in narrow-phase contact as well as in the route planner.
  const B = m.trailer ? null : BOX[m.kind];
  if (B) {
    for (const d of B) { L[k++] = d[0]; L[k++] = d[2]; L[k++] = d[4]; L[k++] = d[1]; L[k++] = d[3]; L[k++] = 0; }
    m._ns = k / 6;
    const T = TURN[m.kind], part = T && m[T[0]];
    if (T) {
      const w = part ? part.rotation.y : 0, s = Math.sin(w), c = Math.cos(w);
      for (const d of T[3]) {   // three.js turns a part's (x, z) by w about y: (x c + z s, -x s + z c)
        L[k++] = T[1] - d[2] * s + d[0] * c; L[k++] = T[2] + d[2] * c + d[0] * s; L[k++] = d[4]; L[k++] = d[1]; L[k++] = d[3]; L[k++] = w;
      }
    }
  } else { for (let i = 0; i < m.nBody; i++) { const d = F[i]; L[k++] = d[0]; L[k++] = d[2] || 0; L[k++] = d[1]; L[k++] = 0; L[k++] = 0; L[k++] = 0; } m._ns = k / 6; }
  m._np = k / 6;
  for (let i = m.nBody; i < F.length; i++) { const d = F[i]; L[k++] = d[0]; L[k++] = d[2] || 0; L[k++] = d[1]; L[k++] = 0; L[k++] = 0; L[k++] = 0; }
  m._nt = k / 6;   // the shapes that touch props and trees too
  // a felling head hanging low (feller.js): it touches the other machines (a log truck loading at the same tree), not
  // the trees it is there to cut; left out when only the body counts (sideStep, standOff)
  const hd = m.fhang;
  if (hd && F !== m._body) {
    // two round shapes down the head's own axis (ftilt), so it is as wide as the real head when it hangs and as long
    // when it tips flat; it counts once either one hangs low
    const t = m.ftilt, e = (t || hd).matrixWorld.elements, p = m.root.position, h = m.heading || 0, s = Math.sin(h), c = Math.cos(h);
    const ys = t ? HEAD_AXIS : [0];
    let low = false;
    for (const y of ys) if (e[13] + e[5] * y + e[9] * HEAD_FWD - p.y < HEAD_LOW) low = true;
    if (low) for (const y of ys) {
      const dx = e[12] + e[4] * y + e[8] * HEAD_FWD - p.x, dz = e[14] + e[6] * y + e[10] * HEAD_FWD - p.z;
      L[k++] = dx * s + dz * c; L[k++] = dx * c - dz * s; L[k++] = t ? HEAD_R : HEAD_R0; L[k++] = 0; L[k++] = 0; L[k++] = 0;
    }
  }
  // a rock breaker's hammer held low (out at the end of its arm, hanging from the stick's pin): a circle round the
  // hammer's middle, from its turn now. Like the felling head it meets the other machines (a truck driving at it stops
  // short instead of driving onto it), not the rocks and trees it is there to break
  if (m.kind === 'rockbreaker' && m.rham && F !== m._body) {
    const e = m.rham.matrixWorld.elements, p = m.root.position, h = m.heading || 0, s = Math.sin(h), c = Math.cos(h);
    const wx = e[12] - e[4] * RB_MID, wy = e[13] - e[5] * RB_MID, wz = e[14] - e[6] * RB_MID;
    if (wy - p.y < LOW) {
      const dx = wx - p.x, dz = wz - p.z;
      L[k++] = dx * s + dz * c; L[k++] = dx * c - dz * s; L[k++] = RB_R; L[k++] = 0; L[k++] = 0; L[k++] = 0;
    }
  }
  m._nT = k / 6;   // all of the above: what tools === true places
  // row 87: a raised arm last (placed only for 'tall', see TOPS); its undersides in m._hiY
  if (m._nhi > 0) {
    const Y = m._hiY || (m._hiY = new Float64Array(8));
    for (let i = 0; i < m._nhi; i++) { const d = m._hi[i]; L[k++] = d[0]; L[k++] = d[2]; L[k++] = d[1]; L[k++] = 0; L[k++] = 0; L[k++] = 0; Y[i] = d[3]; }
  }
  return k / 6;
}
// the shapes at a pose into a flat world array, 7 numbers each [x, z, r, hz, hx, sin, cos] (the shape's own heading);
// all (tools true), the body (false) or only its fixed part (0: no turning house or front frame), or all and a raised
// arm ('tall', row 87); returns the count of numbers written
function placeS(m, x, z, h, out, tools = true) {
  const n = shapes(m), L = m._lp, use = tools === 'tall' ? n : tools === true ? m._nT : tools === false ? m._np : m._ns, s = Math.sin(h), c = Math.cos(h);
  let k = 0;
  // Do not swing the tail as if welded to the cab in collision probes.
  // Predict the hitch relative to the previous axle, just as the driver does.
  const rig=m.trailer && m.tow && use>=9;
  const hx=rig?x+s*m.spec.pivot:0,hz=rig?z+c*m.spec.pivot:0;
  const angle=rig?m.tow.heading+trailerYaw(m.tow.heading,hx-m.tow.px,hz-m.tow.pz,m.trailer.bogie):0;
  const sn=rig?Math.sin(angle):0,cs=rig?Math.cos(angle):0;
  for (let i = 0; i < use * 6; i += 6) {
    if(rig && i>=(m.nBody-9)*6 && i<m.nBody*6){
      const back=1.36+(i/6-m.nBody+9)*(m.trailer.tail-2.44)/8;
      out[k++]=hx-sn*back;out[k++]=hz-cs*back;out[k++]=L[i+2];
      out[k++]=0;out[k++]=0;out[k++]=sn;out[k++]=cs;continue;
    }
    const zc = L[i], xc = L[i + 1], w = L[i + 5];
    out[k++] = x + s * zc + c * xc; out[k++] = z + c * zc - s * xc; out[k++] = L[i + 2]; out[k++] = L[i + 3]; out[k++] = L[i + 4];
    if (w === 0) { out[k++] = s; out[k++] = c; } else { out[k++] = Math.sin(h + w); out[k++] = Math.cos(h + w); }
  }
  return k;
}
// o's shapes where it stands now, kept for the frame: every machine near it asks, several times a frame (ahead looks
// four steps on, then the move rule); made again if it moved since. The array is left in PW.
let PW = null;
function placeHere(o, tools) {
  const C = o._wc || (o._wc = {}), key = tools === 'tall' ? 'a' : tools === true ? 't' : tools === false ? 'b' : 'f';
  const c = C[key] || (C[key] = { f: -1, x: NaN, z: NaN, h: NaN, n: 0, w: new Float64Array(168) });
  const p = o.root.position, h = o.heading || 0;
  if (c.f !== FRAME || c.x !== p.x || c.z !== p.z || c.h !== h) { c.n = placeS(o, p.x, p.z, h, c.w, tools); c.f = FRAME; c.x = p.x; c.z = p.z; c.h = h; }
  PW = c.w;
  return c.n;
}
// circles [x, z, r, ...] as world shapes
function circlesS(W, n, out) {
  let k = 0;
  for (let j = 0; j < n; j += 3) { out[k++] = W[j]; out[k++] = W[j + 1]; out[k++] = W[j + 2]; out[k++] = 0; out[k++] = 0; out[k++] = 0; out[k++] = 1; }
  return k;
}
// how far shape i of A presses into shape j of B (gap added): 0 when apart; then PN is the way out for A (unit)
const PN = [1, 0];
function pairDepth(A, i, B, j, gap) {
  const L = A[i + 2] + B[j + 2] + gap, ahz = A[i + 3], ahx = A[i + 4], bhz = B[j + 3], bhx = B[j + 4];
  const dx = A[i] - B[j], dz = A[i + 1] - B[j + 1], lim = L + ahz + ahx + bhz + bhx;
  if (dx > lim || dx < -lim || dz > lim || dz < -lim) return 0;
  const aPt = ahz === 0 && ahx === 0, bPt = bhz === 0 && bhx === 0;
  if (aPt && bPt) {
    const d2 = dx * dx + dz * dz;
    if (d2 >= L * L) return 0;
    const d = Math.sqrt(d2);
    if (d > 1e-6) { PN[0] = dx / d; PN[1] = dz / d; } else { PN[0] = 1; PN[1] = 0; }
    return L - d;
  }
  if (aPt || bPt) {   // a circle against a box: the nearest point of the box
    const Q = aPt ? B : A, q = aPt ? j : i, f = aPt ? 1 : -1, hz = Q[q + 3], hx = Q[q + 4], s = Q[q + 5], c = Q[q + 6];
    const qx = dx * f, qz = dz * f;   // from the box to the circle
    const lz = qx * s + qz * c, lx = qx * c - qz * s;
    let ez = lz - clamp(lz, -hz, hz), ex = lx - clamp(lx, -hx, hx), d;
    if (ez === 0 && ex === 0) {   // the circle's middle is inside the box: out by the nearer side
      const oz = hz - Math.abs(lz), ox = hx - Math.abs(lx);
      if (oz < ox) { ez = lz < 0 ? -1 : 1; d = -oz; } else { ex = lx < 0 ? -1 : 1; d = -ox; }
    } else { d = Math.sqrt(ez * ez + ex * ex); ez /= d; ex /= d; }
    if (d >= L) return 0;
    PN[0] = (ex * c + ez * s) * f; PN[1] = (ez * c - ex * s) * f;
    return L - d;
  }
  // two boxes: the separating axes (their sides); the least overlap says how far and which way
  const as = A[i + 5], ac = A[i + 6], bs = B[j + 5], bc = B[j + 6];
  let best = -Infinity, nx = 1, nz = 0;
  for (let a = 0; a < 4; a++) {
    const ux = a === 0 ? as : a === 1 ? ac : a === 2 ? bs : bc, uz = a === 0 ? ac : a === 1 ? -as : a === 2 ? bc : -bs;
    const pa = ahz * Math.abs(ux * as + uz * ac) + ahx * Math.abs(ux * ac - uz * as);
    const pb = bhz * Math.abs(ux * bs + uz * bc) + bhx * Math.abs(ux * bc - uz * bs);
    const dd = dx * ux + dz * uz, sep = Math.abs(dd) - pa - pb;
    if (sep > best) { best = sep; nx = dd < 0 ? -ux : ux; nz = dd < 0 ? -uz : uz; }
  }
  if (best >= L) return 0;
  PN[0] = nx; PN[1] = nz;
  return L - best;
}

// the fixed things lying out on the sand, once a frame: pseudo machines { root.position, radius, heading, prop }
let propF = -1;
const propList = [];
function props(fleet) {
  if (propF === FRAME) return propList;
  propF = FRAME;
  propList.length = 0;
  let ex = fleet._props;
  if (ex === undefined) { const cr = fleet.find((m) => m.kind === 'crane'); ex = cr ? cr.props : undefined; if (ex) fleet._props = ex; }
  if (fleet.obstacles) fleet.obstacles(propList);   // the Nature Preserve: standing trees and boulders near the machines
  if (!ex || !ex.toys) return propList;
  for (const t of ex.toys) {
    const P = t.discs || PROPS[t.k];   // a prop may carry its own discs (the preserve's boulders come in many sizes)
    if (!P || t.st !== 'out' || t.soft) continue;
    const o = t._ob || (t._ob = { prop: true, fixed: true, kind: t.k, toy: t, root: { position: { x: 0, z: 0 } }, heading: 0, radius: 0.8, w: [] });
    o.root.position.x = t.x; o.root.position.z = t.z;
    const cx = Math.cos(t.yaw), sx = -Math.sin(t.yaw);   // the prop's own x axis on the ground
    let k = 0, ext = 0;
    for (const [a, r] of P) { o.w[k++] = t.x + cx * a; o.w[k++] = t.z + sx * a; o.w[k++] = r; ext = Math.max(ext, Math.abs(a) + r); }
    o.w.length = k;
    o.radius = P.length > 1 ? 0.7 : P[0][1];
    o.ext = Math.max(1, ext);
    o.low = t.k === 'log';   // a log lies flat under bumpers and bed sides: only the body's own circles meet it
    propList.push(o);
  }
  return propList;
}

const WA = new Float64Array(160), WB = new Float64Array(160), WC = new Float64Array(160), WD = new Float64Array(70);
// the body's own fitted circles at a pose, as world shapes (what a log lying on the sand meets)
function lowS(m, x, z, h, out) {
  const B = body(m), s = Math.sin(h), c = Math.cos(h);
  let k = 0;
  for (let i = 0; i < Math.min(m._nb0, 10); i++) {
    const [zc, r, xc] = B[i];
    out[k++] = x + s * zc + c * (xc || 0); out[k++] = z + c * zc - s * (xc || 0); out[k++] = r; out[k++] = 0; out[k++] = 0; out[k++] = 0; out[k++] = 1;
  }
  return k;
}

// how far m's footprint at (x, z, h) presses into everything else, gap added to every pair
export function overlapAt(m, x, z, h, gap = 0, toolsOf = true) {
  const n = placeS(m, x, z, h, WA), R = m._reach;
  let sum = 0, best = 0, who = null;
  const fleet = m.fleet || [];
  // (row 87: a machine this tall meets a raised excavator arm lower than its top)
  const top = toolsOf === true && TOPS[m.kind] !== undefined ? m.root.position.y + TOPS[m.kind] : -Infinity;
  for (const o of fleet) {
    if (o === m || o.carrier || !o.root) continue;
    const op = o.root.position;
    feet(o);
    const lim = R + o._reach + gap, dx = op.x - x, dz = op.z - z;
    if (dx > lim || dx < -lim || dz > lim || dz < -lim || dx * dx + dz * dz > lim * lim) continue;
    const arm = o._nhi > 0 && top > -Infinity;
    const no = placeHere(o, arm ? 'tall' : toolsOf), W = PW, nT = arm ? o._nT * 7 : no, oy = o.root.position.y;
    let s = 0;
    // the deepest touch between the two, not the sum: a fitted box and the house turning on it are one contact, and
    // the gap would count once for each of them
    for (let i = 0; i < n; i += 7) for (let j = 0; j < no; j += 7) {
      if (j >= nT && oy + o._hiY[(j - nT) / 7] >= top) continue;   // an arm held over this machine's top
      const d = pairDepth(WA, i, W, j, gap); if (d > s) s = d;
    }
    if (s > 0) { sum += s; if (s > best) { best = s; who = o; } }
  }
  let nl = -1;
  for (const o of props(fleet)) {
    const op = o.root.position, lim = R + (o.ext || 1) + gap, dx = op.x - x, dz = op.z - z;
    if (dx > lim || dx < -lim || dz > lim || dz < -lim) continue;
    let s = 0;
    const no = circlesS(o.w, Math.min(o.w.length, 66), WC);
    if (o.low) {
      if (nl < 0) nl = lowS(m, x, z, h, WD);
      for (let i = 0; i < nl; i += 7) for (let j = 0; j < no; j += 7) s += pairDepth(WD, i, WC, j, gap);
    } else for (let i = 0, nt = m._nt * 7; i < nt; i += 7) for (let j = 0; j < no; j += 7) s += pairDepth(WA, i, WC, j, gap);
    if (s > 0) { sum += s; if (s > best) { best = s; who = o; } }
  }
  hit.who = who; hit.depth = best;
  return sum;
}

// a graze that gets nowhere: a machine nosing straight into another's side is let through by the graze, then the
// bump-apart pushes it straight back, frame after frame (a rock breaker stood 25 s against a parked digger). Over each
// half second of grazing, if the machine went less than a quarter of the way it tried, the graze stops counting for a
// second: it is blocked, so it asks the other aside, goes round or gives the spot up like any stop.
const GRAZE_N = 30, GRAZE_HOLD = 60;
// A graze that shoves: a machine nosing into a standing one (asleep, parked) moves on at its own pace and the
// bump-apart pushes the standing one ahead of it, frame after frame (a dump truck pushed a parked flatbed 7 m). Over the
// same half second, if what it touched has nowhere to go and did not drive itself but went ahead of it (more than SHOVE_MIN and at least half
// as far as this one went, the way it is going), the graze stops counting too.
const SHOVE_MIN = 0.03, SHOVE_COS = 0.8;
function grazing(m, p, nx, nz, who) {
  const g = m._gz || (m._gz = { f: -9, n: 0, x: 0, z: 0, want: 0, stuck: -1, o: null, ox: 0, oz: 0 });
  if (FRAME < g.stuck) return false;
  if (g.f < FRAME - 1) { g.n = 0; g.x = p.x; g.z = p.z; g.want = 0; g.o = null; }
  if (who !== g.o) { g.o = who || null; if (who) { g.ox = who.root.position.x; g.oz = who.root.position.z; } }
  if (g.f !== FRAME) { g.n++; g.want += Math.hypot(nx - p.x, nz - p.z); }
  g.f = FRAME;
  if (g.n < GRAZE_N) return true;
  const ux = p.x - g.x, uz = p.z - g.z, went = Math.hypot(ux, uz);
  let stuck = g.want > 0.05 && went < g.want * 0.25;
  const o = g.o;
  if (!stuck && o && !o.prop && !o.fixed && o.root && !o.target && !(o.steps && o.steps.length) && FRAME - (o._movedF ?? -999) > GRAZE_N && went > 1e-4) {
    const ox = o.root.position.x - g.ox, oz = o.root.position.z - g.oz;
    const along = (ox * ux + oz * uz) / went, cx = o.root.position.x - p.x, cz = o.root.position.z - p.z;
    const ahead = (cx * ux + cz * uz) / (went * Math.hypot(cx, cz) || 1);   // it stands ahead, not beside (a squeeze past)
    // pushed ahead of it, not nudged aside as it squeezes by: stop; one standing awake with nothing to do (got where it
    // was sent) is radioed to move aside at once, so the stop is short (one asleep is left to the usual blocked steps)
    if (along > SHOVE_MIN && along > went * 0.5 && ahead > SHOVE_COS) { stuck = true; if (o.state === 'ready') askAside(m, o); }
  }
  g.n = 0; g.x = p.x; g.z = p.z; g.want = 0;
  if (o) { g.ox = o.root.position.x; g.oz = o.root.position.z; }
  if (stuck) g.stuck = FRAME + GRAZE_HOLD;
  return !stuck;
}

// the move rule (see the head comment); sets m.blocker to what is in the way
export function blocked(m, nx, nz, nh) {
  if(m.fleet?.mind && !m.fleet.mind.admits(m,nx,nz,nh)){
    m.blocker=null;m.holdReason='Waiting for a reserved lane';return true;
  }
  const p = m.root.position;
  const now = overlapAt(m, p.x, p.z, m.heading, GAP);
  const next = overlapAt(m, nx, nz, nh, GAP);
  if (next <= now + 1e-5) return false;
  const who = hit.who;
  // pressed on this frame (the preserve tips trees, cracks rocks); a machine too light for trees (the site pickup,
  // spareTrees) never pushes one: it stops and goes round
  const spare = !!(who && who.tree && (m.spareTrees || (m.spec && m.spec.spareTrees)));
  if (who && who.prop && !spare) { who.pressM = m; who.pressF = FRAME; }
  // a light touch, gap included, is no stop: the bump-apart (settle) slides it along what it touched, as a corner
  // brushing a boulder or a truck's side slides off it
  // A long rig cannot be nudged sideways like a short body. Stop
  // before the skins intersect, even during a simultaneous side pass.
  if(who && !who.prop && (m.trailer||who.trailer) && next>GAP){m.blocker=who;return true;}
  if (next <= GRAZE && !spare && grazing(m, p, nx, nz, who)) return false;
  const dx = nx - p.x, dz = nz - p.z;
  if (dx * dx + dz * dz < 1e-6 && next <= TURN_TOL) return false;   // turning on the spot beside something
  // getting out of the way of the machine that radioed it (askAside): it may graze that one a little as it slides
  // along its side, or it could never leave (the asker stopped right against it)
  if (who && who === m._asideFrom && next <= ASIDE_TOL && typeof m.makingWay === 'function' && m.makingWay()) return false;
  m.blocker = who;
  return true;
}

// how far m's tools (an arm, a bucket, a hanging felling head) press into the other machines' bodies as they stand now;
// a machine at work holds its swing while this would grow (feller.js), so a head never swings into a passing truck
export function toolPress(m) {
  const p = m.root.position, n = placeS(m, p.x, p.z, m.heading || 0, WA, true), b0 = m._np * 7, R = m._reach;
  hit.who = null; hit.depth = 0;
  if (n <= b0) return 0;
  let sum = 0;
  for (const o of m.fleet || []) {
    if (o === m || o.carrier || !o.root) continue;
    const op = o.root.position;
    feet(o);
    const lim = R + o._reach, dx = op.x - p.x, dz = op.z - p.z;
    if (dx > lim || dx < -lim || dz > lim || dz < -lim || dx * dx + dz * dz > lim * lim) continue;
    const no = placeS(o, op.x, op.z, o.heading || 0, WB, false);
    let d = 0;
    for (let i = b0; i < n; i += 7) for (let j = 0; j < no; j += 7) d += pairDepth(WA, i, WB, j, 0);
    if (d > hit.depth) { hit.depth = d; hit.who = o; }
    sum += d;
  }
  return sum;
}

// Row 87: how far an excavator's house and raised arm, swung to w (its house's turn, radians), press into the other
// machines' bodies (the arm only into a machine taller than its underside, see TOPS); hit.who the deepest. For
// excavator.js to hold its swing while it would press deeper (as feller.js holds on toolPress), so the house's tail or
// the arm never swings into a truck standing by.
export function swingPress(m, w) {
  const T = TURN[m.kind], part = T && m[T[0]];
  hit.who = null; hit.depth = 0;
  if (!part) return 0;
  const w0 = part.rotation.y, s0 = m.pose ? m.pose.swing : 0, f0 = m._feetF;
  part.rotation.y = w; if (m.pose) m.pose.swing = w; m._feetF = -1;
  const p = m.root.position, n = placeS(m, p.x, p.z, m.heading || 0, WA, 'tall'), R = m._reach;
  const i0 = m._ns * 7, i1 = m._np * 7, a0 = m._nT * 7, nh = m._nhi | 0, my = p.y;
  part.rotation.y = w0; if (m.pose) m.pose.swing = s0; m._feetF = -1;
  let sum = 0;
  for (const o of m.fleet || []) {
    if (o === m || o.carrier || !o.root) continue;
    const op = o.root.position;
    feet(o);
    const lim = R + o._reach, dx = op.x - p.x, dz = op.z - p.z;
    if (dx > lim || dx < -lim || dz > lim || dz < -lim || dx * dx + dz * dz > lim * lim) continue;
    const no = placeS(o, op.x, op.z, o.heading || 0, WB, false), top = TOPS[o.kind] === undefined ? Infinity : op.y + TOPS[o.kind];
    let d = 0;
    for (let i = i0; i < i1; i += 7) for (let j = 0; j < no; j += 7) { const q = pairDepth(WA, i, WB, j, 0); if (q > d) d = q; }
    for (let i = a0, e = a0 + nh * 7; i < e && i < n; i += 7) {
      if (my + m._hiY[(i - a0) / 7] >= top) continue;
      for (let j = 0; j < no; j += 7) { const q = pairDepth(WA, i, WB, j, 0); if (q > d) d = q; }
    }
    if (d > hit.depth) { hit.depth = d; hit.who = o; }
    sum += d;
  }
  feet(m);   // (back to the house as it stands)
  return sum;
}

// would m's body stand on o if it were at (x, z) facing h (any heading tried when h is undefined)? a goal like that
// is taken, not merely in the way
export function takenBy(m, o, x, z, h) {
  if (!o) return false;
  for (let k = 0; k < (h === undefined ? 4 : 1); k++) {
    overlapAt(m, x, z, h === undefined ? k * Math.PI / 4 : h, 0, false);
    if (hit.who !== o || hit.depth < 0.05) return false;
  }
  return true;
}

// ------------------------------------------------------------------ looking ahead
const rank = (m) => {
  let r = 0;
  if (m.load > 1 && m.capacity > 0) r += 4;
  if (m.job || m.helping || m.haulMate) r += 2;
  if (m.selected) r += 1;
  if (m.state === 'parking') r -= 1;
  const f = m.fleet ? m.fleet.indexOf(m) : 0;
  return r + f * 0.01;
};
const moving = (o) => !o.prop && FRAME - (o._movedF || -99) < 12;
export function moved(m) { m._movedF = FRAME; }
// nose to nose: m is stopped by o while o, driving somewhere, is stopped by m. 1: m has the lesser claim (it pulls
// aside), -1: m goes first (it waits for o to pull aside), 0: not a standoff
export function standoff(m, o) {
  if (!o || o.fixed || o.prop || o.blocker !== m || !o.drive || moving(o) || o.drive.giveWay || o.drive.hold) return 0;
  return rank(m) < rank(o) ? 1 : -1;
}
// standing still for a good while (or fixed): something that will still be there, not a machine passing by
export function settled(o) { return !o || o.fixed || o.prop || FRAME - (o._movedF || -999) > 90; }

// the nearest thing in the way within LOOK along the path (dir: +1 ahead, -1 backing; kap: curvature)
function ahead(m, dir, kap) {
  const p = m.root.position, h = m.heading;
  const F = feet(m), R = m._reach + LOOK;
  // anything near at all? (most of the time nothing is, and that costs one loop)
  let near = false;
  for (const o of m.fleet) {
    if (o === m || o.carrier || !o.root) continue;
    const op = o.root.position, Fo = feet(o), lim = R + o._reach;
    if (Math.abs(op.x - p.x) < lim && Math.abs(op.z - p.z) < lim) { near = true; break; }
  }
  if (!near) for (const o of props(m.fleet)) { const op = o.root.position, e = R + (o.ext || 1); if (Math.abs(op.x - p.x) < e && Math.abs(op.z - p.z) < e) { near = true; break; } }
  if (!near) return null;
  const base = overlapAt(m, p.x, p.z, h, 0.12);
  const pivot=(dir>0||m.trailer)?m.spec?.pivot||0:0;
  const route=m.kf>0&&m.esc?null:m.drive;
  const sample=m._approachPose??={};
  for (const look of [0.45, 0.9, 1.5, LOOK]) {
    const a=approachPose(p.x,p.z,h,pivot,dir,kap,route,look,sample);
    if(a.distance<=0)break;
    const q=overlapAt(m,a.x,a.z,a.heading,.12);
    if(q>base+.02 && hit.who)return {who:hit.who,dist:a.distance};
    if(a.distance<look)break;
  }
  return null;
}

// share of full speed for this frame's move; 0 = wait (giving way)
export function traffic(m, d, dh, dt) {
  if (m._trafF === FRAME) return m._traf;
  m._trafF = FRAME;
  const dir = d < 0 ? -1 : 1, kap = Math.abs(d) > 1e-6 ? dh / d : 0;
  const a = ahead(m, dir, kap);
  m._ahead = a;
  let k = 1;
  if (a) {
    k = clamp((a.dist - 0.2) / 1.6, 0.3, 1);
    const o = a.who;
    if(eligible(o) && !moving(o) && m.drive && !m.drive.giveWay && !m.drive.work &&
       m.drive.ignore!==o && !m.drive.touch && !m.drive.lane && !m.drive.pass &&
       (m.target?.go || m.drive.trip || m.drive.delivery) && m._asideFrom!==o &&
       Math.hypot(m.drive.x-m.root.position.x,m.drive.z-m.root.position.z)>a.dist &&
       FRAME>=(m._nextAsk||0)){
      m._nextAsk=FRAME+32;
      if(askAside(m,o)===2)m._waitingOn=o;
    }
    if((m._waitingOn===o || o._asideFor===m) && o.makingWay?.() && a.dist<=1.5){
      m._traf=0;return 0;
    }
    if (!o.prop && !o.fixed && moving(o) && o.waitFor !== m && !(lastTime < (m.yieldCool || 0)) && !(m.drive && m.drive.giveWay)) {
      const oa = o._ahead, headOn = !!(oa && oa.who === m && FRAME - (o._trafF || -9) < 4);
      if (headOn ? rank(m) < rank(o) : a.dist < 1.6) {
        m.waitFor = o; m.yieldT = (m.yieldT || 0) + dt;
        // face to face: the one with the lesser claim pulls over to the side and lets the other by (sideStep)
        if (headOn && m.yieldT > YIELD_BACK) { m.giveWay = { from: o, dir, f: FRAME }; m.yieldT = 0; m.yieldCool = lastTime + 4; }
        else if (m.yieldT > YIELD_MAX) { m.yieldT = 0; m.yieldCool = lastTime + 3; }
        m._traf = 0;
        return 0;
      }
    }
  }
  m.waitFor = null;
  m.yieldT = Math.max(0, (m.yieldT || 0) - dt);
  m._traf = k;
  return k;
}

// ------------------------------------------------------------------ stepping aside
// the way o is going: toward the spot it drives to (when that is a fair way off), else along its nose (or its tail,
// whichever points at `toward`)
function wayOf(o, toward) {
  const op = o.root.position, g = o.drive;
  if (g && g.x !== undefined) {
    const dx = g.x - op.x, dz = g.z - op.z, d = Math.hypot(dx, dz);
    if (d > 1.5) return [dx / d, dz / d];
  }
  let ux = Math.sin(o.heading || 0), uz = Math.cos(o.heading || 0);
  if (toward && (toward.x - op.x) * ux + (toward.z - op.z) * uz < 0) { ux = -ux; uz = -uz; }
  return [ux, uz];
}
const halfW = (m) => { let r = 0; for (const d of body(m)) r = Math.max(r, d[1] + Math.abs(d[2])); return r; };
// m's body at (x, z, h) against o's body slid along its way (s0 to s1 along (ux, uz), facing that way): clear?
// (m counts as the circle round its whole body: it may arrive there turned any way)
function outsideLane(strip,x,z,r){
  for(let i=0;i<strip.length;i+=3){
    const rr=strip[i+2]+r;
    if(Math.abs(x-strip[i])<rr && (x-strip[i])**2+(z-strip[i+1])**2<rr*rr)return false;
  }
  return true;
}
function clearOfPath(m, x, z, o, ux, uz, s0, s1) {
  if(o._swept)return outsideLane(o._swept,x,z,m._bodyR);
  const Fo = body(o), op = o.root.position, oh = Math.atan2(ux, uz), r = m._bodyR;
  for (let s = s0; s <= s1; s += 0.8) {
    const no = place(Fo, op.x + ux * s, op.z + uz * s, oh, WB);
    for (let j = 0; j < no; j += 3) {
      const l = r + WB[j + 2] + 0.15, ex = x - WB[j], ez = z - WB[j + 1];
      if (ex * ex + ez * ez < l * l) return false;
    }
  }
  return true;
}
// a spot for m to stand while o goes by: off to the side of o's way, on the side m already leans to (or the side of
// m's own goal), as near as is open; null when nothing is open. straight: m was standing about (makeWay), so first try
// a spot straight ahead of it or straight behind it (no turning, so nothing swings into o, which is right beside it);
// the answer's fifth entry is then true when that spot is behind it (back up to it)
// Move a wheeled blocker along an executable arc, followed by a tangent.
// Measure the clearance of the last wheel and tail in the requested lane.
function turnout(m,o,ux,uz,along,pref){
  const p=m.root.position,op=o.root.position,R=m.spec.turnR,T=m.trailer;
  const F=feet(m),obs=obstacleDiscs(m),pad=Math.max(halfW(o),o.trailer?1.5:0)+.42;
  const bound=(m.sand?.bound??m.sand?.size/2)-1,ground=m.sand?.ground,g={};
  const tail=T?.tail||0,side=Math.cos(m.heading)*uz+Math.sin(m.heading)*ux;
  const max=tail+Math.max(10,2*R),end=Math.max(along,0)+Math.max(10,tail);
  let best=null,cost=Infinity;
  for(const dir of [1,-1])for(const turn of [0,pref,-pref]){
    const k=turn*Math.sign(side||1)/R;
    const pivot=dir>0||T?m.spec.pivot||0:0;
    const bend0=T?m.heading-m.towAngle:0,path=[];
    let x=p.x,z=p.z,h=m.heading,a=m.towAngle,dist=0;
    const corner=k?Math.min(.82*R,T&&dir<0?.46*R:Infinity):0;
    while(dist<max && dist<cost){
      const curve=dist<corner-.0001?k:0;
      const ds=dir*(curve?Math.min(.44,corner-dist):.44);
      const mid=h+ds*curve*.5,dx=ds*Math.sin(mid),dz=ds*Math.cos(mid);
      const nx=x+dx+pivot*(Math.sin(h)-Math.sin(h+ds*curve));
      const nz=z+dz+pivot*(Math.cos(h)-Math.cos(h+ds*curve));
      if(T)a+=trailerYaw(a,dx,dz,T.bogie);
      x=nx;z=nz;h+=ds*curve;dist+=Math.abs(ds);
      const bend=T?Math.atan2(Math.sin(h-a),Math.cos(h-a)):0;
      if(Math.abs(bend)>HITCH.plan)break;
      const sh=Math.sin(h),ch=Math.cos(h);
      let clear=true,blocked=false;
      for(let j=0;j<F.length;j++){
        let [f,r,l]=F[j];
        if(T && j>=m.nBody-9 && j<m.nBody){
          const d=1.36+(j-m.nBody+9)*(tail-2.44)/8;
          f=pivot-d*Math.cos(bend);l=d*Math.sin(bend);
        }
        const px=x+f*sh+l*ch,pz=z+f*ch-l*sh;
        if(Math.max(Math.abs(px),Math.abs(pz))>bound || wetAt(m,px,pz)){blocked=true;break;}
        if(ground?.at && (!j || j===F.length-1 || j===m.nBody-3)){
          ground.at(px,pz,g);
          if(g.obstacle===2 || g.water>.06 || g.slope>.62){blocked=true;break;}
        }
        for(let i=0;i<obs.length;i+=3){
          const gap=r+obs[i+2]+.08;
          if(Math.abs(px-obs[i])<gap && (px-obs[i])**2+(pz-obs[i+1])**2<gap*gap){blocked=true;break;}
        }
        if(blocked)break;
        const s=(px-op.x)*ux+(pz-op.z)*uz;
        if(o._swept){
          if(clear && !outsideLane(o._swept,px,pz,r))clear=false;
        }else if(s>=-r-pad && s<=end+pad+r && Math.abs((px-op.x)*uz-(pz-op.z)*ux)<pad+r)clear=false;
      }
      if(blocked)break;
      let mv=path.at(-1);
      if(mv?.k!==curve){
        mv={d:0,k:curve,bend0:mv?.bend??bend0};path.push(mv);
      }
      Object.assign(mv,{d:mv.d+ds,x,z,h,bend});
      if(!clear || dist<1.3)continue;
      const score=dist*(dir<0?1.45:1)+(k?.55:0);
      if(score<cost){
        cost=score;path.found=true;
        best=[x,z,ux,uz,false,path];
      }
      break;
    }
  }
  return best;
}

export function canPullOver(o){
  return eligible(o) && !o.drive && typeof o.makeWay==='function' &&
    !o.target && !o.steps?.length && !o.orders?.length && !o.job && !o.helping && !o.atHelper && !o.pendingArea &&
    (o.state==='asleep' || o.state==='sleeping' || (o.state==='ready' && (!o.parkWanted || o.napAfter)));
}
function eligible(o){
  return !!o && !o.fixed && !o.prop && !o.carrier && !o.assignedTo && !o.rigLock &&
    !o.vehicleLift && !o.anchored && !o.trailer?.locked && !o.hand?.drives?.(o) &&
    !o.crew && !o.held && !o.task && !o.incoming && !o.lifting && !o.tilted;
}

// A parked vehicle occupying the requested spot can leave while the driver
// plans. A loading partner or a vehicle in use always keeps its position.
export function clearDestination(m,s){
  if(!m.target?.go || (m.trailer && !s.rear && Math.hypot(s.x-m.root.position.x,s.z-m.root.position.z)>24) || s.work || s.giveWay || s.trip || s.leg || s.detour || s.touch)return;
  const x=s.rear?.cab?.x??s.rear?.x??s.x,z=s.rear?.cab?.z??s.rear?.z??s.z;
  for(const o of m.fleet||[]){
    if(o===m || o===s.ignore || !eligible(o) || !o.root || o.drive)continue;
    const p=o.root.position,sh=Math.sin(o.heading),ch=Math.cos(o.heading);
    for(const [f,r,l] of feet(o)){
      if((x-p.x-f*sh-l*ch)**2+(z-p.z-f*ch+l*sh)**2<(r+.87)**2){
        if(askAside(m,o)===2)return o;
        break;
      }
    }
  }
}

export function sideStep(m, o, straight = false) {
  const p = m.root.position, op = o.root.position;
  const [ux, uz] = wayOf(o, p), nx = uz, nz = -ux;
  const along = (p.x - op.x) * ux + (p.z - op.z) * uz, lat = (p.x - op.x) * nx + (p.z - op.z) * nz;
  let pref = Math.sign(lat);
  if (Math.abs(lat) < 0.4) {
    const g = m.drive, gl = g && g.x !== undefined ? (g.x - op.x) * nx + (g.z - op.z) * nz : 0;
    pref = Math.abs(gl) > 0.5 ? Math.sign(gl) : (m.fleet ? m.fleet.indexOf(m) : 0) % 2 ? 1 : -1;
  }
  body(m);
  if(m.spec?.steer==='wheel' && m.spec.turnR){
    const lane=turnout(m,o,ux,uz,along,pref);
    if(lane || m.trailer)return lane;
  }
  const C = m._bodyR + halfW(o) + 0.65, L = m.sand ? (m.sand.bound ?? m.sand.size / 2) - 1.9 : 1e9;
  const save = m._feet, sf = m._feetF;
  if(m.trailer)feet(m);
  else { m._feet = m._body; m._feetF = FRAME; m._reach = m._bodyR; m.nBody = m._feet.length; }   // a tool held up does not count
  let best = null, bc = Infinity;
  if (straight) {
    const fx = Math.sin(m.heading), fz = Math.cos(m.heading);
    for (const d of [2.2, -2.2, 3, -3, 4, -4, 5, -5]) {
      const x = p.x + fx * d, z = p.z + fz * d, c = Math.abs(d) - 1.5 + (d < 0 ? 0.2 : 0);
      if (c >= bc || x < -L || x > L || z < -L || z > L || wetAt(m, x, z)) continue;
      if (overlapAt(m, x, z, m.heading, GAP * 2, false) > 0) continue;
      if (!clearOfPath(m, x, z, o, ux, uz, 0, Math.max(along, 0) + 6)) continue;
      bc = c; best = [x, z, ux, uz, d < 0];
    }
  }
  if(o._swept && !best){
    for(const d of [2.6,3.8,5.2,6.8])for(let j=0;j<12;j++){
      const a=m.heading+Math.PI*j/6,x=p.x+Math.sin(a)*d,z=p.z+Math.cos(a)*d;
      if(d>=bc || Math.abs(x)>L || Math.abs(z)>L || wetAt(m,x,z))continue;
      if(!outsideLane(o._swept,x,z,m._bodyR) || overlapAt(m,x,z,a,GAP*2,false)>0)continue;
      bc=d;best=[x,z,ux,uz];
    }
  }
  if(!o._swept)for (const side of [pref, -pref]) for (const back of [0.6, 2, 3.6]) {
    const sl = side * Math.max(C, Math.abs(lat) + 0.3), sa = Math.max(along, 0) + back;
    const x = op.x + ux * sa + nx * sl, z = op.z + uz * sa + nz * sl;
    if (x < -L || x > L || z < -L || z > L) continue;
    const dd = Math.hypot(x - p.x, z - p.z), c = dd + (side === pref ? 0 : 2.5);
    if (c >= bc || dd > 5.2) continue;   // further than a short shuffle: better to wait where it is
    if (wetAt(m, x, z)) continue;   // never into the water
    if (overlapAt(m, x, z, m.heading, GAP * 2, false) > 0 || overlapAt(m, x, z, m.heading + 1.57, GAP * 2, false) > 0) continue;
    if (!clearOfPath(m, x, z, o, ux, uz, 0, sa + 4)) continue;
    bc = c; best = [x, z, ux, uz];
  }
  m._feet = save; m._feetF = sf === FRAME ? -1 : sf;
  return best;
}
// m pulled aside for o, which was going along (ux, uz): has o gone by (past m, well away, or stopped a moment)?
export function clearOf(m, o, ux, uz) {
  if (!o || !o.root) return true;
  if (FRAME - (o._movedF || -999) > 50) return true;
  const p = m.root.position, op = o.root.position, dx = op.x - p.x, dz = op.z - p.z;
  if (dx * ux + dz * uz > 0.5) return true;          // past: further along its way than m
  return dx * dx + dz * dz > (m._bodyR + o._bodyR + 5) ** 2;
}
// m is stopped by o, standing about with nothing to do (awake and idle, or asleep, or parked): m calls it on the
// walkie-talkie, o wakes if it has to, drives clear of m's way, and dozes off again there (its makeWay). Truthy while
// o is on its way: 2 while o is still busy getting out of the way for m (waking, or driving aside), so the caller can
// wait for it without counting that as another try; true for a few seconds after it got there.
export function askAside(m, o) {
  if (!eligible(o) || typeof o.makeWay !== 'function') return false;
  if (o._asideFor === m) {
    const busy = typeof o.makingWay === 'function' && o.makingWay();
    if (busy && lastTime - o._asideT < 55) return 2;
    if (lastTime - o._asideT < 5) return true;
  }
  if (!o.makeWay(m)) return false;
  o._asideFor = m; o._asideT = lastTime;
  if (m.fleet && m.fleet.radio) m.fleet.radio.event('aside', m, o);   // "scoot over, please" / "roger" (radio.js)
  return 2;
}
// water standing at (x, z) on m's ground (a machine pulling aside never parks in it)
function wetAt(m, x, z) {
  const s = m.sand;
  return !!(s && s.w && typeof s.sample === 'function' && s.inside(x, z) && s.sample(s.w, x, z) > 0.04);
}
// the giving way that traffic() asked of m, if it is fresh (taken once); passGiveWay hands it to o instead
export function takeGiveWay(m) {
  const g = m.giveWay;
  m.giveWay = null;
  return g && FRAME - g.f < 30 ? g : null;
}
export function passGiveWay(o, from) {
  if (o && o.root && !o.fixed) o.giveWay = { from, dir: 1, asked: true, f: FRAME };
}

// a point `d` straight back from the way it was going, as far as it is open (for giving way)
export function backOff(m, dir, d = 1.8) {
  const p = m.root.position, h = m.heading, s = -dir;
  let best = null;
  for (const L of [d, d * 0.6, d * 0.3]) {
    const x = p.x + Math.sin(h) * L * s, z = p.z + Math.cos(h) * L * s;
    if (overlapAt(m, x, z, h, GAP) <= overlapAt(m, p.x, p.z, h, GAP) + 1e-4) { best = [x, z]; break; }
  }
  return best;
}

// ------------------------------------------------------------------ standing beside
// the room a loader keeps beside the truck it fills, past just touching: with the boxes (true outlines) it would come in
// a hand off the truck's side, too tight to line up square, and its Y looped round (ycyclecheck); with this room it stands
// about as far off as it did when bodies were circles, and the raised bucket still reaches over the side
const STAND_ROOM = 0.2;
export function standOff(m, o, bx, bz, ux, uz, d0 = 1.2, d1 = 8) {
  const B = body(m), save = m._feet, sf = m._feetF;
  m._feet = B; m._feetF = FRAME; m._reach = m._bodyR; m.nBody = B.length;   // bucket raised: only the body counts
  const h = Math.atan2(-ux, -uz);
  let d = d0;
  for (; d < d1; d += 0.08) {
    const fl = m.fleet;
    m.fleet = [o];
    const q = overlapAt(m, bx + ux * d, bz + uz * d, h, GAP * 2, false);
    m.fleet = fl;
    if (q <= 0) break;
  }
  m._feet = save; m._feetF = sf === FRAME ? -1 : sf;
  return d + STAND_ROOM;
}

// ------------------------------------------------------------------ the soft bump
const bumped = new Map();
let soundAt = -9;
function kick(m, x, z, s) {
  const R = m.ride;
  if (!R) return;
  // the contact point in the machine's frame: the body dips toward it and rocks a little
  const p = m.root.position, h = m.heading, dx = x - p.x, dz = z - p.z;
  const lz = dx * Math.sin(h) + dz * Math.cos(h), lx = dx * Math.cos(h) - dz * Math.sin(h);
  const l = Math.hypot(lx, lz) || 1, k = s / Math.sqrt((m.heft && m.heft.mass) || 1);
  jolt(R, -0.05 * k, 0.35 * k * lz / l, -0.3 * k * lx / l);
  m.quiet = false; m.restful = false; m.rideT = 0;
}
export function bump(m, o, speed, time) {
  if (!o || !(speed > 0.15)) return;
  const key = o.prop ? m.kind + '|' + o.kind : m.kind < o.kind ? m.kind + '|' + o.kind : o.kind + '|' + m.kind;
  const now = time ?? lastTime;
  const was = bumped.get(key);
  if (was !== undefined && now - was < 2.2) return;
  bumped.set(key, now);
  const s = clamp(speed / 1.6, 0.25, 1);
  const p = m.root.position, op = o.root.position;
  // where they touch: between the two, nearer the smaller one
  const x = (p.x + op.x) / 2, z = (p.z + op.z) / 2;
  kick(m, x, z, s);
  if (!o.prop && !o.fixed) kick(o, x, z, s * 0.7);
  const sand = m.sand, P = m.particles;
  if (P && P.dust && sand) P.dust({ x, y: (sand.inside(x, z) ? sand.heightAt(x, z) : 0) + 0.1, z }, 2 + ((s * 3) | 0));
  if (m.audio && typeof m.audio.bonk === 'function' && now - soundAt > 0.3 && !o.tree) { soundAt = now; m.audio.bonk(s, o.prop ? 0.75 : 1); }
}

// ------------------------------------------------------------------ pushing apart, once a frame
function mass(m) {
  if (m.fixed || m.prop) return Infinity;
  return (m.heft && m.heft.mass) || 1;
}
export function settle(fleet, time, dt) {
  if (!fleet || time === lastTime) return false;
  lastTime = time; FRAME++;
  let any = false;
  const n = fleet.length;
  for (let i = 0; i < n; i++) {
    const a = fleet[i];
    // A hooked load must never be pushed laterally or snapped onto the
    // terrain. Lifts checks its swept clearance and can hold the hook.
    if (!a.root || a.carrier || a.suspendedBy) continue;
    feet(a);
    const ap = a.root.position;
    for (let j = i + 1; j < n + 1; j++) {
      // j === n: the props, all at once (fixed)
      const list = j < n ? null : props(fleet);
      if (j === n && (a.fixed || !list.length)) continue;
      const others = j < n ? [fleet[j]] : list;
      for (const b of others) {
        if (!b.root || b.carrier || b.suspendedBy || (a.fixed && b.fixed)) continue;
        const bp = b.root.position;
        let nb;
        if (b.prop) {
          const lim = a._bodyR + (b.ext || 1), dx = bp.x - ap.x, dz = bp.z - ap.z;
          if (dx > lim || dx < -lim || dz > lim || dz < -lim) continue;
          nb = circlesS(b.w, Math.min(b.w.length, 66), WB);
        } else {
          feet(b);
          const lim = a._bodyR + b._bodyR, dx = bp.x - ap.x, dz = bp.z - ap.z;
          if (dx > lim || dx < -lim || dz > lim || dz < -lim || dx * dx + dz * dz > lim * lim) continue;
          nb = placeS(b, bp.x, bp.z, b.heading || 0, WB, 0);
        }
        const na = placeS(a, ap.x, ap.z, a.heading || 0, WA, 0);   // a turning house or front frame never shoves (as a tool does not)
        // the deepest pair says how far; all of them together say which way
        let deep = 0, vx = 0, vz = 0;
        for (let p = 0; p < na; p += 7) for (let q = 0; q < nb; q += 7) {
          const pen = pairDepth(WA, p, WB, q, 0);
          if (pen <= 0) continue;
          if (pen > deep) deep = pen;
          vx += PN[0] * pen; vz += PN[1] * pen;
        }
        if (deep < PUSH_MIN) continue;
        const vl = Math.hypot(vx, vz);
        if (vl < 1e-6) { vx = 1; vz = 0; } else { vx /= vl; vz /= vl; }
        const ma = mass(a), mb = mass(b);
        const wa = mb === Infinity ? 1 : ma === Infinity ? 0 : mb / (ma + mb), wb = 1 - wa;
        const step = Math.min(deep + 0.004, PUSH_MAX);
        if (wa > 0) shove(a, vx * step * wa, vz * step * wa);
        if (wb > 0 && !b.prop) shove(b, -vx * step * wb, -vz * step * wb);
        any = true;
      }
    }
  }
  return any;
}
function shove(m, dx, dz) {
  if(m.transport?.locked)return;
  const p = m.root.position, L = m.sand ? (m.sand.bound ?? m.sand.size / 2) - 1.75 : 1e9;
  p.x = clamp(p.x + dx, -L, L); p.z = clamp(p.z + dz, -L, L);
  m.quiet = false; m.restful = false; m.rideT = 0; m.gcheck = 0;
  if (m.drive && m.drive.route) m.drive.offPlan = true;
  if (typeof m.placeOnGround === 'function') m.placeOnGround(0.5);
}

// every other circle and fixed obstacle as flat [x, z, r, ...], for route planning
export function obstacleDiscs(m, out = [], poses, origin, destination, clearance) {
  out.length = 0;
  for (const o of m.fleet || []) {
    if (o === m || o.carrier || !o.root) continue;
    const F = feet(o), op = poses?.get(o) || o.root.position, h=op.h??o.heading??0, s = Math.sin(h), c = Math.cos(h);
    for (const d of F) out.push(op.x + s * d[0] + c * d[2], op.z + c * d[0] - s * d[2], d[1]);
  }
  const local=props(m.fleet||[]);
  for (const o of local) for (let k = 0; k < o.w.length; k++) out.push(o.w[k]);
  if(origin&&destination&&m.fleet?.obstacles&&m.fleet.surveyProps){
    const seen=new Set(local);
    for(const o of m.fleet.surveyProps(origin,destination,clearance))
      if(!seen.has(o))for(const value of o.w)out.push(value);
  }
  return out;
}
