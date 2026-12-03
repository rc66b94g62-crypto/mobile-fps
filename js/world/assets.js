// Photographic CC0 assets (Poly Haven), prepared by tools/fetch-assets.py:
// per material an albedo (calibrated to real-world reflectance), an OpenGL normal
// map and an ARM map (R = ambient occlusion, G = roughness, B = metalness), plus
// a dusk sky stored as an sRGB JPEG (value = linear / range).
// Returns null when anything fails, so the game falls back to procedural textures.
import * as THREE from 'three';
import { lightmapTexture } from './lightmap.js';

const BASE = new URL('../../assets/', import.meta.url);

export async function loadAssets(renderer, onProgress, opts = {}) {
  let manifest;
  try {
    const r = await fetch(new URL('manifest.json', BASE));
    if (!r.ok) return null;
    manifest = await r.json();
  } catch (e) { return null; }
  const loader = new THREE.TextureLoader();
  const aniso = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  const T = { uvScale: {}, slots: new Set() };
  const jobs = [];
  let done = 0;
  const add = (path, setup) => {
    jobs.push(new Promise((resolve, reject) => {
      loader.load(new URL(path, BASE).href, (t) => {
        setup(t);
        done++; if (onProgress) onProgress(done / jobs.length);
        resolve(t);
      }, undefined, () => reject(new Error('asset ' + path)));
    }));
  };
  const tiled = (srgb) => (t) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = aniso;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
  };
  for (const [slot, m] of Object.entries(manifest.materials)) {
    add(`tex/${slot}_albedo.jpg`, (t) => { tiled(true)(t); T[slot + 'Map'] = t; });
    add(`tex/${slot}_normal.jpg`, (t) => { tiled(false)(t); T[slot + 'Normal'] = t; });
    add(`tex/${slot}_arm.jpg`, (t) => { tiled(false)(t); T[slot + 'Orm'] = t; });
    T.uvScale[slot] = m.size_m;
    T.slots.add(slot);
  }
  if (manifest.sky) {
    add(manifest.sky.file, (t) => {
      t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping;
      // sampled near 1:1 on screen, so no mipmaps (also avoids the seam at the atan wrap)
      t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter;
      T.sky = t;
    });
    T.skyInfo = manifest.sky;
  }
  // baked lighting for the static arena (tools/bake-lightmap.py); used only when
  // its hash matches the geometry the game builds (checked in arena.js)
  if (manifest.lightmap && opts.lightmap !== false) {
    add(manifest.lightmap.file, (t) => { T.lightmap = lightmapTexture(t); });
    T.lightmapInfo = manifest.lightmap;
  }
  try {
    await Promise.all(jobs);
  } catch (e) {
    console.warn('[assets] falling back to procedural textures:', e.message);
    for (const k of Object.keys(T)) if (T[k] && T[k].isTexture) T[k].dispose();
    return null;
  }
  T.manifest = manifest;
  return T;
}
