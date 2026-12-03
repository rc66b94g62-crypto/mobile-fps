// CPU light baking into vertex attributes:
//   baked.rgb : diffuse irradiance from static lamps (with hard shadows via collision raycasts)
//   baked.a   : ambient occlusion (proximity to walls, height near floor, covered by ceilings)
//   sunVis    : visibility of the moon/key directional light (static shadows)
// The realtime renderer then only needs a hemisphere + one directional light.
import * as THREE from 'three';

const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

export function bakeGeometry(geo, world, lamps, sunDir, opts = {}) {
  const pos = geo.attributes.position.array;
  const nor = geo.attributes.normal.array;
  const n = pos.length / 3;
  const baked = new Float32Array(n * 4);
  const sun = new Float32Array(n);
  const aoStrength = opts.ao ?? 1;
  const maxH = opts.maxH ?? 8;
  for (let i = 0; i < n; i++) {
    const px = pos[i * 3], py = pos[i * 3 + 1], pz = pos[i * 3 + 2];
    const nx = nor[i * 3], ny = nor[i * 3 + 1], nz = nor[i * 3 + 2];
    const ox = px + nx * 0.05, oy = py + ny * 0.05, oz = pz + nz * 0.05;
    let r = 0, g = 0, b = 0;
    for (let k = 0; k < lamps.length; k++) {
      const L = lamps[k];
      let dx = L.x - px, dy = L.y - py, dz = L.z - pz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > L.range * L.range) continue;
      const d = Math.sqrt(d2) + 1e-4;
      dx /= d; dy /= d; dz /= d;
      let ndl = nx * dx + ny * dy + nz * dz;
      if (ndl <= 0.0) continue;
      ndl = ndl * 0.85 + 0.15; // wrap a little: softer look
      let spot = 1;
      if (L.dir) {
        const c = -(dx * L.dir[0] + dy * L.dir[1] + dz * L.dir[2]);
        spot = smooth(L.cosOuter, L.cosInner, c);
        if (spot <= 0) continue;
      }
      const q = d / L.range;
      const w = (1 - q * q); const fall = (w * w) / (1 + d2 * (L.k ?? 0.08));
      const amt = L.intensity * ndl * fall * spot;
      if (amt < 0.004) continue;
      if (!L.noShadow && world.segmentBlocked(ox, oy, oz, L.x - dx * 0.25, L.y - dy * 0.25, L.z - dz * 0.25)) continue;
      r += L.r * amt; g += L.g * amt; b += L.b * amt;
    }
    // ---- ambient occlusion ----
    let ao = 1;
    if (aoStrength > 0) {
      if (ny > 0.6) {
        // upward surfaces: proximity to solid boxes rising above this surface
        let occ = 0;
        for (let a = 0; a < 8; a++) {
          const ang = a * Math.PI / 4;
          const cx = Math.cos(ang), cz = Math.sin(ang);
          if (solidAt(world, px + cx * 0.45, py + 0.3, pz + cz * 0.45)) occ += 0.11;
          else if (solidAt(world, px + cx * 1.1, py + 0.5, pz + cz * 1.1)) occ += 0.055;
        }
        ao *= 1 - Math.min(occ, 0.7);
      } else if (ny > -0.5) {
        // vertical surfaces: darker near their base
        const base = world.heightAt(px + nx * 0.3, pz + nz * 0.3, py + 0.05);
        ao *= 0.55 + 0.45 * smooth(0, 1.3, py - base);
      } else {
        ao *= 0.6; // downward-facing (bridge undersides)
      }
      // covered by something above (catwalk/bridge)
      const ceil = world.ceilingAt(px + nx * 0.1, pz + nz * 0.1, 0.05, py + 0.1);
      if (ceil < py + 8) ao *= 0.5 + 0.5 * smooth(1.5, 8, ceil - py);
      ao = 1 - (1 - ao) * aoStrength;
    }
    baked[i * 4] = r; baked[i * 4 + 1] = g; baked[i * 4 + 2] = b; baked[i * 4 + 3] = ao;
    // ---- key light visibility ----
    const sdl = nx * sunDir.x + ny * sunDir.y + nz * sunDir.z;
    if (sdl <= 0) sun[i] = 0;
    else {
      const len = Math.min(70, (maxH - py) / Math.max(sunDir.y, 0.05));
      sun[i] = len > 0 && world.segmentBlocked(ox, oy, oz, ox + sunDir.x * len, oy + sunDir.y * len, oz + sunDir.z * len) ? 0 : 1;
    }
  }
  geo.setAttribute('baked', new THREE.BufferAttribute(baked, 4));
  geo.setAttribute('sunVis', new THREE.BufferAttribute(sun, 1));
}

function solidAt(world, x, y, z) {
  const n = world.query(x, z, x, z);
  for (let i = 0; i < n; i++) {
    const b = world.q[i];
    if (x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ && y >= b.minY && y <= b.maxY) return true;
  }
  return false;
}

// Patch a MeshStandardMaterial so it consumes the baked attributes.
export function useBaked(mat) {
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 baked;\nattribute float sunVis;\nvarying vec4 vBaked;\nvarying float vSunVis;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBaked = baked;\nvSunVis = sunVis;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vBaked;\nvarying float vSunVis;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vBaked.rgb * (0.45 + 0.55 * vBaked.a);')
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.directDiffuse *= vSunVis;\nreflectedLight.directSpecular *= vSunVis;')
      .replace('#include <aomap_fragment>', '#include <aomap_fragment>\nreflectedLight.indirectDiffuse *= vBaked.a;\nreflectedLight.indirectSpecular *= vBaked.a;');
  };
  mat.customProgramCacheKey = () => 'baked-v1';
  return mat;
}
