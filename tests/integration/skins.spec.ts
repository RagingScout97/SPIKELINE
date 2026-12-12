// Agent faces and skins: face close-ups of every agent skin (one contact sheet),
// the agent-select skin picker, and bots in game wearing skins.
// Evidence: production/qa/evidence/skins-*.png
import { expect, test, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const build = (query: string): string => `${pathToFileURL(resolve('dist-single/index.html')).href}?${query}`;
const EVIDENCE = 'production/qa/evidence';
const step = (page: Page, n: number, draw = true) => page.evaluate(([k, d]) => window.game!.step(k as number, d as boolean), [n, draw] as const);
const AGENTS = ['phantom', 'vortex', 'echo', 'rift', 'mist', 'aegis'];

async function open(page: Page, query = 'manual=1'): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(build(query));
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  return errors;
}

test('face close-ups of every agent skin', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await open(page);
  // Render each skin's head and lay them out as a contact sheet (a row per agent).
  await page.setViewportSize({ width: 960, height: 1440 });
  await page.evaluate((agents) => {
    type D = { renderPortrait(id: string, w: number, h: number, o: { skinId?: string; closeup?: boolean }): string; skins(id: string): { id: string }[] };
    const dbg = (window as unknown as { gameDebug: D }).gameDebug;
    const sheet = document.createElement('div');
    sheet.style.cssText = 'position:fixed;inset:0;z-index:999;background:#1b2230;display:grid;grid-template-columns:repeat(4,240px);grid-auto-rows:240px;gap:0';
    for (const a of agents) for (const s of dbg.skins(a)) {
      const img = document.createElement('img');
      img.src = dbg.renderPortrait(a, 240, 240, { skinId: s.id, closeup: true });
      img.title = s.id;
      sheet.appendChild(img);
    }
    document.body.appendChild(sheet);
  }, AGENTS);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${EVIDENCE}/skins-faces.png` });
  expect(errors).toEqual([]);
});

test('agent select: skin picker shows locked skins with their level, picks an unlocked one', async ({ page }) => {
  const errors = await open(page);
  // Level 10 (enough XP), no saved skins.
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('spikeline.progress', JSON.stringify({ xp: 6000 })); });
  await page.reload();
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  await page.click('[data-act=quickplay]');
  await expect(page.locator('#agent-select')).toBeVisible();
  await page.click('[data-agent=phantom]');
  const skins = page.locator('#agent-select .as-skin');
  await expect(skins).toHaveCount(4);
  await expect(page.locator('#agent-select .as-skin.sel')).toHaveAttribute('data-skin', 'phantom.default');
  const level = await page.evaluate(() => (window as unknown as { gameDebug: { game: { progress: { level: number } } } }).gameDebug.game.progress.level);
  // Locked skins say which level unlocks them and cannot be picked.
  const locked = page.locator('#agent-select .as-skin.locked');
  expect(await locked.count()).toBeGreaterThan(0);
  await expect(locked.first()).toContainText(/Level \d+/);
  await locked.first().dispatchEvent('click'); // aria-disabled: a real click is refused by Playwright too
  await expect(page.locator('#agent-select .as-skin.sel')).toHaveAttribute('data-skin', 'phantom.default');
  // Pick the first unlocked variant: saved, and the big portrait changes.
  const before = await page.locator('#agent-select .as-portrait').getAttribute('src');
  const open1 = page.locator('#agent-select .as-skin:not(.locked)').nth(1);
  const id = await open1.getAttribute('data-skin');
  expect(level).toBeGreaterThanOrEqual(4);
  await open1.click();
  await expect(page.locator('#agent-select .as-skin.sel')).toHaveAttribute('data-skin', id!);
  await expect.poll(() => page.locator('#agent-select .as-portrait').getAttribute('src')).not.toBe(before);
  expect(JSON.parse(await page.evaluate(() => localStorage.getItem('spikeline.agentSkins') ?? '{}'))).toEqual({ phantom: id });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${EVIDENCE}/skins-agent-select.png` });
  // Locking in plays in the chosen skin.
  await page.click('[data-lock]');
  await step(page, 5);
  const skin = await page.evaluate(() => (window as unknown as { gameDebug: { game: { player: { skinId: string } } } }).gameDebug.game.player.skinId);
  expect(skin).toBe(id);
  expect(errors).toEqual([]);
});

test('in game: bots wear skins; close-up of faces', async ({ page }) => {
  const errors = await open(page, 'manual=1&mode=tdm&map=arena');
  await step(page, 20, false);
  // Line four bots up 1.6 m ahead of the player, facing it, each a different skin.
  await page.evaluate(() => {
    type C = { agentId: string; skinId: string; alive: boolean; yaw: number; pitch: number; pos: { x: number; y: number; z: number }; placeAt(x: number, y: number, z: number, yaw: number): void };
    const g = (window as unknown as { gameDebug: { game: { player: C; combatants: C[] } } }).gameDebug.game;
    const p = g.player, yaw = p.yaw;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const list: [string, string][] = [['phantom', 'phantom.default'], ['rift', 'rift.magma'], ['echo', 'echo.default'], ['aegis', 'aegis.default']];
    p.pitch = 0.05;
    g.combatants.filter(c => c !== p && c.alive).forEach((c, i) => {
      if (i < list.length) {
        c.agentId = list[i][0]; c.skinId = list[i][1];
        const o = (i - 1.5) * 0.7;
        c.placeAt(p.pos.x + fx * 2.2 + rx * o, p.pos.y, p.pos.z + fz * 2.2 + rz * o, yaw + Math.PI);
        c.pitch = 0;
      } else c.placeAt(p.pos.x - fx * 30, p.pos.y, p.pos.z - fz * 30, 0);
    });
  });
  await step(page, 2);
  await page.screenshot({ path: `${EVIDENCE}/skins-ingame-faces.png` });
  expect(errors).toEqual([]);
});
