import { describe, expect, it } from 'vitest';
import { newMapFile, validateMap } from '../../../src/editor/mapFile';
import { boundsOf, duplicate, exists, moveBy, place, remove, rotate90 } from '../../../src/editor/ops';

/** Which way a ramp climbs: '+z', '-z', '+x' or '-x'. */
const uphill = (r: { axis: 'x' | 'z'; y0: number; y1: number }) => `${r.y1 > r.y0 ? '+' : '-'}${r.axis}`;

describe('editor ops', () => {
  it('places each piece resting on the given height, centred on the click', () => {
    const f = newMapFile();
    const crate = place(f, 'cover', 4, 0, 6);
    expect(boundsOf(f, crate)).toEqual({ min: [3, 0, 5], max: [5, 1, 7] });
    const plat = place(f, 'platform', 0, 1, 0);
    expect(boundsOf(f, plat).min[1]).toBe(1);
    const ramp = place(f, 'ramp', 0, 0, 0);
    expect(f.ramps[ramp.i]).toEqual(expect.objectContaining({ axis: 'z', y0: 0, y1: 2.5, baseY: 0 }));
    expect(f.ramps[ramp.i].stairs).toBeUndefined();
    expect(f.ramps[place(f, 'stairs', 0, 0, 0).i].stairs).toBeGreaterThan(4);
    const orb = place(f, 'orb', 2, 0, 2);
    expect(f.ultOrbs[orb.i]).toEqual([2, 0, 2]);
  });

  it('a placed site replaces the existing site with the same letter', () => {
    const f = newMapFile();
    place(f, 'siteA', 0, 0, 0);
    place(f, 'siteB', 10, 0, 0);
    place(f, 'siteA', -10, 0, 0);
    expect(f.sites.map(s => s.id)).toEqual(['A', 'B']);
    expect(f.sites[0].min[0]).toBe(-14);
  });

  it('rotating a ramp four times turns uphill +z → −x → −z → +x → +z and keeps its centre', () => {
    const f = newMapFile();
    const s = place(f, 'ramp', 2, 0, 3);
    const seen = [uphill(f.ramps[s.i])];
    for (let k = 0; k < 4; k++) { rotate90(f, s); seen.push(uphill(f.ramps[s.i])); }
    expect(seen).toEqual(['+z', '-x', '-z', '+x', '+z']);
    const r = f.ramps[s.i];
    expect([(r.min[0] + r.max[0]) / 2, (r.min[1] + r.max[1]) / 2]).toEqual([2, 3]);
    rotate90(f, s);
    expect(r.max[0] - r.min[0]).toBeCloseTo(6); // footprint swapped
  });

  it('moves, duplicates and deletes', () => {
    const f = newMapFile();
    const s = place(f, 'wall', 0, 0, 0);
    moveBy(f, s, 1.5, 0.5, -2);
    expect(boundsOf(f, s).min).toEqual([-1.5, 0.5, -2.25]);
    const copy = duplicate(f, s, 1)!;
    expect(boundsOf(f, copy).min).toEqual([-0.5, 0.5, -1.25]);
    const n = f.blocks.length;
    remove(f, copy);
    expect(f.blocks.length).toBe(n - 1);
    expect(exists(f, copy)).toBe(false);
    expect(duplicate(f, place(f, 'siteA', 0, 0, 0), 1)).toBeNull();
  });

  it('an orb placed on the floor counts as reachable', () => {
    const f = newMapFile();
    place(f, 'orb', -6, 0, 6);
    expect(validateMap(f).issues.filter(i => i.msg.startsWith('Orb'))).toEqual([]);
  });
});
