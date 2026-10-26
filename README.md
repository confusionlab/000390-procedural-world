# 000390-procedural-world
Procedural World · Project Manager UUID: 1BEA7A33-3EFA-4628-9D71-80E52F47C737

A small Three.js architectural study inspired by the supplied kitchen references. Everything in the room is built in code from simple geometry: cream shaker cabinets, a U-shaped counter, a double sink, wood planks, a pantry partition, and window blinds that cast real shadows.

## Run locally

Requires Node.js 20.19+ or 22.12+, and pnpm 10.

```sh
pnpm install
pnpm dev
```

Open http://localhost:3900. The **Inside** view starts at eye level beneath the ceiling. Drag to orbit freely, right-drag or Shift-drag to pan in screen space, and scroll to zoom. On touch screens, one finger orbits; two fingers pan and pinch to zoom. Camera movement is no longer restricted to the room or the selected preset's viewing angles. **Perspective** and **Top view** show the room as a cutaway; **Reset** restores the selected view.

```sh
pnpm build     # Static production files in dist/
pnpm preview   # Serve the production build locally
```

The scene is in `src/main.js`, the page styles are in `src/style.css`, and the minimal HTML interface is in `index.html`. There are no downloaded 3D models or texture assets. Google Fonts supplies the optional page typography; local serif and sans-serif fonts provide fallbacks. The renderer rests while the camera is still and respects reduced-motion preferences for camera transitions.

## Paint performance and soft reconstruction

The app uses `{ paintScale: 0.75, maxPaintSize: 960 }` when creating `PainterlyRenderer`. At a 1280×800 CSS viewport on a 2× display, the heavy painting targets are 960×600 instead of 2560×1600: 85.94% fewer pixels per pass. The display-sized stage only reconstructs the completed coarse image. Smaller paint buffers intentionally simplify fine geometry; this is not a higher-resolution or higher-sample rendering mode. The standalone renderer defaults to 1 texel per CSS pixel; tests can explicitly request `paintScale: 2` to exercise native-density transport.

Disabled/zero-opacity overlays are cleared once and skip their brush shader. Highlight material transport and bounce measurement also stop when that overlay is inactive, and restart when enabled. Their guide textures describe the last active measurement; the editable RGBA overlay always clears immediately. Static floorboards are batched into 12 wood-color meshes, retaining the same seeded colors, gaps, silhouettes and shadows. AO, shadows, highlights and pigment patches remain independently accessible.

`/tests/paint-performance.html` checks softened coarse diagonals, no color overshoot or changed flat interiors, bounded paint sizes, CSS brush coordinates, skipped inactive transport, and correct enable/disable behavior. It measures buffer work, not phone FPS.

## Saved settings

Open **Paint settings** and click **Save settings** to reopen with the same base paint, pigment patches, all four lighting layers, Painterly/Original mode, layer preview, and selected camera view. Edits stay live; saving replaces the last saved configuration. Settings are stored in this browser for this site, so they survive refreshes and reopening but do not sync across devices or different site addresses. Clearing site data removes them. Invalid or unavailable storage does not prevent the scene from opening.

The **Sunlight** section adds **Sun rotation** (−180° to 180°, default 0° relative to the original direction) and **Sun strength** (0–15, default 7.5). Rotation turns the directional sun around the room while preserving its elevation. Real window openings and walls still admit or block the rays; some directions leave the room mostly shaded. Strength 0 removes the direct sun while retaining the separate skylight and ambient fill. Both controls work in Painterly and Original mode, update cached shadows, and are included in Save settings. Older saves without sunlight values retain the defaults.

## Shadow stamp shape and variation

Under **Lighting strokes**, the shadow layers have independent **Stroke length** (16–300 CSS pixels) and **Stroke width** (8–240 CSS pixels). These set the dimensions of each brush stamp separately from the block guide. **Length variation** and **Width variation** each range from 0–100% and specify a seeded ± percentage around the corresponding base size. A base length of 200 with 20% variation yields approximately 160–240; zero gives identical dimensions. Defaults are ±20% length and ±15% width. Random values remain stable while the view is still. Extremely small randomized dimensions have a two-pixel floor.

The shadow shader uses a dedicated atlas of four flat-brush masks inspired by the supplied reference: solid loaded bodies, slightly uneven sides, chipped ends, and dry breakup concentrated at the tips. The masks are generated once, retain their own pigment variation, and are selected per stroke. Their interiors carry coherent pigment granulation at several scales, with a slight directional drag, like the supplied painted-eye reference. **Stroke grain** (0–2, default 1) controls this interior pigment texture: 0 gives smooth loaded bodies and 2 gives stronger grain. Grain affects deposited color and coverage so overlapping strokes cannot normalize it away; the AO brush gain does not multiply this dedicated control again. The original silhouette and dry tips remain at grain 0. Base-pigment, highlight and cast-edge stamps retain their existing textures. AO is still measured separately, and the restored overlap/block shading remains the basis of the effect. No model UVs or 3D brush geometry are involved.

API options are `stampLength`, `stampWidth`, `stampLengthVariation`, `stampWidthVariation`, and `stampGrain` on `setLayerOptions`. The stamp-neighbor query expands to cover the maximum randomized dimensions, with a bounded search and early rejection to avoid clipping long strokes. `/tests/shadow-stamps.html` checks parameter effects, deterministic variation at the slider limits, solid interiors/dry tips, visible pigment grain in the final displayed image after compositing, and separation from the physical AO and other paint layers; it also previews the actual shader atlas.

## Reconstructing mask contours

`src/ContourResolve.js` removes staircase kinks inside the paint pipeline at the existing coarse resolution. A structure tensor estimates the local coverage contour, then samples along its tangent. Flat interiors stay unchanged. Packed pigment masks are resolved after morphological rounding and before the bristle coat; each channel remains an independent membership field, never a blended numeric pigment ID. Opposing-edge detection protects thin trim strips from being erased or broken.

AO, cast-shadow and tonal-shadow coats each receive their own coverage resolve, before compositing. Their raw scratch target stores premultiplied color before any bilinear reads, then the resolved editable RGBA layer is unpremultiplied again. This prevents hidden transparent colors from creating fringes. Specular/matte highlights retain their exact physical visibility gate. Base pigment classification never includes AO, and each lighting layer remains independent. Paint resolution, lighting sample counts, palette, and saved brush settings are unchanged; this adds one coarse pass per pigment-mask group and active shadow layer, using two reusable scratch targets.

`/tests/contour-resolve.html` measures staircase variation on a shallow diagonal at unchanged 128×96 resolution, checks complementary pigment boundaries and unchanged flat channels, and checks stroke color at partially transparent edges. `/tests/pigment-lines.html` checks that thin ribbons remain connected in either paint order and orientation.

## Cozy countertop props

The props are grouped on the counters beside the sink, leaving the peninsula clear. An oak tea tray holds a round sage enamel kettle with a walnut arch handle and raised ceramic daisies, plus two pastel mugs of tea on saucers. The kettle has a 21 cm body diameter and stands about 28 cm tall including its handle; the mugs are about 11 cm tall. A rose biscuit jar, a biscuit plate, rounded cutting boards, a blue crock of wooden utensils, a bowl of lemons, and potted basil surround the tea setting without covering the sink. `src/kitchenProps.js` builds these still lifes entirely from geometry, with hollow mug/crock rims and opaque materials that share the room's daylight, shadows, AO, and painterly treatment. They remain still when the camera rests and need no external assets.

## Softened furniture edges

Cabinet bodies, shaker frames, handles, pantry panels, the bench, and the small worktops use dimensioned, flat chamfer faces. The default width is 22 mm, capped at 30% of the thinnest dimension for narrow trim. Matching pieces share geometry, and their dimensions are baked in so the bevel is not stretched by scaling. The U-shaped countertop has a 22 mm extruded edge bevel while retaining its 65 mm slab thickness and top sink opening. Walls, floor planks, and blinds retain their original geometry.

**Bevel face contrast** under Base paint controls a separate base-value preservation pass (0–2, default 1). Zero disables that adjustment while retaining the actual chamfer geometry. `src/BevelValues.js` measures the diffuse irradiance at each tagged chamfer against its adjoining broad-face normal, using the scene's directional lights, their real shadow maps, and hemisphere sky/ground lighting. The signed difference is bounded to 28% at default strength: a chamfer may be lighter or darker, and a blocked source cannot supply its contrast. This is diffuse form shading on matte surfaces, independent of specular reflections. No untagged edge or flat face receives a value accent.

The adjustment multiplies the existing pigment color after screen-space pigment patches, keeping its hue and quiet brush texture. It happens **before AO, shadows, and highlights** and is never reclassified into the pigment palette. This preserves the narrow angled face without introducing a white outline or quantizing AO. `painter.bevelValues.measurement` exposes signed contrast / actual irradiance / reference irradiance / bevel coverage; `painter.bevelValues.target` is the resulting base. `painter.setOptions({ bevelContrast: 0 })` recovers the unadjusted base exactly. Existing raw base, pigment IDs/masks, physical AO, and four stroke layers remain independent of this setting.

`/tests/bevel-values.html` verifies that turning the source reverses a bevel's value difference, a shadow blocker removes that source's contribution, switching light off removes the adjustment, untagged faces stay unchanged, contrast survives pigment patches, and changing contrast leaves AO and all stroke buffers unchanged.

## Screen-space paint

The **Painterly** button compares the paint treatment with the original render. Open **Paint settings** to adjust base value steps (3–6, default 4) and brush size. Under **Lighting strokes**, choose a layer to change its opacity, brush size, edge spill, and stroke color. **Preview** shows the combined image, base paint, or one stroke layer alone. Highlights use a darker matte so their pale brushwork remains visible. Shadow layers have **Shadow block size** and **Stroke overlap** controls. Overlap defaults to 1 (layered brush impressions); 0 shows the hard block guide. Corners/contact has **AO brush texture** (0–4, default 3.3): 0 gives a smooth wash, 1 matches the previous brush treatment, and 2 doubles its texture contrast without changing the layer’s opacity setting. It also has **AO reach** in scene meters and **Shadow spread** in CSS pixels. Cast shadows have **Shadow edge width** (0–16 CSS pixels, default 8) and **Shadow edge paint** (0–1) to control the brushed boundary. Either set to 0 restores the original sharp edge.

The startup preset matches the saved Arc treatment: pigment width 8 and bristles 0.85; AO opacity 0.81, brush size 2.25, block size 80, spill 1.5, texture 3.3, reach 1.15 m, and spread 44 CSS pixels. Cast and tonal shadow layers remain enabled; the added highlight overlay starts off, retaining reflection strength 1.8 when enabled.

`src/PainterlyRenderer.js` keeps these stages separate:

1. A lit scene buffer and unlit color/silhouette buffer supply the base pigment pass. It groups colors into paint families and flattens illumination to a few value bands. Wood, plaster, chalk, and dark paint have different screen-aligned mark fields.
2. `src/LightingBuffers.js` measures view normals, depth, and directional-light shadow-map coverage. Three.js's GTAO shader estimates occlusion over a wider default 1.15 m radius; a depth/normal-aware Poisson pass denoises it. Two surface-aware spread passes create a broad shadow field (default 44 CSS pixels), rejecting unrelated normals and foreground/background planes. A continuous AO-only floor proxy prevents tiny plank gaps from producing sub-pixel noise. The visible floor geometry is retained for the actual scene and its sun shadows.
3. Four independent RGBA render targets hold **corner/contact**, **cast shadow**, **tonal shadow**, and **highlight** strokes. Simplified screen-space blocks supply representative shadow values on each receiving surface. They guide overlapping flat-brush impressions, rather than clipping paint at polygon borders. Shadow strokes default to 80 CSS pixels for AO, 56 for cast shadows, and 64 for tonal shading, with their long axes tangent to the local shading contours and a loaded, continuous paint body. Quiet interiors retain a consistent fallback direction. Brush texture stays at the uneven perimeter. Coverage is normalized across overlapping impressions so uniform shade remains a calm color mass; an underpainting fills gaps. The measured lighting shape carries most of the shading, with stroke samples articulating its transitions. Each layer is stored as unpremultiplied RGBA for the final compositor. The cast-shadow layer also repaints a narrow strip around the physical shadow boundary. It gathers lit/shaded pigment only from the same receiving plane and color, builds a local shadow gradient at fixed screen-space anchors, then lays short loaded-brush impressions tangent to the boundary. Anchors project onto nearby contour segments, so strokes turn around bends instead of repeating a fixed screen direction. Brush phase is local to each impression, which avoids noisy global texture rotation. Their side texture shapes the edge, and their overlapping coverage stays normalized. That edge paint sits over the dark strokes. This also covers the sharp shadow already present in the base, while leaving the base buffer and measurement masks untouched. Uniform shadow interiors skip this work.
4. A lighting compositor lays those buffers over the base paint. Disabling all stroke layers recovers the base exactly. The base retains the room's original quantized 3D lighting; added shading and highlight strokes are separate overlays.

`src/brushAtlas.js` generates 700 broad, low-contrast pigment shapes per color family and a separate 256×512 loaded-brush alpha stamp. There is no fine scratch coat; only a few edge hairs remain around the stamp. These impressions and their shadow guides use screen coordinates, never model UVs. The boundary treatment is overlapping textured paint, not a blur over the finished image. There is no time-varying noise. The app paints at 0.75 texels per CSS pixel, capped at 960 texels on the longest side, independent of Retina density. Beauty, albedo, pigment masks, bevel values, geometry and stroke targets share that coarse grid; brush coordinates, widths, and spacing remain in CSS pixels. Broad AO/spread and bounce integration remain at half CSS resolution capped at 960×640. After the separate layers are composited, four bilinear texture fetches perform positive cubic B-spline reconstruction for the display. This preserves the simplified shapes and softens their square texel steps without sharpening or ringing. IDs, normals and depth stay discrete. The original render skips the paint and AO passes entirely. Rendering still rests when the camera and settings are still.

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

Layer keys are `occlusion`, `castShadow`, `tonalShadow`, and `highlight`. Opacity is 0–1, brush size 0.4–3, spill 0–4 CSS pixels, and seed 0–10000. Cast-shadow `edgeWidth` is 0–16 CSS pixels and `edgeStrength` is 0–1. Highlight `strokeWidth` is 2–20 CSS pixels, `reflectionStrength` is 0–3, `matteStrength` is 0–1.5, and `bounceStrength` is 0–2. Shadow block size is 12–96 CSS pixels, and `strokeBlend` is 0–1 with 1 as the default. Intermediate values blend the guide with layered brush impressions in premultiplied color space. AO-only `textureStrength` is 0–4, default 3.3. It scales the existing stroke alpha and pigment deviations around the smooth AO wash, leaving its physical measurement and the base pigment untouched. AO reach is 0.1–2.5 scene meters and spread is 0–96 CSS pixels. Each layer stores its own settings. For occlusion, `getLayer().maskTexture` is the broadened coverage field in red (black = clear), and `sourceMaskTexture` retains the denoised physical visibility field (white = open). The geometry texture stores weighted cast-shadow coverage in alpha. Tonal shadows derive from the base lighting band. Highlight guide RGB stores material reflection, received bounce, and matte sunlight masks; alpha stores a radiance-contour direction. The painted RGBA target, its source masks, and material remain exposed for later targeted effects.

With the dev server running, open http://localhost:3900/tests/painterly.html for GPU checks of shader compilation, value-band counts, stable screen-space texture, distinct pigment patterns, and bounded highlight/shadow spill. The test page is not included in the production build.

http://localhost:3900/tests/lighting-layers.html checks corner/contact occlusion, real cast-shadow coverage, removal of an occluder, unique RGBA targets, parameter/buffer isolation, unchanged base pigment, mask-local compositing, and recovery of the base when every overlay is disabled.

http://localhost:3900/tests/shadow-blocks.html feeds a narrow line and a smooth gradient into the real GPU passes. It checks broad coverage, the simplified block guide, seeded stroke variation, softer transitions at the former polygon cuts, translucent edge coverage, quiet uniform shadow interiors, stability at rest, and isolation from other layers/base paint.

http://localhost:3900/tests/shadow-edges.html checks a hard shadow already baked into a synthetic pigment field: the cast layer softens that cut, leaves quiet interiors unchanged, stays stable, restores the previous result at zero edge strength, and keeps other layers/base paint isolated. A 90-degree shadow rotation must rotate the painted result too; a circular shadow must receive paint in every sector without changing its quiet interior. Material and receiving-plane seams remain protected.

## Window-driven highlight strokes

Choose **Highlights** under **Lighting strokes**. The isolated preview uses a dark matte. The highlight overlay starts disabled. Its saved settings are opacity 0.75, **Highlight stroke width** 8 CSS pixels, **Material reflections** 1.8, **Matte sunlight** 0.35, and **Reflected light** 0.6. Brush size adjusts stroke length. There is no edge-outline or unlit-accent mode.

`src/HighlightTransport.js` renders the original scene into two HDR buffers, using Three.js's actual material BRDFs, light positions/colors, roughness, metalness, and existing shadow maps. One buffer isolates direct specular radiance; the other isolates directly lit diffuse radiance, excluding ambient and emissive light. Materials are restored after this pass. Occluding the window therefore removes its light from these measurements.

`src/HighlightStrokes.js` uses that energy in three ways:

- Reflective surfaces get view-dependent specular paint. Their real roughness determines whether the reflection is concentrated or broad.
- Ordinary matte surfaces get wider, softer paint in directly illuminated regions. Their actual diffuse radiance supplies the mask and source color; a geometric edge alone cannot create a highlight.
- A conservative single diffuse bounce gathers nearby **visible, lit** donor surfaces within 1.25 scene meters. Both surfaces must face the connecting direction. Four depth-ray checks reject foreground obstructions, distance attenuates the transfer, and the receiver albedo absorbs/tints it. A shadowed receiver can get a soft reflected wash only if this sampled light path exists.

This bounce is a screen-space approximation: hidden/offscreen donors and secondary bounces are not traced. The material reflection and matte sunlight use the real 3D shadow maps. Painting is gated by the receiver's local measured energy, so brush stamps do not expand into unrelated shadows or past silhouettes. Overlapping loaded-brush marks modulate that energy, with a wider footprint for matte light. Tint stays below pure white and retains both material and light color.

Direct highlight coverage is evaluated from the reflection and diffuse buffers on the paint grid, rather than clipping strokes with the coarser bounce guide. The bounce field is reconstructed from four coarse neighbors, accepting only matching receiver normals, planes, and albedo. This keeps inexpensive broad transport from leaving enlarged square clipping cells or leaking across cabinet edges. Stroke direction still uses the coarse guide at fixed brush anchors. The soft presentation stage reconstructs the completed painting afterward; it does not increase lighting samples or change the classification of AO into pigment patches.

Highlights remain an independent RGBA overlay after base pigment patches and AO/shadows. They never enter pigment classification. `painter.highlightTransport.target.textures` exposes the HDR reflection/diffuse inputs; `painter.highlightGuide.textures` exposes masks and received bounce color. The mask texture is also available through `getLayer('highlight').maskTexture`.

```js
painter.setLayerOptions('highlight', {
  opacity: 0.75, strokeWidth: 8, reflectionStrength: 1.4,
  matteStrength: 0.35, bounceStrength: 0.6,
  tint: '#fff1d5', brushSize: 1.2,
});
```

`/tests/highlights.html` checks roughness-dependent sharp/broad reflections, broad matte brushwork without specular paint, no highlights on back-facing or ambient-only surfaces, real window occlusion, bounce from a lit donor disappearing when that donor absorbs the light or an intervening barrier blocks its path, stable paint, and separation from base/AO/shadow buffers. The ordinary painterly check requires highlights to remain inside receiving surfaces, rather than leaking through a spill parameter.

## Pigment patches and finite brush width

The base pigment is painted by `src/PigmentPatches.js` before any added lighting overlays: **base pigment → rounded pigment patches → bevel face values → AO / shadow / highlight layers → display**. **Paint color patches** toggles this stage; switch it off to recover the previous shading treatment exactly. **Patch brush width** is a diameter in CSS pixels (0–12, default 8), and **Contour bristles** controls the edge coat (0–1, default 0.85). The **Base paint only** preview shows the rounded base without AO or other overlays. Individual lighting previews still show their independent RGBA buffers.

1. A 32×32 screen thumbnail supplies a deterministic palette of 12–24 pigments (four times the base value-step setting). This small readback/clustering happens once, then the palette stays fixed as the camera moves. Changing value steps learns a new palette. No model UVs, material identities, or object boundaries define these patches.
2. The base pigment buffer, before added AO, shadow, and highlight strokes, is classified into a nearest-pigment ID texture every rendered frame. Disconnected regions with the same pigment share a batch. Masks pack four pigments per RGBA target.
3. A round screen-space brush erodes each mask to the positions where its center fits, then dilates those centers with the same disk. This morphological opening gives patch corners a real finite radius. Width zero recovers the sharp mask. A neighboring-pigment mode underpainting fills gaps without blurring RGB colors together.
4. Each pigment is painted in its own source-over pass, dark to light. Short loaded-brush impressions use local mask gradients to follow the patch perimeter; a restrained bristle ridge stays at that edge. The filled interiors share a quiet pigment field. Paint order affects the overlaps.

A narrow ribbon gets local feature protection: opposing across-ribbon samples and connected along-ribbon samples identify it in the pigment ID image. Its original coverage is retained where the full-size round brush would break the ribbon into surviving islands. Broad convex corners still use the round opening. Contour coats retain at least 92% of their existing coverage and add at most 22% outside it, so they cannot punch holes through a loaded pigment body or stamp opaque neighboring color over a thin strip.

The raw base, rounded base (`painter.patchedBase`), AO, cast-shadow, tonal-shadow, and highlight buffers remain separate. Lighting parameters cannot change the base palette, pigment IDs, or rounded masks. Lighting overlays are composited afterward without pigment reclassification, so AO coverage is not reduced to pigment bands. Pigment identities and rounded masks are also exposed for later targeted effects:

```js
painter.setPatchOptions({ enabled: true, width: 8, edgeTexture: 0.85 });
const batch = painter.getPigmentBatch(3);
// batch.color: display RGB Vector3; batch.maskTexture: rounded masks;
// batch.maskChannel: 0–3, identifying this pigment's channel.
const ids = painter.patches.ids.texture;
// Red byte stores the pigment index. A custom ordered palette is optional:
painter.patches.setPalette([[0.15, 0.22, 0.26], [0.65, 0.48, 0.28], [0.93, 0.91, 0.83]]);
```

Masks use display density (up to 2× DPR) with reusable four-channel work buffers. The morphological radius and contour brush remain measured in CSS pixels; membership interpolation uses the actual ID-texel spacing. Rendering still rests when neither the camera nor settings change. This is a screen-space approximation of painting with a finite brush, rather than a fluid-paint simulation.

`/tests/pigment-patches.html` checks real GPU pigment IDs, shared disconnected patches, rounded corners, preserved interiors, contour-local edge texture, ordered overlaps, and stable frames. The lighting-layer checks also verify that AO edits leave the rounded base and pigment masks unchanged, overlays compose directly over that base, and disabling patch painting restores the prior composite exactly.

## Window lighting and ceiling

`src/roomShell.js` builds the enclosed envelope, two framed, glazed window openings, and partly raised blinds above the sink. Clear panes do not cast opaque shadow-map shadows, so external sunlight passes through the openings. A warm sun and cooler skylight cast real shadows; a low hemisphere fill approximates bounced light without washing out the window-shaped patches.

The ceiling and the two foreground walls are visible from inside. Their backfaces are culled for the exterior cutaway views, while `shadowSide: DoubleSide` keeps them blocking light in every camera view. The ceiling is never removed from the shadow pass. Glass is omitted from the painterly pigment buffer so the material behind each clear pane remains visible.

Open http://localhost:3900/tests/window-lighting.html to verify that covering the window removes its sun patch, removing the ceiling's shadow admits overhead light, and clear glazing leaves the beam intact. It also checks that the ceiling is visible from inside and leaves the overhead cutaway visible.

`/tests/pigment-lines.html` checks continuity of 2–8 CSS-pixel ribbons with 6/12-pixel brushes, horizontal/vertical orientations, both pigment draw orders, and contour bristles on/off. It reproduces both erased thin lines and periodically chopped contour strokes.

`/tests/display-resolution.html` checks display-density targets at DPR 1/2, fixed-size AO/bounce integration, consistent CSS brush phase, and exact agreement between native lit/shadow pixels and the matte highlight gate across an angled cast shadow.
