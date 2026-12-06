// Menu map lists per mode (ui/menuMaps.ts): big maps for spike, small maps for TDM/FFA, Crucible otherwise.
import { describe, expect, it } from 'vitest';
import { mapsForMode } from '../../../src/ui/menuMaps';
import { MATCH_MAPS, SMALL_MAPS } from '../../../src/map/maps';

describe('menu mapsForMode', () => {
  it('spike lists the 5v5 maps', () => {
    expect(mapsForMode('spike').map(m => m.id)).toEqual(MATCH_MAPS.map(m => m.id));
  });
  it('tdm / ffa list the small maps only', () => {
    for (const mode of ['tdm', 'ffa'] as const) expect(mapsForMode(mode).map(m => m.id)).toEqual(SMALL_MAPS.map(m => m.id));
  });
  it('modes without listed maps (1v1, training) or an empty registry fall back to Crucible', () => {
    expect(mapsForMode('duel')).toEqual([expect.objectContaining({ id: 'arena', name: 'Crucible' })]);
    expect(mapsForMode('tdm', () => [])[0].id).toBe('arena');
  });
});
