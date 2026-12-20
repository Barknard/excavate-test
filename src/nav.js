// Route planning for wheeled machines: a small search over forward and reverse arcs (hybrid A*), so a truck
// picks the way a driver would: pull forward, back up on the right lock, three-point turn, reverse into a spot.
// The moves copy Machine.moveBy (articulated carriers pivot at the drive axles in both gears),
// so a planned route replays on the sand the way it was planned.
import { HITCH } from './framework/hitch.js';
import { backingPaths, dockPaths, parkingPaths, tangentPaths, trailerYaw, throughPaths, driveCost } from './rig.js';
import { feet, obstacleDiscs, overlapAt, canPullOver } from './contact.js';
import { moverOf } from './ground.js';
import { onFresh, freshCells } from './machines/pump.js';   // (row 48) concrete still setting

const HOUSE_CLEAR = 0.4;   // as machine.js collides keeps off a swinging excavator's house circle
const STEP = 0.7, SUB = 4, CELL = 0.45, NH = 32, MAX_EXP = 7000, TAKEN_EXP = 1500;
const TAU = Math.PI * 2;
const wrap = (a) => { a = (a + Math.PI) % TAU; return a < 0 ? a + Math.PI : a - Math.PI; };

// one move of signed length d with heading change d*k, from (x, z, h), exactly as moveBy does it in small slices
export function advance(x, z, h, d, k, pivot, slices = SUB, articulated=false) {
  const pz = d > 0 || articulated ? pivot : 0, sd = d / slices;
  // each slice starts at the heading the last one ended on, so its sine and cosine carry over (four calls a slice, not six)
  let sh = Math.sin(h), ch = Math.cos(h);
  for (let i = 0; i < slices; i++) {
    const dh = sd * k, nh = h + dh, mh = h + dh / 2;
    const snh = Math.sin(nh), cnh = Math.cos(nh);
    x += sh * pz + Math.sin(mh) * sd - snh * pz;
    z += ch * pz + Math.cos(mh) * sd - cnh * pz;
    h = nh; sh = snh; ch = cnh;
  }
  return [x, z, wrap(h)];
}

class Heap {
  constructor() { this.a = []; }
  push(n) { const a = this.a; a.push(n); let i = a.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (a[p].f <= n.f) break; a[i] = a[p]; i = p; } a[i] = n; }
  pop() {
    const a = this.a, top = a[0], last = a.pop();
    if (a.length) {
      let i = 0; const n = a.length;
      for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && a[c + 1].f < a[c].f) c++; if (a[c].f >= last.f) break; a[i] = a[c]; i = c; }
      a[i] = last;
    }
    return top;
  }
  get size() { return this.a.length; }
}

let seen = null, seenSize = 0, stamp = 1;

// ground no machine gets through, short moves included (row 70, Eddie: "machines are getting stuck on cliff or rock"):
// a boulder, or a face steeper than any sand pile stands (CLIFF_*: a loader still drives into a pile, a truck onto a
// heap), from the world lane's terrain query; and the spots this machine got itself stuck on lately (noGo, marked by
// the foreman's stuck watch). hardGround(m) -> (x, z) => true where it may not go, or null with nothing to ask.
export const CLIFF_W = 0.9, CLIFF_T = 1.15;
// (row 71) soaked ground a machine stalls on before it gets that steep: the steepest rise over run it still climbs, by
// the ground's state (ground.js feelOf), wheels then tracks, from the play lane's grip numbers (ride.js Heft BOG)
export const WET_CLIMB = { slick: [0.17, 0.2], mud: [0.4, 0.5], soupy: [0.55, 0.68], slush: [0.55, 0.68] };
export function noGoAt(m, x, z) {
  const L = m._noGo;
  if (!L || !L.length) return false;
  for (const o of L) if ((x - o.x) * (x - o.x) + (z - o.z) * (z - o.z) < o.r * o.r) return true;
  return false;
}
export function hardGround(m) {
  const s = m.sand, G = s && s.ground;
  const ask = G && typeof G.at === 'function';
  // (row 48, Eddie: "fresh pour is no-drive for every machine until it sets") a pour still setting, the mixer's own
  // included; asked fresh each time (it sets as the plan goes on), and nothing at all while nothing is setting
  const wet = freshCells().length > 0;
  if (!ask && !wet && !(m._noGo && m._noGo.length)) return null;
  const mv = ask ? moverOf(m) : null, cliff = mv && mv.tracked ? CLIFF_T : CLIFF_W;
  const g = {}, memo = new Map();
  return (x, z) => {
    if (noGoAt(m, x, z)) return true;
    if (wet && onFresh(x, z, 0.3)) return true;
    if (!ask) return false;
    // half-metre squares, asked once a plan (the ground does not change in the few frames a plan takes)
    const i = Math.floor(x * 2) + 32768, j = Math.floor(z * 2) + 32768, key = i * 65536 + j;
    let v = memo.get(key);
    if (v === undefined) {
      G.at((i - 32768) / 2 + 0.25, (j - 32768) / 2 + 0.25, g);
      const wc = WET_CLIMB[g.state];
      // (row 80) and water deeper than it wades: a short route went round a ridge's end straight into the pond beyond
      v = g.on !== false && (g.obstacle === 2 || g.slope > cliff || (wc !== undefined && g.slope > wc[mv.tracked ? 1 : 0]) || g.water > mv.maxWade);
      memo.set(key, v);
    }
    return v;
  };
}

// m: the machine; goal: { x, z } plus one of
//   rear: { x, z, reach }  the point `reach` behind the centre must land on (x, z), arriving in reverse
//   face: heading to arrive at (within 0.25), arriving forward
// returns [{ d, k, x, z, h }] moves (d signed), or null when no way was found (routeSearch: the generator's return value)
export function planRoute(m, goal, opts = {}) {
  const it = routeSearch(m, goal, opts);
  let r;
  do r = it.next(); while (!r.done);
  return r.value;
}
// the same search, a slice at a time: it yields every few hundred steps, so a long plan spreads over a few frames
// counts for the driving audit (tools/crewcheck.mjs): searches, how many reached the goal, the partial ones taken
// instead, and the gear changes and length of what came back
export const navStats = { n: 0, found: 0, partial: 0, none: 0, flips: 0, flipsPartial: 0, len: 0, lenPartial: 0, gain: 0 };
export function* routeSearch(m, goal, opts = {}) {
  const S = m.spec, pivot = S.pivot || 0, lim = opts.lim;
  // Tracked machines can pivot, but a rolling route should still respect
  // the maximum yaw rate at its planning speed.
  const R = S.turnR || Math.max(1.25, (S.speed || 1) / (S.turnRate || 1));
  const p = opts.from || m.root.position, initialHeading=opts.from?.h??m.heading;
  const tol = goal.parking ? goal.tol : Math.max(0.3, goal.tol || 0.3);
  // every other machine's footprint, the crane's footing and the big props as circles (contact.js), a little wider than
  // when driving so routes keep a sensible gap; the machine's own footprint as it is now (a low bucket included)
  const obs = obstacleDiscs(m,[],opts.poses,p,goal.rear||goal,Math.max(10,2*R,m.trailer?.tail+4||0));
  // where the other machines' circles end in obs and the props' begin (obstacleDiscs lists the fleet first)
  let nMach=0,crossing=null;
  const movable=[];
  for (const o of m.fleet || []) if (o !== m && !o.carrier && o.root){
    const next=nMach+feet(o).length*3;
    if(opts.cooperate && canPullOver(o))for(let j=nMach;j<next;j+=3)movable[j]=o;
    nMach=next;
  }
  const canYield=movable.length>0;
  const discs = feet(m).map((d) => d.slice());
  const rig=m.trailer;
  // Integrate the trailer angle from pin travel at each node, then
  // test its swept footprint in the tractor's local frame.
  const project=(n,x,z,h)=>{
    const pinX=x+pivot*Math.sin(h),pinZ=z+pivot*Math.cos(h);
    const a=n.h-n.bend;
    const angle=a+trailerYaw(a,pinX-n.x-pivot*Math.sin(n.h),pinZ-n.z-pivot*Math.cos(n.h),rig.bogie);
    const bend=wrap(h-angle);
    // Starting past the planner margin must never trap a rig that can unwind.
    if(Math.abs(bend)>HITCH.plan && Math.abs(bend)>=Math.abs(n.bend))return null;
    const bx=pinX-rig.bogie*Math.sin(angle),bz=pinZ-rig.bogie*Math.cos(angle);
    const overhang=rig.tail-rig.bogie;
    const tx=bx-overhang*Math.sin(angle),tz=bz-overhang*Math.cos(angle);
    if(Math.max(Math.abs(tx),Math.abs(tz))>lim+.42)return null;
    if(hard && (hard(bx,bz)||hard(tx,tz)))return null;
    const c=Math.cos(bend),s=Math.sin(bend);
    for(let i=0;i<9;i++){
      const d=1.36+(rig.tail-2.44)*i/8,disc=discs[discs.length-9+i];
      disc[0]=pivot-d*c;disc[2]=d*s;
    }
    return {x,z,h,bend};
  };
  // pen is asked about every step tried, and most obstacles are nowhere near: a first pass picks the ones within
  // reach of any of the machine's circles (by the machine's middle), and only those are checked circle by circle.
  // They are summed in the same order as before, so the answer is exactly the same.
  // A search owns a frozen obstacle snapshot. Index it by contact disc
  // instead of scanning the whole yard for each sample of a long trailer.
  if(opts.regions)for(const q of opts.regions)obs.push(q.x,q.z,q.r);
  let maxRadius=0;
  for(const d of discs)maxRadius=Math.max(maxRadius,d[1]);
  const bins=new Map(),bin=(i,j)=>i*65536+j;
  const giants=[];
  for(let j=0;j<obs.length;j+=3){
    const r=maxRadius+obs[j+2]+.19;
    if(r>20){giants.push(j);continue;}
    for(let u=Math.floor((obs[j]-r)/4);u<=Math.floor((obs[j]+r)/4);u++)
      for(let v=Math.floor((obs[j+1]-r)/4);v<=Math.floor((obs[j+1]+r)/4);v++){
        const key=bin(u,v);
        if(!bins.has(key))bins.set(key,[]);
        bins.get(key).push(j);
      }
  }
  for(const b of bins.values())b.push(...giants);
  const hard = hardGround(m), mvh = hard && m.sand && m.sand.ground ? moverOf(m) : null;
  const hl = mvh ? mvh.halfL * 0.9 : Math.max(0.8, (m.radius || 1.6) * 0.8), hw = mvh ? mvh.halfW * 0.9 : 0;
  const penHard = (x, z, h) => {
    const sh = Math.sin(h), ch = Math.cos(h);
    let n = (hard(x, z) ? 1 : 0) + (hard(x + sh * hl, z + ch * hl) ? 1 : 0) + (hard(x - sh * hl, z - ch * hl) ? 1 : 0);
    if (hw) n += (hard(x + sh * hl * 0.6 + ch * hw, z + ch * hl * 0.6 - sh * hw) ? 1 : 0) + (hard(x + sh * hl * 0.6 - ch * hw, z + ch * hl * 0.6 + sh * hw) ? 1 : 0);
    return n;
  };
  // the circle an excavator's house sweeps as it turns (machine.js collides: a truck being loaded may come to its edge,
  // others keep HOUSE_CLEAR off it while it swings): a route that noses into it can't be driven (cr_assist: a truck
  // waiting with its nose on the circle planned forward into it again and again for over a minute)
  const houses = [];
  if (m.spec && m.spec.halfSize && typeof m.intoDisc === 'function') for (const o of m.fleet || []) {
    if (o.carrier || o === m || o.kind !== 'excavator' || !o.root || typeof o.houseRadius !== 'function') continue;
    const loads = typeof m.loadsAt === 'function' && m.loadsAt(o);
    houses.push(o.root.position.x, o.root.position.z, o.houseRadius() + (loads || !(o.swinging && o.swinging()) ? 0 : HOUSE_CLEAR));
  }
  const penHouse = (x, z, h) => {
    let s = 0;
    for (let j = 0; j < houses.length; j += 3) {
      if (Math.abs(x - houses[j]) > 9 || Math.abs(z - houses[j + 1]) > 9) continue;
      const d = m.intoDisc(houses[j], houses[j + 1], houses[j + 2], x, z, h) - 0.01;
      if (d > 0) s += d;
    }
    return s;
  };
  const pen0 = (x, z, h) => (hard ? penObs(x, z, h) + penHard(x, z, h) * 3 : penObs(x, z, h));
  const pen = houses.length ? (x, z, h) => pen0(x, z, h) + penHouse(x, z, h) : pen0;
  const penObs = (x, z, h) => {
    let s=0;
    const sh = Math.sin(h), ch = Math.cos(h);
    for (const [za, ra, xa] of discs) {
      const ax = x + sh * za + ch * xa, az = z + ch * za - sh * xa;
      const near=bins.get(bin(Math.floor(ax/4),Math.floor(az/4)))||giants;
      for (let q = 0; q < near.length; q++) {
        const j = near[q];
        const l = ra + obs[j + 2] + 0.18, dx = ax - obs[j], dz = az - obs[j + 1];
        if (Math.abs(dx) > l || Math.abs(dz) > l) continue;
        const d = Math.hypot(dx, dz);
        if (d < l){
          if(crossing && movable[j])crossing.add(movable[j]);
          else s+=l-d;
        }
      }
    }
    return s;
  };
  const inside = (x, z) => x >= -lim && x <= lim && z >= -lim && z <= lim;

  const rear = goal.rear, face = goal.face;
  const gx = rear ? rear.x : goal.x, gz = rear ? rear.z : goal.z;
  const reach = rear ? rear.reach : 0;
  // backing into a spot means really backing in: the last reverse run is a couple of metres, unless it starts right there
  const initialTail=rig?(opts.from?.tail??m.towAngle):initialHeading;
  const tailDistance=rear?Math.hypot(
    p.x+pivot*Math.sin(initialHeading)-(reach+pivot)*Math.sin(initialTail)-gx,
    p.z+pivot*Math.cos(initialHeading)-(reach+pivot)*Math.cos(initialTail)-gz):0;
  const minRun=Math.min(2,Math.max(0,tailDistance-(rig?.5:.6)));
  const atGoal = (x, z, h, dir, run = 99,bend=0) => {
    if (rear) {
      if (!rear.through && (dir > 0 || run < minRun - 1e-6)) return false;
      if(rear.cab && (Math.hypot(x-rear.cab.x,z-rear.cab.z)>.36 || Math.abs(wrap(h-rear.face))>.054))return false;
      if(rig){
        if(Math.abs(bend)>.20 || (rear.face!=null && Math.abs(wrap(h-bend-rear.face))>.085))return false;
        const px=x+pivot*Math.sin(h),pz=z+pivot*Math.cos(h);
        return Math.hypot(px-(reach+pivot)*Math.sin(h-bend)-gx,pz-(reach+pivot)*Math.cos(h-bend)-gz)<tol;
      }
      return Math.hypot(x - Math.sin(h) * reach - gx, z - Math.cos(h) * reach - gz) < tol;
    }
    if (Math.hypot(x - gx, z - gz) >= tol) return false;
    if (goal.parking) return Math.abs(wrap(face-h))<.052;
    if (face !== undefined) return dir > 0 && Math.abs(wrap(face - h)) < 0.25;
    return true;
  };
  // rough cost to go: straight-line distance, plus the turning a goal heading still needs
  const heur = (x, z, h, bend=0) => {
    if (rear && rig) {
      const dx=x+pivot*Math.sin(h)-(reach+pivot)*Math.sin(h-bend)-gx;
      const dz=z+pivot*Math.cos(h)-(reach+pivot)*Math.cos(h-bend)-gz;
      return Math.hypot(dx,dz)+R*.65*Math.abs(bend);
    }
    if (rear) {
      const d = Math.hypot(x - gx, z - gz);
      // must end with the tail toward the spot: a truck facing it still has to turn round
      const fx = Math.sin(h), fz = Math.cos(h);
      const facing = d > 0.01 ? ((gx - x) * fx + (gz - z) * fz) / d : -1;
      // (only near the spot: from far off, heading straight for it is right, the turning round comes at the end)
      const near = Math.min(1, Math.max(0, 1 - (d - reach - 2 * R) / 4));
      return Math.abs(d - reach) + (facing > 0.3 ? R * 0.8 * facing * near : 0);
    }
    let c = Math.hypot(x - gx, z - gz);
    if (face !== undefined) c += Math.abs(wrap(face - h)) * R * 0.5;
    return c;
  };

  // a goal that another machine stands on (the truck still at the drop spot, the one being loaded): no route can end
  // there, and the search would try every way in the yard (MAX_EXP, the slowest searches there are) before handing
  // back the best it found, the long way round to a spot it can't have yet. Such a search is cut short (TAKEN_EXP):
  // the machine goes as near as it easily can and plans again when the spot comes free
  let goalTaken = false;
  if (!rear && !opts.exact) {
    // only another machine standing there counts: a goal by a pile, a log stack or the crane's foot is where the job
    // wants the machine (an unload spot), and the search finds its own way in there
    const onMach = (x, z, h) => {
      const sh = Math.sin(h), ch = Math.cos(h);
      for (const [za, ra, xa] of discs) {
        const ax = x + sh * za + ch * xa, az = z + ch * za - sh * xa;
        for (let j = 0; j < nMach; j += 3) if (Math.hypot(ax - obs[j], az - obs[j + 1]) < ra + obs[j + 2] + 0.18) return true;
      }
      return false;
    };
    const byMach = (x, z) => {
      if (face !== undefined) return onMach(x, z, face);
      const h0 = Math.atan2(x - p.x, z - p.z);
      for (let a = 0; a < 8; a++) if (!onMach(x, z, h0 + a * TAU / 8)) return false;
      return true;
    };
    const free = (x, z) => {
      if (face !== undefined) return pen(x, z, face) <= 1e-3;
      const h0 = Math.atan2(x - p.x, z - p.z);
      for (let a = 0; a < 8; a++) if (pen(x, z, h0 + a * TAU / 8) <= 1e-3) return true;
      return false;
    };
    if (!free(gx, gz) && byMach(gx, gz)){
      goalTaken=true;
      if(rig && canYield){
        crossing=new Set();
        if(free(gx,gz))goalTaken=false;
        crossing=null;
      }
    }
  }

  // the table of tried spots covers the sandbox; on the preserve's big map (lim over 34) it covers 34 units round the start
  const L = Math.min(lim, 34), cx = lim > 34 ? Math.round(p.x) : 0, cz = lim > 34 ? Math.round(p.z) : 0;
  const N = Math.ceil((2 * L + 2) / CELL), size = N * N * NH * 2;
  // the table is shared, and a plan runs a slice a frame, so several machines' plans can be under way at once: each
  // keeps its own stamp (and the table it started on), or one machine's plan would wipe what another had tried
  if (!seen || seenSize < size) { seen = new Uint32Array(size); seenSize = size; stamp = 1; }
  if (++stamp > 0xfffffff0) { seen.fill(0); stamp = 1; }
  const SEEN = seen, ST = stamp;
  const key = (x, z, h, dir) => {
    // Long trips used to collapse all poses beyond 34 m onto the same edge cell.
    if(local){
      const a=Math.round(h/TAU*NH);
      return (((Math.floor(x/CELL)+32768)*65536+Math.floor(z/CELL)+32768)*NH+(a%NH+NH)%NH)*2+(dir>0?1:0);
    }
    const i = Math.min(N - 1, Math.max(0, Math.floor((x - cx + L + 1) / CELL)));
    const j = Math.min(N - 1, Math.max(0, Math.floor((z - cz + L + 1) / CELL)));
    const a = ((Math.round(h / TAU * NH) % NH) + NH) % NH;
    return (((i * N + j) * NH + a) << 1) | (dir > 0 ? 1 : 0);
  };

  const ks = [0, 0.5 / R, -0.5 / R, 1 / R, -1 / R];
  const rearKs = [0, 0.25 / R, -0.25 / R, 0.5 / R, -0.5 / R, 0.75 / R, -0.75 / R, 1 / R, -1 / R];
  const revW = opts.revW ?? 1.35, flipC = opts.flipC ?? 1.6;
  // ground that slows wheels (mud, snow, soft or steep) costs extra, so a wheeled route bends round it (foreman.js)
  const F = m.fleet && m.fleet.foreman;
  const GC = opts.groundCost !== undefined ? opts.groundCost : F ? F.groundCost(m) : null;
  const start = { x: p.x, z: p.z, h: initialHeading, g: 0, f: 0, dir: 0, k: 0, d: 0, run: 0, up: null, pen: pen(p.x, p.z, initialHeading) };
  if(rig){
    start.bend=wrap(initialHeading-(opts.from?.tail??m.towAngle));
  }
  start.f = heur(start.x, start.z, start.h,start.bend) * 1.4;
  const open = new Heap();
  open.push(start);
  let best = start, bestH = heur(start.x, start.z, start.h,start.bend), exp = 0, found = null;

  // one constant arc from a node straight onto the goal (saves wandering round the last metre)
  const shot = (n) => {
    if (face !== undefined || (rig && rear)) return null;
    for (const dir of [1, -1]) {
      if (rear) {
        if (dir > 0) continue;
        // back onto the spot on one steady lock: try a few locks, and stop where the tail passes over the spot
        const had = n.dir < 0 ? n.run : 0;
        for (const k of rearKs) {
          let x = n.x, z = n.z, h = n.h, bestE = 1e9, bestL = 0, sh, ch;
          for (let L = 0.1; L <= 7.01; L += 0.1) {
            // advance(x, z, h, -0.1, k, 0, 1) written out: backing turns about the middle, so its pivot terms are zero and
            // drop out, and the heading's sine and cosine serve the tail's distance too (this loop runs thousands of times
            // a search; two calls a step instead of eight, and no new array)
            const dh = -0.1 * k, mh = h + dh / 2;
            x += Math.sin(mh) * -0.1; z += Math.cos(mh) * -0.1;
            h = wrap(h + dh); sh = Math.sin(h); ch = Math.cos(h);
            const e = Math.hypot(x - sh * reach - gx, z - ch * reach - gz);
            if (e < bestE) { bestE = e; bestL = L; } else if (e > bestE + 0.5) break;
          }
          if (bestE > tol * 0.8 || had + bestL < minRun) continue;
          const r = tryArc(n, -bestL, k);
          if (r) return r;
        }
        continue;
      }
      const dx = gx - n.x, dz = gz - n.z;
      const lx = dx * Math.cos(n.h) - dz * Math.sin(n.h), lz = dx * Math.sin(n.h) + dz * Math.cos(n.h);
      const L2 = lx * lx + lz * lz;
      if (L2 > 16 || lz * dir < 0.2) continue;
      // the arc through the goal tangent to the heading (curvature of the centre's path; near enough for the axle too)
      let k = 2 * lx / L2;
      if (Math.abs(k) > 1 / R) continue;
      const ang = Math.abs(k) > 1e-4 ? 2 * Math.asin(Math.min(1, Math.sqrt(L2) * Math.abs(k) / 2)) : 0;
      const L = Math.abs(k) > 1e-4 ? ang / Math.abs(k) : Math.sqrt(L2);
      const r = tryArc(n, dir * L, k);
      if (r) return r;
    }
    return null;
  };
  const tryArc = (n, d, k, mustEnd=true) => {
    const pieces = Math.max(1, Math.ceil(Math.abs(d) / 0.35));
    let x = n.x, z = n.z, h = n.h, pp = n.pen, trailer=n;
    for (let i = 0; i < pieces; i++) {
      [x, z, h] = advance(x, z, h, d / pieces, k, pivot, 2, !!rig);
      if(rig && !(trailer=project(trailer,x,z,h)))return null;
      if (!inside(x, z)) return null;
      const q = pen(x, z, h);
      if (q > pp + 1e-4 && q > 1e-3) return null;
      pp = q;
    }
    const dir = d > 0 ? 1 : -1;
    const run = n.dir === dir ? n.run + Math.abs(d) : Math.abs(d);
    if (mustEnd && !atGoal(x, z, h, dir, run,trailer.bend)) return null;
    return { x, z, h, g: n.g + Math.abs(d), dir, k, d, up: n, pen: pp, run, bend:trailer.bend };
  };

  // Interleaved searches must not erase one another's visited states.
  // A work plan may include a prescribed series of steering commands.
  // Replay it through the identical obstacle and ground tests as a drive.
  if(opts.path){
    let n=start;
    const result=[];
    for(const {d,k} of opts.path){
      const next=tryArc(n,d,k,false);
      if(!next)return null;
      result.push({x:next.x,z:next.z,h:next.h,k,d,bend:next.bend,bend0:n.bend});
      n=next;
    }
    result.found=true;
    return result;
  }
  const local=opts.sliceMs || rig ? new Set() : null;
  const poseKey=(k,node)=>rig ? k*17+8+Math.round(node.bend*5) : k;
  const visited=k=>local?local.has(k):SEEN[k]===ST;
  let until=opts.sliceMs ? clock()+opts.sliceMs : Infinity;
  const maxExp = opts.maxExp || (goalTaken ? TAKEN_EXP : MAX_EXP);
  const through=rear?.through || (!rear && face==null);
  const replay=(node,path)=>{
    for(const [d,k] of path){
      if(Math.abs(d)<1e-6)continue;
      node=tryArc(node,d,k,false);
      if(!node)return null;
    }
    return node!==start && atGoal(node.x,node.z,node.h,node.dir,node.run,node.bend)?node:null;
  };
  // An endpoint at the tailgate is not an instruction to reverse across
  // the site. Score forward tangents and nearby backing moves together.
  // Agree on the passing side before a pair of opposing orders meets.
  // Both drivers bear right locally. Check the entire S turn and the
  // trailing axle against the fixed yard. Replan the final approach
  // once the oncoming cab has cleared instead of aiming at its old pose.
  if(!rear && face==null && m.target?.go && opts.cooperate && bestH>24){
    const ux=Math.sin(start.h),uz=Math.cos(start.h);
    const along=(gx-start.x)*ux+(gz-start.z)*uz,offset=(gx-start.x)*uz-(gz-start.z)*ux;
    if(along>24 && Math.abs(offset)<4){
      for(const o of m.fleet||[]){
        if(o===m || !o.target?.go || !o.root || Math.cos(o.heading-start.h)>-.91)continue;
        const dx=o.root.position.x-start.x,dz=o.root.position.z-start.z;
        const separation=dx*ux+dz*uz,lateral=dx*uz-dz*ux;
        if(separation<22 || separation>Math.min(87,along+8) || Math.abs(lateral)>3.35)continue;
        if((o.target.x-o.root.position.x)*ux+(o.target.z-o.root.position.z)*uz>7-separation)continue;
        const side=4.3+.5*lateral,r=Math.max(R*1.16,(rig?.bogie||0)*1.18);
        const arc=r*Math.acos(1-side/(2*r)),shift=2*r*Math.sin(arc/r);
        const straight=Math.min(along-5,separation*.76)-shift;
        if(straight<1)continue;
        const a=tryArc(start,arc,1/r,false);
        const b=a && tryArc(a,arc,-1/r,false);
        const c=b && tryArc(b,straight,0,false);
        if(!c)continue;
        best=c;bestH=heur(c.x,c.z,c.h,c.bend);
        break;
      }
    }
  }
  if(!rig && goal.parking && !goalTaken){
    const options=[...parkingPaths(start,goal,R),...tangentPaths(start,goal,R,pivot)];
    options.sort((a,b)=>driveCost(a,R)-driveCost(b,R));
    for(const path of options){
      if(driveCost(path,R)>Math.max(5.5*R,2*bestH+4))continue;
      if(opts.sliceMs&&clock()>=until){yield null;until=clock()+opts.sliceMs;}
      if((found=replay(start,path)))break;
    }
  }
  const passing=best!==start;
  if(!passing && through && !goalTaken){
    const mark=rear||goal;
    const dx=mark.x-start.x,dz=mark.z-start.z;
    const back=-(dx*Math.sin(start.h)+dz*Math.cos(start.h))-(rear?.reach||0);
    const paths=throughPaths(start,goal,rig,pivot,R);
    if(back<-.04)paths.push([[-back,0]]);
    if(back>.04 && back<=(rig?23:9))paths.push([[-back,0]]);
    if(rig && back>0 && back<23 && rear?.face==null){
      let tries=0;
      for(const path of backingPaths(start,goal,rig,pivot,R)){
        if(path)paths.push(path);
        if(++tries>=5)break;
      }
    }
    paths.sort((a,b)=>driveCost(a,R)-driveCost(b,R));
    for(const path of paths){
      if(opts.sliceMs&&clock()>=until){yield null;until=clock()+opts.sliceMs;}
      if(!rear && driveCost(path,R)>Math.max(9,1.65*Math.hypot(dx,dz)) && !(back>0 && path.every(([d])=>d<0) && back<=23))continue;
      if((found=replay(start,path)))break;
    }
  }
  if(!passing && !found && rig && face===undefined && !goalTaken && (!through || rear?.cab)){
    // A lined-up trailer needs no swing room or gear change. Try a
    // collision-checked straight reverse first, even on a drag-to-aim.
    if(rear && (!through||tailDistance<9) && tailDistance>.1 && Math.abs(start.bend)<.003){
      const direct=tryArc(start,-tailDistance,0);
      if(direct && heur(direct.x,direct.z,direct.h,direct.bend)<.09)found=direct;
    }
    for(const paths of [backingPaths,dockPaths]){
    if(found)break;
    if(paths===backingPaths && rear?.face!=null)continue;
    for(const path of paths(start,goal,rig,pivot,R)){
      if(opts.sliceMs && clock()>=until){yield null;until=clock()+opts.sliceMs;}
      if(!path)continue;
      let n=start;
      for(const [d,k] of path){
        if(Math.abs(d)<1e-6)continue;
        n=tryArc(n,d,k,false);
        if(!n)break;
      }
      if(n && atGoal(n.x,n.z,n.h,n.dir,n.run,n.bend)){found=n;break;}
    }
    if(found)break;
    }
  }
  // Recheck a candidate against parkable machines separately. They remain
  // solid in live contact. Ask them to clear the swept lane, never teleport.
  if(!passing && !found && rig && through && !goalTaken && canYield && !rear?.cab){
    let proposed=null,price=Infinity;
    for(const path of throughPaths(start,goal,rig,pivot,R)){
      if(opts.sliceMs&&clock()>=until){yield null;until=clock()+opts.sliceMs;}
      if(driveCost(path,R)>price)break;
      crossing=new Set();
      const candidate=replay(start,path),cost=driveCost(path,R)+crossing.size*13;
      if(candidate && crossing.size<=4 && cost<price && driveCost(path,R)<Math.max(4.7*R,1.65*bestH)){
        proposed=candidate;price=cost;
      }
      crossing=null;
    }
    if(proposed)found=proposed;
    else crossing=new Set();
  }
  // Look beyond the first obstruction before scoring short steering steps.
  // A semi can have to drive *away* from the job to bring its bogie past
  // the next row of machines. Keep distinct hitch angles and allow the
  // approach to tighten as it straightens. Replay every sample for clearance.
  if(!passing && !found && through && rig && !goalTaken && !rear?.cab && bestH>6){
    const queue=new Heap(),costs=new Map();
    const lead=Math.max(2.8,Math.min(5.1,rig.bogie*.34)),length=rig.bogie;
    const push=(n,depth)=>{
      const id=[Math.round(n.x/2),Math.round(n.z/2),Math.round(wrap(n.h)*4),Math.round(n.bend*4),n.dir].join(',');
      if(costs.has(id) && costs.get(id)<=n.g)return;
      costs.set(id,n.g);
      const x=gx-n.x,z=gz-n.z,ang=Math.abs(wrap(Math.atan2(x,z)-n.h));
      n.depth=depth;
      n.f=n.g+1.55*heur(n.x,n.z,n.h,n.bend)+Math.min(ang,2.5)*length*.85+Math.abs(n.bend)*1.75;
      queue.push(n);
    };
    push({...start},0);
    const K=1/Math.max(R,1.23*length);
    const curvatures=[0,K,-K,.54*K,-.54*K,1/R,-1/R];
    for(let i=0;queue.size && i<560;i++){
      if(opts.sliceMs&&clock()>=until){yield null;until=clock()+opts.sliceMs;}
      const n=queue.pop();
      if(n.depth){
        if(atGoal(n.x,n.z,n.h,n.dir,n.run,n.bend)){found=n;break;}
        const hh=heur(n.x,n.z,n.h,n.bend);
        if(hh<bestH){best=n;bestH=hh;}
        if(hh<95 && Math.abs(wrap(Math.atan2(gx-n.x,gz-n.z)-n.h))<2.32){
          for(const path of throughPaths(n,goal,rig,pivot,R,false)){
            if(driveCost(path,R)>hh+2.8*R)continue;
            if((found=replay(n,path)))break;
          }
          if(found)break;
        }
      }
      if(n.depth>=24)continue;
      for(const dir of [1,-1]){
        if(dir<0 && (n.dir===-1 && n.run>=8 || n.flipped))continue;
        for(const k of curvatures){
          const child=tryArc(n,dir*lead,k,false);
          if(!child)continue;
          child.flipped=n.flipped || (n.dir && n.dir!==dir);
          child.g+=(dir<0?lead*1.15:0)+(n.dir && n.dir!==dir?5:0)+Math.abs(k-n.k)*R*2.3;
          if(GC)child.g+=lead*GC(child.x,child.z);
          push(child,n.depth+1);
        }
      }
    }
  }
  crossing=null;
  while (!passing && !found && open.size && exp < maxExp) {
    const n = open.pop();
    const nk = n.dir ? poseKey(key(n.x, n.z, n.h, n.dir),n) : -1;
    if (nk >= 0) { if (visited(nk)) continue; if(local)local.add(nk);else SEEN[nk] = ST; }
    exp++;
    if (exp % (opts.slice || 600) === 0 || (opts.sliceMs && (exp&7)===0 && clock()>=until)){
      yield null;
      until=opts.sliceMs?clock()+opts.sliceMs:Infinity;
    }
    if (n !== start && atGoal(n.x, n.z, n.h, n.dir, n.run,n.bend)) { found = n; break; }
    const hh = heur(n.x, n.z, n.h,n.bend);
    if (hh < bestH) { bestH = hh; best = n; }
    if(rig && n===start && !rear && face===undefined){
      const dx=gx-n.x,dz=gz-n.z;
      const side=dx*Math.cos(n.h)-dz*Math.sin(n.h),run=dx*Math.sin(n.h)+dz*Math.cos(n.h);
      if(run>3 && run<35 && Math.abs(side)<1.5 && Math.abs(2*side*R)<=run*(run-2*pivot)){
        const direct=tryArc(n,run,2*side/(run*(run-2*pivot)));
        if(direct){found=direct;break;}
      }
    }
    if(through && !goalTaken && n!==start && (exp%29===0 || (exp<60 && exp%7===0)) && hh<100){
      for(const path of throughPaths(n,goal,rig,pivot,R,false)){
        if(driveCost(path,R)>hh+1.9*R)continue;
        if((found=replay(n,path)))break;
      }
      if(found)break;
    }
    if(goal.parking && !rig && n!==start && (exp<30||exp%13===0)){
      for(const path of tangentPaths(n,goal,R,pivot)){
        if(driveCost(path,R)>hh+3.4*R)continue;
        if((found=replay(n,path)))break;
      }
      if(found)break;
    }
    if (hh < 4.5) { const s = shot(n); if (s) { found = s; break; } }
    for (const dir of [1, -1]) for (const k of ks) {
      const d = dir * STEP;
      const [x, z, h] = advance(n.x, n.z, n.h, d, k, pivot, SUB, !!rig);
      const trailer=rig && project(n,x,z,h);
      if(rig && !trailer)continue;
      if (!inside(x, z)) continue;
      const q = pen(x, z, h);
      if (q > n.pen + 1e-4 && q > 1e-3) continue;
      if (visited(poseKey(key(x, z, h, dir),trailer))) continue;
      // A rig needs room to catch the trailer before leaving reverse.
      const run = n.dir === dir ? n.run + STEP : STEP;
      if (dir < 0 && run > (through?(rig?9:6):(rig?34:10))) continue;
      let g = n.g + STEP * (dir < 0 ? (!rig && run > 4.5 ? revW * 2.6 : revW) : 1) + Math.abs(k) * R * 0.08;
      if (GC) g += STEP * GC(x, z);
      if(through && dir<0)g+=STEP*(run>4?2.8:.62);
      if (n.dir && n.dir !== dir) g += flipC+(through?1.7:0);
      // a steady hand on the wheel: swinging the steering from side to side costs, so routes come out smooth
      else if (n.dir) g += Math.abs(n.k - k) * R * (through?1.18:.45);
      if(rig) g+=.55*trailer.bend**2+(dir<0?.08:0)+(n.dir && n.dir!==dir?3:0);
      const hc = heur(x, z, h,trailer?.bend);
      const c = { x, z, h, g, f: g + hc * (hc > 10 ? 2.2 : 1.6), dir, k, d, up: n, pen: q, run };
      if(rig)Object.assign(c,trailer);
      open.push(c);
    }
  }
  let end = found || (opts.partial ? best : null);
  // the best it could do gets it hardly any nearer (a goal it can't fit on, a few metres off): no route rather than a
  // shuffle back and forth that ends where it is (cr_logs: a log truck 40 to 110 s going to and fro for a 3 m move);
  // the drive then goes straight in as far as it goes
  if (!found && end && end !== start) { const h0 = heur(start.x, start.z, start.h,start.bend); if (h0 - bestH < Math.max(0.6, h0 * 0.2)) { end = null; navStats.noGain = (navStats.noGain || 0) + 1; } }
  if (!end || end === start) { navStats.n++; navStats.none++; return null; }
  const moves = [];
  for (let n = end; n && n.up; n = n.up) moves.push({ d: n.d, k: n.k, x: n.x, z: n.z, h: n.h, ...(rig?{bend0:n.up.bend,bend:n.bend}:{}) });
  moves.reverse();
  // join runs of the same move into one longer move (smoother to follow)
  const out = [];
  for (const mv of moves) {
    const last = out[out.length - 1];
    if (last && Math.sign(last.d) === Math.sign(mv.d) && Math.abs(last.k - mv.k) < 1e-6) { last.d += mv.d; last.x = mv.x; last.z = mv.z; last.h = mv.h; if(rig)last.bend=mv.bend; }
    else out.push({ ...mv });
  }
  out.found = !!found; out.exp = exp;
  if(canYield && rig && through){
    // Check the chosen path only. Retain a sparse strip for each request
    // so even blockers beside a turn move beyond the trailing bogie.
    crossing=new Set();
    let n=start;
    const swept=[];
    for(const mv of out){
      const pieces=Math.ceil(Math.abs(mv.d)/.65);
      for(let j=0;j<pieces;j++){
        const [x,z,h]=advance(n.x,n.z,n.h,mv.d/pieces,mv.k,pivot,4,true);
        n=project(n,x,z,h);
        if(!n)break;
        penObs(x,z,h);
        const sh=Math.sin(h),ch=Math.cos(h);
        for(const [f,r,l] of discs)swept.push(x+sh*f+ch*l,z+ch*f-sh*l,r+.23);
      }
      if(!n)break;
    }
    if(crossing.size){out.blockers=[...crossing];out.swept=swept;}
  }
  let fl = 0, len = 0;
  for (let i = 0; i < out.length; i++) { len += Math.abs(out[i].d); if (i && Math.sign(out[i].d) !== Math.sign(out[i - 1].d)) fl++; }
  navStats.n++; navStats.flips += fl; navStats.len += len;
  if (found) navStats.found++;
  else { navStats.partial++; navStats.flipsPartial += fl; if (goalTaken) navStats.taken = (navStats.taken || 0) + 1; if (exp >= maxExp) navStats.capped = (navStats.capped || 0) + 1; navStats.lenPartial += len; navStats.gain += heur(start.x, start.z, start.h,start.bend) - bestH; }
  return out;
}

// ------------------------------------------------------------------ long routes over the ground (row 70)
// The search above is for the last few metres (lining up, backing in). A drive across the site first gets a coarse
// route over the ground itself, the way a driver reads a site before setting off: a grid of one-metre squares, each
// with a cost for this machine (tracked or wheeled, its size), searched with A* and then pulled tight into a few
// straight legs (each leg checked square by square, so pulling tight never cuts across a bad patch). The ground's
// cost comes from the world lane's terrain query (sand.ground.cost, ground.js) where there is one; otherwise:
//   ground     foreman.goes (mud, snow, soft ground and steep slopes slow wheels; tracks float and grip)
//   slope      too steep to drive at all: wheels above SLOPE_W, tracks above SLOPE_T (the hill, a pit's wall)
//   water      shallow water costs, deeper than a machine wades (WADE_W, WADE_T) is closed
//   in the way the crane's footing and the props, and machines standing still (parked, asleep, working in place),
//              grown by this machine's size; a band round them costs a little, so routes keep a sensible gap
//   work       other machines' painted work areas (a pit being dug, a pad being rolled) cost extra: drive round
// Machines on the move are left out: they will have moved on, and the local search and give-way deal with them.
// groundRoute(m, x, z) -> [{ x, z }] the legs' ends (the last is the goal), or null when the way is straight enough
// to just drive (no leg needed) or no way was found. legSteps(m, x, z, base) turns it into drive steps.
const GRID = 1, WIDE_MARGIN = 30, SLOPE_W = 0.62, SLOPE_T = 1.05, WADE_W = 0.32, WADE_T = 0.6, MIN_LEG = 6;
export const routeStats = { plans: 0, legs: 0, straight: 0, none: 0, ms: 0 };
export function groundRoute(m,gx,gz,opt={}){
  const search=groundSearch(m,gx,gz,opt);
  let result;
  do result=search.next();while(!result.done);
  return result.value;
}
function* groundSearch(m, gx, gz, opt = {}) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
  routeStats.plans++;
  let out = yield* searchGround(m, gx, gz, opt);
  // no way inside the usual box round start and goal (a long ridge, a river), on a drive that already got stuck once
  // (opt.wide: stuckTick marks the drive it backs out of): look again over a much wider box, on two-metre squares to
  // keep the work down, so the way round its end is found instead of the machine nosing along the near side of it
  // (drivecheck mixed: stuck 103 s to 16 s, on mud 226 s to 42 s). Not on a first plan: most such drives get over or
  // through on their own, and sending them all round the ridge's open end jammed them there (routecheck ridge: arrived
  // 37 to 33 of 38, bumps 0.55 to 3.7 a drive).
  // (row 80, Eddie: "the truck kept trying to go up a hill too steep") the same wider look on a first plan, but only
  // when the straight line itself runs over ground this machine cannot climb: without it the drive heads straight at
  // the face and crawls up it until the stuck watch backs it off
  if (out === null && !opt.wide && opt.margin === undefined && m.spec.steer === 'wheel' && lineHard(m, gx, gz)) opt = { ...opt, wide: true };
  if (out === null && opt.wide && opt.margin === undefined) { out = yield* searchGround(m, gx, gz, { ...opt, margin: WIDE_MARGIN, coarse: true }); if (out) routeStats.wide = (routeStats.wide || 0) + 1; }
  routeStats.ms += (typeof performance !== 'undefined' ? performance.now() : 0) - t0;
  if (out === null) routeStats.none++; else if (out.length <= 1) routeStats.straight++; else routeStats.legs += out.length - 1;
  return out && out.length > 1 ? out : null;
}
// does the straight line from m to (gx, gz) cross ground m gets nowhere on (too steep, a boulder, deep water)?
function lineHard(m, gx, gz) {
  const hard = hardGround(m), p = m.root.position;
  if (!hard) return false;
  const n = Math.ceil(Math.hypot(gx - p.x, gz - p.z) * 2);
  let run = 0;
  for (let q = 2; q < n - 1; q++) {
    // a metre of it on end: a lone steep cell is a heap's edge it drives round on its own
    if (hard(p.x + (gx - p.x) * q / n, p.z + (gz - p.z) * q / n)) { if (++run >= 2) return true; } else run = 0;
  }
  return false;
}
function* searchGround(m, gx, gz, opt) {
  let until=clock()+.48;
  const s = m.sand, p = m.root.position, F = m.fleet && m.fleet.foreman;
  const dist = Math.hypot(gx - p.x, gz - p.z);
  if (!s || dist < MIN_LEG) return [];
  // a long trip across the preserve is planned on two-metre squares (the same work as a short one on one-metre ones)
  const GR = dist > 70 || opt.coarse ? GRID * 2 : GRID;
  const wheel = m.spec.steer === 'wheel';
  // the world lane's terrain query (ground.js, row 70) knows the ground beyond the sim window too, the tracks and
  // the trees; without it (a test's bare sim) the costs below come from the sim and the foreman
  const G = s.ground && typeof s.ground.cost === 'function' ? s.ground : null, mv = G ? moverOf(m) : null;
  // row 49: a machine's own limits (m.limits, set by its kind in machine.js) win over the wheel/track defaults
  const L = m && m.limits;
  const slopeMax = L && Number.isFinite(L.climb) ? L.climb : wheel ? SLOPE_W : SLOPE_T;
  const wade = L && Number.isFinite(L.wade) ? L.wade : wheel ? WADE_W : WADE_T;
  const rad = m.radius || 1.6;
  // the grid: a box round start and goal with room to go round things, inside the ground the sim holds
  const mg = opt.margin ?? 14;
  const lim = (s.bound ?? s.size / 2) - 1.5, ox = s.far ? 0 : s.ox, oz = s.far ? 0 : s.oz;   // the preserve's bounds sit round the map's middle
  const x0 = Math.max(Math.min(p.x, gx) - mg, ox - lim), x1 = Math.min(Math.max(p.x, gx) + mg, ox + lim);
  const z0 = Math.max(Math.min(p.z, gz) - mg, oz - lim), z1 = Math.min(Math.max(p.z, gz) + mg, oz + lim);
  const W = Math.max(2, Math.ceil((x1 - x0) / GR)), H = Math.max(2, Math.ceil((z1 - z0) / GR));
  const cxOf = (i) => x0 + (i + 0.5) * GR, czOf = (j) => z0 + (j + 0.5) * GR;
  // what stands still: props (the crane's footing, rocks, toys, the preserve's trees and boulders) and machines that
  // are not driving, as discs [x, z, r]
  const all = obstacleDiscs(m), still = [];
  let k = 0;
  for (const o of m.fleet || []) {
    if (o === m || o.carrier || !o.root) continue;
    const n = feet(o).length;
    const moving = o.state === 'driving' || o.state === 'waking' || (o.steps && o.steps[0] && o.steps[0].k === 'drive');
    if (!moving) for (let q = 0; q < n; q++) still.push(all[(k + q) * 3], all[(k + q) * 3 + 1], all[(k + q) * 3 + 2]);
    k += n;
  }
  for (let q = k * 3; q < all.length; q++) still.push(all[q]);
  // only the ones that reach into the grid (the preserve has hundreds of trees and rocks)
  for (let q = still.length - 3; q >= 0; q -= 3) {
    const r = still[q + 2] + rad + 2;
    if (still[q] < x0 - r || still[q] > x1 + r || still[q + 1] < z0 - r || still[q + 1] > z1 + r) still.splice(q, 3);
  }
  const areas = [];
  for (const o of m.fleet || []) if (o !== m && o.area && !o.area.finished && o.area.contains) areas.push(o.area);
  // what stands still closes the squares it covers (grown by this machine's size) and makes those beside it dearer;
  // other machines' painted areas cost extra
  const stillCost = (v, x, z) => {
    for (let q = 0; q < still.length; q += 3) {
      const d = Math.hypot(x - still[q], z - still[q + 1]) - still[q + 2] - rad * 0.75;
      if (d < 0.2) return Infinity;
      if (d < 1.6) v += (1.6 - d) * 1.2;
    }
    for (const a of areas) if (a.contains(x, z, 0.5)) return v + 3;
    return v;
  };
  const cost = new Float32Array(W * H).fill(-1);
  const at = (i, j) => {
    const c = j * W + i;
    if (cost[c] >= 0) return cost[c];
    const x = cxOf(i), z = czOf(j);
    let v = 1;
    if (G) {
      v = G.cost(x, z, mv);
      if (v < Infinity) v = stillCost(v, x, z);
    } else if (!s.inside(x, z, 1)) v = Infinity;
    else {
      const e = GR * 0.5;
      const sl = Math.hypot(s.heightAt(x + e, z) - s.heightAt(x - e, z), s.heightAt(x, z + e) - s.heightAt(x, z - e)) / (2 * e);
      const w = s.w ? s.sample(s.w, x, z) : 0;
      if (sl > slopeMax || w > wade) v = Infinity;
      else {
        if (F) v /= Math.max(0.12, F.goes(m, x, z));
        if (w > 0.03) v += w * (wheel ? 18 : 8);
        v += sl * (wheel ? 2.5 : 1);
        v = stillCost(v, x, z);
      }
    }
    if (v < Infinity && noGoAt(m, x, z)) v = Infinity;
    cost[c] = v;
    return v;
  };
  // the search also pays for squares on other machines' recent routes (so a crew spreads over the ways round);
  // pulling the route tight does not, so in the open the legs stay few and straight
  const near = worn.filter((t) => t.m !== m && t.x1 + t.r > x0 && t.x0 - t.r < x1 && t.z1 + t.r > z0 && t.z0 - t.r < z1);
  const wc = near.length ? new Float32Array(W * H).fill(-1) : null;
  const wornAt = (i, j) => {
    const v = at(i, j);
    if (v === Infinity || !wc) return v;
    const c = j * W + i;
    if (wc[c] >= 0) return v + wc[c];
    const x = cxOf(i), z = czOf(j);
    let u = 0;
    for (const t of near) if (x > t.x0 - t.r && x < t.x1 + t.r && z > t.z0 - t.r && z < t.z1 + t.r && nearPath(t.pts, x, z, t.r) && ++u >= 3) break;
    wc[c] = u * WORN_COST;
    return v + wc[c];
  };
  const cell = (x, z) => [Math.min(W - 1, Math.max(0, Math.floor((x - x0) / GR))), Math.min(H - 1, Math.max(0, Math.floor((z - z0) / GR)))];
  const [si, sj] = cell(p.x, p.z), [ti, tj] = cell(gx, gz);
  // a straight drive that crosses nothing worse than plain ground needs no plan
  if (lineCost(at, si, sj, ti, tj, 1.3) < Infinity) return [{ x: gx, z: gz }];
  // A* (8 neighbours); the start square always opens (the machine is there), the goal square may be poor ground
  const N = W * H, g = new Float32Array(N).fill(Infinity), from = new Int32Array(N).fill(-1), shut = new Uint8Array(N);
  const open = new Heap(), S0 = sj * W + si, T = tj * W + ti;
  const hh = (i, j) => { const dx = Math.abs(i - ti), dz = Math.abs(j - tj); return (Math.max(dx, dz) + 0.414 * Math.min(dx, dz)) * GR; };
  g[S0] = 0; open.push({ c: S0, f: hh(si, sj) });
  let found = false, best = S0, bh = Infinity, n = 0;
  while (open.size && n < 8000) {
    if((n&7)===0 && clock()>=until){yield;until=clock()+.48;}
    const { c } = open.pop();
    if (shut[c]) continue;
    shut[c] = 1; n++;
    if (c === T) { found = true; break; }
    const i = c % W, j = (c - i) / W;
    const h0 = hh(i, j);
    if (h0 < bh) { bh = h0; best = c; }
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue;
      const a = i + di, b = j + dj;
      if (a < 0 || b < 0 || a >= W || b >= H) continue;
      const nc = b * W + a;
      if (shut[nc]) continue;
      let v = nc === T ? Math.min(at(a, b), 6) : wornAt(a, b);
      if (v === Infinity) continue;
      if (di && dj && (at(i + di, j) === Infinity || at(i, j + dj) === Infinity)) continue;   // no cutting a corner
      const ng = g[c] + v * GR * (di && dj ? 1.414 : 1);
      if (ng < g[nc]) { g[nc] = ng; from[nc] = c; open.push({ c: nc, f: ng + hh(a, b) }); }
    }
  }
  if (!found) {
    if (!opt.partial || best === S0) return null;
  }
  const end = found ? T : best;
  const path = [];
  for (let c = end; c >= 0; c = from[c]) path.push(c);
  path.reverse();
  // the plain ground cost along the grid path (no route-sharing cost), summed, for the pull-tight test below
  const pre = new Float32Array(path.length);
  for (let q = 1; q < path.length; q++) {
    const i = path[q] % W, j = (path[q] - i) / W, pi = path[q - 1] % W, pj = (path[q - 1] - pi) / W;
    pre[q] = pre[q - 1] + Math.min(at(i, j), 6) * GR * (i !== pi && j !== pj ? 1.414 : 1);
  }
  // pull tight: from each corner, the farthest square further on that a straight leg reaches at no more cost per
  // metre than the grid path took
  const legs = [];
  let a = 0;
  while (a < path.length - 1) {
    let b = path.length - 1;
    const ai = path[a] % W, aj = (path[a] - ai) / W;
    for (; b > a + 1; b--) {
      if((b&3)===0 && clock()>=until){yield;until=clock()+.48;}
      const bi = path[b] % W, bj = (path[b] - bi) / W;
      const pathCost = (pre[b] - pre[a]) / Math.max(GR, Math.hypot(bi - ai, bj - aj) * GR);
      if (lineCost(at, ai, aj, bi, bj, pathCost * 1.05 + 0.05) < Infinity) break;
    }
    legs.push(path[b]);
    a = b;
  }
  let pts = legs.map((c) => { const i = c % W; return { x: cxOf(i), z: czOf((c - i) / W) }; });
  if (found) pts[pts.length - 1] = { x: gx, z: gz };
  // a corner a stride or two from the last one (or from the start) is the grid's stair-step, not a turn worth a stop
  const kept = [];
  let lx = p.x, lz = p.z;
  pts.forEach((q, n) => { if (n === pts.length - 1 || Math.hypot(q.x - lx, q.z - lz) >= 2.5) { kept.push(q); lx = q.x; lz = q.z; } });
  pts = kept;
  // remember where this route runs, so the next machines sent off spread over the ways round instead of queueing in one
  const wp = [{ x: p.x, z: p.z }, ...pts];
  worn.push({ m, n: routeStats.plans, pts: wp, r: rad + 1, x0: Math.min(...wp.map((q) => q.x)), x1: Math.max(...wp.map((q) => q.x)), z0: Math.min(...wp.map((q) => q.z)), z1: Math.max(...wp.map((q) => q.z)) });
  while (worn.length && routeStats.plans - worn[0].n > WORN_PLANS) worn.shift();
  return pts;
}
// recent routes (the last WORN_PLANS plans): each one another machine is on adds WORN_COST to a square it passes near
const worn = [], WORN_PLANS = 12, WORN_COST = 0.4;
function nearPath(pts, x, z, r) {
  for (let q = 1; q < pts.length; q++) {
    const a = pts[q - 1], b = pts[q], dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / L2));
    if (Math.hypot(x - a.x - dx * t, z - a.z - dz * t) < r) return true;
  }
  return false;
}
// the worst cost per square along the straight line between two squares (Infinity when any square on it costs more
// than `cap` per metre, or is closed)
function lineCost(at, ai, aj, bi, bj, cap) {
  const n = Math.max(1, Math.ceil(Math.hypot(bi - ai, bj - aj) * 2));
  let worst = 0;
  for (let q = 0; q <= n; q++) {
    const i = Math.round(ai + (bi - ai) * q / n), j = Math.round(aj + (bj - aj) * q / n);
    if (q === 0) continue;   // the square it stands on (its own spot is open, whatever stands beside it)
    const v = at(i, j);
    if (v > cap) return Infinity;
    if (v > worst) worst = v;
  }
  return worst;
}
// the drive steps for a trip to (x, z): a step to each leg's end but the last, then the trip's own step (base, which
// keeps its own tol, face, rear and so on). One step, base alone, when the way is clear.
export function legSteps(m, x, z, base, opt) {
  return stepsFrom(groundRoute(m,x,z,opt),base);
}
function stepsFrom(r,base){
  if (!r) return [base];
  const steps = [];
  for (let q = 0; q < r.length - 1; q++) steps.push({ k: 'drive', x: r[q].x, z: r[q].z, tol: 1.3, leg: true, noRoute: true, maxT: 40 });
  steps.push(base);
  return steps;
}
// the hook for the machine's step runner (machine.js, Lane V): when a drive step starts, legsFor(m, s) gives the leg
// steps to put in front of it, or null (a short drive, one already routed, a leg itself, or a step marked noRoute).
// The legs are planned from where the machine is now, so a drive late in a plan gets a route that fits the ground then.
// Planning is spread out: a crew sent off together asks in the same frame, so once PLAN_BUDGET ms have gone on plans
// in the last BUDGET_WIN ms the rest wait (null, and the step is not marked done): call it on each tick of a drive
// step until it has planned (s.legsDone), which costs nothing after that.
const PLAN_BUDGET = 4, BUDGET_WIN = 60, spent = [];
const clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
export function legsFor(m, s) {
  if (s && (m.trailer || (m.spec?.steer==='wheel' && (m.target?.go || s.delivery))) && !s.work && !s.trip && !s.leg && !s.noRoute){s.legsDone=true;return null;}
  if (!s || s.k !== 'drive' || s.noRoute || s.leg || s.trip || s.legsDone || !m.root || !m.sand) return null;   // a trip: travel.js plans it
  const mind=m.fleet?.mind;
  if(mind?.scheduled || s.legSearch){
    const pos=m.root.position;
    if(Math.hypot(s.x-pos.x,s.z-pos.z)<MIN_LEG*2){s.legsDone=true;return null;}
    s.legSearch??=groundSearch(m,s.x,s.z,s.wide?{wide:true}:{});
    const result=mind.plan(m,s,'legSearch');
    if(!result.done)return []; // hold this step until the coarse route is ready
    s.legSearch=null;s.legsDone=true;
    return result.value?stepsFrom(result.value,s).slice(0,-1):null;
  }
  const now = clock();
  while (spent.length && now - spent[0].t > BUDGET_WIN) spent.shift();
  // row 92: a child's own move (machine.js goTo: its target is the order, p.go) plans now, ahead of the budget; the
  // crew's drives wait their turn behind it
  const kid = !!(m.target && m.target.go && m.target.order);
  if (spent.length && now-spent.at(-1).t<10 && spent.at(-1).ms>0.25) return null;
  if (!kid && spent.reduce((a, q) => a + q.ms, 0) >= PLAN_BUDGET) return null;
  s.legsDone = true;
  spent.push({ t: now, ms: 0 });
  const mark = spent[spent.length - 1];
  const p = m.root.position;
  if (Math.hypot(s.x - p.x, s.z - p.z) < MIN_LEG * 2) return null;
  const all = legSteps(m, s.x, s.z, s, s.wide ? { wide: true } : undefined);
  mark.ms = clock() - now;
  return all.length > 1 ? all.slice(0, -1) : null;
}

// Row 91 (Eddie: "moves need to be in realistic to move spots, not like a random spot where another vehicle is or some
// impassible location"): the nearest spot to a goal (x, z) where machine m can stand: on the playable ground, no tree
// or rock under it, no steeper than it climbs (moverOf), and its body (heading h, else its own) clear of every other
// machine by gap. Rings of points out to r metres, nearest first; null when nothing fits that close. For anyone handing
// a machine a drive goal (the foreman's line, a child's tapped move in vehicles.js).
//   snapGoal(m, x, z, { h, r = 4, gap = 0.3, from })  -> { x, z, moved } or null
//   (from: where the machine comes from; among spots equally near the goal the one nearer to it wins)
const _sg = {};
export function snapGoal(m, x, z, opt = {}) {
  const s = m.sand, G = s && s.ground, mv = moverOf(m), r = opt.r ?? 4, gap = opt.gap ?? 0.3;
  const h = opt.h ?? m.heading ?? 0, from = opt.from;
  const ok = (px, pz) => {
    if (s && !s.inside(px, pz, Math.max(0.6, mv.halfW))) return false;
    if (G && G.at) { G.at(px, pz, _sg); if (_sg.on === false || _sg.obstacle || _sg.slope > mv.maxSlope) return false; }
    return !(m.fleet && overlapAt(m, px, pz, h, gap) > 0.05);
  };
  if (ok(x, z)) return { x, z, moved: false };
  for (let R = 0.5; R <= r + 1e-6; R += 0.5) {
    const n = Math.max(8, Math.round(R * 8)), a0 = from ? Math.atan2(from.x - x, from.z - z) : 0;
    let best = null, bd = Infinity;
    for (let k = 0; k < n; k++) {
      const a = a0 + (k / n) * TAU, px = x + Math.sin(a) * R, pz = z + Math.cos(a) * R;
      if (!ok(px, pz)) continue;
      const d = from ? Math.hypot(px - from.x, pz - from.z) : k;
      if (d < bd) { bd = d; best = { x: px, z: pz, moved: true }; }
    }
    if (best) return best;
  }
  return null;
}
