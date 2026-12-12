import { sanitizeWeaponSkins } from '../../../src/data/weaponSkins';
// Online rooms: lobby team balancing, roster building, quick-match slot logic
// and NetSession host/join/quick flows over the in-memory transport (no network).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { balanceTeams, buildRoster, qmSlotId, type LobbyPlayer } from '../../../src/net/lobby';
import { MemoryNet, NetError } from '../../../src/net/transport';
import { NetSession, searchSlots, normaliseRoomCode, type StartInfo } from '../../../src/net/NetSession';
import type { TeamChoice } from '../../../src/core/matchConfig';

const P = (pid: number, team: TeamChoice = 'auto'): LobbyPlayer => ({ pid, name: `P${pid}`, agent: 'phantom', team, side: 'attackers', ready: false, host: pid === 0 });
const flush = async (n = 20) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
const AGENTS = ['phantom', 'vortex', 'echo', 'rift', 'mist', 'aegis'];

describe('team balancing', () => {
  it('puts the second human on the other side, then alternates', () => {
    const ps = balanceTeams([P(0), P(1), P(2), P(3)], 'spike');
    expect(ps.map(p => p.side)).toEqual(['attackers', 'defenders', 'attackers', 'defenders']);
  });
  it('honours explicit choices while a side has room, autos fill the smaller side', () => {
    const ps = balanceTeams([P(0, 'defenders'), P(1, 'defenders'), P(2), P(3, 'attackers')], 'spike');
    expect(ps.map(p => p.side)).toEqual(['defenders', 'defenders', 'attackers', 'attackers']);
  });
  it('a full side overflows to the other one (5 per side in spike)', () => {
    const ps = balanceTeams(Array.from({ length: 7 }, (_, i) => P(i, 'attackers')), 'spike');
    expect(ps.filter(p => p.side === 'attackers').length).toBe(5);
    expect(ps.filter(p => p.side === 'defenders').length).toBe(2);
  });
  it('ffa has no sides', () => {
    expect(balanceTeams([P(0), P(1)], 'ffa').every(p => p.side === 'attackers')).toBe(true);
  });
});

describe('roster', () => {
  it('without bot fill keeps uneven custom teams (3v2) with humans only', () => {
    const ps = balanceTeams([P(0, 'attackers'), P(1, 'attackers'), P(2, 'attackers'), P(3, 'defenders'), P(4, 'defenders')], 'tdm');
    const r = buildRoster(ps, 'tdm', AGENTS, () => 0.3, false);
    expect(r.length).toBe(5);
    expect(r.filter(s => s.side === 'attackers').length).toBe(3);
    expect(r.every(s => s.pid >= 0)).toBe(true);
  });

  it('fills both sides to 5 with bots, humans first, distinct agents per side', () => {
    const ps = balanceTeams([P(0), P(1)], 'spike');
    const r = buildRoster(ps, 'spike', AGENTS, () => 0.3);
    expect(r.length).toBe(10);
    expect(r.filter(s => s.side === 'attackers').length).toBe(5);
    expect(r[0]).toMatchObject({ pid: 0, side: 'attackers' });
    expect(r[5]).toMatchObject({ pid: 1, side: 'defenders' });
    expect(r.filter(s => s.pid === -1).length).toBe(8);
    for (const side of ['attackers', 'defenders']) {
      const ag = r.filter(s => s.side === side).map(s => s.agent);
      expect(new Set(ag).size).toBe(ag.length);
    }
    expect(new Set(r.map(s => s.name)).size).toBe(10);
  });
});

describe('quick-match slots', () => {
  const hello = { t: 'hello', v: 2, name: 'x', agent: 'phantom', team: 'auto' };
  it('slot ids are deterministic per mode + map', () => {
    expect(qmSlotId('spike', 'Foundry', 3)).toBe('spikeline-qm-v2-spike-foundry-3');
    expect(qmSlotId('tdm', 'foundry', 0)).not.toBe(qmSlotId('spike', 'foundry', 0));
  });
  it('the first searcher claims slot 0', async () => {
    const net = new MemoryNet();
    const r = await searchSlots(net.backend(), ['a', 'b'], hello);
    expect(r).toMatchObject({ kind: 'host', slot: 0 });
  });
  it('a searcher joins an open lobby, skips a busy one, and hosts the next free slot', async () => {
    const net = new MemoryNet();
    const busy = await net.backend().listen('a');
    busy.onConnection = (c) => { c.onMessage = () => c.send({ t: 'reject', why: 'full' }); };
    const open = await net.backend().listen('b');
    open.onConnection = (c) => { c.onMessage = () => { c.send({ t: 'welcome', pid: 4, code: '' }); c.send({ t: 'lobby', players: [] }); }; };
    const r = await searchSlots(net.backend(), ['a', 'b', 'c'], hello);
    expect(r.kind).toBe('joined');
    if (r.kind === 'joined') { expect(r.slot).toBe(1); expect(r.answer.pid).toBe(4); expect(r.answer.early.length).toBe(1); }
    open.close();
    const r2 = await searchSlots(net.backend(), ['a', 'b', 'c'], hello);
    expect(r2).toMatchObject({ kind: 'host', slot: 1 });
  });
  it('throws when every slot is busy', async () => {
    const net = new MemoryNet();
    const l = await net.backend().listen('a');
    l.onConnection = (c) => { c.onMessage = () => c.send({ t: 'reject', why: 'started' }); };
    await expect(searchSlots(net.backend(), ['a'], hello)).rejects.toBeInstanceOf(NetError);
  });
});

describe('NetSession', () => {
  afterEach(() => vi.useRealTimers());

  it('room: host + join by code, team change, start hands both a roster and a link', async () => {
    const net = new MemoryNet();
    const host = NetSession.host({ mode: 'spike', mapId: 'foundry' }, { name: 'Alpha', agent: 'phantom', backend: net.backend() });
    await flush();
    expect(normaliseRoomCode(host.code)).toBe(host.code);
    const lists: LobbyPlayer[][] = [];
    const guest = NetSession.join(host.code.toLowerCase(), { name: 'Bravo', agent: 'mist', backend: net.backend() });
    guest.on('players', (l) => lists.push(l));
    await flush(40);
    expect(host.players.map(p => [p.name, p.side])).toEqual([['Alpha', 'attackers'], ['Bravo', 'defenders']]);
    expect(lists.at(-1)!.length).toBe(2);
    expect(guest.localPid).toBe(1);
    guest.setTeam('attackers');
    await flush(40);
    expect(host.players[1].side).toBe('attackers');
    const starts: StartInfo[] = [];
    host.on('start', (s) => starts.push(s));
    guest.on('start', (s) => starts.push(s));
    host.start(42);
    await flush(40);
    expect(starts.length).toBe(2);
    expect(starts[0].roster).toEqual(starts[1].roster);
    expect(starts[1]).toMatchObject({ isHost: false, localPid: 1, mapId: 'foundry', mode: 'spike', seed: 42 });
    // In-game messages flow both ways on the handed-over links.
    const got: unknown[] = [];
    starts[0].link.onMessage = (from, m) => got.push([from, m]);
    starts[1].link.send({ t: 'ping' });
    await flush();
    expect(got).toEqual([[1, { t: 'ping' }]]);
    // The host leaving ends the client's match.
    let left = -1;
    starts[1].link.onLeave = (pid) => { left = pid; };
    starts[0].link.close();
    await flush();
    expect(left).toBe(0);
  });

  it('rejects joins after start and unknown codes', async () => {
    const net = new MemoryNet();
    const host = NetSession.host({ mode: 'spike', mapId: 'foundry' }, { name: 'A', agent: 'phantom', backend: net.backend() });
    await flush();
    host.start();
    const errs: string[] = [];
    NetSession.join(host.code, { name: 'B', agent: 'mist', backend: net.backend() }).on('error', (e) => errs.push(e));
    NetSession.join('ZZZZZ', { name: 'C', agent: 'mist', backend: net.backend() }).on('error', (e) => errs.push(e));
    await flush(60);
    expect(errs.some(e => /already started/.test(e))).toBe(true);
    expect(errs.some(e => /not found/.test(e))).toBe(true);
  });

  it('a client leaving the lobby drops out of the list', async () => {
    const net = new MemoryNet();
    const host = NetSession.host({ mode: 'spike', mapId: 'foundry' }, { name: 'A', agent: 'phantom', backend: net.backend() });
    await flush();
    const g = NetSession.join(host.code, { name: 'B', agent: 'mist', backend: net.backend() });
    await flush(40);
    expect(host.players.length).toBe(2);
    g.leave();
    await flush(40);
    expect(host.players.length).toBe(1);
  });

  it('quick match: second searcher joins the first as an opponent; the timer starts with bots', async () => {
    vi.useFakeTimers();
    const net = new MemoryNet();
    const cfg = { mode: 'spike' as const, mapId: 'foundry', online: { role: 'quick' as const, searchSeconds: 5 } };
    const a = NetSession.quickMatch(cfg, { name: 'A', agent: 'phantom', backend: net.backend() });
    await vi.advanceTimersByTimeAsync(10);
    expect(a.isHost).toBe(true);
    const b = NetSession.quickMatch(cfg, { name: 'B', agent: 'mist', backend: net.backend() });
    const progress: { secondsLeft: number; found: number }[] = [];
    b.on('search', (e) => progress.push(e));
    const starts: StartInfo[] = [];
    a.on('start', (s) => starts.push(s));
    b.on('start', (s) => starts.push(s));
    await vi.advanceTimersByTimeAsync(10);
    expect(b.isHost).toBe(false);
    expect(a.players.map(p => p.side)).toEqual(['attackers', 'defenders']);
    expect(progress.at(-1)!.found).toBe(2);
    expect(starts.length).toBe(0);
    await vi.advanceTimersByTimeAsync(5500);
    expect(starts.length).toBe(2);
    const r = starts[0].roster;
    expect(r.length).toBe(10);
    expect(r.filter(s => s.pid >= 0).map(s => s.side)).toEqual(['attackers', 'defenders']);
    // A late searcher does not get into the started lobby: it hosts slot 1.
    const c = NetSession.quickMatch(cfg, { name: 'C', agent: 'echo', backend: net.backend() });
    await vi.advanceTimersByTimeAsync(1000);
    expect(c.isHost).toBe(true);
    expect(net.listeners.has(qmSlotId('spike', 'foundry', 1))).toBe(true);
    c.leave();
  });
});

describe('roster skins', () => {
  it('humans keep the skin they picked; bots get none (they roll their own)', () => {
    const players: LobbyPlayer[] = [
      { pid: 0, name: 'Host', agent: 'phantom', skin: 'phantom.nightshade', wskins: { rifle: 'tiger' }, team: 'attackers', side: 'attackers', ready: true, host: true },
      { pid: 1, name: 'Guest 1', agent: 'echo', team: 'defenders', side: 'defenders', ready: true, host: false },
    ];
    const roster = buildRoster(players, 'tdm', ['vortex', 'rift', 'mist', 'aegis'], () => 0.5);
    expect(roster.find(r => r.pid === 0)?.skin).toBe('phantom.nightshade');
    expect(roster.find(r => r.pid === 0)?.wskins).toEqual({ rifle: 'tiger' });
    expect(roster.find(r => r.pid === 1)?.skin).toBe('');
    expect(roster.filter(r => r.pid < 0).every(r => !r.skin)).toBe(true);
  });
});

describe('weapon skins over the network', () => {
  it('keeps only known weapons and skins', () => {
    expect(sanitizeWeaponSkins({ rifle: 'gold', smg: 'nope', bogus: 'gold' })).toEqual({ rifle: 'gold' });
    expect(sanitizeWeaponSkins('gold')).toBeNull();
    expect(sanitizeWeaponSkins({})).toBeNull();
  });
});
