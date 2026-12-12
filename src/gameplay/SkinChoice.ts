/**
 * The skin the player picked for each agent, saved in this browser
 * (localStorage 'spikeline.agentSkins' = { [agentId]: skinId }). Skins and
 * their unlock levels: src/data/agentSkins.ts.
 */
import { defaultSkinFor, resolveSkin, skinById, skinUnlocked, type AgentSkin } from '../data/agentSkins';
import type { KeyValueStore } from './Progression';

export const SKIN_STORAGE_KEY = 'spikeline.agentSkins';

export class SkinChoice {
  private chosen: Record<string, string> = {};

  /** @param store localStorage in the game, a fake (or null) in tests */
  constructor(private readonly store: KeyValueStore | null) {
    try {
      const raw = store?.getItem(SKIN_STORAGE_KEY);
      const data = raw ? JSON.parse(raw) as unknown : null;
      if (data && typeof data === 'object') {
        for (const [agent, skin] of Object.entries(data as Record<string, unknown>)) {
          if (typeof skin === 'string' && skinById(skin)?.agentId === agent) this.chosen[agent] = skin;
        }
      }
    } catch { /* corrupt or blocked storage: defaults */ }
  }

  /** The browser's saved choices (localStorage when available). */
  static fromBrowser(): SkinChoice {
    let store: KeyValueStore | null = null;
    try { store = localStorage; } catch { /* blocked */ }
    return new SkinChoice(store);
  }

  /**
   * The agent's chosen skin id. With `level`, a choice that is locked at that
   * level falls back to the default (e.g. after a progress reset).
   */
  get(agentId: string, level?: number): string {
    const s = resolveSkin(agentId, this.chosen[agentId]);
    if (s && (level === undefined || skinUnlocked(s, level))) return s.id;
    return defaultSkinFor(agentId)?.id ?? '';
  }

  /** The chosen skin itself (see get). */
  skin(agentId: string, level?: number): AgentSkin | undefined { return skinById(this.get(agentId, level)); }

  /** Picks a skin; refused (false) when unknown, another agent's, or locked at `level`. */
  set(agentId: string, skinId: string, level: number): boolean {
    const s = skinById(skinId);
    if (!s || s.agentId !== agentId || !skinUnlocked(s, level)) return false;
    this.chosen[agentId] = skinId;
    try { this.store?.setItem(SKIN_STORAGE_KEY, JSON.stringify(this.chosen)); } catch { /* private mode */ }
    return true;
  }
}
