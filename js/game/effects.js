// Pooled visual effects. Particles are simulated on the GPU (closed-form motion
// in the vertex shader), so spawning only writes a ring-buffer slot and frames
// cost nothing on the CPU. Decals, casings and debris are InstancedMeshes.
import * as THREE from 'three';

const QUAD = new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]);
const QIDX = [0, 1, 2, 0, 2, 3];

class GpuParticles {
  constructor(max, additive) {
    this.max = max;
    this.i = 0;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('corner', new THREE.BufferAttribute(QUAD, 2));
    g.setIndex(QIDX);
    this.aPos = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
    this.aVel = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
    this.aCol = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
    this.aT = new THREE.InstancedBufferAttribute(new Float32Array(max * 4).fill(-999), 4); // spawn, life, size, gravity
    this.aX = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4); // drag, stretch, grow, alpha
    for (const a of [this.aPos, this.aVel, this.aCol, this.aT, this.aX]) a.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aPos', this.aPos); g.setAttribute('aVel', this.aVel); g.setAttribute('aCol', this.aCol);
    g.setAttribute('aT', this.aT); g.setAttribute('aX', this.aX);
    g.instanceCount = max;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
    this.uniforms = { uTime: { value: 0 } };
    this.mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: /* glsl */`
        attribute vec2 corner; attribute vec3 aPos, aVel, aCol; attribute vec4 aT, aX;
        uniform float uTime;
        varying vec3 vCol; varying vec2 vUv; varying float vA;
        void main() {
          float age = uTime - aT.x;
          float k = age / aT.y;
          if (age < 0.0 || k >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
          float drag = aX.x;
          float e = exp(-drag * age);
          vec3 disp = drag > 0.001 ? aVel * (1.0 - e) / drag : aVel * age;
          vec3 p = aPos + disp + vec3(0.0, -0.5 * aT.w * age * age, 0.0);
          vec3 vel = aVel * e + vec3(0.0, -aT.w * age, 0.0);
          vec4 mv = viewMatrix * vec4(p, 1.0);
          float size = aT.z * (1.0 + aX.z * k);
          vec2 off;
          if (aX.y > 0.0) {
            vec3 vv = (viewMatrix * vec4(vel, 0.0)).xyz;
            vec2 d = vv.xy;
            float l = length(d);
            d = l > 1e-4 ? d / l : vec2(0.0, 1.0);
            vec2 n = vec2(-d.y, d.x);
            float len = size + l * aX.y;
            off = d * corner.y * len + n * corner.x * size;
          } else off = corner * size;
          mv.xy += off;
          gl_Position = projectionMatrix * mv;
          vCol = aCol;
          vUv = corner;
          vA = aX.w * (1.0 - k) * (1.0 - k * k * 0.0) ;
          vA *= smoothstep(0.0, 0.06, k) * 0.7 + 0.3;
        }`,
      fragmentShader: additive ? /* glsl */`
        varying vec3 vCol; varying vec2 vUv; varying float vA;
        void main() {
          float d = length(vUv);
          float a = smoothstep(1.0, 0.0, d);
          a *= a;
          gl_FragColor = vec4(vCol * a * vA, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        }` : /* glsl */`
        varying vec3 vCol; varying vec2 vUv; varying float vA;
        void main() {
          float d = length(vUv);
          float a = smoothstep(1.0, 0.2, d) * vA;
          gl_FragColor = vec4(vCol, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        }`,
      transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 5 : 4;
    this.dirty = false;
  }

  spawn(time, px, py, pz, vx, vy, vz, r, g, b, life, size, grav = 0, drag = 0, stretch = 0, grow = 0, alpha = 1) {
    const i = this.i;
    this.i = (this.i + 1) % this.max;
    const P = this.aPos.array, V = this.aVel.array, Cc = this.aCol.array, T = this.aT.array, X = this.aX.array;
    P[i * 3] = px; P[i * 3 + 1] = py; P[i * 3 + 2] = pz;
    V[i * 3] = vx; V[i * 3 + 1] = vy; V[i * 3 + 2] = vz;
    Cc[i * 3] = r; Cc[i * 3 + 1] = g; Cc[i * 3 + 2] = b;
    T[i * 4] = time; T[i * 4 + 1] = life; T[i * 4 + 2] = size; T[i * 4 + 3] = grav;
    X[i * 4] = drag; X[i * 4 + 1] = stretch; X[i * 4 + 2] = grow; X[i * 4 + 3] = alpha;
    this.dirty = true;
  }

  update(time) {
    this.uniforms.uTime.value = time;
    if (this.dirty) {
      this.aPos.needsUpdate = this.aVel.needsUpdate = this.aCol.needsUpdate = this.aT.needsUpdate = this.aX.needsUpdate = true;
      this.dirty = false;
    }
  }

  clear() { this.aT.array.fill(-999); this.aT.needsUpdate = true; }
}

// simple CPU rigid bits (casings / debris) in an InstancedMesh
class Bits {
  constructor(geo, mat, max, world) {
    this.max = max; this.world = world; this.i = 0;
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.p = new Float32Array(max * 3); this.v = new Float32Array(max * 3);
    this.rot = new Float32Array(max * 3); this.spin = new Float32Array(max * 3);
    this.life = new Float32Array(max); this.scale = new Float32Array(max);
    this.active = 0;
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._e = new THREE.Euler();
    this._s = new THREE.Vector3(); this._pv = new THREE.Vector3();
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let k = 0; k < max; k++) this.mesh.setMatrixAt(k, zero);
    this.hasColor = false;
  }
  spawn(px, py, pz, vx, vy, vz, life, scale, color) {
    const i = this.i; this.i = (this.i + 1) % this.max;
    this.p[i * 3] = px; this.p[i * 3 + 1] = py; this.p[i * 3 + 2] = pz;
    this.v[i * 3] = vx; this.v[i * 3 + 1] = vy; this.v[i * 3 + 2] = vz;
    this.rot[i * 3] = Math.random() * 6; this.rot[i * 3 + 1] = Math.random() * 6; this.rot[i * 3 + 2] = Math.random() * 6;
    this.spin[i * 3] = (Math.random() - 0.5) * 30; this.spin[i * 3 + 1] = (Math.random() - 0.5) * 30; this.spin[i * 3 + 2] = (Math.random() - 0.5) * 30;
    this.life[i] = life; this.scale[i] = scale;
    if (color) { this.mesh.setColorAt(i, color); this.mesh.instanceColor.needsUpdate = true; }
  }
  update(dt) {
    let any = false;
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) continue;
      any = true;
      this.life[i] -= dt;
      const k = i * 3;
      this.v[k + 1] -= 18 * dt;
      this.p[k] += this.v[k] * dt; this.p[k + 1] += this.v[k + 1] * dt; this.p[k + 2] += this.v[k + 2] * dt;
      const floor = this.world.heightAt(this.p[k], this.p[k + 2], this.p[k + 1] + 0.3) + this.scale[i] * 0.3;
      if (this.p[k + 1] < floor) {
        this.p[k + 1] = floor;
        if (this.v[k + 1] < 0) this.v[k + 1] *= -0.35;
        this.v[k] *= 0.6; this.v[k + 2] *= 0.6;
        this.spin[k] *= 0.6; this.spin[k + 1] *= 0.6; this.spin[k + 2] *= 0.6;
      }
      this.rot[k] += this.spin[k] * dt; this.rot[k + 1] += this.spin[k + 1] * dt; this.rot[k + 2] += this.spin[k + 2] * dt;
      const s = this.life[i] <= 0 ? 0 : this.scale[i] * Math.min(1, this.life[i] * 3);
      this._e.set(this.rot[k], this.rot[k + 1], this.rot[k + 2]);
      this._q.setFromEuler(this._e);
      this._s.set(s, s, s);
      this._pv.set(this.p[k], this.p[k + 1], this.p[k + 2]);
      this._m.compose(this._pv, this._q, this._s);
      this.mesh.setMatrixAt(i, this._m);
    }
    if (any || this.active) this.mesh.instanceMatrix.needsUpdate = true;
    this.active = any;
  }
  clear() { this.life.fill(0); const z = new THREE.Matrix4().makeScale(0, 0, 0); for (let k = 0; k < this.max; k++) this.mesh.setMatrixAt(k, z); this.mesh.instanceMatrix.needsUpdate = true; }
}

export class Effects {
  constructor(scene, world, textures) {
    this.scene = scene; this.world = world;
    this.time = 0;
    this.add = new GpuParticles(700, true);
    this.smoke = new GpuParticles(220, false);
    scene.add(this.add.mesh); scene.add(this.smoke.mesh);

    // decals
    this.decalMax = 90; this.decalI = 0;
    const dg = new THREE.PlaneGeometry(1, 1);
    const dm = new THREE.MeshBasicMaterial({ map: textures.decal, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, color: 0xffffff });
    this.decals = new THREE.InstancedMesh(dg, dm, this.decalMax);
    this.decals.frustumCulled = false;
    this.decals.renderOrder = 3;
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < this.decalMax; i++) this.decals.setMatrixAt(i, zero);
    scene.add(this.decals);

    // casings
    const cg = new THREE.CylinderGeometry(0.012, 0.012, 0.05, 6);
    cg.rotateZ(Math.PI / 2);
    const cm = new THREE.MeshStandardMaterial({ color: 0xd8a84a, metalness: 0.9, roughness: 0.3, emissive: 0x201000 });
    this.casings = new Bits(cg, cm, 28, world);
    this.casings.mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    scene.add(this.casings.mesh);

    // debris
    const bg = new THREE.BoxGeometry(0.16, 0.08, 0.22);
    const bm = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.6, roughness: 0.5 });
    this.debris = new Bits(bg, bm, 60, world);
    this.debris.mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    scene.add(this.debris.mesh);

    // dynamic lights (count fixed to avoid shader recompiles)
    this.muzzleLight = new THREE.PointLight(0xffb060, 0, 9, 2);
    this.boomLight = new THREE.PointLight(0xff7030, 0, 16, 2);
    scene.add(this.muzzleLight); scene.add(this.boomLight);
    this.muzzleT = 0; this.boomT = 0;
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._q2 = new THREE.Quaternion(); this._v = new THREE.Vector3(); this._n = new THREE.Vector3(); this._s = new THREE.Vector3();
    this._up = new THREE.Vector3(0, 0, 1);
    this._c = new THREE.Color();
    this.lightsOn = true;
  }

  setLights(on) { this.lightsOn = on; this.muzzleLight.visible = on; this.boomLight.visible = on; }

  rnd(a) { return (Math.random() - 0.5) * 2 * a; }

  // ---------------- composite effects ----------------
  muzzle(x, y, z, dx, dy, dz, scale = 1, color = null) {
    const t = this.time;
    const c = color || [1.0, 0.62, 0.25];
    for (let i = 0; i < 5; i++) {
      const s = 4 + Math.random() * 10;
      this.add.spawn(t, x, y, z, dx * s + this.rnd(1.5), dy * s + this.rnd(1.5), dz * s + this.rnd(1.5), c[0] * 3, c[1] * 3, c[2] * 3, 0.08 + Math.random() * 0.08, 0.012 * scale, 2, 6, 0.012);
    }
    this.add.spawn(t, x + dx * 0.05, y + dy * 0.05, z + dz * 0.05, dx * 2, dy * 2, dz * 2, c[0] * 2.2, c[1] * 2.2, c[2] * 2.2, 0.06, 0.09 * scale, 0, 0, 0, 1.5);
    this.smoke.spawn(t, x + dx * 0.2, y + dy * 0.2, z + dz * 0.2, dx * 1.2 + this.rnd(0.3), dy * 1.2 + 0.4, dz * 1.2 + this.rnd(0.3), 0.55, 0.55, 0.58, 0.7, 0.06 * scale, -0.6, 2.5, 0, 4, 0.22);
    if (this.lightsOn) {
      this.muzzleLight.position.set(x, y, z);
      this.muzzleLight.intensity = 6 * scale;
      this.muzzleLight.color.setRGB(c[0], c[1] * 0.9, c[2] * 0.8);
      this.muzzleT = 0.05;
    }
  }

  tracer(x, y, z, dx, dy, dz, dist, color = null, speed = 240, width = 0.022) {
    const c = color || [1.0, 0.75, 0.4];
    const life = Math.max(0.02, dist / speed);
    this.add.spawn(this.time, x, y, z, dx * speed, dy * speed, dz * speed, c[0] * 4, c[1] * 4, c[2] * 4, life, width, 0, 0, 0.025);
  }

  impact(x, y, z, nx, ny, nz, scale = 1, decal = true) {
    const t = this.time;
    const n = Math.round(6 * scale) + 2;
    for (let i = 0; i < n; i++) {
      const s = 3 + Math.random() * 7;
      this.add.spawn(t, x, y, z, (nx + this.rnd(0.9)) * s, (ny + this.rnd(0.9)) * s + 1.5, (nz + this.rnd(0.9)) * s, 3.2, 1.9, 0.8, 0.18 + Math.random() * 0.25, 0.011, 14, 1.5, 0.02);
    }
    this.add.spawn(t, x + nx * 0.03, y + ny * 0.03, z + nz * 0.03, 0, 0, 0, 1.8, 1.2, 0.6, 0.06, 0.1 * scale, 0, 0, 0, 1);
    for (let i = 0; i < 2; i++) {
      this.smoke.spawn(t, x + nx * 0.05, y + ny * 0.05, z + nz * 0.05, nx * 1.2 + this.rnd(0.5), ny * 1.2 + this.rnd(0.5) + 0.3, nz * 1.2 + this.rnd(0.5),
        0.42, 0.4, 0.38, 0.6 + Math.random() * 0.4, 0.08 * scale, -0.3, 2.2, 0, 4, 0.45);
    }
    if (decal) this.decal(x, y, z, nx, ny, nz, 0.09 + Math.random() * 0.05);
  }

  decal(x, y, z, nx, ny, nz, size, dark = 1) {
    const i = this.decalI; this.decalI = (this.decalI + 1) % this.decalMax;
    this._n.set(nx, ny, nz);
    this._q.setFromUnitVectors(this._up, this._n);
    this._q2.setFromAxisAngle(this._up, Math.random() * Math.PI * 2);
    this._q.multiply(this._q2);
    this._v.set(x + nx * 0.012, y + ny * 0.012, z + nz * 0.012);
    this._s.set(size, size, size);
    this._m.compose(this._v, this._q, this._s);
    this.decals.setMatrixAt(i, this._m);
    this.decals.instanceMatrix.needsUpdate = true;
  }

  // sparks + oil from a drone hit
  robotHit(x, y, z, dx, dy, dz, eye) {
    const t = this.time;
    for (let i = 0; i < 10; i++) {
      const s = 2 + Math.random() * 8;
      this.add.spawn(t, x, y, z, (-dx + this.rnd(1)) * s, (-dy + this.rnd(1)) * s + 2, (-dz + this.rnd(1)) * s, 3.5, 2.4, 1.0, 0.25 + Math.random() * 0.35, 0.013, 16, 1, 0.03);
    }
    this.add.spawn(t, x, y, z, 0, 0, 0, eye.r * 3, eye.g * 3, eye.b * 3, 0.08, 0.22, 0, 0, 0, 1);
    for (let i = 0; i < 3; i++) this.smoke.spawn(t, x, y, z, this.rnd(1), this.rnd(1) + 0.5, this.rnd(1), 0.12, 0.12, 0.13, 0.6 + Math.random() * 0.4, 0.09, -0.4, 2, 0, 3, 0.55);
  }

  explosion(x, y, z, scale = 1, color = null) {
    const t = this.time;
    const c = color || [1, 0.55, 0.2];
    for (let i = 0; i < 40 * scale; i++) {
      const s = 4 + Math.random() * 14;
      const a = Math.random() * Math.PI * 2, b = Math.acos(Math.random() * 2 - 1);
      const vx = Math.sin(b) * Math.cos(a), vy = Math.abs(Math.cos(b)) * 0.8 + 0.2, vz = Math.sin(b) * Math.sin(a);
      this.add.spawn(t, x, y, z, vx * s, vy * s, vz * s, c[0] * 4, c[1] * 4, c[2] * 4, 0.35 + Math.random() * 0.7, 0.02, 14, 1.2, 0.035);
    }
    for (let i = 0; i < 6; i++) {
      this.add.spawn(t, x + this.rnd(0.4), y + this.rnd(0.4), z + this.rnd(0.4), this.rnd(2), this.rnd(2) + 1, this.rnd(2), c[0] * 2.5, c[1] * 2.2, c[2] * 2, 0.25 + Math.random() * 0.2, 0.45 * scale, 0, 2, 0, 2.2);
    }
    for (let i = 0; i < 10; i++) {
      this.smoke.spawn(t, x + this.rnd(0.6), y + this.rnd(0.6), z + this.rnd(0.6), this.rnd(2.5), Math.random() * 2.5 + 0.5, this.rnd(2.5),
        0.08, 0.075, 0.08, 1.6 + Math.random() * 1.4, 0.35 * scale, -0.25, 1.4, 0, 3.5, 0.75);
    }
    if (this.lightsOn) {
      this.boomLight.position.set(x, y + 0.5, z);
      this.boomLight.intensity = 40 * scale;
      this.boomT = 0.35;
    }
    const gy = this.world.heightAt(x, z, y);
    if (y - gy < 2.5) this.decal(x, gy, z, 0, 1, 0, 1.6 * scale);
  }

  casing(x, y, z, vx, vy, vz, kind) {
    const scale = kind === 'sg' ? 1.9 : kind === 'sn' ? 1.6 : 1;
    this._c.set(kind === 'sg' ? 0xb02a20 : 0xffffff);
    this.casings.spawn(x, y, z, vx, vy, vz, 2.4, scale, this._c);
  }

  debrisBurst(x, y, z, color, n = 10) {
    this._c.set(color);
    for (let i = 0; i < n; i++) {
      const s = 3 + Math.random() * 6;
      this.debris.spawn(x + this.rnd(0.3), y + this.rnd(0.3), z + this.rnd(0.3), this.rnd(1) * s, Math.random() * s * 0.9 + 2, this.rnd(1) * s, 2.5 + Math.random() * 1.5, 0.6 + Math.random() * 1.2, i % 3 === 0 ? this._c : DARK);
    }
  }

  // spawn beam for drones dropping in
  thrusterTrail(x, y, z, color) {
    this.add.spawn(this.time, x + this.rnd(0.15), y, z + this.rnd(0.15), this.rnd(0.4), -3 - Math.random() * 2, this.rnd(0.4), color[0] * 2.5, color[1] * 2.5, color[2] * 2.5, 0.25 + Math.random() * 0.15, 0.05, 0, 1, 0.03);
  }

  update(dt) {
    this.time += dt;
    this.add.update(this.time);
    this.smoke.update(this.time);
    this.casings.update(dt);
    this.debris.update(dt);
    if (this.muzzleT > 0) { this.muzzleT -= dt; if (this.muzzleT <= 0) this.muzzleLight.intensity = 0; }
    if (this.boomT > 0) { this.boomT -= dt; this.boomLight.intensity = Math.max(0, this.boomLight.intensity - dt * 120); if (this.boomT <= 0) this.boomLight.intensity = 0; }
  }

  clear() {
    this.add.clear(); this.smoke.clear(); this.casings.clear(); this.debris.clear();
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < this.decalMax; i++) this.decals.setMatrixAt(i, zero);
    this.decals.instanceMatrix.needsUpdate = true;
    this.muzzleLight.intensity = 0; this.boomLight.intensity = 0;
  }
}

const DARK = new THREE.Color(0x2a2c30);
