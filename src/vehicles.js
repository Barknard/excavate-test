// The rest of the construction fleet: ten detailed toy machines that share the sandbox with the excavator and the crane.
//
// ============================== Shared Machine API (main.js and input.js use exactly this) ==============================
//  new Machine({ sand, audio, particles, terrain, home: { x, z, heading }, fleet, dotTexture })
//    (every class below takes these same options; fleet is the shared array of all machines incl. the excavator)
//  fields
//    root      THREE.Group, add it to the scene
//    kind      'bulldozer' | 'grader' | 'loader' | 'skidsteer' | 'backhoe' | 'dumptruck' | 'mixer' | 'roller' | 'watertruck'
//              | 'flatbed' | 'logtruck' | 'rockbreaker' | 'snowplow' (those three: the Nature Preserve's machines)
//              | 'pickup' (the site manager's pickup: surveys the site and the foreman plans the steps, machines/pickup.js)
//    label     'Bulldozer', 'Motor Grader', 'Wheel Loader', 'Skid Steer', 'Backhoe', 'Red Dump Truck' (and Yellow, Blue,
//              Green: four dump trucks, see SANDBOX_MACHINES), 'Cement Mixer',
//              'Road Roller', 'Water Truck', 'Flatbed Truck', 'Log Truck', 'Rock Breaker', 'Snowplow'
//    action    'push' | 'grade' | 'scoop' | 'dig' | 'haul' | 'pour' | 'roll' | 'spray' | 'carry' | 'logs' | 'break' | 'plow'
//    state     'asleep' | 'waking' | 'ready' | 'working' | 'driving' | 'sleeping' | 'parking'
//    heading   radians (forward = (sin h, cos h) on x,z)
//    target    the order being worked on (THREE.Vector3) or null
//    drive     current drive goal { x, z } or null
//    orders    queued orders: THREE.Vector3, .area = true for spots planned from a painted area
//              (area passes also carry .to = { x, z }, loader spots .dumpAt = { x, z }; .cells = the painted cells
//              that order works, faded when it is done; .help = the machine it digs for; .haul = a dump truck load)
//    area      the painted Region it is working (region.js), or null; its paint fades cell by cell as the work is done
//    helping   the machine it was called over to help (it digs for it), or null; haulMate (a digger): its dump truck
//    job       dump truck / mixer teamwork: { kind: 'bring' | 'away' | 'fill', mate, left, ... } or null
//    parked, selected (set by main; the selection box is drawn by main)
//    radius    footprint radius for collisions (a circle that covers the machine)
//    halfSize  { x: half width, y: height, z: half length } for main's selection box (centred on root, see boxOffset)
//    boxOffset { x, y, z } extra: where that box is centred relative to root in the machine's own frame (usually z only)
//    discs     extra: [[zOffset, r], ...] a tighter footprint (circles along the machine's length) used between fleet machines
//    load, capacity (haulers and loaders)
//  methods
//    update(dt, time) -> true while anything moves or animates (asleep machines return false at ~no cost)
//    hitPoints() -> array of world THREE.Vector3 for tap picking
//    isAwake(), wake(), sleep(), tapOnMachine() (wake if asleep, else a friendly rev and toot)
//    command(worldPoint) -> true (queues the order, up to 8 taps waiting; wakes the machine if asleep). A tap always wins
//      over helping a friend. Dump truck: "bring a load of sand here" (a free digger is called to fill it; with nobody
//      free and an empty bed it just drives there). Mixer with a low drum: a free loader or skid steer tops it up first.
//    workArea(Region | polygon [{x,z}]) -> true (the painted patch becomes this machine's plan; paint added while it
//      works joins the area). Diggers then call a free empty dump truck to carry the sand away; a dump truck brings
//      up to three loads into the patch, filled by a digger it calls over.
//    readyForLoad(helper) (dump truck, mixer): parked beside that helper and able to take sand (a helper waits for it)
//    cancelOrders(), park(), unpark()
//    haulers (DumpTruck, MixerTruck): canReceive(), bedWorld() -> THREE.Vector3, receive(vol, moist, mat) -> volume taken
//      (mat: the kind of ground poured in, 0 sand, 1 soil, 2 gravel, 3 clay; a load is the kind most of it is, in loadMat)
//  export createFleet({ sand, audio, particles, terrain, fleet, dotTexture, around: { x, z }, kinds }) -> the machines
//    made (kinds: the classes to make; default SANDBOX_MACHINES, plus NEW_MACHINES with ?preserve=1 or ?newmachines=1)
//  export SANDBOX_MACHINES, NEW_MACHINES (LogTruck, RockBreaker, Snowplow: made for the Nature Preserve)
//  export findReceiver(fleet, x, z, reach = 1.4) -> a hauler whose bed is within reach of (x, z) and can take sand, or null
//    (for the excavator: dump into a waiting truck instead of the sand)
//  export mergeMachine(m): draws a machine's parts in a few draw calls (merge.js); createFleet does it for the whole
//    fleet, the excavator and the crane included (m.merged). Parts, names and pivots stay as they were.
//  An idle, empty dump truck drives over to wait beside a working wheel loader. It does the same for the excavator
//  only when excavator.feedsTrucks is true (set that once the excavator's dump step uses findReceiver).
//  command() returns false only while the machine is parked.
//  Teamwork (team.js): only a free machine is ever called (awake or asleep, no orders, not parked, not on a job);
//  one helper per job; fleet.onTeam(a, b) is called when a calls b over (main draws the dotted link).
//  Cement mixer fill scheme: the drum starts 3/4 full, taken in a thin even skim from the sand round its parking spot;
//  a wheel loader can top it up (receive), and if it is empty when sent to pour it "mixes" a new drum for 3 s, skimming
//  the sand within ~3.4 units of where it stands. It pours its whole drum (or an even share per spot of an area) as
//  fully wet sand, or as the kind picked on its job ring (setPour: 'cement' the default wet mix, 'sand', 'soil',
//  'gravel', 'clay', or 'water' from its own tank, see MIX_POURS). Its chute swings and slides out (up to 2.5x) so the
//  pour lands right on the spot, also from where it stands when the spot is in reach behind it.
//  Bucket and bed loads are not part of sand.serialize().
// ======================================================================================================================
//
// All sand edits are mass-conserving: sand is taken with sand.cutBelow and put back with sand.addMound (or evened out
// with flattenRect). The only thing added from nowhere is the water truck's water (sand.addWater), and the gravel a
// rock breaker leaves where it broke a rock up (the rock prop goes, a thin patch of gravel ground is what is left).
import {Atlas,ATLAS} from './machines/atlas.js';
import { SEMIS, Cabover, Longnose } from './machines/semi.js';
import { mergeRig } from './merge.js';
import { LogTruck } from './machines/logtruck.js';
import { RockBreaker } from './machines/rockbreaker.js';
import { Snowplow } from './machines/snowplow.js';
import { Bulldozer } from './machines/bulldozer.js';
import { MotorGrader } from './machines/grader.js';
import { WheelLoader } from './machines/wheelloader.js';
import { SkidSteer } from './machines/skidsteer.js';
import { Backhoe } from './machines/backhoe.js';
import { DumpTruck, DUMP_TRUCKS } from './machines/dumptruck.js';
import { MIX_CAP, MixerTruck } from './machines/mixer.js';
import { RoadRoller } from './machines/roller.js';
import { WaterTruck } from './machines/watertruck.js';
import { AX_X, AX_Y, FlatbedTruck } from './machines/flatbed.js';
import { PickupTruck } from './machines/pickup.js';
import { Trencher, RECIPE as R_trencher } from './machines/trencher.js';
import { WellDriller, RECIPE as R_driller } from './machines/driller.js';
import { AMB, BK, BL, CB, CH, DK, GR, HEFT, LOOKS, LR, OR, RB, RD, Ram, ST, WH, Y, YD, box, cab, clamp, cyl, ease, lamp, lampMarker, lerp, lerpAngle, marker, mats, pin, poseStep, precleaner, profile, propsOf, rails, rbox, rod, solve2, sphere, stack, torus, tube, wrapAngle } from './machines/kit.js';
import { RECIPE as R_bulldozer } from './machines/bulldozer.js';
import { RECIPE as R_grader } from './machines/grader.js';
import { RECIPE as R_wheelloader } from './machines/wheelloader.js';
import { RECIPE as R_skidsteer } from './machines/skidsteer.js';
import { RECIPE as R_backhoe } from './machines/backhoe.js';
import { RECIPE as R_dumptruck } from './machines/dumptruck.js';
import { RECIPE as R_mixer } from './machines/mixer.js';
import { RECIPE as R_roller } from './machines/roller.js';
import { RECIPE as R_watertruck } from './machines/watertruck.js';
import { RECIPE as R_flatbed } from './machines/flatbed.js';
import { RECIPE as R_logtruck } from './machines/logtruck.js';
import { RECIPE as R_rockbreaker } from './machines/rockbreaker.js';
import { RECIPE as R_snowplow } from './machines/snowplow.js';
import { RECIPE as R_pickup } from './machines/pickup.js';
export { Machine, findReceiver } from './machines/machine.js';
export { ACTIONS, canDo } from './machines/actions.js';
export { MIX_POURS } from './machines/mixer.js';

// every machine's recipe (machines/*.js), for check.mjs and anything that wants to list the fleet
import { registerVehicle, spawnVehicle } from './framework/fleet.js';
import { Bramble, BRAMBLE } from './machines/bramble.js';
import { Strata, STRATA } from './machines/strata.js';
import { ROAD_CREW, Padfoot, Reclaimer, Spreader } from './machines/roadcrew.js';
export const RECIPES = [...SEMIS, ATLAS, BRAMBLE, STRATA, ...ROAD_CREW, R_bulldozer, R_grader, R_wheelloader, R_skidsteer, R_backhoe, R_dumptruck, R_mixer, R_roller, R_watertruck, R_flatbed, R_logtruck, R_rockbreaker, R_snowplow, R_pickup, R_driller, R_trencher];

const recipeIds = new Map();
for (const recipe of RECIPES) {
  const id = recipe.spec.kind;
  registerVehicle(id, recipe);
  recipeIds.set(recipe.cls, id);
}

export const NEW_MACHINES = [LogTruck, RockBreaker, Snowplow];

// ======================================================================================================================
//                                                    The fleet
// ======================================================================================================================
export const MACHINE_CLASSES = { Cabover, Longnose, Bulldozer, MotorGrader, WheelLoader, SkidSteer, Backhoe, DumpTruck, MixerTruck, RoadRoller, WaterTruck, FlatbedTruck, LogTruck, RockBreaker, Snowplow, PickupTruck, WellDriller, Trencher, Padfoot, Reclaimer, Spreader, Strata, Bramble };
// the machines that wake up in the sandbox (the excavator and the tower crane are made in main.js); four dump trucks,
// one for each bed colour (yellow, red, blue, green: DUMP_TRUCKS in dumptruck.js), each its own machine with its own
// orders, teamwork and tool bar button. The Nature Preserve's yard gets the same four (preserve.js parks them all).
// The site manager's pickup comes first: it drives the site and plans the work before the rest start (foreman.js).
export const SANDBOX_MACHINES = [PickupTruck, Cabover, Longnose, Atlas, Bulldozer, WheelLoader, Backhoe, SkidSteer, MotorGrader, ...DUMP_TRUCKS, FlatbedTruck, MixerTruck, WaterTruck, RoadRoller, WellDriller, Trencher, Padfoot, Reclaimer, typeof location !== 'undefined' && new URLSearchParams(location.search).get('chips') === '1' ? Spreader : typeof location !== 'undefined' && new URLSearchParams(location.search).get('forge') === '1' ? Strata : Bramble];
// the Nature Preserve's three machines join the fleet in the preserve (?preserve=1); in the sandbox only with the
// hidden test address index.html?newmachines=1
const newMachinesWanted = () => typeof location !== 'undefined' && /[?&](newmachines|preserve)=1\b/.test(location.search || '');

function discsOverlap(a, ah, ax, az, b, bh, bx, bz, margin) {
  for (const [za, ra] of a) for (const [zb, rb] of b) {
    const x1 = ax + Math.sin(ah) * za, z1 = az + Math.cos(ah) * za, x2 = bx + Math.sin(bh) * zb, z2 = bz + Math.cos(bh) * zb;
    if (Math.hypot(x1 - x2, z1 - z2) < ra + rb + margin) return true;
  }
  return false;
}

// One of each machine (of `kinds`; the four painted dump trucks are four kinds of their own here), scattered round the sandbox well apart from each other and from `around` (the
// excavator), each facing its own random way. A fresh layout every time the game loads.
export function createFleet({ sand, audio, particles, terrain, fleet = [], dotTexture, around = { x: 0, z: 0 }, kinds, random = Math.random, piles = [], bays = [] }) {
  if (!kinds) kinds = newMachinesWanted() ? [...SANDBOX_MACHINES, ...NEW_MACHINES] : [...SANDBOX_MACHINES,RockBreaker];
  const H = sand.bound ?? sand.size / 2;
  const placed = [];
  // (patches: also keep off the ground patches; only the move off a patch asks this, see below)
  const fits = (S, x, z, heading, gap, bay=false) => {
    for (const [zo, r] of S.discs) {
      const cx = x + Math.sin(heading) * zo, cz = z + Math.cos(heading) * zo;
      if (Math.abs(cx) > H - r - 1.6 || Math.abs(cz) > H - r - 1.6) return false;
      if (Math.hypot(cx - around.x, cz - around.z) < (bay?1.6:3) + gap + r) return false;
      if ((!bay && !sand.far && sand.keepOff?.(cx,cz,r)) || sand.sample(sand.w,cx,cz)>.012) return false;
      if (piles.some(p=>Math.hypot(cx-p.x,cz-p.z)<r+p.r+.25)) return false;
    }
    for (const q of placed) if (discsOverlap(S.discs, heading, x, z, q.S.discs, q.heading, q.x, q.z, gap)) return false;

    for (const o of fleet) {
      if (!o.root) continue;
      const r = bay && o.kind==='excavator' ? 1.6 : o.radius ?? 1.9;
      for (const [zo, rr] of S.discs) if (Math.hypot(x + Math.sin(heading) * zo - o.root.position.x, z + Math.cos(heading) * zo - o.root.position.z) < r + rr + gap) return false;
    }
    return true;
  };
  const out = [];
  // the biggest machines find room first
  const order = kinds.slice().sort((A, B) => (B.SPEC.radius || 2) - (A.SPEC.radius || 2));
  for (const C of order) {
    const S = C.SPEC;
    let spot = null;
    if(S.kind==='mobilecrane')spot={x:-44.8,z:-9,heading:0};
    if(S.tipper){
      const side=S.short?1:-1;
      spot={x:side*22,z:side*44,heading:side*Math.PI/2};
    }
    if(S.action==='transport'){
      const side=S.short?1:-1;
      spot={x:side*18,z:side*51.6,heading:side*Math.PI/2};
    }
    // The excavator has an assigned bay too. Use its track width at
    // departure instead of reserving its entire rotating arm sweep.
    for(let i=bays.length-1;!spot&&i>=0;i--){
      const q=bays[i];
      if(fits(S,q.x,q.z,q.heading,.28,true)) { spot=bays.splice(i,1)[0];break; }
    }
    // Prefer the central yard. Expand only when the footprint cannot fit.
    for (const [radius,gap] of [[13,1.65],[15,1.32],[17,.94],[18,.6],[21,.46],[H-4,.35]]) {
      for (let k=0;k<260 && !spot;k++) {
        const a=random()*Math.PI*2, d=radius*Math.sqrt(random());
        const x=Math.cos(a)*d,z=Math.sin(a)*d,heading=random()*Math.PI*2;
        if (fits(S,x,z,heading,gap)) spot={x,z,heading};
      }
      if(spot) break;
    }
    // Random rejection can miss a perfectly usable slot in a crowded yard.
    if (!spot) {
      search: for (let d=2;d<H-2;d++) for (let j=0;j<7*d;j++) {
        const a=j*2*Math.PI/(7*d), x=d*Math.cos(a), z=d*Math.sin(a);
        for (const heading of [a,a+Math.PI/2,a+Math.PI,a-Math.PI/2]) {
          if (fits(S,x,z,heading,.25)) { spot={x,z,heading}; break search; }
        }
      }
    }
    if(!spot) throw new Error('No clear start for '+S.kind);
    placed.push({S,...spot});
    const context = { sand, audio, particles, terrain, home: { x: spot.x, z: spot.z, heading: spot.heading }, fleet, dotTexture };
    let id = recipeIds.get(C);
    if (!id) {
      const variant = DUMP_TRUCKS.indexOf(C);
      id = variant < 0 ? C.SPEC.kind : 'dumptruck-' + variant;
      registerVehicle(id, variant < 0
        ? {cls:C, spec:C.SPEC, actions:['drive',C.SPEC.action]}
        : {...R_dumptruck, cls:C, spec:C.SPEC});
      recipeIds.set(C,id);
    }
    const mch = spawnVehicle(id, context);
    out.push(mch);
  }
  // keep the tool bar order the same as before
  out.sort((a, b) => kinds.indexOf(a.constructor) - kinds.indexOf(b.constructor));
  for (const m of out) fleet.push(m);
  // the mixer starts with a drum of wet sand, taken thinly and evenly from the sand round its parking spot
  for (const mch of out) if (mch instanceof MixerTruck) mch.selfLoad(MIX_CAP * 0.75);
  // every machine (the excavator and the crane too) drawn in a few draw calls (merge.js)
  for (const m of fleet) if (m.root && !m.merged) m.merged = mergeMachine(m);
  return out;
}

// Merge a machine's parts into a few draw calls, each part still moving on its own (merge.js). Loads and the mixer's
// pour colours change paint as they go, so they keep drawing on their own.
export function mergeMachine(m) {
  const M = mats(), own = new Set([m.loadMesh, m.hload, ...(m.looks || [])].filter(Boolean));
  return mergeRig(m.root, { exclude: (o) => own.has(o) || o.material === M.sand || o.material === M.wet || (LOOKS && LOOKS.includes(o.material)) }) || true;
}

// The model builders and helpers above, for machines that live in files of their own (feller.js): one export, so a
// new machine is built from the very same parts, paints and arm maths as the rest of the fleet.
export const MACHINE_KIT = { CB, mats, rbox, box, cyl, pin, rod, sphere, profile, tube, torus, marker, cab, lamp, stack, precleaner,
  rails, Ram, lampMarker, solve2, poseStep, propsOf, HEFT, AX_X, AX_Y, ease, lerp, clamp, wrapAngle, lerpAngle,
  palette: { Y, YD, DK, BK, ST, RD, WH, OR, BL, GR, CH, AMB, LR, RB } };
