// Stage 3 integration: buy menu, credits, bot buying, scoreboard and minimap,
// driven with ?manual=1. In manual mode the pointer is not locked, so the buy
// menu takes ordinary DOM clicks.
import { expect, test, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const build = (query: string): string => `${pathToFileURL(resolve('dist-single/index.html')).href}?${query}`;
const EVIDENCE = 'production/qa/evidence';

type S = {
  round: { phase: string; round: number };
  credits: number; buyOpen: boolean; armor: number; weapon: string;
  loadout: { primary: string | null; secondary: string | null };
};

async function open(page: Page, query: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(build(query));
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  return errors;
}
const state = (page: Page) => page.evaluate(() => window.game!.state as S);
const step = (page: Page, n: number, draw = false) => page.evaluate(([k, d]) => window.game!.step(k as number, d as boolean), [n, draw] as const);
type Dbg = { game: { player: { id: number }; match: { economy: { add(id: number, n: number): void }; rounds: { skipBuy(): void } } } };

test('buy menu: open with B, buy armour and a rifle with clicks, sell back with right-click', async ({ page }) => {
  const errors = await open(page, 'manual=1&scene=match');
  await step(page, 5, true);
  let s = await state(page);
  expect(s.round.phase).toBe('buy');
  expect(s.credits).toBe(800);
  expect(s.loadout.primary).toBeNull();
  expect(s.weapon).toBe('pistol');

  await page.evaluate(() => window.game!.press('KeyB'));
  await step(page, 2, true);
  expect((await state(page)).buyOpen).toBe(true);
  await expect(page.locator('#buy')).toBeVisible();
  // Rifle is too expensive on 800.
  await expect(page.locator('[data-item="rifle"]')).toHaveClass(/poor/);
  await page.locator('[data-item="light"]').click();
  await step(page, 2, true);
  s = await state(page);
  expect(s.credits).toBe(400);
  expect(s.armor).toBe(25);

  // Rich enough for a rifle (debug credits), buy it, screenshot the menu.
  await page.evaluate(() => { const g = (window as unknown as { gameDebug: Dbg }).gameDebug.game; g.match.economy.add(g.player.id, 3000); });
  await step(page, 2, true);
  await page.locator('[data-item="rifle"]').click();
  await step(page, 2, true);
  s = await state(page);
  expect(s.loadout.primary).toBe('rifle');
  expect(s.weapon).toBe('rifle');
  expect(s.credits).toBe(3400 - 2900);
  await expect(page.locator('[data-item="rifle"]')).toHaveClass(/sell/);
  await page.screenshot({ path: `${EVIDENCE}/stage3-buy-menu.png` });

  // Right-click sells it back.
  await page.locator('[data-item="rifle"]').click({ button: 'right' });
  await step(page, 2, true);
  s = await state(page);
  expect(s.loadout.primary).toBeNull();
  expect(s.credits).toBe(3400);
  await page.locator('[data-item="rifle"]').click();
  await step(page, 2, true);

  // B closes; going live closes it for good.
  await page.evaluate(() => window.game!.press('KeyB'));
  await step(page, 2, true);
  expect((await state(page)).buyOpen).toBe(false);
  await page.evaluate(() => (window as unknown as { gameDebug: Dbg }).gameDebug.game.match.rounds.skipBuy());
  await step(page, 60, true);
  expect((await state(page)).round.phase).toBe('live');
  await page.evaluate(() => window.game!.press('KeyB'));
  await step(page, 2);
  expect((await state(page)).buyOpen).toBe(false);
  await page.screenshot({ path: `${EVIDENCE}/stage3-live-minimap.png` });
  // Scoreboard shows credits + armour columns.
  await page.evaluate(() => window.game!.hold('Tab', true));
  await step(page, 2, true);
  await expect(page.locator('#scoreboard')).toContainText('Credits');
  await page.screenshot({ path: `${EVIDENCE}/stage3-scoreboard.png` });
  await page.evaluate(() => window.game!.hold('Tab', false));
  expect(errors).toEqual([]);
});
