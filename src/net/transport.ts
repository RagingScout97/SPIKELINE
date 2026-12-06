/**
 * Transport for online rooms (star topology: every client talks only to the
 * host). A `NetBackend` can claim a well-known id (`listen`) and open
 * connections to an id (`connect`). Three implementations:
 *  - PeerBackend (peerBackend.ts): WebRTC through the free PeerJS cloud.
 *  - MemoryNet (here): in-memory hub for unit tests, no network.
 *  - RelayBackend (here): messages bridged by a Playwright check (?net=loopback),
 *    so two browser contexts can play without the internet.
 *
 * Messages are plain JSON objects; every implementation JSON-copies them.
 */

export type NetErrorKind = 'taken' | 'missing' | 'unreachable' | 'network' | 'closed';

export class NetError extends Error {
  constructor(readonly kind: NetErrorKind, message: string = kind) { super(message); }
}

export interface Conn {
  readonly open: boolean;
  send(msg: object): void;
  /** Messages that arrive before a handler is set are kept until one is. */
  onMessage: ((msg: unknown) => void) | null;
  onClose: (() => void) | null;
  close(): void;
}

export interface Listener {
  readonly id: string;
  onConnection: ((c: Conn) => void) | null;
  /** Stops accepting and frees the id (open connections stay open). */
  close(): void;
}

export interface NetBackend {
  /** Claims `id`; rejects NetError('taken') when someone already holds it. */
  listen(id: string): Promise<Listener>;
  /** Opens a connection to `id`; rejects NetError('missing' | 'unreachable'). */
  connect(id: string, timeoutMs?: number): Promise<Conn>;
  /** Closes everything this backend opened. */
  dispose(): void;
}

/** Conn base: buffers early messages, notifies close once. */
export abstract class BaseConn implements Conn {
  open = true;
  onClose: (() => void) | null = null;
  private handler: ((msg: unknown) => void) | null = null;
  private early: unknown[] = [];
  get onMessage(): ((msg: unknown) => void) | null { return this.handler; }
  set onMessage(fn: ((msg: unknown) => void) | null) {
    this.handler = fn;
    if (fn) for (const m of this.early.splice(0)) { if (this.handler !== fn) break; fn(m); }
  }
  /** Implementations call this for every incoming message. */
  deliver(msg: unknown): void {
    if (!this.open) return;
    if (this.handler) this.handler(msg); else if (this.early.length < 512) this.early.push(msg);
  }
  /** Implementations call this when the other side went away. */
  closed(): void {
    if (!this.open) return;
    this.open = false;
    this.onClose?.();
  }
  abstract send(msg: object): void;
  abstract close(): void;
}

// ------------------------------------------------------------------ in-memory

class MemConn extends BaseConn {
  other!: MemConn;
  send(msg: object): void {
    if (!this.open) return;
    const copy = JSON.parse(JSON.stringify(msg));
    const o = this.other;
    queueMicrotask(() => o.deliver(copy));
  }
  close(): void {
    if (!this.open) return;
    const o = this.other;
    this.closed();
    queueMicrotask(() => o.closed());
  }
}

/**
 * In-memory "internet": ids are claimed on the hub, connections deliver
 * asynchronously (microtasks), like the real thing.
 *
 *   const net = new MemoryNet();
 *   const a = net.backend(), b = net.backend();
 *   const l = await a.listen('room'); l.onConnection = (c) => …;
 *   const c = await b.connect('room');
 */
export class MemoryNet {
  readonly listeners = new Map<string, MemListener>();
  backend(): NetBackend { return new MemBackend(this); }
}

class MemListener implements Listener {
  onConnection: ((c: Conn) => void) | null = null;
  constructor(readonly id: string, private net: MemoryNet) {}
  close(): void { if (this.net.listeners.get(this.id) === this) this.net.listeners.delete(this.id); }
}

class MemBackend implements NetBackend {
  private owned: MemListener[] = [];
  private conns: Conn[] = [];
  constructor(private net: MemoryNet) {}
  async listen(id: string): Promise<Listener> {
    await Promise.resolve();
    if (this.net.listeners.has(id)) throw new NetError('taken');
    const l = new MemListener(id, this.net);
    this.net.listeners.set(id, l);
    this.owned.push(l);
    return l;
  }
  async connect(id: string): Promise<Conn> {
    await Promise.resolve();
    const l = this.net.listeners.get(id);
    if (!l) throw new NetError('missing');
    const a = new MemConn(), b = new MemConn();
    a.other = b; b.other = a;
    this.conns.push(a);
    queueMicrotask(() => { if (l.onConnection) l.onConnection(b); else b.close(); });
    return a;
  }
  dispose(): void {
    for (const l of this.owned) l.close();
    for (const c of this.conns) c.close();
  }
}

// ------------------------------------------------------------------ relay (Playwright)

type RelayIn =
  | { op: 'listened'; id: string; ok: boolean }
  | { op: 'connected'; ref: number; cid: number; ok: boolean }
  | { op: 'incoming'; id: string; cid: number }
  | { op: 'msg'; cid: number; data: unknown }
  | { op: 'closed'; cid: number };

class RelayConn extends BaseConn {
  constructor(private backend: RelayBackend, readonly cid: number) { super(); }
  send(msg: object): void { if (this.open) this.backend.out({ op: 'msg', cid: this.cid, data: msg }); }
  close(): void { if (!this.open) return; this.backend.out({ op: 'close', cid: this.cid }); this.closed(); }
}

/**
 * Backend bridged by an automated check: the page calls
 * `window.__relayOut(json)`; the check routes and answers with
 * `window.__relayIn(json)`. The check plays the role of the signalling server
 * and the wire (see tests/integration/online-rooms.spec.ts).
 */
export class RelayBackend implements NetBackend {
  private conns = new Map<number, RelayConn>();
  private listeners = new Map<string, Listener & { onConnection: ((c: Conn) => void) | null }>();
  private pendingListen = new Map<string, (ok: boolean) => void>();
  private pendingConnect = new Map<number, (cid: number, ok: boolean) => void>();
  private ref = 0;

  constructor() {
    (window as unknown as Record<string, unknown>).__relayIn = (json: string) => this.receive(JSON.parse(json) as RelayIn);
  }

  out(m: object): void {
    const fn = (window as unknown as { __relayOut?: (j: string) => void }).__relayOut;
    if (fn) fn(JSON.stringify(m));
  }

  private receive(m: RelayIn): void {
    if (m.op === 'listened') { this.pendingListen.get(m.id)?.(m.ok); this.pendingListen.delete(m.id); }
    else if (m.op === 'connected') { this.pendingConnect.get(m.ref)?.(m.cid, m.ok); this.pendingConnect.delete(m.ref); }
    else if (m.op === 'incoming') {
      const l = this.listeners.get(m.id);
      const c = new RelayConn(this, m.cid);
      this.conns.set(m.cid, c);
      if (l?.onConnection) l.onConnection(c); else c.close();
    } else if (m.op === 'msg') this.conns.get(m.cid)?.deliver(m.data);
    else if (m.op === 'closed') { this.conns.get(m.cid)?.closed(); this.conns.delete(m.cid); }
  }

  listen(id: string): Promise<Listener> {
    return new Promise((resolve, reject) => {
      this.pendingListen.set(id, (ok) => {
        if (!ok) { reject(new NetError('taken')); return; }
        const l = { id, onConnection: null as ((c: Conn) => void) | null, close: () => { this.listeners.delete(id); this.out({ op: 'unlisten', id }); } };
        this.listeners.set(id, l);
        resolve(l);
      });
      this.out({ op: 'listen', id });
    });
  }

  connect(id: string): Promise<Conn> {
    return new Promise((resolve, reject) => {
      const ref = ++this.ref;
      this.pendingConnect.set(ref, (cid, ok) => {
        if (!ok) { reject(new NetError('missing')); return; }
        const c = new RelayConn(this, cid);
        this.conns.set(cid, c);
        resolve(c);
      });
      this.out({ op: 'connect', id, ref });
    });
  }

  dispose(): void {
    for (const c of this.conns.values()) c.close();
    for (const l of [...this.listeners.values()]) l.close();
  }
}
