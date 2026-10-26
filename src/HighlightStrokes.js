// Each connected above-threshold screen region supplies its own silhouette.
// Grain changes pigment inside that region, never its coverage or boundary.
export const highlightMaskHelpers = /* glsl */ `
  float highlightCoverage(vec2 uv) {
    if (uThreshold >= 1.0 || any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return 0.0;
    vec3 lit = texture2D(tBeauty, uv).rgb;
    float value = 1.0 - exp(-max(dot(lit, vec3(0.2126, 0.7152, 0.0722)), 0.0) * 0.8);
    return step(uThreshold, value) * step(0.9, texture2D(tAlbedo, uv).a);
  }
`;

export const highlightStrokeFragment = /* glsl */ `
  uniform sampler2D tBeauty;
  uniform sampler2D tAlbedo;
  uniform sampler2D tPigmentGrain;
  uniform sampler2D tOffsetMask;
  uniform float uOffset;
  uniform float uOffsetX;
  uniform float uOffsetY;
  uniform vec2 uResolution;
  uniform float uThreshold;
  uniform float uOpacity;
  uniform float uBrushSize;
  uniform float uStampGrain;
  uniform float uSeed;
  uniform vec3 uTint;
  varying vec2 vUv;
  void main() {
    if (uThreshold >= 1.0) { gl_FragColor = vec4(0.0); return; }
    // Positive X moves right; positive Y moves down in screen coordinates.
    vec2 sourceUv = vUv - vec2(uOffsetX, -uOffsetY) / uResolution;
    if (any(lessThan(sourceUv, vec2(0.0))) || any(greaterThan(sourceUv, vec2(1.0)))) {
      gl_FragColor = vec4(0.0); return;
    }
    vec3 lit = texture2D(tBeauty, sourceUv).rgb;
    float value = 1.0 - exp(-max(dot(lit, vec3(0.2126, 0.7152, 0.0722)), 0.0) * 0.8);
    // Subpixel edge coverage only: threshold islands stay crisp and fully
    // filled, including thin ribbons and small disconnected bright patches.
    float aa = clamp(fwidth(value) * 0.5, 0.0001, 0.05);
    float coverage = smoothstep(uThreshold, uThreshold + aa, value)
      * step(0.9, texture2D(tAlbedo, sourceUv).a);
    // Signed expansion/erosion is applied to the region mask before pigment.
    if (abs(uOffset) > 0.001) coverage = texture2D(tOffsetMask, sourceUv).r;
    vec2 screen = sourceUv * uResolution;
    float field = texture2D(tPigmentGrain, (screen * 4.0 / uBrushSize + vec2(uSeed * 17.0, uSeed * 31.0)) / 512.0).r;
    float grain = (field - 0.5) * uStampGrain;
    vec3 ink = clamp(uTint * min(1.0, 1.0 + grain * 0.5), 0.0, 1.0);
    gl_FragColor = vec4(ink, coverage * uOpacity);
  }
`;
