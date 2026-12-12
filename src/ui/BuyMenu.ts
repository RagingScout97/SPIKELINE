/**
 * Buy menu overlay (Stage 3). Display + input only: purchases go through the
 * `onBuy` / `onSell` callbacks, Game routes them to MatchController.
 *
 * While the pointer is locked the menu draws its own cursor driven by mouse
 * deltas (`moveCursor`) and Game forwards clicks (`click`), so opening the menu
 * never releases pointer lock (which the browser would treat as "pause" and
 * which needs a user gesture to re-acquire). When the pointer is not locked
 * (tests, or the player released it) ordinary DOM clicks work too.
 */
import { SHOP, type ShopItemId } from '../data/economy';
import { WEAPONS, ARMOR } from '../data/weapons';
import { isArmor, priceOf } from '../gameplay/Economy';

export type ItemState = 'buy' | 'owned' | 'sell' | 'poor';

export interface BuyMenuSnapshot {
  credits: number;
  timeLeft: number;
  state: (id: ShopItemId) => ItemState;
  /** Purchasable ability charges (slot → state and charge count). */
  abilityState: (slot: string) => { state: ItemState; charges: number; max: number };
}

/** A purchasable ability shown in the buy menu. */
export interface BuyAbility { slot: string; key: string; name: string; price: number; description: string; color: string }

const fmt = (n: number) => n.toLocaleString('en-US');

function statLine(id: ShopItemId): string {
  if (isArmor(id)) return `+${ARMOR[id].value} armor · absorbs damage`;
  const w = WEAPONS[id];
  const rpm = w.burst ? `${w.burst.count}-rd burst` : `${Math.round(w.fireRate * 60)} rpm`;
  const pellets = w.pellets && w.pellets > 1 ? `×${w.pellets}` : '';
  return `${w.damage}${pellets} dmg · ${rpm} · ${w.magSize} rds`;
}

function nameOf(id: ShopItemId): string { return isArmor(id) ? ARMOR[id].name : WEAPONS[id].name; }

export class BuyMenu {
  readonly el: HTMLElement;
  open = false;
  private cursor: HTMLElement;
  private cx = 0;
  private cy = 0;
  private hovered: HTMLElement | null = null;
  private lastSig = '';

  private abilitySlots: string[] = [];

  constructor(root: HTMLElement, private onBuy: (id: ShopItemId) => void, private onSell: (id: ShopItemId) => void,
    private onClose: () => void, private onBuyAbility: (slot: string) => void = () => {}, private onSellAbility: (slot: string) => void = () => {}) {
    this.el = document.createElement('div');
    this.el.id = 'buy';
    this.el.className = 'hidden';
    this.el.innerHTML = `
      <div class="buy-panel">
        <div class="buy-hdr">
          <div class="buy-title">BUY</div>
          <div class="buy-credits">¤ <b id="buy-credits">0</b></div>
          <div class="buy-time" id="buy-time"></div>
          <button class="buy-close" data-close>B · CLOSE</button>
        </div>
        <div class="buy-grid">
          ${SHOP.map(cat => `
            <div class="buy-cat">
              <h4>${cat.title}</h4>
              ${cat.items.map(id => `
                <div class="buy-item" data-item="${id}">
                  <div class="nm">${nameOf(id)}</div>
                  <div class="st">${statLine(id)}</div>
                  <div class="pr">¤ ${fmt(priceOf(id))}</div>
                  <div class="tag"></div>
                </div>`).join('')}
            </div>`).join('')}
        </div>
        <div class="buy-abilities"></div>
        <div class="buy-foot">Left-click to buy · right-click to sell back anything bought this round · Sidearm and knife are free</div>
      </div>
      <div class="buy-cursor"></div>`;
    root.appendChild(this.el);
    this.cursor = this.el.querySelector('.buy-cursor') as HTMLElement;
    // Plain DOM mouse (pointer not locked).
    this.el.addEventListener('click', (e) => this.activate(e.target as HTMLElement, 0));
    this.el.addEventListener('contextmenu', (e) => { e.preventDefault(); this.activate(e.target as HTMLElement, 2); });
  }

  show(on: boolean): void {
    if (this.open === on) return;
    this.open = on;
    this.el.classList.toggle('hidden', !on);
    if (on) {
      this.cx = innerWidth / 2; this.cy = innerHeight / 2;
      this.placeCursor();
      this.lastSig = '';
    } else this.setHover(null);
  }

  /** Shows the virtual cursor (only while the pointer is locked). */
  setVirtualCursor(on: boolean): void { this.cursor.style.display = on ? '' : 'none'; }

  /** Moves the virtual cursor by mouse deltas (pointer-locked mode). */
  moveCursor(dx: number, dy: number): void {
    if (dx === 0 && dy === 0) return;
    this.cx = Math.max(0, Math.min(innerWidth - 1, this.cx + dx));
    this.cy = Math.max(0, Math.min(innerHeight - 1, this.cy + dy));
    this.placeCursor();
  }

  /** Clicks whatever is under the virtual cursor (0 = buy, 2 = sell). */
  click(button: 0 | 2): void { this.activate(this.under(), button); }

  private under(): HTMLElement | null {
    this.cursor.style.visibility = 'hidden';
    const e = document.elementFromPoint(this.cx, this.cy) as HTMLElement | null;
    this.cursor.style.visibility = '';
    return e;
  }

  private placeCursor(): void {
    this.cursor.style.transform = `translate(${this.cx}px, ${this.cy}px)`;
    this.setHover(this.under()?.closest<HTMLElement>('.buy-item') ?? null);
  }

  private setHover(e: HTMLElement | null): void {
    if (this.hovered === e) return;
    this.hovered?.classList.remove('hover');
    this.hovered = e;
    e?.classList.add('hover');
  }

  private activate(target: HTMLElement | null, button: 0 | 2): void {
    if (!target) return;
    if (target.closest('[data-close]')) { this.onClose(); return; }
    const ab = target.closest<HTMLElement>('[data-ability]')?.dataset.ability;
    if (ab) { if (button === 0) this.onBuyAbility(ab); else this.onSellAbility(ab); return; }
    const id = target.closest<HTMLElement>('[data-item]')?.dataset.item as ShopItemId | undefined;
    if (!id) return;
    if (button === 0) this.onBuy(id); else this.onSell(id);
  }

  /** Sets the agent's purchasable abilities (rebuilds that row). */
  setAbilities(list: readonly BuyAbility[], agentName: string): void {
    this.abilitySlots = list.map(a => a.slot);
    (this.el.querySelector('.buy-abilities') as HTMLElement).innerHTML = list.length ? `
      <div><h4>${agentName.toUpperCase()} ABILITIES</h4><div style="display:flex;gap:12px">
      ${list.map(a => `
        <div class="buy-item" data-ability="${a.slot}" style="border-top:2px solid ${a.color}">
          <div class="nm">${a.key} · ${a.name}</div>
          <div class="st">${a.description}</div>
          <div class="pr">¤ ${fmt(a.price)}</div>
          <div class="chg"></div>
          <div class="tag"></div>
        </div>`).join('')}</div></div>` : '';
    this.lastSig = '';
  }

  /** Refreshes credits, timer and per-item states (cheap: only touches the DOM on change). */
  update(s: BuyMenuSnapshot): void {
    if (!this.open) return;
    const time = `Buy phase · ${Math.max(0, Math.ceil(s.timeLeft))}s`;
    const states = SHOP.flatMap(c => c.items.map(id => s.state(id)));
    const abs = this.abilitySlots.map(sl => s.abilityState(sl));
    const sig = `${s.credits}|${time}|${states.join(',')}|${abs.map(a => `${a.state}${a.charges}`).join(',')}`;
    if (sig === this.lastSig) return;
    this.lastSig = sig;
    (this.el.querySelector('#buy-credits') as HTMLElement).textContent = fmt(s.credits);
    (this.el.querySelector('#buy-time') as HTMLElement).textContent = time;
    this.abilitySlots.forEach((sl, i) => {
      const item = this.el.querySelector<HTMLElement>(`[data-ability="${sl}"]`);
      if (!item) return;
      const a = abs[i];
      item.className = `buy-item ${a.state}${item === this.hovered ? ' hover' : ''}`;
      (item.querySelector('.chg') as HTMLElement).textContent = `Charges ${a.charges} / ${a.max}`;
      (item.querySelector('.tag') as HTMLElement).textContent =
        a.state === 'owned' ? 'FULL' : a.state === 'sell' ? 'BOUGHT · right-click to sell' : a.state === 'poor' ? 'NOT ENOUGH CREDITS' : '';
    });
    for (const item of this.el.querySelectorAll<HTMLElement>('.buy-item[data-item]')) {
      const st = s.state(item.dataset.item as ShopItemId);
      item.className = `buy-item ${st}${item === this.hovered ? ' hover' : ''}`;
      (item.querySelector('.tag') as HTMLElement).textContent =
        st === 'owned' ? 'OWNED' : st === 'sell' ? 'BOUGHT · right-click to sell' : st === 'poor' ? 'NOT ENOUGH CREDITS' : '';
    }
  }
}
