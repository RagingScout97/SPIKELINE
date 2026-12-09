# Spikeline — Master Checklist

Status keys: `[ ]` todo · `[~]` in progress / simplified · `[x]` done and verified in a run.
An item is `[x]` only when it was observed working in the game (or covered by a passing test).
Simplified-but-functional items are marked `[~]` with a note — never silently dropped.

---

## Stage 0 — Project setup
- [x] Studio template inspected; Web engine (Three.js + TS + Vite) chosen
- [x] Scaffold copied (`web-scaffold.sh --starter three`), deps pinned for Node 20
- [x] Game brief (`design/game-brief.md`)
- [x] Master checklist (this file)
- [x] Architecture doc (`docs/architecture/overview.md`)

## Stage 1 — Playable FPS foundation
### Core
- [x] Three.js renderer, scene, lights, shadows, fog, window resize
- [x] Game loop with delta time (clamped), fixed update order
- [x] Event bus for cross-system communication (no UI ↔ gameplay direct refs)
- [x] Data-driven config (`src/data/*.ts`): movement, weapons, map, teams
- [x] InputManager (keys by `event.code`, mouse buttons, pointer lock, mouse delta)
### Player
- [x] First-person camera (yaw/pitch, pitch clamp, eye height, crouch lerp)
- [x] WASD with acceleration / deceleration (ground + air control)
- [x] Gravity + jump (grounded check)
- [x] Walk (Shift) and crouch (Ctrl) speeds; crouch lowers eye & hitbox
- [x] Collision: capsule/AABB vs world boxes, step-up onto small ledges, slide along walls
- [x] Health, armor, damage, death, respawn (training-mode respawn; rounds replace it in Stage 2)
### Weapons
- [x] Weapon data: damage, fire rate, mag, reload, range, recoil, spread, headshot mult, move penalty, falloff
- [x] First-person viewmodel from primitives (body, barrel, mag, grip, sight)
- [x] Hitscan raycast vs world + character hitboxes (head / body / legs)
- [x] Spread (base + movement + airborne penalty), ADS reduces spread + zoom
- [x] Recoil (pattern climb + recovery), viewmodel kick
- [x] Reload (R + auto on empty), reserve ammo
- [x] Weapon slots 1 primary / 2 secondary / 3 knife (slot 4 spike is wired, filled in Stage 2)
- [x] Knife melee (short-range ray, front/back damage)
- [x] Bullet impact decals/sparks + tracers (pooled, no per-frame allocation)
### Characters
- [x] Blocky character model (torso, head, arms, legs, hands, feet, held gun)
- [x] Team colours (Attackers orange/red, Defenders blue/cyan)
- [x] Walk cycle with leg/arm IK, crouch, airborne and death-topple poses
- [x] Hitbox groups (head/body/legs) used by raycasts
- [x] Training range: static, strafing and armed "sentry" dummies that respawn (sentries exercise player damage)
### Map
- [x] Original tactical map: A site, B site, Mid, connectors, attacker & defender spawns
- [x] Multiple entrances per site; long sightlines + close corners
- [x] Elevation: ramps, stairs, a raised platform
- [x] Crates, barriers, doorways, windows; per-zone colours
- [x] Site markers (A / B plant zones as floor decals + labels)
- [x] Collision on all solid geometry; map boundary
### HUD (Stage 1 scope)
- [x] Crosshair (dynamic spread), health, armor, ammo, reload indicator
- [x] Hit marker (headshot variant), damage indicator, kill notification
- [x] Main menu with Play, Controls, Settings (sensitivity, FOV, volume*, FPS) + pause menu  
      *volume is stored but there is no audio until Stage 4
### Verification
- [x] `npm run typecheck` clean
- [x] Unit tests: 30 passing (movement/collision 10, weapons/damage/shooting 11, map validation 9)
- [x] Playwright: 5 passing (boot, movement, kill+reload, sentry damage, weapon switch/ADS/scope); screenshots in `production/qa/evidence/`

## Stage 2 — Tactical gameplay
- [x] Teams 5v5 (human + 4 bot allies vs 5 bots), TeamManager
- [x] Navigation graph (waypoints + A*) authored with the map
- [x] Bot: patrol / move to site / follow / engage / take cover / reload / retreat
- [x] Bot aim: reaction time, aim error, line-of-sight checks, vision cone
- [x] Bot attackers pick a site, carry, plant; bot defenders hold sites, rotate, defuse
- [x] RoundManager state machine: Buy → Live → Planted → RoundEnd → (Half) → MatchEnd
- [x] Timers: buy, round, plant, detonation, defuse
- [x] Spike: carry (attackers only), drop on death, pick up, plant in site (hold key, interrupt on move), world object + beeping, defuse (hold key)
- [x] Plant/defuse progress bars; spike status on HUD
- [x] Win conditions incl. "attackers dead after plant → defenders must still defuse"
- [x] Round announcements; team score
- [x] Slot 4 = spike; interaction key (F / hold)
### Verification
- [x] `npm run typecheck` clean
- [x] Unit tests: 48 passing (adds rounds/spike 6, nav 6, headless 5v5 bot simulation 5, physics regression 1)
- [x] Playwright: 7 passing (adds bot round played to a result, player plants at A); screenshots `stage2-*.png`
- [x] Fixed: blocked moves could resolve behind the pre-move position (teleport through walls); bot/director bus listeners leaked across rounds
- Known AI limits (Stage 4 polish): opening is usually a long mid duel; no crouch/jump-peeks; HOLD is static; no bot-vs-bot collision (steering only)

## Stage 3 — Competitive systems
- [x] Economy: starting credits 800, kill +200, win +3000, loss 1900/2400/2900 streak, plant +300 (attackers), cap 9000 — `src/data/economy.ts`, `src/gameplay/Economy.ts`
- [x] Buy menu (B, buy phase): categories, prices, stats, credits, owned/bought/can't-afford states; light/heavy armor; right-click sells back this round's purchases; virtual cursor keeps pointer lock
- [x] Weapons: Rifle, SMG, Sniper, Shotgun, Pistol, Knife — distinct behaviour (Stage 1) + prices
- [x] Survivors keep weapons + remaining armour; the dead restart with Sidearm + knife; halves start fresh (pistol rounds)
- [x] Bots buy based on economy: squad-wide eco / force / full buy, designated sniper per squad — `src/ai/BotBuyer.ts`
- [x] Scoreboard (Tab): K/D/A, damage, weapon, armour, credits (own squad), dead state (agent column arrives with Stage 3b)
- [x] Side switch at half; match end (first to 7) + results screen (Stage 2)
- [x] Kill feed; ally name tags; minimap with allies, spike carrier, spike, line-of-sight-spotted enemies
- [x] Round-end banner shows the credits earned
### Verification
- [x] Unit: economy 16 + match-economy integration 5 (income, carry-over, death reset, bot buying, half reset); total 73
- [x] Playwright: stage3 buy flow (click buy, right-click sell, closes when live) + screenshots `stage3-*.png`; total 9

## Stage 3b — Agents & abilities
### Framework
- [x] AgentDef / AbilityDef data (`src/data/agents/*.ts`), behaviour registry (`src/abilities/registry.ts`), AbilitySystem (charges, recharge, ult, entities, projectiles, areas, walls, vision), StatusEffects
- [x] Keys Z / Q / E / X (`ability1/ability2/signature/ultimate` in data/controls.ts; C is crouch)
- [x] Charges, purchasable charges in the buy menu (with sell-back), signature refill + recharge, ultimate points
- [x] Ult points: kills, deaths, plant, defuse, 2 ult orbs in mid
- [x] Status effects: blind, nearsight, slow, haste, concuss, reveal, damage reduction, fire-rate, velocity override (dash/pull/knockback)
- [x] Smoke blocks bot vision (AbilitySystem.canSee) and player view (rendered spheres)
- [x] Audio hooks: `ability` bus event with phases cast/deny/bounce/impact/activate/trigger/hit/expire/destroyed/ultReady/orb
- [x] Ability HUD: 4 slots, key, name, charges, recharge bar, ult pips; blind/nearsight overlays, concuss view sway, revealed enemies highlighted + on minimap
- [x] Agent select screen: 8 agents (2 per role), abilities, lock-in; per-agent colours; agent column on scoreboard
- [x] Solid ability colliders eject overlapping players (no trapping)
### Priority 4
- [x] Smoke Orb (Mist Z) · Flash Burst (Phantom Z) · Scanner Pulse (Echo Q) · Dash (Phantom Q)
### Remaining 28
- [x] Phantom: Combat Stim, Overdrive
- [x] Vortex: Shockwave, Gravity Pull, Phase Step, Cataclysm
- [x] Echo: Recon Drone, Tracking Dart, Surveillance Grid
- [x] Rift: Breach Wave, Seeker, Concussive Charge, Earthbreaker
- [x] Mist: Smoke Wall, Toxic Zone, Blackout
- [x] Tempest: Flame Zone, Ice Wall (destructible), Slow Field, Storm Field
- [x] Aegis: Barrier Wall, Healing Pulse, Defensive Sensor, Fortress
- [x] Trapper: Tripwire, Proximity Mine, Recon Camera, Lockdown Trap
### Bot ability usage
- [x] Per-ability `botUse` policies (smoke/scan/flash before entries, traps & sensors on defence, heals when hurt, ults on executes/retakes); bots buy charges with spare credits; revealed enemies reported to bot directors
### Verification
- [x] Unit: 61 ability tests (priority 13, phantom/vortex/rift 13, echo/mist/tempest 14, aegis/trapper 19, match-level 2 — all kinds registered, bots cast ≥4 kinds over 3 rounds, entities/colliders cleaned each round); total 134
- [x] Playwright: agent select → Mist → smoke + HUD + blind overlay; ability gallery screenshots `stage3b-*.png`; total 11
### Known follow-ups (Stage 4)
- Fractional damage accumulator (DoT kinds currently tick every 0.25 s), `world.moveBox`, pitched beam shapes, `BotSituation` enemy count / spike-dropped flag

## Stage 4 — Polish
- [x] HUD polish, minimap: one shared panel style, combined health/armor, score bar whose alive pips follow your side, low-HP vignette, low/empty ammo states. Minimap is drawn from map data (works on every map), attack direction up, player arrow with view cone, A/B badges, spike icon, scale bar. `hud.spec.ts` + `stage4-hud-*.png`
- [x] Procedural sound effects (WebAudio): shots, footsteps, reload, spike beeps, abilities — `src/audio/` (Synth + GameAudio), distance falloff / stereo pan / far-muffle, unlocked on first click or key, volume slider wired; unit 18 (`tests/unit/audio/`), Playwright `audio.spec.ts` measures a non-silent output and silence at volume 0
- [x] Viewmodel animations: bob, sway, reload, equip (in `ViewModel.update` since Stage 1; seen in stage1 weapon-switch/reload runs)
- [x] Hit feedback: characters flash white (gold on headshot) for 0.12 s when damaged (`CharacterModel.flashHit`); death topple since Stage 1
- [x] Lighting pass: ACES filmic tone mapping (floors no longer clip to white), lower warmer sun for raking light + stronger lit/shade contrast, sky fill tuned so shaded walls stay readable; values in `src/data/lighting.ts`. Before/after: `stage4-light-*-before.png` vs `stage4-light-*.png`
- [x] Settings: sensitivity, FOV, volume, keybinds, graphics quality — Key bindings screen (click → press key, Esc cancels, conflicts swap, reset to defaults; saved as overrides; HUD prompts/ability keys/controls screen follow the bindings; touch devices keep defaults). Graphics Low/Medium/High = pixel-ratio cap 1/1.5/2 + shadows off/2048/4096, applied live (`data/graphics.ts`)
- [x] Performance pass: characters merged into one mesh per rigid part (vertex colours, ~48 → ~14 meshes each) and third-person weapons merged per material (cached per kind): character meshes 472 → 157. Full 5v5 frame incl. shadow pass: 539 → 174–251 draw calls, ≤17k triangles; simulation step 0.07 ms (live round, 9 alive). Budget (400 draws / 300k tris / 4 ms sim) enforced by `perf.spec.ts`, numbers in `production/qa/evidence/stage4-perf.json`
### Verification (Stage 4 polish, 2026-12-06)
- [x] Unit: key binding logic 10 (`tests/unit/ui/controls.test.ts`); total 188
- [x] Playwright: `polish.spec.ts` — rebind jump→V and reload↔F swap persist into play (V jumps, Space doesn't), reset restores defaults; graphics Low/Medium change shadow + pixel ratio live; a shot dummy flashes then clears. Screenshots `stage4-*.png`; total 21
- [x] Playwright `perf.spec.ts`: 5v5 budget at 4 Foundry viewpoints + lighting screenshots; total 22

## Stage 4b — Content & AI (2026-12-06)
- [x] Second 5v5 map **Tidewater** (harbour, 120×112 m, 91 nav nodes, 2 ult orbs) + map picker on the main menu (saved; `?map=` override). Map validation runs on every 5v5 map. `map2.spec.ts`, `map2-*.png`, perf budget covers both maps
- [x] Smarter bots: attacker plans (default with lurker / rush / split), defenders anchor each site plus a mid rotator; crouch/jump/strafe peeks (`BOTS.peek`); holders shift between hold points and react to sounds/reveals; bot-vs-bot separation; `BotSituation.enemiesAlive` / `spikeDropped` (fetch a dropped spike, save when outnumbered, 2-man advantage executes)
- [x] `world.moveBox` (+ `ejectBodies`, `sys.moveCollider`, used by Recon Drone and Seeker); beam abilities follow aim pitch (`beamHits`; Breach Wave, Earthbreaker, Tracking Dart, Shockwave visual)
### Verification
- [x] typecheck clean; unit 224 passing; Playwright 30 passing (merged main)
### Known follow-ups
- Training always uses Crucible (the map picker only affects 5v5); the human player still walks through bots; a camera seeing all 10 characters is close to the 400-draw-call budget; `audio.spec.ts` is timing-sensitive under heavy machine load

## Stage 5 — Modes, online, menu (2026-12-06)
- [x] Team Deathmatch + Free for All vs bots (`DeathmatchController`, `data/deathmatch.ts`): 3 s respawn at the safest spawn, 2 s spawn protection, kill/time limits, Tab scoreboard, results screen; FFA hostility via `isHostile`
- [x] Small maps **Lantern Yard** (48×48) and **Coral Point** (56×44), auto nav graph (`map/navgen.ts`), `SMALL_MAPS` / `mapsForMode`
- [x] Online (PeerJS, host-authoritative): rooms with codes (≤10, team select, ready), Quick Match (public slots, ~20 s search, 2nd human on the other team, bots fill), snapshots 20 Hz + reliable events, host hit validation, a bot takes over a player who drops; spike, TDM and FFA (`NetSession`, `SpikeNetAdapter`, `DmNetAdapter`)
- [x] New menu: Play → mode → map → Vs Bots / Quick Match / Host / Join → team → agent; keyboard, mouse and touch; `LobbyView`
- [x] Scroll wheel cycles weapons (setting: normal / inverted / off)
### Verification
- [x] typecheck clean; unit 297 (+4 skipped); Playwright 44 (incl. loopback two-browser online rooms + online TDM)
### Known follow-ups
- Real-internet PeerJS path is untested in CI; abilities simulated per machine online (bot ability walls show for everyone); no host migration; host trusts client movement apart from a speed check; offline `MatchConfig.team` not used yet; training always uses Crucible

## Stage 6 — Feel, fairness & art (plan, 2026-12-09)
One checkpoint at a time; each ends verified (tests + screenshots) and pushed.
- [x] **CP1 Fair bots** — deathmatch bots no longer get enemy positions they did not see or hear (the director's nearest-enemy fallback is gone; no intel → roam nav nodes; FFA intel was already per bot). Bot difficulty Easy / Normal (default) / Hard in Settings (`BOT_SKILL` in `data/bots.ts`: reaction, re-peek reaction, aim error + tightening, head chance, turn speed, hearing; Hard = old tuning; `?botskill=` override). Spawn protection 2 → 3 s, also at match start; spawn-protected players are invisible to bots (`BotContext.ignore`); spawns an enemy can see (≤ 60 m) are a last resort. Evidence `stage6-cp1-bots.md` (idle-human FFA: deaths < 3 s after spawn 58 → 0), `stage6-cp1-settings.png`. Bots that get stuck on an ability wall (e.g. Barrier Wall) now re-plan around it for 12 s (`BotNavigation.findPath(…, avoidDynamic)`). Unit `fairness.test.ts` (9, each watched failing on the old code); 5v5 tactics sims pinned to Hard; `online.spec.ts` updated for the Custom Game / Join with code menu. typecheck clean, unit 307, Playwright 46
- [x] **CP2 Movement & smoothness** — movement audit on all 5 maps (`tests/unit/physics/movement-audit.test.ts`: real player body runs every ramp up/down, into every ramp side, jumps at every box). Found and fixed: 14 ramp sides you could walk into (ramps were only a surface) → ramp wedges are solid except the slope (`CollisionWorld.rampSurfaceMax/rampBlocking`); 74 waist-high crates (1.0–1.2 m) not jumpable (apex 0.9 m, no climb) → airborne ledge climb `MOVEMENT.ledgeClimb` 0.55 m (reach ~1.45 m; 2.2 m full cover still not climbable, asserted). Physics sub-steps (`maxSubStep` 1/60) so slow frames cannot tunnel through thin walls; camera eases up after step-ups / climbs instead of popping (`stepSmoothRate`). The sim already runs once per rendered frame and the camera is set after it, so no extra interpolation is needed. Bots get the same climb. Evidence `stage6-cp2-on-crate.png`, `stage6-cp2-ramp-side.png` (`movement.spec.ts`). Audit watched failing 8× on the old physics. typecheck clean, unit 327, Playwright 48
- [x] **CP3 Combat feedback** — all tuning in `data/feedback.ts`. Tracers: a 4.5 m streak (solid core + glow) travels muzzle → impact at 240 m/s plus a fading full-path trail line (was a 2.4 cm line for 60 ms); other players' / bots' tracers start at their gun, not their eyes, with a third-person muzzle flash per shot. Bullet holes (pooled decals, 10 s, cleared each round) and bigger spark / dust / blood bursts. Hit marker 34 px, thicker, pops in (white body, gold head, red kill) with the existing distinct headshot sound; floating damage numbers (setting, on by default). Being hit: big curved direction arc per attacker (heavier for ≥ 40 dmg), red flash scaled by damage, view flinch, armor-break cue (blue flash + "ARMOR BROKEN" + sound). Unit `tests/unit/effects/effects.test.ts` (4); Playwright `feedback.spec.ts` (3) + evidence `stage6-cp3-*.png`. typecheck clean, unit 331, Playwright 51
- [x] **CP4 Audio** — footsteps quieter (footstep range gain 0.8→0.42, own running steps ×0.45, own walking ×0.1); HRTF PannerNode per world sound (left/right + front/back + height) with a partial stereo balance on top so left/right is unmistakable; sounds behind are duller/quieter (rearMuffle/rearGainCut); wall occlusion via `world.lineClear` → extra muffle + gain cut; per-type distance ranges in `src/data/audio.ts`; Effects / Footsteps / Interface volume sliders (saved). Offline render test (`tests/integration/spatial-audio.spec.ts`): near ear ~2.5× louder, behind ~33% duller, walled quieter+duller. Unit tests `tests/unit/audio/spatial3d.test.ts` (8/9 failed on old code). Evidence: `production/qa/evidence/stage6-cp4-audio.md`, `stage6-cp4-audio-settings.png`. User ear-check pending.
- [x] **CP5 Map format + editor**: JSON map format (`src/editor/mapFile.ts`: parse/sanitise, compile with auto nav, validate) and an in-browser editor (`src/editor/Editor.ts`; Main menu → Map Editor or `?editor`). Place, move, resize, rotate, duplicate and delete crates, walls, platforms, ramps, stairs, spawns, sites and orbs on a grid. Undo/redo, validation with 3D markers, walk test, play vs bots, save/open/copy built-ins, import/export JSON. Saved maps are listed for TDM/FFA (offline). navgen now links via a spatial hash, so large maps are fast. Tests: `tests/unit/editor/*` (21) and `tests/integration/editor.spec.ts` (3). Evidence: `production/qa/evidence/stage6-cp5-editor.md` + pngs. Spike-mode custom maps are deferred to CP7 (bot tactic tags).
- [x] **CP6 Textures & materials**: seven procedural tiling materials (concrete, metal, wood, tiles, sand, painted, brick) with world-space mapping, bump relief and anti-tiling variation (`src/map/surfaces.ts`, `src/data/surfaces.ts`). Material per block/ramp plus a per-map surface theme, so every built-in map has its own look. Gradient sky dome with sun glow. Editor material pickers and a textured view; map format `mat`/`surfaces`. Tests: `tests/unit/map/surfaces.test.ts` (22), `tests/integration/surfaces.spec.ts` (5). Perf: +1 call / +960 tris. Evidence: `production/qa/evidence/stage6-cp6-surfaces.md` + pngs.
- [x] **CP7 Map rebuild**: the validator now measures climbs from adjacent reachable surfaces; navgen links block stairs. All five maps validate with 0 errors and 0 warnings after fixing four 1.6 m unjumpable crates (now 1.3 m) on Foundry and Tidewater. Each map passes an in-editor validate + walk test (e2e). Editor maps with sites A/B + 5 spawns per team are playable in 5v5 Spike, with auto entrance (choke) tags; bots play full rounds on one (headless sim). Evidence: `production/qa/evidence/stage6-cp7-maps.md`, `stage6-cp7-walk-*.png`. The maps stay as TS sources (the hand-tuned bot nav on Foundry/Tidewater is kept); any of them can be opened as an editable copy.
- [x] **CP8 Gun models**: detailed procedural models (chamfered parts, Phong finishes, rails, vents, ports, scope rings) with moving mag/bolt/slide/pump/shell parts; first-person magazine and shell reloads, slide/bolt blowback, pump and sniper bolt cycles, equip flourishes; muzzle markers at the barrel tip; third-person tracers start at the model's real muzzle. Every weapon is reviewed in hip/ADS/reload screenshots plus a third-person screenshot. glTF was not used (no asset pipeline; the single-file build stays self-contained). Evidence: `production/qa/evidence/stage6-cp8-guns.md`.
- [x] **CP9 Player models**: hitboxes are posed (they turn with facing and are fitted standing and crouched, with an arms box) and ray-tested against the mesh. Crouched head recall went from 0.74 to 0.99 and zone agreement from 0.79 to 0.93 or better. Bullets and beams share them. 8 distinct agent kits (headgear, back, shoulders, signature glow) stay inside the same hitboxes. Strafe and backpedal leg animation; the head and gun stay on aim. Two bot bugs found by the sims are fixed: the ability-wall pocket and jitter beating the stuck detector. glTF was not used (procedural rig, no asset pipeline). Evidence: `production/qa/evidence/stage6-cp9-characters.md`, `stage6-cp9-agents-*.png`; the perf e2e passes.
- [x] **CP10 Online polish**: host shot validation uses the CP9 posed hitboxes and checks the claimed zone (no free headshots). New host movement validation: speed budget, noclip and climb; two loopholes found by tests were fixed. Agents sync in snapshots (NET_VERSION 3), so remote players wear their kits. A real-internet test through the PeerJS broker passed (opt-in `INTERNET=1`). Cross-network NAT is still to be checked by hand on two devices. Evidence: `production/qa/evidence/stage6-cp10-online.md`.
