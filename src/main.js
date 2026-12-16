import * as THREE from 'three';

// =====================================================================
//  마지막 밤 — 10웨이브 좀비 FPS
// =====================================================================

const $ = (id) => document.getElementById(id);
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const HALF = 38;            // 아레나 반경 (벽 안쪽)
const EYE = 1.65;           // 눈 높이
const PLAYER_R = 0.4;
const MAX_WAVE = 10;

// ---------------------------------------------------------------------
//  렌더러 / 씬
// ---------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ canvas: $('c'), antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;

const scene = new THREE.Scene();
const FOG = 0x0c171b;
scene.background = new THREE.Color(FOG);
scene.fog = new THREE.FogExp2(FOG, 0.032);

const camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.03, 220);
camera.rotation.order = 'YXZ';
scene.add(camera);

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// 조명
scene.add(new THREE.HemisphereLight(0x6f93a8, 0x1c1610, 0.9));
const moon = new THREE.DirectionalLight(0xa9c4ff, 1.4);
moon.position.set(28, 48, 18);
moon.castShadow = true;
moon.shadow.mapSize.set(2048, 2048);
Object.assign(moon.shadow.camera, { left: -46, right: 46, top: 46, bottom: -46, near: 1, far: 140 });
moon.shadow.bias = -0.0008;
scene.add(moon);

const flash = new THREE.SpotLight(0xfff1d2, 40, 32, 0.42, 0.55, 1.4);
flash.position.set(-0.3, 0.15, 0);
flash.target.position.set(-0.1, -0.1, -1);
camera.add(flash, flash.target);

// 달
const moonDisc = new THREE.Mesh(new THREE.SphereGeometry(6, 24, 16), new THREE.MeshBasicMaterial({ color: 0xe8f1ff, fog: false }));
moonDisc.position.set(70, 85, 45);
scene.add(moonDisc);

// ---------------------------------------------------------------------
//  텍스처 (캔버스로 생성)
// ---------------------------------------------------------------------
function canvasTex(size, draw, repeat = 1) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 4;
  return t;
}
function speckle(g, s, n, colors, rMax) {
  for (let i = 0; i < n; i++) {
    g.fillStyle = colors[(Math.random() * colors.length) | 0];
    g.globalAlpha = rand(0.15, 0.6);
    g.beginPath();
    g.arc(Math.random() * s, Math.random() * s, Math.random() * rMax, 0, 7);
    g.fill();
  }
  g.globalAlpha = 1;
}
const groundTex = canvasTex(512, (g, s) => {
  g.fillStyle = '#2b2a22'; g.fillRect(0, 0, s, s);
  speckle(g, s, 2600, ['#3a3729', '#1d1c16', '#33402a', '#463f30'], 6);
  speckle(g, s, 300, ['#253321', '#151a12'], 18);
}, 18);
const concreteTex = canvasTex(256, (g, s) => {
  g.fillStyle = '#6b6d69'; g.fillRect(0, 0, s, s);
  speckle(g, s, 1500, ['#5a5c59', '#7b7d78', '#4a4c49'], 3);
  g.strokeStyle = 'rgba(30,30,30,.5)'; g.lineWidth = 2;
  for (let y = 0; y < s; y += 64) { g.beginPath(); g.moveTo(0, y); g.lineTo(s, y); g.stroke(); }
});
const crateTex = canvasTex(256, (g, s) => {
  g.fillStyle = '#6b4a2b'; g.fillRect(0, 0, s, s);
  for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#5d3f24' : '#73502f'; g.fillRect(0, i * 32, s, 30); }
  speckle(g, s, 400, ['#4a321c', '#82603a'], 2);
  g.strokeStyle = '#3d2914'; g.lineWidth = 16; g.strokeRect(8, 8, s - 16, s - 16);
  g.beginPath(); g.moveTo(16, 16); g.lineTo(s - 16, s - 16); g.stroke();
});

const M = {
  ground: new THREE.MeshStandardMaterial({ map: groundTex, roughness: 1 }),
  concrete: new THREE.MeshStandardMaterial({ map: concreteTex, roughness: 0.95 }),
  crate: new THREE.MeshStandardMaterial({ map: crateTex, roughness: 0.9 }),
  metal: new THREE.MeshStandardMaterial({ color: 0x2a2e31, roughness: 0.45, metalness: 0.7 }),
  rust: new THREE.MeshStandardMaterial({ color: 0x6e3b22, roughness: 0.8, metalness: 0.3 }),
  wood: new THREE.MeshStandardMaterial({ color: 0x2c2018, roughness: 1 }),
  stone: new THREE.MeshStandardMaterial({ color: 0x55585a, roughness: 1 }),
};

// ---------------------------------------------------------------------
//  맵
// ---------------------------------------------------------------------
const obstacles = [];   // {x,z,hw,hd}  충돌용 AABB
const solids = [];      // 총알이 막히는 메시

const ground = new THREE.Mesh(new THREE.PlaneGeometry(HALF * 2 + 60, HALF * 2 + 60), M.ground);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);
solids.push(ground);

function block(x, z, w, h, d, mat, rotY = 0, collide = true) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, h / 2, z);
  m.rotation.y = rotY;
  m.castShadow = m.receiveShadow = true;
  scene.add(m);
  solids.push(m);
  if (collide) {
    // 90도 단위 회전만 충돌에 반영
    const swap = Math.abs(Math.sin(rotY)) > 0.7;
    obstacles.push({ x, z, hw: (swap ? d : w) / 2, hd: (swap ? w : d) / 2, h });
  }
  return m;
}

// 외벽
const WALL_H = 4.5;
for (const s of [-1, 1]) {
  block(0, s * (HALF + 1), HALF * 2 + 4, WALL_H, 2, M.concrete, 0, false);
  block(s * (HALF + 1), 0, 2, WALL_H, HALF * 2 + 4, M.concrete, 0, false);
}

// 시드 고정 난수 — 매번 같은 맵
let seed = 7;
const srand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

function freeSpot(minR, pad) {
  for (let i = 0; i < 40; i++) {
    const x = (srand() * 2 - 1) * (HALF - 4), z = (srand() * 2 - 1) * (HALF - 4);
    if (Math.hypot(x, z) < minR) continue;
    if (obstacles.some((o) => Math.abs(o.x - x) < o.hw + pad && Math.abs(o.z - z) < o.hd + pad)) continue;
    return [x, z];
  }
  return null;
}

// 나무 상자 무더기
for (let i = 0; i < 16; i++) {
  const p = freeSpot(7, 3.2); if (!p) continue;
  const [x, z] = p;
  const s = srand() > 0.5 ? 1.6 : 1.2;
  block(x, z, s, s, s, M.crate, 0);
  if (srand() > 0.55) {
    const top = new THREE.Mesh(new THREE.BoxGeometry(s * 0.8, s * 0.8, s * 0.8), M.crate);
    top.position.set(x + rand(-0.1, 0.1), s + s * 0.4, z); top.rotation.y = srand();
    top.castShadow = top.receiveShadow = true; scene.add(top); solids.push(top);
  }
}
// 콘크리트 방벽
for (let i = 0; i < 12; i++) {
  const p = freeSpot(8, 4); if (!p) continue;
  block(p[0], p[1], 4, 1.3, 0.8, M.concrete, srand() > 0.5 ? Math.PI / 2 : 0);
}
// 기둥 (무너진 건물 잔해)
for (let i = 0; i < 8; i++) {
  const p = freeSpot(9, 3); if (!p) continue;
  block(p[0], p[1], 1.2, rand(2.5, 5.5), 1.2, M.stone, 0);
}
// 녹슨 컨테이너
for (let i = 0; i < 3; i++) {
  const p = freeSpot(14, 6); if (!p) continue;
  block(p[0], p[1], 6, 2.6, 2.4, M.rust, srand() > 0.5 ? Math.PI / 2 : 0);
}

// 가로등 (주황 불빛)
const lampSpots = [[-18, -18], [18, 18], [18, -18], [-18, 18]];
for (const [x, z] of lampSpots) {
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 6, 8), M.metal);
  pole.position.set(x, 3, z); pole.castShadow = true; scene.add(pole);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.18, 0.35), new THREE.MeshStandardMaterial({ color: 0x222, emissive: 0xffa040, emissiveIntensity: 2 }));
  head.position.set(x, 6, z); scene.add(head);
  const l = new THREE.PointLight(0xff9a3c, 60, 22, 1.6);
  l.position.set(x, 5.7, z); scene.add(l);
  obstacles.push({ x, z, hw: 0.15, hd: 0.15, h: 6 });
}

// 죽은 나무 (장식, 벽 근처)
for (let i = 0; i < 14; i++) {
  const a = srand() * Math.PI * 2, r = HALF - rand(1, 3);
  const x = Math.cos(a) * r, z = Math.sin(a) * r;
  const tr = new THREE.Group();
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.25, 4, 6), M.wood);
  trunk.position.y = 2; tr.add(trunk);
  for (let k = 0; k < 4; k++) {
    const br = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.08, rand(1.2, 2), 5), M.wood);
    br.position.set(0, rand(2.5, 3.8), 0); br.rotation.set(rand(-1, 1), rand(0, 6), rand(0.5, 1.1));
    tr.add(br);
  }
  tr.position.set(x, 0, z);
  tr.traverse((o) => (o.castShadow = true));
  scene.add(tr);
}

// 안개 속 떠다니는 먼지
{
  const n = 600, pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { pos[i * 3] = rand(-HALF, HALF); pos[i * 3 + 1] = rand(0.2, 8); pos[i * 3 + 2] = rand(-HALF, HALF); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  var dust = new THREE.Points(g, new THREE.PointsMaterial({ color: 0x9fb9c0, size: 0.06, transparent: true, opacity: 0.5, depthWrite: false }));
  scene.add(dust);
}

function solidAt(x, y, z) {
  if (Math.abs(x) > HALF || Math.abs(z) > HALF) return true;
  return obstacles.some((o) => Math.abs(x - o.x) < o.hw && Math.abs(z - o.z) < o.hd && y < o.h);
}
// a→b 사이에 장애물이 있는지 (0.5m 간격 샘플링)
function lineClear(ax, ay, az, bx, by, bz) {
  const d = Math.hypot(bx - ax, by - ay, bz - az), n = Math.ceil(d / 0.5);
  for (let i = 1; i < n; i++) { const t = i / n; if (solidAt(ax + (bx - ax) * t, ay + (by - ay) * t, az + (bz - az) * t)) return false; }
  return true;
}

function collide(p, r) {
  for (const o of obstacles) {
    const cx = clamp(p.x, o.x - o.hw, o.x + o.hw);
    const cz = clamp(p.z, o.z - o.hd, o.z + o.hd);
    const dx = p.x - cx, dz = p.z - cz, d2 = dx * dx + dz * dz;
    if (d2 >= r * r) continue;
    if (d2 > 1e-9) {
      const d = Math.sqrt(d2);
      p.x += (dx / d) * (r - d); p.z += (dz / d) * (r - d);
    } else { // 중심이 박스 안: 가장 가까운 면으로
      const px = o.hw - Math.abs(p.x - o.x), pz = o.hd - Math.abs(p.z - o.z);
      if (px < pz) p.x = o.x + Math.sign(p.x - o.x || 1) * (o.hw + r);
      else p.z = o.z + Math.sign(p.z - o.z || 1) * (o.hd + r);
    }
  }
  p.x = clamp(p.x, -HALF + r, HALF - r);
  p.z = clamp(p.z, -HALF + r, HALF - r);
}

// ---------------------------------------------------------------------
//  오디오 (WebAudio 합성 — 외부 파일 없음)
// ---------------------------------------------------------------------
let ac = null, master = null, noiseBuf = null;
function initAudio() {
  if (ac) { ac.resume(); return; }
  try {
    ac = new (window.AudioContext || window.webkitAudioContext)();
    master = ac.createGain(); master.gain.value = 0.55; master.connect(ac.destination);
    noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  } catch { ac = null; }
}
function sNoise(dur, freq, vol, type = 'lowpass', q = 0.7) {
  if (!ac) return;
  const t = ac.currentTime, src = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
  src.buffer = noiseBuf; f.type = type; f.frequency.value = freq; f.Q.value = q;
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  src.connect(f).connect(g).connect(master); src.start(t, Math.random() * 0.5); src.stop(t + dur);
}
function sTone(f0, f1, dur, vol, type = 'sine') {
  if (!ac) return;
  const t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain();
  o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(f1, 1), t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(master); o.start(t); o.stop(t + dur);
}
const sfx = {
  pistol() { sNoise(0.18, 2400, 0.7); sTone(180, 50, 0.12, 0.5, 'triangle'); },
  shotgun() { sNoise(0.45, 1200, 1.0); sTone(110, 35, 0.3, 0.8, 'triangle'); },
  rifle() { sNoise(0.12, 3000, 0.55); sTone(220, 60, 0.08, 0.35, 'square'); },
  empty() { sTone(1800, 1200, 0.04, 0.2, 'square'); },
  reload() { sTone(600, 300, 0.06, 0.2, 'square'); setTimeout(() => sTone(900, 500, 0.06, 0.2, 'square'), 260); },
  hit() { sNoise(0.08, 900, 0.35, 'bandpass', 2); },
  head() { sTone(1400, 700, 0.09, 0.25, 'triangle'); sNoise(0.1, 700, 0.4, 'bandpass', 2); },
  hurt() { sTone(120, 50, 0.3, 0.8, 'sawtooth'); sNoise(0.25, 400, 0.5); },
  pickup() { sTone(600, 1300, 0.15, 0.3, 'triangle'); },
  die() { sNoise(0.4, 500, 0.5); sTone(160, 40, 0.5, 0.35, 'sawtooth'); },
  boom() { sNoise(0.9, 500, 1.3); sTone(90, 28, 0.7, 1.0, 'sine'); },
  hiss() { sNoise(0.7, 3500, 0.35, 'highpass'); },
  gurgle() { sTone(260, 110, 0.45, 0.25, 'sawtooth'); },
  spit() { sNoise(0.22, 1400, 0.45, 'bandpass', 3); },
  wave() { sTone(110, 55, 1.6, 0.5, 'sawtooth'); sTone(165, 82, 1.6, 0.3, 'sawtooth'); },
  clear() { [523, 659, 784].forEach((f, i) => setTimeout(() => sTone(f, f, 0.35, 0.25, 'triangle'), i * 140)); },
  groan(vol, pitch = 1) {
    if (!ac || vol < 0.02) return;
    const t = ac.currentTime, o = ac.createOscillator(), lfo = ac.createOscillator(), lg = ac.createGain(), f = ac.createBiquadFilter(), g = ac.createGain();
    const base = rand(70, 110) * pitch, dur = rand(0.7, 1.3);
    o.type = 'sawtooth'; o.frequency.setValueAtTime(base, t); o.frequency.linearRampToValueAtTime(base * 0.7, t + dur);
    lfo.frequency.value = rand(5, 9); lg.gain.value = base * 0.08; lfo.connect(lg).connect(o.frequency);
    f.type = 'lowpass'; f.frequency.value = 600 * pitch;
    g.gain.setValueAtTime(0.001, t); g.gain.linearRampToValueAtTime(vol * 0.5, t + 0.15); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(f).connect(g).connect(master); o.start(t); lfo.start(t); o.stop(t + dur); lfo.stop(t + dur);
  },
};

// ---------------------------------------------------------------------
//  무기
// ---------------------------------------------------------------------
const WEAPONS = [
  { id: 'pistol', name: '권총', dmg: 28, pellets: 1, spread: 0.012, rate: 0.22, auto: false, mag: 12, reserve: Infinity, reloadT: 1.1, recoil: 0.025, unlock: 1, sfx: 'pistol' },
  { id: 'shotgun', name: '펌프 샷건', dmg: 16, pellets: 9, spread: 0.075, rate: 0.85, auto: false, mag: 6, reserve: 18, reloadT: 1.8, recoil: 0.08, unlock: 3, sfx: 'shotgun' },
  { id: 'rifle', name: '돌격소총', dmg: 24, pellets: 1, spread: 0.02, rate: 0.095, auto: true, mag: 30, reserve: 90, reloadT: 2.0, recoil: 0.014, unlock: 5, sfx: 'rifle' },
];

function buildGun(id) {
  const g = new THREE.Group();
  const dark = M.metal, grip = new THREE.MeshStandardMaterial({ color: 0x1a1410, roughness: 0.8 });
  const box = (w, h, d, x, y, z, m = dark) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); g.add(b); return b; };
  let muzzleZ;
  if (id === 'pistol') {
    box(0.07, 0.08, 0.32, 0, 0, -0.1);
    box(0.06, 0.16, 0.08, 0, -0.1, 0.02, grip).rotation.x = 0.25;
    box(0.03, 0.03, 0.02, 0, 0.055, -0.24);
    muzzleZ = -0.27;
  } else if (id === 'shotgun') {
    box(0.08, 0.09, 0.4, 0, 0, -0.05);
    box(0.05, 0.05, 0.55, 0, 0.02, -0.5);
    box(0.07, 0.06, 0.25, 0, -0.06, -0.42, new THREE.MeshStandardMaterial({ color: 0x5a3a20, roughness: 0.8 }));
    box(0.07, 0.12, 0.28, 0, -0.06, 0.25, new THREE.MeshStandardMaterial({ color: 0x5a3a20, roughness: 0.8 })).rotation.x = -0.15;
    muzzleZ = -0.78;
  } else {
    box(0.08, 0.11, 0.5, 0, 0, -0.1);
    box(0.035, 0.035, 0.4, 0, 0.015, -0.55);
    box(0.06, 0.18, 0.08, 0, -0.14, -0.15).rotation.x = 0.2;
    box(0.06, 0.14, 0.07, 0, -0.1, 0.08, grip).rotation.x = 0.3;
    box(0.07, 0.1, 0.25, 0, -0.02, 0.28, grip);
    box(0.04, 0.05, 0.12, 0, 0.08, -0.05);
    muzzleZ = -0.76;
  }
  const muzzle = new THREE.Object3D(); muzzle.position.set(0, 0.02, muzzleZ); g.add(muzzle);
  const fl = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.28), new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  fl.position.copy(muzzle.position); g.add(fl);
  g.traverse((o) => { o.castShadow = false; });
  g.userData = { muzzle, fl };
  g.visible = false;
  return g;
}
const gunRoot = new THREE.Group();
gunRoot.position.set(0.24, -0.24, -0.42);
gunRoot.scale.setScalar(0.8);
camera.add(gunRoot);
const gunModels = WEAPONS.map((w) => { const m = buildGun(w.id); gunRoot.add(m); return m; });
const muzzleLight = new THREE.PointLight(0xffb050, 0, 9, 2);
camera.add(muzzleLight); muzzleLight.position.set(0.25, -0.15, -0.9);

// ---------------------------------------------------------------------
//  좀비
// ---------------------------------------------------------------------
// 난이도: hp/dmg/speed=좀비 배율, count=마릿수, money=돈, heal=클리어 회복, drop=구급상자 확률 배율, score=점수 배율
const DIFFS = {
  easy: { name: '쉬움', desc: '좀비가 약하고 느리다. 처음이라면 여기서.', hp: 0.7, dmg: 0.6, speed: 0.9, count: 0.8, money: 1.3, heal: 50, drop: 1.5, score: 0.6 },
  normal: { name: '보통', desc: '기본 밸런스.', hp: 1, dmg: 1, speed: 1, count: 1, money: 1, heal: 30, drop: 1, score: 1 },
  hard: { name: '어려움', desc: '더 많고, 더 단단하고, 더 아프다.', hp: 1.3, dmg: 1.4, speed: 1.08, count: 1.25, money: 0.85, heal: 15, drop: 0.7, score: 1.5 },
  nightmare: { name: '악몽', desc: '클리어 회복 없음. 구급상자 드롭 거의 없음.', hp: 1.6, dmg: 1.8, speed: 1.16, count: 1.5, money: 0.75, heal: 0, drop: 0.3, score: 2.2 },
};
let diffKey = 'normal';
try { const d = localStorage.getItem('lastnight-diff'); if (DIFFS[d]) diffKey = d; } catch {}
const D = () => DIFFS[diffKey];

const TYPES = {
  walker: { hp: 70, speed: 2.1, dmg: 10, scale: 1, skin: 0x6f8f5a, cloth: 0x3d4a5c, pants: 0x2b2b30, eye: 0xff3a1a, score: 100, pitch: 1 },
  runner: { hp: 40, speed: 4.6, dmg: 7, scale: 0.9, skin: 0x9b8f6a, cloth: 0x7a2020, pants: 0x3b2d22, eye: 0xffd21a, score: 150, pitch: 1.4 },
  brute: { hp: 260, speed: 1.55, dmg: 24, scale: 1.45, skin: 0x5a6e4a, cloth: 0x4a3a2a, pants: 0x222, eye: 0xff1a1a, score: 400, pitch: 0.7 },
  spitter: { hp: 55, speed: 2.4, dmg: 6, scale: 1, skin: 0xa9b83a, cloth: 0x2f3b1e, pants: 0x1e2416, eye: 0x9dff3a, score: 200, pitch: 1.2 },
  exploder: { hp: 45, speed: 3.3, dmg: 0, scale: 1.1, skin: 0xc0784a, cloth: 0x5a2a1a, pants: 0x2b1a12, eye: 0xffa01a, score: 120, pitch: 0.9 },
  crawler: { hp: 45, speed: 3.6, dmg: 8, scale: 1, skin: 0x8a9a7a, cloth: 0x3a3a3a, pants: 0x222222, eye: 0xff3a1a, score: 150, pitch: 1.6 },
  boss: { hp: 3200, speed: 2.0, dmg: 35, scale: 2.6, skin: 0x5e4a6e, cloth: 0x1e1226, pants: 0x140c1a, eye: 0xc77dff, score: 5000, pitch: 0.45 },
};
const GEO = {
  torso: new THREE.BoxGeometry(0.6, 0.75, 0.34),
  head: new THREE.BoxGeometry(0.42, 0.42, 0.42),
  limb: new THREE.BoxGeometry(0.2, 0.72, 0.2),
  leg: new THREE.BoxGeometry(0.23, 0.9, 0.23),
  eye: new THREE.BoxGeometry(0.08, 0.05, 0.02),
  jaw: new THREE.BoxGeometry(0.3, 0.08, 0.05),
};

let zombies = [];

function makeZombie(type, wave) {
  const T = TYPES[type];
  const skin = new THREE.MeshStandardMaterial({ color: T.skin, roughness: 0.9 });
  const cloth = new THREE.MeshStandardMaterial({ color: T.cloth, roughness: 0.95 });
  const pants = new THREE.MeshStandardMaterial({ color: T.pants, roughness: 1 });
  const eyeM = new THREE.MeshStandardMaterial({ color: T.eye, emissive: T.eye, emissiveIntensity: 3 });
  const g = new THREE.Group();
  const mk = (geo, mat, x, y, z, parent = g) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; parent.add(m); return m; };
  const pivot = (x, y, z) => { const p = new THREE.Group(); p.position.set(x, y, z); g.add(p); return p; };

  const legL = pivot(-0.15, 0.9, 0), legR = pivot(0.15, 0.9, 0);
  mk(GEO.leg, pants, 0, -0.45, 0, legL); mk(GEO.leg, pants, 0, -0.45, 0, legR);
  const body = mk(GEO.torso, cloth, 0, 1.28, 0);
  body.rotation.x = 0.15;
  const headP = pivot(0, 1.68, 0.04);
  const head = mk(GEO.head, skin, 0, 0.21, 0, headP);
  head.userData.head = true;
  for (const s of [-1, 1]) { const e = mk(GEO.eye, eyeM, s * 0.1, 0.25, 0.215, headP); e.userData.head = true; e.castShadow = false; }
  const jaw = mk(GEO.jaw, new THREE.MeshStandardMaterial({ color: 0x1a0a0a }), 0, 0.08, 0.215, headP); jaw.userData.head = true;
  const armL = pivot(-0.41, 1.58, 0), armR = pivot(0.41, 1.58, 0);
  mk(GEO.limb, skin, 0, -0.34, 0, armL); mk(GEO.limb, skin, 0, -0.34, 0, armR);
  armL.rotation.x = armR.rotation.x = -1.35;

  let glow = null, crawl = false;
  if (type === 'spitter') {
    glow = new THREE.MeshStandardMaterial({ color: 0x9dff3a, emissive: 0x7fdc1a, emissiveIntensity: 1.5 });
    const sac = mk(new THREE.BoxGeometry(0.34, 0.24, 0.2), glow, 0, -0.04, 0.2, headP); sac.userData.head = true;
    mk(new THREE.BoxGeometry(0.3, 0.22, 0.12), glow, 0, 1.4, -0.22).castShadow = false; // 등에 달린 산성 주머니
  } else if (type === 'exploder') {
    body.scale.set(1.55, 1.25, 1.9);
    glow = new THREE.MeshStandardMaterial({ color: 0xffa040, emissive: 0xff7010, emissiveIntensity: 1.5 });
    for (const [x, y, zz] of [[0.25, 1.38, 0.33], [-0.3, 1.2, 0.3], [0.05, 1.05, 0.35], [-0.12, 1.5, 0.32], [0.42, 1.15, 0.1], [-0.45, 1.4, 0]]) {
      const b = mk(new THREE.BoxGeometry(0.14, 0.14, 0.1), glow, x, y, zz); b.castShadow = false;
    }
  } else if (type === 'crawler') {
    crawl = true;
    legL.visible = legR.visible = false;
    body.position.set(0, 0.32, -0.05); body.rotation.x = Math.PI / 2 - 0.15;
    headP.position.set(0, 0.32, 0.42);
    armL.position.set(-0.36, 0.42, 0.25); armR.position.set(0.36, 0.42, 0.25);
  }

  g.scale.setScalar(T.scale * rand(0.95, 1.05));
  const hpMul = (1 + (wave - 1) * 0.09) * D().hp;
  const z = {
    type, T, g, legL, legR, armL, armR, headP,
    mats: [skin, cloth, pants],
    hp: T.hp * hpMul, maxHp: T.hp * hpMul,
    speed: T.speed * (1 + (wave - 1) * 0.025) * D().speed * rand(0.9, 1.1),
    r: 0.38 * T.scale,
    phase: Math.random() * 10,
    attackCd: 0.6, attackAnim: 0,
    groanT: rand(1, 6),
    rise: 0, dead: false, deadT: 0, flash: 0,
    side: Math.random() < 0.5 ? -1 : 1, stuckT: 0,
    chargeT: 6, charging: 0,
    glow, crawl, spitT: rand(1.5, 3), windup: 0, fuse: -1, exploded: false, eyeM,
    bs: 'chase', bt: 0, pcd: 3.5, summons: [0.7, 0.35], p2: false, cdx: 0, cdz: 1, hitP: false,
  };
  g.userData.zombie = z;
  return z;
}

function spawnZombie(type, near) {
  const z = makeZombie(type, game.wave);
  let x = 0, zz = 0;
  if (near) {
    for (let i = 0; i < 20; i++) {
      const a = Math.random() * Math.PI * 2, d = rand(3, 5);
      x = clamp(near.x + Math.cos(a) * d, -HALF + 1, HALF - 1); zz = clamp(near.z + Math.sin(a) * d, -HALF + 1, HALF - 1);
      if (!solidAt(x, 0.5, zz)) break;
    }
  } else for (let i = 0; i < 30; i++) {
    const edge = (Math.random() * 4) | 0, t = rand(-HALF + 3, HALF - 3), d = HALF - rand(1.5, 4);
    [x, zz] = edge === 0 ? [t, -d] : edge === 1 ? [t, d] : edge === 2 ? [-d, t] : [d, t];
    const blocked = obstacles.some((o) => Math.abs(o.x - x) < o.hw + z.r + 0.3 && Math.abs(o.z - zz) < o.hd + z.r + 0.3);
    if (!blocked && Math.hypot(x - player.pos.x, zz - player.pos.z) > 16) break;
  }
  z.g.position.set(x, -2.2 * z.T.scale, zz);
  scene.add(z.g);
  zombies.push(z);
  if (type === 'boss') {
    $('boss').style.display = 'block';
    banner('무덤의 군주', '보스가 나타났다');
    sfx.groan(1, 0.4);
  }
}

// ---------------------------------------------------------------------
//  파티클 / 트레이서 / 아이템
// ---------------------------------------------------------------------
const BLOOD_N = 400;
const blood = new THREE.InstancedMesh(new THREE.BoxGeometry(0.06, 0.06, 0.06), new THREE.MeshStandardMaterial({ color: 0x7a0a0a, roughness: 0.6 }), BLOOD_N);
blood.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
blood.frustumCulled = false;
scene.add(blood);
const bp = Array.from({ length: BLOOD_N }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), life: 0, s: 1 }));
let bpI = 0;
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3();
function bleed(point, n, color) {
  for (let i = 0; i < n; i++) {
    const b = bp[bpI = (bpI + 1) % BLOOD_N];
    b.p.copy(point); b.v.set(rand(-2.5, 2.5), rand(0.5, 4), rand(-2.5, 2.5));
    b.life = rand(0.5, 1.1); b.s = rand(0.6, 1.6);
  }
}
const sparkMat = new THREE.MeshBasicMaterial({ color: 0xffe2a0 });
const sparks = [];
function spark(point) {
  for (let i = 0; i < 4; i++) {
    const m = new THREE.Mesh(blood.geometry, sparkMat);
    m.position.copy(point); m.scale.setScalar(0.5);
    scene.add(m);
    sparks.push({ m, v: new THREE.Vector3(rand(-3, 3), rand(1, 4), rand(-3, 3)), life: 0.25 });
  }
}

const tracers = [];
const tracerMat = new THREE.LineBasicMaterial({ color: 0xffe9b0, transparent: true, opacity: 0.8 });
function tracer(a, b) {
  const geo = new THREE.BufferGeometry().setFromPoints([a, b]);
  const l = new THREE.Line(geo, tracerMat.clone());
  scene.add(l);
  tracers.push({ l, life: 0.06 });
}

const pickups = [];
const PICK = {
  ammo: { color: 0x3c5a2a, label: '탄약' },
  health: { color: 0xf1ead8, label: '구급상자' },
};
function dropPickup(type, pos) {
  const g = new THREE.Group();
  const b = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.32, 0.36), new THREE.MeshStandardMaterial({ color: PICK[type].color, emissive: PICK[type].color, emissiveIntensity: 0.25 }));
  g.add(b);
  if (type === 'health') {
    const cm = new THREE.MeshStandardMaterial({ color: 0xd7262b, emissive: 0xd7262b, emissiveIntensity: 0.6 });
    const c1 = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.08, 0.37), cm); c1.position.y = 0.01;
    const c2 = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.28, 0.37), cm);
    g.add(c1, c2);
  } else {
    const s = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.06, 0.38), new THREE.MeshStandardMaterial({ color: 0xd9b24a, emissive: 0xd9b24a, emissiveIntensity: 0.4 }));
    g.add(s);
  }
  const glow = new THREE.PointLight(type === 'health' ? 0xff5050 : 0xffd060, 4, 4, 2);
  glow.position.y = 0.5; g.add(glow);
  g.position.set(pos.x, 0.5, pos.z);
  scene.add(g);
  pickups.push({ type, g, t: 0, life: 25 });
}

// ---------------------------------------------------------------------
//  플레이어 / 게임 상태
// ---------------------------------------------------------------------
const player = { pos: new THREE.Vector3(), vy: 0, onGround: true, hp: 100, maxHp: 100, yaw: 0, pitch: 0, vel: new THREE.Vector3(), bob: 0, kick: 0, shake: 0 };
const keys = {};
let mouseDown = false;
const game = {
  state: 'menu', paused: false,
  wave: 0, phase: 'break', breakT: 0, shopT: 0, shopOpen: false,
  money: 0, up: { hp: 0, armor: 0, speed: 0 },
  queue: [], spawnT: 0,
  score: 0, kills: 0, heads: 0, shots: 0, hits: 0,
  weapon: 0, guns: [],
  time: 0,
};

function resetGame() {
  for (const z of zombies) scene.remove(z.g);
  for (const p of pickups) scene.remove(p.g);
  zombies = []; pickups.length = 0;
  for (const a of [...acidShots, ...puddles, ...booms, ...shocks]) { scene.remove(a.m); if (a.l) scene.remove(a.l); }
  acidShots.length = puddles.length = booms.length = shocks.length = 0;
  bossSay('');
  Object.assign(player, { vy: 0, onGround: true, hp: 100, maxHp: 100, yaw: Math.PI, pitch: 0, kick: 0, shake: 0 });
  player.pos.set(0, 0, 0); player.vel.set(0, 0, 0);
  Object.assign(game, { wave: 0, phase: 'break', breakT: 3, queue: [], spawnT: 0, score: 0, kills: 0, heads: 0, shots: 0, hits: 0, weapon: 0, time: 0, money: 0, shopT: 0, shopOpen: false, up: { hp: 0, armor: 0, speed: 0 } });
  game.guns = WEAPONS.map((w) => ({ w, mag: w.mag, reserve: w.reserve, cd: 0, reload: 0, lv: 0, owned: w.unlock <= 1 }));
  $('boss').style.display = 'none';
  selectWeapon(0, true);
  banner('준비', '첫 웨이브가 다가온다');
}

function waveList(n) {
  const list = [];
  const add = (t, c) => { c = Math.round(c * D().count); for (let i = 0; i < c; i++) list.push(t); };
  add('walker', 5 + n * 2.5);
  if (n >= 2) add('runner', Math.round((n - 1) * 2));
  if (n >= 3) add('spitter', Math.max(1, Math.round((n - 2) * 0.9)));
  if (n >= 4) add('brute', n - 3);
  if (n >= 4) add('exploder', Math.max(2, n - 3));
  if (n >= 6) add('crawler', Math.round((n - 5) * 1.8) + 1);
  for (let i = list.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [list[i], list[j]] = [list[j], list[i]]; }
  if (n === MAX_WAVE) list.splice(4, 0, 'boss');
  return list;
}

const INTRO = {
  2: '러너: 빠르지만 약하다',
  3: '스피터: 멀리서 산을 뱉는다. 바닥 웅덩이를 피하라',
  4: '브루트 · 폭탄 좀비: 가까이 오기 전에 쏴라. 폭발은 다른 좀비도 날린다',
  6: '크롤러: 바닥을 기어 온다. 조준을 낮춰라',
};
function startWave() {
  game.wave++;
  game.phase = 'fight';
  game.queue = waveList(game.wave);
  game.spawnT = 1;
  const unlocked = game.guns.find((g) => !g.owned && g.w.unlock === game.wave);
  if (unlocked) {
    unlocked.owned = true;
    selectWeapon(game.guns.indexOf(unlocked));
    message(`${unlocked.w.name} 획득! [${game.guns.indexOf(unlocked) + 1}]`);
  }
  const intro = INTRO[game.wave];
  banner(`WAVE ${game.wave}`, game.wave === MAX_WAVE ? '마지막 웨이브' : intro ? `새 좀비 — ${intro}` : `좀비 ${game.queue.length}마리`);
  sfx.wave();
}

function endWave() {
  if (game.wave >= MAX_WAVE) return finish(true);
  game.phase = 'break';
  game.breakT = Infinity;
  game.shopT = 2.2;
  const heal = Math.min(D().heal, player.maxHp - player.hp);
  player.hp += heal;
  const bonus = Math.round((60 + 40 * game.wave) * D().money);
  game.money += bonus;
  game.score += Math.round(250 * game.wave * D().score);
  banner('웨이브 클리어', `체력 +${heal} · 보너스 $${bonus}`);
  sfx.clear();
}

function finish(won) {
  game.state = won ? 'win' : 'over';
  mouseDown = false;
  gunModels.forEach((m) => (m.userData.fl.material.opacity = 0));
  muzzleLight.intensity = 0;
  document.exitPointerLock?.();
  $('hud').classList.remove('on');
  $('pause').classList.remove('on');
  $('shop').classList.remove('on');
  game.shopOpen = false;
  let best = 0;
  const bk = 'lastnight-best-' + diffKey;
  try { best = +localStorage.getItem(bk) || 0; if (game.score > best) localStorage.setItem(bk, game.score); } catch {}
  $('endt').textContent = won ? '생존' : '사망';
  $('endt').style.color = won ? 'var(--moon)' : 'var(--blood)';
  $('endp').textContent = (won ? '무덤의 군주가 쓰러졌다. 해가 뜬다.' : `WAVE ${game.wave}에서 쓰러졌다.`) + ` · 난이도 ${D().name}`;
  const acc = game.shots ? Math.round((game.hits / game.shots) * 100) : 0;
  $('ends').innerHTML = [
    [game.score, game.score > best ? '점수 (최고 기록!)' : '점수'],
    [game.kills, '처치'], [game.heads, '헤드샷'], [acc + '%', '명중률'],
  ].map(([v, l]) => `<div class="t">${v}<small>${l}</small></div>`).join('');
  $('end').classList.add('on');
}

// ---------------------------------------------------------------------
//  입력
// ---------------------------------------------------------------------
const canvas = renderer.domElement;
function lock() {
  try {
    const p = canvas.requestPointerLock();
    if (p && p.catch) p.catch(() => {});
  } catch {}
}
addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (game.state !== 'play' || game.paused) return;
  if (e.code === 'KeyR') reload();
  if (e.code.startsWith('Digit')) { const i = +e.code.slice(5) - 1; if (i >= 0 && i < 3) selectWeapon(i); }
  if (e.code === 'Space') e.preventDefault();
});
addEventListener('keyup', (e) => (keys[e.code] = false));
addEventListener('blur', () => { for (const k in keys) keys[k] = false; mouseDown = false; });
addEventListener('mousedown', (e) => {
  if (e.button !== 0 || game.state !== 'play' || game.shopOpen || game.paused) return;
  if (document.pointerLockElement !== canvas) { lock(); return; }
  mouseDown = true;
  fire(true);
});
addEventListener('mouseup', (e) => { if (e.button === 0) mouseDown = false; });
addEventListener('mousemove', (e) => {
  if (document.pointerLockElement !== canvas || game.state !== 'play' || game.paused) return;
  if (Math.abs(e.movementX) > 300 || Math.abs(e.movementY) > 300) return; // 포인터락 직후 튀는 값 무시
  player.yaw -= e.movementX * 0.0022;
  player.pitch = clamp(player.pitch - e.movementY * 0.0022, -1.5, 1.5);
});
addEventListener('wheel', (e) => {
  if (game.state !== 'play' || game.paused) return;
  const owned = game.guns.map((g, i) => (g.owned ? i : -1)).filter((i) => i >= 0);
  const k = owned.indexOf(game.weapon);
  selectWeapon(owned[(k + (e.deltaY > 0 ? 1 : -1) + owned.length) % owned.length]);
}, { passive: true });
document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === canvas;
  if (game.state !== 'play' || game.shopOpen) return;
  game.paused = !locked;
  $('pause').classList.toggle('on', !locked);
  if (!locked) mouseDown = false;
});

$('start').onclick = () => { initAudio(); $('menu').classList.remove('on'); resetGame(); game.state = 'play'; $('hud').classList.add('on'); lock(); };
$('menuback').onclick = () => { $('end').classList.remove('on'); renderDiff(); $('menu').classList.add('on'); game.state = 'menu'; };
$('again').onclick = () => { initAudio(); $('end').classList.remove('on'); resetGame(); game.state = 'play'; $('hud').classList.add('on'); lock(); };
$('resume').onclick = () => { initAudio(); lock(); };
function renderDiff() {
  $('diff').innerHTML = Object.entries(DIFFS).map(([k, d]) =>
    `<button class="dbtn${k === diffKey ? ' cur' : ''}" data-k="${k}" aria-pressed="${k === diffKey}">${d.name}</button>`).join('');
  let b = 0;
  try { b = +localStorage.getItem('lastnight-best-' + diffKey) || (diffKey === 'normal' ? +localStorage.getItem('lastnight-best') || 0 : 0); } catch {}
  $('diffdesc').textContent = D().desc + ` 점수 ×${D().score}`;
  $('best').textContent = b ? `${D().name} 최고 기록 ${b}점` : '';
}
$('diff').addEventListener('click', (e) => {
  const b = e.target.closest('.dbtn'); if (!b) return;
  diffKey = b.dataset.k;
  try { localStorage.setItem('lastnight-diff', diffKey); } catch {}
  renderDiff();
});
renderDiff();

// ---------------------------------------------------------------------
//  사격
// ---------------------------------------------------------------------
const ray = new THREE.Raycaster();
ray.far = 120;
const _dir = new THREE.Vector3(), _o = new THREE.Vector3(), _mz = new THREE.Vector3();

function selectWeapon(i, force) {
  const g = game.guns[i];
  if (!g || !g.owned || (i === game.weapon && !force)) return;
  game.guns[game.weapon].reload = 0;
  game.weapon = i;
  g.cd = Math.max(g.cd, 0.25);
  gunModels.forEach((m, k) => (m.visible = k === i));
  player.kick = 0.6; // 꺼내는 모션
}

function reload() {
  const g = game.guns[game.weapon];
  if (g.reload > 0 || g.mag >= g.w.mag || g.reserve <= 0) return;
  g.reload = g.w.reloadT;
  sfx.reload();
}

function zombieOf(o) { while (o) { if (o.userData.zombie) return o.userData.zombie; o = o.parent; } return null; }

let hitTimer = 0;
function fire(click) {
  const g = game.guns[game.weapon], w = g.w;
  if (g.cd > 0 || g.reload > 0) return;
  if (!w.auto && !click) return;
  if (g.mag <= 0) { sfx.empty(); g.cd = 0.25; if (g.reserve > 0) reload(); return; }
  g.mag--; g.cd = w.rate;
  game.shots++;
  sfx[w.sfx]();

  const targets = [...solids];
  for (const z of zombies) if (!z.dead && z.rise >= 1) targets.push(z.g);
  camera.getWorldPosition(_o);
  gunModels[game.weapon].userData.muzzle.getWorldPosition(_mz);
  const moving = player.vel.lengthSq() > 1 ? 1.6 : 1;
  const spread = w.spread * moving * (player.onGround ? 1 : 2);
  let anyHit = false, anyHead = false;
  const dmgMap = new Map();

  for (let i = 0; i < w.pellets; i++) {
    camera.getWorldDirection(_dir);
    _dir.x += rand(-spread, spread); _dir.y += rand(-spread, spread); _dir.z += rand(-spread, spread);
    _dir.normalize();
    ray.set(_o, _dir);
    const hit = ray.intersectObjects(targets, true)[0];
    const end = hit ? hit.point : _o.clone().addScaledVector(_dir, 80);
    if (i < 3) tracer(_mz.clone(), end.clone());
    if (!hit) continue;
    const z = zombieOf(hit.object);
    if (z) {
      const head = !!hit.object.userData.head;
      const falloff = w.pellets > 1 ? clamp(1.25 - hit.distance / 18, 0.3, 1) : 1;
      const d = w.dmg * (1 + 0.2 * g.lv) * (head ? 2 : 1) * falloff;
      const cur = dmgMap.get(z) || { d: 0, head: false, point: hit.point };
      cur.d += d; cur.head ||= head; dmgMap.set(z, cur);
      bleed(hit.point, head ? 10 : 5);
      anyHit = true; anyHead ||= head;
    } else spark(hit.point);
  }
  for (const [z, h] of dmgMap) damageZombie(z, h.d, h.head, h.point);
  if (anyHit) {
    game.hits++;
    const el = $('hit'); el.className = anyHead ? 'head' : ''; el.style.opacity = 1; hitTimer = 0.12;
    anyHead ? sfx.head() : sfx.hit();
  }
  // 반동
  player.pitch = clamp(player.pitch + w.recoil, -1.5, 1.5);
  player.yaw += rand(-w.recoil, w.recoil) * 0.4;
  player.kick = Math.min(1, player.kick + (w.id === 'shotgun' ? 1 : 0.5));
  crossSpread = Math.min(30, crossSpread + w.recoil * 220);
  const m = gunModels[game.weapon].userData.fl;
  m.material.opacity = 1; m.rotation.z = Math.random() * 3;
  muzzleLight.intensity = 25;
  if (g.mag === 0 && g.reserve > 0) setTimeout(reload, 150);
}

function damageZombie(z, dmg, head, point, byPlayer = true) {
  if (z.dead) return;
  z.hp -= dmg * (z.bs === 'stun' ? 1.6 : 1);
  z.flash = 0.08;
  if (z.type !== 'boss') { z.g.position.addScaledVector(_dir.set(z.g.position.x - player.pos.x, 0, z.g.position.z - player.pos.z).normalize(), Math.min(0.35, dmg / 200)); }
  if (z.hp <= 0) killZombie(z, head, point);
}

function hurtPlayer(amount, acid = false, quiet = false) {
  player.hp -= amount * D().dmg * (1 - 0.12 * game.up.armor);
  if (!quiet) { player.shake = Math.min(1, player.shake + 0.4 + amount / 50); sfx.hurt(); }
  vigT = quiet ? 0.15 : 0.4;
  const v = $('vig'); v.classList.toggle('acid', acid); v.style.opacity = 1;
  if (player.hp <= 0) { player.hp = 0; finish(false); return true; }
  return false;
}

// ---- 폭발
const booms = [];
const boomGeo = new THREE.SphereGeometry(1, 16, 12);
function explode(pos, byPlayer) {
  const m = new THREE.Mesh(boomGeo, new THREE.MeshBasicMaterial({ color: 0xffa040, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
  m.position.copy(pos).setY(1);
  const l = new THREE.PointLight(0xff8030, 120, 16, 2); l.position.copy(m.position);
  scene.add(m, l);
  booms.push({ m, l, t: 0 });
  sfx.boom();
  bleed(m.position, 25);
  const R = 4.5;
  const pd = Math.hypot(player.pos.x - pos.x, player.pos.z - pos.z);
  player.shake = Math.min(1, player.shake + clamp(1 - pd / 20, 0, 1));
  if (pd < R && game.state === 'play') { if (hurtPlayer(8 + 37 * (1 - pd / R))) return; }
  for (const o of zombies) {
    if (o.dead || o.rise < 1) continue;
    const d = Math.hypot(o.g.position.x - pos.x, o.g.position.z - pos.z);
    if (d < R) damageZombie(o, (o.type === 'boss' ? 60 : 170) * (1 - d / R), false, null, byPlayer);
  }
}

// ---- 산성 투사체 / 웅덩이
const acidShots = [], puddles = [];
const acidMat = new THREE.MeshStandardMaterial({ color: 0x9dff3a, emissive: 0x7fdc1a, emissiveIntensity: 2 });
const acidGeo = new THREE.SphereGeometry(0.16, 10, 8);
function spit(z) {
  const from = new THREE.Vector3();
  z.headP.getWorldPosition(from);
  spitFrom(from);
}
// side: 목표 지점을 옆으로 벌리는 거리(m), size: 투사체 크기 배율
function spitFrom(from, side = 0, dmg = 12, size = 1) {
  const tgt = new THREE.Vector3(player.pos.x, player.pos.y + 1.1, player.pos.z);
  const t = clamp(from.distanceTo(tgt) / 15, 0.35, 1.3);
  tgt.x += player.vel.x * t * 0.7; tgt.z += player.vel.z * t * 0.7;
  if (side) {
    const dx = tgt.x - from.x, dz = tgt.z - from.z, l = Math.hypot(dx, dz) || 1;
    tgt.x += (-dz / l) * side; tgt.z += (dx / l) * side;
  }
  const G = 7;
  const v = new THREE.Vector3((tgt.x - from.x) / t, (tgt.y - from.y + 0.5 * G * t * t) / t, (tgt.z - from.z) / t);
  const m = new THREE.Mesh(acidGeo, acidMat);
  m.position.copy(from);
  m.scale.setScalar(size);
  scene.add(m);
  acidShots.push({ m, v, life: 4, dmg });
  sfx.spit();
}
const puddleGeo = new THREE.CircleGeometry(1.4, 20);
function addPuddle(x, z) {
  const m = new THREE.Mesh(puddleGeo, new THREE.MeshStandardMaterial({ color: 0x6fc21a, emissive: 0x4fa010, emissiveIntensity: 0.9, transparent: true, opacity: 0.75, depthWrite: false }));
  m.rotation.x = -Math.PI / 2; m.position.set(x, 0.03, z);
  scene.add(m);
  puddles.push({ m, x, z, life: 5 });
}
// ---- 보스: 지면 강타 충격파 (점프로 피한다)
const shocks = [];
const ringGeo = new THREE.RingGeometry(0.88, 1, 64);
function shockwave(pos, big) {
  const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xc77dff, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  m.rotation.x = -Math.PI / 2; m.position.set(pos.x, 0.08, pos.z);
  scene.add(m);
  shocks.push({ m, x: pos.x, z: pos.z, t: 0, hit: false, max: big ? 18 : 13 });
  sfx.boom();
  bleed(new THREE.Vector3(pos.x, 0.2, pos.z), 30);
  const d = Math.hypot(player.pos.x - pos.x, player.pos.z - pos.z);
  player.shake = Math.min(1, player.shake + clamp(1 - d / 25, 0, 1) * 0.8);
}

function bossSay(t) { $('bossmsg').textContent = t; }
function bossChase(z) {
  z.bs = 'chase';
  z.pcd = rand(2.2, 3.4) * (z.p2 ? 0.6 : 1);
  bossSay('');
}
const BOSS_WIND = { windSlam: 1.0, windCharge: 0.9, windThrow: 0.75 };
const BOSS_SAY = { windSlam: '지면 강타 — 점프로 피하라!', windCharge: '돌진 준비 — 옆으로 피하라!', windThrow: '산성 투척 — 움직여라!' };

// 보스 전용 업데이트. 플레이어가 죽으면 true
function updateBoss(z, dt) {
  const g = z.g, p = g.position;
  const dx = player.pos.x - p.x, dz = player.pos.z - p.z, dist = Math.hypot(dx, dz) || 0.001;
  const fx = dx / dist, fz = dz / dist, frac = z.hp / z.maxHp;

  // 2페이즈: 체력 50% 이하에서 분노 (빨라지고 패턴 간격 짧아짐, 충격파/투척 강화)
  if (!z.p2 && frac < 0.5) {
    z.p2 = true; z.speed *= 1.25;
    z.eyeM.color.setHex(0xff2040); z.eyeM.emissive.setHex(0xff2040);
    message('무덤의 군주가 분노했다!');
    sfx.groan(1, 0.3);
  }
  // 체력 70%, 35%에서 부하 소환
  if (z.bs === 'chase' && z.summons.length && frac < z.summons[0]) {
    z.summons.shift();
    z.bs = 'roar'; z.bt = 1.3;
    bossSay('포효 — 부하를 부른다');
    sfx.groan(1, 0.28); sfx.wave();
  }

  z.bt -= dt;
  let move = 0, dirx = fx, dirz = fz, face = true;
  const reach = 0.95 + z.r + PLAYER_R;
  switch (z.bs) {
    case 'chase': {
      move = dist > reach - 0.25 ? z.speed : 0;
      z.pcd -= dt;
      if (z.pcd <= 0) {
        const q = Math.random();
        z.bs = dist < 8 ? (q < 0.65 ? 'windSlam' : 'windCharge')
          : dist > 13 ? (q < 0.5 ? 'windThrow' : 'windCharge')
          : (q < 0.4 ? 'windThrow' : q < 0.75 ? 'windCharge' : 'windSlam');
        z.bt = BOSS_WIND[z.bs] * (z.p2 ? 0.8 : 1);
        bossSay(BOSS_SAY[z.bs]);
        if (z.bs === 'windCharge') sfx.groan(1, 0.35);
        if (z.bs === 'windSlam') sfx.gurgle();
      }
      // 근접 공격
      z.attackCd -= dt;
      if (dist < reach && z.attackCd <= 0) { z.attackCd = 1.2; z.attackAnim = 0.35; if (hurtPlayer(z.T.dmg)) return true; }
      break;
    }
    case 'windCharge':
      z.cdx = fx; z.cdz = fz; // 끝나는 순간의 방향으로 고정 돌진
      if (z.bt <= 0) { z.bs = 'charge'; z.bt = 1.8; z.hitP = false; bossSay('돌진!'); }
      break;
    case 'charge':
      face = false; dirx = z.cdx; dirz = z.cdz; move = z.speed * 4.2;
      player.shake = Math.max(player.shake, 0.3 * clamp(1 - dist / 25, 0, 1));
      if (!z.hitP && dist < z.r + PLAYER_R + 0.7) {
        z.hitP = true;
        player.pos.x += z.cdx * 3; player.pos.z += z.cdz * 3; collide(player.pos, PLAYER_R);
        if (hurtPlayer(32)) return true;
      }
      if (z.bt <= 0) bossChase(z);
      break;
    case 'stun':
      if (z.bt <= 0) bossChase(z);
      break;
    case 'windSlam':
      if (z.bt <= 0) { z.bs = 'recover'; z.bt = 0.6; shockwave(p, z.p2); if (z.p2) z.second = 0.45; }
      break;
    case 'windThrow':
      if (z.bt <= 0) {
        const from = new THREE.Vector3(); z.headP.getWorldPosition(from);
        const n = z.p2 ? 5 : 3;
        for (let i = 0; i < n; i++) spitFrom(from, (i - (n - 1) / 2) * 2.4, 16, 2);
        z.bs = 'recover'; z.bt = 0.5;
      }
      break;
    case 'roar':
      player.shake = Math.max(player.shake, 0.3);
      if (z.bt <= 0) {
        for (let i = 0; i < 5; i++) spawnZombie(i < 3 ? 'runner' : 'crawler', p);
        bossChase(z);
      }
      break;
    case 'recover':
      // 2페이즈 지면 강타는 충격파가 두 번
      if (z.second > 0) { z.second -= dt; if (z.second <= 0) shockwave(p, true); }
      if (z.bt <= 0) bossChase(z);
      break;
  }

  // 이동
  if (move > 0) {
    if (z.bs === 'chase' && z.stuckT > 0) {
      z.stuckT -= dt;
      const tx = -dirz * z.side, tz = dirx * z.side;
      dirx = dirx * 0.3 + tx; dirz = dirz * 0.3 + tz;
      const l = Math.hypot(dirx, dirz); dirx /= l; dirz /= l;
    }
    const bx = p.x, bz = p.z, want = move * dt;
    p.x += dirx * want; p.z += dirz * want;
    collide(p, z.r);
    const moved = Math.hypot(p.x - bx, p.z - bz);
    if (z.bs === 'charge' && moved < want * 0.5) {
      // 벽이나 장애물에 박으면 기절
      z.bs = 'stun'; z.bt = 2.4;
      bossSay('기절! 지금이 기회다 (받는 피해 1.6배)');
      sfx.boom();
      player.shake = Math.min(1, player.shake + 0.5);
      bleed(new THREE.Vector3(p.x + z.cdx, 2, p.z + z.cdz), 20);
    } else if (z.bs === 'chase' && moved < want * 0.35 && z.stuckT <= 0) {
      z.stuckT = rand(0.6, 1.2); if (Math.random() < 0.3) z.side *= -1;
    }
  }
  g.rotation.y = face ? Math.atan2(dx, dz) : Math.atan2(dirx, dirz);

  // 애니메이션
  z.phase += dt * (move > 0 ? move : 0) * 1.6;
  const walk = move > 0 ? Math.sin(z.phase) * (z.bs === 'charge' ? 1 : 0.6) : 0;
  z.legL.rotation.x = walk; z.legR.rotation.x = -walk;
  z.attackAnim = Math.max(0, z.attackAnim - dt);
  const atk = Math.sin((z.attackAnim / 0.35) * Math.PI);
  let armL = -1.35 - atk * 0.9, armR = -1.35 - atk * 0.9, lean = 0, headX = 0, eye = z.p2 ? 4 : 3, y = 0;
  const w = z.bt;
  if (z.bs === 'windCharge') { lean = 0.4; armL = armR = -0.4; eye = Math.sin(game.time * 30) > 0 ? 8 : 2; }
  else if (z.bs === 'charge') { lean = 0.5; armL = armR = -0.2; }
  else if (z.bs === 'windSlam') { const k = 1 - w / BOSS_WIND.windSlam; armL = armR = -1.35 - k * 1.8; y = k > 0.6 ? Math.sin((k - 0.6) / 0.4 * Math.PI) * 0.8 : 0; eye = 6; }
  else if (z.bs === 'windThrow') { armR = 0.9; armL = -1.2; lean = -0.15; }
  else if (z.bs === 'stun') { headX = 0.7; armL = armR = -0.1; eye = 0.3; g.rotation.z = Math.sin(game.time * 4) * 0.08; }
  else if (z.bs === 'roar') { headX = -0.6; armL = armR = -2.4; lean = -0.2; eye = 8; }
  if (z.bs !== 'stun') g.rotation.z = 0;
  z.armL.rotation.x = armL; z.armR.rotation.x = armR;
  g.rotation.x = lean; z.headP.rotation.x = headX;
  z.eyeM.emissiveIntensity = eye;
  p.y = y;

  if (z.flash > 0) { z.flash -= dt; const e = z.flash > 0 ? 0.9 : 0; for (const m of z.mats) m.emissive.setScalar(e); }
  return false;
}

let acidSoundT = 0;
function updateAcid(dt) {
  for (let i = acidShots.length - 1; i >= 0; i--) {
    const a = acidShots[i], p = a.m.position;
    a.life -= dt; a.v.y -= 7 * dt; p.addScaledVector(a.v, dt);
    const hitP = Math.hypot(p.x - player.pos.x, p.z - player.pos.z) < 0.65 && p.y > player.pos.y && p.y < player.pos.y + 1.9;
    let gone = a.life <= 0;
    if (hitP) { gone = true; if (hurtPlayer(a.dmg, true)) return; }
    else if (p.y <= 0.05 || solidAt(p.x, p.y, p.z)) { gone = true; addPuddle(p.x, p.z); bleed(p, 4); }
    if (gone) { scene.remove(a.m); acidShots.splice(i, 1); }
  }
  acidSoundT -= dt;
  for (let i = puddles.length - 1; i >= 0; i--) {
    const q = puddles[i];
    q.life -= dt;
    q.m.material.opacity = Math.min(0.75, q.life * 0.6);
    if (player.onGround && Math.hypot(player.pos.x - q.x, player.pos.z - q.z) < 1.35) {
      if (acidSoundT <= 0) { acidSoundT = 0.6; sfx.hit(); }
      if (hurtPlayer(10 * dt, true, true)) return;
    }
    if (q.life <= 0) { scene.remove(q.m); q.m.material.dispose(); puddles.splice(i, 1); }
  }
  for (let i = shocks.length - 1; i >= 0; i--) {
    const w = shocks[i];
    w.t += dt;
    const rad = 1 + w.t * 15;
    w.m.scale.setScalar(rad);
    w.m.material.opacity = 0.95 * (1 - rad / w.max);
    const d = Math.hypot(player.pos.x - w.x, player.pos.z - w.z);
    if (!w.hit && player.pos.y < 0.35 && Math.abs(d - rad) < 0.9) { w.hit = true; if (hurtPlayer(22)) return; }
    if (rad >= w.max) { scene.remove(w.m); w.m.material.dispose(); shocks.splice(i, 1); }
  }
  for (let i = booms.length - 1; i >= 0; i--) {
    const b = booms[i];
    b.t += dt;
    b.m.scale.setScalar(0.5 + b.t * 14);
    b.m.material.opacity = Math.max(0, 0.9 - b.t * 2.6);
    b.l.intensity = Math.max(0, 120 - b.t * 400);
    if (b.t > 0.4) { scene.remove(b.m, b.l); b.m.material.dispose(); booms.splice(i, 1); }
  }
}

const g0 = (z) => { z.g.rotation.set(0, z.g.rotation.y, 0); z.g.position.y = 0; };
function killZombie(z, head) {
  z.dead = true; z.deadT = 0;
  game.kills++;
  if (head) game.heads++;
  game.score += Math.round(z.T.score * (head ? 1.5 : 1) * (1 + game.wave * 0.1) * D().score);
  game.money += Math.round((z.T.score / 10) * (head ? 1.5 : 1) * D().money);
  sfx.die();
  bleed(z.g.position.clone().setY(1.2 * z.T.scale), 20);
  if (z.type === 'exploder' && !z.exploded) { z.exploded = true; z.g.visible = false; z.deadT = 2.9; explode(z.g.position.clone(), true); return; }
  if (z.type === 'boss') { $('boss').style.display = 'none'; bossSay(''); g0(z); dropPickup('health', z.g.position); }
  const r = Math.random();
  const ammoGuns = game.guns.filter((g) => g.owned && g.w.reserve !== Infinity);
  const ammoChance = z.type === 'brute' ? 0.7 : 0.2;
  if (ammoGuns.length && r < ammoChance) dropPickup('ammo', z.g.position);
  else if (r < ammoChance + (z.type === 'brute' ? 0.3 : 0.07) * D().drop) dropPickup('health', z.g.position);
}


// ---------------------------------------------------------------------
//  상점 (웨이브 사이)
// ---------------------------------------------------------------------
const gunOf = (id) => game.guns.find((g) => g.w.id === id);
const SHOP = [
  { id: 'heal', name: '구급 키트', desc: () => `체력 +50 (${Math.ceil(player.hp)}/${player.maxHp})`, cost: () => 80,
    ok: () => player.hp < player.maxHp, buy: () => (player.hp = Math.min(player.maxHp, player.hp + 50)) },
  { id: 'maxhp', name: '전술 조끼', desc: () => '최대 체력 +25', lv: () => game.up.hp, max: 4, cost: (l) => 150 + l * 100,
    ok: () => true, buy: () => { game.up.hp++; player.maxHp += 25; player.hp += 25; } },
  { id: 'armor', name: '방탄판', desc: () => '받는 피해 -12%', lv: () => game.up.armor, max: 3, cost: (l) => 200 + l * 150,
    ok: () => true, buy: () => game.up.armor++ },
  { id: 'speed', name: '경량 부츠', desc: () => '이동 속도 +8%', lv: () => game.up.speed, max: 2, cost: (l) => 150 + l * 150,
    ok: () => true, buy: () => game.up.speed++ },
  { id: 'buy-shotgun', name: '펌프 샷건 구매', desc: () => '3웨이브 전에 미리 획득', cost: () => 250,
    show: () => !gunOf('shotgun').owned, ok: () => true, buy: () => { gunOf('shotgun').owned = true; } },
  { id: 'buy-rifle', name: '돌격소총 구매', desc: () => '5웨이브 전에 미리 획득', cost: () => 500,
    show: () => !gunOf('rifle').owned, ok: () => true, buy: () => { gunOf('rifle').owned = true; } },
  ...WEAPONS.map((w) => ({
    id: 'up-' + w.id, name: `${w.name} 강화`, desc: () => '피해량 +20%', lv: () => gunOf(w.id).lv, max: 3, cost: (l) => 120 + l * 130,
    show: () => gunOf(w.id).owned, ok: () => true, buy: () => gunOf(w.id).lv++,
  })),
  { id: 'ammo-shotgun', name: '샷건 탄약', desc: () => `+12발 (보유 ${gunOf('shotgun').reserve})`, cost: () => 50,
    show: () => gunOf('shotgun').owned, ok: () => true, buy: () => (gunOf('shotgun').reserve += 12) },
  { id: 'ammo-rifle', name: '소총 탄약', desc: () => `+60발 (보유 ${gunOf('rifle').reserve})`, cost: () => 60,
    show: () => gunOf('rifle').owned, ok: () => true, buy: () => (gunOf('rifle').reserve += 60) },
];

function renderShop() {
  $('shopcash').textContent = `$${game.money}`;
  $('shopgo').textContent = `WAVE ${game.wave + 1} 시작`;
  $('shopgrid').innerHTML = SHOP.filter((it) => !it.show || it.show()).map((it) => {
    const lv = it.lv ? it.lv() : null, maxed = lv !== null && lv >= it.max;
    const cost = it.cost(lv || 0), can = !maxed && it.ok() && game.money >= cost;
    const pips = lv === null ? '' : `<span class="pips">${'■'.repeat(lv)}${'□'.repeat(it.max - lv)}</span>`;
    return `<button class="item" data-id="${it.id}" ${can ? '' : 'disabled'}>
      <b>${it.name}${pips}</b><span>${it.desc()}</span><em>${maxed ? '최대' : '$' + cost}</em></button>`;
  }).join('');
}
$('shopgrid').addEventListener('click', (e) => {
  const b = e.target.closest('.item'); if (!b || b.disabled) return;
  const it = SHOP.find((x) => x.id === b.dataset.id);
  const cost = it.cost(it.lv ? it.lv() : 0);
  if (game.money < cost) return;
  game.money -= cost; it.buy(); sfx.pickup();
  renderShop();
});

function openShop() {
  game.shopOpen = true;
  mouseDown = false;
  for (const k in keys) keys[k] = false;
  document.exitPointerLock?.();
  bannerTimer = 0; msgTimer = 0;
  $('banner').style.opacity = 0; $('msg').style.opacity = 0;
  $('hud').classList.remove('on');
  renderShop();
  $('shop').classList.add('on');
}
function closeShop() {
  if (!game.shopOpen) return;
  initAudio();
  $('shop').classList.remove('on');
  game.shopOpen = false;
  game.breakT = 4;
  $('hud').classList.add('on');
  lastHud = '';
  selectWeapon(game.weapon, true);
  lock();
}
$('shopgo').onclick = closeShop;
addEventListener('keydown', (e) => { if (game.shopOpen && e.code === 'Enter') closeShop(); });

// ---------------------------------------------------------------------
//  UI 헬퍼
// ---------------------------------------------------------------------
let bannerTimer = 0, msgTimer = 0, crossSpread = 0, vigT = 0;
function banner(big, small) {
  $('banner').innerHTML = `${big}<small>${small}</small>`;
  $('banner').style.opacity = 1;
  bannerTimer = 2.6;
}
function message(t) { $('msg').textContent = t; $('msg').style.opacity = 1; msgTimer = 2.5; }

let lastHud = '';
function updateHud() {
  const g = game.guns[game.weapon];
  const left = game.queue.length + zombies.filter((z) => !z.dead).length;
  const boss = zombies.find((z) => z.type === 'boss' && !z.dead);
  const key = [game.wave, left, game.score, Math.ceil(player.hp), game.money, game.weapon, g.mag, g.reserve, g.reload > 0, game.guns.map((x) => x.owned).join(), boss ? Math.ceil(boss.hp) : -1, game.phase, Math.ceil(game.breakT)].join('|');
  if (key === lastHud) return;
  lastHud = key;
  $('wave').textContent = `WAVE ${Math.max(1, game.wave)} / ${MAX_WAVE}`;
  $('left').textContent = game.phase === 'break' ? (game.breakT > 99 ? '웨이브 클리어' : `다음 웨이브 ${Math.ceil(game.breakT)}초`) : `남은 좀비 ${left}`;
  $('score').innerHTML = `${game.score}<small>점수</small><span class="cash">$${game.money}</span>`;
  $('hpn').textContent = Math.ceil(player.hp);
  $('hpfill').style.width = (player.hp / player.maxHp) * 100 + '%';
  $('low').style.opacity = player.hp < player.maxHp * 0.35 ? 1 - player.hp / (player.maxHp * 0.35) : 0;
  $('ammo').innerHTML = `${g.mag}<span> / ${g.reserve === Infinity ? '∞' : g.reserve}</span>`;
  $('gname').textContent = g.w.name;
  $('reload').style.opacity = g.reload > 0 ? 1 : 0;
  $('slots').innerHTML = game.guns.map((x, i) => `<div class="${i === game.weapon ? 'cur' : ''} ${x.owned ? '' : 'lock'}">${i + 1} ${x.owned ? x.w.name : 'W' + x.w.unlock}</div>`).join('');
  if (boss) $('bossfill').style.width = (boss.hp / boss.maxHp) * 100 + '%';
}

// ---------------------------------------------------------------------
//  업데이트
// ---------------------------------------------------------------------
const _v = new THREE.Vector3(), _f = new THREE.Vector3(), _r = new THREE.Vector3();

function updatePlayer(dt) {
  _f.set(-Math.sin(player.yaw), 0, -Math.cos(player.yaw));
  _r.set(-_f.z, 0, _f.x);
  _v.set(0, 0, 0);
  if (keys.KeyW) _v.add(_f);
  if (keys.KeyS) _v.sub(_f);
  if (keys.KeyD) _v.add(_r);
  if (keys.KeyA) _v.sub(_r);
  const sprint = keys.ShiftLeft || keys.ShiftRight;
  if (_v.lengthSq() > 0) _v.normalize().multiplyScalar((sprint ? 9 : 5.8) * (1 + 0.08 * game.up.speed));
  const accel = player.onGround ? 12 : 3;
  player.vel.x += (_v.x - player.vel.x) * Math.min(1, accel * dt);
  player.vel.z += (_v.z - player.vel.z) * Math.min(1, accel * dt);
  player.pos.x += player.vel.x * dt;
  player.pos.z += player.vel.z * dt;
  if (keys.Space && player.onGround) { player.vy = 6.2; player.onGround = false; }
  player.vy -= 18 * dt;
  player.pos.y += player.vy * dt;
  if (player.pos.y <= 0) { player.pos.y = 0; player.vy = 0; player.onGround = true; }
  collide(player.pos, PLAYER_R);

  const speed = Math.hypot(player.vel.x, player.vel.z);
  if (player.onGround) player.bob += speed * dt * 1.6;
  const bobY = Math.sin(player.bob * 2) * 0.04 * Math.min(1, speed / 5);
  player.shake = Math.max(0, player.shake - dt * 3);
  const sh = player.shake * player.shake;
  camera.position.set(player.pos.x + rand(-sh, sh) * 0.15, player.pos.y + EYE + bobY, player.pos.z + rand(-sh, sh) * 0.15);
  camera.rotation.set(player.pitch + rand(-sh, sh) * 0.03, player.yaw, 0);

  // 총 흔들림 / 반동
  player.kick = Math.max(0, player.kick - dt * 6);
  const g = game.guns[game.weapon];
  const rl = g.reload > 0 ? Math.sin((1 - g.reload / g.w.reloadT) * Math.PI) : 0;
  gunRoot.position.set(0.24 + Math.sin(player.bob) * 0.012, -0.24 + bobY * 0.5 - rl * 0.18, -0.42 + player.kick * 0.09);
  gunRoot.rotation.set(player.kick * 0.25 - rl * 0.6, 0, rl * 0.3);
  const fl = gunModels[game.weapon].userData.fl;
  fl.material.opacity = Math.max(0, fl.material.opacity - dt * 25);
  muzzleLight.intensity = Math.max(0, muzzleLight.intensity - dt * 400);

  for (const gg of game.guns) {
    gg.cd = Math.max(0, gg.cd - dt);
    if (gg.reload > 0) {
      gg.reload -= dt;
      if (gg.reload <= 0) { const n = Math.min(gg.w.mag - gg.mag, gg.reserve); gg.mag += n; if (gg.reserve !== Infinity) gg.reserve -= n; gg.reload = 0; }
    }
  }
  if (mouseDown && g.w.auto) fire(false);

  crossSpread += ((speed > 1 ? 10 : 0) + (player.onGround ? 0 : 12) - crossSpread) * Math.min(1, dt * 8);
  const s = 6 + crossSpread;
  const c = $('cross').children;
  c[0].style.top = -s - 9 + 'px'; c[1].style.top = s + 'px'; c[2].style.left = -s - 9 + 'px'; c[3].style.left = s + 'px';
}

function updateZombies(dt) {
  const px = player.pos.x, pz = player.pos.z;
  for (const z of zombies) {
    const g = z.g, p = g.position;
    if (z.dead) {
      z.deadT += dt;
      if (!z.crawl) g.rotation.x = Math.max(-Math.PI / 2, -z.deadT * 5);
      p.y = z.deadT > 1.2 ? -(z.deadT - 1.2) * 1.2 : 0;
      continue;
    }
    // 땅에서 기어 나오기
    if (z.rise < 1) {
      z.rise = Math.min(1, z.rise + dt / 1.1);
      p.y = -2.2 * z.T.scale * (1 - z.rise) ** 2;
      if (Math.random() < 0.3) bleed(new THREE.Vector3(p.x + rand(-0.4, 0.4), 0.05, p.z + rand(-0.4, 0.4)), 1);
      continue;
    }
    if (z.type === 'boss') { if (updateBoss(z, dt)) return; continue; }
    const dx = px - p.x, dz = pz - p.z, dist = Math.hypot(dx, dz);
    let mx = dx / (dist || 1), mz = dz / (dist || 1);

    // 막혔을 때 옆으로 우회
    if (z.stuckT > 0) {
      z.stuckT -= dt;
      const tx = -mz * z.side, tz = mx * z.side;
      mx = mx * 0.3 + tx; mz = mz * 0.3 + tz;
      const l = Math.hypot(mx, mz); mx /= l; mz /= l;
    }
    // 서로 밀어내기
    for (const o of zombies) {
      if (o === z || o.dead || o.rise < 1) continue;
      const ox = p.x - o.g.position.x, oz = p.z - o.g.position.z, d = Math.hypot(ox, oz), min = z.r + o.r;
      if (d < min && d > 0.001) { mx += (ox / d) * (min - d) * 2; mz += (oz / d) * (min - d) * 2; }
    }

    let spd = z.speed;
    let free = false; // true면 거리와 상관없이 이동
    if (z.type === 'spitter') {
      // 7~12m 거리를 유지하며 옆으로 움직이다가 산을 뱉는다
      free = true;
      if (dist < 7) { mx = -mx; mz = -mz; }
      else if (dist < 12) { const tx = -dz / dist * z.side, tz = dx / dist * z.side; mx = tx * 0.8 + mx * 0.1; mz = tz * 0.8 + mz * 0.1; spd *= 0.6; if (Math.random() < dt * 0.3) z.side *= -1; }
      z.spitT -= dt;
      if (z.windup > 0) {
        spd = 0; z.windup -= dt;
        z.headP.rotation.x = -0.5;
        z.glow.emissiveIntensity = 4;
        if (z.windup <= 0) { spit(z); z.headP.rotation.x = 0; z.glow.emissiveIntensity = 1.5; }
      } else if (z.spitT <= 0 && dist < 18) {
        z.spitT = rand(2.6, 3.8);
        const hy = 1.7 * z.g.scale.x;
        if (lineClear(p.x, hy, p.z, player.pos.x, player.pos.y + 1.2, player.pos.z)) { z.windup = 0.6; sfx.gurgle(); }
        else z.spitT = 0.5;
      }
    } else if (z.type === 'exploder') {
      z.glow.emissiveIntensity = z.fuse > 0 ? (Math.sin(game.time * 40) > 0 ? 6 : 0.5) : 1.5 + Math.sin(game.time * 5 + z.phase);
      if (z.fuse < 0 && dist < 2.2) { z.fuse = 0.7; sfx.hiss(); }
      if (z.fuse > 0) {
        spd = 0; z.fuse -= dt;
        z.g.scale.setScalar(z.T.scale * (1 + (0.7 - z.fuse) * 0.25));
        if (z.fuse <= 0) {
          z.exploded = true; z.dead = true; z.deadT = 2.9; g.visible = false;
          explode(p.clone(), false);
          if (game.state !== 'play') return;
          continue;
        }
      }
    }
    const reach = 0.95 + z.r + PLAYER_R;
    const moveAmt = free || dist > reach - 0.25 ? spd * dt : 0;
    const bx = p.x, bz = p.z;
    p.x += mx * moveAmt; p.z += mz * moveAmt;
    collide(p, z.r);
    const moved = Math.hypot(p.x - bx, p.z - bz);
    if (moveAmt > 0 && moved < moveAmt * 0.35 && z.stuckT <= 0) { z.stuckT = rand(0.5, 1.2); if (Math.random() < 0.3) z.side *= -1; }

    g.rotation.y = Math.atan2(dx, dz);
    z.phase += dt * spd * 2.4;
    const sw = Math.sin(z.phase) * 0.7 * Math.min(1, moveAmt / (dt * 0.5 + 1e-6));
    z.legL.rotation.x = sw; z.legR.rotation.x = -sw;
    z.headP.rotation.z = Math.sin(z.phase * 0.5) * 0.15;

    // 공격
    z.attackCd -= dt;
    if (z.T.dmg > 0 && dist < reach && z.attackCd <= 0 && player.hp > 0) {
      z.attackCd = z.type === 'runner' || z.type === 'crawler' ? 0.7 : 1.1;
      z.attackAnim = 0.35;
      if (hurtPlayer(z.T.dmg)) return;
    }
    z.attackAnim = Math.max(0, z.attackAnim - dt);
    const atk = Math.sin((z.attackAnim / 0.35) * Math.PI);
    if (z.crawl) {
      // 팔로 바닥을 긁으며 전진
      z.armL.rotation.x = -1.2 + Math.sin(z.phase * 1.3) * 0.7 - atk * 0.6;
      z.armR.rotation.x = -1.2 - Math.sin(z.phase * 1.3) * 0.7 - atk * 0.6;
      g.position.y = Math.abs(Math.sin(z.phase * 1.3)) * 0.06;
    } else {
      z.armL.rotation.x = -1.35 + Math.sin(z.phase * 0.9) * 0.12 - atk * 0.9;
      z.armR.rotation.x = -1.35 + Math.cos(z.phase * 0.9) * 0.12 - atk * 0.9;
    }

    // 피격 번쩍임
    if (z.flash > 0) { z.flash -= dt; const e = z.flash > 0 ? 0.9 : 0; for (const m of z.mats) m.emissive.setScalar(e); }

    // 신음 소리
    z.groanT -= dt;
    if (z.groanT <= 0) { z.groanT = rand(3, 8); sfx.groan(clamp(1 - dist / 30, 0, 1) * 0.6, z.T.pitch); }
  }
  // 정리
  zombies = zombies.filter((z) => {
    if (z.dead && z.deadT > 3) { scene.remove(z.g); z.mats.forEach((m) => m.dispose()); return false; }
    return true;
  });
}

function updateWave(dt) {
  if (game.phase === 'break') {
    if (game.shopT > 0) { game.shopT -= dt; if (game.shopT <= 0) openShop(); }
    game.breakT -= dt;
    if (game.breakT <= 0) startWave();
    return;
  }
  const alive = zombies.filter((z) => !z.dead).length;
  game.spawnT -= dt;
  if (game.queue.length && game.spawnT <= 0 && alive < 14 + game.wave * 1.2) {
    spawnZombie(game.queue.shift());
    game.spawnT = Math.max(0.35, 1.5 - game.wave * 0.11);
  }
  if (!game.queue.length && alive === 0) endWave();
}

function updateFx(dt) {
  let n = 0;
  for (let i = 0; i < BLOOD_N; i++) {
    const b = bp[i];
    if (b.life > 0) {
      b.life -= dt; b.v.y -= 14 * dt; b.p.addScaledVector(b.v, dt);
      if (b.p.y < 0.03) { b.p.y = 0.03; b.v.set(0, 0, 0); }
      _s.setScalar(b.s * Math.min(1, b.life * 3));
    } else _s.setScalar(0);
    _m.compose(b.p, _q, _s);
    blood.setMatrixAt(i, _m);
    n++;
  }
  blood.instanceMatrix.needsUpdate = true;
  for (let i = sparks.length - 1; i >= 0; i--) {
    const s = sparks[i];
    s.life -= dt; s.v.y -= 12 * dt; s.m.position.addScaledVector(s.v, dt);
    if (s.life <= 0) { scene.remove(s.m); sparks.splice(i, 1); }
  }
  for (let i = tracers.length - 1; i >= 0; i--) {
    const t = tracers[i];
    t.life -= dt; t.l.material.opacity = t.life / 0.06 * 0.8;
    if (t.life <= 0) { scene.remove(t.l); t.l.geometry.dispose(); t.l.material.dispose(); tracers.splice(i, 1); }
  }
  for (let i = pickups.length - 1; i >= 0; i--) {
    const p = pickups[i];
    p.t += dt; p.life -= dt;
    p.g.rotation.y += dt * 1.8;
    p.g.position.y = 0.45 + Math.sin(p.t * 3) * 0.1;
    const close = Math.hypot(p.g.position.x - player.pos.x, p.g.position.z - player.pos.z) < 1.3;
    let take = false;
    if (close && p.type === 'health' && player.hp < player.maxHp) { player.hp = Math.min(player.maxHp, player.hp + 30); take = true; message('체력 +30'); }
    if (close && p.type === 'ammo') {
      const got = [];
      for (const g of game.guns) if (g.owned && g.w.reserve !== Infinity) { const a = g.w.id === 'shotgun' ? 8 : 30; g.reserve += a; got.push(`${g.w.name} +${a}`); }
      take = got.length > 0; if (take) message(got.join(' · '));
    }
    if (take) sfx.pickup();
    if (take || p.life <= 0) { scene.remove(p.g); pickups.splice(i, 1); }
  }
  dust.rotation.y += dt * 0.01;

  if (hitTimer > 0) { hitTimer -= dt; if (hitTimer <= 0) $('hit').style.opacity = 0; }
  if (vigT > 0) { vigT -= dt; if (vigT <= 0) $('vig').style.opacity = 0; }
  if (bannerTimer > 0) { bannerTimer -= dt; if (bannerTimer <= 0) $('banner').style.opacity = 0; }
  if (msgTimer > 0) { msgTimer -= dt; if (msgTimer <= 0) $('msg').style.opacity = 0; }
}

// 메뉴 화면용 카메라 (천천히 회전)
function menuCam(t) {
  camera.position.set(Math.cos(t * 0.05) * 20, 4, Math.sin(t * 0.05) * 20);
  camera.lookAt(0, 1, 0);
}

// ---------------------------------------------------------------------
//  루프
// ---------------------------------------------------------------------
let last = performance.now();
function loop() {
  const now = performance.now();
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  game.time += dt;
  if (game.state === 'play' && !game.paused && !game.shopOpen) {
    updatePlayer(dt);
    updateWave(dt);
    updateZombies(dt);
    if (game.state === 'play') updateAcid(dt);
    updateFx(dt);
    if (game.state === 'play') updateHud();
  } else if (game.state === 'menu') {
    menuCam(game.time);
  }
  renderer.render(scene, camera);
  requestAnimationFrame(loop);
}

// 메뉴 배경용 좀비 몇 마리
for (let i = 0; i < 6; i++) {
  const z = makeZombie(['brute', 'exploder', 'spitter', 'runner', 'walker', 'crawler'][i], 1);
  z.g.position.set(rand(-8, 8), 0, rand(-8, 8)); z.g.rotation.y = rand(0, 6);
  scene.add(z.g); zombies.push(z); z.rise = 1;
}
game.guns = WEAPONS.map((w) => ({ w, mag: w.mag, reserve: w.reserve, cd: 0, reload: 0, lv: 0, owned: w.unlock <= 1 }));

// 디버그/테스트 훅
window.__game = { game, player, zombies: () => zombies, startWave, spawnZombie, finish, puddles, acidShots, shocks };

loop();
