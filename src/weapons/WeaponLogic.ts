/**
 * Pure weapon state machine: fire timing, ammo, reload, bloom, recoil and
 * spread. Shared by the human player and bots. No three.js (unit-tested).
 */
import type { WeaponDef } from '../data/weapons';
import type { Rng } from '../utils/rng';

export type HitZone = 'head' | 'body' | 'legs';

/** Stance/motion inputs that change accuracy. */
export interface AccuracyContext {
  /** Horizontal speed divided by run speed (0..1+). */
  speedFrac: number;
  airborne: boolean;
  crouched: boolean;
  ads: boolean;
}

export class WeaponInstance {
  ammo: number;
  reserve: number;
  /** Seconds until the next shot is allowed. */
  cooldown = 0;
  /** Fire-rate multiplier from status effects (combat stim); 1 = normal. */
  rateMult = 1;
  /** Seconds left on the current reload (0 = not reloading). */
  reloadLeft = 0;
  /** Seconds left on equip (cannot fire while > 0). */
  equipLeft = 0;
  /** Current bloom (extra spread from sustained fire). */
  bloom = 0;
  /** Consecutive shots in the current spray (resets after a pause). */
  sprayCount = 0;
  private sinceShot = 99;
  /** Set when a semi-auto trigger was pulled; cleared on release. */
  private triggerLatched = false;
  /** Shots still to fire in the current burst (burst weapons only). */
  burstLeft = 0;

  constructor(readonly def: WeaponDef) {
    this.ammo = def.magSize;
    this.reserve = def.reserveAmmo;
  }

  get reloading(): boolean { return this.reloadLeft > 0; }
  get isMelee(): boolean { return this.def.category === 'knife'; }

  /** Restarts the equip timer (weapon swap). Cancels a reload in progress. */
  equip(): void { this.equipLeft = this.def.equipTime; this.reloadLeft = 0; this.burstLeft = 0; }

  /** Begins a reload if possible. Returns true if a reload started. */
  startReload(): boolean {
    if (this.reloading || this.isMelee || this.ammo >= this.def.magSize || this.reserve <= 0) return false;
    this.reloadLeft = this.def.reloadTime;
    this.sprayCount = 0;
    return true;
  }

  /** Advances timers. `triggerHeld` lets bloom/spray reset when the trigger is released. */
  update(dt: number, triggerHeld: boolean): void {
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.equipLeft = Math.max(0, this.equipLeft - dt);
    this.sinceShot += dt;
    if (!triggerHeld) this.triggerLatched = false;
    if (this.reloadLeft > 0) {
      this.reloadLeft -= dt;
      if (this.reloadLeft <= 0) {
        this.reloadLeft = 0;
        const need = this.def.magSize - this.ammo;
        const take = Math.min(need, this.reserve);
        this.ammo += take; this.reserve -= take;
      }
    }
    this.bloom = Math.max(0, this.bloom - this.def.spread.recovery * dt);
    if (this.sinceShot > Math.max(0.3, 1.5 / this.def.fireRate)) this.sprayCount = 0;
  }

  /**
   * Attempts to fire this tick. Returns true when a shot is fired (ammo spent,
   * cooldown/bloom/spray updated). Auto-reloads on empty.
   */
  tryFire(triggerHeld: boolean): boolean {
    const burst = this.def.burst;
    // A burst in progress keeps firing after the trigger is released.
    const continuing = !!burst && this.burstLeft > 0;
    if (continuing && (this.equipLeft > 0 || this.reloading)) this.burstLeft = 0;
    if (!continuing || this.burstLeft === 0) {
      if (!triggerHeld) return false;
      if (!this.def.automatic && this.triggerLatched) return false;
    }
    if (this.cooldown > 0 || this.equipLeft > 0 || this.reloading) return false;
    if (this.ammo <= 0) { this.burstLeft = 0; this.startReload(); return false; }
    if (Number.isFinite(this.ammo)) this.ammo -= 1;
    const gap = 1 / (this.def.fireRate * this.rateMult);
    if (burst) {
      if (this.burstLeft === 0) this.burstLeft = burst.count;
      this.burstLeft--;
    }
    // The last shot of a burst also waits out the burst delay.
    const wait = burst && this.burstLeft === 0 ? gap + burst.delay : gap;
    this.cooldown += wait;
    if (this.cooldown < 0) this.cooldown = wait;
    this.triggerLatched = true;
    this.bloom = Math.min(this.def.spread.maxBloom, this.bloom + this.def.spread.perShot);
    this.sprayCount++;
    this.sinceShot = 0;
    if (this.ammo <= 0 && this.reserve > 0) this.startReload();
    return true;
  }

  /** Refills to full (round start / buy). */
  refill(): void { this.ammo = this.def.magSize; this.reserve = this.def.reserveAmmo; this.reloadLeft = 0; this.burstLeft = 0; }
}

/** Spread cone half-angle (radians) for the next shot. */
export function computeSpread(def: WeaponDef, w: Pick<WeaponInstance, 'bloom'>, ctx: AccuracyContext): number {
  const s = def.spread;
  let spread = s.base + w.bloom + s.move * Math.min(1, Math.max(0, ctx.speedFrac));
  if (ctx.airborne) spread += s.air;
  if (ctx.crouched) spread *= s.crouchMult;
  if (ctx.ads) spread *= s.adsMult;
  // Scoped snipers are pin-point only when (nearly) still.
  if (def.ads.scoped && ctx.ads) spread += s.move * Math.min(1, ctx.speedFrac) * 0.5;
  return spread;
}

/**
 * Random direction offset within a cone of half-angle `spread`.
 * Returns yaw/pitch offsets in radians (uniform over the disc).
 */
export function sampleSpread(spread: number, rng: Rng): { yaw: number; pitch: number } {
  if (spread <= 0) return { yaw: 0, pitch: 0 };
  const a = rng() * Math.PI * 2, r = Math.sqrt(rng()) * spread;
  return { yaw: Math.cos(a) * r, pitch: Math.sin(a) * r };
}

/** Camera kick for the n-th shot of a spray (1-based): climbs, then sways sideways. */
export function recoilKick(def: WeaponDef, shotIndex: number, rng: Rng): { pitch: number; yaw: number } {
  const rc = def.recoil;
  const climbing = shotIndex <= rc.climbShots;
  const pitch = climbing ? rc.vertical : rc.vertical * 0.25;
  const swayDir = Math.sin(shotIndex * 0.7) >= 0 ? 1 : -1;
  const yaw = climbing ? (rng() - 0.5) * rc.horizontal : swayDir * rc.horizontal * (0.6 + rng() * 0.6);
  return { pitch, yaw };
}

/** Damage for one bullet/pellet hitting `zone` at `distance` metres. */
export function shotDamage(def: WeaponDef, zone: HitZone, distance: number): number {
  const f = def.falloff;
  let mult = 1;
  if (distance > f.start) mult = distance >= f.end ? f.minMult : 1 - (1 - f.minMult) * ((distance - f.start) / (f.end - f.start));
  const zoneMult = zone === 'head' ? def.headMult : zone === 'legs' ? def.legMult : 1;
  return Math.round(def.damage * zoneMult * mult);
}
