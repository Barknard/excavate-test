// The extra detail on each machine: called from the model builders in vehicles.js, excavator.js and crane.js with the
// part builder of one rigid part (see DB in detail.js). Everything here is static decoration on that part; the moving
// parts, their names and pivots stay where the builders put them. Sizes follow each machine's own layout constants.
// Fine bits (bolts, seams, small decals) go to the fine-detail mesh that is only drawn up close.
import * as THREE from 'three';
import * as D from './detail.js';

const { Y, YD, DK, BK, ST, RD, WH, OR, BL, GR, CH, AMB, LR } = D.C;
const TAU = Math.PI * 2;
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (r, h, seg = 12, r2) => new THREE.CylinderGeometry(r2 ?? r, r, h, seg);
const pin = (r, len, seg = 10) => cyl(r, len, seg).rotateZ(Math.PI / 2);
const side = (sx) => (sx > 0 ? 'x' : '-x');

// ====================================================================================================== bulldozer
const DZ = { TX: 0.8, A: 1.0, R: 0.26 };
export function dozerBody(b) {
  const { TX, A, R } = DZ;
  D.seam(b, 0, 1.0, 1.126, 0.86, 0.46, 'z', YD, 0.025);
  for (const sx of [-1, 1]) {
    D.number(b, 2, sx * 0.506, 1.1, 0.98, side(sx), 0.7);
    D.boltLine(b, [sx * 0.43, 1.285, 0.1], [sx * 0.43, 1.285, 1.0], 5, 'y', 1);
    b.add(new THREE.TorusGeometry(0.045, 0.014, 4, 10), DK, sx * 0.38, 1.3, 0.12, 0, Math.PI / 2, 0, false);   // lift eyes
    const x = sx * TX;
    for (const z of [-0.66, -0.22, 0.22, 0.66]) D.boltRing(b, x + sx * 0.18, 0.17, z, side(sx), 0.05, 4, 0.9);
    for (const z of [-0.4, 0.4]) D.boltRing(b, x + sx * 0.17, 2 * R - 0.12, z, side(sx), 0.04, 3, 0.8);
    D.boltRing(b, x + sx * 0.13, R, A, side(sx), 0.12, 6, 1);
    D.boltLine(b, [x + sx * 0.3, 2 * R + 0.13, -1.05], [x + sx * 0.3, 2 * R + 0.13, 1.05], 7, 'y', 0.9);
    b.add(box(0.05, 0.14, 0.5), DK, x + sx * 0.17, R + 0.03, 0);                                           // recoil spring guard
    D.seam(b, x + sx * 0.195, R + 0.03, 0, 0.42, 0.09, side(sx), BK, 0.014);
    D.tailLight(b, sx * 0.38, 1.04, -1.385, -1, 0.9);
    D.grab(b, [sx * 0.52, 0.74, -1.385], [sx * 0.52, 1.06, -1.385]);
    D.stripe(b, sx * 0.512, 0.62, -0.5, 1.0, side(sx));
  }
  D.brand(b, 0, 1.06, -1.386, '-z', 0.36);
  D.warn(b, 0.36, 0.8, -1.392, '-z', 0.08);
  D.fuelCap(b, 0.3, 1.18, -1.2);
  D.louvres(b, 0, 0.71, 1.12, 0.6, 0.12, 'z', 3);
  D.hose(b, [[0.32, 0.92, 0.95], [0.5, 0.7, 1.08], [0.62, 0.5, 0.95]], 0.022);
  D.hose(b, [[-0.32, 0.92, 0.95], [-0.5, 0.7, 1.08], [-0.62, 0.5, 0.95]], 0.022);
  D.boltLine(b, [-0.4, 0.4, -1.9], [0.4, 0.4, -1.9], 5, '-z', 1);
}
// the blade: cutting-edge bolts, end bits, a tilt cylinder and its hoses, pin bosses, a chevron on each top corner
export function dozerBlade(bl, by, bz, BW) {
  for (const sx of [-1, 1]) {
    bl.add(box(0.26, 0.09, 0.08), DK, sx * (BW / 2 - 0.13), by + 0.045, bz + 0.1);                       // end bits
    D.pinBoss(bl, sx * 1.1, by + 0.3, 0.06, side(sx), 0.06);
    D.chevrons(bl, 0.3, 0.1, sx * (BW / 2 - 0.2), by + 0.86, bz + 0.18, 'z');
  }
  D.boltLine(bl, [-BW / 2 + 0.32, by + 0.04, bz + 0.142], [BW / 2 - 0.32, by + 0.04, bz + 0.142], 12, 'z', 1, BK);
  D.ram(bl, [-0.85, by + 0.55, 0.45], [-0.6, by + 0.66, bz - 0.2], 0.045, Y);
  D.hose(bl, [[-0.9, by + 0.45, 0.2], [-0.78, by + 0.62, 0.9], [-0.62, by + 0.72, bz - 0.3]], 0.016);
  D.hose(bl, [[0.9, by + 0.45, 0.2], [0.78, by + 0.6, 1.0], [0.6, by + 0.62, bz - 0.25]], 0.016);
  for (let i = 0; i < 5; i++) D.bolt(bl, -0.9 + i * 0.45, by + 0.72, bz - 0.15, '-z', 1.2);
}
export function dozerSprocket(sp, sx) {
  D.boltRing(sp, sx * 0.165, 0, 0, side(sx), 0.17, 10, 1);
  sp.f(pin(0.06, 0.36, 8), DK);
}

// ====================================================================================================== loader buckets
// shared by the wheel loader, skid steer and backhoe front bucket (s: the bucket's scale, as in loaderBucket)
export function loaderBucket(b, w, s = 1, teeth = 7) {
  for (let k = 0; k < teeth; k++) b.add(box(0.075 * s, 0.065 * s, 0.13 * s), DK, -w / 2 + w * (k + 0.5) / teeth, -0.41 * s, 0.68 * s, 0, 0, 0, false);
  D.boltLine(b, [-w / 2 + 0.1, -0.388 * s, 0.62 * s], [w / 2 - 0.1, -0.388 * s, 0.62 * s], Math.max(5, teeth + 1), 'y', 0.9 * s, BK);
  for (const x of [-w * 0.3, w * 0.3]) b.add(box(0.06, 0.025, 0.36 * s), ST, x, -0.43 * s, 0.4 * s, 0, 0, 0, false);   // wear strips
  D.boltLine(b, [-w / 2 + 0.15, 0.457 * s, -0.08 * s], [w / 2 - 0.15, 0.457 * s, -0.08 * s], 5, 'y', 0.9 * s);
  for (const sx of [-1, 1]) {
    b.add(box(0.05, 0.3 * s, 0.07 * s), DK, sx * (w / 2 + 0.02), -0.28 * s, 0.6 * s, -0.5, 0, 0, false);              // side cutters
    D.pinBoss(b, sx * (0.5 * s + 0.13 * s), 0, 0, side(sx), 0.05 * s);
  }
}
// lift arms: a hose along the inside of each arm and pin bosses at both ends (arm centres at x = +-ax, length L)
export function loaderArms(a, ax, L, aw = 0.14) {
  for (const sx of [-1, 1]) {
    const x = sx * (ax - aw / 2 - 0.02);
    D.hose(a, [[x, 0.16, 0.1], [x, 0.24, 0.6], [x, 0.16, 1.3 * L / 1.9], [x, 0.1, L - 0.25]], 0.018);
    D.pinBoss(a, sx * (ax + aw / 2 + 0.005), 0, 0, side(sx), 0.065);
    D.pinBoss(a, sx * (ax + aw / 2 + 0.005), 0, L, side(sx), 0.055);
    D.boltLine(a, [sx * (ax + aw / 2 + 0.003), 0.05, 0.5], [sx * (ax + aw / 2 + 0.003), 0.0, 1.2 * L / 1.9], 4, side(sx), 0.8);
  }
}

// ====================================================================================================== wheel loader
export function loaderBody(b) {
  for (const sx of [-1, 1]) {
    D.number(b, 3, sx * 0.556, 0.8, -1.7, side(sx), 0.75);
    D.seam(b, sx * 0.502, 1.24, -1.45, 0.78, 0.4, side(sx), YD, 0.02);
    D.boltLine(b, [sx * 0.4, 1.532, -1.8], [sx * 0.4, 1.532, -1.1], 4, 'y', 1);
    D.tailLight(b, sx * 0.48, 1.15, -2.185, -1, 0.85);
    D.workLight(b, sx * 0.35, 1.6, -1.88, -1, 0.85);
    D.chevrons(b, 0.26, 0.3, sx * 0.48, 0.68, -2.152, '-z');
    D.bolt(b, sx * 0.85, 1.047, -1.3, 'y', 1.2); D.bolt(b, sx * 0.85, 1.047, -0.8, 'y', 1.2);
  }
  D.brand(b, 0, 0.68, -2.152, '-z', 0.5);
  D.fuelCap(b, -0.3, 1.535, -1.12);
  D.toolbox(b, -0.56, 0.7, -0.38, 0.12, 0.26, 0.3, -1);
  b.add(cyl(0.06, 0.1, 10), ST, 0, 0.85, -0.08, 0, 0, 0, false);                                            // hinge pin
}
export function loaderFront(f) {
  for (const sx of [-1, 1]) {
    D.boltLine(f, [sx * 0.562, 0.7, 0.13], [sx * 0.562, 1.2, 0.13], 3, side(sx), 1);
    D.boltLine(f, [sx * 0.562, 0.7, 0.37], [sx * 0.562, 1.2, 0.37], 3, side(sx), 1);
    f.add(D.rbox(0.16, 0.1, 0.06, 0.02), BK, sx * 0.5, 0.48, 0.87);                                          // tow lugs
  }
  D.chevrons(f, 0.76, 0.12, 0, 0.48, 0.862, 'z');
  D.hose(f, [[0.12, 1.3, 0.12], [0.2, 1.05, 0.3], [0.18, 0.86, 0.72]], 0.02);
  D.hose(f, [[-0.12, 1.3, 0.12], [-0.2, 1.05, 0.3], [-0.18, 0.86, 0.72]], 0.02);
}

// ====================================================================================================== skid steer
export function skidBody(b) {
  const cy = 0.7, ch = 0.82, cz = 0.05;
  for (const sx of [-1, 1]) {
    D.number(b, 5, sx * 0.612, 1.0, -0.55, side(sx), 0.5);
    D.brand(b, sx * 0.477, 0.63, 0, side(sx), 0.34);
    D.boltLine(b, [sx * 0.532, 0.5, -0.5], [sx * 0.532, 0.5, 0.5], 5, side(sx), 0.9);
    D.workLight(b, sx * 0.3, cy + ch + 0.13, cz - 0.36, -1, 0.7);
    D.grab(b, [sx * 0.31, cy + 0.25, cz + 0.3], [sx * 0.31, cy + 0.65, cz + 0.3], BK, 0.014);
    D.boltLine(b, [sx * 0.42, cy + ch + 0.082, cz - 0.3], [sx * 0.42, cy + ch + 0.082, cz + 0.3], 4, 'y', 0.9);
  }
  D.decal(b, 'tread', 0.6, 0.22, 0, 0.707, 0.55, 'y');
  D.fuelCap(b, 0.3, 1.045, -0.55);
  // the driver on a seat between the levers, sitting forward so the head shows through the door glass
  D.seat(b, 0, cy + 0.06, cz + 0.07, 0.6);
  D.operator(b, 0, cy + 0.07, cz + 0.08, { s: 0.6, wheel: false, reach: 0.26, hat: WH });
}

// ====================================================================================================== grader
export function graderBody(b) {
  for (const sx of [-1, 1]) {
    D.number(b, 6, sx * 0.172, 1.1, 1.2, side(sx), 0.55);
    D.warn(b, sx * 0.42, 0.92, 0.152, 'z', 0.1);
    D.seam(b, sx * 0.527, 1.24, -1.6, 0.8, 0.4, side(sx), YD, 0.02);
    D.boltLine(b, [sx * 0.45, 1.512, -2.0], [sx * 0.45, 1.512, -1.2], 5, 'y', 1);
    D.workLight(b, sx * 0.4, 1.6, -2.05, -1, 0.8);
    D.stripe(b, sx * 1.168, 0.86, -1.2, 1.1, side(sx));
    D.ram(b, [sx * 0.5, 0.95, -2.12], [sx * 0.52, 0.6, -2.22], 0.035, Y);
    D.hose(b, [[sx * 0.12, 1.22, 1.4], [sx * 0.25, 1.3, 1.0], [sx * 0.38, 1.22, 0.66]], 0.018);
    D.tailLight(b, sx * 0.4, 0.98, -2.15, -1, 0.8);
  }
  D.boltLine(b, [-0.55, 0.55, -2.272], [0.55, 0.55, -2.272], 6, '-z', 1);
  D.chevrons(b, 0.6, 0.16, 0, 0.62, 2.492, 'z');
  D.pinBoss(b, 0, 0.42, 2.142, 'z', 0.07);
  D.fuelCap(b, 0.3, 1.03, -0.97);
}
export function graderBlade(bl, HW) {
  D.boltLine(bl, [-HW + 0.1, 0.025, 0.236], [HW - 0.1, 0.025, 0.236], 14, 'z', 0.9, BK);
  for (const sx of [-1, 1]) {
    bl.add(box(0.2, 0.08, 0.07), DK, sx * (HW - 0.1), 0.04, 0.215);                                        // end bits
    D.chevrons(bl, 0.14, 0.4, sx * (HW + 0.021), 0.25, 0.14, side(sx));
  }
  D.boltLine(bl, [-1.0, 0.42, 0.028], [1.0, 0.42, 0.028], 8, '-z', 1);
  D.hose(bl, [[-0.4, 0.62, 0.05], [-0.1, 0.7, 0.0], [0.3, 0.62, 0.03]], 0.018);
  for (const x of [-0.4, 0.4]) D.pinBoss(bl, x, 0.62, 0.132, 'z', 0.035);
}

// ====================================================================================================== backhoe
export function backhoeBody(b) {
  for (const sx of [-1, 1]) {
    D.number(b, 4, sx * 0.442, 1.08, 1.12, side(sx), 0.5);
    D.boltLine(b, [sx * 0.38, 1.36, 0.45], [sx * 0.38, 1.36, 1.2], 4, 'y', 1);
    D.tailLight(b, sx * 0.3, 1.0, -1.6, -1, 0.75);
    D.boltLine(b, [sx * 0.82, 1.127, -1.05], [sx * 0.82, 1.127, -0.25], 4, 'y', 1);
  }
  D.brand(b, 0, 0.66, 1.203, 'z', 0.42);
  D.chevrons(b, 0.4, 0.2, 0, 0.95, -1.612, '-z');
  D.fuelCap(b, -0.32, 0.92, -1.0);
  D.toolbox(b, 0.48, 0.72, 0.15, 0.1, 0.22, 0.45, 1);
  D.hose(b, [[0.12, 1.1, -1.6], [0.2, 1.25, -1.4], [0.15, 1.3, -1.2]], 0.02);
  D.hose(b, [[-0.12, 1.1, -1.6], [-0.2, 1.25, -1.4], [-0.15, 1.3, -1.2]], 0.02);
}
export function backhoeStab(s, sx) {
  D.boltRing(s, 0, -0.803, 0, 'y', 0.1, 4, 1, DK, Math.PI / 4);
  D.chevrons(s, 0.1, 0.5, sx * 0.061, -0.4, 0, side(sx));
}
export function backhoeBoom(bm, L1) {
  D.pinBoss(bm, 0.112, 0, 0, 'x', 0.06); D.pinBoss(bm, -0.112, 0, 0, '-x', 0.06);
  for (const sx of [-1, 1]) D.boltLine(bm, [sx * 0.112, 0.25, 0.55], [sx * 0.112, 0.12, L1 - 0.3], 4, side(sx), 0.9);
  D.number(bm, 4, 0.112, 0.2, 0.85, 'x', 0.55); D.number(bm, 4, -0.112, 0.2, 0.85, '-x', 0.55);
}
export function backhoeStick(sk, L2) {
  for (const sx of [-1, 1]) {
    D.pinBoss(sk, sx * 0.082, 0, 0, side(sx), 0.05);
    D.boltLine(sk, [sx * 0.082, 0.04, 0.2], [sx * 0.082, 0.0, L2 - 0.2], 3, side(sx), 0.8);
  }
  D.hose(sk, [[0.03, 0.2, -0.15], [0.05, 0.13, 0.5], [0.03, 0.06, L2 - 0.1]], 0.015);
}
export function backhoeBucket(bb) {
  for (let k = 0; k < 4; k++) bb.add(box(0.065, 0.1, 0.05), DK, -0.18 + k * 0.12, -0.014, 0.558, Math.PI / 2 + 1.19, 0, 0, false);
  for (const sx of [-1, 1]) D.pinBoss(bb, sx * 0.274, 0, 0, side(sx), 0.045);
  D.boltLine(bb, [-0.2, 0.31, 0.24], [0.2, 0.31, 0.24], 4, 'y', 0.8);
}

// ====================================================================================================== trucks
// the shared truck chassis (cab at y 0.98, z 1.55; lower cab 1.82 wide; bumper at z 2.2)
export function truck(b, num) {
  for (const sx of [-1, 1]) {
    D.number(b, num, sx * 0.68, 0.925, 2.102, 'z', 0.6);
    D.warn(b, sx * 0.88, 0.42, -1.977, '-z', 0.16);
    D.decal(b, 'tread', 0.3, 0.18, sx * 0.94, 0.467, 1.0, 'y');
    D.grab(b, [sx * 0.92, 1.05, 1.08], [sx * 0.92, 1.6, 1.08], DK, 0.015);
    b.add(cyl(0.018, 0.2, 8, 0.04), DK, sx * 0.35, 1.99, 1.8, Math.PI / 2, 0, 0, false);                    // air horns
    b.add(box(0.06, 0.04, 0.06), RD, sx * 0.78, 0.42, -2.255, 0, 0, 0, false);                             // reflectors
    D.boltLine(b, [sx * 0.492, 0.58, -1.9], [sx * 0.492, 0.58, 1.0], 8, side(sx), 0.9);
  }
  D.brand(b, 0, 0.5, 2.292, 'z', 0.5);
  D.chevrons(b, 1.2, 0.09, 0, 0.42, -2.252, '-z');
  D.fuelCap(b, -0.82, 0.83, 0.55);
  D.boltLine(b, [-0.36, 0.6, -2.205], [0.36, 0.6, -2.205], 4, '-z', 0.9);
  D.toolbox(b, -0.82, 0.62, -0.15, 0.14, 0.22, 0.24, -1);
}
// the tipper body: ribs under the floor, top rail bolts, tailgate hinges and latches, chevrons on the back
export function dumpBed(d, BL, BW, BH2) {
  for (const z of [0.35, 0.95, 1.55, 2.15]) d.add(box(BW * 0.9, 0.06, 0.06), DK, 0, -0.03, z, 0, 0, 0, false);
  for (const sx of [-1, 1]) {
    for (let i=0;i<4;i++) d.add(box(.068,BH2*.87,.095),YD,sx*BW*.5,BH2*.55,BL*(.09+.27*i),-.14,0,0,false);
    d.add(box(.094,.055,BL),DK,sx*BW*.5,BH2+.105,BL*.5,0,0,0,false);
    D.boltLine(d, [sx * (BW / 2 + 0.022), BH2 + 0.06, 0.2], [sx * (BW / 2 + 0.022), BH2 + 0.06, BL - 0.2], 7, side(sx), 0.9);
    D.number(d, 7, sx * (BW / 2 + 0.004), BH2 * 0.55, 1.25, side(sx), 0.9);
    D.stripe(d, sx * (BW / 2 + 0.002), BH2 * 0.2, 1.25, 0.44, side(sx));
    d.add(box(0.1, 0.12, 0.08), DK, sx * (BW / 2 - 0.1), BH2 + 0.02, -0.03);                                   // gate hinges
  }
  D.brand(d, 0, 0.75, BL + 0.042, 'z', 0.6);
}
export function dumpGate(g, BW, BH2) {
  for (const sx of [-1, 1]) {
    g.add(box(0.08, 0.1, 0.06), DK, sx * (BW / 2 - 0.2), -BH2 + 0.12, -0.05);                                  // latches
    D.chevrons(g, 0.36, 0.36, sx * (BW / 2 - 0.35), -BH2 / 2, -0.032, '-z');
  }
  for (const x of [-0.3, 0.3]) g.add(box(0.05, BH2 * 0.9, 0.04), DK, x, -BH2 / 2, -0.04, 0, 0, 0, false);    // ribs
  D.decal(g, 'n7', 0.3, 0.2, 0, -BH2 / 2, -0.062, '-z');
}
// mixer: the drum's blade spiral welded on the outside, the chute's lip and hinge
// the drum's outline as (radius, along) pairs, the same as the lathe in vehicles.js (rear of the drum at -along)
const DRUM = [[0.0, 1.28], [0.36, 1.22], [0.63, 0.96], [0.76, 0.45], [0.74, -0.1], [0.6, -0.65], [0.42, -1.05], [0.3, -1.26]];
const drumR = (z) => {
  for (let i = 0; i < DRUM.length - 1; i++) {
    const [r0, y0] = DRUM[i], [r1, y1] = DRUM[i + 1];
    if (z <= y0 && z >= y1) return r0 + (r1 - r0) * (y0 - z) / (y0 - y1);
  }
  return 0.3;
};
export function mixerDrum(dr) {
  for (let k = 0; k < 18; k++) {
    const t = k / 18, a = t * TAU * 1.5, z = -0.95 + t * 1.9, r = drumR(z) + 0.015;
    dr.add(box(0.05, 0.05, 0.16), DK, Math.cos(a) * r, Math.sin(a) * r, z, 0, 0, a, false);
  }
  dr.f(new THREE.TorusGeometry(0.29, 0.03, 4, 18), DK, 0, 0, -1.27);
}
export function mixerChute(ch) {
  ch.add(box(0.36, 0.05, 0.05), DK, 0, -0.15, -0.94, 0, 0, 0, false);
  D.boltLine(ch, [-0.15, -0.185, -0.2], [-0.15, -0.185, -0.8], 3, '-y', 0.8);
}
// water truck: tank seams, a manhole hatch with bolts, a level gauge, the spray nozzles' guard, chevrons
export function waterTank(b) {
  for (const sx of [-1, 1]) {
    D.number(b, 9, sx * 0.725, 1.45, -1.26, side(sx), 0.9);
  }
  D.boltRing(b, 0, 2.185, -0.35, 'y', 0.14, 8, 1);
  b.add(box(0.06, 0.05, 0.08), DK, 0.17, 2.17, -0.35, 0, 0, 0, false);                                     // hatch hinge
  D.decal(b, 'gauge', 0.18, 0.18, 0, 1.55, -2.186, '-z');
  D.brand(b, 0, 1.22, -2.18, '-z', 0.5);
  for (const x of [-0.66, -0.22, 0.22, 0.66]) D.bolt(b, x, 0.5, -2.29, '-z', 1.2, CH);
}

// ====================================================================================================== road roller
export function rollerBody(b) {
  for (const sx of [-1, 1]) {
    D.number(b, 10, sx * 0.602, 0.82, -0.3, side(sx), 0.7);
    D.seam(b, sx * 0.577, 1.28, -1.2, 0.8, 0.4, side(sx), YD, 0.02);
    D.boltLine(b, [sx * 0.48, 1.572, -1.6], [sx * 0.48, 1.572, -0.8], 4, 'y', 1);
    D.workLight(b, sx * 0.42, 2.02, -0.72, -1, 0.75);
    D.decal(b, 'tread', 0.24, 0.5, sx * 0.4, 1.092, -0.25, 'y');
  }
  D.brand(b, 0, 1.49, -1.705, '-z', 0.4);
  D.fuelCap(b, 0.38, 1.575, -0.9);
  D.boltLine(b, [-0.45, 2.124, -0.7], [0.45, 2.124, -0.7], 4, 'y', 1);
  // the driver at the wheel under the open canopy
  D.operator(b, 0, 1.27, -0.3, { s: 0.85, reach: 0.38, hat: WH });
}
export function rollerFront(f) {
  for (const sx of [-1, 1]) {
    D.boltRing(f, sx * 1.082, 0.55, 0.8, side(sx), 0.11, 6, 1);
    D.chevrons(f, 0.6, 0.3, sx * 1.082, 0.92, 0.8, side(sx));
  }
  D.boltLine(f, [-0.9, 0.38, 1.412], [0.9, 0.38, 1.412], 10, 'z', 0.9);
  for (let k = 0; k < 7; k++) f.add(cyl(0.02, 0.06, 6, 0.01), CH, -0.81 + k * 0.27, 1.02, 1.08, 0.9, 0, 0, false);  // spray nozzles
}
export function rollerDrum(dm) {
  for (const sx of [-1, 1]) {
    D.boltRing(dm, sx * 0.955, 0, 0, side(sx), 0.45, 12, 1.1);
    dm.f(cyl(0.08, 0.04, 10).rotateZ(Math.PI / 2), CH, sx * 1.005, 0, 0);
  }
}

// ====================================================================================================== excavator
// layout from excavator.js: tracks at x +-0.95 (frame 0.34 wide), deck 2.3 x 2.2, counterweight back face z -1.59,
// cab centred at (0.66, 0.4), boom 0.34 wide and 2.7 long, stick 0.26 wide and 1.7 long, bucket 0.74 wide
export function excLower(lo, TX) {
  for (const sx of [-1, 1]) {
    const x = sx * TX;
    D.number(lo, 1, x + sx * 0.172, 0.38, 0.0, side(sx), 0.6);
    D.boltLine(lo, [x + sx * 0.212, 0.2, -0.95], [x + sx * 0.212, 0.2, 0.95], 7, side(sx), 0.9);
    D.boltLine(lo, [x, 0.475, 0.2], [x, 0.475, 1.05], 4, 'y', 1);
    D.boltLine(lo, [x, 0.475, -1.05], [x, 0.475, -0.7], 2, 'y', 1);
    D.stripe(lo, x + sx * 0.172, 0.27, -0.75, 0.5, side(sx));
  }
}
export function excSprocket(sp, sx) { D.boltRing(sp, sx * 0.152, 0, 0, side(sx), 0.18, 8, 1); }
export function excIdler(ip, sx) { D.boltRing(ip, sx * 0.162, 0, 0, side(sx), 0.135, 6, 1); }
export function excUpper(up, cx, cz, P0) {
  for (const sx of [-1, 1]) {
    D.tailLight(up, sx * 0.85, 0.25, -1.6, -1, 1);
    up.add(new THREE.TorusGeometry(0.05, 0.016, 4, 10), DK, sx * 0.7, 0.86, -1.38, 0, Math.PI / 2, 0, false);   // lift eyes
  }
  D.number(up, 1, 1.152, 0.36, 0.45, 'x', 0.9);
  D.number(up, 1, -1.152, 0.36, 0.45, '-x', 0.9);
  D.stripe(up, 1.152, 0.17, -0.3, 1.4, 'x');
  D.stripe(up, -1.152, 0.17, -0.3, 1.4, '-x');
  D.brand(up, 0, 0.25, -1.592, '-z', 0.6);
  D.boltLine(up, [-0.06, 0.872, -1.1], [-0.06, 0.872, 0.1], 5, 'y', 1);
  D.fuelCap(up, 0.9, 0.625, -0.6);
  D.toolbox(up, -1.2, 0.36, 0.35, 0.1, 0.26, 0.4, -1);
  D.warn(up, P0.x + 0.26, 0.72, 1.057, 'z', 0.1);
  for (const sx of [-1, 1]) D.pinBoss(up, P0.x + sx * 0.342, P0.y, P0.z, side(sx), 0.08);
  D.hose(up, [[P0.x + 0.12, 0.62, 0.3], [P0.x + 0.1, 0.8, 0.6], [P0.x + 0.08, 1.05, 0.9]], 0.022);
  D.hose(up, [[P0.x - 0.12, 0.62, 0.3], [P0.x - 0.1, 0.8, 0.6], [P0.x - 0.08, 1.05, 0.9]], 0.022);
  D.roofKit(up,cx,2,cz,.96,1.12,Y);
  // Service deck, perforated exhaust shroud, bumper corners and access step.
  up.add(D.rbox(.72,.24,.79,.062),DK,.55,.736,-.76);
  for (let i=0;i<7;i++) up.add(box(.55,.038,.048),BK,.55,.865,-1.04+i*.094,-.23,0,0,false);
  for (let i=0;i<5;i++) up.f(cyl(.082,.038),ST,-.75,1.08+i*.064,-.75);
  for (const side of [-1,1]) {
    up.add(D.rbox(.19,.27,.51,.05),DK,side*1.09,.187,-1.33);
    up.add(box(.05,.052,1.83),BK,side*1.14,.09,-.165,0,0,0,false);
    up.add(box(.055,.045,.44),WH,side*1.143,.131,.32,0,0,0,false);
  }
  up.add(box(.21,.065,.85),DK,1.216,.487,.43);
  for (let i=0;i<10;i++) up.f(box(.17,.017,.024),ST,1.216,.526,.075+i*.08);
  D.grab(up,[1.18,.76,.88],[1.18,1.53,.88],BK,.029);
  // the cab's roof trim, an aerial and a door seam
  up.f(box(1.06, 0.018, 0.02), DK, cx, 1.915, cz + 0.62);
  up.f(box(1.06, 0.018, 0.02), DK, cx, 1.915, cz - 0.62);
  up.add(cyl(0.008, 0.36, 5), BK, cx - 0.44, 2.18, cz - 0.52, -0.12, 0, 0, false);
  up.add(new THREE.SphereGeometry(0.022, 6, 4), RD, cx - 0.44, 2.36, cz - 0.54, 0, 0, 0, false);
  D.seam(up, cx + 0.47, 1.42, cz - 0.05, 0.85, 0.92, 'x', YD, 0.03);
}
export function excBoom(bm, L1) {
  for (const sx of [-1, 1]) {
    const x = sx*.196;
    D.hose(bm, [[x,.12,.19],[x,.41,.67],[x,.45,1.4],[x,.32,1.98],[x,.18,L1-.22],[x,.02,L1]],.025);
    for (const [y,z] of [[.4,.72],[.45,1.43],[.27,2.19]]) bm.add(box(.074,.115,.064),ST,x,y,z,0,0,0,false);
    D.number(bm, 1, sx * 0.172, 0.25, 0.85, side(sx), 0.7);
    D.brand(bm, sx * 0.172, 0.17, 2.0, side(sx), 0.56);
    D.pinBoss(bm, sx * 0.232, 0, L1, side(sx), 0.075);
    D.pinBoss(bm, sx * 0.292, 0, 1.15, side(sx), 0.06);
    D.boltLine(bm, [sx * 0.172, 0.08, 0.5], [sx * 0.172, 0.0, 1.0], 3, side(sx), 1);
  }
}
export function excStick(st, L2) {
  for (const sx of [-1, 1]) {
    D.boltLine(st, [sx * 0.132, 0.0, 0.3], [sx * 0.132, -0.02, L2 - 0.4], 4, side(sx), 1);
    D.pinBoss(st, sx * 0.202, 0, L2, side(sx), 0.065);
    D.warn(st, sx * 0.132, 0.06, -0.12, side(sx), 0.1);
  }
  st.add(box(0.22, 0.03, L2 * 0.5), DK, 0, -0.17, L2 * 0.5, 0.02, 0, 0, false);                            // wear plate
}
export function excBucket(bk) {
  for (let k = 0; k < 5; k++) bk.add(box(0.08, 0.12, 0.06), DK, -0.3 + k * 0.15, -0.035, 0.894, Math.PI / 2 + 1.19, 0, 0, false);
  for (const sx of [-1, 1]) {
    bk.add(box(0.03, 0.22, 0.1), DK, sx * 0.415, 0.0, 0.8, -0.35, 0, 0, false);                             // side cutters
    D.pinBoss(bk, sx * 0.212, 0, 0, side(sx), 0.055);
    bk.add(box(0.04, 0.02, 0.3), ST, sx * 0.2, 0.49, 0.38, 0, 0, 0, false);                                 // wear strips
  }
  D.boltLine(bk, [-0.25, 0.488, 0.3], [0.25, 0.488, 0.3], 4, 'y', 1);
}

// ====================================================================================================== tower crane
// the mast: gusset plates and bolts at every section joint, the crane's number and warning plates on the footing
export function craneTower(b, { PAD, PAD_H, MAST_W, MAST_TOP, y0, n, sec }) {
  const h = MAST_W / 2;
  for (let k = 1; k < n; k++) {
    const y = y0 + k * sec;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      b.f(box(0.16, 0.12, 0.012), YD, sx * h, y, sz * (h + 0.06));
      b.f(box(0.012, 0.12, 0.16), YD, sx * (h + 0.06), y, sz * h);
      D.bolt(b, sx * h + 0.04, y, sz * (h + 0.067), sz > 0 ? 'z' : '-z', 0.9);
      D.bolt(b, sx * h - 0.04, y, sz * (h + 0.067), sz > 0 ? 'z' : '-z', 0.9);
    }
  }
  // on the ballast blocks either side (0.62 x 0.42 x 2.3 at x +-1.05): the crane's number and warning plates
  for (const sx of [-1, 1]) {
    D.number(b, 11, sx * 1.362, PAD_H + 0.22, 0, side(sx), 1.0);
    for (const sz of [-1, 1]) D.warn(b, sx * 1.05, PAD_H + 0.22, sz * 1.152, sz > 0 ? 'z' : '-z', 0.16);
  }
  D.brand(b, 0, MAST_TOP - 0.02, MAST_W / 2 + 0.082, 'z', 0.42);
  D.brand(b, 0, MAST_TOP - 0.02, -MAST_W / 2 - 0.082, '-z', 0.42);
}
// the turning top: cab number and trim, counterweight plates, bolts on the deck
export function craneTop(b, { cx, cy, cz, cw, ch, cd, JB, CJIB_L }) {
  D.roofKit(b,cx,cy+ch+.1,cz,cw,cd,Y);
  D.number(b, 11, cx, cy + 0.72, cz - cd / 2 - 0.003, '-z', 0.9);
  D.warn(b, cx + cw / 2 + 0.003, cy + 0.2, cz, 'x', 0.14);
  D.boltLine(b, [cx - cw / 2 + 0.06, cy + ch + 0.102, cz - cd / 2 + 0.05], [cx + cw / 2 - 0.06, cy + ch + 0.102, cz - cd / 2 + 0.05], 4, 'y', 1);
  D.wiper(b, cx - 0.15, cy + 0.32, cz + cd / 2 + 0.002, 0.42, 0.45, 1);
  D.grab(b, [cx + cw / 2 + 0.03, cy + 0.3, cz - 0.3], [cx + cw / 2 + 0.03, cy + 0.85, cz - 0.3], YD, 0.016);
  const zc = -CJIB_L + 0.55 - 0.181;
  D.brand(b, 0, JB - 0.05, zc, '-z', 1.0);
  D.chevrons(b, 1.1, 0.18, 0, JB - 0.55, zc, '-z');
  for (let k = 0; k < 3; k++) for (const sx of [-1, 1]) D.warn(b, sx * 0.627, JB - 0.2, -CJIB_L + 0.55 + k * 0.4, side(sx), 0.12);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) D.bolt(b, sx * 0.62, 0.402, sz * 0.62, 'y', 1.2);
}
// the trolley: bolts on its side plates and a load plate
export function craneTrolley(b) {
  for (const sx of [-1, 1]) {
    D.boltLine(b, [sx * 0.502, -0.02, -0.3], [sx * 0.502, -0.02, 0.3], 4, side(sx), 0.9);
    D.warn(b, sx * 0.502, -0.18, 0, side(sx), 0.12);
  }
}
// the hook block: bolt rings on the sheave cheeks, a load plate on each face
export function craneBlock(b, w, d) {
  for (const sz of [-1, 1]) D.boltRing(b, 0, -0.17, sz * (d / 2 + 0.036), sz > 0 ? 'z' : '-z', 0.12, 6, 0.9);
  for (const sx of [-1, 1]) D.warn(b, sx * (w / 2 + 0.012), -0.39, 0, side(sx), 0.13);
}
