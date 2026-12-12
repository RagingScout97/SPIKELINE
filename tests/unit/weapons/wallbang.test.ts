import { describe, expect, it } from 'vitest';
import { WEAPONS } from '../../../src/data/weapons';
import { WeaponInstance } from '../../../src/weapons/WeaponLogic';
import { EventBus } from '../../../src/core/EventBus';
import type { GameEvents } from '../../../src/core/events';
import { CollisionWorld } from '../../../src/physics/CollisionWorld';
import { Combatant } from '../../../src/entities/Combatant';
import { ShootingSystem, exitDistance } from '../../../src/weapons/ShootingSystem';
import { makeRng } from '../../../src/utils/rng';

function setup(wallThickness: number) {
  const world = new CollisionWorld();
  world.addBox({ x: -50, y: -1, z: -50 }, { x: 50, y: 0, z: 50 });
  world.addBox({ x: -2, y: 0, z: -5 - wallThickness }, { x: 2, y: 3, z: -5 });
  const bus = new EventBus<GameEvents>();
  const shooter = new Combatant(1, 'p', 'attackers', true, 100);
  const target = new Combatant(2, 't', 'defenders', false, 100);
  shooter.placeAt(0, 0, 0, 0); target.placeAt(0, 0, -10, 0);
  shooter.mover.body.grounded = target.mover.body.grounded = true;
  shooter.pitch = -0.04; // body height
  const all = [shooter, target];
  const sys = new ShootingSystem(world, bus, makeRng(1), () => all);
  return { shooter, target, sys };
}

describe('wallbangs', () => {
  it('a rifle shot through thin cover hits the target behind for reduced damage', () => {
    const { shooter, target, sys } = setup(0.2);
    shooter.loadout.primary = new WeaponInstance(WEAPONS.rifle); shooter.activeSlot = 'primary';
    expect(sys.fire(shooter, null).hits.length).toBe(1);
    const dealt = 100 - target.health.hp;
    expect(dealt).toBeGreaterThan(0);
    expect(dealt).toBeLessThan(39);
  });

  it('thick cover still stops a rifle', () => {
    const { shooter, target, sys } = setup(1);
    shooter.loadout.primary = new WeaponInstance(WEAPONS.rifle); shooter.activeSlot = 'primary';
    expect(sys.fire(shooter, null).hits.length).toBe(0);
    expect(target.health.hp).toBe(100);
  });

  it('a shotgun never penetrates cover', () => {
    const { shooter, target, sys } = setup(0.05);
    shooter.loadout.primary = new WeaponInstance(WEAPONS.shotgun); shooter.activeSlot = 'primary';
    sys.fire(shooter, null);
    expect(target.health.hp).toBe(100);
  });

  it('a diagonal ray across a block corner travels only a short chord inside it', () => {
    const box = { minX: 0, minY: 0, minZ: 0, maxX: 2, maxY: 3, maxZ: 2 };
    const s = Math.SQRT1_2;
    // enters the x=0 face 0.2 m from the corner, heading diagonally out through z=2
    const d = exitDistance(box as never, { x: 0, y: 1, z: 1.8 }, { x: s, y: 0, z: s });
    expect(d).toBeCloseTo(0.2 * Math.SQRT2, 5);
    // straight through the middle is the full 2 m
    expect(exitDistance(box as never, { x: 0, y: 1, z: 1 }, { x: 1, y: 0, z: 0 })).toBeCloseTo(2, 5);
  });
});
