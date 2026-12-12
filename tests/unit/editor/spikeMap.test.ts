/**
 * A 5v5 Spike map built only with the editor's operations (no hand-made nav) gets
 * auto entrances ("choke" tags), is listed for Spike, and bots play full rounds on it.
 */
import { describe, expect, it } from 'vitest';
import { canSpike, compileMap, modesFor, newMapFile, validateMap, type MapFile } from '../../../src/editor/mapFile';
import { place } from '../../../src/editor/ops';
import { setBotDifficulty } from '../../../src/data/bots';
import { simulate } from '../ai/simHarness';

/** Full-round bot simulations take ~2 s alone; allow for a loaded machine. */
const SIM_TIMEOUT_MS = 30_000;

/** Two sites (A west, B east), a mid wall with three doors, crates, 5 spawns per team. */
function spikeMap(): MapFile {
  const f = newMapFile('Yard Two', 30);
  f.bounds = { min: [-30, -40], max: [30, 40] };
  f.blocks = [];
  f.dmSpawns = [];
  f.spawns = { attackers: [], defenders: [] };
  // Mid wall at z = 0 with doors at x = −18, 0, 18 (4 m wide).
  for (const [x0, x1] of [[-30, -20], [-16, -2], [2, 16], [20, 30]]) f.blocks.push({ min: [x0, 0, -0.5], max: [x1, 4, 0.5], color: '#8a8f99', kind: 'wall' });
  // Sites with some cover.
  place(f, 'siteA', -18, 0, 24);
  place(f, 'siteB', 18, 0, 24);
  for (const [x, z] of [[-20, 22], [-15, 26], [16, 22], [21, 26], [-6, 12], [6, 12], [0, -14]]) place(f, 'cover', x, 0, z);
  for (let i = 0; i < 5; i++) {
    place(f, 'att', -8 + i * 4, 0, -35);
    place(f, 'def', -8 + i * 4, 0, 35);
    place(f, 'dm', -24 + i * 12, 0, i % 2 ? -20 : 20);
  }
  return f;
}

describe('editor spike map', () => {
  it('validates cleanly and is offered for Spike, TDM and FFA', () => {
    const f = spikeMap();
    expect(validateMap(f).issues.filter(i => i.level === 'error')).toEqual([]);
    expect(canSpike(f)).toBe(true);
    expect(modesFor(f)).toEqual(['tdm', 'ffa', 'spike']);
  });

  it('tags a main entrance for each site, and a second one when another route exists', () => {
    const def = compileMap(spikeMap());
    const chokes = def.nav.filter(n => n.tags?.includes('choke'));
    for (const s of def.sites) {
      const c = [(s.min[0] + s.max[0]) / 2, (s.min[1] + s.max[1]) / 2];
      const near = chokes.filter(n => Math.hypot(n.pos[0] - c[0], n.pos[2] - c[1]) <= 12.01);
      expect(near.length, `site ${s.id}`).toBeGreaterThanOrEqual(2);
    }
    expect(def.nav.some(n => n.tags?.includes('siteA'))).toBe(true);
    expect(def.nav.some(n => n.tags?.includes('attackerSpawn'))).toBe(true);
  });

  it('needs 5 spawns per team for Spike', () => {
    const f = spikeMap();
    f.spawns.defenders.pop();
    expect(canSpike(f)).toBe(false);
    expect(validateMap(f).issues.some(i => i.msg.startsWith('5v5 Spike needs'))).toBe(true);
  });

  it('bots play full rounds on it: kills, a result, nobody stuck or out of the map', () => {
    const def = compileMap(spikeMap());
    setBotDifficulty('hard');
    const results = [1, 2, 3].map(seed => simulate(seed, def));
    setBotDifficulty('normal');
    for (const r of results) {
      console.log(`yard seed ${r.seed}: ${r.winner} by ${r.reason} at ${r.time}s kills=${r.kills} planted=${r.planted ?? '-'}`);
      expect(r.kills).toBeGreaterThan(0);
      expect(r.winner).not.toBeNull();
      expect(r.stuck).toEqual([]);
      expect(r.outOfMap).toEqual([]);
      expect(r.aiMs).toBeLessThan(2);
    }
  }, SIM_TIMEOUT_MS);
});
