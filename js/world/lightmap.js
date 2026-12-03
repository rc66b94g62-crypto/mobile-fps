// Lightmap atlas layout (UV2) for the static arena, and the runtime shader hook.
//
// Every face recorded by a lightmapped GeoBuilder becomes a planar chart, sized
// at a fixed texel density and shelf-packed into one atlas. The layout is fully
// deterministic, so the same JS that builds the arena at runtime also produced
// the UVs that tools/bake-lightmap.py baked in Blender (Cycles: direct + indirect
// diffuse from the dusk sky, the lamps and the glowing strips). A hash of the
// positions + UVs guards against a stale lightmap after the arena changes.
import * as THREE from 'three';

const PAD = 3; // texels between charts (Blender's bake margin fills them)
const q4 = (x) => Math.round(x * 1e4) / 1e4;

export function layoutLightmap(builders, { width = 2048, height = 2048, density = 14 } = {}) {
  const charts = [];
  for (const b of builders) {
    b.uv1 = new Float32Array(b.count * 2);
    for (const c of b.charts) {
      const loc = chartLocal(b, c);
      charts.push({ b, c, loc });
    }
  }
  // find the highest density (texels per metre) that fits the atlas
  let d = density, placed = null;
  for (let tries = 0; tries < 40 && !placed; tries++) {
    placed = pack(charts, d, width, height);
    if (!placed) d *= 0.94;
  }
  if (!placed) throw new Error('lightmap atlas overflow');
  let used = 0;
  for (const ch of charts) {
    const { b, loc } = ch, p = ch.place;
    used += (p.w + PAD) * (p.h + PAD);
    for (let k = 0; k < loc.verts.length; k++) {
      let u = loc.u[k] * d, v = loc.v[k] * d;
      if (p.rot) { const t = u; u = v; v = t; }
      const vi = loc.verts[k];
      b.uv1[vi * 2] = (p.x + u) / width;
      b.uv1[vi * 2 + 1] = (p.y + v) / height;
    }
  }
  return { width, height, density: d, charts: charts.length, fill: used / (width * height), hash: hashBuilders(builders) };
}

// local 2-D coordinates (metres) of a chart's vertices, origin at the chart's min corner
function chartLocal(b, c) {
  const P = b.pos;
  if (c.quad) {
    const verts = [], u = [], v = [];
    for (let j = 0; j <= c.sv; j++) {
      for (let i = 0; i <= c.su; i++) {
        verts.push(c.v0 + j * (c.su + 1) + i);
        u.push((i / c.su) * c.w); v.push((j / c.sv) * c.h);
      }
    }
    return { verts, u, v, w: c.w, h: c.h };
  }
  const [nx, ny, nz] = c.n;
  // tangent basis: project the world axis least aligned with the normal
  let ax = 0, ay = 1, az = 0;
  if (Math.abs(ny) > 0.9) { ax = 1; ay = 0; az = 0; }
  // t = a - n (a.n), normalised; s = n x t
  const dn = ax * nx + ay * ny + az * nz;
  let tx = ax - nx * dn, ty = ay - ny * dn, tz = az - nz * dn;
  const tl = Math.hypot(tx, ty, tz); tx /= tl; ty /= tl; tz /= tl;
  const sx = ny * tz - nz * ty, sy = nz * tx - nx * tz, sz = nx * ty - ny * tx;
  const u = [], v = [];
  let mu = Infinity, mv = Infinity, Mu = -Infinity, Mv = -Infinity;
  for (const vi of c.verts) {
    const x = P[vi * 3], y = P[vi * 3 + 1], z = P[vi * 3 + 2];
    const a = x * sx + y * sy + z * sz, bb = x * tx + y * ty + z * tz;
    u.push(a); v.push(bb);
    if (a < mu) mu = a; if (a > Mu) Mu = a; if (bb < mv) mv = bb; if (bb > Mv) Mv = bb;
  }
  for (let k = 0; k < u.length; k++) { u[k] -= mu; v[k] -= mv; }
  return { verts: c.verts, u, v, w: Mu - mu, h: Mv - mv };
}

// shelf packing, tallest first; long thin charts are rotated to lie flat
function pack(charts, d, W, H) {
  for (const ch of charts) {
    // sizes rounded to 0.1 mm first, so last-bit differences between JS engines
    // (Math.hypot/sin/cos are not bit-exact everywhere) cannot change the layout
    let w = Math.max(2, Math.ceil(q4(ch.loc.w) * d)), h = Math.max(2, Math.ceil(q4(ch.loc.h) * d));
    const rot = h > w;
    if (rot) { const t = w; w = h; h = t; }
    ch.place = { w, h, rot, x: 0, y: 0 };
  }
  const order = charts.slice().sort((a, b) => (b.place.h - a.place.h) || (b.place.w - a.place.w));
  let x = PAD, y = PAD, rowH = 0;
  for (const ch of order) {
    const p = ch.place;
    if (p.w + 2 * PAD > W) return null;
    if (x + p.w + PAD > W) { x = PAD; y += rowH + PAD; rowH = 0; }
    if (y + p.h + PAD > H) return null;
    p.x = x; p.y = y;
    x += p.w + PAD;
    if (p.h > rowH) rowH = p.h;
  }
  return true;
}

// FNV-1a over quantised positions + UV2 (detects any change in the arena geometry)
export function hashBuilders(builders) {
  let h = 0x811c9dc5;
  const mix = (v) => { h ^= v & 0xffff; h = Math.imul(h, 16777619); h ^= v >>> 16; h = Math.imul(h, 16777619); };
  for (const b of builders) {
    mix(b.count);
    for (let i = 0; i < b.pos.length; i++) mix(Math.round(b.pos[i] * 1000) | 0);
    if (b.uv1) for (let i = 0; i < b.uv1.length; i++) mix(Math.round(b.uv1[i] * 65536) | 0);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

// Runtime: diffuse light comes only from the lightmap (sky, lamps, bounces, soft
// shadows); hemisphere / env-diffuse / directional are removed for these
// surfaces (they are inside the bake). The directional light's shadow map (which
// only holds the robots) still darkens the lightmap a little, so robots keep a
// contact shadow. Env reflections stay, darkened where the lightmap says the spot
// is occluded. Dynamic point lights (muzzle flash, explosions) still add on top.
// Encoding: stored = (L / (1 + L)) ^ (1 / 2.2) per channel, value = L * scale.
const SHADOW_K = 0.5;
let beginChunk = null;
function patchedBegin() {
  if (beginChunk) return beginChunk;
  const src = THREE.ShaderChunk.lights_fragment_begin;
  const a = src.indexOf('getDirectionalLightInfo( directionalLight, directLight );');
  const b = src.indexOf('RE_Direct(', a);
  if (a < 0 || b < 0) throw new Error('lights_fragment_begin layout changed');
  const e = src.indexOf(');', b);
  // keep only the shadow factor; the directional light itself is inside the bake
  beginChunk = src.slice(0, b) +
    'lmShadow = min( lmShadow, dot( directLight.color, vec3( 1.0 ) ) / max( dot( directionalLight.color, vec3( 1.0 ) ), 1e-5 ) );' +
    src.slice(e + 2);
  return beginChunk;
}

export function useLightmap(mat, tex, scale, specRef) {
  mat.lightMap = tex;
  mat.lightMapIntensity = 1;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uLmScale = { value: scale };
    shader.uniforms.uSpecRef = { value: specRef };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uLmScale, uSpecRef;')
      .replace('#include <lights_fragment_begin>', 'float lmShadow = 1.0;\n' + patchedBegin())
      .replace('#include <lights_fragment_maps>', /* glsl */`
        vec3 lmX = texture2D( lightMap, vLightMapUv ).rgb;
        lmX = pow( lmX, vec3( 2.2 ) );
        vec3 lmL = lmX / max( vec3( 1.0 ) - lmX, vec3( 1e-3 ) ) * uLmScale;
        irradiance = lmL * PI * mix( 1.0, lmShadow, ${SHADOW_K.toFixed(2)} );
        #if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
          radiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness )
            * clamp( dot( lmL, vec3( 0.2126, 0.7152, 0.0722 ) ) / uSpecRef, 0.12, 1.0 );
        #endif
      `);
  };
  mat.customProgramCacheKey = () => 'lightmap-v3';
  return mat;
}

export function lightmapTexture(tex) {
  tex.colorSpace = THREE.NoColorSpace; // decoded in the shader
  tex.channel = 1;                      // uv1
  tex.flipY = true;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}
