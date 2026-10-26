import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { createBrushAtlas, createStrokeStamp, createShadowBrushStamp } from './brushAtlas.js';
import { screenVertex, pigmentFragment, lightingLayerFragment, lightingCompositeFragment, softPresentationFragment } from './paintShaders.js';
import { LightingBuffers } from './LightingBuffers.js';
import { PigmentPatches } from './PigmentPatches.js';
import { highlightGuideFragment, highlightStrokeFragment } from './HighlightStrokes.js';
import { HighlightTransport } from './HighlightTransport.js';
import { BevelValues } from './BevelValues.js';
import { ContourResolve } from './ContourResolve.js';

export const LIGHTING_LAYER_DEFAULTS = {
  occlusion: { opacity: 0.81, brushSize: 2.25, spill: 1.5, tint: '#586579', seed: 19, enabled: true, radius: 1.15, spread: 44, blockSize: 80, strokeBlend: 1, textureStrength: 3.3, stampLength: 192, stampWidth: 144, stampLengthVariation: 20, stampWidthVariation: 15, stampGrain: 1 },
  castShadow: { opacity: 0.32, brushSize: 1.35, spill: 1.8, tint: '#798493', seed: 53, enabled: true, blockSize: 56, strokeBlend: 1, edgeWidth: 8, edgeStrength: 1, stampLength: 134, stampWidth: 100, stampLengthVariation: 20, stampWidthVariation: 15, stampGrain: 1 },
  tonalShadow: { opacity: 0.2, brushSize: 1.1, spill: 1.8, tint: '#a8b9cc', seed: 97, enabled: true, blockSize: 64, strokeBlend: 1, stampLength: 154, stampWidth: 116, stampLengthVariation: 20, stampWidthVariation: 15, stampGrain: 1 },
  highlight: { opacity: 0.75, brushSize: 1.2, spill: 0, tint: '#fff1d5', seed: 173, enabled: false, strokeWidth: 8, reflectionStrength: 1.8, matteStrength: 0.35, bounceStrength: 0.6 },
};

export class PainterlyRenderer {
  constructor(renderer, scene, { paintPatches = true, paintScale = 1, maxPaintSize = Infinity } = {}) {
    this.renderer = renderer;
    this.paintScale = paintScale;
    this.maxPaintSize = maxPaintSize;
    this.enabled = true;
    this.brush = createBrushAtlas();
    this.strokeStamp = createStrokeStamp();
    this.shadowStamp = createShadowBrushStamp();
    this.resolution = new THREE.Vector2(1, 1);
    this.beauty = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 2 });
    this.albedo = new THREE.WebGLRenderTarget(1, 1, { samples: 2 });
    this.paint = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
    this.beauty.texture.name = 'Linear lit scene';
    this.albedo.texture.name = 'Unlit pigment and silhouette';
    this.paint.texture.name = 'Flat paint and lighting bands';
    this.lighting = new LightingBuffers(scene);
    this.bevelValues = new BevelValues();
    this.strokeContours = new ContourResolve();
    this.rawStroke = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });

    // Geometry is shared. Only the unlit material cache is new; no mesh UVs,
    // normal maps, material textures, or model changes are needed by the effect.
    this.albedoScene = scene.clone();
    const materials = new Map();
    this.albedoScene.background = null;
    this.albedoScene.traverse(object => {
      // Glass is an overlay in the beauty pass. The pigment buffer must see
      // the surfaces behind it, rather than turning the glazing into a wall.
      if (object.isLight || object.userData.paintGlass || object.userData.aoOnly) {
        object.visible = false;
        return;
      }
      if (!object.isMesh) return;
      const original = object.material;
      const key = object.userData.paintGround ? 'ground' : original;
      if (!materials.has(key)) materials.set(key, new THREE.MeshBasicMaterial({
        color: original.color,
        side: original.side,
        opacity: object.userData.paintGround ? 0 : 1,
        blending: THREE.NoBlending,
        toneMapped: false,
      }));
      object.material = materials.get(key);
    });
    this.albedoMaterials = [...materials.values()];

    const uniforms = {
      tBrush: { value: this.brush },
      tAlbedo: { value: this.albedo.texture },
      uResolution: { value: this.resolution },
      uBrushSize: { value: 1 },
    };
    const shader = (fragmentShader, extra) => new THREE.ShaderMaterial({
      vertexShader: screenVertex,
      fragmentShader,
      uniforms: { ...uniforms, ...extra },
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
      toneMapped: false,
    });
    this.pigment = shader(pigmentFragment, {
      tBeauty: { value: this.beauty.texture },
      uSteps: { value: 4 },
      uPaper: { value: scene.background.clone().convertLinearToSRGB() },
    });
    this.highlightTransport = new HighlightTransport();
    this.highlightGuide = new THREE.WebGLRenderTarget(1, 1, {
      count: 2, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
    });
    this.highlightGuide.textures[0].name = 'Reflections / received bounce / direct diffuse / radiance tangent';
    this.highlightGuide.textures[1].name = 'Visibility-tested single-bounce color';
    this.layers = {};
    Object.entries(LIGHTING_LAYER_DEFAULTS).forEach(([name, defaults], index) => {
      const settings = { ...defaults };
      const target = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
      target.texture.name = `${name}: independent RGBA paint strokes`;
      const material = shader(index === 3 ? highlightStrokeFragment : lightingLayerFragment, {
        tPaint: { value: this.paint.texture },
        tHighlightGuide: { value: this.highlightGuide.texture },
        tSpecular: { value: this.highlightTransport.target.textures[0] },
        tDirectDiffuse: { value: this.highlightTransport.target.textures[1] },
        tBounce: { value: this.highlightGuide.textures[1] },
        tOcclusion: { value: this.lighting.wash.texture },
        tGeometry: { value: this.lighting.geometry.texture },
        tDepth: { value: this.lighting.geometry.depthTexture },
        tStrokeStamp: { value: this.strokeStamp },
        tShadowStamp: { value: this.shadowStamp },
        uStampLength: { value: settings.stampLength ?? 192 },
        uStampWidth: { value: settings.stampWidth ?? 144 },
        uStampLengthVariation: { value: settings.stampLengthVariation ?? 20 },
        uStampWidthVariation: { value: settings.stampWidthVariation ?? 15 },
        uStampGrain: { value: settings.stampGrain ?? 1 },
        uInverseProjection: this.lighting.spreadMaterial.uniforms.uInverseProjection,
        uBrushSize: { value: settings.brushSize },
        uOpacity: { value: settings.enabled ? settings.opacity : 0 },
        uSpill: { value: settings.spill },
        uSeed: { value: settings.seed },
        uBlockSize: { value: settings.blockSize ?? 36 },
        uStrokeBlend: { value: settings.strokeBlend ?? 1 },
        uTextureStrength: { value: settings.textureStrength ?? 1 },
        uEdgeWidth: { value: settings.edgeWidth ?? 0 },
        uEdgeStrength: { value: settings.edgeStrength ?? 0 },
        uPremultipliedOutput: { value: false },
        uStrokeWidth: { value: settings.strokeWidth ?? 8 },
        uReflectionStrength: { value: settings.reflectionStrength ?? 0 },
        uMatteStrength: { value: settings.matteStrength ?? 0 },
        uBounceStrength: { value: settings.bounceStrength ?? 0 },
        uGuideResolution: { value: new THREE.Vector2(1, 1) },
        uGeometryResolution: { value: new THREE.Vector2(1, 1) },
        uTint: { value: new THREE.Color(settings.tint).convertLinearToSRGB() },
      });
      material.defines = { LAYER_KIND: index };
      material.name = `${name} strokes`;
      this.layers[name] = { target, texture: target.texture, material, settings,
        maskTexture: index === 0 ? this.lighting.wash.texture : index === 1 ? this.lighting.geometry.texture : index === 3 ? this.highlightGuide.texture : this.paint.texture,
        sourceMaskTexture: index === 0 ? this.lighting.occlusion.texture : undefined,
        maskChannel: index === 0 ? 'r (broad occlusion)' : index === 3 ? 'rgb (material reflections, received bounce, matte sunlight)' : 'a' };
    });
    this.highlightMeasurement = shader(highlightGuideFragment, {
      tGeometry: { value: this.lighting.geometry.texture }, tDepth: { value: this.lighting.geometry.depthTexture },
      tSpecular: { value: this.highlightTransport.target.textures[0] },
      tDirectDiffuse: { value: this.highlightTransport.target.textures[1] },
      uInverseProjection: this.lighting.spreadMaterial.uniforms.uInverseProjection,
      uProjection: { value: new THREE.Matrix4() },
      uGeometryResolution: { value: new THREE.Vector2(1, 1) }, uBounceReach: { value: 1.25 },
    });
    this.lighting.setOcclusionOptions(this.layers.occlusion.settings.radius, this.layers.occlusion.settings.spread);
    this.composite = shader(lightingCompositeFragment, {
      tPaint: { value: this.paint.texture },
      tOcclusionLayer: { value: this.layers.occlusion.texture },
      tCastShadowLayer: { value: this.layers.castShadow.texture },
      tTonalShadowLayer: { value: this.layers.tonalShadow.texture },
      tHighlightLayer: { value: this.layers.highlight.texture },
      uPaper: this.pigment.uniforms.uPaper,
      uView: { value: 0 },
    });
    this.presentation = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
    this.presentation.texture.name = 'Completed coarse painting, before soft reconstruction';
    this.present = shader(softPresentationFragment, {
      tPainting: { value: this.presentation.texture },
      uPaintResolution: { value: new THREE.Vector2(1, 1) },
    });
    this.quad = new FullScreenQuad(this.pigment);
    this.patchedBase = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
    this.patchedBase.texture.name = 'Rounded base pigments before lighting overlays';
    this.patches = new PigmentPatches(this.brush, this.strokeStamp, { enabled: paintPatches });
  }

  setSize(width, height) {
    this.resolution.set(width, height);
    // Paint at a deliberately coarse density, independent of Retina pixels.
    // Keep brush footprints in CSS space and reconstruct the completed color
    // image, never interpolate numeric pigment IDs or depth/normal records.
    const ratio = Math.min(this.renderer.getPixelRatio(), this.paintScale,
      this.maxPaintSize / Math.max(width, height));
    this.paintPixelRatio = ratio;
    const w = Math.max(1, Math.round(width * ratio)), h = Math.max(1, Math.round(height * ratio));
    for (const target of [this.beauty, this.albedo, this.paint]) {
      target.setSize(w, h);
    }
    for (const layer of Object.values(this.layers)) { layer.target.setSize(w, h); layer.cleared = false; }
    this.presentation.setSize(w, h);
    this.rawStroke.setSize(w, h);
    this.present.uniforms.uPaintResolution.value.set(w, h);
    this.lighting.setSize(width, height, ratio);
    this.patchedBase.setSize(Math.round(width * ratio), Math.round(height * ratio));
    this.patches.setSize(width, height, ratio);
    this.bevelValues.setSize(width, height, ratio);
    // Only broad bounce integration stays coarse. Direct-light gates read the
    // native-resolution transport, never the nearest-filtered coarse guide.
    this.highlightGuide.setSize(this.lighting.occlusion.width, this.lighting.occlusion.height);
    this.highlightTransport.setSize(this.lighting.geometry.width, this.lighting.geometry.height);
    this.highlightMeasurement.uniforms.uGeometryResolution.value.set(this.lighting.geometry.width, this.lighting.geometry.height);
    const highlight = this.layers.highlight.material.uniforms;
    highlight.uGuideResolution.value.set(this.highlightGuide.width, this.highlightGuide.height);
    highlight.uGeometryResolution.value.set(this.lighting.geometry.width, this.lighting.geometry.height);
  }

  setOptions({ steps, brushSize, spill, bevelContrast }) {
    if (Number.isFinite(bevelContrast)) this.bevelValues.strength = THREE.MathUtils.clamp(bevelContrast, 0, 2);
    if (steps !== undefined) {
      this.pigment.uniforms.uSteps.value = steps;
      this.patches.setOptions({ steps });
    }
    if (brushSize !== undefined) this.pigment.uniforms.uBrushSize.value = brushSize;
    // Keep the original global spill API as a convenience; layer controls use
    // setLayerOptions so one layer never changes another layer's parameters.
    if (spill !== undefined) for (const name of Object.keys(this.layers)) this.setLayerOptions(name, { spill });
  }

  setPatchOptions(options) { this.patches.setOptions(options); }

  getPigmentBatch(index) { return this.patches.getBatch(index); }

  getLayer(name) {
    if (!this.layers[name]) throw new RangeError(`Unknown lighting layer: ${name}`);
    return this.layers[name];
  }

  setLayerOptions(name, options) {
    const layer = this.getLayer(name);
    const limits = { opacity: [0, 1], brushSize: [0.4, 3], spill: [0, 4], seed: [0, 10000], radius: [0.1, 2.5], spread: [0, 96], blockSize: [12, 96], stampLength: [16, 300], stampWidth: [8, 240], stampLengthVariation: [0, 100], stampWidthVariation: [0, 100], stampGrain: [0, 2], strokeBlend: [0, 1], edgeWidth: [0, 16], edgeStrength: [0, 1], textureStrength: [0, 4], strokeWidth: [2, 20], reflectionStrength: [0, 3], bounceStrength: [0, 2], matteStrength: [0, 1.5] };
    for (const [key, value] of Object.entries(options)) {
      if (key in limits && Number.isFinite(value)) layer.settings[key] = THREE.MathUtils.clamp(value, ...limits[key]);
      if (key === 'enabled') layer.settings.enabled = Boolean(value);
      if (key === 'tint') layer.settings.tint = value;
    }
    const s = layer.settings;
    layer.material.uniforms.uOpacity.value = s.enabled ? s.opacity : 0;
    layer.material.uniforms.uBrushSize.value = s.brushSize;
    layer.material.uniforms.uSpill.value = s.spill;
    layer.material.uniforms.uSeed.value = s.seed;
    layer.material.uniforms.uBlockSize.value = s.blockSize ?? 36;
    layer.material.uniforms.uStampLength.value = s.stampLength ?? 192;
    layer.material.uniforms.uStampWidth.value = s.stampWidth ?? 144;
    layer.material.uniforms.uStampLengthVariation.value = s.stampLengthVariation ?? 20;
    layer.material.uniforms.uStampWidthVariation.value = s.stampWidthVariation ?? 15;
    layer.material.uniforms.uStampGrain.value = s.stampGrain ?? 1;
    layer.material.uniforms.uStrokeBlend.value = s.strokeBlend ?? 1;
    layer.material.uniforms.uTextureStrength.value = s.textureStrength ?? 1;
    layer.material.uniforms.uEdgeWidth.value = s.edgeWidth ?? 0;
    layer.material.uniforms.uEdgeStrength.value = s.edgeStrength ?? 0;
    layer.material.uniforms.uStrokeWidth.value = s.strokeWidth ?? 8;
    layer.material.uniforms.uReflectionStrength.value = s.reflectionStrength ?? 0;
    layer.material.uniforms.uMatteStrength.value = s.matteStrength ?? 0;
    layer.material.uniforms.uBounceStrength.value = s.bounceStrength ?? 0;
    layer.material.uniforms.uTint.value.set(s.tint).convertLinearToSRGB();
    if (name === 'occlusion') this.lighting.setOcclusionOptions(s.radius, s.spread);
  }

  setLayerView(name = 'composite') {
    const names = ['composite', 'base', ...Object.keys(this.layers)];
    if (!names.includes(name)) throw new RangeError(`Unknown layer view: ${name}`);
    this.composite.uniforms.uView.value = names.indexOf(name);
  }

  render(scene, camera) {
    const renderer = this.renderer;
    if (!this.enabled) {
      renderer.render(scene, camera);
      renderer.shadowMap.autoUpdate = false;
      return;
    }
    renderer.setRenderTarget(this.beauty);
    renderer.render(scene, camera);
    renderer.shadowMap.autoUpdate = false;
    renderer.setClearColor(0, 0);
    renderer.setRenderTarget(this.albedo);
    renderer.render(this.albedoScene, camera);
    this.lighting.render(renderer, camera);
    renderer.setRenderTarget(this.paint);
    this.quad.material = this.pigment;
    this.quad.render(renderer);
    // Patch identities, palette, and rounded edges depend only on the base
    // pigment. Added AO/shadows/highlights never enter this classification.
    const paintPatches = this.patches.settings.enabled;
    if (paintPatches) this.patches.render(renderer, this.paint.texture, this.patchedBase);
    const base = paintPatches ? this.patchedBase.texture : this.paint.texture;
    this.composite.uniforms.tPaint.value = this.bevelValues.render(renderer, scene, camera, base);
    if (this.layers.highlight.settings.enabled && this.layers.highlight.settings.opacity > 0) {
      this.highlightTransport.render(renderer, scene, camera);
      this.highlightMeasurement.uniforms.uProjection.value.copy(camera.projectionMatrix);
      renderer.setRenderTarget(this.highlightGuide);
      this.quad.material = this.highlightMeasurement;
      this.quad.render(renderer);
    }
    // Lighting retains its original pigment/band inputs and independent RGBA
    // targets. Only the base underneath those overlays changes.
    for (const layer of Object.values(this.layers)) {
      if (!layer.settings.enabled || layer.settings.opacity === 0) {
        // A disabled overlay is transparent, including immediately after it
        // was enabled or resized. Do not shade a full-screen invisible layer.
        if (!layer.cleared) {
          renderer.setRenderTarget(layer.target);
          renderer.setClearColor(0, 0);
          renderer.clear();
          layer.cleared = true;
        }
        continue;
      }
      layer.cleared = false;
      // Specular/matte highlights retain their exact local visibility gate;
      // coverage reconstruction belongs to the broad shadow coats here.
      // Zero overlap is the hard-cell guide; reserve brush-edge reconstruction
      // for the painted treatment so that guide stays directly inspectable.
      const resolve = this.strokeContours.enabled && layer !== this.layers.highlight
        && (layer.settings.strokeBlend ?? 1) > 0;
      layer.material.uniforms.uPremultipliedOutput.value = resolve;
      renderer.setRenderTarget(resolve ? this.rawStroke : layer.target);
      this.quad.material = layer.material;
      this.quad.render(renderer);
      if (resolve) this.strokeContours.render(renderer, this.rawStroke.texture, layer.target);
    }
    const reconstruct = this.paintPixelRatio < this.renderer.getPixelRatio();
    renderer.setRenderTarget(reconstruct ? this.presentation : null);
    this.quad.material = this.composite;
    this.quad.render(renderer);
    if (reconstruct) {
      renderer.setRenderTarget(null);
      this.quad.material = this.present;
      this.quad.render(renderer);
    }
  }

  dispose() {
    for (const target of [this.beauty, this.albedo, this.paint]) target.dispose();
    for (const material of this.albedoMaterials) material.dispose();
    this.pigment.dispose();
    for (const layer of Object.values(this.layers)) { layer.target.dispose(); layer.material.dispose(); }
    this.composite.dispose();
    this.presentation.dispose();
    this.present.dispose();
    this.rawStroke.dispose();
    this.strokeContours.dispose();
    this.lighting.dispose();
    this.bevelValues.dispose();
    this.highlightTransport.dispose();
    this.highlightGuide.dispose();
    this.highlightMeasurement.dispose();
    this.patches.dispose();
    this.patchedBase.dispose();
    this.brush.dispose();
    this.strokeStamp.dispose();
    this.shadowStamp.dispose();
    this.quad.dispose();
  }
}
