// Aegis (Barrier Wall, Healing Pulse, Defensive Sensor, Fortress), tested
// headlessly in a small walled arena.
import { describe, expect, it } from 'vitest';
import { EventBus } from '../../../src/core/EventBus';
import type { GameEvents } from '../../../src/core/events';
import { CollisionWorld, MASK } from '../../../src/physics/CollisionWorld';
import { ShootingSystem } from '../../../src/weapons/ShootingSystem';
import { Combatant } from '../../../src/entities/Combatant';
import { AbilitySystem } from '../../../src/abilities/AbilitySystem';
import type { AbilityEntity } from '../../../src/abilities/types';
import { stepMover } from '../../../src/player/Movement';
import { makeRng } from '../../../src/utils/rng';
import { AEGIS } from '../../../src/data/agents/aegis';

const DT = 1 / 60;

function arena() {
  const world = new CollisionWorld();
  world.addBox({ x: -40, y: -1, z: -40 }, { x: 40, y: 0, z: 40 }); // floor
  world.addBox({ x: -6, y: 0, z: -21 }, { x: 6, y: 4, z: -20 }); // wall at z = −20
  // A corridor east of the origin: walls at x = 17 and x = 23 (z −15..−5).
  world.addBox({ x: 16, y: 0, z: -15 }, { x: 17, y: 3, z: -5 });
  world.addBox({ x: 23, y: 0, z: -15 }, { x: 24, y: 3, z: -5 });
  const bus = new EventBus<GameEvents>();
  const rng = makeRng(5);
  const all: Combatant[] = [];
  const shooting = new ShootingSystem(world, bus, rng, () => all);
  const sys = new AbilitySystem(world, bus, rng, shooting, () => all);
  sys.enabled = true;
  /** Combatants that walk forward (along their yaw) each tick. */
  const walking = new Set<Combatant>();
  const mk = (id: number, squad: 0 | 1, x: number, z: number, yaw: number, agent: string) => {
    const c = new Combatant(id, `c${id}`, squad === 0 ? 'attackers' : 'defenders', id === 1, 100);
    c.squad = squad;
    c.placeAt(x, 0, z, yaw);
    all.push(c);
    sys.setAgent(c, agent);
    return c;
  };
  const run = (seconds: number) => {
    for (let t = 0; t < seconds; t += DT) {
      sys.preMove();
      for (const c of all) stepMover(c.mover, { forward: walking.has(c) ? 1 : 0, right: 0, jump: false, walk: false, crouch: false, yaw: c.yaw }, world, DT);
      sys.update(DT);
    }
  };
  const shoot = (e: AbilityEntity, damage: number) =>
    bus.emit('impact', { point: e.pos, normal: { x: 0, y: 1, z: 0 }, owner: e, damage, shooterId: 99 });
  const ents = (kind: string) => sys.entities.filter(e => e.kind === kind);
  return { world, bus, sys, all, mk, run, walking, shoot, ents };
}

const P = {
  wall: AEGIS.abilities[0].params, heal: AEGIS.abilities[1].params, sensor: AEGIS.abilities[2].params, fort: AEGIS.abilities[3].params,
};

describe('Barrier Wall', () => {
  it('raised wall blocks bullets, vision and movement', () => {
    const { sys, mk, run, walking, world } = arena();
    const aegis = mk(1, 0, 0, 0, 0, 'aegis'); // faces −Z
    sys.stateOf(aegis)!.charges[0] = 1;
    expect(sys.activate(aegis, 'ability1')).toBe('ok');
    const hit = world.raycast({ x: 0, y: 1.6, z: 0 }, { x: 0, y: 0, z: -1 }, 10, MASK.BULLET);
    expect(hit?.distance).toBeCloseTo(P.wall.distance - P.wall.thickness / 2, 1);
    expect(sys.canSee({ x: 1, y: 1.6, z: 0 }, { x: 1, y: 1.6, z: -8 })).toBe(false);
    // An enemy walking toward the wall from the far side stops at it.
    const enemy = mk(2, 1, 0.5, -8, Math.PI, 'echo'); // faces +Z
    walking.add(enemy);
    run(3);
    expect(enemy.pos.z).toBeLessThan(-P.wall.distance - 0.2);
  });

  it('diagonal wall still blocks a bullet along the view', () => {
    const { sys, mk, world } = arena();
    const aegis = mk(1, 0, 0, 0, Math.PI / 4, 'aegis');
    sys.stateOf(aegis)!.charges[0] = 1;
    expect(sys.activate(aegis, 'ability1')).toBe('ok');
    const wall = sys.entities.find(e => e.kind === 'barrierWall')!;
    expect(wall.colliders.length).toBeGreaterThan(1);
    const f = { x: -Math.sin(Math.PI / 4), y: 0, z: -Math.cos(Math.PI / 4) };
    for (const off of [-2, 0, 2]) { // sweep along the wall's width
      const o = { x: Math.cos(Math.PI / 4) * off, y: 1.6, z: -Math.sin(Math.PI / 4) * off };
      expect(world.raycast(o, f, 10, MASK.BULLET)?.distance ?? 99).toBeLessThan(P.wall.distance + 0.5);
    }
  });

  it('enough damage breaks it and removes its colliders', () => {
    const { sys, mk, run, shoot, world, ents } = arena();
    const aegis = mk(1, 0, 0, 0, 0, 'aegis');
    sys.stateOf(aegis)!.charges[0] = 1;
    sys.activate(aegis, 'ability1');
    const wall = ents('barrierWall')[0];
    shoot(wall, P.wall.hp / 2);
    run(DT);
    expect(ents('barrierWall').length).toBe(1);
    shoot(wall, P.wall.hp / 2);
    run(DT);
    expect(ents('barrierWall').length).toBe(0);
    expect(world.raycast({ x: 0, y: 1.6, z: 0 }, { x: 0, y: 0, z: -1 }, 10, MASK.BULLET)).toBeNull();
  });

  it('wall duration ends it expires', () => {
    const { sys, mk, run, ents } = arena();
    const aegis = mk(1, 0, 0, 0, 0, 'aegis');
    sys.stateOf(aegis)!.charges[0] = 1;
    sys.activate(aegis, 'ability1');
    run(P.wall.duration + 0.1);
    expect(ents('barrierWall').length).toBe(0);
  });
});

describe('Healing Pulse', () => {
  it('hurt user and nearby ally heal by total, enemy and distant ally do not', () => {
    const { sys, mk, run } = arena();
    const aegis = mk(1, 0, 0, 0, 0, 'aegis');
    const ally = mk(2, 0, 3, 0, 0, 'echo');
    const far = mk(3, 0, 30, 0, 0, 'echo');
    const enemy = mk(4, 1, -3, 0, 0, 'echo');
    for (const c of [aegis, ally, far, enemy]) c.health.hp = 30;
    sys.stateOf(aegis)!.charges[1] = 1;
    expect(sys.activate(aegis, 'ability2')).toBe('ok');
    run(P.heal.duration + 0.2);
    expect(aegis.health.hp).toBe(30 + P.heal.total);
    expect(ally.health.hp).toBe(30 + P.heal.total);
    expect(far.health.hp).toBe(30);
    expect(enemy.health.hp).toBe(30);
  });
});

describe('Defensive Sensor', () => {
  it('enemy in radius with line of sight revealed, enemy behind wall not', () => {
    const { sys, mk, run, ents } = arena();
    const aegis = mk(1, 0, 0, -14, 0, 'aegis');
    const seen = mk(2, 1, 5, -16, 0, 'echo');
    const hidden = mk(3, 1, 0, -23, 0, 'echo'); // behind the z = −20 wall, within radius
    aegis.pitch = -0.4;
    expect(sys.activate(aegis, 'signature')).toBe('ok');
    const sensor = ents('defensiveSensor')[0];
    expect(sensor.pos.y).toBeLessThan(0.5); // on the floor
    run(1);
    expect(seen.status.reveal).toBeGreaterThan(0);
    expect(hidden.status.reveal).toBe(0);
  });

  it('sensor shot destroyed', () => {
    const { sys, mk, run, shoot, ents } = arena();
    const aegis = mk(1, 0, 0, 0, 0, 'aegis');
    aegis.pitch = -0.4;
    sys.activate(aegis, 'signature');
    shoot(ents('defensiveSensor')[0], P.sensor.hp);
    run(DT);
    expect(ents('defensiveSensor').length).toBe(0);
  });
});

describe('Fortress', () => {
  it('ally inside takes reduced damage, enemy inside slowed, enemy outside unaffected', () => {
    const { sys, mk, run } = arena();
    const aegis = mk(1, 0, 0, 0, 0, 'aegis');
    const ally = mk(2, 0, 2, 0, 0, 'echo');
    const inside = mk(3, 1, -3, 0, 0, 'echo');
    const outside = mk(4, 1, 20, 0, 0, 'echo');
    sys.addUlt(aegis, 10);
    expect(sys.activate(aegis, 'ultimate')).toBe('ok');
    run(0.5);
    expect(ally.status.dmgReduceAmount).toBeCloseTo(P.fort.dmgReduce);
    expect(ally.health.damageTakenMult).toBeLessThan(1);
    expect(inside.status.slowAmount).toBeCloseTo(P.fort.slow);
    expect(inside.status.dmgReduce).toBe(0);
    expect(outside.status.slow).toBe(0);
    run(P.fort.duration + 0.5);
    expect(ally.status.dmgReduce).toBe(0);
  });
});
