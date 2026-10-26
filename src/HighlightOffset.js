import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { screenVertex } from './paintShaders.js';
import { highlightMaskHelpers } from './HighlightStrokes.js';

// A bounded two-pass Euclidean distance transform of the screen-space mask.
// Horizontal squared distances become vertical disk distances, avoiding square
// dilation and sparse ring samples that miss thin islands or small holes.
export class HighlightOffset {
  constructor(beauty, albedo) {
    this.horizontal = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType, depthBuffer: false,
      minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
    });
    this.target = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
    this.target.texture.name = 'Highlight islands after signed CSS-pixel offset';
    const uniforms = {
      tBeauty: { value: beauty }, tAlbedo: { value: albedo },
      tHorizontal: { value: this.horizontal.texture },
      uThreshold: { value: 0.15 }, uOffset: { value: 0 },
      uTexel: { value: new THREE.Vector2(1, 1) },
      uPixelSize: { value: new THREE.Vector2(1, 1) },
    };
    const material = fragmentShader => new THREE.ShaderMaterial({
      uniforms, vertexShader: screenVertex, fragmentShader,
      depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending,
    });
    this.x = material(/* glsl */ `
      uniform sampler2D tBeauty;
      uniform sampler2D tAlbedo;
      uniform float uThreshold;
      uniform float uOffset;
      uniform vec2 uTexel;
      uniform vec2 uPixelSize;
      varying vec2 vUv;
      ${highlightMaskHelpers}
      void main() {
        float wanted = uOffset > 0.0 ? 1.0 : 0.0;
        float nearest = 10000.0;
        int reach = int(ceil(abs(uOffset) / uPixelSize.x)) + 1;
        for (int x = -reach; x <= reach; x++) {
          vec2 uv = vUv + vec2(float(x) * uTexel.x, 0.0);
          if (abs(highlightCoverage(uv) - wanted) < 0.5) {
            float distance = float(x) * uPixelSize.x;
            nearest = min(nearest, distance * distance);
          }
        }
        gl_FragColor = vec4(nearest, highlightCoverage(vUv), 0.0, 1.0);
      }
    `);
    this.y = material(/* glsl */ `
      uniform sampler2D tHorizontal;
      uniform float uOffset;
      uniform vec2 uTexel;
      uniform vec2 uPixelSize;
      varying vec2 vUv;
      void main() {
        float nearest = 10000.0;
        int reach = int(ceil(abs(uOffset) / uPixelSize.y)) + 1;
        for (int y = -reach; y <= reach; y++) {
          vec2 uv = vUv + vec2(0.0, float(y) * uTexel.y);
          float dx = uv.y < 0.0 || uv.y > 1.0
            ? (uOffset < 0.0 ? 0.0 : 10000.0) : texture2D(tHorizontal, uv).r;
          float dy = float(y) * uPixelSize.y;
          nearest = min(nearest, dx + dy * dy);
        }
        // Pixel-center distances are adjusted to the mask boundary. Only the
        // final subpixel strip is softened, rather than blurring the region.
        float pixel = min(uPixelSize.x, uPixelSize.y);
        float distance = max(0.0, sqrt(nearest) - pixel * 0.5);
        float radius = abs(uOffset);
        float edge = smoothstep(radius - pixel * 0.5, radius + pixel * 0.5, distance);
        float original = texture2D(tHorizontal, vUv).g;
        float coverage = uOffset > 0.0 ? max(original, 1.0 - edge) : min(original, edge);
        gl_FragColor = vec4(vec3(coverage), 1.0);
      }
    `);
    this.quad = new FullScreenQuad(this.x);
  }

  setSize(width, height, cssWidth, cssHeight) {
    this.horizontal.setSize(width, height); this.target.setSize(width, height);
    this.x.uniforms.uTexel.value.set(1 / width, 1 / height);
    this.x.uniforms.uPixelSize.value.set(cssWidth / width, cssHeight / height);
  }

  render(renderer, threshold, offset, beauty, albedo) {
    const uniforms = this.x.uniforms;
    uniforms.uThreshold.value = threshold;
    uniforms.uOffset.value = offset;
    uniforms.tBeauty.value = beauty; uniforms.tAlbedo.value = albedo;
    renderer.setRenderTarget(this.horizontal); this.quad.material = this.x; this.quad.render(renderer);
    renderer.setRenderTarget(this.target); this.quad.material = this.y; this.quad.render(renderer);
  }

  dispose() {
    this.horizontal.dispose(); this.target.dispose();
    this.x.dispose(); this.y.dispose(); this.quad.dispose();
  }
}
