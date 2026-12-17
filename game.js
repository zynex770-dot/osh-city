/* =====================================================================
   OSH CITY  –  a 2D crane / tower-stacking arcade game (HTML5 Canvas)
   No backend, no real money – just points, multipliers and a best record.
   ===================================================================== */
(() => {
'use strict';

/* ------------------------------------------------------------------ */
/*  helpers                                                           */
/* ------------------------------------------------------------------ */
const $ = id => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);
const TAU = Math.PI * 2;

function rr(c, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}
function mix(c1, c2, t) {
  return `rgb(${Math.round(lerp(c1[0], c2[0], t))},${Math.round(lerp(c1[1], c2[1], t))},${Math.round(lerp(c1[2], c2[2], t))})`;
}
function mulberry(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const fmt = n => n >= 1e9 ? n.toExponential(2).replace('+', '') : Math.round(n).toLocaleString('en-US');
const fmtMult = v => v < 100 ? v.toFixed(2) : v < 1000 ? v.toFixed(1) : v.toFixed(0);

const store = {
  get(k, d) { try { const v = localStorage.getItem('oshcity.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('oshcity.' + k, JSON.stringify(v)); } catch (e) { /* ignore */ } }
};

/* ------------------------------------------------------------------ */
/*  constants                                                         */
/* ------------------------------------------------------------------ */
const canvas = $('game');
const ctx = canvas.getContext('2d');

const W = 480, H = 600;                 // logical canvas size
const GROUND = 522;                     // y where buildings stand
const PLAZA_TOP = GROUND - 46;
const BASE_W = 150, BASE_H = 100;
const FLOOR_H = 64;
const TOP_SCREEN = GROUND - BASE_H;     // where the top of the tower sits on screen
const PIVOT_X = W / 2, PIVOT_Y = -240;  // crane trolley (off screen)
const ROPE = 260, HOOK_GAP = 34;
const HANG_D = ROPE + HOOK_GAP + FLOOR_H / 2;
const GRAVITY = 1700;
const MIN_OVERLAP = 12;
const LADDER_Y = 250;

const DIFFS = {
  easy:   { amp: 0.26, speed: 1.55, tol: 11, ramp: 0.010 },
  medium: { amp: 0.32, speed: 2.05, tol: 8,  ramp: 0.015 },
  hard:   { amp: 0.39, speed: 2.65, tol: 6,  ramp: 0.020 }
};

const STYLES = [
  { c1: '#ffcf4d', c2: '#f0a216', frame: '#2f5fa8' },
  { c1: '#cf5a40', c2: '#a23c2a', frame: '#2a4f86', brick: true },
  { c1: '#ffa7c5', c2: '#f0709f', frame: '#365d9a' },
  { c1: '#86e6c4', c2: '#41bf98', frame: '#2d5b86' },
  { c1: '#9ccaff', c2: '#5c95e8', frame: '#27478a' },
  { c1: '#cbaaff', c2: '#9170de', frame: '#3a4a8e' },
  { c1: '#ffb56e', c2: '#ee7d2c', frame: '#2e5489' },
  { c1: '#cdee74', c2: '#8ec43f', frame: '#2b5a7e' }
];

const mult = n => n <= 0 ? 1 : 1.12 * Math.pow(1.143, n - 1);

/* ------------------------------------------------------------------ */
/*  sound (WebAudio, synthesised – no files needed)                   */
/* ------------------------------------------------------------------ */
const Sound = {
  ctx: null, master: null, noiseBuf: null,
  muted: store.get('muted', false),
  init() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try {
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.6;
        this.master.connect(this.ctx.destination);
        const len = this.ctx.sampleRate;
        this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const d = this.noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      } catch (e) { this.ctx = null; return; }
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  },
  tone(f, dur, o = {}) {
    if (!this.ctx || this.muted) return;
    const { type = 'sine', vol = 0.25, to = null, delay = 0, attack = 0.005 } = o;
    const t = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator(), g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f, t);
    if (to) osc.frequency.exponentialRampToValueAtTime(Math.max(1, to), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g); g.connect(this.master);
    osc.start(t); osc.stop(t + dur + 0.03);
  },
  noise(dur, o = {}) {
    if (!this.ctx || this.muted) return;
    const { vol = 0.2, freq = 800, type = 'lowpass', to = null, delay = 0 } = o;
    const t = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const fl = this.ctx.createBiquadFilter();
    fl.type = type;
    fl.frequency.setValueAtTime(freq, t);
    if (to) fl.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(fl); fl.connect(g); g.connect(this.master);
    src.start(t, Math.random() * 0.5); src.stop(t + dur + 0.03);
  },
  click() { this.tone(660, 0.06, { type: 'square', vol: 0.05 }); },
  start() { [0, 4, 7].forEach((s, i) => this.tone(392 * Math.pow(1.0595, s), 0.14, { type: 'triangle', vol: 0.15, delay: i * 0.07 })); },
  drop() {
    this.noise(0.32, { type: 'bandpass', freq: 2000, to: 320, vol: 0.12 });
    this.tone(540, 0.26, { type: 'triangle', to: 170, vol: 0.07 });
  },
  land(s = 1) {
    this.tone(150, 0.24, { to: 42, vol: 0.55 * s });
    this.noise(0.2, { freq: 1000, to: 180, vol: 0.28 * s });
    this.tone(90, 0.12, { type: 'square', vol: 0.05 * s, to: 50, delay: 0.02 });
  },
  perfect(c) {
    const base = 523.25 * Math.pow(1.0595, Math.min(c, 9));
    [0, 4, 7, 12].forEach((s, i) => this.tone(base * Math.pow(1.0595, s), 0.3, { type: 'triangle', vol: 0.17, delay: i * 0.06 }));
    this.tone(base * 2, 0.5, { type: 'sine', vol: 0.06, delay: 0.2 });
  },
  crash() {
    this.tone(320, 0.7, { type: 'sawtooth', to: 50, vol: 0.2 });
    this.noise(0.9, { freq: 1400, to: 80, vol: 0.45 });
    this.tone(70, 0.5, { to: 30, vol: 0.5, delay: 0.15 });
  },
  bank() {
    [0, 4, 7, 12, 16].forEach((s, i) => this.tone(659.25 * Math.pow(1.0595, s), 0.22, { type: 'square', vol: 0.07, delay: i * 0.075 }));
    this.tone(1318, 0.4, { type: 'triangle', vol: 0.1, delay: 0.4 });
  },
  record() { [0, 3, 7, 10, 12].forEach((s, i) => this.tone(587.33 * Math.pow(1.0595, s), 0.25, { type: 'triangle', vol: 0.12, delay: 0.5 + i * 0.09 })); }
};

/* ------------------------------------------------------------------ */
/*  state                                                             */
/* ------------------------------------------------------------------ */
const S = {
  mode: 'menu',                       // menu | playing | over
  diff: store.get('diff', 'medium'),
  best: store.get('best', 0),
  bestFloors: store.get('bestFloors', 0),
  time: 0, phase: 0, theta: 0,
  floors: [], falling: null, debris: [], particles: [], popups: [],
  hang: { floor: true, off: -260, target: 0, style: 0, w: BASE_W },
  cam: 0, camTarget: 0,
  score: 0, dispScore: 0, count: 0, combo: 0, perfects: 0,
  shake: 0, wobble: 0, flash: 0, redFlash: 0,
  ladderAnim: 0, spawnTimer: 0,
  mood: 'idle', moodT: 0,
  over: null, overTimer: 0, overAt: 0,
  styleStart: 0
};
if (!DIFFS[S.diff]) S.diff = 'medium';

const styleFor = k => (S.styleStart + k) % STYLES.length;
const topFloor = () => S.floors[S.floors.length - 1];

function resetRun() {
  S.floors = [{ cx: W / 2, w: BASE_W, top: GROUND - BASE_H, base: true, sq: 0 }];
  S.falling = null; S.debris = []; S.particles = []; S.popups = [];
  S.score = 0; S.dispScore = 0; S.count = 0; S.combo = 0; S.perfects = 0;
  S.cam = 0; S.camTarget = 0; S.wobble = 0; S.shake = 0;
  S.over = null; S.overTimer = 0; S.spawnTimer = 0; S.ladderAnim = 0;
  S.mood = 'idle'; S.moodT = 0;
  S.styleStart = Math.floor(Math.random() * STYLES.length);
  S.hang = { floor: true, off: -260, target: 0, style: styleFor(1), w: BASE_W };
}

/* ------------------------------------------------------------------ */
/*  DOM / UI                                                          */
/* ------------------------------------------------------------------ */
const el = {
  primary: $('btnPrimary'), bank: $('btnBank'), bankVal: $('bankVal'),
  score: $('scoreVal'), pillBest: $('pillBest'),
  stFloors: $('stFloors'), stMult: $('stMult'), stBest: $('stBest'),
  overlay: $('overlay'), ovTitle: $('ovTitle'), ovSub: $('ovSub'), ovScore: $('ovScore'),
  ovFloors: $('ovFloors'), ovMult: $('ovMult'), ovPerfect: $('ovPerfect'), ovBadge: $('ovBadge'),
  seg: $('seg'), help: $('help'), stage: $('stage')
};

function setUI() {
  const m = S.mode;
  el.primary.firstElementChild.textContent = m === 'menu' ? 'PLAY' : m === 'playing' ? 'BUILD' : 'PLAY AGAIN';
  el.bank.classList.toggle('hidden', m !== 'playing');
  el.bank.disabled = !(m === 'playing' && S.count >= 1 && !S.falling && S.hang.floor);
  el.bankVal.textContent = fmt(S.score * mult(S.count));
  el.stFloors.textContent = S.count;
  el.stMult.textContent = 'x' + fmtMult(mult(S.count));
  el.stBest.textContent = fmt(S.best);
  el.pillBest.textContent = fmt(S.best);
  el.seg.querySelectorAll('button').forEach(b => {
    b.classList.toggle('active', b.dataset.diff === S.diff);
    b.disabled = m === 'playing';
  });
}

function showOverlay() {
  const o = S.over;
  const card = el.overlay.firstElementChild;
  card.classList.toggle('win', o.kind === 'bank');
  el.ovTitle.textContent = o.kind === 'bank' ? 'CITY BANKED!' : 'GAME OVER';
  el.ovSub.textContent = o.kind === 'bank'
    ? 'Score × multiplier secured'
    : 'The floor missed – only raw points kept';
  el.ovScore.textContent = fmt(o.final);
  el.ovFloors.textContent = o.count;
  el.ovMult.textContent = 'x' + fmtMult(mult(o.count));
  el.ovPerfect.textContent = o.perfects;
  el.ovBadge.classList.toggle('hidden', !o.newBest);
  el.overlay.classList.remove('hidden');
  if (o.newBest) Sound.record();
}
function hideOverlay() { el.overlay.classList.add('hidden'); }

/* ------------------------------------------------------------------ */
/*  game flow                                                         */
/* ------------------------------------------------------------------ */
function startGame() {
  Sound.init();
  hideOverlay();
  resetRun();
  S.mode = 'playing';
  S.flash = 0.8;
  Sound.start();
  setUI();
}

function toMenu() {
  hideOverlay();
  resetRun();
  S.mode = 'menu';
  setUI();
}

function crane() {
  const s = Math.sin(S.theta), c = Math.cos(S.theta), off = S.hang.off;
  return {
    th: S.theta,
    hx: PIVOT_X + ROPE * s, hy: PIVOT_Y + ROPE * c + off,
    fx: PIVOT_X + HANG_D * s, fy: PIVOT_Y + HANG_D * c + off
  };
}

function drop() {
  if (S.mode !== 'playing' || S.falling) return;
  const h = S.hang;
  if (!h.floor || h.off < -14) return;
  const g = crane();
  S.falling = { cx: g.fx, cy: g.fy - S.cam, w: h.w, rot: g.th, vy: 0, style: h.style };
  h.floor = false; h.target = -260;
  Sound.drop();
  setUI();
}

function action() {
  Sound.init();
  if (S.mode === 'menu') startGame();
  else if (S.mode === 'playing') drop();
  else if (S.mode === 'over' && S.time - S.overAt > 0.6) startGame();
}

function bankNow() {
  if (S.mode !== 'playing' || S.count < 1 || S.falling || !S.hang.floor) return;
  endGame('bank');
}

function endGame(kind) {
  const final = kind === 'bank' ? Math.round(S.score * mult(S.count)) : S.score;
  const newBest = final > S.best;
  if (newBest) { S.best = final; store.set('best', final); }
  if (S.count > S.bestFloors) { S.bestFloors = S.count; store.set('bestFloors', S.count); }
  S.mode = 'over';
  S.overAt = S.time;
  S.over = { kind, final, count: S.count, perfects: S.perfects, newBest };
  S.overTimer = kind === 'bank' ? 0.7 : 1.0;
  S.hang.target = -260;
  if (kind === 'bank') {
    S.mood = 'cheer'; S.moodT = 99;
    Sound.bank();
    confettiBurst(60);
    S.flash = 0.5;
    if (navigator.vibrate) navigator.vibrate([30, 40, 30]);
  } else {
    S.mood = 'sad'; S.moodT = 99;
    S.shake = 12; S.redFlash = 0.5;
    Sound.crash();
    if (navigator.vibrate) navigator.vibrate(200);
  }
  setUI();
}

/* ------------------------------------------------------------------ */
/*  landing / collision                                               */
/* ------------------------------------------------------------------ */
function land(f) {
  const top = topFloor();
  const fl = f.cx - f.w / 2, fr = f.cx + f.w / 2;
  const tl = top.cx - top.w / 2, tr = top.cx + top.w / 2;
  const l = Math.max(fl, tl), r = Math.min(fr, tr);
  const ov = r - l, diff = f.cx - top.cx;
  S.falling = null;

  /* ---- miss ---- */
  if (ov < MIN_OVERLAP) {
    const dir = diff >= 0 ? 1 : -1;
    S.debris.push({
      px: f.cx, cy: f.cy, d: 0, a: -f.w / 2 - 6, b: f.w / 2 + 6, w: f.w,
      rot: f.rot, vx: dir * 85, vy: f.vy * 0.5, vr: dir * 2.4, style: f.style
    });
    endGame('crash');
    return;
  }

  const tol = DIFFS[S.diff].tol;
  const perfect = Math.abs(diff) <= tol;
  const nf = { top: top.top - FLOOR_H, style: f.style, sq: 0.16 };
  let pts = 100;

  if (perfect) {
    S.combo++; S.perfects++;
    nf.cx = top.cx;
    nf.w = S.combo >= 3 ? Math.min(BASE_W, top.w + 10) : top.w;
    pts += 50 * Math.min(S.combo, 10);
    S.wobble = 0;
  } else {
    S.combo = 0;
    nf.cx = (l + r) / 2; nf.w = ov;
    S.wobble = Math.min(4, 1 + Math.abs(diff) / 12);
    // overhanging pieces are cut off and fall
    if (fr > tr) addPiece(f, tr - f.cx, f.w / 2 + 6, 1);
    if (fl < tl) addPiece(f, -f.w / 2 - 6, tl - f.cx, -1);
  }

  S.floors.push(nf);
  S.count++;
  S.score += pts;
  S.ladderAnim = 1;
  S.camTarget = Math.max(0, TOP_SCREEN - nf.top);

  const landY = top.top;                       // contact plane (world)
  const strength = perfect ? 0.7 : 1;
  S.shake = Math.max(S.shake, perfect ? 3 : 4 + (1 - ov / f.w) * 5);
  Sound.land(strength);
  dust(nf.cx - nf.w / 2, landY, -1, perfect ? 6 : 9);
  dust(nf.cx + nf.w / 2, landY, 1, perfect ? 6 : 9);

  if (perfect) {
    Sound.perfect(S.combo);
    S.mood = 'cheer'; S.moodT = 1.3;
    ring(nf.cx, landY, nf.w);
    sparks(nf.cx, landY - 6, 12 + S.combo * 2, nf.w);
    popup(S.combo >= 2 ? `PERFECT x${S.combo}` : 'PERFECT!', nf.cx, landY - 34, '#ffd54a', 26);
    if (S.combo === 3) popup('WIDER!', nf.cx, landY - 62, '#7dffc3', 20);
    if (navigator.vibrate) navigator.vibrate(18);
  } else {
    popup(ov / f.w > 0.8 ? 'Nice' : 'Cut!', nf.cx, landY - 34, ov / f.w > 0.8 ? '#ffffff' : '#ffb3a8', 20);
  }
  popup('+' + pts, nf.cx, landY - (perfect ? 88 : 62), '#9dffd0', 17);

  S.spawnTimer = 0.28;
  setUI();
}

function addPiece(f, a, b, dir) {
  const px = f.cx + (a + b) / 2;
  S.debris.push({
    px, cy: f.cy, d: f.cx - px, a, b, w: f.w,
    rot: 0, vx: dir * rand(40, 100), vy: rand(-90, -30), vr: dir * rand(1.3, 3.2), style: f.style
  });
}

/* ------------------------------------------------------------------ */
/*  particles & popups                                                */
/* ------------------------------------------------------------------ */
function dust(x, y, dir, n) {
  for (let i = 0; i < n; i++) {
    S.particles.push({
      t: 'dust', x: x + rand(-6, 6), y: y + rand(-4, 2),
      vx: dir * rand(10, 90) + rand(-20, 20), vy: rand(-45, -5),
      life: rand(0.45, 0.85), max: 0.85, r: rand(4, 8), g: -20
    });
  }
}
function sparks(x, y, n, spread) {
  for (let i = 0; i < n; i++) {
    const a = rand(0, TAU), sp = rand(60, 220);
    S.particles.push({
      t: 'spark', x: x + rand(-spread / 2, spread / 2), y,
      vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 90,
      life: rand(0.5, 0.95), max: 0.95, r: rand(3, 7), g: 380, rot: rand(0, TAU), vr: rand(-6, 6)
    });
  }
}
function ring(x, y, w) {
  S.particles.push({ t: 'ring', x, y, life: 0.5, max: 0.5, r: w * 0.35, vx: 0, vy: 0, g: 0 });
}
function confettiBurst(n) {
  const cols = ['#ff5d73', '#ffd54a', '#4be3a3', '#58b6ff', '#c58bff', '#ffa24a'];
  for (let i = 0; i < n; i++) {
    S.particles.push({
      t: 'confetti', screen: true,
      x: rand(40, W - 40), y: rand(-30, 120),
      vx: rand(-90, 90), vy: rand(40, 220),
      life: rand(1.6, 3), max: 3, r: rand(4, 8), g: 90,
      rot: rand(0, TAU), vr: rand(-8, 8), col: cols[i % cols.length], ph: rand(0, TAU)
    });
  }
}
function popup(text, x, y, color, size) {
  S.popups.push({ text, x, y, color, size, life: 1.1, max: 1.1 });
}

/* ------------------------------------------------------------------ */
/*  update                                                            */
/* ------------------------------------------------------------------ */
function update(dt) {
  S.time += dt;

  // pendulum
  const d = DIFFS[S.diff];
  const speedMul = 1 + Math.min(S.count * d.ramp, 0.5);
  S.phase += d.speed * speedMul * dt;
  S.theta = d.amp * Math.sin(S.phase);

  // hook lowering / raising
  const h = S.hang;
  h.off += (h.target - h.off) * Math.min(1, dt * 9);
  if (S.spawnTimer > 0) {
    S.spawnTimer -= dt;
    if (S.spawnTimer <= 0 && S.mode === 'playing') {
      h.floor = true; h.style = styleFor(S.count + 1); h.w = topFloor().w; h.target = 0;
      setUI();
    }
  }

  // camera
  S.cam += (S.camTarget - S.cam) * Math.min(1, dt * 5);

  // falling floor
  const f = S.falling;
  if (f) {
    f.vy += GRAVITY * dt;
    f.cy += f.vy * dt;
    f.rot *= Math.max(0, 1 - dt * 9);
    if (f.cy + FLOOR_H / 2 >= topFloor().top) {
      f.cy = topFloor().top - FLOOR_H / 2;
      land(f);
    }
  }

  // floors squash
  for (const fl of S.floors) if (fl.sq > 0) fl.sq = Math.max(0, fl.sq - dt * 0.9);

  // debris
  for (let i = S.debris.length - 1; i >= 0; i--) {
    const p = S.debris[i];
    p.vy += GRAVITY * dt; p.px += p.vx * dt; p.cy += p.vy * dt; p.rot += p.vr * dt;
    if (p.cy + S.cam > H + 240) S.debris.splice(i, 1);
  }

  // particles
  for (let i = S.particles.length - 1; i >= 0; i--) {
    const p = S.particles[i];
    p.life -= dt;
    if (p.life <= 0) { S.particles.splice(i, 1); continue; }
    p.vy += (p.g || 0) * dt;
    if (p.t === 'dust') { p.vx *= 0.94; p.vy *= 0.96; }
    if (p.t === 'confetti') { p.vx = Math.sin(S.time * 3 + p.ph) * 60; p.vy = Math.min(p.vy, 170); }
    p.x += p.vx * dt; p.y += p.vy * dt;
    if (p.vr) p.rot += p.vr * dt;
  }
  for (let i = S.popups.length - 1; i >= 0; i--) {
    const p = S.popups[i];
    p.life -= dt; p.y -= 26 * dt;
    if (p.life <= 0) S.popups.splice(i, 1);
  }

  // misc timers
  S.shake = Math.max(0, S.shake - dt * 22);
  S.wobble = Math.max(0, S.wobble - dt * 2.2);
  S.flash = Math.max(0, S.flash - dt * 2.2);
  S.redFlash = Math.max(0, S.redFlash - dt * 1.6);
  S.ladderAnim = Math.max(0, S.ladderAnim - dt * 5);
  if (S.moodT > 0 && S.mode !== 'over') { S.moodT -= dt; if (S.moodT <= 0) S.mood = 'idle'; }

  if (S.overTimer > 0) {
    S.overTimer -= dt;
    if (S.overTimer <= 0) showOverlay();
  }

  // score count-up
  S.dispScore += (S.score - S.dispScore) * Math.min(1, dt * 9);
  if (Math.abs(S.score - S.dispScore) < 0.6) S.dispScore = S.score;
  const txt = fmt(S.dispScore);
  if (el.score.textContent !== txt) el.score.textContent = txt;
}

/* ------------------------------------------------------------------ */
/*  pre-rendered skyline layers                                       */
/* ------------------------------------------------------------------ */
function makeSkyline(seed, hMin, hMax, palette, far) {
  const c = document.createElement('canvas');
  c.width = W * 2; c.height = 240 * 2;
  const g = c.getContext('2d');
  g.scale(2, 2);
  const R = mulberry(seed);
  let x = -8;
  const bottom = 240;
  while (x < W + 10) {
    const bw = 28 + R() * 30, bh = hMin + R() * (hMax - hMin);
    const col = palette[Math.floor(R() * palette.length)];
    const y = bottom - bh;
    g.globalAlpha = far ? 0.9 : 1;
    g.fillStyle = col; g.fillRect(x, y, bw, bh);
    g.fillStyle = 'rgba(0,0,0,.10)'; g.fillRect(x + bw * 0.7, y, bw * 0.3, bh);
    g.fillStyle = 'rgba(255,255,255,.18)'; g.fillRect(x, y, bw, 3);
    if (R() > 0.55) {                                    // roof box / antenna
      g.fillStyle = 'rgba(0,0,0,.16)'; g.fillRect(x + bw * 0.3, y - 6, bw * 0.3, 6);
      if (R() > 0.5) { g.fillRect(x + bw * 0.45, y - 16, 1.6, 10); }
    }
    const cols = Math.max(1, Math.floor((bw - 8) / 9)), rows = Math.floor((bh - 14) / 12);
    for (let cy = 0; cy < rows; cy++) {
      for (let cx = 0; cx < cols; cx++) {
        const lit = R() < 0.3;
        g.fillStyle = far ? 'rgba(255,255,255,.35)' : (lit ? '#fff2b0' : 'rgba(255,255,255,.38)');
        g.fillRect(x + 5 + cx * 9, y + 9 + cy * 12, 5, 7);
      }
    }
    x += bw + R() * 3;
  }
  g.globalAlpha = 1;
  return c;
}
const skyFar = makeSkyline(7, 60, 150, ['#b5c3ee', '#c6d1f3', '#d7c8ec', '#c8dcf3', '#e3d3ea'], true);
const skyNear = makeSkyline(23, 80, 205, ['#ef7b5a', '#f5b25f', '#f6dc6b', '#78c7c4', '#6c9bd1', '#e99bb0', '#b9a4e6', '#8fd39a', '#d96d5b', '#7fb8e8'], false);

const CLOUDS = [];
{
  const R = mulberry(99);
  for (let i = 0; i < 9; i++) CLOUDS.push({ x: R() * W, y: R() * (H + 160), s: 0.6 + R() * 0.9, v: 4 + R() * 9 });
}
const STARS = [];
{
  const R = mulberry(5);
  for (let i = 0; i < 46; i++) STARS.push({ x: R() * W, y: R() * H * 0.8, r: 0.6 + R() * 1.4, p: R() * TAU });
}

/* ------------------------------------------------------------------ */
/*  drawing – scenery                                                 */
/* ------------------------------------------------------------------ */
function drawBackground() {
  const p = clamp(S.cam / 3200, 0, 1);
  const top = mix([104, 130, 238], [22, 20, 84], p);
  const mid = mix([150, 208, 255], [62, 56, 158], p);
  const hor = mix([255, 240, 216], [255, 142, 108], p);
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, top); g.addColorStop(0.5, mid); g.addColorStop(0.86, hor); g.addColorStop(1, hor);
  ctx.fillStyle = g; ctx.fillRect(-20, -20, W + 40, H + 40);

  if (p > 0.35) {
    ctx.fillStyle = '#fff';
    for (const s of STARS) {
      ctx.globalAlpha = clamp((p - 0.35) * 1.6, 0, 1) * (0.5 + 0.5 * Math.sin(S.time * 2 + s.p));
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // warm sun glow near the horizon
  const sy = 410 + S.cam * 0.55;
  const rg = ctx.createRadialGradient(W * 0.5, sy, 10, W * 0.5, sy, 260);
  rg.addColorStop(0, 'rgba(255,248,222,.65)'); rg.addColorStop(1, 'rgba(255,248,222,0)');
  ctx.fillStyle = rg; ctx.fillRect(0, 0, W, H);

  // clouds
  for (const c of CLOUDS) {
    const cx = ((c.x + S.time * c.v) % (W + 240)) - 120;
    const cy = ((c.y + S.cam * 0.35) % (H + 160)) - 80;
    cloud(cx, cy, c.s);
  }

  // skyline (parallax)
  const nearY = PLAZA_TOP + 8 + S.cam * 0.75;
  const farY = PLAZA_TOP + 4 + S.cam * 0.55;
  if (farY - 240 < H) ctx.drawImage(skyFar, 0, farY - 240 - 10, W, 240);
  if (nearY - 240 < H) {
    // haze under the skyline so no gap shows while the camera climbs
    const hz = ctx.createLinearGradient(0, nearY, 0, nearY + 60);
    hz.addColorStop(0, '#cdbd9f'); hz.addColorStop(1, '#bfae8e');
    ctx.fillStyle = hz; ctx.fillRect(0, nearY - 1, W, H);
    ctx.drawImage(skyNear, 0, nearY - 240, W, 240);
  }
}

function cloud(x, y, s) {
  ctx.save();
  ctx.translate(x, y); ctx.scale(s, s);
  const puffs = [[0, 0, 22], [26, -9, 28], [56, 0, 24], [-24, 5, 17], [80, 6, 16], [30, 8, 24]];
  ctx.fillStyle = 'rgba(140,165,225,.35)';
  for (const [px, py, r] of puffs) { ctx.beginPath(); ctx.arc(px, py + 5, r, 0, TAU); ctx.fill(); }
  ctx.fillStyle = 'rgba(255,255,255,.93)';
  for (const [px, py, r] of puffs) { ctx.beginPath(); ctx.arc(px, py, r, 0, TAU); ctx.fill(); }
  ctx.restore();
}

function tree(x, y, s) {
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
  ctx.fillStyle = 'rgba(0,0,0,.14)'; ctx.beginPath(); ctx.ellipse(0, 1, 26, 6, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = '#7a4d2b'; rr(ctx, -4, -28, 8, 28, 2); ctx.fill();
  const blobs = [[0, -50, 23, '#2f9047'], [-17, -38, 17, '#3aa552'], [17, -38, 17, '#2c8641'], [0, -36, 20, '#43b25a']];
  for (const [bx, by, r, col] of blobs) { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(bx, by, r, 0, TAU); ctx.fill(); }
  ctx.fillStyle = 'rgba(255,255,255,.18)'; ctx.beginPath(); ctx.arc(-7, -56, 9, 0, TAU); ctx.fill();
  ctx.restore();
}
const TREES = [{ x: 22, s: 1.15 }, { x: 78, s: 0.95 }, { x: 120, s: 1.05 }, { x: 356, s: 1.0 }, { x: 405, s: 1.2 }, { x: 458, s: 0.95 }];
function drawTrees() {
  const y = PLAZA_TOP + 12 + S.cam;
  if (y - 100 > H) return;
  for (const t of TREES) tree(t.x, y, t.s);
}

function drawGround() {
  const y = PLAZA_TOP + S.cam;
  if (y > H) return;
  const g = ctx.createLinearGradient(0, y, 0, y + 160);
  g.addColorStop(0, '#e4d2ac'); g.addColorStop(0.35, '#d1b88a'); g.addColorStop(1, '#bd9f70');
  ctx.fillStyle = g; ctx.fillRect(-20, y, W + 40, H - y + 40 + S.cam);
  ctx.fillStyle = '#f3e8cf'; ctx.fillRect(-20, y, W + 40, 6);
  ctx.fillStyle = 'rgba(0,0,0,.08)'; ctx.fillRect(-20, y + 6, W + 40, 3);
  ctx.strokeStyle = 'rgba(90,60,20,.14)'; ctx.lineWidth = 1.2;
  for (let i = 1; i < 6; i++) {
    const yy = y + 9 + i * i * 4.2;
    ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(W, yy); ctx.stroke();
  }
  // grass tufts / pebbles
  ctx.fillStyle = 'rgba(100,70,30,.18)';
  for (let i = 0; i < 18; i++) {
    const px = (i * 97) % W, py = y + 30 + ((i * 53) % 90);
    ctx.beginPath(); ctx.ellipse(px, py, 3 + (i % 3), 1.6, 0, 0, TAU); ctx.fill();
  }
}

/* ------------------------------------------------------------------ */
/*  drawing – buildings                                               */
/* ------------------------------------------------------------------ */
function drawFloorShape(w, h, st) {
  const x = -w / 2, y = -h / 2;
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, st.c1); g.addColorStop(1, st.c2);
  ctx.fillStyle = g; rr(ctx, x, y, w, h, 3); ctx.fill();

  ctx.save();
  rr(ctx, x, y, w, h, 3); ctx.clip();
  if (st.brick) {
    ctx.strokeStyle = 'rgba(60,15,5,.3)'; ctx.lineWidth = 1;
    for (let r = 0; y + r * 8 < y + h; r++) {
      const ty = y + r * 8;
      ctx.beginPath(); ctx.moveTo(x, ty); ctx.lineTo(x + w, ty); ctx.stroke();
      for (let xx = x + (r % 2) * 9; xx < x + w; xx += 18) {
        ctx.beginPath(); ctx.moveTo(xx, ty); ctx.lineTo(xx, ty + 8); ctx.stroke();
      }
    }
  } else {
    ctx.fillStyle = 'rgba(255,255,255,.16)'; ctx.fillRect(x, y, w, 7);
  }
  ctx.fillStyle = 'rgba(0,0,0,.09)'; ctx.fillRect(x + w - Math.min(10, w * 0.2), y, Math.min(10, w * 0.2), h);
  ctx.fillStyle = 'rgba(0,0,0,.17)'; ctx.fillRect(x, y + h - 5, w, 5);
  ctx.restore();

  // windows
  if (w >= 22) {
    const n = w < 38 ? 1 : Math.max(1, Math.round(w / 72));
    const cell = w / n;
    const ww = Math.min(34, cell * 0.5), wh = Math.min(32, h * 0.5);
    for (let i = 0; i < n; i++) {
      const cx = x + cell * (i + 0.5), wy = y + (h - wh) / 2 + 3;
      ctx.fillStyle = st.frame; rr(ctx, cx - ww / 2 - 3, wy - 3, ww + 6, wh + 6, 3); ctx.fill();
      const gg = ctx.createLinearGradient(0, wy, 0, wy + wh);
      gg.addColorStop(0, '#c7ecff'); gg.addColorStop(1, '#3f86dd');
      ctx.fillStyle = gg; rr(ctx, cx - ww / 2, wy, ww, wh, 2); ctx.fill();
      ctx.strokeStyle = st.frame; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(cx, wy); ctx.lineTo(cx, wy + wh); ctx.moveTo(cx - ww / 2, wy + wh / 2); ctx.lineTo(cx + ww / 2, wy + wh / 2); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,.4)';
      ctx.beginPath(); ctx.moveTo(cx - ww / 2 + 2, wy + wh * 0.45); ctx.lineTo(cx - ww / 2 + 2, wy + 2); ctx.lineTo(cx - 2 + ww * 0.1, wy + 2); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#fff6e0'; ctx.fillRect(cx - ww / 2 - 4, wy + wh + 3, ww + 8, 3);
    }
  }

  // roof slab
  ctx.fillStyle = 'rgba(0,0,0,.16)'; ctx.fillRect(x, y + 8, w, 3);
  const cg = ctx.createLinearGradient(0, y - 3, 0, y + 8);
  cg.addColorStop(0, '#fffbf1'); cg.addColorStop(1, '#e3d8c0');
  ctx.fillStyle = cg; rr(ctx, x - 5, y - 3, w + 10, 11, 3); ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,.14)'; ctx.lineWidth = 1; ctx.stroke();
}

function drawBase(cx, topY) {
  const w = BASE_W, h = BASE_H;
  ctx.save(); ctx.translate(cx, topY);
  // plinth + steps
  ctx.fillStyle = '#b6ae9e'; rr(ctx, -w / 2 - 10, h - 10, w + 20, 12, 3); ctx.fill();
  ctx.fillStyle = '#cfc7b5'; rr(ctx, -w / 2 - 10, h - 10, w + 20, 4, 2); ctx.fill();
  ctx.fillStyle = '#d9d2c0'; rr(ctx, -30, h - 16, 60, 8, 2); ctx.fill();
  // wall
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#f6eedb'); g.addColorStop(1, '#e0d3b4');
  ctx.fillStyle = g; rr(ctx, -w / 2, 0, w, h - 8, 2); ctx.fill();
  ctx.fillStyle = 'rgba(0,0,0,.07)'; ctx.fillRect(w / 2 - 12, 0, 12, h - 8);
  // windows
  for (const sx of [-1, 1]) {
    const wx = sx * 52, wy = 24;
    ctx.fillStyle = '#3c5d92'; rr(ctx, wx - 18, wy - 3, 36, 32, 3); ctx.fill();
    const gg = ctx.createLinearGradient(0, wy, 0, wy + 26);
    gg.addColorStop(0, '#c7ecff'); gg.addColorStop(1, '#3f86dd');
    ctx.fillStyle = gg; rr(ctx, wx - 15, wy, 30, 26, 2); ctx.fill();
    ctx.strokeStyle = '#3c5d92'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(wx, wy); ctx.lineTo(wx, wy + 26); ctx.moveTo(wx - 15, wy + 13); ctx.lineTo(wx + 15, wy + 13); ctx.stroke();
    ctx.fillStyle = '#fff6e0'; ctx.fillRect(wx - 19, wy + 29, 38, 3);
  }
  // door
  ctx.fillStyle = '#e9dfc6'; rr(ctx, -21, 24, 42, h - 32, 3); ctx.fill();
  ctx.fillStyle = '#26406e'; rr(ctx, -18, 27, 36, h - 35, 2); ctx.fill();
  ctx.fillStyle = '#6fa6e8';
  for (const sx of [-16, 1]) { rr(ctx, sx + 1, 31, 14, 18, 2); ctx.fill(); }
  ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.fillRect(-0.7, 27, 1.4, h - 35);
  ctx.fillStyle = '#f1c453'; ctx.beginPath(); ctx.arc(-4, 62, 1.8, 0, TAU); ctx.arc(4, 62, 1.8, 0, TAU); ctx.fill();
  // pots with bushes
  for (const sx of [-1, 1]) {
    const bx = sx * 36, by = h - 16;
    ctx.fillStyle = '#3e9b4f'; ctx.beginPath(); ctx.arc(bx - 6, by - 10, 8, 0, TAU); ctx.arc(bx + 6, by - 10, 8, 0, TAU); ctx.arc(bx, by - 15, 9, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.2)'; ctx.beginPath(); ctx.arc(bx - 3, by - 18, 4, 0, TAU); ctx.fill();
    ctx.fillStyle = '#c4713f'; rr(ctx, bx - 9, by - 4, 18, 12, 2); ctx.fill();
    ctx.fillStyle = '#dd8d57'; ctx.fillRect(bx - 10, by - 5, 20, 3);
  }
  // roof slab
  const cg = ctx.createLinearGradient(0, -3, 0, 8);
  cg.addColorStop(0, '#fffbf1'); cg.addColorStop(1, '#ddd1b6');
  ctx.fillStyle = cg; rr(ctx, -w / 2 - 6, -3, w + 12, 12, 3); ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,.14)'; ctx.lineWidth = 1; ctx.stroke();
  ctx.restore();
}

function drawTower() {
  const n = S.floors.length;
  for (let i = 0; i < n; i++) {
    const fl = S.floors[i];
    const sy = fl.top + S.cam;
    if (sy > H + 140 || sy < -FLOOR_H - 80) continue;
    if (fl.base) { drawBase(fl.cx, sy); continue; }
    const sway = S.wobble * Math.sin(S.time * 15 + i * 0.6) * Math.min(1, i / 6);
    ctx.save();
    ctx.translate(fl.cx + sway, sy + FLOOR_H / 2);
    if (fl.sq > 0) { ctx.translate(0, FLOOR_H / 2); ctx.scale(1 + fl.sq * 0.35, 1 - fl.sq * 0.45); ctx.translate(0, -FLOOR_H / 2); }
    drawFloorShape(fl.w, FLOOR_H, STYLES[fl.style]);
    ctx.restore();
  }
}

function drawDebris() {
  for (const p of S.debris) {
    ctx.save();
    ctx.translate(p.px, p.cy + S.cam);
    ctx.rotate(p.rot);
    ctx.translate(p.d, 0);
    ctx.beginPath(); ctx.rect(p.a, -FLOOR_H / 2 - 5, p.b - p.a, FLOOR_H + 10); ctx.clip();
    drawFloorShape(p.w, FLOOR_H, STYLES[p.style]);
    ctx.restore();
  }
}

function drawFalling() {
  const f = S.falling;
  if (!f) return;
  ctx.save();
  ctx.translate(f.cx, f.cy + S.cam);
  ctx.rotate(f.rot);
  drawFloorShape(f.w, FLOOR_H, STYLES[f.style]);
  ctx.restore();
}

/* ------------------------------------------------------------------ */
/*  drawing – crane                                                   */
/* ------------------------------------------------------------------ */
function drawCrane() {
  const g = crane(), h = S.hang;
  // main rope
  ctx.strokeStyle = '#252b38'; ctx.lineWidth = 3.2; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(PIVOT_X, PIVOT_Y); ctx.lineTo(g.hx, g.hy - 12); ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,.18)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(PIVOT_X + 1, PIVOT_Y); ctx.lineTo(g.hx + 1, g.hy - 12); ctx.stroke();

  ctx.save();
  ctx.translate(g.hx, g.hy); ctx.rotate(g.th);
  if (h.floor) {
    // cables to the floor
    ctx.strokeStyle = '#1f2531'; ctx.lineWidth = 1.8;
    const cx = Math.max(6, h.w / 2 - 8);
    ctx.beginPath();
    ctx.moveTo(-1, 14); ctx.lineTo(-cx, HOOK_GAP - 2);
    ctx.moveTo(1, 14); ctx.lineTo(cx, HOOK_GAP - 2);
    ctx.stroke();
    ctx.fillStyle = '#394150';
    for (const sx of [-cx, cx]) { ctx.beginPath(); ctx.arc(sx, HOOK_GAP - 2, 2.4, 0, TAU); ctx.fill(); }
    ctx.save();
    ctx.translate(0, HOOK_GAP + FLOOR_H / 2);
    drawFloorShape(h.w, FLOOR_H, STYLES[h.style]);
    ctx.restore();
  }
  // pulley ring
  ctx.strokeStyle = '#394150'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(0, -12, 6, 0, TAU); ctx.stroke();
  // hazard block
  ctx.fillStyle = '#ffd000'; rr(ctx, -12, -6, 24, 18, 3); ctx.fill();
  ctx.save(); rr(ctx, -12, -6, 24, 18, 3); ctx.clip();
  ctx.fillStyle = '#1b1b1b';
  for (let i = -3; i < 5; i++) {
    ctx.beginPath(); ctx.moveTo(-12 + i * 8, 12); ctx.lineTo(-12 + i * 8 + 4, 12); ctx.lineTo(-12 + i * 8 + 12, -6); ctx.lineTo(-12 + i * 8 + 8, -6); ctx.closePath(); ctx.fill();
  }
  ctx.restore();
  ctx.strokeStyle = '#1b1b1b'; ctx.lineWidth = 1.6; rr(ctx, -12, -6, 24, 18, 3); ctx.stroke();
  // hook
  ctx.strokeStyle = '#2b313d'; ctx.lineWidth = 3.6;
  ctx.beginPath(); ctx.moveTo(0, 12); ctx.lineTo(0, 20); ctx.arc(-5, 20, 5, 0, Math.PI); ctx.stroke();
  ctx.restore();
}

/* ------------------------------------------------------------------ */
/*  drawing – builder character (original design)                     */
/* ------------------------------------------------------------------ */
function drawWorker(x, feetY) {
  const t = S.time, mood = S.mood;
  const bob = mood === 'cheer' ? Math.abs(Math.sin(t * 9)) * -6 : Math.sin(t * 2.6) * 1.6;
  const g = crane();
  const look = clamp((g.fx - x) / 220, -1, 1) * 2.2;

  ctx.save();
  ctx.translate(x, feetY);
  ctx.fillStyle = 'rgba(0,0,0,.2)'; ctx.beginPath(); ctx.ellipse(0, 0, 34, 8, 0, 0, TAU); ctx.fill();
  ctx.translate(0, bob * 0.6);

  // boots + legs
  ctx.fillStyle = '#5e3a22'; rr(ctx, -23, -12, 19, 12, 5); ctx.fill(); rr(ctx, 4, -12, 19, 12, 5); ctx.fill();
  ctx.fillStyle = '#23a193'; rr(ctx, -20, -42, 16, 32, 4); ctx.fill(); rr(ctx, 4, -42, 16, 32, 4); ctx.fill();

  // arms (behind torso)
  const sleeve = '#fff0cf', glove = '#ffffff';
  ctx.lineCap = 'round';
  const arm = (sx, hx, hy) => {
    ctx.strokeStyle = sleeve; ctx.lineWidth = 13;
    ctx.beginPath(); ctx.moveTo(sx, -80); ctx.lineTo(hx, hy); ctx.stroke();
    ctx.fillStyle = glove; ctx.strokeStyle = '#d9cdb0'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(hx, hy, 7.5, 0, TAU); ctx.fill(); ctx.stroke();
  };
  if (mood === 'cheer') {
    const w = Math.sin(t * 12) * 5;
    arm(-27, -44 + w, -118); arm(27, 44 - w, -118);
  } else if (mood === 'sad') {
    arm(-27, -35, -48); arm(27, 35, -48);
  } else {
    arm(-27, -38, -50); arm(27, 40, -56 + Math.sin(t * 2.6) * 2);
  }

  // torso
  ctx.fillStyle = '#fff0cf'; rr(ctx, -28, -90, 56, 34, 10); ctx.fill();
  ctx.fillStyle = '#23a193'; rr(ctx, -20, -78, 40, 42, 6); ctx.fill();
  ctx.fillRect(-20, -90, 8, 14); ctx.fillRect(12, -90, 8, 14);
  ctx.fillStyle = '#1b8c80'; rr(ctx, -9, -64, 18, 13, 3); ctx.fill();
  ctx.fillStyle = '#ffd34d'; ctx.beginPath(); ctx.arc(-16, -79, 2.4, 0, TAU); ctx.arc(16, -79, 2.4, 0, TAU); ctx.fill();
  // hi-vis stripe
  ctx.fillStyle = '#d6ff5c'; ctx.fillRect(-20, -45, 40, 4);

  // head
  ctx.translate(0, bob * 0.4);
  ctx.fillStyle = '#e9a97c'; ctx.beginPath(); ctx.arc(-26, -109, 6, 0, TAU); ctx.arc(26, -109, 6, 0, TAU); ctx.fill();
  const hg = ctx.createLinearGradient(0, -138, 0, -84);
  hg.addColorStop(0, '#f8c9a0'); hg.addColorStop(1, '#eaa879');
  ctx.fillStyle = hg; ctx.beginPath(); ctx.arc(0, -110, 26, 0, TAU); ctx.fill();
  // eyes
  const eyeY = -108;
  for (const sx of [-10, 10]) {
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.ellipse(sx, eyeY, 6, mood === 'cheer' ? 5 : 7, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = '#2b1a12'; ctx.beginPath(); ctx.arc(sx + look * 0.9, eyeY + (mood === 'sad' ? 2 : 0.5), 3.4, 0, TAU); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(sx + look * 0.9 + 1.2, eyeY - 1, 1.1, 0, TAU); ctx.fill();
  }
  // brows
  ctx.strokeStyle = '#5a3a24'; ctx.lineWidth = 2.2;
  ctx.beginPath();
  if (mood === 'sad') { ctx.moveTo(-16, -120); ctx.lineTo(-5, -117); ctx.moveTo(16, -120); ctx.lineTo(5, -117); }
  else { ctx.moveTo(-15, -118); ctx.lineTo(-5, -119); ctx.moveTo(15, -118); ctx.lineTo(5, -119); }
  ctx.stroke();
  // cheeks
  ctx.fillStyle = 'rgba(255,110,110,.3)'; ctx.beginPath(); ctx.arc(-17, -98, 5, 0, TAU); ctx.arc(17, -98, 5, 0, TAU); ctx.fill();
  // mouth
  if (mood === 'cheer') {
    ctx.fillStyle = '#7a1d1d'; ctx.beginPath(); ctx.arc(0, -96, 8, 0, Math.PI); ctx.fill();
    ctx.fillStyle = '#ff8c8c'; ctx.beginPath(); ctx.arc(0, -92, 4, 0, Math.PI); ctx.fill();
  } else if (mood === 'sad') {
    ctx.strokeStyle = '#7a3a2a'; ctx.lineWidth = 2.4; ctx.beginPath(); ctx.arc(0, -90, 6, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
    ctx.fillStyle = '#8fd6ff'; ctx.beginPath(); ctx.ellipse(27, -124 + (t * 18 % 14), 3, 4.5, 0, 0, TAU); ctx.fill();
  } else {
    ctx.strokeStyle = '#7a3a2a'; ctx.lineWidth = 2.4; ctx.beginPath(); ctx.arc(0, -99, 8, Math.PI * 0.15, Math.PI * 0.85); ctx.stroke();
  }
  // hard hat (orange)
  const hat = ctx.createLinearGradient(0, -150, 0, -118);
  hat.addColorStop(0, '#ff9a4a'); hat.addColorStop(1, '#f2631d');
  ctx.fillStyle = hat; ctx.beginPath(); ctx.arc(0, -121, 29, Math.PI, TAU); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#ffb07a'; rr(ctx, -5, -150, 10, 28, 4); ctx.fill();
  ctx.fillStyle = '#d8500f'; rr(ctx, -34, -125, 68, 8, 4); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.beginPath(); ctx.ellipse(-14, -136, 6, 3, -0.6, 0, TAU); ctx.fill();
  ctx.restore();
}

/* ------------------------------------------------------------------ */
/*  drawing – FX & HUD in canvas                                      */
/* ------------------------------------------------------------------ */
function drawParticles() {
  for (const p of S.particles) {
    const k = clamp(p.life / p.max, 0, 1);
    const sy = p.screen ? p.y : p.y + S.cam;
    ctx.save();
    ctx.translate(p.x, sy);
    if (p.t === 'dust') {
      ctx.globalAlpha = k * 0.75;
      ctx.fillStyle = '#fff6e2';
      ctx.beginPath(); ctx.arc(0, 0, p.r * (2.2 - k * 1.2), 0, TAU); ctx.fill();
    } else if (p.t === 'spark') {
      ctx.globalAlpha = Math.min(1, k * 1.6);
      ctx.rotate(p.rot);
      ctx.fillStyle = '#ffd54a';
      const r = p.r * (0.4 + k);
      ctx.beginPath();
      for (let i = 0; i < 8; i++) { const rad = i % 2 ? r * 0.35 : r; const a = i * Math.PI / 4; ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad); }
      ctx.closePath(); ctx.fill();
    } else if (p.t === 'ring') {
      const e = 1 - k;
      ctx.globalAlpha = k;
      ctx.strokeStyle = '#ffe48a'; ctx.lineWidth = 4 * k + 1;
      ctx.beginPath(); ctx.ellipse(0, 0, p.r + e * p.r * 1.6, (p.r + e * p.r * 1.6) * 0.22, 0, 0, TAU); ctx.stroke();
    } else if (p.t === 'confetti') {
      ctx.globalAlpha = Math.min(1, k * 2);
      ctx.rotate(p.rot); ctx.fillStyle = p.col;
      ctx.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2 + Math.sin(S.time * 10 + p.ph) * 1.2);
    }
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

function drawPopups() {
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
  for (const p of S.popups) {
    const k = p.life / p.max;
    const pop = k > 0.85 ? 1 + (k - 0.85) * 3 : 1;
    ctx.save();
    ctx.translate(clamp(p.x, 60, W - 60), p.y + S.cam);
    ctx.scale(pop, pop);
    ctx.globalAlpha = clamp(k * 2, 0, 1);
    ctx.font = `900 ${p.size}px Impact, "Arial Black", system-ui, sans-serif`;
    ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(30,20,60,.65)'; ctx.strokeText(p.text, 0, 0);
    ctx.fillStyle = p.color; ctx.fillText(p.text, 0, 0);
    ctx.restore();
  }
}

const LP = [46, 0, -46, -83, -111, -136, -158, -176, -192];
const LS = [24, 38, 30, 25, 21, 18, 15, 12, 10];
const LA = [0.5, 1, 0.78, 0.58, 0.42, 0.3, 0.22, 0.14, 0.08];
function slotVal(arr, s) {
  const f = s + 1, i = clamp(Math.floor(f), 0, arr.length - 2), t = clamp(f - i, 0, 1);
  return lerp(arr[i], arr[i + 1], t);
}
function drawLadder() {
  const a = S.ladderAnim;
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
  for (let k = -2; k <= 7; k++) {
    const n = S.count + k;
    if (n < 0) continue;
    const slot = k + a;
    if (slot > 7 || slot < -2) continue;
    let y, size, al;
    if (slot < -1) { y = LADDER_Y + LP[0] + (-1 - slot) * 30; size = LS[0]; al = LA[0] * clamp(slot + 2, 0, 1); }
    else { y = LADDER_Y + slotVal(LP, slot); size = slotVal(LS, slot); al = slotVal(LA, slot); }
    if (al <= 0.01) continue;
    const gold = clamp(1 - Math.abs(slot), 0, 1);
    const pulse = k === 0 ? 1 + a * 0.18 : 1;
    ctx.save();
    ctx.translate(W - 14, y); ctx.scale(pulse, pulse);
    ctx.globalAlpha = al;
    ctx.font = `900 ${size.toFixed(1)}px Impact, "Arial Black", system-ui, sans-serif`;
    const txt = fmtMult(mult(n)) + 'x';
    ctx.lineWidth = Math.max(2, size * 0.1);
    ctx.strokeStyle = gold > 0.5 ? 'rgba(120,60,0,.45)' : 'rgba(255,255,255,.55)';
    ctx.strokeText(txt, 0, 0);
    ctx.fillStyle = mix([138, 146, 166], [255, 176, 32], gold);
    ctx.fillText(txt, 0, 0);
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

function drawHUDHint() {
  if (S.mode !== 'menu') return;
  ctx.save();
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const pulse = 0.65 + 0.35 * Math.sin(S.time * 4);
  ctx.globalAlpha = pulse;
  ctx.font = '800 15px system-ui, sans-serif';
  const txt = 'TAP / SPACE TO START';
  const tw = ctx.measureText(txt).width + 28;
  ctx.fillStyle = 'rgba(8,14,28,.55)'; rr(ctx, W / 2 - tw / 2, H - 78, tw, 30, 15); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.fillText(txt, W / 2, H - 63);
  ctx.restore();
}

/* ------------------------------------------------------------------ */
/*  render                                                            */
/* ------------------------------------------------------------------ */
let scale = 1;
function resize() {
  const r = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  canvas.width = Math.max(2, Math.round(r.width * dpr));
  canvas.height = Math.max(2, Math.round(r.height * dpr));
  scale = canvas.width / W;
}

function render() {
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.save();
  if (S.shake > 0.1) ctx.translate(rand(-1, 1) * S.shake, rand(-1, 1) * S.shake);

  drawBackground();
  drawTrees();
  drawGround();
  drawTower();
  drawDebris();
  drawFalling();
  drawWorker(60, GROUND + 66 + S.cam);
  drawCrane();
  drawParticles();
  drawPopups();
  ctx.restore();

  drawLadder();
  drawHUDHint();

  if (S.flash > 0) { ctx.fillStyle = `rgba(255,255,255,${S.flash * 0.6})`; ctx.fillRect(0, 0, W, H); }
  if (S.redFlash > 0) {
    const rg = ctx.createRadialGradient(W / 2, H / 2, H * 0.25, W / 2, H / 2, H * 0.75);
    rg.addColorStop(0, 'rgba(255,40,40,0)'); rg.addColorStop(1, `rgba(255,40,40,${S.redFlash})`);
    ctx.fillStyle = rg; ctx.fillRect(0, 0, W, H);
  }
}

/* ------------------------------------------------------------------ */
/*  main loop                                                         */
/* ------------------------------------------------------------------ */
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  update(dt);
  render();
  requestAnimationFrame(frame);
}

/* ------------------------------------------------------------------ */
/*  input                                                             */
/* ------------------------------------------------------------------ */
canvas.addEventListener('pointerdown', e => { e.preventDefault(); action(); });
el.primary.addEventListener('pointerdown', e => { e.preventDefault(); action(); });
el.bank.addEventListener('pointerdown', e => { e.preventDefault(); Sound.init(); bankNow(); });
$('btnAgain').addEventListener('pointerdown', e => { e.preventDefault(); startGame(); });

window.addEventListener('pointerdown', () => Sound.init(), { once: true, capture: true });

window.addEventListener('keydown', e => {
  if (e.repeat) return;
  const k = e.key.toLowerCase();
  if (!el.help.classList.contains('hidden')) {
    if (k === 'escape' || k === 'enter' || k === ' ') { e.preventDefault(); el.help.classList.add('hidden'); }
    return;
  }
  if (k === ' ' || k === 'enter' || k === 'arrowdown') { e.preventDefault(); action(); }
  else if (k === 'b') bankNow();
  else if (k === 'r') startGame();
  else if (k === 'm') toggleSound();
  else if (k === 'f') toggleFull();
  else if (k === 'escape') toMenu();
});

el.seg.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b || b.disabled) return;
  S.diff = b.dataset.diff; store.set('diff', S.diff);
  Sound.init(); Sound.click();
  setUI();
});

$('btnBack').addEventListener('click', () => { Sound.init(); Sound.click(); toMenu(); });
$('btnHelp').addEventListener('click', () => { Sound.init(); Sound.click(); el.help.classList.remove('hidden'); });
$('helpClose').addEventListener('click', () => { Sound.click(); el.help.classList.add('hidden'); });
el.help.addEventListener('pointerdown', e => { if (e.target === el.help) el.help.classList.add('hidden'); });

function toggleSound() {
  Sound.init();
  Sound.muted = !Sound.muted; store.set('muted', Sound.muted);
  $('btnSound').classList.toggle('muted', Sound.muted);
  if (!Sound.muted) Sound.click();
}
$('btnSound').addEventListener('click', toggleSound);

let fav = store.get('fav', false);
$('btnFav').classList.toggle('on', fav);
$('btnFav').addEventListener('click', () => {
  fav = !fav; store.set('fav', fav);
  $('btnFav').classList.toggle('on', fav);
  Sound.init(); Sound.click();
});

function toggleFull() {
  const d = document, root = d.documentElement;
  const isFull = d.fullscreenElement || d.webkitFullscreenElement;
  try {
    if (!isFull) (root.requestFullscreen || root.webkitRequestFullscreen || function () {}).call(root);
    else (d.exitFullscreen || d.webkitExitFullscreen || function () {}).call(d);
  } catch (e) { /* not supported */ }
}
$('btnFull').addEventListener('click', toggleFull);

window.addEventListener('resize', resize);
if (window.ResizeObserver) new ResizeObserver(resize).observe(el.stage);
document.addEventListener('contextmenu', e => { if (e.target === canvas) e.preventDefault(); });

/* ------------------------------------------------------------------ */
/*  boot                                                              */
/* ------------------------------------------------------------------ */
$('btnSound').classList.toggle('muted', Sound.muted);
resetRun();
setUI();
resize();
requestAnimationFrame(t => { last = t; requestAnimationFrame(frame); });

})();
