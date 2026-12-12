/**
 * Weapon definitions — every combat number lives here (data-driven).
 * Angles are radians, distances metres, times seconds.
 *
 * Identity of each weapon (so they do not behave the same):
 *  - Rifle:   automatic, accurate first shots, climbing recoil — the all-rounder.
 *  - SMG:     very fast fire, low damage with range falloff, forgiving while moving.
 *  - Sniper:  bolt action, one-shot body at close/mid, useless when moving unscoped.
 *  - Shotgun: 12-pellet spread, devastating close, falls off hard.
 *  - Pistol:  semi-auto, cheap, decent headshots.
 *  - Knife:   melee, short range, backstab bonus, fastest movement.
 *  - Spike:   carried objective (no firing), handled by the spike system in Stage 2.
 *  - Burst:   3-round burst rifle; cheaper than the rifle, tight bursts, lower sustained DPS.
 *  - DMR:     semi-auto marksman rifle; 2-tap body / 1-tap head (unarmoured), punishing on the move.
 *  - Revolver: buyable 6-shot sidearm; one-tap headshots, slow to fire and to reload.
 */
export type WeaponSlot = 'primary' | 'secondary' | 'melee' | 'spike';
export type WeaponCategory = 'rifle' | 'smg' | 'sniper' | 'shotgun' | 'pistol' | 'knife' | 'spike';
/** Which procedural model draws a weapon: its category's, or a model of its own. */
export type WeaponModelKind = WeaponCategory | 'burst' | 'marksman' | 'revolver' | 'lmg' | 'autoshotgun' | 'machinepistol';

export interface SpreadDef {
  /** Base cone half-angle when standing still. */
  base: number;
  /** Extra spread added at full run speed (scaled by speed fraction). */
  move: number;
  /** Extra spread while airborne. */
  air: number;
  /** Multiplier while crouched. */
  crouchMult: number;
  /** Multiplier while aiming down sights. */
  adsMult: number;
  /** Spread added per shot (bloom), decays with `recovery`. */
  perShot: number;
  /** Maximum bloom. */
  maxBloom: number;
  /** Bloom recovery per second. */
  recovery: number;
}

export interface RecoilDef {
  /** Camera pitch kick per shot. */
  vertical: number;
  /** Max random yaw kick per shot. */
  horizontal: number;
  /** After this many consecutive shots the climb flattens and yaw sways. */
  climbShots: number;
  /** Rate (1/s) at which the view returns after firing stops. */
  recovery: number;
}

/**
 * Wallbangs: how many metres of a single block a bullet can punch through, per
 * weapon class (thin cover, and wall corners shot at an angle, where the path
 * through the block is short). Damage after the wall falls with the depth
 * crossed: × (1 − lossAtMax · depth / maxDepth). One wall per shot.
 */
export const WALLBANG = {
  depth: { rifle: 0.5, sniper: 0.9, smg: 0.25, pistol: 0.22, shotgun: 0, knife: 0, spike: 0 } as Record<string, number>,
  lossAtMax: 0.7,
} as const;

export interface WeaponDef {
  id: string;
  name: string;
  slot: WeaponSlot;
  category: WeaponCategory;
  price: number;
  automatic: boolean;
  /** Body-shot damage at close range. */
  damage: number;
  headMult: number;
  legMult: number;
  /** Shots per second. */
  fireRate: number;
  magSize: number;
  reserveAmmo: number;
  reloadTime: number;
  /** Max distance a shot travels. */
  range: number;
  /** Linear damage falloff between start and end down to minMult. */
  falloff: { start: number; end: number; minMult: number };
  pellets: number;
  spread: SpreadDef;
  recoil: RecoilDef;
  /** Movement speed multiplier while holding this weapon. */
  moveSpeedMult: number;
  ads: { fovScale: number; moveSpeedMult: number; time: number; scoped: boolean };
  equipTime: number;
  /** Armor penetration: fraction of damage that ignores armor. */
  armorPen: number;
  /** Melee-only: backstab damage. */
  backstabDamage?: number;
  /** Model to draw (defaults to the category's model). */
  model?: WeaponModelKind;
  /**
   * Burst fire: one trigger pull fires `count` shots `1 / fireRate` apart
   * (so the net cadence check still holds), then waits `delay` seconds.
   */
  burst?: { count: number; delay: number };
}

/** The model a weapon is drawn with. */
export function modelOf(def: Pick<WeaponDef, 'category' | 'model'>): WeaponModelKind { return def.model ?? def.category; }

const NO_SPREAD: SpreadDef = { base: 0, move: 0, air: 0, crouchMult: 1, adsMult: 1, perShot: 0, maxBloom: 0, recovery: 1 };
const NO_RECOIL: RecoilDef = { vertical: 0, horizontal: 0, climbShots: 1, recovery: 10 };

export const WEAPONS: Record<string, WeaponDef> = {
  rifle: {
    id: 'rifle', name: 'Bulwark AR', slot: 'primary', category: 'rifle', price: 2900, automatic: true,
    damage: 39, headMult: 4.0, legMult: 0.85, fireRate: 9.75, magSize: 25, reserveAmmo: 75, reloadTime: 2.4,
    range: 200, falloff: { start: 50, end: 120, minMult: 0.9 }, pellets: 1,
    spread: { base: 0.0015, move: 0.06, air: 0.15, crouchMult: 0.8, adsMult: 0.6, perShot: 0.006, maxBloom: 0.05, recovery: 0.16 },
    recoil: { vertical: 0.012, horizontal: 0.006, climbShots: 8, recovery: 7 },
    moveSpeedMult: 0.94, ads: { fovScale: 0.8, moveSpeedMult: 0.76, time: 0.18, scoped: false },
    equipTime: 0.9, armorPen: 0.25,
  },
  smg: {
    id: 'smg', name: 'Hornet SMG', slot: 'primary', category: 'smg', price: 1600, automatic: true,
    damage: 26, headMult: 2.5, legMult: 0.85, fireRate: 13.3, magSize: 30, reserveAmmo: 90, reloadTime: 2.0,
    range: 120, falloff: { start: 15, end: 40, minMult: 0.65 }, pellets: 1,
    spread: { base: 0.012, move: 0.02, air: 0.08, crouchMult: 0.85, adsMult: 0.55, perShot: 0.004, maxBloom: 0.04, recovery: 0.2 },
    recoil: { vertical: 0.006, horizontal: 0.005, climbShots: 6, recovery: 9 },
    moveSpeedMult: 1.0, ads: { fovScale: 0.87, moveSpeedMult: 0.85, time: 0.12, scoped: false },
    equipTime: 0.6, armorPen: 0.1,
  },
  sniper: {
    id: 'sniper', name: 'Longbow', slot: 'primary', category: 'sniper', price: 4500, automatic: false,
    damage: 150, headMult: 1.7, legMult: 0.8, fireRate: 0.65, magSize: 5, reserveAmmo: 15, reloadTime: 3.4,
    range: 400, falloff: { start: 400, end: 401, minMult: 1 }, pellets: 1,
    spread: { base: 0.08, move: 0.12, air: 0.25, crouchMult: 0.9, adsMult: 0.0, perShot: 0, maxBloom: 0, recovery: 1 },
    recoil: { vertical: 0.06, horizontal: 0.004, climbShots: 1, recovery: 4 },
    moveSpeedMult: 0.86, ads: { fovScale: 0.28, moveSpeedMult: 0.5, time: 0.25, scoped: true },
    equipTime: 1.2, armorPen: 0.6,
  },
  shotgun: {
    id: 'shotgun', name: 'Breaker', slot: 'primary', category: 'shotgun', price: 1850, automatic: false,
    damage: 14, headMult: 2.0, legMult: 0.8, fireRate: 1.1, magSize: 7, reserveAmmo: 21, reloadTime: 2.6,
    range: 50, falloff: { start: 7, end: 18, minMult: 0.25 }, pellets: 12,
    spread: { base: 0.055, move: 0.01, air: 0.02, crouchMult: 1, adsMult: 0.85, perShot: 0, maxBloom: 0, recovery: 1 },
    recoil: { vertical: 0.04, horizontal: 0.01, climbShots: 1, recovery: 6 },
    moveSpeedMult: 0.95, ads: { fovScale: 0.9, moveSpeedMult: 0.8, time: 0.15, scoped: false },
    equipTime: 0.8, armorPen: 0.0,
  },
  pistol: {
    id: 'pistol', name: 'Sidearm', slot: 'secondary', category: 'pistol', price: 0, automatic: false,
    damage: 26, headMult: 3.0, legMult: 0.85, fireRate: 6.0, magSize: 12, reserveAmmo: 36, reloadTime: 1.6,
    range: 120, falloff: { start: 25, end: 50, minMult: 0.8 }, pellets: 1,
    spread: { base: 0.004, move: 0.035, air: 0.12, crouchMult: 0.85, adsMult: 0.7, perShot: 0.012, maxBloom: 0.04, recovery: 0.12 },
    recoil: { vertical: 0.016, horizontal: 0.004, climbShots: 1, recovery: 8 },
    moveSpeedMult: 1.0, ads: { fovScale: 0.88, moveSpeedMult: 0.85, time: 0.12, scoped: false },
    equipTime: 0.5, armorPen: 0.0,
  },
  knife: {
    id: 'knife', name: 'Edge', slot: 'melee', category: 'knife', price: 0, automatic: true,
    damage: 50, headMult: 1, legMult: 1, fireRate: 2.2, magSize: Infinity, reserveAmmo: Infinity, reloadTime: 0,
    range: 2.2, falloff: { start: 999, end: 1000, minMult: 1 }, pellets: 1,
    spread: NO_SPREAD, recoil: NO_RECOIL,
    moveSpeedMult: 1.08, ads: { fovScale: 1, moveSpeedMult: 1, time: 0.1, scoped: false },
    equipTime: 0.35, armorPen: 1.0, backstabDamage: 150,
  },
  burst: {
    id: 'burst', name: 'Tempest BR', slot: 'primary', category: 'rifle', model: 'burst', price: 2100, automatic: false,
    damage: 33, headMult: 4.0, legMult: 0.85, fireRate: 14, magSize: 24, reserveAmmo: 72, reloadTime: 2.3,
    range: 200, falloff: { start: 40, end: 110, minMult: 0.85 }, pellets: 1,
    burst: { count: 3, delay: 0.32 },
    spread: { base: 0.001, move: 0.05, air: 0.15, crouchMult: 0.8, adsMult: 0.5, perShot: 0.003, maxBloom: 0.03, recovery: 0.2 },
    recoil: { vertical: 0.008, horizontal: 0.003, climbShots: 3, recovery: 8 },
    moveSpeedMult: 0.95, ads: { fovScale: 0.8, moveSpeedMult: 0.76, time: 0.16, scoped: false },
    equipTime: 0.85, armorPen: 0.2,
  },
  marksman: {
    id: 'marksman', name: 'Warden DMR', slot: 'primary', category: 'rifle', model: 'marksman', price: 2500, automatic: false,
    damage: 58, headMult: 2.7, legMult: 0.85, fireRate: 3.2, magSize: 10, reserveAmmo: 30, reloadTime: 2.5,
    range: 250, falloff: { start: 80, end: 200, minMult: 0.85 }, pellets: 1,
    spread: { base: 0.0008, move: 0.09, air: 0.2, crouchMult: 0.75, adsMult: 0.3, perShot: 0.012, maxBloom: 0.04, recovery: 0.25 },
    recoil: { vertical: 0.028, horizontal: 0.004, climbShots: 1, recovery: 6 },
    moveSpeedMult: 0.92, ads: { fovScale: 0.55, moveSpeedMult: 0.6, time: 0.22, scoped: false },
    equipTime: 1.0, armorPen: 0.45,
  },
  revolver: {
    id: 'revolver', name: 'Magnum', slot: 'secondary', category: 'pistol', model: 'revolver', price: 800, automatic: false,
    damage: 52, headMult: 3.0, legMult: 0.85, fireRate: 2.0, magSize: 6, reserveAmmo: 24, reloadTime: 2.2,
    range: 150, falloff: { start: 30, end: 60, minMult: 0.8 }, pellets: 1,
    spread: { base: 0.003, move: 0.045, air: 0.14, crouchMult: 0.85, adsMult: 0.6, perShot: 0.025, maxBloom: 0.05, recovery: 0.1 },
    recoil: { vertical: 0.035, horizontal: 0.008, climbShots: 1, recovery: 6 },
    moveSpeedMult: 1.0, ads: { fovScale: 0.85, moveSpeedMult: 0.82, time: 0.14, scoped: false },
    equipTime: 0.65, armorPen: 0.3,
  },
  lmg: {
    id: 'lmg', name: 'Atlas LMG', slot: 'primary', category: 'rifle', model: 'lmg', price: 3200, automatic: true,
    damage: 34, headMult: 3.4, legMult: 0.85, fireRate: 11, magSize: 75, reserveAmmo: 150, reloadTime: 4.2,
    range: 200, falloff: { start: 30, end: 90, minMult: 0.8 }, pellets: 1,
    spread: { base: 0.004, move: 0.07, air: 0.2, crouchMult: 0.6, adsMult: 0.55, perShot: 0.0025, maxBloom: 0.05, recovery: 0.35 },
    recoil: { vertical: 0.011, horizontal: 0.006, climbShots: 10, recovery: 5 },
    moveSpeedMult: 0.86, ads: { fovScale: 0.82, moveSpeedMult: 0.6, time: 0.25, scoped: false },
    equipTime: 1.25, armorPen: 0.35,
  },
  autoshotgun: {
    id: 'autoshotgun', name: 'Thresher', slot: 'primary', category: 'shotgun', model: 'autoshotgun', price: 1700, automatic: true,
    damage: 12, headMult: 2.0, legMult: 0.85, fireRate: 3.3, magSize: 7, reserveAmmo: 21, reloadTime: 2.6,
    range: 40, falloff: { start: 7, end: 16, minMult: 0.35 }, pellets: 10,
    spread: { base: 0.05, move: 0.02, air: 0.06, crouchMult: 1, adsMult: 0.9, perShot: 0.004, maxBloom: 0.02, recovery: 0.3 },
    recoil: { vertical: 0.03, horizontal: 0.01, climbShots: 1, recovery: 6 },
    moveSpeedMult: 0.96, ads: { fovScale: 0.95, moveSpeedMult: 0.85, time: 0.15, scoped: false },
    equipTime: 1.0, armorPen: 0.1,
  },
  machinepistol: {
    id: 'machinepistol', name: 'Wasp MP', slot: 'secondary', category: 'pistol', model: 'machinepistol', price: 550, automatic: true,
    damage: 20, headMult: 3.0, legMult: 0.85, fireRate: 13, magSize: 18, reserveAmmo: 54, reloadTime: 1.9,
    range: 120, falloff: { start: 12, end: 30, minMult: 0.65 }, pellets: 1,
    spread: { base: 0.012, move: 0.03, air: 0.12, crouchMult: 0.85, adsMult: 0.7, perShot: 0.004, maxBloom: 0.05, recovery: 0.25 },
    recoil: { vertical: 0.009, horizontal: 0.007, climbShots: 6, recovery: 9 },
    moveSpeedMult: 1.04, ads: { fovScale: 0.9, moveSpeedMult: 0.85, time: 0.12, scoped: false },
    equipTime: 0.55, armorPen: 0.15,
  },
  spike: {
    id: 'spike', name: 'Spike', slot: 'spike', category: 'spike', price: 0, automatic: false,
    damage: 0, headMult: 1, legMult: 1, fireRate: 1, magSize: Infinity, reserveAmmo: Infinity, reloadTime: 0,
    range: 0, falloff: { start: 999, end: 1000, minMult: 1 }, pellets: 0,
    spread: NO_SPREAD, recoil: NO_RECOIL,
    moveSpeedMult: 1.0, ads: { fovScale: 1, moveSpeedMult: 1, time: 0.1, scoped: false },
    equipTime: 0.5, armorPen: 0,
  },
};

/** Armor tiers available in the buy menu (Stage 3). */
export const ARMOR = {
  light: { id: 'light', name: 'Light Armor', price: 400, value: 25 },
  heavy: { id: 'heavy', name: 'Heavy Armor', price: 1000, value: 50 },
} as const;

/** Fraction of incoming (non-penetrating) damage absorbed by armor. */
export const ARMOR_ABSORB = 0.66;
