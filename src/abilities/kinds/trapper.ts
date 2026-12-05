/** Trapper (Sentinel) behaviours: Tripwire, Proximity Mine, Recon Camera, Lockdown Trap (see data/agents/trapper.ts). */
import { registerKind } from '../registry';
import { ABILITY_TUNING } from '../../data/abilities';
import { MASK } from '../../physics/CollisionWorld';
import type { Combatant } from '../../entities/Combatant';
import type { V3 } from '../../utils/math';
import type { AbilitySystem } from '../AbilitySystem';
import { flatDist } from './common';

const tmpE: V3 = { x: 0, y: 0, z: 0 };
const tmpD: V3 = { x: 0, y: 0, z: 0 };
const tmpP: V3 = { x: 0, y: 0, z: 0 };
/** Shin height of a tripwire above the floor (m). */
const WIRE_Y = 0.35;
/** Body-to-wire distance that trips the wire (m). */
const WIRE_TRIP = 0.4;

/** Wall hit along `c`'s view within `range` (MOVE geometry only, so traps don't anchor to traps). */
interface WallHit { x: number; y: number; z: number; nx: number; nz: number }
const wallHit: WallHit = { x: 0, y: 0, z: 0, nx: 0, nz: 0 };

function aimWall(sys: AbilitySystem, c: Combatant, range: number): WallHit | null {
  c.eye(tmpE); c.forward(tmpD);
  const hit = sys.world.raycast(tmpE, tmpD, range, MASK.MOVE);
  if (!hit || Math.abs(hit.normal.y) > 0.5) return null; // floor/ceiling or nothing
  const nl = Math.hypot(hit.normal.x, hit.normal.z) || 1;
  wallHit.x = hit.point.x; wallHit.y = hit.point.y; wallHit.z = hit.point.z;
  wallHit.nx = hit.normal.x / nl; wallHit.nz = hit.normal.z / nl;
  return wallHit;
}

/** Tripwire endpoints (anchor A on the aimed wall, B on the opposite wall), or null if none. */
interface WireGeom { ax: number; az: number; bx: number; bz: number; y: number; len: number }
const wire: WireGeom = { ax: 0, az: 0, bx: 0, bz: 0, y: 0, len: 0 };

function wireGeom(sys: AbilitySystem, c: Combatant, range: number, maxLength: number): WireGeom | null {
  const w = aimWall(sys, c, range);
  if (!w) return null;
  const ax = w.x + w.nx * 0.05, az = w.z + w.nz * 0.05;
  tmpP.x = ax; tmpP.y = Math.min(w.y, c.pos.y + 1.5); tmpP.z = az;
  const floor = sys.groundY(tmpP, 6);
  tmpP.y = floor + WIRE_Y;
  tmpD.x = w.nx; tmpD.y = 0; tmpD.z = w.nz;
  const hit = sys.world.raycast(tmpP, tmpD, maxLength, MASK.MOVE);
  if (!hit || hit.distance < 0.8) return null; // no opposite wall (or no gap)
  wire.ax = ax; wire.az = az; wire.y = tmpP.y;
  wire.bx = hit.point.x - w.nx * 0.05; wire.bz = hit.point.z - w.nz * 0.05;
  wire.len = Math.hypot(wire.bx - ax, wire.bz - az);
  return wire;
}

/** Horizontal distance from (px, pz) to segment a→b. */
function segDist2D(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - ax - dx * t, pz - az - dz * t);
}

/** Bots: turn to a cardinal yaw (random start) that satisfies `ok`; returns true if found. */
function faceSomewhere(sys: AbilitySystem, bot: Combatant, ok: () => boolean): boolean {
  const yaw0 = bot.yaw, pitch0 = bot.pitch;
  const start = Math.floor(sys.rng() * 4);
  bot.pitch = 0;
  for (let i = 0; i < 4; i++) {
    bot.yaw = ((start + i) % 4) * Math.PI / 2;
    if (ok()) return true;
  }
  bot.yaw = yaw0; bot.pitch = pitch0;
  return false;
}

/** Sentinel setup anchor: own site on defence (early), the planted spike on attack. */
function setupAnchor(s: { side: string; spikePlanted: boolean; sitePos: V3 | null; spikePos: V3; timeLeft: number }): V3 | null {
  if (s.side === 'defenders' && !s.spikePlanted && s.timeLeft > 50) return s.sitePos;
  if (s.side === 'attackers' && s.spikePlanted) return s.spikePos;
  return null;
}

/**
 * Tripwire: anchors on the wall aimed at (within `range`) and stretches
 * horizontally across to the opposite wall at shin height (≤ `maxLength`);
 * refuses if there is no opposite wall. The first enemy to cross it is slowed
 * and revealed and the wire is consumed. Hidden from enemies; can be shot.
 */
registerKind('tripwire', {
  activate(sys, user, def) {
    const p = def.params;
    const g = wireGeom(sys, user, p.range, p.maxLength);
    if (!g) return false;
    const mx = (g.ax + g.bx) / 2, mz = (g.az + g.bz) / 2;
    const e = sys.spawn(user, 'tripwire', def.id, { x: mx, y: g.y, z: mz }, {
      radius: g.len / 2, life: Infinity, hp: p.hp, state: 'armed',
      data: { ax: g.ax, az: g.az, bx: g.bx, bz: g.bz, slow: p.slow, duration: p.duration, reveal: p.reveal },
      shape: { type: 'beam', color: def.color, opacity: 0.9, size: { x: g.len, y: 0.04, z: 0.04 }, glow: true, allyOnly: true, yaw: Math.atan2(-(g.bz - g.az), g.bx - g.ax) },
    });
    // Shootable anchors at both ends.
    for (const [x, z] of [[g.ax, g.az], [g.bx, g.bz]] as const) {
      sys.addCollider(e, { x: x - 0.15, y: g.y - 0.15, z: z - 0.15 }, { x: x + 0.15, y: g.y + 0.15, z: z + 0.15 }, MASK.BULLET);
    }
    sys.emit(user.id, def.id, 'activate', e.pos);
    return true;
  },
  update(sys, e) {
    const d = e.data;
    for (const c of sys.combatants()) {
      if (!c.alive || c.squad === e.squad) continue;
      const rel = e.pos.y - c.pos.y; // wire height above the feet
      if (rel < -0.2 || rel > 0.9) continue;
      if (segDist2D(c.pos.x, c.pos.z, d.ax, d.az, d.bx, d.bz) >= WIRE_TRIP) continue;
      c.status.applySlow(d.duration, d.slow);
      c.status.reveal = Math.max(c.status.reveal, d.reveal);
      sys.emit(e.ownerId, e.abilityId, 'trigger', e.pos);
      sys.emit(e.ownerId, e.abilityId, 'hit', c.pos);
      e.dead = true;
      return;
    }
  },
  botUse(sys, bot, def, s) {
    if (!s.live || s.enemy) return false;
    const anchor = setupAnchor(s);
    if (!anchor || flatDist(bot.pos, anchor) > 20 || sys.rng() > 0.15) return false;
    const p = def.params;
    if (!faceSomewhere(sys, bot, () => wireGeom(sys, bot, p.range, p.maxLength) !== null)) return false;
    return sys.activate(bot, def.slot) === 'ok';
  },
});

/**
 * Proximity Mine: thrown; once at rest it arms after `armTime` s, then
 * explodes when an enemy comes within `triggerRadius`, damaging enemies within
 * `radius` (linear falloff to 40 % at the edge, walls block). Shooting it
 * destroys it without an explosion. Hidden from enemies.
 */
registerKind('proximityMine', {
  activate(sys, user, def) {
    const p = def.params;
    sys.throwFrom(user, def, 'proximityMine', p.speed, p.lob, {
      radius: 0.12, life: Infinity, state: 'fly', hp: p.hp,
      data: { armTime: p.armTime, trig: p.triggerRadius, radius: p.radius, damage: p.damage, armAt: 0 },
      shape: { type: 'cylinder', color: def.color, opacity: 0.9, size: { x: 0.3, y: 0.1, z: 0.3 }, allyOnly: true },
    });
    return true;
  },
  update(sys, e, dt) {
    const d = e.data;
    if (e.state === 'fly') {
      const r = sys.stepProjectile(e, dt, ABILITY_TUNING.gravity, 0.3);
      if (r === 'bounce') sys.emit(e.ownerId, e.abilityId, 'bounce', e.pos);
      if (r === 'rest' || e.age > 5) {
        e.state = 'arming';
        e.vel.x = e.vel.y = e.vel.z = 0;
        e.pos.y = sys.groundY(e.pos, 30) + 0.06;
        d.armAt = e.age + d.armTime;
        sys.addCollider(e, { x: e.pos.x - 0.2, y: e.pos.y - 0.06, z: e.pos.z - 0.2 }, { x: e.pos.x + 0.2, y: e.pos.y + 0.12, z: e.pos.z + 0.2 }, MASK.BULLET);
        sys.emit(e.ownerId, e.abilityId, 'impact', e.pos);
      }
      return;
    }
    if (e.state === 'boom') return;
    if (e.state === 'arming') {
      if (e.age < d.armAt) return;
      e.state = 'armed';
      if (e.shape) { e.shape.glow = true; e.shape.pulse = 2; }
      sys.emit(e.ownerId, e.abilityId, 'activate', e.pos);
    }
    // Armed: wait for an enemy.
    const t2 = d.trig * d.trig;
    let triggered = false;
    for (const c of sys.combatants()) {
      if (!c.alive || c.squad === e.squad) continue;
      const dx = c.pos.x - e.pos.x, dz = c.pos.z - e.pos.z;
      if (dx * dx + dz * dz <= t2 && Math.abs(c.pos.y - e.pos.y) < 2) { triggered = true; break; }
    }
    if (!triggered) return;
    sys.emit(e.ownerId, e.abilityId, 'trigger', e.pos);
    tmpP.x = e.pos.x; tmpP.y = e.pos.y + 0.3; tmpP.z = e.pos.z;
    for (const c of sys.combatants()) {
      if (!c.alive || c.squad === e.squad) continue;
      tmpE.x = c.pos.x; tmpE.y = c.pos.y + 1; tmpE.z = c.pos.z;
      const dist = Math.hypot(tmpE.x - tmpP.x, tmpE.y - tmpP.y, tmpE.z - tmpP.z);
      if (dist > d.radius || !sys.world.lineClear(tmpP, tmpE, MASK.BULLET)) continue;
      sys.damage(e.ownerId, c, Math.round(d.damage * (1 - 0.6 * dist / d.radius)), e.abilityId);
      sys.emit(e.ownerId, e.abilityId, 'hit', c.pos);
    }
    sys.emit(e.ownerId, e.abilityId, 'impact', e.pos);
    // Brief visible blast, then gone (no longer shootable).
    e.state = 'boom';
    e.hp = 0;
    e.life = e.age + 0.2;
    e.shape = { type: 'sphere', color: '#fff3a0', opacity: 0.85, size: { x: d.radius, y: d.radius, z: d.radius }, glow: true };
  },
  botUse(sys, bot, def, s) {
    if (!s.live || s.enemy) return false;
    const anchor = setupAnchor(s);
    if (!anchor || flatDist(bot.pos, anchor) > 18 || sys.rng() > 0.12) return false;
    // Defenders mine the approach to their site (toward the last seen enemy if known);
    // attackers drop it near the spike to punish the defuse.
    let tx: number, tz: number;
    if (s.side === 'attackers') { tx = s.spikePos.x; tz = s.spikePos.z; }
    else if (s.lastEnemyPos) {
      const dx = s.lastEnemyPos.x - bot.pos.x, dz = s.lastEnemyPos.z - bot.pos.z, l = Math.hypot(dx, dz) || 1;
      tx = bot.pos.x + dx / l * Math.min(10, l); tz = bot.pos.z + dz / l * Math.min(10, l);
    } else { tx = bot.pos.x - Math.sin(bot.yaw) * 8; tz = bot.pos.z - Math.cos(bot.yaw) * 8; }
    sys.lookAt(bot, { x: tx, y: bot.pos.y + 0.5, z: tz });
    return sys.activate(bot, def.slot) === 'ok';
  },
});

/**
 * Recon Camera: sticks to the wall aimed at within `range`. Every `interval` s
 * it reveals enemies within `viewRange` in front of the wall that it can see
 * (walls and smoke block it). Can be shot; lasts the round.
 */
registerKind('reconCamera', {
  activate(sys, user, def) {
    const p = def.params;
    const w = aimWall(sys, user, p.range);
    if (!w) return false;
    const pos = { x: w.x + w.nx * 0.12, y: w.y, z: w.z + w.nz * 0.12 };
    const e = sys.spawn(user, 'reconCamera', def.id, pos, {
      radius: 0.15, life: Infinity, hp: p.hp, state: 'watch',
      data: { nx: w.nx, nz: w.nz, view: p.viewRange, interval: p.interval, reveal: p.reveal, next: 0.5, flash: -10 },
      shape: { type: 'orb', color: def.color, opacity: 0.6, size: { x: 0.22, y: 0.22, z: 0.22 }, glow: true },
    });
    sys.addCollider(e, { x: pos.x - 0.15, y: pos.y - 0.15, z: pos.z - 0.15 }, { x: pos.x + 0.15, y: pos.y + 0.15, z: pos.z + 0.15 }, MASK.BULLET);
    sys.emit(user.id, def.id, 'activate', e.pos);
    return true;
  },
  update(sys, e) {
    const d = e.data;
    if (e.shape) e.shape.opacity = e.age - d.flash < 0.3 ? 1 : 0.6;
    if (e.age < d.next) return;
    d.next = e.age + d.interval;
    let hits = 0;
    for (const c of sys.combatants()) {
      if (!c.alive || c.squad === e.squad) continue;
      c.eye(tmpE);
      const dx = tmpE.x - e.pos.x, dy = tmpE.y - e.pos.y, dz = tmpE.z - e.pos.z;
      if (dx * d.nx + dz * d.nz <= 0) continue; // behind the wall it is mounted on
      if (Math.hypot(dx, dy, dz) > d.view || !sys.canSee(e.pos, tmpE)) continue;
      c.status.reveal = Math.max(c.status.reveal, d.reveal);
      sys.emit(e.ownerId, e.abilityId, 'hit', c.pos);
      hits++;
    }
    if (hits > 0) { d.flash = e.age; sys.emit(e.ownerId, e.abilityId, 'trigger', e.pos); }
  },
  botUse(sys, bot, def, s) {
    if (!s.live || s.enemy) return false;
    const anchor = setupAnchor(s);
    if (!anchor || flatDist(bot.pos, anchor) > 20 || sys.rng() > 0.2) return false;
    const range = def.params.range;
    if (!faceSomewhere(sys, bot, () => aimWall(sys, bot, range) !== null)) return false;
    bot.pitch = 0.25; // mount it above head height
    if (!aimWall(sys, bot, range)) bot.pitch = 0;
    return sys.activate(bot, def.slot) === 'ok';
  },
});

/**
 * Lockdown Trap (ultimate): a device placed within `range`. A ring grows over
 * `windup` s (it can be shot to cancel it); then every enemy inside `radius`
 * is slowed by `slow` for `duration` s and briefly revealed.
 */
registerKind('lockdownTrap', {
  activate(sys, user, def) {
    const p = def.params;
    sys.aimPoint(user, p.range, tmpP);
    const dx = tmpP.x - user.pos.x, dz = tmpP.z - user.pos.z, len = Math.hypot(dx, dz);
    if (len > 0.6) { tmpP.x -= dx / len * 0.4; tmpP.z -= dz / len * 0.4; }
    tmpP.y = Math.max(tmpP.y, user.pos.y + 0.5);
    const gy = sys.groundY(tmpP, 8);
    const e = sys.spawn(user, 'lockdownTrap', def.id, { x: tmpP.x, y: gy + 0.05, z: tmpP.z }, {
      radius: p.radius, life: p.windup + 1, hp: p.hp, state: 'windup',
      data: { windup: p.windup, duration: p.duration, slow: p.slow },
      shape: { type: 'ring', color: def.color, opacity: 0.8, size: { x: 0.5, y: 0.05, z: 0 }, glow: true },
    });
    sys.addCollider(e, { x: e.pos.x - 0.3, y: gy, z: e.pos.z - 0.3 }, { x: e.pos.x + 0.3, y: gy + 0.5, z: e.pos.z + 0.3 }, MASK.BULLET);
    sys.emit(user.id, def.id, 'activate', e.pos);
    return true;
  },
  onDamage(sys, e, amount) {
    if (e.state !== 'windup' || e.hp <= 0) return; // only cancellable during the wind-up
    e.hp -= amount;
    if (e.hp <= 0) { e.dead = true; sys.emit(e.ownerId, e.abilityId, 'destroyed', e.pos); }
  },
  update(sys, e) {
    const d = e.data;
    if (e.state === 'windup') {
      const k = Math.min(1, e.age / d.windup);
      if (e.shape) { e.shape.size.x = Math.max(0.5, e.radius * 2 * k); e.shape.pulse = 1 + 4 * k; }
      if (e.age < d.windup) return;
      e.state = 'fired';
      const r2 = e.radius * e.radius;
      for (const c of sys.combatants()) {
        if (!c.alive || c.squad === e.squad) continue;
        const dx = c.pos.x - e.pos.x, dz = c.pos.z - e.pos.z;
        if (dx * dx + dz * dz > r2 || Math.abs(c.pos.y - e.pos.y) > 4) continue;
        c.status.applySlow(d.duration, d.slow);
        c.status.reveal = Math.max(c.status.reveal, 1);
        sys.emit(e.ownerId, e.abilityId, 'hit', c.pos);
      }
      sys.emit(e.ownerId, e.abilityId, 'trigger', e.pos);
      e.life = e.age + 0.6;
      e.shape = { type: 'cylinder', color: '#a0ff00', opacity: 0.35, size: { x: e.radius * 2, y: 2, z: e.radius * 2 }, glow: true };
      return;
    }
    if (e.shape) e.shape.opacity = Math.max(0, 0.35 * (e.life - e.age) / 0.6);
  },
  botUse(sys, bot, def, s) {
    if (!s.live) return false;
    // Retake onto the planted spike, or lock the site down while attackers execute.
    let target: V3 | null = null;
    if (s.side === 'defenders' && s.spikePlanted && flatDist(bot.pos, s.spikePos) < 25) target = s.spikePos;
    else if (s.side === 'attackers' && s.executing && s.sitePos && flatDist(bot.pos, s.sitePos) < 25) target = s.sitePos;
    if (!target || sys.rng() > 0.25) return false;
    sys.lookAt(bot, { x: target.x, y: target.y, z: target.z });
    return sys.activate(bot, def.slot) === 'ok';
  },
});
