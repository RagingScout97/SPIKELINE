import { chromium } from '@playwright/test';
const [,, query = '', out = 'production/qa/evidence/models-preview.png'] = process.argv;
const args = ['--use-gl=angle', '--use-angle=swiftshader-webgl', '--enable-unsafe-swiftshader'];
let browser;
for (const opt of [{}, { channel: 'msedge' }, { channel: 'chrome' }]) {
  try { browser = await chromium.launch({ args, ...opt }); break; } catch (e) { console.error('launch failed', opt, String(e).slice(0, 120)); }
}
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('console', (m) => console.log('console:', m.text()));
page.on('pageerror', (e) => console.log('pageerror:', e.message));
await page.goto('http://localhost:5199/prototypes/model-preview/index.html' + query);
await page.waitForTimeout(2000);
await page.screenshot({ path: out });
await browser.close();
