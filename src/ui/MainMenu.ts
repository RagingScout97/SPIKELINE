/**
 * Main menu, pause menu, controls and settings screens. Emits callbacks; it does
 * not touch game state itself.
 */
import { loadSettings, saveSettings, DEFAULT_SETTINGS, type Settings, type GraphicsQuality } from './Settings';
import { MATCH_MAPS, matchMap } from '../map/maps';
import { REBINDABLE, RESERVED_KEYS, actionLabel, rebind, resolveBindings, type Action, type Bindings } from '../data/controls';

export interface MenuCallbacks {
  onPlay(): void;
  onOnline(): void;
  onTraining(): void;
  onResume(): void;
  onQuitToMenu(): void;
  onSettingsChanged(s: Settings): void;
}

/** Controls screen rows, built from the live bindings so rebinding shows up there too. */
function controlRows(b: Bindings): [string, string][] {
  const k = (a: Action): string => actionLabel(b, a);
  return [
    [`${k('forward')} ${k('left')} ${k('back')} ${k('right')}`, 'Move'], ['Mouse', 'Look'], ['Left Click', 'Shoot'], ['Right Click', 'Aim down sights'],
    [k('jump'), 'Jump'], [k('walk'), 'Walk (quiet, accurate)'], [k('crouch'), 'Crouch'], [k('reload'), 'Reload'],
    [`${k('slotPrimary')} ${k('slotSecondary')} ${k('slotMelee')} ${k('slotSpike')}`, 'Primary / Secondary / Knife / Spike'],
    [k('buy'), 'Buy menu / change weapon (1v1, training)'], [`${k('interact')} (hold)`, 'Plant spike in a site / defuse'],
    [`${k('ability1')} ${k('ability2')} ${k('signature')} ${k('ultimate')}`, 'Abilities'], [`${k('scoreboard')} (hold)`, 'Scoreboard'], ['Esc', 'Pause / release mouse'],
  ];
}

const QUALITY: { id: GraphicsQuality; label: string }[] = [
  { id: 'low', label: 'Low' }, { id: 'medium', label: 'Medium' }, { id: 'high', label: 'High' },
];

type MenuView = 'main' | 'pause' | 'controls' | 'settings' | 'keybinds' | 'none';

export class MainMenu {
  readonly el: HTMLElement;
  settings: Settings = loadSettings();
  private view: MenuView = 'main';
  /** Action waiting for a key press on the key bindings screen. */
  private listening: Action | null = null;
  private back: 'main' | 'pause' = 'main';

  constructor(root: HTMLElement, private cb: MenuCallbacks) {
    this.el = document.createElement('div');
    this.el.className = 'screen';
    this.el.id = 'menu';
    root.appendChild(this.el);
    this.el.addEventListener('click', this.onClick);
    this.el.addEventListener('input', this.onInput);
    this.el.addEventListener('change', this.onInput);
    addEventListener('keydown', this.onKeyCapture, true);
    this.show('main');
  }

  get visible(): boolean { return this.view !== 'none'; }

  /** Live binding table (defaults + the player's overrides). */
  get bindings(): Bindings { return resolveBindings(this.settings.bindings); }

  show(view: MenuView): void {
    this.listening = null;
    if (view === 'main' || view === 'pause') this.back = view;
    this.view = view;
    this.el.classList.toggle('hidden', view === 'none');
    this.el.classList.toggle('overlay', view !== 'main' && this.back === 'pause');
    if (view === 'none') return;
    this.el.innerHTML = this.render(view);
  }

  private render(view: string): string {
    if (view === 'main') return `
      <div class="menu">
        <div class="logo"><span>SPIKE</span><span class="b2">LINE</span></div>
        <div class="tagline">tactical shooter · prototype</div>
        <button class="btn primary" data-act="online">1v1 Online</button>
        <button class="btn" data-act="play">5v5 vs bots</button>
        <div class="map-pick" role="radiogroup" aria-label="5v5 map">${MATCH_MAPS.map(m => `<button class="map-chip ${matchMap(this.settings.map).id === m.id ? 'sel' : ''}" data-map="${m.id}" role="radio" aria-checked="${matchMap(this.settings.map).id === m.id}" title="${m.blurb}">${m.def.name}</button>`).join('')}</div>
        <button class="btn" data-act="training">Training (test abilities)</button>
        <button class="btn" data-act="controls">Controls</button>
        <button class="btn" data-act="settings">Settings</button>
        <div class="note"><b>1v1 Online:</b> duel a friend (room code) or a random player on the small "Crucible" arena.<br><b>5v5:</b> you + 4 bots vs 5 bots on the map picked above (${matchMap(this.settings.map).def.name}: ${matchMap(this.settings.map).blurb.toLowerCase()}).<br><b>Training:</b> dummies and unlimited abilities.</div>
      </div>`;
    if (view === 'pause') return `
      <div class="menu">
        <div class="logo" style="font-size:44px">PAUSED</div>
        <div class="tagline">press resume to jump back in</div>
        <button class="btn primary" data-act="resume">Resume</button>
        <button class="btn" data-act="controls">Controls</button>
        <button class="btn" data-act="settings">Settings</button>
        <button class="btn" data-act="quit">Quit to main menu</button>
      </div>`;
    if (view === 'controls') return `
      <div class="menu panel" style="width:min(640px,94vw)">
        <h2>Controls</h2>
        <div class="keys">${controlRows(this.bindings).map(([k, a]) => `<div><kbd>${k}</kbd>${a}</div>`).join('')}</div>
        <div class="note">Tip: Ctrl+W closes a browser tab — use <kbd>C</kbd> (or rebind crouch) to crouch while moving forward, or play in fullscreen (F11).</div>
        <button class="btn" data-act="back" style="margin-top:16px">Back</button>
      </div>`;
    if (view === 'keybinds') return this.renderKeybinds();
    const s = this.settings;
    return `
      <div class="menu panel">
        <h2>Settings</h2>
        <label class="setting">Mouse sensitivity<input type="range" min="0.1" max="4" step="0.05" data-key="sensitivity" value="${s.sensitivity}"><span class="val">${s.sensitivity.toFixed(2)}</span></label>
        <label class="setting">Field of view<input type="range" min="70" max="110" step="1" data-key="fov" value="${s.fov}"><span class="val">${s.fov}</span></label>
        <label class="setting">Volume<input type="range" min="0" max="1" step="0.05" data-key="volume" value="${s.volume}"><span class="val">${Math.round(s.volume * 100)}%</span></label>
        <label class="setting">Show FPS<input type="checkbox" data-key="showFps" ${s.showFps ? 'checked' : ''}><span></span></label>
        <label class="setting">Graphics quality<select data-key="graphics">${QUALITY.map(q => `<option value="${q.id}" ${s.graphics === q.id ? 'selected' : ''}>${q.label}</option>`).join('')}</select><span class="val"></span></label>
        <label class="setting" title="In fullscreen, Ctrl+W (crouch + forward) cannot close the tab">Fullscreen while playing<input type="checkbox" data-key="fullscreen" ${s.fullscreen ? 'checked' : ''}><span></span></label>
        <button class="btn" data-act="keybinds" style="margin-top:8px">Key bindings</button>
        <button class="btn" data-act="back" style="margin-top:8px">Back</button>
      </div>`;
  }

  private renderKeybinds(): string {
    const b = this.bindings;
    return `
      <div class="menu panel keybinds" style="width:min(560px,94vw)">
        <h2>Key bindings</h2>
        <div class="note">Click an action, then press the new key. Esc cancels. A key already in use swaps with the other action.</div>
        <div class="bind-list">${REBINDABLE.map(({ action, label }) => `
          <div class="bind-row"><span>${label}</span><button class="bind ${this.listening === action ? 'listening' : ''}" data-bind="${action}">${this.listening === action ? 'Press a key…' : actionLabel(b, action)}</button></div>`).join('')}
        </div>
        <button class="btn" data-act="resetKeys" style="margin-top:12px">Reset to defaults</button>
        <button class="btn" data-act="settings" style="margin-top:8px">Back</button>
      </div>`;
  }

  /** Saves and re-renders the key bindings screen after a change. */
  private commitBindings(): void {
    saveSettings(this.settings);
    this.cb.onSettingsChanged(this.settings);
    const scroll = this.el.querySelector('.bind-list')?.scrollTop ?? 0;
    this.el.innerHTML = this.renderKeybinds();
    const list = this.el.querySelector('.bind-list');
    if (list) list.scrollTop = scroll;
  }

  /** While waiting for a binding, the next key press is captured (before the game sees it). */
  private onKeyCapture = (e: KeyboardEvent): void => {
    if (this.view !== 'keybinds' || !this.listening) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const action = this.listening;
    this.listening = null;
    if (e.code !== 'Escape' && !RESERVED_KEYS.has(e.code)) this.settings.bindings = rebind(this.settings.bindings, action, e.code);
    this.commitBindings();
  };

  private onClick = (e: MouseEvent): void => {
    const bind = (e.target as HTMLElement).closest<HTMLElement>('[data-bind]')?.dataset.bind as Action | undefined;
    if (bind) {
      this.listening = this.listening === bind ? null : bind;
      this.commitBindings();
      return;
    }
    const mapId = (e.target as HTMLElement).closest<HTMLElement>('[data-map]')?.dataset.map;
    if (mapId) {
      this.settings.map = matchMap(mapId).id;
      saveSettings(this.settings);
      this.cb.onSettingsChanged(this.settings);
      if (this.view === 'main') this.el.innerHTML = this.render('main');
      return;
    }
    const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
    if (!act) return;
    if (act === 'play') this.cb.onPlay();
    else if (act === 'online') this.cb.onOnline();
    else if (act === 'training') this.cb.onTraining();
    else if (act === 'resume') this.cb.onResume();
    else if (act === 'quit') this.cb.onQuitToMenu();
    else if (act === 'controls') this.show('controls');
    else if (act === 'settings') this.show('settings');
    else if (act === 'keybinds') this.show('keybinds');
    else if (act === 'resetKeys') { this.settings.bindings = { ...DEFAULT_SETTINGS.bindings }; this.listening = null; this.commitBindings(); }
    else if (act === 'back') this.show(this.back);
  };

  private onInput = (e: Event): void => {
    const input = e.target as HTMLInputElement;
    const key = input.dataset.key as keyof Settings | undefined;
    if (!key || key === 'bindings') return;
    if (key === 'graphics') {
      if (this.settings.graphics === input.value) return;
      this.settings.graphics = input.value as GraphicsQuality;
    } else if (key === 'showFps' || key === 'fullscreen') this.settings[key] = input.checked;
    else (this.settings[key] as number) = Number(input.value);
    const val = input.parentElement?.querySelector('.val');
    if (val && key !== 'graphics') val.textContent = key === 'volume' ? `${Math.round(this.settings.volume * 100)}%` : key === 'sensitivity' ? this.settings.sensitivity.toFixed(2) : String(input.value);
    saveSettings(this.settings);
    this.cb.onSettingsChanged(this.settings);
  };
}
