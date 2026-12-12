/**
 * The menu's Profile screen: log in / register for guests, and for a signed-in
 * player their stats (online and vs bots), username change and published maps.
 * MainMenu shows it as the 'account' view; this class owns its state and HTML.
 */
import { AccountError, kdRatio, passwordProblem, usernameProblem, type AccountClient, type Profile, type StatLine } from '../net/account';

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

/** "2 d 4 h" / "1 d" / "3 h 10 min" / "5 min" until `at` (ms epoch). */
export function untilText(at: number, now: number): string {
  const min = Math.max(1, Math.ceil((at - now) / 60000));
  const d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60;
  return d ? (h ? `${d} d ${h} h` : `${d} d`) : h ? `${h} h ${m} min` : `${m} min`;
}

export class AccountPanel {
  private tab: 'login' | 'register' = 'login';
  private error = '';
  private note = '';
  private busy = false;
  private profile: Profile | null = null;
  /** Username typed in the form, kept across re-renders. */
  private typedUser = '';

  /** `rerender` redraws the menu while this view is showing. */
  constructor(private readonly account: AccountClient, private readonly rerender: () => void) {}

  /** Called when the view opens: fetch the profile if signed in. */
  opened(): void {
    this.error = ''; this.note = '';
    if (this.account.signedIn) void this.run(async () => { this.profile = await this.account.me(); });
  }

  render(): string {
    if (!this.account.available) {
      return `<div class="mm-sub">Online accounts are not available right now. Your level and profile picture are saved in this browser.</div>`;
    }
    return this.account.signedIn ? this.renderProfile() : this.renderAuth();
  }

  private renderAuth(): string {
    const reg = this.tab === 'register';
    return `<h3 class="pf-sub">${reg ? 'Create account' : 'Log in'}</h3>
      <div class="mm-sub">With an account your username shows in matches, your stats are kept, and you can publish maps. Guests play as Guest 1, Guest 2…</div>
      <div class="acc-tabs" role="tablist">
        <button class="mm-cta ghost${reg ? '' : ' on'}" data-act="acc-tab-login" role="tab" aria-selected="${!reg}">Log in</button>
        <button class="mm-cta ghost${reg ? ' on' : ''}" data-act="acc-tab-register" role="tab" aria-selected="${reg}">Register</button>
      </div>
      <form class="acc-form" data-form="${reg ? 'register' : 'login'}" autocomplete="on">
        <label class="mm-field">Username<input id="acc-user" name="username" value="${esc(this.typedUser)}" maxlength="16" autocomplete="username" spellcheck="false" required></label>
        <label class="mm-field">Password<input id="acc-pass" name="password" type="password" maxlength="72" autocomplete="${reg ? 'new-password' : 'current-password'}" required></label>
        ${reg ? '<label class="mm-field">Repeat<input id="acc-pass2" type="password" maxlength="72" autocomplete="new-password" required></label>' : ''}
        ${this.error ? `<div class="mm-error" role="alert">${esc(this.error)}</div>` : ''}
        <div class="mm-actions"><button class="mm-cta" type="submit" ${this.busy ? 'disabled' : ''}>${reg ? 'Create account' : 'Log in'} ›</button></div>
      </form>`;
  }

  private renderProfile(): string {
    const u = this.account.user!;
    const p = this.profile;
    const now = Date.now();
    const canRename = u.nextRenameAt <= now;
    const row = (label: string, s: StatLine) => `<tr><th>${label}</th><td>${s.matches}</td><td>${s.wins}</td><td>${s.kills}</td><td>${s.deaths}</td><td><b>${kdRatio(s).toFixed(2)}</b></td><td>${s.assists}</td><td>${s.kills ? Math.round((s.headshots / s.kills) * 100) : 0}%</td></tr>`;
    return `<h3 class="pf-sub">Signed in as ${esc(u.username)}</h3>
      <div class="mm-sub">Member since ${new Date(u.created).toLocaleDateString()}</div>
      ${p ? `<table class="acc-stats">
        <thead><tr><th></th><th>Matches</th><th>Wins</th><th>Kills</th><th>Deaths</th><th>K/D</th><th>Assists</th><th>Headshot</th></tr></thead>
        <tbody>${row('Online', p.stats.online)}${row('Vs bots', p.stats.bots)}</tbody></table>` : `<div class="mm-sub">${this.busy ? 'Loading…' : ''}</div>`}
      <form class="acc-form" data-form="rename">
        <label class="mm-field">Username<input id="acc-rename" maxlength="16" value="${esc(u.username)}" spellcheck="false" ${canRename ? '' : 'disabled'}></label>
        <button class="mm-cta ghost" type="submit" ${canRename && !this.busy ? '' : 'disabled'}>Change</button>
        <span class="acc-hint">${canRename ? 'After a change you wait 1 day, then 3 days, then 15 days for the next one.' : `Next change in ${untilText(u.nextRenameAt, now)}`}</span>
      </form>
      ${p ? `<div class="acc-maps"><b>Published maps</b>${p.maps.length
        ? `<ul>${p.maps.map(m => `<li>${esc(m.name)} <span class="acc-hint">${m.downloads} downloads</span><button class="mm-cta ghost" data-act="acc-delmap" data-id="${esc(m.id)}">Unpublish</button></li>`).join('')}</ul>`
        : '<div class="acc-hint">None yet: publish from the Map Editor.</div>'}</div>` : ''}
      ${this.error ? `<div class="mm-error" role="alert">${esc(this.error)}</div>` : ''}
      ${this.note ? `<div class="acc-note" role="status">${esc(this.note)}</div>` : ''}
      <div class="mm-actions"><button class="mm-cta ghost" data-act="acc-logout">Log out</button></div>`;
  }

  /** Handles a menu action; returns true if it was one of ours. */
  act(act: string, el: HTMLElement): boolean {
    if (act === 'acc-tab-login' || act === 'acc-tab-register') { this.tab = act === 'acc-tab-login' ? 'login' : 'register'; this.error = ''; this.rerender(); return true; }
    if (act === 'acc-logout') { void this.run(async () => { await this.account.logout(); this.profile = null; }); return true; }
    if (act === 'acc-delmap') {
      const id = el.dataset.id ?? '';
      void this.run(async () => { await this.account.deleteMap(id); this.profile = await this.account.me(); this.note = 'Map unpublished'; });
      return true;
    }
    return false;
  }

  /** Handles a form submit inside the view. */
  submit(form: HTMLFormElement): void {
    const val = (id: string) => form.querySelector<HTMLInputElement>(`#${id}`)?.value ?? '';
    const kind = form.dataset.form;
    if (kind === 'login' || kind === 'register') {
      const user = val('acc-user').trim(), pw = val('acc-pass');
      this.typedUser = user;
      const problem = kind === 'register'
        ? usernameProblem(user) || passwordProblem(pw) || (pw !== val('acc-pass2') ? 'The passwords do not match' : '')
        : (!user || !pw ? 'Enter your username and password' : '');
      if (problem) { this.error = problem; this.rerender(); return; }
      void this.run(async () => {
        if (kind === 'register') await this.account.register(user, pw); else await this.account.login(user, pw);
        this.profile = await this.account.me();
      });
    } else if (kind === 'rename') {
      const name = val('acc-rename').trim();
      const problem = usernameProblem(name);
      if (problem) { this.error = problem; this.rerender(); return; }
      void this.run(async () => { await this.account.rename(name); this.note = `You are now ${name}`; });
    }
  }

  private async run(fn: () => Promise<void>): Promise<void> {
    this.busy = true; this.error = ''; this.note = '';
    this.rerender();
    try { await fn(); } catch (e) {
      this.error = e instanceof AccountError ? e.message : 'Something went wrong';
    }
    this.busy = false;
    this.rerender();
  }
}
