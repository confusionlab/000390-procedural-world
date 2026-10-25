import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PainterlyRenderer } from './PainterlyRenderer.js';
import './style.css';

const host = document.querySelector('#scene');

try {
  createWorld();
} catch (error) {
  document.querySelector('#scene-error').hidden = false;
  console.error('The 3D scene could not start:', error);
}

function createWorld() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#edeae3');

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.22;
  host.append(renderer.domElement);

  const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 80);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.075;
  controls.enablePan = false;
  controls.minDistance = 6;
  controls.maxDistance = 50;
  controls.minPolarAngle = 0.02;
  controls.maxPolarAngle = Math.PI / 2.25;
  controls.target.set(-0.35, 0.8, 0);

  const room = new THREE.Group();
  room.name = 'Simple geometric kitchen';
  scene.add(room);

  const material = (color, roughness = 0.85, metalness = 0) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness });
  const m = {
    plaster: material('#b9b09c'),
    wallTop: material('#d7d0bf'),
    cream: material('#e4dfcf'),
    door: material('#ded9c9'),
    inset: material('#d4cebc'),
    stone: material('#e8e1ce', 0.67),
    toe: material('#a79c84'),
    dark: material('#353b35', 0.5, 0.25),
    handle: material('#807e6e', 0.4, 0.55),
    sink: material('#95998e', 0.34, 0.6),
    basin: material('#646e64', 0.5, 0.35),
    blind: material('#eeeadd'),
    window: new THREE.MeshBasicMaterial({ color: '#e4eae1' }),
    tile: material('#9b9b8c'),
    grout: material('#86887c'),
  };
  const cube = new THREE.BoxGeometry(1, 1, 1);

  function box(w, h, d, x, y, z, mat = m.cream, parent = room) {
    const mesh = new THREE.Mesh(cube, mat);
    mesh.scale.set(w, h, d);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  function cylinder(radius, height, x, y, z, mat, parent = room) {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, height, 12), mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  // A seeded palette keeps every plank reproducible, without external textures.
  let seed = 390;
  function random() {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  }

  box(7.7, 0.18, 6.35, -0.5, -0.14, 0.1, material('#b4a58d'));
  const woods = Array.from({ length: 12 }, (_, i) => {
    const color = new THREE.Color('#b9946d');
    color.offsetHSL((i - 6) * 0.0007, (i - 6) * 0.003, (i - 6) * 0.008);
    return material(color);
  });
  for (let row = 0; row < 30; row++) {
    const x = -4.19 + row * 0.255;
    let z = -3.05;
    while (z < 3.25) {
      const length = Math.min(0.65 + random() * 1.55, 3.25 - z);
      const wood = woods[Math.floor(random() * woods.length)];
      box(0.251, 0.055, length - 0.007, x, -0.018, z + length / 2, wood);
      z += length;
    }
  }

  // Two exterior walls. The missing front and roof leave the space open.
  const wallHeight = 3.1;
  const backZ = -3.03;
  box(4.7, wallHeight, 0.16, -1.93, wallHeight / 2, backZ, m.plaster);
  box(0.5, wallHeight, 0.16, 3.1, wallHeight / 2, backZ, m.plaster);
  box(2.45, 1.2, 0.16, 1.63, 0.6, backZ, m.plaster);
  box(2.45, 0.23, 0.16, 1.63, 2.985, backZ, m.plaster);
  box(7.7, 0.055, 0.19, -0.5, 3.115, backZ, m.wallTop);

  // The right wall has a broad opening for vertical patio blinds.
  box(0.16, wallHeight, 3.3, 3.27, wallHeight / 2, -1.46, m.plaster);
  box(0.16, wallHeight, 0.18, 3.27, wallHeight / 2, 3.18, m.plaster);
  box(0.16, 0.47, 3.0, 3.27, 2.865, 1.65, m.plaster);
  box(0.19, 0.055, 6.35, 3.27, 3.115, 0.1, m.wallTop);
  box(0.04, 0.105, 3.2, 3.175, 0.06, -1.45);
  box(7.5, 0.105, 0.045, -0.5, 0.06, -2.92);

  function backWindow() {
    box(2.36, 1.57, 0.025, 1.63, 2.02, -3.09, m.window).castShadow = false;
    for (const x of [0.41, 2.85]) box(0.075, 1.79, 0.11, x, 2.01, -2.91);
    for (const y of [1.15, 2.88]) box(2.51, 0.075, 0.13, 1.63, y, -2.91);
    box(2.58, 0.065, 0.27, 1.63, 1.13, -2.85, m.stone);
    box(2.55, 0.13, 0.14, 1.63, 2.9, -2.84, m.wallTop);
    for (let i = 0; i < 20; i++) {
      const slat = box(2.35, 0.032, 0.11, 1.63, 1.25 + i * 0.08, -2.96, m.blind);
      slat.rotation.x = -0.32;
    }
    for (const x of [0.68, 2.58]) box(0.012, 1.61, 0.012, x, 2.03, -2.875, m.cream);
  }
  backWindow();

  for (const z of [0.21, 3.09]) box(0.1, 2.55, 0.08, 3.15, 1.33, z);
  box(0.18, 0.13, 3.02, 3.11, 2.6, 1.65, m.wallTop);
  box(0.18, 0.07, 3.02, 3.11, 0.06, 1.65, m.cream);
  for (let i = 0; i < 23; i++) {
    const slat = box(0.018, 2.43, 0.145, 3.14, 1.32, 0.27 + i * 0.125, m.blind);
    slat.rotation.y = 0.55;
  }

  // Cabinet fronts are shallow, framed rectangles in their own local space.
  function door(parent, width, height, x, y, z, handleSide = 1, horizontal = false) {
    box(width, height, 0.035, x, y, z, m.inset, parent);
    const rail = 0.048;
    box(rail, height, 0.05, x - width / 2 + rail / 2, y, z + 0.025, m.door, parent);
    box(rail, height, 0.05, x + width / 2 - rail / 2, y, z + 0.025, m.door, parent);
    for (const side of [-1, 1]) {
      box(width - rail * 2, rail, 0.05, x, y + side * (height - rail) / 2, z + 0.025, m.door, parent);
    }
    if (horizontal) {
      box(0.16, 0.018, 0.035, x, y, z + 0.075, m.handle, parent);
    } else {
      box(0.018, 0.15, 0.04, x + handleSide * (width / 2 - 0.09), y + (height > 1 ? -0.24 : 0.08), z + 0.075, m.handle, parent);
    }
  }

  function cabinet(x, z, width, { height = 0.85, depth = 0.64, rotation = 0, upper = false, doors = 2, drawer = false, openTop = false } = {}) {
    const group = new THREE.Group();
    group.position.set(x, upper ? 1.72 : 0.1, z);
    group.rotation.y = rotation;
    room.add(group);
    if (openTop) {
      box(width, 0.04, depth, 0, 0.02, 0, m.cream, group);
      box(width, height, 0.04, 0, height / 2, -depth / 2, m.cream, group);
      for (const edge of [-1, 1]) box(0.035, height, depth, edge * width / 2, height / 2, 0, m.cream, group);
    } else {
      box(width, height, depth, 0, height / 2, 0, m.cream, group);
    }
    if (!upper) box(width - 0.07, 0.11, depth - 0.08, 0, -0.045, 0.015, m.toe, group);
    const doorHeight = height - (drawer ? 0.2 : 0.025);
    for (let i = 0; i < doors; i++) {
      door(group, width / doors - 0.018, doorHeight - 0.015,
        -width / 2 + (i + 0.5) * width / doors,
        doorHeight / 2, depth / 2 + 0.02, i % 2 === 0 ? 1 : -1);
    }
    if (drawer) door(group, width - 0.025, 0.175, 0, height - 0.09, depth / 2 + 0.02, 1, true);
    if (upper) {
      box(width + 0.045, 0.045, depth + 0.05, 0, height + 0.025, 0, m.wallTop, group);
    }
    return group;
  }

  // Rear run, side run, and a short peninsula form the reference's U shape.
  cabinet(1.25, -2.54, 1.5, { openTop: true });
  cabinet(2.57, -2.54, 1.1);
  cabinet(2.79, -1.39, 1.55, { rotation: -Math.PI / 2, drawer: true });
  cabinet(2.79, 0.0, 1.2, { rotation: -Math.PI / 2, drawer: true });
  cabinet(0.87, 0.98, 1.25, { rotation: Math.PI });
  cabinet(2.18, 0.98, 1.32, { rotation: Math.PI });
  // The smooth outside face of the peninsula has a fine frame at either end.
  box(2.83, 0.86, 0.055, 1.7, 0.53, 1.35, m.cream);
  for (const x of [0.31, 3.06]) box(0.055, 0.83, 0.035, x, 0.54, 1.39, m.door);

  function countertop(points, holes = []) {
    const shape = new THREE.Shape(points.map(([x, z]) => new THREE.Vector2(x, -z)));
    for (const [x, z, w, d] of holes) {
      const hole = new THREE.Path();
      hole.moveTo(x - w / 2, -z - d / 2);
      hole.lineTo(x + w / 2, -z - d / 2);
      hole.lineTo(x + w / 2, -z + d / 2);
      hole.lineTo(x - w / 2, -z + d / 2);
      hole.closePath();
      shape.holes.push(hole);
    }
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: 0.065, bevelEnabled: false });
    geometry.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geometry, m.stone);
    mesh.position.y = 0.97;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    room.add(mesh);
  }
  countertop([[0.43, -2.94], [3.17, -2.94], [3.17, 1.46], [0.18, 1.46], [0.18, 0.53], [2.28, 0.53], [2.28, -2.1], [0.43, -2.1]], [[1.4, -2.52, 0.92, 0.53]]);
  box(2.7, 0.12, 0.055, 1.77, 1.08, -2.89, m.stone);
  box(0.055, 0.12, 3.39, 3.115, 1.08, -1.24, m.stone);

  // Two inset sink bowls, open at the top, and one bent tube for the tap.
  for (const x of [1.165, 1.635]) {
    box(0.435, 0.035, 0.49, x, 0.77, -2.52, m.basin);
    for (const edge of [-1, 1]) {
      box(0.025, 0.225, 0.51, x + edge * 0.217, 0.885, -2.52, m.sink);
      box(0.45, 0.225, 0.025, x, 0.885, -2.52 + edge * 0.247, m.sink);
    }
    cylinder(0.036, 0.007, x, 0.791, -2.52, m.handle);
  }
  for (const edge of [-1, 1]) {
    box(0.98, 0.014, 0.025, 1.4, 1.04, -2.52 + edge * 0.28, m.sink);
    box(0.025, 0.014, 0.56, 1.4 + edge * 0.48, 1.04, -2.52, m.sink);
  }
  const tapCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(1.4, 1.04, -2.83), new THREE.Vector3(1.4, 1.43, -2.83),
    new THREE.Vector3(1.4, 1.53, -2.71), new THREE.Vector3(1.4, 1.45, -2.56),
    new THREE.Vector3(1.4, 1.34, -2.55),
  ]);
  const tap = new THREE.Mesh(new THREE.TubeGeometry(tapCurve, 20, 0.022, 8, false), m.dark);
  tap.castShadow = true;
  room.add(tap);
  cylinder(0.055, 0.035, 1.4, 1.055, -2.83, m.dark);
  box(0.025, 0.16, 0.028, 1.56, 1.14, -2.82, m.dark).rotation.z = -0.3;

  // Cream overhead cabinets, including the lower open range alcove.
  cabinet(-1.45, -2.66, 0.75, { height: 1.11, depth: 0.48, upper: true, doors: 1 });
  cabinet(-0.62, -2.66, 0.88, { height: 1.11, depth: 0.48, upper: true });
  cabinet(0.06, -2.66, 0.45, { height: 1.11, depth: 0.48, upper: true, doors: 1 });
  cabinet(2.94, -1.27, 1.53, { height: 1.05, depth: 0.45, rotation: -Math.PI / 2, upper: true, doors: 3 });

  // A short cabinet and a simple range on the left side of the kitchen.
  cabinet(-1.48, -2.5, 0.8, { doors: 1, drawer: true });
  box(0.89, 0.065, 0.79, -1.48, 1.0, -2.5, m.stone);
  cabinet(-1.48, -1.51, 0.78, { rotation: Math.PI / 2, doors: 1 });
  box(0.78, 0.065, 0.89, -1.48, 1.0, -1.51, m.stone);
  box(0.018, 0.45, 0.6, -1.065, 0.56, -1.51, m.dark);
  box(0.03, 0.025, 0.48, -1.035, 0.77, -1.51, m.handle);
  box(0.63, 0.02, 0.74, -1.48, 1.045, -1.51, m.dark);
  for (const x of [-1.65, -1.31]) {
    for (const z of [-1.72, -1.3]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.095, 0.008, 6, 20), m.handle);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(x, 1.062, z);
      room.add(ring);
    }
  }

  // The pantry divides the kitchen from a small tiled entrance.
  box(0.16, 2.68, 3.37, -2.03, 1.34, 0.06, m.plaster);
  box(0.2, 0.055, 3.43, -2.03, 2.71, 0.06, m.wallTop);
  box(0.5, 2.57, 0.96, -1.71, 1.285, 0.09, m.cream);
  const pantry = new THREE.Group();
  pantry.position.set(-1.44, 0, 0.09);
  pantry.rotation.y = Math.PI / 2;
  room.add(pantry);
  door(pantry, 0.91, 1.52, 0, 0.86, 0.015, 1);
  door(pantry, 0.91, 0.87, 0, 2.1, 0.015, 1);
  box(0.09, 0.095, 3.3, -2.15, 0.055, 0.06, m.cream);
  box(0.04, 0.11, 0.075, -2.13, 0.98, 1.13, m.cream);

  box(2.03, 2.68, 0.14, -3.13, 1.34, -1.64, m.plaster);
  box(2.08, 0.055, 0.18, -3.13, 2.71, -1.64, m.wallTop);
  box(1.85, 0.025, 1.23, -3.14, 0.03, -2.34, m.grout);
  for (let x = 0; x < 3; x++) for (let z = 0; z < 2; z++) {
    box(0.602, 0.025, 0.596, -3.76 + x * 0.62, 0.048, -2.66 + z * 0.615, m.tile);
  }
  // A little bench along the entrance partition, using five boxes.
  box(1.5, 0.095, 0.43, -3.13, 0.49, -1.27, m.cream);
  for (const x of [-3.75, -2.52]) {
    for (const z of [-1.41, -1.14]) box(0.075, 0.44, 0.075, x, 0.22, z, m.cream);
  }

  // Vent on the end of the dividing wall, a small recognizable reference detail.
  box(0.19, 0.25, 0.06, -2.035, 0.18, 1.77, m.cream);
  for (let i = 0; i < 5; i++) box(0.15, 0.014, 0.02, -2.035, 0.09 + i * 0.042, 1.807, m.handle);

  // A large matte backdrop receives the model's soft cast shadow.
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), material('#edeae3'));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.25;
  ground.receiveShadow = true;
  ground.userData.paintGround = true;
  scene.add(ground);

  const ambient = new THREE.HemisphereLight('#fff8e9', '#b8b7a6', 2.3);
  scene.add(ambient);
  const sun = new THREE.DirectionalLight('#fff3d8', 4.1);
  sun.position.set(8, 7, 4.5);
  sun.target.position.set(-1, 0, -0.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  sun.shadow.camera.left = -9;
  sun.shadow.camera.right = 9;
  sun.shadow.camera.top = 9;
  sun.shadow.camera.bottom = -9;
  sun.shadow.camera.near = 0.5;
  sun.shadow.camera.far = 35;
  sun.shadow.normalBias = 0.025;
  sun.shadow.bias = -0.0001;
  sun.shadow.radius = 3;
  scene.add(sun, sun.target);
  const fill = new THREE.DirectionalLight('#eef4f0', 0.9);
  fill.position.set(-5, 6, 3);
  scene.add(fill);

  const painter = new PainterlyRenderer(renderer, scene);

  // Render only while the view is changing. A still room needs no idle GPU work.
  let animationFrame = 0;
  let transition = null;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const focus = new THREE.Vector3(-0.35, 0.8, 0);
  let selectedView = 'perspective';

  function viewPosition(view) {
    const narrow = host.clientWidth / host.clientHeight < 0.9;
    if (view === 'top') return new THREE.Vector3(-0.35, narrow ? 32 : 18, 0.12);
    return narrow ? new THREE.Vector3(-18.5, 21.2, 26.7) : new THREE.Vector3(-8.4, 9.6, 12.3);
  }

  function render() {
    animationFrame = 0;
    if (transition) {
      const progress = Math.min((performance.now() - transition.start) / 750, 1);
      const ease = 1 - Math.pow(1 - progress, 3);
      camera.position.lerpVectors(transition.from, transition.to, ease);
      controls.target.lerpVectors(transition.fromTarget, focus, ease);
      if (progress === 1) transition = null;
    }
    const moved = controls.update();
    painter.render(scene, camera);
    if (moved || transition) requestRender();
  }

  function requestRender() {
    if (!animationFrame) animationFrame = requestAnimationFrame(render);
  }

  function setView(view, animate = true) {
    selectedView = view;
    const destination = viewPosition(view);
    if (animate && !reducedMotion.matches) {
      transition = { from: camera.position.clone(), to: destination, fromTarget: controls.target.clone(), start: performance.now() };
    } else {
      transition = null;
      camera.position.copy(destination);
      controls.target.copy(focus);
    }
    document.querySelectorAll('[data-view]').forEach(button => {
      const active = button.dataset.view === view;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    requestRender();
  }

  controls.addEventListener('change', requestRender);
  controls.addEventListener('start', () => { transition = null; });
  document.querySelectorAll('[data-view]').forEach(button => {
    button.addEventListener('click', () => setView(button.dataset.view));
  });
  document.querySelector('#reset-view').addEventListener('click', () => setView('perspective'));

  const paintToggle = document.querySelector('#paint-toggle');
  paintToggle.addEventListener('click', () => {
    painter.enabled = !painter.enabled;
    paintToggle.setAttribute('aria-pressed', String(painter.enabled));
    paintToggle.querySelector('span').textContent = painter.enabled ? 'Painterly' : 'Original';
    document.querySelector('#paint-controls').disabled = !painter.enabled;
    requestRender();
  });
  const settingsButton = document.querySelector('#paint-settings');
  const settingsPanel = document.querySelector('#paint-panel');
  function closeSettings() {
    settingsPanel.hidden = true;
    settingsButton.setAttribute('aria-expanded', 'false');
  }
  settingsButton.addEventListener('click', () => {
    settingsPanel.hidden = !settingsPanel.hidden;
    settingsButton.setAttribute('aria-expanded', String(!settingsPanel.hidden));
  });
  document.addEventListener('pointerdown', event => {
    if (!event.target.closest('.paint-toolbar')) closeSettings();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !settingsPanel.hidden) {
      closeSettings();
      settingsButton.focus();
    }
  });
  document.querySelectorAll('[data-paint-option]').forEach(input => {
    input.addEventListener('input', () => {
      painter.setOptions({ [input.dataset.paintOption]: Number(input.value) });
      input.parentElement.querySelector('output').value = input.value;
      requestRender();
    });
  });

  let lastNarrow = null;
  function resize() {
    const { clientWidth: width, clientHeight: height } = host;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
    painter.setSize(width, height);
    const narrow = width / height < 0.9;
    if (lastNarrow !== narrow) setView(selectedView, false);
    lastNarrow = narrow;
    requestRender();
  }
  new ResizeObserver(resize).observe(host);
  resize();
  host.dataset.ready = 'true';
}
