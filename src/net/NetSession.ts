/**
 * Online rooms and quick match, serverless (star topology over a NetBackend,
 * host-authoritative). The UI talks only to this API:
 *
 *   const s = NetSession.host(cfg, { name, agent });      // room with a code
 *   const s = NetSession.join('K7QPM', { name, agent });  // join by code
 *   const s = NetSession.quickMatch(cfg, { name, agent }); // search, then host + bots
 *   s.on('players', (list) => …);   // lobby list (side, ready, host)
 *   s.on('status', (text) => …);    // human-readable progress
 *   s.on('search', ({ secondsLeft, found }) => …); // quick-match countdown
 *   s.on('start', (info) => game.startOnline(info)); // roster + GameLink
 *   s.on('error', (text) => …);     // fatal: the session is over
 *   s.setTeam('defenders'); s.setReady(true); s.start() /* host *\/; s.leave();
 *
 * Lobby wire protocol (JSON, `t` = type):
 *   client → host: hello {v,name,agent,skin,team} · team {team} · ready {r} · bye
 *   host → client: welcome {pid,code} · reject {why} · lobby {players,mode,map,left}
 *                  start {mode,map,seed,roster} · bye
 * After 'start' the same connections carry the in-game protocol (sync.ts).
 */
import { MODE_INFO, type GameMode, type MatchConfig, type TeamChoice } from '../core/matchConfig';
import { NetError, type Conn, type Listener, type NetBackend } from './transport';
import { balanceTeams, buildRoster, hasRoom, qmSlotId, QM_SLOTS, roomId, type LobbyPlayer, type RosterSlot } from './lobby';
import { cleanName, rosterName } from './protocol';
import { AGENTS, agentById } from '../data/agents';
import { sanitizeWeaponSkins } from '../data/weaponSkins';

export const NET_VERSION = 3;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 5;
const HELLO_TIMEOUT = 15000;
/** Ms to wait on a quick-match slot that exists but does not answer. */
const SCAN_TIMEOUT = 8000;
const DEFAULT_SEARCH_SECONDS = 20;

/** In-game connection handed to the match on start. Host pid is 0. */
export interface GameLink {
  readonly isHost: boolean;
  readonly localPid: number;
  /** Client: to the host. Host: to `to`, or to every client when omitted. */
  send(msg: object, to?: number): void;
  /** Host: to every client except `except`. */
  broadcast(msg: object, except?: number): void;
  onMessage: ((from: number, msg: unknown) => void) | null;
  /** Host: a client left. Client: the host left (pid 0). */
  onLeave: ((pid: number) => void) | null;
  /** Client pids currently connected (host only). */
  peers(): number[];
  close(): void;
}

export interface StartInfo {
  mode: GameMode;
  mapId: string;
  seed: number;
  roster: RosterSlot[];
  localPid: number;
  isHost: boolean;
  link: GameLink;
}

export interface SessionOptions {
  name: string;
  agent: string;
  /** Agent skin id, shown to the other players. */
  skin?: string;
  /** Weapon skins (weapon id → skin id), shown to the other players. */
  wskins?: Record<string, string> | null;
  team?: TeamChoice;
  backend: NetBackend;
}

type Events = {
  players: LobbyPlayer[];
  status: string;
  search: { secondsLeft: number; found: number };
  start: StartInfo;
  error: string;
};

/** Random room code like "K7QPM". */
export function makeRoomCode(rng: () => number = Math.random): string {
  let s = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) s += CODE_ALPHABET[Math.floor(rng() * CODE_ALPHABET.length)];
  return s;
}

/** Normalises user input to a room code, or null if it cannot be one. */
export function normaliseRoomCode(input: string): string | null {
  const c = input.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return c.length === ROOM_CODE_LENGTH && [...c].every(ch => CODE_ALPHABET.includes(ch)) ? c : null;
}

/** Result of asking a host to let us in. */
type JoinAnswer = { ok: true; pid: number; code: string; early: unknown[] } | { ok: false; why: string };

/** Sends hello and waits for welcome / reject. Messages after welcome are kept in `early`. */
function handshake(conn: Conn, hello: object, timeoutMs = HELLO_TIMEOUT): Promise<JoinAnswer> {
  return new Promise((resolve) => {
    let done = false, welcome: JoinAnswer | null = null;
    const early: unknown[] = [];
    const finish = (a: JoinAnswer) => { if (done) return; done = true; clearTimeout(timer); resolve(a); };
    const timer = setTimeout(() => finish({ ok: false, why: 'timeout' }), timeoutMs);
    conn.onMessage = (raw) => {
      const m = raw as { t?: string; pid?: number; code?: string; why?: string };
      if (welcome) { early.push(raw); return; }
      if (m?.t === 'welcome' && typeof m.pid === 'number') {
        welcome = { ok: true, pid: m.pid, code: String(m.code ?? ''), early };
        // Let messages sent right after welcome land in `early` first.
        queueMicrotask(() => finish(welcome!));
      } else if (m?.t === 'reject') finish({ ok: false, why: String(m.why ?? 'busy') });
    };
    conn.onClose = () => finish(welcome ?? { ok: false, why: 'closed' });
    conn.send(hello);
  });
}

export type SlotSearch =
  | { kind: 'joined'; conn: Conn; answer: Extract<JoinAnswer, { ok: true }>; slot: number }
  | { kind: 'host'; listener: Listener; slot: number };

/**
 * Quick-match slot logic. For each slot id in order: join the lobby there if
 * one answers and has room; if nobody holds the id, claim it and become the
 * host (if someone claims it first, join them instead). Busy / unreachable
 * slots are skipped. Throws when every slot is busy.
 */
export async function searchSlots(backend: NetBackend, ids: readonly string[], hello: object,
  cancelled: () => boolean = () => false, scanTimeout = SCAN_TIMEOUT): Promise<SlotSearch> {
  for (let n = 0; n < ids.length; n++) {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (cancelled()) throw new NetError('closed', 'cancelled');
      let conn: Conn;
      try { conn = await backend.connect(ids[n], scanTimeout); }
      catch (e) {
        if (!(e instanceof NetError) || e.kind !== 'missing') break; // unreachable → next slot
        try { return { kind: 'host', listener: await backend.listen(ids[n]), slot: n }; }
        catch (e2) { if (e2 instanceof NetError && e2.kind === 'taken') continue; throw e2; } // raced: join them
      }
      const answer = await handshake(conn, hello, scanTimeout);
      if (answer.ok) return { kind: 'joined', conn, answer, slot: n };
      conn.close();
      break;
    }
  }
  throw new NetError('closed', 'Matchmaking is full right now — try again in a minute.');
}

// ------------------------------------------------------------------ links

class HostGameLink implements GameLink {
  readonly isHost = true;
  readonly localPid = 0;
  onMessage: ((from: number, msg: unknown) => void) | null = null;
  onLeave: ((pid: number) => void) | null = null;
  constructor(private conns: Map<number, Conn>, private listener: Listener | null) {
    for (const [pid, c] of conns) this.attach(pid, c);
  }
  private attach(pid: number, c: Conn): void {
    c.onMessage = (m) => this.onMessage?.(pid, m);
    c.onClose = () => { if (this.conns.get(pid) === c) { this.conns.delete(pid); this.onLeave?.(pid); } };
  }
  send(msg: object, to?: number): void {
    if (to === undefined) { this.broadcast(msg); return; }
    this.conns.get(to)?.send(msg);
  }
  broadcast(msg: object, except?: number): void { for (const [pid, c] of this.conns) if (pid !== except) c.send(msg); }
  peers(): number[] { return [...this.conns.keys()]; }
  close(): void {
    this.broadcast({ t: 'bye' });
    const conns = [...this.conns.values()];
    this.conns.clear();
    setTimeout(() => { for (const c of conns) c.close(); }, 200);
    this.listener?.close();
  }
}

class ClientGameLink implements GameLink {
  readonly isHost = false;
  onMessage: ((from: number, msg: unknown) => void) | null = null;
  onLeave: ((pid: number) => void) | null = null;
  private left = false;
  constructor(private conn: Conn, readonly localPid: number) {
    conn.onMessage = (m) => {
      if ((m as { t?: string })?.t === 'bye') { this.leave(); return; }
      this.onMessage?.(0, m);
    };
    conn.onClose = () => this.leave();
  }
  private leave(): void { if (this.left) return; this.left = true; this.onLeave?.(0); }
  send(msg: object): void { this.conn.send(msg); }
  broadcast(): void { /* clients only talk to the host */ }
  peers(): number[] { return []; }
  close(): void {
    this.left = true;
    this.conn.send({ t: 'bye' });
    setTimeout(() => this.conn.close(), 200);
  }
}

// ------------------------------------------------------------------ session

export class NetSession {
  isHost = false;
  /** Room code (private rooms) — shareable. */
  code = '';
  localPid = -1;
  players: LobbyPlayer[] = [];
  mode: GameMode;
  mapId: string;
  started = false;
  closed = false;
  /** Fill empty slots with bots at start. Host-set; joiners learn it from 'lobby'. Off = custom teams (3v2, 1v1…). */
  bots = true;
  /** Why the session failed ('missing' = no room with that code). */
  failKind: string | null = null;
  /** Quick match: Date.now() when the host starts automatically (0 = no timer). */
  private deadline = 0;
  private quick = false;
  private searchSeconds = DEFAULT_SEARCH_SECONDS;
  private listener: Listener | null = null;
  private hostConn: Conn | null = null;
  private conns = new Map<number, Conn>();
  private nextPid = 1;
  private timer: ReturnType<typeof setInterval> | null = null;
  private handlers: { [K in keyof Events]?: ((e: Events[K]) => void)[] } = {};
  private myTeam: TeamChoice;

  private constructor(cfg: { mode: GameMode; mapId: string }, private opts: SessionOptions) {
    this.mode = cfg.mode;
    this.mapId = cfg.mapId;
    this.myTeam = opts.team ?? 'auto';
    this.opts.name = cleanName(opts.name);
    if (!agentById(opts.agent)) this.opts.agent = AGENTS[0].id;
  }

  // ---------------------------------------------------------------- factories
  /** Creates a private room; the code arrives in `code` and in a 'status' event. */
  static host(cfg: MatchConfig, opts: SessionOptions): NetSession {
    const s = new NetSession(cfg, opts);
    s.bots = cfg.online?.bots ?? true;
    void s.runHost();
    return s;
  }

  /** Joins a private room by code. */
  static join(code: string, opts: SessionOptions): NetSession {
    const s = new NetSession({ mode: 'spike', mapId: '' }, opts);
    void s.runJoin(code);
    return s;
  }

  /** Searches public lobbies for `cfg.mode` + map; hosts one when none is open. */
  static quickMatch(cfg: MatchConfig, opts: SessionOptions): NetSession {
    const s = new NetSession(cfg, opts);
    s.quick = true;
    s.searchSeconds = cfg.online?.searchSeconds ?? DEFAULT_SEARCH_SECONDS;
    void s.runQuick();
    return s;
  }

  on<K extends keyof Events>(type: K, fn: (e: Events[K]) => void): () => void {
    (this.handlers[type] ??= []).push(fn as never);
    return () => { const l = this.handlers[type]; if (l) l.splice(l.indexOf(fn as never) >>> 0, 1); };
  }
  private emit<K extends keyof Events>(type: K, e: Events[K]): void { for (const fn of this.handlers[type] ?? []) fn(e); }
  private status(text: string): void { this.emit('status', text); }

  private hello(): object {
    return { t: 'hello', v: NET_VERSION, name: this.opts.name, agent: this.opts.agent, skin: this.opts.skin ?? '', wskins: this.opts.wskins ?? null, team: this.myTeam, mode: this.mode, map: this.mapId };
  }

  private fail(text: string): void {
    if (this.closed) return;
    this.emit('error', text);
    this.shutdown();
  }

  private shutdown(): void {
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (!this.started) {
      for (const c of this.conns.values()) { c.send({ t: 'bye' }); c.close(); }
      this.hostConn?.close();
      this.listener?.close();
      this.opts.backend.dispose();
    }
  }

  // ---------------------------------------------------------------- host side
  private async runHost(): Promise<void> {
    this.status('Creating room…');
    for (let tries = 0; tries < 6 && !this.listener; tries++) {
      const code = makeRoomCode();
      try { this.listener = await this.opts.backend.listen(roomId(code)); this.code = code; }
      catch (e) { if (!(e instanceof NetError && e.kind === 'taken')) { this.fail(e instanceof Error ? e.message : String(e)); return; } }
      if (this.closed) { this.listener?.close(); return; }
    }
    if (!this.listener) { this.fail('Could not create a room — try again.'); return; }
    this.becomeHost(this.listener);
    this.status(`Room ${this.code} · share the code — start when everyone is in`);
  }

  private becomeHost(listener: Listener): void {
    this.isHost = true;
    this.localPid = 0;
    this.listener = listener;
    this.players = [{ pid: 0, name: rosterName(this.opts.name, []), agent: this.opts.agent, skin: this.opts.skin ?? '', wskins: this.opts.wskins ?? null, team: this.myTeam, side: 'attackers', ready: true, host: true }];
    listener.onConnection = (c) => this.onVisitor(c);
    this.publish();
  }

  private onVisitor(c: Conn): void {
    let pid = -1;
    const kick = setTimeout(() => { if (pid < 0) c.close(); }, HELLO_TIMEOUT);
    c.onMessage = (raw) => {
      const m = raw as Record<string, unknown>;
      if (!m || typeof m !== 'object') return;
      if (pid < 0) {
        if (m.t !== 'hello') return;
        clearTimeout(kick);
        if (m.v !== NET_VERSION) { c.send({ t: 'reject', why: 'version' }); setTimeout(() => c.close(), 200); return; }
        if (this.started || this.closed) { c.send({ t: 'reject', why: 'started' }); setTimeout(() => c.close(), 200); return; }
        if (!hasRoom(this.players, this.mode)) { c.send({ t: 'reject', why: 'full' }); setTimeout(() => c.close(), 200); return; }
        pid = this.nextPid++;
        this.conns.set(pid, c);
        const team = (['attackers', 'defenders', 'auto'] as const).includes(m.team as TeamChoice) ? m.team as TeamChoice : 'auto';
        this.players.push({ pid, name: rosterName(String(m.name ?? ''), this.players.map(p => p.name)), agent: agentById(String(m.agent)) ? String(m.agent) : AGENTS[0].id, skin: String(m.skin ?? '').slice(0, 40), wskins: sanitizeWeaponSkins(m.wskins), team, side: 'attackers', ready: false, host: false });
        c.send({ t: 'welcome', pid, code: this.code });
        this.publish();
        if (this.quick && !hasRoom(this.players, this.mode)) this.start();
        return;
      }
      const p = this.players.find(x => x.pid === pid);
      if (!p) return;
      if (m.t === 'team' && (['attackers', 'defenders', 'auto'] as const).includes(m.team as TeamChoice)) { p.team = m.team as TeamChoice; this.publish(); }
      else if (m.t === 'ready') { p.ready = !!m.r; this.publish(); }
      else if (m.t === 'bye') c.close();
    };
    c.onClose = () => {
      clearTimeout(kick);
      if (pid < 0 || this.started) return;
      this.conns.delete(pid);
      this.players = this.players.filter(x => x.pid !== pid);
      this.publish();
    };
  }


  /** Host: re-balance and send the lobby to everyone. */
  private publish(): void {
    balanceTeams(this.players, this.mode);
    const left = this.deadline ? Math.max(0, Math.ceil((this.deadline - Date.now()) / 1000)) : -1;
    const msg = { t: 'lobby', mode: this.mode, map: this.mapId, code: this.code, players: this.players, left, bots: this.bots };
    for (const c of this.conns.values()) c.send(msg);
    this.emit('players', this.players.map(p => ({ ...p })));
    if (this.quick) this.emit('search', { secondsLeft: Math.max(0, left), found: this.players.length });
  }

  // ---------------------------------------------------------------- client side
  private async runJoin(code: string): Promise<void> {
    const c = normaliseRoomCode(code);
    if (!c) { this.fail('Enter the 5-character room code your friend sent you.'); return; }
    this.code = c;
    this.status(`Joining room ${c}…`);
    let conn: Conn;
    try { conn = await this.opts.backend.connect(roomId(c)); }
    catch (e) {
      const kind = e instanceof NetError ? e.kind : 'network';
      this.failKind = kind;
      this.fail(kind === 'missing' ? `Room ${c} not found. Check the code, and make sure the host is still in the lobby.`
        : kind === 'unreachable' ? `Found room ${c}, but could not connect to it. Your networks block a direct connection — try again, or swap who hosts.`
        : (e as Error).message);
      return;
    }
    if (this.closed) { conn.close(); return; }
    const a = await handshake(conn, this.hello());
    if (!a.ok) {
      this.fail(a.why === 'full' ? `Room ${c} is full.` : a.why === 'started' ? `Room ${c} has already started.` :
        a.why === 'version' ? 'The host runs a different game version — both refresh the page.' : `Could not join room ${c}.`);
      return;
    }
    this.becomeClient(conn, a);
  }

  private becomeClient(conn: Conn, a: Extract<JoinAnswer, { ok: true }>): void {
    if (this.closed) { conn.close(); return; }
    this.hostConn = conn;
    this.localPid = a.pid;
    if (a.code) this.code = a.code;
    const handle = (raw: unknown) => {
      const m = raw as Record<string, unknown>;
      if (!m || typeof m !== 'object' || this.started) return;
      if (m.t === 'lobby' && Array.isArray(m.players)) {
        this.players = m.players as LobbyPlayer[];
        this.mode = (m.mode as GameMode) in MODE_INFO ? m.mode as GameMode : this.mode;
        this.mapId = String(m.map ?? this.mapId);
        this.bots = m.bots !== false;
        this.emit('players', this.players.map(p => ({ ...p })));
        const left = typeof m.left === 'number' ? m.left : -1;
        if (left >= 0) this.emit('search', { secondsLeft: left, found: this.players.length });
        this.status(left >= 0 ? `Lobby found · ${this.players.length} player${this.players.length === 1 ? '' : 's'} · starting in ${left} s`
          : `In room ${this.code} · waiting for the host to start`);
      } else if (m.t === 'start' && Array.isArray(m.roster)) {
        this.started = true;
        if (this.timer) clearInterval(this.timer);
        const link = new ClientGameLink(conn, this.localPid);
        this.emit('start', { mode: m.mode as GameMode, mapId: String(m.map), seed: Number(m.seed) || 1, roster: m.roster as RosterSlot[], localPid: this.localPid, isHost: false, link });
      } else if (m.t === 'bye') {
        this.fail('The host closed the room.');
      }
    };
    conn.onMessage = handle;
    conn.onClose = () => { if (!this.started) this.fail('Lost the connection to the host.'); };
    for (const m of a.early) handle(m);
  }

  // ---------------------------------------------------------------- quick match
  private async runQuick(): Promise<void> {
    this.status('Connecting to matchmaking…');
    const ids = Array.from({ length: QM_SLOTS }, (_, n) => qmSlotId(this.mode, this.mapId, n));
    let r: SlotSearch;
    try {
      this.status('Looking for players…');
      r = await searchSlots(this.opts.backend, ids, this.hello(), () => this.closed);
    } catch (e) {
      if (!this.closed) this.fail(e instanceof Error ? e.message : String(e));
      return;
    }
    if (this.closed) { if (r.kind === 'joined') r.conn.close(); else r.listener.close(); return; }
    if (r.kind === 'joined') {
      this.status('Lobby found — waiting for more players…');
      this.becomeClient(r.conn, r.answer);
      return;
    }
    this.deadline = Date.now() + this.searchSeconds * 1000;
    this.becomeHost(r.listener);
    this.status(`Searching for players… (${this.searchSeconds} s, then bots fill the rest)`);
    this.timer = setInterval(() => this.tick(), 250);
  }

  /** Quick-match host: countdown, then start with bots. */
  private lastLeft = -1;
  private tick(): void {
    if (!this.isHost || this.started || this.closed || !this.deadline) return;
    const left = Math.max(0, Math.ceil((this.deadline - Date.now()) / 1000));
    if (left !== this.lastLeft) {
      this.lastLeft = left;
      this.publish();
      this.status(`Searching for players… ${this.players.length} found · starting in ${left} s`);
    }
    if (left <= 0) this.start();
  }

  // ---------------------------------------------------------------- actions
  setTeam(team: TeamChoice): void {
    this.myTeam = team;
    if (this.isHost) { const me = this.players.find(p => p.pid === 0); if (me) me.team = team; this.publish(); }
    else this.hostConn?.send({ t: 'team', team });
  }

  /** Host: bot fill on/off (custom-team rooms turn it off). */
  setBots(on: boolean): void {
    if (!this.isHost || this.quick || this.started) return;
    this.bots = on;
    this.publish();
  }

  /** Host: why Start would make an unplayable match (null = OK). Without bots, team modes need someone on each side and FFA needs two players. */
  startBlocker(): string | null {
    if (this.bots || this.quick) return null;
    balanceTeams(this.players, this.mode);
    if (!MODE_INFO[this.mode].teams) return this.players.length < 2 ? 'Without bots you need at least 2 players.' : null;
    const sides = new Set(this.players.map(p => p.side));
    return sides.size < 2 ? 'Without bots each team needs at least one player — pick a side or turn bots on.' : null;
  }

  setReady(ready: boolean): void {
    if (this.isHost) return;
    this.hostConn?.send({ t: 'ready', r: ready });
  }

  /** Host: starts the match now; empty slots are filled with bots. */
  start(seed = Math.floor(Math.random() * 1e9) + 1): void {
    if (!this.isHost || this.started || this.closed) return;
    this.started = true;
    if (this.timer) clearInterval(this.timer);
    balanceTeams(this.players, this.mode);
    let s = seed;
    const rng = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
    const roster = buildRoster(this.players, this.mode, AGENTS.map(a => a.id), rng, this.bots || this.quick);
    const msg = { t: 'start', mode: this.mode, map: this.mapId, seed, roster };
    for (const c of this.conns.values()) c.send(msg);
    const link = new HostGameLink(this.conns, this.listener);
    this.emit('start', { mode: this.mode, mapId: this.mapId, seed, roster, localPid: 0, isHost: true, link });
  }

  /** Leaves the lobby (before start). After start, close the GameLink instead. */
  leave(): void {
    if (this.closed) return;
    if (!this.isHost) this.hostConn?.send({ t: 'bye' });
    this.shutdown();
  }
}
