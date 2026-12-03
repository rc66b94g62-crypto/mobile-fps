// First-person character controller: acceleration-based movement, coyote time,
// jump buffering, step-up smoothing, ramps, and collision against the static world.
import * as THREE from 'three';
import { PLAYER } from '../config.js';

export class Player {
  constructor(world) {
    this.world = world;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.yaw = 0; this.pitch = 0;
    this.hp = PLAYER.maxHp;
    this.alive = true;
    this.grounded = false;
    this.coyote = 0; this.jumpBuffer = 0;
    this.lastDamage = 99;
    this.stepDist = 0;
    this.eyeSmooth = 0; // positive when a step-up just happened (camera catches up)
    this.landDip = 0;
    this.airTime = 0;
    this.speed = 0;
    this.events = { landed: 0, step: false, jumped: false };
  }

  reset(x, z, yaw) {
    this.pos.set(x, this.world.heightAt(x, z, 10), z);
    this.vel.set(0, 0, 0);
    this.yaw = yaw; this.pitch = 0;
    this.hp = PLAYER.maxHp; this.alive = true;
    this.grounded = true; this.lastDamage = 99;
    this.eyeSmooth = 0; this.landDip = 0;
  }

  update(dt, moveX, moveY, wantJump, scoped) {
    const ev = this.events;
    ev.landed = 0; ev.step = false; ev.jumped = false;
    const P = PLAYER;
    if (!this.alive) { moveX = 0; moveY = 0; wantJump = false; }
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    // forward = (-sin, -cos), right = (cos, -sin)
    const max = scoped ? P.scopedSpeed : P.speed;
    const wx = (cy * moveX - sy * moveY) * max;
    const wz = (-sy * moveX - cy * moveY) * max;
    const accel = this.grounded ? P.accelGround : P.accelAir;
    let dx = wx - this.vel.x, dz = wz - this.vel.z;
    const dl = Math.hypot(dx, dz);
    const maxDv = accel * dt;
    if (dl > maxDv) { dx *= maxDv / dl; dz *= maxDv / dl; }
    this.vel.x += dx; this.vel.z += dz;

    // jumping with coyote time + buffering
    if (wantJump) this.jumpBuffer = 0.14;
    else this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
    this.coyote = this.grounded ? 0.1 : Math.max(0, this.coyote - dt);
    if (this.jumpBuffer > 0 && this.coyote > 0) {
      this.vel.y = P.jumpSpeed;
      this.grounded = false; this.coyote = 0; this.jumpBuffer = 0;
      ev.jumped = true;
    }
    this.vel.y -= P.gravity * dt;

    const prevY = this.pos.y;
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    this.pos.y += this.vel.y * dt;

    // horizontal collision
    this.world.resolveCircle(this.pos, P.radius, this.pos.y, this.pos.y + P.height, P.stepHeight);
    // keep inside the yard
    this.pos.x = Math.max(-29.4, Math.min(29.4, this.pos.x));
    this.pos.z = Math.max(-29.4, Math.min(29.4, this.pos.z));

    // ceiling
    const ceil = this.world.ceilingAt(this.pos.x, this.pos.z, P.radius * 0.9, prevY + 0.5);
    if (this.pos.y + P.height > ceil) { this.pos.y = ceil - P.height; if (this.vel.y > 0) this.vel.y = 0; }

    // ground
    const g = this.world.groundUnder(this.pos.x, this.pos.z, P.radius, Math.max(prevY, this.pos.y) + P.stepHeight);
    const wasGrounded = this.grounded;
    if (this.pos.y <= g + 0.001) {
      if (!wasGrounded && this.vel.y < -3) { ev.landed = Math.min(1, -this.vel.y / 14); this.landDip = Math.min(0.12, -this.vel.y * 0.01); }
      if (g - this.pos.y > 0.05 && wasGrounded) this.eyeSmooth -= (g - this.pos.y); // stepped up
      this.pos.y = g;
      if (this.vel.y < 0) this.vel.y = 0;
      this.grounded = true;
    } else if (wasGrounded && this.vel.y <= 0 && this.pos.y - g < 0.38) {
      this.pos.y = g; // stick to ramps / small drops
      this.vel.y = 0;
      this.grounded = true;
    } else {
      this.grounded = false;
    }
    this.airTime = this.grounded ? 0 : this.airTime + dt;

    // footsteps
    this.speed = Math.hypot(this.vel.x, this.vel.z);
    if (this.grounded && this.speed > 1.5) {
      this.stepDist += this.speed * dt;
      if (this.stepDist > 2.3) { this.stepDist = 0; ev.step = true; }
    }
    // camera smoothing terms
    this.eyeSmooth += (0 - this.eyeSmooth) * Math.min(1, dt * 12);
    this.landDip += (0 - this.landDip) * Math.min(1, dt * 7);

    this.lastDamage += dt;
    if (this.alive && this.lastDamage > P.regenDelay && this.hp < P.maxHp) this.hp = Math.min(P.maxHp, this.hp + P.regenRate * dt);
  }

  damage(amount) {
    if (!this.alive) return false;
    this.hp -= amount;
    this.lastDamage = 0;
    if (this.hp <= 0) { this.hp = 0; this.alive = false; return true; }
    return false;
  }

  eyeY() { return this.pos.y + PLAYER.eye + this.eyeSmooth - this.landDip; }
}
