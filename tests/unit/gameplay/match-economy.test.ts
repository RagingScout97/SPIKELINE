// MatchController + Economy integration (headless): round income, loadout
// carry-over, death resets, bot buying and the half-time reset.
import { describe, expect, it } from 'vitest';
import { FOUNDRY } from '../../../src/map/maps/foundry';
import { EventBus } from '../../../src/core/EventBus';
import type { GameEvents } from '../../../src/core/events';
import { makeRng } from '../../../src/utils/rng';
import { ShootingSystem } from '../../../src/weapons/ShootingSystem';
import { Combatant } from '../../../src/entities/Combatant';
import { CollisionWorld, MASK } from '../../../src/physics/CollisionWorld';
import { MatchController } from '../../../src/gameplay/MatchController';
import { ECONOMY } from '../../../src/data/economy';
import { RULES } from '../../../src/data/rules';

function setup(seed = 3) {
  const world = new CollisionWorld();
  for (const b of FOUNDRY.blocks) world.addBox({ x: b.min[0], y: b.min[1], z: b.min[2] }, { x: b.max[0], y: b.max[1], z: b.max[2] }, b.mask ?? MASK.ALL);
  for (const r of FOUNDRY.ramps) world.addRamp({ minX: r.min[0], minZ: r.min[1], maxX: r.max[0], maxZ: r.max[1], axis: r.axis, y0: r.y0, y1: r.y1, baseY: r.baseY });
  const bus = new EventBus<GameEvents>();
  const rng = makeRng(seed);
  const all: Combatant[] = [];
  let nextId = 1;
  const shooting = new ShootingSystem(world, bus, rng, () => all);
  const m = new MatchController(bus, world, shooting, FOUNDRY, rng, {
    createCombatant: (name, team, isPlayer) => { const c = new Combatant(nextId++, name, team, isPlayer, 100); all.push(c); return c; },
  });
  m.start();
  return { m, shooting, all };
}

/** Kills every member of the squad's current side (attributed to `killer`). */
function wipe(ctx: ReturnType<typeof setup>, squad: 0 | 1, killer: Combatant) {
  for (const c of ctx.m.players) if (c.squad === squad && c.alive) ctx.shooting.applyDamage(killer, c, 999, 'head', 1, 'rifle');
}

/** Steps the match until the given phase (bounded). */
function until(m: MatchController, phase: string, maxSeconds = 30) {
  for (let t = 0; t < maxSeconds && m.phase !== phase; t += 1 / 30) m.update(1 / 30);
  expect(m.phase).toBe(phase);
}

describe('match economy', () => {
  it('round 1 is a pistol round: starting credits, no primaries, no armour', () => {
    const { m } = setup();
    expect(m.phase).toBe('buy');
    expect(m.pistolRound).toBe(true);
    for (const c of m.players) {
      expect(c.loadout.primary).toBeNull();
      expect(['pistol', 'revolver', 'machinepistol']).toContain(c.loadout.secondary?.def.id); // bots may buy the Magnum or Wasp
      // Bots may have spent their 800 on light armour and ability charges; the human has not.
      expect(m.economy.get(c.id)).toBeGreaterThanOrEqual(0);
      expect(m.economy.get(c.id)).toBeLessThanOrEqual(ECONOMY.startCredits);
      if (c.isPlayer) expect(m.economy.get(c.id)).toBe(ECONOMY.startCredits);
    }
  });

  it('the human can buy during the buy phase but not once the round is live', () => {
    const { m } = setup();
    expect(m.buy(m.human, 'light')).toBe('ok');
    expect(m.economy.get(m.human.id)).toBe(ECONOMY.startCredits - 400);
    m.rounds.skipBuy();
    m.update(1 / 30);
    expect(m.buy(m.human, 'light')).toBe('closed');
  });

  it('round income is paid, survivors keep their guns, the dead restart with a pistol', () => {
    const ctx = setup();
    const { m } = ctx;
    m.economy.add(m.human.id, 5000);
    expect(m.buy(m.human, 'rifle')).toBe('ok');
    const enemy = m.players.find(c => c.squad === 1)!;
    m.economy.add(enemy.id, 5000);
    expect(m.buy(enemy, 'smg')).toBe('ok');
    m.rounds.skipBuy();
    m.update(1 / 30);
    const before = m.economy.get(m.human.id);
    wipe(ctx, 1, m.human); // human's squad wins by elimination, human gets 5 kills
    until(m, 'roundEnd');
    expect(m.economy.get(m.human.id)).toBe(before + 5 * ECONOMY.killReward + ECONOMY.winReward);
    until(m, 'buy', RULES.roundEndTime + 2);
    expect(m.rounds.round).toBe(2);
    expect(m.human.loadout.primary?.def.id).toBe('rifle'); // survived → kept
    expect(enemy.loadout.primary?.def.id === 'smg').toBe(false); // died → lost it
  });

  it('bots buy rifles once their squad can afford it', () => {
    const ctx = setup();
    const { m } = ctx;
    // Give squad 1 plenty of money, then start round 2.
    for (const c of m.players) if (c.squad === 1) m.economy.add(c.id, 4000);
    m.rounds.skipBuy(); m.update(1 / 30);
    wipe(ctx, 0, m.players.find(c => c.squad === 1)!);
    until(m, 'roundEnd');
    until(m, 'buy', RULES.roundEndTime + 2);
    const rich = m.players.filter(c => c.squad === 1 && !c.isPlayer);
    expect(rich.filter(c => c.loadout.primary).length).toBeGreaterThanOrEqual(4);
    expect(rich.every(c => c.health.armor > 0)).toBe(true);
  });

  it('second half starts over: credits reset and loadouts cleared', () => {
    const ctx = setup();
    const { m } = ctx;
    for (let r = 0; r < RULES.halfLength; r++) {
      m.rounds.skipBuy(); m.update(1 / 30);
      wipe(ctx, 1, m.human);
      until(m, 'roundEnd');
      until(m, 'buy', RULES.roundEndTime + 2);
    }
    expect(m.rounds.round).toBe(RULES.halfLength + 1);
    expect(m.pistolRound).toBe(true);
    expect(m.human.team).toBe('defenders');
    expect(m.human.loadout.primary).toBeNull();
    expect(m.economy.get(m.human.id)).toBe(ECONOMY.startCredits);
  });
});
