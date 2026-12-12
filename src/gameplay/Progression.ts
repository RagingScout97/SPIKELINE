/**
 * Player level, XP and chosen profile picture, saved in this browser.
 * Tuning and the avatar list: src/data/progression.ts.
 */
import { AVATARS, DEFAULT_AVATAR, PROGRESSION, type AvatarDef } from '../data/progression';

/** The storage this needs (localStorage in the game, a fake in tests). */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Where a total XP puts a player. */
export interface LevelInfo {
  level: number;
  /** XP earned inside the current level. */
  into: number;
  /** XP the current level needs in total (0 at the max level). */
  need: number;
}

/** One match's result, as far as XP cares. */
export interface MatchResult { won: boolean; kills: number; assists: number; headshots: number }

/** What an award did. */
export interface XpAward {
  gained: number;
  before: LevelInfo;
  after: LevelInfo;
  /** Avatars that unlocked with this award. */
  unlocked: AvatarDef[];
}

/** XP needed to go from `level` to `level + 1`. */
export function xpForLevel(level: number): number {
  return PROGRESSION.firstLevelXp + PROGRESSION.levelStep * (level - 1);
}

/** Level, and progress into it, for a total XP. */
export function levelFor(totalXp: number): LevelInfo {
  let level = 1, left = Math.max(0, Math.floor(totalXp));
  while (level < PROGRESSION.maxLevel && left >= xpForLevel(level)) { left -= xpForLevel(level); level++; }
  return level >= PROGRESSION.maxLevel ? { level, into: 0, need: 0 } : { level, into: left, need: xpForLevel(level) };
}

/** XP for one finished match. */
export function matchXp(r: MatchResult): number {
  const n = (v: number) => Math.min(Math.max(0, Math.floor(v)), PROGRESSION.maxCounted);
  return PROGRESSION.matchXp + (r.won ? PROGRESSION.winXp : 0)
    + n(r.kills) * PROGRESSION.killXp + n(r.assists) * PROGRESSION.assistXp + Math.min(n(r.headshots), n(r.kills)) * PROGRESSION.headshotXp;
}

/** XP for finishing a parkour course. */
export function parkourXp(personalBest: boolean): number {
  return PROGRESSION.parkourXp + (personalBest ? PROGRESSION.parkourBestXp : 0);
}

/** Whether an avatar is unlocked at `level`. */
export function avatarUnlocked(a: AvatarDef, level: number): boolean { return level >= a.level; }

/** The player's saved progress. */
export class Progression {
  private xp = 0;
  private avatarId: string = DEFAULT_AVATAR;
  private readonly listeners: (() => void)[] = [];

  constructor(private readonly store: KeyValueStore | null) {
    try {
      const raw = store?.getItem(PROGRESSION.storageKey);
      if (raw) {
        const data = JSON.parse(raw) as { xp?: unknown; avatar?: unknown };
        if (typeof data.xp === 'number' && Number.isFinite(data.xp)) this.xp = Math.max(0, Math.floor(data.xp));
        if (typeof data.avatar === 'string') this.avatarId = data.avatar;
      }
    } catch { /* corrupt or blocked storage: start fresh */ }
    if (!this.avatarOk(this.avatarId)) this.avatarId = DEFAULT_AVATAR;
  }

  get totalXp(): number { return this.xp; }
  get info(): LevelInfo { return levelFor(this.xp); }
  get level(): number { return this.info.level; }

  /** The chosen avatar (always an unlocked one). */
  get avatar(): AvatarDef { return AVATARS.find(a => a.id === this.avatarId) ?? AVATARS[0]; }

  /** Calls `fn` after every change (XP or avatar). */
  onChange(fn: () => void): void { this.listeners.push(fn); }

  /** Picks a profile picture; refused (false) while it is locked or unknown. */
  setAvatar(id: string): boolean {
    if (!this.avatarOk(id)) return false;
    this.avatarId = id;
    this.save();
    return true;
  }

  /** Adds XP and reports level-ups and newly unlocked avatars. */
  award(gained: number): XpAward {
    const before = this.info;
    this.xp += Math.max(0, Math.floor(gained));
    const after = this.info;
    const unlocked = AVATARS.filter(a => a.level > before.level && a.level <= after.level);
    this.save();
    return { gained: Math.max(0, Math.floor(gained)), before, after, unlocked };
  }

  private avatarOk(id: string): boolean {
    const a = AVATARS.find(v => v.id === id);
    return !!a && avatarUnlocked(a, this.level);
  }

  private save(): void {
    try { this.store?.setItem(PROGRESSION.storageKey, JSON.stringify({ xp: this.xp, avatar: this.avatarId })); } catch { /* private mode */ }
    for (const fn of this.listeners) fn();
  }
}
