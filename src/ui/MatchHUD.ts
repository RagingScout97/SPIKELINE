/**
 * Stage 2 match overlays on top of GameHUD: alive pips, spike status, the
 * plant/defuse progress bar, spectate label, Tab scoreboard and the results
 * screen. Display-only; buttons call back into Game.
 */
import type { TeamId } from '../data/teams';
import { TEAMS } from '../data/teams';

export interface BoardRow {
  id: number; name: string; squad: 0 | 1; team: TeamId; alive: boolean; me: boolean;
  kills: number; deaths: number;
  /** Null where the mode does not track it (the column is dropped when no row has it). */
  assists: number | null; damage: number | null;
  weapon: string;
  /** Banked credits (null = hidden: enemy squad, or a mode without economy). */
  credits: number | null;
  armor: number;
  /** Agent name. */
  agent: string;
}

export interface MatchSnapshot {
  /** Side the human currently plays. */
  mySide: TeamId;
  aliveAtk: number;
  aliveDef: number;
  spikeText: string | null;
  spikeClass: string;
  progress: { label: string; value: number; checkpoint?: boolean } | null;
  spectating: string | null;
  /** The human's credits, and the income they earned last round (shown during the buy phase). */
  credits: number;
  income: number | null;
}

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

export class MatchHUD {
  readonly el: HTMLElement;
  private last = new Map<string, string>();
  private q = <T extends HTMLElement>(s: string): T => this.el.querySelector(s) as T;
  /** Tab scoreboard: lives outside the match HUD so every mode (5v5, duel, training) can show it. */
  private readonly board: HTMLElement;

  constructor(root: HTMLElement, private onRestart: () => void, private onMenu: () => void) {
    this.el = document.createElement('div');
    this.el.id = 'match-hud';
    this.el.innerHTML = `
      <div id="pips"><div class="side hud-panel" id="pips-mine"></div><div class="side hud-panel" id="pips-enemy"></div></div>
      <div id="spike-status" class="hidden"></div>
      <div id="progress" class="hidden"><div class="lbl"></div><div class="track"><div class="fill"></div></div><div class="mark hidden"></div></div>
      <div id="spectate" class="hidden"></div>
      <div id="credits"></div>
      <div id="results" class="board hidden"></div>`;
    root.appendChild(this.el);
    this.board = document.createElement('div');
    this.board.id = 'scoreboard';
    this.board.className = 'board hidden';
    root.appendChild(this.board);
    this.q('#results').addEventListener('click', (e) => {
      const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
      if (act === 'restart') this.onRestart();
      if (act === 'menu') this.onMenu();
    });
  }

  private put(key: string, v: string, apply: () => void): void {
    if (this.last.get(key) === v) return;
    this.last.set(key, v); apply();
  }

  update(s: MatchSnapshot): void {
    // Alive pips sit beside the score bar, your side on the left (like the scores).
    const pipHtml = (n: number, team: TeamId) =>
      Array.from({ length: 5 }, (_, i) => `<div class="pip${i < n ? '' : ' dead'}" style="color:${TEAMS[team].ui}"></div>`).join('');
    const enemy: TeamId = s.mySide === 'attackers' ? 'defenders' : 'attackers';
    const nMine = s.mySide === 'attackers' ? s.aliveAtk : s.aliveDef, nEnemy = s.mySide === 'attackers' ? s.aliveDef : s.aliveAtk;
    this.put('pa', `${s.mySide}|${nMine}`, () => { this.q('#pips-mine').innerHTML = pipHtml(nMine, s.mySide); });
    this.put('pd', `${enemy}|${nEnemy}`, () => { this.q('#pips-enemy').innerHTML = pipHtml(nEnemy, enemy); });
    this.put('sp', `${s.spikeText}|${s.spikeClass}`, () => {
      const e = this.q('#spike-status');
      e.className = s.spikeText ? s.spikeClass : 'hidden';
      e.innerHTML = s.spikeText ? `<i class="spike-icon"></i>${esc(s.spikeText)}` : '';
    });
    const pr = s.progress;
    this.put('pr', pr ? `${pr.label}|${Math.round(pr.value * 200)}|${pr.checkpoint}` : 'none', () => {
      const e = this.q('#progress');
      e.classList.toggle('hidden', !pr);
      if (!pr) return;
      (e.querySelector('.lbl') as HTMLElement).textContent = pr.label;
      (e.querySelector('.fill') as HTMLElement).style.width = `${pr.value * 100}%`;
      e.querySelector('.mark')!.classList.toggle('hidden', !pr.checkpoint);
    });
    this.put('cr', `${s.credits}|${s.income}`, () => {
      this.q('#credits').innerHTML = `<span class="cur">¤</span>${s.credits.toLocaleString('en-US')}${s.income ? `<small>+${s.income.toLocaleString('en-US')} last round</small>` : ''}`;
    });
    this.put('spec', s.spectating ?? '', () => {
      const e = this.q('#spectate');
      e.classList.toggle('hidden', !s.spectating);
      e.innerHTML = s.spectating ? `SPECTATING <b>${esc(s.spectating)}</b>` : '';
    });
  }

  /**
   * Shows/hides the Tab scoreboard. `score` and `sub` fill the header (e.g. "3 : 2",
   * "ROUND 6"); `titles` name the two tables (default: your squad / enemy squad).
   */
  showScoreboard(on: boolean, rows: BoardRow[], score: [number, number] | null, sub: string, titles?: [string, string]): void {
    const e = this.board;
    e.classList.toggle('hidden', !on);
    if (!on) return;
    const html = `<div class="hdr"><div class="big">${score ? `${score[0]} : ${score[1]}` : ''}</div><div>${esc(sub)}</div></div>${this.tables(rows, titles)}`;
    this.put('board', html, () => { e.innerHTML = html; });
  }

  /** True while the Tab scoreboard is open. */
  get scoreboardOpen(): boolean { return !this.board.classList.contains('hidden'); }

  private tables(rows: BoardRow[], titles: [string, string] = ['Your squad', 'Enemy squad']): string {
    const hasCredits = rows.some(r => r.credits !== null);
    const hasAssists = rows.some(r => r.assists !== null);
    const hasDamage = rows.some(r => r.damage !== null);
    const num = (n: number | null) => (n === null ? '–' : String(n));
    const table = (squad: 0 | 1) => {
      const rs = rows.filter(r => r.squad === squad).sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
      if (!rs.length) return '';
      const team = rs[0].team;
      return `<h3 style="color:${TEAMS[team].ui}">${esc(titles[squad])} · ${TEAMS[team].name}</h3>
        <table><tr><th>Player</th><th>Agent</th><th>Weapon</th><th>Armor</th>${hasCredits ? '<th>Credits</th>' : ''}<th>K</th><th>D</th>${hasAssists ? '<th>A</th>' : ''}${hasDamage ? '<th>DMG</th>' : ''}</tr>
        ${rs.map(r => `<tr class="${r.me ? 'me' : ''}${r.alive ? '' : ' dead'}"><td>${r.alive ? '' : '✖ '}${esc(r.name)}</td><td>${esc(r.agent)}</td><td>${esc(r.weapon)}</td><td>${r.armor ? (r.armor > 25 ? 'Heavy' : 'Light') : '–'}</td>${hasCredits ? `<td>${r.credits === null ? '–' : '¤ ' + r.credits.toLocaleString('en-US')}</td>` : ''}<td>${r.kills}</td><td>${r.deaths}</td>${hasAssists ? `<td>${num(r.assists)}</td>` : ''}${hasDamage ? `<td>${num(r.damage)}</td>` : ''}</tr>`).join('')}
        </table>`;
    };
    return table(0) + table(1);
  }

  /** Match results screen. `history` entries: winning squad per round. */
  showResults(won: boolean, score: [number, number], history: { squad: 0 | 1; reason: string }[], rows: BoardRow[]): void {
    const e = this.q('#results');
    e.classList.remove('hidden');
    const best = [...rows].sort((a, b) => b.kills - a.kills)[0];
    e.innerHTML = `
      <div class="hdr"><div class="big" style="color:${won ? 'var(--good)' : 'var(--bad)'}">${won ? 'VICTORY' : 'DEFEAT'}</div><div class="big">${score[0]} : ${score[1]}</div></div>
      <div class="rounds">${history.map((h, i) => `<div class="rnd" title="Round ${i + 1}: ${esc(h.reason)}" style="background:${h.squad === 0 ? 'var(--good)' : 'var(--bad)'}">${i + 1}</div>`).join('')}</div>
      <div class="note">Match MVP: <b>${esc(best?.name ?? '-')}</b> · ${best?.kills ?? 0} kills</div>
      ${this.tables(rows)}
      <button class="btn primary" data-act="restart">Play again</button><button class="btn" data-act="menu">Main menu</button>`;
  }

  hideResults(): void { this.q('#results').classList.add('hidden'); }
  setVisible(v: boolean): void { this.el.classList.toggle('hidden', !v); }
  dispose(): void { this.el.remove(); this.board.remove(); }
}
