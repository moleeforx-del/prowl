import * as THREE from 'three';
import { lionMaterial } from './lion.js';

/* ------------------------------------------------------------------
   The prey: the rigged stag from deer.max (mesh, antlers, skin weights, skeleton),
   drawn in light like the leopard. The skeleton is posed procedurally:
   grazing, alert, a rotary gallop (legs fold and reach, spine flexes, the white tail flags up),
   and the knock-down when the leopard lands on it.
   Model space is centimetres, +z forward, +y up, +x left. Output space: +x forward, scale S.
------------------------------------------------------------------- */
const S = 0.021;
const COUNT = typeof window !== 'undefined' && window.matchMedia('(max-width: 760px)').matches ? 10000 : 22000;
const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const TAU = Math.PI * 2;
const ease = (t) => t * t * (3 - 2 * t);
const clamp01 = (t) => Math.min(1, Math.max(0, t));
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// a red deer's coat in light: warm russet back, paler flanks, cream belly, throat and rump, pale antlers
const COAT = [1, 0.44, 0.26];
const BACK = [0.9, 0.34, 0.2];
const PALE = [1, 0.86, 0.72];
const DARK = [0.55, 0.22, 0.14];
const HORN = [1, 0.84, 0.62];

let shared = null; // the parsed model, shared by every deer

function build(d) {
  const nj = d.names.length;
  const J = (name) => d.names.indexOf(name);
  const invBind = d.pm.map((m) => new THREE.Matrix4().fromArray(m));
  const bindWorld = invBind.map((m) => m.clone().invert());
  const local = bindWorld.map((w, j) => (d.parent[j] < 0 ? w.clone() : bindWorld[d.parent[j]].clone().invert().multiply(w)));
  const depth = (j) => (d.parent[j] < 0 ? 0 : 1 + depth(d.parent[j]));
  const order = [...Array(nj).keys()].sort((a, b) => depth(a) - depth(b));

  const bpos = Float32Array.from(d.pos);
  const nv = bpos.length / 3;
  const tris = d.tris;
  const sI = Uint16Array.from(d.skinI);
  const sW = Float32Array.from(d.skinW);
  const mainVerts = d.mainVerts;

  // normals and triangle areas
  const bnor = new Float32Array(nv * 3);
  const area = new Float32Array(tris.length / 3);
  const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
  for (let t = 0; t < tris.length; t += 3) {
    const [i, j, k] = [tris[t], tris[t + 1], tris[t + 2]];
    va.fromArray(bpos, i * 3);
    vb.fromArray(bpos, j * 3).sub(va);
    vc.fromArray(bpos, k * 3).sub(va);
    const n = vb.clone().cross(vc);
    area[t / 3] = n.length() / 2;
    for (const v of [i, j, k]) {
      bnor[v * 3] += n.x;
      bnor[v * 3 + 1] += n.y;
      bnor[v * 3 + 2] += n.z;
    }
  }
  for (let v = 0; v < nv; v++) va.fromArray(bnor, v * 3).normalize().toArray(bnor, v * 3);

  // particles: area-weighted samples on the surface
  const cum = new Float32Array(area.length);
  let acc = 0;
  for (let i = 0; i < area.length; i++) cum[i] = acc += area[i];
  const pi = new Uint32Array(COUNT * 3), pb = new Float32Array(COUNT * 3);
  const col = new Float32Array(COUNT * 3), size = new Float32Array(COUNT), seed = new Float32Array(COUNT);
  const p3 = new THREE.Vector3(), n3 = new THREE.Vector3();
  for (let p = 0; p < COUNT; p++) {
    const r = Math.random() * acc;
    let lo = 0, hi = cum.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] < r) lo = mid + 1;
      else hi = mid;
    }
    let u = Math.random(), v = Math.random();
    if (u + v > 1) { u = 1 - u; v = 1 - v; }
    const w = [1 - u - v, u, v];
    const ids = [tris[lo * 3], tris[lo * 3 + 1], tris[lo * 3 + 2]];
    pi.set(ids, p * 3);
    pb.set(w, p * 3);
    p3.set(0, 0, 0);
    n3.set(0, 0, 0);
    ids.forEach((id, k) => {
      p3.x += bpos[id * 3] * w[k]; p3.y += bpos[id * 3 + 1] * w[k]; p3.z += bpos[id * 3 + 2] * w[k];
      n3.x += bnor[id * 3] * w[k]; n3.y += bnor[id * 3 + 1] * w[k]; n3.z += bnor[id * 3 + 2] * w[k];
    });
    n3.normalize();
    seed[p] = Math.random();
    let c, k = 0.9 + Math.random() * 0.15;
    if (ids[0] >= mainVerts) { c = HORN; k *= 0.85; }
    else {
      c = mix(COAT, BACK, clamp01((n3.y - 0.3) / 0.6)); // darker saddle along the back
      const belly = clamp01((-n3.y - 0.25) / 0.5);
      const throat = p3.z > 84 && p3.y > 62 && p3.y < 92 && n3.z > -0.1 && n3.y < 0.2 ? 0.75 : 0;
      const rump = p3.z < -38 && p3.y > 62 && n3.z < -0.35 ? 0.9 : 0; // the white rump patch around the tail
      c = mix(c, PALE, Math.max(belly, throat, rump));
      if (p3.y < 30 && p3.z > -60) c = mix(c, DARK, 0.35); // darker lower legs
      if (p3.z > 113) c = mix(c, DARK, 0.6); // dark muzzle
    }
    if (Math.random() < 0.01) { c = [1, 0.8, 0.6]; k = 1.1; }
    col.set([c[0] * k, c[1] * k, c[2] * k], p * 3);
    size[p] = 0.035 + Math.random() * 0.009;
  }

  return { d, nj, J, invBind, local, order, bpos, bnor, nv, sI, sW, pi, pb, col, size, seed };
}

export class Deer {
  static async load(url) {
    const res = await fetch(url);
    shared = build(await res.json());
  }
  static get ready() {
    return !!shared;
  }

  constructor() {
    const m = shared;
    this.m = m;
    const J = m.J;
    this.world = Array.from({ length: m.nj }, () => new THREE.Matrix4());
    this.skinM = new Float32Array(m.nj * 16);
    this.vpos = new Float32Array(m.nv * 3);
    this.vnor = new Float32Array(m.nv * 3);

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(COUNT * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(COUNT * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(m.col, 3));
    g.setAttribute('size', new THREE.BufferAttribute(m.size, 1));
    g.setAttribute('seed', new THREE.BufferAttribute(m.seed, 1));
    this.geometry = g;
    this.material = lionMaterial();
    const u = this.material.uniforms;
    u.uGain.value = 0.6;
    u.uRim.value = 0.3;
    u.uCull.value = 1;
    u.uTwinkle.value = 0.06;
    this.gain = 0.6;
    this.points = new THREE.Points(g, this.material);
    this.points.frustumCulled = false;

    // bones
    this.root = J('Root');
    this.spine = [J('Spine1'), J('Spine2'), J('Chest')];
    this.neck = [J('Neck1'), J('Neck2'), J('Neck3')];
    this.head = J('Head');
    this.jaw = J('Jaw');
    this.ears = [J('EarL1'), J('EarR1')];
    this.tail = [J('Tail1'), J('Tail2'), J('Tail3'), J('Tail4')];
    this.tailAxis = new THREE.Vector3();
    const leg = (pre, front, ph) => ({
      front, ph,
      bones: front
        ? [J(pre + 'Collarbone'), J(pre + '1'), J(pre + '2'), J(pre + '3'), J(pre + 'Ankle')]
        : [J(pre + '1'), J(pre + '2'), J(pre + '3'), J(pre + 'Ankle')],
      hoof: J(pre + 'Digit11'),
    });
    // a rotary gallop: hinds strike just apart, then the fronts
    this.legs = [leg('LegBL', false, 0), leg('LegBR', false, 0.1), leg('LegFR', true, 0.46), leg('LegFL', true, 0.58)];
    this.turns = new Map(); // bone -> [[axis, angle], ...] for this frame

    this.cycle = Math.random();
    this.run = 0;
    this.alertS = 0;
    this.graze = 1;
    this.lift = 0;
    this.nib = Math.random() * 10;
    this.tmpM = new THREE.Matrix4();
    this.tmpV = new THREE.Vector3();
  }

  add(j, axis, angle) {
    if (!angle || j < 0) return;
    let t = this.turns.get(j);
    if (!t) this.turns.set(j, (t = []));
    t.push([axis, angle]);
  }
  turn(j, axis, angle) {
    const w = this.world[j];
    const p = this.tmpV.setFromMatrixPosition(w);
    const px = p.x, py = p.y, pz = p.z;
    w.setPosition(0, 0, 0);
    w.premultiply(this.tmpM.makeRotationAxis(axis, angle));
    w.setPosition(px, py, pz);
  }

  /**
   * ds: metres it moved this frame; st: { alert 0..1, down 0..1 (knocked over), look -1..1 }
   */
  update(ds, dt, time, st) {
    const speed = dt > 0 ? Math.abs(ds) / dt : 0;
    this.run += ((speed > 0.4 ? 1 : 0) - this.run) * Math.min(1, dt * 6);
    this.alertS += ((st.alert || 0) - this.alertS) * Math.min(1, dt * 4);
    this.graze += ((this.alertS > 0.1 || this.run > 0.1 ? 0 : 1) - this.graze) * Math.min(1, dt * 3);
    const dn = ease(clamp01(st.down || 0));
    const kick = clamp01(st.kick || 0); // pinned and struggling
    const r = this.run * (1 - dn), al = Math.max(this.alertS, this.run), g = this.graze * (1 - dn);
    // gallop: about 2.3 strides a second; past that the bounds get longer, not quicker
    const stride = Math.max(2.4, speed / 2.3);
    this.cycle += Math.abs(ds) / stride;
    const c = this.cycle % 1;
    this.turns.clear();

    // ---- legs
    for (const L of this.legs) {
      const phi = (c + L.ph) % 1, duty = 0.34;
      let sweep, fold = 0;
      if (phi < duty) sweep = -1 + 2 * (phi / duty); // planted: reaches forward, pushes back
      else {
        const u = (phi - duty) / (1 - duty);
        sweep = 1 - 2 * ease(u);
        fold = Math.sin(Math.PI * Math.pow(u, 0.8));
      }
      const b = L.bones;
      // legs thrash while it is pinned
      const th = Math.sin(time * (L.front ? 10 : 8.5) + L.ph * 13) * kick;
      if (L.front) this.add(b[1], X, 0.45 * th);
      else this.add(b[0], X, 0.55 * th);
      if (L.front) {
        this.add(b[0], X, 0.2 * sweep * r);
        this.add(b[1], X, 0.5 * sweep * r - 0.05 * g);
        this.add(b[2], X, -0.55 * fold * r - 0.5 * dn);
        this.add(b[3], X, 1.6 * fold * r + 1.2 * dn);
        this.add(b[4], X, 0.6 * fold * r + 0.4 * dn);
      } else {
        this.add(b[0], X, 0.55 * sweep * r);
        this.add(b[1], X, -0.55 * fold * r - 0.7 * dn);
        this.add(b[2], X, 0.95 * fold * r + 1.3 * dn);
        this.add(b[3], X, -0.4 * fold * r - 0.3 * dn);
      }
    }

    // ---- body: rocks nose-up as the hinds land, nose-down as the fronts take over; the spine coils and stretches
    const pitch = 0.11 * Math.sin(TAU * (c - 0.08)) * r;
    const flex = 0.1 * Math.cos(TAU * (c + 0.1)) * r;
    this.add(this.root, X, -pitch);
    this.add(this.spine[0], X, flex * 0.6);
    this.add(this.spine[1], X, -flex);
    this.add(this.spine[2], X, flex * 0.4 + 0.04 * g);

    // ---- neck and head: down in the grass, up and still when alarmed, stretched forward in flight
    this.nib += dt * g;
    const nod = Math.sin(this.nib * 4) * 0.05 * g;
    const watch = this.alertS * (1 - r) * (1 - dn);
    this.add(this.neck[0], X, 1.0 * g - 0.28 * watch + 0.08 * r + pitch * 0.8 + 0.5 * dn);
    this.add(this.neck[1], X, 0.32 * g + 0.05 * r + 0.25 * dn);
    // tries to lift its head and twist free
    this.add(this.neck[0], X, -0.55 * kick * Math.max(0, Math.sin(time * 2.6)));
    this.add(this.neck[0], Z, 0.25 * kick * Math.sin(time * 4.1));
    this.add(this.neck[2], X, 0.22 * g);
    this.add(this.head, X, 0.3 * g + nod - 0.05 * r + 0.15 * watch + 0.2 * dn);
    this.add(this.neck[0], Y, (st.look || 0) * 0.45 * watch);
    this.add(this.head, Y, (st.look || 0) * 0.25 * watch);
    this.add(this.jaw, X, Math.max(0, Math.sin(this.nib * 7)) * 0.1 * g);
    // ears: twitch while grazing, pricked when alert, laid back in flight
    this.ears.forEach((e, i) => {
      const twitch = Math.max(0, Math.sin(time * 1.3 + i * 2.1)) ** 24 * 0.5 * g;
      this.add(e, X, -0.25 * watch + 0.5 * r + twitch + 0.4 * dn);
    });
    // Positive rotation lifts this rig's tail out behind the rump. Rotate with the
    // fallen body's axis too, so the tail stays outside the hip as the stag rolls.
    this.tailAxis.set(Math.cos(1.45 * dn), -Math.sin(1.45 * dn), 0);
    this.tail.forEach((t, i) => {
      const flick = Math.sin(time * 3.5 + i * 0.4) * 0.045 * (1 - al) * (1 - dn);
      const lift = (i === 0 ? 1.05 : 0.12) * al * (1 - dn);
      this.add(t, this.tailAxis, lift + (i === 0 ? 0.18 : 0.025) * dn + flick);
    });

    // ---- knocked over: rolls onto its side
    this.add(this.root, Z, -1.45 * dn);

    // ---- forward kinematics
    const W = this.world, m = this.m;
    for (const j of m.order) {
      const p = m.d.parent[j];
      if (p < 0) W[j].copy(m.local[j]);
      else W[j].multiplyMatrices(W[p], m.local[j]);
      const t = this.turns.get(j);
      if (t) for (const [axis, a] of t) this.turn(j, axis, a);
    }

    // ---- keep the hooves on the ground: the lowest hoof touches down; in the air phase the body rises
    let low = Infinity;
    for (const L of this.legs) {
      const y = this.tmpV.setFromMatrixPosition(W[L.hoof]).y;
      if (y < low) low = y;
    }
    const want = (-low + 3) * (1 - dn) + 18 * dn;
    this.lift += (want - this.lift) * Math.min(1, dt * 12);
    const lift = this.tmpM.makeTranslation(0, this.lift + 5 * Math.max(0, Math.sin(TAU * (c + 0.35))) * r, 0);
    for (let j = 0; j < m.nj; j++) W[j].premultiply(lift);

    // ---- skin
    for (let j = 0; j < m.nj; j++) this.tmpM.multiplyMatrices(W[j], m.invBind[j]).toArray(this.skinM, j * 16);
    const M = this.skinM, bp = m.bpos, bn = m.bnor, vp = this.vpos, vn = this.vnor, sI = m.sI, sW = m.sW;
    for (let v = 0; v < m.nv; v++) {
      const x = bp[v * 3], y = bp[v * 3 + 1], z = bp[v * 3 + 2];
      const nx = bn[v * 3], ny = bn[v * 3 + 1], nz = bn[v * 3 + 2];
      let px = 0, py = 0, pz = 0, qx = 0, qy = 0, qz = 0;
      for (let k = 0; k < 4; k++) {
        const w = sW[v * 4 + k];
        if (w === 0) continue;
        const o = sI[v * 4 + k] * 16;
        px += w * (M[o] * x + M[o + 4] * y + M[o + 8] * z + M[o + 12]);
        py += w * (M[o + 1] * x + M[o + 5] * y + M[o + 9] * z + M[o + 13]);
        pz += w * (M[o + 2] * x + M[o + 6] * y + M[o + 10] * z + M[o + 14]);
        qx += w * (M[o] * nx + M[o + 4] * ny + M[o + 8] * nz);
        qy += w * (M[o + 1] * nx + M[o + 5] * ny + M[o + 9] * nz);
        qz += w * (M[o + 2] * nx + M[o + 6] * ny + M[o + 10] * nz);
      }
      vp[v * 3] = px; vp[v * 3 + 1] = py; vp[v * 3 + 2] = pz;
      vn[v * 3] = qx; vn[v * 3 + 1] = qy; vn[v * 3 + 2] = qz;
    }
    const pos = this.geometry.attributes.position.array;
    const nor = this.geometry.attributes.normal.array;
    const PI = m.pi, PB = m.pb;
    for (let p = 0; p < COUNT; p++) {
      const i0 = PI[p * 3] * 3, i1 = PI[p * 3 + 1] * 3, i2 = PI[p * 3 + 2] * 3;
      const a = PB[p * 3], b = PB[p * 3 + 1], cc = PB[p * 3 + 2];
      pos[p * 3] = (vp[i0 + 2] * a + vp[i1 + 2] * b + vp[i2 + 2] * cc) * S;
      pos[p * 3 + 1] = Math.max(0, vp[i0 + 1] * a + vp[i1 + 1] * b + vp[i2 + 1] * cc) * S;
      pos[p * 3 + 2] = -(vp[i0] * a + vp[i1] * b + vp[i2] * cc) * S;
      nor[p * 3] = vn[i0 + 2] * a + vn[i1 + 2] * b + vn[i2 + 2] * cc;
      nor[p * 3 + 1] = vn[i0 + 1] * a + vn[i1 + 1] * b + vn[i2 + 1] * cc;
      nor[p * 3 + 2] = -(vn[i0] * a + vn[i1] * b + vn[i2] * cc);
    }
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.normal.needsUpdate = true;
  }
}
