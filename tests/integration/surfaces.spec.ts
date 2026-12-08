// Surfaces (Stage 6 CP6): every map renders with textured materials and the sky
// dome, without errors. Evidence: production/qa/evidence/stage6-cp6-<map>.png.
import { expect, test } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const build = (q: string) => `${pathToFileURL(resolve('dist-single/index.html')).href}?${q}`;
const EVIDENCE = 'production/qa/evidence';
type G = { gameDebug: { game: { sm: { scene: { traverse(fn: (o: { name: string; material?: { defines?: Record<string, string> } }) => void): void } }; player: { placeAt(x: number, y: number, z: number, yaw: number): void } } } };

const MAPS: [string, string, number[] | null][] = [
  ['manual=1&mode=ffa&map=coralpoint', 'coralpoint', [-20, 0, -14, 2.3]],
  ['manual=1&mode=ffa&map=lanternyard', 'lanternyard', [-18, 0, -10, 2.3]],
  ['manual=1&scene=match&map=foundry', 'foundry', null],
  ['manual=1&scene=match&map=tidewater', 'tidewater', null],
  ['manual=1&scene=training', 'crucible', null],
];

for (const [q, name, pose] of MAPS) {
  test(`${name} renders textured surfaces under a sky dome`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(build(q));
    await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
    await page.evaluate(() => window.game!.step(30, true));
    if (pose) await page.evaluate((p) => (window as unknown as G).gameDebug.game.player.placeAt(p[0], p[1], p[2], p[3]), pose);
    await page.evaluate(() => window.game!.step(3, true));
    const info = await page.evaluate(() => {
      const out = { sky: false, textured: 0, plain: 0, groups: [] as string[] };
      (window as unknown as G).gameDebug.game.sm.scene.traverse((o) => {
        if (o.name === 'sky') out.sky = true;
        if (o.name.startsWith('blocks:')) {
          out.groups.push(o.name);
          if (o.material?.defines && 'SURF_TEX' in o.material.defines) out.textured++; else out.plain++;
        }
      });
      return out;
    });
    expect(info.sky).toBe(true);
    expect(info.textured).toBeGreaterThanOrEqual(3);
    // Only glass may be untextured.
    expect(info.groups.filter(g => g.endsWith(':plain') && !g.startsWith('blocks:glass'))).toEqual([]);
    await page.screenshot({ path: `${EVIDENCE}/stage6-cp6-${name}.png` });
    expect(errors).toEqual([]);
  });
}
