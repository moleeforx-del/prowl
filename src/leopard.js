import * as THREE from 'three';
import { lionMaterial } from './lion.js';

/* ------------------------------------------------------------------
   The leopard: the rigged Maya model (mesh, skin weights, skeleton)
   turned into glowing particles. The skeleton is posed procedurally:
   a gait with planted paws (two-bone IK per leg), spine flex, head
   that stays level, tail that streams and sways.
   Model space is centimetres, +z forward, +y up. Output space matches
   the old lion: +x forward, metres-ish (scale S).
------------------------------------------------------------------- */
const S = 0.024;
const COUNT = typeof window !== 'undefined' && window.matchMedia('(max-width: 760px)').matches ? 30000 : 80000;
const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);

// A real leopard's coat, drawn in light: golden-tawny back, paler flanks, white throat and belly,
// near-black rosettes (dark = few, dim particles) around slightly deeper tawny centres.
const COAT = [[1, 0.66, 0.3], [1, 0.72, 0.36], [1, 0.7, 0.34]];
const FLANK = [1, 0.82, 0.52];
const CREAM = [1, 0.95, 0.86];
const RING = [0.32, 0.17, 0.08];
const CENTRE = [0.95, 0.52, 0.2];
const SPARKS = [[1, 0.85, 0.5], [1, 0.6, 0.3]];
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const ramp = (stops, t) => {
  const f = Math.min(0.999, Math.max(0, t)) * (stops.length - 1);
  const i = Math.floor(f);
  return mix(stops[i], stops[i + 1], f - i);
};
const ease = (t) => t * t * (3 - 2 * t);
// angle of a vector in the side (z, y) plane; a world rotation of θ about +x lowers it by θ
const side = (v) => Math.atan2(v.y, v.z);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export class Leopard {
  static async load(url) {
    const res = await fetch(url);
    return new Leopard(await res.json());
  }

  constructor(d) {
    const nj = d.names.length;
    this.nj = nj;
    this.parent = d.parent;
    const J = (name) => d.names.indexOf(name);
    this.J = J;

    // ---- skeleton: bind matrices and rest locals
    this.invBind = d.pm.map((m) => new THREE.Matrix4().fromArray(m));
    this.bindWorld = this.invBind.map((m) => m.clone().invert());
    this.local = this.bindWorld.map((w, j) => {
      const p = this.parent[j];
      return p < 0 ? w.clone() : this.bindWorld[p].clone().invert().multiply(w);
    });
    const depth = (j) => (this.parent[j] < 0 ? 0 : 1 + depth(this.parent[j]));
    this.order = [...Array(nj).keys()].sort((a, b) => depth(a) - depth(b));
    this.world = Array.from({ length: nj }, () => new THREE.Matrix4());
    this.skinM = new Float32Array(nj * 16);
    this.bindPos = this.bindWorld.map((m) => new THREE.Vector3().setFromMatrixPosition(m));

    // ---- legs
    const leg = (pre, sideSign, front, walk, gallop) => {
      const R = J(pre + 'Rump' + sideSign), M = J(pre + 'Hip' + sideSign), E = J(pre + 'Knee' + sideSign);
      const A = J(pre + 'Ankle' + sideSign), T = J(pre + 'Toes' + sideSign), TE = J(pre + 'ToesEnd' + sideSign);
      const P = (j) => this.bindPos[j];
      const a = P(R).distanceTo(P(M)), b = P(M).distanceTo(P(E));
      const rm = P(M).clone().sub(P(R)), re = P(E).clone().sub(P(R));
      const bend = Math.sign(rm.z * re.y - rm.y * re.z); // which way the middle joint points
      return {
        R, M, E, A, T, TE, a, b, bend, front, walk, gallop,
        foot: P(TE).clone(), // neutral paw contact point
        footToE: P(E).clone().sub(P(TE)), // paw → hock/wrist in bind
        eDir: side(P(A).clone().sub(P(E))), // bind angle of the cannon bone
        toeDir: side(P(TE).clone().sub(P(T))), // bind angle of the paw
        tM: new THREE.Vector3(), tE: new THREE.Vector3(), eAng: 0, toeAng: 0, lift: 0,
      };
    };
    this.legs = [
      leg('back', '_R', false, 0.0, 0.0),
      leg('back', '_L', false, 0.5, 0.1),
      leg('front', '_R', true, 0.25, 0.62),
      leg('front', '_L', true, 0.75, 0.52),
    ];
    this.legAt = new Map();
    this.girdle = new Map([
      [J('ScapularAim_R'), this.legs[2]], [J('ScapularAim_L'), this.legs[3]],
      [J('Pelvis_R'), this.legs[0]], [J('Pelvis_L'), this.legs[1]],
    ].filter(([j]) => j >= 0));
    for (const L of this.legs) {
      this.legAt.set(L.R, [L, 'R']);
      this.legAt.set(L.M, [L, 'M']);
      this.legAt.set(L.E, [L, 'E']);
      this.legAt.set(L.T, [L, 'T']);
    }
    this.spine = ['Spine1_M', 'Spine2_M', 'Spine3_M', 'Chest_M'].map(J);
    this.neck = J('Neck_M');
    this.neck1 = J('Neck1_M');
    this.head = J('Head_M');
    this.jaw = J('Jaw_M');
    this.root = J('Root_M');
    this.ears = [J('Ear_L'), J('Ear_R')];
    const tailNames = ['Tail0_M', 'Tail0Part1_M', 'Tail0Part2_M', 'Tail1_M', 'Tail1Part1_M', 'Tail1Part2_M', 'Tail2_M', 'Tail2Part1_M', 'Tail2Part2_M', 'Tail3_M', 'Tail3Part1_M', 'Tail3Part2_M', 'Tail4_M', 'Tail4Part1_M', 'Tail4Part2_M', 'Tail5_M', 'Tail5Part1_M', 'Tail5Part2_M'];
    this.tail = new Map(tailNames.map((n, i) => [J(n), i / (tailNames.length - 1)]).filter(([j]) => j >= 0));

    // ---- mesh (plus two glowing eyes, rigid to the head)
    const eyes = [J('EyeIris_L'), J('EyeIris_R')].filter((j) => j >= 0);
    const EYE_PTS = 90;
    const nvMesh = d.pos.length / 3;
    const nv = nvMesh + eyes.length * EYE_PTS;
    this.nv = nv;
    const bpos = new Float32Array(nv * 3);
    bpos.set(d.pos);
    const sI = new Uint16Array(nv * 4);
    const sW = new Float32Array(nv * 4);
    sI.set(d.skinI);
    sW.set(d.skinW);
    // a few vertices carry no weights in the file: bind them to the nearest joint instead of the origin
    for (let v = 0; v < nvMesh; v++) {
      if (sW[v * 4] + sW[v * 4 + 1] + sW[v * 4 + 2] + sW[v * 4 + 3] > 0.01) continue;
      const pv = new THREE.Vector3().fromArray(d.pos, v * 3);
      let best = 0, bd = Infinity;
      this.bindPos.forEach((bp, j) => {
        const dd = bp.distanceToSquared(pv);
        if (dd < bd) { bd = dd; best = j; }
      });
      sI[v * 4] = best;
      sW[v * 4] = 1;
      sW[v * 4 + 1] = sW[v * 4 + 2] = sW[v * 4 + 3] = 0;
    }
    eyes.forEach((j, e) => {
      const c = this.bindPos[j];
      for (let k = 0; k < EYE_PTS; k++) {
        const v = nvMesh + e * EYE_PTS + k;
        const u = new THREE.Vector3().randomDirection().multiplyScalar(Math.random() * 1.1);
        bpos.set([c.x + u.x, c.y + u.y, c.z + u.z + 0.6], v * 3);
        sI[v * 4] = this.head;
        sW[v * 4] = 1;
      }
    });
    this.bpos = bpos;
    this.sI = sI;
    this.sW = sW;

    // vertex normals from the bind mesh
    const tris = d.tris;
    const area = new Float32Array(tris.length / 3);
    const normals = () => {
      const bnor = new Float32Array(nv * 3);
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
      for (let v = 0; v < nv; v++) {
        const n = va.fromArray(bnor, v * 3);
        if (v >= nvMesh) n.set(0, 0.4, 1).add(new THREE.Vector3().randomDirection().multiplyScalar(0.8));
        n.normalize().toArray(bnor, v * 3);
      }
      return bnor;
    };
    this.bulk(bpos, normals(), nvMesh);
    const bnor = normals();
    this.bnor = bnor;
    this.vpos = new Float32Array(nv * 3);
    this.vnor = new Float32Array(nv * 3);

    // ---- particles: area-weighted samples on the surface, plus the eyes
    const cum = new Float32Array(area.length);
    let acc = 0;
    for (let i = 0; i < area.length; i++) cum[i] = acc += area[i];
    const eyeCount = eyes.length * EYE_PTS;
    const n = COUNT + eyeCount;
    this.n = n;
    this.pi = new Uint32Array(n * 3);
    this.pb = new Float32Array(n * 3);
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
      this.pi.set([tris[lo * 3], tris[lo * 3 + 1], tris[lo * 3 + 2]], p * 3);
      this.pb.set([1 - u - v, u, v], p * 3);
    }
    for (let e = 0; e < eyeCount; e++) {
      const p = COUNT + e, v = nvMesh + e;
      this.pi.set([v, v, v], p * 3);
      this.pb.set([1, 0, 0], p * 3);
    }

    // ---- colours: bright coat, cream underside, clear rosettes
    // rosettes: irregular broken rings of varied size; small solid spots on the head, legs and lower flanks
    const rosettes = [];
    const spots = [];
    for (let k = 0; k < 14000; k++) {
      const p = (Math.random() * COUNT) | 0;
      const pos = this.restPoint(p);
      if (this.restNormal(p).y < -0.5) continue; // belly stays clear
      const small = pos.z > 48 || pos.y < 32 || pos.z < -46;
      if (small) {
        if (spots.length < 5000 && !spots.some((c) => c.pos.distanceToSquared(pos) < 7)) spots.push({ pos, r: (pos.z > 48 ? 0.45 : 0.7) + Math.random() * 0.6 });
        continue;
      }
      const R = 1.7 + Math.random() * 1.3;
      if (rosettes.some((c) => c.pos.distanceTo(pos) < (c.R + R) * 1.3)) continue;
      const dir = new THREE.Vector3().randomDirection().multiplyScalar(0.55);
      rosettes.push({ pos, R, dir, phase: Math.random() * 6.28, squash: 0.75 + Math.random() * 0.5 });
    }
    const col = new Float32Array(n * 3);
    const size = new Float32Array(n);
    const seed = new Float32Array(n);
    for (let p = 0; p < n; p++) {
      seed[p] = Math.random();
      if (p >= COUNT) {
        col.set([0.75, 1, 0.45], p * 3); // eyes
        size[p] = 0.024;
        continue;
      }
      const pos = this.restPoint(p);
      const nrm = this.restNormal(p);
      const belly = Math.min(1, Math.max(0, -nrm.y - 0.15) / 0.6);
      // coat hue runs along the body: gold at the head, rose at the tail
      let c = ramp(COAT, (75 - pos.z) / 170);
      c = mix(c, FLANK, Math.min(1, Math.max(0, -nrm.y * 0.5 + 0.35 - Math.abs(nrm.y) * 0.2)));
      if (pos.z > 58 && pos.y < 64) c = mix(c, CREAM, 0.55); // muzzle and chin
      c = mix(c, CREAM, belly);
      let k = 1;
      if (belly < 0.55) {
        let hit = false;
        for (const sp of spots) {
          if (sp.pos.distanceToSquared(pos) < sp.r * sp.r) { hit = true; break; }
        }
        if (hit) { c = RING; k = 0.16; }
        else {
          for (const ro of rosettes) {
            const dx = pos.x - ro.pos.x, dy = pos.y - ro.pos.y, dz = (pos.z - ro.pos.z) * ro.squash;
            const dist = Math.hypot(dx, dy, dz);
            if (dist > ro.R + 1) continue;
            // the ring breaks into 3-5 dark arcs, like a real rosette
            const arc = Math.sin(dx * ro.dir.x + dy * ro.dir.y + dz * ro.dir.z + ro.phase);
            if (Math.abs(dist - ro.R) < 0.75 && arc > -0.35) { c = RING; k = 0.16; }
            else if (dist < ro.R - 0.6) { c = mix(c, CENTRE, 0.6); k = 0.95; }
            break;
          }
        }
        // tail: rings near the tip
        if (pos.z < -80 && Math.sin(pos.z * 0.55) > 0.5 && nrm.y > -0.3) { c = RING; k = 0.16; }
      }
      if (Math.random() < 0.012) { c = SPARKS[(Math.random() * SPARKS.length) | 0]; k = 1.1; }
      const j = k * (0.95 + Math.random() * 0.1);
      col.set([c[0] * j, c[1] * j, c[2] * j], p * 3);
      size[p] = k < 0.3 ? 0.026 : 0.034 + Math.random() * 0.008;
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('size', new THREE.BufferAttribute(size, 1));
    g.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
    this.geometry = g;
    this.material = lionMaterial();
    const u = this.material.uniforms;
    u.uGain.value = 0.52;
    u.uRim.value = 0.32; // a soft fur edge, not a neon outline
    u.uCull.value = 1;
    u.uTwinkle.value = 0.08;
    this.points = new THREE.Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.matrixAutoUpdate = false;

    // gait state
    this.cycle = 0;
    this.motion = 0;
    this.gallop = 0;
    this.vel = 0;
    this.yaw = 0;
    this.bend = 0;
    this.blinkAt = 2 + Math.random() * 3;
    this.blinkOn = false;
    this.flick = [{ at: 3, t: 9 }, { at: 5.5, t: 9 }];
    this.eyeCol = col.slice(COUNT * 3);
    this.tmpM = new THREE.Matrix4();
    this.tmpM2 = new THREE.Matrix4();
    this.tmpV = new THREE.Vector3();
    this.tmpV2 = new THREE.Vector3();
  }

  // A male's build: bigger head and jowls, thick neck, heavy shoulders and forearms.
  bulk(bpos, bnor, nvMesh) {
    const J = this.J;
    const under = (j, root) => {
      for (let k = j; k >= 0; k = this.parent[k]) if (k === root) return true;
      return false;
    };
    const head = J('Head_M');
    const group = (test) => new Set([...Array(this.nj).keys()].filter(test));
    const headSet = group((j) => under(j, head));
    const neckSet = new Set(['Neck_M', 'Neck1_M', 'neckFatMid1_M', 'neckFatLo1_M'].map(J));
    const shoulderSet = new Set(['Chest_M', 'ScapularAim_R', 'ScapularAim_L', 'ScapularAim1_R', 'ScapularAim1_L', 'frontRump_R', 'frontRump_L'].map(J));
    const foreSet = new Set(['frontHip_R', 'frontHip_L', 'frontKnee_R', 'frontKnee_L'].map(J));
    const bodySet = new Set(['Spine2_M', 'Spine3_M', 'backRump_R', 'backRump_L'].map(J));
    const hp = this.bindPos[head];
    const wOf = (v, set) => {
      let w = 0;
      for (let k = 0; k < 4; k++) if (set.has(this.sI[v * 4 + k])) w += this.sW[v * 4 + k];
      return w;
    };
    for (let v = 0; v < nvMesh; v++) {
      const wh = wOf(v, headSet);
      const push = 3.2 * wOf(v, neckSet) + 2.4 * wOf(v, shoulderSet) + 1.1 * wOf(v, foreSet) + 1.2 * wOf(v, bodySet) + 1.2 * wh;
      const i = v * 3;
      // broaden the head around the skull, more sideways than up
      bpos[i] += (bpos[i] - hp.x) * 0.12 * wh;
      bpos[i + 1] += (bpos[i + 1] - hp.y) * 0.06 * wh;
      bpos[i + 2] += (bpos[i + 2] - hp.z) * 0.08 * wh;
      bpos[i] += bnor[i] * push;
      bpos[i + 1] += bnor[i + 1] * push * 0.8;
      bpos[i + 2] += bnor[i + 2] * push * 0.6;
    }
  }

  restPoint(p) {
    const v = new THREE.Vector3();
    for (let k = 0; k < 3; k++) {
      const i = this.pi[p * 3 + k], w = this.pb[p * 3 + k];
      v.x += this.bpos[i * 3] * w;
      v.y += this.bpos[i * 3 + 1] * w;
      v.z += this.bpos[i * 3 + 2] * w;
    }
    return v;
  }
  restNormal(p) {
    const v = new THREE.Vector3();
    for (let k = 0; k < 3; k++) {
      const i = this.pi[p * 3 + k], w = this.pb[p * 3 + k];
      v.x += this.bnor[i * 3] * w;
      v.y += this.bnor[i * 3 + 1] * w;
      v.z += this.bnor[i * 3 + 2] * w;
    }
    return v.normalize();
  }

  // rotate joint j's world matrix by angle about a world axis through the joint
  turn(j, axis, angle) {
    if (!angle) return;
    const w = this.world[j];
    const p = this.tmpV.setFromMatrixPosition(w);
    const R = this.tmpM.makeRotationAxis(axis, angle);
    w.setPosition(0, 0, 0);
    w.premultiply(R);
    w.setPosition(p);
  }
  // world position of a child joint c of j (using rest local)
  childPos(j, c, out) {
    return out.setFromMatrixPosition(this.tmpM2.multiplyMatrices(this.world[j], this.local[c]));
  }

  /**
   * ds: distance moved this frame in output units, look: head turn (-1..1) or null for idle glances
   * returns speed in output units per second
   */
  update(ds, dt, time, look = null, bend = 0, pounce = 0, kill = 0, shake = 0, feeding = 0) {
    // bend: turn rate (rad/s, + = turning to its left). The spine curves into the turn, the head leads,
    // the tail swings wide and the body leans in.
    this.bend += (Math.max(-3, Math.min(3, bend)) - this.bend) * Math.min(1, dt * 5);
    const bd = this.bend;
    const v = dt > 0 ? ds / dt : 0;
    this.vel += (v - this.vel) * Math.min(1, dt * 6);
    const speed = Math.abs(this.vel);
    const moving = speed > 0.25 ? 1 : 0;
    this.motion += (moving - this.motion) * Math.min(1, dt * (moving ? 6 : 2.5));
    // cats change gait outright (walk, then a bounding lope) rather than hovering half-way between the two;
    // a little hysteresis stops it flickering at the threshold
    if (speed > 4) this.gaitUp = 1;
    else if (speed < 3) this.gaitUp = 0;
    this.gallop += ((this.gaitUp || 0) - this.gallop) * Math.min(1, dt * 4);
    const m = this.motion, g = this.gallop;
    const TAU = Math.PI * 2;

    // Real cats don't move their legs faster and faster: past a natural cadence (about 1.6 steps a second
    // walking, 2.6 bounds a second galloping) the stride lengthens instead, into long leaps.
    const cadence = 1.6 + 1.0 * g;
    const stride = Math.max(1.7 + 2.4 * g, speed / cadence); // output units
    this.cycle += ds / stride;
    const leap = Math.min(1.5, stride / (1.7 + 2.4 * g)); // > 1 when the strides are stretched out
    const c = ((this.cycle % 1) + 1) % 1;
    const strideCm = stride / S;

    // body motion (cm / radians). w: walking weight, r: running weight
    const w = m * (1 - g), r = m * g;
    const breathe = Math.sin(time * 1.5) * 0.5 * (1 - m);
    // walk: a dip on each hind footfall; gallop: gather (down) then a flight phase (up)
    // pounce (0..1 through the final leap): it launches nose-up, stretches out flat in the air,
    // forepaws reaching, hind legs driving back, and comes down nose-first onto the prey
    const pz = Math.min(1, Math.max(0, pounce));
    const arc = Math.sin(Math.PI * pz); // height of the leap
    const reach = Math.pow(arc, 0.6); // limbs stretch early and stay stretched
    this.reach = reach;
    // kill (0..1): down over the prey, forepaws pinning it, jaws locked on its throat; shake: the struggle
    const kl = Math.min(1, Math.max(0, kill));
    this.kill = kl;
    // Feeding follows the hold: dip to bite, close the jaw, then lift slightly and chew.
    const eat = Math.min(1, Math.max(0, feeding)) * kl;
    const bitePhase = (time % 3.8) / 3.8;
    // Deliberate bite, closed-mouth tug, then three smaller chewing strokes.
    const poses = [
      [0, 0.055, 0], [0.14, 0.55, 1], [0.28, 0.035, 1],
      [0.43, 0.035, -0.8], [0.56, 0.27, -0.5], [0.64, 0.04, -0.5],
      [0.75, 0.23, -0.4], [0.83, 0.04, -0.4], [0.92, 0.18, -0.2], [1, 0.055, 0],
    ];
    const end = poses.findIndex((p) => p[0] > bitePhase);
    const a = poses[end - 1], b = poses[end];
    const t = ease((bitePhase - a[0]) / (b[0] - a[0]));
    const mouth = a[1] + (b[1] - a[1]) * t;
    const dip = a[2] + (b[2] - a[2]) * t;
    const pant = Math.sin(time * 5.5) * 0.8 * kl; // heaving flanks after the sprint
    const bob = ((Math.cos(TAU * c * 2) * 1.1 * w + Math.sin(TAU * (c - 0.1)) * 4.2 * r * leap + breathe) * (1 - reach) + 30 * arc) * (1 - kl)
      + (-13 + pant + Math.sin(time * 13) * 1.5 * shake) * kl;
    const pitch = (Math.sin(TAU * (c + 0.1)) * 0.07 * r * (1 - reach) + 0.3 * Math.sin(TAU * pz) * reach) * (1 - kl) - 0.1 * kl;
    const flex = (Math.sin(TAU * (c - 0.15)) * 0.22 * r * Math.min(1.3, leap) * (1 - reach) - 0.18 * reach) * (1 - kl) + 0.12 * kl; // the spine coils and stretches at a gallop
    const roll = Math.sin(TAU * c) * 0.035 * w; // weight rolls from side to side in the walk
    const sway = Math.sin(TAU * c + 0.6) * 0.045 * w; // and the spine snakes a little
    const crouch = 3.5 * w + 2.5 * r; // a low prowl
    this.pose = { w, r, pitch, roll };

    // paw targets in model space
    for (const L of this.legs) {
      const phi = (((c + L.walk + (L.gallop - L.walk) * g) % 1) + 1) % 1;
      const duty = 0.62 - 0.27 * g;
      // the paws can only reach so far: past that the body flies further between footfalls
      const A = (duty * Math.min(strideCm, (1.7 + 2.4 * g) * 1.2 / S)) / 2;
      let fz, fy, swing;
      if (phi < duty) {
        fz = A * (1 - 2 * (phi / duty));
        fy = 0;
        swing = 0;
      } else {
        const u = (phi - duty) / (1 - duty);
        fz = -A + 2 * A * ease(u);
        fy = Math.sin(Math.PI * u) * (7 + 12 * g) * Math.sqrt(leap);
        swing = Math.sin(Math.PI * u);
      }
      L.paw = this.tmpV2.set(L.foot.x, L.foot.y + fy * m, L.foot.z + fz * m).clone();
      if (reach > 0) {
        // in the leap: forepaws thrown out ahead and up, hind paws trailing out behind
        L.paw.z += ((L.front ? 42 : -40) - fz * m) * reach;
        L.paw.y += ((L.front ? 24 : 10) - fy * m) * reach;
        swing *= 1 - reach;
      }
      if (kl > 0) {
        // forepaws up on the prey's body, hind legs braced wide behind
        const k = kl;
        L.paw.z += ((L.front ? 20 : -12) - (L.paw.z - L.foot.z)) * k;
        L.paw.y += ((L.front ? 24 + Math.sin(time * 13 + L.walk * 9) * 3 * shake : 0) - (L.paw.y - L.foot.y)) * k;
        swing *= 1 - k;
      }
      L.swing = swing * m;
      L.phi = phi;
      // cats walk nearly single-track: paws land close under the midline
      L.inward = (0.4 * (1 - g) + 0.2 * g) * m;
    }

    // ---- forward kinematics with procedural controllers, parents first
    const W = this.world;
    for (const j of this.order) {
      const p = this.parent[j];
      if (p < 0) {
        W[j].copy(this.local[j]);
        this.turn(j, X, -pitch);
        this.turn(j, Z, roll + bd * 0.035);
        const pos = this.tmpV.setFromMatrixPosition(W[j]);
        W[j].setPosition(pos.x, pos.y + bob - crouch, pos.z);
        continue;
      }
      W[j].multiplyMatrices(W[p], this.local[j]);

      const si = this.spine.indexOf(j);
      if (si >= 0) {
        this.turn(j, X, (si < 2 ? 1 : -1) * flex * 0.5 + (si === 0 ? breathe * 0.004 : 0));
        this.turn(j, Y, (si < 2 ? 1 : -1) * sway - bd * 0.05);
      }
      if (j === this.neck) {
        // head low when prowling, level when running; cancel the body's roll and pitch so the head stays steady
        this.turn(j, X, pitch * 1.4 + 0.12 * r + 0.1 * w - 0.06 * (1 - m) - 0.1 * reach);
        this.turn(j, Z, -roll * 0.9);
        this.turn(j, Y, -sway - bd * 0.1);
        this.turn(j, X, eat * (0.03 + 0.05 * dip));
      }
      if (j === this.neck1) {
        const want = look == null ? Math.sin(time * 0.33) * 0.5 * (1 - m) : look;
        this.yaw += (want - this.yaw) * Math.min(1, dt * 2.5);
        this.turn(j, Y, this.yaw * 0.6 * (1 - kl));
        this.turn(j, X, 0.35 * kl + eat * (0.12 * dip - 0.06)); // lower to bite, lift to chew
      }
      if (j === this.head) {
        this.turn(j, Y, this.yaw * 0.4 * (1 - kl) - bd * 0.06 + Math.sin(time * 9) * 0.16 * shake * kl); // tugs and shakes
        this.turn(j, X, 0.3 * kl + Math.sin(time * 7) * 0.06 * shake * kl + eat * (0.13 * dip - 0.11));
        this.turn(j, Z, Math.sin(time * 5.25) * 0.025 * eat);
        // a small nod with each front footfall when walking; steady and level at a gallop
        this.turn(j, X, Math.sin(TAU * c * 2 + 0.5) * 0.035 * w + Math.sin(TAU * c * 2 + 1) * 0.02 * r - 0.08 * r);
      }
      // shoulder blades and hips roll with their leg: the blade rises as the paw pushes back
      const girdle = this.girdle.get(j);
      if (girdle) {
        const L = girdle;
        const k = L.front ? 0.16 : 0.09;
        this.turn(j, X, -Math.sin(TAU * L.phi) * k * m);
      }
      const ear = this.ears.indexOf(j);
      if (ear >= 0) {
        // now and then an ear flicks back and returns
        const F = this.flick[ear];
        if (time > F.at) { F.t = 0; F.at = time + 2.5 + Math.random() * 6; }
        F.t += dt;
        const k = F.t < 0.09 ? F.t / 0.09 : Math.max(0, 1 - (F.t - 0.09) / 0.3);
        this.turn(j, X, -k * 0.45);
        this.turn(j, Y, (ear ? 1 : -1) * k * 0.25);
      }
      if (j === this.jaw) this.turn(j, X, (0.12 * g * m + 0.4 * reach) * (1 - kl) + 0.16 * kl * (1 - eat) + mouth * eat);
      const tt = this.tail.get(j);
      if (tt !== undefined) {
        // idle: hangs and curls up at the tip; walk: low with an upturned tip; gallop: streams out as a rudder
        const tip = tt > 0.7 ? -(tt - 0.7) * 0.5 : 0;
        const lift = (0.06 - 0.03 * tt + tip * 0.4) * (1 - m) + (0.045 - 0.03 * tt + tip) * w + (0.02 - 0.012 * tt) * r;
        const wave = Math.sin(TAU * c - tt * 3) * 0.045 * m + Math.sin(time * 1.3 - tt * 3) * 0.04 * (1 - m);
        this.turn(j, X, lift + wave * 0.6);
        if (kl > 0) this.turn(j, Y, Math.sin(time * (3.2 - 2 * eat) - tt * 3.5) * (0.12 + 0.2 * tt) * kl * (1 - 0.65 * eat)); // tail lashing
        this.turn(j, Y, Math.sin(time * 0.9 - tt * 2.5) * 0.06 * (1 - m) - Math.sin(TAU * c - tt * 2) * 0.05 * w + bd * 0.022);
      }

      const hit = this.legAt.get(j);
      if (hit) this.solveLeg(hit[0], hit[1], j);
    }

    // ---- blink: the eye glow goes out for a moment every few seconds
    if (time > this.blinkAt) {
      const shut = time < this.blinkAt + 0.13;
      if (shut !== this.blinkOn) {
        this.blinkOn = shut;
        const ca = this.geometry.attributes.color;
        if (shut) ca.array.fill(0, COUNT * 3);
        else ca.array.set(this.eyeCol, COUNT * 3);
        ca.clearUpdateRanges();
        ca.addUpdateRange(COUNT * 3, this.eyeCol.length);
        ca.needsUpdate = true;
      }
      if (!shut) this.blinkAt = time + 2.5 + Math.random() * 4.5;
    }

    // ---- skin matrices
    const tmp = this.tmpM;
    for (let j = 0; j < this.nj; j++) tmp.multiplyMatrices(W[j], this.invBind[j]).toArray(this.skinM, j * 16);

    // ---- skin vertices (positions and normals)
    const M = this.skinM, bp = this.bpos, bn = this.bnor, vp = this.vpos, vn = this.vnor, sI = this.sI, sW = this.sW;
    for (let v = 0; v < this.nv; v++) {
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

    // ---- particles: barycentric points on the skinned surface, swapped to +x forward and scaled
    const pos = this.geometry.attributes.position.array;
    const nor = this.geometry.attributes.normal.array;
    const PI = this.pi, PB = this.pb;
    for (let p = 0; p < this.n; p++) {
      const i0 = PI[p * 3] * 3, i1 = PI[p * 3 + 1] * 3, i2 = PI[p * 3 + 2] * 3;
      const a = PB[p * 3], b = PB[p * 3 + 1], cc = PB[p * 3 + 2];
      const x = vp[i0] * a + vp[i1] * b + vp[i2] * cc;
      const y = vp[i0 + 1] * a + vp[i1 + 1] * b + vp[i2 + 1] * cc;
      const z = vp[i0 + 2] * a + vp[i1 + 2] * b + vp[i2 + 2] * cc;
      pos[p * 3] = z * S;
      pos[p * 3 + 1] = Math.max(0, y) * S;
      pos[p * 3 + 2] = -x * S;
      nor[p * 3] = vn[i0 + 2] * a + vn[i1 + 2] * b + vn[i2 + 2] * cc;
      nor[p * 3 + 1] = vn[i0 + 1] * a + vn[i1 + 1] * b + vn[i2 + 1] * cc;
      nor[p * 3 + 2] = -(vn[i0] * a + vn[i1] * b + vn[i2] * cc);
    }
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.normal.needsUpdate = true;
    return speed;
  }

  // Planar two-bone IK in the side plane: rump→hip→knee reaches the hock/wrist target,
  // the cannon bone and paw are then aimed so the paw lands flat.
  solveLeg(L, role, j) {
    const W = this.world;
    const P = this.tmpV.setFromMatrixPosition(W[j]).clone();
    if (role === 'R') {
      // hock/wrist target: paw target plus the bind paw→hock offset, folded a little in swing
      const fold = L.swing * (L.front ? -0.9 : 0.7);
      const off = L.footToE.clone().applyAxisAngle(X, fold);
      const T = L.paw.clone().add(off);
      T.x = P.x + (L.foot.x - this.bindPos[L.R].x);
      const dz = T.z - P.z, dy = T.y - P.y;
      const d = Math.min(L.a + L.b - 0.01, Math.max(Math.abs(L.a - L.b) + 0.01, Math.hypot(dz, dy)));
      const base = Math.atan2(dy, dz);
      const alpha = Math.acos(Math.max(-1, Math.min(1, (L.a * L.a + d * d - L.b * L.b) / (2 * L.a * d))));
      // pick the elbow/knee direction that bends the same way as the bind pose
      let best = null;
      for (const s of [1, -1]) {
        const ang = base + s * alpha;
        const mz = Math.cos(ang) * L.a, my = Math.sin(ang) * L.a;
        const bend = Math.sign(mz * dy - my * dz);
        if (!best || bend === L.bend) best = { ang, ok: bend === L.bend };
        if (bend === L.bend) break;
      }
      L.tE.set(T.x, P.y + Math.sin(base) * d, P.z + Math.cos(base) * d);
      const cur = this.childPos(j, L.M, this.tmpV2).sub(P);
      this.turn(j, X, wrap(side(cur) - best.ang));
      // bring the paw in under the body (rotate about the forward axis)
      const reach = Math.max(30, P.y);
      this.turn(j, Z, -Math.sign(L.foot.x) * Math.atan((Math.abs(L.foot.x) * L.inward) / reach));
      L.eAng = L.eDir + fold * 0.8;
      L.toeAng = L.toeDir + L.swing * (L.front ? -0.8 : -0.6);
    } else if (role === 'M') {
      const cur = this.childPos(j, L.E, this.tmpV2).sub(P);
      const want = L.tE.clone().sub(P);
      this.turn(j, X, wrap(side(cur) - side(want)));
    } else if (role === 'E') {
      const cur = this.childPos(j, L.A, this.tmpV2).sub(P);
      this.turn(j, X, wrap(side(cur) - L.eAng));
    } else if (role === 'T') {
      const cur = this.childPos(j, L.TE, this.tmpV2).sub(P);
      this.turn(j, X, wrap(side(cur) - L.toeAng));
    }
  }
}
