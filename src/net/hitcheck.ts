/**
 * Host-side validation of a client's shot. Clients decide what their bullets
 * hit on their own (interpolated, slightly old) view, then claim the hits; the
 * host accepts a claim only if it is plausible against its own state, and
 * computes the damage itself (the claim's number is only an upper bound).
 *
 * Checks: shooter alive and holding the weapon, fire rate, muzzle near where
 * the host has the shooter, victim alive and an enemy, distance within range,
 * the hit point on the victim's posed hitboxes at one of its recent poses
 * (PoseHistory, ~0.6 s rewind) — the claimed zone is checked too: a point that
 * is only on the body cannot be claimed as a headshot (downgraded to the
 * lowest zone it is on) — and no wall between the muzzle and the hit point.
 */
import type { WeaponDef } from '../data/weapons';
import { shotDamage, type HitZone } from '../weapons/WeaponLogic';
import type { V3 } from '../utils/math';
import { HIT_CHECK } from '../data/netcheck';
import type { HoldKind } from '../data/movement';
import { posedBoxes } from '../entities/hitboxes';

/** Max distance (m) between the claimed muzzle and the shooter's eye on the host. */
export const ORIGIN_TOLERANCE = 2.5;
/** Seconds of victim history a claim may refer to (latency + interpolation delay). */
export const REWIND = 0.6;
/** Fraction of the weapon's cycle time that must pass between two shots. */
const CADENCE_SLACK = 0.7;

/** A recorded pose: feet position, facing, crouch and how the weapon was held. */
export interface PoseRecord { x: number; y: number; z: number; yaw: number; crouch: number; hold: HoldKind }

/** Ring buffer of a character's recent poses (host clock). */
export class PoseHistory {
  private t: number[] = [];
  private p: PoseRecord[] = [];
  constructor(private max = 40) {}
  record(time: number, pos: V3, yaw = 0, crouch = 0, hold: HoldKind = 'twoHanded'): void {
    this.t.push(time); this.p.push({ x: pos.x, y: pos.y, z: pos.z, yaw, crouch, hold });
    if (this.t.length > this.max) { this.t.shift(); this.p.shift(); }
  }
  clear(): void { this.t.length = 0; this.p.length = 0; }
  /** Poses recorded in [from, to]. */
  *between(from: number, to: number): Iterable<PoseRecord> {
    for (let i = 0; i < this.t.length; i++) if (this.t[i] >= from && this.t[i] <= to) yield this.p[i];
  }
}

const ZONE_RANK: Record<HitZone, number> = { legs: 0, body: 1, head: 2 };

/**
 * Zones of `pose` whose posed hitbox (grown by `slack`) contains world point `q`.
 * Returned as a bit set: 1 legs, 2 body, 4 head.
 */
export function zonesAt(pose: PoseRecord, q: V3, slack: number): number {
  const c = Math.cos(pose.yaw), s = Math.sin(pose.yaw);
  const dx = q.x - pose.x, dy = q.y - pose.y, dz = q.z - pose.z;
  const lx = c * dx - s * dz, lz = s * dx + c * dz; // world -> local (inverse yaw)
  let mask = 0;
  for (const b of posedBoxes(pose.crouch, pose.hold)) {
    if (lx < b.minX - slack || lx > b.maxX + slack || dy < b.minY - slack || dy > b.maxY + slack || lz < b.minZ - slack || lz > b.maxZ + slack) continue;
    mask |= 1 << ZONE_RANK[b.zone];
  }
  return mask;
}

export interface ShotClaim {
  weapon: string;
  /** Muzzle / eye the shot was fired from. */
  origin: V3;
  hits: { victimId: number; zone: HitZone; dist: number; damage: number; point: V3 }[];
}

export interface HitCheckWorld {
  now: number;
  friendlyFire: boolean;
  shooter: { id: number; alive: boolean; eye: V3; owns(weaponId: string): boolean; lastShot: number };
  /** `hostile`: an enemy of the shooter (other team, or other squad in FFA). */
  victim(id: number): { alive: boolean; hostile: boolean; history: PoseHistory } | null;
  /** True when nothing solid blocks the segment. */
  clear(from: V3, to: V3): boolean;
  weapon(id: string): WeaponDef | undefined;
}

export type ShotVerdict =
  | { ok: false; why: string }
  | { ok: true; hits: { victimId: number; zone: HitZone; damage: number; point: V3 }[] };

/** Validates a whole shot (cadence, muzzle) and each claimed hit. */
export function validateShot(claim: ShotClaim, w: HitCheckWorld): ShotVerdict {
  const def = w.weapon(claim.weapon);
  if (!def || def.category === 'spike') return { ok: false, why: 'weapon' };
  const s = w.shooter;
  if (!s.alive) return { ok: false, why: 'dead' };
  if (!s.owns(def.id)) return { ok: false, why: 'not owned' };
  if (w.now - s.lastShot < CADENCE_SLACK / def.fireRate) return { ok: false, why: 'cadence' };
  const o = claim.origin;
  if (Math.hypot(o.x - s.eye.x, o.y - s.eye.y, o.z - s.eye.z) > ORIGIN_TOLERANCE) return { ok: false, why: 'origin' };
  const hits: { victimId: number; zone: HitZone; damage: number; point: V3 }[] = [];
  const seen = new Set<number>();
  for (const h of claim.hits.slice(0, 10)) {
    if (seen.has(h.victimId) || h.victimId === s.id) continue;
    const v = w.victim(h.victimId);
    if (!v || !v.alive) continue;
    if (!w.friendlyFire && !v.hostile) continue;
    if (!(h.dist >= 0) || h.dist > def.range + 0.5) continue;
    // The point must lie on the claimed distance from the muzzle (± a little).
    const pd = Math.hypot(h.point.x - o.x, h.point.y - o.y, h.point.z - o.z);
    if (Math.abs(pd - h.dist) > 0.75) continue;
    // The point must be on the victim's hitboxes at one of its recent poses.
    let tight = 0, loose = 0;
    for (const p of v.history.between(w.now - REWIND, w.now + 0.05)) {
      tight |= zonesAt(p, h.point, HIT_CHECK.zoneSlack);
      loose |= zonesAt(p, h.point, HIT_CHECK.bodySlack);
      if (tight & (1 << ZONE_RANK[h.zone])) break;
    }
    if (!loose) continue;
    // Claimed zone not under the point: take the lowest zone that is (no free headshots).
    const near = tight || loose;
    const zone: HitZone = tight & (1 << ZONE_RANK[h.zone]) ? h.zone : near & 1 ? 'legs' : near & 2 ? 'body' : 'head';
    if (!w.clear(o, h.point)) continue;
    const perPellet = def.category === 'knife' ? Math.max(def.damage, def.backstabDamage ?? 0) : shotDamage(def, zone, h.dist);
    const damage = Math.max(0, Math.min(h.damage, perPellet * def.pellets));
    if (damage <= 0) continue;
    seen.add(h.victimId);
    hits.push({ victimId: h.victimId, zone, damage, point: h.point });
  }
  return { ok: true, hits };
}
