/**
 * Jump feel: coyote time (a jump just after running off an edge still works),
 * jump buffering (a tap just before landing jumps on touchdown) and mantling
 * (parkour maps: hold jump into a ledge to climb it).
 */
import { describe, expect, it } from 'vitest';
import { CollisionWorld } from '../../../src/physics/CollisionWorld';
import { createMover, stepMover, type MoveIntent, type MoverState } from '../../../src/player/Movement';
import { MOVEMENT } from '../../../src/data/movement';

const DT = 1 / 60;
const idle: MoveIntent = { forward: 0, right: 0, jump: false, walk: false, crouch: false, yaw: 0 };
const run = (w: CollisionWorld, m: MoverState, intent: MoveIntent, seconds: number) => {
  for (let i = 0; i < Math.round(seconds / DT); i++) stepMover(m, intent, w, DT);
};

/** Floor at y 0 for z > 0, a 3 m drop for z < 0 (an edge at z = 0). */
function ledgeWorld(): CollisionWorld {
  const w = new CollisionWorld();
  w.addBox({ x: -50, y: -1, z: 0 }, { x: 50, y: 0, z: 50 });
  w.addBox({ x: -50, y: -4, z: -50 }, { x: 50, y: -3, z: 0 });
  return w;
}

/** Runs forward (−Z) until the body has left the edge; returns ticks spent airborne so far. */
function runOffEdge(w: CollisionWorld, m: MoverState): void {
  run(w, m, idle, 0.2);
  for (let i = 0; i < 240 && m.body.grounded; i++) stepMover(m, { ...idle, forward: 1 }, w, DT);
  expect(m.body.grounded).toBe(false);
}

describe('jump feel', () => {
  it('jumps when jump is pressed just after running off an edge (coyote time)', () => {
    const w = ledgeWorld(), m = createMover(0, 0, 1);
    runOffEdge(w, m);
    run(w, m, { ...idle, forward: 1 }, MOVEMENT.coyoteTime * 0.5);
    stepMover(m, { ...idle, forward: 1, jump: true }, w, DT);
    expect(m.justJumped).toBe(true);
    expect(m.body.vel.y).toBeGreaterThan(5);
  });

  it('does not jump once the coyote window has passed', () => {
    const w = ledgeWorld(), m = createMover(0, 0, 1);
    runOffEdge(w, m);
    run(w, m, { ...idle, forward: 1 }, MOVEMENT.coyoteTime + 0.05);
    stepMover(m, { ...idle, forward: 1, jump: true }, w, DT);
    expect(m.justJumped).toBe(false);
  });

  it('only gets one coyote jump (no double jump after jumping)', () => {
    const w = ledgeWorld(), m = createMover(0, 0, 1);
    run(w, m, idle, 0.2);
    stepMover(m, { ...idle, jump: true }, w, DT);
    expect(m.justJumped).toBe(true);
    run(w, m, idle, MOVEMENT.jumpCooldown + 0.01);
    stepMover(m, { ...idle, jump: true }, w, DT);
    expect(m.justJumped).toBe(false);
  });

  it('a jump tapped just before landing fires on touchdown (jump buffer)', () => {
    const w = new CollisionWorld();
    w.addBox({ x: -50, y: -1, z: -50 }, { x: 50, y: 0, z: 50 });
    const m = createMover(0, 0.6, 0);
    // Fall until just above the floor, then tap jump for one tick.
    for (let i = 0; i < 120 && m.body.pos.y > 0.12; i++) stepMover(m, idle, w, DT);
    expect(m.body.grounded).toBe(false);
    stepMover(m, { ...idle, jump: true }, w, DT);
    let jumped = false;
    for (let i = 0; i < Math.round(MOVEMENT.jumpBuffer / DT); i++) { stepMover(m, idle, w, DT); jumped ||= m.justJumped; }
    expect(jumped).toBe(true);
  });
});

describe('mantling', () => {
  /** A 2.2 m wall face at z = -2 in front of a body at z = 0 looking toward −Z. */
  function wallWorld(): CollisionWorld {
    const w = new CollisionWorld();
    w.addBox({ x: -50, y: -1, z: -50 }, { x: 50, y: 0, z: 50 });
    w.addBox({ x: -5, y: 0, z: -10 }, { x: 5, y: 2.2, z: -2 });
    return w;
  }

  it('climbs a 2.2 m ledge when the map allows mantling and jump is held', () => {
    const w = wallWorld(), m = createMover(0, 0, 0);
    m.mantle = 1.4;
    run(w, m, idle, 0.2);
    run(w, m, { ...idle, forward: 1, jump: true }, 0.8);
    run(w, m, idle, 1); // let go and settle
    expect(m.body.grounded).toBe(true);
    expect(m.body.pos.y).toBeCloseTo(2.2, 1);
  });

  it('cannot climb the same ledge without mantling (tactical maps)', () => {
    const w = wallWorld(), m = createMover(0, 0, 0);
    run(w, m, idle, 0.2);
    let top = 0;
    for (let i = 0; i < 90; i++) { stepMover(m, { ...idle, forward: 1, jump: true }, w, DT); top = Math.max(top, m.body.pos.y); }
    expect(top).toBeLessThan(1.5); // jump apex only, never onto the 2.2 m top
  });
});
