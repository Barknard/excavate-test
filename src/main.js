import {Supplies,sitePanel} from './supplies.js';
import {Environment} from './environment.js';
import {WorkGuides} from './guides.js';
import {Lifts} from './lifts.js';
import {openStore} from './site-store.js';
import {capture,restore} from './site.js';
import { resetStreams } from './framework/streams.js';
// Excavate: wires the sand, the machines, the hand tools, the light and the touch handling together.
import * as THREE from 'three';
import { Sand, BED } from './sim.js';
import { Terrain } from './terrain.js';
import { waterWakes } from './waterlook.js';
import { SurfaceScatter } from './scatter.js';
import { Excavator } from './excavator.js';
import { Particles } from './particles.js';
import { Audio } from './audio.js';
import { Ambience } from './ambience.js';
import { Scenery } from './scenery.js';
import { Hose } from './hose.js';
import { materialPicker } from './palette.js';
import { scanLevel } from './earthlook.js';
import {flowReady} from './framework/flow.js';
import { accelerator } from './framework/kernel.js';
import { Quality } from './framework/quality.js';
import { LAMPS } from './lights.js';
import { World } from './framework/world.js';
import { registerVehicle, spawnVehicle } from './framework/fleet.js';
import { createFleet } from './vehicles.js';
import './feller.js';   // the feller buncher joins the preserve's machines (it lives in a file of its own)
import { Toolbar } from './toolbar.js';
import { Daylight } from './daylight.js';
import { Input, SIZES, TOOLS } from './input.js';
import { Store, ParentPanel } from './parent.js';
import { BUILD, BUILD_LABEL, BADGE } from './version.js';
import { Marker } from './marker.js';
import { StopSign } from './stopsign.js';
import { JobRing } from './jobring.js';
import { Goodnight } from './goodnight.js';
import { mobileControls } from './mobile.js';
import { FullScreen } from './fullscreen.js';
import { HomeTaps } from './homescreen.js';
import { Extras } from './extras.js';
import { TowerCrane } from './crane.js';
import { Builder } from './build.js';
import { Crew } from './crew.js';
import { Radio } from './radio.js';
import { Foreman } from './foreman.js';
import { Teams } from './teamup.js';   // teams: a ring in the team's colour under each machine, and its unload flag
import { track as trackRegions } from './region.js';
import { PRESERVE, PRESERVE_SPAN, Preserve } from './preserve.js';   // the Nature Preserve (hidden address ?preserve=1)
import { Weather } from './weather.js';   // weather hook: clouds, showers that make puddles, sunny spells that dry them
import { playlog } from './playlog.js';   // row 64: frame times, draw calls, stuck machines and errors, saved from the parent panel

// Keep startup responsive during regional generation. Hidden tabs can finish too.
import {preserveSeed} from './preserve.js';
import {ChunkStore} from './chunks.js';
function phase(p,label){
  window.__loadStep?.(p,label);
  return new Promise(resolve=>setTimeout(resolve,0));
}
import {earthMaps} from './earthlook.js';
import {prepareScans} from './strata.js';
import { loadLivery } from './livery.js';
await loadLivery();
await phase(.18,'Preparing the site');
earthMaps();
const bedMaps=prepareScans();
const N = PRESERVE ? 512 : 768, SIZE = PRESERVE ? 64 : 128, DEPTH = 0.9 + BED;
// every new sandbox is a different one (?seed=123 in the address brings one back, for tests)
const URL_SEED = (() => { const m = /[?&]seed=(\d+)/.exec(location.search || ''); return m ? +m[1] : 0; })();
const newRandSeed = () => {
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const a = new Uint32Array(1);
    crypto.getRandomValues(a);
    return 1 + (a[0] % 2147483000);
  }
  return 1 + Math.floor(Math.random() * 2147483000);
};
const checkpoints=openStore(PRESERVE?'preserve':'sandbox',new URLSearchParams(location.search).has('seed'));
let prior=await checkpoints.load();
const SEED = URL_SEED || prior?.seed || newRandSeed();
resetStreams(SEED);
const H = SIZE / 2;
let parkingSeed=SEED;
function parkingRandom() {
  parkingSeed=(Math.imul(1664525,parkingSeed)+1013904223)>>>0;
  return parkingSeed/4294967296;
}
const CLOSE_SPAN = 16;     // world units across the shorter side of the screen in close-up view (zoom changes it)
const MIN_SPAN = 6, MAX_SPAN = PRESERVE ? PRESERVE_SPAN : SIZE * 1.5;
const LAYOUT = 5;          // bump when the world changes size, so old saved zoom and sand are left behind
const AZ = Math.PI / 4;

const store = new Store();
if (store.data.layout !== LAYOUT) { store.data.layout = LAYOUT; store.data.sand = null; store.data.span = CLOSE_SPAN; store.data.brush = 'L'; store.save(); }
const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
// sharpness: at most 2x, and no more than about 4.2 million pixels drawn (a big iPad Pro stays smooth)
const quality = new Quality(navigator.maxTouchPoints > 0);
const tier = () => ['0','1','2'].includes(store.data.quality) ? +store.data.quality : quality.level;
const dprCap = () => Math.min(window.devicePixelRatio || 1, 2, Math.max(.75, Math.sqrt([1.35e6,2.6e6,4.2e6][tier()] / (window.innerWidth * window.innerHeight))));
let dpr = dprCap();
renderer.setPixelRatio(dpr);

const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 260);

if(new URLSearchParams(location.search).get('benchFlow')==='1')await Promise.race([flowReady,new Promise(resolve=>setTimeout(resolve,220))]);
const sand = new Sand(N, SIZE);
accelerator.water=sand.nativeFlow?'wasm':'js';
trackRegions(sand);   // painted areas lie over the sand where it is (the preserve's window moves)
// Retire pre-site preferences without touching the versioned checkpoints.
if (store.data.sand || store.data.extras) { store.data.sand = null; store.data.extras = null; store.save(); }
const savedSand = false;
if (!savedSand) { sand.roughSeed(SEED); sand.fill(DEPTH, SEED); }   // the soft and hard patches follow the seed too
const audio = new Audio();
audio.setVolume(store.data.volume);
const particles = new Particles(sand);
particles.audio = audio;   // row 69: worked-ground looks also make their touch sound (the preserve sets it again in fell.js)
// the preserve lays its big map under the sand and slides the sand over it as a window; its terrain draws both
// river rework: no seed passed, so the preserve picks a new random world each visit (?seed=123 brings one back)
import {pileRecipes,seedYard} from './biomes.js';
import {Depot} from './preserve.js';
// Exercise hydraulic flux, wet-dry edges and saturated settling before
// control passes to the player, without touching the playable world.
await phase(.19,'Preparing water flow');
{
  const probe=new Sand(96,12);
  probe.h.fill(DEPTH);
  probe.addWater(0,0,1.4,24);
  for(let i=0;i<18;i++)probe.step(1/60);
}
const regionSeed=PRESERVE?SEED:0;
const prepared=PRESERVE?await ChunkStore.prepare(regionSeed,p=>
  phase(.2+p*.51,p<.4?'Mapping the valley':p<.73?'Mapping rock layers':'Setting shorelines and soil'),
  !/[?&]classic=1(&|$)/.test(location.search)):null;
await phase(.72,'Shaping the yard');
const preserve = PRESERVE ? new Preserve({ sand,seed:regionSeed,prepared }) : null;
const piles=preserve?.store.world.piles || [];
function seedSandboxYard(seed){
  piles.splice(0,piles.length,...pileRecipes(seed));
  sand.binBase=new Float32Array(sand.h.length);
  // Grade just the parking strips and two through-loading lanes. Leave the
  // geological patches in the open play court and between bays untouched.
  for(let j=0;j<sand.n;j++)for(let i=0;i<sand.n;i++){
    const x=Math.abs((i+.5)*sand.dx-H)/2,z=Math.abs((j+.5)*sand.dx-H)/2;
    const side=Math.max(x,z),along=Math.min(x,z);
    if(!((z>22.1 && z<30.8 && x<24)||(Math.abs(side-18)<3.35 && along<20.4)))continue;
    const k=j*sand.n+i;
    sand.h[k]=DEPTH;sand.setWaterCell(k,0);sand.m[k]=.06;sand.setGround(k,2);sand.pack[k]=198;
  }
  seedYard(sand,sand.n,0,-sand.size/2,-sand.size/2,sand.n,sand.dx,piles,DEPTH);
}
function sandboxDepot(){return new Depot(sand,{world:{piles},heightAt:(x,z)=>sand.heightAt(x,z)});}
if(!preserve)seedSandboxYard(SEED);
let activeSeed = preserve ? preserve.seed : SEED;
const buildBadge = document.createElement('div');
buildBadge.id = 'build-badge';
buildBadge.style.cssText = 'position:fixed;top:14px;right:198px;z-index:6;pointer-events:none;padding:3px 8px;border-radius:999px;background:rgba(42,33,24,0.8);color:#fff8ec;font:700 12px/1.2 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:0.02em;backdrop-filter:blur(4px);';
document.body.appendChild(buildBadge);
function updateBadge() {
  buildBadge.textContent = `${BADGE} · ${PRESERVE?'Preserve':'Sandbox'} · #${activeSeed}`;
  if (typeof window !== 'undefined' && window.excavate) window.excavate.seed = activeSeed;
}
updateBadge();
const terrain = preserve ? preserve.terrain : new Terrain(sand);
sand.originalGrade=terrain.ref||terrain.grade;
const scatter = new SurfaceScatter(sand);
const scenery = preserve ? { group: { visible: false }, update: () => false, coneAt: () => null, hitPoints: () => [] } : new Scenery(SIZE);
const hose = new Hose(preserve ? { sand, audio, particles, x: -19.5, z: 19.5, y: sand.heightAt(-19.5, 19.5) - 0.1, dir: new THREE.Vector3(1, 0, -1).normalize() } : { sand, audio, particles });
const wellCollars = new THREE.Group();
const springStoneGeo = new THREE.DodecahedronGeometry(0.14, 0);
const springStoneMats = [
  new THREE.MeshPhongMaterial({ color: 0x6f7378, flatShading: true, shininess: 14 }),
  new THREE.MeshPhongMaterial({ color: 0x857f76, flatShading: true, shininess: 12 }),
  new THREE.MeshPhongMaterial({ color: 0x5c6066, flatShading: true, shininess: 16 }),
];
sand.onUserSpring = (x, z) => {
  while (wellCollars.children.length >= 8) wellCollars.remove(wellCollars.children[0]);
  const g = new THREE.Group();
  const baseAng = Math.random() * Math.PI * 2;
  for (let i = 0; i < 7; i++) {
    const ang = baseAng + (i / 7) * Math.PI * 2 + (Math.random() - 0.5) * 0.28;
    const rad = 0.48 + (Math.random() - 0.5) * 0.10;
    const sx = x + Math.cos(ang) * rad;
    const sz = z + Math.sin(ang) * rad;
    const sy = sand.heightAt(sx, sz) - 0.03;
    const stone = new THREE.Mesh(springStoneGeo, springStoneMats[i % springStoneMats.length]);
    stone.position.set(sx, sy, sz);
    stone.scale.set(0.85 + Math.random() * 0.55, 0.55 + Math.random() * 0.35, 0.8 + Math.random() * 0.5);
    stone.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
    stone.castShadow = true;
    stone.receiveShadow = true;
    g.add(stone);
  }
  wellCollars.add(g);
  wakeRender();
};
registerVehicle('excavator', { cls: Excavator, spec: { kind: 'excavator', steer: 'track' }, actions: ['drive','dig','carry','dump'] });
registerVehicle('crane', { cls: TowerCrane, spec: { kind: 'crane' }, actions: ['lift'] });
import { planDepot, paintDepot, buildBins, binFinder } from './depot.js';
import { Meadow } from './machines/bramble.js';

function centralSpot(radius,other) {
  for(let i=0;i<600;i++) {
    const a=parkingRandom()*Math.PI*2,d=2.8+parkingRandom()*(i<100?3.3:9);
    const x=Math.cos(a)*d,z=Math.sin(a)*d;
    if(other && Math.hypot(x-other.x,z-other.z)<6.8) continue;
    if(sand.keepOff?.(x,z,radius) || sand.sample(sand.w,x,z)>.012) continue;
    if(piles.length && Math.max(Math.abs(x),Math.abs(z))>7.5)continue;
    if(piles.some(p=>Math.hypot(x-p.x,z-p.z)<p.r+radius)) continue;
    return {x,z,heading:parkingRandom()*Math.PI*2};
  }
  return {x:other?4:-4,z:0,heading:0};
}
const bays=planDepot(sand,parkingRandom,preserve || /[?&]newmachines=1/.test(location.search)?24:20,piles);
const HOME=bays.pop() || centralSpot(3);
await phase(.81,'Parking the fleet');
const excavator = spawnVehicle('excavator', { sand, audio, particles, terrain, home: { ...HOME } });
import {FleetMind} from './fleetmind.js';
import {transportPanel} from './transportpanel.js';
const fleet = [excavator];
fleet.mind=new FleetMind(fleet);
excavator.fleet = fleet;
// the tower crane stands in the middle of the sandbox (second in the tray); placed first so the others park clear of it.
// Each start reserves separate clear sites for the mast and digging arm.
const crane = spawnVehicle('crane', { sand, audio, particles, fleet, dotTexture: particles.dotTexture, home: centralSpot(2.5,HOME) });
fleet.push(crane);
createFleet({ sand, audio, particles, terrain, fleet, dotTexture: particles.dotTexture, around: HOME, random:parkingRandom, piles, bays });
// Prepare one fully assembled machine at a time while the intro is open.
// Reuse these hulls for suspension and moving tool contacts.
for(const [i,m] of fleet.entries()){
  if(!m.prepareContacts)continue;
  await phase(.82+.08*i/fleet.length,'Checking vehicle clearances');
  m.prepareContacts();
}
const nursery=fleet.find(m=>m.kind==='bramble');
if(nursery) nursery.meadow=new Meadow(scene,sand);
particles.grains.setFleet(fleet);   // row 67: flung grains bounce off machine bodies from the first dig, not only after the first pour
if (preserve) preserve.setupFleet(fleet);
else fleet.depot=sandboxDepot();
buildBins(scene,piles);
const refreshDepot=paintDepot(scene,sand,fleet);
for (const m of fleet) m.startHome = { ...m.home };
const marker = new Marker(sand);
fleet.onTeam = (a, b) => { marker.link(a, b); wakeRender(); };
const teams = new Teams({ sand, fleet }); scene.add(teams.group);   // teams (teamup.js)   // a soft dotted line when one machine calls another to help
const daylight = new Daylight(scene, SIZE);
daylight.sunlight = store.data.sunlight || 'auto';
daylight.sessionLength = store.data.minutes * 60;
// toys in the sand, castles, a seagull, crabs, a worker, mud and the odd shower
const extras = new Extras({ sand, fleet, particles, audio, daylight, view: viewInfo, asleep: () => input.asleep });
extras.load(savedSand ? store.data.extras : null);
const atlas=fleet.find(m=>m.kind==='mobilecrane');
atlas.extras=extras;
const liftNote=document.createElement('div');
liftNote.style.cssText='position:fixed;top:81px;left:50%;transform:translateX(-50%);pointer-events:none;max-width:92vw;background:#212930ed;color:#ffedbe;padding:10px 16px;border-radius:14px;font:600 15px system-ui;z-index:9';
liftNote.hidden=true;document.body.appendChild(liftNote);
let liftTimer;
atlas.note=msg=>{clearTimeout(liftTimer);liftNote.textContent=msg;liftNote.hidden=false;liftTimer=setTimeout(()=>liftNote.hidden=true,4100);};
fleet.tell=(msg,m)=>atlas.note((m?.label?m.label+' · ':'')+msg);
crane.props = extras;   // the rocks, sticks and toys it can hook on to
if (preserve) preserve.addDestruction({ scene, extras, particles, audio });   // the preserve: trees tip into logs, rocks crack (fell.js)
// quick build: a picked scene (lake, road, hill, ...) is laid out in front of the camera and the fleet builds it (build.js)
const builder = new Builder({ sand, extras, fleet, audio, depth: DEPTH, camera, canvas });
scene.add(builder.group);
import {RoadJob} from './roadjob.js';
const road=new RoadJob(sand,fleet,scene);
const supplies=new Supplies(sand,fleet);
const lifts=fleet.lifts=new Lifts(fleet,scene);
builder.road=({pts})=>{
  if(builder.work.active || preserve?.win.busy){road.tell('Wait for the current work to finish');return false;}
  return road.start(pts,road.selected);
};
builder.roadProject=road;
// the site crew strolling about, and the machines' walkie-talkie chatter (team.js and the radio's own watch call it)
const sitePlaying = () => daylight.running && !daylight.over && !daylight.paused && !input.asleep;
const crew = new Crew({ sand, fleet, extras, view: viewInfo, playing: sitePlaying });
const radio = new Radio({ audio, camera, canvas, fleet, crew, playing: () => sitePlaying() && !panel.isOpen });
const ambience = new Ambience({ audio, sand, daylight, focus: () => cam.target, zoom: () => cam.span,
  world: preserve ? preserve.store.world : null, base: preserve ? preserve.yard.y : BED });   // wind, water, sea, birds
fleet.radio = radio;
// the site boss: orders the work in phases, runs the trucks' line at the digger, keeps the swing zone clear (foreman.js)
const foreman = new Foreman({ sand, fleet });
fleet.foreman = foreman;
scene.add(crew.group);
// weather hook: the slow cycle of clear, cloudy, a shower and a sunny spell (weather.js); it drives extras' shower.
// zoom: how far out the camera is (clouds only show far out); drawing: whether the picture was drawn last frame.
const weather = new Weather({ scene, sand, extras, daylight, terrain, preserve, playing: sitePlaying,
  zoom: () => (cam.view === 'whole' ? 1e3 : cam.span), drawing: () => quiet <= 30 });

scene.add(terrain.mesh, terrain.water, scatter.group, particles.points, particles.grains.mesh, particles.waterfx.group, marker.group, extras.group, hose.group, wellCollars);
if (!preserve) scene.add(scenery.group);
for (const m of fleet) { scene.add(m.root); m.root.userData.machine = true; m.root.userData.lightRadius = m.kind === 'crane' ? 0.42 : Math.min(m.halfSize?.x || 1, 1.2) * 0.86; }
// The scene's matrices are brought up to date by hand just before drawing (see drawScene), so a sleeping machine's
// hundreds of parts are not recomputed every frame while another machine works.
scene.matrixWorldAutoUpdate = false;
function drawScene() {
  for (const c of scene.children) {
    const u = c.userData;
    if (u.machine) {
      const p = c.position, r = c.rotation;
      const sig = p.x + p.y * 3.1 + p.z * 7.3 + r.x * 11.7 + r.y * 13.9 + r.z * 17.3;
      if (!u.busy && u.sig === sig && u.drawn > 1) continue;
      u.sig = sig; u.drawn = u.busy ? 0 : (u.drawn || 0) + 1;
    }
    c.updateMatrixWorld();
  }
  LAMPS.focus = cam.follow?.root || null;
  LAMPS.reduced = !!store.data.reduced;
  LAMPS.haze = Math.min(1, (weather.rain * 0.65) + (cam.follow?.work || 0) * 0.35);
  renderer.render(scene, camera);
}
scene.fog = new THREE.Fog(0xcfe3ea, 90, 150); // a soft haze far away, so the edges of the world melt into the sky
terrain.contour.value = store.data.contours === false ? 0 : 1;

// a ring under the mouse that shows how wide the brush is (mouse only; fingers cover it anyway)
const guides=new WorkGuides(scene);
const RING_N = 64;
const ringGeo = new THREE.BufferGeometry();
ringGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(RING_N * 3), 3).setUsage(THREE.DynamicDrawUsage));
const ring = new THREE.LineLoop(ringGeo, new THREE.LineBasicMaterial({ color: 0x2a2118, transparent: true, opacity: 0.55, depthTest: false }));
ring.renderOrder = 5; ring.frustumCulled = false; ring.visible = false;
scene.add(ring);
let ringKey = '';
function updateRing() {
  const h = input.hover, hint = input.workHint;   // hint: a machine that only works some ground, can it here (input.js)
  if (!h || panel.isOpen || !(input.tool || hint !== null)) { const was = ring.visible; ring.visible = false; return was; }
  const r = input.tool ? input.brushR : input.paintR();
  const key = h.x.toFixed(3) + h.z.toFixed(3) + r + sand.frame + hint;
  ring.material.color.setHex(input.tool ? 0x2a2118 : hint ? 0x2f9e44 : 0xd8402f);   // green: it can work here, red: it can't
  if (key === ringKey && ring.visible) return false;
  ringKey = key;
  const a = ringGeo.attributes.position.array;
  for (let k = 0; k < RING_N; k++) {
    const t = k / RING_N * Math.PI * 2, x = h.x + Math.cos(t) * r, z = h.z + Math.sin(t) * r;
    a[k * 3] = x; a[k * 3 + 1] = (sand.inside(x, z) || sand.far ? sand.heightAt(x, z) : 0) + 0.02; a[k * 3 + 2] = z;
  }
  ringGeo.attributes.position.needsUpdate = true;
  ring.visible = true;
  return true;
}

// ---------------- selection box ----------------
// Thick corner brackets around the selected machine, in its own frame. Row 51 (Eddie: "fix the selection box so i
// don't see the far corners through the vehicles"): the brackets are depth-tested like any solid thing, drawn after
// everything solid (transparent, high render order), so a corner behind the machine's body, its bed or anything else
// is hidden and only the corners in view show. They write no depth, so the dark rim and the light core never hide each
// other; a small depth pull (polygonOffset) keeps the bottom corners from sinking into the sand they stand on.
const selBox = new THREE.Group();
selBox.matrixAutoUpdate = false; selBox.visible = false; selBox.renderOrder = 20;
const selMat = (color) => new THREE.MeshBasicMaterial({ color, transparent: true, depthTest: true, depthWrite: false, fog: false,
  polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 });
const selMats = [selMat(0x2a2118), selMat(0xfff3c4)];
let selFor = null, selT = 0;
const selLocal = new THREE.Matrix4(), selQ = new THREE.Quaternion(), ONE = new THREE.Vector3(1, 1, 1);
function bracketGeometry(hx, hy, hz, t, floorOnly = false) {
  // 8 corners, each with three arms running along the box edges
  const pos = [];
  const bar = (x0, y0, z0, x1, y1, z1) => {
    const a = [Math.min(x0, x1) - t, Math.min(y0, y1) - t, Math.min(z0, z1) - t], b = [Math.max(x0, x1) + t, Math.max(y0, y1) + t, Math.max(z0, z1) + t];
    const v = (i) => [i & 1 ? b[0] : a[0], i & 2 ? b[1] : a[1], i & 4 ? b[2] : a[2]];
    for (const f of [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]]) {
      const [p, q, r, s] = f.map(v);
      pos.push(...p, ...q, ...r, ...p, ...r, ...s);
    }
  };
  const L = Math.min(hx, hz) * 0.55, Ly = hy * 0.3;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (const top of floorOnly ? [0] : [0, 1]) {
    const x = sx * hx, z = sz * hz, y = top ? hy : 0.1, dy = top ? -Ly : Ly;   // the bottom ones sit on the ground, not in it
    bar(x, y, z, x - sx * L, y, z);
    bar(x, y, z, x, y, z - sz * L);
    bar(x, y, z, x, y + dy, z);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return g;
}
function buildSelBox(m) {
  for (const c of [...selBox.children]) { c.geometry.dispose(); selBox.remove(c); }
  selFor = m; selT = 0;
  if (!m) { selBox.visible = false; return; }
  const hs = m.halfSize || { x: 1.3, y: 2.2, z: 2.2 }, pad = 0.22;
  // Leave the suspended core and the rotating rings clear in the close camera.
  const hover = m.kind === 'strata';
  const outer = new THREE.Mesh(bracketGeometry(hs.x + pad, hs.y + pad, hs.z + pad, hover ? .06 : .09, hover), selMats[0]);
  const inner = new THREE.Mesh(bracketGeometry(hs.x + pad, hs.y + pad, hs.z + pad, hover ? .032 : .045, hover), selMats[1]);
  outer.renderOrder = 20; inner.renderOrder = 21;
  for (const o of [outer, inner]) { o.frustumCulled = false; selBox.add(o); }
  selBox.visible = true;
}
const stopSign = new StopSign({ camera, canvas, onDone() { audio.tock(); select(null); }, onStop(m) {
  builder.release(m, false);   // a machine building a scene stops building it (the build goes on without it)
  if(fleet.environment?.stop(m)){wakeRender();return;}
  if(m.vehicleLift){lifts.stop(m);wakeRender();return;}
  if(m.rigLock){atlas.note('Vehicle reserved for a lift');return;}
  if(m.transport?.locked)m.transport.stow();
  m.stopNow();
  if (input.machine === m) marker.cancel();
  audio.tock();
  wakeRender();
} });
const _top = new THREE.Vector3();
function updateSelBox(dt) {
  if (!selFor) { stopSign.update(null); jobRing.update(null); return false; }
  const m = selFor, o = m.boxOffset || { x: 0, y: 0, z: 0 };
  m.root.updateMatrixWorld();
  m.root.matrixWorld.decompose(_p, selQ, _s);
  selLocal.compose(_p, selQ, ONE);
  selBox.matrix.copy(selLocal).multiply(_t.makeTranslation(o.x, o.y, o.z));
  selBox.matrixWorldNeedsUpdate = true;
  selBox.visible = !input.asleep && !cam.perspective;
  // the stop sign sits just above the top of the box
  const hs = m.halfSize || { x: 1.3, y: 2.2, z: 2.2 };
  _top.set(o.x, hs.y + 0.5, o.z).applyMatrix4(selLocal);
  stopSign.update(m, _top, !input.asleep && !panel.isOpen && m.isAwake(), !input.asleep && !panel.isOpen);   // (row 93) the X shows while waking too
  // the job ring (jobring.js) round the box, beside the stop sign; not in the whole-site view, where it would crowd
  jobRing.update(m, selBox.matrix, { x: hs.x + 0.22, y: hs.y + 0.22, z: hs.z + 0.22 }, !input.asleep && !panel.isOpen && cam.view !== 'whole');
  // a gentle glow for a moment after picking, then steady (no flashing)
  selT += dt;
  const pulse = selT < 2.4 ? 0.5 + 0.5 * Math.cos(selT * Math.PI * 1.25) : 1;
  selMats[1].opacity = 0.75 + 0.25 * pulse; selMats[0].opacity = 0.5 + 0.2 * pulse;
  return selT < 2.6;   // after that it only moves when its machine does, and the machine keeps the picture drawing
}
const _p = new THREE.Vector3(), _s = new THREE.Vector3(), _t = new THREE.Matrix4();
scene.add(selBox);

// ---------------- camera ----------------
const depotView=preserve && /[?&]depot=1/.test(location.search);
const cam = {
  target: new THREE.Vector3(0, BED + 0.5, 0),
  vel: new THREE.Vector3(),
  ppu: 50,           // CSS pixels per world unit
  view: !depotView && store.data.view === 'whole' ? 'whole' : 'close',
  span: depotView ? CLOSE_SPAN : THREE.MathUtils.clamp(+store.data.span || CLOSE_SPAN, MIN_SPAN, MAX_SPAN),
  elev: 0.7, perspective: false,
  follow: null,      // the machine the camera keeps in view, until someone looks around by hand
};

const lens = new THREE.PerspectiveCamera(43, 1, .12, 260);
const cameraBtn = document.createElement('button');
cameraBtn.id = 'cameraBtn';
cameraBtn.classList.toggle('inPreserve',!!preserve);
cameraBtn.innerHTML = '<svg width="32" height="32" viewBox="0 0 32 32" stroke="#2a2118" stroke-width="2.7" fill="none" stroke-linejoin="round"><path d="M3 10h6l3-5h8l3 5h6v16H3Z"/><circle cx="16" cy="17" r="6" fill="#83c9d2"/><path d="M23 13h3"/></svg>';
document.body.appendChild(cameraBtn);
let savedView;
cameraBtn.onclick = () => {
  if (cam.perspective) {
    cam.perspective = false;
    cam.view = savedView.view;
    cam.span = savedView.span;
  } else {
    savedView = { span:cam.span, view:cam.view };
    cam.perspective = true;
    cam.view = 'close';
    cam.span = 9.5;
    const subject = fleet.find(m=>m.selected) || cam.follow;
    if (subject) {
      cam.follow = subject;
      cam.target.x = subject.root.position.x;
      cam.target.z = subject.root.position.z;
    }
  }
  cam.vel.set(0,0,0);
  layoutCamera();
  audio.tock();
};

function layoutCamera() {
  const w = window.innerWidth, h = window.innerHeight;
  // a new screen size (rotating, resizing a window) gets its own pixel budget
  const level = scanLevel.value = LAMPS.quality = tier();
  const shadow = daylight.sun.shadow, pixels = [1024,1536,2048][level];
  if (shadow.mapSize.x !== pixels) {
    shadow.mapSize.set(pixels,pixels);
    shadow.map?.dispose();
    shadow.map = null;
    shadow.needsUpdate = true;
  }
  const want = Math.max(.65, dprCap() - (store.data.quality === 'auto' ? quality.drop : 0));
  if (Math.abs(want - dpr) > 1e-3) { dpr = want; renderer.setPixelRatio(dpr); }
  // Projection changes do not need a new WebGL drawing buffer.
  if(canvas.width!==Math.floor(w*dpr)||canvas.height!==Math.floor(h*dpr))renderer.setSize(w,h,false);
  canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
  if (cam.view === 'whole') cam.perspective = false;
  terrain.contour.value = cam.perspective || store.data.contours === false ? 0 : 1;
  cameraBtn.setAttribute('aria-pressed',String(cam.perspective));
  cameraBtn.title = cam.perspective ? 'Return to overhead view' : 'Close perspective view';
  cameraBtn.setAttribute('aria-label',cameraBtn.title);
  const aspect = w / h;
  if (cam.view === 'whole') {
    cam.elev = THREE.MathUtils.clamp(Math.asin(Math.min(1, 1 / aspect)), THREE.MathUtils.degToRad(30), THREE.MathUtils.degToRad(55));
    const across = preserve ? preserve.across : SIZE * Math.SQRT2 + 1.2;   // diamond width on screen (the preserve: its whole map)
    const tall = across * Math.sin(cam.elev) + 2.2 * Math.cos(cam.elev) + 1.0;
    cam.ppu = Math.min(w / across, h / tall);
  } else {
    cam.elev = THREE.MathUtils.degToRad(cam.perspective ? 28 : 40);
    // on a phone the same zoom shows a little less of the site, so the machines stay big enough for small fingers
    const near = THREE.MathUtils.clamp(Math.min(w, h) / 700, 0.62, 1);
    cam.ppu = Math.min(w, h) / (cam.span * near);
  }
  const hw = w / 2 / cam.ppu, hh = h / 2 / cam.ppu;
  camera.left = -hw; camera.right = hw; camera.top = hh; camera.bottom = -hh;
  // Ray picking, input, audio and HUD keep the same reference and framing dimensions.
  camera.isPerspectiveCamera = cam.perspective;
  camera.isOrthographicCamera = !cam.perspective;
  if (cam.perspective) {
    lens.aspect = aspect;
    lens.updateProjectionMatrix();
    camera.projectionMatrix.copy(lens.projectionMatrix);
    camera.projectionMatrix.elements[9] = -.26; // leave room for the tool tray
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  } else camera.updateProjectionMatrix();
  particles.uniforms.uScale.value = cam.ppu * renderer.getPixelRatio();
  particles.waterfx.uniforms.uScale.value = cam.ppu * renderer.getPixelRatio();
  const r = cam.view === 'whole' ? (preserve ? Math.min(preserve.across * 0.55, 110) : H * 1.5 + 3) : Math.max(hw, hh) * 1.25 + 3;
  daylight.setExtent(r);
  // haze only far beyond what is on screen, so the far edges melt away
  const reach = Math.max(hw, hh / Math.sin(cam.elev));
  scene.fog.near = cam.view === 'whole' ? 1e4 : 82 + reach * 0.9;
  scene.fog.far = cam.view === 'whole' ? 2e4 : scene.fog.near + 30 + reach;
  clampTarget(cam.target);
  placeCamera();
  wakeRender();
}

function placeCamera() {
  const t = cam.view === 'whole' ? (preserve ? preserve.middle : new THREE.Vector3(0, BED + 0.5, 0)) : cam.target;
  const D = cam.perspective ? camera.top / Math.tan(lens.fov*Math.PI/360) : 80;
  const highland=preserve?.store.runoff && cam.view!=='whole';
  const aim = cam.perspective || highland ? t.clone() : t;
  if(highland && !cam.perspective){
    const h=preserve.store.heightAt(t.x,t.z);
    aim.y=Math.max(BED+.5,h+.5);
    cam.elev=THREE.MathUtils.degToRad(40+21*THREE.MathUtils.smoothstep(h,16,84));
    scene.fog.near=92+cam.span*.85;
    scene.fog.far=scene.fog.near+78;
  }
  if (cam.perspective) {
    aim.y = sand.heightAt(t.x,t.z) + 1.1;
    scene.fog.near = D+8;
    scene.fog.far = D+45;
  }
  camera.position.set(t.x + Math.sin(AZ) * Math.cos(cam.elev) * D, aim.y + Math.sin(cam.elev) * D, t.z + Math.cos(AZ) * Math.cos(cam.elev) * D);
  if (cam.perspective && sand.inside(camera.position.x,camera.position.z)) camera.position.y = Math.max(camera.position.y,sand.heightAt(camera.position.x,camera.position.z)+1);
  camera.lookAt(aim);
  camera.updateMatrixWorld();
  if (!cam.perspective) snapToPixels();
  snapShadowFocus(t.x, t.z);
}

// Row 15 (Eddie: "when i right click drag camera, the game has this weird artifacting"). Dragging or following moves
// the camera by fractions of a screen pixel (any pixel ratio that is not a whole number, as a desktop's 125% or 150%
// or the pixel budget gives, and every frame of the follow spring). The ground's fine grain (terrain.js: a speckle much
// smaller than a pixel when zoomed out) is sampled afresh at each new fraction, so it sparkled and crawled like TV
// static while the view moved. The drawn camera now sits on whole drawing-buffer pixels: the ground slides by whole
// pixels and its grain stays put. It is less than a pixel from where the camera wants to be, so nothing else changes.
const _ax = new THREE.Vector3(), _ay = new THREE.Vector3();
function snapToPixels() {
  const bw = canvas.width, bh = canvas.height;
  if (!(bw > 0 && bh > 0)) return;
  const pw = (camera.right - camera.left) / bw, ph = (camera.top - camera.bottom) / bh;
  _ax.setFromMatrixColumn(camera.matrixWorld, 0); _ay.setFromMatrixColumn(camera.matrixWorld, 1);
  const a = camera.position.dot(_ax), b = camera.position.dot(_ay);
  camera.position.addScaledVector(_ax, Math.round(a / pw) * pw - a).addScaledVector(_ay, Math.round(b / ph) * ph - b);
  camera.updateMatrixWorld();
}
// The same for the sun's shadow map, which follows the view: its middle moves in whole shadow-map texels, so the
// shadows' edges do not swim while the view is dragged. The middle stays on the ground and moves less than a texel.
const _L = new THREE.Vector3(), _UP = new THREE.Vector3(0, 1, 0);
function snapShadowFocus(x, z) {
  const sun = daylight.sun, sc = sun.shadow.camera;
  _L.subVectors(sun.position, sun.target.position);
  const texel = (sc.right - sc.left) / (sun.shadow.mapSize.x || 2048);
  if (_L.lengthSq() < 1e-6 || !(texel > 0)) { daylight.setFocus(x, z); return; }
  _L.normalize();
  _ax.crossVectors(_UP, _L).normalize();   // the shadow map's right (level), as the light's camera looks at its target
  _ay.crossVectors(_L, _ax);               // and its up
  const a = x * _ax.x + z * _ax.z, b = x * _ay.x + z * _ay.z;
  const da = Math.round(a / texel) * texel - a, db = Math.round(b / texel) * texel - b;
  // a step (gx, 0, gz) on the ground that moves the middle by da along the map's right and db along its up
  const det = _ax.x * _ay.z - _ax.z * _ay.x;
  if (Math.abs(det) < 0.05) { daylight.setFocus(x, z); return; }
  daylight.setFocus(x + (da * _ay.z - db * _ax.z) / det, z + (db * _ax.x - da * _ay.x) / det);
}

// keep the middle of the screen over the sand, with a little grass showing at most
function clampTarget(v) {
  if (preserve) { preserve.clampTarget(v); return; }   // the preserve: over its map
  const lim = H - 2;
  v.x = THREE.MathUtils.clamp(v.x, -lim, lim); v.z = THREE.MathUtils.clamp(v.z, -lim, lim);
}

// the point the camera wants to keep in view: the followed machine, nudged toward where it is going
const focus = new THREE.Vector3();
function cameraFocus() {
  const m = cam.follow;
  if (!m) return null;
  const p = m.root.position;
  focus.set(p.x, 0.5, p.z);
  if (m.focusAt) {
    // the crane stands still: keep its hook in view, between the tower and where the hook is
    const h = m.focusAt();
    focus.x += (h.x - p.x) * 0.6; focus.z += (h.z - p.z) * 0.6;
    return focus;
  }
  const goal = m.aim || m.target || (m.drive && (m.state === 'driving' || m.state === 'parking') ? m.drive : null);
  if (goal && !cam.perspective) { focus.x += (goal.x - p.x) * 0.45; focus.z += (goal.z - p.z) * 0.45; }
  return focus;
}

const right = new THREE.Vector3(1, 0, -1).normalize();   // screen right, on the ground
const down = new THREE.Vector3(1, 0, 1).normalize();     // screen down, on the ground
// the patch of sand on screen (for where the gull lands, crabs come up and the rain falls)
function viewInfo() {
  if (cam.view === 'whole') return { x: 0, z: 0, r: SIZE / 2 };
  const hw = (camera.right - camera.left) / 2, hh = (camera.top - camera.bottom) / 2 / Math.sin(cam.elev);
  return { x: cam.target.x, z: cam.target.z, r: Math.min(hw, hh) };
}
// where a quick-build scene grows: the middle of the sand above the tray, as big as the screen shows at the close zoom
function buildArea() {
  const w = window.innerWidth, h = window.innerHeight;
  const ppu = Math.min(w, h) / (CLOSE_SPAN * THREE.MathUtils.clamp(Math.min(w, h) / 700, 0.62, 1)), sin = Math.sin(THREE.MathUtils.degToRad(40));
  const tb = !toolbar.tucked && toolbar.el.getBoundingClientRect ? toolbar.el.getBoundingClientRect() : null;
  const hidden = tb && tb.top > h * 0.4 ? h - tb.top : 0;   // the tray covers the bottom of the screen
  const c = cam.view === 'whole' ? new THREE.Vector3() : cam.target.clone().addScaledVector(down, -hidden / 2 / cam.ppu / Math.sin(cam.elev));
  return { x: c.x, z: c.z, ra: w / 2 / ppu, rb: (h - hidden) / 2 / ppu / sin };
}
function panBy(dxPx, dyPx) {
  if (cam.view === 'whole') return;
  cam.follow = null; cam.vel.set(0, 0, 0);
  cam.target.addScaledVector(right, -dxPx / cam.ppu).addScaledVector(down, -dyPx / cam.ppu / Math.sin(cam.elev));
  clampTarget(cam.target);
  placeCamera();
  wakeRender();
}

function updateCamera(dt) {
  if (cam.view === 'whole') return false;
  const f = cameraFocus();
  if (!f) { if (cam.vel.lengthSq() < 1e-6) return false; cam.vel.multiplyScalar(Math.max(0, 1 - dt * 6)); cam.target.addScaledVector(cam.vel, dt); placeCamera(); return true; }
  const d = f.clone().sub(cam.target); d.y = 0;
  // screen-space offset in world units, with a calm dead zone in the middle of the screen
  const sx = d.dot(right), sy = d.dot(down) * Math.sin(cam.elev);
  const hx = (camera.right - camera.left) / 2, hy = (camera.top - camera.bottom) / 2;
  const home=cam.follow?.depot;
  const zx = home?0:hx * (cam.perspective ? .07 : .28), zy = home?0:hy * (cam.perspective ? .06 : .24);
  const ex = Math.sign(sx) * Math.max(0, Math.abs(sx) - zx);
  const ey = Math.sign(sy) * Math.max(0, Math.abs(sy) - zy) / Math.sin(cam.elev);
  const want = cam.target.clone().addScaledVector(right, ex).addScaledVector(down, ey);
  clampTarget(want);
  // slow, smooth follow (a critically damped spring): no snapping, nothing to make anyone dizzy.
  // A long trip (picking a far-away machine) is allowed to go a bit quicker.
  const k = home?5:1.6, dist = want.distanceTo(cam.target);
  const acc = want.clone().sub(cam.target).multiplyScalar(k * k).addScaledVector(cam.vel, -2 * k);
  cam.vel.addScaledVector(acc, dt);
  const cap = home ? Math.max(5,dist*3) : THREE.MathUtils.clamp(dist * 0.9, 3, 16);
  const sp = cam.vel.length();
  if (sp > cap) cam.vel.multiplyScalar(cap / sp);
  cam.target.addScaledVector(cam.vel, dt);
  placeCamera();
  return sp > 0.01 || dist > 0.02;
}

// ---------------- what the finger does: a hand tool or a machine ----------------
function select(s, keepView = true) {
  if(s?.rigLock)s=s.rigLock;
  if(s?.vehicleLift)atlas.note('Choose an open landing or a deck · Stop returns the vehicle');
  else if(s===crane)atlas.note('Hook · choose a parked machine, log or rock');
  else if(s===atlas)atlas.note(atlas.held?'Tap the landing spot':'Atlas 8 · Move to open ground, then choose Hook');
  if(s?.assignedTo===road){road.tell('Stop the site project to take over this machine',road.stage);return;}
  if(s?.assignedTo)s=s.assignedTo;
  if(s==='road'&&!started){started=true;daylight.start();}
  road.picker.show(s==='road');
  // (row 93) null puts down the picked machine or tool: nothing picked, the machine's running orders carry on
  if (s === null) {
    if (input.sel === null) return;
    input.setSelection(null);
    for (const m of fleet) m.selected = false;
    buildSelBox(null);   // the camera stays with it (cam.follow) until someone looks around by hand: no jump
    stopSign.update(null); jobRing.update(null);   // hide the sign, X and ring now, not on the next drawn frame
    toolbar.show(null, input.brushR);
    toolbar.mobile?.selected();
    wakeRender();
    return;
  }
  if (typeof s !== 'string' && !fleet.includes(s)) return;
  input.setSelection(s);
  for (const m of fleet) m.selected = m === s;
  if (typeof s === 'string') { buildSelBox(null); stopSign.update(null); jobRing.update(null); store.data.tool = s; }
  else {
    buildSelBox(s);
    if (!s.isAwake() && !input.asleep) s.tapOnMachine();
    if (keepView) { cam.follow = null; cam.vel.set(0, 0, 0); }
    else cam.follow = s;
    extras.onSelect(s);
  }
  toolbar.show(s, input.brushR);
  toolbar.mobile?.selected();
  if (typeof s !== 'string') updateSelBox(0);   // (rows 92, 93) the box, stop sign and X show at once, not on the next drawn frame
  wakeRender();
}
function commanded(m) { builder.release(m, true); if(m.kind==='pickup' && input.isMoveMode(m))input.lesson?.('move'); wakeRender(); }   // the child's order wins over building a scene

// ---------------- session and saving ----------------
let started = false, dirtySave = false, saveClock = 0;
let lastAmbientDraw=0,waterClock = 0;   // one ripple phase for the overview and fine surface
let session=null,lastSaved=-1;
function saveNow(urgent=true) {
  store.save();
  if(!session || !checkpoints.available || checkpoints.quota || (!urgent && checkpoints.pending))return;
  if(!dirtySave && lastSaved===world.tick)return;
  dirtySave=false;lastSaved=world.tick;
  return checkpoints.save(()=>capture(session),urgent);
}
async function newGame(){
  if(!await checkpoints.clear()){atlas.note('Could not clear this site. Your checkpoint is protected.');return;}
  const url=new URL(location.href);url.searchParams.set('skip','1');
  location.replace(url.href);
}

function endOfDay() {
  if(road.active)road.stop();
  if(atlas.anchored && !atlas.vehicleLift)atlas.stopNow();
  // the digger settles down right where it is and goes to sleep; taps only get a soft hush now
  // every machine settles down right where it is and goes to sleep; taps only get a soft hush now
  for (const m of fleet) { if(m.assignedTo || m.vehicleLift || m.rigLock)continue; m.home = { x: m.root.position.x, z: m.root.position.z, heading: m.heading }; m.park(); }
  marker.cancel();
  hose.stop();
  input.putDownAll();   // the shovel's load and what the hand holds go down where they are (no sand is lost)
  input.asleep = true;
  input.updateCursor(null);
  goodnight.show();   // a happy sleepy moon: time to stop
  saveNow();
}
const goodnight = new Goodnight();
// the full screen button (five taps to get back out)
const fullScreen = new FullScreen();
// the house button: five taps in a row go back to the start screen (the preserve counts taps on its yard button)
if (!preserve) HomeTaps.button();

// fresh sand raked nearly level: no holes, piles, water or orders. The machines stay where they are.
function resetSandbox() {
  if(lifts.jobs.size||fleet.environment?.jobs){atlas.note('Finish the lift before smoothing the yard');return;}
  for (const m of fleet) m.cancelOrders();
  input.carry = 0; input.carryAt = null;
  marker.cancel();
  hose.stop();
  while (wellCollars.children.length) wellCollars.remove(wellCollars.children[0]);
  sand.userSprings.length = 0;
  particles.clear();
  if (preserve) { preserve.reset(); world.reset(preserve.seed);resetStreams(preserve.seed); }
  else {
    const newSeed = URL_SEED || newRandSeed();
    activeSeed = newSeed;
    world.reset(newSeed);resetStreams(newSeed);
    sand.roughSeed(newSeed);
    sand.fill(DEPTH, newSeed, true);
    seedSandboxYard(newSeed);fleet.depot=sandboxDepot();
    updateBadge();
  }   // the preserve: its whole map as new
  extras.reset();
  road.stop();atlas.onStop();builder.clear();
  terrain.clearMarks();
  terrain.updateAll();
  scatter.update(true);
  saveNow();
  wakeRender();
}

const panel = new ParentPanel(store, {
  setting(k, v) {
    if (k === 'minutes') daylight.sessionLength = v * 60;
    if (k === 'volume') audio.setVolume(v);
    if (k === 'quality') { quality.reset(); layoutCamera(); }
    if (k === 'view') { cam.perspective = false; cam.view = v; cam.vel.set(0, 0, 0); layoutCamera(); }
    if (k === 'brush') { input.setBrush(v); toolbar.show(input.sel, input.brushR); }
    if (k === 'contours') { terrain.contour.value = v && !cam.perspective ? 1 : 0; wakeRender(); }
    if (k === 'sunlight') { daylight.sunlight = v; wakeRender(); }
  },
  buildInfo: () => `${BUILD_LABEL} · Seed #${activeSeed}`,
  newSession() {
    daylight.reset();
    daylight.sunrise = 0;
    daylight.sessionLength = store.data.minutes * 60;
    for (const m of fleet) { if(!m.assignedTo)m.unpark(); m.home = { ...m.startHome }; }
    input.asleep = false;
    input.updateCursor(null);
    goodnight.hide();
    extras.newDay();
    started = false;
    audio.setVolume(store.data.volume);
  },
  smooth() { resetSandbox(); },
  newGame,
  saveStatus:()=>checkpoints.status,
  storage:()=>checkpoints,
  async retrySave(){
    const ok=await checkpoints.retry(()=>capture(session));
    atlas.note(ok?'Saved locally':checkpoints.status);
  },
  async exportSite(){
    const file=await checkpoints.exportSite(()=>capture(session));
    if(!file){atlas.note(checkpoints.status);return;}
    const link=document.createElement('a'),url=URL.createObjectURL(file);
    link.href=url;link.download='Excavate-'+checkpoints.map+'-'+Date.now()+'.excavate';
    document.body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),60000);
  },
  opened() { wakeRender(); },
  closed() { wakeRender(); },
});

// zoom: pinch, the mouse wheel, or + and -. Zooming all the way out shows the whole site.
let zoomSaveT = null;
function zoomBy(f) {
  if (cam.view === 'whole') {
    if (f >= 1) return;
    cam.view = 'close'; cam.span = MAX_SPAN;
  } else if (preserve && f > 1 && cam.span >= MAX_SPAN - 1e-3) { cam.view = 'whole'; cam.vel.set(0, 0, 0); layoutCamera(); return; }   // the preserve: out to its whole map
  const s = THREE.MathUtils.clamp(cam.span * f, MIN_SPAN, MAX_SPAN);
  if (Math.abs(s - cam.span) < 1e-3) return;
  // keep the middle of the screen where it is
  cam.span = s;
  layoutCamera();
  clearTimeout(zoomSaveT);
  if (cam.perspective) return;
  zoomSaveT = setTimeout(() => { store.data.span = +cam.span.toFixed(2); store.save(); }, 800);
}

const input = new Input({
  canvas, camera, sand, fleet, scenery, hose, audio, marker, particles,
  hooks: {
    touched() {
      audio.unlock();
      if (!started) { started = true; daylight.start(); }
      dirtySave = true;
      wakeRender();
    },
    wake: () => wakeRender(),
    place: builder.work,   // quick build's plan waiting to be dragged into place (buildjob.js)
    openParent: () => panel.open(),
    newDay: () => { panel.actions.newSession(); wakeRender(); },
    panelOpen: () => panel.isOpen,
    pixelsPerUnit: () => cam.ppu,
    setBrush(b) { input.setBrush(b); store.data.brush = input.brushR; store.save(); toolbar.show(input.sel, input.brushR); wakeRender(); },
    zoomBy,
    panBy,
    select,
    commanded,
    poke: (w,tool) => extras.poke(w,tool) | crew.poke(w),
    stamp: (w, r) => extras.stamp(w, r),
    props: () => fleet.props || extras,   // what the hand can pick up (the preserve's logs and rocks join the toys)
    trip: preserve ? (m, w, opts) => preserve.trip(m, w, opts) : null,
    areaTrip: preserve ? (m, reg, go) => preserve.areaTrip(m, reg, go) : null,   // paint far away: drive there, then work it   // the preserve: a far tap is a long drive there (travel.js)
  },
});
input.setBrush(store.data.brush || 'L');
scene.add(input.load, input.hand);
const toolbar = new Toolbar({
  onTool(id) { audio.unlock(); select(id); if(input.sel===id)input.lesson?.(id); },
  onMachine(m) { audio.unlock(); if (!started) { started = true; daylight.start(); } select(m, true); if(input.sel===m && m.kind==='pickup')input.lesson?.('truck'); },
  onSize(v) { input.hooks.setBrush(v); },
  onReset() { audio.unlock(); resetSandbox(); if (audio.ready) audio.tock(); },
  tucked: !!store.data.trayTucked,
  onTuck(v) { store.data.trayTucked = v; store.save(); },
  // The tray shows the chosen ground on the bucket as well as its picker.
  onGround() { audio.unlock(); pickMaterial(input.bucketMat); },
  onBuild(id) { audio.unlock(); if (!started) { started = true; daylight.start(); } if(road.active)road.tell('Finish or stop the current site project',road.stage);else if (!preserve || preserve.canBuild()) builder.build(id, buildArea()); wakeRender(); },
});
builder.onChange = (id) => { if (toolbar.markBuild) toolbar.markBuild(id); wakeRender(); };   // the card of the scene being built
function setGround(g, save) {
  input.bucketMat = Toolbar.groundOk(g) ? g : 0;
  if (save) { store.data.ground = input.bucketMat; store.save(); }
  toolbar.showGround(input.bucketMat);
}
const pickMaterial = materialPicker(id => { setGround(id,true); select('bucket'); });
setGround(+store.data.ground || 0, false);
toolbar.setMachines(fleet);
binFinder(piles,(k,p)=>{
  setGround(k,true);select('bucket');
  if(p){
    cam.view='close';cam.span=26;cam.perspective=false;
    cam.follow={depot:true,root:{position:new THREE.Vector3(p.x,DEPTH,p.z).addScaledVector(down,2)}};
    layoutCamera();
  }
  wakeRender();
});
if(preserve?.store.runoff){
  const springs=document.createElement('select');
  springs.id='springs';springs.setAttribute('aria-label','Visit a spring');
  const sources=preserve.store.runoff.sources;
  springs.add(new Option('Springs',''));
  for(const [i,p] of sources.entries()){
    springs.add(new Option(p.name[0].toUpperCase()+p.name.slice(1)+' / '+Math.round(p.h)+' m',String(i)));
  }
  springs.add(new Option('Lake overlook','lake'));
  const benches=preserve.store.world.benches;
  const group=document.createElement('optgroup');group.label='Open work areas';
  for(const [i,p] of benches.entries())group.append(new Option(p.title,'site'+i));
  springs.append(group);
  springs.style.width='118px';
  springs.onchange=()=>{
    const lake=springs.value==='lake';
    const site=springs.value.startsWith('site');
    const p=lake?preserve.store.world.lake:site?benches[+springs.value.slice(4)]:sources[springs.value];if(!p)return;
    cam.follow=null;cam.vel.set(0,0,0);cam.view='close';cam.span=lake?158:site?84:36;cam.perspective=false;
    cam.target.set(p.x,lake?BED+.5:(p.h??p.level)+.5,p.z);springs.value='';
    layoutCamera();wakeRender();
  };
  document.body.append(springs);
}
const transportUI=transportPanel(fleet,wakeRender,m=>{
  cam.view='close';cam.span=32;cam.perspective=false;
  cam.follow={depot:true,root:{get position(){return m.transport.point(9).addScaledVector(down,8).addScaledVector(right,3);}}};
  layoutCamera();
});
// the job ring beside the picked machine: picks what its next tap or painted patch does (jobring.js)
const jobRing = new JobRing({ camera, canvas, stop: stopSign, tray: toolbar, audio, ctx: { fleet, sand, paint: marker.paint },
  onPick() { input.updateCursor(null); wakeRender(); } });
if (typeof jobRing.mountStop === 'function' && stopSign.el && stopSign.el.parentElement !== jobRing.el) jobRing.mountStop(stopSign);
input.jobs = jobRing;
// iOS sometimes only lets sound start on the finger lifting
for (const ev of ['pointerup', 'touchend', 'click']) window.addEventListener(ev, () => audio.unlock(), { capture: true });

document.addEventListener('visibilitychange', () => {
  if (document.hidden) { audio.suspend(); saveNow(); } else { audio.resume(); last = performance.now(); wakeRender(); }
});
window.addEventListener('pagehide', saveNow);
window.addEventListener('resize', layoutCamera);
window.addEventListener('earthready', wakeRender);
window.addEventListener('orientationchange', () => setTimeout(layoutCamera, 200));

// ---------------- loop ----------------
let glLost = false, frameErrs = 0;
canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); glLost = true; });
canvas.addEventListener('webglcontextrestored', () => { glLost = false; last = performance.now(); location.reload(); });
const world = new World({ seed: activeSeed });
world.use('ground', step => {
  const busy=sand.step(step);
  preserve?.store.runoff?.advance(step,sand);
  return busy;
})
  .use('worksites', step => preserve?.win.sites.step(step), 2)
  .use('travel',dt=>preserve?.moveFleet(dt))
  .use('road',(dt,t)=>{fleet.mind.board.clock=t;return road.tick(dt,t);})
  .use('fleet', (step, clock) => {
    let active = false;
    for (const machine of fleet) {
      const moving = machine.assignedTo || machine.rigLock || machine.vehicleLift ? true : machine.update(step, clock);
      machine.root.userData.busy = !!moving;
      active = moving || active;
    }
    return active;
  })
  .use('vehicle lifts',dt=>lifts.update(dt))
  .use('drainage',dt=>environment.update(dt),3)
  .use('hose', step => hose.update(step))
  .use('weather', step => weather.update(step), 2)
  .use('grains',dt=>particles.grains.update(dt))
  .use('waterfx',dt=>particles.waterfx.update(dt))
  .use('loose props',(dt,t)=>extras.update(dt,t),2)
  .use('construction',dt=>builder.update(dt),2)
  .use('work crews',(dt,t)=>crew.update(dt,t),2)
  .use('dispatch',dt=>{foreman.update(dt);return false;},3)
  .use('vegetation',dt=>nursery?.meadow.update(dt),3);
let awakeClock = 0;
// A boom can reach into view with its chassis outside the work radius.
// Test the container itself, including the long side of a perspective view.
const loadView=new THREE.Frustum(),loadProjection=new THREE.Matrix4();
const loadBounds=new THREE.Sphere();
let last = performance.now(), time = 0, quiet = 0;
function wakeRender() { quiet = 0; }

function frame(now) {
  requestAnimationFrame(frame);
  if (glLost) return;
  try { frameBody(now); } catch (e) { if (++frameErrs < 5) console.error(e); }   // one bad frame must never white-screen the game
}

function frameBody(now) {
  const elapsed = Math.max(0, (now - last) / 1000);
  let dt = Math.min(0.1, elapsed);
  last = now;
  if (panel.isOpen && quiet > 30) { playlog.tick(dt, false); return; }

  const dtSim = Math.min(dt, world.dt * world.maxSteps);
  const startTick=world.tick;
  fleet.mind.beginFrame();
  let busy;
  try { busy=world.advance(elapsed,8); }
  finally { fleet.mind.scheduled=false; }
  time=world.tick*world.dt;
  const played=(world.tick-startTick)*world.dt;
  if(cam.view!=='whole')loadView.setFromProjectionMatrix(
    loadProjection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
  for(const m of fleet){
    const h=m.hheap||m.heap||m.hopper||(m.chips?.setDetail ? m.chips : null);
    if(!h?.setDetail)continue;
    const p=m.root.position;
    const near=cam.view!=='whole' && Math.hypot(p.x-cam.target.x,p.z-cam.target.z) <
      Math.max(16,Math.hypot(camera.right,camera.top/Math.sin(cam.elev))+5+(h.detail?3:0));
    let visible=near;
    if(!visible && cam.view!=='whole'){
      h.mesh.getWorldPosition(loadBounds.center);
      loadBounds.radius=h.l+h.w+(h.detail?2:1);
      visible=loadView.intersectsSphere(loadBounds);
    }
    h.setDetail(visible,dtSim);
  }
  // Keep the same graded parcels in flight throughout a zoom.
  particles.grains.close=cam.view!=='whole';
  busy = particles.updatePoints(dt) || busy;
  if (scenery.group.visible) busy = scenery.update(dt) || busy;   // hidden in the preserve: no work for it

  if (sand.userSprings.length) {
    for (const sp of sand.userSprings) {
      if (!sand.inside(sp.x, sp.z)) continue;
      if (!sp.emitting) continue;
      busy = true;
      if (Math.random() < dt * 7) {
        const wy = sand.surfaceAt(sp.x, sp.z);
        particles.water(
          { x: sp.x + (Math.random() - 0.5) * 0.24, y: wy + 0.06, z: sp.z + (Math.random() - 0.5) * 0.24 },
          { x: (Math.random() - 0.5) * 0.7, y: 1.1 + Math.random() * 0.9, z: (Math.random() - 0.5) * 0.7 },
          1
        );
      }
    }
    for (const collar of wellCollars.children) for (const { position:p } of collar.children) {
      if (sand.inside(p.x,p.z)) p.y = sand.heightAt(p.x,p.z) - 0.03;
    }
  }
  refreshDepot(dt);
  busy = input.update(played, time) || busy;
  busy = updateCamera(dt) || busy;
  busy = daylight.update(played) || busy;

  busy = teams.update(played) || busy;   // teams (teamup.js): rings follow their machines, flags pop in
  ambience.update(dt);   // the place's own quiet sounds (never keeps the picture drawing)
  radio.update(dt);   // never keeps the picture drawing by itself
  busy = sand.busy() || busy;
  busy = updateRing() || busy;
  busy = guides.update(input,fleet,terrain,panel.isOpen || input.asleep) || busy;
  busy = marker.update(input.machine || excavator, fleet) || busy;
  busy = updateSelBox(dt) || busy;
  transportUI(input.asleep||panel.isOpen);
  if ((awakeClock += dt) > 0.5) { awakeClock = 0; toolbar.refreshAwake(); }
  if (terrain.updateMarks(dt)) busy = true;
  if (daylight.justEnded) { daylight.justEnded = false; endOfDay(); busy = true; }

  const slidesBefore=preserve?.win.stats.slides;
  if (preserve) busy = preserve.update() || busy;   // the preserve's window slides and far ground (before terrain.update)
  // These instances and their contact texture are in world space.
  // Retain the last good batch for the frame that moves the solver.
  if(slidesBefore===preserve?.win.stats.slides){
    scatter.update(false);
    scatter.closePieces(cam,tier());
  }else{
    scatter.closeDirty=true;
    busy=true;
  }
  const tuft = scatter.grassMesh;
  tuft.visible = tuft.count>0 && cam.view!=='whole' && cam.span<46 && (tier()!==0 || cam.span<22);
  terrain.update();
  preserve?.far.flush(); // swap coarse and detailed surfaces before this draw
  scene.background = daylight.bg;
  scene.fog.color.copy(daylight.bg);
  particles.uniforms.uTint.value.copy(daylight.tint);
  particles.waterfx.uniforms.uTint.value.copy(daylight.tint);
  if (terrain.waterUniforms) {
    terrain.waterUniforms.uTime.value = waterClock;
    const wu = terrain.waterUniforms;
    wu.uRefraction.value = tier()===2 && cam.view!=='whole';
    wu.uWoodland.value = !!preserve && tier()>0 && cam.view!=='whole';
    if (wu.uWoodland.value) wu.uCrowns.value = preserve.flora.crownMap();
    waterWakes(wu,cam,sand,fleet,preserve?.animals?.animals,!store.data.reduced && tier()>0 && cam.view!=='whole');
    if (terrain.waterUniforms.uWeather) terrain.waterUniforms.uWeather.value.set(
      weather.wind[0]*weather.windSpeed,weather.wind[1]*weather.windSpeed,
      LAMPS.quality === 0 || store.data.reduced ? 0 : weather.rain);
    terrain.waterUniforms.uTint.value.copy(daylight.tint);
    if (terrain.waterUniforms.uSunDir) terrain.waterUniforms.uSunDir.value.subVectors(daylight.sun.position, daylight.sun.target.position).normalize();
    if (terrain.waterUniforms.uSkyCol) terrain.waterUniforms.uSkyCol.value.copy(daylight.hemi.color);
  }

  saveClock += dt;
  if (saveClock >= 10 && !checkpoints.pending) { saveClock=0; if(started || dirtySave || prior || lastSaved>=0 || road.active || builder.busy || environment.storm || environment.jobs)saveNow(false); }

  // when nothing at all is moving, stop drawing to save the battery
  quiet = busy ? 0 : quiet + 1;
  // A still camera must not freeze wind and current. Cap ambient-only
  // draws at 30 Hz and keep dry or hidden scenes on the idle path.
  waterClock += dt;
  const visibleWater=cam.view!=='whole' && !document.hidden &&
    (sand.waterTotal>0 || sand.streamArea || (preserve && preserve.store.waterAt(cam.target.x,cam.target.z)>.002));
  if (quiet > 30 && (!visibleWater || now-lastAmbientDraw<32)) { playlog.tick(dt, false); return; }
  audio.listenAt(cam.target.x, cam.target.z, cam.span);   // sounds pan and fade with what is in view (lane A)
  drawScene();
  lastAmbientDraw=now;
  playlog.tick(dt, true);

  // if this device struggles, draw at a lower resolution instead of stuttering
  if (store.data.quality === 'auto' && quality.sample(dt)) {
    const prev = dpr;
    layoutCamera();
    // A resized drawing buffer must be painted before this frame is presented.
    if(dpr!==prev)drawScene();
    if (dpr < prev) playlog.dprDrop(dpr);
  }
}

// the preserve's window and quick build: the window holds still under a build; while a plan is still being placed it
// follows the plan (wherever the player puts it on the map), and the check waits while the window slides (buildjob.js)
if (preserve) {
  preserve.buildHold = () => road.active || (builder.work.active && !builder.work.placing);
  preserve.buildDrop = () => { builder.work.drop(); builder.busy = false; wakeRender(); };
  // Following another vehicle must not dislodge an active plan from its grid.
  const focus0 = preserve.focus.bind(preserve);
  preserve.focus = () => {
    const W = builder.work;
    if(road.active)return {x:sand.ox,z:sand.oz};
    if (W.placing) return W.placingAt();
    const b = W.buildAt();
    if (b) return b;
    return focus0();
  };
  builder.windowBusy = () => preserve.win.busy;
  // machines far from a scene being built drive over first (buildjob.js gather): the preserve's long drives
  builder.farTrip = (m, x, z) => preserve.travel.go(m, x, z);
  builder.driving = (m) => preserve.travel.driving(m);
}
if (preserve) preserve.attach({ scene, camera, cam, canvas, scenery, select, wake: wakeRender, layout: layoutCamera, hideFar: [selBox, crew.group, extras.group] });   // far ground, icons, yard button
mobileControls(toolbar,jobRing,input,canvas);
layoutCamera();
select(TOOLS.includes(store.data.tool) ? store.data.tool : 'shovel');
// Keep a saved custom zoom. At the default zoom frame the bays above the tray.
if (cam.view==='close' && cam.span===CLOSE_SPAN) {
  const outer=Math.max(...fleet.map(m=>Math.hypot(m.home.x,m.home.z)));
  const short=Math.min(innerWidth,innerHeight);
  const usable=Math.max(.48,1-(toolbar.mobile.compact.matches ? toolbar.mobile.dock.offsetHeight : toolbar.el.offsetHeight || 210)/innerHeight);
  const extent=Math.max(141,(outer+4.5)*1.78/usable);
  cam.span=Math.min(MAX_SPAN,extent/THREE.MathUtils.clamp(short/700,.62,1));
  cam.target.x=cam.target.z=extent*(1-usable)*.5;
  layoutCamera();
}
if (new URLSearchParams(location.search).get('bramble')==='1') {
  const bramble=fleet.find(m=>m.kind==='bramble');
  if(bramble){ cam.view='close'; cam.follow=null; cam.target.copy(bramble.root.position); cam.target.x+=1;cam.target.z+=1; cam.span=8; layoutCamera(); }
}
await phase(.91,'Preparing materials');
await Promise.race([bedMaps,new Promise(done=>setTimeout(done,4500))]);
playlog.attach({ renderer, fleet, mode: preserve ? 'preserve' : 'sandbox', seed: preserve ? preserve.seed : undefined });
// Settle the initial area before play. Future edits use the regular fixed step.
session={sand,fleet,world,preserve,particles,cam,input,road,extras,builder,weather,daylight,get seed(){return activeSeed;},extensions:[lifts,supplies]};
const environment=fleet.environment=session.environment=new Environment(session,scene);
session.extensions.push(environment);
session.changed=()=>{dirtySave=true;wakeRender();};
sitePanel(session);
checkpoints.onError=msg=>atlas.note(msg);
checkpoints.onStatus=()=>{if(panel.el.classList.contains('open'))panel.refreshStorage();};
if(prior){
  await phase(.92,'Restoring your site');
  try{restore(session,prior);layoutCamera();lastSaved=world.tick;dirtySave=true;}
  catch(error){
    checkpoints.available=false;checkpoints.status='Checkpoint protected · restore failed';
    console.error(error);atlas.note(checkpoints.status);
  }
  prior=null;
}else for(let i=0;i<4;i++){
  await phase(.92+i*.01,'Settling loose material');
  sand.settle();
}
terrain.updateAll();
scatter.update(true);
if(preserve){
  await phase(.95,'Preparing wildlife');
  preserve.addAnimals(await import('./animals.js'),{scene,camera,fleet,audio,crew,input,view:viewInfo,playing:sitePlaying});
}
await phase(.96,'Lighting the scene');
drawScene();
// Include currently hidden surfaces. The first view of the river or
// grass beyond the depot otherwise compiles programs during a drag.
if(renderer.compileAsync){
  await phase(.98,'Preparing water and ground shaders');
  await renderer.compileAsync(scene,camera);
}
window.__loadStep?.(1,'Ready');
document.body.classList.add('ready');
if(checkpoints.recovered || (!checkpoints.isolated && !checkpoints.available))atlas.note(checkpoints.status);
requestAnimationFrame((t) => { last = t; frame(t); });

// offline play when installed from the real website (not inside a preview frame)
try {
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.search.includes('offlineTest=1')) && window.top === window && !/claude/.test(location.hostname)) {
    navigator.serviceWorker.register('./sw.js?release=216',{updateViaCache:'none'}).catch(() => {});
  }
} catch (e) { /* fine without it */ }

// hidden test address ?animals=1: the Nature Preserve's small animals, a mix of them in the sandbox (animals.js)
if (/[?&]animals=1/.test(location.search || '')) import('./animals.js').then((m) => m.sandboxTest({ scene, camera, sand, fleet, audio, crew, input, view: viewInfo, playing: sitePlaying }));

import {invite} from './lesson.js';
invite({audio,toolbar,input,canvas,camera,cam,fleet,jobRing,layoutCamera,setGround,select});

// for testing from the console
window.excavate = { guides, environment, supplies, lifts, checkpoints, saveNow, road, session, panel, accelerator, world, quality, camera, ambience, sand, excavator, fleet, select, toolbar, selBox, daylight, cam, audio, store, input, marker, terrain, scatter, scenery, particles, goodnight, extras, fullScreen, crane, crew, radio, builder, buildArea, preserve, weather, teams, playlog, hose, jobRing, stopSign, build: BUILD, seed: activeSeed, updateBadge };   // weather hook: excavate.weather.set('rain') forces a state
