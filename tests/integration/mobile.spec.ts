// Phone / tablet: on-screen touch controls drive the game (landscape phone
// emulation, real touch events through the DevTools protocol).
import { expect, test, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const build = (query: string): string => `${pathToFileURL(resolve('dist-single/index.html')).href}?${query}`;
const EVIDENCE = 'production/qa/evidence';
const PHONE = { viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

type P = { x: number; z: number; yaw: number; ammo: number; crouch: boolean };
const player = (page: Page) => page.evaluate(() => {
  const g = (window as unknown as { gameDebug: { game: { player: { pos: { x: number; z: number }; yaw: number; weapon: { ammo: number }; mover: { crouching: boolean } } } } }).gameDebug.game.player;
  return { x: g.pos.x, z: g.pos.z, yaw: g.yaw, ammo: g.weapon.ammo, crouch: g.mover.crouching } as P;
});
const step = (page: Page, n: number) => page.evaluate((k) => window.game!.step(k, true), n);

test('phone: stick moves, the other thumb looks, FIRE shoots, pause hides the controls', async ({ browser }) => {
  const ctx = await browser.newContext(PHONE);
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(build('manual=1&scene=training'));
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  await step(page, 30);
  await expect(page.locator('#touch')).toBeVisible();
  const cdp = await ctx.newCDPSession(page);
  const touch = (type: string, pts: [number, number][]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });

  // Left thumb pushes the stick up (forward), right thumb drags right (turn right).
  const a = await player(page);
  await touch('touchStart', [[150, 280], [600, 150]]);
  for (let i = 1; i <= 8; i++) { await touch('touchMove', [[150, 280 - i * 8], [600 + i * 8, 150]]); await step(page, 3); }
  await step(page, 30);
  await page.screenshot({ path: `${EVIDENCE}/mobile-controls.png` });
  await touch('touchEnd', []);
  await step(page, 2);
  const b = await player(page);
  expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeGreaterThan(1);
  expect(b.yaw).toBeLessThan(a.yaw); // turned right

  // Hold FIRE.
  const fire = (await page.locator('.tc-fire-r').boundingBox())!;
  await touch('touchStart', [[fire.x + fire.width / 2, fire.y + fire.height / 2]]);
  await step(page, 20);
  await touch('touchEnd', []);
  await step(page, 2);
  expect((await player(page)).ammo).toBeLessThan(b.ammo);

  // CROUCH toggles on and off.
  await page.tap('.tc-crouch'); await step(page, 10);
  expect((await player(page)).crouch).toBe(true);
  await page.tap('.tc-crouch'); await step(page, 10);
  expect((await player(page)).crouch).toBe(false);

  // Pause hides the controls; Resume brings them back.
  await page.tap('[data-act=pause]');
  await step(page, 2);
  expect(await page.evaluate(() => window.game!.scene)).toBe('paused');
  await expect(page.locator('#touch')).toBeHidden();
  await page.tap('[data-act=resume]');
  await step(page, 2);
  await expect(page.locator('#touch')).toBeVisible();
  expect(errors).toEqual([]);
  await ctx.close();
});

test('desktop keeps keyboard and mouse: no touch controls', async ({ page }) => {
  await page.goto(build('manual=1&scene=training'));
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  await step(page, 5);
  expect(await page.locator('#touch').count()).toBe(0);
});
