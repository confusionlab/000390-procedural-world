import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { createBrushAtlas } from './brushAtlas.js';
import { screenVertex, pigmentFragment, strokeFragment } from './paintShaders.js';

export class PainterlyRenderer {
  constructor(renderer, scene) {
    this.renderer = renderer;
    this.enabled = true;
    this.brush = createBrushAtlas();
    this.resolution = new THREE.Vector2(1, 1);
    this.beauty = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 2 });
    this.albedo = new THREE.WebGLRenderTarget(1, 1, { samples: 2 });
    this.paint = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
    this.beauty.texture.name = 'Linear lit scene';
    this.albedo.texture.name = 'Unlit pigment and silhouette';
    this.paint.texture.name = 'Flat paint and lighting bands';

    // Geometry is shared. Only the unlit material cache is new; no mesh UVs,
    // normal maps, material textures, or model changes are needed by the effect.
    this.albedoScene = scene.clone();
    const materials = new Map();
    this.albedoScene.background = null;
    this.albedoScene.traverse(object => {
      // Glass is an overlay in the beauty pass. The pigment buffer must see
      // the surfaces behind it, rather than turning the glazing into a wall.
      if (object.isLight || object.userData.paintGlass) {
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
    this.strokes = shader(strokeFragment, {
      tPaint: { value: this.paint.texture },
      uSpill: { value: 1.8 },
    });
    this.quad = new FullScreenQuad(this.pigment);
  }

  setSize(width, height) {
    this.resolution.set(width, height);
    // Keep brush marks in CSS pixels; cap offscreen resolution for mobile GPUs.
    const ratio = Math.min(this.renderer.getPixelRatio(), 1.5);
    for (const target of [this.beauty, this.albedo, this.paint]) {
      target.setSize(Math.round(width * ratio), Math.round(height * ratio));
    }
  }

  setOptions({ steps, brushSize, spill }) {
    if (steps !== undefined) this.pigment.uniforms.uSteps.value = steps;
    if (brushSize !== undefined) this.pigment.uniforms.uBrushSize.value = brushSize;
    if (spill !== undefined) this.strokes.uniforms.uSpill.value = spill;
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
    renderer.setRenderTarget(this.paint);
    this.quad.material = this.pigment;
    this.quad.render(renderer);
    renderer.setRenderTarget(null);
    this.quad.material = this.strokes;
    this.quad.render(renderer);
  }

  dispose() {
    for (const target of [this.beauty, this.albedo, this.paint]) target.dispose();
    for (const material of this.albedoMaterials) material.dispose();
    this.pigment.dispose();
    this.strokes.dispose();
    this.brush.dispose();
    this.quad.dispose();
  }
}
