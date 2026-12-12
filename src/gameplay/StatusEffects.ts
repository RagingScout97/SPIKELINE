/**
 * Timed status effects on a combatant (Stage 3b). Abilities apply them; the
 * movement, weapon, perception and HUD code read them. Pure data + timers.
 *
 * | effect     | read by                                        | meaning                                  |
 * |------------|------------------------------------------------|------------------------------------------|
 * | blind      | bot perception (sees nothing), HUD whiteout    | seconds left (`blindPeak` = initial)     |
 * | nearsight  | bot perception range, HUD dark vignette        | seconds left                             |
 * | slow       | movement speed × (1 − slowAmount)              | seconds left                             |
 * | haste      | movement speed × (1 + hasteAmount)             | seconds left                             |
 * | concuss    | bot aim error floor, player view wobble        | seconds left                             |
 * | reveal     | enemy minimap + highlight, enemy bots informed | seconds left                             |
 * | dmgReduce  | Health.damageTakenMult = 1 − dmgReduceAmount   | seconds left                             |
 * | fireRate   | WeaponInstance.rateMult                        | seconds left (`fireRateAmount` = bonus)  |
 * | move       | velocity override (dash, pull, knockback)      | seconds left of `moveVel`                |
 */
import type { V3 } from '../utils/math';
import { ABILITY_TUNING } from '../data/abilities';

export class StatusEffects {
  blind = 0;
  blindPeak = 0;
  /** Seconds since the current blind began (drives the whiteout fade-in; a re-flash keeps it). */
  blindAge = 0;
  nearsight = 0;
  slow = 0;
  slowAmount = 0;
  haste = 0;
  hasteAmount = 0;
  concuss = 0;
  reveal = 0;
  dmgReduce = 0;
  dmgReduceAmount = 0;
  fireRate = 0;
  fireRateAmount = 0;
  /** Velocity override (m/s) while `move` > 0; y is applied once as an impulse. */
  move = 0;
  readonly moveVel: V3 = { x: 0, y: 0, z: 0 };
  moveVyPending = false;

  /** Applies blindness for `seconds` (keeps the longer of current/new). */
  applyBlind(seconds: number): void {
    if (seconds <= this.blind) return;
    if (this.blind <= 0) this.blindAge = 0;
    this.blind = seconds; this.blindPeak = seconds;
  }
  applySlow(seconds: number, amount: number): void {
    const active = this.slow > 0;
    this.slow = Math.max(this.slow, seconds);
    this.slowAmount = active ? Math.max(this.slowAmount, amount) : amount;
  }
  applyHaste(seconds: number, amount: number): void {
    this.haste = Math.max(this.haste, seconds); this.hasteAmount = Math.max(this.hasteAmount, amount);
  }
  applyDamageReduction(seconds: number, amount: number): void {
    this.dmgReduce = Math.max(this.dmgReduce, seconds); this.dmgReduceAmount = Math.max(this.dmgReduceAmount, amount);
  }
  applyFireRate(seconds: number, amount: number): void {
    this.fireRate = Math.max(this.fireRate, seconds); this.fireRateAmount = Math.max(this.fireRateAmount, amount);
  }
  /** Forces horizontal velocity (vx, vz) for `seconds`, plus a one-off vertical impulse vy. */
  applyMove(seconds: number, vx: number, vz: number, vy = 0): void {
    this.move = seconds; this.moveVel.x = vx; this.moveVel.z = vz; this.moveVel.y = vy; this.moveVyPending = vy !== 0;
  }

  /** Movement speed multiplier from slow/haste. */
  speedMult(): number {
    return (this.slow > 0 ? 1 - this.slowAmount : 1) * (this.haste > 0 ? 1 + this.hasteAmount : 1);
  }
  /** Fire-rate multiplier for weapons. */
  rateMult(): number { return this.fireRate > 0 ? 1 + this.fireRateAmount : 1; }
  /** Incoming damage multiplier. */
  damageMult(): number { return this.dmgReduce > 0 ? 1 - this.dmgReduceAmount : 1; }
  /** Effective vision range for bots given a normal range. */
  visionRange(normal: number, nearsightRange: number): number {
    if (this.blind > 0) return 0;
    return this.nearsight > 0 ? Math.min(normal, nearsightRange) : normal;
  }
  /**
   * 0..1 strength of the blind whiteout: ramps up over `blindFadeIn` seconds
   * (fast, but you see it coming) and eases out over the last `blindFadeOut`
   * share of the duration. Display only: bots are blind for the full time.
   */
  blindAlpha(): number {
    if (this.blind <= 0 || this.blindPeak <= 0) return 0;
    const T = ABILITY_TUNING;
    const inK = Math.min(1, this.blindAge / T.blindFadeIn);
    const outK = Math.min(1, this.blind / (this.blindPeak * T.blindFadeOut));
    const easeIn = inK * (2 - inK); // ease-out quad: quick start, soft landing
    const easeOut = outK * outK * (3 - 2 * outK); // smoothstep tail
    return Math.min(easeIn, easeOut);
  }

  update(dt: number): void {
    if (this.blind > 0) this.blindAge += dt;
    this.blind = Math.max(0, this.blind - dt);
    this.nearsight = Math.max(0, this.nearsight - dt);
    this.slow = Math.max(0, this.slow - dt); if (this.slow === 0) this.slowAmount = 0;
    this.haste = Math.max(0, this.haste - dt); if (this.haste === 0) this.hasteAmount = 0;
    this.concuss = Math.max(0, this.concuss - dt);
    this.reveal = Math.max(0, this.reveal - dt);
    this.dmgReduce = Math.max(0, this.dmgReduce - dt); if (this.dmgReduce === 0) this.dmgReduceAmount = 0;
    this.fireRate = Math.max(0, this.fireRate - dt); if (this.fireRate === 0) this.fireRateAmount = 0;
    this.move = Math.max(0, this.move - dt);
  }

  /** Clears everything (round reset / death). */
  clear(): void {
    this.blind = this.blindPeak = this.blindAge = this.nearsight = this.slow = this.slowAmount = this.haste = this.hasteAmount = 0;
    this.concuss = this.reveal = this.dmgReduce = this.dmgReduceAmount = this.fireRate = this.fireRateAmount = this.move = 0;
    this.moveVyPending = false;
  }
}
