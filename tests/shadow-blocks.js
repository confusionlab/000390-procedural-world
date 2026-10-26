import * as THREE from 'three';
import { PainterlyRenderer } from '../src/PainterlyRenderer.js';

// Controlled fields isolate the two reported problems: a narrow corner line,
// and a smooth AO gradient that previously became three contour bands.
const size = 192;
const renderer = new THREE.WebGLRenderer();
renderer.setSize(size, size);
const scene = new THREE.Scene();
scene.background = new THREE.Color('#edeae3');
const material = new THREE.MeshStandardMaterial({ color: '#e4dfcf', roughness: 1 });
const plane = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), material);
plane.receiveShadow = true;
scene.add(plane);
const light = new THREE.DirectionalLight('#ffffff', 4);
light.position.z = 3;
scene.add(light);
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
camera.position.z = 3;
const painter = new PainterlyRenderer(renderer, scene, { paintPatches: false });
painter.setSize(size, size);
const textures = [];
const field = (width, height, value) => {
  const bytes = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    bytes[i] = bytes[i + 1] = bytes[i + 2] = bytes[i + 3] = value(x, y);
  }
  const texture = new THREE.DataTexture(bytes, width, height);
  texture.needsUpdate = true;
  textures.push(texture);
  return texture;
};
const read = target => {
  const bytes = new Uint8Array(target.width * target.height * 4);
  renderer.readRenderTargetPixels(target, 0, 0, target.width, target.height, bytes);
  return bytes;
};
const equal = (a, b) => a.every((value, i) => value === b[i]);
const assert = (condition, message) => { if (!condition) throw new Error(message); };

try {
  painter.render(scene, camera);
  const line = field(size, size, x => Math.abs(x - size / 2) < 3 ? 80 : 255);
  const lighting = painter.lighting;
  lighting.setOcclusionOptions(1.05, 0);
  lighting.renderWash(renderer, camera, line);
  const narrow = read(lighting.wash);
  lighting.setOcclusionOptions(1.05, 36);
  lighting.renderWash(renderer, camera, line);
  const broad = read(lighting.wash);
  const count = bytes => bytes.filter((value, i) => i % 4 === 0 && value > 16).length;
  const narrowArea = count(narrow);
  const broadArea = count(broad);
  assert(broadArea > narrowArea * 3, 'The broad wash does not spread beyond the narrow AO source');
  assert(broad[0] === 0, 'The wash filled the whole image instead of staying near the source');

  const layer = painter.getLayer('occlusion');
  const gradient = field(size, size, (x, y) => Math.round(y / (size - 1) * 255));
  const flatBrush = field(1, 1, () => 128);
  // A flat atlas removes fine grain so we can measure the actual block shapes.
  layer.material.uniforms.tOcclusion = { value: gradient };
  layer.material.uniforms.tBrush = { value: flatBrush };
  painter.setLayerOptions('occlusion', { opacity: 1, spill: 0, blockSize: 32, strokeBlend: 0, textureStrength: 1 });
  painter.render(scene, camera);
  const first = read(layer.target);
  const base = read(painter.paint);
  const others = ['castShadow', 'tonalShadow', 'highlight'].map(name => read(painter.getLayer(name).target));
  const values = new Set();
  let sameNeighbors = 0;
  let neighborCount = 0;
  let rowTransitions = 0;
  for (let y = 10; y < size - 10; y++) for (let x = 10; x < size - 11; x++) {
    const i = (y * size + x) * 4 + 3;
    values.add(first[i]);
    if (first[i] === first[i + 4]) sameNeighbors++;
    neighborCount++;
    if (y === size / 2 && first[i] !== first[i + 4]) rowTransitions++;
  }
  const flatFraction = sameNeighbors / neighborCount;
  assert(values.size > 12, 'The shadow still collapses to a few global coverage bands');
  assert(flatFraction > 0.85, 'Coverage varies per pixel instead of holding a value inside each block');
  assert(rowTransitions >= 3 && rowTransitions < 20, 'A vertical AO gradient did not produce independent blocks across the screen');
  painter.render(scene, camera);
  assert(equal(first, read(layer.target)), 'The block shapes move at rest');
  painter.setLayerOptions('occlusion', { seed: 71 });
  painter.render(scene, camera);
  const changed = read(layer.target);
  let different = 0;
  for (let i = 3; i < first.length; i += 4) if (first[i] !== changed[i]) different++;
  assert(different > size * size * 0.2, 'The block seed does not vary the individual strokes');
  assert(equal(base, read(painter.paint)), 'Changing a block seed changed the base paint');
  ['castShadow', 'tonalShadow', 'highlight'].forEach((name, i) => {
    assert(equal(others[i], read(painter.getLayer(name).target)), `Changing AO blocks changed ${name}`);
  });

  // Now paint the same guide with actual overlapping bristle impressions.
  // Measure at the former polygon cuts, not arbitrary grain inside a stroke.
  painter.setLayerOptions('occlusion', { seed: 19, strokeBlend: 1 });
  painter.render(scene, camera);
  const blended = read(layer.target);
  let edgeCount = 0;
  let hardDifference = 0;
  let blendedDifference = 0;
  const blendedValues = new Set();
  for (let y = 10; y < size - 10; y++) for (let x = 10; x < size - 11; x++) {
    const i = (y * size + x) * 4 + 3;
    blendedValues.add(blended[i]);
    const jump = Math.abs(first[i] - first[i + 4]);
    if (jump > 12) {
      edgeCount++;
      hardDifference += jump;
      blendedDifference += Math.abs(blended[i] - blended[i + 4]);
    }
  }
  assert(edgeCount > 30, 'The control image has no polygon boundaries to compare');
  const edgeRatio = blendedDifference / hardDifference;
  assert(edgeRatio < 0.65, 'Brush overlap did not soften the previous polygon cuts');
  assert(blendedValues.size > values.size, 'The bristle impressions do not produce translucent edge coverage');
  painter.render(scene, camera);
  assert(equal(blended, read(layer.target)), 'Overlapping brush impressions move at rest');
  assert(equal(base, read(painter.paint)), 'Stroke overlap changed the base pigment');
  ['castShadow', 'tonalShadow', 'highlight'].forEach((name, i) => {
    assert(equal(others[i], read(painter.getLayer(name).target)), `Stroke overlap changed ${name}`);
  });
  // Texture gain scales the existing stroke deviations, rather than making
  // the whole AO wash darker. Measure away from clamping at full coverage.
  // Isolate the legacy brush-contrast gain from the separate pigment grain.
  painter.setLayerOptions('occlusion', { stampGrain: 0 });
  const strengths = [];
  for (const textureStrength of [0, 1, 2]) {
    painter.setLayerOptions('occlusion', { textureStrength });
    painter.render(scene, camera);
    strengths.push(read(layer.target));
  }
  let oldContrast = 0;
  let doubleContrast = 0;
  for (let i = 3; i < strengths[0].length; i += 4) {
    if (strengths[0][i] < 40 || strengths[0][i] > 200 || strengths[2][i] < 5 || strengths[2][i] > 250) continue;
    oldContrast += Math.abs(strengths[1][i] - strengths[0][i]);
    doubleContrast += Math.abs(strengths[2][i] - strengths[0][i]);
  }
  const textureGainRatio = doubleContrast / oldContrast;
  assert(oldContrast > 100, 'The brush texture gain has no visible stroke variation to amplify');
  assert(textureGainRatio > 1.85 && textureGainRatio < 2.15, 'The 2x setting does not double brush contrast');
  assert(equal(base, read(painter.paint)), 'AO texture strength changed the base pigment');
  ['castShadow', 'tonalShadow', 'highlight'].forEach((name, i) => {
    assert(equal(others[i], read(painter.getLayer(name).target)), `AO texture strength changed ${name}`);
  });
  // Uniform shade must stay a quiet color mass even where stamps overlap.
  // This catches the mottled and dusty appearance of accumulating every dab.
  const uniformShade = field(1, 1, () => 128);
  layer.material.uniforms.tOcclusion = { value: uniformShade };
  painter.render(scene, camera);
  const uniform = read(layer.target);
  const alphas = [];
  for (let y = 10; y < size - 10; y++) for (let x = 10; x < size - 10; x++) {
    alphas.push(uniform[(y * size + x) * 4 + 3]);
  }
  const mean = alphas.reduce((sum, value) => sum + value, 0) / alphas.length;
  const deviation = Math.sqrt(alphas.reduce((sum, value) => sum + (value - mean) ** 2, 0) / alphas.length);
  assert(mean > 100, 'Quiet shading was achieved by removing the shadows');
  assert(deviation < 1, 'Overlapping stamps introduce noise into a uniformly shaded area');
  const result = { narrowArea, broadArea, spreadRatio: Number((broadArea / narrowArea).toFixed(2)),
    blockAlphaValues: values.size, flatNeighborFraction: Number(flatFraction.toFixed(3)),
    rowTransitions, seedChangedPixels: different, blendedAlphaValues: blendedValues.size,
    formerEdgeContrastRatio: Number(edgeRatio.toFixed(3)),
    uniformShadowDeviation: Number(deviation.toFixed(3)),
    textureGainRatio: Number(textureGainRatio.toFixed(3)),
    stableAtRest: true, otherLayersUnchanged: true };
  document.body.dataset.status = 'passed';
  document.querySelector('#results').textContent = `PASS\n${JSON.stringify(result, null, 2)}`;
  console.info('Broad shadow block checks passed', result);
} catch (error) {
  document.body.dataset.status = 'failed';
  document.querySelector('#results').textContent = `FAIL: ${error.message}`;
  console.error(error);
} finally {
  for (const texture of textures) texture.dispose();
  painter.dispose();
  plane.geometry.dispose();
  material.dispose();
  renderer.dispose();
}
