// Skyrun parkour from the main menu: the course loads in training mode, the
// clock runs, a fall respawns at the last checkpoint, and the finish shows a time.
// Evidence: production/qa/evidence/parkour-*.png.
import { expect, test } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const URL_ = `${pathToFileURL(resolve('dist-single/index.html')).href}?manual=1`;
const EVIDENCE = 'production/qa/evidence';
type G = { gameDebug: { game: {
  mode: string; mapDef: { name: string };
  parkour: { state: string; time: number; checkpoint: number } | null;
  player: { pos: { x: number; y: number; z: number }; placeAt(x: number, y: number, z: number, yaw: number): void; pitch: number };
} } };
const g = <T>(page: import('@playwright/test').Page, fn: string) => page.evaluate(`(() => { const g = window.gameDebug.game; return ${fn}; })()`) as Promise<T>;
const step = (page: import('@playwright/test').Page, n: number, draw = false) => page.evaluate(([k, d]) => window.game!.step(k as number, d as boolean), [n, draw] as const);

test('Skyrun: menu entry starts the course; fall resets to the checkpoint; the finish stops the clock', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(URL_);
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  await step(page, 5);
  await page.click('#menu [data-act=custom]');
  await page.click('#menu [data-act=parkour]');
  await step(page, 30);
  expect(await g<string>(page, 'g.mapDef.name')).toBe('Skyrun');
  expect(await g<string>(page, 'g.parkour.state')).toBe('ready');
  await step(page, 1, true);
  await page.screenshot({ path: `${EVIDENCE}/parkour-start.png` });
  // Step off the start into the course: the clock runs.
  await g(page, 'g.player.placeAt(0, 1.2, -30, Math.PI)');
  await step(page, 30);
  expect(await g<string>(page, 'g.parkour.state')).toBe('running');
  expect(await g<number>(page, 'g.parkour.checkpoint')).toBe(1);
  // Fall off: back on checkpoint 1, clock still running.
  await g(page, 'g.player.placeAt(8, -6, -20, Math.PI)');
  await step(page, 5);
  const pos = await g<{ x: number; y: number; z: number }>(page, '({ ...g.player.pos })');
  expect(Math.hypot(pos.x - 0, pos.z + 30)).toBeLessThan(1);
  expect(pos.y).toBeGreaterThan(1);
  // A view down the course from the mantle wall.
  await g(page, 'g.player.placeAt(0, 6.1, 4, Math.PI)');
  await g(page, 'g.player.pitch = -0.12');
  await step(page, 20, true);
  await page.screenshot({ path: `${EVIDENCE}/parkour-wall-top.png` });
  // Finish.
  await g(page, 'g.player.placeAt(0, 5.4, 45, Math.PI)');
  await step(page, 10);
  expect(await g<string>(page, 'g.parkour.state')).toBe('done');
  await step(page, 1, true);
  await page.screenshot({ path: `${EVIDENCE}/parkour-finish.png` });
  // After the result, back to the start line.
  await step(page, 60 * 4);
  expect(await g<string>(page, 'g.parkour.state')).toBe('ready');
  expect(errors).toEqual([]);
});
