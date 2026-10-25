import * as THREE from 'three';
import { PigmentPatches } from '../src/PigmentPatches.js';
import { createBrushAtlas, createStrokeStamp } from '../src/brushAtlas.js';

const size = 240;
const renderer = new THREE.WebGLRenderer();
renderer.setSize(size, size);
const errors = [];
renderer.debug.onShaderError = (gl, program) => errors.push(gl.getProgramInfoLog(program));
const brush = createBrushAtlas();
const stroke = createStrokeStamp();
const patches = new PigmentPatches(brush, stroke);
patches.setSize(size, size);
const colors = [[0.18, 0.28, 0.3], [0.78, 0.46, 0.2], [0.9, 0.86, 0.72]];
patches.setPalette(colors);
const bytes = new Uint8Array(size * size * 4);
for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
  let id = 0;
  if (y >= 40 && y < 112 && ((x >= 40 && x < 104) || (x >= 136 && x < 200))) id = 1;
  if (Math.hypot(x - 120, y - 176) < 28) id = 2;
  bytes.set([...colors[id].map(value => Math.round(value * 255)), 255], (y * size + x) * 4);
}
const input = new THREE.DataTexture(bytes, size, size);
input.needsUpdate = true;
const output = new THREE.WebGLRenderTarget(size, size, { depthBuffer: false });
const read = target => {
  const data = new Uint8Array(target.width * target.height * 4);
  renderer.readRenderTargetPixels(target, 0, 0, target.width, target.height, data);
  return data;
};
const at = (data, x, y, channel = 0) => data[(y * size + x) * 4 + channel];
const equal = (a, b) => a.every((value, i) => value === b[i]);
const assert = (condition, message) => { if (!condition) throw new Error(message); };
try {
  patches.setOptions({ width: 0, edgeTexture: 0 });
  patches.render(renderer, input, output);
  const sharp = read(patches.masks[0]);
  const sharpImage = read(output);
  assert(at(sharp, 40, 40, 1) === 255, 'The unrounded control is not a square');
  patches.setOptions({ width: 12 });
  patches.render(renderer, input, output);
  const rounded = read(patches.masks[0]);
  const roundedImage = read(output);
  const identities = read(patches.ids);
  assert(at(identities, 70, 75) === 1 && at(identities, 166, 75) === 1,
    'Disconnected patches of one pigment do not share their pigment batch');
  assert(at(rounded, 40, 40, 1) < 64, 'A finite-width brush left a perfectly sharp convex corner');
  assert(at(rounded, 48, 48, 1) > 240, 'Corner rounding removed the patch interior');
  assert(equal(rounded.slice((75 * size + 65) * 4, (75 * size + 80) * 4),
    sharp.slice((75 * size + 65) * 4, (75 * size + 80) * 4)), 'Rounding changed the quiet patch interior');
  let roundedPixels = 0;
  for (let i = 1; i < sharp.length; i += 4) if (Math.abs(sharp[i] - rounded[i]) > 20) roundedPixels++;
  assert(roundedPixels > 20, 'Brush width does not affect patch geometry');
  assert(!equal(sharpImage, roundedImage), 'The painted image does not use the rounded masks');
  for (const [x, y, id] of [[20, 180, 0], [70, 75, 1], [120, 176, 2]]) {
    for (let c = 0; c < 3; c++) assert(Math.abs(at(roundedImage, x, y, c) - colors[id][c] * 255) < 3,
      'A patch interior mixes unrelated pigments or adds excessive grain');
  }
  patches.setOptions({ edgeTexture: 1 });
  patches.render(renderer, input, output);
  const bristled = read(output);
  assert(equal(rounded, read(patches.masks[0])), 'Bristles changed the finite-width geometry mask');
  assert(equal(identities, read(patches.ids)), 'Bristles changed the pigment identities');
  let edgePixels = 0;
  let farPixels = 0;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = (y * size + x) * 4;
    if (Math.abs(bristled[i] - roundedImage[i]) <= 2) continue;
    edgePixels++;
    let boundary = false;
    for (let dy = -12; dy <= 12 && !boundary; dy += 2) for (let dx = -12; dx <= 12; dx += 2) {
      const xx = THREE.MathUtils.clamp(x + dx, 0, size - 1);
      const yy = THREE.MathUtils.clamp(y + dy, 0, size - 1);
      if (at(identities, xx, yy) !== at(identities, x, y)) { boundary = true; break; }
    }
    if (!boundary) farPixels++;
  }
  assert(edgePixels > 30, 'Pigment contours do not have their own brush treatment');
  assert(farPixels === 0, 'Contour strokes cover the quiet patch interiors');
  patches.render(renderer, input, output);
  assert(equal(bristled, read(output)), 'Pigment patches move while resting');
  patches.batches.reverse();
  patches.render(renderer, input, output);
  const reversed = read(output);
  assert(!equal(bristled, reversed), 'Pigment draw order has no effect on overlapping edges');
  assert(equal(rounded, read(patches.masks[0])), 'Paint order changed the patch geometry');
  assert(errors.length === 0, `Shader compilation failed: ${errors.join('; ')}`);
  const result = { pigmentBatches: 3, disconnectedSamePigment: true, roundedPixels,
    originalCorner: at(sharp, 40, 40, 1), roundedCorner: at(rounded, 40, 40, 1),
    contourStrokePixels: edgePixels, changesInQuietInteriors: farPixels,
    orderedOverlap: true, stableAtRest: true, separateMasks: true };
  document.body.dataset.status = 'passed';
  document.querySelector('#results').textContent = `PASS\n${JSON.stringify(result, null, 2)}`;
  console.info('Screen-space pigment patch checks passed', result);
} catch (error) {
  document.body.dataset.status = 'failed';
  document.querySelector('#results').textContent = `FAIL: ${error.message}`;
  console.error(error);
} finally {
  patches.dispose();
  brush.dispose(); stroke.dispose(); input.dispose(); output.dispose(); renderer.dispose();
}
