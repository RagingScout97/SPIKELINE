// Map dressing (Foundry, Tidewater): photo textures, wall structure, props and
// surroundings render without errors. Evidence: production/qa/evidence/<map>-dress-<spot>.png.
import { expect, test } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const build = (map: string) => `${pathToFileURL(resolve('dist-single/index.html')).href}?manual=1&scene=match&map=${map}`;
const EVIDENCE = 'production/qa/evidence';
type G = { gameDebug: { game: {
  sm: { scene: { traverse(fn: (o: { name: string; count?: number }) => void): void } };
  player: { placeAt(x: number, y: number, z: number, yaw: number): void };
} } };

/** [name, x, y, z, yaw] — yaw 0 looks toward -Z, yaw -PI/2 toward +X. */
type Spot = [string, number, number, number, number];
const MAPS: Record<string, Spot[]> = {
  foundry: [
    ['attacker-spawn', 9, 0, -61, Math.PI * 0.9],
    ['a-lobby', 34, 0, -50, 0.35],
    ['mid', -9, 0, -19, Math.PI * 0.85],
    ['a-site', 31, 0, 16, Math.PI * 0.8],
    ['b-site', -46, 0, 17, Math.PI * 1.2],
    ['a-long', 46, 0, -40, Math.PI],
    ['b-tunnel', -47, 0, -14, Math.PI],
    ['defender-spawn', -4, 0, 53, Math.PI * 0.85],
  ],
  tidewater: [
    ['attacker-spawn', 8, 0, -50, Math.PI * 0.9],
    ['a-quay', 51, 0, -40, Math.PI * 0.92],
    ['a-quay-sea', 51, 0, -22, -Math.PI * 0.6],
    ['mid-plaza', -10, 0, -22, Math.PI * 0.85],
    ['a-site', 34, 0, 10, Math.PI * 0.8],
    ['b-site', -46, 0, -8, Math.PI * 0.8],
    ['b-garden', -43, 0, 22, Math.PI],
    ['defender-spawn', -4, 0, 44, Math.PI * 0.9],
  ],
};

for (const [map, spots] of Object.entries(MAPS)) test(`${map} renders its dressing: photo textures, props and surroundings`, async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(build(map));
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  await page.evaluate(() => window.game!.step(30, true));
  const info = await page.evaluate(() => {
    const out: Record<string, number> = {};
    (window as unknown as G).gameDebug.game.sm.scene.traverse((o) => {
      if (o.name.startsWith('props:')) out[o.name] = o.count ?? 0;
    });
    return out;
  });
  const total = Object.values(info).reduce((a, b) => a + b, 0);
  expect(Object.keys(info).length).toBeGreaterThan(8);
  expect(total).toBeGreaterThan(500);
  // Let the photo textures decode before the shots.
  await page.waitForTimeout(1500);
  for (const [name, x, y, z, yaw] of spots) {
    await page.evaluate((p) => (window as unknown as G).gameDebug.game.player.placeAt(p[0], p[1], p[2], p[3]), [x, y, z, yaw]);
    await page.evaluate(() => window.game!.step(3, true));
    await page.screenshot({ path: `${EVIDENCE}/${map}-dress-${name}.png` });
  }
  expect(errors).toEqual([]);
});
