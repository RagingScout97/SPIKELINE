/** Player settings persisted to localStorage. */
import { GAME } from '../data/game';
import type { BindingOverrides, WheelMode } from '../data/controls';
import { BOT_DIFFICULTIES, type BotDifficulty } from '../data/bots';

/** Graphics preset: render resolution cap + shadow quality (see data/graphics.ts). */
export type GraphicsQuality = 'low' | 'medium' | 'high';

export interface Settings {
  sensitivity: number;
  fov: number;
  volume: number;
  /** Group volumes 0..1 on top of the master: gunfire/abilities/world, movement sounds, interface cues. */
  sfxVolume: number;
  stepVolume: number;
  uiVolume: number;
  /** Background music volume 0..1 (on top of the master). */
  musicVolume: number;
  showFps: boolean;
  /**
   * Go fullscreen when play starts. In fullscreen, Chrome/Edge let the game
   * capture Ctrl+W / Ctrl+R (Keyboard Lock API), so crouch-walking (Ctrl + W)
   * cannot close the tab.
   */
  fullscreen: boolean;
  /** Graphics preset. */
  graphics: GraphicsQuality;
  /** Floating damage numbers on your hits. */
  damageNumbers: boolean;
  /** Bot skill (reaction, aim, hearing) in every offline and hosted match. */
  botDifficulty: BotDifficulty;
  /** Rebound keys (only the actions that differ from data/controls DEFAULT_BINDINGS). */
  bindings: BindingOverrides;
  /** Id of the 5v5 map to play (see map/maps/index.ts MATCH_MAPS). */
  map: string;
  /** Id of the small map last picked for TDM / FFA / 1v1 (falls back to the first small map). */
  smallMap: string;
  /** Scroll-wheel weapon switch: down = next, inverted, or off. */
  wheel: WheelMode;
  /** Custom crosshair: colour (#rrggbb), line length / thickness / extra gap (px), centre dot, black outline. */
  chColor: string;
  chLen: number;
  chThick: number;
  chGap: number;
  chDot: boolean;
  chOutline: boolean;
}

/** Writes the crosshair settings to CSS variables on <html> (read by .xhair in ui.css). */
export function applyCrosshair(s: Settings): void {
  const r = document.documentElement.style;
  r.setProperty('--ch-color', s.chColor);
  r.setProperty('--ch-len', `${s.chLen}px`);
  r.setProperty('--ch-t', `${s.chThick}px`);
  r.setProperty('--ch-off', `${s.chGap}px`);
  r.setProperty('--ch-dot', s.chDot ? 'block' : 'none');
  r.setProperty('--ch-outline', s.chOutline ? '0 0 0 1px rgba(0,0,0,0.6)' : 'none');
}

const KEY = 'blockfront.settings.v1';
export const DEFAULT_SETTINGS: Settings = { sensitivity: 1, fov: GAME.fov, volume: 0.6, sfxVolume: 1, stepVolume: 0.8, uiVolume: 0.8, musicVolume: 0.5, showFps: true, fullscreen: true, graphics: 'high', botDifficulty: 'normal', damageNumbers: true, bindings: {}, map: 'foundry', smallMap: 'arena', wheel: 'normal',
  chColor: '#7dff9a', chLen: 7, chThick: 2, chGap: 0, chDot: true, chOutline: true };

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s = { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } as Settings;
      if (!['low', 'medium', 'high'].includes(s.graphics)) s.graphics = DEFAULT_SETTINGS.graphics;
      if (typeof s.damageNumbers !== 'boolean') s.damageNumbers = DEFAULT_SETTINGS.damageNumbers;
      if (!BOT_DIFFICULTIES.includes(s.botDifficulty)) s.botDifficulty = DEFAULT_SETTINGS.botDifficulty;
      if (!s.bindings || typeof s.bindings !== 'object') s.bindings = {};
      if (typeof s.map !== 'string') s.map = DEFAULT_SETTINGS.map;
      if (typeof s.smallMap !== 'string') s.smallMap = DEFAULT_SETTINGS.smallMap;
      if (!['normal', 'inverted', 'off'].includes(s.wheel)) s.wheel = DEFAULT_SETTINGS.wheel;
      if (!/^#[0-9a-f]{6}$/i.test(String(s.chColor))) s.chColor = DEFAULT_SETTINGS.chColor;
      for (const k of ['sfxVolume', 'stepVolume', 'uiVolume', 'musicVolume'] as const) if (typeof s[k] !== 'number' || !(s[k] >= 0 && s[k] <= 1)) s[k] = DEFAULT_SETTINGS[k];
      for (const k of ['chLen', 'chThick', 'chGap'] as const) if (typeof s[k] !== 'number' || !isFinite(s[k])) s[k] = DEFAULT_SETTINGS[k];
      return s;
    }
  } catch { /* private mode or bad JSON: defaults */ }
  return { ...DEFAULT_SETTINGS, bindings: {} };
}

export function saveSettings(s: Settings): void {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* ignore */ }
}
