import * as THREE from 'three';
import { PainterlyRenderer } from '../src/PainterlyRenderer.js';

const size = 224;
const renderer = new THREE.WebGLRenderer();
renderer.setSize(size, size);
const shaderErrors = [];
renderer.debug.onShaderError = (gl, program) => shaderErrors.push(gl.getProgramInfoLog(program));
const scene = new THREE.Scene();
scene.background = new THREE.Color('#edeae3');
const material = new THREE.MeshStandardMaterial({ color: '#cf8b42', roughness: 0.8 });
const cube = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), material);
cube.name = 'highlight-cube';
scene.add(cube, new THREE.HemisphereLight(0xffffff, 0x777777, 0.5));
const sun = new THREE.DirectionalLight(0xffffff, 4);
sun.position.set(-3, 5, 4);
scene.add(sun, sun.target);
const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 30);
camera.position.set(4, 3, 6);
camera.lookAt(0, 0, 0);
const painter = new PainterlyRenderer(renderer, scene);
painter.setSize(size, size);
painter.setLayerOptions('highlight', { surfaceStrength: 0, spill: 0, accentFrequency: 0 });
const read = target => {
  const bytes = new Uint8Array(target.width * target.height * 4);
  renderer.readRenderTargetPixels(target, 0, 0, target.width, target.height, bytes);
  return bytes;
};
const equal = (a, b) => a.every((value, i) => value === b[i]);
const countAlpha = pixels => pixels.filter((value, i) => i % 4 === 3 && value > 8).length;
const energy = (pixels, channel) => pixels.reduce((sum, value, i) => sum + (i % 4 === channel ? value : 0), 0);
const assert = (condition, message) => { if (!condition) throw new Error(message); };
try {
  painter.render(scene, camera);
  const guide = read(painter.highlightGuide);
  const physical = read(painter.getLayer('highlight').target);
  const calculatedPixels = countAlpha(physical);
  assert(energy(guide, 0) > 10000, 'Geometry and light do not create a calculated edge highlight');
  assert(calculatedPixels > 100 && calculatedPixels < size * size * 0.2, 'Calculated edge highlights are missing or cover whole surfaces');
  const center = new THREE.Vector3(0, 0, 1.01).project(camera);
  const cx = Math.round((center.x * 0.5 + 0.5) * (size - 1));
  const cy = Math.round((center.y * 0.5 + 0.5) * (size - 1));
  assert(guide[(cy * size + cx) * 4] < 5, 'A flat face interior is mistaken for an exposed edge');
  sun.position.set(4, -3, -5);
  painter.render(scene, camera);
  assert(!equal(guide, read(painter.highlightGuide)), 'Calculated highlights do not respond to light direction');
  sun.intensity = 0;
  painter.render(scene, camera);
  assert(energy(read(painter.highlightGuide), 0) === 0, 'Calculated edge light remains when its source is off');
  assert(countAlpha(read(painter.getLayer('highlight').target)) === 0, 'Unrequested accents remain when calculated light and accents are off');
  const base = read(painter.paint);
  const patched = read(painter.patchedBase);
  const ids = read(painter.patches.ids);
  const otherNames = ['occlusion', 'castShadow', 'tonalShadow'];
  const others = otherNames.map(name => read(painter.getLayer(name).target));
  painter.setLayerOptions('highlight', { accentFrequency: 0.25 });
  painter.render(scene, camera);
  const sparse = countAlpha(read(painter.getLayer('highlight').target));
  painter.setLayerOptions('highlight', { accentFrequency: 1 });
  painter.render(scene, camera);
  const accents = read(painter.getLayer('highlight').target);
  const frequent = countAlpha(accents);
  assert(sparse > 10 && frequent > sparse * 1.3, 'Accent frequency does not add more reasonable edge strokes');
  assert(equal(base, read(painter.paint)) && equal(patched, read(painter.patchedBase)) && equal(ids, read(painter.patches.ids)),
    'Highlight settings changed the base pigment or patch identities');
  otherNames.forEach((name, i) => assert(equal(others[i], read(painter.getLayer(name).target)), `Highlight settings changed ${name}`));
  let bright = 0;
  let tinted = 0;
  let blueSum = 0;
  let inkCount = 0;
  for (let i = 0; i < accents.length; i += 4) if (accents[i + 3] > 20) {
    assert(Math.max(accents[i], accents[i + 1], accents[i + 2]) < 253, 'Highlights use clipped pure-white paint');
    if (Math.max(accents[i], accents[i + 1], accents[i + 2]) > 220) bright++;
    if (Math.max(accents[i], accents[i + 1], accents[i + 2]) - Math.min(accents[i], accents[i + 1], accents[i + 2]) > 12) tinted++;
    blueSum += accents[i + 2]; inkCount++;
  }
  assert(bright > 50 && tinted > 50, 'Highlight strokes are not bright tinted paint');
  painter.render(scene, camera);
  assert(equal(accents, read(painter.getLayer('highlight').target)), 'Highlight strokes move while resting');
  material.color.set('#428bcf');
  painter.albedoScene.getObjectByName('highlight-cube').material.color.copy(material.color);
  painter.render(scene, camera);
  const cool = read(painter.getLayer('highlight').target);
  let coolBlue = 0;
  let coolCount = 0;
  for (let i = 0; i < cool.length; i += 4) if (cool[i + 3] > 20) { coolBlue += cool[i + 2]; coolCount++; }
  assert(coolBlue / coolCount > blueSum / inkCount + 5, 'Highlight ink does not retain a hint of the material color');
  painter.setLayerOptions('highlight', { enabled: false });
  painter.render(scene, camera);
  assert(countAlpha(read(painter.getLayer('highlight').target)) === 0, 'Disabled highlights retain paint');
  assert(shaderErrors.length === 0, `Highlight shader failed: ${shaderErrors.join('; ')}`);
  const result = { calculatedEdgePixels: calculatedPixels, respondsToLight: true,
    sparseAccentPixels: sparse, frequentAccentPixels: frequent,
    brightTintedPixels: tinted, baseAndOtherLayersUnchanged: true, stableAtRest: true, disabledClearsLayer: true };
  document.body.dataset.status = 'passed';
  document.querySelector('#results').textContent = `PASS\n${JSON.stringify(result, null, 2)}`;
  console.info('Brush highlight checks passed', result);
} catch (error) {
  document.body.dataset.status = 'failed';
  document.querySelector('#results').textContent = `FAIL: ${error.message}`;
  console.error(error);
} finally {
  painter.dispose(); cube.geometry.dispose(); material.dispose(); renderer.dispose();
}
