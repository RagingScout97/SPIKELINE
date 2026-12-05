// Key binding logic (data/controls.ts): overrides, swaps on conflict, labels.
import { describe, expect, it } from 'vitest';
import { DEFAULT_BINDINGS, actionLabel, keyLabel, rebind, resolveBindings, REBINDABLE } from '../../../src/data/controls';

describe('resolveBindings', () => {
  it('returns the defaults with no overrides', () => {
    expect(resolveBindings(undefined)).toEqual(DEFAULT_BINDINGS);
    expect(resolveBindings({})).toEqual(DEFAULT_BINDINGS);
  });
  it('applies overrides and ignores junk / the fixed menu key', () => {
    const b = resolveBindings({ jump: ['KeyV'], menu: ['KeyP'], nonsense: ['KeyK'] } as never);
    expect(b.jump).toEqual(['KeyV']);
    expect(b.menu).toEqual(['Escape']);
    expect((b as Record<string, unknown>).nonsense).toBeUndefined();
  });
});

describe('rebind', () => {
  it('binds a free key and stores only the changed action', () => {
    const o = rebind({}, 'reload', 'KeyT');
    expect(o).toEqual({ reload: ['KeyT'] });
  });
  it('swaps when the key belongs to another action', () => {
    const o = rebind({}, 'reload', 'KeyF'); // F = interact
    const b = resolveBindings(o);
    expect(b.reload).toEqual(['KeyF']);
    expect(b.interact).toEqual(['KeyR']);
  });
  it('removes only the stolen key from a multi-key action', () => {
    const b = resolveBindings(rebind({}, 'ability1', 'KeyC')); // C is one of crouch's keys
    expect(b.ability1).toEqual(['KeyC']);
    expect(b.crouch).toEqual(['ControlLeft', 'ControlRight']);
  });
  it('drops an override that returns to the default', () => {
    const o = rebind(rebind({}, 'jump', 'KeyV'), 'jump', 'Space');
    expect(o).toEqual({});
  });
  it('refuses reserved keys and the menu action', () => {
    expect(rebind({}, 'jump', 'Escape')).toEqual({});
    expect(rebind({}, 'menu', 'KeyP')).toEqual({});
  });
  it('never leaves two rebindable actions sharing a key', () => {
    let o = {};
    for (const [a, code] of [['forward', 'KeyS'], ['ultimate', 'KeyW'], ['buy', 'Digit1'], ['slotPrimary', 'KeyE']] as const) o = rebind(o, a, code);
    const b = resolveBindings(o);
    const seen = new Map<string, string>();
    for (const { action } of REBINDABLE) for (const c of b[action]) {
      expect(seen.get(c), `${c} bound to ${seen.get(c)} and ${action}`).toBeUndefined();
      seen.set(c, action);
    }
  });
});

describe('labels', () => {
  it('formats key codes', () => {
    expect(keyLabel('KeyQ')).toBe('Q');
    expect(keyLabel('Digit4')).toBe('4');
    expect(keyLabel('ShiftLeft')).toBe('Shift');
    expect(keyLabel('Numpad5')).toBe('Num5');
    expect(keyLabel(undefined)).toBe('—');
  });
  it('collapses left/right modifier pairs', () => {
    expect(actionLabel(DEFAULT_BINDINGS, 'walk')).toBe('Shift');
    expect(actionLabel(DEFAULT_BINDINGS, 'crouch')).toBe('Ctrl / C');
  });
});
