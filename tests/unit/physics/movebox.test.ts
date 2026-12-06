// world.moveBox: moving/resizing an existing collider keeps every query consistent.
import { describe, expect, it } from 'vitest';
import { CollisionWorld, MASK, segmentBoxDist2 } from '../../../src/physics/CollisionWorld';
import { createMover, stepMover, type MoveIntent } from '../../../src/player/Movement';

const DT = 1 / 60;
const idle: MoveIntent = { forward: 0, right: 0, jump: false, walk: false, crouch: false, yaw: 0 };

function flatWorld(): CollisionWorld {
  const w = new CollisionWorld();
  w.addBox({ x: -50, y: -1, z: -50 }, { x: 50, y: 0, z: 50 });
  return w;
}

describe('world.moveBox', () => {
  it('frees the old spot and blocks the new one for overlap, raycast and ground queries', () => {
    const w = flatWorld();
    const crate = w.addBox({ x: -1, y: 0, z: -11 }, { x: 1, y: 2, z: -9 });
    const count = w.boxes.length;
    const down = { x: 0, y: -1, z: 0 }, fwd = { x: 0, y: 0, z: -1 };
    expect(w.overlapsAt({ x: 0, y: 0, z: -10 }, 0.3, 1.8)).toBe(true);
    expect(w.raycast({ x: 0, y: 1, z: 0 }, fwd, 50)!.distance).toBeCloseTo(9, 3);

    expect(w.moveBox(crate, { x: 9, y: 0, z: 1 }, { x: 11, y: 3, z: -1 })).toBe(true); // corners in any order
    expect(w.boxes.length).toBe(count); // same object, no churn
    expect(crate.minZ).toBe(-1); expect(crate.maxY).toBe(3);
    // Old spot free.
    expect(w.overlapsAt({ x: 0, y: 0, z: -10 }, 0.3, 1.8)).toBe(false);
    expect(w.raycast({ x: 0, y: 1, z: 0 }, fwd, 50)).toBeNull();
    expect(w.groundBelow({ x: 0, y: 2.5, z: -10 }, 0.3, 1)).toBeNull();
    // New spot blocks.
    expect(w.overlapsAt({ x: 10, y: 0, z: 0 }, 0.3, 1.8)).toBe(true);
    expect(w.raycast({ x: 10, y: 5, z: 0 }, down, 10)!.distance).toBeCloseTo(2, 3);
    expect(w.groundBelow({ x: 10, y: 3.05, z: 0 }, 0.3, 0.2)).toBeCloseTo(3, 5);
    expect(w.lineClear({ x: 0, y: 1, z: 0 }, { x: 20, y: 1, z: 0 }, MASK.VISION)).toBe(false);
  });

  it('a body walks through the vacated spot and is stopped by the moved box', () => {
    const w = flatWorld();
    const wall = w.addBox({ x: -5, y: 0, z: -3 }, { x: 5, y: 3, z: -2 });
    const m = createMover(0, 0, 0);
    for (let i = 0; i < 60; i++) stepMover(m, { ...idle, forward: 1 }, w, DT);
    expect(m.body.pos.z).toBeGreaterThan(-2); // blocked by the wall
    w.moveBox(wall, { x: -5, y: 0, z: -9 }, { x: 5, y: 3, z: -8 });
    for (let i = 0; i < 180; i++) stepMover(m, { ...idle, forward: 1 }, w, DT);
    expect(m.body.pos.z).toBeLessThan(-6); // old spot passable
    expect(m.body.pos.z).toBeGreaterThan(-8); // new spot blocks
  });

  it('moving a solid box onto a player and ejecting leaves them free to move', () => {
    const w = flatWorld();
    const wall = w.addBox({ x: 20, y: 0, z: 20 }, { x: 21, y: 3, z: 26 });
    const m = createMover(0, 0, 0);
    stepMover(m, idle, w, DT);
    w.moveBox(wall, { x: -0.5, y: 0, z: -3 }, { x: 0.5, y: 3, z: 3 }); // thin in X, right on the player
    expect(w.overlapsAt(m.body.pos, m.body.radius, m.body.height)).toBe(true);
    expect(w.ejectBodies(wall, [m.body])).toBe(1);
    expect(w.overlapsAt(m.body.pos, m.body.radius, m.body.height)).toBe(false);
    expect(Math.abs(m.body.pos.x)).toBeGreaterThan(0.5); // out through the thin side
    const x0 = m.body.pos.x;
    const away = x0 > 0 ? -Math.PI / 2 : Math.PI / 2; // yaw facing +x / −x away from the wall
    for (let i = 0; i < 30; i++) stepMover(m, { ...idle, forward: 1, yaw: away }, w, DT);
    expect(Math.abs(m.body.pos.x)).toBeGreaterThan(Math.abs(x0) + 1);
    expect(m.body.pos.z).toBeCloseTo(0, 3);
  });

  it('returns false for a box that is not in the world', () => {
    const w = flatWorld();
    const b = w.addBox({ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 1 });
    w.removeBox(b);
    expect(w.moveBox(b, { x: 5, y: 0, z: 5 }, { x: 6, y: 1, z: 6 })).toBe(false);
    expect(w.overlapsAt({ x: 5.5, y: 0, z: 5.5 }, 0.2, 1)).toBe(false);
  });
});

describe('segmentBoxDist2', () => {
  it('is zero at the entry when the segment pierces the box, else the closest-approach distance', () => {
    const d = { x: 1, y: 0, z: 0 };
    const pierce = segmentBoxDist2({ x: 0, y: 0, z: 0 }, d, 10, 4, -1, -1, 6, 1, 1);
    expect(pierce.dist2).toBe(0); expect(pierce.t).toBeCloseTo(4, 6);
    const above = segmentBoxDist2({ x: 0, y: 3, z: 0 }, d, 10, 4, -1, -1, 6, 1, 1);
    expect(Math.sqrt(above.dist2)).toBeCloseTo(2, 4);
    const short = segmentBoxDist2({ x: 0, y: 0, z: 0 }, d, 2, 4, -1, -1, 6, 1, 1); // ends 2 m before it
    expect(Math.sqrt(short.dist2)).toBeCloseTo(2, 3); expect(short.t).toBeCloseTo(2, 3);
  });
});
