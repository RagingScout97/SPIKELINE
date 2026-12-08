// Stage 6 CP3 combat feedback in the real game (training on Crucible):
// your hits → tracer, bullet hole, hit marker, damage number; getting hit →
// direction arc, red flash, view flinch, armor-break cue.
import { expect, test, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const build = (query: string): string => `${pathToFileURL(resolve('dist-single/index.html')).href}?${query}`;
const EVIDENCE = 'production/qa/evidence';
type C = { id: number; name: string; pos: { x: number; y: number; z: number }; health: { armor: number; hp: number }; alive: boolean };
type G = {
  player: C & { placeAt(x: number, y: number, z: number, yaw: number): void; pitch: number };
  combatants: C[];
  effects: { activeTracers: number; activeDecals: number };
  hud: { damageArcs: number };
  shooting: { applyDamage(a: C, v: C, amount: number, zone: string, pen: number, src: string): number };
  flinch: number;
};
const g = (page: Page) => (window as unknown as { gameDebug: { game: G } }).gameDebug.game;
void g;
const step = (page: Page, n: number, draw = false) => page.evaluate(([k, d]) => window.game!.step(k as number, d as boolean), [n, draw] as const);
const opacity = (page: Page, sel: string) => page.evaluate((s) => Number(getComputedStyle(document.querySelector(s)!).opacity), sel);

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(build('manual=1&scene=training'));
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  await step(page, 30);
  return errors;
}

test('your hit shows a travelling tracer, hit marker and damage number; misses leave bullet holes', async ({ page }) => {
  const errors = await open(page);
  // Static dummy at (-14, 0, 24): stand 7 m south facing +Z.
  await page.evaluate(() => {
    const game = (window as unknown as { gameDebug: { game: G } }).gameDebug.game;
    game.player.placeAt(-14, 0, 17, Math.PI); game.player.pitch = -0.06;
  });
  await step(page, 70);
  await page.evaluate(() => window.game!.hold('Mouse0', true));
  await step(page, 2);
  await page.evaluate(() => window.game!.hold('Mouse0', false));
  await step(page, 1, true);
  const s = await page.evaluate(() => {
    const game = (window as unknown as { gameDebug: { game: G } }).gameDebug.game;
    return { tracers: game.effects.activeTracers, nums: document.querySelectorAll('.dmg-num').length };
  });
  expect(s.tracers).toBeGreaterThan(0);
  expect(s.nums).toBeGreaterThan(0);
  expect(await opacity(page, '#hitmarker')).toBeGreaterThan(0.5);
  expect(await opacity(page, '.dmg-num')).toBeGreaterThan(0.3);
  await page.screenshot({ path: `${EVIDENCE}/stage6-cp3-hit.png` });
  await step(page, 40);
  expect(await opacity(page, '#hitmarker')).toBe(0);

  // Shoot the wall: bullet holes stay.
  await page.evaluate(() => {
    const game = (window as unknown as { gameDebug: { game: G } }).gameDebug.game;
    game.player.placeAt(-14, 0, 17, 0); game.player.pitch = 0.05;
  });
  await step(page, 20);
  for (let i = 0; i < 4; i++) {
    // Spread the shots across the crate face so the holes do not hide under the crosshair.
    await page.evaluate((k) => {
      const game = (window as unknown as { gameDebug: { game: G } }).gameDebug.game;
      game.player.placeAt(-14, 0, 17, (k - 1.5) * 0.05); game.player.pitch = 0.05 - k * 0.03;
    }, i);
    await step(page, 2);
    await page.evaluate(() => window.game!.hold('Mouse0', true));
    await step(page, 3);
    await page.evaluate(() => window.game!.hold('Mouse0', false));
    await step(page, 12);
  }
  await page.evaluate(() => {
    const game = (window as unknown as { gameDebug: { game: G } }).gameDebug.game;
    game.player.placeAt(-14, 0, 15, 0); game.player.pitch = -0.1;
  });
  await step(page, 1, true);
  expect(await page.evaluate(() => (window as unknown as { gameDebug: { game: G } }).gameDebug.game.effects.activeDecals)).toBeGreaterThan(2);
  await page.screenshot({ path: `${EVIDENCE}/stage6-cp3-bullet-holes.png` });
  expect(errors).toEqual([]);
});

test('getting hit shows a direction arc, red flash, flinch and the armor-break cue', async ({ page }) => {
  const errors = await open(page);
  // Player at the origin-ish facing −Z; attacker to the player's right (+X).
  const r = await page.evaluate(() => {
    const game = (window as unknown as { gameDebug: { game: G } }).gameDebug.game;
    game.player.placeAt(-14, 0, 10, 0); game.player.pitch = 0;
    const attacker = game.combatants.find(c => c !== game.player && c.alive)!;
    const armor = game.player.health.armor;
    game.shooting.applyDamage(attacker, game.player, 30, 'body', 0, 'rifle');
    return { armor, id: attacker.id };
  });
  expect(r.armor).toBeGreaterThan(0);
  await step(page, 2, true);
  const s = await page.evaluate(() => {
    const game = (window as unknown as { gameDebug: { game: G } }).gameDebug.game;
    return { arcs: game.hud.damageArcs, flinch: game.flinch };
  });
  expect(s.arcs).toBe(1);
  expect(s.flinch).toBeGreaterThan(0);
  expect(await opacity(page, '#damage-vignette')).toBeGreaterThan(0.3);
  await page.screenshot({ path: `${EVIDENCE}/stage6-cp3-hurt.png` });
  // Break the armor: the cue appears.
  await page.evaluate(() => {
    const game = (window as unknown as { gameDebug: { game: G } }).gameDebug.game;
    const attacker = game.combatants.find(c => c !== game.player && c.alive)!;
    for (let i = 0; i < 4 && game.player.health.armor > 0; i++) game.shooting.applyDamage(attacker, game.player, 15, 'body', 0, 'rifle');
    game.player.health.hp = Math.max(game.player.health.hp, 40);
  });
  await step(page, 2, true);
  expect(await page.evaluate(() => document.querySelector('#armor-break')!.classList.contains('show'))).toBe(true);
  await page.screenshot({ path: `${EVIDENCE}/stage6-cp3-armor-break.png` });
  await step(page, 120);
  expect(await page.evaluate(() => (window as unknown as { gameDebug: { game: G } }).gameDebug.game.hud.damageArcs)).toBe(0);
  expect(errors).toEqual([]);
});

test('a long shot shows the tracer streak in flight', async ({ page }) => {
  const errors = await open(page);
  // Down the long west lane toward the north wall (~40 m).
  await page.evaluate(() => {
    const game = (window as unknown as { gameDebug: { game: G } }).gameDebug.game;
    game.player.placeAt(-20, 0, -18, Math.PI); game.player.pitch = 0.02;
  });
  await step(page, 20);
  await page.evaluate(() => window.game!.hold('Mouse0', true));
  await step(page, 1);
  await page.evaluate(() => window.game!.hold('Mouse0', false));
  await step(page, 3, true);
  expect(await page.evaluate(() => (window as unknown as { gameDebug: { game: G } }).gameDebug.game.effects.activeTracers)).toBeGreaterThan(0);
  await page.screenshot({ path: `${EVIDENCE}/stage6-cp3-tracer.png` });
  expect(errors).toEqual([]);
});
