/**
 * Online matchmaking over WebRTC (PeerJS). The free PeerJS cloud server only
 * brokers the connection; game traffic then flows player-to-player (relayed
 * through PeerJS's TURN servers when a direct path is impossible). No game
 * server is needed, so the game stays a static site.
 *
 * Quick match ("anyone online"): there are SLOT_COUNT well-known lobby ids.
 * A searcher first tries to join each slot; a waiting host answers
 * { t: 'mm', ok: true } to the first visitor and { ok: false } (busy) after.
 * If nobody is waiting, the searcher claims the first free slot and waits,
 * re-scanning lower slots now and then so two simultaneous searchers find each
 * other (the lower slot always stays the host).
 *
 * Private room: the host claims `room-<CODE>`; a friend joins with the code
 * (or the ?join=CODE link).
 */
import Peer, { type DataConnection, type PeerError } from 'peerjs';
import type { NetLink } from './NetLink';
import { getIceServers } from './ice';

const PREFIX = 'spikeline-duel-v1-';
const SLOT_COUNT = 24;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 5;
/**
 * Ms to wait for a connection to a lobby host to open and answer. Across two
 * networks (especially through a TURN relay) ICE can take well over 8 s.
 */
const JOIN_TIMEOUT = 20000;
/** Ms to wait on a quick-match slot whose host never answers (a stale or unreachable host). */
const SCAN_TIMEOUT = 12000;
const RESCAN_MIN = 5000, RESCAN_JITTER = 5000;

type Status = (text: string) => void;

class AbortedError extends Error { constructor() { super('cancelled'); } }

class PeerLink implements NetLink {
  onClose: (() => void) | null = null;
  open = true;
  private handler: ((msg: unknown) => void) | null = null;
  /** Messages that arrive before anyone listens are kept, not dropped. */
  private early: unknown[] = [];
  get onMessage(): ((msg: unknown) => void) | null { return this.handler; }
  set onMessage(fn: ((msg: unknown) => void) | null) {
    this.handler = fn;
    if (fn) for (const m of this.early.splice(0)) fn(m);
  }
  constructor(readonly isHost: boolean, private conn: DataConnection, readonly peer: Peer) {
    conn.on('data', (d) => {
      if (!this.open) return;
      if (this.handler) this.handler(d); else if (this.early.length < 256) this.early.push(d);
    });
    const closed = () => { if (!this.open) return; this.open = false; this.onClose?.(); this.peer.destroy(); };
    conn.on('close', closed);
    conn.on('error', closed);
    peer.on('disconnected', () => { /* signalling lost; the data channel keeps working */ });
  }
  send(msg: object): void { if (this.open) { try { this.conn.send(msg); } catch { /* channel closing */ } } }
  close(): void {
    if (!this.open) return;
    this.open = false;
    try { this.conn.close(); } catch { /* already closed */ }
    setTimeout(() => this.peer.destroy(), 300);
    this.onClose?.();
  }
}

/** A running search/host attempt; `cancel()` stops it and frees its peers. */
export interface Matchmaking {
  readonly result: Promise<NetLink>;
  cancel(): void;
}

async function makePeer(id?: string): Promise<Peer> {
  const iceServers = await getIceServers();
  return new Promise((resolve, reject) => {
    const opts = { debug: 0, config: { iceServers } };
    const peer = id ? new Peer(id, opts) : new Peer(opts);
    const onErr = (e: PeerError<string>) => { peer.destroy(); reject(e); };
    peer.once('open', () => { peer.off('error', onErr); resolve(peer); });
    peer.once('error', onErr);
  });
}

/** Random room code like "K7QPM". */
export function makeRoomCode(): string {
  let s = '';
  const buf = new Uint32Array(CODE_LENGTH);
  crypto.getRandomValues(buf);
  for (const n of buf) s += CODE_ALPHABET[n % CODE_ALPHABET.length];
  return s;
}

/** Normalises user input to a room code, or null if it cannot be one. */
export function normaliseCode(input: string): string | null {
  const c = input.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return c.length === CODE_LENGTH && [...c].every(ch => CODE_ALPHABET.includes(ch)) ? c : null;
}

/** Host side: accept the first connection that opens, turn away the rest. */
function acceptFirst(peer: Peer, onMatched: (conn: DataConnection) => void): void {
  let taken = false;
  peer.on('connection', (conn) => {
    conn.on('open', () => {
      if (taken) { conn.send({ t: 'mm', ok: false }); setTimeout(() => conn.close(), 500); return; }
      taken = true;
      conn.send({ t: 'mm', ok: true });
      onMatched(conn);
    });
  });
}

/** Why a join attempt failed: no such host, host already matched, or no network path. */
export type JoinFailure = 'missing' | 'busy' | 'unreachable';
type JoinResult = { conn: DataConnection } | { fail: JoinFailure };

/**
 * Guest side: connect to `id` and wait for the host's { t: 'mm', ok }. Resolves
 * the open connection, or why it failed.
 */
function tryJoin(peer: Peer, id: string, timeoutMs = JOIN_TIMEOUT): Promise<JoinResult> {
  return new Promise((resolve) => {
    let done = false;
    const conn = peer.connect(id, { reliable: true, serialization: 'json' });
    const finish = (r: JoinResult) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      peer.off('error', onErr);
      conn.off('data', onData);
      if (!('conn' in r)) { try { conn.close(); } catch { /* ignore */ } }
      resolve(r);
    };
    const onErr = (e: PeerError<string>) => { if (e.type === 'peer-unavailable' && e.message.includes(id)) finish({ fail: 'missing' }); };
    const onData = (d: unknown) => {
      const m = d as { t?: string; ok?: boolean };
      if (m && m.t === 'mm') finish(m.ok ? { conn } : { fail: 'busy' });
    };
    // The host exists (no peer-unavailable) but no data channel opened in time:
    // the two networks could not reach each other.
    const timer = setTimeout(() => finish({ fail: 'unreachable' }), timeoutMs);
    peer.on('error', onErr);
    conn.on('data', onData);
    conn.on('close', () => finish({ fail: 'unreachable' }));
    conn.on('error', () => finish({ fail: 'unreachable' }));
  });
}

/** Finds a random opponent among everyone searching right now. */
export function quickMatch(status: Status): Matchmaking {
  let cancelled = false;
  const peers: Peer[] = [];
  const timers: ReturnType<typeof setTimeout>[] = [];
  const check = () => { if (cancelled) throw new AbortedError(); };
  const slotId = (n: number) => `${PREFIX}q-${n}`;

  const result = (async (): Promise<NetLink> => {
    status('Connecting to matchmaking…');
    const client = await makePeer();
    peers.push(client);
    check();

    const scan = async (upTo: number): Promise<NetLink | null> => {
      for (let n = 0; n < upTo; n++) {
        check();
        const r = await tryJoin(client, slotId(n), SCAN_TIMEOUT);
        if ('conn' in r) return new PeerLink(false, r.conn, client);
      }
      return null;
    };

    status('Looking for players…');
    const joined = await scan(SLOT_COUNT);
    if (joined) return joined;
    check();

    // Nobody waiting: claim the first free slot and wait for a visitor.
    let host: Peer | null = null, slot = -1;
    for (let n = 0; n < SLOT_COUNT && !host; n++) {
      check();
      try { host = await makePeer(slotId(n)); slot = n; }
      catch (e) { if ((e as PeerError<string>).type !== 'unavailable-id') throw e; }
    }
    if (!host) throw new Error('Matchmaking is full right now — try again in a minute.');
    peers.push(host);
    status('Waiting for an opponent…');

    return await new Promise<NetLink>((resolve, reject) => {
      let settled = false;
      acceptFirst(host!, (conn) => {
        if (settled) { conn.close(); return; }
        settled = true;
        resolve(new PeerLink(true, conn, host!));
      });
      host!.on('error', (e) => { if (!settled && e.type !== 'peer-unavailable') { settled = true; reject(e); } });
      // Two searchers may each have claimed a slot: the higher one joins the lower.
      const rescan = () => {
        if (settled || cancelled) return;
        void (async () => {
          for (let n = 0; n < slot && !settled; n++) {
            const r = await tryJoin(client, slotId(n), SCAN_TIMEOUT);
            if ('conn' in r && !settled) { settled = true; host!.destroy(); resolve(new PeerLink(false, r.conn, client)); return; }
            if ('conn' in r) r.conn.close();
          }
          timers.push(setTimeout(rescan, RESCAN_MIN + Math.random() * RESCAN_JITTER));
        })();
      };
      timers.push(setTimeout(rescan, RESCAN_MIN + Math.random() * RESCAN_JITTER));
    });
  })();

  // Peers not used by the winning link are freed once matched.
  void result.then((link) => {
    for (const p of peers) if (p !== (link as PeerLink).peer) p.destroy();
  }, () => { for (const p of peers) p.destroy(); });

  return {
    result,
    cancel() {
      cancelled = true;
      for (const t of timers) clearTimeout(t);
      for (const p of peers) p.destroy();
    },
  };
}

/** Creates a private room; `onCode` receives the code to share. */
export function hostRoom(onCode: (code: string) => void, status: Status): Matchmaking {
  let peer: Peer | null = null;
  let cancelled = false;
  const result = (async (): Promise<NetLink> => {
    status('Creating room…');
    for (let tries = 0; tries < 5 && !peer; tries++) {
      const code = makeRoomCode();
      try { peer = await makePeer(`${PREFIX}room-${code}`); onCode(code); }
      catch (e) { if ((e as PeerError<string>).type !== 'unavailable-id') throw e; }
      if (cancelled) { peer?.destroy(); throw new AbortedError(); }
    }
    if (!peer) throw new Error('Could not create a room — try again.');
    status('Waiting for your friend to join…');
    const p = peer;
    return await new Promise<NetLink>((resolve, reject) => {
      acceptFirst(p, (conn) => resolve(new PeerLink(true, conn, p)));
      p.on('error', (e) => { if (e.type !== 'peer-unavailable') reject(e); });
    });
  })();
  return { result, cancel() { cancelled = true; peer?.destroy(); } };
}

/** Joins a friend's private room by code. */
export function joinRoom(code: string, status: Status): Matchmaking {
  let peer: Peer | null = null;
  const result = (async (): Promise<NetLink> => {
    status(`Joining room ${code}…`);
    peer = await makePeer();
    status(`Connecting to room ${code}… (can take up to ${JOIN_TIMEOUT / 1000} s across different networks)`);
    const r = await tryJoin(peer, `${PREFIX}room-${code}`);
    if ('conn' in r) return new PeerLink(false, r.conn, peer);
    peer.destroy();
    throw new Error(joinFailureText(r.fail, code));
  })();
  return { result, cancel() { peer?.destroy(); } };
}

/** User-facing text for a failed room join. */
export function joinFailureText(fail: JoinFailure, code: string): string {
  if (fail === 'missing') return `Room ${code} not found. Check the code, and make sure your friend is still on the "waiting" screen.`;
  if (fail === 'busy') return `Room ${code} already has two players.`;
  return `Found room ${code}, but could not connect to it. Your two networks are blocking a direct connection — try again, or have the other player host instead.`;
}

/** User-facing text for a matchmaking failure. */
export function describeError(e: unknown): string {
  if (e instanceof AbortedError) return '';
  const pe = e as Partial<PeerError<string>>;
  if (pe?.type === 'network' || pe?.type === 'server-error' || pe?.type === 'socket-error')
    return 'Could not reach the matchmaking server. Check your internet connection and try again.';
  if (pe?.type === 'browser-incompatible') return 'This browser does not support online play (WebRTC). Try Chrome, Edge or Firefox.';
  return (e as Error)?.message || 'Something went wrong — try again.';
}
