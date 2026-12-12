/**
 * Registry of the maps the player can pick. MATCH_MAPS are the 5v5 spike maps
 * (the first entry is the default); SMALL_MAPS are the compact deathmatch
 * arenas listed for Team Deathmatch and Free for All. Online 1v1 and training
 * always use Crucible (arena.ts), which is not listed here.
 */
import type { MapDef } from '../MapTypes';
import type { GameMode } from '../../core/matchConfig';
import { FOUNDRY } from './foundry';
import { TIDEWATER } from './tidewater';
import { LANTERNYARD } from './lanternyard';
import { CORALPOINT } from './coralpoint';
import { SKYDECK } from './skydeck';

/** A selectable map. */
export interface MatchMapEntry {
  /** Stable id stored in settings and accepted by ?map=. */
  id: string;
  def: MapDef;
  /** One-line description for the menu. */
  blurb: string;
  /** Size class: large = 5v5 spike map, small = deathmatch arena. Absent = large. */
  size?: 'large' | 'small';
  /** Modes this map is listed for. Absent = ['spike']. */
  modes?: readonly GameMode[];
  /** Made in the map editor and stored in this browser only (not offered online). */
  custom?: boolean;
  /** Name and colours for the menu card without building `def` (editor maps compile lazily). */
  card?: { name: string; sky: string; fog: string };
}

/** Maps from the in-browser editor (src/editor), registered at startup and after each save. */
const CUSTOM_MAPS: MatchMapEntry[] = [];

/** Replaces the registered editor maps. */
export function setCustomMaps(entries: readonly MatchMapEntry[]): void {
  CUSTOM_MAPS.length = 0;
  CUSTOM_MAPS.push(...entries);
}

export const MATCH_MAPS: readonly MatchMapEntry[] = [
  { id: 'foundry', def: FOUNDRY, blurb: 'Industrial yards, long A lane, straight mid' },
  { id: 'tidewater', def: TIDEWATER, blurb: 'Sunset harbour, container quay, terraced plaza' },
];

/** Small maps for the instant-respawn modes. The first entry is the default. */
export const SMALL_MAPS: readonly MatchMapEntry[] = [
  { id: 'lanternyard', def: LANTERNYARD, blurb: 'Dusk night-market courtyard, roofed pagoda, tea decks', size: 'small', modes: ['tdm', 'ffa'] },
  { id: 'coralpoint', def: CORALPOINT, blurb: 'Beach-club terrace, cabana roof, diving decks', size: 'small', modes: ['tdm', 'ffa'] },
  { id: 'skydeck', def: SKYDECK, blurb: 'Compact rooftop for 1v1 / 2v1: lift-house high ground, timber decks', size: 'small', modes: ['tdm', 'ffa'] },
];

/** Id of the default 5v5 map. */
export const DEFAULT_MATCH_MAP = MATCH_MAPS[0].id;

/** The 5v5 map with this id (case-insensitive), or the default one for unknown ids. */
export function matchMap(id: string | null | undefined): MatchMapEntry {
  const key = (id ?? '').toLowerCase();
  return MATCH_MAPS.find((m) => m.id === key) ?? CUSTOM_MAPS.find((m) => m.id === key && m.modes?.includes('spike')) ?? MATCH_MAPS[0];
}

/** Every map listed for `mode` (spike → MATCH_MAPS, tdm / ffa → SMALL_MAPS, others → none). */
export function mapsForMode(mode: GameMode): readonly MatchMapEntry[] {
  return [...MATCH_MAPS, ...SMALL_MAPS, ...CUSTOM_MAPS].filter((m) => (m.modes ?? ['spike']).includes(mode));
}

/** The map with this id listed for `mode`, or that mode's first map for unknown ids. */
export function mapForMode(mode: GameMode, id: string | null | undefined): MatchMapEntry {
  const list = mapsForMode(mode);
  const key = (id ?? '').toLowerCase();
  return list.find((m) => m.id === key) ?? list[0] ?? MATCH_MAPS[0];
}
