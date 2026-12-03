// First-person weapon models built from primitives (merged per weapon, two-tone
// via vertex colors), gloved arms, and a procedural muzzle flash.
// Local space: gun points -Z, +Y up, origin at the grip.
import * as THREE from 'three';
import { GeoBuilder } from '../world/builder.js';

const M = new THREE.Matrix4();
const Q = new THREE.Quaternion();
const E = new THREE.Euler();
const V = new THREE.Vector3();
const S = new THREE.Vector3();

function part(b, geo, x, y, z, rx, ry, rz, color, sx = 1, sy = 1, sz = 1) {
  E.set(rx, ry, rz); Q.setFromEuler(E); V.set(x, y, z); S.set(sx, sy, sz);
  M.compose(V, Q, S);
  b.geometry(geo, M, color);
}
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (r, l, s = 12) => new THREE.CylinderGeometry(r, r, l, s).rotateX(Math.PI / 2);
const C = (h) => new THREE.Color(h);

const POLY = C(0x3a3f47), STEEL = C(0x737a83), DARK = C(0x24272c), TAN = C(0x8c7a5c), ORANGE = C(0xb8722e), OLIVE = C(0x5f6847);

function buildAR() {
  const b = new GeoBuilder(1, 10), g = new GeoBuilder(1, 10), mag = new GeoBuilder(1, 10);
  part(b, box(0.062, 0.085, 0.34), 0, 0.055, -0.12, 0, 0, 0, POLY);         // receiver
  part(b, box(0.058, 0.07, 0.26), 0, 0.058, -0.41, 0, 0, 0, TAN);           // handguard
  part(b, box(0.03, 0.012, 0.6), 0, 0.104, -0.24, 0, 0, 0, DARK);           // top rail
  part(b, cyl(0.011, 0.2), 0, 0.06, -0.62, 0, 0, 0, STEEL);                 // barrel
  part(b, cyl(0.019, 0.06), 0, 0.06, -0.73, 0, 0, 0, DARK);                 // muzzle brake
  part(b, box(0.034, 0.1, 0.045), 0, -0.03, 0.0, -0.28, 0, 0, POLY);        // grip
  part(b, box(0.05, 0.075, 0.2), 0, 0.045, 0.16, 0, 0, 0, POLY);            // stock
  part(b, box(0.055, 0.11, 0.04), 0, 0.03, 0.27, 0, 0, 0, DARK);            // butt pad
  part(b, box(0.045, 0.05, 0.09), 0, 0.135, -0.1, 0, 0, 0, DARK);           // optic housing
  part(b, box(0.05, 0.012, 0.012), 0, 0.165, -0.05, 0, 0, 0, STEEL);
  part(b, box(0.02, 0.025, 0.05), 0.04, 0.07, -0.05, 0, 0, 0, STEEL);       // charging handle
  part(g, box(0.004, 0.008, 0.18), 0.031, 0.06, -0.41, 0, 0, 0, C(0xffffff)); // glow strip
  part(g, box(0.004, 0.008, 0.18), -0.031, 0.06, -0.41, 0, 0, 0, C(0xffffff));
  part(mag, box(0.032, 0.16, 0.07), 0, -0.07, -0.17, 0.22, 0, 0, POLY);
  part(mag, box(0.034, 0.02, 0.072), 0, -0.155, -0.19, 0.22, 0, 0, DARK);
  return { body: b, glow: g, mag, glowColor: [0.3, 2.4, 3.2], muzzle: new THREE.Vector3(0, 0.06, -0.77), eject: new THREE.Vector3(0.04, 0.07, -0.08), dot: new THREE.Vector3(0, 0.137, -0.056), magPivot: new THREE.Vector3(0, -0.02, -0.17) };
}

function buildSG() {
  const b = new GeoBuilder(1, 10), g = new GeoBuilder(1, 10), mag = new GeoBuilder(1, 10);
  part(b, box(0.066, 0.095, 0.3), 0, 0.05, -0.1, 0, 0, 0, POLY);            // receiver
  part(b, cyl(0.021, 0.58), 0, 0.075, -0.52, 0, 0, 0, STEEL);               // barrel
  part(b, cyl(0.018, 0.48), 0, 0.03, -0.48, 0, 0, 0, DARK);                 // mag tube
  part(b, box(0.035, 0.11, 0.05), 0, -0.035, 0.02, -0.3, 0, 0, POLY);       // grip
  part(b, box(0.055, 0.08, 0.24), 0, 0.04, 0.18, -0.06, 0, 0, OLIVE);       // stock
  part(b, box(0.06, 0.12, 0.035), 0, 0.02, 0.31, -0.06, 0, 0, DARK);
  part(b, box(0.012, 0.02, 0.012), 0, 0.1, -0.79, 0, 0, 0, C(0xffb040));    // bead sight
  part(b, box(0.07, 0.03, 0.12), 0, 0.1, -0.12, 0, 0, 0, DARK);             // top
  part(b, cyl(0.026, 0.05), 0, 0.075, -0.8, 0, 0, 0, DARK);
  part(g, box(0.004, 0.01, 0.12), 0.034, 0.05, -0.1, 0, 0, 0, C(0xffffff));
  part(g, box(0.004, 0.01, 0.12), -0.034, 0.05, -0.1, 0, 0, 0, C(0xffffff));
  // pump forend (animated)
  part(mag, box(0.06, 0.055, 0.17), 0, 0.03, -0.44, 0, 0, 0, OLIVE);
  for (let i = 0; i < 4; i++) part(mag, box(0.062, 0.006, 0.01), 0, 0.03, -0.39 - i * 0.035, 0, 0, 0, DARK);
  return { body: b, glow: g, mag, glowColor: [3.2, 1.6, 0.4], muzzle: new THREE.Vector3(0, 0.075, -0.83), eject: new THREE.Vector3(0.04, 0.06, -0.08), magPivot: new THREE.Vector3(0, 0.03, -0.44), pump: true };
}

function buildSN() {
  const b = new GeoBuilder(1, 10), g = new GeoBuilder(1, 10), mag = new GeoBuilder(1, 10);
  part(b, box(0.064, 0.085, 0.44), 0, 0.05, -0.15, 0, 0, 0, C(0x46504a));   // receiver
  part(b, cyl(0.014, 0.62), 0, 0.065, -0.68, 0, 0, 0, STEEL);               // barrel
  part(b, box(0.05, 0.05, 0.1), 0, 0.065, -1.0, 0, 0, 0, DARK);             // brake
  part(b, box(0.052, 0.06, 0.22), 0, 0.05, -0.47, 0, 0, 0, C(0x46504a));    // forend
  part(b, box(0.036, 0.11, 0.05), 0, -0.035, 0.03, -0.25, 0, 0, POLY);
  part(b, box(0.055, 0.095, 0.26), 0, 0.035, 0.2, 0, 0, 0, C(0x46504a));    // stock
  part(b, box(0.05, 0.04, 0.12), 0, 0.1, 0.17, 0, 0, 0, DARK);              // cheek rest
  // scope
  part(b, cyl(0.026, 0.3), 0, 0.15, -0.14, 0, 0, 0, DARK);
  part(b, cyl(0.034, 0.07), 0, 0.15, -0.31, 0, 0, 0, DARK);
  part(b, cyl(0.031, 0.06), 0, 0.15, 0.03, 0, 0, 0, DARK);
  part(b, box(0.02, 0.04, 0.02), 0, 0.115, -0.22, 0, 0, 0, STEEL);
  part(b, box(0.02, 0.04, 0.02), 0, 0.115, -0.06, 0, 0, 0, STEEL);
  part(b, cyl(0.012, 0.03), 0, 0.19, -0.14, Math.PI / 2, 0, 0, STEEL);      // turret
  part(b, cyl(0.009, 0.06), 0.05, 0.07, -0.02, 0, Math.PI / 2, 0, STEEL);   // bolt handle
  part(g, cyl(0.027, 0.004), 0, 0.15, -0.348, 0, 0, 0, C(0xffffff));       // front lens
  part(g, box(0.004, 0.008, 0.16), 0.033, 0.05, -0.47, 0, 0, 0, C(0xffffff));
  part(mag, box(0.04, 0.09, 0.08), 0, -0.03, -0.18, 0.1, 0, 0, POLY);
  return { body: b, glow: g, mag, glowColor: [0.5, 2.0, 3.4], muzzle: new THREE.Vector3(0, 0.065, -1.06), eject: new THREE.Vector3(0.04, 0.07, -0.05), magPivot: new THREE.Vector3(0, -0.02, -0.18), bolt: true };
}

function buildArms() {
  const b = new GeoBuilder(1, 10);
  const sleeve = C(0x2d353e), glove = C(0x1d2024), pad = C(0x3c3f35);
  const arm = new THREE.CapsuleGeometry(0.042, 0.34, 4, 10);
  // right forearm: from grip back/down/right
  part(b, arm, 0.05, -0.12, 0.17, 1.15, 0, 0.25, sleeve);
  part(b, box(0.075, 0.07, 0.1), 0.012, -0.045, 0.02, -0.25, 0, 0, glove);   // right hand on grip
  part(b, box(0.03, 0.03, 0.07), -0.028, 0.0, -0.04, 0, 0.3, 0, glove);       // trigger finger
  part(b, box(0.09, 0.03, 0.09), 0.06, -0.17, 0.28, 1.1, 0, 0.25, pad);      // watch/pad
  // left forearm: from handguard toward lower-left
  part(b, arm, -0.12, -0.13, -0.24, 1.05, -0.55, -0.2, sleeve);
  part(b, box(0.09, 0.06, 0.1), -0.03, 0.01, -0.42, 0, 0, 0.2, glove);       // left hand under handguard
  return b;
}

export function buildViewmodels(envMap) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.35, roughness: 0.45, envMap, envMapIntensity: 1.6 });
  const armMat = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.0, roughness: 0.85, envMap, envMapIntensity: 0.8 });
  const arms = new THREE.Mesh(buildArms().build(), armMat);
  const defs = [buildAR(), buildSG(), buildSN()];
  const models = defs.map((d) => {
    const root = new THREE.Group();
    const body = new THREE.Mesh(d.body.build(), mat);
    root.add(body);
    const glowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(...d.glowColor) });
    const glow = new THREE.Mesh(d.glow.build(), glowMat);
    root.add(glow);
    const magPivot = new THREE.Group();
    magPivot.position.copy(d.magPivot);
    const magGeo = d.mag.build();
    magGeo.translate(-d.magPivot.x, -d.magPivot.y, -d.magPivot.z);
    const mag = new THREE.Mesh(magGeo, mat);
    magPivot.add(mag);
    root.add(magPivot);
    if (d.dot) {
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.0035, 6, 4), new THREE.MeshBasicMaterial({ color: new THREE.Color(8, 0.3, 0.2) }));
      dot.position.copy(d.dot);
      root.add(dot);
    }
    // muzzle flash: 3 crossed additive quads with a procedural star shader
    const flash = makeFlash(d === defs[1] ? 1.4 : d === defs[2] ? 1.6 : 1);
    flash.position.copy(d.muzzle);
    flash.visible = false;
    root.add(flash);
    return { root, magPivot, magBase: d.magPivot.clone(), flash, muzzle: d.muzzle, eject: d.eject, pump: !!d.pump, bolt: !!d.bolt };
  });
  return { models, arms };
}

const flashMat = new THREE.ShaderMaterial({
  uniforms: { uSeed: { value: 0 } },
  vertexShader: /* glsl */`varying vec2 vUv; void main(){ vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform float uSeed; varying vec2 vUv;
    void main() {
      float r = length(vUv);
      float a = atan(vUv.y, vUv.x);
      float spikes = pow(abs(sin(a * 3.5 + uSeed * 6.0)), 6.0) * 0.6 + pow(abs(sin(a * 2.0 + uSeed * 11.0)), 12.0) * 0.5;
      float core = smoothstep(0.45, 0.0, r);
      float star = smoothstep(1.0, 0.0, r / (0.35 + spikes)) ;
      float v = core * 1.6 + star;
      vec3 col = mix(vec3(1.0, 0.45, 0.12), vec3(1.0, 0.92, 0.7), core);
      gl_FragColor = vec4(col * v * 3.0, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
    }`,
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
});

function makeFlash(scale) {
  const g = new THREE.Group();
  const front = new THREE.Mesh(new THREE.PlaneGeometry(0.16 * scale, 0.16 * scale), flashMat);
  g.add(front);
  const g1 = new THREE.PlaneGeometry(0.1 * scale, 0.32 * scale).rotateX(Math.PI / 2).translate(0, 0, -0.12 * scale);
  const g2 = g1.clone().rotateZ(Math.PI / 2);
  g.add(new THREE.Mesh(g1, flashMat));
  g.add(new THREE.Mesh(g2, flashMat));
  g.userData.mat = flashMat;
  return g;
}
