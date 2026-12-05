/**
 * GET /api/ice -> { iceServers: RTCIceServer[], relay: boolean }
 *
 * Vercel serverless function. Online duels need a TURN relay when either player
 * is behind strict / carrier-grade NAT. Configure ONE of these in the Vercel
 * project's environment variables (never in the repo):
 *
 *   Cloudflare Realtime TURN (free tier):
 *     CF_TURN_KEY_ID, CF_TURN_KEY_API_TOKEN
 *   Metered.ca TURN (free tier):
 *     METERED_DOMAIN (e.g. myapp.metered.live), METERED_API_KEY
 *   Any TURN server with static credentials:
 *     TURN_URLS (comma separated), TURN_USERNAME, TURN_CREDENTIAL
 *
 * With none set, only public STUN servers are returned.
 */
const STUN = { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] };
const TTL_SECONDS = 6 * 60 * 60;

async function cloudflare(env) {
  const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.CF_TURN_KEY_ID}/credentials/generate-ice-servers`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.CF_TURN_KEY_API_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ttl: TTL_SECONDS }),
  });
  if (!r.ok) throw new Error(`cloudflare ${r.status}`);
  const j = await r.json();
  // Cloudflare may return a single object or a list.
  return Array.isArray(j.iceServers) ? j.iceServers : [j.iceServers];
}

async function metered(env) {
  const r = await fetch(`https://${env.METERED_DOMAIN}/api/v1/turn/credentials?apiKey=${encodeURIComponent(env.METERED_API_KEY)}`);
  if (!r.ok) throw new Error(`metered ${r.status}`);
  return await r.json();
}

function staticTurn(env) {
  return [{ urls: env.TURN_URLS.split(',').map((s) => s.trim()).filter(Boolean), username: env.TURN_USERNAME, credential: env.TURN_CREDENTIAL }];
}

export default async function handler(req, res) {
  const env = process.env;
  let turn = [];
  try {
    if (env.CF_TURN_KEY_ID && env.CF_TURN_KEY_API_TOKEN) turn = await cloudflare(env);
    else if (env.METERED_DOMAIN && env.METERED_API_KEY) turn = await metered(env);
    else if (env.TURN_URLS && env.TURN_USERNAME && env.TURN_CREDENTIAL) turn = staticTurn(env);
  } catch (e) {
    console.error('TURN credentials failed:', e && e.message);
    turn = [];
  }
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({ iceServers: [STUN, ...turn], relay: turn.length > 0 });
}
