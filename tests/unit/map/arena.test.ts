/**
 * Validation for Crucible, the 1v1 / training arena: spawns and dummies stand
 * clear on the ground, the layout is point-symmetric (fair for both spawns),
 * spawns cannot see each other, and the centre ramp actually reaches the top.
 */
import { describe, expect, it } from 'vitest';
import { CollisionWorld, MASK } from '../../../src/physics/CollisionWorld';
import { ARENA } from '../../../src/map/maps/arena';
import { FOUNDRY } from '../../../src/map/maps/foundry';
import { createMover, stepMover } from '../../../src/player/Movement';
import type { MapDef, Vec3T } from '../../../src/map/MapTypes';

function buildWorld(map: MapDef): CollisionWorld {
  const world = new CollisionWorld();
  for (const b of map.blocks) world.addBox({ x: b.min[0], y: b.min[1], z: b.min[2] }, { x: b.max[0], y: b.max[1], z: b.max[2] }, b.mask ?? MASK.ALL);
  for (const r of map.ramps) world.addRamp({ minX: r.min[0], minZ: r.min[1], maxX: r.max[0], maxZ: r.max[1], axis: r.axis, y0: r.y0, y1: r.y1, baseY: r.baseY });
  return world;
}

const v = (p: Vec3T, dy = 0) => ({ x: p[0], y: p[1] + dy, z: p[2] });

describe('Crucible arena', () => {
  const world = buildWorld(ARENA);

  it('is much smaller than Foundry', () => {
    const area = (m: MapDef) => (m.bounds.max[0] - m.bounds.min[0]) * (m.bounds.max[1] - m.bounds.min[1]);
    expect(area(ARENA)).toBeLessThan(area(FOUNDRY) / 4);
  });

  it('spawns and dummies stand clear on the ground', () => {
    const pts = [...ARENA.spawns.attackers, ...ARENA.spawns.defenders, ...ARENA.dummies];
    const bad = pts.filter(p => world.overlapsAt(v(p, 0.05), 0.3, 1.8) || world.groundBelow(v(p), 0.3, 0.1) === null);
    expect(bad).toEqual([]);
  });

  it('mirrors every block through the centre', () => {
    const key = (min: number[], max: number[]) => `${min.map(n => n.toFixed(2)).join(',')}|${max.map(n => n.toFixed(2)).join(',')}`;
    const keys = new Set(ARENA.blocks.map(b => key(b.min, b.max)));
    const missing = ARENA.blocks.filter(b => !keys.has(key([-b.max[0], b.min[1], -b.max[2]], [-b.min[0], b.max[1], -b.min[2]])));
    expect(missing).toEqual([]);
  });

  it('blocks the line of sight between the two duel spawns', () => {
    const a = ARENA.spawns.attackers[0], d = ARENA.spawns.defenders[0];
    expect(world.lineClear(v(a, 1.62), v(d, 1.62), MASK.VISION)).toBe(false);
  });

  it('lets a player run up the ramp onto the centre block', () => {
    const m = createMover(-10, 0, 0);
    let top = 0;
    for (let i = 0; i < 180; i++) {
      stepMover(m, { forward: 1, right: 0, jump: false, walk: false, crouch: false, yaw: -Math.PI / 2 }, world, 1 / 60);
      top = Math.max(top, m.body.pos.y);
    }
    expect(top).toBeCloseTo(3.5, 1);
  });
});
