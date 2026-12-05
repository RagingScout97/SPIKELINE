/** 1v1 online duel tuning (rounds, timers, loadout, netcode rates). */
export const DUEL = {
  /** First to this many round wins takes the match. */
  roundsToWin: 5,
  /** Freeze before each round (pick a weapon with B), seconds. */
  preRoundTime: 5,
  /** Longer freeze before round 1 so both players load in. */
  firstPreRoundTime: 7,
  /** Live round length; a timeout is a draw (no point). */
  roundTime: 90,
  /** Pause after a round is decided. */
  roundEndTime: 3,
  /** Armor everyone starts each round with. */
  armor: 50,
  /** Primary weapons cycled with B during the freeze. */
  primaries: ['rifle', 'smg', 'sniper', 'shotgun'] as const,
  /** State packets per second. */
  sendRate: 30,
  /** Remote player smoothing (1/s) and the distance beyond which it snaps. */
  smoothing: 18,
  snapDistance: 5,
  /** Max seconds of velocity extrapolation for the remote player. */
  maxExtrapolate: 0.15,
  /** Ping interval, seconds. */
  pingInterval: 2,
  /** Give up if the opponent's hello has not arrived after this many seconds. */
  helloTimeout: 15,
  /** Drop the duel after this many seconds without any message from the opponent. */
  silenceTimeout: 20,
  /** Hide the opponent's body when its last state is older than this (seconds). */
  staleStateTime: 3,
} as const;
