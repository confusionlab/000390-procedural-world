import * as THREE from 'three';
import { ContourResolve } from '../src/ContourResolve.js';
const width = 128, height = 96;
const renderer = new THREE.WebGLRenderer(); renderer.setSize(width, height);
const errors = []; renderer.debug.onShaderError = (gl, program) => errors.push(gl.getProgramInfoLog(program));
const target = new THREE.WebGLRenderTarget(width, height, { depthBuffer: false });
const masks = new ContourResolve({ packedMasks: true }), strokes = new ContourResolve();
const data = new Uint8Array(width * height * 4);
for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
  const inside = y + 0.5 < 24 + x * 0.125;
  data.set([inside ? 255 : 0, inside ? 0 : 255, 255, 0], (y * width + x) * 4);
}
const texture = new THREE.DataTexture(data, width, height); texture.minFilter = texture.magFilter = THREE.LinearFilter; texture.needsUpdate = true;
const assert = (value, message) => { if (!value) throw new Error(message); };
const read = () => { const bytes = new Uint8Array(data.length); renderer.readRenderTargetPixels(target, 0, 0, width, height, bytes); return bytes; };
const roughness = bytes => {
  const edge = Array.from({length: width}, (_, x) => {let sum = 0; for (let y = 0; y < height; y++) sum += bytes[(y * width + x) * 4] / 255; return sum;});
  let energy = 0; for (let x = 8; x < width - 8; x++) energy += (edge[x - 1] - 2 * edge[x] + edge[x + 1]) ** 2;
  return energy;
};
try {
  masks.render(renderer, texture, target); const resolved = read();
  const before = roughness(data), after = roughness(resolved);
  assert(after < before * 0.5, `Contour still follows coarse staircase: ${before} -> ${after}`);
  let complementError = 0;
  for (let i = 0; i < resolved.length; i += 4) {
    complementError = Math.max(complementError, Math.abs(resolved[i] + resolved[i + 1] - 255));
    assert(resolved[i + 2] === 255 && resolved[i + 3] === 0, 'Packed membership channels contaminated one another');
  }
  assert(complementError <= 1, 'Neighboring pigments no longer share their boundary');
  // The raw shadow shader writes premultiplied color before interpolation.
  // Reconstruction must retain the pigment at partially covered edges.
  for (let i = 0; i < data.length; i += 4) { const alpha = data[i]; data.set(alpha ? [80, 120, 160, alpha] : [0, 0, 0, 0], i); }
  texture.needsUpdate = true; strokes.render(renderer, texture, target); const painted = read();
  let fringeError = 0;
  for (let i = 0; i < painted.length; i += 4) if (painted[i + 3] > 2) {
    fringeError = Math.max(fringeError, Math.abs(painted[i] - 80), Math.abs(painted[i + 1] - 120), Math.abs(painted[i + 2] - 160));
  }
  assert(fringeError <= 1, `Hidden RGB made a fringe: ${fringeError}`);
  assert(errors.length === 0, `Shader compilation failed: ${errors.join('; ')}`);
  document.body.dataset.status = 'passed'; document.querySelector('#results').textContent = `PASS\n${JSON.stringify({before,after,staircaseReduction:1-after/before,complementError,fringeError,unchangedResolution:[width,height]},null,2)}`;
} catch (error) { document.body.dataset.status = 'failed'; document.querySelector('#results').textContent = `FAIL: ${error.message}`; console.error(error); }
finally { masks.dispose(); strokes.dispose(); texture.dispose(); target.dispose(); renderer.dispose(); }
