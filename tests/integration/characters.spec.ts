// Stage 6 CP9: every agent's kit in game (front + back lineups) and a strafing pose.
import { expect, test, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const build = (query: string): string => `${pathToFileURL(resolve('dist-single/index.html')).href}?${query}`;
const EVIDENCE = 'production/qa/evidence';
const step = (page: Page, n: number, draw = true) => page.evaluate(([k, d]) => window.game!.step(k as number, d as boolean), [n, draw] as const);

const AGENT_IDS = ['phantom', 'vortex', 'echo', 'rift', 'mist', 'tempest', 'aegis', 'trapper'];

/** Lines up bots (dressed as `ids`) 3 m in front of the player; `back` turns them away. */
async function lineup(page: Page, ids: string[], back: boolean): Promise<void> {
  await page.evaluate(([ids, back]) => {
    type C = { agentId: string; alive: boolean; yaw: number; pitch: number; pos: { x: number; y: number; z: number }; placeAt(x: number, y: number, z: number, yaw: number): void };
    const g = (window as unknown as { gameDebug: { game: { player: C; combatants: C[] } } }).gameDebug.game;
    const w = window as unknown as { __spot?: { x: number; y: number; z: number; yaw: number } };
    // Remember the player's spawn spot and facing once; line bots up 3 m ahead of it.
    w.__spot ??= { x: g.player.pos.x, y: g.player.pos.y, z: g.player.pos.z, yaw: g.player.yaw };
    const sp = w.__spot;
    const fx = -Math.sin(sp.yaw), fz = -Math.cos(sp.yaw), rx = Math.cos(sp.yaw), rz = -Math.sin(sp.yaw);
    const bots = g.combatants.filter(c => c !== g.player && c.alive);
    const list = ids as string[];
    g.player.placeAt(sp.x, sp.y, sp.z, sp.yaw); g.player.pitch = -0.08;
    bots.forEach((c, i) => {
      if (i < list.length) {
        c.agentId = list[i];
        const o = (i - (list.length - 1) / 2) * 1.25;
        c.placeAt(sp.x + fx * 3 + rx * o, sp.y, sp.z + fz * 3 + rz * o, back ? sp.yaw : sp.yaw + Math.PI);
        c.pitch = 0;
      } else c.placeAt(sp.x - fx * 30, sp.y, sp.z - fz * 30, 0);
    });
  }, [ids, back] as const);
}

test('every agent is recognisable: front and back lineups', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(build('manual=1&mode=tdm&map=arena'));
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  await step(page, 20, false);
  for (const [i, ids] of [AGENT_IDS.slice(0, 4), AGENT_IDS.slice(4)].entries()) {
    await lineup(page, ids, false);
    await step(page, 2);
    await page.screenshot({ path: `${EVIDENCE}/stage6-cp9-agents-front-${i + 1}.png` });
    await lineup(page, ids, true);
    await step(page, 2);
    await page.screenshot({ path: `${EVIDENCE}/stage6-cp9-agents-back-${i + 1}.png` });
  }
  expect(errors).toEqual([]);
});
