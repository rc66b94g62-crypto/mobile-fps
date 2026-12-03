// Static geometry builder: emits subdivided quads/boxes/wedges into flat arrays so
// that each material becomes ONE merged BufferGeometry (one draw call).
// UVs are world-projected along each face's own axes so textures tile
// continuously; 'face' mode maps 0..1 across a face (crates).
import * as THREE from 'three';

const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _m3 = new THREE.Matrix3();

export class GeoBuilder {
  // lightmapped builders also record one planar "chart" per face for the
  // lightmap atlas (see lightmap.js); merged geometries are then de-indexed so
  // that every chart owns its vertices.
  constructor(uvScale = 4, maxSeg = 1.0, lightmapped = false) {
    this.uvScale = uvScale;
    this.maxSeg = maxSeg;
    this.pos = []; this.nor = []; this.uv = []; this.col = []; this.idx = [];
    this.count = 0;
    this.lm = lightmapped;
    this.charts = [];
    this.uv1 = null;
  }

  // Subdivided quad. o = corner, u/v = edge vectors (cross(u,v) = outward normal).
  quad(ox, oy, oz, ux, uy, uz, vx, vy, vz, color, mode = 'world', segU = 0, segV = 0) {
    const lu = Math.hypot(ux, uy, uz), lv = Math.hypot(vx, vy, vz);
    if (lu < 1e-6 || lv < 1e-6) return;
    const su = segU || Math.max(1, Math.ceil(lu / this.maxSeg));
    const sv = segV || Math.max(1, Math.ceil(lv / this.maxSeg));
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz); nx /= nl; ny /= nl; nz /= nl;
    const dux = ux / lu, duy = uy / lu, duz = uz / lu;
    const dvx = vx / lv, dvy = vy / lv, dvz = vz / lv;
    const base = this.count;
    const s = this.uvScale;
    for (let j = 0; j <= sv; j++) {
      const fv = j / sv;
      for (let i = 0; i <= su; i++) {
        const fu = i / su;
        const px = ox + ux * fu + vx * fv, py = oy + uy * fu + vy * fv, pz = oz + uz * fu + vz * fv;
        this.pos.push(px, py, pz);
        this.nor.push(nx, ny, nz);
        if (mode === 'face') this.uv.push(fu, fv);
        else this.uv.push((px * dux + py * duy + pz * duz) / s, (px * dvx + py * dvy + pz * dvz) / s);
        this.col.push(color.r, color.g, color.b);
      }
    }
    if (this.lm) this.charts.push({ quad: true, v0: base, su, sv, w: lu, h: lv });
    const row = su + 1;
    for (let j = 0; j < sv; j++) {
      for (let i = 0; i < su; i++) {
        const a = base + j * row + i, b = a + 1, c = a + row + 1, d = a + row;
        this.idx.push(a, b, c, a, c, d);
      }
    }
    this.count += (su + 1) * (sv + 1);
  }

  // Axis-aligned box from min/max. skip: string of faces to omit, e.g. 'b' (bottom), 't', 'xXzZ'
  box(minX, minY, minZ, maxX, maxY, maxZ, color, skip = 'b', mode = 'world') {
    const sx = maxX - minX, sy = maxY - minY, sz = maxZ - minZ;
    if (!skip.includes('X')) this.quad(maxX, minY, maxZ, 0, 0, -sz, 0, sy, 0, color, mode);
    if (!skip.includes('x')) this.quad(minX, minY, minZ, 0, 0, sz, 0, sy, 0, color, mode);
    if (!skip.includes('Z')) this.quad(minX, minY, maxZ, sx, 0, 0, 0, sy, 0, color, mode);
    if (!skip.includes('z')) this.quad(maxX, minY, minZ, -sx, 0, 0, 0, sy, 0, color, mode);
    if (!skip.includes('t')) this.quad(minX, maxY, maxZ, sx, 0, 0, 0, 0, -sz, color, mode);
    if (!skip.includes('b')) this.quad(minX, minY, minZ, sx, 0, 0, 0, 0, sz, color, mode);
  }

  tri(ax, ay, az, bx, by, bz, cx, cy, cz, color) {
    const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz); nx /= nl; ny /= nl; nz /= nl;
    const base = this.count;
    const s = this.uvScale;
    // project uv on the dominant plane
    const ax_ = Math.abs(nx), ay_ = Math.abs(ny), az_ = Math.abs(nz);
    const pts = [ax, ay, az, bx, by, bz, cx, cy, cz];
    for (let k = 0; k < 9; k += 3) {
      const px = pts[k], py = pts[k + 1], pz = pts[k + 2];
      this.pos.push(px, py, pz);
      this.nor.push(nx, ny, nz);
      if (ax_ >= ay_ && ax_ >= az_) this.uv.push(pz / s, py / s);
      else if (ay_ >= az_) this.uv.push(px / s, pz / s);
      else this.uv.push(px / s, py / s);
      this.col.push(color.r, color.g, color.b);
    }
    this.idx.push(base, base + 1, base + 2);
    if (this.lm) this.charts.push({ quad: false, verts: [base, base + 1, base + 2], n: [nx, ny, nz] });
    this.count += 3;
  }

  // Append an arbitrary three.js geometry transformed by matrix (keeps its own UVs).
  geometry(geo, matrix, color, uvMul = 1) {
    const g = this.lm && geo.index ? geo.toNonIndexed() : geo;
    const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv;
    _m3.getNormalMatrix(matrix);
    const base = this.count;
    for (let i = 0; i < p.count; i++) {
      _v.fromBufferAttribute(p, i).applyMatrix4(matrix);
      _n.fromBufferAttribute(n, i).applyMatrix3(_m3).normalize();
      this.pos.push(_v.x, _v.y, _v.z);
      this.nor.push(_n.x, _n.y, _n.z);
      if (uv) this.uv.push(uv.getX(i) * uvMul, uv.getY(i) * uvMul); else this.uv.push(0, 0);
      this.col.push(color.r, color.g, color.b);
    }
    if (g.index) {
      const ix = g.index;
      for (let i = 0; i < ix.count; i++) this.idx.push(base + ix.getX(i));
    } else {
      for (let i = 0; i < p.count; i++) this.idx.push(base + i);
    }
    this.count += p.count;
    if (this.lm) this._planarCharts(base, p.count);
    if (g !== geo) g.dispose();
  }

  // group the (de-indexed) triangles of a merged geometry into planar charts:
  // same plane AND connected (sharing a vertex position), so coplanar but separate
  // pieces (e.g. the lids of two tanks) do not become one huge, mostly empty chart
  _planarCharts(base, n) {
    const P = this.pos, groups = new Map();
    for (let t = base; t < base + n; t += 3) {
      const a = t * 3, b = a + 3, c = a + 6;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
      const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz);
      if (l < 1e-9) continue;
      nx /= l; ny /= l; nz /= l;
      const d = nx * P[a] + ny * P[a + 1] + nz * P[a + 2];
      const key = `${Math.round(nx * 200)},${Math.round(ny * 200)},${Math.round(nz * 200)},${Math.round(d * 100)}`;
      let gr = groups.get(key);
      if (!gr) { gr = { n: [nx, ny, nz], tris: [] }; groups.set(key, gr); }
      gr.tris.push(t);
    }
    const q = (i) => `${Math.round(P[i * 3] * 1000)},${Math.round(P[i * 3 + 1] * 1000)},${Math.round(P[i * 3 + 2] * 1000)}`;
    for (const gr of groups.values()) {
      const T = gr.tris, parent = T.map((_, i) => i);
      const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
      const owner = new Map();
      for (let i = 0; i < T.length; i++) {
        for (let k = 0; k < 3; k++) {
          const key = q(T[i] + k), o = owner.get(key);
          if (o === undefined) owner.set(key, i);
          else { const ra = find(o), rb = find(i); if (ra !== rb) parent[rb] = ra; }
        }
      }
      const comps = new Map();
      for (let i = 0; i < T.length; i++) {
        const r = find(i);
        let c = comps.get(r);
        if (!c) { c = { quad: false, verts: [], n: gr.n }; comps.set(r, c); this.charts.push(c); }
        c.verts.push(T[i], T[i] + 1, T[i] + 2);
      }
    }
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    if (this.uv1) g.setAttribute('uv1', new THREE.BufferAttribute(this.uv1, 2));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}
