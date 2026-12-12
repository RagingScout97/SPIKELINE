// Menu art: map cards show rendered pictures (assets/maps), the main menu
// tours each map with camera shots (src/data/mapShots.ts), callout labels are
// hidden behind the menu and shown again in play, and the room header shows
// the map. Screenshots: production/qa/evidence/menu-art-*.png
import { expect, test, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const EVIDENCE = 'production/qa/evidence';
const build = (q: string) => `${pathToFileURL(resolve('dist-single/index.html')).href}?${q}`;
const step = (p: Page, n: number) => p.evaluate((k) => window.game!.step(k, true), n);
const dbg = <T>(p: Page, fn: string) => p.evaluate(`(g => ${fn})(window.gameDebug.game)`) as Promise<T>;

async function open(page: Page, q = 'manual=1'): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(build(q));
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  return errors;
}

test('map cards show the map pictures; editor-style maps keep the drawn card', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const errors = await open(page);
  await page.click('[data-act=play]');
  await page.click('[data-mode=spike]');
  const art = page.locator('#menu .mm-card.map .map-art.photo');
  await expect(art).toHaveCount(2); // Foundry, Tidewater
  // Each picture actually loads (inlined data URL in the single-file build).
  const sizes = await art.evaluateAll(els => Promise.all(els.map(el => new Promise<number>((res) => {
    const url = getComputedStyle(el).backgroundImage.slice(5, -2);
    const img = new Image(); img.onload = () => res(img.naturalWidth); img.onerror = () => res(0); img.src = url;
  }))));
  expect(sizes.every(w => w >= 640)).toBe(true);
  await step(page, 2); await page.waitForTimeout(300);
  await page.screenshot({ path: `${EVIDENCE}/menu-art-maps-spike.png` });
  await page.keyboard.press('Escape');
  await page.click('[data-mode=tdm]');
  await expect(art).toHaveCount(3); // Lanternyard, Coralpoint, Skydeck
  await page.screenshot({ path: `${EVIDENCE}/menu-art-maps-small.png` });
  expect(errors).toEqual([]);
});

test('main menu tours the map: shots change, labels hidden; labels return in play', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const errors = await open(page);
  const cam = () => dbg<number[]>(page, '[g.sm.camera.position.x, g.sm.camera.position.y, g.sm.camera.position.z]');
  await step(page, 30);
  const a = await cam();
  expect(await dbg<boolean>(page, 'g.labelSprites.length > 0 && g.labelSprites.every(l => !l.visible)')).toBe(true);
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${EVIDENCE}/menu-art-tour-1.png` });
  await step(page, 60 * 10); // past one shot (9 s)
  const b = await cam();
  expect(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])).toBeGreaterThan(5);
  // The shot is held low enough to see the map, not the old 45 m orbit.
  expect(b[1]).toBeLessThan(40);
  await page.screenshot({ path: `${EVIDENCE}/menu-art-tour-2.png` });
  await dbg(page, `g.startMatch({ mode: 'tdm', mapId: '' })`);
  await step(page, 5);
  expect(await dbg<boolean>(page, 'g.labelSprites.every(l => l.visible)')).toBe(true);
  expect(await dbg<string>(page, 'document.querySelector("#menu-fade").style.opacity')).toBe('0');
  expect(errors).toEqual([]);
});

test('room header shows the picture of the room\'s map', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const errors = await open(page, 'manual=1&net=loopback');
  await page.click('[data-act=host]');
  await page.click('[data-mode=tdm]');
  await page.click('[data-act=next]');
  await page.click('[data-act=host-go]');
  await page.click('[data-lock]');
  await expect(page.locator('#lobby-view .lv-top.photo')).toBeVisible();
  await step(page, 2); await page.waitForTimeout(300);
  await page.screenshot({ path: `${EVIDENCE}/menu-art-room.png` });
  expect(errors).toEqual([]);
});
