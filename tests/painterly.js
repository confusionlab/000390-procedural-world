import * as THREE from 'three';
import { PainterlyRenderer } from '../src/PainterlyRenderer.js';

// Real WebGL checks, run at /tests/painterly.html while the Vite server is up.
// The calibration plane isolates paint behavior from the kitchen's geometry.
const results = {};
const size = 128;
const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(size, size);
const shaderErrors = [];
renderer.debug.onShaderError = (gl, program) => shaderErrors.push(gl.getProgramInfoLog(program));
const scene = new THREE.Scene();
scene.background = new THREE.Color('#edeae3');
const material = new THREE.MeshStandardMaterial({ color: '#e4dfcf', roughness: 1 });
const plane = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), material);
scene.add(plane);
const light = new THREE.DirectionalLight('#ffffff', 1);
light.position.set(0, 0, 3);
scene.add(light);
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
camera.position.z = 3;
const painter = new PainterlyRenderer(renderer, scene, { paintPatches: false });
painter.setSize(size, size);
const albedoPlane = painter.albedoScene.children.find(object => object.isMesh);
const readPaint = () => {
  const pixels = new Uint8Array(size * size * 4);
  renderer.readRenderTargetPixels(painter.paint, 0, 0, size, size, pixels);
  return pixels;
};
const assert = (condition, message) => { if (!condition) throw new Error(message); };

try {
  const pixel = new Uint8Array(4);
  results.valueBands = {};
  for (const steps of [3, 4, 6]) {
    painter.setOptions({ steps });
    const bands = new Set();
    for (let i = 0; i <= 40; i++) {
      light.intensity = i * 0.25;
      painter.render(scene, camera);
      renderer.readRenderTargetPixels(painter.paint, 64, 64, 1, 1, pixel);
      bands.add(pixel[3]);
    }
    assert(bands.size === steps, `Expected ${steps} value bands, got ${bands.size}`);
    results.valueBands[steps] = [...bands].sort((a, b) => a - b);
  }
  assert(shaderErrors.length === 0, `Shader compilation failed: ${shaderErrors.join('; ')}`);

  painter.setOptions({ steps: 4 });
  light.intensity = 4;
  painter.render(scene, camera);
  const first = readPaint();
  painter.render(scene, camera);
  // Keep readback outside pixel loops so these checks do not stall the GPU repeatedly.
  function compareWithFirst() {
    const next = readPaint();
    return first.every((value, i) => value === next[i]);
  }
  assert(compareWithFirst(), 'Paint changed between identical frames');
  results.stableAtRest = true;

  camera.position.x = 0.15;
  painter.render(scene, camera);
  assert(compareWithFirst(), 'The brush pattern followed the plane instead of the screen');
  results.anchoredToScreen = true;
  camera.position.x = 0;

  material.color.set('#b9946d');
  albedoPlane.material.color.copy(material.color);
  painter.render(scene, camera);
  const wood = readPaint();
  function textureSignal(pixels) {
    const values = [];
    for (let y = 20; y < 108; y++) for (let x = 20; x < 108; x++) values.push(pixels[(y * size + x) * 4]);
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
    assert(variance > 0.1, 'Pigment has no visible brush variation');
    return values.map(value => (value - mean) / Math.sqrt(variance));
  }
  const creamSignal = textureSignal(first);
  const woodSignal = textureSignal(wood);
  const correlation = creamSignal.reduce((sum, value, i) => sum + value * woodSignal[i], 0) / creamSignal.length;
  assert(Math.abs(correlation) < 0.8, 'Different pigments use the same brush pattern');
  results.pigmentPatternCorrelation = Number(correlation.toFixed(3));

  material.color.set('#e4dfcf');
  albedoPlane.material.color.copy(material.color);
  plane.scale.set(0.25, 0.25, 1);
  albedoPlane.scale.copy(plane.scale);
  const gl = renderer.getContext();
  const readOutput = () => {
    const pixels = new Uint8Array(size * size * 4);
    gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    return pixels;
  };
  results.spill = {};
  for (const [layer, intensity] of [['highlight', 8], ['shadow', 0.1]]) {
    light.intensity = intensity;
    painter.setOptions({ spill: 0 });
    painter.render(scene, camera);
    const clean = readOutput();
    painter.setOptions({ spill: 2 });
    painter.render(scene, camera);
    const spilled = readOutput();
    let outside = 0;
    let far = 0;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      if (x >= 32 && x < 96 && y >= 32 && y < 96) continue;
      const i = (y * size + x) * 4;
      const difference = Math.abs(clean[i] - spilled[i]) + Math.abs(clean[i + 1] - spilled[i + 1]) + Math.abs(clean[i + 2] - spilled[i + 2]);
      if (difference > 6) {
        outside++;
        if (x < 28 || x > 99 || y < 28 || y > 99) far++;
      }
    }
    if (layer === 'highlight') assert(outside === 0, 'Light-driven highlights leak beyond a receiving surface');
    else assert(outside > 0, `${layer} strokes do not spill past the silhouette`);
    assert(far === 0, `${layer} strokes spill farther than four pixels`);
    results.spill[layer] = { outsidePixels: outside, farPixels: far };
  }
  document.body.dataset.status = 'passed';
  document.querySelector('#results').textContent = `PASS\n${JSON.stringify(results, null, 2)}`;
  console.info('Painterly rendering checks passed', results);
} catch (error) {
  document.body.dataset.status = 'failed';
  document.querySelector('#results').textContent = `FAIL: ${error.message}`;
  console.error(error);
} finally {
  painter.dispose();
  plane.geometry.dispose();
  material.dispose();
  renderer.dispose();
}
