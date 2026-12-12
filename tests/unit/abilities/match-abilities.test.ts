// Full headless rounds with every agent in play: bots cast abilities, nothing
// throws, entities are cleaned up between rounds, and every ability has a behaviour.
import { describe, expect, it } from 'vitest';
import { FOUNDRY } from '../../../src/map/maps/foundry';
import { EventBus } from '../../../src/core/EventBus';
import type { GameEvents } from '../../../src/core/events';
import { makeRng } from '../../../src/utils/rng';
import { ShootingSystem } from '../../../src/weapons/ShootingSystem';
import { Combatant } from '../../../src/entities/Combatant';
import { CollisionWorld, MASK } from '../../../src/physics/CollisionWorld';
import { MatchController } from '../../../src/gameplay/MatchController';
import { AGENTS } from '../../../src/data/agents';
import { getKind } from '../../../src/abilities/registry';
import '../../../src/abilities/kinds';

/** Full-round bot simulations take ~2 s alone; allow for a loaded machine. */
const SIM_TIMEOUT_MS = 30_000;

function setup(seed: number) {
  const world = new CollisionWorld();
  for (const b of FOUNDRY.blocks) world.addBox({ x: b.min[0], y: b.min[1], z: b.min[2] }, { x: b.max[0], y: b.max[1], z: b.max[2] }, b.mask ?? MASK.ALL);
  for (const r of FOUNDRY.ramps) world.addRamp({ minX: r.min[0], minZ: r.min[1], maxX: r.max[0], maxZ: r.max[1], axis: r.axis, y0: r.y0, y1: r.y1, baseY: r.baseY });
  const bus = new EventBus<GameEvents>();
  const rng = makeRng(seed);
  const all: Combatant[] = [];
  let id = 1;
  const shooting = new ShootingSystem(world, bus, rng, () => all);
  const m = new MatchController(bus, world, shooting, FOUNDRY, rng, {
    createCombatant: (n, t, p) => { const c = new Combatant(id++, n, t, p, 100); all.push(c); return c; },
  });
  const casts = new Map<string, number>();
  bus.on('ability', e => { if (e.phase === 'cast' && e.id !== m.human.id) casts.set(e.abilityId, (casts.get(e.abilityId) ?? 0) + 1); });
  return { m, casts, world };
}

describe('abilities in a real match', () => {
  it('every ability definition has a registered behaviour', () => {
    const missing = AGENTS.flatMap(a => a.abilities).filter(d => !getKind(d.kind)).map(d => d.kind);
    expect(missing).toEqual([]);
  });

  it('bots use their abilities across several rounds without errors, and entities are cleared each round', () => {
    const { m, casts, world } = setup(11);
    const baseBoxes = world.boxes.length;
    m.start('phantom');
    // Rich bots so they can buy charges.
    for (let round = 0; round < 3; round++) {
      for (const c of m.players) m.economy.add(c.id, 3000);
      m.rounds.skipBuy();
      m.update(1 / 30);
      expect(m.phase).toBe('live');
      for (let t = 0; t < 140 && m.phase !== 'buy'; t += 1 / 30) {
        m.update(1 / 30);
        if (m.phase === 'roundEnd') { for (let k = 0; k < 30 * 8 && m.phase === 'roundEnd'; k++) m.update(1 / 30); }
      }
      expect(m.phase === 'buy' || m.phase === 'matchEnd').toBe(true);
      // New round: no leftover ability entities except ult orbs, and no leftover colliders.
      expect(m.abilities.entities.filter(e => e.kind !== 'ultOrb')).toHaveLength(0);
      expect(world.boxes.length).toBe(baseBoxes);
    }
    const total = [...casts.values()].reduce((a, b) => a + b, 0);
    expect(total).toBeGreaterThanOrEqual(6);
    expect(casts.size).toBeGreaterThanOrEqual(4); // several different abilities, not one spammed
  }, SIM_TIMEOUT_MS);
});
