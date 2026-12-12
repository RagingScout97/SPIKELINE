/**
 * Movement tuning (metres, seconds). Design: design/game-brief.md — "tactical, not arcade":
 * moderate run speed, a slow accurate walk, and a deliberate crouch.
 */
export const MOVEMENT = {
  runSpeed: 6.2,
  walkSpeed: 3.2,
  crouchSpeed: 2.4,
  /** Ground acceleration (m/s²) toward the wished velocity. */
  groundAccel: 55,
  /** Ground deceleration (m/s²) when there is no input. */
  groundDecel: 40,
  /** Acceleration while airborne (limited air control). */
  airAccel: 10,
  jumpVelocity: 6.0,
  gravity: 20,
  maxFallSpeed: 40,
  stepHeight: 0.45,
  /**
   * Airborne ledge climb: a ledge at most this far above the feet is climbed onto.
   * Jump apex is v²/2g = 0.9 m, so crates up to ~1.45 m are reachable; 2.2 m full
   * cover is not.
   */
  ledgeClimb: 0.55,
  /** Physics sub-step (s): long frames are split so fast bodies cannot skip thin walls. */
  maxSubStep: 1 / 60,
  /** How fast (1/s) the camera eases up after a step-up / ledge climb instead of popping. */
  stepSmoothRate: 14,
  /** Grounded rises above this (m per frame) count as a step, not a ramp (ramps rise ≤ ~0.06 m per frame). */
  stepSmoothMin: 0.12,
  radius: 0.3,
  standHeight: 1.8,
  crouchHeight: 1.2,
  standEye: 1.62,
  crouchEye: 1.05,
  /** How fast (1/s) the crouch transition happens. */
  crouchRate: 12,
  /** Minimum time between jumps (s), prevents bunny-hop spam. */
  jumpCooldown: 0.25,
  /** Coyote time (s): a jump still works this long after walking off an edge. */
  coyoteTime: 0.1,
  /** Jump buffer (s): a jump pressed this long before landing fires on touchdown. */
  jumpBuffer: 0.12,
} as const;

export type MovementConfig = typeof MOVEMENT;

/** One hitbox in the character's local frame (feet centre origin, facing -Z, +X right). */
export interface HitboxDef {
  minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number;
}

/**
 * Character hitboxes fitted to the CharacterModel mesh (see
 * tests/unit/entities/hitboxes.test.ts, which ray-casts the mesh against them).
 * Boxes turn with the character's yaw, and blend from `stand` to `crouch`
 * with the crouch amount. `arms` are the forearms and hands holding a weapon
 * in front of the chest; they count as body. Their forward reach depends on
 * how the weapon is held.
 */
export const HITBOXES = {
  stand: {
    head: { minX: -0.185, maxX: 0.185, minY: 1.45, maxY: 1.82, minZ: -0.19, maxZ: 0.19 },
    body: { minX: -0.36, maxX: 0.36, minY: 0.92, maxY: 1.45, minZ: -0.22, maxZ: 0.26 },
    legs: { minX: -0.21, maxX: 0.21, minY: 0.0, maxY: 0.92, minZ: -0.18, maxZ: 0.12 },
    arms: { minX: -0.2, maxX: 0.3, minY: 1.0, maxY: 1.4, minZ: -0.22, maxZ: -0.22 },
  },
  crouch: {
    head: { minX: -0.185, maxX: 0.185, minY: 0.91, maxY: 1.28, minZ: -0.24, maxZ: 0.14 },
    body: { minX: -0.36, maxX: 0.36, minY: 0.42, maxY: 0.91, minZ: -0.3, maxZ: 0.34 },
    legs: { minX: -0.21, maxX: 0.21, minY: 0.0, maxY: 0.52, minZ: -0.42, maxZ: 0.32 },
    arms: { minX: -0.2, maxX: 0.3, minY: 0.45, maxY: 0.86, minZ: -0.3, maxZ: -0.3 },
  },
  /** How far forward (local -Z, m) the arms box reaches per way of holding. */
  armsReach: { twoHanded: 0.45, pistol: 0.1, oneHanded: 0.1, none: 0 },
} as const;

/** Way a weapon is held, for the arms hitbox. */
export type HoldKind = keyof typeof HITBOXES.armsReach;
