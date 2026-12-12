import { describe, expect, it } from 'vitest';
import { Progression, levelFor, matchXp, parkourXp, xpForLevel, type KeyValueStore } from '../../../src/gameplay/Progression';
import { AVATARS, PROGRESSION } from '../../../src/data/progression';
import { AGENTS } from '../../../src/data/agents';

/** In-memory stand-in for localStorage. */
function memStore(init: Record<string, string> = {}): KeyValueStore & { data: Record<string, string> } {
  const data = { ...init };
  return { data, getItem: k => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
}

describe('levels', () => {
  it('starts at level 1 with the first level costing firstLevelXp', () => {
    expect(levelFor(0)).toEqual({ level: 1, into: 0, need: PROGRESSION.firstLevelXp });
  });

  it('levels up exactly at the threshold and carries the rest over', () => {
    const one = xpForLevel(1), two = xpForLevel(2);
    expect(levelFor(one - 1).level).toBe(1);
    expect(levelFor(one)).toEqual({ level: 2, into: 0, need: two });
    expect(levelFor(one + two + 30)).toEqual({ level: 3, into: 30, need: xpForLevel(3) });
  });

  it('stops at the max level', () => {
    expect(levelFor(10_000_000)).toEqual({ level: PROGRESSION.maxLevel, into: 0, need: 0 });
  });
});

describe('XP rewards', () => {
  it('pays for finishing, winning, kills, assists and headshots', () => {
    const lost = matchXp({ won: false, kills: 0, assists: 0, headshots: 0 });
    expect(lost).toBe(PROGRESSION.matchXp);
    const won = matchXp({ won: true, kills: 3, assists: 2, headshots: 1 });
    expect(won).toBe(PROGRESSION.matchXp + PROGRESSION.winXp + 3 * PROGRESSION.killXp + 2 * PROGRESSION.assistXp + PROGRESSION.headshotXp);
  });

  it('caps the kills counted in one match', () => {
    const a = matchXp({ won: false, kills: PROGRESSION.maxCounted, assists: 0, headshots: 0 });
    expect(matchXp({ won: false, kills: 500, assists: 0, headshots: 0 })).toBe(a);
  });

  it('gives a bonus for a parkour personal best', () => {
    expect(parkourXp(true)).toBeGreaterThan(parkourXp(false));
  });
});

describe('Progression store', () => {
  it('saves XP and the avatar, and loads them back', () => {
    const store = memStore();
    const p = new Progression(store);
    p.award(xpForLevel(1) + xpForLevel(2));
    expect(p.level).toBe(3);
    expect(p.setAvatar('chevron')).toBe(true);
    const again = new Progression(store);
    expect(again.level).toBe(3);
    expect(again.avatar.id).toBe('chevron');
  });

  it('refuses a locked avatar and keeps the current one', () => {
    const p = new Progression(memStore());
    expect(p.setAvatar('crown')).toBe(false);
    expect(p.avatar.id).toBe('recruit');
  });

  it('reports the avatars an award unlocks', () => {
    const p = new Progression(memStore());
    const r = p.award(xpForLevel(1));
    expect(r.after.level).toBe(2);
    expect(r.unlocked.map(a => a.id)).toEqual(['phantom']);
  });

  it('survives corrupt or tampered storage', () => {
    expect(new Progression(memStore({ [PROGRESSION.storageKey]: '{not json' })).level).toBe(1);
    const p = new Progression(memStore({ [PROGRESSION.storageKey]: JSON.stringify({ xp: 0, avatar: 'apex' }) }));
    expect(p.avatar.id).toBe('recruit'); // a locked avatar in storage is not used
  });

  it('works with no storage at all', () => {
    const p = new Progression(null);
    p.award(50);
    expect(p.totalXp).toBe(50);
  });
});

describe('avatar list', () => {
  it('has unique ids, starter avatars, and a portrait for every agent', () => {
    expect(new Set(AVATARS.map(a => a.id)).size).toBe(AVATARS.length);
    expect(AVATARS.filter(a => a.level === 1).length).toBeGreaterThanOrEqual(3);
    for (const g of AGENTS) expect(AVATARS.some(a => a.art.kind === 'agent' && a.art.agentId === g.id)).toBe(true);
    expect(Math.max(...AVATARS.map(a => a.level))).toBeLessThanOrEqual(PROGRESSION.maxLevel);
  });
});
