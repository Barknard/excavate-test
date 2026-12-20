// The job ring: a few big round picture buttons beside the picked machine (next to its STOP sign) that choose what
// the next painted patch asks that machine to do (a tap on the ground is only ever a move, input.js; tapJob stays for
// callers that want a job at one spot). Only the jobs a machine can really do are shown, the one in
// use is lit, and a machine with only one natural job (bulldozer, grader, roller, water truck, crane) shows
// none: its STOP stands alone. The cement mixer's ring is what it pours (pourpick.js): cement, sand, soil, gravel,
// clay, rock or water; the lit one is what its next painted patch pours.
//   Dig  : take sand away here (the machine's own dig)
//   Fill : bring sand and drop it here (a loader or skid steer scoops it from high ground nearby)
//   Load : dig here and put the sand in a truck (a free empty dump truck is called over to carry it away)
//   Drop spot: where this task's loads go (a flag, teamup.js setUnloadSpot). Optional: a dig with none gets a spot the
//          team picks itself, kept for every load until the child plants one.
//   Team (the task wizard): a picture-only helper for setting up a team job in a few taps, made for a grown-up with a
//          little one on the lap. A strip of big pictures across the top of the screen, one step at a time, little dots
//          showing how far along it is: (1) the job (the machine's own job pictures), (2) the helpers (the machines
//          that can help it, each as its own tray picture, plus a magic wand: the team picks its own; tap again to
//          send one away; a right click or long press on a machine in the world works too), (3) the dig area (a
//          paint-stroke picture: paint the patch as usual), (4) the unload spot (the flag: tap the ground; or the green
//          tick for "the team picks"). Each step shows its result in the world at once (the team rings, the flag, the
//          radio call), the green arrow moves on, and the cross closes it. teamup.js assist / autoTeam do the pairing.
// A dump truck takes only one order from the child, a dump zone, so it shows no ring: a patch painted for it is
// where its loads go (the unload spot of the digger it carries for, if it is carrying one's sand; else its own loads,
// the one it carries or one a digger it calls over fills for it).
// The buttons are plain DOM over the game, moved only when the machine moves on screen, so an idle site stays idle.
// The job logic (tapJob, areaJob) only uses the shared Machine API and team.js, so it can be tested without a page.
import * as THREE from 'three';
import { Machine } from './vehicles.js';
import { Region, PAINT_R } from './region.js';
import { DIGGERS, recruit, letGo, sourceSpot, areasOf } from './team.js';
import { machineCursorId } from './cursors.js';
import { POUR_JOBS, POUR_SLOT, POUR_LABEL, POUR_TIP, POUR_COLORS, POUR_PICS } from './pourpick.js';
import { setDrop, sandSpots, unloadSpotOf, assist, unassist, autoTeam, partnersFor, SUITS } from './teamup.js';   // Drop spot: the team's unload flag; Team: the wizard's pairings (teamup.js)
import { TRAY } from './tbicons.js';
import { easeStroke } from './approach.js';

// the jobs each kind of machine shows; non-driller machines default to their natural action, while driller defaults OFF ('move')
const JOBS = {
  excavator: ['move', 'dig', 'load', 'drop', 'team'],   // Drop spot (a flag): where this digger's trucks tip their loads
  backhoe: ['move', 'dig', 'load', 'drop', 'team'],     // Team: the task wizard (never a job of its own: it opens the wizard)
  loader: ['move', 'dig', 'fill', 'load', 'drop', 'team'],   // Drop spot: where its painted dig's bucketfuls are tipped
  skidsteer: ['move', 'dig', 'fill', 'load', 'drop', 'team'],
  dumptruck: ['move', 'dump'],
  logtruck: ['move', 'load', 'drop'],   // Load: fetch the logs and sticks here onto the bunk; Drop spot: where its loads go
  mixer: ['move', ...POUR_JOBS],        // what it pours (cement, the drum's own mix, first)
  feller: ['move', 'fell', 'stack', 'drop', 'team'],   // Cut: fell the trees here and stack the logs; Stack: only gather the logs lying here
  pickup: ['move', 'survey', 'winch'],   // Look: survey the patch for the foreman; Winch: pull out a stuck machine, drag a log or rock (winch.js)
  trencher: ['move', 'work'],
  driller: ['move', 'drill'],           // Drill defaults ALWAYS OFF ('move'); arms one well drill per tap
  bulldozer: ['move', 'work'],
  grader: ['move', 'work'],
  roller: ['move', 'work'],
  cabover:['move'],longnose:['move'],
  padfoot: ['move','work'], reclaimer: ['move','work'], spreader: ['move','work'], strata: ['move','work'], bramble: ['move','work'],
  watertruck: ['move', 'work'],
  snowplow: ['move', 'work'],
  rockbreaker: ['move', 'work'],
  flatbed: ['move', 'work'],
  mobilecrane:['move','work'],
  crane: ['move', 'work'],
};
export function jobsFor(m) { return (m && JOBS[m.kind]) || []; }
export function defaultJob(m) {
  const jobs = jobsFor(m);
  if (!jobs.length) return null;
  if (m && (m.kind === 'driller'||m.kind==='mobilecrane')) return 'move';
  return jobs[0] === 'move' && jobs.length > 1 ? jobs[1] : jobs[0];
}

// where each job sits round the machine (legacy layoutRing helper), labels, and hover tips
const SLOT = { move: -175, dig: -150, fill: -30, load: 165, dump: 15, fell: -150, stack: 165, drop: 60, team: 115, survey: -150, winch: -30, drill: -30, work: -30, ...POUR_SLOT };
const LABEL = { move: 'Move', dig: 'Dig', fill: 'Fill', dump: 'Dump', load: 'Load', fell: 'Cut', stack: 'Stack', drop: '', team: '', survey: '', winch: '', drill: 'Drill', work: 'Work', ...POUR_LABEL };
const TIP = { move: 'Move: click to drive, click & drag to set ending facing direction',
  dig: 'Dig: take sand away here', fill: 'Fill: bring sand here', dump: 'Dump: tip the load here', load: 'Load: put the sand in a truck',
  fell: 'Cut: fell the trees here and stack the logs', stack: 'Stack: gather the logs lying here',
  drop: 'Drop spot: tap where this task unloads (tap the flag again to take it away)', team: 'Team: set up a job with helpers, step by step',
  survey: 'Look: drive round the patch and see what the ground is like', winch: 'Winch: pull a stuck machine free, or drag a log or a small rock',
  drill: 'Drill Well: click once to bore a water spring (auto-off after one use)',
  work: 'Work: drag to work this patch', ...POUR_TIP };
const MAX_TAPS = 8;
const FILL_TRIPS = { loader: 2, skidsteer: 3 };

// ------------------------------------------------------------------ the jobs themselves
// ctx: { fleet, sand, paint } (paint: the PaintLayer, for the painted patch). Each returns true if the machine took it.

// a tap (world point w) with job `job`
export function tapJob(m, job, w, ctx) {
  const jobs = jobsFor(m), nat = defaultJob(m);
  if (job === 'move') return m.goTo ? m.goTo(w) : m.command(w);
  if (job === 'drop' && jobs.includes('drop')) return dropJob(m, w.x, w.z, ctx);
  if (job === 'drill' && jobs.includes('drill')) return m.command(w);
  if (job === 'work' && jobs.includes('work')) return m.command(w);
  if (m.setPour) { if (jobs.includes(job)) m.setPour(job); return m.command(w); }   // the mixer: pour that here
  if (m.ringTap && jobs.includes(job) && job !== nat) return m.ringTap(job, w);   // a machine that does its own jobs (feller.js)
  if (!jobs.length || !jobs.includes(job) || job === nat) return m.command(w);
  if (job === 'load') return m.workArea(dab(m, w, ctx));
  if (job === 'fill') return fillHere(m, [{ x: w.x, z: w.z }], ctx, null, FILL_TRIPS[m.kind] || 2);
  if (job === 'dump') return dumpHere(m, w.x, w.z);
  if (job === 'dig') return sendDigger(m, dab(m, w, ctx), ctx);
  return m.command(w);
}

// a painted patch (a Region) with job `job`; looks after the paint (kept on show while it is worked, else faded)
export function areaJob(m, job, reg, ctx) {
  const P = ctx.paint, jobs = jobsFor(m), nat = defaultJob(m);
  if (job === 'move') {
    const I = reg.info(), p = new THREE.Vector3(I.cx, ctx.sand ? ctx.sand.heightAt(I.cx, I.cz) : 0, I.cz);
    if (P) P.drop(reg);
    return m.goTo ? m.goTo(p) : m.command(p);
  }
  if (job === 'drop' && jobs.includes('drop')) { const I = reg.info(); if (P) P.drop(reg); return dropJob(m, I.cx, I.cz, ctx); }
  if (m.setPour && jobs.includes(job)) m.setPour(job);   // the mixer: pour that over the patch
  if (m.ringArea && jobs.includes(job) && job !== nat) {   // a machine that does its own jobs (feller.js)
    if (!m.ringArea(job, reg)) return false;
    if (P && m.area !== reg) P.forget(reg);
    return true;
  }
  if (m.kind === 'dumptruck' && m.job && m.job.kind === 'away' && m.setUnloadSpot) {
    // carrying a digger's sand: the patch is that task's unload spot from now on (the flag shows it, not the paint)
    const I = reg.info();
    const ok = !!m.setUnloadSpot(I.cx, I.cz);
    if (P) { if (ok) markDump(m, reg, P); else P.drop(reg); }
    return ok;
  }
  if (!jobs.length || !jobs.includes(job) || job === nat || job === 'work' || job === 'drill' || job === 'load' || m.setPour) {
    easeStroke(m, reg, ctx.fleet || m.fleet);   // (row 94) begin on the side across the brush's way that is easier to get to
    if (!m.workArea(reg)) return false;
    if (P && m.area !== reg) P.forget(reg);   // joined an area it is already working: that one shows it
    return true;
  }
  if (job === 'dig') return sendDigger(m, reg, ctx);
  if (job === 'dump') {
    const I = reg.info();
    if (P) P.drop(reg);
    // built up higher (the mouse wheel, input.js): this load and more after it, filled by a digger it calls over
    const lift = liftOf(reg);
    if (lift > 1 && m.bring && !m.parked) {
      if (m.job && m.endJob) m.endJob();
      const [x, z] = m.clampXZ(I.cx, I.cz, 0.5);
      m.bring([{ x, z, cells: null }], lift);
      return true;
    }
    return dumpHere(m, I.cx, I.cz);
  }
  if (job === 'fill') {
    // one bucketful for each part of the patch (more, built up higher: the mouse wheel, input.js); the patch stays
    // painted (as this machine's area) until each is tipped
    const own = !m.area || m.area.finished;
    const drops = reg.cover(m.kind === 'skidsteer' ? 1.4 : 2.0, 6, 1.5);
    if (own) reg.assign(drops);
    const ok = fillHere(m, drops, ctx, own ? reg : null, liftOf(reg));
    if (P && (!ok || !own)) P.drop(reg);
    return ok;
  }
  return false;
}

// how many times the usual a painted patch brings: 1, or more when it was built up higher with the mouse wheel
// (input.js puts it on the stroke as lift)
export function liftOf(reg) { const L = reg && reg.stroke && reg.stroke.lift; return L > 1 ? Math.min(8, Math.round(L)) : 1; }

// Drop spot (teamup.js): plant this machine's unload flag here (a tap on its own flag takes it away). The team's
// loads go there from now on: the feller's and its log truck's logs (feller.js dropSpot), a digger's trucks' sand
// (foreman.js dumpSpots, vehicles.js haulAway). A loaded truck with nothing else to do takes its load there now.
export function dropJob(m, x, z, ctx) {
  if (m.parked) return false;
  const [cx, cz] = m.clampXZ ? m.clampXZ(x, z, 1) : [x, z];
  const f = setDrop(m, cx, cz, { from: workFrom(m) });
  if (!f) return true;
  const idle = !m.helping && !(m.orders && m.orders.length) && !m.target;
  if (m.kind === 'logtruck' && m.cargo && m.cargo.length && idle) {
    if (Machine.prototype.command.call(m, new THREE.Vector3(cx, 0, cz))) { const o = m.orders[m.orders.length - 1] || m.target; if (o) { o.drop = true; o.pile = f; } }
  } else if (m.kind === 'dumptruck') {
    if (m.job && m.job.kind === 'away') { m.dumpZone = sandSpots(f, ctx.sand); m.dumpNext = 0; }
    else if (!m.job && m.load > m.capacity * 0.1 && idle) dumpHere(m, cx, cz);
  }
  return true;
}
// where a machine's work is, for which way its loads come in to the flag
function workFrom(m) {
  const w = m.deck || (m.helping && m.helping.deck) || (m.job && m.job.mate && m.job.mate.area ? m.job.mate.area : null) || m.area;
  if (w && w.info) { const I = w.info(); return { x: I.cx, z: I.cz }; }
  if (w && w.x !== undefined) return { x: w.x, z: w.z };
  return m.root.position;
}

// a round dab of paint where a tap landed, about as wide as the machine works
function dab(m, w, ctx) {
  const reg = new Region(ctx.sand.size);
  reg.stamp(w.x, w.z, (PAINT_R[m.kind] || 1.1) * 1.25, 0.6);
  if (!reg.count) reg.stamp(w.x, w.z, 2, 0);
  return reg;
}

// Fill (loader, skid steer): scoop from the high ground round each drop spot and tip it there. `area`: the painted
// Region these drops belong to (it becomes the machine's area and fades load by load), or null for a tap.
function fillHere(m, drops, ctx, area, trips) {
  if (m.parked) return false;
  const { sand, fleet } = ctx;
  const avoid = areasOf(fleet);
  if (area) avoid.push(area);
  const used = [], made = [];
  for (const d of drops) for (let k = 0; k < trips; k++) {
    const s = sourceSpot(sand, fleet, d.x, d.z, { r0: 3.2, r1: 8, step: 0.75, avoid, keep: [m], shun: used, reach: 26 });
    if (!s) continue;
    used.push(s);
    const [x, z] = m.clampXZ(s.x, s.z, 0.5);
    const p = new THREE.Vector3(x, sand.heightAt(x, z), z);
    p.order = true; p.fill = true;
    const [dx, dz] = m.clampXZ(d.x, d.z, 0.5);
    p.dumpAt = { x: dx, z: dz };
    if (area) { p.area = true; if (d.cells) p.cells = d.cells; }
    made.push(p);
  }
  if (!made.length) return false;
  if (m.helping) letGo(m);   // the child's own order wins over helping a friend
  if (area) { m.area = area; }
  m.orders.push(...made);
  const taps = m.orders.filter((o) => !o.area);
  while (taps.length > MAX_TAPS) m.orders.splice(m.orders.indexOf(taps.shift()), 1);
  kick(m);
  return true;
}

// Dump (dump truck): drive here and tip the bed, whatever is in it (a plain order: no friend is called to fill it)
// (play test, Dec 16) the patch painted for a dump truck that is hauling for a digger stays on show until the truck has
// tipped a load there: it used to fade at once, and with the truck still on its way back from the digger a child saw the
// paint go and nothing happen for a minute or more. paint.js shows m.dumpMark while live() says so, then lets it fade.
// It goes when: a load was tipped there (fades as the bed comes down), the task's spot moved away from it (another patch
// or the flag moved), the truck stopped hauling for that digger, or after MARK_MAX seconds.
const MARK_MAX = 240, MARK_NEAR = 7;
function markDump(m, reg, P) {
  if (m.dumpMark) P.drop(m.dumpMark.reg);
  const I = reg.info(), mate = m.job && m.job.mate;
  const mk = { reg, x: I.cx, z: I.cz, age: 0, tipped: false };
  mk.live = (t, dt) => {
    mk.age += dt;
    if (mk.age > MARK_MAX || !t.job || t.job.kind !== 'away' || t.job.mate !== mate) return false;
    const U = unloadSpotOf(t);
    if (!U || Math.hypot(U.x - mk.x, U.z - mk.z) > MARK_NEAR) return false;
    const p = t.root.position, near = Math.hypot(p.x - mk.x, p.z - mk.z) < MARK_NEAR;
    if ((t.tilt || 0) > 0.3 && near) mk.tipped = true;
    return !(mk.tipped && (t.tilt || 0) < 0.05);
  };
  m.dumpMark = mk;
}

function dumpHere(m, x, z) {
  if (m.parked) return false;
  if (m.job && m.endJob) m.endJob();
  const n = m.orders.length;
  if (!Machine.prototype.command.call(m, new THREE.Vector3(x, 0, z))) return false;
  const o = m.orders.length > n ? m.orders[m.orders.length - 1] : m.target;
  if (o) o.drop = true;   // the marker shows a drop ring here, not a dig X
  return true;
}

// Dig (dump truck): a free digger comes and digs out the patch, and this truck carries the sand away
function sendDigger(truck, reg, ctx) {
  if (truck.parked || !reg || !reg.count || !truck.haulAway) return false;
  const I = reg.info();
  const d = recruit(ctx.fleet, I.cx, I.cz, DIGGERS);
  if (!d) { if (truck.honk) truck.honk(); if (ctx.paint) ctx.paint.drop(reg); return false; }
  truck.cancelOrders();
  d.haulMate = truck;              // so the digger does not call some other truck itself
  const ok = d.workArea(reg);
  d.haulMate = null;
  if (!ok) { if (ctx.paint) ctx.paint.drop(reg); return false; }
  if (ctx.paint && d.area !== reg) ctx.paint.forget(reg);
  truck.haulAway(d);
  return true;
}

// same as the end of Machine.command: wake it, or start on the new order if it is waiting
function kick(m) {
  m.idle = 0;
  if (m.state === 'asleep' || m.state === 'sleeping') m.wake();
  else if (m.state === 'ready') m.nextOrder();
}

// ------------------------------------------------------------------ the buttons
const O = '#2a2118', SAND = '#e8c58a', SANDD = '#c99d5a';
const wrap = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><g stroke="${O}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round">${body}</g></svg>`;
const grains = (pts) => pts.map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${SAND}" stroke-width="1.6"/>`).join('');
const PICS = {
  // a digger's bucket lifting a scoop out of a hole
  dig: wrap(`<rect x="3" y="47" width="58" height="14" rx="6" fill="${SAND}"/><ellipse cx="33" cy="52" rx="15" ry="5" fill="#9b7646"/>
    <path d="M62 4 L46 16" stroke-width="8"/><path d="M62 4 L46 16" stroke="#f6b616" stroke-width="4.4"/>
    <path d="M29 15 Q47 12 50 29 L41 39 L28 37 Q23 27 29 15 Z" fill="#f6b616"/><path d="M29 17 Q38 8 49 16" fill="${SAND}"/>
    <path d="M30 37 L28 42.5 M35 38 L34 43.5 M40 38.5 L41 43.5" stroke-width="2.6"/>
    <path d="M12 38 L12 20" stroke-width="6"/><path d="M12 38 L12 20" stroke="#fff" stroke-width="2.8"/><path d="M4.5 23 L12 12.5 L19.5 23 Z" fill="#fff"/>`),
  // sand pouring down onto a growing heap
  fill: wrap(`<path d="M5 59 Q18 35 32 35 Q46 35 59 59 Z" fill="${SAND}"/><path d="M20 47 Q26 41 31 40" fill="none" stroke="#fff3d6" stroke-width="2"/>
    <path d="M32 4 L32 22" stroke-width="7"/><path d="M32 4 L32 22" stroke="#5ea53f" stroke-width="3.6"/><path d="M21 19 L32 31 L43 19 Z" fill="#5ea53f"/>
    ${grains([[17, 22, 2.2], [47, 20, 2.2], [13, 32, 1.8], [51, 31, 1.8]])}`),
  // a dump truck tipping its bed, sand sliding out onto a heap
  dump: wrap(`<path d="M0 62 Q6 48 14 48 Q21 48 25 62 Z" fill="${SAND}"/>
    <rect x="16" y="40" width="44" height="7" rx="2.5" fill="#3a3e45"/>
    <path d="M42 22 L56 22 Q60 22 60 26 L60 41 L42 41 Z" fill="#f6b616"/><path d="M46 25 L56 25 L56 32 L46 32 Z" fill="#a8dcf7"/>
    <path d="M6 14 L40 28 L36 41 L3 27 Z" fill="#d7262b"/><path d="M10 19 L36 30" stroke="#ff8a7a" stroke-width="1.8"/>
    ${grains([[7, 34, 2.2], [11, 40, 2], [5, 43, 1.8]])}
    <circle cx="26" cy="50" r="7" fill="#34383e"/><circle cx="26" cy="50" r="3" fill="#c3cad1"/>
    <circle cx="51" cy="50" r="7" fill="#34383e"/><circle cx="51" cy="50" r="3" fill="#c3cad1"/>`),
  // a bucket tipping sand into a truck's bed
  load: wrap(`<path d="M7 38 L57 38 L54 54 L10 54 Z" fill="#d7262b"/><path d="M13 38 Q32 27 51 38 Z" fill="${SAND}"/>
    <path d="M12 45 L52 45" stroke="#ff8a7a" stroke-width="1.8"/>
    <circle cx="19" cy="57" r="5" fill="#34383e"/><circle cx="45" cy="57" r="5" fill="#34383e"/>
    <path d="M17 4 L45 4 Q52 12 43 20 L21 20 Q12 12 17 4 Z" fill="#f6b616"/><path d="M19 6 L43 6" stroke="#ffd863" stroke-width="2"/>
    ${grains([[28, 25, 2.2], [35, 28, 2.2], [31, 32, 1.8]])}`),
};
// a tree with the felling head hugging its trunk (the head's round saw under it)
PICS.fell = wrap(`<rect x="3" y="55" width="58" height="7" rx="3.5" fill="#9fd07a"/>
    <path d="M24 56 L24 30" stroke-width="7"/><path d="M24 56 L24 30" stroke="#a8743f" stroke-width="3.6"/>
    <path d="M24 3 L39 26 L31 26 L42 38 L6 38 L17 26 L9 26 Z" fill="#5ea53f"/>
    <path d="M62 12 L40 24" stroke-width="7"/><path d="M62 12 L40 24" stroke="#f6b616" stroke-width="3.6"/>
    <rect x="31" y="22" width="13" height="27" rx="3" fill="#f6b616"/>
    <path d="M32 30 Q20 30 21 36 M32 41 Q20 41 21 47" fill="none" stroke-width="3.4"/>
    <ellipse cx="31" cy="52" rx="10" ry="3" fill="#c3cad1"/>`);
// a flag on a round pad with a little heap on it: "the loads go here"
PICS.drop = wrap(`<ellipse cx="32" cy="52" rx="27" ry="9" fill="#dcc8f7"/><ellipse cx="32" cy="52" rx="27" ry="9" fill="none" stroke-width="2.6"/>
    <path d="M30 41 Q40 31 50 41 Q52 46 46 47 L34 47 Q28 46 30 41 Z" fill="${SAND}"/>
    <path d="M19 52 L19 6" stroke-width="6"/><path d="M19 52 L19 6" stroke="#f1efe8" stroke-width="3"/>
    <path d="M20 7 L45 15 L20 24 Z" fill="#8e5cc8"/><circle cx="19" cy="5" r="3.5" fill="#8e5cc8"/>`);
// three logs lying side by side, their round ends showing
PICS.stack = wrap(`<rect x="3" y="55" width="58" height="7" rx="3.5" fill="#9fd07a"/>
    <path d="M10 51 L40 51 M18 37 L48 37 M26 51 L56 51" stroke-width="13"/><path d="M10 51 L40 51 M18 37 L48 37 M26 51 L56 51" stroke="#a8743f" stroke-width="9"/>
    <circle cx="40" cy="51" r="7" fill="#e7c28a"/><circle cx="48" cy="37" r="7" fill="#e7c28a"/><circle cx="56" cy="51" r="7" fill="#e7c28a"/>
    <circle cx="40" cy="51" r="2.5" fill="none" stroke-width="1.4"/><circle cx="48" cy="37" r="2.5" fill="none" stroke-width="1.4"/><circle cx="56" cy="51" r="2.5" fill="none" stroke-width="1.4"/>`);
// two little machines side by side, a dotted line between them and a heart over it: "work together"
PICS.team = wrap(`<rect x="2" y="56" width="60" height="6" rx="3" fill="${SAND}"/>
    <rect x="4" y="40" width="20" height="9" rx="2" fill="#f6b616"/><rect x="8" y="31" width="10" height="10" rx="2" fill="#f6b616"/><path d="M10 33 L16 33 L16 38 L10 38 Z" fill="#a8dcf7"/>
    <path d="M18 35 L27 25 L31 33" fill="none" stroke-width="5"/><path d="M18 35 L27 25 L31 33" fill="none" stroke="#f6b616" stroke-width="2.4"/>
    <path d="M28 32 L35 33 L33 39 L28 38 Z" fill="#f6b616"/>
    <circle cx="9" cy="52" r="4.5" fill="#34383e"/><circle cx="19" cy="52" r="4.5" fill="#34383e"/>
    <path d="M38 37 L54 37 L54 48 L38 48 Z" fill="#d7262b"/><path d="M54 40 L60 40 L61 48 L54 48 Z" fill="#f6b616"/>
    <circle cx="42" cy="52" r="4.5" fill="#34383e"/><circle cx="56" cy="52" r="4.5" fill="#34383e"/>
    <path d="M14 22 Q32 2 50 22" fill="none" stroke="#f28c28" stroke-width="3" stroke-dasharray="1 6"/>
    <path d="M32 24 C24 17 24 9 30 10 Q32 11 32 13 Q32 11 34 10 C40 9 40 17 32 24 Z" fill="#e0559b" stroke-width="1.8"/>`);
// move: green/gold waypoint target + directional facing arrow
PICS.move = wrap(`<ellipse cx="32" cy="48" rx="22" ry="9" fill="#c5f0b8"/><ellipse cx="32" cy="48" rx="14" ry="5.5" fill="none" stroke="#3c8733" stroke-width="2.6"/>
    <circle cx="32" cy="48" r="3.2" fill="#2b6e24"/>
    <path d="M32 39 L32 14" stroke-width="7"/><path d="M32 39 L32 14" stroke="#ffd84d" stroke-width="3.6"/>
    <path d="M20 20 L32 6 L44 20 Z" fill="#ffd84d"/>`);
// drill: blue water droplet + spiral auger
PICS.drill = wrap(`<rect x="3" y="53" width="58" height="8" rx="4" fill="${SAND}"/>
    <path d="M16 14 C16 14 7 26 7 32 A9 9 0 0 0 25 32 C25 26 16 14 16 14 Z" fill="#46a8f5"/>
    <path d="M13 30 Q13 35 17 36" fill="none" stroke="#fff" stroke-width="2.2"/>
    <path d="M42 6 L42 54" stroke-width="8"/><path d="M42 6 L42 54" stroke="#c3cad1" stroke-width="4.2"/>
    <path d="M34 15 L50 21 M34 25 L50 31 M34 35 L50 41 M36 45 L48 50" fill="none" stroke="#2a2118" stroke-width="3"/>`);
// default work picture + per-machine dynamic work pictures/labels/colors for single-action machines
PICS.work = wrap(`<circle cx="32" cy="32" r="18" fill="#ffe08a"/><path d="M22 32 L42 32 M32 22 L32 42" stroke="#2a2118" stroke-width="5"/>`);
const WORK_META = {
  trencher:{label:'Trench',tip:'Drag a straight line to dig a trench. Leave space beyond the end for the tracks.',colors:['#ffcf7e','#a54121'],svg:TRAY.trencher},
  padfoot: {label:'Knead',tip:'Compact damp soil and clay',colors:['#ffe08a','#d48d18'],svg:TRAY.padfoot},
  reclaimer: {label:'Mill',tip:'Break up and remix a road surface',colors:['#ffb789','#ca6025'],svg:TRAY.reclaimer},
  bramble: {label:'Bloom',tip:'Drag over bare earth to grow a meadow',colors:['#aee562','#136f58'],svg:TRAY.bramble},
  strata: {label:'Pave',tip:'Drag to grade, seal and pave dry ground',colors:['#75ffed','#12566f'],svg:TRAY.strata},
  spreader: {label:'Spread',tip:'Lay crushed stone or collect loose gravel',colors:['#92e7d9','#138e86'],svg:TRAY.spreader},
  bulldozer: { label: 'Push', tip: 'Push: drag to push dirt across the patch', colors: ['#ffe08a', '#d48d18'],
    svg: wrap(`<rect x="3" y="54" width="58" height="8" rx="4" fill="${SAND}"/>
      <path d="M6 55 Q14 36 25 41 Q31 46 31 55 Z" fill="${SAND}"/>
      <path d="M31 20 Q24 36 28 53 L38 53 L38 20 Z" fill="#f6b616"/>
      <path d="M38 35 L58 35 M38 44 L58 44" stroke-width="5"/><path d="M38 35 L58 35 M38 44 L58 44" stroke="#d48d18" stroke-width="2.4"/>`) },
  grader: { label: 'Grade', tip: 'Grade: drag to smooth and level ground', colors: ['#ffe08a', '#d48d18'],
    svg: wrap(`<rect x="3" y="51" width="58" height="10" rx="4" fill="${SAND}"/>
      <path d="M10 38 L54 38 L50 48 L14 48 Z" fill="#f6b616"/>
      <path d="M24 14 L24 38 M40 14 L40 38" stroke-width="6"/><path d="M24 14 L24 38 M40 14 L40 38" stroke="#c3cad1" stroke-width="3"/>
      <path d="M8 54 L56 54" stroke="#fff3d6" stroke-width="2.4"/>`) },
  roller: { label: 'Roll', tip: 'Roll: drag to pack and compact ground', colors: ['#ffe08a', '#d48d18'],
    svg: wrap(`<rect x="3" y="53" width="58" height="8" rx="4" fill="${SAND}"/>
      <rect x="13" y="22" width="38" height="28" rx="12" fill="#f6b616"/>
      <ellipse cx="22" cy="36" rx="7" ry="13" fill="#ffd863"/>
      <path d="M32 8 L32 20 M24 14 L32 21 L40 14" fill="none" stroke="#5ea53f" stroke-width="4.2"/>`) },
  watertruck: { label: 'Spray', tip: 'Spray: drag to wet and settle dust', colors: ['#b8e3fc', '#2b82c9'],
    svg: wrap(`<rect x="3" y="53" width="58" height="8" rx="4" fill="${SAND}"/>
      <rect x="14" y="12" width="36" height="16" rx="6" fill="#5aa8e6"/>
      <path d="M22 28 L12 48 M32 28 L32 50 M42 28 L52 48" stroke="#46a8f5" stroke-width="3.6" stroke-dasharray="4 5"/>
      <circle cx="14" cy="50" r="2.6" fill="#a8dcf7"/><circle cx="32" cy="51" r="2.6" fill="#a8dcf7"/><circle cx="50" cy="50" r="2.6" fill="#a8dcf7"/>`) },
  snowplow: { label: 'Plow', tip: 'Plow: drag to clear snow or loose dirt', colors: ['#dff3ff', '#4b9cd3'],
    svg: wrap(`<rect x="3" y="54" width="58" height="8" rx="4" fill="#e9f6ff"/>
      <path d="M12 54 Q18 32 30 38 L30 54 Z" fill="#ffffff"/>
      <path d="M29 18 L52 28 L44 52 L26 48 Z" fill="#f6b616"/>
      <path d="M35 28 L46 33" stroke="#fff3d6" stroke-width="2.4"/>`) },
  rockbreaker: { label: 'Break', tip: 'Break: tap a rock or drag to break rocks', colors: ['#e3d7ce', '#8a7365'],
    svg: wrap(`<path d="M10 58 L18 40 L34 38 L52 44 L56 58 Z" fill="#8b837b"/>
      <path d="M32 6 L32 25" stroke-width="9"/><path d="M32 6 L32 25" stroke="#f6b616" stroke-width="5"/>
      <path d="M29 25 L35 25 L32 42 Z" fill="#c3cad1"/>
      <path d="M18 32 L24 37 M46 32 L40 37" stroke="#ffd84d" stroke-width="3.2"/>`) },
  flatbed: { label: 'Carry', tip: 'Carry: drag to haul supplies', colors: ['#f3d3a5', '#b9803f'],
    svg: wrap(`<rect x="6" y="34" width="52" height="10" rx="3" fill="#b9803f"/>
      <rect x="12" y="20" width="18" height="14" rx="2" fill="#e7c28a"/><rect x="34" y="22" width="18" height="12" rx="2" fill="#d9822a"/>
      <circle cx="18" cy="50" r="6.5" fill="#34383e"/><circle cx="46" cy="50" r="6.5" fill="#34383e"/>`) },
  crane: { label: 'Hook', tip: 'Hook a parked vehicle or loose object, then choose open ground or a truck deck', colors: ['#ffd89b', '#c97b18'],
    svg: wrap(`<path d="M32 4 L32 26" stroke-width="5"/><path d="M32 4 L32 26" stroke="#8f989f" stroke-width="2.2"/>
      <rect x="25" y="22" width="14" height="10" rx="3" fill="#f6b616"/>
      <path d="M32 32 L32 42 Q32 54 22 54 Q14 54 15 45" fill="none" stroke-width="7"/><path d="M32 32 L32 42 Q32 54 22 54 Q14 54 15 45" fill="none" stroke="#c3cad1" stroke-width="3.6"/>`) },
};
const COLORS = { move: ['#c5f0b8', '#4d9b42'], drill: ['#b8e3fc', '#2b82c9'], work: ['#ffe08a', '#d48d18'],
  dig: ['#ffc78a', '#d9822a'], fill: ['#b8e59a', '#5ea53f'], dump: ['#ffb3a6', '#d65a4a'], load: ['#aedcf8', '#3f8fc4'],
  fell: ['#b8e59a', '#5ea53f'], stack: ['#f3d3a5', '#b9803f'], drop: ['#dcc8f7', '#8e5cc8'], team: ['#ffd1e6', '#c94683'],
  survey: ['#fff1a8', '#d4a514'], winch: ['#d7dce3', '#7f8a94'], ...POUR_COLORS };
// the site pickup's Look: a magnifying glass over a patch of ground, a soft ring spreading on it
PICS.survey = wrap(`<ellipse cx="32" cy="50" rx="28" ry="10" fill="${SAND}"/><ellipse cx="32" cy="50" rx="21" ry="6.5" fill="none" stroke="#f2b705" stroke-width="3"/>
    <path d="M14 52 Q20 47 27 49 M38 53 Q44 49 50 51" fill="none" stroke="${SANDD}" stroke-width="2"/>
    <path d="M42 32 L54 46" stroke-width="8"/><path d="M42 32 L54 46" stroke="#8e5cc8" stroke-width="4.2"/>
    <circle cx="32" cy="22" r="15" fill="#a8dcf7"/><circle cx="32" cy="22" r="15" fill="none" stroke-width="4"/><path d="M24 16 Q28 11 34 11" fill="none" stroke="#fff" stroke-width="2.6"/>`);
// the winch: the drum with the cable wound on it, the cable running out to the hook, and the hook round a log's end
PICS.winch = wrap(`<rect x="3" y="55" width="58" height="7" rx="3.5" fill="${SAND}"/>
    <rect x="4" y="18" width="17" height="26" rx="4" fill="#3a3e45"/><rect x="7" y="22" width="11" height="18" rx="2" fill="#c3cad1" stroke-width="1.6"/>
    <path d="M7 26 L18 26 M7 31 L18 31 M7 36 L18 36" stroke="#3a3e45" stroke-width="2"/>
    <path d="M18 31 L41 31" stroke-width="4"/><path d="M18 31 L41 31" stroke="#8f989f" stroke-width="1.6"/>
    <path d="M34 50 L58 50" stroke-width="12"/><path d="M34 50 L58 50" stroke="#a8743f" stroke-width="8"/><circle cx="35" cy="50" r="6" fill="#e7c28a"/>
    <path d="M41 30 L41 40 Q41 47 47 47 Q53 47 53 41" fill="none" stroke-width="7"/><path d="M41 30 L41 40 Q41 47 47 47 Q53 47 53 41" fill="none" stroke="#f6b616" stroke-width="3.6"/>`);
// the wizard's own pictures: the magic wand (the team picks its own helpers), on to the next step, done, close,
// and the paint stroke (now paint the patch)
const WIZ_PICS = {
  auto: wrap(`<path d="M12 54 L40 26" stroke-width="8"/><path d="M12 54 L40 26" stroke="#8e5cc8" stroke-width="4.4"/><path d="M35 31 L40 26" stroke="#fff" stroke-width="4.4"/>
    <path d="M46 6 L48.5 13 L56 13 L50 17.5 L52.5 25 L46 20.5 L39.5 25 L42 17.5 L36 13 L43.5 13 Z" fill="#ffd84d"/>
    <circle cx="20" cy="18" r="3" fill="#ffd84d"/><circle cx="56" cy="36" r="2.6" fill="#ffd84d"/><circle cx="28" cy="8" r="2" fill="#ffd84d"/>`),
  next: wrap(`<circle cx="32" cy="32" r="27" fill="#5ea53f"/><path d="M17 32 L44 32 M34 21 L46 32 L34 43" fill="none" stroke="#fff" stroke-width="7"/>`),
  done: wrap(`<circle cx="32" cy="32" r="27" fill="#5ea53f"/><path d="M18 33 L28 43 L47 22" fill="none" stroke="#fff" stroke-width="7"/>`),
  close: wrap(`<circle cx="32" cy="32" r="22" fill="#d8d2c8"/><path d="M23 23 L41 41 M41 23 L23 41" fill="none" stroke="#6b6157" stroke-width="5"/>`),
  paint: wrap(`<rect x="3" y="44" width="58" height="17" rx="6" fill="${SAND}"/>
    <path d="M8 52 Q20 42 32 50 Q44 58 56 46" fill="none" stroke="#f28c28" stroke-width="9"/>
    <path d="M40 30 L52 6 Q55 2 58 6 L48 32 Z" fill="#fff3d6"/><path d="M40 30 L48 32 L44 40 Z" fill="#f28c28"/>`),
};
Object.assign(PICS, POUR_PICS);

const CSS = `
.job-ring.docked{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:11;
  display:flex;align-items:center;gap:10px;max-width:calc(100vw - 24px);box-sizing:border-box;
  padding:8px 14px 22px;border-radius:36px;background:#fff8ec;border:3.5px solid #2a2118;
  box-shadow:0 5px 0 #d9c7a6,0 5px 0 2.5px #2a2118;overflow-x:auto;overflow-y:hidden;scrollbar-width:none;
  pointer-events:auto;touch-action:none;-webkit-user-select:none;user-select:none}
.job-ring.docked::-webkit-scrollbar{display:none}
.job-ring.docked[hidden]{display:none !important}
.job-ring.docked .jr-tag{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;
  min-width:54px;max-width:84px;padding:4px 8px;border-radius:18px;background:#f4ead6;border:2px solid #d9c7a6;flex:none}
.job-ring.docked .jr-tag img{width:34px;height:34px;display:block;pointer-events:none}
.job-ring.docked .jr-tag span{font:800 10.5px/12px ui-rounded,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;
  color:#2a2118;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
.job-ring.docked .jr-sep{width:2.5px;height:42px;border-radius:2px;background:#e3d3b6;flex:none}
.job-ring.docked .jr-btns{display:flex;align-items:center;gap:10px;flex:none}
.job-ring.docked .jr-stop{display:flex;align-items:center;gap:8px;flex:none}
.job-ring.docked .jr-btns button{all:unset;position:relative;left:auto;top:auto;margin:0;width:56px;height:56px;flex:none;
  box-sizing:border-box;border-radius:50%;border:3.5px solid #2a2118;background:var(--c);
  box-shadow:0 4px 0 var(--d),0 4px 0 2.5px #2a2118;cursor:pointer;pointer-events:auto;
  touch-action:none;-webkit-tap-highlight-color:transparent;display:flex;align-items:center;justify-content:center;
  transition:background .2s, transform .12s}
.job-ring.docked .jr-btns button[hidden]{display:none !important}
.job-ring.docked .jr-btns button::after{content:"";position:absolute;left:10px;right:10px;top:4px;height:9px;border-radius:10px;background:rgba(255,255,255,.45);pointer-events:none}
.job-ring.docked .jr-btns button img{width:42px;height:42px;pointer-events:none;position:relative;z-index:1;transition:transform .12s}
.job-ring.docked .jr-btns button span{position:absolute;left:50%;bottom:-16px;transform:translateX(-50%);padding:1px 7px;border-radius:9px;
  background:#2a2118;color:#fff8ec;font:800 10.5px/14px ui-rounded,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;
  white-space:nowrap;pointer-events:none;z-index:2}
.job-ring.docked .jr-btns button.on{--c:#ffd84d !important;--d:#d48a06 !important;outline:3.5px solid #fff;outline-offset:2px}
.job-ring.docked .jr-btns button:active img,.job-ring.docked .jr-btns button.pressed img{transform:scale(.86)}
@media (hover:hover){.job-ring.docked .jr-btns button:hover img{transform:scale(1.1)}}
.job-ring.docked .stop-sign{all:unset;position:static;left:auto;top:auto;margin:0;width:54px;height:54px;flex:none;
  padding:0;border:0;background:none;cursor:pointer;pointer-events:auto;touch-action:none;-webkit-tap-highlight-color:transparent;
  filter:drop-shadow(0 3px 3px rgba(0,0,0,.35));transition:opacity .2s;transform:none !important}
.job-ring.docked .stop-sign[hidden]{display:none !important}
.job-ring.docked .stop-sign.idle{opacity:.55}
.job-ring.docked .stop-sign svg{width:100%;height:100%;display:block;transition:transform .12s}
.job-ring.docked .stop-sign:active svg,.job-ring.docked .stop-sign.pressed svg{transform:scale(.86)}
@media (hover:hover){.job-ring.docked .stop-sign:hover svg{transform:scale(1.12)}}
.job-ring.docked .desel-x{all:unset;position:static;left:auto;top:auto;margin:0;width:46px;height:46px;flex:none;
  padding:0;box-sizing:border-box;border:3.5px solid #2a2118;border-radius:50%;background:#fff8ec;cursor:pointer;pointer-events:auto;
  touch-action:none;-webkit-tap-highlight-color:transparent;filter:drop-shadow(0 3px 3px rgba(0,0,0,.3));transform:none !important}
.job-ring.docked .desel-x[hidden]{display:none !important}
.job-ring.docked .desel-x svg{width:100%;height:100%;display:block;transition:transform .12s}
.job-ring.docked .desel-x:active svg,.job-ring.docked .desel-x.pressed svg{transform:scale(.84)}
@media (hover:hover){.job-ring.docked .desel-x:hover svg{transform:scale(1.1)}}
@media (max-height:540px), (max-width:560px){
  .job-ring.docked{gap:7px;padding:6px 10px 19px;border-radius:28px}
  .job-ring.docked .jr-tag{min-width:44px;max-width:68px;padding:3px 6px}
  .job-ring.docked .jr-tag img{width:28px;height:28px}
  .job-ring.docked .jr-tag span{font-size:9.5px;line-height:11px}
  .job-ring.docked .jr-sep{height:34px}
  .job-ring.docked .jr-btns{gap:7px}
  .job-ring.docked .jr-btns button{width:46px;height:46px;border-width:3px;box-shadow:0 3.5px 0 var(--d),0 3.5px 0 2px #2a2118}
  .job-ring.docked .jr-btns button img{width:34px;height:34px}
  .job-ring.docked .jr-btns button span{font-size:9.5px;line-height:12px;bottom:-14px;padding:0 5px}
  .job-ring.docked .jr-btns button.on{outline-width:3px}
  .job-ring.docked .stop-sign{width:44px;height:44px}
  .job-ring.docked .desel-x{width:38px;height:38px;border-width:3px}
}
/* the task wizard: one strip of big pictures at the top, one step at a time, dots underneath for how far along */
.task-wiz{position:fixed;left:50%;top:12px;transform:translateX(-50%);z-index:12;display:flex;align-items:center;gap:12px;padding:10px 14px 20px;
  border-radius:44px;background:#fff8ec;border:3.5px solid #2a2118;box-shadow:0 5px 0 #d9c7a6,0 5px 0 2.5px #2a2118;touch-action:none;-webkit-user-select:none;user-select:none}
.task-wiz[hidden]{display:none}
.task-wiz button{all:unset;position:relative;width:64px;height:64px;box-sizing:border-box;border-radius:50%;border:3.5px solid #2a2118;background:var(--c,#fff);
  box-shadow:0 5px 0 var(--d,#c9b48f),0 5px 0 2.5px #2a2118;cursor:pointer;display:flex;align-items:center;justify-content:center;touch-action:none;
  -webkit-tap-highlight-color:transparent;flex:none}
.task-wiz button[hidden]{display:none}
.task-wiz button img{width:48px;height:48px;pointer-events:none;transition:transform .12s}
.task-wiz button.plain{border:none;box-shadow:none;background:none}
.task-wiz button.on{--c:#ffd84d !important;--d:#d48a06 !important;outline:4px solid #fff;outline-offset:2px}
.task-wiz .hint img{animation:wizHint 2s ease-in-out infinite}
.task-wiz button:active img{transform:scale(.86)}
.task-wiz .sep{width:3px;height:44px;border-radius:2px;background:#e3d3b6;flex:none}
.task-wiz .dots{position:absolute;left:50%;bottom:6px;transform:translateX(-50%);display:flex;gap:7px}
.task-wiz .dots i{width:9px;height:9px;border-radius:50%;background:#e3d3b6;border:2px solid #2a2118;box-sizing:border-box}
.task-wiz .dots i.on{background:#f28c28}
@keyframes wizHint{0%,100%{transform:scale(1)}50%{transform:scale(1.1)}}
@media (max-height:540px), (max-width:560px){
  .task-wiz{gap:7px;padding:7px 10px 17px;top:8px}
  .task-wiz button{width:52px;height:52px;border-width:3px}
  .task-wiz button img{width:40px;height:40px}
}
`;

// Legacy helper retained for API compatibility
export function layoutRing({ box, jobs, B, view, stop = null, tray = null, avoid = [] }) {
  const cx = (box.l + box.r) / 2, cy = (box.t + box.b) / 2;
  if (cx < view.l || cx > view.r || cy < view.t || cy > view.b) return null;
  if (tray && cx > tray.l && cx < tray.r && cy > tray.t) return null;
  const R = B / 2 + 4, g = R + 10, hw = (box.r - box.l) / 2, hh = (box.b - box.t) / 2;
  const rx = Math.max((hw + g) * 1.3, 2 * R + 46), ry = Math.max((hh + g) * 1.3, 2 * R + 12);
  const pts = jobs.map((j) => { const a = (SLOT[j] ?? 0) * Math.PI / 180; return { x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) }; });
  const lab = 16;
  const x0 = view.l + R + 4, x1 = view.r - R - 4, y0 = view.t + R + 4, y1 = view.b - R - lab - 4;
  for (let it = 0; it < 6; it++) {
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (stop) push(p, stop.x, stop.y, R + stop.r + 8);
      for (const a of avoid) push(p, a.x, a.y, R + a.r + 8);
      for (let k = 0; k < i; k++) push(p, pts[k].x, pts[k].y, 2 * R + lab * 0.5 + 6, pts[k]);
      p.x = Math.max(x0, Math.min(x1, p.x)); p.y = Math.max(y0, Math.min(y1, p.y));
      if (tray && p.x > tray.l - R && p.x < tray.r + R && p.y > tray.t - R - lab - 6) p.y = Math.max(y0, tray.t - R - lab - 6);
    }
  }
  return pts;
}
function push(p, x, y, d, q = null) {
  let vx = p.x - x, vy = p.y - y;
  const l = Math.hypot(vx, vy);
  if (l >= d) return;
  if (l < 0.01) { vx = 1; vy = 0; } else { vx /= l; vy /= l; }
  const k = q ? (d - l) / 2 : d - l;
  p.x += vx * k; p.y += vy * k;
  if (q) { q.x -= vx * k; q.y -= vy * k; }
}

// ------------------------------------------------------------------ the task wizard (Team, see the top)
const WIZ_STEPS = ['job', 'team', 'area', 'drop'];
const WIZ_MAX = 4;
const svgUrl = (svg) => `data:image/svg+xml,${encodeURIComponent(svg)}`;

class TaskWizard {
  constructor(ring) {
    this.ring = ring; this.m = null; this.step = null; this.t = 0;
    this.el = null;   // built the first time it opens
    this.team = [];   // [{ h, b }] the helper buttons on the team step, for their lights
  }
  build() {
    this.el = document.createElement('div'); this.el.className = 'task-wiz'; this.el.hidden = true;
    for (const t of ['pointerdown', 'pointerup', 'click', 'contextmenu']) this.el.addEventListener(t, (e) => { e.preventDefault(); e.stopPropagation(); });
    this.row = document.createElement('div'); this.row.style.cssText = 'display:flex;align-items:center;gap:inherit';
    this.dots = document.createElement('div'); this.dots.className = 'dots';
    this.dots.innerHTML = WIZ_STEPS.map(() => '<i></i>').join('');
    this.el.appendChild(this.row);
    this.el.appendChild(this.dots);
    document.body.appendChild(this.el);
  }
  get open() { return !!this.m; }

  start(m) { if (!this.el) this.build(); this.m = m; this.show('job'); this.el.hidden = false; }
  close() {
    const m = this.m;
    if (!m) return;
    if (this.step === 'drop' && this.ring.job(m) === 'drop') this.ring.dropped(m, false);   // the flag was not planted: back to the job
    this.m = null; this.step = null; this.team = [];
    this.el.hidden = true; this.row.textContent = '';
  }

  // one round picture button; tip: the hover text for a grown-up's mouse (the pictures carry the meaning)
  button(svg, colors, tip, onTap, cls = '') {
    const b = document.createElement('button');
    b.type = 'button'; b.title = tip; b.setAttribute('aria-label', tip);
    if (cls) b.className = cls;
    if (colors) { b.style.setProperty('--c', colors[0]); b.style.setProperty('--d', colors[1]); }
    b.innerHTML = `<img alt="" src="${svgUrl(svg)}">`;
    b.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      const A = this.ring.audio;
      if (A && A.ready && A.tock) A.tock();
      onTap(b);
    });
    this.row.appendChild(b);
    return b;
  }
  sep() { const d = document.createElement('div'); d.className = 'sep'; this.row.appendChild(d); }

  show(step) {
    const m = this.m, R = this.ring;
    this.step = step; this.team = []; this.row.textContent = '';
    this.dots.querySelectorAll('i').forEach((d, i) => d.classList.toggle('on', i <= WIZ_STEPS.indexOf(step)));
    if (step === 'job') {
      const cur = R.job(m);
      for (const j of jobsFor(m)) {
        if (j === 'move' || j === 'drop' || j === 'team') continue;
        const meta = j === 'work' ? WORK_META[m.kind==='mobilecrane'?'crane':m.kind] : null;
        this.button(meta ? meta.svg : PICS[j], meta ? meta.colors : COLORS[j], meta ? meta.tip : TIP[j], () => {
          R.jobOf.set(m, j); if (m.setPour) m.setPour(j);
          R.light(m); if (R.onPick) R.onPick(m, j);
          this.show('team');
        }, j === cur ? 'on' : '');
      }
    } else if (step === 'team') {
      for (const h of this.helpers(m)) {
        const b = this.button(TRAY[h.tray] || TRAY[h.kind] || TRAY.excavator, null, h.label || h.kind, () => {
          if (h.assisting === m) unassist(h);
          else if (!assist(m, h)) h.shake = Math.max(h.shake || 0, 0.35);   // cannot help just now: a little shake, as in the world
          this.lights();
        });
        this.team.push({ h, b });
      }
      this.sep();
      this.button(WIZ_PICS.auto, ['#efe3ff', '#8e5cc8'], 'The team picks its own helpers', () => { autoTeam(m); this.lights(); });
      this.lights();
    } else if (step === 'area') {
      this.button(WIZ_PICS.paint, ['#fff3d6', '#d9b27a'], 'Paint the patch', () => {}, 'hint');
    } else if (step === 'drop') {
      // the flag on the ring is lit: the next tap on the ground (or patch) is where the loads go
      if (jobsFor(m).includes('drop') && R.job(m) !== 'drop') R.pick('drop', R.buttons.drop);
      this.button(PICS.drop, COLORS.drop, 'Tap the ground where the loads go', () => {}, 'on hint');
      this.button(WIZ_PICS.done, null, 'Done: the team picks the spot', () => this.close(), 'plain');
    }
    if (step === 'team' || step === 'area') this.button(WIZ_PICS.next, null, 'Next', () => this.show(WIZ_STEPS[WIZ_STEPS.indexOf(step) + 1]), 'plain');
    this.button(WIZ_PICS.close, null, 'Close', () => this.close(), 'plain');
  }
  // the machines offered on the team step: the ones already helping, then the kinds that suit the job, nearest first
  helpers(m) {
    const all = partnersFor(m, this.ring.ctx.fleet), suits = SUITS[m.kind] || [];
    const rank = (h) => (h.assisting === m ? 0 : suits.includes(h.kind) ? 1 : 2);
    return all.map((h, i) => [h, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).slice(0, WIZ_MAX).map((a) => a[0]);
  }
  lights() {
    for (const { h, b } of this.team) {
      const on = h.assisting === this.m;
      if (b.classList.contains('on') !== on) { b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); }
    }
  }

  // from the ring: a patch was painted for m (ok: its job took it), the flag was planted, and every frame
  painted(m, ok) { if (ok && m === this.m && this.step === 'area') this.show('drop'); }
  planted(m) { if (m === this.m && this.step === 'drop') { this.step = null; this.close(); } }
  update(m, on) {
    if (!this.m) return;
    if (m !== this.m) { this.close(); return; }
    if (this.el.hidden === on) this.el.hidden = !on;
    const now = performance.now();
    if (this.step === 'team' && now - this.t > 500) { this.t = now; this.lights(); }   // a pairing can end by itself (parked, sent away)
  }
}

export class JobRing {
  // stop: the StopSign (adopted into the right side of the docked bar); tray: the Toolbar; ctx: { fleet, sand, paint }; onPick(m, job)
  constructor({ camera, canvas, stop, tray, audio, ctx, onPick }) {
    Object.assign(this, { camera, canvas, stop: null, tray, audio, ctx, onPick });
    this.jobOf = new Map();   // machine -> the job picked for it (else defaultJob(m))
    this.prev = new Map();    // machine -> its job before the Drop spot flag was picked (the flag is a one-tap job)
    this.machine = null; this.kind = '';
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    this.el = document.createElement('div'); this.el.className = 'job-ring docked'; this.el.hidden = true;
    for (const t of ['pointerdown', 'pointerup', 'click', 'contextmenu']) {
      this.el.addEventListener(t, (e) => { e.preventDefault(); e.stopPropagation(); });
    }
    this.tagEl = document.createElement('div'); this.tagEl.className = 'jr-tag';
    this.tagImg = document.createElement('img'); this.tagImg.alt = '';
    this.tagLbl = document.createElement('span');
    this.tagEl.appendChild(this.tagImg);
    this.tagEl.appendChild(this.tagLbl);

    this.sep1 = document.createElement('div'); this.sep1.className = 'jr-sep';
    this.btnWrap = document.createElement('div'); this.btnWrap.className = 'jr-btns';
    this.sep2 = document.createElement('div'); this.sep2.className = 'jr-sep';
    this.stopWrap = document.createElement('div'); this.stopWrap.className = 'jr-stop';

    this.buttons = {};
    for (const j of Object.keys(PICS)) {
      const b = document.createElement('button');
      b.type = 'button'; b.hidden = true; b.dataset.job = j;
      b.setAttribute('aria-label', TIP[j]); b.title = TIP[j];
      b.style.setProperty('--c', COLORS[j][0]); b.style.setProperty('--d', COLORS[j][1]);
      b.innerHTML = `<img alt="" src="data:image/svg+xml,${encodeURIComponent(PICS[j])}">` + (LABEL[j] ? `<span>${LABEL[j]}</span>` : '');
      // A touch may be a swipe through the command strip. Wait for a click.
      b.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        if (!this.tray?.mobile?.compact.matches) { e.preventDefault(); this.pick(j, b); }
      });
      b.addEventListener('click', e => {
        e.preventDefault(); e.stopPropagation();
        if (this.tray?.mobile?.compact.matches || !e.detail) this.pick(j,b);
      });
      for (const t of ['pointerup', 'contextmenu']) b.addEventListener(t, (e) => { e.preventDefault(); e.stopPropagation(); });
      this.btnWrap.appendChild(b);
      this.buttons[j] = b;
    }
    this.el.appendChild(this.tagEl);
    this.el.appendChild(this.sep1);
    this.el.appendChild(this.btnWrap);
    this.el.appendChild(this.sep2);
    this.el.appendChild(this.stopWrap);
    document.body.appendChild(this.el);
    if (stop) this.mountStop(stop);
    this.small = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(max-height:540px), (max-width:560px)') : { matches: false };
    this.rects = { t: -1 };
    this._lastBottom = -1;
    this.wiz = new TaskWizard(this);   // Team: the task wizard
  }

  mountStop(stop) {
    this.stop = stop || null;
    if (!stop || !this.stopWrap) return;
    stop.adopted = true;
    if (stop.el) {
      if (stop.el.parentNode && stop.el.parentNode !== this.stopWrap && typeof stop.el.parentNode.removeChild === 'function') {
        stop.el.parentNode.removeChild(stop.el);
      }
      stop.el.style.transform = '';
      this.stopWrap.appendChild(stop.el);
    }
    if (stop.xEl && (stop.onDone || stop.xEl.parentNode)) {
      if (stop.xEl.parentNode && stop.xEl.parentNode !== this.stopWrap && typeof stop.xEl.parentNode.removeChild === 'function') {
        stop.xEl.parentNode.removeChild(stop.xEl);
      }
      stop.xEl.style.transform = '';
      this.stopWrap.appendChild(stop.xEl);
    }
  }

  // the job a tap or a painted patch does for m now (null: m has no sub-menu jobs)
  job(m) {
    const jobs = jobsFor(m);
    if (!jobs.length) return null;
    const j = this.jobOf.get(m);
    return jobs.includes(j) ? j : defaultJob(m);
  }
  isMoveMode(m) { return !!m && this.job(m) === 'move'; }
  isDrillMode(m) { return !!m && this.job(m) === 'drill'; }
  clearDriller(except = null) {
    let changed = false;
    for (const [m, j] of this.jobOf) {
      if (m && m.kind === 'driller' && m !== except && j === 'drill') {
        this.jobOf.set(m, 'move');
        changed = true;
        if (m === this.machine) this.light(m);
      }
    }
    return changed;
  }

  // the mouse cursor for m: its natural job's own picture, or the picked job's
  cursorId(m) {
    const j = this.job(m), nat = defaultJob(m);
    if (!j || j === nat || j === 'move' || j === 'work' || j === 'drill' || m.setPour || j === 'drop' || j === 'winch') return machineCursorId(m.action);
    return j;
  }
  tap(m, w) {
    const j = this.job(m), ok = tapJob(m, j, w, this.ctx);
    if (j === 'drop') this.dropped(m, ok);
    else if (j === 'drill') this.drilled(m, ok);
    return ok;
  }
  area(m, reg) {
    const j = this.job(m), ok = areaJob(m, j, reg, this.ctx);
    if (j === 'drop') this.dropped(m, ok);
    else if (j === 'drill') this.drilled(m, ok);
    else this.wiz.painted(m, ok);   // the wizard moves on to the unload spot
    return ok;
  }
  // the flag is one tap: then the ring is back on the job it had before (a soft pop as the flag goes in)
  dropped(m, ok) {
    const back = this.prev.get(m);
    if (back && back !== 'drop') this.jobOf.set(m, back); else this.jobOf.delete(m);
    this.light(m);
    if (ok && this.audio && this.audio.ready && this.audio.bonk) this.audio.bonk(0.22, 1.5);
    if (this.onPick) this.onPick(m, this.job(m));
    if (ok) this.wiz.planted(m);   // the wizard's last step is done
  }
  // Drill Well is one-shot: immediately toggle back OFF to 'move' after execution
  drilled(m, ok) {
    this.jobOf.set(m, 'move');
    this.light(m);
    if (this.audio && this.audio.ready && this.audio.tock) this.audio.tock();
    if (this.onPick) this.onPick(m, 'move');
  }

  pick(j, b) {
    const m = this.machine;
    if (!m || !jobsFor(m).includes(j)) return;
    if (b) { b.classList.add('pressed'); setTimeout(() => b.classList.remove('pressed'), 160); }
    if (this.audio && this.audio.ready && this.audio.tock) this.audio.tock();
    if (j === 'team') { if (this.wiz.m === m) this.wiz.close(); else this.wiz.start(m); return; }   // opens (or closes) the wizard, never a job
    if (j === 'drop' && this.job(m) !== 'drop') this.prev.set(m, this.job(m));
    this.jobOf.set(m, j);
    if (m.setPour) m.setPour(j);   // the mixer's drum shows the pick at once
    this.light(m);
    if (this.onPick) this.onPick(m, j);
  }
  light(m) {
    const cur = this.job(m);
    for (const [j, b] of Object.entries(this.buttons)) {
      const on = j === cur;
      if (b.classList.contains('on') !== on) { b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); }
    }
  }
  syncWorkButton(m) {
    const b = this.buttons.work;
    if (!b) return;
    const meta = (m && WORK_META[m.kind==='mobilecrane'?'crane':m.kind]) || null;
    const svg = meta ? meta.svg : PICS.work;
    const colors = meta ? meta.colors : COLORS.work;
    const label = meta ? meta.label : LABEL.work;
    const tip = meta ? meta.tip : TIP.work;
    b.setAttribute('aria-label', tip); b.title = tip;
    b.style.setProperty('--c', colors[0]); b.style.setProperty('--d', colors[1]);
    const img = b.querySelector ? b.querySelector('img') : null;
    const sp = b.querySelector ? b.querySelector('span') : null;
    if (img) img.src = svgUrl(svg);
    if (sp) sp.textContent = label;
    if (!img && !sp) b.innerHTML = `<img alt="" src="${svgUrl(svg)}">${label ? `<span>${label}</span>` : ''}`;
  }
  syncBottom() {
    const T = this.tray;
    if (T?.mobile?.compact.matches) return;
    const el = (T && T.el) || (typeof document.getElementById === 'function' ? document.getElementById('tools') : null);
    const tucked = T ? !!T.tucked : !!(el && el.classList && el.classList.contains('tucked'));
    const hidden = !!(el && el.classList && el.classList.contains('hide'));
    let bottom = 18;
    if (el && !tucked && !hidden && typeof el.getBoundingClientRect === 'function') {
      const tr = el.getBoundingClientRect();
      const vh = (typeof window !== 'undefined' && window.innerHeight) || 0;
      if (tr && Number.isFinite(tr.top) && Number.isFinite(tr.height) && tr.height > 0 && vh > 0) {
        const gap = Math.round(vh - tr.top + 12);
        if (gap > 18 && gap < vh * 0.5) bottom = gap;
      }
    }
    if (bottom !== this._lastBottom) {
      this._lastBottom = bottom;
      this.el.style.bottom = `${bottom}px`;
    }
  }

  // every frame from main (cheap: the DOM is only touched when the selected machine or tray visibility changes).
  // m: the picked machine or null; frame: truthy when positioned; hs: unused in docked mode; show: false hides
  update(m, frame, hs, show) {
    const jobs = jobsFor(m);
    const build = typeof document.getElementById === 'function' ? document.getElementById('buildPick') : null;
    const on = !!(m && frame && show && !(build && build.classList && !build.classList.contains('hide')));
    if (m !== this.machine || (m && m.kind !== this.kind)) {
      if (this.machine && this.machine.kind === 'driller' && m !== this.machine) {
        this.jobOf.set(this.machine, 'move');
      }
      this.machine = m;
      this.kind = m ? m.kind : '';
      for (const [j, b] of Object.entries(this.buttons)) { const want = jobs.includes(j); if (b.hidden === want) b.hidden = !want; }
      for (const j of jobs) { const b = this.buttons[j]; if (b) this.btnWrap.appendChild(b); }
      this.sep1.hidden = !jobs.length;
      if (m) {
        const icon = TRAY[m.tray] || TRAY[m.kind] || TRAY.excavator;
        if (this.tagImg) this.tagImg.src = svgUrl(icon);
        if (this.tagLbl) this.tagLbl.textContent = m.label || m.kind || '';
        if (jobs.includes('work')) this.syncWorkButton(m);
        this.light(m);
      }
    }
    this.wiz.update(m, on);
    if (!on) { this.shownFor = null; if (!this.el.hidden) this.el.hidden = true; return; }
    if (this.el.hidden) { this.el.hidden = false; this.rects.t = -1; }
    if (this.tray?.mobile?.compact.matches && this.shownFor !== m) {
      this.shownFor = m;
      this.buttons[this.job(m)]?.scrollIntoView({block:'nearest',inline:'nearest'});
    }
    const now = performance.now();
    if (now - this.rects.t > 300) {
      this.rects.t = now;
      this.syncBottom();
    }
  }
}
