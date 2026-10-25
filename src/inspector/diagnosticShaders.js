// Instrument the production shader strings. Every recorded footprint uses the
// original loop, anchor, rotation, stamp UV and weight, rather than a recreation.
// These variants are compiled only by the inspector; production materials stay intact.
const diagnostics = /* glsl */ `
  uniform int uDiagnosticMode; // 1: applied contributions, 2: footprints
  uniform bool uDiagnosticPick;
  uniform float uDiagnosticGain;
  uniform float uDiagnosticStride;
  uniform bool uDiagnosticSolo;
  uniform vec2 uDiagnosticId;
  vec3 diagnosticColorSum = vec3(0.0);
  float diagnosticWeight = 0.0;
  float diagnosticMax = 0.0;
  float diagnosticGate = 1.0;
  vec2 diagnosticWinner = vec2(-1000.0);
  vec3 diagnosticColor(vec2 id) {
    float h = fract(sin(dot(id, vec2(127.1, 311.7))) * 43758.5453);
    return 0.35 + 0.65 * (0.5 + 0.5 * cos(6.2831853 * (h + vec3(0.0, 0.333, 0.667))));
  }
  void diagnosticRecord(vec2 id, float footprint, float gate) {
    if (uDiagnosticSolo && distance(id, uDiagnosticId) > 0.1) return;
    if (!uDiagnosticSolo && (mod(id.x, uDiagnosticStride) > 0.1 || mod(id.y, uDiagnosticStride) > 0.1)) return;
    float weight = footprint * (uDiagnosticMode == 2 ? 1.0 : gate);
    diagnosticColorSum += diagnosticColor(id) * weight;
    diagnosticWeight += weight;
    if (weight > diagnosticMax) { diagnosticMax = weight; diagnosticWinner = id; }
  }
  vec4 diagnosticOutput() {
    if (uDiagnosticPick) {
      if (diagnosticWeight * (uDiagnosticMode == 2 ? 1.0 : diagnosticGate) < 0.00001) return vec4(0.0);
      vec2 encoded = diagnosticWinner + 1024.0;
      return vec4(floor(encoded.x / 256.0), mod(encoded.x, 256.0),
        floor(encoded.y / 256.0), mod(encoded.y, 256.0)) / 255.0;
    }
    float gate = uDiagnosticMode == 2 ? 1.0 : diagnosticGate;
    return vec4(diagnosticColorSum / max(diagnosticWeight, 0.00001),
      clamp(diagnosticWeight * gate * uDiagnosticGain, 0.0, 1.0));
  }
`;

function replaceOnce(source, search, replacement) {
  if (source.split(search).length !== 2) throw new Error(`Inspector shader hook changed: ${search.slice(0, 70)}`);
  return source.replace(search, replacement);
}

export function instrumentShadow(source, edgeOnly = false) {
  let shader = diagnostics + source;
  // Allow raw footprints to be inspected even where the receiving silhouette
  // contributes no paint. All original surface tests still feed dabAlpha.
  shader = replaceOnce(shader, 'uStrokeBlend > 0.0 && surface > 0.0', 'uStrokeBlend > 0.0');
  if (!edgeOnly) {
    shader = replaceOnce(shader, 'painted += vec4(dabInk * dabAlpha, dabAlpha) * impression;', `
      diagnosticRecord(id, impression, dabAlpha);
      painted += vec4(dabInk * dabAlpha, dabAlpha) * impression;`);
  } else {
    shader = replaceOnce(shader, 'strokeSum += stroke * weight;', `
      diagnosticRecord(id, weight, stroke);
      strokeSum += stroke * weight;`);
    shader = replaceOnce(shader, 'vec4 edge = castEdgePaint(p);', `
      vec4 edge = castEdgePaint(p);
      diagnosticGate = edge.a;`);
  }
  return replaceOnce(shader, 'gl_FragColor = vec4(ink, alpha);', 'gl_FragColor = diagnosticOutput();');
}

export function instrumentHighlight(source) {
  let shader = diagnostics + source;
  // Removing the final energy gate exposes candidate stamps across the image.
  shader = replaceOnce(shader,
    'if (light < 0.002 || texture2D(tAlbedo, vUv).a < 0.9) { gl_FragColor = vec4(0.0); return; }',
    'float receiver = step(0.9, texture2D(tAlbedo, vUv).a) * step(0.002, light);');
  shader = replaceOnce(shader, 'paint += impression * (0.9', `
    diagnosticRecord(floor(site / spacing), impression, light * uOpacity * receiver);
    paint += impression * (0.9`);
  return replaceOnce(shader, 'gl_FragColor = vec4(ink, alpha);', 'gl_FragColor = diagnosticOutput();');
}

export function instrumentPatch(source) {
  let shader = diagnostics + source;
  shader = replaceOnce(shader, 'paint += stroke * weight;', `
    diagnosticRecord(floor(site / spacing), weight, stroke);
    paint += stroke * weight;`);
  shader = replaceOnce(shader, 'alpha = mix(alpha, paint / total, coat);', `
    diagnosticGate = coat * uOpacity;
    alpha = mix(alpha, paint / total, coat);`);
  return replaceOnce(shader, 'gl_FragColor = vec4(ink, alpha * uOpacity);', 'gl_FragColor = diagnosticOutput();');
}

export const displayFragment = /* glsl */ `
  uniform sampler2D tInput;
  uniform sampler2D tContext;
  uniform vec2 uResolution;
  uniform int uDisplay; // 0: rgba paint, 1: mask, 2: RGB, 3: pigment IDs, 4: HDR
  uniform vec4 uChannel;
  uniform bool uContext;
  varying vec2 vUv;
  vec3 colorId(float id) {
    return 0.35 + 0.65 * (0.5 + 0.5 * cos(6.2831853 * (id * 0.618034 + vec3(0.0, 0.333, 0.667))));
  }
  void main() {
    vec4 value = texture2D(tInput, vUv);
    float checker = mod(floor(vUv.x * uResolution.x / 14.0) + floor(vUv.y * uResolution.y / 14.0), 2.0);
    vec3 paper = mix(vec3(0.055, 0.067, 0.075), vec3(0.075, 0.087, 0.095), checker);
    if (uContext) {
      vec3 context = texture2D(tContext, vUv).rgb;
      paper += vec3(dot(context, vec3(0.2126, 0.7152, 0.0722))) * 0.13;
    }
    vec3 color = mix(paper, value.rgb, clamp(value.a, 0.0, 1.0));
    if (uDisplay == 1) color = mix(paper, vec3(0.62, 0.89, 0.74), clamp(dot(value, uChannel), 0.0, 1.0));
    if (uDisplay == 2) color = value.rgb;
    if (uDisplay == 3) color = colorId(floor(value.r * 255.0 + 0.5));
    if (uDisplay == 4) color = pow(vec3(1.0) - exp(-value.rgb), vec3(1.0 / 2.2));
    if (uDisplay == 6) color = mix(paper, vec3(0.62, 0.89, 0.74), 1.0 - smoothstep(0.16, 0.48, value.a));
    gl_FragColor = vec4(color, 1.0);
    if (uDisplay == 5) gl_FragColor = value;
  }
`;
