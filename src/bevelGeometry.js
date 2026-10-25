import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { BufferAttribute } from 'three';

const geometries = new Map();

// A single-segment chamfer keeps broad faces planar while giving their edges
// real intermediate normals for sunlight, shadows, AO, and painted highlights.
// Shared by matching pieces; dimensions are baked in, never nonuniformly scaled.
export function beveledBoxGeometry(width, height, depth, radius = 0.022) {
  const safeRadius = Math.min(radius, Math.min(width, height, depth) * 0.3);
  const key = [width, height, depth, safeRadius].join(':');
  if (!geometries.has(key)) {
    const geometry = new RoundedBoxGeometry(width, height, depth, 1, safeRadius);
    geometry.computeVertexNormals(); // Deliberate flat chamfer planes, not a soft roll.
    // Prefer the broad face; equally narrow rail widths/depths favor the front.
    const dimensions = [width, height, depth];
    const axes = [0, 1, 2].sort((a, b) => dimensions[a] - dimensions[b]);
    if (dimensions[2] <= dimensions[axes[0]] * 1.15) {
      axes.splice(axes.indexOf(2), 1);
      axes.unshift(2);
    }
    tagBevelFaces(geometry, axes);
    geometries.set(key, geometry);
  }
  return geometries.get(key);
}

// Each angled face carries its neighboring principal-plane normal. This is
// geometry metadata only; pigment and brush coordinates remain screen-space.
export function tagBevelFaces(geometry, axes = [1, 0, 2], slab = false) {
  const normals = geometry.attributes.normal;
  const weights = new Float32Array(normals.count);
  const references = new Float32Array(normals.count * 3);
  for (let i = 0; i < normals.count; i++) {
    const n = [normals.getX(i), normals.getY(i), normals.getZ(i)];
    const maximum = Math.max(...n.map(Math.abs));
    const angled = maximum > 0.1 && maximum < 0.999;
    weights[i] = angled && (!slab || Math.abs(n[1]) > 0.05) ? 1 : 0;
    const axis = axes.find(axis => Math.abs(n[axis]) > 0.05) ?? 1;
    references[i * 3 + axis] = Math.sign(n[axis]);
  }
  geometry.setAttribute('bevelWeight', new BufferAttribute(weights, 1));
  geometry.setAttribute('bevelReferenceNormal', new BufferAttribute(references, 3));
  return geometry;
}
