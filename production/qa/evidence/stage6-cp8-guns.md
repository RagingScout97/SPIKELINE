# Stage 6 CP8: Gun models

## Models (`src/weapons/WeaponModels.ts`)
- Every part is now a chamfered (bevelled) solid instead of a plain cube. Phong finishes (gunmetal, polymer, steel, brass, wood, rubber) catch highlights, and a new camera-side fill light in the viewmodel scene (`LIGHTING.view.fill`) brings them out.
- Added detail: rail teeth, vent slots, ejection ports, a fluted sniper barrel, scope rings and turrets, a folded bipod, a shotgun heat shield and side-saddle shells, pistol slide serrations, finger-groove grips, trigger guards and knife grip rings.
- Moving parts are named groups: `mag`, `bolt`, `slide`, `pump`, `shell`. In third person they are merged per material, so draw calls stay as before (≤ 7 materials and < 2,500 triangles per gun; unit test).
- The models are still built in code rather than imported as glTF. The project has no asset pipeline, and this keeps every gun in the single-file build.

## Animations (`src/weapons/ViewModel.ts`, tunables in `src/data/viewmodel.ts`)
- **Magazine reload** (rifle, SMG, pistol, sniper):
  - The gun cants so its magazine well faces the eye, and the old magazine drops out.
  - The support hand brings in a new magazine and seats it.
  - The hand then works the bolt or slide, and the gun returns.
  - The sniper opens its bolt first and closes it at the end.
- **Shotgun reload:** shells are fed one at a time through the loading port.
- **Per shot:**
  - Pistol slide and rifle/SMG bolt blow back.
  - The shotgun pump racks inside the fire interval, with the support hand riding it.
  - The sniper bolt lifts, pulls back, pushes forward and drops.
- **Equip flourish:** the pistol twists up and the knife flips.
- Arms are a glove, thumb and cuff plus a sleeve aimed at an elbow point. The left hand follows the foregrip and the reload keyframes.

## Muzzle positions for tracers
- Every gun's `muzzle` marker sits at the barrel tip, on the centre line and inside the barrel geometry (unit test, all five guns).
- Third-person tracers and flashes now start at the held model's real muzzle (`CharacterModel.muzzleWorld`). They used to start at a fixed offset from the eye, which is now only the fallback when no model is shown (unit test). First person already used the viewmodel muzzle.

## Tests
- `tests/unit/weapons/weaponModels.test.ts`: muzzle at the tip, moving parts present, triangle and material budget, third-person muzzle.
- `tests/unit/weapons/viewmodel.test.ts`:
  - Magazine drops, then rides in on the hand (hand within 3 cm of the magazine bottom), seats and charges.
  - The slide returns within 0.2 s.
  - The pump racks more than 7 cm with the hand locked to it.
  - Three or more shells are fed during a shotgun reload.
  - The sniper bolt lifts more than 0.8 rad and pulls back more than 5 cm.
  - The existing ADS sight-on-crosshair tests are unchanged and pass.
- `tests/integration/weapons.spec.ts` produces the screenshots.

## Screenshots (reviewed)
- `stage6-cp8-<weapon>-hip.png`, `-ads.png` and `-reload.png` for the rifle, SMG, sniper, shotgun and pistol, plus `stage6-cp8-knife-hip.png`.
- `stage6-cp8-third-person-rifle.png`: bots holding the new rifle.

The reload pose was tuned from these screenshots:
- The first version canted too far and the magazine was off-screen. Now the gun lifts and cants, so the new magazine is visible in the hand.
- The pistol uses 40% of the tilt so it does not point at the camera.
