import * as THREE from 'three';
import { CELL, strokeOf } from '../region.js';
import { obstacleDiscs } from '../contact.js';
import { BK, CB, CH, DK, GR, ST, TAU, Y, YD, box, clamp, cyl, lerp, pin, rbox, rod, solve2, wrapAngle } from './kit.js';

// ======================================================================================================================
//                         The cement mixer's pump boom (row 48): set up, unfold, pour the brushed shape
// ======================================================================================================================
// "if i brush a line with the cement truck, i expect a line of that material" and "i expect the cement truck to set
// up. then extend its boom and move it left and right and extend farther to pour in shape."
// So the mixer works like a concrete pump truck. A turret behind the cab carries a three-part boom that lies folded
// back over the drum while it drives. Given a brushed shape it drives to a spot beside the shape, stops, puts four
// outrigger legs down (a soft clunk), lifts and unfolds the boom, and swings it left and right and reaches in and out
// so the hose at its end moves over every brushed cell, row by row across the way the brush went. Each cell gets the
// same amount, laid in four small even parts, so a brushed line comes out as an even ribbon and a brushed patch as an
// even layer. Cells the boom can't reach from there wait: it folds up, drives on and sets up again.
//
// The boom's frame: the turret sits on a column at (0, TURRET_Y, TURRET_Z) on the truck and turns (yaw, 0 = toward
// the cab, PI = back over the drum). The first section pivots on top of the turret (pitch a1 above level); the second
// hangs off its end (q2, relative), the third off the second's end (q3, relative). The sections are offset sideways in
// their own frame so that folded (q2 = PI, q3 = -PI) they stack on top of each other instead of through each other.
export const BOOM = {
  TZ: 0.86, TY: 2.45, PIV: 0.25,        // turret column on the truck (local z, top y) and the pivot above the turret
  L1: 3.0, L2: 2.8, L3: 2.5,            // section lengths
  O2: -0.25, O3: -0.5,                  // the second section's offset in its frame, and where the third hangs off it
  HOSE: 1.05, TIP_UP: 0.42,             // the end hose's length, and how high its mouth hangs over the ground
  RMIN: 1.8, RMAX: 6.6,                 // how near and how far (from the turret) the hose pours
};
const D2 = Math.atan2(BOOM.O3, BOOM.L2), L2E = Math.hypot(BOOM.L2, BOOM.O3);
export const FOLDED = { yaw: Math.PI, a1: 0, q2: Math.PI, q3: -Math.PI };
// the legs: two pairs that slide out sideways from under the chassis, each with a jack that goes down to the sand
// the truck's body along its length, [z, r] in its own frame (contact.js has the same circles for the mixer)
const BODY = [[1.22, 1.14], [0.06, 1.14], [-1.1, 1.14], [-2.45, 0.68]];
export const LEGS = { z: [0.72, -2.0], out0: 0.55, out1: 1.72, y: 0.66 };
// what the truck covers on the ground (in its own frame) with its legs down: the hose never pours there
export function underTruck(lx, lz) {
  if (Math.abs(lx) < 1.45 && lz > -2.95 && lz < 2.5) return true;
  for (const z of LEGS.z) if (Math.abs(lz - z) < 0.55 && Math.abs(lx) < LEGS.out1 + 0.5) return true;
  return false;
}

// the boom's pose for a hose over a point r out from the turret's axis, with the boom's tip y above the pivot (in
// the pivot's frame): steep near the truck, flatter far out, the knuckle between the outer two sections up
export function solveBoom(r, y, out = {}) {
  const f = clamp((r - BOOM.RMIN) / (BOOM.RMAX - BOOM.RMIN), 0, 1);
  const a1 = lerp(1.22, 0.5, f);
  const ex = BOOM.L1 * Math.cos(a1), ey = BOOM.L1 * Math.sin(a1);
  const [b2, b3] = solve2(r - ex, y - ey, L2E, BOOM.L3);
  const p2 = b2 - D2;                    // the second section's own heading (its far joint sits off its line)
  out.a1 = a1;
  out.q2 = wrapAngle(p2 - a1);
  if (out.q2 > Math.PI - 0.05) out.q2 -= TAU;   // always unfolded the same way round (up and over)
  out.q3 = wrapAngle(b3 - p2);
  return out;
}

// ------------------------------------------------------------------ the parts (built into the mixer's template)
export function buildBoom(root) {
  // the column behind the cab, the turret on it and the outrigger boxes under the chassis
  const b = new CB();
  b.add(rbox(0.42, BOOM.TY - 0.7, 0.34, 0.05), Y, 0, (BOOM.TY + 0.7) / 2, BOOM.TZ);
  b.add(box(0.5, 0.06, 0.42), DK, 0, BOOM.TY - 0.03, BOOM.TZ, 0, 0, 0, false);
  for (const z of LEGS.z) {
    b.add(box(1.16, 0.2, 0.24), YD, 0, LEGS.y, z);                                  // the box the legs slide out of
    for (const sx of [-1, 1]) b.add(box(0.03, 0.22, 0.26), DK, sx * 0.58, LEGS.y, z, 0, 0, 0, false);
  }
  b.build(root);

  const turret = new THREE.Group(); turret.name = 'turret';
  turret.position.set(0, BOOM.TY, BOOM.TZ);
  const t = new CB();
  t.add(cyl(0.34, 0.1, 20), DK, 0, 0.05, 0);                                        // slewing ring
  t.add(rbox(0.56, 0.26, 0.56, 0.06), Y, 0, 0.2, 0);
  for (const sx of [-1, 1]) t.add(box(0.06, 0.34, 0.36), Y, sx * 0.2, BOOM.PIV, 0.02);  // cheeks round the pivot
  t.add(pin(0.07, 0.5), CH, 0, BOOM.PIV, 0);
  t.add(box(0.3, 0.03, 0.3), DK, 0, 0.34, -0.06, 0, 0, 0, false);
  t.build(turret);
  root.add(turret);

  // the three sections: yellow boxes with dark hinge knuckles and a grey pipe along the top of each
  const sec = (name, L, h, w, oy) => {
    const g = new THREE.Group(); g.name = name;
    const s = new CB();
    s.add(rbox(w, h, L, 0.04), Y, 0, oy, L / 2);
    s.add(box(w * 0.7, 0.025, L * 0.92), YD, 0, oy + h / 2 + 0.01, L / 2, 0, 0, 0, false);   // its top, a shade darker
    s.add(rod(0.045, L * 0.9, 8), ST, w / 2 + 0.05, oy + 0.02, L / 2);                         // the concrete pipe
    for (const z of [0.25, L * 0.5, L - 0.25]) s.add(box(0.06, 0.1, 0.06), DK, w / 2 + 0.03, oy + 0.02, z, 0, 0, 0, false);
    s.add(pin(0.075, w + 0.12), DK, 0, oy, 0.06);                                     // the knuckle at its foot
    s.add(pin(0.06, w + 0.1), DK, 0, oy, L - 0.08);                                   // and at its end
    s.build(g);
    return g;
  };
  const s1 = sec('boom1', BOOM.L1, 0.26, 0.24, 0);
  s1.position.set(0, BOOM.PIV, 0);
  turret.add(s1);
  const s2 = sec('boom2', BOOM.L2, 0.22, 0.2, BOOM.O2);
  s2.position.set(0, 0, BOOM.L1);
  s1.add(s2);
  const s3 = sec('boom3', BOOM.L3, 0.18, 0.16, 0);
  s3.position.set(0, BOOM.O3, BOOM.L2);
  s2.add(s3);
  // the end hose: hangs straight down from the tip (its group is turned back level every frame)
  const hose = new THREE.Group(); hose.name = 'boomHose';
  hose.position.set(0, -0.06, BOOM.L3);
  s3.add(hose);
  const hs = new THREE.Group(); hs.name = 'boomHoseLen';
  hose.add(hs);
  const h = new CB();
  h.add(cyl(0.075, 1, 10).translate(0, -0.5, 0), BK);
  h.add(cyl(0.095, 0.08, 12).translate(0, -0.96, 0), GR, 0, 0, 0, 0, 0, 0, false);  // its steel mouth
  h.build(hs, { thickness: 0.015 });
  const clamp0 = new CB();
  clamp0.add(cyl(0.1, 0.12, 12), DK, 0, -0.02, 0);
  clamp0.build(hose);

  // the four legs: a beam that slides out and a jack with a round foot that goes down
  for (let k = 0; k < 4; k++) {
    const sx = k % 2 ? -1 : 1, z = LEGS.z[k >> 1];
    const g = new THREE.Group(); g.name = 'leg' + k;
    g.position.set(sx * LEGS.out0, LEGS.y, z);
    const l = new CB();
    l.add(box(1.3, 0.14, 0.16), Y, -sx * 0.6, 0, 0);
    l.add(box(0.2, 0.3, 0.2), Y, 0, 0, 0);
    l.add(box(0.06, 0.02, 0.17), DK, -sx * 0.25, 0.08, 0, 0, 0, 0, false);
    l.build(g);
    const jack = new THREE.Group(); jack.name = 'jack' + k;
    const j = new CB();
    j.add(cyl(0.065, 1, 10).translate(0, -0.5, 0), ST);
    j.build(jack, { thickness: 0.012 });
    g.add(jack);
    const foot = new THREE.Group(); foot.name = 'foot' + k;
    const f = new CB();
    f.add(cyl(0.2, 0.06, 16), DK, 0, 0.03, 0);
    f.add(cyl(0.08, 0.08, 10), DK, 0, 0.08, 0);
    f.build(foot);
    g.add(foot);
    root.add(g);
  }
}

// ------------------------------------------------------------------ a pour: the cells to cover and how
// job: { cells (cell indices of the mixer's painted area), done (Set), skip (Set), per (volume per cell),
//        ux, uz, sx, sz (the way the brush went and where it began) }
export function newJob(area, cells, reg) {
  const st = strokeOf(reg), I = reg.info();
  const ux = st ? st.dx : I.ax, uz = st ? st.dz : I.az;
  const sx = st ? st.x : I.cx - ux * 50, sz = st ? st.z : I.cz - uz * 50;
  return { cells: cells.slice(), done: new Set(), skip: new Set(), per: 0, ux, uz, sx, sz, fails: 0, setups: 0, bad: [], want: null };
}
export function addCells(job, cells) { for (const c of cells) if (!job.cells.includes(c)) job.cells.push(c); }
export function left(job) { return job.cells.filter((c) => !job.done.has(c) && !job.skip.has(c)); }
const along = (job, A, c) => (A.cx(c) - job.sx) * job.ux + (A.cz(c) - job.sz) * job.uz;
const across = (job, A, c) => -(A.cx(c) - job.sx) * job.uz + (A.cz(c) - job.sz) * job.ux;

// the cells the hose reaches with the truck at (x, z) facing h
export function reachable(A, cells, x, z, h) {
  const s = Math.sin(h), c = Math.cos(h), tx = x + s * BOOM.TZ, tz = z + c * BOOM.TZ, out = [];
  for (const k of cells) {
    const wx = A.cx(k), wz = A.cz(k), d = Math.hypot(wx - tx, wz - tz);
    if (d < BOOM.RMIN || d > BOOM.RMAX) continue;
    const dx = wx - x, dz = wz - z;
    if (underTruck(dx * c - dz * s, dx * s + dz * c)) continue;
    out.push(k);
  }
  return out;
}

// where to set up next: a spot beside the shape from which the hose reaches the first cell still to pour (where the
// brush began) and as many others as it can, not on the shape, not on other machines, not too far to drive. Null when
// nothing is left. m: the mixer (its position, crowd() and clampXZ()).
export function pickSetup(m, A, job) {
  const rem = left(job);
  if (!rem.length) return null;
  let first = rem[0], fu = Infinity;
  for (const c of rem) { const u = along(job, A, c); if (u < fu) { fu = u; first = c; } }
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const c of rem) { x0 = Math.min(x0, A.cx(c)); x1 = Math.max(x1, A.cx(c)); z0 = Math.min(z0, A.cz(c)); z1 = Math.max(z1, A.cz(c)); }
  // only spots from which the first cell is in reach
  const fx = A.cx(first), fz = A.cz(first), R = BOOM.RMAX + 1;
  x0 = Math.max(x0 - R, fx - R); x1 = Math.min(x1 + R, fx + R); z0 = Math.max(z0 - R, fz - R); z1 = Math.min(z1 + R, fz + R);
  // Eddie: "park parallel to the shape": the truck lines up with the way the brush went (either way round); across it
  // only when no spot alongside reaches anything
  const hu = Math.atan2(job.ux, job.uz), heads = [hu, hu + Math.PI, hu + Math.PI / 2, hu - Math.PI / 2];
  const p = m.root.position, step = rem.length > 400 ? 1.25 : 1;
  const sample = rem.length > 300 ? rem.filter((c, i) => i % 2 === 0) : rem;   // big patches: count every other cell
  const sand = m.sand, done = [...job.done];
  // the boulders, logs and other machines' bodies: the truck parks with room round it (it got wedged on a boulder once
  // and could not get off it)
  const all = obstacleDiscs(m, []), discs = [];
  for (let k = 0; k < all.length; k += 3) {
    const r = all[k + 2] + 4.5;   // only what stands near the spots tried
    if (all[k] > x0 - r && all[k] < x1 + r && all[k + 1] > z0 - r && all[k + 1] < z1 + r) discs.push(all[k], all[k + 1], all[k + 2]);
  }
  const clear = (x, z, s, c) => {
    for (const [bz, br] of BODY) {
      const px = x + s * bz, pz = z + c * bz;
      for (let k = 0; k < discs.length; k += 3) if (Math.hypot(discs[k] - px, discs[k + 1] - pz) < discs[k + 2] + br + 0.5) return false;
    }
    return true;
  };
  let best = null, bs = -Infinity;
  for (let x = x0; x <= x1; x += step) for (let z = z0; z <= z1; z += step) {
    const [cx, cz] = m.clampXZ(x, z, 2.2);
    if (Math.hypot(cx - x, cz - z) > 0.05) continue;
    if (!sand.inside(x, z, 1)) continue;
    const crowd = m.crowd(x, z);
    if (crowd > 0.3) continue;
    // a spot the truck set out for and could not get to (something in the way): somewhere else this time
    if (job.bad && job.bad.some((b) => Math.hypot(b[0] - x, b[1] - z) < 1.6)) continue;
    // standing in water: the legs would go into the pond
    const [ci, cj] = sand.toCell(x, z), ii = Math.round(ci), jj = Math.round(cj);
    if (ii >= 0 && jj >= 0 && ii < sand.n && jj < sand.n && sand.w[sand.idx(ii, jj)] > 0.05) continue;
    // driving over what is already poured leaves ruts in it
    let over = 0;
    const dl = Math.hypot(x - p.x, z - p.z), ns = Math.ceil(dl / 0.75);
    if (done.length) for (let k = 1; k <= ns; k++) { const q = A.cellOf(p.x + (x - p.x) * k / ns, p.z + (z - p.z) * k / ns); if (q >= 0 && job.done.has(q)) over++; }
    for (const h of heads) {
      const s = Math.sin(h), c = Math.cos(h), tx = x + s * BOOM.TZ, tz = z + c * BOOM.TZ;
      const df = Math.hypot(fx - tx, fz - tz);
      if (df < BOOM.RMIN || df > BOOM.RMAX) continue;
      if (!clear(x, z, s, c)) continue;
      let n = 0, under = 0;
      for (const k of sample) {
        const wx = A.cx(k), wz = A.cz(k), dx = wx - x, dz = wz - z;
        const lx = dx * c - dz * s, lz = dx * s + dz * c;
        if (underTruck(lx, lz)) { under++; continue; }
        const d = Math.hypot(wx - tx, wz - tz);
        if (d >= BOOM.RMIN && d <= BOOM.RMAX) n++;
      }
      // the truck standing on the very first cell: no good
      { const dx = fx - x, dz = fz - z; if (underTruck(dx * c - dz * s, dx * s + dz * c)) continue; }
      for (const k of done) { const dx = A.cx(k) - x, dz = A.cz(k) - z; if (underTruck(dx * c - dz * s, dx * s + dz * c)) under += 3; }
      const sc = n - under * 1.5 - dl * 0.15 - crowd * 20 - over * 4 - Math.abs(wrapAngle(h - m.heading)) * 0.5 - (h === heads[2] || h === heads[3] ? 1000 : 0);
      if (sc > bs) { bs = sc; best = { x, z, h }; }
    }
  }
  return best;
}

// the cells of one set-up in pouring order: rows across the way the brush went, from where it began, each row swept
// one way and the next back (the boom swings left and right, row after row it reaches further on)
export function pathOf(A, job, cells) {
  const rows = new Map();
  for (const c of cells) {
    const r = Math.round(along(job, A, c) / CELL);
    if (!rows.has(r)) rows.set(r, []);
    rows.get(r).push(c);
  }
  const keys = [...rows.keys()].sort((a, b) => a - b), out = [];
  keys.forEach((r, i) => {
    const row = rows.get(r).sort((a, b) => across(job, A, a) - across(job, A, b));
    if (i % 2) row.reverse();
    out.push(...row);
  });
  return out;
}

// where in a cell each quarter of its pour goes (a small square, swept as the hose crosses it)
export const QUARTERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [a * CELL * 0.25, b * CELL * 0.25]);

// Eddie: "fresh pour is no-drive for every machine until it sets". Each poured cell is fresh for SET_TIME seconds of
// play after its pour; until then no machine should drive onto it. Kept by the CELL grid of region.js, so a lookup
// is one map read (cheap enough for route planning).
//   onFresh(x, z, margin = 0)  true while (x, z), or a cell within margin of it, is a pour that has not set yet
//   freshCells()               [[x, z], ...] the middles of every cell still setting (for routing or a picture)
// The mixer marks a cell when its pour is done and moves the clock on in its update.
export const SET_TIME = 45;
const FRESH = new Map();   // cell key -> time its pour was done
let NOW = 0, pruneAt = 0;
const keyOf = (i, j) => (i + 2048) * 4096 + (j + 2048);
export function markFresh(x, z) { FRESH.set(keyOf(Math.floor(x / CELL), Math.floor(z / CELL)), NOW); }
export function tickFresh(time) {
  if (time < NOW - 1) { FRESH.clear(); pruneAt = 0; }   // the clock started again (a new day)
  NOW = time;
  if (time < pruneAt || !FRESH.size) return;
  pruneAt = time + 2;
  for (const [k, t] of FRESH) if (time - t >= SET_TIME) FRESH.delete(k);
}
export function onFresh(x, z, margin = 0) {
  if (!FRESH.size) return false;
  const i0 = Math.floor((x - margin) / CELL), i1 = Math.floor((x + margin) / CELL);
  const j0 = Math.floor((z - margin) / CELL), j1 = Math.floor((z + margin) / CELL);
  for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
    const t = FRESH.get(keyOf(i, j));
    if (t !== undefined && NOW - t < SET_TIME) return true;
  }
  return false;
}
export function freshCells() {
  const out = [];
  for (const [k, t] of FRESH) if (NOW - t < SET_TIME) out.push([(Math.floor(k / 4096) - 2048 + 0.5) * CELL, (k % 4096 - 2048 + 0.5) * CELL]);
  return out;
}
export function clearFresh() { FRESH.clear(); NOW = 0; pruneAt = 0; }
