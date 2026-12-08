# Stage 6 CP4: Audio (spatial, occlusion, quieter footsteps, volume groups)

## Offline render (headless Chromium, `tests/integration/spatial-audio.spec.ts`)
Rifle shot at 10 m. The listener is at the origin facing -Z. The real chain was rendered with OfflineAudioContext (place → lowpass → HRTF → balance).

| Source | Left RMS | Right RMS | High-band RMS |
|---|---|---|---|
| Right (+X) | 0.057 | 0.140 | 0.0100 |
| Left (-X) | 0.140 | 0.057 | 0.0100 |
| Front (-Z) | 0.094 | 0.094 | 0.0091 |
| Behind (+Z) | 0.058 | 0.058 | 0.0038 |
| Front, wall between | 0.052 | 0.052 | 0.0030 |

- The near ear is about 2.5× louder (HRTF alone gave only about 1.27×, so a 0.6× stereo balance is added on top).
- Behind: brightness (high/level) is about 0.67× the front value.
- Wall: about 0.55× the level and about 0.6× the brightness.

## Footsteps (gain before master)
| Case | Before | After |
|---|---|---|
| Own running step | 0.80 | 0.19 |
| Own walking step | 0.18 | 0.04 |
| Enemy running step at ≤2 m | 0.80 | 0.42 |

## Settings
New Effects, Footsteps and Interface sliders, saved to localStorage: `stage6-cp4-audio-settings.png`.

Pending: user ear-check with headphones.
