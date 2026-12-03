// Procedural textures (no external image assets). Everything is generated into
// typed arrays and uploaded as DataTextures with mipmaps. All patterns are
// periodic so they tile seamlessly.
import * as THREE from 'three';
import { Rng } from '../core/rng.js';

const S = 512; // texture size (power of two)

// ---------- periodic value-noise fbm ----------
function lattice(n, r) {
  const a = new Float32Array(n * n);
  for (let i = 0; i < a.length; i++) a[i] = r.next();
  return a;
}

// Fill a SxS field with periodic fbm. baseCells = lattice cells across the texture.
function fbm(r, baseCells, octaves, gain = 0.5) {
  const out = new Float32Array(S * S);
  let amp = 1, total = 0;
  for (let o = 0; o < octaves; o++) {
    const n = baseCells << o;
    const lat = lattice(n, r);
    const scale = n / S;
    const mask = n - 1;
    for (let y = 0; y < S; y++) {
      const fy = y * scale;
      const yi = Math.floor(fy);
      let ty = fy - yi; ty = ty * ty * (3 - 2 * ty);
      const y0 = (yi & mask) * n, y1 = ((yi + 1) & mask) * n;
      const row = y * S;
      for (let x = 0; x < S; x++) {
        const fx = x * scale;
        const xi = Math.floor(fx);
        let tx = fx - xi; tx = tx * tx * (3 - 2 * tx);
        const x0 = xi & mask, x1 = (xi + 1) & mask;
        const a = lat[y0 + x0], b = lat[y0 + x1], c = lat[y1 + x0], d = lat[y1 + x1];
        out[row + x] += amp * (a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty);
      }
    }
    total += amp;
    amp *= gain;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

function wrap(i) { return i & (S - 1); }

// Rasterize a jagged crack line into a field (adds depth).
function drawCrack(field, r, x, y, len, angle, width) {
  let a = angle;
  for (let i = 0; i < len; i++) {
    a += r.range(-0.35, 0.35);
    x += Math.cos(a); y += Math.sin(a);
    for (let k = -width; k <= width; k++) {
      const px = wrap(Math.round(x + k * Math.sin(a)));
      const py = wrap(Math.round(y - k * Math.cos(a)));
      field[py * S + px] = Math.max(field[py * S + px], 1 - Math.abs(k) / (width + 1));
    }
    if (r.chance(0.02) && len > 40) drawCrack(field, r, x, y, len * 0.4, a + r.sign() * 0.9, Math.max(0, width - 1));
  }
}

function normalFromHeight(h, strength) {
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const l = h[y * S + wrap(x - 1)], rr = h[y * S + wrap(x + 1)];
      const u = h[wrap(y - 1) * S + x], d = h[wrap(y + 1) * S + x];
      let nx = (l - rr) * strength, ny = (d - u) * strength, nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len; ny /= len; nz /= len;
      const i = (y * S + x) * 4;
      data[i] = (nx * 0.5 + 0.5) * 255;
      data[i + 1] = (ny * 0.5 + 0.5) * 255;
      data[i + 2] = (nz * 0.5 + 0.5) * 255;
      data[i + 3] = 255;
    }
  }
  return data;
}

function tex(data, srgb, size = S) {
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

export function generateTextures(onProgress, skip = new Set()) {
  const r = new Rng(1337);
  const big = fbm(r, 4, 5);
  const mid = fbm(r, 16, 4);
  const fine = fbm(r, 64, 2);
  const T = {};
  const step = (n) => onProgress && onProgress(n);

  // ---------------- GROUND: cast concrete slab, tile = 8m ----------------
  if (!skip.has('ground')) {
    const cracks = new Float32Array(S * S);
    for (let i = 0; i < 7; i++) drawCrack(cracks, r, r.range(0, S), r.range(0, S), r.range(40, 160), r.range(0, 6.28), 1);
    const col = new Uint8Array(S * S * 4), orm = new Uint8Array(S * S * 4);
    const h = new Float32Array(S * S);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const i = y * S + x;
        const b = big[i], m = mid[(i + 9000) % (S * S)], f = fine[i];
        // expansion joints every 4m (256px)
        const jx = Math.min(x % 256, 256 - (x % 256)), jy = Math.min(y % 256, 256 - (y % 256));
        const joint = Math.max(1 - smooth(0, 2.5, jx), 1 - smooth(0, 2.5, jy));
        const wet = smooth(0.6, 0.66, big[(i + 70000) % (S * S)]);
        const oil = smooth(0.62, 0.75, mid[(i * 7 + 1234) % (S * S)]) * 0.5;
        let v = 0.5 + (b - 0.5) * 0.45 + (m - 0.5) * 0.25 + (f - 0.5) * 0.18;
        v *= 1 - joint * 0.55 - cracks[i] * 0.45 - oil * 0.4;
        v *= 1 - wet * 0.35;
        const k = i * 4;
        col[k] = clamp01(v * 0.98) * 255;
        col[k + 1] = clamp01(v * 0.96) * 255;
        col[k + 2] = clamp01(v * 0.93) * 255;
        col[k + 3] = 255;
        const rough = 0.88 - (f - 0.5) * 0.2 - oil * 0.3;
        orm[k] = 255;
        orm[k + 1] = clamp01(rough * (1 - wet) + 0.06 * wet) * 255;
        orm[k + 2] = 0;
        orm[k + 3] = 255;
        h[i] = f * 0.6 + m * 0.4 - joint * 1.2 - cracks[i] * 0.8 - wet * 0.15;
      }
    }
    T.groundMap = tex(col, true);
    T.groundOrm = tex(orm, false);
    T.groundNormal = tex(normalFromHeight(h, 2.2), false);
  }
  step(0.2);

  // ---------------- CONCRETE WALL: formwork panels, tile = 6m ----------------
  if (!skip.has('concrete')) {
    const col = new Uint8Array(S * S * 4), orm = new Uint8Array(S * S * 4);
    const h = new Float32Array(S * S);
    const pw = S / 2, ph = S / 4; // 3m x 1.5m panels
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const i = y * S + x;
        const b = big[(i + 33333) % (S * S)], m = mid[i], f = fine[(i + 777) % (S * S)];
        const sx = Math.min(x % pw, pw - (x % pw)), sy = Math.min(y % ph, ph - (y % ph));
        const seam = Math.max(1 - smooth(0, 1.6, sx), 1 - smooth(0, 1.6, sy));
        // tie holes
        const hx = (x % (pw / 2)) - pw / 4, hy = (y % ph) - ph / 2;
        const hole = 1 - smooth(3, 5, Math.hypot(hx, hy));
        // vertical rain streaks: v coordinate grows upward in world (texture y=0 at bottom)
        const streakN = mid[(x * 3) % S + ((y >> 5) % 4) * S];
        const streak = smooth(0.55, 0.85, streakN) * smooth(0.2, 1.0, y / S);
        let v = 0.56 + (b - 0.5) * 0.35 + (m - 0.5) * 0.22 + (f - 0.5) * 0.16;
        v *= 1 - seam * 0.35 - hole * 0.6 - streak * 0.25;
        const k = i * 4;
        col[k] = clamp01(v * 0.97) * 255;
        col[k + 1] = clamp01(v * 0.97) * 255;
        col[k + 2] = clamp01(v * 0.95) * 255;
        col[k + 3] = 255;
        orm[k] = 255; orm[k + 1] = clamp01(0.9 - (f - 0.5) * 0.15) * 255; orm[k + 2] = 0; orm[k + 3] = 255;
        h[i] = f * 0.5 + m * 0.3 - seam * 0.8 - hole * 1.2;
      }
    }
    T.concreteMap = tex(col, true);
    T.concreteOrm = tex(orm, false);
    T.concreteNormal = tex(normalFromHeight(h, 2.5), false);
  }
  step(0.4);

  // ---------------- CONTAINER: corrugated painted steel, tile = 2.4m ----------------
  if (!skip.has('container')) {
    const col = new Uint8Array(S * S * 4), orm = new Uint8Array(S * S * 4);
    const h = new Float32Array(S * S);
    const period = S / 8;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const i = y * S + x;
        const b = big[(i + 120000) % (S * S)], m = mid[(i + 4567) % (S * S)], f = fine[i];
        const p = (x % period) / period;
        // trapezoid corrugation profile
        const prof = smooth(0.08, 0.22, p) - smooth(0.58, 0.72, p);
        const rust = smooth(0.62, 0.8, m * 0.6 + b * 0.4 + (1 - y / S) * 0.15);
        const dirt = smooth(0.3, 1.0, 1 - y / S) * 0.25 + (b - 0.5) * 0.2;
        const k = i * 4;
        let v = 0.82 - dirt + (f - 0.5) * 0.08;
        col[k] = clamp01(v * (1 - rust) + rust * 0.55) * 255;
        col[k + 1] = clamp01(v * (1 - rust) + rust * 0.32) * 255;
        col[k + 2] = clamp01(v * (1 - rust) + rust * 0.18) * 255;
        col[k + 3] = 255;
        orm[k] = 255; orm[k + 1] = clamp01(0.55 + rust * 0.35 + (f - 0.5) * 0.2) * 255; orm[k + 2] = clamp01(0.35 - rust * 0.3) * 255; orm[k + 3] = 255;
        h[i] = prof * 3 + f * 0.15 - rust * 0.1;
      }
    }
    T.containerMap = tex(col, true);
    T.containerOrm = tex(orm, false);
    T.containerNormal = tex(normalFromHeight(h, 1.6), false);
  }
  step(0.6);

  // ---------------- METAL: dark steel plates with rivets, tile = 2m ----------------
  if (!skip.has('metal')) {
    const col = new Uint8Array(S * S * 4), orm = new Uint8Array(S * S * 4);
    const h = new Float32Array(S * S);
    const scr = new Float32Array(S * S);
    for (let i = 0; i < 60; i++) drawCrack(scr, r, r.range(0, S), r.range(0, S), r.range(10, 60), r.range(0, 6.28), 0);
    const pw = S / 2;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const i = y * S + x;
        const b = big[(i + 200000) % (S * S)], m = mid[(i + 8888) % (S * S)], f = fine[(i + 99) % (S * S)];
        const sx = Math.min(x % pw, pw - (x % pw)), sy = Math.min(y % pw, pw - (y % pw));
        const seam = Math.max(1 - smooth(0, 2, sx), 1 - smooth(0, 2, sy));
        const rx = (x % 32) - 16, ry = sy < 12 ? sy - 7 : 99;
        const rivet = 1 - smooth(2, 3.5, Math.hypot(rx, ry));
        const k = i * 4;
        let v = 0.36 + (b - 0.5) * 0.22 + (m - 0.5) * 0.12 + (f - 0.5) * 0.06 + scr[i] * 0.25;
        v *= 1 - seam * 0.5;
        col[k] = clamp01(v * 0.95) * 255; col[k + 1] = clamp01(v * 0.97) * 255; col[k + 2] = clamp01(v) * 255; col[k + 3] = 255;
        orm[k] = 255; orm[k + 1] = clamp01(0.42 + (m - 0.5) * 0.4 - scr[i] * 0.2) * 255; orm[k + 2] = clamp01(0.75 + (b - 0.5) * 0.3) * 255; orm[k + 3] = 255;
        h[i] = -seam + rivet * 1.2 + f * 0.1 - scr[i] * 0.2;
      }
    }
    T.metalMap = tex(col, true);
    T.metalOrm = tex(orm, false);
    T.metalNormal = tex(normalFromHeight(h, 2.0), false);
  }
  step(0.75);

  // ---------------- CRATE: framed panel, one face = whole texture ----------------
  if (!skip.has('crate')) {
    const col = new Uint8Array(S * S * 4), orm = new Uint8Array(S * S * 4);
    const h = new Float32Array(S * S);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const i = y * S + x;
        const b = big[(i + 50000) % (S * S)], f = fine[(i + 5) % (S * S)];
        const ex = Math.min(x, S - 1 - x), ey = Math.min(y, S - 1 - y);
        const e = Math.min(ex, ey);
        const frame = 1 - smooth(34, 40, e);
        // diagonal brace
        const d1 = Math.abs(x - y) / Math.SQRT2;
        const brace = (1 - smooth(18, 24, d1)) * (1 - frame);
        // stencil block + warning stripe band
        const label = (x > 300 && x < 440 && y > 70 && y < 120) ? 1 : 0;
        const stripe = (y > 420 && y < 452 && x > 60 && x < 452) ? (((x + y) >> 4) & 1) : 0;
        const k = i * 4;
        let v = 0.72 + (b - 0.5) * 0.25 + (f - 0.5) * 0.08;
        v *= 1 - frame * 0.15 + brace * 0.05;
        let rr = v, gg = v, bb = v;
        if (label) { rr = gg = bb = 0.92; }
        if (stripe) { rr = 0.95; gg = 0.7; bb = 0.12; }
        const edgeWear = (1 - smooth(0, 10, e)) * (f > 0.5 ? 1 : 0);
        rr = rr * (1 - edgeWear) + 0.5 * edgeWear; gg = gg * (1 - edgeWear) + 0.5 * edgeWear; bb = bb * (1 - edgeWear) + 0.52 * edgeWear;
        col[k] = clamp01(rr) * 255; col[k + 1] = clamp01(gg) * 255; col[k + 2] = clamp01(bb) * 255; col[k + 3] = 255;
        orm[k] = 255; orm[k + 1] = clamp01(0.6 - edgeWear * 0.3 + (f - 0.5) * 0.2) * 255; orm[k + 2] = clamp01(0.3 + edgeWear * 0.6) * 255; orm[k + 3] = 255;
        h[i] = frame * 1.5 + brace * 1.0 + f * 0.1 - label * 0.2;
      }
    }
    T.crateMap = tex(col, true);
    T.crateOrm = tex(orm, false);
    T.crateNormal = tex(normalFromHeight(h, 1.5), false);
  }
  step(0.85);

  // ---------------- small textures ----------------
  {
    // bullet hole decal (64x64, alpha)
    const N = 64, d = new Uint8Array(N * N * 4);
    const rr = new Rng(9);
    const jag = new Float32Array(32); for (let i = 0; i < 32; i++) jag[i] = rr.range(0.75, 1.25);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const dx = x - N / 2 + 0.5, dy = y - N / 2 + 0.5;
      const dist = Math.hypot(dx, dy) / (N / 2);
      const ang = Math.atan2(dy, dx);
      const j = jag[Math.floor(((ang + Math.PI) / (Math.PI * 2)) * 32) & 31];
      const core = 1 - smooth(0.12, 0.2, dist);
      const ring = (1 - smooth(0.3 * j, 0.62 * j, dist));
      const k = (y * N + x) * 4;
      const c = core ? 8 : 40 + ring * 30;
      d[k] = c; d[k + 1] = c; d[k + 2] = c;
      d[k + 3] = clamp01(core + ring * 0.75) * 255;
    }
    const t = new THREE.DataTexture(d, N, N, THREE.RGBAFormat);
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
    t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true;
    T.decal = t;
  }
  {
    // worn paint alpha (256)
    const N = 256, d = new Uint8Array(N * N * 4);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = (y * 2) * S + x * 2;
      const wear = smooth(0.55, 0.7, mid[i] * 0.6 + fine[i] * 0.4);
      const k = (y * N + x) * 4;
      d[k] = d[k + 1] = d[k + 2] = 255;
      d[k + 3] = (1 - wear) * 235;
    }
    const t = tex(d, true, N);
    T.paint = t;
  }
  step(1);
  return T;
}
