// The foreman: the site boss who makes the machines work as one crew. Real crews run on a few simple rules (see
// crew-research.md): jobs go in order (fell trees, break rock, dig and haul, then spread, wet and roll), each machine
// goes where the ground suits it (tracks on mud, snow, wet or steep ground; wheeled trucks on firm, gentle ground), the
// digger and its trucks run a load-and-haul loop, nobody drives into a swinging excavator's reach, and every move is
// called on the radio first. This file is that boss. It never drives a machine itself: it only decides who goes
// where and when, through the same orders and team jobs a child's taps give (team.js, vehicles.js).
//
// What it runs:
//   haul crews  An excavator (or backhoe) working a painted area has a crew of dump trucks. The trucks wait in a line
//               at a queue spot just outside the swing, on firm flat ground toward where the loads go. One truck at a
//               time is called in ("back in", then "your turn" for the next); the digger holds its scoop until a truck
//               is beside it instead of spilling the sand (excavator.js asks holdDigger). A loaded truck leaves for the
//               dump spots (low, firm ground a little way off, or the quick build's pile cells). How many trucks: the
//               "match factor" a real site uses, the haul time against the loading time, and one more joins whenever
//               the digger keeps waiting with nobody in line (only free trucks, never one a child is using).
//   swing zone  While an excavator digs, a circle as wide as its reach plus its tail swing is closed to everyone but the
//               truck being loaded: a machine about to drive in stops at the edge ("wait"), the digger finishes its
//               scoop and holds, the machine goes by, and the digger answers "all clear" (vehicles.js asks swingGate).
//   phases      Before digging: rocks in the painted area are broken first (a free rock breaker; the digger holds on a
//               spot with a rock until it is broken), and standing trees are felled by a feller buncher if the fleet has
//               one (kind 'feller', src/feller.js, through its workArea: a clearly marked hook, skipped when there is no
//               feller). After digging or filling: the spoil or fill is spread (bulldozer), wetted (water truck) and
//               rolled (roller), one after the other, each waiting for the one before. Quick builds (buildjob.js) tell
//               the foreman when each part starts and ends, so it picks machines that suit the ground and calls the
//               hand-over on the radio ("your turn").
//   ground      groundCost(x, z) for route planning (nav.js): wheeled machines keep to firm, gentle ground.
//   the plan    The site manager's pickup (machines/pickup.js) drives a quick build's site (or a patch painted for it)
//               first and looks at the ground; what it found (newFound, sample: the kinds of ground and the rock layer
//               under them, how wet, standing water, how bumpy, rocks and trees lying there) is what the foreman plans
//               from, as a real crew's order of work goes: snow plowed, trees felled and rock broken first, then the
//               digger and its trucks, the spreading and the grading, the water truck only where the ground is dry
//               (and left out where it is already wet), the roller last, the finishing touches after. planBuild orders
//               a quick build's parts (buildjob.js runs them in that order); planPatch makes a painted patch's steps
//               and runs them one after the other as a chain. The plan shows as a row of picture cards
//               (sitecards.js: a machine and what it does, the step under way lit, the done ones ticked), and the
//               pickup hands each step out on the radio ("plan", "step").
//
// A child's own order always wins: a tap is never held for a truck, a machine the child sends somewhere leaves the
// crew (its team job ends, team.js), and the foreman only ever recruits free machines (team.js isFree).
// Cost: the thinking runs four times a second and touches a handful of machines; swingGate is a few multiplies per
// moving machine per frame and nothing at all when no excavator is digging. Well under 0.3 ms a frame.
//
// API: new Foreman({ sand, fleet })   fleet.foreman = foreman   update(dt)   stats (for tests)
//   holdDigger(dig) -> true: hold the next scoop          holdTruck(truck) -> true: the truck waits in line (readyTick)
//   swingGate(m, d, dh) -> 0 stop at the swing zone's edge, 1 go on (moveBy)   groundCost(m) -> (x, z) => extra cost
//   phaseStart(job, part, machines), phaseEnd(job, part, state) (buildjob.js)   order(kinds, near), cost(m, x, z)
//   roleOf(truck) -> 'queue' | 'load' | 'haul' | null (tests)
//   newFound(), sample(region, cells, found), surveyNow(region) -> found (the plan's findings, see "the plan" above)
//   planBuild(job, found) -> { pre, drop, damp, order } (buildjob.js)   planPatch(region, found, pickup) -> plan
//   showPlan(cards, boss) -> plan, plan (the cards shown now, or null; .cards [{ m, act, state, who }] for tests)
import { Region } from './region.js';
import { SiteCards } from './sitecards.js';
import { isFree, greet, areasOf, YIELD, depotOf, depotDump, areaKind, pileKind, pileHasEnough, pileStocked, keptOff } from './team.js';
import { GROUND } from './materials.js';
import { dropFor, sandSpots, showAuto, hideAuto, pileAxes } from './teamup.js';   // the team's unload flag, planted by the child (jobring.js Drop spot)
import { logOrder } from './orderlog.js';   // (row 47) the grown-up's order log
import { overlapAt, hit } from './contact.js';
import { moverOf } from './ground.js';
import { profileOf, driveTime } from './machines/profile.js';   // (row 104) each machine's measured size, drive and reach
import { loadLat } from './machines/truckbase.js';   // (row 87) how far out a truck stands to be loaded
import { snapGoal } from './nav.js';   // (row 91) a goal moved to the nearest spot the machine can stand on
import { haulRoad, backRoad } from './haulloop.js';   // (row 91) the haul loop's road out to the tip and way back
import { playlog } from './playlog.js';
import { RightOfWay } from './rightofway.js';   // (row 108) who goes first where machines want the same space
import { onFresh } from './machines/pump.js';   // (row 48) concrete still setting

const TICK = 0.25;                 // seconds between the foreman's looks at the site
const STUCK_T = 2;                 // seconds without getting anywhere before a driving machine backs out (stuckTick)
const NOGO_T = 45;                 // how long it keeps clear of the spot it got stuck on
const SWING_R = 5.7;               // excavator reach (4.6) plus tail swing and a little room
const QUEUE_D = SWING_R + 3.4;     // trucks wait this far from the digger
const SLOT_GAP = 4.6;              // between trucks waiting in line
const NEAR = 46;                   // machines further than this are not asked to join
const HOLD_COMING = 40;            // seconds the digger holds for a truck on its way
const HOLD_NONE = 14;              // ... when every truck is away hauling (then it tips beside itself)
const PATIENCE = 20;               // after a wait that came to nothing, seconds the digger digs on without waiting again
const WAIT_MAX = 8;                // seconds a machine waits at the swing zone's edge before it goes on anyway
const LOAD_T = 22;                 // seconds to load a dump truck (three excavator scoops)
const TRUCK_V = 1.8;               // a dump truck's usual speed on site, units per second
const MAX_TRUCKS = 3;
const BACK_IN_T = 8;               // row 91: seconds a truck takes over its drive in to swing round and back in
const JITTER = 0.6;                // ... and each truck waits up to this far off its place in line, its own way
const KEEP_T = 1.5;               // seconds between the foreman's looks for machines standing about in the crew's way
const STOCK_T = 4;        // how often the depot's piles are looked at (row 62)
const SHORT_HAUL = 10;   // a pile closer than this to the digger: no extra truck for a wait (they only jam the rim)
const SEP = SWING_R * 2;           // two diggers on one site keep this far apart (each its own face, swings never meet)
const SNOW = 4, MUD = 5, ROCK = 6, RED_ROCK = 7;   // sim.js ground kinds
// the machines each step of a plan (and the spread, wet and roll after a dig or a fill) is given to
const STEP_KINDS = { spread: ['bulldozer'], wet: ['watertruck'], roll: ['roller'], logs: ['logtruck'], grade: ['grader'],
  plow: ['snowplow'], fell: ['feller'], break: ['rockbreaker'], dig: ['excavator', 'backhoe'] };
const HIGH = 0.22;                 // a painted patch's spots this much over its middle height are dug down first
const BUMPY = 0.45;                // ground that rises and falls more than this across a patch gets dug and spread
const DRY = 0.22, WET = 0.5;       // mean moisture under DRY: the water truck wets it before rolling; over WET: no water
// the order a quick build's parts start in, by kind (foreman.js orderParts): clearing, earthwork, water, roller, last touches
const CLASS = { pre: 0, dig: 1, bring: 1, fill: 1, push: 1, grade: 1, pour: 1, spoil: 1, water: 2, wet: 2, spring: 2, roll: 3, props: 4, trees: 4 };
// the picture on a card for each step of a plan (sitecards.js ACTS)
const ACT = { spread: 'push', wet: 'wet', roll: 'roll', grade: 'grade', plow: 'plow', fell: 'fell', break: 'break', dig: 'dig', logs: 'logs' };
// a truck's own small offset from its place in line (the same each time for that truck)
const jitterOf = (t) => {
  if (t._fmJit) return t._fmJit;
  let h = 2166136261;
  for (const ch of String(t.label || t.kind) + (t.id ?? '')) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const a = ((h >>> 0) % 1000) / 1000 * Math.PI * 2, r = JITTER * (0.4 + 0.6 * (((h >>> 10) % 1000) / 1000));
  return (t._fmJit = { x: Math.cos(a) * r, z: Math.sin(a) * r });
};
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const wrapA = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const asleep = (m) => m.state === 'asleep' || m.state === 'sleeping';
const CREEP_IN = 3.3, CREEP_OUT = 4.1;   // creepToReach: where a truck's bed sits well in a digger's dump reach
const BH_CREEP_OUT = 2.95;   // creepToReach for a backhoe: a bed's middle nearer its hoe's pivot than this (it tips each
                            // bucketful over its own spot on the bed and only up to 3.5 m out: a bed's middle at 3.2 m, which
                            // truckbase bedNear calls near, had the hoe hold its bucket for good)
const GO_NEAR = 1.5, GO_TRIES = 4, GO_WAIT = 2;   // goTick: near enough, retries, seconds between them
const tracked = (m) => m.kind === 'excavator' || !!(m.spec && (m.spec.steer === 'track'));

// a painted region kept quiet: machines work it, but no orange paint is shown for it (the foreman's own areas)
function quiet(reg) {
  for (const c of reg.list) { reg.want[c] = 0; reg.cur[c] = 0; }
  reg.easing = false; reg.fadeV++;
  return reg;
}
function copyRegion(a) { return a.minus(new Region(a.size, a.ox, a.oz)); }

// where a machine stuck against something backs out to: it tries straight back and back on part lock either way,
// in short steps, and takes the way that stays clear the longest (up to 2.8 m); dir is the way it was going
function backOutPoint(m, dir) {
  const p = m.root.position, R = (m.spec && m.spec.steer === 'wheel' && m.spec.turnR) || 0;
  let best = null, bl = -1;
  for (const k of R ? [0, 0.6, -0.6] : [0]) {
    let x = p.x, z = p.z, h = m.heading, l = 0;
    while (l < 2.8) {
      const dh = -dir * 0.4 * k / (R || 1), mh = h + dh / 2;
      const nx = x - Math.sin(mh) * dir * 0.4, nz = z - Math.cos(mh) * dir * 0.4;
      if (m.collides && m.collides(nx, nz, h + dh)) break;
      x = nx; z = nz; h += dh; l += 0.4;
    }
    if (l > bl + 0.3) { bl = l; best = [x, z, l]; }
  }
  return bl >= 0.8 ? best : [p.x - Math.sin(m.heading) * dir * 2.5, p.z - Math.cos(m.heading) * dir * 2.5, bl];
}

export class Foreman {
  constructor({ sand, fleet }) {
    this.sand = sand; this.fleet = fleet;
    this.t = 0; this.acc = 0; this.now = 0;
    this.crews = new Map();          // digger -> crew
    this.zones = [];                 // live swing zones { owner, x, z, r }
    this.lastZone = new Map();       // digger -> its zone, kept after it stops swinging (who is passing through)
    this.chains = [];                // follow-up phases: spread, wet, roll
    this.fills = new Map();          // dump truck -> the painted area it is filling
    this.builds = new Map();         // quick build job -> { last: machines of the part that ended last }
    this.plan = null;                // the plan shown as picture cards (sitecards.js), or null
    this.cards = null;               // the cards (made the first time a plan shows)
    this._g = {};
    this.stats = { crews: 0, backins: 0, turns: 0, joins: 0, holds: 0, swingWaits: 0, clears: 0, breaks: 0, fells: 0, phases: [], ms: 0, ticks: 0,
      plans: 0, steps: [], stuck: 0, unstuck: [] };
    this.crewOfM = new Map();
    this.row = new RightOfWay(fleet, (m) => this.crewOfM.get(m));   // (row 108) right of way
  }

  // ------------------------------------------------------------------ the ground
  // how the ground at (x, z) is for driving: { kind, firm, slope }
  ground(x, z) {
    const s = this.sand, g = this._g;
    if (!s.inside(x, z, 0.8)) { g.kind = 0; g.firm = 0.6; g.slope = 0; return g; }
    s.groundFeel(x, z, g);
    g.kind = s.materialAt(x, z);
    const e = 0.7;
    const sx = (s.heightAt(x + e, z) - s.heightAt(x - e, z)) / (2 * e), sz = (s.heightAt(x, z + e) - s.heightAt(x, z - e)) / (2 * e);
    g.slope = Math.hypot(sx, sz);
    return g;
  }
  // how well machine m goes on the ground at (x, z): 1 fine, down toward 0 for wheels on mud, snow, soft or steep
  goes(m, x, z) {
    const g = this.ground(x, z);
    if (tracked(m)) return g.slope > 0.9 ? 0.5 : 1;   // tracks float on soft ground and grip in mud and snow
    let s = 1;
    if (g.kind === MUD) s *= 0.35;
    else if (g.kind === SNOW) s *= m.kind === 'snowplow' ? 1 : 0.55;
    if (g.firm < 0.42) s *= 0.4 + g.firm;
    if (g.slope > 0.32) s *= clamp(1 - (g.slope - 0.32) * 2.2, 0.25, 1);
    return s;
  }
  // a cost multiplier for sending m to work at (x, z) (1 = suits it)
  cost(m, x, z) { return 1 / Math.max(0.25, this.goes(m, x, z)); }
  // machine kinds in the order to try them for work at `near`: on poor ground, tracked kinds first
  order(kinds, near) {
    if (!near || kinds.length < 2) return kinds;
    const g = this.ground(near.x, near.z);
    const poor = g.kind === MUD || g.kind === SNOW || g.firm < 0.42 || g.slope > 0.32;
    if (!poor) return kinds;
    const has = (k) => this.fleet.find((m) => m.kind === k);
    return kinds.slice().sort((a, b) => { const A = has(a), B = has(b); return (A && tracked(A) ? 0 : 1) - (B && tracked(B) ? 0 : 1); });
  }
  // route planning (nav.js): extra cost per unit driven at (x, z) for a wheeled machine (mud, snow, soft, steep)
  groundCost(m) {
    if (tracked(m)) return null;
    // one look per metre square: a route search asks about the same ground many times
    const memo = new Map();
    return (x, z) => {
      const key = Math.floor(x) * 4096 + Math.floor(z);
      let c = memo.get(key);
      if (c === undefined) { const g = this.goes(m, Math.floor(x) + 0.5, Math.floor(z) + 0.5); c = g >= 0.95 ? 0 : (1 - g) * 2.2; memo.set(key, c); }
      return c;
    };
  }

  // ------------------------------------------------------------------ once a frame
  update(dt) {
    this.acc += dt;
    if (this.acc < TICK) return false;
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    this.acc = 0; this.now += TICK;
    this.zonesTick();
    for (const m of this.fleet) if ((m.kind === 'excavator' || m.kind === 'backhoe') && m.root) this.crewTick(m);
    for (const [d, C] of this.crews) if (!this.fleet.includes(d)) this.crews.delete(d);
    this.fillTick();
    for (let i = this.chains.length - 1; i >= 0; i--) if (this.chainTick(this.chains[i])) this.chains.splice(i, 1);
    this.planTick();
    this.crewOfM.clear();
    for (const [d, C] of this.crews) { this.crewOfM.set(d, C); for (const t of C.trucks) this.crewOfM.set(t, C); }
    this.row.tick(this.now);
    this.stuckTick();
    this.goTick();
    this.dropTick();
    if ((this.keepT = (this.keepT || 0) - TICK) <= 0) { this.keepT = KEEP_T; this.keepClear(); }
    if ((this.stockT = (this.stockT || 0) - TICK) <= 0) { this.stockT = STOCK_T; this.restock(); }
    this.stats.ticks++;
    if (t0) this.stats.ms += performance.now() - t0;
    return false;   // the foreman never keeps the picture drawing by itself
  }

  // ------------------------------------------------------------------ a move that gave up short
  // A machine sent somewhere by the child (goTo) whose last leg was blocked a few times, or whose end spot was taken
  // just then, ends the drive and stands short of its goal for good (machine.js driveStep; gap seeds 12 and 14: a truck
  // 15 m short, a loader 6 m short). The foreman sends it on again a few seconds later, planning afresh from where it
  // stands, a few times at most, by when whatever was in the way has usually moved on.
  goTick() {
    for (const m of this.fleet) {
      if (!m.root || m.prop || m.fixed || typeof m.goTo !== 'function') continue;
      const T = m.target, G = m._goG, p = m.root.position;
      if (T?.backIn) { m._goG=null;continue; } // tail target, never reissue as a cab move
      if (T && T.go) {
        if (!G || Math.hypot(G.x - T.x, G.z - T.z) > 0.5) m._goG = { x: T.x, z: T.z, tries: 0, t: 0, lx: p.x, lz: p.z };
        else { G.t = 0; G.lx = p.x; G.lz = p.z; }
        continue;
      }
      if (!G) continue;
      // lifted and set down somewhere else (a reset, a parent putting it back): not a drive that gave up
      const jump = Math.hypot(p.x - G.lx, p.z - G.lz) > 3; G.lx = p.x; G.lz = p.z;
      if (jump) { m._goG = null; continue; }
      // something else to do now (a job, a work order, the child's next order, helping, parked): this move is over
      if (T || m.job || m.helping || m.parked || (m.orders && m.orders.length)) { m._goG = null; continue; }
      if ((m.steps && m.steps.length) || !(m.state === 'ready' || asleep(m))) continue;
      if (Math.hypot(G.x - p.x, G.z - p.z) < GO_NEAR || G.tries >= GO_TRIES) { m._goG = null; continue; }
      if ((G.t += TICK) < GO_WAIT) continue;
      const tries = G.tries + 1;
      if (m.goTo({ x: G.x, z: G.z })) { this.stats.goRetries = (this.stats.goRetries || 0) + 1; if (m._goG) { m._goG.tries = tries; m._goG.t = 0; } }
      else m._goG = null;
    }
  }

  // ------------------------------------------------------------------ stuck on the ground (row 70)
  // Eddie: "some machines are getting stuck on cliff or rock". A machine on a drive that has not got anywhere for
  // STUCK_T (not moved a third of a metre, not got nearer its goal) with no other machine beside it is stuck on the
  // ground itself: it backs out to where it was a few metres ago, keeps clear of the spot ahead of it for a while (its
  // own noGo, which the planners in nav.js and travel.js read) and plans its way again. Traffic (another machine right
  // there) is left to giving way; work passes (a dozer pushing into a heap) and shuffles of its own are left alone.
  stuckTick() {
    const g = this._g;
    for (const m of this.fleet) {
      if (!m.root) continue;
      if (m._noGo && m._noGo.length) m._noGo = m._noGo.filter((o) => o.until > this.now);
      const p = m.root.position, s = m.steps && m.steps[0];
      const W = m._stk || (m._stk = { x: p.x, z: p.z, t: 0, bd: Infinity, step: null, tries: 0 });
      const driving = s && s.k === 'drive' && !s.hold && !s.work && !s.backout && !s.giveWay && !s.aside && !s.search && !m.parked && !asleep(m) && (s.t || 0) > 1;
      if (!driving || W.step !== s) { W.step = driving ? s : null; W.t = 0; W.x = p.x; W.z = p.z; W.h = m.heading; W.bd = Infinity; if (!driving) W.tries = 0; continue; }
      if (this.now - (m._freshT ?? -9) < 1) { W.t = 0; continue; }   // waiting at the edge of a fresh pour (freshGate)
      if (this.row.waiting(m)) { W.t = 0; continue; }   // waiting its turn for the space ahead (row 108)
      const gd = Math.hypot(s.x - p.x, s.z - p.z);
      // getting somewhere: a third of a metre, nearer the goal, or turning (a crawler pivoting round on the spot)
      const dh = Math.abs(Math.atan2(Math.sin(m.heading - (W.h ?? m.heading)), Math.cos(m.heading - (W.h ?? m.heading))));
      if (Math.hypot(p.x - W.x, p.z - W.z) > 0.35 || gd < W.bd - 0.3 || dh > 0.3) { W.x = p.x; W.z = p.z; W.h = m.heading; W.bd = Math.min(W.bd, gd); W.t = 0; continue; }
      if ((W.t += TICK) < STUCK_T) continue;
      W.t = 0;
      const rad = m.radius || 1.6;
      // (row 80) the tower crane never moves off: pressed against its footing is stuck like against a rock, not traffic
      if (this.fleet.some((o) => o !== m && o.root && !o.prop && !o.fixed && Math.hypot(o.root.position.x - p.x, o.root.position.z - p.z) < rad + (o.radius || 1.6) + 0.6)) continue;
      // what it is up against: the ground just ahead of the way it was going
      // which way it was pushing: toward whatever last stopped it, else the way the wheels were turning
      let dir = m.reversing ? -1 : 1;
      const bk = m.blocker, bp = bk && (bk.root ? bk.root.position : bk.x !== undefined ? bk : null);
      if (bp && Math.hypot(bp.x - p.x, bp.z - p.z) < rad + (bk.radius || 1) + 1.5) dir = (bp.x - p.x) * Math.sin(m.heading) + (bp.z - p.z) * Math.cos(m.heading) >= 0 ? 1 : -1;
      const fx = Math.sin(m.heading) * dir, fz = Math.cos(m.heading) * dir;
      const ax = p.x + fx * (rad * 0.9 + 0.6), az = p.z + fz * (rad * 0.9 + 0.6);
      let cause = 'stuck';
      const G = m.sand && m.sand.ground;
      if (G && typeof G.at === 'function') {
        const mv = moverOf(m);
        G.at(ax, az, g);
        if (g.obstacle === 2) cause = 'boulder';
        else if (g.slope > mv.maxSlope) cause = 'cliff';
        else if (g.water > mv.maxWade) cause = 'water';
        else if (G.at(p.x, p.z, g).slope > mv.maxSlope * 0.8) cause = 'slope';
      }
      // pressing into something a few metres short of the goal with the ground itself fine: as near as it gets (a goal
      // its body can't stand on, beside logs or a heap); backing out and coming in again would only shuffle (cr_logs)
      const close = cause === 'stuck' && gd < 5;
      // the tries count on the drive itself: the back-out between them is a step of its own
      s._stuckN = (s._stuckN || 0) + 1;
      if (close || s._stuckN > 2) {
        // the same drive stuck again and again: stop calmly where it is rather than keep trying
        s.done = true; W.tries = 0;
        if (close) { this.stats.closeStops = (this.stats.closeStops || 0) + 1; continue; }
        playlog.event('stuck', { machine: m.label || m.kind, x: +p.x.toFixed(1), z: +p.z.toFixed(1), cause, gaveUp: true });
        continue;
      }
      (m._noGo || (m._noGo = [])).push({ x: ax, z: az, r: Math.max(1.2, rad * 0.8), until: this.now + NOGO_T });
      // back away from it: straight back, or back on a part lock either way, whichever stays clear the longest
      let [bx, bz, bl] = backOutPoint(m, dir), back = true;
      if (bl < 0.8) { const o = backOutPoint(m, -dir); if (o[2] > bl) { [bx, bz] = o; back = false; } }   // boxed in behind: out the other way
      if (m.clampXZ) [bx, bz] = m.clampXZ(bx, bz);
      // a leg of a planned route goes (it may lead over the very spot): the drive it was part of plans again from there
      while (m.steps[0] && m.steps[0].leg) m.steps.shift();
      const nx = m.steps[0];
      if (nx && nx.k === 'drive') { nx.route = null; nx.search = null; nx.legsDone = false; nx.replan = true; nx.turned = 0; nx.wide = true; }   // replan: legs only for a drive that got stuck (machine.js); wide: its new plan may look far round (nav.js)
      m.steps.unshift({ k: 'drive', x: bx, z: bz, rev: back === (dir > 0), tol: 0.6, maxT: 7, noRoute: true, backout: true, touch: true });
      m.v = 0; m.drive = null; m.kf = 0; m.kt = 0; m.esc = null; m.blockT = 0;   // no wriggle left over from the drive it was stuck on
      m._replan = true;   // a long drive across the preserve (travel.js) plans again round the spot
      this.stats.stuck++;
      if (this.stats.unstuck.length < 40) this.stats.unstuck.push({ m: m.label || m.kind, cause, x: +p.x.toFixed(1), z: +p.z.toFixed(1), t: +this.now.toFixed(1) });
      playlog.event('stuck', { machine: m.label || m.kind, x: +p.x.toFixed(1), z: +p.z.toFixed(1), cause });
    }
  }

  // a truck bringing sand to a build tips at its spots in turn: before it takes the next, the foreman puts first one
  // that nobody stands on, outside every digger's swing, and not where another truck is tipping (row 70, Eddie:
  // "it's like all of them are ... not talking or coordinating"); the nearest such spot to the truck, so it does not
  // cross the site to a far one
  dropTick() {
    for (const t of this.fleet) {
      const j = t.job, Zs = t.dumpZone;
      if (t.kind !== 'dumptruck' || !j || j.kind !== 'bring' || !j.build || !Zs || Zs.length < 2 || t.hauling()) continue;
      const n = Zs.length, i0 = t.dumpNext % n, p = t.root.position;
      const busy = (z) => {
        for (const Z of this.zones) if (Z.owner !== t && Math.hypot(z.x - Z.x, z.z - Z.z) < Z.r + 0.5) return true;
        for (const o of this.fleet) {
          if (o === t || !o.root || o.prop || o.kind === 'worker') continue;
          const op = o.root.position;
          if (Math.hypot(z.x - op.x, z.z - op.z) < (o.radius || 1.6) + (t.radius || 1.6) * 0.7 + 0.4) return true;
          const g = o.kind !== 'dumptruck' ? null : o.target && o.target.haul ? o.target : o.orders && o.orders.find((q) => q.haul);
          if (g && Math.hypot(z.x - g.x, z.z - g.z) < 2.5) return true;
        }
        return false;
      };
      if (!busy(Zs[i0])) continue;
      let best = -1, bd = Infinity;
      for (let k = 1; k < n; k++) {
        const i = (i0 + k) % n, z = Zs[i];
        if (busy(z)) continue;
        const d = Math.hypot(z.x - p.x, z.z - p.z);
        if (d < bd) { bd = d; best = i; }
      }
      if (best < 0) continue;
      const a = Zs[i0]; Zs[i0] = Zs[best]; Zs[best] = a;
      this.stats.dropSwaps = (this.stats.dropSwaps || 0) + 1;
    }
  }

  say(kind, a, b) { const R = this.fleet.radio; if (R && a && b && a !== b) R.event(kind, a, b); }

  // ------------------------------------------------------------------ haul crews
  working(d) {
    if (!d.area || d.parked || d.parkWanted || asleep(d)) return false;
    if (d.target && d.target.area) return true;
    return d.orders.some((o) => o.area);
  }
  crewTick(d) {
    let C = this.crews.get(d);
    const busy = this.working(d);
    if (!C) {
      if (!busy) return;
      C = { dig: d, trucks: [], actives: [], called: false, side: null, zone: null, build: false, slots: [], qAt: null, qT: 0,
        holdT: 0, waitAcc: 0, want: 1, recruitT: 2, loads: 0, breaker: null, rocks: [], feller: null, t: 0 };
      this.crews.set(d, C);
      this.stats.crews++;
      this.beforeDig(C);
    }
    C.t += TICK;
    C.trucks = this.fleet.filter((m) => m.kind === 'dumptruck' && m.job && m.job.kind === 'away' && m.job.mate === d);
    for (const t of C.trucks) {
      // a load landing (the bed tipped): one more for the spread afterwards
      if (t.tilt > 0.3 && !t._fmTip) { t._fmTip = true; C.loads++; }
      else if (t.tilt < 0.05) t._fmTip = false;
      // a truck sent to the lead-in point (row 86) that got its last scoop meanwhile goes straight off to tip, not to
      // the lead-in point first (that detour left the digger holding a full bucket with no truck coming)
      const s0 = t.steps && t.steps[0];
      if (s0 && s0.stage && this.role(C, t) === 'haul') { t.steps.length = 0; t.drive = null; t.v = 0; t.state = 'ready'; t.helpT = 0; }
    }
    if (!busy) {
      // the digging is over: the trucks take their last loads away by themselves (team.js); then the spoil is spread
      if (C.trucks.some((t) => t.load > 5 || (t.hauling && t.hauling()))) return;
      this.crews.delete(d);
      hideAuto(d);
      if (!C.build && C.zone && C.loads >= 2) this.chain(this.spotsRegion(C.zone), ['spread', 'roll'], d, 'spoil');
      return;
    }
    // where the loads go: the quick build's pile cells as they are; otherwise low, firm ground a truck can reach
    const lead = C.trucks[0];
    const fk = ((d.dropAt && d.dropAt.v) || 0) + ':' + ((lead && lead.dropAt && lead.dropAt.v) || 0);
    if (C.flagKey !== undefined && C.flagKey !== fk && !C.build) C.zone = null;   // a flag planted, moved or taken away
    C.flagKey = fk;
    if (lead && !C.zone) {
      C.build = !!lead.job.build;
      const z = C.build ? null : this.dumpSpots(d, lead);
      if (z) { lead.dumpZone = z; lead.dumpNext = 0; }
      C.zone = lead.dumpZone;
      C.want = this.matchTrucks(d, C.zone, C);
    }
    if (C.build && lead && lead.dumpZone && lead.dumpZone !== C.zone) C.zone = lead.dumpZone;   // the build moved its pile
    for (const t of C.trucks) if (C.zone && t !== lead && !t.job.build && t.dumpZone !== C.zone && !(t.hauling && t.hauling())) t.dumpZone = C.zone;
    // the line: re-placed when the digger has moved on
    const p = d.root.position, T = d.target || p;
    if (!C.qAt || Math.hypot(T.x - C.qAt.x, T.z - C.qAt.z) > 3.5 || (C.qT -= TICK) <= 0) this.placeQueue(C);
    // who is called in. Double-side loading, as on a real site: a truck each side of the digger, so the bucket always
    // has a bed to tip into while the other truck pulls out and the next one comes in. Only one truck moves in at a
    // time: the next is called once the one before is in place. A truck stays called in until it is full and leaves.
    C.actives = C.actives.filter((t) => C.trucks.includes(t) && !t.parked && this.role(C, t) !== 'haul');
    const arriving = C.actives.some((t) => t.state !== 'ready' || !this.inReach(d, t));
    C.arriveT = arriving ? (C.arriveT || 0) + TICK : 0;
    // (a truck still shuffling into place after a few seconds: the next one may come in on the other side meanwhile)
    // a backhoe loads only its own truck (backhoe.js dumpReady: helping or haulMate), so one truck at a time is called
    // in and that truck is made its haulMate; the others wait their turn in the line (a truck beside it that it never
    // loads, while its haulMate stands in the line, held its bucket up for minutes)
    const oneMate = d.kind === 'backhoe';
    // row 91 (Eddie: "get in a line to receive payload, and then go dump it ... maybe one at a time instead of all at
    // once"): the line is kept in the order the trucks came back to it, and they come in one at a time: the next truck
    // is called only once the one being loaded stands in place, in reach, and has no longer left to fill than the next
    // one takes to drive over and back in (its profile's drive time, row 104), so it is in place as the first one
    // leaves and the bucket never waits; and not while a full truck is still pulling out close by
    this.lineTick(C);
    const first = C.actives[0];
    if (first && this.inReach(d, first)) {
      // how fast the digger fills a bed here (sand a second, while a truck stands in reach), smoothed
      const load = first.load || 0;
      if (C.rateAt?.t !== first || load < C.rateAt.load) {
        C.rateAt = { t:first, load, start:this.now };
      } else {
        // Count the whole scoop cycle including curl, swing and return,
        // rather than extrapolating a burst of grains to a full second.
        const seconds = this.now-C.rateAt.start;
        if (seconds>=4 && load>C.rateAt.load) {
          const observed=(load-C.rateAt.load)/seconds;
          C.rate=.8*(C.rate || first.fillAt()/LOAD_T)+.2*observed;
        }
      }
    } else C.rateAt=null;
    const nextOk = !first || (!oneMate && first.state === 'ready' && this.inReach(d, first) && first.load>=first.fillAt()*.55 && this.fillLeft(C, first) <= this.pullIn(C, d, C.line[0]));
    const leaving = C.trucks.some((t) => (Math.abs(t.v) > .12*(t.dt || 1/60) || t.steps?.[0]?.loop === 'haul') && this.role(C, t) === 'haul' && Math.hypot(t.root.position.x - p.x, t.root.position.z - p.z) < 9);
    C.leaveT = leaving ? (C.leaveT || 0) + TICK : 0;
    if (C.actives.length < (oneMate ? 1 : 2) && nextOk && (!leaving || C.leaveT > 6) && (!arriving || C.arriveT > 5)) {
      // (the truck that has waited longest: first come, first served, so a truck parked by the digger is never passed over
      // for ones that came after it; trucks that joined together, as at the start, nearest first)
      let best = null, bw = Infinity, bd = Infinity;
      for (const t of C.line) {
        if (t._loop?.stage==='back' && t.steps?.length>1) continue;
        if (t.parked || asleep(t) || this.full(t) || this.now < (t._fmBench || 0)) continue;
        const q = t.root.position, dd = Math.hypot(q.x - p.x, q.z - p.z), w = t._lineAt ?? this.now;
        if (w < bw - 0.5 || (Math.abs(w - bw) <= 0.5 && dd < bd)) { bw = Math.min(bw, w); bd = dd; best = t; }
      }
      if (best) {
        // its side: the side of the digger it is on now (no driving round), or the other one if a truck is loading there
        const other = C.actives[0], S = C.side || { x: 1, z: 0 }, q = best.root.position;
        const k = (q.x - p.x) * S.x + (q.z - p.z) * S.z < 0 ? -1 : 1;
        let side = { x: S.x * k, z: S.z * k };
        if (other && other.job.side && other.job.side.x * side.x + other.job.side.z * side.z > 0) side = { x: -side.x, z: -side.z };
        // a side whose loading spot is taken by something that stays put (the tower crane, a rock, a machine standing
        // about, the other digger): the other side, if that one is open and nobody loads there
        else if (!this.spotOpen(d, best, side) && (!other || !other.job.side) && this.spotOpen(d, best, { x: -side.x, z: -side.z })) side = { x: -side.x, z: -side.z };
        best.job.side = side;
        C.actives.push(best);
        // a truck on its way to the line: let it come straight in (its drive to the line is dropped)
        if (best.steps && best.steps[0] && best.steps[0].queue) { best.steps.length = 0; best.drive = null; best.v = 0; best.state = 'ready'; best.helpT = 0; }
        best._fmCalled = false; best._fmCallT = this.now;
      }
    }
    if (oneMate && C.actives[0] && d.haulMate !== C.actives[0]) d.haulMate = C.actives[0];
    // the call: once the truck is near enough to hear it (a far truck is still driving over from where it was)
    for (const A of C.actives) {
      if (A._fmCalled || Math.hypot(A.root.position.x - p.x, A.root.position.z - p.z) > 16) continue;
      A._fmCalled = true;
      if (C.called) { this.say('turn', d, A); this.stats.turns++; } else { this.say('backin', d, A); this.stats.backins++; }
      C.called = true;
    }
    // a called truck that cannot get in (a tree, a bank or the digger itself in the way): after a while it tries the
    // other side, then wherever the truck itself thinks best, instead of nudging at the same spot for ever
    for (const A of C.actives) {
      const q = A.root.position, w = A._fmStuck || (A._fmStuck = { x: q.x, z: q.z, t: 0, tries: 0 });
      if (this.inReach(d, A)) {
        w.tries = 0; w.t = 0;
        // how long the call to in place took (row 91: the next truck is called that long before it is wanted)
        if (A._fmCallT != null) { const took = Math.min(60, this.now - A._fmCallT); C.pullT = C.pullT ? C.pullT * 0.7 + took * 0.3 : took; A._fmCallT = null; }
        // row 86: backing in, bed already under the arm and the last metre to go: it stops there, as a driver does when
        // the operator waves. (Before, the last few centimetres to the planned spot went back and forth two or three
        // times while the digger had moved on a little since the plan.)
        const s0 = A.steps && A.steps[0], T = d.target;
        if (s0 && s0.rear && A.reversing && Math.hypot(s0.x - q.x, s0.z - q.z) < 1 && !(T && Math.hypot(T.x - q.x, T.z - q.z) < 2.6)) {
          A.steps.length = 0; A.drive = null; A.v = 0; A.state = 'ready'; A.reversing = false; A.helpT = 0;
          this.stats.goodEnough = (this.stats.goodEnough || 0) + 1;
        }
        continue;
      }
      if (Math.hypot(q.x - w.x, q.z - w.z) > 0.5) { w.x = q.x; w.z = q.z; w.t = 0; continue; }
      if ((w.t += TICK) < 8) continue;
      w.t = 0; w.tries++;
      if (A.steps && A.steps.length && A.state === 'driving') { A.steps.length = 0; A.drive = null; A.v = 0; A.state = 'ready'; A.helpT = 0; }
      const flip = A.job.side && { x: -A.job.side.x, z: -A.job.side.z };
      const otherSide = C.actives.find((o) => o !== A && o.job.side);
      if (w.tries === 1 && flip && !otherSide && this.spotOpen(d, A, flip)) { A.job.side = flip; continue; }
      // still cannot get in: it steps back into the line for a while and the next truck is called (a real crew does
      // not leave the digger waiting on one truck wedged against the crane); the digger digs on meanwhile
      C.actives = C.actives.filter((o) => o !== A);
      A.job.side = null; A._fmCalled = false; A._fmBench = this.now + 25; w.tries = 0;
      C.noHoldUntil = Math.max(C.noHoldUntil || 0, this.now + 12);
      this.stats.benched = (this.stats.benched || 0) + 1;
    }
    // the digger keeps waiting with nobody in line: one more truck (a real site's "under-trucked" loader)
    if (d.state === 'holding' && d.waitTruck) { C.holdT += TICK; C.waitAcc += TICK; } else C.holdT = 0;
    const queued = C.trucks.some((t) => this.role(C, t) === 'queue');
    if ((C.recruitT -= TICK) <= 0 && C.trucks.length < MAX_TRUCKS && (C.trucks.length < C.want || (C.waitAcc > 6 && !queued && !(C.haulD < SHORT_HAUL)))) {
      C.recruitT = 4;
      const t = this.pick(['dumptruck'], p.x, p.z, (m) => m.load < m.capacity * 0.1 && !!m.haulAway);
      if (t) { this.join(t, C); C.waitAcc = 0; }
    }
    this.breakTick(C);
  }
  // the trucks a real site would put on this digger: how long a truck's round trip takes against its loading time
  matchTrucks(d, zone, C = null) {
    if (!zone || !zone.length) return 1;
    let x = 0, z = 0;
    for (const s of zone) { x += s.x; z += s.z; }
    x /= zone.length; z /= zone.length;
    const p = d.root.position, dist = Math.hypot(x - p.x, z - p.z);
    if (C) C.haulD = dist;
    const load = LOAD_T * 46 / (YIELD[d.kind] || 46);   // a smaller bucket takes longer to fill a bed
    const cycle = load + 2 * dist / TRUCK_V + 14;   // load, there and back, tip and turn
    return clamp(Math.ceil(cycle / load), 1, MAX_TRUCKS);
  }
  role(C, t) {
    if (t.tilt > 0.02 || (t.hauling && t.hauling()) || this.full(t)) return 'haul';
    // (row 91: on the road out to the tip, or about to back up to it, with sand in the bed)
    const L = t._loop;
    if (L && L.crew === C && (L.stage === 'haul' || L.stage === 'tip') && t.load > t.capacity * 0.1) return 'haul';
    return C.actives.includes(t) ? 'load' : 'queue';
  }
  // full enough to go (row 91: a bed a scoop's dribble short of its mark goes too; one that stayed a hair under it waited
  // beside the digger for good, the digger unable to top it up)
  full(t) { return t.load >= t.fillAt() - Math.max(2, t.capacity * 0.03); }
  // seconds left to fill truck t at the digger's rate here (row 91; at first a rate from LOAD_T)
  fillLeft(C, t) {
    const need = Math.max(0, t.fillAt() - (t.load || 0)), rate = Math.max(C.rate || t.fillAt() / LOAD_T, t.fillAt() / (LOAD_T * 4));
    return need / rate;
  }
  // seconds for truck t to come from where it waits to its loading spot and back in (its profile, row 104)
  pullIn(C, d, t) {
    if (!t) return 0;
    if (C.pullT) return C.pullT;
    const P = profileOf(t), q = t.root.position, side = C.side || { x: 1, z: 0 }, S = this.loadSpot(d, side, t);
    if (!P) return Math.hypot(S.x - q.x, S.z - q.z) / TRUCK_V + BACK_IN_T;
    return driveTime(P, [[q.x, q.z], [S.x, S.z]], { heading: t.heading || 0 }) + BACK_IN_T;
  }
  // the line (row 91): the crew's trucks waiting their turn, in the order they came back to it
  lineTick(C) {
    const L = (C.line || []).filter((t) => C.trucks.includes(t) && this.role(C, t) === 'queue');
    const q = C.trucks.filter((t) => !L.includes(t) && this.role(C, t) === 'queue');
    // (several at once, as at the start: the nearest first)
    const p = C.dig.root.position;
    q.sort((a, b) => Math.hypot(a.root.position.x - p.x, a.root.position.z - p.z) - Math.hypot(b.root.position.x - p.x, b.root.position.z - p.z));
    C.line = L.concat(q);
    // (when each joined the line: the digger takes them in that order)
    for (const t of q) t._lineAt = this.now;
  }
  crewOf(t) {
    const j = t.job;
    if (!j || j.kind !== 'away' || !j.mate) return null;
    return this.crews.get(j.mate) || null;
  }
  roleOf(t) { const C = this.crewOf(t); return C ? this.role(C, t) : null; }
  // a free truck joins a digger's crew (its team job, as team.js's haulAway gives it, without taking the digger's mate)
  join(t, C) {
    if (t.job || t.parked) return false;
    t.job = { kind: 'away', mate: C.dig, left: Infinity, src: null, crew: true };
    t.dumpZone = C.zone || []; t.dumpNext = C.trucks.length;
    t.atHelper = null; t.helpTries = 0;
    C.trucks.push(t);
    greet(this.fleet, C.dig, t);
    this.stats.joins++;
    return true;
  }
  // the nearest free machine of one of these kinds, close enough and on ground it can work
  pick(kinds, x, z, ok = null) {
    let best = null, bd = Infinity;
    for (const m of this.fleet) {
      if (!kinds.includes(m.kind) || !isFree(m) || (ok && !ok(m))) continue;
      const q = m.root.position;
      if (!this.sand.inside(q.x, q.z, 1)) continue;   // the preserve: only machines in the sim window
      const d = Math.hypot(q.x - x, q.z - z);
      if (d > NEAR) continue;
      const c = d * this.cost(m, x, z);
      if (c < bd) { bd = c; best = m; }
    }
    return best;
  }

  // the line of waiting trucks: straight out to the side the trucks load on (the side toward the dump spots, as
  // vehicles.js helperSpot picks it for a truck coming from there), just outside the swing, so the next truck only has
  // to drive a few metres in when it is called; on the firmest, flattest ground near there, clear of painted areas
  placeQueue(C) {
    const d = C.dig, p = d.root.position, s = this.sand;
    const T = d.target || p;
    C.qAt = { x: T.x, z: T.z }; C.qT = 8;
    let dx = T.x - p.x, dz = T.z - p.z, dl = Math.hypot(dx, dz);
    if (dl < 0.5) { dx = Math.sin(d.heading || 0); dz = Math.cos(d.heading || 0); dl = 1; }
    dx /= dl; dz /= dl;
    // where it stands to dig (still on its way: where it will stand), and the loading side
    const E = dl > 5.2 ? { x: T.x - dx * 3.2, z: T.z - dz * 3.2 } : { x: p.x, z: p.z };
    let sx = dz, sz = -dx;
    if (C.zone && C.zone.length) {
      let zx = 0, zz = 0;
      for (const q of C.zone) { zx += q.x; zz += q.z; }
      if ((zx / C.zone.length - E.x) * sx + (zz / C.zone.length - E.z) * sz < 0) { sx = -sx; sz = -sz; }
    }
    C.side = { x: sx, z: sz };
    const avoid = areasOf(this.fleet), lim = (s.bound ?? s.size / 2) - 3, truck = C.trucks[0];
    C.slots = [];
    for (let k = 0; k < MAX_TRUCKS - 1; k++) {
      let best = null, bs = -Infinity;
      for (const side of [1, -1]) for (const a of [0, -1.5, 1.5, -3, 3]) for (const r of [0, 1.5, 3]) {
        const long=C.trucks.some(o=>o.spec?.tipper);
        const R=QUEUE_D+r+(long?4:0)+k*(long?Math.max(SLOT_GAP,14):SLOT_GAP);
        const x = E.x + sx * side * R + dx * a, z = E.z + sz * side * R + dz * a;
        if (Math.abs(x) > lim || Math.abs(z) > lim || !s.inside(x, z, 2)) continue;
        if (Math.hypot(x - E.x, z - E.z) < SWING_R + 2.2) continue;
        if (truck && !this.groundOk(truck, x, z)) continue;   // row 91: never a place in line it cannot stand on
        let sc = -Math.abs(a) * 0.5 - r * 0.6 - (side < 0 ? 2.5 : 0);
        // (row 91: on the far side from the way the loaded trucks drive out, off the road out)
        const ef = C.exitF || { x: -dx, z: -dz };
        sc -= 1.0 * a * (dx * ef.x + dz * ef.z);
        if (truck) sc += 4 * this.goes(truck, x, z);
        for (const ar of avoid) if (ar.contains(x, z, 1.5)) { sc -= 8; break; }
        for (const q of C.slots) if (Math.hypot(q.x - x, q.z - z) < SLOT_GAP - 0.5) sc -= 10;
        for (const o of this.fleet) {
          if (o === d || C.trucks.includes(o) || !o.root) continue;
          if (Math.hypot(o.root.position.x - x, o.root.position.z - z) < (o.radius || 2) + 2.2) { sc -= 6; break; }
        }
        if (sc > bs) { bs = sc; best = { x, z }; }
      }
      if (best) C.slots.push(best);
    }
  }
  // readyTick asks (vehicles.js): a crew truck that is not the one called in waits in its place in the line.
  // An idle truck that would drive over to a working excavator by itself joins that digger's crew instead.
  holdTruck(t) {
    let C = this.crewOf(t);
    if (!C && !t.job && t.load < t.capacity * 0.1 && !t.parked) {
      for (const [d, K] of this.crews) {
        if (K.trucks.length >= MAX_TRUCKS || !this.working(d)) continue;
        const q = t.root.position, p = d.root.position;
        if (Math.hypot(q.x - p.x, q.z - p.z) < 28 && this.join(t, K)) { C = K; break; }
      }
    }
    if (!C) return false;
    const r = this.role(C, t);
    // row 91, the haul loop (haulloop.js): loaded, it takes the road out to the tip; tipped, the way back to the line
    const lp = this.loopTick(C, t, r);
    if (lp !== null) return lp;
    // a load just under its mark that the digger can't top up: it goes to tip all the same (readyTick only sends a
    // truck at its mark)
    if (r === 'haul' && t.load < t.fillAt() && !(t.tilt > 0.02) && !(t.hauling && t.hauling()) && !(t.incoming > 0.01) && t.haulNext && t.job) {
      t.haulNext();
      if (t.state === 'ready' && t.nextOrder) t.nextOrder();
      return true;
    }
    if (r === 'load') {
      // already beside the digger with its bed in reach: it stays put (the bucket swings to it; a truck shuffling round
      // to a new spot each time the digger turns to a new bite only wastes time), unless it stands on the next bite
      const T = C.dig.target, q = t.root.position;
      // (row 91: unless the digger is moving on and it stands in its way: then it moves off, below)
      const moving = C.dig.state === 'driving' && T && this.inPath(C.dig, q.x, q.z) < this.passR(C.dig, t);
      // parked beside it with its bed at the very edge of the arm's dump reach (the digger turned to a new bite since): it
      // creeps a little forward or back along its own heading so the bed sits well inside the reach (a bed at 2.2 m from
      // the swing, or 4.4, took every bucketful over its side onto the ground, for good: cr_assist); a truck that stopped
      // beside it just out of the digger's reach does the same
      if (!moving && C.dig.state !== 'driving' && t.state === 'ready' && !(t.steps && t.steps.length) && t.load < t.fillAt() && t.canReceive() && (t.atHelperWas === C.dig || !this.inReach(C.dig, t))) {
        const st = this.creepToReach(C.dig, t);
        if (st) { t.atHelper = null; t.state = 'driving'; t.steps = [st]; t.idle = 0; this.stats.creeps = (this.stats.creeps || 0) + 1; return true; }
      }
      if (!moving && t.load < t.fillAt() && t.canReceive() && this.inReach(C.dig, t) && !(T && Math.hypot(T.x - q.x, T.z - q.z) < 2.6)) { t.atHelper = C.dig; t.atHelperWas = C.dig; t.idle = 0; return true; }
      // row 86 (Eddie: the dump truck follows its excavator to the dig site and pulls in beside it): while the digger is
      // still on its way to where it will dig, the truck goes no further than the lead-in point short of its loading spot
      // and waits there, engine on. It backs in once, when the digger has stopped and the spot is known for sure. (Before,
      // it went for a spot guessed from where the digger was heading, got there first, went round again each second (each
      // go a failed try; after five the digger was told to dig where the truck stood), then shuffled when the digger
      // stopped somewhere else.) tools/parkcheck.mjs FOLLOW=1 measures it.
      const D = C.dig, li = t.load < t.fillAt() ? this.leadIn(C, t) : null;
      // wedged nose or tail against its own digger short of its loading spot (it came round the wrong side of it): it
      // pulls straight away from the digger a few metres, then pulls in again
      // (not a truck that has been loading here: its bed beside the swing and a load in it, the digger's reach missing it
      // for a moment as the next bucketful's spot moves (cr_assist dice 7: it drove off half full and was never called back))
      if (t.blocker === D && !(t.atHelperWas === D && t.load > 0) && !this.inReach(D, t) && !(t.steps && t.steps.length)) {
        const p = D.root.position, ax = q.x - p.x, az = q.z - p.z, al = Math.hypot(ax, az) || 1;
        const ahead = Math.sin(t.heading || 0) * ax + Math.cos(t.heading || 0) * az < 0;   // the digger in front of it
        t.blocker = null; t.atHelper = null; t.idle = 0; t.state = 'driving';
        t.steps = [{ k: 'drive', x: q.x + ax / al * 4, z: q.z + az / al * 4, rev: ahead, tol: 0.8, maxT: 8 }];
        return true;
      }
      // a backhoe stepping on along its trench (a short straight drive of its own) past a truck it has been loading beside:
      // the truck stays where it is, out of its way, and creeps along after it once it stops (creepToReach). (Its way was
      // taken as the line to its bite, which for a backhoe lies behind it, so the truck beside it was always "in the way"
      // and drove off round to the line and back, 25 m, while the hoe held a full bucket: V2's row 49 move check)
      if (D.state === 'driving' && D.kind === 'backhoe' && t.atHelperWas === D && !(t.steps && t.steps.length) && this.clearOfStep(D, t)) {
        t.atHelper = null; t.idle = 0; this.stats.stepWaits = (this.stats.stepWaits || 0) + 1;
        return true;
      }
      if (D.state === 'driving' && D.target && !(t.steps[0] && (t.steps[0].rear || t.steps[0].stage === false))) {
        // the digger moving on to its next stand (row 91): a truck half full or more goes and tips now rather than
        // wait for it, and no truck waits where the digger has to pass
        if (t.load >= t.fillAt() * 0.5 && t.haulNext && t.job && !(t.hauling && t.hauling()) && !(t.incoming > 0.01)) {
          t.haulNext();
          if (t.state === 'ready' && t.nextOrder) t.nextOrder();
          return true;
        }
        const clr = this.passR(D, t);
        if (!li || this.inPath(D, li.x, li.z) < clr) {
          t.atHelper = null; t.idle = 0;
          if (this.inPath(D, q.x, q.z) < clr && C.slots.length && !(t.steps[0] && t.steps[0].stage)) {
            const S = C.slots[0], G = snapGoal(t, S.x, S.z, { r: 2.5, from: q }) || S;
            t.state = 'driving';
            t.steps = [{ k: 'drive', x: G.x, z: G.z, tol: 1, stage: true }];
          }
          return true;
        }
        t.atHelper = null; t.idle = 0;
        // already loading beside it and only a short shuffle away from where it will dig next, out of its way: the truck
        // waits where it stands and pulls in from there once the digger stops (going back round to the lead-in point
        // cost a 7 m drive out and back, about 20 s, cr_assist)
        if (t.atHelperWas === D && !(t.steps && t.steps.length) && Math.hypot(D.target.x - q.x, D.target.z - q.z) < 6 && Math.hypot(D.target.x - q.x, D.target.z - q.z) > 2.6) return true;
        if (Math.hypot(li.x - q.x, li.z - q.z) > 2.5 && !(t.steps[0] && t.steps[0].stage && Math.hypot(t.steps[0].x - li.x, t.steps[0].z - li.z) < 2)) {
          t.state = 'driving';
          t.steps = [{ k: 'drive', x: li.x, z: li.z, tol: 1, stage: true, face: li.h }];
        }
        return true;
      }
      return false;
    }
    if (r !== 'queue' || !C.slots.length) return false;
    t.idle = 0; t.atHelper = null;
    // its place: by when it came back to the line (row 91), each truck a little off the slot its own way (the same
    // pattern each cycle, but no two trucks the same: drivers park where they park)
    const k = Math.max(0, (C.line || []).indexOf(t));
    const S0 = C.slots[Math.min(k, C.slots.length - 1)], q = t.root.position, j = jitterOf(t);
    const S = { x: S0.x + j.x, z: S0.z + j.z };
    if (Math.hypot(S.x - q.x, S.z - q.z) > 1.8) {
      // the place snapped to the nearest spot it can stand on, clear of every other machine (nav.js snapGoal); none near
      // enough: it waits where it is for now
      // (row 91, the haul loop: it waits facing the way loaded trucks drive out, the same way round as the loop)
      const hS = this.exitH(C);
      const G = snapGoal(t, S.x, S.z, { h: hS, r: 2.5, from: q });
      if (G) { S.x = G.x; S.z = G.z; }
      if (Math.hypot(S.x - q.x, S.z - q.z) <= 1.8) return true;
      t.state = 'driving';
      t.steps = [{ k: 'drive', x: S.x, z: S.z, tol: 0.9, queue: true }];
    }
    return true;
  }
  // row 91: the way loaded trucks drive out from beside the digger (as they did, else straight back from its bite)
  exitH(C) {
    if (C.exitF) return Math.atan2(C.exitF.x, C.exitF.z);
    const d = C.dig, p = d.root.position, T = d.target;
    if (T && Math.hypot(T.x - p.x, T.z - p.z) > 0.5) return Math.atan2(p.x - T.x, p.z - T.z);
    return (d.heading || 0) + Math.PI;
  }
  // row 91: how far a point is from the digger's way to its next stand (its middle now to where it will stand to dig)
  inPath(D, x, z) {
    const p = D.root.position, T = D.target;
    if (!T) return Math.hypot(x - p.x, z - p.z);
    let dx = T.x - p.x, dz = T.z - p.z;
    const dl = Math.hypot(dx, dz) || 1, st = (profileOf(D) && profileOf(D).work.stand) || 3.3;
    const ex = dl > st ? T.x - dx / dl * st : p.x, ez = dl > st ? T.z - dz / dl * st : p.z;
    dx = ex - p.x; dz = ez - p.z;
    const L2 = dx * dx + dz * dz, u = L2 > 1e-6 ? clamp(((x - p.x) * dx + (z - p.z) * dz) / L2, 0, 1) : 0;
    return Math.hypot(x - (p.x + dx * u), z - (p.z + dz * u));
  }
  // digger D on a short straight drive (its own drive step, under 5 m): its body stays clear of truck t the whole way
  // (its box taken as a row of circles along its length, at poses every half metre along the drive)
  clearOfStep(D, t) {
    const s0 = D.steps && D.steps[0];
    if (!s0 || s0.k !== 'drive' || !Number.isFinite(s0.x) || !D.spec || !D.spec.halfSize || !t.spec || !t.spec.halfSize || typeof t.intoDisc !== 'function') return false;
    const p = D.root.position, gx = s0.x - p.x, gz = s0.z - p.z, L = Math.hypot(gx, gz);
    if (L > 5) return false;
    const h = D.heading || 0, fx = Math.sin(h), fz = Math.cos(h), hs = D.spec.halfSize, oz = (D.spec.boxOffset && D.spec.boxOffset.z) || 0;
    // (measured against how far in it is where the digger stands now: a truck loading close beside it is not made to move
    // off by a step that brings the two no closer)
    const q = t.root.position, th = t.heading || 0, R = hs.x + 0.35;
    let at0 = 0;
    for (let u = 0; u <= 1.0001; u += L > 0.5 ? 0.5 / L : 1) {
      const cx = p.x + gx * u, cz = p.z + gz * u;
      let into = 0;
      for (let a = -hs.z; a <= hs.z + 1e-6; a += Math.max(0.4, hs.z / 3)) into = Math.max(into, t.intoDisc(cx + fx * (a + oz), cz + fz * (a + oz), R, q.x, q.z, th));
      if (!u) at0 = into; else if (into > at0 + 0.05) return false;
    }
    return true;
  }
  // ... and how far off that way a truck keeps: the two machines' circles and a little room (their profiles, row 104)
  passR(D, t) {
    const r = (m) => (profileOf(m) && profileOf(m).size && profileOf(m).size.radius) || m.radius || 2;
    return r(D) + r(t) * 0.6 + 0.4;
  }
  // where truck t waits while its digger moves on: the lead-in point short of its loading spot (helperSpot's pre),
  // facing the spot (or null: no such spot). (Row 91 tried a point out past the spot, lined up for one straight reverse:
  // in tight sites the drive out there and round cost more loads than the clean back-in saved; tools/loopcheck.mjs)
  leadIn(C, t) {
    if (typeof t.helperSpot !== 'function') return null;
    const s = t.helperSpot(C.dig);
    if (!s || !s.pre) return null;
    return { x: s.pre[0], z: s.pre[1], h: Math.atan2(s.x - s.pre[0], s.z - s.pre[1]), pre: true };
  }
  // Row 91 (Eddie: "for load and sdump. it should be an infinate circuit that is made for the drivers"): each crew
  // truck goes round the same loop. Loaded beside the digger, it drives out forward and down the road out (haulloop.js
  // haulRoad, its own lane) to just short of the tip; there it backs up to the tip by itself (dumptruck.js plan) and
  // tips; then the way back, in the other lane, to its place in line (or straight to the lead-in point when it is
  // already called). null: nothing for the loop to do, the rest of holdTruck decides.
  loopTick(C, t, r) {
    let L = t._loop;
    if (L && L.crew !== C) L = t._loop = null;
    const q = t.root.position;
    if (r === 'haul') {
      if (L && L.stage === 'haul') {
        if (t.steps && t.steps.length) return true;
        // at the road's end: another truck still backing up to the tip, tipping or pulling away from it close by waits
        // its turn here, engine on (a short while at most)
        const D = L.D, other = D && C.trucks.some(o => {
          const leg=o._loop;
          if(o===t || leg?.crew!==C || o.parked) return false;
          if(leg.stage==='tip' && Math.hypot(leg.D.x-D.x,leg.D.z-D.z)<(t.trailer||o.trailer?13:5.5)) return true;
          const tail=o.trailer?.point(o.trailer.tail);
          return leg.stage==='back' && (Math.hypot(o.root.position.x-D.x,o.root.position.z-D.z)<5 ||
            tail && Math.hypot(tail.x-D.x,tail.z-D.z)<5);
        });
        if (other) {
          L.waitSince ??= this.now;
          if (this.now-L.waitSince<18) { t.idle=0; return true; }
        }
        // then the truck's own back-up to the tip (a load that settled a little under full still goes)
        L.stage = 'tip'; t.atHelper = null;
        if (t.load >= t.fillAt() || !t.haulNext || !t.job) return null;
        t.haulNext();
        if (t.state === 'ready' && t.nextOrder) t.nextOrder();
        return true;
      }
      if (L && L.stage === 'tip') return null;
      if (L || (t.hauling && t.hauling()) || t.incoming > 0.01 || !(t.atHelper === C.dig || this.inReach(C.dig, t)) || !t.dumpZone || !t.dumpZone.length) return null;
      // Reserve a free alternative in the shared tip zone. Never reorder
      // another driver's array or the cells of a scripted build.
      if (!t.job?.build && t.dumpZone.length>1) {
        const n=t.dumpZone.length;
        for(let i=0;i<n;i++) {
          const index=(t.dumpNext+i)%n, candidate=t.dumpZone[index];
          const busy=C.trucks.some(o=>{
            if(o===t || o.parked) return false;
            const dest=o.target?.haul ? o.target :
              o._loop?.crew===C && o._loop.stage!=='back' ? o._loop.D : null;
            return dest && Math.hypot(dest.x-candidate.x,dest.z-candidate.z)<5.5;
          });
          if(!busy) { t.dumpNext=index; break; }
        }
      }
      const D = t.dumpZone[t.dumpNext % t.dumpZone.length];
      const R = haulRoad(t, { x: q.x, z: q.z, h: t.heading || 0 }, D, this.keepOff(C, t));
      if (!R || !R.pts.length) {
        // the tip right there, or no road out that keeps clear of the digger: it goes by its own route (a load just
        // under its mark goes as well)
        const dx=D.x-q.x, dz=D.z-q.z, len=Math.hypot(dx,dz);
        if(len>8) t._loop={stage:'tip',crew:C,D,n:{x:dz/len,z:-dx/len}};
        if (t.load >= t.fillAt() || !t.haulNext || !t.job) return null;
        t.atHelper = C.dig; t.haulNext();
        if (t.state === 'ready' && t.nextOrder) t.nextOrder();
        return true;
      }
      // (which way the loaded trucks face, so the line waits on the other side, out of the road's way: placeQueue)
      const fx = Math.sin(t.heading || 0), fz = Math.cos(t.heading || 0);
      C.exitF = C.exitF ? { x: C.exitF.x * 0.7 + fx * 0.3, z: C.exitF.z * 0.7 + fz * 0.3 } : { x: fx, z: fz };
      t._loop = { stage: 'haul', n: R.n, crew: C, D: { x: D.x, z: D.z } };
      t.atHelper = null; t.helpTries = 0; t.idle = 0;
      t.state = 'driving';
      t.steps = R.pts.map((p) => ({ k: 'drive', x: p.x, z: p.z, tol: 1.2, loop: 'haul' }));
      this.stats.loops = (this.stats.loops || 0) + 1;
      return true;
    }
    if (!L) return null;
    if (L.stage === 'tip') {
      if (t.load > t.capacity * 0.1 || t.tilt > 0.02 || (t.hauling && t.hauling())) return null;
      let to = null;
      if (r === 'load' && typeof t.helperSpot === 'function') { const s = t.helperSpot(C.dig); if (s) to = s.pre ? { x: s.pre[0], z: s.pre[1] } : s; }
      else if (C.slots.length) { const k = Math.max(0, (C.line || []).indexOf(t)); to = C.slots[Math.min(k, C.slots.length - 1)]; }
      const pts = to ? backRoad(t, q, to, L.n, this.keepOff(C, t)) : [];
      if (!pts.length) { t._loop = null; return null; }
      this.stats.returns=(this.stats.returns || 0)+1;
      L.stage = 'back';
      t.state = 'driving'; t.idle = 0; t.atHelper = null;
      t.steps = pts.map((p) => ({ k: 'drive', x: p.x, z: p.z, tol: 1.2, loop: 'back' }));
      return true;
    }
    if (L.stage === 'back' && !t.steps?.length) {
      this.stats.circuits=(this.stats.circuits || 0)+1;
      t._loop = null;
    }
    return null;
  }
  // row 91: what the haul loop's lanes keep clear of: the digger where it stands and where it will stand next, its circle
  // and the truck's (their profiles) and a metre
  keepOff(C, t) {
    const D = C.dig, p = D.root.position, T = D.target;
    const r = (m) => (profileOf(m) && profileOf(m).size && profileOf(m).size.radius) || m.radius || 2;
    const R = r(D) + r(t) + 1;
    // (where it will stand next: its way there, short of the bite by its stand, as inPath)
    const st = (profileOf(D) && profileOf(D).work.stand) || 3.3, dl = T ? Math.hypot(T.x - p.x, T.z - p.z) : 0;
    const out = [{ x: p.x, z: p.z, r: R }];
    if (dl > st + 1) out.push({ x: T.x - (T.x - p.x) / dl * st, z: T.z - (T.z - p.z) / dl * st, r: R });
    return out;
  }
  // excavator.js asks before each scoop of a painted area: hold it? (never for a child's tap)
  holdDigger(d) {
    const T = d.target;
    if (!T || !T.area || d.orders.some((o) => !o.area)) return false;   // a child's tap waiting: no holding up
    if (this.passing(d)) return true;   // someone is going by inside the swing: let them through first
    const C = this.crews.get(d);
    if (!C) return false;
    // a rock on this spot and the breaker still at it: wait for the rock to be broken
    if (C.breaker && C.rocks.some((r) => r.st === 'out' && Math.hypot(r.x - T.x, r.z - T.z) < 2.6) && this.busy(C.breaker)) return true;
    // the feller still cutting near this spot: wait for it to finish
    // (or still on its way: a standing tree by this spot is the feller's, not the bucket's)
    if (C.feller && this.busy(C.feller) && (Math.hypot(C.feller.root.position.x - T.x, C.feller.root.position.z - T.z) < 6
        || (typeof C.feller.treesAround === 'function' && C.feller.treesAround(T.x, T.z, 2.6).length))) return true;
    if (!C.trucks.length) return false;
    // it waited its fill not long ago and no truck came: keep digging (spilling beside) for a while, no idling
    if (this.now < (C.noHoldUntil || 0)) return false;
    // a truck is beside the digger, bed in reach: dig
    for (const t of C.trucks) if (t.canReceive() && this.inReach(d, t)) { C.pat = 0; return false; }
    if (d.state !== 'holding' || !d.waitTruck) { C.holdStart = this.now; this.stats.holds++; }
    const held = this.now - (C.holdStart ?? this.now);
    const coming = C.trucks.some((t) => this.role(C, t) !== 'haul' && !t.parked);
    if (held < (coming ? HOLD_COMING : HOLD_NONE)) return true;
    // and each wait in a row that comes to nothing makes the next pause longer (a truck that cannot get in)
    C.pat = Math.min(120, C.pat ? C.pat * 2 : PATIENCE);
    C.noHoldUntil = this.now + C.pat;
    return false;
  }
  // the trucks for the digger's next scoop, in the order to try them: its crew's trucks being loaded, the fullest
  // first (fill one truck and send it off, as a real operator does), then any other machine
  trucksFor(d) {
    const C = this.crews.get(d);
    if (!C || C.actives.length < 2) return this.fleet;
    const out = C.actives.slice().sort((a, b) => b.load - a.load);
    for (const m of this.fleet) if (!out.includes(m)) out.push(m);
    return out;
  }
  // a short creep along truck t's own heading that brings its bed well inside digger d's dump reach (CREEP_IN to CREEP_OUT
  // from the swing: nearer, a side-on bed is inside the circle the house sweeps and the bucket stops short of it), or null
  // when it is there already or no clear creep of up to 1.6 m does better
  creepToReach(d, t) {
    if (typeof t.bedWorld !== 'function') return null;
    // how far the bed is from where the digger's arm swings from, and the band a bed sits well in: an excavator's dump
    // reach (CREEP_IN to CREEP_OUT); a backhoe's hoe swings from a pivot behind its cab and tips no further than 3.4 m
    // from it (truckbase bedNear), so a bed abreast of the pivot, about 3 m out, is best (V2's row 49 move check: after
    // each 2 m step along a trench its truck drove a 25 m loop to pull in again while the hoe held a full bucket 24 to 44 s;
    // now it creeps the 2 m along with it)
    let rOf, IN, OUT, MID, MAX = 1.6, GAIN = 0.4;
    if (typeof d.toLowerPolar === 'function') { rOf = (b) => d.toLowerPolar(b).r; IN = CREEP_IN; OUT = CREEP_OUT; MID = (IN + OUT) / 2; }
    else if (d.kind === 'backhoe') {
      const e = d.root.position, px = e.x - Math.sin(d.heading || 0) * 1.62, pz = e.z - Math.cos(d.heading || 0) * 1.62;
      rOf = (b) => Math.hypot(b.x - px, b.z - pz); IN = 1.4; OUT = BH_CREEP_OUT; MID = 2.4; MAX = 3.0; GAIN = 0.15;
    } else return null;
    const b = t.bedWorld(), r0 = rOf(b);
    if (r0 > IN && r0 < OUT) return null;
    const h = t.heading || 0, fx = Math.sin(h), fz = Math.cos(h), q = t.root.position;
    let best = null, be = Math.abs(r0 - MID) - GAIN;
    for (let k = -Math.round(MAX / 0.2); k <= Math.round(MAX / 0.2); k++) {
      const s = k * 0.2;
      if (!k) continue;
      b.x += fx * s; b.z += fz * s;
      const r = rOf(b);
      b.x -= fx * s; b.z -= fz * s;
      const e = Math.abs(r - MID) + Math.abs(s) * 0.1;
      // (a backhoe's truck standing further out than its reach along the whole creep: the creep that brings it nearest)
      if (r > IN && (r < OUT || d.kind === 'backhoe') && e < be && !t.collides(q.x + fx * s, q.z + fz * s, h)) { be = e; best = s; }
    }
    if (best === null) return null;
    return { k: 'drive', x: q.x + fx * best, z: q.z + fz * best, rev: best < 0, tol: 0.15, maxT: 4 + Math.abs(best) * 2, creep: true };
  }
  inReach(d, t) {
    // the digger's own word where it has one (excavator reachOf: the bed in its dump reach, clear of the circle its house
    // swings, and the bucket's mouth letting go over the bed), so the foreman and the digger agree on who is in reach
    if (typeof d.reachOf === 'function') return !!d.reachOf(t);
    const b = t.bedWorld();
    if (typeof d.toLowerPolar === 'function') { const r = d.toLowerPolar(b).r; return r > 2.2 && r < 4.5; }
    return t.bedNear ? t.bedNear(d) : false;
  }
  // where a truck stands to be loaded on this side of the digger (the same place dumptruck helperSpot drives to)
  loadSpot(d, side, t = null) {
    const e = d.root.position, back = d.kind === 'backhoe', tgt = d.target;
    let dx, dz;
    if (tgt) { dx = tgt.x - e.x; dz = tgt.z - e.z; } else { dx = Math.sin(d.heading || 0) * (back ? -1 : 1); dz = Math.cos(d.heading || 0) * (back ? -1 : 1); }
    const dl = Math.hypot(dx, dz) || 1; dx /= dl; dz /= dl;
    // (row 91: from the machines' own profiles, row 104: where the excavator stands off its bite, and how far beside its
    // swing a truck stands to be loaded, the same numbers the truck's helperSpot uses)
    const st = back ? 4.2 : (profileOf(d) && profileOf(d).work.stand) || 3.3;
    const e2 = tgt && dl > st + 2 ? { x: tgt.x - dx * st, z: tgt.z - dz * st } : e;
    const E = back ? { x: e2.x + dx * 1.62, z: e2.z + dz * 1.62 } : e2;
    const lat = back ? 3.0 : loadLat(d, t);
    return { x: E.x + side.x * lat, z: E.z + side.z * lat, h: Math.atan2(dx, dz) };
  }
  // is the loading spot on this side open for truck t: on the sand, and nothing that stays put (the crane, a rock or a
  // tree, a machine standing about, the digger itself) where its body would stand, whichever way it comes in
  spotOpen(d, t, side) {
    const q = this.loadSpot(d, side, t), s = this.sand;
    if (!s.inside(q.x, q.z, 1.5) || !this.groundOk(t, q.x, q.z)) return false;
    for (const h of [q.h, q.h + Math.PI]) {
      if (overlapAt(t, q.x, q.z, h, 0.25) <= 0.05) return true;
      const o = hit.who;
      if (o && !o.prop && o.kind === 'dumptruck' && o !== t && o.v && Math.abs(o.v) > 1e-4) return true;   // a truck only passing
      // (or a full one of the same crew about to pull out to tip: a backhoe's next truck was sent round to the far side of
      // the trench, a 55 s drive, because the full one had not yet pulled away from the spot)
      const K = o && !o.prop && o !== t ? this.crewOf(o) : null;
      if (K && K === this.crewOf(t) && ((typeof o.hauling === 'function' && o.hauling()) || this.role(K, o) === 'haul')) return true;
    }
    return false;
  }
  // row 91: ground machine m can stand on at (x, z): on the playable ground, no tree or rock there, and no steeper than
  // it climbs (ground.js moverOf, Lane V's limits). A goal anywhere else is a spot it can never get to.
  groundOk(m, x, z) {
    const s = this.sand, G = s.ground;
    if (!s.inside(x, z, 1)) return false;
    if (!G || !G.at) return true;
    const g = G.at(x, z, this._gq || (this._gq = {}));
    if (g.on === false || g.obstacle) return false;
    return !(g.slope > moverOf(m).maxSlope);
  }
  busy(m) { return !!m && !m.parked && (!!m.target || (m.orders && m.orders.length > 0) || (m.steps && m.steps.length > 0)); }

  // where a digger's trucks tip: low ground a little way off the painted area, firm and flat enough for a truck,
  // three spots side by side so the loads spread instead of towering (like team.js haulAwaySpots, ground-aware)
  dumpSpots(d, truck) {
    const F = dropFor(d, truck);
    if (F) return sandSpots(F, this.sand);   // the child's flag: the loads go there
    const A = d.area;
    if (!A) return null;
    const I = A.info(), s = this.sand, avoid = areasOf(this.fleet);
    // the yard's supply depot: the sand goes back onto the pile of its kind (gravel to gravel, soil to soil)
    const dep = depotDump(this.fleet, s, areaKind(s, A), I.cx, I.cz);
    if (dep) { showAuto(d, pileAxes(dep[0].x, dep[0].z, I.cx, I.cz)); return dep; }
    const rad = Math.max(I.amax - I.amin, I.bmax - I.bmin) / 2;
    const lim = (s.bound ?? s.size / 2) - 3;
    let best = null, bs = -Infinity;
    for (let r = rad + 5; r <= rad + 11; r += 1.5) for (let a = 0; a < 24; a++) {
      const x = I.cx + Math.cos(a / 24 * Math.PI * 2) * r, z = I.cz + Math.sin(a / 24 * Math.PI * 2) * r;
      if (Math.abs(x) > lim || Math.abs(z) > lim || !s.inside(x, z, 2)) continue;
      if (keptOff(s, x, z, 2 + 2.4)) continue;   // (row 109) the three spots side by side all off the ground kept for digging in
      let bad = false;
      for (const ar of avoid) if (ar.contains(x, z, 1.8)) { bad = true; break; }
      if (bad) continue;
      for (const o of this.fleet) if (o !== truck && o !== d && o.root && Math.hypot(o.root.position.x - x, o.root.position.z - z) < (o.radius || 2) + 1.6) { bad = true; break; }
      if (bad) continue;
      const go = this.goes(truck, x, z);
      if (go < 0.45) continue;   // a wheeled truck would bog down or slide there
      const sc = -s.heightAt(x, z) - r * 0.03 + go * 0.6;
      if (sc > bs) { bs = sc; best = { x, z }; }
    }
    if (!best) return null;
    showAuto(d, pileAxes(best.x, best.z, I.cx, I.cz));   // the spot the crew picked shows as the team's flag (teamup.js)
    let ux = best.x - I.cx, uz = best.z - I.cz; const dl = Math.hypot(ux, uz) || 1; ux /= dl; uz /= dl;
    return [0, 2.4, -2.4].map((o) => ({ x: clamp(best.x - uz * o, -lim, lim), z: clamp(best.z + ux * o, -lim, lim), cells: null }));
  }
  spotsRegion(zone) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const s of zone) { x0 = Math.min(x0, s.x); x1 = Math.max(x1, s.x); z0 = Math.min(z0, s.z); z1 = Math.max(z1, s.z); }
    const e = 2.4;
    return Region.from([{ x: x0 - e, z: z0 - e }, { x: x1 + e, z: z0 - e }, { x: x1 + e, z: z1 + e }, { x: x0 - e, z: z1 + e }], this.sand.size);
  }

  // ------------------------------------------------------------------ stations: the site kept clear
  // Where the crews work, as a real site lays it out: every digging digger's swing circle, the spots its trucks are
  // loaded at, the line they wait in, the haul lane out to the dump spots and the dump spots themselves. Discs [x, z, r]
  // and lanes [x0, z0, x1, z1, half width].
  footprint() {
    const D = [], L = [];
    for (const [d, C] of this.crews) {
      if (!d.root || !this.working(d)) continue;
      const p = d.root.position, T = d.target || p;
      D.push([p.x, p.z, SWING_R + 0.8]);
      if (Math.hypot(T.x - p.x, T.z - p.z) > 2) D.push([T.x, T.z, SWING_R]);
      if (C.side) for (const k of [1, -1]) { const q = this.loadSpot(d, { x: C.side.x * k, z: C.side.z * k }); D.push([q.x, q.z, 2.6]); }
      for (const q of C.slots) D.push([q.x, q.z, 2.4]);
      if (C.zone && C.zone.length) {
        let zx = 0, zz = 0;
        for (const q of C.zone) { zx += q.x; zz += q.z; D.push([q.x, q.z, 2.6]); }
        zx /= C.zone.length; zz /= C.zone.length;
        L.push([p.x, p.z, zx, zz, 2.2]);
      }
    }
    return { D, L };
  }
  // how far (x, z) lies inside the footprint (0 = outside it), for a body of radius r
  inFoot(F, x, z, r) {
    let worst = 0;
    for (const [a, b, R] of F.D) { const d = R + r - Math.hypot(x - a, z - b); if (d > worst) worst = d; }
    for (const [x0, z0, x1, z1, w] of F.L) {
      const ux = x1 - x0, uz = z1 - z0, l2 = ux * ux + uz * uz;
      const t = l2 > 1e-6 ? clamp(((x - x0) * ux + (z - z0) * uz) / l2, 0, 1) : 0;
      const d = w + r - Math.hypot(x - x0 - ux * t, z - z0 - uz * t);
      if (d > worst) worst = d;
    }
    return worst;
  }
  // a machine standing about (free, or a quick build's machine with nothing to do yet) inside the crews' work: it is
  // radioed ("scoot over") and drives to a spot clear of the swing, the loading spots, the line and the haul lane, on
  // firm ground near where it is. One machine per look, so the site never shuffles all at once.
  // ------------------------------------------------------------------ the supply depot (row 62)
  // A pile that ran low (someone wanted to take from it and it had too little, team.js depotTake) or is nearly gone:
  // a free digger digs a patch of that kind of ground near the yard, and its trucks (the crew, whose dump spot is
  // that pile, dumpSpots) bring it back, until the pile holds a few truckloads again. One digger per pile at a time.
  restock() {
    const D = depotOf(this.fleet);
    if (!D) return;
    for (const P of D.piles) {
      const R = P._restock;
      if (R && (R.dig.area || (R.dig.orders && R.dig.orders.some((o) => o.area)) || (R.dig.target && R.dig.target.area))) continue;   // still digging
      P._restock = null;
      const a = D.amount(P);
      if (!pileHasEnough(D, P, a)) P.low = true;
      if (!P.low) continue;
      if (pileStocked(D, P, a)) { P.low = false; continue; }
      const mat = pileKind(P);
      if (GROUND[mat] && GROUND[mat].name === 'rock') continue;   // rock comes from the rock breaker, not a digger
      if (mat < 0 || (P._noGround || 0) > this.now) continue;
      const spot = this.groundOf(mat, P, D);
      if (!spot) { P._noGround = this.now + 30; continue; }
      const dig = this.pick(['excavator', 'backhoe'], spot.x, spot.z);
      if (!dig) continue;
      const h = 2.2, poly = [{ x: spot.x - h, z: spot.z - h }, { x: spot.x + h, z: spot.z - h }, { x: spot.x + h, z: spot.z + h }, { x: spot.x - h, z: spot.z + h }];
      if (!dig.workArea(poly)) continue;
      P._restock = { dig, at: this.now };
      this.stats.restocks = (this.stats.restocks || 0) + 1;
      this.phase('depot', 'restock ' + (P.name || P.kind));
    }
  }
  // where to dig more of ground kind mat for pile P: ground of that kind a little way from the yard, high and dry,
  // clear of painted areas, the depot's piles and machines
  groundOf(mat, P, D) {
    const s = this.sand, avoid = areasOf(this.fleet), lim = (s.bound ?? s.size / 2) - 4;
    let best = null, bs = -Infinity;
    for (let r = Math.max(8, P.r + 6); r <= 34; r += 2) for (let k = 0; k < 20; k++) {
      const x = P.x + Math.cos(k / 20 * Math.PI * 2 + r) * r, z = P.z + Math.sin(k / 20 * Math.PI * 2 + r) * r;
      if (Math.abs(x) > lim || Math.abs(z) > lim || !s.inside(x, z, 3)) continue;
      if (s.materialAt(x, z) !== mat) continue;
      if (s.sample && s.w && s.sample(s.w, x, z) > 0.02) continue;   // under water
      let bad = false;
      for (const ar of avoid) if (ar.contains(x, z, 3)) { bad = true; break; }
      if (!bad) for (const Q of D.piles) if (Math.hypot(Q.x - x, Q.z - z) < Q.r + 4) { bad = true; break; }
      if (!bad) for (const m of this.fleet) if (m.root && Math.hypot(m.root.position.x - x, m.root.position.z - z) < (m.radius || 2) + 2.5) { bad = true; break; }
      if (bad) continue;
      const sc = s.heightAt(x, z) - r * 0.05;
      if (sc > bs) { bs = sc; best = { x, z }; }
    }
    return best;
  }

  keepClear() {
    if (!this.crews.size) return;
    const F = this.footprint();
    if (!F.D.length) return;
    for (const m of this.fleet) {
      if (!m.root || m.kind === 'crane' || m.kind === 'worker' || m.parked || m.parkWanted || m.fixed) continue;
      if (this.crews.has(m) || this.crewOf(m) || m.helping || m.atHelper || m.assisting || m.job || m.area || m.haulMate) continue;
      if (m.target || (m.orders && m.orders.length) || (m.steps && m.steps.length) || m.queued || m.pendingArea) continue;
      if (this.now < (m._fmMoved || 0)) continue;
      const T = this.fleet.travel;
      if (T && T.driving && T.driving(m)) continue;
      const st = m.state;
      if (st !== 'ready' && !asleep(m)) continue;
      const p = m.root.position, r = (m.radius || 1.8) * 0.8;
      if (this.inFoot(F, p.x, p.z, r) <= 0.3) continue;
      const q = this.parkSpot(m, F);
      m._fmMoved = this.now + 20;
      if (!q || typeof m.goTo !== 'function') continue;
      if (!m.goTo({ x: q.x, y: 0, z: q.z })) continue;
      // whose work it is in the way of: the nearest digger says it on the radio
      let by = null, bd = Infinity;
      for (const d of this.crews.keys()) { const e = Math.hypot(d.root.position.x - p.x, d.root.position.z - p.z); if (e < bd) { bd = e; by = d; } }
      if (by) this.say('aside', by, m);
      this.stats.cleared = (this.stats.cleared || 0) + 1;
      return;
    }
  }
  // a spot for m to stand by: clear of the crews' work (and of where it would stand on anything), on ground it goes on
  // well, as near as possible to where it is now
  parkSpot(m, F = this.footprint(), from = m.root.position) {
    const s = this.sand, r = (m.radius || 1.8) * 0.8, lim = (s.bound ?? s.size / 2) - 3, ox = s.ox || 0, oz = s.oz || 0;
    let best = null, bs = -Infinity;
    for (let R = 3; R <= 21; R += 3) {
      for (let a = 0; a < 16; a++) {
        const x = from.x + Math.cos(a / 16 * Math.PI * 2) * R, z = from.z + Math.sin(a / 16 * Math.PI * 2) * R;
        if (Math.abs(x - ox) > lim || Math.abs(z - oz) > lim || !s.inside(x, z, 2)) continue;
        if (this.inFoot(F, x, z, r + 1.2) > 0) continue;
        if (overlapAt(m, x, z, m.heading || 0, 0.6) > 0.05) continue;
        let sc = -R + 3 * this.goes(m, x, z);
        for (const ar of areasOf(this.fleet)) if (ar.contains(x, z, 1.5)) { sc -= 6; break; }
        if (sc > bs) { bs = sc; best = { x, z }; }
      }
      if (best) return best;
    }
    return best;
  }

  // ------------------------------------------------------------------ before the dig: rocks and trees
  beforeDig(C) {
    const d = C.dig, A = d.area, P = this.props();
    // rocks lying in the painted area: the rock breaker cracks them first (the digger waits on those spots)
    if (P && A) {
      C.rocks = P.toys.filter((t) => t.st === 'out' && /boulder|rock/.test(t.k) && A.contains(t.x, t.z, 0.8)).slice(0, 4);
      if (C.rocks.length) {
        const I = A.info(), rb = this.pick(['rockbreaker'], I.cx, I.cz);
        if (rb) {
          for (const r of C.rocks) rb.command({ x: r.x, y: 0, z: r.z });
          C.breaker = rb;
          this.say('call', d, rb);
          this.stats.breaks++;
          this.phase('dig', 'break', [rb]);
        }
      }
    }
    // HOOK (src/feller.js): standing trees are felled first by a feller buncher (kind 'feller') when the fleet has one
    // and there are trees in the patch. It stacks the logs on a deck and calls the log truck itself (its autoHaul);
    // the digger holds on spots near where it is cutting. With no feller (outside the preserve) the excavator's own
    // bucket tips the trees as it digs (fell.js), so this phase is simply skipped.
    if (A) {
      const I = A.info(), f = this.pick(['feller'], I.cx, I.cz);
      const trees = f && typeof f.treesIn === 'function' ? f.treesIn(A).length : 0;
      if (f && trees && (typeof f.fellArea === 'function' ? f.fellArea(copyRegion(A)) : f.workArea(copyRegion(A)))) {
        if (f.area) quiet(f.area);
        C.feller = f;
        this.say('call', d, f);
        this.stats.fells++;
        this.phase('dig', 'fell', [f]);
        // a feller that does not call its own truck: a free log truck fetches the logs once it is done (a chain)
        if (f.autoHaul === false) this.chain(copyRegion(A), ['logs'], f, 'clear', f);
      }
    }
  }
  breakTick(C) {
    if (C.breaker && !this.busy(C.breaker)) { this.say('clear', C.breaker, C.dig); C.breaker = null; }
  }
  props() {
    const f = this.fleet;
    if (f.props && f.props.toys) return f.props;
    if (f._props && f._props.toys) return f._props;
    const c = f.find((o) => o.props && o.props.toys);
    return c ? c.props : null;
  }

  // ------------------------------------------------------------------ the swing zone
  zonesTick() {
    this.zones.length = 0;
    for (const m of this.fleet) {
      if (m.kind !== 'excavator' || m.state !== 'digging') continue;
      const p = m.root.position, Z = { owner: m, x: p.x, z: p.z, r: SWING_R };
      this.zones.push(Z); this.lastZone.set(m, Z);
    }
    // machines that waited at an edge: when they are clear (or the zone is gone), the digger says "all clear"
    for (const m of this.fleet) {
      const w = m._swing;
      if (!w) continue;
      const live = this.zones.find((z) => z.owner === w.z.owner);
      // out: past the edge swingGate stops it at (the zone grown by half the machine), so a long truck standing at that
      // edge is still waiting there (play test: with out at the zone + 1 m its wait was cleared and started again every
      // frame, never reaching WAIT_MAX, and the truck stood at the edge for two minutes)
      const p = m.root.position, out = Math.hypot(p.x - w.z.x, p.z - w.z.z) > w.z.r + (m.radius || 1.5) * 0.5 + 0.5;
      if (!live || out || w.t > WAIT_MAX) {
        if (!live && !w.told && w.t > 0.4) { w.told = true; this.say('clear', w.z.owner, m); this.stats.clears++; }
        if (out || this.now - w.at > 20) m._swing = null;
      }
    }
  }
  // the machines that may be inside a digger's swing: the truck being loaded, its crew leaving, its helpers
  exempt(m, owner) {
    if (m.kind === 'worker' || m.kind === 'crane' || m.helping === owner || owner.helping === m) return true;
    const C = this.crews.get(owner);
    if (C && C.trucks.includes(m)) { const r = this.role(C, m); return r === 'load' || r === 'haul'; }
    return false;
  }
  // moveBy asks before every move (vehicles.js): 0 stops at the edge of a swinging excavator's reach, 1 goes on
  swingGate(m, d, dh) {
    if (d && this.freshGate(m, d, dh)) return 0;
    if (d && this.row.gate(m) <= 0) return 0;   // (row 108) waiting for the machine given the space first
    if (!this.zones.length || !d) return 1;
    const p = m.root.position;
    for (const Z of this.zones) {
      if (Z.owner === m) continue;
      const r = Z.r + (m.radius || 1.5) * 0.5;
      const dx0 = p.x - Z.x, dz0 = p.z - Z.z;
      if (Math.abs(dx0) > r + 2 || Math.abs(dz0) > r + 2) continue;
      const h = m.heading + dh * 0.5, nx = p.x + Math.sin(h) * d, nz = p.z + Math.cos(h) * d;
      const d1 = Math.hypot(nx - Z.x, nz - Z.z);
      if (d1 >= r || d1 >= Math.hypot(dx0, dz0) - 1e-5) continue;   // outside, or moving out: fine
      if (this.exempt(m, Z.owner)) continue;
      let w = m._swing;
      if (!w || w.z.owner !== Z.owner) {
        w = m._swing = { z: Z, t: 0, at: this.now, told: false };
        this.say('wait', Z.owner, m);
        this.stats.swingWaits++;
      }
      w.z = Z; w.last = this.now;
      w.t += m.dt || 1 / 60;
      if (w.t > WAIT_MAX) continue;   // waited long enough: on it goes, carefully
      return 0;
    }
    return 1;
  }
  // (row 48, Eddie: "fresh pour is no-drive for every machine until it sets") a move that would take the machine's
  // leading end onto a pour still setting stops at its edge. A drive to a spot on the pour ends there (the machine does
  // the rest from the edge); a drive that only had to cross it plans again, round it (nav.js keeps routes off it), or,
  // with no route to plan (a crawler), waits at the edge until it sets. A machine already standing on it (it was poured
  // under it) may drive off.
  freshGate(m, d, dh) {
    const p = m.root.position;
    const h = m.heading + dh, dir = d > 0 ? 1 : -1, mv = m.sand && m.sand.ground ? moverOf(m) : null;
    const hl = mv ? mv.halfL : (m.radius || 1.6) * 0.8;
    const lx = p.x + Math.sin(h) * (d + dir * hl), lz = p.z + Math.cos(h) * (d + dir * hl);
    if (!onFresh(lx, lz, 0) || onFresh(p.x, p.z, 0)) return false;
    m._freshT = this.now;
    const s = m.steps && m.steps[0];
    if (s && s.k === 'drive') {
      if (onFresh(s.x, s.z, 0.6)) s.arrived = true;
      else if (!m._freshReplan || this.now - m._freshReplan > 3) { m._freshReplan = this.now; s.route = null; s.routeDone = false; s.routeTries = 0; s.noRoute = false; }
    }
    return true;
  }
  // a machine waiting at the digger's swing edge, or driving through its reach right now
  passing(d) {
    const Z = this.lastZone.get(d);
    if (!Z) return false;
    for (const m of this.fleet) {
      if (m === d || !m.root || m.parked) continue;
      if (m._swing && m._swing.z.owner === d && m._swing.t <= WAIT_MAX && this.now - m._swing.at < 20 && this.now - (m._swing.last ?? m._swing.at) < 1) return true;
      if (!m.drive || this.exempt(m, d)) continue;
      const p = m.root.position;
      if (Math.hypot(p.x - Z.x, p.z - Z.z) < Z.r && Math.abs(m.v || 0) > 1e-4) return true;
    }
    return false;
  }

  // ------------------------------------------------------------------ after the work: spread, wet, roll
  // a dump truck filling a painted patch: once all its loads have landed, the fill is spread, wetted and rolled
  fillTick() {
    for (const m of this.fleet) {
      if (m.kind !== 'dumptruck') continue;
      const j = m.job;
      if (j && j.kind === 'bring' && j.area && !j.build) this.fills.set(m, j.area);
    }
    for (const [m, a] of this.fills) {
      const j = m.job;
      if (j && j.kind === 'bring' && j.area === a) continue;
      this.fills.delete(m);
      if (j || !a || !a.list.length || m.parked) continue;   // the child sent it elsewhere: not a finished fill
      this.chain(copyRegion(a), ['spread', 'wet', 'roll'], m, 'fill');
    }
  }
  // steps: names ('spread', 'wet', 'roll', 'logs', and the plan's 'plow', 'fell', 'break', 'dig', 'grade'), or
  // { k: name, reg } for a step that works only part of the area (the plan's dig: the high spots)
  chain(reg, steps, from, what, after = null, plan = null) {
    if (!reg || !reg.count) return null;
    quiet(reg);
    const ch = { reg, steps, i: 0, m: null, from, what, after, t: 0, waitT: 0, plan, boss: plan ? plan.boss : null };
    this.chains.push(ch);
    return ch;
  }
  // one phase at a time: the next machine only starts when the one before has finished (the roller waits for the spread)
  chainTick(ch) {
    if (ch.after) { if (this.busy(ch.after) && (ch.t += TICK) < 240) return false; ch.after = null; }
    const card = (i, state, who) => { const c = ch.plan && ch.plan.cards[i + 1]; if (c) { c.state = state; if (who) c.who = who; } };
    if (ch.m) {
      const m = ch.m, R = ch.R;
      ch.t += TICK;
      const on = m.area === R && !m.parked && (this.busy(m) || m.state === 'waking');
      if (on && ch.t < 150) return false;
      card(ch.i, 'done');
      ch.from = m; ch.m = null; ch.i++;
    }
    if (ch.i >= ch.steps.length) { if (ch.plan) ch.plan.over = true; return true; }
    const st = ch.steps[ch.i], step = typeof st === 'string' ? st : st.k;
    const R = (typeof st === 'object' && st.reg) || ch.reg;
    const kinds = STEP_KINDS[step] || [];
    const I = R.info();
    const m = this.pick(kinds, I.cx, I.cz);
    if (!m) {
      if ((ch.waitT += TICK) > 10) { card(ch.i, 'skip'); ch.i++; ch.waitT = 0; }   // nobody free for this one: on to the next
      return false;
    }
    ch.waitT = 0; ch.t = 0;
    const ok = step === 'fell' && typeof m.fellArea === 'function' ? m.fellArea(R) : m.workArea(R);
    if (!ok) { card(ch.i, 'skip'); ch.i++; return false; }
    if (m.area) quiet(m.area);
    ch.m = m; ch.R = m.area || R;
    card(ch.i, 'run', m);
    // the hand-over on the radio: the site manager hands the step out, or the machine before calls the next one in
    const boss = ch.boss && !ch.boss.parked && !asleep(ch.boss) ? ch.boss : null;
    if (boss) { this.say('step', boss, m); this.stats.turns++; }
    else if (ch.from && !ch.from.parked) { this.say('turn', ch.from, m); this.stats.turns++; }
    logOrder(m, 'plan step: ' + step);   // (row 47) the grown-up's order log
    this.phase(ch.what, step, [m]);
    return false;
  }

  // ------------------------------------------------------------------ the plan (the site manager's survey)
  // what the survey found: counts over the cells looked at (sample fills it, sumUp turns it into shares)
  newFound() {
    return { n: 0, seen: new Set(), top: new Float64Array(16), under: new Float64Array(16), moist: 0, water: 0,
      hMin: Infinity, hMax: -Infinity, hSum: 0, rockLayer: 0, rocks: 0, trees: 0, props: false, stops: 0 };
  }
  // the ground at these cells of a region (cells already looked at are skipped): its kind on top and under, how wet,
  // standing water, its height, and rock (bare rock, or a rock layer under a thin cover a digger would hit). The first
  // look also counts the rocks lying in the area and the standing trees a feller buncher would fell there.
  sample(reg, cells, F) {
    const s = this.sand;
    for (const c of cells) {
      if (F.seen.has(c)) continue;
      F.seen.add(c);
      const k = s.cellAt(reg.cx(c), reg.cz(c));
      if (k < 0) continue;
      const g = s.mat[k], u = s.under[k], h = s.h[k];
      F.n++; F.top[g]++; F.under[u]++;
      F.moist += s.m[k];
      if (s.w[k] > 0.02) F.water++;
      F.hSum += h; if (h < F.hMin) F.hMin = h; if (h > F.hMax) F.hMax = h;
      if (g === ROCK || g === RED_ROCK || ((u === ROCK || u === RED_ROCK) && s.top[k] < 0.35)) F.rockLayer++;
    }
    if (!F.props) {
      F.props = true;
      const P = this.props();
      if (P) F.rocks = P.toys.filter((t) => t.st === 'out' && /boulder|rock/.test(t.k) && reg.contains(t.x, t.z, 0.6)).length;
      const f = this.fleet.find((m) => m.kind === 'feller' && typeof m.treesIn === 'function');
      F.trees = f ? f.treesIn(reg).length : 0;
    }
    F.stops++;
    return F;
  }
  // the whole area at once (no pickup to drive it, or the survey was cut short: the rest is looked at now)
  surveyNow(reg, F = this.newFound()) { return this.sample(reg, reg.list, F); }
  // what it comes to: shares of the area (0..1), the mean moisture and height, how far the ground rises and falls
  sumUp(F) {
    const n = Math.max(1, F.n), moist = F.moist / n, water = F.water / n;
    return { n: F.n, snow: F.top[SNOW] / n, mud: F.top[MUD] / n, rock: F.rockLayer / n, water, moist,
      bumpy: F.n ? F.hMax - F.hMin : 0, mean: F.hSum / n, rocks: F.rocks, trees: F.trees,
      dry: moist < DRY && water < 0.05, wet: moist > WET || water > 0.15 };
  }
  has(kinds) { return this.fleet.some((m) => kinds.includes(m.kind) && !m.parked); }

  // A quick build's plan (buildjob.js lays the parts out, the pickup has looked at the site): what goes first, what
  // is left out and what is added, from what it found.
  //   pre    steps before every part: plow snow, fell trees, break rock (each only with that machine in the fleet)
  //   drop   parts left out: the water truck's wetting where the ground is already wet
  //   damp   a part added: on dry ground with nothing wetting it, the water truck damps the graded ground
  planBuild(J, F) {
    const S = this.sumUp(F), out = { pre: [], drop: [], damp: null, found: S };
    if (S.snow > 0.15 && this.has(STEP_KINDS.plow)) out.pre.push('plow');
    if (S.trees > 0 && this.has(STEP_KINDS.fell)) out.pre.push('fell');
    if ((S.rocks > 0 || S.rock > 0.04) && this.has(STEP_KINDS.break)) out.pre.push('break');
    if (S.wet) for (const p of J.parts) if (p.kind === 'wet') out.drop.push(p.id);
    if (S.dry && !J.parts.some((p) => p.kind === 'wet' || p.kind === 'water') && this.has(STEP_KINDS.wet)) {
      const g = J.parts.slice().reverse().find((p) => (p.kind === 'grade' || p.kind === 'push') && p.def.zones);
      if (g) out.damp = { id: 'damp', kind: 'wet', zones: g.def.zones, machines: ['watertruck'], after: [g.id], budget: 45 };
    }
    return out;
  }
  // the order the parts start in: the clearing first, then the earthwork (dig, haul, fill, push, grade, pour) in the
  // scene's own order, then the water, then the roller, then the finishing touches (rocks set, trees planted). A part
  // never goes before a part it waits for.
  orderParts(parts) {
    const out = [], placed = new Set(), left = parts.slice(), ids = new Set(parts.map((p) => p.id));
    while (left.length) {
      let bi = -1;
      for (let i = 0; i < left.length; i++) {
        const p = left[i], deps = p.after || p.def.after || [];
        if (!deps.every((d) => placed.has(d) || !ids.has(d))) continue;
        if (bi < 0 || (CLASS[p.kind] ?? 1) < (CLASS[left[bi].kind] ?? 1)) bi = i;
      }
      const [p] = left.splice(Math.max(0, bi), 1);
      out.push(p); placed.add(p.id);
    }
    return out;
  }
  // a painted patch's plan (the pickup surveyed it): its steps in a real crew's order, run one after the other
  planPatch(reg, F, boss = null) {
    this.surveyNow(reg, F);   // anything the stops did not see
    const S = this.sumUp(F), steps = [];
    const add = (k, r = null) => { if (this.has(STEP_KINDS[k])) steps.push(r ? { k, reg: r } : k); };
    if (S.snow > 0.15) add('plow');
    if (S.trees > 0) add('fell');
    if (S.rocks > 0 || S.rock > 0.04) add('break');
    if (S.bumpy > BUMPY) {
      const hi = this.highCells(reg, S.mean + HIGH);
      if (hi) add('dig', hi);
      add('spread');
    }
    add('grade');
    if (S.dry) add('wet');
    if (S.water < 0.15) add('roll');   // standing water: the roller waits for another day
    this.stats.steps = steps.map((q) => (typeof q === 'string' ? q : q.k));
    if (!steps.length) return null;
    const A = copyRegion(reg);
    const cards = [{ m: 'pickup', act: 'survey', state: 'done', who: boss }];
    for (const q of steps) { const k = typeof q === 'string' ? q : q.k; cards.push({ m: STEP_KINDS[k][0], act: ACT[k] || k, state: 'wait', who: null }); }
    const plan = this.showPlan(cards, boss);
    this.chain(A, steps, boss, 'plan', null, plan);
    this.announce(boss, STEP_KINDS[this.stats.steps[0]], A);
    return plan;
  }
  // the cells of a region standing higher than level (the high spots a digger takes down), or null if hardly any
  highCells(reg, level) {
    const s = this.sand, r = new Region(reg.size, reg.ox, reg.oz);
    for (const c of reg.list) { const k = s.cellAt(reg.cx(c), reg.cz(c)); if (k >= 0 && s.h[k] > level) r.add(c); }
    r.version++;
    return r.count >= 3 ? quiet(r) : null;
  }
  // the plan is ready: the site manager says so on the radio, and the first machine answers
  announce(boss, kinds, reg) {
    if (!boss || !kinds) return;
    const I = reg.info();
    let b = null, bd = Infinity;
    for (const m of this.fleet) {
      if (!kinds.includes(m.kind) || m === boss || m.parked) continue;
      const d = Math.hypot(m.root.position.x - I.cx, m.root.position.z - I.cz);
      if (d < bd) { bd = d; b = m; }
    }
    if (b) this.say('plan', boss, b);
  }

  // ---- the picture cards (sitecards.js) ----
  // cards: [{ m: machine kind (its tool bar picture), act: what it does (sitecards.js ACTS), state: 'wait' | 'run' |
  // 'done' | 'skip', who: the machine doing it (a tap on the card picks it), part: a quick build's part (its state is
  // the card's) }]. A newer plan replaces the one shown.
  showPlan(cards, boss = null) {
    const plan = this.plan = { cards, boss, over: false, overT: 0, key: '' };
    this.stats.plans++;
    logOrder(boss || 'pickup', 'plan: ' + cards.map((c) => c.act).join(', '), { pics: cards.length > 1 ? cards.map((c) => c.who || c.m) : null });   // (row 47)
    if (!this.cards && typeof document !== 'undefined' && document.body) {
      this.cards = new SiteCards({ fleet: this.fleet, onPick: (m) => this.pickMachine(m) });
    }
    if (this.cards) this.cards.show(cards);
    plan.key = this.cardKey(plan);
    return plan;
  }
  endPlan(plan, now = false) {
    if (!plan || plan !== this.plan) return;
    plan.over = true;
    if (now) { this.plan = null; if (this.cards) this.cards.tuck(); }
  }
  cardKey(plan) { return plan.cards.map((c) => c.state[0] + (c.who ? c.who.kind : '')).join(','); }
  // a few times a second: the cards follow the parts' states; done a moment after the last step, they tuck away
  planTick() {
    const P = this.plan;
    if (!P) return;
    let open = 0;
    for (const c of P.cards) {
      const p = c.part;
      if (p) {
        c.state = p.state === 'run' ? 'run' : p.state === 'done' ? 'done' : p.state === 'skip' ? 'skip' : 'wait';
        if (p.machines && p.machines[0]) c.who = p.machines[0];
      }
      if (c.state === 'wait' || c.state === 'run') open++;
    }
    if (!open && P.cards.length > 1) P.over = true;
    const key = this.cardKey(P);
    if (key !== P.key) { P.key = key; if (this.cards) this.cards.update(P.cards); }
    if (P.over && (P.overT += TICK) > 3) { this.plan = null; if (this.cards) this.cards.tuck(); }
  }
  // a tap on a card picks its machine (main.js select, through the game's hooks)
  pickMachine(m) {
    const X = typeof window !== 'undefined' ? window.excavate : null;
    if (m && X && typeof X.select === 'function' && !m.parked) X.select(m);
  }

  // ------------------------------------------------------------------ quick builds (buildjob.js)
  phase(job, part, machines) { this.stats.phases.push(`${job}:${part}`); if (this.stats.phases.length > 60) this.stats.phases.shift(); }
  phaseStart(J, p, machines) {
    this.phase(J.id, p.id, machines);
    const B = this.builds.get(J) || { last: [] };
    this.builds.set(J, B);
    // the hand-over on the radio: the machine that finished the part before calls the next one in
    const from = B.last.find((m) => !m.parked && !asleep(m)), to = machines && machines[0];
    // the site manager who planned it hands each step out; with no pickup the machine before calls the next one in
    const boss = J.boss && !J.boss.parked && !asleep(J.boss) ? J.boss : null;
    if (boss && to && boss !== to) { this.say('step', boss, to); this.stats.turns++; }
    else if (from && to && from !== to) { this.say('turn', from, to); this.stats.turns++; }
    if (to) logOrder(to, 'plan step: ' + p.id);   // (row 47) the grown-up's order log
  }
  phaseEnd(J, p, state) {
    this.stats.phases.push(`${J.id}:${p.id}:${state}`);
    const B = this.builds.get(J) || { last: [] };
    if (p.machines && p.machines.length) B.last = p.machines.slice();
    this.builds.set(J, B);
  }
}
