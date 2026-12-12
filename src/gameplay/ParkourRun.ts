/**
 * Parkour run timer (training mode on a map with a `parkour` course): the
 * clock starts when the runner leaves the start area, checkpoints are taken in
 * order, falling below `killY` sends the runner back to the last checkpoint
 * (the clock keeps running), and entering the finish box ends the run.
 * Pure logic, no rendering — Game turns the events into HUD messages.
 */
import type { ParkourCourse, Vec3T } from '../map/MapTypes';
import type { V3 } from '../utils/math';

export type ParkourEvent =
  | { type: 'start' }
  | { type: 'checkpoint'; index: number }
  | { type: 'fell'; respawn: Vec3T }
  | { type: 'finish'; time: number; best: number; record: boolean };

/** Horizontal / vertical reach (m) for touching a checkpoint. */
const CP_RADIUS = 2.5, CP_HEIGHT = 1.5;

export class ParkourRun {
  state: 'ready' | 'running' | 'done' = 'ready';
  /** Seconds since the start of the current run. */
  time = 0;
  /** Index of the last checkpoint reached (0 = start). */
  checkpoint = 0;
  /** Best finish time this session, or null. */
  best: number | null = null;

  constructor(readonly course: ParkourCourse) {}

  /** Back to the start line, clock stopped. */
  reset(): void {
    this.state = 'ready';
    this.time = 0;
    this.checkpoint = 0;
  }

  /** Where the runner respawns right now. */
  respawnPoint(): Vec3T { return this.course.checkpoints[this.checkpoint]; }

  /** Advances the run with the runner's feet position; returns what happened this tick, if anything. */
  update(pos: V3, dt: number): ParkourEvent | null {
    const c = this.course;
    if (this.state === 'done') return null;
    if (pos.y < c.killY) return { type: 'fell', respawn: this.respawnPoint() };
    if (this.state === 'ready') {
      const s = c.checkpoints[0];
      if (Math.hypot(pos.x - s[0], pos.z - s[2]) <= c.startRadius) return null;
      this.state = 'running';
      this.time = 0;
      return { type: 'start' };
    }
    this.time += dt;
    const next = this.checkpoint + 1;
    if (next < c.checkpoints.length) {
      const p = c.checkpoints[next];
      if (Math.hypot(pos.x - p[0], pos.z - p[2]) <= CP_RADIUS && Math.abs(pos.y - p[1]) <= CP_HEIGHT) {
        this.checkpoint = next;
        return { type: 'checkpoint', index: next };
      }
    }
    const f = c.finish;
    if (pos.x >= f.min[0] && pos.x <= f.max[0] && pos.y >= f.min[1] && pos.y <= f.max[1] && pos.z >= f.min[2] && pos.z <= f.max[2]) {
      this.state = 'done';
      const record = this.best === null || this.time < this.best;
      if (record) this.best = this.time;
      return { type: 'finish', time: this.time, best: this.best!, record };
    }
    return null;
  }
}
