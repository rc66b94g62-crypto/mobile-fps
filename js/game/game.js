// Game orchestrator: owns every subsystem, the state machine
// (title / playing / paused / dying / over), camera feel (recoil, shake,
// hitstop, FOV), auto quality, settings, and the test hooks.
import * as THREE from 'three';
import { Pipeline, PRESET_LEVEL, LEVELS } from '../render/pipeline.js';
import { generateTextures } from '../world/textures.js';
import { loadAssets } from '../world/assets.js';
import { SUN_DIR } from '../world/arena.js';
import { buildScene } from './scene.js';
import { PLAYER, WEAPONS, ENEMY_TYPES, SCORE } from '../config.js';
import { AudioEngine } from '../core/audio.js';
import { load, save } from '../core/storage.js';
import { rng } from '../core/rng.js';
import { Effects } from './effects.js';
import { Player } from './player.js';
import { Weapons } from './weapons.js';
import { Enemies } from './enemies.js';
import { Waves } from './waves.js';
import { Hud } from './hud.js';
import { PerfStats, Benchmark } from './debug.js';

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
const NAMES = { scout: 'スカウト', trooper: 'トルーパー', heavy: 'ヘビー' };
const START = { x: 0, z: 22, yaw: 0 };
const _ehit = { enemy: null, t: 0, head: false };
const _whit = { t: 0, nx: 0, ny: 0, nz: 0, box: null };
const _fwd = new THREE.Vector3();

export const DEFAULT_SETTINGS = { sens: 1, scopeSens: 0.6, vol: 0.8, quality: 'auto', invert: false, showFps: false };

export class Game {
  constructor(canvas) {
    this.canvas = canvas;
    this.state = 'loading';
    this.time = 0;
    this.manualClock = false;
    this.last = 0;
    this.fpsAcc = 0; this.fpsFrames = 0; this.fps = 60; this.frameMs = 16;
    this.score = 0; this.kills = 0; this.headshots = 0;
    this.best = load('best', 0);
    this.settings = Object.assign({}, DEFAULT_SETTINGS, load('settings', {}));
    // camera feel
    this.trauma = 0; this.punchP = 0; this.punchY = 0; this.hitstopT = 0;
    this.lookDX = 0; this.lookDY = 0;
    this.damagePulse = 0; this.strafeTilt = 0;
    this.dyingT = 0; this.heartT = 0;
    this.aimTarget = null;
    this.onGameOver = () => {};
    // auto quality
    this.aq = { acc: 0, frames: 0, slow: 0, good: 0, lockedMax: LEVELS.length - 1 };
    this.input = null; // assigned by main.js
  }

  async init(progress) {
    this.pipeline = new Pipeline(this.canvas);
    progress(0.05, 'TEXTURES');
    await nextFrame();
    // photographic CC0 materials + HDRI sky (falls back to procedural textures; ?look=classic forces the old look)
    const q0 = new URLSearchParams(location.search);
    const classic = q0.get('look') === 'classic';
    // ?lm=0 keeps the per-vertex lighting (for before/after comparisons)
    const photo = classic ? null : await loadAssets(this.pipeline.renderer, (p) => progress(0.05 + p * 0.3, 'TEXTURES'), { lightmap: q0.get('lm') !== '0' });
    this.look = photo ? 'photo' : 'classic';
    const proc = generateTextures((p) => progress(0.35 + p * 0.13, 'TEXTURES'), photo ? photo.slots : new Set());
    this.textures = photo ? Object.assign(proc, photo) : proc;
    progress(0.52, 'ARENA');
    await nextFrame();
    const qs = new URLSearchParams(location.search);
    // Khronos PBR Neutral keeps the calibrated material colours (compared with ACES / AgX on the same views)
    this.pipeline.setTonemap(qs.get('tm') || (qs.get('look') === 'classic' ? 'aces' : 'neutral'));
    const built = buildScene(this.pipeline.renderer, this.textures);
    Object.assign(this, built);
    this.world = this.arena.world;
    progress(0.75, 'DRONES');
    await nextFrame();
    this.camera = new THREE.PerspectiveCamera(70, 1, 0.05, 500);
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera);
    this.audio = new AudioEngine();
    this.audio.setVolume(this.settings.vol);
    this.effects = new Effects(this.scene, this.world, this.textures);
    this.player = new Player(this.world);
    this.player.reset(START.x, START.z, START.yaw);
    this.weapons = new Weapons(this);
    this.enemies = new Enemies(this);
    this.waves = new Waves(this);
    this.hud = new Hud(this);
    this.perf = new PerfStats(this);
    this.showFps = this.settings.showFps;
    progress(0.88, 'SHADERS');
    await nextFrame();
    this.applyQuality(true);
    this.resize();
    // warm up shader programs: show one drone of each type + every effect once
    this._warmup();
    await nextFrame();
    progress(1, 'READY');
  }

  _warmup() {
    const mods = { hpMul: 1, accMul: 1, dmgMul: 1, reactMul: 1 };
    for (const t of ['scout', 'trooper', 'heavy']) this.enemies.spawn(t, 0, 0, mods);
    this.effects.explosion(0, -50, 0, 1);
    this.effects.casing(0, -50, 0, 0, 0, 0, 'ar');
    this.effects.debrisBurst(0, -50, 0, 0xffffff, 2);
    this.camera.position.set(0, 6, 14); this.camera.lookAt(0, 2, 0);
    for (const m of this.weapons.models) { m.root.visible = true; m.flash.visible = true; }
    this.pipeline.compile(this.scene, this.camera);
    this.pipeline.compile(this.weapons.vmScene, this.weapons.vmCamera);
    this.pipeline.render(this.scene, this.camera, this.weapons.vmScene, this.weapons.vmCamera, 0);
    for (const m of this.weapons.models) m.flash.visible = false;
    this.weapons.equip(0, true);
    this.enemies.clear();
    this.effects.clear();
    this._warmLevel = this.pipeline.level;
  }

  // ---------------------------------------------------------------- quality
  applyQuality(initial = false) {
    const q = this.settings.quality;
    let level;
    if (q === 'auto') {
      const touch = matchMedia('(pointer: coarse)').matches;
      level = initial || this.pipeline.level < 0 ? (touch ? 3 : 4) : this.pipeline.level;
      const forced = new URLSearchParams(location.search).get('q');
      if (forced && PRESET_LEVEL[forced] !== undefined) level = PRESET_LEVEL[forced];
      this.aq.lockedMax = touch ? 3 : LEVELS.length - 1;
    } else level = PRESET_LEVEL[q];
    this.aq.slow = 0; this.aq.good = 0; this.aq.acc = 0; this.aq.frames = 0;
    this.setLevel(level);
  }

  setLevel(level) {
    const prev = this.pipeline.level;
    this.pipeline.setLevel(level, this.scene);
    const L = this.pipeline.levelInfo;
    this.effects.setLights(L.post || level >= 1);
    // additive light shafts read brighter without the HDR pass (encoded per-fragment)
    // (the photographic look has a brighter sky and fog, so the shafts need less)
    this.arena.coneMat.uniforms.uStrength.value = (L.post ? 0.55 : 0.3) * (this.look === 'photo' ? 0.45 : 1);
    for (const d of this.enemies.list) d.body.castShadow = L.shadows;
    this.resize();
    if (prev >= 0 && prev !== level && this.camera) {
      // compile the new variants now (one hitch at the switch instead of several later)
      const hidden = [];
      for (const d of this.enemies.list) if (!d.group.visible) { d.group.visible = true; hidden.push(d); }
      this.pipeline.compile(this.scene, this.camera);
      this.pipeline.compile(this.weapons.vmScene, this.weapons.vmCamera);
      for (const d of hidden) d.group.visible = false;
    }
  }

  _autoQuality(dt) {
    if (this.settings.quality !== 'auto' || this.manualClock || this.state !== 'playing') return;
    const a = this.aq;
    a.acc += dt; a.frames++;
    if (a.acc < 1.5) return;
    const fps = a.frames / a.acc;
    a.acc = 0; a.frames = 0;
    const lv = this.pipeline.level;
    // the lowest level (sub-native resolution) is only for really slow devices; a 30fps
    // refresh cap (e.g. iOS Low Power Mode) should not push the image quality that far
    if (fps < 50 && lv > (fps < 26 ? 0 : 1)) {
      a.slow++;
      if (a.slow >= (fps < 38 ? 1 : 2)) {
        a.slow = 0; a.good = 0;
        // never climb back above a level that proved too slow
        a.lockedMax = Math.min(a.lockedMax, lv - 1);
        this.setLevel(lv - 1);
      }
    } else if (fps > 58.5 && lv < a.lockedMax) {
      a.slow = 0;
      if (++a.good >= 4) { a.good = 0; this.setLevel(lv + 1); }
    } else { a.slow = 0; a.good = 0; }
  }

  // ---------------------------------------------------------------- settings
  saveSettings() {
    save('settings', this.settings);
    const s = this.settings;
    if (this.input) { this.input.sens = s.sens; this.input.invertY = s.invert; }
    this.audio.setVolume(s.vol);
    this.showFps = s.showFps;
    document.getElementById('fps').classList.toggle('hidden', !s.showFps);
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.pipeline.setSize(w, h);
    this.camera.aspect = w / h;
    this.baseFov = this.vFov(PLAYER.hFov);
    this.camera.fov = this.baseFov;
    this.camera.updateProjectionMatrix();
    this.weapons.setAspect(w / h);
    if (this.input) this.input.measure();
  }

  vFov(hFov) {
    const a = this.camera.aspect;
    const v = 2 * Math.atan(Math.tan((hFov * Math.PI) / 360) / a) * (180 / Math.PI);
    return Math.max(50, Math.min(78, v));
  }

  // ---------------------------------------------------------------- run flow
  startRun() {
    this.perf.resetSession();
    this.enemies.clear();
    this.effects.clear();
    this.player.reset(START.x, START.z, START.yaw);
    this.weapons.reset();
    this.waves.reset();
    this.hud.reset();
    this.score = 0; this.kills = 0; this.headshots = 0;
    this.trauma = 0; this.punchP = 0; this.punchY = 0; this.hitstopT = 0; this.damagePulse = 0; this.dyingT = 0;
    this.newBest = false;
    this.state = 'playing';
    this.hud.show(true);
    if (this.input) { this.input.releaseAll(); this.input.consumeLook(); this.input.enabled = true; }
    this.audio.resume();
  }

  pause() {
    if (this.state !== 'playing') return false;
    this.state = 'paused';
    if (this.input) { this.input.enabled = false; this.input.releaseAll(); }
    this.audio.suspend();
    return true;
  }

  resume() {
    if (this.state !== 'paused') return;
    this.state = 'playing';
    if (this.input) { this.input.consumeLook(); this.input.enabled = true; }
    this.audio.resume();
  }

  toTitle() {
    this.state = 'title';
    this.enemies.clear();
    this.effects.clear();
    this.hud.show(false);
    if (this.input) { this.input.enabled = false; this.input.releaseAll(); this.input.exitLock(); }
    this.audio.resume();
  }

  // ---------------------------------------------------------------- events from subsystems
  addScore(n) { this.score += n; }
  noise(pos, r) { this.enemies.noise(pos, r); }
  hitstop(t) { this.hitstopT = Math.max(this.hitstopT, t); }
  addTrauma(t) { this.trauma = Math.min(1, this.trauma + t); }
  recoil(pitch, yaw) {
    // part of the kick is visual (springs back), part is real aim climb
    this.punchP += pitch * 0.55; this.punchY += yaw * 0.5;
    this.player.pitch = Math.min(1.45, this.player.pitch + pitch * 0.45);
    this.player.yaw -= yaw * 0.5;
  }

  onKill(d, head) {
    const def = ENEMY_TYPES[d.type];
    const pts = def.score + (head ? SCORE.headshotBonus : 0) + Math.max(0, this.waves.wave - 1) * 10;
    this.score += pts;
    this.kills++;
    if (head) this.headshots++;
    this.waves.onKill();
    this.hud.killfeed(`<b>${NAMES[d.type]}</b> 撃破${head ? ' <span class="hs">HEADSHOT</span>' : ''} +${pts}`);
    this.audio.play('kill', 0.8, head ? 1.12 : 1);
  }

  playerHit(dmg, fromX, fromZ) {
    const p = this.player;
    if (!p.alive || this.state !== 'playing') return;
    const died = p.damage(dmg);
    this.hud.damageFrom(fromX, fromZ, dmg);
    this.damagePulse = Math.min(1, this.damagePulse + 0.25 + dmg / 40);
    this.addTrauma(0.18 + dmg * 0.012);
    this.audio.play('hurt', Math.min(1, 0.5 + dmg / 30), 0.95 + rng.next() * 0.1);
    // flinch
    this.punchP += (rng.next() - 0.3) * 0.02; this.punchY += (rng.next() - 0.5) * 0.03;
    if (died) this._die();
  }

  _die() {
    this.state = 'dying';
    this.dyingT = 0;
    if (this.input) { this.input.enabled = false; this.input.releaseAll(); }
    this.weapons.scoped = false;
    this.hud.banner('ELIMINATED', '', 2);
    if (this.score > this.best) { this.best = this.score; this.newBest = true; save('best', this.best); }
  }

  get accuracy() { return this.weapons.shots ? this.weapons.hits / this.weapons.shots : 0; }

  // ---------------------------------------------------------------- frame
  update(realDt) {
    this.time += realDt;
    this.arena.update(realDt);
    const inGame = this.state === 'playing' || this.state === 'dying';
    if (this.audio.ready && !this.audio.ambSrc) this.audio.startAmbience();

    if (!inGame) {
      if (this.state === 'title' || this.state === 'loading' || this.state === 'over') {
        const t = this.time * 0.05;
        this.camera.position.set(Math.sin(t) * 19, 6.5 + Math.sin(t * 1.7) * 0.8, Math.cos(t) * 19);
        this.camera.lookAt(0, 2.2, 0);
        this.camera.rotation.z = 0;
        if (this.camera.fov !== this.baseFov) { this.camera.fov = this.baseFov; this.camera.updateProjectionMatrix(); }
        this.effects.update(realDt);
      }
      this._listener();
      this._post(realDt);
      return;
    }

    // ---- time scale (hitstop / death slow-mo) ----
    let ts = 1;
    if (this.hitstopT > 0) { this.hitstopT -= realDt; ts = 0.06; }
    if (this.state === 'dying') ts = Math.min(ts, 0.35 + Math.min(0.65, this.dyingT * 0.4));
    const dt = realDt * ts;

    // ---- input ----
    const inp = this.input;
    const w = this.weapons;
    if (inp) {
      inp.poll();
      const scopedK = w.scopeT > 0.5 ? this.settings.scopeSens * (this.camera.fov / this.baseFov) * 1.6 : 1;
      const friction = this.aimTarget && inp.touchMode ? 0.62 : 1;
      inp.lookScale = Math.min(1, scopedK) * friction;
      inp.sens = this.settings.sens; inp.invertY = this.settings.invert;
    }
    const p = this.player;
    this.lookDX = 0; this.lookDY = 0;
    if (inp && this.state === 'playing') {
      this.lookDX = inp.lookX; this.lookDY = inp.lookY;
      inp.lookX = 0; inp.lookY = 0;
      p.yaw -= this.lookDX;
      p.pitch = Math.max(-1.45, Math.min(1.45, p.pitch - this.lookDY));
    }
    const mx = inp && this.state === 'playing' ? inp.moveX : 0, my = inp && this.state === 'playing' ? inp.moveY : 0;
    p.update(dt, mx, my, inp ? inp.jump : false, w.scopeT > 0.5);
    if (p.events.step) this.audio.play('step', 0.32, 0.9 + rng.next() * 0.2);
    if (p.events.landed) { this.audio.play('land', 0.35 + p.events.landed * 0.5); this.addTrauma(p.events.landed * 0.15); }

    // ---- camera ----
    this._camera(realDt, dt);

    // ---- simulation ----
    w.update(dt, inp || NO_INPUT, realDt);
    this.enemies.update(dt);
    this.waves.update(dt);
    this.effects.update(dt);
    this._aim();
    this._shadowFollow();

    // low HP heartbeat
    if (p.alive && p.hp < 30) {
      this.heartT -= realDt;
      if (this.heartT <= 0) { this.heartT = 0.75 + p.hp / 60; this.audio.play('heart', 0.55); }
    }
    if (this.state === 'dying') {
      this.dyingT += realDt;
      if (this.dyingT > 2.3) { this.state = 'over'; this.hud.show(false); this.onGameOver(); }
    }
    this._listener();
    this.hud.update(realDt);
    this._post(realDt);
    if (inp) inp.clearEdges();
  }

  _camera(realDt, dt) {
    const p = this.player, cam = this.camera, w = this.weapons;
    // recoil punch recovery
    const rk = Math.exp(-realDt * 10);
    this.punchP *= rk; this.punchY *= rk;
    // trauma shake (smooth noise from layered sines)
    this.trauma = Math.max(0, this.trauma - realDt * 1.5);
    const s = this.trauma * this.trauma;
    const t = this.time * 31;
    const shP = s * 0.03 * (Math.sin(t * 1.13) + Math.sin(t * 2.71 + 1.3) * 0.5);
    const shY = s * 0.03 * (Math.sin(t * 1.37 + 2.1) + Math.sin(t * 2.29 + 0.4) * 0.5);
    const shR = s * 0.045 * Math.sin(t * 0.91 + 4.2);
    // strafe tilt
    const rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw);
    const side = (p.vel.x * rx + p.vel.z * rz) / PLAYER.speed;
    this.strafeTilt += (-side * 0.018 - this.strafeTilt) * Math.min(1, realDt * 8);
    let eye = p.eyeY();
    let roll = this.strafeTilt + shR;
    if (this.state === 'dying') {
      const k = Math.min(1, this.dyingT / 0.9);
      const e = 1 - (1 - k) * (1 - k);
      eye = p.pos.y + PLAYER.eye - e * 1.25;
      roll += e * 0.5;
    }
    cam.position.set(p.pos.x, eye, p.pos.z);
    cam.rotation.set(p.pitch + this.punchP + shP, p.yaw + this.punchY + shY, roll);
    // FOV: sniper zoom
    const def = w.def;
    const target = def.scope ? THREE.MathUtils.lerp(this.baseFov, def.scopeFov, Math.max(0, (w.scopeT - 0.5) * 2)) : this.baseFov;
    const fov = target;
    if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; cam.updateProjectionMatrix(); }
    cam.updateMatrixWorld();
  }

  _aim() {
    const cam = this.camera;
    cam.getWorldDirection(_fwd);
    const o = cam.position;
    const wt = this.world.raycast(o.x, o.y, o.z, _fwd.x, _fwd.y, _fwd.z, 80, _whit) ? _whit.t : 80;
    this.aimTarget = this.enemies.raycast(o.x, o.y, o.z, _fwd.x, _fwd.y, _fwd.z, wt, _ehit) ? _ehit.enemy : null;
  }

  _shadowFollow() {
    if (!this.pipeline.levelInfo.shadows) return;
    const p = this.player.pos;
    // snap to shadow texels to avoid shimmering
    const step = 40 / 1024;
    const x = Math.round(p.x / step) * step, z = Math.round(p.z / step) * step;
    this.key.target.position.set(x, 0, z);
    this.key.position.set(x + SUN_DIR.x * 40, SUN_DIR.y * 40, z + SUN_DIR.z * 40);
    this.key.target.updateMatrixWorld();
  }

  _listener() {
    const L = this.audio.listener, c = this.camera.position;
    L.x = c.x; L.y = c.y; L.z = c.z; L.yaw = this.state === 'playing' || this.state === 'dying' ? this.player.yaw : 0;
  }

  _post(dt) {
    const f = this.pipeline.fx;
    const p = this.player;
    const inGame = this.state === 'playing' || this.state === 'dying' || this.state === 'paused';
    this.damagePulse = Math.max(0, this.damagePulse - dt * 1.8);
    const low = inGame && p.alive && p.hp < 35 ? (1 - p.hp / 35) * (0.7 + 0.3 * Math.sin(this.time * 5.5)) : 0;
    f.uDamage.value = inGame ? this.damagePulse * 0.8 : 0;
    f.uLowHp.value = low * 0.8;
    f.uChroma.value = inGame ? this.damagePulse * 1.4 + (this.weapons.scopeT > 0.85 ? 0.4 : 0) : 0;
    f.uDesat.value = this.state === 'dying' ? Math.min(0.85, this.dyingT * 0.6) : this.state === 'over' ? 0.5 : low * 0.35;
    f.uFlash.value = 0;
    f.uVignette.value = this.weapons.scopeT > 0.85 ? 0.15 : 0.32;
  }

  render() {
    const vm = this.state === 'playing' || this.state === 'paused' || (this.state === 'dying' && this.dyingT < 0.4);
    this.pipeline.render(this.scene, this.camera, vm ? this.weapons.vmScene : null, this.weapons.vmCamera, this.time);
  }

  frame(now) {
    const interval = this.last ? now - this.last : 0;
    this.last = now;
    if (this.bench) { this.bench.step(now); return; }
    const t0 = performance.now();
    const dt = Math.min(0.1, Math.max(0, interval / 1000));
    if (!this.manualClock) {
      if (this.state !== 'paused') this.update(dt);
      this._autoQuality(dt);
    }
    const t1 = performance.now();
    this.render();
    const t2 = performance.now();
    this.frameMs += (t2 - t0 - this.frameMs) * 0.1;
    this.fpsAcc += dt; this.fpsFrames++;
    if (this.fpsAcc >= 0.5) { this.fps = this.fpsFrames / this.fpsAcc; this.fpsAcc = 0; this.fpsFrames = 0; }
    this.perf.record(interval, t1 - t0, t2 - t1);
    this.perf.tick(dt);
  }

  // fixed, repeatable performance test (see debug.js); onDone receives the result
  runBenchmark(onProgress, onDone) {
    if (this.bench) return;
    this.bench = new Benchmark(this, onProgress, (res) => {
      this.bench = null;
      this.last = 0;
      window.__benchResult = res;
      onDone(res);
    });
    this.bench.start();
  }

  // test hook: freeze a benchmark viewpoint/config (call benchPose(null) to release)
  benchPose(configId, view = 0) {
    if (configId === null) { if (this.bench) this.bench.end(); return; }
    if (!this.bench) this.runBenchmark(() => {}, () => {});
    this.bench.pose(configId, view);
    this.bench._render(this.bench.posed);
  }

  advanceTime(ms) {
    this.manualClock = true;
    const steps = Math.max(1, Math.round(ms / (1000 / 60)));
    for (let i = 0; i < steps; i++) if (this.state !== 'paused') this.update(1 / 60);
    this.render();
  }

  textState() {
    const c = this.camera.position, p = this.player, w = this.weapons;
    return {
      coords: 'x=east+, y=up, z=south+ (north is -z); yaw 0 looks north, yaw +pi/2 looks west',
      state: this.state,
      player: {
        x: +p.pos.x.toFixed(2), y: +p.pos.y.toFixed(2), z: +p.pos.z.toFixed(2),
        yaw: +p.yaw.toFixed(3), pitch: +p.pitch.toFixed(3), hp: Math.round(p.hp), alive: p.alive, grounded: p.grounded,
        speed: +p.speed.toFixed(2),
      },
      weapon: { id: w.def.id, mag: w.w.mag, reloading: w.reloadT > 0, scoped: w.scopeT > 0.5, shots: w.shots, hits: w.hits },
      wave: { n: this.waves.wave, phase: this.waves.phase, remaining: this.waves.remaining, queued: this.waves.queue.length },
      score: this.score, kills: this.kills, best: this.best,
      aimOnEnemy: !!this.aimTarget,
      enemies: this.enemies.textState(),
      camera: { x: +c.x.toFixed(2), y: +c.y.toFixed(2), z: +c.z.toFixed(2), fov: +this.camera.fov.toFixed(1) },
      render: { level: this.pipeline.levelInfo.name, calls: this.pipeline.renderer.info.render.calls, tris: this.pipeline.renderer.info.render.triangles, dpr: +this.pipeline.pixelRatio.toFixed(2), fps: +this.fps.toFixed(1), res: `${this.pipeline.pw}x${this.pipeline.ph}`, programs: this.pipeline.renderer.info.programs.length, light: this.arena.lightmapped ? 'lightmap' : 'vertex' },
    };
  }
}

const NO_INPUT = { fire: false, scopeHeld: false, jump: false, reload: false, switchNext: false, switchPrev: false, scopeToggle: false, selectWeapon: -1, touchMode: false, moveX: 0, moveY: 0 };
