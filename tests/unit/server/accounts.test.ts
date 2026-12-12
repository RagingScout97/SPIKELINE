import { describe, it, expect } from 'vitest';
// @ts-expect-error plain JS server module
import { createApp } from '../../../server/app.mjs';
// @ts-expect-error plain JS server module
import { nextRenameAt } from '../../../server/rules.mjs';

const DAY = 24 * 60 * 60 * 1000;

type Call = (method: string, path: string, o?: { body?: unknown; headers?: Record<string, string>; ip?: string }) => [number, any];

function setup() {
  let t = 1_700_000_000_000;
  const app = createApp({ now: () => t });
  const call: Call = app.call;
  const advance = (ms: number) => { t += ms; };
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const register = (username: string, password = 'hunter2hunter2') => {
    const [s, out] = call('POST', '/api/register', { body: { username, password }, ip: username });
    expect(s).toBe(200);
    return out.token as string;
  };
  return { call, advance, auth, register };
}

describe('accounts', () => {
  it('registers, logs in and returns the profile', () => {
    const { call, auth, register } = setup();
    register('Alpha');
    const [s, out] = call('POST', '/api/login', { body: { username: 'alpha', password: 'hunter2hunter2' } });
    expect(s).toBe(200);
    const [, me] = call('GET', '/api/me', { headers: auth(out.token) });
    expect(me.user.username).toBe('Alpha');
    expect(me.stats.online.kills).toBe(0);
  });

  it('rejects taken names ignoring case, bad names and short passwords', () => {
    const { call, register } = setup();
    register('Alpha');
    expect(call('POST', '/api/register', { body: { username: 'ALPHA', password: 'longenough' } })[0]).toBe(409);
    expect(call('POST', '/api/register', { body: { username: 'a b', password: 'longenough' } })[0]).toBe(400);
    expect(call('POST', '/api/register', { body: { username: 'Guest3', password: 'longenough' } })[0]).toBe(400);
    expect(call('POST', '/api/register', { body: { username: 'Bravo', password: 'short' } })[0]).toBe(400);
  });

  it('refuses a wrong password and an unknown session', () => {
    const { call, register } = setup();
    register('Alpha');
    expect(call('POST', '/api/login', { body: { username: 'Alpha', password: 'nope-nope-nope' } })[0]).toBe(401);
    expect(call('GET', '/api/me', { headers: { authorization: 'Bearer forged' } })[0]).toBe(401);
  });

  it('logs out by ending the session', () => {
    const { call, auth, register } = setup();
    const token = register('Alpha');
    call('POST', '/api/logout', { headers: auth(token) });
    expect(call('GET', '/api/me', { headers: auth(token) })[0]).toBe(401);
  });

  it('rate-limits password guessing per address', () => {
    const { call, register } = setup();
    register('Alpha');
    let last = 0;
    for (let i = 0; i < 25; i++) last = call('POST', '/api/login', { body: { username: 'Alpha', password: `guess${i}xxxx` }, ip: '9.9.9.9' })[0];
    expect(last).toBe(429);
  }, 30_000); // 25 scrypt hashes: slow on a busy machine
});

describe('username changes', () => {
  it('waits 0, then 1 day, 3 days and 15 days between changes', () => {
    expect(nextRenameAt(0, 0)).toBe(0);
    expect(nextRenameAt(1, 100)).toBe(100 + DAY);
    expect(nextRenameAt(2, 100)).toBe(100 + 3 * DAY);
    expect(nextRenameAt(3, 100)).toBe(100 + 15 * DAY);
    expect(nextRenameAt(9, 100)).toBe(100 + 15 * DAY);
  });

  it('enforces the cooldown on the server', () => {
    const { call, advance, auth, register } = setup();
    const h = auth(register('Alpha'));
    expect(call('POST', '/api/username', { body: { username: 'Alpha2' }, headers: h })[0]).toBe(200);
    expect(call('POST', '/api/username', { body: { username: 'Alpha3' }, headers: h })[0]).toBe(429);
    advance(DAY + 1);
    const [s, out] = call('POST', '/api/username', { body: { username: 'Alpha3' }, headers: h });
    expect(s).toBe(200);
    expect(out.user.nextRenameAt).toBeGreaterThan(0);
    advance(2 * DAY);
    expect(call('POST', '/api/username', { body: { username: 'Alpha4' }, headers: h })[0]).toBe(429);
    advance(DAY + 1);
    expect(call('POST', '/api/username', { body: { username: 'Alpha4' }, headers: h })[0]).toBe(200);
  });

  it('cannot take another player\'s name', () => {
    const { call, auth, register } = setup();
    register('Bravo');
    const h = auth(register('Alpha'));
    expect(call('POST', '/api/username', { body: { username: 'bravo' }, headers: h })[0]).toBe(409);
  });
});

describe('stats', () => {
  it('adds match totals to the right kind and counts a match once', () => {
    const { call, advance, auth, register } = setup();
    const h = auth(register('Alpha'));
    const m = { kind: 'online', matchId: 'match-0001', kills: 12, deaths: 4, assists: 2, headshots: 5, won: true };
    expect(call('POST', '/api/stats', { body: m, headers: h })[0]).toBe(200);
    advance(60_000);
    expect(call('POST', '/api/stats', { body: m, headers: h })[1].duplicate).toBe(true);
    call('POST', '/api/stats', { body: { ...m, kind: 'bots', matchId: 'match-0002', won: false }, headers: h });
    const [, me] = call('GET', '/api/me', { headers: h });
    expect(me.stats.online).toEqual({ matches: 1, wins: 1, kills: 12, deaths: 4, assists: 2, headshots: 5 });
    expect(me.stats.bots.matches).toBe(1);
    expect(me.stats.bots.wins).toBe(0);
  });

  it('rejects impossible totals and reports too close together', () => {
    const { call, auth, register } = setup();
    const h = auth(register('Alpha'));
    const m = { kind: 'online', matchId: 'match-0001', kills: 3, deaths: 1 };
    expect(call('POST', '/api/stats', { body: { ...m, kills: 999 }, headers: h })[0]).toBe(400);
    expect(call('POST', '/api/stats', { body: { ...m, headshots: 4 }, headers: h })[0]).toBe(400);
    expect(call('POST', '/api/stats', { body: m, headers: h })[0]).toBe(200);
    expect(call('POST', '/api/stats', { body: { ...m, matchId: 'match-0002' }, headers: h })[0]).toBe(429);
  });

  it('shows anyone\'s profile by name', () => {
    const { call, register } = setup();
    register('Alpha');
    const [s, out] = call('GET', '/api/profile/alpha');
    expect(s).toBe(200);
    expect(out.user.username).toBe('Alpha');
    expect(call('GET', '/api/profile/nobody')[0]).toBe(404);
  });
});

describe('published maps', () => {
  it('publishes several maps, lists them, updates and deletes only your own', () => {
    const { call, auth, register } = setup();
    const a = auth(register('Alpha'));
    const b = auth(register('Bravo'));
    const [, m1] = call('POST', '/api/maps', { body: { name: 'Dust Yard', data: '{"v":1}' }, headers: a });
    const [, m2] = call('POST', '/api/maps', { body: { name: 'Pier', data: '{"v":1}' }, headers: a });
    expect(m1.id).not.toBe(m2.id);
    const [, list] = call('GET', '/api/maps');
    expect(list.maps.map((m: any) => m.author)).toEqual(['Alpha', 'Alpha']);
    expect(call('POST', '/api/maps', { body: { id: m1.id, name: 'Hijack', data: '{}' }, headers: b })[0]).toBe(404);
    expect(call('DELETE', `/api/maps/${m1.id}`, { headers: b })[0]).toBe(404);
    expect(call('POST', '/api/maps', { body: { id: m1.id, name: 'Dust Yard 2', data: '{"v":2}' }, headers: a })[0]).toBe(200);
    const [, got] = call('GET', `/api/maps/${m1.id}`);
    expect(got).toMatchObject({ name: 'Dust Yard 2', data: '{"v":2}', author: 'Alpha' });
    expect(call('DELETE', `/api/maps/${m1.id}`, { headers: a })[0]).toBe(200);
    expect(call('GET', `/api/maps/${m1.id}`)[0]).toBe(404);
  });

  it('needs an account and a valid file to publish', () => {
    const { call, auth, register } = setup();
    expect(call('POST', '/api/maps', { body: { name: 'X', data: '{}' } })[0]).toBe(401);
    const a = auth(register('Alpha'));
    expect(call('POST', '/api/maps', { body: { name: 'X', data: 'not json' }, headers: a })[0]).toBe(400);
    expect(call('POST', '/api/maps', { body: { name: '', data: '{}' }, headers: a })[0]).toBe(400);
  });
});

describe('ICE servers for online play', () => {
  it('returns STUN only when no TURN key is set', async () => {
    const app = createApp();
    expect(await app.iceServers()).toMatchObject({ relay: false });
  });

  it('mints Cloudflare TURN credentials once an hour, and keeps the last good list on a failure', async () => {
    let t = 0, calls = 0, fail = false;
    const turnList = { urls: ['turns:turn.cloudflare.com:443?transport=tcp'], username: 'u', credential: 'c' };
    const fetchFn = async () => { calls++; return new Response(JSON.stringify({ iceServers: turnList }), { status: fail ? 500 : 201 }); };
    const app = createApp({ now: () => t, turn: { keyId: 'k', token: 's' }, fetchFn });
    const first = await app.iceServers();
    expect(first.relay).toBe(true);
    expect(first.iceServers[1]).toEqual(turnList);
    t += 30 * 60 * 1000;
    await app.iceServers();
    expect(calls).toBe(1); // cached
    t += 60 * 60 * 1000;
    fail = true;
    expect((await app.iceServers()).relay).toBe(true); // stale but working
    expect(calls).toBe(2);
  });
});
