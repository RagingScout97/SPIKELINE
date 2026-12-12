import { describe, expect, it } from 'vitest';
import { Music } from '../../../src/audio/Music';
import { MUSIC } from '../../../src/data/audio';
import { DEFAULT_SETTINGS } from '../../../src/ui/Settings';

describe('background music', () => {
  it('is quieter in play than on menus and fades between them', () => {
    const el = { volume: 0, loop: false, preload: '', play: () => Promise.resolve() };
    const m = new Music(true, () => el as unknown as HTMLAudioElement);
    expect(el.loop).toBe(true);
    m.setVolume(1);
    for (let i = 0; i < 900; i++) m.update(1 / 60, true);
    const menu = el.volume;
    expect(menu).toBeCloseTo(MUSIC.menuLevel, 2);
    m.update(1 / 60, false);
    expect(el.volume).toBeLessThan(menu);
    expect(el.volume).toBeGreaterThan(MUSIC.gameLevel);
    for (let i = 0; i < 900; i++) m.update(1 / 60, false);
    expect(el.volume).toBeCloseTo(MUSIC.gameLevel, 2);
  });

  it('the in-game level is a faint bed under the action, and music has its own setting', () => {
    expect(MUSIC.gameLevel).toBeLessThan(MUSIC.menuLevel / 3);
    expect(DEFAULT_SETTINGS.musicVolume).toBeGreaterThan(0);
  });

  it('a disabled player does nothing', () => {
    const m = new Music(false);
    m.setVolume(1);
    expect(() => m.update(1 / 60, true)).not.toThrow();
  });
});
