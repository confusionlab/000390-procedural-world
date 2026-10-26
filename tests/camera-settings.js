import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { captureCamera, restoreCamera } from '../src/cameraSettings.js';

const camera=new THREE.PerspectiveCamera(63,1.5,0.05,1000);
camera.position.set(2,3,8);
const host=document.createElement('div');host.style.cssText='width:800px;height:600px';document.body.append(host);
const controls=new OrbitControls(camera,host);controls.enableDamping=true;
controls.target.set(-1,1,0);controls.update();
const assert=(condition,message)=>{if(!condition)throw new Error(message);};
const same=(a,b)=>['position','target','up'].every(key=>a[key].every((n,i)=>Math.abs(n-b[key][i])<1e-6))
  && Math.abs(a.fov-b.fov)<1e-6&&Math.abs(a.zoom-b.zoom)<1e-6;
try {
  controls.pan(120,-50);controls.rotateLeft(0.45);controls.dollyIn(1.3);controls.update();
  camera.zoom=1.25;camera.updateProjectionMatrix();
  const saved=JSON.parse(JSON.stringify(captureCamera(camera,controls)));
  controls.pan(-300,170);controls.rotateUp(0.6);controls.update();
  camera.fov=40;camera.zoom=2;
  assert(restoreCamera(camera,controls,saved),'Valid camera framing is rejected');
  assert(same(saved,captureCamera(camera,controls)),'Restored position, target, FOV or zoom differs');
  for(let i=0;i<40;i++)controls.update();
  assert(same(saved,captureCamera(camera,controls)),'Damping drifts away from the restored camera');
  camera.aspect=0.6;camera.updateProjectionMatrix();
  assert(same(saved,captureCamera(camera,controls)),'Viewport aspect changes the saved framing');
  for(const invalid of [null,{}, {...saved,position:[NaN,1,2]}, {...saved,target:saved.position}, {...saved,zoom:0}, {...saved,fov:180}, {...saved,up:[0,0,0]}]) {
    assert(!restoreCamera(camera,controls,invalid),'Invalid camera framing is accepted');
    assert(same(saved,captureCamera(camera,controls)),'Invalid camera framing mutates the current view');
  }
  document.body.dataset.status='passed';document.querySelector('#results').textContent='PASS: exact framing, damping reset, viewport aspect, and invalid state checks';
} catch(error) {document.body.dataset.status='failed';document.querySelector('#results').textContent=`FAIL: ${error.message}`;console.error(error);}
finally {controls.dispose();host.remove();}
