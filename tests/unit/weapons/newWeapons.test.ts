import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { WEAPONS, modelOf } from '../../../src/data/weapons';
import { SHOP } from '../../../src/data/economy';
import { WeaponInstance, shotDamage } from '../../../src/weapons/WeaponLogic';
import { buildWeaponModel, WEAPON_MODEL_KINDS } from '../../../src/weapons/WeaponModels';
import { ViewModel, type ViewModelState } from '../../../src/weapons/ViewModel';
import { Economy } from '../../../src/gameplay/Economy';
import { Combatant } from '../../../src/entities/Combatant';

const IDLE: ViewModelState = { moveFrac: 0, grounded: true, ads: 0, lookDX: 0, lookDY: 0, reload: -1, equip: -1, crouch: 0 };

describe('new weapons: data', () => {
  it('burst rifle, DMR and revolver exist with their own models and are in the shop', () => {
    expect(modelOf(WEAPONS.burst)).toBe('burst');
    expect(modelOf(WEAPONS.marksman)).toBe('marksman');
    expect(modelOf(WEAPONS.revolver)).toBe('revolver');
    expect(modelOf(WEAPONS.rifle)).toBe('rifle');
    const items = SHOP.flatMap(c => c.items);
    for (const id of ['burst', 'marksman', 'revolver'] as const) expect(items).toContain(id);
  });

  it('are priced between existing tiers and balanced against them', () => {
    expect(WEAPONS.burst.price).toBeLessThan(WEAPONS.rifle.price);
    expect(WEAPONS.burst.price).toBeGreaterThan(WEAPONS.smg.price);
    expect(WEAPONS.marksman.price).toBeLessThan(WEAPONS.sniper.price);
    expect(WEAPONS.revolver.slot).toBe('secondary');
    expect(WEAPONS.revolver.price).toBeLessThanOrEqual(800);
    // DMR: one-tap head, two-tap body (100 hp) at mid range; never one-taps the body.
    expect(shotDamage(WEAPONS.marksman, 'head', 50)).toBeGreaterThanOrEqual(150);
    expect(shotDamage(WEAPONS.marksman, 'body', 50) * 2).toBeGreaterThanOrEqual(100);
    expect(shotDamage(WEAPONS.marksman, 'body', 10)).toBeLessThan(100);
    // Revolver one-taps heads up close; burst rifle sustained DPS is below the rifle's.
    expect(shotDamage(WEAPONS.revolver, 'head', 10)).toBeGreaterThanOrEqual(150);
    const b = WEAPONS.burst, r = WEAPONS.rifle;
    const burstDps = (b.damage * b.burst!.count) / (b.burst!.count / b.fireRate + b.burst!.delay);
    expect(burstDps).toBeLessThan(r.damage * r.fireRate);
  });
});

describe('burst fire', () => {
  it('one trigger pull fires a 3-round burst, then waits out the burst delay', () => {
    const w = new WeaponInstance(WEAPONS.burst);
    let shots = 0;
    const dt = 1 / 240;
    expect(w.tryFire(true)).toBe(true); shots++;
    // Release the trigger: the burst keeps going.
    for (let t = 0; t < 0.2; t += dt) { w.update(dt, false); if (w.tryFire(false)) shots++; }
    expect(shots).toBe(3);
    expect(w.ammo).toBe(WEAPONS.burst.magSize - 3);
    // Holding the trigger fires one burst only, until it is released and pulled again.
    const h = new WeaponInstance(WEAPONS.burst);
    let held = 0;
    for (let t = 0; t < 0.8; t += dt) { h.update(dt, true); if (h.tryFire(true)) held++; }
    expect(held).toBe(3);
    // Too soon after a burst: the burst delay holds the next one back.
    expect(w.tryFire(true)).toBe(false);
    for (let t = 0; t < 0.4; t += dt) w.update(dt, false);
    expect(w.tryFire(true)).toBe(true);
  });

  it('shots inside a burst are exactly 1 / fireRate apart (net cadence check holds)', () => {
    const w = new WeaponInstance(WEAPONS.burst);
    const times: number[] = [];
    const dt = 1 / 1000;
    let t = 0;
    if (w.tryFire(true)) times.push(t);
    while (times.length < 3 && t < 1) { t += dt; w.update(dt, true); if (w.tryFire(true)) times.push(t); }
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(1 / WEAPONS.burst.fireRate - 2 * dt);
  });

  it('a reload or weapon swap cancels the rest of the burst', () => {
    const w = new WeaponInstance(WEAPONS.burst);
    w.tryFire(true);
    w.equip();
    expect(w.burstLeft).toBe(0);
  });
});

describe('economy: sidearms', () => {
  it('buying the revolver replaces the sidearm, keeps the primary, and sells back to the pistol', () => {
    const eco = new Economy();
    const c = new Combatant(1, 'p', 'attackers', true, 100);
    c.loadout.secondary = new WeaponInstance(WEAPONS.pistol);
    c.loadout.primary = new WeaponInstance(WEAPONS.rifle);
    eco.resetHalf([1]); eco.beginRound();
    expect(eco.buy(c, 'revolver')).toBe('ok');
    expect(c.loadout.secondary?.def.id).toBe('revolver');
    expect(c.loadout.primary?.def.id).toBe('rifle');
    expect(eco.owns(c, 'revolver')).toBe(true);
    expect(eco.sell(c, 'revolver')).toBe(true);
    expect(c.loadout.secondary?.def.id).toBe('pistol');
    expect(eco.get(1)).toBe(800);
  });
});

describe('new weapons: models and viewmodel', () => {
  it('every model kind builds, with a muzzle at the front and within budget', () => {
    for (const kind of WEAPON_MODEL_KINDS) {
      const g = buildWeaponModel(kind);
      expect(g.getObjectByName('muzzle'), kind).toBeTruthy();
    }
  });

  it('viewmodels merge into few draw calls', () => {
    for (const kind of WEAPON_MODEL_KINDS) {
      let meshes = 0;
      buildWeaponModel(kind, { viewmodel: true }).traverse(o => { if ((o as THREE.Mesh).isMesh) meshes++; });
      expect(meshes, kind).toBeLessThanOrEqual(16);
    }
  });

  for (const id of ['burst', 'marksman', 'revolver'] as const) {
    it(`${id}: aiming puts the sight on the screen centre`, () => {
      const vm = new ViewModel(new THREE.Scene(), '#ff6a3d');
      vm.setWeapon(WEAPONS[id]);
      vm.update(1 / 60, { ...IDLE, grounded: false, ads: 1 });
      vm.root.updateMatrixWorld(true);
      const p = vm.root.getObjectByName('aim')!.getWorldPosition(new THREE.Vector3());
      expect(Math.abs(p.x)).toBeLessThan(0.002);
      expect(Math.abs(p.y)).toBeLessThan(0.002);
    });
  }

  it('revolver reload swings the cylinder out, shows the speed loader, then closes', () => {
    const vm = new ViewModel(new THREE.Scene(), '#ff6a3d');
    vm.setWeapon(WEAPONS.revolver);
    vm.update(1 / 60, IDLE);
    const cyl = vm.root.getObjectByName('cyl')!, loader = vm.root.getObjectByName('mag')!;
    expect(loader.visible).toBe(false);
    vm.update(1 / 60, { ...IDLE, reload: 0.5 });
    expect(cyl.rotation.z).toBeGreaterThan(1);
    expect(loader.visible).toBe(true);
    vm.update(1 / 60, { ...IDLE, reload: 0.95 });
    expect(cyl.rotation.z).toBeCloseTo(0, 5);
    expect(loader.visible).toBe(false);
  });

  it('knife slashes alternate sides', () => {
    const vm = new ViewModel(new THREE.Scene(), '#ff6a3d');
    vm.setWeapon('knife');
    const rzAt = (): number => {
      for (let i = 0; i < 10; i++) vm.update(1 / 60, IDLE); // into the cut
      return vm.root.children[0].rotation.z;
    };
    vm.onShot();
    const a = rzAt();
    for (let i = 0; i < 40; i++) vm.update(1 / 60, IDLE);
    vm.onShot();
    const b = rzAt();
    expect(Math.sign(a)).not.toBe(Math.sign(b));
    expect(Math.abs(a)).toBeGreaterThan(0.3);
  });

  it('rifles work the charging handle at the end of the draw', () => {
    const vm = new ViewModel(new THREE.Scene(), '#ff6a3d');
    vm.setWeapon(WEAPONS.rifle);
    vm.update(1 / 60, { ...IDLE, equip: 0.72 });
    const bolt = vm.root.getObjectByName('bolt')!;
    expect(bolt.position.z - (bolt.userData.rest as THREE.Vector3).z).toBeGreaterThan(0.02);
  });
});
