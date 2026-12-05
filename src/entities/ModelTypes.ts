/**
 * Contracts for primitive-geometry models (characters + weapons).
 * Implementations: CharacterModel.ts, WeaponModels.ts.
 */
import type { WeaponCategory } from '../data/weapons';

/** Colours used to paint a blocky character. */
export interface CharacterPalette {
  /** Main team/agent colour (torso, upper arms). */
  primary: string;
  /** Darker colour (pants, boots, gloves). */
  secondary: string;
  /** Highlight (visor, trims, shoulder pads). */
  accent: string;
  skin: string;
}

/** Per-frame animation inputs for a character model. */
export interface CharacterAnimState {
  /** Horizontal speed in m/s (drives walk cycle). */
  speed: number;
  /** 0 = standing, 1 = fully crouched. */
  crouch: number;
  /** View pitch in radians (+ up); arms/head follow it. */
  pitch: number;
  grounded: boolean;
  aiming: boolean;
  /** 0 = alive, 1 = fully toppled over (death). */
  dead: number;
}

export type WeaponModelKind = WeaponCategory;
