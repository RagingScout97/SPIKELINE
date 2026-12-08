// Map editor (Stage 6 CP5): build a small map with the mouse and toolbar, validate,
// save, walk-test it, play it vs bots, find it in the menu, and round-trip JSON.
// Evidence: production/qa/evidence/stage6-cp5-*.png.
import { expect, test, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const build = (query: string): string => `${pathToFileURL(resolve('dist-single/index.html')).href}?${query}`;
const EVIDENCE = 'production/qa/evidence';

type Ed = {
  file: { name: string; blocks: unknown[]; ramps: unknown[]; dmSpawns: unknown[] };
  sel: { t: string; i: number } | null;
  issues: { level: string; msg: string }[];
  placeAt(tool: string, x: number, y: number, z: number): unknown;
  select(s: { t: string; i: number } | null): void;
  validate(): unknown;
  loadJson(t: string): string | null;
};
type W = { gameDebug: { editor(): Ed; game: { debugState(): Record<string, unknown>; combatants: unknown[]; player: { placeAt(x: number, y: number, z: number, yaw: number): void } } } };

const ed = <T>(page: Page, fn: (e: Ed) => T) => page.evaluate((src) => {
  const e = (window as unknown as W).gameDebug.editor();
  return (new Function('e', `return (${src})(e)`))(e);
}, fn.toString()) as Promise<T>;
const state = (page: Page) => page.evaluate(() => (window as unknown as W).gameDebug.game.debugState()) as Promise<{ state: string; mode: string; map: string; pos: { x: number; y: number; z: number } }>;
const step = (page: Page, n: number) => page.evaluate((k) => window.game!.step(k, true), n);
/** Pause the way Esc does: release pointer lock, then open the pause menu. */
const pause = (page: Page) => page.evaluate(() => {
  if (document.pointerLockElement) document.exitPointerLock();
  (window as unknown as { gameDebug: { game: { pause(): void } } }).gameDebug.game.pause();
});

async function open(page: Page, query: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(build(query));
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  return errors;
}

test('build a map in the editor, validate, save, walk-test and play it vs bots', async ({ page }) => {
  const errors = await open(page, 'manual=1&editor');
  await page.evaluate(() => localStorage.removeItem('spikeline.maps.v1'));
  await expect(page.locator('#editor')).toBeVisible();
  await step(page, 2);

  // Name it.
  await page.fill('.ed-name', 'Test Yard');
  await page.locator('.ed-name').blur();
  expect(await ed(page, e => e.file.name)).toBe('Test Yard');

  // Mouse: pick the Wall tool and click empty ground (screen point left of centre).
  const before = await ed(page, e => e.file.blocks.length);
  await page.click('[data-tool="wall"]');
  await page.mouse.click(420, 420);
  expect(await ed(page, e => e.file.blocks.length)).toBe(before + 1);
  await page.keyboard.press('Escape'); // back to Select

  // Precise placement (API): platform + ramp up to it + stairs + extra spawns.
  await ed(page, e => { e.placeAt('platform', -4, 0, -12); e.placeAt('stairs', 12, 0, -10); e.placeAt('dm', 0, 0, 12); e.placeAt('orb', -12, 0, 6); e.placeAt('ramp', -4, 0, -6); });
  // The new ramp climbs toward +z; rotate it twice (R) so it climbs toward −z onto the platform.
  await page.keyboard.press('KeyR');
  await page.keyboard.press('KeyR');
  expect(await page.evaluate(() => (window as unknown as { gameDebug: { editor(): { file: { ramps: { axis: string; y0: number; y1: number; min: number[]; max: number[] }[] } } } }).gameDebug.editor().file.ramps[1]))
    .toEqual(expect.objectContaining({ axis: 'z', y0: 2.5, y1: 0, min: [-5.25, -9], max: [-2.75, -3] }));
  // Nudge the selection with the keyboard: one grid step right.
  await ed(page, e => e.select({ t: 'dm', i: 4 }));
  await page.keyboard.press('ArrowRight');
  expect(await page.evaluate(() => ((window as unknown as W).gameDebug.editor().file.dmSpawns[4] as number[])[0])).toBe(0.5);
  // Undo it.
  await page.click('[data-act="undo"]');
  expect(await page.evaluate(() => ((window as unknown as W).gameDebug.editor().file.dmSpawns[4] as number[])[0])).toBe(0);

  // Validate: no errors.
  await page.click('[data-act="validate"]');
  await expect(page.locator('.ed-side h3 .good')).toContainText('0 errors');
  await step(page, 2);
  await page.screenshot({ path: `${EVIDENCE}/stage6-cp5-editor.png` });

  // A spawn inside the wall is reported and can be focused.
  await ed(page, e => { e.placeAt('dm', -4, 2.5, -12); }); // on top of the platform: fine
  await ed(page, e => { e.placeAt('cover', 0, 0, 12); }); // crate over spawn 5 → stuck
  await page.click('[data-act="validate"]');
  await expect(page.locator('.ed-issues li.error')).toContainText('inside something solid');
  await step(page, 2);
  await page.screenshot({ path: `${EVIDENCE}/stage6-cp5-validation.png` });
  await page.click('[data-act="undo"]');
  await page.click('[data-act="validate"]');
  await expect(page.locator('.ed-side h3 .good')).toContainText('0 errors');

  // Save.
  await page.click('[data-act="save"]');
  await expect(page.locator('.ed-state')).toHaveText('saved');
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('spikeline.maps.v1') ?? '[]') as { id: string }[]);
  expect(stored.map(m => m.id)).toEqual(['custom-test-yard']);

  // Walk test: the player is on the map and can walk.
  await page.click('[data-act="walk"]');
  let s = await state(page);
  expect(s.state).toBe('playing');
  expect(s.mode).toBe('training');
  expect(s.map).toBe('Test Yard');
  const p0 = s.pos;
  await page.evaluate(() => window.game!.hold('KeyW', true));
  await step(page, 40);
  await page.evaluate(() => window.game!.hold('KeyW', false));
  s = await state(page);
  expect(Math.hypot(s.pos.x - p0.x, s.pos.z - p0.z)).toBeGreaterThan(2);
  await page.screenshot({ path: `${EVIDENCE}/stage6-cp5-walk-test.png` });

  // Walk up the ramp (x=−4, z −3 → −9) onto the platform (z −15..−9, top 2.5 m).
  await page.evaluate(() => (window as unknown as W).gameDebug.game.player.placeAt(-4, 0, -1.5, 0)); // below the low end, facing −z
  await page.evaluate(() => window.game!.hold('KeyW', true));
  await step(page, 120);
  await page.evaluate(() => window.game!.hold('KeyW', false));
  s = await state(page);
  expect(s.pos.y).toBeCloseTo(2.5, 1);
  expect(s.pos.z).toBeLessThan(-9);
  await page.screenshot({ path: `${EVIDENCE}/stage6-cp5-walk-platform.png` });

  // Pause → "Back to editor".
  await pause(page);
  await expect(page.locator('#menu [data-act="quit"]')).toContainText('Back to editor');
  await page.click('#menu [data-act="quit"]');
  await expect(page.locator('#editor')).toBeVisible();
  expect((await state(page)).state).toBe('menu');
  expect(await ed(page, e => e.file.name)).toBe('Test Yard');

  // Play vs bots (FFA) on it.
  await page.click('[data-act="bots"]');
  s = await state(page);
  expect(s.mode).toBe('ffa');
  expect(s.map).toBe('Test Yard');
  expect(await page.evaluate(() => (window as unknown as W).gameDebug.game.combatants.length)).toBeGreaterThan(3);
  await step(page, 240);
  await page.screenshot({ path: `${EVIDENCE}/stage6-cp5-bots.png` });
  await pause(page);
  await page.click('#menu [data-act="quit"]');
  await expect(page.locator('#editor')).toBeVisible();

  // Exit to the main menu.
  await page.click('[data-act="exit"]');
  await expect(page.locator('#editor')).toBeHidden();
  await expect(page.locator('#menu [data-act="editor"]')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a saved custom map shows up for Free for All in the menu (offline only)', async ({ page }) => {
  const errors = await open(page, 'manual=1&editor');
  await page.evaluate(() => localStorage.removeItem('spikeline.maps.v1'));
  await page.fill('.ed-name', 'Menu Map');
  await page.locator('.ed-name').blur();
  await page.click('[data-act="save"]');
  await page.goto(build('manual=1'));
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  await page.click('#menu [data-act="play"]');
  await page.click('[data-mode="ffa"]');
  await expect(page.locator('[data-map="custom-menu-map"]')).toBeVisible();
  await page.click('[data-map="custom-menu-map"]');
  await page.click('[data-act="next"]').catch(() => undefined);
  await expect(page.locator('[data-play="bots"]')).toBeVisible();
  await expect(page.locator('[data-play="quick"]')).toHaveCount(0);
  await page.screenshot({ path: `${EVIDENCE}/stage6-cp5-menu.png` });
  await page.evaluate(() => localStorage.removeItem('spikeline.maps.v1'));
  expect(errors).toEqual([]);
});

test('import rejects bad files and accepts an exported map; built-in maps open as copies', async ({ page }) => {
  const errors = await open(page, 'manual=1&editor');
  expect(await ed(page, e => e.loadJson('{"format":"nope"}'))).toContain('format');
  await expect(page.locator('.ed-toast')).toContainText('Import failed');
  await page.click('[data-act="open"]');
  await page.click('[data-copy="coralpoint"]');
  expect(await ed(page, e => e.file.name)).toBe('Coralpoint (copy)');
  expect(await ed(page, e => e.file.blocks.length)).toBeGreaterThan(20);
  await step(page, 2);
  await page.screenshot({ path: `${EVIDENCE}/stage6-cp5-copy.png` });
  const json = await page.evaluate(() => JSON.stringify((window as unknown as W).gameDebug.editor().file));
  expect(await ed(page, e => e.loadJson(JSON.stringify({ ...e.file, name: 'Reimported' })))).toBeNull();
  expect(await ed(page, e => e.file.name)).toBe('Reimported');
  expect(json.length).toBeGreaterThan(1000);
  expect(errors).toEqual([]);
});

for (const id of ['arena', 'lanternyard', 'coralpoint', 'foundry', 'tidewater']) {
  test(`built-in map ${id}: opens in the editor, validates clean, walk test works`, async ({ page }) => {
    const errors = await open(page, 'manual=1&editor');
    await page.click('[data-act="open"]');
    await page.click(`[data-copy="${id}"]`);
    await page.click('[data-act="validate"]');
    await expect(page.locator('.ed-side h3 .good')).toHaveText('0 errors · 0 warnings');
    await page.click('[data-act="walk"]');
    const s0 = await state(page);
    expect(s0.mode).toBe('training');
    await page.evaluate(() => { window.game!.hold('KeyW', true); window.game!.hold('KeyD', true); });
    await step(page, 60);
    await page.evaluate(() => { window.game!.hold('KeyW', false); window.game!.hold('KeyD', false); window.game!.hold('Space', true); });
    await step(page, 30);
    await page.evaluate(() => window.game!.hold('Space', false));
    await step(page, 30);
    const s1 = await state(page);
    expect(Math.hypot(s1.pos.x - s0.pos.x, s1.pos.z - s0.pos.z)).toBeGreaterThan(2);
    expect(s1.pos.y).toBeGreaterThan(-0.5); // never through the floor
    await page.screenshot({ path: `${EVIDENCE}/stage6-cp7-walk-${id}.png` });
    await pause(page);
    await page.click('#menu [data-act="quit"]');
    await expect(page.locator('#editor')).toBeVisible();
    expect(errors).toEqual([]);
  });
}
