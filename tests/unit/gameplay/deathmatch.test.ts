/**
 * Deathmatch modes (tdm / ffa): spawn selection, score limit, FFA hostility and
 * headless bot-only matches on both small maps that must reach a result with no stuck bots.
 */
import { describe, expect, it } from 'vitest';
import { EventBus } from '../../../src/core/EventBus';
import type { GameEvents } from '../../../src/core/events';
import { makeRng } from '../../../src/utils/rng';
import { ShootingSystem } from '../../../src/weapons/ShootingSystem';
import { Combatant, isHostile } from '../../../src/entities/Combatant';
import { DeathmatchController, pickSpawn, type DmMode } from '../../../src/gameplay/DeathmatchController';
import { SMALL_MAPS } from '../../../src/map/maps';
import { worldFromBlocks } from '../../../src/map/navgen';
import type { MapDef, Vec3T } from '../../../src/map/MapTypes';
import type { TeamId } from '../../../src/data/teams';
import { MOVING_STATES } from '../../../src/ai/BotController';

const DT = 1 / 30;

function setup(map: MapDef, mode: DmMode, seed: number, opts: { human?: boolean; killLimit?: number; timeLimit?: number } = {}) {
  const world = worldFromBlocks(map.blocks, map.ramps);
  const bus = new EventBus<GameEvents>();
  const rng = makeRng(seed);
  const all: Combatant[] = [];
  let nextId = 1;
  const shooting = new ShootingSystem(world, bus, rng, () => all);
  const dm = new DeathmatchController(bus, world, shooting, map, rng, {
    createCombatant: (name: string, team: TeamId, isPlayer: boolean) => { const c = new Combatant(nextId++, name, team, isPlayer, 100); all.push(c); return c; },
  }, mode, { human: opts.human ?? false, countdown: 0, rules: { killLimit: opts.killLimit, timeLimit: opts.timeLimit } as never,
    canSee: (a, b) => world.lineClear(a, b) });
  // Partial rules with undefined fields must not clobber the defaults.
  return { world, bus, rng, all, shooting, dm };
}

const mkAt = (id: number, team: TeamId, squad: number, p: Vec3T) => {
  const c = new Combatant(id, `c${id}`, team, false, 100);
  c.squad = squad;
  c.placeAt(p[0], p[1], p[2], 0);
  return c;
};

describe('pickSpawn', () => {
  const spawns: Vec3T[] = [[0, 0, 0], [20, 0, 0], [40, 0, 0]];
  it('picks the spawn farthest from living enemies', () => {
    const me = mkAt(1, 'attackers', 0, [0, 0, 0]);
    const enemy = mkAt(2, 'defenders', 1, [2, 0, 0]);
    const rng = makeRng(3);
    for (let i = 0; i < 10; i++) expect(pickSpawn(spawns, me, [me, enemy], rng)).toEqual([40, 0, 0]);
    enemy.placeAt(39, 0, 0, 0);
    expect(pickSpawn(spawns, me, [me, enemy], rng)).toEqual([0, 0, 0]);
  });

  it('ignores allies and dead enemies, avoids occupied spots and seen spots', () => {
    const me = mkAt(1, 'attackers', 0, [100, 0, 100]);
    const ally = mkAt(2, 'attackers', 0, [40, 0, 0.5]);
    const dead = mkAt(3, 'defenders', 1, [0, 0, 1]);
    dead.health.damage(500);
    const enemy = mkAt(4, 'defenders', 1, [-30, 0, 0]);
    const rng = makeRng(5);
    // [40] is occupied by the ally → the farthest free one is [20].
    expect(pickSpawn(spawns, me, [me, ally, dead, enemy], rng)).toEqual([20, 0, 0]);
    // Every free spot seen, except [0] which is "hidden": seen penalty decides.
    const seesAllBut0 = (_a: unknown, b: { x: number }) => b.x !== 0;
    const e2 = mkAt(5, 'defenders', 1, [-12, 0, 0]);
    expect(pickSpawn([[0, 0, 0], [8, 0, 0]], me, [me, e2], rng, seesAllBut0)).toEqual([0, 0, 0]);
  });
});

describe('hostility', () => {
  it('FFA: everyone is hostile to everyone; TDM: only the other team', () => {
    for (const mode of ['ffa', 'tdm'] as const) {
      const { all, dm } = setup(SMALL_MAPS[0].def, mode, 1, { human: true });
      dm.start();
      for (const a of all) for (const b of all) {
        if (a === b) { expect(isHostile(a, b)).toBe(false); continue; }
        expect(isHostile(a, b)).toBe(mode === 'ffa' ? true : a.squad !== b.squad);
      }
      expect(all.length).toBe(mode === 'ffa' ? 8 : 10);
      dm.dispose();
    }
  });

  it('FFA: same-colour bots can shoot each other', () => {
    const { all, dm, shooting } = setup(SMALL_MAPS[0].def, 'ffa', 2);
    dm.start();
    const [a, b] = all;
    expect(a.team).toBe(b.team); // same colours, still enemies
    a.placeAt(4, 0, 9, 0); b.placeAt(4, 0, 6.5, 0); // a looks −Z at b, open ground
    a.activeSlot = 'primary'; a.mover.body.grounded = true; a.pitch = -0.16;
    a.loadout.primary!.equip(); a.loadout.primary!.equipLeft = 0;
    dm.statOf(b.id)!.protectedFor = 0;
    const res = shooting.fire(a, null);
    expect(res.hits.map(h => h.victim)).toContain(b);
    dm.dispose();
  });
});

describe('scoring', () => {
  it('kill limit ends the match and emits plain-data events', () => {
    const { all, dm, shooting, bus } = setup(SMALL_MAPS[1].def, 'tdm', 4, { killLimit: 3 });
    const events: string[] = [];
    let end: GameEvents['dmMatchEnd'] | null = null;
    bus.on('dmKill', () => events.push('kill'));
    bus.on('dmScore', () => events.push('score'));
    bus.on('dmRespawn', () => events.push('respawn'));
    bus.on('dmMatchEnd', (e) => { end = e; });
    dm.start();
    const killer = all.find(c => c.squad === 0)!;
    const victims = all.filter(c => c.squad === 1);
    for (const c of all) dm.statOf(c.id)!.protectedFor = 0;
    for (let i = 0; i < 2; i++) shooting.applyDamage(killer, victims[i], 500, 'head', 1, 'rifle');
    expect(dm.state.teamScore).toEqual([2, 0]);
    expect(dm.phase).toBe('live');
    shooting.applyDamage(killer, victims[2], 500, 'head', 1, 'rifle');
    expect(dm.phase).toBe('matchEnd');
    expect(end).toMatchObject({ mode: 'tdm', reason: 'killLimit', winnerSquad: 0 });
    expect(dm.statOf(killer.id)!.kills).toBe(3);
    expect(events.filter(e => e === 'kill').length).toBe(3);
    const snap = dm.snapshot();
    expect(JSON.parse(JSON.stringify(snap))).toEqual(snap);
    dm.dispose();
  });

  it('the dead respawn after the delay, protected, at a spawn point', () => {
    const { all, dm, shooting, bus } = setup(SMALL_MAPS[0].def, 'ffa', 9);
    const respawned: GameEvents['dmRespawn'][] = [];
    bus.on('dmRespawn', (e) => respawned.push(e));
    dm.start();
    const [a, b] = all;
    for (const c of all) dm.statOf(c.id)!.protectedFor = 0;
    shooting.applyDamage(a, b, 500, 'head', 1, 'rifle');
    expect(b.alive).toBe(false);
    for (let i = 0; i < 80; i++) dm.update(DT); // 2.67 s
    expect(respawned.some(e => e.id === b.id)).toBe(false);
    expect(dm.statOf(b.id)!.respawnIn).toBeGreaterThan(0);
    for (let i = 0; i < 15; i++) dm.update(DT); // 3.17 s
    const e = respawned.find(x => x.id === b.id)!;
    expect(e).toBeDefined();
    expect(e.protectFor).toBeGreaterThan(0);
    expect(SMALL_MAPS[0].def.dmSpawns!.some(p => p[0] === e.pos.x && p[2] === e.pos.z)).toBe(true);
    dm.dispose();
  });

  it('spawn protection blocks damage until it runs out', () => {
    const { all, dm, shooting } = setup(SMALL_MAPS[0].def, 'ffa', 6);
    dm.start();
    const [a, b] = all;
    for (const c of all) dm.statOf(c.id)!.protectedFor = 0;
    dm.statOf(b.id)!.protectedFor = 1;
    expect(shooting.applyDamage(a, b, 50, 'body', 1, 'rifle')).toBe(0);
    dm.statOf(b.id)!.protectedFor = 0;
    expect(shooting.applyDamage(a, b, 50, 'body', 1, 'rifle')).toBeGreaterThan(0);
    dm.dispose();
  });

  it('a spawn-protected player cannot deal damage either', () => {
    const { all, dm, shooting } = setup(SMALL_MAPS[0].def, 'ffa', 6);
    dm.start();
    const [a, b] = all;
    for (const c of all) dm.statOf(c.id)!.protectedFor = 0;
    dm.statOf(a.id)!.protectedFor = 1;
    expect(shooting.applyDamage(a, b, 50, 'body', 1, 'flame')).toBe(0);
    dm.dispose();
  });

  it('time limit ends the match; FFA winner is the top fragger', () => {
    const { all, dm, shooting } = setup(SMALL_MAPS[0].def, 'ffa', 7, { timeLimit: 1 });
    dm.start();
    for (const c of all) dm.statOf(c.id)!.protectedFor = 0;
    // Two kills: a clear lead over any bot that frags once in the last second.
    shooting.applyDamage(all[3], all[4], 500, 'head', 1, 'rifle');
    shooting.applyDamage(all[3], all[5], 500, 'head', 1, 'rifle');
    for (let i = 0; i < 40 && dm.phase !== 'matchEnd'; i++) dm.update(DT);
    expect(dm.phase).toBe('matchEnd');
    expect(dm.state.result).toMatchObject({ reason: 'time', winnerId: all[3].id });
    dm.dispose();
  });
});

describe.each(SMALL_MAPS.flatMap(m => (['tdm', 'ffa'] as const).map(mode => [m.def.name, mode, m.def] as const)))(
  'headless %s %s bots', (_name, mode, map) => {
    it('play to a result with kills, respawns and no stuck bots', () => {
      const { all, dm, bus } = setup(map, mode, 11, { killLimit: mode === 'tdm' ? 20 : 8, timeLimit: 240 });
      let respawns = 0;
      bus.on('dmRespawn', () => respawns++);
      dm.start();
      const { min, max } = map.bounds;
      // Stuck = in a moving state but < 1 m progress over 8 s.
      const anchor = new Map<number, { x: number; z: number; t: number }>();
      const stuck = new Set<string>();
      const out = new Set<string>();
      let t = 0;
      const t0 = performance.now();
      while (dm.phase !== 'matchEnd' && t < 240) {
        dm.update(DT); t += DT;
        for (const b of dm.botControllers) {
          const c = b.c;
          if (c.pos.x < min[0] - 1 || c.pos.x > max[0] + 1 || c.pos.z < min[1] - 1 || c.pos.z > max[1] + 1 || c.pos.y < -2) out.add(`${c.name}@${c.pos.x.toFixed(1)},${c.pos.y.toFixed(1)},${c.pos.z.toFixed(1)} ${b.state} alive=${c.alive}`);
          const a = anchor.get(c.id);
          if (!c.alive || !MOVING_STATES.has(b.state) || !a) { anchor.set(c.id, { x: c.pos.x, z: c.pos.z, t }); continue; }
          if (Math.hypot(c.pos.x - a.x, c.pos.z - a.z) > 1) anchor.set(c.id, { x: c.pos.x, z: c.pos.z, t });
          else if (t - a.t > 8) stuck.add(`${c.name}@${c.pos.x.toFixed(1)},${c.pos.y.toFixed(1)},${c.pos.z.toFixed(1)}`);
        }
      }
      const ms = performance.now() - t0;
      const kills = dm.state.players.reduce((s, p) => s + p.kills, 0);
      console.log(`${map.name} ${mode}: ${t.toFixed(0)} s, kills ${kills}, respawns ${respawns}, ${dm.state.result?.reason}, ${ms.toFixed(0)} ms`);
      expect(dm.phase).toBe('matchEnd');
      expect(dm.state.result?.reason).toBe('killLimit');
      expect(respawns).toBeGreaterThan(3);
      expect([...out]).toEqual([]);
      if (stuck.size) console.log("STUCK", [...stuck].join(" | "));
      expect([...stuck]).toEqual([]);
      expect(all.every(c => c.health.hp >= 0)).toBe(true);
      dm.dispose();
    }, 60_000);
  });
