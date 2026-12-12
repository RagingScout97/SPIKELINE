/** Phantom (Duelist) behaviours: Flash Burst, Dash, Overdrive (see data/agents/phantom.ts; Grapple Hook lives in movers.ts). */
import { registerKind } from '../registry';
import { ABILITY_TUNING } from '../../data/abilities';
import { DEG, eyeSees, flatDist } from './common';
import type { AbilitySystem } from '../AbilitySystem';
import type { Combatant } from '../../entities/Combatant';
import type { V3 } from '../../utils/math';

/**
 * Flash Burst: a glowing, trailing projectile that bursts after `fuse`
 * seconds. For the last `windup` seconds it swells, pulses and whines (the
 * 'windup' phase) so anyone who sees or hears it can turn away. Blindness is
 * decided only at the pop: everyone with line of sight to the burst (smoke
 * blocks it) within `range` is blinded fully if looking within `fullAngleDeg`
 * of it, briefly if within `partialAngleDeg`, not at all if facing away. Like
 * any flash it hits the thrower and allies too (self-flash).
 */
registerKind('flashBurst', {
  activate(sys, user, def) {
    sys.throwFrom(user, def, 'flashBurst', def.params.speed, def.params.lob, {
      radius: 0.12, life: def.params.fuse, state: 'fly',
      data: { windup: def.params.windup, wound: 0, range: def.params.range, full: def.params.blindFull, partial: def.params.blindPartial, fa: def.params.fullAngleDeg, pa: def.params.partialAngleDeg },
      shape: { type: 'sphere', color: def.color, opacity: 1, size: { x: 0.22, y: 0.22, z: 0.22 }, glow: true, fx: 'flash', trail: 'glow', charge: 0 },
    });
    return true;
  },
  update(sys, e, dt) {
    if (e.state !== 'fly') return;
    const r = sys.stepProjectile(e, dt, ABILITY_TUNING.gravity, 0.45);
    if (r === 'bounce') sys.emit(e.ownerId, e.abilityId, 'bounce', e.pos);
    // Windup tell: the last `windup` seconds before the pop (life = fuse while flying).
    const wd = e.data;
    const wind = wd.windup > 0 ? Math.max(0, Math.min(1, 1 - (e.life - e.age - dt) / wd.windup)) : 0;
    if (wind > 0 && !wd.wound) { wd.wound = 1; sys.emit(e.ownerId, e.abilityId, 'windup', e.pos); }
    if (e.shape) { e.shape.charge = wind; e.shape.size.x = e.shape.size.y = e.shape.size.z = 0.22 * (1 + 0.9 * wind); }
    if (e.age + dt < e.life) return;
    // Burst.
    e.state = 'burst';
    sys.emit(e.ownerId, e.abilityId, 'impact', e.pos);
    const d = e.data;
    const eye = { x: 0, y: 0, z: 0 };
    for (const c of sys.combatants()) {
      // Bots "turn away" from their own flash (botUse marks it); players do not.
      if (!c.alive || (d.ownerSafe && c.id === e.ownerId)) continue;
      c.eye(eye);
      const dist = Math.hypot(eye.x - e.pos.x, eye.y - e.pos.y, eye.z - e.pos.z);
      if (dist > d.range || !sys.canSee(eye, e.pos)) continue;
      const ang = sys.angleTo(c, e.pos);
      if (ang <= d.fa * DEG) c.status.applyBlind(d.full);
      else if (ang <= d.pa * DEG) c.status.applyBlind(d.partial);
      else continue;
      sys.emit(c.id, e.abilityId, 'hit', c.pos);
    }
    // Brief bright flare for rendering, then gone.
    e.life = e.age + 0.3;
    e.shape = { type: 'sphere', color: '#ffffff', opacity: 0.9, size: { x: 1.6, y: 1.6, z: 1.6 }, glow: true, fx: 'flare' };
  },
  botUse(sys, bot, def, s) {
    // Flash a known-but-unseen enemy position before peeking it.
    if (!s.live || s.enemy || !s.lastEnemyPos) return false;
    const d = flatDist(bot.pos, s.lastEnemyPos);
    if (d < 6 || d > 25 || sys.rng() > 0.4) return false;
    sys.lookAt(bot, { x: s.lastEnemyPos.x, y: s.lastEnemyPos.y + 3, z: s.lastEnemyPos.z });
    if (sys.activate(bot, def.slot) !== 'ok') return false;
    const flash = sys.entities.findLast(e => e.kind === 'flashBurst' && e.ownerId === bot.id);
    if (flash) flash.data.ownerSafe = 1;
    return true;
  },
});

/**
 * Dash: burst of speed in the current movement direction (or forward when
 * standing still) for `time` seconds.
 */
registerKind('dash', {
  activate(sys, user, def) {
    const v = user.mover.body.vel;
    let dx = v.x, dz = v.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.5) { dx = -Math.sin(user.yaw); dz = -Math.cos(user.yaw); } else { dx /= len; dz /= len; }
    user.status.applyMove(def.params.time, dx * def.params.speed, dz * def.params.speed);
    sys.emit(user.id, def.id, 'activate', user.pos);
    return true;
  },
  botUse(sys, bot, def, s) {
    // Break the enemy's aim when hurt mid-fight: dash sideways.
    if (!s.live || !s.enemy || s.hp > 60 || s.enemyDist > 25 || sys.rng() > 0.5) return false;
    const side = sys.rng() < 0.5 ? 1 : -1;
    const fx = -Math.sin(bot.yaw), fz = -Math.cos(bot.yaw);
    bot.mover.body.vel.x = -fz * side * 3; bot.mover.body.vel.z = fx * side * 3;
    return sys.activate(bot, def.slot) === 'ok';
  },
});

/** Enemies of `bot` within `range` of `p` that the bot can currently see or that are revealed. */
function knownEnemiesNear(sys: AbilitySystem, bot: Combatant, p: V3, range: number): number {
  let n = 0;
  for (const c of sys.combatants()) {
    if (!c.alive || c.squad === bot.squad || flatDist(c.pos, p) > range) continue;
    if (c.status.reveal > 0) { n++; continue; }
    tmpChest.x = c.pos.x; tmpChest.y = c.pos.y + 1.2; tmpChest.z = c.pos.z;
    if (eyeSees(sys, bot, tmpChest)) n++;
  }
  return n;
}
const tmpChest: V3 = { x: 0, y: 0, z: 0 };

/**
 * Overdrive (ultimate): for `duration` seconds the user gets haste, fire-rate
 * and damage reduction; every kill made during it heals `healOnKill`. Kills
 * are detected by watching `owner.kills` grow against a snapshot. Ends early
 * if the user dies. The entity is an aura ring that follows the user.
 */
registerKind('overdrive', {
  activate(sys, user, def) {
    const p = def.params;
    user.status.applyHaste(p.duration, p.haste);
    user.status.applyFireRate(p.duration, p.fireRate);
    user.status.applyDamageReduction(p.duration, p.dmgReduce);
    sys.spawn(user, 'overdrive', def.id, user.pos, {
      radius: 0.8, life: p.duration, data: { kills: user.kills, heal: p.healOnKill },
      shape: { type: 'ring', color: def.color, opacity: 0.85, size: { x: 1.4, y: 0.05, z: 0 }, glow: true, pulse: 2 },
    });
    sys.emit(user.id, def.id, 'activate', user.pos);
    return true;
  },
  update(sys, e) {
    const owner = sys.byId(e.ownerId);
    if (!owner || !owner.alive) { e.dead = true; sys.emit(e.ownerId, e.abilityId, 'expire', e.pos); return; }
    e.pos.x = owner.pos.x; e.pos.y = owner.pos.y + 0.05; e.pos.z = owner.pos.z;
    const gained = owner.kills - e.data.kills;
    if (gained > 0) {
      e.data.kills = owner.kills;
      owner.health.heal(gained * e.data.heal);
      sys.emit(owner.id, e.abilityId, 'hit', owner.pos);
    }
  },
  botUse(sys, bot, def, s) {
    if (!s.live || s.hp < 40 || sys.rng() > 0.4) return false;
    const fight = s.enemy !== null && s.enemyDist < 30;
    const site = s.sitePos && flatDist(bot.pos, s.sitePos) < 30 && knownEnemiesNear(sys, bot, s.sitePos, 25) >= 2;
    const retake = s.side === 'defenders' && s.spikePlanted && flatDist(bot.pos, s.spikePos) < 30;
    if (!fight && !site && !retake) return false;
    return sys.activate(bot, def.slot) === 'ok';
  },
});
