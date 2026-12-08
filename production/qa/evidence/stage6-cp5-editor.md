# Stage 6 CP5: Map format + in-browser editor

Open it from **Main menu → Map Editor**, or with `?editor`.

## What a player can do (all covered by `tests/integration/editor.spec.ts`)
- Place pieces with the mouse on a snapping grid (0.25/0.5/1/2 m): crates, walls, platforms, ramps, stairs, FFA spawns, team spawns, orbs, and sites A and B. Pieces rest on the surface you click.
- Select, drag to move, nudge with the arrows, Q/E down/up, R to rotate (ramps turn their uphill direction too), Ctrl+D to duplicate, Del to delete, undo/redo. Edit exact numbers, colour and kind in the side panel. Set map size, floor/wall/sky/fog colours.
- **Validate**: errors are spawns inside solids, spawns with no floor, spawns cut off from the nav graph, too few FFA spawns, and ramps too steep. Warnings are awkward heights (above the 1.45 m jump reach but below 1.9 m cover), unreachable orbs or sites, pieces outside the bounds, and a lone site. Click an issue to fly the camera there; red and amber markers show in 3D.
- **Walk test**: training rules on the map, no dummies. Pause → **Back to editor**.
- **Play vs bots**: saves, then starts Free for All on the map; quitting returns to the editor.
- **Save** (localStorage), **Open** (your maps, or a copy of any built-in map), **Import/Export** JSON (`format: "spikeline-map", version: 1`). Imports are fully sanitised.
- Saved maps appear under Team Deathmatch and Free for All in the menu (offline only: online guests would not have the map).

## Found during the test
The validator caught two of my own test-map mistakes:
- A ramp facing away from its platform.
- A ramp whose low end landed on a crate.

Both made the platform spawn "cut off".

## Evidence
- `stage6-cp5-editor.png`: editor UI and a valid map.
- `stage6-cp5-validation.png`: a spawn under a crate flagged.
- `stage6-cp5-walk-test.png`, `stage6-cp5-walk-platform.png`: walk test, up the ramp onto the 2.5 m platform.
- `stage6-cp5-bots.png`: FFA vs bots on the custom map.
- `stage6-cp5-menu.png`: the custom map in the FFA list, offline play types only.
- `stage6-cp5-copy.png`: Coralpoint opened as an editable copy.

## Limits (for CP7)
- Custom maps are listed for TDM/FFA only. 5v5 Spike on an editor map needs the bot-tactics tags (choke and so on), which CP7 adds.
- Stairs collide as a smooth ramp, drawn as steps.
