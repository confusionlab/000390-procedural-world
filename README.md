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

The **Painterly** button compares the paint treatment with the original render. Open **Paint settings** to adjust value steps (3–6, default 4), brush size, and stroke spill (0–4 CSS pixels, default 1.8).

`src/PainterlyRenderer.js` renders the lit scene and an unlit color/silhouette buffer, then applies two full-screen passes from `src/paintShaders.js`:

1. The pigment pass groups colors into paint families and flattens illumination to a few value bands. Each pigment/band uses the same screen-aligned brush field; wood, plaster, chalk, and dark paint have different mark directions and seeds.
2. The stroke pass lays cool shadows and warm highlights over that base. It expands their masks slightly with rough, offset samples, letting the strokes cross tonal edges and silhouettes.

`src/brushAtlas.js` generates the overlapping brush marks once with a fixed seed. Its four-channel atlas is sampled in screen coordinates, never on model UVs. There is no time-varying noise: the paint stays still at rest while the scene moves beneath it during orbit. The offscreen buffers are capped at 1.5× CSS resolution, and the original render skips the paint passes entirely.

With the dev server running, open http://localhost:3900/tests/painterly.html for GPU checks of shader compilation, value-band counts, stable screen-space texture, distinct pigment patterns, and bounded highlight/shadow spill. The test page is not included in the production build.

## Window lighting and ceiling

`src/roomShell.js` builds the enclosed envelope, two framed, glazed window openings, and partly raised blinds above the sink. Clear panes do not cast opaque shadow-map shadows, so external sunlight passes through the openings. A warm sun and cooler skylight cast real shadows; a low hemisphere fill approximates bounced light without washing out the window-shaped patches.

The ceiling and the two foreground walls are visible from inside. Their backfaces are culled for the exterior cutaway views, while `shadowSide: DoubleSide` keeps them blocking light in every camera view. The ceiling is never removed from the shadow pass. Glass is omitted from the painterly pigment buffer so the material behind each clear pane remains visible.

Open http://localhost:3900/tests/window-lighting.html to verify that covering the window removes its sun patch, removing the ceiling's shadow admits overhead light, and clear glazing leaves the beam intact. It also checks that the ceiling is visible from inside and leaves the overhead cutaway visible.
