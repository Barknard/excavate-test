// The Nature Preserve, stage 1 (the world shell): a big map of 12 x 11 chunks (chunks.js) with the sandbox's sim
// sliding over it as a 64 x 64 window (simwindow.js), drawn in detail inside the window (windowterrain.js) and from
// the coarse grid everywhere else (farterrain.js). The machines, hand tools and camera are the sandbox's own; this
// file only sets the world up and does the few things the bigger world needs:
//   - the fleet parks in two neat rows in the gravel yard, facing the camera, the tower crane between them
//   - the window follows the followed machine, a picked machine at work, or else the middle of the screen
//   - real work beyond the main window runs on additional fine ground (worksites.js)
//   - zoomed far out, machines show as big friendly icons; the whole view shows the whole map
//   - a yard button brings the camera home; pressed again within a few seconds, the whole fleet drives home and
//     parks in its rows (stage 4)
//   - stage 4, fleet travel (travel.js, convoy.js): a tap far from the picked machine (outside the window, or on the
//     whole-map view) sends it there the long way round, along the tracks; the "follow me" button brings the rest
//     of the fleet along behind it in a line; each area's ground changes the going (mud, snow, sand)
// Opened only from the hidden address index.html?preserve=1. Every visit starts fresh (nothing is saved), on a new
// random seed (preserveSeed: ?seed=123 in the address makes one seed's world again, for tests and for a map worth
// keeping); every part of the world (the areas, the mountain, the lake, the river, the plants, rocks and animals)
// draws from it.
import * as THREE from 'three';
import { ChunkStore, MAP_X0, MAP_X1, MAP_Z0, MAP_Z1, BASE, NCX, NCZ, YARD, CHUNK } from './chunks.js';
import { HomeTaps } from './homescreen.js';
import { SimWindow } from './simwindow.js';
import { WindowTerrain, groundMaterials } from './windowterrain.js';
import { FarTerrain } from './farterrain.js';
import { Flora } from './flora.js';
import { Destruction } from './fell.js';
import { TRAY, CONVOY_ICON } from './tbicons.js';
import { Travel, areaFeel } from './travel.js';
import { Convoy } from './convoy.js';

export const PRESERVE = typeof location !== 'undefined' && /[?&]preserve=1(&|$)/.test(location.search || '');
export const PRESERVE_SPAN = 130;     // the widest close view (world units across the screen's short side)
const ICON_SPAN = 100;                // wider than this, machines show as icons
const BOUND = 78;                     // machines stay this far each way from the world's middle
// row 65 (reach): a touch nearer the window's edge than REACH_EDGE slides the window (so a brush there is not cut by
// the window's wall), up to REACH_NOW slides at once in the touch's own frame; a held touch (pin) lets the window go
// back to following the view once the view has been dragged PIN_LOOK units on from where it was
const REACH_EDGE = 1.5, REACH_NOW = 2, PIN_LOOK = 6;
const RESTING = new Set(['ready', 'asleep', 'sleeping']);
const TRIP = 16;                      // a tap farther than this from the picked machine is a long drive there (not a job)
const HOME_AGAIN = 5000;              // the yard button pressed again within this (ms): the fleet comes home too
const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

// the seed this visit's world grows from: ?seed=123 in the address, else a new random one every visit
export function preserveSeed() {
  const m = typeof location !== 'undefined' && /[?&]seed=(\d+)/.exec(location.search || '');
  if (m) return +m[1];
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const a = new Uint32Array(1);
    crypto.getRandomValues(a);
    return 1 + (a[0] % 2147483000);
  }
  return 1 + Math.floor(Math.random() * 2147483000);
}

export class Preserve {
  constructor({ sand, seed = preserveSeed() }) {
    this.sand = sand;
    this.seed = seed;
    if (typeof console !== 'undefined' && !/[?&]seed=/.test((typeof location !== 'undefined' && location.search) || '')) console.info('nature preserve seed', seed, '(add &seed=' + seed + ' to the address to see this world again)');
    this.store = new ChunkStore(seed);
    sand.rock = new Float32Array(sand.n * sand.n);   // the rock under the loose ground (mountain, canyon): see sim.js
    if (sand.roughSeed) sand.roughSeed(seed);         // the ground's soft and hard patches (where running water cuts first) move with the seed too
    this.win = new SimWindow(sand, this.store);
    sand.far = this.win; sand.bound = BOUND; sand.yTop = this.store.top + 2;
    this.win.loadAll();
    this.win.warm();
    // the yard's stockpiles (biomes.js PILES, laid with the ground) as a small depot for the crew's haul jobs (row 62)
    this.depot = new Depot(sand, this.store);
    // the elevation lines as the shaders show them: the grown-ups' setting, faded out when zoomed far out
    this.shown = { value: 1 };
    this.terrain = new WindowTerrain(sand, this.win, this.shown);
    this.far = new FarTerrain(this.store, groundMaterials(this.shown).material, this.terrain.waterMaterial);
    this.terrain.onChunkShown = (cx, cz, on) => this.far.setHidden(cx, cz, on);
    // the plants and stones of every area (flora.js), and whether the window's ground changed under them
    this.flora = new Flora(this.store, sand);
    // row 70: the terrain query (ground.js) knows the whole map, its tracks, the yard and the plants in the way
    sand.ground.world({ store: this.store, flora: this.flora, bound: BOUND, yard: YARD });
    this.floraDue = 0;
    for (const sl of this.terrain.slots) if (sl.built) this.far.setHidden(sl.cx, sl.cz, true);
    this.win.onShift = (ax, d) => this.terrain.onShift(ax, d);
    // one slide out and back before play starts, so the first real slide runs warmed-up code (no first-time hitch)
    for (const d of [1, -1]) { this.win.slideNow('x', d); while (this.terrain.pending.length) this.terrain.update(); }
    this.win.stats = { slides: 0, prepMs: 0, shiftMs: 0, maxPrepMs: 0, maxShiftMs: 0 };
    this.terrain.stats = { builds: 0, buildMs: 0, maxBuildMs: 0 };
    this.middle = new THREE.Vector3((MAP_X0 + MAP_X1) / 2, BASE, (MAP_Z0 + MAP_Z1) / 2);
    this.yard = new THREE.Vector3(0, BASE, 0);
    // the whole map's width on screen, seen from the camera's corner
    this.across = ((MAP_X1 - MAP_X0) + (MAP_Z1 - MAP_Z0)) / Math.SQRT2 + 2;
    this.fleet = null; this.icons = null; this.farView = false;
    this.stats = { frames: 0, ms: 0, maxMs: 0 };
  }

  // ---------------- the fleet ----------------
  // all machines park round the edge of the yard, evenly spaced along a square well inside the gravel, each facing
  // the yard's middle (Eddie: "space out the vehicles along the perimeter of the starting square"); the tower crane
  // (already standing at 3, -3) stays in the middle
  setupFleet(fleet) {
    this.fleet = fleet;
    fleet.depot = this.depot;   // row 62: the crew finds the yard's piles as fleet.depot (lane C)
    const order = ['excavator', 'bulldozer', 'loader', 'backhoe', 'skidsteer', 'dumptruck', 'grader', 'roller', 'watertruck', 'mixer', 'flatbed'];
    const ms = fleet.filter((m) => m.kind !== 'crane' && m.root);
    ms.sort((a, b) => (order.includes(a.kind) ? order.indexOf(a.kind) : 99) - (order.includes(b.kind) ? order.indexOf(b.kind) : 99));
    const S = YARD - 6, per = 8 * S, gap = per / Math.max(1, ms.length);
    // where the first one starts: the shift (less than a gap) that keeps every machine furthest from a corner, so
    // nobody sits on a corner facing the middle askew (half a gap alone lands one on a corner for some counts)
    let u0 = gap / 2, best = -1;
    for (let q = 0; q < 32; q++) {
      const s = (q + 0.5) / 32 * gap;
      let near = Infinity;
      for (let k = 0; k < ms.length; k++) { const c = (s + k * gap) % (2 * S); near = Math.min(near, c, 2 * S - c); }
      if (near > best + 1e-6) { best = near; u0 = s; }
    }
    ms.forEach((m, k) => {
      // walk the square from its corner nearest the camera (+x, +z)
      let u = u0 + k * gap, x, z;
      const side = Math.floor(u / (2 * S)), f = u - side * 2 * S - S;
      if (side === 0) { x = -f; z = S; }
      else if (side === 1) { x = -S; z = -f; }
      else if (side === 2) { x = f; z = -S; }
      else { x = S; z = f; }
      this.park(m, x, z, Math.atan2(-x, -z));
    });
    // Keep every machine on the same clock, even when only its map icon is drawn.
    for (const m of fleet) {
      if (m.preserveWait) continue;
      const up = m.update.bind(m);
      m.preserveWait = true;
      m.update = (dt, time) => {
        const p = m.root.position, main = this.sand;
        if (main.inside(p.x,p.z,5) || m.sand !== main) return up(dt,time);
        const step = m.steps?.[0];
        const working = m.state === 'working' || m.state === 'digging' ||
          (step && (step.k !== 'drive' || step.work)) || m.orders?.length;
        if (!working) return up(dt,time);
        // Prefer the point of contact when the machine straddles a chunk edge.
        const t = m.target;
        const at = t && Math.hypot(t.x-p.x,t.z-p.z)<6 ? t : p;
        m.sand = this.win.sites.at(at.x,at.z,true);
        try { return up(dt,time); }
        finally { m.sand = main; }
      };
      // when it was last given something to do (the window follows the machine sent most recently, see focus)
      for (const k of ['command', 'workArea']) {
        if (typeof m[k] !== 'function') continue;
        const f = m[k].bind(m);
        m[k] = (...a) => { const ok = f(...a); if (ok) m.orderAt = nowMs(); return ok; };
      }
      // the excavator feels each area's ground too (its own drive lives in excavator.js)
      if (!m.steps && typeof m.feelTraction === 'function') {
        const ft = m.feelTraction.bind(m);
        m.feelTraction = (...a) => { ft(...a); areaFeel(m, m.dt); };
      }
    }
    // stage 4: long drives across the map, and the convoy
    this.travel = new Travel({ sand: this.sand, store: this.store, fleet, flora: this.flora });
    fleet.travel = this.travel;   // machines that send a friend far (feller.js calls the log truck over by it)
    this.convoy = new Convoy({ travel: this.travel, fleet });
    this.convoy.onChange = (on) => this.showConvoy(on);
    // the ground back as the world made it (the mixer filled its drum from round its first spot)
    this.win.loadAll();
    this.terrain.updateAll();
  }

  park(m, x, z, heading) {
    m.home = { x, z, heading };
    m.heading = heading;
    m.root.position.set(x, 0, z);
    if (m.placeOnGround) m.placeOnGround(1);
    if (m.applyPose) m.applyPose();
    if (m.layoutShoes) m.layoutShoes();
    m.root.updateMatrixWorld(true);
  }

  // ---------------- the camera and the screen ----------------
  attach({ scene, camera, cam, canvas, scenery, select, wake, layout, hideFar = [] }) {
    this.scene = scene; this.camera = camera; this.cam = cam; this.wake = wake; this.layout = layout;
    this.hideFar = hideFar.filter(Boolean);   // too small to see in the far views (the crew, toys, the picked machine's brackets)
    scene.add(this.far.mesh, this.far.water, this.flora.group);
    // the map is far bigger than the sandbox: the camera sees much deeper (an orthographic camera may look behind itself)
    camera.near = -400; camera.far = 600; camera.updateProjectionMatrix();
    // no wooden frame, grass ring or site props: the map has its own edges
    if (scenery) { scenery.group.visible = false; scenery.coneAt = () => null; }
    cam.target.set(1, BASE + 0.5, 1);
    // big friendly machine icons for the far views
    this.icons = new THREE.Group(); this.icons.name = 'machine-icons'; this.icons.visible = false;
    const textures = new Map();
    for (const m of this.fleet || []) {
      if (!m.root) continue;
      const key = TRAY[m.tray] ? m.tray : m.kind;   // the four dump trucks each show their own bed colour
      let tex = textures.get(key);
      if (!tex) { tex = iconTexture(TRAY[key] || TRAY.excavator, () => { if (this.wake) this.wake(); }); textures.set(key, tex); }
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, depthWrite: false, fog: false, transparent: true }));
      sp.renderOrder = 30; sp.userData.machine = m;
      this.icons.add(sp);
    }
    scene.add(this.icons);
    // in the far views a tap on an icon picks that machine and brings the camera in to it
    if (canvas) canvas.addEventListener('pointerdown', (e) => {
      if (!this.farView) return;
      const m = this.iconAt(e.clientX, e.clientY, canvas);
      if (!m) return;
      e.stopImmediatePropagation(); e.preventDefault();
      if (cam.view === 'whole') cam.view = 'close';
      cam.span = Math.min(cam.span, 48);
      select(m);
      if (this.layout) this.layout();
    });
    this.homeButton(cam);
  }

  // the machine whose icon is under the screen point, or null
  iconAt(px, py, canvas) {
    const r = canvas.getBoundingClientRect(), v = new THREE.Vector3();
    let best = null, bd = 44;
    for (const sp of this.icons.children) {
      v.copy(sp.position).project(this.camera);
      const sx = r.left + (v.x + 1) / 2 * r.width, sy = r.top + (1 - v.y) / 2 * r.height;
      const d = Math.hypot(sx - px, sy - py);
      if (d < bd) { bd = d; best = sp.userData.machine; }
    }
    return best;
  }

  homeButton(cam) {
    if (typeof document === 'undefined' || !document.createElement) return;
    const st = document.createElement('style');
    st.textContent = `#yardBtn,#convoyBtn{all:unset;position:fixed;top:calc(env(safe-area-inset-top,0px) + 12px);left:calc(env(safe-area-inset-left,0px) + 130px);z-index:6;
  width:56px;height:56px;border-radius:18px;box-sizing:border-box;display:flex;align-items:center;justify-content:center;cursor:pointer;
  background:rgba(255,248,236,.82);border:3px solid #2a2118;box-shadow:0 4px 0 #2a2118;touch-action:manipulation;transition:transform .12s ease, box-shadow .12s ease, background .2s ease, opacity .2s ease}
#convoyBtn{left:calc(env(safe-area-inset-left,0px) + 198px)}
#yardBtn:active,#convoyBtn:active,#convoyBtn.on{transform:translateY(4px);box-shadow:0 0 0 #2a2118}
#convoyBtn.on{background:#ffd863}
#convoyBtn.off{opacity:.45}
#yardBtn svg{width:36px;height:36px}
#convoyBtn svg{width:44px;height:44px}
@media (max-height:540px), (max-width:560px){#yardBtn,#convoyBtn{width:46px;height:46px;border-radius:15px;top:calc(env(safe-area-inset-top,0px) + 8px);left:calc(env(safe-area-inset-left,0px) + 86px)}#convoyBtn{left:calc(env(safe-area-inset-left,0px) + 142px)}#yardBtn svg{width:30px;height:30px}#convoyBtn svg{width:36px;height:36px}}`;
    document.head.appendChild(st);
    const b = document.createElement('button');
    b.id = 'yardBtn'; b.setAttribute('aria-label', 'Back to the yard');
    b.innerHTML = `<svg viewBox="0 0 32 32" stroke="#2a2118" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round">
<path d="M4 15 L16 5 L28 15" fill="none"/><path d="M7 13 L7 27 L25 27 L25 13" fill="#f6b616"/><rect x="13" y="18" width="6" height="9" fill="#e8c58a"/></svg>`;
    for (const t of ['pointerdown', 'touchstart', 'wheel']) b.addEventListener(t, (e) => e.stopPropagation(), { passive: true });
    b.addEventListener('click', () => this.goHome());
    document.body.appendChild(b);
    this.button = b;
    this.homeTaps = new HomeTaps(b, { quietFirst: true });   // five taps in a row: the start screen
    // "follow me": the rest of the fleet comes along behind the picked machine (convoy.js). Lit while they follow.
    const c = document.createElement('button');
    c.id = 'convoyBtn'; c.setAttribute('aria-label', 'Follow me');
    c.innerHTML = CONVOY_ICON;
    for (const t of ['pointerdown', 'touchstart', 'wheel']) c.addEventListener(t, (e) => e.stopPropagation(), { passive: true });
    c.addEventListener('click', () => this.toggleConvoy());
    document.body.appendChild(c);
    this.convoyBtn = c;
    this.showConvoy(false);
  }

  // the camera glides back to the yard (and stays there until someone looks around or picks a machine).
  // Pressed again within a few seconds: every machine drives home too and parks in its row in the yard.
  goHome() {
    const cam = this.cam;
    if (!cam) return;
    const t = nowMs();
    if (this.homeAt && t - this.homeAt < HOME_AGAIN) { this.homeAt = 0; this.fleetHome(); }
    else this.homeAt = t;
    if (cam.view === 'whole') { cam.view = 'close'; cam.span = Math.min(cam.span, 40); if (this.layout) this.layout(); }
    cam.follow = { root: { position: new THREE.Vector3(2, BASE, 2) } };
    if (this.wake) this.wake();
  }

  // everyone home: a long drive back (travel.js) for those far off, then each parks in its own spot and dozes off
  fleetHome() {
    if (!this.travel) return;
    if (this.convoy) this.convoy.stop();
    this.homing = this.homing || new Set();
    for (const m of this.fleet) {
      if (!m.root || m.kind === 'crane' || m.parked || !m.home) continue;
      const p = m.root.position, h = m.home, d = Math.hypot(p.x - h.x, p.z - h.z);
      if (d < 0.6 && (m.state === 'asleep' || m.state === 'sleeping')) continue;
      if (m.cancelOrders) m.cancelOrders();
      m.orderAt = nowMs();
      if (d > 9) this.travel.go(m, h.x, h.z, { then: (mm) => this.homing.add(mm) });
      else { this.travel.stop(m); this.homing.add(m); }
    }
    if (this.wake) this.wake();
  }
  // machines on their way into their spot: once free, the last bit (facing the right way), then sleep
  parkHome() {
    for (const m of [...this.homing]) {
      if (m.parked || this.travel.driving(m)) { this.homing.delete(m); continue; }
      if (m.state === 'asleep' || m.state === 'sleeping') { m.wake(); continue; }
      if (m.state === 'waking' || m.state === 'stowing') continue;
      if (m.state !== 'ready' || m.target || (m.steps && m.steps.length)) {
        if (!m.homeStop) { m.homeStop = true; if (m.stopNow) m.stopNow(); }
        continue;
      }
      m.homeStop = false;
      this.homing.delete(m);
      if (m.startPark) m.startPark();
    }
    return this.homing.size > 0;
  }

  // a tap for the picked machine (input.js): far away (outside the window, more than TRIP from it, or anywhere on
  // the whole-map view) it is a long drive there; near, the machine's own job as in the sandbox (false)
  trip(m, w, opts = {}) {
    if (!this.travel || !m || !m.root || m.kind === 'crane' || !w) return false;
    const cam = this.cam, map = cam && cam.view === 'whole';
    const p = m.root.position;
    if (!map && this.sand.inside(w.x, w.z, 0.05) && Math.hypot(w.x - p.x, w.z - p.z) < TRIP) return false;
    const then = (machine, ok) => {
      if (!ok) return;
      if (opts.drill) machine.command(w);
      else if (Number.isFinite(opts.face)) machine.goTo(w, opts);
    };
    if (!this.travel.go(m, w.x, w.z, {kid:true, then})) return false;
    m.orderAt = nowMs();
    if (this.convoy.lead && this.convoy.lead !== m) this.convoy.stop();
    if (this.homing) this.homing.delete(m);
    // from the whole map, the camera comes down to the machine and flies along with it
    if (map) { cam.view = 'close'; cam.span = Math.min(cam.span, 44); if (this.layout) this.layout(); }
    if (this.wake) this.wake();
    return true;
  }

  // a painted patch for the picked machine (input.js): when it lies beyond the window or far from the machine, the
  // machine drives there first (the paint stays on show as it goes) and `go` makes the patch its job on arrival.
  // false: near enough to start on it right away.
  areaTrip(m, reg, go) {
    if (!this.travel || !m || !m.root || m.kind === 'crane' || !reg || !reg.count) return false;
    const I = reg.info(), p = m.root.position;
    const rad = Math.max(I.amax - I.amin, I.bmax - I.bmin) / 2;
    const far = Math.hypot(I.cx - p.x, I.cz - p.z) - rad;
    if (this.sand.inside(I.cx, I.cz, 3) && far < TRIP) return false;
    // stop at the patch's near edge, on the side the machine comes from
    const dx = p.x - I.cx, dz = p.z - I.cz, d = Math.hypot(dx, dz) || 1;
    const gx = I.cx + dx / d * (rad + 1.5), gz = I.cz + dz / d * (rad + 1.5);
    const then = (mm, ok) => {
      if (mm.pendingArea !== reg) return;
      mm.pendingArea = null;
      const q = mm.root.position;
      if ((ok || Math.hypot(q.x - gx, q.z - gz) < 6) && go()) return;
      reg.finishAll();   // never got there: the paint fades
    };
    if (!this.travel.go(m, gx, gz, { then })) return false;
    m.pendingArea = reg;
    m.orderAt = nowMs();
    if (this.convoy.lead && this.convoy.lead !== m) this.convoy.stop();
    if (this.homing) this.homing.delete(m);
    if (this.wake) this.wake();
    return true;
  }
  // a machine stopped on its way to paint (a new order, home, the convoy): the paint it was going to fades
  dropStrayPaint() {
    for (const m of this.fleet || []) if (m.pendingArea && !this.travel.driving(m)) { m.pendingArea.finishAll(); m.pendingArea = null; }
  }

  // the follow-me button: the convoy behind the picked machine, or everyone let go
  toggleConvoy() {
    if (!this.convoy) return;
    if (this.convoy.on) this.convoy.stop();
    else {
      const lead = (this.fleet || []).find((m) => m.selected);
      if (lead && lead.kind !== 'crane') {
        if (this.homing) this.homing.clear();
        this.convoy.start(lead);
        if (lead.state === 'asleep' || lead.state === 'sleeping') lead.wake();
      }
    }
    if (this.wake) this.wake();
  }
  showConvoy(on) {
    const c = this.convoyBtn;
    if (!c || !c.classList) return;
    c.classList.toggle('on', !!on);
    const can = (this.fleet || []).some((m) => m.selected && m.kind !== 'crane');
    c.classList.toggle('off', !on && !can);
    this.convoyCan = can;
  }

  // keep the middle of the screen over the map
  clampTarget(v) {
    v.x = THREE.MathUtils.clamp(v.x, MAP_X0 + 8, MAP_X1 - 8);
    v.z = THREE.MathUtils.clamp(v.z, MAP_Z0 + 8, MAP_Z1 - 8);
  }

  // what the window follows: the followed machine, else a picked machine at work, else the middle of the screen;
  // nothing in the whole view (the window stays where it is)
  focus() {
    const cam = this.cam, fl = this.fleet || [];
    if (!cam) return null;
    const f = cam.follow;
    if (f && fl.includes(f)) return f.root.position;
    // row 65: where a hand tool last touched beyond the window (reach), until the view is dragged away from there or
    // a machine is given something newer to do
    const pin = this.pin;
    if (pin) {
      let newer = false;
      for (const m of fl) if (m.orderAt > pin.t && !RESTING.has(m.state)) { newer = true; break; }
      if (newer || Math.hypot(cam.target.x - pin.cx, cam.target.z - pin.cz) > PIN_LOOK) this.pin = null;
      else return pin;
    }
    const sel = fl.find((m) => m.selected);
    if (sel && sel.root && !RESTING.has(sel.state)) return sel.root.position;
    // nobody followed or picked at work: the machine sent most recently, while it is still at it (so a machine working
    // near the window's edge never freezes there, waiting for a window that is looking somewhere else)
    let rec = null;
    for (const m of fl) if (m.orderAt && m.root && !RESTING.has(m.state) && (!rec || m.orderAt > rec.orderAt)) rec = m;
    if (rec) return rec.root.position;
    if (cam.view === 'whole') return null;
    // Dragging across the map should only change the view. Coalesce a fast
    // sweep into one destination. Orders, follow and hand tools bypass this.
    const t = nowMs(), p = cam.target;
    if (!this.lastLook || Math.max(Math.abs(this.lastLook.x-p.x), Math.abs(this.lastLook.z-p.z)) > 1.5)
      this.lastLook = {x:p.x, z:p.z, t};
    return t - this.lastLook.t >= 110 ? p : null;
  }

  // ---------------- row 65: is the ground under a touch ready? ----------------
  // Eddie: the first touch after moving the view to a new part of the map did nothing until he waited a moment. The
  // hand tools (shovel, water, bucket) work only on the sim window's ground (sand.inside), and the window was often
  // somewhere else: it stays with the machine given a job most recently while that machine is at work (so the job
  // never freezes), it lags a fast drag by up to a slide (one chunk, five frames), and zoomed out the screen shows far
  // more than its 64 units. A touch beyond it was dropped, and only a later one, once the window had come over (the
  // machine done, the slide done), worked. So input.js (Lane U's queue) asks here:
  //   ready(x, z): the window holds that ground now (a touch there acts at once)
  //   why(x, z): null when ready, else the reason for the play log: 'off-map' or 'window-loading'
  //   reach(x, z): the touch's own call. Ready: true. Within a slide or two of the window: the window slides there
  //     now, in this frame (one heavier frame, about 20 ms a slide on a laptop), and it is true. Farther (zoomed far
  //     out): the window heads there at its usual pace, held there for the touch (focus, pin), and it is false: keep
  //     the touch and act once ready() (about five frames a chunk).
  ready(x, z) { return this.sand.inside(x, z, 0.05); }
  onMap(x, z) { return Math.abs(x) < BOUND - 1 && Math.abs(z) < BOUND - 1; }
  why(x, z) { return this.ready(x, z) ? null : this.onMap(x, z) ? 'window-loading' : 'off-map'; }
  reach(x, z) {
    const W = this.win, s = this.sand, cam = this.cam;
    if (!this.onMap(x, z)) return this.ready(x, z);
    if (s.inside(x, z, REACH_EDGE)) return true;
    // hold the window here for this touch (and the ones after it), until the view moves on or a machine is sent
    this.pin = { x, z, t: nowMs(), cx: cam ? cam.target.x : x, cz: cam ? cam.target.z : z };
    // a slide under way finishes first (it may be heading the other way: the steps below allow for it)
    let n = 0;
    while (W.busy) { W.update(); n++; }
    const steps = [];
    let mx = W.midX, mz = W.midZ, c0x = W.cx0, c0z = W.cz0;
    const lim = s.size / 2 - REACH_EDGE;
    for (let k = 0; k < REACH_NOW && (Math.abs(x - mx) > lim || Math.abs(z - mz) > lim); k++) {
      const ex = x - mx, ez = z - mz;
      const sx = ex > lim && c0x + 4 < NCX ? 1 : ex < -lim && c0x > 0 ? -1 : 0;
      const sz = ez > lim && c0z + 4 < NCZ ? 1 : ez < -lim && c0z > 0 ? -1 : 0;
      if (!sx && !sz) break;   // the map ends that way: as near as it gets
      if (sx && (!sz || Math.abs(ex) >= Math.abs(ez))) { steps.push(['x', sx]); mx += sx * CHUNK; c0x += sx; }
      else { steps.push(['z', sz]); mz += sz * CHUNK; c0z += sz; }
    }
    const far = Math.abs(x - mx) > lim + REACH_EDGE || Math.abs(z - mz) > lim + REACH_EDGE;
    if (far && !this.ready(x, z)) return false;   // too far for now: the window comes at its pace (pin)
    for (const [ax, d] of steps) W.slideNow(ax, d);
    if (steps.length) this.riverEnds();   // the river's ends and springs belong to the new window (a stale spring pumped water into the wrong cells: the flash flood)
    if (steps.length || n) { this.floraDue = 1; if (this.wake) this.wake(); }
    return this.ready(x, z);
  }

  // The river in the sim window, for sim.js (setRiver). It really runs here (live): its water comes in at its spring
  // (when the window holds it) and wherever its course runs in over the window's edge, with the spring's whole flow,
  // and drains away wherever its course runs out over the edge (into the lake it just runs in: the lake holds its
  // own level). A dam across it holds the water back, and it pools behind the dam.
  riverEnds() {
    const s = this.sand, R = this.store.world.river, P = R.pts, e = s.size / 2 - 0.75, sp = R.spring;
    const inWin = (p) => Math.abs(p[0] - s.ox) <= e && Math.abs(p[1] - s.oz) <= e;
    // the spring rises in its head pool on the rock shelf and spills over the lip into its pool (row 60, geology.js),
    // or, with the head pool outside the window, in the pool itself
    const fall = this.store.geo && this.store.geo.on ? this.store.geo.fall : null;
    const spring = fall && inWin(fall.head) ? { x: fall.head[0], z: fall.head[1], q: R.flow, ws: fall.top, r: fall.head[2] * 0.8 } : { x: sp.x, z: sp.z, q: R.flow, ws: sp.ws, r: sp.r * 0.6 };
    const src = [], sink = [];
    let a = -1, b = -1;
    for (let k = 0; k < P.length; k++) {
      const on = inWin(P[k]), was = k > 0 && inWin(P[k - 1]);
      if (on) { if (a < 0) a = k; b = k; }
      if (on && !was) src.push(k === 0 ? spring : { x: P[k][0], z: P[k][1], q: R.flow, ws: R.ws[k], r: R.hw[k] });
      if (!on && was) sink.push({ x: P[k - 1][0], z: P[k - 1][1], ws: R.ws[k - 1], r: R.hw[k - 1] });
    }
    // (off the map's edge: it runs out there too)
    if (b === P.length - 1 && !R.lake) sink.push({ x: P[b][0], z: P[b][1], ws: R.ws[b], r: R.hw[b] });
    // (pts: its whole course, for the current drawn where it runs into the lake)
    s.setRiver(a < 0 ? null : { sx: P[a][0], sz: P[a][1], ex: P[b][0], ez: P[b][1], pts: P, live: true, src, sink });
  }

  // every frame, before the terrain updates (main.js). Returns true while something is still changing.
  update() {
    const t0 = now();
    const W = this.win, cam = this.cam;
    const tm = nowMs(), dt = Math.min(0.1, Math.max(0, (tm - (this.lastMs ?? tm)) / 1000));
    this.lastMs = tm;
    let moving = false;
    if (this.travel) { const c = this.convoy.update(dt); moving = this.travel.update(dt) || c; }
    if (this.travel) this.dropStrayPaint();
    if (this.homing && this.homing.size) moving = this.parkHome() || moving;
    if (this.convoyBtn && this.fleet && this.fleet.some((m) => m.selected && m.kind !== 'crane') !== this.convoyCan) this.showConvoy(this.convoy.on);
    if (this.rockDug() && !this.floraDue) this.floraDue = 20;   // the plants sit back on dug ground a moment later
    W.noteChanges();
    let f = this.focus();
    const slides = W.stats.slides;
    // a quick-build plan lies on the window's grid: the window holds still while it is placed or built, unless the
    // play has gone far off (then the build stops and the window follows)
    if (f && this.buildHold && this.buildHold()) {
      if (Math.max(Math.abs(f.x - W.midX), Math.abs(f.z - W.midZ)) > 44 && this.buildDrop) this.buildDrop();
      else f = null;
    }
    let busy = W.update(f ? f.x : undefined, f ? f.z : undefined) || this.terrain.pending.length > 0;
    // the frame of a slide does nothing else heavy: the new chunks' meshes and the far ground follow in the next frames
    const slid = W.stats.slides !== slides;
    // where the river comes into the window and goes out, again whenever the window has moved (see riverEnds)
    if (this.riverAt !== W.midX * 4096 + W.midZ) { this.riverAt = W.midX * 4096 + W.midZ; this.riverEnds(); }
    this.terrain.holdBuild = slid;
    // what is on screen, for the far terrain's detail
    let view, ppu = 50;
    if (cam && this.camera) {
      ppu = cam.ppu;
      const hw = (this.camera.right - this.camera.left) / 2, hh = (this.camera.top - this.camera.bottom) / 2 / Math.sin(cam.elev || 0.7);
      const c = cam.view === 'whole' ? this.middle : cam.target;
      view = { x: c.x, z: c.z, r: Math.hypot(hw, hh) };
      if (cam.perspective) {
        // Close view sees well beyond the overhead footprint. Preload visible
        // chunks up to the fog, using the actual off-axis projection.
        this.clip ??= new THREE.Frustum();
        this.vp ??= new THREE.Matrix4();
        view.clip = this.clip.setFromProjectionMatrix(this.vp.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse));
        view.r = this.scene.fog.far + 6;
      }
    } else view = { x: this.sand.ox, z: this.sand.oz, r: 40 };
    if (slid) { if (this.far.indexDirty) { this.far.reindex(); busy = true; } }   // no one-frame hole in the far ground while the window slides
    else if (this.far.update(view, ppu)) busy = true;
    // elevation lines fade out past the sandbox's widest zoom, where they would only darken the ground
    const span = cam ? (cam.view === 'whole' ? 1e3 : cam.span) : 16;
    const fade = THREE.MathUtils.clamp((PRESERVE_SPAN - span) / (PRESERVE_SPAN - 96), 0, 1);
    const lines = this.terrain.contour.value * fade;
    if (lines !== this.shown.value) { this.shown.value = lines; busy = true; }
    if (this.icons) busy = this.updateIcons(span > ICON_SPAN) || busy;
    busy = this.farGround(span > ICON_SPAN, slid) || busy;
    if (slid) this.floraDue = 1;
    if (this.floraDue && !slid && --this.floraDue === 0 && this.flora.resit()) busy = true;
    if (this.fell && this.fell.update()) busy = true;   // trees tipping, logs and rocks (fell.js)
    if (!slid && this.flora.update(view, span)) busy = true;
    const ms = now() - t0;
    this.stats.frames++; this.stats.ms += ms; this.stats.maxMs = Math.max(this.stats.maxMs, ms);
    return busy || moving;
  }

  // Ground dug below the rock's top took that rock with it: where a changed block's ground now lies under its rock,
  // the rock's top comes down to the ground (so what is later dumped there lies loose on it, and slides)
  rockDug() {
    const s = this.sand, R = s.rock, h = s.h, n = s.n, nb = s.nb, B = n / nb, d = s.dirty;
    let any = false;
    for (let b = 0; b < d.length; b++) {
      if (!d[b]) continue;
      any = true;
      const i0 = (b % nb) * B, j0 = ((b / nb) | 0) * B;
      for (let j = j0; j < j0 + B; j++) for (let k = j * n + i0, e = k + B; k < e; k++) if (R[k] > h[k]) R[k] = h[k];
    }
    return any;
  }

  // Far views draw the window's chunks from the coarse grid too (at that size the detail cannot be seen, and it
  // saves drawing half a million small triangles). Played chunks bring their coarse ground up to date, one chunk a
  // frame, when their ground differs from how it came in (or from when it was last brought up to date).
  farGround(far, slid) {
    const W = this.win;
    if (!this.farSig) { this.farSig = new Float64Array(16).fill(NaN); this.rr = 0; this.groundFar = false; }
    if (slid) this.farSig.fill(NaN);
    let changed = false;
    if (far !== this.groundFar) {
      this.groundFar = far;
      this.terrain.mesh.visible = !far; this.terrain.water.visible = !far;
      this.far.setShowAll(far);
      changed = true;
      if (far) for (let k = 0; k < 16; k++) this.syncChunk(k);   // all at once on the way out (about 5 ms, once)
    } else if (far) changed = this.syncChunk(this.rr = (this.rr + 1) % 16) || changed;
    return changed;
  }

  syncChunk(k) {
    const W = this.win, sx = k % 4, sz = (k / 4) | 0;
    if (!W.touched[k]) return false;
    const sig = W.signature(sx, sz), was = Number.isNaN(this.farSig[k]) ? W.sig[k] : this.farSig[k];
    if (sig === was) return false;
    this.farSig[k] = sig;
    const s = this.sand;
    this.store.coarseFrom(W.cx0 + sx, W.cz0 + sz, s, s.n, sz * 128 * s.n + sx * 128);
    return true;
  }

  updateIcons(far) {
    const changed = far !== this.farView;
    this.farView = far;
    this.icons.visible = far;
    for (const m of this.fleet) if (m.root) m.root.visible = !far;
    if (far) for (const o of this.hideFar) o.visible = false;
    else if (changed) for (const o of this.hideFar) if (o.isGroup && o.matrixAutoUpdate) o.visible = true;   // the brackets show again by themselves
    if (!far) return changed;
    const size = 60 / this.cam.ppu;   // about 60 CSS pixels on screen
    for (const sp of this.icons.children) {
      const m = sp.userData.machine, p = m.root.position;
      sp.position.set(p.x, p.y + 2.5, p.z);
      sp.scale.set(size, size, 1);
      sp.material.opacity = m.selected ? 1 : 0.92;
    }
    return changed;
  }

  // fresh ground everywhere (the grown-ups' smooth button): the world as the seed makes it
  reset() {
    this.store.reset();
    this.win.loadAll();
    this.terrain.clearMarks();
    this.floraDue = 1;
    if (this.fell) { this.fell.reset(); this.flora.revive(); }
  }

  // stage 3 (main.js, once the extras exist): trees tip over into logs, rocks crack, and the props everyone lifts and
  // breaks are the sandbox's toys and the preserve's logs and rocks together (fell.js)
  addDestruction({ scene, extras, particles, audio }) {
    this.fell = new Destruction({ sand: this.sand, store: this.store, flora: this.flora, fleet: this.fleet, extras, particles, audio, scene });
    return this.fell;
  }

  // the small animals (animals.js, loaded by main.js), each kind in the heart of its own area. They wander there and
  // step aside from the machines; the crew's update carries theirs, and a tap on one gets its happy wiggle.
  addAnimals(mod, { scene, camera, fleet, audio, crew, input, view, playing }) {
    const s = this.sand, st = this.store, Wd = st.world, L = Wd.lake;
    // each kind in the heart of its own area, wherever this seed put it (a few units off the area's middle, as on the
    // usual map), and the ducks halfway down the river
    const at = (name, dx, dz) => { const b = Wd.biomes.find((q) => q.name === name); return { x: b.x + dx, z: b.z + dz }; };
    const RP = Wd.river.pts, mid = RP[Math.floor(RP.length / 2)];
    const areas = [
      { kind: 'meadow', x: -13, z: -22, r: 6 }, { kind: 'meadow', x: 13, z: 30, r: 6 },
      { kind: 'forest', ...at('forest', -4, 2), r: 11 }, { kind: 'jungle', ...at('jungle', 0, -4), r: 10 },
      { kind: 'mountain', ...at('mountain', 0, 13), r: 8 }, { kind: 'canyon', ...at('canyon', -2, 2), r: 10 },
      { kind: 'desert', ...at('desert', -2, 2), r: 10 }, { kind: 'lake', x: L.x, z: L.z, r: 9 },
      { kind: 'beach', x: L.x - L.rx * 0.82, z: L.z - L.rz * 0.82, r: 4 }, { kind: 'river', x: mid[0], z: mid[1], r: 5 },
      { kind: 'swamp', ...at('swamp', 0, 0), r: 8 },
    ];
    const inWin = (x, z) => s.inside(x, z, 0.3);
    const height = (x, z) => (inWin(x, z) ? s.heightAt(x, z) : st.heightAt(x, z));
    const water = (x, z) => (inWin(x, z) ? s.sample(s.w, x, z) : st.waterAt(x, z));
    const inside = (x, z) => x > MAP_X0 + 2 && x < MAP_X1 - 2 && z > MAP_Z0 + 2 && z < MAP_Z1 - 2 && Math.max(Math.abs(x), Math.abs(z)) > YARD;
    const animals = mod.createAnimals({ scene, sand: s, height, water, inside, areas, fleet, audio, camera, view, playing });
    const u0 = crew.update.bind(crew);
    crew.update = (dt, time) => { const b = u0(dt, time); return animals.update(dt, b) || b; };
    const hooks = input.hooks, p0 = hooks.poke;
    hooks.poke = (w) => animals.tap(w) | (p0 ? p0(w) : false);
    if (this.hideFar) this.hideFar.push(animals.group);
    this.animals = animals;
    return animals;
  }

  // quick build lays its scenes out on the sandbox's own grid round the world's middle: only while the window is there
  canBuild() { return true; }   // a plan is laid on the window wherever it is (the window holds still while it is built)

  // memory the preserve keeps (bytes, CPU side), for the test report
  memory() {
    let fine = 0;
    for (const s of this.store.fine.values()) for (const k of ['h', 'm', 'mat', 'under', 'pack', 'top', 'w']) if (s[k]) fine += s[k].byteLength;
    const S = this.store;
    let lattice = 0;
    for (const k of ['H', 'R', 'K', 'U', 'M', 'P', 'S', 'Wm']) lattice += S[k].byteLength * 2;   // and its pristine copy
    let slots = 0;
    for (const sl of this.terrain.slots) for (const k of ['pos', 'nrm', 'col', 'gmat', 'gmat2', 'gmat3', 'gmat4', 'uv', 'wpos', 'wdep', 'wflow']) slots += sl[k].array.byteLength;
    const g = this.far.mesh.geometry;
    let far = 0;
    for (const k in g.attributes) far += g.attributes[k].array.byteLength;
    far += g.index.array.byteLength;
    return { lattice, fineChunks: S.fine.size, fine, windowMeshes: slots, farMesh: far, flora: this.flora.memory(), marks: 1024 * 1024 * 4 };
  }
}

// The yard's stockpiles (row 62), for the crew's haul jobs. The heaps themselves are ordinary loose ground, laid with
// the rest of the world (biomes.js PILES), so a machine digs, scoops and loads them like any other ground and a new
// day (or the smooth button) brings them back full. This only says where they are and how much is left.
//   depot.piles               [{ name, kind, x, z, r }]: kind the ground's kind (materials.js), name 'sand', 'soil',
//                             'gravel' (road base) or 'rock'; r how far its foot reaches from (x, z)
//   depot.kinds()             the kinds the yard holds, by name
//   depot.find(kind, x, z)    the pile of that kind (a name or a kind number) nearest (x, z), or null
//   depot.amount(pile)        world volume still in it (above the yard's level, within its reach), 0 when used up
//   depot.full(pile)          the same when it was laid (amount / full: how much is left, 0..1)
//   depot.scoopAt(pile, x, z) a spot on its side facing (x, z), where a bucket bites in; null when it is used up
export class Depot {
  constructor(sand, store) {
    this.sand = sand; this.store = store;
    this.piles = (store.world.piles || []).map((p) => ({ name: p.name, kind: p.kind, x: p.x, z: p.z, r: p.r }));
    this._full = new Map();
    for (const p of this.piles) this._full.set(p, this.amount(p));
  }
  kinds() { return this.piles.map((p) => p.name); }
  find(kind, x = 0, z = 0) {
    let best = null, bd = Infinity;
    for (const p of this.piles) {
      if (p.kind !== kind && p.name !== kind) continue;
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }
  full(p) { return this._full.get(p) || 0; }
  // the volume above the yard's level within its reach: the live ground in the sim window, the saved ground elsewhere
  amount(p) {
    const s = this.sand, R = p.r + 0.5;
    if (s.inside(p.x, p.z, R)) {
      const [ci, cj] = s.toCell(p.x, p.z), rc = R / s.dx, n = s.n;
      let v = 0;
      for (let j = Math.max(0, Math.floor(cj - rc)), j1 = Math.min(n - 1, Math.ceil(cj + rc)); j <= j1; j++)
        for (let i = Math.max(0, Math.floor(ci - rc)), i1 = Math.min(n - 1, Math.ceil(ci + rc)); i <= i1; i++) {
          if ((i - ci) ** 2 + (j - cj) ** 2 > rc * rc) continue;
          const d = s.h[j * n + i] - BASE;
          if (d > 0) v += d;
        }
      return v * s.dx * s.dx;
    }
    const st = 0.25;
    let v = 0;
    for (let z = p.z - R; z <= p.z + R; z += st) for (let x = p.x - R; x <= p.x + R; x += st) {
      if ((x - p.x) ** 2 + (z - p.z) ** 2 > R * R) continue;
      const d = this.store.heightAt(x, z) - BASE;
      if (d > 0) v += d;
    }
    return v * st * st;
  }
  scoopAt(p, x, z) {
    if (!p || this.amount(p) < 0.05 * this.full(p)) return null;
    const dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz) || 1;
    return { x: p.x + dx / d * p.r * 0.6, z: p.z + dz / d * p.r * 0.6 };
  }
}

// a machine's tray picture on a round white badge, as a texture (drawn when the picture has loaded)
function iconTexture(svg, done) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const g = c.getContext('2d');
  if (!g || typeof Image === 'undefined') return tex;
  const img = new Image();
  img.onload = () => {
    g.clearRect(0, 0, 128, 128);
    g.fillStyle = 'rgba(42,33,24,0.35)'; g.beginPath(); g.arc(64, 68, 58, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#fff8ec'; g.strokeStyle = '#2a2118'; g.lineWidth = 6;
    g.beginPath(); g.arc(64, 62, 56, 0, Math.PI * 2); g.fill(); g.stroke();
    g.drawImage(img, 22, 20, 84, 84);
    tex.needsUpdate = true;
    if (done) done();
  };
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  return tex;
}

const now = typeof process !== 'undefined' && process.hrtime ? () => Number(process.hrtime.bigint()) / 1e6 : () => performance.now();
