// Stage 4 HUD + minimap polish: screenshots the HUD in a live 5v5 round (and its
// low-health / low-ammo / planted / training / phone variants) driven with ?manual=1.
// Site positions come from the loaded map's data, never hard-coded.
import { expect, test, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const build = (query: string): string => `${pathToFileURL(resolve('dist-single/index.html')).href}?${query}`;
const EVIDENCE = 'production/qa/evidence';
const PHONE = { viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

type S = { round: { phase: string }; spike: { phase: string; site: string | null }; alive: boolean };
type Site = { id: string; min: [number, number]; max: [number, number]; y: number };
type Dbg = { game: {
  mapDef: { sites: Site[]; spawns: { attackers: [number, number, number][] } };
  player: { health: { hp: number; armor: number }; weapon: { ammo: number }; placeAt(x: number, y: number, z: number, yaw: number): void };
  match: { spike: { reset(c: unknown): void }; rounds: { skipBuy(): void } };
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
/** Gives the human the spike and skips the buy phase. */
const goLive = (page: Page) => page.evaluate(() => {
  const g = (window as unknown as { gameDebug: Dbg }).gameDebug.game;
  g.match.spike.reset(g.player);
  g.match.rounds.skipBuy();
});

test('HUD in a live round: score bar, alive pips, spike status, vitals, weapon, minimap, kill feed', async ({ page }) => {
  test.setTimeout(150_000);
  const errors = await open(page, 'manual=1&scene=match');
  await step(page, 5);
  await goLive(page);
  await step(page, 60, true);
  expect((await state(page)).round.phase).toBe('live');
  await expect(page.locator('#minimap')).toBeVisible();
  await expect(page.locator('#pips-mine .pip')).toHaveCount(5);
  await expect(page.locator('#pips-enemy .pip')).toHaveCount(5);
  await expect(page.locator('#spike-status')).toHaveClass(/carried/);
  await expect(page.locator('#spike-status')).toContainText('YOU HAVE THE SPIKE');
  // Your score and pips share your side's colour (left), the enemy's on the right.
  const mine = await page.locator('#score-atk').evaluate(e => getComputedStyle(e).color);
  const pip = await page.locator('#pips-mine .pip').first().evaluate(e => getComputedStyle(e).color);
  expect(pip).toBe(mine);
  await page.screenshot({ path: `${EVIDENCE}/stage4-hud-live.png` });

  // Let the bots fight until the kill feed has entries.
  for (let t = 0; t < 90 && await page.locator('#killfeed .kf').count() === 0; t += 5) await step(page, 300);
  await step(page, 1, true);
  await expect(page.locator('#killfeed .kf').first()).toBeVisible();
  await page.screenshot({ path: `${EVIDENCE}/stage4-hud-killfeed.png` });
  expect(errors).toEqual([]);
});

test('low health and low / empty magazine are flagged', async ({ page }) => {
  const errors = await open(page, 'manual=1&scene=match');
  await step(page, 5);
  await goLive(page);
  await step(page, 30, true);
  await expect(page.locator('#hud')).not.toHaveClass(/low-hp/);
  await page.evaluate(() => {
    const p = (window as unknown as { gameDebug: Dbg }).gameDebug.game.player;
    p.health.hp = 18; p.weapon.ammo = 2;
  });
  await step(page, 2, true);
  await expect(page.locator('#hud')).toHaveClass(/low-hp/);
  await expect(page.locator('#hp-box')).toHaveClass(/low/);
  await expect(page.locator('#weapon-box')).toHaveClass(/low/);
  await expect(page.locator('#reload-hint')).toHaveText('LOW AMMO');
  await page.screenshot({ path: `${EVIDENCE}/stage4-hud-low.png` });
  await page.evaluate(() => { (window as unknown as { gameDebug: Dbg }).gameDebug.game.player.weapon.ammo = 0; });
  await step(page, 2, true);
  await expect(page.locator('#weapon-box')).toHaveClass(/empty/);
  await expect(page.locator('#reload-hint')).toHaveText('RELOAD');
  expect(errors).toEqual([]);
});

test('planted spike: status bar and minimap spike icon (site from map data)', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await open(page, 'manual=1&scene=match');
  await step(page, 5);
  await goLive(page);
  await step(page, 2);
  const site = await page.evaluate(() => {
    const g = (window as unknown as { gameDebug: Dbg }).gameDebug.game;
    const s = g.mapDef.sites[0];
    g.player.placeAt((s.min[0] + s.max[0]) / 2, s.y, (s.min[1] + s.max[1]) / 2, Math.PI);
    return s.id;
  });
  await step(page, 20);
  await page.evaluate(() => window.game!.hold('KeyF', true));
  await step(page, 260);
  await page.evaluate(() => window.game!.hold('KeyF', false));
  const s = await state(page);
  expect(s.spike.phase).toBe('planted');
  expect(s.spike.site).toBe(site);
  // Step back to the attacker spawn so the minimap shows the planted spike on its own.
  await page.evaluate(() => {
    const g = (window as unknown as { gameDebug: Dbg }).gameDebug.game;
    const [x, y, z] = g.mapDef.spawns.attackers[0];
    g.player.placeAt(x, y, z, Math.PI);
  });
  await step(page, 30, true);
  await expect(page.locator('#spike-status')).toHaveClass(/planted/);
  await expect(page.locator('#spike-status')).toContainText(`SPIKE PLANTED · ${site}`);
  await page.screenshot({ path: `${EVIDENCE}/stage4-hud-planted.png` });
  expect(errors).toEqual([]);
});

test('training range (second map): minimap built from its own data', async ({ page }) => {
  const errors = await open(page, 'manual=1&scene=training');
  await step(page, 60, true);
  await expect(page.locator('#minimap')).toBeVisible();
  await page.screenshot({ path: `${EVIDENCE}/stage4-hud-training.png` });
  expect(errors).toEqual([]);
});

test('phone: HUD stays clear of the touch controls', async ({ browser }) => {
  const ctx = await browser.newContext(PHONE);
  const page = await ctx.newPage();
  const errors = await open(page, 'manual=1&scene=match');
  await step(page, 5);
  await goLive(page);
  await step(page, 60, true);
  await expect(page.locator('#touch')).toBeVisible();
  const box = (sel: string) => page.locator(sel).boundingBox();
  const overlap = (a: { x: number; y: number; width: number; height: number } | null, b: typeof a) =>
    !!a && !!b && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  const mini = await box('#minimap');
  for (const btn of await page.locator('#touch .tc-top button').all()) expect(overlap(mini, await btn.boundingBox())).toBe(false);
  const weapon = await box('#weapon-box');
  for (const btn of await page.locator('#touch .tc-abil button').all()) expect(overlap(weapon, await btn.boundingBox())).toBe(false);
  await page.screenshot({ path: `${EVIDENCE}/stage4-hud-mobile.png` });
  expect(errors).toEqual([]);
  await ctx.close();
});
