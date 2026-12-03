// Unified input -> intents. Touch uses Pointer Events tracked per pointerId:
//  - left side: floating virtual stick (appears where the finger lands)
//  - right side: drag to look
//  - buttons: fire (hold; dragging the fire finger also looks), jump, reload, switch, scope
// Desktop: WASD + mouse with Pointer Lock.

const TOUCH_LOOK = 0.0046; // rad per CSS px at sensitivity 1
const MOUSE_LOOK = 0.0022;

export class Input {
  constructor(opts) {
    this.canvas = opts.canvas;
    this.layer = opts.layer;
    this.stickEl = opts.stick;
    this.knobEl = opts.knob;
    this.stickHint = opts.stickHint;
    this.pauseBtn = opts.pauseBtn;
    this.buttons = opts.buttons; // {fire, jump, reload, switch, scope} elements
    this.onPause = opts.onPause || (() => {});
    this.onFirstGesture = opts.onFirstGesture || (() => {});
    this.onModeChange = opts.onModeChange || (() => {});

    this.sens = 1; this.scopeSens = 0.6; this.invertY = false;
    this.enabled = false; // gameplay input routing
    this.touchMode = matchMedia('(pointer: coarse)').matches;

    this.moveX = 0; this.moveY = 0;
    this.lookX = 0; this.lookY = 0;
    this.fire = false;
    this.scopeHeld = false;
    this.jump = false; this.reload = false; this.switchNext = false; this.switchPrev = false; this.scopeToggle = false;
    this.selectWeapon = -1;
    this.keys = new Set();
    this.lookScale = 1; // set by game (scope zoom / aim friction)

    this.pointers = new Map(); // pointerId -> {role, x, y, ox, oy, btn}
    this.stickId = -1; this.lookId = -1; this.fireId = -1;
    this.stickVec = { x: 0, y: 0 };
    this.btnRects = {};
    this.pointerLocked = false;
    this.mouseDown = false;
    this._gestured = false;
    this._bind();
  }

  _bind() {
    const L = this.layer;
    const opt = { passive: false };
    L.addEventListener('pointerdown', (e) => this._down(e), opt);
    L.addEventListener('pointermove', (e) => this._move(e), opt);
    L.addEventListener('pointerup', (e) => this._up(e), opt);
    L.addEventListener('pointercancel', (e) => this._up(e), opt);
    L.addEventListener('lostpointercapture', (e) => { if (this.pointers.has(e.pointerId)) this._up(e); });
    // iOS Safari: block native gestures (scroll, pinch, double-tap zoom, magnifier)
    const block = (e) => { if (e.cancelable) e.preventDefault(); };
    L.addEventListener('touchstart', block, opt);
    L.addEventListener('touchmove', block, opt);
    document.addEventListener('touchmove', (e) => { if (e.touches && e.touches.length > 1 && e.cancelable) e.preventDefault(); }, opt);
    document.addEventListener('gesturestart', block, opt);
    document.addEventListener('gesturechange', block, opt);
    document.addEventListener('dblclick', block, opt);
    document.addEventListener('contextmenu', block, opt);

    // desktop
    window.addEventListener('keydown', (e) => this._key(e, true));
    window.addEventListener('keyup', (e) => this._key(e, false));
    this.canvas.addEventListener('mousedown', (e) => this._mouseDown(e));
    window.addEventListener('mouseup', (e) => this._mouseUp(e));
    window.addEventListener('mousemove', (e) => this._mouseMove(e));
    window.addEventListener('wheel', (e) => { if (this.enabled && this.pointerLocked) { if (e.deltaY > 0) this.switchNext = true; else if (e.deltaY < 0) this.switchPrev = true; } }, { passive: true });
    document.addEventListener('pointerlockchange', () => {
      const was = this.pointerLocked;
      this.pointerLocked = document.pointerLockElement === this.canvas;
      if (was && !this.pointerLocked && this.enabled) this.onPause();
    });
    window.addEventListener('blur', () => this.releaseAll());
    document.addEventListener('visibilitychange', () => { if (document.hidden) { this.releaseAll(); if (this.enabled) this.onPause(); } });
    // first-gesture hook (audio unlock on iOS needs touchend/click)
    const first = () => { this.onFirstGesture(); };
    for (const ev of ['touchend', 'pointerup', 'click', 'keydown']) window.addEventListener(ev, first, { capture: true });
    window.addEventListener('resize', () => this.measure());
    // detect input modality switches
    window.addEventListener('pointerdown', (e) => {
      const t = e.pointerType !== 'mouse';
      if (t !== this.touchMode) { this.touchMode = t; this.onModeChange(t); }
    }, { capture: true });
  }

  measure() {
    for (const k in this.buttons) {
      const el = this.buttons[k];
      if (!el || el.classList.contains('hidden')) { this.btnRects[k] = null; continue; }
      const r = el.getBoundingClientRect();
      if (r.width === 0) { this.btnRects[k] = null; continue; }
      this.btnRects[k] = { x: r.left + r.width / 2, y: r.top + r.height / 2, r: r.width / 2 };
    }
    if (this.pauseBtn) {
      const r = this.pauseBtn.getBoundingClientRect();
      this.btnRects.pause = r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2, r: r.width / 2 + 6 } : null;
    }
  }

  _hitButton(x, y) {
    let best = null, bd = Infinity;
    for (const k in this.btnRects) {
      const b = this.btnRects[k];
      if (!b) continue;
      const d = Math.hypot(x - b.x, y - b.y);
      const reach = b.r * (k === 'fire' ? 1.25 : 1.15) + 4;
      if (d < reach && d < bd) { bd = d; best = k; }
    }
    return best;
  }

  _down(e) {
    if (e.cancelable) e.preventDefault();
    if (!this.enabled) return;
    try { this.layer.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    const x = e.clientX, y = e.clientY;
    const p = { role: 'none', x, y, ox: x, oy: y, btn: null };
    const btn = this._hitButton(x, y);
    if (btn) {
      p.btn = btn;
      const el = this.buttons[btn];
      if (el) el.classList.add('down');
      if (btn === 'fire') { p.role = 'fire'; this.fireId = e.pointerId; this.fire = true; }
      else if (btn === 'jump') { p.role = 'button'; this.jump = true; }
      else if (btn === 'reload') { p.role = 'button'; this.reload = true; }
      else if (btn === 'switch') { p.role = 'button'; this.switchNext = true; }
      else if (btn === 'scope') { p.role = 'button'; this.scopeToggle = true; }
      else if (btn === 'pause') { p.role = 'button'; this.onPause(); }
    } else if (x < window.innerWidth * 0.45 && this.stickId < 0) {
      p.role = 'stick';
      this.stickId = e.pointerId;
      const m = 70;
      p.ox = Math.max(m, Math.min(window.innerWidth * 0.45, x));
      p.oy = Math.max(m, Math.min(window.innerHeight - m, y));
      this.stickEl.style.left = p.ox + 'px';
      this.stickEl.style.top = p.oy + 'px';
      this.stickEl.classList.add('active');
      if (this.stickHint) this.stickHint.classList.add('gone');
      this._updateStick(p, x, y);
    } else if (this.lookId < 0) {
      p.role = 'look';
      this.lookId = e.pointerId;
    }
    this.pointers.set(e.pointerId, p);
  }

  _move(e) {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    if (e.cancelable) e.preventDefault();
    const x = e.clientX, y = e.clientY;
    if (p.role === 'stick') this._updateStick(p, x, y);
    else if (p.role === 'look' || p.role === 'fire') {
      const k = TOUCH_LOOK * this.sens * this.lookScale;
      this.lookX += (x - p.x) * k;
      this.lookY += (y - p.y) * k * (this.invertY ? -1 : 1);
    }
    p.x = x; p.y = y;
  }

  _updateStick(p, x, y) {
    const R = 56;
    let dx = x - p.ox, dy = y - p.oy;
    const d = Math.hypot(dx, dy);
    if (d > R) { dx *= R / d; dy *= R / d; }
    this.knobEl.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
    let vx = dx / R, vy = -dy / R;
    const m = Math.hypot(vx, vy);
    const dead = 0.12;
    if (m < dead) { vx = 0; vy = 0; } else {
      const s = Math.min(1, (m - dead) / (1 - dead)) / m;
      vx *= s; vy *= s;
    }
    this.stickVec.x = vx; this.stickVec.y = vy;
  }

  _up(e) {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    this.pointers.delete(e.pointerId);
    if (p.btn && this.buttons[p.btn]) this.buttons[p.btn].classList.remove('down');
    if (p.role === 'stick') {
      this.stickId = -1; this.stickVec.x = 0; this.stickVec.y = 0;
      this.knobEl.style.transform = 'translate(0px, 0px)';
      this.stickEl.classList.remove('active');
      this.stickEl.style.left = ''; this.stickEl.style.top = '';
    } else if (p.role === 'look') this.lookId = -1;
    else if (p.role === 'fire') { this.fireId = -1; this.fire = false; }
  }

  releaseAll() {
    for (const [id, p] of this.pointers) this._up({ pointerId: id, clientX: p.x, clientY: p.y });
    this.pointers.clear();
    this.stickId = this.lookId = this.fireId = -1;
    this.fire = false; this.mouseDown = false; this.scopeHeld = false;
    this.keys.clear();
    this.stickVec.x = this.stickVec.y = 0;
    for (const k in this.buttons) if (this.buttons[k]) this.buttons[k].classList.remove('down');
  }

  _key(e, down) {
    const c = e.code;
    if (down && (c === 'Space' || c.startsWith('Arrow'))) e.preventDefault();
    if (down) {
      if (this.keys.has(c)) return;
      this.keys.add(c);
      if (!this.enabled) return;
      if (c === 'Space') this.jump = true;
      else if (c === 'KeyR') this.reload = true;
      else if (c === 'KeyQ') this.switchNext = true;
      else if (c === 'Digit1') this.selectWeapon = 0;
      else if (c === 'Digit2') this.selectWeapon = 1;
      else if (c === 'Digit3') this.selectWeapon = 2;
      else if (c === 'KeyP' || c === 'Escape') this.onPause();
    } else this.keys.delete(c);
  }

  _mouseDown(e) {
    if (!this.enabled || this.touchMode) return;
    if (!this.pointerLocked) {
      this.requestLock();
      return;
    }
    if (e.button === 0) { this.mouseDown = true; this.fire = true; }
    if (e.button === 2) this.scopeHeld = true;
  }
  _mouseUp(e) {
    if (e.button === 0) { this.mouseDown = false; if (this.fireId < 0) this.fire = false; }
    if (e.button === 2) this.scopeHeld = false;
  }
  _mouseMove(e) {
    if (!this.pointerLocked || !this.enabled) return;
    const k = MOUSE_LOOK * this.sens * this.lookScale;
    // ignore absurd spikes some browsers emit on lock
    if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
    this.lookX += e.movementX * k;
    this.lookY += e.movementY * k * (this.invertY ? -1 : 1);
  }

  requestLock() {
    if (this.touchMode) return;
    try {
      const p = this.canvas.requestPointerLock({ unadjustedMovement: true });
      if (p && p.catch) p.catch(() => { try { this.canvas.requestPointerLock(); } catch (e) { /* ignore */ } });
    } catch (e) { try { this.canvas.requestPointerLock(); } catch (e2) { /* ignore */ } }
  }
  exitLock() { if (document.pointerLockElement) try { document.exitPointerLock(); } catch (e) { /* ignore */ } }

  // Called every frame by the game: merge keyboard + stick.
  poll() {
    let x = this.stickVec.x, y = this.stickVec.y;
    const k = this.keys;
    if (k.size) {
      if (k.has('KeyW') || k.has('ArrowUp')) y += 1;
      if (k.has('KeyS') || k.has('ArrowDown')) y -= 1;
      if (k.has('KeyD') || k.has('ArrowRight')) x += 1;
      if (k.has('KeyA') || k.has('ArrowLeft')) x -= 1;
      if (k.has('Space')) { /* held jump not used */ }
    }
    const m = Math.hypot(x, y);
    if (m > 1) { x /= m; y /= m; }
    this.moveX = x; this.moveY = y;
  }

  consumeLook() {
    const x = this.lookX, y = this.lookY;
    this.lookX = 0; this.lookY = 0;
    return [x, y];
  }

  clearEdges() {
    this.jump = this.reload = this.switchNext = this.switchPrev = this.scopeToggle = false;
    this.selectWeapon = -1;
  }
}
