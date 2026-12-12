/** Global game / presentation tuning. */
export const GAME = {
  fov: 85,
  adsFovScale: 0.8,
  mouseSensitivity: 0.0022,
  maxDeltaTime: 0.05,
  dummyRespawnSeconds: 3,
  playerRespawnSeconds: 3,
  maxHealth: 100,
  /** Seconds a match may run without holding the mouse before it pauses (lost / refused pointer lock). */
  lockGraceSeconds: 0.6,
} as const;
