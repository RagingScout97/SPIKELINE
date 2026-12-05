// Stage 1 integration: boots the single-file build from disk and drives the game
// through window.game / window.gameDebug with ?manual=1 (deterministic stepping).
// Screenshots go to production/qa/evidence/ as retained evidence.
import { expect, test, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const build = (query: string): string => `${pathToFileURL(resolve('dist-single/index.html')).href}?${query}`;
const EVIDENCE = 'production/qa/evidence';

type S = {
  state: string; pos: { x: number; y: number; z: number }; grounded: boolean; hp: number; alive: boolean;
  kills: number; deaths: number; weapon: string; ammo: number; reloading: boolean;
  dummies: { name: string; kind: string; hp: number; alive: boolean }[];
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
const step = (page: Page, n: number, draw = true) => page.evaluate(([k, d]) => window.game!.step(k as number, d as boolean), [n, draw] as const);
/** Places the player and sets the view (debug helper). */
const place = (page: Page, x: number, z: number, yaw: number, pitch: number) => page.evaluate(([x, z, yaw, pitch]) => {
  const g = (window as unknown as { gameDebug: { game: { player: { placeAt(x: number, y: number, z: number, yaw: number): void; pitch: number } } } }).gameDebug.game;
  g.player.placeAt(x, 0, z, yaw); g.player.pitch = pitch;
}, [x, z, yaw, pitch]);

test('boots to the main menu with no errors @boot', async ({ page }) => {
  const errors = await open(page, 'manual=1');
  expect(await page.evaluate(() => window.game!.scene)).toBe('menu');
  await step(page, 30);
  await page.screenshot({ path: `${EVIDENCE}/stage1-menu.png` });
  expect(errors).toEqual([]);
});

test('player moves, jumps, collides and lands', async ({ page }) => {
  const errors = await open(page, 'manual=1&scene=training');
  await step(page, 60);
  const s0 = await state(page);
  expect(s0.state).toBe('playing');
  expect(s0.grounded).toBe(true);
  await page.evaluate(() => window.game!.hold('KeyW', true));
  await step(page, 60);
  await page.evaluate(() => window.game!.hold('KeyW', false));
  const s1 = await state(page);
  expect(Math.hypot(s1.pos.x - s0.pos.x, s1.pos.z - s0.pos.z)).toBeGreaterThan(3);
  // Jump: rises then lands again.
  await page.evaluate(() => window.game!.hold('Space', true));
  await step(page, 10);
  await page.evaluate(() => window.game!.hold('Space', false));
  const s2 = await state(page);
  expect(s2.pos.y).toBeGreaterThan(0.3);
  await step(page, 90);
  expect((await state(page)).grounded).toBe(true);
  // Walk into the boundary wall for 5 s: must never leave the map.
  await place(page, 0, -27, 0, 0); // facing −Z (Crucible's south wall at z = −30)
  await page.evaluate(() => window.game!.hold('KeyW', true));
  await step(page, 300);
  await page.evaluate(() => window.game!.hold('KeyW', false));
  const s3 = await state(page);
  expect(s3.pos.z).toBeGreaterThan(-30);
  expect(s3.pos.y).toBeLessThan(0.5);
  expect(errors).toEqual([]);
});

test('shooting damages and kills a dummy; reload works', async ({ page }) => {
  const errors = await open(page, 'manual=1&scene=training');
  await step(page, 30);
  // Static dummy 5 stands at (-14, 0, 24) on Crucible. Stand 7 m south of it facing +Z (yaw π).
  await place(page, -14, 17, Math.PI, -0.06);
  await step(page, 70); // finish equip
  await page.screenshot({ path: `${EVIDENCE}/stage1-aim-dummy.png` });
  // Tap-fire (rifle recoil climbs during a spray, so taps keep the aim on target).
  for (let i = 0; i < 6; i++) {
    await page.evaluate(() => window.game!.hold('Mouse0', true));
    await step(page, 2);
    if (i === 0) await page.screenshot({ path: `${EVIDENCE}/stage1-firing.png` });
    await page.evaluate(() => window.game!.hold('Mouse0', false));
    await step(page, 24, false);
  }
  const s = await state(page);
  const dummy = s.dummies[4];
  expect(dummy.alive).toBe(false);
  expect(s.kills).toBeGreaterThanOrEqual(1);
  expect(s.ammo).toBeLessThan(25);
  // Reload.
  await page.evaluate(() => window.game!.press('KeyR'));
  await step(page, 2);
  expect((await state(page)).reloading).toBe(true);
  await step(page, 160);
  const r = await state(page);
  expect(r.reloading).toBe(false);
  expect(r.ammo).toBe(25);
  // Dummy respawns.
  await step(page, 200);
  expect((await state(page)).dummies[4].alive).toBe(true);
  expect(errors).toEqual([]);
});

test('sentries shoot back: player takes damage', async ({ page }) => {
  const errors = await open(page, 'manual=1&scene=training');
  // Sentry 3 is at (-6, 0, 12) facing −Z; stand 10 m in front of it.
  await place(page, -6, 2, Math.PI, 0);
  await step(page, 600);
  const s = await state(page);
  expect(s.hp < 100 || s.deaths > 0).toBe(true);
  await page.screenshot({ path: `${EVIDENCE}/stage1-sentry.png` });
  expect(errors).toEqual([]);
});

test('weapons switch, ADS zooms, sniper scope shows', async ({ page }) => {
  const errors = await open(page, 'manual=1&scene=training');
  await place(page, 0, -26, Math.PI, 0);
  await step(page, 60);
  await page.evaluate(() => window.game!.press('Digit2'));
  await step(page, 40);
  expect((await state(page)).weapon).toBe('pistol');
  await page.evaluate(() => window.game!.press('Digit3'));
  await step(page, 30);
  expect((await state(page)).weapon).toBe('knife');
  await page.screenshot({ path: `${EVIDENCE}/stage1-knife.png` });
  // B cycles primaries in training: rifle → smg → sniper.
  await page.evaluate(() => window.game!.press('KeyB'));
  await step(page, 2);
  await page.evaluate(() => window.game!.press('KeyB'));
  await step(page, 80);
  expect((await state(page)).weapon).toBe('sniper');
  await page.evaluate(() => window.game!.hold('Mouse2', true));
  await step(page, 30);
  await page.screenshot({ path: `${EVIDENCE}/stage1-scope.png` });
  await page.evaluate(() => window.game!.hold('Mouse2', false));
  await step(page, 30);
  await page.evaluate(() => window.game!.press('KeyB'));
  await step(page, 70);
  expect((await state(page)).weapon).toBe('shotgun');
  await page.screenshot({ path: `${EVIDENCE}/stage1-shotgun.png` });
  expect(errors).toEqual([]);
});

test('aiming down sights lines each sight up with the crosshair', async ({ page }) => {
  const errors = await open(page, 'manual=1&scene=training');
  await place(page, 0, -26, Math.PI, 0);
  await step(page, 60, false);
  const aimShot = async (name: string) => {
    await page.evaluate(() => window.game!.hold('Mouse2', true));
    await step(page, 40);
    await page.screenshot({ path: `${EVIDENCE}/ads-${name}.png` });
    await page.evaluate(() => window.game!.hold('Mouse2', false));
    await step(page, 30, false);
  };
  expect((await state(page)).weapon).toBe('rifle');
  await aimShot('rifle');
  await page.evaluate(() => window.game!.press('KeyB'));
  await step(page, 80, false);
  expect((await state(page)).weapon).toBe('smg');
  await aimShot('smg');
  await page.evaluate(() => window.game!.press('Digit2'));
  await step(page, 60, false);
  expect((await state(page)).weapon).toBe('pistol');
  await aimShot('pistol');
  expect(errors).toEqual([]);
});
