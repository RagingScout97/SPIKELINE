// Stage 6 CP8: every weapon reviewed in screenshots â€” hip, aimed, mid-reload
// (magazine / shell in the support hand) and held by a character in third person.
import { expect, test, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const build = (query: string): string => `${pathToFileURL(resolve('dist-single/index.html')).href}?${query}`;
const EVIDENCE = 'production/qa/evidence';

async function open(page: Page, query: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(build(query));
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  return errors;
}
const step = (page: Page, n: number, draw = true) => page.evaluate(([k, d]) => window.game!.step(k as number, d as boolean), [n, draw] as const);
const weapon = (page: Page) => page.evaluate(() => (window.game!.state as { weapon: string }).weapon);
const tap = (page: Page, key: string) => page.evaluate(k => window.game!.press(k), key);
const hold = (page: Page, key: string, on: boolean) => page.evaluate(([k, o]) => window.game!.hold(k as string, o as boolean), [key, on] as const);

test('every weapon reviewed: hip, aimed, mid-reload', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await open(page, 'manual=1&scene=training');
  await page.evaluate(() => {
    const g = (window as unknown as { gameDebug: { game: { player: { placeAt(x: number, y: number, z: number, yaw: number): void; pitch: number } } } }).gameDebug.game;
    g.player.placeAt(0, 0, -26, Math.PI); g.player.pitch = 0;
  });
  await step(page, 60, false);
  const shots = async (name: string, reloadSeconds: number) => {
    await step(page, 40);
    await page.screenshot({ path: `${EVIDENCE}/stage6-cp8-${name}-hip.png` });
    if (name !== 'knife') {
      await hold(page, 'Mouse2', true);
      await step(page, 40);
      await page.screenshot({ path: `${EVIDENCE}/stage6-cp8-${name}-ads.png` });
      await hold(page, 'Mouse2', false);
      await step(page, 30, false);
      // Spend a round so reload is allowed, then catch the reload mid-way (new magazine coming in).
      await hold(page, 'Mouse0', true); await step(page, 2, false); await hold(page, 'Mouse0', false);
      await step(page, 90, false);
      await tap(page, 'KeyR');
      await step(page, Math.round(reloadSeconds * 60 * 0.52));
      await page.screenshot({ path: `${EVIDENCE}/stage6-cp8-${name}-reload.png` });
      await step(page, Math.round(reloadSeconds * 60 * 0.6), false);
    }
  };
  expect(await weapon(page)).toBe('rifle');
  await shots('rifle', 2.4);
  for (const [name, secs] of [['smg', 2.0], ['sniper', 3.4], ['shotgun', 2.6], ['burst', 2.3], ['marksman', 2.5], ['lmg', 4.2], ['autoshotgun', 2.6]] as const) {
    await tap(page, 'KeyB');
    await step(page, 80, false);
    expect(await weapon(page)).toBe(name);
    await shots(name, secs);
  }
  await tap(page, 'Digit2'); await step(page, 60, false);
  expect(await weapon(page)).toBe('pistol');
  await shots('pistol', 1.6);
  await tap(page, 'Digit3'); await step(page, 60, false);
  expect(await weapon(page)).toBe('knife');
  await shots('knife', 0);
  expect(errors).toEqual([]);
});

test('third-person guns: bots hold the detailed models', async ({ page }) => {
  const errors = await open(page, 'manual=1&mode=tdm&map=arena');
  await step(page, 30, false);
  // Stand in front of a teammate, facing them.
  const info = await page.evaluate(() => {
    type C = { id: string; squad: string; alive: boolean; pos: { x: number; y: number; z: number }; yaw: number; weapon: { def: { category: string } } | null };
    const g = (window as unknown as { gameDebug: { game: { player: C & { placeAt(x: number, y: number, z: number, yaw: number): void; pitch: number }; combatants: C[] } } }).gameDebug.game;
    const mate = g.combatants.find(c => c !== g.player && c.squad === g.player.squad && c.alive)!;
    const fx = -Math.sin(mate.yaw), fz = -Math.cos(mate.yaw);
    g.player.placeAt(mate.pos.x + fx * 2.2 + 0.4, mate.pos.y, mate.pos.z + fz * 2.2, mate.yaw + Math.PI - 0.18);
    g.player.pitch = -0.12;
    return mate.weapon?.def.category ?? 'none';
  });
  await step(page, 2);
  await page.screenshot({ path: `${EVIDENCE}/stage6-cp8-third-person-${info}.png` });
  expect(info).not.toBe('none');
  expect(errors).toEqual([]);
});
