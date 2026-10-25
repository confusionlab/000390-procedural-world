import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { screenVertex } from './paintShaders.js';
import { ContourResolve } from './ContourResolve.js';

const MAX_PIGMENTS = 24;
const shared = /* glsl */ `
  uniform sampler2D tIds;
  uniform vec2 uResolution;
  uniform float uCount;
  uniform float uRadius;
  uniform float uPixelSize;
  float pigmentAt(vec2 p) {
    return floor(texture2D(tIds, clamp(p / uResolution, vec2(0.0), vec2(1.0))).r * 255.0 + 0.5);
  }
  vec4 groupMask(float id, float group) {
    return vec4(1.0) - step(vec4(0.5), abs(vec4(id) - (vec4(0.0, 1.0, 2.0, 3.0) + group * 4.0)));
  }
`;

// A finite palette identifies pigment, independently of object/UV/material IDs.
const classifyFragment = /* glsl */ `
  uniform sampler2D tInput;
  uniform vec3 uPalette[24];
  uniform int uCount;
  varying vec2 vUv;
  void main() {
    vec3 color = texture2D(tInput, vUv).rgb;
    float best = 1e10;
    float id = 0.0;
    for (int i = 0; i < 24; i++) {
      if (i >= uCount) break;
      vec3 delta = color - uPalette[i];
      float error = dot(delta * delta, vec3(0.28, 0.52, 0.20));
      if (error < best) { best = error; id = float(i); }
    }
    gl_FragColor = vec4(id / 255.0, 0.0, 0.0, 1.0);
  }
`;

// Opening = erode with a round brush, then stamp that brush over the surviving
// centers. A square pigment corner cannot survive as a perfectly sharp point.
const erodeFragment = /* glsl */ `
  ${shared}
  uniform float uGroup;
  varying vec2 vUv;
  void main() {
    vec2 p = vUv * uResolution;
    vec4 mask = groupMask(pigmentAt(p), uGroup);
    for (int i = 0; i < 16; i++) {
      float angle = float(i) * 0.3926990817;
      vec2 offset = vec2(cos(angle), sin(angle)) * uRadius;
      mask = min(mask, groupMask(pigmentAt(p + offset), uGroup));
    }
    gl_FragColor = mask;
  }
`;
const roundFragment = /* glsl */ `
  ${shared}
  uniform sampler2D tEroded;
  uniform float uGroup;
  varying vec2 vUv;
  float samePigment(vec2 p, float id) { return 1.0 - step(0.5, abs(pigmentAt(p) - id)); }
  float alongSupport(vec2 p, float id) {
    // Filter binary membership, never numeric pigment IDs. Nearest-only probes
    // miss the staircase midpoint of a 1–2 pixel diagonal, repeating a gap at
    // every raster step even though the original ribbon is connected.
    vec2 cell = (floor(p / uPixelSize - 0.5) + 0.5) * uPixelSize;
    vec2 f = fract(p / uPixelSize - 0.5);
    return mix(mix(samePigment(cell, id), samePigment(cell + vec2(uPixelSize, 0.0), id), f.x),
      mix(samePigment(cell + vec2(0.0, uPixelSize), id), samePigment(cell + vec2(uPixelSize), id), f.x), f.y);
  }
  // A long narrow ribbon needs a smaller brush than a broad color mass. Keep
  // its connected body rather than eroding it into isolated surviving dabs.
  // Opposing across samples distinguish a ribbon from a large patch corner.
  float ribbonAt(vec2 p, float id) {
    float alongReach = max(2.0, uRadius * 1.5);
    float acrossReach = uRadius + 1.5;
    for (int i = 0; i < 32; i++) {
      float angle = float(i) * 0.0981747704;
      vec2 tangent = vec2(cos(angle), sin(angle));
      vec2 normal = vec2(-tangent.y, tangent.x);
      if (alongSupport(p + tangent * alongReach, id) > 0.25
          && alongSupport(p - tangent * alongReach, id) > 0.25
          && samePigment(p + normal * acrossReach, id) < 0.5
          && samePigment(p - normal * acrossReach, id) < 0.5) return 1.0;
    }
    return 0.0;
  }
  void main() {
    vec4 mask = texture2D(tEroded, vUv);
    for (int i = 0; i < 16; i++) {
      float angle = float(i) * 0.3926990817;
      vec2 offset = vec2(cos(angle), sin(angle)) * uRadius / uResolution;
      mask = max(mask, texture2D(tEroded, clamp(vUv + offset, vec2(0.0), vec2(1.0))));
    }
    vec2 p = vUv * uResolution;
    float id = pigmentAt(p);
    vec4 original = groupMask(id, uGroup);
    if (uRadius > 0.0 && dot(abs(mask - original), vec4(1.0)) > 0.05) {
      mask = mix(mask, original, ribbonAt(p, id));
    }
    gl_FragColor = mask;
  }
`;

// A dominant neighboring pigment undercoats gaps between rounded color masks.
// This never averages RGB: it selects one real pigment, preserving flat fills.
const underpaintFragment = /* glsl */ `
  ${shared}
  uniform vec3 uPalette[24];
  varying vec2 vUv;
  void main() {
    vec2 p = vUv * uResolution;
    float ids[17];
    ids[0] = pigmentAt(p);
    for (int i = 1; i < 17; i++) {
      float angle = float(i - 1) * 0.3926990817;
      ids[i] = pigmentAt(p + vec2(cos(angle), sin(angle)) * uRadius);
    }
    float best = -1.0;
    int winner = int(ids[0]);
    for (int i = 0; i < 17; i++) {
      float count = i == 0 ? 0.15 : 0.0;
      for (int j = 0; j < 17; j++) count += 1.0 - step(0.5, abs(ids[i] - ids[j]));
      if (count > best) { best = count; winner = int(ids[i]); }
    }
    gl_FragColor = vec4(uPalette[winner], 1.0);
  }
`;

const batchFragment = /* glsl */ `
  uniform sampler2D tMask;
  uniform sampler2D tStroke;
  uniform sampler2D tBrush;
  uniform vec2 uResolution;
  uniform vec4 uChannel;
  uniform vec3 uColor;
  uniform float uRadius;
  uniform float uEdgeTexture;
  uniform float uPigment;
  uniform float uOpacity;
  varying vec2 vUv;
  float maskAt(vec2 p) {
    return dot(texture2D(tMask, clamp(p / uResolution, vec2(0.0), vec2(1.0))), uChannel);
  }
  void main() {
    vec2 p = vUv * uResolution;
    float mask = maskAt(p);
    // Interiors are opaque, quiet pigment. Work only near the patch perimeter.
    float span = max(1.0, uRadius * 0.65);
    vec2 grad = vec2(maskAt(p + vec2(span, 0.0)) - maskAt(p - vec2(span, 0.0)),
      maskAt(p + vec2(0.0, span)) - maskAt(p - vec2(0.0, span)));
    float edge = length(grad);
    float alpha = smoothstep(0.04, 0.96, mask);
    float contourInk = 1.0;
    if (edge > 0.04 && uEdgeTexture > 0.0) {
      float spacing = max(8.0, uRadius * 3.0);
      vec2 grid = floor(p / spacing);
      float paint = 0.0;
      float total = 0.0;
      float bristles = 0.0;
      for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        vec2 site = (grid + vec2(float(x), float(y)) + 0.5) * spacing;
        float reach = spacing * 0.65;
        vec2 gradient = vec2(maskAt(site + vec2(reach, 0.0)) - maskAt(site - vec2(reach, 0.0)),
          maskAt(site + vec2(0.0, reach)) - maskAt(site - vec2(0.0, reach))) / (2.0 * reach);
        float slope = length(gradient);
        if (slope > 0.002) {
          vec2 normal = gradient / slope;
          vec2 tangent = vec2(-normal.y, normal.x);
          float distance = clamp((maskAt(site) - 0.5) / slope, -spacing * 0.8, spacing * 0.8);
          vec2 center = site - normal * distance;
          vec2 delta = p - center;
          float along = dot(delta, tangent) / (spacing * 1.65) + 0.5;
          float weight = texture2D(tStroke, vec2(0.5, along)).a
            * (1.0 - smoothstep(spacing * 0.65, spacing * 1.05, length(p - site)));
          float side = texture2D(tStroke, vec2(0.15, along)).a;
          float across = dot(delta, normal) + (side - 0.5) * uRadius * 0.3;
          float stroke = smoothstep(-0.65, 0.65, across);
          paint += stroke * weight;
          total += weight;
          bristles += sin(across * 2.1 + uPigment * 0.7) * weight;
        }
      }
      if (total > 0.0) {
        float coat = uEdgeTexture * smoothstep(0.03, 0.3, total) * smoothstep(0.04, 0.25, edge);
        float paintedAlpha = mix(alpha, paint / total, coat);
        // An edge coat may feather outward, but must not punch through a
        // loaded pigment body or lay opaque neighboring dabs across a ribbon.
        alpha = clamp(paintedAlpha, alpha * 0.92, min(1.0, alpha + 0.22));
        // A slight loaded-pigment ridge, with parallel bristles running along
        // the contour. Its width is bounded by the patch's brush footprint.
        contourInk += coat * smoothstep(0.4, 0.85, mask) * (0.018 + bristles / total * 0.018);
      }
    }
    // The same pigment shares one restrained field, including across separate
    // connected patches. It is never a new random noise layer for every pixel.
    float grain = texture2D(tBrush, (p + vec2(uPigment * 73.0, uPigment * 113.0)) / 1024.0).r;
    vec3 ink = uColor * (1.0 + (grain - 0.5) * 0.06) * contourInk;
    gl_FragColor = vec4(ink, alpha * uOpacity);
  }
`;

export class PigmentPatches {
  constructor(brush, stroke, { enabled = true, width = 8, edgeTexture = 0.85, steps = 4 } = {}) {
    this.settings = { enabled, width, edgeTexture, steps };
    this.resolution = new THREE.Vector2(1, 1);
    this.ids = new THREE.WebGLRenderTarget(1, 1, {
      depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
    });
    this.ids.texture.name = 'Screen-space pigment identities';
    this.eroded = Array.from({ length: 6 }, () => new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false }));
    this.masks = this.eroded.map(target => target.clone());
    this.rounded = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
    this.contours = new ContourResolve({ packedMasks: true });
    this.masks.forEach((target, i) => { target.texture.name = `Rounded pigment masks ${i * 4}–${i * 4 + 3}`; });
    this.sample = new THREE.WebGLRenderTarget(32, 32, { depthBuffer: false });
    this.paletteDirty = true;
    this.palette = Array.from({ length: MAX_PIGMENTS }, () => new THREE.Vector3());
    this.batches = [];
    const material = (fragmentShader, uniforms, transparent = false) => new THREE.ShaderMaterial({
      vertexShader: screenVertex, fragmentShader, uniforms, depthTest: false, depthWrite: false,
      toneMapped: false, transparent, blending: transparent ? THREE.NormalBlending : THREE.NoBlending,
    });
    const common = {
      tIds: { value: this.ids.texture }, uResolution: { value: this.resolution },
      uRadius: { value: width * 0.5 }, uCount: { value: 16 },
      uPixelSize: { value: 1 },
    };
    this.classify = material(classifyFragment, {
      tInput: { value: null }, uPalette: { value: this.palette }, uCount: { value: 16 },
    });
    this.copy = material(`uniform sampler2D tInput; varying vec2 vUv;
      void main() { gl_FragColor = texture2D(tInput, vUv); }`, { tInput: { value: null } });
    this.erode = material(erodeFragment, { ...common, uGroup: { value: 0 } });
    this.round = material(roundFragment, { ...common, uGroup: { value: 0 }, tEroded: { value: null } });
    this.underpaint = material(underpaintFragment, { ...common, uPalette: { value: this.palette } });
    this.paint = material(batchFragment, {
      tMask: { value: null }, tStroke: { value: stroke }, tBrush: { value: brush },
      uResolution: common.uResolution, uRadius: common.uRadius,
      uChannel: { value: new THREE.Vector4() }, uColor: { value: new THREE.Vector3() },
      uEdgeTexture: { value: edgeTexture }, uPigment: { value: 0 }, uOpacity: { value: 1 },
    }, true);
    this.quad = new FullScreenQuad();
    this.setOptions({ steps });
  }

  setOptions(options) {
    if (typeof options.enabled === 'boolean') this.settings.enabled = options.enabled;
    if (Number.isFinite(options.width)) this.settings.width = THREE.MathUtils.clamp(options.width, 0, 12);
    if (Number.isFinite(options.edgeTexture)) this.settings.edgeTexture = THREE.MathUtils.clamp(options.edgeTexture, 0, 1);
    this.erode.uniforms.uRadius.value = this.settings.width * 0.5;
    this.paint.uniforms.uEdgeTexture.value = this.settings.edgeTexture;
    if (Number.isFinite(options.steps)) {
      this.settings.steps = THREE.MathUtils.clamp(Math.round(options.steps), 3, 6);
      const colors = this.palette.slice(0, this.settings.steps * 4);
      this.paletteDirty = true;
      this.batches = colors.map((color, i) => ({ id: i, color: this.palette[i], opacity: 1,
        maskTexture: this.masks[Math.floor(i / 4)].texture, maskChannel: i % 4 }));
      this.classify.uniforms.uCount.value = this.erode.uniforms.uCount.value = colors.length;
    }
  }

  setPalette(colors) {
    if (!Array.isArray(colors) || colors.length < 1 || colors.length > MAX_PIGMENTS) {
      throw new RangeError('A pigment palette must contain 1–24 display RGB colors');
    }
    colors.forEach((color, i) => this.palette[i].set(...color));
    this.batches = colors.map((_, i) => ({ id: i, color: this.palette[i], opacity: 1,
      maskTexture: this.masks[Math.floor(i / 4)].texture, maskChannel: i % 4 }));
    this.classify.uniforms.uCount.value = this.erode.uniforms.uCount.value = colors.length;
    this.paletteDirty = false;
  }

  learnPalette(renderer, input) {
    this.copy.uniforms.tInput.value = input;
    renderer.setRenderTarget(this.sample);
    this.quad.material = this.copy;
    this.quad.render(renderer);
    const bytes = new Uint8Array(32 * 32 * 4);
    renderer.readRenderTargetPixels(this.sample, 0, 0, 32, 32, bytes);
    const samples = Array.from({ length: 32 * 32 }, (_, i) =>
      [bytes[i * 4] / 255, bytes[i * 4 + 1] / 255, bytes[i * 4 + 2] / 255]);
    const error = (a, b) => (a[0] - b[0]) ** 2 * 0.28 + (a[1] - b[1]) ** 2 * 0.52 + (a[2] - b[2]) ** 2 * 0.2;
    const centers = [samples[0].slice()];
    // Deterministic farthest seeds preserve small bright and dark pigments.
    while (centers.length < this.batches.length) {
      let farthest = samples[0];
      let distance = -1;
      for (const sample of samples) {
        const nearest = Math.min(...centers.map(center => error(center, sample)));
        if (nearest > distance) { distance = nearest; farthest = sample; }
      }
      centers.push(farthest.slice());
    }
    for (let iteration = 0; iteration < 10; iteration++) {
      const sums = centers.map(() => [0, 0, 0, 0]);
      for (const sample of samples) {
        let winner = 0;
        let distance = Infinity;
        centers.forEach((center, i) => {
          const delta = error(center, sample);
          if (delta < distance) { distance = delta; winner = i; }
        });
        sample.forEach((value, channel) => { sums[winner][channel] += value; });
        sums[winner][3]++;
      }
      sums.forEach((sum, i) => {
        if (sum[3]) centers[i] = sum.slice(0, 3).map(value => value / sum[3]);
      });
    }
    centers.sort((a, b) => a[0] * 0.2126 + a[1] * 0.7152 + a[2] * 0.0722 - b[0] * 0.2126 - b[1] * 0.7152 - b[2] * 0.0722);
    centers.forEach((color, i) => this.palette[i].set(...color));
    this.paletteDirty = false;
  }

  setSize(width, height, pixelRatio = 1) {
    this.resolution.set(width, height);
    this.round.uniforms.uPixelSize.value = 1 / pixelRatio;
    for (const target of [this.ids, this.rounded, ...this.eroded, ...this.masks]) target.setSize(Math.round(width * pixelRatio), Math.round(height * pixelRatio));
  }

  getBatch(index) {
    const batch = this.batches[index];
    if (!batch) throw new RangeError(`Unknown pigment batch: ${index}`);
    return batch;
  }

  render(renderer, input, output = null) {
    const draw = (material, target) => {
      renderer.setRenderTarget(target);
      this.quad.material = material;
      this.quad.render(renderer);
    };
    if (this.paletteDirty) this.learnPalette(renderer, input);
    this.classify.uniforms.tInput.value = input;
    draw(this.classify, this.ids);
    for (let group = 0; group < Math.ceil(this.batches.length / 4); group++) {
      this.erode.uniforms.uGroup.value = group;
      draw(this.erode, this.eroded[group]);
      this.round.uniforms.uGroup.value = group;
      this.round.uniforms.tEroded.value = this.eroded[group].texture;
      if (this.settings.width > 0 && this.contours.enabled) {
        draw(this.round, this.rounded);
        this.contours.render(renderer, this.rounded.texture, this.masks[group]);
      } else draw(this.round, this.masks[group]);
    }
    draw(this.underpaint, output);
    // Real ordered pigment passes, dark to light. Every disconnected region
    // of the same pigment is part of that pigment's mask, not an object texture.
    for (const batch of this.batches) {
      this.paint.uniforms.tMask.value = batch.maskTexture;
      this.paint.uniforms.uChannel.value.set(0, 0, 0, 0).setComponent(batch.maskChannel, 1);
      this.paint.uniforms.uColor.value.copy(batch.color);
      this.paint.uniforms.uPigment.value = batch.id;
      this.paint.uniforms.uOpacity.value = batch.opacity;
      const autoClear = renderer.autoClear;
      renderer.autoClear = false;
      try { draw(this.paint, output); } finally { renderer.autoClear = autoClear; }
    }
  }

  dispose() {
    [this.ids, this.sample, this.rounded, ...this.eroded, ...this.masks].forEach(target => target.dispose());
    this.contours.dispose();
    [this.classify, this.copy, this.erode, this.round, this.underpaint, this.paint].forEach(material => material.dispose());
    this.quad.dispose();
  }
}
