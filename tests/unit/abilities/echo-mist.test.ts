// Echo and Mist behaviours, tested headlessly in a small walled arena.
import { describe, expect, it } from 'vitest';
import { EventBus } from '../../../src/core/EventBus';
import type { GameEvents } from '../../../src/core/events';
import { CollisionWorld, MASK } from '../../../src/physics/CollisionWorld';
import { ShootingSystem } from '../../../src/weapons/ShootingSystem';
import { Combatant } from '../../../src/entities/Combatant';
import { AbilitySystem } from '../../../src/abilities/AbilitySystem';
import type { AbilitySlot } from '../../../src/abilities/types';
import { stepMover } from '../../../src/player/Movement';
import { makeRng } from '../../../src/utils/rng';
import { ECHO } from '../../../src/data/agents/echo';
import { MIST } from '../../../src/data/agents/mist';

const DT = 1 / 60;
const SLOT_I: Record<AbilitySlot, number> = { ability1: 0, ability2: 1, signature: 2, ultimate: 3 };

function arena() {
  const world = new CollisionWorld();
  world.addBox({ x: -40, y: -1, z: -40 }, { x: 40, y: 0, z: 40 }); // floor
  world.addBox({ x: -6, y: 0, z: -21 }, { x: 6, y: 4, z: -20 }); // wall at z = −20 (x −6..6)
  const bus = new EventBus<GameEvents>();
  const rng = makeRng(5);
  const all: Combatant[] = [];
  const shooting = new ShootingSystem(world, bus, rng, () => all);
  const sys = new AbilitySystem(world, bus, rng, shooting, () => all);
  sys.enabled = true;
  const mk = (id: number, squad: 0 | 1, x: number, z: number, yaw: number, agent: string) => {
    const c = new Combatant(id, `c${id}`, squad === 0 ? 'attackers' : 'defenders', id === 1, 100);
    c.squad = squad;
    c.placeAt(x, 0, z, yaw);
    all.push(c);
    sys.setAgent(c, agent);
    return c;
  };
  const run = (seconds: number) => { for (let t = 0; t < seconds; t += DT) { sys.preMove(); for (const c of all) stepMover(c.mover, { forward: 0, right: 0, jump: false, walk: false, crouch: false, yaw: c.yaw }, world, DT); sys.update(DT); } };
  /** Gives a charge (or a full ultimate) and uses the slot. */
  const use = (c: Combatant, slot: AbilitySlot) => {
    if (slot === 'ultimate') sys.addUlt(c, 99); else sys.stateOf(c)!.charges[SLOT_I[slot]] = 1;
    return sys.activate(c, slot);
  };
  /** Moves `c` to stand at (x, z). */
  const put = (c: Combatant, x: number, z: number) => c.placeAt(x, 0, z, c.yaw);
  return { world, bus, sys, all, mk, run, use, put };
}

describe('Recon Drone', () => {
  it('drone flying past an enemy reveals it but not an enemy behind a wall', () => {
    const { sys, mk, run, use } = arena();
    const scout = mk(1, 0, 0, 0, 0, 'echo');
    const passed = mk(2, 1, -8, -18, 0, 'mist'); // out of scan range at launch, in range near the wall
    const behind = mk(3, 1, 0, -30, 0, 'mist'); // behind the wall the drone stops against
    expect(use(scout, 'ability1')).toBe('ok');
    run(0.5);
    expect(passed.status.reveal).toBe(0);
    run(3);
    const drone = sys.entities.find(e => e.kind === 'reconDrone')!;
    expect(drone.state).toBe('stopped');
    expect(drone.pos.z).toBeGreaterThan(-20);
    expect(passed.status.reveal).toBeGreaterThan(0);
    expect(behind.status.reveal).toBe(0);
    run(ECHO.abilities[0].params.life);
    expect(sys.entities.some(e => e.kind === 'reconDrone')).toBe(false);
  });

  it('drone shot with enough damage its collider moves with it and it is destroyed', () => {
    const { sys, mk, run, use, bus, world } = arena();
    const scout = mk(1, 0, 0, 0, 0, 'echo');
    use(scout, 'ability1');
    run(1);
    const drone = sys.entities.find(e => e.kind === 'reconDrone')!;
    // A bullet ray aimed at the drone's current position hits its collider.
    const o = { x: drone.pos.x + 5, y: drone.pos.y, z: drone.pos.z };
    const hit = world.raycast(o, { x: -1, y: 0, z: 0 }, 10, MASK.BULLET);
    expect(hit?.box?.owner).toBe(drone);
    bus.emit('impact', { point: drone.pos, normal: { x: 1, y: 0, z: 0 }, owner: drone, damage: ECHO.abilities[0].params.hp, shooterId: 9 });
    run(DT);
    expect(sys.entities.some(e => e.kind === 'reconDrone')).toBe(false);
    expect(world.raycast(o, { x: -1, y: 0, z: 0 }, 10, MASK.BULLET)).toBeNull();
  });
});

describe('Tracking Dart', () => {
  it('dart hitting an enemy reveals it for the reveal time', () => {
    const { mk, use } = arena();
    const scout = mk(1, 0, 0, 0, 0, 'echo');
    const ally = mk(2, 0, 0, -5, 0, 'mist'); // allies do not stop the dart
    const target = mk(3, 1, 0, -12, 0, 'mist');
    const other = mk(4, 1, 6, -12, 0, 'mist');
    expect(use(scout, 'signature')).toBe('ok');
    expect(target.status.reveal).toBe(ECHO.abilities[2].params.reveal);
    expect(other.status.reveal).toBe(0);
    expect(ally.status.reveal).toBe(0);
  });

  it('dart missing reveals nobody and shows a short beam', () => {
    const { sys, mk, use, run } = arena();
    const scout = mk(1, 0, 0, 0, Math.PI, 'echo'); // looks toward +Z, away from the enemy
    const enemy = mk(2, 1, 0, -12, 0, 'mist');
    use(scout, 'signature');
    expect(enemy.status.reveal).toBe(0);
    const beam = sys.entities.find(e => e.kind === 'trackingDart')!;
    expect(beam.state).toBe('miss');
    expect(beam.shape?.type).toBe('beam');
    run(0.5);
    expect(sys.entities.some(e => e.kind === 'trackingDart')).toBe(false);
  });

  it('dart aimed at an enemy behind a wall reveals nobody', () => {
    const { mk, use } = arena();
    const scout = mk(1, 0, 0, 0, 0, 'echo');
    const hidden = mk(2, 1, 0, -30, 0, 'mist');
    use(scout, 'signature');
    expect(hidden.status.reveal).toBe(0);
  });
});

describe('Surveillance Grid', () => {
  it('grid reveals every living enemy anywhere in each pulse but no allies', () => {
    const { sys, mk, run, use } = arena();
    const scout = mk(1, 0, 0, 0, 0, 'echo');
    const ally = mk(2, 0, 5, 5, 0, 'mist');
    const far = mk(3, 1, 0, -35, 0, 'mist'); // behind the wall
    const near = mk(4, 1, 20, 20, 0, 'mist');
    const p = ECHO.abilities[3].params;
    expect(use(scout, 'ultimate')).toBe('ok');
    run(DT * 2);
    expect(far.status.reveal).toBeGreaterThan(0);
    expect(near.status.reveal).toBeGreaterThan(0);
    expect(ally.status.reveal).toBe(0);
    run(p.reveal + 0.1); // first reveal faded before the second pulse
    expect(far.status.reveal).toBe(0);
    run(p.interval - p.reveal);
    expect(far.status.reveal).toBeGreaterThan(0);
    run(p.interval * p.pulses);
    expect(sys.entities.some(e => e.kind === 'surveillanceGrid')).toBe(false);
  });
});

describe('Smoke Wall', () => {
  it('wall blocks sight across its line and not beside it, then expires', () => {
    const { sys, mk, run, use } = arena();
    const c = mk(1, 0, 0, 0, 0, 'mist');
    const p = MIST.abilities[2].params;
    expect(use(c, 'signature')).toBe('ok');
    expect(sys.entities.filter(e => e.kind === 'smokeWall').length).toBe(p.puffs);
    run(1);
    for (const z of [-3, -8, -13]) expect(sys.canSee({ x: -10, y: 1.6, z }, { x: 10, y: 1.6, z })).toBe(false);
    expect(sys.canSee({ x: 8, y: 1.6, z: 5 }, { x: 8, y: 1.6, z: -18 })).toBe(true);
    run(p.duration + 1);
    expect(sys.entities.some(e => e.kind === 'smokeWall')).toBe(false);
  });
});

describe('Blackout', () => {
  it('blackout nearsights only enemies after the delay', () => {
    const { mk, run, use } = arena();
    const c = mk(1, 0, 0, 0, 0, 'mist');
    const ally = mk(2, 0, 3, 0, 0, 'mist');
    const e1 = mk(3, 1, 0, -35, 0, 'mist');
    const e2 = mk(4, 1, 20, 10, 0, 'echo');
    const p = MIST.abilities[3].params;
    expect(use(c, 'ultimate')).toBe('ok');
    run(p.delay - 0.2);
    expect(e1.status.nearsight).toBe(0);
    run(0.3);
    expect(e1.status.nearsight).toBeGreaterThan(p.nearsight - 0.3);
    expect(e2.status.nearsight).toBeGreaterThan(p.nearsight - 0.3);
    expect(ally.status.nearsight).toBe(0);
    expect(c.status.nearsight).toBe(0);
  });
});

describe('Flame Zone', () => {
  it('fire damages everyone standing in it over time including allies and the owner', () => {
    const { sys, mk, run, use, put } = arena();
    const c = mk(1, 0, 0, 0, 0, 'mist');
    c.pitch = -0.3;
    const enemy = mk(2, 1, 20, 20, 0, 'mist');
    const ally = mk(3, 0, 20, -20, 0, 'mist');
    const outside = mk(4, 1, 25, 25, 0, 'mist');
    expect(use(c, 'ability2')).toBe('ok');
    run(2.6);
    const zone = sys.entities.find(e => e.kind === 'flameZone')!;
    expect(zone.state).toBe('zone');
    put(enemy, zone.pos.x + 1, zone.pos.z);
    put(ally, zone.pos.x - 1, zone.pos.z);
    put(c, zone.pos.x, zone.pos.z + 1);
    run(0.55);
    const hpEnemyHalf = enemy.health.hp;
    expect(hpEnemyHalf).toBeLessThan(100);
    run(0.5);
    const dps = MIST.abilities[1].params.dps;
    expect(enemy.health.hp).toBeLessThan(hpEnemyHalf); // keeps burning
    expect(enemy.health.hp).toBeLessThanOrEqual(100 - dps * 0.75);
    expect(ally.health.hp).toBeLessThan(100);
    expect(c.health.hp).toBeLessThan(100);
    expect(outside.health.hp).toBe(100);
  });
});
