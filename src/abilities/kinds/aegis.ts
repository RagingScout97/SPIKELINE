/** Aegis (Sentinel) behaviours: Barrier Wall, Healing Pulse, Defensive Sensor, Fortress (see data/agents/aegis.ts). */
import { registerKind } from '../registry';
import { MASK } from '../../physics/CollisionWorld';
import type { V3 } from '../../utils/math';
import { flatDist } from './common';

const tmpE: V3 = { x: 0, y: 0, z: 0 };
const tmpD: V3 = { x: 0, y: 0, z: 0 };
const tmpP: V3 = { x: 0, y: 0, z: 0 };

/**
 * Barrier Wall: a solid wall `distance` m in front of the user, perpendicular
 * to the view (width × height × thickness). The rotated wall is approximated
 * by several axis-aligned colliders (mask ALL) that share the entity's hp, so
 * it blocks movement, bullets and vision. Destroyed at 0 hp or after `duration`.
 */
registerKind('barrierWall', {
  activate(sys, user, def) {
    const p = def.params;
    const fx = -Math.sin(user.yaw), fz = -Math.cos(user.yaw);
    // Don't push the wall through world geometry: stop it short of a closer wall.
    user.eye(tmpE);
    tmpD.x = fx; tmpD.y = 0; tmpD.z = fz;
    const hit = sys.world.raycast(tmpE, tmpD, p.distance + p.thickness, MASK.MOVE);
    const dist = hit ? hit.distance - p.thickness : p.distance;
    if (dist < 1) return false; // no room: refuse, keep the charge
    const cx = user.pos.x + fx * dist, cz = user.pos.z + fz * dist;
    tmpP.x = cx; tmpP.y = user.pos.y + 1.5; tmpP.z = cz;
    const base = sys.groundY(tmpP, 6);
    const e = sys.spawn(user, 'barrierWall', def.id, { x: cx, y: base + p.height / 2, z: cz }, {
      radius: p.width / 2, life: p.duration, hp: p.hp, state: 'up',
      data: { hp0: p.hp },
      shape: { type: 'box', color: def.color, opacity: 0.95, size: { x: p.width, y: p.height, z: p.thickness }, yaw: user.yaw },
    });
    // Wall runs along "right" = (cos yaw, −sin yaw); split into axis-aligned slabs.
    const rx = Math.cos(user.yaw), rz = -Math.sin(user.yaw);
    const diag = Math.abs(rx * rz); // 0 when axis-aligned, 0.5 at 45°
    const n = diag < 0.02 ? 1 : Math.min(16, Math.ceil(p.width * diag * 2 / Math.max(0.2, p.thickness * 0.5)) + 1);
    const seg = p.width / n, ht = p.thickness / 2;
    for (let i = 0; i < n; i++) {
      const a = -p.width / 2 + seg * i, b = a + seg;
      const x0 = cx + rx * a, z0 = cz + rz * a, x1 = cx + rx * b, z1 = cz + rz * b;
      sys.addCollider(e,
        { x: Math.min(x0, x1) - ht, y: base, z: Math.min(z0, z1) - ht },
        { x: Math.max(x0, x1) + ht, y: base + p.height, z: Math.max(z0, z1) + ht }, MASK.ALL);
    }
    sys.emit(user.id, def.id, 'activate', e.pos);
    return true;
  },
  update(_sys, e) {
    // Darken as it takes damage (the shape object is reused, no allocation).
    if (e.shape) e.shape.opacity = 0.72 + 0.23 * Math.max(0, e.hp / e.data.hp0);
  },
  botUse(sys, bot, def, s) {
    // Block a close enemy's line of fire (or a known push) with a wall.
    if (!s.live) return false;
    const target = s.enemy && s.enemyDist < 18 ? s.enemy.pos : (!s.enemy && s.lastEnemyPos && flatDist(bot.pos, s.lastEnemyPos) < 14 ? s.lastEnemyPos : null);
    if (!target || sys.rng() > (s.enemy ? 0.25 : 0.1)) return false;
    sys.lookAt(bot, { x: target.x, y: target.y + 1.4, z: target.z });
    return sys.activate(bot, def.slot) === 'ok';
  },
});

/**
 * Healing Pulse: a ring centred on the user (follows them) that heals the user
 * and allies inside `radius`, `total` HP over `duration` seconds.
 */
registerKind('healingPulse', {
  activate(sys, user, def) {
    const p = def.params;
    const e = sys.spawn(user, 'healingPulse', def.id, user.pos, {
      radius: p.radius, life: p.duration, state: 'heal',
      data: { rate: p.total / p.duration, acc: 0, lastHit: -10 },
      shape: { type: 'ring', color: def.color, opacity: 0.7, size: { x: p.radius * 2, y: 0.05, z: 0 }, glow: true, pulse: 3 },
    });
    sys.emit(user.id, def.id, 'activate', e.pos);
    return true;
  },
  update(sys, e, dt) {
    const owner = sys.byId(e.ownerId);
    if (owner && owner.alive) { e.pos.x = owner.pos.x; e.pos.y = owner.pos.y + 0.05; e.pos.z = owner.pos.z; }
    // Heal in whole HP steps so health stays integral.
    const d = e.data;
    d.acc += d.rate * dt;
    const step = Math.floor(d.acc);
    if (step < 1) return;
    d.acc -= step;
    const r2 = e.radius * e.radius;
    const announce = e.age - d.lastHit >= 1; // 'hit' events at most once a second
    if (announce) d.lastHit = e.age;
    for (const c of sys.combatants()) {
      if (!c.alive || c.squad !== e.squad) continue;
      const dx = c.pos.x - e.pos.x, dz = c.pos.z - e.pos.z;
      if (dx * dx + dz * dz > r2 || Math.abs(c.pos.y - e.pos.y) > 3) continue;
      if (c.health.heal(step) > 0 && announce) sys.emit(c.id, e.abilityId, 'hit', c.pos);
    }
  },
  botUse(sys, bot, def, s) {
    if (!s.live) return false;
    let hurtAllies = 0;
    for (const c of sys.combatants()) {
      if (!c.alive || c.squad !== bot.squad || c === bot) continue;
      if (c.health.hp < 70 && flatDist(c.pos, bot.pos) < def.params.radius) hurtAllies++;
    }
    const want = s.hp < 60 || hurtAllies > 0;
    // Heal out of a fight when possible; under pressure only when badly hurt.
    if (!want || (s.enemy && s.hp > 35) || sys.rng() > 0.4) return false;
    return sys.activate(bot, def.slot) === 'ok';
  },
});

/**
 * Defensive Sensor: placed on the floor up to `range` m in front of the user.
 * Enemies within `radius` that it can see are revealed for `reveal` s; it
 * re-triggers at most every `cooldown` s. Can be shot (hp). Lasts the round.
 */
registerKind('defensiveSensor', {
  activate(sys, user, def) {
    const p = def.params;
    sys.aimPoint(user, p.range, tmpP);
    // Pull back a little towards the user and drop onto the floor.
    const dx = tmpP.x - user.pos.x, dz = tmpP.z - user.pos.z, len = Math.hypot(dx, dz);
    if (len > 0.5) { tmpP.x -= dx / len * 0.3; tmpP.z -= dz / len * 0.3; }
    tmpP.y = Math.max(tmpP.y, user.pos.y + 0.5);
    const gy = sys.groundY(tmpP, 8);
    const e = sys.spawn(user, 'defensiveSensor', def.id, { x: tmpP.x, y: gy + 0.15, z: tmpP.z }, {
      radius: p.radius, life: Infinity, hp: p.hp, state: 'idle',
      data: { radius: p.radius, reveal: p.reveal, cooldown: p.cooldown, ready: 0.5, flash: -10 },
      shape: { type: 'cylinder', color: '#ffd166', opacity: 0.35, size: { x: 0.3, y: 0.3, z: 0.3 }, glow: true, pulse: 1 },
    });
    sys.addCollider(e, { x: e.pos.x - 0.2, y: gy, z: e.pos.z - 0.2 }, { x: e.pos.x + 0.2, y: gy + 0.35, z: e.pos.z + 0.2 }, MASK.BULLET);
    sys.emit(user.id, def.id, 'activate', e.pos);
    return true;
  },
  update(sys, e) {
    const d = e.data;
    if (e.shape) e.shape.opacity = e.age - d.flash < 0.5 ? 0.9 : 0.35;
    if (e.age < d.ready) return;
    let hits = 0;
    for (const c of sys.combatants()) {
      if (!c.alive || c.squad === e.squad) continue;
      c.eye(tmpE);
      if (Math.hypot(tmpE.x - e.pos.x, tmpE.y - e.pos.y, tmpE.z - e.pos.z) > d.radius) continue;
      tmpP.x = e.pos.x; tmpP.y = e.pos.y + 0.25; tmpP.z = e.pos.z;
      if (!sys.canSee(tmpP, tmpE)) continue;
      c.status.reveal = Math.max(c.status.reveal, d.reveal);
      sys.emit(e.ownerId, e.abilityId, 'hit', c.pos);
      hits++;
    }
    if (hits > 0) {
      sys.emit(e.ownerId, e.abilityId, 'trigger', e.pos);
      d.ready = e.age + d.cooldown;
      d.flash = e.age;
    }
  },
  botUse(sys, bot, def, s) {
    // Defenders drop it on their site early; attackers guard the planted spike.
    if (!s.live || s.enemy) return false;
    const anchor = s.side === 'defenders' && !s.spikePlanted ? s.sitePos : (s.side === 'attackers' && s.spikePlanted ? s.spikePos : null);
    if (!anchor || flatDist(bot.pos, anchor) > 15 || sys.rng() > 0.2) return false;
    if (s.side === 'defenders' && s.timeLeft < 50) return false; // set up early only
    bot.pitch = -0.45; // aim at the floor ahead
    return sys.activate(bot, def.slot) === 'ok';
  },
});

/**
 * Fortress (ultimate): a dome at the user's position for `duration` s. Allies
 * inside take `dmgReduce` less damage; enemies inside are slowed by `slow`.
 * Short statuses are refreshed every frame while a combatant stays inside.
 */
registerKind('fortress', {
  activate(sys, user, def) {
    const p = def.params;
    const e = sys.spawn(user, 'fortress', def.id, { x: user.pos.x, y: user.pos.y, z: user.pos.z }, {
      radius: p.radius, life: p.duration, state: 'up',
      data: { dmgReduce: p.dmgReduce, slow: p.slow },
      shape: { type: 'sphere', color: def.color, opacity: 0.18, size: { x: p.radius * 2, y: p.radius * 2, z: p.radius * 2 }, glow: true, pulse: 0.5 },
    });
    sys.emit(user.id, def.id, 'activate', e.pos);
    return true;
  },
  update(sys, e) {
    const d = e.data, r2 = e.radius * e.radius;
    for (const c of sys.combatants()) {
      if (!c.alive) continue;
      const dx = c.pos.x - e.pos.x, dy = c.pos.y + 1 - e.pos.y, dz = c.pos.z - e.pos.z;
      if (dx * dx + dy * dy + dz * dz > r2) continue;
      if (c.squad === e.squad) c.status.applyDamageReduction(0.2, d.dmgReduce);
      else c.status.applySlow(0.2, d.slow);
    }
  },
  botUse(sys, bot, def, s) {
    if (!s.live) return false;
    // Retake (defenders onto a planted spike) or post-plant hold / execute (attackers).
    let go = false;
    if (s.side === 'defenders' && s.spikePlanted && flatDist(bot.pos, s.spikePos) < 10) go = true;
    else if (s.side === 'attackers' && s.executing && s.sitePos && flatDist(bot.pos, s.sitePos) < 10) go = true;
    else if (s.side === 'attackers' && s.spikePlanted && s.enemy && flatDist(bot.pos, s.spikePos) < 10) go = true;
    if (!go || sys.rng() > 0.3) return false;
    return sys.activate(bot, def.slot) === 'ok';
  },
});
