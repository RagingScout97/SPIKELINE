/** Mist (Controller) behaviours: Smoke Orb (+ Smoke Wall, Toxic Zone, Blackout — see data/agents/mist.ts). */
import { registerKind } from '../registry';
import { ABILITY_TUNING } from '../../data/abilities';
import { MASK } from '../../physics/CollisionWorld';
import { flatDist } from './common';
import { WHO_ENEMIES, aimLob, animateZone, applyZone, canisterShape, flyCanister, openZone, zoneTarget } from './tempest';
import type { V3 } from '../../utils/math';

/**
 * Smoke Orb: lobbed projectile; when it comes to rest (or its flight time runs
 * out) it blooms into a smoke sphere that blocks sight for `duration` seconds.
 * States: 'fly' → 'smoke'.
 */
registerKind('smokeOrb', {
  activate(sys, user, def) {
    const p = def.params;
    sys.throwFrom(user, def, 'smokeOrb', p.speed, p.lob, {
      radius: 0.15, life: p.maxFlight + p.duration + p.grow, state: 'fly',
      data: { maxFlight: p.maxFlight, radius: p.radius, duration: p.duration, grow: p.grow },
      shape: { type: 'sphere', color: def.color, opacity: 1, size: { x: 0.3, y: 0.3, z: 0.3 } },
    });
    return true;
  },
  update(sys, e, dt) {
    const p = e.data;
    if (e.state === 'fly') {
      const r = sys.stepProjectile(e, dt, ABILITY_TUNING.gravity, 0.35);
      if (r === 'bounce') sys.emit(e.ownerId, e.abilityId, 'bounce', e.pos);
      if (r === 'rest' || e.age >= p.maxFlight) {
        e.state = 'smoke';
        e.data.t0 = e.age;
        e.vel.x = e.vel.y = e.vel.z = 0;
        e.pos.y = Math.max(e.pos.y, sys.groundY(e.pos) + p.radius * 0.55);
        e.life = e.age + p.duration;
        e.blocksSight = false;
        sys.emit(e.ownerId, e.abilityId, 'activate', e.pos);
      }
      return;
    }
    // Bloom: grow to full radius, block sight once meaningfully large; thin out at the very end.
    const k = Math.min(1, (e.age - e.data.t0) / p.grow);
    e.radius = p.radius * (0.15 + 0.85 * k);
    e.blocksSight = e.radius > 1.2 && e.life - e.age > 0.3;
    const fade = Math.min(1, (e.life - e.age) / 0.6);
    e.shape = { type: 'sphere', color: '#9aa6b6', opacity: 0.97 * fade, size: { x: e.radius * 2, y: e.radius * 2, z: e.radius * 2 } };
  },
  botUse(sys, bot, def, s) {
    if (!s.live) return false;
    // Attackers: smoke the site while executing. Defenders: smoke a known push.
    let target = null;
    if (s.side === 'attackers' && s.executing && s.sitePos && flatDist(bot.pos, s.sitePos) < 32 && flatDist(bot.pos, s.sitePos) > 10) target = s.sitePos;
    else if (s.side === 'defenders' && s.lastEnemyPos && !s.enemy && flatDist(bot.pos, s.lastEnemyPos) > 8 && flatDist(bot.pos, s.lastEnemyPos) < 30) target = s.lastEnemyPos;
    if (!target || sys.rng() > 0.35) return false;
    sys.lookAt(bot, { x: target.x, y: target.y + 6, z: target.z });
    return sys.activate(bot, def.slot) === 'ok';
  },
});

const wallO: V3 = { x: 0, y: 0, z: 0 };
const wallD: V3 = { x: 0, y: 0, z: 0 };

/**
 * Smoke Wall: `puffs` sight-blocking smoke spheres in a horizontal line from
 * the caster along the aim (up to `length`, cut short by walls), lasting
 * `duration`. Puffs bloom one after another (`stagger` s apart).
 */
registerKind('smokeWall', {
  activate(sys, user, def) {
    const p = def.params;
    sys.aim(user, wallO, wallD);
    const hl = Math.hypot(wallD.x, wallD.z) || 1;
    wallD.x /= hl; wallD.y = 0; wallD.z /= hl;
    const hit = sys.world.raycast(wallO, wallD, p.length, MASK.MOVE);
    const len = hit ? Math.max(p.radius, hit.distance - 0.3) : p.length;
    const step = len / p.puffs;
    for (let i = 0; i < p.puffs; i++) {
      const d = step * (i + 0.5);
      const pos = { x: wallO.x + wallD.x * d, y: wallO.y, z: wallO.z + wallD.z * d };
      pos.y = sys.groundY(pos) + p.radius * 0.55;
      const delay = i * p.stagger;
      sys.spawn(user, 'smokeWall', def.id, pos, {
        radius: 0.1, life: delay + p.grow + p.duration, state: 'puff',
        data: { radius: p.radius, delay, grow: p.grow },
        shape: { type: 'sphere', color: '#9aa6b6', opacity: 0, size: { x: 0.2, y: 0.2, z: 0.2 } },
      });
    }
    sys.emit(user.id, def.id, 'activate', user.pos);
    return true;
  },
  update(_sys, e) {
    const d = e.data;
    const k = Math.max(0, Math.min(1, (e.age - d.delay) / d.grow));
    e.radius = d.radius * (0.1 + 0.9 * k);
    e.blocksSight = k > 0.4 && e.life - e.age > 0.3;
    const s = e.shape!;
    s.size.x = s.size.y = s.size.z = e.radius * 2;
    s.opacity = (k > 0 ? 0.97 : 0) * Math.min(1, (e.life - e.age) / 0.6);
  },
  botUse(sys, bot, def, s) {
    if (!s.live) return false;
    // Attackers executing (or defenders retaking a plant): wall the path to the site to cut crossfires.
    let t: V3 | null = null;
    if (s.side === 'attackers' && s.executing && s.sitePos) t = s.sitePos;
    else if (s.side === 'defenders' && s.spikePlanted) t = s.spikePos;
    if (!t) return false;
    const d = flatDist(bot.pos, t);
    if (d < 8 || d > 30 || sys.rng() > 0.3) return false;
    sys.lookAt(bot, { x: t.x, y: bot.pos.y + 1.5, z: t.z });
    return sys.activate(bot, def.slot) === 'ok';
  },
});

/**
 * Toxic Zone: lobbed canister; where it rests, a toxic cloud (radius, duration)
 * deals `dps` to enemies inside and nearsights them while they stay (+`nearsight` s).
 * Does not block sight. States: 'fly' → 'zone'.
 */
registerKind('toxicZone', {
  activate(sys, user, def) {
    const p = def.params;
    sys.throwFrom(user, def, 'toxicZone', p.speed, p.lob, {
      radius: 0.13, life: p.maxFlight + p.duration + 0.1, state: 'fly',
      data: { maxFlight: p.maxFlight, radius: p.radius, duration: p.duration, dps: p.dps, nearsight: p.nearsight, height: 3, who: WHO_ENEMIES, slow: 0 },
      shape: canisterShape(def.color),
    });
    return true;
  },
  update(sys, e, dt) {
    if (e.state === 'fly') {
      if (flyCanister(sys, e, dt)) {
        openZone(sys, e, e.data.duration, 2.4, '#5fd36f', 0.3);
        sys.emit(e.ownerId, e.abilityId, 'impact', e.pos);
      }
      return;
    }
    animateZone(e, 0.3);
    applyZone(sys, e, dt);
  },
  botUse(sys, bot, def, s) {
    const t = zoneTarget(bot, s, def.params.radius + 3, 22);
    if (!t || sys.rng() > 0.35) return false;
    if (!aimLob(sys, bot, t, def.params.speed, def.params.lob)) return false;
    return sys.activate(bot, def.slot) === 'ok';
  },
});

/**
 * Blackout (ultimate): after `delay` seconds, every living enemy on the map is
 * nearsighted for `nearsight` seconds. States: 'charge' → 'done'.
 */
registerKind('blackout', {
  activate(sys, user, def) {
    const p = def.params;
    sys.spawn(user, 'blackout', def.id, user.pos, {
      radius: 1, life: p.delay + 0.8, state: 'charge',
      data: { delay: p.delay, nearsight: p.nearsight },
      shape: { type: 'sphere', color: def.color, opacity: 0.6, size: { x: 1, y: 1, z: 1 }, glow: true, pulse: 2 },
    });
    sys.emit(user.id, def.id, 'activate', user.pos);
    return true;
  },
  update(sys, e) {
    const d = e.data;
    const s = e.shape!;
    if (e.state === 'charge') {
      s.size.x = s.size.y = s.size.z = 1 + 2 * Math.min(1, e.age / d.delay);
      if (e.age < d.delay) return;
      e.state = 'done';
      sys.emit(e.ownerId, e.abilityId, 'impact', e.pos);
      for (const c of sys.combatants()) {
        if (!c.alive || c.squad === e.squad) continue;
        c.status.nearsight = Math.max(c.status.nearsight, d.nearsight);
        sys.emit(c.id, e.abilityId, 'hit', c.pos);
      }
      return;
    }
    // Dark shockwave expanding out after the trigger.
    const k = Math.min(1, (e.age - d.delay) / 0.8);
    s.size.x = s.size.y = s.size.z = 3 + 40 * k;
    s.opacity = 0.5 * (1 - k);
  },
  botUse(sys, bot, def, s) {
    // When it matters: attackers executing onto a site, defenders retaking a planted spike.
    if (!s.live) return false;
    const matters = s.side === 'attackers' ? s.executing && !!s.sitePos && flatDist(bot.pos, s.sitePos) < 35 : s.spikePlanted;
    if (!matters || sys.rng() > 0.2) return false;
    return sys.activate(bot, def.slot) === 'ok';
  },
});
