import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { PainterlyRenderer } from '../src/PainterlyRenderer.js';
import { screenVertex, softPresentationFragment } from '../src/paintShaders.js';

const assert = (value, message) => { if (!value) throw new Error(message); };
const renderer = new THREE.WebGLRenderer();
renderer.setPixelRatio(2); renderer.setSize(128, 128);
const errors = [];
renderer.debug.onShaderError = (gl, program) => errors.push(gl.getProgramInfoLog(program));
const coarse = 16, size = 128, bytes = new Uint8Array(coarse * coarse * 4);
for (let y = 0; y < coarse; y++) for (let x = 0; x < coarse; x++) {
  const value = x > y ? 224 : 32;
  bytes.set([value, value, value, 255], (y * coarse + x) * 4);
}
const texture = new THREE.DataTexture(bytes, coarse, coarse);
texture.minFilter = texture.magFilter = THREE.LinearFilter;
texture.needsUpdate = true;
const output = new THREE.WebGLRenderTarget(size, size, { depthBuffer: false });
const material = new THREE.ShaderMaterial({ vertexShader: screenVertex, fragmentShader: softPresentationFragment,
  uniforms: { tPainting: { value: texture }, uPaintResolution: { value: new THREE.Vector2(coarse, coarse) } },
  depthTest: false, depthWrite: false, toneMapped: false });
const quad = new FullScreenQuad(material);
const read = target => {
  const pixels = new Uint8Array(target.width * target.height * 4);
  renderer.readRenderTargetPixels(target, 0, 0, target.width, target.height, pixels); return pixels;
};
const scene = new THREE.Scene(); scene.background = new THREE.Color('#edeae3');
const surface = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.MeshStandardMaterial({ color: '#c5ad79' }));
const sun = new THREE.DirectionalLight(0xffffff, 3); sun.position.z = 4;
scene.add(surface, sun, sun.target);
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10); camera.position.z = 4;
const painter = new PainterlyRenderer(renderer, scene, { paintScale: 0.75, maxPaintSize: 960 });
try {
  renderer.setRenderTarget(output); quad.render(renderer);
  const reconstructed = read(output);
  let maxStep = 0, fractionalEdgePixels = 0;
  for (let y = 16; y < size - 16; y++) for (let x = 16; x < size - 17; x++) {
    const index = (y * size + x) * 4, value = reconstructed[index];
    maxStep = Math.max(maxStep, Math.abs(value - reconstructed[index + 4]));
    assert(value >= 32 && value <= 224, 'Reconstruction rings beyond the original pigment range');
    if (value > 40 && value < 216) fractionalEdgePixels++;
  }
  assert(maxStep < 30 && fractionalEdgePixels > 500, `Coarse diagonal still has hard texel steps: ${maxStep}`);
  assert(reconstructed[(32 * size + 96) * 4] === 224, 'Softening changed a quiet light interior');
  assert(reconstructed[(96 * size + 32) * 4] === 32, 'Softening changed a quiet dark interior');
  // A Retina display must not multiply the expensive paint workload.
  painter.setSize(1280, 800);
  assert(painter.paint.width === 960 && painter.paint.height === 600, 'Paint workload follows Retina density');
  painter.setSize(4000, 2400);
  assert(painter.paint.width === 960 && painter.paint.height === 576, 'Large display bypasses paint budget');
  assert(painter.resolution.x === 4000 && painter.patches.resolution.x === 4000, 'Brush size no longer uses CSS pixels');
  painter.setSize(128, 128);
  const transport = painter.highlightTransport.render.bind(painter.highlightTransport);
  let transportCalls = 0;
  painter.highlightTransport.render = (...args) => { transportCalls++; return transport(...args); };
  painter.render(scene, camera);
  assert(transportCalls === 0, 'Disabled highlight still traces reflections and bounce');
  assert(read(painter.getLayer('highlight').target).every((v, i) => i % 4 !== 3 || v === 0), 'Disabled startup overlay is not transparent');
  painter.setLayerOptions('highlight', { enabled: true });
  painter.render(scene, camera);
  assert(transportCalls === 1 && read(painter.getLayer('highlight').target).some((v, i) => i % 4 === 3 && v > 0), 'Re-enabling highlights does not restore real paint');
  painter.setLayerOptions('highlight', { enabled: false });
  painter.render(scene, camera);
  assert(transportCalls === 1, 'Disabling highlights continues transport work');
  assert(read(painter.getLayer('highlight').target).every((v, i) => i % 4 !== 3 || v === 0), 'Disabled overlay keeps stale highlight paint');
  assert(new Set(Object.values(painter.layers).map(l => l.texture)).size === 4, 'Optimization merged the editable lighting layers');
  assert(errors.length === 0, `Shader compilation failed: ${errors.join('; ')}`);
  document.body.dataset.status = 'passed';
  document.querySelector('#results').textContent = `PASS\n${JSON.stringify({maxStep, fractionalEdgePixels,
    paintPixelsAt1280x800: 960 * 600, previousRetinaPaintPixels: 2560 * 1600,
    heavyPixelReduction: '85.94%', disabledTransportSkipped: true, highlightToggleClearsStalePaint: true,
    separateLightingLayers: true, cssBrushScalePreserved: true}, null, 2)}`;
} catch (error) {
  document.body.dataset.status = 'failed'; document.querySelector('#results').textContent = `FAIL: ${error.message}`;
  console.error(error);
} finally {
  painter.dispose(); texture.dispose(); output.dispose(); material.dispose(); quad.dispose();
  surface.geometry.dispose(); surface.material.dispose(); renderer.dispose();
}
