// Online 5v5 sync: snapshot encoding, interpolation, host hit validation, and
// a full host + client pair (two MatchControllers on Foundry) connected through
// NetSession over the in-memory transport.
import { describe, expect, it } from 'vitest';
import { blankChar, decodeChars, decodeSnapshot, encodeChars, encodeSnapshot } from '../../../src/net/snapshot';
import { ClockSync, Interpolator } from '../../../src/net/interp';
import { PoseHistory, validateShot, type HitCheckWorld, type ShotClaim } from '../../../src/net/hitcheck';
import { NetHost, NetClient, sanitize } from '../../../src/net/sync';
import { MemoryNet } from '../../../src/net/transport';
import { NetSession, type StartInfo } from '../../../src/net/NetSession';
import { WEAPONS } from '../../../src/data/weapons';
import { FOUNDRY } from '../../../src/map/maps/foundry';
import { EventBus } from '../../../src/core/EventBus';
import type { GameEvents } from '../../../src/core/events';
import { makeRng } from '../../../src/utils/rng';
import { ShootingSystem } from '../../../src/weapons/ShootingSystem';
import { Combatant } from '../../../src/entities/Combatant';
import { CollisionWorld, MASK } from '../../../src/physics/CollisionWorld';
import { MatchController, type MatchSlot } from '../../../src/gameplay/MatchController';
import { SpikeNetAdapter } from '../../../src/gameplay/SpikeNetAdapter';
import { WeaponInstance } from '../../../src/weapons/WeaponLogic';

const flush = async (n = 30) => { for (let i = 0; i < n; i++) await Promise.resolve(); };

describe('snapshot encoding', () => {
  it('round-trips characters (quantised) and rejects malformed input', () => {
    const a = { ...blankChar(3), x: 1.234, y: 0.5, z: -7.891, vx: 2, yaw: 3.14159, pitch: -0.2, crouch: 0.5, grounded: false, ads: true, interact: true, hp: 57, armor: 25, weapon: 'rifle', tp: 4, team: 'defenders' as const };
    const b = { ...blankChar(4), weapon: null };
    const out = decodeChars(encodeChars([a, b]))!;
    expect(out[0]).toMatchObject({ id: 3, x: 1.23, z: -7.89, yaw: 3.142, grounded: false, ads: true, interact: true, hp: 57, armor: 25, weapon: 'rifle', tp: 4, team: 'defenders' });
    expect(out[1].weapon).toBeNull();
    const wire = JSON.parse(JSON.stringify(encodeSnapshot({ seq: 7, time: 1.5, chars: [a], mode: { k: 1 } })));
    expect(decodeSnapshot(wire)).toMatchObject({ seq: 7, time: 1.5, mode: { k: 1 } });
    expect(decodeChars([1, 2, 3])).toBeNull();
    expect(decodeChars(Array(16).fill('x'))).toBeNull();
    expect(decodeSnapshot({ t: 's', n: 1, tm: 0, c: [NaN] })).toBeNull();
  });
  it('event payloads are made JSON-safe (object refs dropped)', () => {
    const cyc: Record<string, unknown> = {}; cyc.self = cyc;
    expect(sanitize({ point: { x: 1.23456, y: 2, z: 3 }, owner: cyc, damage: 5, kind: 'a' })).toEqual({ point: { x: 1.23, y: 2, z: 3 }, damage: 5, kind: 'a' });
  });
});

describe('interpolation', () => {
  it('blends between snapshots, wraps yaw, extrapolates briefly, then holds', () => {
    const ip = new Interpolator();
    ip.push(1, { ...blankChar(1), x: 0, yaw: 3.0, hp: 100 });
    ip.push(1.1, { ...blankChar(1), x: 1, vx: 10, yaw: -3.0, hp: 80 });
    const o = blankChar();
    ip.sample(1.05, o);
    expect(o.x).toBeCloseTo(0.5);
    expect(Math.abs(o.yaw)).toBeGreaterThan(3.0); // went the short way across ±π
    expect(o.hp).toBe(80);
    ip.sample(1.15, o);
    expect(o.x).toBeCloseTo(1.5);
    ip.sample(5, o);
    expect(o.x).toBeCloseTo(2.5); // capped at 0.15 s
    ip.sample(0, o);
    expect(o.x).toBe(0);
    ip.push(1.05, { ...blankChar(1), x: 99 }); // out of order: dropped
    expect(ip.size).toBe(2);
  });
  it('clock sync renders a little behind the host clock', () => {
    const c = new ClockSync();
    c.observe(10, 2); c.observe(10.05, 2.09); // second sample arrived late
    expect(c.renderTime(2.1)).toBeCloseTo(10.1 - 0.1, 2);
  });
});

describe('host hit validation', () => {
  const rifle = WEAPONS.rifle;
  function world(over: Partial<HitCheckWorld> = {}, victimAt = { x: 0, y: 0, z: -10 }): HitCheckWorld {
    const h = new PoseHistory();
    h.record(9.8, victimAt);
    return {
      now: 10, friendlyFire: false,
      shooter: { id: 1, alive: true, eye: { x: 0, y: 1.6, z: 0 }, owns: (w) => w === 'rifle', lastShot: 0 },
      victim: (id) => (id === 2 ? { alive: true, hostile: true, history: h } : id === 3 ? { alive: true, hostile: false, history: h } : null),
      clear: () => true,
      weapon: (id) => WEAPONS[id],
      ...over,
    };
  }
  const claim = (over: Partial<ShotClaim['hits'][0]> = {}, origin = { x: 0, y: 1.6, z: 0 }): ShotClaim => ({
    weapon: 'rifle', origin, hits: [{ victimId: 2, zone: 'head', dist: 10, damage: 9999, point: { x: 0, y: 1.6, z: -10 }, ...over }],
  });
  it('accepts a plausible hit and computes the damage itself', () => {
    const v = validateShot(claim(), world());
    expect(v.ok && v.hits.length).toBe(1);
    expect(v.ok && v.hits[0].damage).toBe(Math.round(rifle.damage * rifle.headMult));
  });
  it('rejects bad shots and implausible hits', () => {
    expect(validateShot(claim({}, { x: 5, y: 1.6, z: 0 }), world()).ok).toBe(false); // muzzle far from shooter
    expect(validateShot(claim(), world({ shooter: { ...world().shooter, lastShot: 9.99 } })).ok).toBe(false); // too fast
    expect(validateShot(claim(), world({ shooter: { ...world().shooter, alive: false } })).ok).toBe(false);
    expect(validateShot({ ...claim(), weapon: 'sniper' }, world()).ok).toBe(false); // not owned
    const none = (w: HitCheckWorld, c = claim()) => { const v = validateShot(c, w); return v.ok ? v.hits.length : -1; };
    expect(none(world({ clear: () => false }))).toBe(0); // through a wall
    expect(none(world({}, { x: 4, y: 0, z: -10 }))).toBe(0); // victim was never there
    expect(none(world(), claim({ dist: 300, point: { x: 0, y: 1.6, z: -300 } }))).toBe(0); // out of range
    expect(none(world(), claim({ victimId: 3 }))).toBe(0); // teammate
    expect(none(world(), claim({ dist: 4 }))).toBe(0); // point not at the claimed distance
  });
  it('checks the claimed zone against the posed hitboxes: no free headshots', () => {
    // Chest-height point claimed as a headshot: accepted, but as a body shot.
    const chest = validateShot(claim({ point: { x: 0, y: 1.2, z: -10 } }), world());
    expect(chest.ok && chest.hits[0].zone).toBe('body');
    expect(chest.ok && chest.hits[0].damage).toBe(rifle.damage);
    // Crouched victim: standing head height is empty air; the crouched head counts.
    const crouched = (): HitCheckWorld => {
      const h = new PoseHistory();
      h.record(9.8, { x: 0, y: 0, z: -10 }, 0, 1, 'twoHanded');
      return world({ victim: (id) => (id === 2 ? { alive: true, hostile: true, history: h } : null) });
    };
    const air = validateShot(claim({ point: { x: 0, y: 1.7, z: -10 } }), crouched());
    expect(air.ok && air.hits.length).toBe(0);
    const low = validateShot(claim({ point: { x: 0, y: 1.1, z: -10 } }), crouched());
    expect(low.ok && low.hits[0].zone).toBe('head');
    // A point beside the body (0.8 m off its side) is a miss.
    const side = validateShot(claim({ point: { x: 0.8, y: 1.2, z: -10 }, dist: Math.hypot(0.8, 0.4, 10) }), world());
    expect(side.ok && side.hits.length).toBe(0);
  });
  it('the claimed damage is only an upper bound', () => {
    const v = validateShot(claim({ damage: 10 }), world());
    expect(v.ok && v.hits[0].damage).toBe(10);
  });
});

// ------------------------------------------------------------------ host + client

function machine(roster: MatchSlot[], simulate: boolean, seed: number) {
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
  }, { roster, simulate });
  m.start(roster.find(r => r.control === 'local')!.agent);
  const kills: GameEvents['kill'][] = [];
  bus.on('kill', (e) => kills.push(e));
  return { world, bus, shooting, m, all, kills };
}

async function pair() {
  const net = new MemoryNet();
  const hs = NetSession.host({ mode: 'spike', mapId: 'foundry' }, { name: 'Alpha', agent: 'phantom', backend: net.backend() });
  await flush();
  const gs = NetSession.join(hs.code, { name: 'Bravo', agent: 'mist', backend: net.backend() });
  await flush(60);
  const starts: StartInfo[] = [];
  hs.on('start', (s) => starts.push(s));
  gs.on('start', (s) => starts.push(s));
  hs.start(5);
  await flush(60);
  const [hi, gi] = starts;
  const rosterFor = (info: StartInfo): MatchSlot[] => info.roster.map(r => ({ name: r.name, side: r.side, agent: r.agent, control: r.pid === info.localPid ? 'local' : r.pid >= 0 ? 'remote' : 'bot' }));
  const host = machine(rosterFor(hi), true, 1);
  const guest = machine(rosterFor(gi), false, 2);
  const pidToId = new Map<number, number>();
  hi.roster.forEach((r, i) => { if (r.pid >= 0) pidToId.set(r.pid, host.m.players[i].id); });
  const deps = (x: ReturnType<typeof machine>, link: StartInfo['link']) => ({
    link, bus: x.bus, world: x.world, shooting: x.shooting, abilities: x.m.abilities, combatants: () => x.m.players, local: x.m.human, mode: new SpikeNetAdapter(x.m),
  });
  const nh = new NetHost(deps(host, hi.link), pidToId);
  const nc = new NetClient(deps(guest, gi.link));
  const DT = 1 / 30;
  const step = async (seconds: number, beforeClient?: () => void) => {
    for (let t = 0; t < seconds - 1e-9; t += DT) {
      nh.beforeSim(DT); host.m.update(DT); nh.afterSim(DT);
      await flush(8);
      beforeClient?.();
      nc.update(DT); guest.m.clientUpdate(DT);
      await flush(8);
    }
  };
  return { host, guest, nh, nc, step, hi, gi };
}

describe('host-authoritative 5v5 sync', () => {
  it('same roster and ids on both machines; the client mirrors rounds, spike and bot positions', async () => {
    const { host, guest, step } = await pair();
    expect(guest.m.players.map(c => [c.id, c.name, c.team])).toEqual(host.m.players.map(c => [c.id, c.name, c.team]));
    expect(guest.m.human.name).toBe('Bravo');
    expect(guest.m.human.team).toBe('defenders');
    await step(1);
    expect(guest.m.rounds.phase).toBe('buy');
    expect(guest.m.spike.carrierId).toBe(host.m.spike.carrierId);
    await step(16); // buy phase over, bots on the move
    expect(guest.m.rounds.phase).toBe('live');
    expect(guest.m.rounds.timeLeft).toBeCloseTo(host.m.rounds.timeLeft, 0);
    for (let i = 0; i < host.m.players.length; i++) {
      const h = host.m.players[i], g = guest.m.players[i];
      if (g === guest.m.human || h === host.m.human) continue;
      expect(Math.hypot(h.pos.x - g.pos.x, h.pos.z - g.pos.z)).toBeLessThan(2.5); // ~0.1 s behind
    }
  });

  it("the client's pose reaches the host, and its validated shot kills a bot on both sides", async () => {
    const { host, guest, nh, step } = await pair();
    await step(16);
    const me = guest.m.human;
    const hostMe = host.m.players.find(c => c.id === me.id)!;
    // Stand still in the open, 8 m from an enemy bot that the host freezes in place.
    const victimId = host.m.players.find(c => c.team === 'attackers' && c.alive && c !== host.m.human)!.id;
    const hv = host.m.players.find(c => c.id === victimId)!;
    const gv = guest.m.players.find(c => c.id === victimId)!;
    const pin = () => {
      if (hv.alive) { hv.placeAt(0, 0, -20, Math.PI); hv.mover.body.grounded = true; }
      me.placeAt(0, 0, -12, 0); me.mover.body.grounded = true; me.pitch = -0.06;
      hostMe.health.reset(0); // the host's bots must not kill our shooter meanwhile
    };
    // Freeze the victim on the host: no bot control while we aim.
    host.m.remoteHumans.add(victimId);
    // The host places the client's player (a teleport the client must accept).
    hostMe.placeAt(0, 0, -12, 0);
    nh.teleported(me.id);
    await step(0.2, () => { hv.placeAt(0, 0, -20, Math.PI); });
    expect(me.pos.z).toBeCloseTo(-12, 1);
    pin();
    await step(0.5, pin);
    expect(Math.hypot(hostMe.pos.x - 0, hostMe.pos.z + 12)).toBeLessThan(0.5);
    expect(gv.pos.z).toBeCloseTo(-20, 0);
    me.loadout.primary = new WeaponInstance(WEAPONS.rifle);
    hostMe.loadout.primary = new WeaponInstance(WEAPONS.rifle);
    me.activeSlot = 'primary'; hostMe.activeSlot = 'primary';
    for (let i = 0; i < 6 && hv.alive; i++) {
      pin();
      guest.shooting.fire(me, null);
      await step(0.3, pin);
    }
    expect(nh.lastReject).toBe('');
    expect(nh.rejected).toBe(0);
    expect(hv.alive).toBe(false);
    expect(host.kills.some(k => k.victimId === victimId && k.killerId === me.id)).toBe(true);
    await step(0.3);
    expect(guest.kills.some(k => k.victimId === victimId && k.killerId === me.id)).toBe(true);
    expect(gv.alive).toBe(false);
  });

  it('a client that leaves is replaced by a bot; the host leaving ends the client match', async () => {
    const { host, nh, nc, step, gi, hi } = await pair();
    const left: string[] = [];
    nh.onLeft = (_c, name) => left.push(name);
    const id = host.m.players.find(c => c.name === 'Bravo')!.id;
    gi.link.close();
    await step(0.2);
    expect(left).toEqual(['Bravo']);
    expect(host.m.remoteHumans.has(id)).toBe(false);
    expect(host.m.isBot(host.m.players.find(c => c.id === id)!)).toBe(true);
    // A fresh pair: host leaves.
    const p2 = await pair();
    const ev: string[] = [];
    p2.nc.onEvent = (e) => ev.push(e.kind);
    p2.hi.link.close();
    await p2.step(0.3);
    expect(ev).toContain('hostLeft');
    void nc; void hi;
  });
});
