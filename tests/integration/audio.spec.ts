// Audio integration: in a real browser, a click unlocks Web Audio and firing the
// rifle produces an audible (non-silent) signal at the output; volume 0 silences it.
import { expect, test, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const build = (query: string): string => `${pathToFileURL(resolve('dist-single/index.html')).href}?${query}`;

type SynthDbg = { running: boolean; played: number; level(): number; setVolume(v: number): void };
const synth = (page: Page, fn: string) => page.evaluate((f) => {
  const s = (window as unknown as { gameDebug: { game: { synth: SynthDbg } } }).gameDebug.game.synth;
  return f === 'running' ? s.running : f === 'played' ? s.played : f === 'mute' ? (s.setVolume(0), 0) : s.level();
}, fn);
const step = (page: Page, n: number) => page.evaluate((k) => window.game!.step(k, false), n);

/** Fires the rifle for a few frames at a time until the output meter shows sound (or times out). */
async function peakWhileFiring(page: Page, tries = 30): Promise<number> {
  let peak = 0;
  await page.evaluate(() => window.game!.hold('Mouse0', true));
  for (let i = 0; i < tries; i++) {
    await step(page, 2);
    await page.waitForTimeout(30); // the audio clock runs in real time
    peak = Math.max(peak, await synth(page, 'level') as number);
  }
  await page.evaluate(() => window.game!.hold('Mouse0', false));
  return peak;
}

test('a click unlocks audio and gunfire is audible at the output', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(build('manual=1&scene=training'));
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  await step(page, 30);
  expect(await synth(page, 'running')).toBe(false); // no gesture yet: silent, no errors

  await page.mouse.click(640, 360); // the user gesture
  await expect.poll(() => synth(page, 'running')).toBe(true);

  const peak = await peakWhileFiring(page);
  expect(await synth(page, 'played')).toBeGreaterThan(0);
  expect(peak).toBeGreaterThan(0.05);

  // Volume 0 → silence.
  await synth(page, 'mute');
  await page.waitForTimeout(400);
  expect(await peakWhileFiring(page, 12)).toBeLessThan(0.002);
  expect(errors).toEqual([]);
});
