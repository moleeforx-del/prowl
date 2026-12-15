import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { World } from './world.js';
import { Trail, fireflies } from './lion.js';
import { Leopard } from './leopard.js';
import { Deer } from './deer.js';
import { Sfx } from './sfx.js';
import { createPreyVisibility } from './prey-visibility.js';
import './style.css';

const $ = (s) => document.querySelector(s);
const canvas = $('#scene');
const beats = [...document.querySelectorAll('.beat')];
const hud = $('.hud');
const huntEl = $('#hunt');
const soundBtn = $('#sound');
const sfx = new Sfx();

/* ---------- the run ---------- */
const START_S = 4; // the leopard's place on the trail follows the scroll exactly: no scroll, no walking
const TOTAL = 160; // metres covered from the top of the page to the bottom (an easy scroll is a walk or a lope, not a sprint)
const LION_SCALE = 1; // the leopard module already outputs scene units
const MAX_RUN = 17; // m/s: about a real leopard's top speed; a hard fling reads as a full gallop

/* Camera for each beat, relative to the leopard: every scroll beat sees it from somewhere new.
   back (metres behind it, negative = in front), side (+ toward the open glade, - into the forest), up,
   ahead (where it looks along the trail), lookUp, fov, shift (+ puts the leopard right of centre). */
const KEYS = [
  { back: -8, side: 15, up: 4.5, ahead: 0.6, lookUp: 1.1, fov: 32, shift: 0.17 }, // hero: original wide opening from the glade
  { back: 6, side: 7, up: 1.9, ahead: 0.5, lookUp: 1.0, fov: 34, shift: -0.17 }, // scent: rear three-quarter, low in the grass
  { back: 12, side: -24, up: 1.1, ahead: 0, lookUp: 0.8, fov: 17, shift: 0.15 }, // stalk: from deep in the forest, eye level with the grass
  { back: 0.5, side: 9, up: 1.2, ahead: 0.3, lookUp: 0.9, fov: 34, shift: -0.18 }, // pounce: it bolts, ground-level profile from the glade
  { back: 3, side: 9, up: 3.2, ahead: 0.5, lookUp: 0.7, fov: 38, shift: 0.16 }, // fix: from the trail, watching them break for the trees
  { back: 5, side: 8, up: 2.4, ahead: 0.5, lookUp: 0.8, fov: 36, shift: -0.16 }, // deep: (the map view takes over while they are deep in the forest)
  { back: 7, side: 5, up: 1.6, ahead: 1, lookUp: 0.9, fov: 34, shift: 0.17 }, // learn: rear three-quarter, low, following
  { back: 8, side: 6, up: 2.6, ahead: 2, lookUp: 1.0, fov: 36, shift: -0.17 }, // guard: rear three-quarter, following
  { back: 0.5, side: 8, up: 1.0, ahead: 0.3, lookUp: 0.9, fov: 32, shift: 0.18 }, // pride: ground-level profile, closing in
  { back: 2, side: 8, up: 6, ahead: 0.6, lookUp: 0.3, fov: 32, shift: 0.2 }, // final: raised side view of the kill
];
// map view, straight down: used only while the chase is deep in the forest
const TOP_KEY = { back: 1.5, side: 1.5, up: 11, ahead: 0, lookUp: 0, fov: 42, shift: 0, look: 0 };
// the perspective button: Story follows the beats above, the rest lock one view
const VIEWS = [
  ['Story', null],
  ['Right', { back: 0.4, side: 10, up: 2.2, ahead: 0.3, lookUp: 1.1, fov: 34 }],
  ['Left', { back: 0.5, side: -8, up: 1.5, ahead: 0.3, lookUp: 0.9, fov: 40 }],
  ['Behind', { back: 8, side: 7, up: 3, ahead: 2, lookUp: 1.0, fov: 36 }],
  ['Forest', { back: 4, side: -24, up: 1.1, ahead: 0, lookUp: 0.8, fov: 17 }],
  ['Top', { back: -1.5, side: 1.5, up: 18, ahead: 0, lookUp: 0, fov: 42 }],
];

/* ---------- renderer ---------- */
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
const BG = new THREE.Color(0x171717);
const scene = new THREE.Scene();
scene.background = BG;
scene.fog = new THREE.Fog(BG, 16, 95);
const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 500);

const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const REACH = 1.9; // m between their centres when the leopard lands on it
const LEAP_GAP = 2.6; // m of gap the leap closes
const LEAP_RUN = 4.5; // m the leopard covers in the leap
const BOLT_GAP = 7; // m between them when it bolts
// Where each beat sits as a share of the page (hero 100vh, sections 150vh, final 100vh). The hunt is laid out on
// these fixed shares rather than the measured page, so the route is a fixed place in the forest and the trees can
// leave a clear lane along it.
const BEAT_F = [0, 125, 275, 425, 575, 725, 875, 1025, 1175, 1300].map((v) => v / 1300);
const beatS = (i) => START_S + TOTAL * BEAT_F[i];
const hunt = () => {
  const n = BEAT_F.length;
  const bolt = beatS(2) + (beatS(3) - beatS(2)) * 0.35;
  const strike = beatS(n - 1) - 1.2;
  const home = bolt + BOLT_GAP;
  // the forest run is centred on the 'Deep code' beat
  return { bolt, strike, home, leap: strike - LEAP_RUN, deep: beatS(5) - home };
};
// gap between them (centre to centre) for a leopard position
const gapAt = (H, ls) => {
  if (ls <= H.bolt) return H.home - ls; // it stands still, the leopard comes on
  if (ls >= H.strike) return REACH;
  if (ls >= H.leap) return REACH + LEAP_GAP * (1 - (ls - H.leap) / LEAP_RUN);
  const t = (ls - H.bolt) / (H.leap - H.bolt);
  const e = t * t * (3 - 2 * t);
  // closes overall, but it pulls away for a while mid-chase
  return REACH + LEAP_GAP + (BOLT_GAP - REACH - LEAP_GAP) * (1 - e) + 2.2 * Math.sin(Math.PI * t) ** 2 * (1 - t);
};

/* The chase route, in trail coordinates: arc along the trail, lat across it (+ toward the glade, - into the forest),
   sampled by path length p from where the stag stood (p = 0). It jinks along the trail, breaks off and runs deep into
   the forest, weaves between the trees in there, and comes back out onto the trail for the last stretch and the kill.
   The leopard runs the same route a gap behind. In the forest stretch they cover DEEP_RATE metres of route per metre of
   scroll, so the run in and out takes only a short stretch of the page (that is the only part shown from above). */
const DEEP_TURN = 8, DEEP_STRAIGHT = 30, DEEP_WEAVE = 14, DEEP_HEAD = 1.2, DEEP_RATE = 2.6;
const ROUTE_STEP = 0.25;
const route = { key: '', arc: null, lat: null, th: null, n: 0, xa: 0, xb: 0, home: 0 };
const iSmooth = (t) => (t <= 0 ? 0 : t >= 1 ? t - 0.5 : t * t * t - (t * t * t * t) / 2); // integral of smooth
// route metres covered for x metres of scroll past the stag's start
const routeP = (x) => x + (DEEP_RATE - 1) * 4 * (iSmooth((x - route.xa) / 4) - iSmooth((x - route.xb + 4) / 4));
const routeK = (x) => 1 + (DEEP_RATE - 1) * (smooth((x - route.xa) / 4) - smooth((x - route.xb + 4) / 4));
function buildRoute(H) {
  const key = `${H.home.toFixed(3)}|${H.strike.toFixed(3)}|${H.deep.toFixed(3)}`;
  if (route.key === key) return;
  route.key = key;
  route.home = H.home;
  const T = DEEP_TURN, S = DEEP_STRAIGHT, Wv = DEEP_WEAVE, Th = DEEP_HEAD;
  const E = 4 * T + 2 * S + Wv;
  const span = (E + 4 * (DEEP_RATE - 1)) / DEEP_RATE;
  route.xa = H.deep - span / 2;
  route.xb = H.deep + span / 2;
  const pa = route.xa;
  const pStrike = routeP(H.strike - H.home) + REACH;
  const excursion = (q) => {
    if (q < 0) return 0;
    if (q < T) return -Th * smooth(q / T); q -= T;
    if (q < S) return -Th; q -= S;
    if (q < T) return -Th * (1 - smooth(q / T)); q -= T;
    if (q < Wv) return 0.8 * Math.sin((2 * Math.PI * q) / Wv); q -= Wv; // weaving between the trunks
    if (q < T) return Th * smooth(q / T); q -= T;
    if (q < S) return Th; q -= S;
    if (q < T) return Th * (1 - smooth(q / T));
    return 0;
  };
  const n = Math.ceil((pStrike + 25) / ROUTE_STEP) + 2;
  const arc = new Float32Array(n), lat = new Float32Array(n), th = new Float32Array(n);
  arc[0] = H.home;
  lat[0] = 0.55;
  for (let i = 0; i < n; i++) {
    const p = i * ROUTE_STEP;
    const inX = smooth((p - (pa - 6)) / 6) * (1 - smooth((p - (pa + E)) / 6));
    const calm = smooth(p / 3) * (1 - smooth((p - (pStrike - 14)) / 8)); // straightens out for the last strides
    th[i] = 0.32 * Math.sin(p * 0.33) * calm * (1 - inX) + excursion(p - pa);
    if (i + 1 < n) {
      arc[i + 1] = arc[i] + Math.cos(th[i]) * ROUTE_STEP;
      lat[i + 1] = lat[i] + Math.sin(th[i]) * ROUTE_STEP;
    }
  }
  // come back out to the same line it went in on
  const ia = Math.round(pa / ROUTE_STEP), ib = Math.min(n - 1, Math.round((pa + E) / ROUTE_STEP));
  const corr = ia >= 0 && ia < n ? lat[ib] - lat[ia] : 0;
  for (let i = 0; i < n; i++) lat[i] -= corr * smooth((i * ROUTE_STEP - (pa + E / 2)) / (E / 2));
  Object.assign(route, { arc, lat, th, n });
}
function routeAt(p, out) {
  if (p <= 0) {
    out.arc = route.home + p; out.lat = 0.55; out.da = 1; out.dl = 0;
    return out;
  }
  const fi = Math.min(p / ROUTE_STEP, route.n - 1.001);
  const i = Math.floor(fi), t = fi - i;
  out.arc = route.arc[i] + (route.arc[i + 1] - route.arc[i]) * t;
  out.lat = route.lat[i] + (route.lat[i + 1] - route.lat[i]) * t;
  const th = route.th[i] + (route.th[i + 1] - route.th[i]) * t;
  out.da = Math.cos(th);
  out.dl = Math.sin(th);
  return out;
}
const RL = { arc: 0, lat: 0, da: 1, dl: 0 }, RD = { arc: 0, lat: 0, da: 1, dl: 0 };
const preyAt = (H, ls) => Math.min(ls, H.strike) + gapAt(H, ls);
const HUNT = hunt();
buildRoute(HUNT);
// the stretch of route off the trail: the forest leaves a lane open along it, so they run through gaps, never under trees
const corridor = [];
for (let p = route.xa - 4; p < route.xa + 4 * DEEP_TURN + 2 * DEEP_STRAIGHT + DEEP_WEAVE + 30; p += 1) {
  routeAt(p, RL);
  if (RL.lat < -1.5) corridor.push(RL.arc, RL.lat);
}
const world = new World(scene, corridor);
const RC = { arc: 0, lat: 0, da: 1, dl: 0 };
const followCam = new THREE.Vector3();
let lion = null; // the leopard, once its model has loaded
const trail = new Trail();
const flies = fireflies(world, 700);
flies.material.uniforms.uGain.value = 0.5;
scene.add(trail.points, flies);
Leopard.load(import.meta.env.BASE_URL + 'leopard.json').then((l) => {
  lion = l;
  scene.add(lion.points);
  MATS.push(lion.material);
});

/* ---------- prey: one stag, one hunt across the whole page ---------- */
// Hero and scent: it grazes far up the trail. Stalk: the leopard creeps up and it throws its head up.
// Just past the stalk it bolts, and the chase runs through the middle of the page: it jinks from side to side
// and opens up a lead for a moment before the leopard closes it down. At the final beat the leopard leaps
// and brings it down, and stands over it at the end of the page. Up to the strike everything is a pure
// function of where the leopard is. The stag is hidden on the return journey.
const prey = { deer: null, caught: false, ds: null, yaw: null, downAt: -1, acc: 0, dtAcc: 0, tick: 0 };
Deer.load(import.meta.env.BASE_URL + 'deer.json').then(() => {
  prey.deer = new Deer();
  prey.deer.material.uniforms.uScale.value = trail.material.uniforms.uScale.value;
  scene.add(prey.deer.points);
  MATS.push(prey.deer.material);
});

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
// A single NaN or infinite pixel (a degenerate sprite, a half-float overflow where many glowing points stack)
// would be smeared by the bloom blur into a big black block. Clean the frame before it reaches the bloom.
composer.addPass(
  new ShaderPass({
    uniforms: { tDiffuse: { value: null } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse;
      varying vec2 vUv;
      void main() {
        vec4 c = texture2D(tDiffuse, vUv);
        bool ok = all(lessThan(abs(c), vec4(1e4)));
        gl_FragColor = ok ? min(c, vec4(24.0)) : vec4(0.0, 0.0, 0.0, 1.0);
      }`,
  }),
);
composer.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), 0.45, 0.4, 0.78));
composer.addPass(new OutputPass());
const MATS = [trail.material, flies.material];

/* ---------- layout: where each beat sits on the scroll ---------- */
let W = 1, H = 1, narrow = false, maxScroll = 1;
let relaid = true; // layout changed: the leopard's place on the trail may have moved
let beatY = [];
function layout() {
  W = window.innerWidth;
  H = window.innerHeight;
  narrow = W / H < 0.9;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, W <= 760 ? 1 : 1.5));
  renderer.setSize(W, H, false);
  composer.setPixelRatio(renderer.getPixelRatio());
  composer.setSize(W, H);
  camera.aspect = W / H;
  maxScroll = Math.max(1, document.documentElement.scrollHeight - H);
  relaid = true;
  beatY = beats.map((el, i) => {
    if (i === 0) return 0;
    if (i === beats.length - 1) return maxScroll;
    return Math.min(maxScroll, el.offsetTop + el.offsetHeight / 2 - H / 2);
  });
}
window.addEventListener('resize', layout);
window.addEventListener('load', layout);
document.fonts?.ready.then(layout);
layout();
const distAt = (y) => (Math.min(y, maxScroll) / maxScroll) * TOTAL;

/* ---------- reveal copy as each beat arrives ---------- */
const io = new IntersectionObserver(
  (entries) => entries.forEach((e) => e.isIntersecting && e.target.classList.add('in')),
  { threshold: 0.3 },
);
beats.forEach((b) => io.observe(b));
beats[0].classList.add('in');

const viewBtn = $('#view');
viewBtn.addEventListener('click', () => {
  view = (view + 1) % VIEWS.length;
  viewBtn.querySelector('.view-label').textContent = 'View · ' + VIEWS[view][0];
  viewBtn.setAttribute('aria-label', 'Camera view: ' + VIEWS[view][0] + '. Click for the next view.');
});

soundBtn.addEventListener('click', () => {
  const on = sfx.toggle();
  soundBtn.setAttribute('aria-pressed', String(on));
  soundBtn.querySelector('.sound-label').textContent = on ? 'Sound on' : 'Sound off';
});

/* ---------- camera ---------- */
const UP = new THREE.Vector3(0, 1, 0);
const f = world.frame(0);
const bf = world.frame(0);
const bf2 = world.frame(0);
const dir = new THREE.Vector3();
const tmpF = new THREE.Vector3();
const key = { back: 0, side: 0, up: 0, ahead: 0, lookUp: 0, fov: 0, shift: 0, look: 0, ...KEYS[0] };
const want = { ...key };
let view = 0; // index into VIEWS
const look = new THREE.Vector3();
const bufSize = new THREE.Vector2();

// Blend two shots. The camera swings round the leopard (angle and distance) rather than sliding
// straight across, so moving from the forest side to the glade side passes over the open trail
// in front of or behind it, never through the trees.
function mixShot(out, a, b, t) {
  for (const k in out) out[k] = (a[k] ?? 0) + ((b[k] ?? 0) - (a[k] ?? 0)) * t;
  const ra = Math.hypot(a.back ?? 0, a.side ?? 0), rb = Math.hypot(b.back ?? 0, b.side ?? 0);
  const aa = Math.atan2(a.side ?? 0, -(a.back ?? 0)), ab = Math.atan2(b.side ?? 0, -(b.back ?? 0));
  const da = Math.atan2(Math.sin(ab - aa), Math.cos(ab - aa));
  const ang = aa + da * t, r = ra + (rb - ra) * t;
  out.side = r * Math.sin(ang);
  out.back = -r * Math.cos(ang);
}

function blendKeys(y) {
  let i = 0;
  while (i < beatY.length - 2 && y > beatY[i + 1]) i++;
  const span = beatY[i + 1] - beatY[i] || 1;
  // hold each shot around its beat, move between them
  const t = smooth(Math.min(1, Math.max(0, ((y - beatY[i]) / span - 0.18) / 0.64)));
  const a = KEYS[i], b = KEYS[i + 1];
  mixShot(want, a, b, t);
  const lock = VIEWS[view][1];
  if (lock) {
    for (const k in lock) want[k] = lock[k];
    want.look = 0;
  }
  return t < 0.5 ? i : i + 1;
}

// glide the camera toward the wanted shot, so switching views is a move, not a cut
function easeCamera(dt) {
  const k = 1 - Math.exp(-dt * 4.5);
  mixShot(key, { ...key }, want, k);
}

// when the stag is close ahead the shot frames the pair: centred between them, stepped back to fit both
const cf = world.frame(0);
const anchor = new THREE.Vector3();
const feedCamera = new THREE.Vector3(), feedLook = new THREE.Vector3();
const cameraRight = new THREE.Vector3(), cameraOffset = new THREE.Vector3();
let feedW = 0;
const leoW = new THREE.Vector3(), preyW = new THREE.Vector3();
let pairOn = 0;
function placeCamera(intro) {
  world.frame(camArc, cf);
  // centred on the animals themselves (they leave the trail in the chase), between the two when the stag is close
  const apart = pairOn * leoW.distanceTo(preyW);
  anchor.copy(leoW).lerp(preyW, 0.5 * pairOn).setY(0);
  const p = anchor;
  const far = (narrow ? 1.35 : 1) * (1 + apart / 11); // tall screens: step back so the whole lion fits across
  camera.position.copy(p)
    .addScaledVector(cf.tan, -shot.back * far)
    .addScaledVector(cf.inward, shot.side * far + intro * 6)
    .addScaledVector(UP, shot.up * far + intro * 9);
  look.copy(p).addScaledVector(cf.tan, shot.ahead).addScaledVector(UP, shot.lookUp);
  // while they are off the trail and the camera is still low, it follows them down the lane from behind
  if (offW > 0 && !VIEWS[view][1]) {
    routeAt(routeP(lionS - HUNT.home) - 7, RC);
    const fr = world.frame(RC.arc, bf2);
    // a little to one side of their line and raised: a rear three-quarter view down the lane
    followCam.copy(fr.pos).addScaledVector(fr.inward, RC.lat - 0.55 + 2.6 * RC.da).addScaledVector(fr.tan, -2.6 * RC.dl).setY(4.2);
    camera.position.lerp(followCam, offW * (1 - topW));
    look.lerp(anchor, offW * (1 - topW)).setY(0.9);
  }
  // From the leopard's exposed flank: the stag cannot cover its muzzle.
  const feedingShot = VIEWS[view][1] ? 0 : feedW;
  if (feedingShot > 0) {
    feedCamera.copy(leoW).addScaledVector(fwd, 0.6).addScaledVector(zAxis, narrow ? -11 : -8.5).setY(2.1);
    feedLook.copy(leoW).addScaledVector(fwd, 1.15).setY(0.85);
    camera.position.lerp(feedCamera, feedingShot);
    look.lerp(feedLook, feedingShot);
  }
  camera.fov = shot.fov + (32 - shot.fov) * feedingShot + (narrow ? 12 : 0);
  if (narrow) {
    // Fit the animals across the actual phone width. A fixed pullback still clips
    // them on tall screens, especially when the stag has a lead.
    cameraOffset.copy(camera.position).sub(look);
    cameraRight.crossVectors(UP, cameraOffset).normalize();
    const leoWidth = Math.abs(cameraRight.dot(tmpF.copy(leoW).sub(look))) + (feedingShot > 0.9 ? 2 : 3.2);
    const preyWidth = pairOn > 0.5 ? Math.abs(cameraRight.dot(tmpF.copy(preyW).sub(look))) + 2.6 : 0;
    const required = Math.max(leoWidth, preyWidth) / (Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect * 0.88);
    if (cameraOffset.length() < required) camera.position.copy(look).add(cameraOffset.setLength(required));
  }
  camera.lookAt(look);
  if (narrow) camera.setViewOffset(W, H, 0, H * 0.16, W, H);
  else camera.setViewOffset(W, H, -W * shot.shift, 0, W, H);
  camera.updateProjectionMatrix();
  renderer.getDrawingBufferSize(bufSize);
  const scale = (bufSize.y * 0.5) / Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
  for (const m of MATS) m.uniforms.uScale.value = scale;
}

/* ---------- the leopard's own light on the forest floor ---------- */
const pool = new THREE.Mesh(
  new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
  new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        float d = length((vUv - 0.5) * 2.0);
        float a = pow(max(0.0, 1.0 - d), 2.2);
        gl_FragColor = vec4(vec3(1.0, 0.68, 0.34) * a * 0.16, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  }),
);
pool.matrixAutoUpdate = false;
pool.renderOrder = -1;
scene.add(pool);
const poolLocal = new THREE.Matrix4().makeTranslation(0.25, -0.01, 0).scale(new THREE.Vector3(5.5, 1, 3));
// the stag's marker: a red glow under it, so it reads from the map view even under the canopy
const preyPool = new THREE.Mesh(pool.geometry, pool.material.clone());
preyPool.material.fragmentShader = pool.material.fragmentShader.replace('vec3(1.0, 0.68, 0.34) * a * 0.16', 'vec3(1.0, 0.3, 0.22) * a * 0.2');
preyPool.scale.set(4, 1, 2.4);
preyPool.renderOrder = -1;
preyPool.visible = false;
scene.add(preyPool);

/* ---------- loop ---------- */
const lm = new THREE.Matrix4();
const zAxis = new THREE.Vector3();
const scaleV = new THREE.Vector3(LION_SCALE, LION_SCALE, LION_SCALE);
const leoPos = new THREE.Vector3();
let lionS = START_S;
let lionV = 0;
// Turning round. heading is the leopard's yaw off the trail direction, in [0, 2π): 0 = up the trail,
// π = back down it. It always turns through a short arc (radius TURN_R) instead of walking backwards:
// it swings out toward the camera to head back, and swings back onto the line to head on again.
const TAU = Math.PI * 2;
const TURN_R = 0.55;
let heading = 0;
let back = false;
let lastTarget = 0;
let ySmooth = window.scrollY;
const preyVisibility = createPreyVisibility(window.scrollY);
// Until the visitor scrolls themselves, any scroll change is the browser restoring the position
// (reload, back button, link to a section): jump there rather than run.
let userScrolled = false;
for (const ev of ['wheel', 'touchstart', 'keydown', 'pointerdown']) {
  window.addEventListener(ev, () => (userScrolled = true), { passive: true, once: true });
}
let scrolledBack = 0;
const fwd = new THREE.Vector3();
const rDir = new THREE.Vector3(), rSide = new THREE.Vector3();
let offW = 0, topW = 0, camArc = 0, depthNow = 0;
const shot = {};
let time = 0;
let last = performance.now();
let side = 'left';

function tick(now) {
  requestAnimationFrame(tick);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (document.hidden) return;
  time += dt;

  const y = window.scrollY;
  if (y > maxScroll + 1) layout(); // the page grew (late fonts, images): re-measure
  // On load (including a reload partway down, where the browser restores the scroll a moment later)
  // put the leopard and camera straight at that point instead of running there from the start.
  let jump = false;
  if (!userScrolled && (relaid || Math.abs(y - ySmooth) > 2)) {
    relaid = false;
    ySmooth = y;
    jump = true;
  }
  const intro = 1 - smooth(time / 3.2);
  // Follow a smoothed scroll position: a slow scroll is a slow walk, a fast one a run, and wheel
  // ticks blend into one steady pace instead of lurching stop-go. It eases to a halt when the scroll stops.
  ySmooth += (y - ySmooth) * (1 - Math.exp(-dt * 6));
  if (Math.abs(y - ySmooth) < 0.5) ySmooth = y;
  const target = START_S + distAt(ySmooth);
  if (jump) {
    lionS = lastTarget = target;
    lionV = 0;
    back = false;
    heading = 0;
  }
  // the leopard has momentum: it speeds up and brakes like an animal instead of snapping to the scroll
  const gap = target - lionS;
  // only a real scroll back up turns it round, not its own momentum carrying it a little past
  if (target < lastTarget - 0.02) scrolledBack = 0.8;
  scrolledBack = Math.max(0, scrolledBack - dt);
  lastTarget = target;
  if (gap < -0.6 && scrolledBack > 0) back = true;
  else if (gap > 0.6) back = false;

  // turn first, then walk: it only moves the way it is facing
  let goal;
  if (back) goal = heading <= 1.5 * Math.PI ? Math.PI : 3 * Math.PI;
  else goal = heading < Math.PI / 2 ? 0 : TAU;
  const dh = goal - heading;
  const rate = 1.4 + 2.6 * Math.abs(Math.sin(heading)); // eases into and out of the turn
  const step = Math.sign(dh) * Math.min(Math.abs(dh), rate * dt);
  heading += step;
  if (heading >= TAU - 1e-4) heading -= TAU;
  const facing = Math.cos(heading);

  // keeps up with the scroll closely and pulls up within a stride once the scroll stops
  // brakes in time: never faster than it can stop within the remaining gap, so it doesn't sail past the scroll
  const canStop = Math.sqrt(2 * 13 * Math.abs(gap));
  let desired = Math.sign(gap) * Math.min(MAX_RUN, Math.abs(gap) * 5, canStop);
  desired *= Math.pow(Math.max(0, facing * Math.sign(desired)), 2);
  const accel = Math.abs(desired) > Math.abs(lionV) ? 9 : 14; // m/s²: builds up and eases off like an animal
  lionV += Math.max(-accel * dt, Math.min(accel * dt, desired - lionV));
  lionS += lionV * dt;
  lionS = Math.min(lionS, START_S + TOTAL + 0.3);
  if (!Number.isFinite(lionS) || !Number.isFinite(lionV)) { lionS = target; lionV = 0; }
  if (Math.abs(target - lionS) < 0.03 && Math.abs(lionV) < 0.15) lionV = 0;
  // distance the paws actually cover: along the trail plus round the arc of a turn
  const travel = Math.abs(lionV * dt) + Math.abs(step) * TURN_R;
  const bend = dt > 0 ? step / dt : 0;

  const preyActive = preyVisibility(y, { back, speed: lionV, facing });
  if (!preyActive) {
    prey.caught = false;
    prey.downAt = -1;
    prey.yaw = null;
    prey.acc = 0;
    prey.dtAcc = 0;
    if (prey.deer) prey.deer.points.visible = false;
    preyPool.visible = false;
  }

  const H = HUNT;
  const xL = lionS - H.home;
  routeAt(routeP(xL), RL);
  const pD = Math.max(0, routeP(Math.min(lionS, H.strike) - H.home) + gapAt(H, lionS));
  routeAt(pD, RD);
  // how deep in the forest they are: the map view takes over only in there
  const depth = (depthNow = 0.55 - (preyActive ? (RL.lat + RD.lat) / 2 : RL.lat));
  offW = smooth((depth - 2) / 6);
  topW = smooth((depth - 20) / 10);
  camArc = RL.arc;

  const near = blendKeys(y);
  if (jump) Object.assign(key, want);
  else easeCamera(dt);
  // the map view comes straight off how deep they are (already smooth with the scroll), not eased
  Object.assign(shot, key);
  if (!VIEWS[view][1] && topW > 0) mixShot(shot, { ...key }, TOP_KEY, topW);
  const s2 = beats[near].classList.contains('right') ? 'right' : 'left';
  if (s2 !== side) document.body.dataset.side = side = s2;

  // lion
  // it runs the stag's route a gap behind: along the trail, into the forest and out
  world.frame(RL.arc, f);
  rDir.copy(f.tan).multiplyScalar(RL.da).addScaledVector(f.inward, RL.dl);
  rSide.copy(f.inward).multiplyScalar(RL.da).addScaledVector(f.tan, -RL.dl);
  // position on the turning arc: swings out (lat) and a little ahead (lon), facing along the arc
  const lat = TURN_R * (1 - Math.cos(heading));
  const lon = TURN_R * Math.sin(heading);
  fwd.copy(rDir).multiplyScalar(facing).addScaledVector(rSide, Math.sin(heading)).normalize();
  const off = RL.lat - 0.55;
  let px = f.pos.x + f.inward.x * off + rSide.x * lat + rDir.x * lon;
  let pz = f.pos.z + f.inward.z * off + rSide.z * lat + rDir.z * lon;
  // the kill: after the strike it comes down with the stag and ends lying over its back, jaws on its throat
  // The leap: it rises in an arc off the stag's line and lands on its far flank, raised, head at the shoulder and
  // forepaws over the back. The stag goes down onto that side; the leopard rides it down and slides round to lie
  // against its back, forepaws over it, jaws at the neck.
  const since = prey.downAt < 0 ? -1 : time - prey.downAt;
  const kb = since < 0 ? 0 : smooth(since / 0.35); // into the grip
  const fall = since < 0 ? 0 : smooth(since / 0.6);
  const struggle = since < 0.7 ? 0 : Math.max(0, 1 - (since - 1.0) / 3.5);
  const feeding = since < 0 ? 0 : smooth((since - 4.5) / 1.2);
  feedW = feeding;
  const leapT = preyActive && !prey.caught && lionS > H.leap && lionS < H.strike ? (lionS - H.leap) / LEAP_RUN : 0;
  let py = 0.02;
  if (prey.yaw != null && (leapT > 0 || since >= 0)) {
    const cy = Math.cos(prey.yaw), sy = Math.sin(prey.yaw);
    // stag-local: forward x, side z (+ toward the glade); it falls toward -z
    // (its back ends up at z -2.25 once it is down, neck and head out to -3)
    const lx = -0.6 + 0.3 * fall, lz = -1.05 - 1.8 * fall;
    const dx = 1, dz = 0.12;
    const kx = prey.px + cy * lx + sy * lz, kz = prey.pz - sy * lx + cy * lz;
    const wx = cy * dx + sy * dz, wz = -sy * dx + cy * dz;
    const w = since >= 0 ? 1 : smooth(leapT);
    px += (kx - px) * w;
    pz += (kz - pz) * w;
    fwd.lerp(tmpF.set(wx, 0, wz).normalize(), w).normalize();
    py = since >= 0 ? 0.55 * (1 - fall) : 0.8 * Math.sin(Math.PI * leapT) + 0.55 * smooth(leapT);
  }
  zAxis.crossVectors(fwd, UP);
  lm.makeBasis(fwd, UP, zAxis).setPosition(px, py, pz).scale(scaleV);
  leoW.set(px, 0, pz);
  if (lion) {
    lion.points.matrix.copy(lm);
    lion.points.matrixWorldNeedsUpdate = true;
    pool.matrix.multiplyMatrices(lm, poolLocal);
    pool.matrix.elements[13] = 0.01; // stays on the ground under the leap
    world.grassMat.uniforms.uLeo.value.setFromMatrixPosition(lm);
    pool.matrixWorldNeedsUpdate = true;
    const pounce = preyActive && !prey.caught && lionS > H.leap && lionS < H.strike ? (lionS - H.leap) / LEAP_RUN : 0;
    const speed = lion.update((travel * routeK(xL) * (1 - kb)) / LION_SCALE, dt, time, key.look > 0.05 && kb === 0 ? key.look : null, bend, pounce, kb, struggle, feeding);
    trail.shed(lion, Math.min(speed, 12) * dt * 30, time);
  }

  // the hunt
  {
    const ds = preyAt(H, lionS);
    let state = lionS < H.home - 17 ? 'Tracking' : lionS < H.bolt ? 'Stalking' : 'Chasing';
    if (preyActive && !prey.caught && lionS >= H.strike) {
      prey.caught = true;
      prey.downAt = jump ? time - 10 : time; // restored past the strike: already down
      if (!jump) {
        sfx.catch();
        hud.classList.remove('pop');
        void hud.offsetWidth;
        hud.classList.add('pop');
      }
    } else if (prey.caught && lionS < H.strike - 1.5) {
      prey.caught = false; // forward journey restarted before the strike
      prey.downAt = -1;
    }
    if (!preyActive) state = 'Returning';
    else if (prey.caught) state = feeding > 0 ? 'Feeding' : 'Caught';
    if (huntEl.textContent !== state) huntEl.textContent = state;
    const moved = prey.pd == null || jump ? 0 : pD - prey.pd;
    prey.pd = pD;
    const pairWant = preyActive && prey.deer && ds - lionS < 16 ? 1 : 0;
    if (jump || !preyActive) pairOn = pairWant;
    pairOn += (pairWant - pairOn) * (1 - Math.exp(-dt * 2.5));
    const d = prey.deer;
    if (d) {
      // knocked down: legs go, it rolls onto its side, thrown off the line by the impact
      const since = prey.downAt < 0 ? -1 : time - prey.downAt;
      const down = since < 0 ? 0 : Math.min(1, since / 0.8);
      const visible = preyActive && ds - lionS < 60;
      d.points.visible = visible;
      preyPool.visible = visible;
      if (visible) {
        world.frame(RD.arc, bf);
        // heading: side-on while grazing, along its route (the jinks, into the forest and out) once it flees
        const lat = RD.lat + 0.35 * (down * down * (3 - 2 * down));
        const fleeing = Math.min(1, Math.max(0, (lionS - H.bolt + 1.5) / 1.5));
        dir.copy(bf.tan).multiplyScalar(RD.da).addScaledVector(bf.inward, RD.dl).normalize();
        const runYaw = Math.atan2(-dir.z, dir.x);
        const want = runYaw + 0.95 * (1 - fleeing);
        if (prey.yaw == null || jump) prey.yaw = want;
        if (!prey.caught) prey.yaw += Math.atan2(Math.sin(want - prey.yaw), Math.cos(want - prey.yaw)) * Math.min(1, dt * 6);
        d.points.position.set(bf.pos.x + bf.inward.x * lat, 0, bf.pos.z + bf.inward.z * lat);
        d.points.rotation.y = prey.yaw;
        prey.px = d.points.position.x;
        prey.pz = d.points.position.z;
        preyW.set(prey.px, 0, prey.pz);
        preyPool.position.set(prey.px, 0.01, prey.pz);
        preyPool.rotation.y = prey.yaw;
        // while it is far ahead and grazing it only needs re-posing every few frames
        prey.acc += Math.max(0, moved);
        prey.dtAcc += dt;
        prey.tick = (prey.tick + 1) % 3;
        if (ds - lionS < 20 || prey.caught || prey.tick === 0) {
          const alert = lionS > H.home - 17 ? 1 : 0;
          d.update(prey.caught ? 0 : prey.acc, prey.dtAcc, time, { alert, down, look: 1, kick: struggle });
          prey.acc = 0;
          prey.dtAcc = 0;
        }
      }
    }
  }

  placeCamera(intro);
  leoPos.set(lm.elements[12], 0, lm.elements[14]);
  world.update(time, camera.position, leoPos, lionS, MATS[0].uniforms.uScale.value);
  for (const m of MATS) m.uniforms.uTime.value = time;
  world.grassMat.uniforms.uTime.value = time;
  composer.render();
}
requestAnimationFrame(tick);
