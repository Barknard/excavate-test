// The small tracked machines share ground support, sprockets and independent shoes.
import * as THREE from 'three';
import * as D from '../detail.js';
import { trackSag, sagAt, SAG_N } from '../ride.js';
import { Machine } from './machine.js';
import { BK, CB, DK, ST, TAU, TEMPLATES, Y, box, pin, rbox } from './kit.js';

const DR = { TX: .62, A: .78, R: .20 };
export const CRAWLER = {
  discs: [[0.45, 0.92], [-0.45, 0.92]], foot: { l: 0.85, w: 0.62 }, levelMax: [0.18, 0.18],
  voice: { pitch: 0.92, gain: 0.48, kind: 'tracks' },
  prints: { pitch: 0.2, at: [[0.62, 0.72], [0.62, 0], [0.62, -0.72], [-0.62, 0.72], [-0.62, 0], [-0.62, -0.72]], w: 0.34, l: 0.06, a: 0.22 },
  press: [[0.62, 0, 0.9, 0.17, 0.06], [-0.62, 0, 0.9, 0.17, 0.06]],
  dust: [[0.62, -1.0], [-0.62, -1.0]],
};

export function buildCrawler(b,root) {
    const {TX,A,R} = DR;
    // tracked undercarriage: twin track frames, bottom/carrier rollers, front idlers, carbody, mast crossbeam
    for (const sx of [-1, 1]) {
      const x = sx * TX;
      b.add(rbox(0.22, 0.22, A * 2 + 0.06, 0.05), Y, x, R, 0);
      for (const z of [-0.52, -0.26, 0, 0.26, 0.52]) b.add(pin(0.075, 0.28), DK, x, 0.13, z);
      b.add(pin(0.055, 0.26), DK, x, 2 * R - 0.08, 0);
      b.add(box(0.04, 0.1, A * 1.5), DK, x + sx * 0.13, 0.18, 0);
      b.add(pin(0.19, 0.2), DK, x, R, A);
      b.add(pin(0.13, 0.24), BK, x, R, A);
      b.add(pin(0.05, 0.27), ST, x, R, A);
      D.boltRing(b, x + sx * 0.12, R, A, sx > 0 ? 'x' : '-x', 0.1, 5, 0.8);
    }
    b.add(rbox(0.94, 0.24, 1.25, 0.05), DK, 0, 0.36, 0);

    // Rear drive sprockets turn independently as the carrier steers.
    for (let k = 0; k < 2; k++) {
      const sx = k ? 1 : -1;
      const spr = new THREE.Group(); spr.name = 'dspr' + k;
      spr.position.set(sx * TX, R, -A);
      const sp = new CB();
      sp.add(pin(0.18, 0.2), DK);
      sp.add(pin(0.09, 0.24), ST);
      for (let j = 0; j < 8; j++) { const a = j / 8 * TAU; sp.add(box(0.18, 0.055, 0.055), DK, 0, Math.cos(a) * 0.19, Math.sin(a) * 0.19, -a); }
      D.boltRing(sp, sx * 0.11, 0, 0, sx > 0 ? 'x' : '-x', 0.06, 5, 0.7);
      sp.build(spr, { thickness: 0.012 });
      root.add(spr);
    }

}

export class CompactCrawler extends Machine {
  rig() {
    this.spr = [this.part('dspr0'), this.part('dspr1')];
    let g = TEMPLATES.get('drShoe');
    if (!g) {
      const shoe = new CB();
      shoe.add(box(0.34, 0.05, 0.14), BK);
      shoe.add(box(0.34, 0.035, 0.03), BK, 0, -0.04, 0.025);
      shoe.add(box(0.04, 0.04, 0.08), DK, 0.08, 0.04, 0);
      shoe.add(box(0.04, 0.04, 0.08), DK, -0.08, 0.04, 0);
      g = new THREE.Group();
      shoe.build(g, { thickness: 0.01, shadows: false });
      TEMPLATES.set('drShoe', g);
    }
    const { A, R } = DR;
    this.perim = 4 * A + 2 * Math.PI * R;
    this.shoeN = Math.round(this.perim / 0.15);
    this.shoeMeshes = [];
    for (const c of g.children) {
      const im = new THREE.InstancedMesh(c.geometry, c.material, this.shoeN * 2);
      im.castShadow = !(c.material.side === THREE.BackSide);
      im.frustumCulled = false;
      this.model.add(im);
      this.shoeMeshes.push(im);
    }
    this.dummy = new THREE.Object3D();
    this.trackOffset = [0, 0];
    this.sag = [new Float32Array(SAG_N), new Float32Array(SAG_N)];
    this.layoutShoes();
  }

  feelTracks(k) { if (trackSag(this, this.sag, DR.TX, DR.A, k,.17,.033,DR.R)) this.layoutShoes(); }

  layoutShoes() {
    const d = this.dummy, P = this.perim, { A, R, TX } = DR;
    for (let t = 0; t < 2; t++) {
      const x = t ? TX : -TX, off = this.trackOffset[t];
      for (let i = 0; i < this.shoeN; i++) {
        let s = ((i / this.shoeN) * P - off) % P;
        if (s < 0) s += P;
        let y, z, ang;
        if (s < 2 * A) { z = A - s; y = 0.025 + sagAt(this.sag[t], z, A); ang = 0; }
        else if (s < 2 * A + Math.PI * R) { const a = (s - 2 * A) / R; z = -A - Math.sin(a) * R; y = R - Math.cos(a) * R + 0.025 * Math.cos(a); ang = a; }
        else if (s < 4 * A + Math.PI * R) { z = -A + (s - 2 * A - Math.PI * R); y = 2 * R - 0.025; ang = -Math.PI; }
        else { const a = (s - 4 * A - Math.PI * R) / R; z = A + Math.sin(a) * R; y = R + Math.cos(a) * R - 0.025 * Math.cos(a); ang = Math.PI + a; }
        d.position.set(x, y, z); d.rotation.set(ang, 0, 0); d.updateMatrix();
        for (const im of this.shoeMeshes) im.setMatrixAt(t * this.shoeN + i, d.matrix);
      }
    }
    for (const im of this.shoeMeshes) im.instanceMatrix.needsUpdate = true;
    this.spr[0].rotation.x = this.trackOffset[0] / DR.R;
    this.spr[1].rotation.x = this.trackOffset[1] / DR.R;
  }

  trackMove(moved, dh) {
    this.trackOffset[0] += moved + dh * DR.TX;
    this.trackOffset[1] += moved - dh * DR.TX;
    this.layoutShoes();
  }

}
