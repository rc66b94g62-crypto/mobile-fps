// All sound effects are synthesized in JS (no audio files) into AudioBuffers once,
// then played with cheap BufferSource -> Gain -> StereoPanner chains.
// iOS: the AudioContext is created/resumed inside the first touchend/click.
import { Rng } from './rng.js';

const SR = 44100;

// ---------------- tiny DSP toolkit ----------------
class Biquad {
  constructor(type, freq, q = 0.707) { this.type = type; this.x1 = this.x2 = this.y1 = this.y2 = 0; this.set(freq, q); }
  set(freq, q = this.q) {
    this.q = q;
    const w = 2 * Math.PI * Math.min(freq, SR * 0.45) / SR;
    const cs = Math.cos(w), sn = Math.sin(w), a = sn / (2 * q);
    let b0, b1, b2;
    if (this.type === 'lp') { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = (1 - cs) / 2; }
    else if (this.type === 'hp') { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = (1 + cs) / 2; }
    else { b0 = a; b1 = 0; b2 = -a; } // bandpass (constant peak gain)
    const a0 = 1 + a;
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = (-2 * cs) / a0; this.a2 = (1 - a) / a0;
  }
  p(x) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y;
    return y;
  }
}

function buf(sec) { return new Float32Array(Math.ceil(sec * SR)); }

// Add a filtered noise burst. env: exponential decay time constant (s)
function noise(out, r, { at = 0, dur = 0.2, amp = 1, type = 'lp', f0 = 1000, f1 = f0, q = 0.8, decay = 0.05, attack = 0.001 }) {
  const f = new Biquad(type, f0, q);
  const s0 = Math.floor(at * SR), n = Math.floor(dur * SR);
  for (let i = 0; i < n && s0 + i < out.length; i++) {
    const t = i / SR;
    if ((i & 31) === 0 && f1 !== f0) f.set(f0 + (f1 - f0) * (i / n));
    const env = Math.min(1, t / attack) * Math.exp(-t / decay);
    out[s0 + i] += f.p(r.next() * 2 - 1) * env * amp;
  }
}

// Oscillator with exponential pitch sweep. wave: 'sin' | 'sq' | 'saw' | 'tri'
function tone(out, { at = 0, dur = 0.2, amp = 1, f0 = 440, f1 = f0, wave = 'sin', decay = 0.1, attack = 0.002, lp = 0, vib = 0, vibRate = 30 }) {
  const s0 = Math.floor(at * SR), n = Math.floor(dur * SR);
  let ph = 0;
  const filt = lp ? new Biquad('lp', lp) : null;
  for (let i = 0; i < n && s0 + i < out.length; i++) {
    const t = i / SR, k = i / n;
    let f = f0 * Math.pow(f1 / f0, k);
    if (vib) f *= 1 + Math.sin(t * vibRate * 6.283) * vib;
    ph += f / SR;
    const x = ph - Math.floor(ph);
    let v;
    if (wave === 'sin') v = Math.sin(x * 6.283185);
    else if (wave === 'sq') v = x < 0.5 ? 1 : -1;
    else if (wave === 'saw') v = 2 * x - 1;
    else v = 1 - 4 * Math.abs(x - 0.5);
    if (filt) v = filt.p(v);
    const env = Math.min(1, t / attack) * Math.exp(-t / decay);
    out[s0 + i] += v * env * amp;
  }
}

// cheap "yard" reverb: a few filtered taps + diffuse filtered noise tail
function tail(out, r, { at = 0.01, len = 0.8, amp = 0.15, lp = 1200, decay = 0.25 }) {
  noise(out, r, { at, dur: len, amp, type: 'lp', f0: lp, decay, attack: 0.02 });
}
function echo(out, delay, gain, lpF = 1800) {
  const d = Math.floor(delay * SR);
  const f = new Biquad('lp', lpF);
  const src = out.slice(0);
  for (let i = d; i < out.length; i++) out[i] += f.p(src[i - d]) * gain;
}
function normalize(out, peak = 0.9) {
  let m = 0;
  for (let i = 0; i < out.length; i++) m = Math.max(m, Math.abs(out[i]));
  if (m > 0) { const k = peak / m; for (let i = 0; i < out.length; i++) out[i] *= k; }
  // soft clip + tiny fade-out
  const fade = Math.min(out.length, 256);
  for (let i = 0; i < fade; i++) out[out.length - 1 - i] *= i / fade;
  return out;
}

// ---------------- sound designs ----------------
const DESIGNS = {
  ar(r, v) {
    const o = buf(0.75);
    noise(o, r, { dur: 0.06, amp: 1.0, type: 'bp', f0: 2200 + v * 300, q: 0.7, decay: 0.018 });
    noise(o, r, { dur: 0.12, amp: 0.9, type: 'lp', f0: 700, decay: 0.045 });
    tone(o, { dur: 0.14, amp: 0.9, f0: 150 + v * 10, f1: 52, decay: 0.06 });
    noise(o, r, { dur: 0.01, amp: 0.25, type: 'hp', f0: 5000, decay: 0.004 });
    tail(o, r, { at: 0.02, len: 0.7, amp: 0.1, lp: 900, decay: 0.2 });
    echo(o, 0.13, 0.16, 1400);
    return normalize(o, 0.85);
  },
  sg(r, v) {
    const o = buf(1.0);
    noise(o, r, { dur: 0.08, amp: 1.0, type: 'bp', f0: 1500, q: 0.6, decay: 0.03 });
    noise(o, r, { dur: 0.3, amp: 1.2, type: 'lp', f0: 1100, decay: 0.09 });
    tone(o, { dur: 0.3, amp: 1.1, f0: 105 + v * 8, f1: 36, decay: 0.12 });
    tail(o, r, { at: 0.03, len: 0.95, amp: 0.2, lp: 800, decay: 0.3 });
    echo(o, 0.17, 0.2, 1100);
    return normalize(o, 0.95);
  },
  sn(r) {
    const o = buf(1.6);
    noise(o, r, { dur: 0.03, amp: 1.2, type: 'hp', f0: 2800, decay: 0.012 });
    noise(o, r, { dur: 0.4, amp: 1.2, type: 'lp', f0: 520, decay: 0.16 });
    tone(o, { dur: 0.45, amp: 1.2, f0: 78, f1: 28, decay: 0.2 });
    tail(o, r, { at: 0.03, len: 1.5, amp: 0.26, lp: 700, decay: 0.45 });
    echo(o, 0.24, 0.25, 900);
    echo(o, 0.52, 0.12, 700);
    return normalize(o, 0.95);
  },
  pump(r) {
    const o = buf(0.32);
    noise(o, r, { dur: 0.05, amp: 0.8, type: 'bp', f0: 1900, q: 1.2, decay: 0.012 });
    tone(o, { dur: 0.05, amp: 0.4, f0: 260, f1: 160, decay: 0.02 });
    noise(o, r, { at: 0.15, dur: 0.06, amp: 1.0, type: 'bp', f0: 1500, q: 1.4, decay: 0.014 });
    tone(o, { at: 0.15, dur: 0.05, amp: 0.5, f0: 220, f1: 120, decay: 0.02 });
    return normalize(o, 0.6);
  },
  bolt(r) {
    const o = buf(0.45);
    noise(o, r, { dur: 0.08, amp: 0.7, type: 'bp', f0: 3200, f1: 1800, q: 1.5, decay: 0.03 });
    noise(o, r, { at: 0.2, dur: 0.06, amp: 0.9, type: 'bp', f0: 1700, q: 1.6, decay: 0.012 });
    tone(o, { at: 0.2, dur: 0.05, amp: 0.4, f0: 300, f1: 180, decay: 0.015 });
    return normalize(o, 0.55);
  },
  magOut(r) {
    const o = buf(0.25);
    noise(o, r, { dur: 0.03, amp: 1, type: 'bp', f0: 2600, q: 1.5, decay: 0.008 });
    noise(o, r, { at: 0.03, dur: 0.12, amp: 0.4, type: 'bp', f0: 1800, f1: 900, q: 1, decay: 0.05 });
    return normalize(o, 0.45);
  },
  magIn(r) {
    const o = buf(0.2);
    noise(o, r, { dur: 0.05, amp: 1, type: 'bp', f0: 1300, q: 1.2, decay: 0.014 });
    tone(o, { dur: 0.06, amp: 0.6, f0: 210, f1: 140, decay: 0.02 });
    noise(o, r, { at: 0.05, dur: 0.02, amp: 0.4, type: 'hp', f0: 4000, decay: 0.005 });
    return normalize(o, 0.55);
  },
  draw(r) {
    const o = buf(0.3);
    noise(o, r, { dur: 0.18, amp: 0.4, type: 'bp', f0: 900, f1: 2500, q: 0.8, decay: 0.08, attack: 0.04 });
    noise(o, r, { at: 0.16, dur: 0.03, amp: 0.9, type: 'bp', f0: 2400, q: 1.5, decay: 0.008 });
    return normalize(o, 0.45);
  },
  empty(r) {
    const o = buf(0.08);
    noise(o, r, { dur: 0.03, amp: 1, type: 'bp', f0: 3000, q: 2, decay: 0.006 });
    return normalize(o, 0.35);
  },
  enemyShot(r, v) {
    const o = buf(0.35);
    tone(o, { dur: 0.14, amp: 0.7, f0: 1100 + v * 120, f1: 240, wave: 'saw', decay: 0.05, lp: 3200 });
    tone(o, { dur: 0.12, amp: 0.5, f0: 520 + v * 60, f1: 130, wave: 'sq', decay: 0.04, lp: 1800 });
    noise(o, r, { dur: 0.05, amp: 0.6, type: 'bp', f0: 1400, q: 0.9, decay: 0.015 });
    tail(o, r, { at: 0.02, len: 0.3, amp: 0.06, lp: 900, decay: 0.1 });
    return normalize(o, 0.7);
  },
  plasma(r) {
    const o = buf(0.6);
    tone(o, { dur: 0.45, amp: 0.8, f0: 260, f1: 90, wave: 'saw', decay: 0.16, lp: 1400, vib: 0.06, vibRate: 25 });
    tone(o, { dur: 0.4, amp: 0.7, f0: 130, f1: 55, decay: 0.15 });
    noise(o, r, { dur: 0.2, amp: 0.4, type: 'bp', f0: 600, q: 0.7, decay: 0.07 });
    return normalize(o, 0.8);
  },
  charge() {
    const o = buf(0.5);
    tone(o, { dur: 0.45, amp: 0.5, f0: 400, f1: 1500, wave: 'tri', decay: 0.6, attack: 0.25, vib: 0.04, vibRate: 40 });
    return normalize(o, 0.4);
  },
  hit() {
    const o = buf(0.07);
    tone(o, { dur: 0.05, amp: 1, f0: 2500, decay: 0.012 });
    tone(o, { dur: 0.05, amp: 0.4, f0: 1600, decay: 0.01 });
    return normalize(o, 0.5);
  },
  head() {
    const o = buf(0.2);
    tone(o, { dur: 0.18, amp: 1, f0: 3300, decay: 0.05 });
    tone(o, { dur: 0.18, amp: 0.6, f0: 4950, decay: 0.035 });
    return normalize(o, 0.5);
  },
  kill(r) {
    const o = buf(0.5);
    noise(o, r, { dur: 0.08, amp: 0.6, type: 'bp', f0: 3000, q: 1, decay: 0.02 });
    tone(o, { at: 0.0, dur: 0.4, amp: 0.7, f0: 880, decay: 0.12 });
    tone(o, { at: 0.06, dur: 0.4, amp: 0.7, f0: 1320, decay: 0.14 });
    return normalize(o, 0.55);
  },
  clang(r, v) {
    const o = buf(0.16);
    noise(o, r, { dur: 0.04, amp: 0.8, type: 'bp', f0: 3600, q: 1.2, decay: 0.01 });
    tone(o, { dur: 0.14, amp: 0.5, f0: 1700 + v * 380, decay: 0.035 });
    tone(o, { dur: 0.14, amp: 0.3, f0: 2600 + v * 500, decay: 0.025 });
    return normalize(o, 0.55);
  },
  explode(r) {
    const o = buf(1.4);
    noise(o, r, { dur: 1.2, amp: 1.2, type: 'lp', f0: 2400, f1: 180, decay: 0.32, attack: 0.004 });
    tone(o, { dur: 0.7, amp: 1.2, f0: 85, f1: 30, decay: 0.25 });
    for (let i = 0; i < 10; i++) noise(o, r, { at: 0.05 + r.next() * 0.5, dur: 0.03, amp: 0.4, type: 'bp', f0: 2000 + r.next() * 3000, q: 2, decay: 0.008 });
    tail(o, r, { at: 0.05, len: 1.3, amp: 0.2, lp: 600, decay: 0.4 });
    return normalize(o, 0.95);
  },
  impact(r, v) {
    const o = buf(0.18);
    noise(o, r, { dur: 0.06, amp: 1, type: 'bp', f0: 1300 + v * 400, q: 0.9, decay: 0.012 });
    noise(o, r, { dur: 0.1, amp: 0.5, type: 'lp', f0: 400, decay: 0.03 });
    return normalize(o, 0.4);
  },
  whiz(r) {
    const o = buf(0.25);
    noise(o, r, { dur: 0.22, amp: 1, type: 'bp', f0: 2600, f1: 700, q: 3, decay: 0.07, attack: 0.03 });
    return normalize(o, 0.5);
  },
  step(r, v) {
    const o = buf(0.12);
    noise(o, r, { dur: 0.09, amp: 1, type: 'lp', f0: 380 + v * 60, decay: 0.022 });
    noise(o, r, { dur: 0.03, amp: 0.3, type: 'bp', f0: 2200 + v * 300, q: 1, decay: 0.006 });
    return normalize(o, 0.3);
  },
  land(r) {
    const o = buf(0.2);
    noise(o, r, { dur: 0.15, amp: 1, type: 'lp', f0: 300, decay: 0.04 });
    tone(o, { dur: 0.12, amp: 0.6, f0: 90, f1: 50, decay: 0.04 });
    return normalize(o, 0.45);
  },
  hurt(r) {
    const o = buf(0.4);
    tone(o, { dur: 0.25, amp: 1, f0: 110, f1: 55, decay: 0.08 });
    noise(o, r, { dur: 0.25, amp: 0.7, type: 'lp', f0: 900, decay: 0.06 });
    noise(o, r, { dur: 0.05, amp: 0.3, type: 'bp', f0: 2500, q: 1, decay: 0.01 });
    return normalize(o, 0.65);
  },
  heart() {
    const o = buf(0.5);
    tone(o, { dur: 0.15, amp: 1, f0: 70, f1: 45, decay: 0.05 });
    tone(o, { at: 0.2, dur: 0.15, amp: 0.7, f0: 65, f1: 42, decay: 0.05 });
    return normalize(o, 0.5);
  },
  alert() {
    const o = buf(0.2);
    tone(o, { dur: 0.06, amp: 1, f0: 1250, wave: 'sq', decay: 0.04, lp: 3000 });
    tone(o, { at: 0.08, dur: 0.07, amp: 1, f0: 1700, wave: 'sq', decay: 0.05, lp: 3500 });
    return normalize(o, 0.3);
  },
  thruster(r) {
    const o = buf(1.4);
    noise(o, r, { dur: 1.35, amp: 1, type: 'bp', f0: 1400, f1: 350, q: 0.7, decay: 0.7, attack: 0.15 });
    tone(o, { dur: 1.3, amp: 0.3, f0: 180, f1: 90, wave: 'saw', decay: 0.6, attack: 0.2, lp: 600 });
    return normalize(o, 0.5);
  },
  waveStart() {
    const o = buf(1.6);
    tone(o, { dur: 1.5, amp: 0.8, f0: 110, wave: 'saw', decay: 0.7, attack: 0.25, lp: 700 });
    tone(o, { dur: 1.5, amp: 0.6, f0: 165, wave: 'saw', decay: 0.7, attack: 0.3, lp: 800 });
    tone(o, { dur: 1.5, amp: 0.5, f0: 55, decay: 0.8, attack: 0.2 });
    return normalize(o, 0.55);
  },
  waveClear() {
    const o = buf(0.9);
    [523, 659, 784, 1046].forEach((f, i) => tone(o, { at: i * 0.09, dur: 0.5, amp: 0.6, f0: f, wave: 'tri', decay: 0.16 }));
    return normalize(o, 0.45);
  },
  ui() {
    const o = buf(0.06);
    tone(o, { dur: 0.05, amp: 1, f0: 1150, decay: 0.012 });
    return normalize(o, 0.3);
  },
  ambience(r) {
    const len = 8;
    const o = buf(len);
    const f = new Biquad('lp', 320);
    const f2 = new Biquad('bp', 1800, 0.5);
    for (let i = 0; i < o.length; i++) {
      const t = i / SR;
      const gust = 0.55 + 0.45 * Math.sin(t * 6.283 / len * 2) * Math.sin(t * 6.283 / len * 3 + 1);
      const n = r.next() * 2 - 1;
      o[i] = f.p(n) * gust * 1.6 + f2.p(n) * 0.04 * gust;
      o[i] += Math.sin(t * 6.283 * 55) * 0.05 + Math.sin(t * 6.283 * 110.5) * 0.025;
    }
    // loop crossfade
    const xf = Math.floor(SR * 0.5);
    for (let i = 0; i < xf; i++) {
      const k = i / xf;
      o[i] = o[i] * k + o[o.length - xf + i] * (1 - k);
    }
    return normalize(o.subarray(0, o.length - xf), 0.35);
  },
};

const VARIANTS = { ar: 3, sg: 2, enemyShot: 2, clang: 3, impact: 3, step: 4 };

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.buffers = {};
    this.volume = 0.8;
    this.ready = false;
    this.voices = 0;
    this.listener = { x: 0, y: 0, z: 0, yaw: 0 };
    this.ambSrc = null;
  }

  unlock() {
    try {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC({ latencyHint: 'interactive' });
        const comp = this.ctx.createDynamicsCompressor();
        comp.threshold.value = -14; comp.knee.value = 10; comp.ratio.value = 4; comp.attack.value = 0.003; comp.release.value = 0.15;
        this.master = this.ctx.createGain();
        this.master.gain.value = this.volume;
        this.master.connect(comp); comp.connect(this.ctx.destination);
        // iOS: play a silent buffer inside the gesture
        const s = this.ctx.createBufferSource();
        s.buffer = this.ctx.createBuffer(1, 1, 22050);
        s.connect(this.ctx.destination);
        s.start(0);
        setTimeout(() => this._build(), 0);
      }
      if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    } catch (e) { /* audio is optional */ }
  }

  _build() {
    const r = new Rng(4242);
    for (const name in DESIGNS) {
      const n = VARIANTS[name] || 1;
      this.buffers[name] = [];
      for (let v = 0; v < n; v++) {
        const data = DESIGNS[name](r, v);
        const b = this.ctx.createBuffer(1, data.length, SR);
        b.getChannelData(0).set(data);
        this.buffers[name].push(b);
      }
    }
    this.ready = true;
  }

  setVolume(v) { this.volume = v; if (this.master) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02); }

  suspend() { if (this.ctx && this.ctx.state === 'running') this.ctx.suspend().catch(() => {}); }
  resume() { if (this.ctx && this.ctx.state !== 'running') this.ctx.resume().catch(() => {}); }

  play(name, vol = 1, rate = 1, pan = 0, delay = 0) {
    if (!this.ready || this.ctx.state !== 'running') return;
    if (this.voices > 28 && vol < 0.6) return;
    const list = this.buffers[name];
    if (!list) return;
    const b = list[(Math.random() * list.length) | 0];
    const src = this.ctx.createBufferSource();
    src.buffer = b;
    src.playbackRate.value = rate;
    const g = this.ctx.createGain();
    g.gain.value = vol;
    src.connect(g);
    let last = g;
    if (pan !== 0 && this.ctx.createStereoPanner) {
      const p = this.ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan));
      g.connect(p); last = p;
    }
    last.connect(this.master);
    this.voices++;
    src.onended = () => { this.voices--; };
    src.start(this.ctx.currentTime + delay);
  }

  // positional one-shot relative to listener (x,z plane panning + distance falloff)
  playAt(name, x, y, z, vol = 1, rate = 1, ref = 6) {
    const L = this.listener;
    const dx = x - L.x, dz = z - L.z, dy = y - L.y;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const att = ref / (ref + Math.max(0, d - 1));
    if (att * vol < 0.03) return;
    // camera forward = (-sin yaw, -cos yaw); right = (cos yaw, -sin yaw)
    const rx = Math.cos(L.yaw), rz = -Math.sin(L.yaw);
    const pan = d > 0.5 ? (dx * rx + dz * rz) / d * 0.85 : 0;
    this.play(name, vol * att, rate, pan);
  }

  startAmbience() {
    if (!this.ready || this.ambSrc) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffers.ambience[0];
    src.loop = true;
    const g = this.ctx.createGain();
    g.gain.value = 0.0;
    g.gain.setTargetAtTime(0.55, this.ctx.currentTime, 1.0);
    src.connect(g); g.connect(this.master);
    src.start();
    this.ambSrc = src; this.ambGain = g;
  }
}
