/**
 * Transport-agnostic connection between the two duel players. The PeerJS
 * implementation lives in PeerMatchmaker.ts; tests use `loopbackPair()` (in
 * memory) and Playwright uses `RelayLink` (messages bridged by the test).
 *
 * Messages are plain JSON objects (see protocol.ts). Callbacks may fire at any
 * time (network events); DuelController buffers them and handles them in its
 * own update, so game state only changes inside the frame.
 *
 * Usage:
 *   const [a, b] = loopbackPair();
 *   b.onMessage = (m) => console.log(m);
 *   a.send({ t: 'pi', ts: 1 });
 */
export interface NetLink {
  /** The host runs the round flow; the guest mirrors it. */
  readonly isHost: boolean;
  /** False once either side closed the connection. */
  readonly open: boolean;
  send(msg: object): void;
  onMessage: ((msg: unknown) => void) | null;
  onClose: (() => void) | null;
  close(): void;
}

class LoopbackLink implements NetLink {
  onMessage: ((msg: unknown) => void) | null = null;
  onClose: (() => void) | null = null;
  open = true;
  other!: LoopbackLink;
  constructor(readonly isHost: boolean) {}
  send(msg: object): void {
    if (!this.open) return;
    // Round-trip through JSON, exactly like the real wire.
    const copy = JSON.parse(JSON.stringify(msg));
    this.other.onMessage?.(copy);
  }
  close(): void {
    if (!this.open) return;
    this.open = false; this.other.open = false;
    this.onClose?.(); this.other.onClose?.();
  }
}

/** Two linked in-memory endpoints (host first). Delivery is synchronous. */
export function loopbackPair(): [NetLink, NetLink] {
  const a = new LoopbackLink(true), b = new LoopbackLink(false);
  a.other = b; b.other = a;
  return [a, b];
}

/**
 * Link bridged by an automated check: outgoing messages go to
 * `window.__netOut(json)`, the check delivers incoming ones by calling
 * `window.__netIn(json)`.
 */
export class RelayLink implements NetLink {
  onMessage: ((msg: unknown) => void) | null = null;
  onClose: (() => void) | null = null;
  open = true;
  constructor(readonly isHost: boolean) {
    (window as unknown as Record<string, unknown>).__netIn = (json: string) => { if (this.open) this.onMessage?.(JSON.parse(json)); };
  }
  send(msg: object): void {
    const out = (window as unknown as { __netOut?: (j: string) => void }).__netOut;
    if (this.open && out) out(JSON.stringify(msg));
  }
  close(): void { if (this.open) { this.open = false; this.onClose?.(); } }
}
