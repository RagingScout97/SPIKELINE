/** Player settings persisted to localStorage. */
import { GAME } from '../data/game';

export interface Settings {
  sensitivity: number;
  fov: number;
  volume: number;
  showFps: boolean;
  /**
   * Go fullscreen when play starts. In fullscreen, Chrome/Edge let the game
   * capture Ctrl+W / Ctrl+R (Keyboard Lock API), so crouch-walking (Ctrl + W)
   * cannot close the tab.
   */
  fullscreen: boolean;
}

const KEY = 'blockfront.settings.v1';
export const DEFAULT_SETTINGS: Settings = { sensitivity: 1, fov: GAME.fov, volume: 0.6, showFps: true, fullscreen: true };

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch { /* private mode or bad JSON: defaults */ }
  return { ...DEFAULT_SETTINGS };
}

export function saveSettings(s: Settings): void {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* ignore */ }
}
