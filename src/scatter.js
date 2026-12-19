// GPU-instanced 3D surface scatter (crushed gravel pebbles, cleaved rock scree, and earth/clay clods).
// Deterministic world-space hash lattice prevents popping across Nature Preserve chunk slides,
// with incremental block-throttled updates (< 0.4 ms/frame) and plain MeshPhongMaterial to blend seamlessly.
import * as THREE from 'three';
import { BLOCK, GROUND } from './sim.js';

const MAX_GRASS = 3200;
// A tussock of bent blades. One instanced draw, darker bases, warm tips.
function tuft() {
  const p=[], colors=[];
  for(let i=0;i<26;i++) {
    const a=i*2.4, x=Math.sin(a)*hash2(i,0,2), z=Math.cos(a)*hash2(i,1,3);
    const w=.036+.047*hash2(i,2,4), u=w*Math.cos(a), v=w*Math.sin(a);
    const h=.50+hash2(i,4,6);
    p.push(x-u,0,z+v,x+u,0,z-v,x*1.37+.15,h,z*1.26);
    colors.push(.27,.31,.19,.34,.41,.23,1.42,1.19,.85);
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(p,3));
  geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geo.computeVertexNormals();
  return geo;
}
const MAX_GRAVEL = 1400;
const MAX_ROCK = 810;
const MAX_CLOD = 1000;
const STRIDE = 4; // ~4 sim cells per world lattice step

const MAT_PALETTE = GROUND.map((g) => g.col.map((h) => new THREE.Color(h)));
const GRAVEL_TONES = [
  new THREE.Color(0.80, 0.87, 0.98), // cool slate
  new THREE.Color(1.13, 1.07, 0.94), // warm limestone
  new THREE.Color(0.72, 0.72, 0.76), // dark basalt
  new THREE.Color(1.18, 1.15, 1.10), // pale quartz
];

function hash2(ix, iz, seed) {
  let h = (Math.imul(ix | 0, 374761393) + Math.imul(iz | 0, 668265263) + Math.imul(seed | 0, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function makeFacetedGeo(seed, sx, sy, sz, flatBottom = true) {
  const geo = new THREE.IcosahedronGeometry(1, 0);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    // Hash by quantized vertex position so shared vertices move together cleanly
    const qx = Math.round(x * 100), qy = Math.round(y * 100), qz = Math.round(z * 100);
    const j = 0.72 + 0.56 * hash2(qx * 31 + qy * 17, qz * 29 + qy * 13, seed);
    let py = y * sy * j;
    if (flatBottom && py < 0) py *= 0.42;
    pos.setXYZ(i, x * sx * j, py, z * sz * j);
  }
  geo.computeVertexNormals();
  return geo;
}

function groundTint(matIdx, mo, out) {
  const cols = MAT_PALETTE[matIdx] || MAT_PALETTE[0];
  const t1 = mo < 0.5 ? (mo <= 0 ? 0 : mo * 2) : 1;
  const t2 = mo > 0.5 ? (mo >= 1 ? 1 : mo * 2 - 1) : 0;
  const c0 = cols[0], c1 = cols[1], c2 = cols[2];
  out.r = c0.r + (c1.r - c0.r) * t1 + (c2.r - c1.r) * t2;
  out.g = c0.g + (c1.g - c0.g) * t1 + (c2.g - c1.g) * t2;
  out.b = c0.b + (c1.b - c0.b) * t1 + (c2.b - c1.b) * t2;
}

export class SurfaceScatter {
  constructor(sand) {
    this.sand = sand;
    this.group = new THREE.Group();
    this.group.name = 'surface-scatter';

    const gravelGeo = makeFacetedGeo(101, 1.05, 0.58, 0.88, true);
    const rockGeo = makeFacetedGeo(211, 1.15, 0.62, 0.92, true);
    const clodGeo = makeFacetedGeo(307, 1.00, 0.68, 0.96, true);

    const gravelMat = new THREE.MeshPhongMaterial({ color: 0xffffff, specular: 0x55524c, shininess: 28, flatShading: true });
    const rockMat = new THREE.MeshPhongMaterial({ color: 0xffffff, specular: 0x3b3936, shininess: 18, flatShading: true });
    const clodMat = new THREE.MeshPhongMaterial({ color: 0xffffff, specular: 0x201d1a, shininess: 8, flatShading: true });

    this.gravelMesh = new THREE.InstancedMesh(gravelGeo, gravelMat, MAX_GRAVEL);
    this.rockMesh = new THREE.InstancedMesh(rockGeo, rockMat, MAX_ROCK);
    this.clodMesh = new THREE.InstancedMesh(clodGeo, clodMat, MAX_CLOD);

    this.grassMesh=new THREE.InstancedMesh(tuft(),new THREE.MeshLambertMaterial({
      vertexColors:true,side:THREE.DoubleSide
    }),MAX_GRASS);
    this.grassMesh.name='turf';
    this.gravelMesh.name = 'scatter-gravel';
    this.rockMesh.name = 'scatter-rock';
    this.clodMesh.name = 'scatter-clod';

    const dummyColor = new THREE.Color(1, 1, 1);
    for (const m of [this.gravelMesh, this.rockMesh, this.clodMesh,this.grassMesh]) {
      m.receiveShadow = true;
      m.castShadow = false;
      m.frustumCulled = false;
      m.count = 0;
      m.visible = false;
      m.setColorAt(0, dummyColor);
      this.group.add(m);
    }

    // Lattice cache & incremental sweep state
    this._latW = Math.ceil(sand.n / STRIDE) + 2;
    const cap = this._latW * this._latW;
    this._kind = new Uint8Array(cap); // 0=none, 1=gravel, 2=rock, 3=clod
    this._gy = new Float32Array(cap);
    this._gmo = new Float32Array(cap);
    this._gmat = new Uint8Array(cap);
    this._gx0 = 0; this._gz0 = 0; this._nx = 0; this._nz = 0;
    this._wx0 = NaN; this._wz0 = NaN;
    this._cursor = 0;
    this._pendingMask = 0;
    this._dirtyBlocks = new Uint8Array(sand.nb * sand.nb);

    // Reusable temporaries (zero per-frame heap allocations)
    this._mat4 = new THREE.Matrix4();
    this._pos = new THREE.Vector3();
    this._quat = new THREE.Quaternion();
    this._qYaw = new THREE.Quaternion();
    this._scale = new THREE.Vector3();
    this._up = new THREE.Vector3(0, 1, 0);
    this._nrm = new THREE.Vector3();
    this._col = new THREE.Color();
    this._bins = new Int32Array(16);

    // Preallocated candidate slot index lists
    this._candG = new Int32Array(cap);
    this._candR = new Int32Array(cap);
    this._candT = new Int32Array(cap);
    this._candC = new Int32Array(cap);

    this.update(true);
  }

  // Evaluate single world lattice point (gx, gz) stored at flat cache index `slot`.
  // Returns bitmask of layers potentially affected (1=gravel, 2=rock, 4=clod), or 0 if unchanged.
  _evalSlot(slot, gx, gz, stepW, wx0, wz0) {
    const s = this.sand, n = s.n, dx = s.dx;
    const jx = (hash2(gx, gz, 11) - 0.5) * 0.78 * stepW;
    const jz = (hash2(gx, gz, 23) - 0.5) * 0.78 * stepW;
    const wx = gx * stepW + jx;
    const wz = gz * stepW + jz;
    const i = Math.round((wx - wx0) / dx);
    const j = Math.round((wz - wz0) / dx);

    const prevKind = this._kind[slot];
    if (i < 1 || i >= n - 1 || j < 1 || j >= n - 1) {
      if (prevKind === 0) return 0;
      this._kind[slot] = 0;
      return 1 << (prevKind - 1);
    }

    const k = j * n + i;
    const wk = s.w[k];
    if (wk > 0.08) {
      if (prevKind === 0) return 0;
      this._kind[slot] = 0;
      return 1 << (prevKind - 1);
    }

    const q = s.mat[k];
    let kind = 0;
    if (q===8 && s.pack[k]<185 && wk<.015) kind=4;
    else if ((q===0 || q===12) && s.pack[k] < 75) kind=1;
    else if (q === 2 || q === 15 || q === 16) kind = 1;
    else if (q === 6 || q === 7 || q === 14 || q === 18) kind = 2;
    else if (q === 1 || q === 3 || q === 10 || q === 13) kind = 3;

    // Cluster exposed fragments around rough patches, remove them after packing.
    if (kind && kind!==4 && (s.pack[k]>208 || (s.pack[k]>115 && hash2(gx,gz,421) > .15+s.rough[k]/375))) kind=0;
    if (kind === 0) {
      if (prevKind === 0) return 0;
      this._kind[slot] = 0;
      return 1 << (prevKind - 1);
    }

    // Slope filter so scatter doesn't float on sheer vertical cuts
    const h = s.h, hk = h[k];
    const nx = h[k - 1] - h[k + 1], ny = 2 * dx, nz = h[k - n] - h[k + n];
    const nLen = Math.sqrt(nx * nx + ny * ny + nz * nz);
    const nyUnit = ny / nLen;
    if (nyUnit < (kind === 2 ? 0.25 : 0.35)) {
      if (prevKind === 0) return 0;
      this._kind[slot] = 0;
      return 1 << (prevKind - 1);
    }

    const mo = s.m[k];
    if (prevKind === kind && this._gmat[slot] === q && Math.abs(this._gy[slot] - hk) < 0.012 && Math.abs(this._gmo[slot] - mo) < 0.06) {
      return 0;
    }

    this._kind[slot] = kind;
    this._gy[slot] = hk;
    this._gmo[slot] = mo;
    this._gmat[slot] = q;
    let dirty = 1 << (kind - 1);
    if (prevKind && prevKind !== kind) dirty |= 1 << (prevKind - 1);
    return dirty;
  }

  _packLayer(kind, mesh, maxCap, candArr, candCount) {
    if (candCount === 0) {
      mesh.count = 0;
      mesh.visible = false;
      return;
    }

    const s = this.sand, n = s.n, dx = s.dx, h = s.h;
    const stepW = STRIDE * dx;
    const [wx0, wz0] = s.toWorld(0, 0);
    const nxCount = this._nx, gx0 = this._gx0, gz0 = this._gz0;

    // If candidates exceed capacity, filter deterministically by world-space priority bins
    let cutoffBin = 16;
    let binRemain = maxCap;
    if (candCount > maxCap) {
      const bins = this._bins;
      bins.fill(0);
      for (let c = 0; c < candCount; c++) {
        const slot = candArr[c];
        const lz = (slot / nxCount) | 0, lx = slot - lz * nxCount;
        const b = Math.min(15, (hash2(gx0 + lx, gz0 + lz, 99) * 16) | 0);
        bins[b]++;
      }
      let acc = 0;
      for (let b = 0; b < 16; b++) {
        if (acc + bins[b] <= maxCap) {
          acc += bins[b];
        } else {
          cutoffBin = b;
          binRemain = maxCap - acc;
          break;
        }
      }
    }

    const m4 = this._mat4, pos = this._pos, quat = this._quat, qYaw = this._qYaw;
    const scl = this._scale, up = this._up, nrm = this._nrm, col = this._col;
    let outIdx = 0;

    for (let c = 0; c < candCount && outIdx < maxCap; c++) {
      const slot = candArr[c];
      const lz = (slot / nxCount) | 0, lx = slot - lz * nxCount;
      const gx = gx0 + lx, gz = gz0 + lz;

      if (candCount > maxCap) {
        const b = Math.min(15, (hash2(gx, gz, 99) * 16) | 0);
        if (b > cutoffBin) continue;
        if (b === cutoffBin) {
          if (binRemain <= 0) continue;
          binRemain--;
        }
      }

      const jx = (hash2(gx, gz, 11) - 0.5) * 0.78 * stepW;
      const jz = (hash2(gx, gz, 23) - 0.5) * 0.78 * stepW;
      const wx = gx * stepW + jx;
      const wz = gz * stepW + jz;
      const i = Math.round((wx - wx0) / dx);
      const j = Math.round((wz - wz0) / dx);
      if (i < 1 || i >= n - 1 || j < 1 || j >= n - 1) continue;

      const k = j * n + i;
      const nxv = h[k - 1] - h[k + 1], nyv = 2 * dx, nzv = h[k - n] - h[k + n];
      nrm.set(nxv, nyv, nzv).normalize();

      const rSize = hash2(gx, gz, 37);
      const rAsp = hash2(gx, gz, 53);
      const rYaw = hash2(gx, gz, 71) * 6.2831853;
      const rCol = hash2(gx, gz, 83);

      let sx, sy, sz;
      if (kind === 1) {
        // Gravel cobbles/pebbles
        const base = 0.030 + rSize * 0.042;
        sx = base * (0.85 + 0.35 * rAsp);
        sy = base * (0.65 + 0.35 * hash2(gx, gz, 61));
        sz = base * (1.15 - 0.30 * rAsp);
      } else if (kind === 2) {
        // Cleaved angular scree/rock fragments
        const base = 0.048 + rSize * 0.075;
        sx = base * (0.80 + 0.50 * rAsp);
        sy = base * (0.55 + 0.40 * hash2(gx, gz, 61));
        sz = base * (1.20 - 0.40 * rAsp);
      } else {
        // Organic earth / clay clods
        const base = 0.034 + rSize * 0.048;
        sx = base * (0.85 + 0.30 * rAsp);
        sy = base * (0.60 + 0.35 * hash2(gx, gz, 61));
        sz = base * (1.10 - 0.25 * rAsp);
      }

      const broken = Math.max(0,1-s.pack[k]/145);
      const scale = (.74+1.55*rSize*rSize)*(.78+broken*.88);
      sx *= scale; sz *= scale; sy *= scale*(.78+.44*broken);
      if (kind===4) {
        sx=sz=.2+rAsp*.23;
        sy=(.078+.19*rSize)*(.58+s.rough[k]/235)*Math.min(1,(190-s.pack[k])/54);
      }
      pos.set(wx, s.heightAt(wx,wz) - sy * (kind===4 ? .10 : .29), wz);
      quat.setFromUnitVectors(up, nrm);
      qYaw.setFromAxisAngle(up, rYaw);
      quat.multiply(qYaw);
      scl.set(sx, sy, sz);
      m4.compose(pos, quat, scl);
      mesh.setMatrixAt(outIdx, m4);

      const matIdx = this._gmat[slot];
      groundTint(matIdx, this._gmo[slot], col);
      if (kind === 1) {
        const tone = GRAVEL_TONES[Math.min(3, (rCol * 4) | 0)];
        col.multiply(tone);
      } else {
        const shade = 0.84 + 0.30 * rCol;
        col.multiplyScalar(shade);
      }
      mesh.setColorAt(outIdx, col);
      outIdx++;
    }

    mesh.count = outIdx;
    mesh.visible = outIdx > 0;
    if (outIdx > 0) {
      mesh.instanceMatrix.clearUpdateRanges(); mesh.instanceMatrix.addUpdateRange(0,outIdx*16);
      mesh.instanceColor.clearUpdateRanges(); mesh.instanceColor.addUpdateRange(0,outIdx*3);
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  update(force = false) {
    const s = this.sand, n = s.n, dx = s.dx;
    const stepW = STRIDE * dx;
    const [wx0, wz0] = s.toWorld(0, 0);
    const shifted = wx0 !== this._wx0 || wz0 !== this._wz0;

    if (force || shifted) {
      this._wx0 = wx0; this._wz0 = wz0;
      const wx1 = wx0 + (n - 1) * dx, wz1 = wz0 + (n - 1) * dx;
      this._gx0 = Math.ceil(wx0 / stepW);
      this._gz0 = Math.ceil(wz0 / stepW);
      const gx1 = Math.floor(wx1 / stepW);
      const gz1 = Math.floor(wz1 / stepW);
      this._nx = Math.max(0, gx1 - this._gx0 + 1);
      this._nz = Math.max(0, gz1 - this._gz0 + 1);
      this._cursor = 0;
    }

    const nx = this._nx, nz = this._nz;
    if (nx <= 0 || nz <= 0) return false;

    let dirtyMask = 0;
    if (force || shifted) {
      this._dirtyBlocks.fill(0);
      for (let lz = 0; lz < nz; lz++) {
        const gz = this._gz0 + lz, row = lz * nx;
        for (let lx = 0; lx < nx; lx++) {
          dirtyMask |= this._evalSlot(row + lx, this._gx0 + lx, gz, stepW, wx0, wz0);
        }
      }
      dirtyMask = 15;
    } else {
      const sd = s.dirty, db = this._dirtyBlocks, nb = s.nb, B = BLOCK;
      if (sd) {
        const NB = sd.length;
        for (let b = 0; b < NB; b++) if (sd[b]) db[b] = 1;
      }
      if ((s.frame & 7) !== 0) return false;
      // 1. Check any blocks accumulated in _dirtyBlocks
      for (let bj = 0; bj < nb; bj++) {
        for (let bi = 0; bi < nb; bi++) {
          const b = bj * nb + bi;
          if (!db[b]) continue;
          db[b] = 0;
          const bwx0 = wx0 + bi * B * dx, bwz0 = wz0 + bj * B * dx;
          const lx0 = Math.max(0, Math.floor((bwx0 / stepW) - this._gx0));
          const lx1 = Math.min(nx - 1, Math.ceil(((bwx0 + B * dx) / stepW) - this._gx0));
          const lz0 = Math.max(0, Math.floor((bwz0 / stepW) - this._gz0));
          const lz1 = Math.min(nz - 1, Math.ceil(((bwz0 + B * dx) / stepW) - this._gz0));
          for (let lz = lz0; lz <= lz1; lz++) {
            const gz = this._gz0 + lz, row = lz * nx;
            for (let lx = lx0; lx <= lx1; lx++) {
              dirtyMask |= this._evalSlot(row + lx, this._gx0 + lx, gz, stepW, wx0, wz0);
            }
          }
        }
      }

      // 2. Rolling incremental sweep (6 rows every 8th frame) catches subtle moisture/water changes
      const rowsPerFrame = Math.min(6, nz);
      for (let r = 0; r < rowsPerFrame; r++) {
        const lz = this._cursor;
        this._cursor = (lz + 1) % nz;
        const gz = this._gz0 + lz, row = lz * nx;
        for (let lx = 0; lx < nx; lx++) {
          dirtyMask |= this._evalSlot(row + lx, this._gx0 + lx, gz, stepW, wx0, wz0);
        }
      }
    }

    this._pendingMask |= dirtyMask;
    const rebuildMask = this._pendingMask;
    if (!rebuildMask) return false;
    this._pendingMask = 0;

    const total = nx * nz;
    let nG = 0, nR = 0, nC = 0, nT=0;
    const candG = this._candG, candR = this._candR, candC = this._candC, kinds = this._kind;
    if (rebuildMask & 8) for (let slot=0;slot<total;slot++) if(kinds[slot]===4) this._candT[nT++]=slot;
    if (rebuildMask === 7) {
      for (let slot = 0; slot < total; slot++) {
        const k = kinds[slot];
        if (k === 1) candG[nG++] = slot;
        else if (k === 2) candR[nR++] = slot;
        else if (k === 3) candC[nC++] = slot;
      }
    } else {
      for (let slot = 0; slot < total; slot++) {
        const k = kinds[slot];
        if (k === 1 && (rebuildMask & 1)) candG[nG++] = slot;
        else if (k === 2 && (rebuildMask & 2)) candR[nR++] = slot;
        else if (k === 3 && (rebuildMask & 4)) candC[nC++] = slot;
      }
    }

    if (rebuildMask & 1) this._packLayer(1, this.gravelMesh, MAX_GRAVEL, candG, nG);
    if (rebuildMask & 2) this._packLayer(2, this.rockMesh, MAX_ROCK, candR, nR);
    if (rebuildMask & 8) this._packLayer(4,this.grassMesh,MAX_GRASS,this._candT,nT);
    if (rebuildMask & 4) this._packLayer(3, this.clodMesh, MAX_CLOD, candC, nC);
    return true;
  }
}
