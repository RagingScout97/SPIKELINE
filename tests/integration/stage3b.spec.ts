// Stage 3b integration: agent select → match with the chosen agent, ability
// HUD, casting a smoke in the live round, status overlays. ?manual=1.
import { expect, test, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const build = (query: string): string => `${pathToFileURL(resolve('dist-single/index.html')).href}?${query}`;
const EVIDENCE = 'production/qa/evidence';

type S = {
  state: string; agent: string; round: { phase: string };
  abilities: { charges: number[]; ult: number } | null;
  status: { blind: number };
  entities: { kind: string; state: string; blocksSight: boolean }[];
};
type Dbg = { game: { match: { rounds: { skipBuy(): void } }; player: { status: { applyBlind(s: number): void } } } };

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
const dbg = <T>(page: Page, fn: (d: Dbg) => T) => page.evaluate(`(${fn.toString()})(window.gameDebug)`) as Promise<T>;

test('agent select: pick Mist, lock in, cast a smoke that shows in the world and the HUD', async ({ page }) => {
  const errors = await open(page, 'manual=1');
  await step(page, 2, true);
  // PLAY → 5v5 Spike, vs bots, auto side → agent select.
  await page.locator('[data-act="play"]').click();
  await page.locator('[data-mode="spike"]').click();
  await page.locator('[data-play="bots"]').click();
  await page.locator('[data-team="auto"]').click();
  await page.locator('[data-act="start"]').click();
  await expect(page.locator('#agent-select')).toBeVisible();
  await expect(page.locator('#agent-select .as-card')).toHaveCount(6);
  await page.locator('[data-agent="mist"]').click();
  await expect(page.locator('#agent-select .as-big')).toHaveText('MIST');
  await page.screenshot({ path: `${EVIDENCE}/stage3b-agent-select.png` });
  await page.locator('[data-lock]').click();
  await step(page, 3, true);
  let s = await state(page);
  expect(s.state).toBe('playing');
  expect(s.agent).toBe('mist');
  await expect(page.locator('#abilities .ab')).toHaveCount(4);
  await expect(page.locator('#abilities .agent-name')).toHaveText('MIST');

  // Buy phase: abilities are disabled. Go live, look slightly up, throw a Smoke Orb (Z).
  await page.evaluate(() => window.game!.press('KeyZ'));
  await step(page, 2);
  expect((await state(page)).entities.filter(e => e.kind === 'smokeOrb')).toHaveLength(0);
  await dbg(page, d => d.game.match.rounds.skipBuy());
  await step(page, 30);
  const before = (await state(page)).abilities!.charges[0];
  await page.evaluate(() => (window as unknown as { gameDebug: { look(x: number, y: number): void } }).gameDebug.look(0, -60));
  await step(page, 1);
  await page.evaluate(() => window.game!.press('KeyZ'));
  await step(page, 150);
  s = await state(page);
  expect(s.abilities!.charges[0]).toBe(before - 1);
  const smoke = s.entities.find(e => e.kind === 'smokeOrb');
  expect(smoke?.state).toBe('smoke');
  expect(smoke?.blocksSight).toBe(true);
  await page.evaluate(() => (window as unknown as { gameDebug: { look(x: number, y: number): void } }).gameDebug.look(0, 60));
  await step(page, 2, true);
  await page.screenshot({ path: `${EVIDENCE}/stage3b-smoke.png` });

  // Blind overlay follows the player's blind status.
  await dbg(page, d => d.game.player.status.applyBlind(2));
  await step(page, 2, true);
  // Fades in fast but not in a single frame (you see it coming)…
  expect(await page.locator('#blind-overlay').evaluate(e => Number(getComputedStyle(e).opacity))).toBeLessThan(0.9);
  await step(page, 8, true);
  const op = await page.locator('#blind-overlay').evaluate(e => Number(getComputedStyle(e).opacity));
  expect(op).toBeGreaterThan(0.9);
  await page.screenshot({ path: `${EVIDENCE}/stage3b-blinded.png` });
  await step(page, 150);
  expect(await page.locator('#blind-overlay').evaluate(e => Number(getComputedStyle(e).opacity))).toBeLessThan(0.05);
  expect(errors).toEqual([]);
});

test('ability gallery: walls, zones and ultimates render in the live round', async ({ page }) => {
  const errors = await open(page, 'manual=1');
  type G = { game: { play(m: string, a: string): void; match: { rounds: { skipBuy(): void }; abilities: { stateOf(c: unknown): { charges: number[]; ult: number } } }; player: { placeAt(x: number, y: number, z: number, yaw: number): void; pitch: number } } };
  const cast = async (agent: string, slots: [string, number][], shot: string) => {
    await page.evaluate((a) => { const g = (window as unknown as { gameDebug: G }).gameDebug.game; g.play('match', a); g.match.rounds.skipBuy(); }, agent);
    await step(page, 2);
    await page.evaluate(() => { const g = (window as unknown as { gameDebug: G }).gameDebug.game; g.player.placeAt(0, 0, -30, Math.PI); g.player.pitch = -0.05; const st = g.match.abilities.stateOf(g.player); st.charges = [2, 2, 1, 0]; st.ult = 9; });
    for (const [key, frames] of slots) { await page.evaluate((k) => window.game!.press(k), key); await step(page, frames); }
    await step(page, 1, true);
    await page.screenshot({ path: `${EVIDENCE}/stage3b-${shot}.png` });
  };
  await cast('rift', [['KeyE', 30]], 'rift-launchpad');
  await cast('aegis', [['KeyZ', 20], ['KeyX', 20]], 'aegis-barrier-fortress');
  await cast('mist', [['KeyQ', 90], ['KeyE', 40]], 'mist-flame-smokewall');
  await cast('vortex', [['KeyX', 40]], 'vortex-cataclysm');
  expect(errors).toEqual([]);
});
