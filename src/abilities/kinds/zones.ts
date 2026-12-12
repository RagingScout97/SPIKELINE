/**
 * Ground zones: the shared thrown-canister → area helpers, and Flame Zone
 * (Mist's molly, see data/agents/mist.ts).
 */
import { registerKind } from '../registry';
import { ABILITY_TUNING } from '../../data/abilities';
import type { AbilitySystem } from '../AbilitySystem';
import type { AbilityEntity, BotSituation, ShapeDesc } from '../types';
import type { Combatant } from '../../entities/Combatant';
import type { V3 } from '../../utils/math';
import { flatDist } from './common';

// ------------------------------------------------------------------ shared zone helpers

/** Seconds between damage ticks (Health rounds per hit, so tiny per-frame damage would vanish). */
export const ZONE_TICK = 0.25;
/** Zone `data.who`: affect enemies of the owner only, or everyone. */
export const WHO_ENEMIES = 0;
export const WHO_ALL = 1;

/** True if `c` stands inside ground zone `e` (cylinder: data.radius, data.ground, data.height). */
export function inZone(e: AbilityEntity, c: Combatant): boolean {
  const d = e.data;
  if (flatDist(c.pos, e.pos) > d.radius) return false;
  return c.pos.y > d.ground - 1 && c.pos.y < d.ground + d.height;
}

/**
 * Applies a zone's effects to everyone inside (per data: who, dps, nearsight,
 * slow). Damage is dealt in ZONE_TICK chunks; nearsight and slow are refreshed
 * every frame so they linger briefly after leaving.
 */
export function applyZone(sys: AbilitySystem, e: AbilityEntity, dt: number): void {
  const d = e.data;
  d.tickT = (d.tickT ?? 0) + dt;
  const tick = d.tickT >= ZONE_TICK;
  if (tick) d.tickT -= ZONE_TICK;
  for (const c of sys.combatants()) {
    if (!c.alive) continue;
    if (d.who === WHO_ENEMIES && c.squad === e.squad) continue;
    if (!inZone(e, c)) continue;
    if (d.nearsight > 0) c.status.nearsight = Math.max(c.status.nearsight, d.nearsight);
    if (d.slow > 0) c.status.applySlow(0.3, d.slow);
    if (tick && d.dps > 0) {
      sys.damage(e.ownerId, c, d.dps * ZONE_TICK, e.abilityId);
      sys.emit(c.id, e.abilityId, 'hit', c.pos);
    }
  }
}

/** Turns an entity into a ground zone at its current x/z: sets ground, life, visual cylinder. */
export function openZone(sys: AbilitySystem, e: AbilityEntity, duration: number, visualH: number, color: string, opacity: number): void {
  const d = e.data;
  e.state = 'zone';
  e.vel.x = e.vel.y = e.vel.z = 0;
  d.ground = sys.groundY({ x: e.pos.x, y: e.pos.y + 0.5, z: e.pos.z });
  d.visualH = visualH;
  e.pos.y = d.ground + visualH / 2;
  e.radius = d.radius;
  e.life = e.age + duration;
  d.t0 = e.age;
  e.shape = { type: 'cylinder', color, opacity, size: { x: d.radius * 2, y: visualH, z: d.radius * 2 }, pulse: 0.6 };
  sys.emit(e.ownerId, e.abilityId, 'activate', e.pos);
}

/** Flies a thrown canister; returns true on the frame it comes to rest (or runs out of flight time). */
export function flyCanister(sys: AbilitySystem, e: AbilityEntity, dt: number): boolean {
  const r = sys.stepProjectile(e, dt, ABILITY_TUNING.gravity, 0.3);
  if (r === 'bounce') sys.emit(e.ownerId, e.abilityId, 'bounce', e.pos);
  return r === 'rest' || e.age >= e.data.maxFlight;
}

/** Zone visual: grows in over 0.3 s and fades over the last 0.5 s (mutates the shape, no allocation). */
export function animateZone(e: AbilityEntity, baseOpacity: number): void {
  const s = e.shape;
  if (!s) return;
  const grow = Math.min(1, (e.age - e.data.t0) / 0.3);
  const fade = Math.min(1, (e.life - e.age) / 0.5);
  s.size.x = s.size.z = e.data.radius * 2 * (0.3 + 0.7 * grow);
  s.opacity = baseOpacity * fade;
}

/** Canister shape while flying. */
export function canisterShape(color: string): ShapeDesc {
  return { type: 'sphere', color, opacity: 1, size: { x: 0.26, y: 0.26, z: 0.26 }, glow: true, trail: 'glow' };
}

const eyeTmp: V3 = { x: 0, y: 0, z: 0 };

/**
 * Pitch (radians) for a throw launched at `speed` plus upward `lob` to land at
 * horizontal distance `dist` and height difference `dy` (low arc), or null if
 * out of reach. Binary search over the launch pitch.
 */
export function lobPitch(dist: number, dy: number, speed: number, lob: number, g: number): number | null {
  const heightAt = (th: number): number => {
    const vx = speed * Math.cos(th), vy = speed * Math.sin(th) + lob;
    const t = dist / Math.max(0.1, vx);
    return vy * t - 0.5 * g * t * t;
  };
  let lo = -0.9, hi = 0.75;
  if (heightAt(hi) < dy) return null;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    if (heightAt(mid) < dy) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Turns a bot to lob a canister (speed + lob) onto `target`. Returns false if out of reach. */
export function aimLob(sys: AbilitySystem, bot: Combatant, target: V3, speed: number, lob: number): boolean {
  bot.eye(eyeTmp);
  const pitch = lobPitch(flatDist(eyeTmp, target), target.y - eyeTmp.y, speed, lob, ABILITY_TUNING.gravity);
  if (pitch === null) return false;
  sys.lookAt(bot, target);
  bot.pitch = pitch;
  return true;
}

/** Shared bot policy for thrown zones: target the known enemy position (defenders) or the spike area (post-plant). */
export function zoneTarget(bot: Combatant, s: BotSituation, minD: number, maxD: number): V3 | null {
  if (!s.live || s.enemy) return null;
  let t: V3 | null = null;
  if (s.side === 'defenders' && s.lastEnemyPos) t = s.lastEnemyPos;
  else if (s.side === 'attackers' && s.spikePlanted && s.lastEnemyPos && flatDist(s.lastEnemyPos, s.spikePos) < 10) t = s.lastEnemyPos;
  if (!t) return null;
  const d = flatDist(bot.pos, t);
  return d >= minD && d <= maxD ? t : null;
}

// ------------------------------------------------------------------ Flame Zone

/**
 * Flame Zone: lobbed flask; where it rests, a fire patch burns for `duration`
 * seconds dealing `dps` to EVERYONE inside (owner and allies too).
 * States: 'fly' → 'zone'.
 */
registerKind('flameZone', {
  activate(sys, user, def) {
    const p = def.params;
    sys.throwFrom(user, def, 'flameZone', p.speed, p.lob, {
      radius: 0.13, life: p.maxFlight + p.duration + 0.1, state: 'fly',
      data: { maxFlight: p.maxFlight, radius: p.radius, duration: p.duration, dps: p.dps, height: 2.2, who: WHO_ALL, nearsight: 0, slow: 0 },
      shape: canisterShape(def.color),
    });
    return true;
  },
  update(sys, e, dt) {
    if (e.state === 'fly') {
      if (flyCanister(sys, e, dt)) {
        openZone(sys, e, e.data.duration, 0.7, '#ff7b00', 0.55);
        if (e.shape) { e.shape.glow = true; e.shape.fx = 'fire'; }
        sys.emit(e.ownerId, e.abilityId, 'impact', e.pos);
      }
      return;
    }
    animateZone(e, 0.55);
    applyZone(sys, e, dt);
  },
  botUse(sys, bot, def, s) {
    const t = zoneTarget(bot, s, def.params.radius + 3, 22);
    if (!t || sys.rng() > 0.35) return false;
    if (!aimLob(sys, bot, t, def.params.speed, def.params.lob)) return false;
    return sys.activate(bot, def.slot) === 'ok';
  },
});
