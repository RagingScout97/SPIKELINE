/**
 * Hitscan shooting: turns a trigger pull into pellets, raycasts them against
 * the world and combatant hitboxes, applies damage and emits events.
 * No three.js — the renderer reacts to the emitted events.
 */
import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/events';
import { CollisionWorld, MASK } from '../physics/CollisionWorld';
import { Combatant, isHostile, rayCombatant } from '../entities/Combatant';
import { computeSpread, recoilKick, sampleSpread, shotDamage, type AccuracyContext, type HitZone } from './WeaponLogic';
import type { Rng } from '../utils/rng';
import { MOVEMENT } from '../data/movement';
import type { V3 } from '../utils/math';
import { WALLBANG } from '../data/weapons';

export interface ShotResult {
  /** Recoil to apply to the shooter's view. */
  recoil: { pitch: number; yaw: number };
  hits: { victim: Combatant; zone: HitZone; damage: number }[];
}

const tmpEye: V3 = { x: 0, y: 0, z: 0 };
const tmpDir: V3 = { x: 0, y: 0, z: 0 };

/**
 * Decides whether damage is applied locally (online play: the shooter decides
 * bullet hits, each client decides damage to its own player). Return false to
 * skip applying it here.
 */
export type DamageGate = (attacker: Combatant | null, victim: Combatant, amount: number, zone: HitZone, armorPen: number, sourceId: string) => boolean;

export class ShootingSystem {
  /** Online play installs a gate; null = apply all damage locally. */
  gate: DamageGate | null = null;

  constructor(private world: CollisionWorld, private bus: EventBus<GameEvents>, private rng: Rng,
    private combatants: () => readonly Combatant[], private friendlyFire = false) {}

  /** Accuracy context for a combatant this tick. */
  accuracyOf(c: Combatant): AccuracyContext {
    const b = c.mover.body;
    return {
      speedFrac: Math.hypot(b.vel.x, b.vel.z) / MOVEMENT.runSpeed,
      airborne: !b.grounded,
      crouched: c.mover.crouch > 0.5,
      ads: c.ads,
    };
  }

  /**
   * Fires the shooter's active weapon (the caller has already confirmed
   * `weapon.tryFire()` returned true). `muzzle` is where tracers start.
   */
  fire(shooter: Combatant, muzzle: V3 | null, extraSpread = 0): ShotResult {
    const w = shooter.weapon!;
    const def = w.def;
    shooter.eye(tmpEye);
    shooter.forward(tmpDir);
    const result: ShotResult = { recoil: recoilKick(def, w.sprayCount, this.rng), hits: [] };
    this.bus.emit('shot', { shooterId: shooter.id, weaponId: def.id, origin: { ...tmpEye }, dir: { ...tmpDir } });

    if (w.isMelee) {
      this.melee(shooter, result);
      return result;
    }

    // First shot after a pause uses the bloom from before this shot.
    const spread = computeSpread(def, { bloom: Math.max(0, w.bloom - def.spread.perShot) }, this.accuracyOf(shooter)) + extraSpread;
    const damageByVictim = new Map<Combatant, { zone: HitZone; damage: number }>();
    for (let i = 0; i < def.pellets; i++) {
      const off = sampleSpread(spread, this.rng);
      const yaw = shooter.yaw + off.yaw, pitch = shooter.pitch + off.pitch;
      const cp = Math.cos(pitch);
      const dir = { x: -Math.sin(yaw) * cp, y: Math.sin(pitch), z: -Math.cos(yaw) * cp };
      let wallHit = this.world.raycast(tmpEye, dir, def.range, MASK.BULLET);
      const maxDist = wallHit ? wallHit.distance : def.range;
      let victim: Combatant | null = null, zone: HitZone = 'body', dist = maxDist, keep = 1;
      for (const c of this.combatants()) {
        if (c === shooter || !c.alive) continue;
        if (!this.friendlyFire && !isHostile(c, shooter)) continue;
        const h = rayCombatant(c, tmpEye, dir, dist);
        if (h && h.distance < dist) { victim = c; zone = h.zone; dist = h.distance; }
      }
      // Wallbang: nobody before the wall, and the block is thin along this ray.
      const pen = WALLBANG.depth[def.category] ?? 0;
      if (!victim && wallHit?.box && !wallHit.box.owner && pen > 0) {
        const b = wallHit.box, p = wallHit.point;
        const depth = exitDistance(b, p, dir);
        if (depth <= pen) {
          this.bus.emit('impact', { point: wallHit.point, normal: wallHit.normal, owner: wallHit.box.owner, damage: def.damage, shooterId: shooter.id });
          const start = { x: p.x + dir.x * (depth + 0.01), y: p.y + dir.y * (depth + 0.01), z: p.z + dir.z * (depth + 0.01) };
          const rest = def.range - wallHit.distance - depth;
          const second = rest > 0 ? this.world.raycast(start, dir, rest, MASK.BULLET) : null;
          let d2 = second ? second.distance : Math.max(0, rest);
          for (const c of this.combatants()) {
            if (c === shooter || !c.alive) continue;
            if (!this.friendlyFire && !isHostile(c, shooter)) continue;
            const h = rayCombatant(c, start, dir, d2);
            if (h && h.distance < d2) { victim = c; zone = h.zone; d2 = h.distance; }
          }
          dist = wallHit.distance + depth + 0.01 + d2;
          keep = 1 - WALLBANG.lossAtMax * (depth / pen);
          wallHit = second;
        }
      }
      const end = { x: tmpEye.x + dir.x * dist, y: tmpEye.y + dir.y * dist, z: tmpEye.z + dir.z * dist };
      this.bus.emit('tracer', { shooterId: shooter.id, from: muzzle ?? { ...tmpEye }, to: end });
      if (victim) {
        const dmg = shotDamage(def, zone, dist) * keep;
        const prev = damageByVictim.get(victim);
        // Aggregate pellets per victim; the "best" zone wins for feedback.
        const rank = (z: HitZone) => (z === 'head' ? 2 : z === 'body' ? 1 : 0);
        damageByVictim.set(victim, { zone: prev && rank(prev.zone) > rank(zone) ? prev.zone : zone, damage: (prev?.damage ?? 0) + dmg });
        this.lastHitPoint = end;
      } else if (wallHit) {
        this.bus.emit('impact', { point: wallHit.point, normal: wallHit.normal, owner: wallHit.box?.owner, damage: def.damage, shooterId: shooter.id });
      }
    }
    for (const [victim, { zone, damage }] of damageByVictim) {
      this.applyDamage(shooter, victim, damage, zone, def.armorPen, def.id);
      result.hits.push({ victim, zone, damage });
    }
    return result;
  }

  /** Where the last bullet that hit a combatant ended (hit events, online hit claims). */
  lastHitPoint: V3 = { x: 0, y: 0, z: 0 };

  private melee(shooter: Combatant, result: ShotResult): void {
    const def = shooter.weapon!.def;
    shooter.forward(tmpDir);
    let victim: Combatant | null = null, zone: HitZone = 'body', dist = def.range;
    const wall = this.world.raycast(tmpEye, tmpDir, def.range, MASK.BULLET);
    if (wall) dist = wall.distance;
    for (const c of this.combatants()) {
      if (c === shooter || !c.alive || (!this.friendlyFire && !isHostile(c, shooter))) continue;
      const h = rayCombatant(c, tmpEye, tmpDir, dist);
      if (h && h.distance < dist) { victim = c; zone = h.zone; dist = h.distance; }
    }
    if (!victim) { if (wall) this.bus.emit('impact', { point: wall.point, normal: wall.normal, owner: wall.box?.owner, damage: def.damage, shooterId: shooter.id }); return; }
    // Backstab: attacker roughly behind the victim (facing the same way).
    const facing = Math.cos(victim.yaw - shooter.yaw);
    const damage = facing > 0.5 && def.backstabDamage ? def.backstabDamage : def.damage;
    this.lastHitPoint = { x: tmpEye.x + tmpDir.x * dist, y: tmpEye.y + tmpDir.y * dist, z: tmpEye.z + tmpDir.z * dist };
    this.applyDamage(shooter, victim, damage, zone, def.armorPen, def.id);
    result.hits.push({ victim, zone, damage });
  }

  /** Applies damage and emits hit/kill. Also used by abilities. */
  applyDamage(attacker: Combatant | null, victim: Combatant, amount: number, zone: HitZone, armorPen: number, sourceId: string, force = false): number {
    if (!victim.alive) return 0;
    if (!force && this.gate && !this.gate(attacker, victim, amount, zone, armorPen, sourceId)) return 0;
    const dealt = victim.health.damage(amount, armorPen);
    const killed = !victim.alive;
    this.bus.emit('hit', { attackerId: attacker?.id ?? -1, victimId: victim.id, zone, damage: dealt, point: this.lastHitPoint, killed });
    if (killed) {
      victim.deaths++;
      if (attacker && attacker !== victim) attacker.kills++;
      this.bus.emit('kill', { killerId: attacker?.id ?? -1, victimId: victim.id, weaponId: sourceId, headshot: zone === 'head', wallbang: false });
    }
    return dealt;
  }
}

/**
 * Distance a ray starting at `p` (on or in box `b`) travels before leaving it.
 */
export function exitDistance(b: { minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number }, p: V3, d: V3): number {
  const ax = d.x > 1e-9 ? (b.maxX - p.x) / d.x : d.x < -1e-9 ? (b.minX - p.x) / d.x : Infinity;
  const ay = d.y > 1e-9 ? (b.maxY - p.y) / d.y : d.y < -1e-9 ? (b.minY - p.y) / d.y : Infinity;
  const az = d.z > 1e-9 ? (b.maxZ - p.z) / d.z : d.z < -1e-9 ? (b.minZ - p.z) / d.z : Infinity;
  return Math.max(0, Math.min(ax, ay, az));
}
