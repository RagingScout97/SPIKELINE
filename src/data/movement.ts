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
  radius: 0.3,
  standHeight: 1.8,
  crouchHeight: 1.2,
  standEye: 1.62,
  crouchEye: 1.05,
  /** How fast (1/s) the crouch transition happens. */
  crouchRate: 12,
  /** Minimum time between jumps (s), prevents bunny-hop spam. */
  jumpCooldown: 0.25,
} as const;

export type MovementConfig = typeof MOVEMENT;

/** Character hitbox layout relative to the feet, for a standing body (scaled when crouched). */
export const HITBOXES = {
  head: { minY: 1.45, maxY: 1.8, half: 0.17 },
  body: { minY: 0.92, maxY: 1.45, half: 0.27 },
  legs: { minY: 0.0, maxY: 0.92, half: 0.22 },
} as const;
