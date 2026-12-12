import { describe, expect, it } from 'vitest';
import { Economy, priceOf } from '../../../src/gameplay/Economy';
import { ECONOMY, BOT_BUY } from '../../../src/data/economy';
import { ARMOR, WEAPONS } from '../../../src/data/weapons';
import { Combatant } from '../../../src/entities/Combatant';
import { WeaponInstance } from '../../../src/weapons/WeaponLogic';
import { planBotBuys, type BotBuyContext } from '../../../src/ai/BotBuyer';
import { makeRng } from '../../../src/utils/rng';

function squads(): Combatant[] {
  const out: Combatant[] = [];
  for (let i = 0; i < 10; i++) {
    const c = new Combatant(i + 1, `p${i}`, i < 5 ? 'attackers' : 'defenders', i === 0, 100);
    c.squad = i < 5 ? 0 : 1;
    c.loadout.secondary = new WeaponInstance(WEAPONS.pistol);
    c.activeSlot = 'secondary';
    out.push(c);
  }
  return out;
}

function fresh(): { eco: Economy; cs: Combatant[] } {
  const eco = new Economy(), cs = squads();
  eco.resetHalf(cs.map(c => c.id));
  eco.beginRound();
  return { eco, cs };
}

describe('economy: income', () => {
  it('everyone starts the half with the starting credits', () => {
    const { eco, cs } = fresh();
    for (const c of cs) expect(eco.get(c.id)).toBe(ECONOMY.startCredits);
  });

  it('pays the kill reward for enemy kills only', () => {
    const { eco, cs } = fresh();
    eco.onKill(cs[0], cs[5]);
    eco.onKill(cs[1], cs[2]); // team kill
    eco.onKill(cs[3], cs[3]); // suicide
    expect(eco.get(cs[0].id)).toBe(ECONOMY.startCredits + ECONOMY.killReward);
    expect(eco.get(cs[1].id)).toBe(ECONOMY.startCredits);
    expect(eco.get(cs[3].id)).toBe(ECONOMY.startCredits);
  });

  it('winners get the win reward; losers get a growing loss streak bonus', () => {
    const { eco, cs } = fresh();
    eco.onRoundEnd(0, 0, false, cs);
    expect(eco.get(cs[0].id)).toBe(ECONOMY.startCredits + ECONOMY.winReward);
    expect(eco.get(cs[5].id)).toBe(ECONOMY.startCredits + ECONOMY.lossRewards[0]);
    eco.onRoundEnd(0, 0, false, cs);
    expect(eco.get(cs[5].id)).toBe(ECONOMY.startCredits + ECONOMY.lossRewards[0] + ECONOMY.lossRewards[1]);
    // Streak caps at the last table entry.
    for (let i = 0; i < 3; i++) eco.onRoundEnd(0, 0, false, cs);
    expect(eco.lossStreak[1]).toBe(5);
    // A win resets the streak.
    eco.onRoundEnd(1, 0, false, cs);
    expect(eco.lossStreak[1]).toBe(0);
    expect(eco.lossStreak[0]).toBe(1);
  });

  it('a planted spike pays every attacker even when they lose', () => {
    const { eco, cs } = fresh();
    eco.onRoundEnd(1, 0, true, cs);
    expect(eco.get(cs[0].id)).toBe(ECONOMY.startCredits + ECONOMY.lossRewards[0] + ECONOMY.plantReward);
    expect(eco.get(cs[5].id)).toBe(ECONOMY.startCredits + ECONOMY.winReward);
    expect(eco.lastIncome.get(cs[0].id)).toBe(ECONOMY.lossRewards[0] + ECONOMY.plantReward);
  });

  it('credits never exceed the cap', () => {
    const { eco, cs } = fresh();
    for (let i = 0; i < 6; i++) eco.onRoundEnd(0, 0, false, cs);
    expect(eco.get(cs[0].id)).toBe(ECONOMY.maxCredits);
  });

  it('a new half resets credits and streaks', () => {
    const { eco, cs } = fresh();
    eco.onRoundEnd(0, 0, false, cs);
    eco.resetHalf(cs.map(c => c.id));
    expect(eco.get(cs[0].id)).toBe(ECONOMY.startCredits);
    expect(eco.lossStreak).toEqual([0, 0]);
  });
});

describe('economy: buying', () => {
  it('buying a weapon deducts the price and equips it as primary', () => {
    const { eco, cs } = fresh();
    eco.add(cs[0].id, 5000);
    expect(eco.buy(cs[0], 'rifle')).toBe('ok');
    expect(cs[0].loadout.primary?.def.id).toBe('rifle');
    expect(cs[0].activeSlot).toBe('primary');
    expect(eco.get(cs[0].id)).toBe(ECONOMY.startCredits + 5000 - WEAPONS.rifle.price);
  });

  it('refuses purchases without credits, outside the buy phase, or already owned', () => {
    const { eco, cs } = fresh();
    expect(eco.buy(cs[0], 'rifle')).toBe('credits');
    expect(eco.buy(cs[0], 'light')).toBe('ok');
    expect(cs[0].health.armor).toBe(ARMOR.light.value);
    expect(eco.buy(cs[0], 'light')).toBe('owned');
    eco.open = false;
    eco.add(cs[1].id, 9000);
    expect(eco.buy(cs[1], 'smg')).toBe('closed');
  });

  it('selling refunds in full and restores what the purchase replaced', () => {
    const { eco, cs } = fresh();
    const c = cs[0];
    eco.add(c.id, 9000 - ECONOMY.startCredits);
    eco.buy(c, 'smg');
    const smg = c.loadout.primary;
    eco.buy(c, 'rifle');
    expect(eco.sell(c, 'rifle')).toBe(true);
    expect(c.loadout.primary).toBe(smg);
    expect(eco.sell(c, 'smg')).toBe(true);
    expect(c.loadout.primary).toBeNull();
    expect(c.activeSlot).toBe('secondary');
    eco.buy(c, 'heavy');
    expect(eco.sell(c, 'heavy')).toBe(true);
    expect(c.health.armor).toBe(0);
    expect(eco.get(c.id)).toBe(9000);
  });

  it('items kept from an earlier round cannot be sold', () => {
    const { eco, cs } = fresh();
    eco.add(cs[0].id, 3000);
    eco.buy(cs[0], 'smg');
    eco.beginRound();
    expect(eco.canSell(cs[0], 'smg')).toBe(false);
    expect(eco.sell(cs[0], 'smg')).toBe(false);
  });
});

describe('bot buying', () => {
  const base: BotBuyContext = { credits: 800, squadAvgCredits: 800, pistolRound: false, decisive: false, sniper: false, heldPrimary: null, armor: 0 };
  const rng = () => makeRng(7);

  it('pistol round: light armour, the Magnum or the Wasp, never two', () => {
    for (let seed = 1; seed < 20; seed++) {
      const items = planBotBuys({ ...base, pistolRound: true }, makeRng(seed));
      expect(items.length <= 1 && items.every(i => i === 'light' || i === 'revolver' || i === 'machinepistol')).toBe(true);
    }
  });

  it('full buy: rifle + heavy armour when affordable', () => {
    expect([['rifle', 'heavy'], ['marksman', 'heavy'], ['lmg', 'heavy']]).toContainEqual(planBotBuys({ ...base, credits: BOT_BUY.fullBuy, squadAvgCredits: 4000 }, rng()));
  });

  it('designated sniper buys the sniper when rich', () => {
    expect(planBotBuys({ ...base, credits: BOT_BUY.sniperBuy, sniper: true }, rng())).toEqual(['sniper', 'heavy']);
  });

  it('poor squad saves (eco); a decisive round forces a buy', () => {
    const ctx = { ...base, credits: 2300, squadAvgCredits: 1500 };
    expect(planBotBuys(ctx, rng())).toEqual([]);
    const forced = planBotBuys({ ...ctx, decisive: true }, rng());
    expect(forced).toContain('light');
    expect(forced.some(i => i === 'smg' || i === 'shotgun' || i === 'autoshotgun')).toBe(true);
  });

  it('never plans to spend more than it has', () => {
    for (let credits = 0; credits <= 9000; credits += 350) {
      const items = planBotBuys({ ...base, credits, squadAvgCredits: credits }, makeRng(credits));
      expect(items.reduce((s, i) => s + priceOf(i), 0)).toBeLessThanOrEqual(credits);
    }
  });

  it('keeps a held rifle and only tops up armour', () => {
    expect(planBotBuys({ ...base, credits: 4000, heldPrimary: 'rifle' }, rng())).toEqual(['heavy']);
  });

  it('bots buy the new guns: revolver on pistol rounds, burst rifle when short of a rifle, DMR on some full buys', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 40; seed++) {
      for (const id of planBotBuys({ ...base, pistolRound: true }, makeRng(seed))) seen.add(id);
      for (const id of planBotBuys({ ...base, credits: 2600, squadAvgCredits: 2600 }, makeRng(seed))) seen.add(id);
      for (const id of planBotBuys({ ...base, credits: BOT_BUY.fullBuy, squadAvgCredits: 4000 }, makeRng(seed))) seen.add(id);
    }
    for (const id of ['revolver', 'burst', 'marksman', 'rifle']) expect(seen).toContain(id);
  });

  it('bots buy the Wasp, Thresher and Atlas LMG too', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 60; seed++) {
      for (const id of planBotBuys({ ...base, pistolRound: true }, makeRng(seed))) seen.add(id);
      for (const id of planBotBuys({ ...base, credits: 2600, squadAvgCredits: 2600 }, makeRng(seed))) seen.add(id);
      for (const id of planBotBuys({ ...base, credits: 5000, squadAvgCredits: 5000 }, makeRng(seed))) seen.add(id);
    }
    for (const id of ['machinepistol', 'autoshotgun', 'lmg']) expect(seen).toContain(id);
  });

  it('a bot keeping a burst rifle or DMR does not buy another primary', () => {
    for (const held of ['burst', 'marksman', 'lmg']) {
      const items = planBotBuys({ ...base, credits: 5000, heldPrimary: held }, rng());
      expect(items.some(i => ['rifle', 'burst', 'marksman', 'smg', 'shotgun', 'sniper', 'lmg', 'autoshotgun'].includes(i))).toBe(false);
    }
  });
});
