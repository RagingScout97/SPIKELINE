// Stage 4 performance budget + lighting evidence: renders every 5v5 map (Foundry,
// Tidewater) from fixed viewpoints, records draw calls / triangles and the CPU
// cost of a simulation step.
import { expect, test, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { writeFileSync } from 'node:fs';

const build = (query: string): string => `${pathToFileURL(resolve('dist-single/index.html')).href}?${query}`;
const EVIDENCE = 'production/qa/evidence';

/** Budget for one rendered frame of a full 5v5 (world + viewmodel). */
const BUDGET = { drawCalls: 400, triangles: 300_000, simStepMs: 4 };

type View = [string, number, number, number, number];
/**
 * Per map: ?map= id, viewpoints [name, x, z, yaw, pitch], screenshot prefix and report file.
 * Draw calls are dominated by characters inside the view frustum (no occlusion culling),
 * so each map uses comparable views: one per area, not aimed across the whole map.
 */
const MAPS: { id: string; views: View[]; shot: string; report: string }[] = [
  {
    id: 'foundry', shot: 'stage4-light-', report: 'stage4-perf.json',
    views: [
      ['attacker-spawn', 0, -62, 0, -0.05],
      ['mid', 0, -20, 0, -0.02],
      ['a-site', 30, 20, Math.PI * 0.75, -0.1],
      ['b-site', -30, 20, -Math.PI * 0.75, -0.1],
    ],
  },
  {
    id: 'tidewater', shot: 'map2-perf-', report: 'map2-perf.json',
    views: [
      ['attacker-spawn', 12, -44, 1.28, -0.05],
      ['mid', 0, 8, 0, -0.02],
      ['a-site', 31, 9, -Math.PI * 0.75, -0.1],
      ['b-site', -27, -8, Math.PI / 2, -0.1],
      ['a-quay', 51, 4, 0, -0.02],
    ],
  },
];

type Dbg = { gameDebug: { game: {
  player: { placeAt(x: number, y: number, z: number, yaw: number): void; pitch: number };
  sm: { renderer: { info: { render: { calls: number; triangles: number }; autoReset: boolean; reset(): void } } };
  frame(dt: number, draw?: boolean): void;
} } };

async function open(page: Page, query: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(build(query));
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  return errors;
}

for (const { id, views, shot, report: reportFile } of MAPS) test(`5v5 frame stays inside the render + simulation budget (${id})`, async ({ page }) => {
  const errors = await open(page, `manual=1&scene=match&seed=7&map=${id}`);
  // Skip the buy phase so bots are moving, shooting and casting during the measurement.
  await page.evaluate(() => window.game!.step(60 * 34, false));
  const report: Record<string, unknown> = { map: id, budget: BUDGET };
  for (const [name, x, z, yaw, pitch] of views) {
    const info = await page.evaluate(([x, z, yaw, pitch]) => {
      const g = (window as unknown as Dbg).gameDebug.game;
      g.player.placeAt(x, 0, z, yaw); g.player.pitch = pitch;
      const r = g.sm.renderer.info;
      r.autoReset = false; // the frame renders two scenes; count both
      window.game!.step(3, false);
      r.reset();
      window.game!.step(1, true);
      const out = { calls: r.render.calls, triangles: r.render.triangles };
      r.autoReset = true;
      return out;
    }, [x, z, yaw, pitch] as const);
    report[name] = info;
    await page.screenshot({ path: `${EVIDENCE}/${shot}${name}.png` });
    expect(info.calls, `${name} draw calls`).toBeLessThan(BUDGET.drawCalls);
    expect(info.triangles, `${name} triangles`).toBeLessThan(BUDGET.triangles);
  }
  // CPU cost of the simulation (bots, physics, abilities) without rendering.
  const simMs = await page.evaluate(() => {
    const g = (window as unknown as Dbg).gameDebug.game;
    for (let i = 0; i < 60; i++) g.frame(1 / 60, false); // warm-up
    const t0 = performance.now();
    for (let i = 0; i < 600; i++) g.frame(1 / 60, false);
    return (performance.now() - t0) / 600;
  });
  report.simStepMs = Number(simMs.toFixed(3));
  report.during = await page.evaluate(() => {
    const g = (window as unknown as { gameDebug: { game: { match: { phase: string; round: number } | null; combatants: { alive: boolean }[] } } }).gameDebug.game;
    return { phase: g.match?.phase, round: g.match?.round, alive: g.combatants.filter(c => c.alive).length };
  });
  writeFileSync(`${EVIDENCE}/${reportFile}`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
  expect(simMs).toBeLessThan(BUDGET.simStepMs);
  expect(errors).toEqual([]);
});
