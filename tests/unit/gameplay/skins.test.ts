import { describe, expect, it } from 'vitest';
import { AGENTS } from '../../../src/data/agents';
import { AGENT_SKINS, defaultSkinFor, kitForSkin, randomSkin, resolveSkin, skinById, skinsFor, skinUnlocked } from '../../../src/data/agentSkins';
import { kitFor } from '../../../src/data/characterKits';
import { SKIN_STORAGE_KEY, SkinChoice } from '../../../src/gameplay/SkinChoice';
import type { KeyValueStore } from '../../../src/gameplay/Progression';
import { CharacterModel } from '../../../src/entities/CharacterModel';
import { measureFit } from '../entities/hitboxFit';

const HEX = /^#[0-9a-f]{6}$/i;

function memStore(init: Record<string, string> = {}): KeyValueStore & { data: Record<string, string> } {
  const data = { ...init };
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
}

describe('agent skin data', () => {
  it('every agent has 3-4 skins: a level-1 default first, unique ids, valid colours', () => {
    const ids = new Set<string>();
    for (const a of AGENTS) {
      const list = skinsFor(a.id);
      expect(list.length, a.id).toBeGreaterThanOrEqual(3);
      expect(list.length, a.id).toBeLessThanOrEqual(4);
      expect(list[0]).toBe(defaultSkinFor(a.id));
      expect(list[0].id).toBe(`${a.id}.default`);
      expect(list[0].level).toBe(1);
      expect(list[0].glow).toBe(a.color);
      for (const s of list) {
        expect(ids.has(s.id), s.id).toBe(false);
        ids.add(s.id);
        expect(s.agentId).toBe(a.id);
        expect(s.id.startsWith(`${a.id}.`)).toBe(true);
        for (const c of [s.primary, s.secondary, s.accent, s.glow]) expect(c, s.id).toMatch(HEX);
        expect(skinById(s.id)).toBe(s);
      }
      // Unlock levels rise along the list.
      for (let i = 1; i < list.length; i++) expect(list[i].level).toBeGreaterThan(list[i - 1].level);
    }
    expect(Object.keys(AGENT_SKINS).sort()).toEqual(AGENTS.map(a => a.id).sort());
  });

  it('locks by level', () => {
    const s = skinsFor('phantom')[1];
    expect(skinUnlocked(s, s.level - 1)).toBe(false);
    expect(skinUnlocked(s, s.level)).toBe(true);
  });

  it('resolves foreign / unknown skins to the default and builds the skin kit', () => {
    expect(resolveSkin('rift', 'phantom.ghost')?.id).toBe('rift.default');
    expect(resolveSkin('rift', 'nope')?.id).toBe('rift.default');
    expect(skinById('')).toBeUndefined();
    const magma = skinById('rift.magma')!;
    const k = kitForSkin('rift', 'rift.magma');
    expect(k.glow).toBe(magma.glow);
    expect(k.head).toBe(kitFor('rift').head);
    expect(k.eyes).toBeNull();
    // Default skin = the plain agent kit; no agent = DEFAULT_KIT.
    expect(kitForSkin('rift', '')).toEqual(kitFor('rift'));
    expect(kitForSkin('', 'rift.magma')).toBe(kitFor(''));
  });

  it('random skins cover the agent list', () => {
    const list = skinsFor('echo');
    expect(randomSkin('echo', () => 0)).toBe(list[0]);
    expect(randomSkin('echo', () => 0.9999)).toBe(list[list.length - 1]);
    expect(randomSkin('nobody')).toBeUndefined();
  });

  it('every skin kit stays inside the shared hitboxes', () => {
    const PALETTE = { primary: '#ff6a3d', secondary: '#333333', accent: '#ffffff', skin: '#c68e6a' };
    for (const a of AGENTS) for (const s of skinsFor(a.id).slice(1)) {
      const m = new CharacterModel(PALETTE);
      m.setKit(kitForSkin(a.id, s.id));
      m.setWeapon('rifle');
      const r = measureFit(m, 0, 0, 'twoHanded');
      expect(r.zoneRecall.head, s.id).toBeGreaterThanOrEqual(0.97);
      expect(r.recall, s.id).toBeGreaterThanOrEqual(0.9);
      expect(r.precision, s.id).toBeGreaterThanOrEqual(0.75);
      m.dispose();
    }
  }, 20_000); // ~30 rigs with the detailed rifle: slow under a parallel run
});

describe('SkinChoice', () => {
  it('defaults to each agent default skin', () => {
    const c = new SkinChoice(memStore());
    for (const a of AGENTS) expect(c.get(a.id)).toBe(`${a.id}.default`);
    expect(c.skin('mist')?.id).toBe('mist.default');
  });

  it('saves unlocked picks, refuses locked / foreign / unknown ones', () => {
    const store = memStore();
    const c = new SkinChoice(store);
    const v = skinsFor('aegis')[1];
    expect(c.set('aegis', v.id, v.level - 1)).toBe(false);
    expect(c.set('aegis', 'phantom.default', 99)).toBe(false);
    expect(c.set('aegis', 'aegis.nope', 99)).toBe(false);
    expect(c.get('aegis')).toBe('aegis.default');
    expect(c.set('aegis', v.id, v.level)).toBe(true);
    expect(c.get('aegis')).toBe(v.id);
    expect(JSON.parse(store.data[SKIN_STORAGE_KEY])).toEqual({ aegis: v.id });
    // A new instance reads it back.
    expect(new SkinChoice(store).get('aegis')).toBe(v.id);
  });

  it('a saved pick that is locked at the current level falls back to the default', () => {
    const v = skinsFor('vortex')[3];
    const c = new SkinChoice(memStore({ [SKIN_STORAGE_KEY]: JSON.stringify({ vortex: v.id }) }));
    expect(c.get('vortex')).toBe(v.id);
    expect(c.get('vortex', 1)).toBe('vortex.default');
    expect(c.get('vortex', v.level)).toBe(v.id);
  });

  it('ignores corrupt or mismatched storage and works without storage', () => {
    expect(new SkinChoice(memStore({ [SKIN_STORAGE_KEY]: '{bad json' })).get('echo')).toBe('echo.default');
    expect(new SkinChoice(memStore({ [SKIN_STORAGE_KEY]: JSON.stringify({ echo: 'rift.magma', mist: 5 }) })).get('echo')).toBe('echo.default');
    const c = new SkinChoice(null);
    expect(c.set('echo', skinsFor('echo')[1].id, 50)).toBe(true);
    expect(c.get('echo')).toBe(skinsFor('echo')[1].id);
  });
});
