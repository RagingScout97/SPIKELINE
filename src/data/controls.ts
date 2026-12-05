/**
 * Default key bindings (KeyboardEvent.code). Actions are looked up through this
 * table so bindings can be customised later from settings.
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
