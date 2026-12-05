/**
 * Main menu, pause menu, controls and settings screens. Emits callbacks; it does
 * not touch game state itself.
 */
import { loadSettings, saveSettings, type Settings } from './Settings';

export interface MenuCallbacks {
  onPlay(): void;
  onOnline(): void;
  onTraining(): void;
  onResume(): void;
  onQuitToMenu(): void;
  onSettingsChanged(s: Settings): void;
}

const CONTROLS: [string, string][] = [
  ['W A S D', 'Move'], ['Mouse', 'Look'], ['Left Click', 'Shoot'], ['Right Click', 'Aim down sights'],
  ['Space', 'Jump'], ['Shift', 'Walk (quiet, accurate)'], ['Ctrl / C', 'Crouch'], ['R', 'Reload'],
  ['1 2 3 4', 'Primary / Secondary / Knife / Spike'], ['B', 'Buy menu / change weapon (1v1, training)'], ['F (hold)', 'Plant spike in a site / defuse'],
  ['Z Q E X', 'Abilities'], ['Tab (hold)', 'Scoreboard'], ['Esc', 'Pause / release mouse'],
];

export class MainMenu {
  readonly el: HTMLElement;
  settings: Settings = loadSettings();
  private view: 'main' | 'pause' | 'controls' | 'settings' | 'none' = 'main';
  private back: 'main' | 'pause' = 'main';

  constructor(root: HTMLElement, private cb: MenuCallbacks) {
    this.el = document.createElement('div');
    this.el.className = 'screen';
    this.el.id = 'menu';
    root.appendChild(this.el);
    this.el.addEventListener('click', this.onClick);
    this.el.addEventListener('input', this.onInput);
    this.show('main');
  }

  get visible(): boolean { return this.view !== 'none'; }

  show(view: 'main' | 'pause' | 'controls' | 'settings' | 'none'): void {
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
        <button class="btn" data-act="training">Training (test abilities)</button>
        <button class="btn" data-act="controls">Controls</button>
        <button class="btn" data-act="settings">Settings</button>
        <div class="note"><b>1v1 Online:</b> duel a friend (room code) or a random player on the small "Crucible" arena.<br><b>5v5:</b> you + 4 bots vs 5 bots on "Foundry".<br><b>Training:</b> dummies and unlimited abilities.</div>
      </div>`;
    if (view === 'pause') return `
      <div class="menu">
        <div class="logo" style="font-size:44px">PAUSED</div>
        <div class="tagline">click resume to lock the mouse again</div>
        <button class="btn primary" data-act="resume">Resume</button>
        <button class="btn" data-act="controls">Controls</button>
        <button class="btn" data-act="settings">Settings</button>
        <button class="btn" data-act="quit">Quit to main menu</button>
      </div>`;
    if (view === 'controls') return `
      <div class="menu panel" style="width:min(640px,94vw)">
        <h2>Controls</h2>
        <div class="keys">${CONTROLS.map(([k, a]) => `<div><kbd>${k}</kbd>${a}</div>`).join('')}</div>
        <div class="note">Tip: Ctrl+W closes a browser tab — use <kbd>C</kbd> to crouch while moving forward, or play in fullscreen (F11).</div>
        <button class="btn" data-act="back" style="margin-top:16px">Back</button>
      </div>`;
    const s = this.settings;
    return `
      <div class="menu panel">
        <h2>Settings</h2>
        <label class="setting">Mouse sensitivity<input type="range" min="0.1" max="4" step="0.05" data-key="sensitivity" value="${s.sensitivity}"><span class="val">${s.sensitivity.toFixed(2)}</span></label>
        <label class="setting">Field of view<input type="range" min="70" max="110" step="1" data-key="fov" value="${s.fov}"><span class="val">${s.fov}</span></label>
        <label class="setting">Volume<input type="range" min="0" max="1" step="0.05" data-key="volume" value="${s.volume}"><span class="val">${Math.round(s.volume * 100)}%</span></label>
        <label class="setting">Show FPS<input type="checkbox" data-key="showFps" ${s.showFps ? 'checked' : ''}><span></span></label>
        <label class="setting" title="In fullscreen, Ctrl+W (crouch + forward) cannot close the tab">Fullscreen while playing<input type="checkbox" data-key="fullscreen" ${s.fullscreen ? 'checked' : ''}><span></span></label>
        <button class="btn" data-act="back" style="margin-top:16px">Back</button>
      </div>`;
  }

  private onClick = (e: MouseEvent): void => {
    const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
    if (!act) return;
    if (act === 'play') this.cb.onPlay();
    else if (act === 'online') this.cb.onOnline();
    else if (act === 'training') this.cb.onTraining();
    else if (act === 'resume') this.cb.onResume();
    else if (act === 'quit') this.cb.onQuitToMenu();
    else if (act === 'controls') this.show('controls');
    else if (act === 'settings') this.show('settings');
    else if (act === 'back') this.show(this.back);
  };

  private onInput = (e: Event): void => {
    const input = e.target as HTMLInputElement;
    const key = input.dataset.key as keyof Settings | undefined;
    if (!key) return;
    if (key === 'showFps' || key === 'fullscreen') this.settings[key] = input.checked;
    else (this.settings[key] as number) = Number(input.value);
    const val = input.parentElement?.querySelector('.val');
    if (val) val.textContent = key === 'volume' ? `${Math.round(this.settings.volume * 100)}%` : key === 'sensitivity' ? this.settings.sensitivity.toFixed(2) : String(input.value);
    saveSettings(this.settings);
    this.cb.onSettingsChanged(this.settings);
  };
}
