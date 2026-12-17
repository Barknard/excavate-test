// Teams and unload points. Machines that work together (team.js, the foreman's haul crews, the feller and its log
// truck) are shown as one team: a soft ring in the team's own colour under every machine of it. A team's loads go to
// its unload point: a flag on a round pad with a tiny picture of the load on it (three little logs, or a sand heap),
// planted by the child (the job ring's flag button, jobring.js) or, while a team works without one, shown at the spot
// the team picked by itself so the child can see where things go. The flag's colour is its team's colour.
//
// Logs laid at an unload point make a neat deck, as at a real landing: side by side, all pointing the same way, the
// line growing one truck load at a time (pileSlots). Sand is tipped on three spots side by side (sandSpots).
//
// API
//   setDrop(m, x, z, { from }) -> the flag, or null when it took the flag away (a tap on m's own flag)
//                                 m.dropAt = { x, z, ux, uz, ax, az, kind: 'logs' | 'sand', v } (u: the way the loads
//                                 come in, from the work; a: across it, the way the logs lie, the hauler parking on
//                                 the -a side of the deck and driving along it). from: where the work is ({ x, z })
//                                 The flag stands where the child tapped; x, z is the load spot just beside it.
//   flagSpot(f) -> { x, z }       where flag f itself stands      aimDrop(f, fx, fz) turns its deck to loads from fx, fz
//   clearDrop(m)                  takes m's flag away
//   dropFor(...ms) -> the first planted flag of these machines, or null
//   showAuto(m, spot) / hideAuto(m) a flag that shows the spot a team picked by itself (m.autoDrop; never used as a
//                                 planted flag)
//   pileSlots(toys, pile, n) -> [{ x, z, yaw }] the next n free places on a log deck at pile { x, z, ax, az }
//   sandSpots(pile, sand) -> three tip spots side by side, for a dump truck's zone
//   teamsOf(fleet) -> [{ key, members: Set }]   who works with whom right now
//
// The unload spot of a work task (a digger's painted dig, with or without trucks): where its loads go. The child may
// set it (the job ring's Drop spot, or setUnloadSpot); if not, the team picks one itself the first time it needs one
// (the foreman for a digger's crew, autoUnload for the rest: flat, dry, open ground a little way off the dig, out of the
// swing and the trucks' way, not on another job) and keeps it for every load after, until the child sets another (or
// it can no longer be used: off the sand, under water, inside the dig, far from the work). Kept on the digger:
// m.dropAt (set by the child) or m.autoDrop with keep (picked by the team).
//   setUnloadSpot(m, x, z, { flag }) -> the spot record (m.dropAt): the loads go at (x, z) and its flag stands just past
//                                 it (flag: true, x, z is where the flag stands, the loads just beside, as the ring's
//                                 Drop spot does). x null: the child's spot is taken away (the team's own, if any, again).
//                                 A truck carrying a digger's sand sets its digger's spot (it is the task's spot).
//   unloadSpotOf(m) -> { x, z, auto, flag: { x, z }, spots: [{ x, z }] } or null: the spot m's loads go to now
//   autoUnload(m) -> the spot record the team picked for m's task (picked now if it has none that still works)
//   new Teams({ sand, fleet }) .group (add to the scene)  .update(dt) -> true while a flag pops up or a ring appears
//
// Assist: the child teams two machines up. With a machine picked, a right click (a long press on a touch screen) on
// another machine makes that one help the picked one on its job (input.js calls assist; the task wizard, jobring.js,
// calls it too). What helping means depends on the pair (assistKind):
//   haul   digger (excavator, backhoe, loader, skid steer) + dump truck: the truck carries the digger's sand away, every
//          load to the task's unload spot (unloadSpotOf: the child's flag, else the spot the team picked, away from the
//          dig); the digger holds a full bucket for it rather than tip beside the dig (team.js truckComing)
//   fill   dump truck + digger: the digger fills the truck (its loads go where the truck was sent; a truck with nowhere
//          to go gets one load to low ground close by)
//   logs   feller buncher + log truck: the truck hauls the feller's logs (feller.js teamUp)
//   drum   cement mixer + wheel loader or skid steer: tops the drum up
//   share  two of a kind (two bulldozers, two excavators...): the helper takes the far half of the painted patch's
//          passes or spots (in stroke order, so they work apart)
//   after  a finishing machine (bulldozer, grader, roller, water truck, snowplow) behind another kind's painted job:
//          it works the same patch with its own job (the roller rolls the graded strip, the water truck wets it)
//   A dump truck carrying a digger's sand, given a second dump truck: that one joins the digger's crew (haul).
// The pairing stays (helper.assisting = the lead, helper.assistKind): a lead with no job yet has its helper come over
// and wait beside it, and the helper joins in as soon as the lead is given a patch, every time, until the child gives
// the helper an order of its own (a move, a patch, a job), parks either one, or teams them the other way round.
//   assist(lead, helper) -> true when the pair works together (false: those two can't help each other: a soft "no")
//   assistKind(lead, helper) -> 'haul' | 'fill' | 'logs' | 'drum' | 'share' | 'after' | null
//   partnersFor(lead, fleet) -> the machines that could help lead, nearest first (the wizard's picture choices)
//   autoTeam(lead) -> the helpers picked for it: free machines of the kinds that suit its job, nearest first
//   unassist(helper)            ends a pairing      tickAssist(fleet) keeps the pairings going (Teams.look, 5 a second)
// Cost: a look at the fleet five times a second (a handful of machines); rings and flags are a few small meshes.
import * as THREE from 'three';
import { toon } from './toon.js';
import { DIGGERS, BUCKETERS, letGo, greet, recruit, sourceSpot, areasOf, keptOff } from './team.js';
import { logOrder } from './orderlog.js';   // (row 47) the order log
// the order log's words for each way of helping (assistKind)
const ASSIST_WORDS = { haul: 'carries its sand', fill: 'fills it', logs: 'hauls its logs', drum: 'fills its drum', share: 'shares its job', after: 'works after it' };

const KIND_OF = { feller: 'logs', logtruck: 'logs', excavator: 'sand', backhoe: 'sand', dumptruck: 'sand', loader: 'sand', skidsteer: 'sand' };
// team colours: none of them the paint's orange or the machines' yellow
const COLORS = [0x3f8fc4, 0x8e5cc8, 0x22a39a, 0xe0559b, 0x4f9a35, 0x6d6ad8];
const FLAG_S = 1.5;                // flag size: big enough to spot from the usual camera height
const LOG_GAP = 0.42;              // between logs lying side by side on a deck
const LOAD_N = 5;                  // one truck load (vehicles.js LT_SLOTS)
const GROUPS = [0, 1, -1, 2, -2, 3, -3, 4, -4];   // where each load goes along the line, from the flag out
let flagV = 0;

export function setDrop(m, x, z, { from = null } = {}) {
  const old = m.dropAt;
  if (old) {   // a tap on its own flag (or on its deck): away
    const S = flagSpot(old);
    if (Math.hypot(S.x - x, S.z - z) < 1.8 || Math.hypot(old.x - x, old.z - z) < 1.6) { clearDrop(m); return null; }
  }
  const f = from || (m.area && m.area.info ? (() => { const I = m.area.info(); return { x: I.cx, z: I.cz }; })() : m.root.position);
  const kind = KIND_OF[m.kind] || 'sand';
  m.dropAt = { ...besideFlag(pileAxes(x, z, f.x, f.z, m.heading || 0), kind), kind, v: ++flagV, t: 0 };
  return m.dropAt;
}
// the flag stands where the child tapped; the loads go just beside it (flagSpot is the way back)
function besideFlag(A, kind) {
  const S = flagSpot({ ...A, kind });
  return { ...A, x: 2 * A.x - S.x, z: 2 * A.z - S.z };
}
// turn a flag's deck to face loads coming from (fx, fz), the flag itself staying where it stands
export function aimDrop(f, fx, fz) {
  const S = flagSpot(f);
  Object.assign(f, besideFlag(pileAxes(S.x, S.z, fx, fz), f.kind));
}
// a deck at (x, z) for loads coming from (fx, fz): the line of logs runs along the way in (u), each log lying across
// it (a), so a truck drives in along the line and lays its load beside it without turning by the logs
export function pileAxes(x, z, fx, fz, heading = 0) {
  let ux = x - fx, uz = z - fz;
  const d = Math.hypot(ux, uz);
  if (d < 0.5) { ux = Math.sin(heading); uz = Math.cos(heading); } else { ux /= d; uz /= d; }
  return { x, z, ux, uz, ax: -uz, az: ux };
}
// where the flag itself stands: beside the log deck (the side away from the truck), or just past the sand heaps,
// so the loads never land on it
export function flagSpot(f) {
  if (f.kind === 'logs') return { x: f.x + (f.ax ?? 1) * 2.1, z: f.z + (f.az ?? 0) * 2.1 };
  return { x: f.x + (f.ux ?? 0) * 3.2, z: f.z + (f.uz ?? 1) * 3.2 };
}
export function clearDrop(m) { if (m && m.dropAt) m.dropAt = null; }
// the first planted flag of these machines; else the first unload spot a digger's team picked and kept (sand only)
export function dropFor(...ms) {
  for (const m of ms) if (m && m.dropAt) return m.dropAt;
  for (const m of ms) if (m && m.autoDrop && m.autoDrop.keep && keepable(m, m.autoDrop)) return m.autoDrop;
  return null;
}
// a spot the team picked earlier still works: on the sand, dry, not inside the dig, not far from the work (a new dig
// painted far away gets a spot of its own); one that doesn't is forgotten
function keepable(m, f) {
  const s = m.sand, A = m.area;
  let ok = !s || (s.inside(f.x, f.z, 1.5) && s.sample(s.w, f.x, f.z) <= 0.05);
  if (ok && A && A.info && !A.finished) {
    const I = A.info(), rad = Math.max(I.amax - I.amin, I.bmax - I.bmin) / 2;
    ok = !A.contains(f.x, f.z, 1.2) && Math.hypot(I.cx - f.x, I.cz - f.z) < rad + 14;
  }
  if (!ok) m.autoDrop = null;
  return ok;
}
// the spot a team picked by itself shows as its flag; a digger's sand spot is kept for its loads from now on (keep)
export function showAuto(m, s) {
  if (!m || !s) return;
  const a = m.autoDrop, kind = KIND_OF[m.kind] || 'logs';
  if (a && Math.hypot(a.x - s.x, a.z - s.z) < 0.5) return;
  m.autoDrop = { x: s.x, z: s.z, ux: s.ux ?? 0, uz: s.uz ?? 1, ax: s.ax ?? 1, az: s.az ?? 0, kind, v: ++flagV, auto: true, t: 0, keep: kind === 'sand' && m.kind !== 'dumptruck' };
}
// the work is over: the flag goes (a kept sand spot stays for the next loads, shown again when the work starts)
export function hideAuto(m) { if (m && !(m.autoDrop && m.autoDrop.keep)) m.autoDrop = null; }

// ------------------------------------------------------------------ the unload spot of a work task (see the top)
// the digger whose task it is: a truck carrying a digger's sand works for that digger's task
function taskOf(m) { return m && m.job && m.job.kind === 'away' && m.job.mate ? m.job.mate : m; }
export function setUnloadSpot(m, x, z, { flag = false } = {}) {
  const lead = taskOf(m);
  if (!lead) return null;
  if (x === null || x === undefined) { clearDrop(lead); refreshTrucks(lead); return null; }
  const f = workOf(lead), kind = KIND_OF[lead.kind] || 'sand';
  const A = pileAxes(x, z, f.x, f.z, lead.heading || 0);
  lead.dropAt = { ...(flag ? besideFlag(A, kind) : A), kind, v: ++flagV, t: 0 };
  refreshTrucks(lead);
  return lead.dropAt;
}
export function unloadSpotOf(m) {
  const lead = taskOf(m);
  if (!lead) return null;
  const F = dropFor(lead, m);
  if (F) return { x: F.x, z: F.z, auto: !!F.auto, flag: flagSpot(F), spots: sandSpots(F, lead.sand) };
  const Z = m.dumpZone;
  if (Z && Z.length) return { x: Z[0].x, z: Z[0].z, auto: false, flag: null, spots: Z.map((q) => ({ x: q.x, z: q.z })) };
  return null;
}
// the trucks carrying this digger's sand take their loads to its spot from now on
function refreshTrucks(lead) {
  if (!lead.fleet) return;
  const F = dropFor(lead);
  for (const t of lead.fleet) {
    if (t === lead || !t.job || t.job.kind !== 'away' || t.job.mate !== lead || t.job.build) continue;
    if (F) { t.dumpZone = sandSpots(F, lead.sand); t.dumpNext = 0; }
  }
}
// where a machine's work is (its painted area's middle, else where it stands), for the way its loads come in
function workOf(m) {
  const A = m.area;
  if (A && A.info) { const I = A.info(); return { x: I.cx, z: I.cz }; }
  return m.root ? m.root.position : { x: 0, z: 0 };
}
// The team picks a spot for its task's loads by itself (none set by the child, none kept that still works): flat, dry,
// open ground a sensible way off the dig (out of a digger's swing, clear of other painted jobs and of machines), lower
// ground a little better (a heap there grows the ground less), on the side the machine stands. Kept from then on.
export function autoUnload(m) {
  const F = dropFor(m);
  if (F) return F;
  const s = m.sand, A = m.area;
  if (!s || !A || !A.info) return null;
  const I = A.info(), rad = Math.max(I.amax - I.amin, I.bmax - I.bmin) / 2;
  const avoid = [];
  for (const o of m.fleet || []) if (o.area && o.area !== A) avoid.push(o.area);
  const lim = (s.bound ?? s.size / 2) - 3, p = m.root.position;
  let best = null, bs = -Infinity;
  for (let r = rad + 5; r <= rad + 9.5; r += 1.5) for (let a = 0; a < 20; a++) {
    const x = I.cx + Math.cos(a / 20 * Math.PI * 2) * r, z = I.cz + Math.sin(a / 20 * Math.PI * 2) * r;
    if (Math.abs(x - (s.ox || 0)) > lim || Math.abs(z - (s.oz || 0)) > lim || !s.inside(x, z, 2.5)) continue;
    if (A.contains(x, z, 2.5)) continue;
    if (keptOff(s, x, z, 2)) continue;   // (row 109) never on the ground kept for digging in (the clay hollow and the rest)
    let bad = false, wet = 0, hs = 0, h2 = 0, n = 0;
    for (const ar of avoid) if (ar.contains(x, z, 2.5)) { bad = true; break; }
    if (bad) continue;
    for (const o of m.fleet || []) if (o !== m && o.root && !(o.job && o.job.mate === m) && Math.hypot(o.root.position.x - x, o.root.position.z - z) < (o.radius || 2) + 2) { bad = true; break; }
    if (bad) continue;
    // how flat and dry: the heights round it (a 2.4 m patch) and any water on it
    for (let dz = -1.2; dz <= 1.2; dz += 0.6) for (let dx = -1.2; dx <= 1.2; dx += 0.6) { const h = s.heightAt(x + dx, z + dz); hs += h; h2 += h * h; n++; wet = Math.max(wet, s.sample(s.w, x + dx, z + dz)); }
    if (wet > 0.03) continue;
    const mean = hs / n, rough = Math.sqrt(Math.max(0, h2 / n - mean * mean));
    const sc = -rough * 6 - mean * 0.4 - r * 0.05 - Math.hypot(x - p.x, z - p.z) * 0.04;
    if (sc > bs) { bs = sc; best = { x, z }; }
  }
  if (!best) return null;
  showAuto(m, pileAxes(best.x, best.z, I.cx, I.cz));
  if (m.autoDrop) m.autoDrop.keep = true;
  return m.autoDrop;
}

// the next n free places on a log deck: groups of a load each along the line (across a), the first at the flag
export function pileSlots(toys, pile, n) {
  const bx = -pile.az, bz = pile.ax, yaw = Math.atan2(-pile.az, pile.ax);   // a log's length runs along its own x
  const all = [];
  for (const g of GROUPS) {
    const free = [];
    for (let j = 0; j < LOAD_N; j++) {
      const o = (g * LOAD_N + j - (LOAD_N - 1) / 2) * LOG_GAP;
      const x = pile.x + bx * o, z = pile.z + bz * o;
      let used = false;
      for (const t of toys) if ((t.st === 'out' || t.st === 'held') && Math.abs(t.x - x) < 0.3 && Math.abs(t.z - z) < 0.3) { used = true; break; }
      if (!used) free.push({ x, z, yaw });
    }
    if (free.length >= n) return free.slice(0, n);   // one load stays together where it can
    all.push(...free);
  }
  return all.slice(0, n);
}
// three tip spots side by side across the way the loads come in (the ones in the sand window, if any are)
export function sandSpots(pile, sand) {
  const bx = pile.ax, bz = pile.az;   // side by side across the way the trucks come in
  const S = [0, 2.4, -2.4].map((o) => ({ x: pile.x + bx * o, z: pile.z + bz * o, cells: null }));
  const In = sand && sand.inside ? S.filter((s) => sand.inside(s.x, s.z, 1.5)) : S;
  return In.length ? In : S;
}

// who works with whom: the feller and its log truck, a digger and the trucks of its crew, a truck and the digger
// filling it, any helper and the machine it helps
export function teamsOf(fleet) {
  const up = new Map();
  const find = (m) => { while (up.get(m) !== m) m = up.get(m); return m; };
  const link = (a, b) => {
    if (!a || !b || a === b || !fleet.includes(a) || !fleet.includes(b)) return;
    if (!up.has(a)) up.set(a, a);
    if (!up.has(b)) up.set(b, b);
    const ra = find(a), rb = find(b);
    if (ra !== rb) up.set(rb, ra);
  };
  const lead = new Map();
  for (const m of fleet) {
    if (m.parked) continue;
    if (m.haul && m.haul.truck && (m.haul.truck.helping === m || m.haul.leg)) { link(m, m.haul.truck); lead.set(m, 3); }
    if (m.job && m.job.mate && !m.job.mate.parked) { link(m.job.mate, m); lead.set(m.job.kind === 'away' ? m.job.mate : m, 2); }
    if (m.helping && !m.helping.parked) link(m.helping, m);
    if (m.haulMate && !m.haulMate.parked) { link(m, m.haulMate); lead.set(m, 2); }
    if (m.assisting && !m.assisting.parked) { link(m.assisting, m); lead.set(m.assisting, Math.max(lead.get(m.assisting) || 0, 2)); }   // the child's own pairing
  }
  const groups = new Map();
  for (const m of up.keys()) {
    const r = find(m);
    if (!groups.has(r)) groups.set(r, new Set());
    groups.get(r).add(m);
  }
  const out = [];
  for (const members of groups.values()) {
    if (members.size < 2) continue;
    // the team's key: a machine with a planted flag (so the rings match the flag), else the one that leads it
    let key = null;
    for (const m of members) if (m.dropAt) { key = m; break; }
    if (!key) { let bl = -1; for (const m of members) { const l = lead.get(m) || 0; if (l > bl) { bl = l; key = m; } } }
    out.push({ key, members });
  }
  return out;
}

// ------------------------------------------------------------------ assist: the child teams two machines up (see the top)
// the finishing machines: they go over another machine's patch after it with their own job
const PASSERS = ['bulldozer', 'grader', 'roller', 'watertruck', 'snowplow'];
// machines whose painted patch is not ground worked in passes or spots (a dump zone, logs to fetch, a pour, a deck)
const NO_SHARE = ['dumptruck', 'logtruck', 'flatbed', 'feller', 'mixer', 'crane'];
// the kinds that suit each lead's job, in the order the wizard offers them
export const SUITS = { excavator: ['dumptruck'], backhoe: ['dumptruck'], loader: ['dumptruck'], skidsteer: ['dumptruck'], feller: ['logtruck'],
  mixer: ['loader', 'skidsteer'], dumptruck: ['excavator', 'backhoe', 'loader', 'skidsteer'] };

export function assistKind(lead, h) {
  if (!lead || !h || lead === h || lead.kind === 'crane' || h.kind === 'crane') return null;
  if (DIGGERS.includes(lead.kind) && h.kind === 'dumptruck') return 'haul';
  if (lead.kind === 'dumptruck' && DIGGERS.includes(h.kind)) return 'fill';
  if (lead.kind === 'feller' && h.kind === 'logtruck') return 'logs';
  if (lead.kind === 'mixer' && BUCKETERS.includes(h.kind)) return 'drum';
  if (lead.kind === h.kind && !NO_SHARE.includes(lead.kind)) return 'share';
  if (PASSERS.includes(h.kind) && !NO_SHARE.includes(lead.kind)) return 'after';
  return null;
}
// a dump truck carrying a digger's sand stands for that digger (a second truck joins the crew)
function leadOf(lead, h) {
  if (lead && h && lead.kind === 'dumptruck' && h.kind === 'dumptruck' && lead.job && lead.job.kind === 'away' && lead.job.mate) return lead.job.mate;
  return lead;
}

export function assist(lead, h) {
  const L = leadOf(lead, h), k = assistKind(L, h);
  if (!k || !L || L.parked || h.parked) return false;
  if (L.assisting === h) unassist(L);              // teamed the other way round before: now this way
  if (h.assisting && h.assisting !== L) unassist(h);
  // the helper leaves what it was doing for its own sake (the child's newest wish wins); a truck already carrying
  // this digger's sand just keeps on
  // (a truck the digger was filling, its bring job, is not carrying the digger's sand: teamed the other way round, that
  // job ends, even while its bed is still coming down after the last load, or the old job would end the new pairing)
  const same = (h.job && h.job.mate === L && (k !== 'haul' || h.job.kind === 'away')) || h.helping === L;
  if (!same) {
    if (h.helping) letGo(h);
    if (h.job && h.endJob) h.endJob();
    if (h.target && !h.target.assist && h.stopNow) h.stopNow(); else if (h.cancelOrders) h.cancelOrders();
  }
  h.assisting = L; h.assistKind = k; h.assistArea = null;
  if (h.state === 'asleep' || h.state === 'sleeping') h.wake();
  greet(L.fleet, L, h);   // wakes it, the dotted line, and "come and help?" on the walkie-talkie
  logOrder(h, ASSIST_WORDS[k] || 'helps', { to: L });   // (row 47) the grown-up's order log
  if (k === 'fill') fillTruck(L, h, true);
  tickOne(h);
  // nothing for it to do yet (the lead has no job, or the job needs the lead to start first): it comes over and waits
  const idle = !h.target && !h.orders.length && !(h.job && h.job.mate === L) && h.helping !== L;
  if (idle) standBy(L, h);
  return true;
}
export function unassist(h) {
  if (!h || !h.assisting) return;
  const L = h.assisting;
  h.assisting = null; h.assistKind = null; h.assistArea = null;
  if (L.haulMate === h && !(h.job && h.job.mate === L)) L.haulMate = null;
  for (let i = h.orders.length - 1; i >= 0; i--) if (h.orders[i].assist) h.orders.splice(i, 1);
}

// the machines that could help lead (each one only once: a truck already on a crew counts), nearest first
export function partnersFor(lead, fleet = lead.fleet) {
  const p = lead.root.position;
  return fleet.filter((h) => h !== lead && !h.parked && assistKind(leadOf(lead, h), h))
    .sort((a, b) => Math.hypot(a.root.position.x - p.x, a.root.position.z - p.z) - Math.hypot(b.root.position.x - p.x, b.root.position.z - p.z));
}
// The team picks its own helpers (the wizard's magic wand): one free machine of the kinds that suit the lead's job
// (a dump truck for a digger, a log truck for the feller, a loader for the mixer, a digger for a dump truck); for a
// machine with no natural partner, a free one of its own kind. Already teamed helpers count.
export function autoTeam(lead) {
  const fleet = lead.fleet, have = fleet.filter((h) => h.assisting === lead);
  if (have.length) return have;
  const p = lead.root.position, kinds = SUITS[lead.kind] || (NO_SHARE.includes(lead.kind) ? [] : [lead.kind]);
  const h = kinds.length ? recruit(fleet, p.x, p.z, kinds, (m) => m !== lead && !m.assisting) : null;
  return h && assist(lead, h) ? [h] : [];
}

// a dump truck with a digger to fill it: its bring job (where the child sent it); a truck with no job gets one load
// carried to low ground close by. now: the child's own pairing (a truck with no job gets that one load)
function fillTruck(L, h, now) {
  let j = L.job;
  if (j && j.kind !== 'bring') return false;
  if (!j) {
    if (!now || !L.bring) return false;
    const p = L.root.position;
    const s = sourceSpot(L.sand, L.fleet, p.x, p.z, { r0: 6, r1: 11, step: 1.5, avoid: areasOf(L.fleet), lowest: true, keep: [L, h] });
    if (!s) return false;
    L.bring(sandSpots(pileAxes(s.x, s.z, p.x, p.z), L.sand).map((q) => ({ x: q.x, z: q.z, cells: null })), 1);
    j = L.job;
    if (!j) return false;
  }
  if (j.mate === h && h.helping === L) return true;
  if (j.mate && j.mate !== h && j.mate.helping === L) letGo(j.mate);
  j.mate = h; j.everMate = true; j.src = null; L.helpTries = 0;
  h.helping = L;
  return true;
}
// stand beside the lead (the side the helper comes from), out of its way, as a move marked as the team's own
function standBy(L, h) {
  const p = L.root.position, q = h.root.position;
  let ux = q.x - p.x, uz = q.z - p.z;
  const d = Math.hypot(ux, uz);
  if (d < 0.5) { ux = 1; uz = 0; } else { ux /= d; uz /= d; }
  const r = (L.radius || 2) + (h.radius || 2) + 1.2;
  if (d < r + 1.5) return;   // already close by
  const V = p.clone().set(p.x + ux * r, 0, p.z + uz * r);
  if (!h.goTo || !h.goTo(V)) return;
  const o = h.orders.find((o) => o.go) || h.target;
  if (o) o.assist = true;
}
// the child gave the helper something of its own to do since the pairing: the pairing ends
function ownOrder(h) {
  const L = h.assisting;
  if (h.area && h.area !== h.assistArea && !h.area.finished) return true;    // a patch of its own
  const T = h.target;
  if ((T && T.go && !T.assist) || h.orders.some((o) => o.go && !o.assist)) return true;   // sent somewhere
  if (h.job && h.job.mate !== L) return true;                                // (a truck) a job of its own
  if (h.helping && h.helping !== L) return true;
  return false;
}
// a few times a second: each helper joins in with whatever its lead has to do now
export function tickAssist(fleet) {
  for (const h of fleet) if (h.assisting) tickOne(h, fleet);
}
function tickOne(h, fleet = h.fleet) {
  const L = h.assisting;
  if (!L || !fleet.includes(L) || L.parked || L.parkWanted || h.parked || h.parkWanted || L.assisting === h || ownOrder(h)) { unassist(h); return; }
  const k = h.assistKind;
  if (k === 'haul') {
    // the digger has a dig: carry its sand away (every load to the task's unload spot); between digs the digger calls
    // no other truck and holds its bucket for this one
    if (!h.job && L.area && !L.area.finished && h.load < h.capacity * 0.1 && h.haulAway) h.haulAway(L);
    if (!L.haulMate && !(h.job && h.job.mate !== L)) L.haulMate = h;
  } else if (k === 'fill') fillTruck(L, h, false);
  else if (k === 'logs') { if (L.deck && L.autoHaul && !(L.haul && L.haulAlive()) && L.teamUp) L.teamUp(h); }
  else if (k === 'drum') {
    const j = L.job;
    if (j && j.kind === 'fill' && j.mate !== h) { if (j.mate && j.mate.helping === L) letGo(j.mate); j.mate = h; h.helping = L; }
    else if (!j && L.orders.length && L.load < L.capacity * 0.35) { L.job = { kind: 'fill', mate: h, src: null }; h.helping = L; }
  } else if (k === 'share') share(L, h);
  else if (k === 'after') follow(L, h);
}
// two of a kind: the helper takes the far half (in stroke order) of the lead's patch work not yet shared out
function share(L, h) {
  const A = L.area;
  if (!A || A.finished) return;
  const fresh = L.orders.filter((o) => o.area && !o.shared);
  if (!fresh.length) return;
  for (const o of fresh) o.shared = true;
  if (fresh.length < 2) return;
  fresh.sort((p, q) => (p.seq ?? 0) - (q.seq ?? 0));
  const give = fresh.slice(Math.ceil(fresh.length / 2));
  for (const o of give) L.orders.splice(L.orders.indexOf(o), 1);
  dropStandBy(h);
  h.area = A; h.assistArea = A; h.keepClear = A;
  h.seqN = Math.max(h.seqN || 0, L.seqN || 0);
  h.orders.push(...give);
  if (h.afterArea) h.afterArea();   // a digger: a truck for its half
  kick(h);
}
// a finishing machine: its own job over the lead's patch (once for each patch the lead is given)
function follow(L, h) {
  const A = L.area;
  if (!A || A.finished || h.assistArea === A) return;
  h.assistArea = A;
  dropStandBy(h);
  if (!h.workArea(A)) h.assistArea = null;
}
function dropStandBy(h) {
  for (let i = h.orders.length - 1; i >= 0; i--) if (h.orders[i].assist) h.orders.splice(i, 1);
  if (h.target && h.target.assist) { h.steps.length = 0; h.target = null; h.drive = null; h.v = 0; if (h.state === 'driving') h.state = 'ready'; }
}
function kick(m) {
  m.idle = 0;
  if (m.state === 'asleep' || m.state === 'sleeping') m.wake();
  else if (m.state === 'ready') m.nextOrder();
}

// ------------------------------------------------------------------ the look
const mats = new Map();
function mat(color, extra) {
  const k = color + (extra ? JSON.stringify(extra) : '');
  if (!mats.has(k)) mats.set(k, toon(color, extra || {}));
  return mats.get(k);
}
let FLAG = null;
function flagTemplate(kind) {
  if (!FLAG) {
    FLAG = {
      pad: new THREE.CylinderGeometry(0.85, 0.92, 0.07, 28),
      rim: new THREE.TorusGeometry(0.88, 0.05, 6, 32).rotateX(Math.PI / 2),
      pole: new THREE.CylinderGeometry(0.06, 0.065, 2.1, 8),
      knob: new THREE.SphereGeometry(0.09, 10, 8),
      cloth: (() => { const s = new THREE.Shape(); s.moveTo(0, 0); s.lineTo(1.15, -0.38); s.lineTo(0, -0.8); s.lineTo(0, 0); return new THREE.ShapeGeometry(s); })(),
      log: new THREE.CylinderGeometry(0.11, 0.11, 0.8, 10).rotateZ(Math.PI / 2),
      end: new THREE.CylinderGeometry(0.095, 0.095, 0.82, 10).rotateZ(Math.PI / 2),
      heap: new THREE.SphereGeometry(0.42, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2),
    };
  }
  return FLAG;
}
function makeFlag(kind, color) {
  const F = flagTemplate(kind), g = new THREE.Group();
  const add = (geo, m, x, y, z) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.castShadow = true; g.add(o); return o; };
  const light = new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.55).getHex();
  add(F.pad, mat(light), 0, 0.035, 0).castShadow = false;
  add(F.rim, mat(color), 0, 0.07, 0).castShadow = false;
  add(F.pole, mat(0xf1efe8), -0.62, 1.05, 0);
  add(F.knob, mat(color), -0.62, 2.13, 0);
  const cl = add(F.cloth, mat(color, { side: THREE.DoubleSide }), -0.6, 2.05, 0);
  cl.name = 'cloth';
  if (kind === 'logs') {
    for (const [x, y, z] of [[0.08, 0.18, -0.13], [0.08, 0.18, 0.13], [0.08, 0.37, 0]]) {
      add(F.log, mat(0x8a5a2b), x, y, z);
      add(F.end, mat(0xe7c28a), x, y, z).scale.set(1, 0.9, 0.9);
    }
  } else add(F.heap, mat(0xe3c286), 0.12, 0.07, 0).scale.set(1, 0.75, 1);
  return g;
}

export class Teams {
  constructor({ sand, fleet }) {
    this.sand = sand; this.fleet = fleet;
    this.group = new THREE.Group(); this.group.name = 'teams';
    this.t = 0;
    this.colorOf = new Map(); this.next = 0;
    this.rings = new Map();      // machine -> ring mesh
    this.flags = new Map();      // flag record -> its group
    this.teams = [];
    this.ringGeo = new THREE.RingGeometry(0.86, 1.0, 40).rotateX(-Math.PI / 2);
    this.stats = { teams: 0, flags: 0 };
  }
  color(m) {
    if (!this.colorOf.has(m)) this.colorOf.set(m, COLORS[this.next++ % COLORS.length]);
    return this.colorOf.get(m);
  }
  update(dt) {
    let changed = false;
    this.t -= dt;
    if (this.t <= 0) { this.t = 0.2; tickAssist(this.fleet); changed = this.look(); }
    // rings follow their machines; a fresh flag pops up (a little overshoot), then stays still
    for (const [m, r] of this.rings) {
      const p = m.root.position;
      r.position.set(p.x, p.y + 0.06, p.z);
    }
    for (const [f, g] of this.flags) {
      if (f.t < 1) {
        f.t = Math.min(1, f.t + dt * 2.2);
        const k = f.t, s = k < 0.7 ? k / 0.7 * 1.15 : 1.15 - (k - 0.7) / 0.3 * 0.15;
        g.scale.setScalar(Math.max(0.01, s) * FLAG_S);
        changed = true;
      }
    }
    return changed;
  }
  // five times a second: who is on a team, and which flags stand
  look() {
    let changed = false;
    this.teams = teamsOf(this.fleet);
    const want = new Map();
    for (const T of this.teams) {
      const c = this.color(T.key);
      for (const m of T.members) want.set(m, c);
    }
    for (const [m, r] of this.rings) if (!want.has(m) || r.userData.c !== want.get(m)) { this.group.remove(r); this.rings.delete(m); changed = true; }
    for (const [m, c] of want) {
      if (this.rings.has(m)) continue;
      const r = new THREE.Mesh(this.ringGeo, new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
      const s = (m.radius || 1.8) + 0.35;
      r.scale.set(s, 1, s); r.renderOrder = 2; r.userData.c = c;
      this.group.add(r); this.rings.set(m, r); changed = true;
    }
    this.stats.teams = this.teams.length;
    // flags: every planted one, and an auto one only while its machine is on a team (and has no planted flag)
    const live = new Map();
    for (const m of this.fleet) {
      const team = this.teams.find((T) => T.members.has(m));
      if (m.dropAt) live.set(m.dropAt, team ? this.color(team.key) : this.color(m));
      else if (m.autoDrop && team && !dropForTeam(team)) live.set(m.autoDrop, this.color(team.key));
      else if (m.autoDrop && m.autoDrop.keep && !team && m.area && !m.area.finished) live.set(m.autoDrop, this.color(m));   // working alone
    }
    for (const [f, g] of this.flags) if (!live.has(f) || g.userData.c !== live.get(f)) { this.group.remove(g); this.flags.delete(f); changed = true; }
    for (const [f, c] of live) {
      let g = this.flags.get(f);
      if (!g) {
        g = makeFlag(f.kind, c); g.userData.c = c;
        g.scale.setScalar(f.t >= 1 ? FLAG_S : 0.01);
        this.group.add(g); this.flags.set(f, g); changed = true;
      }
      const ry = Math.atan2(f.ux ?? f.ax, f.uz ?? f.az) + Math.PI / 2;   // the cloth points the way the loads go
      if (g.rotation.y !== ry) { g.rotation.y = ry; changed = true; }
      const S = flagSpot(f), y = this.sand.heightAt(S.x, S.z);
      if (Math.abs(g.position.y - y) > 0.01 || g.position.x !== S.x || g.position.z !== S.z) { g.position.set(S.x, y, S.z); changed = true; }
    }
    this.stats.flags = this.flags.size;
    return changed;
  }
}
function dropForTeam(T) { for (const m of T.members) if (m.dropAt) return m.dropAt; return null; }
