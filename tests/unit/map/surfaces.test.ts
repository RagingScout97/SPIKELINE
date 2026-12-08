import { describe, expect, it } from 'vitest';
import { surfacePixels } from '../../../src/map/surfaces';
import { blockSurface } from '../../../src/map/MapBuilder';
import { SURFACES, DEFAULT_RAMP_SURFACE, type SurfaceMat } from '../../../src/data/surfaces';
import { newMapFile, parseMapFile, serializeMapFile, compileMap } from '../../../src/editor/mapFile';
import { ARENA } from '../../../src/map/maps/arena';
import { CORALPOINT } from '../../../src/map/maps/coralpoint';
import { FOUNDRY } from '../../../src/map/maps/foundry';
import { LANTERNYARD } from '../../../src/map/maps/lanternyard';
import { TIDEWATER } from '../../../src/map/maps/tidewater';

const MATS = Object.keys(SURFACES) as Exclude<SurfaceMat, 'plain'>[];
const N = 128;

describe('surface textures', () => {
  it.each(MATS)('%s: values in range, not flat, deterministic', (m) => {
    const a = surfacePixels(m, N), b = surfacePixels(m, N);
    expect(a).toEqual(b);
    let sum = 0, sq = 0;
    for (const v of a) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); sum += v; sq += v * v; }
    const mean = sum / a.length, std = Math.sqrt(sq / a.length - mean * mean);
    expect(std).toBeGreaterThan(0.02);
    expect(mean).toBeGreaterThan(0.45);
  });

  it.each(MATS)('%s: tiles seamlessly (wrap edges no harsher than the inside)', (m) => {
    const px = surfacePixels(m, N);
    const at = (x: number, y: number) => px[y * N + x];
    let inner = 0, wrapX = 0, wrapY = 0;
    for (let i = 0; i < N; i++) {
      inner += Math.abs(at(N / 2, i) - at(N / 2 - 1, i)) + Math.abs(at(i, N / 2) - at(i, N / 2 - 1));
      wrapX += Math.abs(at(0, i) - at(N - 1, i));
      wrapY += Math.abs(at(i, 0) - at(i, N - 1));
    }
    inner /= 2;
    // Grout / seams may sit on the wrap line, so allow a margin over a typical interior column.
    expect(wrapX).toBeLessThan(inner * 3 + N * 0.12);
    expect(wrapY).toBeLessThan(inner * 3 + N * 0.12);
  });
});

describe('surface assignment', () => {
  it.each([['Crucible', ARENA], ['Foundry', FOUNDRY], ['Tidewater', TIDEWATER], ['Lantern Yard', LANTERNYARD], ['Coralpoint', CORALPOINT]])(
    '%s has no plain (untextured) surfaces except glass', (_n, def) => {
      const plain = def.blocks.filter(b => b.kind !== 'glass' && blockSurface(def, b) === 'plain');
      expect(plain).toEqual([]);
      expect(def.ramps.filter(r => (r.mat ?? DEFAULT_RAMP_SURFACE) === 'plain')).toEqual([]);
    });

  it('each built-in map picks its own look (themes differ)', () => {
    const looks = new Set([ARENA, FOUNDRY, TIDEWATER, LANTERNYARD, CORALPOINT].map(d => JSON.stringify(d.surfaces)));
    expect(looks.size).toBe(5);
  });

  it('a block material overrides the map theme, which overrides the default', () => {
    expect(blockSurface({}, { kind: 'floor' })).toBe('concrete');
    expect(blockSurface({ surfaces: { floor: 'sand' } }, { kind: 'floor' })).toBe('sand');
    expect(blockSurface({ surfaces: { floor: 'sand' } }, { kind: 'floor', mat: 'metal' })).toBe('metal');
  });

  it('map files keep valid materials, drop unknown ones, and pass the theme to the built map', () => {
    const f = newMapFile();
    f.blocks[0].mat = 'brick';
    f.ramps.push({ min: [2, 2], max: [4, 8], axis: 'z', y0: 0, y1: 2, baseY: 0, color: '#777777', mat: 'metal' });
    f.surfaces = { floor: 'tiles' };
    const raw = JSON.parse(serializeMapFile(f)) as { blocks: { mat?: string }[]; surfaces: Record<string, string> };
    raw.blocks[1].mat = 'lava';
    raw.surfaces.wall = 'chocolate';
    const p = parseMapFile(JSON.stringify(raw));
    expect(p.blocks[0].mat).toBe('brick');
    expect(p.blocks[1].mat).toBeUndefined();
    expect(p.ramps[0].mat).toBe('metal');
    expect(p.surfaces).toEqual({ floor: 'tiles' });
    expect(compileMap(p).surfaces).toEqual({ floor: 'tiles' });
  });
});
