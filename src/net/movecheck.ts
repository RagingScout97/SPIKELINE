/**
 * Host-side movement validation for a client-reported pose. Clients move
 * their own player (prediction) and report it; the host accepts a report only
 * if it is physically plausible:
 *  - speed: a distance budget refilled at run speed (× haste) with a burst
 *    allowance, so dashes and bunched packets pass but sustained speed hacks fail;
 *  - noclip: no solid geometry between the last accepted and the new position;
 *  - fly: climbing spends a second budget (burst for jumps / knock-ups, refilled
 *    at ramp-climbing speed), so sustained rising fails.
 * `elapsed` must be the real time between reports (bunched packets give ~0).
 * A rejected report puts the player back where the host has them.
 */
import { MOVE_CHECK } from '../data/netcheck';
import { MOVEMENT } from '../data/movement';
import type { V3 } from '../utils/math';

export type MoveVerdict = 'ok' | 'speed' | 'clip' | 'rise';

export class MoveBudget {
  /** Metres of movement currently allowed. */
  level: number = MOVE_CHECK.burst;
  /** Metres of climbing currently allowed. */
  climb: number = MOVE_CHECK.riseBurst;

  /** Refill to the full burst (after the host places the player). */
  reset(): void { this.level = MOVE_CHECK.burst; this.climb = MOVE_CHECK.riseBurst; }

  /**
   * Checks a move from `prev` (last accepted) to `next`, `elapsed` seconds
   * apart; spends the budget when accepted.
   * @param speedMult  status speed multiplier (haste > 1, slow < 1)
   * @param clear      true when nothing solid blocks the segment a→b
   */
  check(prev: V3, next: V3, elapsed: number, speedMult: number, clear: (a: V3, b: V3) => boolean): MoveVerdict {
    const M = MOVE_CHECK;
    const dt = Math.max(0, elapsed);
    this.level = Math.min(M.burst, this.level + MOVEMENT.runSpeed * Math.max(1, speedMult) * M.rateMult * dt);
    this.climb = Math.min(M.riseBurst, this.climb + M.riseRate * dt);
    const horiz = Math.hypot(next.x - prev.x, next.z - prev.z);
    const rise = Math.max(0, next.y - prev.y);
    if (horiz > this.level + M.slack) return 'speed';
    if (rise > this.climb + M.slack) return 'rise';
    if (horiz > M.clipMin) {
      const a = { x: prev.x, y: prev.y + M.clipHeight, z: prev.z };
      const b = { x: next.x, y: next.y + M.clipHeight, z: next.z };
      if (!clear(a, b)) return 'clip';
    }
    // The slack is a one-off tolerance, not free distance every report: let the
    // budget dip below zero so repeated overruns are caught.
    this.level = Math.max(-M.slack, this.level - horiz);
    this.climb = Math.max(-M.slack, this.climb - rise);
    return 'ok';
  }
}
