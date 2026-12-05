// ICE server loading: the site's /api/ice list (with TURN) or a STUN fallback.
import { beforeEach, describe, expect, it, vi } from 'vitest';

type IceModule = typeof import('../../../src/net/ice');
let ice: IceModule;

beforeEach(async () => {
  vi.resetModules();
  ice = await import('../../../src/net/ice');
});

const TURN_LIST = [
  { urls: 'stun:stun.example.test:3478' },
  { urls: ['turn:turn.example.test:3478?transport=udp'], username: 'u', credential: 'c' },
];

function okFetch(body: unknown): typeof fetch {
  return vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch;
}

describe('getIceServers', () => {
  it('uses the list served by the site when it is valid', async () => {
    const list = await ice.getIceServers(okFetch({ iceServers: TURN_LIST }));
    expect(list).toEqual(TURN_LIST);
    expect(ice.hasRelay(list)).toBe(true);
  });

  it('falls back to public STUN when the endpoint is missing', async () => {
    const f = vi.fn(async () => new Response('nope', { status: 404 })) as unknown as typeof fetch;
    const list = await ice.getIceServers(f);
    expect(list).toBe(ice.FALLBACK_ICE);
    expect(ice.hasRelay(list)).toBe(false);
  });

  it('falls back when the endpoint returns something that is not an ICE list', async () => {
    expect(await ice.getIceServers(okFetch({ iceServers: [{ urls: 42 }] }))).toBe(ice.FALLBACK_ICE);
    expect(await ice.getIceServers(okFetch('<html>'))).toBe(ice.FALLBACK_ICE);
  });

  it('caches a good list and retries after a failure', async () => {
    const bad = vi.fn(async () => { throw new Error('offline'); }) as unknown as typeof fetch;
    await ice.getIceServers(bad);
    const good = okFetch({ iceServers: TURN_LIST });
    expect(await ice.getIceServers(good)).toEqual(TURN_LIST);
    const again = okFetch({ iceServers: [] });
    expect(await ice.getIceServers(again)).toEqual(TURN_LIST);
    expect(again).not.toHaveBeenCalled();
  });
});
