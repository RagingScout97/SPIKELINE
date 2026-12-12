// Accounts against a real account server (server/index.mjs on a spare port,
// in-memory database): register, profile, username cooldown, log out / in,
// stats from a finished match, publishing and downloading a map.
// Screenshots: production/qa/evidence/accounts-*.png
import { expect, test, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const PORT = 8799;
const API = `http://127.0.0.1:${PORT}`;
const EVIDENCE = 'production/qa/evidence';
const build = (q: string) => `${pathToFileURL(resolve('dist-single/index.html')).href}?manual=1&api=${encodeURIComponent(API)}${q}`;
let server: ChildProcess;

test.beforeAll(async () => {
  server = spawn(process.execPath, ['server/index.mjs'], { env: { ...process.env, PORT: String(PORT), DB: ':memory:', ORIGINS: '*' }, stdio: 'pipe' });
  await expect.poll(async () => { try { return (await fetch(`${API}/api/maps`)).status; } catch { return 0; } }, { timeout: 10_000 }).toBe(200);
});
test.afterAll(() => { server?.kill(); });

async function open(page: Page, q = ''): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/401|409|429/.test(m.text())) errors.push(m.text()); });
  await page.goto(build(q));
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  return errors;
}
const step = (page: Page, n: number) => page.evaluate((k) => window.game!.step(k, true), n);
const shot = async (page: Page, name: string) => { await step(page, 2); await page.waitForTimeout(300); await page.screenshot({ path: `${EVIDENCE}/accounts-${name}.png` }); };
const dbg = <T>(page: Page, fn: string) => page.evaluate(`(g => ${fn})(window.gameDebug.game)`) as Promise<T>;

test('register, profile, rename cooldown, log out and back in', async ({ page }) => {
  const errors = await open(page);
  await page.evaluate(() => localStorage.clear());
  await page.click('.mm-nav [data-act=account]');
  await expect(page.locator('#menu .pf-sub')).toHaveText('Log in');
  await page.click('[data-act=acc-tab-register]');
  // Client-side checks first: mismatched passwords.
  await page.fill('#acc-user', 'Ace_01');
  await page.fill('#acc-pass', 'longpassword');
  await page.fill('#acc-pass2', 'different!!');
  await page.press('#acc-pass2', 'Enter');
  await expect(page.locator('#menu .mm-error')).toHaveText('The passwords do not match');
  await expect(page.locator('#acc-user')).toHaveValue('Ace_01'); // kept across the re-render
  await page.fill('#acc-pass', 'longpassword');
  await page.fill('#acc-pass2', 'longpassword');
  await shot(page, 'register');
  await page.click('.acc-form button[type=submit]');
  await expect(page.locator('#menu .mm-title')).toHaveText('Ace_01');
  await expect(page.locator('#menu .pf-sub')).toHaveText('Signed in as Ace_01');
  await expect(page.locator('.acc-stats tbody tr')).toHaveCount(2);

  // A finished match vs bots lands on the profile (reported by the game, as at match end).
  await dbg(page, `g.account.reportMatch({ kind: 'bots', matchId: 'e2e-match-1', kills: 14, deaths: 6, assists: 2, headshots: 5, won: true })`);
  await page.click('[data-act=back]');
  await expect(page.locator('#menu .mm-item[data-act=account]')).toContainText('Profile');
  await page.click('.mm-nav [data-act=account]');
  await expect(page.locator('.acc-stats tbody tr').nth(1)).toContainText('14');
  await expect(page.locator('.acc-stats tbody tr').nth(1)).toContainText('2.33');

  // First rename is free, then the 1-day cooldown shows.
  await page.fill('#acc-rename', 'Ace_02');
  await page.click('.acc-form[data-form=rename] button');
  await expect(page.locator('#menu .mm-title')).toHaveText('Ace_02');
  await expect(page.locator('.acc-form[data-form=rename] .acc-hint')).toContainText('Next change in 1 d');
  await expect(page.locator('#acc-rename')).toBeDisabled();
  await shot(page, 'profile');

  // The name shows on the play screens; reload keeps the session.
  await page.reload();
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  await expect.poll(() => dbg<string>(page, 'g.account.displayName')).toBe('Ace_02');
  await page.click('[data-act=play]');
  await page.click('[data-mode=tdm]');
  await expect(page.locator('#menu .acc-id')).toContainText('Playing as Ace_02');
  for (let i = 0; i < 4; i++) await page.keyboard.press('Escape');

  // Log out, then log in again with a wrong and the right password.
  await page.click('.mm-nav [data-act=account]');
  await page.click('[data-act=acc-logout]');
  await expect(page.locator('#menu .pf-sub')).toHaveText('Log in');
  await page.fill('#acc-user', 'ace_02');
  await page.fill('#acc-pass', 'wrongpassword');
  await page.press('#acc-pass', 'Enter');
  await expect(page.locator('#menu .mm-error')).toHaveText('Wrong username or password');
  await page.fill('#acc-pass', 'longpassword');
  await page.press('#acc-pass', 'Enter');
  await expect(page.locator('#menu .mm-title')).toHaveText('Ace_02');
  expect(errors).toEqual([]);
});

test('a finished match vs bots is reported by the game', async ({ page }) => {
  await open(page);
  await page.evaluate(() => localStorage.clear());
  await dbg(page, `g.account.register('Bot_Slayer', 'longpassword')`);
  await dbg(page, `g.startMatch({ mode: 'ffa', mapId: '' })`);
  await step(page, 30);
  // End the match: the player has 3 kills and 1 death when the kill limit is hit.
  await dbg(page, `(() => { g.player.kills = 3; g.player.deaths = 1; g.headshotTally = 2; g.onDeathmatchEnd(); })()`);
  const me = await expect.poll(async () => (await dbg<{ stats: { bots: { kills: number } } }>(page, 'g.account.me()')).stats.bots.kills).toBe(3);
  void me;
  const p = await dbg<{ stats: { bots: Record<string, number>; online: Record<string, number> } }>(page, 'g.account.me()');
  expect(p.stats.bots).toMatchObject({ matches: 1, kills: 3, deaths: 1, headshots: 2 });
  expect(p.stats.online.matches).toBe(0);
});

test('publish a map from the editor; another player opens it from Community maps', async ({ browser }) => {
  const a = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await open(a);
  await a.evaluate(() => localStorage.clear());
  await dbg(a, `g.account.register('Mapper', 'longpassword')`);
  await a.click('.mm-nav [data-act=custom]');
  await a.click('[data-act=editor]');
  await a.click('#editor [data-act=open]');
  await a.click('#editor [data-copy=foundry]');
  await a.click('#editor [data-act=publish]');
  await expect(a.locator('#editor')).toContainText('Published "Foundry (copy)"');

  const b = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errB = await open(b);
  await b.evaluate(() => localStorage.clear());
  await b.click('.mm-nav [data-act=custom]');
  await b.click('[data-act=editor]');
  await b.click('#editor [data-act=open]');
  await expect(b.locator('#editor .ed-community button')).toContainText('Foundry (copy)');
  await expect(b.locator('#editor .ed-community button')).toContainText('by Mapper');
  await step(b, 2);
  await b.waitForTimeout(300);
  await b.screenshot({ path: `${EVIDENCE}/accounts-community-maps.png` });
  // A guest can download but not publish.
  await b.click('#editor [data-community]');
  await expect(b.locator('#editor')).toContainText('Imported "Foundry (copy)"');
  await b.click('#editor [data-act=publish]');
  await expect(b.locator('#editor')).toContainText('Log in');
  expect(errB).toEqual([]);

  // The author sees it on their profile and can unpublish it.
  await a.click('#editor [data-act=exit]');
  await a.click('[data-act=account]');
  await expect(a.locator('.acc-maps li')).toHaveCount(1);
  await a.click('[data-act=acc-delmap]');
  await expect(a.locator('.acc-note')).toHaveText('Map unpublished');
  await expect(a.locator('.acc-maps li')).toHaveCount(0);
});
