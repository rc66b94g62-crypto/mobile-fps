// Rendering pipeline with quality levels and a lightweight, mobile-friendly
// post chain: HDR scene -> 1/4 + 1/8 res bloom -> single final pass
// (ACES tone map, vignette, grading, damage/low-HP/chromatic effects, sRGB).
import * as THREE from 'three';

export const LEVELS = [
  { name: 'low-', dpr: 0.75, post: false, bloom: false, shadows: false, msaa: 0 },
  { name: 'low', dpr: 1.0, post: false, bloom: false, shadows: false, msaa: 0 },
  { name: 'med-', dpr: 1.25, post: true, bloom: true, shadows: false, msaa: 0 },
  { name: 'med', dpr: 1.5, post: true, bloom: true, shadows: false, msaa: 0 },
  { name: 'high', dpr: 2.0, post: true, bloom: true, shadows: true, msaa: 4 },
];
export const PRESET_LEVEL = { high: 4, medium: 3, low: 1 };

const FS_VERT = /* glsl */`
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

export class Pipeline {
  constructor(canvas) {
    const r = new THREE.WebGLRenderer({
      canvas, antialias: false, alpha: false, stencil: false, depth: true,
      powerPreference: 'high-performance', preserveDrawingBuffer: false,
    });
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.0;
    r.shadowMap.enabled = false;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.info.autoReset = false;
    this.renderer = r;
    this.exposure = 1.05;
    this.level = -1;
    this.width = 1; this.height = 1; this.pixelRatio = 1;
    this.maxPixels = 2.6e6;
    this.dprScale = 1;       // benchmark / dynamic-resolution multiplier
    this.forceNoPost = false; // benchmark: render straight to the screen

    this.fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.fsGeo = new THREE.PlaneGeometry(2, 2);
    this.fsMesh = new THREE.Mesh(this.fsGeo, null);
    this.fsMesh.frustumCulled = false;
    this.fsScene = new THREE.Scene();
    this.fsScene.add(this.fsMesh);

    const rtOpts = { type: THREE.HalfFloatType, depthBuffer: false, stencilBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter };
    this.rtScene = null;
    this.rtA = new THREE.WebGLRenderTarget(1, 1, rtOpts);
    this.rtB = new THREE.WebGLRenderTarget(1, 1, rtOpts);
    this.rtC = new THREE.WebGLRenderTarget(1, 1, rtOpts);
    this.rtD = new THREE.WebGLRenderTarget(1, 1, rtOpts);

    this.prefilterMat = new THREE.ShaderMaterial({
      uniforms: { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uThreshold: { value: 1.0 }, uKnee: { value: 0.6 } },
      vertexShader: FS_VERT,
      fragmentShader: /* glsl */`
        uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uThreshold, uKnee;
        varying vec2 vUv;
        void main() {
          vec3 c = texture2D(tSrc, vUv + uTexel * vec2(-1.0, -1.0)).rgb;
          c += texture2D(tSrc, vUv + uTexel * vec2(1.0, -1.0)).rgb;
          c += texture2D(tSrc, vUv + uTexel * vec2(-1.0, 1.0)).rgb;
          c += texture2D(tSrc, vUv + uTexel * vec2(1.0, 1.0)).rgb;
          c *= 0.25;
          c = min(c, vec3(40.0));
          float br = max(c.r, max(c.g, c.b));
          float soft = clamp(br - uThreshold + uKnee, 0.0, 2.0 * uKnee);
          soft = soft * soft / (4.0 * uKnee + 1e-4);
          float w = max(soft, br - uThreshold) / max(br, 1e-4);
          gl_FragColor = vec4(c * w, 1.0);
        }`,
      depthTest: false, depthWrite: false,
    });
    this.blurMat = new THREE.ShaderMaterial({
      uniforms: { tSrc: { value: null }, uDir: { value: new THREE.Vector2() } },
      vertexShader: FS_VERT,
      fragmentShader: /* glsl */`
        uniform sampler2D tSrc; uniform vec2 uDir;
        varying vec2 vUv;
        void main() {
          vec3 c = texture2D(tSrc, vUv).rgb * 0.2270270;
          c += texture2D(tSrc, vUv + uDir * 1.3846154).rgb * 0.3162162;
          c += texture2D(tSrc, vUv - uDir * 1.3846154).rgb * 0.3162162;
          c += texture2D(tSrc, vUv + uDir * 3.2307692).rgb * 0.0702703;
          c += texture2D(tSrc, vUv - uDir * 3.2307692).rgb * 0.0702703;
          gl_FragColor = vec4(c, 1.0);
        }`,
      depthTest: false, depthWrite: false,
    });
    this.copyMat = new THREE.ShaderMaterial({
      uniforms: { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } },
      vertexShader: FS_VERT,
      fragmentShader: /* glsl */`
        uniform sampler2D tSrc; uniform vec2 uTexel; varying vec2 vUv;
        void main() {
          vec3 c = texture2D(tSrc, vUv + uTexel * vec2(-0.5, -0.5)).rgb + texture2D(tSrc, vUv + uTexel * vec2(0.5, -0.5)).rgb
                 + texture2D(tSrc, vUv + uTexel * vec2(-0.5, 0.5)).rgb + texture2D(tSrc, vUv + uTexel * vec2(0.5, 0.5)).rgb;
          gl_FragColor = vec4(c * 0.25, 1.0);
        }`,
      depthTest: false, depthWrite: false,
    });
    this.finalMat = new THREE.ShaderMaterial({
      uniforms: {
        tScene: { value: null }, tBloomA: { value: null }, tBloomB: { value: null },
        uBloom: { value: 0.65 }, uExposure: { value: 1.0 }, uUseBloom: { value: 1 },
        uVignette: { value: 0.32 }, uDamage: { value: 0 }, uLowHp: { value: 0 }, uChroma: { value: 0 },
        uFlash: { value: 0 }, uTime: { value: 0 }, uDesat: { value: 0 }, uAspect: { value: 1 },
      },
      vertexShader: FS_VERT,
      fragmentShader: /* glsl */`
        uniform sampler2D tScene, tBloomA, tBloomB;
        uniform float uBloom, uExposure, uUseBloom, uVignette, uDamage, uLowHp, uChroma, uFlash, uTime, uDesat, uAspect;
        varying vec2 vUv;
        vec3 RRTAndODTFit(vec3 v) { vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }
        vec3 aces(vec3 color) {
          const mat3 inM = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
          const mat3 outM = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
          color *= uExposure / 0.6;
          color = outM * RRTAndODTFit(inM * color);
          return clamp(color, 0.0, 1.0);
        }
        // Khronos PBR Neutral and AgX (Filament/Blender) — same code as three.js r187
        const mat3 LIN_SRGB_TO_REC2020 = mat3(vec3(0.6274, 0.0691, 0.0164), vec3(0.3293, 0.9195, 0.0880), vec3(0.0433, 0.0113, 0.8956));
        const mat3 LIN_REC2020_TO_SRGB = mat3(vec3(1.6605, -0.1246, -0.0182), vec3(-0.5876, 1.1329, -0.1006), vec3(-0.0728, -0.0083, 1.1187));
        vec3 agxContrast(vec3 x) { vec3 x2 = x * x; vec3 x4 = x2 * x2;
          return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232; }
        vec3 agx(vec3 color) {
          const mat3 inset = mat3(vec3(0.856627153315983, 0.137318972929847, 0.11189821299995), vec3(0.0951212405381588, 0.761241990602591, 0.0767994186031903), vec3(0.0482516061458583, 0.101439036467562, 0.811302368396859));
          const mat3 outset = mat3(vec3(1.1271005818144368, -0.1413297634984383, -0.14132976349843826), vec3(-0.11060664309660323, 1.157823702216272, -0.11060664309660294), vec3(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405));
          color *= uExposure;
          color = inset * (LIN_SRGB_TO_REC2020 * color);
          color = clamp((log2(max(color, 1e-10)) + 12.47393) / 16.5, 0.0, 1.0);
          color = outset * agxContrast(color);
          color = LIN_REC2020_TO_SRGB * pow(max(vec3(0.0), color), vec3(2.2));
          return clamp(color, 0.0, 1.0);
        }
        vec3 neutral(vec3 color) {
          color *= uExposure;
          float x = min(color.r, min(color.g, color.b));
          color -= x < 0.08 ? x - 6.25 * x * x : 0.04;
          float peak = max(color.r, max(color.g, color.b));
          if (peak < 0.76) return color;
          float d = 0.24;
          float newPeak = 1.0 - d * d / (peak + d - 0.76);
          color *= newPeak / peak;
          float g = 1.0 - 1.0 / (0.15 * (peak - newPeak) + 1.0);
          return mix(color, vec3(newPeak), g);
        }
        vec3 tonemap(vec3 c) {
        #if TONEMAP == 1
          return agx(c);
        #elif TONEMAP == 2
          return neutral(c);
        #else
          return aces(c);
        #endif
        }
        vec3 toSRGB(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
        float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233)) + uTime) * 43758.5453); }
        void main() {
          vec2 uv = vUv;
          vec2 dc = uv - 0.5;
          vec3 col;
          if (uChroma > 0.001) {
            vec2 off = dc * uChroma * 0.012;
            col.r = texture2D(tScene, uv + off).r;
            col.g = texture2D(tScene, uv).g;
            col.b = texture2D(tScene, uv - off).b;
          } else {
            col = texture2D(tScene, uv).rgb;
          }
          if (uUseBloom > 0.5) {
            vec3 b = texture2D(tBloomA, uv).rgb * 0.55 + texture2D(tBloomB, uv).rgb * 0.75;
            col += b * uBloom;
          }
          col += uFlash;
          col = tonemap(col);
          // grading: cool shadows, warm highlights
          float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
          col = mix(col, col * vec3(0.92, 0.98, 1.08), (1.0 - smoothstep(0.0, 0.45, l)) * 0.6);
          col = mix(col, col * vec3(1.04, 1.0, 0.95), smoothstep(0.5, 1.0, l) * 0.5);
          col = mix(col, vec3(l), uDesat);
          // vignette + damage edges
          vec2 vd = dc * vec2(uAspect, 1.0);
          float r2 = dot(vd, vd);
          col *= 1.0 - uVignette * smoothstep(0.08, 0.75, r2);
          float edge = smoothstep(0.12, 0.9, r2);
          col = mix(col, vec3(0.55, 0.02, 0.0), clamp(uDamage * edge * 1.4, 0.0, 0.85));
          col = mix(col, col * vec3(1.0, 0.35, 0.3), uLowHp * edge);
          col = toSRGB(col);
          col += (hash(uv * 731.0) - 0.5) * 0.018;
          gl_FragColor = vec4(col, 1.0);
        }`,
      depthTest: false, depthWrite: false, toneMapped: false,
      defines: { TONEMAP: 0 },
    });
    this.fx = this.finalMat.uniforms;
    this.tonemap = 'aces';
  }

  // 'aces' (default) | 'agx' | 'neutral'. exposureMul keeps mid-grey roughly comparable
  // (three.js scales ACES input by 1/0.6, the other two are unscaled).
  setTonemap(name, scene) {
    const id = { aces: 0, agx: 1, neutral: 2 }[name] ?? 0;
    this.tonemap = name;
    this.exposureMul = id === 0 ? 1 : id === 1 ? 1.7 : 1.45;
    this.finalMat.defines.TONEMAP = id;
    this.finalMat.needsUpdate = true;
    this.renderer.toneMapping = [THREE.ACESFilmicToneMapping, THREE.AgXToneMapping, THREE.NeutralToneMapping][id];
    if (scene) scene.traverse((o) => { if (o.material) { const m = Array.isArray(o.material) ? o.material : [o.material]; m.forEach((mm) => { mm.needsUpdate = true; }); } });
  }

  setLevel(level, scene) {
    level = Math.max(0, Math.min(LEVELS.length - 1, level));
    if (level === this.level) return;
    const prev = this.level >= 0 ? LEVELS[this.level] : null;
    this.level = level;
    const L = LEVELS[level];
    if (!prev || prev.shadows !== L.shadows) {
      this.renderer.shadowMap.enabled = L.shadows;
      if (scene) scene.traverse((o) => { if (o.material) { const m = Array.isArray(o.material) ? o.material : [o.material]; m.forEach((mm) => { mm.needsUpdate = true; }); } });
    }
    if (this.rtScene) { this.rtScene.dispose(); this.rtScene = null; }
    if (L.post) {
      this.rtScene = new THREE.WebGLRenderTarget(1, 1, {
        type: THREE.HalfFloatType, depthBuffer: true, stencilBuffer: false, samples: L.msaa,
        magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter,
      });
    }
    this.setSize(this.width, this.height);
  }

  get levelInfo() { return LEVELS[this.level]; }

  // Pre-compile every visible material for the render target actually used at
  // this level (offscreen HDR target => linear output, no tone mapping), so the
  // first explosion / muzzle flash never stalls on a shader compile.
  compile(scene, camera) {
    const r = this.renderer;
    const prev = r.getRenderTarget();
    r.setRenderTarget(LEVELS[this.level].post && !this.forceNoPost ? this.rtScene : null);
    r.compile(scene, camera);
    r.setRenderTarget(prev);
  }

  setSize(w, h) {
    this.width = w; this.height = h;
    const L = LEVELS[Math.max(0, this.level)];
    let dpr = Math.min(window.devicePixelRatio || 1, L.dpr);
    if (w * h * dpr * dpr > this.maxPixels) dpr = Math.sqrt(this.maxPixels / (w * h));
    dpr *= this.dprScale;
    this.pixelRatio = dpr;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    const pw = Math.max(1, Math.floor(w * dpr)), ph = Math.max(1, Math.floor(h * dpr));
    this.pw = pw; this.ph = ph;
    if (this.rtScene) this.rtScene.setSize(pw, ph);
    const qw = Math.max(1, Math.floor(pw / 4)), qh = Math.max(1, Math.floor(ph / 4));
    this.rtA.setSize(qw, qh); this.rtB.setSize(qw, qh);
    const ew = Math.max(1, Math.floor(pw / 8)), eh = Math.max(1, Math.floor(ph / 8));
    this.rtC.setSize(ew, eh); this.rtD.setSize(ew, eh);
    this.fx.uAspect.value = w / h;
  }

  _pass(mat, target) {
    this.fsMesh.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.fsScene, this.fsCam);
  }

  render(scene, camera, vmScene, vmCamera, time) {
    const r = this.renderer;
    r.info.reset();
    const L = LEVELS[this.level];
    if (!L.post || this.forceNoPost) {
      r.toneMappingExposure = this.exposure * (this.exposureMul || 1);
      r.setRenderTarget(null);
      r.autoClear = true;
      r.render(scene, camera);
      if (vmScene) { r.autoClear = false; r.clearDepth(); r.render(vmScene, vmCamera); r.autoClear = true; }
      return;
    }
    r.setRenderTarget(this.rtScene);
    r.autoClear = true;
    r.render(scene, camera);
    if (vmScene) { r.autoClear = false; r.clearDepth(); r.render(vmScene, vmCamera); r.autoClear = true; }

    if (L.bloom) {
      const p = this.prefilterMat.uniforms;
      p.tSrc.value = this.rtScene.texture;
      p.uTexel.value.set(1 / this.pw, 1 / this.ph);
      this._pass(this.prefilterMat, this.rtA);
      const b = this.blurMat.uniforms;
      b.tSrc.value = this.rtA.texture; b.uDir.value.set(1 / this.rtA.width, 0); this._pass(this.blurMat, this.rtB);
      b.tSrc.value = this.rtB.texture; b.uDir.value.set(0, 1 / this.rtA.height); this._pass(this.blurMat, this.rtA);
      const c = this.copyMat.uniforms;
      c.tSrc.value = this.rtA.texture; c.uTexel.value.set(1 / this.rtA.width, 1 / this.rtA.height);
      this._pass(this.copyMat, this.rtC);
      b.tSrc.value = this.rtC.texture; b.uDir.value.set(1 / this.rtC.width, 0); this._pass(this.blurMat, this.rtD);
      b.tSrc.value = this.rtD.texture; b.uDir.value.set(0, 1 / this.rtC.height); this._pass(this.blurMat, this.rtC);
    }
    const f = this.fx;
    f.tScene.value = this.rtScene.texture;
    f.tBloomA.value = this.rtA.texture;
    f.tBloomB.value = this.rtC.texture;
    f.uUseBloom.value = L.bloom ? 1 : 0;
    f.uExposure.value = this.exposure * (this.exposureMul || 1);
    f.uTime.value = time % 100;
    this._pass(this.finalMat, null);
  }
}
