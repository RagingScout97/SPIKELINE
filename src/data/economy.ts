/**
 * Economy tuning (Stage 3). Credits are earned per round and spent in the buy
 * phase. Values follow the usual tactical-shooter shape: winning pays more than
 * losing, consecutive losses pay progressively more (so a losing team can still
 * rebuild), and kills / the spike plant add a little on top.
 */
export const ECONOMY = {
  /** Credits everyone has at the start of each half (pistol round). */
  startCredits: 800,
  /** Hard cap on banked credits. */
  maxCredits: 9000,
  /** Per enemy kill. */
  killReward: 200,
  /** Every member of the squad that wins the round. */
  winReward: 3000,
  /** Losing squad, indexed by consecutive losses − 1 (clamped to the last entry). */
  lossRewards: [1900, 2400, 2900],
  /** Every attacker when the spike was planted this round (even if they lose). */
  plantReward: 300,
} as const;

/** Items for sale in the buy menu, in display order. Weapon prices live in data/weapons.ts. */
export type ShopItemId = 'revolver' | 'machinepistol' | 'smg' | 'shotgun' | 'autoshotgun' | 'burst' | 'rifle' | 'lmg' | 'marksman' | 'sniper' | 'light' | 'heavy';

export interface ShopCategory {
  title: string;
  items: ShopItemId[];
}

export const SHOP: ShopCategory[] = [
  { title: 'Sidearms', items: ['machinepistol', 'revolver'] },
  { title: 'SMGs', items: ['smg'] },
  { title: 'Shotguns', items: ['shotgun', 'autoshotgun'] },
  { title: 'Rifles', items: ['burst', 'rifle'] },
  { title: 'Heavy', items: ['lmg'] },
  { title: 'Snipers', items: ['marksman', 'sniper'] },
  { title: 'Armor', items: ['light', 'heavy'] },
];

/**
 * Bot purchasing thresholds. A bot full-buys when it can afford a rifle and
 * heavy armour; otherwise the squad decides together whether to force-buy
 * (SMG/shotgun + light armour) or save ("eco").
 */
export const BOT_BUY = {
  /** Rifle + heavy armour. */
  fullBuy: 3900,
  /** Sniper + heavy armour, only for the squad's designated sniper. */
  sniperBuy: 5500,
  /** Minimum squad-average credits to force-buy instead of saving. */
  forceTeamAvg: 2000,
  /** Own credits needed to force-buy (SMG/shotgun + light). */
  forceMin: 2000,
  /** Chance a bot buys light armour in a pistol round (rest keep 800 for later). */
  pistolRoundArmorChance: 0.6,
  /** Chance a force-buy takes the shotgun instead of the SMG. */
  shotgunChance: 0.35,
  /** Credits a bot keeps spare before upgrading a kept loadout to heavy armour. */
  heavyTopUpMargin: 600,
  /** Chance a pistol-round bot buys the Magnum instead of light armour. */
  pistolRoundRevolverChance: 0.3,
  /** Pistol round: chance a bot that skipped the Magnum takes the Wasp machine pistol. */
  pistolRoundMachinePistolChance: 0.3,
  /** Full buy: chance of the Atlas LMG instead of a rifle (when LMG + heavy armour is affordable). */
  lmgChance: 0.12,
  /** Force buy: chance a shotgun pick is the Thresher auto-shotgun. */
  autoShotgunChance: 0.5,
  /** Chance a full buy takes the Warden DMR instead of the Bulwark AR. */
  marksmanChance: 0.2,
  /** Chance a force-buy takes the Tempest BR (when affordable) instead of an SMG / shotgun. */
  burstForceChance: 0.5,
} as const;
