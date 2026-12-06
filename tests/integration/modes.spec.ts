// Deathmatch modes: Team Deathmatch and Free for All vs bots on both small maps,
// started with ?mode=<tdm|ffa>&map=<id>. Each run: match starts, bots fight
// (kills + respawns), the player respawns after dying, Tab scoreboard, and a
// forced kill limit shows the results screen. Evidence: production/qa/evidence/modes-*.png.
import { expect, test, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const build = (query: string): string => `${pathToFileURL(resolve('dist-single/index.html')).href}?${query}`;
const EVIDENCE = 'production/qa/evidence';

type P = { id: number; name: string; squad: number; kills: number; deaths: number; respawnIn: number; protectedFor: number; isPlayer: boolean };
type S = {
  state: string; mode: string; map: string; alive: boolean; hp: number; team: string; weapon: string;
  pos: { x: number; y: number; z: number };
  dm: { mode: string; phase: string; timeLeft: number; killLimit: number; teamScore: [number, number]; players: P[]; result: { reason: string; winnerSquad: number | null; winnerId: number | null } | null };
  resultsOpen: boolean; boardOpen: boolean;
};
type G = { game: {
  player: { placeAt(x: number, y: number, z: number, yaw: number): void; pitch: number; id: number };
  combatants: unknown[];
  shooting: { applyDamage(a: unknown, v: unknown, n: number, z: string, p: number, s: string): number };
  dm: { statOf(id: number): { protectedFor: number }; rules: { killLimit: number } };
} };

async function open(page: Page, query: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(build(query));
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  return errors;
}
const state = (page: Page) => page.evaluate(() => window.game!.state as S);
const step = (page: Page, n: number, draw = false) => page.evaluate(([k, d]) => window.game!.step(k as number, d as boolean), [n, draw] as const);
async function run(page: Page, seconds: number): Promise<void> {
  const frames = Math.round(seconds * 60);
  for (let i = 0; i < frames; i += 600) await step(page, Math.min(600, frames - i));
}

const CASES = [
  { mode: 'tdm', map: 'lanternyard', name: 'Lanternyard', view: [0, 0, -15.5, Math.PI, -0.05] },
  { mode: 'ffa', map: 'lanternyard', name: 'Lanternyard', view: [-21.5, 2.4, -2, -2.3, -0.12] },
  { mode: 'tdm', map: 'coralpoint', name: 'Coralpoint', view: [-19, 0, -1, -Math.PI / 2, -0.05] },
  { mode: 'ffa', map: 'coralpoint', name: 'Coralpoint', view: [0, 3, 2, 0, -0.1] },
] as const;

for (const c of CASES) {
  test(`${c.mode} on ${c.name}: bots fight, everyone respawns, results screen`, async ({ page }) => {
    test.setTimeout(240_000);
    const errors = await open(page, `manual=1&mode=${c.mode}&map=${c.map}&seed=7`);
    await step(page, 2, true);
    let s = await state(page);
    expect(s.state).toBe('playing');
    expect(s.mode).toBe(c.mode);
    expect(s.map).toBe(c.name);
    expect(s.dm.mode).toBe(c.mode);
    expect(s.dm.players.length).toBe(c.mode === 'tdm' ? 10 : 8);
    if (c.mode === 'ffa') expect(new Set(s.dm.players.map(p => p.squad)).size).toBe(8);
    expect(s.weapon).toBe('rifle');

    // Opening view from a spawn, countdown overlay.
    await page.evaluate(([x, y, z, yaw, pitch]) => {
      const g = (window as unknown as { gameDebug: G }).gameDebug.game;
      g.player.placeAt(x, y, z, yaw); g.player.pitch = pitch;
    }, c.view);
    await step(page, 2, true);
    await page.screenshot({ path: `${EVIDENCE}/modes-${c.mode}-${c.map}-start.png` });

    // Let the bots play (the human stands still and will likely die and respawn).
    await run(page, 40);
    s = await state(page);
    const kills = s.dm.players.reduce((n, p) => n + p.kills, 0);
    expect(kills).toBeGreaterThan(2);
    expect(s.dm.players.reduce((n, p) => n + p.deaths, 0)).toBeGreaterThan(2);
    if (c.mode === 'tdm') expect(s.dm.teamScore[0] + s.dm.teamScore[1]).toBe(kills);

    // Kill the human: dead → respawns ~3 s later with spawn protection.
    await page.evaluate(() => {
      const g = (window as unknown as { gameDebug: G }).gameDebug.game;
      g.dm.statOf(g.player.id).protectedFor = 0;
      g.shooting.applyDamage(null, g.player, 999, 'head', 1, 'test');
    });
    await step(page, 2, true);
    expect((await state(page)).alive).toBe(false);
    await page.screenshot({ path: `${EVIDENCE}/modes-${c.mode}-${c.map}-dead.png` });
    await run(page, 3.2);
    s = await state(page);
    expect(s.alive).toBe(true);
    expect(s.hp).toBe(100);
    expect(s.dm.players.find(p => p.isPlayer)!.protectedFor).toBeGreaterThan(0);
    await step(page, 2, true);
    await page.screenshot({ path: `${EVIDENCE}/modes-${c.mode}-${c.map}-respawn.png` });

    // Tab scoreboard.
    await page.evaluate(() => window.game!.hold('Tab', true));
    await step(page, 2, true);
    expect((await state(page)).boardOpen).toBe(true);
    await expect(page.locator('#dm-board')).toBeVisible();
    await page.screenshot({ path: `${EVIDENCE}/modes-${c.mode}-${c.map}-board.png` });
    await page.evaluate(() => window.game!.hold('Tab', false));
    await step(page, 2);

    // Force the kill limit: the player's side keeps scoring until the match ends.
    await page.evaluate(() => {
      const g = (window as unknown as { gameDebug: G }).gameDebug.game;
      const me = g.player as unknown as { id: number; squad: number; team: string; alive: boolean };
      for (let i = 0; i < 200; i++) {
        const victims = (g.combatants as { id: number; squad: number; team: string; alive: boolean }[])
          .filter(v => v.alive && v !== me && (v.squad !== me.squad || v.team !== me.team));
        if (!victims.length) break;
        const v = victims[0];
        g.dm.statOf(v.id).protectedFor = 0;
        if (!me.alive) break;
        g.shooting.applyDamage(me, v, 999, 'head', 1, 'rifle');
        if ((window.game!.state as S).dm.phase === 'matchEnd') break;
      }
    });
    // Respawns may be needed for more victims: keep stepping + scoring until the end.
    for (let k = 0; k < 20 && (await state(page)).dm.phase !== 'matchEnd'; k++) {
      await run(page, 3.2);
      await page.evaluate(() => {
        const g = (window as unknown as { gameDebug: G }).gameDebug.game;
        const me = g.player as unknown as { id: number; squad: number; team: string; alive: boolean };
        for (const v of g.combatants as { id: number; squad: number; team: string; alive: boolean }[]) {
          if (!me.alive || !v.alive || v === me || (v.squad === me.squad && v.team === me.team)) continue;
          g.dm.statOf(v.id).protectedFor = 0;
          g.shooting.applyDamage(me, v, 999, 'head', 1, 'rifle');
        }
      });
    }
    await step(page, 2, true);
    s = await state(page);
    expect(s.dm.phase).toBe('matchEnd');
    expect(s.dm.result?.reason).toBe('killLimit');
    expect(s.resultsOpen).toBe(true);
    await expect(page.locator('#dm-results')).toContainText('VICTORY');
    await page.screenshot({ path: `${EVIDENCE}/modes-${c.mode}-${c.map}-results.png` });

    // Play again restarts the same mode + map with a fresh score.
    await page.locator('#dm-results [data-act="restart"]').click();
    await step(page, 2, true);
    s = await state(page);
    expect(s.dm.phase).toBe('countdown');
    expect(s.map).toBe(c.name);
    expect(s.dm.players.every(p => p.kills === 0)).toBe(true);
    expect(s.resultsOpen).toBe(false);
    expect(errors).toEqual([]);
  });
}

test('startMatch API: spike still routes to the 5v5 match; tdm/ffa ignore large maps', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await open(page, 'manual=1');
  await page.evaluate(() => (window as unknown as { gameDebug: { startMatch(c: unknown): void } }).gameDebug.startMatch({ mode: 'spike', mapId: 'tidewater' }));
  await step(page, 2);
  let s = await state(page);
  expect(s.mode).toBe('match');
  expect(s.map).toBe('Tidewater');
  await page.evaluate(() => (window as unknown as { gameDebug: { startMatch(c: unknown): void } }).gameDebug.startMatch({ mode: 'ffa', mapId: 'foundry' }));
  await step(page, 2);
  s = await state(page);
  expect(s.mode).toBe('ffa');
  expect(s.map).toBe('Lanternyard');
  expect(errors).toEqual([]);
});
