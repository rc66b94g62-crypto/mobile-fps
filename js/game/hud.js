// DOM HUD. Writes are cached (only touch the DOM when a value changes) and
// transient animations use the Web Animations API, so no layout thrash per frame.
import { WEAPONS, PLAYER } from '../config.js';

const $ = (id) => document.getElementById(id);

export class Hud {
  constructor(game) {
    this.g = game;
    this.root = $('hud');
    this.el = {
      hpFill: $('hpFill'), hpLag: $('hpLag'), hpNum: $('hpNum'),
      wave: $('waveLabel').querySelector('b'), left: $('enemyLeft').querySelector('.num'),
      score: $('score'), killfeed: $('killfeed'),
      cross: $('crosshair'), chT: null, hit: $('hitmarker'), dirs: $('dmgDirs'),
      banner: $('banner'), bMain: null, bSub: null,
      wName: $('weaponName'), mag: $('ammoMag'), size: $('ammoSize'), rbar: $('reloadBar'), rfill: null,
      scope: $('scope'), lowHp: $('lowHp'), dmg: $('dmgFlash'), fps: $('fps'),
      tReloadRing: document.querySelector('#tReload .ring circle'), tSwitchLabel: $('tSwitchLabel'), tScope: $('tScope'), tFire: $('tFire'),
    };
    const e = this.el;
    e.ch = [...e.cross.querySelectorAll('.ch')];
    e.bMain = e.banner.querySelector('.banner-main'); e.bSub = e.banner.querySelector('.banner-sub');
    e.rfill = e.rbar.querySelector('i');
    this.cache = {};
    this.hpLag = 100;
    this.bannerT = 0;
    this.dmgFlashT = 0;
    // damage direction indicators (pool of 4)
    this.dirs = [];
    for (let i = 0; i < 4; i++) {
      const d = document.createElement('div');
      d.className = 'dmg-dir';
      d.appendChild(document.createElement('i'));
      e.dirs.appendChild(d);
      this.dirs.push({ el: d, x: 0, z: 0, t: 0 });
    }
    this.dirI = 0;
    this.feed = [];
    this.displayScore = 0;
    this.gap = 9;
  }

  _set(key, el, prop, val) {
    if (this.cache[key] === val) return;
    this.cache[key] = val;
    if (prop === 'text') el.textContent = val;
    else if (prop === 'transform') el.style.transform = val;
    else if (prop === 'opacity') el.style.opacity = val;
    else if (prop === 'class') { const [c, on] = val.split(':'); el.classList.toggle(c, on === '1'); }
    else if (prop === 'dash') el.style.strokeDashoffset = val;
  }

  reset() {
    this.hpLag = 100; this.displayScore = 0;
    this.cache = {};
    for (const f of this.feed) f.el.remove();
    this.feed.length = 0;
    for (const d of this.dirs) { d.t = 0; d.el.style.opacity = 0; }
    this.el.banner.classList.remove('show');
    this.bannerT = 0;
    this.dmgFlashT = 0;
  }

  show(on) { this.root.classList.toggle('hidden', !on); }

  hitmarker(kind) {
    const h = this.el.hit;
    h.classList.toggle('kill', kind === 'kill');
    h.classList.toggle('head', kind === 'head');
    const s = kind === 'kill' ? 1.35 : 1;
    if (h.animate) {
      h.animate([
        { opacity: 1, transform: `scale(${s * 0.75})` },
        { opacity: 1, transform: `scale(${s})`, offset: 0.25 },
        { opacity: 0, transform: `scale(${s * 1.08})` },
      ], { duration: kind === 'kill' ? 360 : 220, easing: 'ease-out' });
    }
  }

  damageFrom(x, z, amount) {
    // reuse an indicator already pointing roughly the same way
    const p = this.g.player.pos;
    let slot = null;
    const a = Math.atan2(x - p.x, z - p.z);
    for (const d of this.dirs) {
      if (d.t > 0 && Math.abs(Math.atan2(Math.sin(a - d.a), Math.cos(a - d.a))) < 0.35) { slot = d; break; }
    }
    if (!slot) { slot = this.dirs[this.dirI]; this.dirI = (this.dirI + 1) % this.dirs.length; }
    slot.x = x; slot.z = z; slot.a = a; slot.t = 1.1; slot.k = Math.min(1, 0.45 + amount / 25);
    this.dmgFlashT = Math.min(0.5, this.dmgFlashT + amount / 60);
  }

  killfeed(html) {
    const el = document.createElement('div');
    el.className = 'kf';
    el.innerHTML = html;
    this.el.killfeed.prepend(el);
    this.feed.unshift({ el, t: 3.2 });
    while (this.feed.length > 4) { const f = this.feed.pop(); f.el.remove(); }
  }

  banner(main, sub, dur = 2) {
    this.el.bMain.textContent = main;
    this.el.bSub.textContent = sub || '';
    this.el.banner.classList.add('show');
    this.bannerT = dur;
  }

  update(dt) {
    const g = this.g, e = this.el, p = g.player, w = g.weapons;
    // ---- health ----
    const hp = Math.max(0, p.hp);
    this.hpLag = this.hpLag > hp ? Math.max(hp, this.hpLag - dt * 45) : hp;
    this._set('hpF', e.hpFill, 'transform', `scaleX(${(hp / PLAYER.maxHp).toFixed(3)})`);
    this._set('hpL', e.hpLag, 'transform', `scaleX(${(this.hpLag / PLAYER.maxHp).toFixed(3)})`);
    this._set('hpN', e.hpNum, 'text', String(Math.ceil(hp)));
    this._set('hpLow', e.hpFill, 'class', 'low:' + (hp < 35 ? 1 : 0));
    // low HP / damage vignette (DOM fallback; the post pass also does this when available)
    const post = g.pipeline.levelInfo.post;
    const low = hp < 35 && p.alive ? (1 - hp / 35) * (0.75 + 0.25 * Math.sin(g.time * 5.5)) : 0;
    this._set('lowHp', e.lowHp, 'opacity', post ? '0' : low.toFixed(2));
    this.dmgFlashT = Math.max(0, this.dmgFlashT - dt * 1.6);
    this._set('dmgF', e.dmg, 'opacity', post ? '0' : Math.min(1, this.dmgFlashT * 2).toFixed(2));
    // ---- wave / enemies / score ----
    this._set('wave', e.wave, 'text', String(Math.max(1, g.waves.wave)));
    this._set('left', e.left, 'text', String(g.waves.remaining));
    if (this.displayScore !== g.score) {
      const d = g.score - this.displayScore;
      this.displayScore += Math.sign(d) * Math.max(1, Math.ceil(Math.abs(d) * Math.min(1, dt * 10)));
      if (Math.abs(g.score - this.displayScore) < 1) this.displayScore = g.score;
    }
    this._set('score', e.score, 'text', String(this.displayScore));
    // ---- ammo ----
    const def = w.def, st = w.w;
    this._set('wName', e.wName, 'text', def.name);
    this._set('mag', e.mag, 'text', String(st.mag));
    this._set('size', e.size, 'text', '/' + def.mag);
    this._set('magLow', e.mag, 'class', 'low:' + (st.mag <= Math.ceil(def.mag * 0.25) ? 1 : 0));
    const rk = w.reloadT > 0 ? 1 - w.reloadT / w.reloadDur : 0;
    this._set('rOn', e.rbar, 'class', 'on:' + (w.reloadT > 0 ? 1 : 0));
    this._set('rFill', e.rfill, 'transform', `scaleX(${rk.toFixed(2)})`);
    if (e.tReloadRing) this._set('ring', e.tReloadRing, 'dash', (132 * (1 - rk)).toFixed(1));
    this._set('swl', e.tSwitchLabel, 'text', WEAPONS[(w.cur + 1) % 3].short);
    if (this.cache.tScopeVis !== !!def.scope) {
      this.cache.tScopeVis = !!def.scope;
      e.tScope.classList.toggle('hidden', !def.scope);
      if (g.input) g.input.measure(); // button hit-areas changed
    }
    this._set('tScopeOn', e.tScope, 'class', 'on:' + (w.scoped ? 1 : 0));
    if (this.cache.scopeShown !== (def.scope && def.scope && w.scopeT > 0.85)) {
      this.cache.scopeShown = def.scope && w.scopeT > 0.85;
      e.scope.classList.toggle('hidden', !this.cache.scopeShown);
    }
    // ---- crosshair: gap follows the real cone of fire ----
    const H = window.innerHeight;
    const half = Math.tan((g.camera.fov * Math.PI) / 360);
    const gap = Math.max(5, Math.min(60, (Math.tan(w.currentSpread || 0) / half) * (H / 2)));
    this.gap += (gap - this.gap) * Math.min(1, dt * 18);
    const gp = Math.round(this.gap * 2) / 2;
    if (this.cache.gap !== gp) {
      this.cache.gap = gp;
      e.ch[0].style.transform = `translateY(${-gp + 9}px)`;
      e.ch[1].style.transform = `translateY(${gp - 9}px)`;
      e.ch[2].style.transform = `translateX(${-gp + 9}px)`;
      e.ch[3].style.transform = `translateX(${gp - 9}px)`;
    }
    const hideCross = !p.alive || w.scopeT > 0.5 || g.state !== 'playing';
    this._set('chHide', e.cross, 'class', 'hide:' + (hideCross ? 1 : 0));
    this._set('chOn', e.cross, 'class', 'on-target:' + (g.aimTarget ? 1 : 0));
    // ---- damage directions ----
    const yaw = p.yaw;
    for (const d of this.dirs) {
      if (d.t <= 0) continue;
      d.t -= dt;
      const a = Math.atan2(d.x - p.pos.x, d.z - p.pos.z);
      // screen angle: 0 = top (in front). forward is -z => world angle of forward = atan2(-sin yaw, -cos yaw)
      const rel = a - Math.atan2(-Math.sin(yaw), -Math.cos(yaw));
      d.el.style.transform = `rotate(${(-rel * 180 / Math.PI).toFixed(1)}deg)`;
      d.el.style.opacity = Math.max(0, Math.min(1, d.t * 1.6) * d.k).toFixed(2);
    }
    // ---- killfeed / banner ----
    for (let i = this.feed.length - 1; i >= 0; i--) {
      const f = this.feed[i];
      f.t -= dt;
      if (f.t < 0.4 && !f.out) { f.out = true; f.el.classList.add('out'); }
      if (f.t <= 0) { f.el.remove(); this.feed.splice(i, 1); }
    }
    if (this.bannerT > 0) { this.bannerT -= dt; if (this.bannerT <= 0) e.banner.classList.remove('show'); }
    // ---- fps ----
    if (g.showFps) {
      const pi = g.pipeline;
      this._set('fpsT', e.fps, 'text', `${g.fps.toFixed(0)} fps  ${g.frameMs.toFixed(1)}ms\n${pi.levelInfo.name}  dpr ${pi.pixelRatio.toFixed(2)}  dc ${pi.renderer.info.render.calls}`);
    }
  }
}
