/**
 * Tempest (Controller) behaviours: Flame Zone, Ice Wall, Slow Field, Storm Field
 * (see data/agents/tempest.ts). Also exports the ground-zone helpers that Mist's
 * Toxic Zone reuses (thrown canister → area that ticks effects on occupants).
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
  return { type: 'sphere', color, opacity: 1, size: { x: 0.26, y: 0.26, z: 0.26 }, glow: true };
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
        if (e.shape) e.shape.glow = true;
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

// ------------------------------------------------------------------ Ice Wall

const wallA: V3 = { x: 0, y: 0, z: 0 };
const wallMin: V3 = { x: 0, y: 0, z: 0 };
const wallMax: V3 = { x: 0, y: 0, z: 0 };

/**
 * Ice Wall: a destructible wall centred on the aim point (within `range`),
 * perpendicular to the caster's view. Built from several axis-aligned box
 * colliders along its line (mask 7: blocks movement, bullets, vision) that all
 * share the entity's hp. Removed at 0 hp or after `duration`.
 */
registerKind('iceWall', {
  activate(sys, user, def) {
    const p = def.params;
    sys.aimPoint(user, p.range, wallA);
    // Wall line runs perpendicular to the horizontal view direction.
    const fx = -Math.sin(user.yaw), fz = -Math.cos(user.yaw);
    const tx = -fz, tz = fx; // = (cos yaw, −sin yaw)
    // Pull back a little so a wall aimed at a surface stands in front of it.
    const cx = wallA.x - fx * p.thickness, cz = wallA.z - fz * p.thickness;
    const ground = sys.groundY({ x: cx, y: wallA.y + 0.5, z: cz });
    const e = sys.spawn(user, 'iceWall', def.id, { x: cx, y: ground + p.height / 2, z: cz }, {
      radius: p.width / 2, life: p.duration, state: 'up', hp: p.hp,
      data: { maxHp: p.hp },
      shape: { type: 'box', color: def.color, opacity: 0.95, size: { x: p.width, y: p.height, z: p.thickness }, yaw: user.yaw },
    });
    // Tile the line with AABBs; each covers its segment plus the wall thickness, so neighbours overlap (no gaps).
    const n = Math.max(3, Math.ceil(p.width / Math.max(0.5, p.thickness)));
    const seg = p.width / n;
    const hx = (Math.abs(tx) * seg + Math.abs(fx) * p.thickness) / 2;
    const hz = (Math.abs(tz) * seg + Math.abs(fz) * p.thickness) / 2;
    for (let i = 0; i < n; i++) {
      const o = -p.width / 2 + seg * (i + 0.5);
      const sx = cx + tx * o, sz = cz + tz * o;
      wallMin.x = sx - hx; wallMin.y = ground; wallMin.z = sz - hz;
      wallMax.x = sx + hx; wallMax.y = ground + p.height; wallMax.z = sz + hz;
      sys.addCollider(e, wallMin, wallMax, 7);
    }
    sys.emit(user.id, def.id, 'activate', e.pos);
    return true;
  },
  update(_sys, e) {
    // Crack (fade) as it takes damage and in the last second.
    if (!e.shape) return;
    const hpK = Math.max(0, e.hp / e.data.maxHp);
    e.shape.opacity = (0.72 + 0.23 * hpK) * Math.min(1, (e.life - e.age) / 1);
  },
  botUse(sys, bot, def, s) {
    if (!s.live) return false;
    let t: V3 | null = null;
    // Hurt mid-fight at range: wall off the enemy's line of fire.
    if (s.enemy && s.hp < 50 && s.enemyDist > 8 && s.enemyDist < 30) t = s.enemy.pos;
    // Post-plant attackers: cut the retake path from the known enemy position.
    else if (!s.enemy && s.side === 'attackers' && s.spikePlanted && s.lastEnemyPos && flatDist(bot.pos, s.lastEnemyPos) < 30) t = s.lastEnemyPos;
    if (!t || sys.rng() > 0.3) return false;
    // Aim at the floor about halfway there.
    const mid = { x: (bot.pos.x + t.x) / 2, y: Math.min(bot.pos.y, t.y), z: (bot.pos.z + t.z) / 2 };
    if (flatDist(bot.pos, mid) < 4) return false;
    sys.lookAt(bot, mid);
    return sys.activate(bot, def.slot) === 'ok';
  },
});

// ------------------------------------------------------------------ Slow Field

/** Slow Field: lobbed frost orb; where it rests, everyone inside is slowed by `slow` for `duration` s. */
registerKind('slowField', {
  activate(sys, user, def) {
    const p = def.params;
    sys.throwFrom(user, def, 'slowField', p.speed, p.lob, {
      radius: 0.13, life: p.maxFlight + p.duration + 0.1, state: 'fly',
      data: { maxFlight: p.maxFlight, radius: p.radius, duration: p.duration, slow: p.slow, height: 2.5, who: WHO_ALL, dps: 0, nearsight: 0 },
      shape: canisterShape(def.color),
    });
    return true;
  },
  update(sys, e, dt) {
    if (e.state === 'fly') {
      if (flyCanister(sys, e, dt)) {
        openZone(sys, e, e.data.duration, 0.25, '#9be7ff', 0.4);
        sys.emit(e.ownerId, e.abilityId, 'impact', e.pos);
      }
      return;
    }
    animateZone(e, 0.4);
    applyZone(sys, e, dt);
  },
  botUse(sys, bot, def, s) {
    // Attackers: slow the defenders' position during an execute. Defenders: slow a known push.
    if (!s.live || s.enemy) return false;
    let t: V3 | null = zoneTarget(bot, s, def.params.radius + 2, 22);
    if (!t && s.side === 'attackers' && s.executing && s.lastEnemyPos) {
      const d = flatDist(bot.pos, s.lastEnemyPos);
      if (d > def.params.radius + 2 && d < 22) t = s.lastEnemyPos;
    }
    if (!t || sys.rng() > 0.35) return false;
    if (!aimLob(sys, bot, t, def.params.speed, def.params.lob)) return false;
    return sys.activate(bot, def.slot) === 'ok';
  },
});

// ------------------------------------------------------------------ Storm Field

const stormA: V3 = { x: 0, y: 0, z: 0 };

/**
 * Storm Field (ultimate): a large storm at the aim point (within `range`).
 * Enemies inside are slowed, nearsighted and take `dps` for `duration` s.
 */
registerKind('stormField', {
  activate(sys, user, def) {
    const p = def.params;
    sys.aimPoint(user, p.range, stormA);
    const e = sys.spawn(user, 'stormField', def.id, stormA, {
      radius: p.radius, life: p.duration, state: 'zone',
      data: { radius: p.radius, height: 6, dps: p.dps, slow: p.slow, nearsight: p.nearsight, who: WHO_ENEMIES },
    });
    openZone(sys, e, p.duration, 5, def.color, 0.3);
    sys.emit(user.id, def.id, 'impact', e.pos);
    return true;
  },
  update(sys, e, dt) {
    animateZone(e, 0.3);
    applyZone(sys, e, dt);
  },
  botUse(sys, bot, def, s) {
    if (!s.live || s.enemy || !s.lastEnemyPos || sys.rng() > 0.25) return false;
    // Matters most on a retake (defenders) or holding a plant / executing (attackers).
    const matters = s.side === 'defenders' ? s.spikePlanted : (s.executing || s.spikePlanted);
    const d = flatDist(bot.pos, s.lastEnemyPos);
    if (!matters || d < def.params.radius + 2 || d > def.params.range) return false;
    sys.lookAt(bot, s.lastEnemyPos);
    return sys.activate(bot, def.slot) === 'ok';
  },
});
