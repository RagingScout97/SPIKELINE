/**
 * Ability HUD (Stage 3b): four slots (Z / Q / E / X) with name, key, charges,
 * signature recharge and ultimate points; plus full-screen status overlays
 * (blind whiteout, nearsight darkness) for the local player. Display only.
 */
import type { AbilityDef, AgentDef } from '../abilities/types';

export interface AbilitySlotView {
  def: AbilityDef;
  key: string;
  charges: number;
  /** 0..1 signature recharge progress (0 = none). */
  recharge: number;
  /** Ultimate: points / cost. */
  ult?: { points: number; cost: number };
  usable: boolean;
}

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

export class AbilityBar {
  readonly el: HTMLElement;
  private blind: HTMLElement;
  private near: HTMLElement;
  private slots: HTMLElement[] = [];
  private agentId = '';
  private last: string[] = ['', '', '', ''];

  constructor(root: HTMLElement) {
    this.el = document.createElement('div');
    this.el.id = 'abilities';
    root.appendChild(this.el);
    this.blind = document.createElement('div');
    this.blind.id = 'blind-overlay';
    this.near = document.createElement('div');
    this.near.id = 'nearsight-overlay';
    root.append(this.blind, this.near);
  }

  setVisible(v: boolean): void {
    this.el.classList.toggle('hidden', !v);
    if (!v) this.setStatus(0, 0);
  }

  /** Rebuilds the slots for an agent. */
  setAgent(agent: AgentDef): void {
    if (agent.id === this.agentId) return;
    this.agentId = agent.id;
    this.el.innerHTML = `<div class="agent-name" style="color:${agent.color}">${esc(agent.name.toUpperCase())}</div>` +
      agent.abilities.map(a => `
        <div class="ab ${a.slot}" style="--ab:${a.color}">
          <div class="key"></div>
          <div class="nm">${esc(a.name)}</div>
          <div class="pips"></div>
          <div class="cd"><div></div></div>
        </div>`).join('');
    this.slots = [...this.el.querySelectorAll<HTMLElement>('.ab')];
    this.last = ['', '', '', ''];
  }

  update(views: readonly AbilitySlotView[]): void {
    views.forEach((v, i) => {
      const sig = `${v.key}|${v.charges}|${Math.round(v.recharge * 50)}|${v.ult?.points}|${v.usable}`;
      if (sig === this.last[i]) return;
      this.last[i] = sig;
      const e = this.slots[i];
      if (!e) return;
      (e.querySelector('.key') as HTMLElement).textContent = v.key;
      const pips = v.ult
        ? Array.from({ length: v.ult.cost }, (_, k) => `<i class="${k < v.ult!.points ? 'on' : ''}"></i>`).join('')
        : Array.from({ length: v.def.maxCharges }, (_, k) => `<i class="${k < v.charges ? 'on' : ''}"></i>`).join('');
      (e.querySelector('.pips') as HTMLElement).innerHTML = pips;
      e.classList.toggle('ready', v.usable);
      e.classList.toggle('empty', !v.usable);
      const cd = e.querySelector('.cd') as HTMLElement;
      cd.style.display = v.recharge > 0 ? '' : 'none';
      (cd.firstElementChild as HTMLElement).style.width = `${v.recharge * 100}%`;
    });
  }

  /** Full-screen status overlays: blind (0..1 whiteout) and nearsight (0..1 darkness). */
  setStatus(blind: number, nearsight: number): void {
    this.blind.style.opacity = blind.toFixed(3);
    this.near.style.opacity = nearsight.toFixed(3);
  }
}
