// Foundry wall dressing: every long exposed wall gets structure, wherever it is on the map.
import { describe, expect, it } from 'vitest';
import { FOUNDRY } from '../../../src/map/maps/foundry';
import type { MapPropDef } from '../../../src/map/MapTypes';

const props = FOUNDRY.props ?? [];
/** Dressing props whose position falls in x0..x1, z0..z1. */
const within = (x0: number, x1: number, z0: number, z1: number, kinds: MapPropDef['kind'][]) =>
  props.filter(p => kinds.includes(p.kind) && p.pos[0] >= x0 && p.pos[0] <= x1 && p.pos[2] >= z0 && p.pos[2] <= z1);

describe('foundry dressing', () => {
  it('dresses both A Long walls along their whole length, including negative coordinates', () => {
    // A Long runs z -44..13 between walls at x = 42 and x = 50.
    for (const wallX of [42, 50]) {
      const south = within(wallX - 0.5, wallX + 0.5, -44, -5, ['deco', 'window', 'ac']);
      const north = within(wallX - 0.5, wallX + 0.5, 0, 13, ['deco', 'window', 'ac']);
      expect(south.length).toBeGreaterThan(5);
      expect(north.length).toBeGreaterThan(2);
    }
  });

  it('dresses the west half of the map as much as the east half', () => {
    const west = props.filter(p => p.kind === 'window' && p.pos[0] < 0).length;
    const east = props.filter(p => p.kind === 'window' && p.pos[0] > 0).length;
    expect(west).toBeGreaterThan(east * 0.6);
  });
});
