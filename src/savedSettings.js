const STORAGE_KEY = 'procedural-world.settings.v1';

// Store only editable values, never renderer objects or GPU resources.
export function setupSavedSettings(painter, { getView, setView, getCamera, setCamera, onCameraChange }) {
  const panel = document.querySelector('#paint-panel');
  const status = document.querySelector('#save-status');
  const layerSelect = document.querySelector('#lighting-layer');
  const preview = document.querySelector('#layer-preview');
  const paintToggle = document.querySelector('#paint-toggle');
  const patchEnabled = document.querySelector('#patch-enabled');
  const baseInputs = [...panel.querySelectorAll('[data-paint-option]')];
  const daylightInputs = [...panel.querySelectorAll('[data-daylight-option]')];
  const patchInputs = [...panel.querySelectorAll('[data-patch-option]')];
  const layerInputs = [...panel.querySelectorAll('[data-layer-option], [data-highlight-option]')];
  const layerNames = [...layerSelect.options].map(option => option.value);
  const optionKey = input => input.dataset.layerOption ?? input.dataset.highlightOption;
  const readInputs = (inputs, key) => Object.fromEntries(inputs.map(input => [key(input), Number(input.value)]));
  const notify = text => { status.textContent = text; };
  const dispatch = (input, type) => input.dispatchEvent(new Event(type, { bubbles: true }));

  function capture() {
    return {
      version: 1,
      enabled: painter.enabled,
      base: readInputs(baseInputs, input => input.dataset.paintOption),
      daylight: readInputs(daylightInputs, input => input.dataset.daylightOption),
      patches: { ...readInputs(patchInputs, input => input.dataset.patchOption), enabled: patchEnabled.checked },
      layers: Object.fromEntries(layerNames.map(name => [name, { ...painter.getLayer(name).settings }])),
      selectedLayer: layerSelect.value,
      preview: preview.value,
      view: getView(),
      camera: getCamera(),
    };
  }

  function restoreInputs(inputs, values, key) {
    for (const input of inputs) {
      const value = values?.[key(input)];
      if (!Number.isFinite(value)) continue;
      // Range inputs normalize saved values to today's bounds and step size.
      input.value = value;
      dispatch(input, 'input');
    }
  }

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw !== null) {
      const saved = JSON.parse(raw);
      if (saved?.version !== 1) throw new Error('Unsupported settings version');
      restoreInputs(baseInputs, saved.base, input => input.dataset.paintOption);
      restoreInputs(daylightInputs, saved.daylight, input => input.dataset.daylightOption);
      restoreInputs(patchInputs, saved.patches, input => input.dataset.patchOption);
      if (typeof saved.patches?.enabled === 'boolean') {
        patchEnabled.checked = saved.patches.enabled;
        dispatch(patchEnabled, 'change');
      }
      for (const name of layerNames) {
        const values = saved.layers?.[name];
        const defaults = painter.getLayer(name).settings;
        const options = {};
        for (const input of layerInputs) {
          const key = optionKey(input);
          if (!Object.hasOwn(defaults, key) || !Number.isFinite(values?.[key])) continue;
          // Do not change the shared layer controls until all layers are loaded.
          const range = input.cloneNode();
          range.value = values[key];
          options[key] = Number(range.value);
        }
        if (typeof values?.enabled === 'boolean') options.enabled = values.enabled;
        if (typeof values?.tint === 'string' && /^#[0-9a-f]{6}$/i.test(values.tint)) options.tint = values.tint;
        painter.setLayerOptions(name, options);
      }
      if (layerNames.includes(saved.selectedLayer)) layerSelect.value = saved.selectedLayer;
      dispatch(layerSelect, 'change');
      if ([...preview.options].some(option => option.value === saved.preview)) preview.value = saved.preview;
      dispatch(preview, 'change');
      if (typeof saved.enabled === 'boolean' && saved.enabled !== painter.enabled) paintToggle.click();
      if (['interior', 'perspective', 'top'].includes(saved.view)) setView(saved.view, false);
      if (saved.camera) setCamera(saved.camera);
      notify('Saved settings loaded.');
    }
  } catch {
    notify('Couldn’t load saved settings. You can save again.');
  }

  const markUnsaved = () => notify('Unsaved changes.');
  onCameraChange(markUnsaved);
  panel.addEventListener('input', markUnsaved);
  panel.addEventListener('change', markUnsaved);
  paintToggle.addEventListener('click', markUnsaved);
  document.querySelectorAll('button[data-view]').forEach(button => button.addEventListener('click', markUnsaved));
  document.querySelector('#save-settings').addEventListener('click', () => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(capture()));
      notify('Saved in this browser.');
    } catch {
      notify('Couldn’t save. Browser storage is unavailable.');
    }
  });
}
