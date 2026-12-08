# Stage 6 CP7: Map rebuild to the CP2 rules

## Validator upgrades (catch real problems, no false alarms)
- Height is measured from the highest surface you can stand on next to a block (a stair step, a platform you can jump onto, or one bots can reach). Stairs and terraces no longer flag; lone crates still do.
- "Full cover" is now the 1.8 m standing height (a 1.8 m box hides a standing player).
- Boundary walls are exempt from the bounds check. A site counts as reachable if any walkable node is inside it.
- navgen now links block stairs: nodes on different levels connect when the floor between them rises in walkable steps (≤ 0.45 m each, with headroom). Bots and validation now understand stair-built terraces, such as Tidewater's plaza, where the ultimate orb sits.

## Map fixes found by the validator
Four crates were 1.6 m tall: too high to jump on (reach 1.45 m) and too low to hide behind. They are now 1.3 m, which is jumpable and hides a crouching player:
- Foundry B (-25.5, 33)
- Foundry A (32, 21)
- Tidewater B (-47, 1)
- Tidewater A (35, 19)

Every built-in map (Crucible, Foundry, Tidewater, Lantern Yard, Coralpoint) now validates with **0 errors and 0 warnings**: `tests/unit/editor/mapFile.test.ts`. Before the fix, Foundry and Tidewater failed this test.

## Walk test
Each built-in map is opened as an editor copy, validated in the UI (0/0), walk-tested (run, strafe, jump) and returned to the editor: `tests/integration/editor.spec.ts`. Screenshots: `stage6-cp7-walk-*.png`.

## 5v5 Spike on editor maps
- Sites A and B plus 5 spawns per team list the map for Spike. Site entrances are tagged automatically: the main route's entry point, plus a flank entry when another route exists. Bot tactics need these "choke" tags.
- `tests/unit/editor/spikeMap.test.ts` builds a map only with editor operations and runs headless 5v5 rounds on it (kills, a result, nobody stuck or out of the map, AI < 2 ms/frame).
- The Foundry simulation is unchanged (shared harness `tests/unit/ai/simHarness.ts`).
