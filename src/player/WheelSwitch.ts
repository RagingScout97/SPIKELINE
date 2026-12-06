/**
 * Scroll-wheel weapon switching: wheel down = next filled slot, wheel up =
 * previous, wrapping and skipping empty slots. A cooldown gate turns a stream
 * of wheel events into one switch per notch.
 */
import type { WeaponSlot } from '../data/weapons';
import { WHEEL_SWITCH, type WheelMode } from '../data/controls';

/** Slot cycle order for the wheel. */
export const WHEEL_ORDER: readonly WeaponSlot[] = ['primary', 'secondary', 'melee', 'spike'];

/**
 * The slot `dir` steps away from `active` (+1 next, -1 previous), skipping slots
 * for which `has` is false. Returns null when no other slot is filled.
 */
export function cycleSlot(active: WeaponSlot, has: (s: WeaponSlot) => boolean, dir: number): WeaponSlot | null {
  if (!dir) return null;
  const n = WHEEL_ORDER.length, step = dir > 0 ? 1 : -1;
  const start = Math.max(0, WHEEL_ORDER.indexOf(active));
  for (let k = 1; k < n; k++) {
    const s = WHEEL_ORDER[(((start + step * k) % n) + n) % n];
    if (has(s)) return s;
  }
  return null;
}

/** Applies the player's wheel setting to a raw direction (+1 = wheel down). */
export function wheelDirection(raw: number, mode: WheelMode): number {
  if (mode === 'off' || !raw) return 0;
  return mode === 'inverted' ? -Math.sign(raw) : Math.sign(raw);
}

/** Turns wheel events into at most one step per cooldown window. */
export class WheelGate {
  private last = -Infinity;
  constructor(private readonly cooldownMs: number = WHEEL_SWITCH.cooldownMs, private readonly minDelta: number = WHEEL_SWITCH.minDelta) {}

  /** Feeds one wheel event; returns +1 (down), -1 (up) or 0 (ignored: jitter or cooling down). */
  feed(deltaY: number, nowMs: number): number {
    if (Math.abs(deltaY) < this.minDelta) return 0;
    if (nowMs - this.last < this.cooldownMs) return 0;
    this.last = nowMs;
    return Math.sign(deltaY);
  }
}
