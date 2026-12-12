// Menu UI: Quick Play, the one-screen PLAY (mode, map, opponents, side → agent), Custom Games, Profile,
// training, settings, controls, pause, the online lobby shells (LobbyView) and
// the scroll-wheel weapon switch. Screenshots: production/qa/evidence/menu-*.png
// at desktop (1280x720) and phone (844x390 landscape, touch) sizes.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const build = (query: string): string => `${pathToFileURL(resolve('dist-single/index.html')).href}?${query}`;
const EVIDENCE = 'production/qa/evidence';
const PHONE = { viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

type S = { state: string; mode: string; map: string; weapon: string; agent?: string };

async function open(page: Page, query = 'manual=1'): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(build(query));
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  await page.evaluate(() => localStorage.clear());
  return errors;
}
const state = (page: Page) => page.evaluate(() => window.game!.state as S);
const step = (page: Page, n: number, draw = true) => page.evaluate(([k, d]) => window.game!.step(k as number, d as boolean), [n, draw] as const);
const shot = async (page: Page, name: string) => { await step(page, 2); await page.waitForTimeout(350); await page.screenshot({ path: `${EVIDENCE}/menu-${name}.png` }); };
/** Releases pointer lock (a real player presses Esc; locked, clicks would go to the game). */
const unlock = (page: Page) => page.evaluate(() => { if (document.pointerLockElement) document.exitPointerLock(); });
/** Runs fn against window.gameDebug.game (private fields are reachable at runtime). */
const dbg = <T>(page: Page, fn: string) => page.evaluate(`(g => ${fn})(window.gameDebug.game)`) as Promise<T>;

test('main menu: Quick Play, Play, Custom Games, Profile, Settings, Controls; player card; keyboard navigation, Esc goes back', async ({ page }) => {
  const errors = await open(page);
  await step(page, 20);
  const items = page.locator('#menu .mm-item');
  await expect(items).toHaveText([/Quick Play/, /Play/, /Custom Games/, /Profile/, /Settings/, /Controls/]);
  await expect(page.locator('#menu .mm-player')).toContainText('LEVEL 1');
  await shot(page, 'main-desktop');
  // Keyboard: arrows move focus, Enter opens, Esc returns.
  await page.locator('#menu [data-act=quickplay]').focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#menu .mm-nav [data-act=play]')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#menu [data-mode]')).toHaveCount(4);
  await page.keyboard.press('Escape');
  await expect(page.locator('#menu [data-act=quickplay]')).toBeVisible();
  expect(errors).toEqual([]);
});

test('Quick Play: agent select, then a match vs bots in the last mode played (TDM at first)', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = await open(page);
  await page.click('[data-act=quickplay]');
  await expect(page.locator('#agent-select')).toBeVisible();
  await expect(page.locator('#agent-select .as-portrait')).toBeVisible();
  await page.click('[data-agent=rift]');
  await shot(page, 'agent-select-desktop');
  await page.click('[data-lock]');
  await step(page, 5);
  expect(await state(page)).toMatchObject({ state: 'playing', mode: 'tdm', agent: 'rift' });
  expect(errors).toEqual([]);
});

test('PLAY: mode, map, opponents and side on one screen, then agent select starts the match', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await open(page);
  await page.click('.mm-nav [data-act=play]');
  const modes = page.locator('#menu [data-mode]');
  await expect(modes).toHaveCount(4);
  await expect(modes.locator('.mc-name')).toHaveText(['5v5 Spike', 'Team Deathmatch', 'Free for All', '1v1 Duel']);
  await page.click('[data-mode=spike]');
  await expect(page.locator('#menu [data-map]')).toHaveCount(3); // Random + Foundry + Tidewater (big maps only)
  await page.click('[data-map=tidewater]');
  await expect(page.locator('[data-map].sel .map-name')).toHaveText('Tidewater');
  await step(page, 20);
  expect((await state(page)).map).toBe('Tidewater'); // backdrop follows the pick
  await expect(page.locator('#menu [data-play]')).toHaveCount(2); // vs bots, online
  await expect(page.locator('#menu [data-team]')).toHaveCount(3);
  await expect(page.locator('#menu .acc-id')).toContainText('Playing as a guest');
  await page.click('[data-team=defenders]');
  await expect(page.locator('#menu .pl-sum')).toContainText('Tidewater · vs bots · defenders');
  await shot(page, 'play-desktop');
  // Esc on the agent select goes back to the play screen with the choices kept.
  await page.click('[data-act=start]');
  await expect(page.locator('#agent-select')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-team=defenders]')).toHaveClass(/sel/);
  await page.click('[data-act=start]');
  await page.click('[data-agent=mist]');
  await page.click('[data-lock]');
  await step(page, 5);
  expect(await state(page)).toMatchObject({ state: 'playing', mode: 'match', map: 'Tidewater', agent: 'mist' });
  expect(errors).toEqual([]);
});

test('small-map modes: TDM / FFA list the small maps and start vs bots; Random picks one; 1v1 is online only', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await open(page);
  const quit = async () => { await unlock(page); await page.evaluate(() => (window as unknown as { gameDebug: { game: { quitToMenu(): void } } }).gameDebug.game.quitToMenu()); };
  for (const mode of ['tdm', 'ffa'] as const) {
    await page.click('.mm-nav [data-act=play]');
    await page.click(`[data-mode=${mode}]`);
    const maps = page.locator('#menu [data-map]:not([data-map=random]) .map-name');
    await expect(maps).toHaveCount(3); // the small maps, never the 5v5 ones
    await expect(maps).not.toContainText(['Foundry']);
    await page.click('#menu [data-map]:nth-child(3)');
    const picked = (await page.locator('[data-map].sel .map-name').textContent())!;
    await page.click('[data-play=bots]');
    if (mode === 'tdm') await page.click('[data-team=attackers]');
    else await expect(page.locator('#menu [data-team]')).toHaveCount(0); // no sides in FFA
    await page.click('[data-act=start]');
    await page.click('[data-lock]');
    await step(page, 5);
    const s = await state(page);
    expect(s).toMatchObject({ state: 'playing', mode });
    expect(s.map.toLowerCase().replace(/\s/g, '')).toBe(picked.toLowerCase().replace(/\s/g, ''));
    await quit();
    await expect(page.locator('#menu [data-act=quickplay]')).toBeVisible();
  }
  // Random: any small map.
  await page.click('.mm-nav [data-act=play]');
  await page.click('[data-mode=tdm]');
  await page.click('[data-map=random]');
  await expect(page.locator('#menu .pl-sum')).toContainText('Random map');
  await page.click('[data-act=start]');
  await page.click('[data-lock]');
  await step(page, 5);
  expect(['Lanternyard', 'Coralpoint', 'Skydeck']).toContain((await state(page)).map);
  await quit();
  // 1v1: Crucible only, and no "vs bots" (there is no 1v1 bot).
  await page.click('.mm-nav [data-act=play]');
  await page.click('[data-mode=duel]');
  await expect(page.locator('#menu [data-map] .map-name')).toHaveText(['Crucible']);
  await expect(page.locator('#menu [data-play]')).toHaveCount(1);
  await expect(page.locator('#menu [data-play=bots]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Custom Games hub and Profile: level, XP and profile pictures that unlock with level', async ({ page }) => {
  const errors = await open(page);
  await page.click('.mm-nav [data-act=custom]');
  await expect(page.locator('#menu .mm-card.cg')).toHaveText([/Skyrun/, /Training/, /Private Room/, /Join with Code/, /Map Editor/]);
  await shot(page, 'custom-desktop');
  await page.keyboard.press('Escape');
  await page.click('.mm-nav [data-act=account]');
  await expect(page.locator('#menu .pf-lv')).toContainText('Level 1');
  await page.click('[data-avatar=crown]', { force: true }); // locked at level 1 (aria-disabled)
  await expect(page.locator('#menu .mm-toast')).toContainText('unlocks at level 20');
  await expect(page.locator('[data-avatar=recruit]')).toHaveClass(/sel/);
  // Earn XP the way a match does, then pick an unlocked agent portrait.
  await page.evaluate(() => (window as unknown as { gameDebug: { game: { progress: { award(x: number): void } } } }).gameDebug.game.progress.award(2000));
  await expect(page.locator('#menu .pf-lv')).toContainText('Level 4');
  await page.click('[data-avatar=phantom]');
  await expect(page.locator('[data-avatar=phantom]')).toHaveClass(/sel/);
  await page.click('[data-wsk-skin=carbon]');
  await expect(page.locator('[data-wsk-skin=carbon]')).toHaveClass(/on/);
  await shot(page, 'profile-desktop');
  await page.keyboard.press('Escape');
  await expect(page.locator('#menu .mm-player')).toContainText('LEVEL 4');
  await expect(page.locator('#menu .mm-player .av-agent')).toHaveCount(1);
  expect(errors).toEqual([]);
});

/** A one-page signalling stand-in for ?net=loopback: rooms can listen, nobody else is out there. */
async function loopback(page: Page): Promise<void> {
  await page.exposeFunction('__relayOut', (j: string) => {
    const m = JSON.parse(j) as { op: string; id?: string; ref?: number };
    const reply = m.op === 'listen' ? { op: 'listened', id: m.id, ok: true } : m.op === 'connect' ? { op: 'connected', ref: m.ref, cid: -1, ok: false } : null;
    if (reply) setTimeout(() => void page.evaluate((r) => (window as unknown as { __relayIn(j: string): void }).__relayIn(r), JSON.stringify(reply)).catch(() => {}), 5);
  });
}

test('online: host room lobby (NetSession) with team columns, quick-match search, join validation', async ({ page }) => {
  test.setTimeout(90_000);
  await loopback(page);
  const errors = await open(page, 'manual=1&net=loopback');
  // Custom Game (TDM): room settings (bots default off), then the LobbyView with the room code.
  await page.click('.mm-nav [data-act=custom]');
  await page.click('[data-act=host]');
  await page.click('[data-mode=tdm]');
  await expect(page.locator('#menu [data-bots=off]')).toHaveClass(/sel/);
  await shot(page, 'custom-game-settings-desktop');
  await page.click('[data-bots=on]');
  await page.click('[data-act=host-go]');
  await page.click('[data-lock]');
  const lobby = page.locator('#lobby-view');
  await expect(lobby).toBeVisible();
  await expect(page.locator('#lv-code')).toHaveText(/^[A-Z2-9]{5}$/);
  await expect(lobby.locator('.lv-col')).toHaveCount(2);
  await expect(lobby.locator('.lv-p.me')).toContainText('Guest 1'); // guests are numbered by the room
  await expect(lobby.locator('[data-lv=start]')).toBeEnabled();
  await page.click('[data-lv-team=defenders]'); // → NetSession.setTeam → players event
  await expect(lobby.locator('.lv-col.defenders .lv-p.me')).toHaveCount(1);
  // Screenshot with a fuller room (rows pushed through the LobbyView interface).
  await page.evaluate(() => {
    const lv = (window as unknown as { gameDebug: { game: { menu: { lobbyView: { setPlayers(p: unknown[]): void } } } } }).gameDebug.game.menu.lobbyView;
    lv.setPlayers([
      { id: '0', name: 'Host', team: 'defenders', host: true, me: true },
      { id: '1', name: 'Raven', team: 'attackers', ready: true },
      { id: '2', name: 'Nova', team: 'defenders', ready: true },
    ]);
  });
  await shot(page, 'lobby-room-desktop');
  // Start: bots fill the empty slots, the online TDM match begins.
  await page.click('[data-lv=start]');
  await step(page, 5);
  expect(await state(page)).toMatchObject({ state: 'playing', mode: 'tdm' });
  await expect(lobby).toBeHidden();
  await unlock(page);
  await page.evaluate(() => (window as unknown as { gameDebug: { game: { quitToMenu(): void } } }).gameDebug.game.quitToMenu());

  // Quick Match (FFA): searching screen with timer, player count, countdown and Cancel.
  await page.click('.mm-nav [data-act=play]');
  await page.click('[data-mode=ffa]');
  await page.click('[data-play=quick]');
  await page.click('[data-act=start]');
  await page.click('[data-lock]');
  await expect(lobby.locator('.lv-search')).toBeVisible();
  await expect(page.locator('#lv-elapsed')).toHaveText('0:00');
  await expect(page.locator('#lv-count')).toContainText('1 / 8');
  await expect(page.locator('#lv-fill')).toContainText(/in \d+s/);
  await page.waitForTimeout(2200);
  await expect(page.locator('#lv-elapsed')).not.toHaveText('0:00');
  await shot(page, 'search-desktop');
  await page.keyboard.press('Escape');
  await expect(lobby).toBeHidden();
  await expect(page.locator('#menu [data-play]')).toHaveCount(2);
  expect(await page.evaluate(() => (window as unknown as { gameDebug: { game: { session: unknown } } }).gameDebug.game.session)).toBeNull();

  // Join with code (Custom Games): a bad code shows an error; a good one moves on to agent select.
  await page.keyboard.press('Escape');
  await page.click('.mm-nav [data-act=custom]');
  await page.click('[data-act=joincode]');
  await shot(page, 'join-desktop');
  await page.click('[data-act=join-go]');
  await expect(page.locator('.mm-error')).toBeVisible();
  await page.fill('#mm-code', 'k7qpx');
  await page.keyboard.press('Enter');
  await expect(page.locator('#agent-select')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#mm-code')).toHaveValue('K7QPX');
  expect(errors).toEqual([]);
});

test('training, settings, controls and pause screens', async ({ page }) => {
  const errors = await open(page);
  await page.click('[data-act=settings]');
  await expect(page.locator('select[data-key=wheel]')).toBeVisible();
  await shot(page, 'settings-desktop');
  await page.click('[data-act=back]');
  await page.click('[data-act=controls]');
  await expect(page.locator('.keys')).toContainText('Wheel');
  await shot(page, 'controls-desktop');
  await page.keyboard.press('Escape');
  await page.click('.mm-nav [data-act=custom]');
  await page.click('[data-act=training]');
  await expect(page.locator('#agent-select')).toBeVisible();
  await page.click('[data-lock]');
  await step(page, 10);
  expect((await state(page)).mode).toBe('training');
  await unlock(page);
  await page.evaluate(() => (window as unknown as { gameDebug: { game: { pause(): void } } }).gameDebug.game.pause());
  await expect(page.locator('#menu [data-act=resume]')).toBeVisible();
  await shot(page, 'pause-desktop');
  await page.click('[data-act=settings]');
  await page.keyboard.press('Escape'); // back to pause, not the main menu
  await expect(page.locator('#menu [data-act=resume]')).toBeVisible();
  await page.click('[data-act=resume]');
  expect((await state(page)).state).toBe('playing');
  expect(errors).toEqual([]);
});

test('scroll wheel switches weapons: next / previous, wraps, skips empty, setting inverts or disables', async ({ page }) => {
  const errors = await open(page, 'manual=1&scene=training');
  await step(page, 10, false);
  const weapon = async () => (await state(page)).weapon;
  const wheel = async (dy: number) => {
    // One notch each; spaced past the cooldown so each counts.
    await page.evaluate((d) => { const i = (window as unknown as { gameDebug: { game: { input: { addWheel(d: number, t: number): void } } } }).gameDebug.game.input; const w = window as unknown as { __wt?: number }; w.__wt = (w.__wt ?? 1e6) + 1000; i.addWheel(d, w.__wt); }, dy);
    await step(page, 2, false);
  };
  expect(await weapon()).toBe('rifle');
  await wheel(100); expect(await weapon()).toBe('pistol');
  await wheel(100); expect(await weapon()).toBe('knife');
  await wheel(100); expect(await weapon()).toBe('rifle'); // no spike in training: wraps past the empty slot
  await wheel(-100); expect(await weapon()).toBe('knife');
  // A burst inside the cooldown is one switch.
  await page.evaluate(() => { const i = (window as unknown as { gameDebug: { game: { input: { addWheel(d: number, t: number): void } } } }).gameDebug.game.input; const w = window as unknown as { __wt?: number }; w.__wt = (w.__wt ?? 1e6) + 1000; const t = w.__wt; for (let k = 0; k < 6; k++) i.addWheel(40, t + k * 10); w.__wt = t + 60; });
  await step(page, 2, false);
  expect(await weapon()).toBe('rifle');
  // Inverted / off via the settings the menu writes.
  const setWheel = (m: string) => page.evaluate((mode) => {
    const g = (window as unknown as { gameDebug: { game: { menu: { settings: { wheel: string } }; applySettings(s: unknown): void } } }).gameDebug.game;
    g.menu.settings.wheel = mode; g.applySettings(g.menu.settings);
  }, m);
  await setWheel('inverted');
  await wheel(100); expect(await weapon()).toBe('knife');
  await setWheel('off');
  await wheel(100); expect(await weapon()).toBe('knife');
  expect(errors).toEqual([]);
});

/** Phone landscape: the same flow by touch. */
async function phone(browser: Browser): Promise<{ page: Page; close(): Promise<void> }> {
  const ctx = await browser.newContext(PHONE);
  const page = await ctx.newPage();
  return { page, close: () => ctx.close() };
}

test('phone: menu screens fit and work by touch', async ({ browser }) => {
  test.setTimeout(90_000);
  const { page, close } = await phone(browser);
  await loopback(page);
  const errors = await open(page, 'manual=1&net=loopback');
  await step(page, 10);
  await shot(page, 'main-phone');
  await page.tap('.mm-nav [data-act=play]');
  await page.tap('[data-mode=spike]');
  await page.tap('[data-play=bots]');
  await shot(page, 'play-phone');
  await page.tap('[data-act=start]');
  await expect(page.locator('#agent-select')).toBeVisible();
  await shot(page, 'agent-select-phone');
  await page.tap('[data-back]');
  await page.tap('[data-act=back]');
  await page.tap('.mm-nav [data-act=custom]');
  await shot(page, 'custom-phone');
  await page.tap('[data-act=host]');
  await page.tap('[data-mode=spike]');
  await page.tap('[data-act=host-go]');
  await page.tap('[data-lock]');
  await expect(page.locator('#lobby-view .lv-col')).toHaveCount(2);
  await shot(page, 'lobby-room-phone');
  await page.tap('[data-lv=cancel]');
  await page.tap('[data-act=back]');
  await page.tap('[data-act=back]');
  await page.tap('[data-act=settings]');
  await shot(page, 'settings-phone');
  await page.tap('[data-act=back]');
  await page.tap('.mm-nav [data-act=custom]');
  await page.tap('[data-act=training]');
  await page.tap('[data-lock]');
  await step(page, 5);
  expect((await state(page)).mode).toBe('training');
  expect(errors).toEqual([]);
  await close();
});
