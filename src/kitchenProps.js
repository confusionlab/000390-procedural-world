import * as THREE from 'three';
import { beveledBoxGeometry } from './bevelGeometry.js';

// Small still lifes, built in meters from opaque geometry so they participate
// in the same daylight, contact shadows, and paint passes as the room.
export function createKitchenProps() {
  const props = new THREE.Group();
  props.name = 'Cozy countertop still lifes';
  const counterHeight = 1.035;
  const ceramic = color => new THREE.MeshStandardMaterial({ color, roughness: 0.48 });
  const m = {
    sage: ceramic('#8eaf94'), cream: ceramic('#fff0ce'), rose: ceramic('#d89485'),
    butter: ceramic('#edc873'), clay: ceramic('#bd7959'), blue: ceramic('#94b6bf'),
    wood: ceramic('#ba895c'), walnut: ceramic('#73513c'), tea: ceramic('#603f27'),
    soil: ceramic('#564334'), leaf: ceramic('#648557'), lightLeaf: ceramic('#91ab65'),
  };
  const sphere = new THREE.SphereGeometry(1, 20, 12);
  function mesh(parent, geometry, material, x = 0, y = 0, z = 0) {
    const item = new THREE.Mesh(geometry, material);
    item.position.set(x, y, z);
    item.castShadow = item.receiveShadow = true;
    parent.add(item);
    return item;
  }
  function ellipsoid(parent, material, position, scale) {
    const item = mesh(parent, sphere, material, ...position);
    item.scale.set(...scale);
    return item;
  }
  function lathe(parent, material, profile) {
    return mesh(parent, new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 28), material);
  }
  function cylinder(parent, material, radius, height, x, y, z, top = radius) {
    return mesh(parent, new THREE.CylinderGeometry(top, radius, height, 20), material, x, y, z);
  }
  function tube(parent, material, points, radius) {
    const curve = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)));
    return mesh(parent, new THREE.TubeGeometry(curve, 24, radius, 8, false), material);
  }
  function rounded(parent, material, size, position, radius = 0.02) {
    return mesh(parent, beveledBoxGeometry(...size, radius), material, ...position);
  }
  function group(name, x, y, z, rotation = 0, parent = props) {
    const result = new THREE.Group();
    result.name = name;
    result.position.set(x, y, z);
    result.rotation.y = rotation;
    parent.add(result);
    return result;
  }
  function ring(parent, material, radius, thickness, x, y, z) {
    const item = mesh(parent, new THREE.TorusGeometry(radius, thickness, 8, 28), material, x, y, z);
    item.rotation.x = Math.PI / 2;
    return item;
  }
  function daisy(parent, x, y, z, scale = 1) {
    // Raised ceramic decoration rather than a texture or an emissive decal.
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3;
      const petal = ellipsoid(parent, m.cream,
        [x + Math.sin(a) * 0.033 * scale, y + Math.cos(a) * 0.033 * scale, z],
        [0.017 * scale, 0.029 * scale, 0.008 * scale]);
      petal.rotation.z = -a;
    }
    ellipsoid(parent, m.butter, [x, y, z + 0.008 * scale], [0.018 * scale, 0.018 * scale, 0.009 * scale]);
  }

  // A compact tea tray sits to the right of the sink. Scaling its whole
  // setting gives ordinary 11 cm mugs and a 70 × 39 cm tray.
  const tea = group('Afternoon tea on an oak tray', 2.32, counterHeight, -2.5);
  tea.scale.setScalar(0.6);
  rounded(tea, m.wood, [1.16, 0.035, 0.65], [0, 0.0175, 0], 0.025);
  for (const z of [-0.305, 0.305]) rounded(tea, m.wood, [1.12, 0.028, 0.025], [0, 0.045, z]);
  const kettle = group('Sage daisy enamel kettle', -0.24, 0.035, -0.035, -0.35, tea);
  // Together with the tray scale: a 21 cm body diameter, 28 cm total height.
  // Scale at its base so the kettle continues to sit directly on the tray.
  kettle.scale.setScalar(0.75);
  lathe(kettle, m.sage, [[0, 0], [0.15, 0], [0.205, 0.035], [0.235, 0.13],
    [0.225, 0.24], [0.17, 0.32], [0.12, 0.34], [0, 0.34]]);
  ring(kettle, m.cream, 0.163, 0.012, 0, 0.316, 0);
  ellipsoid(kettle, m.sage, [0, 0.335, 0], [0.164, 0.048, 0.164]);
  ellipsoid(kettle, m.walnut, [0, 0.392, 0], [0.042, 0.033, 0.042]);
  tube(kettle, m.walnut, [[-0.19, 0.22, 0], [-0.23, 0.46, 0], [-0.14, 0.57, 0],
    [0.1, 0.57, 0], [0.23, 0.45, 0], [0.19, 0.22, 0]], 0.028);
  for (const x of [-0.196, 0.196]) ellipsoid(kettle, m.cream, [x, 0.245, 0.018], [0.027, 0.027, 0.021]);
  const spout = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.18, 0.12, 0), new THREE.Vector3(0.29, 0.17, 0),
    new THREE.Vector3(0.34, 0.27, 0), new THREE.Vector3(0.39, 0.31, 0),
  ]);
  mesh(kettle, new THREE.TubeGeometry(spout, 16, 0.047, 12, false), m.sage);
  const lip = ring(kettle, m.cream, 0.046, 0.008, 0.39, 0.31, 0);
  const mouthNormal = spout.getTangent(1);
  lip.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), mouthNormal);
  const mouth = mesh(kettle, new THREE.CircleGeometry(0.038, 16), m.tea, 0.385, 0.306, 0);
  mouth.quaternion.copy(lip.quaternion);
  daisy(kettle, -0.04, 0.18, 0.226, 1.1);

  function mug(name, x, z, material, rotation) {
    const cup = group(name, x, 0.035, z, rotation, tea);
    lathe(cup, m.cream, [[0, 0], [0.115, 0], [0.133, 0.012], [0.14, 0.024], [0.11, 0.025], [0, 0.018]]);
    // Closed cross section includes an inner wall and a thick rounded lip.
    lathe(cup, material, [[0, 0.025], [0.067, 0.025], [0.081, 0.045], [0.089, 0.172],
      [0.086, 0.184], [0.073, 0.184], [0.071, 0.055], [0, 0.055]]);
    cylinder(cup, m.tea, 0.072, 0.005, 0, 0.157, 0);
    tube(cup, material, [[0.077, 0.15, 0], [0.139, 0.153, 0], [0.148, 0.09, 0], [0.079, 0.069, 0]], 0.017);
    ring(cup, m.cream, 0.08, 0.006, 0, 0.181, 0);
    return cup;
  }
  mug('Blush tea mug and saucer', 0.25, 0.13, m.rose, 0.2);
  mug('Butter yellow tea mug and saucer', 0.34, -0.17, m.butter, -0.7);

  const jar = group('Rose biscuit jar with a wooden lid', 2.94, counterHeight, -2.26, -0.1);
  lathe(jar, m.rose, [[0, 0], [0.12, 0], [0.151, 0.035], [0.152, 0.24],
    [0.128, 0.285], [0.125, 0.31], [0, 0.31]]);
  cylinder(jar, m.wood, 0.148, 0.037, 0, 0.318, 0);
  ellipsoid(jar, m.walnut, [0, 0.355, 0], [0.033, 0.027, 0.033]);
  daisy(jar, 0, 0.165, 0.152);
  const plate = group('Two little biscuits', 2.55, counterHeight, -2.12);
  lathe(plate, m.blue, [[0, 0], [0.12, 0], [0.142, 0.021], [0.13, 0.033], [0, 0.016]]);
  for (const [x, z, angle] of [[-0.045, 0.005, -0.25], [0.04, -0.024, 0.3]]) {
    const biscuit = rounded(plate, m.butter, [0.092, 0.024, 0.066], [x, 0.035, z], 0.01);
    biscuit.rotation.y = angle;
    for (const dx of [-0.02, 0.02]) for (const dz of [-0.014, 0.014]) {
      ellipsoid(biscuit, m.walnut, [dx, 0.012, dz], [0.004, 0.002, 0.004]);
    }
  }

  // Boards lean toward the wall, away from the worktop's open central space.
  function board(name, z, width, height, material, tilt) {
    const b = group(name, 3.035, counterHeight, z, -Math.PI / 2);
    b.rotateX(tilt);
    rounded(b, material, [width, height, 0.035], [0, height / 2, 0], 0.04);
    rounded(b, material, [0.1, 0.14, 0.035], [0, height + 0.045, 0], 0.025);
    // A dark handle inset stays legible against the shaded wall.
    const hole = mesh(b, new THREE.CircleGeometry(0.019, 16), m.walnut, 0, height + 0.071, 0.018);
    hole.name = 'Cutting board handle inset';
    b.position.y += counterHeight - new THREE.Box3().setFromObject(b).min.y;
  }
  board('Large rounded oak cutting board', -1.90, 0.38, 0.43, m.wood, -0.14);
  board('Small butter cutting board', -1.64, 0.27, 0.32, m.butter, -0.1);

  const crock = group('Blue utensil crock with wooden spoons', 2.70, counterHeight, -1.75);
  lathe(crock, m.blue, [[0, 0], [0.102, 0], [0.118, 0.025], [0.113, 0.24],
    [0.101, 0.25], [0.09, 0.24], [0.086, 0.04], [0, 0.04]]);
  for (const [x, z, angle, spatula] of [[-0.045, -0.02, 0.22, false], [0.038, -0.025, -0.23, true], [0.005, 0.04, 0.03, false]]) {
    const utensil = group(spatula ? 'Wooden spatula' : 'Wooden spoon', x, 0.09, z, 0, crock);
    utensil.rotation.z = angle;
    cylinder(utensil, m.wood, 0.012, 0.35, 0, 0.175, 0);
    if (spatula) rounded(utensil, m.wood, [0.068, 0.105, 0.018], [0, 0.37, 0]);
    else ellipsoid(utensil, m.wood, [0, 0.375, 0], [0.036, 0.058, 0.014]);
  }
  ring(crock, m.cream, 0.107, 0.009, 0, 0.243, 0);

  const herb = group('Basil in a terracotta pot', 2.94, counterHeight, -2.70);
  cylinder(herb, m.clay, 0.107, 0.18, 0, 0.09, 0, 0.14);
  ring(herb, m.clay, 0.135, 0.018, 0, 0.178, 0);
  cylinder(herb, m.soil, 0.123, 0.009, 0, 0.172, 0);
  for (let i = 0; i < 7; i++) {
    const a = i * 2.4;
    const height = 0.28 + (i % 3) * 0.055;
    const x = Math.cos(a) * 0.07, z = Math.sin(a) * 0.07;
    tube(herb, m.leaf, [[0, 0.17, 0], [x * 0.6, height - 0.04, z * 0.6], [x, height + 0.08, z]], 0.005);
    for (const side of [-1, 1]) {
      const leaf = ellipsoid(herb, i % 2 ? m.leaf : m.lightLeaf,
        [x + side * Math.cos(a) * 0.035, height + side * 0.027, z + side * Math.sin(a) * 0.035], [0.038, 0.014, 0.072]);
      leaf.rotation.set(side * 0.35, -a + Math.PI / 2, side * 0.35);
    }
  }

  const fruit = group('Cream bowl of sunny lemons', 0.68, counterHeight, -2.52);
  lathe(fruit, m.cream, [[0, 0], [0.08, 0], [0.17, 0.07], [0.19, 0.13],
    [0.176, 0.137], [0.153, 0.08], [0.07, 0.025], [0, 0.025]]);
  for (const [x, y, z, angle] of [[-0.068, 0.12, 0.018, -0.5], [0.061, 0.12, 0.02, 0.3], [0, 0.17, -0.056, -0.2]]) {
    const lemon = ellipsoid(fruit, m.butter, [x, y, z], [0.064, 0.051, 0.085]);
    lemon.rotation.y = angle;
  }
  return props;
}
