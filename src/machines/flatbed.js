import {placeSmall} from '../framework/lifting.js';
import {stream} from '../framework/streams.js';
const simDice=stream('machines/flatbed');
import * as THREE from 'three';
import * as D from '../detail.js';
import * as FD from '../fleetdetail.js';
import { greet, isFree } from '../team.js';
import { TRUCK_COMMON, TruckBase, truckChassis, truckWheels } from './truckbase.js';
import { CB, CH, DK, OR, RD, Ram, Y, box, clamp, ease, lampMarker, tailMarkers, marker, rod, wrapAngle, HEFT } from './kit.js';

// ======================================================================================================================
//                                                    Flatbed truck
// ======================================================================================================================
// The tower crane's friend: a long deck of planks behind the cab, on a ram that tilts it back (a tilt tray).
//   tap the sand     an empty deck: when the crane is free and a rock, stick or toy lies in its reach, the flatbed
//                    drives into the jib's reach (if it is not there already), calls the crane over the radio, and the
//                    crane lifts the thing nearest the truck onto the deck. Then the truck drives where it was sent,
//                    backs up, tilts the deck and the load slides off behind it. A deck that already carries something
//                    goes straight there; with nothing to fetch it just drives there.
//   tap the truck    (once it is picked and awake) the crane lifts the nearest thing onto the deck, up to three
//   crane holding something, a tap just beside the deck sets it on the deck (crane.js)
// Things on the deck are extras.js toys in state 'ride' (.on = this truck); this class places them every frame it runs.
const FLAT = {
  ...TRUCK_COMMON, kind: 'flatbed', label: 'Flatbed Truck', action: 'carry', speed: 2.0, capacity: 0, helps: false,
  voice: { pitch: 0.84, gain: 0.45, kind: 'diesel' },
  bed: [0, 1.12, -0.6], PIV: [0, 0.98, -2.12],
};
const DECK_L = 3.06, DECK_W = 2.04, DECK_TOP = 0.12, DECK_TILT = 0.5, DECK_MAX = 3;
const CRANE_R0 = 5, CRANE_R1 = 21;   // how far from the crane the truck may stand to be loaded (the hook reaches 26)
const WOOD = 0xb98250, WOODD = 0xa06a3c;
const _fp = new THREE.Vector3(), _fq = new THREE.Quaternion(), _fq2 = new THREE.Quaternion();
export const AX_X = new THREE.Vector3(1, 0, 0), AX_Y = new THREE.Vector3(0, 1, 0);
export class FlatbedTruck extends TruckBase {
  static SPEC = FLAT;
  constructor(o) { super(o, FLAT); }

  static buildTemplate() {
    const root = new THREE.Group();
    const b = new CB();
    const c = truckChassis(b, Y);
    FD.truck(b, 12);
    b.add(box(0.24, 0.16, 0.3), DK, 0, 0.82, -2.06);                                  // deck hinge
    b.add(box(0.3, 0.2, 0.25), DK, 0, 0.55, 0.45);                                    // ram mount
    b.add(box(0.5, 0.12, 0.3), DK, 0, 0.72, 0.85);                                    // deck rest
    b.build(root);
    marker(root, 'beaconAt', -0.55, c.roofY, 1.25);
    marker(root, 'exhaustAt', ...c.ex);
    lampMarker(root, 0, c.l0); lampMarker(root, 1, c.l1); tailMarkers(root, c.tail);
    truckWheels(root);
    // the deck: a steel frame with orange side rails, planks on top, little yellow stake posts and a headboard
    const deck = new THREE.Group(); deck.name = 'deck';
    deck.position.set(...FLAT.PIV);
    const d = new CB();
    const L = DECK_L, W = DECK_W, T = DECK_TOP;
    for (const sx of [-1, 1]) {
      const ax = sx > 0 ? 'x' : '-x';
      d.add(box(0.12, 0.14, L), DK, sx * 0.42, -0.05, L / 2);                         // long beams underneath
      d.add(box(0.08, 0.13, L), OR, sx * (W / 2 - 0.04), T - 0.065, L / 2);            // side rails
      for (const z of [0.35, 1.05, 1.75, 2.45]) d.add(box(0.1, 0.17, 0.1), DK, sx * (W / 2 + 0.02), T - 0.07, z, 0, 0, 0, false);   // stake pockets
      for (const z of [0.7, 1.75, 2.75]) {
        d.add(box(0.07, 0.34, 0.07), Y, sx * (W / 2 - 0.03), T + 0.17, z);            // stake posts
        d.add(box(0.09, 0.03, 0.09), DK, sx * (W / 2 - 0.03), T + 0.35, z, 0, 0, 0, false);
      }
      D.boltLine(d, [sx * (W / 2 + 0.002), T - 0.065, 0.2], [sx * (W / 2 + 0.002), T - 0.065, L - 0.2], 8, ax, 0.8);
      D.number(d, 12, sx * (W / 2 + 0.004), T - 0.06, 1.25, ax, 0.42);
      D.tailLight(d, sx * 0.78, -0.02, -0.012, -1, 0.8);
    }
    for (const z of [0.2, 0.9, 1.6, 2.3]) d.add(box(W * 0.92, 0.08, 0.1), DK, 0, -0.03, z, 0, 0, 0, false);   // cross members
    d.add(box(W, 0.14, 0.08), OR, 0, T - 0.07, 0.04);                                  // rear edge
    D.chevrons(d, W * 0.8, 0.1, 0, T - 0.07, -0.003, '-z');
    // planks, a shade apart so the boards read
    const nb = 7, pw = (W - 0.1) / nb;
    for (let k = 0; k < nb; k++) d.add(box(pw - 0.025, 0.05, L - 0.14), k % 2 ? WOODD : WOOD, -W / 2 + 0.05 + pw * (k + 0.5), T - 0.025, L / 2, 0, 0, 0, false);
    // headboard: a frame with bars, so the cab is safe from a load that slides forward
    const hz = L - 0.05;
    for (const sx of [-1, 1]) d.add(box(0.1, 0.95, 0.1), OR, sx * (W / 2 - 0.08), T + 0.47, hz);
    d.add(box(W - 0.06, 0.1, 0.12), OR, 0, T + 0.94, hz);
    d.add(box(W - 0.1, 0.08, 0.08), OR, 0, T + 0.05, hz);
    for (let k = -3; k <= 3; k++) d.add(box(0.035, 0.85, 0.035), DK, k * 0.25, T + 0.48, hz, 0, 0, 0, false);
    d.add(box(0.5, 0.14, 0.2), DK, 0, T + 0.14, hz - 0.17);                          // winch
    d.add(rod(0.07, 0.4, 12).rotateY(Math.PI / 2), RD, 0, T + 0.14, hz - 0.17, 0, 0, 0, false);
    d.build(deck);
    root.add(deck);
    return root;
  }

  rigMore() {
    this.deck = this.part('deck');
    this.deckRam = new Ram(this.model, 0.1, 0.5, CH);
    this._a = new THREE.Vector3(0, 0.55, 0.45); this._b = new THREE.Vector3();
    this.cargo = []; this.cargoW = 0;
    this.applyDeck();
  }
  applyDeck() {
    const th = -this.tilt, P = FLAT.PIV;
    this.deck.rotation.x = th;
    const y0 = -0.08, z0 = 2.2;
    this._b.set(0, P[1] + y0 * Math.cos(th) - z0 * Math.sin(th), P[2] + y0 * Math.sin(th) + z0 * Math.cos(th));
    this.deckRam.set(this._a, this._b);
  }
  animateMore() { this.applyDeck(); }
  onStop() {
    const t0 = this.tilt;
    if (t0 > 0.01) this.steps.push({ k: 'anim', dur: 1.2, fn(k) { this.tilt = t0 * (1 - ease(k)); return 0.5; } });
  }
  update(dt, time) {
    const r = super.update(dt, time);
    if(this.deckRider)placeSmall(this);
    if (r && this.cargo.length) this.placeCargo(Math.min(dt, 0.05));
    return r;
  }

  // ---------- the deck and what rides on it ----------
  // a point on the deck (x across, y up from the hinge, z forward from the rear edge) in the world
  deckPoint(x, y, z, out = _fp) {
    const th = -this.tilt, P = FLAT.PIV, c = Math.cos(th), s = Math.sin(th);
    out.set(P[0] + x, P[1] + y * c - z * s, P[2] + y * s + z * c);
    this.root.updateMatrix();
    return out.applyMatrix4(this.root.matrix);
  }
  // how much of the deck's length a thing takes (sticks and the log lie across it)
  depthOf(t) { return t.spec.floats ? Math.max(0.2, t.spec.h) : t.spec.r * 0.85; }
  // the next free place on the deck, front first (deck z of its middle), or null when the deck is full
  slotFor(t) {
    if(this.deckRider || this.rigLock)return null;
    if (!t || this.cargo.length >= DECK_MAX || t.spec.r > 0.95) return null;
    const r = this.depthOf(t);
    let z = DECK_L - 0.14;
    for (const c of this.cargo) z = Math.min(z, c.z - c.r);
    z -= r;
    return z - r > 0.04 ? z : null;
  }
  // for the crane: where to set this thing down (world x, y of the deck top, z), or null if there is no room for it
  deckSpot(t) {
    if (this.parked || this.tilt > 0.02) return null;
    const z = this.slotFor(t);
    return z === null ? null : this.deckPoint(0, DECK_TOP, z, new THREE.Vector3());
  }
  // the crane lets go of `t` over the deck: it rides from now on (false: no room, or the hook is not over the deck)
  takeProp(t) {
    if (!t || this.parked || this.tilt > 0.02) return false;
    const z = this.slotFor(t);
    if (z === null) return false;
    const P = this.deckPoint(0, DECK_TOP, z);
    if (Math.hypot(P.x - t.x, P.z - t.z) > 1.3) return false;
    const yo = wrapAngle(t.yaw - this.heading);
    t.st = 'ride'; t.on = this; t.vy = 0; t.hop = 0; t.float = false;
    // it turns to lie square across the deck as it settles (a stick fits between the posts)
    this.cargo.push({ t, z, r: this.depthOf(t), yo, goal: Math.abs(yo) < Math.PI / 2 ? 0 : Math.PI, drop: clamp(t.y - P.y, 0, 0.5), v: 0 });
    if (this.particles) this.particles.dust({ x: P.x, y: P.y + 0.05, z: P.z }, t.spec.heavy ? 2 : 1);
    this.shake = Math.max(this.shake, t.spec.heavy ? 0.35 : 0.15);
    this.idle = 0; this.quiet = false;
    this.weigh();
    return true;
  }
  weigh() { let w = 0; for (const c of this.cargo) w += c.t.spec.heavy ? 0.4 : 0.15; this.cargoW = Math.min(1, w); }
  placeCargo(dt) {
    const C = this.cargo;
    this.root.updateMatrix();
    _fq.copy(this.root.quaternion).multiply(_fq2.setFromAxisAngle(AX_X, -this.tilt));
    for (let i = C.length - 1; i >= 0; i--) {
      const c = C[i], t = c.t;
      if (t.st !== 'ride' || t.on !== this) { C.splice(i, 1); this.weigh(); continue; }   // the sand was raked, or a scene took it
      c.yo += wrapAngle(c.goal - c.yo) * Math.min(1, dt * 5);
      c.drop = Math.max(0, c.drop - dt * 2);
      const P = this.deckPoint(0, DECK_TOP + c.drop, c.z);
      t.x = P.x; t.y = P.y; t.z = P.z; t.yaw = this.heading + c.yo;
      t.obj.position.copy(P);
      t.obj.quaternion.copy(_fq).multiply(_fq2.setFromAxisAngle(AX_Y, c.yo));
    }
  }
  // the deck tilted: things slide back and tip off the rear edge (all: whatever is left goes now)
  slide(dt, all = false) {
    for (let i = this.cargo.length - 1; i >= 0; i--) {
      const c = this.cargo[i];
      if (!all) {
        // they start to slide at about 17 degrees, then speed up
        c.v = Math.max(0, c.v + 9.8 * (Math.sin(this.tilt) - 0.3 * Math.cos(this.tilt)) * dt);
        c.z -= c.v * dt;
        if (c.z > -c.r * 0.5) continue;
      }
      this.cargo.splice(i, 1);
      const t = c.t;
      if (t.st !== 'ride' || t.on !== this) continue;
      const [fx, fz] = this.fwd();
      t.st = 'out'; t.on = null; t.hop = 0;
      t.vy = -0.4 - c.v * Math.sin(this.tilt);
      t.x -= fx * 0.3; t.z -= fz * 0.3;
      t.yaw += (simDice() - 0.5) * 0.5;
    }
    this.weigh();
  }
  tipSteps() {
    return [
      { k: 'anim', dur: 2.2, fn(k, dt) { this.tilt = ease(k) * DECK_TILT; this.slide(dt); this.work = 0.8; return 0.8; } },
      { k: 'anim', dur: 2.4, fn(k, dt, s) { this.slide(dt); this.work = 0.5; if (!this.cargo.length && s.t > 0.4) s.t = s.dur; return 0.6; } },
      { k: 'anim', dur: 1.8, fn(k, dt, s) { if (!s.done) { s.done = true; this.slide(0, true); } this.tilt = (1 - ease(k)) * DECK_TILT; this.work = 0.5; return 0.6; } },
      this.straight(1.6),
    ];
  }

  // ---------- teamwork with the crane ----------
  crane() { return this.fleet.find((m) => m.kind === 'crane' && typeof m.loadOnto === 'function') || null; }
  // the nearest thing lying out on the sand that the crane can reach and the deck can take
  pickFor(cr) {
    const P = cr.props, c = cr.root.position, p = this.root.position;
    if (!P || !P.toys) return null;
    let best = null, bd = Infinity;
    for (const t of P.toys) {
      if (t.st !== 'out' || this.slotFor(t) === null) continue;
      const dc = Math.hypot(t.x - c.x, t.z - c.z);
      if (dc < 3.2 || dc > 25) continue;
      const d = Math.hypot(t.x - p.x, t.z - p.z);
      if (d < bd) { bd = d; best = t; }
    }
    return best;
  }
  // where to stand to be loaded: null when the truck is already in the jib's easy reach
  loadSpot(cr) {
    const c = cr.root.position, p = this.root.position;
    const dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz) || 1;
    if (d > CRANE_R0 && d < CRANE_R1) return null;
    const r = clamp(d, CRANE_R0 + 2.5, CRANE_R1 - 3);
    return this.clampXZ(c.x + dx / d * r, c.z + dz / d * r, 1.5);
  }
  // steps that call the crane to lift one thing onto the deck and wait for it; null when there is nothing to fetch or
  // the crane is busy (a child's own taps on the crane always come first)
  craneSteps() {
    const cr = this.crane();
    if (!cr || !isFree(cr)) return null;
    const held = cr.holding && cr.holding();
    if (!(held ? this.slotFor(held) !== null : this.pickFor(cr))) return null;
    const out = [], q = this.loadSpot(cr);
    if (q) out.push({ k: 'drive', x: q[0], z: q[1], tol: 0.8 });
    let asked = false, n0 = 0;
    out.push({ k: 'call', fn() {
      // still free, still something to lift (it may have changed on the way over): call it
      if (!isFree(cr)) return;
      const h = cr.holding && cr.holding(), t = h ? null : this.pickFor(cr);
      if (!h && !t) return;
      n0 = this.cargo.length;
      asked = cr.loadOnto(this, t);
      if (asked) greet(this.fleet, this, cr);
    } });
    out.push({ k: 'wait', dur: 75, until() { return !asked || this.cargo.length > n0 || !cr.loadingFor(this); } });
    return out;
  }
  plan(o) {
    if(this.deckRider)return [{k:"drive",x:o.x,z:o.z,tol:.6}];
    const go = () => this.cargo.length
      ? [...this.approachRear(o, 2.9, { must: false }), ...this.tipSteps()]
      : [{ k: 'drive', x: o.x, z: o.z, tol: 0.6 }];
    const steps = this.cargo.length ? null : this.craneSteps();
    if (!steps) return go();
    steps.push({ k: 'call', fn() { this.steps.unshift(...go()); } });   // loaded (or not after all): off where it was sent
    return steps;
  }
  // a painted patch: the load goes to its middle
  planArea(reg) { const I = reg.info(); return [{ x: I.cx, z: I.cz }]; }
  // a tap on the truck itself, once it is picked and awake: the crane loads one more thing onto the deck
  tapOnMachine() {
    if(this.deckRider){this.fleet.tell?.("Use a crane to lift the secured vehicle off the deck");return;}
    const ready = this.state === 'ready' && !this.parked && !this.orders.length;
    super.tapOnMachine();
    if (!ready) return;
    const steps = this.craneSteps();
    if (!steps) return;
    this.steps = steps; this.target = null; this.state = 'working'; this.idle = 0;
  }
  cancelOrders() {
    super.cancelOrders();
    const cr = this.crane();
    if (cr && cr.forget) cr.forget(this);
  }
  dropLoad() { /* what is on the deck stays on the deck */ }
}

export { _fq };
export { _fq2 };

// ------------------------------------------------------------------ recipe
// What this machine is, in one place: its spec (size, speed, how much it holds), its weight and springs (HEFT), and
// the shared actions it does (actions.js). check.mjs builds every recipe before each push.
export const RECIPE = { cls: FlatbedTruck, spec: FLAT, heft: HEFT.flatbed, actions: ['drive', 'survey', 'carry', 'haul', 'dump'] };
