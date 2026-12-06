/** Shared helpers for ability behaviours. */
import type { Combatant } from '../../entities/Combatant';
import type { V3 } from '../../utils/math';
import type { AbilitySystem } from '../AbilitySystem';
import { MASK, segmentBoxDist2 } from '../../physics/CollisionWorld';
import { HITBOXES, MOVEMENT } from '../../data/movement';

export const DEG = Math.PI / 180;

const eye: V3 = { x: 0, y: 0, z: 0 };

/** Calls fn for each living combatant within `radius` of `p` (3D distance to their chest). */
export function forEachInRadius(sys: AbilitySystem, p: V3, radius: number, fn: (c: Combatant, dist: number) => void): void {
  for (const c of sys.combatants()) {
    if (!c.alive) continue;
    const dx = c.pos.x - p.x, dy = c.pos.y + 1 - p.y, dz = c.pos.z - p.z;
    const d = Math.hypot(dx, dy, dz);
    if (d <= radius) fn(c, d);
  }
}

/** True if `c`'s eye has clear world line of sight (vision mask) to `p`. */
export function eyeSees(sys: AbilitySystem, c: Combatant, p: V3, throughSmoke = false): boolean {
  c.eye(eye);
  return throughSmoke ? sys.world.lineClear(eye, p, 4) : sys.canSee(eye, p);
}

/** Horizontal distance. */
export function flatDist(a: V3, b: V3): number { return Math.hypot(a.x - b.x, a.z - b.z); }

/** Per-bot, per-ability random gate so bots don't all fire utility on the same frame. */
export function chance(sys: AbilitySystem, p: number): boolean { return sys.rng() < p; }

/** One combatant touched by a beam: `along` = distance from the beam origin to the contact. */
export interface BeamHit { c: Combatant; along: number }

/**
 * 3D beam hit test: a segment from `origin` along `dir` (normalized, pitch
 * included) of `length`, thickened to `radius` (0 = thin ray), against every
 * living enemy's hitboxes (head/body/legs AABBs, crouch-scaled). The ends are
 * flat: a box counts only if it overlaps the slab 0..length along `dir`, so a
 * wide beam never reaches behind its caster. Unless `throughWalls`, the beam
 * is first cut short by bullet-blocking world geometry along its axis.
 * Returns hits sorted nearest first.
 */
export function beamHits(sys: AbilitySystem, origin: V3, dir: V3, length: number, radius: number,
  opts: { squad: number; throughWalls?: boolean }): BeamHit[] {
  let len = length;
  if (!opts.throughWalls) {
    const wall = sys.world.raycast(origin, dir, length, MASK.BULLET);
    if (wall) len = wall.distance;
  }
  const out: BeamHit[] = [];
  const r2 = radius * radius;
  for (const c of sys.combatants()) {
    if (!c.alive || c.squad === opts.squad) continue;
    const p = c.mover.body.pos;
    const k = c.mover.body.height / MOVEMENT.standHeight;
    let best = Infinity;
    for (const zone of ['head', 'body', 'legs'] as const) {
      const hb = HITBOXES[zone];
      const minX = p.x - hb.half, maxX = p.x + hb.half, minZ = p.z - hb.half, maxZ = p.z + hb.half;
      const minY = p.y + hb.minY * k, maxY = p.y + hb.maxY * k;
      // Flat ends: the box's extent along the beam axis must overlap [0, len].
      const cx = (minX + maxX) / 2 - origin.x, cy = (minY + maxY) / 2 - origin.y, cz = (minZ + maxZ) / 2 - origin.z;
      const mid = cx * dir.x + cy * dir.y + cz * dir.z;
      const ext = Math.abs(dir.x) * hb.half + Math.abs(dir.y) * (maxY - minY) / 2 + Math.abs(dir.z) * hb.half;
      if (mid + ext < 0 || mid - ext > len) continue;
      const h = segmentBoxDist2(origin, dir, len, minX, minY, minZ, maxX, maxY, maxZ);
      if (h.dist2 <= r2 && h.t < best) best = h.t;
    }
    if (best < Infinity) out.push({ c, along: best });
  }
  out.sort((a, b) => a.along - b.along);
  return out;
}

/** Yaw/pitch for a 'beam' shape (length along its local X) running from a to b. */
export function beamPose(ax: number, ay: number, az: number, bx: number, by: number, bz: number): { yaw: number; pitch: number } {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  return { yaw: Math.atan2(-dz, dx), pitch: Math.atan2(dy, Math.hypot(dx, dz)) };
}
