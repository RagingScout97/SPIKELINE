// Stage 2 integration: a 5v5 match against bots, driven deterministically with ?manual=1.
import { expect, test, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const build = (query: string): string => `${pathToFileURL(resolve('dist-single/index.html')).href}?${query}`;
const EVIDENCE = 'production/qa/evidence';
const BUY = 15; // RULES.buyTime

type S = {
  state: string; mode: string; team: string; alive: boolean; pos: { x: number; y: number; z: number };
  round: { phase: string; round: number; timeLeft: number; score: [number, number]; history: string[] };
  spike: { phase: string; site: string | null; carrierId: number; timer: number };
  aliveCounts: { attackers: number; defenders: number };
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
/** Runs `seconds` of game time in chunks (keeps each evaluate short). */
async function run(page: Page, seconds: number): Promise<void> {
  const frames = Math.round(seconds * 60);
  for (let i = 0; i < frames; i += 600) await step(page, Math.min(600, frames - i));
}

test('match boots into round 1 buy phase, then goes live; bots fight to a round result', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = await open(page, 'manual=1&scene=match');
  await step(page, 30, true);
  let s = await state(page);
  expect(s.mode).toBe('match');
  expect(s.round.phase).toBe('buy');
  expect(s.round.round).toBe(1);
  expect(s.aliveCounts).toEqual({ attackers: 5, defenders: 5 });
  await page.screenshot({ path: `${EVIDENCE}/stage2-buy-phase.png` });
  // Player cannot move during buy phase.
  const p0 = s.pos;
  await page.evaluate(() => window.game!.hold('KeyW', true));
  await step(page, 60);
  await page.evaluate(() => window.game!.hold('KeyW', false));
  s = await state(page);
  expect(Math.hypot(s.pos.x - p0.x, s.pos.z - p0.z)).toBeLessThan(0.05);
  await run(page, BUY);
  s = await state(page);
  expect(s.round.phase).toBe('live');
  // Let the bots play the round out (the human stays in spawn).
  for (let t = 0; t < 160 && s.round.phase !== 'roundEnd' && s.round.phase !== 'buy'; t += 10) {
    await run(page, 10);
    s = await state(page);
    if (t === 30) await step(page, 1, true), await page.screenshot({ path: `${EVIDENCE}/stage2-live.png` });
  }
  expect(s.round.history.length).toBe(1);
  console.log('round 1 result:', s.round.history[0], 'alive', JSON.stringify(s.aliveCounts), 'spike', s.spike.phase);
  await step(page, 1, true);
  await page.screenshot({ path: `${EVIDENCE}/stage2-round-end.png` });
  // Next round starts with a fresh buy phase and everyone alive.
  await run(page, 7);
  s = await state(page);
  expect(s.round.round).toBe(2);
  expect(s.round.phase).toBe('buy');
  expect(s.aliveCounts).toEqual({ attackers: 5, defenders: 5 });
  expect(errors).toEqual([]);
});

test('the player can plant the spike at site A by holding F; HUD shows it', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await open(page, 'manual=1&scene=match');
  await step(page, 5);
  // Give the spike to the player and fast-forward the buy phase.
  await page.evaluate(() => {
    const g = (window as unknown as { gameDebug: { game: { match: { spike: { reset(c: unknown): void }; rounds: { skipBuy(): void } }; player: unknown } } }).gameDebug.game;
    g.match.spike.reset(g.player);
    g.match.rounds.skipBuy();
  });
  await step(page, 2);
  // Teleport into plant zone A (x 34..44, z 22..32) and hold F.
  await page.evaluate(() => {
    const g = (window as unknown as { gameDebug: { game: { player: { placeAt(x: number, y: number, z: number, yaw: number): void } } } }).gameDebug.game;
    g.player.placeAt(39, 0, 27, Math.PI);
  });
  await step(page, 20);
  await page.evaluate(() => window.game!.hold('KeyF', true));
  await step(page, 120, true);
  await page.screenshot({ path: `${EVIDENCE}/stage2-planting.png` });
  await step(page, 140);
  await page.evaluate(() => window.game!.hold('KeyF', false));
  const s = await state(page);
  expect(s.spike.phase).toBe('planted');
  expect(s.spike.site).toBe('A');
  expect(s.round.phase).toBe('planted');
  await step(page, 30, true);
  await page.screenshot({ path: `${EVIDENCE}/stage2-planted.png` });
  // Scoreboard on Tab.
  await page.evaluate(() => window.game!.hold('Tab', true));
  await step(page, 2, true);
  await page.screenshot({ path: `${EVIDENCE}/stage2-scoreboard.png` });
  await page.evaluate(() => window.game!.hold('Tab', false));
  expect(errors).toEqual([]);
});
