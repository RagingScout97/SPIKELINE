import { describe, expect, it } from 'vitest';
import { compileMap, fromMapDef, JUMP_REACH, modesFor, newMapFile, parseMapFile, serializeMapFile, snap, validateMap, type MapFile } from '../../../src/editor/mapFile';
import { CUSTOM_PREFIX, customEntry, MapStore } from '../../../src/editor/mapStore';
import { EDITOR } from '../../../src/data/editor';
import { ARENA } from '../../../src/map/maps/arena';
import { CORALPOINT } from '../../../src/map/maps/coralpoint';
import { LANTERNYARD } from '../../../src/map/maps/lanternyard';
import { FOUNDRY } from '../../../src/map/maps/foundry';
import { TIDEWATER } from '../../../src/map/maps/tidewater';
import { mapsForMode, setCustomMaps } from '../../../src/map/maps';

const errors = (f: MapFile) => validateMap(f).issues.filter(i => i.level === 'error').map(i => i.msg);
const warns = (f: MapFile) => validateMap(f).issues.filter(i => i.level === 'warn').map(i => i.msg);

/** In-memory localStorage stand-in. */
function memory(): Pick<Storage, 'getItem' | 'setItem'> & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); } };
}

describe('map file: new map', () => {
  it('a new map is valid, walkable and playable in TDM and FFA', () => {
    const f = newMapFile('Test');
    expect(errors(f)).toEqual([]);
    const def = compileMap(f);
    expect(def.nav.length).toBeGreaterThan(50);
    expect(def.blocks.length).toBe(f.blocks.length + 5); // floor + 4 walls
    expect(modesFor(f)).toEqual(['tdm', 'ffa']);
  });

  it('snaps to the grid', () => {
    expect(snap(1.26, 0.5)).toBe(1.5);
    expect(snap(-0.74, 0.25)).toBe(-0.75);
    expect(snap(3.3, 0)).toBe(3.3);
  });
});

describe('map file: parse / serialise', () => {
  it('round-trips through JSON unchanged', () => {
    const f = newMapFile('Round Trip');
    f.ramps.push({ min: [2, 2], max: [4, 8], axis: 'z', y0: 0, y1: 2, baseY: 0, color: '#123456' });
    f.sites.push({ id: 'A', min: [-4, -4], max: [0, 0], y: 0 });
    expect(parseMapFile(serializeMapFile(f))).toEqual(f);
  });

  it('rejects things that are not maps with a readable message', () => {
    expect(() => parseMapFile('nope')).toThrow('Not valid JSON');
    expect(() => parseMapFile('{"format":"other"}')).toThrow('format');
    const f = JSON.parse(serializeMapFile(newMapFile())) as Record<string, unknown>;
    expect(() => parseMapFile(JSON.stringify({ ...f, version: 9 }))).toThrow('version');
    expect(() => parseMapFile(JSON.stringify({ ...f, blocks: [{ min: [0, 0], max: [1, 1, 1] }] }))).toThrow('blocks[0].min');
    expect(() => parseMapFile(JSON.stringify({ ...f, ramps: [{ min: [0, 0], max: [1, 1], axis: 'y', y0: 0, y1: 1, baseY: 0 }] }))).toThrow('axis');
    expect(() => parseMapFile(JSON.stringify({ ...f, bounds: { min: [0, 0], max: [3, 3] } }))).toThrow('too small');
    expect(() => parseMapFile(JSON.stringify({ ...f, blocks: new Array(EDITOR.maxBlocks + 1).fill(f.blocks) }))).toThrow('too many');
  });

  it('sanitises colours, kinds, swapped corners and long names', () => {
    const f = JSON.parse(serializeMapFile(newMapFile())) as MapFile;
    f.name = 'x'.repeat(100);
    f.blocks = [{ min: [2, 1, 2], max: [0, 0, 0], color: 'red;background:url(x)', kind: 'lava' as never }];
    const p = parseMapFile(JSON.stringify(f));
    expect(p.name.length).toBe(40);
    expect(p.blocks[0]).toEqual({ min: [0, 0, 0], max: [2, 1, 2], color: '#888888', kind: 'wall' });
  });
});

describe('map file: validation', () => {
  it('flags a spawn inside a wall, one over the void and one sealed in a box', () => {
    const f = newMapFile();
    f.blocks.push({ min: [4, 0, 4], max: [6, 3, 6], color: '#444444', kind: 'wall' });
    f.dmSpawns.push([5, 0, 5]); // inside the wall
    f.dmSpawns.push([0, 6, 10]); // in the air
    // A sealed room on the floor.
    f.blocks.push({ min: [-14, 0, 8], max: [-8, 4, 8.5], color: '#444444' }, { min: [-14, 0, 13.5], max: [-8, 4, 14], color: '#444444' },
      { min: [-14, 0, 8.5], max: [-13.5, 4, 13.5], color: '#444444' }, { min: [-8.5, 0, 8.5], max: [-8, 4, 13.5], color: '#444444' });
    f.dmSpawns.push([-11, 0, 11]);
    const e = errors(f);
    expect(e.some(m => m.startsWith('Spawn 5 is inside something solid'))).toBe(true);
    expect(e.some(m => m.startsWith('Spawn 6 has no floor'))).toBe(true);
    expect(e.some(m => m.startsWith('Spawn 7 is cut off'))).toBe(true);
    expect(e.length).toBe(3);
  });

  it('needs enough spawns for Free for All', () => {
    const f = newMapFile();
    f.dmSpawns = f.dmSpawns.slice(0, 2);
    expect(errors(f).some(m => m.includes('at least'))).toBe(true);
    expect(modesFor(f)).toEqual(['tdm']);
  });

  it('flags ramps too steep to walk up', () => {
    const f = newMapFile();
    f.ramps.push({ min: [2, 2], max: [4, 4], axis: 'z', y0: 0, y1: 3, baseY: 0, color: '#777777' });
    expect(errors(f).some(m => m.startsWith('Ramp too steep'))).toBe(true);
    f.ramps[0] = { ...f.ramps[0], max: [4, 8], y1: 2 };
    expect(errors(f)).toEqual([]);
  });

  it('warns about awkward heights only between jump reach and full cover', () => {
    const at = (h: number) => {
      const f = newMapFile();
      f.blocks.push({ min: [6, 0, -8], max: [8, h, -6], color: '#777777', kind: 'cover' });
      return warns(f).filter(m => m.startsWith('Awkward height'));
    };
    expect(JUMP_REACH).toBeCloseTo(1.45, 2);
    expect(at(1.0)).toEqual([]);
    expect(at(1.4)).toEqual([]);
    expect(at(1.6).length).toBe(1);
    expect(at(2.0)).toEqual([]);
  });

  it('measures a box on a platform from the platform top', () => {
    const f = newMapFile();
    f.blocks.push({ min: [6, 0, -10], max: [12, 2, -4], color: '#777777', kind: 'floor' });
    f.blocks.push({ min: [8, 2, -8], max: [10, 3.6, -6], color: '#777777', kind: 'cover' }); // 1.6 on top of 2 m
    expect(warns(f).filter(m => m.startsWith('Awkward height')).length).toBe(1);
  });

  it.each([['Crucible', ARENA], ['Foundry', FOUNDRY], ['Tidewater', TIDEWATER], ['Lantern Yard', LANTERNYARD], ['Coralpoint', CORALPOINT]])(
    'built-in map %s imports, compiles and passes validation with no errors or warnings', (_n, def) => {
      const f = fromMapDef(def);
      expect(parseMapFile(serializeMapFile(f))).toEqual(f);
      const { def: out, issues } = validateMap(f);
      expect(out.nav.length).toBeGreaterThan(50);
      expect(issues.map(i => `${i.level}: ${i.msg} @ ${i.at?.join(',')}`)).toEqual([]);
    });

  it('a block reached from a neighbouring stair step or platform is not "awkward"', () => {
    const f = newMapFile();
    f.blocks.push({ min: [6, 0, -10], max: [10, 1.2, -6], color: '#777777', kind: 'floor' }); // 1.2 m platform (jumpable)
    f.blocks.push({ min: [10, 0, -10], max: [12, 1.6, -6], color: '#777777', kind: 'cover' }); // 1.6 m, but only 0.4 above the platform
    expect(warns(f).filter(m => m.startsWith('Awkward height'))).toEqual([]);
  });
});

describe('map store', () => {
  it('saves, lists, renames to unique ids and removes', () => {
    const kv = memory(), store = new MapStore(kv);
    const a = store.save(newMapFile('Dust Box'));
    const b = store.save(newMapFile('Dust Box'));
    expect(a.id).toBe(`${CUSTOM_PREFIX}dust-box`);
    expect(b.id).toBe(`${CUSTOM_PREFIX}dust-box-2`);
    const edited = { ...a.file, sky: '#000000' };
    store.save(edited, a.id);
    expect(store.list().length).toBe(2);
    expect(store.get(a.id)?.file.sky).toBe('#000000');
    store.remove(b.id);
    expect(store.list().map(m => m.id)).toEqual([a.id]);
  });

  it('skips corrupt entries and survives garbage storage', () => {
    const kv = memory(), store = new MapStore(kv);
    store.save(newMapFile('Good'));
    const raw = JSON.parse(kv.data.get(EDITOR.storageKey)!) as unknown[];
    raw.push({ id: 'custom-bad', file: { format: 'nope' } }, { id: 'foundry', file: newMapFile() }, 42);
    kv.data.set(EDITOR.storageKey, JSON.stringify(raw));
    expect(store.list().map(m => m.file.name)).toEqual(['Good']);
    kv.data.set(EDITOR.storageKey, '{{{');
    expect(store.list()).toEqual([]);
  });

  it('saved maps appear in the TDM / FFA map lists and compile only when played', () => {
    const store = new MapStore(memory());
    const saved = store.save(newMapFile('Menu Test'));
    const entry = customEntry(saved);
    setCustomMaps([entry]);
    try {
      expect(mapsForMode('ffa').some(m => m.id === saved.id)).toBe(true);
      expect(mapsForMode('spike').some(m => m.id === saved.id)).toBe(false);
      expect(entry.card?.name).toBe('Menu Test');
      expect(entry.def.nav.length).toBeGreaterThan(50);
      expect(entry.def).toBe(entry.def); // cached
    } finally { setCustomMaps([]); }
  });
});
