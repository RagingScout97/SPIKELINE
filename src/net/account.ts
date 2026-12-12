/**
 * Client for the account server (server/app.mjs): log in / register, the
 * profile, username changes, match stats and published maps. The session
 * token is kept in localStorage; with no server configured everyone is a guest.
 */
import { ACCOUNT, ACCOUNT_API_DEFAULT } from '../data/account';

/** Totals for one kind of match. */
export interface StatLine { matches: number; wins: number; kills: number; deaths: number; assists: number; headshots: number }
export type StatKind = 'online' | 'bots';
export interface AccountUser { username: string; created: number; nextRenameAt: number }
export interface MapSummary { id: string; name: string; author: string; created: number; updated: number; downloads: number }
export interface Profile { user: { username: string; created: number }; stats: Record<StatKind, StatLine>; maps: MapSummary[] }
/** One match's totals for the local player. */
export interface MatchReport { kind: StatKind; matchId: string; kills: number; deaths: number; assists: number; headshots: number; won: boolean }

/** A request the server refused; `message` is shown to the player. */
export class AccountError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

/** Kills per death, as shown on the profile (kills when there are no deaths). */
export function kdRatio(s: Pick<StatLine, 'kills' | 'deaths'>): number {
  return s.deaths === 0 ? s.kills : Math.round((s.kills / s.deaths) * 100) / 100;
}

/** Text error for a username, or '' if it may be sent. */
export function usernameProblem(name: string): string {
  if (!ACCOUNT.usernameRe.test(name)) return 'Usernames are 3-16 letters, digits or _';
  if (/^(guest|bot|admin|host|player)\d*$/i.test(name)) return 'That name is reserved';
  return '';
}

/** Text error for a password, or '' if it may be sent. */
export function passwordProblem(pw: string): string {
  if (pw.length < ACCOUNT.passwordMin) return `Passwords need at least ${ACCOUNT.passwordMin} characters`;
  if (pw.length > ACCOUNT.passwordMax) return `Passwords can be at most ${ACCOUNT.passwordMax} characters`;
  return '';
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export class AccountClient {
  /** The signed-in player, or null for a guest. */
  user: AccountUser | null = null;
  private token: string | null;
  private listeners = new Set<() => void>();

  constructor(
    readonly base: string = ACCOUNT_API_DEFAULT,
    private store: Store | null = (() => { try { return localStorage; } catch { return null; } })(),
    private fetchFn: typeof fetch = (...a) => fetch(...a),
  ) {
    this.base = base.replace(/\/+$/, '');
    this.token = store?.getItem(ACCOUNT.storageKey) ?? null;
  }

  /** True if an account server is configured. */
  get available(): boolean { return this.base !== ''; }
  get signedIn(): boolean { return this.user !== null; }
  /** Name shown to other players: the username, or '' for a guest (the room numbers guests). */
  get displayName(): string { return this.user?.username ?? ''; }

  /** Calls `fn` whenever the signed-in user changes. Returns an unsubscribe. */
  onChange(fn: () => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  /** Restores a saved session (call once at start). Returns the profile, or null. */
  async restore(): Promise<Profile | null> {
    if (!this.token || !this.available) return null;
    try { return await this.me(); } catch (e) {
      if (e instanceof AccountError && e.status === 401) this.setSession(null, null);
      return null;
    }
  }

  async register(username: string, password: string): Promise<AccountUser> {
    const out = await this.req<{ token: string; user: AccountUser }>('POST', '/api/register', { username, password });
    this.setSession(out.token, out.user);
    return out.user;
  }

  async login(username: string, password: string): Promise<AccountUser> {
    const out = await this.req<{ token: string; user: AccountUser }>('POST', '/api/login', { username, password });
    this.setSession(out.token, out.user);
    return out.user;
  }

  async logout(): Promise<void> {
    try { await this.req('POST', '/api/logout', {}); } catch { /* signed out locally anyway */ }
    this.setSession(null, null);
  }

  /** The signed-in player's profile (stats and published maps). */
  async me(): Promise<Profile> {
    const out = await this.req<{ user: AccountUser; stats: Profile['stats']; maps: MapSummary[] }>('GET', '/api/me');
    this.user = out.user;
    this.emit();
    return { user: out.user, stats: out.stats, maps: out.maps };
  }

  profile(username: string): Promise<Profile> { return this.req('GET', `/api/profile/${encodeURIComponent(username)}`); }

  async rename(username: string): Promise<AccountUser> {
    const out = await this.req<{ user: AccountUser }>('POST', '/api/username', { username });
    this.user = out.user;
    this.emit();
    return out.user;
  }

  /** Adds a finished match to the profile. No-op for guests. */
  async reportMatch(r: MatchReport): Promise<void> {
    if (!this.signedIn) return;
    await this.req('POST', '/api/stats', r);
  }

  listMaps(page = 0): Promise<{ maps: MapSummary[] }> { return this.req('GET', `/api/maps?page=${page}`); }
  getMap(id: string): Promise<MapSummary & { data: string }> { return this.req('GET', `/api/maps/${encodeURIComponent(id)}`); }
  /** Publishes a map (or updates one of yours when `id` is given). Returns its id. */
  async publishMap(name: string, data: string, id?: string): Promise<string> {
    return (await this.req<{ id: string }>('POST', '/api/maps', { name, data, id })).id;
  }
  async deleteMap(id: string): Promise<void> { await this.req('DELETE', `/api/maps/${encodeURIComponent(id)}`); }

  private setSession(token: string | null, user: AccountUser | null): void {
    this.token = token;
    this.user = user;
    try {
      if (token) this.store?.setItem(ACCOUNT.storageKey, token);
      else this.store?.removeItem(ACCOUNT.storageKey);
    } catch { /* private mode: session lasts this page only */ }
    this.emit();
  }

  private emit(): void { for (const fn of this.listeners) fn(); }

  private async req<T>(method: string, path: string, body?: unknown): Promise<T> {
    if (!this.available) throw new AccountError(0, 'Accounts are not available right now');
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), ACCOUNT.timeoutMs);
    const headers: Record<string, string> = {};
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let res: Response;
    try {
      res = await this.fetchFn(this.base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: ctl.signal });
    } catch {
      throw new AccountError(0, 'Could not reach the account server');
    } finally { clearTimeout(timer); }
    const out = await res.json().catch(() => ({})) as T & { error?: string };
    if (!res.ok) throw new AccountError(res.status, out.error ?? `Request failed (${res.status})`);
    return out;
  }
}
