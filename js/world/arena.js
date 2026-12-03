// The arena: "IRONYARD" — a fenced industrial yard before dawn.
// Builds merged static geometry (one draw call per material), collision boxes,
// baked lighting, navigation nodes, cover points and spawn points.
import * as THREE from 'three';
import { GeoBuilder } from './builder.js';
import { CollisionWorld } from './collision.js';
import { bakeGeometry, useBaked } from './bake.js';
import { layoutLightmap, useLightmap } from './lightmap.js';

const C = (hex) => new THREE.Color(hex);
const HDR = (r, g, b) => ({ r, g, b });
const WHITE = C(0xffffff);

export const SUN_DIR = new THREE.Vector3(-0.42, 0.78, -0.46).normalize();

export const SKY = {
  top: C(0x060a18),
  mid: C(0x18203a),
  horizon: C(0x34395a),
  glow: C(0xff7a3c),
  glowDir: new THREE.Vector3(0.75, 0.05, -0.66).normalize(),
};

export function buildArena(T) {
  const world = new CollisionWorld();
  // texture tile size in metres: photographic materials use their real-world size
  const uvs = Object.assign({ ground: 8, concrete: 6, container: 2.4, metal: 2, crate: 1.2 }, T.uvScale || {});
  const photo = (k) => !!(T.slots && T.slots.has(k));
  const B = {
    ground: new GeoBuilder(uvs.ground, 0.5, true),
    concrete: new GeoBuilder(uvs.concrete, 1.0, true),
    container: new GeoBuilder(uvs.container, 1.25, true),
    metal: new GeoBuilder(uvs.metal, 1.0, true),
    crate: new GeoBuilder(1.2, 1.2, true),
    paint: new GeoBuilder(3, 0.5, true),
    glow: new GeoBuilder(1, 100),
    far: new GeoBuilder(10, 100),
  };
  const cones = new GeoBuilder(1, 100);
  const lamps = [];
  const coverSources = [];
  const blinkers = [];
  const M = new THREE.Matrix4();

  // ---------- helpers ----------
  function solid(key, minX, minY, minZ, maxX, maxY, maxZ, color = WHITE, opt = {}) {
    B[key].box(minX, minY, minZ, maxX, maxY, maxZ, color, opt.skip ?? (minY <= 0.001 ? 'b' : ''), opt.mode);
    if (opt.noCollide) return null;
    const b = world.addBox(minX, minY, minZ, maxX, maxY, maxZ);
    if (opt.cover) coverSources.push(b);
    return b;
  }
  function glowBox(minX, minY, minZ, maxX, maxY, maxZ, c) {
    B.glow.box(minX, minY, minZ, maxX, maxY, maxZ, c, '');
  }
  function lamp(x, y, z, color, intensity, range, opt = {}) {
    lamps.push({ x, y, z, r: color.r, g: color.g, b: color.b, intensity, range, ...opt });
  }
  function cone(x, yTop, z, rTop, rBottom, yBottom, color, strength = 1) {
    const h = yTop - yBottom;
    const g = new THREE.CylinderGeometry(rTop, rBottom, h, 18, 1, true);
    M.makeTranslation(x, yBottom + h / 2, z);
    cones.geometry(g, M, { r: color.r * strength, g: color.g * strength, b: color.b * strength });
    g.dispose();
  }

  // ---------- floor ----------
  B.ground.quad(-30, 0, 30, 60, 0, 0, 0, 0, -60, WHITE);

  // ---------- perimeter walls ----------
  const wallC = C(0xd6d1c7);
  const H = 6;
  solid('concrete', -31.2, 0, -31.2, 31.2, H, -30, wallC);   // north
  solid('concrete', -31.2, 0, 30, 31.2, H, 31.2, wallC);     // south
  solid('concrete', -31.2, 0, -30, -30, H, 30, wallC);       // west
  solid('concrete', 30, 0, -30, 31.2, H, 30, wallC);         // east
  // coping (metal cap) on top
  B.metal.box(-31.4, H, -31.4, 31.4, H + 0.18, -29.85, C(0x9aa0a8), 'b');
  B.metal.box(-31.4, H, 29.85, 31.4, H + 0.18, 31.4, C(0x9aa0a8), 'b');
  B.metal.box(-31.4, H, -29.85, -29.85, H + 0.18, 29.85, C(0x9aa0a8), 'b');
  B.metal.box(29.85, H, -29.85, 31.4, H + 0.18, 29.85, C(0x9aa0a8), 'b');
  // buttresses
  for (let i = -3; i <= 3; i++) {
    const t = i * 7.5;
    if (Math.abs(t) > 1) {
      solid('concrete', t - 0.45, 0, -30, t + 0.45, H + 0.4, -29.4, wallC); // north
      solid('concrete', t - 0.45, 0, 29.4, t + 0.45, H + 0.4, 30, wallC);  // south
    }
    solid('concrete', -30, 0, t - 0.45, -29.4, H + 0.4, t + 0.45, wallC);   // west
    solid('concrete', 29.4, 0, t - 0.45, 30, H + 0.4, t + 0.45, wallC);     // east
  }
  // north gate (rolling door) + warning light
  B.metal.box(-4.2, 0, -30.05, 4.2, 5.2, -29.9, C(0x8f8a7a), 'b');
  for (let k = 0; k < 13; k++) B.metal.box(-4.2, 0.35 + k * 0.38, -29.9, 4.2, 0.42 + k * 0.38, -29.82, C(0x6d6a60), 'b');
  B.concrete.box(-4.8, 5.2, -30, 4.8, 5.8, -29.6, wallC, 'b');
  glowBox(-3.5, 5.82, -29.95, 3.5, 5.92, -29.75, HDR(6, 2.6, 0.5));
  lamp(0, 5.6, -29.2, C(0xffa040), 3.5, 9, { k: 0.2 });
  // big painted "YARD" number panels on east wall: emissive signage strips
  glowBox(29.88, 4.4, -18, 29.95, 4.55, -6, HDR(0.5, 3.2, 4.5));
  glowBox(29.88, 4.4, 6, 29.95, 4.55, 18, HDR(0.5, 3.2, 4.5));
  glowBox(-29.95, 4.4, -26, -29.88, 4.55, -16, HDR(4.5, 1.2, 3.2));
  lamp(29.2, 4.4, -12, C(0x60d8ff), 2.2, 8, { k: 0.3 });
  lamp(29.2, 4.4, 12, C(0x60d8ff), 2.2, 8, { k: 0.3 });
  lamp(-29.2, 4.4, -21, C(0xff60c0), 2.2, 8, { k: 0.3 });

  // wall floodlights (cool white, pointing into the arena)
  function flood(x, z, nx, nz) {
    const y = 5.2;
    const hx = x + nx * 0.35, hz = z + nz * 0.35;
    B.metal.box(hx - 0.35, y - 0.25, hz - 0.35, hx + 0.35, y + 0.25, hz + 0.35, C(0x50555c), '');
    glowBox(hx - 0.28 + nx * 0.36, y - 0.18, hz - 0.28 + nz * 0.36, hx + 0.28 + nx * 0.36, y + 0.18, hz + 0.28 + nz * 0.36, HDR(5, 6, 7));
    const d = new THREE.Vector3(nx, -0.55, nz).normalize();
    lamp(hx + nx * 0.8, y, hz + nz * 0.8, C(0xb8d4ff), 9, 24, { dir: [d.x, d.y, d.z], cosInner: 0.8, cosOuter: 0.35, k: 0.05 });
  }
  flood(-15, -29.4, 0, 1); flood(15, -29.4, 0, 1);
  flood(-15, 29.4, 0, -1); flood(15, 29.4, 0, -1);
  flood(29.4, 0, -1, 0); flood(-29.4, 22, 1, 0);

  // ---------- central platform ----------
  const platC = C(0xc8c3b9);
  solid('concrete', -6, 0, -6, 6, 3, 6, platC, { cover: true });
  // steel edge trim
  B.metal.box(-6.05, 2.85, -6.05, 6.05, 3.02, -5.95, C(0xc49a2c), 'b');
  B.metal.box(-6.05, 2.85, 5.95, 6.05, 3.02, 6.05, C(0xc49a2c), 'b');
  B.metal.box(-6.05, 2.85, -5.95, -5.95, 3.02, 5.95, C(0xc49a2c), 'b');
  B.metal.box(5.95, 2.85, -5.95, 6.05, 3.02, 5.95, C(0xc49a2c), 'b');
  // parapets (gaps for ramps N/S and bridge W)
  const par = (a, b, c, d) => solid('concrete', a, 3, b, c, 4.05, d, platC, { cover: true });
  par(-6, -6, -1.6, -5.6); par(1.6, -6, 6, -5.6);
  par(-6, 5.6, -1.6, 6); par(1.6, 5.6, 6, 6);
  par(5.6, -5.6, 6, 5.6);
  par(-6, -5.6, -5.6, -1.6); par(-6, 1.6, -5.6, 5.6);
  // crates on platform
  crate(2.6, 3, -2.4, 1.2, C(0x5d6b47));
  crate(-3.3, 3, 2.7, 1.2, C(0x3e5f66));
  crate(-2.2, 3, 2.9, 0.9, C(0x8a8a84));
  // light mast on platform
  {
    const x = 4.3, z = -4.3;
    solid('metal', x - 0.15, 3, z - 0.15, x + 0.15, 10.5, z + 0.15, C(0x6c7178));
    B.metal.box(x - 1.4, 10.4, z - 0.1, x + 1.4, 10.6, z + 0.1, C(0x6c7178), '');
    for (const ox of [-1.1, 1.1]) {
      B.metal.box(x + ox - 0.3, 10.05, z - 0.3, x + ox + 0.3, 10.4, z + 0.3, C(0x3a3e44), '');
      glowBox(x + ox - 0.24, 10.0, z - 0.24, x + ox + 0.24, 10.06, z + 0.24, HDR(3, 6, 8));
      lamp(x + ox, 9.7, z, C(0x9fdcff), 8, 20, { dir: [0, -1, 0], cosInner: 0.7, cosOuter: 0.2, k: 0.04 });
    }
    cone(x - 1.1, 10.0, z, 0.25, 3.2, 3.0, HDR(0.3, 0.55, 0.8), 0.5);
    blinkers.push({ x, y: 10.75, z, phase: 0 });
    glowBox(x - 0.1, 10.6, z - 0.1, x + 0.1, 10.8, z + 0.1, HDR(8, 0.4, 0.3));
  }
  // guide light strip around platform base
  const cy = HDR(0.25, 2.6, 3.6);
  glowBox(-6.02, 0.22, -6.02, 6.02, 0.3, -5.98, cy);
  glowBox(-6.02, 0.22, 5.98, 6.02, 0.3, 6.02, cy);
  glowBox(-6.02, 0.22, -5.98, -5.98, 0.3, 5.98, cy);
  glowBox(5.98, 0.22, -5.98, 6.02, 0.3, 5.98, cy);
  for (const t of [-4, 0, 4]) {
    lamp(t, 0.35, -6.4, C(0x40c8ff), 0.9, 4.5, { k: 0.6, noShadow: true });
    lamp(t, 0.35, 6.4, C(0x40c8ff), 0.9, 4.5, { k: 0.6, noShadow: true });
    lamp(-6.4, 0.35, t, C(0x40c8ff), 0.9, 4.5, { k: 0.6, noShadow: true });
    lamp(6.4, 0.35, t, C(0x40c8ff), 0.9, 4.5, { k: 0.6, noShadow: true });
  }

  // ---------- ramps (north & south) ----------
  ramp(-1.5, 1.5, -15, -6, 0, 3);   // north: rises toward the platform (+z)
  ramp(-1.5, 1.5, 6, 15, 3, 0);     // south: descends away from the platform

  function ramp(minX, maxX, minZ, maxZ, hA, hB) {
    world.addRamp(minX, maxX, minZ, maxZ, 'z', hA, hB);
    const len = maxZ - minZ;
    // sloped top (subdivided for baking)
    const dz = len, dy = hB - hA;
    if (dy > 0) B.concrete.quad(maxX, hA, minZ, minX - maxX, 0, 0, 0, dy, dz, platC);
    else B.concrete.quad(minX, hB, maxZ, maxX - minX, 0, 0, 0, -dy, -dz, platC);
    // high end face is against the platform; low end has no face.
    // side walls with parapet (visual follows slope; colliders are stepped)
    for (const side of [-1, 1]) {
      const x0 = side < 0 ? minX - 0.28 : maxX, x1 = side < 0 ? minX : maxX + 0.28;
      const shape = new THREE.Shape();
      const steps = 9;
      shape.moveTo(minZ, 0);
      shape.lineTo(maxZ, 0);
      for (let s = steps; s >= 0; s--) {
        const z = minZ + (len * s) / steps;
        const h = hA + (hB - hA) * (s / steps);
        shape.lineTo(z, Math.max(h + 0.95, 0.95));
      }
      const g = new THREE.ExtrudeGeometry(shape, { depth: x1 - x0, bevelEnabled: false, steps: 1 });
      M.makeRotationY(-Math.PI / 2).premultiply(new THREE.Matrix4().makeTranslation(x1, 0, 0));
      B.concrete.geometry(g, M, platC, 1 / 6);
      g.dispose();
      const segs = 6;
      for (let s = 0; s < segs; s++) {
        const za = minZ + (len * s) / segs, zb = minZ + (len * (s + 1)) / segs;
        const hh = Math.max(hA + (hB - hA) * (s / segs), hA + (hB - hA) * ((s + 1) / segs)) + 0.95;
        world.addBox(x0, 0, za, x1, hh, zb);
      }
      // yellow hand rail on top
      const rail = new THREE.BoxGeometry(0.08, 0.08, Math.hypot(len, hB - hA));
      const ang = Math.atan2(hB - hA, len);
      M.makeRotationX(-ang).premultiply(new THREE.Matrix4().makeTranslation((x0 + x1) / 2, (hA + hB) / 2 + 1.0, (minZ + maxZ) / 2));
      B.metal.geometry(rail, M, C(0xd9a520), 0.5);
      rail.dispose();
    }
    // hazard stripes at the foot
    const footZ = hA < hB ? minZ : maxZ;
    const dir = hA < hB ? -1 : 1;
    for (let i = 0; i < 6; i++) {
      const x = minX + i * 0.5;
      const col = i % 2 === 0 ? C(0xe8b020) : C(0x1a1a1a);
      B.paint.quad(x, 0.012, footZ + (dir > 0 ? 1.2 : 0), 0.5, 0, 0, 0, 0, -1.2, col);
    }
  }

  // ---------- west catwalk + bridge ----------
  const steel = C(0x8d939c);
  const yellow = C(0xd9a520);
  solid('metal', -30, 2.75, -14, -26, 3.0, 14, steel); // catwalk deck
  solid('metal', -26, 2.75, -1.5, -6, 3.0, 1.5, steel); // bridge deck
  // railings: colliders + visuals
  function slopedRailing(x, z0, z1, h0, h1) {
    const len = z1 - z0, n = Math.round(len / 1.5);
    for (let i = 0; i <= n; i++) {
      const z = z0 + (len * i) / n, h = h0 + (h1 - h0) * (i / n);
      B.metal.box(x - 0.04, h, z - 0.04, x + 0.04, h + 1.05, z + 0.04, yellow, 'b');
    }
    const ang = Math.atan2(h1 - h0, len);
    for (const off of [1.04, 0.53]) {
      const rail = new THREE.BoxGeometry(0.07, 0.07, Math.hypot(len, h1 - h0));
      M.makeRotationX(-ang).premultiply(new THREE.Matrix4().makeTranslation(x, (h0 + h1) / 2 + off, (z0 + z1) / 2));
      B.metal.geometry(rail, M, yellow, 0.5);
      rail.dispose();
    }
    const segs = 6;
    for (let s = 0; s < segs; s++) {
      const za = z0 + (len * s) / segs, zb = z0 + (len * (s + 1)) / segs;
      const hh = Math.max(h0 + (h1 - h0) * (s / segs), h0 + (h1 - h0) * ((s + 1) / segs)) + 1.1;
      world.addBox(x - 0.08, 0, za, x + 0.08, hh, zb);
    }
  }
  function railing(x0, z0, x1, z1, y) {
    // x0..x1 or z0..z1 straight line
    const alongX = Math.abs(x1 - x0) > Math.abs(z1 - z0);
    const len = alongX ? Math.abs(x1 - x0) : Math.abs(z1 - z0);
    const n = Math.max(1, Math.round(len / 2));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const px = x0 + (x1 - x0) * t, pz = z0 + (z1 - z0) * t;
      B.metal.box(px - 0.04, y, pz - 0.04, px + 0.04, y + 1.05, pz + 0.04, yellow, 'b');
    }
    const lx = Math.min(x0, x1), hx = Math.max(x0, x1), lz = Math.min(z0, z1), hz = Math.max(z0, z1);
    const t = 0.04;
    B.metal.box(lx - t, y + 1.0, lz - t, hx + t, y + 1.08, hz + t, yellow, '');
    B.metal.box(lx - t * 0.6, y + 0.5, lz - t * 0.6, hx + t * 0.6, y + 0.56, hz + t * 0.6, yellow, '');
    B.metal.box(lx - t * 0.6, y + 0.02, lz - t * 0.6, hx + t * 0.6, y + 0.12, hz + t * 0.6, steel, '');
    world.addBox(lx - 0.06, y, lz - 0.06, hx + 0.06, y + 1.1, hz + 0.06);
  }
  railing(-26, -14, -26, -1.5, 3.0);
  railing(-26, 1.5, -26, 14, 3.0);
  railing(-30, -14, -26, -14, 3.0);
  railing(-26, -1.5, -6.2, -1.5, 3.0);
  railing(-26, 1.5, -6.2, 1.5, 3.0);
  railing(-27, 14, -26, 14, 3.0);
  // catwalk supports
  for (const z of [-12, -6, 6, 12]) solid('metal', -26.35, 0, z - 0.15, -26.05, 2.75, z + 0.15, C(0x5d636b));
  solid('concrete', -16.4, 0, -1.2, -15.6, 2.75, -0.4, platC, { cover: true });
  solid('concrete', -16.4, 0, 0.4, -15.6, 2.75, 1.2, platC, { cover: true });
  B.metal.box(-16.6, 2.5, -1.5, -15.4, 2.75, 1.5, C(0x5d636b), '');
  // catwalk access ramp (south end, along the west wall)
  world.addRamp(-29.8, -27, 14, 23, 'z', 3.0, 0);
  B.metal.quad(-29.8, 0, 23, 2.8, 0, 0, 0, 3.0, -9, steel);
  B.metal.tri(-27, 0, 23, -27, 0, 14, -27, 3, 14, C(0x5d636b));
  slopedRailing(-27, 14, 23, 3.0, 0);
  // wall lamps above the catwalk (the west wall faces away from the moon)
  for (const z of [-10, 0, 10]) {
    B.metal.box(-30, 5.0, z - 0.3, -29.55, 5.35, z + 0.3, C(0x3a3e44), '');
    glowBox(-29.6, 4.97, z - 0.24, -29.3, 5.02, z + 0.24, HDR(7, 5, 3));
    lamp(-29.0, 4.8, z, C(0xffd2a0), 6, 12, { dir: [0.45, -0.89, 0], cosInner: 0.5, cosOuter: 0.0, k: 0.12 });
    cone(-29.1, 4.95, z, 0.2, 2.2, 3.0, HDR(0.9, 0.65, 0.4), 0.6);
  }
  // underside of catwalk: amber strip lights
  glowBox(-26.4, 2.68, -13, -26.3, 2.74, 13, HDR(5, 2.4, 0.6));
  for (const z of [-10, -4, 4, 10]) lamp(-26.8, 2.5, z, C(0xffa040), 2.4, 6.5, { k: 0.35 });

  // ---------- containers ----------
  const CONT = [
    // [minX, minZ, alongX, stacked, color, color2]
    [18, -22, true, 2, 0x9c3b2a, 0x2d4f8a],
    [18, -16.6, true, 1, 0x2f6f73],
    [11.5, -25.5, false, 1, 0xc29a2e],
    [23.6, -6.2, true, 2, 0x4b6b3a, 0xc9cdd0],
    [15.5, 3.2, true, 1, 0x2d4f8a],
    [25.2, 8, false, 1, 0xc4622d],
    [13.5, 18.2, true, 2, 0xc9cdd0, 0x9c3b2a],
    [-22.4, -27.4, false, 1, 0xc29a2e],
    [-20.5, 18.4, true, 1, 0x9c3b2a],
    [-12.5, -27.5, true, 1, 0x2f6f73],
  ];
  const CL = 6.06, CW = 2.44, CH = 2.59;
  for (const [x, z, alongX, stack, col, col2] of CONT) {
    for (let s = 0; s < stack; s++) {
      const sx = alongX ? CL : CW, sz = alongX ? CW : CL;
      const y0 = s * CH;
      const color = C(s === 1 && col2 ? col2 : col);
      if (photo('container')) { const l = color.r * 0.2126 + color.g * 0.7152 + color.b * 0.0722; color.lerp(new THREE.Color(l, l, l), 0.3); } // weathered paint
      solid('container', x, y0, z, x + sx, y0 + CH, z + sz, color, { cover: s === 0 });
      // corner posts & rails (darker steel)
      const dk = C(0x4a4c50);
      for (const [px, pz] of [[x, z], [x + sx - 0.16, z], [x, z + sz - 0.16], [x + sx - 0.16, z + sz - 0.16]]) {
        B.metal.box(px - 0.02, y0, pz - 0.02, px + 0.18, y0 + CH, pz + 0.18, dk, 'b');
      }
      // door locking bars on one end
      if (alongX) {
        for (let k = 0; k < 4; k++) B.metal.box(x + sx - 0.02, y0 + 0.2, z + 0.4 + k * 0.5, x + sx + 0.05, y0 + CH - 0.2, z + 0.46 + k * 0.5, C(0x77797d), '');
      } else {
        for (let k = 0; k < 4; k++) B.metal.box(x + 0.4 + k * 0.5, y0 + 0.2, z + sz - 0.02, x + 0.46 + k * 0.5, y0 + CH - 0.2, z + sz + 0.05, C(0x77797d), '');
      }
    }
    if (stack === 2) {
      const sx = alongX ? CL : CW, sz = alongX ? CW : CL;
      const bx = x + sx / 2, bz = z + sz / 2, by = 2 * CH;
      B.metal.box(bx - 0.12, by, bz - 0.12, bx + 0.12, by + 0.2, bz + 0.12, C(0x333333), 'b');
      glowBox(bx - 0.09, by + 0.2, bz - 0.09, bx + 0.09, by + 0.38, bz + 0.09, HDR(8, 0.5, 0.3));
      lamp(bx, by + 0.6, bz, C(0xff3020), 2.0, 7, { k: 0.3 });
      blinkers.push({ x: bx, y: by + 0.29, z: bz, phase: x * 0.37 });
    }
  }

  // ---------- jersey barriers ----------
  const barrierShape = new THREE.Shape();
  barrierShape.moveTo(-0.3, 0); barrierShape.lineTo(0.3, 0); barrierShape.lineTo(0.3, 0.28);
  barrierShape.lineTo(0.12, 1.05); barrierShape.lineTo(-0.12, 1.05); barrierShape.lineTo(-0.3, 0.28); barrierShape.lineTo(-0.3, 0);
  const barrierGeo = new THREE.ExtrudeGeometry(barrierShape, { depth: 3.0, bevelEnabled: false, steps: 3 });
  function barrier(cx, cz, alongX, color = C(0xd9d4ca)) {
    // shape in XY (x = cross-section, y = up), extruded along +Z. Center at (cx, cz).
    if (alongX) M.makeRotationY(Math.PI / 2).premultiply(new THREE.Matrix4().makeTranslation(cx - 1.5, 0, cz));
    else M.makeTranslation(cx, 0, cz - 1.5);
    B.concrete.geometry(barrierGeo, M, color, 1 / 3);
    const hx = alongX ? 1.5 : 0.3, hz = alongX ? 0.3 : 1.5;
    const b = world.addBox(cx - hx, 0, cz - hz, cx + hx, 1.05, cz + hz);
    coverSources.push(b);
    // reflective stripe
    const sc = C(0xe8b020);
    if (alongX) {
      B.paint.quad(cx - 1.2, 0.55, cz + 0.247, 2.4, 0, 0, 0, 0.14, -0.033, sc);
      B.paint.quad(cx + 1.2, 0.55, cz - 0.247, -2.4, 0, 0, 0, 0.14, 0.033, sc);
    } else {
      B.paint.quad(cx + 0.247, 0.55, cz + 1.2, 0, 0, -2.4, -0.033, 0.14, 0, sc);
      B.paint.quad(cx - 0.247, 0.55, cz - 1.2, 0, 0, 2.4, 0.033, 0.14, 0, sc);
    }
  }
  const BAR = [
    [-12, -10, true], [-14, 6.5, false], [10, 10.5, true], [8.5, -12, false], [-8, 18, true],
    [5.5, 21, true], [21, -10.5, false], [-20, -7, false], [14, 26, true], [-3, -21, true],
    [3, -18.5, true], [-10, 25.5, true], [21.5, 23, false], [-6, 10.5, false], [12, -4, false],
    [-21, 9, true],
  ];
  for (const [x, z, ax] of BAR) barrier(x, z, ax);

  // ---------- crates ----------
  function crate(x, y, z, s, color) {
    const b = solid('crate', x - s / 2, y, z - s / 2, x + s / 2, y + s, z + s / 2, color, { mode: 'face', skip: y < 0.01 ? 'b' : 'b', cover: y < 0.01 });
    return b;
  }
  const crateCols = [C(0x5d6b47), C(0x3e5f66), C(0x8a8a84), C(0x6e5a3a)];
  const CRATES = [
    [-10, -18, 1.2], [-8.8, -18.2, 1.2], [-9.4, -17.4, 0.9],
    [9.8, -2.2, 1.2], [-18, 12, 1.2], [-16.8, 12.3, 0.9],
    [19, 12.5, 1.2], [4, 26.5, 1.2], [5.2, 26.4, 1.2], [24.5, 25, 1.2],
    [-25.5, 26.5, 1.2], [-24.3, 26.8, 0.9], [-23.5, -9.5, 1.2], [-23.5, 7.5, 1.2],
    [24, -14, 1.2], [26.5, 18.5, 1.2], [-4.5, -26.8, 1.2], [6, -27, 0.9],
    [16, -8, 1.2], [-13, 21, 0.9],
  ];
  CRATES.forEach(([x, z, s], i) => {
    crate(x, 0, z, s, crateCols[i % crateCols.length]);
  });
  // stacked
  crate(-9.4, 1.2, -18.1, 0.9, crateCols[2]);
  crate(19, 1.2, 12.5, 0.9, crateCols[1]);
  crate(-25.5, 1.2, 26.5, 1.2, crateCols[0]);

  // ---------- sodium lamp poles ----------
  function pole(x, z, ax, az) {
    const h = 7.6;
    B.concrete.box(x - 0.35, 0, z - 0.35, x + 0.35, 0.3, z + 0.35, platC, 'b');
    solid('metal', x - 0.13, 0.3, z - 0.13, x + 0.13, h + 0.2, z + 0.13, C(0x5f646b));
    world.addBox(x - 0.36, 0, z - 0.36, x + 0.36, 0.3, z + 0.36);
    const hx = x + ax * 1.4, hz = z + az * 1.4;
    B.metal.box(Math.min(x, hx) - 0.06, h, Math.min(z, hz) - 0.06, Math.max(x, hx) + 0.06, h + 0.12, Math.max(z, hz) + 0.06, C(0x5f646b), '');
    B.metal.box(hx - 0.38, h - 0.1, hz - 0.22, hx + 0.38, h + 0.16, hz + 0.22, C(0x2f3236), '');
    glowBox(hx - 0.3, h - 0.14, hz - 0.16, hx + 0.3, h - 0.09, hz + 0.16, HDR(9, 4.6, 1.4));
    lamp(hx, h - 0.35, hz, C(0xff8a38), 11, 17, { dir: [0, -1, 0], cosInner: 0.6, cosOuter: 0.05, k: 0.08 });
    cone(hx, h - 0.12, hz, 0.28, 3.6, 0.0, HDR(1.0, 0.5, 0.18), 1);
  }
  pole(-14, -14, 1, 0); pole(14, -12.5, -1, 0); pole(-14, 14, 1, 0); pole(11.5, 14, -1, 0);
  pole(-20, -6.5, 0, 1); pole(22, 1.5, 0, -1); pole(0, -26.5, 0, 1); pole(0, 26.5, 0, -1);

  // ---------- floor paint ----------
  const py = 0.01;
  const yel = C(0xe8b020), wht = C(0xd8d8d0);
  function line(x0, z0, x1, z1, w, col) {
    if (Math.abs(x1 - x0) > Math.abs(z1 - z0)) B.paint.quad(Math.min(x0, x1), py, z0 + w / 2, Math.abs(x1 - x0), 0, 0, 0, 0, -w, col);
    else B.paint.quad(x0 - w / 2, py, Math.max(z0, z1), w, 0, 0, 0, 0, -Math.abs(z1 - z0), col);
  }
  // platform safety outline (with gaps for ramps)
  line(-7, -7, -1.9, -7, 0.14, yel); line(1.9, -7, 7, -7, 0.14, yel);
  line(-7, 7, -1.9, 7, 0.14, yel); line(1.9, 7, 7, 7, 0.14, yel);
  line(-7, -7, -7, 7, 0.14, yel); line(7, -7, 7, 7, 0.14, yel);
  // container yard lanes (dashed)
  for (let x = 10; x < 29; x += 2.2) line(x, -1, x + 1.2, -1, 0.12, wht);
  for (let x = 10; x < 29; x += 2.2) line(x, 16, x + 1.2, 16, 0.12, wht);
  for (let z = -27; z < 28; z += 2.2) line(-11, z, -11, z + 1.2, 0.12, wht);
  // drone drop pads
  const SPAWNS = [[-24, -23], [26.5, -26], [26.5, 2.5], [-23.5, 24], [25, 22], [-4, -25], [-17, -2], [8, 24]];
  for (const [x, z] of SPAWNS) {
    const s = 1.6;
    line(x - s, z - s, x + s, z - s, 0.12, yel); line(x - s, z + s, x + s, z + s, 0.12, yel);
    line(x - s, z - s, x - s, z + s, 0.12, yel); line(x + s, z - s, x + s, z + s, 0.12, yel);
  }

  // ---------- distant industrial silhouettes ----------
  const farC = C(0x0e1120);
  const add = (geo, x, y, z, s = 1) => { M.makeTranslation(x, y, z); if (s !== 1) M.scale(new THREE.Vector3(s, s, s)); B.far.geometry(geo, M, farC); };
  const tank = new THREE.CylinderGeometry(7, 7, 14, 20);
  add(tank, -58, 7, -48); add(tank, -42, 7, -64); add(tank, 62, 7, -40);
  const chim = new THREE.CylinderGeometry(1.4, 2.2, 42, 10);
  add(chim, -28, 21, -78); add(chim, 34, 21, -82); add(chim, 70, 21, 30);
  glowBox(-28.3, 41.5, -78.3, -27.7, 42.2, -77.7, HDR(6, 0.3, 0.2));
  glowBox(33.7, 41.5, -82.3, 34.3, 42.2, -81.7, HDR(6, 0.3, 0.2));
  glowBox(69.7, 41.5, 29.7, 70.3, 42.2, 30.3, HDR(6, 0.3, 0.2));
  const bld = new THREE.BoxGeometry(1, 1, 1);
  const BLD = [[-70, 10, 24, 20, 30], [-60, -20, 18, 12, 14], [70, -10, 20, 16, 40], [60, 50, 30, 10, 20], [-50, 60, 40, 14, 18],
    [0, 75, 60, 18, 16], [10, -85, 40, 24, 14], [-80, -70, 24, 30, 24], [85, -70, 20, 22, 30], [-20, -60, 20, 9, 12]];
  for (const [x, z, w, h, d] of BLD) {
    M.compose(new THREE.Vector3(x, h / 2, z), new THREE.Quaternion(), new THREE.Vector3(w, h, d));
    B.far.geometry(bld, M, farC);
  }
  // gantry crane silhouette (north-east)
  for (const [x, z] of [[46, -30], [46, -14]]) { M.compose(new THREE.Vector3(x, 12, z), new THREE.Quaternion(), new THREE.Vector3(1.4, 24, 1.4)); B.far.geometry(bld, M, farC); }
  M.compose(new THREE.Vector3(40, 24, -22), new THREE.Quaternion(), new THREE.Vector3(26, 2, 2)); B.far.geometry(bld, M, farC);
  M.compose(new THREE.Vector3(46, 24.5, -22), new THREE.Quaternion(), new THREE.Vector3(2, 3, 18)); B.far.geometry(bld, M, farC);
  glowBox(27.6, 24.6, -22.3, 28.2, 25.2, -21.7, HDR(6, 0.3, 0.2));
  tank.dispose(); chim.dispose(); bld.dispose();

  // ======================================================================
  // materials + meshes
  // ======================================================================
  const group = new THREE.Group();
  group.name = 'arena';
  const bakeT0 = performance.now();
  // lightmap atlas (UV2) for every static surface; the baked image is used only if
  // it was made from exactly this geometry, otherwise the per-vertex bake is used
  const lmLayout = layoutLightmap([B.ground, B.concrete, B.container, B.metal, B.crate, B.paint]);
  const lmInfo = T.lightmapInfo;
  const lmOK = !!(T.lightmap && lmInfo && lmInfo.hash === lmLayout.hash);
  if (T.lightmap && !lmOK) console.info('[lightmap] geometry changed since the bake (hash', lmInfo && lmInfo.hash, '!=', lmLayout.hash, ') - using the vertex bake');
  const makeStatic = (builder, params, opts = {}) => {
    const geo = builder.build();
    let mat;
    if (lmOK) {
      mat = useLightmap(new THREE.MeshStandardMaterial({ vertexColors: true, ...params }), T.lightmap, lmInfo.scale, lmInfo.specRef);
    } else {
      bakeGeometry(geo, world, lamps, SUN_DIR, opts);
      mat = useBaked(new THREE.MeshStandardMaterial({ vertexColors: true, ...params }));
    }
    const mesh = new THREE.Mesh(geo, mat);
    mesh.matrixAutoUpdate = false;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  const meshes = {};
  // photographic sets carry texture AO in the ARM map's red channel
  const pbr = (k, p) => (photo(k) ? Object.assign(p, { aoMap: T[k + 'Orm'], aoMapIntensity: 1 }) : p);
  meshes.ground = makeStatic(B.ground, pbr('ground', { map: T.groundMap, normalMap: T.groundNormal, roughnessMap: T.groundOrm, metalnessMap: T.groundOrm, roughness: 1, metalness: 1, normalScale: new THREE.Vector2(0.8, 0.8), envMapIntensity: 0.9 }));
  meshes.concrete = makeStatic(B.concrete, pbr('concrete', { map: T.concreteMap, normalMap: T.concreteNormal, roughnessMap: T.concreteOrm, roughness: 1, metalness: 0, envMapIntensity: 0.5 }));
  meshes.container = makeStatic(B.container, pbr('container', { map: T.containerMap, normalMap: T.containerNormal, roughnessMap: T.containerOrm, metalnessMap: T.containerOrm, roughness: 1, metalness: 1, envMapIntensity: 0.8 }));
  // painted structural steel: mostly paint (dielectric) with worn bare-metal patches
  meshes.metal = makeStatic(B.metal, pbr('metal', { map: T.metalMap, normalMap: T.metalNormal, roughnessMap: T.metalOrm, metalnessMap: T.metalOrm, roughness: 1, metalness: photo('metal') ? 0.35 : 1, envMapIntensity: 1.0 }));
  meshes.crate = makeStatic(B.crate, pbr('crate', { map: T.crateMap, normalMap: T.crateNormal, roughnessMap: T.crateOrm, metalnessMap: T.crateOrm, roughness: 1, metalness: 1, envMapIntensity: 0.7 }));
  meshes.paint = makeStatic(B.paint, { map: T.paint, transparent: true, depthWrite: false, roughness: 0.7, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }, { ao: 1 });
  meshes.paint.renderOrder = 1;
  const bakeMs = performance.now() - bakeT0;

  const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false });
  const glow = new THREE.Mesh(B.glow.build(), glowMat);
  glow.matrixAutoUpdate = false;
  group.add(glow);

  const farMat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: true });
  const far = new THREE.Mesh(B.far.build(), farMat);
  far.matrixAutoUpdate = false;
  group.add(far);

  const coneMat = new THREE.ShaderMaterial({
    uniforms: { uStrength: { value: 0.55 } },
    vertexShader: /* glsl */`
      attribute vec3 color;
      varying vec2 vUv; varying vec3 vColor; varying vec3 vN; varying vec3 vView;
      void main() {
        vUv = uv; vColor = color;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vView = mv.xyz; vN = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      uniform float uStrength;
      varying vec2 vUv; varying vec3 vColor; varying vec3 vN; varying vec3 vView;
      void main() {
        float edge = abs(dot(normalize(vN), normalize(-vView)));
        edge = edge * edge;
        float h = pow(vUv.y, 1.8);
        float nearFade = smoothstep(0.8, 5.0, -vView.z);
        gl_FragColor = vec4(vColor * edge * h * nearFade * uStrength, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  const coneMesh = new THREE.Mesh(cones.build(), coneMat);
  coneMesh.matrixAutoUpdate = false;
  coneMesh.renderOrder = 2;
  group.add(coneMesh);

  // blinking beacons: tiny sprites driven in update()
  const blinkGeo = new THREE.SphereGeometry(0.16, 8, 6);
  const blinkMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(10, 0.6, 0.4), fog: false });
  const blinkMesh = new THREE.InstancedMesh(blinkGeo, blinkMat, blinkers.length);
  blinkers.forEach((b, i) => { M.makeTranslation(b.x, b.y, b.z); blinkMesh.setMatrixAt(i, M); });
  blinkMesh.instanceMatrix.needsUpdate = true;
  group.add(blinkMesh);

  // ---------- sky dome ----------
  const sky = makeSky(T.sky, T.skyInfo);
  group.add(sky);

  // ---------- navigation + cover + spawns ----------
  const nav = buildNav(world);
  const covers = buildCovers(world, coverSources, nav);
  const spawns = SPAWNS.map(([x, z]) => ({ x, z, y: 0, node: nav.nearest(x, 0, z) }));

  let blinkT = 0;
  const _s = new THREE.Vector3();
  const _q = new THREE.Quaternion();
  const _p = new THREE.Vector3();
  function update(dt) {
    blinkT += dt;
    for (let i = 0; i < blinkers.length; i++) {
      const b = blinkers[i];
      const on = ((blinkT * 0.9 + b.phase) % 1.6) < 0.35;
      _p.set(b.x, b.y, b.z);
      const s = on ? 1 : 0.001;
      _s.set(s, s, s);
      M.compose(_p, _q, _s);
      blinkMesh.setMatrixAt(i, M);
    }
    blinkMesh.instanceMatrix.needsUpdate = true;
  }

  const stats = {
    bakeMs: Math.round(bakeMs),
    vertices: Object.values(meshes).reduce((a, m) => a + m.geometry.attributes.position.count, 0),
    boxes: world.boxes.length, lamps: lamps.length, navNodes: nav.nodes.length, covers: covers.length,
  };
  return { group, world, lamps, nav, covers, spawns, update, meshes, sky, coneMat, coneMesh, stats, lmLayout, lightmapped: lmOK, glowMesh: glow, farMesh: far };
}

// ---------------------------------------------------------------------------
// Photographic dusk sky (equirect, upper hemisphere + a strip below the horizon).
// SKY_PHOTO.scale sets the exposure of the HDRI relative to the scene lights.
export const SKY_PHOTO = { scale: 0.06 };
function makePhotoSky(tex, info) {
  // rotate so the brightest part of the horizon sits where the old glow was
  const glowU = Math.atan2(SKY.glowDir.z, SKY.glowDir.x) / (Math.PI * 2) + 0.5;
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      tSky: { value: tex }, uScale: { value: info.range * SKY_PHOTO.scale }, uRot: { value: info.glow_u - glowU },
      uBelow: { value: (info.below_deg * Math.PI) / 180 },
    },
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vDir = position;
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D tSky; uniform float uScale, uRot, uBelow;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float u = atan(d.z, d.x) * 0.15915494 + 0.5 + uRot;
        float el = asin(clamp(d.y, -1.0, 1.0));
        float v = clamp((1.5707963 - el) / (1.5707963 + uBelow), 0.0, 1.0);
        vec3 col = texture2D(tSky, vec2(u, 1.0 - v)).rgb * uScale;
        col *= mix(1.0, 0.5, smoothstep(0.0, -0.2, d.y));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide, depthWrite: false, fog: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(400, 48, 24), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  // fog takes the colour of the sky just above the horizon
  mesh.userData.fog = new THREE.Color(info.horizon_rgb[0], info.horizon_rgb[1], info.horizon_rgb[2]).multiplyScalar(SKY_PHOTO.scale * 0.85);
  return mesh;
}

function makeSky(tex, info) {
  if (tex && info) return makePhotoSky(tex, info);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTop: { value: SKY.top }, uMid: { value: SKY.mid }, uHorizon: { value: SKY.horizon },
      uGlow: { value: SKY.glow }, uGlowDir: { value: SKY.glowDir },
    },
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vDir = position;
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uTop, uMid, uHorizon, uGlow, uGlowDir;
      varying vec3 vDir;
      float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.22, h));
        col = mix(col, uTop, smoothstep(0.18, 0.85, h));
        float g = max(dot(normalize(vec3(d.x, 0.0, d.z)), normalize(vec3(uGlowDir.x, 0.0, uGlowDir.z))), 0.0);
        float band = exp(-max(h, 0.0) * 9.0);
        col += uGlow * pow(g, 5.0) * band * 0.9;
        col += uGlow * 0.12 * band;
        // stars
        vec3 sp = d * 220.0;
        vec3 cell = floor(sp);
        float s = hash(cell);
        vec3 f = fract(sp) - 0.5;
        float star = step(0.985, s) * smoothstep(0.25, 0.0, length(f)) * smoothstep(0.12, 0.5, h);
        col += vec3(0.9, 0.95, 1.0) * star * (0.6 + 0.8 * hash(cell + 3.1));
        col = mix(col, uHorizon * 0.55, smoothstep(0.0, -0.15, h));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide, depthWrite: false, fog: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(400, 32, 16), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return mesh;
}

// ---------------------------------------------------------------------------
// Navigation graph: hand-shaped node sets per walkable surface + automatic edges.
function buildNav(world) {
  const nodes = [];
  const addNode = (x, y, z, kind) => { nodes.push({ x, y, z, kind, edges: [], i: nodes.length }); };
  const blocked = (x, y, z, r) => {
    const n = world.query(x - r, z - r, x + r, z + r);
    for (let i = 0; i < n; i++) {
      const b = world.q[i];
      if (b.maxY <= y + 0.35 || b.minY >= y + 2.2) continue;
      if (x + r > b.minX && x - r < b.maxX && z + r > b.minZ && z - r < b.maxZ) return true;
    }
    return false;
  };
  const onRamp = (x, z, m) => world.ramps.some((r) => x > r.minX - m && x < r.maxX + m && z > r.minZ - m && z < r.maxZ + m);
  // ground grid
  for (let gz = -27; gz <= 27; gz += 3) {
    for (let gx = -27; gx <= 27; gx += 3) {
      if (onRamp(gx, gz, 0.9)) continue;
      if (blocked(gx, 0, gz, 0.75)) {
        // try a small jitter to keep connectivity around obstacles
        let ok = false;
        for (const [ox, oz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          if (!onRamp(gx + ox, gz + oz, 0.9) && !blocked(gx + ox, 0, gz + oz, 0.75)) { addNode(gx + ox, 0, gz + oz, 'ground'); ok = true; break; }
        }
        if (!ok) continue;
      } else addNode(gx, 0, gz, 'ground');
    }
  }
  // ramps
  for (const r of world.ramps) {
    const cx = (r.minX + r.maxX) / 2;
    for (let z = r.minZ + 0.75; z < r.maxZ; z += 1.5) addNode(cx, world.rampHeight(r, cx, z), z, 'ramp');
  }
  // platform top
  for (let z = -4.5; z <= 4.5; z += 2.25) for (let x = -4.5; x <= 4.5; x += 2.25) if (!blocked(x, 3, z, 0.6)) addNode(x, 3, z, 'platform');
  // bridge + catwalk
  for (let x = -25; x <= -7; x += 3) addNode(x, 3, 0, 'bridge');
  for (let z = -12; z <= 12; z += 3) addNode(-28, 3, z, 'catwalk');

  // edges
  for (let a = 0; a < nodes.length; a++) {
    for (let b = a + 1; b < nodes.length; b++) {
      const A = nodes[a], Bn = nodes[b];
      const dx = Bn.x - A.x, dz = Bn.z - A.z, dy = Bn.y - A.y;
      const d = Math.hypot(dx, dz);
      if (d > 4.4 || d < 0.1) continue;
      if (Math.abs(dy) > 0.9) continue;
      if (!edgeClear(world, A, Bn)) continue;
      A.edges.push(b); Bn.edges.push(a);
    }
  }
  // drop the isolated nodes' usefulness by flagging the main component
  const comp = new Int32Array(nodes.length).fill(-1);
  let best = 0, bestSize = 0;
  for (let s = 0, c = 0; s < nodes.length; s++) {
    if (comp[s] >= 0) continue;
    const stack = [s]; comp[s] = c; let size = 0;
    while (stack.length) { const u = stack.pop(); size++; for (const v of nodes[u].edges) if (comp[v] < 0) { comp[v] = c; stack.push(v); } }
    if (size > bestSize) { bestSize = size; best = c; }
    c++;
  }
  nodes.forEach((n, i) => { n.ok = comp[i] === best; });

  function nearest(x, y, z, needLos = false) {
    let bi = -1, bd = Infinity;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (!n.ok) continue;
      const dy = (n.y - y) * 3;
      const d = (n.x - x) ** 2 + (n.z - z) ** 2 + dy * dy;
      if (d < bd) {
        if (needLos && world.segmentBlocked(x, y + 0.9, z, n.x, n.y + 0.9, n.z)) continue;
        bd = d; bi = i;
      }
    }
    return bi;
  }
  return { nodes, nearest };
}

function edgeClear(world, A, B) {
  const h = 0.9;
  const dx = B.x - A.x, dz = B.z - A.z;
  const len = Math.hypot(dx, dz);
  const px = -dz / len * 0.45, pz = dx / len * 0.45;
  for (const s of [-1, 0, 1]) {
    if (world.segmentBlocked(A.x + px * s, A.y + h, A.z + pz * s, B.x + px * s, B.y + h, B.z + pz * s)) return false;
  }
  // continuous support along the edge
  for (let t = 0.25; t < 1; t += 0.25) {
    const x = A.x + dx * t, z = A.z + dz * t, y = A.y + (B.y - A.y) * t;
    const g = world.heightAt(x, z, y + 0.5);
    if (Math.abs(g - y) > 0.45) return false;
  }
  return true;
}

// Cover points around low/high obstacles.
function buildCovers(world, sources, nav) {
  const covers = [];
  for (const b of sources) {
    const top = b.maxY, base = b.minY;
    const groundY = world.heightAt((b.minX + b.maxX) / 2, (b.minZ + b.maxZ) / 2, base + 0.01);
    const h = top - groundY;
    if (h < 0.85) continue;
    const pts = [];
    const sx = b.maxX - b.minX, sz = b.maxZ - b.minZ;
    const off = 0.95;
    const nx = Math.max(1, Math.round(sx / 2.5)), nz = Math.max(1, Math.round(sz / 2.5));
    for (let i = 0; i < nx; i++) {
      const x = b.minX + sx * (i + 0.5) / nx;
      pts.push([x, b.minZ - off, 0, -1], [x, b.maxZ + off, 0, 1]);
    }
    for (let i = 0; i < nz; i++) {
      const z = b.minZ + sz * (i + 0.5) / nz;
      pts.push([b.minX - off, z, -1, 0], [b.maxX + off, z, 1, 0]);
    }
    for (const [x, z, nX, nZ] of pts) {
      if (Math.abs(x) > 29 || Math.abs(z) > 29) continue;
      const y = world.heightAt(x, z, groundY + 0.4);
      if (Math.abs(y - groundY) > 0.3) continue;
      // clearance check
      const n = world.query(x - 0.6, z - 0.6, x + 0.6, z + 0.6);
      let ok = true;
      for (let i = 0; i < n; i++) {
        const o = world.q[i];
        if (o.maxY <= y + 0.3 || o.minY >= y + 2) continue;
        if (x + 0.6 > o.minX && x - 0.6 < o.maxX && z + 0.6 > o.minZ && z - 0.6 < o.maxZ) { ok = false; break; }
      }
      if (!ok) continue;
      const node = nav.nearest(x, y, z, true);
      if (node < 0) continue;
      covers.push({ x, y, z, nx: nX, nz: nZ, low: h < 1.6, height: h, node, taken: -1 });
    }
  }
  return covers;
}
