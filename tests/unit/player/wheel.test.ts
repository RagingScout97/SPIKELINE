// Scroll-wheel weapon switch (player/WheelSwitch.ts): cycling, wrapping, skipping, cooldown, setting.
import { describe, expect, it } from 'vitest';
import { cycleSlot, wheelDirection, WheelGate } from '../../../src/player/WheelSwitch';
import type { WeaponSlot } from '../../../src/data/weapons';

const has = (...filled: WeaponSlot[]) => (s: WeaponSlot) => filled.includes(s);

describe('cycleSlot', () => {
  it('steps to the next / previous filled slot', () => {
    const all = has('primary', 'secondary', 'melee', 'spike');
    expect(cycleSlot('primary', all, 1)).toBe('secondary');
    expect(cycleSlot('secondary', all, -1)).toBe('primary');
  });
  it('wraps around both ends', () => {
    const all = has('primary', 'secondary', 'melee', 'spike');
    expect(cycleSlot('spike', all, 1)).toBe('primary');
    expect(cycleSlot('primary', all, -1)).toBe('spike');
  });
  it('skips empty slots', () => {
    const noSecondary = has('primary', 'melee');
    expect(cycleSlot('primary', noSecondary, 1)).toBe('melee');
    expect(cycleSlot('melee', noSecondary, 1)).toBe('primary'); // no spike: wraps
    expect(cycleSlot('primary', noSecondary, -1)).toBe('melee');
  });
  it('returns null with nothing else to switch to, or no direction', () => {
    expect(cycleSlot('melee', has('melee'), 1)).toBeNull();
    expect(cycleSlot('primary', has('primary', 'melee'), 0)).toBeNull();
  });
});

describe('wheelDirection', () => {
  it('normal: down = next, inverted flips it, off disables', () => {
    expect(wheelDirection(120, 'normal')).toBe(1);
    expect(wheelDirection(-3, 'normal')).toBe(-1);
    expect(wheelDirection(120, 'inverted')).toBe(-1);
    expect(wheelDirection(120, 'off')).toBe(0);
  });
});

describe('WheelGate', () => {
  it('one notch = one step: events inside the cooldown are dropped', () => {
    const g = new WheelGate(140, 1);
    expect(g.feed(100, 0)).toBe(1);
    expect(g.feed(100, 16)).toBe(0); // trackpad burst
    expect(g.feed(100, 100)).toBe(0);
    expect(g.feed(-100, 150)).toBe(-1);
  });
  it('ignores jitter below the minimum delta', () => {
    const g = new WheelGate(140, 1);
    expect(g.feed(0.2, 0)).toBe(0);
    expect(g.feed(4, 1)).toBe(1);
  });
});
