import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// A wireframe forest under snow. The leopard follows an unmarked line through it (no road):
// dense trees on the far side, an open snowy glade on the camera side, snow falling throughout.
const UP = new THREE.Vector3(0, 1, 0);

function rng(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
const rand = rng(1337);
const rr = (a, b) => a + (b - a) * rand();
const pick = (arr) => arr[Math.floor(rand() * arr.length)];

function posOnly(g) {
  const src = g.index ? g.toNonIndexed() : g;
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', src.getAttribute('position').clone());
  return out;
}
function template(parts) {
  return {
    fill: mergeGeometries(parts.map(posOnly)),
    edges: mergeGeometries(parts.map((g) => posOnly(new THREE.EdgesGeometry(g, 18)))),
  };
}



export class World {
  constructor(scene, corridor = []) {
    this.scene = scene;
    this.curve = makePath();
    this.L = this.curve.getLength();
    // the hunt's route off the trail (arc, lat pairs): kept clear of trees and clutter
    this.clearXZ = [];
    const cf = this.frame(0);
    for (let i = 0; i < corridor.length; i += 2) {
      this.frame(corridor[i], cf);
      this.clearXZ.push(cf.pos.x + cf.inward.x * corridor[i + 1], cf.pos.z + cf.inward.z * corridor[i + 1]);
    }

    this.lineMat = new THREE.LineBasicMaterial({ color: 0x6c6c6c });
    this.dimLineMat = new THREE.LineBasicMaterial({ color: 0x424242 });
    this.fillMat = new THREE.MeshBasicMaterial({
      color: 0x121212,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    this.fills = [];
    this.edges = [];
    this.lines = [];
    this.dimLines = [];

    this.sample();
    this.buildGround();
    this.buildTrees();
    this.buildUndergrowth();
    this.buildShafts();
    this.buildGrass();
    this.buildSnow();
    this.flush();
  }

  // Frame at arc distance s (wraps): position, tangent, inward normal (toward the glade / camera side).
  frame(s, out = { pos: new THREE.Vector3(), tan: new THREE.Vector3(), inward: new THREE.Vector3() }) {
    const u = (((s % this.L) + this.L) % this.L) / this.L;
    this.curve.getPointAt(u, out.pos);
    this.curve.getTangentAt(u, out.tan);
    out.tan.y = 0;
    out.tan.normalize();
    out.inward.set(-out.tan.z, 0, out.tan.x);
    return out;
  }

  sample() {
    const n = 900;
    this.poly = new Float32Array(n * 2);
    const f = this.frame(0);
    for (let i = 0; i < n; i++) {
      this.frame((i / n) * this.L, f);
      this.poly[i * 2] = f.pos.x;
      this.poly[i * 2 + 1] = f.pos.z;
    }
  }

  // nearest point on the trail: distance, arc length and signed offset (+ = glade side)
  nearest(x, z) {
    let best = Infinity, bi = 0;
    const p = this.poly;
    for (let i = 0; i < p.length; i += 2) {
      const d = (p[i] - x) ** 2 + (p[i + 1] - z) ** 2;
      if (d < best) { best = d; bi = i / 2; }
    }
    const n = p.length / 2;
    const j = (bi + 1) % n;
    const tx = p[j * 2] - p[bi * 2], tz = p[j * 2 + 1] - p[bi * 2 + 1];
    const off = (-tz * (x - p[bi * 2]) + tx * (z - p[bi * 2 + 1])) / (Math.hypot(tx, tz) || 1);
    return { d: Math.sqrt(best), s: (bi / n) * this.L, off };
  }

  distToPath(x, z) {
    let best = Infinity;
    const p = this.poly;
    for (let i = 0; i < p.length; i += 2) {
      const d = (p[i] - x) ** 2 + (p[i + 1] - z) ** 2;
      if (d < best) best = d;
    }
    return Math.sqrt(best);
  }

  cleared(x, z, r) {
    const c = this.clearXZ, r2 = r * r;
    for (let i = 0; i < c.length; i += 2) if ((c[i] - x) ** 2 + (c[i + 1] - z) ** 2 < r2) return true;
    return false;
  }

  inside(x, z) {
    const p = this.poly;
    const n = p.length / 2;
    let c = false;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const xi = p[i * 2], zi = p[i * 2 + 1], xj = p[j * 2], zj = p[j * 2 + 1];
      if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
    }
    return c;
  }

  place(tpl, matrix) {
    this.fills.push(tpl.fill.clone().applyMatrix4(matrix));
    this.edges.push(tpl.edges.clone().applyMatrix4(matrix));
  }

  flush() {
    const fill = new THREE.Mesh(mergeGeometries(this.fills), this.fillMat);
    const edges = new THREE.LineSegments(mergeGeometries(this.edges), this.lineMat);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(this.lines, 3));
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.Float32BufferAttribute(this.dimLines, 3));
    const lines = new THREE.LineSegments(lg, this.lineMat);
    const dim = new THREE.LineSegments(dg, this.dimLineMat);
    for (const o of [fill, edges, lines, dim]) o.matrixAutoUpdate = false;
    this.scene.add(fill, edges, lines, dim);
    this.fills = this.edges = this.lines = this.dimLines = null;
  }

  // point offset sideways from a frame (+ = glade side)
  at(off, f) {
    return new THREE.Vector3(f.pos.x + f.inward.x * off, 0, f.pos.z + f.inward.z * off);
  }

  buildGround() {
    // A continuous mat of fine growth beneath the standing blades. Previously
    // every gap exposed a flat black plane, making even dense grass look patchy.
    const size = 512;
    const pixels = new Uint8Array(size * size * 4);
    const turfRand = rng(4917);
    for (let i = 0; i < size * size; i++) {
      const shade = 18 + Math.floor(turfRand() * 10);
      pixels.set([shade, shade + 1, shade, 255], i * 4);
    }
    for (let i = 0; i < 32000; i++) {
      const x = turfRand() * size, y = turfRand() * size;
      const angle = turfRand() * Math.PI * 2;
      const length = 3 + turfRand() * 12;
      const light = 30 + turfRand() * 24;
      for (let step = 0; step < length; step++) {
        const t = step / length;
        const px = (Math.floor(x + Math.cos(angle) * step) + size) % size;
        const py = (Math.floor(y + Math.sin(angle) * step) + size) % size;
        const offset = (py * size + px) * 4;
        const shade = Math.max(pixels[offset], Math.floor(light * (0.65 + 0.35 * t)));
        pixels.set([shade, shade + 1, shade, 255], offset);
      }
    }
    const turf = new THREE.DataTexture(pixels, size, size, THREE.RGBAFormat);
    turf.wrapS = turf.wrapT = THREE.RepeatWrapping;
    turf.repeat.set(350, 350);
    turf.colorSpace = THREE.SRGBColorSpace;
    turf.generateMipmaps = true;
    turf.minFilter = THREE.LinearMipmapLinearFilter;
    turf.magFilter = THREE.LinearFilter;
    turf.needsUpdate = true;
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(1400, 1400).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: turf }),
    );
    m.position.y = -0.01;
    this.scene.add(m);

    // leaf litter and twigs: short dim strokes over the forest floor
    const L = this.dimLines;
    const f = this.frame(0);
    for (let i = 0; i < 9000; i++) {
      this.frame(rand() * this.L, f);
      const off = (rand() - 0.5) * 2 * Math.pow(rand(), 1.4) * 30;
      const p = this.at(off, f);
      p.x += rr(-1, 1);
      p.z += rr(-1, 1);
      const a = rand() * Math.PI;
      const len = rr(0.08, 0.3);
      L.push(p.x, 0.01, p.z, p.x + Math.cos(a) * len, 0.01, p.z + Math.sin(a) * len);
    }
  }

  buildTrees() {
    const pines = [4, 5, 7].map((tiers) => {
      const parts = [new THREE.CylinderGeometry(0.025, 0.045, 0.32, 6).translate(0, 0.16, 0)];
      for (let k = 0; k < tiers; k++) {
        const t = k / tiers;
        const r = 0.26 * (1 - t * 0.8);
        const ch = 0.34 - t * 0.1;
        parts.push(new THREE.ConeGeometry(r, ch, 7).translate(0, 0.22 + t * 0.66 + ch / 2, 0));
      }
      return template(parts);
    });
    const oaks = [0, 1, 2].map((v) => {
      const parts = [
        new THREE.CylinderGeometry(0.04, 0.07, 0.5, 7).translate(0, 0.25, 0),
        new THREE.CylinderGeometry(0.02, 0.035, 0.3, 5).rotateZ(0.7).translate(0.09, 0.5, 0),
        new THREE.IcosahedronGeometry(0.26, 0).scale(1.1, 0.9, 1).translate(0, 0.72, 0),
        new THREE.IcosahedronGeometry(0.19, 0).translate(0.2, 0.62, 0.08),
        new THREE.IcosahedronGeometry(0.17, 0).translate(-0.18, 0.64, -0.06),
      ];
      if (v > 0) parts.push(new THREE.IcosahedronGeometry(0.15, 0).translate(0.04, 0.9, -0.12));
      if (v > 1) parts.push(new THREE.IcosahedronGeometry(0.14, 0).translate(-0.06, 0.56, 0.2));
      return template(parts);
    });
    const birch = template([
      new THREE.CylinderGeometry(0.012, 0.02, 1, 6).translate(0, 0.5, 0),
      new THREE.CylinderGeometry(0.005, 0.008, 0.22, 4).rotateZ(0.8).translate(0.07, 0.7, 0),
      new THREE.CylinderGeometry(0.005, 0.008, 0.18, 4).rotateZ(-0.9).translate(-0.06, 0.8, 0),
      new THREE.IcosahedronGeometry(0.1, 0).scale(1, 1.5, 1).translate(0, 0.9, 0),
      new THREE.IcosahedronGeometry(0.08, 0).scale(1, 1.4, 1).translate(0.1, 0.76, 0.03),
    ]);
    const snag = template([
      new THREE.CylinderGeometry(0.015, 0.03, 1, 6).translate(0, 0.5, 0),
      new THREE.CylinderGeometry(0.004, 0.009, 0.3, 4).rotateZ(1.0).translate(0.11, 0.62, 0),
      new THREE.CylinderGeometry(0.004, 0.008, 0.24, 4).rotateZ(-0.7).translate(-0.08, 0.78, 0),
      new THREE.CylinderGeometry(0.004, 0.007, 0.2, 4).rotateX(0.8).translate(0, 0.45, 0.07),
    ]);
    // big old trees with root flare, used to frame the trail
    const giant = template([
      new THREE.CylinderGeometry(0.035, 0.06, 0.62, 9).translate(0, 0.31, 0),
      new THREE.ConeGeometry(0.11, 0.06, 9).translate(0, 0.03, 0),
      new THREE.CylinderGeometry(0.025, 0.05, 0.36, 6).rotateZ(0.9).translate(0.15, 0.58, 0),
      new THREE.CylinderGeometry(0.025, 0.05, 0.32, 6).rotateZ(-0.8).rotateY(1.2).translate(-0.06, 0.6, 0.12),
      new THREE.IcosahedronGeometry(0.34, 1).scale(1.2, 0.75, 1.1).translate(0, 0.86, 0),
      new THREE.IcosahedronGeometry(0.22, 0).translate(0.3, 0.74, 0.1),
      new THREE.IcosahedronGeometry(0.2, 0).translate(-0.28, 0.78, -0.1),
    ]);

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const pos = new THREE.Vector3();
    const scl = new THREE.Vector3();
    const put = (tpl, x, z, h, w = 1) => {
      pos.set(x, 0, z);
      q.setFromAxisAngle(UP, rand() * Math.PI * 2);
      scl.set(h * w * rr(0.85, 1.15), h, h * w * rr(0.85, 1.15));
      m.compose(pos, q, scl);
      if (!skip) this.place(tpl, m); // skipped trees still draw their numbers, so the rest of the forest stays put
    };
    let skip = false;

    for (let x = -230; x <= 230; x += 3.4) {
      for (let z = -160; z <= 160; z += 3.4) {
        const px = x + rr(-1.5, 1.5);
        const pz = z + rr(-1.5, 1.5);
        const d = this.distToPath(px, pz);
        if (d < 2.6) continue;
        const glade = this.inside(px, pz);
        // two narrow lanes on the far side where the side cameras stand, so they are never inside a tree
        if (!glade && ((d > 6.4 && d < 9.8) || (d > 21.2 && d < 26.8))) continue;
        // far side: thick at the trail edge, thinner behind (sightlines for the deep-forest camera), thick again further back.
        // glade side: open near the trail, trees further back.
        let p;
        if (!glade) p = d < 6.4 ? 0.78 : d < 21.2 ? 0.1 : d < 60 ? 0.7 : d < 100 ? 0.4 : 0.1;
        else p = d < 17 ? 0 : d < 26 ? 0.18 : d < 45 ? 0.5 : 0.25;
        if (rand() > p) continue;
        skip = this.cleared(px, pz, 5.5); // the lane the chase runs down stays open
        const r = rand();
        if (r < 0.46) put(pick(pines), px, pz, rr(8, 16));
        else if (r < 0.72) put(pick(oaks), px, pz, rr(6, 10));
        else if (r < 0.9) put(birch, px, pz, rr(7, 12));
        else put(snag, px, pz, rr(5, 9));
        skip = false;
      }
    }

    // giants along the far edge of the forest
    const f = this.frame(0);
    for (let s = 6; s < this.L; s += rr(14, 26)) {
      this.frame(s, f);
      const p = this.at(-rr(4, 8), f);
      skip = this.cleared(p.x, p.z, 8);
      put(giant, p.x, p.z, rr(10, 13));
      skip = false;
    }

    // walls of thick forest along the lane, from their own random numbers so nothing else moves
    if (this.clearXZ.length) {
      const r2 = rng(4242);
      const q2 = new THREE.Quaternion();
      const sets = [pines, pines, oaks, [birch]];
      for (let x = -230; x <= 230; x += 2.6) {
        for (let z = -160; z <= 160; z += 2.6) {
          const px = x + (r2() - 0.5) * 2, pz = z + (r2() - 0.5) * 2;
          const u = r2(), kind = r2(), h = 0.6 + r2() * 0.4, rot = r2();
          if (u > 0.55 || this.inside(px, pz) || this.cleared(px, pz, 5.5) || !this.cleared(px, pz, 11)) continue;
          if (this.distToPath(px, pz) < 6.4) continue;
          const set = sets[Math.floor(kind * sets.length)];
          const tpl = set[Math.floor(r2() * set.length)];
          const ht = set === oaks ? 6 + 4 * h : 8 + 8 * h;
          pos.set(px, 0, pz);
          q2.setFromAxisAngle(UP, rot * Math.PI * 2);
          scl.set(ht, ht, ht);
          m.compose(pos, q2, scl);
          this.place(tpl, m);
        }
      }
    }
  }

  buildUndergrowth() {
    const bush = template([
      new THREE.IcosahedronGeometry(0.5, 0).scale(1.2, 0.7, 1).translate(0, 0.3, 0),
      new THREE.IcosahedronGeometry(0.36, 0).translate(0.45, 0.22, 0.1),
      new THREE.IcosahedronGeometry(0.3, 0).translate(-0.4, 0.2, -0.15),
    ]);
    const rock = template([new THREE.IcosahedronGeometry(1, 0).scale(1, 0.55, 0.8)]);
    const log = template([
      new THREE.CylinderGeometry(0.28, 0.32, 5, 9).rotateZ(Math.PI / 2).translate(0, 0.28, 0),
      new THREE.CylinderGeometry(0.06, 0.08, 0.9, 5).rotateZ(0.5).translate(1.2, 0.55, 0.1),
    ]);
    const stump = template([
      new THREE.CylinderGeometry(0.32, 0.42, 0.55, 9).translate(0, 0.27, 0),
      new THREE.ConeGeometry(0.62, 0.14, 9).translate(0, 0.07, 0),
    ]);
    const mushroom = template([
      new THREE.CylinderGeometry(0.025, 0.03, 0.14, 5).translate(0, 0.07, 0),
      new THREE.ConeGeometry(0.09, 0.07, 8).translate(0, 0.17, 0),
    ]);

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const scl = new THREE.Vector3();
    const f = this.frame(0);
    const drop = (tpl, s, off, size, tilt = 0.15) => {
      this.frame(s, f);
      const p = this.at(off, f);
      q.setFromEuler(new THREE.Euler(rr(-tilt, tilt), rand() * 6.28, rr(-tilt, tilt)));
      if (this.cleared(p.x, p.z, 2.5)) return;
      // Solid shrub faces read as bare black holes in the grass. Keep their
      // branch outline and let the grass show through the undergrowth.
      if (tpl === rock) {
        size *= 0.6;
        p.y = -size * 0.22;
      }
      scl.set(size, size, size);
      m.compose(p, q, scl);
      if (tpl === bush) this.edges.push(tpl.edges.clone().applyMatrix4(m));
      else this.place(tpl, m);
    };
    const side = () => (rand() < 0.55 ? -1 : 1);
    const far = () => -1; // tall clutter stays on the far side, out of the camera's way

    for (let i = 0; i < 420; i++) drop(bush, rand() * this.L, far() * rr(2.6, 14), rr(0.6, 1.4), 0.15);
    for (let i = 0; i < 220; i++) drop(rock, rand() * this.L, far() * rr(2.2, 16), rr(0.25, 1.1), 0.3);
    for (let i = 0; i < 160; i++) drop(rock, rand() * this.L, rr(2, 18), rr(0.15, 0.4), 0.3);
    for (let i = 0; i < 70; i++) drop(log, rand() * this.L, far() * rr(3.2, 12), rr(0.8, 1.2), 0.05);
    for (let i = 0; i < 90; i++) drop(stump, rand() * this.L, far() * rr(2.6, 12), rr(0.7, 1.2), 0.05);
    for (let i = 0; i < 500; i++) drop(mushroom, rand() * this.L, side() * rr(1.2, 7), rr(0.7, 1.6), 0.2);
    // ferns: fans of arching fronds, thickest at the trail edges
    const L = this.lines;
    for (let i = 0; i < 1600; i++) {
      this.frame(rand() * this.L, f);
      const c = this.at(side() * (1.4 + Math.pow(rand(), 1.5) * 12), f);
      const size = rr(0.45, 1.1);
      const fronds = 5 + Math.floor(rand() * 4);
      for (let k = 0; k < fronds; k++) {
        const a = (k / fronds) * Math.PI * 2 + rr(-0.3, 0.3);
        const dx = Math.cos(a), dz = Math.sin(a);
        let px = c.x, py = 0, pz = c.z;
        for (let j = 1; j <= 4; j++) {
          const t = j / 4;
          const nx = c.x + dx * size * t, nz = c.z + dz * size * t;
          const ny = Math.sin(t * Math.PI * 0.85) * size * 0.55;
          L.push(px, py, pz, nx, ny, nz);
          const lx = -dz * size * 0.12 * (1 - t), lz = dx * size * 0.12 * (1 - t);
          L.push(nx, ny, nz, nx + lx, ny - 0.04, nz + lz, nx, ny, nz, nx - lx, ny - 0.04, nz - lz);
          px = nx; py = ny; pz = nz;
        }
      }
    }
    // grass tufts
    const D = this.dimLines;
    for (let i = 0; i < 9000; i++) {
      this.frame(rand() * this.L, f);
      const c = this.at(side() * (1 + Math.pow(rand(), 1.6) * 20), f);
      const h = rr(0.2, 0.55);
      for (let b = 0; b < 3; b++) {
        const a = rand() * Math.PI * 2;
        const lean = rr(0.05, 0.2);
        D.push(c.x, 0, c.z, c.x + Math.cos(a) * lean, h * rr(0.7, 1), c.z + Math.sin(a) * lean);
      }
    }
  }

  // A carpet of grass over the whole forest floor: instanced blades bent by the wind,
  // shorter on the trail itself, lit warm where the leopard walks.
  buildGrass() {
    const blade = new THREE.BufferGeometry();
    const w = [0.55, 0.62, 0.22];
    const v = [];
    for (let i = 0; i < 3; i++) v.push(-w[i] * 0.5, i / 3, 0, w[i] * 0.5, i / 3, 0);
    v.push(0, 1, 0);
    blade.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    blade.setIndex([0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4, 4, 5, 6]);

    const compact = typeof window !== 'undefined' && window.matchMedia('(max-width: 760px)').matches;
    const FLOOR_BLADES = compact ? 400000 : 1200000;
    const PATCH_BLADES = compact ? 400000 : 600000; // concentrate extra growth along the actual chase
    const N = FLOOR_BLADES + PATCH_BLADES;
    const iPos = new Float32Array(N * 4);
    const iSeed = new Float32Array(N);
    const iW = new Float32Array(N);
    const iGold = new Float32Array(N);
    const P = this.poly, n = P.length / 2;
    // Jitter one blade inside each stratum instead of scattering independently.
    // This prevents random bare pockets. Offset spacing widens gradually away
    // from the chase, avoiding visible borders between density bands.
    const alongSteps = Math.ceil(this.L / (compact ? 0.5 : 0.32));
    const acrossSteps = Math.ceil(FLOOR_BLADES / alongSteps);
    const floorRand = rng(7129);
    for (let i = 0; i < FLOOR_BLADES; i++) {
      const row = i % alongSteps, column = Math.floor(i / alongSteps);
      const sample = ((row + 0.15 + floorRand() * 0.7) / alongSteps) * n;
      const k = Math.floor(sample) % n, k2 = (k + 1) % n;
      const t = sample - Math.floor(sample);
      const q = ((column + 0.15 + floorRand() * 0.7) / acrossSteps) * 2 - 1;
      const off = 8 * q + 67 * q * q * q;
      const x0 = P[k * 2] + (P[k2 * 2] - P[k * 2]) * t;
      const z0 = P[k * 2 + 1] + (P[k2 * 2 + 1] - P[k * 2 + 1]) * t;
      let tx = P[k2 * 2] - P[k * 2], tz = P[k2 * 2 + 1] - P[k * 2 + 1];
      const length = Math.hypot(tx, tz) || 1;
      tx /= length; tz /= length;
      const d = Math.abs(off);
      const trail = 0.65 + 0.35 * THREE.MathUtils.smoothstep(d, 0, 2);
      iPos[i * 4] = x0 - tz * off;
      iPos[i * 4 + 1] = z0 + tx * off;
      // A low continuous layer supports the taller blades without isolated tufts.
      const height = floorRand();
      iPos[i * 4 + 2] = (height < 0.35 ? 0.16 + height * 0.4 : 0.3 + (height - 0.35) * 0.5) * trail;
      iGold[i] = 0.18;
      iPos[i * 4 + 3] = floorRand() * Math.PI;
      iSeed[i] = floorRand();
      iW[i] = 1.15 + 0.45 * Math.min(1, d / 30);
    }
    // The deep-forest run leaves the main trail. Populate its own lane directly,
    // rather than spreading all extra blades across the surrounding forest.
    const mainLane = [];
    const frame = this.frame(0);
    for (let s = 0; s <= 180; s += 1) {
      this.frame(s, frame);
      mainLane.push(frame.pos.x, frame.pos.z);
    }
    const patchRand = rng(8821);
    for (let i = FLOOR_BLADES; i < N; i++) {
      const lane = this.clearXZ.length > 3 && i < FLOOR_BLADES + PATCH_BLADES * 0.65 ? this.clearXZ : mainLane;
      const segment = Math.floor(patchRand() * (lane.length / 2 - 1)) * 2;
      const t = patchRand();
      const dx = lane[segment + 2] - lane[segment], dz = lane[segment + 3] - lane[segment + 1];
      const length = Math.hypot(dx, dz) || 1;
      const off = (patchRand() + patchRand() - 1) * 8;
      iPos[i * 4] = lane[segment] + dx * t - dz / length * off;
      iPos[i * 4 + 1] = lane[segment + 1] + dz * t + dx / length * off;
      // Shorter growth under the paws, lush clumps along either edge.
      iPos[i * 4 + 2] = (0.22 + patchRand() * 0.36) * (0.7 + 0.3 * THREE.MathUtils.smoothstep(Math.abs(off), 0.5, 2.5));
      iPos[i * 4 + 3] = patchRand() * Math.PI;
      iSeed[i] = patchRand();
      iGold[i] = 0.18;
      iW[i] = 1.1 + patchRand() * 0.5;
    }
    this.grassMat = new THREE.ShaderMaterial({
      uniforms: {
        uCarpet: { value: 0 },
        uTime: { value: 0 },
        uLeo: { value: new THREE.Vector3(0, 0, 0) },
        fogColor: { value: this.scene.fog ? this.scene.fog.color : new THREE.Color(0) },
        fogNear: { value: this.scene.fog ? this.scene.fog.near : 20 },
        fogFar: { value: this.scene.fog ? this.scene.fog.far : 100 },
      },
      vertexShader: /* glsl */ `
        attribute vec4 iPos;
        attribute float iSeed;
        attribute float iW;
        attribute float iGold;
        uniform float uTime, uCarpet;
        uniform vec3 uLeo;
        varying float vT, vSeed, vDepth, vLeo, vGold;
        void main() {
          float t = position.y, h = iPos.z;
          float c = cos(iPos.w), s = sin(iPos.w);
          float wid = (0.045 + 0.025 * fract(iSeed * 5.3)) * iW;
          vec3 p = vec3(position.x * wid * c, t * h, position.x * wid * s);
          // each blade arcs over a little, and the wind rolls across the floor in gusts
          float arc = (0.15 + 0.4 * fract(iSeed * 7.13)) * t * t * h;
          float gust = sin(uTime * 1.3 + iPos.x * 0.32 + iPos.y * 0.21) * 0.6 + sin(uTime * 2.7 + iPos.x * 1.1 + iSeed * 6.0) * 0.4;
          p.xz += vec2(-s, c) * arc + vec2(0.8, 0.5) * gust * 0.09 * t * t * h;
          vec2 root = iPos.xy;
          if (uCarpet > 0.5) {
            // Wrap only at the outer edge; blades inside remain fixed in world space.
            root = mod(root - uLeo.xz + vec2(22.0), vec2(44.0)) + uLeo.xz - vec2(22.0);
            vec2 edge = abs(root - uLeo.xz);
            p *= 1.0 - smoothstep(19.0, 22.0, max(edge.x, edge.y));
          }
          p.xz += root;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          vDepth = -mv.z;
          vT = t;
          vSeed = iSeed;
          vGold = iGold;
          vec2 dl = root - uLeo.xz;
          vLeo = exp(-dot(dl, dl) / 7.0);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 fogColor;
        uniform float fogNear, fogFar;
        varying float vT, vSeed, vDepth, vLeo, vGold;
        void main() {
          // the site's palette: charcoal blades with silver-grey tips, some catching the gold
          vec3 base = vec3(0.017, 0.018, 0.017);
          float r = fract(vSeed * 13.7);
          vec3 tip = r > vGold ? vec3(0.075, 0.072, 0.068) : vec3(0.2, 0.11, 0.035);
          vec3 col = mix(base, tip, pow(vT, 1.3)) * (0.7 + 0.6 * fract(vSeed * 3.1));
          // Fine silver tips with occasional soft glints; most of each blade stays charcoal.
          float glow = smoothstep(0.72, 1.0, vT);
          float glint = smoothstep(0.91, 0.99, fract(vSeed * 9.7));
          col += vec3(0.82, 0.83, 0.8) * glow * (0.16 + 0.95 * glint);
          col += vec3(1.0, 0.62, 0.28) * vLeo * (0.035 + 0.35 * vT * vT);
          float f = smoothstep(fogNear, fogFar, vDepth);
          gl_FragColor = vec4(mix(col, fogColor, f), 1.0);
        }`,
      side: THREE.DoubleSide,
    });
    // Each patch has real bounds, so Three.js skips grass outside the camera.
    // The shader places blades in world space; bounds from the tiny source blade
    // would be incorrect, hence the explicit boxes for these spatial patches.
    const CELL = 12;
    const cells = new Map();
    const keyFor = (i) => `${Math.floor(iPos[i * 4] / CELL)},${Math.floor(iPos[i * 4 + 1] / CELL)}`;
    for (let i = 0; i < N; i++) {
      const key = keyFor(i);
      let cell = cells.get(key);
      if (!cell) {
        const [x, z] = key.split(',').map(Number);
        cells.set(key, cell = { x, z, count: 0, cursor: 0 });
      }
      cell.count++;
    }
    this.grassChunks = [];
    for (const cell of cells.values()) {
      const patch = new THREE.InstancedBufferGeometry();
      patch.index = blade.index;
      patch.setAttribute('position', blade.getAttribute('position'));
      for (const [name, size] of [['iPos', 4], ['iSeed', 1], ['iW', 1], ['iGold', 1]]) {
        patch.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(cell.count * size), size));
      }
      patch.instanceCount = cell.count;
      patch.boundingBox = new THREE.Box3(
        new THREE.Vector3(cell.x * CELL - 1, -0.1, cell.z * CELL - 1),
        new THREE.Vector3((cell.x + 1) * CELL + 1, 1.5, (cell.z + 1) * CELL + 1),
      );
      patch.boundingSphere = patch.boundingBox.getBoundingSphere(new THREE.Sphere());
      const mesh = new THREE.Mesh(patch, this.grassMat);
      this.grassChunks.push(mesh);
      this.scene.add(mesh);
      cell.geometry = patch;
    }
    for (let i = 0; i < N; i++) {
      const cell = cells.get(keyFor(i)), a = cell.geometry.attributes;
      const to = cell.cursor++;
      a.iPos.array.set(iPos.subarray(i * 4, i * 4 + 4), to * 4);
      a.iSeed.array[to] = iSeed[i];
      a.iW.array[to] = iW[i];
      a.iGold.array[to] = iGold[i];
    }

    // A uniform short-grass understory fills gaps between the taller clumps.
    // One small instanced draw follows the hunt without rebuilding buffers.
    const grid = compact ? 192 : 240;
    const carpet = new THREE.InstancedBufferGeometry();
    carpet.index = blade.index;
    carpet.setAttribute('position', blade.getAttribute('position'));
    const roots = new Float32Array(grid * grid * 4);
    const seeds = new Float32Array(grid * grid);
    const widths = new Float32Array(grid * grid);
    const gold = new Float32Array(grid * grid);
    const carpetRand = rng(8215);
    for (let i = 0; i < grid * grid; i++) {
      roots[i * 4] = ((i % grid) + 0.25 + carpetRand() * 0.5) / grid * 44 - 22;
      roots[i * 4 + 1] = (Math.floor(i / grid) + 0.25 + carpetRand() * 0.5) / grid * 44 - 22;
      roots[i * 4 + 2] = 0.18 + carpetRand() * 0.14;
      roots[i * 4 + 3] = carpetRand() * Math.PI;
      seeds[i] = carpetRand();
      widths[i] = 1.6 + carpetRand() * 0.4;
      gold[i] = 0.08;
    }
    carpet.setAttribute('iPos', new THREE.InstancedBufferAttribute(roots, 4));
    carpet.setAttribute('iSeed', new THREE.InstancedBufferAttribute(seeds, 1));
    carpet.setAttribute('iW', new THREE.InstancedBufferAttribute(widths, 1));
    carpet.setAttribute('iGold', new THREE.InstancedBufferAttribute(gold, 1));
    carpet.instanceCount = grid * grid;
    this.carpetMat = this.grassMat.clone();
    this.carpetMat.uniforms.uCarpet.value = 1;
    const carpetMesh = new THREE.Mesh(carpet, this.carpetMat);
    carpetMesh.frustumCulled = false; // shader wraps this local patch around the animals
    this.scene.add(carpetMesh);
  }

  // Snow falling over the mountain pass, only where the leopard is in it.
  buildSnow() {
    const N = 9000;
    const p = new Float32Array(N * 3), sd = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      p[i * 3] = rand() * 40;
      p[i * 3 + 1] = rand() * 16;
      p[i * 3 + 2] = rand() * 40;
      sd[i] = rand();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setAttribute('seed', new THREE.BufferAttribute(sd, 1));
    this.snowMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uAmt: { value: 1 }, uScale: { value: 800 } },
      vertexShader: /* glsl */ `
        attribute float seed;
        uniform float uTime, uScale;
        uniform vec3 uCam;
        varying float vA;
        void main() {
          vec3 box = vec3(40.0, 16.0, 40.0);
          vec3 q = position + vec3(sin(uTime * 0.5 + seed * 20.0) * 0.6 + uTime * 0.4, -uTime * (0.7 + seed * 0.6), cos(uTime * 0.4 + seed * 13.0) * 0.6);
          q = mod(q - uCam + box * 0.5, box) + uCam - box * 0.5;
          q.y = mod(position.y - uTime * (0.7 + seed * 0.6), 16.0);
          vec4 mv = modelViewMatrix * vec4(q, 1.0);
          gl_Position = projectionMatrix * mv;
          vA = (1.0 - smoothstep(6.0, 42.0, -mv.z)) * smoothstep(1.5, 4.0, -mv.z); // (no giant blurry flakes against the lens) // (smoothstep needs edge0 < edge1, or it returns garbage)
          gl_PointSize = min(9.0, (0.045 + seed * 0.035) * uScale / max(0.5, -mv.z));
        }`,
      fragmentShader: /* glsl */ `
        uniform float uAmt;
        varying float vA;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          if (d > 0.5) discard;
          // A small luminous centre and a faint soft halo, with no extra particles.
          float core = 1.0 - smoothstep(0.06, 0.28, d);
          float halo = (1.0 - smoothstep(0.18, 0.5, d)) * 0.14;
          float a = (core * 0.76 + halo) * vA * uAmt;
          gl_FragColor = vec4(vec3(1.08, 1.12, 1.18) * a, a);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const pts = new THREE.Points(g, this.snowMat);
    pts.frustumCulled = false;
    this.scene.add(pts);
  }

  // per-frame: falling snow
  update(time, camPos, leoPos, leoS, scale) {
    this.carpetMat.uniforms.uTime.value = time;
    this.carpetMat.uniforms.uLeo.value.copy(leoPos);
    for (const mesh of this.grassChunks) {
      const bounds = mesh.geometry.boundingSphere;
      mesh.visible = bounds.center.distanceToSquared(camPos) < (95 + bounds.radius) ** 2;
    }
    const su = this.snowMat.uniforms;
    su.uTime.value = time;
    su.uCam.value.copy(camPos);
    su.uScale.value = scale;
    su.uAmt.value = 1;
  }

  // soft shafts of light slanting through the canopy
  buildShafts() {
    const mat = new THREE.ShaderMaterial({
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          float edge = smoothstep(0.0, 0.5, vUv.x) * (1.0 - smoothstep(0.5, 1.0, vUv.x));
          float fade = smoothstep(0.0, 0.35, vUv.y) * (1.0 - smoothstep(0.6, 1.0, vUv.y));
          float a = edge * fade * 0.07;
          gl_FragColor = vec4(vec3(1.0, 0.86, 0.62) * a, a);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const geo = new THREE.PlaneGeometry(3.2, 22).translate(0, 11, 0);
    const f = this.frame(0);
    for (let s = 10; s < this.L; s += rr(18, 34)) {
      this.frame(s, f);
      const p = this.at(rr(-6, 4), f);
      for (let k = 0; k < 2; k++) {
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(p.x, 0, p.z);
        mesh.rotation.set(0, Math.atan2(f.tan.x, f.tan.z) + (k * Math.PI) / 2, 0);
        mesh.rotateX(0.32);
        mesh.scale.set(rr(0.6, 1.3), 1, 1);
        this.scene.add(mesh);
      }
    }
  }
}

function makePath() {
  const pts = [];
  const n = 18;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const r = 1 + 0.12 * Math.sin(a * 3 + 1) + 0.07 * Math.cos(a * 5);
    pts.push(new THREE.Vector3(Math.cos(a) * 125 * r, 0, Math.sin(a) * 82 * r));
  }
  const c = new THREE.CatmullRomCurve3(pts, true, 'centripetal');
  c.arcLengthDivisions = 3000;
  return c;
}
