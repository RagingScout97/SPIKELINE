import { describe, expect, it } from 'vitest';
import { CharacterModel } from '../../../src/entities/CharacterModel';
import { holdOf, rayHitboxes, worldAabbs } from '../../../src/entities/hitboxes';
import { measureFit } from './hitboxFit';
import { AGENTS } from '../../../src/data/agents';
import { kitFor } from '../../../src/data/characterKits';
import type { WeaponModelKind } from '../../../src/entities/ModelTypes';

const PALETTE = { primary: '#ff6a3d', secondary: '#333333', accent: '#ffffff', skin: '#c68e6a' };

describe('hitboxes match the character mesh', () => {
  for (const weapon of ['rifle', 'pistol', 'knife'] as const satisfies readonly WeaponModelKind[]) {
    for (const crouch of [0, 1]) {
      for (const yaw of [0, Math.PI / 4, Math.PI / 2]) {
        it(`${weapon}, ${crouch ? 'crouched' : 'standing'}, yaw ${yaw.toFixed(2)}: shots on the mesh land on the right hitbox`, () => {
          const m = new CharacterModel(PALETTE);
          m.setWeapon(weapon);
          const r = measureFit(m, crouch, yaw, holdOf(weapon));
          // ≥ 90 % of rays that touch the model register a hit …
          expect(r.recall).toBeGreaterThanOrEqual(0.9);
          // … in the zone of the part they touched (head shots are head shots) …
          // (old fixed AABBs, crouched rifle: recall 0.75, agreement 0.79, head 0.74 — all failed this)
          expect(r.zoneAgree).toBeGreaterThanOrEqual(0.9);
          expect(r.zoneRecall.head).toBeGreaterThanOrEqual(0.97);
          // … and hitboxes are not much bigger than the model. Seen at 45° a box's
          // corners stick out past the body, so the bar is lower there.
          expect(r.precision).toBeGreaterThanOrEqual(Math.abs(yaw - Math.PI / 4) < 0.01 ? 0.65 : 0.75);
        });
      }
    }
  }
});

describe('posed hitboxes', () => {
  it('turn with the character: a box wider than deep swaps extents at 90°', () => {
    const a = worldAabbs({ pos: { x: 0, y: 0, z: 0 }, yaw: 0, crouch: 0, hold: 'none' })[1];
    const b = worldAabbs({ pos: { x: 0, y: 0, z: 0 }, yaw: Math.PI / 2, crouch: 0, hold: 'none' })[1];
    expect(b.maxX - b.minX).toBeCloseTo(a.maxZ - a.minZ, 5);
    expect(b.maxZ - b.minZ).toBeCloseTo(a.maxX - a.minX, 5);
  });

  it('a crouched head is hit where the crouched model head is, not at standing height', () => {
    const pose = { pos: { x: 3, y: 0, z: 3 }, yaw: 0, crouch: 1, hold: 'twoHanded' as const };
    const d = { x: 0, y: 0, z: 1 };
    expect(rayHitboxes(pose, { x: 3, y: 1.1, z: 0 }, d, 10)?.zone).toBe('head');
    expect(rayHitboxes(pose, { x: 3, y: 1.6, z: 0 }, d, 10)).toBeNull();
    expect(rayHitboxes(pose, { x: 3, y: 0.7, z: 0 }, d, 10)?.zone).toBe('body');
  });

  it('arms holding a rifle in front of the chest count as body; the same spot is empty with a pistol', () => {
    const base = { pos: { x: 0, y: 0, z: 0 }, yaw: 0, crouch: 0 };
    const o = { x: 0.05, y: 1.2, z: -0.5 }, d = { x: 0, y: -1, z: 0 }; // straight down, ahead of the chest
    expect(rayHitboxes({ ...base, hold: 'twoHanded' }, { ...o, y: 1.6 }, d, 1)?.zone).toBe('body');
    expect(rayHitboxes({ ...base, hold: 'pistol' }, { ...o, y: 1.6 }, d, 1)).toBeNull();
  });
});

describe('every agent kit stays inside the shared hitboxes', () => {
  for (const agent of AGENTS) {
    for (const crouch of [0, 1]) {
      it(`${agent.id} ${crouch ? 'crouched' : 'standing'}: same fit as the base soldier`, () => {
        const m = new CharacterModel(PALETTE);
        m.setKit(kitFor(agent.id));
        m.setWeapon('rifle');
        const r = measureFit(m, crouch, 0, 'twoHanded');
        expect(r.recall).toBeGreaterThanOrEqual(0.9);
        expect(r.zoneAgree).toBeGreaterThanOrEqual(0.9);
        expect(r.zoneRecall.head).toBeGreaterThanOrEqual(0.97);
        expect(r.precision).toBeGreaterThanOrEqual(0.75);
      });
    }
  }
});
