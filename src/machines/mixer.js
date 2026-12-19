import * as THREE from 'three';
import { LoadHeap } from '../loadheap.js';
import { GROUND, KIND } from '../materials.js';
import { toon, addOutlineNormals, outlineMaterial } from '../toon.js';
import * as D from '../detail.js';
import * as FD from '../fleetdetail.js';
import { BUCKETERS, YIELD, recruit, greet, helpOrder, letGo, areasOf, sourceSpot } from '../team.js';
import { TRUCK_COMMON, TruckBase, truckChassis, truckWheels } from './truckbase.js';
import { BL, CB, DK, OR, TAU, WH, Y, box, clamp, cyl, ease, ladder, lampMarker, tailMarkers, lerp, lerpAngle, loadKind, marker, pin, rails, rbox, rod, torus, wrapAngle, HEFT, Ram } from './kit.js';
import { LIM, _v } from './machine.js';
import { CELL, Region } from '../region.js';
import { BOOM, FOLDED, LEGS, QUARTERS, addCells, buildBoom, clearFresh, left, markFresh, newJob, pathOf, pickSetup, reachable, solveBoom, tickFresh } from './pump.js';

// ------------------------------------------------------------------ cement mixer
export const MIX_CAP = 120;
const MIXER = {
  ...TRUCK_COMMON, kind: 'mixer', label: 'Cement Mixer', action: 'pour', speed: 1.9, capacity: MIX_CAP, helps: false,
  halfSize: { x: 1.14, y: 2.6, z: 2.77 }, boxOffset: { x: 0, y: 0, z: -0.39 },
  voice: { pitch: 0.9, gain: 0.45, kind: 'diesel' },
  bed: [0, 2.3, -2.05],
  // row 106: how far its jacks level it ([pitch, roll], rad, machine.js): a jack reaches 0.74 m under the leg it hangs
  // from (pump.js LEGS.y 0.66 to its 1.4 stop), across 2.72 m between the leg pairs (pitch) and 3.44 m side to side (roll)
  levelMax: [Math.asin(0.74 / 2.72), Math.asin(0.74 / 3.44)],
};
// What the drum pours, picked on the job ring (jobring.js). 'cement' is the drum's own mix poured fully wet, as it
// always was (the default; a build job's pour is always this). sand, soil, gravel and clay pour the drum's load as that
// kind of ground (the same volume, damp), stacking on top of whatever is there. water pours water from the truck's own
// tank (the one added from nowhere, as the water truck's is) and leaves the drum's load as it is.
// col: the band round the drum and the heap in its hopper for that pour (null: the plain drum)
import { BATCHES } from '../pourpick.js';
export const MIX_POURS = {
  ...Object.fromEntries(BATCHES.map(([key,k])=>[key,{mat:k,moist:GROUND[k].delivery.moisture,col:GROUND[k].gcol[0]}])),
  cement: { mat: -1, moist: 1, col: null },
  sand: { mat: 0, moist: 0.45, col: GROUND[0].gcol[0] },
  soil: { mat: 1, moist: 0.45, col: GROUND[1].gcol[0] },
  gravel: { mat: 2, moist: 0.3, col: GROUND[2].gcol[0] },
  clay: { mat: 3, moist: 0.45, col: GROUND[3].gcol[0] },
  rock: { mat: 6, moist: 0.1, col: GROUND[6].gcol[0] },   // coarse rubble, nearly dry
  water: { water: true, col: '#4b9fe0' },
};
// A pour's layer: the drum shares about two loads over the shape, no thinner than LAYER[0] and no thicker than
// LAYER[1] (a castle's tower, a build job's pour, may stand taller). Cement comes out of the pump a stiff mix (PUMP_WET),
// wet enough to look poured but firm enough to keep the brushed shape instead of running off it.
const LAYER = [0.12, 0.25], LAYER_BUILD = [0.2, 0.7], PUMP_WET = 0.5;
const WATER_DEPTH = 0.1;   // water poured on each cell (height), from the truck's tank
const POUR_SET = 0.6;      // how packed a poured layer settles (sim.js pack: 0 loose .. 1 rolled hard)
const SCREED = 0.4;        // how fast a fresh pour levels itself over its cell (flattenRect strength at 10 frames a second)
const EDGE_IN = -0.2;      // on the shape's edge a quarter's part goes this far toward the cell's middle (1: none)
let MIXLOOK = null;   // The drum band still identifies the selected recipe.
function mixLook(kind) {
  if (!MIXLOOK) {
    const belt = new THREE.CylinderGeometry(0.785, 0.785, 0.55, 28, 1, true).rotateX(Math.PI / 2).translate(0, 0, 0.16);
    MIXLOOK = { belt, beltOl: addOutlineNormals(belt.clone()), mats: {} };
  }
  if (kind && !MIXLOOK.mats[kind]) MIXLOOK.mats[kind] = toon(MIX_POURS[kind].col);
  return MIXLOOK;
}
export class MixerTruck extends TruckBase {
  static SPEC = MIXER;
  constructor(o) {
    super(o, MIXER);
    clearFresh();   // a new day: no pour is setting
    this.drumSpeed = 0;
    this.setPour('cement');
  }
  onStop() { this.foldUp(true); }

  // what the drum pours from now on (MIX_POURS; the job ring sets it): its band and hopper heap take that colour
  setPour(kind) {
    if (!MIX_POURS[kind]) kind = 'cement';
    this.pourKind = kind;
    this.showPour(kind);
  }
  showPour(kind) {
    const on = MIX_POURS[kind].col != null;
    for (const m of this.looks) m.visible = on;
    if (on) this.looks[0].material = mixLook(kind).mats[kind];
    this.mixRecipe=MIX_POURS[kind];
    this.refreshHopper();
  }
  refreshHopper(){
    const h=this.hopper,p=this.mixRecipe;
    if(!h || !p)return;
    const mat=p.mat>=0?p.mat:KIND.concrete;
    if(this.hopperMat!==mat){
      h.sync(0,0,0);this.hopperMat=mat;
    }
    const fill=p.water ? 0 : Math.max(0,this.load||0);
    if(!fill && !h.total){h.mesh.visible=false;return;}
    h.sync(fill,p.mat>=0?p.moist:PUMP_WET,mat);
    h.draw();
  }

  static buildTemplate() {
    const root = new THREE.Group();
    const b = new CB();
    const c = truckChassis(b, WH);
    FD.truck(b, 8);
    b.add(rbox(0.36, 0.6, 0.24, 0.05), Y, 0, 1.15, 0.62);                          // front pedestal
    for (const sx of [-1, 1]) {
      b.add(box(0.12, 1.0, 0.12), Y, sx * 0.5, 1.15, -1.75);                       // rear pedestal
      b.add(box(0.42, 0.05, 1.3), DK, sx * 0.88, 0.94, -1.12);                     // rear fenders
      b.add(pin(0.08, 0.14), DK, sx * 0.42, 1.62, -1.75);                          // support rollers
    }
    b.add(box(1.1, 0.1, 0.12), Y, 0, 1.62, -1.75);
    b.add(cyl(0.44, 0.42, 14, 0.16), Y, 0, 2.15, -2.08);                            // hopper
    b.add(cyl(0.45, 0.05, 14), DK, 0, 2.37, -2.08, 0, 0, 0, false);
    b.add(rod(0.22, 0.75, 12), WH, 0.6, 1.25, 0.72);                               // water tank
    b.add(rod(0.23, 0.04, 12), BL, 0.6, 1.25, 0.72, 0, 0, 0, false);
    ladder(b, 0.62, 0.45, 2.1, -2.22);
    rails(b, [[0.5, 2.1, -2.22], [0.55, 2.45, -2.05], [0.5, 2.5, -1.7]], 0.02, DK);
    b.build(root);
    marker(root, 'beaconAt', -0.55, c.roofY, 1.25);
    marker(root, 'exhaustAt', ...c.ex);
    lampMarker(root, 0, c.l0); lampMarker(root, 1, c.l1); tailMarkers(root, c.tail);
    truckWheels(root);
    // the drum, tilted up toward the back, with a two-colour spiral
    const drum = new THREE.Group(); drum.name = 'drum';
    drum.position.set(0, 1.62, -0.75);
    drum.rotation.x = 0.18;
    const spin = new THREE.Group(); spin.name = 'drumSpin';
    drum.add(spin);
    const prof = [[0.0, 1.28], [0.36, 1.22], [0.63, 0.96], [0.76, 0.45], [0.74, -0.1], [0.6, -0.65], [0.42, -1.05], [0.3, -1.26], [0.26, -1.28]]
      .map(([r, y]) => new THREE.Vector2(r, y)).reverse();
    const dg = new THREE.LatheGeometry(prof, 28);
    const pa = dg.attributes.position, col = new Float32Array(pa.count * 3);
    const cA = new THREE.Color(OR), cB = new THREE.Color(WH);
    for (let i = 0; i < pa.count; i++) {
      const ang = Math.atan2(pa.getZ(i), pa.getX(i)), ax = pa.getY(i);
      const band = ((ang / TAU) * 2 + ax * 0.8 + 10) % 1;
      const cc = band < 0.42 ? cA : cB;
      col[i * 3] = cc.r; col[i * 3 + 1] = cc.g; col[i * 3 + 2] = cc.b;
    }
    dg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    dg.rotateX(Math.PI / 2);
    const dr = new CB();
    dr.add(dg, 'vertex');
    dr.add(torus(0.62, 0.035, 24, 5), DK, 0, 0, -0.95, 0, 0, 0, false);              // roller track
    for (let k = 0; k < 6; k++) { const a = k / 6 * TAU; dr.add(box(0.05, 0.05, 0.5), DK, Math.cos(a) * 0.74, Math.sin(a) * 0.74, 0.15, 0, 0, a, false); }
    FD.mixerDrum(dr);
    dr.build(spin);
    root.add(drum);
    // the pump: the turret behind the cab, the boom folded back over the drum, the outrigger legs (pump.js)
    buildBoom(root);
    return root;
  }

  rigMore() {
    this.bp = { ...FOLDED };     // the boom's pose (pump.js): turret yaw, section angles
    this.legs = 0;               // outriggers: 0 tucked in .. 1 out and down
    this.hoseLen = 0.35;         // the end hose: short and curled up folded, hanging long while it pours
    this.hose = new THREE.Vector3(); this.hoseOn = false;   // where the hose is over the ground, while it pours
    this._hp = new THREE.Vector3(); this._pose = {};
    this.drumSpin = this.part('drumSpin');
    this.turret = this.part('turret');
    this.boom1 = this.part('boom1'); this.boom2 = this.part('boom2'); this.boom3 = this.part('boom3');
    this.hoseG = this.part('boomHose'); this.hoseL = this.part('boomHoseLen');
    this.legG = [0, 1, 2, 3].map((k) => this.part('leg' + k));
    this.jackG = [0, 1, 2, 3].map((k) => this.part('jack' + k));
    this.footG = [0, 1, 2, 3].map((k) => this.part('foot' + k));
    this.footY = [0.5, 0.5, 0.5, 0.5];
    // the ram that lifts the first section, from the turret to the section's belly
    this.liftRam = new Ram(this.turret, 0.065, 0.62, Y);
    this._ra = new THREE.Vector3(); this._rb = new THREE.Vector3();
    // the pour's colour: a band round the drum and a heap in the hopper (hidden for the plain cement mix)
    const L = mixLook();
    const belt = new THREE.Mesh(L.belt);
    const bo = new THREE.Mesh(L.beltOl, outlineMaterial(0.02));
    belt.castShadow = false; bo.renderOrder = -1;
    this.drumSpin.add(belt, bo);
    this.hopper=new LoadHeap({w:.58,l:.58,nx:10,nz:10,cap:MIX_CAP,fullH:.089,wallH:.035});
    this.hopper.mesh.position.set(0,2.391,-2.37);
    this.model.add(this.hopper.mesh);
    this.looks = [belt,bo];
    for (const m of this.looks) m.visible = false;
    this.applyBoom();
  }
  // the boom, hose and legs from bp, hoseLen and legs (cheap: called every frame)
  applyBoom() {
    const P = this.bp;
    this.turret.rotation.y = P.yaw;
    this.boom1.rotation.x = -P.a1; this.boom2.rotation.x = -P.q2; this.boom3.rotation.x = -P.q3;
    // the hose hangs straight down whatever the sections do, swaying a little while it pours
    const t = this.t || 0, sw = this.hoseOn ? Math.sin(t * 2.3) * 0.05 : 0;
    this.hoseG.rotation.set(P.a1 + P.q2 + P.q3 + sw, 0, this.hoseOn ? Math.sin(t * 1.7) * 0.03 : 0);
    this.hoseL.scale.y = this.hoseLen;
    // the lift ram: from the turret's front to under the first section
    const A = this._ra.set(0, 0.12, 0.42), B = this._rb.set(0, -0.14, 1.15);
    this.boom1.updateMatrix(); B.applyMatrix4(this.boom1.matrix);
    this.liftRam.set(A, B);
    // the legs slide out, then each jack goes down to the sand under its own foot
    const L = this.legs, out = ease(L * 2), down = ease(L * 2 - 1);
    if (L > 0.01) {
      this.root.updateMatrix();
      const e = this.root.matrix.elements, sand = this.sand;
      for (let k = 0; k < 4; k++) {
        const x = (k % 2 ? -1 : 1) * LEGS.out1, z = LEGS.z[k >> 1];
        const wx = e[0] * x + e[8] * z + e[12], wy = e[1] * x + e[9] * z + e[13], wz = e[2] * x + e[10] * z + e[14];
        const rel = sand.heightAt(wx, wz) - (this.padSink || 0) - wy;   // heightAt reads the far ground too, outside the sim window (row 106: a foot sunk into wet ground)
        this.footY[k] = clamp(LEGS.y - rel, 0.15, 1.4);
      }
    }
    for (let k = 0; k < 4; k++) {
      const sx = k % 2 ? -1 : 1, d = lerp(0.12, this.footY[k], down);
      this.legG[k].position.x = sx * lerp(LEGS.out0, LEGS.out1, out);
      this.jackG[k].scale.y = d;
      this.footG[k].position.y = -d;
    }
  }
  levelK() { const L = this.legs || 0; return ease(clamp(L * 2 - 1, 0, 1)); }   // row 97: its jacks down level it (machine.js)
  folded() { return this.legs < 0.01 && Math.abs(wrapAngle(this.bp.yaw - FOLDED.yaw)) < 0.02 && this.bp.a1 < 0.02 && this.bp.q2 > FOLDED.q2 - 0.02; }

  // the boom pose that puts the hose over (x, z) (world), into out
  poseFor(x, z, out) {
    const [lx, lz] = this.toLocal(x, z), dz = lz - BOOM.TZ;
    const r = Math.hypot(lx, dz);
    const piv = this.root.position.y + BOOM.TY + BOOM.PIV;
    const g = this.sand.inside(x, z) ? this.ground(x, z) : this.root.position.y;
    solveBoom(r, g + BOOM.TIP_UP + BOOM.HOSE - piv, out);
    out.yaw = Math.atan2(lx, dz);
    return out;
  }
  // ease the boom toward a pose, the turret the short way round
  easeBoom(to, k) {
    const P = this.bp;
    P.yaw = lerpAngle(P.yaw, to.yaw, k); P.a1 = lerp(P.a1, to.a1, k); P.q2 = lerp(P.q2, to.q2, k); P.q3 = lerp(P.q3, to.q3, k);
  }

  // ---------- setting up and packing away ----------
  // legs out and down (a soft clunk as the feet take the weight), then the boom lifts, turns and unfolds until the
  // hose hangs over (x, z)
  setUpStep(x, z) {
    return { k: 'anim', dur: 5.2, fn(k, dt, s) {
      if (!s.from) { s.from = { ...this.bp }; s.l0 = this.legs; s.to = this.poseFor(x, z, {}); s.hx = x; s.hz = z; }
      this.v = 0; this.drumSpeed = 1.5; this.work = 0.6;
      this.legs = Math.max(s.l0, Math.min(1, k / 0.3));
      if (!s.clunk && this.legs >= 0.97) { s.clunk = true; if (this.audio && this.audio.clunk) this.audio.clunk(0.45); this.shake = Math.max(this.shake || 0, 0.25); }
      const F = s.from, T = s.to, P = this.bp;
      // lift the first section clear of the drum, swing round, then unfold the outer two (up and over)
      const lift = ease((k - 0.28) / 0.2), turn = ease((k - 0.42) / 0.2), open = ease((k - 0.58) / 0.42);
      P.a1 = lerp(lerp(F.a1, 1.25, lift), T.a1, open);
      P.yaw = F.yaw + wrapAngle(T.yaw - F.yaw) * turn;
      P.q2 = lerp(F.q2, T.q2, open); P.q3 = lerp(F.q3, T.q3, open);
      this.hoseLen = lerp(0.35, 1, open);
      this.hose.set(x, 0, z);
      return 0.6;
    } };
  }
  // the boom folds back over the drum, then the legs come up (next: as the very next step, else after the others)
  foldUp(next) {
    if (this.folded()) return;
    const st = { k: 'anim', dur: 4.6, fn(k, dt, s) {
      if (!s.from) { s.from = { ...this.bp }; s.l0 = this.legs; }
      const F = s.from, P = this.bp;
      this.v = 0; this.work = 0.6; this.hoseOn = false;
      // the hose is reeled up first and the first section lifts, so the outer sections fold up high, not through a
      // truck parked under the boom
      const reel = ease(k / 0.12), lift = ease((k - 0.06) / 0.14), close = ease((k - 0.14) / 0.3);
      const turn = ease((k - 0.42) / 0.18), lower = ease((k - 0.58) / 0.17);
      P.q2 = lerp(F.q2, FOLDED.q2, close); P.q3 = lerp(F.q3, FOLDED.q3, close);
      P.a1 = lerp(lerp(F.a1, Math.max(F.a1, 1.25), lift), FOLDED.a1, lower);
      P.yaw = F.yaw + wrapAngle(FOLDED.yaw - F.yaw) * turn;
      this.hoseLen = Math.min(this.hoseLen, lerp(1, 0.35, reel));
      this.legs = s.l0 * (1 - ease((k - 0.75) / 0.25));
      if (k >= 1) { this.bp = { ...FOLDED }; this.legs = 0; }
      return 0.55;
    } };
    if (next) this.steps.unshift(st); else this.steps.push(st);
  }

  // ---------- a brushed shape (or a tap, or a build job's cells) to pour ----------
  // A tap with the pour job lit pours a round pad there.
  command(world) {
    if (this.parked) return false;
    const reg = new Region(this.sand.size);
    const [x, z] = this.clampXZ(world.x, world.z, 1);
    reg.stamp(x, z, 0.8);
    if (!reg.count) reg.add(reg.cellOf(x, z));
    return this.workArea(reg);
  }
  // The shape becomes one pour order (o.pump: its cells, pump.js newJob). Paint added while it pours the same stuff
  // joins that pour; a different pick is a pour of its own, after this one.
  workArea(shape) {
    if (this.parked) return false;
    const reg = Region.from(shape, this.sand.size);
    if (!reg || !reg.count) return false;
    if (this.helping) letGo(this);
    let cells = reg.list;
    if (this.area && !this.area.finished && this.area !== reg) {
      const r2 = reg.inFrameOf(this.area), A = this.area;
      cells = r2.list.filter((c) => !A.on[c] || A.want[c] === 0);
      A.merge(r2);
    } else this.area = reg;
    this.keepClear = this.area;
    if (!cells.length) return true;
    const kind = this.pourKind;
    const same = (o) => o && o.pump && o.pour === kind && !o.build && o.pump.area === this.area;
    const J = same(this.target) ? this.target : this.orders.find(same);
    if (J) { addCells(J.pump, cells); J.cells.push(...cells); this.idle = 0; return true; }
    if (kind !== 'water') this.wantFill();
    const I = reg.info(), [x, z] = this.clampXZ(I.cx, I.cz, 0.5);
    const o = new THREE.Vector3(x, this.ground(x, z), z);
    o.order = true; o.area = true; o.pour = kind;
    o.pump = newJob(this.area, cells, reg); o.pump.area = this.area;
    o.cells = cells.slice();   // the paint of all of it fades when the pour is done
    this.orders.push(o);
    this.idle = 0;
    if (this.state === 'asleep' || this.state === 'sleeping') this.wake();
    else if (this.state === 'ready') this.nextOrder();
    return true;
  }
  tagPours() { for (const o of this.orders) if (o.pour === undefined) o.pour = this.pourKind; }
  // ---------- teamwork: an empty drum calls a free wheel loader or skid steer to top it up ----------
  wantFill() {
    if (this.job || this.load >= this.capacity * 0.35) return;
    const p = this.root.position, h = recruit(this.fleet, p.x, p.z, BUCKETERS);
    if (!h) return;
    this.job = { kind: 'fill', mate: h, src: null };
    h.helping = this;
    greet(this.fleet, this, h);
  }
  canReceive() { return super.canReceive() || (!!this.waitFill && !this.parked && this.load < this.capacity - 1); }
  readyForLoad(h) { return !!this.waitFill && !!this.job && this.job.mate === h && this.load < this.capacity - 1; }
  endJob() { const j = this.job; this.job = null; this.waitFill = false; if (j && j.mate && j.mate.helping === this) letGo(j.mate); }
  cancelOrders() { this.endJob(); super.cancelOrders(); }
  teamTick(dt) {
    this.teamT = (this.teamT || 0) - dt;
    if (this.teamT > 0) return;
    this.teamT = 0.25;
    const j = this.job, h = j.mate;
    if (this.parked || this.state === 'asleep' || this.state === 'sleeping' || !h || h.helping !== this) { this.endJob(); return; }
    h.idle = 0;
    if (!this.waitFill) { if (this.state === 'ready' && !this.orders.length) this.endJob(); return; }
    const pending = h.orders.some((o) => o.help === this) || !!(h.target && h.target.help === this);
    if (pending || h.state === 'waking') return;
    const p = this.root.position, avoid = areasOf(this.fleet);
    let s = j.src ? sourceSpot(this.sand, this.fleet, j.src.x, j.src.z, { r1: 2, step: 0.75, avoid, keep: [h], from: j.src }) : null;
    if (!s) s = sourceSpot(this.sand, this.fleet, p.x, p.z, { r0: 4.5, r1: 8, step: 1, avoid, keep: [h] });
    if (s) { j.src = s; helpOrder(h, s.x, s.z, this); }
  }

  // a drum load taken evenly and very thinly from a wide disc of sand around the truck (mass-conserving). avoid: a
  // painted area (the shape it is pouring) it leaves alone, with a margin round it
  selfLoad(vol, R = 3.4, avoid = null) {
    const p = this.root.position, mo = this.mo;
    const pts = [];
    for (let x = -R; x <= R; x += 0.5) for (let z = -R; z <= R; z += 0.5) {
      if (x * x + z * z > R * R || !this.sand.inside(p.x + x, p.z + z, 0.5)) continue;
      if (avoid && avoid.contains(p.x + x, p.z + z, 0.9)) continue;
      pts.push([p.x + x, p.z + z]);
    }
    if (!pts.length) return 0;
    let got = 0, mw = 0;
    const kv = GROUND.map(() => 0);   // how much of each kind of ground went in
    for (let pass = 0; pass < 3 && got < vol - 0.01; pass++) {
      const per = (vol - got) / pts.length;
      for (const [x, z] of pts) {
        const g = this.sand.cutBelow(x, z, 0.3, Math.max(0.03, this.ground(x, z) - 0.06), per, mo, {parts:kv});
        got += g; mw += g * mo.v;
      }
    }
    this.loadMoist = (this.loadMoist * this.load + mw) / Math.max(1e-6, this.load + got);
    for(let k=0;k<kv.length;k++)if(kv[k]>0){loadKind(this,k,kv[k]);this.load+=kv[k];}
    return got;
  }


  // ---------- pouring ----------
  // A pour order's steps: wait for a friend's bucket if the drum is low and one is coming, then set-up after set-up
  // (nextSetup) until every cell of the shape is poured. Each set-up: drive beside the shape, legs down, boom out,
  // pour every cell the hose reaches, boom in, legs up.
  plan(o) {
    const J = o.pump;
    if (!J) return [];
    const kind = o.build ? 'cement' : MIX_POURS[o.pour] ? o.pour : this.pourKind, P = MIX_POURS[kind];
    this.showPour(kind);   // the drum shows what this order pours (back to the latest pick once it is poured)
    const steps = [];
    if (P.water) { if (this.job) this.endJob(); }
    else if (this.load < MIX_CAP * 0.35 && this.job && this.job.mate) {
      // a friend with a bucket is coming to fill the drum: wait here for it (the pour mixes more itself if it can't)
      steps.push({ k: 'anim', dur: 60, fn(k, dt, s) {
        this.waitFill = true; this.drumSpeed = 1.5; this.work = 0.2; this.idle = 0;
        const j = this.job, h = j && j.mate;
        const want = h ? Math.min(MIX_CAP * 0.6, (YIELD[h.kind] || 40) * 2.5) : 0;
        if (!h || this.load >= want) s.t = s.dur;
        if (s.t >= s.dur) { this.waitFill = false; this.endJob(); }
        return 0.35;
      } });
    }
    steps.push({ k: 'call', fn() { this.nextSetup(o, P); } });
    return steps;
  }
  // where to set up next (pump.js pickSetup) and the drive there; nothing left: the order is done
  nextSetup(o, P) {
    const J = o.pump, A = J.area;
    if (!J.per) {
      // how much goes on each cell: an even layer (see LAYER), worked out once the order's tags are known
      const spc = (CELL / this.sand.dx) ** 2, n = Math.max(1, J.cells.length);
      if (P.water) J.per = WATER_DEPTH * spc;
      else { const [t0, t1] = o.build ? LAYER_BUILD : LAYER; J.per = clamp(2 * MIX_CAP / (n * spc), t0, t1) * spc; }
      J.dwell = clamp(24 / n, 0.07, 0.22);   // seconds on each cell: a big patch goes quicker
      J.got = new Map();
    }
    if (J.setups >= 40 || !left(J).length) return;
    const S = pickSetup(this, A, J);
    if (!S) { for (const c of left(J)) J.skip.add(c); return; }   // nowhere reaches what is left: leave it
    J.setups++; J.want = [S.x, S.z];
    const p = this.root.position, steps = [];
    if (Math.hypot(S.x - p.x, S.z - p.z) > 0.6 || Math.abs(wrapAngle(S.h - this.heading)) > 0.35) steps.push({ k: 'drive', x: S.x, z: S.z, face: S.h, tol: 0.5 });
    steps.push({ k: 'call', fn() { this.startSetup(o, P); } });
    this.steps.unshift(...steps);
  }
  // there (or as near as it got): set up and pour every cell the hose reaches from here, in rows
  startSetup(o, P) {
    const J = o.pump, A = J.area, p = this.root.position;
    const path = pathOf(A, J, reachable(A, left(J), p.x, p.z, this.heading));
    if (!path.length) {
      // the spot it set out for did not work out (it stopped short, or the hose reaches nothing from there): not again
      if (J.want) { J.bad.push(J.want); J.want = null; }
      // got nowhere useful twice running (something in the way): leave the first cell still to pour and go on
      if (++J.fails >= 2) { J.fails = 0; const r = pathOf(A, J, left(J)); if (r.length) J.skip.add(r[0]); }
      this.steps.unshift({ k: 'call', fn() { this.nextSetup(o, P); } });
      return;
    }
    J.fails = 0;
    this.steps.unshift(this.setUpStep(A.cx(path[0]), A.cz(path[0])), this.pourStep(o, P, path), { k: 'call', fn() {
      if (left(J).length) this.steps.unshift({ k: 'call', fn() { this.nextSetup(o, P); } });
      this.foldUp(true);
      this.showPour(this.pourKind);
    } });
  }
  // the hose crosses the path's cells one by one, each cell getting J.per in four small even parts (QUARTERS), the
  // boom following the hose. Gaps in the shape: it swings over them without pouring. The drum running low: it mixes
  // more right here, from the sand round the truck but not from the shape.
  pourStep(o, P, path) {
    const J = o.pump, A = J.area, mat0 = P.mat;
    return { k: 'anim', dur: 1e4, fn(k, dt, s) {
      const H = this.hose;
      this.v = 0; this.work = 0.8;
      if (s.i === undefined) { s.i = 0; s.dry = 0; this.hoseOn = true; }
      while (s.i < path.length && (J.done.has(path[s.i]) || J.skip.has(path[s.i]))) s.i++;
      if (s.i >= path.length || this.legs < 0.99) { s.t = s.dur; this.hoseOn = false; return 0.5; }   // done (or folded to make way)
      const c = path[s.i], cx = A.cx(c), cz = A.cz(c), got = J.got.get(c) || 0;
      if (!got && Math.hypot(H.x - cx, H.z - cz) > 0.8) {
        const d = Math.hypot(cx - H.x, cz - H.z), st = Math.min(d, 3 * dt);
        H.x += (cx - H.x) / d * st; H.z += (cz - H.z) / d * st;
        this.hoseOn = false; this.drumSpeed = 1.2;
        this.easeBoom(this.poseFor(H.x, H.z, this._pose), Math.min(1, dt * 12));
        return 0.6;
      }
      this.hoseOn = true;
      let amt = Math.min(J.per * dt / J.dwell, J.per - got);
      // Eddie: "one continuous boom pour": the drum mixes more from the sand round the truck (never from the shape)
      // while the hose keeps pouring, so the pour only stops if the drum runs dry before it can catch up
      if (!P.water) {
        // (a few times a second, not every frame: a scoop round the truck touches a lot of ground)
        if ((this.load < MIX_CAP * 0.5 || s.mixing) && (s.mixDt = (s.mixDt || 0) + dt) >= 0.2) {
          const g = this.selfLoad(MIX_CAP * 0.7 * s.mixDt / 3, 3.4, A);
          s.dry = g > 1e-4 ? 0 : s.dry + s.mixDt;
          s.mixDt = 0;
          if (s.dry > 3 && this.load < amt) { for (const q of path) if (!J.done.has(q)) J.skip.add(q); }   // nothing left round here to mix
        }
        if (s.mixing || this.load < amt) {
          // run dry: wait for a cell's worth (or what the rest of this set-up needs, if less), then pour on
          let need = 0;
          for (let q = s.i; q < path.length; q++) if (!J.done.has(path[q])) need += J.per - (J.got.get(path[q]) || 0);
          if (this.load < Math.min(J.per * 1.5, need)) { s.mixing = true; this.drumSpeed = 3; this.hoseOn = false; return 0.85; }
          s.mixing = false;
        }
        amt = Math.min(amt, this.load);
      }
      // the quarter of the cell this part goes on
      // (on the shape's edge the parts go a little inward, so what slides off the layer's edge stays on the shape)
      const q = QUARTERS[Math.min(3, Math.floor((got / J.per) * 4))], n = A.n, on = A.on;
      const x = cx + q[0] * (on[q[0] < 0 ? c - 1 : c + 1] ? 1 : EDGE_IN), z = cz + q[1] * (on[q[1] < 0 ? c - n : c + n] ? 1 : EDGE_IN);
      if (this.sand.inside(x, z, 0.1)) {
        if (P.water) this.sand.addWater(x, z, 0.2, amt);
        else {
          const mat = mat0 >= 0 ? mat0 : o.build ? this.loadMat : KIND.concrete;
          this.sand.addMound(x, z, 0.2, amt, mat0 >= 0 ? P.moist : PUMP_WET, mat, true);
          // the layer settles as it lands (a pour sets, it is not a loose heap), so its edges keep the brushed shape
          if(mat===KIND.concrete)this.sand.packAt(x, z, 0.26, POUR_SET, 1);
          // and levels out over its cell as it comes (concrete finds its own level), so no peak is left to slide off
          if (mat===KIND.concrete && (s.flatDt = (s.flatDt || 0) + dt) >= 0.1) { this.sand.flattenRect(cx, cz, 1, 0, CELL * 0.5, CELL * 0.5, SCREED * Math.min(1, s.flatDt * 10)); s.flatDt = 0; }
          this.load = Math.max(0, this.load - amt);
        }
      }
      J.got.set(c, got + amt);
      if (got + amt >= J.per - 1e-6) { J.done.add(c); A.doneCells([c]); s.i++; if (!P.water && mat0<0 && !o.build) markFresh(cx, cz); }   // no-drive till it sets
      // the hose sweeps over the cell, the boom after it
      const e = Math.min(1, dt * 9);
      H.x += (x - H.x) * e; H.z += (z - H.z) * e;
      this.easeBoom(this.poseFor(H.x, H.z, this._pose), Math.min(1, dt * 12));
      this.drumSpeed = P.water ? 1.2 : -2.5;
      this.pourFx(P, dt, x, z, o.build ? this.loadMat : KIND.concrete);
      return 0.8;
    } };
  }
  // what comes out of the hose's mouth: grains of the pour falling (just for show; the pour itself is laid above), or
  // a stream of water
  pourFx(P, dt, x, z, material) {
    const M = this.hoseL;
    M.updateWorldMatrix(true, false);
    const T = _v.set(0, -1, 0).applyMatrix4(M.matrixWorld);
    const g = this.sand.inside(x, z) ? this.ground(x, z) : T.y - 1;
    if (P.water) {
      if (Math.random() < 0.8) this.particles.water(T, this._hp.set(0, -1.2, 0), 1);
      if (Math.random() < dt * 4) this.particles.splash({ x, z }, 2);
      return;
    }
    const kind=P.mat>=0 ? P.mat : material, wet=P.mat>=0 ? P.moist : PUMP_WET;
    this.particles.grains.queueHose(this,T,g,kind,wet,dt);
    if(Math.random()<.6)this.particles.touch(GROUND[kind]?.name||'concrete',T.x,T.z,.2,wet>.3?'damp':'dry');
  }
  // the stop sign or a drive (making way for a friend) while the boom is out: it folds up first
  update(dt, time) {
    tickFresh(time);
    if (this.job) this.teamTick(Math.min(dt, 0.05));
    const s = this.steps[0];
    if (s && s.k === 'drive' && !this.folded()) this.foldUp(true);
    return super.update(dt, time);
  }
  dropLoad() {}
  animateMore(dt) {
    this.refreshHopper();
    const running = this.state !== 'asleep' && this.state !== 'sleeping';
    const want = running ? (this.state === 'working' ? this.drumSpeed : 1.2) : 0;
    this.drumV = lerp(this.drumV || 0, want, Math.min(1, dt * 1.5));
    if (Math.abs(this.drumV) > 0.001) this.drumSpin.rotation.z += this.drumV * dt;
    this.applyBoom();
    if (this.state !== 'working') this.drumSpeed = 1.2;
  }
}


// ------------------------------------------------------------------ recipe
// What this machine is, in one place: its spec (size, speed, how much it holds), its weight and springs (HEFT), and
// the shared actions it does (actions.js). check.mjs builds every recipe before each push.
export const RECIPE = { cls: MixerTruck, spec: MIXER, heft: HEFT.mixer, actions: ['drive', 'survey', 'haul', 'dump'] };
