/**
 * Shared headless harness for bot tests: a Foundry 5v5 (or a custom line-up) with
 * the real Movement, WeaponInstance, ShootingSystem and SpikeSystem, stepped at
 * a fixed dt. Not a test file itself.
 */
import { FOUNDRY } from '../../../src/map/maps/foundry';
import { EventBus } from '../../../src/core/EventBus';
import type { GameEvents } from '../../../src/core/events';
import { makeRng } from '../../../src/utils/rng';
import { ShootingSystem } from '../../../src/weapons/ShootingSystem';
import { WeaponInstance } from '../../../src/weapons/WeaponLogic';
import { WEAPONS } from '../../../src/data/weapons';
import { SpikeSystem } from '../../../src/gameplay/SpikeSystem';
import { Combatant } from '../../../src/entities/Combatant';
import { RULES } from '../../../src/data/rules';
import { BotNavigation } from '../../../src/ai/BotNavigation';
import { BotDirector } from '../../../src/ai/BotDirector';
import { BotController } from '../../../src/ai/BotController';
import type { BotContext, RoundPhase } from '../../../src/ai/BotTypes';
import type { TeamId } from '../../../src/data/teams';
import { CollisionWorld, MASK } from '../../../src/physics/CollisionWorld';
import type { MapDef } from '../../../src/map/MapTypes';

export const DT = 1 / 30;

export function buildWorld(map: MapDef): CollisionWorld {
  const world = new CollisionWorld();
  for (const b of map.blocks) {
    world.addBox({ x: b.min[0], y: b.min[1], z: b.min[2] }, { x: b.max[0], y: b.max[1], z: b.max[2] }, b.mask ?? MASK.ALL);
  }
  for (const r of map.ramps) {
    world.addRamp({ minX: r.min[0], minZ: r.min[1], maxX: r.max[0], maxZ: r.max[1], axis: r.axis, y0: r.y0, y1: r.y1, baseY: r.baseY });
  }
  return world;
}

const ATK_GUNS = ['rifle', 'rifle', 'smg', 'shotgun', 'rifle'];
const DEF_GUNS = ['rifle', 'sniper', 'smg', 'rifle', 'rifle'];

export interface Sim {
  map: MapDef;
  world: CollisionWorld;
  bus: EventBus<GameEvents>;
  spike: SpikeSystem;
  all: Combatant[];
  bots: BotController[];
  dirs: Record<TeamId, BotDirector>;
  nav: BotNavigation;
  ctx: BotContext;
  /** Seconds simulated so far. */
  time: number;
  /** Which sides' bots think and move (others stand still). */
  active: Record<TeamId, boolean>;
  /** Advances one tick; returns the round winner once decided (else null). */
  step(): TeamId | null;
  dispose(): void;
}

/** Foundry 5v5 at the spawns, spike on attacker 0, round started (live). */
export function createSim(seed: number, map: MapDef = FOUNDRY): Sim {
  const world = buildWorld(map);
  const bus = new EventBus<GameEvents>();
  const rng = makeRng(seed);
  const all: Combatant[] = [];
  const shooting = new ShootingSystem(world, bus, rng, () => all);
  const spike = new SpikeSystem(map.sites, bus);
  let phase: RoundPhase = 'live';
  let liveLeft: number = RULES.roundTime;
  const mk = (id: number, team: TeamId, gun: string, sp: readonly number[], yaw: number) => {
    const c = new Combatant(id, `${team[0]}${id}`, team, false, 100);
    c.loadout.primary = new WeaponInstance(WEAPONS[gun]);
    c.loadout.secondary = new WeaponInstance(WEAPONS.pistol);
    c.loadout.melee = new WeaponInstance(WEAPONS.knife);
    c.activeSlot = 'primary';
    c.placeAt(sp[0], sp[1], sp[2], yaw);
    all.push(c);
  };
  map.spawns.attackers.forEach((sp, i) => mk(i, 'attackers', ATK_GUNS[i % 5], sp, Math.PI));
  map.spawns.defenders.forEach((sp, i) => mk(5 + i, 'defenders', DEF_GUNS[i % 5], sp, 0));
  spike.reset(all[0]);
  const ctx: BotContext = {
    world, map, shooting, bus, rng,
    combatants: () => all,
    spike,
    phase: () => phase,
    timeLeft: () => (phase === 'planted' ? spike.timer : liveLeft),
    canSee: (a, b) => world.lineClear(a, b),
  };
  const nav = new BotNavigation(map, world);
  const dirs = { attackers: new BotDirector('attackers', ctx, nav), defenders: new BotDirector('defenders', ctx, nav) };
  const bots = all.map((c) => new BotController(c, ctx, nav, dirs[c.team]));
  for (const b of bots) b.resetForRound();
  dirs.attackers.onRoundStart(seed);
  dirs.defenders.onRoundStart(seed);
  const sim: Sim = {
    map, world, bus, spike, all, bots, dirs, nav, ctx, time: 0,
    active: { attackers: true, defenders: true },
    step() {
      dirs.attackers.update(DT); dirs.defenders.update(DT);
      for (const b of bots) if (sim.active[b.c.team]) b.update(DT);
      spike.update(DT, all, phase === 'live' || phase === 'planted');
      if (phase === 'live') liveLeft -= DT;
      if (spike.phase === 'planted') phase = 'planted';
      sim.time += DT;
      const atk = all.some((c) => c.team === 'attackers' && c.alive);
      const def = all.some((c) => c.team === 'defenders' && c.alive);
      if (spike.phase === 'detonated' || !def) return 'attackers';
      if (spike.phase === 'defused' || (!atk && spike.phase !== 'planted') || (phase === 'live' && liveLeft <= 0)) return 'defenders';
      return null;
    },
    dispose() {
      for (const b of bots) b.dispose();
      dirs.attackers.dispose(); dirs.defenders.dispose();
    },
  };
  return sim;
}
