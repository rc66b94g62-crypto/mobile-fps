// Weapon logic + first-person viewmodel animation (sway, bob, recoil springs,
// reload/switch/scope animations) + hitscan firing with feedback.
import * as THREE from 'three';
import { WEAPONS } from '../config.js';
import { rng } from '../core/rng.js';
import { buildViewmodels } from './viewmodel.js';

const _dir = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _mz = new THREE.Vector3();
const _ej = new THREE.Vector3();
const _hit = { t: 0, nx: 0, ny: 0, nz: 0, box: null };
const _ehit = { enemy: null, t: 0, head: false };

// critically-damped-ish spring
class Spring {
  constructor(k = 120, d = 14) { this.k = k; this.d = d; this.x = 0; this.v = 0; }
  update(dt, target = 0) { const a = -this.k * (this.x - target) - this.d * this.v; this.v += a * dt; this.x += this.v * dt; return this.x; }
}

export class Weapons {
  constructor(game) {
    this.g = game;
    this.vmScene = new THREE.Scene();
    this.vmCamera = new THREE.PerspectiveCamera(56, 1, 0.01, 10);
    this.vmScene.add(this.vmCamera);
    const hemi = new THREE.HemisphereLight(0x8a9ad0, 0x3a3028, 2.6);
    this.vmScene.add(hemi);
    const key = new THREE.DirectionalLight(0xc8d6ff, 3.6);
    key.position.set(-0.5, 1, 0.6);
    this.vmScene.add(key);
    const rim = new THREE.DirectionalLight(0xffa060, 2.6);
    rim.position.set(1, 0.3, -1);
    this.vmScene.add(rim);
    this.envLight = new THREE.PointLight(0xffa050, 0, 3, 1.5);
    this.envLight.position.set(0.1, 0.6, -0.2);
    this.vmScene.add(this.envLight);
    this.flashLight = new THREE.PointLight(0xffa050, 0, 2.5, 1.5);
    this.flashLight.position.set(0.2, -0.05, -0.9);
    this.vmScene.add(this.flashLight);

    const vm = buildViewmodels(game.envTexture);
    this.models = vm.models;
    this.holder = new THREE.Group();      // animated transform
    this.vmCamera.add(this.holder);
    this.arms = vm.arms;
    for (const m of this.models) { m.root.visible = false; this.holder.add(m.root); }
    this.holder.add(this.arms);

    this.state = WEAPONS.map((d) => ({ def: d, mag: d.mag }));
    this.cur = 0;
    this.next = -1;
    this.switchT = 0;      // >0 while switching
    this.cooldown = 0;
    this.reloadT = 0;      // >0 while reloading (counts down)
    this.reloadDur = 1;
    this.spread = 0;
    this.scoped = false; this.scopeT = 0;
    this.triggerHeld = false; this.semiReady = true;
    this.flashT = 0;
    this.shots = 0; this.hits = 0;
    this.lastShotT = 0;
    // anim springs
    this.kickZ = new Spring(160, 16); this.kickRot = new Spring(170, 15);
    this.swayX = new Spring(90, 13); this.swayY = new Spring(90, 13); this.swayRoll = new Spring(80, 12);
    this.bobT = 0; this.bobAmt = 0;
    this.pumpT = 0;
    this.drawT = 1;
    this.lookVX = 0; this.lookVY = 0;
    this.equip(0, true);
  }

  get def() { return this.state[this.cur].def; }
  get w() { return this.state[this.cur]; }

  reset() {
    for (const s of this.state) s.mag = s.def.mag;
    this.reloadT = 0; this.switchT = 0; this.cooldown = 0; this.spread = 0; this.scoped = false; this.scopeT = 0;
    this.shots = 0; this.hits = 0;
    this.equip(0, true);
  }

  equip(i, instant = false) {
    this.cur = i;
    this.models.forEach((m, k) => { m.root.visible = k === i; });
    this.drawT = instant ? 1 : 0;
    this.reloadT = 0;
    this.scoped = false;
    this.cooldown = Math.max(this.cooldown, instant ? 0 : 0.28);
  }

  requestSwitch(i) {
    if (i === this.cur || this.switchT > 0) return;
    this.next = i;
    this.switchT = 0.16;
    this.reloadT = 0;
    this.scoped = false;
    this.g.audio.play('draw', 0.7);
  }

  startReload() {
    const w = this.w;
    if (this.reloadT > 0 || this.switchT > 0 || w.mag >= w.def.mag) return;
    this.reloadDur = w.def.reload;
    this.reloadT = this.reloadDur;
    this.scoped = false;
    this.g.audio.play('magOut', 0.8);
    this._magInPlayed = false;
  }

  update(dt, input, realDt) {
    const g = this.g;
    const player = g.player;
    const def = this.def;
    // ---- input intents ----
    if (player.alive && g.state === 'playing') {
      if (input.selectWeapon >= 0) this.requestSwitch(input.selectWeapon);
      if (input.switchNext) this.requestSwitch((this.cur + 1) % 3);
      if (input.switchPrev) this.requestSwitch((this.cur + 2) % 3);
      if (input.reload) this.startReload();
      if (def.scope) {
        if (input.scopeToggle) this.scoped = !this.scoped && this.reloadT <= 0;
        if (!input.touchMode) this.scoped = input.scopeHeld && this.reloadT <= 0 && this.switchT <= 0;
      } else this.scoped = false;
    }
    // ---- switching ----
    if (this.switchT > 0) {
      this.switchT -= dt;
      if (this.switchT <= 0 && this.next >= 0) { this.equip(this.next); this.next = -1; }
    }
    this.drawT = Math.min(1, this.drawT + dt / 0.28);
    // ---- reload ----
    if (this.reloadT > 0) {
      this.reloadT -= dt;
      const k = 1 - this.reloadT / this.reloadDur;
      if (!this._magInPlayed && k > 0.62) { this._magInPlayed = true; g.audio.play(def.id === 'sn' ? 'bolt' : def.id === 'sg' ? 'pump' : 'magIn', 0.85); }
      if (this.reloadT <= 0) { this.w.mag = def.mag; this.reloadT = 0; }
    }
    this.scopeT += ((this.scoped ? 1 : 0) - this.scopeT) * Math.min(1, dt * 14);
    // ---- firing ----
    this.cooldown -= dt;
    const fireHeld = input.fire && player.alive && g.state === 'playing';
    if (!fireHeld) this.semiReady = true;
    if (fireHeld && this.cooldown <= 0 && this.switchT <= 0 && this.drawT >= 0.95) {
      if (this.reloadT > 0) { /* busy */ }
      else if (this.w.mag <= 0) {
        if (this.semiReady) { g.audio.play('empty', 0.8); this.semiReady = false; this.cooldown = 0.25; }
        this.startReload();
      } else if (def.auto || this.semiReady) {
        this.fire();
        this.semiReady = false;
      }
    }
    // spread recovery
    const moveSpread = Math.min(1, player.speed / 6) * def.spreadMove + (player.grounded ? 0 : def.spreadMove * 0.8);
    this.spread = Math.max(0, this.spread - def.spreadRecover * dt * (this.spread > 0 ? 1 : 0));
    this.currentSpread = (this.scoped && def.spreadScoped !== undefined ? def.spreadScoped + moveSpread * 0.3 : def.spread + moveSpread) + this.spread;

    this.flashT -= realDt;
    if (this.flashT <= 0) { for (const m of this.models) m.flash.visible = false; this.flashLight.intensity = 0; }
    this.animate(realDt, input);
  }

  fire() {
    const g = this.g, def = this.def, w = this.w;
    w.mag--;
    this.cooldown = def.fireInterval;
    this.shots++;
    const cam = g.camera;
    cam.getWorldDirection(_fwd);
    _right.set(1, 0, 0).applyQuaternion(cam.quaternion);
    _up.set(0, 1, 0).applyQuaternion(cam.quaternion);
    const ox = cam.position.x, oy = cam.position.y, oz = cam.position.z;
    // muzzle world position (approximate the viewmodel muzzle in world space)
    const ms = this.scopeT > 0.5 ? 0 : 1;
    _mz.copy(cam.position).addScaledVector(_fwd, 0.75).addScaledVector(_right, 0.2 * ms).addScaledVector(_up, -0.13 * ms);
    let anyHit = false, killed = false, head = false;
    const spread = this.currentSpread;
    for (let p = 0; p < def.pellets; p++) {
      const a = rng.next() * Math.PI * 2, r = Math.sqrt(rng.next()) * spread;
      _dir.copy(_fwd).addScaledVector(_right, Math.cos(a) * r).addScaledVector(_up, Math.sin(a) * r).normalize();
      let maxT = def.range;
      let worldHit = g.world.raycast(ox, oy, oz, _dir.x, _dir.y, _dir.z, maxT, _hit);
      const wt = worldHit ? _hit.t : maxT;
      const eh = g.enemies.raycast(ox, oy, oz, _dir.x, _dir.y, _dir.z, wt, _ehit);
      let endT = wt;
      if (eh) {
        endT = _ehit.t;
        let dmg = def.damage * (_ehit.head ? def.headMul : 1);
        if (def.falloffStart) {
          const f = Math.min(1, Math.max(0, (endT - def.falloffStart) / (def.falloffEnd - def.falloffStart)));
          dmg *= 1 - f * 0.65;
        }
        const hx = ox + _dir.x * endT, hy = oy + _dir.y * endT, hz = oz + _dir.z * endT;
        const res = g.enemies.damage(_ehit.enemy, dmg, _dir, _ehit.head, hx, hy, hz);
        anyHit = true;
        if (_ehit.head) head = true;
        if (res) killed = true;
      } else if (worldHit) {
        const hx = ox + _dir.x * wt, hy = oy + _dir.y * wt, hz = oz + _dir.z * wt;
        g.effects.impact(hx, hy, hz, _hit.nx, _hit.ny, _hit.nz, def.impactScale * (def.pellets > 1 ? 0.6 : 1));
        if (p === 0 || rng.chance(0.3)) g.audio.playAt('impact', hx, hy, hz, 0.5, 0.9 + rng.next() * 0.3, 8);
      }
      if (rng.next() < def.tracerChance) {
        const sx = _mz.x, sy = _mz.y, sz = _mz.z;
        const ex = ox + _dir.x * endT, ey = oy + _dir.y * endT, ez = oz + _dir.z * endT;
        let tx = ex - sx, ty = ey - sy, tz = ez - sz;
        const td = Math.hypot(tx, ty, tz);
        if (td > 1.5) g.effects.tracer(sx + tx / td * 0.6, sy + ty / td * 0.6, sz + tz / td * 0.6, tx / td, ty / td, tz / td, td - 0.6, def.id === 'sn' ? [0.6, 0.9, 1.2] : null, def.id === 'sn' ? 400 : 260, def.id === 'sn' ? 0.03 : 0.02);
      }
    }
    if (anyHit) {
      this.hits++;
      g.hud.hitmarker(killed ? 'kill' : head ? 'head' : 'hit');
      g.audio.play(head ? 'head' : 'hit', killed ? 0.9 : 0.7, 1 + rng.next() * 0.08);
      if (killed && def.id !== 'ar') g.hitstop(0.06);
      else if (head && def.id === 'sn') g.hitstop(0.04);
    }
    // feedback
    g.effects.muzzle(_mz.x, _mz.y, _mz.z, _fwd.x, _fwd.y, _fwd.z, def.id === 'sg' ? 1.6 : def.id === 'sn' ? 1.8 : 1);
    g.audio.play(def.sound, def.id === 'ar' ? 0.75 : 1, 0.96 + rng.next() * 0.08);
    if (def.id === 'sg') g.audio.play('pump', 0.7, 1, 0, 0.35);
    if (def.id === 'sn') g.audio.play('bolt', 0.7, 1, 0, 0.45);
    g.noise(g.player.pos, def.id === 'sn' ? 45 : 32);
    // recoil: camera punch + persistent climb
    g.recoil(def.recoilPitch, (rng.next() - 0.5) * 2 * def.recoilYaw);
    g.addTrauma(def.shake * (this.scopeT > 0.5 ? 0.5 : 1));
    this.spread = Math.min(def.spreadMax, this.spread + def.spreadPerShot);
    this.kickZ.v += def.kick * 9;
    this.kickRot.v += def.kick * 26;
    if (def.id === 'sg' || def.id === 'sn') this.pumpT = 0.001;
    // casing (sniper ejects on bolt cycle)
    _ej.copy(_mz).addScaledVector(_fwd, -0.55);
    const pv = g.player.vel;
    const ejDelay = def.id === 'ar';
    if (ejDelay) g.effects.casing(_ej.x, _ej.y, _ej.z, _right.x * 2.6 + _up.x * 1.6 + pv.x, _right.y * 2.6 + 2.2 + pv.y, _right.z * 2.6 + _up.z * 1.6 + pv.z, def.id);
    else this._pendingCasing = 0.4;
    // muzzle flash on the viewmodel
    const m = this.models[this.cur];
    m.flash.visible = this.scopeT < 0.5;
    m.flash.rotation.z = rng.next() * Math.PI * 2;
    m.flash.scale.setScalar(0.8 + rng.next() * 0.5);
    m.flash.children[0].material.uniforms.uSeed.value = rng.next();
    this.flashT = 0.045;
    this.flashLight.intensity = 3;
    this.lastShotT = g.time;
  }

  animate(dt, input) {
    const g = this.g, p = g.player;
    // pending casings for pump/bolt guns
    if (this._pendingCasing > 0) {
      this._pendingCasing -= dt;
      if (this._pendingCasing <= 0) {
        const cam = g.camera;
        cam.getWorldDirection(_fwd);
        _right.set(1, 0, 0).applyQuaternion(cam.quaternion);
        _ej.copy(cam.position).addScaledVector(_fwd, 0.3).addScaledVector(_right, 0.18).y -= 0.12;
        g.effects.casing(_ej.x, _ej.y, _ej.z, _right.x * 2 + p.vel.x, 2.4, _right.z * 2 + p.vel.z, this.def.id);
      }
    }
    // sway from look velocity
    const lv = Math.min(1, dt * 20);
    this.lookVX += (g.lookDX / Math.max(dt, 1e-3) - this.lookVX) * lv;
    this.lookVY += (g.lookDY / Math.max(dt, 1e-3) - this.lookVY) * lv;
    const sx = this.swayX.update(dt, Math.max(-0.035, Math.min(0.035, -this.lookVX * 0.006)));
    const sy = this.swayY.update(dt, Math.max(-0.03, Math.min(0.03, this.lookVY * 0.005)));
    const sr = this.swayRoll.update(dt, Math.max(-0.12, Math.min(0.12, -this.lookVX * 0.02)) + (input.moveX || 0) * -0.04);
    // bob
    const moving = p.grounded ? Math.min(1, p.speed / 6) : 0;
    this.bobAmt += (moving - this.bobAmt) * Math.min(1, dt * 8);
    this.bobT += dt * (5 + p.speed * 1.05);
    const bobX = Math.sin(this.bobT) * 0.012 * this.bobAmt;
    const bobY = -Math.abs(Math.cos(this.bobT)) * 0.012 * this.bobAmt;
    const breathe = Math.sin(g.time * 1.6) * 0.0025;
    // recoil springs
    const kz = this.kickZ.update(dt);
    const kr = this.kickRot.update(dt);
    // pump / bolt motion
    let pump = 0;
    if (this.pumpT > 0) {
      this.pumpT += dt;
      const t = (this.pumpT - 0.3) / 0.35;
      if (t > 0 && t < 1) pump = Math.sin(t * Math.PI);
      if (this.pumpT > 0.7) this.pumpT = 0;
    }
    // reload pose
    let rl = 0, magDrop = 0;
    if (this.reloadT > 0) {
      const k = 1 - this.reloadT / this.reloadDur;
      rl = Math.sin(Math.min(1, k * 1.15) * Math.PI);
      magDrop = k < 0.2 ? 0 : k < 0.45 ? (k - 0.2) / 0.25 : k < 0.62 ? 1 : k < 0.75 ? 1 - (k - 0.62) / 0.13 : 0;
    }
    // switch / draw pose
    const lower = this.switchT > 0 ? 1 - this.switchT / 0.16 : 1 - easeOut(this.drawT);
    // scope pose
    const ads = this.scopeT;
    const h = this.holder;
    const baseX = 0.19 * (1 - ads), baseY = -0.185 * (1 - ads) - 0.075 * ads, baseZ = -0.4 + 0.12 * ads;
    h.position.set(
      baseX + sx + bobX * (1 - ads),
      baseY + sy + bobY * (1 - ads) + breathe - lower * 0.25 - rl * 0.05 + p.landDip * 0.4,
      baseZ + kz * 0.6 + rl * 0.04,
    );
    h.rotation.set(
      kr * 0.5 + sy * 2 - lower * 0.9 - rl * 0.45,
      sx * 2 + rl * 0.25 + 0.045 * (1 - ads),
      sr + rl * 0.5,
      'YXZ',
    );
    const m = this.models[this.cur];
    const b = m.magBase;
    if (m.pump) m.magPivot.position.set(b.x, b.y - magDrop * 0.03, b.z + pump * 0.085);
    else m.magPivot.position.set(b.x, b.y - magDrop * 0.24, b.z + magDrop * 0.04);
    if (m.bolt && pump > 0) h.rotation.z += pump * 0.18;
    // hide viewmodel when scoped in
    const showVm = ads < 0.85;
    this.holder.visible = showVm;
  }

  setAspect(a) { this.vmCamera.aspect = a; this.vmCamera.updateProjectionMatrix(); }
}

function easeOut(t) { return 1 - Math.pow(1 - t, 3); }
