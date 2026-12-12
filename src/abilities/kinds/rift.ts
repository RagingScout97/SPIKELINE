/** Rift (Initiator) behaviours: Breach Wave, Seeker, Earthbreaker (see data/agents/rift.ts; Launch Pad lives in movers.ts). */
import { registerKind } from '../registry';
import type { AbilitySystem } from '../AbilitySystem';
import type { AbilityDef, AbilityEntity } from '../types';
import type { Combatant } from '../../entities/Combatant';
import type { V3 } from '../../utils/math';
import { MASK } from '../../physics/CollisionWorld';
import { beamHits, eyeSees, flatDist } from './common';

const tmpA: V3 = { x: 0, y: 0, z: 0 };
const tmpB: V3 = { x: 0, y: 0, z: 0 };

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

// ---------------------------------------------------------------- rectangle waves

/**
 * Spawns a wave: a wide 3D beam from the user's eye along their full aim
 * (yaw and pitch), `length` long and `width` wide (a flat-ended capsule of
 * radius width/2). It shows as a faint telegraph slab for `delay` s, then
 * triggers once through walls and flashes briefly. Data: ox/oy/oz origin,
 * dx/dy/dz direction, len, w, delay, plus `extra`.
 */
function spawnWave(sys: AbilitySystem, user: Combatant, def: AbilityDef, kind: string, extra: Record<string, number>): AbilityEntity {
  const p = def.params;
  sys.aim(user, tmpA, tmpB);
  const o = tmpA, d = tmpB;
  const centre = { x: o.x + d.x * p.length / 2, y: o.y + d.y * p.length / 2, z: o.z + d.z * p.length / 2 };
  sys.emit(user.id, def.id, 'activate', user.pos);
  return sys.spawn(user, kind, def.id, centre, {
    life: p.delay + 0.35, state: 'charge', radius: p.length / 2,
    data: { ox: o.x, oy: o.y, oz: o.z, dx: d.x, dy: d.y, dz: d.z, len: p.length, w: p.width, delay: p.delay, ...extra },
    shape: { type: 'box', color: def.color, opacity: 0.25, size: { x: p.width, y: 0.1, z: p.length }, glow: true, yaw: user.yaw, pitch: Math.asin(Math.max(-1, Math.min(1, d.y))), pulse: 2, fx: 'wave' },
  });
}

const waveO: V3 = { x: 0, y: 0, z: 0 };
const waveD: V3 = { x: 0, y: 0, z: 0 };

/** Steps a wave entity; on trigger calls `hit` for each enemy its beam touches. Returns true on the trigger frame. */
function stepWave(sys: AbilitySystem, e: AbilityEntity, hit: (c: Combatant) => void): boolean {
  const d = e.data;
  if (e.state !== 'charge') {
    if (e.shape) e.shape.opacity = 0.75 * Math.max(0, (e.life - e.age) / 0.35);
    return false;
  }
  // Telegraph brightens as the wave builds.
  if (e.shape) e.shape.opacity = 0.15 + 0.35 * Math.min(1, e.age / d.delay);
  if (e.age < d.delay) return false;
  e.state = 'done';
  sys.emit(e.ownerId, e.abilityId, 'impact', e.pos);
  waveO.x = d.ox; waveO.y = d.oy; waveO.z = d.oz;
  waveD.x = d.dx; waveD.y = d.dy; waveD.z = d.dz;
  for (const h of beamHits(sys, waveO, waveD, d.len, d.w / 2, { squad: e.squad, throughWalls: true })) {
    hit(h.c);
    sys.emit(h.c.id, e.abilityId, 'hit', h.c.pos);
  }
  if (e.shape) { e.shape.size.y = 2.2; e.shape.opacity = 0.75; e.shape.pulse = 0; }
  return true;
}

/** True if a known/likely enemy spot lies in the bot's forward rectangle when it turns toward it. */
function waveTarget(bot: Combatant, s: { enemy: Combatant | null; lastEnemyPos: V3 | null; side: string; executing: boolean; sitePos: V3 | null }, length: number): V3 | null {
  if (s.lastEnemyPos && !s.enemy && flatDist(bot.pos, s.lastEnemyPos) < length * 0.9) return s.lastEnemyPos;
  if (s.side === 'attackers' && s.executing && s.sitePos && !s.enemy) {
    const d = flatDist(bot.pos, s.sitePos);
    if (d > 6 && d < length * 0.9) return s.sitePos;
  }
  return null;
}

/**
 * Breach Wave: after `delay` s, a `length` × `width` beam along the user's
 * aim (pitch included) passes through walls and blinds every enemy in it for `blind` s.
 */
registerKind('breachWave', {
  activate(sys, user, def) {
    spawnWave(sys, user, def, 'breachWave', { blind: def.params.blind });
    return true;
  },
  update(sys, e) {
    const blind = e.data.blind;
    if (e.state === 'charge' && e.age >= e.data.delay) stepWave(sys, e, c => c.status.applyBlind(blind));
    else stepWave(sys, e, noop);
  },
  botUse(sys, bot, def, s) {
    if (!s.live || sys.rng() > 0.3) return false;
    const t = waveTarget(bot, s, def.params.length);
    if (!t) return false;
    sys.lookAt(bot, { x: t.x, y: t.y + 1.2, z: t.z }); // waves follow pitch: aim at chest height
    return sys.activate(bot, def.slot) === 'ok';
  },
});

function noop(): void { /* no hit during charge */ }

// ---------------------------------------------------------------- seeker

const SEEK_HALF = 0.25;

/** Nearest living enemy of `e` within `range` that the seeker can see (walls + smoke), or null. */
function seekTarget(sys: AbilitySystem, e: AbilityEntity, range: number): Combatant | null {
  let best: Combatant | null = null, bestD = range;
  for (const c of sys.combatants()) {
    if (!c.alive || c.squad === e.squad) continue;
    chest(c, tmpA);
    const d = Math.hypot(tmpA.x - e.pos.x, tmpA.y - e.pos.y, tmpA.z - e.pos.z);
    if (d < bestD && sys.canSee(e.pos, tmpA)) { best = c; bestD = d; }
  }
  return best;
}

/**
 * Seeker: slow drone released forward. Each frame it steers (at `turn` rad/s)
 * toward the nearest visible enemy within `seekRange`, bouncing off walls.
 * On contact it nearsights that enemy for `nearsight` s and is spent. It has
 * `hp` and a small bullet collider, so it can be shot down.
 */
registerKind('seeker', {
  activate(sys, user, def) {
    const p = def.params;
    const dx = -Math.sin(user.yaw), dz = -Math.cos(user.yaw);
    const start = { x: user.pos.x + dx * 0.6, y: user.pos.y + 1.1, z: user.pos.z + dz * 0.6 };
    const e = sys.spawn(user, 'seeker', def.id, start, {
      vel: { x: dx * p.speed, y: 0, z: dz * p.speed }, radius: SEEK_HALF, life: p.life, state: 'seek', hp: p.hp,
      data: { speed: p.speed, range: p.seekRange, nearsight: p.nearsight, turn: p.turnRate, target: -1 },
      shape: { type: 'orb', color: def.color, opacity: 1, size: { x: 0.45, y: 0.45, z: 0.45 }, glow: true, pulse: 3, fx: 'seeker', trail: 'glow' },
    });
    sys.addCollider(e, { x: start.x - SEEK_HALF, y: start.y - SEEK_HALF, z: start.z - SEEK_HALF },
      { x: start.x + SEEK_HALF, y: start.y + SEEK_HALF, z: start.z + SEEK_HALF }, MASK.BULLET);
    sys.emit(user.id, def.id, 'activate', start);
    return true;
  },
  update(sys, e, dt) {
    const d = e.data, v = e.vel;
    const t = seekTarget(sys, e, d.range);
    d.target = t ? t.id : -1;
    if (t) {
      chest(t, tmpA);
      const tx = tmpA.x - e.pos.x, ty = tmpA.y - e.pos.y, tz = tmpA.z - e.pos.z;
      const dist = Math.hypot(tx, ty, tz);
      if (dist < 0.9) {
        t.status.nearsight = Math.max(t.status.nearsight, d.nearsight);
        sys.emit(t.id, e.abilityId, 'hit', t.pos);
        e.dead = true;
        sys.emit(e.ownerId, e.abilityId, 'expire', e.pos);
        return;
      }
      // Rotate the velocity toward the target at most turn·dt (blend + renormalise).
      const k = Math.min(1, d.turn * dt);
      v.x += (tx / dist * d.speed - v.x) * k;
      v.y += (ty / dist * d.speed - v.y) * k;
      v.z += (tz / dist * d.speed - v.z) * k;
    } else {
      v.y *= 0.9;
    }
    const sp = Math.hypot(v.x, v.y, v.z) || 1;
    v.x *= d.speed / sp; v.y *= d.speed / sp; v.z *= d.speed / sp;
    // Move against the movement geometry only (its own collider is bullet-only).
    const step = d.speed * dt;
    tmpB.x = v.x / d.speed; tmpB.y = v.y / d.speed; tmpB.z = v.z / d.speed;
    const hit = sys.world.raycast(e.pos, tmpB, step + SEEK_HALF, MASK.MOVE);
    if (hit) {
      const n = hit.normal, vn = v.x * n.x + v.y * n.y + v.z * n.z;
      v.x -= 2 * vn * n.x; v.y -= 2 * vn * n.y; v.z -= 2 * vn * n.z;
      sys.emit(e.ownerId, e.abilityId, 'bounce', e.pos);
    } else {
      e.pos.x += v.x * dt; e.pos.y += v.y * dt; e.pos.z += v.z * dt;
    }
    const b = e.colliders[0];
    if (b) {
      tmpA.x = e.pos.x - SEEK_HALF; tmpA.y = e.pos.y - SEEK_HALF; tmpA.z = e.pos.z - SEEK_HALF;
      tmpB.x = e.pos.x + SEEK_HALF; tmpB.y = e.pos.y + SEEK_HALF; tmpB.z = e.pos.z + SEEK_HALF;
      sys.moveCollider(b, tmpA, tmpB);
    }
  },
  botUse(sys, bot, def, s) {
    if (!s.live || s.enemy || sys.rng() > 0.3) return false;
    let target: V3 | null = null;
    if (s.lastEnemyPos && flatDist(bot.pos, s.lastEnemyPos) < def.params.seekRange) target = s.lastEnemyPos;
    else if (s.side === 'attackers' && s.executing && s.sitePos && flatDist(bot.pos, s.sitePos) < def.params.seekRange) target = s.sitePos;
    if (!target) return false;
    sys.lookAt(bot, target);
    return sys.activate(bot, def.slot) === 'ok';
  },
});

// ---------------------------------------------------------------- earthbreaker

/**
 * Earthbreaker (ultimate): a huge `length` × `width` beam along the
 * user's aim (pitch included); after `delay` s it erupts through walls, concussing enemies in
 * it for `concuss` s and knocking them up at `knockUp` m/s.
 */
registerKind('earthbreaker', {
  activate(sys, user, def) {
    spawnWave(sys, user, def, 'earthbreaker', { concuss: def.params.concuss, up: def.params.knockUp });
    return true;
  },
  update(sys, e) {
    const d = e.data;
    if (e.state === 'charge' && e.age >= d.delay) {
      stepWave(sys, e, c => {
        c.status.concuss = Math.max(c.status.concuss, d.concuss);
        c.status.applyMove(0.05, c.mover.body.vel.x, c.mover.body.vel.z, d.up);
      });
    } else stepWave(sys, e, noop);
  },
  botUse(sys, bot, def, s) {
    if (!s.live || sys.rng() > 0.4) return false;
    const p = def.params;
    let target: V3 | null = null;
    if (s.sitePos && flatDist(bot.pos, s.sitePos) < p.length * 0.8 && knownEnemiesNear(sys, bot, s.sitePos, p.width) >= 2) target = s.sitePos;
    else if (s.side === 'defenders' && s.spikePlanted && flatDist(bot.pos, s.spikePos) < p.length * 0.8 && flatDist(bot.pos, s.spikePos) > 5) target = s.spikePos;
    else if (s.enemy && s.enemyDist < p.length * 0.8 && knownEnemiesNear(sys, bot, s.enemy.pos, p.width / 2) >= 2) target = s.enemy.pos;
    if (!target) return false;
    sys.lookAt(bot, { x: target.x, y: target.y + 1.2, z: target.z }); // waves follow pitch: aim at chest height
    return sys.activate(bot, def.slot) === 'ok';
  },
});
