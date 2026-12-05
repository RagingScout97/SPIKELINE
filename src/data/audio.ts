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
    footstep: { ref: 3, max: 30, gain: 0.8 },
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
  /** Spike beeps are never quieter than this, so everyone on the map can hear the clock. */
  spikeMinGain: 0.12,
  /** Seconds between spike beeps when just planted / at detonation. */
  beepSlowest: 1.0,
  beepFastest: 0.11,
  /** Curve of the beep speed-up (>1 = stays slow longer, then rushes). */
  beepCurve: 1.6,
  /** Own walking (shift / crouch) steps play at this fraction; others' quiet steps are silent. */
  quietOwnStep: 0.22,
  /** At most one bullet-impact sound per this many seconds. */
  impactMinGap: 0.035,
  /** Fraction of the reload time at which the magazine goes in / the weapon is racked. */
  reloadMagIn: 0.55,
  reloadRack: 0.85,
  /** Master volume shaping: slider value is raised to this power (perceived loudness). */
  volumeCurve: 1.6,
} as const;
