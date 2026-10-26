import * as THREE from 'three';
import { PainterlyRenderer } from '../src/PainterlyRenderer.js';

const size = 128, renderer = new THREE.WebGLRenderer();
renderer.setSize(size, size);
const errors = [];
renderer.debug.onShaderError = (gl, program) => errors.push(gl.getProgramInfoLog(program));
const scene = new THREE.Scene(); scene.background = new THREE.Color('#edeae3');
const material = new THREE.MeshStandardMaterial({ color: '#aaa080' });
const plane = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
scene.add(plane, new THREE.HemisphereLight(0xffffff, 0x888888, 1));
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10); camera.position.z = 4;
const painter = new PainterlyRenderer(renderer, scene, { paintPatches: false }); painter.setSize(size, size);
const layer = painter.getLayer('highlight');
const island = (x, y) => x > size / 2 || (x >= 18 && x <= 21 && y >= 25 && y <= 80) || ((x - 40) ** 2 + (y - 100) ** 2 < 64);
const lit = new Float32Array(size * size * 4), albedo = new Uint8Array(size * size * 4);
for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
  const i = (y * size + x) * 4, value = island(x, y) ? 4 : 0.1;
  lit.set([value, value, value, 1], i);
  albedo.set([160, 150, 140, y < 12 ? 0 : 255], i);
}
const input = new THREE.DataTexture(lit, size, size, THREE.RGBAFormat, THREE.FloatType);
const silhouette = new THREE.DataTexture(albedo, size, size);
input.needsUpdate = silhouette.needsUpdate = true;
layer.material.uniforms.tBeauty.value = input;
layer.material.uniforms.tAlbedo.value = silhouette;
const read = target => { const p = new Uint8Array(target.width * target.height * 4);renderer.readRenderTargetPixels(target,0,0,target.width,target.height,p);return p; };
const paint = options => {painter.setLayerOptions('highlight', options);painter.render(scene,camera);return read(layer.target);};
const assert = (v,m) => {if(!v)throw new Error(m);};
const count = bytes => bytes.reduce((n,v,i)=>n+(i%4===3&&v>200?1:0),0);
try {
  const flat = paint({enabled:true,opacity:1,threshold:0.65,stampGrain:0,stampLength:40,stampWidth:20,tint:'#fff4dc'});
  const base = read(painter.paint), ao = read(painter.layers.occlusion.target), cast = read(painter.layers.castShadow.target);
  let painted=0,solid=0,leaked=0,colorError=0;
  for(let y=0;y<size;y++)for(let x=0;x<size;x++) {
    const i=(y*size+x)*4,alpha=flat[i+3];
    if((!island(x,y)||y<12)&&alpha>0)leaked++;
    if(alpha>0)painted++;
    if(alpha>250){solid++;colorError=Math.max(colorError,Math.abs(flat[i]-255),Math.abs(flat[i+1]-244),Math.abs(flat[i+2]-220));}
  }
  assert(painted>500,'Threshold produces no visible highlight islands');
  assert(leaked===0,'Highlights leak onto dark pixels or outside receiving surfaces');
  assert(solid/painted>0.8,'Stroke bodies are a transparent wash instead of solid paint');
  assert(colorError<=1,'Flat highlight pigment is not the configured off-white');
  const expanded=paint({offset:4}), contracted=paint({offset:-4});
  assert(count(expanded)>count(flat)&&count(contracted)<count(flat),'Signed highlight offset does not expand and shrink islands');
  const alphaAt=(pixels,x,y)=>pixels[(y*size+x)*4+3];
  assert(alphaAt(expanded,62,60)>200,'Positive CSS-pixel offset does not extend a bright island');
  assert(alphaAt(expanded,61,16)>200&&alphaAt(expanded,61,8)===0,'Expansion uses square corners instead of a round pixel-distance offset');
  assert(alphaAt(contracted,66,60)===0,'Negative offset does not inset the highlight boundary');
  assert(alphaAt(contracted,20,50)===0,'Shrinking does not remove a ribbon narrower than the offset');
  for(const [offsetX,offsetY,offset,source] of [[6,-5,0,flat],[-6,5,4,expanded]]) {
    const shifted=paint({offsetX,offsetY,offset});
    let shiftError=0;
    for(let y=0;y<size;y++)for(let x=0;x<size;x++) {
      const sx=x-offsetX,sy=y+offsetY;
      const expected=sx>=0&&sx<size&&sy>=0&&sy<size?source[(sy*size+sx)*4+3]:0;
      shiftError=Math.max(shiftError,Math.abs(shifted[(y*size+x)*4+3]-expected));
    }
    assert(shiftError<=1,'Screen-space X/Y shift changes the mask or repeats pixels at the viewport edge');
  }
  const reset=paint({offset:0,offsetX:0,offsetY:0});
  assert(reset.every((v,i)=>v===flat[i]),'Zero offset does not recover the original island mask');
  let missingIslandPixels=0;
  for(let y=14;y<size-2;y++)for(let x=2;x<size-2;x++)if(island(x,y)&&island(x-1,y)&&island(x+1,y)&&island(x,y-1)&&island(x,y+1)&&flat[(y*size+x)*4+3]<250)missingIslandPixels++;
  assert(missingIslandPixels===0,'Highlight islands have stamp-shaped gaps or missing thin regions');
  const grain = paint({stampGrain:1}); let grainChange=0;
  assert(grain.every((v,i)=>i%4!==3||v===flat[i]),'Pigment texture changes the highlight island shapes');
  for(let i=0;i<grain.length;i+=4)if(flat[i+3]>250&&grain[i+3]>250)grainChange+=Math.abs(flat[i]-grain[i]);
  assert(grainChange>500,'Shared pigment grain is invisible inside highlight strokes');
  const again=paint({});assert(grain.every((v,i)=>v===again[i]),'Highlight island grain changes at rest');
  const high=paint({threshold:1});assert(count(high)===0,'Maximum threshold still paints highlights');
  const low=paint({threshold:0});assert(count(low)>count(flat)*1.3,'Lowering threshold does not add strokes');
  const tinted=paint({threshold:0.65,stampGrain:0,tint:'#e0f0ff'});
  assert(tinted.some((v,i)=>i%4===2&&v===255&&tinted[i-2]===224),'Highlight color control does not replace the pigment');
  const baseAfter=read(painter.paint);
  assert(base.every((v,i)=>v===baseAfter[i]),'Highlight controls alter base pigment');
  const aoAfter=read(painter.layers.occlusion.target),castAfter=read(painter.layers.castShadow.target);
  assert(ao.every((v,i)=>v===aoAfter[i])&&cast.every((v,i)=>v===castAfter[i]),'Highlight controls alter shadow layers');
  const off=paint({enabled:false});assert(off.every((v,i)=>i%4!==3||v===0),'Disabled layer keeps stale paint');
  const cssBoundaries=[];
  for(const scale of [1,0.5]) {
    painter.paintScale=scale;painter.setSize(size,size);
    const pixels=paint({enabled:true,offset:4,offsetX:6,offsetY:0,threshold:0.65});
    const width=layer.target.width,height=layer.target.height,y=Math.floor(16*height/size);
    let first=-1;
    for(let x=Math.floor(48*width/size);x<width;x++)if(pixels[(y*width+x)*4+3]>200){first=(x+0.5)*size/width;break;}
    cssBoundaries.push(first);
  }
  assert(cssBoundaries.every(x=>Math.abs(x-67.5)<2)&&Math.abs(cssBoundaries[0]-cssBoundaries[1])<=2,'Highlight offset changes size with paint resolution');
  assert(errors.length===0,`Shader compilation failed: ${errors.join('; ')}`);
  document.body.dataset.status='passed';document.querySelector('#results').textContent=`PASS\n${JSON.stringify({painted,solid,expanded:count(expanded),contracted:count(contracted),missingIslandPixels,solidFraction:solid/painted,leaked,colorError,grainChange,cssBoundaries,thresholdControllable:true,stable:true,separateLayers:true},null,2)}`;
} catch(error) {document.body.dataset.status='failed';document.querySelector('#results').textContent=`FAIL: ${error.message}`;console.error(error);}
finally {painter.dispose();input.dispose();silhouette.dispose();plane.geometry.dispose();material.dispose();renderer.dispose();}
