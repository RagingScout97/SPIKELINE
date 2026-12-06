/**
 * Snapshot interpolation for remote characters: keeps a short buffer of
 * timestamped states per character and samples it a little in the past
 * (INTERP_DELAY), so motion stays smooth between 20 Hz snapshots. Past the
 * newest state it extrapolates briefly along the velocity, then holds.
 */
import type { CharState } from './snapshot';

export const INTERP_DELAY = 0.1;
const MAX_EXTRAPOLATE = 0.15;
const BUFFER = 24;

function lerpAngle(a: number, b: number, k: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * k;
}

export class Interpolator {
  private buf: { t: number; s: CharState }[] = [];

  get size(): number { return this.buf.length; }
  get newest(): CharState | null { return this.buf.length ? this.buf[this.buf.length - 1].s : null; }

  /** Adds a state at time t (seconds, host clock). Out-of-order states are dropped. */
  push(t: number, s: CharState): void {
    const last = this.buf[this.buf.length - 1];
    if (last && t <= last.t) return;
    this.buf.push({ t, s });
    if (this.buf.length > BUFFER) this.buf.shift();
  }

  clear(): void { this.buf.length = 0; }

  /** Writes the state at time t into `out` (continuous fields blended). Returns false if empty. */
  sample(t: number, out: CharState): boolean {
    const b = this.buf;
    if (!b.length) return false;
    let i = b.length - 1;
    while (i > 0 && b[i - 1].t > t) i--;
    // i: first state with time >= t (or the last one).
    if (t >= b[b.length - 1].t) {
      const s = b[b.length - 1].s, dt = Math.min(MAX_EXTRAPOLATE, t - b[b.length - 1].t);
      Object.assign(out, s);
      out.x = s.x + s.vx * dt; out.z = s.z + s.vz * dt;
      out.y = s.grounded ? s.y : s.y + s.vy * dt;
      return true;
    }
    if (i === 0 || t <= b[0].t) { Object.assign(out, b[0].s); return true; }
    const A = b[i - 1], B = b[i];
    const k = (t - A.t) / Math.max(1e-6, B.t - A.t);
    const a = A.s, s = B.s;
    Object.assign(out, s);
    out.x = a.x + (s.x - a.x) * k; out.y = a.y + (s.y - a.y) * k; out.z = a.z + (s.z - a.z) * k;
    out.vx = a.vx + (s.vx - a.vx) * k; out.vy = a.vy + (s.vy - a.vy) * k; out.vz = a.vz + (s.vz - a.vz) * k;
    out.yaw = lerpAngle(a.yaw, s.yaw, k);
    out.pitch = a.pitch + (s.pitch - a.pitch) * k;
    out.crouch = a.crouch + (s.crouch - a.crouch) * k;
    return true;
  }
}

/**
 * Maps host time to local time: offset = local - host, tracking the smallest
 * (least delayed) samples quickly and drifting up slowly.
 */
export class ClockSync {
  offset = NaN;
  observe(hostTime: number, localTime: number): void {
    const d = localTime - hostTime;
    if (Number.isNaN(this.offset) || d < this.offset) this.offset = d;
    else this.offset += (d - this.offset) * 0.02;
  }
  /** Host time to render remote characters at. */
  renderTime(localTime: number, delay = INTERP_DELAY): number {
    return Number.isNaN(this.offset) ? 0 : localTime - this.offset - delay;
  }
}
