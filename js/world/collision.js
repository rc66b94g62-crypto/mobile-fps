// Static collision world: axis-aligned boxes + ramps (sloped wedges) + ground plane y=0.
// A uniform 2D grid accelerates queries. No allocations in hot paths.

const CELL = 4;
const ORIGIN = -48;
const DIM = 24; // covers [-48, 48]

export class CollisionWorld {
  constructor() {
    this.boxes = [];
    this.ramps = [];
    this.cells = new Array(DIM * DIM);
    for (let i = 0; i < this.cells.length; i++) this.cells[i] = [];
    this.stamp = 0;
    this.q = []; // query result buffer (box refs)
    this.qn = 0;
  }

  addBox(minX, minY, minZ, maxX, maxY, maxZ, tag = 0) {
    const b = { minX, minY, minZ, maxX, maxY, maxZ, tag, mark: 0, id: this.boxes.length };
    this.boxes.push(b);
    const c0x = this._cx(minX), c1x = this._cx(maxX), c0z = this._cx(minZ), c1z = this._cx(maxZ);
    for (let z = c0z; z <= c1z; z++) for (let x = c0x; x <= c1x; x++) this.cells[z * DIM + x].push(b);
    return b;
  }

  // Ramp: footprint [minX,maxX]x[minZ,maxZ]; axis 'x' or 'z'; height hA at min side, hB at max side.
  addRamp(minX, maxX, minZ, maxZ, axis, hA, hB) {
    const r = { minX, maxX, minZ, maxZ, axis, hA, hB };
    this.ramps.push(r);
    return r;
  }

  _cx(v) { return Math.max(0, Math.min(DIM - 1, Math.floor((v - ORIGIN) / CELL))); }

  // Collect boxes overlapping a 2D rectangle into this.q (deduped). Returns count.
  query(minX, minZ, maxX, maxZ) {
    const s = ++this.stamp;
    let n = 0;
    const q = this.q;
    const c0x = this._cx(minX), c1x = this._cx(maxX), c0z = this._cx(minZ), c1z = this._cx(maxZ);
    for (let z = c0z; z <= c1z; z++) {
      for (let x = c0x; x <= c1x; x++) {
        const cell = this.cells[z * DIM + x];
        for (let i = 0; i < cell.length; i++) {
          const b = cell[i];
          if (b.mark === s) continue;
          b.mark = s;
          q[n++] = b;
        }
      }
    }
    this.qn = n;
    return n;
  }

  rampHeight(r, x, z) {
    const t = r.axis === 'x' ? (x - r.minX) / (r.maxX - r.minX) : (z - r.minZ) / (r.maxZ - r.minZ);
    return r.hA + (r.hB - r.hA) * Math.max(0, Math.min(1, t));
  }

  // Highest walkable surface at (x,z) whose height is <= maxY. Returns height (>= 0).
  heightAt(x, z, maxY) {
    let best = 0;
    const n = this.query(x, z, x, z);
    for (let i = 0; i < n; i++) {
      const b = this.q[i];
      if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue;
      if (b.maxY <= maxY && b.maxY > best) best = b.maxY;
    }
    for (let i = 0; i < this.ramps.length; i++) {
      const r = this.ramps[i];
      if (x < r.minX || x > r.maxX || z < r.minZ || z > r.maxZ) continue;
      const h = this.rampHeight(r, x, z);
      if (h <= maxY && h > best) best = h;
    }
    return best;
  }

  // Ground height under a circle footprint (max of center + 4 samples).
  groundUnder(x, z, r, maxY) {
    let h = this.heightAt(x, z, maxY);
    const k = r * 0.7;
    let t;
    t = this.heightAt(x + k, z, maxY); if (t > h) h = t;
    t = this.heightAt(x - k, z, maxY); if (t > h) h = t;
    t = this.heightAt(x, z + k, maxY); if (t > h) h = t;
    t = this.heightAt(x, z - k, maxY); if (t > h) h = t;
    return h;
  }

  // Push a vertical cylinder (center x,z radius r spanning [feetY+step, headY]) out of boxes.
  // Mutates pos.x/pos.z. Returns true if any contact.
  resolveCircle(pos, r, feetY, headY, step) {
    let hit = false;
    for (let iter = 0; iter < 3; iter++) {
      let moved = false;
      const n = this.query(pos.x - r, pos.z - r, pos.x + r, pos.z + r);
      for (let i = 0; i < n; i++) {
        const b = this.q[i];
        if (b.maxY <= feetY + step || b.minY >= headY) continue;
        const cx = pos.x < b.minX ? b.minX : pos.x > b.maxX ? b.maxX : pos.x;
        const cz = pos.z < b.minZ ? b.minZ : pos.z > b.maxZ ? b.maxZ : pos.z;
        let dx = pos.x - cx, dz = pos.z - cz;
        const d2 = dx * dx + dz * dz;
        if (d2 >= r * r) continue;
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2);
          const push = r - d;
          pos.x += (dx / d) * push;
          pos.z += (dz / d) * push;
        } else {
          // center inside box: push out along the shallowest axis
          const pxl = pos.x - b.minX + r, pxr = b.maxX - pos.x + r;
          const pzl = pos.z - b.minZ + r, pzr = b.maxZ - pos.z + r;
          const m = Math.min(pxl, pxr, pzl, pzr);
          if (m === pxl) pos.x -= pxl; else if (m === pxr) pos.x += pxr;
          else if (m === pzl) pos.z -= pzl; else pos.z += pzr;
        }
        moved = true; hit = true;
      }
      if (!moved) break;
    }
    return hit;
  }

  // Lowest box bottom above y within circle (for head bumps). Returns Infinity if none.
  ceilingAt(x, z, r, y) {
    let best = Infinity;
    const n = this.query(x - r, z - r, x + r, z + r);
    for (let i = 0; i < n; i++) {
      const b = this.q[i];
      if (x + r <= b.minX || x - r >= b.maxX || z + r <= b.minZ || z - r >= b.maxZ) continue;
      if (b.minY >= y && b.minY < best) best = b.minY;
    }
    return best;
  }

  // Raycast against boxes, ramps and ground. dir must be normalized.
  // Fills hit {t, nx, ny, nz, box}. Returns true on hit within maxDist.
  raycast(ox, oy, oz, dx, dy, dz, maxDist, hit) {
    let bestT = maxDist;
    let nx = 0, ny = 0, nz = 0, found = false, bestBox = null;
    const ex = ox + dx * maxDist, ez = oz + dz * maxDist;
    const n = this.query(Math.min(ox, ex), Math.min(oz, ez), Math.max(ox, ex), Math.max(oz, ez));
    const ix = 1 / (dx || 1e-9), iy = 1 / (dy || 1e-9), iz = 1 / (dz || 1e-9);
    for (let i = 0; i < n; i++) {
      const b = this.q[i];
      let t1 = (b.minX - ox) * ix, t2 = (b.maxX - ox) * ix;
      let tmin = Math.min(t1, t2), tmax = Math.max(t1, t2);
      let axis = 0;
      t1 = (b.minY - oy) * iy; t2 = (b.maxY - oy) * iy;
      let tn = Math.min(t1, t2), tf = Math.max(t1, t2);
      if (tn > tmin) { tmin = tn; axis = 1; }
      if (tf < tmax) tmax = tf;
      t1 = (b.minZ - oz) * iz; t2 = (b.maxZ - oz) * iz;
      tn = Math.min(t1, t2); tf = Math.max(t1, t2);
      if (tn > tmin) { tmin = tn; axis = 2; }
      if (tf < tmax) tmax = tf;
      if (tmax < 0 || tmin > tmax || tmin >= bestT) continue;
      if (tmin < 0) continue; // origin inside box: ignore
      bestT = tmin; found = true; bestBox = b;
      nx = axis === 0 ? -Math.sign(dx) : 0;
      ny = axis === 1 ? -Math.sign(dy) : 0;
      nz = axis === 2 ? -Math.sign(dz) : 0;
    }
    // ground
    if (dy < 0) {
      const t = -oy / dy;
      if (t >= 0 && t < bestT) { bestT = t; nx = 0; ny = 1; nz = 0; found = true; bestBox = null; }
    }
    // ramps
    for (let i = 0; i < this.ramps.length; i++) {
      const r = this.ramps[i];
      let k, c, t;
      if (r.axis === 'x') {
        k = (r.hB - r.hA) / (r.maxX - r.minX);
        // y = hA + k (x - minX)
        const denom = dy - k * dx;
        if (Math.abs(denom) < 1e-6) continue;
        t = (r.hA + k * (ox - r.minX) - oy) / denom;
        c = 0;
      } else {
        k = (r.hB - r.hA) / (r.maxZ - r.minZ);
        const denom = dy - k * dz;
        if (Math.abs(denom) < 1e-6) continue;
        t = (r.hA + k * (oz - r.minZ) - oy) / denom;
        c = 1;
      }
      if (t < 0 || t >= bestT) continue;
      const hx = ox + dx * t, hz = oz + dz * t;
      if (hx < r.minX || hx > r.maxX || hz < r.minZ || hz > r.maxZ) continue;
      bestT = t; found = true; bestBox = null;
      const inv = 1 / Math.sqrt(1 + k * k);
      if (c === 0) { nx = -k * inv; ny = inv; nz = 0; } else { nx = 0; ny = inv; nz = -k * inv; }
    }
    if (found) { hit.t = bestT; hit.nx = nx; hit.ny = ny; hit.nz = nz; hit.box = bestBox; }
    return found;
  }

  // True if the segment a->b is blocked by static geometry.
  segmentBlocked(ax, ay, az, bx, by, bz) {
    let dx = bx - ax, dy = by - ay, dz = bz - az;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len < 1e-5) return false;
    dx /= len; dy /= len; dz /= len;
    return this.raycast(ax, ay, az, dx, dy, dz, len - 1e-3, _tmpHit);
  }
}

const _tmpHit = { t: 0, nx: 0, ny: 0, nz: 0, box: null };
