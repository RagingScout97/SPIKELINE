/**
 * Health + armor for any combatant. Armor absorbs a fraction of damage that
 * does not penetrate. Pure logic (unit-tested).
 */
import { ARMOR_ABSORB } from '../data/weapons';

export class Health {
  hp: number;
  armor = 0;
  /** Multiplier on incoming damage (status effects like Fortress lower it). */
  damageTakenMult = 1;

  constructor(readonly maxHp: number) { this.hp = maxHp; }

  get alive(): boolean { return this.hp > 0; }

  /**
   * Applies damage; `armorPen` (0..1) is the fraction that bypasses armor.
   * Returns the HP actually removed.
   */
  damage(amount: number, armorPen = 0): number {
    if (!this.alive || amount <= 0) return 0;
    amount *= this.damageTakenMult;
    const penetrating = amount * armorPen;
    const blockable = amount - penetrating;
    const absorbed = Math.min(this.armor, blockable * ARMOR_ABSORB);
    this.armor -= absorbed;
    const toHp = Math.round(penetrating + blockable - absorbed);
    const before = this.hp;
    this.hp = Math.max(0, this.hp - toHp);
    return before - this.hp;
  }

  heal(amount: number): number {
    if (!this.alive) return 0;
    const before = this.hp;
    this.hp = Math.min(this.maxHp, this.hp + amount);
    return this.hp - before;
  }

  reset(armor = 0): void { this.hp = this.maxHp; this.armor = armor; this.damageTakenMult = 1; }
}
