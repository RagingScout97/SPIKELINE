/**
 * Default key bindings (KeyboardEvent.code). Actions are looked up through this
 * table; players can rebind them from Settings → Key bindings (stored as
 * overrides of these defaults, see resolveBindings / rebind).
 */
export const DEFAULT_BINDINGS = {
  forward: ['KeyW'],
  back: ['KeyS'],
  left: ['KeyA'],
  right: ['KeyD'],
  jump: ['Space'],
  walk: ['ShiftLeft', 'ShiftRight'],
  crouch: ['ControlLeft', 'ControlRight', 'KeyC'],
  reload: ['KeyR'],
  buy: ['KeyB'],
  slotPrimary: ['Digit1'],
  slotSecondary: ['Digit2'],
  slotMelee: ['Digit3'],
  slotSpike: ['Digit4'],
  interact: ['KeyF'],
  ability1: ['KeyZ'],
  ability2: ['KeyQ'],
  signature: ['KeyE'],
  ultimate: ['KeyX'],
  scoreboard: ['Tab'],
  menu: ['Escape'],
} as const;

export type Action = keyof typeof DEFAULT_BINDINGS;
export type Bindings = Record<Action, readonly string[]>;
/** Player overrides: only actions that differ from the defaults. */
export type BindingOverrides = Partial<Record<Action, string[]>>;

/** Actions shown in the rebinding screen, in display order. `menu` (Esc) is fixed: it also releases the mouse. */
export const REBINDABLE: readonly { action: Action; label: string }[] = [
  { action: 'forward', label: 'Move forward' },
  { action: 'back', label: 'Move back' },
  { action: 'left', label: 'Strafe left' },
  { action: 'right', label: 'Strafe right' },
  { action: 'jump', label: 'Jump' },
  { action: 'walk', label: 'Walk' },
  { action: 'crouch', label: 'Crouch' },
  { action: 'reload', label: 'Reload' },
  { action: 'interact', label: 'Plant / defuse' },
  { action: 'buy', label: 'Buy menu' },
  { action: 'slotPrimary', label: 'Primary weapon' },
  { action: 'slotSecondary', label: 'Sidearm' },
  { action: 'slotMelee', label: 'Knife' },
  { action: 'slotSpike', label: 'Spike' },
  { action: 'ability1', label: 'Ability 1' },
  { action: 'ability2', label: 'Ability 2' },
  { action: 'signature', label: 'Signature ability' },
  { action: 'ultimate', label: 'Ultimate' },
  { action: 'scoreboard', label: 'Scoreboard' },
];

/** Keys that cannot be bound (they belong to the browser or the pause menu). */
export const RESERVED_KEYS: ReadonlySet<string> = new Set(['Escape', 'F5', 'F11', 'F12', 'MetaLeft', 'MetaRight', 'ContextMenu']);

/** Full binding table: defaults with the player's overrides applied. */
export function resolveBindings(overrides: BindingOverrides | undefined): Bindings {
  const out = { ...DEFAULT_BINDINGS } as Record<Action, readonly string[]>;
  if (!overrides) return out;
  for (const k of Object.keys(overrides) as Action[]) {
    const v = overrides[k];
    if (k in DEFAULT_BINDINGS && k !== 'menu' && Array.isArray(v) && v.every(c => typeof c === 'string')) out[k] = [...v];
  }
  return out;
}

/**
 * Binds `code` to `action` (replacing its keys). If another action already used
 * `code`, that action takes over `action`'s previous keys instead (a swap), so
 * nothing silently ends up with two meanings. Returns the new overrides
 * (actions equal to their defaults are dropped).
 */
export function rebind(overrides: BindingOverrides | undefined, action: Action, code: string): BindingOverrides {
  if (action === 'menu' || RESERVED_KEYS.has(code)) return { ...overrides };
  const cur = resolveBindings(overrides) as Record<Action, string[]>;
  const previous = cur[action];
  for (const a of Object.keys(cur) as Action[]) {
    if (a === action || !cur[a].includes(code)) continue;
    const rest = cur[a].filter(c => c !== code);
    cur[a] = rest.length ? rest : previous.filter(c => c !== code);
  }
  cur[action] = [code];
  const out: BindingOverrides = {};
  for (const a of Object.keys(cur) as Action[]) {
    const def = DEFAULT_BINDINGS[a] as readonly string[];
    if (cur[a].length !== def.length || cur[a].some((c, i) => c !== def[i])) out[a] = cur[a];
  }
  return out;
}

const NAMED: Record<string, string> = {
  Space: 'Space', Tab: 'Tab', Enter: 'Enter', Backspace: 'Bksp', CapsLock: 'Caps', Backquote: '`',
  ShiftLeft: 'Shift', ShiftRight: 'R-Shift', ControlLeft: 'Ctrl', ControlRight: 'R-Ctrl', AltLeft: 'Alt', AltRight: 'R-Alt',
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']',
  Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Escape: 'Esc',
};

/** Short display name for a KeyboardEvent.code ("KeyQ" → "Q", "Digit1" → "1", "ShiftLeft" → "Shift"). */
export function keyLabel(code: string | undefined): string {
  if (!code) return '—';
  if (NAMED[code]) return NAMED[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num${code.slice(6)}`;
  return code;
}

/** Display string for every key of an action ("Ctrl / C"). */
export function actionLabel(b: Bindings, action: Action): string {
  const keys = b[action];
  if (!keys.length) return '—';
  // Collapse left/right modifier pairs ("Shift / R-Shift" → "Shift").
  const labels = keys.map(keyLabel).filter(l => !(l.startsWith('R-') && keys.map(keyLabel).includes(l.slice(2))));
  return labels.join(' / ');
}

/** Scroll-wheel weapon switching (see player/WheelSwitch.ts). */
export const WHEEL_SWITCH = {
  /** Minimum time between two switches, so one wheel notch (or a trackpad flick) = one switch. */
  cooldownMs: 140,
  /** Ignore tiny trackpad jitter below this |deltaY| (pixels). */
  minDelta: 1,
} as const;

/** Wheel switch setting: down = next slot, inverted (down = previous) or disabled. */
export type WheelMode = 'normal' | 'inverted' | 'off';
