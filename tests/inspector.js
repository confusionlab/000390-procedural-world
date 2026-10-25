// Exercise the actual kitchen and instrumented production shader loops.
const frame = document.querySelector('iframe');
const results = {};
const assert = (condition, message) => { if (!condition) throw new Error(message); };
try {
  await new Promise((resolve, reject) => {
    const deadline = performance.now() + 30000;
    const poll = () => {
      if (frame.contentWindow.paintInspector && frame.contentDocument.querySelector('#scene').dataset.ready === 'true') resolve();
      else if (performance.now() > deadline) reject(new Error('Inspector did not initialize'));
      else setTimeout(poll, 100);
    };
    poll();
  });
  await frame.contentDocument.fonts.ready;
  const i = frame.contentWindow.paintInspector;
  const nextFrame = () => new Promise(resolve => frame.contentWindow.requestAnimationFrame(resolve));
  // Let both layout observers finish resizing the actual GPU buffers, then
  // request a populated frame before freezing synchronous readback checks.
  await nextFrame(); await nextFrame(); i.requestRender(); await nextFrame(); await nextFrame();
  const errors = [];
  i.renderer.debug.onShaderError = (gl, program) => errors.push(gl.getProgramInfoLog(program));
  const read = target => {
    const bytes = new Uint8Array(target.width * target.height * 4);
    i.renderer.readRenderTargetPixels(target, 0, 0, target.width, target.height, bytes);
    return bytes;
  };
  const support = bytes => {
    let count = 0;
    for (let p = 3; p < bytes.length; p += 4) if (bytes[p] > 2) count++;
    return count;
  };
  const targets = [i.painter.paint, i.painter.patchedBase, i.painter.patches.ids,
    ...Object.values(i.painter.layers).map(layer => layer.target)];
  const originals = targets.map(read);
  const sources = Object.values(i.painter.layers).map(layer => layer.material.fragmentShader);
  results.strokes = {};
  for (const key of Object.keys(i.diagnostics)) {
    i.stage = key; i.mode = 'colors'; i.layout = 'layer'; i.solo = false; i.render();
    const first = read(i.target), applied = support(first);
    assert(applied > 0, `${key}: no colored contributions`);
    i.render();
    assert(read(i.target).every((v, p) => v === first[p]), `${key}: unstable diagnostic`);
    i.mode = 'footprints'; i.render();
    const raw = support(read(i.target));
    assert(raw >= applied, `${key}: footprints lost applied coverage`);
    results.strokes[key] = { applied, beforeGate: raw };
  }
  // Pick a real high-coverage shadow impression, then prove isolation reduces coverage.
  i.stage = 'castShadow'; i.mode = 'colors'; i.solo = false; i.render();
  const all = read(i.target);
  let selected = -1;
  for (let p = 3; p < all.length; p += 4) if (all[p] > 150) { selected = (p - 3) / 4; break; }
  assert(selected >= 0, 'No pickable shadow');
  const rect = i.host.getBoundingClientRect();
  i.solo = true;
  i.pick({ clientX: rect.left + (selected % i.target.width + 0.5) / i.target.width * rect.width,
    clientY: rect.bottom - (Math.floor(selected / i.target.width) + 0.5) / i.target.height * rect.height });
  assert(i.selection.x > -1000, 'GPU pick did not decode an anchor');
  i.render();
  const solo = support(read(i.target));
  assert(solo > 0 && solo < support(all), 'Solo did not isolate an impression');
  results.solo = { all: support(all), isolated: solo, anchor: i.selection.toArray() };
  i.solo = false;
  // All stages and paint/mask branches must compile and render, including contour-only paint.
  for (const button of i.ui.querySelectorAll('[data-stage]')) {
    i.stage = button.dataset.stage;
    for (const mode of ['paint', 'mask', 'colors']) { i.mode = mode; i.render(); }
    if (i.underpaint[i.stage]) { i.mode = 'underpaint'; i.render(); }
  }
  // Build slider at its last step must be exactly the production compositor.
  i.draw(i.painter.composite, i.target);
  const composite = read(i.target);
  i.build.uniforms.uBuild.value = 4; i.draw(i.build, i.target);
  assert(read(i.target).every((v, p) => v === composite[p]), 'Build-up differs from production composite');
  results.exactComposite = true;
  i.captureStack();
  assert(i.stackLayers.every(layer => layer.canvas.width > 0), 'Stack capture failed');
  targets.forEach((target, n) => assert(read(target).every((v, p) => v === originals[n][p]), `Production buffer ${n} changed`));
  assert(Object.values(i.painter.layers).every((layer, n) => layer.material.fragmentShader === sources[n]), 'Production shader source changed');
  assert(errors.length === 0, `Shader errors: ${errors.join('; ')}`);
  results.productionUntouched = true; results.shaderErrors = errors;
  results.pass = true;
} catch (error) { results.pass = false; results.error = error.stack; }
document.querySelector('#results').textContent = JSON.stringify(results, null, 2);
document.body.dataset.result = results.pass ? 'pass' : 'fail';
window.testResults = results;
