import { ACCOUNT_API_DEFAULT } from '../data/account';
/**
 * ICE servers for WebRTC. Two players on different networks need STUN to find
 * their public addresses, and — behind strict / carrier-grade NAT (common on
 * mobile and many home ISPs) — a TURN relay, or the connection never opens.
 *
 * PeerJS's built-in TURN servers are not reliable, so the account server
 * (the phone, server/app.mjs) serves the list from `/api/ice`, with
 * short-lived Cloudflare TURN credentials; TURN over TLS on port 443 gets
 * through office firewalls that block peer-to-peer traffic. If that endpoint is missing
 * or slow, public STUN servers are used: fine for most home networks, not for
 * all of them.
 */

/** Public STUN servers (address discovery only — no relaying). */
export const FALLBACK_ICE: RTCIceServer[] = [
  { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
];

/** Page query (absent outside a browser, e.g. unit tests). */
const params = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);

/** The account server (or `?api=`) mints TURN relay credentials (server/app.mjs, /api/ice). */
const apiBase = (params.get('api') ?? ACCOUNT_API_DEFAULT).replace(/\/+$/, '');
const ICE_ENDPOINT = apiBase ? `${apiBase}/api/ice` : '/api/ice';

/**
 * WebRTC options for new peers. `?relay=1` (checks) allows only TURN-relayed
 * routes, which proves the relay works without needing a strict network.
 */
export async function peerConfig(): Promise<RTCConfiguration> {
  const iceServers = await getIceServers();
  return params.get('relay') === '1' ? { iceServers, iceTransportPolicy: 'relay' } : { iceServers };
}
const ICE_FETCH_TIMEOUT_MS = 4000;

let cached: Promise<RTCIceServer[]> | null = null;

/** True if `x` looks like an RTCIceServer list. */
function isIceList(x: unknown): x is RTCIceServer[] {
  return Array.isArray(x) && x.length > 0 && x.every((s) => {
    const u = (s as RTCIceServer | null)?.urls;
    return typeof u === 'string' || (Array.isArray(u) && u.every((v) => typeof v === 'string'));
  });
}

/** ICE servers for new peers: the site's list (with TURN) or the STUN fallback. Cached per page. */
export function getIceServers(fetchFn: typeof fetch = fetch): Promise<RTCIceServer[]> {
  cached ??= (async () => {
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), ICE_FETCH_TIMEOUT_MS);
      const res = await fetchFn(ICE_ENDPOINT, { signal: ctl.signal, cache: 'no-store' });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`ice ${res.status}`);
      const body = await res.json() as { iceServers?: unknown };
      if (!isIceList(body.iceServers)) throw new Error('bad ice list');
      return body.iceServers;
    } catch {
      cached = null; // try again next time
      return FALLBACK_ICE;
    }
  })();
  return cached;
}

/** True if the list includes at least one TURN relay. */
export function hasRelay(servers: RTCIceServer[]): boolean {
  return servers.some((s) => (Array.isArray(s.urls) ? s.urls : [s.urls]).some((u) => /^turns?:/.test(u)));
}
