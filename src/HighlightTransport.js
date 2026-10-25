import * as THREE from 'three';

// Reuse the scene's real lights, shadow maps, material roughness and metalness.
// The two HDR outputs isolate actual specular and directly lit diffuse energy.
export class HighlightTransport {
  constructor() {
    this.target = new THREE.WebGLRenderTarget(1, 1, {
      count: 2, type: THREE.HalfFloatType, depthBuffer: true,
    });
    this.target.textures[0].name = 'Material specular radiance with real shadow visibility';
    this.target.textures[1].name = 'Direct diffuse radiance: possible single-bounce donors';
    this.materials = new Map();
  }

  getMaterial(original) {
    if (!this.materials.has(original)) {
      const material = original.clone();
      material.toneMapped = false;
      material.onBeforeCompile = shader => {
        const outgoing = 'vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;';
        if (!shader.fragmentShader.includes(outgoing)) throw new Error('Three.js physical-lighting shader layout changed');
        shader.fragmentShader = 'layout(location = 1) out highp vec4 directDiffuseOutput;\n' + shader.fragmentShader;
        shader.fragmentShader = shader.fragmentShader.replace(outgoing,
          'vec3 outgoingLight = reflectedLight.directSpecular;\n directDiffuseOutput = vec4(reflectedLight.directDiffuse, 1.0);');
      };
      material.customProgramCacheKey = () => 'separated-material-radiance-v1';
      this.materials.set(original, material);
    }
    const material = this.materials.get(original);
    material.color.copy(original.color);
    material.roughness = original.roughness;
    material.metalness = original.metalness;
    material.opacity = original.opacity;
    return material;
  }

  setSize(width, height) { this.target.setSize(width, height); }

  render(renderer, scene, camera) {
    const replaced = [];
    const hidden = [];
    const background = scene.background;
    try {
      scene.background = null;
      scene.traverse(object => {
        if (!object.isMesh) return;
        if (object.userData.paintGlass || object.userData.paintGround || object.userData.aoOnly) {
          hidden.push([object, object.visible]); object.visible = false; return;
        }
        const originals = Array.isArray(object.material) ? object.material : [object.material];
        if (!originals.every(material => material.isMeshStandardMaterial || material.isMeshPhysicalMaterial)) {
          hidden.push([object, object.visible]); object.visible = false; return;
        }
        replaced.push([object, object.material]);
        const materials = originals.map(material => this.getMaterial(material));
        object.material = Array.isArray(object.material) ? materials : materials[0];
      });
      renderer.setClearColor(0, 0);
      renderer.setRenderTarget(this.target);
      renderer.render(scene, camera);
    } finally {
      scene.background = background;
      replaced.forEach(([object, material]) => { object.material = material; });
      hidden.forEach(([object, visible]) => { object.visible = visible; });
    }
  }

  dispose() {
    this.target.dispose();
    this.materials.forEach(material => material.dispose());
  }
}
