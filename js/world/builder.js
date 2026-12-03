// Static geometry builder: emits subdivided quads/boxes/wedges into flat arrays so
// that each material becomes ONE merged BufferGeometry (one draw call).
// UVs are world-projected along each face's own axes so textures tile
// continuously; 'face' mode maps 0..1 across a face (crates).
import * as THREE from 'three';

const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _m3 = new THREE.Matrix3();

export class GeoBuilder {
  constructor(uvScale = 4, maxSeg = 1.0) {
    this.uvScale = uvScale;
    this.maxSeg = maxSeg;
    this.pos = []; this.nor = []; this.uv = []; this.col = []; this.idx = [];
    this.count = 0;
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
    this.count += 3;
  }

  // Append an arbitrary three.js geometry transformed by matrix (keeps its own UVs).
  geometry(geo, matrix, color, uvMul = 1) {
    const g = geo.index ? geo : geo;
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
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}
