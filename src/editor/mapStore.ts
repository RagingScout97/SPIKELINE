/**
 * Saved editor maps in localStorage, and their registry entries (so custom maps
 * show up in the menu for Team Deathmatch / Free for All). Storage is injected
 * for tests. Design: Stage 6 CP5.
 */
import { EDITOR } from '../data/editor';
import type { MapDef } from '../map/MapTypes';
import type { MatchMapEntry } from '../map/maps';
import { compileMap, modesFor, parseMapFile, serializeMapFile, type MapFile } from './mapFile';

/** One saved map. `id` is stable (used by ?map= and the menu). */
export interface SavedMap { id: string; file: MapFile; updated: number }

type KV = Pick<Storage, 'getItem' | 'setItem'>;

/** Prefix of every editor map id, so they never clash with the built-in maps. */
export const CUSTOM_PREFIX = 'custom-';

const slug = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'map';

export class MapStore {
  constructor(private kv: KV | null) {}

  /** Every saved map (bad entries are skipped). */
  list(): SavedMap[] {
    let raw: unknown;
    try { raw = JSON.parse(this.kv?.getItem(EDITOR.storageKey) ?? '[]'); } catch { return []; }
    if (!Array.isArray(raw)) return [];
    const out: SavedMap[] = [];
    for (const r of raw) {
      try {
        const e = r as { id?: unknown; file?: unknown; updated?: unknown };
        if (typeof e.id !== 'string' || !e.id.startsWith(CUSTOM_PREFIX)) continue;
        out.push({ id: e.id, file: parseMapFile(JSON.stringify(e.file)), updated: Number(e.updated) || 0 });
      } catch { /* skip a corrupt entry */ }
    }
    return out;
  }

  get(id: string): SavedMap | null { return this.list().find(m => m.id === id) ?? null; }

  /** Saves `file` under `id` (or a new id from its name). Returns the stored entry. */
  save(file: MapFile, id?: string): SavedMap {
    const all = this.list();
    let key = id && id.startsWith(CUSTOM_PREFIX) ? id : '';
    if (!key) {
      const base = CUSTOM_PREFIX + slug(file.name);
      key = base;
      for (let i = 2; all.some(m => m.id === key); i++) key = `${base}-${i}`;
    }
    const entry: SavedMap = { id: key, file: parseMapFile(serializeMapFile(file)), updated: Date.now() };
    const i = all.findIndex(m => m.id === key);
    if (i >= 0) all[i] = entry; else all.push(entry);
    this.write(all);
    return entry;
  }

  remove(id: string): void { this.write(this.list().filter(m => m.id !== id)); }

  private write(all: SavedMap[]): void {
    try { this.kv?.setItem(EDITOR.storageKey, JSON.stringify(all)); } catch { /* storage full / private mode */ }
  }
}

/** A registry entry for a saved map; the MapDef (nav generation) is built on first use. */
export function customEntry(m: SavedMap): MatchMapEntry {
  let def: MapDef | null = null;
  return {
    id: m.id,
    get def(): MapDef { return (def ??= compileMap(m.file)); },
    blurb: 'Custom map (map editor)',
    size: 'small',
    modes: modesFor(m.file),
    custom: true,
    card: { name: m.file.name, sky: m.file.sky, fog: m.file.fog },
  };
}
