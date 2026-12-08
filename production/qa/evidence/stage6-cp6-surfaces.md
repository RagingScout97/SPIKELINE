# Stage 6 CP6: Textures & materials

- There are seven procedural, seamlessly tiling surface materials: concrete, metal, wood, tiles, sand, painted and brick (`src/map/surfaces.ts`, tuning in `src/data/surfaces.ts`). They are drawn on a canvas once per page, so there are no image files and nothing to license.
- Textures are sampled in world space, so scaled instanced boxes never stretch them. They modulate brightness only, so each map keeps its palette, and they get:
  - bump relief from brightness
  - large-scale variation that hides tiling
  - foot-of-wall darkening
- Material choice, from highest priority: the block's or ramp's `mat`, then the map's `surfaces` theme for that kind, then the per-kind default. Every built-in map has its own theme:
  - Foundry: concrete with metal cover
  - Tidewater: concrete, painted walls, metal containers
  - Lantern Yard: tiles and brick
  - Coralpoint: tiles and painted walls
  - Crucible: concrete and painted walls
- Sky: a camera-centred gradient dome (horizon blends to the fog colour, darker zenith, soft sun glow and disc).
- Editor: material picker per block/ramp, map surface theme pickers, and a textured editor view. The map file has a `mat` per piece and `surfaces` for the map (validated on import).
- Decals: bullet holes (CP3) and site decals.

## Checks
- `tests/unit/map/surfaces.test.ts` (22):
  - each texture is in range, not flat (std > 0.02), deterministic, and tiles seamlessly
  - no built-in map has an untextured surface except glass
  - themes differ
  - override order
  - file round-trip
- The test caught "painted" being nearly flat (std 0.011). It now has roller streaks and panel joints.
- `tests/integration/surfaces.spec.ts` (5 maps): sky present, textured instanced groups, no plain groups except glass, no console errors.
- Perf (`map2-perf.json`): +1 draw call and +960 triangles (sky), against a budget of 400 calls and 300k triangles. Highest is about 253 calls and 24k triangles.

## Evidence
`stage6-cp6-{foundry,tidewater,lanternyard,coralpoint,crucible}.png`, `stage6-cp5-copy.png` (editor, textured).
