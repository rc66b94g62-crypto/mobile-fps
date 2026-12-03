// Boot + UI wiring: WebGL check, loading progress, menus, settings, touch
// layer visibility, fullscreen/orientation hints, game loop and test hooks.
import { Game } from './game/game.js';
import { Input } from './core/input.js';
import { benchText } from './game/debug.js';

const $ = (id) => document.getElementById(id);
const loadFill = $('loadFill'), loadText = $('loadText');
const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

let current = 'scrLoading';
function showScreen(id) {
  current = id;
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === id));
}

function hasWebGL2() {
  try { const c = document.createElement('canvas'); return !!c.getContext('webgl2'); } catch (e) { return false; }
}

async function boot() {
  if (!hasWebGL2()) { showScreen('scrError'); return; }
  const game = new Game($('c'));
  window.__game = game;
  try {
    await game.init((p, label) => { loadFill.style.transform = `scaleX(${p})`; loadText.textContent = label; });
  } catch (err) {
    console.error(err);
    $('errText').textContent = '初期化に失敗しました: ' + (err && err.message ? err.message : err);
    showScreen('scrError');
    return;
  }

  const touchLayer = $('touch');
  const input = new Input({
    canvas: $('c'), layer: touchLayer, stick: $('stick'), knob: $('stickKnob'), stickHint: $('stickHint'), pauseBtn: $('btnPause'),
    buttons: { fire: $('tFire'), jump: $('tJump'), reload: $('tReload'), switch: $('tSwitch'), scope: $('tScope') },
    onPause: () => pauseGame(),
    onFirstGesture: () => game.audio.unlock(),
    onModeChange: (touch) => setMode(touch),
  });
  game.input = input;
  input.sens = game.settings.sens; input.invertY = game.settings.invert;
  game.saveSettings();

  function setMode(touch) {
    document.body.classList.toggle('desktop', !touch);
    syncTouchLayer();
  }
  function syncTouchLayer() {
    const show = input.touchMode && game.state === 'playing';
    touchLayer.classList.toggle('hidden', !show);
    if (show) requestAnimationFrame(() => input.measure());
  }
  setMode(input.touchMode);

  // ---- flow ----
  function tryFullscreen() {
    if (!input.touchMode || isIOS) return;
    const el = document.documentElement;
    try {
      if (!document.fullscreenElement && el.requestFullscreen) {
        el.requestFullscreen({ navigationUI: 'hide' }).then(() => {
          if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(() => {});
        }).catch(() => {});
      }
    } catch (e) { /* optional */ }
  }

  function startGame() {
    game.audio.unlock();
    tryFullscreen();
    showScreen(null);
    game.startRun();
    syncTouchLayer();
    if (!input.touchMode) input.requestLock();
  }

  function pauseGame() {
    if (!game.pause()) return;
    showScreen('scrPause');
    syncTouchLayer();
  }

  function resumeGame() {
    showScreen(null);
    game.resume();
    syncTouchLayer();
    if (!input.touchMode) input.requestLock();
  }

  function toTitle() {
    game.toTitle();
    $('bestScore').textContent = game.best;
    showScreen('scrTitle');
    syncTouchLayer();
  }

  game.onGameOver = () => {
    input.exitLock();
    $('ovWave').textContent = game.waves.wave;
    $('ovScore').textContent = game.score;
    $('ovKills').textContent = game.kills;
    $('ovAcc').textContent = Math.round(game.accuracy * 100) + '%';
    $('ovBest').textContent = game.best;
    $('newBest').classList.toggle('hidden', !game.newBest);
    showScreen('scrOver');
    syncTouchLayer();
  };

  const click = (id, fn) => $(id).addEventListener('click', (e) => { e.preventDefault(); game.audio.unlock(); game.audio.play('ui', 0.5); fn(); });
  click('btnPlay', startGame);
  click('btnRetry', startGame);
  click('btnResume', resumeGame);
  click('btnQuit', toTitle);
  click('btnOverTitle', toTitle);
  $('btnPause').addEventListener('click', (e) => { e.preventDefault(); pauseGame(); });

  // ---- settings ----
  let settingsReturn = 'scrTitle';
  const S = game.settings;
  const sens = $('setSens'), scopeSens = $('setScopeSens'), vol = $('setVol'), inv = $('setInvert'), fps = $('setFps');
  function syncSettingsUI() {
    sens.value = S.sens; $('setSensOut').textContent = (+S.sens).toFixed(2);
    scopeSens.value = S.scopeSens; $('setScopeSensOut').textContent = (+S.scopeSens).toFixed(2);
    vol.value = S.vol; $('setVolOut').textContent = Math.round(S.vol * 100);
    inv.checked = !!S.invert; fps.checked = !!S.showFps;
    document.querySelectorAll('#setQuality button').forEach((b) => b.classList.toggle('on', b.dataset.q === S.quality));
  }
  const openSettings = (from) => {
    settingsReturn = from; syncSettingsUI();
    // the benchmark replaces the scene contents, so it only runs from the title screen
    const bb = $('btnBench');
    bb.disabled = from !== 'scrTitle';
    bb.textContent = from === 'scrTitle' ? '性能テスト（約35秒）' : '性能テスト（タイトルで実行）';
    showScreen('scrSettings');
  };
  click('btnSettings', () => openSettings('scrTitle'));
  click('btnPauseSettings', () => openSettings('scrPause'));
  click('btnSettingsBack', () => showScreen(settingsReturn));
  sens.addEventListener('input', () => { S.sens = +sens.value; syncSettingsUI(); game.saveSettings(); });
  scopeSens.addEventListener('input', () => { S.scopeSens = +scopeSens.value; syncSettingsUI(); game.saveSettings(); });
  vol.addEventListener('input', () => { S.vol = +vol.value; syncSettingsUI(); game.saveSettings(); });
  inv.addEventListener('change', () => { S.invert = inv.checked; game.saveSettings(); });
  fps.addEventListener('change', () => { S.showFps = fps.checked; game.saveSettings(); });
  document.querySelectorAll('#setQuality button').forEach((b) => b.addEventListener('click', (e) => {
    e.preventDefault();
    S.quality = b.dataset.q;
    game.saveSettings();
    game.applyQuality();
    syncSettingsUI();
  }));

  // ---- performance test ----
  let lastBench = null;
  function runBench() {
    showScreen('scrBenchRun');
    game.runBenchmark((i, n, label, view) => {
      $('benchProg').textContent = `${i}/${n}`;
      $('benchStep').textContent = `${label} ・ ${view}`;
    }, (res) => {
      lastBench = res;
      $('benchMeta').textContent = `${res.date} ／ GPU: ${res.gpu} ／ ${res.device} ／ 中画質の解像度 ${res.res.med}${res.light ? ` ／ 照明 ${res.light}` : ''}`;
      const tb = $('benchTable').querySelector('tbody');
      tb.textContent = '';
      for (const r of res.rows) {
        const tr = document.createElement('tr');
        if (r.id === 'med') tr.className = 'base';
        for (const v of [r.label, r.fps.toFixed(1), r.sync.toFixed(2), r.sub.toFixed(2)]) { const td = document.createElement('td'); td.textContent = v; tr.appendChild(td); }
        tb.appendChild(tr);
      }
      const ul = $('benchVerdict');
      ul.textContent = '';
      for (const v of res.verdict) { const li = document.createElement('li'); li.textContent = v; ul.appendChild(li); }
      showScreen('scrBench');
    });
  }
  click('btnBench', runBench);
  click('btnBenchClose', () => showScreen('scrTitle'));
  click('btnBenchCopy', () => {
    if (!lastBench) return;
    const text = benchText(lastBench);
    const done = () => { $('btnBenchCopy').textContent = 'コピーしました'; setTimeout(() => { $('btnBenchCopy').textContent = '結果をコピー'; }, 1500); };
    const fallback = () => {
      const ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length);
      try { document.execCommand('copy'); done(); } catch (e) { /* ignore */ }
      ta.remove();
    };
    try { navigator.clipboard.writeText(text).then(done, fallback); } catch (e) { fallback(); }
  });

  // ---- orientation: pause when a phone turns to portrait mid-game ----
  window.addEventListener('resize', () => {
    game.resize();
    if (input.touchMode && game.state === 'playing' && window.innerHeight > window.innerWidth) pauseGame();
    syncTouchLayer();
  });

  game.state = 'title';
  $('bestScore').textContent = game.best;
  showScreen('scrTitle');
  const loop = (now) => { requestAnimationFrame(loop); game.frame(now); };
  requestAnimationFrame(loop);

  // URL switches for measurement: ?debug=1 shows the overlay, ?bench=1 runs the test at once
  const qs = new URLSearchParams(location.search);
  if (qs.get('debug') === '1') { S.showFps = true; game.saveSettings(); }
  if (qs.get('bench') === '1') runBench();

  window.render_game_to_text = () => JSON.stringify(Object.assign(game.textState(), { screen: current, touchUI: !touchLayer.classList.contains('hidden') }));
  window.advanceTime = (ms) => { game.advanceTime(ms); return window.render_game_to_text(); };
}

boot();
