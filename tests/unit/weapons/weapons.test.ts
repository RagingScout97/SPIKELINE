import { describe, expect, it } from 'vitest';
import { WEAPONS } from '../../../src/data/weapons';
import { WeaponInstance, computeSpread, shotDamage } from '../../../src/weapons/WeaponLogic';
import { Health } from '../../../src/gameplay/Health';
import { EventBus } from '../../../src/core/EventBus';
import type { GameEvents } from '../../../src/core/events';
import { CollisionWorld } from '../../../src/physics/CollisionWorld';
import { Combatant } from '../../../src/entities/Combatant';
import { ShootingSystem } from '../../../src/weapons/ShootingSystem';
import { makeRng } from '../../../src/utils/rng';

const still = { speedFrac: 0, airborne: false, crouched: false, ads: false };

describe('WeaponInstance', () => {
  it('fires at its fire rate and spends ammo', () => {
    const w = new WeaponInstance(WEAPONS.rifle);
    let shots = 0;
    for (let i = 0; i < 60; i++) { if (w.tryFire(true)) shots++; w.update(1 / 60, true); }
    expect(shots).toBeGreaterThanOrEqual(9);
    expect(shots).toBeLessThanOrEqual(11);
    expect(w.ammo).toBe(25 - shots);
  });

  it('semi-auto needs the trigger released between shots', () => {
    const w = new WeaponInstance(WEAPONS.pistol);
    let shots = 0;
    for (let i = 0; i < 60; i++) { if (w.tryFire(true)) shots++; w.update(1 / 60, true); }
    expect(shots).toBe(1);
    w.update(1 / 60, false);
    expect(w.tryFire(true)).toBe(true);
  });

  it('reloads from reserve after reloadTime, and auto-reloads on empty', () => {
    const w = new WeaponInstance(WEAPONS.pistol);
    w.ammo = 1;
    w.tryFire(true);
    expect(w.reloading).toBe(true);
    for (let t = 0; t < WEAPONS.pistol.reloadTime + 0.05; t += 1 / 60) w.update(1 / 60, false);
    expect(w.ammo).toBe(12);
    expect(w.reserve).toBe(36 - 12);
  });

  it('cannot fire while equipping', () => {
    const w = new WeaponInstance(WEAPONS.rifle);
    w.equip();
    expect(w.tryFire(true)).toBe(false);
  });
});

describe('accuracy and damage', () => {
  it('moving and jumping are less accurate; crouch and ADS more', () => {
    const d = WEAPONS.rifle, w = { bloom: 0 };
    const base = computeSpread(d, w, still);
    expect(computeSpread(d, w, { ...still, speedFrac: 1 })).toBeGreaterThan(base * 5);
    expect(computeSpread(d, w, { ...still, airborne: true })).toBeGreaterThan(base * 5);
    expect(computeSpread(d, w, { ...still, crouched: true })).toBeLessThan(base);
    expect(computeSpread(d, w, { ...still, ads: true })).toBeLessThan(base);
  });

  it('scoped sniper is pin-point when still', () => {
    expect(computeSpread(WEAPONS.sniper, { bloom: 0 }, { ...still, ads: true })).toBe(0);
    expect(computeSpread(WEAPONS.sniper, { bloom: 0 }, still)).toBeGreaterThan(0.05);
  });

  it('headshots beat body shots; falloff applies', () => {
    expect(shotDamage(WEAPONS.rifle, 'head', 10)).toBe(156);
    expect(shotDamage(WEAPONS.rifle, 'body', 10)).toBe(39);
    expect(shotDamage(WEAPONS.rifle, 'legs', 10)).toBeLessThan(39);
    expect(shotDamage(WEAPONS.shotgun, 'body', 30)).toBeLessThan(shotDamage(WEAPONS.shotgun, 'body', 5));
    expect(shotDamage(WEAPONS.smg, 'body', 50)).toBe(Math.round(26 * 0.65));
  });

  it('armor absorbs part of non-penetrating damage', () => {
    const h = new Health(100); h.armor = 50;
    const dealt = h.damage(39, 0);
    expect(dealt).toBeLessThan(39);
    expect(h.armor).toBeLessThan(50);
    const h2 = new Health(100);
    expect(h2.damage(39, 0)).toBe(39);
  });
});

describe('ShootingSystem', () => {
  function setup() {
    const world = new CollisionWorld();
    world.addBox({ x: -50, y: -1, z: -50 }, { x: 50, y: 0, z: 50 });
    const bus = new EventBus<GameEvents>();
    const shooter = new Combatant(1, 'p', 'attackers', true, 100);
    const target = new Combatant(2, 't', 'defenders', false, 100);
    shooter.placeAt(0, 0, 0, 0); target.placeAt(0, 0, -10, 0);
    shooter.mover.body.grounded = target.mover.body.grounded = true;
    const all = [shooter, target];
    const sys = new ShootingSystem(world, bus, makeRng(1), () => all);
    return { world, bus, shooter, target, sys };
  }

  it('a level rifle shot at a standing target hits the head and kills', () => {
    const { bus, shooter, target, sys } = setup();
    shooter.loadout.primary = new WeaponInstance(WEAPONS.rifle); shooter.activeSlot = 'primary';
    const kills: unknown[] = []; bus.on('kill', k => kills.push(k));
    const r = sys.fire(shooter, null);
    expect(r.hits[0]?.zone).toBe('head');
    expect(target.alive).toBe(false);
    expect(kills.length).toBe(1);
    expect(shooter.kills).toBe(1);
  });

  it('aiming lower hits the body; walls block shots', () => {
    const { world, shooter, target, sys } = setup();
    shooter.loadout.primary = new WeaponInstance(WEAPONS.rifle); shooter.activeSlot = 'primary';
    shooter.pitch = -0.04; // ~0.4 m lower at 10 m
    expect(sys.fire(shooter, null).hits[0]?.zone).toBe('body');
    world.addBox({ x: -2, y: 0, z: -6 }, { x: 2, y: 3, z: -5 });
    expect(sys.fire(shooter, null).hits.length).toBe(0);
    expect(target.health.hp).toBe(100 - 39);
  });

  it('teammates are not damaged; knife backstab one-shots', () => {
    const { shooter, target, sys } = setup();
    target.team = 'attackers';
    shooter.loadout.primary = new WeaponInstance(WEAPONS.rifle); shooter.activeSlot = 'primary';
    expect(sys.fire(shooter, null).hits.length).toBe(0);
    target.team = 'defenders';
    target.placeAt(0, 0, -1.5, 0); // facing away (same yaw)
    target.mover.body.grounded = true;
    shooter.loadout.melee = new WeaponInstance(WEAPONS.knife); shooter.activeSlot = 'melee';
    shooter.pitch = -0.3;
    sys.fire(shooter, null);
    expect(target.alive).toBe(false);
  });
});
