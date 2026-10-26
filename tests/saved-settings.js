const key = 'procedural-world.settings.v1';
const previous = localStorage.getItem(key);
const frame = document.querySelector('iframe');
const checks = [];
const assert = (condition, message) => {
  if (!condition) throw new Error(message);
  checks.push(message);
};
async function open() {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Scene load timed out')), 30000);
    frame.onload = () => { clearTimeout(timer); resolve(); };
    frame.src = `/?settings-test=${Date.now()}`;
  });
  const doc = frame.contentDocument;
  assert(doc.querySelector('#scene').dataset.ready === 'true', 'Scene starts successfully');
  return doc;
}
function change(doc, selector, value, type = 'input') {
  const input = doc.querySelector(selector);
  if (input.type === 'checkbox') input.checked = value;
  else input.value = value;
  input.dispatchEvent(new frame.contentWindow.Event(type, { bubbles: true }));
}
function moveCamera(doc) {
  const canvas=doc.querySelector('#scene canvas');
  const capture=canvas.setPointerCapture,release=canvas.releasePointerCapture;
  canvas.setPointerCapture=()=>{};canvas.releasePointerCapture=()=>{};
  try {
    for(const [type,x,y,buttons] of [['pointerdown',400,300,2],['pointermove',520,340,2],['pointerup',520,340,0]]) {
      canvas.dispatchEvent(new frame.contentWindow.PointerEvent(type,{pointerId:79,pointerType:'mouse',button:2,buttons,clientX:x,clientY:y,bubbles:true}));
    }
    canvas.dispatchEvent(new frame.contentWindow.WheelEvent('wheel',{deltaY:-140,bubbles:true,cancelable:true}));
  } finally {canvas.setPointerCapture=capture;canvas.releasePointerCapture=release;}
}
const sameCamera=(a,b)=>['position','target','up'].every(key=>a[key].every((v,i)=>Math.abs(v-b[key][i])<1e-6))
  && Math.abs(a.fov-b.fov)<1e-6 && Math.abs(a.zoom-b.zoom)<1e-6;
try {
  localStorage.removeItem(key);
  let doc = await open();
  change(doc, '#paint-steps', 6);
  change(doc, '#brush-size', 1.7);
  change(doc, '#bevel-contrast', 0.45);
  change(doc, '#sun-rotation', 35);
  change(doc, '#sun-strength', 4.2);
  change(doc, '#patch-width', 3.5);
  change(doc, '#patch-edge', 0.3);
  change(doc, '#patch-enabled', false, 'change');
  const layers = ['occlusion', 'castShadow', 'tonalShadow', 'highlight'];
  const colors = ['#123456', '#345678', '#56789a', '#789abc'];
  layers.forEach((name, i) => {
    change(doc, '#lighting-layer', name, 'change');
    change(doc, '#layer-opacity', 0.21 + i * 0.1);
    change(doc, '#layer-brush', 0.8 + i * 0.1);
    change(doc, '#layer-enabled', i % 2 === 1, 'change');
    change(doc, '#layer-tint', colors[i]);
    if (name === 'highlight') {
      change(doc, '#highlight-threshold', 0.72);
      change(doc, '#highlight-offset', -3.5);
      change(doc, '#highlight-offset-x', 12.5);
      change(doc, '#highlight-offset-y', -8);
    }
    else change(doc, '#stamp-length', 100 + i * 20);
  });
  change(doc, '#layer-preview', 'highlight', 'change');
  moveCamera(doc);
  doc.querySelector('#save-settings').click();
  const saved = localStorage.getItem(key);
  const savedCamera=JSON.parse(saved).camera;
  assert(savedCamera.position.length===3&&savedCamera.target.length===3, 'Saving captures camera position and panning target');
  assert(Math.abs(savedCamera.target[0]+0.35)>0.01, 'Saved framing includes a pan beyond the selected preset');
  assert(JSON.parse(saved).layers.occlusion.opacity === 0.21, 'Saving includes inactive layer settings');
  change(doc, '#brush-size', 0.5);
  assert(doc.querySelector('#save-status').textContent === 'Unsaved changes.', 'Edits report unsaved changes');
  assert(localStorage.getItem(key) === saved, 'Unsaved edits preserve the saved configuration');
  doc = await open();
  assert(doc.querySelector('#brush-size').value === '1.7', 'Reopening restores saved base settings');
  assert(doc.querySelector('#sun-rotation').value === '35' && doc.querySelector('#sun-strength').value === '4.2', 'Reopening restores sunlight direction and strength');
  assert(doc.querySelector('output[for="bevel-contrast"]').value === '0.45', 'Restored output labels match controls');
  assert(doc.querySelector('#patch-width').value === '3.5' && !doc.querySelector('#patch-enabled').checked, 'Reopening restores pigment patches');
  assert(doc.querySelector('#app').dataset.view === 'interior' && !doc.querySelector('button[data-view], #reset-view'), 'Scene retains Inside mode without view selectors');
  doc.querySelector('#save-settings').click();
  assert(sameCamera(savedCamera,JSON.parse(localStorage.getItem(key)).camera), 'Reopening restores exact panned and zoomed camera framing');
  assert(doc.querySelector('#layer-preview').value === 'highlight' && doc.querySelector('#app').classList.contains('layer-isolated'), 'Reopening restores layer preview');
  layers.forEach((name, i) => {
    change(doc, '#lighting-layer', name, 'change');
    assert(doc.querySelector('#layer-opacity').value === (0.21 + i * 0.1).toFixed(2), `${name} renderer settings survive reopening`);
    assert(doc.querySelector('#layer-tint').value === colors[i] && doc.querySelector('#layer-enabled').checked === (i % 2 === 1), `${name} color and visibility survive reopening`);
  });
  assert(doc.querySelector('#highlight-threshold').value === '0.72' && doc.querySelector('#highlight-offset').value === '-3.5', 'Highlight threshold and signed offset survive reopening');
  assert(doc.querySelector('#highlight-offset-x').value === '12.5' && doc.querySelector('#highlight-offset-y').value === '-8', 'Highlight X and Y offsets survive reopening');
  doc.querySelector('#paint-toggle').click();
  doc.querySelector('#save-settings').click();
  doc = await open();
  assert(doc.querySelector('#paint-toggle').getAttribute('aria-pressed') === 'false' && doc.querySelector('#paint-state').textContent === 'Off' && doc.querySelector('#paint-controls').disabled, 'Original mode survives reopening');
  assert(!doc.querySelector('#daylight-controls').disabled, 'Sunlight controls remain available in Original mode');
  const storageDescriptor = Object.getOwnPropertyDescriptor(frame.contentWindow, 'localStorage');
  Object.defineProperty(frame.contentWindow, 'localStorage', {
    configurable: true,
    value: { setItem() { throw new Error('Storage blocked'); } },
  });
  doc.querySelector('#save-settings').click();
  assert(doc.querySelector('#save-status').textContent.includes('Couldn’t save'), `Storage failure reports an error: ${doc.querySelector('#save-status').textContent}`);
  Object.defineProperty(frame.contentWindow, 'localStorage', storageDescriptor);
  localStorage.setItem(key, '{broken json');
  doc = await open();
  assert(doc.querySelector('#save-status').textContent.includes('Couldn’t load'), 'Corrupt storage keeps scene usable');
  doc.querySelector('#save-settings').click();
  assert(JSON.parse(localStorage.getItem(key)).version === 1, 'Saving repairs corrupt storage');
  window.testResults = { passed: true, checks };
} catch (error) {
  window.testResults = { passed: false, checks, error: error.stack };
} finally {
  if (previous === null) localStorage.removeItem(key);
  else localStorage.setItem(key, previous);
  frame.remove();
  document.querySelector('#results').textContent = JSON.stringify(window.testResults, null, 2);
}
