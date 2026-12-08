/**
 * Pure audio maths (no Web Audio, no DOM) — unit-tested in Node.
 */
import { AUDIO, type AudioRange } from '../data/audio';
import { clamp, type V3 } from '../utils/math';

/**
 * Where the ears are: position plus the camera's unit right vector (for panning)
 * and, optionally, its unit forward / up vectors (for front/back and height).
 */
export interface Listener { pos: V3; right: V3; forward?: V3; up?: V3 }

/**
 * How a positioned sound should be played. `gain` 0 means do not play it.
 * `dir` is the unit direction to the sound in listener space, Web Audio style
 * (+x right, +y up, -z ahead), for an HRTF panner; `pan` is the stereo fallback.
 */
export interface Placement { gain: number; pan: number; muffle: number; dir: V3; rear: number }

/**
 * Gain, stereo pan (-1 left … 1 right), muffle (0 clear … 1 dull) and listener-space
 * direction for a sound at `src` heard by `l`. Gain falls linearly from `range.ref`
 * to zero at `range.max` (squared, so it drops off quickly then tails out). Sounds
 * behind you are a little duller and quieter; `occluded` (a wall in between) muffles more.
 */
export function place(l: Listener, src: V3, range: AudioRange, minGain = 0, occluded = false): Placement {
  const dx = src.x - l.pos.x, dy = src.y - l.pos.y, dz = src.z - l.pos.z;
  const d = Math.hypot(dx, dy, dz);
  const k = clamp(1 - (d - range.ref) / (range.max - range.ref), 0, 1);
  // Direction components fade in over the first metre so a sound at your feet is centred.
  const near = clamp(d, 0, 1);
  const inv = d > 1e-6 ? 1 / d : 0;
  const fwd = l.forward ?? { x: l.right.z, y: 0, z: -l.right.x };
  const up = l.up ?? { x: 0, y: 1, z: 0 };
  const rx = (dx * l.right.x + dy * l.right.y + dz * l.right.z) * inv;
  const fz = (dx * fwd.x + dy * fwd.y + dz * fwd.z) * inv;
  const uy = (dx * up.x + dy * up.y + dz * up.z) * inv;
  const dir = d > 1e-6 ? { x: rx * near, y: uy * near, z: -(fz * near) - (1 - near) } : { x: 0, y: 0, z: -1 };
  // Stereo pan from the horizontal direction.
  const h = Math.hypot(dx, dz);
  const side = h > 1e-6 ? (dx * l.right.x + dz * l.right.z) / h : 0;
  const pan = clamp(side * AUDIO.panWidth * clamp(h, 0, 1), -1, 1);
  const rear = clamp(-fz, 0, 1) * near;
  let gain = range.gain * k * k * (1 - rear * AUDIO.rearGainCut);
  let muffle = clamp((d - AUDIO.muffleStart) / (AUDIO.muffleFull - AUDIO.muffleStart), 0, 1) + rear * AUDIO.rearMuffle;
  if (occluded) { gain *= AUDIO.occludedGain; muffle += AUDIO.occludedMuffle; }
  gain = Math.max(minGain, gain);
  return { gain, pan, muffle: clamp(muffle, 0, 1), dir, rear };
}

/** Seconds between spike beeps with `timeLeft` of `total` remaining: slow after the plant, frantic at the end. */
export function spikeBeepInterval(timeLeft: number, total: number): number {
  const frac = clamp(timeLeft / total, 0, 1);
  return AUDIO.beepFastest + (AUDIO.beepSlowest - AUDIO.beepFastest) * Math.pow(frac, AUDIO.beepCurve);
}

/** Maps the 0..1 volume slider to a master gain (perceptual curve). */
export function masterGain(volume: number): number {
  return Math.pow(clamp(volume, 0, 1), AUDIO.volumeCurve);
}

/** Stable 0.75..1.35 pitch factor for an id, so each ability has its own voice. */
export function pitchOf(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return 0.75 + ((h >>> 0) % 1000) / 1000 * 0.6;
}
