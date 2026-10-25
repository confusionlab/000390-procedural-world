// Highlight measurements and paint remain separate from the base/AO buffers.
export const highlightGuideFragment = /* glsl */ `
  uniform sampler2D tGeometry;
  uniform sampler2D tDepth;
  uniform sampler2D tAlbedo;
  uniform sampler2D tPaint;
  uniform sampler2D tVisibility;
  uniform mat4 uInverseProjection;
  uniform vec2 uResolution;
  uniform vec2 uGeometryResolution;
  uniform vec3 uKeyDirection;
  uniform float uKeyStrength;
  uniform float uEdgeWidth;
  varying vec2 vUv;
  vec3 positionAt(vec2 uv, float depth) {
    vec4 p = uInverseProjection * vec4(vec3(uv, depth) * 2.0 - 1.0, 1.0);
    return p.xyz / p.w;
  }
  void main() {
    // Depth/normals are measured at half CSS resolution. Reconstruct at
    // their texel centers so a flat sloped face cannot acquire false ridges.
    vec2 centerUv = (floor(vUv * uGeometryResolution) + 0.5) / uGeometryResolution;
    float depth = texture2D(tDepth, centerUv).r;
    if (depth >= 1.0 || texture2D(tAlbedo, vUv).a < 0.9) { gl_FragColor = vec4(0.0); return; }
    vec4 geometry = texture2D(tGeometry, centerUv);
    vec3 n = normalize(geometry.rgb * 2.0 - 1.0);
    vec3 p = positionAt(centerUv, depth);
    float facing = max(dot(n, uKeyDirection), 0.0);
    float visible = 1.0 - geometry.a;
    vec3 halfVector = normalize(uKeyDirection + normalize(-p));
    float glint = pow(max(dot(n, halfVector), 0.0), 18.0);
    float exposed = 0.0;
    float accent = 0.0;
    float strongest = 0.0;
    vec2 edgeDirection = vec2(1.0, 0.0);
    vec3 tensor = vec3(0.0);
    if (uEdgeWidth > 0.0) for (int i = 0; i < 16; i++) {
      float angle = float(i / 2) * 0.7853981634;
      float radius = mod(float(i), 2.0) < 0.5 ? 0.65 : 1.0;
      vec2 direction = vec2(cos(angle), sin(angle));
      vec2 uv = clamp(vUv + direction * max(uEdgeWidth, 1.0) * radius / uResolution, vec2(0.0), vec2(1.0));
      uv = (floor(uv * uGeometryResolution) + 0.5) / uGeometryResolution;
      float otherDepth = texture2D(tDepth, uv).r;
      float silhouette = step(0.99999, otherDepth);
      float crease = 0.0;
      float convex = 0.0;
      if (silhouette < 0.5) {
        vec3 otherNormal = normalize(texture2D(tGeometry, uv).rgb * 2.0 - 1.0);
        vec3 delta = positionAt(uv, otherDepth) - p;
        crease = smoothstep(0.08, 0.5, 1.0 - dot(n, otherNormal));
        float bend = -dot(n, delta);
        // A convex neighbor bends away from this tangent plane. An inside
        // room corner bends toward it and does not get a calculated rim.
        convex = crease * smoothstep(0.001, 0.012, bend);
        convex = max(convex, smoothstep(0.015, 0.055, bend));
      }
      float feather = radius < 0.8 ? 1.0 : 0.55;
      float shape = max(silhouette, convex) * feather;
      float eligible = max(shape, crease * feather * 0.22);
      exposed = max(exposed, shape);
      accent = max(accent, eligible);
      tensor += eligible * vec3(direction.x * direction.x, direction.y * direction.y, direction.x * direction.y);
      if (eligible > strongest) { strongest = eligible; edgeDirection = direction; }
    }
    float physical = exposed * (facing * 0.8 + glint * 0.2) * visible * uKeyStrength;
    float openness = texture2D(tVisibility, vUv).r;
    float artistic = accent * smoothstep(0.3, 0.85, openness) * (0.4 + facing * 0.6);
    float surface = smoothstep(0.55, 0.94, texture2D(tPaint, vUv).a)
      * (0.3 + facing * 0.7) * visible;
    // A structure tensor follows the whole edge neighborhood, avoiding the
    // diagonal tie-breaking of a single strongest pixel at straight rails.
    float orientation = length(vec2(tensor.x - tensor.y, 2.0 * tensor.z)) > 0.01
      ? 0.5 * atan(2.0 * tensor.z, tensor.x - tensor.y)
      : atan(edgeDirection.y, edgeDirection.x);
    vec2 line = vec2(-sin(orientation), cos(orientation));
    if (line.x < -0.1 || (abs(line.x) < 0.1 && line.y < 0.0)) line = -line;
    float tangent = fract(atan(line.y, line.x) / 6.2831853072 + 1.0);
    // R: calculated light-catching edges, G: plausible accent eligibility,
    // B: broad lit surfaces, A: screen-space edge tangent angle.
    gl_FragColor = vec4(physical, artistic, surface, tangent);
  }
`;

export const highlightStrokeFragment = /* glsl */ `
  uniform sampler2D tHighlightGuide;
  uniform sampler2D tPaint;
  uniform sampler2D tAlbedo;
  uniform sampler2D tBrush;
  uniform sampler2D tStrokeStamp;
  uniform vec2 uResolution;
  uniform float uOpacity;
  uniform float uBrushSize;
  uniform float uSpill;
  uniform float uSeed;
  uniform float uEdgeStrength;
  uniform float uAccentFrequency;
  uniform float uSurfaceStrength;
  uniform vec3 uTint;
  varying vec2 vUv;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  vec3 toSRGB(vec3 c) {
    return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055,
      step(vec3(0.0031308), c));
  }
  void main() {
    vec2 p = vUv * uResolution;
    vec4 guide = texture2D(tHighlightGuide, vUv);
    vec2 receiver = vUv;
    float best = max(guide.r, max(guide.g * uAccentFrequency, guide.b * uSurfaceStrength));
    // A small bounded spill gives the lines the same overlaid-paint behavior
    // as the other strokes, while the guide itself stays on actual surfaces.
    for (int i = 0; i < 4; i++) {
      float angle = float(i) * 1.5707963268 + 0.3;
      vec2 uv = clamp(vUv + vec2(cos(angle), sin(angle)) * uSpill / uResolution, vec2(0.0), vec2(1.0));
      vec4 candidate = texture2D(tHighlightGuide, uv);
      float strength = max(candidate.r, max(candidate.g * uAccentFrequency, candidate.b * uSurfaceStrength));
      if (strength > best) { best = strength; guide = candidate; receiver = uv; }
    }
    float angle = guide.a * 6.2831853072;
    vec2 tangent = vec2(cos(angle), sin(angle));
    if (tangent.x < -0.1 || (abs(tangent.x) < 0.1 && tangent.y < 0.0)) tangent = -tangent;
    vec2 normal = vec2(-tangent.y, tangent.x);
    float length = max(12.0, 34.0 * uBrushSize);
    float along = dot(p, tangent) / length;
    vec2 id = vec2(floor(along), floor(dot(p, normal) / 6.0));
    float phase = hash(vec2(id.y, floor(atan(tangent.y, tangent.x) * 4.0 / 3.1415926536 + 0.5)) + uSeed);
    float local = fract(along + phase);
    id.x = floor(along + phase);
    float impression = texture2D(tStrokeStamp, vec2(0.5, 0.14 + local * 0.72)).a;
    float calculated = guide.r;
    float accent = guide.g * (1.0 - guide.r) * step(hash(id + uSeed + 43.0), uAccentFrequency) * 0.75;
    float lines = clamp((calculated + accent) * uEdgeStrength, 0.0, 1.0) * impression;
    float marks = texture2D(tBrush, (p / uBrushSize + vec2(uSeed * 13.0, uSeed * 29.0)) / 1024.0).r;
    float surface = guide.b * uSurfaceStrength * (0.88 + marks * 0.2);
    float alpha = clamp(max(lines, surface) * uOpacity, 0.0, 1.0);
    vec3 base = toSRGB(texture2D(tAlbedo, receiver).rgb);
    vec3 pigment = texture2D(tPaint, receiver).rgb;
    // Loaded near-white paint retains the local material hue. The cap avoids
    // pure-white ink even on already bright windows or chalk-colored trim.
    vec3 ink = min(mix(base, uTint, 0.78) + vec3(0.055, 0.04, 0.025), vec3(0.985));
    ink = min(max(ink, pigment + vec3(0.12)), vec3(0.985));
    gl_FragColor = vec4(ink, alpha);
  }
`;
