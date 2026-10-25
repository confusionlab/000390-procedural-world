import * as THREE from 'three';
import { PainterlyRenderer } from '../src/PainterlyRenderer.js';
const size = 192, renderer = new THREE.WebGLRenderer(); renderer.setSize(size, size);
const errors = []; renderer.debug.onShaderError = (gl, program) => errors.push(gl.getProgramInfoLog(program));
const scene = new THREE.Scene(); scene.background = new THREE.Color('#edeae3');
const material = new THREE.MeshStandardMaterial({ color: '#e4dfcf', roughness: 1 });
const mesh = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), material); scene.add(mesh);
const light = new THREE.DirectionalLight(0xffffff, 4); light.position.z = 3; scene.add(light);
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10); camera.position.z = 3;
const painter = new PainterlyRenderer(renderer, scene, { paintPatches: false }); painter.setSize(size, size);
const field = new THREE.DataTexture(new Uint8Array([80, 80, 80, 255]), 1, 1); field.needsUpdate = true;
const assert = (v, m) => { if (!v) throw new Error(m); };
const read = target => { const bytes = new Uint8Array(target.width * target.height * 4); renderer.readRenderTargetPixels(target, 0, 0, target.width, target.height, bytes); return bytes; };
const equal = (a,b) => a.every((v,i) => v === b[i]);
const difference = (a,b) => {let changed=0;for(let i=3;i<a.length;i+=4)if(Math.abs(a[i]-b[i])>2)changed++;return changed/(size*size);};
try {
  const layer = painter.getLayer('occlusion');
  layer.material.uniforms.tOcclusion.value = field;
  painter.setLayerOptions('occlusion', { pattern: 'brush', opacity: 0.7, spill: 0, blockSize: 48, strokeLength: 48, brushSize: 1.6, textureStrength: 2 });
  painter.render(scene, camera); const brush = read(layer.target), base = read(painter.paint), ao = read(painter.lighting.occlusion);
  const others = ['castShadow','tonalShadow','highlight'].map(n => read(painter.getLayer(n).target));
  let across=0, along=0, acrossEdges=0, alongEdges=0;
  for(let y=20;y<size-21;y++)for(let x=20;x<size-21;x++) {
    const i=(y*size+x)*4+3;
    across+=Math.abs(brush[i]-brush[i+4]);
    along+=Math.abs(brush[i]-brush[i+size*4]);
    acrossEdges+=Math.abs(brush[i-4]-2*brush[i]+brush[i+4]);
    alongEdges+=Math.abs(brush[i-size*4]-2*brush[i]+brush[i+size*4]);
  }
  const directionalRatio = across / Math.max(along,1);
  // Longitudinal paint-load variation deliberately raises the along-axis
  // first derivative. Edge curvature isolates the elongated footprint.
  const footprintRatio = acrossEdges / Math.max(alongEdges, 1);
  assert(footprintRatio > 1.25, `New marks are not elongated strokes: ${footprintRatio}`);
  painter.render(scene,camera); assert(equal(brush,read(layer.target)), 'Brush pattern swims at rest');
  const densities = {};
  for (const strokeDensity of [0, 0.25, 3]) {
    painter.setLayerOptions('occlusion', { strokeDensity }); painter.render(scene, camera);
    densities[strokeDensity] = read(layer.target);
  }
  const sparseCoverage = difference(densities[0], densities[0.25]);
  const denseCoverage = difference(densities[0], densities[3]);
  assert(sparseCoverage > 0.02 && denseCoverage > sparseCoverage * 1.5, 'Density does not add actual stroke footprints');
  painter.setLayerOptions('occlusion', { strokeDensity: 1 }); painter.render(scene, camera);
  assert(equal(brush, read(layer.target)), 'Returning density to 1 does not restore the current brush treatment');
  assert(layer.settings.strokeLength === 48 && layer.settings.brushSize === 1.6 && layer.settings.opacity === 0.7, 'Density changed stroke size or opacity');
  const images={brush};
  for(const pattern of ['blocks','cells']) {painter.setLayerOptions('occlusion',{pattern});painter.render(scene,camera);images[pattern]=read(layer.target);}
  const brushVsBlocks=difference(brush,images.blocks),brushVsCells=difference(brush,images.cells);
  assert(brushVsBlocks>0.15&&brushVsCells>0.15,'Dropdown modes do not produce distinct patterns');
  assert(layer.settings.strokeBlend === 1 && layer.material.uniforms.uPattern.value === 2, 'Nearest cells depends on changing the saved overlap slider');
  painter.setLayerOptions('occlusion',{pattern:'brush'});painter.render(scene,camera);
  assert(equal(brush,read(layer.target)),'Pattern switching is not reversible');
  assert(equal(base,read(painter.paint))&&equal(ao,read(painter.lighting.occlusion)),'Pattern edits changed base paint or physical AO');
  ['castShadow','tonalShadow','highlight'].forEach((n,i)=>assert(equal(others[i],read(painter.getLayer(n).target)),`Pattern edits changed ${n}`));
  painter.setLayerOptions('occlusion',{seed:71});painter.render(scene,camera);
  assert(difference(brush,read(layer.target))>0.15,'Brush seed does not vary mark placement/load');
  assert(errors.length===0,`Shader compilation failed: ${errors.join('; ')}`);
  document.body.dataset.status='passed';document.querySelector('#results').textContent=`PASS\n${JSON.stringify({directionalRatio,footprintRatio,brushVsBlocks,brushVsCells,sparseCoverage,denseCoverage,densityPreservesSizeAndOpacity:true,stableAtRest:true,reversibleModes:true,separateLayers:true,baseAndPhysicalAOUnchanged:true},null,2)}`;
} catch(error) {document.body.dataset.status='failed';document.querySelector('#results').textContent=`FAIL: ${error.message}`;console.error(error);}
finally{painter.dispose();field.dispose();mesh.geometry.dispose();material.dispose();renderer.dispose();}
