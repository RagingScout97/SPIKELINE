/**
 * Weapon skin picker for the Profile screen: a weapon tab row, then a grid of
 * skin swatches (locked ones show their unlock level). Self-contained: the
 * host mounts it into any element.
 *
 *   const panel = new WeaponSkinsPanel({ level: () => game.progress.level });
 *   panel.mount(profileEl.querySelector('#skins')!);
 *   ...
 *   panel.destroy();
 *
 * `renderWeaponSkins` / `applyWeaponSkinsClick` are the pure pieces (HTML
 * string + click handling) for hosts that manage their own DOM.
 */
import './weaponSkins.css';
import { SKINNABLE_WEAPONS, WEAPON_SKINS, skinUnlocked, type WeaponSkinDef } from '../data/weaponSkins';
import { WEAPONS } from '../data/weapons';
import { weaponSkinChoice, type WeaponSkinChoice } from '../gameplay/WeaponSkinChoice';

export interface WeaponSkinsState {
  choice: WeaponSkinChoice;
  /** Player level (Progression.level). */
  level: number;
  /** Weapon whose skins are shown. */
  weapon: string;
}

const esc = (s: string): string => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

/** CSS background previewing a skin's colours and pattern. */
export function skinSwatchCss(s: WeaponSkinDef): string {
  const body = s.body ?? '#3c424b', p = s.patternColor, acc = s.accent ?? '#f08a24';
  switch (s.pattern) {
    case 'carbon': return `repeating-linear-gradient(45deg, ${body} 0 4px, ${p} 4px 8px), ${body}`;
    case 'camo': return `radial-gradient(circle at 30% 35%, ${p} 0 18%, transparent 19%), radial-gradient(circle at 72% 65%, ${p} 0 22%, transparent 23%), linear-gradient(${body}, ${body})`;
    case 'stripes': return `repeating-linear-gradient(110deg, ${body} 0 10px, ${p} 10px 15px)`;
    case 'grid': return `linear-gradient(${p} 0 0) 0 50% / 100% 2px no-repeat, linear-gradient(90deg, transparent 48%, ${p} 48% 52%, transparent 52%), ${body}`;
    case 'fade': return `linear-gradient(90deg, ${body}, ${p})`;
    default: return `linear-gradient(135deg, ${body} 0 70%, ${acc} 70%)`;
  }
}

/** HTML for the picker. */
export function renderWeaponSkins(st: WeaponSkinsState): string {
  const chosen = st.choice.get(st.weapon);
  const tabs = SKINNABLE_WEAPONS.map(id => `<button class="wsk-tab${id === st.weapon ? ' on' : ''}" data-wsk-weapon="${id}">${esc(WEAPONS[id]?.name ?? id)}</button>`).join('');
  const cards = WEAPON_SKINS.map((s) => {
    const open = skinUnlocked(s, st.level);
    const cls = `wsk-card${s.id === chosen ? ' on' : ''}${open ? '' : ' locked'}`;
    return `<button class="${cls}" data-wsk-skin="${s.id}" ${open ? '' : 'aria-disabled="true"'} title="${esc(s.blurb)}">
      <span class="wsk-sw" style="background:${skinSwatchCss(s)}"><i style="background:${s.glow ?? '#f08a24'}"></i></span>
      <span class="wsk-nm">${esc(s.name)}</span>
      <span class="wsk-lv">${open ? (s.id === chosen ? 'EQUIPPED' : 'Unlocked') : `Level ${s.level}`}</span>
    </button>`;
  }).join('');
  return `<div class="wsk"><div class="wsk-hd">WEAPON SKINS <span>Level ${st.level}</span></div>
    <div class="wsk-tabs">${tabs}</div><div class="wsk-grid">${cards}</div></div>`;
}

/**
 * Applies a click inside the picker: switches the weapon tab or equips an
 * unlocked skin. Returns true when something changed (re-render).
 */
export function applyWeaponSkinsClick(target: Element, st: WeaponSkinsState): boolean {
  const w = target.closest<HTMLElement>('[data-wsk-weapon]')?.dataset.wskWeapon;
  if (w) { if (w === st.weapon) return false; st.weapon = w; return true; }
  const s = target.closest<HTMLElement>('[data-wsk-skin]')?.dataset.wskSkin;
  if (!s || st.choice.get(st.weapon) === s) return false;
  return st.choice.set(st.weapon, s, st.level);
}

export interface WeaponSkinsPanelOptions {
  /** Current player level (read on every render). */
  level: () => number;
  /** Defaults to the localStorage-backed game-wide choice. */
  choice?: WeaponSkinChoice;
  /** First weapon shown (default the rifle). */
  weapon?: string;
  /** Called after a skin is equipped. */
  onChange?: (weaponId: string, skinId: string) => void;
}

/** Mountable picker. */
export class WeaponSkinsPanel {
  private el: HTMLElement | null = null;
  private readonly st: WeaponSkinsState;
  private readonly onClick = (e: Event): void => {
    const t = e.target as Element | null;
    if (!t) return;
    this.st.level = this.opts.level();
    const before = this.st.choice.get(this.st.weapon);
    if (!applyWeaponSkinsClick(t, this.st)) return;
    const after = this.st.choice.get(this.st.weapon);
    if (after !== before) this.opts.onChange?.(this.st.weapon, after);
    this.refresh();
  };

  constructor(private readonly opts: WeaponSkinsPanelOptions) {
    this.st = { choice: opts.choice ?? weaponSkinChoice(), level: opts.level(), weapon: opts.weapon ?? 'rifle' };
  }

  /** Renders into `el` and starts handling clicks there. */
  mount(el: HTMLElement): void {
    this.destroy();
    this.el = el;
    el.addEventListener('click', this.onClick);
    this.refresh();
  }

  /** Re-renders (e.g. after the level changed). */
  refresh(): void {
    if (!this.el) return;
    this.st.level = this.opts.level();
    this.el.innerHTML = renderWeaponSkins(this.st);
  }

  /** Stops handling clicks and clears the element. */
  destroy(): void {
    if (!this.el) return;
    this.el.removeEventListener('click', this.onClick);
    this.el.innerHTML = '';
    this.el = null;
  }
}
