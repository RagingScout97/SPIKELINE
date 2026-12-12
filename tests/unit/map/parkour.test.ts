/**
 * Skyrun parkour course: a scripted runner (no abilities) completes it — it
 * holds forward along the course line, jumps at every gap and wall, and holds
 * jump into the mantle wall. Also checks the course data is consistent.
 */
import { describe, expect, it } from 'vitest';
import { PARKOUR } from '../../../src/map/maps/parkour';
import { worldFromBlocks } from '../../../src/map/navgen';
import { createMover, stepMover } from '../../../src/player/Movement';
import { ParkourRun } from '../../../src/gameplay/ParkourRun';
import { MASK, type CollisionWorld } from '../../../src/physics/CollisionWorld';

const DT = 1 / 60;
const course = PARKOUR.parkour!;

/** Highest walkable surface under (x, z) below `y` (boxes and ramps), or -Infinity. */
function groundAt(world: CollisionWorld, x: number, y: number, z: number): number {
  const hit = world.raycast({ x, y, z }, { x: 0, y: -1, z: 0 }, 60, MASK.MOVE);
  let g = hit ? y - hit.distance : -Infinity;
  for (const r of world.ramps) {
    const h = world.rampHeight(r, x, z);
    if (h !== null && h <= y + 0.01) g = Math.max(g, h);
  }
  return g;
}

describe('Skyrun parkour course', () => {
  it('has a start, checkpoints in course order, a finish above the fall line, and mantling on', () => {
    expect(course.checkpoints.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < course.checkpoints.length; i++) expect(course.checkpoints[i][2]).toBeGreaterThan(course.checkpoints[i - 1][2]);
    expect(course.finish.min[1]).toBeGreaterThan(course.killY);
    expect(PARKOUR.mantle).toBeGreaterThan(0);
    expect(PARKOUR.spawns.attackers[0]).toEqual(course.checkpoints[0]);
  });

  it('every checkpoint stands on solid ground at its height', () => {
    const world = worldFromBlocks(PARKOUR.blocks, PARKOUR.ramps);
    for (const [x, y, z] of course.checkpoints) expect(groundAt(world, x, y + 1, z)).toBeCloseTo(y, 1);
  });

  it('a scripted runner without abilities finishes without falling', () => {
    const world = worldFromBlocks(PARKOUR.blocks, PARKOUR.ramps);
    const [sx, sy, sz] = course.checkpoints[0];
    const m = createMover(sx + 0.5, sy, sz);
    m.mantle = PARKOUR.mantle!;
    const run = new ParkourRun(course);
    const events: string[] = [];
    let jumpHold = 0;
    for (let t = 0; t < 40 && run.state !== 'done'; t += DT) {
      const p = m.body.pos;
      const x = p.z < -33 ? 0.5 : 0;
      const steer = Math.max(-1, Math.min(1, (x - p.x) * 2));
      let jump = false;
      if (m.body.grounded) {
        const ahead = groundAt(world, p.x, p.y + 0.5, p.z + 0.4);
        const wall = world.raycast({ x: p.x, y: p.y + 0.3, z: p.z }, { x: 0, y: 0, z: 1 }, 0.8, MASK.MOVE);
        if (ahead < p.y - 0.6 || wall) { jump = true; jumpHold = 0.5; }
      } else if (jumpHold > 0) { jump = true; jumpHold -= DT; }
      // Yaw π faces +Z; "right" is then −X, so steer toward the line with −steer.
      stepMover(m, { forward: 1, right: -steer, jump, walk: false, crouch: false, yaw: Math.PI }, world, DT);
      const e = run.update(p, DT);
      if (e) events.push(e.type === 'checkpoint' ? `cp${e.index}` : e.type);
      if (e?.type === 'fell') break;
    }
    expect(events).not.toContain('fell');
    expect(events).toEqual(['start', 'cp1', 'cp2', 'cp3', 'finish']);
    expect(run.time).toBeLessThan(30);
  });
});
