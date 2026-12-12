import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CharacterModel } from '../../../src/entities/CharacterModel';
import { AGENTS } from '../../../src/data/agents';
import { CHARACTER_KITS, DEFAULT_KIT, kitFor } from '../../../src/data/characterKits';
import type { CharacterAnimState } from '../../../src/entities/ModelTypes';

const PALETTE = { primary: '#ff6a3d', secondary: '#333333', accent: '#ffffff', skin: '#c68e6a' };
const RUN: CharacterAnimState = { speed: 5, crouch: 0, pitch: 0, grounded: true, aiming: false, dead: 0 };

function run(m: CharacterModel, s: CharacterAnimState, frames: number): void {
  for (let i = 0; i < frames; i++) m.update(1 / 60, s);
}
function worldYaw(o: THREE.Object3D): number {
  o.updateWorldMatrix(true, false);
  const f = new THREE.Vector3(0, 0, -1).transformDirection(o.matrixWorld);
  return Math.atan2(-f.x, -f.z);
}

describe('character kits', () => {
  it('every agent has its own kit, with a distinct head + back silhouette', () => {
    const seen = new Set<string>();
    for (const a of AGENTS) {
      const k = CHARACTER_KITS[a.id];
      expect(k, a.id).toBeTruthy();
      seen.add(`${k.head}|${k.back}`);
      expect(kitFor(a.id).glow).toBe(a.color);
    }
    expect(seen.size).toBe(AGENTS.length);
    expect(kitFor('')).toBe(DEFAULT_KIT);
  });

  it('swapping kits replaces the gear meshes without leaking any', () => {
    const m = new CharacterModel(PALETTE);
    const gear = (): number => { let n = 0; m.root.traverse(o => { if (o.name === 'gear') n++; }); return n; };
    const counts = new Map<string, number>();
    for (let round = 0; round < 2; round++) {
      for (const a of AGENTS) {
        m.setKit(kitFor(a.id));
        const n = gear();
        expect(n).toBeGreaterThan(0);
        expect(n).toBeLessThanOrEqual(4); // ≤ plain + glow on neck and spine
        if (round === 0) counts.set(a.id, n); else expect(n).toBe(counts.get(a.id));
      }
    }
  });
});

describe('strafe and backpedal', () => {
  it('strafing turns the legs toward the movement but keeps the chest facing forward', () => {
    const fwd = new CharacterModel(PALETTE), side = new CharacterModel(PALETTE);
    fwd.setWeapon('rifle'); side.setWeapon('rifle');
    run(fwd, { ...RUN, moveDir: 0 }, 90);
    run(side, { ...RUN, moveDir: Math.PI / 2 }, 90);
    const j0 = fwd.joints, j1 = side.joints;
    // Pelvis turns left by ~1 rad …
    expect(worldYaw(j1.hips) - worldYaw(j0.hips)).toBeGreaterThan(0.8);
    // … while the head/chest stay on the aim.
    expect(Math.abs(worldYaw(j1.neck) - worldYaw(j0.neck))).toBeLessThan(0.15);
  });

  it('backpedalling runs the stride in reverse', () => {
    const fwd = new CharacterModel(PALETTE), back = new CharacterModel(PALETTE);
    run(fwd, { ...RUN, moveDir: 0 }, 60);
    run(back, { ...RUN, moveDir: Math.PI }, 60);
    // Same phase: the left foot is on opposite sides of the hips.
    const zOf = (m: CharacterModel): number => {
      m.root.updateMatrixWorld(true);
      const p = new THREE.Vector3();
      (m.joints.legL.children.find(c => c.type === 'Group')!.children.find(c => c.type === 'Group') as THREE.Object3D).getWorldPosition(p);
      return p.z - m.joints.hips.getWorldPosition(new THREE.Vector3()).z;
    };
    // Sample where the stride is widest (both models share the same phase).
    let a = zOf(fwd), b = zOf(back);
    for (let i = 0; i < 40; i++) {
      run(fwd, { ...RUN, moveDir: 0 }, 1); run(back, { ...RUN, moveDir: Math.PI }, 1);
      const a2 = zOf(fwd);
      if (Math.abs(a2) > Math.abs(a)) { a = a2; b = zOf(back); }
    }
    expect(Math.abs(a)).toBeGreaterThan(0.05);
    expect(Math.sign(a)).toBe(-Math.sign(b));
    // The pelvis does not spin round to face backwards.
    expect(Math.abs(worldYaw(back.joints.hips) - worldYaw(fwd.joints.hips))).toBeLessThan(0.2);
  });
});

describe('gait', () => {
  /** Highest foot height above the hips' base over one stride. */
  const peakLift = (speed: number): number => {
    const m = new CharacterModel(PALETTE);
    run(m, { ...RUN, speed }, 90);
    let peak = -Infinity;
    for (let i = 0; i < 60; i++) {
      run(m, { ...RUN, speed }, 1);
      m.root.updateMatrixWorld(true);
      const p = new THREE.Vector3();
      (m.joints.legL.children.find(c => c.type === 'Group')!.children.find(c => c.type === 'Group') as THREE.Object3D).getWorldPosition(p);
      peak = Math.max(peak, p.y);
    }
    return peak;
  };

  it('running lifts the knees higher than walking', () => {
    expect(peakLift(6.5)).toBeGreaterThan(peakLift(3.5) + 0.03);
  });

  it('landing from a jump dips the hips, then they recover', () => {
    const m = new CharacterModel(PALETTE);
    run(m, { ...RUN, speed: 0 }, 60);
    const stand = m.joints.hips.position.y;
    run(m, { ...RUN, speed: 0, grounded: false }, 40);
    run(m, { ...RUN, speed: 0 }, 2);
    expect(m.joints.hips.position.y).toBeLessThan(stand - 0.03);
    run(m, { ...RUN, speed: 0 }, 60);
    expect(m.joints.hips.position.y).toBeCloseTo(stand, 2);
  });
});
