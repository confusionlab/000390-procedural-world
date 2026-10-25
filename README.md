# 000390-procedural-world
Procedural World · Project Manager UUID: 1BEA7A33-3EFA-4628-9D71-80E52F47C737

A small Three.js architectural study inspired by the supplied kitchen references. Everything in the room is built in code from simple geometry: cream shaker cabinets, a U-shaped counter, a double sink, wood planks, a pantry partition, and window blinds that cast real shadows.

## Run locally

Requires Node.js 20.19+ or 22.12+, and pnpm 10.

```sh
pnpm install
pnpm dev
```

Open http://localhost:3900. The **Inside** view starts at eye level beneath the ceiling. Drag to look around and scroll or pinch to zoom. **Perspective** and **Top view** show the room as a cutaway; **Reset** restores the selected view.

```sh
pnpm build     # Static production files in dist/
pnpm preview   # Serve the production build locally
```

The scene is in `src/main.js`, the page styles are in `src/style.css`, and the minimal HTML interface is in `index.html`. There are no downloaded 3D models or texture assets. Google Fonts supplies the optional page typography; local serif and sans-serif fonts provide fallbacks. The renderer rests while the camera is still and respects reduced-motion preferences for camera transitions.

## Screen-space paint

The **Painterly** button compares the paint treatment with the original render. Open **Paint settings** to adjust base value steps (3–6, default 4) and brush size. Under **Lighting strokes**, choose a layer to change its opacity, brush size, edge spill, and stroke color. **Preview** shows the combined image, base paint, or one stroke layer alone. Highlights use a darker matte so their pale brush lines remain visible. Shadow layers have **Shadow block size** and **Stroke overlap** controls. Overlap defaults to 1 (layered brush impressions); 0 shows the hard block guide. Corners/contact has **AO brush texture** (0–4, default 2): 0 gives a smooth wash, 1 matches the previous brush treatment, and 2 doubles its texture contrast without changing the layer’s opacity setting. It also has **AO reach** in scene meters and **Shadow spread** in CSS pixels. Cast shadows have **Shadow edge width** (0–16 CSS pixels, default 8) and **Shadow edge paint** (0–1) to control the brushed boundary. Either set to 0 restores the original sharp edge.

`src/PainterlyRenderer.js` keeps these stages separate:

1. A lit scene buffer and unlit color/silhouette buffer supply the base pigment pass. It groups colors into paint families and flattens illumination to a few value bands. Wood, plaster, chalk, and dark paint have different screen-aligned mark fields.
2. `src/LightingBuffers.js` measures view normals, depth, and directional-light shadow-map coverage. Three.js's GTAO shader estimates occlusion over a wider default 1.05 m radius; a depth/normal-aware Poisson pass denoises it. Two surface-aware spread passes create a broad shadow field (default 36 CSS pixels), rejecting unrelated normals and foreground/background planes. A continuous AO-only floor proxy prevents tiny plank gaps from producing sub-pixel noise. The visible floor geometry is retained for the actual scene and its sun shadows.
3. Four independent RGBA render targets hold **corner/contact**, **cast shadow**, **tonal shadow**, and **highlight** strokes. Simplified screen-space blocks supply representative shadow values on each receiving surface. They guide overlapping flat-brush impressions, rather than clipping paint at polygon borders. Shadow strokes default to 56 CSS pixels (64 for tonal shading), with their long axes tangent to the local shading contours and a loaded, continuous paint body. Quiet interiors retain a consistent fallback direction. Brush texture stays at the uneven perimeter. Coverage is normalized across overlapping impressions so uniform shade remains a calm color mass; an underpainting fills gaps. The measured lighting shape carries most of the shading, with stroke samples articulating its transitions. Each layer is stored as unpremultiplied RGBA for the final compositor. The cast-shadow layer also repaints a narrow strip around the physical shadow boundary. It gathers lit/shaded pigment only from the same receiving plane and color, builds a local shadow gradient at fixed screen-space anchors, then lays short loaded-brush impressions tangent to the boundary. Anchors project onto nearby contour segments, so strokes turn around bends instead of repeating a fixed screen direction. Brush phase is local to each impression, which avoids noisy global texture rotation. Their side texture shapes the edge, and their overlapping coverage stays normalized. That edge paint sits over the dark strokes. This also covers the sharp shadow already present in the base, while leaving the base buffer and measurement masks untouched. Uniform shadow interiors skip this work.
4. A lighting compositor lays those buffers over the base paint. Disabling all stroke layers recovers the base exactly. The base retains the room's original quantized 3D lighting; added shading and highlight strokes are separate overlays.

`src/brushAtlas.js` generates 700 broad, low-contrast pigment shapes per color family and a separate 256×512 loaded-brush alpha stamp. There is no fine scratch coat; only a few edge hairs remain around the stamp. These impressions and their shadow guides use screen coordinates, never model UVs. The boundary treatment is overlapping textured paint, not a blur over the finished image. There is no time-varying noise. Base paint buffers are capped at 1.5× CSS resolution, stroke layers use CSS resolution, and AO/spread buffers use half CSS resolution capped at 960×640. The original render skips the paint and AO passes entirely. Rendering still rests when the camera and settings are still.

This is screen-space ambient occlusion and existing shadow-map lighting, not full ray tracing or global illumination. AO can account for surfaces present in the current depth/normal view; it cannot trace hidden or offscreen geometry. The ceiling and window shadow maps still work independently of this limitation.

### Targeting layers in code

```js
painter.setLayerOptions('occlusion', {
  opacity: 0.75, brushSize: 1.2, spill: 0.7,
  tint: '#586579', seed: 41, radius: 1.05, spread: 36,
  blockSize: 56, strokeBlend: 1, textureStrength: 2, enabled: true,
});
const { texture, target, maskTexture, maskChannel, material, settings } = painter.getLayer('occlusion');
// texture/target: unpremultiplied RGBA strokes, separate from the base and all other layers.
// material: this layer's shader; attach later targeted effects/uniforms here.
painter.setLayerView('occlusion'); // 'composite', 'base', or any lighting layer key
```

Layer keys are `occlusion`, `castShadow`, `tonalShadow`, and `highlight`. Opacity is 0–1, brush size 0.4–3, spill 0–4 CSS pixels, and seed 0–10000. Cast-shadow `edgeWidth` is 0–16 CSS pixels and `edgeStrength` is 0–1; the highlight layer also uses these parameters for its edge lines. Highlight `accentFrequency` and `surfaceStrength` are 0–1. Shadow block size is 12–96 CSS pixels, and `strokeBlend` is 0–1 with 1 as the default. Intermediate values blend the guide with layered brush impressions in premultiplied color space. AO-only `textureStrength` is 0–4, default 2. It scales the existing stroke alpha and pigment deviations around the smooth AO wash, leaving its physical measurement and the base pigment untouched. AO reach is 0.1–2.5 scene meters and spread is 0–96 CSS pixels. Each layer stores its own settings. For occlusion, `getLayer().maskTexture` is the broadened coverage field in red (black = clear), and `sourceMaskTexture` retains the denoised physical visibility field (white = open). The geometry texture stores weighted cast-shadow coverage in alpha. Tonal shadows derive from the base lighting band. Highlight guide RGB stores calculated edge light, plausible accent eligibility, and broad lit surfaces; alpha stores the screen-space tangent direction. The painted RGBA target, its source masks, and material remain exposed for later targeted effects.

With the dev server running, open http://localhost:3900/tests/painterly.html for GPU checks of shader compilation, value-band counts, stable screen-space texture, distinct pigment patterns, and bounded highlight/shadow spill. The test page is not included in the production build.

http://localhost:3900/tests/lighting-layers.html checks corner/contact occlusion, real cast-shadow coverage, removal of an occluder, unique RGBA targets, parameter/buffer isolation, unchanged base pigment, mask-local compositing, and recovery of the base when every overlay is disabled.

http://localhost:3900/tests/shadow-blocks.html feeds a narrow line and a smooth gradient into the real GPU passes. It checks broad coverage, the simplified block guide, seeded stroke variation, softer transitions at the former polygon cuts, translucent edge coverage, quiet uniform shadow interiors, stability at rest, and isolation from other layers/base paint.

http://localhost:3900/tests/shadow-edges.html checks a hard shadow already baked into a synthetic pigment field: the cast layer softens that cut, leaves quiet interiors unchanged, stays stable, restores the previous result at zero edge strength, and keeps other layers/base paint isolated. A 90-degree shadow rotation must rotate the painted result too; a circular shadow must receive paint in every sector without changing its quiet interior. Material and receiving-plane seams remain protected.

## Edge highlight strokes

Choose **Highlights** under **Lighting strokes**. The **Highlight strokes** preview shows this layer on a dark matte. Defaults favor visible tinted lines: opacity 0.82, **Highlight line width** 2 CSS pixels, **Edge highlights** 1, **Accent frequency** 0.7, and **Surface strokes** 0.15. The existing brush-size control changes stroke length. Set Accent frequency to 0 for calculated edge light only; set Surface strokes to 0 to focus entirely on edge lines.

`src/HighlightStrokes.js` measures exposed depth steps, convex normal changes, and silhouettes. A directional-light/half-vector response and shadow visibility guide the calculated marks. Inside corners do not count as convex light-catching rims. A structure tensor estimates edge direction, and loaded-brush segments follow it with softened ends. Open, reasonable edges can also receive seeded accents even where the direct-light calculation is weak. Accent frequency selects more segments rather than adding grain over the image. The retained broad surface treatment is deliberately restrained for this edge-focused version.

Ink mixes near-white warm paint with the local unlit material color and stays below pure white. Highlights remain one independent RGBA overlay after base pigment patches and AO/shadows; they never enter pigment classification. The measurement target is `painter.highlightGuide`, also exposed through `getLayer('highlight').maskTexture`. Artistic accents are a deliberate illustration treatment, not a physical specular simulation.

```js
painter.setLayerOptions('highlight', {
  opacity: 0.82, edgeWidth: 2, edgeStrength: 1,
  accentFrequency: 0.7, surfaceStrength: 0.15,
  tint: '#fff1d5', brushSize: 1,
});
```

`/tests/highlights.html` verifies light-responsive edge measurements, no false edge in a flat face, optional accents without direct light, more marks at higher frequency, bright material-tinted ink, stable strokes, disabling the layer, and separation from base pigment/AO/shadow buffers.

## Pigment patches and finite brush width

The base pigment is painted by `src/PigmentPatches.js` before any added lighting overlays: **base pigment → rounded pigment patches → AO / shadow / highlight layers → display**. **Paint color patches** toggles this stage; switch it off to recover the previous shading treatment exactly. **Patch brush width** is a diameter in CSS pixels (0–12, default 6), and **Contour bristles** controls the edge coat (0–1, default 0.65). The **Base paint only** preview shows the rounded base without AO or other overlays. Individual lighting previews still show their independent RGBA buffers.

1. A 32×32 screen thumbnail supplies a deterministic palette of 12–24 pigments (four times the base value-step setting). This small readback/clustering happens once, then the palette stays fixed as the camera moves. Changing value steps learns a new palette. No model UVs, material identities, or object boundaries define these patches.
2. The base pigment buffer, before added AO, shadow, and highlight strokes, is classified into a nearest-pigment ID texture every rendered frame. Disconnected regions with the same pigment share a batch. Masks pack four pigments per RGBA target.
3. A round screen-space brush erodes each mask to the positions where its center fits, then dilates those centers with the same disk. This morphological opening gives patch corners a real finite radius. Width zero recovers the sharp mask. A neighboring-pigment mode underpainting fills gaps without blurring RGB colors together.
4. Each pigment is painted in its own source-over pass, dark to light. Short loaded-brush impressions use local mask gradients to follow the patch perimeter; a restrained bristle ridge stays at that edge. The filled interiors share a quiet pigment field. Paint order affects the overlaps.

The raw base, rounded base (`painter.patchedBase`), AO, cast-shadow, tonal-shadow, and highlight buffers remain separate. Lighting parameters cannot change the base palette, pigment IDs, or rounded masks. Lighting overlays are composited afterward without pigment reclassification, so AO coverage is not reduced to pigment bands. Pigment identities and rounded masks are also exposed for later targeted effects:

```js
painter.setPatchOptions({ enabled: true, width: 6, edgeTexture: 0.65 });
const batch = painter.getPigmentBatch(3);
// batch.color: display RGB Vector3; batch.maskTexture: rounded masks;
// batch.maskChannel: 0–3, identifying this pigment's channel.
const ids = painter.patches.ids.texture;
// Red byte stores the pigment index. A custom ordered palette is optional:
painter.patches.setPalette([[0.15, 0.22, 0.26], [0.65, 0.48, 0.28], [0.93, 0.91, 0.83]]);
```

Masks use CSS resolution, independent of device DPR, with reusable four-channel work buffers. Rendering still rests when neither the camera nor settings change. This is a screen-space approximation of painting with a finite brush, rather than a fluid-paint simulation.

`/tests/pigment-patches.html` checks real GPU pigment IDs, shared disconnected patches, rounded corners, preserved interiors, contour-local edge texture, ordered overlaps, and stable frames. The lighting-layer checks also verify that AO edits leave the rounded base and pigment masks unchanged, overlays compose directly over that base, and disabling patch painting restores the prior composite exactly.

## Window lighting and ceiling

`src/roomShell.js` builds the enclosed envelope, two framed, glazed window openings, and partly raised blinds above the sink. Clear panes do not cast opaque shadow-map shadows, so external sunlight passes through the openings. A warm sun and cooler skylight cast real shadows; a low hemisphere fill approximates bounced light without washing out the window-shaped patches.

The ceiling and the two foreground walls are visible from inside. Their backfaces are culled for the exterior cutaway views, while `shadowSide: DoubleSide` keeps them blocking light in every camera view. The ceiling is never removed from the shadow pass. Glass is omitted from the painterly pigment buffer so the material behind each clear pane remains visible.

Open http://localhost:3900/tests/window-lighting.html to verify that covering the window removes its sun patch, removing the ceiling's shadow admits overhead light, and clear glazing leaves the beam intact. It also checks that the ceiling is visible from inside and leaves the overhead cutaway visible.
