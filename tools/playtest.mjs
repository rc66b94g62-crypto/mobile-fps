// Playwright verification loop for IRONYARD.
//   python3 -m http.server 8123   (from repo root)
//   node tools/playtest.mjs --scenario smoke --out /tmp/shots [--three /path/to/three/package]
// --three: serve the CDN three.js from a local npm copy (for sandboxes without CDN access).
// Multi-touch is driven through the Chrome DevTools Protocol (Input.dispatchTouchEvent),
// which produces real Pointer Events in the page.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, arr) => {
  if (a.startsWith('--')) acc.push([a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]);
  return acc;
}, []));
const URL_BASE = args.url || 'http://127.0.0.1:8123/';
const OUT = args.out || './shots';
const THREE_LOCAL = args.three || process.env.THREE_LOCAL || '';
const [VW, VH] = (args.viewport || '844x390').split('x').map(Number);
const SCENARIO = args.scenario || 'smoke';
const QUERY = args.query || 'seed=7';
fs.mkdirSync(OUT, { recursive: true });

const log = [];
const errors = [];

async function main() {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const desktop = !!args.desktop;
  const context = await browser.newContext({
    viewport: { width: VW, height: VH },
    deviceScaleFactor: 1,
    hasTouch: !desktop,
    isMobile: !desktop,
  });
  if (THREE_LOCAL) {
    await context.route(/https:\/\/cdn\.jsdelivr\.net\/npm\/three@[^/]+\/(.*)$/, async (route) => {
      const m = route.request().url().match(/three@[^/]+\/(.*)$/);
      const file = path.join(THREE_LOCAL, m[1]);
      if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: 'nf' });
      route.fulfill({ status: 200, contentType: 'application/javascript', body: fs.readFileSync(file) });
    });
  }
  const page = await context.newPage();
  page.on('console', (m) => {
    const t = `[${m.type()}] ${m.text()}`;
    log.push(t);
    if ((m.type() === 'error' || m.type() === 'warning') && !/GL Driver Message|GPU stall/.test(t)) errors.push(t);
  });
  page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
  const cdp = await context.newCDPSession(page);

  const shot = async (name) => {
    const p = path.join(OUT, name + '.png');
    await page.screenshot({ path: p });
    console.log('shot', p);
  };
  const state = async () => JSON.parse(await page.evaluate(() => window.render_game_to_text()));
  const adv = async (ms) => JSON.parse(await page.evaluate((m) => window.advanceTime(m), ms));
  const touch = async (type, points) => {
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p) => ({ x: p.x, y: p.y, id: p.id, radiusX: 4, radiusY: 4, force: 1 })) });
  };
  // finger bookkeeping for CDP multi-touch. Chrome tracks points by id (same as
  // Puppeteer's Touchscreen): touchStart/touchMove/touchEnd carry only the finger that changed.
  const fingers = new Map();
  const fdown = async (id, x, y) => { fingers.set(id, { x, y }); await touch('touchStart', [{ id, x, y }]); };
  const fmove = async (id, x, y) => { fingers.set(id, { x, y }); await touch('touchMove', [{ id, x, y }]); };
  const fup = async (id) => { const p = fingers.get(id); fingers.delete(id); await touch('touchEnd', [{ id, x: p.x, y: p.y }]); };
  const center = async (sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, sel);
  const tap = async (sel, id = 50) => { const c = await center(sel); await fdown(id, c.x, c.y); await page.waitForTimeout(30); await fup(id); await page.waitForTimeout(30); };
  const ctx = { page, shot, state, adv, touch, cdp, VW, VH, args, fdown, fmove, fup, tap, center };

  const t0 = Date.now();
  await page.goto(URL_BASE + (QUERY ? '?' + QUERY : ''), { waitUntil: 'load' });
  await page.waitForFunction(() => typeof window.render_game_to_text === 'function', null, { timeout: 120000 });
  console.log('boot ms', Date.now() - t0);
  const scen = SCENARIOS[SCENARIO];
  if (!scen) throw new Error('unknown scenario ' + SCENARIO);
  await scen(ctx);
  console.log('--- console errors/warnings:', errors.length);
  for (const e of errors) console.log(e);
  fs.writeFileSync(path.join(OUT, 'console.log'), log.join('\n'));
  await browser.close();
  if (errors.some((e) => e.startsWith('[error]') || e.startsWith('[pageerror]'))) process.exitCode = 2;
}

// point the player's view at the nearest living drone (test helper)
async function aimAtNearest(page) {
  return page.evaluate(() => {
    const g = window.__game, p = g.player;
    let best = null, bd = 1e9;
    for (const d of g.enemies.list) {
      if (!d.active || !d.alive || d.state === 'spawn') continue;
      const dd = d.pos.distanceTo(p.pos);
      if (dd < bd) { bd = dd; best = d; }
    }
    if (!best) return null;
    const ex = p.pos.x, ey = p.eyeY(), ez = p.pos.z;
    const dx = best.pos.x - ex, dy = best.pos.y - ey, dz = best.pos.z - ez;
    p.yaw = Math.atan2(-dx, -dz);
    p.pitch = Math.atan2(dy, Math.hypot(dx, dz));
    return { type: best.type, dist: +bd.toFixed(1), state: best.state };
  });
}

const SCENARIOS = {
  async smoke({ shot, state, adv }) {
    await adv(500);
    await shot('title');
    console.log(JSON.stringify(await state(), null, 1));
  },

  // full mobile gameplay loop driven by real (CDP) multi-touch
  async play(ctx) {
    const { page, shot, state, adv, fdown, fmove, fup, tap, center } = ctx;
    await adv(200);
    await tap('#btnPlay');
    let s = await adv(400);
    console.log('after play:', s.state, 'screen', s.screen, 'touchUI', s.touchUI);
    await page.waitForTimeout(300);
    console.log('audio:', JSON.stringify(await page.evaluate(() => { const a = window.__game.audio; return { state: a.ctx && a.ctx.state, ready: a.ready, sounds: Object.keys(a.buffers).length, amb: !!a.ambSrc }; })));
    await shot('play-01-start');
    // walk forward with the stick while turning with a second finger
    await fdown(1, 150, 290);
    await fmove(1, 150, 235);
    const lx = Math.round(ctx.VW * 0.6), ly = Math.round(ctx.VH * 0.42);
    await fdown(2, lx, ly);
    for (let i = 0; i < 10; i++) { await fmove(2, lx + i * 6, ly + i * 1.5); await adv(50); }
    s = await adv(300);
    console.log('moved to', JSON.stringify(s.player));
    await shot('play-02-move-look');
    await fup(2); await fup(1);
    // wait for wave 1 drones to land
    for (let i = 0; i < 40; i++) {
      s = await adv(250);
      if (s.enemies.filter((e) => e.state !== 'spawn').length >= 2) break;
    }
    console.log('wave', JSON.stringify(s.wave), 'enemies', JSON.stringify(s.enemies));
    await shot('play-03-wave1');
    // aim + hold fire (AR), dragging the fire finger to look at the same time
    let aim = await aimAtNearest(page);
    console.log('aim', JSON.stringify(aim));
    const fire = await center('#tFire');
    await fdown(3, fire.x, fire.y);
    for (let i = 0; i < 8; i++) { await adv(60); aim = await aimAtNearest(page); }
    await shot('play-04-firing');
    for (let i = 0; i < 10; i++) { await adv(60); await aimAtNearest(page); }
    await fmove(3, fire.x - 20, fire.y - 4);
    await fup(3);
    s = await adv(200);
    console.log('after AR burst', JSON.stringify(s.weapon), 'score', s.score, 'kills', s.kills);
    await shot('play-05-after-burst');
    // switch to shotgun, fire once
    await tap('#tSwitch');
    s = await adv(500);
    console.log('switched to', s.weapon.id);
    await aimAtNearest(page);
    await tap('#tFire');
    s = await adv(120);
    await shot('play-06-shotgun');
    // sniper + scope
    await tap('#tSwitch');
    s = await adv(500);
    console.log('switched to', s.weapon.id);
    await tap('#tScope');
    await aimAtNearest(page);
    s = await adv(400);
    console.log('scoped', s.weapon.scoped, 'fov', s.camera.fov);
    await shot('play-07-scoped');
    await tap('#tFire');
    s = await adv(300);
    await tap('#tScope');
    await adv(300);
    // reload
    await tap('#tReload');
    await adv(400);
    await shot('play-08-reload');
    // let the drones shoot at us for a while
    for (let i = 0; i < 12; i++) { s = await adv(250); if (s.player.hp < 70) break; }
    console.log('hp after exposure', s.player.hp, 'enemies', s.enemies.length);
    await shot('play-09-damaged');
    // pause / resume via the pause button
    await tap('#btnPause');
    s = await adv(100);
    console.log('pause ->', s.state, s.screen);
    await shot('play-10-pause');
    await page.click('#btnResume');
    s = await adv(100);
    console.log('resume ->', s.state, s.screen);
    // death -> game over -> retry
    await page.evaluate(() => window.__game.playerHit(999, 0, 0));
    s = await adv(800);
    await shot('play-11-dying');
    s = await adv(2000);
    console.log('death ->', s.state, s.screen);
    await shot('play-12-over');
    await page.click('#btnRetry');
    s = await adv(300);
    console.log('retry ->', s.state, 'hp', s.player.hp, 'wave', JSON.stringify(s.wave), 'enemies', s.enemies.length);
  },

  // auto-aim bot plays several waves (god mode) to exercise the whole combat loop
  async combat({ page, shot, adv, tap }) {
    await adv(100);
    await tap('#btnPlay');
    await adv(200);
    const t0 = Date.now();
    let s, lastKills = 0, shotsTaken = 0, clearShot = false, maxWave = Number(process.env.WAVES || 3);
    const log = [];
    for (let step = 0; step < 2400; step++) {
      const r = await page.evaluate(() => {
        const g = window.__game, p = g.player, inp = g.input;
        p.hp = Math.max(p.hp, 60); // god-ish mode: still shows damage feedback
        let best = null, bd = 1e9;
        const ex = p.pos.x, ey = p.eyeY(), ez = p.pos.z;
        for (const d of g.enemies.list) {
          if (!d.active || !d.alive || d.state === 'spawn') continue;
          const dd = d.pos.distanceTo(p.pos);
          if (dd < bd && !g.world.segmentBlocked(ex, ey, ez, d.pos.x, d.pos.y, d.pos.z)) { bd = dd; best = d; }
        }
        if (best) {
          const dx = best.pos.x - ex, dy = best.pos.y - ey, dz = best.pos.z - ez;
          p.yaw = Math.atan2(-dx, -dz);
          p.pitch = Math.atan2(dy, Math.hypot(dx, dz));
        }
        inp.fire = !!best && g.weapons.w.mag > 0;
        if (!best && g.weapons.w.mag < g.weapons.def.mag) inp.reload = true;
        return { aim: !!best };
      });
      s = await adv(100);
      if (s.kills > lastKills) {
        lastKills = s.kills;
        if (shotsTaken < 2) { await adv(120); await shot('combat-kill-' + s.kills); shotsTaken++; }
      }
      if (!clearShot && s.wave.n >= 1 && s.wave.phase === 'intermission' && s.kills > 0) { clearShot = true; await shot('combat-wave-clear'); }
      if (step % 50 === 0) log.push(`t=${(step / 10).toFixed(0)}s wave=${s.wave.n}/${s.wave.phase} rem=${s.wave.remaining} kills=${s.kills} score=${s.score} hp=${s.player.hp} acc=${s.weapon.hits}/${s.weapon.shots} states=${s.enemies.map((e) => e.type[0] + ':' + e.state).join(',')}`);
      if (s.wave.n > maxWave) break;
    }
    await page.evaluate(() => { window.__game.input.fire = false; });
    console.log(log.join('\n'));
    console.log('final', JSON.stringify({ wave: s.wave, kills: s.kills, score: s.score, hp: s.player.hp }), 'real s', ((Date.now() - t0) / 1000).toFixed(0));
    await shot('combat-end');
  },

  // close-up of each drone type + an explosion
  async drones({ page, shot, adv, tap }) {
    await adv(100);
    await tap('#btnPlay');
    await adv(200);
    await page.evaluate(() => {
      const g = window.__game;
      g.waves.timer = 999;
      g.player.reset(8, 20, 0);
      const mods = { hpMul: 1, accMul: 0, dmgMul: 0, reactMul: 1 };
      const a = g.enemies.spawn('scout', 5.5, 14.5, mods);
      const b = g.enemies.spawn('trooper', 8, 13.5, mods);
      const c = g.enemies.spawn('heavy', 11, 14, mods);
      for (const d of [a, b, c]) { d.pos.y = d.groundY + d.def.hover; d.state = 'engage'; d.yaw = Math.atan2(-(8 - d.pos.x), -(20 - d.pos.z)); }
      window.__freeze = [a, b, c];
      g.enemies._think = () => {}; g.enemies._move = () => {};
    });
    await adv(300);
    await shot('drones-lineup');
    await page.evaluate(() => { const [a, b, c] = window.__freeze; b.telegraphT = 0.1; b.hp = 30; });
    await adv(50);
    await shot('drones-telegraph');
    await page.evaluate(() => { const g = window.__game; const b = window.__freeze[1]; g.enemies.damage(b, 999, g.camera.getWorldDirection(new (g.camera.position.constructor)()), false, b.pos.x, b.pos.y, b.pos.z); });
    await adv(300);
    await shot('drones-explosion');
    await adv(600);
    await shot('drones-after');
  },

  // menus: title, settings (persisted), portrait warning when run with a portrait viewport
  async ui({ page, shot, state, adv }) {
    await adv(300);
    await shot('ui-title');
    await page.click('#btnSettings');
    await adv(100);
    await page.fill('#setSens', '1.6');
    await page.dispatchEvent('#setSens', 'input');
    await page.click('#setQuality button[data-q="low"]');
    await adv(100);
    await shot('ui-settings');
    let s = await state();
    console.log('quality after low:', s.render.level);
    await page.click('#btnSettingsBack');
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => typeof window.render_game_to_text === 'function', null, { timeout: 120000 });
    const saved = await page.evaluate(() => JSON.stringify(window.__game.settings));
    console.log('settings after reload:', saved);
    s = await state();
    console.log('level after reload:', s.render.level);
    // restore defaults for other runs
    await page.evaluate(() => { localStorage.clear(); });
  },

  // desktop: keyboard movement + weapon hotkeys (pointer lock can't be granted headless)
  async desktop({ page, shot, state, adv }) {
    await adv(200);
    await shot('desk-title');
    await page.click('#btnPlay');
    await adv(200);
    await page.keyboard.down('KeyW');
    for (let i = 0; i < 8; i++) await adv(100);
    await page.keyboard.down('KeyA');
    await adv(400);
    await page.keyboard.up('KeyA');
    await page.keyboard.up('KeyW');
    await page.keyboard.press('Space');
    await adv(150);
    let s = await state();
    console.log('after WASD+jump', JSON.stringify(s.player), 'touchUI', s.touchUI);
    await page.keyboard.press('Digit3');
    await adv(400);
    s = await state();
    console.log('weapon after 3:', s.weapon.id);
    await page.keyboard.press('KeyQ');
    await adv(400);
    s = await state();
    console.log('weapon after Q:', s.weapon.id);
    await shot('desk-play');
    await page.keyboard.press('Escape');
    await adv(100);
    s = await state();
    console.log('after Esc:', s.state, s.screen);
  },

  // CPU cost of the simulation (update) and of issuing the frame (render) during a busy wave
  async perf({ page, adv, tap }) {
    await adv(100);
    await tap('#btnPlay');
    await adv(200);
    const r = await page.evaluate(() => {
      const g = window.__game, p = g.player;
      // busy scene: wave 6 composition all at once
      g.waves.timer = 0.01; g.waves.update(0.02);
      g.waves.wave = 6; const mods = { hpMul: 1, accMul: 1, dmgMul: 0.2, reactMul: 1 };
      const types = ['trooper', 'trooper', 'trooper', 'scout', 'scout', 'heavy', 'heavy'];
      types.forEach((t, i) => g.enemies.spawn(t, -20 + i * 6, -10 + (i % 2) * 6, mods));
      const up = [], rn = [], spikes = [];
      const prog0 = g.pipeline.renderer.info.programs.length;
      for (let f = 0; f < 600; f++) {
        const pc = g.pipeline.renderer.info.programs.length;
        p.hp = 100;
        g.input.fire = f % 40 < 20;
        const t0 = performance.now(); g.update(1 / 60); const t1 = performance.now(); g.render(); const t2 = performance.now();
        up.push(t1 - t0); rn.push(t2 - t1);
        if (t2 - t0 > 12) spikes.push({ f, up: +(t1 - t0).toFixed(1), rn: +(t2 - t1).toFixed(1), newPrograms: g.pipeline.renderer.info.programs.length - pc, names: g.pipeline.renderer.info.programs.slice(pc).map((np) => {
          const a = np.cacheKey.split(',');
          let best = null, bd = 1e9;
          for (const op of g.pipeline.renderer.info.programs.slice(0, pc)) { if (op.type !== np.type) continue; const b = op.cacheKey.split(','); let d = 0; for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) d++; if (d < bd) { bd = d; best = b; } }
          const diff = []; if (best) for (let i = 0; i < Math.max(a.length, best.length); i++) if (a[i] !== best[i]) diff.push(i + ':' + best[i] + '->' + a[i]);
          return np.type + ' diff ' + diff.join(' ').slice(0, 300);
        }).join(' || ') });
      }
      g.input.fire = false;
      const st = (a) => { const s = a.slice().sort((x, y) => x - y); return { avg: +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(3), p50: +s[a.length >> 1].toFixed(3), p95: +s[Math.floor(a.length * 0.95)].toFixed(3), max: +s[a.length - 1].toFixed(3) }; };
      const info = g.pipeline.renderer.info;
      return { prog0, spikes, update: st(up), render: st(rn), calls: info.render.calls, tris: info.render.triangles, programs: info.programs.length, geometries: info.memory.geometries, textures: info.memory.textures, enemies: g.enemies.alive, level: g.pipeline.levelInfo.name };
    });
    console.log(JSON.stringify(r, null, 1));
  },

  // three fingers at once: stick (move) + right-side look + fire button (dragged to look too)
  // one-tap performance test from the settings screen (prints the result table)
  async bench({ page, shot, tap }) {
    await page.waitForTimeout(800);
    await tap('#btnSettings');
    await page.waitForTimeout(300);
    await shot('bench-0-settings');
    await tap('#btnBench');
    await page.waitForTimeout(2500);
    await shot('bench-1-running');
    await page.waitForFunction(() => !!window.__benchResult, null, { timeout: 400000 });
    await page.waitForTimeout(300);
    await shot('bench-2-result');
    const r = await page.evaluate(() => window.__benchResult);
    console.log(JSON.stringify(r, null, 1));
    fs.writeFileSync(path.join(OUT, 'bench.json'), JSON.stringify(r, null, 1));
  },

  // fixed viewpoints used by the benchmark, at a given config (?q=... irrelevant): same-position screenshots
  async views({ page, shot }) {
    await page.waitForTimeout(800);
    const cfg = args.cfg || 'med';
    await page.evaluate(() => { document.getElementById('screens').style.display = 'none'; });
    for (let v = 0; v < 3; v++) {
      await page.evaluate(([c, i]) => window.__game.benchPose(c, i), [cfg, v]);
      await page.waitForTimeout(700);
      const info = await page.evaluate(() => { const r = window.__game.pipeline.renderer.info.render; return { calls: r.calls, tris: r.triangles }; });
      console.log('view', v, cfg, JSON.stringify(info));
      await shot(`view-${cfg}-${v}`);
    }
    await page.evaluate(() => window.__game.benchPose(null));
  },

  // which parts of the scene shading cost the most (sync CPU+GPU ms per toggle, medium config)
  async shading({ page }) {
    await page.waitForTimeout(800);
    if (args.only) await page.evaluate((o) => { window.__only = o.split(','); }, args.only);
    const out = await page.evaluate(async () => {
      const g = window.__game, gl = g.pipeline.renderer.getContext(), px = new Uint8Array(4);
      const raf = () => new Promise((r) => requestAnimationFrame(r));
      const arenaStd = Object.values(g.arena.meshes).map((m) => m.material);
      const saved = arenaStd.map((m) => ({ m, normalMap: m.normalMap, roughnessMap: m.roughnessMap, metalnessMap: m.metalnessMap, map: m.map }));
      const set = (fn) => { fn(); for (const m of arenaStd) m.needsUpdate = true; };
      const toggles = [
        ['基準(中)', () => {}, () => {}],
        ['点光源2灯を外す', () => { g.effects.muzzleLight.visible = false; g.effects.boomLight.visible = false; }, () => { g.effects.setLights(true); }],
        ['半球光を外す', () => { g.hemi.visible = false; }, () => { g.hemi.visible = true; }],
        ['平行光(月)を外す', () => { g.key.visible = false; }, () => { g.key.visible = true; }],
        ['環境マップを外す', () => { g._env = g.scene.environment; g.scene.environment = null; }, () => { g.scene.environment = g._env; }],
        ['法線マップを外す', () => set(() => arenaStd.forEach((m) => { m.normalMap = null; })), () => set(() => saved.forEach((s) => { s.m.normalMap = s.normalMap; }))],
        ['粗さ/金属マップを外す', () => set(() => arenaStd.forEach((m) => { m.roughnessMap = null; m.metalnessMap = null; })), () => set(() => saved.forEach((s) => { s.m.roughnessMap = s.roughnessMap; s.m.metalnessMap = s.metalnessMap; }))],
        ['異方性フィルタ4→1', () => { for (const s of saved) for (const t of [s.map, s.normalMap, s.roughnessMap]) if (t) { t.anisotropy = 1; t.needsUpdate = true; } }, () => { for (const s of saved) for (const t of [s.map, s.normalMap, s.roughnessMap]) if (t) { t.anisotropy = 4; t.needsUpdate = true; } }],
        ['ORMを1回の読込に(擬似)', () => set(() => arenaStd.forEach((m) => { m.metalnessMap = null; })), () => set(() => saved.forEach((s) => { s.m.metalnessMap = s.metalnessMap; }))],
        ['霧を外す', () => { g._fog = g.scene.fog; g.scene.fog = null; arenaStd.forEach((m) => { m.needsUpdate = true; }); }, () => { g.scene.fog = g._fog; arenaStd.forEach((m) => { m.needsUpdate = true; }); }],
        ['空ドームを隠す', () => { g.arena.sky.visible = false; }, () => { g.arena.sky.visible = true; }],
        ['塗装デカールを隠す', () => { g.arena.meshes.paint.visible = false; }, () => { g.arena.meshes.paint.visible = true; }],
        ['光の筋を隠す', () => { g.arena.coneMesh.visible = false; }, () => { g.arena.coneMesh.visible = true; }],
      ];
      const res = {};
      const only = window.__only;
      if (only) for (let i = toggles.length - 1; i >= 1; i--) if (!only.includes(toggles[i][0])) toggles.splice(i, 1);
      for (let v = 0; v < 3; v++) {
        g.benchPose('med', v);
        for (const [name, on, off] of toggles) {
          on();
          for (let i = 0; i < 3; i++) { g.bench._render(g.bench.posed); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); await raf(); }
          const t = [];
          for (let i = 0; i < 12; i++) {
            const t0 = performance.now();
            g.bench._render(g.bench.posed); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
            t.push(performance.now() - t0);
            await raf();
          }
          t.sort((a, b) => a - b);
          (res[name] = res[name] || []).push(+t[6].toFixed(1));
          off();
        }
      }
      g.benchPose(null);
      return res;
    });
    const base = out['基準(中)'].reduce((a, b) => a + b, 0) / 3;
    for (const [k, v] of Object.entries(out)) {
      const avg = v.reduce((a, b) => a + b, 0) / v.length;
      console.log(`${k.padEnd(14, '　')} ${avg.toFixed(1)}ms  差 ${(avg - base).toFixed(1)}ms (${(((avg - base) / base) * 100).toFixed(0)}%)  視点別 ${v.join(' / ')}`);
    }
  },

  // lighting only: white, rough, non-metal arena (shows the lightmap / vertex light itself)
  async lightonly({ page, shot }) {
    await page.waitForTimeout(500);
    await page.evaluate(() => {
      document.getElementById('screens').style.display = 'none';
      for (const m of Object.values(window.__game.arena.meshes)) {
        const t = m.material;
        t.map = null; t.normalMap = null; t.roughnessMap = null; t.metalnessMap = null; t.aoMap = null;
        t.vertexColors = false; t.metalness = 0; t.roughness = 1; t.envMapIntensity = 0; t.color.setRGB(0.5, 0.5, 0.5);
        t.needsUpdate = true;
      }
    });
    for (let v = 0; v < 3; v++) {
      await page.evaluate((i) => window.__game.benchPose('med', i), v);
      await page.waitForTimeout(300);
      await shot(`view-med-${v}`);
    }
    await page.evaluate(() => window.__game.benchPose(null));
  },

  // what is under given screen points in a bench view (--view n --pts "x,y;x,y" in NDC)
  async probe({ page }) {
    await page.waitForTimeout(500);
    const out = await page.evaluate(async ([view, pts]) => {
      const g = window.__game; g.benchPose('med', view); g.camera.updateMatrixWorld(true);
      const THREE = await import('three');
      const rc = new THREE.Raycaster(), res = [];
      const meshes = Object.entries(g.arena.meshes);
      for (const [x, y] of pts) {
        rc.setFromCamera(new THREE.Vector2(x, y), g.camera);
        const hits = rc.intersectObjects(meshes.map((m) => m[1]), false);
        if (!hits.length) { res.push(null); continue; }
        const h = hits[0], name = meshes.find((m) => m[1] === h.object)[0];
        const uv1 = h.object.geometry.attributes.uv1;
        const f = h.face, uv = [0, 0];
        if (uv1) for (const [i, w] of [[f.a, h.barycoord.x], [f.b, h.barycoord.y], [f.c, h.barycoord.z]]) { uv[0] += uv1.getX(i) * w; uv[1] += uv1.getY(i) * w; }
        res.push({ name, p: h.point.toArray().map((v) => +v.toFixed(2)), n: f.normal.toArray().map((v) => +v.toFixed(2)), uv1: uv.map((v) => +v.toFixed(4)), tri: h.faceIndex });
      }
      g.benchPose(null);
      return res;
    }, [+(args.view || 0), String(args.pts).split(';').map((s) => s.split(',').map(Number))]);
    for (const r of out) console.log(JSON.stringify(r));
  },

  // dump the static arena for tools/bake-lightmap.py (--dump path.json)
  async lmexport({ page }) {
    await page.waitForTimeout(500);
    const data = await page.evaluate(() => {
      const g = window.__game, A = g.arena;
      const b64 = (arr) => {
        const u8 = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
        let s = '';
        for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
        return btoa(s);
      };
      const geo = (mesh) => {
        const G = mesh.geometry, a = G.attributes, out = {};
        for (const k of ['position', 'normal', 'color', 'uv1', 'baked', 'sunVis']) if (a[k]) out[k] = b64(new Float32Array(a[k].array));
        out.index = b64(new Uint32Array(G.index.array));
        out.count = a.position.count;
        const m = mesh.material;
        out.mat = { metalness: m.metalness, hasMetalMap: !!m.metalnessMap, color: m.color ? m.color.toArray() : null };
        return out;
      };
      const meshes = {};
      for (const [k, m] of Object.entries(A.meshes)) meshes[k] = geo(m);
      return {
        layout: { ...A.lmLayout }, lightmapped: A.lightmapped, meshes,
        glow: geo(A.glowMesh), far: geo(A.farMesh), lamps: A.lamps,
      };
    });
    console.log('layout', JSON.stringify(data.layout), 'lightmapped(now)', data.lightmapped);
    fs.writeFileSync(args.dump || path.join(OUT, 'lmscene.json'), JSON.stringify(data));
    console.log('wrote', args.dump || path.join(OUT, 'lmscene.json'));
  },

  // live overlay during play (?debug=1)
  async overlay({ page, shot, state, tap }) {
    await page.waitForTimeout(800);
    await tap('#btnPlay');
    await page.waitForTimeout(6000);
    await shot('overlay-play');
    console.log(await page.evaluate(() => document.getElementById('fps').textContent));
    console.log(JSON.stringify((await state()).render));
  },

  async multitouch({ page, shot, state, adv, fdown, fmove, fup, tap, center }) {
    await adv(100);
    await tap('#btnPlay');
    await adv(200);
    await page.evaluate(() => { window.__game.waves.timer = 999; });
    let s0 = await state();
    const fire = await center('#tFire');
    await fdown(1, 140, 300);            // stick
    await fmove(1, 190, 260);            // forward-right
    await fdown(2, 520, 160);            // look finger
    await fdown(3, fire.x, fire.y);      // fire
    for (let i = 1; i <= 12; i++) {
      await fmove(2, 520 + i * 5, 160 + i * 1);   // look right/down
      await fmove(3, fire.x - i * 2, fire.y);     // fire finger drags left (look left a little)
      await adv(50);
    }
    let s = await state();
    await shot('mt-three-fingers');
    console.log('during: speed', s.player.speed, 'yaw', s0.player.yaw, '->', s.player.yaw, 'pitch', s.player.pitch, 'shots', s.weapon.shots, 'mag', s.weapon.mag);
    // lift the look finger only: fire + stick must keep working
    await fup(2);
    const shotsBefore = s.weapon.shots;
    await adv(400);
    s = await state();
    console.log('after look lift: speed', s.player.speed, 'shots', shotsBefore, '->', s.weapon.shots);
    // lift the stick: movement stops, fire continues
    await fup(1);
    await adv(400);
    s = await state();
    console.log('after stick lift: speed', s.player.speed, 'shots', s.weapon.shots);
    await fup(3);
    await adv(300);
    const s2 = await state();
    console.log('after fire lift: shots', s.weapon.shots, '->', s2.weapon.shots, '(should stop; reload may run)', 'reloading', s2.weapon.reloading);
    // a tap on the right side must not fire
    await tap('#c', 60).catch(() => {});
  },

  // viewmodel framing check for all three weapons (+ scoped sniper)
  async vm({ page, shot, adv, tap }) {
    await adv(100);
    await tap('#btnPlay');
    await adv(300);
    await page.evaluate(() => { const g = window.__game; g.waves.timer = 999; g.player.reset(-3, 22, 0.25); });
    for (const i of [0, 1, 2]) {
      await page.evaluate((i) => { window.__game.weapons.equip(i, true); }, i);
      await adv(400);
      await shot('vm-' + i);
    }
    await page.evaluate(() => { window.__game.weapons.scoped = true; });
    await adv(400);
    await shot('vm-2-scoped');
  },

  // fly a debug camera through several viewpoints
  async arena({ page, shot, adv }) {
    const views = [
      ['south', [0, 1.62, 24], [0, 0, 0]],
      ['platform', [0, 4.6, 3], [0.1, 0.5, 0]],
      ['yard', [8, 1.62, -6], [0, -0.9, 0]],
      ['catwalk', [-28, 4.6, 10], [-0.05, 0.4, 0]],
      ['high', [20, 18, 26], [-0.55, 0.65, 0]],
      ['west', [-18, 1.62, 18], [0, 0.6, 0]],
    ];
    await page.evaluate(() => { document.getElementById('screens').style.display = 'none'; });
    for (const [name, p, r] of views) {
      await page.evaluate(([p, r]) => { const g = window.__game; g.state = 'debug'; g.camera.position.set(...p); g.camera.rotation.set(r[0], r[1], r[2]); }, [p, r]);
      await adv(50);
      await shot('arena-' + name);
    }
    await page.evaluate(() => { const g = window.__game; g.camera.position.set(0, 80, 0.01); g.camera.rotation.set(-Math.PI / 2, 0, 0); });
    await adv(16);
    await shot('arena-top');
  },
};

main().catch((e) => { console.error(e); process.exit(1); });
