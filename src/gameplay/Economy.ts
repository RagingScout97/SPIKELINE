/**
 * Credits, round income and purchases (Stage 3, design: production/checklist.md
 * "Economy" + design/game-brief.md core loop). Pure logic: no rendering, no DOM.
 *
 * Income rules (values in data/economy.ts):
 *  - enemy kill            → killer +killReward
 *  - round won             → every winner +winReward, the squad's loss streak resets
 *  - round lost            → every loser +lossRewards[streak-1] (streak grows to the table end)
 *  - spike planted         → every attacker +plantReward (paid at round end, win or lose)
 *  - new half              → everyone reset to startCredits, streaks reset
 * All balances clamp to maxCredits.
 *
 * Purchases are only allowed while `open` (the buy phase). Anything bought this
 * round can be sold back for a full refund, restoring what it replaced.
 */
import { ECONOMY, type ShopItemId } from '../data/economy';
import { WEAPONS, ARMOR } from '../data/weapons';
import { WeaponInstance } from '../weapons/WeaponLogic';
import type { Combatant } from '../entities/Combatant';

export type BuyResult = 'ok' | 'closed' | 'dead' | 'owned' | 'credits';

interface Purchase {
  item: ShopItemId;
  price: number;
  /** What the purchase replaced, restored on sell. */
  prevPrimary: WeaponInstance | null;
  /** Sidearm the purchase replaced (sidearm purchases only). */
  prevSecondary: WeaponInstance | null;
  prevArmor: number;
  /** The instance bought (to verify it is still held when selling). */
  bought: WeaponInstance | null;
}

export function isArmor(id: ShopItemId): id is 'light' | 'heavy' { return id === 'light' || id === 'heavy'; }

/** True for a buyable sidearm (it replaces the secondary weapon, not the primary). */
export function isSidearm(id: ShopItemId): boolean { return !isArmor(id) && WEAPONS[id].slot === 'secondary'; }

/** Price of a shop item. */
export function priceOf(id: ShopItemId): number {
  return isArmor(id) ? ARMOR[id].price : WEAPONS[id].price;
}

export class Economy {
  /** Combatant id → banked credits. */
  private credits = new Map<number, number>();
  /** Consecutive round losses per squad. */
  readonly lossStreak: [number, number] = [0, 0];
  /** Income earned last round per combatant (for the round-end banner). */
  readonly lastIncome = new Map<number, number>();
  /** True during the buy phase. */
  open = false;
  private purchases = new Map<number, Purchase[]>();

  /** Gives everyone the half's starting credits. */
  resetHalf(ids: Iterable<number>): void {
    for (const id of ids) this.credits.set(id, ECONOMY.startCredits);
    this.lossStreak[0] = 0; this.lossStreak[1] = 0;
    this.lastIncome.clear();
  }

  get(id: number): number { return this.credits.get(id) ?? 0; }

  /** Adds (or with a negative amount removes) credits, clamped to [0, maxCredits]. */
  add(id: number, amount: number): void {
    this.credits.set(id, Math.max(0, Math.min(ECONOMY.maxCredits, this.get(id) + amount)));
  }

  private income(id: number, amount: number): void {
    this.add(id, amount);
    this.lastIncome.set(id, (this.lastIncome.get(id) ?? 0) + amount);
  }

  /** Starts a new buy phase: clears refund records and last round's income. */
  beginRound(): void {
    this.purchases.clear();
    this.lastIncome.clear();
    this.open = true;
  }

  /** Kill reward (no reward for team kills or suicides). */
  onKill(killer: Combatant | undefined, victim: Combatant | undefined): void {
    if (!killer || !victim || killer === victim || killer.squad === victim.squad) return;
    this.income(killer.id, ECONOMY.killReward);
  }

  /**
   * Round income. `members` lists everyone with their squad; `attackerSquad`
   * is the squad that attacked this round.
   */
  onRoundEnd(winnerSquad: 0 | 1, attackerSquad: 0 | 1, planted: boolean, members: readonly Combatant[]): void {
    const loser: 0 | 1 = winnerSquad === 0 ? 1 : 0;
    this.lossStreak[winnerSquad] = 0;
    this.lossStreak[loser]++;
    const lr = ECONOMY.lossRewards;
    const lossPay = lr[Math.min(lr.length, this.lossStreak[loser]) - 1];
    for (const c of members) {
      this.income(c.id, c.squad === winnerSquad ? ECONOMY.winReward : lossPay);
      if (planted && c.squad === attackerSquad) this.income(c.id, ECONOMY.plantReward);
    }
  }

  /** True if `c` already has this item (same primary, or at least this much armour). */
  owns(c: Combatant, id: ShopItemId): boolean {
    if (isArmor(id)) return c.health.armor >= ARMOR[id].value;
    return (isSidearm(id) ? c.loadout.secondary : c.loadout.primary)?.def.id === id;
  }

  /** Can `c` buy `id` right now? */
  check(c: Combatant, id: ShopItemId): BuyResult {
    if (!this.open) return 'closed';
    if (!c.alive) return 'dead';
    if (this.owns(c, id)) return 'owned';
    if (this.get(c.id) < priceOf(id)) return 'credits';
    return 'ok';
  }

  /** Buys `id` for `c`: deducts credits and applies it to the loadout / armour. */
  buy(c: Combatant, id: ShopItemId): BuyResult {
    const r = this.check(c, id);
    if (r !== 'ok') return r;
    const price = priceOf(id);
    const rec: Purchase = { item: id, price, prevPrimary: c.loadout.primary, prevSecondary: c.loadout.secondary, prevArmor: c.health.armor, bought: null };
    if (isArmor(id)) {
      c.health.armor = ARMOR[id].value;
    } else if (isSidearm(id)) {
      const w = new WeaponInstance(WEAPONS[id]);
      c.loadout.secondary = w;
      c.activeSlot = 'secondary';
      w.equip();
      rec.bought = w;
    } else {
      const w = new WeaponInstance(WEAPONS[id]);
      c.loadout.primary = w;
      c.activeSlot = 'primary';
      w.equip();
      rec.bought = w;
    }
    this.add(c.id, -price);
    let list = this.purchases.get(c.id);
    if (!list) { list = []; this.purchases.set(c.id, list); }
    list.push(rec);
    return 'ok';
  }

  /** True if `id` was bought by `c` this round and can still be refunded. */
  canSell(c: Combatant, id: ShopItemId): boolean {
    if (!this.open) return false;
    const list = this.purchases.get(c.id);
    if (!list) return false;
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i];
      if (p.item !== id) continue;
      if (isArmor(id)) return c.health.armor === ARMOR[id].value;
      return (isSidearm(id) ? c.loadout.secondary : c.loadout.primary) === p.bought;
    }
    return false;
  }

  /** Sells back the most recent purchase of `id` this round (full refund). */
  sell(c: Combatant, id: ShopItemId): boolean {
    if (!this.canSell(c, id)) return false;
    const list = this.purchases.get(c.id)!;
    let idx = -1;
    for (let i = list.length - 1; i >= 0; i--) if (list[i].item === id) { idx = i; break; }
    const p = list[idx];
    if (isArmor(id)) c.health.armor = p.prevArmor;
    else if (isSidearm(id)) {
      c.loadout.secondary = p.prevSecondary;
      if (!c.loadout.secondary && c.activeSlot === 'secondary') c.activeSlot = c.loadout.primary ? 'primary' : 'melee';
      c.weapon?.equip();
    } else {
      c.loadout.primary = p.prevPrimary;
      if (!c.loadout.primary && c.activeSlot === 'primary') c.activeSlot = 'secondary';
      c.weapon?.equip();
    }
    this.add(c.id, p.price);
    list.splice(idx, 1);
    return true;
  }
}
