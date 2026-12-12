// Real-network online check (Stage 6 CP10): two browsers meet through the
// public PeerJS broker (internet signalling + STUN) and play over a real
// WebRTC data channel — no loopback relay. Opt-in (needs internet):
//   INTERNET=1 npx playwright test tests/integration/internet.spec.ts
import { expect, test, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const build = (query: string): string => `${pathToFileURL(resolve('dist-single/index.html')).href}?${query}`;
const EVIDENCE = 'production/qa/evidence';
type S = {
  mode?: string; session?: { code: string; players: unknown[] };
  players?: { name: string; me?: boolean; pos: { x: number; z: number } }[];
  online?: { synced: boolean; moveRejects: number; rejected: number; connected: boolean };
};
const state = (p: Page) => p.evaluate(() => window.game!.state as S);
const step = (p: Page, n: number, draw = false) => p.evaluate(([k, d]) => window.game!.step(k as number, d as boolean), [n, draw] as const);

for (const relay of [false, true]) test(`two players over the real internet${relay ? ' through the TURN relay only' : ''}: room by code, sync, movement validated @internet`, async ({ browser }) => {
  // Relay run: ICE comes from the live account server (Cloudflare TURN) and only relayed routes are allowed.
  const extra = relay ? `&relay=1&api=${encodeURIComponent('https://spikeline-api.ragingscout97.in')}` : '';
  const tag = relay ? 'relay' : 'internet';
  test.skip(!process.env.INTERNET, 'set INTERNET=1 to run against the public PeerJS broker');
  test.setTimeout(180_000);
  const host = await (await browser.newContext()).newPage(), guest = await (await browser.newContext()).newPage();
  const errors: string[] = [];
  for (const p of [host, guest]) p.on('pageerror', e => errors.push(e.message));
  // The account server only answers the real site's origin; this page is a local file,
  // so the test fetches the TURN credentials itself and hands them to the page.
  if (relay) for (const p of [host, guest]) await p.route('**/api/ice', async (route) => {
    const r = await route.fetch({ headers: {} });
    const body = await r.json() as { relay: boolean };
    expect(body.relay).toBe(true);
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body) });
  });
  const ready = (p: Page) => expect.poll(() => p.evaluate(() => typeof window.game?.step), { timeout: 30_000 }).toBe('function');

  await host.goto(build(`manual=1&online=host&mode=tdm&bots=0&name=Alpha&agent=phantom${extra}`));
  await ready(host);
  await expect.poll(async () => (await state(host)).session?.code ?? '', { timeout: 60_000 }).toMatch(/^[A-Z2-9]{5}$/);
  const code = (await state(host)).session!.code;

  await guest.goto(build(`manual=1&online=join&any=1&code=${code}&name=Bravo&agent=mist${extra}`));
  await ready(guest);
  await expect.poll(async () => (await state(host)).session?.players.length ?? 0, { timeout: 60_000 }).toBe(2);

  await host.click('#lobby-view [data-lv=start]');
  // Real-time network: step both games while messages flow.
  const pump = async (frames: number) => { for (let f = 0; f < frames; f += 4) { await step(host, 4); await step(guest, 4); await host.waitForTimeout(15); } };
  await expect.poll(async () => { await pump(8); return (await state(guest)).online?.synced ?? false; }, { timeout: 60_000 }).toBe(true);
  await pump(6 * 60);

  const before = (await state(host)).players!.find(p => p.name === 'Bravo')!.pos;
  await guest.evaluate(() => window.game!.hold('KeyW', true));
  await pump(60);
  await guest.evaluate(() => window.game!.hold('KeyW', false));
  await pump(30);
  const hs = await state(host), gs = await state(guest);
  const after = hs.players!.find(p => p.name === 'Bravo')!.pos;
  expect(hs.mode).toBe('tdm');
  expect(gs.players!.length).toBe(2);
  expect(Math.hypot(after.x - before.x, after.z - before.z)).toBeGreaterThan(1);
  expect(hs.online!.moveRejects).toBe(0);
  await step(host, 1, true); await step(guest, 1, true);
  await host.screenshot({ path: `${EVIDENCE}/stage6-cp10-${tag}-host.png` });
  await guest.screenshot({ path: `${EVIDENCE}/stage6-cp10-${tag}-guest.png` });
  expect(errors).toEqual([]);
});
