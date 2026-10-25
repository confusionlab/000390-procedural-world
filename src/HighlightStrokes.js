// The highlight guide measures transport, not edges. No normal/silhouette
// discontinuity can create light by itself.
export const highlightGuideFragment = /* glsl */ `
  layout(location = 1) out highp vec4 bounceRadianceOutput;
  uniform sampler2D tGeometry;
  uniform sampler2D tDepth;
  uniform sampler2D tAlbedo;
  uniform sampler2D tSpecular;
  uniform sampler2D tDirectDiffuse;
  uniform mat4 uInverseProjection;
  uniform mat4 uProjection;
  uniform vec2 uGeometryResolution;
  uniform float uBounceReach;
  varying vec2 vUv;
  float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
  vec2 snapped(vec2 uv) { return (floor(uv * uGeometryResolution) + 0.5) / uGeometryResolution; }
  vec3 positionAt(vec2 uv, float depth) {
    vec4 p = uInverseProjection * vec4(vec3(uv, depth) * 2.0 - 1.0, 1.0);
    return p.xyz / p.w;
  }
  float clearPath(vec3 start, vec3 end) {
    for (int i = 1; i <= 4; i++) {
      vec3 point = mix(start, end, float(i) / 5.0);
      vec4 clip = uProjection * vec4(point, 1.0);
      vec2 uv = clip.xy / clip.w * 0.5 + 0.5;
      if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return 0.0;
      uv = snapped(uv);
      float depth = texture2D(tDepth, uv).r;
      if (depth < 0.99999 && positionAt(uv, depth).z > point.z + 0.065) return 0.0;
    }
    return 1.0;
  }
  void main() {
    vec2 uv = snapped(vUv);
    float depth = texture2D(tDepth, uv).r;
    if (depth >= 1.0 || texture2D(tAlbedo, uv).a < 0.9) {
      gl_FragColor = vec4(0.0); bounceRadianceOutput = vec4(0.0); return;
    }
    vec3 p = positionAt(uv, depth);
    vec3 n = normalize(texture2D(tGeometry, uv).rgb * 2.0 - 1.0);
    vec3 specular = texture2D(tSpecular, uv).rgb;
    vec3 bounce = vec3(0.0);
    // Project a world-space radius to screen pixels, then validate every
    // donor by actual view-space distance, two facing cosines, and a depth ray.
    float projectionDepth = uProjection[3][3] > 0.5 ? 1.0 : max(-p.z, 0.2);
    vec2 projectedReach = min(vec2(0.25), vec2(uProjection[0][0], uProjection[1][1]) * uBounceReach / projectionDepth * 0.5);
    for (int i = 0; i < 24; i++) {
      float angle = float(i / 3) * 0.7853981634;
      float radius = (mod(float(i), 3.0) + 1.0) / 3.0;
      vec2 donorUv = snapped(clamp(uv + vec2(cos(angle), sin(angle)) * projectedReach * radius, vec2(0.0), vec2(1.0)));
      float donorDepth = texture2D(tDepth, donorUv).r;
      vec3 incoming = texture2D(tDirectDiffuse, donorUv).rgb;
      if (donorDepth < 0.99999 && luma(incoming) > 0.01) {
        vec3 q = positionAt(donorUv, donorDepth);
        vec3 delta = q - p;
        float distance = length(delta);
        if (distance > 0.08 && distance < uBounceReach) {
          vec3 direction = delta / distance;
          vec3 donorNormal = normalize(texture2D(tGeometry, donorUv).rgb * 2.0 - 1.0);
          float form = max(dot(n, direction), 0.0) * max(dot(donorNormal, -direction), 0.0);
          if (form > 0.01) {
            float falloff = pow(1.0 - distance / uBounceReach, 2.0) / (0.15 + distance * distance);
            float visibility = clearPath(p + n * 0.025, q + donorNormal * 0.025);
            bounce += incoming * form * falloff * visibility;
          }
        }
      }
    }
    bounce *= texture2D(tAlbedo, uv).rgb * (0.35 * uBounceReach * uBounceReach / 24.0);
    float reflection = 1.0 - exp(-max(luma(specular) - 0.004, 0.0) * 7.0);
    float bounced = 1.0 - exp(-luma(bounce) * 5.0);
    vec2 texel = 1.0 / uGeometryResolution;
    vec2 gradient = vec2(
      luma(texture2D(tSpecular, uv + vec2(texel.x, 0.0)).rgb) - luma(texture2D(tSpecular, uv - vec2(texel.x, 0.0)).rgb),
      luma(texture2D(tSpecular, uv + vec2(0.0, texel.y)).rgb) - luma(texture2D(tSpecular, uv - vec2(0.0, texel.y)).rgb));
    if (luma(specular) < 0.01) gradient = vec2(
      luma(texture2D(tDirectDiffuse, uv + vec2(texel.x, 0.0)).rgb) - luma(texture2D(tDirectDiffuse, uv - vec2(texel.x, 0.0)).rgb),
      luma(texture2D(tDirectDiffuse, uv + vec2(0.0, texel.y)).rgb) - luma(texture2D(tDirectDiffuse, uv - vec2(0.0, texel.y)).rgb));
    float angle = length(gradient) > 0.002 ? atan(gradient.y, gradient.x) + 1.5707963268 : -0.2;
    gl_FragColor = vec4(reflection, bounced, (1.0 - exp(-max(luma(texture2D(tDirectDiffuse, uv).rgb) - 0.08, 0.0) * 0.8)), fract(angle / 6.2831853072 + 1.0));
    bounceRadianceOutput = vec4(bounce, 1.0);
  }
`;

export const highlightStrokeFragment = /* glsl */ `
  uniform sampler2D tHighlightGuide;
  uniform sampler2D tSpecular;
  uniform sampler2D tDirectDiffuse;
  uniform sampler2D tBounce;
  uniform sampler2D tAlbedo;
  uniform sampler2D tPaint;
  uniform sampler2D tGeometry;
  uniform sampler2D tDepth;
  uniform sampler2D tBrush;
  uniform sampler2D tStrokeStamp;
  uniform vec2 uResolution;
  uniform vec2 uGuideResolution;
  uniform vec2 uGeometryResolution;
  uniform mat4 uInverseProjection;
  uniform float uOpacity;
  uniform float uBrushSize;
  uniform float uStrokeWidth;
  uniform float uReflectionStrength;
  uniform float uMatteStrength;
  uniform float uBounceStrength;
  uniform float uSeed;
  uniform vec3 uTint;
  varying vec2 vUv;
  float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
  vec3 toSRGB(vec3 c) {
    return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
  }
  vec2 geometryUv(vec2 uv) { return (floor(uv * uGeometryResolution) + 0.5) / uGeometryResolution; }
  vec3 positionAt(vec2 uv, float depth) {
    vec4 p = uInverseProjection * vec4(vec3(uv, depth) * 2.0 - 1.0, 1.0);
    return p.xyz / p.w;
  }
  vec3 receivedBounce(vec2 receiver) {
    vec2 uv = geometryUv(receiver);
    float depth = texture2D(tDepth, uv).r;
    if (depth >= 0.99999) return vec3(0.0);
    vec3 normal = normalize(texture2D(tGeometry, uv).rgb * 2.0 - 1.0);
    vec3 position = positionAt(uv, depth);
    vec3 albedo = texture2D(tAlbedo, receiver).rgb;
    vec2 grid = receiver * uGuideResolution - 0.5;
    vec2 cell = floor(grid), f = fract(grid);
    vec3 sum = vec3(0.0);
    float total = 0.0;
    // Reconstruct only the smooth bounce field. Reject unrelated receiving
    // planes/materials so a low-resolution texel cannot cross a cabinet edge.
    for (int y = 0; y < 2; y++) for (int x = 0; x < 2; x++) {
      vec2 sampleUv = clamp((cell + vec2(float(x), float(y)) + 0.5) / uGuideResolution,
        0.5 / uGuideResolution, 1.0 - 0.5 / uGuideResolution);
      vec2 gUv = geometryUv(sampleUv);
      float d = texture2D(tDepth, gUv).r;
      float compatible = step(0.97, dot(normal, normalize(texture2D(tGeometry, gUv).rgb * 2.0 - 1.0)))
        * (1.0 - smoothstep(0.025, 0.10, abs(dot(positionAt(gUv, d) - position, normal))))
        * (1.0 - smoothstep(0.025, 0.09, length(texture2D(tAlbedo, sampleUv).rgb - albedo)))
        * (1.0 - step(0.99999, d));
      float weight = (x == 0 ? 1.0 - f.x : f.x) * (y == 0 ? 1.0 - f.y : f.y) * compatible;
      sum += texture2D(tBounce, sampleUv).rgb * weight;
      total += weight;
    }
    return total > 0.001 ? sum / total : vec3(0.0);
  }
  void main() {
    vec4 guide = texture2D(tHighlightGuide, vUv);
    vec3 specular = texture2D(tSpecular, vUv).rgb;
    vec3 diffuse = texture2D(tDirectDiffuse, vUv).rgb;
    vec3 bounce = receivedBounce(vUv);
    // The guide's direct masks are coarse diagnostics, not a clipping grid.
    // Local energy comes from display-resolution material-light transport.
    guide.r = 1.0 - exp(-max(luma(specular) - 0.004, 0.0) * 7.0);
    guide.b = 1.0 - exp(-max(luma(diffuse) - 0.08, 0.0) * 0.8);
    guide.g = 1.0 - exp(-luma(bounce) * 5.0);
    // This local gate is intentionally never dilated. A nearby bright sample
    // cannot paint across a shadow, a silhouette, or a different surface.
    float light = guide.r * uReflectionStrength + guide.g * uBounceStrength + guide.b * uMatteStrength;
    if (light < 0.002 || texture2D(tAlbedo, vUv).a < 0.9) { gl_FragColor = vec4(0.0); return; }
    vec2 p = vUv * uResolution;
    float width = uStrokeWidth * (1.0 + 0.8 * guide.b * uMatteStrength);
    float spacing = max(8.0, width * 1.4);
    vec2 grid = floor(p / spacing);
    float paint = 0.0;
    float weights = 0.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 site = (grid + vec2(float(x), float(y)) + 0.5) * spacing;
      vec4 localGuide = texture2D(tHighlightGuide, clamp(site / uResolution, vec2(0.0), vec2(1.0)));
      float angle = localGuide.a * 6.2831853072;
      vec2 tangent = vec2(cos(angle), sin(angle));
      vec2 normal = vec2(-tangent.y, tangent.x);
      vec2 delta = p - site;
      vec2 brushUv = vec2(dot(delta, normal) / max(width, 1.0), dot(delta, tangent) / (36.0 * uBrushSize)) + 0.5;
      float impression = texture2D(tStrokeStamp, brushUv).a
        * (1.0 - smoothstep(spacing * 0.8, spacing * 1.05, length(delta)));
      paint += impression * (0.9 + 0.1 * sin(site.x * 0.13 + site.y * 0.07 + uSeed));
      weights += impression;
    }
    float brush = weights > 0.0 ? paint / weights : 0.85;
    float coverage = 0.68 + min(weights, 1.0) * 0.32;
    float alpha = clamp(light * uOpacity * brush * coverage, 0.0, 0.9);
    vec3 radiance = specular * uReflectionStrength + bounce * uBounceStrength + diffuse * uMatteStrength;
    vec3 sourceColor = radiance / max(max(radiance.r, radiance.g), max(radiance.b, 0.001));
    vec3 base = toSRGB(texture2D(tAlbedo, vUv).rgb);
    vec3 pigment = texture2D(tPaint, vUv).rgb;
    vec3 ink = min(mix(mix(base, sourceColor, 0.45), uTint, 0.62) + vec3(0.025), vec3(0.985));
    ink = max(ink, min(pigment + vec3(0.06), vec3(0.985)));
    gl_FragColor = vec4(ink, alpha);
  }
`;
