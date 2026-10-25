export const screenVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const brushHelpers = /* glsl */ `
  float paintLuma(vec3 color) { return dot(color, vec3(0.2126, 0.7152, 0.0722)); }

  vec3 toSRGB(vec3 color) {
    return mix(color * 12.92, 1.055 * pow(max(color, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055,
      step(vec3(0.0031308), color));
  }

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }

  float brushField(vec2 p, float family, float band) {
    vec2 phase = vec2(family * 137.0 + band * 59.0, family * 83.0 - band * 113.0);
    vec4 field = texture2D(tBrush, (p / uBrushSize + phase) / 1024.0);
    if (family < 0.5) return field.r;
    if (family < 1.5) return field.g;
    if (family < 2.5) return field.b;
    return field.a;
  }
`;

// Pass 1: identify pigment by UNLIT color, then quantize illumination separately.
// This keeps a color's brush pattern consistent across different objects and light.
export const pigmentFragment = /* glsl */ `
  uniform sampler2D tBeauty;
  uniform sampler2D tAlbedo;
  uniform sampler2D tBrush;
  uniform vec2 uResolution;
  uniform vec3 uPaper;
  uniform float uSteps;
  uniform float uBrushSize;
  varying vec2 vUv;
  ${brushHelpers}

  void main() {
    vec2 p = vUv * uResolution;
    vec2 warp = (texture2D(tBrush, p / 1024.0).rg - 0.5) * 1.3;
    vec2 uv = clamp(vUv + warp / uResolution, vec2(0.0), vec2(1.0));
    vec4 albedo = texture2D(tAlbedo, uv);
    vec3 beauty = texture2D(tBeauty, uv).rgb;
    vec3 base = toSRGB(albedo.rgb);
    float illumination = paintLuma(beauty) / max(paintLuma(albedo.rgb), 0.025);

    float warm = base.r - base.b;
    float family = 0.0;
    vec3 pigment = mix(base, vec3(0.84, 0.82, 0.72), 0.65);
    if (warm > 0.16) {
      family = 2.0;
      pigment = mix(base, vec3(0.70, 0.49, 0.28), 0.65);
    } else if (warm > 0.075 && paintLuma(base) < 0.78) {
      family = 1.0;
      pigment = mix(base, vec3(0.56, 0.59, 0.53), 0.65);
    } else if (paintLuma(base) < 0.63) {
      family = 3.0;
      pigment = mix(base, vec3(0.27, 0.34, 0.34), 0.35);
    }

    float field = brushField(p, family, 0.0);
    float light = clamp((illumination - 0.38) / 1.75, 0.0, 1.0);
    float band = floor(light * (uSteps - 1.0) + 0.5 + (field - 0.5) * 0.13);
    band = clamp(band, 0.0, uSteps - 1.0);
    float value = band / (uSteps - 1.0);

    vec3 cool = pigment * vec3(0.48, 0.57, 0.66);
    vec3 warmLight = pigment * vec3(1.15, 1.10, 0.98) + vec3(0.035, 0.018, 0.0);
    vec3 paint = mix(cool, warmLight, value);

    // Broad marks with a little dry bristle grain, not per-pixel white noise.
    float marks = brushField(p, family, band);
    float fine = brushField(p * 2.7, family, band + 3.0);
    paint *= 1.0 + (marks - 0.5) * 0.34 + (fine - 0.5) * 0.055;
    paint += (marks - 0.5) * vec3(0.025, 0.018, -0.007);

    if (albedo.a < 0.5) {
      // Keep the studio paper quiet under the lower indoor-light exposure;
      // only the model's cast shadows should pick up a strong brush field.
      float shadow = 1.0 - smoothstep(0.22, 0.95, illumination);
      paint = mix(uPaper, uPaper * vec3(0.69, 0.73, 0.75), shadow * 0.65);
      paint += (marks - 0.5) * (0.006 + shadow * 0.08);
      value = 0.5; // Paper receives cast shadows, never a bright paint stroke.
    }

    // RGB is display-referred paint; alpha stores the discrete lighting band.
    gl_FragColor = vec4(clamp(paint, 0.0, 1.0), value);
  }
`;

// Pass 2: independent shadow and highlight layers. Offset mask taps extend the
// marks a few CSS pixels beyond tonal boundaries and the model's silhouette.
export const strokeFragment = /* glsl */ `
  uniform sampler2D tPaint;
  uniform sampler2D tAlbedo;
  uniform sampler2D tBrush;
  uniform vec2 uResolution;
  uniform float uBrushSize;
  uniform float uSpill;
  varying vec2 vUv;
  ${brushHelpers}

  void main() {
    vec2 p = vUv * uResolution;
    vec4 center = texture2D(tPaint, vUv);
    float bristles = texture2D(tBrush, (p / uBrushSize + vec2(217.0, 53.0)) / 1024.0).g;
    float darkMask = 0.0;
    float lightMask = 0.0;
    vec3 darkPigment = center.rgb;
    vec3 lightPigment = center.rgb;

    for (int i = 0; i < 5; i++) {
      vec2 direction = vec2(0.0);
      if (i == 1) direction = vec2(-1.0, 0.35);
      if (i == 2) direction = vec2(0.85, -0.55);
      if (i == 3) direction = vec2(-0.3, -1.0);
      if (i == 4) direction = vec2(0.45, 0.95);
      vec2 uv = clamp(vUv + direction * uSpill * (0.6 + bristles) / uResolution, vec2(0.0), vec2(1.0));
      vec4 samplePaint = texture2D(tPaint, uv);
      float surface = smoothstep(0.4, 0.9, texture2D(tAlbedo, uv).a);
      float dark = (1.0 - smoothstep(0.16, 0.48, samplePaint.a)) * surface;
      float light = smoothstep(0.64, 0.94, samplePaint.a) * surface;
      if (dark > darkMask) { darkMask = dark; darkPigment = samplePaint.rgb; }
      if (light > lightMask) { lightMask = light; lightPigment = samplePaint.rgb; }
    }

    float shadowBrush = brushField(p + vec2(37.0, 119.0), 3.0, 1.0);
    float highlightBrush = brushField(p + vec2(173.0, 43.0), 0.0, 2.0);
    vec3 shadowStroke = darkPigment * vec3(0.78, 0.88, 1.02);
    vec3 highlightStroke = min(lightPigment * vec3(1.07, 1.025, 0.96) + vec3(0.035, 0.016, 0.0), vec3(1.0));
    vec3 paint = mix(center.rgb, shadowStroke, darkMask * (0.25 + shadowBrush * 0.30));
    paint = mix(paint, highlightStroke, lightMask * (0.23 + highlightBrush * 0.32));
    gl_FragColor = vec4(paint, 1.0);
  }
`;
