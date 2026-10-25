import * as THREE from 'three';
import { PainterlyRenderer } from '../src/PainterlyRenderer.js';

const width = 128, height = 96;
const renderer = new THREE.WebGLRenderer(); renderer.setSize(width, height);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
const errors = [];
renderer.debug.onShaderError = (gl, program) => errors.push(gl.getProgramInfoLog(program));
const scene = new THREE.Scene(); scene.background = new THREE.Color('#edeae3');
const material = new THREE.MeshStandardMaterial({ color: '#c5ad79', roughness: 1 });
const receiver = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), material);
receiver.receiveShadow = true; scene.add(receiver);
const blocker = new THREE.Mesh(new THREE.BoxGeometry(0.075, 3, 0.1), material);
blocker.position.set(-0.6, 0, 1); blocker.rotation.z = 0.19;
blocker.castShadow = true; blocker.receiveShadow = true; scene.add(blocker);
const sun = new THREE.DirectionalLight('#ffffff', 4); sun.position.set(-4, 0, 5);
sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024); sun.shadow.normalBias = 0.001;
scene.add(sun, sun.target);
const camera = new THREE.OrthographicCamera(-1, 1, 0.75, -0.75, 0.1, 20);
camera.position.z = 4;
// Optional native-density mode still works; the app uses coarse paint instead.
const painter = new PainterlyRenderer(renderer, scene, { paintPatches: false, paintScale: 2 });
painter.setLayerOptions('highlight', { enabled: true, reflectionStrength: 0, bounceStrength: 0, matteStrength: 1, opacity: 1 });
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const read = target => {
  const data = new Uint8Array(target.width * target.height * 4);
  renderer.readRenderTargetPixels(target, 0, 0, target.width, target.height, data); return data;
};
const raw = {};
try {
  for (const ratio of [1, 2]) {
    renderer.setPixelRatio(ratio); painter.setSize(width, height);
    renderer.shadowMap.needsUpdate = true; painter.render(scene, camera);
    raw[ratio] = read(painter.paint);
    for (const target of [painter.beauty, painter.albedo, painter.paint, painter.patchedBase,
      painter.patches.ids, ...painter.patches.masks, painter.bevelValues.target,
      painter.lighting.geometry, painter.highlightTransport.target, ...Object.values(painter.layers).map(l => l.target)]) {
      assert(target.width === width * ratio && target.height === height * ratio, `${target.texture.name} uses a coarse boundary grid at DPR ${ratio}`);
    }
    assert(painter.lighting.occlusion.width === width / 2 && painter.highlightGuide.width === width / 2,
      'Expensive broad AO/bounce integration grew with display density');
    assert(painter.resolution.x === width && painter.patches.resolution.x === width,
      'Brush coordinates changed from CSS pixels to physical pixels');
    assert(painter.patches.round.uniforms.uPixelSize.value === 1 / ratio, 'Thin-ribbon sampling is not aligned to actual ID texels');
  }
  const target = painter.highlightTransport.target;
  const radiance = new Uint16Array(target.width * target.height * 4);
  renderer.readRenderTargetPixels(target, 0, 0, target.width, target.height, radiance, 0, 1);
  const albedo = read(painter.albedo), highlights = read(painter.getLayer('highlight').target);
  let lit = 0, shadow = 0, droppedLitPixels = 0, paintedShadowPixels = 0;
  for (let i = 0; i < albedo.length; i += 4) {
    if (albedo[i + 3] < 254) continue;
    const energy = THREE.DataUtils.fromHalfFloat(radiance[i]) * 0.2126
      + THREE.DataUtils.fromHalfFloat(radiance[i + 1]) * 0.7152
      + THREE.DataUtils.fromHalfFloat(radiance[i + 2]) * 0.0722;
    if (energy > 0.25) { lit++; if (highlights[i + 3] < 10) droppedLitPixels++; }
    if (energy < 0.00001) { shadow++; if (highlights[i + 3] > 1) paintedShadowPixels++; }
  }
  assert(lit > 1000 && shadow > 100, `Calibration lacks lit and shadowed pixels: ${lit}/${shadow}`);
  assert(droppedLitPixels === 0, `Coarse highlight gate drops ${droppedLitPixels} native lit pixels`);
  assert(paintedShadowPixels === 0, `Highlight paint leaks into ${paintedShadowPixels} physical shadow pixels`);
  let error = 0, count = 0;
  // Downsample only for this measurement: the actual renderer has no final
  // blur. The brush field in a uniformly lit region must keep its screen phase.
  for (let y = 20; y < 75; y++) for (let x = 100; x < 115; x++) {
    const low = raw[1][(y * width + x) * 4];
    let high = 0;
    for (let yy = 0; yy < 2; yy++) for (let xx = 0; xx < 2; xx++) high += raw[2][(((y * 2 + yy) * width * 2) + x * 2 + xx) * 4] / 4;
    error += Math.abs(low - high); count++;
  }
  const brushPhaseError = error / count;
  assert(brushPhaseError < 1, `Display density changed the brush scale/phase: ${brushPhaseError}`);
  assert(errors.length === 0, `Shader compilation failed: ${errors.join('; ')}`);
  document.body.dataset.status = 'passed';
  document.querySelector('#results').textContent = `PASS\n${JSON.stringify({
    nativeBoundaries: true, aoAndBounceRemainCoarse: true, lit, shadow,
    droppedLitPixels, paintedShadowPixels, brushPhaseError, separatePaintLayers: true,
  }, null, 2)}`;
} catch (error) {
  document.body.dataset.status = 'failed';
  document.querySelector('#results').textContent = `FAIL: ${error.message}`; console.error(error);
} finally {
  painter.dispose(); renderer.dispose(); material.dispose();
  receiver.geometry.dispose(); blocker.geometry.dispose(); sun.shadow.dispose();
}
