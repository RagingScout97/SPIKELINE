/** Global ability-system tuning (Stage 3b). Per-ability values live in data/agents/*.ts. */
export const ABILITY_TUNING = {
  ultPerKill: 1,
  ultPerDeath: 1,
  /** Planting or defusing the spike. */
  ultPerObjective: 1,
  ultPerOrb: 1,
  orbPickupRadius: 1.2,
  /** Seconds between a bot's ability decisions. */
  botThinkInterval: 0.4,
  /** Projectile gravity (m/s²) for thrown utility. */
  gravity: 14,
  /** Seconds the blind whiteout takes to reach full white (it never snaps on in a single frame). */
  blindFadeIn: 0.1,
  /** Share of a blind's duration spent fading back out (eased). */
  blindFadeOut: 0.4,
} as const;
