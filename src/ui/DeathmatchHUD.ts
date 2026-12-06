/**
 * Deathmatch overlays (tdm / ffa): the Tab scoreboard (per team in TDM, one
 * ranked list in FFA) and the match-end results screen. Display-only; reads the
 * controller's plain DmState, buttons call back into Game.
 */
import type { DmPlayerState, DmState } from '../gameplay/DeathmatchController';
import { TEAMS } from '../data/teams';

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

/** Extra per-row info Game knows (agent, weapon, alive). */
export interface DmRowInfo { agent: string; weapon: string; alive: boolean }

export class DeathmatchHUD {
  private readonly board: HTMLElement;
  private readonly results: HTMLElement;
  private lastBoard = '';

  constructor(root: HTMLElement, private onRestart: () => void, private onMenu: () => void) {
    this.board = document.createElement('div');
    this.board.id = 'dm-board';
    this.board.className = 'board hidden';
    root.appendChild(this.board);
    this.results = document.createElement('div');
    this.results.id = 'dm-results';
    this.results.className = 'board hidden';
    this.results.style.pointerEvents = 'auto';
    root.appendChild(this.results);
    this.results.addEventListener('click', (e) => {
      const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
      if (act === 'restart') this.onRestart();
      if (act === 'menu') this.onMenu();
    });
  }

  get boardOpen(): boolean { return !this.board.classList.contains('hidden'); }
  get resultsOpen(): boolean { return !this.results.classList.contains('hidden'); }

  /** Shows/hides the Tab scoreboard. */
  showBoard(on: boolean, s: DmState | null, meId: number, info: (id: number) => DmRowInfo, sub: string): void {
    this.board.classList.toggle('hidden', !on || !s);
    if (!on || !s) return;
    const html = this.header(s, meId, sub) + this.tables(s, meId, info);
    if (html !== this.lastBoard) { this.lastBoard = html; this.board.innerHTML = html; }
  }

  showResults(s: DmState, meId: number, won: boolean, info: (id: number) => DmRowInfo): void {
    const r = s.result;
    const me = s.players.find(p => p.id === meId);
    const title = r && r.winnerSquad === null ? 'DRAW' : won ? 'VICTORY' : 'DEFEAT';
    const color = title === 'DRAW' ? '#ffd166' : won ? 'var(--good)' : 'var(--bad)';
    const ranked = [...s.players].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
    const mvp = ranked[0];
    const why = r?.reason === 'time' ? 'Time limit reached' : `First to ${s.killLimit} kills`;
    const line = s.mode === 'tdm'
      ? `<div class="big">${s.teamScore[me?.squad === 1 ? 1 : 0]} : ${s.teamScore[me?.squad === 1 ? 0 : 1]}</div>`
      : `<div class="big">#${me ? ranked.findIndex(p => p.id === me.id) + 1 : '-'}</div>`;
    this.results.innerHTML = `
      <div class="hdr"><div class="big" style="color:${color}">${title}</div>${line}</div>
      <div class="note">${s.mode === 'tdm' ? 'Team Deathmatch' : 'Free for All'} · ${esc(s.map)} · ${why}</div>
      <div class="note">Match MVP: <b>${esc(mvp?.name ?? '-')}</b> · ${mvp?.kills ?? 0} kills${me ? ` · You: ${me.kills} / ${me.deaths}` : ''}</div>
      ${this.tables(s, meId, info)}
      <button class="btn primary" data-act="restart">Play again</button><button class="btn" data-act="menu">Main menu</button>`;
    this.results.classList.remove('hidden');
  }

  hideResults(): void { this.results.classList.add('hidden'); }

  private header(s: DmState, meId: number, sub: string): string {
    const me = s.players.find(p => p.id === meId);
    const score = s.mode === 'tdm'
      ? `${s.teamScore[me?.squad === 1 ? 1 : 0]} : ${s.teamScore[me?.squad === 1 ? 0 : 1]}`
      : `${me?.kills ?? 0} / ${s.killLimit}`;
    return `<div class="hdr"><div class="big">${score}</div><div>${esc(sub)}</div></div>`;
  }

  private tables(s: DmState, meId: number, info: (id: number) => DmRowInfo): string {
    const row = (p: DmPlayerState, rank?: number) => {
      const i = info(p.id);
      return `<tr class="${p.id === meId ? 'me' : ''}${i.alive ? '' : ' dead'}"><td>${rank ? `${rank}. ` : ''}${i.alive ? '' : '✖ '}${esc(p.name)}</td><td>${esc(i.agent)}</td><td>${esc(i.weapon)}</td><td>${p.kills}</td><td>${p.deaths}</td><td>${p.assists}</td><td>${p.streak}</td></tr>`;
    };
    const head = '<tr><th>Player</th><th>Agent</th><th>Weapon</th><th>K</th><th>D</th><th>A</th><th>Streak</th></tr>';
    const sorted = (ps: DmPlayerState[]) => [...ps].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
    if (s.mode === 'ffa') {
      return `<h3 style="color:#ffd166">Free for All · first to ${s.killLimit}</h3><table>${head}${sorted(s.players).map((p, k) => row(p, k + 1)).join('')}</table>`;
    }
    const mine = s.players.find(p => p.id === meId)?.squad ?? 0;
    return [mine, mine === 0 ? 1 : 0].map((sq, k) => {
      const ps = s.players.filter(p => p.squad === sq);
      if (!ps.length) return '';
      const team = TEAMS[ps[0].team];
      return `<h3 style="color:${team.ui}">${k === 0 ? 'Your team' : 'Enemy team'} · ${s.teamScore[sq]} kills</h3><table>${head}${sorted(ps).map(p => row(p)).join('')}</table>`;
    }).join('');
  }

  dispose(): void { this.board.remove(); this.results.remove(); }
}
