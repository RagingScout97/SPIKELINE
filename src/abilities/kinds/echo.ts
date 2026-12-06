/** Echo (Initiator) behaviours: Scanner Pulse (+ Recon Drone, Tracking Dart, Surveillance Grid — see data/agents/echo.ts). */
import { registerKind } from '../registry';
import { beamHits, beamPose, flatDist } from './common';
import { MASK } from '../../physics/CollisionWorld';
import type { Combatant } from '../../entities/Combatant';
import type { V3 } from '../../utils/math';
import type { AbilitySystem } from '../AbilitySystem';
import type { AbilityEntity } from '../types';

/**
 * Scanner Pulse (Recon): a fast bolt that sticks to the first surface it hits,
 * then pulses `pulses` times every `interval` s. Each pulse reveals enemies
 * within `radius` that have world line of sight to the bolt (smoke does not
 * block the scan). The bolt can be shot (hp). States: 'fly' → 'stuck'.
 */
registerKind('reconScanner', {
  activate(sys, user, def) {
    const p = def.params;
    sys.throwFrom(user, def, 'reconScanner', p.speed, 0, {
      radius: 0.08, life: 3 + p.pulses * p.interval + 0.5, state: 'fly', hp: p.hp,
      data: { g: p.gravity, radius: p.radius, pulses: p.pulses, interval: p.interval, reveal: p.reveal, next: 0, done: 0 },
      shape: { type: 'cylinder', color: def.color, opacity: 1, size: { x: 0.12, y: 0.5, z: 0.12 }, glow: true },
    });
    return true;
  },
  update(sys, e, dt) {
    const d = e.data;
    if (e.state === 'fly') {
      const r = sys.stepProjectile(e, dt, d.g, 0);
      if (r !== 'fly' || e.age > 3) {
        e.state = 'stuck';
        e.vel.x = e.vel.y = e.vel.z = 0;
        d.next = e.age + 0.4;
        e.life = d.next + d.pulses * d.interval;
        sys.emit(e.ownerId, e.abilityId, 'impact', e.pos);
        // Small box collider so the bolt can be shot off the wall.
        sys.addCollider(e, { x: e.pos.x - 0.15, y: e.pos.y - 0.15, z: e.pos.z - 0.15 }, { x: e.pos.x + 0.15, y: e.pos.y + 0.15, z: e.pos.z + 0.15 }, 2);
      }
      return;
    }
    if (d.done < d.pulses && e.age >= d.next) {
      d.done++; d.next += d.interval; d.pulseT = e.age;
      sys.emit(e.ownerId, e.abilityId, 'activate', e.pos);
      const owner = sys.byId(e.ownerId);
      const eye = { x: 0, y: 0, z: 0 };
      for (const c of sys.combatants()) {
        if (!c.alive || c.squad === e.squad) continue;
        c.eye(eye);
        if (Math.hypot(eye.x - e.pos.x, eye.y - e.pos.y, eye.z - e.pos.z) > d.radius) continue;
        if (!sys.world.lineClear(e.pos, eye, 4)) continue;
        c.status.reveal = Math.max(c.status.reveal, d.reveal);
        sys.emit(owner?.id ?? -1, e.abilityId, 'hit', c.pos);
      }
    }
    // Expanding scan ring for a moment after each pulse.
    const since = e.age - (d.pulseT ?? -10);
    e.shape = since < 0.6
      ? { type: 'ring', color: '#7ff6ff', opacity: 0.8 * (1 - since / 0.6), size: { x: d.radius * 2 * (since / 0.6), y: 0.05, z: 0 }, glow: true }
      : { type: 'cylinder', color: '#7ff6ff', opacity: 1, size: { x: 0.12, y: 0.5, z: 0.12 }, glow: true, pulse: 3 };
  },
  botUse(sys, bot, def, s) {
    if (!s.live || s.enemy) return false;
    let target = null;
    if (s.side === 'attackers' && s.sitePos && flatDist(bot.pos, s.sitePos) < 40 && flatDist(bot.pos, s.sitePos) > 12) target = s.sitePos;
    else if (s.side === 'defenders' && s.lastEnemyPos && flatDist(bot.pos, s.lastEnemyPos) < 35) target = s.lastEnemyPos;
    if (!target || sys.rng() > 0.3) return false;
    sys.lookAt(bot, { x: target.x, y: target.y + 2, z: target.z });
    return sys.activate(bot, def.slot) === 'ok';
  },
});

const DRONE_R = 0.25;
const droneDir: V3 = { x: 0, y: 0, z: 0 };
const droneEye: V3 = { x: 0, y: 0, z: 0 };
const droneO: V3 = { x: 0, y: 0, z: 0 };

const droneMin: V3 = { x: 0, y: 0, z: 0 };
const droneMax: V3 = { x: 0, y: 0, z: 0 };

/** Moves the drone's collider box with it (world.moveBox: no remove/re-add churn). */
function syncDroneBox(sys: AbilitySystem, e: AbilityEntity): void {
  const b = e.colliders[0];
  if (!b) return;
  droneMin.x = e.pos.x - DRONE_R; droneMin.y = e.pos.y - DRONE_R; droneMin.z = e.pos.z - DRONE_R;
  droneMax.x = e.pos.x + DRONE_R; droneMax.y = e.pos.y + DRONE_R; droneMax.z = e.pos.z + DRONE_R;
  sys.moveCollider(b, droneMin, droneMax);
}

/**
 * Recon Drone: flies along the caster's aim at constant `speed`, sliding along
 * walls (or stopping when it hits one head-on). Every `scanInterval` s it
 * reveals enemies within `scanRange` it can see (walls and smoke block). It has
 * `hp` and a small bullet collider that moves with it; expires after `life`.
 * States: 'fly' → 'stopped'.
 */
registerKind('reconDrone', {
  activate(sys, user, def) {
    const p = def.params;
    sys.aim(user, droneO, droneDir);
    const start = { x: droneO.x + droneDir.x * 0.6, y: droneO.y + droneDir.y * 0.6, z: droneO.z + droneDir.z * 0.6 };
    const e = sys.spawn(user, 'reconDrone', def.id, start, {
      vel: { x: droneDir.x * p.speed, y: droneDir.y * p.speed, z: droneDir.z * p.speed },
      radius: DRONE_R, life: p.life, state: 'fly', hp: p.hp,
      data: { speed: p.speed, range: p.scanRange, reveal: p.reveal, interval: p.scanInterval, next: 0 },
      shape: { type: 'orb', color: def.color, opacity: 1, size: { x: 0.4, y: 0.4, z: 0.4 }, glow: true, pulse: 3 },
    });
    sys.addCollider(e, start, start, MASK.BULLET);
    syncDroneBox(sys, e);
    sys.emit(user.id, def.id, 'activate', start);
    return true;
  },
  update(sys, e, dt) {
    const d = e.data, v = e.vel;
    if (e.state === 'fly') {
      const len = Math.hypot(v.x, v.y, v.z) * dt;
      if (len > 1e-6) {
        droneDir.x = v.x * dt / len; droneDir.y = v.y * dt / len; droneDir.z = v.z * dt / len;
        const hit = sys.world.raycast(e.pos, droneDir, len + DRONE_R, MASK.MOVE);
        if (!hit) { e.pos.x += v.x * dt; e.pos.y += v.y * dt; e.pos.z += v.z * dt; }
        else {
          const m = Math.max(0, hit.distance - DRONE_R);
          e.pos.x += droneDir.x * m; e.pos.y += droneDir.y * m; e.pos.z += droneDir.z * m;
          // Slide: drop the velocity component into the surface; stop if little is left.
          const n = hit.normal, vn = v.x * n.x + v.y * n.y + v.z * n.z;
          v.x -= vn * n.x; v.y -= vn * n.y; v.z -= vn * n.z;
          const sp = Math.hypot(v.x, v.y, v.z);
          if (sp < d.speed * 0.3) {
            v.x = v.y = v.z = 0; e.state = 'stopped';
            sys.emit(e.ownerId, e.abilityId, 'impact', e.pos);
          } else { const k = d.speed / sp; v.x *= k; v.y *= k; v.z *= k; }
        }
        syncDroneBox(sys, e);
      }
    }
    if (e.age < d.next) return;
    d.next = e.age + d.interval;
    for (const c of sys.combatants()) {
      if (!c.alive || c.squad === e.squad) continue;
      c.eye(droneEye);
      if (Math.hypot(droneEye.x - e.pos.x, droneEye.y - e.pos.y, droneEye.z - e.pos.z) > d.range) continue;
      if (!sys.canSee(e.pos, droneEye)) continue;
      if (c.status.reveal < 0.05) sys.emit(e.ownerId, e.abilityId, 'hit', c.pos);
      c.status.reveal = Math.max(c.status.reveal, d.reveal);
    }
  },
  botUse(sys, bot, def, s) {
    // Recon before entering: attackers scout the site, defenders scout a known enemy position.
    if (!s.live || s.enemy) return false;
    let t: V3 | null = null;
    if (s.side === 'attackers' && !s.spikePlanted && s.sitePos && flatDist(bot.pos, s.sitePos) > 10 && flatDist(bot.pos, s.sitePos) < 40) t = s.sitePos;
    else if (s.side === 'defenders' && s.lastEnemyPos && flatDist(bot.pos, s.lastEnemyPos) < 30) t = s.lastEnemyPos;
    if (!t || sys.rng() > 0.25) return false;
    bot.eye(droneEye);
    sys.lookAt(bot, { x: t.x, y: droneEye.y, z: t.z });
    return sys.activate(bot, def.slot) === 'ok';
  },
});

const dartO: V3 = { x: 0, y: 0, z: 0 };
const dartD: V3 = { x: 0, y: 0, z: 0 };

/**
 * Tracking Dart: hitscan dart along the aim up to `range` (stopped by
 * bullet-blocking geometry). The first enemy it hits is revealed for `reveal`
 * seconds. A short beam shows the dart's path either way.
 */
registerKind('trackingDart', {
  activate(sys, user, def) {
    const p = def.params;
    sys.aim(user, dartO, dartD);
    // Thin 3D beam along the full aim (pitch included), cut short by bullet-blocking walls.
    const wall = sys.world.raycast(dartO, dartD, p.range, MASK.BULLET);
    let dist = wall ? wall.distance : p.range;
    const first = beamHits(sys, dartO, dartD, dist, 0, { squad: user.squad })[0];
    const victim: Combatant | null = first ? first.c : null;
    if (first) dist = first.along;
    const end = { x: dartO.x + dartD.x * dist, y: dartO.y + dartD.y * dist, z: dartO.z + dartD.z * dist };
    if (victim) {
      victim.status.reveal = Math.max(victim.status.reveal, p.reveal);
      sys.emit(user.id, def.id, 'hit', victim.pos);
    } else sys.emit(user.id, def.id, 'impact', end);
    // Beam visual from just below the eye to the end point, following yaw and pitch.
    const sx = dartO.x, sy = dartO.y - 0.15, sz = dartO.z;
    sys.spawn(user, 'trackingDart', def.id, { x: (sx + end.x) / 2, y: (sy + end.y) / 2, z: (sz + end.z) / 2 }, {
      radius: 0.05, life: 0.3, state: victim ? 'hit' : 'miss',
      shape: { type: 'beam', color: def.color, opacity: 0.9, glow: true, ...beamPose(sx, sy, sz, end.x, end.y, end.z), size: { x: Math.max(0.1, Math.hypot(end.x - sx, end.y - sy, end.z - sz)), y: 1, z: 1 } },
    });
    return true;
  },
  update(_sys, e) {
    if (e.shape) e.shape.opacity = 0.9 * Math.max(0, 1 - e.age / e.life);
  },
  botUse(sys, bot, def, s) {
    // Tag a visible enemy so the team keeps tracking them after they break line of sight.
    if (!s.live || !s.enemy || s.enemyDist > def.params.range || s.enemy.status.reveal > 0.5 || sys.rng() > 0.25) return false;
    sys.lookAt(bot, { x: s.enemy.pos.x, y: s.enemy.pos.y + 1.1, z: s.enemy.pos.z });
    return sys.activate(bot, def.slot) === 'ok';
  },
});

/**
 * Surveillance Grid (ultimate): `pulses` map-wide pulses `interval` s apart;
 * each reveals every living enemy for `reveal` seconds.
 */
registerKind('surveillanceGrid', {
  activate(sys, user, def) {
    const p = def.params;
    sys.spawn(user, 'surveillanceGrid', def.id, user.pos, {
      radius: 1, life: (p.pulses - 1) * p.interval + 0.8, state: 'pulse',
      data: { pulses: p.pulses, interval: p.interval, reveal: p.reveal, done: 0, next: 0, pulseT: -10 },
      shape: { type: 'ring', color: def.color, opacity: 0, size: { x: 1, y: 0.05, z: 0 }, glow: true },
    });
    sys.emit(user.id, def.id, 'activate', user.pos);
    return true;
  },
  update(sys, e) {
    const d = e.data;
    const owner = sys.byId(e.ownerId);
    if (owner) { e.pos.x = owner.pos.x; e.pos.y = owner.pos.y + 0.1; e.pos.z = owner.pos.z; }
    if (d.done < d.pulses && e.age >= d.next) {
      d.done++; d.next += d.interval; d.pulseT = e.age;
      sys.emit(e.ownerId, e.abilityId, 'trigger', e.pos);
      for (const c of sys.combatants()) {
        if (!c.alive || c.squad === e.squad) continue;
        c.status.reveal = Math.max(c.status.reveal, d.reveal);
        sys.emit(e.ownerId, e.abilityId, 'hit', c.pos);
      }
    }
    const since = e.age - d.pulseT, s = e.shape!;
    const k = Math.min(1, since / 0.8);
    s.size.x = 2 + 60 * k;
    s.opacity = 0.8 * (1 - k);
  },
  botUse(sys, bot, def, s) {
    // When it matters: attackers executing, defenders retaking a planted spike — and nobody in sight.
    if (!s.live || s.enemy) return false;
    const matters = s.side === 'attackers' ? s.executing : s.spikePlanted;
    if (!matters || sys.rng() > 0.2) return false;
    return sys.activate(bot, def.slot) === 'ok';
  },
});
