import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { PainterlyRenderer } from '../src/PainterlyRenderer.js';

// A hard cast-shadow step on one flat receiving plane. The input pigment
// already contains that sharp edge, just as the kitchen's lit base does.
const size = 192;
const renderer = new THREE.WebGLRenderer();
renderer.setSize(size, size);
const scene = new THREE.Scene();
scene.background = new THREE.Color('#edeae3');
const plane = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.MeshStandardMaterial({ color: '#e4dfcf' }));
scene.add(plane, new THREE.HemisphereLight(0xffffff, 0x999999, 2));
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
camera.position.z = 3;
const painter = new PainterlyRenderer(renderer, scene, { paintPatches: false });
painter.setSize(size, size);
const textures = [];
const fixture = pixel => {
  const bytes = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) bytes.set(pixel(x, y), (y * size + x) * 4);
  const texture = new THREE.DataTexture(bytes, size, size);
  texture.needsUpdate = true;
  textures.push(texture);
  return { bytes, texture };
};
const paint = fixture(x => x < size / 2 ? [65, 76, 86, 0] : [188, 178, 151, 255]);
const mask = fixture(x => [128, 128, 255, x < size / 2 ? 255 : 0]);
const equal = (a, b) => a.every((v, i) => v === b[i]);
const assert = (value, message) => { if (!value) throw new Error(message); };
const read = target => {
  const bytes = new Uint8Array(target.width * target.height * 4);
  renderer.readRenderTargetPixels(target, 0, 0, target.width, target.height, bytes);
  return bytes;
};
let quad;
try {
  painter.render(scene, camera);
  const base = read(painter.paint);
  const others = ['occlusion', 'tonalShadow', 'highlight'].map(name => read(painter.getLayer(name).target));
  const layer = painter.getLayer('castShadow');
  layer.material.uniforms.tPaint.value = paint.texture;
  layer.material.uniforms.tGeometry.value = mask.texture;
  quad = new FullScreenQuad(layer.material);
  const draw = () => {
    renderer.setRenderTarget(layer.target);
    quad.render(renderer);
    return read(layer.target);
  };
  let activePaint = paint;
  const composite = rgba => rgba.map((v, i) => i % 4 === 3 ? 255
    : Math.round(activePaint.bytes[i] * (1 - rgba[i - i % 4 + 3] / 255) + v * rgba[i - i % 4 + 3] / 255));
  painter.setLayerOptions('castShadow', { edgeWidth: 0 });
  const hard = composite(draw());
  painter.setLayerOptions('castShadow', { edgeWidth: 8 });
  const layerPixels = draw();
  const painted = composite(layerPixels);
  let changed = 0;
  let outside = 0;
  let hardJump = 0;
  let brushJump = 0;
  for (let y = 16; y < size - 16; y++) for (let x = 16; x < size - 16; x++) {
    const i = (y * size + x) * 4;
    if (Math.abs(painted[i] - hard[i]) > 2) {
      changed++;
      if (Math.abs(x + 0.5 - size / 2) > 9) outside++;
    }
    if (x === size / 2 - 1) {
      hardJump += Math.abs(hard[i] - hard[i + 4]);
      brushJump += Math.abs(painted[i] - painted[i + 4]);
    }
  }
  assert(changed > 100, 'The base lighting still has an untouched hard shadow edge');
  assert(outside === 0, 'Edge paint changed the quiet shadow or light interiors');
  assert(brushJump < hardJump * 0.8, `Edge paint did not break up the sharp shadow cut: ratio ${brushJump / hardJump}, changed ${changed}`);
  assert(equal(layerPixels, draw()), 'Shadow edges change while resting');
  painter.setLayerOptions('castShadow', { edgeStrength: 0 });
  assert(equal(hard, composite(draw())), 'Zero edge paint does not recover the original cast layer');
  // Rotate a known shadow 90 degrees. The painted contour should rotate
  // with it, including the longitudinal brush footprint, rather than keeping
  // a fixed screen direction. Use a whole number of stroke-anchor cells.
  painter.setLayerOptions('castShadow', { edgeStrength: 1, brushSize: 1, blockSize: size / 8 / 0.45 });
  const vertical = composite(draw());
  const horizontalPaint = fixture((x, y) => y < size / 2 ? [65, 76, 86, 0] : [188, 178, 151, 255]);
  const horizontalMask = fixture((x, y) => [128, 128, 255, y < size / 2 ? 255 : 0]);
  layer.material.uniforms.tPaint.value = horizontalPaint.texture;
  layer.material.uniforms.tGeometry.value = horizontalMask.texture;
  activePaint = horizontalPaint;
  const horizontal = composite(draw());
  let rotationError = 0;
  let rotationSamples = 0;
  for (let y = 20; y < size - 20; y++) for (let x = size / 2 - 5; x < size / 2 + 5; x++) {
    const oldIndex = (y * size + x) * 4;
    const rotatedIndex = (x * size + size - 1 - y) * 4;
    for (let channel = 0; channel < 3; channel++) {
      rotationError += Math.abs(vertical[oldIndex + channel] - horizontal[rotatedIndex + channel]);
      rotationSamples++;
    }
  }
  rotationError /= rotationSamples;
  assert(rotationError < 2, `Strokes do not turn with a rotated contour: error ${rotationError}`);
  const inCircle = (x, y) => Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) < 52;
  const circlePaint = fixture((x, y) => inCircle(x, y) ? [65, 76, 86, 0] : [188, 178, 151, 255]);
  const circleMask = fixture((x, y) => [128, 128, 255, inCircle(x, y) ? 255 : 0]);
  layer.material.uniforms.tPaint.value = circlePaint.texture;
  layer.material.uniforms.tGeometry.value = circleMask.texture;
  activePaint = circlePaint;
  painter.setLayerOptions('castShadow', { edgeWidth: 0 });
  const hardCircle = composite(draw());
  painter.setLayerOptions('castShadow', { edgeWidth: 8 });
  const brushedCircle = composite(draw());
  const sectors = new Array(8).fill(0);
  for (let y = 16; y < size - 16; y++) for (let x = 16; x < size - 16; x++) {
    const i = (y * size + x) * 4;
    if (Math.abs(hardCircle[i] - brushedCircle[i]) <= 2) continue;
    const dx = x + 0.5 - size / 2;
    const dy = y + 0.5 - size / 2;
    assert(Math.abs(Math.hypot(dx, dy) - 52) < 10, 'Curved strokes escaped the contour');
    const sector = Math.floor((Math.atan2(dy, dx) + Math.PI) / (Math.PI * 2) * 8) % 8;
    sectors[sector]++;
  }
  assert(sectors.every(count => count > 20), 'The brush treatment misses a direction of the curved contour');
  assert(equal(brushedCircle, composite(draw())), 'Curved contour strokes move at rest');
  activePaint = paint;
  layer.material.uniforms.tPaint.value = paint.texture;
  layer.material.uniforms.tGeometry.value = mask.texture;
  const checkSeam = (uniform, texture, message) => {
    const previous = layer.material.uniforms[uniform].value;
    layer.material.uniforms[uniform].value = texture;
    painter.setLayerOptions('castShadow', { edgeWidth: 0, edgeStrength: 1 });
    const clean = draw();
    painter.setLayerOptions('castShadow', { edgeWidth: 8 });
    assert(equal(clean, draw()), message);
    layer.material.uniforms[uniform].value = previous;
  };
  const normalSeam = fixture(x => x < size / 2 ? [128, 128, 255, 255] : [255, 128, 128, 0]);
  checkSeam('tGeometry', normalSeam.texture, 'Edge paint crosses an unrelated receiving plane');
  const colorSeam = fixture(x => x < size / 2 ? [80, 100, 120, 255] : [180, 160, 120, 255]);
  checkSeam('tAlbedo', colorSeam.texture, 'Edge paint crosses a material color seam');
  painter.setLayerOptions('castShadow', { edgeStrength: 1, enabled: false });
  assert(draw().every((v, i) => i % 4 !== 3 || v === 0), 'Disabling cast paint leaves an edge overlay');
  assert(equal(base, read(painter.paint)), 'Edge paint changed the base pigment target');
  ['occlusion', 'tonalShadow', 'highlight'].forEach((name, i) => {
    assert(equal(others[i], read(painter.getLayer(name).target)), `Edge paint changed ${name}`);
  });
  const result = { changedEdgePixels: changed, changesOutsideEdge: outside,
    hardCutContrastRatio: Number((brushJump / hardJump).toFixed(3)),
    contourRotationError: Number(rotationError.toFixed(3)), curvedContourSectors: sectors, stableAtRest: true,
    zeroRecoversOriginal: true, surfaceSeamsPreserved: true, independentLayer: true };
  document.body.dataset.status = 'passed';
  document.querySelector('#results').textContent = `PASS\n${JSON.stringify(result, null, 2)}`;
  console.info('Painted cast-shadow edge checks passed', result);
} catch (error) {
  document.body.dataset.status = 'failed';
  document.querySelector('#results').textContent = `FAIL: ${error.message}`;
  console.error(error);
} finally {
  quad?.dispose();
  painter.dispose();
  textures.forEach(texture => texture.dispose());
  plane.geometry.dispose();
  plane.material.dispose();
  renderer.dispose();
}
