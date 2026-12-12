/**
 * SPIKELINE account server: accounts, sessions, profile stats and published
 * maps, in one SQLite file. Plain Node (node:http, node:sqlite, node:crypto),
 * no packages, so it runs the same on a PC, a phone (Termux) or a VM.
 *
 * createApp() returns the request handler and the database, so tests drive it
 * without a network; index.mjs puts it on a port.
 */
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import {
  usernameError, passwordError, nextRenameAt, SESSION_TTL_MS, MAX_MAPS_PER_USER, MAX_MAP_BYTES,
  MAP_NAME_RE, STAT_KINDS, STAT_MIN_GAP_MS, STAT_MAX_PER_MATCH,
} from './rules.mjs';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL,
  uname_lc TEXT NOT NULL UNIQUE,
  pw_hash TEXT NOT NULL,
  created INTEGER NOT NULL,
  name_changes INTEGER NOT NULL DEFAULT 0,
  name_changed_at INTEGER
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS stats (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  matches INTEGER NOT NULL DEFAULT 0,
  wins INTEGER NOT NULL DEFAULT 0,
  kills INTEGER NOT NULL DEFAULT 0,
  deaths INTEGER NOT NULL DEFAULT 0,
  assists INTEGER NOT NULL DEFAULT 0,
  headshots INTEGER NOT NULL DEFAULT 0,
  last_report INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, kind)
);
CREATE TABLE IF NOT EXISTS match_reports (
  user_id INTEGER NOT NULL,
  match_id TEXT NOT NULL,
  PRIMARY KEY (user_id, match_id)
);
CREATE TABLE IF NOT EXISTS maps (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  data TEXT NOT NULL,
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL,
  downloads INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS maps_by_user ON maps(user_id);
CREATE INDEX IF NOT EXISTS maps_by_updated ON maps(updated);
`;

/** Requests allowed per IP per window, for the endpoints that guess passwords or make accounts. */
const LIMITS = { login: { max: 20, windowMs: 10 * 60 * 1000 }, register: { max: 5, windowMs: 60 * 60 * 1000 } };
const MAX_BODY = MAX_MAP_BYTES + 4096;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function hashPassword(pw) {
  const salt = randomBytes(16);
  const key = scryptSync(pw, salt, 64);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

function checkPassword(pw, stored) {
  const [alg, salt, key] = String(stored).split('$');
  if (alg !== 'scrypt' || !salt || !key) return false;
  const want = Buffer.from(key, 'base64');
  const got = scryptSync(pw, Buffer.from(salt, 'base64'), want.length);
  return timingSafeEqual(got, want);
}

const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const int = (v) => (Number.isInteger(v) && v >= 0 && v <= STAT_MAX_PER_MATCH ? v : null);

/** Public STUN servers, always part of the ICE list. */
const STUN = { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] };
/** TURN credentials last this long; the list is re-minted after ICE_CACHE_MS. */
const TURN_TTL_S = 24 * 60 * 60;
const ICE_CACHE_MS = 60 * 60 * 1000;

/**
 * @param {{ dbPath?: string, now?: () => number, origins?: string[],
 *   turn?: { keyId: string, token: string }, fetchFn?: typeof fetch }} opts
 *   turn: a Cloudflare Realtime TURN key; /api/ice then hands out relay
 *   credentials (one shared, short-lived set, re-minted every hour).
 */
export function createApp(opts = {}) {
  const now = opts.now ?? Date.now;
  const origins = new Set(opts.origins ?? []);
  const db = new DatabaseSync(opts.dbPath ?? ':memory:');
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  const hits = new Map(); // `${kind}:${ip}` -> timestamps
  const fetchFn = opts.fetchFn ?? fetch;
  let iceCache = null; // { at, list }

  /** STUN plus (when a TURN key is set) Cloudflare TURN credentials. */
  async function iceServers() {
    if (!opts.turn) return { iceServers: [STUN], relay: false };
    if (iceCache && now() - iceCache.at < ICE_CACHE_MS) return iceCache.body;
    try {
      const r = await fetchFn(`https://rtc.live.cloudflare.com/v1/turn/keys/${opts.turn.keyId}/credentials/generate-ice-servers`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${opts.turn.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttl: TURN_TTL_S }),
      });
      if (!r.ok) throw new Error(`cloudflare ${r.status}`);
      const j = await r.json();
      const turn = Array.isArray(j.iceServers) ? j.iceServers : [j.iceServers];
      const body = { iceServers: [STUN, ...turn], relay: true };
      iceCache = { at: now(), body };
      return body;
    } catch (e) {
      console.error('TURN credentials failed:', e.message);
      return iceCache?.body ?? { iceServers: [STUN], relay: false };
    }
  }

  const q = {
    userByLc: db.prepare('SELECT * FROM users WHERE uname_lc = ?'),
    userById: db.prepare('SELECT * FROM users WHERE id = ?'),
    addUser: db.prepare('INSERT INTO users (username, uname_lc, pw_hash, created) VALUES (?, ?, ?, ?)'),
    rename: db.prepare('UPDATE users SET username = ?, uname_lc = ?, name_changes = name_changes + 1, name_changed_at = ? WHERE id = ?'),
    addSession: db.prepare('INSERT INTO sessions (token_hash, user_id, expires) VALUES (?, ?, ?)'),
    session: db.prepare('SELECT user_id, expires FROM sessions WHERE token_hash = ?'),
    dropSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
    dropExpired: db.prepare('DELETE FROM sessions WHERE expires < ?'),
    stats: db.prepare('SELECT kind, matches, wins, kills, deaths, assists, headshots, last_report FROM stats WHERE user_id = ?'),
    addReport: db.prepare('INSERT OR IGNORE INTO match_reports (user_id, match_id) VALUES (?, ?)'),
    addStats: db.prepare(`INSERT INTO stats (user_id, kind, matches, wins, kills, deaths, assists, headshots, last_report)
      VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (user_id, kind) DO UPDATE SET matches = matches + 1, wins = wins + excluded.wins,
        kills = kills + excluded.kills, deaths = deaths + excluded.deaths, assists = assists + excluded.assists,
        headshots = headshots + excluded.headshots, last_report = excluded.last_report`),
    countMaps: db.prepare('SELECT COUNT(*) AS n FROM maps WHERE user_id = ?'),
    addMap: db.prepare('INSERT INTO maps (id, user_id, name, data, created, updated) VALUES (?, ?, ?, ?, ?, ?)'),
    updateMap: db.prepare('UPDATE maps SET name = ?, data = ?, updated = ? WHERE id = ? AND user_id = ?'),
    map: db.prepare('SELECT m.id, m.name, m.data, m.created, m.updated, m.downloads, m.user_id, u.username AS author FROM maps m JOIN users u ON u.id = m.user_id WHERE m.id = ?'),
    bumpDownloads: db.prepare('UPDATE maps SET downloads = downloads + 1 WHERE id = ?'),
    dropMap: db.prepare('DELETE FROM maps WHERE id = ? AND user_id = ?'),
    listMaps: db.prepare(`SELECT m.id, m.name, m.created, m.updated, m.downloads, u.username AS author
      FROM maps m JOIN users u ON u.id = m.user_id ORDER BY m.updated DESC LIMIT ? OFFSET ?`),
    listUserMaps: db.prepare(`SELECT m.id, m.name, m.created, m.updated, m.downloads, u.username AS author
      FROM maps m JOIN users u ON u.id = m.user_id WHERE m.user_id = ? ORDER BY m.updated DESC`),
  };

  function limit(kind, ip) {
    const { max, windowMs } = LIMITS[kind];
    const key = `${kind}:${ip}`;
    const t = now();
    const list = (hits.get(key) ?? []).filter((x) => t - x < windowMs);
    if (list.length >= max) throw new HttpError(429, 'Too many attempts, try again later');
    list.push(t);
    hits.set(key, list);
  }

  function newSession(userId) {
    const token = randomBytes(32).toString('base64url');
    q.addSession.run(sha256(token), userId, now() + SESSION_TTL_MS);
    return token;
  }

  function authUser(req, required = true) {
    const m = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '');
    const s = m ? q.session.get(sha256(m[1])) : null;
    const user = s && s.expires > now() ? q.userById.get(s.user_id) : null;
    if (!user && required) throw new HttpError(401, 'Please log in again');
    return user ?? null;
  }

  function statsOf(userId) {
    const out = {};
    for (const k of STAT_KINDS) out[k] = { matches: 0, wins: 0, kills: 0, deaths: 0, assists: 0, headshots: 0 };
    for (const r of q.stats.all(userId)) {
      const { kind, last_report: _, ...rest } = r;
      if (out[kind]) out[kind] = { ...rest };
    }
    return out;
  }

  const publicUser = (u) => ({
    username: u.username,
    created: u.created,
    nextRenameAt: nextRenameAt(u.name_changes, u.name_changed_at),
  });

  const routes = {
    'POST /api/register': (req, body) => {
      limit('register', req.ip);
      const err = usernameError(body.username) ?? passwordError(body.password);
      if (err) throw new HttpError(400, err);
      if (q.userByLc.get(body.username.toLowerCase())) throw new HttpError(409, 'That username is taken');
      const { lastInsertRowid } = q.addUser.run(body.username, body.username.toLowerCase(), hashPassword(body.password), now());
      const user = q.userById.get(Number(lastInsertRowid));
      return { token: newSession(user.id), user: publicUser(user) };
    },
    'POST /api/login': (req, body) => {
      limit('login', req.ip);
      const user = typeof body.username === 'string' ? q.userByLc.get(body.username.toLowerCase()) : null;
      if (!user || typeof body.password !== 'string' || !checkPassword(body.password, user.pw_hash)) {
        throw new HttpError(401, 'Wrong username or password');
      }
      q.dropExpired.run(now());
      return { token: newSession(user.id), user: publicUser(user) };
    },
    'POST /api/logout': (req) => {
      const m = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '');
      if (m) q.dropSession.run(sha256(m[1]));
      return { ok: true };
    },
    'GET /api/me': (req) => {
      const user = authUser(req);
      return { user: publicUser(user), stats: statsOf(user.id), maps: q.listUserMaps.all(user.id) };
    },
    'POST /api/username': (req, body) => {
      const user = authUser(req);
      const err = usernameError(body.username);
      if (err) throw new HttpError(400, err);
      const wait = nextRenameAt(user.name_changes, user.name_changed_at);
      if (wait > now()) throw new HttpError(429, 'You changed your name recently');
      const lc = body.username.toLowerCase();
      const holder = q.userByLc.get(lc);
      if (holder && holder.id !== user.id) throw new HttpError(409, 'That username is taken');
      if (body.username === user.username) throw new HttpError(400, 'That is already your name');
      q.rename.run(body.username, lc, now(), user.id);
      return { user: publicUser(q.userById.get(user.id)) };
    },
    'POST /api/stats': (req, body) => {
      const user = authUser(req);
      if (!STAT_KINDS.includes(body.kind)) throw new HttpError(400, 'Unknown match kind');
      if (typeof body.matchId !== 'string' || !/^[A-Za-z0-9_-]{8,40}$/.test(body.matchId)) throw new HttpError(400, 'Bad match id');
      const v = [body.kills, body.deaths, body.assists ?? 0, body.headshots ?? 0].map(int);
      if (v.some((x) => x === null) || v[3] > v[0]) throw new HttpError(400, 'Bad match totals');
      const row = q.stats.all(user.id).find((r) => r.kind === body.kind);
      if (row && now() - row.last_report < STAT_MIN_GAP_MS) throw new HttpError(429, 'Match reported too soon');
      if (q.addReport.run(user.id, body.matchId).changes === 0) return { stats: statsOf(user.id), duplicate: true };
      q.addStats.run(user.id, body.kind, body.won ? 1 : 0, v[0], v[1], v[2], v[3], now());
      return { stats: statsOf(user.id) };
    },
    'GET /api/maps': (_req, _body, url) => {
      const page = Math.max(0, Math.min(1000, Number(url.searchParams.get('page')) || 0));
      return { maps: q.listMaps.all(50, page * 50) };
    },
    'POST /api/maps': (req, body) => {
      const user = authUser(req);
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (!MAP_NAME_RE.test(name)) throw new HttpError(400, 'Map names are 1-32 letters, digits or spaces');
      if (typeof body.data !== 'string' || Buffer.byteLength(body.data) > MAX_MAP_BYTES) throw new HttpError(400, 'Map file too big');
      try { JSON.parse(body.data); } catch { throw new HttpError(400, 'Map file is not valid'); }
      const t = now();
      if (typeof body.id === 'string' && body.id) {
        if (q.updateMap.run(name, body.data, t, body.id, user.id).changes === 0) throw new HttpError(404, 'No such map of yours');
        return { id: body.id };
      }
      if (q.countMaps.get(user.id).n >= MAX_MAPS_PER_USER) throw new HttpError(400, `You can publish at most ${MAX_MAPS_PER_USER} maps`);
      const id = randomBytes(6).toString('base64url');
      q.addMap.run(id, user.id, name, body.data, t, t);
      return { id };
    },
  };

  /** Routes with an id in the path. */
  function dynamic(req, method, path) {
    let m = /^\/api\/maps\/([A-Za-z0-9_-]{1,16})$/.exec(path);
    if (m && method === 'GET') {
      const map = q.map.get(m[1]);
      if (!map) throw new HttpError(404, 'No such map');
      q.bumpDownloads.run(m[1]);
      const { user_id: _, ...rest } = map;
      return rest;
    }
    if (m && method === 'DELETE') {
      const user = authUser(req);
      if (q.dropMap.run(m[1], user.id).changes === 0) throw new HttpError(404, 'No such map of yours');
      return { ok: true };
    }
    m = /^\/api\/profile\/([A-Za-z0-9_]{1,16})$/.exec(path);
    if (m && method === 'GET') {
      const user = q.userByLc.get(m[1].toLowerCase());
      if (!user) throw new HttpError(404, 'No such player');
      return { user: { username: user.username, created: user.created }, stats: statsOf(user.id), maps: q.listUserMaps.all(user.id) };
    }
    return undefined;
  }

  function cors(req, res) {
    const origin = req.headers.origin;
    if (origin && (origins.has(origin) || origins.has('*'))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      res.setHeader('Access-Control-Max-Age', '600');
    }
  }

  /** Runs one request: returns [status, json]. Used directly by tests. */
  function call(method, path, { body = {}, headers = {}, ip = 'local' } = {}) {
    const req = { headers, ip };
    const url = new URL(path, 'http://x');
    try {
      const fn = routes[`${method} ${url.pathname}`];
      const out = fn ? fn(req, body ?? {}, url) : dynamic(req, method, url.pathname);
      if (out === undefined) return [404, { error: 'Not found' }];
      return [200, out];
    } catch (e) {
      if (e instanceof HttpError) return [e.status, { error: e.message }];
      console.error(e);
      return [500, { error: 'Server error' }];
    }
  }

  /** node:http handler. */
  function handle(req, res) {
    cors(req, res);
    if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { res.writeHead(413, { 'Content-Type': 'application/json' }).end('{"error":"Too big"}'); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (res.writableEnded) return;
      let body = {};
      if (chunks.length) {
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { body = null; }
        if (!body || typeof body !== 'object') { res.writeHead(400, { 'Content-Type': 'application/json' }).end('{"error":"Bad JSON"}'); return; }
      }
      // Behind Cloudflare Tunnel the client's address is in CF-Connecting-IP.
      const ip = String(req.headers['cf-connecting-ip'] ?? req.socket.remoteAddress ?? 'unknown');
      if (req.method === 'GET' && (req.url ?? '').split('?')[0] === '/api/ice') {
        iceServers().then((out) => res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(out)));
        return;
      }
      const [status, out] = call(req.method ?? 'GET', req.url ?? '/', { body, headers: req.headers, ip });
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(out));
    });
  }

  return { handle, call, db, iceServers };
}
