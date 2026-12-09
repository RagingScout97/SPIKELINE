# Stage 6 CP9: Player models and hitboxes

## Hitboxes now match the mesh (`src/entities/hitboxes.ts`, `HITBOXES` in `src/data/movement.ts`)

### The problem
The old hitboxes were three axis-aligned squares, a fixed footprint stretched vertically when crouching. A ray-cast comparison against the model found:
- **Crouched:** only 65–74% of shots on the head registered as head, and only 79% of hits landed in the right zone.
- **Standing:** shoulders and the arms holding the gun fell outside the body box (body recall about 80%).

### The new hitboxes
- They turn with the character's facing.
- They are fitted separately to the standing and crouched mesh and blended by crouch amount. The crouched head sits lower and further forward, as the model does.
- An arms box in front of the chest counts as body. Its reach depends on how the weapon is held: 0.45 m two-handed, 0.1 m for pistol and knife.
- Bullets (`rayCombatant`) and ability beams (`beamHits`) use the same shapes, so every damage source agrees.

### Result
`tests/unit/entities/hitboxes.test.ts` casts about 12,000 rays per pose at the model and the boxes. It covers rifle, pistol and knife; standing and crouched; facing 0°, 45° and 90°.

| Crouched, rifle | Recall | Zone agreement | Head recall |
|---|---|---|---|
| Old boxes | 0.75 | 0.79 | 0.74 |
| New boxes | ≥ 0.94 | ≥ 0.93 | ≥ 0.99 |

Precision (how much of a box is actually body) is at least 0.75 head-on and at least 0.65 at 45°, where box corners stick out.

The old boxes fail these thresholds, so the test was seen failing before the fix.

## Distinct agents (`src/data/characterKits.ts`, `CharacterModel.setKit`)
Each of the 8 agents has its own headgear, back gear and shoulders, with glowing details in the agent's signature colour:

| Agent | Headgear | Back gear |
|---|---|---|
| Phantom | hood and face wrap | cape |
| Vortex | glowing dome | orb |
| Echo | comms headset with antenna | radio mast |
| Rift | swept horns | pack |
| Mist | respirator | twin tanks |
| Tempest | fin crest | glowing coil |
| Aegis | heavy helmet and ear plates | shield plate |
| Trapper | cap and goggles | wire spools |

- Team colour stays dominant, so teams still read at a glance.
- All gear stays inside the shared hitboxes. Every kit is ray-tested, so no agent is a bigger or smaller target.
- Gear merges into at most 4 extra meshes per character (unit test; no leaks when swapping kits). The perf budget e2e passes on Foundry and Tidewater.
- Screenshots: `stage6-cp9-agents-front-1.png`, `-front-2.png`, `-back-1.png` and `-back-2.png` (`tests/integration/characters.spec.ts`).
- Limitation: from the front, the arms holding the rifle cover the chest sigil. The agents differ mostly in head and back silhouette.

## Animation
- **Strafe:** the pelvis and legs turn up to 1.1 rad toward the movement while the head and gun stay on the aim (unit test).
- **Backpedal:** the stride runs in reverse (unit test).
- Fixed: the head and gun used to swing with the walking hips' sway. They now counter only the weapon-hold twist.
- Run, crouch, jump and death poses are unchanged (procedural IK rig).
- glTF was not used: there is no asset pipeline, and the procedural rig is what the tests measure against.

## Bot fixes found along the way
The changed hitboxes altered the deterministic headless matches. Two existing bot bugs surfaced, and both are fixed:
1. **Barrier pocket:** a barrier dropped next to a bot put its nearest nav node inside the wall's clearance margin. Every way out then looked blocked, so the bot was judged walled in and kept walking into the wall for the barrier's whole 25 s. Links that start in the margin and lead away from the wall are now checked against the wall itself (`BotNavigation.linkBlockedByDynamic`). Regression test in `tests/unit/ai/fairness.test.ts` uses the exact barrier from the failing match; it was seen failing before the fix.
2. **Jitter fooled the stuck detector:** jumping and sidestepping against an ice wall moved the bot more than 0.45 m per window, so it never escalated to routing around the wall. Progress is now measured toward the current waypoint (`BotController.handleStuck`). The deterministic Coralpoint TDM headless match failed with the old detector and passes now.
