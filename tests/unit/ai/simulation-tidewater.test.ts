/**
 * Headless 5v5 on Tidewater (the second 5v5 map), same harness as
 * simulation.test.ts (Foundry): 10 bots play one round per seed with the real
 * Movement, WeaponInstance, ShootingSystem and SpikeSystem. Proves the bot AI
 * works on the new layout purely from its map data: bots path to both sites,
 * fight, plant, and never get stuck or leave the map.
 */
import { describe, expect, it } from 'vitest';
import { setBotDifficulty } from '../../../src/data/bots';
import { TIDEWATER as MAP } from '../../../src/map/maps/tidewater';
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
import { BotController, MOVING_STATES } from '../../../src/ai/BotController';
import type { BotContext, RoundPhase } from '../../../src/ai/BotTypes';
import type { TeamId } from '../../../src/data/teams';
import { CollisionWorld, MASK } from '../../../src/physics/CollisionWorld';
import type { MapDef } from '../../../src/map/MapTypes';


function buildWorld(map: MapDef): CollisionWorld {
  const world = new CollisionWorld();
  for (const b of map.blocks) {
    world.addBox({ x: b.min[0], y: b.min[1], z: b.min[2] }, { x: b.max[0], y: b.max[1], z: b.max[2] }, b.mask ?? MASK.ALL);
  }
  for (const r of map.ramps) {
    world.addRamp({ minX: r.min[0], minZ: r.min[1], maxX: r.max[0], maxZ: r.max[1], axis: r.axis, y0: r.y0, y1: r.y1, baseY: r.baseY });
  }
  return world;
}

const DT = 1 / 30;
const MAX_TIME = 150;
const STUCK_LIMIT = 20;
const ATK_GUNS = ['rifle', 'rifle', 'smg', 'shotgun', 'rifle'];
const DEF_GUNS = ['rifle', 'sniper', 'smg', 'rifle', 'rifle'];

interface Summary {
  seed: number; winner: TeamId | null; reason: string; time: number; kills: number;
  planted: 'A' | 'B' | null; target: 'A' | 'B' | null; stuck: string[]; outOfMap: string[]; aiMs: number;
}

function simulate(seed: number): Summary {
  const world = buildWorld(MAP);
  const bus = new EventBus<GameEvents>();
  const rng = makeRng(seed);
  const all: Combatant[] = [];
  const shooting = new ShootingSystem(world, bus, rng, () => all);
  const spike = new SpikeSystem(MAP.sites, bus);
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
    return c;
  };
  MAP.spawns.attackers.forEach((sp, i) => mk(i, 'attackers', ATK_GUNS[i], sp, Math.PI));
  MAP.spawns.defenders.forEach((sp, i) => mk(5 + i, 'defenders', DEF_GUNS[i], sp, 0));
  spike.reset(all[0]);

  const ctx: BotContext = {
    world, map: MAP, shooting, bus, rng,
    combatants: () => all,
    spike,
    phase: () => phase,
    timeLeft: () => (phase === 'planted' ? spike.timer : liveLeft),
    canSee: (a, b) => world.lineClear(a, b),
  };
  const nav = new BotNavigation(MAP, world);
  const dirs = { attackers: new BotDirector('attackers', ctx, nav), defenders: new BotDirector('defenders', ctx, nav) };
  const bots = all.map((c) => new BotController(c, ctx, nav, dirs[c.team]));
  for (const b of bots) b.resetForRound();
  dirs.attackers.onRoundStart(seed);
  dirs.defenders.onRoundStart(seed);

  let t = 0;
  let kills = 0;
  const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
  const verbose = env.SIM_VERBOSE === '1';
  const nameOf = (id: number) => all.find((c) => c.id === id)?.name ?? '?';
  const where = (id: number) => { const c = all.find((x) => x.id === id)!; const co = MAP.callouts.find((r) => c.pos.x >= r.min[0] && c.pos.x <= r.max[0] && c.pos.z >= r.min[1] && c.pos.z <= r.max[1]); return co?.name ?? `(${c.pos.x.toFixed(0)},${c.pos.z.toFixed(0)})`; };
  bus.on('kill', (e) => {
    kills++;
    if (verbose) {
      const k = all.find((c) => c.id === e.killerId)!, v = all.find((c) => c.id === e.victimId)!;
      console.log(`  ${t.toFixed(1)}s ${nameOf(e.killerId)}[${k.weapon?.def.id}] @${where(e.killerId)} killed ${nameOf(e.victimId)} @${where(e.victimId)} d=${Math.hypot(k.pos.x - v.pos.x, k.pos.z - v.pos.z).toFixed(0)}m${e.headshot ? ' HS' : ''}`);
    }
  });
  if (verbose) bus.on('spike', (e) => console.log(`  ${t.toFixed(1)}s spike ${e.kind} by ${nameOf(e.id)} ${e.site ?? ''}`));
  let planted: 'A' | 'B' | null = null;
  bus.on('spike', (e) => { if (e.kind === 'planted') planted = e.site ?? null; });

  const anchors = all.map((c) => ({ x: c.pos.x, z: c.pos.z, t: 0 }));
  const stuck = new Set<string>();
  const outOfMap = new Set<string>();
  const { min, max } = MAP.bounds;
  let winner: TeamId | null = null, reason = 'timeout', aiTime = 0, frames = 0;

  /** BOT_TRACE=<seed>:<name> prints one bot's per-tick state/position (debugging). */
  const trace = env.BOT_TRACE;
  for (; t < MAX_TIME; t += DT) {
    const t0 = performance.now();
    dirs.attackers.update(DT); dirs.defenders.update(DT);
    for (const b of bots) {
      b.update(DT);
      if (trace && trace === `${seed}:${b.c.name}`) {
        const q = b.c.pos, vv = b.c.mover.body.vel;
        console.log(`t=${t.toFixed(2)} ${b.state} p=(${q.x.toFixed(2)},${q.y.toFixed(2)},${q.z.toFixed(2)}) v=(${vv.x.toFixed(2)},${vv.y.toFixed(2)},${vv.z.toFixed(2)}) g=${b.c.mover.body.grounded}`);
      }
    }
    aiTime += performance.now() - t0; frames++;
    spike.update(DT, all, phase === 'live' || phase === 'planted');
    if (phase === 'live') liveLeft -= DT;
    if (spike.phase === 'planted') phase = 'planted';

    for (let i = 0; i < all.length; i++) {
      const c = all[i], a = anchors[i];
      if (!c.alive) continue;
      const p = c.pos;
      if (p.x < min[0] || p.x > max[0] || p.z < min[1] || p.z > max[1] || world.overlapsAt({ x: p.x, y: p.y + 0.1, z: p.z }, 0.28, 1.5)) {
        outOfMap.add(`${c.name}@(${p.x.toFixed(1)},${p.y.toFixed(1)},${p.z.toFixed(1)})`);
      }
      if (!MOVING_STATES.has(bots[i].state) || Math.hypot(p.x - a.x, p.z - a.z) > 1) { a.x = p.x; a.z = p.z; a.t = t; }
      else if (t - a.t > STUCK_LIMIT) stuck.add(`${c.name}:${bots[i].state}@(${p.x.toFixed(1)},${p.z.toFixed(1)})`);
    }

    const atkAlive = all.some((c) => c.team === 'attackers' && c.alive);
    const defAlive = all.some((c) => c.team === 'defenders' && c.alive);
    if (spike.phase === 'detonated') { winner = 'attackers'; reason = 'detonated'; break; }
    if (spike.phase === 'defused') { winner = 'defenders'; reason = 'defused'; break; }
    if (!defAlive) { winner = 'attackers'; reason = 'elimination'; break; }
    if (!atkAlive && spike.phase !== 'planted') { winner = 'defenders'; reason = 'elimination'; break; }
    if (phase === 'live' && liveLeft <= 0) { winner = 'defenders'; reason = 'time'; break; }
  }
  for (const b of bots) b.dispose();
  dirs.attackers.dispose(); dirs.defenders.dispose();
  return {
    seed, winner, reason, time: Math.round(t), kills, planted, target: dirs.attackers.targetSite,
    stuck: [...stuck], outOfMap: [...outOfMap], aiMs: aiTime / frames,
  };
}

describe('Bot 5v5 simulation (Tidewater)', () => {
  const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
  const seeds = env.SIM_SEEDS ? env.SIM_SEEDS.split(',').map(Number) : [1, 2, 3, 4, 5, 6];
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

  it('attackers reach and plant on the new map', () => {
    expect(results.filter((r) => r.planted !== null).length).toBeGreaterThanOrEqual(1);
  });

  it('AI stays well under the 2 ms frame budget', () => {
    for (const r of results) expect(r.aiMs, `seed ${r.seed}`).toBeLessThan(2);
  });
});

describe('BotNavigation (Tidewater)', () => {
  const world = buildWorld(MAP);
  const nav = new BotNavigation(MAP, world);
  it('finds walkable paths from both spawns to each site', () => {
    for (const spawn of [...MAP.spawns.attackers, ...MAP.spawns.defenders]) {
      for (const tag of ['siteA', 'siteB']) {
        const goal = nav.nodePos(nav.nodesWithTag(tag)[0]);
        const path = [{ x: spawn[0], y: spawn[1], z: spawn[2] }, ...nav.findPath({ x: spawn[0], y: spawn[1], z: spawn[2] }, goal)];
        for (let i = 1; i < path.length; i++) {
          const a = path[i - 1], b = path[i];
          expect(world.lineClear({ x: a.x, y: a.y + 1, z: a.z }, { x: b.x, y: b.y + 1, z: b.z }, MASK.MOVE), `${tag} seg ${i}`).toBe(true);
        }
        const end = path[path.length - 1];
        expect(Math.hypot(end.x - goal.x, end.z - goal.z)).toBeLessThan(0.01);
      }
    }
  });
});
