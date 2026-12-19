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
import { ROAD_CREW, Padfoot, Reclaimer, Spreader } from './machines/roadcrew.js';
export const RECIPES = [...ROAD_CREW, R_bulldozer, R_grader, R_wheelloader, R_skidsteer, R_backhoe, R_dumptruck, R_mixer, R_roller, R_watertruck, R_flatbed, R_logtruck, R_rockbreaker, R_snowplow, R_pickup, R_driller];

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
export const MACHINE_CLASSES = { Bulldozer, MotorGrader, WheelLoader, SkidSteer, Backhoe, DumpTruck, MixerTruck, RoadRoller, WaterTruck, FlatbedTruck, LogTruck, RockBreaker, Snowplow, PickupTruck, WellDriller, Padfoot, Reclaimer, Spreader };
// the machines that wake up in the sandbox (the excavator and the tower crane are made in main.js); four dump trucks,
// one for each bed colour (yellow, red, blue, green: DUMP_TRUCKS in dumptruck.js), each its own machine with its own
// orders, teamwork and tool bar button. The Nature Preserve's yard gets the same four (preserve.js parks them all).
// The site manager's pickup comes first: it drives the site and plans the work before the rest start (foreman.js).
export const SANDBOX_MACHINES = [PickupTruck, Bulldozer, WheelLoader, Backhoe, SkidSteer, MotorGrader, ...DUMP_TRUCKS, FlatbedTruck, MixerTruck, WaterTruck, RoadRoller, WellDriller, Padfoot, Reclaimer, Spreader];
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
export function createFleet({ sand, audio, particles, terrain, fleet = [], dotTexture, around = { x: 0, z: 0 }, kinds }) {
  if (!kinds) kinds = newMachinesWanted() ? [...SANDBOX_MACHINES, ...NEW_MACHINES] : SANDBOX_MACHINES;
  const H = sand.size / 2;
  const placed = [];
  // (patches: also keep off the ground patches; only the move off a patch asks this, see below)
  const fits = (S, x, z, heading, gap, patches, also = []) => {
    for (const [zo, r] of S.discs) {
      const cx = x + Math.sin(heading) * zo, cz = z + Math.cos(heading) * zo;
      if (Math.abs(cx) > H - r - 1.6 || Math.abs(cz) > H - r - 1.6) return false;
      if (Math.hypot(cx - around.x, cz - around.z) < 3 + gap + r) return false;
      // row 109: on a ground patch (the gravel, the clay hollow, the mud) the first pick takes no notice of the patch
      // or of the mud's water, so it draws the same spots as plain sand would; the move off the patch keeps off it
      const onPatch = sand.keepOff && sand.keepOff(cx, cz, r);
      if (patches && onPatch) return false;
      if (!onPatch && sand.sample(sand.w, cx, cz) > 0.02) return false;   // never start in the sea
    }
    for (const q of placed) if (discsOverlap(S.discs, heading, x, z, q.S.discs, q.heading, q.x, q.z, gap)) return false;
    for (const q of also) if (discsOverlap(S.discs, heading, x, z, q.S.discs, q.heading, q.x, q.z, gap)) return false;
    for (const o of fleet) {
      if (!o.root) continue;
      const r = o.radius ?? 1.9;
      for (const [zo, rr] of S.discs) if (Math.hypot(x + Math.sin(heading) * zo - o.root.position.x, z + Math.cos(heading) * zo - o.root.position.z) < r + rr + gap) return false;
    }
    return true;
  };
  const out = [], moved = [];
  // the biggest machines find room first
  const order = kinds.slice().sort((A, B) => (B.SPEC.radius || 2) - (A.SPEC.radius || 2));
  for (const C of order) {
    const S = C.SPEC;
    let spot = null;
    // wide gaps first (about 6 units between machines), narrowing only if the box gets crowded
    for (const gap of [6, 4.5, 3, 1.5, 0.45]) {
      for (let k = 0; k < 400 && !spot; k++) {
        const x = (Math.random() * 2 - 1) * (H - 3), z = (Math.random() * 2 - 1) * (H - 3);
        const heading = Math.random() * Math.PI * 2;
        if (fits(S, x, z, heading, gap)) spot = { x, z, heading };
      }
      if (spot) break;
    }
    if (!spot) spot = { x: clamp(around.x + 10, -H + 4, H - 4), z: clamp(around.z + 10, -H + 4, H - 4), heading: Math.random() * Math.PI * 2 };
    placed.push({ S, x: spot.x, z: spot.z, heading: spot.heading });
    // row 109: a machine that landed on a ground patch (the gravel, the clay hollow, the mud), or on a machine moved off
    // one, moves to the nearest free plain ground, with dice of its own. Its first spot stays taken in `placed`, moved
    // spots are kept apart in `moved` and Math.random is not drawn, so every other machine starts exactly where it would
    // with no patches (the crew tests keep their layouts as the ground changes)
    const onPatch = sand.keepOff && S.discs.some(([zo, r]) => sand.keepOff(spot.x + Math.sin(spot.heading) * zo, spot.z + Math.cos(spot.heading) * zo, r));
    if (onPatch || moved.some((q) => discsOverlap(S.discs, spot.heading, spot.x, spot.z, q.S.discs, q.heading, q.x, q.z, 1.5))) {
      let d = ((Math.round(spot.x * 97) ^ Math.round(spot.z * 131)) | 0) || 1;
      const dice = () => { d ^= d << 13; d ^= d >>> 17; d ^= d << 5; return (d >>> 0) / 4294967296; };
      // out toward the sandbox's edge first (away from the middle, where the work goes on), then any way
      let off = null;
      const out0 = Math.atan2(spot.x - around.x, spot.z - around.z);
      for (const [gap, fan] of [[3, 0.5], [1.5, 0.5], [3, 1], [1.5, 1], [0.45, 1]]) {
        for (let k = 0; k < 300 && !off; k++) {
          const a = out0 + (dice() * 2 - 1) * Math.PI * fan, rr = 2 + k * 0.06, x = spot.x + Math.sin(a) * rr, z = spot.z + Math.cos(a) * rr;
          if (fits(S, x, z, spot.heading, gap, true, moved)) off = { x, z, heading: spot.heading };
        }
        if (off) break;
      }
      if (off) { spot = off; moved.push({ S, x: spot.x, z: spot.z, heading: spot.heading }); }
    }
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
