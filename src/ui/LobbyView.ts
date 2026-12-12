/**
 * Online lobby shells for the team / free-for-all modes: the room screen (room
 * code, players in team columns, team switch, ready / start) and the quick-match
 * searching screen (elapsed timer, player count, cancel).
 *
 * This is UI only. The networking layer (src/net, OnlineLobby) drives it through
 * the LobbyView interface: it pushes the code, players and status in, and sets
 * the on* hooks to hear what the local player does. Leaving (Cancel / Leave)
 * always closes the view and returns to the menu; onCancel is told first.
 */
import { mapArt } from './mapArt';
import { MODE_INFO, type GameMode, type MatchConfig, type TeamChoice } from '../core/matchConfig';

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

/** One row in the lobby player list. */
export interface LobbyPlayer {
  id: string;
  name: string;
  /** Team for team modes; null in free-for-all / duel, or not picked yet. */
  team: 'attackers' | 'defenders' | null;
  host?: boolean;
  ready?: boolean;
  bot?: boolean;
  /** The local player. */
  me?: boolean;
}

/** room: a hosted / joined room with a code · search: quick match looking for players. */
export type LobbyKind = 'room' | 'search';

/** What the networking layer sees of the lobby screens. */
export interface LobbyView {
  readonly isOpen: boolean;
  readonly kind: LobbyKind | null;
  /** The match being set up (mode, map, agent, online role/code). */
  readonly config: MatchConfig | null;
  open(kind: LobbyKind, config: MatchConfig, opts?: { isHost?: boolean; mapName?: string; mapId?: string }): void;
  close(): void;
  /** Room code to show (null while the host is still getting one). */
  setCode(code: string | null): void;
  setPlayers(list: readonly LobbyPlayer[]): void;
  setStatus(text: string): void;
  /** Host: enable the Start button. */
  setCanStart(can: boolean): void;
  /** Quick match: seconds until bots fill in, and players found so far. */
  setSearch(secondsLeft: number, found: number): void;
  /** A fatal error: shown in place of the status; only Leave is left. */
  setError(text: string): void;
  /** Whether empty slots get bots at start; `editable` = the local player (host) may toggle it. */
  setBots(on: boolean, editable: boolean): void;
  /** Host toggled bot fill (off = custom teams such as 3v2 or 1v1). */
  onBotsChange: ((on: boolean) => void) | null;
  /** The room's real mode / map (a joiner learns them from the host). */
  setMode(mode: GameMode, mapName?: string, mapId?: string): void;
  /** The local player picked a team (team modes). */
  onTeamChange: ((team: TeamChoice) => void) | null;
  /** The local player toggled Ready. */
  onReady: ((ready: boolean) => void) | null;
  /** Host pressed Start. */
  onStart: (() => void) | null;
  /** The local player left (Cancel / Leave / Esc); the view closes itself afterwards. */
  onCancel: (() => void) | null;
  /** Quick match: config.online.searchSeconds ran out (default: start with bots). */
  onSearchExpired: (() => void) | null;
}

const TEAM_LABEL = { attackers: 'Attackers', defenders: 'Defenders' } as const;

/** DOM implementation of LobbyView (id #lobby-view). */
export class LobbyScreen implements LobbyView {
  readonly el: HTMLElement;
  kind: LobbyKind | null = null;
  config: MatchConfig | null = null;
  onTeamChange: ((team: TeamChoice) => void) | null = null;
  onReady: ((ready: boolean) => void) | null = null;
  onStart: (() => void) | null = null;
  onBotsChange: ((on: boolean) => void) | null = null;
  private bots = true;
  private botsEditable = false;
  onCancel: (() => void) | null = null;
  onSearchExpired: (() => void) | null = null;
  private isHost = false;
  private mapName = '';
  /** Map id for the picture behind the room header ('' = none). */
  private mapId = '';
  private code: string | null = null;
  private players: LobbyPlayer[] = [];
  private status = '';
  private canStart = false;
  private ready = false;
  private error = '';
  private secondsLeft = -1;
  private found = 0;
  private started = 0;
  private timer: ReturnType<typeof setInterval> | null = null;

  /** `onLeave` returns the menu to where the player came from. */
  constructor(root: HTMLElement, private readonly onLeave: () => void, private readonly myName: () => string) {
    this.el = document.createElement('div');
    this.el.id = 'lobby-view';
    this.el.className = 'screen mm-screen hidden';
    root.appendChild(this.el);
    this.el.addEventListener('click', this.onClick);
  }

  get isOpen(): boolean { return this.kind !== null; }

  open(kind: LobbyKind, config: MatchConfig, opts: { isHost?: boolean; mapName?: string; mapId?: string } = {}): void {
    this.kind = kind;
    this.mapName = opts.mapName ?? config.mapId;
    this.mapId = opts.mapId ?? config.mapId;
    this.config = config;
    this.isHost = opts.isHost ?? config.online?.role === 'host';
    this.code = config.online?.code ?? null;
    this.status = kind === 'search' ? 'Looking for players…' : this.isHost ? 'Waiting for players to join…' : 'Connecting to the room…';
    this.canStart = false;
    this.ready = false;
    this.error = '';
    this.secondsLeft = config.online?.searchSeconds ?? -1;
    this.found = 1;
    const team = config.online?.team;
    this.players = [{ id: 'me', name: this.myName() || 'You', team: MODE_INFO[config.mode].teams ? (team === 'defenders' ? 'defenders' : 'attackers') : null, me: true, host: this.isHost }];
    this.started = performance.now();
    if (this.timer) clearInterval(this.timer);
    this.timer = kind === 'search' ? setInterval(() => this.tickTimer(), 1000) : null;
    this.el.classList.remove('hidden');
    this.render();
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.kind = null;
    this.el.classList.add('hidden');
    this.el.innerHTML = '';
  }

  setCode(code: string | null): void { if (code === this.code) return; this.code = code; this.render(); }
  setPlayers(list: readonly LobbyPlayer[]): void { this.players = list.map(p => ({ ...p })); this.render(); }
  setStatus(text: string): void {
    this.status = text;
    if (this.error) return;
    const s = this.el.querySelector('#lv-status');
    if (s) s.textContent = text; else this.render();
  }
  setBots(on: boolean, editable: boolean): void {
    if (on === this.bots && editable === this.botsEditable) return;
    this.bots = on; this.botsEditable = editable; this.render();
  }
  setCanStart(can: boolean): void { this.canStart = can; this.render(); }
  setSearch(secondsLeft: number, found: number): void {
    this.secondsLeft = secondsLeft; this.found = found;
    const c = this.el.querySelector('#lv-count'), f = this.el.querySelector('#lv-fill');
    if (c && f) { c.innerHTML = `${Math.max(1, found)}<small> / ${this.config ? MODE_INFO[this.config.mode].maxPlayers : 10}</small>`; f.textContent = this.fillText(); } else this.render();
  }
  setError(text: string): void { this.error = text; this.canStart = false; this.render(); }
  setMode(mode: GameMode, mapName?: string, mapId?: string): void {
    if (!this.config) return;
    this.config = { ...this.config, mode };
    if (mapName) this.mapName = mapName;
    if (mapId) this.mapId = mapId;
    this.render();
  }

  private fillText(): string {
    if (this.secondsLeft >= 0) return `Bots fill the empty slots in ${this.secondsLeft}s.`;
    return 'Empty slots are filled with bots when the search ends.';
  }

  /** Seconds since the screen opened (search timer). */
  get elapsed(): number { return Math.floor((performance.now() - this.started) / 1000); }

  private tickTimer(): void {
    const t = this.el.querySelector('#lv-elapsed');
    if (t) t.textContent = fmt(this.elapsed);
    const limit = this.config?.online?.searchSeconds;
    if (this.kind === 'search' && limit && this.elapsed >= limit && this.onSearchExpired) {
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
      this.onSearchExpired?.();
    }
  }

  private render(): void {
    if (!this.kind || !this.config) return;
    const cfg = this.config, info = MODE_INFO[cfg.mode];
    const head = `
      <div class="mm-head">
        <button class="mm-back" data-lv="cancel" aria-label="Leave">‹ <span>${this.kind === 'search' ? 'Cancel' : 'Leave'}</span></button>
        <div class="mm-crumbs"><span>Online</span><b>${esc(info.label)}</b></div>
      </div>`;
    if (this.kind === 'search') {
      const max = info.maxPlayers, found = Math.max(1, this.found, this.players.filter(p => !p.bot).length);
      this.el.innerHTML = `${head}
        <div class="mm-body lv-search">
          <div class="lv-radar" aria-hidden="true"><i></i><i></i><i></i><b></b></div>
          <h1 class="mm-title">Searching for players</h1>
          <div class="lv-stats">
            <div><span class="lv-big" id="lv-elapsed">${fmt(this.elapsed)}</span><span class="lv-cap">Elapsed</span></div>
            <div><span class="lv-big" id="lv-count">${found}<small> / ${max}</small></span><span class="lv-cap">Players found</span></div>
          </div>
          ${this.statusLine()}
          <div class="mm-sub" id="lv-fill">${this.fillText()}</div>
          <button class="mm-cta ghost" data-lv="cancel">Cancel search</button>
        </div>`;
      return;
    }
    const me = this.players.find(p => p.me);
    const link = this.code ? `${location.origin}${location.pathname}?join=${this.code}` : '';
    const cols = info.teams
      ? (['attackers', 'defenders'] as const).map(t => this.column(TEAM_LABEL[t], t, this.players.filter(p => p.team === t), info.maxPlayers / 2))
      : [this.column('Players', null, this.players, info.maxPlayers)];
    this.el.innerHTML = `${head}
      <div class="mm-body lv-room">
        <div class="lv-top${mapArt(this.mapId) ? ' photo' : ''}"${mapArt(this.mapId) ? ` style="--map-art:url('${mapArt(this.mapId)}')"` : ''}>
          <div class="lv-codebox">
            <div class="lv-cap">Room code</div>
            <div class="lv-code" id="lv-code">${this.code ? esc(this.code) : '<span class="lv-wait">· · · · ·</span>'}</div>
            ${this.code ? `<button class="mm-chip" data-lv="copy" data-link="${esc(link)}">Copy invite link</button>` : ''}
          </div>
          <div class="lv-meta">
            <div class="lv-cap">${esc(info.label)} · ${esc(this.mapName)}</div>
            ${this.statusLine()}
          </div>
        </div>
        <div class="lv-cols ${info.teams ? 'teams' : 'solo'}">${cols.join('')}</div>
        <div class="lv-actions">
          ${info.teams ? `<div class="lv-teampick" role="group" aria-label="Team">
            <button class="mm-chip atk ${me?.team === 'attackers' ? 'sel' : ''}" data-lv-team="attackers">Attackers</button>
            <button class="mm-chip def ${me?.team === 'defenders' ? 'sel' : ''}" data-lv-team="defenders">Defenders</button>
            <button class="mm-chip" data-lv-team="auto">Auto</button>
          </div>` : '<div></div>'}
          ${info.maxPlayers > 2 ? (this.botsEditable
            ? `<button class="mm-chip ${this.bots ? 'sel' : ''}" data-lv="bots" title="Off: no bots — teams play exactly as picked (3v2, 1v2, 5v1, 1v1…)">Fill with bots: ${this.bots ? 'On' : 'Off'}</button>`
            : `<span class="lv-cap">${this.bots ? 'Empty slots: bots' : 'No bots · custom teams'}</span>`) : ''}
          <div class="lv-go">
            ${this.isHost ? `<button class="mm-cta" data-lv="start" ${this.canStart ? '' : 'disabled'}>Start match</button>`
              : `<button class="mm-cta ghost ${this.ready ? 'on' : ''}" data-lv="ready" ${this.error ? 'disabled' : ''}>${this.ready ? 'Ready ✓' : 'Ready'}</button>`}
          </div>
        </div>
      </div>`;
  }

  private statusLine(): string {
    return this.error ? `<div class="lv-status lv-error" id="lv-status" role="alert">${esc(this.error)}</div>` : `<div class="lv-status" id="lv-status">${esc(this.status)}</div>`;
  }

  private column(title: string, team: 'attackers' | 'defenders' | null, list: LobbyPlayer[], slots: number): string {
    const rows = list.map(p => `
      <li class="lv-p ${p.me ? 'me' : ''}">
        <span class="lv-name">${esc(p.name)}</span>
        ${p.host ? '<span class="lv-tag host">Host</span>' : ''}${p.bot ? '<span class="lv-tag">Bot</span>' : ''}
        <span class="lv-ready ${p.ready ? 'on' : ''}">${p.ready ? 'Ready' : ''}</span>
      </li>`);
    for (let i = list.length; i < slots; i++) rows.push('<li class="lv-p open"><span class="lv-name">Open slot</span></li>');
    return `<div class="lv-col ${team ?? ''}"><div class="lv-col-head"><span>${title}</span><b>${list.length}/${slots}</b></div><ul>${rows.join('')}</ul></div>`;
  }

  private onClick = (e: MouseEvent): void => {
    const t = e.target as HTMLElement;
    const team = t.closest<HTMLElement>('[data-lv-team]')?.dataset.lvTeam as TeamChoice | undefined;
    if (team) {
      // Optimistic: move the local row now; the network layer's setPlayers has the final word.
      const me = this.players.find(p => p.me);
      if (me) me.team = team === 'auto' ? (this.count('attackers') <= this.count('defenders') ? 'attackers' : 'defenders') : team;
      if (this.config?.online) this.config.online.team = team;
      this.onTeamChange?.(team);
      this.render();
      return;
    }
    const act = t.closest<HTMLElement>('[data-lv]');
    if (!act) return;
    const a = act.dataset.lv;
    if (a === 'cancel') this.leave();
    else if (a === 'ready') { this.ready = !this.ready; const me = this.players.find(p => p.me); if (me) me.ready = this.ready; this.onReady?.(this.ready); this.render(); }
    else if (a === 'bots') { this.bots = !this.bots; this.onBotsChange?.(this.bots); this.render(); }
    else if (a === 'start') { if (this.canStart) this.onStart?.(); }
    else if (a === 'copy') {
      void navigator.clipboard?.writeText(act.dataset.link ?? '').catch(() => { /* no clipboard */ });
      act.textContent = 'Copied!';
    }
  };

  /** Esc / Cancel / Leave. */
  leave(): void {
    this.onCancel?.();
    this.close();
    this.onLeave();
  }

  private count(team: 'attackers' | 'defenders'): number { return this.players.filter(p => p.team === team && !p.me).length; }
}

function fmt(s: number): string { return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
