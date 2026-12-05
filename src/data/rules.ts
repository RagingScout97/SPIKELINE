/**
 * Match / round / spike rules (seconds, metres). Design: design/game-brief.md core loop.
 * Prototype values are shorter than a full competitive match so a game fits in ~15 min.
 */
export const RULES = {
  teamSize: 5,
  /** First squad to this many round wins takes the match. */
  roundsToWin: 7,
  /** Sides swap after this many rounds. */
  halfLength: 6,
  buyTime: 15,
  roundTime: 100,
  /** Pause after a round is decided before the next starts. */
  roundEndTime: 6,
  plantTime: 4,
  defuseTime: 7,
  /** Defuse progress past this fraction is kept if interrupted. */
  defuseCheckpoint: 0.5,
  spikeTimer: 45,
  spikeBlastRadius: 22,
  /** Distance within which the spike can be picked up / defused. */
  spikeInteractRange: 1.6,
  /** Movement speed (m/s) above which plant/defuse is cancelled. */
  interactMoveTolerance: 0.6,
} as const;

export type Rules = typeof RULES;
