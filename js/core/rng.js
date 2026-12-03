// Seeded RNG (mulberry32). All gameplay randomness goes through `rng` so that
// tests driven by window.advanceTime() are deterministic for a given ?seed=.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Rng {
  constructor(seed) { this.reseed(seed); }
  reseed(seed) { this.seed = seed >>> 0; this._next = mulberry32(this.seed); }
  next() { return this._next(); }
  range(a, b) { return a + (b - a) * this._next(); }
  int(a, b) { return a + Math.floor((b - a + 1) * this._next()); }
  chance(p) { return this._next() < p; }
  sign() { return this._next() < 0.5 ? -1 : 1; }
  pick(arr) { return arr[Math.floor(this._next() * arr.length)]; }
  // gaussian-ish in [-1,1]
  spread() { return (this._next() + this._next() + this._next()) / 1.5 - 1; }
}

const params = new URLSearchParams(location.search);
const seedParam = parseInt(params.get('seed') || '', 10);
export const rng = new Rng(Number.isFinite(seedParam) ? seedParam : (Date.now() & 0xffffffff));
export { Rng };
