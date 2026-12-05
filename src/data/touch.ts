/** Touch-screen (phone / tablet) controls and mobile rendering budget. */
export const TOUCH = {
  /** Look speed: screen pixels dragged → the same units as mouse pixels (then × mouse sensitivity). */
  lookScale: 1.5,
  /** Joystick travel radius, CSS px. */
  stickRadius: 56,
  /** Fraction of the radius ignored around the centre. */
  stickDeadZone: 0.22,
  /** Below this fraction of the radius the player walks (quiet); beyond it, runs. */
  stickWalkBelow: 0.6,
  /** Highest device-pixel ratio rendered on touch devices (phones report 3+). */
  maxPixelRatio: 1.25,
  /** Sun shadow-map resolution on touch devices (desktop uses 4096). */
  shadowMapSize: 2048,
} as const;
