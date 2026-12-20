// Touch handling for very small hands.
// The tool bar picks what a finger does: one of four hand tools, or one of the machines.
//  Hand tools
//   - Shovel: press to scoop a big shovelful, drag to dig a trench (it keeps digging until the shovel is full). What
//     was dug stays on the shovel when the finger lifts (it shows as a heap on the shovel's spot, and follows the
//     mouse); the next tap puts it all down there. A drag with a load on keeps it on, topping it up if there is room.
//   - Hand: press on a rock, a stick, a log or a toy to pick it up; it lifts a little, with a soft shadow under it,
//     and follows the finger; lift the finger to set it down there. A quick tap picks it up and keeps holding it (it
//     follows the mouse); the next tap sets it down where that tap lands. Anywhere else the hand does nothing.
//   - Bucket: drag (or hold still) to pour new sand; a quick tap stamps a wet sand tower.
//   - Water: hold or drag to pour water; it runs downhill into holes and trenches.
//  A machine
//   - tap the sand: a move. The machine just drives there (no digging, dumping or other job); a newer tap replaces the
//     move at once: a move under way turns straight to the new spot, and no moves ever queue up (one waits at most,
//     while the current part of a job finishes). The tower crane swings its hook over there.
//   - tap a tree or a rock with the feller buncher or the rock breaker picked: it glows for a moment and the machine
//     goes to work on it (cuts it down, or breaks it; a log with Stack lit: puts it on the deck). See workTap (row 40).
//   - Every order given here (a move, a painted patch with its job and depth, a long drive, a tree or rock to work) goes
//     into the grown-up's order log as a few words (orderlog.js logOrder, row 47).
//   - drag: spray a fat stroke of orange marking paint; let go and the machine works exactly the painted patch
//     (painting again while it works adds to the patch). This is the only way to give a machine a job: the one lit
//     on its job ring (jobring.js: Dig, Fill, Dump or Load), or its own job for a machine with no ring. A tiny wobble
//     of a stroke is just a move. A machine that only works some ground (feller buncher: trees, rock breaker: rock)
//     paints grey where it can't work, keeps only the orange part, and takes no job (a soft knock) when none is
//     orange. The tower crane paints nothing: its drag hooks or sets down where the finger lifts.
//  Anywhere
//   - tap a machine: select it (and wake it). Tap it again for a friendly rev.
//   - (row 89) the brush is an airbrush: the longer it stays on a spot, the deeper that spot digs (Dig, Load) or the
//     higher it builds (Fill, Dump), one level (LEVELS, 1 to 5) for each airbrush.js STEP of holding; a quick pass is
//     at the wheel's level, and the paint goes darker as each level comes. Holding still on the sand (no drag) starts it too.
//   - mouse wheel with a machine picked whose job digs or builds up: the level a quick pass gives (row 35); holding
//     the brush builds on from there to the top level. A little picture by the pointer shows it (depthgauge.js).
//     Ctrl + wheel (a trackpad pinch) still zooms.
//   - brushing over cells that already have a dig (or fill, build) order on them adds the new stroke's levels past the
//     first to theirs (againLevel, region.js level, paint.js; the crew plans those cells again, team.js freshPart).
//   - two fingers: pinch to zoom, drag to look around. Mouse: wheel zooms, right or middle drag looks around,
//     WASD looks around, and so do the arrow keys with no machine picked; + and - zoom, [ and ] change the tool size,
//     1 to 4 pick a hand tool.
//   - arrow keys with a machine picked (row 107, handdrive.js): drive it by hand, up forward, down back, left and right
//     steer (tracks turn on the spot). Its own job waits; putting it down, or a new order, lets it carry on. The camera
//     follows it. Space: it works the patch just ahead of it, as a short brush stroke there would (workAhead).
//   - two fingers held in the top-left corner for 2 seconds: the grown-up panel
//   - one finger tapping the top corners right, left, right, left (each tap within 1.5 s): a new day.
//     The clock starts over, the sun comes back up and the sleepy moon goes away. Grown-ups only.
// Palms and the bottom edge (where iPad gestures live) are ignored.
import * as THREE from 'three';
import { cursorFor, machineCursorId } from './cursors.js';
import { GROUND, KIND, stoneKind } from './materials.js';
import { PAINT_R, DEEP_STEP } from './region.js';   // DEEP_STEP: each level past the first digs this much deeper (row 41)
import { DepthGauge, LEVELS } from './depthgauge.js';
import { Airbrush, STEP as AIR_STEP } from './airbrush.js';
import { assist } from './teamup.js';   // crew hook: right click / long press on another machine = assist (see assistPick)
import { playlog } from './playlog.js';
import { logOrder } from './orderlog.js';
import { HandDrive, canHand } from './handdrive.js';   // row 107: the arrow keys drive the picked machine
import { RoadLine, RoadGhost, ROAD } from './roadline.js';   // row 81: the road a finger draws   // (row 47) each order given here goes into the grown-up's order log

// hand tool sizes (world units of radius). The default is L: a big shovel.
export const BRUSHES = { S: 0.3, M: 0.5, L: 0.8, XL: 1.3 };
export const SIZES = ['S', 'M', 'L', 'XL'];
export const TOOLS = ['shovel', 'push', 'bucket', 'water'];
TOOLS.push('road');

const COMBO = ['R', 'L', 'R', 'L'], COMBO_GAP = 1500;
const ASSIST_MS = 600;   // crew hook: a press on another machine held this long assists (assistPick)
// Row 65: a sand tool's press that lands on the preserve's ground the sim window hasn't slid over yet (just after the
// camera moved) asks the preserve to bring it (preserve.reach), waits up to WAIT_MS for it (a soft tock after a moment
// says the touch was taken), then runs as if it had just been made; one that still can't, and every other touch the game
// ignores, goes in the play log as playlog.warn('input-dropped', { reason, tool, x, z })
const WAIT_MS = 1500, DROP_GAP = 300;
const HOLD_START_MS = 600;   // (row 89) a still press on the sand this long with a digger picked starts airbrushing
const TAP_MS = 450, TAP_PX = 12, HOLD_MS = 2000, CORNER_PX = 140, EDGE_PX = 34, PALM_PX = 75;
import {LoadHeap} from './loadheap.js';
import {inBank} from './biomes.js';
// the hand: how high what it holds is lifted, and how long setting it down takes (seconds)
const HAND_LIFT = 0.5, HAND_DOWN = 0.2;
// the hand's toss (toss-research.md): the finger's last 100 ms on the ground, a pause over 40 ms before the lift is a
// gentle set-down, a least-squares line through the rest is the throw. Slowed for a toy world, capped, with a lift up
// so it arcs. Then it flies, lands, bounces, rolls or slides by kind, and knocks a little sand out where it lands.
const TOSS_MS = 100, TOSS_STOP = 40, TOSS_MIN = 1.2, TOSS_SCALE = 0.5, TOSS_MAX = 7, TOSS_UP = 0.35, TOSS_UP0 = 1.2, TOSS_UPMAX = 4.5;
const GRAV = 9.8;
// how each kind lands: bounce (share of the fall speed it keeps), grip on the ground (slows a slide or roll), whether
// it rolls (round things turn as they go), and how hard it throws (heavy things fly shorter)
const TOSS_KIND = {
  pebble: { e: 0.3, mu: 0.55, roll: true, arm: 1 }, rock: { e: 0.2, mu: 0.75, roll: true, arm: 0.85 },
  rock2: { e: 0.18, mu: 0.8, roll: true, arm: 0.75 }, boulder: { e: 0.08, mu: 1.1, roll: true, arm: 0.5 },
  stick: { e: 0.3, mu: 0.7, roll: false, arm: 1 }, branch: { e: 0.3, mu: 0.7, roll: false, arm: 1 },
  log: { e: 0.12, mu: 0.45, roll: true, arm: 0.7 }, duck: { e: 0.5, mu: 0.4, roll: true, arm: 1 },
  bone: { e: 0.3, mu: 0.6, roll: false, arm: 1 }, skull: { e: 0.35, mu: 0.45, roll: true, arm: 0.95 },
  chest: { e: 0.08, mu: 1.1, roll: false, arm: 0.6 }, tree: { e: 0, mu: 1.4, roll: false, arm: 0.5 },
};
const TREE_PROBE = [2.4, 1.5, 0.7, 0];   // heights up a tree (m) where the finger's line of sight is tried, crown first
const TOSS_ANY = { e: 0.25, mu: 0.7, roll: false, arm: 0.9 };
// the mouse wheel's depth: each level past the first digs DEEP_STEP deeper than a painted job always did (region.js
// keeps the one value; still exported from here for anything that read it here)
export { DEEP_STEP };
const WHEEL_NOTCH = 50;    // wheel travel (pixels) for one level
// a tap on something a machine works (workTap, row 40): how far round the tap to look, and how near on screen (pixels)
// the finger has to be to the thing, from its foot to its top
const WORK_LOOK = 5, WORK_PX = 34;
// the order log's few words for each job (orderlog.js): a painted patch, by the job lit on the ring or the machine's own
const JOB_WORDS = { trench:'cut a trench here', move: 'drive here', drill: 'drill well here', work: 'work here',
  dig: 'dig here', load: 'load up here', fill: 'fill in here', dump: 'dump here', drop: 'unload spot here',
  fell: 'cut the trees here', stack: 'stack the logs here', push: 'push here', grade: 'grade here', roll: 'roll here',
  spray: 'wet here', scoop: 'scoop here', break: 'break the rock here', plow: 'plow here', logs: 'fetch the logs here',
  haul: 'haul from here', carry: 'carry from here', survey: 'look over here' };
// what a painted patch does with each job on the job ring (jobring.js): digs ground away or builds it up
const DIG_JOBS = new Set(['dig', 'load']), BUILD_JOBS = new Set(['fill', 'dump']);
// machines with no job ring whose painted patch digs (a blade or plow cuts down to a level)
const DIG_KINDS = new Set(['bulldozer', 'grader', 'snowplow']);
// The preserve's stacked orders: a far patch painted for a machine already working a patch (or already driving to
// one) waits its turn instead of calling the machine away (preserve.js areaTrip starts a long drive, which drops the
// work it had). A patch this near, inside the sim window, joins the work at once, as in the sandbox (preserve.js TRIP)
const LATER_NEAR = 16;

export class Input {
  constructor({ canvas, camera, sand, fleet, scenery, hose, audio, marker, particles, hooks }) {
    Object.assign(this, { canvas, camera, sand, fleet, scenery, hose, audio, marker, particles, hooks });
    this.pinch = null;
    this.ptrs = new Map();
    this.ray = new THREE.Raycaster();
    this.v2 = new THREE.Vector2();
    this.asleep = false;        // after sunset
    this.lastSleepy = 0;
    this.holdTimer = null;
    this.combo = { step: 0, t: 0 };
    this.roadDraw = null;       // row 81: { line, ghost } while a road is being drawn
    this.roadGhosts = [];       // road plans fading out (handed over, or too short)
    this.later = new Map();     // machine -> [{ reg, go, t0, snap }]: painted patches waiting their turn (the preserve)
    this.fingerLevel = 0; this.scrapeLevel = 0; this.pourLevel = 0; this.waterLevel = 0;
    this.brushName = 'L';
    this.sel = 'shovel';        // a tool name or a machine
    this.hover = null;          // where the mouse is over the sand, for the brush ring
    this.workHint = null;       // under the mouse, can the picked machine work there (true / false; null: no hint)
    this.cursor = '';
    this.keys = new Set();
    this.driver = new HandDrive();   // row 107: driving the picked machine with the arrow keys
    // the shovel's load
    this.carry = 0; this.carryMoist = 0; this.carryAt = null;
    // kind of ground on the shovel, and the kind the bucket pours (0 sand, 1 soil, 2 gravel, 3 clay, 6 rock); carryK:
    // how much of each kind the shovel holds (every kind, so the preserve's snow or a scoop of rock counts too)
    this.carryMat = 0; this.bucketMat = 0; this.carryK = new Float64Array(GROUND.length);this.carryWater=new Float64Array(GROUND.length);
    this.load = this.makeLoad();
    // the hand: what it holds (a prop: extras.js toys and the preserve's logs and rocks, fell.js), where it is taking
    // it, how far it is lifted (0..1) and, while it is being set down, how far down (-1: not setting it down)
    this.held = null; this.handAt = null; this.handLift = 0; this.handDown = -1;
    this.trail = []; this.fly = null;
    this.waits = [];             // row 65: sand-tool presses waiting for the ground under them (see waitFor)
    this.dropT = {};            // row 65: when each kind of dropped input was last logged   // the finger's recent path while holding (for a toss), and a thing in flight
    this.hand = new THREE.Group(); this.hand.name = 'hand';   // main adds it to the scene: the soft shadow under it
    this.handShadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: particles.dotTexture || null, color: 0x000000, transparent: true, opacity: 0, depthWrite: false }));
    this.handShadow.visible = false; this.handShadow.renderOrder = 2;
    this.hand.add(this.handShadow);
    // the mouse wheel's depth or height for each machine's next painted patch ({ dig, build }, 1..LEVELS)
    this.levels = new Map(); this.wheelAcc = 0;
    this.air = new Airbrush();   // (row 89) the brush builds levels up the longer it stays on a spot
    this.gauge = new DepthGauge();
    this.updateCursor(null);
    const opt = { passive: false };
    canvas.addEventListener('pointerdown', (e) => this.down(e), opt);
    canvas.addEventListener('pointermove', (e) => this.move(e), opt);
    canvas.addEventListener('pointerup', (e) => this.up(e), opt);
    canvas.addEventListener('pointercancel', (e) => this.cancel(e), opt);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    // stop iOS double-tap zoom and long-press callouts
    for (const t of ['touchstart', 'touchmove', 'touchend', 'gesturestart']) canvas.addEventListener(t, (e) => e.preventDefault(), opt);
    window.addEventListener('keydown', (e) => {
      if (e.target && e.target.tagName === 'INPUT') return;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (k === 'p') hooks.openParent();
      if (k === '[' || k === ']') {
        hooks.setBrush(Math.max(0.25, Math.min(1.6, this.brushR * (k === ']' ? 1.25 : 0.8))));
      }
      if (k === '+' || k === '=') hooks.zoomBy(1 / 1.2);
      if (k === '-' || k === '_') hooks.zoomBy(1.2);
      if (k === '1' || k === '2' || k === '3' || k === '4') hooks.select(TOOLS[+k - 1]);
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'w', 'a', 's', 'd'].includes(k)) { this.keys.add(k); hooks.wake(); e.preventDefault(); }
      // Space with a machine picked (row 107): it works the patch just ahead of it (workAhead)
      if (k === ' ' && this.machine && !e.repeat) { this.spaceHit = true; hooks.wake(); e.preventDefault(); }
      // Escape: a half-drawn stroke or road goes, and the picked machine or tool is put down (row 93); its orders run on
      if (k === 'Escape') { this.marker.cancel(); if (this.roadDraw) this.roadEnd(true); hooks.select(null); }
    });
    window.addEventListener('keyup', (e) => { const k = e.key.length === 1 ? e.key.toLowerCase() : e.key; this.keys.delete(k); });
    window.addEventListener('blur', () => this.keys.clear());
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (this.hooks.panelOpen()) return;
      const d = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
      // a machine picked whose job digs or builds: the wheel sets how deep or how high (ctrl: a trackpad pinch zooms)
      if (!e.ctrlKey && this.wheelLevel(d, e.clientX, e.clientY)) return;
      hooks.zoomBy(Math.exp(Math.max(-200, Math.min(200, d)) * 0.0015));
    }, opt);
    canvas.addEventListener('pointerleave', () => { this.hoverMachine=null; this.hover = null; this.workHint = null; this.craneHint = null; this.gauge.hide(); });
  }

  // ---------- picking ----------
  // on the ground where a machine can be sent: inside the sandbox, or anywhere on the preserve's map
  onMap(w) {
    if (!w) return false;
    const s = this.sand;
    if (s.inside(w.x, w.z, 0.05)) return true;
    const b = (s.bound || 0) - 1;
    return !!s.far && b > 0 && Math.abs(w.x) < b && Math.abs(w.z) < b;
  }
  worldAt(px, py) {
    const r = this.canvas.getBoundingClientRect();
    this.v2.set(((px - r.left) / r.width) * 2 - 1, -((py - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(this.v2, this.camera);
    const o = this.ray.ray.origin, d = this.ray.ray.direction;
    // march down the ray from just above the tallest sand until it goes under the surface
    const yTop = this.sand.yTop || 12.0;   // yTop: the preserve's tallest ground (sim.js leaves it unset)
    if (d.y >= -1e-4) return null;
    let t = Math.max(0,(o.y - yTop) / -d.y);
    // a dune taller than yTop: start the march higher up the ray, above it
    for (let k = 0; k < 8 && t > 0; k++) {
      const q = this.v3 || (this.v3 = new THREE.Vector3());
      q.copy(o).addScaledVector(d, t);
      const g = this.sand.inside(q.x, q.z) || this.sand.far ? this.sand.heightAt(q.x, q.z) : 0;
      if (q.y > g + 0.5) break;
      t = Math.max(0, t - (g + 2 - q.y) / -d.y);
    }
    const tEnd = (o.y + 0.1) / -d.y;
    const step = this.sand.dx * 0.8;
    const p = new THREE.Vector3();
    let prevT = t;
    for (; t <= tEnd; t += step) {
      p.copy(o).addScaledVector(d, t);
      const g = this.sand.inside(p.x, p.z) || this.sand.far ? this.sand.heightAt(p.x, p.z) : 0;   // far: the preserve's ground beyond the box
      if (p.y <= g) {
        let a = prevT, b = t;
        for (let k = 0; k < 6; k++) {
          const m = (a + b) / 2; p.copy(o).addScaledVector(d, m);
          const gm = this.sand.inside(p.x, p.z) || this.sand.far ? this.sand.heightAt(p.x, p.z) : 0;
          if (p.y <= gm) b = m; else a = m;
        }
        p.copy(o).addScaledVector(d, b);
        return p;
      }
      prevT = t;
    }
    p.copy(o).addScaledVector(d, tEnd);
    return p;
  }

  screenOf(v) {
    const r = this.canvas.getBoundingClientRect();
    const s = v.clone().project(this.camera);
    return [r.left + (s.x + 1) / 2 * r.width, r.top + (1 - s.y) / 2 * r.height];
  }

  // the machine under a finger, if any: the nearest one whose shape is within a fingertip
  machineAt(px, py) {
    const ppu = this.hooks.pixelsPerUnit();
    let best = null, bestD = Infinity;
    for (const m of this.fleet) {
      const reach = Math.max(40, ppu * Math.min(1.3, (m.radius || 1.8) * 0.55));
      for (const p of m.hitPoints()) {
        const [sx, sy] = this.screenOf(p);
        const d = Math.hypot(sx - px, sy - py);
        if (d < reach && d < bestD) { bestD = d; best = m; }
      }
    }
    return best;
  }

  // the brush is a radius in world units (the slider); old saves and keys may still name a size (S, M, L, XL)
  setBrush(v) {
    if (typeof v === 'string' && BRUSHES[v]) { this.brushName = v; this.brushVal = BRUSHES[v]; return; }
    const r = +v; if (r > 0) { this.brushVal = Math.max(0.25, Math.min(1.6, r)); this.brushName = this.brushVal; }
  }
  get brushR() { return this.brushVal || BRUSHES[this.brushName] || 0.8; }
  get tool() { return typeof this.sel === 'string' ? this.sel : null; }
  get machine() { return typeof this.sel === 'string' ? null : this.sel; }

  isMoveMode(m) { return !!m?.backArmed || !!(m && this.jobs && typeof this.jobs.isMoveMode === 'function' && this.jobs.isMoveMode(m)); }
  isDrillMode(m) { return !!(m && this.jobs && typeof this.jobs.isDrillMode === 'function' && this.jobs.isDrillMode(m)); }

  setSelection(s) {
    if (this.machine && s !== this.sel) {
      this.marker.cancel();
      if (this.marker.clearMovePreview) this.marker.clearMovePreview();
      if (this.jobs && typeof this.jobs.clearDriller === 'function') this.jobs.clearDriller(typeof s === 'string' ? null : s);
    } else if (typeof s === 'string' && this.jobs && typeof this.jobs.clearDriller === 'function') {
      this.jobs.clearDriller(null);
    }
    if (this.driver.m && s !== this.driver.m) this.driver.release();   // (row 107) put down: its own job carries on
    if(s!=='shovel' && this.carry>0)this.putDownAll();
    if (s !== 'push') this.letGo();   // the hand puts down what it holds
    this.sel = s;
    this.workHint = null; this.craneHint = null; this.wheelAcc = 0;
    if (!this.levelKind(this.machine)) this.gauge.hide();
    this.updateCursor(null);
  }

  setCursor(c) { if (c !== this.cursor) { this.cursor = c; this.canvas.style.cursor = c; } }
  updateCursor(overMachine) {
    // a quick-build plan waiting to be placed (buildjob.js): taps and drags move it, so its own picture everywhere
    if (!this.asleep && this.hooks.place && this.hooks.place.placing) return this.setCursor(cursorFor('place'));
    if (overMachine) return this.setCursor(cursorFor('pick'));
    if (this.asleep) return this.setCursor('default');
    // a machine shows its job: the one lit on its job ring (jobring.js, set as this.jobs by main) or its own
    const m = this.machine;
    // a machine that only works some ground: over ground it can't work, a "no" sign instead of its job
    if (m && this.workHint === false && typeof m.canWorkAt === 'function') return this.setCursor(cursorFor('no'));
    // the tower crane: its picture over something the hook can pick up, a "no" sign where the hook can't reach
    if (m && this.craneHint) return this.setCursor(cursorFor(this.craneHint === 'hook' ? 'crane' : 'no'));
    if (!m && !this.tool) return this.setCursor('default');   // (row 93) nothing picked
    if (!m && this.tool === 'push') return this.setCursor(cursorFor(this.held ? 'grab' : 'push'));   // the hand: open, or holding
    this.setCursor(m ? cursorFor(this.jobs ? this.jobs.cursorId(m) : machineCursorId(m.action)) : cursorFor(this.tool === 'road' ? 'grade' : this.tool));
  }
  // the selected machine's order for a tap: a move, it just drives there (no digging, dumping or other job). Only a
  // painted patch gives it a job (areaOrder: the one lit on its job ring, or its own job without a ring).
  tapOrder(m, w) {
    if (this.driver.m === m) this.driver.release();   // (row 107) a new order: no longer driven by hand
    const drop = this.dropLit(m), drill = this.isDrillMode(m);
    const ok = (drop || drill) ? this.jobs.tap(m, w) : m.goTo ? m.goTo(w) : m.command(w);
    if (ok && !drop) this.dropLater(m);   // a move: the patches it had waiting are forgotten
    if (ok) { this.audio.tock(); this.hooks.wake(); }   // (row 92) heard at once, with the target ring (marker.js) on the spot
    if (ok) logOrder(m, drop ? 'unload spot here' : drill ? 'drill well here' : m.kind === 'crane' ? 'swing over here' : 'drive here');
    return ok;
  }
  // the Drop spot flag is lit on its ring (jobring.js): the next tap plants the team's unload flag there, near or far
  dropLit(m) { return !!(m && this.jobs && this.jobs.job && this.jobs.job(m) === 'drop'); }
  // a machine that can only work some ground (the feller buncher: trees and logs; the rock breaker: rock) judges each
  // painted cell as the brush goes over it (region.js judge, paint.js shows the cells it can't work in grey)
  judgeFor(m) {
    if (!m || typeof m.canWorkAt !== 'function' || this.dropLit(m) || this.isMoveMode(m) || this.isDrillMode(m)) return null;
    const job = this.jobs && this.jobs.job ? this.jobs.job(m) : undefined;   // the job lit on its ring (feller: Cut or Stack)
    return (x, z) => m.canWorkAt(x, z, job);
  }
  // no, not there: a soft low knock and a little shake of the machine (it has nothing to work in that patch)
  nope(m) {
    if (this.audio && this.audio.bonk) this.audio.bonk(0.35, 0.55);
    if (m) m.shake = Math.max(m.shake || 0, 0.35);
    this.hooks.wake();
  }
  areaOrder(m, reg) {
    if (this.driver.m === m) this.driver.release();   // (row 107)
    if (this.jobs) return this.jobs.area(m, reg);
    if (!m.workArea(reg)) return false;
    if (m.area !== reg) this.marker.paint.forget(reg);   // joined an area it is already working: that one shows it
    return true;
  }

  // ---------- the preserve's stacked orders ----------
  // the painted work a machine has now: the patch it is working (with orders still on it), or the one it drives to
  areaWork(m) {
    if (m.pendingArea && !m.pendingArea.finished) return m.pendingArea;
    const a = m.area;
    if (!a || a.finished) return null;
    if ((m.target && m.target.area) || (m.job && m.job.area === a) || (m.orders && m.orders.some((o) => o.area))) return a;
    return null;
  }
  // a far patch for a machine that already has painted work: it waits its turn (shown painted all the while), and
  // starts once that work is done (update). True: queued. Only on the preserve (the sandbox never sends a machine away).
  queueArea(m, reg, go) {
    if (!this.hooks.areaTrip || !m || !m.root || m.kind === 'crane' || !reg || !reg.count) return false;
    const after = this.areaWork(m), q = this.later.get(m);
    if (!after && !(q && q.length)) return false;
    const I = reg.info(), p = m.root.position;
    const rad = Math.max(I.amax - I.amin, I.bmax - I.bmin) / 2;
    if (!(q && q.length) && this.sand.inside(I.cx, I.cz, 3) && Math.hypot(I.cx - p.x, I.cz - p.z) - rad < LATER_NEAR) return false;
    const P = this.marker && this.marker.paint;
    if (P) P.loose.add(reg);   // stays on show, at full strength, while it waits
    (q || this.later.set(m, []).get(m)).push({ reg, go, t0: performance.now(), snap: null });
    playlog.event('order-later', { m: m.kind, waiting: this.later.get(m).length });
    return true;
  }
  // forget the patches a machine had waiting (a new move, a tapped tree or rock, the stop sign): their paint fades
  dropLater(m) {
    const q = this.later.get(m);
    if (!q) return;
    this.later.delete(m);
    const P = this.marker && this.marker.paint;
    for (const e of q) { if (P) { P.loose.delete(e.reg); P.drop(e.reg); } else e.reg.finishAll(); }
  }
  // each frame: a machine whose painted work is done starts the next patch it had waiting. Work that stopped
  // part done (the stop sign, a reset, a trip that never got there) takes the waiting patches with it.
  updateLater() {
    if (!this.later.size) return false;
    const P = this.marker && this.marker.paint;
    for (const [m, q] of this.later) {
      const e = q[0];
      if (!e || m.parked || m.parkWanted || m.state === 'asleep' || m.state === 'sleeping' || e.reg.finished || (m.stoppedAt || 0) > e.t0) { this.dropLater(m); continue; }
      // the work it has now (and its orders on painted cells), frame by frame, so work that was called off can be told
      // from work that was finished: called off (the stop sign, a reset) takes the waiting patches with it
      const w = this.areaWork(m), n = m.orders ? m.orders.reduce((k, o) => k + (o.area ? 1 : 0), 0) : 0, was = e.snap;
      e.snap = { w, n, pend: m.pendingArea || null };
      if (was && was.n >= 2 && n === 0) { this.dropLater(m); continue; }   // every order on its patch gone at once
      if (w) continue;
      if (was && was.w && was.n >= 1) { this.dropLater(m); continue; }   // its work and the order it was on, gone
      if (was && was.pend && was.pend.finished && was.pend !== m.area) { this.dropLater(m); continue; }   // never got there
      if ((m.steps && m.steps.length) || m.state !== 'ready') continue;
      q.shift();
      if (!q.length) this.later.delete(m); else q[0].snap = null;
      if (P) P.loose.delete(e.reg);
      const far = !!this.hooks.areaTrip(m, e.reg, e.go);
      if (!far && !e.go()) { if (P) P.drop(e.reg); else e.reg.finishAll(); }
      this.hooks.wake();
    }
    return true;
  }

  // mouse only: the hard-hat pick icon over a machine, the tool's own picture everywhere else, and a ring showing the tool size
  // With a machine picked that only works some ground (canWorkAt: the feller buncher, the rock breaker), the ring
  // shows the brush under the mouse, green where it can work and red where it can't (workHint, main.js draws it), and
  // the cursor turns to a "no" sign over ground it can't work.
  hoverAt(e) {
    if (e.pointerType !== 'mouse') return;
    const over = !this.asleep && this.machineAt(e.clientX, e.clientY);
    this.hoverMachine=over;
    const w = over || this.asleep ? null : this.worldAt(e.clientX, e.clientY);
    const m = this.machine, judge = !over && w && this.onMap(w) && this.judgeFor(m);
    this.hover = w && (this.sand.inside(w.x, w.z) || judge) ? w : null;
    this.workHint = judge ? !!judge(w.x, w.z) : null;   // null: no hint (a hand tool, or a machine that works anywhere)
    this.craneHint = !over && w && m && !this.isMoveMode(m) && typeof m.hookHint === 'function' ? m.hookHint(w.x, w.z) : null;
    this.updateCursor(over);
    if (this.hover && this.carry > 0 && this.ptrs.size === 0) this.carryAt = this.hover.clone();
    // the hand's catch follows the mouse (on the preserve's whole map, not only the sim window)
    if (this.held && this.ptrs.size === 0 && this.handDown < 0 && w && this.onMap(w)) { this.handAt = { x: w.x, z: w.z }; this.hooks.wake(); }
    // the depth or height picture by the pointer, while a machine that digs or builds is picked
    const kind = !over && w && this.onMap(w) ? this.levelKind(m) : null;
    if (kind) this.gauge.show(kind, this.levelOf(m, kind), e.clientX, e.clientY); else this.gauge.hide();
  }

  // ---------- events ----------
  down(e) {
    e.preventDefault();
    if (this.hooks.panelOpen()) return;
    this.hooks.touched();
    const r = this.canvas.getBoundingClientRect();
    if (e.pointerType === 'touch' && (e.width > PALM_PX || e.height > PALM_PX)) return this.dropped('palm', e);   // a palm resting on the glass
    if (e.pointerType === 'touch' && e.clientY > r.bottom - EDGE_PX) return this.dropped('edge', e);              // iPad home-bar area
    // the grown-up corner combo: once it has started, its taps do nothing else
    if (this.ptrs.size === 0 && this.cornerCombo(e.clientX - r.left, e.clientY - r.top, r.width, r.height)) return;
    try { this.canvas.setPointerCapture(e.pointerId); } catch (err) { /* fine */ }
    const p = { id: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t0: performance.now(), moved: false,
      machine: null, mode: null, last: null, cur: null, scooped: false, hadLoad: this.carry > 0, hand: null };
    this.ptrs.set(e.pointerId, p);
    // a second finger: pinch to zoom and drag to look around. Whatever the first finger was doing stops.
    if (this.ptrs.size === 2) {
      const [a, b] = [...this.ptrs.values()];
      for (const q of [a, b]) {
        if (q.mode === 'machine') { this.marker.cancel(); if (this.marker.clearMovePreview) this.marker.clearMovePreview(); }
        if (q.mode === 'road') this.roadEnd(true);
        q.mode = 'pan2';
      }
      this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
      this.checkCornerHold();
      return;
    }
    if (this.ptrs.size > 2) return this.dropped('many-fingers', e);
    // the mouse's right or middle button looks around (right click on another machine teams; on empty ground/self deselects)
    if (e.pointerType === 'mouse' && (e.button === 1 || e.button === 2)) {
      p.mode = 'pan'; p.rightUp = e.button === 2;
      if (e.button === 2 && this.machine && !this.asleep) {
        const hitM = this.machineAt(p.x, p.y);
        p.assistTo = hitM && hitM !== this.machine ? hitM : null;
      }
      return;
    }
    if (this.asleep) return this.dropped('asleep', e);
    if (this.hooks.place && this.hooks.place.placing) { p.mode = 'place'; p.grab = this.hooks.place.grab(p.x, p.y); return; }   // a quick-build plan waiting to be placed (buildjob.js)
    if (this.panMap) { p.mode = 'pan'; return; }
    // Two fingertips rarely land on exactly the same frame. Delay ground
    // edits until an actual tap, a drag or a short stationary hold.
    if (e.pointerType === 'touch' && this.tool) {
      p.mode = 'pending';
      this.hooks.wake();
      return;
    }
    this.beginAction(p);
  }
  beginAction(p) {
    p.mode = null;
    p.machine = this.machineAt(p.x, p.y);
    // A short reverse can deliberately target ground under this rig.
    if(this.machine?.backArmed && p.machine===this.machine)p.machine=null;
    if (p.machine) return;
    const w = this.worldAt(p.x, p.y);
    p.cur = w && this.sand.inside(w.x, w.z, 0.05) ? w : null;
    if (this.machine) {
      p.mode = 'machine';
      if (this.isMoveMode(this.machine)) {
        p.moveOrigin = w && this.onMap(w) ? w.clone() : null;
        p.moveFace = undefined;
        if (p.moveOrigin && this.marker && this.marker.setMovePreview) {
          this.marker.setMovePreview(p.moveOrigin, undefined);
          this.hooks.wake();
        }
      }
      return;
    }
    p.mode = this.tool;
    if (p.mode === 'push') { if (w) this.reach(w); this.handPress(p, w && this.onMap(w) ? w : null); this.checkCornerHold(); return; }
    if (p.mode === 'road') { this.roadBegin(w); this.checkCornerHold(); return; }
    const sandTool = p.mode === 'shovel' || p.mode === 'bucket' || p.mode === 'water';
    if (sandTool && w && this.onMap(w)) p.cur = this.reach(w) ? w : null;   // the preserve slides its window over now, or says wait
    if (!p.cur) {
      if (sandTool && w && this.onMap(w)) this.waitFor(p, w);
      else if (sandTool && w && this.preserveApi()) this.drop('off-map', p.mode, w);
      return;
    }
    this.toolStart(p);
    this.checkCornerHold();
  }
  toolStart(p) {
    p.last = p.cur.clone();
    if(p.mode==='shovel'){
      p.transfer=this.carry>0 || inBank(p.cur.x,p.cur.z);
      if(this.carry>0)this.dump(p.cur);
      else if(p.transfer)this.scoop(p.cur);
      else {this.digRemove(p.cur,.65);this.chunk(.06);p.dug=true;}
    }
    if (p.mode === 'water') this.pourWater(p.cur, 0.05, true);
  }

  // ---- row 65: presses that wait for the ground, and the log of dropped input ----
  // the preserve's window API (Lane W, preserve.js): reach(x, z) slides the sim window over that ground now if it can
  // (true: act now), ready(x, z) says when a waiting touch can go, why(x, z) gives null, 'off-map' or 'window-loading'.
  // The sandbox has none: there the sand box itself is the check.
  preserveApi() { const P = globalThis.excavate && globalThis.excavate.preserve; return P && typeof P.reach === 'function' ? P : null; }
  reach(w) {
    const P = this.preserveApi();
    if (P) return !!P.reach(w.x, w.z) && this.sand.inside(w.x, w.z, 0.05);
    return this.groundReady(w);
  }
  // is the sim's ground under world point w here to dig, pour and water?
  groundReady(w) {
    const P = this.preserveApi(), s = this.sand;
    if (P && typeof P.ready === 'function') return !!P.ready(w.x, w.z) && s.inside(w.x, w.z, 0.05);
    return s.inside(w.x, w.z, 0.05) && !(s.far && s.far.busy);
  }
  waitFor(p, w) {
    p.wait = { w: w.clone(), t: performance.now() };
    this.waits.push(p);
    this.checkCornerHold();
  }
  // each frame: a waiting press whose ground has come starts now (and its lift, if the finger is already up, follows);
  // one that waited WAIT_MS is dropped and logged
  updateWaits() {
    if (!this.waits.length) return false;
    const now = performance.now();
    for (let k = this.waits.length - 1; k >= 0; k--) {
      const p = this.waits[k], W = p.wait;
      if (!p.wait) { this.waits.splice(k, 1); continue; }
      const live = this.ptrs.get(p.id) === p;
      if (!live && !p.lifted) { this.waits.splice(k, 1); p.wait = null; continue; }   // cancelled
      if (this.asleep || (live && (p.mode === 'pan2' || this.ptrs.size > 1))) { this.waits.splice(k, 1); p.wait = null; continue; }
      if (!W.signed && now - W.t > 150) { W.signed = true; if (this.audio.tock) this.audio.tock(); }   // a soft tock: the touch was taken
      if (this.groundReady(W.w)) {
        this.waits.splice(k, 1); p.wait = null;
        W.w.y = this.sand.heightAt(W.w.x, W.w.z);
        p.cur = W.w;
        p.t0 = now - (p.lifted ? 0 : Math.min(now - p.t0, 60));   // the bucket's hold-to-pour counts from now
        this.toolStart(p);
        if (p.lifted) this.toolUp(p, p.liftQuick);
        this.hooks.wake();
      } else if (now - W.t > WAIT_MS) {
        this.waits.splice(k, 1); p.wait = null;
        const P = this.preserveApi(), why = P && P.why ? P.why(W.w.x, W.w.z) : null;
        this.drop(why || 'window-loading', p.mode, W.w);
      }
    }
    return true;
  }
  dropped(reason, e) { this.drop(reason, this.machine ? 'machine' : this.tool, e && this.worldAt(e.clientX, e.clientY)); }
  drop(reason, tool, w) {
    const now = performance.now();
    if (now - (this.dropT[reason] || -1e9) < DROP_GAP) return;
    this.dropT[reason] = now;
    playlog.warn('input-dropped', { reason, tool: tool || 'none', x: w ? +w.x.toFixed(1) : undefined, z: w ? +w.z.toFixed(1) : undefined });
  }

  move(e) {
    this.hoverAt(e);
    const p = this.ptrs.get(e.pointerId);
    if (!p) return;
    e.preventDefault();
    if (p.mode === 'pending') {
      if (Math.hypot(e.clientX-p.x0,e.clientY-p.y0) <= TAP_PX) return;
      this.beginAction(p);
    }
    const px = p.x, py = p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (!p.moved && Math.hypot(p.x - p.x0, p.y - p.y0) > TAP_PX) { p.moved = true; this.checkCornerHold(); }
    if (p.mode === 'pan2') {
      if (this.pinch && !this.holdTimer && this.ptrs.size === 2) {
        const [a, b] = [...this.ptrs.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        if (d > 20 && Math.abs(d / this.pinch.d - 1) > 0.02) { this.hooks.zoomBy(this.pinch.d / d); this.pinch.d = d; }
        this.hooks.panBy(mx - this.pinch.mx, my - this.pinch.my);
        this.pinch.mx = mx; this.pinch.my = my;
      }
      return;
    }
    if (p.mode === 'pan') { this.hooks.panBy(p.x - px, p.y - py); return; }
    if (p.mode === 'place') { if (p.grab) this.hooks.place.dragTo(p.x, p.y); else if (p.moved && this.ptrs.size === 1) this.hooks.panBy(p.x - px, p.y - py); this.hooks.wake(); return; }
    const moveDrag = p.mode === 'machine' && this.isMoveMode(this.machine);
    if ((!p.moved && !moveDrag) || p.machine || this.asleep || this.ptrs.size > 1 || !p.mode) return;
    if (p.mode === 'road') { this.roadMove(this.worldAt(p.x, p.y)); return; }
    if (p.mode === 'push') { if (this.preserveApi()) { const q = this.worldAt(p.x, p.y); if (q && this.onMap(q)) this.reach(q); } this.handMove(p); return; }
    const w = this.worldAt(p.x, p.y);
    const inWin = !!w && (this.sand.inside(w.x, w.z, 0.05) || (p.mode !== 'machine' && this.preserveApi() && this.onMap(w) && this.reach(w)));
    if (p.wait) { if (!inWin || !this.groundReady(w)) return; p.wait.w.copy(w); this.updateWaits(); return; }
    p.cur = inWin ? w : null;
    // a machine's paint may go anywhere on the ground (the preserve: beyond the sim window too, see onMap)
    if (!inWin && !(p.mode === 'machine' && this.onMap(w))) return;
    if (p.mode === 'machine') {
      if (moveDrag) {
        if (p.moveOrigin && w) {
          const dist = Math.hypot(w.x - p.moveOrigin.x, w.z - p.moveOrigin.z);
          p.moveFace = dist >= 0.35 ? Math.atan2(w.x - p.moveOrigin.x, w.z - p.moveOrigin.z) : undefined;
          if (this.marker && this.marker.setMovePreview) this.marker.setMovePreview(p.moveOrigin, p.moveFace);
          this.hooks.wake();
        }
        return;
      }
      if (this.isDrillMode(this.machine)) return;
      // the tower crane paints nothing: a drag is its job where the finger lifts (machineUp)
      if (this.machine && (this.machine.kind === 'crane'||this.machine.kind==='mobilecrane')) return;
      // paint the work patch: a fat stroke of orange marking paint, about as wide as the machine works
      const P = this.marker.paint;
      if (!P.painting) {
        const w0 = this.worldAt(p.x0, p.y0);
        this.paintBegin(this.onMap(w0) ? w0 : w);
      }
      p.paintW = w;
      if (P.to(w)) this.fingerLevel = Math.min(1, this.fingerLevel + 0.15);
      return;
    }
    if (!p.last) { p.last = w.clone(); return; }
    const d = Math.hypot(w.x - p.last.x, w.z - p.last.z);
    if (d < this.sand.dx * 0.8) return;
    if (p.mode === 'shovel') {if(!p.transfer)this.shovelDrag(p,w,d);else if(this.carry>0)this.carryAt=w.clone();}
    else if (p.mode === 'bucket') {
      // Resample coalesced pointer events, dividing the same volume along the path.
      const steps=Math.min(48,Math.ceil(d/Math.max(.12,this.brushR*.52)));
      for(let i=1;i<=steps;i++)this.bucketDrag(p.last.clone().lerp(w,i/steps),d/steps);
    }
    else if (p.mode === 'water') this.pourWater(w, d * 0.35, false);
    p.last = w.clone();
  }

  up(e) {
    const p = this.ptrs.get(e.pointerId);
    this.ptrs.delete(e.pointerId);
    this.clearHold();
    if (!p) return;
    e.preventDefault();
    if (this.ptrs.size < 2) this.pinch = null;
    if (p.mode === 'pan' || p.mode === 'pan2') {
      if (p.assistTo && !p.moved) this.assistPick(p.assistTo);   // (crew hook: assistPick)
      // (row 93) a right click on empty ground (or self) with a machine picked puts it down (a right drag still looks around)
      else if (p.rightUp && !p.moved && !p.assistTo && this.machine) this.hooks.select(null);
      return;
    }
    if (p.mode === 'pending' && !this.asleep) this.beginAction(p);
    const quick = performance.now() - p.t0 < TAP_MS && !p.moved;
    if (p.mode === 'place') { this.hooks.place.letGo(p.x, p.y, !p.moved); this.hooks.wake(); this.updateCursor(null); return; }
    if (this.asleep) { if (quick && this.ptrs.size === 0) this.sleepyTap(); return; }
    if(this.fleet?.environment?.pick && !p.moved && this.fleet.environment.tap(p.cur||this.worldAt(p.x,p.y))){
      this.hooks.wake();return;
    }
    const crane=this.machine;
    if(crane && crane.rigLock===crane)return;
    if(crane && (crane.vehicleLift || !this.isMoveMode(crane)) && !p.moved && (p.machine || p.mode==='machine') &&
        this.fleet.lifts?.choose(crane,p.machine,p.cur)){
      this.hooks.wake();return;
    }
    if(crane?.vehicleLift && p.mode==='machine')return;
    if (p.machine) { if (!p.moved && !(performance.now() - p.t0 >= ASSIST_MS && this.assistPick(p.machine))) this.tapMachine(p.machine); return; }   // (crew hook: a long press assists)
    if (p.mode === 'push') { this.handUp(p, quick); return; }
    if (p.mode === 'road') { this.roadEnd(); return; }
    if (p.wait) { p.lifted = true; p.liftQuick = quick; return; }   // row 65: its ground hasn't come yet (updateWaits)
    this.toolUp(p, quick);
  }
  toolUp(p, quick) {
    // toys hop, crabs hide, the gull flies off and the worker waves when tapped
    // (not with the crane picked: then a tap on a toy, rock or stick is for the hook)
    const craneTap = p.mode === 'machine' && this.machine && (this.machine.kind === 'crane'||this.machine.kind==='mobilecrane');
    // (row 40) nor on a rock or a log the picked rock breaker or feller is about to work (workTap)
    const workPick = quick && p.cur && p.mode === 'machine' && !this.isMoveMode(this.machine) && !this.isDrillMode(this.machine) && !!this.pickWork(this.machine, p.cur, p.x, p.y);
    // During Bill's bucket exercise the glove targets soil. A wandering
    // helper or a stick under the fingertip must not consume that action.
    if (this.lesson && quick && p.cur && p.mode==='bucket') {
      this.tower(p.cur);
      return;
    }
    const poked = quick && p.cur && this.hooks.poke && !craneTap && !workPick ? this.hooks.poke(p.cur,p.mode) : false;
    if (p.mode === 'machine') { this.machineUp(p, quick); return; }
    if (p.mode === 'shovel') {
      if (quick && !p.cur) this.tapScenery(p.x, p.y);
      return;
    }
    if (p.mode === 'bucket' && quick && p.cur) {
      if (poked || this.tapHose(p.x, p.y)) return;
      // on wet sand the bucket turns out a sandcastle; dry sand just slumps into a heap
      if (this.bucketMat===KIND.sand && this.hooks.stamp && this.hooks.stamp(p.cur, this.brushR)) { this.hooks.wake(); return; }
      this.tower(p.cur); return;
    }
    if (quick && !p.cur) this.tapScenery(p.x, p.y);
  }

  cancel(e) {
    const p = this.ptrs.get(e.pointerId);
    if (p && p.mode === 'machine') { this.marker.cancel(); if (this.marker.clearMovePreview) this.marker.clearMovePreview(); }
    if (p && p.hand) this.letGo();
    this.ptrs.delete(e.pointerId); this.clearHold();
    if (this.ptrs.size < 2) this.pinch = null;
  }

  sleepyTap() {
    const now = performance.now();
    if (now - this.lastSleepy > 700) { this.lastSleepy = now; this.audio.sleepy(); }
  }

  // ---- crew hook (teamup.js assist) ----
  // left click picks a machine; with one picked, a right click (or a long press, on touch) on another machine teams it
  // up to help the picked one on its job: a dump truck carries a digger's sand, a digger fills a truck, two dozers share
  // a patch... (teamup.js). A pair that can't help each other gets the soft "no". False: nothing picked to help.
  assistPick(o) {
    const m = this.machine;
    if (!m || !o || o === m || this.asleep) return false;
    if (assist(m, o)) { this.audio.tock(); this.hooks.wake(); } else this.nope(o);
    return true;
  }
  tapMachine(m) {
    if (this.sel !== m) {
      const awake = m.isAwake();
      this.hooks.select(m);
      if (awake && m.honk) m.honk();   // picking a machine that is already running gets a little toot
    } else m.tapOnMachine();
    this.hooks.wake();
  }

  tapHose(px, py) {
    if (!this.hose) return false;
    for (const p of this.hose.hitPoints()) {
      const [sx, sy] = this.screenOf(p);
      if (Math.hypot(sx - px, sy - py) < 42) {
        this.hose.tap();
        this.hooks.wake();
        return true;
      }
    }
    return false;
  }

  tapScenery(px, py) {
    if (this.tapHose(px, py)) return;
    const w = this.worldAt(px, py);
    if (!w) return;
    const cone = this.scenery.coneAt && this.scenery.coneAt(w, 0.7);
    if (cone) { cone.wob = 1; this.audio.tock(); this.hooks.wake(); }
  }

  // ---------- machines ----------
  // paint brush radius: about the machine's working width, a bit fatter when zoomed far out so a finger still covers ground
  paintR() {
    // the brush slider scales it too: the middle of the slider is the machine's own width
    const m = this.machine, base = ((m && PAINT_R[m.kind]) || 1.1) * Math.max(0.55, Math.min(1.9, this.brushR / 0.8));
    const ppu = this.hooks.pixelsPerUnit ? this.hooks.pixelsPerUnit() : 0;
    return ppu > 0 ? Math.max(base, Math.min(base * 2.2, 26 / ppu)) : base;
  }
  // a machine's stroke starts: the paint, and the airbrush on it (row 89), from the wheel's level (row 35) up
  paintBegin(w) {
    const P = this.marker.paint, m = this.machine;
    P.begin(w, this.paintR(), this.judgeFor(m));
    const kind = this.levelKind(m);
    if (kind && P.stroke) this.air.start(P.stroke.region, this.levelOf(m, kind), LEVELS); else this.air.stop();
    this.audio.tock();
  }
  // (row 107) Space with a machine picked: it works the patch just ahead of it, the same as a short brush stroke there
  // (a dig, a push, a pass, a pour, whatever its job is). That job takes over from the arrows; pressing an arrow again
  // drives it by hand and its job waits, as with any other order. False: nothing to work there.
  workAhead(m) {
    const P = this.marker && this.marker.paint;
    if (!P || P.painting || !m || !m.root) return false;
    const fx = Math.sin(m.heading), fz = Math.cos(m.heading), p = m.root.position, r = this.paintR();
    const a = (m.radius || 2) + r * 0.7, len = Math.max(1.6, r * 1.5);
    const at = (d) => { const x = p.x + fx * d, z = p.z + fz * d; return new THREE.Vector3(x, this.sand.heightAt(x, z), z); };
    const w0 = at(a);
    if (!this.onMap(w0)) return false;
    this.paintBegin(w0);
    for (let d = 0.25; d <= len + 1e-6; d += 0.25) { const w = at(a + d); if (!this.onMap(w)) break; P.to(w); }
    this.machineUp({ x: 0, y: 0 }, false);   // handed over exactly as a finger's stroke is (and logged the same way)
    return true;
  }
  // (row 89) while a machine's stroke is being painted, the spot under the finger soaks up levels; holding still on the
  // sand a little past a tap starts a stroke there with nothing drawn yet. True while it works.
  updateAir(dt) {
    if (this.ptrs.size !== 1 || this.asleep) return false;
    const p = this.ptrs.values().next().value, m = this.machine, P = this.marker && this.marker.paint;
    if (!P || p.mode !== 'machine' || !m || m.kind === 'crane' || !this.levelKind(m)) return false;
    if (!P.painting && !p.moved && p.cur && performance.now() - p.t0 > HOLD_START_MS) {
      const w = this.worldAt(p.x, p.y);
      if (!w || !this.onMap(w)) return false;
      this.paintBegin(w); p.paintW = w;
    }
    if (!P.painting || !p.paintW || !P.stroke || P.stroke.region !== this.air.reg) return false;
    if (this.air.soak(p.paintW.x, p.paintW.z, P.stroke.r, dt) && this.audio.ready && this.audio.bonk) this.audio.bonk(0.05, 1.5);
    return true;
  }
  machineUp(p, quick) {
    const m = this.machine;
    if(m?.kind==='mobilecrane'){
      if(m.lifting){m.note('Hoist in motion · wait for the hook');return;}
      if(m.held||!this.isMoveMode(m)){
        const w=p.cur||this.worldAt(p.x,p.y);
        if(w&&this.onMap(w)&&m.command(w)){this.audio.tock();this.hooks.commanded(m);}
        return;
      }
    }
    if (!m) return;
    if (p.moveOrigin !== undefined && this.marker && this.marker.clearMovePreview) this.marker.clearMovePreview();
    if (this.isMoveMode(m)) {
      if (!p.moved && quick && this.tapHose(p.x, p.y)) return;
      const targetW = p.moveOrigin || p.cur || this.worldAt(p.x, p.y);
      if (!targetW || !this.onMap(targetW)) { if (quick) this.tapScenery(p.x, p.y); return; }
      if(m.backArmed){
        const tail=m.trailer.point(m.trailer.tail);
        if(Math.hypot(targetW.x-tail.x,targetW.z-tail.z)>32){
          m.backArmed=false;m.backMessage='Drive closer · Choose within 32 m of the tail';this.hooks.wake();return;
        }
        m.backArmed=false;
        if(this.driver.m===m)this.driver.release();
        if(m.goTo(targetW,{backIn:true,face:p.moveFace})){
          this.dropLater(m);this.particles.tapPuff(targetW);
          this.audio.tock();this.hooks.commanded(m);this.hooks.wake();logOrder(m,'back trailer here');
        }
        return;
      }
      const face = Number.isFinite(p.moveFace) ? p.moveFace : undefined;
      const goTarget = face !== undefined ? Object.assign(targetW.clone(), { face }) : targetW;
      const opts = face !== undefined ? { face } : undefined;
      if (this.driver.m === m) this.driver.release();

      this.particles.tapPuff(goTarget);
      if (this.hooks.trip && this.hooks.trip(m, goTarget, opts)) {
        this.dropLater(m); this.audio.tock(); this.hooks.commanded(m); logOrder(m, 'long drive there'); return;
      }
      const ok = m.goTo ? m.goTo(goTarget, opts) : m.command(goTarget);
      if (ok) {
        this.dropLater(m);
        this.audio.tock();
        this.hooks.commanded(m);
        this.hooks.wake();
        logOrder(m, m.kind === 'crane' ? 'swing over here' : 'drive here');
      }
      return;
    }
    if (this.isDrillMode(m)) {
      if (!p.moved && quick && this.tapHose(p.x, p.y)) return;
      const w = p.cur || this.worldAt(p.x, p.y);
      if (!w || !this.onMap(w)) { if (quick) this.tapScenery(p.x, p.y); return; }
      if (this.driver.m === m) this.driver.release();
      this.particles.tapPuff(w);
      if (this.hooks.trip && this.hooks.trip(m, w, {drill:true})) {
        this.dropLater(m); this.audio.tock(); this.hooks.commanded(m);
        if (this.jobs && this.jobs.drilled) this.jobs.drilled(m, true);
        logOrder(m, 'drill well here');
        return;
      }
      const ok = this.jobs.tap(m, w);
      if (ok) {
        this.dropLater(m);
        this.hooks.commanded(m);
        this.hooks.wake();
        logOrder(m, 'drill well here');
      }
      return;
    }
    const P = this.marker.paint;
    const s = P.painting ? P.end() : null;
    const dwelt = this.air.dwelt; this.air.stop();
    if (s) {
      // a real stroke: the painted patch is handed to the machine, which works exactly those cells
      // (areaOrder keeps the paint on show while it is worked, or lets it fade). A still hold long enough to build a
      // level counts too (row 89).
      if (s.len >= Math.max(0.9, s.r * 1.1) || dwelt >= AIR_STEP) {
        // only the cells it can work are kept (the grey ones fade); none at all: no job, the paint fades
        if (s.region.judge) {
          const no = s.region.splitBad();
          if (no) P.drop(no);
          if (!s.region.count) { this.nope(m); return; }
        }
        this.stampLevel(m, s.region);   // how deep it digs or how high it builds (the mouse wheel)
        const again = this.againLevel(m, s.region);   // (row 41) brushed again over an order: a level more there
        // the preserve: paint far from the machine (or beyond the window) sends it driving there first, and the
        // painted patch becomes its job when it arrives
        const go = () => {
          const old = again ? m.orders.slice() : null, ok = this.areaOrder(m, s.region);
          if (ok && again) this.markLevels(m, s.region, again, old);
          return ok;
        };
        const later = !this.dropLit(m) && this.queueArea(m, s.region, go);
        const far = later || !!(!this.dropLit(m) && this.hooks.areaTrip && this.hooks.areaTrip(m, s.region, go));
        if (far || go()) { this.audio.tock(); this.hooks.commanded(m); this.logArea(m, s.region, far); return; }
        P.drop(s.region);
        this.nope(m);   // a patch it could not take: no job, and no drive either
        return;
      }
      P.drop(s.region);
      // a tiny stroke (a wobbly tap): a move to where the finger lifted
      const e = s.pts[s.pts.length - 1], w = new THREE.Vector3(e.x, this.sand.heightAt(e.x, e.z), e.z);
      if (this.workTap(m, w, p.x, p.y)) return;   // (row 40) on a tree or a rock: work it
      this.particles.tapPuff(w);
      if (this.tapOrder(m, w)) this.hooks.commanded(m);
      return;
    }
    // the tower crane paints nothing: its brush stroke is a drag, and the drag is its job where the finger lifts
    // (hook what lies there, or set down what it holds); a plain tap only swings the hook over
    if (m.kind === 'crane' && p.moved && p.cur) {
      this.particles.tapPuff(p.cur);
      if (m.command(p.cur)) { this.audio.tock(); this.hooks.commanded(m); logOrder(m, 'hook or set down here'); }
      return;
    }
    if (!p.moved && quick && this.tapHose(p.x, p.y)) return;
    if (!p.cur) {
      // the Nature Preserve: a tap beyond the sim window (or on the whole map) sends the machine on a long drive there
      if ((!p.moved || quick) && this.hooks.trip && !this.dropLit(m)) {
        const w = this.worldAt(p.x, p.y);
        if (w && this.onMap(w) && this.workTap(m, w, p.x, p.y)) return;   // (row 40) a tree or a rock out there
        if (w && this.hooks.trip(m, w)) { this.dropLater(m); this.particles.tapPuff(w); this.audio.tock(); this.hooks.commanded(m); logOrder(m, 'long drive there'); return; }
      }
      if (quick) this.tapScenery(p.x, p.y);
      return;
    }
    if (this.workTap(m, p.cur, p.x, p.y)) return;   // (row 40) a tap on a tree or a rock: the machine works it
    this.particles.tapPuff(p.cur);
    if (this.hooks.trip && !this.dropLit(m) && this.hooks.trip(m, p.cur)) { this.dropLater(m); this.audio.tock(); this.hooks.commanded(m); logOrder(m, 'long drive there'); return; }   // far from it: a long drive
    if (this.tapOrder(m, p.cur)) this.hooks.commanded(m);
  }

  // ---------- hand tools ----------
  get dx2() { return this.sand.dx * this.sand.dx; }
  capacity() { return Math.PI * this.brushR * this.brushR * 0.45 / this.dx2; }

  scoop(w) {
    const r = this.brushR, mo = { v: 0 };
    const room = this.capacity() - this.carry;
    if (room <= 0) return 0;
    const ground = this.sand.heightAt(w.x, w.z);
    const parts=new Float64Array(GROUND.length);
    const got = this.sand.cutBelow(w.x, w.z, r, Math.max(0, ground - r * 0.45), room, mo, {parts});
    if (got > 0) {
      for(const [k,vol] of parts.entries()){
        if(vol<=0)continue;
        const fly=vol*.045*GROUND[k].delivery.ballistic*(1-mo.v*.75),keep=vol-fly;
        this.carryMoist=(this.carryMoist*this.carry+mo.v*keep)/(this.carry+keep);
        this.carryKind(k,keep,mo.v);
        this.carry+=keep;
        this.handHeap.sync(this.carry/this.capacity(),mo.v,k);
        if(fly>0)this.particles.spill({x:w.x,y:ground+.06,z:w.z},fly,mo.v,Math.ceil(6*vol/got),.46+r*.27,.72,0,0,k);
      }
      this.carryAt=w.clone();
      if(mo.v<.18 && GROUND[mo.mat].delivery.cutCloud>.02)this.particles.dust({x:w.x,y:ground,z:w.z},1);
      this.scrapeLevel = 1;
      this.chunk(0.07);
    } else this.particles.tapPuff(w);
    this.hooks.wake();
    return got;
  }

  digRemove(w, scale = 1) {
    const r = this.brushR, mo = { v: 0 };
    const ground = this.sand.heightAt(w.x, w.z);
    const depthStep = Math.min(r * 0.35, 0.22 * Math.max(0.25, Math.min(1.2, scale)));
    const vol = Math.PI * r * r * depthStep * 0.95 / this.dx2;
    const got = this.sand.cutBelow(w.x, w.z, r, Math.max(0, ground - depthStep), vol, mo, { steep: true, bevel: 0.32 });
    if (got > 0) {
      const {cutCloud}=GROUND[mo.mat].delivery;
      if (mo.v < .2 && Math.random() < Math.min(.25,cutCloud*scale*3)) this.particles.dust({ x: w.x, y: ground, z: w.z }, 1);
      this.scrapeLevel = 1;
    }
    this.hooks.wake();
    return got;
  }

  shovelDrag(p, w, d = 0.25) {
    if(this.digRemove(w, Math.min(0.65, Math.max(0.18, d * 0.45)))>0)this.lesson?.('dig',w);
    p.dug = true;
    p.cur = w;
    this.updateCursor(null);
    this.hooks.wake();
  }

  dump(w) {
    if (this.carry <= 0) return;
    const r = this.brushR;
    const g = this.sand.heightAt(w.x, w.z);
    // most lands at once; the rest pours down as a stream of grains that piles on top
    for(const [k,vol] of this.carryK.entries()){
      if(vol<=0)continue;
      const fall=vol*GROUND[k].delivery.ballistic*.48;
      this.sand.addMound(w.x,w.z,r*.95,vol-fall,this.carryWater[k]/vol,k);
      if(fall>0)this.particles.drop({x:w.x,y:g+.58,z:w.z},fall,this.carryMoist,Math.ceil((14+r*7)*vol/this.carry),r*.82,k);
      this.particles.pour({x:w.x,y:g+.5,z:w.z},g,Math.ceil(6*vol/this.carry),this.carryWater[k]/vol,k);
    }
    this.handHeap.sync(0,0,0);
    this.carry = 0; this.carryAt = null; this.carryK.fill(0);
    this.pourLevel = 1;
    this.chunk(0.1);
    this.hooks.wake();
  }

  // ---------- (row 40) a tap on a tree or a rock ----------
  // With a machine picked that works things (tapTargets: the feller buncher's trees and logs, the rock breaker's rocks),
  // a tap on one of them (on screen: from its foot to its top, so a tap on a tree's crown counts) lights it up for a
  // moment (paint.js glow, when it has one) and the machine drives there and starts on it. False: nothing it works
  // there (a move, as always). Far away on the preserve, it drives there first (areaTrip) and starts on arrival.
  workTap(m, w, px, py) {
    const best = this.pickWork(m, w, px, py);
    if (!best) return false;
    const P = this.marker && this.marker.paint, go = () => m.workOn(best);
    const far = !!(P && P.spot && this.hooks.areaTrip && this.hooks.areaTrip(m, P.spot(best.x, best.z, 0.6), go));
    if (!far && !go()) return false;
    this.dropLater(m);   // a tapped tree or rock is its job now
    if (P && P.glow) P.glow(best);
    this.audio.tock(); this.hooks.commanded(m); this.hooks.wake();
    playlog.event('work-tap', { m: m.kind, what: best.tree ? 'tree' : best.log ? 'log' : 'rock', far });
    logOrder(m, (best.tree ? 'cut this tree' : best.log ? 'stack this log' : 'break this rock') + (far ? ' (driving there)' : ''));
    return true;
  }
  // the order log's line for a painted patch: its job, and how deep or high when set past the first level
  logArea(m, reg, far) {
    const job = this.jobs && this.jobs.job ? this.jobs.job(m) : null, kind = this.levelKind(m);
    const key = job === 'work' ? m.action : (job || m.action);
    let words = JOB_WORDS[key] || ((key || 'work') + ' here');
    const L = kind ? Math.max(this.levelOf(m, kind), reg && reg.topLevel ? reg.topLevel() : 1) : 1;
    if (L > 1) words += kind === 'dig' ? `, ${L} deep` : `, ${L} high`;
    if (far) words += ' (driving there)';
    logOrder(m, words);
  }
  // what a tap at screen (px, py), on the ground at w, would give m to work, or null
  pickWork(m, w, px, py) {
    if (!m || !w || typeof m.tapTargets !== 'function' || typeof m.workOn !== 'function' || this.dropLit(m) || m.parked) return null;
    const job = this.jobs && this.jobs.job ? this.jobs.job(m) : undefined;
    const list = m.tapTargets(w.x, w.z, WORK_LOOK, job);
    if (!list || !list.length) return null;
    const V = this.v4 || (this.v4 = new THREE.Vector3());
    const ppu = this.hooks.pixelsPerUnit ? this.hooks.pixelsPerUnit() : 0;
    let best = null, bd = Infinity;
    for (const t of list) {
      const [ax, ay] = this.screenOf(V.set(t.x, t.y, t.z)), [bx, by] = this.screenOf(V.set(t.x, t.y + t.h, t.z));
      const vx = bx - ax, vy = by - ay, L = vx * vx + vy * vy || 1, u = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / L));
      const d = Math.hypot(ax + vx * u - px, ay + vy * u - py), reach = Math.max(WORK_PX, ppu * t.r * 0.9);
      if (d < reach && d < bd) { bd = d; best = t; }
    }
    return best;
  }

  // ---------- the hand: picks things up and sets them down ----------
  get props() { return this.hooks.props ? this.hooks.props() : null; }
  // the thing lying out on the ground nearest the finger (a rock, a stick, a log, a toy), or null: within about a
  // fingertip, however far out the view is
  propAt(w) {
    const P = this.props;
    if (!P || !P.hookable || !w) return null;
    const ppu = this.hooks.pixelsPerUnit ? this.hooks.pixelsPerUnit() : 0;
    const r = Math.max(0.45, Math.min(1.6, ppu > 0 ? 30 / ppu : 0.6));
    return P.hookable(w.x, w.z, r);
  }
  // row 58: a standing tree under the finger, lifted out of the ground whole (the preserve's trees, fell.js liftTree),
  // or null. The finger is more often on the crown than on the trunk, so it looks up the finger's line of sight
  // first (higher up is nearer the camera) and down to the ground last.
  treeAt(p, w) {
    const P = this.props;
    if (!P || !P.liftTree || !w || !p) return null;
    const ppu = this.hooks.pixelsPerUnit ? this.hooks.pixelsPerUnit() : 0;
    const r = Math.max(0.5, Math.min(1.8, ppu > 0 ? 34 / ppu : 0.7));
    const c = this.canvas.getBoundingClientRect();
    this.v2.set(((p.x - c.left) / c.width) * 2 - 1, -((p.y - c.top) / c.height) * 2 + 1);
    this.ray.setFromCamera(this.v2, this.camera);
    const o = this.ray.ray.origin, d = this.ray.ray.direction;
    if (d.y >= -1e-4) return null;
    for (const h of TREE_PROBE) {
      const k = (o.y - (w.y + h)) / -d.y;
      const t = P.liftTree(o.x + d.x * k, o.z + d.z * k, h ? r * 0.8 + 0.25 : r);
      if (t) { playlog.event('lift', { k: 'tree', kind: t.kind }); return t; }
    }
    return null;
  }
  handPress(p, w) {
    if (this.asleep) return;
    if (this.held && this.handDown < 0) {
      // holding something already (or it is flying: a catch): it comes over to the finger, and goes down (or is
      // tossed) where the finger lifts
      p.hand = 'move';
      if (this.fly) { this.fly = null; this.handLift = 1; }
      if (w) { this.handAt = { x: w.x, z: w.z }; this.trail.length = 0; this.sample(w); }
      this.hooks.wake();
      return;
    }
    const t = this.handDown < 0 ? this.propAt(w) || this.treeAt(p, w) : null;
    if (!t) return;   // nothing there to pick up: the hand does nothing (the sand stays as it is)
    p.hand = 'grab';
    this.grab(t);
    this.trail.length = 0; if (w) this.sample(w);
  }
  // the finger's path while it holds something: ground points with their times, the last ~150 ms
  sample(w, now = performance.now()) {
    const T = this.trail;
    T.push({ x: w.x, z: w.z, t: now });
    while (T.length > 2 && now - T[0].t > TOSS_MS * 1.5) T.shift();
    if (T.length > 24) T.shift();
  }
  // the toss at the lift: the finger's ground speed over its last 100 ms (a least-squares line), or null when it had
  // stopped (a pause over 40 ms) or moved too slowly to count as a throw
  tossVelocity(now = performance.now()) {
    const T = this.trail, n = T.length;
    if (n < 2 || now - T[n - 1].t > TOSS_STOP) return null;
    let k = n - 1;
    while (k > 0 && T[n - 1].t - T[k - 1].t <= TOSS_MS && T[k].t - T[k - 1].t <= TOSS_STOP) k--;
    const m = n - k;
    if (m < 2) return null;
    let st = 0, sx = 0, sz = 0;
    for (let i = k; i < n; i++) { st += T[i].t; sx += T[i].x; sz += T[i].z; }
    const mt = st / m, mx = sx / m, mz = sz / m;
    let tt = 0, tx = 0, tz = 0;
    for (let i = k; i < n; i++) { const d = T[i].t - mt; tt += d * d; tx += d * (T[i].x - mx); tz += d * (T[i].z - mz); }
    if (tt < 1) return null;   // all in the same millisecond
    const vx = tx / tt * 1000, vz = tz / tt * 1000, v = Math.hypot(vx, vz);
    return v > 0 && isFinite(v) ? { vx, vz, v } : null;
  }
  handMove(p) {
    if (!p.hand || !this.held || this.fly) return;
    const w = this.worldAt(p.x, p.y);
    if (w && this.onMap(w)) { this.handAt = { x: w.x, z: w.z }; this.sample(w); this.hooks.wake(); }
  }
  handUp(p, quick) {
    if (p.hand === 'grab' && quick) { this.hooks.wake(); return; }   // a tap picks it up and keeps holding it
    if (p.hand) { this.handMove(p); if (!this.toss()) this.letGo(); return; }
    // nothing held: a tap still says hello (toys hop, crabs hide, the worker waves) or knocks a cone
    if (quick && p.cur && this.hooks.poke && this.hooks.poke(p.cur)) return;
    if (quick && this.tapHose(p.x, p.y)) return;
    if (quick && !p.cur) this.tapScenery(p.x, p.y);
  }
  grab(t) {
    this.props.hold(t);
    this.held = t; this.handLift = 0; this.handDown = -1;
    this.handAt = { x: t.x, z: t.z };   // it lifts where it lies, then follows the finger
    this.heldRest = t.y - this.groundAt(t.x, t.z);   // how it sat in the ground (a log sinks in a little)
    if (this.audio.bonk) this.audio.bonk(0.18, 1.6);   // a soft little pop
    this.updateCursor(null);
    this.hooks.wake();
  }
  // set what the hand holds down: it lowers onto the ground where it is going (clear of the machines, inside the
  // sandbox for the sandbox's own things), then lies there as before
  letGo() {
    const t = this.held;
    if (!t || this.handDown >= 0 || this.fly) return;   // (a thing in flight comes down by itself)
    const P = this.props, s = this.sand, r = t.spec.r || 0.5;
    let x = this.handAt ? this.handAt.x : t.x, z = this.handAt ? this.handAt.z : t.z;
    for (let k = 0; k < 4; k++) {
      if (!t.loose) {   // the sandbox's own things stay in the sand (the preserve's logs and rocks go anywhere on its map)
        const lim = s.size / 2 - r - 0.2, ox = s.ox || 0, oz = s.oz || 0;
        x = ox + Math.max(-lim, Math.min(lim, x - ox)); z = oz + Math.max(-lim, Math.min(lim, z - oz));
      }
      if (!P || !P.clearance) break;
      const c = P.clearance(x, z, this._dir || (this._dir = [0, 0])) - (r * 0.6 + 0.35);
      if (c >= 0) break;
      x += this._dir[0] * (-c + 0.05); z += this._dir[1] * (-c + 0.05);
    }
    this.handAt = { x, z };
    this.handDown = 0;
    this.hooks.wake();
  }
  // the finger lifted while moving: the held thing is tossed that way (true), or it was a gentle lift (false)
  toss() {
    const t = this.held;
    if (!t || this.handDown >= 0 || this.fly || this.asleep) return false;
    const v = this.tossVelocity();
    if (!v || v.v < TOSS_MIN) return false;
    const K = TOSS_KIND[t.k] || TOSS_ANY;
    const h = Math.min(TOSS_MAX * K.arm, v.v * TOSS_SCALE * K.arm), ux = v.vx / v.v, uz = v.vz / v.v;
    const up = Math.min(TOSS_UPMAX, h * TOSS_UP + TOSS_UP0) * (0.6 + 0.4 * K.arm);
    // it turns over as it flies: about the line across its path, faster for small things
    const r = Math.max(0.25, t.spec.r || 0.5);
    this.fly = { vx: ux * h, vy: up, vz: uz * h, K, spin: t.k === 'tree' ? 1.1 : Math.min(10, h / r * 0.5), ax: new THREE.Vector3(uz, 0, -ux),
      age: 0, down: false, settle: -1, lastHit: -1, wasGround: 0 };
    this.handAt = null; this.trail.length = 0;
    if (this.audio.whoosh) this.audio.whoosh(Math.min(1, h / TOSS_MAX)); else if (this.audio.bonk) this.audio.bonk(0.08, 2.2);
    playlog.event('toss', { k: t.k, v: +h.toFixed(2) });
    this.hooks.wake();
    return true;
  }
  // how far a thing may go: inside the sandbox for the sandbox's own things, on the map for the preserve's
  tossLimits(t, out) {
    const s = this.sand, r = (t.spec.r || 0.5) * 0.7 + 0.2;
    if (t.loose && s.far && (s.bound || 0) > 2) { const b = s.bound - 1.5 - r; out[0] = -b; out[1] = b; out[2] = -b; out[3] = b; return out; }
    const ox = s.ox || 0, oz = s.oz || 0, lim = s.size / 2 - r;
    out[0] = ox - lim; out[1] = ox + lim; out[2] = oz - lim; out[3] = oz + lim;
    return out;
  }
  // once a frame while something flies: gravity, the walls and the machines bounce it, it lands, bounces, rolls or
  // slides by kind and knocks sand where it lands; at rest it is a thing lying on the ground again
  updateFly(t, dt, time) {
    const F = this.fly, K = F.K, sh = this.handShadow, s = this.sand, o = t.obj;
    const rest = (x, z) => this.groundAt(x, z) + Math.min(0, this.heldRest || 0);
    if (this.asleep || F.age > 8) F.settle = Math.max(F.settle, 0);
    F.age += dt;
    const n = Math.max(1, Math.ceil(dt / 0.02)), h = Math.min(dt, 0.1) / n;   // small steps: a fast toss never skips a wall
    const L = this.tossLimits(t, this._lim || (this._lim = [0, 0, 0, 0]));
    for (let i = 0; i < n && F.settle < 0; i++) {
      F.vy -= GRAV * h;
      let x = t.x + F.vx * h, z = t.z + F.vz * h, y = t.y + F.vy * h;
      // the sandbox's sides (or the edge of the map): a soft bounce back in
      if (x < L[0] || x > L[1]) { x = Math.max(L[0], Math.min(L[1], x)); F.vx *= -0.35; this.tossBonk(t, 0.12); }
      if (z < L[2] || z > L[3]) { z = Math.max(L[2], Math.min(L[3], z)); F.vz *= -0.35; this.tossBonk(t, 0.12); }
      // a machine in the way: it bounces off (low enough to hit it)
      const P = this.props, g = rest(x, z);
      if (P && P.clearance && y < g + 2.6) {
        const d = this._dir || (this._dir = [0, 0]), c = P.clearance(x, z, d) - ((t.spec.r || 0.5) * 0.6 + 0.2);
        if (c < 0) {
          x -= d[0] * c; z -= d[1] * c;
          const vn = F.vx * d[0] + F.vz * d[1];
          if (vn < 0) { F.vx -= 1.4 * vn * d[0]; F.vz -= 1.4 * vn * d[1]; F.vx *= 0.7; F.vz *= 0.7; this.tossBonk(t, 0.25); }
        }
      }
      const g2 = rest(x, z);
      if (y <= g2 && t.k === 'tree') {
        // row 58: a thrown tree goes over the way it was thrown where it comes down, roots and all, and lies as a log
        t.x = x; t.z = z; t.y = g2;
        t.obj.position.set(x, g2, z);
        const dx = F.vx || -F.ax.z, dz = F.vz || F.ax.x;
        this.fly = null;
        this.props.release(t, { dx, dz });
        this.tossBonk(t, 0.35);
        this.held = null; this.handDown = -1; this.handLift = 0; this.handAt = null;
        sh.visible = false;
        this.updateCursor(null);
        return true;
      }
      if (y <= g2) {
        // touching down
        const hit = -F.vy, hv = Math.hypot(F.vx, F.vz);
        y = g2;
        if (hit > 1.4 && F.age - F.lastHit > 0.08) { this.tossLand(t, x, z, hit, hv); F.lastHit = F.age; }
        F.vy = hit > 1.6 && K.e > 0 ? hit * K.e : 0;
        if (!F.down || hit > 1.6) {   // the bump of a landing takes some of the speed along the ground too
          const keep = Math.max(0, 1 - K.mu * 0.35 * Math.min(1, hit / 4));
          F.vx *= keep; F.vz *= keep;
        }
        F.down = F.vy === 0;
        F.spin = K.roll ? hv / Math.max(0.25, t.spec.r || 0.5) * 0.9 : F.spin * 0.4;
      }
      if (F.down) {
        // on the ground: it rolls (round things) or slides to a stop; a slope pulls it a little
        y = g2;
        const hv = Math.hypot(F.vx, F.vz), dec = (K.roll ? K.mu * 0.45 : K.mu) * GRAV * h;
        const sx = (rest(x - 0.25, z) - rest(x + 0.25, z)) * 2, sz = (rest(x, z - 0.25) - rest(x, z + 0.25)) * 2;
        F.vx += sx * GRAV * 0.5 * h * (K.roll ? 1 : 0.3); F.vz += sz * GRAV * 0.5 * h * (K.roll ? 1 : 0.3);
        const hv2 = Math.hypot(F.vx, F.vz);
        if (hv2 <= dec || hv2 < 0.12) { F.vx = 0; F.vz = 0; F.settle = 0; }
        else { F.vx *= 1 - dec / hv2; F.vz *= 1 - dec / hv2; }
        if (K.roll) F.spin = hv / Math.max(0.25, t.spec.r || 0.5) * 0.9; else F.spin *= Math.max(0, 1 - 4 * h);
        // into water: it slows right down (and floats or sinks once it rests)
        if (s.inside(x, z) && s.sample(s.w, x, z) > 0.05) { F.vx *= 0.9; F.vz *= 0.9; }
      }
      t.x = x; t.z = z; t.y = y;
      if (Math.hypot(F.vx, F.vz) > 0.01) F.ax.set(F.vz, 0, -F.vx).normalize();
    }
    o.position.set(t.x, t.y, t.z);
    this._q = this._q || new THREE.Quaternion(); this._e = this._e || new THREE.Euler();
    if (F.settle < 0) {
      if (F.spin > 0.01) o.quaternion.premultiply(this._q.setFromAxisAngle(F.ax, F.spin * dt));
    } else {
      // at rest: it eases round to lie as it lay (its own turn), then is a thing on the ground again
      F.settle += dt / 0.22;
      this._e.set(0, t.yaw, 0, 'YXZ');
      o.quaternion.slerp(this._q.setFromEuler(this._e), Math.min(1, dt * 12));
      if (F.settle >= 1) {
        t.y = rest(t.x, t.z);
        o.position.set(t.x, t.y, t.z);
        this.fly = null;
        this.props.release(t);
        this.held = null; this.handDown = -1; this.handLift = 0; this.handAt = null;
        sh.visible = false;
        this.updateCursor(null);
        return true;
      }
    }
    // its soft shadow on the ground under it
    const g = this.groundAt(t.x, t.z), up = Math.max(0, Math.min(1, (t.y - g) / 3));
    sh.visible = true;
    sh.position.set(t.x, g + 0.03, t.z);
    const R = (t.spec.r || 0.5) * (1.5 + up * 0.8);
    sh.scale.set(R * 2, 1, R * 2);
    sh.material.opacity = 0.36 - up * 0.2;
    return true;
  }
  tossBonk(t, v) { if (this.audio.bonk) this.audio.bonk(v * (t.spec.heavy ? 1.2 : 1), t.spec.heavy ? 0.7 : 1.2); }
  // a landing: a thump, and a little bite of sand knocked out and thrown forward as grains (what is cut is what
  // flies, so no sand is made or lost); a splash in water; outside the sand a puff of dust
  tossLand(t, x, z, hit, hv) {
    const s = this.sand, sp = t.spec, g = this.groundAt(x, z), P = { x, y: g + 0.05, z };
    const hard = Math.min(1, (hit + hv * 0.4) / 8);
    this.tossBonk(t, 0.12 + hard * 0.3);
    if (!s.inside(x, z, 0.3)) { this.particles.dust(P, sp.heavy ? 2 : 1); return; }
    if (s.sample(s.w, x, z) > 0.03) { P.y = g + s.sample(s.w, x, z); this.particles.splash(P, 4 + Math.round(hard * 8)); return; }
    const r = Math.max(0.2, Math.min(0.6, (sp.r || 0.5) * 0.7)), depth = Math.min(0.16, (0.02 + 0.03 * hard * 4) * (sp.heavy ? 1.4 : 1));
    const mo = { v: 0 }, vol = Math.PI * r * r * depth / this.dx2 * 0.5;
    const got = s.cutBelow(x, z, r, g - depth, vol, mo);
    const v = Math.max(0.01, Math.hypot(this.fly ? this.fly.vx : 0, this.fly ? this.fly.vz : 0)), dx = this.fly ? this.fly.vx / v : 0, dz = this.fly ? this.fly.vz / v : 0;
    if (got > 0) this.particles.spill(P, got, mo.v, 4 + Math.round(hard * 10), 1 + hard * 2.5, 1.8 + hard * 2, dx, dz, mo.mat);
    if (mo.v < 0.5) this.particles.dust(P, sp.heavy ? 2 : 1);
    this.chunk(0.04 + hard * 0.05);
  }
  groundAt(x, z) { const s = this.sand; return s.inside(x, z) || s.far ? s.heightAt(x, z) : 0; }
  // once a frame: what the hand holds glides after the finger, lifted, with its soft shadow under it
  updateHand(dt, time) {
    const t = this.held, sh = this.handShadow;
    if (!t) { if (sh.visible) { sh.visible = false; return true; } return false; }
    if (t.st !== 'held') { this.held = null; this.fly = null; sh.visible = false; this.updateCursor(null); return true; }   // raked smooth
    if (this.fly) return this.updateFly(t, dt, time);
    if (this.asleep) this.letGo();
    const a = this.handAt || t, k = Math.min(1, dt * (this.handDown >= 0 ? 20 : 12));
    const x = t.x + (a.x - t.x) * k, z = t.z + (a.z - t.z) * k;
    if (this.handDown >= 0) this.handDown = Math.min(1, this.handDown + dt / HAND_DOWN);
    else this.handLift = Math.min(1, this.handLift + dt / 0.25);
    const up = this.handDown >= 0 ? 1 - this.handDown : this.handLift;
    const e = up * up * (3 - 2 * up);
    const g = this.groundAt(x, z), rest = g + Math.min(0, this.heldRest || 0);
    t.x = x; t.z = z;
    t.y = rest + e * (HAND_LIFT + Math.sin(time * 2.4) * 0.03);
    const o = t.obj;
    o.position.set(t.x, t.y, t.z);
    // held up it hangs level, turned as it lay, with a little sway as it moves
    const sway = Math.max(-0.25, Math.min(0.25, ((a.x - t.x) + (a.z - t.z)) * 0.6));
    this._q = this._q || new THREE.Quaternion(); this._e = this._e || new THREE.Euler();
    this._e.set(sway * e, t.yaw, -sway * e, 'YXZ');
    o.quaternion.slerp(this._q.setFromEuler(this._e), Math.min(1, dt * 8));
    // the shadow: a soft dark spot on the ground, smaller and darker as it comes down
    const R = (t.spec.r || 0.5) * (1.5 + e * 0.5);
    sh.visible = true;
    sh.position.set(t.x, g + 0.03, t.z);
    sh.scale.set(R * 2, 1, R * 2);
    sh.material.opacity = 0.38 - e * 0.14;
    if (this.handDown >= 1) {
      // down on the ground: it lies there as before (and is the crane's and the machines' again)
      t.x = a.x; t.z = a.z; t.y = this.groundAt(a.x, a.z) + Math.min(0, this.heldRest || 0);
      o.position.set(t.x, t.y, t.z);
      this.props.release(t);
      if (this.audio.bonk) this.audio.bonk(t.spec.heavy ? 0.3 : 0.2, t.spec.heavy ? 0.7 : 1.1);
      this.held = null; this.handDown = -1; this.handLift = 0; this.handAt = null;
      sh.visible = false;
      this.updateCursor(null);
    }
    return true;
  }

  // the day is over: the shovel's load goes down where it is (inside the sand), and so does what the hand holds
  putDownAll() {
    if (this.carry > 0) {
      const s = this.sand, a = this.carryAt, lim = s.size / 2 - 1, ox = s.ox || 0, oz = s.oz || 0;
      const x = a ? ox + Math.max(-lim, Math.min(lim, a.x - ox)) : ox, z = a ? oz + Math.max(-lim, Math.min(lim, a.z - oz)) : oz;
      this.dump(new THREE.Vector3(x, s.heightAt(x, z), z));
    }
    if (this.held && this.fly) { this.fly.settle = 1; this.updateFly(this.held, 0, 0); }   // a thing in flight lies down where it is
    if (this.held) { this.letGo(); this.handDown = 1; this.updateHand(0, 0); }
  }

  // ---------- the mouse wheel's depth and height for a machine's painted patch ----------
  // 'dig' when the picked machine's painted patch digs ground away, 'build' when it builds it up, else null
  levelKind(m) {
    if (!m || m.parked) return null;
    const job = this.jobs && this.jobs.job ? this.jobs.job(m) : null;
    if (job === 'move' || job === 'drill') return null;
    if (job === 'work') return DIG_KINDS.has(m.kind) ? 'dig' : null;
    if (job) return DIG_JOBS.has(job) ? 'dig' : BUILD_JOBS.has(job) ? 'build' : null;
    return DIG_KINDS.has(m.kind) ? 'dig' : null;
  }
  levelOf(m, kind) { const L = this.levels.get(m); return (L && L[kind]) || 1; }
  setLevel(m, kind, v) {
    let L = this.levels.get(m);
    if (!L) this.levels.set(m, L = { dig: 1, build: 1 });
    L[kind] = Math.max(1, Math.min(LEVELS, v | 0));
  }
  // d: wheel travel in pixels (down is positive). Down digs deeper, up builds higher: the wheel turns the way the
  // ground goes. True when the wheel was used for this (even at the end of the range), false to let it zoom.
  wheelLevel(d, px, py) {
    const m = this.machine, kind = this.levelKind(m);
    if (!kind || this.asleep) return false;
    if (Math.sign(d) !== Math.sign(this.wheelAcc)) this.wheelAcc = 0;
    this.wheelAcc += d;
    const steps = Math.trunc(this.wheelAcc / WHEEL_NOTCH);
    if (steps) {
      this.wheelAcc -= steps * WHEEL_NOTCH;
      const was = this.levelOf(m, kind);
      this.setLevel(m, kind, was + (kind === 'dig' ? steps : -steps));
      if (this.levelOf(m, kind) !== was && this.audio.ready && this.audio.bonk) this.audio.bonk(0.12, kind === 'dig' ? 1.6 - 0.1 * this.levelOf(m, kind) : 1.2 + 0.1 * this.levelOf(m, kind));
    }
    this.gauge.show(kind, this.levelOf(m, kind), px, py, true);
    this.hooks.wake();
    return true;
  }
  // a painted stroke takes the picked level with it (region.js stroke): deep, how much deeper than usual it digs
  // (world units, machines.js workArea and the diggers), and lift, how many times the usual it brings (jobring.js)
  // (row 89: the airbrush sets each cell's level now, from the wheel's level up, so a stroke's own level comes from its
  // cells, in againLevel; this stays for a region with no levels at all)
  stampLevel(m, reg) {
    const kind = this.levelKind(m), st = reg && reg.stroke;
    if (!kind || !st || typeof reg.setLevel === 'function') return;
    const L = this.levelOf(m, kind);
    if (kind === 'dig' && L > 1) st.deep = (L - 1) * DEEP_STEP;
    if (kind === 'build' && L > 1) st.lift = L;
  }

  // ---------- (row 41) brushing the same spot again ----------
  // Each cell of a new stroke gets the wheel's level, and one more than any order already on it: a cell of a machine's
  // painted patch (dig, or fill and build) still waiting to be worked. The stroke then digs as deep (st.deep) or builds
  // as high (st.lift) as its highest cell; the diggers go by each spot's own cells (region.js deepOf). Returns what it
  // overlapped ([{ A: the area, owner, cells: [area cell, stroke cell, ...] }]) or null.
  againLevel(m, reg) {
    const kind = this.levelKind(m), st = reg && reg.stroke;
    if (!kind || !st || typeof reg.setLevel !== 'function') return null;
    const base = this.levelOf(m, kind), hits = [];
    for (const c of reg.list) if (reg.level(c) < base) reg.setLevel(c, base);   // (row 35) never below the wheel's level
    for (const o of this.fleet) {
      const A = o.area;
      if (!A || A === reg || A.finished || !A.stroke || A.stroke.lk !== kind || typeof A.level !== 'function' || hits.some((h) => h.A === A)) continue;
      const cells = [];
      for (const c of reg.list) {
        const k = A.mapCell(reg, c);
        if (k < 0 || !A.on[k] || A.want[k] < 0.5) continue;
        // (row 41) one level more than the order already there, (row 89) plus what holding the brush built past the wheel's level
        const nl = Math.min(LEVELS, Math.max(A.level(k), A.level(k) + 1 + reg.level(c) - base));
        reg.setLevel(c, Math.max(reg.level(c), nl));
        cells.push(k, c);
      }
      if (cells.length) hits.push({ A, owner: o, cells });
    }
    st.lk = kind;   // the kind of order this paint is, for the next stroke over it
    const top = reg.topLevel();
    if (top > 1) { if (kind === 'dig') st.deep = (top - 1) * DEEP_STEP; else st.lift = top; }
    return hits.length ? hits : null;
  }
  // the order was taken: the patches it went over show the new levels (darker paint), and the picked machine's own dig
  // orders that only covered those cells (old: its orders before) go, since the new ones dig the same cells deeper
  markLevels(m, reg, hits, old) {
    for (const H of hits) {
      const { A, cells } = H, set = new Set();
      let up = false;
      for (let i = 0; i < cells.length; i += 2) {
        const L = reg.level(cells[i + 1]);
        if (L > A.level(cells[i]) && A.setLevel(cells[i], L)) up = true;
        set.add(cells[i]);
      }
      if (up) A.version++;
      if (H.owner !== m || A !== m.area || !old || reg.stroke.lk !== 'dig') continue;
      for (const o of old) {
        if (o === m.target || !o.area || !o.cells || !o.cells.length || !o.cells.every((k) => set.has(k))) continue;
        const i = m.orders.indexOf(o);
        if (i >= 0) m.orders.splice(i, 1);
      }
    }
  }

  // count what went onto the shovel by kind; the load is whatever most of it is
  carryKind(k, vol,wet=0) {
    const t = this.carryK;
    if (this.carry <= 0) { t.fill(0);this.carryWater.fill(0); this.carryMat = k; }
    this.carryWater[k]+=vol*wet;
    t[k] += vol;
    if (t[k] > t[this.carryMat]) this.carryMat = k;
  }

  pourSand(w, vol) {
    const r = this.brushR, g = this.sand.heightAt(w.x, w.z), k = this.bucketMat;
    this.fleet?.supplies?.hand(k,vol);
    if (k===KIND.grass || k===KIND.asphaltemulsion) {
      this.sand.treat(w.x,w.z,r,k,vol); this.hooks.wake(); return;
    }
    const {moisture,ballistic} = GROUND[k].delivery, fall = vol * ballistic;
    this.sand.addMound(w.x, w.z, r * (fall ? .85 : 1.12), vol - fall, moisture, k, !fall);
    if (fall) this.particles.drop({ x: w.x, y: g + 1.0, z: w.z }, fall, moisture, 3 + Math.round(r * 3), r * 0.8, k);
    if (fall && Math.random() < 0.4) this.particles.pour({ x: w.x, y: g + 0.9, z: w.z }, g, 2, moisture, k);
    if(k===KIND.sand)this.lesson?.('sand',w);
    this.pourLevel = Math.min(1, this.pourLevel + 0.3);
    this.hooks.wake();
  }

  bucketDrag(w, d) { this.pourSand(w, 0.5 * this.brushR * this.brushR * d / this.dx2); }

  tower(w) {
    // a bucket of damp sand turned upside down: a steep little tower that slumps a bit
    const r = this.brushR * 0.8, v = Math.PI * r * r * r * 1.4 / this.dx2, k = this.bucketMat;
    if (k===KIND.grass || k===KIND.asphaltemulsion) {
      this.fleet?.supplies?.hand(k,v);this.sand.treat(w.x,w.z,r,k,v); this.hooks.wake(); return;
    }
    // Slurry leaves a low broad pool. Only damp moulding sand gets a tamp.
    if (!GROUND[k].delivery.ballistic) {
      this.pourSand(w, v*.35);
      return;
    }
    // A quick tap of aggregate tips a loose load, with a real falling
    // fringe. Keep the same amount as the three-part mould used for sand.
    this.fleet?.supplies?.hand(k,v);
    if(stoneKind(k)){
      const {moisture,ballistic}=GROUND[k].delivery;
      const fringe=v*ballistic*.16;
      this.sand.addMound(w.x,w.z,r*1.13,v-fringe,moisture,k);
      const y=this.sand.heightAt(w.x,w.z)+.4;
      this.particles.drop({x:w.x,y,z:w.z},fringe,moisture,Math.ceil(12+24*r),.74*r,k);
      this.chunk(.12);this.hooks.wake();return;
    }
    const moist = k===KIND.sand ? GROUND[k].mPeak : GROUND[k].delivery.moisture;
    this.sand.addMound(w.x, w.z, r, v * 0.5, moist, k);
    this.sand.addMound(w.x, w.z, r * 0.7, v * 0.3, moist, k);
    this.sand.addMound(w.x, w.z, r * 0.45, v * 0.2, moist, k);
    if(k===KIND.sand)this.lesson?.('sand',w);
    if (k===KIND.sand) this.sand.packAt(w.x, w.z, r * 0.75, 115 / 255, 2);
    const g = this.sand.heightAt(w.x, w.z);
    this.particles.trickle({ x: w.x, y: g, z: w.z }, 5, k);
    this.chunk(0.12);
    this.hooks.wake();
  }

  pourWater(w, amount, splash) {
    const r = this.brushR;
    this.fleet?.supplies?.hand('water',amount*(r/.8)**2*10);
    this.sand.addWater(w.x + (Math.random() - 0.5) * r * 0.3, w.z + (Math.random() - 0.5) * r * 0.3, Math.max(0.2, r * 0.55), amount * (r / 0.8) * (r / 0.8) * 10);
    const g = this.sand.surfaceAt ? this.sand.surfaceAt(w.x, w.z) : this.sand.heightAt(w.x, w.z);
    if (splash || Math.random() < 0.6) {
      this.particles.water({ x: w.x, y: g + 1.1, z: w.z }, { x: 0, y: -1.5, z: 0 }, 2);
      this.particles.splash({ x: w.x, y: g, z: w.z }, splash ? 6 : 2);
    }
    if(splash)this.audio.touch?.('water',w.x,w.z,.4,null,1.08);
    this.waterLevel = 1;
    this.hooks.wake();
  }

  // a short soft "chff" of sand
  chunk(v) {
    const a = this.audio;
    if (!a.ready) return;
    a.burst(a.ctx.currentTime, 0.16, 'bandpass', 700 + Math.random() * 300, v, 1.1, 0);
  }

  // ---------- the shovel's load ----------
  makeLoad() {
    const group=new THREE.Group();
    this.handHeap=new LoadHeap({w:1.05,l:1.12,nx:14,nz:15,cap:1,fullH:.32,wallH:.62});
    this.handHeap.mesh.position.z=-.56;
    group.add(this.handHeap.mesh);group.visible=false;
    return group;
  }
  updateLoad(time) {
    const m=this.load;
    if(this.carry<=0 || !this.carryAt || this.asleep){const was=m.visible;m.visible=false;return was;}
    const a=this.carryAt;
    m.visible=true;
    m.position.set(a.x,this.sand.heightAt(a.x,a.z)+.3,a.z);
    this.handHeap.draw();
    return true;
  }

  // ---------- grown-up corner ----------
  checkCornerHold() {
    const r = this.canvas.getBoundingClientRect();
    const inCorner = [...this.ptrs.values()].filter((p) => !p.moved && p.x - r.left < CORNER_PX && p.y - r.top < CORNER_PX);
    if (inCorner.length >= 2 && !this.holdTimer) {
      this.holdTimer = setTimeout(() => { this.holdTimer = null; this.ptrs.clear(); this.hooks.openParent(); }, HOLD_MS);
    } else if (inCorner.length < 2) this.clearHold();
  }

  // Taps on the top corners, right, left, right, left, start a new day. The first tap still acts as a normal tap
  // (so a child's corner tap is never eaten); the rest are swallowed while the combo is under way.
  cornerCombo(x, y, w, h) {
    const c = this.combo, now = performance.now();
    const Z = Math.max(70, Math.min(120, 0.2 * Math.min(w, h || w)));   // corner squares: smaller on a phone
    const side = y < Z ? (x < Z ? 'L' : x > w - Z ? 'R' : null) : null;
    if (c.step > 0 && now - c.t > COMBO_GAP) c.step = 0;
    if (!side) { c.step = 0; return false; }
    if (side !== COMBO[c.step]) { c.step = side === COMBO[0] ? 1 : 0; c.t = now; return false; }
    const underway = c.step > 0;
    c.step++; c.t = now;
    if (c.step === COMBO.length) { c.step = 0; this.hooks.newDay(); return true; }
    return underway;
  }

  clearHold() { if (this.holdTimer) { clearTimeout(this.holdTimer); this.holdTimer = null; } }

  // ---- row 81: drawing a road. The finger draws its centre line (roadline.js keeps the bends gentle); the plan shows
  // its five layers as it grows; on lift a long enough road goes to the crew's build (builder.road), else it fades.
  roadClip() {
    return (x, z) => {
      const P = this.preserveApi();
      if (P) return this.onMap({ x, z }) ? { x, z } : null;
      const h = this.sand.size / 2 - 1.5, ox = this.sand.ox || 0, oz = this.sand.oz || 0;
      return { x: Math.max(ox - h, Math.min(ox + h, x)), z: Math.max(oz - h, Math.min(oz + h, z)) };
    };
  }
  roadBegin(w) {
    if (this.roadDraw) this.roadEnd(true);
    if (!w || !this.onMap(w)) return;
    const line = new RoadLine(this.roadClip()), ghost = new RoadGhost(this.sand);
    this.marker.group.add(ghost.mesh);
    line.add(w.x, w.z);
    this.roadDraw = { line, ghost };
    this.hooks.wake();
  }
  roadMove(w) {
    const R = this.roadDraw;
    if (!R || !w) return;
    if (R.line.add(w.x, w.z)) { R.ghost.set(R.line.pts); this.hooks.wake(); }
  }
  roadEnd(cancel = false) {
    const R = this.roadDraw;
    if (!R) return;
    this.roadDraw = null;
    let took = false;
    if(!cancel && !R.line.ok)globalThis.excavate?.builder?.roadProject?.tell('Too short · draw at least 6 m');
    if (!cancel && R.line.ok) {
      const B = globalThis.excavate && globalThis.excavate.builder;
      const pts = R.line.pts.map((q) => ({ x: q.x, z: q.z }));
      try { took = !!(B && typeof B.road === 'function' && B.road({ pts, widths: { ...ROAD } })); } catch (err) { console.error(err); took = false; }
      playlog.event && playlog.event('road', { len: +R.line.length.toFixed(1), took });
    }
    // handed over: the build's own plan takes its place (kept a moment so there is no gap); otherwise it fades now
    R.ghost.holdT = took ? .42 : 0;
    this.roadGhosts.push(R.ghost);
    this.hooks.wake();
  }
  updateRoad(dt) {
    let busy = false;
    if (this.roadDraw) busy = this.roadDraw.ghost.update(dt) || busy;
    for (let k = this.roadGhosts.length - 1; k >= 0; k--) {
      const g = this.roadGhosts[k];
      if (g.holdT > 0) { g.holdT -= dt; g.update(dt); busy = true; continue; }
      if (!g.fading) g.fade();
      busy = g.update(dt) || busy;
      if (g.gone) { g.dispose(); this.roadGhosts.splice(k, 1); }
    }
    return busy;
  }

  update(dt, time) {
    let busy = this.updateRoad(dt);
    busy = this.updateAir(dt) || busy;
    // holding still with the bucket keeps pouring; holding the watering can keeps the water running
    if (this.ptrs.size === 1 && !this.asleep) {
      const p = this.ptrs.values().next().value;
      const held = performance.now() - p.t0;
      if (p.mode === 'pending') {
        if (held >= 100) this.beginAction(p);
        busy = true;
      }
      if (p.cur && p.mode === 'water') { this.pourWater(p.cur, dt * 0.9, false); if(held>250)this.lesson?.('pour',p.cur); busy = true; }
      if (p.cur && p.mode === 'bucket' && held > TAP_MS && (!p.moved || this.pourLevel < 0.5)) {
        this.pourSand(p.cur, Math.PI * this.brushR * this.brushR * 0.35 * dt / this.dx2); busy = true;
      }
      if (p.cur && p.mode === 'shovel' && !p.transfer && held > 120) {
        this.digRemove(p.cur, dt * 1.15); busy = true;
      }
    }
    // looking around with the keyboard (WASD; the arrows too with no machine picked), and (row 107) the arrows drive
    // the picked machine by hand
    {
      const k = this.keys, sp = 600 * dt, m = this.machine;
      const drive = canHand(m) && !this.asleep && !this.hooks.panelOpen();
      const ax = (k.has('ArrowRight') ? 1 : 0) - (k.has('ArrowLeft') ? 1 : 0), ay = (k.has('ArrowDown') ? 1 : 0) - (k.has('ArrowUp') ? 1 : 0);
      let x = (k.has('d') ? 1 : 0) - (k.has('a') ? 1 : 0), y = (k.has('s') ? 1 : 0) - (k.has('w') ? 1 : 0);
      if (!drive) { x += ax; y += ay; x = Math.sign(x); y = Math.sign(y); }
      if (x || y) { this.hooks.panBy(-x * sp, -y * sp); busy = true; }
      if (drive && (ax || ay) && this.driver.m !== m && this.driver.take(m)) {
        this.audio.tock(); logOrder(m, 'driven by hand');
        if (this.hooks.commanded) this.hooks.commanded(m);   // release the scene assignment without moving the view
      }
      if (this.spaceHit) { this.spaceHit = false; if (drive && this.workAhead(m)) busy = true; }
      if (this.driver.m && (!drive || this.driver.m !== m)) this.driver.release();
      if (this.driver.m) { this.driver.set(-ay, -ax); if (this.driver.busy) { busy = true; this.hooks.wake(); } }
    }
    busy = this.updateWaits() || busy;
    busy = this.updateLater() || busy;
    busy = this.updateLoad(time) || busy;
    busy = this.updateHand(dt, time) || busy;
    this.audio.setFinger(this.fingerLevel);
    if (this.audio.setScrape) this.audio.setScrape(this.scrapeLevel);
    if (this.audio.setPour) this.audio.setPour(this.pourLevel);
    if (this.audio.setHose) this.audio.setHose(this.waterLevel);
    this.fingerLevel = Math.max(0, this.fingerLevel - dt * 3);
    this.scrapeLevel = Math.max(0, this.scrapeLevel - dt * 3);
    this.pourLevel = Math.max(0, this.pourLevel - dt * 2.5);
    this.waterLevel = Math.max(0, this.waterLevel - dt * 2);
    return busy || this.ptrs.size > 0 || this.fingerLevel > 0 || this.scrapeLevel > 0 || this.pourLevel > 0 || this.waterLevel > 0;
  }
}
