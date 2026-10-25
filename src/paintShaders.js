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
    float band = floor(light * (uSteps - 1.0) + 0.5 + (field - 0.5) * 0.04);
    band = clamp(band, 0.0, uSteps - 1.0);
    float value = band / (uSteps - 1.0);

    vec3 cool = pigment * vec3(0.48, 0.57, 0.66);
    vec3 warmLight = pigment * vec3(1.15, 1.10, 0.98) + vec3(0.035, 0.018, 0.0);
    vec3 paint = mix(cool, warmLight, value);

    // Quiet, broad pigment variation. No second high-frequency grain coat.
    float marks = brushField(p, family, band);
    paint *= 1.0 + (marks - 0.5) * 0.14;
    paint += (marks - 0.5) * vec3(0.012, 0.008, -0.003);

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

// Each invocation writes ONE unpremultiplied RGBA stroke layer. Masks remain
// separate from opacity/color/brush parameters, ready for later targeted effects.
export const lightingLayerFragment = /* glsl */ `
  uniform sampler2D tPaint;
  uniform sampler2D tAlbedo;
  uniform sampler2D tBrush;
  uniform sampler2D tOcclusion;
  uniform sampler2D tGeometry;
  uniform sampler2D tDepth;
  uniform sampler2D tStrokeStamp;
  uniform mat4 uInverseProjection;
  uniform vec2 uResolution;
  uniform float uBrushSize;
  uniform float uSpill;
  uniform float uOpacity;
  uniform float uSeed;
  uniform float uBlockSize;
  uniform float uStrokeLength;
  uniform float uStrokeDensity;
  uniform float uStrokeBlend;
  uniform int uPattern;
  uniform float uTextureStrength;
  uniform float uEdgeWidth;
  uniform float uEdgeStrength;
  uniform bool uPremultipliedOutput;
  uniform vec3 uTint;
  varying vec2 vUv;
  ${brushHelpers}

  float coverage(vec2 uv) {
    float surface = smoothstep(0.4, 0.9, texture2D(tAlbedo, uv).a);
    #if LAYER_KIND == 0
      float amount = max(texture2D(tOcclusion, uv).r - 0.025, 0.0);
      return (1.0 - exp(-amount * 4.0)) * surface;
    #elif LAYER_KIND == 1
      return texture2D(tGeometry, uv).a * surface;
    #elif LAYER_KIND == 2
      return (1.0 - smoothstep(0.16, 0.48, texture2D(tPaint, uv).a)) * surface;
    #else
      return smoothstep(0.64, 0.94, texture2D(tPaint, uv).a) * surface;
    #endif
  }

  vec2 blockSite(vec2 id) {
    vec2 jitter = vec2(hash(id + uSeed), hash(id + uSeed + 73.0));
    return (id + 0.5 + (jitter - 0.5) * 0.8) * uBlockSize;
  }

  vec3 positionAt(vec2 uv, float depth) {
    vec4 p = uInverseProjection * vec4(vec3(uv, depth) * 2.0 - 1.0, 1.0);
    return p.xyz / p.w;
  }

  float blockCoverage(vec2 site, vec2 receiverUv, float fallback) {
    float depth = texture2D(tDepth, receiverUv).r;
    if (depth >= 1.0) return 0.0;
    vec3 normal = normalize(texture2D(tGeometry, receiverUv).rgb * 2.0 - 1.0);
    vec3 position = positionAt(receiverUv, depth);
    float sum = 0.0;
    float count = 0.0;
    for (int i = 0; i < 5; i++) {
      vec2 offset = vec2(0.0);
      if (i == 1) offset = vec2(-0.24, 0.11);
      if (i == 2) offset = vec2(0.23, -0.13);
      if (i == 3) offset = vec2(-0.12, -0.24);
      if (i == 4) offset = vec2(0.13, 0.24);
      vec2 uv = clamp((site + offset * uBlockSize) / uResolution, vec2(0.0), vec2(1.0));
      float sampleDepth = texture2D(tDepth, uv).r;
      vec3 sampleNormal = normalize(texture2D(tGeometry, uv).rgb * 2.0 - 1.0);
      vec3 delta = positionAt(uv, sampleDepth) - position;
      float compatible = step(0.96, dot(normal, sampleNormal))
        * (1.0 - step(0.16, abs(dot(delta, normal))))
        * (1.0 - step(0.99999, sampleDepth));
      sum += coverage(uv) * compatible;
      count += compatible;
    }
    // Fine silhouettes can be smaller than a block. Keep their slight stroke
    // spill, but do not borrow shading from an unrelated foreground surface.
    return count > 0.0 ? sum / count : fallback * 0.55;
  }

  // A frame sampled at a fixed screen-space stroke anchor, not at every
  // moving fragment. Local coordinates keep brush phase coherent as the
  // contour bends, instead of rotating a global texture into noisy streaks.
  vec3 contourFrame(vec2 site, vec2 receiverUv, float span) {
    vec2 uv = clamp(site / uResolution, vec2(0.0), vec2(1.0));
    float depth = texture2D(tDepth, receiverUv).r;
    vec3 position = positionAt(receiverUv, depth);
    vec3 normal = normalize(texture2D(tGeometry, receiverUv).rgb * 2.0 - 1.0);
    vec3 albedo = texture2D(tAlbedo, receiverUv).rgb;
    float center = coverage(uv);
    vec2 gradient = vec2(0.0);
    float mean = 0.0;
    float weights = 0.0;
    for (int i = 0; i < 8; i++) {
      float angle = float(i) * 0.7853981634;
      vec2 direction = vec2(cos(angle), sin(angle));
      vec2 sampleUv = clamp((site + direction * span) / uResolution, vec2(0.0), vec2(1.0));
      float sampleDepth = texture2D(tDepth, sampleUv).r;
      vec4 geometry = texture2D(tGeometry, sampleUv);
      float samePlane = step(0.97, dot(normal, normalize(geometry.rgb * 2.0 - 1.0)))
        * (1.0 - smoothstep(0.025, 0.10, abs(dot(positionAt(sampleUv, sampleDepth) - position, normal))))
        * (1.0 - smoothstep(0.025, 0.09, length(texture2D(tAlbedo, sampleUv).rgb - albedo)))
        * (1.0 - step(0.99999, sampleDepth));
      float value = mix(center, coverage(sampleUv), samePlane);
      gradient += direction * (value - center);
      mean += value * samePlane;
      weights += samePlane;
    }
    return vec3(gradient / 4.0, weights > 0.0 ? mean / weights : center);
  }

  #if LAYER_KIND == 1
  // Repaint only the cast-shadow boundary, including the sharp transition
  // already present in the base pigment. Samples must share a receiving plane
  // and pigment, so this cannot smear cabinet silhouettes or material seams.
  vec4 castEdgePaint(vec2 p) {
    if (uEdgeWidth <= 0.0 || uEdgeStrength <= 0.0 || uOpacity <= 0.0) return vec4(0.0);
    float depth = texture2D(tDepth, vUv).r;
    vec4 albedo = texture2D(tAlbedo, vUv);
    if (depth >= 1.0 || albedo.a < 0.9) return vec4(0.0);
    vec2 reach = uEdgeWidth / uResolution;
    float center = texture2D(tGeometry, vUv).a;
    float nearLo = center;
    float nearHi = center;
    for (int i = 0; i < 4; i++) {
      vec2 offset = vec2(0.0);
      if (i == 0) offset.x = reach.x;
      if (i == 1) offset.x = -reach.x;
      if (i == 2) offset.y = reach.y;
      if (i == 3) offset.y = -reach.y;
      float mask = texture2D(tGeometry, clamp(vUv + offset, vec2(0.0), vec2(1.0))).a;
      nearLo = min(nearLo, mask);
      nearHi = max(nearHi, mask);
    }
    if (nearHi - nearLo < 0.2) return vec4(0.0);
    vec3 position = positionAt(vUv, depth);
    vec3 normal = normalize(texture2D(tGeometry, vUv).rgb * 2.0 - 1.0);
    vec3 lit = vec3(0.0);
    vec3 shade = vec3(0.0);
    float litWeight = 0.0;
    float shadeWeight = 0.0;
    float total = 0.0;
    float shadowSum = 0.0;
    float lo = 1.0;
    float hi = 0.0;
    for (int i = 0; i < 16; i++) {
      float angle = float(i / 2) * 0.7853981634;
      float radius = mod(float(i), 2.0) < 0.5 ? 1.0 : 0.45;
      vec2 direction = vec2(cos(angle), sin(angle));
      vec2 uv = clamp(vUv + direction * radius * uEdgeWidth / uResolution, vec2(0.0), vec2(1.0));
      float sampleDepth = texture2D(tDepth, uv).r;
      vec4 geometry = texture2D(tGeometry, uv);
      vec4 sampleAlbedo = texture2D(tAlbedo, uv);
      vec3 delta = positionAt(uv, sampleDepth) - position;
      float compatible = step(0.97, dot(normal, normalize(geometry.rgb * 2.0 - 1.0)))
        * (1.0 - smoothstep(0.025, 0.10, abs(dot(delta, normal))))
        * (1.0 - smoothstep(0.025, 0.09, length(sampleAlbedo.rgb - albedo.rgb)))
        * step(0.9, sampleAlbedo.a) * (1.0 - step(0.99999, sampleDepth));
      if (compatible > 0.01) {
        float mask = geometry.a;
        vec3 paint = texture2D(tPaint, uv).rgb;
        float weight = compatible * (radius < 0.5 ? 1.5 : 1.0);
        lit += paint * (1.0 - mask) * weight;
        shade += paint * mask * weight;
        litWeight += (1.0 - mask) * weight;
        shadeWeight += mask * weight;
        shadowSum += mask * weight;
        total += weight;
        lo = min(lo, mask);
        hi = max(hi, mask);
      }
    }
    if (hi - lo < 0.2 || litWeight < 0.05 || shadeWeight < 0.05) return vec4(0.0);
    float amount = shadowSum / max(total, 0.001);
    // Anchor several short loaded-brush impressions along the local contour.
    // Their long axis is tangent to the shadow; the irregular side is its edge.
    float spacing = max(12.0, uBlockSize * 0.45 * uBrushSize);
    vec2 grid = floor(p / spacing);
    float strokeSum = 0.0;
    float strokeWeight = 0.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 id = grid + vec2(float(x), float(y));
      vec2 site = (id + 0.5) * spacing;
      vec3 frame = contourFrame(site, vUv, spacing * 0.8);
      float slope = length(frame.xy);
      if (slope > 0.04) {
        vec2 edgeNormal = frame.xy / slope;
        vec2 tangent = vec2(-edgeNormal.y, edgeNormal.x);
        // Project the anchor onto this local piece of the shadow boundary.
        float distance = clamp((frame.z - 0.5) * spacing * 0.8 / slope, -spacing * 0.8, spacing * 0.8);
        vec2 edgeSite = site - edgeNormal * distance;
        vec2 delta = p - edgeSite;
        float across = dot(delta, edgeNormal);
        float along = dot(delta, tangent);
        float longitudinal = along / (spacing * 1.6) + 0.5;
        float weight = texture2D(tStrokeStamp, vec2(0.5, longitudinal)).a
          * (1.0 - smoothstep(spacing * 0.7, spacing * 1.05, length(p - site)));
        // Read the loaded brush's side, rather than repeating its end tips
        // across the edge. Each dab has a stable phase in its own local frame.
        float side = texture2D(tStrokeStamp, vec2(0.15, longitudinal)).a;
        float shift = (side - 0.5) * uEdgeWidth * 0.35;
        float stroke = smoothstep(-uEdgeWidth * 0.3, uEdgeWidth * 0.3, across + shift);
        strokeSum += stroke * weight;
        strokeWeight += weight;
      }
    }
    float paintedAmount = smoothstep(0.22, 0.78, amount);
    if (strokeWeight > 0.0) paintedAmount = mix(paintedAmount, strokeSum / strokeWeight,
      0.75 * smoothstep(0.02, 0.25, strokeWeight));
    vec3 color = mix(lit / litWeight, shade / shadeWeight, paintedAmount);
    color *= mix(vec3(1.0), uTint, paintedAmount * uOpacity);
    float edge = smoothstep(0.02, 0.14, amount) * (1.0 - smoothstep(0.86, 0.98, amount));
    return vec4(color, edge * uEdgeStrength * min(uOpacity / 0.32, 1.0));
  }
  #endif

  // Staggered flat-brush marks, with a shared pigment load per impression.
  // The representative value gives each stroke a substantial, flatter body,
  // while its shape and direction still follow the actual shading contour.
  vec4 brushCoats(vec2 p, vec2 receiverUv, vec3 pigment, float localCoverage, float surface) {
    float underAlpha = localCoverage * surface * uOpacity;
    if (underAlpha <= 0.00001) return vec4(0.0);
    vec4 coat = vec4(pigment * uTint * underAlpha, underAlpha);
    float spacing = max(8.0, uStrokeLength * 0.4);
    // Stable layers of stroke sites: density changes mark count, not opacity,
    // dimensions or the identity/placement of marks that are already present.
    for (int pass = 0; pass < 3; pass++) {
      if (float(pass) >= uStrokeDensity) break;
      float fraction = min(1.0, uStrokeDensity - float(pass));
      vec2 shift = pass == 0 ? vec2(0.0) : vec2(0.37, 0.61) * float(pass) * spacing;
      vec2 grid = floor((p - shift) / spacing);
      for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        float row = grid.y + float(y);
        float stagger = mod(row, 2.0) * 0.5;
        vec2 id = vec2(floor((p.x - shift.x) / spacing - stagger) + float(x), row);
        vec2 markId = id + vec2(137.0, 71.0) * float(pass);
        if (hash(markId + uSeed + 401.0) > fraction) continue;
        vec2 jitter = vec2(hash(markId + uSeed), hash(markId + uSeed + 43.0)) - 0.5;
        vec2 site = (id + vec2(0.5 + stagger, 0.5) + jitter * 0.3) * spacing + shift;
        vec2 delta = p - site;
        float random = hash(markId + uSeed + 157.0);
        float strokeLength = max(20.0, uStrokeLength * (0.8 + random * 0.5));
        float strokeWidth = max(6.0, uStrokeLength * 0.20 * uBrushSize * (0.85 + hash(markId + 83.0) * 0.3));
        // The stamp's painted body occupies only the middle 65% of its canvas.
        // This rejection also bounds the work to the nine relevant neighbors.
        if (length(delta) < max(strokeLength, strokeWidth) * 0.48) {
          vec3 frame = contourFrame(site, receiverUv, max(6.0, uStrokeLength * 0.22));
          float angle = length(frame.xy) > 0.025 ? atan(frame.y, frame.x) : 0.08;
          angle += (hash(markId + 119.0) - 0.5) * 0.14;
          vec2 across = vec2(cos(angle), sin(angle));
          vec2 along = vec2(-across.y, across.x);
          vec2 uv = vec2(dot(delta, across) / strokeWidth, dot(delta, along) / strokeLength) + 0.5;
          // A slight bend gives the stroke a hand-drawn path; its bristle edge
          // and rounded, loaded ends still come from the flat-brush stamp.
          uv.x += sin(clamp(uv.y, 0.0, 1.0) * 3.14159265) * (random - 0.5) * 0.16;
          float impression = texture2D(tStrokeStamp, uv).a;
          // Reuse the surface-aware mean already measured at this fixed anchor.
          // It holds a broad value across the mark instead of reproducing every
          // local wash gradient. Bound the difference to keep real light dominant.
          float batchCoverage = clamp(frame.z, max(0.0, localCoverage - 0.14), min(1.0, localCoverage + 0.14));
          // Paint is loaded at one tip and spent along the stroke's long axis.
          // Keep this coordinate independent of width, the bend, and screen
          // orientation. Different marks can be pulled in opposite directions.
          float travel = smoothstep(0.16, 0.84, uv.y);
          if (hash(markId + uSeed + 613.0) > 0.5) travel = 1.0 - travel;
          float tipLoad = mix(1.1, 0.88, travel);
          float load = 0.9 + random * 0.2;
          float alpha = clamp(batchCoverage * surface * uOpacity * load * tipLoad, 0.0, 1.0);
          vec3 ink = pigment * uTint * (0.97 + hash(markId + 271.0) * 0.06) * mix(0.97, 1.03, travel);
          // Ordered overlapping coats retain readable marks and calm interiors.
          // A mark cannot invent shading where the measured field is clear.
          coat = mix(coat, vec4(ink * alpha, alpha), impression * 0.9);
        }
      }
    }
    return coat;
  }

  void main() {
    vec2 p = vUv * uResolution;
    vec2 phase = vec2(uSeed * 13.0, uSeed * 29.0);
    float marks = brushField(p + phase, float(LAYER_KIND), 1.0);
    float strongest = 0.0;
    vec2 receiverUv = vUv;
    vec3 pigment = texture2D(tPaint, vUv).rgb;
    for (int i = 0; i < 5; i++) {
      vec2 direction = vec2(0.0);
      if (i == 1) direction = vec2(-1.0, 0.35);
      if (i == 2) direction = vec2(0.85, -0.55);
      if (i == 3) direction = vec2(-0.3, -1.0);
      if (i == 4) direction = vec2(0.45, 0.95);
      vec2 uv = clamp(vUv + direction * uSpill * (0.6 + marks) / uResolution, vec2(0.0), vec2(1.0));
      float amount = coverage(uv);
      if (amount > strongest) {
        strongest = amount;
        receiverUv = uv;
        pigment = texture2D(tPaint, uv).rgb;
      }
    }
    #if LAYER_KIND == 3
      float batches = floor(clamp(strongest + (marks - 0.5) * 0.1, 0.0, 1.0) * 3.0 + 0.5) / 3.0;
      float alpha = clamp(batches * uOpacity * (0.96 + marks * 0.08), 0.0, 1.0);
      vec3 ink = min(mix(pigment, uTint, 0.3) + vec3(0.035, 0.02, 0.005), vec3(1.0));
    #else
      vec2 grid = floor(p / uBlockSize);
      float surface = smoothstep(0.4, 0.9, texture2D(tAlbedo, receiverUv).a);
      float hardAlpha = 0.0;
      vec3 hardInk = vec3(0.0);
      float blockBlend = uPattern == 2 ? 0.0 : uStrokeBlend;
      // Retain the simplified block guide at overlap=0 for inspection. The
      // default overlapping treatment never clips paint at a Voronoi border.
      if (uPattern != 0 && blockBlend < 1.0) {
        float nearest = 1e20;
        vec2 id = grid;
        vec2 site = p;
        for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
          vec2 candidateId = grid + vec2(float(x), float(y));
          vec2 candidate = blockSite(candidateId);
          float distance2 = dot(candidate - p, candidate - p);
          if (distance2 < nearest) { nearest = distance2; id = candidateId; site = candidate; }
        }
        float random = hash(id + uSeed + 157.0);
        float angle = -0.16 + (random - 0.5) * 0.22;
        mat2 rotation = mat2(cos(angle), -sin(angle), sin(angle), cos(angle));
        vec2 strokeUv = rotation * (p - site) + phase + id * vec2(71.0, 103.0);
        float grain = brushField(strokeUv, float(LAYER_KIND), random * 3.0);
        float block = blockCoverage(site, receiverUv, strongest);
        hardAlpha = clamp(block * surface * uOpacity * (0.78 + random * 0.22)
          * (0.82 + grain * 0.26), 0.0, 1.0);
        hardInk = pigment * uTint * (0.95 + random * 0.1);
      }

      vec4 painted = vec4(0.0);
      float paintWeight = 0.0;
      if (uPattern != 0 && blockBlend > 0.0 && surface > 0.0) {
        // Blend the pigment carried by overlapping loaded brushes. Normalize
        // their shared coverage so a flat shadow stays one calm color mass,
        // instead of becoming darker at every arbitrary stamp intersection.
        for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
          vec2 id = grid + vec2(float(x), float(y));
          vec2 site = blockSite(id);
          vec2 delta = p - site;
          float envelope = 1.0 - smoothstep(0.82, 1.05, length(delta) / uBlockSize);
          if (envelope > 0.0) {
            float random = hash(id + uSeed + 157.0);
            float angle = -0.16 + (random - 0.5) * 0.22;
            vec3 frame = contourFrame(site, receiverUv, uBlockSize * 0.45);
            if (length(frame.xy) > 0.04) angle = atan(frame.y, frame.x);
            vec2 across = vec2(cos(angle), sin(angle));
            vec2 along = vec2(-across.y, across.x);
            vec2 local = vec2(dot(delta, across), dot(delta, along));
            vec2 halfSize = uBlockSize * vec2(0.86 + random * 0.12, 1.16 + hash(id + 83.0) * 0.1);
            vec2 stampUv = local / halfSize * 0.5 + 0.5;
            if (hash(id + uSeed + 93.0) > 0.5) stampUv.x = 1.0 - stampUv.x;
            float impression = texture2D(tStrokeStamp, stampUv).a * envelope;
            if (impression > 0.01) {
              // Keep the measured light shape dominant; stroke samples only
              // articulate its edge, rather than stamping patches over it.
              float block = mix(strongest, blockCoverage(site, receiverUv, strongest), 0.45);
              float dabAlpha = clamp(block * surface * uOpacity, 0.0, 1.0);
              vec3 dabInk = pigment * uTint * (0.99 + random * 0.02);
              painted += vec4(dabInk * dabAlpha, dabAlpha) * impression;
              paintWeight += impression;
            }
          }
        }
      }
      if (paintWeight > 0.0) painted /= paintWeight;
      // A quiet underpainting fills the occasional gap between impressions.
      // Leave the stroke modulation at their shared edges, not bright pinholes.
      float underAlpha = strongest * surface * uOpacity;
      vec4 underpaint = vec4(pigment * uTint * underAlpha, underAlpha);
      painted = mix(underpaint, painted, smoothstep(0.05, 0.35, paintWeight));
      vec4 result;
      if (uPattern == 0) result = brushCoats(p, receiverUv, pigment, strongest, surface);
      else result = mix(vec4(hardInk * hardAlpha, hardAlpha), painted, blockBlend);
      float alpha = result.a;
      // Keep pigment in fully transparent texels too, so upsampling an
      // unpremultiplied layer cannot pull black fringes into dry-brush edges.
      vec3 ink = alpha > 0.00001 ? result.rgb / alpha : pigment * uTint;
    #endif
    #if LAYER_KIND == 0
      // Gain the existing brush impressions around the smooth AO wash.
      // 0 = smooth, 1 = the previous treatment, 2 = twice its texture contrast.
      // Opacity, physical coverage, and the base pigments remain independent.
      vec3 smoothInk = pigment * uTint;
      alpha = clamp(underAlpha + (alpha - underAlpha) * uTextureStrength, 0.0, 1.0);
      ink = clamp(smoothInk + (ink - smoothInk) * uTextureStrength, 0.0, 1.0);
    #endif
    #if LAYER_KIND == 1
      vec4 edge = castEdgePaint(p);
      float combinedAlpha = edge.a + alpha * (1.0 - edge.a);
      vec3 combined = edge.rgb * edge.a + ink * alpha * (1.0 - edge.a);
      if (combinedAlpha > 0.00001) ink = combined / combinedAlpha;
      alpha = combinedAlpha;
    #endif
    gl_FragColor = vec4(uPremultipliedOutput ? ink * alpha : ink, alpha);
  }
`;

// Positive cubic B-spline reconstruction: four bilinear fetches soften the
// coarse texel staircase without sharpening/ringing or inventing new detail.
// Composite the independent paint layers first so transparent edges cannot
// pull hidden RGB into the reconstructed image.
export const softPresentationFragment = /* glsl */ `
  uniform sampler2D tPainting;
  uniform vec2 uPaintResolution;
  varying vec2 vUv;
  void main() {
    vec2 p = vUv * uPaintResolution - 0.5;
    vec2 cell = floor(p), f = fract(p), one = 1.0 - f;
    vec2 w0 = one * one * one / 6.0;
    vec2 w1 = (3.0 * f * f * f - 6.0 * f * f + 4.0) / 6.0;
    vec2 w2 = (-3.0 * f * f * f + 3.0 * f * f + 3.0 * f + 1.0) / 6.0;
    vec2 w3 = f * f * f / 6.0;
    vec2 left = w0 + w1, right = w2 + w3;
    vec2 a = (cell - 0.5 + w1 / left) / uPaintResolution;
    vec2 b = (cell + 1.5 + w3 / right) / uPaintResolution;
    vec3 color = texture2D(tPainting, a).rgb * left.x * left.y
      + texture2D(tPainting, vec2(b.x, a.y)).rgb * right.x * left.y
      + texture2D(tPainting, vec2(a.x, b.y)).rgb * left.x * right.y
      + texture2D(tPainting, b).rgb * right.x * right.y;
    gl_FragColor = vec4(color, 1.0);
  }
`;

export const lightingCompositeFragment = /* glsl */ `
  uniform sampler2D tPaint;
  uniform sampler2D tOcclusionLayer;
  uniform sampler2D tCastShadowLayer;
  uniform sampler2D tTonalShadowLayer;
  uniform sampler2D tHighlightLayer;
  uniform vec3 uPaper;
  uniform int uView;
  varying vec2 vUv;
  vec3 over(vec3 underneath, vec4 layer) { return mix(underneath, layer.rgb, layer.a); }
  void main() {
    vec3 base = texture2D(tPaint, vUv).rgb;
    vec4 contact = texture2D(tOcclusionLayer, vUv);
    vec4 castInk = texture2D(tCastShadowLayer, vUv);
    vec4 tonal = texture2D(tTonalShadowLayer, vUv);
    vec4 light = texture2D(tHighlightLayer, vUv);
    vec3 result = over(over(over(over(base, tonal), castInk), contact), light);
    if (uView == 1) result = base;
    if (uView == 2) result = over(uPaper, contact);
    if (uView == 3) result = over(uPaper, castInk);
    if (uView == 4) result = over(uPaper, tonal);
    if (uView == 5) result = over(uPaper * vec3(0.22, 0.26, 0.30), light);
    gl_FragColor = vec4(result, 1.0);
  }
`;
