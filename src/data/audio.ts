/**
 * Audio tuning (metres, seconds, linear gain). Read by src/audio/. Design: Stage 4 checklist (procedural SFX).
 */

/** How a sound fades with distance: full volume inside `ref`, silent past `max`. */
export interface AudioRange { ref: number; max: number; gain: number }

export const AUDIO = {
  /** Hard cap on simultaneous voices; extra sounds are dropped. */
  maxVoices: 48,
  /** Distance falloff per sound group. */
  ranges: {
    shot: { ref: 6, max: 160, gain: 0.9 },
    knife: { ref: 3, max: 18, gain: 0.7 },
    footstep: { ref: 2, max: 26, gain: 0.32 },
    move: { ref: 3, max: 22, gain: 0.7 },
    reload: { ref: 3, max: 16, gain: 0.6 },
    impact: { ref: 3, max: 25, gain: 0.5 },
    spike: { ref: 8, max: 140, gain: 0.9 },
    explosion: { ref: 20, max: 400, gain: 1 },
    ability: { ref: 5, max: 60, gain: 0.8 },
  } satisfies Record<string, AudioRange>,
  /** Distance at which far sounds start losing high frequencies, and where they are fully muffled. */
  muffleStart: 18,
  muffleFull: 120,
  /** Stereo spread: 1 = hard left/right for a sound directly to the side. */
  panWidth: 0.8,
  /** Sounds behind you lose this much extra high end (0..1 muffle) and this fraction of gain. */
  rearMuffle: 0.35,
  rearGainCut: 0.2,
  /** A wall between you and the sound: extra muffle and a gain multiplier. */
  occludedMuffle: 0.55,
  occludedGain: 0.55,
  /** Use the browser's HRTF 3D panner (left/right, front/back, up/down) when available. */
  hrtf: true,
  /** HRTF alone barely separates low frequencies; this much of the stereo pan is applied on top so left/right reads clearly. */
  hrtfExtraPan: 0.6,
  /** Spike beeps are never quieter than this, so everyone on the map can hear the clock. */
  spikeMinGain: 0.12,
  /** Seconds between spike beeps when just planted / at detonation. */
  beepSlowest: 1.0,
  beepFastest: 0.11,
  /** Curve of the beep speed-up (>1 = stays slow longer, then rushes). */
  beepCurve: 1.6,
  /** Own walking (shift / crouch) steps play at this fraction; others' quiet steps are silent. */
  quietOwnStep: 0.06,
  /** Your own running steps play at this fraction (you hear your feet close up; they should not drown out others). */
  ownStepScale: 0.28,
  /** At most one bullet-impact sound per this many seconds. */
  impactMinGap: 0.035,
  /** Fraction of the reload time at which the magazine goes in / the weapon is racked. */
  reloadMagIn: 0.55,
  reloadRack: 0.85,
  /** Master volume shaping: slider value is raised to this power (perceived loudness). */
  volumeCurve: 1.6,
  /** Overall output trim on top of the Volume setting (the mix was too loud at default settings). */
  outputTrim: 0.6,
} as const;

/** Background music levels (fractions of master × the Music volume setting). */
export const MUSIC = {
  /** On menus. */
  menuLevel: 0.35,
  /** During play: a faint bed under the action. */
  gameLevel: 0.07,
  /** Seconds to fade between the two. */
  fadeSeconds: 1.2,
} as const;
