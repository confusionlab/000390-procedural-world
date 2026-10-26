// Orbit direction is encoded by position + look-at target, with up preserving
// the camera's orientation. Aspect remains tied to the current viewport.
export function captureCamera(camera, controls) {
  return {
    position: camera.position.toArray(), target: controls.target.toArray(),
    up: camera.up.toArray(), fov: camera.fov, zoom: camera.zoom,
  };
}

export function restoreCamera(camera, controls, state) {
  const vector = value => Array.isArray(value) && value.length === 3
    && value.every(n => Number.isFinite(n) && Math.abs(n) <= 1e6);
  if (!state || !vector(state.position) || !vector(state.target) || !vector(state.up)
    || !Number.isFinite(state.fov) || state.fov <= 1 || state.fov >= 179
    || !Number.isFinite(state.zoom) || state.zoom <= 0 || state.zoom > 1000
    || Math.hypot(...state.up) < 1e-6
    || Math.hypot(...state.position.map((n, i) => n - state.target[i])) < 1e-6) return false;

  // Drain any pending orbit/pan damping before assigning the saved framing.
  const damping = controls.enableDamping;
  controls.enableDamping = false;
  controls.update();
  camera.position.fromArray(state.position);
  controls.target.fromArray(state.target);
  camera.up.fromArray(state.up);
  camera.fov = state.fov; camera.zoom = state.zoom;
  camera.updateProjectionMatrix();
  controls.update();
  controls.enableDamping = damping;
  return true;
}
