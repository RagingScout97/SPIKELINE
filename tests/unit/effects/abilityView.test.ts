/**
 * Ability VFX renderer: smokes are soft sprite volumes (not one stretched
 * mesh), fire/flash spawn pooled particles, and the pools never grow.
 * Pure three.js objects, no renderer needed.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { AbilityView } from '../../../src/effects/AbilityView';
import type { AbilityEntity, ShapeDesc } from '../../../src/abilities/types';

const DT = 1 / 60;

function ent(uid: number, shape: ShapeDesc, pos = { x: 0, y: 2.5, z: -10 }): AbilityEntity {
  return { uid, kind: 'test', abilityId: 'test', ownerId: 1, squad: 0, pos, vel: { x: 0, y: 0, z: 0 }, radius: 1, age: 0, life: 10,
    state: '', data: {}, blocksSight: false, hp: 0, shape, colliders: [], dead: false };
}

function camera(): THREE.PerspectiveCamera {
  const c = new THREE.PerspectiveCamera(75, 16 / 9, 0.05, 400);
  c.position.set(0, 1.6, 0);
  c.updateMatrixWorld();
  return c;
}

describe('AbilityView', () => {
  it('draws a smoke as a cluster of soft sprites, not a solid mesh', () => {
    const scene = new THREE.Scene();
    const view = new AbilityView(scene);
    const smoke = ent(1, { type: 'sphere', color: '#9aa6b6', opacity: 0.97, size: { x: 9, y: 9, z: 9 }, fx: 'smoke', ground: 0 });
    view.update(DT, [smoke], 0, camera());
    const meshes = scene.children.filter(o => o instanceof THREE.Mesh && o.visible && o.name === '');
    expect(meshes).toHaveLength(0);
    expect(view.spriteCounts[0]).toBeGreaterThanOrEqual(16);
  });

  it('fills the view when the camera is inside a smoke', () => {
    const view = new AbilityView(new THREE.Scene());
    const cam = camera();
    const smoke = ent(1, { type: 'sphere', color: '#9aa6b6', opacity: 0.97, size: { x: 9, y: 9, z: 9 }, fx: 'smoke', ground: 0 }, { x: 0, y: 2.5, z: -10 });
    view.update(DT, [smoke], 0, cam);
    const outside = view.spriteCounts[0];
    smoke.pos.z = 0;
    view.update(DT, [smoke], 0, cam);
    expect(view.spriteCounts[0]).toBeGreaterThan(outside); // the in-smoke veil
  });

  it('fire and flash spawn pooled particles; the pool is bounded', () => {
    const view = new AbilityView(new THREE.Scene());
    const fire = ent(1, { type: 'cylinder', color: '#ff7b00', opacity: 0.55, size: { x: 7, y: 0.7, z: 7 }, glow: true, fx: 'fire' });
    const flash = ent(2, { type: 'sphere', color: '#fff4b0', opacity: 1, size: { x: 0.3, y: 0.3, z: 0.3 }, glow: true, fx: 'flash', trail: 'glow', charge: 1 });
    const cam = camera();
    for (let i = 0; i < 600; i++) {
      flash.pos.x = Math.sin(i * 0.1) * 3;
      view.update(DT, [fire, flash], 0, cam);
    }
    expect(view.activeParticles).toBeGreaterThan(50);
    expect(view.activeParticles).toBeLessThanOrEqual(1600);
    // Gone: everything fades and the meshes are dropped.
    for (let i = 0; i < 300; i++) view.update(DT, [], 0, cam);
    expect(view.activeParticles).toBe(0);
    expect(view.spriteCounts).toEqual([0, 0]);
  });
});
