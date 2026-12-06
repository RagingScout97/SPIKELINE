/**
 * Registry of the 5v5 maps the player can pick from the main menu. The first
 * entry is the default. Online 1v1 always uses Crucible (arena.ts) and is not
 * listed here.
 */
import type { MapDef } from '../MapTypes';
import { FOUNDRY } from './foundry';
import { TIDEWATER } from './tidewater';

/** A selectable 5v5 map. */
export interface MatchMapEntry {
  /** Stable id stored in settings and accepted by ?map=. */
  id: string;
  def: MapDef;
  /** One-line description for the menu. */
  blurb: string;
}

export const MATCH_MAPS: readonly MatchMapEntry[] = [
  { id: 'foundry', def: FOUNDRY, blurb: 'Industrial yards, long A lane, straight mid' },
  { id: 'tidewater', def: TIDEWATER, blurb: 'Sunset harbour, container quay, terraced plaza' },
];

/** Id of the default 5v5 map. */
export const DEFAULT_MATCH_MAP = MATCH_MAPS[0].id;

/** The 5v5 map with this id (case-insensitive), or the default one for unknown ids. */
export function matchMap(id: string | null | undefined): MatchMapEntry {
  const key = (id ?? '').toLowerCase();
  return MATCH_MAPS.find((m) => m.id === key) ?? MATCH_MAPS[0];
}
