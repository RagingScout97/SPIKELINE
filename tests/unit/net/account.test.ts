import { describe, it, expect } from 'vitest';
import { AccountClient, AccountError, kdRatio, usernameProblem } from '../../../src/net/account';
import { rosterName } from '../../../src/net/protocol';
import { untilText } from '../../../src/ui/AccountPanel';
// @ts-expect-error plain JS server module
import { createApp } from '../../../server/app.mjs';

/** A fetch that runs requests straight against an in-memory account server. */
function serverFetch(app: { call: (m: string, p: string, o: object) => [number, unknown] }): typeof fetch {
  return (async (url: string, init: RequestInit = {}) => {
    const path = String(url).replace('http://acct', '');
    const headers = init.headers as Record<string, string> ?? {};
    const [status, out] = app.call(init.method ?? 'GET', path, {
      body: init.body ? JSON.parse(String(init.body)) : {},
      headers: { authorization: headers.Authorization ?? '' },
    });
    return new Response(JSON.stringify(out), { status });
  }) as unknown as typeof fetch;
}

function memStore() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

describe('room names', () => {
  it('numbers guests with the lowest free number', () => {
    expect(rosterName('', [])).toBe('Guest 1');
    expect(rosterName('', ['Guest 1', 'Alpha'])).toBe('Guest 2');
    expect(rosterName('', ['Guest 2'])).toBe('Guest 1');
    expect(rosterName('Guest 1', ['Guest 1'])).toBe('Guest 2'); // can't pose as a numbered guest
  });

  it('keeps usernames, and makes a repeated one unique', () => {
    expect(rosterName('Alpha', ['Guest 1'])).toBe('Alpha');
    expect(rosterName('alpha', ['Alpha'])).toBe('alpha 2');
  });
});

describe('account client', () => {
  it('registers, survives a reload, reports a match and logs out', async () => {
    const app = createApp();
    const store = memStore();
    const a = new AccountClient('http://acct', store, serverFetch(app));
    expect(a.displayName).toBe('');
    await a.register('Alpha', 'correct-horse');
    expect(a.displayName).toBe('Alpha');

    const b = new AccountClient('http://acct', store, serverFetch(app)); // page reload
    expect((await b.restore())?.user.username).toBe('Alpha');
    await b.reportMatch({ kind: 'bots', matchId: 'm-12345678', kills: 10, deaths: 5, assists: 1, headshots: 3, won: true });
    const p = await b.me();
    expect(p.stats.bots).toMatchObject({ matches: 1, kills: 10, deaths: 5 });
    expect(kdRatio(p.stats.bots)).toBe(2);

    await b.logout();
    expect(b.signedIn).toBe(false);
    expect(store.getItem('spikeline.session')).toBeNull();
  });

  it('passes the server\'s message through on a refusal', async () => {
    const a = new AccountClient('http://acct', memStore(), serverFetch(createApp()));
    await expect(a.login('Nobody', 'whatever-pass')).rejects.toThrow('Wrong username or password');
    await expect(a.login('Nobody', 'whatever-pass')).rejects.toBeInstanceOf(AccountError);
  });

  it('is unavailable without a server address, so everyone is a guest', async () => {
    const a = new AccountClient('', memStore());
    expect(a.available).toBe(false);
    expect(await a.restore()).toBeNull();
  });
});

describe('profile helpers', () => {
  it('shows K/D with no deaths as the kill count', () => {
    expect(kdRatio({ kills: 7, deaths: 0 })).toBe(7);
    expect(kdRatio({ kills: 1, deaths: 3 })).toBe(0.33);
  });

  it('checks usernames like the server', () => {
    expect(usernameProblem('ok_name1')).toBe('');
    expect(usernameProblem('Guest4')).not.toBe('');
    expect(usernameProblem('Bot_Slayer')).toBe('');
    expect(usernameProblem('no spaces')).not.toBe('');
  });

  it('writes the cooldown as days, hours or minutes', () => {
    const H = 3600_000;
    expect(untilText(50 * H, 0)).toBe('2 d 2 h');
    expect(untilText(3 * H + 600_000, 0)).toBe('3 h 10 min');
    expect(untilText(60_000, 0)).toBe('1 min');
    expect(untilText(24 * H, 0)).toBe('1 d');
  });
});
