import * as THREE from 'three';
import { createRoomShell, addWindowDaylight } from '../src/roomShell.js';

// Render the actual envelope from above onto a neutral floor. Blocking a window
// or removing the roof must change the light, independently of the paint filter.
const renderer = new THREE.WebGLRenderer();
const size = 160;
renderer.setSize(size, size);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
const scene = new THREE.Scene();
const materials = Object.fromEntries(['cream', 'plaster', 'wallTop', 'stone', 'blind']
  .map(name => [name, new THREE.MeshStandardMaterial({ color: '#ddd4bb' })]));
const shell = createRoomShell(materials);
scene.add(shell.group);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(7.7, 6.35),
  new THREE.MeshStandardMaterial({ color: new THREE.Color(0.35, 0.35, 0.35), roughness: 1 }));
floor.rotation.x = -Math.PI / 2;
floor.position.set(-0.5, 0, 0.1);
floor.receiveShadow = true;
scene.add(floor);
const daylight = addWindowDaylight(scene, renderer);
const { sun, sky } = daylight;
// Smaller maps keep the checks lightweight; the scene, ray directions, and
// shadow-casting materials are the same as the kitchen's production lighting.
sun.shadow.mapSize.set(1024, 1024);
sky.shadow.mapSize.set(512, 512);
const camera = new THREE.OrthographicCamera(-4.35, 3.35, 3.175, -3.175, 0.1, 20);
camera.position.set(0, 10, 0.1);
camera.up.set(0, 0, -1);
camera.lookAt(0, 0, 0.1);
camera.updateMatrixWorld();
const target = new THREE.WebGLRenderTarget(size, size);
const render = () => { renderer.setRenderTarget(target); renderer.render(scene, camera); };
const sample = point => {
  const projected = point.clone().project(camera);
  const pixel = new Uint8Array(4);
  renderer.readRenderTargetPixels(target,
    Math.round((projected.x * 0.5 + 0.5) * (size - 1)),
    Math.round((projected.y * 0.5 + 0.5) * (size - 1)), 1, 1, pixel);
  return [...pixel].slice(0, 3);
};
const brightness = color => color[0] * 0.2126 + color[1] * 0.7152 + color[2] * 0.0722;
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const blocker = new THREE.Mesh(new THREE.BoxGeometry(2.45, 1.72, 0.16), materials.plaster);
blocker.position.set(1.63, 2.01, -3.03);
blocker.castShadow = true;

try {
  const direction = sun.target.position.clone().sub(sun.position).normalize();
  const entry = new THREE.Vector3(1.1, 1.75, -3.03);
  const patch = entry.clone().addScaledVector(direction, -entry.y / direction.y);
  const underRoof = new THREE.Vector3(-3.3, 0, 2.4);
  render();
  const open = sample(patch);
  const roofOn = sample(underRoof);

  scene.add(blocker);
  render();
  const closed = sample(patch);
  assert(brightness(open) > brightness(closed) * 3, 'Covering the window did not remove its direct sun patch');
  scene.remove(blocker);

  shell.ceiling.castShadow = false;
  render();
  const roofOff = sample(underRoof);
  assert(brightness(roofOff) > brightness(roofOn) * 3, 'The ceiling is not blocking the overhead sunlight');
  shell.ceiling.castShadow = true;

  for (const pane of shell.panes) {
    assert(pane.material.transparent && !pane.castShadow, 'Glazing blocks daylight');
    pane.visible = false;
  }
  render();
  const noGlass = sample(patch);
  assert(open.every((value, i) => Math.abs(value - noGlass[i]) <= 1), 'The clear panes changed the sun reaching the floor');

  const read = () => {
    const pixels = new Uint8Array(size * size * 4);
    renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels);
    return pixels;
  };
  const beforeRotation = read(), originalPosition = sun.position.clone();
  const originalSkyPosition = sky.position.clone(), originalSkyStrength = sky.intensity;
  // Match production's frozen shadow maps: a control edit must invalidate them.
  renderer.shadowMap.autoUpdate = false;
  daylight.setOptions({ rotation: 35 });
  assert(renderer.shadowMap.needsUpdate, 'Sun rotation did not invalidate cached shadow maps');
  render();
  const afterRotation = read();
  const rotatedPixels = beforeRotation.reduce((n, value, i) => n + (i % 4 < 3 && Math.abs(value - afterRotation[i]) > 5 ? 1 : 0), 0);
  assert(rotatedPixels > 100, 'Sun rotation did not move the window lighting');
  assert(sun.position.y === originalPosition.y, 'Horizontal rotation changed sun height');
  daylight.setOptions({ rotation: 0, strength: 0 });
  render();
  const sunOff = sample(patch);
  assert(brightness(open) > brightness(sunOff) * 3, 'Sun strength zero did not remove direct sunlight');
  assert(sky.position.equals(originalSkyPosition) && sky.intensity === originalSkyStrength, 'Sun controls changed the separate skylight');
  daylight.setOptions({ strength: 7.5 });
  assert(sun.position.distanceTo(originalPosition) < 1e-10, 'Zero rotation did not recover the original sun direction');

  const insideRay = new THREE.Raycaster(new THREE.Vector3(-0.5, 1.5, 0.1), new THREE.Vector3(0, 1, 0));
  const outsideRay = new THREE.Raycaster(new THREE.Vector3(-0.5, 5, 0.1), new THREE.Vector3(0, -1, 0));
  assert(insideRay.intersectObject(shell.ceiling).length > 0, 'The ceiling cannot be seen from inside');
  assert(outsideRay.intersectObject(shell.ceiling).length === 0, 'The ceiling hides the overhead cutaway');

  const results = { openWindow: open, coveredWindow: closed, ceilingOn: roofOn, ceilingOff: roofOff,
    clearGlass: noGlass, rotatedPixels, sunOff, skylightUnchanged: true,
    ceilingVisibleInside: true, cutawayVisibleAbove: true };
  document.body.dataset.status = 'passed';
  document.querySelector('#results').textContent = `PASS\n${JSON.stringify(results, null, 2)}`;
  console.info('Window and ceiling lighting checks passed', results);
} catch (error) {
  document.body.dataset.status = 'failed';
  document.querySelector('#results').textContent = `FAIL: ${error.message}`;
  console.error(error);
} finally {
  target.dispose();
  blocker.geometry.dispose();
  const geometries = new Set();
  const usedMaterials = new Set();
  scene.traverse(object => {
    if (object.geometry) geometries.add(object.geometry);
    if (object.material) usedMaterials.add(object.material);
    if (object.isLight && object.shadow) object.shadow.dispose();
  });
  for (const geometry of geometries) geometry.dispose();
  for (const material of usedMaterials) material.dispose();
  renderer.dispose();
}
