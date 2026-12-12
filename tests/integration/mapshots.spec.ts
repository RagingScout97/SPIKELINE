// Renders the menu's map pictures (assets/maps/<id>.jpg) from the card shots in
// src/data/mapShots.ts. Not a check: run it after a map changes, then rebuild.
//   npm run build:single && MAPSHOTS=1 npx playwright test tests/integration/mapshots.spec.ts
import { expect, test } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const MAPS = ['foundry', 'tidewater', 'lanternyard', 'coralpoint', 'skydeck', 'arena', 'parkour'];

test('render the map pictures for the menu cards', async ({ page }) => {
  test.skip(!process.env.MAPSHOTS, 'set MAPSHOTS=1 to re-render assets/maps/*.jpg');
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 800, height: 450 });
  await page.goto(`${pathToFileURL(resolve('dist-single/index.html')).href}?manual=1`);
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  // Only the 3D view: hide every UI layer.
  await page.addStyleTag({ content: '#ui > * { visibility: hidden !important; }' });
  // MAPSHOTS_ONLY=parkour,skydeck renders just those.
  const only = process.env.MAPSHOTS_ONLY?.split(',');
  for (const id of MAPS.filter(m => !only || only.includes(m))) {
    await page.evaluate((id) => {
      const g = (window as unknown as { gameDebug: { game: { showMenuMap(id: string): void; menuShot: unknown; cardShot(id: string): unknown } } }).gameDebug.game;
      g.showMenuMap(id);
      g.menuShot = g.cardShot(id); // the card shot, held still
    }, id);
    // Let photo textures finish loading, then draw.
    await page.evaluate(() => window.game!.step(2, true));
    await page.waitForTimeout(800);
    await page.evaluate(() => window.game!.step(2, true));
    await page.screenshot({ path: `assets/maps/${id}.jpg`, type: 'jpeg', quality: 82 });
  }
});
