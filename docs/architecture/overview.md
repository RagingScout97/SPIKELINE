# Spikeline — Architecture Overview

Browser FPS: Three.js 0.186 + TypeScript (strict) + Vite. Units are metres, Y up.
Yaw 0 looks toward −Z. Attackers spawn at −Z, defenders at +Z.

## Layers (dependency direction: top may import bottom, never the reverse)

| Layer | Folder | Rule |
|---|---|---|
| Data | `src/data/` | All tuning numbers (movement, weapons, teams, controls, game). No logic. |
| Pure logic | `src/physics/`, `src/player/Movement.ts`, `src/weapons/WeaponLogic.ts`, `src/weapons/ShootingSystem.ts`, `src/gameplay/`, `src/entities/Combatant.ts` | No three.js, no DOM. Unit-tested in Node (`tests/unit/`). |
| Presentation | `src/map/MapBuilder.ts`, `src/entities/CharacterModel.ts`, `CharacterView.ts`, `src/weapons/ViewModel.ts`, `WeaponModels.ts`, `src/effects/` | three.js only; reads logic state, never writes it. |
| UI | `src/ui/` | DOM overlay. Display-only; reacts to bus events + per-frame snapshot. |
| Orchestration | `src/core/Game.ts`, `src/main.ts` | Owns systems, frame order, state (menu / playing / paused). |

Cross-system communication goes through the typed `EventBus<GameEvents>` (`src/core/events.ts`).
These events are also the audio hooks for Stage 4.

## Key decisions
- **Custom AABB + ramp collision** (`CollisionWorld`) instead of a physics library. The map is blocky,
  so boxes are exact. It is deterministic and testable, and costs zero dependencies. Move-and-slide
  is per axis, with step-up (0.45 m), ramp snapping and stair snap-down.
  Collider masks: MOVE / BULLET / VISION. Smoke (Stage 3b) will add VISION-only volumes.
- **Hitscan via ray-vs-AABB**: world boxes + per-combatant head/body/legs boxes (scaled by crouch).
  Character models are built to match `HITBOXES` in `src/data/movement.ts`.
- **Combatant = logic, CharacterView = visuals.** The human player and bots share Combatant, Movement,
  WeaponInstance and ShootingSystem; only the "brain" differs (PlayerController vs BotController).
- **Viewmodel in its own scene** rendered after the world with depth cleared, so it never clips.
- **Maps are pure data** (`src/map/maps/*.ts`). The selectable 5v5 maps (Foundry, Tidewater) are listed in
  `src/map/maps/index.ts` (`MATCH_MAPS`); the choice is a persisted setting (`?map=<id>` overrides it for tests).
  Bots, spike, minimap and abilities read everything from the `MapDef` (sites, spawns, nav tags, ult orbs).
  Online 1v1 and training always use Crucible.
- **Instanced map rendering**: one InstancedMesh per block kind with per-instance colour, plus a
  world-space grid shader for readability.
- **Seeded RNG** (`src/utils/rng.ts`) for spread and AI, so test runs are deterministic.
- **Test hook** (`src/hook.ts`): `?manual=1` stops the loop. `window.game.step(n, draw)` advances fixed
  1/60 s ticks. Playwright drives this against the single-file build.

## Stage 2 extension points
- `src/ai/` — BotController (brain producing MoveIntent + trigger), BotNavigation (A* over `MapDef.nav`).
- `src/gameplay/` — RoundManager (state machine), TeamManager, SpikeSystem, EconomySystem.
- `src/abilities/` — Ability framework (see checklist Stage 3b).
- `TrainingRange` is the Stage-1 stand-in for bots and is kept as a practice mode.
