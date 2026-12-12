/**
 * Which skin the player chose for each weapon, saved in this browser
 * (localStorage key 'spikeline.weaponSkins'). Skins and unlock levels:
 * src/data/weaponSkins.ts. A stored skin the player's level no longer
 * unlocks (or an unknown id) falls back to the default when applied.
 */
import { DEFAULT_SKIN, SKINNABLE_WEAPONS, skinById, skinUnlocked, WEAPON_SKINS, type WeaponSkinDef } from '../data/weaponSkins';

/** localStorage key for the per-weapon choice. */
export const WEAPON_SKIN_STORAGE_KEY = 'spikeline.weaponSkins';

/** The storage this needs (localStorage in the game, a fake in tests). */
export interface SkinStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export class WeaponSkinChoice {
  /** weapon id -> skin id (only non-default choices are stored). */
  private choice = new Map<string, string>();
  private readonly listeners = new Set<() => void>();

  constructor(private readonly store: SkinStore | null) {
    try {
      const raw = store?.getItem(WEAPON_SKIN_STORAGE_KEY);
      if (raw) {
        const data = JSON.parse(raw) as unknown;
        if (data && typeof data === 'object') {
          for (const [w, s] of Object.entries(data as Record<string, unknown>)) {
            if (typeof s === 'string' && SKINNABLE_WEAPONS.includes(w) && skinById(s)) this.choice.set(w, s);
          }
        }
      }
    } catch { /* corrupt or blocked storage: start fresh */ }
  }

  /** Stored skin id for a weapon (DEFAULT_SKIN when none), regardless of level. */
  get(weaponId: string): string { return this.choice.get(weaponId) ?? DEFAULT_SKIN; }

  /** The skin to draw a weapon with at `level` (stored choice if unlocked, else the default). */
  effective(weaponId: string, level: number): WeaponSkinDef {
    const s = skinById(this.get(weaponId));
    return s && skinUnlocked(s, level) ? s : WEAPON_SKINS[0];
  }

  /** Id of `effective(weaponId, level)`. */
  effectiveId(weaponId: string, level: number): string { return this.effective(weaponId, level).id; }

  /**
   * Chooses a skin for a weapon. Returns false (and changes nothing) for an
   * unknown weapon or skin, or a skin `level` has not unlocked.
   */
  set(weaponId: string, skinId: string, level: number): boolean {
    const s = skinById(skinId);
    if (!s || !SKINNABLE_WEAPONS.includes(weaponId) || !skinUnlocked(s, level)) return false;
    if (this.get(weaponId) === skinId) return true;
    if (skinId === DEFAULT_SKIN) this.choice.delete(weaponId); else this.choice.set(weaponId, skinId);
    this.save();
    return true;
  }

  /** Puts one weapon (or, with no argument, every weapon) back on the default skin. */
  reset(weaponId?: string): void {
    if (weaponId === undefined) this.choice.clear(); else this.choice.delete(weaponId);
    this.save();
  }

  /** Every stored non-default choice (weapon id -> skin id). */
  all(): Record<string, string> { return Object.fromEntries(this.choice); }

  /** Calls `fn` after every change; returns an unsubscribe function. */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  private save(): void {
    try { this.store?.setItem(WEAPON_SKIN_STORAGE_KEY, JSON.stringify(this.all())); } catch { /* storage full or blocked */ }
    for (const fn of this.listeners) fn();
  }
}

let shared: WeaponSkinChoice | null = null;

/** The game-wide choice backed by localStorage (created on first use). */
export function weaponSkinChoice(): WeaponSkinChoice {
  if (!shared) shared = new WeaponSkinChoice((() => { try { return localStorage; } catch { return null; } })());
  return shared;
}
