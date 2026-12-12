/**
 * Movement abilities: Grapple Hook (Phantom) and Launch Pad (Rift).
 * See data/agents/phantom.ts and data/agents/rift.ts for their tuning.
 */
import { registerKind } from '../registry';
import { MASK } from '../../physics/CollisionWorld';
import { beamPose } from './common';
import type { AbilityEntity } from '../types';
import type { Combatant } from '../../entities/Combatant';
import type { V3 } from '../../utils/math';
import type { BotSituation } from '../types';

/** Bots use a movement ability to escape only below this much health. */
const BOT_ESCAPE_HP = 50;
/** A grapple escape must carry the bot at least this far. */
const BOT_GRAPPLE_MIN = 8;
/** Yaw offsets (radians) from straight-away-from-the-enemy that a bot tries. */
const BOT_ESCAPE_YAWS = [0, 0.6, -0.6, 1.2, -1.2];

/** Yaw that faces directly away from the visible enemy, or null when not fleeing. */
function escapeYaw(bot: Combatant, s: BotSituation): number | null {
  if (!s.live || !s.enemy || s.hp > BOT_ESCAPE_HP) return null;
  const ax = bot.pos.x - s.enemy.pos.x, az = bot.pos.z - s.enemy.pos.z;
  return Math.atan2(-ax, -az);
}

const eye: V3 = { x: 0, y: 0, z: 0 };
const dir: V3 = { x: 0, y: 0, z: 0 };

/** Updates a rope beam from the user's chest to the hook point. */
function poseRope(e: AbilityEntity, user: Combatant): void {
  const sx = user.pos.x, sy = user.pos.y + 1.3, sz = user.pos.z;
  const tx = e.data.tx, ty = e.data.ty, tz = e.data.tz;
  e.pos.x = (sx + tx) / 2; e.pos.y = (sy + ty) / 2; e.pos.z = (sz + tz) / 2;
  if (!e.shape) return;
  const pose = beamPose(sx, sy, sz, tx, ty, tz);
  e.shape.yaw = pose.yaw; e.shape.pitch = pose.pitch;
  e.shape.size.x = Math.max(0.1, Math.hypot(tx - sx, ty - sy, tz - sz));
}

/**
 * Grapple Hook: fires a line along the crosshair; if it catches geometry within
 * `range`, the user is reeled toward the hook point at `pull` m/s for up to
 * `maxTime` seconds, ending in a small hop (`hop` m/s up) so ledges can be
 * vaulted. Nothing within range: refused (the charge is kept).
 */
registerKind('grappleHook', {
  activate(sys, user, def) {
    const p = def.params;
    sys.aim(user, eye, dir);
    const hit = sys.world.raycast(eye, dir, p.range, MASK.MOVE);
    if (!hit) return false;
    const t = { x: eye.x + dir.x * hit.distance, y: eye.y + dir.y * hit.distance, z: eye.z + dir.z * hit.distance };
    const e = sys.spawn(user, 'grappleHook', def.id, t, {
      radius: 0.05, life: p.maxTime, state: 'pull',
      data: { tx: t.x, ty: t.y, tz: t.z, pull: p.pull, hop: p.hop },
      shape: { type: 'beam', color: def.color, opacity: 0.95, glow: true, size: { x: 1, y: 0.05, z: 0.05 }, fx: 'rope' },
    });
    poseRope(e, user);
    sys.emit(user.id, def.id, 'activate', user.pos);
    sys.emit(user.id, def.id, 'impact', t);
    return true;
  },
  update(sys, e) {
    const user = sys.byId(e.ownerId);
    if (!user || !user.alive) { e.dead = true; return; }
    const d = e.data;
    const dx = d.tx - user.pos.x, dy = d.ty - (user.pos.y + 1), dz = d.tz - user.pos.z;
    const dist = Math.hypot(dx, dy, dz);
    // Arrived (or out of time next tick): let go with a hop over the lip.
    if (dist < 1.6 || e.age + 1 / 30 >= e.life) {
      const v = user.mover.body.vel;
      user.status.applyMove(0.05, v.x * 0.6, v.z * 0.6, d.hop);
      e.dead = true;
      return;
    }
    user.status.applyMove(0.1, (dx / dist) * d.pull, (dz / dist) * d.pull, (dy / dist) * d.pull);
    poseRope(e, user);
  },
  botUse(sys, bot, def, s) {
    // Hurt in a fight: hook something behind and get out of the line of fire.
    const away = escapeYaw(bot, s);
    if (away === null || sys.rng() > 0.5) return false;
    const pitch = 0.06; // near-level: catches walls, not the sky over them
    bot.eye(eye);
    for (const off of BOT_ESCAPE_YAWS) {
      const yaw = away + off;
      dir.x = -Math.sin(yaw) * Math.cos(pitch); dir.y = Math.sin(pitch); dir.z = -Math.cos(yaw) * Math.cos(pitch);
      const hit = sys.world.raycast(eye, dir, def.params.range, MASK.MOVE);
      if (!hit || hit.distance < BOT_GRAPPLE_MIN) continue;
      bot.yaw = yaw; bot.pitch = pitch;
      return sys.activate(bot, def.slot) === 'ok';
    }
    return false;
  },
});

/** Seconds before the same combatant can be launched by the same pad again. */
const LAUNCH_GAP = 0.6;

/**
 * Launch Pad: drops a pad at the aim point (or as far as `range` along the
 * floor). Anyone who steps on it, friend or foe, is thrown `up` m/s upward and
 * `push` m/s along the way they were moving (the pad's facing when standing
 * still). Lasts `duration` seconds.
 */
registerKind('launchPad', {
  activate(sys, user, def) {
    const p = def.params;
    const at = sys.aimPoint(user, p.range, { x: 0, y: 0, z: 0 });
    at.y = sys.groundY({ x: at.x, y: at.y + 0.5, z: at.z }, 8);
    const fx = -Math.sin(user.yaw), fz = -Math.cos(user.yaw);
    sys.spawn(user, 'launchPad', def.id, at, {
      radius: p.radius, life: p.duration, state: 'ready',
      data: { up: p.up, push: p.push, fx, fz, radius: p.radius },
      shape: { type: 'cylinder', color: def.color, opacity: 0.95, glow: true, pulse: 2, size: { x: p.radius * 2, y: 0.12, z: p.radius * 2 }, fx: 'pad' },
    });
    sys.emit(user.id, def.id, 'activate', at);
    return true;
  },
  update(sys, e) {
    const d = e.data;
    for (const c of sys.combatants()) {
      // One launch per touch: `l<id>` is the pad age at that combatant's last launch.
      const key = `l${c.id}`;
      if (!c.alive || (d[key] !== undefined && e.age - d[key] < LAUNCH_GAP)) continue;
      const dx = c.pos.x - e.pos.x, dz = c.pos.z - e.pos.z;
      if (dx * dx + dz * dz > d.radius * d.radius || Math.abs(c.pos.y - e.pos.y) > 0.4) continue;
      const v = c.mover.body.vel, sp = Math.hypot(v.x, v.z);
      const hx = sp > 1 ? v.x / sp : d.fx, hz = sp > 1 ? v.z / sp : d.fz;
      c.status.applyMove(0.25, hx * d.push, hz * d.push, d.up);
      d[key] = e.age;
      sys.emit(c.id, e.abilityId, 'hit', c.pos);
    }
  },
  botUse(sys, bot, def, s) {
    // Hurt in a fight: drop a pad underfoot, facing away, and get thrown clear.
    const away = escapeYaw(bot, s);
    if (away === null || sys.rng() > 0.5) return false;
    bot.yaw = away;
    sys.lookAt(bot, { x: bot.pos.x - Math.sin(away) * 0.5, y: bot.pos.y, z: bot.pos.z - Math.cos(away) * 0.5 });
    return sys.activate(bot, def.slot) === 'ok';
  },
});
