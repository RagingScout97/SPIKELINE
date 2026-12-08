// Stage 6 CP2 movement: running jump onto a waist-high crate, solid ramp sides,
// in the real game (training on Crucible). Screenshots in production/qa/evidence.
import { expect, test, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const build = (query: string): string => `${pathToFileURL(resolve('dist-single/index.html')).href}?${query}`;
const EVIDENCE = 'production/qa/evidence';
type P = { pos: { x: number; y: number; z: number }; pitch: number; placeAt(x: number, y: number, z: number, yaw: number): void };
const player = (page: Page) => page.evaluate(() => { const p = (window as unknown as { gameDebug: { game: { player: P } } }).gameDebug.game.player; return { ...p.pos }; });
const place = (page: Page, x: number, z: number, yaw: number, pitch = 0) => page.evaluate(([a, b, c, d]) => {
  const p = (window as unknown as { gameDebug: { game: { player: P } } }).gameDebug.game.player;
  p.placeAt(a, 0, b, c); p.pitch = d;
}, [x, z, yaw, pitch] as const);
const step = (page: Page, n: number, draw = false) => page.evaluate(([k, d]) => window.game!.step(k as number, d as boolean), [n, draw] as const);
const hold = (page: Page, code: string, down: boolean) => page.evaluate(([c, d]) => window.game!.hold(c as string, d as boolean), [code, down] as const);

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(build('manual=1&scene=training'));
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  await step(page, 60);
  return errors;
}

test('a running jump lands on a 1.2 m crate', async ({ page }) => {
  const errors = await open(page);
  // Crate (-15, -12), 2 × 2 m, 1.2 m tall: start 3 m south of its face, facing it (−Z).
  await place(page, -15, -8, 0, -0.35);
  await hold(page, 'KeyW', true);
  for (let i = 0; i < 40; i++) {
    const p = await player(page);
    if (p.z < -10.2) { await hold(page, 'Space', true); await step(page, 2); await hold(page, 'Space', false); break; }
    await step(page, 1);
  }
  let top = 0;
  for (let i = 0; i < 40; i++) {
    await step(page, 1);
    top = Math.max(top, (await player(page)).y);
    if ((await player(page)).z < -12) await hold(page, 'KeyW', false);
  }
  await step(page, 1, true);
  await page.screenshot({ path: `${EVIDENCE}/stage6-cp2-on-crate.png` });
  expect(top).toBeGreaterThan(1.15);
  expect((await player(page)).y).toBeCloseTo(1.2, 1);
  expect(errors).toEqual([]);
});

test('running into the side of a ramp is blocked like a wall', async ({ page }) => {
  const errors = await open(page);
  // West ramp x −9 … −3 (rises toward +x to the 3.5 m block), z −1.5 … 1.5.
  // At x = −4.5 the surface is ~2.6 m up: run north into its south side.
  await place(page, -4.5, -4, Math.PI, 0);
  await hold(page, 'KeyW', true);
  await step(page, 60);
  await hold(page, 'KeyW', false);
  const p = await player(page);
  await step(page, 1, true);
  await page.screenshot({ path: `${EVIDENCE}/stage6-cp2-ramp-side.png` });
  expect(p.z).toBeLessThan(-1.5);
  expect(p.y).toBeLessThan(0.05);
  expect(errors).toEqual([]);
});
