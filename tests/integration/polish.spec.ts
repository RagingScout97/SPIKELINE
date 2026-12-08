// Stage 4 polish: key rebinding, graphics quality preset, damage hit flash.
import { expect, test, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const build = (query: string): string => `${pathToFileURL(resolve('dist-single/index.html')).href}?${query}`;
const EVIDENCE = 'production/qa/evidence';

type Dbg = { gameDebug: { game: {
  input: { bindings: Record<string, string[]> };
  sm: { shadowSize: number; renderer: { getPixelRatio(): number }; sun: { castShadow: boolean } };
  player: { placeAt(x: number, y: number, z: number, yaw: number): void; pitch: number; pos: { y: number } };
  views: { combatant: { name: string }; model: { hitFlashLeft: number } }[];
} } };

async function open(page: Page, query: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(build(query));
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  return errors;
}
const step = (page: Page, n: number, draw = true) => page.evaluate(([k, d]) => window.game!.step(k as number, d as boolean), [n, draw] as const);

test('keys can be rebound from settings and persist into play', async ({ page }) => {
  const errors = await open(page, 'manual=1');
  await page.evaluate(() => localStorage.clear());
  await page.click('[data-act="settings"]');
  await page.click('[data-act="keybinds"]');
  await page.click('[data-bind="jump"]');
  await expect(page.locator('[data-bind="jump"]')).toHaveText('Press a key…');
  await page.screenshot({ path: `${EVIDENCE}/stage4-keybinds-listening.png` });
  await page.keyboard.press('KeyV');
  await expect(page.locator('[data-bind="jump"]')).toHaveText('V');
  // Rebinding reload onto F swaps plant/defuse to R.
  await page.click('[data-bind="reload"]');
  await page.keyboard.press('KeyF');
  await expect(page.locator('[data-bind="reload"]')).toHaveText('F');
  await expect(page.locator('[data-bind="interact"]')).toHaveText('R');
  await page.screenshot({ path: `${EVIDENCE}/stage4-keybinds.png` });
  expect(await page.evaluate(() => (window as unknown as Dbg).gameDebug.game.input.bindings.jump)).toEqual(['KeyV']);

  // A fresh load reads the saved bindings: V jumps, Space no longer does.
  await page.goto(build('manual=1&scene=training'));
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  await step(page, 60, false);
  await page.evaluate(() => window.game!.hold('Space', true));
  await step(page, 10, false);
  await page.evaluate(() => window.game!.hold('Space', false));
  expect(await page.evaluate(() => (window as unknown as Dbg).gameDebug.game.player.pos.y)).toBeLessThan(0.05);
  await page.evaluate(() => window.game!.hold('KeyV', true));
  await step(page, 10, false);
  await page.evaluate(() => window.game!.hold('KeyV', false));
  expect(await page.evaluate(() => (window as unknown as Dbg).gameDebug.game.player.pos.y)).toBeGreaterThan(0.3);

  // Reset restores the defaults.
  await page.goto(build('manual=1'));
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  await page.click('[data-act="settings"]');
  await page.click('[data-act="keybinds"]');
  await page.click('[data-act="resetKeys"]');
  await expect(page.locator('[data-bind="jump"]')).toHaveText('Space');
  await page.click('[data-act="settings"]');
  await page.click('[data-act="back"]');
  await page.click('[data-act="controls"]');
  await expect(page.locator('.keys')).toContainText('Ctrl / C');
  await page.evaluate(() => localStorage.clear());
  expect(errors).toEqual([]);
});

test('graphics quality changes resolution cap and shadows live', async ({ page }) => {
  const errors = await open(page, 'manual=1');
  await page.evaluate(() => localStorage.clear());
  const gfx = () => page.evaluate(() => {
    const sm = (window as unknown as Dbg).gameDebug.game.sm;
    return { shadow: sm.shadowSize, cast: sm.sun.castShadow, ratio: sm.renderer.getPixelRatio() };
  });
  expect((await gfx()).shadow).toBe(4096);
  await page.click('[data-act="settings"]');
  await page.selectOption('select[data-key="graphics"]', 'low');
  await step(page, 5);
  expect(await gfx()).toEqual({ shadow: 0, cast: false, ratio: 1 });
  await page.screenshot({ path: `${EVIDENCE}/stage4-settings.png` });
  await page.selectOption('select[data-key="graphics"]', 'medium');
  await step(page, 5);
  const m = await gfx();
  expect(m.shadow).toBe(2048);
  expect(m.cast).toBe(true);
  await page.click('[data-act="back"]');
  await step(page, 5);
  await page.screenshot({ path: `${EVIDENCE}/stage4-menu-medium.png` });
  await page.evaluate(() => localStorage.clear());
  expect(errors).toEqual([]);
});

test('a damaged character flashes briefly', async ({ page }) => {
  const errors = await open(page, 'manual=1&scene=training');
  await step(page, 30);
  // Static dummy 5 at (-14, 0, 24) on Crucible; stand 7 m south facing +Z (same setup as stage1).
  await page.evaluate(() => {
    const g = (window as unknown as Dbg).gameDebug.game;
    g.player.placeAt(-14, 0, 17, Math.PI); g.player.pitch = -0.06;
  });
  await step(page, 70);
  await page.evaluate(() => window.game!.hold('Mouse0', true));
  await step(page, 2);
  await page.evaluate(() => window.game!.hold('Mouse0', false));
  const flashing = await page.evaluate(() => (window as unknown as Dbg).gameDebug.game.views.filter(v => v.model.hitFlashLeft > 0).length);
  expect(flashing).toBe(1);
  await page.screenshot({ path: `${EVIDENCE}/stage4-hit-flash.png` });
  await step(page, 20);
  const after = await page.evaluate(() => (window as unknown as Dbg).gameDebug.game.views.filter(v => v.model.hitFlashLeft > 0).length);
  expect(after).toBe(0);
  expect(errors).toEqual([]);
});

test('bot difficulty setting is saved and applied to bots', async ({ page }) => {
  const errors = await open(page, 'manual=1');
  await page.evaluate(() => localStorage.clear());
  const skill = () => page.evaluate(() => (window as unknown as { gameDebug: { botDifficulty(): string } }).gameDebug.botDifficulty());
  expect(await skill()).toBe('normal');
  await page.click('[data-act="settings"]');
  await page.selectOption('select[data-key="botDifficulty"]', 'easy');
  expect(await skill()).toBe('easy');
  await step(page, 3);
  await page.screenshot({ path: `${EVIDENCE}/stage6-cp1-settings.png` });
  await page.reload();
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  expect(await skill()).toBe('easy');
  await page.goto(build('manual=1&botskill=hard'));
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  expect(await skill()).toBe('hard');
  await page.evaluate(() => localStorage.clear());
  expect(errors).toEqual([]);
});
