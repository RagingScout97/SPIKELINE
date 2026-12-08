// Spatial audio (Stage 6 CP4): render a gunshot offline through the real voice chain
// (place → lowpass → HRTF panner) and prove left, right, front, behind and walled differ.
import { expect, test, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const build = (query: string): string => `${pathToFileURL(resolve('dist-single/index.html')).href}?${query}`;

interface Stats { left: number; right: number; high: number }
const renderAt = (page: Page, x: number, y: number, z: number, occluded = false) => page.evaluate(
  ([px, py, pz, occ]) => (window as unknown as { gameDebug: { renderAt(p: { x: number; y: number; z: number }, o: boolean): Promise<Stats> } })
    .gameDebug.renderAt({ x: px as number, y: py as number, z: pz as number }, occ as boolean),
  [x, y, z, occluded] as const);

test('a gunshot is louder in the near ear, duller from behind and through a wall', async ({ page }) => {
  await page.goto(build('manual=1'));
  await expect.poll(() => page.evaluate(() => typeof (window as unknown as { gameDebug?: { renderAt?: unknown } }).gameDebug?.renderAt)).toBe('function');

  const right = await renderAt(page, 10, 0, 0);
  const left = await renderAt(page, -10, 0, 0);
  const front = await renderAt(page, 0, 0, -10);
  const behind = await renderAt(page, 0, 0, 10);
  const walled = await renderAt(page, 0, 0, -10, true);
  console.log(JSON.stringify({ right, left, front, behind, walled }));

  // Left / right: the near ear is clearly louder (>2x).
  expect(right.right).toBeGreaterThan(right.left * 2);
  expect(left.left).toBeGreaterThan(left.right * 2);
  // Front is balanced.
  expect(front.left / front.right).toBeGreaterThan(0.8);
  expect(front.left / front.right).toBeLessThan(1.25);
  // Behind: same distance, but less high end (duller) than in front.
  const brightness = (s: Stats) => s.high / ((s.left + s.right) / 2);
  expect(brightness(behind)).toBeLessThan(brightness(front) * 0.85);
  // Wall: quieter and duller.
  expect(walled.left + walled.right).toBeLessThan((front.left + front.right) * 0.7);
  expect(brightness(walled)).toBeLessThan(brightness(front) * 0.7);
});

test('settings have separate effects / footsteps / interface volume sliders that are saved', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(build('manual=1'));
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  await page.evaluate(() => localStorage.clear());
  await page.click('[data-act="settings"]');
  for (const k of ['sfxVolume', 'stepVolume', 'uiVolume']) await expect(page.locator(`input[data-key="${k}"]`)).toBeVisible();
  await page.locator('input[data-key="stepVolume"]').fill('0.3');
  await expect(page.locator('input[data-key="stepVolume"] + .val')).toHaveText('30%');
  await page.evaluate(() => window.game!.step(3, true));
  await page.screenshot({ path: 'production/qa/evidence/stage6-cp4-audio-settings.png' });
  await page.reload();
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  await page.click('[data-act="settings"]');
  await expect(page.locator('input[data-key="stepVolume"]')).toHaveValue('0.3');
  await page.evaluate(() => localStorage.clear());
  expect(errors).toEqual([]);
});
