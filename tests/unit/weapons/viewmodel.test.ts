import { describe, expect, it } from 'vitest';
import { WEAPONS } from '../../../src/data/weapons';
import * as THREE from 'three';
import { ViewModel, type ViewModelState } from '../../../src/weapons/ViewModel';

const AIMED: ViewModelState = { moveFrac: 0, grounded: false, ads: 1, lookDX: 0, lookDY: 0, reload: -1, equip: -1, crouch: 0 };

describe('viewmodel aim-down-sights', () => {
  for (const cat of ['rifle', 'smg', 'pistol', 'shotgun'] as const) {
    it(`${cat}: fully aimed puts the sight on the screen centre`, () => {
      const vm = new ViewModel(new THREE.Scene(), '#ff6a3d');
      vm.setWeapon(cat);
      vm.update(1 / 60, AIMED);
      vm.root.updateMatrixWorld(true);
      const aim = vm.root.getObjectByName('aim');
      expect(aim).toBeTruthy();
      const p = aim!.getWorldPosition(new THREE.Vector3());
      // View camera sits at the origin looking down -Z: centre of screen is x = y = 0.
      expect(Math.abs(p.x)).toBeLessThan(0.002);
      expect(Math.abs(p.y)).toBeLessThan(0.002);
      expect(p.z).toBeLessThan(-0.15);
    });
  }
});

const IDLE: ViewModelState = { moveFrac: 0, grounded: true, ads: 0, lookDX: 0, lookDY: 0, reload: -1, equip: -1, crouch: 0 };

/** Model-space position of a named part (relative to its rest). */
function partOffset(vm: ViewModel, name: string): THREE.Vector3 {
  const o = vm.root.getObjectByName(name)!;
  return o.position.clone().sub(o.userData.rest as THREE.Vector3);
}

function worldOf(vm: ViewModel, name: string): THREE.Vector3 {
  vm.root.updateMatrixWorld(true);
  return vm.root.getObjectByName(name)!.getWorldPosition(new THREE.Vector3());
}

describe('viewmodel mechanisms', () => {
  it('rifle reload: old mag drops out, new mag rides in on the support hand, then seats', () => {
    const vm = new ViewModel(new THREE.Scene(), '#ff6a3d');
    vm.setWeapon('rifle');
    vm.update(1 / 60, { ...IDLE, reload: 0.25 });
    expect(partOffset(vm, 'mag').y).toBeLessThan(-0.1); // falling
    vm.update(1 / 60, { ...IDLE, reload: 0.33 });
    expect(vm.root.getObjectByName('mag')!.visible).toBe(false); // gone
    for (const t of [0.4, 0.5, 0.6]) {
      vm.update(1 / 60, { ...IDLE, reload: t });
      const mag = vm.root.getObjectByName('mag')!;
      expect(mag.visible).toBe(true);
      expect(partOffset(vm, 'mag').y).toBeLessThan(-0.01);
      // Support hand holds the bottom of the incoming magazine.
      const hand = worldOf(vm, 'handL');
      const magBox = new THREE.Box3().setFromObject(mag);
      expect(Math.abs(hand.y - magBox.min.y)).toBeLessThan(0.03);
      expect(Math.hypot(hand.x - (magBox.min.x + magBox.max.x) / 2, hand.z - (magBox.min.z + magBox.max.z) / 2)).toBeLessThan(0.06);
    }
    vm.update(1 / 60, { ...IDLE, reload: 0.8 });
    expect(partOffset(vm, 'mag').length()).toBeLessThan(1e-6); // seated
    expect(partOffset(vm, 'bolt').z).toBeGreaterThan(0.02); // charging
    vm.update(1 / 60, { ...IDLE, reload: -1 });
    expect(partOffset(vm, 'bolt').length()).toBeLessThan(1e-6);
  });

  it('pistol slide blows back on a shot and returns within 0.2 s', () => {
    const vm = new ViewModel(new THREE.Scene(), '#ff6a3d');
    vm.setWeapon('pistol');
    vm.onShot(1, 1 / 6);
    vm.update(1 / 120, IDLE);
    expect(partOffset(vm, 'slide').z).toBeGreaterThan(0.02);
    for (let i = 0; i < 12; i++) vm.update(1 / 60, IDLE);
    expect(partOffset(vm, 'slide').z).toBeLessThan(0.002);
  });

  it('shotgun pump racks inside the fire cycle and the support hand rides it', () => {
    const vm = new ViewModel(new THREE.Scene(), '#ff6a3d');
    vm.setWeapon('shotgun');
    vm.update(1 / 60, IDLE);
    const restHand = worldOf(vm, 'handL').sub(worldOf(vm, 'pump'));
    const cycle = 1 / 1.1;
    vm.onShot(1.8, cycle);
    let peak = 0;
    for (let t = 0; t < cycle; t += 1 / 60) {
      vm.update(1 / 60, IDLE);
      peak = Math.max(peak, partOffset(vm, 'pump').z);
      const rel = worldOf(vm, 'handL').sub(worldOf(vm, 'pump'));
      expect(rel.distanceTo(restHand)).toBeLessThan(0.01);
    }
    expect(peak).toBeGreaterThan(0.07);
    for (let i = 0; i < 10; i++) vm.update(1 / 60, IDLE);
    expect(partOffset(vm, 'pump').length()).toBeLessThan(1e-6);
  });

  it('shotgun reload feeds several shells through the port', () => {
    const vm = new ViewModel(new THREE.Scene(), '#ff6a3d');
    vm.setWeapon('shotgun');
    let shown = 0, wasShown = false;
    for (let t = 0; t <= 1; t += 0.005) {
      vm.update(1 / 60, { ...IDLE, reload: t });
      const v = vm.root.getObjectByName('shell')!.visible;
      if (v && !wasShown) shown++;
      wasShown = v;
    }
    expect(shown).toBeGreaterThanOrEqual(3);
    vm.update(1 / 60, IDLE);
    expect(vm.root.getObjectByName('shell')!.visible).toBe(false);
  });

  it('sniper bolt lifts and pulls back between shots, then closes', () => {
    const vm = new ViewModel(new THREE.Scene(), '#ff6a3d');
    vm.setWeapon('sniper');
    const cycle = 1 / 0.65;
    vm.onShot(1.8, cycle);
    let lift = 0, pull = 0;
    for (let t = 0; t < cycle; t += 1 / 60) {
      vm.update(1 / 60, IDLE);
      const bolt = vm.root.getObjectByName('bolt')!;
      lift = Math.max(lift, bolt.rotation.z);
      pull = Math.max(pull, partOffset(vm, 'bolt').z);
    }
    expect(lift).toBeGreaterThan(0.8);
    expect(pull).toBeGreaterThan(0.05);
    vm.update(1 / 60, IDLE);
    expect(vm.root.getObjectByName('bolt')!.rotation.z).toBeCloseTo(0, 5);
  });
});

describe('knife draw', () => {
  it('the knife spins in the hand while the arm keeps its orientation', () => {
    const vm = new ViewModel(new THREE.Scene(), '#ff6a3d');
    vm.setWeapon('knife');
    const v = vm as unknown as { holder: THREE.Group; armR: THREE.Object3D; weapon: THREE.Object3D };
    const armQ = (): THREE.Quaternion => { v.holder.updateMatrixWorld(true); return v.armR.getWorldQuaternion(new THREE.Quaternion()); };
    const knifeQ = (): THREE.Quaternion => v.weapon.getWorldQuaternion(new THREE.Quaternion());
    vm.update(1 / 60, { ...IDLE, equip: 0.5 });
    const arm1 = armQ(), knife1 = knifeQ();
    vm.update(1 / 60, { ...IDLE, equip: 0.7 });
    const arm2 = armQ(), knife2 = knifeQ();
    expect(knife1.angleTo(knife2)).toBeGreaterThan(0.3);
    expect(arm1.angleTo(arm2)).toBeLessThan(0.15);
  });
});

describe('aim alignment while crouched', () => {
  it('crouching does not move a fully aimed gun off the crosshair (every weapon)', () => {
    for (const id of Object.keys(WEAPONS)) {
      const def = WEAPONS[id];
      if (def.category === 'knife' || def.category === 'spike') continue;
      const pose = (crouch: number): THREE.Vector3 => {
        const vm = new ViewModel(new THREE.Scene(), '#ff6a3d');
        vm.setWeapon(def);
        for (let i = 0; i < 120; i++) vm.update(1 / 60, { ...AIMED, grounded: true, crouch });
        return (vm as unknown as { holder: THREE.Group }).holder.position.clone();
      };
      expect(pose(1).distanceTo(pose(0)), id).toBeLessThan(1e-4);
    }
  });
});
