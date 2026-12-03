// Cinder Loop GP — an original top-down circuit racer.
// One closed circuit fills the screen: drive three laps against three rival
// cars, hit every checkpoint, and cross the chequered finish line to win.
// Controls: arrow keys or WASD to drive, Enter/click to start, R to restart,
// M to mute. Plain canvas, no libraries, no network requests.

const W = 1280;
const H = 800;
const TRACK_W = 118;
const LAPS = 3;
const SECTORS = 8;

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');

const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');
const SEED = Number(params.get('seed') || 7) || 7;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(SEED);

// ---------- track geometry ----------
const CTRL = [
  [220, 640], [420, 682], [640, 662], [840, 682], [1020, 622], [1082, 502],
  [1002, 402], [1082, 302], [1022, 192], [842, 152], [642, 192], [442, 152],
  [262, 192], [182, 302], [262, 402], [182, 522],
];

function catmull(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return [
    0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
    0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
  ];
}

const CENTER = [];
{
  const n = CTRL.length;
  const per = 28;
  for (let i = 0; i < n; i++) {
    const p0 = CTRL[(i - 1 + n) % n], p1 = CTRL[i], p2 = CTRL[(i + 1) % n], p3 = CTRL[(i + 2) % n];
    for (let j = 0; j < per; j++) CENTER.push(catmull(p0, p1, p2, p3, j / per));
  }
}
const NPTS = CENTER.length;
const SEG_LEN = [];
const CUM = [0];
for (let i = 0; i < NPTS; i++) {
  const a = CENTER[i], b = CENTER[(i + 1) % NPTS];
  const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
  SEG_LEN.push(d);
  CUM.push(CUM[i] + d);
}
const TRACK_LEN = CUM[NPTS];
// curvature-based target speed per point (px/s)
const TARGET_SPEED = [];
for (let i = 0; i < NPTS; i++) {
  const a = CENTER[(i - 6 + NPTS) % NPTS], b = CENTER[i], c = CENTER[(i + 6) % NPTS];
  const v1 = [b[0] - a[0], b[1] - a[1]], v2 = [c[0] - b[0], c[1] - b[1]];
  const cross = Math.abs(v1[0] * v2[1] - v1[1] * v2[0]);
  const dot = v1[0] * v2[0] + v1[1] * v2[1];
  const ang = Math.atan2(cross, dot);
  TARGET_SPEED.push(Math.max(150, 345 - ang * 420));
}

function pointAt(s) {
  s = ((s % TRACK_LEN) + TRACK_LEN) % TRACK_LEN;
  let lo = 0, hi = NPTS;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (CUM[mid + 1] < s) lo = mid + 1; else hi = mid;
  }
  const i = lo % NPTS;
  const seg = SEG_LEN[i] || 1;
  const t = (s - CUM[i]) / seg;
  const a = CENTER[i], b = CENTER[(i + 1) % NPTS];
  const x = a[0] + (b[0] - a[0]) * t;
  const y = a[1] + (b[1] - a[1]) * t;
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
  return { x, y, ang, idx: i };
}

function nearestS(x, y, hintIdx) {
  let best = Infinity, bestI = 0;
  const search = (i) => {
    const p = CENTER[i];
    const d = (p[0] - x) * (p[0] - x) + (p[1] - y) * (p[1] - y);
    if (d < best) { best = d; bestI = i; }
  };
  if (hintIdx === undefined) {
    for (let i = 0; i < NPTS; i++) search(i);
  } else {
    for (let k = -40; k <= 40; k++) search(((hintIdx + k) % NPTS + NPTS) % NPTS);
    if (best > 200 * 200) for (let i = 0; i < NPTS; i++) search(i);
  }
  return { s: CUM[bestI], dist: Math.sqrt(best), idx: bestI };
}

// scenery (seeded, fixed per seed)
const TREES = [];
for (let i = 0; i < 90; i++) {
  const x = 30 + rng() * (W - 60), y = 110 + rng() * (H - 140);
  if (nearestS(x, y).dist < TRACK_W * 0.85) continue;
  TREES.push({ x, y, r: 9 + rng() * 12, tone: rng() });
}

// ---------- cars ----------
function makeCar(name, color, dark, isPlayer, skill, lane) {
  return {
    name, color, dark, isPlayer, skill, lane,
    x: 0, y: 0, ang: 0, vx: 0, vy: 0, speed: 0,
    idx: 0, s: 0, dist: 0, offTrack: false,
    lap: 1, sector: 0, sectorsHit: new Set([0]),
    lapStart: 0, lastLap: null, bestLap: null, total: 0,
    finished: false, finishTime: null, progress: 0, place: 4,
  };
}
let cars = [];
let player = null;

function resetRace() {
  cars = [
    makeCar('YOU', '#ff8c1a', '#9a4d00', true, 1, 0),
    makeCar('VEX', '#3f8cff', '#174a8a', false, 0.97, -22),
    makeCar('MIRA', '#b45cff', '#5d2494', false, 0.94, 22),
    makeCar('JUNO', '#2fd4b6', '#0f6e5c', false, 0.91, -8),
  ];
  player = cars[0];
  // grid: two columns behind the finish line (s = 0)
  const slots = [[-46, -26], [-46, 26], [-96, -26], [-96, 26]];
  cars.forEach((car, i) => {
    const [back, side] = slots[i];
    const p = pointAt(back);
    const nx = Math.cos(p.ang + Math.PI / 2), ny = Math.sin(p.ang + Math.PI / 2);
    car.x = p.x + nx * side; car.y = p.y + ny * side;
    car.ang = p.ang; car.vx = 0; car.vy = 0; car.speed = 0;
    car.idx = p.idx; car.s = CUM[p.idx];
    car.lap = 1; car.sector = 0; car.sectorsHit = new Set([0]);
    car.lapStart = 0; car.lastLap = null; car.bestLap = null; car.total = 0;
    car.finished = false; car.finishTime = null; car.progress = back;
  });
  raceTime = 0;
  countdown = 3.2;
  mode = 'countdown';
  announce('Race starting. Three laps.');
}

// ---------- state ----------
let mode = 'title'; // title | countdown | race | finish
let raceTime = 0;
let countdown = 0;
let muted = false;
let audio = null;
let engineOsc = null;
let engineGain = null;

const keys = new Set();
addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  keys.add(k);
  if (k === 'm') { muted = !muted; if (engineGain) engineGain.gain.value = muted ? 0 : 0.04; }
  if ((k === 'enter' || k === ' ') && mode === 'title') { ensureAudio(); resetRace(); }
  if ((k === 'enter' || k === 'r') && mode === 'finish') { ensureAudio(); resetRace(); }
  if (k === 'r' && (mode === 'race' || mode === 'countdown')) resetRace();
});
addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
canvas.addEventListener('pointerdown', () => {
  ensureAudio();
  if (mode === 'title' || mode === 'finish') resetRace();
});

function announce(text) { if (statusEl) statusEl.textContent = text; }
function ensureAudio() {
  if (audio || SHOT) return;
  try {
    audio = new (window.AudioContext || window.webkitAudioContext)();
    engineOsc = audio.createOscillator();
    engineGain = audio.createGain();
    engineOsc.type = 'sawtooth';
    engineOsc.frequency.value = 60;
    engineGain.gain.value = muted ? 0 : 0.035;
    const filter = audio.createBiquadFilter();
    filter.type = 'lowpass'; filter.frequency.value = 500;
    engineOsc.connect(filter); filter.connect(engineGain); engineGain.connect(audio.destination);
    engineOsc.start();
  } catch { audio = null; }
}
function beep(freq, dur, delay = 0) {
  if (!audio || muted) return;
  const t = audio.currentTime + delay;
  const o = audio.createOscillator(), g = audio.createGain();
  o.type = 'square'; o.frequency.value = freq;
  g.gain.setValueAtTime(0.08, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g); g.connect(audio.destination);
  o.start(t); o.stop(t + dur);
}

function fmtTime(sec) {
  if (sec === null || sec === undefined) return '--:--.-';
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}

// ---------- simulation ----------
function updateCar(car, dt, input) {
  const fwdX = Math.cos(car.ang), fwdY = Math.sin(car.ang);
  const fwdSpeed = car.vx * fwdX + car.vy * fwdY;
  const maxFwd = car.offTrack ? 155 : 345;
  let accel = 0;
  if (input.up) accel = 275;
  if (input.down) accel = fwdSpeed > 8 ? -320 : -130;
  car.vx += fwdX * accel * dt;
  car.vy += fwdY * accel * dt;
  // grip: kill lateral slide, keep forward motion
  const latX = -fwdY, latY = fwdX;
  const latSpeed = car.vx * latX + car.vy * latY;
  car.vx -= latX * latSpeed * Math.min(1, 7 * dt);
  car.vy -= latY * latSpeed * Math.min(1, 7 * dt);
  // drag
  const drag = car.offTrack ? 1.15 : 0.32;
  car.vx -= car.vx * drag * dt;
  car.vy -= car.vy * drag * dt;
  // cap forward speed
  const fs2 = car.vx * fwdX + car.vy * fwdY;
  if (fs2 > maxFwd) {
    const excess = fs2 - maxFwd;
    car.vx -= fwdX * excess; car.vy -= fwdY * excess;
  }
  if (fs2 < -95) {
    const excess = fs2 + 95;
    car.vx -= fwdX * excess; car.vy -= fwdY * excess;
  }
  // steering scales with speed
  const steerPower = 2.7 * Math.min(1, Math.abs(fs2) / 130) * (fs2 < 0 ? -1 : 1);
  if (input.left) car.ang -= steerPower * dt;
  if (input.right) car.ang += steerPower * dt;
  car.x += car.vx * dt;
  car.y += car.vy * dt;
  car.x = Math.max(16, Math.min(W - 16, car.x));
  car.y = Math.max(96, Math.min(H - 16, car.y));
  car.speed = Math.hypot(car.vx, car.vy);

  const near = nearestS(car.x, car.y, car.idx);
  car.idx = near.idx; car.s = near.s; car.dist = near.dist;
  car.offTrack = near.dist > TRACK_W / 2;

  const sector = Math.floor((near.s / TRACK_LEN) * SECTORS) % SECTORS;
  car.sectorsHit.add(sector);
  // lap crossing: sector wraps 7 -> 0 with every sector visited
  if (car.sector === SECTORS - 1 && sector === 0 && car.sectorsHit.size >= SECTORS && !car.finished) {
    const lapTime = raceTime - car.lapStart;
    car.lastLap = lapTime;
    if (car.bestLap === null || lapTime < car.bestLap) car.bestLap = lapTime;
    car.lapStart = raceTime;
    car.sectorsHit = new Set([0]);
    if (car.lap >= LAPS) {
      car.finished = true;
      car.finishTime = raceTime;
      if (car.isPlayer) {
        mode = 'finish';
        announce(`Finished in ${fmtTime(raceTime)}. Position ${car.place}.`);
        beep(660, 0.14); beep(880, 0.14, 0.16); beep(1320, 0.3, 0.32);
      }
    } else {
      car.lap += 1;
      if (car.isPlayer) announce(`Lap ${car.lap} of ${LAPS}. Last lap ${fmtTime(lapTime)}.`);
    }
  }
  car.sector = sector;
  car.progress = (car.lap - 1) * TRACK_LEN + near.s + (car.finished ? TRACK_LEN : 0);
}

function aiInput(car) {
  const look = 52 + car.speed * 0.55;
  const target = pointAt(car.s + look);
  const nx = Math.cos(target.ang + Math.PI / 2), ny = Math.sin(target.ang + Math.PI / 2);
  const tx = target.x + nx * car.lane, ty = target.y + ny * car.lane;
  let want = Math.atan2(ty - car.y, tx - car.x);
  let diff = want - car.ang;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  const ahead = pointAt(car.s + 90);
  const targetSpeed = TARGET_SPEED[ahead.idx] * car.skill * (car.offTrack ? 0.55 : 1);
  return {
    up: car.speed < targetSpeed,
    down: car.speed > targetSpeed + 55,
    left: diff < -0.06,
    right: diff > 0.06,
  };
}

function playerInput() {
  if (SHOT === 'play' || SHOT === 'end') {
    // autopilot for screenshots: drive like a rival, a touch quicker
    const saved = player.skill;
    player.skill = 1.02;
    const inp = aiInput(player);
    player.skill = saved;
    return inp;
  }
  return {
    up: keys.has('arrowup') || keys.has('w'),
    down: keys.has('arrowdown') || keys.has('s'),
    left: keys.has('arrowleft') || keys.has('a'),
    right: keys.has('arrowright') || keys.has('d'),
  };
}

function step(dt) {
  if (mode === 'countdown') {
    countdown -= dt;
    if (countdown <= 0) { mode = 'race'; announce('Go!'); beep(990, 0.25); }
    return;
  }
  if (mode !== 'race') return;
  raceTime += dt;
  for (const car of cars) {
    if (car.finished) continue;
    updateCar(car, dt, car.isPlayer ? playerInput() : aiInput(car));
  }
  const sorted = [...cars].sort((a, b) => {
    if (a.finished && b.finished) return a.finishTime - b.finishTime;
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.progress - a.progress;
  });
  sorted.forEach((car, i) => { car.place = i + 1; });
  if (engineOsc && !muted) {
    engineOsc.frequency.value = 55 + player.speed * 0.55;
  }
  if (cars.every((c) => c.finished) && mode === 'race') mode = 'finish';
}

// ---------- rendering ----------
function drawTrack() {
  // grass with mow stripes
  ctx.fillStyle = '#2e7d3f';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(255,255,255,0.045)';
  for (let x = 0; x < W; x += 128) ctx.fillRect(x, 0, 64, H);
  // kerb base (wide white, then asphalt leaves red/white feel via dashes)
  const path = () => {
    ctx.beginPath();
    ctx.moveTo(CENTER[0][0], CENTER[0][1]);
    for (let i = 1; i < NPTS; i++) ctx.lineTo(CENTER[i][0], CENTER[i][1]);
    ctx.closePath();
  };
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  path(); ctx.strokeStyle = '#e8e8e8'; ctx.lineWidth = TRACK_W + 14; ctx.stroke();
  path(); ctx.strokeStyle = '#c73e2e'; ctx.lineWidth = TRACK_W + 8; ctx.setLineDash([26, 26]); ctx.stroke(); ctx.setLineDash([]);
  path(); ctx.strokeStyle = '#3a3f47'; ctx.lineWidth = TRACK_W; ctx.stroke();
  path(); ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 3; ctx.setLineDash([18, 22]); ctx.stroke(); ctx.setLineDash([]);
  // start / finish chequered band at s=0
  const p0 = pointAt(0);
  ctx.save();
  ctx.translate(p0.x, p0.y);
  ctx.rotate(p0.ang);
  const sq = 11;
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < Math.floor(TRACK_W / sq); c++) {
      ctx.fillStyle = (r + c) % 2 ? '#111' : '#fff';
      ctx.fillRect(-sq + r * sq, -TRACK_W / 2 + c * sq, sq, sq);
    }
  }
  ctx.restore();
  // sector markers (subtle posts)
  ctx.fillStyle = '#ffd23f';
  for (let k = 1; k < SECTORS; k++) {
    const p = pointAt((TRACK_LEN / SECTORS) * k);
    const nx = Math.cos(p.ang + Math.PI / 2), ny = Math.sin(p.ang + Math.PI / 2);
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(p.x + nx * side * (TRACK_W / 2 + 8), p.y + ny * side * (TRACK_W / 2 + 8), 5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // trees
  for (const t of TREES) {
    ctx.fillStyle = t.tone > 0.5 ? '#1f5c2c' : '#256b34';
    ctx.beginPath(); ctx.arc(t.x, t.y, t.r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.10)';
    ctx.beginPath(); ctx.arc(t.x - t.r * 0.3, t.y - t.r * 0.3, t.r * 0.45, 0, Math.PI * 2); ctx.fill();
  }
  // grandstand block near the start straight
  ctx.fillStyle = '#d8dde6';
  ctx.fillRect(520, 716, 240, 34);
  ctx.fillStyle = '#8b93a3';
  for (let i = 0; i < 12; i++) ctx.fillRect(528 + i * 19, 724, 12, 18);
  ctx.fillStyle = '#22304a';
  ctx.font = 'bold 12px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('CINDER LOOP GRANDSTAND', 640, 733);
}

function drawCar(car) {
  ctx.save();
  ctx.translate(car.x, car.y);
  ctx.rotate(car.ang);
  // shadow
  ctx.fillStyle = 'rgba(0,0,0,0.30)';
  ctx.fillRect(-17, -8, 36, 19);
  // wheels
  ctx.fillStyle = '#14161a';
  for (const [wx, wy] of [[11, -11], [11, 8], [-13, -11], [-13, 8]]) ctx.fillRect(wx, wy, 9, 5);
  // body
  ctx.fillStyle = car.color;
  ctx.beginPath();
  ctx.roundRect(-19, -9, 38, 18, 6);
  ctx.fill();
  ctx.fillStyle = car.dark;
  ctx.beginPath();
  ctx.roundRect(-6, -6, 13, 12, 3);
  ctx.fill();
  // nose stripe + number
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.fillRect(8, -2, 10, 4);
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 9px system-ui, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(car.isPlayer ? '1' : String(cars.indexOf(car) + 1), -11, 0);
  ctx.restore();
  if (car.isPlayer) {
    ctx.fillStyle = '#ffd23f';
    ctx.beginPath();
    ctx.moveTo(car.x - 7, car.y - 30);
    ctx.lineTo(car.x + 7, car.y - 30);
    ctx.lineTo(car.x, car.y - 21);
    ctx.closePath(); ctx.fill();
  }
}

function panel(x, y, w, h, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 12); ctx.fill();
}

function drawHUD() {
  panel(14, 12, W - 28, 66, 'rgba(10,18,32,0.88)');
  ctx.textBaseline = 'middle';
  const kmh = Math.round(player.speed * 0.56);
  const items = [
    ['LAP', `${Math.min(player.lap, LAPS)}/${LAPS}`],
    ['POS', `${player.place}/4`],
    ['SPEED', `${kmh} km/h`],
    ['TIME', fmtTime(raceTime)],
    ['BEST LAP', fmtTime(player.bestLap)],
  ];
  let x = 36;
  for (const [label, value] of items) {
    ctx.fillStyle = '#8fb4e8';
    ctx.font = 'bold 12px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(label, x, 30);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 27px system-ui, sans-serif';
    ctx.fillText(value, x, 56);
    x += label === 'SPEED' ? 240 : 205;
  }
  // speed bar
  const bw = 180;
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  ctx.fillRect(W - 36 - bw, 46, bw, 12);
  ctx.fillStyle = player.offTrack ? '#ff9f2e' : '#37d67a';
  ctx.fillRect(W - 36 - bw, 46, bw * Math.min(1, player.speed / 345), 12);
  ctx.fillStyle = '#8fb4e8';
  ctx.font = 'bold 12px system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(player.offTrack ? 'OFF TRACK — GRASS!' : 'THROTTLE', W - 36, 30);
  // lap progress
  const prog = ((player.s / TRACK_LEN) % 1 + 1) % 1;
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  ctx.fillRect(36, 84, W - 72, 6);
  ctx.fillStyle = '#ffd23f';
  ctx.fillRect(36, 84, (W - 72) * prog, 6);
}

function drawTitle() {
  panel(305, 250, 670, 300, 'rgba(10,18,32,0.92)');
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffd23f';
  ctx.font = 'bold 54px system-ui, sans-serif';
  ctx.fillText('CINDER LOOP GP', W / 2, 310);
  ctx.fillStyle = '#dbe7ff';
  ctx.font = '20px system-ui, sans-serif';
  ctx.fillText('Three laps. Four cars. One chequered flag.', W / 2, 352);
  ctx.font = '17px system-ui, sans-serif';
  ctx.fillStyle = '#9fb6d9';
  ctx.fillText('Drive: Arrow keys or WASD  •  Start: Enter or click  •  Restart: R  •  Mute: M', W / 2, 392);
  ctx.fillText('Stay on the asphalt — grass kills your speed.', W / 2, 420);
  ctx.fillStyle = '#37d67a';
  ctx.font = 'bold 22px system-ui, sans-serif';
  ctx.fillText('▶  CLICK OR PRESS ENTER TO RACE', W / 2, 478);
}

function drawFinish() {
  panel(340, 190, 600, 400, 'rgba(10,18,32,0.94)');
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffd23f';
  ctx.font = 'bold 44px system-ui, sans-serif';
  ctx.fillText('🏁 FINISH', W / 2, 240);
  const sorted = [...cars].sort((a, b) => {
    const fa = a.finishTime ?? Infinity, fb = b.finishTime ?? Infinity;
    if (fa !== fb) return fa - fb;
    return b.progress - a.progress;
  });
  ctx.font = 'bold 19px system-ui, sans-serif';
  let y = 300;
  sorted.forEach((car, i) => {
    ctx.fillStyle = car.isPlayer ? '#ffd23f' : '#dbe7ff';
    ctx.textAlign = 'left';
    ctx.fillText(`${i + 1}.  ${car.name}`, 420, y);
    ctx.textAlign = 'right';
    ctx.fillText(car.finishTime !== null ? fmtTime(car.finishTime) : 'DNF', 860, y);
    y += 38;
  });
  ctx.textAlign = 'center';
  ctx.fillStyle = '#9fb6d9';
  ctx.font = '18px system-ui, sans-serif';
  ctx.fillText(`Your best lap: ${fmtTime(player.bestLap)}  •  Total: ${fmtTime(player.finishTime ?? raceTime)}`, W / 2, y + 14);
  ctx.fillStyle = '#37d67a';
  ctx.font = 'bold 21px system-ui, sans-serif';
  ctx.fillText('ENTER OR CLICK TO RACE AGAIN', W / 2, y + 58);
}

function render() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#0d1f16';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const scale = Math.min(canvas.width / W, canvas.height / H);
  const ox = (canvas.width - W * scale) / 2;
  const oy = (canvas.height - H * scale) / 2;
  ctx.setTransform(scale, 0, 0, scale, ox, oy);
  drawTrack();
  // cars sorted so the player draws last (on top)
  for (const car of cars) if (!car.isPlayer) drawCar(car);
  if (player) drawCar(player);
  drawHUD();
  if (mode === 'title') drawTitle();
  if (mode === 'countdown') {
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(10,18,32,0.55)';
    ctx.fillRect(0, 300, W, 170);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 110px system-ui, sans-serif';
    ctx.fillText(countdown > 0.4 ? String(Math.ceil(countdown - 0.2)) : 'GO!', W / 2, 385);
  }
  if (mode === 'finish') drawFinish();
  if (mode === 'race' && player.offTrack) {
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ff9f2e';
    ctx.font = 'bold 20px system-ui, sans-serif';
    ctx.fillText('⚠ OFF TRACK', W / 2, 112);
  }
}

function resize() {
  canvas.width = innerWidth;
  canvas.height = innerHeight;
}
addEventListener('resize', resize);
resize();

// ---------- boot & shot modes ----------
resetRace();
mode = 'title';

if (SHOT === 'start') {
  mode = 'title';
} else if (SHOT === 'play' || SHOT === 'end') {
  resetRace();
  mode = 'race';
  countdown = 0;
  const dt = 1 / 60;
  const target = SHOT === 'play' ? 62 : 400;
  let t = 0;
  while (t < target) {
    if (SHOT === 'end') {
      // keep racing until every car finishes so the results table is complete
      if (mode === 'finish' && cars.every((c) => c.finished)) break;
      if (mode === 'finish') mode = 'race';
    } else if (mode !== 'race') break;
    step(dt);
    t += dt;
    if (SHOT === 'play' && player.lap >= 2 && player.s > TRACK_LEN * 0.45) break;
  }
  if (SHOT === 'play' && mode === 'finish') mode = 'race';
  if (SHOT === 'end') mode = 'finish';
}

window.__game = {
  get mode() { return mode; },
  get lap() { return player ? player.lap : 0; },
  get speed() { return player ? Math.round(player.speed * 0.56) : 0; },
  get place() { return player ? player.place : 0; },
  get time() { return raceTime; },
  get cars() { return cars.length; },
};

let last = performance.now();
let acc = 0;
function frame(now) {
  requestAnimationFrame(frame);
  if (SHOT) { render(); return; }
  let dt = (now - last) / 1000;
  last = now;
  if (dt > 0.25) dt = 0.25;
  acc += dt;
  const stepDt = 1 / 60;
  while (acc >= stepDt) {
    step(stepDt);
    acc -= stepDt;
  }
  render();
}
requestAnimationFrame(frame);
