/**
 * Main menu, play flow, pause menu, controls and settings screens.
 *
 * Play flow: PLAY → mode → map → play type (vs bots / quick match) · CUSTOM GAME → mode → map → room settings (bots on/off) · JOIN WITH CODE → code (any mode) ·
 * [room code] → [team, offline team modes] → agent select →
 * MatchConfig → cb.onStartMatch(config). Online team/FFA modes open the
 * LobbyView shell (src/ui/LobbyView.ts) that the networking layer drives;
 * 1v1 online goes through the existing OnlineLobby flow in Game.
 *
 * Keyboard: arrows move between items, Enter picks, Esc goes back. Mouse and
 * touch: everything is a large button. The menu never touches game state itself.
 */
import './menu.css';
import { loadSettings, saveSettings, applyCrosshair, DEFAULT_SETTINGS, type Settings, type GraphicsQuality } from './Settings';
import { matchMap } from '../map/maps';
import { REBINDABLE, RESERVED_KEYS, actionLabel, rebind, resolveBindings, type Action, type Bindings, type WheelMode } from '../data/controls';
import { MODE_INFO, type GameMode, type MatchConfig, type TeamChoice } from '../core/matchConfig';
import { AgentSelect } from './AgentSelect';
import { LobbyScreen } from './LobbyView';
import { mapsForMode, type MapChoice } from './menuMaps';
import { normaliseCode } from '../net/PeerMatchmaker';
import { AGENTS } from '../data/agents';
import { params } from '../hook';
import { BOT_DIFFICULTIES, setBotDifficulty, type BotDifficulty } from '../data/bots';
import { AccountPanel } from './AccountPanel';
import { mapArt } from './mapArt';
import type { AccountClient } from '../net/account';

export interface MenuCallbacks {
  /** Start (or, online, set up) a match. Return false when the mode is not available yet. */
  onStartMatch(config: MatchConfig): boolean | void;
  onResume(): void;
  onQuitToMenu(): void;
  onSettingsChanged(s: Settings): void;
  /** Open the map editor. */
  onOpenEditor?(): void;
  /** Start the Skyrun parkour course. */
  onParkour?(): void;
}

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
/** Quick match: seconds to look for players before bots fill the rest. */
const QUICK_SEARCH_SECONDS = 30;

/** Modes on the PLAY screen, in order (training has its own main-menu entry). */
const PLAY_MODES: readonly GameMode[] = ['spike', 'tdm', 'ffa', 'duel'];

/** Menu copy for each mode. */
const MODE_COPY: Record<GameMode, { desc: string; tags: string; accent: string; icon: string }> = {
  spike: { desc: 'Attack or defend two bomb sites. Buy phase, economy, agent abilities. First to 7 rounds.', tags: 'Rounds · Economy · Abilities', accent: '#ff6a3d',
    icon: '<path d="M24 4 40 24 24 44 8 24Z" fill="none" stroke="currentColor" stroke-width="3"/><path d="M24 14 32 24 24 34 16 24Z" fill="currentColor"/>' },
  tdm: { desc: 'Two teams, instant respawns. The first team to the kill target wins.', tags: 'Teams · Respawns', accent: '#3dc8ff',
    icon: '<path d="M6 12 18 24 6 36" fill="none" stroke="currentColor" stroke-width="4"/><path d="M42 12 30 24 42 36" fill="none" stroke="currentColor" stroke-width="4"/>' },
  ffa: { desc: 'Everyone for themselves on a small map. Most kills when time runs out wins.', tags: 'Solo · Respawns', accent: '#ffd166',
    icon: '<circle cx="24" cy="24" r="14" fill="none" stroke="currentColor" stroke-width="3"/><path d="M24 2v12M24 34v12M2 24h12M34 24h12" stroke="currentColor" stroke-width="3"/><circle cx="24" cy="24" r="3" fill="currentColor"/>' },
  duel: { desc: 'One on one. One life per round, first to 5. Abilities refill every round.', tags: 'One life · Best of 9', accent: '#5dff9d',
    icon: '<path d="M8 40 36 12M12 8l28 32" stroke="currentColor" stroke-width="4"/><path d="M30 8h10v10M18 8H8v10" fill="none" stroke="currentColor" stroke-width="3"/>' },
  training: { desc: 'Dummies, sentries and unlimited abilities.', tags: 'Solo', accent: '#c8a2ff', icon: '' },
};

type PlayType = 'bots' | 'quick';
const PLAY_TYPES: readonly { id: PlayType; label: string; desc: string; online: boolean }[] = [
  { id: 'bots', label: 'Play vs Bots', desc: 'Start right away against AI opponents.', online: false },
  { id: 'quick', label: 'Quick Match', desc: 'Search for online players; bots fill the empty slots.', online: true },
];

/** Controls screen rows, built from the live bindings so rebinding shows up there too. */
function controlRows(b: Bindings): [string, string][] {
  const k = (a: Action): string => actionLabel(b, a);
  return [
    [`${k('forward')} ${k('left')} ${k('back')} ${k('right')}`, 'Move'], ['Mouse', 'Look'], ['Left Click', 'Shoot'], ['Right Click', 'Aim down sights'],
    [k('jump'), 'Jump'], [k('walk'), 'Walk (quiet, accurate)'], [k('crouch'), 'Crouch'], [k('reload'), 'Reload'],
    [`${k('slotPrimary')} ${k('slotSecondary')} ${k('slotMelee')} ${k('slotSpike')}`, 'Primary / Secondary / Knife / Spike'],
    ['Wheel', 'Next / previous weapon (see Settings)'],
    [k('buy'), 'Buy menu / change weapon (1v1, training)'], [`${k('interact')} (hold)`, 'Plant spike in a site / defuse'],
    [`${k('ability1')} ${k('ability2')} ${k('signature')} ${k('ultimate')}`, 'Abilities'], [`${k('scoreboard')} (hold)`, 'Scoreboard'], ['Esc', 'Pause / release mouse'],
  ];
}

const QUALITY: { id: GraphicsQuality; label: string }[] = [
  { id: 'low', label: 'Low' }, { id: 'medium', label: 'Medium' }, { id: 'high', label: 'High' },
];
const DIFFICULTY: { id: BotDifficulty; label: string }[] = [
  { id: 'easy', label: 'Easy' }, { id: 'normal', label: 'Normal' }, { id: 'hard', label: 'Hard' },
];
const WHEEL: { id: WheelMode; label: string }[] = [
  { id: 'normal', label: 'Down = next' }, { id: 'inverted', label: 'Down = previous' }, { id: 'off', label: 'Off' },
];

export type MenuView = 'main' | 'pause' | 'controls' | 'settings' | 'keybinds' | 'modes' | 'maps' | 'playtype' | 'hostsetup' | 'join' | 'team' | 'account' | 'none';

/** Where Back / Esc goes from each play-flow screen. */
const PARENT: Partial<Record<MenuView, MenuView>> = { modes: 'main', maps: 'modes', playtype: 'maps', hostsetup: 'maps', join: 'main', keybinds: 'settings', account: 'main' };

/** The choices made so far on the play flow. */
interface Draft { mode: GameMode; mapId: string; play: PlayType | 'host' | 'join'; team: TeamChoice; code: string; bots: boolean }

export class MainMenu {
  readonly el: HTMLElement;
  /** Agent select (shared with Game). */
  readonly agentSelect: AgentSelect;
  /** Online room / searching shells; the networking layer drives them. */
  readonly lobbyView: LobbyScreen;
  settings: Settings = loadSettings();
  private view: MenuView = 'main';
  /** Action waiting for a key press on the key bindings screen. */
  private listening: Action | null = null;
  private back: 'main' | 'pause' = 'main';
  private draft: Draft = { mode: 'spike', mapId: '', play: 'bots', team: 'auto', code: '', bots: false };
  private agentId = AGENTS[0].id;
  private error = '';
  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  private accountPanel: AccountPanel;

  constructor(root: HTMLElement, private cb: MenuCallbacks, private readonly account: AccountClient) {
    this.accountPanel = new AccountPanel(account, () => { if (this.view === 'account') this.show('account', false); });
    // Name changes (log in / out) update the main screen's "playing as" line.
    account.onChange(() => { if (this.view === 'main') this.show('main'); });
    // `?botskill=easy|normal|hard` overrides the saved difficulty (tests, quick checks).
    const skill = params.get('botskill') as BotDifficulty | null;
    setBotDifficulty(skill && BOT_DIFFICULTIES.includes(skill) ? skill : this.settings.botDifficulty);
    this.el = document.createElement('div');
    this.el.className = 'screen mm-screen';
    this.el.id = 'menu';
    root.appendChild(this.el);
    this.agentSelect = new AgentSelect(root, (id) => { this.agentId = id; this.finish(); }, () => this.reveal());
    this.lobbyView = new LobbyScreen(root, () => this.show(this.draft.play === 'host' ? 'hostsetup' : this.draft.play === 'join' ? 'join' : 'playtype'), () => this.playerName);
    this.el.addEventListener('click', this.onClick);
    this.el.addEventListener('input', this.onInput);
    this.el.addEventListener('submit', (e) => {
      e.preventDefault();
      if (this.view === 'account') this.accountPanel.submit(e.target as HTMLFormElement);
    });
    this.el.addEventListener('change', this.onInput);
    applyCrosshair(this.settings);
    addEventListener('keydown', this.onKeyCapture, true);
    addEventListener('keydown', this.onNavKey);
    // An invite link (?join=CODE) opens the 1v1 join screen with the code filled in.
    const join = params.get('join');
    if (join) {
      this.draft = { mode: 'spike', mapId: '', play: 'join', team: 'auto', code: join.toUpperCase().slice(0, 5), bots: false };
      this.show('join');
    } else this.show('main');
  }

  get visible(): boolean { return this.view !== 'none'; }

  /** Current screen (for tests / Game). */
  get current(): MenuView { return this.view; }

  /** Live binding table (defaults + the player's overrides). */
  get bindings(): Bindings { return resolveBindings(this.settings.bindings); }

  /** Online name: the username, or '' for a guest (the room numbers guests). */
  get playerName(): string { return this.account.displayName; }

  /** Opens a screen. `fresh` = false re-renders the same screen without resetting it (keeps focus order). */
  show(view: MenuView, fresh = true): void {
    if (view === 'account' && fresh) this.accountPanel.opened();
    this.listening = null;
    if (view === 'main' || view === 'pause') this.back = view;
    if (view === 'main' || view === 'none' || view === 'pause') {
      if (this.lobbyView.isOpen) this.lobbyView.close();
      if (view !== 'none' && this.agentSelect.isOpen) this.agentSelect.show(false);
    }
    if (view !== 'join') this.error = '';
    this.view = view;
    this.el.classList.toggle('hidden', view === 'none');
    this.el.classList.toggle('overlay', view !== 'main' && this.back === 'pause');
    this.el.dataset.view = view;
    if (view === 'none') return;
    this.el.innerHTML = this.render(view) + '<div class="mm-toast" role="status"></div>';
    this.focusFirst();
  }

  /** Shows a short message at the bottom of the menu. */
  toast(text: string): void {
    const t = this.el.querySelector<HTMLElement>('.mm-toast');
    if (!t) return;
    t.textContent = text;
    t.classList.add('show');
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => t.classList.remove('show'), 3500);
  }

  // ---------------------------------------------------------------- rendering
  private render(view: MenuView): string {
    switch (view) {
      case 'main': return this.renderMain();
      case 'pause': return this.renderPause();
      case 'controls': return this.renderControls();
      case 'keybinds': return this.renderKeybinds();
      case 'settings': return this.renderSettings();
      case 'modes': return this.renderModes();
      case 'maps': return this.renderMaps();
      case 'playtype': return this.renderPlayType();
      case 'join': return this.renderJoin();
      case 'hostsetup': return this.renderHostSetup();
      case 'team': return this.renderTeam();
      case 'account': return `${this.head(['Profile'])}<div class="mm-body narrow acc">${this.accountPanel.render()}</div>`;
      default: return '';
    }
  }

  private item(act: string, n: string, label: string, desc: string, primary = false): string {
    return `<button class="mm-item${primary ? ' primary' : ''}" data-act="${act}" data-nav>
      <span class="mm-n">${n}</span><span class="mm-l">${label}</span><span class="mm-d">${desc}</span></button>`;
  }

  /** While testing a map from the editor, Quit returns to the editor. */
  quitToEditor = false;

  private renderMain(): string {
    const map = matchMap(this.settings.map);
    return `
      <div class="mm-side">
        <div class="mm-brand"><div class="logo"><span>SPIKE</span><span class="b2">LINE</span></div><div class="mm-tag">Tactical shooter</div></div>
        <nav class="mm-nav" aria-label="Main menu">
          ${this.item('play', '01', 'Play', 'Quick match or vs bots · Spike · Deathmatch · FFA · 1v1', true)}
          ${this.item('host', '02', 'Custom Game', 'Host a private room for friends · no bots, any teams')}
          ${this.item('joincode', '03', 'Join with code', 'Got a room code from a friend? Jump straight in')}
          ${this.item('training', '04', 'Training', 'Targets, sentries, unlimited abilities')}
          ${this.item('parkour', '05', 'Skyrun Parkour', 'Timed rooftop course · mantle, grapple, launch pads')}
          ${this.item('editor', '06', 'Map Editor', 'Build your own map, test it, play it vs bots')}
          ${this.item('settings', '07', 'Settings', 'Mouse, video, audio, key bindings')}
          ${this.item('controls', '08', 'Controls', 'Every key at a glance')}
          ${!this.account.available ? '' : this.account.signedIn ? this.item('account', '09', 'Profile', `${esc(this.account.displayName)} · stats, username, published maps`) : this.item('account', '09', 'Log in / Register', 'Keep your stats, pick a username, publish maps')}
        </nav>
        <div class="mm-foot"><span class="mm-kbd">↑↓</span> select <span class="mm-kbd">Enter</span> open <span class="mm-kbd">Esc</span> back</div>
      </div>
      <div class="mm-showcase" aria-hidden="true"><div class="mm-cap">Now showing</div><div class="mm-mapname">${esc(map.def.name)}</div><div class="mm-mapblurb">${esc(map.blurb)}</div></div>`;
  }

  /** "Playing as …" line on the play screens (replaces the old free-text callsign). */
  private identityLine(): string {
    if (!this.account.available) return '<div class="mm-sub acc-id">Playing as a guest (Guest 1, Guest 2… in rooms).</div>';
    return this.account.signedIn
      ? `<div class="mm-sub acc-id">Playing as <b>${esc(this.account.displayName)}</b></div>`
      : `<div class="mm-sub acc-id">Playing as a guest (Guest 1, Guest 2… in rooms). <button class="acc-link" data-act="account">Log in</button> to use your name and keep stats.</div>`;
  }

  private renderPause(): string {
    return `
      <div class="mm-side pause">
        <div class="mm-brand"><div class="logo mm-paused">PAUSED</div><div class="mm-tag">Press resume to jump back in</div></div>
        <nav class="mm-nav" aria-label="Pause menu">
          ${this.item('resume', '01', 'Resume', 'Back to the match', true)}
          ${this.item('settings', '02', 'Settings', 'Mouse, video, audio, key bindings')}
          ${this.item('controls', '03', 'Controls', 'Every key at a glance')}
          ${this.quitToEditor ? this.item('quit', '04', 'Back to editor', 'Stop testing and keep editing') : this.item('quit', '04', 'Quit to menu', 'Leave this match')}
        </nav>
      </div>`;
  }

  /** Header with Back and the breadcrumb trail. */
  private head(crumbs: string[], backAct = 'back'): string {
    return `
      <div class="mm-head">
        <button class="mm-back" data-act="${backAct}" aria-label="Back">‹ <span>Back</span></button>
        <div class="mm-crumbs">${crumbs.map((c, i) => i === crumbs.length - 1 ? `<b>${esc(c)}</b>` : `<span>${esc(c)}</span>`).join('')}</div>
        <div class="mm-hint"><span class="mm-kbd">Esc</span> back</div>
      </div>`;
  }

  private renderModes(): string {
    return `${this.head([this.flowName, 'Mode'])}
      <div class="mm-body">
        <h1 class="mm-title">Choose a mode</h1>
        <div class="mm-cards modes">${PLAY_MODES.map((m, i) => {
          const info = MODE_INFO[m], c = MODE_COPY[m];
          const count = info.teams ? `${info.maxPlayers / 2}v${info.maxPlayers / 2}` : m === 'duel' ? '1v1' : `${info.maxPlayers} players`;
          return `
          <button class="mm-card mode ${this.draft.mode === m ? 'sel' : ''}" data-mode="${m}" data-nav style="--accent:${c.accent}">
            <span class="mc-num">0${i + 1}</span>
            <svg class="mc-icon" viewBox="0 0 48 48" aria-hidden="true">${c.icon}</svg>
            <span class="mc-name">${esc(info.label)}</span>
            <span class="mc-desc">${esc(c.desc)}</span>
            <span class="mc-foot"><span class="mc-pill">${count}</span><span class="mc-players">${info.maxPlayers} players · ${info.teams ? 'teams' : 'solo'}</span></span>
            <span class="mc-tags">${esc(c.tags)}</span>
          </button>`;
        }).join('')}</div>
      </div>`;
  }

  private renderMaps(): string {
    const mode = this.draft.mode, maps = mapsForMode(mode);
    const sel = this.selectedMap();
    return `${this.head([this.flowName, MODE_INFO[mode].label, 'Map'])}
      <div class="mm-body">
        <h1 class="mm-title">Choose a map</h1>
        <div class="mm-sub">${MODE_INFO[mode].smallMaps ? 'Small maps for fast fights.' : 'Full 5v5 maps with two spike sites.'}</div>
        <div class="mm-cards maps" role="radiogroup" aria-label="Map">${maps.map(m => `
          <button class="mm-card map ${m.id === sel.id ? 'sel' : ''}" data-map="${esc(m.id)}" data-nav role="radio" aria-checked="${m.id === sel.id}" style="--sky:${esc(m.sky)};--fog:${esc(m.fog)}">
            ${mapArt(m.id) ? `<span class="map-art photo" aria-hidden="true" style="background-image:url('${mapArt(m.id)}')"></span>` : '<span class="map-art" aria-hidden="true"><i></i><i></i><i></i></span>'}
            <span class="map-name">${esc(m.name)}</span>
            <span class="mc-desc">${esc(m.blurb)}</span>
          </button>`).join('')}</div>
        <div class="mm-actions"><button class="mm-cta" data-act="next" data-nav>Continue with ${esc(sel.name)} ›</button></div>
      </div>`;
  }

  /** Breadcrumb root: matchmaking (Play) or a private room (Custom Game). */
  private get flowName(): string { return this.draft.play === 'host' ? 'Custom Game' : 'Play'; }

  /** Custom Game: room settings before agent select. Bots default to off (friends only). */
  private renderHostSetup(): string {
    const mode = this.draft.mode, info = MODE_INFO[mode], b = this.draft.bots;
    const opt = (on: boolean, name: string, desc: string) => `
          <button class="mm-card play ${b === on ? 'sel' : ''}" data-bots="${on ? 'on' : 'off'}" data-nav aria-pressed="${b === on}">
            <span class="mc-badge">${b === on ? 'Selected' : 'Option'}</span>
            <span class="mc-name">${name}</span>
            <span class="mc-desc">${desc}</span>
          </button>`;
    return `${this.head(['Custom Game', info.label, this.selectedMap().name, 'Room'])}
      <div class="mm-body">
        <h1 class="mm-title">Room settings</h1>
        <div class="mm-sub">You get a code to share. Friends use Join with code on the main menu${info.teams ? ' and pick their team in the room' : ''}.</div>
        ${this.identityLine()}
        ${info.maxPlayers > 2 ? `<div class="mm-cards plays">${opt(false, 'Friends only', info.teams ? 'No bots. Teams play exactly as picked: 1v1, 2v1, 3v2, 5v1…' : 'No bots. Just the players in the room.')}${opt(true, 'Fill with bots', 'Empty slots are filled with bots when the match starts.')}</div>` : ''}
        <div class="mm-actions"><button class="mm-cta" data-act="host-go" data-nav>Create room ›</button></div>
      </div>`;
  }

  private renderPlayType(): string {
    const mode = this.draft.mode, custom = this.selectedMap().id.startsWith('custom-');
    return `${this.head(['Play', MODE_INFO[mode].label, this.selectedMap().name, 'Play'])}
      <div class="mm-body">
        <h1 class="mm-title">How do you want to play?</h1>
        ${this.identityLine()}
        ${custom ? '<div class="mm-sub">Custom maps live in this browser only, so they are offline-only.</div>' : ''}
        <div class="mm-cards plays">${PLAY_TYPES.filter(p => (p.online || mode !== 'duel') && !(custom && p.online)).map(p => `
          <button class="mm-card play ${p.online ? 'online' : 'offline'}" data-play="${p.id}" data-nav>
            <span class="mc-badge">${p.online ? 'Online' : 'Offline'}</span>
            <span class="mc-name">${p.label}</span>
            <span class="mc-desc">${p.desc}</span>
          </button>`).join('')}</div>
      </div>`;
  }

  private renderJoin(): string {
    return `${this.head(['Join with code'])}
      <div class="mm-body narrow">
        <h1 class="mm-title">Join a room</h1>
        <div class="mm-sub">Type the room code your friend sees on their screen. You join whatever mode and map they are hosting.</div>
        <div class="mm-join">
          <input id="mm-code" maxlength="5" placeholder="CODE" value="${esc(this.draft.code)}" autocomplete="off" spellcheck="false" aria-label="Room code">
          <button class="mm-cta" data-act="join-go" data-nav>Join ›</button>
        </div>
        ${this.error ? `<div class="mm-error">${esc(this.error)}</div>` : ''}
        ${this.identityLine()}
      </div>`;
  }

  private renderTeam(): string {
    const t = this.draft.team;
    const card = (id: TeamChoice, name: string, desc: string) => `
      <button class="mm-card team ${id} ${t === id ? 'sel' : ''}" data-team="${id}" data-nav>
        <span class="team-mark" aria-hidden="true"></span>
        <span class="mc-name">${name}</span><span class="mc-desc">${desc}</span>
      </button>`;
    return `${this.head(['Play', MODE_INFO[this.draft.mode].label, this.selectedMap().name, 'Team'])}
      <div class="mm-body">
        <h1 class="mm-title">Pick a side</h1>
        <div class="mm-cards teams">
          ${card('attackers', 'Attackers', this.draft.mode === 'spike' ? 'Carry the spike, plant it on A or B.' : 'Orange team.')}
          ${card('defenders', 'Defenders', this.draft.mode === 'spike' ? 'Hold the sites, defuse the spike.' : 'Blue team.')}
          ${card('auto', 'Auto', 'Put me where I am needed.')}
        </div>
      </div>`;
  }

  private renderControls(): string {
    return `
      <div class="mm-panel" style="width:min(680px,94vw)">
        <h2>Controls</h2>
        <div class="keys">${controlRows(this.bindings).map(([k, a]) => `<div><kbd>${k}</kbd>${a}</div>`).join('')}</div>
        <div class="note">Tip: Ctrl+W closes a browser tab — use <kbd>C</kbd> (or rebind crouch) to crouch while moving forward, or play in fullscreen (F11).</div>
        <div class="mm-row-btns"><button class="mm-cta ghost" data-act="keybinds" data-nav>Key bindings</button><button class="mm-cta" data-act="back" data-nav>Back</button></div>
      </div>`;
  }

  private renderSettings(): string {
    const s = this.settings;
    return `
      <div class="mm-panel">
        <h2>Settings</h2>
        <label class="setting">Mouse sensitivity<input type="range" min="0.1" max="4" step="0.05" data-key="sensitivity" value="${s.sensitivity}"><span class="val">${s.sensitivity.toFixed(2)}</span></label>
        <label class="setting">Field of view<input type="range" min="70" max="110" step="1" data-key="fov" value="${s.fov}"><span class="val">${s.fov}</span></label>
        <label class="setting">Volume<input type="range" min="0" max="1" step="0.05" data-key="volume" value="${s.volume}"><span class="val">${Math.round(s.volume * 100)}%</span></label>
        ${pct('Effects volume', 'sfxVolume', s.sfxVolume)}
        ${pct('Footsteps volume', 'stepVolume', s.stepVolume)}
        ${pct('Interface volume', 'uiVolume', s.uiVolume)}
        <label class="setting">Scroll wheel weapon switch<select data-key="wheel">${WHEEL.map(w => `<option value="${w.id}" ${s.wheel === w.id ? 'selected' : ''}>${w.label}</option>`).join('')}</select><span class="val"></span></label>
        <label class="setting">Bot difficulty<select data-key="botDifficulty">${DIFFICULTY.map(d => `<option value="${d.id}" ${s.botDifficulty === d.id ? 'selected' : ''}>${d.label}</option>`).join('')}</select><span class="val"></span></label>
        <label class="setting">Graphics quality<select data-key="graphics">${QUALITY.map(q => `<option value="${q.id}" ${s.graphics === q.id ? 'selected' : ''}>${q.label}</option>`).join('')}</select><span class="val"></span></label>
        <label class="setting">Show FPS<input type="checkbox" data-key="showFps" ${s.showFps ? 'checked' : ''}><span></span></label>
        <label class="setting">Damage numbers<input type="checkbox" data-key="damageNumbers" ${s.damageNumbers ? 'checked' : ''}><span></span></label>
        <h3 class="mm-subhead">Crosshair</h3>
        <div class="xhair-row"><div class="xhair-box" aria-hidden="true"><div class="xhair"><div class="ch dot"></div><div class="ch h l"></div><div class="ch h r"></div><div class="ch v t"></div><div class="ch v b"></div></div></div>
        <div class="xhair-opts">
        <label class="setting">Colour<input type="color" data-key="chColor" value="${s.chColor}"><span class="val"></span></label>
        <label class="setting">Line length<input type="range" min="0" max="20" step="1" data-key="chLen" value="${s.chLen}"><span class="val">${s.chLen}</span></label>
        <label class="setting">Thickness<input type="range" min="1" max="6" step="1" data-key="chThick" value="${s.chThick}"><span class="val">${s.chThick}</span></label>
        <label class="setting">Gap<input type="range" min="0" max="20" step="1" data-key="chGap" value="${s.chGap}"><span class="val">${s.chGap}</span></label>
        <label class="setting">Centre dot<input type="checkbox" data-key="chDot" ${s.chDot ? 'checked' : ''}><span></span></label>
        <label class="setting">Outline<input type="checkbox" data-key="chOutline" ${s.chOutline ? 'checked' : ''}><span></span></label>
        </div></div>
        <label class="setting" title="In fullscreen, Ctrl+W (crouch + forward) cannot close the tab">Fullscreen while playing<input type="checkbox" data-key="fullscreen" ${s.fullscreen ? 'checked' : ''}><span></span></label>
        <div class="mm-row-btns"><button class="mm-cta ghost" data-act="resetCrosshair" data-nav>Reset crosshair</button><button class="mm-cta ghost" data-act="keybinds" data-nav>Key bindings</button><button class="mm-cta" data-act="back" data-nav>Back</button></div>
      </div>`;
  }

  private renderKeybinds(): string {
    const b = this.bindings;
    return `
      <div class="mm-panel keybinds" style="width:min(580px,94vw)">
        <h2>Key bindings</h2>
        <div class="note">Click an action, then press the new key. Esc cancels. A key already in use swaps with the other action.</div>
        <div class="bind-list">${REBINDABLE.map(({ action, label }) => `
          <div class="bind-row"><span>${label}</span><button class="bind ${this.listening === action ? 'listening' : ''}" data-bind="${action}">${this.listening === action ? 'Press a key…' : actionLabel(b, action)}</button></div>`).join('')}
        </div>
        <div class="mm-row-btns"><button class="mm-cta ghost" data-act="resetKeys" data-nav>Reset to defaults</button><button class="mm-cta" data-act="settings" data-nav>Back</button></div>
      </div>`;
  }

  // ---------------------------------------------------------------- play flow
  /** Persisted map choice for a mode, validated against the maps it allows. */
  private mapFor(mode: GameMode): string {
    const maps = mapsForMode(mode);
    const want = MODE_INFO[mode].smallMaps ? this.settings.smallMap : this.settings.map;
    return (maps.find(m => m.id === want) ?? maps[0]).id;
  }

  /** Display name of a map id for a mode (lobby header). */
  mapName(mode: GameMode, id: string): string {
    const maps = mapsForMode(mode);
    return (maps.find(m => m.id === id) ?? maps[0]).name;
  }

  private selectedMap(): MapChoice {
    const maps = mapsForMode(this.draft.mode);
    return maps.find(m => m.id === this.draft.mapId) ?? maps[0];
  }

  private pickMode(mode: GameMode): void {
    this.draft = { ...this.draft, mode, mapId: this.mapFor(mode) };
    this.show('maps');
  }

  private pickMap(id: string): void {
    this.draft.mapId = id;
    if (MODE_INFO[this.draft.mode].smallMaps) this.settings.smallMap = id;
    else this.settings.map = matchMap(id).id; // the menu backdrop follows the 5v5 pick
    saveSettings(this.settings);
    this.cb.onSettingsChanged(this.settings);
    const scroll = this.el.querySelector('.mm-cards')?.scrollLeft ?? 0;
    this.show('maps');
    const cards = this.el.querySelector('.mm-cards');
    if (cards) cards.scrollLeft = scroll;
    this.el.querySelector<HTMLElement>(`[data-map="${CSS.escape(id)}"]`)?.focus();
  }

  private pickPlay(play: PlayType): void {
    this.draft.play = play;
    this.afterPlay();
  }

  /** After play type (and code): team screen for offline / quick team modes, then agents. */
  private afterPlay(): void {
    const teams = MODE_INFO[this.draft.mode].teams && (this.draft.play === 'bots' || this.draft.play === 'quick');
    if (teams) this.show('team'); else this.pickAgent();
  }

  private submitJoin(): void {
    const code = normaliseCode(this.draft.code);
    if (!code) {
      this.error = 'Enter the 5-character room code your friend sent you.';
      this.show('join');
      this.el.querySelector<HTMLInputElement>('#mm-code')?.focus();
      return;
    }
    this.draft.code = code;
    this.afterPlay();
  }

  /** Opens agent select over the menu (the menu keeps its place for Back). */
  private pickAgent(): void {
    this.el.classList.add('hidden');
    this.agentSelect.show(true);
  }

  /** Agent select Back: the menu screen we came from. */
  private reveal(): void {
    this.show(this.view === 'none' ? 'main' : this.view);
  }

  /** Builds the MatchConfig from the draft and hands it to the game. */
  private finish(): void {
    const d = this.draft, info = MODE_INFO[d.mode];
    const config: MatchConfig = { mode: d.mode, mapId: d.mapId || this.mapFor(d.mode), agentId: this.agentId };
    if (d.mode !== 'training' && d.play !== 'bots') {
      config.online = { role: d.play, team: d.team };
      if (d.play === 'join') { config.online.code = d.code; config.online.anyMode = true; }
      if (d.play === 'host') config.online.bots = d.bots;
      if (d.play === 'quick') config.online.searchSeconds = QUICK_SEARCH_SECONDS;
    } else if (info.teams) config.team = d.team;

    // Online: Game opens the lobby screens (this.lobbyView) and drives them from the network session.
    if (config.online) this.el.classList.add('hidden');
    if (this.cb.onStartMatch(config) === false) {
      this.reveal();
      this.toast(`${info.label} is not available yet.`);
    }
  }

  /** Training from the main menu: agent select, then the range. */
  private startTraining(): void {
    this.draft = { ...this.draft, mode: 'training', mapId: 'arena', play: 'bots' };
    this.pickAgent();
  }

  // ---------------------------------------------------------------- input
  private focusFirst(): void {
    if (!document.hasFocus()) return;
    const el = this.el.querySelector<HTMLElement>('[data-nav].sel') ?? this.el.querySelector<HTMLElement>('[data-nav]');
    el?.focus({ preventScroll: true });
  }

  /** Saves and re-renders the key bindings screen after a change. */
  private commitBindings(): void {
    saveSettings(this.settings);
    this.cb.onSettingsChanged(this.settings);
    const scroll = this.el.querySelector('.bind-list')?.scrollTop ?? 0;
    this.el.innerHTML = this.renderKeybinds() + '<div class="mm-toast" role="status"></div>';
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

  /** Arrow keys move focus, Esc goes back (menu, agent select and lobby screens). */
  private onNavKey = (e: KeyboardEvent): void => {
    if (e.code === 'Escape') {
      if (this.agentSelect.isOpen) { this.agentSelect.show(false); this.reveal(); return; }
      if (this.lobbyView.isOpen) { this.lobbyView.leave(); return; }
      if (this.view === 'none' || this.view === 'main' || this.view === 'pause') return;
      this.goBack();
      return;
    }
    if (this.view === 'none' || this.el.classList.contains('hidden')) return;
    const target = e.target as HTMLElement;
    if (target.tagName === 'INPUT' && (target as HTMLInputElement).type !== 'range' && target.getAttribute('type') !== 'checkbox') {
      if (e.code === 'Enter' || e.code === 'NumpadEnter') {
        if (target.id.startsWith('acc-')) return; // the form submits itself
        if (target.id === 'mm-code') this.submitJoin();
        else this.el.querySelector<HTMLElement>('[data-nav]')?.focus();
      }
      return;
    }
    const dir = e.code === 'ArrowDown' || e.code === 'ArrowRight' ? 1 : e.code === 'ArrowUp' || e.code === 'ArrowLeft' ? -1 : 0;
    if (!dir || target.tagName === 'SELECT' || (target as HTMLInputElement).type === 'range') return;
    const items = [...this.el.querySelectorAll<HTMLElement>('[data-nav]')];
    if (!items.length) return;
    e.preventDefault();
    const i = items.indexOf(document.activeElement as HTMLElement);
    const next = items[i < 0 ? 0 : (i + dir + items.length) % items.length];
    next.focus();
    next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };

  private goBack(): void {
    if (this.view === 'team') { this.show(this.draft.play === 'join' ? 'join' : 'playtype'); return; }
    const parent = PARENT[this.view];
    if (parent) this.show(parent);
    else this.show(this.back);
  }

  private onClick = (e: MouseEvent): void => {
    const t = e.target as HTMLElement;
    const bind = t.closest<HTMLElement>('[data-bind]')?.dataset.bind as Action | undefined;
    if (bind) {
      this.listening = this.listening === bind ? null : bind;
      this.commitBindings();
      return;
    }
    const mode = t.closest<HTMLElement>('[data-mode]')?.dataset.mode as GameMode | undefined;
    if (mode) { this.pickMode(mode); return; }
    const mapId = t.closest<HTMLElement>('[data-map]')?.dataset.map;
    if (mapId) { this.pickMap(mapId); return; }
    const play = t.closest<HTMLElement>('[data-play]')?.dataset.play as PlayType | undefined;
    if (play) { this.pickPlay(play); return; }
    const bots = t.closest<HTMLElement>('[data-bots]')?.dataset.bots;
    if (bots) { this.draft.bots = bots === 'on'; this.show('hostsetup'); return; }
    const team = t.closest<HTMLElement>('[data-team]')?.dataset.team as TeamChoice | undefined;
    if (team) { this.draft.team = team; this.pickAgent(); return; }
    const act = t.closest<HTMLElement>('[data-act]')?.dataset.act;
    if (!act) return;
    if (act === 'play') { this.draft.play = 'bots'; this.show('modes'); }
    else if (act === 'host') { this.draft = { ...this.draft, play: 'host', bots: false }; this.show('modes'); }
    else if (act === 'host-go') this.pickAgent();
    else if (act === 'joincode') { this.draft = { ...this.draft, mode: 'spike', mapId: '', play: 'join', code: '' }; this.show('join'); }
    else if (act === 'training') this.startTraining();
    else if (act === 'editor') this.cb.onOpenEditor?.();
    else if (act === 'parkour') this.cb.onParkour?.();
    else if (act === 'account') this.show('account');
    else if (this.view === 'account' && this.accountPanel.act(act, t.closest<HTMLElement>('[data-act]')!)) { /* handled */ }
    else if (act === 'next') this.show(this.draft.play === 'host' ? 'hostsetup' : 'playtype');
    else if (act === 'join-go') this.submitJoin();
    else if (act === 'resume') this.cb.onResume();
    else if (act === 'quit') this.cb.onQuitToMenu();
    else if (act === 'controls') this.show('controls');
    else if (act === 'settings') this.show('settings');
    else if (act === 'keybinds') this.show('keybinds');
    else if (act === 'resetCrosshair') {
      const d = DEFAULT_SETTINGS;
      Object.assign(this.settings, { chColor: d.chColor, chLen: d.chLen, chThick: d.chThick, chGap: d.chGap, chDot: d.chDot, chOutline: d.chOutline });
      saveSettings(this.settings); applyCrosshair(this.settings); this.show('settings');
    }
    else if (act === 'resetKeys') { this.settings.bindings = { ...DEFAULT_SETTINGS.bindings }; this.listening = null; this.commitBindings(); }
    else if (act === 'back') this.goBack();
  };

  private onInput = (e: Event): void => {
    const input = e.target as HTMLInputElement;
    if (input.id === 'mm-code') { this.draft.code = input.value.toUpperCase(); return; }
    const key = input.dataset.key as keyof Settings | undefined;
    if (!key || key === 'bindings' || key === 'map' || key === 'smallMap') return;
    if (key === 'graphics') {
      if (this.settings.graphics === input.value) return;
      this.settings.graphics = input.value as GraphicsQuality;
    } else if (key === 'wheel') this.settings.wheel = input.value as WheelMode;
    else if (key === 'botDifficulty') { this.settings.botDifficulty = input.value as BotDifficulty; setBotDifficulty(this.settings.botDifficulty); }
    else if (key === 'chColor') this.settings.chColor = input.value;
    else if (key === 'showFps' || key === 'fullscreen' || key === 'chDot' || key === 'chOutline' || key === 'damageNumbers') this.settings[key] = input.checked;
    else (this.settings[key] as number) = Number(input.value);
    const val = input.parentElement?.querySelector('.val');
    if (val && key !== 'graphics' && key !== 'wheel' && key !== 'chColor' && key !== 'botDifficulty') val.textContent = key === 'volume' || key === 'sfxVolume' || key === 'stepVolume' || key === 'uiVolume' ? `${Math.round(Number(input.value) * 100)}%` : key === 'sensitivity' ? this.settings.sensitivity.toFixed(2) : String(input.value);
    saveSettings(this.settings);
    applyCrosshair(this.settings);
    this.cb.onSettingsChanged(this.settings);
  };
}

/** A 0..1 percentage slider row for the settings panel. */
function pct(label: string, key: string, v: number): string {
  return `<label class="setting">${label}<input type="range" min="0" max="1" step="0.05" data-key="${key}" value="${v}"><span class="val">${Math.round(v * 100)}%</span></label>`;
}
