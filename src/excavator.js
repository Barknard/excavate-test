// The excavator: a detailed cartoon model, rigged boom, stick and bucket, and the little machine brain
// that wakes up, drives, digs one scoop at a time, dumps beside itself and goes back to sleep.
import * as THREE from 'three';
import { strainPuff } from './machines/strain.js';
import { payload } from './framework/fleet.js';
import { GROUND as materialTypes } from './materials.js';
import { VehicleLights, lampAt } from './lights.js';
import { tailMarkers, HEFT } from './machines/kit.js';
import { shiftPose } from './machines/shift.js';
import { profileOf } from './machines/profile.js';
import { LoadHeap, shellFloor, stepBucket } from './loadheap.js';
import { Ride, Heft, wade, trackSag, sagAt, SAG_N } from './ride.js';
import { toon, addOutlineNormals, outlineMaterial, hazardTexture, grilleTexture, glassTexture } from './toon.js';
import * as D from './detail.js';
import * as FD from './fleetdetail.js';
import { ExcavatorPB as PartBuilder } from './detail.js';   // folds the plain toon paints into one atlas mesh per part
import { Region, inArea, strokeOf, alongStroke } from './region.js';
import { recruit, letGo, freshPart, truckComing } from './team.js';
import { GROUND } from './sim.js';
import { anyNear, boxPoints, liftFor, meshesOf, pointsOf } from './hull.js';
import { edgePoints, holdArm, ownBox } from './armclip.js';
import { partLocal } from './grains.js';
import { groundLift } from './tooldepth.js';
import { setUnloadSpot, unloadSpotOf } from './teamup.js';
import { biteShape, cutFloor, atFloor, newBedSpot, bedSpot } from './bite.js';
import { aroundFixed, clearOfFixed } from './crane.js';
import { feet, frameNo, settle, settled, takenBy, overlapAt, blocked, traffic, bump, backOff, sideStep, clearOf, askAside, takeGiveWay, passGiveWay, standoff, moved as movedNow } from './contact.js';

const YELLOW = 0xf2b705, YELLOW_DK = 0xd99a00, DARK = 0x3a3e45, BLACK = 0x1f2124, STEEL = 0xd7dce3, RED = 0xc8452f;
// count what goes into the bucket by kind of ground (call before adding vol to o.load); the load is whatever most of it is
function loadKind(o, k, vol) {
  const heap = o.hheap || o.heap;
  if (heap && vol > 0) heap.inbound = k;
  const t = o.loadK || (o.loadK = new Float32Array(GROUND.length));
  if (!(o.load > 1e-6)) { t.fill(0); o.loadMat = k; }
  t[k] += vol;
  if (t[k] > t[o.loadMat | 0]) o.loadMat = k;
}

const L1 = 2.7;   // boom pin to pin
const L2 = 1.7;   // stick pin to bucket pin
const P0 = new THREE.Vector3(-0.1, 0.95, 0.85); // boom foot pin, in the upper body's frame
const BOOM_MAX = 1.4;   // the boom's highest angle over level (rad, about 80 degrees)
const UPPER_Y = 0.68;
// row 87: how far the teeth hang under the wrist as the bucket swings (carried over a machine); how fast it swings the
// long way round or over a machine (rad/s); the arm curled in and up while it waits for a truck (reaches 1.9 m, inside
// the house's swing)
const SWING_HANG = 0.95, SWING_RATE = 2.4;
// row 92: how long after a tap wakes it with an order it starts to move (its start-up finishing on the way; the long
// arm needs a little longer than the other machines' 0.35 s, kit.js WAKE_GO); woken to make way for another machine it
// moves off after 0.35 s (row 87: a log truck waiting on it ran out of day in cr_logs)
const BOULDER_PAD = 0.06;   // row 66: the bucket keeps this much clear of a standing boulder
const EX_WAKE_GO = 0.6, WAKE_GO_X = 0.35;
const HOLD_TUCK = { r: 1.9, y: 2.4, th: -2.9 };   // (row 66: tucked in closer, r 1.6, the bucket came 0.7 m into the cab)
const TRACK_X = 0.95, TRACK_R = 0.3, TRACK_A = 1.28;
const CAPACITY = 46; // bucket volume in sand-cell units (a big, satisfying scoop)
const TEETH = new THREE.Vector3(0, -0.15, 0.95);   // tooth tips, bucket frame
const CUTTER = new THREE.Vector3(0, -0.05, 0.55);  // middle of the bucket mouth, bucket frame
// row 106: a hauler's bed is in reach when its middle is REACH m from the swing and the bucket's mouth, tipping half open
// (TIP_TH, its angle part way through phase 5), lets go over the bed at least TIP_INSET m in from its walls, and the
// hauler stands clear of the circle the house sweeps (no more than HOUSE_IN m into it) (reachOf)
const REACH = [2.2, 4.5], TIP_TH = -1.4, TIP_INSET = 0.15, HOUSE_IN = 0.05;
const BUCKET_BACK = new THREE.Vector3(0, 0.05, 0.1); // back of the bucket shell, bucket frame
const LOAD_C = new THREE.Vector3(0, 0.05, 0.42);     // the middle of the load in the bucket, bucket frame
// a scoop fills the bucket over about this long of the drag (the bite is taken bit by bit as the teeth go through the
// ground, not all at once), and this share of each bite is thrown up into the bucket as grains (the rest goes in
// straight away, under them)
const FILL_T = 0.85, TOSS = 0.4;
// one scoop's phases (s): reach, drop in, drag and curl (scaled by the bite's drag), lift, swing, dump, return
const DIG_DUR = [0.9, 0.55, 1.4, 0.75, 1.0, 1.1, 0.8];
// the fastest the bucket comes down while digging (m/s): a little over the quickest planned drop (into the sand, about
// 3 m/s). What holds it up (ground it rides over, row 67; a truck's rim or cab it can't clear; its own tracks) can let go
// all at once, and the pose worked out afresh each frame would drop it the whole way in one frame (0.88 m in the scoop test)
const BUCKET_DOWN = 4;
// a fall faster than this (m/s) is a jump, not a planned move (the quickest planned move falls about 6 m/s): only then
// does the bucket ease down at BUCKET_DOWN, so ordinary scoops keep their timing
const BUCKET_JUMP = 9;
// how far out from its own tracks the bucket starts rising over them (m; ownLift)
const OWN_RAMP = 0.5;
// the house swings round no faster than SWING_EASE (rad/s) to catch up with a turn it was held back from (a truck in
// the way, keepBucketAbove's holdArm) and let go of: worked out afresh each frame, the turn would snap round up to 0.9
// rad (3 m at the bucket) in one frame. Only a turn faster than SWING_JUMP is a snap (a planned swing peaks at about 5)
const SWING_EASE = 3, SWING_JUMP = 8;
const NO_BITE = { depth: 1, drag: 1, entry: 0, curl: 0, fill: 1 };

const ease = (t) => t < 0 ? 0 : t > 1 ? 1 : t * t * (3 - 2 * t);
const lerp = (a, b, t) => a + (b - a) * t;
const wrapAngle = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
const lerpAngle = (a, b, t) => a + wrapAngle(b - a) * t;
const _m4 = new THREE.Matrix4();
// the bucket's inside, as the heap sees it (row 78): the shell's inner face, bucket frame (z along, y up the back)
const bkInY = shellFloor([[-0.08, 0.06], [0.03, 0.3], [0.25, 0.48], [0.52, 0.48], [0.74, 0.32], [0.86, 0.06], [0.9, -0.04]].map(([z, y]) => [0.42 + (z - 0.42) * 0.9, 0.18 + (y - 0.18) * 0.88]));
const q0r = (m) => m.pose.r;

// ---------- geometry helpers ----------
function rbox(w, h, d, r = 0.04) {
  const s = new THREE.Shape();
  const x = -w / 2 + r, y = -h / 2 + r, W = w - 2 * r, H = h - 2 * r;
  s.moveTo(x, y); s.lineTo(x + W, y); s.lineTo(x + W, y + H); s.lineTo(x, y + H); s.lineTo(x, y);
  const g = new THREE.ExtrudeGeometry(s, { depth: Math.max(0.001, d - 2 * r), bevelEnabled: true, bevelThickness: r, bevelSize: r, bevelSegments: 2, curveSegments: 4 });
  g.translate(0, 0, -(d - 2 * r) / 2);
  return g;
}
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (r, h, seg = 16, r2) => new THREE.CylinderGeometry(r2 ?? r, r, h, seg);
// profile in (z,y) extruded across x, centred on x
function profile(points, width) {
  const s = new THREE.Shape(points.map(([z, y]) => new THREE.Vector2(z, y)));
  const g = new THREE.ExtrudeGeometry(s, { depth: width, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.015, bevelSegments: 1, curveSegments: 6 });
  g.translate(0, 0, -width / 2);
  g.rotateY(-Math.PI / 2); // shape x -> z, extrude z -> x
  return g;
}
function tube(points, r) {
  const c = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  return new THREE.TubeGeometry(c, 24, r, 6, false);
}
// a cylinder lying along x
const pin = (r, len) => cyl(r, len, 12).rotateZ(Math.PI / 2);

class Ram {
  // hydraulic cylinder between two moving points: yellow barrel and a shiny rod
  constructor(parent, mats, rBarrel, barrelLen) {
    this.group = new THREE.Group();
    parent.add(this.group);
    this.barrelLen = barrelLen;
    const pb = new PartBuilder();
    pb.add(cyl(rBarrel, barrelLen, 14).rotateX(Math.PI / 2).translate(0, 0, barrelLen / 2), mats.yellow);
    pb.add(cyl(rBarrel * 1.2, 0.08, 14).rotateX(Math.PI / 2).translate(0, 0, barrelLen - 0.04), mats.dark);
    pb.add(cyl(rBarrel * 1.15, 0.12, 12).rotateX(Math.PI / 2).translate(0, 0, 0.02), mats.dark);
    pb.build(this.group, { thickness: 0.016 });
    this.rod = new THREE.Group();
    this.group.add(this.rod);
    const rp = new PartBuilder();
    rp.add(cyl(rBarrel * 0.55, 1, 12).rotateX(Math.PI / 2).translate(0, 0, 0.5), mats.steel);
    rp.build(this.rod, { thickness: 0.012 });
    this.rodEnd = new THREE.Group();
    this.group.add(this.rodEnd);
    const ep = new PartBuilder();
    ep.add(cyl(rBarrel * 0.9, 0.1, 12).rotateX(Math.PI / 2), mats.dark);
    ep.build(this.rodEnd, { thickness: 0.012 });
  }
  set(a, b) { // a, b in the group's parent frame
    const d = new THREE.Vector3().subVectors(b, a);
    const len = d.length();
    this.group.position.copy(a);
    this.group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), d.multiplyScalar(1 / Math.max(1e-6, len)));
    const rodLen = Math.max(0.05, len - this.barrelLen * 0.85);
    this.rod.position.z = len - rodLen;
    this.rod.scale.set(1, 1, rodLen);
    this.rodEnd.position.z = len - 0.03;
  }
}

class Bar {
  // a rigid link drawn between two points (the bucket's dog-bone link)
  constructor(parent, mat, w, h) {
    this.mesh = new THREE.Group();
    parent.add(this.mesh);
    const pb = new PartBuilder();
    pb.add(box(w, h, 1).translate(0, 0, 0.5), mat);
    pb.build(this.mesh, { thickness: 0.012 });
  }
  set(a, b) {
    const d = new THREE.Vector3().subVectors(b, a);
    const len = d.length();
    this.mesh.position.copy(a);
    this.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), d.multiplyScalar(1 / Math.max(1e-6, len)));
    this.mesh.scale.set(1, 1, len);
  }
}

// row 104: how it drives (updateDrive reads these, and so does machines/profile.js): crawls at SPEED x its grip, turns
// on the spot at TURN (rad/s, the going does not slow its turn), and drives straight on to the goal without easing in
export const EX = { kind: 'excavator', label: 'Excavator', steer: 'track', speed: 1.6, turnRate: 1.4, ease: [99, 0], tol: 0.08, aim: 0.1, turnGrip: false, load: 0.35, stand: 3.3 };
const EX_VISIT = 0.3;   // about how deep one scoop digs a spot (a deeper Dig digs it again: digAgain)

export class Excavator {
  static EX = EX;
  constructor({ sand, audio, particles, home, terrain, recipe }) {
    this.recipe = recipe;
    this.terrain = terrain || null;
    // shared machine API (see vehicles.js)
    this.kind = 'excavator'; this.label = 'Excavator'; this.action = 'dig';
    this.radius = 2.0; this.halfSize = { x: 1.45, y: 2.25, z: 2.0 }; this.boxOffset = { x: 0, y: 0, z: 0.1 };
    this.selected = false; this.fleet = null; this.feedsTrucks = true;
    this.orders = [];        // dig spots waiting their turn (taps and marked areas)
    this.keepClear = null;   // a marked area: never dump sand back into it
    this.strain = 0;
    this.printAcc = [0, 0];
    this.sand = sand;
    this.audio = audio;
    this.particles = particles;
    this.root = new THREE.Group();
    // (row 85: its engine, tracks and hydraulics sound from where it stands, audio.js)
    if (audio && typeof audio.setMainAt === 'function') audio.setMainAt(this.root.position);
    this.trackOffset = [0, 0];
    this.buildModel();
    this.home = home || { x: 0.6, z: 0.4, heading: -0.7 };
    this.root.position.set(this.home.x, 0, this.home.z);
    this.heading = this.home.heading;
    this.pitch = 0; this.roll = 0;
    this.trackOffset = [0, 0];
    this.sag = [new Float32Array(SAG_N), new Float32Array(SAG_N)];
    this.sinkY = 0; this.grip = 1; this.climb = 0; this.exV = 0;
    // heavy on wide tracks: hardly sinks, slow to get going, barely bounces; leans toward a full bucket held out
    this.heft = new Heft(HEFT.excavator);
    this.state = 'asleep';
    this.t = 0;
    this.load = 0; this.loadMoist = 0; this.loadMat = 0;   // loadMat: the kind of ground in the bucket (0 sand, 1 soil, 2 gravel, 3 clay)
    this.target = null;      // world point the child tapped
    this.queued = null;      // newest tap while busy
    this.idle = 0;
    this.lights = 0;         // 0..1
    this.engine = 0;         // 0 off .. 1 running
    this.rpm = 0;
    this.shake = 0;
    this.side = 1;
    this.parkWanted = false;
    this.parked = false;
    this.prevAngles = null;
    this.hyd = 0;
    // pose of the arm, expressed in the lower body's frame
    this.pose = { swing: 0, r: 2.65, y: 0.4, th: -2.0 };
    this.restPose();
    this.placeOnGround(1);
    this.applyPose();
  }

  // ======================= model =======================
  buildModel() {
    const hazard = hazardTexture(), grille = grilleTexture(), glass = glassTexture();
    const m = this.mats = {
      yellow: toon(YELLOW), yellowDk: toon(YELLOW_DK), dark: toon(DARK), black: toon(BLACK), steel: toon(STEEL),
      red: toon(RED), hazard: toon(0xffffff, { map: hazard }), grille: toon(0xffffff, { map: grille }),
      glass: toon(0xffffff, { map: glass }), rubber: toon(0x2b2d30),
      beacon: new THREE.MeshBasicMaterial({ color: 0x8a5a1a }),
      sand: toon(0xe3c286),
    };
    // the bucket load's look for each kind of ground (sand keeps the old colour)
    m.looks = [m.sand, ...GROUND.slice(1).map((g) => toon(g.gcol[0]))];

    // ----- lower body (tracks, frame) -----
    this.lower = new THREE.Group();
    this.root.add(this.lower);
    const lo = new PartBuilder();
    for (const sx of [-1, 1]) {
      const x = sx * TRACK_X;
      lo.add(rbox(0.34, 0.34, TRACK_A * 2 + 0.1, 0.05), m.yellow, x, TRACK_R, 0);           // track frame
      lo.add(box(0.36, 0.06, 0.5), m.yellowDk, x, TRACK_R + 0.18, -0.4);                      // frame top plate
      lo.add(box(0.05, 0.08, 0.28), m.dark, x + sx * 0.2, TRACK_R + 0.02, 0.55);                // step
      lo.add(box(0.05, 0.08, 0.28), m.dark, x + sx * 0.2, TRACK_R + 0.02, -0.55);
      // bottom rollers and top carrier roller
      for (const z of [-0.84, -0.28, 0.28, 0.84]) lo.add(pin(0.1, 0.4), m.dark, x, 0.18, z);
      lo.add(pin(0.085, 0.38), m.dark, x, TRACK_R * 2 - 0.15, 0);
      // track guards
      lo.add(box(0.06, 0.12, TRACK_A * 1.7), m.dark, x + sx * 0.18, 0.2, 0);
    }
    lo.add(rbox(1.4, 0.32, 1.35, 0.06), m.yellow, 0, 0.42, 0);   // car body
    lo.add(box(1.0, 0.1, 0.5), m.dark, 0, 0.22, 0);
    lo.add(cyl(0.74, 0.12, 28), m.dark, 0, 0.62, 0);             // swing ring
    lo.add(cyl(0.66, 0.06, 28), m.steel, 0, 0.69, 0);
    FD.excLower(lo, TRACK_X);
    lo.build(this.lower);

    // sprockets (rear) and idlers (front) turn with the tracks
    this.wheels = [];
    for (const sx of [-1, 1]) {
      const spr = new THREE.Group();
      spr.position.set(sx * TRACK_X, TRACK_R, -TRACK_A);
      const sp = new PartBuilder();
      sp.add(pin(0.24, 0.3), m.dark);
      sp.add(pin(0.12, 0.34), m.steel);
      for (let k = 0; k < 10; k++) {
        const a = k / 10 * Math.PI * 2;
        sp.add(box(0.28, 0.07, 0.07), m.dark, 0, Math.cos(a) * 0.26, Math.sin(a) * 0.26, -a);
      }
      for (let k = 0; k < 6; k++) { const a = k / 6 * Math.PI * 2; sp.add(pin(0.025, 0.36), m.steel, 0, Math.cos(a) * 0.08, Math.sin(a) * 0.08); }
      FD.excSprocket(sp, sx);
      sp.build(spr, { thickness: 0.014 });
      this.lower.add(spr);
      const idl = new THREE.Group();
      idl.position.set(sx * TRACK_X, TRACK_R, TRACK_A);
      const ip = new PartBuilder();
      ip.add(pin(0.26, 0.28), m.dark);
      ip.add(pin(0.2, 0.32), m.black);
      ip.add(pin(0.08, 0.36), m.steel);
      for (let k = 0; k < 4; k++) { const a = k / 4 * Math.PI * 2; ip.add(box(0.33, 0.05, 0.05), m.dark, 0, Math.cos(a) * 0.14, Math.sin(a) * 0.14, -a); }
      FD.excIdler(ip, sx);
      ip.build(idl, { thickness: 0.014 });
      this.lower.add(idl);
      this.wheels.push(spr, idl);
    }

    // track shoes: instanced plates running round the loop
    const shoe = new PartBuilder();
    shoe.add(box(0.58, 0.07, 0.17), m.black);
    for (const side of [-1,1]) {
      shoe.add(box(.56,.029,.028),m.dark,0,-.047,side*.049,0,0,0,false);
      shoe.add(pin(.026,.032),m.steel,side*.287,0,.036,0,0,0,false);
    }
    shoe.add(box(0.06, 0.05, 0.1), m.dark, 0.12, 0.05, 0);
    shoe.add(box(0.06, 0.05, 0.1), m.dark, -0.12, 0.05, 0);
    const shoeGroup = new THREE.Group();
    shoe.build(shoeGroup, { thickness: 0.012, shadows: false });
    this.perim = 4 * TRACK_A + 2 * Math.PI * TRACK_R;
    this.shoeCount = Math.round(this.perim / 0.19);
    this.shoes = [];
    for (const sx of [-1, 1]) {
      const meshes = [];
      for (const child of shoeGroup.children) {
        const im = new THREE.InstancedMesh(child.geometry, child.material, this.shoeCount);
        im.castShadow = !(child.material instanceof THREE.MeshBasicMaterial);
        im.frustumCulled = false;
        this.lower.add(im);
        meshes.push(im);
      }
      this.shoes.push({ x: sx * TRACK_X, meshes });
    }
    this.layoutShoes();

    // ----- upper body (house, cab, counterweight) -----
    this.upper = new THREE.Group();
    this.upper.position.y = UPPER_Y;
    this.lower.add(this.upper);
    const up = new PartBuilder();
    up.add(rbox(2.3, 0.62, 2.2, 0.07), m.yellow, 0, 0.31, -0.15);                    // deck
    up.add(rbox(2.34, 0.78, 0.42, 0.12), m.yellow, 0, 0.42, -1.38);                   // counterweight
    up.add(box(2.1, 0.24, 0.02), m.hazard, 0, 0.5, -1.6, 0, 0, 0, false);              // hazard stripes on the back
    for (const sx of [-1, 1]) {                                                        // brake (red) and reverse lamps above them
      up.add(box(0.14, 0.07, 0.03), m.red, sx * 0.9, 0.68, -1.6, 0, 0, 0, false);
      up.add(box(0.13, 0.08, 0.03), m.dark, sx * 0.72, 0.68, -1.6, 0, 0, 0, false);
    }
    up.add(box(2.3, 0.05, 0.4), m.dark, 0, 0.82, -1.38);
    up.add(rbox(1.15, 0.26, 1.4, 0.06), m.yellow, -0.58, 0.74, -0.5);                 // engine hood
    up.add(box(0.02, 0.28, 0.75), m.grille, -1.16, 0.36, -0.55, 0, 0, 0, false);       // side grille
    up.add(box(0.7, 0.02, 0.45), m.grille, -0.6, 0.875, -0.7, 0, 0, 0, false);         // hood grille
    up.add(box(0.02, 0.28, 0.5), m.grille, 1.16, 0.36, -0.75, 0, 0, 0, false);         // other side grille
    up.add(box(0.6, 0.02, 0.32), m.dark, -0.62, 0.62, 0.62);                            // walkway
    // exhaust stack with muffler and a bent cap
    up.add(rbox(0.28, 0.16, 0.36, 0.04), m.dark, -0.75, 0.94, -0.75);
    up.add(cyl(0.055, 0.5), m.dark, -0.75, 1.2, -0.75);
    up.add(cyl(0.065, 0.14), m.black, -0.75, 1.47, -0.72, 0.5, 0, 0);
    // handrails along the hood
    for (const z of [-1.1, -0.45, 0.15]) up.add(cyl(0.022, 0.34, 8), m.yellowDk, -1.08, 1.0, z);
    up.add(cyl(0.022, 1.3, 8).rotateX(Math.PI / 2), m.yellowDk, -1.08, 1.17, -0.475);
    // boom foot brackets
    up.add(box(0.12, 0.5, 0.55), m.yellow, P0.x + 0.26, 0.72, 0.78);
    up.add(box(0.12, 0.5, 0.55), m.yellow, P0.x - 0.26, 0.72, 0.78);
    up.add(pin(0.08, 0.68), m.steel, P0.x, P0.y, P0.z);
    // cab
    const cx = 0.66, cz = 0.4;
    up.add(rbox(0.96, 0.32, 1.12, 0.05), m.yellow, cx, 0.78, cz);                     // cab base
    // an open little room with clear glass, so the driver shows: floor, band under the glass, header, back and side walls
    const cg = D.clearGlass();
    up.add(box(0.86, 0.04, 1.02), m.dark, cx, 0.96, cz, 0, 0, 0, false);
    up.add(box(0.9, 0.09, 1.06), m.yellow, cx, 0.98, cz);
    up.add(box(0.9, 0.06, 1.06), m.yellow, cx, 1.89, cz, 0, 0, 0, false);
    up.add(box(0.9, 0.32, 0.03), m.yellow, cx, 1.09, cz - 0.52);
    up.add(box(0.8, 0.28, 0.02), m.dark, cx, 1.1, cz - 0.5, 0, 0, 0, false);
    up.add(box(0.03, 0.86, 0.32), m.yellow, cx - 0.44, 1.44, cz - 0.37);
    up.add(box(0.8, 0.86, 0.02), cg, cx, 1.44, cz + 0.535, 0, 0, 0, false);        // front glass
    up.add(box(0.02, 0.86, 0.95), cg, cx + 0.455, 1.44, cz, 0, 0, 0, false);        // left glass
    up.add(box(0.02, 0.86, 0.7), cg, cx - 0.455, 1.44, cz + 0.17, 0, 0, 0, false);  // right glass
    up.add(box(0.8, 0.6, 0.02), cg, cx, 1.55, cz - 0.535, 0, 0, 0, false);         // back glass
    for (const [px, pz] of [[0.46, 0.54], [-0.46, 0.54], [0.46, -0.54], [-0.46, -0.54]])
      up.add(box(0.07, 1.04, 0.07), m.yellow, cx + px, 1.42, cz + pz);                   // pillars
    up.add(box(0.06, 0.06, 1.06), m.yellow, cx + 0.46, 1.0, cz);                         // door sill
    up.add(rbox(1.04, 0.09, 1.2, 0.035), m.yellow, cx, 1.96, cz);                        // roof
    up.add(box(0.98, 0.03, 0.2), m.dark, cx, 1.98, cz + 0.68, 0.25, 0, 0);               // sun visor
    up.add(box(0.012, 0.5, 0.012), m.black, cx + 0.1, 1.38, cz + 0.55, 0, 0, 0.5, false); // wiper
    up.add(box(0.012, 0.012, 0.18), m.black, cx + 0.47, 1.4, cz + 0.2);                  // door handle
    // seat and operator controls seen through the glass
    D.driver(up, { x: cx, y: 0.98, z: cz, w: 0.9, h: 0.94, d: 1.06, lever: true, hat: D.C.WH });
    FD.excUpper(up, cx, cz, P0);
    // mirror on a stalk
    up.add(cyl(0.015, 0.5, 6), m.dark, cx + 0.58, 1.3, cz + 0.6);
    up.add(rbox(0.04, 0.2, 0.14, 0.015), m.dark, cx + 0.6, 1.58, cz + 0.6);
    up.add(box(0.012, 0.16, 0.1), m.glass, cx + 0.625, 1.58, cz + 0.6, 0, 0, 0, false);
    // grab handle and steps to the cab
    up.add(cyl(0.018, 0.6, 8), m.yellowDk, cx + 0.53, 1.25, cz + 0.45);
    up.add(box(0.28, 0.03, 0.18), m.dark, cx + 0.3, 0.6, cz + 0.68);
    // beacon base
    up.add(cyl(0.08, 0.05, 12), m.dark, cx + 0.25, 2.03, cz - 0.3);
    // work light housings on the roof
    up.add(rbox(0.16, 0.12, 0.1, 0.02), m.dark, cx - 0.32, 2.06, cz + 0.55);
    up.add(rbox(0.16, 0.12, 0.1, 0.02), m.dark, cx + 0.32, 2.06, cz + 0.55);
    up.build(this.upper);

    // its lights (lights.js): two work lights at the front of the roof, brake and reverse lights on the counterweight, the
    // beacon; the beacon's light does not reach under the digger itself (its footprint, as for the fleet's machines)
    for (const [k, lx] of [[0, cx - 0.32], [1, cx + 0.32]]) lampAt(this.upper, 'lamp', k, [lx, 2.06, cz + 0.612], { s: 1.15 });
    tailMarkers(this.upper, { x: 0.9, y: 0.68, z: -1.615, w: 0.14, h: 0.07, rx: 0.72, rw: 0.11, rh: 0.065 });
    lampAt(this.upper, 'beaconAt', '', [cx + 0.25, 2.055, cz - 0.3]);
    this.vlights = new VehicleLights(this, { model: this.upper, dotTexture: this.particles.dotTexture,
      occ: { obj: this.root, hx: this.halfSize.x * 0.92, hz: this.halfSize.z * 0.92, cx: this.boxOffset.x, cz: this.boxOffset.z } });
    this.beacon = this.vlights.top;
    this.exhaustTip = new THREE.Object3D();
    this.exhaustTip.position.set(-0.75, 1.56, -0.68);
    this.upper.add(this.exhaustTip);

    // ----- boom -----
    this.boom = new THREE.Group();
    this.boom.position.copy(P0);
    this.upper.add(this.boom);
    const bm = new PartBuilder();
    bm.add(profile([[-0.22, -0.14], [0.35, -0.12], [1.2, 0.16], [L1 - 0.15, -0.16], [L1 + 0.16, -0.06], [L1 + 0.16, 0.16], [L1 - 0.22, 0.2], [1.36, 0.6], [0.25, 0.28], [-0.22, 0.14]], 0.34), m.yellow);
    bm.add(profile([[1.0, 0.52], [1.5, 0.66], [1.62, 0.56], [1.2, 0.45]], 0.42), m.yellow);   // stick-ram lug
    bm.add(profile([[0.95, 0.06], [1.3, 0.12], [1.28, -0.08], [1.0, -0.12]], 0.5), m.yellow); // boom-ram lug
    bm.add(pin(0.075, 0.46), m.steel, 0, 0, L1);
    bm.add(pin(0.06, 0.58), m.steel, 0, 0.0, 1.15);
    bm.add(pin(0.06, 0.48), m.steel, 0, 0.6, 1.45);
    // hydraulic hoses running along the boom
    for (const hx of [-0.07, 0.07]) bm.add(tube([[hx, 0.2, 0.1], [hx, 0.38, 0.6], [hx, 0.66, 1.3], [hx, 0.5, 2.0], [hx, 0.27, L1 - 0.1]], 0.028), m.black);
    bm.add(rbox(0.14, 0.1, 0.12, 0.02), m.dark, 0, 0.62, 1.15);                // boom work light
    FD.excBoom(bm, L1);
    bm.build(this.boom);

    // ----- stick -----
    this.stick = new THREE.Group();
    this.stick.position.set(0, 0, L1);
    this.boom.add(this.stick);
    const st = new PartBuilder();
    st.add(profile([[-0.46, 0.06], [-0.32, 0.27], [0.35, 0.17], [L2 + 0.07, 0.08], [L2 + 0.07, -0.1], [L2 - 0.25, -0.15], [0.25, -0.18], [-0.38, -0.1]], 0.26), m.yellow);
    st.add(pin(0.065, 0.4), m.steel, 0, 0, L2);
    st.add(pin(0.05, 0.36), m.steel, 0, 0.2, -0.38);
    st.add(pin(0.05, 0.36), m.steel, 0, 0.22, 0.25);
    st.add(pin(0.05, 0.36), m.steel, 0, 0.08, L2 - 0.28);
    for (const hx of [-0.05, 0.05]) st.add(tube([[hx, 0.3, -0.3], [hx, 0.25, 0.2], [hx, 0.2, 0.9], [hx, 0.16, L2 - 0.4]], 0.022), m.black);
    FD.excStick(st, L2);
    st.build(this.stick);

    // ----- bucket -----
    this.bucket = new THREE.Group();
    this.bucket.position.set(0, 0, L2);
    this.stick.add(this.bucket);
    const bk = new PartBuilder();
    const shell = [[-0.08, 0.06], [0.03, 0.3], [0.25, 0.48], [0.52, 0.48], [0.74, 0.32], [0.86, 0.06], [0.9, -0.04]];
    const cxs = 0.42, cys = 0.18;
    const inner = shell.map(([z, y]) => [cxs + (z - cxs) * 0.9, cys + (y - cys) * 0.88]).reverse();
    bk.add(profile([...shell, ...inner], 0.74), m.yellow);
    for (const sx of [-1, 1]) bk.add(profile([...shell, [0.9, -0.06], [-0.08, -0.06]], 0.035), m.yellowDk, sx * 0.385, 0, 0);
    bk.add(profile([[0.84, -0.02], [0.95, -0.1], [0.92, -0.14], [0.8, -0.06]], 0.8), m.dark);       // cutting edge
    for (let k = 0; k < 5; k++) {
      const tx = -0.3 + k * 0.15;
      const tooth = cyl(0.045, 0.16, 8, 0.012).rotateX(Math.PI / 2 + 1.19);
      bk.add(tooth, m.steel, tx, -0.1, 0.92);
    }
    for (const sx of [-1, 1]) {
      bk.add(box(0.05, 0.3, 0.26), m.yellowDk, sx * 0.15, 0.12, 0.0);   // ears
    }
    bk.add(pin(0.055, 0.42), m.steel, 0, 0, 0);
    bk.add(pin(0.045, 0.42), m.steel, 0, 0.32, -0.05);
    FD.excBucket(bk);
    bk.build(this.bucket);
    // sand carried in the bucket (row 78): a heap of what went in (loadheap.js), lying in the shell with its open side
    // up (the heap's frame is the bucket's turned over: heap up = toward the bucket's mouth), sliding the way the bucket
    // tips, so no two scoops look alike
    this.heap = new LoadHeap({ w: 0.7, l: 0.88, nx: 10, nz: 12, cap: CAPACITY, fullH: 0.36, wallH: 0.06, hold: 0.6, lip: 'z1', floor: (x, z) => -bkInY(z - 0.03) });
    this.loadMesh = this.heap.mesh; this.loadMesh.name = 'loadMesh';
    this.loadMesh.rotation.z = Math.PI; this.loadMesh.position.set(0, 0, -0.03);
    this.bucket.add(this.loadMesh);

    // ----- hydraulic rams -----
    this.boomRams = [new Ram(this.upper, m, 0.09, 1.05), new Ram(this.upper, m, 0.09, 1.05)];
    this.stickRam = new Ram(this.boom, m, 0.085, 1.2);
    this.bucketRam = new Ram(this.stick, m, 0.07, 0.85);
    this.link = new Bar(this.stick, m.dark, 0.08, 0.06);

    this.tmp = { a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Vector3() };
  }

  layoutShoes() {
    const dummy = this.dummy || (this.dummy = new THREE.Object3D());
    const P = this.perim, A = TRACK_A, R = TRACK_R;
    for (let t = 0; t < 2; t++) {
      const { x, meshes } = this.shoes[t];
      const off = this.trackOffset[t];
      for (let i = 0; i < this.shoeCount; i++) {
        let s = ((i / this.shoeCount) * P + off) % P;
        if (s < 0) s += P;
        let y, z, ang;
        if (s < 2 * A) { z = A - s; y = 0.035 + (this.sag ? sagAt(this.sag[t], z, A) : 0); ang = 0; }   // bottom run, front to back
        else if (s < 2 * A + Math.PI * R) { const a = (s - 2 * A) / R; z = -A - Math.sin(a) * R; y = R - Math.cos(a) * R + 0.035 * Math.cos(a); ang = -a; } // rear wrap
        else if (s < 4 * A + Math.PI * R) { z = -A + (s - 2 * A - Math.PI * R); y = 2 * R - 0.035; ang = -Math.PI; } // top run
        else { const a = (s - 4 * A - Math.PI * R) / R; z = A + Math.sin(a) * R; y = R + Math.cos(a) * R - 0.035 * Math.cos(a); ang = -Math.PI - a; } // front wrap
        dummy.position.set(x, y, z);
        dummy.rotation.set(ang, 0, 0);
        dummy.updateMatrix();
        for (const im of meshes) im.setMatrixAt(i, dummy.matrix);
      }
      for (const im of meshes) im.instanceMatrix.needsUpdate = true;
    }
    for (let k = 0; k < this.wheels.length; k++) {
      const side = k < 2 ? 0 : 1;
      const r = k % 2 === 0 ? 0.26 : 0.26;
      this.wheels[k].rotation.x = this.trackOffset[side] / r;
    }
  }

  // ======================= helpers =======================
  ground(x, z) { return this.sand.heightAt(x, z); }   // (out in the preserve too: the hills there, not y 0)

  restPose() {
    // bucket resting on the sand in front of the tracks
    this.pose.swing = 0; this.pose.r = 2.75; this.pose.th = -2.1;
    this.pose.y = -UPPER_Y + 0.25;
  }

  // world point -> (swing, r, y) in the lower body's frame
  toLowerPolar(world) {
    const v = this.lower.worldToLocal(world.clone());
    return { swing: Math.atan2(v.x, v.z), r: Math.hypot(v.x, v.z), y: v.y - UPPER_Y };
  }
  worldAtPolar(swing, r, y) {
    return this.lower.localToWorld(new THREE.Vector3(Math.sin(swing) * r, y + UPPER_Y, Math.cos(swing) * r));
  }

  // two-joint reach: wrist at radius r and height y (upper frame) -> boom, stick angles
  solveArm(r, y) {
    const dz = r - P0.z, dy = y - P0.y;
    let D = Math.hypot(dz, dy);
    const Dmin = Math.abs(L1 - L2) + 0.1, Dmax = L1 + L2 - 0.02;
    const k = D < Dmin ? Dmin / D : D > Dmax ? Dmax / D : 1;
    const tz = dz * k, ty = dy * k;
    D = Math.hypot(tz, ty);
    const base = Math.atan2(ty, tz);
    const c = Math.min(1, Math.max(-1, (L1 * L1 + D * D - L2 * L2) / (2 * L1 * D)));
    // the boom stops short of upright (row 66: raised further it leans back into the cab); a pose that would need more
    // holds the boom there and points the stick at it, so the bucket comes out a little further
    const a1 = Math.min(base + Math.acos(c), BOOM_MAX);
    const ex = L1 * Math.cos(a1), ey = L1 * Math.sin(a1);
    const s = Math.atan2(ty - ey, tz - ex);
    return [a1, s];
  }

  applyPose(measure = true) {
    const p = this.pose;
    this.upper.rotation.y = p.swing;
    const [a1, s] = this.solveArm(p.r, p.y);
    this.boom.rotation.x = -a1;
    this.stick.rotation.x = -(s - a1);
    this.bucket.rotation.x = -(p.th - s);
    const angles = [p.swing, a1, s - a1, p.th - s];
    if (measure && this.prevAngles) {
      let sp = 0;
      for (let q = 0; q < 4; q++) sp += Math.abs(angles[q] - this.prevAngles[q]);
      this.jointSpeed = sp;
    }
    if (measure) this.prevAngles = angles;
    // rams follow their pins
    this.upper.updateMatrixWorld(true);
    const { a, b } = this.tmp;
    for (let q = 0; q < 2; q++) {
      const sx = q ? 0.22 : -0.22;
      a.set(P0.x + sx, 0.55, 1.28);
      b.set(sx, 0.0, 1.15);
      this.boom.localToWorld(b); this.upper.worldToLocal(b);
      this.boomRams[q].set(a, b);
    }
    a.set(0, 0.6, 1.45);
    b.set(0, 0.2, -0.38);
    this.stick.localToWorld(b); this.boom.worldToLocal(b);
    this.stickRam.set(a, b);
    a.set(0, 0.22, 0.25);
    b.set(0, 0.32, -0.05);
    this.bucket.localToWorld(b); this.stick.worldToLocal(b);
    this.bucketRam.set(a, b);
    this.link.set(new THREE.Vector3(0, 0.08, L2 - 0.28), b);
  }

  // clipping guard: if the bucket teeth or the stick end would be inside the sand, raise the arm until they clear it;
  // and the bucket and the stick's end never go into another machine's body (hull.js: a dump truck's bed counts as
  // solid up to its rim, so the bucket stops above the rim and tips from there). `sand` false: the machines only (a
  // bite going into the ground is meant to)
  keepBucketAbove(sand = true) {
    this.upper.updateMatrixWorld(true);
    const near = !!this.fleet && anyNear(this, 11);
    for (let k = 0; k < 3; k++) {
      let lift = 0;
      if (sand) for (const q of [TEETH, CUTTER, BUCKET_BACK]) {
        const w = this.pointOnBucket(q);
        const g = this.ground(w.x, w.z);
        lift = Math.max(lift, g + 0.06 - w.y);
      }
      // nor into its own tracks (row 66: a curled bucket dragged in close came into the front of the tracks)
      if (q0r(this) < 3.3) lift = Math.max(lift, this.ownLift());
      // nor into a standing boulder (row 66, the Nature Preserve): it comes up over the rock's dome, digging or not
      lift = Math.max(lift, this.boulderLift());
      if (near) {
        const P = this._clipPts || (this._clipPts = [edgePoints(this.bucket, new Set(), 0.3), edgePoints(this.stick, new Set([this.bucket]), 0.5), edgePoints(this.boom, new Set([this.stick]), 0.7)]);
        lift = Math.max(lift, liftFor(this, this.bucket, P[0], 0.08), liftFor(this, this.stick, P[1], 0.1), liftFor(this, this.boom, P[2], 0.1));
      }
      if (lift <= 0.001 || this.pose.y > 3.2) break;   // (no higher than the arm reaches up)
      this.pose.y = Math.min(3.2, this.pose.y + lift);
      this.applyPose(false);
      this.upper.updateMatrixWorld(true);
    }
    // where lifting cannot clear it (a mixer's drum stands taller than the arm reaches; row 66), the arm does not swing
    // or reach further in: it holds the last turn and reach that went no deeper, and the other machine, meeting an arm
    // that stands still, waits or goes round
    const st = this._clipHold || (this._clipHold = { ok: null, d: 0 });
    if (!near) { st.ok = null; st.d = 0; this._held = false; return; }
    const P = this._clipPts, q = this.pose;
    // (row 87: the house too, its counterweight swinging round behind: it holds the turn that would carry it into a
    // truck beside it, as the arm does)
    const H = this._housePts || (this._housePts = edgePoints(this.upper, new Set([this.boom]), 0.4));
    const d = Math.max(liftFor(this, this.bucket, P[0], 0.05), liftFor(this, this.stick, P[1], 0.05), liftFor(this, this.boom, P[2], 0.05), liftFor(this, this.upper, H, 0.05));
    const keep = holdArm(st, d, [q.swing, q.r]);
    this._held = !!keep;
    if (keep) { q.swing = keep[0]; q.r = keep[1]; this.applyPose(false); this.upper.updateMatrixWorld(true); }
  }

  // row 66: how far up the bucket must go to be clear of the standing boulders beside it (the Nature Preserve). A boulder
  // is two discs of rock (fell.js), each a dome as high as 0.8 of its size; the ones fell.js handed out as obstacles
  // this frame or the last (alive and near) are the ones that count. 0: none in the way
  boulderLift() {
    const c = this._fell;
    if (!c || !c.big.length) return 0;
    const F = frameNo(), p = this.root.position;
    let need = 0, P = null, e = null;
    for (const o of c.big) {
      if (o.tree || !(o.stamp >= F - 1) || !o.w) continue;
      if (Math.abs(o.x - p.x) > 9 || Math.abs(o.z - p.z) > 9) continue;
      if (!P) { P = this._bPts || (this._bPts = edgePoints(this.bucket, new Set(), 0.15)); e = this.bucket.matrixWorld.elements; }
      const base = this.ground(o.x, o.z), top = 0.8 * o.s + BOULDER_PAD, w = o.w;
      for (let i = 0; i < P.length; i += 3) {
        const a = P[i], b = P[i + 1], d = P[i + 2];
        const x = e[0] * a + e[4] * b + e[8] * d + e[12], y = e[1] * a + e[5] * b + e[9] * d + e[13], z = e[2] * a + e[6] * b + e[10] * d + e[14];
        if (y > base + top) continue;
        for (let j = 0; j < w.length; j += 3) {
          const r = w[j + 2] + BOULDER_PAD, h = Math.hypot(x - w[j], z - w[j + 1]);
          if (h >= r) continue;
          const yd = base + top * Math.sqrt(1 - (h / r) * (h / r));
          if (yd - y > need) need = yd - y;
        }
      }
    }
    return need;
  }
  // how far up the bucket must go to be clear of its own tracks (the undercarriage's box, 0.05 over its top). It starts
  // rising OWN_RAMP before the bucket is over the tracks, so a bucket dragged in at the ground comes up over them
  // instead of jumping up 0.4 to 0.8 m in one frame where it reaches the tracks' edge
  ownLift() {
    const B = this._ownBox || (this._ownBox = ownBox(this.lower, new Set([this.upper])));
    const P = this._ownPts || (this._ownPts = edgePoints(this.bucket, new Set(), 0.3));
    _m4.copy(this.lower.matrixWorld).invert().multiply(this.bucket.matrixWorld);
    const e = _m4.elements;
    let need = 0;
    for (let i = 0; i < P.length; i += 3) {
      const x = P[i], y = P[i + 1], z = P[i + 2];
      const lx = e[0] * x + e[4] * y + e[8] * z + e[12], lz = e[2] * x + e[6] * y + e[10] * z + e[14];
      const out = Math.max(B[0] - 0.05 - lx, lx - B[3] - 0.05, B[2] - 0.05 - lz, lz - B[5] - 0.05);
      if (out >= OWN_RAMP) continue;
      const ly = e[1] * x + e[5] * y + e[9] * z + e[13];
      if (ly < B[4] + 0.05) need = Math.max(need, (B[4] + 0.05 - ly) * (out > 0 ? 1 - out / OWN_RAMP : 1));
    }
    return need;
  }

  pointOnBucket(local) {
    return this.bucket.localToWorld(local.clone());
  }

  // sits on the sand through a soft suspension (ride.js): k >= 1 jumps straight there, otherwise it springs there
  placeOnGround(k) {
    const ps = this.root.position;
    if (!this.ride) { this.ride = new Ride(1.25, TRACK_X, { samples: 5, freq: 2.2, damp: 0.4 }); this.groundFn = (x, z) => this.ground(x, z); }
    const R = this.ride, H = this.heft;
    if (!H.ride) { H.ride = R; R.tune(H.freq, H.damp); }
    if (k >= 1) H.sense(this.sand, ps.x, ps.z);
    H.apply(R);   // the lean toward a loaded bucket (see heftPose)
    R.aim(this.groundFn, ps.x, ps.z, this.heading);
    if (k >= 1) R.snap(); else { R.step(this.dt || 1 / 60); this.rideMoved = true; }
    // wide tracks hardly sink: a little in loose or puddled ground, a touch more with a full bucket
    const kk = k >= 1 ? 1 : Math.min(1, (this.dt || 1 / 60) * 6);
    this.sinkY = (this.sinkY || 0) + (this.heft.sinkAt(0.4, this.heft.puddle / 8) - (this.sinkY || 0)) * kk;
    ps.y = R.y - this.sinkY; this.pitch = R.pitch; this.roll = R.roll;
    this.root.rotation.set(this.pitch, this.heading, this.roll, 'YXZ');
    // the bottom run of each track droops into hollows between its rollers
    if (this.sag && trackSag(this, this.sag, TRACK_X, TRACK_A, k >= 1 ? 1 : Math.min(1, (this.dt || 1 / 60) * 12))) this.layoutShoes();
  }

  // uphill is slow (heavy as it is), downhill a touch quicker, puddles drag a little (tracks spread the weight, so
  // less than tyres), it takes a moment to get going, and wide tracks grip where tyres would spin (see Heft.traction)
  feelTraction(dir, pv = 0) {
    const ps = this.root.position, H = this.heft, R = this.ride;
    H.sense(this.sand, ps.x, ps.z);
    const climb = -Math.sin(R ? R.gp : this.pitch) * dir;
    H.traction(this.dt || 1 / 60, climb, pv);
    this.grip = H.go;
    this.climb += (climb - this.climb) * Math.min(1, (this.dt || 1 / 60) * 4);
  }

  // a full bucket held out leans the whole machine a little toward it (the far track just lifts), more the further out
  // it reaches; the bucket's weight also makes it heavier to drive and a touch lower on soft ground
  heftPose() {
    const H = this.heft, p = this.pose, fr = payload(this, materialTypes, CAPACITY), S = HEFT.excavator.shift;
    const R = Math.min(1.7, Math.max(0.5, p.r / S.reach));
    H.carry(EX.load * fr);
    shiftPose(H, S, fr, R * Math.cos(p.swing), R * Math.sin(p.swing));   // (row 99, machines/shift.js)
    if (this.ride && H.changed(this.ride)) this.placeOnGround(0.5);
  }

  // keep riding while the body still bounces, and look every quarter second whether the sand moved under it
  keepRiding(dt) {
    if (!this.ride) return;
    if (this.rideMoved) { this.rideMoved = false; return; }
    this.rideT = (this.rideT || 0) - dt;
    if (!this.ride.settled()) { this.placeOnGround(0.5); this.rideMoved = false; return; }
    if (this.rideT > 0) return;
    this.rideT = 0.25;
    const ps = this.root.position;
    this.ride.aim(this.groundFn, ps.x, ps.z, this.heading);
    if (!this.ride.settled()) { this.placeOnGround(0.5); this.rideMoved = false; }
  }

  hitPoints() {
    const out = [this.root.localToWorld(new THREE.Vector3(0, 0.8, 0)), this.upper.localToWorld(new THREE.Vector3(0.66, 1.3, 0.4))];
    return out;
  }

  // ======================= commands =======================
  isAwake() { return this.state !== 'asleep' && this.state !== 'sleeping' && !this.parked; }

  tapOnMachine() {
    if (this.parked) return;
    this.idle = 0;
    if (this.state === 'asleep' || this.state === 'sleeping') this.wake();
    else { this.audio.rev(); this.honk(); }
  }

  // a soft toot when someone taps the cab (not more than about once a second)
  honk() {
    if (this.parked || !this.isAwake()) return;
    const now = performance.now();
    if (now - (this.honkAt || -9e9) < 1100) return;
    this.honkAt = now;
    this.audio.horn(0.82, 0.6);
  }

  wake(nudged = false) {
    if (this.state !== 'asleep' && this.state !== 'sleeping') return;   // already up (a second wake would start it over)
    this.state = 'waking';
    this.t = 0;
    this.idle = 0;
    this.fromPose = { ...this.pose };
    this.audio.engineStart();
    if (!nudged) this.haptic(30);   // (woken by a friend's radio call to make way: no buzz in the child's hand)
  }

  sleep() {
    this.state = 'sleeping';
    this.t = 0;
    this.fromPose = { ...this.pose };
    this.audio.engineStop();
  }

  clampInside(world) {
    const p = world.clone ? world.clone() : new THREE.Vector3(world.x, world.y || 0, world.z);   // the foreman sends a plain {x, y, z}
    const m = 0.3, s = (this.sand.bound ?? this.sand.size / 2) - m;
    p.x = Math.max(-s, Math.min(s, p.x)); p.z = Math.max(-s, Math.min(s, p.z));
    return p;
  }

  // a tap: dig here. Taps line up as orders (up to MAX_ORDERS), each shown with a paint mark.
  dig(world) {
    if (!this.isAwake()) return false;
    this.idle = 0;
    const p = this.clampInside(world);
    p.order = true;
    if (this.state === 'ready' || (this.state === 'driving' && this.drive && this.drive.aside)) this.startTarget(p);
    else {
      this.orders.push(p);
      // keep at most 8 taps waiting (area spots are not counted)
      const taps = this.orders.filter((o) => !o.area);
      if (taps.length > 8) this.orders.splice(this.orders.indexOf(taps[0]), 1);
    }
    return true;
  }

  // a marked area: wake up if needed and dig it all out, spot by spot
  digArea(spots, polygon) {
    if (this.parked) return false;
    this.keepClear = polygon;
    const pts = spots.map((s) => { const p = this.clampInside(s); p.order = true; p.area = true; if (s.cells) p.cells = s.cells; if (s.seq !== undefined) p.seq = s.seq; if (s.deep) { p.deep = s.deep; p.floor = s.floor; } return p; });
    this.orders.push(...pts);
    this.idle = 0;
    if (this.state === 'asleep' || this.state === 'sleeping') this.wake();
    else if (this.state === 'ready') this.nextOrder();
    return true;
  }

  // next spot: the nearest waiting order, so the digger works its way across an area instead of zigzagging
  nextOrder() {
    if (!this.orders.length) { if (this.keepClear) this.keepClear = null; return false; }
    const pos = this.root.position;
    let bi = 0, bd = Infinity;
    // taps are taken in the order they came; area spots nearest-first
    if (!this.orders[0].area) bi = 0;
    else if (this.orders[0].seq !== undefined) {
      // a painted stroke's spots: in stroke order (region.js alongStroke)
      for (let i = 0, bs = Infinity; i < this.orders.length && this.orders[i].area; i++) if (this.orders[i].seq !== undefined && this.orders[i].seq < bs) { bs = this.orders[i].seq; bi = i; }
    } else for (let i = 0; i < this.orders.length; i++) {
      const o = this.orders[i];
      if (!o.area) break;
      const d = Math.abs(Math.hypot(o.x - pos.x, o.z - pos.z) - 3.2);
      if (d < bd) { bd = d; bi = i; }
    }
    const [p] = this.orders.splice(bi, 1);
    this.startTarget(p);
    return true;
  }

  cancelOrders() { this.orders.length = 0; this.keepClear = null; this.queued = null; if (this.helping) letGo(this); }

  // the stop sign: forget every order, let go of what's in the bucket, fold the arm back and wait right here
  stopNow() {
    this.cancelOrders(); this.parkWanted = false;
    if (this.state === 'asleep' || this.state === 'sleeping' || this.state === 'waking') return;
    if (this.load > 1e-6) {
      const lip = this.pointOnBucket(TEETH), lim = (this.sand.bound ?? this.sand.size / 2) - 0.4;
      this.sand.addMound(Math.max(-lim, Math.min(lim, lip.x)), Math.max(-lim, Math.min(lim, lip.z)), 0.75, this.load, this.loadMoist, this.loadMat);
      this.load = 0;
    }
    if (this.audio) this.audio.setPour(0);
    this.target = null; this.drive = null; this.dump = this.dump || {};
    this.fromPose = { ...this.pose };
    this.state = 'stowing'; this.t = 0; this.idle = 0;
  }

  // shared machine API
  command(world) {
    if (this.parked) return false;
    if (this.helping) letGo(this);   // the child's own order wins over helping a friend
    if (this.isAwake()) return this.dig(world);
    const p = this.clampInside(world); p.order = true;
    this.orders.push(p);
    this.idle = 0;
    this.wake();
    return true;
  }
  // a tap on the ground with the digger picked (input.js): just drive there, no digging. Digging comes only from a
  // painted patch (workArea). One move waits at a time; a move under way turns to the newer spot at once.
  goTo(world, opts = null) {
    if (this.parked) return false;
    const TR = this.fleet && this.fleet.travel;
    if (TR && TR.driving && TR.driving(this)) TR.stop(this);   // the preserve: a long drive under way ends here
    if (this.helping) letGo(this);
    const p = this.clampInside(world);
    p.order = true; p.go = true;
    const face = opts && Number.isFinite(opts.face) ? opts.face : (Number.isFinite(world.face) ? world.face : undefined);
    if (face !== undefined) p.face = face;
    for (let i = this.orders.length - 1; i >= 0; i--) if (this.orders[i].go) this.orders.splice(i, 1);
    if (this.queued && this.queued.go) this.queued = null;
    this.idle = 0; this.napAfter = null; this.asideGoal = null;
    if (!this.isAwake()) { this.orders.push(p); this.wake(); return true; }
    if (this.state === 'ready' || (this.state === 'driving' && this.drive && (this.drive.aside || this.drive.go))) this.startTarget(p);
    else if (this.state === 'digging' || this.state === 'holding' || this.state === 'stowing' || this.state === 'driving') {
      // row 92: busy with a scoop (or waiting for a truck, folding up, on its way to a dig): it leaves that at once and
      // goes, the arm coming up to carry on the way; the spot it was on waits, first in line after the move
      this.breakOff();
      this.startTarget(p);
    }
    else this.orders.unshift(p);   // (parking: it goes there once it has turned round)
    return true;
  }
  // stop what it is doing for a move (goTo): a bucketful being tipped goes out now where it was going; a load still in
  // the bucket stays in it (curled, carried), and the spot it was digging goes back into line, first after the move
  breakOff() {
    const T = this.target;
    if (this.state === 'digging') {
      if (this.phase === 5 && this.load > 0) this.pourOut(this.load, this.pointOnBucket(TEETH), this.pointOnBucket(CUTTER), this.dump && this.dump.truck);
      if (this.audio) { this.audio.setScrape(0); this.audio.setPour(0); }
      this.strain = 0;
    }
    this.waitTruck = false;
    if (T && T.area && !T.go) this.orders.unshift(T);
    this.target = null; this.drive = null;
    this.fromPose = { ...this.pose };
  }
  // a painted Region (or an old outline polygon): dig out exactly the painted cells. Paint added while it is still
  // digging joins the area and only the new (or already dug) part gets new spots. With nobody to carry the sand away,
  // a free empty dump truck is called over.
  workArea(shape) {
    if (this.parked) return false;
    const reg = Region.from(shape, this.sand.size);
    if (!reg || !reg.count) return false;
    if (this.helping) letGo(this);
    let part = reg;
    if (this.area && !this.area.finished && this.area !== reg) { const r2 = reg.inFrameOf(this.area); part = freshPart(r2, this.area); this.area.merge(r2); }
    else this.area = reg;
    const spots = part.count ? areaSpots(part, this.sand) : [];
    part.assign(spots);
    // a painted stroke: dig from where the brush began, rows across its way, one after the next (nextOrder: seq)
    if (part !== reg && !part.stroke) part.stroke = reg.stroke;
    const st = strokeOf(part);
    if (st) { alongStroke(spots, st, 1.0); const s0 = this.seqN = (this.seqN || 0) + 1000; for (const s of spots) s.seq += s0; }
    // dug deeper (the mouse wheel's depth, input.js, or cells painted again: their level, row 41): each spot is dug
    // again until it is that much deeper than one scoop takes it from the ground it has now (digAgain). The depth is the
    // deepest level among the spot's own cells (region.js deepOf; the stroke's st.deep where the area has no levels)
    for (const s of spots) {
      const d = part.deepOf ? part.deepOf(s.cells, st) : (st && st.deep > 0 ? st.deep : 0);
      if (d > 0) { s.deep = d; s.floor = this.ground(s.x, s.z) - EX_VISIT - d; }
    }
    this.digArea(spots, this.area);
    if (!this.haulMate && this.fleet) {
      const I = this.area.info();
      const t = recruit(this.fleet, I.cx, I.cz, ['dumptruck'], (m) => m.load < m.capacity * 0.1);
      if (t && t.haulAway) t.haulAway(this);
    }
    return true;
  }
  // at the dig: a helper waits (arm up) for the truck it is helping to be ready beside it
  arriveDig() {
    const T = this.target;
    this.waitTruck = false;
    if (T && T.help && !(T.help.readyForLoad && T.help.readyForLoad(this))) { this.state = 'holding'; this.t = 0; return; }
    // the foreman (foreman.js): hold the scoop for a truck backing in rather than spill the sand, for a rock still being
    // broken, or for a machine going by through the swing
    const F = this.fleet && this.fleet.foreman;
    if (F && F.holdDigger(this)) { this.waitTruck = true; this.state = 'holding'; this.t = 0; return; }
    this.beginDig();
  }

  park() {
    this.parkWanted = true; this.napAfter = null; this.asideGoal = null;
    this.cancelOrders();
    if (this.state === 'asleep') { this.parked = true; return; }
    if (this.state === 'ready' || this.state === 'driving' || this.state === 'waking') this.startPark();
  }

  unpark() { this.parked = false; this.parkWanted = false; this.napAfter = null; }

  startPark() {
    this.state = 'parking';
    this.target = null;
    this.t = 0;
    this.drive = { x: this.home.x, z: this.home.z, finalHeading: this.home.heading };
    this.fromPose = { ...this.pose };
  }

  startTarget(p) {
    this.napAfter = null; this.asideGoal = null;   // a real order: it stays awake for it
    if (p.go) {
      // a move: drive right to the spot and stop there (nothing to dig, no arm swung toward it)
      this.target = null; this.queued = null;
      const lim = (this.sand.bound ?? this.sand.size / 2) - 1.75;
      const spot = { x: Math.max(-lim, Math.min(lim, p.x)), z: Math.max(-lim, Math.min(lim, p.z)), go: true };
      if (p.face !== undefined) { spot.finalHeading = p.face; spot.face = p.face; }
      clearOfFixed(this.fleet, this, spot, 2.1);   // never onto the crane's footing
      this.drive = spot; this.state = 'driving'; this.t = 0;
      return;
    }
    this.target = p;
    this.queued = null;
    // where to stand: a comfortable reach from the target, staying inside the box
    const pos = this.root.position;
    let dx = p.x - pos.x, dz = p.z - pos.z;
    const d = Math.hypot(dx, dz);
    const want = EX.stand;
    if (d > 2.2 && d < 4.5) { this.arriveDig(); return; }
    dx /= d || 1; dz /= d || 1;
    let mx = p.x - dx * want, mz = p.z - dz * want;
    const lim = (this.sand.bound ?? this.sand.size / 2) - 1.75;
    mx = Math.max(-lim, Math.min(lim, mx)); mz = Math.max(-lim, Math.min(lim, mz));
    const spot = { x: mx, z: mz };
    clearOfFixed(this.fleet, this, spot, 2.1);   // never stand on the crane's footing
    this.drive = spot;
    this.state = 'driving';
    this.t = 0;
  }

  // ======================= update =======================
  update(dt, time) {
    settle(this.fleet, time, dt);   // once a frame for everyone: bodies that overlap are pushed apart (contact.js)
    // asleep and still: almost free. Every quarter second, check whether the sand moved under it.
    if (this.restful && this.state === 'asleep' && this.shake <= 0) {
      this.gcheck = (this.gcheck || 0) - dt;
      if (this.gcheck > 0) return false;
      this.gcheck = 0.25;
      const ps = this.root.position;
      this.ride.aim(this.groundFn, ps.x, ps.z, this.heading);
      if (this.ride.settled()) return false;
    }
    this.restful = false;
    this.t += dt;
    this.dt = Math.min(dt, 0.05);
    this.root.updateMatrixWorld(true);
    const p = this.pose;
    let moving = 0, load = 0.2;
    if (this.hand && this.hand.drives(this)) ({ moving, load } = this.hand.stepEx(this, dt));   // driven by hand with the arrow keys (handdrive.js, row 107): its own job waits
    else switch (this.state) {
      case 'asleep':
        break;
      case 'waking': {
        const k = ease((this.t - 0.6) / 1.2);
        const ready = this.readyPose();
        p.r = lerp(this.fromPose.r, ready.r, k); p.y = lerp(this.fromPose.y, ready.y, k); p.th = lerp(this.fromPose.th, ready.th, k);
        p.swing = lerpAngle(this.fromPose.swing, 0, k);
        this.shake = Math.max(0, 1 - this.t / 1.1) * (this.t > 0.15 ? 1 : 0);
        if (this.t > 0.3 && !this.puffed) { this.puffed = true; this.puff(10, 0.35); }
        this.lights = Math.min(1, Math.max(0, (this.t - 0.4) * 3));
        // row 92: woken by an order it pulls away at once; the arm comes up to carry as it drives (to make way for
        // another machine it runs through the whole start-up, as the other machines do)
        if (this.t > 1.9 || (this.t > EX_WAKE_GO && (this.orders.length || this.queued)) || (this.t > WAKE_GO_X && this.asideGoal)) {
          this.puffed = false; this.state = 'ready'; this.idle = 0;
          if (this.asideGoal) { this.drive = this.asideGoal; this.asideGoal = null; this.state = 'driving'; this.t = 0; }   // woken to make way
          else if (this.parkWanted) this.startPark();
        }
        break;
      }
      case 'stowing': {
        const k = ease(this.t / 1.0), ready = this.readyPose();
        p.r = lerp(this.fromPose.r, ready.r, k); p.y = lerp(this.fromPose.y, ready.y, k); p.th = lerp(this.fromPose.th, ready.th, k);
        p.swing = lerpAngle(this.fromPose.swing, 0, k);
        load = 0.4;
        if (this.t > 1.05) { this.state = 'ready'; this.idle = 0; this.keepClear = null; }
        break;
      }
      case 'ready':
        this.idle += dt;
        if (this.queued) this.startTarget(this.queued);
        else if (this.orders.length) this.nextOrder();
        else if (this.napAfter) { if (this.helping || this.target) this.napAfter = null; else if (this.idle > 2.5) this.napAgain(); }   // made way while asleep
        else if (this.idle > 25) this.sleep();
        break;
      case 'sleeping': {
        const k = ease(this.t / 1.8);
        const rest = this.restTarget();
        p.r = lerp(this.fromPose.r, rest.r, k); p.y = lerp(this.fromPose.y, rest.y, k); p.th = lerp(this.fromPose.th, rest.th, k);
        p.swing = lerpAngle(this.fromPose.swing, 0, k);
        this.lights = Math.max(0, 1 - this.t / 1.2);
        if (this.t > 2.2) { this.state = 'asleep'; if (this.parkWanted) this.parked = true; }
        break;
      }
      case 'driving':
      case 'parking': {
        const r = this.updateDrive(dt);
        moving = r.moving; load = 0.7;
        // keep the arm carried high and the upper turned toward the target while driving
        const ready = this.readyPose();
        let sw = 0;
        if (this.target) sw = this.toLowerPolar(this.target).swing;
        p.swing = lerpAngle(p.swing, this.state === 'parking' ? 0 : sw, Math.min(1, dt * 2.5));
        p.r += (ready.r - p.r) * Math.min(1, dt * 3); p.y += (ready.y - p.y) * Math.min(1, dt * 3); p.th += (ready.th - p.th) * Math.min(1, dt * 3);
        if (r.arrived) {
          if (this.state === 'parking') this.sleep();
          else if (this.drive && (this.drive.aside || this.drive.go)) { this.drive = null; this.state = 'ready'; this.idle = 0; }   // moved aside, or a move done
          else this.arriveDig();
        }
        break;
      }
      case 'holding': {   // helping a truck: wait at the dig until it is ready beside us (or give up if let go)
        const T = this.target;
        this.idle = 0;
        // row 87: waiting, the arm curls in and up out of the way (a truck driving past or round to be loaded passes it)
        { const p = this.pose, a = Math.min(1, dt * 1.6);
          p.r += (HOLD_TUCK.r - p.r) * a; p.y += (HOLD_TUCK.y - p.y) * a; p.th += (HOLD_TUCK.th - p.th) * a; }
        if (this.parkWanted) { this.target = null; this.startPark(); break; }
        if (this.waitTruck) {   // the foreman's hold: dig as soon as it says so (never longer than 45 s)
          const F = this.fleet && this.fleet.foreman;
          if (!T) { this.waitTruck = false; this.state = 'ready'; break; }
          if (!F || this.t > 45 || !F.holdDigger(this)) { this.waitTruck = false; this.beginDig(); }
          break;
        }
        if (!T || !T.help || this.helping !== T.help) { this.target = null; this.state = 'ready'; break; }
        if ((T.help.readyForLoad && T.help.readyForLoad(this)) || this.t > 90) this.beginDig();
        break;
      }
      case 'digging':
        load = this.updateDig(dt);
        break;
    }

    this.heftPose();
    if (!this.drive) this.exV = 0;
    if (!this.exV) this.heft.rest(this.dt);
    this.keepRiding(dt);

    // engine sound follows the work
    const running = this.state !== 'asleep' && this.state !== 'sleeping';
    this.rpm += ((running ? load : 0) - this.rpm) * Math.min(1, dt * 2);
    this.audio.setEngine(this.rpm, running);
    const atTrack=this.root.position;
    const trackType=GROUND[this.sand.materialAt(atTrack.x,atTrack.z)];
    this.audio.setTracks(moving,trackType.firm,this.sand.sample(this.sand.m,atTrack.x,atTrack.z));
    this.root.updateMatrixWorld(true);
    this.applyPose();
    if (this.state === 'digging' && this._ps !== undefined) {
      const ds = wrapAngle(this.pose.swing - this._ps);
      if (Math.abs(ds) > dt * SWING_EASE && (this._sEase || Math.abs(ds) > dt * SWING_JUMP)) {
        this.pose.swing = this._ps + Math.sign(ds) * dt * SWING_EASE; this._sEase = true; this.applyPose(false);
      } else this._sEase = false;
    } else this._sEase = false;
    this.keepBucketAbove(!(this.state === 'digging' && (this.phase === 1 || this.phase === 2)));
    // (the bite is still taken at the planned depth inside updateDig: this only eases what is shown, so a scoop fills the same)
    if (this.state === 'digging' && this._py !== undefined && this.pose.y < this._py - dt * BUCKET_DOWN && (this._ease || this.pose.y < this._py - dt * BUCKET_JUMP)) {
      this.pose.y = this._py - dt * BUCKET_DOWN; this._ease = true; this.applyPose(false);
    } else this._ease = false;
    this._py = this.pose.y; this._ps = this.pose.swing;
    this.audio.setLoad(running ? Math.min(1,.7*payload(this,GROUND,CAPACITY)+.3*this.strain) : 0);
    const chuffed = this.audio.setHydraulics(running ? Math.min(1, (this.jointSpeed || 0) / dt / 2.2) : 0, running ? this.strain : 0);
    strainPuff(this, running && this.state !== 'waking' ? Math.min(1, (this.strain || 0) * 1.6) : 0, !!chuffed, dt);   // row 101: digging hard, a puff with the sound's chuff (strain.js)

    // idle shiver of a running diesel, and the big shake on start-up (dies away if the start-up was cut short, or an
    // asleep excavator would count as busy for ever and keep the picture redrawing)
    if (this.state !== 'waking' && this.shake > 0) this.shake = Math.max(0, this.shake - dt * 2);
    const shiver = running ? 0.006 : 0;
    const sh = shiver + this.shake * 0.03;
    this.upper.position.x = (Math.random() - 0.5) * sh;
    this.upper.position.y = UPPER_Y + (Math.random() - 0.5) * sh;
    this.upper.rotation.z = (Math.random() - 0.5) * sh * 0.5;

    // lights and beacon
    const L = this.lights;
    const beat = 0.5 + 0.5 * Math.sin(time * 7);
    this.mats.beacon.color.setRGB(0.54 + 0.46 * L, 0.35 + (0.3 + 0.2 * beat) * L, 0.1 + 0.05 * L);
    const lit = this.vlights.update(dt, time, L);   // its lamps still lit or fading keep it awake

    // light exhaust while working
    if (running && this.state !== 'waking' && Math.random() < dt * (1 + this.rpm * 5)) this.puff(1, 0.12 + this.rpm * 0.1);

    // the load in the bucket: the heap of what came in, where it came in, settling the way the bucket hangs
    this.heapStep(dt);
    const busy = this.state !== 'asleep' || this.shake > 0 || (this.ride && !this.ride.settled());
    this.restful = !busy && this.lights <= 0 && !lit;
    return busy || lit;
  }

  readyPose() { return { r: 2.45, y: 0.55, th: -2.4 }; }
  restTarget() {
    const [x, z] = this.groundXZAhead(2.75);
    const local = this.lower.worldToLocal(new THREE.Vector3(x, this.ground(x, z), z)).y;
    return { r: 2.75, y: local - UPPER_Y + 0.3, th: -2.1 };
  }
  groundXZAhead(d) {
    const v = this.lower.localToWorld(new THREE.Vector3(0, 0, d));
    return [v.x, v.z];
  }

  updateDrive(dt) {
    const pos = this.root.position;
    const goal = this.drive;
    const pv = this.exV; this.exV = 0;   // how far it went last frame (pulling away builds up from a standstill)
    // stuck behind something (contact.js stops it just short of anything in the way): go round it by a waypoint beside
    // it, and after a few goes (or with something parked on the spot) stop as close as it got
    let pull = null;
    if ((this.blockT || 0) > 0.6) {
      this.blockT = 0;
      const b = this.blocker;
      if (goal.aside) return { moving: 0, arrived: true };   // moving aside for someone: as far as it goes
      const pulling = goal.detour && goal.detour.gw;
      // a machine standing about with nothing to do (awake, asleep or parked): it is radioed and moves aside, and this
      // one waits for it (while it wakes and drives clear, that wait is not counted as another try)
      const ask = !pulling && (goal.asks || 0) < 14 ? askAside(this, b) : false;
      if (!pulling && ask !== 2) goal.asks = (goal.asks || 0) + 1;
      if (pulling) goal.detour.t = 99;     // pulling over: as far as it goes, then wait there
      else if (ask) { /* wait for it */ }
      // nose to nose with a machine on its way somewhere: the lesser claim pulls aside, the other waits a little for it
      else if ((goal.standoffs = (goal.standoffs || 0) + 1) < 10 && standoff(this, b)) {
        if (standoff(this, b) > 0) pull = b;
      } else {
        const near = takenBy(this, b, goal.x, goal.z, goal.finalHeading);
        // a machine passing over the spot: wait for it (a while); one standing on it: stop here
        const pass = near && !settled(b) && (goal.waits = (goal.waits || 0) + 1) < 20;
        if (!pass) goal.blocks = (goal.blocks || 0) + 1;
        if ((near && !pass) || goal.blocks > 5) return this.giveUpDrive();
        // something that stays put (a boulder, a log, a truck waiting for this digger) right against it: back away
        // first, or its long body cannot swing round towards the way past (it would only press on it again)
        const bp = b && !pass && settled(b) && b.root ? b.root.position : null;
        const front = bp ? Math.sign((bp.x - pos.x) * Math.sin(this.heading) + (bp.z - pos.z) * Math.cos(this.heading)) || 1 : 0;
        const back = bp && (goal.backed || 0) < 2 ? backOff(this, front, 2.2) : null;
        if (back) { goal.backed = (goal.backed || 0) + 1; goal.detour = { x: back[0], z: back[1], t: 0, then: b }; }
        const w = !back && !pass && b && (goal.blocks >= 2 || !goal.detour) ? this.detourAround(b, goal) : null;
        if (w) goal.detour = { x: w[0], z: w[1], t: 0, next: w.length > 2 ? [w[2], w[3]] : null };
      }
    }
    const gw = pull ? { from: pull, dir: 1 } : this.giveWay && takeGiveWay(this);
    if (gw && !goal.giveWay) {
      // face to face with a machine that goes first: pull over beside its way, wait for it to go by, then carry on
      const q = gw.from && sideStep(this, gw.from);
      if (q) { goal.detour = { x: q[0], z: q[1], t: 0, gw: gw.from, ux: q[2], uz: q[3] }; goal.giveWay = true; }
      else if (!gw.asked) passGiveWay(gw.from, this);   // nowhere to pull over to: the other one does
      else { const b = backOff(this, gw.dir); if (b) goal.detour = { x: b[0], z: b[1], t: 0 }; }
    }
    if (goal.hold === true) return { moving: 0, arrived: false };   // held by the winch cable (winch.js sets a plain true; hookOff lets go)
    if (goal.hold) {
      const H = goal.hold;
      H.t += dt;
      if (H.t > 9 || (H.t > 0.5 && clearOf(this, H.o, H.ux, H.uz))) { goal.hold = null; goal.giveWay = false; goal.blocks = 0; }
      else { this.layoutShoes(); this.placeOnGround(Math.min(1, dt * 8)); return { moving: 0, arrived: false }; }
    }
    let gx = goal.x, gz = goal.z;
    const W = goal.detour;
    if (W) {
      W.t += dt;
      if (Math.hypot(W.x - pos.x, W.z - pos.z) < 0.6 || W.t > 8) {
        goal.detour = null;
        if (W.gw) goal.hold = { o: W.gw, t: 0, ux: W.ux, uz: W.uz };
        // backed away from what stopped it: now round it, by a waypoint beside it
        const w = W.then ? this.detourAround(W.then, goal) : W.next;
        if (w) goal.detour = { x: w[0], z: w[1], t: 0, next: w.length > 2 ? [w[2], w[3]] : null };
      }
      else { gx = W.x; gz = W.z; }
    }
    if (goal.hold) return { moving: 0, arrived: false };
    let dx = gx - pos.x, dz = gz - pos.z;
    let dist = Math.hypot(dx, dz);
    if (goal.detour) dist = Math.max(0.5, dist);   // a waypoint is driven through, not stopped at
    // round the tower crane's footing (it never moves), by a waypoint beside it
    const way = aroundFixed(this.fleet, this, pos.x, pos.z, gx, gz, 1.7, this.wayPt || (this.wayPt = [0, 0]));
    if (way[0] !== gx || way[1] !== gz) { dx = way[0] - pos.x; dz = way[1] - pos.z; dist = Math.max(0.5, Math.hypot(dx, dz)); }
    let moving = 0;
    if (dist < 0.08) {
      // final turn to face the target (or the parking heading)
      let want = goal.finalHeading;
      if (want === undefined && this.target) want = Math.atan2(this.target.x - pos.x, this.target.z - pos.z);
      if (want !== undefined) {
        const e = wrapAngle(want - this.heading);
        if (Math.abs(e) > 0.04) {
          const st = Math.sign(e) * Math.min(Math.abs(e), dt * EX.turnRate);
          if (blocked(this, pos.x, pos.z, this.heading + st)) { this.blockT = (this.blockT || 0) + dt; return { moving: 0, arrived: false }; }
          this.blockT = 0;
          this.heading += st;
          this.turnTracks(st);
          movedNow(this);
          this.placeOnGround(Math.min(1, dt * 8));
          return { moving: 0.6, arrived: false };
        }
      }
      return { moving: 0, arrived: true };
    }
    let want = Math.atan2(dx, dz);
    let dir = 1;
    if (Math.abs(wrapAngle(want - this.heading)) > Math.PI * 0.6) { want = wrapAngle(want + Math.PI); dir = -1; }
    const e = wrapAngle(want - this.heading);
    if (Math.abs(e) > 0.1) {
      const st = Math.sign(e) * Math.min(Math.abs(e), dt * EX.turnRate);
      if (blocked(this, pos.x, pos.z, this.heading + st)) this.blockT = (this.blockT || 0) + dt;
      else {
        this.blockT = 0;
        this.heading += st;
        this.turnTracks(st);
        movedNow(this);
        moving = 0.6;
      }
    } else {
      this.feelTraction(dir, pv);
      let v = Math.min(dist, dt * EX.speed * this.grip / (1 + 0.12 * payload(this, materialTypes, CAPACITY)));
      // look ahead (slow for what is in the way, or wait for a machine with a better claim), then the move rule
      v *= traffic(this, v * dir, 0, dt);
      const nh = this.heading + e * Math.min(1, dt * 4);
      if (v > 1e-6 && (blocked(this, pos.x + Math.sin(nh) * v * dir, pos.z + Math.cos(nh) * v * dir, nh))) {
        if (!this.blockT) bump(this, this.blocker, this.spd || 0);
        this.blockT = (this.blockT || 0) + dt;
        v = 0;
      }
      this.spd = v / (dt || 1 / 60);
      if (v <= 1e-6) { this.layoutShoes(); this.placeOnGround(Math.min(1, dt * 8)); return { moving: 0, arrived: false }; }
      this.blockT = 0;
      this.heading = nh;
      movedNow(this);
      this.exV = v * dir;
      pos.x += Math.sin(this.heading) * v * dir;
      pos.z += Math.cos(this.heading) * v * dir;
      this.trackOffset[0] += v * dir; this.trackOffset[1] += v * dir;
      this.prints(v, v);
      moving = 1;
      // tracks press the sand under them
      const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
      for (const sx of [-1, 1]) {
        const cx = pos.x + Math.cos(this.heading) * TRACK_X * sx, cz = pos.z - Math.sin(this.heading) * TRACK_X * sx;
        this.sand.flattenRect(cx, cz, fx, fz, TRACK_A + 0.2, 0.28, 0.08);
      }
      if (Math.random() < dt * 16) this.particles.dust(this.root.localToWorld(new THREE.Vector3((Math.random() < 0.5 ? -1 : 1) * TRACK_X, 0.05, -dir * 1.5)), 2);
      if (Math.random() < dt * 6) this.particles.trickle(this.root.localToWorld(new THREE.Vector3((Math.random() < 0.5 ? -1 : 1) * TRACK_X, 0.45, -dir * 1.35)), 1);
    }
    this.layoutShoes();
    this.placeOnGround(Math.min(1, dt * 8));
    return { moving, arrived: false };
  }

  // could not get to where it was going: parking, it settles down here; a dig in reach is dug from here; otherwise
  // that spot is let go, calmly (the arm folds back and the next order, if any, comes up)
  giveUpDrive() {
    const pos = this.root.position, T = this.target;
    this.blockT = 0;
    if (this.state === 'parking') return { moving: 0, arrived: true };
    if (T && Math.hypot(T.x - pos.x, T.z - pos.z) < 4.6) return { moving: 0, arrived: true };
    this.target = null; this.drive = null;
    this.fromPose = { ...this.pose };
    this.state = 'stowing'; this.t = 0; this.idle = 0;
    return { moving: 0, arrived: false };
  }
  // standing about with nothing to do and in o's way: move aside for it (contact.js askAside, o radios first). Asleep
  // (or parked) it wakes up for it, drives clear and dozes off again there a moment later, unless an order comes first.
  makeWay(o) {
    const dozing = this.state === 'asleep' || this.state === 'sleeping';
    if (this.target || this.queued || this.orders.length || this.helping || this.asideGoal) return false;
    if (!dozing && this.state !== 'ready') return false;
    if (!dozing && this.parkWanted && !this.napAfter) return false;   // on its way home to park
    if (this.fleet && this.fleet.travel && this.fleet.travel.driving && this.fleet.travel.driving(this)) return false;
    const q = sideStep(this, o, true);   // straight ahead or back first: no swing into o
    if (!q) return false;
    this.idle = 0;
    this._asideFrom = o;   // contact.js blocked: it may graze o a little while it gets out of o's way
    if (dozing) {
      if (!this.napAfter) this.napAfter = { parked: this.parked, parkWanted: this.parkWanted };
      this.parked = false; this.parkWanted = false;
      this.asideGoal = { x: q[0], z: q[1], aside: true, giveWay: true };
      this.wake(true);
      return true;
    }
    this.drive = { x: q[0], z: q[1], aside: true, giveWay: true };
    this.state = 'driving'; this.t = 0;
    return true;
  }
  // still getting out of the way (waking for it, or driving aside): contact.js lets the one that asked wait for it
  makingWay() { return (this.state === 'waking' && !!this.asideGoal) || (this.state === 'driving' && !!(this.drive && this.drive.aside)); }
  // back to sleep where it moved aside to (parked again if it was parked)
  napAgain() {
    const n = this.napAfter;
    this.napAfter = null;
    if (!n) return;
    this.parkWanted = n.parkWanted;
    this.sleep();
  }
  // a waypoint beside what is in the way, round the side nearer the goal
  // a waypoint beside o (the side that costs less, or the side it already took), and a second one just past it towards
  // the goal, so the last leg does not clip o again: [x, z, px, pz] (px undefined when the goal is not beyond o)
  detourAround(o, g) {
    const pos = this.root.position, op = o.root.position, lim = (this.sand.bound ?? this.sand.size / 2) - 2;
    let ax = op.x - pos.x, az = op.z - pos.z;
    const d = Math.hypot(ax, az) || 1; ax /= d; az /= d;
    const off = (o.prop ? Math.max(o.ext || 0, o.radius ?? 0.8) : o.radius ?? 1.9) + 2.2;
    let best = null, bd = Infinity;
    for (const sd of [1, -1]) {
      const wx = op.x - az * sd * off, wz = op.z + ax * sd * off;
      if (Math.abs(wx) > lim || Math.abs(wz) > lim) continue;
      let c = Math.hypot(wx - pos.x, wz - pos.z) + Math.hypot(g.x - wx, g.z - wz);
      if (overlapAt(this, wx, wz, Math.atan2(wx - pos.x, wz - pos.z), 0.1) > 0) c += 40;   // that side is taken too
      if (g.side && sd !== g.side) c += 6;   // keep to the side it went round before
      if (c < bd) { bd = c; best = [wx, wz, sd]; }
    }
    if (!best) return null;
    g.side = best[2];
    const beyond = (g.x - op.x) * ax + (g.z - op.z) * az, ahead = Math.min(off, beyond - 0.5);
    if (ahead > 0.6) {
      const px = best[0] + ax * ahead, pz = best[1] + az * ahead;
      if (Math.abs(px) <= lim && Math.abs(pz) <= lim) return [best[0], best[1], px, pz];
    }
    return [best[0], best[1]];
  }

  turnTracks(st) {
    const d = st * TRACK_X;
    this.trackOffset[0] -= d; this.trackOffset[1] += d;
    this.prints(-d, d);
  }

  // track-shoe prints and a little groove pressed into the sand under each track
  prints(dl, dr) {
    if (!this.terrain) return;
    const pos = this.root.position, h = this.heading;
    wade(this.sand, this.particles, pos.x, pos.z, h, TRACK_A + 0.25, TRACK_X, (dl + dr) / 2 || Math.abs(dl) * 0.5, this);
    const fx = Math.sin(h), fz = Math.cos(h), rx = Math.cos(h), rz = -Math.sin(h);
    const SP = 0.22; // shoe pitch
    [dl, dr].forEach((d, t) => {
      this.printAcc[t] += Math.abs(d);
      const sx = t ? 1 : -1;
      while (this.printAcc[t] > SP) {
        this.printAcc[t] -= SP;
        // print under the front and back of the track
        for (const l of [-TRACK_A, 0, TRACK_A]) {
          const x = pos.x + fx * l + rx * TRACK_X * sx, z = pos.z + fz * l + rz * TRACK_X * sx;
          if (this.sand.inside(x, z, 0.2)) this.terrain.stamp(x, z, h, 0.52, 0.07, 0.28 * this.heft.mark);
        }
        const x = pos.x + rx * TRACK_X * sx, z = pos.z + rz * TRACK_X * sx;
        if (Math.random() < 0.5 && this.sand.inside(x, z, 0.3)) this.sand.plow(x - rx * 0.2, z - rz * 0.2, x + rx * 0.2, z + rz * 0.2, 0.05, 0.02);
      }
    });
  }

  // ---- one scoop: reach, lower, drag and curl, lift, swing, dump, return ----
  beginDig() {
    this.state = 'digging';
    this.phase = 0;
    this.t = 0;
    const T = this.target;
    const pol = this.toLowerPolar(T);
    const gT = this.lower.worldToLocal(new THREE.Vector3(T.x, this.ground(T.x, T.z), T.z)).y - UPPER_Y;
    // dump side on the ground: whichever side is lower, so piles spread instead of towering
    const sides = [];
    // where its own dump trucks back in to load (truckbase.js helperSpot): keep the spoil off that ground, as a real
    // digger casts to one side and loads on the other (U's play test: a truck climbed the pile and took 30 s to back in)
    const loadAt = [];
    if (this.fleet) for (const o of this.fleet) {
      if (o === this || typeof o.helperSpot !== 'function' || !((o.job && o.job.mate === this) || this.haulMate === o)) continue;
      const s = o.helperSpot(this);
      if (!s) continue;
      loadAt.push(s);
      if (s.pre) loadAt.push(Array.isArray(s.pre) ? { x: s.pre[0], z: s.pre[1] } : s.pre);
    }
    for (const off of [1.55, 2.2, 2.75]) for (const sd of [1, -1]) {
      const sw = pol.swing + sd * off;
      const w = this.worldAtPolar(sw, 3.0, 0);
      const inBox = this.sand.inside(w.x, w.z, 0.7);
      let score = inBox ? this.ground(w.x, w.z) + (off - 1.55) * 0.15 : 99;
      if (this.keepClear && inArea(this.keepClear, w.x, w.z, 0.9)) score += 50;
      // never pour onto a spot that is still waiting to be dug
      for (const o of this.orders) if (Math.hypot(o.x - w.x, o.z - w.z) < 1.0) score += 20;
      for (const L of loadAt) if (Math.hypot(L.x - w.x, L.z - w.z) < 3.0) score += 15;
      // nor swing the arm or the back of the house through a machine standing beside it (row 66: it tipped toward a
      // parked truck, its boom going into the truck's side and its counterweight into the cab)
      score += this.swingHits(pol.swing, sw) * 30;
      sides.push({ sd, sw, score });
    }
    sides.sort((a, b) => a.score - b.score);
    this.groundSide = sides[0];
    // a dump truck waiting within reach gets the sand (the foreman's order: the fuller truck first, so it fills and goes);
    // else, with a truck of its team on its way, it digs and holds the full bucket up until the truck is beside it
    newBedSpot(this);   // (row 78: where over a truck's bed this bucketful is let go)
    this.dump = this.truckInReach() || this.groundDump();
    this.plan = { swing: pol.swing, r: Math.max(2.0, Math.min(4.6, pol.r)), g: gT };
    // row 78: this bite's own cut (how deep, how long a drag, how steep in, how far it curls, how full), from the ground
    this.bite = biteShape(this, this.sand, T.x, T.z, this.bite || {});
    this.fromPose = { ...this.pose };
    // row 87: the way round to the dig (the long way, or up over a machine the short way would sweep through)
    this.way = this.swingWay(this.pose.swing, this.plan.swing); this.yUp = 0;
    this.bitten = false;
    // row 77: a spot of a scene's dig already down to its floor takes no scoop (straight to the end of this one)
    if (!(this.load > 0) && atFloor(this, this.sand, T.x, T.z)) this.phase = 6;
  }
  // how many other machines the swing from a to b would carry the arm (at the reach it carries a full bucket) or the back
  // of the house into: points along the arc against each nearby machine's body circles (both sides of its middle)
  swingHits(a, b) { return this.swingCross(a, wrapAngle(b - a)).n; }
  // the same for a swing by d from a (either way round), leaving out machine skip: how many it crosses (n), the top of
  // the tallest (world y) and the swing angles where the arm first and last meets one (s0, s1)
  swingCross(a, d, skip) {
    const out = this._sc || (this._sc = {});
    out.n = 0; out.top = -Infinity; out.s0 = Infinity; out.s1 = -Infinity;
    if (!this.fleet) return out;
    const p = this.root.position, near = [];
    for (const o of this.fleet) {
      if (o === this || o === skip || !o.root || o.kind === 'crane') continue;
      const q = o.root.position;
      if (Math.hypot(q.x - p.x, q.z - p.z) < 9) near.push(o);
    }
    if (!near.length) return out;
    const n = Math.max(2, Math.ceil(Math.abs(d) / 0.2));
    for (const o of near) {
      const F = feet(o), q = o.root.position, h = o.heading || 0, fx = Math.sin(h), fz = Math.cos(h);
      let hit = false;
      for (let i = 0; i <= n; i++) {
        const sw = a + d * i / n;
        let here = false;
        for (const [r, m] of [[3.0, 0.5], [2.2, 0.4], [-1.8, 0.35]]) {   // (the bucket, the boom, the counterweight)
          const w = this.worldAtPolar(sw, r, 0);
          for (const [cz, cr, cx] of F) {
            const ox = q.x + fx * cz, oz = q.z + fz * cz, sx = fz * (cx || 0), sz = -fx * (cx || 0);
            if (Math.hypot(w.x - ox - sx, w.z - oz - sz) < cr + m || Math.hypot(w.x - ox + sx, w.z - oz + sz) < cr + m) { here = true; break; }
          }
          if (here) break;
        }
        if (here) { hit = true; const u = d * i / n; out.s0 = Math.min(out.s0, u); out.s1 = Math.max(out.s1, u); }
      }
      if (hit) {
        out.n++;
        const P = o.spec ? profileOf(o) : null;
        out.top = Math.max(out.top, q.y + (P && P.size.top ? P.size.top : 2.5));
      }
    }
    return out;
  }
  // row 87: the way round from swing a to b: the short way, unless it carries the arm or the house into a machine beside
  // it (a truck pulling in to be loaded) and the long way does not. When both ways meet one, the bucket rises over the
  // machine's top before the swing gets there (swingAt holds the swing back until it has) and comes down past it
  swingWay(a, b, skip) {
    const d = wrapAngle(b - a), w = { b, d, u: 0, lift: null, lo: 0, hi: 0, odd: false };
    if (Math.abs(d) < 0.05) return w;
    const hs = this.swingCross(a, d, skip);
    if (!hs.n) return w;
    const lo = Math.min(hs.s0, hs.s1) - 0.45, hi = Math.max(hs.s0, hs.s1) + 0.45, top = hs.top;
    w.odd = true;
    const dl = d - Math.sign(d) * Math.PI * 2;
    if (Math.abs(dl) < Math.PI * 1.6 && !this.swingCross(a, dl, skip).n) { w.d = dl; return w; }
    // wrist height (upper frame) that carries the bucket's teeth over that top, with room, and where along the swing
    // (as swung from a) the arm is over it, with a little to spare either side
    w.lift = top - (this.root.position.y + UPPER_Y) + SWING_HANG + 0.3;
    w.lo = lo; w.hi = hi;
    return w;
  }
  // the swing at progress k of a move from a to b: the way swingWay chose (this.way). Taken the long way round or up over
  // a machine, the swing goes no faster than SWING_RATE, and over a machine it waits at the edge of the crossing until
  // the bucket is up (this.liftY: the height wanted; liftOver carries the bucket up to it)
  swingAt(a, b, k, p, dt) {
    const w = this.way;
    this.liftY = -Infinity;
    if (!w || !w.odd || Math.abs(wrapAngle(w.b - b)) > 1e-3) return lerpAngle(a, b, k);
    const into = (x) => x >= w.lo && x <= w.hi, dir = Math.sign(w.d);
    let u = w.d * k;
    if (w.lift !== null && !into(w.u)) {
      const edge = dir > 0 ? w.lo : w.hi, before = dir > 0 ? w.u < w.lo : w.u > w.hi;
      if (before) {
        this.liftY = w.lift;                                            // up with the bucket first, as it swings
        if (p.y < w.lift - 0.08 && dir * (u - edge) > 0) u = edge - dir * 1e-3;   // not up yet: wait at the edge
      }
    } else if (w.lift !== null) this.liftY = w.lift;
    const step = SWING_RATE * dt;
    w.u += Math.max(-step, Math.min(step, u - w.u));
    return a + w.u;
  }
  // a swing taken the long way or over a machine that has not got there yet (the phase waits for it)
  swingBehind() { const w = this.way; return !!(w && w.odd && Math.abs(w.d - w.u) > 0.02); }
  // the bucket carried up over a machine the swing crosses (rises at 3 m/s, comes back down at 2.5 once past)
  liftOver(p, dt) {
    const want = this.liftY > p.y ? this.liftY - p.y : 0, y0 = this.yUp || 0;
    this.yUp = y0 + Math.max(-dt * 2.5, Math.min(dt * 3, want - y0));
    p.y += this.yUp;
  }
  // tipping beside itself (holding for a truck first if one of its team is coming)
  groundDump() { return { ...this.groundSide, r: 3.0, truck: null, wait: this.truckComing(), waited: 0 }; }

  updateDig(dt) {
    const p = this.pose, pl = this.plan;
    const B = 0.78; // wrist height above the teeth with the bucket pointing down
    const bt = this.bite || NO_BITE;
    const d = this.phase === 2 ? DIG_DUR[2] * (0.65 + 0.35 * bt.drag) : DIG_DUR[this.phase];
    const k = ease(this.t / d);
    const f = this.fromPose;
    let load = 0.5;
    const depth = 0.42 * bt.depth;
    switch (this.phase) {
      case 0: // reach out over the far edge of the dig, bucket open
        p.swing = this.swingAt(f.swing, pl.swing, k, p, dt);
        p.r = lerp(f.r, pl.r + 0.6, k); p.y = lerp(f.y, pl.g + B + 0.9, k); p.th = lerp(f.th, -1.25, k);
        this.liftOver(p, dt);
        break;
      case 1: // drop the teeth into the sand
        p.r = lerp(f.r, pl.r + 0.6, k); p.y = lerp(f.y, pl.g + B - 0.18 * bt.depth, k); p.th = lerp(f.th, -1.35 + bt.entry, k);
        if (!this.bitten && k > 0.85) { this.bitten = true; this.audio.clunk(0.7); this.haptic(15); }
        break;
      case 2: { // drag toward the machine while curling: the bucket fills
        p.r = lerp(f.r, Math.max(1.3, pl.r + 0.6 - 1.35 * bt.drag), k);
        p.y = lerp(f.y, pl.g + 0.75, k) - depth * Math.sin(k * Math.PI);
        p.th = lerp(f.th, -2.55 - bt.curl, k);
        load = 1;
        this.applyPose(false);
        const cutter = this.pointOnBucket(CUTTER), tip = this.pointOnBucket(TEETH);
        let got = 0, mw = 0, gk = 0, km = 0;
        const mo = { v: 0 };
        const mid = tip.clone().lerp(cutter, 0.5);
        // what the teeth take this frame: no more than the bucket fills by in a frame, nor than it still has room for
        // (row 86: the last bucketful for a nearly full truck is only what its bed still has room for, so it tops the
        // truck off and nothing runs over its sides onto the ground under its wheels)
        const tr0 = this.dump && this.dump.truck, left = tr0 && tr0.capacity > 0 ? Math.max(3, tr0.capacity - tr0.load) : Infinity;
        this.topOff = left < CAPACITY * bt.fill;
        const room = Math.min(Math.min(CAPACITY * bt.fill, left) - this.load - (this.incoming || 0), CAPACITY * dt / FILL_T);
        for (const q of [tip, mid, cutter]) {
          const g = this.sand.cutBelow(q.x, q.z, 0.52, Math.max(0, cutFloor(this, q.x, q.z, q.y)), room - got, mo);
          if (g > 0) { got += g; mw += g * mo.v; if (g > gk) { gk = g; km = mo.mat; } }
        }
        if (got > 0) {
          // part of the bite rolls up over the teeth into the bucket as grains (caught there: takeGrain), the rest is in
          const C = this.pointOnBucket(LOAD_C), m = mw / got;
          const base = this.root.position;
          got = this.sand.spillEdges(mid.x,mid.z,base.x-mid.x,base.z-mid.z,.52,got,m,km);
          const ty = Math.max(tip.y, this.sand.heightAt(tip.x, tip.z)) + 0.04;   // the teeth are in the ground: from its top
          const up = this.particles.grains.toss(got * (this.particles.grains.share ? this.particles.grains.share(this, TOSS) : TOSS), tip.x, ty, tip.z, C.x, C.y + 0.1, C.z, m, km, this);
          const rest = got - up;
          if (rest > 0) { this.loadMoist = (this.loadMoist * this.load + m * rest) / (this.load + rest); loadKind(this, km, rest); this.load += rest; }
        }
        // row 67: what the teeth could not take (a full bucket, a bite the frame had no room for) is not dragged
        // through: the bucket rides up over it, no deeper in the ground than a cut
        for (let q = 0; q < 2; q++) {
          const pts = this._gPts || (this._gPts = boxPoints(this.bucket, new Set(), 1));
          this.bucket.updateMatrixWorld(true);
          const lift = groundLift(this.sand, this.bucket, pts, 0.25);
          if (lift <= 0.005) break;
          p.y += lift; this.applyPose(false);
        }
        this.audio.setScrape(Math.min(1, got / (dt * 40)));
        const grain = GROUND[km];
        this.strain = Math.min(1, got / (dt*60) * (.42+.58*grain.density/1600));
        if (got > .03 && !(this.contactClock > 0)) {
          const state = this.sand.groundFeel(tip.x,tip.z).state;
          this.audio.touch(grain.name,tip.x,tip.z,this.strain,state);
          if (state !== 'flooded' && ['gravel','cobbles','crushed stone','road base','rubble'].includes(grain.name))
            this.audio.field.play('cut', this.strain, this.audio.mainBus);
          this.contactClock = .24;
        }
        this.contactClock = Math.max(0,(this.contactClock || 0)-dt);
        if (got > 0 && Math.random() < 0.3) this.particles.spray(tip, 2, km);
        break;
      }
      case 3: // lift clear
        this.audio.setScrape(0);
        this.strain = 0;
        p.r = lerp(f.r, pl.r - 0.2, k); p.y = lerp(f.y, Math.max(pl.g, this.dumpGround()) + B + 1.3, k); p.th = lerp(f.th, -2.6, k);
        // Actual lip losses are emitted by stepBucket.
        break;
      case 4: // swing round to the dump side
        p.swing = this.swingAt(f.swing, this.dump.sw, k, p, dt);
        p.r = lerp(f.r, this.dump.r || 3.0, k); p.y = lerp(f.y, this.dumpGround() + B + 1.1, k);
        this.liftOver(p, dt);
        load = 0.6;
        break;
      case 5: { // open the bucket and let the sand pour out
        p.th = lerp(f.th, -0.35, k);
        p.y = lerp(f.y, this.dumpGround() + B + 0.9, k);
        if (k > 0.12 && this.load > 0) {
          const lip = this.pointOnBucket(TEETH);
          const c = this.pointOnBucket(CUTTER);
          const gx = (lip.x + c.x) / 2, gz = (lip.z + c.z) / 2;
          const tr = this.dump.truck;
          // the load runs out over the lip as a stream of real grains: into the truck's bed when one is under it (the
          // bed catches them and its heap grows as they land), else onto the ground, where they build the heap
          this.pourOut(CAPACITY * dt / (d * 0.85), lip, c, tr);   // (row 86: a slow, steady stream over most of the tip)
          this.particles.fines(lip, 2, this.loadMoist, this.loadMat);
          if (!tr && this.loadMoist < .32 && this.loadMat !== 2 && Math.random() < dt * 4) this.particles.dust({ x: gx, y: this.ground(gx, gz) + 0.1, z: gz }, 1, this.loadMat);
          this.audio.setPour(1);
        } else if (this.load <= 0) this.audio.setPour(0);
        break;
      }
      case 6: // back to the ready pose
        this.audio.setPour(0);
        {
          const r = this.readyPose();
          p.swing = this.swingAt(f.swing, (pl.swing + this.dump.sw) / 2, k, p, dt);
          p.r = lerp(f.r, r.r, k); p.y = lerp(f.y, r.y, k); p.th = lerp(f.th, r.th, k);
          this.liftOver(p, dt);
        }
        break;
    }
    // row 67: outside the bite (which rides up on its own above), no move takes the bucket deeper into the ground than a
    // cut: dropping in, lifting clear or swinging over a heap, it rides up over what is in the way
    if (this.phase !== 2 && this.sand) {
      this.applyPose(false); this.bucket.updateMatrixWorld(true);
      const lift = groundLift(this.sand, this.bucket, this._gPts || (this._gPts = boxPoints(this.bucket, new Set(), 1)), 0.3);
      if (lift > 0.005) p.y += lift;
    }
    // (and for the house to catch up with a turn it was held back from, once nothing holds it: SWING_EASE)
    if (this.t >= d && (this.phase === 0 || this.phase === 4 || this.phase === 6) && (this.swingBehind() || (this._sEase && !this._held))) { this.t = d; return load; }
    if (this.t >= d) {
      // lifted clear with a full bucket and no truck beside it yet, but one on its way: hold the load up and wait for
      // it (no tipping it on the ground beside the dig while a truck is coming)
      if (this.phase === 3) {
        // the truck it was going to fill has gone (full, or sent off) while it dug: another one, or wait, or beside
        // (row 87: one still there is aimed at again where its bed is now: a truck nudged while it waited, by another
        // driving past, gets the bucketful in its bed, not on the ground beside it)
        const D = this.dump, tr = D.truck, R = tr && tr.canReceive() && this.reachOf(tr);
        if (tr && !R) this.dump = this.truckInReach() || this.groundDump();
        else if (R) this.dump = R;
        if (this.dump.wait && this.holdFull(dt)) { this.t = d; return 0.3; }
      }
      this.t = 0;
      this.phase++;
      this.fromPose = { ...this.pose };
      this.yUp = 0;   // (a lift over a machine is in the pose the next move starts from)
      // row 87: the way round for this phase's swing (to the truck or the dump side, then back), clear of machines beside it
      if (this.phase === 4) this.way = this.swingWay(this.pose.swing, this.dump.sw, this.dump.truck);
      else if (this.phase === 6) this.way = this.swingWay(this.pose.swing, (this.plan.swing + this.dump.sw) / 2);
      if (this.phase === 5) this.audio.clunk(0.35);
      if (this.phase === 6 && this.load > 0) this.pourOut(this.load, this.pointOnBucket(TEETH), this.pointOnBucket(CUTTER), this.dump.truck);   // whatever is left falls out now
      if (this.phase === 6) this.digAgain(this.target);
      if (this.phase === 6 && (this.queued || this.orders.length)) { this.phase = 7; }
      if (this.phase >= 7) {
        const T = this.target;
        if (T && T.cells && this.area) this.area.doneCells(T.cells);   // the paint fades where this spot is dug
        this.target = null;
        this.idle = 0;
        if (this.parkWanted) this.startPark();
        else if (this.queued) this.startTarget(this.queued);
        else if (this.orders.length) this.nextOrder();
        else { this.state = 'ready'; this.keepClear = null; }
      }
    }
    return load;
  }

  // a spot of a Dig set deeper (T.deep, T.floor: workArea) that still stands over its floor is dug again next, a few
  // more times at most (more the deeper it was set); a spot at the usual depth is dug once, as always
  digAgain(T) {
    if (!T || !(T.deep > 0) || T.help || this.parkWanted || this.queued || (this.orders[0] && this.orders[0].go)) return false;
    if ((T.rep || 0) >= 1 + Math.min(8, Math.ceil(T.deep / 0.2))) return false;
    let g = 0, n = 0;
    for (const [a, b] of [[0, 0], [0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5]]) if (this.sand.inside(T.x + a, T.z + b, 0.2)) { g += this.ground(T.x + a, T.z + b); n++; }
    if (!n || g / n <= T.floor + 0.06) return false;
    const p = T.clone();
    p.order = true; p.area = true; p.deep = T.deep; p.floor = T.floor; p.rep = (T.rep || 0) + 1;
    if (T.cells) p.cells = T.cells;
    if (T.seq !== undefined) p.seq = T.seq - 0.5;
    this.orders.unshift(p);
    return true;
  }
  // a hauler that can take sand with its bed in reach of the swing (the foreman's order: the fuller truck first, so it
  // fills and goes): where to swing to tip into it, or null
  truckInReach() {
    if (!this.fleet) return null;
    const F = this.fleet.foreman;
    for (const o of (F ? F.trucksFor(this) : this.fleet)) {
      if (o === this || typeof o.canReceive !== 'function' || !o.canReceive()) continue;
      const R = this.reachOf(o);
      if (R) return R;
    }
    return null;
  }
  // row 104: what its tool reaches and holds, for the router and job planner (machines/profile.js)
  workProfile() {
    return { stand: EX.stand, reach: [2.2, 4.5], dumpReach: REACH, swing: Math.PI * 2, houseRadius: this.houseRadius(),
      capacity: CAPACITY, visitDepth: EX_VISIT, scoopT: DIG_DUR.reduce((a, b) => a + b, 0) };
  }
  // row 87: how far the house reaches out from its swing (its counterweight's corners at the back): a truck parked to
  // be loaded stands its own half width and a gap beyond this, so the house swings past its side (Eddie: "the truck
  // sits too close and is hit by the excavator"). Measured once from the model (the arm left out: it lifts clear)
  houseRadius() {
    if (Excavator._houseR) return Excavator._houseR;
    const P = pointsOf(meshesOf(this.upper, new Set([this.boom])), this.upper, 0.2, false);
    let r = 0;
    for (let i = 0; i < P.length; i += 3) r = Math.max(r, Math.hypot(P[i], P[i + 2]));
    return (Excavator._houseR = r > 0.5 ? r : 2.1);
  }
  // row 87: its house may swing round now (digging or holding a load): machines driving past keep clear of it
  swinging() { return this.state === 'digging' || this.state === 'holding'; }
  // where to swing to tip into hauler o, if its bed is in reach
  // row 106 (C's find, measured lanes/vehicles2/bedreach.mjs): the bed's middle 2.2 to 4.5 m out was taken as in reach,
  // but the sand leaves the bucket at its mouth, not at the wrist: side on, a bed 2.4 m out caught none of six bucketfuls,
  // 2.8 m half, and with the cab toward the digger none at 4.35 m (it tipped over the cab). So the swing and reach are
  // aimed where the mouth lets go (tipPoint) over this bucketful's spot on the bed, and a hauler whose bed that misses
  // (overBed, TIP_INSET in from its walls) is not in reach: its driver pulls in closer or further first.
  reachOf(o) {
    const bp = this.toLowerPolar(o.bedWorld());
    if (!(bp.r > REACH[0] && bp.r < REACH[1])) return null;
    // a hauler standing inside the circle the house sweeps is not in reach either: the house (and the arm over it)
    // holds its turn short of it (keepBucketAbove) and the load falls beside it. Parked as loadLat has it, it is clear
    const q0 = this.root.position, op = o.root.position;
    if (typeof o.intoDisc === 'function' && o.spec && o.spec.halfSize && o.intoDisc(q0.x, q0.z, this.houseRadius(), op.x, op.z, o.heading || 0) > HOUSE_IN) return null;
    // let go over this bucketful's own spot on the bed (row 78), the reach kept where the arm tips into the bed
    const q = this.toLowerPolar(bedSpot(this, o, this._bs || (this._bs = new THREE.Vector3())));
    let sw = q.swing, r = Math.max(REACH[0], Math.min(REACH[1], q.r));
    if (typeof o.overBed !== 'function') return { sw, r, truck: o };
    for (let i = 0; i < 3; i++) {
      const t = this.toLowerPolar(this.tipPoint(o, sw, r));
      sw += wrapAngle(q.swing - t.swing);
      r = Math.max(REACH[0], Math.min(REACH[1], r + q.r - t.r));
    }
    const w = this.tipPoint(o, sw, r);
    return o.overBed(w.x, w.z, TIP_INSET) ? { sw, r, truck: o } : null;
  }
  // where the load leaves the bucket tipping at swing sw and reach r over hauler o: the middle of its mouth, half open
  // (TIP_TH), at the height it tips from over that bed (updateDig phase 5). The arm is set there and put back
  tipPoint(o, sw, r) {
    const p = this.pose, keep = this._tk || (this._tk = {});
    Object.assign(keep, p);
    p.swing = sw; p.r = r; p.th = TIP_TH;
    p.y = this.lower.worldToLocal(o.bedWorld().clone()).y - UPPER_Y + 0.25 + 0.78 + 0.9;
    this.applyPose(false);
    this.bucket.updateMatrixWorld(true);
    const a = this.pointOnBucket(TEETH), c = this.pointOnBucket(CUTTER);
    Object.assign(p, keep);
    this.applyPose(false);
    return a.add(c).multiplyScalar(0.5);
  }
  // how far the nearest dump truck of its team with room for a load is (Infinity: none)
  teamTruckDist() {
    let best = Infinity;
    const p = this.root.position;
    if (this.fleet) for (const o of this.fleet) {
      if (o === this || !o.capacity || typeof o.canReceive !== 'function') continue;
      if (!((o.job && o.job.mate === this) || this.haulMate === o || this.helping === o)) continue;
      const q = o.root.position;
      let d = Math.hypot(q.x - p.x, q.z - p.z);
      if (o.load > o.capacity * 0.9) {
        // full, off to tip: it comes back once tipped, so count its drive to the tip spot and back here (row 87: a
        // truck tipping 10 m away is back in seconds); tipping where it stands (its steps only the tip's motions), its
        // way back from there; full with nothing to do yet, it is not the one this load waits for
        const st = o.steps;
        let g = null;
        if (st) for (let i = st.length - 1; i >= 0 && !g; i--) if (st[i].x !== undefined && st[i].x !== null) g = st[i];
        if (g) d = Math.hypot(g.x - q.x, g.z - q.z) + Math.hypot(g.x - p.x, g.z - p.z);
        else if (o.state !== 'working' && !(st && st.length)) continue;
      }
      best = Math.min(best, d);
    }
    return best;
  }
  // a dump truck of its team is on its way, or will be back (team.js)
  truckComing() { return truckComing(this); }
  // the unload spot of this machine's task (teamup.js): set one (x null: take the child's away), or where it is now
  setUnloadSpot(x, z, opt) { return setUnloadSpot(this, x, z, opt); }
  get unloadSpot() { return unloadSpotOf(this); }

  // holding a full bucket up for a truck: true while it should keep waiting. A truck coming into reach gets the load;
  // a team with no truck left (or a very long wait, a truck that cannot get in) and the load goes beside as usual.
  holdFull(dt) {
    const D = this.dump;
    D.waited += dt;
    this.idle = 0; this.strain = 0;
    const tr = this.truckInReach();
    if (tr) { this.dump = tr; return false; }
    // a truck still far off (out hauling) or full: a short wait only (14 s, as the foreman's HOLD_NONE; 24 s for one
    // tipping just past 14 m, a few seconds' drive away, row 87), then the load goes beside and the digging goes on, so
    // the painted patch keeps moving (U's play test: up to a minute held with a full bucket); one close by is waited for
    const far = D.waited > 14 ? this.teamTruckDist() : 0;
    if (D.waited > 120 || this.parkWanted || !this.truckComing() || (D.waited > 14 && far > 20) || (D.waited > 24 && far > 14)) { D.wait = false; return false; }
    return true;
  }
  // pour up to `want` of the load out of the bucket's lip as real grains (grains.js pourLoad): caught by the truck's
  // bed (when the truck can catch grains), else they fall and pile up where they land
  pourOut(want, lip, c, tr) {
    const G = this.particles.grains;
    if (tr && typeof tr.catchGrain !== 'function') {
      // a hauler without a bed that catches grains (the mixer's drum): straight in
      const took = tr.canReceive() ? tr.receive(Math.min(want, this.load), this.loadMoist, this.loadMat) : 0;
      this.load -= took; want -= took;
      if (want <= 1e-9) return;
    }
    const vx = (lip.x - c.x) * 0.8, vz = (lip.z - c.z) * 0.8;
    G.pourLoad(this, want, (lip.x + c.x) / 2, lip.y, (lip.z + c.z) / 2, vx, -0.4, vz, 0.28, tr && tr.catchGrain ? tr : null);
  }
  // grains thrown up into the bucket while it digs (grains.js toss): caught round the load, which takes them
  catchGrain(x, y, z, frame) {
    if (this.state !== 'digging' || this.phase > 4) return false;
    const v = partLocal(this, this.bucket, x, y, z, frame);
    if (Math.hypot(v.x * 0.75, v.y - LOAD_C.y, v.z - LOAD_C.z) >= 0.45) return false;
    this.heap.hit(-v.x, v.z + 0.03);   // (its sand lies where it came in)
    return true;
  }
  // the heap in the bucket (row 78): follows the load, slides the way the bucket hangs, and a hard swing or a jolt
  // slops a little over the downhill lip as real grains (loadheap.js decides how much)
  heapStep(dt) {
    stepBucket(this, this.heap, dt);
  }
  takeGrain(vol, moist, mat) {
    const a = Math.max(0, Math.min(vol, CAPACITY - this.load));
    if (a <= 0) return 0;
    this.loadMoist = (this.loadMoist * this.load + moist * a) / (this.load + a);
    loadKind(this, mat >= 0 && mat < GROUND.length ? mat : this.loadMat | 0, a);
    this.load += a;
    return a;
  }

  dumpGround() {
    if (this.dump.truck) {
      const b = this.dump.truck.bedWorld();
      return this.lower.worldToLocal(b.clone()).y - UPPER_Y + 0.25;
    }
    const w = this.worldAtPolar(this.dump.sw, 3.0, 0);
    const g = this.ground(w.x, w.z);
    return this.lower.worldToLocal(new THREE.Vector3(w.x, g, w.z)).y - UPPER_Y;
  }

  puff(n, size) { this.particles.exhaust(this.exhaustTip.getWorldPosition(new THREE.Vector3()), n, size); }
  haptic(ms) { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* no haptics */ } }
}

function pointInPolygon(x, z, poly, grow = 0) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.z > z) !== (b.z > z) && x < (b.x - a.x) * (z - a.z) / (b.z - a.z) + a.x) inside = !inside;
  }
  if (inside || !grow) return inside;
  // also count points just outside the edge
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    const vx = b.x - a.x, vz = b.z - a.z, L = vx * vx + vz * vz || 1;
    const t = Math.max(0, Math.min(1, ((x - a.x) * vx + (z - a.z) * vz) / L));
    if (Math.hypot(a.x + vx * t - x, a.z + vz * t - z) < grow) return true;
  }
  return false;
}

// dig spots over a painted area (a Region), a bucket's width apart, twice over so it really gets hollowed out
export function areaSpots(pts, sand) {
  if (pts instanceof Region) {
    // one pass of bites a bucket apart (a little wider on a big patch) so a long stroke does not take forever; a small
    // dab gets dug twice so it still makes a proper hole
    const first = pts.cover(1.0, 36, 0.3).map((s) => new THREE.Vector3(s.x, 0, s.z));
    const second = first.length > 8 ? [] : first.map((s) => s.clone().add(new THREE.Vector3(0.3, 0, 0.3))).filter((s) => pts.contains(s.x, s.z));
    return [...first, ...second];
  }
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const p of pts) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
  const sp = 0.85, spots = [];
  for (let z = z0 + sp / 2; z < z1; z += sp) for (let x = x0 + sp / 2; x < x1; x += sp) {
    if (pointInPolygon(x, z, pts) && sand.inside(x, z, 0.3)) spots.push(new THREE.Vector3(x, 0, z));
  }
  if (!spots.length) { let x = 0, z = 0; for (const p of pts) { x += p.x; z += p.z; } spots.push(new THREE.Vector3(x / pts.length, 0, z / pts.length)); }
  const second = spots.map((s) => s.clone().add(new THREE.Vector3(0.3, 0, 0.3))).filter((s) => pointInPolygon(s.x, s.z, pts));
  return [...spots, ...second];
}
