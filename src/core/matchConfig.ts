/**
 * Shared contract between the menu (src/ui), game modes (src/gameplay) and online play (src/net).
 * The menu builds a MatchConfig and hands it to Game.startMatch(config).
 */
export type GameMode = 'spike' | 'tdm' | 'ffa' | 'duel' | 'training';

export type TeamChoice = 'attackers' | 'defenders' | 'auto';

export interface OnlineConfig {
  /** host: create a room with a code · join: enter a code · quick: search for players, then fill with bots */
  role: 'host' | 'join' | 'quick';
  code?: string;
  team?: TeamChoice;
  /** join: the mode is not known yet — join whatever the host's room is (team room, FFA or 1v1). */
  anyMode?: boolean;
  /** host: fill empty slots with bots at start (default true). Off = teams play exactly as picked (3v2, 1v1…). */
  bots?: boolean;
  /** quick match: how long to search before starting with bots (seconds) */
  searchSeconds?: number;
}

export interface MatchConfig {
  mode: GameMode;
  mapId: string;
  agentId?: string;
  /** Offline team modes: the side the player asked for (online uses online.team). */
  team?: TeamChoice;
  /** absent = offline vs bots */
  online?: OnlineConfig;
}

/** Modes that use rounds, spike and economy vs. instant-respawn deathmatch modes. */
export const MODE_INFO: Record<GameMode, { label: string; maxPlayers: number; teams: boolean; smallMaps: boolean }> = {
  spike: { label: '5v5 Spike', maxPlayers: 10, teams: true, smallMaps: false },
  tdm: { label: 'Team Deathmatch', maxPlayers: 10, teams: true, smallMaps: true },
  ffa: { label: 'Free for All', maxPlayers: 8, teams: false, smallMaps: true },
  duel: { label: '1v1 Duel', maxPlayers: 2, teams: false, smallMaps: true },
  training: { label: 'Training', maxPlayers: 1, teams: false, smallMaps: true },
};
