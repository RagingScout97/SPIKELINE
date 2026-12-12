/** Parkour run: timer starts on leaving the start, checkpoints, fall reset, finish and best time. */
import { describe, expect, it } from 'vitest';
import { ParkourRun } from '../../../src/gameplay/ParkourRun';
import type { ParkourCourse } from '../../../src/map/MapTypes';

const COURSE: ParkourCourse = {
  checkpoints: [[0, 0, 0], [0, 2, 20], [0, 4, 40]],
  finish: { min: [-3, 5, 55], max: [3, 9, 60] },
  killY: -5,
  startRadius: 3,
};
const DT = 0.1;
const at = (x: number, y: number, z: number) => ({ x, y, z });

describe('parkour run', () => {
  it('starts the clock only once the runner leaves the start area', () => {
    const run = new ParkourRun(COURSE);
    expect(run.update(at(0, 0, 1), DT)).toBeNull();
    expect(run.state).toBe('ready');
    expect(run.update(at(0, 0, 4), DT)?.type).toBe('start');
    run.update(at(0, 0, 6), DT);
    expect(run.time).toBeCloseTo(DT, 5);
  });

  it('records checkpoints in order and sends a fall back to the last one reached', () => {
    const run = new ParkourRun(COURSE);
    run.update(at(0, 0, 4), DT);
    expect(run.update(at(0.5, 2, 19.5), DT)).toMatchObject({ type: 'checkpoint', index: 1 });
    const fell = run.update(at(0, -6, 30), DT);
    expect(fell).toMatchObject({ type: 'fell' });
    expect(fell && fell.type === 'fell' && fell.respawn).toEqual([0, 2, 20]);
    expect(run.state).toBe('running'); // the clock keeps going
  });

  it('a fall before any checkpoint goes back to the start', () => {
    const run = new ParkourRun(COURSE);
    run.update(at(0, 0, 4), DT);
    const fell = run.update(at(0, -9, 8), DT);
    expect(fell && fell.type === 'fell' && fell.respawn).toEqual([0, 0, 0]);
  });

  it('finishes in the finish box with the time, and keeps the best time', () => {
    const run = new ParkourRun(COURSE);
    run.update(at(0, 0, 4), DT);
    for (let i = 0; i < 99; i++) run.update(at(0, 1, 10), DT);
    const first = run.update(at(0, 6, 57), DT);
    expect(first).toMatchObject({ type: 'finish', record: true });
    expect(first && first.type === 'finish' && first.time).toBeCloseTo(10, 1);
    expect(run.state).toBe('done');
    run.reset();
    expect(run.state).toBe('ready');
    run.update(at(0, 0, 4), DT);
    for (let i = 0; i < 199; i++) run.update(at(0, 1, 10), DT);
    const second = run.update(at(0, 6, 57), DT);
    expect(second).toMatchObject({ type: 'finish', record: false });
    expect(run.best).toBeCloseTo(10, 1);
  });

  it('ignores the finish box before the run has started', () => {
    const run = new ParkourRun(COURSE);
    expect(run.update(at(0, 6, 57), DT)?.type).toBe('start');
    expect(run.state).toBe('running');
  });
});
