/**
 * Which maps the menu offers for a mode: the registry's mapsForMode (spike →
 * the big 5v5 maps, tdm / ffa → the small maps). Modes the registry lists no
 * map for (1v1, training: always Crucible) fall back to Crucible.
 */
import { mapsForMode as registryMaps, type MatchMapEntry } from '../map/maps';
import { ARENA } from '../map/maps/arena';
import type { GameMode } from '../core/matchConfig';

/** A map card in the menu. */
export interface MapChoice {
  id: string;
  name: string;
  blurb: string;
  sky: string;
  fog: string;
}

const CRUCIBLE: MapChoice = { id: 'arena', name: ARENA.name, blurb: 'Compact symmetrical arena, three lanes', sky: ARENA.skyColor, fog: ARENA.fogColor };

const toChoice = (m: MatchMapEntry): MapChoice => m.card
  ? { id: m.id, name: m.card.name, blurb: m.blurb, sky: m.card.sky, fog: m.card.fog }
  : { id: m.id, name: m.def.name, blurb: m.blurb, sky: m.def.skyColor, fog: m.def.fogColor };

/** Maps valid for a mode (never empty). `lookup` is injectable for tests. */
export function mapsForMode(mode: GameMode, lookup: (m: GameMode) => readonly MatchMapEntry[] = registryMaps): MapChoice[] {
  const list = lookup(mode).map(toChoice);
  return list.length ? list : [CRUCIBLE];
}
