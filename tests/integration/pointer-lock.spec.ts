// A match that cannot hold the mouse (lock refused or dropped) must pause, not
// keep running with a free cursor that can wander onto another monitor.
import { expect, test } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

test('playing without pointer lock pauses the game instead of leaving the cursor free', async ({ page }) => {
  // No ?manual=1: the real game loop runs, and a headless browser never grants pointer lock.
  await page.goto(pathToFileURL(resolve('dist-single/index.html')).href);
  await expect.poll(() => page.evaluate(() => typeof (window as unknown as { gameDebug?: unknown }).gameDebug)).toBe('object');
  await page.evaluate(() => (window as unknown as { gameDebug: { play(m: string): void } }).gameDebug.play('training'));
  const state = () => page.evaluate(() => (window as unknown as { gameDebug: { game: { state: string } } }).gameDebug.game.state);
  await expect.poll(state, { timeout: 20000 }).toBe('paused');
  await expect(page.locator('#menu [data-act=resume]')).toBeVisible();
});
