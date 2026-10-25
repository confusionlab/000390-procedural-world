import * as THREE from 'three';
import { PigmentPatches } from '../src/PigmentPatches.js';
import { createBrushAtlas, createStrokeStamp } from '../src/brushAtlas.js';

const density = new URLSearchParams(location.search).get('density') === '2' ? 2 : 1;
const cssSize = 256, size = cssSize * density;
const renderer = new THREE.WebGLRenderer(); renderer.setPixelRatio(density); renderer.setSize(cssSize, cssSize);
const errors = [];
renderer.debug.onShaderError = (gl, program) => errors.push(gl.getProgramInfoLog(program));
const brush = createBrushAtlas(), stamp = createStrokeStamp();
const patches = new PigmentPatches(brush, stamp); patches.setSize(cssSize, cssSize, density);
const colors = [[0.76, 0.80, 0.82], [0.20, 0.28, 0.32]]; patches.setPalette(colors);
const bytes = new Uint8Array(size * size * 4);
const lines = [{ y: 20, width: 2 }, { y: 65, width: 3 }, { y: 110, width: 5 }, { y: 155, width: 6.5 }, { y: 200, width: 8 }];
for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
  const stripe = x >= 16 * density && x < 240 * density
    && lines.some(line => Math.abs((y + 0.5) / density - (line.y + x / density * 0.125)) < line.width / 2);
  bytes.set([...colors[stripe ? 1 : 0].map(c => Math.round(c * 255)), 255], (y * size + x) * 4);
}
const input = new THREE.DataTexture(bytes, size, size); input.needsUpdate = true;
const output = new THREE.WebGLRenderTarget(size, size, { depthBuffer: false });
const results = [];
try {
  for (const vertical of [false, true]) for (const reverseOrder of [false, true]) {
    // Same rasterized ribbons, with their order and orientation changed. A
    // later background pigment must not stamp opaque gaps over a dark line.
    const data = new Uint8Array(bytes.length);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const from = ((vertical ? x : y) * size + (vertical ? y : x)) * 4;
      data.set(bytes.subarray(from, from + 4), (y * size + x) * 4);
    }
    input.image.data = data; input.needsUpdate = true;
    patches.setPalette(reverseOrder ? [...colors].reverse() : colors);
    for (const width of [6, 12]) for (const edgeTexture of [0, 1]) {
      patches.setOptions({ width, edgeTexture }); patches.render(renderer, input, output);
      const pixels = new Uint8Array(bytes.length);
      renderer.readRenderTargetPixels(output, 0, 0, size, size, pixels);
      if (errors.length) throw new Error(`Shader compilation failed: ${errors.join('; ')}`);
      if (Math.abs(pixels[(8 * density * size + 8 * density) * 4] - colors[0][0] * 255) > 4) throw new Error('Quiet background pigment was changed');
      for (const line of lines) {
        let gaps = 0;
        for (let x = 32 * density; x < 224 * density; x++) {
          const center = Math.floor((line.y + x / density * 0.125) * density);
          let covered = false;
          for (let y = center - 5 * density; y <= center + 5 * density; y++) {
            const index = ((vertical ? x : y) * size + (vertical ? y : x)) * 4;
            if (pixels[index] < 100) covered = true;
          }
          if (!covered) gaps++;
        }
        results.push({ lineWidth: line.width, brushWidth: width, vertical, reverseOrder, edgeTexture, gaps });
      }
    }
  }
  const failed = results.filter(r => r.gaps > 0);
  document.body.dataset.status = failed.length ? 'failed' : 'passed';
  document.querySelector('#results').textContent = JSON.stringify({ passed: !failed.length, density, results }, null, 2);
} catch (error) {
  document.body.dataset.status = 'failed';
  document.querySelector('#results').textContent = `FAIL: ${error.message}`;
  console.error(error);
} finally { patches.dispose(); renderer.dispose(); brush.dispose(); stamp.dispose(); input.dispose(); output.dispose(); }
