/** Tuning for the instant-respawn modes (Team Deathmatch, Free for All). */
export interface DeathmatchRules {
  /** Kills (team total in TDM, per player in FFA) that end the match. */
  killLimit: number;
  /** Match length in seconds; the highest score wins when it runs out. */
  timeLimit: number;
  /** Players per team (TDM) or in total (FFA), human included. */
  players: number;
}

export const DEATHMATCH = {
  tdm: { killLimit: 50, timeLimit: 8 * 60, players: 5 } as DeathmatchRules,
  ffa: { killLimit: 25, timeLimit: 8 * 60, players: 8 } as DeathmatchRules,
  /** Seconds from death to respawn. */
  respawnDelay: 3,
  /** Seconds of invulnerability after a respawn (ends early when the player fires). */
  spawnProtection: 3,
  /** Seconds of countdown before the first fight (everyone frozen at spawn). */
  countdown: 3,
  /** Armor given at every spawn. */
  armor: 25,
  /** Weapons the human may pick (B cycles); applied now while spawn-protected, else at the next respawn. */
  primaries: ['rifle', 'smg', 'shotgun', 'sniper', 'burst', 'marksman', 'lmg', 'autoshotgun'] as const,
  /** Bots' primaries, cycled by bot index (mostly rifles). */
  botPrimaries: ['rifle', 'rifle', 'smg', 'rifle', 'shotgun', 'rifle', 'sniper', 'smg'] as const,
  /** Seconds to regain one charge of ability 1 / ability 2 / signature (no economy in deathmatch). */
  abilityRecharge: [20, 25, 30] as readonly number[],
  /** Spawn selection: candidates closer than this to a living enemy are only used as a last resort. */
  spawnMinEnemyDist: 10,
  /** Spawn selection: penalty for a candidate a living enemy can see (outweighs any distance, so seen spots are a last resort). */
  spawnSeenPenalty: 60,
  /** Spawn selection: enemies farther than this are not checked for line of sight (BOTS.visionRange). */
  spawnSightRange: 60,
  /** Bots: seconds between re-picking a hunt target. */
  botRetarget: [2.5, 5] as readonly [number, number],
  /** Bots: sightings / sounds younger than this (s) are chased first. */
  botIntelAge: 6,
} as const;
