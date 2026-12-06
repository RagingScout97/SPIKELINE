/**
 * NetBackend over WebRTC via the free PeerJS cloud (signalling only; game
 * traffic flows peer-to-peer or through TURN). No game server.
 */
import Peer, { type DataConnection, type PeerError } from 'peerjs';
import { getIceServers } from './ice';
import { BaseConn, NetError, type Conn, type Listener, type NetBackend } from './transport';

/** Ms to wait for a data channel to a host to open (TURN relays can be slow). */
export const CONNECT_TIMEOUT = 20000;

async function makePeer(id?: string): Promise<Peer> {
  const iceServers = await getIceServers();
  return new Promise((resolve, reject) => {
    const opts = { debug: 0, config: { iceServers } };
    const peer = id ? new Peer(id, opts) : new Peer(opts);
    const onErr = (e: PeerError<string>) => {
      peer.destroy();
      if (e.type === 'unavailable-id') reject(new NetError('taken'));
      else if (e.type === 'browser-incompatible') reject(new NetError('network', 'This browser does not support online play (WebRTC). Try Chrome, Edge or Firefox.'));
      else reject(new NetError('network', 'Could not reach the matchmaking server. Check your internet connection and try again.'));
    };
    peer.once('open', () => { peer.off('error', onErr); resolve(peer); });
    peer.once('error', onErr);
  });
}

class PeerConn extends BaseConn {
  constructor(private conn: DataConnection) {
    super();
    conn.on('data', (d) => this.deliver(d));
    conn.on('close', () => this.closed());
    conn.on('error', () => this.closed());
  }
  send(msg: object): void { if (this.open) { try { this.conn.send(msg); } catch { /* channel closing */ } } }
  close(): void {
    if (!this.open) return;
    try { this.conn.close(); } catch { /* already closed */ }
    this.closed();
  }
}

export class PeerBackend implements NetBackend {
  private client: Promise<Peer> | null = null;
  private peers: Peer[] = [];
  private conns: Conn[] = [];

  async listen(id: string): Promise<Listener> {
    const peer = await makePeer(id);
    this.peers.push(peer);
    const l: Listener = {
      id,
      onConnection: null,
      close: () => peer.destroy(),
    };
    peer.on('connection', (dc) => {
      dc.on('open', () => {
        const c = new PeerConn(dc);
        this.conns.push(c);
        if (l.onConnection) l.onConnection(c); else c.close();
      });
    });
    peer.on('disconnected', () => { try { peer.reconnect(); } catch { /* destroyed */ } });
    return l;
  }

  async connect(id: string, timeoutMs = CONNECT_TIMEOUT): Promise<Conn> {
    this.client ??= makePeer().then((p) => { this.peers.push(p); return p; }, (e) => { this.client = null; throw e; });
    const peer = await this.client;
    return new Promise((resolve, reject) => {
      let done = false;
      const dc = peer.connect(id, { reliable: true, serialization: 'json' });
      const finish = (err: NetError | null) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        peer.off('error', onErr);
        if (err) { try { dc.close(); } catch { /* ignore */ } reject(err); return; }
        const c = new PeerConn(dc);
        this.conns.push(c);
        resolve(c);
      };
      const onErr = (e: PeerError<string>) => { if (e.type === 'peer-unavailable' && e.message.includes(id)) finish(new NetError('missing')); };
      const timer = setTimeout(() => finish(new NetError('unreachable')), timeoutMs);
      peer.on('error', onErr);
      dc.on('open', () => finish(null));
      dc.on('error', () => finish(new NetError('unreachable')));
    });
  }

  dispose(): void {
    for (const c of this.conns) c.close();
    const peers = this.peers.splice(0);
    setTimeout(() => { for (const p of peers) p.destroy(); }, 300);
    this.client = null;
  }
}
