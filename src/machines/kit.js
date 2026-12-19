import {tread} from '../support.js';
import * as THREE from 'three';
import { GROUND } from '../sim.js';
import { toon, hazardTexture, grilleTexture, glassTexture } from '../toon.js';
import * as D from '../detail.js';
import { inArea } from '../region.js';
import { lampAt } from '../lights.js';

// ------------------------------------------------------------------ palette
export const Y = 0xf2b705, YD = 0xd99a00, DK = 0x3a3e45, BK = 0x1f2124, ST = 0xd7dce3, RD = 0xc8452f, RB = 0x2b2d30;
export const WH = 0xf1efe8, OR = 0xee7a22, BL = 0x3d86c6, GR = 0x8a9097, CH = 0xeef1f4, AMB = 0xffa531, LR = 0xd84a3a;

export const TAU = Math.PI * 2;
export const ease = (t) => (t < 0 ? 0 : t > 1 ? 1 : t * t * (3 - 2 * t));
export const lerp = (a, b, t) => a + (b - a) * t;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const wrapAngle = (a) => { while (a > Math.PI) a -= TAU; while (a < -Math.PI) a += TAU; return a; };
export const lerpAngle = (a, b, t) => a + wrapAngle(b - a) * t;
export const SLEEP_AFTER = 25;
export const NAP_AFTER = 2.5;            // woken only to make way: back to sleep this long after it got clear
export const MAX_TAPS = 8;

// ------------------------------------------------------------------ geometry helpers
export function rbox(w, h, d, r = 0.04) {
  r = Math.min(r, w / 2 - 0.002, h / 2 - 0.002, d / 2 - 0.002);
  const s = new THREE.Shape();
  const x = -w / 2 + r, y = -h / 2 + r, W = w - 2 * r, H = h - 2 * r;
  s.moveTo(x, y); s.lineTo(x + W, y); s.lineTo(x + W, y + H); s.lineTo(x, y + H); s.lineTo(x, y);
  const g = new THREE.ExtrudeGeometry(s, { depth: Math.max(0.001, d - 2 * r), bevelEnabled: true, bevelThickness: r, bevelSize: r, bevelSegments: 2, curveSegments: 4 });
  g.translate(0, 0, -(d - 2 * r) / 2);
  return g;
}
export const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
export const cyl = (r, h, seg = 16, r2) => new THREE.CylinderGeometry(r2 ?? r, r, h, seg);
export const pin = (r, len, seg = 12) => cyl(r, len, seg).rotateZ(Math.PI / 2);          // along x
export const rod = (r, len, seg = 12) => cyl(r, len, seg).rotateX(Math.PI / 2);          // along z
export const sphere = (r, a = 12, b = 8) => new THREE.SphereGeometry(r, a, b);
// profile in (z,y) extruded across x, centred on x
export function profile(points, width, bevel = 0.015) {
  const s = new THREE.Shape(points.map(([z, y]) => new THREE.Vector2(z, y)));
  const g = new THREE.ExtrudeGeometry(s, { depth: width, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 1, curveSegments: 6 });
  g.translate(0, 0, -width / 2);
  g.rotateY(-Math.PI / 2);
  return g;
}
export function tube(points, r, seg = 20) {
  const c = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  return new THREE.TubeGeometry(c, seg, r, 6, false);
}
export const torus = (R, r, a = 20, b = 6) => new THREE.TorusGeometry(R, r, b, a);

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);
export function mat(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  _e.set(rx, ry, rz, 'YXZ'); _q.setFromEuler(_e); _p.set(x, y, z);
  return new THREE.Matrix4().compose(_p, _q, _s);
}

// ------------------------------------------------------------------ shared materials
let MATS = null;
export function mats() {
  if (MATS) return MATS;
  MATS = {
    vc: toon(0xffffff, { vertexColors: true }),
    glass: toon(0xffffff, { map: glassTexture() }),
    hazard: toon(0xffffff, { map: hazardTexture() }),
    grille: toon(0xffffff, { map: grilleTexture() }),
    sand: toon(0xe3c286),
    wet: toon(0xa08a66),
    steelBasic: new THREE.MeshBasicMaterial({ color: 0xc9ced6 }),
  };
  return MATS;
}
// a load's look for each kind of ground (0 sand, 1 soil, 2 gravel, 3 clay); sand keeps the old load colour
export let LOOKS = null;
export function loadLook(k) {
  if (!LOOKS) LOOKS = [mats().sand, ...GROUND.slice(1).map((g) => toon(g.gcol[0]))];
  return LOOKS[k] || LOOKS[0];
}
export { loadKind } from '../materials.js';

// Collects pieces for one rigid part (detail.js): one toon mesh on the shared atlas (glass, hazard and grille pictures
// folded in), one outline, one fine-detail mesh drawn only up close, and a mesh for clear glass.
export const CB = D.DB;

export function marker(parent, name, x, y, z) {
  const o = new THREE.Object3D();
  o.name = name; o.position.set(x, y, z);
  parent.add(o);
  return o;
}

// ------------------------------------------------------------------ common parts
// A tyre with chunky tread, a painted rim, hub and lug nuts. Axis along x; outer face toward sx.
function wheel(b, r, w, sx = 1, rim = Y, { x = 0, y = 0, z = 0, lugs = 14, dual = false } = {}) {
  const pr = [[r * 0.62, -w / 2], [r * 0.9, -w / 2], [r * 0.98, -w * 0.42], [r, -w * 0.25], [r, w * 0.25], [r * 0.98, w * 0.42], [r * 0.9, w / 2], [r * 0.62, w / 2]]
    .map(([a, c]) => new THREE.Vector2(a, c));
  const tyre = new THREE.LatheGeometry(pr, 22).rotateZ(Math.PI / 2);
  b.add(tyre, RB, x, y, z);
  for (let k = 0; k < lugs; k++) {
    const a = k / lugs * TAU;
    for (const side of [-1,1]) {
      const t = a + side*.24/lugs;
      // Cut the chevron in the tangent plane before turning it around the hub.
      // Applying yaw after rotation makes the side lugs stick out radially.
      b.add(box(w*.51, Math.min(.06,r*.15), r*2.65/lugs).rotateY(side*.42), k%3 ? BK : 0x26292b,
        x+side*w*.236, y+Math.cos(t)*r, z+Math.sin(t)*r, t, 0, 0, false);
    }
  }
  const face = sx * w * 0.42;
  b.add(cyl(r * 0.6, w * 0.86, 18).rotateZ(Math.PI / 2), rim, x, y, z);                  // rim barrel
  b.add(cyl(r * 0.64, 0.035, 18).rotateZ(Math.PI / 2), rim, x + face, y, z);             // rim lip
  b.add(cyl(r * 0.26, 0.08, 12).rotateZ(Math.PI / 2), ST, x + face + sx * 0.02, y, z);   // hub
  b.add(cyl(r * 0.12, 0.05, 10).rotateZ(Math.PI / 2), DK, x + face + sx * 0.07, y, z, 0, 0, 0, false); // hub cap
  for (let k = 0; k < 6; k++) {
    const a = k / 6 * TAU;
    b.add(cyl(0.018, 0.05, 6).rotateZ(Math.PI / 2), CH, x + face + sx * 0.05, y + Math.cos(a) * r * 0.18, z + Math.sin(a) * r * 0.18, 0, 0, 0, false);
  }
  if (dual) b.add(cyl(r * 0.6, 0.02, 18).rotateZ(Math.PI / 2), DK, x, y, z, 0, 0, 0, false);
  D.wheelExtras(b, r, w, sx, x, y, z);   // bead ring, rim holes and a valve, up close
  // a raised shoulder rib between the lugs on both sides of the tread
  for (const side of [-1, 1]) b.f(new THREE.TorusGeometry(r * 0.985, 0.012, 4, 22).rotateY(Math.PI / 2), BK, x + side * w * 0.36, y, z);
}

// a closed cab with glass all round; returns the roof top height
export function cab(b, { x = 0, y, z, w, h, d, frame = Y, roof = Y, mirror = 1, glassBack = true, wiper = true, lever = false, livery = true }) {
  const m = mats(), cg = D.clearGlass();
  const gh = h * 0.8, gy = y + h * 0.52, g0 = gy - gh / 2, g1 = gy + gh / 2;
  // a real little room: floor, low walls under the glass, a header band over it, a dark back wall inside
  b.add(box(w - 0.06, 0.04, d - 0.06), DK, x, y + 0.02, z, 0, 0, 0, false);
  b.add(box(w - 0.04, g0 - y, 0.04), frame, x, (y + g0) / 2, z + d / 2 - 0.02);
  for (const sx of [-1, 1]) b.add(box(0.04, g0 - y, d - 0.04), frame, x + sx * (w / 2 - 0.02), (y + g0) / 2, z);
  b.add(box(w - 0.04, y + h - g1, 0.04), frame, x, (g1 + y + h) / 2, z + d / 2 - 0.02);
  for (const sx of [-1, 1]) b.add(box(0.04, y + h - g1, d - 0.04), frame, x + sx * (w / 2 - 0.02), (g1 + y + h) / 2, z);
  const bt = glassBack ? gy + gh * 0.1 - gh * 0.375 : y + h;
  b.add(box(w - 0.04, bt - y, 0.04), frame, x, (y + bt) / 2, z - d / 2 + 0.02);
  b.add(box(w - 0.12, bt - y - 0.04, 0.02), DK, x, (y + bt) / 2, z - d / 2 + 0.05, 0, 0, 0, false);
  if (glassBack) b.add(box(w - 0.04, y + h - (gy + gh * 0.475), 0.04), frame, x, (gy + gh * 0.475 + y + h) / 2, z - d / 2 + 0.02);
  // clear glass all round, so the driver shows through
  b.add(box(w - 0.1, gh, 0.02), cg, x, gy, z + d / 2 - 0.01, 0, 0, 0, false);
  if (glassBack) b.add(box(w - 0.1, gh * 0.75, 0.02), cg, x, gy + gh * 0.1, z - d / 2 + 0.01, 0, 0, 0, false);
  b.add(box(0.02, gh, d - 0.12), cg, x + w / 2 - 0.01, gy, z, 0, 0, 0, false);
  b.add(box(0.02, gh, d - 0.12), cg, x - w / 2 + 0.01, gy, z, 0, 0, 0, false);
  for (const [px, pz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]])
    b.add(box(0.07, h + 0.02, 0.07), frame, x + px * (w / 2 - 0.02), y + h / 2, z + pz * (d / 2 - 0.02)); // pillars
  b.add(box(w + 0.02, 0.07, 0.07), frame, x, y + 0.04, z + d / 2 - 0.02);                    // sills
  b.add(box(0.07, 0.07, d), frame, x + w / 2 - 0.02, y + 0.04, z);
  b.add(box(0.07, 0.07, d), frame, x - w / 2 + 0.02, y + 0.04, z);
  b.add(rbox(w + 0.1, 0.09, d + 0.12, 0.035), roof, x, y + h + 0.045, z);                    // roof
  b.add(box(w, 0.025, 0.07), DK, x, y + h + 0.03, z + d / 2 + 0.07, 0.1, 0, 0);               // sun visor (short, so the driver shows)
  D.roofKit(b,x,y+h+.09,z,w,d,roof,livery);
  for (const side of [-1,1]) {
    const px = x + side*(w*.5+.017);
    b.add(box(.052,.063,d*.98),DK,px,g0,z,0,0,0,false);
    b.add(box(.036,gh,.045),BK,px,gy,z-d*.23,0,0,0,false);
    D.grab(b,[px+side*.035,g0+.04,z+d*.34],[px+side*.035,g0+gh*.55,z+d*.34],frame,.018);
  }
  // door frame and hinges on the left side, a gutter strip round the roof, an aerial with a ball on top
  D.seam(b, x + w / 2, gy - 0.02, z + 0.02, d - 0.2, gh + 0.06, 'x', frame === Y ? YD : DK, 0.03);
  D.boltLine(b, [x + w / 2 + 0.01, gy + gh * 0.32, z + d / 2 - 0.09], [x + w / 2 + 0.01, gy - gh * 0.32, z + d / 2 - 0.09], 2, 'x', 1.6, DK);
  b.f(box(w + 0.12, 0.018, 0.02), DK, x, y + h + 0.005, z + d / 2 + 0.06);
  b.f(box(w + 0.12, 0.018, 0.02), DK, x, y + h + 0.005, z - d / 2 - 0.06);
  b.add(cyl(0.008, 0.36, 5), BK, x - w / 2 + 0.06, y + h + 0.27, z - d / 2 + 0.02, -0.12, 0, 0, false);
  b.add(sphere(0.022, 6, 4), RD, x - w / 2 + 0.06, y + h + 0.45, z - d / 2 - 0.0, 0, 0, 0, false);
  // two little work lights on the back corners of the roof
  for (const sx of [-1, 1]) D.workLight(b, x + sx * (w / 2 - 0.1), y + h + 0.15, z - d / 2 + 0.02, -1, 0.85);
  if (wiper) {
    for (const wx of w > 1.4 ? [-w * 0.22, w * 0.18] : [w * 0.05]) D.wiper(b, x + wx, g0 + 0.03, z + d / 2, gh * 0.62, 0.55, 1);
  }
  // seat, dashboard and the driver (on the left in a wide truck cab, with an empty seat for a friend)
  D.driver(b, { x, y, z, w, h, d, lever, hat: frame === Y ? WH : undefined });
  // mirror on a stalk and a door handle
  if (mirror) {
    for (const sx of mirror === 2 ? [1, -1] : [1]) {
      b.add(cyl(0.014, 0.42, 6), DK, x + sx * (w / 2 + 0.1), y + h * 0.55, z + d / 2 - 0.05, 0, 0, sx * 0.5);
      b.add(rbox(0.04, 0.2, 0.13, 0.015), DK, x + sx * (w / 2 + 0.2), y + h * 0.72, z + d / 2 - 0.05);
      b.addT(box(0.012, 0.16, 0.1), m.glass, x + sx * (w / 2 + 0.225), y + h * 0.72, z + d / 2 - 0.05);
    }
  }
  b.add(box(0.012, 0.012, 0.16), BK, x + w / 2 + 0.012, y + h * 0.45, z - d * 0.1);
  b.add(cyl(0.016, h * 0.55, 6), YD, x + w / 2 + 0.05, y + h * 0.4, z + d / 2 - 0.1);         // grab handle
  return y + h + 0.09;
}

// a lamp housing pointing along +z (or -z with dir -1); returns the lens centre
export function lamp(b, x, y, z, dir = 1, s = 1) {
  b.add(rbox(0.17 * s, 0.13 * s, 0.1 * s, 0.025), DK, x, y, z);
  b.add(torus(0.05 * s, 0.012 * s, 12, 4), CH, x, y, z + dir * 0.05 * s, 0, 0, 0, false);
  return [x, y, z + dir * 0.052 * s];
}

export function stack(b, x, y0, z, h, r = 0.055) {
  b.add(cyl(r, h, 10), DK, x, y0 + h / 2, z);
  b.add(cyl(r * 1.35, h * 0.35, 10), CH, x, y0 + h * 0.45, z, 0, 0, 0, false);    // heat shield
  b.add(cyl(r * 1.2, 0.12, 10), BK, x, y0 + h + 0.03, z + 0.02, 0.45, 0, 0);        // bent cap
  return [x, y0 + h + 0.08, z + 0.05];
}

export function precleaner(b, x, y, z) {
  b.add(cyl(0.035, 0.22, 8), DK, x, y + 0.11, z);
  b.add(cyl(0.085, 0.14, 12, 0.07), BK, x, y + 0.27, z);
  b.add(cyl(0.07, 0.03, 12), DK, x, y + 0.355, z);
}

export function rails(b, pts, r = 0.02, color = YD) { b.add(tube(pts, r, 14), color); }

export function ladder(b, x, y0, y1, z, w = 0.26, color = DK) {
  const h = y1 - y0;
  b.add(box(0.03, h, 0.03), color, x - w / 2, y0 + h / 2, z);
  b.add(box(0.03, h, 0.03), color, x + w / 2, y0 + h / 2, z);
  for (let yy = y0 + 0.12; yy < y1; yy += 0.17) b.add(box(w, 0.025, 0.06), color, x, yy, z, 0, 0, 0, false);
}

// ------------------------------------------------------------------ hydraulic ram (instance part)
const RAM_GEO = new Map();
const _ra = new THREE.Vector3(), _rb = new THREE.Vector3(), _rx = new THREE.Vector3(), _ry = new THREE.Vector3(), _rz = new THREE.Vector3(), _rm = new THREE.Matrix4();
export class Ram {
  // a barrel and a shiny rod drawn between two points in the parent's frame; xs: lateral offsets (twin rams)
  constructor(parent, rB, lenB, color = Y, xs = [0]) {
    const key = [rB, lenB, color, xs.join(',')].join('|');
    let g = RAM_GEO.get(key);
    if (!g) {
      const cb = new CB();
      for (const x of xs) {
        cb.add(rod(rB, lenB, 12).translate(x, 0, lenB / 2), color);
        cb.add(rod(rB * 1.25, 0.08, 12).translate(x, 0, lenB - 0.04), DK);
        cb.add(rod(rB * 1.2, 0.12, 12).translate(x, 0, 0.03), DK);
        cb.add(pin(rB * 0.55, rB * 2.6, 8).translate(x, 0, 0), ST, 0, 0, 0, 0, 0, 0, false);
      }
      const tmp = new THREE.Group();
      cb.build(tmp, { thickness: 0.014 });
      const rc = new CB();
      for (const x of xs) {
        rc.add(rod(rB * 0.55, 1, 10).translate(x, 0, 0.5), ST, 0, 0, 0, 0, 0, 0, false);
      }
      const tr = new THREE.Group();
      rc.build(tr, { thickness: 0 });
      g = { barrel: tmp.children, rod: tr.children };
      RAM_GEO.set(key, g);
    }
    this.lenB = lenB;
    this.group = new THREE.Group();
    parent.add(this.group);
    for (const c of g.barrel) { const mm = new THREE.Mesh(c.geometry, c.material); mm.castShadow = c.castShadow; mm.renderOrder = c.renderOrder; this.group.add(mm); }
    this.rod = new THREE.Group();
    this.group.add(this.rod);
    for (const c of g.rod) { const mm = new THREE.Mesh(c.geometry, c.material); mm.castShadow = true; this.rod.add(mm); }
  }
  set(a, b) {
    _rz.subVectors(b, a);
    const len = _rz.length();
    _rz.multiplyScalar(1 / Math.max(1e-6, len));
    _rx.set(1, 0, 0).addScaledVector(_rz, -_rz.x).normalize();
    _ry.crossVectors(_rz, _rx);
    _rm.makeBasis(_rx, _ry, _rz);
    this.group.position.copy(a);
    this.group.quaternion.setFromRotationMatrix(_rm);
    const rl = Math.max(0.05, len - this.lenB * 0.82);
    this.rod.position.z = len - rl;
    this.rod.scale.set(1, 1, rl);
  }
}

// ------------------------------------------------------------------ templates (one model per kind, shared by clones)
export const TEMPLATES = new Map();
export const _fg = new THREE.Vector3();
export const ZERO_END = [0];
// wheels and axles marked with userData.contact; axles (and the roller's drum yoke) get a parent group of their own
// to rock side to side in, so their spin is untouched
export function gatherContacts(model) {
  const found = [];
  model.traverse((g) => { if (g.userData && g.userData.contact) found.push(g); });
  return found.map((g) => {
    const c = g.userData.contact;
    let node = g;
    if (c.xs) {
      const w = new THREE.Group(); w.name = g.name + 'Rock';
      w.position.copy(g.position);
      g.parent.add(w); w.add(g); g.position.set(0, 0, 0);
      node = w;
    }
    return { node, yoke:c.hub?g:null, r: c.r, radius:c.radius??c.r, half:c.half??0, xs: c.xs || null, hub: c.hub || [0, 0, 0], px: node.position.x, py: node.position.y, pz: node.position.z, off: 0, roll: 0 };
  });
}

export function template(kind, build) {
  let t = TEMPLATES.get(kind);
  if (!t) { t = build(); TEMPLATES.set(kind, t); }
  return t.clone(true);
}

// ------------------------------------------------------------------ polygon helpers (for workArea)
// A work area is a painted Region (region.js); an old outline polygon still works and is turned into one first.
export const pointInPolygon = (x, z, area, grow = 0) => inArea(area, x, z, grow);
export const polyInfo = (reg) => reg.info();
// where the line p + d*t first and last crosses the painted area: [tmin, tmax] or null
export const clipLine = (reg, px, pz, dx, dz) => reg.clip(px, pz, dx, dz);
// work spots that cover every painted cell, about `spacing` apart (wider when there would be more than `cap`)
export const gridInside = (reg, spacing, cap) => reg.cover(spacing, cap, 0.6);


// How heavy each machine is and how it sits on its springs (see Heft in ride.js). mass: its own weight (1 = middling);
// load: extra weight when full; spread: tracks and wide drums spread the weight (1 = tyres); bounce: how lively the
// springs are; lean: extra roll on side slopes; freq, damp: the springs when empty; ruts: heavy tyres groove soft
// ground; slosh: a tank of water that surges about; heavy: tracks bridge lumps and the body never jumps (ride.js, row 82);
// plants: standing still, sand piled or spilled against its tyres does not lift it (plant.js).
// shift (row 99, shift.js): how far where the weight sits tips it on its springs. p: nose-down radians per metre
// ahead for a full load (r: side lean, the same when left out); tool: the empty tool's own weight as a share of a full
// load; y: metres a full load sinks it; max: the most it leans. at: where the load sits ahead of the middle at rest
// (metres, behind is minus); raise: how far ahead a raised bucket carries it; reach: the arm's reach that counts as one
// metre (for the rock breaker, past its rest); legs: how much of a swung-out hoe's lean its legs take once down; back:
// how much further back a tipped bed slides the load.
// row 92: how long after a tap wakes a machine that has an order it starts to move (its start-up finishes on the way)
export const WAKE_GO = 0.35;
export const HEFT = {
  mobilecrane:{mass:3.24,spread:2.22,heavy:true,ruts:true,plants:true,bounce:.22,lean:.12,damp:.84},
  cabover:{mass:1.76,load:1.58,spread:1.42,heavy:true,ruts:true,plants:true,shift:{p:.024,y:.05,at:-1}},
  longnose:{mass:1.98,load:1.68,spread:1.47,heavy:true,ruts:true,plants:true,shift:{p:.022,y:.05,at:-1}},
  bulldozer: { mass: 1.7, spread: 2.4, track: true, bounce: 0.3, lean: 0.03, freq: 1.9, damp: 0.7, heavy: true,
    shift: { p: 0.006, y: 0.015, at: 2.2 } },   // the heap against a full blade dips its nose a touch
  grader: { mass: 1.25, spread: 1.15, bounce: 0.85, lean: 0.12, freq: 2.5, damp: 0.33, ruts: true },
  loader: { mass: 1.4, load: 0.55, spread: 1.15, bounce: 0.9, lean: 0.12, freq: 2.6, damp: 0.32, ruts: true,
    shift: { p: 0.04, tool: 0.2, y: 0.02, at: 0.35, raise: 0.65 } },
  skidsteer: { mass: 0.6, load: 0.3, spread: 0.9, bounce: 1.15, lean: 0.1, freq: 3.0, damp: 0.27, ruts: true,
    shift: { p: 0.032, tool: 0.2, y: 0.016, at: 0.35, raise: 0.65 } },
  backhoe: { mass: 1.0, load: 0.25, bounce: 1.0, lean: 0.12, freq: 2.7, damp: 0.3, ruts: true,
    shift: { p: 0.03, tool: 0.2, reach: 2.4, legs: 0.8 } },
  // thud: a load landing in the bed knocks the springs (dumptruck.js thud): drop, pitch and roll a second per share of a
  // full load landing, a metre from the middle (Eddie Dec 17: the old 9 / 3.5 / 4 shook it far too hard)
  dumptruck: { mass: 1.1, load: 1.2, spread: 1.15, bounce: 1.1, lean: 0.14, freq: 2.7, damp: 0.26, ruts: true, plants: true, thud: { y: 3, p: 1.1, r: 0.9 },
    shift: { p: 0.03, y: 0.1, at: -1, back: 0.833 } },
  mixer: { mass: 1.35, load: 0.7, spread: 1.15, bounce: 0.95, lean: 0.13, freq: 2.6, damp: 0.3, ruts: true, plants: true,
    shift: { p: 0.03, y: 0.05, at: -1 } },
  watertruck: { mass: 1.15, load: 0.75, spread: 1.15, bounce: 1.0, lean: 0.13, freq: 2.6, damp: 0.3, ruts: true, plants: true, slosh: 1,
    shift: { p: 0.018, y: 0.04, at: -1 } },
  flatbed: { mass: 1.05, load: 0.6, spread: 1.15, bounce: 1.05, lean: 0.13, freq: 2.7, damp: 0.28, ruts: true, plants: true,
    shift: { p: 0.022, y: 0.04, at: -1 } },
  logtruck: { mass: 1.15, load: 0.7, spread: 1.15, bounce: 1.05, lean: 0.13, freq: 2.7, damp: 0.28, ruts: true, plants: true,
    shift: { p: 0.022, y: 0.04, at: -1 } },
  rockbreaker: { mass: 1.1, spread: 2.0, track: true, bounce: 0.35, lean: 0.04, freq: 2.4, damp: 0.45,
    shift: { p: 0.012, tool: 1, reach: 2, max: 0.02 } },   // the hammer is heavy: it leans toward it, more the further out
  trencher: { mass:1.36,spread:2.08,track:true,bounce:.28,lean:.045,freq:2.5,damp:.57,heavy:true },
  driller: { mass: 1.45, spread: 2.1, track: true, bounce: 0.3, lean: 0.04, freq: 2.3, damp: 0.5 },
  snowplow: { mass: 1.2, spread: 1.15, bounce: 1.0, lean: 0.13, freq: 2.6, damp: 0.3, ruts: true },
  // the excavator (excavator.js): a full bucket held out leans it toward the bucket, more the further out
  excavator: { mass: 2.2, load: 0.35, spread: 2.4, track: true, bounce: 0.3, lean: 0.03, freq: 2.2, damp: 0.42,
    shift: { p: 0.028, tool: 0.143, y: 0.01, reach: 2.7, max: 0.04 } },
  padfoot: { mass:2.2, spread:1.45, bounce:.22, lean:.04, freq:2.5, damp:.78 },
  reclaimer: { mass:2.05, spread:1.25, bounce:.45, lean:.07, freq:2.32, damp:.55, ruts:true },
  bramble: { mass:.2, spread:2, bounce:.05, lean:.01, freq:2.4, damp:.86 },
  strata: { mass:.85, spread:2, bounce:.1, lean:.02, freq:2.4, damp:.86 },
  spreader: { mass:1.42, spread:1.2, bounce:.58, lean:.11, freq:2.5, damp:.40, ruts:true },
  roller: { mass: 1.9, spread: 1.5, bounce: 0.25, lean: 0.04, freq: 2.3, damp: 0.75 },
};


// ------------------------------------------------------------------ shared rig helpers
// a steerable wheel: outer group (steer, rotation.y) named `name`, inner group (spin, rotation.x)
export function steerWheel(root, name, x, r, w, z, sx, rim, opts = {}) {
  const g = new THREE.Group(); g.name = name; g.position.set(x, r, z);
  g.userData.contact = { r, ...tread(r,w,opts.lugs) };
  const spin = new THREE.Group(); spin.name = name + 'Spin'; g.add(spin);
  const b = new CB(); wheel(b, r, w, sx, rim, opts); b.build(spin, { thickness: 0.018 });
  root.add(g);
  return g;
}
// an axle: both wheels in one spinning group named `name`
export function axle(root, name, xs, r, w, z, rim, opts = {}) {
  const g = new THREE.Group(); g.name = name; g.position.set(0, r, z);
  g.rotation.order = 'ZXY'; // suspension roll outside wheel spin
  g.userData.contact = { r, ...tread(r,w,opts.lugs), xs: [Math.max(...xs), Math.min(...xs)] };
  const b = new CB();
  for (const x of xs) {
    if (!opts.independent) { wheel(b, r, w, Math.sign(x), rim, { ...opts, x }); continue; }
    // The tube rocks on the springs. Only its two hubs roll, each in
    // its own local frame so neither wheel orbits the middle of the axle.
    const spin = new THREE.Group(), tire = new CB();
    spin.position.x = x;
    spin.name = name + (x > 0 ? 'Left' : 'Right');
    wheel(tire, r, w, Math.sign(x), rim, opts);
    tire.build(spin, { thickness: 0.018 });
    g.add(spin);
  }
  b.add(cyl(0.07, Math.abs(xs[0] - xs[xs.length - 1]) - w, 8).rotateZ(Math.PI / 2), DK, 0, 0, 0, 0, 0, 0, false);
  b.build(g, { thickness: 0.018 });
  root.add(g);
  return g;
}
// lamp markers for VehicleLights (lights.js): it adds the lenses and glows there and drives them from the machine's state
// a headlight (its lens centre, from lamp() above), pointing along +z (dir -1: along -z)
export function lampMarker(root, i, [x, y, z], dir = 1, s = 1) {
  return lampAt(root, 'lamp', i, [x, y, z], { dir, s });
}
// brake (red) and reverse (white) light markers, both sides (x mirrored): the red lamp's centre x, y and the z of the face
// it shines from (lenses sit just outside it), its size w, h; the reverse lamp at rx, ry with size rw, rh
export function tailMarkers(root, { x, y, z, w = 0.1, h = 0.07, rx = x, ry = y, rw = w, rh = h, dir = -1 }) {
  const f = z + dir * 0.004;
  [1, -1].forEach((sx, i) => {
    lampAt(root, 'brake', i, [sx * x, y, f], { dir, w, h });
    lampAt(root, 'rev', i, [sx * rx, ry, f], { dir, w: rw, h: rh });
  });
}
// the site pickup's full-width amber light bar (lights.js LightBar): its middle, on top of the rail it sits on
export function lightBarMarker(root, [x, y, z], w = 1.4, n = 6) {
  const m = marker(root, 'lightBar', x, y, z);
  m.userData.w = w; m.userData.n = n;
  return m;
}
// rear lights for a machine that has red tail lamps (x, y, the face z, size w, h) but no reverse lamps: a small dark
// housing for each white reverse lamp, beside the red one (at: 'below', 'above', 'in' or 'out'), and the markers
export function tailLamps(b, root, x, y, z, w = 0.1, h = 0.07, at = 'below', dir = -1) {
  const rw = w * 0.8, rh = h * 0.8, gap = 0.014;
  let rx = x, ry = y;
  if (at === 'below') ry = y - (h + rh) / 2 - gap - 0.01;
  else if (at === 'above') ry = y + (h + rh) / 2 + gap + 0.01;
  else rx = x + (at === 'out' ? 1 : -1) * ((w + rw) / 2 + gap + 0.01);
  for (const sx of [-1, 1]) b.add(box(rw + 0.02, rh + 0.02, 0.03), DK, sx * rx, ry, z - dir * 0.015, 0, 0, 0, false);
  tailMarkers(root, { x, y, z, w, h, rx, ry, rw, rh, dir });
}

// ======================================================================================================================
//                              The Nature Preserve machines: log truck, rock breaker, snowplow
// ======================================================================================================================
// All three join the shared Machine API above. They spawn in the preserve (createFleet({ kinds: [...NEW_MACHINES] }));
// the sandbox only gets them with the hidden test address ?newmachines=1.
// The rocks, sticks and logs they work on are the props of extras.js: the preserve sets fleet.props to its own props
// (anything with the same toys list and hold / release / crack); in the sandbox the tower crane's props are found.
export const GRN = 0x4e9b47, GRND = 0x3b7c37;
export function propsOf(m) {
  const f = m.fleet;
  if (f.props && f.props.toys) return f.props;
  if (f._props && f._props.toys) return f._props;
  const c = f.find((o) => o.props && o.props.toys);
  return c ? c.props : null;
}
// a two-link arm reaching for a point dz ahead and dy up from its foot pin, elbow up: [first link angle, second link
// absolute angle] (out of reach: as near as it goes)
export function solve2(dz, dy, L1, L2) {
  let D = Math.hypot(dz, dy);
  const Dmin = Math.abs(L1 - L2) + 0.08, Dmax = L1 + L2 - 0.02;
  const k = D < Dmin ? Dmin / (D || 1) : D > Dmax ? Dmax / D : 1;
  const tz = D > 1e-6 ? dz * k : Dmin, ty = D > 1e-6 ? dy * k : 0;
  D = Math.hypot(tz, ty);
  const base = Math.atan2(ty, tz);
  const c = clamp((L1 * L1 + D * D - L2 * L2) / (2 * L1 * D), -1, 1);
  const a1 = base + Math.acos(c);
  return [a1, Math.atan2(ty - L1 * Math.sin(a1), tz - L1 * Math.cos(a1))];
}
// a pose step for the arm machines: lerp every field of this.pose named in target (angles the short way round)
export function poseStep(dur, target, during) {
  return { k: 'anim', dur, fn(k, dt, s) {
    if (!s.from) { s.from = { ...this.pose }; s.to = target.call(this, s) || {}; }
    const e = ease(k), f = s.from, t = s.to, p = this.pose;
    for (const key in t) {
      if (t[key] === undefined || f[key] === undefined) continue;
      p[key] = key === 'slew' || key === 'swing' || key === 'yaw' ? lerpAngle(f[key], t[key], e) : lerp(f[key], t[key], e);
    }
    this.work = 0.6;
    return (during && during.call(this, k, dt, s)) || 0.55;
  } };
}
