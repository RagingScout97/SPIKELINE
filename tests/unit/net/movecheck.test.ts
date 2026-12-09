import { describe, expect, it } from 'vitest';
import { MoveBudget, type MoveVerdict } from '../../../src/net/movecheck';
import { MOVEMENT } from '../../../src/data/movement';
import type { V3 } from '../../../src/utils/math';

const open = () => true;
/** A wall at x = 5 (any z), up to 3 m. */
const wallAtX5 = (a: V3, b: V3) => !((a.x - 5) * (b.x - 5) < 0 && Math.min(a.y, b.y) < 3);

/**
 * Feeds a path of positions sampled every `dt` (client send rate) to the
 * budget; packets arrive in bursts of `bunch` (the host sees ~0 s between
 * packets of one burst). Returns every verdict that was not ok.
 */
function feed(points: V3[], dt: number, bunch = 1, speedMult = 1, clear = open): MoveVerdict[] {
  const b = new MoveBudget();
  const bad: MoveVerdict[] = [];
  let prev = points[0], lastArrival = 0;
  for (let i = 1; i < points.length; i++) {
    const arrival = Math.ceil(i / bunch) * bunch * dt;
    const elapsed = Math.max(0, arrival - lastArrival);
    lastArrival = arrival;
    const v = b.check(prev, points[i], elapsed, speedMult, clear);
    if (v === 'ok') prev = points[i]; else bad.push(v);
  }
  return bad;
}

function run(speed: number, seconds: number, dt: number, dir = { x: 1, z: 0 }, start = { x: 0, y: 0, z: 0 }): V3[] {
  const out: V3[] = [];
  for (let t = 0; t <= seconds + 1e-9; t += dt) out.push({ x: start.x + dir.x * speed * t, y: start.y, z: start.z + dir.z * speed * t });
  return out;
}

describe('host movement validation', () => {
  it('honest running is never rejected, even with bunched packets and haste', () => {
    expect(feed(run(MOVEMENT.runSpeed, 10, 1 / 30), 1 / 30)).toEqual([]);
    expect(feed(run(MOVEMENT.runSpeed, 10, 1 / 30), 1 / 30, 4)).toEqual([]); // 4 packets per burst
    expect(feed(run(MOVEMENT.runSpeed * 1.2, 10, 1 / 30), 1 / 30, 2, 1.2)).toEqual([]); // hasted
  });

  it('a dash burst and jumps up a step pass', () => {
    const pts = run(MOVEMENT.runSpeed, 1, 1 / 30);
    const last = pts[pts.length - 1];
    for (let i = 1; i <= 6; i++) pts.push({ x: last.x + i * 0.6, y: 0, z: 0 }); // 18 m/s dash for 0.2 s
    const top = pts[pts.length - 1];
    for (let i = 1; i <= 10; i++) pts.push({ x: top.x + i * 0.2, y: Math.min(1.3, i * 0.2), z: 0 }); // jump onto a 1.3 m crate
    expect(feed(pts, 1 / 30)).toEqual([]);
  });

  it('a sustained speed hack is caught', () => {
    expect(feed(run(MOVEMENT.runSpeed * 1.8, 4, 1 / 30), 1 / 30)).toContain('speed');
  });

  it('walking through a wall (noclip) is caught', () => {
    expect(feed(run(MOVEMENT.runSpeed, 2, 1 / 30), 1 / 30, 1, 1, wallAtX5)).toContain('clip');
    expect(feed(run(MOVEMENT.runSpeed, 2, 1 / 30, { x: 0, z: 1 }), 1 / 30, 1, 1, wallAtX5)).toEqual([]); // alongside it: fine
  });

  it('flying straight up is caught', () => {
    const pts: V3[] = [];
    for (let i = 0; i <= 30; i++) pts.push({ x: 0, y: i * 0.5, z: 0 }); // 15 m/s up, 1 s
    expect(feed(pts, 1 / 30)).toContain('rise');
  });
});
