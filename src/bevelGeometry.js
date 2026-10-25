import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const geometries = new Map();

// A small two-segment bevel keeps broad faces planar while giving their edges
// real intermediate normals for sunlight, shadows, AO, and painted highlights.
// Shared by matching pieces; dimensions are baked in, never nonuniformly scaled.
export function beveledBoxGeometry(width, height, depth, radius = 0.012) {
  const safeRadius = Math.min(radius, Math.min(width, height, depth) * 0.2);
  const key = [width, height, depth, safeRadius].join(':');
  if (!geometries.has(key)) {
    geometries.set(key, new RoundedBoxGeometry(width, height, depth, 2, safeRadius));
  }
  return geometries.get(key);
}
