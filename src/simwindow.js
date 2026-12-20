// The Nature Preserve's sliding sim window: today's sandbox sim (sim.js, 512 x 512 cells, 64 x 64 units) laid over
// the big map at sand.ox, sand.oz, always lined up with whole 16 unit chunks (4 x 4 of them). It follows the play:
// when the focus (the followed machine, or the middle of the screen) wanders more than SLIDE units from the window's
// middle, the window steps one chunk that way:
//   1. prep: the four chunks coming in are made ready one a frame (their saved detail, or rebuilt from the coarse grid)
//   2. shift: in one frame the four chunks going out are stored back (only if they were played on), everything in
//      the sim moves over by 128 cells (copyWithin, row by row), the new chunks are copied in and the window's world
//      position moves. Blocks along the new edge are woken so the seam settles. The water moves over with everything
//      else, its flow included, so it simply carries on (row 59, below).
//   3. the window terrain (windowterrain.js) builds the new chunks' meshes over the next frames; until then the far
//      terrain (farterrain.js) still shows them.
// The box edge is a fixed wall as in the sandbox: sand and water never leave the window; active work beyond it has its own ground.
import { Worksites } from './worksites.js';
import { BLOCK } from './sim.js';
import { CHUNK, FINE, NCX, NCZ, MAP_X0, MAP_Z0 } from './chunks.js';

const SLOTS = 4;            // chunks across the window
const SLIDE = 18;           // how far (world units) the focus may stray from the window's middle before it slides
const CELL_ARRAYS = ['h', 'm', 'w', 'mat', 'under', 'top', 'fresh', 'freshMat', 'pack', 'sed', 'sedMat', 'fine', 'fineMat', 'rock', 'shore', 'rough', 'grit', 'ice', 'iceB'];
// Row 59 (Eddie: "every time i right click hold and drag, the water seems to recreate itself"). Dragging the view
// slides the window, and each slide used to put all the water to sleep and rebuild its state from the depths alone:
// every cell's flow was wiped to zero (and the river's drawn current was put back one chunk out of place until the
// next frame), so the whole river and every running stream stopped dead, lost its white water and ripples' drift,
// and started flowing again from rest: it looked made afresh at each slide. Now the water's flow and the water sim's
// bookkeeping per block move over with the water, and only the new chunks (and the seam beside them) start fresh.
const FLOW_ARRAYS = ['ux', 'uz', 'fx', 'fz', 'vx', 'vz'];
const SHIFT_FIELDS=[...CELL_ARRAYS,...FLOW_ARRAYS];
const TRANSIENT = [...FLOW_ARRAYS,"sed","sedMat","fine","fineMat"];
const LIVE_ARRAYS = [...FLOW_ARRAYS,'sed','sedMat','fine','fineMat','fresh','freshMat'];
const WATER_BLOCKS = ['sedBlock', 'wake', 'inR', 'prevR', 'act', 'bCalm', 'bKeep', 'bDrop', 'wetBlock', 'blockW'];

export class SimWindow {
  constructor(sand, store) {
    this.sand = sand; this.store = store;
    this.sites = new Worksites(this);
    if (sand.n !== SLOTS * FINE || Math.abs(sand.size - SLOTS * CHUNK) > 1e-9) throw new Error('sim window size');
    // chunk coordinates of the window's low corner: the yard (0, 0) in the middle to start with
    this.cx0 = Math.round((0 - MAP_X0) / CHUNK) - SLOTS / 2;
    this.cz0 = Math.round((0 - MAP_Z0) / CHUNK) - SLOTS / 2;
    this.place();
    store.isChunkActive = (cx, cz) => cx >= this.cx0 && cx < this.cx0 + SLOTS && cz >= this.cz0 && cz < this.cz0 + SLOTS;
    if (sand.fillRough) sand.fillRough(0, 0, sand.n, sand.n);   // the ground's softness, where the window starts
    this.touched = new Uint8Array(SLOTS * SLOTS);   // window chunks that changed since they came in (saved on leaving)
    this.sig = new Float64Array(SLOTS * SLOTS);     // each window chunk's ground signature as it came in (see signature)
    this.stage = [];
    for (let k = 0; k < SLOTS*SLOTS; k++) {
      const N = FINE * FINE;
      this.stage.push({ h: new Float32Array(N), m: new Float32Array(N), w: new Float32Array(N), mat: new Uint8Array(N), under: new Uint8Array(N),
        top: new Float32Array(N), fresh: new Float32Array(N), freshMat:new Uint8Array(N), pack: new Uint8Array(N), rock: sand.rock ? new Float32Array(N) : null,
        shore: new Uint8Array(N), rough:new Uint8Array(N), grit:new Uint8Array(N), wet: false });
    }
    this.job = null;           // the slide under way: { ax, d, cx0, cz0, incoming: [[cx, cz]], prepared }
    this.onShift = null;       // (ax, d, outgoing, incoming) after a shift (the terrains rebuild)
    this.atRest=new Uint8Array(sand.nb*sand.nb);
    this.stats = { slides: 0, prepMs: 0, shiftMs: 0, maxPrepMs: 0, maxShiftMs: 0 };
  }

  place() {
    const s = this.sand;
    s.mixCache=null;
    s.ox = MAP_X0 + (this.cx0 + SLOTS / 2) * CHUNK;
    s.oz = MAP_Z0 + (this.cz0 + SLOTS / 2) * CHUNK;
  }
  get midX() { return this.sand.ox; }
  get midZ() { return this.sand.oz; }
  get busy() { return !!this.job; }
  // chunk (cx, cz) is in the window: its slot, or -1
  slotOf(cx, cz) {
    const sx = cx - this.cx0, sz = cz - this.cz0;
    return sx >= 0 && sz >= 0 && sx < SLOTS && sz < SLOTS ? sz * SLOTS + sx : -1;
  }

  // the ground outside the window, for sand.sample (sim.js): coarse height, water and wetness
  sample(arr, x, z) {
    const s = this.sand, st = this.store;
    if (this.sites.sites.size) {
      const cx = Math.floor((x-MAP_X0)/CHUNK), cz = Math.floor((z-MAP_Z0)/CHUNK);
      const q = this.sites.owners.get(cz*NCX+cx)?.sand;
      if (q && q.inside(x,z)) return q.sample(arr===s.h ? q.h : arr===s.w ? q.w : arr===s.m ? q.m : arr===s.pack ? q.pack : q.mat,x,z);
    }
    if (arr === s.h) return st.heightAt(x, z);
    if (arr === s.w) return st.waterAt(x, z);
    if(arr===s.pack){
      const grid=st.regionAt(x,z);
      return grid.P[grid.cellOf(x,z)]??0;
    }
    return arr === s.m ? st.moisture(x,z) : 0;
  }

  // fill the whole window from the store (the start, and a reset)
  loadAll() {
    this.sites.reset();
    const s = this.sand, n = s.n;
    let wet = false;
    for (let sz = 0; sz < SLOTS; sz++) for (let sx = 0; sx < SLOTS; sx++)
      wet = this.store.fillInto(this.cx0 + sx, this.cz0 + sz, s, n, sz * FINE * n + sx * FINE) || wet;
    for(const name of ['deep','toe','mixes','armour'])s.layers[name].clear();
    s.layers.films.clear(); s.layers.pours.clear(); s.layers.buried.clear(); s.layers.seconds = s.layers.lastUpdate = 0;
    s.sed.fill(0); s.fine.fill(0); s.sedMat.fill(0);
    // the lake, the river and the puddles hold their level (sim.js: shore 255 cells are topped up to seaLevel)
    s.seaLevel = this.store.seaLevel ?? -1;
    s.resetWaterState();
    this.calmSea();
    this.store.runoff?.sync(s);
    s.moistBand.fill(0); s.moistTotal = 0;
    s.awake.fill(1); s.dirty.fill(1);
    this.touched.fill(0);
    for (let k = 0; k < SLOTS * SLOTS; k++) this.sig[k] = this.signature(k % SLOTS, (k / SLOTS) | 0);
    this.job = null;
    return wet;
  }

  // run the slide's code once at the start, so the first real slide is not slowed by the script engine warming up
  warm() {
    for (let k = 0; k < SLOTS; k++) this.store.fillInto(this.cx0 + k, Math.max(0, this.cz0 - 1), this.stage[k], FINE, 0);
    for (let k = 0; k < SLOTS; k++) this.signature(k, 0);
    const a = new Float32Array(64 * 64);
    for (let k = 0; k < 4; k++) shiftArray(a, k & 1 ? 'x' : 'z', k & 2 ? 1 : -1, 64, 16);
  }

  // note which window chunks changed this frame (before the terrain clears the dirty marks)
  noteChanges() {
    const s = this.sand, nb = s.nb, per = FINE / BLOCK, d = s.dirty;
    for (let b = 0; b < d.length; b++) if (d[b]) this.touched[(((b / nb) | 0) / per | 0) * SLOTS + ((b % nb) / per | 0)] = 1;
  }

  // the chunks of the window store their detail now (so the far terrain can show the window's ground when zoomed out)
  storeAll(onlyTouched = true) {
    const s = this.sand, n = s.n;
    for (let sz = 0; sz < SLOTS; sz++) for (let sx = 0; sx < SLOTS; sx++) {
      const k = sz * SLOTS + sx;
      if (onlyTouched && !this.touched[k]) continue;
      this.store.coarseFrom(this.cx0 + sx, this.cz0 + sz, s, n, sz * FINE * n + sx * FINE);
    }
  }

  // a fingerprint of a window chunk's heights, kinds of ground and water: when it is the same as it was when the
  // chunk came in, nothing was really played there (only moisture drifting or a grain settling back) and the chunk
  // need not be stored when it leaves. Each cell gets its own fixed weight, so moving sand inside the chunk shows too.
  signature(sx, sz) {
    const s = this.sand;
    return signatureOf(s.h, s.mat, s.w, s.n, sz * FINE * s.n + sx * FINE,s.fresh,s.freshMat);
  }

  // one whole slide at once, one chunk along ax ('x' or 'z') by d (+1 or -1): for warming up at the start and for tests
  slideNow(ax, d) {
    const incoming = [];
    for (let k = 0; k < SLOTS; k++) {
      if (ax === 'x') incoming.push([d > 0 ? this.cx0 + SLOTS : this.cx0 - 1, this.cz0 + k]);
      else incoming.push([this.cx0 + k, d > 0 ? this.cz0 + SLOTS : this.cz0 - 1]);
    }
    this.job = { ax, d, incoming, prepared: 0 };
    while (this.job) this.update();
  }

  // called every frame with the focus; true while a slide is under way
  update(fx, fz) {
    if (!this.job && fx !== undefined) {
      const ex = fx - this.midX, ez = fz - this.midZ;
      // the way it can step on each axis (0: no need, or the map ends there); the bigger miss goes first
      const sx = ex > SLIDE && this.cx0 + SLOTS < NCX ? 1 : ex < -SLIDE && this.cx0 > 0 ? -1 : 0;
      const sz = ez > SLIDE && this.cz0 + SLOTS < NCZ ? 1 : ez < -SLIDE && this.cz0 > 0 ? -1 : 0;
      let ax = null, d = 0;
      if (sx && (!sz || Math.abs(ex) >= Math.abs(ez))) { ax = 'x'; d = sx; } else if (sz) { ax = 'z'; d = sz; }
      // Disjoint windows can be prepared directly. Never run the solver on
      // dozens of intermediate strips just to catch up to a distant camera.
      const x0=Math.max(0,Math.min(NCX-SLOTS,Math.round((fx-MAP_X0)/CHUNK)-2));
      const z0=Math.max(0,Math.min(NCZ-SLOTS,Math.round((fz-MAP_Z0)/CHUNK)-2));
      if(Math.max(Math.abs(x0-this.cx0),Math.abs(z0-this.cz0))>=SLOTS+1){
        const incoming=[];
        for(let j=0;j<SLOTS;j++)for(let i=0;i<SLOTS;i++)incoming.push([x0+i,z0+j]);
        this.job={ax:'jump',d:1,x0,z0,incoming,prepared:0};
      } else if (ax) {
        const incoming = [];
        for (let k = 0; k < SLOTS; k++) {
          if (ax === 'x') incoming.push([d > 0 ? this.cx0 + SLOTS : this.cx0 - 1, this.cz0 + k]);
          else incoming.push([this.cx0 + k, d > 0 ? this.cz0 + SLOTS : this.cz0 - 1]);
        }
        this.job = { ax, d, incoming, prepared: 0 };
      }
    }
    const J = this.job;
    if (!J) return false;
    const t0 = now();
    if (J.prepared < J.incoming.length) {
      // one incoming chunk a frame
      const [cx, cz] = J.incoming[J.prepared];
      this.prepare(cx,cz,J.prepared);
      J.prepared++;
      const ms = now() - t0; this.stats.prepMs += ms; this.stats.maxPrepMs = Math.max(this.stats.maxPrepMs, ms);
      return true;
    }
    this.shift(J);
    this.job = null;
    const ms = now() - t0; this.stats.shiftMs += ms; this.stats.maxShiftMs = Math.max(this.stats.maxShiftMs, ms); this.stats.slides++;
    return true;
  }

  prepare(cx,cz,index) {
    const st = this.stage[index];
    st.wet = this.store.fillInto(cx,cz,st,FINE,0);
    // Generate the world-space strength field during each preparation
    // frame instead of all four (or sixteen) at the instant of handoff.
    const s=this.sand;
    s.roughPatch(Math.round((MAP_X0+cx*CHUNK+s.size/2)/s.dx)+s.roughOff,
      Math.round((MAP_Z0+cz*CHUNK+s.size/2)/s.dx)-s.roughOff,
      FINE,0,FINE,FINE,st.rough,st.grit);
    st.sig = signatureOf(st.h,st.mat,st.w,FINE,0,st.fresh,st.freshMat);
  }

  shift(J) {
    this.store.runoff?.join(this.sand);
    this.sites.handoff(J.incoming);
    const s = this.sand, n = s.n, S = FINE, nb = s.nb, BS = S / BLOCK, { ax, d } = J;
    // the river's drawn current comes off (it is laid on again for the new window: preserve.js riverEnds); the water
    // itself keeps flowing through the move (row 59)
    if (s.riverU) s.riverCurrent(null);
    // the chunks going out keep their detail if they were played on
    const outgoing = [], jump=ax==='jump';
    for (let k=0;k<J.incoming.length;k++){
      const sx = jump?k%SLOTS:ax === 'x' ? (d > 0 ? 0 : SLOTS - 1) : k, sz = jump?k>>2:ax === 'x' ? k : (d > 0 ? 0 : SLOTS - 1);
      const cx = this.cx0 + sx, cz = this.cz0 + sz;
      outgoing.push([cx, cz]);
      const q = sz * SLOTS + sx;
      // Preserve suspended material and face momentum even in unedited
      // chunks. A camera move must never trigger a settling pass.
      const base=sz*S*n+sx*S;
      let suspension=false;
      for(let j=0;j<BS && !suspension;j++){
        const start=(sz*BS+j)*nb+sx*BS;
        for(let i=start;i<start+BS;i++)if(s.sedBlock[i]){suspension=true;break;}
      }
      if(suspension || (this.touched[q] && this.signature(sx,sz)!==this.sig[q]))
        this.store.saveFrom(cx, cz, s, n, base);
    }
    if(jump){
      this.cx0=J.x0;this.cz0=J.z0;
      for(const a of [s.awake,s.dirty,s.wdirty,s.rainAt,s.rbM,s.dryB,s.riverMark])a?.fill(0);
    }else{
    // everything moves over by one chunk
    // Incoming columns overwrite every wrapped cell. One bulk move
    // replaces 512 per-row calls per field on east/west pans.
    const by=ax==='x'?S:S*n;
    for (const name of SHIFT_FIELDS) {
      const a=s[name];if(!a)continue;
      if(d>0)a.copyWithin(0,by);else a.copyWithin(by,0,a.length-by);
    }
    for (const a of [s.awake, s.dirty, s.wdirty]) shiftArray(a, ax, d, nb, BS);
    for (const name of WATER_BLOCKS) shiftArray(s[name], ax, d, nb, BS);
    // per-block bookkeeping moves with the ground too (left behind, it pointed at the wrong blocks: water stuck, then a flood)
    for (const nm of ['rainAt', 'rbM']) if (s[nm]) shiftArray(s[nm], ax, d, nb, BS);
    if (s.dryB) shiftArray(s.dryB, ax, d, nb, BS);
    if (s.riverMark) shiftArray(s.riverMark, ax, d, n, S);
    if (ax === 'x') this.cx0 += d; else this.cz0 += d;
    }
    s.springs = null; s.bedFed = false; s.pushN = 0;
    if (s.wKey) s.wKey.fill(-1);   // the water rectangles are rebuilt for the new window
    if(!jump){shiftArray(this.touched, ax, d, SLOTS, 1); shiftArray(this.sig, ax, d, SLOTS, 1);}
    if (s.ice) { s.iceStale = true; s.iceVer++; }   // (row 95: the ice's cells moved; sim.js iceCells finds them again)
    this.place();
    // On the overlapping seam retain sleeping and disturbed blocks separately.
    const rest=this.atRest;
    for(let b=0;b<rest.length;b++)rest[b]=s.wake[b]?0:1;
    // the new chunks come in
    let wet = false;
    for (let k=0;k<J.incoming.length;k++){
      const sx = jump?k%SLOTS:ax === 'x' ? (d > 0 ? SLOTS - 1 : 0) : k, sz = jump?k>>2:ax === 'x' ? k : (d > 0 ? SLOTS - 1 : 0);
      const st = this.stage[k], o = sz * S * n + sx * S;
      for (let j = 0; j < S; j++) {
        const a = j * S, b = o + j * n;
        s.h.set(st.h.subarray(a, a + S), b); s.m.set(st.m.subarray(a, a + S), b); s.w.set(st.w.subarray(a, a + S), b);
        s.mat.set(st.mat.subarray(a, a + S), b); s.under.set(st.under.subarray(a, a + S), b); s.top.set(st.top.subarray(a, a + S), b);
        s.fresh.set(st.fresh.subarray(a, a + S), b); s.pack.set(st.pack.subarray(a, a + S), b);
        if (s.rock) s.rock.set(st.rock.subarray(a, a + S), b);
        s.shore.set(st.shore.subarray(a, a + S), b);
        s.rough.set(st.rough.subarray(a,a+S),b);
        s.grit.set(st.grit.subarray(a,a+S),b);
        s.freshMat.set(st.freshMat.subarray(a,a+S),b); s.sed.fill(0, b, b + S); s.fine.fill(0, b, b + S); s.sedMat.fill(0, b, b + S);
        s.fineMat.fill(0,b,b+S);
        if(s.iceB)s.iceB.fill(0,b,b+S);
        if (s.ice) s.ice.fill(NaN, b, b + S);   // (row 95: a chunk's ice is not kept once it leaves the window)
        if (s.riverMark) s.riverMark.fill(0, b, b + S);
        if (st.live) {
          const q=st.live.s, off=st.live.base+j*q.n;
          for (const name of LIVE_ARRAYS) s[name].set(q[name].subarray(off,off+S),b);
        } else for(const name of TRANSIENT){
          const from=st.momentum?.[name];
          if(from)s[name].set(from.subarray(a,a+S),b);
          else s[name].fill(0,b,b+S);
        }
      }
      for (let bj = sz * BS; bj < sz * BS + BS; bj++) for (const name of WATER_BLOCKS) s[name].fill(0, bj * nb + sx * BS, bj * nb + sx * BS + BS);
      // Unworked landscape is already at rest. Edits still wake adjoining
      // cells normally. Keep the old seam's real active flags on overlap.
      for(let bj=sz*BS;bj<(sz+1)*BS;bj++){
        const offset=bj*nb+sx*BS, calm=st.ambient&&!st.live;
        rest.fill(calm?1:0,offset,offset+BS);
        const start=(bj-sz*BS)*BS;
        if(st.settling)s.awake.set(st.settling.subarray(start,start+BS),offset);
        else s.awake.fill(st.live?1:0,offset,offset+BS);
      }
      const suspension=!!st.momentum?.sed;
      st.momentum=null;
      wet = wet || st.wet;
      if (st.live || suspension) {
        for (let bj=sz*BS; bj<(sz+1)*BS; bj++)
          s.sedBlock.fill(1,bj*nb+sx*BS,bj*nb+sx*BS+BS);
      }
      this.touched[sz * SLOTS + sx] = st.live || suspension ? 1 : 0;
      st.live=null;
      this.sig[sz * SLOTS + sx] = st.sig;
    }
    // Recount wet blocks along the new edge and the seam.
    const lo = ax === 'x' ? (d > 0 ? nb - BS - 1 : 0) : 0, hi = ax === 'x' ? (d > 0 ? nb - 1 : BS) : nb - 1;
    const lo2 = ax === 'z' ? (d > 0 ? nb - BS - 1 : 0) : 0, hi2 = ax === 'z' ? (d > 0 ? nb - 1 : BS) : nb - 1;

    // the new chunks' water (and the seam's) is counted and woken; the water that stayed carries on as it was
    s.waterAfterShift(lo, hi, lo2, hi2,rest);
    this.store.runoff?.sync(s);
    if (this.onShift) this.onShift(ax, d, outgoing, J.incoming);
  }

  // Open water lying still at its level (the lake, the river) needs no simulating: after the water state is rebuilt,
  // only blocks holding other water (poured, running, or a lake cell off its level) are kept awake. Digging or driving
  // in the lake wakes its blocks as usual (sim.js wakeCells), so it ripples and flows where it is disturbed.
  // After a slide only the new chunks and the seam (blocks bi0..bi1 x bj0..bj1) are looked at; the rest stay as they were.
  calmSea(bi0 = 0, bi1 = this.sand.nb - 1, bj0 = 0, bj1 = this.sand.nb - 1) {
    const s = this.sand, n = s.n, nb = s.nb, B = BLOCK, L = s.seaLevel, w = s.w, h = s.h, sh = s.shore;
    let any = false;
    for (let b = 0; b < nb * nb; b++) {
      if (!s.wake[b]) continue;
      const bi = b % nb, bj = (b / nb) | 0;
      if (bi < bi0 || bi > bi1 || bj < bj0 || bj > bj1) { any = true; continue; }
      const i0 = (b % nb) * B, j0 = ((b / nb) | 0) * B;
      let calm = L > 0;
      for (let j = j0; j < j0 + B && calm; j++) for (let k = j * n + i0, e = k + B; k < e; k++) {
        const wk = w[k];
        if (wk > 0 && (sh[k] !== 255 || Math.abs(h[k] + wk - L) > 0.004)) { calm = false; break; }
      }
      if (calm) s.wake[b] = 0; else any = true;
    }
    s.waterOn = any;
  }
}

// move a square array (side n) by `by` along x or z, toward the low side when d > 0 (the window moved up)
function shiftArray(a, ax, d, n, by) {
  if (ax === 'x') {
    for (let j = 0; j < n; j++) {
      const r = j * n;
      if (d > 0) a.copyWithin(r, r + by, r + n); else a.copyWithin(r + by, r, r + n - by);
    }
  } else if (d > 0) a.copyWithin(0, by * n, n * n); else a.copyWithin(by * n, 0, n * n - by * n);
}

// wall-clock milliseconds (the test harness fakes performance.now, so the real clock is used there when it can be)
const now = typeof process !== 'undefined' && process.hrtime ? () => Number(process.hrtime.bigint()) / 1e6 : () => performance.now();

// the signature of one chunk's worth of cells (row stride n, starting at cell o); see SimWindow.signature
function signatureOf(h, mat, w, n, o, fresh, freshMat) {
  let a = 0;
  for (let j = 0; j < FINE; j++) {
    const r = o + j * n;
    for (let i = 0; i < FINE; i++) {
      const k = r + i, wt = 1 + ((i * 7919 + j * 104729) % 1009) / 1009;
      if(fresh[k]>0)a+=(fresh[k]+freshMat[k]+1)*wt;
      a += (Math.round(h[k] * 512) + mat[k] * 4099 + Math.round(w[k] * 512) * 7) * wt;
    }
  }
  return a;
}
