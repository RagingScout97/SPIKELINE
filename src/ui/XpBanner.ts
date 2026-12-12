/**
 * Banner after a match or parkour finish: XP gained, the level bar, and any
 * level-up and newly unlocked profile pictures.
 */
import type { XpAward } from '../gameplay/Progression';
import { avatarHtml } from './avatar';

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
/** Seconds the banner stays up. */
const SHOW_SECONDS = 7;

export class XpBanner {
  readonly el: HTMLElement;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(root: HTMLElement) {
    this.el = document.createElement('div');
    this.el.id = 'xp-banner';
    this.el.className = 'hidden';
    this.el.setAttribute('role', 'status');
    root.appendChild(this.el);
  }

  show(a: XpAward): void {
    const up = a.after.level > a.before.level;
    const pct = a.after.need ? Math.round((a.after.into / a.after.need) * 100) : 100;
    this.el.innerHTML = `
      <div class="xb-row"><span class="xb-gain">+${a.gained} XP</span>${up ? `<span class="xb-up">LEVEL UP · ${a.after.level}</span>` : `<span class="xb-lv">Level ${a.after.level}</span>`}</div>
      <div class="xb-bar"><i style="width:${pct}%"></i></div>
      <div class="xb-next">${a.after.need ? `${a.after.into} / ${a.after.need} XP to level ${a.after.level + 1}` : 'Max level'}</div>
      ${a.unlocked.length ? `<div class="xb-unlock">${a.unlocked.map(v => `${avatarHtml(v, 34)}<span>${esc(v.name)}</span>`).join('')}<em>New profile picture${a.unlocked.length > 1 ? 's' : ''} unlocked</em></div>` : ''}`;
    this.el.classList.remove('hidden');
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.el.classList.add('hidden'), SHOW_SECONDS * 1000);
  }
}
