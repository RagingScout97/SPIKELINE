import type { LobbyPlayer } from '../net/lobby';
import type { TeamChoice } from '../core/matchConfig';

/**
 * 1v1 online screens: the lobby (name, quick match, private room create/join),
 * the searching/waiting view, the match results and the disconnect notice.
 * Emits callbacks; Game owns the matchmaking and the duel.
 */
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const NAME_KEY = 'spikeline.name';

export interface LobbyCallbacks {
  onQuickMatch(name: string): void;
  onCreateRoom(name: string): void;
  onJoinRoom(name: string, code: string): void;
  /** Stop searching / leave the room, back to the lobby. */
  onCancel(): void;
  /** Back to the main menu. */
  onBack(): void;
  onRematch(): void;
  onLeave(): void;
  /** 5v5 online rooms (NetSession). */
  onRoomQuick?(name: string): void;
  onRoomCreate?(name: string): void;
  onRoomJoin?(name: string, code: string): void;
  onRoomTeam?(team: TeamChoice): void;
  onRoomReady?(ready: boolean): void;
  onRoomStart?(): void;
}

type View = 'lobby' | 'searching' | 'room' | 'results' | 'disconnected' | 'none';

/** What the room view shows (minimal; the menu redesign provides LobbyView). */
export interface RoomInfo {
  title: string;
  code: string;
  isHost: boolean;
  localPid: number;
  players: LobbyPlayer[];
  status: string;
  /** Quick match countdown (-1 = none). */
  secondsLeft: number;
  /** False in free-for-all: no sides, no team buttons. */
  teams: boolean;
}

export class OnlineLobby {
  readonly el: HTMLElement;
  private view: View = 'none';
  private status = '';
  private error = '';
  private code: string | null = null;
  private joinCode = '';
  private results = { won: false, mine: 0, theirs: 0, opponent: '', rematchSent: false, rematchAsked: false };
  private reason = '';
  private room: RoomInfo = { title: '', code: '', isHost: false, localPid: -1, players: [], status: '', secondsLeft: -1, teams: true };
  private ready = false;

  constructor(root: HTMLElement, private cb: LobbyCallbacks) {
    this.el = document.createElement('div');
    this.el.className = 'screen hidden';
    this.el.id = 'online';
    root.appendChild(this.el);
    this.el.addEventListener('click', this.onClick);
    this.el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.target as HTMLElement).id === 'ol-code') this.join(); });
    this.el.addEventListener('input', (e) => {
      const t = e.target as HTMLInputElement;
      if (t.id === 'ol-name') localStorage.setItem(NAME_KEY, t.value.slice(0, 16));
      if (t.id === 'ol-code') this.joinCode = t.value;
    });
  }

  get name(): string { return (localStorage.getItem(NAME_KEY) ?? '').trim() || 'Player'; }
  get isOpen(): boolean { return this.view !== 'none'; }

  /** Opens the lobby; a code pre-fills the join box (from a ?join= link). */
  openLobby(prefillCode?: string): void {
    if (prefillCode) this.joinCode = prefillCode;
    this.error = '';
    this.show('lobby');
  }

  show(view: View): void {
    this.view = view;
    this.el.classList.toggle('hidden', view === 'none');
    this.el.classList.toggle('overlay', view === 'results' || view === 'disconnected');
    if (view !== 'none') this.render();
  }

  setStatus(text: string): void { this.status = text; if (this.view === 'searching') this.render(); }

  /** Shows / updates the 5v5 room view. */
  showRoom(patch: Partial<RoomInfo>): void {
    Object.assign(this.room, patch);
    if (this.view !== 'room') { this.ready = false; this.show('room'); } else this.render();
  }
  setCode(code: string | null): void { this.code = code; if (this.view === 'searching') this.render(); }
  setError(text: string): void { this.error = text; this.show('lobby'); }

  showResults(won: boolean, mine: number, theirs: number, opponent: string): void {
    this.results = { won, mine, theirs, opponent, rematchSent: false, rematchAsked: false };
    this.show('results');
  }
  /** Opponent asked for a rematch. */
  rematchAsked(): void { this.results.rematchAsked = true; if (this.view === 'results') this.render(); }
  showDisconnected(reason: string): void { this.reason = reason; this.show('disconnected'); }

  private join(): void {
    this.cb.onJoinRoom(this.name, this.joinCode);
  }

  private render(): void {
    if (this.view === 'lobby') {
      this.el.innerHTML = `
        <div class="menu panel ol">
          <h2>1v1 Online</h2>
          <div class="note" style="margin:0 0 10px">Duel a real player on <b>Crucible</b>, a small arena. One life per round, first to 5 rounds. Abilities refill every round.</div>
          <label class="ol-row">Your name<input id="ol-name" maxlength="16" value="${esc(this.name === 'Player' ? '' : this.name)}" placeholder="Player"></label>
          <button class="btn primary" data-act="quick">Find a random opponent</button>
          <div class="ol-sep">— or play a friend —</div>
          <button class="btn" data-act="create">Create private room</button>
          <div class="ol-join"><input id="ol-code" maxlength="5" placeholder="CODE" value="${esc(this.joinCode)}" autocomplete="off" spellcheck="false"><button class="btn" data-act="join">Join</button></div>
          ${this.cb.onRoomQuick ? `<div class="ol-sep">— 5v5 online (humans + bots) —</div>
          <button class="btn" data-act="room-quick">5v5 quick match</button>
          <button class="btn" data-act="room-create">Create 5v5 room</button>
          <button class="btn" data-act="room-join">Join 5v5 room (code above)</button>` : ''}
          ${this.error ? `<div class="ol-error">${esc(this.error)}</div>` : ''}
          <button class="btn" data-act="back" style="margin-top:14px">Back</button>
        </div>`;
    } else if (this.view === 'room') {
      const r = this.room;
      const me = r.players.find(p => p.pid === r.localPid);
      const row = (p: LobbyPlayer) => `<tr class="${p.pid === r.localPid ? 'me' : ''}" data-pid="${p.pid}"><td>${esc(p.name)}</td>${r.teams ? `<td>${p.side}</td>` : ''}<td>${p.host ? 'host' : p.ready ? 'ready' : '…'}</td></tr>`;
      this.el.innerHTML = `
        <div class="menu panel ol" id="ol-room">
          <h2>${esc(r.title)}</h2>
          ${r.code ? `<div class="ol-codebox"><div class="ol-label">ROOM CODE</div><div class="ol-code" id="ol-roomcode">${esc(r.code)}</div></div>` : ''}
          <table class="ol-players" id="ol-players"><tbody>${r.players.map(row).join('')}</tbody></table>
          <div class="ol-status"><span class="ol-spin"></span><span id="ol-status">${esc(r.status)}${r.secondsLeft >= 0 ? ` · <b id="ol-left">${r.secondsLeft}</b> s` : ''}</span></div>
          ${me && r.teams ? `<div class="ol-join">${(['attackers', 'defenders', 'auto'] as const).map(t => `<button class="btn ${me.team === t ? 'primary' : ''}" data-team="${t}">${t}</button>`).join('')}</div>` : ''}
          ${r.isHost ? '<button class="btn primary" data-act="room-start">Start (bots fill empty slots)</button>' : me ? `<button class="btn" data-act="room-ready">${this.ready ? 'Not ready' : 'Ready'}</button>` : ''}
          <button class="btn" data-act="cancel" style="margin-top:14px">Leave</button>
        </div>`;
    } else if (this.view === 'searching') {
      const link = this.code ? `${location.origin}${location.pathname}?join=${this.code}` : '';
      this.el.innerHTML = `
        <div class="menu panel ol">
          <h2>1v1 Online</h2>
          ${this.code ? `
            <div class="ol-codebox"><div class="ol-label">ROOM CODE</div><div class="ol-code" id="ol-roomcode">${esc(this.code)}</div></div>
            <div class="ol-link"><input readonly id="ol-linkbox" value="${esc(link)}"><button class="btn" data-act="copy">Copy link</button></div>
            <div class="note">Send the code or link to your friend. The match starts as soon as they join.</div>` : ''}
          <div class="ol-status"><span class="ol-spin"></span><span id="ol-status">${esc(this.status)}</span></div>
          <button class="btn" data-act="cancel" style="margin-top:14px">Cancel</button>
        </div>`;
    } else if (this.view === 'results') {
      const r = this.results;
      this.el.innerHTML = `
        <div class="menu panel ol">
          <div class="logo" style="font-size:52px;color:${r.won ? '#5dff9d' : '#ff4d5e'}">${r.won ? 'VICTORY' : 'DEFEAT'}</div>
          <div class="ol-score"><span>${r.mine}</span> – <span>${r.theirs}</span></div>
          <div class="note">vs ${esc(r.opponent)}</div>
          ${r.rematchAsked && !r.rematchSent ? `<div class="ol-status">${esc(r.opponent)} wants a rematch!</div>` : ''}
          ${r.rematchSent ? `<div class="ol-status"><span class="ol-spin"></span>Waiting for ${esc(r.opponent)}…</div>`
            : '<button class="btn primary" data-act="rematch">Rematch</button>'}
          <button class="btn" data-act="leave">Main menu</button>
        </div>`;
    } else if (this.view === 'disconnected') {
      this.el.innerHTML = `
        <div class="menu panel ol">
          <h2>Match ended</h2>
          <div class="note">${esc(this.reason)}</div>
          <button class="btn primary" data-act="leave" style="margin-top:14px">Main menu</button>
        </div>`;
    }
  }

  private onClick = (e: MouseEvent): void => {
    const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
    const team = (e.target as HTMLElement).closest<HTMLElement>('[data-team]')?.dataset.team as TeamChoice | undefined;
    if (team) { this.cb.onRoomTeam?.(team); return; }
    if (!act) return;
    if (act === 'room-quick') this.cb.onRoomQuick?.(this.name);
    else if (act === 'room-create') this.cb.onRoomCreate?.(this.name);
    else if (act === 'room-join') this.cb.onRoomJoin?.(this.name, this.joinCode);
    else if (act === 'room-start') this.cb.onRoomStart?.();
    else if (act === 'room-ready') { this.ready = !this.ready; this.cb.onRoomReady?.(this.ready); this.render(); }
    else if (act === 'quick') {
 this.code = null; this.cb.onQuickMatch(this.name); }
    else if (act === 'create') { this.code = null; this.cb.onCreateRoom(this.name); }
    else if (act === 'join') this.join();
    else if (act === 'cancel') this.cb.onCancel();
    else if (act === 'back') this.cb.onBack();
    else if (act === 'copy') {
      const box = this.el.querySelector<HTMLInputElement>('#ol-linkbox');
      if (box) { box.select(); void navigator.clipboard?.writeText(box.value).catch(() => document.execCommand('copy')); }
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
      if (b) b.textContent = 'Copied!';
    } else if (act === 'rematch') { this.results.rematchSent = true; this.render(); this.cb.onRematch(); }
    else if (act === 'leave') this.cb.onLeave();
  };
}
