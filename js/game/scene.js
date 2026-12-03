// Scene assembly: arena, lights, fog, environment map.
import * as THREE from 'three';
import { buildArena, SUN_DIR, SKY } from '../world/arena.js';

export function buildScene(renderer, textures) {
  const scene = new THREE.Scene();
  scene.background = null;
  const arena = buildArena(textures);
  scene.add(arena.group);
  // photographic sky: lighter, colour-matched haze (visibility ~ 1/density metres)
  scene.fog = arena.sky.userData.fog
    ? new THREE.FogExp2(arena.sky.userData.fog.clone().multiplyScalar(0.8), 0.0105)
    : new THREE.FogExp2(SKY.horizon.clone().multiplyScalar(0.62), 0.0155);

  const hemi = new THREE.HemisphereLight(0x6a7cb0, 0x2c2420, 0.85);
  scene.add(hemi);
  const key = new THREE.DirectionalLight(0xa9bcff, 1.0);
  key.position.copy(SUN_DIR).multiplyScalar(40);
  key.target.position.set(0, 0, 0);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  const sc = key.shadow.camera;
  sc.left = -20; sc.right = 20; sc.top = 20; sc.bottom = -20; sc.near = 1; sc.far = 90;
  key.shadow.bias = -0.0008;
  key.shadow.normalBias = 0.03;
  scene.add(key);
  scene.add(key.target);

  // environment map: sky + glowing lamp blobs, prefiltered
  const envScene = new THREE.Scene();
  envScene.add(arena.sky.clone());
  const blob = new THREE.SphereGeometry(1, 8, 6);
  for (const L of arena.lamps) {
    if (L.intensity < 4) continue;
    const m = new THREE.Mesh(blob, new THREE.MeshBasicMaterial({ color: new THREE.Color(L.r * 6, L.g * 6, L.b * 6) }));
    m.position.set(L.x * 0.6, L.y + 2, L.z * 0.6);
    m.scale.setScalar(0.9);
    envScene.add(m);
  }
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshBasicMaterial({ color: 0x14141a }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -1;
  envScene.add(ground);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envRT = pmrem.fromScene(envScene, 0.02, 0.1, 500);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.55;
  pmrem.dispose();
  envScene.traverse((o) => { if (o.material && o !== envScene.children[0]) o.material.dispose(); });
  blob.dispose();

  return { scene, arena, hemi, key, envTexture: envRT.texture };
}
