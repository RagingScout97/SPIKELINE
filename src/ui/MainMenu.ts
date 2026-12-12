/**
 * Main menu, play flow, pause menu, controls and settings screens.
 *
 * Flows: QUICK PLAY → agent select → a match vs bots (last mode, random map).
 * PLAY → one screen (mode, map, bots or online, side) → agent select.
 * CUSTOM GAMES → Skyrun parkour · training · private room (one screen: mode,
 * map, bots on/off) · join with code · map editor.
 * Agent select → MatchConfig → cb.onStartMatch(config). Online team/FFA modes open the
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
import type { Progression } from '../gameplay/Progression';
import { AVATARS } from '../data/progression';
import { avatarHtml } from './avatar';
import { agentArt } from './agentArt';
import { renderWeaponSkins, applyWeaponSkinsClick, type WeaponSkinsState } from './WeaponSkins';
import { weaponSkinChoice } from '../gameplay/WeaponSkinChoice';
import { SKINNABLE_WEAPONS } from '../data/weaponSkins';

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
/** localStorage key: the last mode started from Play (Quick Play uses it). */
const LAST_MODE_KEY = 'spikeline.lastMode';
/** Quick Play's mode before anything has been played. */
const QUICK_DEFAULT: GameMode = 'tdm';
/** Map id meaning "pick one at random when the match starts". */
const RANDOM_MAP = 'random';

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
  { id: 'bots', label: 'Vs Bots', desc: 'Start right away against AI opponents.', online: false },
  { id: 'quick', label: 'Online', desc: 'Find online players; bots fill empty slots.', online: true },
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

export type MenuView = 'main' | 'pause' | 'controls' | 'settings' | 'keybinds' | 'play' | 'custom' | 'host' | 'join' | 'account' | 'none';

/** Where Back / Esc goes from each screen. */
const PARENT: Partial<Record<MenuView, MenuView>> = { play: 'main', custom: 'main', host: 'custom', join: 'custom', keybinds: 'settings', account: 'main' };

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
  /** Weapon skin picker on the Profile screen (choice saved by WeaponSkinChoice). */
  private wsk: WeaponSkinsState = { choice: weaponSkinChoice(), level: 1, weapon: SKINNABLE_WEAPONS[0] };

  constructor(root: HTMLElement, private cb: MenuCallbacks, private readonly account: AccountClient, private readonly progress: Progression | null = null) {
    this.accountPanel = new AccountPanel(account, () => { if (this.view === 'account') this.show('account', false); });
    // Name changes (log in / out) update the main screen's "playing as" line.
    account.onChange(() => { if (this.view === 'main') this.show('main'); });
    progress?.onChange(() => { if (this.view === 'main' || this.view === 'account') this.show(this.view, false); });
    // `?botskill=easy|normal|hard` overrides the saved difficulty (tests, quick checks).
    const skill = params.get('botskill') as BotDifficulty | null;
    setBotDifficulty(skill && BOT_DIFFICULTIES.includes(skill) ? skill : this.settings.botDifficulty);
    this.el = document.createElement('div');
    this.el.className = 'screen mm-screen';
    this.el.id = 'menu';
    root.appendChild(this.el);
    this.agentSelect = new AgentSelect(root, (id) => { this.agentId = id; this.finish(); }, () => this.reveal());
    this.lobbyView = new LobbyScreen(root, () => this.show(this.draft.play === 'host' ? 'host' : this.draft.play === 'join' ? 'join' : 'play'), () => this.playerName);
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
    // In-place re-renders (a pick on the same screen) skip the entry animation.
    this.el.classList.toggle('mm-still', !fresh);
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
      case 'play': return this.renderPlay(false);
      case 'host': return this.renderPlay(true);
      case 'custom': return this.renderCustom();
      case 'join': return this.renderJoin();
      case 'account': return this.renderProfile();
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
    const q = this.quickMode();
    return `
      ${this.playerChip()}
      <div class="mm-side">
        <div class="mm-brand"><div class="logo"><span>SPIKE</span><span class="b2">LINE</span></div><div class="mm-tag">Tactical shooter</div></div>
        <nav class="mm-nav" aria-label="Main menu">
          ${this.item('quickplay', '01', 'Quick Play', `Straight into ${MODE_INFO[q].label} vs bots · random map`, true)}
          ${this.item('play', '02', 'Play', 'Spike · Team Deathmatch · Free for All · 1v1 — vs bots or online')}
          ${this.item('custom', '03', 'Custom Games', 'Skyrun parkour · training · private rooms · map editor')}
          ${this.item('account', '04', 'Profile', `Level ${this.progress?.level ?? 1} · profile picture, stats${this.account.available ? ', account' : ''}`)}
          ${this.item('settings', '05', 'Settings', 'Mouse, video, audio, key bindings')}
          ${this.item('controls', '06', 'Controls', 'Every key at a glance')}
        </nav>
        <div class="mm-foot"><span class="mm-kbd">↑↓</span> select <span class="mm-kbd">Enter</span> open <span class="mm-kbd">Esc</span> back</div>
      </div>
      <div class="mm-showcase" aria-hidden="true"><div class="mm-cap">Now showing</div><div class="mm-mapname">${esc(map.def.name)}</div><div class="mm-mapblurb">${esc(map.blurb)}</div></div>`;
  }

  /** Top-right card: picture, name, level and XP bar; opens the profile. */
  private playerChip(): string {
    const p = this.progress;
    if (!p) return '';
    const i = p.info, pct = i.need ? Math.round((i.into / i.need) * 100) : 100;
    const name = this.account.signedIn ? this.account.displayName : 'Guest';
    return `<button class="mm-player" data-act="account" aria-label="Profile: ${esc(name)}, level ${i.level}">
      ${avatarHtml(p.avatar, 48)}
      <span class="mp-txt"><span class="mp-name">${esc(name)}</span><span class="mp-lv">LEVEL ${i.level}</span>
      <span class="pf-bar"><i style="width:${pct}%"></i></span></span></button>`;
  }

  /** Quick Play's mode: the last mode played from Play (1v1 needs a person, so not that). */
  private quickMode(): GameMode {
    let m: string | null = null;
    try { m = localStorage.getItem(LAST_MODE_KEY); } catch { /* blocked storage */ }
    return m === 'spike' || m === 'tdm' || m === 'ffa' ? m : QUICK_DEFAULT;
  }

  private startQuickPlay(): void {
    const mode = this.quickMode();
    const maps = mapsForMode(mode).filter(m => !m.id.startsWith('custom-'));
    const map = maps[Math.floor(Math.random() * maps.length)] ?? mapsForMode(mode)[0];
    this.draft = { mode, mapId: map.id, play: 'bots', team: 'auto', code: '', bots: false };
    this.pickAgent();
  }

  /** Profile: picture, level and XP, picture picker, then the account panel. */
  private renderProfile(): string {
    const p = this.progress;
    const name = this.account.signedIn ? this.account.displayName : 'Guest';
    const head = this.head(['Profile']);
    if (!p) return `${head}<div class="mm-body narrow acc">${this.accountPanel.render()}</div>`;
    const i = p.info, pct = i.need ? Math.round((i.into / i.need) * 100) : 100;
    return `${head}
      <div class="mm-body pf">
        <div class="pf-top">
          ${avatarHtml(p.avatar, 112, 'pf-big')}
          <div class="pf-id">
            <h1 class="mm-title">${esc(name)}</h1>
            <div class="pf-lv"><span class="pf-badge">${i.level}</span><span>Level ${i.level}</span><span class="pf-xp">${i.need ? `${i.into} / ${i.need} XP` : 'Max level'}</span></div>
            <div class="pf-bar big"><i style="width:${pct}%"></i></div>
            <div class="mm-sub">Earn XP by finishing matches (more for wins, kills and assists) and Skyrun runs. New profile pictures unlock as you level up.</div>
          </div>
        </div>
        <h2 class="pf-h">Profile picture</h2>
        <div class="pf-avatars" role="radiogroup" aria-label="Profile picture">${AVATARS.map(a => {
          const locked = i.level < a.level, sel = a.id === p.avatar.id;
          return `<button class="pf-av${sel ? ' sel' : ''}${locked ? ' locked' : ''}" data-avatar="${a.id}" data-nav role="radio" aria-checked="${sel}" ${locked ? `aria-disabled="true" title="Unlocks at level ${a.level}"` : `title="${esc(a.name)}"`}>
            ${avatarHtml(a, 64)}<span class="pf-avn">${locked ? `Level ${a.level}` : esc(a.name)}</span></button>`;
        }).join('')}</div>
        ${(this.wsk.level = i.level, renderWeaponSkins(this.wsk))}
        <h2 class="pf-h">Account</h2>
        <div class="acc">${this.accountPanel.render()}</div>
      </div>`;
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

  /** One play screen: mode, map, then bots/online and side (Play) or room options (private room). */
  private renderPlay(host: boolean): string {
    const d = this.draft, mode = d.mode, info = MODE_INFO[mode];
    const maps = mapsForMode(mode), sel = this.selectedMap();
    const custom = sel.id.startsWith('custom-');
    const showMapPick = maps.length > 1;
    const plays = PLAY_TYPES.filter(p => (p.online || mode !== 'duel') && !(custom && p.online));
    if (!host && !plays.some(p => p.id === d.play)) d.play = plays[0].id;
    const sides = !host && info.teams;
    const step = (n: number, label: string) => `<h2 class="pl-h"><span>${n}</span>${label}</h2>`;
    let n = 1;
    return `${this.head(host ? ['Custom Games', 'Private room'] : ['Play'])}
      <div class="mm-body pl">
        ${step(n++, 'Mode')}
        <div class="mm-cards modes compact">${PLAY_MODES.map(m => {
          const c = MODE_COPY[m], mi = MODE_INFO[m];
          const count = mi.teams ? `${mi.maxPlayers / 2}v${mi.maxPlayers / 2}` : m === 'duel' ? '1v1' : `${mi.maxPlayers} players`;
          return `<button class="mm-card mode ${mode === m ? 'sel' : ''}" data-mode="${m}" data-nav aria-pressed="${mode === m}" style="--accent:${c.accent}">
            <svg class="mc-icon" viewBox="0 0 48 48" aria-hidden="true">${c.icon}</svg>
            <span class="mc-name">${esc(mi.label)}</span>
            <span class="mc-foot"><span class="mc-pill">${count}</span><span class="mc-players">${mi.maxPlayers} players · ${mi.teams ? 'teams' : 'solo'}</span></span>
          </button>`;
        }).join('')}</div>
        <div class="mm-sub pl-modedesc">${esc(MODE_COPY[mode].desc)}</div>
        ${step(n++, 'Map')}
        <div class="mm-cards maps compact" role="radiogroup" aria-label="Map">${showMapPick && !host ? `
          <button class="mm-card map random ${d.mapId === RANDOM_MAP ? 'sel' : ''}" data-map="${RANDOM_MAP}" data-nav role="radio" aria-checked="${d.mapId === RANDOM_MAP}">
            <span class="map-art rnd" aria-hidden="true">?</span><span class="map-name">Random</span><span class="mc-desc">Any ${info.smallMaps ? 'small' : '5v5'} map</span></button>` : ''}${maps.map(m => `
          <button class="mm-card map ${m.id === sel.id && d.mapId !== RANDOM_MAP ? 'sel' : ''}" data-map="${esc(m.id)}" data-nav role="radio" title="${esc(m.blurb)}" aria-checked="${m.id === sel.id && d.mapId !== RANDOM_MAP}" style="--sky:${esc(m.sky)};--fog:${esc(m.fog)}">
            ${mapArt(m.id) ? `<span class="map-art photo" aria-hidden="true" style="background-image:url('${mapArt(m.id)}')"></span>` : '<span class="map-art" aria-hidden="true"><i></i><i></i><i></i></span>'}
            <span class="map-name">${esc(m.name)}</span>
            <span class="mc-desc">${esc(m.blurb)}</span>
          </button>`).join('')}</div>
        ${host ? `${info.maxPlayers > 2 ? `${step(n++, 'Room')}<div class="pl-toggles">${this.toggle('bots', 'off', !d.bots, 'Friends only', info.teams ? 'No bots · any teams: 1v1, 2v1, 3v2…' : 'No bots · just the players in the room')}${this.toggle('bots', 'on', d.bots, 'Fill with bots', 'Empty slots get bots when it starts')}</div>` : ''}
          <div class="mm-sub">You get a code to share. Friends open Custom Games → Join with code${info.teams ? ' and pick their team in the room' : ''}.</div>`
        : `${step(n++, 'Opponents')}
        <div class="pl-toggles">${plays.map(p => this.toggle('play', p.id, d.play === p.id, p.label, p.desc, p.online ? 'online' : 'offline')).join('')}</div>
        ${custom ? '<div class="mm-sub">Custom maps live in this browser only, so they are offline-only.</div>' : ''}
        ${sides ? `${step(n++, 'Side')}<div class="pl-toggles">${this.toggle('team', 'attackers', d.team === 'attackers', 'Attackers', mode === 'spike' ? 'Plant the spike' : 'Orange team', 'attackers')}${this.toggle('team', 'defenders', d.team === 'defenders', 'Defenders', mode === 'spike' ? 'Hold the sites' : 'Blue team', 'defenders')}${this.toggle('team', 'auto', d.team === 'auto', 'Auto', 'Wherever I am needed', 'auto')}</div>` : ''}`}
        ${this.identityLine()}
        <div class="mm-actions pl-go"><button class="mm-cta" data-act="${host ? 'host-go' : 'start'}" data-nav>${host ? 'Create room' : 'Choose agent'} ›</button>
          <span class="pl-sum">${esc(info.label)} · ${esc(d.mapId === RANDOM_MAP ? 'Random map' : sel.name)}${host ? (d.bots ? ' · bots fill' : ' · friends only') : ` · ${d.play === 'bots' ? 'vs bots' : 'online'}${sides ? ` · ${d.team === 'auto' ? 'auto side' : d.team}` : ''}`}</span></div>
      </div>`;
  }

  /** A selectable option pill on the play screen. */
  private toggle(attr: string, value: string, on: boolean, name: string, desc: string, cls = ''): string {
    return `<button class="pl-opt ${cls}${on ? ' sel' : ''}" data-${attr}="${value}" data-nav aria-pressed="${on}"><b>${name}</b><span>${desc}</span></button>`;
  }

  /** Custom Games hub: parkour, training, private rooms, join, editor. */
  private renderCustom(): string {
    const card = (act: string, name: string, desc: string, art: string, tag: string, accent: string) => `
      <button class="mm-card cg" data-act="${act}" data-nav style="--accent:${accent}">
        ${art.startsWith('<') ? `<span class="map-art cg-icon" aria-hidden="true">${art}</span>` : `<span class="map-art photo" aria-hidden="true" style="background-image:url('${art}')"></span>`}
        <span class="mc-badge">${tag}</span>
        <span class="map-name">${name}</span>
        <span class="mc-desc">${desc}</span>
      </button>`;
    const icon = (svg: string) => `<svg viewBox="0 0 48 48">${svg}</svg>`;
    return `${this.head(['Custom Games'])}
      <div class="mm-body">
        <h1 class="mm-title">Custom games</h1>
        <div class="mm-sub">Fun modes, practice, private rooms with friends and maps people made.</div>
        <div class="mm-cards cgs">
          ${card('parkour', 'Skyrun Parkour', 'Timed rooftop course: mantle, grapple, launch pads. Beat your best time.', mapArt('parkour') || icon(MODE_COPY.duel.icon), 'Solo · fun', '#5ff2e6')}
          ${card('training', 'Training Range', 'Targets, sentries and unlimited abilities. Try every agent.', mapArt('arena') || agentArt('phantom'), 'Solo · practice', '#c8a2ff')}
          ${card('host', 'Private Room', 'Host any mode for friends. Pick the map, teams and bots.', icon('<circle cx="17" cy="16" r="6" fill="currentColor"/><circle cx="31" cy="16" r="6" fill="currentColor"/><path d="M5 38c0-7 5-11 12-11s12 4 12 11M19 38c0-7 5-11 12-11s12 4 12 11" fill="none" stroke="currentColor" stroke-width="3"/>'), 'Online · friends', '#3dc8ff')}
          ${card('joincode', 'Join with Code', 'Got a room code from a friend? Jump straight in.', icon('<rect x="6" y="14" width="36" height="20" rx="3" fill="none" stroke="currentColor" stroke-width="3"/><path d="M13 24h4M21 24h4M29 24h6" stroke="currentColor" stroke-width="3"/>'), 'Online · friends', '#5dff9d')}
          ${card('editor', 'Map Editor & Community', 'Build your own map, play it vs bots, publish it, or play maps others made.', icon('<path d="M8 40V12l10-4 12 4 10-4v28l-10 4-12-4Z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><path d="M18 8v28M30 12v28" stroke="currentColor" stroke-width="2"/>'), 'Create', '#ffd166')}
        </div>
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
        ${pct('Music volume', 'musicVolume', s.musicVolume)}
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
    const keep = this.draft.mapId === RANDOM_MAP && mapsForMode(mode).length > 1;
    this.draft = { ...this.draft, mode, mapId: keep ? RANDOM_MAP : this.mapFor(mode) };
    this.rerenderKeep(`[data-mode="${mode}"]`);
  }

  private pickMap(id: string): void {
    this.draft.mapId = id;
    if (id !== RANDOM_MAP) {
      if (MODE_INFO[this.draft.mode].smallMaps) this.settings.smallMap = id;
      else this.settings.map = matchMap(id).id; // the menu backdrop follows the 5v5 pick
      saveSettings(this.settings);
      this.cb.onSettingsChanged(this.settings);
    }
    this.rerenderKeep(`[data-map="${CSS.escape(id)}"]`);
  }

  /** Re-renders the play screen in place, keeping scroll and focus on `focusSel`. */
  private rerenderKeep(focusSel: string): void {
    const body = this.el.querySelector('.mm-body');
    const scroll = body?.scrollTop ?? 0;
    const maps = this.el.querySelector('.mm-cards.maps')?.scrollLeft ?? 0;
    this.show(this.view, false);
    const nb = this.el.querySelector('.mm-body');
    if (nb) nb.scrollTop = scroll;
    const nm = this.el.querySelector('.mm-cards.maps');
    if (nm) nm.scrollLeft = maps;
    this.el.querySelector<HTMLElement>(focusSel)?.focus({ preventScroll: true });
  }

  /** Play screen → agent select (the choices are already on the draft). */
  private startPlay(): void {
    try { localStorage.setItem(LAST_MODE_KEY, this.draft.mode); } catch { /* blocked storage */ }
    this.pickAgent();
  }

  /** After a join code: agents (teams are picked in the room). */
  private afterPlay(): void {
    this.pickAgent();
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
    let mapId = d.mapId || this.mapFor(d.mode);
    if (mapId === RANDOM_MAP) {
      const maps = mapsForMode(d.mode).filter(m => !m.id.startsWith('custom-') || d.play === 'bots');
      mapId = maps[Math.floor(Math.random() * maps.length)].id;
    }
    const config: MatchConfig = { mode: d.mode, mapId, agentId: this.agentId };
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
    if (play) { this.draft.play = play; this.rerenderKeep(`[data-play="${play}"]`); return; }
    const bots = t.closest<HTMLElement>('[data-bots]')?.dataset.bots;
    if (bots) { this.draft.bots = bots === 'on'; this.rerenderKeep(`[data-bots="${bots}"]`); return; }
    const team = t.closest<HTMLElement>('[data-team]')?.dataset.team as TeamChoice | undefined;
    if (team) { this.draft.team = team; this.rerenderKeep(`[data-team="${team}"]`); return; }
    if (this.view === 'account' && t.closest('[data-wsk-weapon],[data-wsk-skin]')) {
      const skin = t.closest<HTMLElement>('[data-wsk-skin]');
      if (applyWeaponSkinsClick(t, this.wsk)) this.rerenderKeep(skin ? `[data-wsk-skin="${skin.dataset.wskSkin}"]` : `[data-wsk-weapon="${this.wsk.weapon}"]`);
      else if (skin?.classList.contains('locked')) this.toast(`Unlocks at ${skin.querySelector('.wsk-lv')?.textContent ?? 'a higher level'}.`);
      return;
    }
    const avatar = t.closest<HTMLElement>('[data-avatar]')?.dataset.avatar;
    if (avatar) {
      const a = AVATARS.find(v => v.id === avatar);
      if (a && this.progress && !this.progress.setAvatar(avatar)) this.toast(`${a.name} unlocks at level ${a.level}.`);
      this.el.querySelector<HTMLElement>(`[data-avatar="${avatar}"]`)?.focus({ preventScroll: true });
      return;
    }
    const act = t.closest<HTMLElement>('[data-act]')?.dataset.act;
    if (!act) return;
    if (act === 'quickplay') this.startQuickPlay();
    else if (act === 'play') {
      const mode = this.draft.mode === 'training' ? this.quickMode() : this.draft.mode;
      this.draft = { ...this.draft, mode, mapId: this.draft.mapId && this.draft.play !== 'host' && this.draft.play !== 'join' ? this.draft.mapId : this.mapFor(mode), play: 'bots' };
      this.show('play');
    }
    else if (act === 'custom') this.show('custom');
    else if (act === 'host') {
      const mode = this.draft.mode === 'training' ? 'tdm' : this.draft.mode;
      this.draft = { ...this.draft, mode, mapId: this.draft.mapId === RANDOM_MAP ? this.mapFor(mode) : this.draft.mapId || this.mapFor(mode), play: 'host', bots: false };
      this.show('host');
    }
    else if (act === 'host-go') this.pickAgent();
    else if (act === 'start') this.startPlay();
    else if (act === 'joincode') { this.draft = { ...this.draft, mode: 'spike', mapId: '', play: 'join', code: '' }; this.show('join'); }
    else if (act === 'training') this.startTraining();
    else if (act === 'editor') this.cb.onOpenEditor?.();
    else if (act === 'parkour') this.cb.onParkour?.();
    else if (act === 'account') this.show('account');
    else if (this.view === 'account' && this.accountPanel.act(act, t.closest<HTMLElement>('[data-act]')!)) { /* handled */ }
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
