// Weapon redesign evidence: new weapons, knife slashes, revolver reload, skins, buy menu.
import { expect, test, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const build = (query: string): string => `${pathToFileURL(resolve('dist-single/index.html')).href}?${query}`;
const EVIDENCE = 'production/qa/evidence';

async function open(page: Page, query: string, skins?: Record<string, string>): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  if (skins) {
    await page.addInitScript((s) => {
      localStorage.setItem('spikeline.weaponSkins', JSON.stringify(s));
      localStorage.setItem('spikeline.progress', JSON.stringify({ xp: 10_000_000 }));
    }, skins);
  }
  await page.goto(build(query));
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  return errors;
}
const step = (page: Page, n: number, draw = true) => page.evaluate(([k, d]) => window.game!.step(k as number, d as boolean), [n, draw] as const);
const tap = (page: Page, key: string) => page.evaluate(k => window.game!.press(k), key);
const hold = (page: Page, key: string, on: boolean) => page.evaluate(([k, o]) => window.game!.hold(k as string, o as boolean), [key, on] as const);
const weapon = (page: Page) => page.evaluate(() => (window.game!.state as { weapon: string }).weapon);

async function place(page: Page): Promise<void> {
  await page.evaluate(() => {
    const g = (window as unknown as { gameDebug: { game: { player: { placeAt(x: number, y: number, z: number, yaw: number): void; pitch: number } } } }).gameDebug.game;
    g.player.placeAt(0, 0, -26, Math.PI); g.player.pitch = 0;
  });
  await step(page, 60, false);
}

test('knife slashes alternate, revolver reload', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = await open(page, 'manual=1&scene=training');
  await place(page);
  await tap(page, 'Digit3'); await step(page, 60, false);
  expect(await weapon(page)).toBe('knife');
  await hold(page, 'Mouse0', true); await step(page, 5); await hold(page, 'Mouse0', false);
  await page.screenshot({ path: `${EVIDENCE}/weapons-knife-slash-a.png` });
  await step(page, 40, false);
  await hold(page, 'Mouse0', true); await step(page, 5); await hold(page, 'Mouse0', false);
  await page.screenshot({ path: `${EVIDENCE}/weapons-knife-slash-b.png` });
  // Swap the sidearm for the revolver (debug: same instance class, revolver definition).
  await page.evaluate(() => {
    type W = { def: Record<string, unknown>; constructor: new (d: unknown) => W };
    const p = (window as unknown as { gameDebug: { game: { player: { loadout: { secondary: W }; activeSlot: string } } } }).gameDebug.game.player;
    const d = { ...p.loadout.secondary.def, id: 'revolver', model: 'revolver', magSize: 6, reloadTime: 2.2 };
    p.loadout.secondary = new p.loadout.secondary.constructor(d);
  });
  await tap(page, 'Digit1'); await step(page, 10, false);
  await tap(page, 'Digit2'); await step(page, 60);
  await page.screenshot({ path: `${EVIDENCE}/weapons-revolver-hip.png` });
  await hold(page, 'Mouse2', true); await step(page, 30);
  await page.screenshot({ path: `${EVIDENCE}/weapons-revolver-ads.png` });
  await hold(page, 'Mouse2', false); await step(page, 20, false);
  await hold(page, 'Mouse0', true); await step(page, 2, false); await hold(page, 'Mouse0', false);
  await step(page, 60, false);
  await tap(page, 'KeyR');
  await step(page, Math.round(2.2 * 60 * 0.5));
  await page.screenshot({ path: `${EVIDENCE}/weapons-revolver-reload.png` });
  expect(errors).toEqual([]);
});

test('weapon skins on the viewmodel', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = await open(page, 'manual=1&scene=training', { rifle: 'tiger', smg: 'neon', sniper: 'arctic', shotgun: 'gold', burst: 'carbon', marksman: 'crimson', knife: 'void', pistol: 'viper' });
  await place(page);
  await step(page, 30);
  await page.screenshot({ path: `${EVIDENCE}/weapons-skin-rifle-tiger.png` });
  for (const name of ['smg', 'sniper', 'shotgun', 'burst', 'marksman']) {
    await tap(page, 'KeyB'); await step(page, 80);
    expect(await weapon(page)).toBe(name);
    await page.screenshot({ path: `${EVIDENCE}/weapons-skin-${name}.png` });
  }
  await tap(page, 'Digit2'); await step(page, 60);
  await page.screenshot({ path: `${EVIDENCE}/weapons-skin-pistol.png` });
  await tap(page, 'Digit3'); await step(page, 60);
  await page.screenshot({ path: `${EVIDENCE}/weapons-skin-knife.png` });
  expect(errors).toEqual([]);
});
