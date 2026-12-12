// Second 5v5 map (Tidewater): pick it on the main menu, the choice persists,
// lock in an agent, play into a live round with bots, and capture evidence
// screenshots (production/qa/evidence/map2-*.png).
import { expect, test, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const build = (query: string): string => `${pathToFileURL(resolve('dist-single/index.html')).href}?${query}`;
const EVIDENCE = 'production/qa/evidence';

type S = {
  state: string; mode: string; map: string; team: string; alive: boolean; pos: { x: number; y: number; z: number };
  round: { phase: string; round: number; history: string[] };
  spike: { phase: string; site: string | null };
  aliveCounts: { attackers: number; defenders: number };
};
type G = { game: {
  match: { rounds: { skipBuy(): void }; spike: { reset(c: unknown): void } };
  player: { placeAt(x: number, y: number, z: number, yaw: number): void; pitch: number };
} };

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
async function run(page: Page, seconds: number): Promise<void> {
  const frames = Math.round(seconds * 60);
  for (let i = 0; i < frames; i += 600) await step(page, Math.min(600, frames - i));
}
/** Teleports the player and renders one frame for a screenshot. */
async function view(page: Page, name: string, x: number, y: number, z: number, yaw: number, pitch: number): Promise<void> {
  await page.evaluate(([x, y, z, yaw, pitch]) => {
    const g = (window as unknown as { gameDebug: G }).gameDebug.game;
    g.player.placeAt(x, y, z, yaw); g.player.pitch = pitch;
  }, [x, y, z, yaw, pitch] as const);
  await step(page, 2, true);
  await page.screenshot({ path: `${EVIDENCE}/map2-${name}.png` });
}

test('pick Tidewater on the main menu, it persists, and a 5v5 round plays on it', async ({ page }) => {
  test.setTimeout(240_000);
  let errors = await open(page, 'manual=1');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  await step(page, 2, true);
  // Default is Foundry (PLAY → 5v5 Spike → map picker).
  await page.locator('[data-act="play"]').click();
  await page.locator('[data-mode="spike"]').click();
  await expect(page.locator('[data-map].sel .map-name')).toHaveText('Foundry');
  expect((await state(page)).map).toBe('Foundry');
  await page.locator('[data-map="tidewater"]').click();
  await expect(page.locator('[data-map].sel .map-name')).toHaveText('Tidewater');
  await step(page, 30, true);
  expect((await state(page)).map).toBe('Tidewater'); // menu backdrop switched
  await page.screenshot({ path: `${EVIDENCE}/map2-menu.png` });

  // Persisted across a reload, like the other settings.
  await page.reload();
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  await step(page, 2, true);
  await page.locator('[data-act="play"]').click();
  await page.locator('[data-mode="spike"]').click();
  await expect(page.locator('[data-map].sel .map-name')).toHaveText('Tidewater');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('blockfront.settings.v1') ?? '{}').map)).toBe('tidewater');

  // Play: agent select → lock in → match on Tidewater.
  errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.locator('[data-play="bots"]').click();
  await page.locator('[data-team="auto"]').click();
  await page.locator('[data-act="start"]').click();
  await expect(page.locator('#agent-select')).toBeVisible();
  await page.locator('[data-lock]').click();
  await step(page, 30, true);
  let s = await state(page);
  expect(s.state).toBe('playing');
  expect(s.mode).toBe('match');
  expect(s.map).toBe('Tidewater');
  expect(s.round.phase).toBe('buy');
  expect(s.aliveCounts).toEqual({ attackers: 5, defenders: 5 });
  expect(s.pos.z).toBeLessThan(-40); // attacker spawn (south)
  await page.screenshot({ path: `${EVIDENCE}/map2-buy-phase.png` });

  await page.evaluate(() => (window as unknown as { gameDebug: G }).gameDebug.game.match.rounds.skipBuy());
  await run(page, 12);
  s = await state(page);
  expect(s.round.phase === 'live' || s.round.phase === 'planted').toBe(true);
  await step(page, 1, true);
  await page.screenshot({ path: `${EVIDENCE}/map2-live.png` });

  // Let the bots play the round out (the human stays put) — it must reach a result.
  for (let t = 0; t < 160 && s.round.history.length === 0; t += 10) {
    await run(page, 10);
    s = await state(page);
  }
  expect(s.round.history.length).toBe(1);
  console.log('Tidewater round 1:', s.round.history[0], 'spike', s.spike.phase, s.spike.site, JSON.stringify(s.aliveCounts));

  // Tour the map for visual evidence (during the next buy phase nothing moves).
  await run(page, 8);
  await view(page, 'a-site', 33, 0, 10, -Math.PI * 0.75, -0.08);
  await view(page, 'a-gantry', 54, 2.4, 31, Math.PI * 0.25, -0.15);
  await view(page, 'a-quay', 51, 0, -40, Math.PI, -0.02);
  await view(page, 'warehouse', 18, 0, -14, -Math.PI * 0.72, -0.02);
  await view(page, 'b-site', -50, 0, -8, -Math.PI * 0.75, -0.1);
  await view(page, 'b-tower', -28, 2.2, 14, Math.PI * 0.3, -0.15);
  await view(page, 'mid-plaza', -11, 0, -24, -Math.PI * 0.85, -0.05);
  await view(page, 'mid-terrace', 0, 1.6, -6, 0, -0.05);
  await view(page, 'b-garden', -43, 0, 42, 0, -0.05);
  await view(page, 'defender-spawn', 0, 0, 52, 0, -0.05);
  expect(errors).toEqual([]);
});

test('?map=tidewater: the player can plant at Tidewater site B', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await open(page, 'manual=1&scene=match&map=tidewater');
  await step(page, 5);
  expect((await state(page)).map).toBe('Tidewater');
  await page.evaluate(() => {
    const g = (window as unknown as { gameDebug: G }).gameDebug.game;
    g.match.spike.reset(g.player);
    g.match.rounds.skipBuy();
  });
  await step(page, 2);
  // B plant zone: x -44..-34, z -2..8 (the plant crate sits in the middle).
  await page.evaluate(() => (window as unknown as { gameDebug: G }).gameDebug.game.player.placeAt(-42, 0, 0, Math.PI));
  await step(page, 20);
  await page.evaluate(() => window.game!.hold('KeyF', true));
  await step(page, 260);
  await page.evaluate(() => window.game!.hold('KeyF', false));
  await step(page, 2, true);
  const s = await state(page);
  expect(s.spike.phase).toBe('planted');
  expect(s.spike.site).toBe('B');
  await page.screenshot({ path: `${EVIDENCE}/map2-planted-b.png` });
  expect(errors).toEqual([]);
});
