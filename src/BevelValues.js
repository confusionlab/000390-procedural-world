import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { screenVertex } from './paintShaders.js';

// Preserve a chamfer's diffuse value after palette simplification, before AO
// and highlight overlays. Only explicitly tagged bevel geometry contributes.
export class BevelValues {
  constructor() {
    this.strength = 1;
    this.measurement = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 2 });
    this.target = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
    this.measurement.texture.name = 'Bevel diffuse difference / incident light / reference light / coverage';
    this.target.texture.name = 'Base pigment with preserved bevel values, before AO';
    this.material = new THREE.ShaderMaterial({
      lights: true, toneMapped: false, blending: THREE.NoBlending,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.lights]),
      vertexShader: /* glsl */ `
        #include <common>
        #include <shadowmap_pars_vertex>
        attribute float bevelWeight;
        attribute vec3 bevelReferenceNormal;
        varying float vBevel;
        varying vec3 vNormal;
        varying vec3 vReference;
        void main() {
          vec3 transformedNormal = normalMatrix * normal;
          vNormal = normalize(transformedNormal);
          vReference = normalize(normalMatrix * bevelReferenceNormal);
          vBevel = bevelWeight;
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
        varying float vBevel;
        varying vec3 vNormal;
        varying vec3 vReference;
        float energy(vec3 color) { return dot(color, vec3(0.2126, 0.7152, 0.0722)); }
        void main() {
          if (vBevel < 0.001) { gl_FragColor = vec4(0.0); return; }
          vec3 n = normalize(vNormal), ref = normalize(vReference);
          float actual = 0.0, reference = 0.0;
          #if NUM_DIR_LIGHTS > 0
            #pragma unroll_loop_start
            for (int i = 0; i < NUM_DIR_LIGHTS; i++) {
              {
              float visibility = 1.0;
              #if defined(USE_SHADOWMAP) && (UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS)
                DirectionalLightShadow shadow = directionalLightShadows[i];
                visibility = receiveShadow ? getShadow(directionalShadowMap[i], shadow.shadowMapSize,
                  shadow.shadowIntensity, shadow.shadowBias, shadow.shadowRadius, vDirectionalShadowCoord[i]) : 1.0;
              #endif
              float light = energy(directionalLights[i].color) * visibility;
              actual += light * max(dot(n, directionalLights[i].direction), 0.0);
              reference += light * max(dot(ref, directionalLights[i].direction), 0.0);
              }
            }
            #pragma unroll_loop_end
          #endif
          #if NUM_HEMI_LIGHTS > 0
            #pragma unroll_loop_start
            for (int i = 0; i < NUM_HEMI_LIGHTS; i++) {
              {
              float sky = energy(hemisphereLights[i].skyColor);
              float ground = energy(hemisphereLights[i].groundColor);
              actual += mix(ground, sky, dot(n, hemisphereLights[i].direction) * 0.5 + 0.5);
              reference += mix(ground, sky, dot(ref, hemisphereLights[i].direction) * 0.5 + 0.5);
              }
            }
            #pragma unroll_loop_end
          #endif
          float difference = clamp((actual - reference) / (0.5 + actual + reference) * 1.4, -0.28, 0.28);
          gl_FragColor = vec4(difference, actual, reference, vBevel);
        }
      `,
    });
    this.material.defaultAttributeValues.bevelWeight = [0];
    this.material.defaultAttributeValues.bevelReferenceNormal = [0, 0, 1];
    this.paint = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false,
      uniforms: { tBase: { value: null }, tBevel: { value: this.measurement.texture }, uStrength: { value: 1 } },
      vertexShader: screenVertex,
      fragmentShader: /* glsl */ `
        uniform sampler2D tBase;
        uniform sampler2D tBevel;
        uniform float uStrength;
        varying vec2 vUv;
        void main() {
          vec4 base = texture2D(tBase, vUv);
          vec4 bevel = texture2D(tBevel, vUv);
          // Quiet pigment is retained. No outline, extra grain, thresholded AO,
          // or invented white edge; the sign follows received diffuse light.
          float difference = bevel.r * bevel.a * uStrength;
          gl_FragColor = vec4(clamp(base.rgb * (1.0 + difference), 0.0, 1.0), base.a);
        }
      `,
    });
    this.quad = new FullScreenQuad(this.paint);
  }

  setSize(width, height, pixelRatio = 1) {
    this.measurement.setSize(Math.round(width * pixelRatio), Math.round(height * pixelRatio));
    this.target.setSize(Math.round(width * pixelRatio), Math.round(height * pixelRatio));
  }

  render(renderer, scene, camera, input) {
    const override = scene.overrideMaterial, background = scene.background;
    const hidden = [];
    try {
      scene.overrideMaterial = this.material;
      scene.background = null;
      scene.traverse(object => {
        if (object.userData.paintGlass || object.userData.aoOnly || object.userData.paintGround) {
          hidden.push([object, object.visible]); object.visible = false;
        }
      });
      renderer.setClearColor(0, 0);
      renderer.setRenderTarget(this.measurement);
      renderer.render(scene, camera);
    } finally {
      scene.overrideMaterial = override;
      scene.background = background;
      hidden.forEach(([object, visible]) => { object.visible = visible; });
    }
    this.paint.uniforms.tBase.value = input;
    this.paint.uniforms.uStrength.value = this.strength;
    renderer.setRenderTarget(this.target);
    this.quad.render(renderer);
    return this.target.texture;
  }

  dispose() {
    this.measurement.dispose(); this.target.dispose();
    this.material.dispose(); this.paint.dispose(); this.quad.dispose();
  }
}
