// Renders the agent portraits (assets/agents/<id>.png) used by agent select and
// profile pictures. Not a check: run it after a character kit changes, then rebuild.
//   npm run build:single && PORTRAITS=1 npx playwright test tests/integration/portraits.spec.ts
import { expect, test } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const AGENTS = ['phantom', 'vortex', 'echo', 'rift', 'mist', 'aegis'];

test('render the agent portraits', async ({ page }) => {
  test.skip(!process.env.PORTRAITS, 'set PORTRAITS=1 to re-render assets/agents/*.png');
  await page.goto(`${pathToFileURL(resolve('dist-single/index.html')).href}?manual=1`);
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  for (const id of AGENTS) {
    const url = await page.evaluate((id) => (window as unknown as { gameDebug: { renderPortrait(id: string): string } }).gameDebug.renderPortrait(id), id);
    writeFileSync(`assets/agents/${id}.png`, Buffer.from(url.split(',')[1], 'base64'));
  }
});
