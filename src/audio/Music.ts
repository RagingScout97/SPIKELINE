/**
 * Background music: one CC0 loop (assets/audio/music_menu.ogg, see
 * assets/provenance.yaml). Full level on menus, ducked low during play so it
 * never covers footsteps or gunfire. Browsers block audio until the first
 * user gesture, so playback starts on the first click / key press.
 *
 * Usage: `const m = new Music(); m.setVolume(master * musicVolume); m.update(dt, inMenu);`
 */
import { MUSIC } from '../data/audio';

export class Music {
  private el: HTMLAudioElement | null = null;
  private volume = 0;
  private level = 0;
  private unlocked = false;

  /** @param make builds the audio element (injectable for tests); null = no audio here. */
  constructor(enabled = true, make: () => HTMLAudioElement | null = defaultElement) {
    const el = enabled ? make() : null;
    if (!el) return;
    el.loop = true;
    el.volume = 0;
    el.preload = 'auto';
    this.el = el;
    const start = (): void => {
      if (this.unlocked) return;
      this.unlocked = true;
      void el.play().catch(() => { this.unlocked = false; });
    };
    if (typeof window === 'undefined') return;
    window.addEventListener('pointerdown', start);
    window.addEventListener('keydown', start);
  }

  /** Overall music volume 0..1 (master × music setting). */
  setVolume(v: number): void { this.volume = Math.max(0, Math.min(1, v)); }

  /** Fade toward the menu or in-game level. */
  update(dt: number, inMenu: boolean): void {
    if (!this.el) return;
    const target = this.volume * (inMenu ? MUSIC.menuLevel : MUSIC.gameLevel);
    const k = Math.min(1, dt / MUSIC.fadeSeconds);
    this.level += (target - this.level) * k;
    this.el.volume = Math.max(0, Math.min(1, this.level));
  }
}

function defaultElement(): HTMLAudioElement | null {
  if (typeof Audio === 'undefined') return null;
  return new Audio(new URL('../../assets/audio/music_menu.ogg', import.meta.url).href);
}
