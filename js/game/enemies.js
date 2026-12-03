// Hover-drone bots: procedural models, A* navigation over the arena graph,
// a compact FSM (spawn -> engage <-> cover/peek -> search/patrol), telegraphed
// bursts, plasma projectiles (heavy), hit reactions and death explosions.
import * as THREE from 'three';
import { ENEMY_TYPES } from '../config.js';
import { rng } from '../core/rng.js';
import { GeoBuilder } from '../world/builder.js';

const C = (h) => new THREE.Color(h);
const M4 = new THREE.Matrix4(), Qt = new THREE.Quaternion(), Eu = new THREE.Euler(), V3 = new THREE.Vector3(), Sc = new THREE.Vector3();
const _v = new THREE.Vector3(), _w = new THREE.Vector3();
const _hit = { t: 0, nx: 0, ny: 0, nz: 0, box: null };

function part(b, geo, x, y, z, rx, ry, rz, color, sx = 1, sy = 1, sz = 1) {
  Eu.set(rx, ry, rz); Qt.setFromEuler(Eu); V3.set(x, y, z); Sc.set(sx, sy, sz);
  M4.compose(V3, Qt, Sc);
  b.geometry(geo, M4, color);
}
const facet = (g) => { const n = g.index ? g.toNonIndexed() : g; n.computeVertexNormals(); return n; };
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (r, l, s = 10) => new THREE.CylinderGeometry(r, r, l, s);
const cylZ = (r, l, s = 10) => new THREE.CylinderGeometry(r, r, l, s).rotateX(Math.PI / 2);

const DARKM = C(0x24272c), MID = C(0x4b5058), BLACK = C(0x121316);

function buildModel(type) {
  const def = ENEMY_TYPES[type];
  const paint = C(def.color);
  const b = new GeoBuilder(1, 10), e = new GeoBuilder(1, 10);
  let eye, muzzle, thr;
  if (type === 'trooper') {
    part(b, facet(new THREE.IcosahedronGeometry(0.42, 1)), 0, 0, 0, 0, 0, 0, paint);
    part(b, cyl(0.47, 0.14, 14), 0, -0.02, 0, 0, 0, 0, DARKM);
    part(b, box(0.28, 0.21, 0.16), 0, 0.06, -0.37, 0, 0, 0, BLACK);
    part(b, box(0.13, 0.13, 0.38), 0.47, -0.08, -0.08, 0, 0, 0, DARKM);
    part(b, box(0.13, 0.13, 0.38), -0.47, -0.08, -0.08, 0, 0, 0, DARKM);
    part(b, cylZ(0.028, 0.22), 0.47, -0.08, -0.36, 0, 0, 0, MID);
    part(b, cylZ(0.028, 0.22), -0.47, -0.08, -0.36, 0, 0, 0, MID);
    part(b, cyl(0.012, 0.32), 0.13, 0.5, 0.12, 0.2, 0, 0, MID);
    part(b, box(0.04, 0.22, 0.32), 0, 0.36, 0.18, -0.3, 0, 0, paint);
    part(b, cyl(0.2, 0.12, 12).translate(0, 0, 0), 0, -0.43, 0, 0, 0, 0, DARKM);
    part(b, box(0.5, 0.05, 0.05), 0, 0.12, -0.42, 0, 0, 0, C(0xd8b040));       // hazard brow
    part(e, cylZ(0.075, 0.03, 14), 0, 0.06, -0.455, 0, 0, 0, C(0xffffff));
    eye = new THREE.Vector3(0, 0.06, -0.45); muzzle = new THREE.Vector3(0.47, -0.08, -0.48); thr = [[0, -0.5, 0, 0.17]];
  } else if (type === 'scout') {
    part(b, facet(new THREE.IcosahedronGeometry(0.3, 0)), 0, 0, 0, 0, 0, 0, paint, 1, 0.72, 1.45);
    part(b, box(0.55, 0.035, 0.24), 0.36, 0.02, 0.06, 0, 0.25, -0.15, DARKM);
    part(b, box(0.55, 0.035, 0.24), -0.36, 0.02, 0.06, 0, -0.25, 0.15, DARKM);
    part(b, box(0.1, 0.04, 0.2), 0.62, -0.02, 0.0, 0, 0.25, -0.15, paint);
    part(b, box(0.1, 0.04, 0.2), -0.62, -0.02, 0.0, 0, -0.25, 0.15, paint);
    part(b, cylZ(0.022, 0.3), 0.09, -0.15, -0.26, 0, 0, 0, MID);
    part(b, cylZ(0.022, 0.3), -0.09, -0.15, -0.26, 0, 0, 0, MID);
    part(b, box(0.05, 0.2, 0.22), 0, 0.2, 0.3, -0.4, 0, 0, BLACK);
    part(b, box(0.26, 0.08, 0.1), 0, 0.04, -0.38, 0, 0, 0, BLACK);
    part(e, box(0.2, 0.04, 0.03), 0, 0.045, -0.435, 0, 0, 0, C(0xffffff));
    eye = new THREE.Vector3(0, 0.045, -0.43); muzzle = new THREE.Vector3(0.09, -0.15, -0.44); thr = [[0, -0.24, 0.1, 0.11]];
  } else {
    part(b, box(1.0, 0.78, 0.95), 0, 0, 0, 0, 0, 0, paint);
    part(b, box(0.8, 0.2, 0.75), 0, 0.46, 0.02, 0, 0, 0, DARKM);
    part(b, box(0.3, 0.55, 0.85), 0.64, 0.06, 0, 0, 0, -0.08, DARKM);
    part(b, box(0.3, 0.55, 0.85), -0.64, 0.06, 0, 0, 0, 0.08, DARKM);
    part(b, box(0.7, 0.22, 0.12), 0, 0.17, -0.5, 0, 0, 0, BLACK);
    part(b, cylZ(0.14, 0.95, 12), 0.72, -0.2, -0.38, 0, 0, 0, BLACK);
    part(b, cylZ(0.19, 0.16, 12), 0.72, -0.2, -0.82, 0, 0, 0, DARKM);
    part(b, cyl(0.17, 0.16, 12), 0.3, -0.47, 0, 0, 0, 0, DARKM);
    part(b, cyl(0.17, 0.16, 12), -0.3, -0.47, 0, 0, 0, 0, DARKM);
    part(b, box(1.02, 0.06, 0.06), 0, -0.3, -0.48, 0, 0, 0, C(0xd8b040));
    part(e, box(0.6, 0.07, 0.04), 0, 0.17, -0.565, 0, 0, 0, C(0xffffff));
    for (let i = 0; i < 3; i++) part(e, cylZ(0.155, 0.03, 12), 0.72, -0.2, -0.5 + i * 0.16, 0, 0, 0, C(0xffffff));
    eye = new THREE.Vector3(0, 0.17, -0.56); muzzle = new THREE.Vector3(0.72, -0.2, -0.92); thr = [[0.3, -0.56, 0, 0.15], [-0.3, -0.56, 0, 0.15]];
  }
  return { body: b.build(), eyeGeo: e.build(), eye, muzzle, thr };
}

// Drones are dynamic, so they miss the baked lamp light the arena gets.
// A fresnel rim (tinted by the eye color) + a cool key keep them readable at night.
function makeDroneMaterial(eye) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.4, roughness: 0.42, emissive: 0xffffff, emissiveIntensity: 0, envMapIntensity: 2.2 });
  const rim = new THREE.Color(eye).lerp(new THREE.Color(0x9fb8ff), 0.55).multiplyScalar(0.9);
  m.userData.rim = { value: rim };
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uRim = m.userData.rim;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRim;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float fres = pow(1.0 - saturate(dot(normalize(vNormal), normalize(vViewPosition))), 2.5);
        totalEmissiveRadiance += uRim * fres * 0.9 + diffuseColor.rgb * 0.22;`);
  };
  m.customProgramCacheKey = () => 'drone-rim-v1';
  return m;
}

const thrMat = new THREE.ShaderMaterial({
  uniforms: { uColor: { value: new THREE.Color(0.22, 0.5, 1.15) } },
  vertexShader: /* glsl */`varying vec2 vUv; varying vec3 vN; varying vec3 vV; void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position,1.0); vV = mv.xyz; vN = normalize(normalMatrix*normal); gl_Position = projectionMatrix*mv; }`,
  fragmentShader: /* glsl */`uniform vec3 uColor; varying vec2 vUv; varying vec3 vN; varying vec3 vV;
    void main(){ float e = abs(dot(normalize(vN), normalize(-vV))); float a = pow(vUv.y, 2.2) * (0.2 + e * e); gl_FragColor = vec4(uColor * a * 1.4, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment> }`,
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
});
const thrGeo = new THREE.CylinderGeometry(1, 0.15, 1, 12, 1, true).translate(0, -0.5, 0);

class Drone {
  constructor(type, model, mgr) {
    this.type = type;
    this.def = ENEMY_TYPES[type];
    this.mgr = mgr;
    this.group = new THREE.Group();
    this.bodyMat = makeDroneMaterial(this.def.eye);
    this.body = new THREE.Mesh(model.body, this.bodyMat);
    this.body.castShadow = true;
    this.inner = new THREE.Group(); // tilts / hit jolts
    this.inner.add(this.body);
    const ec = C(this.def.eye);
    this.eyeColor = ec;
    this.eyeMat = new THREE.MeshBasicMaterial({ color: ec.clone().multiplyScalar(3) });
    this.eyeMesh = new THREE.Mesh(model.eyeGeo, this.eyeMat);
    this.inner.add(this.eyeMesh);
    this.thrusters = model.thr.map(([x, y, z, r]) => {
      const m = new THREE.Mesh(thrGeo, thrMat);
      m.position.set(x, y, z); m.scale.set(r * 0.8, 0.32, r * 0.8);
      this.inner.add(m);
      return m;
    });
    this.group.add(this.inner);
    this.eyeLocal = model.eye; this.muzzleLocal = model.muzzle;
    this.pos = new THREE.Vector3(); this.vel = new THREE.Vector3();
    this.lastKnown = new THREE.Vector3();
    this.moveTarget = new THREE.Vector3();
    this.path = new Int16Array(96); this.pathLen = 0; this.pathI = 0;
    this.active = false;
  }

  reset(x, z, mods) {
    const d = this.def;
    this.maxHp = this.hp = d.hp * mods.hpMul;
    this.mods = mods;
    const gy = this.mgr.world.heightAt(x, z, 20);
    this.groundY = gy;
    this.pos.set(x, gy + 13 + rng.next() * 3, z);
    this.vel.set(0, 0, 0);
    this.yaw = rng.next() * Math.PI * 2;
    this.hoverCur = d.hover;
    this.state = 'spawn'; this.stateT = 0;
    this.alive = true; this.active = true;
    this.canSee = false; this.seeT = 99; this.alerted = true;
    this.perceiveT = rng.next() * 0.2;
    this.cooldown = 0.8 + rng.next() * 0.8; this.telegraphT = 0; this.burstLeft = 0; this.burstT = 0; this.bursts = 0;
    this.dmgSinceCover = 0; this.coverIdx = -1; this.coverT = 0; this.peeks = 0;
    this.strafeDir = rng.sign(); this.strafeT = 1 + rng.next() * 1.5;
    this.pathLen = 0; this.pathI = 0; this.repathT = 0; this.pathGoal = -1;
    this.flashT = 0; this.dyingT = 0; this.smokeT = 0;
    this.jolt = 0; this.joltX = 0; this.joltZ = 0;
    this.bob = rng.next() * 10;
    this.dist = 99;
    this.group.visible = true;
    this.inner.rotation.set(0, 0, 0);
    this.bodyMat.emissiveIntensity = 0;
    this.group.position.copy(this.pos);
  }

  eyeWorld(out) {
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    const e = this.eyeLocal;
    return out.set(this.pos.x + e.x * c + e.z * s, this.pos.y + e.y, this.pos.z - e.x * s + e.z * c);
  }
  muzzleWorld(out) {
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    const e = this.muzzleLocal;
    return out.set(this.pos.x + e.x * c + e.z * s, this.pos.y + e.y, this.pos.z - e.x * s + e.z * c);
  }
}

// ---------------------------------------------------------------------------
class NavSearch {
  constructor(nav) {
    this.nav = nav;
    const n = nav.nodes.length;
    this.g = new Float32Array(n); this.f = new Float32Array(n);
    this.came = new Int16Array(n); this.stamp = new Uint32Array(n); this.closed = new Uint32Array(n);
    this.heap = new Int16Array(n * 4); this.hn = 0; this.s = 0;
  }
  _push(i) {
    const h = this.heap, f = this.f;
    let k = this.hn++; h[k] = i;
    while (k > 0) { const p = (k - 1) >> 1; if (f[h[p]] <= f[h[k]]) break; const t = h[p]; h[p] = h[k]; h[k] = t; k = p; }
  }
  _pop() {
    const h = this.heap, f = this.f;
    const top = h[0]; h[0] = h[--this.hn];
    let k = 0;
    for (;;) {
      const l = k * 2 + 1, r = l + 1; let m = k;
      if (l < this.hn && f[h[l]] < f[h[m]]) m = l;
      if (r < this.hn && f[h[r]] < f[h[m]]) m = r;
      if (m === k) break;
      const t = h[m]; h[m] = h[k]; h[k] = t; k = m;
    }
    return top;
  }
  // writes node indices (start excluded) into out, returns length
  find(start, goal, out) {
    if (start < 0 || goal < 0) return 0;
    const N = this.nav.nodes;
    const s = ++this.s;
    this.hn = 0;
    this.g[start] = 0; this.stamp[start] = s; this.came[start] = -1;
    const gl = N[goal];
    this.f[start] = Math.hypot(N[start].x - gl.x, N[start].z - gl.z);
    this._push(start);
    let iter = 0;
    while (this.hn > 0 && iter++ < 2000) {
      const u = this._pop();
      if (u === goal) break;
      if (this.closed[u] === s) continue;
      this.closed[u] = s;
      const nu = N[u];
      for (const v of nu.edges) {
        if (this.closed[v] === s) continue;
        const nv = N[v];
        const cost = this.g[u] + Math.hypot(nv.x - nu.x, nv.z - nu.z, (nv.y - nu.y) * 1.5);
        if (this.stamp[v] !== s || cost < this.g[v]) {
          this.stamp[v] = s; this.g[v] = cost; this.came[v] = u;
          this.f[v] = cost + Math.hypot(nv.x - gl.x, nv.z - gl.z);
          if (this.hn < this.heap.length) this._push(v);
        }
      }
    }
    if (this.stamp[goal] !== s) return 0;
    let len = 0;
    for (let c = goal; c !== start && c >= 0 && len < 400; c = this.came[c]) len++;
    len = Math.min(len, out.length);
    let k = len - 1;
    for (let c = goal; c !== start && c >= 0 && k >= 0; c = this.came[c]) out[k--] = c;
    return len;
  }
}

// ---------------------------------------------------------------------------
export class Enemies {
  constructor(game) {
    this.g = game;
    this.world = game.world;
    this.nav = game.arena.nav;
    this.covers = game.arena.covers;
    this.search = new NavSearch(this.nav);
    this.root = new THREE.Group();
    game.scene.add(this.root);
    this.models = { scout: buildModel('scout'), trooper: buildModel('trooper'), heavy: buildModel('heavy') };
    this.pool = { scout: [], trooper: [], heavy: [] };
    this.list = [];
    this.alive = 0;
    // pre-warm pools so no allocation happens mid-wave
    for (const [t, n] of [['scout', 5], ['trooper', 6], ['heavy', 3]]) for (let i = 0; i < n; i++) this._make(t);
    // plasma projectiles
    this.projMax = 16;
    this.proj = [];
    for (let i = 0; i < this.projMax; i++) this.proj.push({ active: false, pos: new THREE.Vector3(), vel: new THREE.Vector3(), life: 0, dmg: 0, trailT: 0 });
    this.projMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.22, 12, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 0.6, 2.2) }), this.projMax);
    this.projMesh.frustumCulled = false;
    this._zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < this.projMax; i++) this.projMesh.setMatrixAt(i, this._zero);
    game.scene.add(this.projMesh);
    this._m = new THREE.Matrix4();
    this._eye = new THREE.Vector3(); this._mz = new THREE.Vector3(); this._tp = new THREE.Vector3();
  }

  _make(type) {
    const d = new Drone(type, this.models[type], this);
    d.group.visible = false;
    this.root.add(d.group);
    this.pool[type].push(d);
    this.list.push(d);
    return d;
  }

  spawn(type, x, z, mods) {
    let d = this.pool[type].find((e) => !e.active);
    if (!d) d = this._make(type);
    d.reset(x, z, mods);
    this.alive++;
    this.g.audio.playAt('thruster', x, d.pos.y - 6, z, 0.8, 1, 12);
    return d;
  }

  clear() {
    for (const d of this.list) { d.active = false; d.alive = false; d.group.visible = false; }
    for (const p of this.proj) p.active = false;
    for (let i = 0; i < this.projMax; i++) this.projMesh.setMatrixAt(i, this._zero);
    this.projMesh.instanceMatrix.needsUpdate = true;
    for (const c of this.covers) c.taken = -1;
    this.alive = 0;
  }

  noise(pos, radius) {
    for (const d of this.list) {
      if (!d.active || !d.alive || d.state === 'spawn') continue;
      if (d.pos.distanceToSquared(pos) < radius * radius) {
        d.lastKnown.copy(pos);
        if (!d.alerted) { d.alerted = true; }
        if (d.state === 'patrol' || d.state === 'search') { d.state = 'engage'; d.stateT = 0; }
      }
    }
  }

  // ray vs drone spheres (eye = weak point). Returns true and fills out {enemy,t,head}.
  raycast(ox, oy, oz, dx, dy, dz, maxT, out) {
    let best = maxT, found = false;
    for (const d of this.list) {
      if (!d.active || !d.alive) continue;
      // body
      let t = raySphere(ox, oy, oz, dx, dy, dz, d.pos.x, d.pos.y, d.pos.z, d.def.radius);
      if (t >= 0 && t < best) { best = t; found = true; out.enemy = d; out.head = false; }
      d.eyeWorld(_w);
      t = raySphere(ox, oy, oz, dx, dy, dz, _w.x, _w.y, _w.z, d.def.headRadius);
      if (t >= 0 && t <= best + 0.05) { best = Math.min(best, t); found = true; out.enemy = d; out.head = true; }
    }
    if (found) out.t = best;
    return found;
  }

  damage(d, amount, dir, head, hx, hy, hz) {
    if (!d.alive) return false;
    const g = this.g;
    d.hp -= amount;
    d.flashT = 0.09;
    d.vel.addScaledVector(dir, Math.min(5, amount * 0.06) / (d.type === 'heavy' ? 3 : 1));
    d.jolt = 1; d.joltX = (rng.next() - 0.5) * 0.6; d.joltZ = (rng.next() - 0.5) * 0.6;
    d.dmgSinceCover += amount;
    d.lastKnown.copy(g.player.pos);
    d.alerted = true;
    d.seeT = Math.min(d.seeT, 0.5); // being shot = knows where you are, keep pushing in
    if (d.state === 'patrol' || d.state === 'search') d.state = 'engage';
    if (amount >= 35 && d.telegraphT > 0) { d.telegraphT = 0; d.cooldown = 0.5; }
    g.effects.robotHit(hx, hy, hz, dir.x, dir.y, dir.z, d.eyeColor);
    g.audio.playAt('clang', hx, hy, hz, 0.6, 0.9 + rng.next() * 0.25, 10);
    if (d.hp <= 0) {
      d.alive = false;
      d.state = 'dying'; d.dyingT = d.type === 'heavy' ? 0.45 : 0.28;
      d.vel.addScaledVector(dir, 3);
      d.vel.y += 2;
      if (d.coverIdx >= 0) { this.covers[d.coverIdx].taken = -1; d.coverIdx = -1; }
      this.alive--;
      g.onKill(d, head);
      return true;
    }
    return false;
  }

  update(dt) {
    const g = this.g;
    const player = g.player;
    for (let i = 0; i < this.list.length; i++) {
      const d = this.list[i];
      if (!d.active) continue;
      if (d.state === 'dying') { this._dying(d, dt); continue; }
      this._think(d, dt, player);
      this._move(d, dt);
      this._animate(d, dt);
    }
    this._separate(dt);
    this._projectiles(dt);
  }

  _dying(d, dt) {
    const g = this.g;
    d.dyingT -= dt;
    d.vel.y -= 14 * dt;
    d.pos.addScaledVector(d.vel, dt);
    d.inner.rotation.x += dt * 9; d.inner.rotation.z += dt * 13;
    d.bodyMat.emissiveIntensity = 0.6 + Math.sin(g.time * 60) * 0.5;
    d.group.position.copy(d.pos);
    if (rng.next() < 0.6) g.effects.robotHit(d.pos.x, d.pos.y, d.pos.z, 0, -1, 0, d.eyeColor);
    const floor = this.world.heightAt(d.pos.x, d.pos.z, d.pos.y + 0.5);
    if (d.dyingT <= 0 || d.pos.y < floor + 0.3) {
      const s = d.type === 'heavy' ? 1.6 : d.type === 'scout' ? 0.8 : 1.1;
      g.effects.explosion(d.pos.x, Math.max(d.pos.y, floor + 0.4), d.pos.z, s);
      g.effects.debrisBurst(d.pos.x, d.pos.y, d.pos.z, d.def.color, d.type === 'heavy' ? 16 : 10);
      g.audio.playAt('explode', d.pos.x, d.pos.y, d.pos.z, 1.0, d.type === 'heavy' ? 0.8 : 1 + rng.next() * 0.15, 14);
      const pd = d.pos.distanceTo(player_pos(g));
      g.addTrauma(Math.max(0, 0.5 - pd * 0.03));
      d.active = false; d.group.visible = false;
    }
  }

  _think(d, dt, player) {
    const g = this.g, def = d.def;
    d.stateT += dt;
    const pp = player.pos;
    const eye = d.eyeWorld(this._eye);
    const dx = pp.x - d.pos.x, dz = pp.z - d.pos.z;
    d.dist = Math.hypot(dx, dz, pp.y + 1.2 - d.pos.y);

    if (d.state === 'spawn') {
      if (rng.next() < 0.7) g.effects.thrusterTrail(d.pos.x, d.pos.y - 0.4, d.pos.z, [1.2, 0.6, 0.25]);
      if (d.pos.y <= d.groundY + def.hover + 0.15) { d.state = 'engage'; d.stateT = 0; d.lastKnown.copy(pp); }
      return;
    }

    // ---- perception (throttled) ----
    d.perceiveT -= dt;
    if (d.perceiveT <= 0) {
      d.perceiveT = 0.12 + rng.next() * 0.08;
      let see = false;
      if (player.alive && d.dist < def.viewRange) {
        const fx = -Math.sin(d.yaw), fz = -Math.cos(d.yaw);
        const hd = Math.hypot(dx, dz) || 1;
        const inFov = (fx * dx + fz * dz) / hd > 0.25;
        if (d.alerted || inFov) {
          see = !this.world.segmentBlocked(eye.x, eye.y, eye.z, pp.x, pp.y + 1.5, pp.z)
            || !this.world.segmentBlocked(eye.x, eye.y, eye.z, pp.x, pp.y + 0.9, pp.z);
        }
      }
      if (see) {
        if (!d.alerted) { d.alerted = true; d.cooldown = Math.max(d.cooldown, 0.7 * d.mods.reactMul); g.audio.playAt('alert', d.pos.x, d.pos.y, d.pos.z, 0.6, 1, 10); }
        if (!d.canSee && d.seeT > 1.5) d.cooldown = Math.max(d.cooldown, 0.45 * d.mods.reactMul);
        d.canSee = true; d.seeT = 0; d.lastKnown.copy(pp);
      } else { d.canSee = false; }
    }
    if (!d.canSee) d.seeT += dt;

    // ---- state machine ----
    const toPlayerYaw = Math.atan2(-dx, -dz);
    let faceYaw = d.canSee ? toPlayerYaw : null;
    d.wantHover = def.hover;
    switch (d.state) {
      case 'engage': {
        if (!d.canSee && d.seeT > 2.5) { d.state = 'search'; d.stateT = 0; d.pathGoal = -1; break; }
        const [pmin, pmax] = def.prefDist;
        if (!d.canSee || d.dist > pmax) {
          this._pathTo(d, pp.x, pp.y, pp.z, dt);
        } else if (d.dist < pmin) {
          const k = 1 / (Math.hypot(dx, dz) || 1);
          d.moveTarget.set(d.pos.x - dx * k * 4, d.pos.y, d.pos.z - dz * k * 4);
          d.pathLen = 0; d.hasTarget = true;
        } else {
          d.strafeT -= dt;
          if (d.strafeT <= 0) { d.strafeDir *= -1; d.strafeT = (d.type === 'scout' ? 0.6 : 1.1) + rng.next() * 1.4; }
          const k = 1 / (Math.hypot(dx, dz) || 1);
          d.moveTarget.set(d.pos.x - dz * k * 3 * d.strafeDir, d.pos.y, d.pos.z + dx * k * 3 * d.strafeDir);
          d.pathLen = 0; d.hasTarget = true;
        }
        // cover decision (troopers)
        if (def.usesCover && d.canSee && (d.dmgSinceCover > 30 || (d.bursts >= 2 && d.burstLeft === 0 && d.telegraphT <= 0))) {
          d.bursts = 0;
          if (d.dmgSinceCover > 30 || rng.chance(0.55)) {
            d.dmgSinceCover = 0;
            const ci = this._findCover(d, pp);
            if (ci >= 0) { d.coverIdx = ci; this.covers[ci].taken = this.list.indexOf(d); d.state = 'toCover'; d.stateT = 0; d.pathGoal = -1; }
          }
        }
        break;
      }
      case 'toCover': {
        const c = this.covers[d.coverIdx];
        const cd = Math.hypot(c.x - d.pos.x, c.z - d.pos.z);
        if (cd < 0.6 || d.stateT > 7) { d.state = 'cover'; d.stateT = 0; d.coverT = 1.4 + rng.next() * 1.6; d.peeks = 0; break; }
        if (cd < 3.5) { d.moveTarget.set(c.x, d.pos.y, c.z); d.pathLen = 0; d.hasTarget = true; }
        else this._pathToNode(d, c.node, dt);
        faceYaw = d.canSee ? toPlayerYaw : null;
        break;
      }
      case 'cover': {
        const c = this.covers[d.coverIdx];
        d.moveTarget.set(c.x, d.pos.y, c.z); d.hasTarget = true; d.pathLen = 0;
        if (c.low) d.wantHover = 0.55;
        faceYaw = Math.atan2(-(d.lastKnown.x - d.pos.x), -(d.lastKnown.z - d.pos.z));
        d.coverT -= dt;
        if (d.coverT <= 0) { d.state = 'peek'; d.stateT = 0; d.cooldown = Math.min(d.cooldown, 0.15); }
        break;
      }
      case 'peek': {
        const c = this.covers[d.coverIdx];
        if (!c.low) {
          // step out sideways from high cover
          d.moveTarget.set(c.x + c.nz * 1.6 * d.strafeDir, d.pos.y, c.z - c.nx * 1.6 * d.strafeDir);
        } else d.moveTarget.set(c.x, d.pos.y, c.z);
        d.hasTarget = true; d.pathLen = 0;
        faceYaw = Math.atan2(-(d.lastKnown.x - d.pos.x), -(d.lastKnown.z - d.pos.z));
        if ((d.bursts >= 1 && d.burstLeft === 0 && d.telegraphT <= 0) || d.stateT > 3.2) {
          d.bursts = 0; d.peeks++;
          if (d.peeks >= 2 || d.dist < 6) { this._leaveCover(d); d.state = 'engage'; d.stateT = 0; }
          else { d.state = 'cover'; d.stateT = 0; d.coverT = 1.0 + rng.next() * 1.4; }
        }
        break;
      }
      case 'search': {
        if (d.canSee) { d.state = 'engage'; d.stateT = 0; break; }
        const ld = Math.hypot(d.lastKnown.x - d.pos.x, d.lastKnown.z - d.pos.z);
        if (ld < 2.5 || d.stateT > 9) { d.state = 'patrol'; d.stateT = 0; d.pathGoal = -1; d.alerted = false; break; }
        this._pathTo(d, d.lastKnown.x, d.lastKnown.y, d.lastKnown.z, dt);
        break;
      }
      case 'patrol': {
        if (d.canSee) { d.state = 'engage'; d.stateT = 0; break; }
        if (d.pathLen === 0 || d.pathI >= d.pathLen) {
          // wander toward the player's general area so waves keep pressure
          const tx = pp.x + (rng.next() - 0.5) * 20, tz = pp.z + (rng.next() - 0.5) * 20;
          d.pathGoal = -1;
          this._pathTo(d, tx, 0, tz, 999);
        }
        this._followPath(d);
        break;
      }
    }
    if (d.state !== 'cover' && d.state !== 'toCover' && d.state !== 'peek' && d.coverIdx >= 0) this._leaveCover(d);

    // ---- facing ----
    if (faceYaw === null) {
      const sp = Math.hypot(d.vel.x, d.vel.z);
      if (sp > 0.5) faceYaw = Math.atan2(-d.vel.x, -d.vel.z);
    }
    if (faceYaw !== null) {
      let dy = faceYaw - d.yaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      const rate = (d.type === 'heavy' ? 2.6 : d.type === 'scout' ? 7 : 4.5) * dt;
      d.yaw += Math.max(-rate, Math.min(rate, dy));
      d.faceErr = Math.abs(Math.atan2(Math.sin(toPlayerYaw - d.yaw), Math.cos(toPlayerYaw - d.yaw)));
    }

    // ---- combat ----
    this._combat(d, dt, player);
  }

  _leaveCover(d) {
    if (d.coverIdx >= 0) { this.covers[d.coverIdx].taken = -1; d.coverIdx = -1; }
  }

  _findCover(d, pp) {
    let best = -1, bs = Infinity;
    const ex = pp.x, ey = pp.y + 1.6, ez = pp.z;
    for (let i = 0; i < this.covers.length; i++) {
      const c = this.covers[i];
      if (c.taken >= 0) continue;
      const dd = Math.hypot(c.x - d.pos.x, c.z - d.pos.z);
      if (dd > 15) continue;
      const pd = Math.hypot(c.x - pp.x, c.z - pp.z);
      if (pd < 6 || pd > 30) continue;
      // hidden from the player's eye at hidden height?
      const hy = c.y + (c.low ? 0.55 : 1.45);
      if (!this.world.segmentBlocked(ex, ey, ez, c.x, hy, c.z)) continue;
      const score = dd + Math.abs(pd - 14) * 0.4;
      if (score < bs) { bs = score; best = i; }
    }
    return best;
  }

  _pathTo(d, x, y, z, dt) {
    d.repathT -= dt;
    if (d.repathT <= 0 || d.pathLen === 0) {
      d.repathT = 0.9 + rng.next() * 0.5;
      const goal = this.nav.nearest(x, y, z);
      if (goal !== d.pathGoal || d.pathI >= d.pathLen) {
        const start = this.nav.nearest(d.pos.x, d.groundY, d.pos.z);
        d.pathLen = this.search.find(start, goal, d.path); d.pathI = 0; d.pathGoal = goal;
      }
    }
    if (d.pathI >= d.pathLen) {
      d.moveTarget.set(x, d.pos.y, z); d.hasTarget = true;
    } else this._followPath(d);
  }

  _pathToNode(d, node, dt) {
    d.repathT -= dt;
    if (d.pathGoal !== node || d.repathT <= 0) {
      d.repathT = 1.5;
      const start = this.nav.nearest(d.pos.x, d.groundY, d.pos.z);
      d.pathLen = this.search.find(start, node, d.path); d.pathI = 0; d.pathGoal = node;
    }
    this._followPath(d);
  }

  _followPath(d) {
    const N = this.nav.nodes;
    while (d.pathI < d.pathLen) {
      const n = N[d.path[d.pathI]];
      if (Math.hypot(n.x - d.pos.x, n.z - d.pos.z) < 1.1 && Math.abs(n.y - d.groundY) < 1.2) d.pathI++;
      else break;
    }
    if (d.pathI < d.pathLen) {
      const n = N[d.path[d.pathI]];
      d.moveTarget.set(n.x, n.y, n.z); d.hasTarget = true;
    } else d.hasTarget = false;
  }

  _combat(d, dt, player) {
    const def = d.def, g = this.g;
    if (!player.alive) { d.telegraphT = 0; d.burstLeft = 0; return; }
    const canFire = d.canSee && d.dist < def.fireRange && (d.faceErr ?? 9) < 0.45 && d.state !== 'cover' && d.state !== 'toCover';
    if (d.burstLeft > 0) {
      d.burstT -= dt;
      if (d.burstT <= 0) {
        this._shoot(d, player);
        d.burstLeft--; d.burstT = def.burstInterval;
        if (d.burstLeft === 0) { d.cooldown = (def.burstCooldown[0] + rng.next() * (def.burstCooldown[1] - def.burstCooldown[0])) * d.mods.reactMul; d.bursts++; }
      }
      return;
    }
    if (d.telegraphT > 0) {
      d.telegraphT -= dt;
      if (!d.canSee && d.seeT > 0.6) { d.telegraphT = 0; d.cooldown = 0.3; return; }
      if (d.telegraphT <= 0) { d.burstLeft = def.burst; d.burstT = 0; }
      return;
    }
    d.cooldown -= dt;
    if (d.cooldown <= 0 && canFire) {
      d.telegraphT = def.telegraph * (0.75 + 0.25 * d.mods.reactMul);
      if (def.projectile) g.audio.playAt('charge', d.pos.x, d.pos.y, d.pos.z, 0.9, 1, 12);
    }
  }

  _shoot(d, player) {
    const g = this.g, def = d.def;
    const mz = d.muzzleWorld(this._mz);
    const target = this._tp.set(player.pos.x, player.pos.y + 1.25, player.pos.z);
    if (!d.canSee) target.set(d.lastKnown.x, d.lastKnown.y + 1.2, d.lastKnown.z);
    let dx = target.x - mz.x, dy = target.y - mz.y, dz = target.z - mz.z;
    let dist = Math.hypot(dx, dy, dz);
    const eyeC = d.eyeColor;
    const col = [eyeC.r * 1.2 + 0.3, eyeC.g * 0.8 + 0.15, eyeC.b * 0.8 + 0.1];
    if (def.projectile) {
      // lead the target a little
      const tt = dist / def.projectileSpeed;
      const lead = 0.55;
      dx += player.vel.x * tt * lead + (rng.next() - 0.5) * 1.2; dz += player.vel.z * tt * lead + (rng.next() - 0.5) * 1.2; dy += (rng.next() - 0.5) * 0.6;
      dist = Math.hypot(dx, dy, dz);
      const p = this.proj.find((q) => !q.active);
      if (p) {
        p.active = true; p.life = 4; p.trailT = 0;
        p.pos.copy(mz);
        p.vel.set(dx / dist * def.projectileSpeed, dy / dist * def.projectileSpeed, dz / dist * def.projectileSpeed);
        p.dmg = def.damage * d.mods.dmgMul;
      }
      g.effects.muzzle(mz.x, mz.y, mz.z, dx / dist, dy / dist, dz / dist, 1.6, [1, 0.25, 0.6]);
      g.audio.playAt('plasma', mz.x, mz.y, mz.z, 1, 1, 14);
      d.vel.x -= dx / dist * 1.2; d.vel.z -= dz / dist * 1.2;
      return;
    }
    // hitscan with a hit roll
    const distF = Math.max(0.3, Math.min(1.15, 1.2 - (dist / def.fireRange) * 0.75));
    const moveF = player.speed > 3.5 ? 0.72 : 1;
    const airF = player.grounded ? 1 : 0.7;
    const scopeF = g.weapons.scopeT > 0.5 ? 1.15 : 1;
    const p = Math.min(0.85, def.accuracy * d.mods.accMul * distF * moveF * airF * scopeF);
    const hit = d.canSee && rng.next() < p;
    let ex, ey, ez;
    if (hit) {
      const cam = g.camera.position;
      ex = cam.x + (rng.next() - 0.5) * 0.5; ey = cam.y - 0.25 - rng.next() * 0.3; ez = cam.z + (rng.next() - 0.5) * 0.5;
      g.playerHit(def.damage * d.mods.dmgMul, mz.x, mz.z);
    } else {
      // miss: aim at a point beside the player and continue to the wall
      const k = 1 / dist;
      const px = -dz * k, pz = dx * k;
      const side = (0.7 + rng.next() * 1.2) * rng.sign();
      const tx = target.x + px * side, ty = target.y + (rng.next() - 0.35) * 1.2, tz = target.z + pz * side;
      let mx = tx - mz.x, my = ty - mz.y, mzz = tz - mz.z;
      const ml = Math.hypot(mx, my, mzz); mx /= ml; my /= ml; mzz /= ml;
      let t = 80;
      if (this.world.raycast(mz.x, mz.y, mz.z, mx, my, mzz, 80, _hit)) {
        t = _hit.t;
        g.effects.impact(mz.x + mx * t, mz.y + my * t, mz.z + mzz * t, _hit.nx, _hit.ny, _hit.nz, 0.7);
      }
      ex = mz.x + mx * t; ey = mz.y + my * t; ez = mz.z + mzz * t;
      // near miss whiz
      const cam = g.camera.position;
      const wx = cam.x - mz.x, wy = cam.y - mz.y, wz = cam.z - mz.z;
      const proj = wx * mx + wy * my + wz * mzz;
      if (proj > 0 && proj < t) {
        const cx = mz.x + mx * proj - cam.x, cy = mz.y + my * proj - cam.y, cz = mz.z + mzz * proj - cam.z;
        if (cx * cx + cy * cy + cz * cz < 6) g.audio.playAt('whiz', mz.x + mx * proj, cam.y, mz.z + mzz * proj, 0.8, 0.9 + rng.next() * 0.3, 4);
      }
    }
    let tx = ex - mz.x, ty = ey - mz.y, tz = ez - mz.z;
    const tl = Math.hypot(tx, ty, tz);
    g.effects.tracer(mz.x, mz.y, mz.z, tx / tl, ty / tl, tz / tl, tl, col, 120, 0.035);
    g.effects.muzzle(mz.x, mz.y, mz.z, tx / tl, ty / tl, tz / tl, 0.8, col);
    g.audio.playAt('enemyShot', mz.x, mz.y, mz.z, 0.8, 0.95 + rng.next() * 0.1, 12);
  }

  _move(d, dt) {
    const def = d.def;
    const sp = def.speed * (d.state === 'toCover' ? 1.25 : 1) * (d.state === 'cover' || d.state === 'peek' ? 0.6 : 1);
    let wx = 0, wz = 0;
    if (d.hasTarget) {
      const dx = d.moveTarget.x - d.pos.x, dz = d.moveTarget.z - d.pos.z;
      const l = Math.hypot(dx, dz);
      if (l > 0.15) { const s = Math.min(1, l / 1.2); wx = dx / l * sp * s; wz = dz / l * sp * s; }
    }
    const acc = (d.type === 'scout' ? 14 : 8) * dt;
    d.vel.x += Math.max(-acc * sp, Math.min(acc * sp, wx - d.vel.x));
    d.vel.z += Math.max(-acc * sp, Math.min(acc * sp, wz - d.vel.z));
    d.pos.x += d.vel.x * dt;
    d.pos.z += d.vel.z * dt;
    // vertical: hover above the ground below
    if (d.state !== 'spawn') {
      d.groundY = this.world.heightAt(d.pos.x, d.pos.z, d.pos.y - 0.25);
      d.hoverCur += ((d.wantHover ?? def.hover) - d.hoverCur) * Math.min(1, dt * 3);
      const ty = d.groundY + d.hoverCur + Math.sin(d.bob) * 0.06;
      const vy = Math.max(-5, Math.min(4, (ty - d.pos.y) * 4));
      d.vel.y += (vy - d.vel.y) * Math.min(1, dt * 8);
    } else {
      d.vel.y = -8;
      d.groundY = this.world.heightAt(d.pos.x, d.pos.z, 20);
    }
    d.pos.y += d.vel.y * dt;
    const r = def.radius;
    const blocked = this.world.resolveCircle(d.pos, r, d.pos.y - r - 0.05, d.pos.y + r, 0);
    if (blocked && d.state === 'engage') { d.strafeT = Math.min(d.strafeT, 0.05); }
    d.pos.x = Math.max(-29.2, Math.min(29.2, d.pos.x));
    d.pos.z = Math.max(-29.2, Math.min(29.2, d.pos.z));
  }

  _separate(dt) {
    const L = this.list, pp = this.g.player.pos;
    for (let i = 0; i < L.length; i++) {
      const a = L[i];
      if (!a.active || !a.alive) continue;
      for (let j = i + 1; j < L.length; j++) {
        const b = L[j];
        if (!b.active || !b.alive) continue;
        const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
        const min = a.def.radius + b.def.radius + 0.6;
        const d2 = dx * dx + dz * dz;
        if (d2 < min * min && d2 > 1e-6) {
          const dd = Math.sqrt(d2), push = (min - dd) * 0.5 / dd;
          a.pos.x -= dx * push; a.pos.z -= dz * push;
          b.pos.x += dx * push; b.pos.z += dz * push;
        }
      }
      // keep out of the player's body
      const dx = a.pos.x - pp.x, dz = a.pos.z - pp.z;
      const min = a.def.radius + 0.5;
      const d2 = dx * dx + dz * dz;
      if (d2 < min * min && d2 > 1e-6 && Math.abs(a.pos.y - (pp.y + 1)) < 1.5) {
        const dd = Math.sqrt(d2);
        a.pos.x += dx / dd * (min - dd); a.pos.z += dz / dd * (min - dd);
      }
    }
  }

  _animate(d, dt) {
    const g = this.g;
    d.bob += dt * 2.2;
    d.group.position.copy(d.pos);
    d.group.rotation.y = d.yaw;
    // tilt into velocity (local frame)
    const s = Math.sin(d.yaw), c = Math.cos(d.yaw);
    const lf = -(d.vel.x * -s + d.vel.z * -c); // forward speed
    const lr = d.vel.x * c - d.vel.z * s;      // right speed
    d.jolt = Math.max(0, d.jolt - dt * 6);
    const tx = -lf * 0.05 + d.joltX * d.jolt, tz = -lr * 0.06 + d.joltZ * d.jolt;
    d.inner.rotation.x += (tx - d.inner.rotation.x) * Math.min(1, dt * 8);
    d.inner.rotation.z += (tz - d.inner.rotation.z) * Math.min(1, dt * 8);
    d.flashT = Math.max(0, d.flashT - dt);
    d.bodyMat.emissiveIntensity = d.flashT > 0 ? 0.8 + d.flashT * 10 : 0;
    // eye: brighter while telegraphing; flicker when badly hurt
    let e = 2.6;
    if (d.telegraphT > 0) e = 4 + (1 - d.telegraphT / d.def.telegraph) * 10 + Math.sin(g.time * 50) * 1.5;
    else if (d.burstLeft > 0) e = 12;
    const hpK = d.hp / d.maxHp;
    if (hpK < 0.35 && Math.sin(g.time * 37 + d.bob) > 0.6) e *= 0.25;
    d.eyeMat.color.copy(d.eyeColor).multiplyScalar(e);
    // thruster flicker
    const fl = 0.85 + Math.sin(g.time * 40 + d.bob * 3) * 0.1 + rng.next() * 0.1;
    for (const t of d.thrusters) t.scale.y = (d.state === 'spawn' ? 1.3 : 0.32) * fl;
    // damaged smoke
    if (hpK < 0.45) {
      d.smokeT -= dt;
      if (d.smokeT <= 0) {
        d.smokeT = 0.1;
        g.effects.smoke.spawn(g.effects.time, d.pos.x, d.pos.y + 0.2, d.pos.z, (rng.next() - 0.5) * 0.4, 0.9, (rng.next() - 0.5) * 0.4, 0.07, 0.07, 0.075, 1.2, 0.16, -0.3, 1, 0, 2.5, 0.6);
        if (rng.next() < 0.3) g.effects.add.spawn(g.effects.time, d.pos.x, d.pos.y, d.pos.z, (rng.next() - 0.5) * 4, rng.next() * 3, (rng.next() - 0.5) * 4, 3, 2, 0.8, 0.3, 0.012, 14, 1, 0.03);
      }
    }
  }

  _projectiles(dt) {
    const g = this.g, pl = g.player;
    let any = false;
    for (let i = 0; i < this.projMax; i++) {
      const p = this.proj[i];
      if (!p.active) continue;
      any = true;
      p.life -= dt;
      const ox = p.pos.x, oy = p.pos.y, oz = p.pos.z;
      const nx = ox + p.vel.x * dt, ny = oy + p.vel.y * dt, nz = oz + p.vel.z * dt;
      let hitWorld = false, hitT = 1;
      const len = Math.hypot(nx - ox, ny - oy, nz - oz);
      if (this.world.raycast(ox, oy, oz, p.vel.x / (len / dt), p.vel.y / (len / dt), p.vel.z / (len / dt), len, _hit)) { hitWorld = true; hitT = _hit.t / len; }
      // player capsule test (closest point on segment)
      const px = pl.pos.x, pz = pl.pos.z;
      const cy = Math.max(pl.pos.y + 0.4, Math.min(pl.pos.y + 1.5, ny));
      const ddx = nx - px, ddy = ny - cy, ddz = nz - pz;
      if (pl.alive && ddx * ddx + ddy * ddy + ddz * ddz < 0.62 * 0.62) {
        g.playerHit(p.dmg, ox, oz);
        g.effects.explosion(nx, ny, nz, 0.45, [1, 0.3, 0.7]);
        g.audio.playAt('impact', nx, ny, nz, 0.8, 0.6, 8);
        p.active = false;
      } else if (hitWorld || p.life <= 0) {
        const hx = ox + (nx - ox) * hitT, hy = oy + (ny - oy) * hitT, hz = oz + (nz - oz) * hitT;
        g.effects.explosion(hx, hy, hz, 0.45, [1, 0.3, 0.7]);
        g.audio.playAt('impact', hx, hy, hz, 0.8, 0.6, 10);
        // splash
        const sd = Math.hypot(hx - pl.pos.x, hy - (pl.pos.y + 1), hz - pl.pos.z);
        if (sd < 2.2 && pl.alive) g.playerHit(p.dmg * 0.45 * (1 - sd / 2.2), hx, hz);
        p.active = false;
      } else {
        p.pos.set(nx, ny, nz);
        p.trailT -= dt;
        if (p.trailT <= 0) { p.trailT = 0.016; g.effects.add.spawn(g.effects.time, nx, ny, nz, (rng.next() - 0.5) * 0.6, (rng.next() - 0.5) * 0.6, (rng.next() - 0.5) * 0.6, 2.4, 0.4, 1.2, 0.3, 0.1, 0, 2, 0, -0.5); }
      }
      if (p.active) { this._m.makeTranslation(p.pos.x, p.pos.y, p.pos.z); this.projMesh.setMatrixAt(i, this._m); }
      else this.projMesh.setMatrixAt(i, this._zero);
    }
    if (any) this.projMesh.instanceMatrix.needsUpdate = true;
  }

  textState() {
    const out = [];
    for (const d of this.list) {
      if (!d.active) continue;
      out.push({ type: d.type, state: d.state, hp: Math.round(d.hp), x: +d.pos.x.toFixed(1), y: +d.pos.y.toFixed(1), z: +d.pos.z.toFixed(1), dist: +d.dist.toFixed(1), sees: d.canSee });
    }
    return out;
  }
}

function raySphere(ox, oy, oz, dx, dy, dz, cx, cy, cz, r) {
  const lx = ox - cx, ly = oy - cy, lz = oz - cz;
  const b = lx * dx + ly * dy + lz * dz;
  const c = lx * lx + ly * ly + lz * lz - r * r;
  const disc = b * b - c;
  if (disc < 0) return -1;
  const s = Math.sqrt(disc);
  const t = -b - s;
  if (t >= 0) return t;
  return -1;
}

function player_pos(g) { return g.player.pos; }
