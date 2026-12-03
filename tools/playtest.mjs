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
  // finger bookkeeping for CDP multi-touch (each event must list every active point)
  const fingers = new Map();
  const pts = () => [...fingers.entries()].map(([id, p]) => ({ id, x: p.x, y: p.y }));
  const fdown = async (id, x, y) => { fingers.set(id, { x, y }); await touch('touchStart', pts()); };
  const fmove = async (id, x, y) => { fingers.set(id, { x, y }); await touch('touchMove', pts()); };
  const fup = async (id) => { fingers.delete(id); await touch('touchEnd', pts()); };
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
    await shot('play-01-start');
    // walk forward with the stick while turning with a second finger
    await fdown(1, 150, 290);
    await fmove(1, 150, 235);
    await fdown(2, 560, 200);
    for (let i = 0; i < 10; i++) { await fmove(2, 560 + i * 6, 200 + i * 1.5); await adv(50); }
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
