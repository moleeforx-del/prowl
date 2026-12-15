import * as THREE from 'three';

/* ------------------------------------------------------------------
   Point sprites shared by the lion, its sparkle trail and the fireflies.
------------------------------------------------------------------- */
const VERT = /* glsl */ `
  uniform float uTime;
  uniform float uScale;
  attribute vec3 velocity;
  attribute vec3 color;
  attribute float birth;
  attribute float life;
  attribute float size;
  varying vec3 vColor;
  varying float vA;
  void main() {
    float age = uTime - birth;
    float k = clamp(age / life, 0.0, 1.0);
    float alive = step(0.0, age) * step(age, life);
    vec3 p = position + velocity * age;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    float s = size * (1.0 - 0.6 * k) * uScale / max(0.1, -mv.z);
    gl_PointSize = alive * max(s, 1.25);
    vColor = color;
    vA = (1.0 - k) * alive;
  }
`;
const FRAG = /* glsl */ `
  uniform float uGain;
  varying vec3 vColor;
  varying float vA;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    if (d > 0.5) discard;
    float a = (1.0 - smoothstep(0.05, 0.5, d)) * vA * uGain;
    gl_FragColor = vec4(vColor * a, a);
  }
`;

export function pointMaterial(gain = 1) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uScale: { value: 800 }, uGain: { value: gain } },
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

/* ------------------------------------------------------------------
   The lion: a dense shell of opaque fur particles, lit in the shader.
   Metres, lion faces +x, ground at y = 0, +z is its left flank.
------------------------------------------------------------------- */
const LION_VERT = /* glsl */ `
  uniform float uScale;
  uniform float uTime;
  uniform float uRim;
  uniform float uCull;
  uniform float uTwinkle;
  attribute vec3 color;
  attribute float size;
  attribute float seed;
  varying vec3 vColor;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    // a zero-length normal would normalise to NaN, and bloom smears a NaN pixel into a black block
    vec3 n0 = normalMatrix * normal;
    vec3 n = dot(n0, n0) > 1e-10 ? normalize(n0) : vec3(0.0, 0.0, 1.0);
    vec3 L = normalize(vec3(0.35, 0.8, 0.45));
    float wrap = max((dot(n, L) + 0.4) / 1.4, 0.0);
    // edges glow brighter so the silhouette reads against the forest
    float rim = pow(1.0 - clamp(abs(n.z), 0.0, 1.0), 2.0);
    // only the side facing the camera glows, so the far flank doesn't muddy the coat pattern
    float facing = dot(n, normalize(-mv.xyz));
    float front = mix(1.0, smoothstep(-0.2, 0.25, facing), uCull);
    float twinkle = 1.0 - uTwinkle + uTwinkle * sin(uTime * (2.0 + seed * 3.0) + seed * 40.0);
    vColor = color * (0.3 + 0.75 * wrap + rim * uRim) * twinkle * front;
    gl_PointSize = max(size * uScale / max(0.1, -mv.z), 1.5);
  }
`;
const LION_FRAG = /* glsl */ `
  uniform float uGain;
  varying vec3 vColor;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    if (d > 0.5) discard;
    float core = (1.0 - smoothstep(0.0, 0.5, d));
    float a = core * core * uGain;
    gl_FragColor = vec4(vColor, a);
  }
`;
export function lionMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uScale: { value: 800 }, uGain: { value: 0.55 }, uRim: { value: 0.8 }, uCull: { value: 0 }, uTwinkle: { value: 0.3 } },
    vertexShader: LION_VERT,
    fragmentShader: LION_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

// Glow palette: warm gold body, mane running gold to orange to pink to violet, colourful sparks throughout.
const SPARKS = [[1, 0.32, 0.68], [0.3, 0.85, 1], [0.6, 1, 0.38], [0.72, 0.45, 1], [1, 0.48, 0.3], [1, 0.9, 0.4]];
const MANE_RAMP = [[1, 0.82, 0.38], [1, 0.5, 0.18], [1, 0.3, 0.52], [0.62, 0.32, 1]];
function ramp(stops, t) {
  const f = Math.min(0.999, Math.max(0, t)) * (stops.length - 1);
  const i = Math.floor(f);
  return mix(stops[i], stops[i + 1], f - i);
}
// head and chest gold, shading to orange along the back and rose-pink over the hips
const BODY_RAMP = [[1, 0.3, 0.6], [1, 0.42, 0.32], [1, 0.62, 0.22], [1, 0.8, 0.34]];
const LEG_RAMP = [[1, 0.62, 0.22], [1, 0.42, 0.42], [0.75, 0.42, 1], [0.4, 0.75, 1]];
const spark = () => SPARKS[(Math.random() * SPARKS.length) | 0];
function glow(p) {
  const j = () => 0.85 + Math.random() * 0.3;
  if (p.part === PART.MANE) {
    const c = ramp(MANE_RAMP, p.a * 0.85 + Math.random() * 0.15);
    return Math.random() < 0.12 ? spark() : c.map((v) => v * 0.62);
  }
  const lum = (p.col[0] + p.col[1] + p.col[2]) / 3;
  if (p.part === PART.TAIL) return lum < 0.3 ? ramp(MANE_RAMP, 0.5 + Math.random() * 0.5) : ramp(BODY_RAMP, 0.1 + Math.random() * 0.15);
  if (lum < 0.3) return [0.5, 0.18, 0.4]; // dark marks stay dim
  if (Math.random() < 0.2) return spark();
  let c;
  if (p.part === PART.BODY) c = ramp(BODY_RAMP, (p.a + 1.05) / 1.85);
  else if (p.part >= PART.LEG) c = ramp(LEG_RAMP, p.a === 3 ? 0.98 : (p.a + p.b) / 3);
  else if (p.part === PART.HEAD && lum > 0.85) c = [1, 0.92, 0.6]; // pale muzzle, eyes
  else c = BODY_RAMP[3];
  return c.map((v) => v * j() * 0.85);
}

const FLEX_PIVOT = [-0.12, 0.92];
const NECK_BASE = [0.6, 1.08];
const NECK_LEN = 0.5;
const TAIL_BASE = [-1.0, 1.02];
const TAIL_LEN = 0.95;
const TAIL_SEGS = 28;

// Torso as a union of ellipsoids: cx, cy, cz, rx, ry, rz
const BODY = [
  [0.34, 0.87, 0, 0.37, 0.36, 0.27], // chest
  [0.42, 1.03, 0, 0.27, 0.17, 0.22], // withers
  [0.3, 0.7, 0, 0.24, 0.19, 0.19], // brisket
  [0.0, 0.92, 0, 0.44, 0.23, 0.24], // barrel
  [-0.16, 0.73, 0, 0.32, 0.1, 0.17], // loose belly skin
  [-0.4, 0.94, 0, 0.34, 0.215, 0.225], // loin
  [-0.72, 0.95, 0, 0.3, 0.25, 0.245], // hips
  [-0.92, 0.92, 0, 0.15, 0.17, 0.19], // rump
  [0.42, 0.9, 0.13, 0.23, 0.24, 0.15], // shoulder blades
  [0.42, 0.9, -0.13, 0.23, 0.24, 0.15],
  [-0.7, 0.84, 0.12, 0.27, 0.27, 0.15], // haunches
  [-0.7, 0.84, -0.12, 0.27, 0.27, 0.15],
];
// Head, in head space (origin = skull centre, before HEAD_SCALE)
const HEAD = [
  [0, 0.02, 0, 0.16, 0.15, 0.15, 'tawny'], // cranium
  [0.07, -0.05, 0.075, 0.12, 0.1, 0.075, 'light'], // cheeks
  [0.07, -0.05, -0.075, 0.12, 0.1, 0.075, 'light'],
  [0.2, -0.055, 0, 0.13, 0.085, 0.1, 'light'], // muzzle
  [0.15, 0.035, 0, 0.15, 0.065, 0.075, 'tawny'], // nose bridge
  [0.16, -0.14, 0, 0.1, 0.05, 0.07, 'cream'], // chin
];
const HEAD_SCALE = 1.28;

// Legs: joint, segment lengths, radii, neutral foot x, gait offsets (walk, rotary gallop)
const LEGS = [
  { front: false, joint: [-0.68, 0.9], z: 0.14, len: [0.38, 0.38], r: [0.18, 0.105, 0.08, 0.068], footX: -0.62, walk: 0.0, gallop: 0.0 },
  { front: false, joint: [-0.68, 0.9], z: -0.14, len: [0.38, 0.38], r: [0.18, 0.105, 0.08, 0.068], footX: -0.62, walk: 0.5, gallop: 0.1 },
  { front: true, joint: [0.42, 0.86], z: 0.135, len: [0.33, 0.38], r: [0.17, 0.115, 0.092, 0.082], footX: 0.48, walk: 0.25, gallop: 0.62 },
  { front: true, joint: [0.42, 0.86], z: -0.135, len: [0.33, 0.38], r: [0.17, 0.115, 0.092, 0.082], footX: 0.48, walk: 0.75, gallop: 0.52 },
];
const PAW_Y = 0.05;

const PART = { BODY: 0, NECK: 1, HEAD: 2, MANE: 3, TAIL: 4, LEG: 5 };

const COL = {
  tawny: [0.88, 0.6, 0.32],
  light: [0.95, 0.72, 0.44],
  cream: [0.98, 0.86, 0.66],
  back: [0.76, 0.5, 0.26],
  maneRoot: [0.86, 0.56, 0.26],
  maneMid: [0.62, 0.33, 0.14],
  maneTip: [0.36, 0.17, 0.08],
  nose: [0.52, 0.27, 0.25],
  eye: [1.0, 0.78, 0.3],
  dark: [0.2, 0.11, 0.07],
  tuft: [0.26, 0.13, 0.07],
};
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const rnd = (a, b) => a + (b - a) * Math.random();
const ease = (t) => t * t * (3 - 2 * t);
const fur = (c, j = 0.09) => {
  const k = 1 + (Math.random() * 2 - 1) * j;
  return [c[0] * k, c[1] * k, c[2] * k];
};

// Smooth union of ellipsoids as a signed distance, so the parts blend like muscle under skin.
function ellDist(e, x, y, z) {
  const px = (x - e[0]) / e[3], py = (y - e[1]) / e[4], pz = (z - e[2]) / e[5];
  const k0 = Math.sqrt(px * px + py * py + pz * pz);
  const qx = px / e[3], qy = py / e[4], qz = pz / e[5];
  const k1 = Math.sqrt(qx * qx + qy * qy + qz * qz) || 1e-6;
  return (k0 * (k0 - 1)) / k1;
}
function unionDist(list, k, x, y, z) {
  let d = ellDist(list[0], x, y, z);
  for (let i = 1; i < list.length; i++) {
    const b = ellDist(list[i], x, y, z);
    const h = Math.max(k - Math.abs(d - b), 0) / k;
    d = Math.min(d, b) - h * h * k * 0.25;
  }
  return d;
}
// Points on the blended outer surface: start on each ellipsoid, then slide onto the iso-surface.
function unionSurface(list, total, cb, k = 0.09) {
  const area = list.map((e) => e[3] * e[4] + e[4] * e[5] + e[3] * e[5]);
  const sum = area.reduce((a, b) => a + b, 0);
  const h = 0.002;
  list.forEach((e, i) => {
    const n = Math.round((total * area[i]) / sum);
    let made = 0, tries = 0;
    while (made < n && tries++ < n * 4) {
      const u = new THREE.Vector3().randomDirection();
      let x = e[0] + u.x * e[3], y = e[1] + u.y * e[4], z = e[2] + u.z * e[5];
      let gx = 0, gy = 0, gz = 0, d = 0;
      for (let it = 0; it < 8; it++) {
        d = unionDist(list, k, x, y, z);
        gx = (unionDist(list, k, x + h, y, z) - d) / h;
        gy = (unionDist(list, k, x, y + h, z) - d) / h;
        gz = (unionDist(list, k, x, y, z + h) - d) / h;
        const g2 = gx * gx + gy * gy + gz * gz || 1;
        x -= (d * gx) / g2;
        y -= (d * gy) / g2;
        z -= (d * gz) / g2;
        if (Math.abs(d) < 0.0008) break;
      }
      if (Math.abs(d) > 0.004) continue;
      // keep only points whose nearest part is this ellipsoid, so coverage stays even
      let best = i, bd = Infinity;
      for (let j = 0; j < list.length; j++) {
        const dj = Math.abs(ellDist(list[j], x, y, z));
        if (dj < bd) { bd = dj; best = j; }
      }
      if (best !== i) continue;
      made++;
      const normal = new THREE.Vector3(gx, gy, gz).normalize();
      cb(x, y, z, normal, e, i);
    }
  });
}

export class Lion {
  constructor() {
    const P = [];
    const add = (part, a, b, c, d, e, col, size, n) => P.push({ part, a, b, c, d, e, col, size, n: n || [0, 1, 0] });

    // ---- torso
    unionSurface(BODY, 15000, (x, y, z, n) => {
      const under = Math.max(0, -n.y);
      const top = Math.max(0, n.y);
      let col = mix(COL.tawny, COL.cream, Math.pow(under, 0.8) * 0.9);
      col = mix(col, COL.back, top * 0.45);
      add(PART.BODY, x, y, z, 0, 0, fur(col), rnd(0.03, 0.04), [n.x, n.y, n.z]);
    });

    // ---- neck (mostly under the mane)
    for (let i = 0; i < 900; i++) {
      const t = Math.random();
      const th = Math.random() * Math.PI * 2;
      const r = 0.21 - 0.05 * t;
      add(PART.NECK, t, Math.sin(th) * r, Math.cos(th) * r, 0, 0, fur(COL.tawny), rnd(0.026, 0.032), [0, Math.sin(th), Math.cos(th)]);
    }

    // ---- head
    unionSurface(HEAD, 4200, (x, y, z, n, e) => {
      let col = COL[e[6]];
      if (e[6] === 'tawny' && n.y > 0.5) col = mix(col, COL.back, 0.3);
      add(PART.HEAD, x * HEAD_SCALE, y * HEAD_SCALE, z * HEAD_SCALE, 0, 0, fur(col, 0.06), rnd(0.018, 0.024), [n.x, n.y, n.z]);
    }, 0.05);
    const S = HEAD_SCALE;
    const feature = (count, cx, cy, cz, rx, ry, rz, col, size, n) => {
      for (let i = 0; i < count; i++) {
        const u = new THREE.Vector3().randomDirection();
        add(PART.HEAD, (cx + u.x * rx) * S, (cy + u.y * ry) * S, (cz + u.z * rz) * S, 0, 0, fur(col, 0.04), size, n);
      }
    };
    feature(140, 0.325, -0.025, 0, 0.03, 0.03, 0.048, COL.nose, 0.016, [1, 0.3, 0]); // nose leather
    feature(40, 0.3, -0.075, 0, 0.012, 0.03, 0.006, COL.dark, 0.012, [1, 0, 0]); // philtrum
    for (const side of [1, -1]) {
      feature(60, 0.168, 0.05, side * 0.088, 0.02, 0.012, 0.012, COL.eye, 0.013, [0.6, 0.2, side]); // eye
      feature(40, 0.172, 0.05, side * 0.094, 0.008, 0.008, 0.006, COL.dark, 0.01, [0.6, 0.2, side]); // pupil
      feature(50, 0.15, 0.072, side * 0.09, 0.04, 0.006, 0.01, COL.dark, 0.011, [0.4, 0.6, side]); // lid line
      feature(50, 0.2, 0.0, side * 0.1, 0.06, 0.008, 0.008, mix(COL.dark, COL.tawny, 0.4), 0.011, [0.6, 0, side]); // tear mark
      feature(70, 0.27, -0.085, side * 0.072, 0.045, 0.03, 0.03, COL.cream, 0.014, [0.6, -0.2, side]); // whisker pad
      // ears: small rounded domes, dark on the back
      for (let i = 0; i < 260; i++) {
        const u = new THREE.Vector3().randomDirection();
        if (u.y < -0.2) continue;
        const x = -0.05 + u.x * 0.035;
        const y = 0.15 + u.y * 0.065;
        const z = side * (0.1 + Math.abs(u.z) * 0.045);
        const col = u.x < 0 ? COL.dark : mix(COL.light, COL.cream, 0.3);
        add(PART.HEAD, x * S, y * S, z * S, 0, 0, fur(col), 0.016, [u.x, u.y, side * 0.5]);
      }
    }
    feature(80, 0.2, -0.122, 0, 0.07, 0.006, 0.05, COL.dark, 0.011, [1, -0.3, 0]); // mouth line

    // ---- mane: strands rooted around neck and head (a: t along strand, b/c/d jitter, e: strand)
    this.strands = [];
    const addStrand = (root, dir, len, count, along, bib = false) => {
      const si = this.strands.length;
      this.strands.push({ root, dir, len, seed: Math.random() * 10, along, bib });
      const shade = 0.85 + Math.random() * 0.22;
      for (let i = 0; i < count; i++) {
        const t = Math.pow(Math.random(), 0.85);
        let col = t < 0.45 ? mix(COL.maneRoot, COL.maneMid, t / 0.45) : mix(COL.maneMid, COL.maneTip, (t - 0.45) / 0.55);
        col = col.map((v) => v * shade);
        add(PART.MANE, t, rnd(-0.012, 0.012), rnd(-0.012, 0.012), rnd(-0.012, 0.012), si, col, rnd(0.028, 0.036) * (1 - 0.25 * t), [dir.x, dir.y, dir.z]);
      }
    };
    for (let i = 0; i < 3400; i++) {
      const n = new THREE.Vector3().randomDirection();
      const along = Math.pow(Math.random(), 0.7) * 0.9 + 0.05; // 0 = shoulders, ~1 = behind the ears
      if (along > 0.6 && n.x > 0.15) continue; // keep the face and brow open
      if (along > 0.85 && n.x > -0.25) continue;
      const r = 0.19 + 0.04 * (1 - along);
      const root = new THREE.Vector3(n.x * r * 0.7, n.y * (r + 0.02), n.z * r);
      const dir = n.clone().multiplyScalar(0.8).add(new THREE.Vector3(-0.6, -0.32, 0)).normalize();
      const len = rnd(0.22, 0.38) * (n.y < -0.2 ? 1.3 : n.y > 0.3 ? 1.15 : 1) * (0.8 + 0.35 * along);
      addStrand(root, dir, len, 9, along);
    }
    // ruff framing the face
    for (let i = 0; i < 520; i++) {
      const a = rnd(-Math.PI, Math.PI);
      const rr2 = rnd(0.15, 0.2);
      const root = new THREE.Vector3(rnd(-0.12, -0.02), Math.sin(a) * rr2 + 0.01, Math.cos(a) * rr2);
      const dir = new THREE.Vector3(rnd(-1, -0.5), Math.sin(a), Math.cos(a)).normalize();
      addStrand(root, dir, rnd(0.1, 0.22), 8, 1.0);
    }
    // bib on the chest
    for (let i = 0; i < 160; i++) {
      const a = rnd(-1.3, 1.3);
      const root = new THREE.Vector3(rnd(-0.1, 0.08), rnd(-0.34, -0.1), Math.sin(a) * 0.2);
      const dir = new THREE.Vector3(0.1, -1, Math.sin(a) * 0.5).normalize();
      addStrand(root, dir, rnd(0.18, 0.34), 9, 0, true);
    }

    // ---- tail (a: t, b/c: radial offset)
    for (let i = 0; i < 1300; i++) {
      const tuft = Math.random() < 0.42;
      const t = tuft ? 0.86 + Math.random() * 0.14 : Math.random() * 0.86;
      const a = Math.random() * Math.PI * 2;
      const rad = tuft ? 0.075 * Math.sin(((t - 0.86) / 0.14) * Math.PI * 0.9 + 0.3) + 0.02 : 0.042 - t * 0.016;
      const r = rad * (tuft ? Math.sqrt(Math.random()) : 1);
      const col = tuft ? fur(COL.tuft, 0.2) : fur(mix(COL.tawny, COL.back, 0.3));
      add(PART.TAIL, t, Math.cos(a) * r, Math.sin(a) * r, 0, 0, col, tuft ? 0.026 : 0.022, [0, Math.cos(a), Math.sin(a)]);
    }

    // ---- legs (a: segment 0..2, or 3 = paw; b: t; c/d: radial offsets)
    LEGS.forEach((L, k) => {
      const counts = [1700, 1100, 600, 520];
      for (let seg = 0; seg < 4; seg++) {
        for (let i = 0; i < counts[seg]; i++) {
          if (seg === 3) {
            const u = new THREE.Vector3().randomDirection();
            if (u.y < -0.3) u.y = -0.3;
            const p = [u.x * 0.11 + 0.035, u.y * 0.055, u.z * 0.085];
            const toe = u.x > 0.4 && u.y > -0.1 ? Math.abs(Math.sin(u.z * 9)) < 0.25 : false;
            add(PART.LEG + k, 3, p[0], p[1], p[2], 0, fur(toe ? mix(COL.cream, COL.dark, 0.5) : COL.cream), 0.02, [u.x, u.y, u.z]);
            continue;
          }
          const t = Math.random();
          const bulge = seg === 0 ? 1 + 0.2 * Math.sin(t * Math.PI) : 1;
          const r = (L.r[seg] + (L.r[seg + 1] - L.r[seg]) * t) * bulge;
          const a = Math.random() * Math.PI * 2;
          let col = seg === 0 ? COL.tawny : mix(COL.tawny, COL.cream, 0.25 + t * 0.35);
          if (Math.cos(a) < -0.4) col = mix(col, COL.cream, 0.4); // paler on the inside/back
          add(PART.LEG + k, seg, t, Math.cos(a) * r, Math.sin(a) * r * (seg === 0 ? 0.62 : 0.85), 0, fur(col), rnd(0.024, 0.03), [Math.cos(a), 0, Math.sin(a)]);
        }
      }
    });

    // ---- buffers
    const n = P.length;
    this.n = n;
    this.part = new Uint8Array(n);
    this.data = new Float32Array(n * 5);
    this.nrm = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    const size = new Float32Array(n);
    const nAttr = new Float32Array(n * 3);
    const seed = new Float32Array(n);
    P.forEach((p, i) => {
      this.part[i] = p.part;
      this.data.set([p.a, p.b, p.c, p.d, p.e], i * 5);
      const v = new THREE.Vector3(...p.n).normalize();
      this.nrm.set([v.x, v.y, v.z], i * 3);
      nAttr.set([v.x, v.y, v.z], i * 3);
      col.set(glow(p), i * 3);
      size[i] = p.size * 1.15;
      seed[i] = Math.random();
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('normal', new THREE.BufferAttribute(nAttr, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('size', new THREE.BufferAttribute(size, 1));
    g.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
    this.geometry = g;
    this.material = lionMaterial();
    this.points = new THREE.Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.matrixAutoUpdate = false;

    this.cycle = 0;
    this.legs = LEGS.map(() => ({ j: [0, 0], m: [0, 0], w: [0, 0], f: [0, 0] }));
    this.tail = new Float32Array((TAIL_SEGS + 1) * 3);
    this.motion = 0; // 0 standing .. 1 moving
    this.gallop = 0; // 0 walk .. 1 gallop
    this.vel = 0;
    this.flex = 0;
    this.bob = 0;
    this.cp = 1;
    this.sp = 0;
    this.lookTarget = 0;
  }

  // Spine flex about the pivot (k: -1 rear .. 1 front), then pitch and bob.
  bodyXY(x, y, k, out) {
    const f = this.flex * k;
    let dx = x - FLEX_PIVOT[0], dy = y - FLEX_PIVOT[1];
    const cf = Math.cos(f), sf = Math.sin(f);
    const px = FLEX_PIVOT[0] + dx * cf - dy * sf;
    const py = FLEX_PIVOT[1] + dx * sf + dy * cf;
    dx = px;
    dy = py - 0.9;
    out[0] = dx * this.cp - dy * this.sp;
    out[1] = 0.9 + dx * this.sp + dy * this.cp + this.bob;
    return out;
  }

  /**
   * Pose the lion for this frame.
   * ds: metres travelled since last frame. look: -1..1, head turn toward the camera side.
   */
  update(ds, dt, time, look = null) {
    const v = dt > 0 ? ds / dt : 0;
    this.vel += (v - this.vel) * Math.min(1, dt * 6);
    const speed = Math.abs(this.vel);
    const moving = speed > 0.25 ? 1 : 0;
    this.motion += (moving - this.motion) * Math.min(1, dt * (moving ? 6 : 2.5));
    this.gallop += (Math.min(1, Math.max(0, (speed - 2.5) / 3)) - this.gallop) * Math.min(1, dt * 3);
    const m = this.motion, g = this.gallop;
    const TAU = Math.PI * 2;

    // Feet stay planted: the gait cycle advances with distance, not time.
    const stride = 1.5 + 1.6 * g;
    this.cycle += ds / stride;
    const c = ((this.cycle % 1) + 1) % 1;

    const breathe = Math.sin(time * 1.6) * 0.006 * (1 - m);
    this.flex = Math.sin(TAU * (c - 0.15)) * 0.1 * g * m;
    this.bob = (Math.cos(TAU * c * 2) * 0.02 * (1 - g) + Math.sin(TAU * (c - 0.1)) * 0.05 * g) * m + breathe;
    const pitch = Math.sin(TAU * (c + 0.1)) * 0.035 * g * m;
    this.cp = Math.cos(pitch);
    this.sp = Math.sin(pitch);

    // ---- legs: foot path in the ground frame, then two-bone IK
    const tmp = [0, 0];
    LEGS.forEach((L, k) => {
      const S = this.legs[k];
      const phi = (((c + L.walk + (L.gallop - L.walk) * g) % 1) + 1) % 1;
      const duty = 0.62 - 0.27 * g;
      const A = (duty * stride) / 2;
      let fx, fy, swing;
      if (phi < duty) {
        fx = A * (1 - 2 * (phi / duty));
        fy = 0;
        swing = 0;
      } else {
        const u = (phi - duty) / (1 - duty);
        fx = -A + 2 * A * ease(u);
        fy = Math.sin(Math.PI * u) * (0.16 + 0.12 * g);
        swing = Math.sin(Math.PI * u);
      }
      fx *= m;
      fy *= m;
      swing *= m;
      S.f[0] = L.footX + fx;
      S.f[1] = PAW_Y + fy;
      if (L.front) {
        S.w[0] = S.f[0] - 0.02 + swing * 0.1;
        S.w[1] = S.f[1] + 0.14 - swing * 0.03;
      } else {
        S.w[0] = S.f[0] - 0.1 - swing * 0.08;
        S.w[1] = S.f[1] + 0.24 - swing * 0.04;
      }
      this.bodyXY(L.joint[0], L.joint[1], L.front ? 1 : -1, tmp);
      S.j[0] = tmp[0];
      S.j[1] = tmp[1];
      const [a, b] = L.len;
      let dx = S.w[0] - S.j[0], dy = S.w[1] - S.j[1];
      let d = Math.hypot(dx, dy);
      const dc = Math.min(a + b - 0.002, Math.max(Math.abs(a - b) + 0.01, d));
      if (d > dc) {
        const s = dc / d;
        const ox = S.w[0], oy = S.w[1];
        S.w[0] = S.j[0] + dx * s;
        S.w[1] = S.j[1] + dy * s;
        S.f[0] += S.w[0] - ox;
        S.f[1] += S.w[1] - oy;
        dx = S.w[0] - S.j[0];
        dy = S.w[1] - S.j[1];
        d = dc;
      }
      const ux = dx / d, uy = dy / d;
      const cosA = (a * a + d * d - b * b) / (2 * a * d);
      const ang = Math.acos(Math.max(-1, Math.min(1, cosA))) * (L.front ? -1 : 1);
      const ca = Math.cos(ang), sa = Math.sin(ang);
      S.m[0] = S.j[0] + a * (ux * ca - uy * sa);
      S.m[1] = S.j[1] + a * (ux * sa + uy * ca);
    });

    // ---- neck and head: head up when standing, low and level when running
    this.bodyXY(NECK_BASE[0], NECK_BASE[1], 1, tmp);
    const nbx = tmp[0], nby = tmp[1];
    const neckAng = 0.5 - 0.42 * g * m + Math.sin(TAU * c * 2) * 0.04 * m;
    const ncos = Math.cos(neckAng), nsin = Math.sin(neckAng);
    const hx = nbx + ncos * NECK_LEN;
    const hy = nby + nsin * NECK_LEN;
    const idleLook = Math.sin(time * 0.35) * 0.45;
    const want = look == null ? idleLook * (1 - m) : look;
    this.lookTarget += (want - this.lookTarget) * Math.min(1, dt * 2.5);
    const yaw = this.lookTarget;
    const nod = -0.1 * g * m + Math.sin(TAU * c * 2 + 1) * 0.04 * m + Math.sin(time * 0.8) * 0.03 * (1 - m) - neckAng * 0.55 + 0.12;
    const cn = Math.cos(nod), sn = Math.sin(nod), cl = Math.cos(yaw), sl = Math.sin(yaw);

    // ---- tail chain: hangs in a J when idle, streams back when running
    {
      this.bodyXY(TAIL_BASE[0], TAIL_BASE[1], -1, tmp);
      let x = tmp[0], y = tmp[1], z = 0;
      const tp = this.tail;
      tp[0] = x;
      tp[1] = y;
      tp[2] = 0;
      const step = TAIL_LEN / TAIL_SEGS;
      for (let i = 1; i <= TAIL_SEGS; i++) {
        const t = i / TAIL_SEGS;
        const idle = 1.25 - 2.0 * t * t;
        const run = 0.35 - 0.6 * t;
        let th = idle + (run - idle) * m * (0.4 + 0.6 * g);
        th += Math.sin(TAU * c - t * 3) * 0.25 * t * m;
        const tw = Math.sin(time * 1.4 - t * 3.2) * 0.22 * t * (1 - 0.6 * m);
        x -= Math.cos(th) * step * Math.cos(tw);
        y -= Math.sin(th) * step;
        z += Math.sin(tw) * step;
        tp[i * 3] = x;
        tp[i * 3 + 1] = Math.max(0.05, y);
        tp[i * 3 + 2] = z;
      }
    }

    // ---- write every point (and its normal, for the parts that turn)
    const pos = this.geometry.attributes.position.array;
    const nor = this.geometry.attributes.normal.array;
    const D = this.data;
    const N = this.nrm;
    const out = [0, 0];
    const wind = Math.min(speed, 9) * 0.03;
    for (let i = 0; i < this.n; i++) {
      const a = D[i * 5], b = D[i * 5 + 1], cc = D[i * 5 + 2], d = D[i * 5 + 3], e = D[i * 5 + 4];
      const i3 = i * 3;
      let x, y, z;
      switch (this.part[i]) {
        case PART.BODY: {
          const k = Math.max(-1, Math.min(1, (a - FLEX_PIVOT[0]) / 0.6));
          this.bodyXY(a, b + (b - 0.9) * breathe * 3, k, out);
          x = out[0];
          y = out[1];
          z = cc * (1 + breathe * 2);
          break;
        }
        case PART.NECK: {
          x = nbx + (hx - nbx) * a - b * nsin;
          y = nby + (hy - nby) * a + b * ncos;
          z = cc;
          const r = Math.hypot(b, cc) || 1;
          nor[i3] = (-b * nsin) / r;
          nor[i3 + 1] = (b * ncos) / r;
          nor[i3 + 2] = cc / r;
          break;
        }
        case PART.HEAD: {
          // yaw (look) then nod (pitch), about the skull centre
          const lx = a * cl - cc * sl;
          const lz = a * sl + cc * cl;
          x = hx + lx * cn - b * sn;
          y = hy + lx * sn + b * cn;
          z = lz;
          const nx = N[i3], ny = N[i3 + 1], nz = N[i3 + 2];
          const mx = nx * cl - nz * sl;
          nor[i3] = mx * cn - ny * sn;
          nor[i3 + 1] = mx * sn + ny * cn;
          nor[i3 + 2] = nx * sl + nz * cl;
          break;
        }
        case PART.MANE: {
          const s = this.strands[e];
          const L = s.len * a;
          const sw = Math.sin(time * 1.3 + s.seed + a * 2) * 0.02 * a;
          const bounce = Math.sin(TAU * c * 2 - a * 2 - s.seed * 0.2) * 0.035 * a * m;
          let rx = s.root.x + s.dir.x * L - wind * L;
          let ry = s.root.y + s.dir.y * L - 0.1 * a * L;
          let rz = s.root.z + s.dir.z * L;
          if (s.along > 0.6 && !s.bib) {
            // the upper mane turns with the head
            const w = Math.min(1, (s.along - 0.6) / 0.4);
            const ty = yaw * w;
            const c2 = Math.cos(ty), s2 = Math.sin(ty);
            const qx = rx * c2 - rz * s2;
            rz = rx * s2 + rz * c2;
            rx = qx;
          }
          const cx = s.bib ? nbx + 0.04 : nbx + (hx - nbx) * Math.min(1, s.along);
          const cy = s.bib ? nby - 0.02 : nby + (hy - nby) * Math.min(1, s.along) + 0.03;
          x = cx + rx + b;
          y = cy + ry + bounce + cc;
          z = rz + sw + d;
          break;
        }
        case PART.TAIL: {
          const f = a * TAIL_SEGS;
          const i0 = Math.min(TAIL_SEGS - 1, Math.floor(f));
          const u = f - i0;
          const tp = this.tail;
          x = tp[i0 * 3] + (tp[i0 * 3 + 3] - tp[i0 * 3]) * u + b * 0.3;
          y = tp[i0 * 3 + 1] + (tp[i0 * 3 + 4] - tp[i0 * 3 + 1]) * u + b;
          z = tp[i0 * 3 + 2] + (tp[i0 * 3 + 5] - tp[i0 * 3 + 2]) * u + cc;
          break;
        }
        default: {
          const li = this.part[i] - PART.LEG;
          const L = LEGS[li];
          const S = this.legs[li];
          if (a === 3) {
            x = S.f[0] + b;
            y = Math.max(0.005, S.f[1] + cc);
            z = L.z + d;
            break;
          }
          const A = a === 0 ? S.j : a === 1 ? S.m : S.w;
          const B = a === 0 ? S.m : a === 1 ? S.w : S.f;
          const dx = B[0] - A[0], dy = B[1] - A[1];
          const len = Math.hypot(dx, dy) || 1;
          x = A[0] + dx * b - (dy / len) * cc;
          y = A[1] + dy * b + (dx / len) * cc;
          z = L.z + d;
          const r = Math.hypot(cc, d) || 1;
          nor[i3] = (-(dy / len) * cc) / r;
          nor[i3 + 1] = ((dx / len) * cc) / r;
          nor[i3 + 2] = d / r;
        }
      }
      pos[i3] = x;
      pos[i3 + 1] = y;
      pos[i3 + 2] = z;
    }
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.normal.needsUpdate = true;
    return speed;
  }
}

/* ------------------------------------------------------------------
   Sparkle trail shed by the lion as it moves.
------------------------------------------------------------------- */
const BURST = [[1, 0.8, 0.3], [1, 0.45, 0.7], [0.6, 1, 0.35], [1, 0.55, 0.2], [1, 0.3, 0.3]];

export class Trail {
  constructor(max = 9000) {
    this.max = max;
    this.head = 0;
    this.acc = 0;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(max * 3), 3));
    g.setAttribute('velocity', new THREE.BufferAttribute(new Float32Array(max * 3), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(max * 3), 3));
    g.setAttribute('birth', new THREE.BufferAttribute(new Float32Array(max).fill(-1e6), 1));
    g.setAttribute('life', new THREE.BufferAttribute(new Float32Array(max).fill(1), 1));
    g.setAttribute('size', new THREE.BufferAttribute(new Float32Array(max), 1));
    this.geometry = g;
    this.material = pointMaterial(0.55);
    this.points = new THREE.Points(g, this.material);
    this.points.frustumCulled = false;
    this.v = new THREE.Vector3();
  }

  // A colourful burst at a point (catching a bug, or the lion breaking apart at the finish).
  burst(p, n, time, power = 4, palette = BURST) {
    const a = this.geometry.attributes;
    for (let k = 0; k < n; k++) {
      const d = this.v.randomDirection().multiplyScalar(power * (0.3 + Math.random()));
      const c = palette[(Math.random() * palette.length) | 0];
      const j = this.head;
      this.head = (this.head + 1) % this.max;
      a.position.array.set([p.x + (Math.random() - 0.5) * 0.6, p.y + Math.random() * 0.8, p.z + (Math.random() - 0.5) * 0.6], j * 3);
      a.velocity.array.set([d.x, Math.abs(d.y) * 0.8 + 0.6, d.z], j * 3);
      a.color.array.set(c, j * 3);
      a.birth.array[j] = time;
      a.life.array[j] = 0.7 + Math.random() * 1.1;
      a.size.array[j] = 0.08 + Math.random() * 0.22;
    }
    a.position.needsUpdate = a.velocity.needsUpdate = a.color.needsUpdate = true;
    a.birth.needsUpdate = a.life.needsUpdate = a.size.needsUpdate = true;
  }

  shed(lion, amount, time) {
    this.acc += amount;
    const n = Math.floor(this.acc);
    this.acc -= n;
    if (!n) return;
    const lp = lion.geometry.attributes.position.array;
    const lc = lion.geometry.attributes.color.array;
    const m = lion.points.matrix;
    const a = this.geometry.attributes;
    for (let k = 0; k < n; k++) {
      const i = (Math.random() * lion.n) | 0;
      this.v.set(lp[i * 3], lp[i * 3 + 1], lp[i * 3 + 2]).applyMatrix4(m);
      const j = this.head;
      this.head = (this.head + 1) % this.max;
      a.position.array.set([this.v.x, this.v.y, this.v.z], j * 3);
      a.velocity.array.set([(Math.random() - 0.5) * 0.3, (Math.random() - 0.2) * 0.3, (Math.random() - 0.5) * 0.3], j * 3);
      a.color.array.set([lc[i * 3] * 1.2, lc[i * 3 + 1] * 1.2, lc[i * 3 + 2] * 1.2], j * 3);
      a.birth.array[j] = time;
      a.life.array[j] = 0.5 + Math.random() * 0.9;
      a.size.array[j] = 0.025 + Math.random() * 0.03;
    }
    a.position.needsUpdate = a.velocity.needsUpdate = a.color.needsUpdate = true;
    a.birth.needsUpdate = a.life.needsUpdate = a.size.needsUpdate = true;
  }
}

/* ------------------------------------------------------------------
   Fireflies drifting over the trail.
------------------------------------------------------------------- */
export function fireflies(world, count = 420) {
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const size = new Float32Array(count);
  const seed = new Float32Array(count);
  const palette = [[1, 0.8, 0.4], [1, 0.45, 0.7], [0.75, 1, 0.45], [1, 0.6, 0.25]];
  const f = world.frame(0);
  for (let i = 0; i < count; i++) {
    world.frame(Math.random() * world.L, f);
    const off = (Math.random() - 0.6) * 50;
    pos.set([f.pos.x + f.inward.x * off, 0.6 + Math.random() * 8, f.pos.z + f.inward.z * off], i * 3);
    col.set(palette[(Math.random() * palette.length) | 0], i * 3);
    size[i] = 0.08 + Math.random() * 0.22;
    seed[i] = Math.random() * 100;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('size', new THREE.BufferAttribute(size, 1));
  g.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
  const material = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uScale: { value: 800 }, uGain: { value: 0.35 } },
    vertexShader: /* glsl */ `
      uniform float uTime; uniform float uScale;
      attribute vec3 color; attribute float size; attribute float seed;
      varying vec3 vColor; varying float vA;
      void main() {
        vec3 p = position;
        p.y += sin(uTime * 0.6 + seed) * 0.5;
        p.x += sin(uTime * 0.35 + seed * 1.7) * 0.6;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = size * uScale / max(0.1, -mv.z);
        vColor = color;
        vA = 0.5 + 0.5 * sin(uTime * 1.7 + seed * 3.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uGain; varying vec3 vColor; varying float vA;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        if (d > 0.5) discard;
        float a = (1.0 - smoothstep(0.1, 0.5, d)) * vA * uGain;
        gl_FragColor = vec4(vColor * a, a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(g, material);
  points.frustumCulled = false;
  return points;
}
