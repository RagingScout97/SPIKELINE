import { describe, expect, it } from 'vitest';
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
