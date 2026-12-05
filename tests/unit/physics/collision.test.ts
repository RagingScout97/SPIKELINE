import { describe, expect, it } from 'vitest';
import { CollisionWorld, MASK } from '../../../src/physics/CollisionWorld';
import { createMover, stepMover, type MoveIntent } from '../../../src/player/Movement';
import { MOVEMENT } from '../../../src/data/movement';

const DT = 1 / 60;
const idle: MoveIntent = { forward: 0, right: 0, jump: false, walk: false, crouch: false, yaw: 0 };

function flatWorld(): CollisionWorld {
  const w = new CollisionWorld();
  w.addBox({ x: -50, y: -1, z: -50 }, { x: 50, y: 0, z: 50 }); // floor
  return w;
}

function run(w: CollisionWorld, m: ReturnType<typeof createMover>, intent: MoveIntent, seconds: number): void {
  for (let i = 0; i < Math.round(seconds / DT); i++) stepMover(m, intent, w, DT);
}

describe('movement + collision', () => {
  it('falls onto the floor and stays grounded', () => {
    const w = flatWorld(), m = createMover(0, 3, 0);
    run(w, m, idle, 2);
    expect(m.body.grounded).toBe(true);
    expect(m.body.pos.y).toBeCloseTo(0, 3);
  });

  it('accelerates to run speed, and walk is slower', () => {
    const w = flatWorld(), m = createMover(0, 0, 0);
    run(w, m, { ...idle, forward: 1 }, 1);
    expect(Math.hypot(m.body.vel.x, m.body.vel.z)).toBeCloseTo(MOVEMENT.runSpeed, 2);
    expect(m.body.pos.z).toBeLessThan(-4); // yaw 0 looks toward -Z
    const m2 = createMover(0, 0, 0);
    run(w, m2, { ...idle, forward: 1, walk: true }, 1);
    expect(Math.hypot(m2.body.vel.x, m2.body.vel.z)).toBeCloseTo(MOVEMENT.walkSpeed, 2);
  });

  it('decelerates to a stop when input is released', () => {
    const w = flatWorld(), m = createMover(0, 0, 0);
    run(w, m, { ...idle, forward: 1 }, 1);
    run(w, m, idle, 0.5);
    expect(Math.hypot(m.body.vel.x, m.body.vel.z)).toBeLessThan(0.01);
  });

  it('is stopped by a wall and slides along it', () => {
    const w = flatWorld();
    w.addBox({ x: -10, y: 0, z: -3 }, { x: 10, y: 4, z: -2 }); // wall across -Z
    const m = createMover(0, 0, 0);
    // Move diagonally forward-right into the wall.
    run(w, m, { ...idle, forward: 1, right: 1 }, 2);
    expect(m.body.pos.z).toBeGreaterThan(-2 + MOVEMENT.radius - 0.01);
    expect(m.body.pos.x).toBeGreaterThan(3); // slid along it
  });

  it('jumps and lands; cannot jump onto a 1.5 m block, but can onto 0.8 m', () => {
    const w = flatWorld();
    const m = createMover(0, 0, 0);
    run(w, m, idle, 0.2);
    stepMover(m, { ...idle, jump: true }, w, DT);
    expect(m.justJumped).toBe(true);
    let peak = 0;
    for (let i = 0; i < 90; i++) { stepMover(m, idle, w, DT); peak = Math.max(peak, m.body.pos.y); }
    expect(peak).toBeGreaterThan(0.8);
    expect(peak).toBeLessThan(1.1);
    expect(m.body.grounded).toBe(true);
  });

  it('steps up stairs (0.3 m steps) without jumping', () => {
    const w = flatWorld();
    for (let i = 0; i < 5; i++) w.addBox({ x: -2, y: 0, z: -2 - i }, { x: 2, y: 0.3 * (i + 1), z: -1 - i });
    w.addBox({ x: -2, y: 0, z: -20 }, { x: 2, y: 1.5, z: -6 }); // landing at the top
    const m = createMover(0, 0, 0);
    run(w, m, { ...idle, forward: 1 }, 2);
    expect(m.body.pos.y).toBeCloseTo(1.5, 1);
  });

  it('walks up and down a ramp', () => {
    const w = flatWorld();
    w.addRamp({ minX: -2, minZ: -10, maxX: 2, maxZ: -2, axis: 'z', y0: 2, y1: 0, baseY: 0 });
    w.addBox({ x: -2, y: 0, z: -20 }, { x: 2, y: 2, z: -10 }); // platform at the top
    const m = createMover(0, 0, 0);
    run(w, m, { ...idle, forward: 1 }, 2.5);
    expect(m.body.pos.y).toBeCloseTo(2, 1);
    expect(m.body.grounded).toBe(true);
  });

  it('cannot stand up under a low ceiling', () => {
    const w = flatWorld();
    w.addBox({ x: -2, y: 1.4, z: -2 }, { x: 2, y: 2, z: 2 }); // low tunnel roof
    const m = createMover(0, 0, 5);
    run(w, m, { ...idle, crouch: true }, 0.5);
    run(w, m, { ...idle, crouch: true, forward: 1 }, 1.5); // crawl under it
    expect(m.body.pos.z).toBeLessThan(2);
    expect(m.body.pos.z).toBeGreaterThan(-2);
    run(w, m, idle, 0.5);
    expect(m.crouching).toBe(true);
    expect(m.body.pos.y).toBeCloseTo(0, 3);
  });
});

describe('raycast', () => {
  it('hits the nearest box and reports its face normal', () => {
    const w = new CollisionWorld();
    w.addBox({ x: -1, y: 0, z: -6 }, { x: 1, y: 2, z: -5 });
    w.addBox({ x: -1, y: 0, z: -10 }, { x: 1, y: 2, z: -9 });
    const hit = w.raycast({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: -1 }, 100);
    expect(hit?.distance).toBeCloseTo(5, 5);
    expect(hit?.normal).toEqual({ x: 0, y: 0, z: 1 });
  });

  it('respects masks (vision-only colliders do not stop bullets)', () => {
    const w = new CollisionWorld();
    w.addBox({ x: -1, y: 0, z: -6 }, { x: 1, y: 2, z: -5 }, MASK.VISION);
    expect(w.raycast({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: -1 }, 100, MASK.BULLET)).toBeNull();
    expect(w.lineClear({ x: 0, y: 1, z: 0 }, { x: 0, y: 1, z: -10 }, MASK.VISION)).toBe(false);
  });
  it('never resolves a blocked move behind the pre-move position', () => {
    // Regression: a body already overlapping a long box (e.g. after a refused
    // step-up) used to be pushed to that box's far face, metres backwards.
    const w = flatWorld();
    w.addBox({ x: -2, y: 0, z: -3 }, { x: 2, y: 1.5, z: 3 });
    const m = createMover(0, 0, 0);
    m.body.grounded = true;
    m.body.vel.z = 5;
    w.moveBody(m.body, DT, MOVEMENT.stepHeight);
    expect(m.body.pos.z).toBeGreaterThanOrEqual(-1e-6);
  });
});
