/** Vortex (Duelist) behaviours: Shockwave, Gravity Pull, Phase Step, Cataclysm (see data/agents/vortex.ts). */
import { registerKind } from '../registry';
import type { AbilitySystem } from '../AbilitySystem';
import type { AbilityEntity } from '../types';
import type { Combatant } from '../../entities/Combatant';
import type { V3 } from '../../utils/math';
import { ABILITY_TUNING } from '../../data/abilities';
import { MOVEMENT } from '../../data/movement';
import { MASK } from '../../physics/CollisionWorld';
import { DEG, eyeSees, flatDist } from './common';

const tmpA: V3 = { x: 0, y: 0, z: 0 };
const tmpB: V3 = { x: 0, y: 0, z: 0 };

/** Writes `c`'s chest position into `out`. */
function chest(c: Combatant, out: V3): V3 { out.x = c.pos.x; out.y = c.pos.y + 1.2; out.z = c.pos.z; return out; }

/** Enemies of `bot` within `range` of `p` that the bot can currently see or that are revealed. */
function knownEnemiesNear(sys: AbilitySystem, bot: Combatant, p: V3, range: number): number {
  let n = 0;
  for (const c of sys.combatants()) {
    if (!c.alive || c.squad === bot.squad || flatDist(c.pos, p) > range) continue;
    if (c.status.reveal > 0 || eyeSees(sys, bot, chest(c, tmpB))) n++;
  }
  return n;
}

/**
 * Pulls enemies of `e` within `radius` (flat, with world line of sight from the
 * centre) toward e.pos at up to `speed` m/s and slows them. Allocation-free.
 * Returns how many were affected.
 */
function pullEnemies(sys: AbilitySystem, e: AbilityEntity, radius: number, speed: number, slow: number, onHit?: (c: Combatant) => void): number {
  let n = 0;
  tmpA.x = e.pos.x; tmpA.y = e.pos.y + 1; tmpA.z = e.pos.z;
  for (const c of sys.combatants()) {
    if (!c.alive || c.squad === e.squad) continue;
    const dx = e.pos.x - c.pos.x, dz = e.pos.z - c.pos.z;
    const d = Math.hypot(dx, dz);
    if (d > radius || Math.abs(c.pos.y - e.pos.y) > 4) continue;
    if (!sys.world.lineClear(tmpA, chest(c, tmpB), MASK.VISION)) continue;
    // Ease off near the centre so victims settle instead of oscillating.
    const v = d > 0.05 ? Math.min(speed, d * 4) / d : 0;
    c.status.applyMove(0.1, dx * v, dz * v);
    c.status.applySlow(0.25, slow);
    n++;
    onHit?.(c);
  }
  return n;
}

/**
 * Shockwave: instant cone blast (`range`, `coneDeg` wide) in front of the user.
 * Enemies inside with line of sight are knocked straight away from the user
 * at `knockback` m/s for `pushTime` s (with a small hop), concussed for
 * `concuss` s and take `damage`. A flat fading box shows the blast.
 */
registerKind('shockwave', {
  activate(sys, user, def) {
    const p = def.params;
    const half = p.coneDeg * DEG / 2;
    const eye = user.eye({ x: 0, y: 0, z: 0 });
    const c2 = { x: 0, y: 0, z: 0 };
    for (const c of sys.combatants()) {
      if (!c.alive || c.squad === user.squad) continue;
      chest(c, c2);
      const dist = Math.hypot(c2.x - eye.x, c2.y - eye.y, c2.z - eye.z);
      if (dist > p.range || sys.angleTo(user, c2) > half || !sys.world.lineClear(eye, c2, MASK.VISION)) continue;
      const dx = c.pos.x - user.pos.x, dz = c.pos.z - user.pos.z, fl = Math.hypot(dx, dz) || 1;
      c.status.applyMove(p.pushTime, dx / fl * p.knockback, dz / fl * p.knockback, p.hop);
      c.status.concuss = Math.max(c.status.concuss, p.concuss);
      sys.damage(user.id, c, p.damage, def.id);
      sys.emit(c.id, def.id, 'hit', c.pos);
    }
    // Blast visual along the full aim (the cone test above is already 3D).
    const f = user.forward({ x: 0, y: 0, z: 0 });
    const width = 2 * p.range * Math.tan(Math.min(half, 75 * DEG)) * 0.6;
    sys.spawn(user, 'shockwave', def.id, { x: user.pos.x + f.x * p.range / 2, y: user.pos.y + 1 + f.y * p.range / 2, z: user.pos.z + f.z * p.range / 2 }, {
      life: 0.35, radius: p.range,
      shape: { type: 'box', color: def.color, opacity: 0.6, size: { x: width, y: 1.6, z: p.range }, glow: true, yaw: user.yaw, pitch: user.pitch, fx: 'shock' },
    });
    sys.emit(user.id, def.id, 'activate', user.pos);
    return true;
  },
  update(_sys, e) {
    if (e.shape) e.shape.opacity = 0.6 * (1 - e.age / e.life);
  },
  botUse(sys, bot, def, s) {
    if (!s.live || !s.enemy || s.enemyDist > def.params.range * 0.8 || sys.rng() > 0.5) return false;
    sys.lookAt(bot, chest(s.enemy, tmpA));
    return sys.activate(bot, def.slot) === 'ok';
  },
});

/**
 * Gravity Pull: lobbed orb that bursts after `fuse` s into a gravity field of
 * `radius` m. For `duration` s enemies in it (with line of sight to the centre)
 * are pulled toward the centre at up to `pull` m/s and slowed by `slow`.
 * States: 'fly' → 'pull'.
 */
registerKind('gravityPull', {
  activate(sys, user, def) {
    const p = def.params;
    sys.throwFrom(user, def, 'gravityPull', p.speed, p.lob, {
      radius: 0.15, life: p.fuse + p.duration, state: 'fly',
      data: { fuse: p.fuse, radius: p.radius, pull: p.pull, duration: p.duration, slow: p.slow },
      shape: { type: 'orb', color: def.color, opacity: 1, size: { x: 0.35, y: 0.35, z: 0.35 }, glow: true, trail: 'glow' },
    });
    return true;
  },
  update(sys, e, dt) {
    const d = e.data;
    if (e.state === 'fly') {
      const r = sys.stepProjectile(e, dt, ABILITY_TUNING.gravity, 0.3);
      if (r === 'bounce') sys.emit(e.ownerId, e.abilityId, 'bounce', e.pos);
      if (e.age < d.fuse) return;
      e.state = 'pull';
      e.vel.x = e.vel.y = e.vel.z = 0;
      e.pos.y = sys.groundY(e.pos) + 0.05;
      e.life = e.age + d.duration;
      e.radius = d.radius;
      e.shape = { type: 'ring', color: '#a07bff', opacity: 0.9, size: { x: d.radius * 2, y: 0.05, z: 0 }, glow: true, pulse: 3, fx: 'vortex' };
      sys.emit(e.ownerId, e.abilityId, 'activate', e.pos);
      pullEnemies(sys, e, d.radius, d.pull, d.slow, c => sys.emit(c.id, e.abilityId, 'hit', c.pos));
      return;
    }
    pullEnemies(sys, e, d.radius, d.pull, d.slow);
  },
  botUse(sys, bot, def, s) {
    if (!s.live || sys.rng() > 0.3) return false;
    const target = s.enemy ? s.enemy.pos : s.lastEnemyPos;
    if (!target) return false;
    const dist = flatDist(bot.pos, target);
    if (dist < 6 || dist > 22) return false;
    sys.lookAt(bot, { x: target.x, y: target.y + 0.5, z: target.z });
    return sys.activate(bot, def.slot) === 'ok';
  },
});

/**
 * Finds a standing spot for a body on the segment from `from` (feet) to `to`
 * (aimed point), searching back from `to`: the body must not overlap walls and
 * must stand on ground. Returns false if none (writes the spot into `out`).
 */
function blinkSpot(sys: AbilitySystem, from: V3, to: V3, out: V3): boolean {
  const steps = 24;
  const r = MOVEMENT.radius + 0.02;
  const top = Math.max(from.y, to.y) + 0.5;
  for (let i = 0; i <= steps; i++) {
    const k = 1 - i / steps;
    tmpA.x = from.x + (to.x - from.x) * k;
    tmpA.z = from.z + (to.z - from.z) * k;
    tmpA.y = top;
    const gy = sys.groundY(tmpA, 30);
    if (gy === tmpA.y) continue; // no floor below
    tmpA.y = gy + 0.01;
    if (sys.world.overlapsAt(tmpA, r, MOVEMENT.standHeight)) continue;
    out.x = tmpA.x; out.y = tmpA.y; out.z = tmpA.z;
    return true;
  }
  return false;
}

/**
 * Phase Step: marks the aimed point (within `range`); after `windup` s the
 * user blinks there, landing on the ground and never inside a wall (the spot
 * is stepped back along the line toward the user if needed). States:
 * 'windup' → 'done' (short after-flash at the destination).
 */
registerKind('phaseStep', {
  activate(sys, user, def) {
    const p = def.params;
    const aim = sys.aimPoint(user, p.range, { x: 0, y: 0, z: 0 });
    const dest = { x: 0, y: 0, z: 0 };
    if (!blinkSpot(sys, user.pos, aim, dest) || flatDist(dest, user.pos) < 1) return false;
    sys.spawn(user, 'phaseStep', def.id, { x: dest.x, y: dest.y + 0.05, z: dest.z }, {
      life: p.windup + 0.3, state: 'windup', data: { windup: p.windup, ax: aim.x, ay: aim.y, az: aim.z },
      shape: { type: 'ring', color: def.color, opacity: 0.9, size: { x: 1.2, y: 0.05, z: 0 }, glow: true, pulse: 4 },
    });
    return true;
  },
  update(sys, e) {
    if (e.state !== 'windup' || e.age < e.data.windup) return;
    e.state = 'done';
    const user = sys.byId(e.ownerId);
    if (!user || !user.alive) { e.dead = true; return; }
    // Re-check the spot: walls (e.g. ability walls) may have appeared during the windup.
    tmpB.x = e.data.ax; tmpB.y = e.data.ay; tmpB.z = e.data.az;
    if (!blinkSpot(sys, user.pos, tmpB, e.pos)) { e.dead = true; sys.emit(e.ownerId, e.abilityId, 'deny', user.pos); return; }
    sys.emit(user.id, e.abilityId, 'activate', user.pos);
    const b = user.mover.body;
    b.pos.x = e.pos.x; b.pos.y = e.pos.y; b.pos.z = e.pos.z;
    b.vel.x = b.vel.y = b.vel.z = 0;
    b.grounded = false;
    e.pos.y += 0.05;
    e.shape = { type: 'cylinder', color: '#d6c8ff', opacity: 0.6, size: { x: 0.9, y: 2, z: 0.9 }, glow: true };
    sys.emit(user.id, e.abilityId, 'impact', e.pos);
  },
  botUse(sys, bot, def, s) {
    if (!s.live) return false;
    // Hurt in a duel: blink out to the side/back to break line of sight.
    if (s.enemy && s.hp < 50 && sys.rng() < 0.35) {
      bot.yaw += Math.PI + (sys.rng() < 0.5 ? 0.9 : -0.9);
      bot.pitch = -0.15;
      return sys.activate(bot, def.slot) === 'ok';
    }
    // Executing: blink onto the site to take space.
    if (s.side === 'attackers' && s.executing && !s.enemy && s.sitePos && sys.rng() < 0.15) {
      const d = flatDist(bot.pos, s.sitePos);
      if (d < 6 || d > 20) return false;
      sys.lookAt(bot, s.sitePos);
      return sys.activate(bot, def.slot) === 'ok';
    }
    return false;
  },
});

/**
 * Cataclysm (ultimate): a gravity well collapses on the ground at the aim
 * point (within `range`). For `duration` s enemies within `radius` (line of
 * sight to the centre) are pulled in at up to `pull` m/s, slowed by `slow`
 * and take `dps` damage per second, applied every `tick` s.
 */
registerKind('cataclysm', {
  activate(sys, user, def) {
    const p = def.params;
    const at = sys.aimPoint(user, p.range, { x: 0, y: 0, z: 0 });
    at.y = sys.groundY({ x: at.x, y: at.y + 0.3, z: at.z }) + 0.05;
    sys.spawn(user, 'cataclysm', def.id, at, {
      radius: p.radius, life: p.duration,
      data: { radius: p.radius, pull: p.pull, slow: p.slow, dmg: p.dps * p.tick, tick: p.tick, next: p.tick },
      shape: { type: 'ring', color: def.color, opacity: 0.95, size: { x: p.radius * 2, y: 0.05, z: 0 }, glow: true, pulse: 1.5, fx: 'vortex' },
    });
    sys.emit(user.id, def.id, 'activate', at);
    return true;
  },
  update(sys, e) {
    const d = e.data;
    if (e.age < d.next) { pullEnemies(sys, e, d.radius, d.pull, d.slow); return; }
    d.next += d.tick;
    pullEnemies(sys, e, d.radius, d.pull, d.slow, c => {
      sys.damage(e.ownerId, c, d.dmg, e.abilityId);
      sys.emit(c.id, e.abilityId, 'hit', c.pos);
    });
  },
  botUse(sys, bot, def, s) {
    if (!s.live || sys.rng() > 0.4) return false;
    let target: V3 | null = null;
    if (s.enemy && knownEnemiesNear(sys, bot, s.enemy.pos, def.params.radius) >= 2) target = s.enemy.pos;
    else if (s.side === 'defenders' && s.spikePlanted && flatDist(bot.pos, s.spikePos) < def.params.range * 0.8 && eyeSees(sys, bot, { x: s.spikePos.x, y: s.spikePos.y + 0.5, z: s.spikePos.z })) target = s.spikePos;
    if (!target) return false;
    sys.lookAt(bot, target);
    return sys.activate(bot, def.slot) === 'ok';
  },
});
