/**
 * Headless 5v5 on Foundry: 10 bots (directors + controllers) play one round per
 * seed with the real Movement, WeaponInstance, ShootingSystem and SpikeSystem.
 * Proves bots fight, push sites, plant, never get stuck or leave the map.
 */
import { describe, expect, it } from 'vitest';
import { setBotDifficulty } from '../../../src/data/bots';
import { FOUNDRY } from '../../../src/map/maps/foundry';
import { simulate as simOn } from './simHarness';

const simulate = (seed: number) => simOn(seed, FOUNDRY);

describe('Bot 5v5 simulation (Foundry)', () => {
  const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
  const seeds = env.SIM_SEEDS ? env.SIM_SEEDS.split(',').map(Number) : [1, 2, 3, 4];
  // Team-tactics checks, tuned with full-skill aim (Hard). Normal/easy are covered by deathmatch + skill tests.
  setBotDifficulty('hard');
  const results = seeds.map(simulate);
  setBotDifficulty('normal');
  for (const r of results) {
    console.log(`seed ${r.seed}: ${r.winner ?? 'none'} by ${r.reason} at ${r.time}s, kills=${r.kills}, target=${r.target}, planted=${r.planted ?? '-'}, ai=${r.aiMs.toFixed(3)}ms/frame` +
      (r.stuck.length ? ` STUCK ${r.stuck.join(' ')}` : '') + (r.outOfMap.length ? ` OUT ${r.outOfMap.join(' ')}` : ''));
  }

  it('every round produces kills and a result', () => {
    for (const r of results) {
      expect(r.kills, `seed ${r.seed}`).toBeGreaterThan(0);
      expect(r.winner, `seed ${r.seed}`).not.toBeNull();
    }
  });

  it('no bot stays stuck in a moving state', () => {
    for (const r of results) expect(r.stuck, `seed ${r.seed}`).toEqual([]);
  });

  it('bots stay inside the map and never inside a collider', () => {
    for (const r of results) expect(r.outOfMap, `seed ${r.seed}`).toEqual([]);
  });

  it('attackers push sites: plant or eliminate in at least half the seeds, and plant at least once', () => {
    const pushed = results.filter((r) => r.planted !== null || (r.winner === 'attackers' && r.reason === 'elimination'));
    expect(pushed.length).toBeGreaterThanOrEqual(Math.ceil(results.length / 2));
    expect(results.some((r) => r.planted !== null)).toBe(true);
  });

  it('AI stays well under the 2 ms frame budget', () => {
    for (const r of results) expect(r.aiMs, `seed ${r.seed}`).toBeLessThan(2);
  });
});
