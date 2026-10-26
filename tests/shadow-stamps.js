import * as THREE from 'three';
import { PainterlyRenderer } from '../src/PainterlyRenderer.js';

const size = 192, renderer = new THREE.WebGLRenderer(); renderer.setSize(size, size);
const errors = []; renderer.debug.onShaderError = (gl, program) => errors.push(gl.getProgramInfoLog(program));
const scene = new THREE.Scene(); scene.background = new THREE.Color('#edeae3');
const material = new THREE.MeshStandardMaterial({ color: '#e4dfcf', roughness: 1 });
const plane = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), material); scene.add(plane);
const light = new THREE.DirectionalLight(0xffffff, 4); light.position.z = 3; scene.add(light);
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10); camera.position.z = 3;
const painter = new PainterlyRenderer(renderer, scene, { paintPatches: false }); painter.setSize(size, size);
const bytes = new Uint8Array(size * size * 4);
for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
  const value = Math.round(20 + 140 * x / (size - 1));
  bytes.set([value, value, value, 255], (y * size + x) * 4);
}
const field = new THREE.DataTexture(bytes, size, size); field.needsUpdate = true;
const uniformField = new THREE.DataTexture(new Uint8Array([96,96,96,255]),1,1); uniformField.needsUpdate=true;
const display = () => { const gl=renderer.getContext(),data=new Uint8Array(size*size*4); gl.readPixels(0,0,size,size,gl.RGBA,gl.UNSIGNED_BYTE,data); return data; };
const rms = (a,b) => { let total=0,n=0;for(let y=20;y<size-20;y++)for(let x=20;x<size-20;x++)for(let c=0;c<3;c++){const i=(y*size+x)*4+c;total+=(a[i]-b[i])**2;n++;}return Math.sqrt(total/n); };
const read = target => { const data = new Uint8Array(target.width * target.height * 4); renderer.readRenderTargetPixels(target, 0, 0, target.width, target.height, data); return data; };
const equal = (a,b) => a.every((v,i) => v === b[i]);
const assert = (v,m) => { if (!v) throw new Error(m); };
const changed = (a,b) => { let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i]-b[i])+Math.abs(a[i+3]-b[i+3]) > 3) n++; return n; };
try {
  // Isolate AO grain from the independently painted highlight islands.
  painter.setLayerOptions('highlight', { enabled: false });
  const layer = painter.getLayer('occlusion'); layer.material.uniforms.tOcclusion.value = field;
  painter.setLayerOptions('occlusion', { stampLength: 100, stampWidth: 48, stampLengthVariation: 0, stampWidthVariation: 0 });
  painter.render(scene,camera);
  const initial = read(layer.target), base = read(painter.paint), ao = read(painter.lighting.occlusion);
  const others = ['castShadow','tonalShadow','highlight'].map(n => read(painter.getLayer(n).target));
  const changes = {};
  for (const [name,value] of [['stampLength',180],['stampWidth',90],['stampLengthVariation',70],['stampWidthVariation',70]]) {
    painter.setLayerOptions('occlusion',{[name]:value}); painter.render(scene,camera);
    changes[name] = changed(initial,read(layer.target));
    assert(changes[name] > 100, `${name} has no visible effect`);
    painter.setLayerOptions('occlusion',{stampLength:100,stampWidth:48,stampLengthVariation:0,stampWidthVariation:0});
  }
  painter.render(scene,camera); assert(equal(initial,read(layer.target)), 'Zero variation does not restore the same stamps');
  // Measure grain in the completed display, after normalization and contour
  // reconstruction, not only in the source atlas. Physical shade is uniform.
  layer.material.uniforms.tOcclusion.value=uniformField;
  painter.setLayerOptions('occlusion',{stampLength:140,stampWidth:90,stampGrain:0});painter.render(scene,camera);
  const plainDisplay=display(), grainDisplays=[];
  for(const stampGrain of [1,2]) {painter.setLayerOptions('occlusion',{stampGrain});painter.render(scene,camera);grainDisplays.push(display());}
  const visibleGrain=rms(plainDisplay,grainDisplays[0]), strongerGrain=rms(plainDisplay,grainDisplays[1]);
  assert(visibleGrain>0.75, `Stroke interiors still lose their texture in the final image: ${visibleGrain}`);
  assert(strongerGrain>visibleGrain*1.5, 'Stroke grain control does not strengthen the deposited pigment');
  layer.material.uniforms.tOcclusion.value=field;
  painter.setLayerOptions('occlusion',{stampLength:300,stampWidth:240,stampLengthVariation:100,stampWidthVariation:100});
  painter.render(scene,camera); const large = read(layer.target); painter.render(scene,camera);
  assert(equal(large,read(layer.target)), 'Random dimensions change at rest');
  assert(layer.material.uniforms.uStampLength.value === 300 && layer.material.uniforms.uStampLengthVariation.value === 100, 'Renderer clamps valid maximum dimensions/variation');
  assert(equal(base,read(painter.paint))&&equal(ao,read(painter.lighting.occlusion)), 'Stamp edits change base paint or physical AO');
  ['castShadow','tonalShadow','highlight'].forEach((n,i)=>assert(equal(others[i],read(painter.getLayer(n).target)),`Stamp edits change ${n}`));

  // The same atlas used by the actual shadow shader: solid body + dry tips.
  const atlas = painter.shadowStamp.image, data = atlas.getContext('2d').getImageData(0,0,atlas.width,atlas.height).data;
  let bodyPixels = 0, solidBody = 0, tipPixels = 0, brokenTips = 0;
  for (let variant=0;variant<4;variant++) for (let y=70;y<450;y++) for (let x=60;x<200;x++) {
    const alpha = data[(y*atlas.width+variant*256+x)*4+3];
    if (y>=170&&y<340) {bodyPixels++;if(alpha===255)solidBody++;}
    if (y<115||y>410) {tipPixels++;if(alpha<240)brokenTips++;}
  }
  assert(solidBody/bodyPixels > 0.99, 'Loaded brush bodies have noisy holes');
  assert(brokenTips/tipPixels > 0.015, 'Brush tips do not have the reference-style dry breakup');
  assert(painter.shadowStamp !== painter.strokeStamp && painter.patches.paint.uniforms.tStroke.value === painter.strokeStamp, 'Shadow texture replaced the base-pigment stamp');
  const preview = document.createElement('canvas'); preview.width=512;preview.height=4*142;preview.className='stamp-preview';
  const context = preview.getContext('2d');
  for(let i=0;i<4;i++) {context.save();context.translate(0,(i+1)*142);context.rotate(-Math.PI/2);context.drawImage(atlas,i*256,0,256,512,0,0,142,512);context.restore();}
  document.body.append(preview);
  assert(errors.length===0,`Shader compilation failed: ${errors.join('; ')}`);
  document.body.dataset.status='passed';document.querySelector('#results').textContent=`PASS\n${JSON.stringify({changes,visibleGrain,strongerGrain,stableRandomness:true,solidBodyFraction:solidBody/bodyPixels,dryTipFraction:brokenTips/tipPixels,independentLayers:true},null,2)}`;
} catch(error) {document.body.dataset.status='failed';document.querySelector('#results').textContent=`FAIL: ${error.message}`;console.error(error);}
finally {painter.dispose();field.dispose();uniformField.dispose();plane.geometry.dispose();material.dispose();renderer.dispose();}
