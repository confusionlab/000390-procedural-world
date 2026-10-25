import * as THREE from 'three';
import { PainterlyRenderer } from '../src/PainterlyRenderer.js';
import { createRoomShell, addWindowDaylight } from '../src/roomShell.js';

const assert = (condition, message) => { if (!condition) throw new Error(message); };
const equal = (a, b) => a.every((value, i) => value === b[i]);
const read = (renderer, target) => {
  const bytes = new Uint8Array(target.width * target.height * 4);
  renderer.readRenderTargetPixels(target, 0, 0, target.width, target.height, bytes);
  return bytes;
};
const count = (bytes, channel = 3, threshold = 2) => bytes.filter((v, i) => i % 4 === channel && v > threshold).length;
const sample = (renderer, target, camera, point, channel) => {
  const p = point.clone().project(camera);
  const x = THREE.MathUtils.clamp(Math.round((p.x * 0.5 + 0.5) * (target.width - 1)), 1, target.width - 2);
  const y = THREE.MathUtils.clamp(Math.round((p.y * 0.5 + 0.5) * (target.height - 1)), 1, target.height - 2);
  const pixels = new Uint8Array(36);
  renderer.readRenderTargetPixels(target, x - 1, y - 1, 3, 3, pixels);
  return pixels.reduce((sum, value, i) => sum + (i % 4 === channel ? value : 0), 0) / 9;
};
const result = {};
const disposals = [];
function setup(size) {
  const renderer = new THREE.WebGLRenderer();
  renderer.setSize(size, size);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const errors = [];
  renderer.debug.onShaderError = (gl, program) => errors.push(gl.getProgramInfoLog(program));
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#edeae3');
  disposals.push(() => {
    scene.traverse(o => { o.geometry?.dispose(); if (o.isLight) o.shadow?.dispose(); });
    renderer.dispose();
  });
  return { renderer, scene, errors };
}
try {
  // Aligned source/view: a gloss change must change actual material reflection,
  // while a rough ordinary surface must still receive broad diffuse sunlight.
  const { renderer, scene, errors } = setup(128);
  const material = new THREE.MeshStandardMaterial({ color: '#cf8b42', roughness: 0.15 });
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), material); plane.name = 'receiver'; plane.receiveShadow = true;
  const sun = new THREE.DirectionalLight(0xffffff, 2); sun.position.z = 4;
  scene.add(plane, sun, sun.target, new THREE.HemisphereLight(0xffffff, 0x888888, 0.5));
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 20); camera.position.z = 4;
  const painter = new PainterlyRenderer(renderer, scene); painter.setSize(128, 128); disposals.push(() => painter.dispose());
  assert(!painter.getLayer('highlight').settings.enabled, 'Saved preset should start with highlights off');
  painter.render(scene, camera);
  assert(count(read(renderer, painter.getLayer('highlight').target)) === 0, 'Disabled startup highlights still paint');
  painter.setLayerOptions('highlight', { enabled: true });
  painter.render(scene, camera);
  const polished = sample(renderer, painter.highlightGuide, camera, new THREE.Vector3(), 0);
  const polishedArea = count(read(renderer, painter.highlightGuide), 0, 1);
  material.roughness = 0.95;
  painter.render(scene, camera);
  const rough = sample(renderer, painter.highlightGuide, camera, new THREE.Vector3(), 0);
  const roughArea = count(read(renderer, painter.highlightGuide), 0, 1);
  assert(polished > rough * 2, `Roughness does not govern reflection: polished ${polished}, rough ${rough}`);
  assert(roughArea > polishedArea * 2, `Rough reflection is not broader: ${polishedArea} -> ${roughArea}`);
  painter.setLayerOptions('highlight', { reflectionStrength: 0, bounceStrength: 0, matteStrength: 1 });
  painter.render(scene, camera);
  const matte = read(renderer, painter.getLayer('highlight').target);
  assert(count(matte) > 1000, 'Ordinary matte surfaces have no broad lit brushwork');
  let brightTinted = 0;
  for (let i = 0; i < matte.length; i += 4) if (matte[i + 3] > 8) {
    assert(Math.max(matte[i], matte[i + 1], matte[i + 2]) < 253, 'Highlight paint clips to pure white');
    if (matte[i] > 220 && matte[i] - matte[i + 2] > 10) brightTinted++;
  }
  assert(brightTinted > 1000, 'Broad highlight paint is not bright and material-tinted');
  const base = read(renderer, painter.paint), patched = read(renderer, painter.patchedBase), ids = read(renderer, painter.patches.ids);
  const names = ['occlusion', 'castShadow', 'tonalShadow'];
  const others = names.map(name => read(renderer, painter.getLayer(name).target));
  painter.setLayerOptions('highlight', { strokeWidth: 14, reflectionStrength: 2, matteStrength: 0.7, bounceStrength: 1 });
  painter.render(scene, camera);
  assert(equal(base, read(renderer, painter.paint)) && equal(patched, read(renderer, painter.patchedBase)) && equal(ids, read(renderer, painter.patches.ids)), 'Highlight settings changed the base pigments');
  names.forEach((name, i) => assert(equal(others[i], read(renderer, painter.getLayer(name).target)), `Highlight settings changed ${name}`));
  const stable = read(renderer, painter.getLayer('highlight').target); painter.render(scene, camera);
  assert(equal(stable, read(renderer, painter.getLayer('highlight').target)), 'Transport brushwork moves at rest');
  sun.position.z = -4; painter.render(scene, camera);
  assert(count(read(renderer, painter.getLayer('highlight').target)) === 0, 'A back-facing surface receives an invented highlight');
  sun.intensity = 0; painter.render(scene, camera);
  assert(count(read(renderer, painter.getLayer('highlight').target)) === 0, 'Ambient-only geometry receives invented highlight outlines');
  assert(plane.material === material && material.roughness === 0.95, 'Transport rendering mutates scene materials');
  assert(errors.length === 0, `Material-lighting shader failed: ${errors}`);
  result.polishedReflection = Math.round(polished); result.roughReflection = Math.round(rough);
  result.polishedReflectionPixels = polishedArea; result.roughReflectionPixels = roughArea;
  result.matteStrokePixels = count(matte); result.noBackFacingOrUnlitOutlines = true; result.baseAndOtherLayersUnchanged = true;

  // The real room envelope supplies a shadowed window beam. Covering that
  // opening must remove the matte highlight, despite all the same edges.
  const windowTest = setup(160);
  const room = windowTest.scene, rr = windowTest.renderer;
  const materials = Object.fromEntries(['cream', 'plaster', 'wallTop', 'stone', 'blind'].map(name => [name, new THREE.MeshStandardMaterial({ color: '#ddd4bb', roughness: 0.95 })]));
  const shell = createRoomShell(materials); room.add(shell.group);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(7.7, 6.35), new THREE.MeshStandardMaterial({ color: '#ad8658', roughness: 0.95 }));
  floor.rotation.x = -Math.PI / 2; floor.position.set(-0.5, 0, 0.1); floor.receiveShadow = true; room.add(floor);
  const lights = addWindowDaylight(room); lights.sun.shadow.mapSize.set(1024, 1024); lights.sky.shadow.mapSize.set(512, 512);
  const cc = new THREE.OrthographicCamera(-4.35, 3.35, 3.175, -3.175, 0.1, 20);
  cc.position.set(0, 10, 0.1); cc.up.set(0, 0, -1); cc.lookAt(0, 0, 0.1);
  const pp = new PainterlyRenderer(rr, room, { paintPatches: false }); pp.setSize(160, 160); pp.setLayerOptions('highlight', { enabled: true }); disposals.push(() => pp.dispose());
  const direction = lights.sun.target.position.clone().sub(lights.sun.position).normalize();
  const entry = new THREE.Vector3(1.1, 1.75, -3.03);
  const patch = entry.clone().addScaledVector(direction, -entry.y / direction.y);
  pp.render(room, cc);
  const open = sample(rr, pp.highlightGuide, cc, patch, 2);
  const dark = sample(rr, pp.highlightGuide, cc, new THREE.Vector3(-3.3, 0, 2.4), 2);
  const blocker = new THREE.Mesh(new THREE.BoxGeometry(2.45, 1.72, 0.16), materials.plaster);
  blocker.position.set(1.63, 2.01, -3.03); blocker.castShadow = true; room.add(blocker);
  rr.shadowMap.needsUpdate = true; pp.render(room, cc);
  const closed = sample(rr, pp.highlightGuide, cc, patch, 2);
  assert(open > 20 && closed < open * 0.25, `A covered window leaves its matte highlight: ${open} -> ${closed}`);
  assert(dark < 3, 'Matte highlights appear where the ceiling blocks the sun');
  lights.sun.intensity = lights.sky.intensity = 0; rr.shadowMap.needsUpdate = true; pp.render(room, cc);
  assert(count(read(rr, pp.getLayer('highlight').target)) === 0, 'Room edges glow with all direct sources off');
  assert(windowTest.errors.length === 0, `Room transport shader failed: ${windowTest.errors}`);
  result.openWindowMatte = Math.round(open); result.coveredWindowMatte = Math.round(closed); result.shadowedMatte = Math.round(dark);

  // A vertical matte wall receives no downward direct light, but can receive
  // a colored diffuse bounce from the sunlit floor facing it.
  const bounceTest = setup(192), br = bounceTest.renderer, bs = bounceTest.scene;
  const warm = new THREE.MeshStandardMaterial({ color: '#d28e43', roughness: 0.95 });
  const wallMaterial = new THREE.MeshStandardMaterial({ color: '#c9c8ba', roughness: 0.95 });
  const donor = new THREE.Mesh(new THREE.PlaneGeometry(6, 6), warm); donor.rotation.x = -Math.PI / 2; donor.receiveShadow = true;
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(3, 2), wallMaterial); wall.position.set(0, 1, -1.2); wall.receiveShadow = true;
  const down = new THREE.DirectionalLight(0xffffff, 7.5); down.position.set(0, 5, 0); bs.add(donor, wall, down, down.target);
  const bc = new THREE.PerspectiveCamera(42, 1, 0.1, 20); bc.position.set(2, 2.5, 4); bc.lookAt(0, 0.6, -0.7);
  const bp = new PainterlyRenderer(br, bs, { paintPatches: false }); bp.setSize(192, 192); bp.setLayerOptions('highlight', { enabled: true }); disposals.push(() => bp.dispose());
  bp.render(bs, bc);
  const wallPoint = new THREE.Vector3(0, 0.3, -1.199);
  const bounced = sample(br, bp.highlightGuide, bc, wallPoint, 1);
  const wallDirect = sample(br, bp.highlightGuide, bc, wallPoint, 2);
  warm.color.set(0x000000); bp.albedoScene.children.find(o => o.isMesh && o.geometry === donor.geometry).material.color.copy(warm.color);
  bp.render(bs, bc);
  const absorbed = sample(br, bp.highlightGuide, bc, wallPoint, 1);
  assert(bounced > 0.5 && absorbed < bounced * 0.2, `Bounce is not driven by a lit reflective donor: ${bounced} -> ${absorbed}`);
  assert(wallDirect < 3, 'The bounce receiver is mistakenly treated as directly sunlit');
  warm.color.set('#d28e43'); bp.albedoScene.children.find(o => o.isMesh && o.geometry === donor.geometry).material.color.copy(warm.color);
  bp.render(bs, bc);
  const visibleReceiver = new THREE.Vector3(0, 0.4, -1.199);
  const clearBounce = sample(br, bp.highlightGuide, bc, visibleReceiver, 1);
  const barrier = new THREE.Mesh(new THREE.BoxGeometry(3, 0.45, 0.08), new THREE.MeshStandardMaterial({ color: 0x000000, roughness: 1 }));
  barrier.position.set(0, 0.225, -0.9); bs.add(barrier);
  bp.render(bs, bc);
  const blockedBounce = sample(br, bp.highlightGuide, bc, visibleReceiver, 1);
  assert(clearBounce > 0.5 && blockedBounce < clearBounce * 0.5,
    `A barrier does not block the donor-to-receiver path: ${clearBounce} -> ${blockedBounce}`);
  assert(bounceTest.errors.length === 0, `Bounce shader failed: ${bounceTest.errors}`);
  result.clearBouncePath = Number(clearBounce.toFixed(2)); result.blockedBouncePath = Number(blockedBounce.toFixed(2));
  result.receivedBounce = Number(bounced.toFixed(2)); result.absorbingDonorBounce = Number(absorbed.toFixed(2)); result.stableAtRest = true;
  document.body.dataset.status = 'passed'; document.querySelector('#results').textContent = `PASS\n${JSON.stringify(result, null, 2)}`;
  console.info('Window-driven highlight checks passed', result);
} catch (error) {
  document.body.dataset.status = 'failed'; document.querySelector('#results').textContent = `FAIL: ${error.message}`; console.error(error);
} finally { disposals.reverse().forEach(dispose => dispose()); }
