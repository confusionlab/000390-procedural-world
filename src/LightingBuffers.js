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
    this.geometry.texture.name = 'View normals RGB / cast-shadow coverage A';
    this.occlusion.texture.name = 'Denoised ambient visibility: white = open';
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
      tNoise: { value: this.noise }, radius: { value: 0.45 }, thickness: { value: 0.65 },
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
    this.quad = new FullScreenQuad();
    this.visibilityOverrides = [];
    scene.traverse(object => {
      if (object.userData.aoOnly) this.visibilityOverrides.push({ object, visible: true });
      else if (object.userData.paintGlass || object.userData.aoSkip) this.visibilityOverrides.push({ object, visible: false });
    });
  }

  setSize(width, height) {
    // Half CSS resolution, independently of device DPR. Brush layers are drawn
    // at CSS resolution later, so phone GPUs avoid full-resolution AO sampling.
    const scale = Math.min(0.5, 960 / width, 640 / height);
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    for (const target of [this.geometry, this.rawAO, this.occlusion]) target.setSize(w, h);
    this.aoMaterial.uniforms.resolution.value.set(w, h);
    this.denoiseMaterial.uniforms.resolution.value.set(w, h);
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
  }

  dispose() {
    for (const target of [this.geometry, this.rawAO, this.occlusion]) target.dispose();
    this.geometry.depthTexture.dispose();
    for (const material of [this.geometryMaterial, this.aoMaterial, this.denoiseMaterial]) material.dispose();
    this.noise.dispose();
    this.quad.dispose();
  }
}
