/**
 * Host-side validation of what clients report (src/net/movecheck.ts,
 * src/net/hitcheck.ts). Generous enough that honest play over a jittery link
 * never trips it; tight enough that speed / noclip / fly / headshot-claim
 * cheats do.
 */
export const MOVE_CHECK = {
  /** Distance budget (m) a client may "save up" — covers dashes and bunched packets. */
  burst: 5,
  /** Budget refill = run speed × haste × this, per second. */
  rateMult: 1.35,
  /** Extra metres tolerated on any single report (rounding, step-ups). */
  slack: 0.3,
  /** Climb budget (m): burst for jumps / knock-ups, refilled per second (ramps climb ≈ 4.6 m/s at run speed). */
  riseBurst: 3.5,
  riseRate: 6,
  /** Height above the feet (m) of the "walked through a wall?" test line. */
  clipHeight: 1.0,
  /** Moves shorter than this (m) skip the wall test. */
  clipMin: 0.05,
} as const;

export const HIT_CHECK = {
  /** A hit point this far (m) outside every posed box is a miss (interpolation error allowance). */
  bodySlack: 0.3,
  /** The claimed zone stands if the point is within this (m) of that zone's box; else the lowest zone it is near. */
  zoneSlack: 0.1,
} as const;
