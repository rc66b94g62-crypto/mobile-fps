// Renders the app icons procedurally (no external assets): node tools/make-icons.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const draw = (S) => {
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const k = S / 512;
  // night sky gradient with sodium glow at the horizon
  const bg = g.createLinearGradient(0, 0, 0, S);
  bg.addColorStop(0, '#070b18'); bg.addColorStop(0.62, '#1a1f38'); bg.addColorStop(1, '#5a2f22');
  g.fillStyle = bg; g.fillRect(0, 0, S, S);
  const glow = g.createRadialGradient(S / 2, S * 0.98, 0, S / 2, S * 0.98, S * 0.7);
  glow.addColorStop(0, 'rgba(255,140,60,.55)'); glow.addColorStop(1, 'rgba(255,140,60,0)');
  g.fillStyle = glow; g.fillRect(0, 0, S, S);
  // drone silhouette
  g.save(); g.translate(S / 2, S * 0.47);
  g.fillStyle = '#20252e';
  g.beginPath(); g.arc(0, 0, 118 * k, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#2d343f';
  g.fillRect(-170 * k, -14 * k, 340 * k, 30 * k);
  g.fillRect(-190 * k, -34 * k, 44 * k, 70 * k); g.fillRect(146 * k, -34 * k, 44 * k, 70 * k);
  // visor + eye
  g.fillStyle = '#0c0e12';
  g.beginPath(); g.ellipse(0, -6 * k, 74 * k, 50 * k, 0, 0, Math.PI * 2); g.fill();
  const eye = g.createRadialGradient(0, -6 * k, 0, 0, -6 * k, 70 * k);
  eye.addColorStop(0, '#fff3d6'); eye.addColorStop(0.18, '#ffb547'); eye.addColorStop(0.5, 'rgba(255,120,40,.45)'); eye.addColorStop(1, 'rgba(255,90,30,0)');
  g.fillStyle = eye; g.beginPath(); g.arc(0, -6 * k, 70 * k, 0, Math.PI * 2); g.fill();
  // thruster
  const th = g.createLinearGradient(0, 110 * k, 0, 230 * k);
  th.addColorStop(0, 'rgba(120,200,255,.9)'); th.addColorStop(1, 'rgba(120,200,255,0)');
  g.fillStyle = th; g.beginPath(); g.moveTo(-36 * k, 112 * k); g.lineTo(36 * k, 112 * k); g.lineTo(0, 230 * k); g.closePath(); g.fill();
  g.restore();
  // crosshair ticks
  g.strokeStyle = 'rgba(255,255,255,.92)'; g.lineWidth = 10 * k; g.lineCap = 'square';
  const cx = S / 2, cy = S * 0.465, r0 = 150 * k, r1 = 196 * k;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { g.beginPath(); g.moveTo(cx + dx * r0, cy + dy * r0); g.lineTo(cx + dx * r1, cy + dy * r1); g.stroke(); }
  return c.toDataURL('image/png');
};

const browser = await chromium.launch();
const page = await browser.newPage();
fs.mkdirSync('icons', { recursive: true });
for (const s of [180, 192, 512]) {
  const url = await page.evaluate(draw, s);
  fs.writeFileSync(`icons/icon-${s}.png`, Buffer.from(url.split(',')[1], 'base64'));
  console.log('icons/icon-' + s + '.png');
}
await browser.close();
