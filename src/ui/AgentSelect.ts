/**
 * Agent select screen: the chosen agent's portrait large on the left, six
 * agent cards with portrait, name and role, the chosen agent's skins (locked
 * ones show the level that unlocks them) and four abilities; LOCK IN starts
 * the match. Picking a skin saves it (SkinChoice) and re-renders the big
 * portrait in that skin.
 */
import { AGENTS, agentById } from '../data/agents';
import { skinsFor, skinUnlocked } from '../data/agentSkins';
import { SkinChoice } from '../gameplay/SkinChoice';
import { Progression } from '../gameplay/Progression';
import { renderPortrait } from '../entities/portrait';
import { agentArt } from './agentArt';

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const KEYS: Record<string, string> = { ability1: 'Z', ability2: 'Q', signature: 'E', ultimate: 'X' };

/** Skin portraits rendered so far (skin id → PNG data URL), shared by every AgentSelect. */
const skinArt = new Map<string, string>();

export class AgentSelect {
  readonly el: HTMLElement;
  private selected: string;
  /** Saved skin choices (the game passes its own; standalone: this browser's). */
  skins: SkinChoice = SkinChoice.fromBrowser();
  /** The player's level, for skin locks (the game passes its Progression's). */
  levelOf: () => number = () => { try { return new Progression(localStorage).level; } catch { return 1; } };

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
      const skin = t.closest<HTMLElement>('[data-skin]');
      if (skin) { if (this.skins.set(this.selected, skin.dataset.skin!, this.levelOf())) this.render(); return; }
      if (t.closest('[data-lock]')) { this.show(false); this.onLockIn(this.selected); }
      if (t.closest('[data-back]')) { this.show(false); this.onBack(); }
    });
    this.render();
  }

  get isOpen(): boolean { return !this.el.classList.contains('hidden'); }

  show(on: boolean): void { this.el.classList.toggle('hidden', !on); if (on) this.render(); }

  /** Portrait URL of an agent in a skin: the shipped PNG for the default, else rendered once and cached. */
  private art(agentId: string, skinId: string): string {
    const list = skinsFor(agentId);
    if (!list.length || list[0].id === skinId) return agentArt(agentId);
    return skinArt.get(skinId) ?? agentArt(agentId);
  }

  /** Renders a skin's portrait after this frame (WebGL; a few ms), then swaps it in if still shown. */
  private renderSkinArt(agentId: string, skinId: string): void {
    if (skinArt.has(skinId) || skinsFor(agentId)[0]?.id === skinId) return;
    setTimeout(() => {
      if (!skinArt.has(skinId)) {
        try { skinArt.set(skinId, renderPortrait(agentId, 512, 640, { skinId })); } catch { return; /* no WebGL: keep the default art */ }
      }
      if (!this.isOpen || this.selected !== agentId || this.skins.get(agentId, this.levelOf()) !== skinId) return;
      const img = this.el.querySelector<HTMLImageElement>('.as-portrait');
      if (img) img.src = skinArt.get(skinId)!;
    }, 0);
  }

  private render(): void {
    const a = agentById(this.selected) ?? AGENTS[0];
    const level = this.levelOf();
    const skinId = this.skins.get(a.id, level);
    this.renderSkinArt(a.id, skinId);
    const portrait = this.art(a.id, skinId);
    this.el.innerHTML = `
      <div class="as-panel" style="--ag:${a.color}">
        <div class="as-hero" aria-hidden="true">
          <div class="as-glow"></div>
          ${portrait ? `<img class="as-portrait" src="${portrait}" alt="">` : ''}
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
          <div class="as-skins" role="radiogroup" aria-label="${esc(a.name)} skins">
            <span class="as-skl">SKIN</span>
            ${skinsFor(a.id).map(k => {
              const open = skinUnlocked(k, level), sel = k.id === skinId;
              return `
              <button class="as-skin${sel ? ' sel' : ''}${open ? '' : ' locked'}" data-skin="${k.id}" role="radio" aria-checked="${sel}"${open ? '' : ' aria-disabled="true"'} title="${esc(k.name)}${open ? '' : ` — unlocks at level ${k.level}`}" style="--p:${k.primary};--s:${k.secondary};--a:${k.accent};--g:${k.glow}">
                <span class="as-sw"></span>
                <span class="as-skn">${esc(k.name)}</span>
                ${open ? '' : `<span class="as-lock">Level ${k.level}</span>`}
              </button>`;
            }).join('')}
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
