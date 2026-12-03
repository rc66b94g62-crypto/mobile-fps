// Wave director: builds a shuffled spawn queue per wave, trickles drones in
// (respecting a max-alive cap) at spawn pads the player can't currently see,
// and handles the short intermission between waves.
import { waveDef, SCORE } from '../config.js';
import { rng } from '../core/rng.js';

export class Waves {
  constructor(game) {
    this.g = game;
    this.reset();
  }

  reset() {
    this.wave = 0;
    this.phase = 'intermission';
    this.timer = 2.2;
    this.queue = [];
    this.spawnT = 0;
    this.def = null;
    this.killsThisWave = 0;
    this.lastPad = -1;
  }

  get remaining() { return this.queue.length + this.g.enemies.alive; }

  _startWave() {
    const g = this.g;
    this.wave++;
    this.def = waveDef(this.wave);
    const q = [];
    for (let i = 0; i < this.def.trooper; i++) q.push('trooper');
    for (let i = 0; i < this.def.scout; i++) q.push('scout');
    for (let i = 0; i < this.def.heavy; i++) q.push('heavy');
    // shuffle, but never open a wave with a heavy
    for (let i = q.length - 1; i > 0; i--) { const j = rng.int(0, i); const t = q[i]; q[i] = q[j]; q[j] = t; }
    if (q[0] === 'heavy') { const k = q.findIndex((t) => t !== 'heavy'); if (k > 0) { q[0] = q[k]; q[k] = 'heavy'; } }
    this.queue = q;
    this.phase = 'active';
    this.spawnT = 0.4;
    this.killsThisWave = 0;
    g.hud.banner(`WAVE ${this.wave}`, this.wave === 1 ? 'ドローン部隊、接近中' : `敵 ${q.length} 体`, 2.2);
    g.audio.play('waveStart', 0.9);
  }

  _pickPad() {
    const g = this.g, pads = g.arena.spawns, p = g.player.pos;
    const ex = p.x, ey = p.y + 1.6, ez = p.z;
    let best = -1, bestScore = -Infinity;
    for (let i = 0; i < pads.length; i++) {
      const s = pads[i];
      const d = Math.hypot(s.x - ex, s.z - ez);
      if (d < 12) continue;
      // can the player see the drop zone (a point a few meters up)?
      const seen = !g.world.segmentBlocked(ex, ey, ez, s.x, 3.5, s.z);
      let score = Math.min(d, 34) + (seen ? -18 : 0) + rng.next() * 8;
      if (i === this.lastPad) score -= 10;
      if (score > bestScore) { bestScore = score; best = i; }
    }
    if (best < 0) best = rng.int(0, pads.length - 1);
    this.lastPad = best;
    return pads[best];
  }

  onKill() { this.killsThisWave++; }

  update(dt) {
    const g = this.g;
    if (!g.player.alive) return;
    if (this.phase === 'intermission') {
      this.timer -= dt;
      if (this.timer <= 0) this._startWave();
      return;
    }
    // trickle spawns
    if (this.queue.length) {
      this.spawnT -= dt;
      if (this.spawnT <= 0 && g.enemies.alive < this.def.maxAlive) {
        const type = this.queue.shift();
        const pad = this._pickPad();
        g.enemies.spawn(type, pad.x + rng.range(-1.2, 1.2), pad.z + rng.range(-1.2, 1.2), this.def);
        this.spawnT = rng.range(0.9, 1.7) * (this.wave > 6 ? 0.8 : 1);
      }
    } else if (g.enemies.alive === 0) {
      // wave cleared
      this.phase = 'intermission';
      this.timer = 4.5;
      const bonus = SCORE.waveClear * this.wave;
      g.addScore(bonus);
      g.player.hp = Math.min(100, g.player.hp + 35);
      g.hud.banner('WAVE CLEAR', `+${bonus}  ／  HP回復`, 2.6);
      g.audio.play('waveClear', 0.9);
    }
  }
}
