/**
 * Bot purchasing (Stage 3). Decides what a bot buys in the buy phase from its
 * own credits and its squad's average, so a squad saves, force-buys or
 * full-buys together instead of every bot spending independently.
 *
 *  - Pistol round (first round of each half): light armour or nothing.
 *  - Own credits ≥ fullBuy: rifle + heavy (designated sniper: sniper + heavy
 *    when ≥ sniperBuy).
 *  - Can afford a rifle but not heavy: rifle (+ light if affordable).
 *  - Squad average ≥ forceTeamAvg (or the round is decisive) and own ≥ forceMin:
 *    SMG or shotgun + light armour.
 *  - Otherwise: eco (save everything).
 *
 * Returns the shop items in purchase order; the caller runs them through
 * Economy.buy, which re-checks prices.
 */
import { BOT_BUY, type ShopItemId } from '../data/economy';
import { priceOf } from '../gameplay/Economy';
import type { Rng } from '../utils/rng';
import { ARMOR } from '../data/weapons';

export interface BotBuyContext {
  credits: number;
  squadAvgCredits: number;
  pistolRound: boolean;
  /** Losing this round ends the half/match: always spend. */
  decisive: boolean;
  /** This bot is its squad's sniper. */
  sniper: boolean;
  /** Primary weapon already held (kept from last round), if any. */
  heldPrimary: string | null;
  armor: number;
}

export function planBotBuys(ctx: BotBuyContext, rng: Rng): ShopItemId[] {
  const out: ShopItemId[] = [];
  let money = ctx.credits;
  const take = (id: ShopItemId): boolean => {
    if (money < priceOf(id)) return false;
    out.push(id); money -= priceOf(id); return true;
  };
  const armor = (id: 'light' | 'heavy'): void => {
    if (ctx.armor < ARMOR[id].value) take(id);
  };

  if (ctx.pistolRound) {
    if (rng() < BOT_BUY.pistolRoundRevolverChance) take('revolver');
    else if (rng() < BOT_BUY.pistolRoundMachinePistolChance) take('machinepistol');
    else if (rng() < BOT_BUY.pistolRoundArmorChance) armor('light');
    return out;
  }

  const heldGood = ctx.heldPrimary === 'rifle' || ctx.heldPrimary === 'sniper' || ctx.heldPrimary === 'burst' || ctx.heldPrimary === 'marksman' || ctx.heldPrimary === 'lmg';
  if (heldGood) {
    // Kept a strong gun from last round: just top up armour.
    if (money >= priceOf('heavy') + BOT_BUY.heavyTopUpMargin) armor('heavy'); else armor('light');
    return out;
  }

  if (ctx.sniper && money >= BOT_BUY.sniperBuy) { take('sniper'); armor('heavy'); return out; }
  const rifle = (): ShopItemId => (rng() < BOT_BUY.marksmanChance ? 'marksman' : 'rifle');
  if (money >= priceOf('lmg') + priceOf('heavy') && rng() < BOT_BUY.lmgChance) { take('lmg'); armor('heavy'); return out; }
  if (money >= BOT_BUY.fullBuy) { take(rifle()); armor('heavy'); return out; }
  if (money >= priceOf('rifle')) { take('rifle'); armor('light'); return out; }

  const force = ctx.decisive || ctx.squadAvgCredits >= BOT_BUY.forceTeamAvg;
  if (force && money >= BOT_BUY.forceMin) {
    if (!ctx.heldPrimary) {
      const burst = money >= priceOf('burst') + priceOf('light') && rng() < BOT_BUY.burstForceChance;
      const shotgun = (): ShopItemId => (rng() < BOT_BUY.autoShotgunChance && money >= priceOf('autoshotgun') + priceOf('light') ? 'autoshotgun' : 'shotgun');
      take(burst ? 'burst' : rng() < BOT_BUY.shotgunChance ? shotgun() : 'smg');
    }
    armor('light');
  }
  return out;
}
