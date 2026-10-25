import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { GTAOShader, generateMagicSquareNoise } from 'three/addons/shaders/GTAOShader.js';
import { PoissonDenoiseShader, generatePdSamplePointInitializer } from 'three/addons/shaders/PoissonDenoiseShader.js';

// These are measurement buffers, not painted color: view-space normals + cast
// shadow coverage, depth, then denoised ground-truth ambient occlusion (GTAO).
export class LightingBuffers {
  constructor(scene) {
    this.scene = scene;
    this.geometry = new THREE.WebGLRenderTarget(1, 1, {
      minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
      depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType),
    });
    this.rawAO = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
    this.occlusion = this.rawAO.clone();
    this.washHorizontal = this.rawAO.clone();
    this.wash = this.rawAO.clone();
    this.geometry.texture.name = 'View normals RGB / cast-shadow coverage A';
    this.occlusion.texture.name = 'Denoised ambient visibility: white = open';
    this.wash.texture.name = 'Broad surface-aware occlusion field: white = shaded';
    this.noise = generateMagicSquareNoise();
    this.geometryMaterial = new THREE.ShaderMaterial({
      lights: true, toneMapped: false, blending: THREE.NoBlending,
      defines: { HAS_NORMAL: '' },
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.lights]),
      vertexShader: /* glsl */ `
        #include <common>
        #include <shadowmap_pars_vertex>
        varying vec3 vViewNormal;
        void main() {
          vec3 transformedNormal = normalMatrix * normal;
          vViewNormal = normalize(transformedNormal);
          vec3 transformed = position;
          vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);
          vec4 worldPosition = modelMatrix * vec4(transformed, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <shadowmap_vertex>
        }
      `,
      fragmentShader: /* glsl */ `
        #include <common>
        #include <bsdfs>
        #include <lights_pars_begin>
        #include <shadowmap_pars_fragment>
        varying vec3 vViewNormal;
        void main() {
          vec3 n = normalize(vViewNormal);
          float blocked = 0.0;
          float incoming = 0.0;
          #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
            #pragma unroll_loop_start
            for (int i = 0; i < NUM_DIR_LIGHT_SHADOWS; i++) {
              {
              float weight = max(dot(n, directionalLights[i].direction), 0.0)
                * dot(directionalLights[i].color, vec3(0.2126, 0.7152, 0.0722));
              DirectionalLightShadow shadow = directionalLightShadows[i];
              float visible = receiveShadow ? getShadow(directionalShadowMap[i], shadow.shadowMapSize,
                shadow.shadowIntensity, shadow.shadowBias, shadow.shadowRadius, vDirectionalShadowCoord[i]) : 1.0;
              incoming += weight;
              blocked += weight * (1.0 - visible);
              }
            }
            #pragma unroll_loop_end
          #endif
          gl_FragColor = vec4(n * 0.5 + 0.5, blocked / max(incoming, 0.0001));
        }
      `,
    });

    const material = shader => new THREE.ShaderMaterial({
      name: shader.name, defines: { ...shader.defines },
      uniforms: THREE.UniformsUtils.clone(shader.uniforms),
      vertexShader: shader.vertexShader, fragmentShader: shader.fragmentShader,
      depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false,
    });
    this.aoMaterial = material(GTAOShader);
    Object.assign(this.aoMaterial.uniforms, {
      tNormal: { value: this.geometry.texture }, tDepth: { value: this.geometry.depthTexture },
      tNoise: { value: this.noise }, radius: { value: 1.05 }, thickness: { value: 1.6 },
      distanceFallOff: { value: 0.7 },
    });
    this.denoiseMaterial = material(PoissonDenoiseShader);
    this.denoiseMaterial.defines.SAMPLES = 16;
    this.denoiseMaterial.defines.SAMPLE_VECTORS = generatePdSamplePointInitializer(16, 2, 1);
    Object.assign(this.denoiseMaterial.uniforms, {
      tDiffuse: { value: this.rawAO.texture }, tNormal: { value: this.geometry.texture },
      tDepth: { value: this.geometry.depthTexture }, tNoise: { value: this.noise },
      radius: { value: 6 }, depthPhi: { value: 2 }, normalPhi: { value: 4 }, lumaPhi: { value: 1 },
    });
    this.spreadMaterial = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false,
      uniforms: {
        tSource: { value: this.occlusion.texture }, tDepth: { value: this.geometry.depthTexture },
        tNormal: { value: this.geometry.texture }, uResolution: { value: new THREE.Vector2(1, 1) },
        uInverseProjection: { value: new THREE.Matrix4() }, uAxis: { value: new THREE.Vector2(1, 0) },
        uSpread: { value: 36 }, uVisibilityInput: { value: true },
      },
      vertexShader: GTAOShader.vertexShader,
      fragmentShader: /* glsl */ `
        uniform sampler2D tSource;
        uniform sampler2D tDepth;
        uniform sampler2D tNormal;
        uniform vec2 uResolution;
        uniform mat4 uInverseProjection;
        uniform vec2 uAxis;
        uniform float uSpread;
        uniform bool uVisibilityInput;
        varying vec2 vUv;
        vec3 viewPosition(vec2 uv, float depth) {
          vec4 p = uInverseProjection * vec4(vec3(uv, depth) * 2.0 - 1.0, 1.0);
          return p.xyz / p.w;
        }
        void main() {
          float depth = texture2D(tDepth, vUv).r;
          if (depth >= 1.0) { gl_FragColor = vec4(0.0); return; }
          vec3 normal = normalize(texture2D(tNormal, vUv).rgb * 2.0 - 1.0);
          vec3 position = viewPosition(vUv, depth);
          float broad = 0.0;
          for (int i = -6; i <= 6; i++) {
            float distance = float(i) / 6.0;
            vec2 uv = clamp(vUv + uAxis * distance * uSpread / uResolution, vec2(0.0), vec2(1.0));
            float sampleDepth = texture2D(tDepth, uv).r;
            vec3 sampleNormal = normalize(texture2D(tNormal, uv).rgb * 2.0 - 1.0);
            vec3 delta = viewPosition(uv, sampleDepth) - position;
            float sameSurface = smoothstep(0.88, 0.98, dot(normal, sampleNormal))
              * (1.0 - smoothstep(0.04, 0.18, abs(dot(delta, normal))))
              * (1.0 - step(0.99999, sampleDepth));
            float amount = texture2D(tSource, uv).r;
            if (uVisibilityInput) amount = 1.0 - amount;
            broad = max(broad, amount * exp(-distance * distance * 2.4) * sameSurface);
          }
          gl_FragColor = vec4(vec3(broad), 1.0);
        }
      `,
    });
    this.quad = new FullScreenQuad();
    this.visibilityOverrides = [];
    scene.traverse(object => {
      if (object.userData.aoOnly) this.visibilityOverrides.push({ object, visible: true });
      else if (object.userData.paintGlass || object.userData.aoSkip) this.visibilityOverrides.push({ object, visible: false });
    });
  }

  setSize(width, height, pixelRatio = 1) {
    // Depth/normals/cast-shadow boundaries must resolve the displayed pixels.
    // AO integration and its broad wash can remain at half CSS resolution.
    this.geometry.setSize(Math.round(width * pixelRatio), Math.round(height * pixelRatio));
    const scale = Math.min(0.5, 960 / width, 640 / height);
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    for (const target of [this.rawAO, this.occlusion, this.washHorizontal, this.wash]) target.setSize(w, h);
    this.aoMaterial.uniforms.resolution.value.set(w, h);
    this.denoiseMaterial.uniforms.resolution.value.set(w, h);
    this.spreadMaterial.uniforms.uResolution.value.set(width, height);
  }

  setOcclusionOptions(radius, spread) {
    this.aoMaterial.uniforms.radius.value = radius;
    this.aoMaterial.uniforms.thickness.value = Math.max(0.4, radius * 1.5);
    this.spreadMaterial.uniforms.uSpread.value = spread;
  }

  renderWash(renderer, camera, visibilityTexture = this.occlusion.texture) {
    const u = this.spreadMaterial.uniforms;
    u.uInverseProjection.value.copy(camera.projectionMatrixInverse);
    u.tSource.value = visibilityTexture;
    u.uAxis.value.set(1, 0);
    u.uVisibilityInput.value = true;
    renderer.setRenderTarget(this.washHorizontal);
    this.quad.material = this.spreadMaterial;
    this.quad.render(renderer);
    u.tSource.value = this.washHorizontal.texture;
    u.uAxis.value.set(0, 1);
    u.uVisibilityInput.value = false;
    renderer.setRenderTarget(this.wash);
    this.quad.render(renderer);
  }

  render(renderer, camera) {
    const background = this.scene.background;
    const override = this.scene.overrideMaterial;
    const visibility = this.visibilityOverrides.map(({ object }) => object.visible);
    try {
      this.scene.background = null;
      this.scene.overrideMaterial = this.geometryMaterial;
      this.visibilityOverrides.forEach(({ object, visible }) => { object.visible = visible; });
      renderer.setClearColor(0, 0);
      renderer.setRenderTarget(this.geometry);
      renderer.render(this.scene, camera);
    } finally {
      this.scene.background = background;
      this.scene.overrideMaterial = override;
      this.visibilityOverrides.forEach(({ object }, i) => { object.visible = visibility[i]; });
    }
    const perspective = camera.isPerspectiveCamera ? 1 : 0;
    if (this.aoMaterial.defines.PERSPECTIVE_CAMERA !== perspective) {
      this.aoMaterial.defines.PERSPECTIVE_CAMERA = perspective;
      this.aoMaterial.needsUpdate = true;
    }
    const u = this.aoMaterial.uniforms;
    u.cameraNear.value = camera.near;
    u.cameraFar.value = camera.far;
    u.cameraProjectionMatrix.value.copy(camera.projectionMatrix);
    u.cameraProjectionMatrixInverse.value.copy(camera.projectionMatrixInverse);
    u.cameraWorldMatrix.value.copy(camera.matrixWorld);
    this.denoiseMaterial.uniforms.cameraProjectionMatrixInverse.value.copy(camera.projectionMatrixInverse);
    renderer.setClearColor(0xffffff, 1);
    renderer.setRenderTarget(this.rawAO);
    renderer.clear();
    this.quad.material = this.aoMaterial;
    this.quad.render(renderer);
    renderer.setRenderTarget(this.occlusion);
    this.quad.material = this.denoiseMaterial;
    this.quad.render(renderer);
    this.renderWash(renderer, camera);
  }

  dispose() {
    for (const target of [this.geometry, this.rawAO, this.occlusion, this.washHorizontal, this.wash]) target.dispose();
    this.geometry.depthTexture.dispose();
    for (const material of [this.geometryMaterial, this.aoMaterial, this.denoiseMaterial, this.spreadMaterial]) material.dispose();
    this.noise.dispose();
    this.quad.dispose();
  }
}
