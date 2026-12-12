/**
 * Player levels, XP rewards and profile pictures (avatars) that unlock with
 * level. The logic lives in src/gameplay/Progression.ts.
 */

/** Level curve and XP rewards. */
export const PROGRESSION = {
  /** localStorage key for the player's progress (level is derived from xp). */
  storageKey: 'spikeline.progress',
  /** Highest level. */
  maxLevel: 50,
  /** XP needed to go from level 1 to 2; each later level needs `levelStep` more. */
  firstLevelXp: 400,
  levelStep: 100,
  /** XP for a finished match, and the bonuses on top. */
  matchXp: 100,
  winXp: 150,
  killXp: 20,
  assistXp: 10,
  headshotXp: 5,
  /** Kills/assists counted per match (stops a long FFA farming XP). */
  maxCounted: 40,
  /** XP for finishing a parkour course, and extra for a personal best. */
  parkourXp: 100,
  parkourBestXp: 50,
} as const;

/** A drawn profile emblem: SVG shapes on a coloured disc. */
export interface EmblemArt { kind: 'emblem'; bg: string; fg: string; svg: string }
/** An agent's portrait as a profile picture. */
export interface AgentArt { kind: 'agent'; agentId: string }

export interface AvatarDef {
  id: string;
  name: string;
  /** Level at which it unlocks (1 = from the start). */
  level: number;
  art: EmblemArt | AgentArt;
}

const emblem = (bg: string, fg: string, svg: string): EmblemArt => ({ kind: 'emblem', bg, fg, svg });

/** Every profile picture, in unlock order. SVG paths use a 48×48 view box and `currentColor`. */
export const AVATARS: readonly AvatarDef[] = [
  { id: 'recruit', name: 'Recruit', level: 1, art: emblem('#2b3445', '#d8e2f0', '<path d="M24 8a8 8 0 1 1 0 16 8 8 0 0 1 0-16Zm-14 32c0-8 6-12 14-12s14 4 14 12Z" fill="currentColor"/>') },
  { id: 'crosshair', name: 'Crosshair', level: 1, art: emblem('#3a1d22', '#ff5a5f', '<circle cx="24" cy="24" r="12" fill="none" stroke="currentColor" stroke-width="3"/><path d="M24 6v10M24 32v10M6 24h10M32 24h10" stroke="currentColor" stroke-width="3"/><circle cx="24" cy="24" r="2.5" fill="currentColor"/>') },
  { id: 'spike', name: 'Spike', level: 1, art: emblem('#3b2613', '#ff8a3d', '<path d="M24 6 38 24 24 42 10 24Z" fill="none" stroke="currentColor" stroke-width="3"/><path d="M24 15 31 24 24 33 17 24Z" fill="currentColor"/>') },
  { id: 'phantom', name: 'Phantom', level: 2, art: { kind: 'agent', agentId: 'phantom' } },
  { id: 'chevron', name: 'Corporal', level: 3, art: emblem('#1d3326', '#6dff9e', '<path d="M10 20 24 10 38 20M10 30 24 20 38 30M10 40 24 30 38 40" fill="none" stroke="currentColor" stroke-width="4" stroke-linejoin="round"/>') },
  { id: 'vortex', name: 'Vortex', level: 4, art: { kind: 'agent', agentId: 'vortex' } },
  { id: 'shield', name: 'Bulwark', level: 5, art: emblem('#17283d', '#5cb8ff', '<path d="M24 6 39 12v11c0 10-7 16-15 19C16 39 9 33 9 23V12Z" fill="none" stroke="currentColor" stroke-width="3"/><path d="M24 14v20M16 22h16" stroke="currentColor" stroke-width="3"/>') },
  { id: 'echo', name: 'Echo', level: 6, art: { kind: 'agent', agentId: 'echo' } },
  { id: 'bolt', name: 'Voltage', level: 7, art: emblem('#2e2a10', '#ffe14d', '<path d="M27 5 12 27h10l-3 16 17-23H26Z" fill="currentColor"/>') },
  { id: 'rift', name: 'Rift', level: 8, art: { kind: 'agent', agentId: 'rift' } },
  { id: 'flame', name: 'Wildfire', level: 9, art: emblem('#3a1a10', '#ff7a2f', '<path d="M24 5c2 8 12 12 12 23a12 12 0 0 1-24 0c0-6 3-9 6-12 0 5 2 7 4 8-1-7 0-13 2-19Z" fill="currentColor"/>') },
  { id: 'mist', name: 'Mist', level: 10, art: { kind: 'agent', agentId: 'mist' } },
  { id: 'star', name: 'Ace', level: 12, art: emblem('#2a1f3d', '#c99bff', '<path d="m24 6 5.3 11.6 12.7 1.4-9.4 8.6 2.6 12.4L24 33.6 12.8 40l2.6-12.4L6 19l12.7-1.4Z" fill="currentColor"/>') },
  { id: 'aegis', name: 'Aegis', level: 14, art: { kind: 'agent', agentId: 'aegis' } },
  { id: 'wings', name: 'Skyrunner', level: 16, art: emblem('#10303a', '#5ff2e6', '<path d="M24 30c-4-8-12-12-20-12 3 4 4 9 9 12-3 0-5 1-6 3 6 1 11 0 17-3Zm0 0c4-8 12-12 20-12-3 4-4 9-9 12 3 0 5 1 6 3-6 1-11 0-17-3Z" fill="currentColor"/><circle cx="24" cy="31" r="3" fill="currentColor"/>') },
  { id: 'crown', name: 'Champion', level: 20, art: emblem('#3a3010', '#ffd166', '<path d="M8 36 10 14l8 9 6-13 6 13 8-9 2 22Z" fill="currentColor"/><path d="M8 40h32" stroke="currentColor" stroke-width="3"/>') },
  { id: 'diamond', name: 'Radiant', level: 25, art: emblem('#102a3a', '#8fe8ff', '<path d="M14 10h20l8 10-18 20L6 20Z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><path d="M6 20h36M18 10l6 30 6-30" fill="none" stroke="currentColor" stroke-width="2"/>') },
  { id: 'sun', name: 'Legend', level: 35, art: emblem('#3d1f10', '#ffb347', '<circle cx="24" cy="24" r="8" fill="currentColor"/><path d="M24 4v7M24 37v7M4 24h7M37 24h7M10 10l5 5M33 33l5 5M38 10l-5 5M15 33l-5 5" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>') },
  { id: 'apex', name: 'Apex', level: 50, art: emblem('#1a1a1a', '#ff3d6e', '<path d="M24 4 44 40H4Z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><path d="M24 16 34 34H14Z" fill="currentColor"/>') },
];

/** The picture a new player starts with. */
export const DEFAULT_AVATAR = 'recruit';
