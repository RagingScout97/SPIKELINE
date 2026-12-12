/**
 * Agent select screen: the chosen agent's portrait large on the left, six
 * agent cards with portrait, name and role, and the chosen agent's four
 * abilities; LOCK IN starts the match.
 */
import { AGENTS, agentById } from '../data/agents';
import { agentArt } from './agentArt';

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const KEYS: Record<string, string> = { ability1: 'Z', ability2: 'Q', signature: 'E', ultimate: 'X' };

export class AgentSelect {
  readonly el: HTMLElement;
  private selected: string;

  constructor(root: HTMLElement, private onLockIn: (agentId: string) => void, private onBack: () => void, initial = AGENTS[0].id) {
    this.selected = initial;
    this.el = document.createElement('div');
    this.el.id = 'agent-select';
    this.el.className = 'hidden';
    root.appendChild(this.el);
    this.el.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      const card = t.closest<HTMLElement>('[data-agent]');
      if (card) { this.selected = card.dataset.agent!; this.render(); return; }
      if (t.closest('[data-lock]')) { this.show(false); this.onLockIn(this.selected); }
      if (t.closest('[data-back]')) { this.show(false); this.onBack(); }
    });
    this.render();
  }

  get isOpen(): boolean { return !this.el.classList.contains('hidden'); }

  show(on: boolean): void { this.el.classList.toggle('hidden', !on); if (on) this.render(); }

  private render(): void {
    const a = agentById(this.selected) ?? AGENTS[0];
    this.el.innerHTML = `
      <div class="as-panel" style="--ag:${a.color}">
        <div class="as-hero" aria-hidden="true">
          <div class="as-glow"></div>
          ${agentArt(a.id) ? `<img class="as-portrait" src="${agentArt(a.id)}" alt="">` : ''}
          <div class="as-heroname">${esc(a.name.toUpperCase())}</div>
        </div>
        <div class="as-main">
          <div class="as-title">CHOOSE YOUR AGENT</div>
          <div class="as-grid">
            ${AGENTS.map(g => `
              <button class="as-card${g.id === a.id ? ' sel' : ''}" data-agent="${g.id}" style="--ag:${g.color}" aria-pressed="${g.id === a.id}">
                <span class="as-face">${agentArt(g.id) ? `<img src="${agentArt(g.id)}" alt="">` : ''}</span>
                <span class="as-nm">${esc(g.name)}</span>
                <span class="as-role">${g.role}</span>
              </button>`).join('')}
          </div>
          <div class="as-detail">
            <div class="as-head"><span class="as-big">${esc(a.name.toUpperCase())}</span><span class="as-role2">${a.role}</span></div>
            <div class="as-bio">${esc(a.bio)}</div>
            <div class="as-abs">
              ${a.abilities.map(ab => `
                <div class="as-ab" style="--ab:${ab.color}">
                  <div class="as-key">${KEYS[ab.slot]}</div>
                  <div><div class="as-abn">${esc(ab.name)}${ab.slot === 'ultimate' ? ` <small>ULT · ${ab.ultPoints} pts</small>` : ab.slot === 'signature' ? ' <small>SIGNATURE · free</small>' : ` <small>¤${ab.price} · max ${ab.maxCharges}</small>`}</div>
                  <div class="as-abd">${esc(ab.description)}</div></div>
                </div>`).join('')}
            </div>
          </div>
          <div class="as-actions"><button class="btn" data-back>Back</button><button class="btn primary" data-lock>LOCK IN</button></div>
        </div>
      </div>`;
  }
}
