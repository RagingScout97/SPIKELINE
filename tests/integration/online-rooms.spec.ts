// Online 5v5 room (host-authoritative sync) with two browser contexts. The
// pages talk through ?net=loopback: this test plays the PeerJS signalling
// server and the wire (it routes window.__relayOut → window.__relayIn), so no
// internet is involved and the run is deterministic.
import { expect, test, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const build = (query: string): string => `${pathToFileURL(resolve('dist-single/index.html')).href}?${query}`;
const EVIDENCE = 'production/qa/evidence';

type Player = { id: number; name: string; team: string; alive: boolean; hp: number; pos: { x: number; y: number; z: number }; me: boolean };
type S = {
  mode: string; alive: boolean; team: string;
  round?: { phase: string; round: number };
  online?: { host: boolean; peers: number; rejected: number; moveRejects: number; lastMoveReject: string; synced: boolean; seq: number; connected: boolean };
  players?: Player[];
  session?: { host: boolean; code: string; players: { name: string; side: string; pid: number }[] };
};
type Dbg = { gameDebug: { game: Record<string, unknown> } };

/** Minimal signalling server + wire for RelayBackend pages. */
class Router {
  private listeners = new Map<string, number>();
  private conns = new Map<number, { page: number; other: number }>();
  private next = 1;
  readonly queues: string[][] = [];
  constructor(readonly pages: Page[]) { for (let i = 0; i < pages.length; i++) this.queues.push([]); }
  private to(page: number, m: object) { this.queues[page].push(JSON.stringify(m)); }
  handle(page: number, json: string) {
    const m = JSON.parse(json) as { op: string; id?: string; ref?: number; cid?: number; data?: unknown };
    if (m.op === 'listen') {
      const ok = !this.listeners.has(m.id!);
      if (ok) this.listeners.set(m.id!, page);
      this.to(page, { op: 'listened', id: m.id, ok });
    } else if (m.op === 'unlisten') {
      if (this.listeners.get(m.id!) === page) this.listeners.delete(m.id!);
    } else if (m.op === 'connect') {
      const host = this.listeners.get(m.id!);
      if (host === undefined) { this.to(page, { op: 'connected', ref: m.ref, cid: -1, ok: false }); return; }
      const a = this.next++, b = this.next++;
      this.conns.set(a, { page, other: b });
      this.conns.set(b, { page: host, other: a });
      this.to(host, { op: 'incoming', id: m.id, cid: b });
      this.to(page, { op: 'connected', ref: m.ref, cid: a, ok: true });
    } else if (m.op === 'msg') {
      const c = this.conns.get(m.cid!);
      const o = c && this.conns.get(c.other);
      if (c && o) this.to(o.page, { op: 'msg', cid: c.other, data: m.data });
    } else if (m.op === 'close') {
      const c = this.conns.get(m.cid!);
      if (!c) return;
      const o = this.conns.get(c.other);
      if (o) this.to(o.page, { op: 'closed', cid: c.other });
      this.conns.delete(m.cid!); this.conns.delete(c.other);
    }
  }
  async deliver() {
    for (let i = 0; i < this.pages.length; i++) {
      const q = this.queues[i].splice(0);
      if (q.length) await this.pages[i].evaluate((ms) => { for (const m of ms) (window as unknown as { __relayIn(j: string): void }).__relayIn(m); }, q);
    }
  }
}

const state = (p: Page) => p.evaluate(() => window.game!.state as S);
const step = (p: Page, n: number, draw = false) => p.evaluate(([k, d]) => window.game!.step(k as number, d as boolean), [n, draw] as const);

test('5v5 online room: host + client see each other, movement and a kill sync @online', async ({ browser }) => {
  test.setTimeout(180_000);
  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const ctxB = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const host = await ctxA.newPage(), guest = await ctxB.newPage();
  const router = new Router([host, guest]);
  const errors: string[] = [];
  for (const [i, p] of [host, guest].entries()) {
    await p.exposeFunction('__relayOut', (j: string) => router.handle(i, j));
    p.on('pageerror', e => errors.push(e.message));
    p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  }
  const pump = async (frames: number, chunk = 4) => {
    for (let f = 0; f < frames; f += chunk) {
      await step(host, chunk); await step(guest, chunk);
      await host.waitForTimeout(0);
      await router.deliver();
    }
  };
  const ready = (p: Page) => expect.poll(() => p.evaluate(() => typeof window.game?.step)).toBe('function');

  await host.goto(build('manual=1&net=loopback&online=host&mode=spike&map=foundry&name=Alpha&agent=phantom'));
  await ready(host);
  let code = '';
  for (let i = 0; i < 20 && !code; i++) { await router.deliver(); await host.waitForTimeout(20); code = (await state(host)).session?.code ?? ''; }
  expect(code).toMatch(/^[A-Z2-9]{5}$/);
  await expect(host.locator('#lv-code')).toHaveText(code); // the menu's LobbyView room screen

  await guest.goto(build(`manual=1&net=loopback&online=join&code=${code}&name=Bravo&agent=mist`));
  await ready(guest);
  for (let i = 0; i < 30; i++) {
    await router.deliver(); await host.waitForTimeout(20);
    if ((await state(host)).session?.players.length === 2) break;
  }
  let hs = await state(host), gs = await state(guest);
  expect(hs.session!.players.map(p => [p.name, p.side])).toEqual([['Alpha', 'attackers'], ['Bravo', 'defenders']]);
  await expect(guest.locator('#lobby-view .lv-col.attackers')).toContainText('Alpha');
  await expect(host.locator('#lobby-view .lv-col.defenders')).toContainText('Bravo');
  await host.screenshot({ path: `${EVIDENCE}/online-room-lobby.png` });

  // Host starts; bots fill the other 8 slots.
  await host.click('#lobby-view [data-lv=start]');
  for (let i = 0; i < 10; i++) { await router.deliver(); await host.waitForTimeout(20); }
  await pump(20);
  hs = await state(host); gs = await state(guest);
  expect(hs.mode).toBe('match');
  expect(gs.mode).toBe('match');
  expect(hs.online!.host).toBe(true);
  expect(gs.online!.host).toBe(false);
  expect(gs.online!.synced).toBe(true);
  expect(hs.players!.length).toBe(10);
  expect(gs.players!.map(p => p.name)).toEqual(hs.players!.map(p => p.name));
  expect(gs.players!.find(p => p.me)!.name).toBe('Bravo');
  expect(gs.team).toBe('defenders');
  expect(hs.players!.find(p => p.name === 'Bravo')!.team).toBe('defenders');

  // No bots in this check (only the two humans act); then the round goes live.
  await host.evaluate(() => { const m = (window as unknown as Dbg).gameDebug.game.match as { bots: unknown[] }; m.bots.length = 0; });
  await pump(16 * 60, 8);
  hs = await state(host); gs = await state(guest);
  expect(hs.round!.phase).toBe('live');
  expect(gs.round!.phase).toBe('live');

  // Client movement reaches the host.
  const before = hs.players!.find(p => p.name === 'Bravo')!.pos;
  await guest.evaluate(() => window.game!.hold('KeyW', true));
  await pump(40);
  await guest.evaluate(() => window.game!.hold('KeyW', false));
  await pump(12);
  hs = await state(host); gs = await state(guest);
  const after = hs.players!.find(p => p.name === 'Bravo')!.pos;
  expect(Math.hypot(after.x - before.x, after.z - before.z)).toBeGreaterThan(1.5);
  const mine = gs.players!.find(p => p.me)!.pos;
  expect(Math.hypot(after.x - mine.x, after.z - mine.z)).toBeLessThan(1);
  // Honest movement passes the host's movement validation (speed / walls / climb).
  expect(hs.online!.moveRejects).toBe(0);
  // Agent kits reach the other side: the client sees the host player as Phantom.
  const hostAgent = await guest.evaluate(() => {
    const g = (window as unknown as Dbg).gameDebug.game as unknown as { combatants: { name: string; agentId: string }[] };
    return g.combatants.find(c => c.name === 'Alpha')!.agentId;
  });
  expect(hostAgent).toBe('phantom');

  // The host puts both players in the open, 7 m apart (Bravo is teleported by the host).
  await host.evaluate(() => {
    const g = (window as unknown as Dbg).gameDebug.game as unknown as {
      player: { placeAt(x: number, y: number, z: number, yaw: number): void; pitch: number };
      combatants: { name: string; id: number; placeAt(x: number, y: number, z: number, yaw: number): void }[];
      netHost: { teleported(id: number): void };
    };
    const b = g.combatants.find(c => c.name === 'Bravo')!;
    b.placeAt(0, 0, -44, 0); g.netHost.teleported(b.id);
    g.player.placeAt(0, 0, -51, Math.PI); g.player.pitch = -0.06;
  });
  await pump(30);
  gs = await state(guest);
  const alphaSeen = gs.players!.find(p => p.name === 'Alpha')!.pos;
  expect(alphaSeen.z).toBeCloseTo(-51, 0);
  expect(gs.players!.find(p => p.me)!.pos.z).toBeCloseTo(-44, 0);
  await guest.evaluate(() => {
    const w = window as unknown as { __kills: unknown[]; gameDebug: { game: { bus: { on(t: string, f: (e: unknown) => void): void } } } };
    w.__kills = [];
    w.gameDebug.game.bus.on('kill', (e) => w.__kills.push(e));
  });
  await step(guest, 1, true);
  await guest.screenshot({ path: `${EVIDENCE}/online-room-client-view.png` });

  for (let i = 0; i < 12; i++) {
    gs = await state(guest);
    if (!gs.alive) break;
    await host.evaluate(() => window.game!.hold('Mouse0', true));
    await pump(2, 1);
    await host.evaluate(() => window.game!.hold('Mouse0', false));
    await pump(20);
  }
  await pump(12);
  hs = await state(host); gs = await state(guest);
  expect(hs.players!.find(p => p.name === 'Bravo')!.alive).toBe(false);
  expect(gs.alive).toBe(false);
  const kills = await guest.evaluate(() => (window as unknown as { __kills: { victimId: number; killerId: number }[] }).__kills);
  const ids = Object.fromEntries(hs.players!.map(p => [p.name, p.id]));
  expect(kills.some(k => k.victimId === ids.Bravo && k.killerId === ids.Alpha)).toBe(true);
  await expect(guest.locator('body')).toContainText('Alpha');
  await step(guest, 1, true);
  await guest.screenshot({ path: `${EVIDENCE}/online-room-client-killed.png` });

  // The host leaves: the client gets a message instead of a frozen match.
  await host.evaluate(() => ((window as unknown as Dbg).gameDebug.game as unknown as { quitToMenu(): void }).quitToMenu());
  await host.waitForTimeout(300);
  await router.deliver();
  await pump(8);
  gs = await state(guest);
  expect(gs.online?.connected ?? false).toBe(false);
  await expect(guest.locator('#online')).toContainText('host left');

  expect(errors).toEqual([]);
  await ctxA.close(); await ctxB.close();
});

test('TDM online room: both see each other, a kill updates the score on both @online', async ({ browser }) => {
  test.setTimeout(120_000);
  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const ctxB = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const host = await ctxA.newPage(), guest = await ctxB.newPage();
  const router = new Router([host, guest]);
  const errors: string[] = [];
  for (const [i, p] of [host, guest].entries()) {
    await p.exposeFunction('__relayOut', (j: string) => router.handle(i, j));
    p.on('pageerror', e => errors.push(e.message));
    p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  }
  const pump = async (frames: number, chunk = 4) => {
    for (let f = 0; f < frames; f += chunk) {
      await step(host, chunk); await step(guest, chunk);
      await host.waitForTimeout(0);
      await router.deliver();
    }
  };
  type DmS = S & { dm?: { phase: string; teamScore: [number, number]; players: { id: number; kills: number }[] } };
  const dmState = (p: Page) => p.evaluate(() => window.game!.state as DmS);
  const ready = (p: Page) => expect.poll(() => p.evaluate(() => typeof window.game?.step)).toBe('function');

  await host.goto(build('manual=1&net=loopback&online=host&mode=tdm&map=coralpoint&name=Alpha&agent=phantom'));
  await ready(host);
  let code = '';
  for (let i = 0; i < 20 && !code; i++) { await router.deliver(); await host.waitForTimeout(20); code = (await state(host)).session?.code ?? ''; }
  await guest.goto(build(`manual=1&net=loopback&online=join&code=${code}&name=Bravo&agent=mist`));
  await ready(guest);
  for (let i = 0; i < 30; i++) {
    await router.deliver(); await host.waitForTimeout(20);
    if ((await state(host)).session?.players.length === 2) break;
  }
  await host.click('#lobby-view [data-lv=start]');
  for (let i = 0; i < 10; i++) { await router.deliver(); await host.waitForTimeout(20); }
  await pump(20);
  let hs = await dmState(host), gs = await dmState(guest);
  expect(hs.mode).toBe('tdm');
  expect(gs.mode).toBe('tdm');
  expect(hs.map).toBe(gs.map);
  expect(gs.players!.map(p => p.name)).toEqual(hs.players!.map(p => p.name));
  expect(gs.players!.length).toBe(10);
  expect(gs.team).toBe('defenders');

  // Only the two humans act: the host's bots stand down; walls they might have cast are cleared.
  await host.evaluate(() => {
    const dm = (window as unknown as Dbg).gameDebug.game.dm as { bots: unknown[] };
    dm.bots.length = 0;
  });
  await pump(4 * 60, 8); // countdown → live
  hs = await dmState(host); gs = await dmState(guest);
  expect(hs.dm!.phase).toBe('live');
  expect(gs.dm!.phase).toBe('live');

  // Alpha (host) and Bravo (client, teleported by the host) face each other 7 m apart.
  const ids = Object.fromEntries(hs.players!.map(p => [p.name, p.id]));
  await host.evaluate(() => {
    const g = (window as unknown as Dbg).gameDebug.game as unknown as {
      player: { placeAt(x: number, y: number, z: number, yaw: number): void; pitch: number };
      combatants: { name: string; id: number; placeAt(x: number, y: number, z: number, yaw: number): void }[];
      netHost: { teleported(id: number): void };
      dm: { abilities: { entities: { dead: boolean }[] } };
    };
    for (const e of g.dm.abilities.entities) e.dead = true;
    const b = g.combatants.find(c => c.name === 'Bravo')!;
    b.placeAt(-25, 0, -11, Math.PI); g.netHost.teleported(b.id);
    g.player.placeAt(-25, 0, -4, 0); g.player.pitch = -0.06;
  });
  await pump(30);
  gs = await dmState(guest);
  expect(gs.players!.find(p => p.name === 'Alpha')!.pos.z).toBeCloseTo(-4, 0);
  expect(gs.players!.find(p => p.me)!.pos.z).toBeCloseTo(-11, 0);
  await step(guest, 1, true);
  await guest.screenshot({ path: `${EVIDENCE}/online-tdm-client-view.png` });

  for (let i = 0; i < 12; i++) {
    gs = await dmState(guest);
    if (!gs.alive) break;
    await host.evaluate(() => window.game!.hold('Mouse0', true));
    await pump(2, 1);
    await host.evaluate(() => window.game!.hold('Mouse0', false));
    await pump(20);
  }
  await pump(12);
  hs = await dmState(host); gs = await dmState(guest);
  expect(gs.alive).toBe(false);
  expect(hs.dm!.teamScore).toEqual([1, 0]);
  expect(gs.dm!.teamScore).toEqual([1, 0]);
  expect(gs.dm!.players.find(p => p.id === ids.Alpha)!.kills).toBe(1);
  // The host respawns Bravo; the client follows.
  await pump(5 * 60, 8);
  gs = await dmState(guest);
  expect(gs.alive).toBe(true);
  await step(guest, 1, true);
  await guest.screenshot({ path: `${EVIDENCE}/online-tdm-client-respawned.png` });

  expect(errors).toEqual([]);
  await ctxA.close(); await ctxB.close();
});

test('custom TDM room without bots: 1v1 by code, match has only the two humans @online', async ({ browser }) => {
  test.setTimeout(120_000);
  const host = await (await browser.newContext()).newPage(), guest = await (await browser.newContext()).newPage();
  const router = new Router([host, guest]);
  const errors: string[] = [];
  for (const [i, p] of [host, guest].entries()) {
    await p.exposeFunction('__relayOut', (j: string) => router.handle(i, j));
    p.on('pageerror', e => errors.push(e.message));
  }
  const ready = (p: Page) => expect.poll(() => p.evaluate(() => typeof window.game?.step)).toBe('function');
  await host.goto(build('manual=1&net=loopback&online=host&mode=tdm&bots=0&name=Alpha&agent=phantom'));
  await ready(host);
  let code = '';
  for (let i = 0; i < 20 && !code; i++) { await router.deliver(); await host.waitForTimeout(20); code = (await state(host)).session?.code ?? ''; }
  expect(code).toMatch(/^[A-Z2-9]{5}$/);
  await expect(host.locator('#lobby-view [data-lv=bots]')).toContainText('Off');

  // The guest does not know the mode: "Join with code" (any=1).
  await guest.goto(build(`manual=1&net=loopback&online=join&any=1&code=${code}&name=Bravo&agent=mist`));
  await ready(guest);
  for (let i = 0; i < 30; i++) {
    await router.deliver(); await host.waitForTimeout(20);
    if ((await state(host)).session?.players.length === 2) break;
  }
  await expect(guest.locator('#lobby-view')).toContainText('Team Deathmatch');
  await expect(guest.locator('#lobby-view')).toContainText('No bots');
  await host.screenshot({ path: `${EVIDENCE}/custom-room-no-bots.png` });

  await host.click('#lobby-view [data-lv=start]');
  for (let i = 0; i < 10; i++) { await router.deliver(); await host.waitForTimeout(20); }
  for (let f = 0; f < 40; f += 4) { await step(host, 4); await step(guest, 4); await router.deliver(); }
  const hs = await state(host), gs = await state(guest);
  expect(hs.mode).toBe('tdm');
  expect(hs.players!.map(p => p.name).sort()).toEqual(['Alpha', 'Bravo']);
  expect(gs.players!.length).toBe(2);
  expect(errors).toEqual([]);
});
