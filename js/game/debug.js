// Performance instrumentation (measure before optimizing):
//  - PerfStats: live overlay with fps, frame-interval stats (avg / worst / 1% low),
//    CPU time split (update vs render submit), draw calls, triangles, programs,
//    GPU-resource counts and an estimate of texture / render-target memory, the
//    current quality tier and render resolution, and a per-minute fps history
//    (to spot thermal throttling in long sessions).
//  - Benchmark: a fixed, repeatable ~35 s test from the settings screen. It renders
//    three fixed viewpoints under several configurations and reports, for each,
//    the fps and a synchronous "CPU+GPU" time per frame (render + 1-pixel
//    readPixels, which waits for the GPU). Comparing configurations separates
//    pixel/fill cost (resolution), post-processing, light shafts, characters and
//    the draw-call/CPU floor. GPU timer queries are not used: iOS Safari has none.
import * as THREE from 'three';
import { LEVELS } from '../render/pipeline.js';

const KB = 1024, MB = KB * KB;

function gpuName(renderer) {
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const s = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    return String(s || '?').replace(/ANGLE \((.*)\)/, '$1').slice(0, 60);
  } catch (e) { return '?'; }
}

function deviceLine() {
  const ua = navigator.userAgent;
  const os = (ua.match(/iPhone OS [\d_]+|iPad; CPU OS [\d_]+|Android [\d.]+|Mac OS X [\d_]+|Windows NT [\d.]+|Linux/) || ['?'])[0].replace(/_/g, '.');
  const br = (ua.match(/CriOS\/\d+|Chrome\/\d+|Version\/[\d.]+ (Mobile\/\w+ )?Safari|Firefox\/\d+/) || ['?'])[0];
  return `${os} / ${br} / 画面 ${innerWidth}x${innerHeight} dpr${(devicePixelRatio || 1).toFixed(2)}`;
}

// which static lighting is active (the baked lightmap is skipped if its hash does not match)
function lightName(g) {
  if (g.look !== 'photo') return '頂点(クラシック)';
  if (g.arena.lightmapped) return 'ライトマップ';
  return g.textures.lightmap ? '頂点(ライトマップ不一致)' : '頂点';
}

// rough GPU memory estimate (bytes) of textures referenced by materials + render targets
const TEX_KEYS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap', 'envMap', 'lightMap', 'bumpMap'];
function texBytes(t) {
  const img = t.image || {};
  const w = img.width || 0, h = img.height || 0;
  if (!w || !h) return 0;
  const bpp = t.type === THREE.HalfFloatType ? 8 : t.type === THREE.FloatType ? 16 : 4;
  return w * h * bpp * (t.generateMipmaps || (t.mipmaps && t.mipmaps.length > 1) ? 4 / 3 : 1);
}

function memoryEstimate(g) {
  const seen = new Set();
  let tex = 0;
  const add = (t) => { if (t && t.isTexture && !seen.has(t)) { seen.add(t); tex += texBytes(t); } };
  const visit = (o) => {
    const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : null;
    if (!mats) return;
    for (const m of mats) {
      for (const k of TEX_KEYS) add(m[k]);
      if (m.uniforms) for (const k in m.uniforms) add(m.uniforms[k].value);
    }
  };
  g.scene.traverse(visit);
  g.weapons.vmScene.traverse(visit);
  add(g.scene.environment);
  const p = g.pipeline, L = p.levelInfo;
  let rt = 0;
  const pix = p.pw * p.ph;
  rt += pix * 8; // default framebuffer: color + depth
  if (L.post && p.rtScene) {
    rt += pix * (8 + 4); // half-float color + depth
    if (L.msaa) rt += pix * L.msaa * (8 + 4); // multisampled renderbuffers
  }
  if (L.bloom) rt += (p.rtA.width * p.rtA.height * 2 + p.rtC.width * p.rtC.height * 2) * 8;
  if (L.shadows && g.key.shadow.map) rt += g.key.shadow.mapSize.x * g.key.shadow.mapSize.y * 8;
  return { tex, rt, texCount: seen.size };
}

export class PerfStats {
  constructor(game) {
    this.g = game;
    this.el = document.getElementById('fps');
    this.N = 120;
    this.iv = new Float32Array(this.N); // frame intervals (ms)
    this.up = new Float32Array(this.N); // update CPU ms
    this.rd = new Float32Array(this.N); // render submit CPU ms
    this.scratch = new Float32Array(this.N);
    this.i = 0; this.n = 0;
    this.textT = 0;
    this.memT = 99; this.mem = { tex: 0, rt: 0, texCount: 0 };
    this.gpu = gpuName(game.pipeline.renderer);
    // session / thermal trend (playing time only)
    this.playT = 0; this.mAcc = 0; this.mFrames = 0; this.minutes = [];
    this.lastLevel = -1;
  }

  record(intervalMs, updateMs, renderMs) {
    const i = this.i;
    this.iv[i] = intervalMs; this.up[i] = updateMs; this.rd[i] = renderMs;
    this.i = (i + 1) % this.N; if (this.n < this.N) this.n++;
    if (this.g.state === 'playing' && intervalMs > 0 && intervalMs < 1000) {
      this.playT += intervalMs / 1000; this.mAcc += intervalMs / 1000; this.mFrames++;
      if (this.mAcc >= 60) { this.minutes.push(Math.round(this.mFrames / this.mAcc)); if (this.minutes.length > 30) this.minutes.shift(); this.mAcc = 0; this.mFrames = 0; }
    }
  }

  resetSession() { this.playT = 0; this.mAcc = 0; this.mFrames = 0; this.minutes.length = 0; }

  summary() {
    const n = this.n;
    if (!n) return null;
    let s = 0, mx = 0, su = 0, sr = 0;
    for (let k = 0; k < n; k++) { s += this.iv[k]; if (this.iv[k] > mx) mx = this.iv[k]; su += this.up[k]; sr += this.rd[k]; }
    const sc = this.scratch.subarray(0, n);
    sc.set(this.iv.subarray(0, n));
    sc.sort();
    const p99 = sc[Math.min(n - 1, Math.floor(n * 0.99))];
    return { avg: s / n, max: mx, low1: 1000 / p99, fps: 1000 / (s / n), up: su / n, rd: sr / n };
  }

  // called once per frame; rewrites the overlay twice a second
  tick(dt) {
    if (!this.g.showFps) return;
    this.textT -= dt; this.memT += dt;
    if (this.textT > 0) return;
    this.textT = 0.5;
    const g = this.g, p = g.pipeline, r = p.renderer, L = p.levelInfo;
    if (this.memT > 4 || this.lastLevel !== p.level) { this.memT = 0; this.lastLevel = p.level; this.mem = memoryEstimate(g); }
    const s = this.summary();
    if (!s) return;
    const info = r.info;
    const mm = Math.floor(this.playT / 60), ss = Math.floor(this.playT % 60);
    const cur = this.mFrames > 30 ? Math.round(this.mFrames / Math.max(1e-3, this.mAcc)) : '-';
    const post = !L.post || p.forceNoPost ? 'ポストなし' : L.bloom ? 'HDR+ブルーム' : 'HDR';
    this.el.textContent =
      `${s.fps.toFixed(0)}fps 平均${s.avg.toFixed(1)}ms 最悪${s.max.toFixed(0)}ms 1%low ${s.low1.toFixed(0)}fps\n` +
      `CPU 更新${s.up.toFixed(2)}ms 描画命令${s.rd.toFixed(2)}ms\n` +
      `画質 ${L.name} ${p.pw}x${p.ph} (dpr${p.pixelRatio.toFixed(2)}) ${post}${L.shadows ? ' 影' : ''}${L.msaa ? ' MSAA' + L.msaa : ''}\n` +
      `DC ${info.render.calls} 三角形 ${(info.render.triangles / 1000).toFixed(1)}k シェーダ ${info.programs ? info.programs.length : '?'} tex ${info.memory.textures} geo ${info.memory.geometries}\n` +
      `メモリ推定 tex ${(this.mem.tex / MB).toFixed(1)}MB RT ${(this.mem.rt / MB).toFixed(1)}MB 照明 ${lightName(g)}\n` +
      `プレイ ${mm}:${String(ss).padStart(2, '0')} 1分平均 ${this.minutes.join(' ')}${this.minutes.length ? ' ' : ''}[${cur}]\n` +
      `GPU ${this.gpu}`;
  }
}

// ---------------------------------------------------------------- benchmark
// Viewpoints inside the arena at eye height (yaw 0 looks north / -z, +pi/2 looks west).
const VIEWS = [
  { name: '南→中央', x: 0, y: 1.65, z: 22, yaw: 0, pitch: 0.02 },
  { name: '北西→光', x: -21, y: 1.65, z: -19, yaw: -2.35, pitch: 0.06 },
  { name: '東→中央', x: 23.1, y: 1.65, z: -6, yaw: 1.87, pitch: 0.03 }, // (was x 25: inside a container)
];
// drones placed in front of each view (local offsets: forward, right, height)
const DRONES = [['scout', 9, -2.5, 3.2], ['trooper', 13, 2.5, 3.6], ['heavy', 18, -0.5, 4.2], ['scout', 7, 3.5, 2.6]];

const CONFIGS = [
  { id: 'high', label: '高 (影・MSAA)', level: 4 },
  { id: 'med', label: '中 (現行スマホ既定)', level: 3 },
  { id: 'low', label: '低 (ポストなし)', level: 1 },
  { id: 'res', label: '中 + 解像度1/4', level: 3, dprScale: 0.5 },
  { id: 'nopost', label: '中 + ポストなし', level: 3, noPost: true },
  { id: 'nocone', label: '中 + 光の筋なし', level: 3, noCones: true },
  { id: 'nochar', label: '中 + 敵・武器なし', level: 3, noChars: true },
  { id: 'tiny', label: '中 + 画素ほぼ0', level: 3, dprScale: 0.06 },
  { id: 'none', label: '描画なし', level: 3, noRender: true },
];
const WARM = 0.25, FPS_T = 0.6, SYNC_T = 0.45;

export class Benchmark {
  constructor(game, onProgress, onDone) {
    this.g = game; this.onProgress = onProgress; this.onDone = onDone;
    this.steps = [];
    for (const c of CONFIGS) for (let v = 0; v < VIEWS.length; v++) this.steps.push({ c, v });
    this.si = -1; this.phase = 'warm'; this.t = 0; this.last = 0;
    this.px = new Uint8Array(4);
    this.res = CONFIGS.map((c) => ({ c, frames: 0, time: 0, sub: 0, sync: [], views: [] }));
    this.saved = { level: game.pipeline.level, state: game.state };
    this.drones = [];
    this.t0 = performance.now();
  }

  start() {
    const g = this.g;
    g.state = 'bench';
    g.enemies.clear(); g.effects.clear();
    const mods = { hpMul: 1, accMul: 1, dmgMul: 1, reactMul: 1 };
    for (const [type] of DRONES) this.drones.push(g.enemies.spawn(type, 0, 0, mods));
    // viewmodel at its rest pose (assault rifle)
    g.weapons.equip(0, true);
    const h = g.weapons.holder;
    h.position.set(0.19, -0.185, -0.4); h.rotation.set(0, 0.045, 0, 'YXZ'); h.visible = true;
    if (g.camera.fov !== g.baseFov) { g.camera.fov = g.baseFov; g.camera.updateProjectionMatrix(); }
    this._next();
  }

  // test hook: hold one configuration + viewpoint (for same-position screenshots)
  pose(configId, v) {
    const c = CONFIGS.find((x) => x.id === configId) || CONFIGS[1];
    this._apply(c); this._view(v);
    this.steps.length = 0; this.si = 0; // stop the sequence; step() only renders now
    this.posed = c;
  }

  _apply(c) {
    const g = this.g, p = g.pipeline;
    p.dprScale = c.dprScale || 1;
    p.forceNoPost = !!c.noPost;
    if (p.level !== c.level) g.setLevel(c.level); else g.resize();
    g.arena.coneMesh.visible = !c.noCones;
    for (const d of this.drones) d.group.visible = !c.noChars;
    this.vm = !c.noChars;
  }

  _view(v) {
    const g = this.g, V = VIEWS[v], cam = g.camera;
    cam.position.set(V.x, V.y, V.z);
    cam.rotation.set(V.pitch, V.yaw, 0, 'YXZ');
    cam.updateMatrixWorld();
    const fx = -Math.sin(V.yaw), fz = -Math.cos(V.yaw); // forward
    const rx = Math.cos(V.yaw), rz = -Math.sin(V.yaw);  // right
    DRONES.forEach(([, f, r, hgt], i) => {
      const d = this.drones[i];
      d.pos.set(V.x + fx * f + rx * r, hgt, V.z + fz * f + rz * r);
      d.yaw = V.yaw + Math.PI;
      d.group.position.copy(d.pos);
      d.group.rotation.set(0, d.yaw, 0);
    });
  }

  _next() {
    this.si++;
    if (this.si >= this.steps.length) { this._finish(); return; }
    const { c, v } = this.steps[this.si];
    const prev = this.si > 0 ? this.steps[this.si - 1].c : null;
    if (c !== prev) this._apply(c);
    this._view(v);
    this.phase = 'warm'; this.t = 0;
    this.cur = { frames: 0, time: 0, sub: 0, sync: [] };
    this.onProgress(this.si + 1, this.steps.length, c.label, VIEWS[v].name);
  }

  _render(c) {
    if (c.noRender) return;
    const g = this.g;
    g.pipeline.render(g.scene, g.camera, this.vm ? g.weapons.vmScene : null, g.weapons.vmCamera, g.time);
  }

  // driven by Game.frame while the benchmark runs
  step(now) {
    const dt = this.last ? Math.min(0.25, (now - this.last) / 1000) : 0;
    this.last = now;
    if (this.posed) { this._render(this.posed); return; }
    if (this.si >= this.steps.length) return;
    const { c } = this.steps[this.si];
    const gl = this.g.pipeline.renderer.getContext();
    this.t += dt;
    const cur = this.cur;
    if (this.phase === 'warm') {
      this._render(c);
      if (this.t >= WARM) { this.phase = 'fps'; this.t = 0; }
    } else if (this.phase === 'fps') {
      const t0 = performance.now();
      this._render(c);
      cur.sub += performance.now() - t0;
      cur.frames++; cur.time += dt;
      if (this.t >= FPS_T) { this.phase = 'sync'; this.t = 0; }
    } else {
      const t0 = performance.now();
      this._render(c);
      if (!c.noRender) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.px);
      cur.sync.push(performance.now() - t0);
      if (this.t >= SYNC_T) {
        const R = this.res[CONFIGS.indexOf(c)];
        const med = median(cur.sync);
        R.frames += cur.frames; R.time += cur.time; R.sub += cur.sub; R.sync.push(med);
        R.views.push({ fps: cur.frames / Math.max(1e-3, cur.time), sync: med });
        this._next();
      }
    }
  }

  end() { this.posed = null; this._finish(); }

  _finish() {
    const g = this.g, p = g.pipeline;
    p.dprScale = 1; p.forceNoPost = false;
    g.arena.coneMesh.visible = true;
    g.enemies.clear();
    g.state = this.saved.state;
    if (p.level !== this.saved.level) g.setLevel(this.saved.level); else g.resize();
    const rows = this.res.map((R) => ({
      id: R.c.id, label: R.c.label,
      fps: R.time > 0 ? R.frames / R.time : 0,
      sub: R.frames ? R.sub / R.frames : 0,
      sync: R.sync.length ? R.sync.reduce((a, b) => a + b, 0) / R.sync.length : 0,
      views: R.views.map((v) => ({ fps: +v.fps.toFixed(1), sync: +v.sync.toFixed(2) })),
    }));
    const result = {
      version: 1,
      date: new Date().toISOString().slice(0, 16).replace('T', ' '),
      gpu: gpuName(p.renderer), device: deviceLine(), light: lightName(g),
      seconds: +((performance.now() - this.t0) / 1000).toFixed(1),
      res: { med: resText(g, 3) },
      rows, verdict: verdict(rows),
    };
    this.onDone(result);
  }
}

function median(a) {
  if (!a.length) return 0;
  const s = a.slice().sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
}

function resText(g, level) {
  const w = innerWidth, h = innerHeight;
  let dpr = Math.min(devicePixelRatio || 1, LEVELS[level].dpr);
  if (w * h * dpr * dpr > g.pipeline.maxPixels) dpr = Math.sqrt(g.pipeline.maxPixels / (w * h));
  return `${Math.floor(w * dpr)}x${Math.floor(h * dpr)}`;
}

// Plain-language reading of the numbers (all relative to the "medium" row).
function verdict(rows) {
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  const base = by.med.sync;
  if (!(base > 0)) return [];
  const pct = (x) => Math.round((x / base) * 100);
  const out = [];
  const saved = (id) => Math.max(0, base - by[id].sync);
  out.push(`中画質の1フレーム（CPU+GPU同期）: ${base.toFixed(1)}ms（60fpsの予算は16.7ms）`);
  out.push(`解像度1/4で −${saved('res').toFixed(1)}ms（${pct(saved('res'))}%）→ 画素数に比例する負荷`);
  out.push(`ポスト処理: ${saved('nopost').toFixed(1)}ms（${pct(saved('nopost'))}%）`);
  out.push(`光の筋: ${saved('nocone').toFixed(1)}ms（${pct(saved('nocone'))}%）`);
  out.push(`敵・武器: ${saved('nochar').toFixed(1)}ms（${pct(saved('nochar'))}%）`);
  out.push(`画素ほぼ0でも残る分（ドローコール等のCPU/頂点）: ${by.tiny.sync.toFixed(1)}ms（${pct(by.tiny.sync)}%）`);
  const fill = saved('res') / base;
  if (fill > 0.45) out.push('→ 判定: GPUの画素処理（解像度・シェーダ・重なり）が主なボトルネック');
  else if (by.tiny.sync / base > 0.6) out.push('→ 判定: ドローコール/CPU側が主なボトルネック');
  else out.push('→ 判定: 画素処理とCPU側の両方が効いている');
  return out;
}

export function benchText(r) {
  const lines = [
    `IRONYARD 性能テスト v${r.version}  ${r.date}`,
    `GPU: ${r.gpu}`,
    `端末: ${r.device}`,
    `中画質の描画解像度: ${r.res.med}  所要 ${r.seconds}s${r.light ? `  照明: ${r.light}` : ''}`,
    '設定 | fps | 描画命令CPU ms | CPU+GPU同期 ms | 視点別(fps/ms)',
  ];
  for (const x of r.rows) {
    lines.push(`${x.label} | ${x.fps.toFixed(1)} | ${x.sub.toFixed(2)} | ${x.sync.toFixed(2)} | ${x.views.map((v) => `${v.fps}/${v.sync}`).join(' ')}`);
  }
  lines.push('', ...r.verdict);
  return lines.join('\n');
}
