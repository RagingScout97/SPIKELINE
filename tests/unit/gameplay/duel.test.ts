// 1v1 online duel: two complete clients (each with its own world, bus,
// shooting and abilities) connected by an in-memory loopback link, on the
// real Crucible arena. Checks the round flow, shooter-decided hits, deaths,
// scoring, rematch, ability replication and disconnects.
import { describe, expect, it } from 'vitest';
import { EventBus } from '../../../src/core/EventBus';
import type { GameEvents } from '../../../src/core/events';
import { CollisionWorld, MASK } from '../../../src/physics/CollisionWorld';
import { ShootingSystem } from '../../../src/weapons/ShootingSystem';
import { Combatant } from '../../../src/entities/Combatant';
import { AbilitySystem } from '../../../src/abilities/AbilitySystem';
import { DuelController, type DuelEvent } from '../../../src/gameplay/DuelController';
import { loopbackPair, type NetLink } from '../../../src/net/NetLink';
import { parseMsg, cleanName } from '../../../src/net/protocol';
import { ARENA } from '../../../src/map/maps/arena';
import { DUEL } from '../../../src/data/duel';
import { stepMover } from '../../../src/player/Movement';
import { makeRng } from '../../../src/utils/rng';

const DT = 1 / 60;

function client(link: NetLink, name: string, agent: string, seed: number) {
  const world = new CollisionWorld();
  for (const b of ARENA.blocks) world.addBox({ x: b.min[0], y: b.min[1], z: b.min[2] }, { x: b.max[0], y: b.max[1], z: b.max[2] }, b.mask ?? MASK.ALL);
  for (const r of ARENA.ramps) world.addRamp({ minX: r.min[0], minZ: r.min[1], maxX: r.max[0], maxZ: r.max[1], axis: r.axis, y0: r.y0, y1: r.y1, baseY: r.baseY });
  const bus = new EventBus<GameEvents>();
  const rng = makeRng(seed);
  const all: Combatant[] = [];
  const shooting = new ShootingSystem(world, bus, rng, () => all);
  const abilities = new AbilitySystem(world, bus, rng, shooting, () => all, []);
  const local = new Combatant(1, name, link.isHost ? 'attackers' : 'defenders', true, 100);
  const remote = new Combatant(2, 'Opponent', link.isHost ? 'defenders' : 'attackers', false, 100);
  all.push(local, remote);
  const events: DuelEvent[] = [];
  const duel = new DuelController({ bus, shooting, abilities, local, remote, link, map: ARENA, name, agentId: agent, skinId: `${agent}.test-skin`, weaponSkins: { rifle: agent === 'mist' ? 'gold' : 'carbon' } });
  duel.onEvent = (e) => events.push(e);
  return { world, bus, shooting, abilities, local, remote, duel, events };
}

type Client = ReturnType<typeof client>;

function setup() {
  const [hl, gl] = loopbackPair();
  const host = client(hl, 'Hosty', 'mist', 1);
  const guest = client(gl, 'Guesty', 'phantom', 2);
  const step = (seconds: number) => {
    for (let t = 0; t < seconds - 1e-9; t += DT) {
      for (const c of [host, guest]) {
        if (c.local.alive) stepMover(c.local.mover, { forward: 0, right: 0, jump: false, walk: false, crouch: false, yaw: c.local.yaw }, c.world, DT);
        c.duel.update(DT);
      }
    }
  };
  return { host, guest, step, hl, gl };
}

/** Puts a client's local player at (x, z) on the floor, facing `yaw`. */
function place(c: Client, x: number, z: number, yaw: number) {
  c.local.placeAt(x, 0, z, yaw);
  c.local.mover.body.grounded = true;
}

/** Aims `c` at its view of the opponent's chest and fires its active weapon once. */
function shootAtChest(c: Client) {
  const eye = { x: 0, y: 0, z: 0 };
  c.local.eye(eye);
  const t = c.remote.pos;
  const dx = t.x - eye.x, dy = t.y + 1.15 - eye.y, dz = t.z - eye.z;
  c.local.yaw = Math.atan2(-dx, -dz);
  c.local.pitch = Math.atan2(dy, Math.hypot(dx, dz));
  return c.shooting.fire(c.local, null);
}

/** Both players live and facing each other 7 m apart in the open. */
function faceOff() {
  const s = setup();
  s.step(DUEL.firstPreRoundTime + 0.1);
  place(s.host, 0, -15, Math.PI);
  place(s.guest, 0, -8, 0);
  s.step(0.3); // states cross the wire, stand-ins catch up
  return s;
}

describe('duel round flow', () => {
  it('starts round 1 on both sides once the hello messages are exchanged', () => {
    const { host, guest, step } = setup();
    step(DT);
    expect(host.duel.phase).toBe('pre');
    expect(guest.duel.phase).toBe('pre');
    expect(host.duel.round).toBe(1);
    expect(guest.duel.round).toBe(1);
    expect(host.duel.remoteName).toBe('Guesty');
    expect(guest.duel.remoteName).toBe('Hosty');
    expect(guest.events.map(e => e.kind)).toContain('connected');
    // Each side wears the skin the other picked.
    expect(host.remote.skinId).toBe('phantom.test-skin');
    expect(guest.remote.skinId).toBe('mist.test-skin');
    expect(host.remote.weaponSkins).toEqual({ rifle: 'carbon' });
    expect(guest.remote.weaponSkins).toEqual({ rifle: 'gold' });
  });

  it('spawns the players at opposite ends with the round armor', () => {
    const { host, guest, step } = setup();
    step(DT);
    expect(host.local.pos.z).toBeLessThan(-20);
    expect(guest.local.pos.z).toBeGreaterThan(20);
    expect(host.local.health.armor).toBe(DUEL.armor);
    expect(guest.local.weapon?.def.id).toBe(DUEL.primaries[0]);
  });

  it('locks movement during the freeze and goes live after it on both sides', () => {
    const { host, guest, step } = setup();
    step(DT);
    expect(host.duel.moveLocked).toBe(true);
    step(DUEL.firstPreRoundTime + 0.1);
    expect(host.duel.phase).toBe('live');
    expect(guest.duel.phase).toBe('live');
    expect(guest.duel.combatLive).toBe(true);
    expect(host.abilities.enabled).toBe(true);
  });

  it('lets the player change primary only during the freeze', () => {
    const { host, step } = setup();
    step(DT);
    expect(host.duel.cyclePrimary()).toBe(DUEL.primaries[1]);
    expect(host.local.loadout.primary?.def.id).toBe(DUEL.primaries[1]);
    step(DUEL.firstPreRoundTime + 0.1);
    expect(host.duel.cyclePrimary()).toBeNull();
  });

  it('calls a timed-out round a draw with no point awarded', () => {
    const { host, guest, step } = setup();
    step(DUEL.firstPreRoundTime + DUEL.roundTime + 0.2);
    expect(host.duel.phase).toBe('end');
    expect(guest.events.some(e => e.kind === 'end' && e.winner === 'draw')).toBe(true);
    expect(host.duel.score).toEqual([0, 0]);
  });
});

describe('duel combat authority', () => {
  it('syncs each player position to the other side', () => {
    const { host, guest } = faceOff();
    expect(host.remote.pos.z).toBeCloseTo(guest.local.pos.z, 1);
    expect(guest.remote.pos.z).toBeCloseTo(host.local.pos.z, 1);
  });

  it('applies the shooter-decided hit to the victim and never to the local stand-in', () => {
    const { host, guest, step } = faceOff();
    shootAtChest(host);
    step(DT);
    expect(host.remote.health.hp).toBe(100); // the gate never damages the stand-in locally
    expect(guest.local.health.hp).toBeLessThan(100);
  });

  it('ignores the stand-in replay of the opponent shot (no double damage)', () => {
    const { host, guest, step } = faceOff();
    shootAtChest(guest); // guest shoots host: host applies only the 'h' message
    step(DT);
    const afterOne = host.local.health.hp;
    expect(afterOne).toBeLessThan(100);
    const lost = 100 - afterOne + (DUEL.armor - host.local.health.armor);
    expect(lost).toBeLessThanOrEqual(60); // one rifle body shot, not two
  });

  it('ends the round for the killer when the victim dies and scores it on both sides', () => {
    const { host, guest, step } = faceOff();
    for (let i = 0; i < 12 && guest.local.alive; i++) {
      host.local.loadout.primary!.refill();
      shootAtChest(host);
      step(0.15);
    }
    expect(guest.local.alive).toBe(false);
    expect(host.remote.alive).toBe(false);
    expect(host.duel.phase).toBe('end');
    expect(host.duel.score).toEqual([1, 0]);
    expect(guest.duel.score).toEqual([0, 1]);
    expect(guest.events.some(e => e.kind === 'end' && e.winner === 'remote')).toBe(true);
    // Next round: everyone respawns.
    step(DUEL.roundEndTime + 0.1);
    expect(guest.duel.round).toBe(2);
    expect(guest.local.alive).toBe(true);
    expect(host.remote.alive).toBe(true);
  });

  it('replicates an ability cast to the other side', () => {
    const { host, guest, step } = faceOff();
    expect(host.duel.castLocal('signature')).toBe(true);
    step(DT);
    expect(guest.abilities.entities.some(e => e.ownerId === guest.remote.id)).toBe(true);
  });
});

describe('duel match end', () => {
  it('finishes at the target score and restarts when both ask for a rematch', () => {
    const { host, guest, step } = setup();
    step(DT);
    for (let r = 0; r < DUEL.roundsToWin; r++) {
      step(DUEL.preRoundTime + (r === 0 ? DUEL.firstPreRoundTime - DUEL.preRoundTime : 0) + 0.1);
      guest.shooting.applyDamage(null, guest.local, 1000, 'body', 1, 'world'); // guest dies
      step(DUEL.roundEndTime + 0.1);
    }
    expect(host.duel.phase).toBe('matchEnd');
    expect(guest.events.some(e => e.kind === 'matchEnd' && !e.won)).toBe(true);
    expect(host.events.some(e => e.kind === 'matchEnd' && e.won)).toBe(true);
    host.duel.requestRematch();
    step(DT);
    expect(host.duel.phase).toBe('matchEnd');
    guest.duel.requestRematch();
    step(DT);
    expect(host.duel.phase).toBe('pre');
    expect(guest.duel.round).toBe(1);
    expect(guest.duel.score).toEqual([0, 0]);
  });

  it('reports a disconnect when the other player leaves', () => {
    const { host, guest, step } = setup();
    step(DT);
    guest.duel.leave();
    step(DT);
    expect(host.duel.phase).toBe('disconnected');
    expect(host.events.some(e => e.kind === 'disconnected')).toBe(true);
  });
});

describe('duel only ever fills the other side with a real player', () => {
  /** A link whose far end never answers (half-open WebRTC, unreachable peer). */
  function deadLink(isHost: boolean): NetLink {
    return { isHost, open: true, onMessage: null, onClose: null, send() { /* lost */ }, close() { this.open = false; } };
  }

  it('keeps the opponent hidden and drops the duel when no hello ever arrives', () => {
    const c = client(deadLink(true), 'Alone', 'mist', 3);
    for (let t = 0; t < DUEL.helloTimeout - 1; t += DT) c.duel.update(DT);
    expect(c.duel.remotePresent).toBe(false);
    expect(c.duel.phase).toBe('waiting');
    for (let t = 0; t < 2; t += DT) c.duel.update(DT);
    expect(c.duel.phase).toBe('disconnected');
    expect(c.events.some(e => e.kind === 'disconnected')).toBe(true);
  });

  it('shows the opponent only while their state keeps arriving, then drops a silent one', () => {
    const s = setup();
    s.step(1);
    expect(s.host.duel.remotePresent).toBe(true);
    s.gl.send = () => { /* the guest's packets stop reaching the host */ };
    s.step(DUEL.staleStateTime + 0.5);
    expect(s.host.duel.remotePresent).toBe(false);
    expect(s.host.duel.phase).not.toBe('disconnected');
    s.step(DUEL.silenceTimeout);
    expect(s.host.duel.phase).toBe('disconnected');
  });

  it('does not report hits on the hidden stand-in', () => {
    const s = setup();
    s.step(DUEL.firstPreRoundTime + 0.5);
    s.gl.send = () => { /* silent guest */ };
    s.step(DUEL.staleStateTime + 0.5);
    let hits = 0;
    const send = s.hl.send.bind(s.hl);
    s.hl.send = (m: object) => { if ((m as { t: string }).t === 'h') hits++; send(m); };
    place(s.host, 0, -15, Math.PI);
    s.host.remote.placeAt(0, 0, -8, 0);
    shootAtChest(s.host);
    expect(hits).toBe(0);
  });
});

describe('duel protocol', () => {
  it('rejects malformed or out-of-range messages', () => {
    expect(parseMsg(null)).toBeNull();
    expect(parseMsg({ t: 'h', dmg: 9999, z: 'head', pen: 0, w: 'rifle' })).toBeNull();
    expect(parseMsg({ t: 'h', dmg: 30, z: 'toe', pen: 0, w: 'rifle' })).toBeNull();
    expect(parseMsg({ t: 's', p: [0, 0], v: [0, 0, 0], y: 0, pi: 0, c: 0, g: 1, w: 'rifle', a: 0, hp: 100 })).toBeNull();
    expect(parseMsg({ t: 'nope' })).toBeNull();
    expect(parseMsg({ t: 'h', dmg: 30, z: 'head', pen: 0.5, w: 'rifle' })).not.toBeNull();
  });

  it('cleans display names', () => {
    expect(cleanName('<b>Ace</b>')).toBe('bAceb');
    expect(cleanName('   ')).toBe(''); // empty = guest
    expect(cleanName('x'.repeat(40)).length).toBe(16);
  });
});
