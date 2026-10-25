# 000390-procedural-world
Procedural World · Project Manager UUID: 1BEA7A33-3EFA-4628-9D71-80E52F47C737

A small Three.js architectural study inspired by the supplied kitchen references. Everything in the room is built in code from simple geometry: cream shaker cabinets, a U-shaped counter, a double sink, wood planks, a pantry partition, and window blinds that cast real shadows.

## Run locally

Requires Node.js 20.19+ or 22.12+, and pnpm 10.

```sh
pnpm install
pnpm dev
```

Open http://localhost:3900. Drag to orbit, scroll or pinch to zoom, and use the Perspective, Top view, and Reset controls to frame the room.

```sh
pnpm build     # Static production files in dist/
pnpm preview   # Serve the production build locally
```

The scene is in `src/main.js`, the page styles are in `src/style.css`, and the minimal HTML interface is in `index.html`. There are no downloaded 3D models or texture assets. Google Fonts supplies the optional page typography; local serif and sans-serif fonts provide fallbacks. The renderer rests while the camera is still and respects reduced-motion preferences for camera transitions.
