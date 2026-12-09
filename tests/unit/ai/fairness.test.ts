/**
 * Bot fairness (Stage 6 CP1): difficulty presets, no wallhack in deathmatch hunting,
 * spawn-protected players are invisible to bots, spawns an enemy can see are a last resort.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { BOT_SKILL, botSkill, setBotDifficulty } from '../../../src/data/bots';
import { DEATHMATCH } from '../../../src/data/deathmatch';
import { DeathmatchDirector } from '../../../src/ai/DeathmatchDirector';
import { BotNavigation } from '../../../src/ai/BotNavigation';
import type { BotContext } from '../../../src/ai/BotTypes';
import { EventBus } from '../../../src/core/EventBus';
import type { GameEvents } from '../../../src/core/events';
import { makeRng } from '../../../src/utils/rng';
import { ShootingSystem } from '../../../src/weapons/ShootingSystem';
import { Combatant, isHostile } from '../../../src/entities/Combatant';
import { DeathmatchController, pickSpawn } from '../../../src/gameplay/DeathmatchController';
import { SMALL_MAPS } from '../../../src/map/maps';
import { worldFromBlocks } from '../../../src/map/navgen';
import type { Vec3T } from '../../../src/map/MapTypes';
import type { TeamId } from '../../../src/data/teams';

const DT = 1 / 30;
afterEach(() => setBotDifficulty('normal'));

describe('bot difficulty presets', () => {
  it('easier presets react slower, miss wider and aim for the head less', () => {
    const [e, n, h] = [BOT_SKILL.easy, BOT_SKILL.normal, BOT_SKILL.hard];
    for (const [lo, hi] of [[e, n], [n, h]]) {
      expect(lo.reactionMin).toBeGreaterThan(hi.reactionMin);
      expect(lo.reactionMax).toBeGreaterThan(hi.reactionMax);
      expect(lo.reacquireReaction).toBeGreaterThan(hi.reacquireReaction);
      expect(lo.aimErrorBase).toBeGreaterThan(hi.aimErrorBase);
      expect(lo.aimErrorShrink).toBeLessThan(hi.aimErrorShrink);
      expect(lo.headAimChance).toBeLessThan(hi.headAimChance);
    }
  });

  it('defaults to normal and switches with setBotDifficulty', () => {
    expect(botSkill()).toBe(BOT_SKILL.normal);
    setBotDifficulty('easy');
    expect(botSkill()).toBe(BOT_SKILL.easy);
    setBotDifficulty('bogus' as never);
    expect(botSkill()).toBe(BOT_SKILL.easy);
  });
});

describe('deathmatch hunting (no wallhack)', () => {
  const map = SMALL_MAPS[0].def;
  const world = worldFromBlocks(map.blocks, map.ramps);
  const nav = new BotNavigation(map, world);

  it('without sightings or sounds a bot roams nav nodes and never heads for an unseen enemy', () => {
    const bot = new Combatant(1, 'bot', 'attackers', false, 100);
    const enemy = new Combatant(2, 'enemy', 'defenders', false, 100);
    bot.squad = 0; enemy.squad = 1;
    const n0 = nav.nodePos(0);
    bot.placeAt(n0.x, n0.y, n0.z, 0);
    const far = nav.nodePos(nav.size - 1);
    enemy.placeAt(far.x + 0.37, far.y, far.z + 0.41, 0); // off every node
    const ctx = { rng: makeRng(9), combatants: () => [bot, enemy] } as unknown as BotContext;
    const dir = new DeathmatchDirector(ctx, nav);
    const isNode = (p: { x: number; z: number }) => Array.from({ length: nav.size }, (_, i) => nav.nodePos(i)).some(q => Math.hypot(q.x - p.x, q.z - p.z) < 1e-6);
    for (let i = 0; i < 40; i++) {
      dir.update(DEATHMATCH.botRetarget[1] + 0.1);
      const goal = dir.planFor(bot).pos;
      expect(isNode(goal) || Math.hypot(goal.x - bot.pos.x, goal.z - bot.pos.z) < 1e-6).toBe(true);
    }
  });

  it('a reported sighting becomes the hunt goal', () => {
    const bot = new Combatant(1, 'bot', 'attackers', false, 100);
    const n0 = nav.nodePos(0);
    bot.placeAt(n0.x, n0.y, n0.z, 0);
    const ctx = { rng: makeRng(4), combatants: () => [bot] } as unknown as BotContext;
    const dir = new DeathmatchDirector(ctx, nav);
    const far = nav.nodePos(nav.size - 1);
    dir.reportEnemy(7, { x: far.x + 0.5, y: far.y, z: far.z }, true);
    dir.update(0.1);
    expect(dir.planFor(bot).pos).toMatchObject({ x: far.x + 0.5, z: far.z });
  });
});

describe('spawn protection vs bots', () => {
  it('bots do not target a spawn-protected player, and do once protection ends', () => {
    const map = SMALL_MAPS[0].def;
    const world = worldFromBlocks(map.blocks, map.ramps);
    const bus = new EventBus<GameEvents>();
    const rng = makeRng(21);
    const all: Combatant[] = [];
    let nextId = 1;
    const shooting = new ShootingSystem(world, bus, rng, () => all);
    const dm = new DeathmatchController(bus, world, shooting, map, rng, {
      createCombatant: (name: string, team: TeamId, isPlayer: boolean) => { const c = new Combatant(nextId++, name, team, isPlayer, 100); all.push(c); return c; },
    }, 'ffa', { human: true, countdown: 0, canSee: (a, b) => world.lineClear(a, b) });
    dm.start();
    const human = dm.human!;
    const bot = dm.botControllers[0];
    const b = bot.c;
    expect(isHostile(b, human)).toBe(true);
    // Only these two: the other FFA bots are dead (respawn takes longer than this test).
    for (const c of all) if (c !== b && c !== human) c.health.damage(1000);
    const targetOf = () => (bot as unknown as { target: Combatant | null }).target;
    // Every frame: human 2 m straight in front of the bot, in plain view.
    const inFace = () => human.placeAt(b.pos.x - Math.sin(b.yaw) * 2, b.pos.y, b.pos.z - Math.cos(b.yaw) * 2, b.yaw + Math.PI);

    for (let t = 0; t < 1; t += DT) {
      dm.statOf(human.id)!.protectedFor = DEATHMATCH.spawnProtection;
      inFace();
      dm.update(DT);
      expect(targetOf()).not.toBe(human);
    }
    let seen = false;
    for (let t = 0; t < 1 && !seen; t += DT) {
      dm.statOf(human.id)!.protectedFor = 0;
      inFace();
      dm.update(DT);
      seen = targetOf() === human;
    }
    expect(seen).toBe(true);
    dm.dispose();
  });
});

describe('pickSpawn line of sight', () => {
  it('prefers a nearer hidden spawn over a farther one an enemy can see', () => {
    const me = new Combatant(1, 'me', 'attackers', false, 100);
    const enemy = new Combatant(2, 'enemy', 'defenders', false, 100);
    me.squad = 0; enemy.squad = 1;
    me.placeAt(100, 0, 100, 0);
    enemy.placeAt(0, 0, 0, 0);
    const spawns: Vec3T[] = [[15, 0, 0], [45, 0, 0]];
    const seesFar = (_a: unknown, p: { x: number }) => p.x > 30;
    const rng = makeRng(2);
    for (let i = 0; i < 10; i++) expect(pickSpawn(spawns, me, [me, enemy], rng, seesFar)).toEqual([15, 0, 0]);
  });
});

describe.each(SMALL_MAPS.map(m => [m.def.name, m.def] as const))('FFA %s with an idle human', (_name, map) => {
  it('never kills the human within spawn protection of any spawn, including the first', () => {
    const world = worldFromBlocks(map.blocks, map.ramps);
    const bus = new EventBus<GameEvents>();
    const rng = makeRng(3);
    const all: Combatant[] = [];
    let nextId = 1;
    const shooting = new ShootingSystem(world, bus, rng, () => all);
    const dm = new DeathmatchController(bus, world, shooting, map, rng, {
      createCombatant: (name: string, team: TeamId, isPlayer: boolean) => { const c = new Combatant(nextId++, name, team, isPlayer, 100); all.push(c); return c; },
    }, 'ffa', { human: true, countdown: 0, rules: { killLimit: 999, timeLimit: 999 } as never, canSee: (a, b) => world.lineClear(a, b) });
    let t = 0, spawnAt = 0;
    const lives: number[] = [];
    dm.start();
    const human = dm.human!;
    bus.on('kill', e => { if (e.victimId === human.id) lives.push(t - spawnAt); });
    bus.on('dmRespawn', e => { if (e.id === human.id) spawnAt = t; });
    while (t < 120) { dm.update(DT); t += DT; }
    expect(lives.length).toBeGreaterThan(3); // bots do fight the idle human
    expect(lives.filter(l => l < DEATHMATCH.spawnProtection)).toEqual([]);
    dm.dispose();
  });
});

describe('ability walls in bot paths', () => {
  it('a stuck bot re-plans around a temporary wall the nav graph does not know', () => {
    const map = SMALL_MAPS[0].def;
    const world = worldFromBlocks(map.blocks, map.ramps);
    const nav = new BotNavigation(map, world);
    const from = nav.nodePos(0), to = nav.nodePos(nav.size - 1);
    const plain = nav.findPath(from, to);
    // Wall across the middle of the normal route (an ability collider: it has an owner).
    const mid = plain[Math.floor(plain.length / 2)];
    const wall = world.addBox({ x: mid.x - 1.5, y: mid.y, z: mid.z - 1.5 }, { x: mid.x + 1.5, y: mid.y + 2.6, z: mid.z + 1.5 }, undefined, 'ability:test', {});
    const crosses = (path: { x: number; y: number; z: number }[]) => path.some((p, i) => i > 0 && nav.linkBlockedByDynamic(path[i - 1], p));
    expect(crosses(nav.findPath(from, to))).toBe(true); // the cached static route ignores it
    const around = nav.findPath(from, to, true);
    expect(around.length).toBeGreaterThan(1);
    expect(crosses(around)).toBe(false);
    world.removeBox(wall);
    expect(crosses(nav.findPath(from, to, true))).toBe(false);
  });

  it('a wall dropped right beside the bot still leaves it a way out (Lanternyard barrier pocket)', () => {
    // Regression: an Aegis barrier ~0.5 m north of the bot's nearest node put that node
    // inside the wall's clearance margin, every link out of it looked blocked, the bot
    // was judged walled in and kept walking into the barrier for its whole life.
    const map = SMALL_MAPS.find(m => m.def.name === 'Lanternyard')!.def;
    const world = worldFromBlocks(map.blocks, map.ramps);
    const nav = new BotNavigation(map, world);
    // The barrier's segments exactly as they stood in the failing match (x0, x1, z0, z1).
    const segs = [[10.4, 11.5, -14.3, -13.7], [9.8, 10.9, -14.4, -13.8], [9.1, 10.3, -14.5, -13.9], [8.5, 9.6, -14.6, -14.0],
      [7.9, 9.0, -14.7, -14.1], [7.3, 8.4, -14.8, -14.2], [6.7, 7.8, -14.9, -14.3], [6.0, 7.2, -15.0, -14.4]];
    for (const [x0, x1, z0, z1] of segs) world.addBox({ x: x0, y: 0, z: z0 }, { x: x1, y: 2.6, z: z1 }, undefined, 'ability:barrierWall', {});
    const bot = { x: 8.7, y: 0, z: -15 }, goal = { x: -4.4, y: 0, z: -9.7 };
    const crosses = (path: { x: number; y: number; z: number }[]) => path.some((p, i) => i > 0 && nav.linkBlockedByDynamic(path[i - 1], p));
    const around = nav.findPath(bot, goal, true);
    expect(around.length).toBeGreaterThan(2);
    expect(crosses(around)).toBe(false);
  });
});
