// 1v1 online + training abilities, against the single-file build.
// The duel test opens two pages (host and guest) and bridges their messages
// through this test (?net=relay) instead of the internet, so it is
// deterministic; the PeerJS transport is exercised separately by hand.
import { expect, test, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const build = (query: string): string => `${pathToFileURL(resolve('dist-single/index.html')).href}?${query}`;
const EVIDENCE = 'production/qa/evidence';

type S = {
  state: string; mode: string; map: string; alive: boolean; hp: number; weapon: string; lobby: boolean;
  abilities: { charges: number[]; ult: number } | null; entities: { kind: string; owner: number }[];
  duel?: { phase: string; round: number; score: [number, number]; host: boolean; remoteName: string; remote: { alive: boolean; pos: { x: number; z: number } } };
};

async function open(page: Page, query: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(build(query));
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  return errors;
}
const state = (page: Page) => page.evaluate(() => window.game!.state as S);
const step = (page: Page, n: number, draw = true) => page.evaluate(([k, d]) => window.game!.step(k as number, d as boolean), [n, draw] as const);
const place = (page: Page, x: number, z: number, yaw: number, pitch: number) => page.evaluate(([x, z, yaw, pitch]) => {
  const g = (window as unknown as { gameDebug: { game: { player: { placeAt(x: number, y: number, z: number, yaw: number): void; pitch: number } } } }).gameDebug.game;
  g.player.placeAt(x, 0, z, yaw); g.player.pitch = pitch;
}, [x, z, yaw, pitch]);

test('training runs on the small arena with unlimited abilities', async ({ page }) => {
  const errors = await open(page, 'manual=1&scene=training');
  await step(page, 30);
  let s = await state(page);
  expect(s.mode).toBe('training');
  expect(s.map).toBe('Crucible');
  expect(s.abilities).not.toBeNull();
  await place(page, -6, -2, Math.PI, -0.1);
  for (const key of ['KeyE', 'KeyQ', 'KeyZ']) {
    await page.evaluate((k) => window.game!.press(k), key);
    await step(page, 20);
  }
  s = await state(page);
  expect(s.entities.length).toBeGreaterThan(0);
  // Charges are refilled straight away and the ultimate is always ready.
  expect(s.abilities!.charges.slice(0, 3).every(c => c > 0)).toBe(true);
  await page.evaluate(() => window.game!.press('KeyX'));
  await step(page, 30);
  await page.screenshot({ path: `${EVIDENCE}/training-abilities.png` });
  expect(errors).toEqual([]);
});

test('Tab shows the scoreboard in training, and leaving mid-game asks first', async ({ page }) => {
  const errors = await open(page, 'manual=1&scene=training');
  await step(page, 30);
  const board = page.locator('#scoreboard');
  await expect(board).toBeHidden();
  await page.evaluate(() => window.game!.hold('Tab', true));
  await step(page, 2);
  await expect(board).toBeVisible();
  await expect(board).toContainText('TRAINING');
  await expect(board).toContainText('Targets');
  await page.screenshot({ path: `${EVIDENCE}/training-scoreboard.png` });
  await page.evaluate(() => window.game!.hold('Tab', false));
  await step(page, 2);
  await expect(board).toBeHidden();
  // Mid-game, closing the tab (e.g. an accidental Ctrl+W) triggers the "Leave site?" prompt.
  const blocked = await page.evaluate(() => {
    const g = (window as unknown as { gameDebug: { game: { manual: boolean } } }).gameDebug.game;
    g.manual = false;
    const ev = new Event('beforeunload', { cancelable: true });
    dispatchEvent(ev);
    g.manual = true;
    return ev.defaultPrevented;
  });
  expect(blocked).toBe(true);
  expect(errors).toEqual([]);
});

test('menu leads to the 1v1 online options, code check and agent select', async ({ page }) => {
  const errors = await open(page, 'manual=1');
  await step(page, 5);
  // Play → 1v1: online quick match only (no offline 1v1).
  await page.click('[data-act=play]');
  await page.click('[data-mode=duel]');
  await page.click('[data-act=next]');
  await expect(page.locator('[data-play=quick]')).toBeVisible();
  await expect(page.locator('[data-play=bots]')).toHaveCount(0);
  await page.fill('#mm-name', 'Tester');
  await step(page, 2);
  await page.screenshot({ path: `${EVIDENCE}/online-lobby.png` });
  const toMain = async () => {
    for (let i = 0; i < 5 && !(await page.locator('#menu [data-act=play]').isVisible()); i++) await page.keyboard.press('Escape');
  };
  await toMain();
  // Custom Game → 1v1: room settings with Create room (no bot options for two players).
  await page.click('[data-act=host]');
  await page.click('[data-mode=duel]');
  await page.click('[data-act=next]');
  await expect(page.locator('[data-act=host-go]')).toBeVisible();
  await expect(page.locator('[data-bots]')).toHaveCount(0);
  await toMain();
  // Join with code: empty code → friendly error, no crash; a code moves on to agent select.
  await page.click('[data-act=joincode]');
  await page.click('[data-act=join-go]');
  await expect(page.locator('.mm-error')).toBeVisible();
  await page.fill('#mm-code', 'abcde');
  await page.click('[data-act=join-go]');
  await page.click('[data-agent=phantom]');
  await expect(page.locator('#agent-select')).toBeVisible();
  await page.keyboard.press('Escape');
  await toMain();
  await expect(page.locator('#menu [data-act=play]')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('spikeline.name'))).toBe('Tester');
  expect(errors).toEqual([]);
});

test('two players duel: hits, a kill and the score reach both sides', async ({ browser }) => {
  test.setTimeout(120_000);
  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const ctxB = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const host = await ctxA.newPage(), guest = await ctxB.newPage();
  const toGuest: string[] = [], toHost: string[] = [];
  await host.exposeFunction('__netOut', (j: string) => { toGuest.push(j); });
  await guest.exposeFunction('__netOut', (j: string) => { toHost.push(j); });
  const errA = await open(host, 'manual=1&net=relay');
  // Guest: the 1v1 join entry (menu "Join with code" tries a team room first, which needs the internet).
  const errB = await open(guest, 'manual=1&net=relay&online=join&mode=duel&code=ABCDE&name=Bravo&agent=phantom');

  // Host creates a room, guest joins it (relay mode skips the internet).
  await host.click('[data-act=host]');
  await host.click('[data-mode=duel]');
  await host.click('[data-act=next]');
  await host.fill('#mm-name', 'Alpha');
  await host.click('[data-act=host-go]');
  await host.click('[data-lock]');

  /** Steps both games and delivers queued messages, `frames` at a time. */
  const pump = async (frames: number, chunk = 4) => {
    for (let f = 0; f < frames; f += chunk) {
      await step(host, chunk, false);
      await step(guest, chunk, false);
      // exposeFunction calls are async: give them a moment to land.
      await host.waitForTimeout(0);
      const a = toGuest.splice(0), b = toHost.splice(0);
      if (a.length) await guest.evaluate((ms) => { for (const m of ms) (window as unknown as { __netIn(j: string): void }).__netIn(m); }, a);
      if (b.length) await host.evaluate((ms) => { for (const m of ms) (window as unknown as { __netIn(j: string): void }).__netIn(m); }, b);
    }
  };

  await pump(20);
  let hs = await state(host), gs = await state(guest);
  expect(hs.mode).toBe('duel');
  expect(gs.mode).toBe('duel');
  expect(hs.duel!.host).toBe(true);
  expect(gs.duel!.host).toBe(false);
  expect(hs.duel!.remoteName).toBe('Bravo');
  expect(gs.duel!.remoteName).toBe('Alpha');
  expect(gs.duel!.phase).toBe('pre');
  expect(hs.map).toBe('Crucible');

  // Freeze → live.
  await pump(7 * 60 + 20);
  hs = await state(host); gs = await state(guest);
  expect(hs.duel!.phase).toBe('live');
  expect(gs.duel!.phase).toBe('live');

  // Face each other 7 m apart in the open; the host taps the rifle at the guest's chest.
  await place(host, 0, -15, Math.PI, -0.06);
  await place(guest, 0, -8, 0, 0);
  await pump(30);
  hs = await state(host);
  expect(hs.duel!.remote.pos.z).toBeCloseTo(-8, 0);
  await step(host, 1, true);
  await host.screenshot({ path: `${EVIDENCE}/duel-host-view.png` });
  for (let i = 0; i < 10; i++) {
    gs = await state(guest);
    if (!gs.alive) break;
    await host.evaluate(() => window.game!.hold('Mouse0', true));
    await pump(2, 1);
    await host.evaluate(() => window.game!.hold('Mouse0', false));
    await pump(24);
  }
  await pump(8);
  hs = await state(host); gs = await state(guest);
  expect(gs.alive).toBe(false);
  expect(hs.duel!.remote.alive).toBe(false);
  expect(hs.duel!.score).toEqual([1, 0]);
  expect(gs.duel!.score).toEqual([0, 1]);
  expect(gs.duel!.phase).toBe('end');
  await step(guest, 1, true);
  await guest.screenshot({ path: `${EVIDENCE}/duel-guest-round-lost.png` });

  // Round 2 starts with both alive again.
  await pump(4 * 60);
  hs = await state(host); gs = await state(guest);
  expect(gs.duel!.round).toBe(2);
  expect(gs.alive).toBe(true);
  expect(hs.duel!.remote.alive).toBe(true);

  // Tab shows the duel scoreboard: score, both players, the kill on each side.
  await host.evaluate(() => window.game!.hold('Tab', true));
  await step(host, 2);
  const board = host.locator('#scoreboard');
  await expect(board).toBeVisible();
  await expect(board).toContainText('1 : 0');
  await expect(board).toContainText('Opponent');
  await expect(board.locator('tr.me td').nth(4)).toHaveText('1'); // K
  await host.screenshot({ path: `${EVIDENCE}/duel-scoreboard.png` });
  await host.evaluate(() => window.game!.hold('Tab', false));
  await step(host, 2);
  await expect(board).toBeHidden();

  expect(errA).toEqual([]);
  expect(errB).toEqual([]);
  await ctxA.close(); await ctxB.close();
});
