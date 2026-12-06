/** Player settings persisted to localStorage. */
import { GAME } from '../data/game';
import type { BindingOverrides, WheelMode } from '../data/controls';

/** Graphics preset: render resolution cap + shadow quality (see data/graphics.ts). */
export type GraphicsQuality = 'low' | 'medium' | 'high';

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
  /** Graphics preset. */
  graphics: GraphicsQuality;
  /** Rebound keys (only the actions that differ from data/controls DEFAULT_BINDINGS). */
  bindings: BindingOverrides;
  /** Id of the 5v5 map to play (see map/maps/index.ts MATCH_MAPS). */
  map: string;
  /** Id of the small map last picked for TDM / FFA / 1v1 (falls back to the first small map). */
  smallMap: string;
  /** Scroll-wheel weapon switch: down = next, inverted, or off. */
  wheel: WheelMode;
}

const KEY = 'blockfront.settings.v1';
export const DEFAULT_SETTINGS: Settings = { sensitivity: 1, fov: GAME.fov, volume: 0.6, showFps: true, fullscreen: true, graphics: 'high', bindings: {}, map: 'foundry', smallMap: 'arena', wheel: 'normal' };

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s = { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } as Settings;
      if (!['low', 'medium', 'high'].includes(s.graphics)) s.graphics = DEFAULT_SETTINGS.graphics;
      if (!s.bindings || typeof s.bindings !== 'object') s.bindings = {};
      if (typeof s.map !== 'string') s.map = DEFAULT_SETTINGS.map;
      if (typeof s.smallMap !== 'string') s.smallMap = DEFAULT_SETTINGS.smallMap;
      if (!['normal', 'inverted', 'off'].includes(s.wheel)) s.wheel = DEFAULT_SETTINGS.wheel;
      return s;
    }
  } catch { /* private mode or bad JSON: defaults */ }
  return { ...DEFAULT_SETTINGS, bindings: {} };
}

export function saveSettings(s: Settings): void {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* ignore */ }
}
