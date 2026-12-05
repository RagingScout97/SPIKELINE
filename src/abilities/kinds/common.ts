/** Shared helpers for ability behaviours. */
import type { Combatant } from '../../entities/Combatant';
import type { V3 } from '../../utils/math';
import type { AbilitySystem } from '../AbilitySystem';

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
