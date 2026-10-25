import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { screenVertex, lightingCompositeFragment } from '../paintShaders.js';
import { displayFragment, instrumentShadow, instrumentHighlight, instrumentPatch } from './diagnosticShaders.js';
import './inspector.css';

const stages = [
  { key: 'scene', title: '3D lighting', tag: 'WORLD → IMAGE', color: '#d9b475',
    text: 'Actual geometry, material response and shadow maps. This image supplies the lighting information; no paint stamps yet.', kind: 'image' },
  { key: 'pigment', title: 'Base pigment field', tag: 'SCREEN FIELD', color: '#bca88d',
    text: 'Lighting flattened into value bands, modulated by a pre-baked brush atlas. The atlas contains overlapping marks, but this pass samples a continuous texture—not separate live strokes.', kind: 'field' },
  { key: 'patches', title: 'Rounded pigment fills', tag: 'FILLED MASKS', color: '#d68c72',
    text: 'Pixels classified into pigments. Round-brush erosion and dilation round each mask; dark-to-light filled passes paint them. Colors here identify pigments, not individual strokes. Disconnected areas may share an ID.', kind: 'fill' },
  { key: 'patchEdge', title: 'Pigment contour coat', tag: 'CONTOUR IMPRESSIONS', color: '#dba6be',
    text: 'Short, overlapping impressions shape the perimeter of the selected pigment. They modulate a filled mask; they do not build the whole patch from strokes. Footprints retain the original edge-search region.', kind: 'stroke' },
  { key: 'tonalShadow', title: 'Tonal shadow paint', tag: 'STAMPS + UNDERPAINT', color: '#92acc4',
    text: 'Screen anchors sample the base lighting bands. Brush impressions overlap and their contributions are normalized. A smooth underpainting fills gaps. Colored mode shows stamp contributions only, excluding that underpainting.', kind: 'stroke' },
  { key: 'castShadow', title: 'Cast shadow body', tag: 'WORLD MASK / 2D PAINT', color: '#9f9bd2',
    text: 'Real shadow-map coverage drives 2D stamps. Receiver depth and normals reject unrelated surfaces when sampling. The local mask still shapes each impression; complete stamp silhouettes need not survive. Paint mode includes the boundary repaint.', kind: 'stroke' },
  { key: 'castEdge', title: 'Cast shadow boundary', tag: 'CONTOUR IMPRESSIONS', color: '#c8a2db',
    text: 'A separate coat repaints a narrow strip around the shadow cut. Anchors move onto local contours. The shader uses the side of the brush to shape the boundary; these are contour contributions, not full rectangular dabs. Footprints retain contour-search tests.', kind: 'stroke' },
  { key: 'occlusion', title: 'Corner / contact paint', tag: 'SCREEN AO / 2D PAINT', color: '#75b5ac',
    text: 'Depth-based ambient occlusion is denoised and spread over compatible surfaces. The resulting mask drives normalized overlapping impressions plus underpainting. Hidden and offscreen geometry cannot contribute to this AO measurement.', kind: 'stroke' },
  { key: 'highlight', title: 'Highlight paint', tag: 'ENERGY-GATED STAMPS', color: '#e8ca76',
    text: 'Real direct specular and diffuse light, plus a visible-surface bounce estimate, gate screen-aligned impressions. Light is tested at each pixel, so a stroke can be cut by a shadow or silhouette. Width and direction also respond to measured light.', kind: 'stroke' },
];

const makeMaterial = (fragmentShader, uniforms, defines = {}) => new THREE.ShaderMaterial({
  vertexShader: screenVertex, fragmentShader, uniforms, defines,
  depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false,
});

export class PaintInspector {
  constructor({ painter, renderer, host, requestRender, setView }) {
    Object.assign(this, { painter, renderer, host, requestRender });
    this.stage = 'castShadow';
    this.mode = 'colors';
    this.layout = 'layer';
    this.pigmentIndex = 8;
    this.stackDirty = true;
    this.solo = false;
    this.selection = new THREE.Vector2(-1000, -1000);
    this.target = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
    this.captureTarget = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
    this.quad = new FullScreenQuad();
    this.diagnosticUniforms = {
      uDiagnosticMode: { value: 1 }, uDiagnosticPick: { value: false }, uDiagnosticGain: { value: 3 },
      uDiagnosticStride: { value: 1 }, uDiagnosticSolo: { value: false },
      uDiagnosticId: { value: this.selection },
    };
    this.diagnostics = {};
    this.underpaint = {};
    for (const key of ['occlusion', 'castShadow', 'tonalShadow', 'highlight']) {
      const original = painter.layers[key].material;
      this.diagnostics[key] = makeMaterial(key === 'highlight'
        ? instrumentHighlight(original.fragmentShader) : instrumentShadow(original.fragmentShader),
      { ...original.uniforms, ...this.diagnosticUniforms }, { ...original.defines });
      if (key !== 'highlight') this.underpaint[key] = makeMaterial(original.fragmentShader
        .replace('gl_FragColor = vec4(ink, alpha);', 'gl_FragColor = vec4(pigment * uTint, underAlpha);'),
      { ...original.uniforms }, { ...original.defines });
    }
    const cast = painter.layers.castShadow.material;
    this.diagnostics.castEdge = makeMaterial(instrumentShadow(cast.fragmentShader, true),
      { ...cast.uniforms, ...this.diagnosticUniforms }, { ...cast.defines });
    this.diagnostics.patchEdge = makeMaterial(instrumentPatch(painter.patches.paint.fragmentShader), {
      ...painter.patches.paint.uniforms, ...this.diagnosticUniforms,
      tMask: { value: null }, uChannel: { value: new THREE.Vector4() },
      uColor: { value: new THREE.Vector3() }, uPigment: { value: 0 }, uOpacity: { value: 1 },
    });
    this.patchPaint = makeMaterial(painter.patches.paint.fragmentShader, { ...this.diagnostics.patchEdge.uniforms });
    this.edgePaint = makeMaterial(cast.fragmentShader.replace('gl_FragColor = vec4(ink, alpha);', 'gl_FragColor = castEdgePaint(p);'),
      { ...cast.uniforms }, { ...cast.defines });
    this.display = makeMaterial(displayFragment, {
      tInput: { value: null }, tContext: { value: painter.patchedBase.texture },
      uResolution: { value: painter.resolution }, uDisplay: { value: 0 },
      uChannel: { value: new THREE.Vector4(1, 0, 0, 0) }, uContext: { value: true },
    });
    // Same source-over operations and ordering as the production compositor.
    this.build = makeMaterial(lightingCompositeFragment.replace('uniform int uView;', 'uniform int uView; uniform int uBuild;')
      .replace('vec3 result = over(over(over(over(base, tonal), castInk), contact), light);', `
        vec3 result = base;
        if (uBuild > 0) result = over(result, tonal);
        if (uBuild > 1) result = over(result, castInk);
        if (uBuild > 2) result = over(result, contact);
        if (uBuild > 3) result = over(result, light);`),
    { ...painter.composite.uniforms, uView: { value: 0 }, uBuild: { value: 4 } });
    this.createUI(setView);
    // An explicit development handle supports deterministic GPU checks.
    window.paintInspector = this;
  }

  createUI(setView) {
    document.title = 'Paint anatomy · Procedural World';
    document.querySelector('#app').classList.add('inspector-active');
    this.ui = document.createElement('section');
    this.ui.className = 'paint-inspector';
    this.ui.innerHTML = `
      <header class="inspector-heading"><div><a href="./" class="inspector-back">pw. <span>PROCEDURAL WORLD / LAB</span></a>
        <h1>Paint anatomy<span>.</span></h1></div><p>A room, an image,<br>and the marks in between.</p></header>
      <aside class="inspector-layers" aria-label="Rendering components"><p class="inspector-kicker">01 — FOLLOW THE PASSES</p>
        ${stages.map((stage, i) => `<button class="inspector-stage" data-stage="${stage.key}" style="--stage-color:${stage.color}">
          <span class="stage-number">${String(i + 1).padStart(2, '0')}</span><span><strong>${stage.title}</strong><small>${stage.tag}</small></span><span class="stage-dot"></span></button>`).join('')}
        <div class="inspector-premise"><strong>No brush meshes in the room.</strong><p>These passes work on the camera image. Their geometry tests control where the paint contributes.</p></div>
      </aside>
      <div class="inspector-workspace">
        <nav class="inspector-layout" aria-label="Inspection layout">
          <button data-layout="stack">Layer stack</button><button data-layout="layer" aria-pressed="true">Inspect a pass</button><button data-layout="build">Build the image</button>
          <select id="inspector-camera" aria-label="Camera view"><option value="interior">Inside</option><option value="perspective">Perspective</option><option value="top">Top</option></select>
        </nav>
        <div class="inspector-stage-heading"><div><p class="inspector-kicker" id="inspector-tag"></p><h2 id="inspector-title"></h2></div><span class="inspector-badge">LIVE GPU PASSES</span></div>
        <div class="inspector-modes" aria-label="Pass display">
          <button data-mode="paint">Actual paint</button><button data-mode="colors">Stroke colors</button><button data-mode="mask">Driving mask</button><button data-mode="footprints">Before final gate</button><button data-mode="underpaint">Underpainting</button>
        </div>
        <div class="inspector-viewport-frame"><span id="inspector-view-label">COLORED STAMP CONTRIBUTIONS</span><span class="inspector-drag-hint">DRAG TO ORBIT · SCROLL TO ZOOM</span></div>
        <div class="inspector-stack" hidden><div class="stack-planes"></div><p>Image planes in compositing order. Separation is explanatory, not depth in the room.</p></div>
        <div class="inspector-tools">
          <label class="inspector-check"><input id="inspector-solo" type="checkbox"> Pick one impression</label>
          <label>Show <select id="inspector-density"><option value="1">All anchors</option><option value="2">¼ of anchors</option><option value="3">⅑ of anchors</option></select></label>
          <label>Visibility gain <input id="inspector-gain" type="range" min="1" max="10" step="0.5" value="3"><output id="inspector-gain-value">3×</output></label>
          <label id="inspector-pigment-label" hidden>Pigment <input id="inspector-pigment" type="range" min="0" max="15" value="8"><output id="inspector-pigment-value">08</output></label>
          <label class="inspector-check"><input id="inspector-context" type="checkbox" checked> Room ghost</label>
          <span id="inspector-selection" role="status">Each anchor gets a stable color. Overlaps mix.</span>
        </div>
        <div class="inspector-build" hidden><label>Composite up to <input id="inspector-build" type="range" min="0" max="4" step="1" value="4"><output id="inspector-build-value">Highlights</output></label><p>Base patches → tonal shadows → cast shadows & boundary → contact/AO → highlights</p></div>
        <article class="inspector-explanation"><span class="explanation-mark">↳</span><div><p id="inspector-description"></p><p class="inspector-caveat" id="inspector-caveat"></p></div></article>
      </div>
      <footer class="inspector-footer"><span>BRANCH / feat/paint-layer-inspector</span><span>SCREEN MARKS ≠ SURFACE-ATTACHED STROKES</span></footer>`;
    document.querySelector('#app').append(this.ui);
    this.$ = selector => this.ui.querySelector(selector);
    for (const button of this.ui.querySelectorAll('[data-stage]')) button.addEventListener('click', () => {
      this.stage = button.dataset.stage; this.clearSelection(); this.layout = 'layer'; this.updateUI(); this.requestRender();
    });
    for (const button of this.ui.querySelectorAll('[data-mode]')) button.addEventListener('click', () => {
      this.mode = button.dataset.mode; this.updateUI(); this.requestRender();
    });
    for (const button of this.ui.querySelectorAll('[data-layout]')) button.addEventListener('click', () => {
      this.layout = button.dataset.layout; this.stackDirty = true; this.updateUI(); this.requestRender();
    });
    this.$('#inspector-camera').addEventListener('change', event => { this.clearSelection(); this.stackDirty = true; setView(event.target.value, false); });
    this.$('#inspector-solo').addEventListener('change', event => {
      this.solo = event.target.checked;
      this.$('#inspector-selection').textContent = this.solo ? 'Click a colored impression in the image to isolate its anchor.' : 'Each anchor gets a stable color. Overlaps mix.';
      this.host.classList.toggle('inspector-picking', this.solo); this.requestRender();
    });
    this.$('#inspector-density').addEventListener('change', event => {
      this.diagnosticUniforms.uDiagnosticStride.value = Number(event.target.value); this.requestRender();
    });
    this.$('#inspector-gain').addEventListener('input', event => {
      this.diagnosticUniforms.uDiagnosticGain.value = Number(event.target.value);
      this.$('#inspector-gain-value').value = `${event.target.value}×`; this.requestRender();
    });
    this.$('#inspector-pigment').addEventListener('input', event => {
      this.pigmentIndex = Number(event.target.value); this.clearSelection(); this.updateUI(); this.requestRender();
    });
    this.$('#inspector-context').addEventListener('change', event => {
      this.display.uniforms.uContext.value = event.target.checked; this.requestRender();
    });
    this.$('#inspector-build').addEventListener('input', event => {
      this.build.uniforms.uBuild.value = Number(event.target.value);
      this.$('#inspector-build-value').value = ['Base patches', 'Tonal shadows', 'Cast shadows', 'Contact / AO', 'Highlights'][Number(event.target.value)];
      this.requestRender();
    });
    // Capture before OrbitControls so a picking click never rotates the camera.
    this.host.addEventListener('pointerdown', event => {
      if (!this.solo || this.layout !== 'layer' || !['colors', 'footprints'].includes(this.mode)) return;
      event.preventDefault(); event.stopImmediatePropagation(); this.pick(event);
    }, true);
    this.createStack();
    this.updateUI();
  }

  clearSelection() {
    this.selection.set(-1000, -1000);
    if (this.$) this.$('#inspector-selection').textContent = this.solo
      ? 'Click a colored impression in the image to isolate its anchor.' : 'Each anchor gets a stable color. Overlaps mix.';
  }

  updateUI() {
    const stage = stages.find(stage => stage.key === this.stage);
    const strokes = stage.kind === 'stroke';
    if (this.mode === 'underpaint' && !this.underpaint[this.stage]) this.mode = 'colors';
    for (const button of this.ui.querySelectorAll('[data-stage]')) button.setAttribute('aria-pressed', String(button.dataset.stage === this.stage));
    for (const button of this.ui.querySelectorAll('[data-layout]')) button.setAttribute('aria-pressed', String(button.dataset.layout === this.layout));
    if (!strokes && this.mode === 'footprints') this.mode = 'colors';
    for (const button of this.ui.querySelectorAll('[data-mode]')) {
      button.setAttribute('aria-pressed', String(button.dataset.mode === this.mode));
      button.disabled = button.dataset.mode === 'footprints' && !strokes;
      if (button.dataset.mode === 'underpaint') button.disabled = !this.underpaint[this.stage];
      if (button.dataset.mode === 'colors') button.textContent = strokes ? 'Stroke colors' : stage.kind === 'fill' ? 'Pigment IDs' : 'Source field';
    }
    this.$('#inspector-tag').textContent = this.layout === 'stack' ? '02 — SEPARATE IMAGE PLANES' : this.layout === 'build' ? '03 — SOURCE-OVER COMPOSITING' : stage.tag;
    this.$('#inspector-title').textContent = this.layout === 'stack' ? 'An exploded painting.' : this.layout === 'build' ? 'One layer at a time.' : stage.title;
    this.$('#inspector-description').textContent = this.layout === 'stack'
      ? 'The bottom plane is the rounded base. Tonal shadows, cast shadows, contact/AO, then highlights are laid over it. Click a plane to inspect its pass. Contour coats are included in their parent plane.'
      : this.layout === 'build' ? 'This uses the same buffers, source-over equations and ordering as the actual compositor. Move the slider to add or remove successive lighting overlays. The base already contains quantized 3D lighting.' : stage.text;
    this.$('#inspector-caveat').textContent = this.layout === 'layer' && strokes
      ? this.mode === 'footprints' ? 'Final energy/opacity gate removed for inspection. Geometry-dependent orientation and contour-search tests remain. This is a footprint diagnostic, not another production layer.'
        : 'Colors identify grid anchors, not 3D objects. Gain exaggerates visibility. These are contributions before normalization and final mixing, not a reconstruction. Orientation may vary across receiving surfaces.'
      : this.layout === 'layer' && stage.kind === 'fill' ? 'Pigment IDs are shared across disconnected regions. Driving mask isolates the selected rounded pigment; it is not an object boundary.' : '';
    this.$('#inspector-view-label').textContent = this.mode === 'colors' ? strokes ? 'COLORED STAMP CONTRIBUTIONS' : 'SOURCE / IDENTITIES'
      : this.mode === 'footprints' ? 'CANDIDATE FOOTPRINTS · FINAL GATE REMOVED' : this.mode === 'mask' ? 'DRIVING MEASUREMENT / MASK' : 'ACTUAL PASS OUTPUT';
    if (this.stage === 'highlight' && this.mode === 'mask') this.$('#inspector-view-label').textContent = 'R: SPECULAR · G: BOUNCE · B: DIRECT DIFFUSE';
    if (this.stage === 'patchEdge' && this.mode === 'paint') this.$('#inspector-view-label').textContent = 'SELECTED PIGMENT PASS · FILL + CONTOUR COAT';
    if (this.mode === 'underpaint') this.$('#inspector-view-label').textContent = 'SMOOTH GAP-FILLING UNDERPAINT · NO STAMPS';
    this.$('.inspector-modes').hidden = this.layout !== 'layer';
    this.$('.inspector-tools').hidden = this.layout !== 'layer';
    this.$('.inspector-stack').hidden = this.layout !== 'stack';
    this.$('.inspector-build').hidden = this.layout !== 'build';
    this.$('.inspector-viewport-frame').hidden = this.layout === 'stack';
    this.ui.dataset.layout = this.layout;
    this.host.style.visibility = this.layout === 'stack' ? 'hidden' : 'visible';
    for (const id of ['inspector-solo', 'inspector-density', 'inspector-gain']) this.$(`#${id}`).disabled = !strokes || !['colors', 'footprints'].includes(this.mode);
    this.$('#inspector-pigment-label').hidden = !['patches', 'patchEdge'].includes(this.stage);
    this.$('#inspector-pigment-value').value = String(this.pigmentIndex).padStart(2, '0');
    // Let CSS and the native render canvas share exactly the same viewport.
    requestAnimationFrame(() => this.alignHost());
  }

  alignHost() {
    const frame = this.$('.inspector-viewport-frame');
    // The stack occupies the same grid cell even when the normal frame is hidden.
    const rect = (this.layout === 'stack' ? this.$('.inspector-stack') : frame).getBoundingClientRect();
    const app = document.querySelector('#app').getBoundingClientRect();
    Object.assign(this.host.style, { left: `${rect.left - app.left}px`, top: `${rect.top - app.top}px`,
      width: `${rect.width}px`, height: `${rect.height}px`, right: 'auto', bottom: 'auto' });
  }

  createStack() {
    const legend = document.createElement('nav');
    legend.className = 'stack-legend'; legend.setAttribute('aria-label', 'Composite layer order');
    this.$('.inspector-stack').append(legend);
    this.stackLayers = ['patches', 'tonalShadow', 'castShadow', 'occlusion', 'highlight'].map((key, index) => {
      const stage = stages.find(stage => stage.key === key);
      const button = document.createElement('button');
      button.className = 'stack-plane'; button.style.setProperty('--plane', index);
      button.style.setProperty('--stage-color', stage.color);
      button.innerHTML = '<canvas></canvas>';
      button.setAttribute('aria-label', `Inspect ${stage.title}`);
      button.addEventListener('click', () => { this.stage = key; this.layout = 'layer'; this.clearSelection(); this.updateUI(); this.requestRender(); });
      const label = document.createElement('button');
      label.textContent = `${String(index + 1).padStart(2, '0')} / ${stage.title}`;
      label.style.setProperty('--stage-color', stage.color);
      label.addEventListener('click', () => button.click());
      legend.prepend(label);
      this.$('.stack-planes').append(button);
      return { key, canvas: button.querySelector('canvas') };
    });
    this.resizeObserver = new ResizeObserver(() => { this.alignHost(); this.stackDirty = true; });
    this.resizeObserver.observe(this.$('.inspector-workspace'));
  }

  configurePatch() {
    const batch = this.painter.getPigmentBatch(this.pigmentIndex);
    const u = this.diagnostics.patchEdge.uniforms;
    u.tMask.value = batch.maskTexture;
    u.uChannel.value.set(0, 0, 0, 0).setComponent(batch.maskChannel, 1);
    u.uColor.value.copy(batch.color); u.uPigment.value = batch.id; u.uOpacity.value = batch.opacity;
    return batch;
  }

  draw(material, target = null) {
    this.renderer.setRenderTarget(target); this.quad.material = material; this.quad.render(this.renderer);
  }

  show(texture, type = 0, channel = [1, 0, 0, 0], target = null) {
    const u = this.display.uniforms;
    u.tInput.value = texture; u.uDisplay.value = type; u.uChannel.value.set(...channel);
    this.draw(this.display, target);
  }

  render() {
    const { painter, renderer } = this;
    const width = Math.round(painter.resolution.x), height = Math.round(painter.resolution.y);
    if (this.target.width !== width || this.target.height !== height) { this.target.setSize(width, height); this.stackDirty = true; }
    if (this.layout === 'stack') {
      if (this.stackDirty) { this.captureStack(); this.stackDirty = false; }
      return;
    }
    if (this.layout === 'build') { this.draw(this.build); return; }
    const kind = stages.find(stage => stage.key === this.stage).kind;
    const batch = ['patchEdge', 'patches'].includes(this.stage) ? this.configurePatch() : null;
    if (kind === 'stroke' && ['colors', 'footprints'].includes(this.mode)) {
      this.diagnosticUniforms.uDiagnosticMode.value = this.mode === 'footprints' ? 2 : 1;
      this.diagnosticUniforms.uDiagnosticPick.value = false;
      this.diagnosticUniforms.uDiagnosticSolo.value = this.solo && this.selection.x > -1000;
      this.draw(this.diagnostics[this.stage], this.target);
      this.show(this.target.texture);
    } else if (this.mode === 'underpaint') {
      this.draw(this.underpaint[this.stage], this.target); this.show(this.target.texture);
    } else if (this.mode === 'mask') {
      if (batch) this.show(batch.maskTexture, 1, [0, 1, 2, 3].map(i => Number(i === batch.maskChannel)));
      else if (this.stage === 'scene') this.show(painter.albedo.texture, 2);
      else if (this.stage === 'pigment') this.show(painter.paint.texture, 1, [0, 0, 0, 1]);
      else {
        const layer = painter.layers[this.stage === 'castEdge' ? 'castShadow' : this.stage];
        this.show(layer.maskTexture, this.stage === 'highlight' ? 2 : this.stage === 'tonalShadow' ? 6 : 1,
          ['castShadow', 'castEdge', 'tonalShadow'].includes(this.stage) ? [0, 0, 0, 1] : [1, 0, 0, 0]);
      }
    } else if (this.stage === 'scene') this.show(painter.beauty.texture, 4);
    else if (this.stage === 'pigment') this.show(this.mode === 'colors' ? painter.brush : painter.paint.texture, 2);
    else if (this.stage === 'patches') this.show(this.mode === 'colors' ? painter.patches.ids.texture : painter.patchedBase.texture, this.mode === 'colors' ? 3 : 2);
    else if (this.stage === 'patchEdge') {
      // This is the exact selected pigment's source-over pass, including its fill.
      this.draw(this.patchPaint, this.target); this.show(this.target.texture);
    } else if (this.stage === 'castEdge') {
      this.draw(this.edgePaint, this.target); this.show(this.target.texture);
    } else this.show(painter.layers[this.stage === 'castEdge' ? 'castShadow' : this.stage].texture);
    renderer.setRenderTarget(null);
  }

  pick(event) {
    if (!this.diagnostics[this.stage]) return;
    const rect = this.host.getBoundingClientRect();
    this.configurePatch();
    const u = this.diagnosticUniforms;
    u.uDiagnosticMode.value = this.mode === 'footprints' ? 2 : 1;
    u.uDiagnosticPick.value = true; u.uDiagnosticSolo.value = false;
    this.draw(this.diagnostics[this.stage], this.target);
    const bytes = new Uint8Array(4);
    const x = Math.max(0, Math.min(this.target.width - 1, Math.floor((event.clientX - rect.left) / rect.width * this.target.width)));
    const y = Math.max(0, Math.min(this.target.height - 1, Math.floor((rect.bottom - event.clientY) / rect.height * this.target.height)));
    this.renderer.readRenderTargetPixels(this.target, x, y, 1, 1, bytes);
    u.uDiagnosticPick.value = false;
    if (bytes.some(Boolean)) {
      this.selection.set(bytes[0] * 256 + bytes[1] - 1024, bytes[2] * 256 + bytes[3] - 1024);
      this.$('#inspector-selection').textContent = `Solo anchor (${this.selection.x}, ${this.selection.y}). Click another mark or uncheck to restore all.`;
    } else this.$('#inspector-selection').textContent = 'No contributing impression here. Try a colored area or “Before final gate”.';
    this.requestRender();
  }

  captureStack() {
    const width = 440, height = Math.max(1, Math.round(width * this.painter.resolution.y / this.painter.resolution.x));
    this.captureTarget.setSize(width, height);
    const bytes = new Uint8Array(width * height * 4);
    for (const { key, canvas } of this.stackLayers) {
      const texture = key === 'patches' ? this.painter.patchedBase.texture : this.painter.layers[key].texture;
      this.show(texture, key === 'patches' ? 2 : 5, [1, 0, 0, 0], this.captureTarget);
      this.renderer.readRenderTargetPixels(this.captureTarget, 0, 0, width, height, bytes);
      canvas.width = width; canvas.height = height;
      const ctx = canvas.getContext('2d'), image = ctx.createImageData(width, height);
      for (let y = 0; y < height; y++) image.data.set(bytes.subarray(y * width * 4, (y + 1) * width * 4), (height - 1 - y) * width * 4);
      ctx.putImageData(image, 0, 0);
    }
    this.renderer.setRenderTarget(null);
  }
}
