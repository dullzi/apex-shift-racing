import * as THREE from 'three';
import { buildMap, createPostFX, createHeroCar, MAPS } from '../world/maps.js';

const canvas = document.getElementById('demo');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(56, window.innerWidth / window.innerHeight, 0.1, 1400);
camera.position.set(0, 3.4, -8);

const post = createPostFX(renderer, scene, camera);

const car = createHeroCar();
scene.add(car.group);

const MAP_IDS = ['downtown', 'coastal', 'mountain', 'desert'];
let activeMap = buildMap(scene, 'downtown', { renderer });

const buttons = document.getElementById('map-buttons');
const buttonEls = {};
for (const id of MAP_IDS) {
  const b = document.createElement('button');
  b.textContent = MAPS[id].label;
  b.addEventListener('click', () => setMap(id));
  buttons.appendChild(b);
  buttonEls[id] = b;
}

const path = activeMap.path;
const ds = path.length / path.samples.length;
let dist = 0;
let currentSpeed = 21;
let cameraInitialized = false;

function setMap(id) {
  activeMap = buildMap(scene, id, { renderer });
  for (const key of MAP_IDS) buttonEls[key].classList.toggle('active', key === id);
  cameraInitialized = false;
}
setMap('downtown');

function sampleAt(s) {
  const n = path.samples.length;
  const f = (((s % path.length) + path.length) % path.length) / ds;
  const i = Math.floor(f) % n;
  const j = (i + 1) % n;
  const t = f - Math.floor(f);
  const a = path.samples[i];
  const b = path.samples[j];
  const tx = a.tx + (b.tx - a.tx) * t;
  const tz = a.tz + (b.tz - a.tz) * t;
  const tl = Math.hypot(tx, tz) || 1;
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
    tx: tx / tl,
    tz: tz / tl,
    curvature: a.curvature,
  };
}

const camPos = new THREE.Vector3();
const camLook = new THREE.Vector3();
const clock = new THREE.Clock();

function frame() {
  const dt = Math.min(clock.getDelta(), 0.05);
  const sm = sampleAt(dist);
  // slow down a little on tight corners
  const targetSpeed = Math.max(13, 23 - Math.abs(sm.curvature) * 260);
  currentSpeed += (targetSpeed - currentSpeed) * Math.min(1, dt * 1.5);
  dist += currentSpeed * dt;

  const cur = sampleAt(dist);
  const yaw = Math.atan2(cur.tx, cur.tz);
  car.group.position.set(cur.x, 0.02, cur.z);
  car.group.rotation.y = yaw;
  car.update({ braking: currentSpeed < targetSpeed - 1.5, speed: currentSpeed, dt });

  const desired = new THREE.Vector3(cur.x - cur.tx * 8.6, 3.1, cur.z - cur.tz * 8.6);
  const look = new THREE.Vector3(cur.x + cur.tx * 9, 1.15, cur.z + cur.tz * 9);
  if (!cameraInitialized) {
    camPos.copy(desired);
    camLook.copy(look);
    cameraInitialized = true;
  }
  camPos.lerp(desired, Math.min(1, dt * 5));
  camLook.lerp(look, Math.min(1, dt * 6));
  camera.position.copy(camPos);
  camera.lookAt(camLook);

  activeMap.update(car.group.position);
  post.render(dt);
  requestAnimationFrame(frame);
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  post.setSize(window.innerWidth, window.innerHeight);
});

window.addEventListener('keydown', (e) => {
  const k = Number(e.key);
  if (k >= 1 && k <= 4) setMap(MAP_IDS[k - 1]);
});

window.__mapsDemo = {
  setMap,
  get map() { return activeMap.id; },
  setDist(v) {
    dist = v;
    cameraInitialized = false;
  },
  scene,
  camera,
  renderer,
};

frame();
