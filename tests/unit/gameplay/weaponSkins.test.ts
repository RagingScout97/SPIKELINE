import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { DEFAULT_SKIN, SKINNABLE_WEAPONS, WEAPON_SKINS, skinById } from '../../../src/data/weaponSkins';
import { WEAPON_SKIN_STORAGE_KEY, WeaponSkinChoice, type SkinStore } from '../../../src/gameplay/WeaponSkinChoice';
import { PROGRESSION } from '../../../src/data/progression';
import { WEAPONS } from '../../../src/data/weapons';
import { buildWeaponModel } from '../../../src/weapons/WeaponModels';
import { applyWeaponSkinsClick, renderWeaponSkins } from '../../../src/ui/WeaponSkins';

function memStore(init: Record<string, string> = {}): SkinStore & { data: Record<string, string> } {
  const data = { ...init };
  return { data, getItem: k => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
}

describe('weapon skin data', () => {
  it('has 6-10 skins with unique ids, a level-1 default, ascending unlock levels within the level cap', () => {
    expect(WEAPON_SKINS.length).toBeGreaterThanOrEqual(6);
    expect(WEAPON_SKINS.length).toBeLessThanOrEqual(10);
    expect(new Set(WEAPON_SKINS.map(s => s.id)).size).toBe(WEAPON_SKINS.length);
    expect(WEAPON_SKINS[0].id).toBe(DEFAULT_SKIN);
    expect(WEAPON_SKINS[0].level).toBe(1);
    for (let i = 1; i < WEAPON_SKINS.length; i++) expect(WEAPON_SKINS[i].level).toBeGreaterThanOrEqual(WEAPON_SKINS[i - 1].level);
    for (const s of WEAPON_SKINS) expect(s.level).toBeLessThanOrEqual(PROGRESSION.maxLevel);
  });

  it('every skinnable weapon exists', () => {
    for (const id of SKINNABLE_WEAPONS) expect(WEAPONS[id], id).toBeTruthy();
    expect(SKINNABLE_WEAPONS).not.toContain('spike');
  });

  it('skins repaint the model materials (and the factory skin does not)', () => {
    const colours = (skin?: string): string[] => {
      const out: string[] = [];
      buildWeaponModel('rifle', { skin }).traverse(o => {
        const m = (o as THREE.Mesh).material as THREE.MeshPhongMaterial | undefined;
        if (m && m.userData.role === 'body') out.push(m.color.getHexString());
      });
      return out;
    };
    expect(colours('gold')[0]).not.toBe(colours()[0]);
    expect(colours(DEFAULT_SKIN)[0]).toBe(colours()[0]);
    expect(colours('no-such-skin')[0]).toBe(colours()[0]);
  });
});

describe('WeaponSkinChoice', () => {
  it('defaults to the factory skin and stores a choice per weapon', () => {
    const store = memStore();
    const c = new WeaponSkinChoice(store);
    expect(c.get('rifle')).toBe(DEFAULT_SKIN);
    expect(c.set('rifle', 'carbon', 5)).toBe(true);
    expect(c.get('rifle')).toBe('carbon');
    expect(c.get('smg')).toBe(DEFAULT_SKIN);
    expect(JSON.parse(store.data[WEAPON_SKIN_STORAGE_KEY])).toEqual({ rifle: 'carbon' });
    // Reloads from storage.
    expect(new WeaponSkinChoice(store).get('rifle')).toBe('carbon');
  });

  it('refuses locked skins, unknown skins and unknown weapons', () => {
    const c = new WeaponSkinChoice(memStore());
    const gold = skinById('gold')!;
    expect(c.set('rifle', 'gold', gold.level - 1)).toBe(false);
    expect(c.set('rifle', 'nope', 50)).toBe(false);
    expect(c.set('spike', 'carbon', 50)).toBe(false);
    expect(c.set('rifle', 'gold', gold.level)).toBe(true);
  });

  it('applies a stored skin only while the level unlocks it', () => {
    const store = memStore({ [WEAPON_SKIN_STORAGE_KEY]: JSON.stringify({ knife: 'void', smg: 'bogus', rifle: 42 }) });
    const c = new WeaponSkinChoice(store);
    expect(c.get('knife')).toBe('void');
    expect(c.effectiveId('knife', 1)).toBe(DEFAULT_SKIN);
    expect(c.effectiveId('knife', 50)).toBe('void');
    expect(c.get('smg')).toBe(DEFAULT_SKIN); // unknown ids dropped
    expect(c.get('rifle')).toBe(DEFAULT_SKIN);
  });

  it('survives corrupt or missing storage, notifies listeners, resets', () => {
    expect(new WeaponSkinChoice(memStore({ [WEAPON_SKIN_STORAGE_KEY]: '{bad' })).get('rifle')).toBe(DEFAULT_SKIN);
    const c = new WeaponSkinChoice(null);
    let n = 0;
    const off = c.onChange(() => n++);
    c.set('pistol', 'carbon', 9);
    c.reset('pistol');
    off();
    c.set('pistol', 'carbon', 9);
    expect(n).toBe(2);
    c.reset();
    expect(c.all()).toEqual({});
  });
});

describe('weapon skin picker UI', () => {
  it('renders tabs and cards, locks skins above the level, equips on click', () => {
    const st = { choice: new WeaponSkinChoice(memStore()), level: 4, weapon: 'rifle' };
    const html = renderWeaponSkins(st);
    expect(html).toContain('data-wsk-weapon="revolver"');
    expect(html).toMatch(/wsk-card locked" data-wsk-skin="gold"/);
    const el = (attr: string, v: string): Element => ({ closest: (sel: string) => (sel === `[data-${attr}]` ? { dataset: attr === 'wsk-skin' ? { wskSkin: v } : { wskWeapon: v } } : null) }) as unknown as Element;
    expect(applyWeaponSkinsClick(el('wsk-skin', 'arctic'), st)).toBe(true);
    expect(st.choice.get('rifle')).toBe('arctic');
    expect(applyWeaponSkinsClick(el('wsk-skin', 'gold'), st)).toBe(false);
    expect(applyWeaponSkinsClick(el('wsk-weapon', 'knife'), st)).toBe(true);
    expect(st.weapon).toBe('knife');
  });
});
