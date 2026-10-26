import * as THREE from 'three';

// Shared by the room and its lighting checks: these are real openings in the
// envelope. The roof and inward-facing cutaway walls always cast both sides.
export function createRoomShell(m) {
  const group = new THREE.Group();
  group.name = 'Enclosed room with glazed openings';
  const cube = new THREE.BoxGeometry(1, 1, 1);
  const box = (w, h, d, x, y, z, material = m.cream) => {
    const mesh = new THREE.Mesh(cube, material);
    mesh.scale.set(w, h, d);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };

  const height = 3.1;
  const back = -3.03;
  box(4.7, height, 0.16, -1.93, height / 2, back, m.plaster);
  box(0.5, height, 0.16, 3.1, height / 2, back, m.plaster);
  box(2.45, 1.2, 0.16, 1.63, 0.6, back, m.plaster);
  box(2.45, 0.23, 0.16, 1.63, 2.985, back, m.plaster);
  box(7.7, 0.055, 0.19, -0.5, 3.115, back, m.wallTop);
  box(0.16, height, 3.3, 3.27, height / 2, -1.46, m.plaster);
  box(0.16, height, 0.18, 3.27, height / 2, 3.18, m.plaster);
  box(0.16, 0.47, 3.0, 3.27, 2.865, 1.65, m.plaster);
  box(0.19, 0.055, 6.35, 3.27, 3.115, 0.1, m.wallTop);
  box(0.04, 0.105, 3.2, 3.175, 0.06, -1.45);
  box(7.5, 0.105, 0.045, -0.5, 0.06, -2.92);

  const inwardWall = m.plaster.clone();
  inwardWall.shadowSide = THREE.DoubleSide;
  const ceilingMaterial = m.cream.clone();
  ceilingMaterial.shadowSide = THREE.DoubleSide;
  const surface = (w, h, x, y, z, material) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  const ceiling = surface(7.7, 6.35, -0.5, height, 0.1, ceilingMaterial);
  ceiling.name = 'Ceiling — visible below, light-blocking on both sides';
  ceiling.rotation.x = Math.PI / 2;
  // Backface culling lets an outside camera look through these walls and roof,
  // while their DoubleSide shadow material keeps the lighting fully enclosed.
  const left = surface(6.35, height, -4.27, height / 2, 0.1, inwardWall);
  left.rotation.y = Math.PI / 2;
  const front = surface(7.7, height, -0.5, height / 2, 3.22, inwardWall);
  front.rotation.y = Math.PI;
  box(7.5, 0.05, 0.06, -0.5, 3.045, -2.91);
  box(0.06, 0.05, 6.05, 3.15, 3.045, 0.1);

  const glass = new THREE.MeshStandardMaterial({
    color: '#d7e9ed', roughness: 0.12, metalness: 0.05,
    transparent: true, opacity: 0.12, depthWrite: false,
    side: THREE.DoubleSide, forceSinglePass: true,
  });
  const panes = [];
  const pane = (w, h, x, y, z, rotation = 0) => {
    const mesh = surface(w, h, x, y, z, glass);
    mesh.rotation.y = rotation;
    mesh.name = 'Clear glazing — sunlight passes through';
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.userData.paintGlass = true;
    panes.push(mesh);
    return mesh;
  };

  // Two clear sashes, a real sill/reveal, and partly raised horizontal blinds.
  for (const x of [0.41, 2.85]) box(0.075, 1.79, 0.2, x, 2.01, -2.99);
  for (const y of [1.15, 2.88]) box(2.51, 0.075, 0.2, 1.63, y, -2.99);
  box(2.58, 0.065, 0.3, 1.63, 1.13, -2.85, m.stone);
  box(0.055, 1.67, 0.075, 1.63, 2.01, -2.985);
  box(2.36, 0.045, 0.075, 1.63, 1.98, -2.985);
  pane(1.13, 1.65, 1.02, 2.01, -3.045);
  pane(1.13, 1.65, 2.24, 2.01, -3.045);
  box(0.12, 0.025, 0.04, 1.72, 1.93, -2.925, m.wallTop);
  box(2.55, 0.13, 0.17, 1.63, 2.9, -2.84, m.wallTop);
  for (let i = 0; i < 10; i++) {
    const slat = box(2.35, 0.028, 0.11, 1.63, 2.22 + i * 0.064, -2.86, m.blind);
    slat.rotation.x = -0.32;
  }
  for (const x of [0.68, 2.58]) box(0.012, 0.67, 0.012, x, 2.55, -2.78);

  // Glazed patio window, including a center stile behind the vertical blinds.
  for (const z of [0.21, 1.65, 3.09]) box(0.12, 2.55, 0.055, 3.25, 1.33, z);
  for (const y of [0.06, 2.6]) box(0.16, 0.08, 3.02, 3.23, y, 1.65);
  pane(1.37, 2.43, 3.27, 1.32, 0.93, -Math.PI / 2);
  pane(1.37, 2.43, 3.27, 1.32, 2.37, -Math.PI / 2);
  box(0.18, 0.13, 3.02, 3.11, 2.6, 1.65, m.wallTop);
  for (let i = 0; i < 23; i++) {
    const slat = box(0.018, 2.43, 0.145, 3.14, 1.32, 0.27 + i * 0.125, m.blind);
    slat.rotation.y = -0.65;
  }
  return { group, ceiling, panes };
}

export function addWindowDaylight(scene, renderer) {
  // Low ambient is an inexpensive approximation of bounced room light. Both
  // directional sources are outside and shadowed by the actual room envelope.
  const ambient = new THREE.HemisphereLight('#dce9f2', '#9c8060', 0.65);
  scene.add(ambient);
  const source = (color, intensity, position, mapSize) => {
    const light = new THREE.DirectionalLight(color, intensity);
    light.position.set(...position);
    light.target.position.set(-0.5, 0, 0.8);
    light.castShadow = true;
    light.shadow.mapSize.set(mapSize, mapSize);
    Object.assign(light.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7, near: 0.5, far: 35 });
    light.shadow.camera.updateProjectionMatrix();
    light.shadow.normalBias = 0.012;
    light.shadow.bias = -0.00005;
    light.shadow.radius = 2;
    scene.add(light, light.target);
    return light;
  };
  const sun = source('#ffd29a', 7.5, [7, 6, -8], 4096);
  sun.name = 'Warm afternoon sun through the windows';
  const sky = source('#b3d4f5', 1.15, [-2, 5, -8], 2048);
  sky.name = 'Soft window skylight';
  sky.shadow.radius = 5;
  const settings = { rotation: 0, strength: sun.intensity };
  const originalOffset = sun.position.clone().sub(sun.target.position);
  const up = new THREE.Vector3(0, 1, 0);
  function setOptions(options) {
    if (Number.isFinite(options.rotation)) settings.rotation = THREE.MathUtils.clamp(options.rotation, -180, 180);
    if (Number.isFinite(options.strength)) settings.strength = THREE.MathUtils.clamp(options.strength, 0, 15);
    // A directional light aims at its target; rotating Object3D alone does not
    // change its rays. Orbit the original offset without changing sun height.
    sun.position.copy(originalOffset).applyAxisAngle(up, THREE.MathUtils.degToRad(settings.rotation)).add(sun.target.position);
    sun.intensity = settings.strength;
    // The painter freezes shadow maps between scene edits. Refresh once, then
    // its measurement passes reuse the updated map for the new direction.
    sun.shadow.needsUpdate = true;
    if (renderer) renderer.shadowMap.needsUpdate = true;
  }
  return { sun, sky, ambient, settings, setOptions };
}
