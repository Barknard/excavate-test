// Machines that call a friend to help. Only idle machines are ever asked (nothing to do, not parked, not already
// helping), at most one helper per job, and a child's own order to a helper always wins: it lets go of the job at once.
//   dump truck sent somewhere  -> the nearest free digger (wheel loader, excavator, skid steer, backhoe) comes and fills it,
//                                 the truck hauls each load to where it was sent and comes back until the job is done
//   digger given a painted area -> a free empty dump truck comes to carry the sand away (to a low spot nearby)
//   cement mixer with an empty drum -> a free wheel loader or skid steer tops the drum up
// A helper's orders carry .help = the machine it is helping; the helper holds still before each scoop until that
// machine says readyForLoad(helper). Everything here runs a few times a second at most and costs next to nothing.
import * as THREE from 'three';
import { Region } from './region.js';
import { GROUND } from './materials.js';

export const DIGGERS = ['loader', 'excavator', 'skidsteer', 'backhoe'];
export const BUCKETERS = ['loader', 'skidsteer'];
// how much sand one helper order brings (a loader or excavator scoop, a backhoe's three bites)
export const YIELD = { loader: 28, excavator: 46, skidsteer: 15, backhoe: 40 };

const asleep = (m) => m.state === 'asleep' || m.state === 'sleeping';
export const awake = (m) => !!m && !m.parked && !asleep(m);

// free to be asked: nothing to do, not parked, not on anyone's team (the child's own pairings too: teamup.js assist),
// no work area of its own
export function isFree(m) {
  if (!m || m.anchored || m.assignedTo || m.transport?.locked || m.parked || m.parkWanted || m.helping || m.job || m.haulMate || m.area || m.assisting) return false;
  if ((m.orders && m.orders.length) || m.target || m.queued) return false;
  return asleep(m) || m.state === 'ready';
}

// the nearest free machine of one of these kinds
// diggers that load a truck where they stand are the better friends: a bucket machine has to drive every scoop over
const PREFER = { excavator: 1, backhoe: 1.2, loader: 2.2, skidsteer: 2.6 };
export function recruit(fleet, x, z, kinds, ok = null) {
  let best = null, bd = Infinity;
  for (const m of fleet) {
    if (!kinds.includes(m.kind) || !isFree(m) || (ok && !ok(m))) continue;
    const p = m.root.position, d = Math.hypot(p.x - x, p.z - z) * (PREFER[m.kind] || 1);
    if (d < bd) { bd = d; best = m; }
  }
  return best;
}

// say hello: wake it (its beacon comes on) or, if it is already running, a little rev; and the dotted link
export function greet(fleet, a, b) {
  if (asleep(b)) b.wake();
  else { b.shake = Math.max(b.shake || 0, 0.35); if (b.voice && b.voice.rev) b.voice.rev(); }
  b.idle = 0;
  if (fleet && typeof fleet.onTeam === 'function') fleet.onTeam(a, b);
  if (fleet && fleet.radio) fleet.radio.event('call', a, b);   // a calls b on the walkie-talkie (radio.js)
}

// an order for a helper (not the child's): dig at (x, z) for `partner`
export function helpOrder(m, x, z, partner) {
  const p = new THREE.Vector3(x, m.sand.heightAt(x, z), z);
  p.order = true; p.help = partner;
  m.orders.push(p);
  m.idle = 0;
  if (asleep(m)) m.wake();
  else if (m.state === 'ready') m.nextOrder();
}

// the helper stops helping: its waiting help orders go (a scoop already under way finishes)
export function letGo(m) {
  if (!m) return;
  const was = m.helping;
  m.helping = null;
  if (m.orders) for (let i = m.orders.length - 1; i >= 0; i--) if (m.orders[i].help) m.orders.splice(i, 1);
  if (was && was.job && was.job.mate === m) was.job.mate = null;
  if (was && m.fleet && m.fleet.radio) m.fleet.radio.event('bye', m, was);   // a little "see you" on the radio
}

// a dump truck of digger m's team (carrying m's sand away, or being filled by m) that is awake and not parked: one is
// on its way, or will be back. A digger with a full bucket waits for it rather than tip the load beside the dig.
export function truckComing(m) {
  if (!m.fleet) return false;
  for (const o of m.fleet) {
    if (o === m || !o.capacity || typeof o.canReceive !== 'function' || o.parked || o.parkWanted || asleep(o)) continue;
    if ((o.job && o.job.mate === m) || m.haulMate === o || m.helping === o) return true;
  }
  return false;
}

// all the painted areas of the fleet (helpers do not dig in them, haulers do not dump in them unless sent there)
export function areasOf(fleet) {
  const out = [];
  for (const m of fleet) if (m.area) out.push(m.area);
  return out;
}

// ------------------------------------------------------------------ the supply depot (row 62)
// A yard's stockpiles, one per kind of ground (the world lane places them and sets fleet.depot):
//   depot.piles [{ id, kind: a materials.js GROUND name ('sand', 'soil', 'gravel', 'clay', 'rock'...), x, z, r }], depot.amount(pile) -> sand on it now
// The fleet works it like a real supply yard: a machine that needs stuff to bring or to fill with takes it from the
// pile of that kind with enough on it, and sand dug out of a painted area goes back onto the pile of its kind when
// nobody picked a dump spot. A pile that runs low is marked (pile.low), and the foreman sends a digger to dig more
// of that kind and its trucks bring it back (foreman.js restock).
export const DEPOT_TAKE = 30;    // a pile needs at least this much on it (about one truckload) to be taken from
const DEPOT_REACH = 140;          // a pile farther than this from the work is not worth the drive
export const kindName = (mat) => (GROUND[mat] && GROUND[mat].name) || 'sand';
// a pile's ground kind (the world lane's piles give a number, with a name beside it; a name alone works too)
export function pileKind(P) {
  if (typeof P.kind === 'number') return P.kind;
  const n = P.kind || P.name;
  const k = GROUND.findIndex((g) => g.name === n);
  return k >= 0 ? k : 0;
}
// enough on a pile to take from, and when a restocked pile is full again: by its share of what it was laid with
// where the depot says (depot.full), else by truckloads
export function pileHasEnough(D, P, a = D.amount(P)) {
  const f = D.full ? D.full(P) : 0;
  return f > 0 ? a >= f * 0.15 : a >= DEPOT_TAKE;
}
export function pileStocked(D, P, a = D.amount(P)) {
  const f = D.full ? D.full(P) : 0;
  return f > 0 ? a >= f * 0.6 : a >= DEPOT_TAKE * 4;
}
export function depotOf(fleet) {
  const D = fleet && fleet.depot;
  return D && D.piles && D.piles.length && typeof D.amount === 'function' ? D : null;
}
const usable = (sand, P, x, z, reach = DEPOT_REACH) => (sand.bound != null || sand.inside(P.x, P.z, 2)) && Math.hypot(P.x - x, P.z - z) < reach;
// the pile a load of ground kind mat goes onto: that kind's pile, or none (a kind the depot does not keep stays put)
export function depotPileFor(fleet, sand, mat, x, z) {
  const D = depotOf(fleet);
  if (!D) return null;
  let best = null, bd = Infinity;
  for (const P of D.piles) {
    if (pileKind(P) !== mat || !usable(sand, P, x, z)) continue;
    const d = Math.hypot(P.x - x, P.z - z);
    if (d < bd) { bd = d; best = P; }
  }
  return best;
}
// the kind of ground most of a painted area is (what a digger there brings up)
export function areaKind(sand, area) {
  const n = new Array(GROUND.length).fill(0);
  let k = 0;
  for (const c of area.list) { if ((k++ & 3) !== 0) continue; const m = sand.mat[c]; if (m < n.length) n[m]++; }
  let best = 0;
  for (let i = 1; i < n.length; i++) if (n[i] > n[best]) best = i;
  return best;
}
// three spots on a pile's near side, where a truck tips its load (the pile grows outward from there)
function pileSpots(sand, P, fx, fz) {
  if(P.dx!=null){fx=P.x+P.dx;fz=P.z+P.dz;}
  let ux = fx - P.x, uz = fz - P.z; const d = Math.hypot(ux, uz) || 1; ux /= d; uz /= d;
  const ox = sand.bound != null ? 0 : (sand.ox || 0), oz = sand.bound != null ? 0 : (sand.oz || 0);
  const r = Math.max(1.2, P.r * 0.5), lim = (sand.bound ?? sand.size / 2) - 2.5;
  const c = { x: P.x + ux * r, z: P.z + uz * r };
  return [0, 1.12, -1.12].map((o) => ({ x: Math.max(ox - lim, Math.min(ox + lim, c.x - uz * o)), z: Math.max(oz - lim, Math.min(oz + lim, c.z + ux * o)), cells: null, depot: P }));
}
// where sand dug from (x, z), of kind mat, is tipped when nobody picked a spot: its pile at the depot, or null
export function depotDump(fleet, sand, mat, x, z) {
  const P = depotPileFor(fleet, sand, mat, x, z);
  return P ? pileSpots(sand, P, x, z) : null;
}
// where to take stuff from for work at (x, z): the pile of kind mat (any kind when mat < 0, sand first) with enough
// on it. A pile of the wanted kind that is too low is marked so the foreman restocks it, and the next pile serves.
export function depotTake(fleet, sand, x, z, mat = -1, keep = [], shun = null, reach = DEPOT_REACH) {
  const D = depotOf(fleet);
  if (!D) return null;
  const want = mat >= 0 ? mat : -1;
  let best = null, bs = Infinity;
  for (const P of D.piles) {
    const k = pileKind(P);
    if (!usable(sand, P, x, z, reach) || (want >= 0 && k !== want)) continue;
    if (!pileHasEnough(D, P)) { P.low = true; continue; }
    const sc = Math.hypot(P.x - x, P.z - z) + (want < 0 && k !== 0 ? 25 : 0);
    if (sc < bs) { bs = sc; best = P; }
  }
  if (!best) return null;
  // the pile's face on the side toward the work, near the toe (a heap's top is out of a small digger's reach, and
  // a real crew loads from the face)
  let ux = x - best.x, uz = z - best.z; const dl = Math.hypot(ux, uz) || 1; ux /= dl; uz /= dl;
  if(best.dx!=null){ux=best.dx;uz=best.dz;}
  const fx = best.x + ux * best.r * 0.55, fz = best.z + uz * best.r * 0.55;
  const s = spotNear(sand, fleet, fx, fz, { r0: 0, r1: 1.2, step: 0.4, avoid: [], keep, shun, stock:best })
    || spotNear(sand, fleet, best.x, best.z, { r0: 0, r1: Math.max(1, best.r * 0.8), step: 0.6, avoid: [], keep, shun, stock:best });
  if (s) s.depot = best;
  return s;
}

// a good place to dig for sand: the highest ground in a ring round (cx, cz), clear of painted areas and other machines.
// With a supply depot in reach, a fresh search (not one round a spot already being dug, not one for a low spot) takes
// from a depot pile instead (opt.reach: how far it may be; a bucket machine carrying each scoop wants it close)
export function sourceSpot(sand, fleet, cx, cz, opt = {}) {
  if (!opt.from && !opt.lowest && depotOf(fleet)) {
    const s = depotTake(fleet, sand, cx, cz, opt.mat ?? -1, opt.keep || [], null, opt.reach ?? DEPOT_REACH);   // a pile is dug from the top again and again
    if (s) return s;
  }
  return spotNear(sand, fleet, cx, cz, opt);
}
function spotNear(sand, fleet, cx, cz, { r0 = 0, r1 = 8, step = 1, avoid = [], keep = [], from = null, lowest = false, shun = null, stock = null } = {}) {
  let best = null, bs = -Infinity;
  const ox = sand.bound != null ? 0 : (sand.ox || 0), oz = sand.bound != null ? 0 : (sand.oz || 0);
  const lim = (sand.bound ?? sand.size / 2) - 3;
  for (let dz = -r1; dz <= r1; dz += step) for (let dx = -r1; dx <= r1; dx += step) {
    const d = Math.hypot(dx, dz);
    if (d < r0 || d > r1) continue;
    const x = cx + dx, z = cz + dz;
    if(stock && (sand.materialAt(x,z)!==pileKind(stock) || (stock.dx!=null &&
      (x-stock.x)*stock.dx+(z-stock.z)*stock.dz<0)))continue;
    if (Math.abs(x - ox) > lim || Math.abs(z - oz) > lim) continue;
    let bad = false;
    for (const a of avoid) if (a.contains(x, z, 1.8)) { bad = true; break; }
    if (bad) continue;
    if (shun) for (const q of shun) if (Math.hypot(q.x - x, q.z - z) < 3) { bad = true; break; }
    if (bad) continue;
    for (const m of fleet) {
      if (keep.includes(m)) continue;
      const p = m.root.position;
      if (Math.hypot(p.x - x, p.z - z) < (m.radius || 1.8) + 1.4) { bad = true; break; }
    }
    if (bad) continue;
    // (row 109) a low spot to tip loads on is never the ground left to dig in (the clay hollow, the soaked low spot,
    // the gravel rise): trucks filled the clay hollow with sand (sim.js keepOff)
    if (lowest && keptOff(sand, x, z, 2)) continue;
    const h = sand.heightAt(x, z);
    let s = lowest ? -h : h;
    s -= (from ? Math.hypot(x - from.x, z - from.z) : d) * 0.03;
    if (s > bs) { bs = s; best = { x, z }; }
  }
  return best;
}

// (row 109) the starting ground's patches kept for digging in (sim.js keepOff, on worlds that have them), r m round
export function keptOff(sand, x, z, r) { return !!(sand && typeof sand.keepOff === 'function' && sand.keepOff(x, z, r)); }

// where a truck that carries sand away from a painted area should tip it: low ground a little way off
export function haulAwaySpots(sand, fleet, area) {
  const I = area.info();
  const dep = depotDump(fleet, sand, areaKind(sand, area), I.cx, I.cz);   // the depot pile of its kind, if there is one
  if (dep) return dep;
  const rad = Math.max(I.amax - I.amin, I.bmax - I.bmin) / 2;
  const s = sourceSpot(sand, fleet, I.cx, I.cz, { r0: rad + 5, r1: rad + 10, step: 1.5, avoid: areasOf(fleet), lowest: true });
  if (!s) return [];
  // three spots side by side so the loads spread instead of towering
  let ux = s.x - I.cx, uz = s.z - I.cz; const d = Math.hypot(ux, uz) || 1; ux /= d; uz /= d;
  const ox = sand.bound != null ? 0 : (sand.ox || 0), oz = sand.bound != null ? 0 : (sand.oz || 0);
  const lim = (sand.bound ?? sand.size / 2) - 2.5;
  return [0, 1.12, -1.12].map((o) => ({ x: Math.max(ox - lim, Math.min(ox + lim, s.x - uz * o)), z: Math.max(oz - lim, Math.min(oz + lim, s.z + ux * o)) }));
}

// keeps the fleet's painted areas honest: an area whose machine has nothing left to do there fades away
export function tickAreas(fleet) {
  for (const m of fleet) {
    const a = m.area;
    if (!a) continue;
    let busy = !!(m.target && m.target.area) || !!(m.job && m.job.area === a);
    if (!busy && m.orders) for (const o of m.orders) if (o.area) { busy = true; break; }
    if (!busy) {
      // a patch two machines share (teamup.js assist) stays on show while the other one still works it
      const other = fleet.some((o) => o !== m && o.area === a && ((o.target && o.target.area) || (o.orders && o.orders.some((q) => q.area))));
      if (!other) a.finishAll();
      m.area = null; if (m.keepClear === a) m.keepClear = null;
    }
  }
}

// the cells of a new stroke that still need work: not painted yet, or painted and already worked
export function freshPart(stroke, area) {
  const r = new Region(stroke.size, stroke.ox, stroke.oz);
  // (row 41) cells painted again over cells still waiting, to a higher level (deeper or higher), are planned again at
  // the new level; with no levels (region.js without row 41) every cell is level 1 and this is the old rule
  const lv = typeof stroke.level === 'function' && typeof r.setLevel === 'function';
  for (const c of stroke.list) {
    const k = area.mapCell(stroke, c);
    if (k < 0 || !area.on[k] || area.want[k] < 0.5 || (lv && stroke.level(c) > area.level(k))) { r.add(c); if (lv) r.setLevel(c, stroke.level(c)); }
  }
  r.version++;
  return r;
}
