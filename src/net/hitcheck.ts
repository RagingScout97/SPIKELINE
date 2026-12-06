/**
 * Host-side validation of a client's shot. Clients decide what their bullets
 * hit on their own (interpolated, slightly old) view, then claim the hits; the
 * host accepts a claim only if it is plausible against its own state, and
 * computes the damage itself (the claim's number is only an upper bound).
 *
 * Checks: shooter alive and holding the weapon, fire rate, muzzle near where
 * the host has the shooter, victim alive and an enemy, distance within range,
 * the victim's recent positions (PoseHistory, ~0.5 s rewind) near the hit
 * point, and no wall between the muzzle and the hit point.
 */
import type { WeaponDef } from '../data/weapons';
import { shotDamage, type HitZone } from '../weapons/WeaponLogic';
import type { V3 } from '../utils/math';

/** Max distance (m) between the claimed muzzle and the shooter's eye on the host. */
export const ORIGIN_TOLERANCE = 2.5;
/** Max horizontal distance (m) between the hit point and the victim's body axis. */
export const HIT_TOLERANCE = 1.1;
/** Seconds of victim history a claim may refer to (latency + interpolation delay). */
export const REWIND = 0.6;
/** Fraction of the weapon's cycle time that must pass between two shots. */
const CADENCE_SLACK = 0.7;

/** Ring buffer of a character's recent feet positions (host clock). */
export class PoseHistory {
  private t: number[] = [];
  private p: V3[] = [];
  constructor(private max = 40) {}
  record(time: number, pos: V3): void {
    this.t.push(time); this.p.push({ x: pos.x, y: pos.y, z: pos.z });
    if (this.t.length > this.max) { this.t.shift(); this.p.shift(); }
  }
  clear(): void { this.t.length = 0; this.p.length = 0; }
  /** Positions recorded in [from, to]. */
  *between(from: number, to: number): Iterable<V3> {
    for (let i = 0; i < this.t.length; i++) if (this.t[i] >= from && this.t[i] <= to) yield this.p[i];
  }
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
    let near = false;
    for (const p of v.history.between(w.now - REWIND, w.now + 0.05)) {
      if (Math.hypot(h.point.x - p.x, h.point.z - p.z) <= HIT_TOLERANCE && h.point.y >= p.y - 0.4 && h.point.y <= p.y + 2.3) { near = true; break; }
    }
    if (!near) continue;
    if (!w.clear(o, h.point)) continue;
    const perPellet = def.category === 'knife' ? Math.max(def.damage, def.backstabDamage ?? 0) : shotDamage(def, h.zone, h.dist);
    const damage = Math.max(0, Math.min(h.damage, perPellet * def.pellets));
    if (damage <= 0) continue;
    seen.add(h.victimId);
    hits.push({ victimId: h.victimId, zone: h.zone, damage, point: h.point });
  }
  return { ok: true, hits };
}
