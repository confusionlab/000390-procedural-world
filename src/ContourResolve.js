import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { screenVertex } from './paintShaders.js';

// Reconstruct coverage along its own contour, before the final image exists.
// Packed pigment memberships are filtered as independent scalar fields, never
// as numeric IDs. Lighting input is already premultiplied, so bilinear texture
// reads cannot drag a transparent texel's hidden color into a stroke.
export class ContourResolve {
  constructor({ packedMasks = false } = {}) {
    this.enabled = true;
    this.material = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending,
      uniforms: { tInput: { value: null }, uTexel: { value: new THREE.Vector2() }, uEnabled: { value: true } },
      defines: { PACKED_MASKS: packedMasks ? 1 : 0 },
      vertexShader: screenVertex,
      fragmentShader: /* glsl */ `
        uniform sampler2D tInput;
        uniform vec2 uTexel;
        uniform bool uEnabled;
        varying vec2 vUv;
        vec4 read(vec2 uv) {
          return texture2D(tInput, uv);
        }
        vec4 coverage(vec4 value) {
          #if PACKED_MASKS == 1
            return value;
          #else
            return vec4(value.a);
          #endif
        }
        vec4 ridgeAt(vec4 center, vec4 a, vec4 b) {
          return smoothstep(vec4(0.35), vec4(0.75), min(abs(center - a), abs(center - b)))
            * (1.0 - smoothstep(vec4(0.1), vec4(0.6), abs(a - b)));
        }
        void main() {
          vec4 center = read(vUv);
          vec2 span = uTexel * 2.5;
          vec4 nw = coverage(read(vUv + vec2(-span.x, span.y)));
          vec4 ne = coverage(read(vUv + span));
          vec4 sw = coverage(read(vUv - span));
          vec4 se = coverage(read(vUv + vec2(span.x, -span.y)));
          vec4 gx = (ne + se - nw - sw) * 0.25;
          vec4 gy = (nw + ne - sw - se) * 0.25;
          // A structure tensor works for packed masks even when neighboring
          // pigments have opposite gradients. No arbitrary label has a value.
          float xx = dot(gx, gx), yy = dot(gy, gy), xy = dot(gx, gy);
          #if PACKED_MASKS == 1
            float edge = smoothstep(0.002, 0.035, xx + yy);
            float reach = 3.0;
          #else
            float edge = smoothstep(0.00005, 0.002, xx + yy);
            float reach = 5.0;
          #endif
          vec4 result = center;
          if (uEnabled && edge > 0.0) {
            float angle = 0.5 * atan(2.0 * xy, xx - yy + 0.000001);
            vec2 tangent = vec2(-sin(angle), cos(angle)) * uTexel;
            vec4 along = center * 0.375
              + (read(vUv - tangent * reach * 0.5) + read(vUv + tangent * reach * 0.5)) * 0.25
              + (read(vUv - tangent * reach) + read(vUv + tangent * reach)) * 0.0625;
            result = mix(center, along, edge);
            #if PACKED_MASKS == 1
              // Opposing sides of a thin trim strip can cancel the broad
              // gradient or rotate it toward an unrelated nearby boundary.
              // Preserve those ridges instead of smoothing across their body.
              vec2 dx = vec2(uTexel.x * 3.0, 0.0), dy = vec2(0.0, uTexel.y * 3.0);
              vec4 ridge = max(ridgeAt(center, read(vUv - dx), read(vUv + dx)),
                ridgeAt(center, read(vUv - dy), read(vUv + dy)));
              result = mix(result, center, ridge);
            #endif
          }
          #if PACKED_MASKS == 0
            result.rgb = result.a > 0.00001 ? result.rgb / result.a : vec3(0.0);
          #endif
          gl_FragColor = result;
        }
      `,
    });
    this.quad = new FullScreenQuad(this.material);
  }

  render(renderer, input, output) {
    this.material.uniforms.tInput.value = input;
    this.material.uniforms.uTexel.value.set(1 / output.width, 1 / output.height);
    this.material.uniforms.uEnabled.value = this.enabled;
    renderer.setRenderTarget(output);
    this.quad.render(renderer);
  }

  dispose() { this.material.dispose(); this.quad.dispose(); }
}
