// Ability VFX evidence (training on Crucible): smokes are soft billowing
// sprite volumes, flame zone burns, flash flies glowing with a trail and winds
// up before it pops (dodgeable), plus waves / shockwave / pad / rope.
// Screenshots → production/qa/evidence/vfx-*.png.
import { expect, test, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const build = (query: string): string => `${pathToFileURL(resolve('dist-single/index.html')).href}?${query}`;
const EVIDENCE = 'production/qa/evidence';

type V = { x: number; y: number; z: number };
type Ent = { kind: string; state: string; pos: V; shape: { charge?: number } | null };
type G = {
  player: { pos: V; yaw: number; pitch: number; placeAt(x: number, y: number, z: number, yaw: number): void; status: { blind: number; blindAlpha(): number } };
  abilities: { entities: Ent[]; activate(c: unknown, slot: string): string };
  abilityView: { spriteCounts: [number, number]; activeParticles: number };
};
type W = { gameDebug: { play(mode: string, agent: string): void; game: G } };

const step = (page: Page, n: number, draw = false) => page.evaluate(([k, d]) => window.game!.step(k as number, d as boolean), [n, draw] as const);
const shot = (page: Page, name: string) => page.screenshot({ path: `${EVIDENCE}/vfx-${name}.png` });

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(build('manual=1&scene=training'));
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  await step(page, 10);
  return errors;
}

/** Restarts training as `agent`, standing at (x, z) facing yaw with pitch. */
async function as(page: Page, agent: string, x: number, z: number, yaw: number, pitch: number): Promise<void> {
  await page.evaluate(([a, px, pz, y, p]) => {
    const d = (window as unknown as W).gameDebug;
    d.play('training', a as string);
    d.game.player.placeAt(px as number, 0, pz as number, y as number);
    d.game.player.pitch = p as number;
    // Training sentries shoot back: keep the evidence free of the hurt vignette.
    const st = d.game.player.status as unknown as { dmgReduce: number; dmgReduceAmount: number };
    st.dmgReduce = 1e6; st.dmgReduceAmount = 1;
  }, [agent, x, z, yaw, pitch] as const);
  await step(page, 20);
}
const cast = (page: Page, slot: string) => page.evaluate((s) => {
  const g = (window as unknown as W).gameDebug.game;
  return g.abilities.activate(g.player, s);
}, slot);
const ents = (page: Page) => page.evaluate(() => (window as unknown as W).gameDebug.game.abilities.entities.map(e => ({ kind: e.kind, state: e.state, pos: { ...e.pos }, charge: e.shape?.charge ?? 0 })));
const place = (page: Page, x: number, z: number, yaw: number, pitch: number) => page.evaluate(([px, pz, y, p]) => {
  const g = (window as unknown as W).gameDebug.game;
  g.player.placeAt(px, 0, pz, y); g.player.pitch = p;
}, [x, z, yaw, pitch] as const);
const sprites = (page: Page) => page.evaluate(() => (window as unknown as W).gameDebug.game.abilityView.spriteCounts);

test('smokes are soft billowing volumes (orb, inside, wall, blackout)', async ({ page }) => {
  const errors = await open(page);
  await as(page, 'mist', -14, 6, Math.PI, 0.12);
  expect(await cast(page, 'ability1')).toBe('ok');
  await step(page, 150, true);
  const smoke = (await ents(page)).find(e => e.kind === 'smokeOrb')!;
  expect(smoke.state).toBe('smoke');
  const [smokeSprites] = await sprites(page);
  expect(smokeSprites).toBeGreaterThanOrEqual(16);
  await place(page, smoke.pos.x - 1.5, smoke.pos.z - 14, Math.PI, 0.06);
  await step(page, 2, true);
  await shot(page, 'smoke-orb');
  await step(page, 120, true);
  await shot(page, 'smoke-orb-later');
  // Standing inside it: you see smoke, not a hollow shell.
  await place(page, smoke.pos.x, smoke.pos.z, Math.PI, 0);
  await step(page, 2, true);
  await shot(page, 'smoke-inside');

  // Smoke Wall across a lane, seen from the side.
  await as(page, 'mist', -14, 2, Math.PI, 0);
  expect(await cast(page, 'signature')).toBe('ok');
  await step(page, 60);
  await place(page, -2, 4, Math.PI * 0.5 + 0.35, 0.04);
  await step(page, 2, true);
  await shot(page, 'smoke-wall');

  // Blackout charging cloud.
  await as(page, 'mist', -14, 6, Math.PI, 0);
  await page.evaluate(() => { const g = (window as unknown as { gameDebug: { game: { abilities: { stateOf(c: unknown): { ult: number } }; player: unknown } } }).gameDebug.game; g.abilities.stateOf(g.player).ult = 99; });
  expect(await cast(page, 'ultimate')).toBe('ok');
  await place(page, -14, 0, Math.PI, -0.05);
  await step(page, 30, true);
  await shot(page, 'blackout-charge');
  expect(errors).toEqual([]);
});

test('flame zone burns with flames, embers and a glowing scorch', async ({ page }) => {
  const errors = await open(page);
  await as(page, 'mist', -14, 6, Math.PI, 0.1);
  expect(await cast(page, 'ability2')).toBe('ok');
  await step(page, 100);
  const fire = (await ents(page)).find(e => e.kind === 'flameZone')!;
  expect(fire.state).toBe('zone');
  await place(page, fire.pos.x + 8, fire.pos.z - 1, Math.PI * 0.5, -0.22);
  await step(page, 30, true);
  const [, glow] = await sprites(page);
  expect(glow).toBeGreaterThan(40);
  await shot(page, 'flame-zone');
  expect(errors).toEqual([]);
});

test('flash: glowing projectile with a trail, visible + audible windup, blind fades in (dodgeable)', async ({ page }) => {
  const errors = await open(page);
  await as(page, 'phantom', -14, 0, Math.PI, 0.08);
  expect(await cast(page, 'ability1')).toBe('ok');
  await step(page, 14, true); // ≈ 0.23 s in flight
  let f = (await ents(page)).find(e => e.kind === 'flashBurst')!;
  expect(f.state).toBe('fly');
  expect(f.charge).toBe(0);
  await shot(page, 'flash-flight');
  // Windup: the last 0.3 s before the 0.75 s fuse.
  await step(page, 18, true); // ≈ 0.53 s
  f = (await ents(page)).find(e => e.kind === 'flashBurst')!;
  expect(f.state).toBe('fly');
  expect(f.charge).toBeGreaterThan(0.2);
  expect(await page.evaluate(() => (window as unknown as W).gameDebug.game.player.status.blind)).toBe(0);
  await shot(page, 'flash-windup');
  await step(page, 10, true); // ≈ 0.7 s: nearly popping
  await shot(page, 'flash-windup-late');
  // Pop while watching it: blinded, but the whiteout ramps up over ~0.1 s.
  await step(page, 4, true);
  const early = await page.evaluate(() => { const p = (window as unknown as W).gameDebug.game.player.status; return { blind: p.blind, alpha: p.blindAlpha() }; });
  expect(early.blind).toBeGreaterThan(1);
  expect(early.alpha).toBeLessThan(1);
  await shot(page, 'flash-pop');
  await step(page, 10, true);
  expect(await page.locator('#blind-overlay').evaluate(e => Number(getComputedStyle(e).opacity))).toBeGreaterThan(0.9);

  // Same throw, but turn away during the windup: not blinded.
  await as(page, 'phantom', -14, 0, Math.PI, 0.08);
  expect(await cast(page, 'ability1')).toBe('ok');
  await step(page, 30);
  await page.evaluate(() => { (window as unknown as W).gameDebug.game.player.yaw = 0; });
  await step(page, 30, true);
  expect(await page.evaluate(() => (window as unknown as W).gameDebug.game.player.status.blind)).toBe(0);
  expect(errors).toEqual([]);
});

test('waves, shockwave, launch pad, grapple, seeker, gravity pull', async ({ page }) => {
  const errors = await open(page);
  // Rift: Breach Wave telegraph then eruption.
  await as(page, 'rift', -14, 0, Math.PI, -0.05);
  expect(await cast(page, 'ability1')).toBe('ok');
  await step(page, 20, true);
  await shot(page, 'breach-wave-charge');
  await step(page, 20, true);
  await shot(page, 'breach-wave-erupt');
  // Seeker in flight.
  await as(page, 'rift', -14, 0, Math.PI, 0);
  expect(await cast(page, 'ability2')).toBe('ok');
  await step(page, 40, true);
  await shot(page, 'seeker');
  // Launch pad a few metres ahead.
  await as(page, 'rift', -14, 0, Math.PI, -0.35);
  expect(await cast(page, 'signature')).toBe('ok');
  await step(page, 30, true);
  await shot(page, 'launch-pad');
  // Earthbreaker eruption.
  await as(page, 'rift', -14, -6, Math.PI, -0.05);
  await page.evaluate(() => { const g = (window as unknown as { gameDebug: { game: { abilities: { stateOf(c: unknown): { ult: number } }; player: unknown } } }).gameDebug.game; g.abilities.stateOf(g.player).ult = 99; });
  expect(await cast(page, 'ultimate')).toBe('ok');
  await step(page, 78, true);
  await shot(page, 'earthbreaker');
  // Vortex: Shockwave blast and Gravity Pull.
  await as(page, 'vortex', -14, 0, Math.PI, 0);
  expect(await cast(page, 'ability1')).toBe('ok');
  await step(page, 5, true);
  await shot(page, 'shockwave');
  await as(page, 'vortex', -14, 0, Math.PI, 0.1);
  expect(await cast(page, 'ability2')).toBe('ok');
  await step(page, 85, true);
  await shot(page, 'gravity-pull');
  // Phantom: Grapple rope + Dash burst.
  await as(page, 'phantom', -14, 0, Math.PI, 0.05);
  expect(await cast(page, 'signature')).toBe('ok');
  await step(page, 8, true);
  await shot(page, 'grapple');
  await as(page, 'phantom', -14, 0, Math.PI, -0.5);
  expect(await cast(page, 'ability2')).toBe('ok');
  await step(page, 4, true);
  await shot(page, 'dash');
  expect(errors).toEqual([]);
});
