import * as THREE from 'three';
import { PainterlyRenderer } from '../src/PainterlyRenderer.js';

const size = 192;
const renderer = new THREE.WebGLRenderer({ preserveDrawingBuffer: true });
renderer.setSize(size, size);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
const shaderErrors = [];
renderer.debug.onShaderError = (gl, program) => shaderErrors.push(gl.getProgramInfoLog(program));
const scene = new THREE.Scene();
scene.background = new THREE.Color('#edeae3');
const material = new THREE.MeshStandardMaterial({ color: '#e4dfcf', roughness: 1 });
const box = (w, h, d, x, y, z) => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = mesh.receiveShadow = true;
  scene.add(mesh);
  return mesh;
};
box(7, 0.1, 7, 0, -0.05, 0);
box(6, 3, 0.15, 0, 1.5, -2);
box(0.15, 3, 6, 2.5, 1.5, 0);
const occluder = box(1, 1, 1, 0, 0.5, 0);
occluder.name = 'occluder';
scene.add(new THREE.HemisphereLight('#ffffff', '#999999', 1));
const sun = new THREE.DirectionalLight('#ffffff', 4);
sun.position.set(-2, 5, 3);
sun.castShadow = true;
sun.shadow.mapSize.set(512, 512);
scene.add(sun, sun.target);
const camera = new THREE.PerspectiveCamera(48, 1, 0.1, 30);
camera.position.set(2, 5, 5);
camera.lookAt(0, 0.35, 0);
const painter = new PainterlyRenderer(renderer, scene, { paintPatches: false });
painter.setSize(size, size);
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const read = target => {
  const bytes = new Uint8Array(target.width * target.height * 4);
  renderer.readRenderTargetPixels(target, 0, 0, target.width, target.height, bytes);
  return bytes;
};
const equal = (a, b) => a.length === b.length && a.every((value, i) => value === b[i]);
const sample = (point, target, channel = 0) => {
  const p = new THREE.Vector3(...point).project(camera);
  const x = THREE.MathUtils.clamp(Math.round((p.x * 0.5 + 0.5) * (target.width - 1)), 1, target.width - 2);
  const y = THREE.MathUtils.clamp(Math.round((p.y * 0.5 + 0.5) * (target.height - 1)), 1, target.height - 2);
  const bytes = new Uint8Array(36);
  renderer.readRenderTargetPixels(target, x - 1, y - 1, 3, 3, bytes);
  let sum = 0;
  for (let i = channel; i < bytes.length; i += 4) sum += bytes[i];
  return Math.round(sum / 9);
};
const output = () => {
  const bytes = new Uint8Array(size * size * 4);
  renderer.getContext().readPixels(0, 0, size, size, renderer.getContext().RGBA, renderer.getContext().UNSIGNED_BYTE, bytes);
  return bytes;
};

try {
  painter.render(scene, camera);
  assert(shaderErrors.length === 0, `Shader compilation failed: ${shaderErrors.join('; ')}`);
  const masks = {
    cornerVisibility: sample([2.34, 0.005, -1.78], painter.lighting.occlusion),
    contactVisibility: sample([0.6, 0.005, 0.62], painter.lighting.occlusion),
    openVisibility: sample([-1.5, 0.005, 1.8], painter.lighting.occlusion),
    castShadow: sample([0.6, 0.005, -0.8], painter.lighting.geometry, 3),
  };
  assert(masks.cornerVisibility < masks.openVisibility - 20, 'The corner is not more occluded than the open floor');
  assert(masks.contactVisibility < masks.openVisibility - 4, 'The nearby box does not produce contact occlusion');
  assert(masks.castShadow > 200, 'The direct-light shadow mask missed the box shadow');
  occluder.visible = false;
  painter.albedoScene.getObjectByName('occluder').visible = false;
  renderer.shadowMap.needsUpdate = true;
  painter.render(scene, camera);
  const removed = {
    contactVisibility: sample([0.6, 0.005, 0.62], painter.lighting.occlusion),
    castShadow: sample([0.6, 0.005, -0.8], painter.lighting.geometry, 3),
  };
  assert(removed.contactVisibility > masks.contactVisibility + 4, 'Removing the occluder did not release contact shade');
  assert(removed.castShadow < 20, 'A cast shadow remains after removing the occluder');
  occluder.visible = true;
  painter.albedoScene.getObjectByName('occluder').visible = true;
  renderer.shadowMap.needsUpdate = true;
  painter.render(scene, camera);

  const names = Object.keys(painter.layers);
  assert(new Set(names.map(name => painter.getLayer(name).texture)).size === 4, 'Lighting layers share their paint texture');
  const base = read(painter.paint);
  const before = Object.fromEntries(names.map(name => [name, read(painter.getLayer(name).target)]));
  const settings = Object.fromEntries(names.map(name => [name, JSON.stringify(painter.getLayer(name).settings)]));
  const rawAO = read(painter.lighting.occlusion);
  painter.setLayerOptions('occlusion', { opacity: 0.4, tint: '#312f58', brushSize: 2.2, seed: 75 });
  painter.render(scene, camera);
  assert(equal(base, read(painter.paint)), 'Editing a lighting layer changed the base paint');
  assert(equal(rawAO, read(painter.lighting.occlusion)), 'Paint parameters changed the physical occlusion mask');
  assert(!equal(before.occlusion, read(painter.getLayer('occlusion').target)), 'The edited contact layer did not change');
  for (const name of names.filter(name => name !== 'occlusion')) {
    assert(equal(before[name], read(painter.getLayer(name).target)), `Editing contact paint changed the ${name} buffer`);
    assert(settings[name] === JSON.stringify(painter.getLayer(name).settings), `Editing contact paint changed ${name} parameters`);
  }

  const contact = read(painter.getLayer('occlusion').target);
  const withContact = output();
  painter.setLayerOptions('occlusion', { enabled: false });
  painter.render(scene, camera);
  const withoutContact = output();
  let changed = 0;
  let outside = 0;
  for (let i = 0; i < contact.length; i += 4) {
    const delta = Math.abs(withContact[i] - withoutContact[i]) + Math.abs(withContact[i + 1] - withoutContact[i + 1])
      + Math.abs(withContact[i + 2] - withoutContact[i + 2]);
    if (delta > 3) { changed++; if (contact[i + 3] === 0) outside++; }
  }
  assert(changed > 30, 'Contact strokes do not visibly affect the image');
  assert(outside === 0, 'Disabling contact paint changed pixels outside its coverage');
  for (const name of names) painter.setLayerOptions(name, { enabled: false });
  painter.render(scene, camera);
  const baseOnly = output();
  const allTransparent = names.every(name => read(painter.getLayer(name).target).every((value, i) => i % 4 !== 3 || value === 0));
  assert(allTransparent, 'A disabled stroke layer still contains opacity');
  assert(base.every((value, i) => i % 4 === 3 || Math.abs(value - baseOnly[i]) <= 1), 'Disabling every overlay did not recover the base paint');

  // Base pigment patches precede all added lighting. AO changes must never
  // reclassify that base or be quantized by a later pigment pass.
  for (const name of names) painter.setLayerOptions(name, { enabled: true });
  painter.render(scene, camera);
  const legacyComposite = output();
  const beforePatches = names.map(name => read(painter.getLayer(name).target));
  painter.setPatchOptions({ enabled: true });
  painter.render(scene, camera);
  assert(equal(base, read(painter.paint)), 'Pigment patches changed the base paint');
  names.forEach((name, i) => assert(equal(beforePatches[i], read(painter.getLayer(name).target)),
    `Pigment patches changed the editable ${name} layer`));
  const roundedBase = read(painter.patchedBase);
  const pigmentIds = read(painter.patches.ids);
  const pigmentMasks = painter.patches.masks.map(read);
  const contactSettings = { ...painter.getLayer('occlusion').settings };
  painter.setLayerOptions('occlusion', { opacity: 0.93, tint: '#402957', seed: 123, textureStrength: 3 });
  painter.render(scene, camera);
  assert(equal(roundedBase, read(painter.patchedBase)), 'AO paint changed the rounded base pigments');
  assert(equal(pigmentIds, read(painter.patches.ids)), 'AO paint changed pigment classification');
  painter.patches.masks.forEach((target, i) => assert(equal(pigmentMasks[i], read(target)),
    'AO paint changed rounded pigment masks'));
  const overlayOrder = ['tonalShadow', 'castShadow', 'occlusion', 'highlight'];
  const overlays = overlayOrder.map(name => read(painter.getLayer(name).target));
  const composed = output();
  for (let i = 0; i < composed.length; i += 4) for (let c = 0; c < 3; c++) {
    let value = roundedBase[i + c];
    for (const overlay of overlays) value += (overlay[i + c] - value) * overlay[i + 3] / 255;
    assert(Math.abs(value - composed[i + c]) < 2, 'Lighting was processed by pigment painting instead of composed over it');
  }
  painter.setLayerView('base');
  painter.render(scene, camera);
  const outputBase = output();
  assert(roundedBase.every((value, i) => i % 4 === 3 || Math.abs(value - outputBase[i]) <= 1),
    'Base preview includes a lighting overlay');
  painter.setLayerView('composite');
  painter.setLayerOptions('occlusion', contactSettings);
  painter.setPatchOptions({ enabled: false });
  painter.render(scene, camera);
  assert(equal(legacyComposite, output()), 'Disabling pigment patches did not recover the previous composite');

  const results = { masks, removed, independentRGBA: names, baseUnchanged: true, otherLayersUnchanged: true,
    physicalMaskUnchanged: true, contactChangedPixels: changed, changesOutsideMask: outside, disabledRecoversBase: true, pigmentPatchesPreserveLayers: true, aoPreservesBasePatches: true, lightingCompositedAfterPatches: true, basePreviewExcludesAO: true, patchToggleRecoversComposite: true };
  document.body.dataset.status = 'passed';
  document.querySelector('#results').textContent = `PASS\n${JSON.stringify(results, null, 2)}`;
  console.info('Painted lighting layer checks passed', results);
} catch (error) {
  document.body.dataset.status = 'failed';
  document.querySelector('#results').textContent = `FAIL: ${error.message}`;
  console.error(error);
} finally {
  painter.dispose();
  scene.traverse(object => { if (object.geometry) object.geometry.dispose(); });
  material.dispose();
  sun.shadow.dispose();
  renderer.dispose();
}
