import * as THREE from 'three';
import { beveledBoxGeometry } from '../src/bevelGeometry.js';
import { PainterlyRenderer } from '../src/PainterlyRenderer.js';

const assert = (condition, message) => { if (!condition) throw new Error(message); };
const equal = (a, b) => a.every((v, i) => v === b[i]);
const renderer = new THREE.WebGLRenderer(); renderer.setSize(192, 192);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
const errors = [];
renderer.debug.onShaderError = (gl, program) => errors.push(gl.getProgramInfoLog(program));
const scene = new THREE.Scene(); scene.background = new THREE.Color('#edeae3');
const material = new THREE.MeshStandardMaterial({ color: '#c2b38c', roughness: 1 });
const geometry = beveledBoxGeometry(2, 1, 1, 0.12);
const mesh = new THREE.Mesh(geometry, material); mesh.castShadow = mesh.receiveShadow = true; scene.add(mesh);
const sun = new THREE.DirectionalLight(0xffffff, 4); sun.position.set(0, 0, 5); sun.castShadow = true;
sun.shadow.mapSize.set(512, 512); sun.shadow.normalBias = 0.001; scene.add(sun, sun.target);
const camera = new THREE.OrthographicCamera(-1.5, 1.5, 1.5, -1.5, 0.1, 30);
camera.position.set(4, 2, 5); camera.lookAt(0, 0, 0);
const painter = new PainterlyRenderer(renderer, scene); painter.setSize(192, 192);
const read = target => {
  const bytes = new Uint8Array(target.width * target.height * 4);
  renderer.readRenderTargetPixels(target, 0, 0, target.width, target.height, bytes); return bytes;
};
const measure = point => {
  const p = new THREE.Vector3(...point).project(camera);
  const x = Math.floor((p.x * 0.5 + 0.5) * 192), y = Math.floor((p.y * 0.5 + 0.5) * 192);
  const data = new Uint16Array(4);
  renderer.readRenderTargetPixels(painter.bevelValues.measurement, x, y, 1, 1, data);
  return [...data].map(THREE.DataUtils.fromHalfFloat);
};
try {
  painter.render(scene, camera);
  assert(errors.length === 0, `Shader error: ${errors}`);
  const corner = [0.965, 0, 0.465];
  const frontLight = measure(corner);
  assert(frontLight[3] > 0.9 && frontLight[0] < -0.05, `Bevel should be darker than front: ${frontLight}`);
  assert(measure([0, 0, 0.5])[3] === 0, 'Broad flat face is tagged as bevel');
  sun.position.set(5, 0, 0); renderer.shadowMap.needsUpdate = true; painter.render(scene, camera);
  const sideLight = measure(corner);
  assert(sideLight[0] > 0.1, `Turning light toward bevel did not brighten it: ${sideLight}`);
  const rawBase = read(painter.paint), patchedBase = read(painter.patchedBase);
  const layers = Object.fromEntries(Object.keys(painter.layers).map(key => [key, read(painter.getLayer(key).target)]));
  const ao = read(painter.lighting.occlusion);
  const changedBase = read(painter.bevelValues.target);
  painter.setOptions({ bevelContrast: 0 }); painter.render(scene, camera);
  assert(equal(read(painter.bevelValues.target), patchedBase), 'Zero contrast does not recover base exactly');
  assert(!equal(changedBase, patchedBase), 'Bevel lighting was flattened by pigment patches');
  assert(equal(rawBase, read(painter.paint)) && equal(patchedBase, read(painter.patchedBase)), 'Bevel contrast modifies pigment classification');
  assert(equal(ao, read(painter.lighting.occlusion)), 'Bevel contrast changes physical AO');
  for (const key of Object.keys(layers)) assert(equal(layers[key], read(painter.getLayer(key).target)), `Bevel contrast changes ${key}`);
  const blocker = new THREE.Mesh(new THREE.BoxGeometry(0.1, 4, 1.5), material);
  blocker.position.set(2, 0, 0.465); blocker.castShadow = true; scene.add(blocker);
  renderer.shadowMap.needsUpdate = true; painter.render(scene, camera);
  const blocked = measure(corner);
  assert(blocked[3] > 0.9 && Math.abs(blocked[0]) < 0.01, `Occluded sun leaves false bevel light or hides receiver: ${blocked}`);
  scene.remove(blocker); sun.intensity = 0; renderer.shadowMap.needsUpdate = true; painter.render(scene, camera);
  const noLight = measure(corner);
  assert(Math.abs(noLight[0]) < 0.001, 'Bevel glows without any light source');
  painter.setOptions({ bevelContrast: 1 });
  mesh.geometry = new THREE.BoxGeometry(2, 1, 1);
  sun.intensity = 4; renderer.shadowMap.needsUpdate = true; painter.render(scene, camera);
  assert(equal(read(painter.bevelValues.target), read(painter.patchedBase)), 'Untagged geometry gets outlines');
  geometry.computeBoundingBox(); const bounds = geometry.boundingBox.getSize(new THREE.Vector3());
  assert(bounds.distanceTo(new THREE.Vector3(2, 1, 1)) < 0.00001, 'Bevel changed the box bounds');
  assert(errors.length === 0, `Shader error: ${errors}`);
  window.__bevelResult = { passed: true, frontLightDelta: frontLight[0], sideLightDelta: sideLight[0],
    blockedDelta: blocked[0], noLightDelta: noLight[0], noFlatFaceOutlines: true,
    survivesPigmentPatches: true, zeroRecoversBase: true, independentAOAndLightingLayers: true };
  document.querySelector('#results').textContent = JSON.stringify(window.__bevelResult, null, 2);
} catch (error) {
  window.__bevelResult = { passed: false, error: error.message, shaderErrors: errors };
  document.querySelector('#results').textContent = JSON.stringify(window.__bevelResult, null, 2); console.error(error);
} finally { painter.dispose(); renderer.dispose(); }
