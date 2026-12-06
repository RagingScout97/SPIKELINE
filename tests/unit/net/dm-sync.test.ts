// Online Team Deathmatch / Free for All: a host and a client DeathmatchController
// (Coral Point) connected through NetSession over the in-memory transport.
// Checks roster/squads, mirrored score and kills, host-run respawns that snap the
// client, and spawn protection on validated client hits.
import { describe, expect, it } from 'vitest';
import { NetHost, NetClient } from '../../../src/net/sync';
import { MemoryNet } from '../../../src/net/transport';
import { NetSession, type StartInfo } from '../../../src/net/NetSession';
import { EventBus } from '../../../src/core/EventBus';
import type { GameEvents } from '../../../src/core/events';
import { makeRng } from '../../../src/utils/rng';
import { ShootingSystem } from '../../../src/weapons/ShootingSystem';
import { Combatant, isHostile } from '../../../src/entities/Combatant';
import { DeathmatchController, type DmMode } from '../../../src/gameplay/DeathmatchController';
import { DmNetAdapter } from '../../../src/gameplay/DmNetAdapter';
import type { MatchSlot } from '../../../src/gameplay/MatchController';
import { mapForMode } from '../../../src/map/maps';
import { worldFromBlocks } from '../../../src/map/navgen';
import { MASK } from '../../../src/physics/CollisionWorld';
import { WEAPONS } from '../../../src/data/weapons';
import { DEATHMATCH } from '../../../src/data/deathmatch';

const flush = async (n = 30) => { for (let i = 0; i < n; i++) await Promise.resolve(); };

function machine(mode: DmMode, roster: MatchSlot[], simulate: boolean, seed: number) {
  const map = mapForMode(mode, 'coralpoint').def;
  const world = worldFromBlocks(map.blocks, map.ramps);
  const bus = new EventBus<GameEvents>();
  const all: Combatant[] = [];
  let nextId = 1;
  const shooting = new ShootingSystem(world, bus, makeRng(seed), () => all);
  const dm = new DeathmatchController(bus, world, shooting, map, makeRng(seed), {
    createCombatant: (name, team, isPlayer) => { const c = new Combatant(nextId++, name, team, isPlayer, 100); all.push(c); return c; },
  }, mode, { roster, simulate, countdown: 0.5 });
  dm.start(roster.find(r => r.control === 'local')!.agent);
  const events: string[] = [];
  for (const k of ['dmKill', 'dmRespawn', 'dmMatchEnd'] as const) bus.on(k, () => events.push(k));
  return { world, bus, shooting, dm, events };
}

async function pair(mode: DmMode) {
  const net = new MemoryNet();
  const hs = NetSession.host({ mode, mapId: 'coralpoint' }, { name: 'Alpha', agent: 'phantom', backend: net.backend() });
  await flush();
  const gs = NetSession.join(hs.code, { name: 'Bravo', agent: 'mist', backend: net.backend() });
  await flush(60);
  const starts: StartInfo[] = [];
  hs.on('start', (s) => starts.push(s));
  gs.on('start', (s) => starts.push(s));
  hs.start(9);
  await flush(60);
  const [hi, gi] = starts;
  const rosterFor = (info: StartInfo): MatchSlot[] => info.roster.map(r => ({ name: r.name, side: r.side, agent: r.agent, control: r.pid === info.localPid ? 'local' : r.pid >= 0 ? 'remote' : 'bot' }));
  const host = machine(mode, rosterFor(hi), true, 1);
  const guest = machine(mode, rosterFor(gi), false, 2);
  const pidToId = new Map<number, number>();
  hi.roster.forEach((r, i) => { if (r.pid >= 0) pidToId.set(r.pid, host.dm.players[i].id); });
  const deps = (x: ReturnType<typeof machine>, link: StartInfo['link'], client: boolean) => ({
    link, bus: x.bus, world: x.world, shooting: x.shooting, abilities: x.dm.abilities, combatants: () => x.dm.players, local: x.dm.human!,
    mode: new DmNetAdapter(x.dm, client ? { bus: x.bus, local: x.dm.human! } : undefined),
  });
  const nh = new NetHost(deps(host, hi.link, false), pidToId);
  const nc = new NetClient(deps(guest, gi.link, true));
  const DT = 1 / 30;
  const step = async (seconds: number, each?: () => void) => {
    for (let t = 0; t < seconds - 1e-9; t += DT) {
      each?.();
      nh.beforeSim(DT); host.dm.update(DT); nh.afterSim(DT);
      await flush(8);
      nc.update(DT); guest.dm.clientUpdate(DT);
      await flush(8);
    }
  };
  return { host, guest, nh, nc, step, hi };
}

describe('online deathmatch sync', () => {
  it('TDM: 5v5 roster with the second human as an opponent; a client kill scores on both sides, the host respawns the victim', async () => {
    const { host, guest, nh, step } = await pair('tdm');
    expect(host.dm.players.length).toBe(10);
    expect(guest.dm.players.map(c => [c.id, c.name, c.squad])).toEqual(host.dm.players.map(c => [c.id, c.name, c.squad]));
    const me = guest.dm.human!, hostMe = host.dm.players.find(c => c.id === me.id)!;
    expect(hostMe.squad).toBe(1);
    await step(1);
    expect(guest.dm.state.phase).toBe('live');
    // Line up a shot from the client at one enemy (the bots fight elsewhere meanwhile).
    const victim = host.dm.players.find(c => c.squad === 0 && c !== host.dm.human)!;
    const gv = guest.dm.players.find(c => c.id === victim.id)!;
    const map = mapForMode('tdm', 'coralpoint').def;
    // A spawn with a clear 7 m line toward -Z (yaw 0 looks down -Z).
    const [sx, sy, sz] = map.dmSpawns!.find(([x, y, z]) => host.world.lineClear({ x, y: y + 1.62, z }, { x, y: y + 1.2, z: z - 7.5 }, MASK.BULLET) &&
      host.world.lineClear({ x, y: y + 0.3, z: z - 3 }, { x, y: y + 0.3, z: z - 7 }))!;
    hostMe.placeAt(sx, sy, sz, 0); nh.teleported(me.id);
    for (const c of host.dm.players) if (c !== hostMe) c.placeAt(sx + 40, sy, sz + 40, 0);
    const pin = () => {
      // Bots cast walls before they were frozen (replayed on the client too): clear the lane.
      for (const x of [host, guest]) for (const e of x.dm.abilities.entities) e.dead = true;
      victim.placeAt(sx, sy, sz - 7, Math.PI); victim.mover.body.grounded = true;
      hostMe.health.reset(0);
    };
    await step(2.5, pin); // client snaps to the host's placement; spawn protection runs out
    expect(Math.hypot(me.pos.x - sx, me.pos.z - sz)).toBeLessThan(0.3);
    me.pitch = -0.06; me.yaw = 0; me.mover.body.grounded = true;
    const before = host.dm.state.teamScore[1], myKills = host.dm.statOf(me.id)!.kills;
    for (let i = 0; i < 8 && victim.alive; i++) {
      guest.shooting.fire(me, null);
      await step(0.3, pin);
    }
    expect(nh.lastReject).toBe('');
    expect(victim.alive).toBe(false);
    expect(host.dm.state.teamScore[1]).toBe(before + 1);
    expect(host.dm.statOf(me.id)!.kills).toBe(myKills + 1);
    await step(0.3);
    expect(guest.dm.state.teamScore).toEqual(host.dm.state.teamScore);
    expect(guest.dm.statOf(me.id)!.kills).toBe(myKills + 1);
    expect(guest.events).toContain('dmKill');
    expect(gv.alive).toBe(false);
    await step(DEATHMATCH.respawnDelay + 0.5);
    expect(guest.events).toContain('dmRespawn');
    expect(gv.alive).toBe(true);
  });

  it('FFA: everyone is hostile on both machines; the client respawn is run by the host and re-equips', async () => {
    const { host, guest, step } = await pair('ffa');
    expect(host.dm.players.length).toBe(8);
    const squads = new Set(guest.dm.players.map(c => c.squad));
    expect(squads.size).toBe(8);
    const me = guest.dm.human!, hostMe = host.dm.players.find(c => c.id === me.id)!;
    expect(isHostile(hostMe, host.dm.human!)).toBe(true);
    await step(1);
    // The host kills the client's player.
    host.shooting.applyDamage(host.dm.human, hostMe, 999, 'head', 1, 'rifle', true);
    await step(0.3);
    expect(me.alive).toBe(false);
    expect(guest.dm.statOf(host.dm.human!.id)!.kills).toBe(1);
    me.loadout.primary = null;
    await step(DEATHMATCH.respawnDelay + 0.5);
    expect(me.alive).toBe(true);
    expect(me.loadout.primary?.def.id).toBe(WEAPONS[guest.dm.statOf(me.id)!.primary].id);
    expect(Math.hypot(me.pos.x - hostMe.pos.x, me.pos.z - hostMe.pos.z)).toBeLessThan(1);
  });

  it('spawn protection on the host also blocks validated client hits', async () => {
    const { host, nh } = await pair('tdm');
    const victim = host.dm.players.find(c => c.squad === 0)!;
    host.dm.statOf(victim.id)!.protectedFor = 2;
    const shooter = [...nh.remotes.values()][0];
    const hp = victim.health.hp;
    host.shooting.applyDamage(shooter.c, victim, 50, 'body', 0, 'rifle');
    expect(victim.health.hp).toBe(hp);
  });
});
