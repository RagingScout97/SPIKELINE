import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildWeaponModel } from '../../../src/weapons/WeaponModels';
import { CharacterModel } from '../../../src/entities/CharacterModel';

const GUNS = ['rifle', 'smg', 'sniper', 'shotgun', 'pistol', 'burst', 'marksman', 'revolver'] as const;

/** Model-space bounds of every mesh (optionally only the visible ones). */
function bounds(g: THREE.Object3D, filter: (m: THREE.Mesh) => boolean = () => true): THREE.Box3 {
  g.updateMatrixWorld(true);
  const box = new THREE.Box3(), b = new THREE.Box3();
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !filter(m)) return;
    m.geometry.computeBoundingBox();
    box.union(b.copy(m.geometry.boundingBox!).applyMatrix4(m.matrixWorld));
  });
  return box;
}

function triangles(g: THREE.Object3D): number {
  let n = 0;
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    n += (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3;
  });
  return n;
}

describe('weapon models', () => {
  for (const kind of GUNS) {
    it(`${kind}: muzzle marker sits at the barrel tip`, () => {
      const g = buildWeaponModel(kind);
      const mz = g.getObjectByName('muzzle')!.position;
      const box = bounds(g);
      // Forward-most geometry is the barrel end: the muzzle is within 3 cm of it, on the centre line.
      expect(Math.abs(mz.z - box.min.z)).toBeLessThan(0.03);
      expect(Math.abs(mz.x)).toBeLessThan(0.005);
      // Its height lies inside whatever geometry reaches the tip.
      const tip = bounds(g, (m) => {
        const b = m.geometry.boundingBox ?? (m.geometry.computeBoundingBox(), m.geometry.boundingBox!);
        return new THREE.Box3().copy(b).applyMatrix4(m.matrixWorld).min.z < mz.z + 0.06;
      });
      expect(mz.y).toBeGreaterThanOrEqual(tip.min.y);
      expect(mz.y).toBeLessThanOrEqual(tip.max.y);
    });
  }

  it('magazine-fed guns carry a magazine and a bolt or slide; the shotgun a pump', () => {
    for (const kind of ['rifle', 'smg', 'sniper', 'pistol', 'burst', 'marksman'] as const) {
      const g = buildWeaponModel(kind, { viewmodel: true });
      expect(g.getObjectByName('mag'), kind).toBeTruthy();
      expect(g.getObjectByName('bolt') ?? g.getObjectByName('slide'), kind).toBeTruthy();
    }
    const sg = buildWeaponModel('shotgun', { viewmodel: true });
    expect(sg.getObjectByName('pump')).toBeTruthy();
    expect(sg.getObjectByName('shell')?.visible).toBe(false);
    // Third-person models never show the loading shell.
    expect(buildWeaponModel('shotgun').getObjectByName('shell')).toBeUndefined();
  });

  it('every model stays inside the triangle and material budget', () => {
    for (const kind of [...GUNS, 'knife', 'spike'] as const) {
      const g = buildWeaponModel(kind);
      expect(triangles(g), kind).toBeLessThan(2500);
      const mats = new Set<THREE.Material>();
      g.traverse(o => { if ((o as THREE.Mesh).isMesh) mats.add((o as THREE.Mesh).material as THREE.Material); });
      expect(mats.size, kind).toBeLessThanOrEqual(7);
    }
  });
});

describe('third-person muzzle', () => {
  it('reports the held gun muzzle in world space, ahead of the character', () => {
    const cm = new CharacterModel({ primary: '#ff6a3d', secondary: '#333333', accent: '#ffffff', skin: '#c68e6a' });
    cm.root.position.set(5, 0, 5);
    cm.setWeapon('rifle');
    cm.update(1 / 60, { speed: 0, crouch: 0, pitch: 0, grounded: true, aiming: true, dead: 0 });
    const p = cm.muzzleWorld(new THREE.Vector3())!;
    expect(p).toBeTruthy();
    // Model faces -Z: the muzzle is in front of the body, at about chest/shoulder height.
    expect(p.z).toBeLessThan(5 - 0.4);
    expect(p.y).toBeGreaterThan(1.0);
    expect(p.y).toBeLessThan(1.7);
    cm.setWeapon(null);
    expect(cm.muzzleWorld(new THREE.Vector3())).toBeNull();
  });
});
