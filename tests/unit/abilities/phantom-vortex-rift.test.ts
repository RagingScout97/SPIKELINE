// Phantom (Grapple Hook, Overdrive), Vortex (Shockwave, Gravity Pull, Phase Step,
// Cataclysm) and Rift (Breach Wave, Seeker, Launch Pad, Earthbreaker),
// tested headlessly in the same walled arena as priority.test.ts.
import { describe, expect, it } from 'vitest';
import { EventBus } from '../../../src/core/EventBus';
import type { GameEvents } from '../../../src/core/events';
import { CollisionWorld } from '../../../src/physics/CollisionWorld';
import { ShootingSystem } from '../../../src/weapons/ShootingSystem';
import { Combatant } from '../../../src/entities/Combatant';
import { AbilitySystem } from '../../../src/abilities/AbilitySystem';
import type { AbilitySlot } from '../../../src/abilities/types';
import { stepMover } from '../../../src/player/Movement';
import { makeRng } from '../../../src/utils/rng';
import { MOVEMENT } from '../../../src/data/movement';
import { PHANTOM } from '../../../src/data/agents/phantom';
import { VORTEX } from '../../../src/data/agents/vortex';
import { RIFT } from '../../../src/data/agents/rift';

const DT = 1 / 60;
const SLOT_I: Record<AbilitySlot, number> = { ability1: 0, ability2: 1, signature: 2, ultimate: 3 };

function arena() {
  const world = new CollisionWorld();
  world.addBox({ x: -40, y: -1, z: -40 }, { x: 40, y: 0, z: 40 }); // floor
  // A wall at z = -20 (x −6..6) to hide things behind.
  world.addBox({ x: -6, y: 0, z: -21 }, { x: 6, y: 4, z: -20 });
  const bus = new EventBus<GameEvents>();
  const rng = makeRng(5);
  const all: Combatant[] = [];
  const shooting = new ShootingSystem(world, bus, rng, () => all);
  const sys = new AbilitySystem(world, bus, rng, shooting, () => all);
  sys.enabled = true;
  const mk = (id: number, squad: 0 | 1, x: number, z: number, yaw: number, agent: string) => {
    const c = new Combatant(id, `c${id}`, squad === 0 ? 'attackers' : 'defenders', id === 1, 100);
    c.squad = squad;
    c.placeAt(x, 0, z, yaw);
    all.push(c);
    sys.setAgent(c, agent);
    return c;
  };
  const run = (seconds: number) => { for (let t = 0; t < seconds; t += DT) { sys.preMove(); for (const c of all) stepMover(c.mover, { forward: 0, right: 0, jump: false, walk: false, crouch: false, yaw: c.yaw }, world, DT); sys.update(DT); } };
  /** Gives `c` a charge (or the full ult) for `slot`. */
  const charge = (c: Combatant, slot: AbilitySlot) => {
    const st = sys.stateOf(c)!;
    if (slot === 'ultimate') st.ult = st.agent.abilities[3].ultPoints ?? 7;
    else st.charges[SLOT_I[slot]] = 1;
  };
  const phases: { abilityId: string; phase: string }[] = [];
  bus.on('ability', e => { phases.push({ abilityId: e.abilityId, phase: e.phase }); });
  return { world, bus, sys, all, mk, run, charge, phases };
}

describe('Grapple Hook', () => {
  it('hooks a wall in range and reels the user to it, lifting off the floor', () => {
    const { sys, mk, all, world } = arena();
    const user = mk(1, 0, 0, 0, 0, 'phantom'); // looks toward −Z, at the wall at z = −20
    user.pitch = 0.08;
    expect(sys.activate(user, 'signature')).toBe('ok');
    let peak = 0;
    for (let t = 0; t < 1.5; t += DT) {
      sys.preMove();
      for (const c of all) stepMover(c.mover, { forward: 0, right: 0, jump: false, walk: false, crouch: false, yaw: c.yaw }, world, DT);
      sys.update(DT);
      peak = Math.max(peak, user.pos.y);
    }
    expect(user.pos.z).toBeLessThan(-16); // pulled most of the 20 m
    expect(peak).toBeGreaterThan(0.5);
    expect(sys.entities.some(e => e.kind === 'grappleHook')).toBe(false); // the rope is gone
  });

  it('is refused with nothing in range, keeping the charge', () => {
    const { sys, mk } = arena();
    const user = mk(1, 0, 0, 0, Math.PI, 'phantom'); // looks toward +Z: open floor, no wall
    user.pitch = 0.6; // up into the sky
    const before = sys.stateOf(user)!.charges[2];
    expect(sys.activate(user, 'signature')).not.toBe('ok');
    expect(sys.stateOf(user)!.charges[2]).toBe(before);
  });
});

describe('Overdrive', () => {
  it('overdrive active buffs user and kills during it heal', () => {
    const { sys, mk, run, charge } = arena();
    const user = mk(1, 0, 0, 0, 0, 'phantom');
    charge(user, 'ultimate');
    expect(sys.activate(user, 'ultimate')).toBe('ok');
    run(DT);
    const p = PHANTOM.abilities[3].params;
    expect(user.status.speedMult()).toBeCloseTo(1 + p.haste);
    expect(user.status.rateMult()).toBeCloseTo(1 + p.fireRate);
    expect(user.health.damageTakenMult).toBeCloseTo(1 - p.dmgReduce);
    user.health.hp = 30;
    user.kills++;
    run(DT);
    expect(user.health.hp).toBe(30 + p.healOnKill);
    run(p.duration);
    expect(sys.entities.some(e => e.kind === 'overdrive')).toBe(false);
    // A kill after it ended does not heal.
    user.health.hp = 30; user.kills++;
    run(DT);
    expect(user.health.hp).toBe(30);
  });
});

describe('Shockwave', () => {
  it('enemy in cone knocked back concussed and damaged while ally and enemy behind are not', () => {
    const { sys, mk, run, charge } = arena();
    const user = mk(1, 0, 0, 0, 0, 'vortex'); // faces −Z
    const enemy = mk(2, 1, 0, -4, 0, 'mist');
    const ally = mk(3, 0, 1, -4, 0, 'mist');
    const behind = mk(4, 1, 0, 4, 0, 'mist');
    charge(user, 'ability1');
    expect(sys.activate(user, 'ability1')).toBe('ok');
    const p = VORTEX.abilities[0].params;
    expect(enemy.status.concuss).toBe(p.concuss);
    expect(enemy.health.hp).toBe(100 - p.damage);
    run(0.5);
    expect(enemy.pos.z).toBeLessThan(-4 - p.knockback * p.pushTime * 0.7);
    expect(ally.status.concuss).toBe(0);
    expect(ally.health.hp).toBe(100);
    expect(Math.abs(ally.pos.z + 4)).toBeLessThan(0.05);
    expect(behind.status.concuss).toBe(0);
  });
});

describe('Gravity Pull', () => {
  it('orb burst pulls enemies toward its centre and slows them but not allies', () => {
    const { sys, mk, run, charge } = arena();
    const user = mk(1, 0, 0, 0, Math.PI, 'vortex'); // faces +Z, away from the wall
    charge(user, 'ability2');
    expect(sys.activate(user, 'ability2')).toBe('ok');
    const p = VORTEX.abilities[1].params;
    run(p.fuse + DT);
    const orb = sys.entities.find(e => e.kind === 'gravityPull')!;
    expect(orb.state).toBe('pull');
    const enemy = mk(2, 1, orb.pos.x + 5, orb.pos.z, 0, 'mist');
    const ally = mk(3, 0, orb.pos.x - 5, orb.pos.z, 0, 'mist');
    run(0.1);
    expect(enemy.status.slow).toBeGreaterThan(0);
    expect(enemy.status.slowAmount).toBe(p.slow);
    run(0.8);
    expect(Math.abs(enemy.pos.x - orb.pos.x)).toBeLessThan(2.5);
    expect(Math.abs(ally.pos.x - (orb.pos.x - 5))).toBeLessThan(0.05);
    expect(ally.status.slow).toBe(0);
  });
});

describe('Phase Step', () => {
  it('blink on open floor lands at the aim point on the ground after the windup', () => {
    const { sys, mk, run } = arena();
    const user = mk(1, 0, 0, 0, 0, 'vortex');
    user.pitch = -Math.atan2(MOVEMENT.standEye, 6); // look at the floor 6 m ahead
    expect(sys.activate(user, 'signature')).toBe('ok');
    const windup = VORTEX.abilities[2].params.windup;
    run(windup * 0.5);
    expect(user.pos.z).toBeCloseTo(0, 3); // not yet
    run(windup * 0.5 + 0.1);
    expect(user.pos.z).toBeLessThan(-5.4);
    expect(user.pos.z).toBeGreaterThan(-6.6);
    expect(user.pos.y).toBeLessThan(0.1);
    expect(user.pos.y).toBeGreaterThanOrEqual(-0.01);
  });

  it('blink aimed into a wall lands in front of it not inside', () => {
    const { sys, world, mk, run } = arena();
    const user = mk(1, 0, 0, -14, 0, 'vortex'); // wall face at z = −20, 6 m ahead
    expect(sys.activate(user, 'signature')).toBe('ok');
    run(VORTEX.abilities[2].params.windup + 0.2);
    expect(user.pos.z).toBeLessThan(-18);
    expect(user.pos.z).toBeGreaterThanOrEqual(-20 + MOVEMENT.radius - 0.01);
    expect(world.overlapsAt(user.pos, MOVEMENT.radius, MOVEMENT.standHeight)).toBe(false);
  });
});

describe('Cataclysm', () => {
  it('well at aim point pulls slows and damages enemies but not allies', () => {
    const { sys, mk, run, charge } = arena();
    const user = mk(1, 0, 0, 10, 0, 'vortex');
    user.pitch = -Math.atan2(MOVEMENT.standEye, 10); // floor at (0, 0)
    const enemy = mk(2, 1, 5, 0, 0, 'mist');
    const ally = mk(3, 0, -5, 0, 0, 'mist');
    charge(user, 'ultimate');
    expect(sys.activate(user, 'ultimate')).toBe('ok');
    const p = VORTEX.abilities[3].params;
    run(2);
    expect(enemy.status.slowAmount).toBe(p.slow);
    expect(Math.abs(enemy.pos.x)).toBeLessThan(2);
    expect(enemy.health.hp).toBeLessThanOrEqual(100 - p.dps * 2 + p.dps * p.tick);
    expect(enemy.health.hp).toBeGreaterThan(0);
    expect(ally.health.hp).toBe(100);
    expect(ally.pos.x).toBeCloseTo(-5, 2);
  });
});

describe('Breach Wave', () => {
  it('wave through wall blinds enemies in the line after the delay only', () => {
    const { sys, mk, run, charge, phases } = arena();
    const user = mk(1, 0, 0, -8, 0, 'rift');
    const hidden = mk(2, 1, 1, -24, 0, 'mist'); // behind the wall, in the line
    const wide = mk(3, 1, 6, -16, 0, 'mist'); // beside the line
    const ally = mk(4, 0, -1, -14, 0, 'mist');
    charge(user, 'ability1');
    expect(sys.activate(user, 'ability1')).toBe('ok');
    const p = RIFT.abilities[0].params;
    run(p.delay * 0.5);
    expect(hidden.status.blind).toBe(0);
    run(p.delay * 0.5 + 0.05);
    expect(hidden.status.blind).toBeGreaterThan(p.blind - 0.2);
    expect(wide.status.blind).toBe(0);
    expect(ally.status.blind).toBe(0);
    expect(phases.some(e => e.abilityId === 'breachWave' && e.phase === 'hit')).toBe(true);
  });
});

describe('Seeker', () => {
  it('seeker homes onto a visible enemy off its path and nearsights it', () => {
    const { sys, mk, run, charge } = arena();
    const user = mk(1, 0, 0, 0, 0, 'rift'); // faces −Z
    const enemy = mk(2, 1, 6, -8, 0, 'mist');
    const ally = mk(3, 0, -2, -3, 0, 'mist');
    charge(user, 'ability2');
    expect(sys.activate(user, 'ability2')).toBe('ok');
    run(3);
    expect(enemy.status.nearsight).toBeGreaterThan(0);
    expect(ally.status.nearsight).toBe(0);
    expect(sys.entities.some(e => e.kind === 'seeker')).toBe(false);
  });

  it('seeker shot by bullets is destroyed', () => {
    const { sys, mk, run, charge, bus } = arena();
    const user = mk(1, 0, 0, 0, 0, 'rift');
    charge(user, 'ability2');
    sys.activate(user, 'ability2');
    run(0.2);
    const s = sys.entities.find(e => e.kind === 'seeker')!;
    // Its collider follows it.
    expect(s.colliders[0].minZ).toBeCloseTo(s.pos.z - 0.25, 3);
    bus.emit('impact', { point: s.pos, normal: { x: 0, y: 0, z: 1 }, owner: s, damage: RIFT.abilities[1].params.hp, shooterId: 9 });
    run(DT);
    expect(sys.entities.some(e => e.kind === 'seeker')).toBe(false);
  });
});

describe('Launch Pad', () => {
  it('drops a pad on the floor ahead that throws anyone on it (friend or foe) up and forward', () => {
    const { sys, mk, run } = arena();
    const user = mk(1, 1, 0, 0, Math.PI, 'rift'); // looks toward +Z
    user.pitch = -0.35; // at the floor a few metres ahead
    expect(sys.activate(user, 'signature')).toBe('ok');
    const pad = sys.entities.find(e => e.kind === 'launchPad')!;
    expect(pad.pos.y).toBeCloseTo(0, 1);
    expect(pad.pos.z).toBeGreaterThan(2);
    // An enemy and an ally step onto it.
    const enemy = mk(2, 0, pad.pos.x, pad.pos.z, 0, 'mist');
    const ally = mk(3, 1, pad.pos.x + 0.5, pad.pos.z, 0, 'mist');
    let peakE = 0, peakA = 0;
    for (let t = 0; t < 1.2; t += DT) { run(DT); peakE = Math.max(peakE, enemy.pos.y); peakA = Math.max(peakA, ally.pos.y); }
    const p = RIFT.abilities[2].params;
    const apex = (p.up * p.up) / (2 * MOVEMENT.gravity);
    expect(peakE).toBeGreaterThan(apex * 0.7);
    expect(peakA).toBeGreaterThan(apex * 0.7);
    // Standing still: thrown along the pad's facing (+Z).
    expect(enemy.pos.z - pad.pos.z).toBeGreaterThan(2);
  });
});

describe('Earthbreaker', () => {
  it('earthbreaker concusses and knocks up enemies in the rectangle through walls only', () => {
    const { sys, mk, run, charge } = arena();
    const user = mk(1, 0, 0, -2, 0, 'rift');
    const hidden = mk(2, 1, 3, -26, 0, 'mist'); // behind the wall, inside
    const outside = mk(3, 1, 12, -10, 0, 'mist'); // beside the rectangle
    const ally = mk(4, 0, 0, -8, 0, 'mist');
    charge(user, 'ultimate');
    expect(sys.activate(user, 'ultimate')).toBe('ok');
    const p = RIFT.abilities[3].params;
    run(p.delay + 0.1);
    expect(hidden.status.concuss).toBeGreaterThan(p.concuss - 0.3);
    expect(hidden.pos.y).toBeGreaterThan(0.3);
    expect(outside.status.concuss).toBe(0);
    expect(ally.status.concuss).toBe(0);
    expect(ally.pos.y).toBeLessThan(0.05);
  });
});

describe('Bots use the movement abilities', () => {
  /** A bot's view of a fight: `enemy` visible, bot on `hp`. */
  const fight = (enemy: Combatant, bot: Combatant, hp: number) => ({
    side: 'attackers' as const, live: true, enemy,
    enemyDist: Math.hypot(enemy.pos.x - bot.pos.x, enemy.pos.z - bot.pos.z),
    lastEnemyPos: { ...enemy.pos }, executing: false, sitePos: null, spikePlanted: false,
    spikePos: { x: 0, y: 0, z: 0 }, hp, timeLeft: 60, enemiesAlive: 1, spikeDropped: false,
  });
  /** Leaves `c` with only its `slot` ability charged. */
  const only = (sys: AbilitySystem, c: Combatant, slot: AbilitySlot) => {
    const st = sys.stateOf(c)!;
    st.charges.fill(0);
    st.charges[SLOT_I[slot]] = 1;
  };

  it('a hurt Phantom bot grapples away from a visible enemy', () => {
    const { sys, mk, run } = arena();
    const bot = mk(1, 0, 0, 0, 0, 'phantom');
    const enemy = mk(2, 1, 0, 15, 0, 'echo'); // behind the bot (+Z); the wall is at −Z
    only(sys, bot, 'signature');
    for (let i = 0; i < 20 && !sys.entities.some(e => e.kind === 'grappleHook'); i++) sys.botThink(bot, fight(enemy, bot, 35));
    expect(sys.entities.some(e => e.kind === 'grappleHook')).toBe(true);
    run(1.5);
    expect(bot.pos.z).toBeLessThan(-10); // reeled toward the far wall, away from the enemy
  });

  it('a healthy Phantom bot keeps its grapple', () => {
    const { sys, mk } = arena();
    const bot = mk(1, 0, 0, 0, 0, 'phantom');
    const enemy = mk(2, 1, 0, 15, 0, 'echo');
    only(sys, bot, 'signature');
    for (let i = 0; i < 20; i++) sys.botThink(bot, fight(enemy, bot, 100));
    expect(sys.entities.some(e => e.kind === 'grappleHook')).toBe(false);
  });

  it('a hurt Rift bot drops a launch pad at its feet and is thrown clear', () => {
    const { sys, mk, all, world } = arena();
    const bot = mk(1, 0, 0, 0, 0, 'rift');
    const enemy = mk(2, 1, 0, 10, 0, 'echo');
    only(sys, bot, 'signature');
    for (let i = 0; i < 20 && !sys.entities.some(e => e.kind === 'launchPad'); i++) sys.botThink(bot, fight(enemy, bot, 35));
    expect(sys.entities.some(e => e.kind === 'launchPad')).toBe(true);
    let peak = 0;
    for (let t = 0; t < 1; t += DT) {
      sys.preMove();
      for (const c of all) stepMover(c.mover, { forward: 0, right: 0, jump: false, walk: false, crouch: false, yaw: c.yaw }, world, DT);
      sys.update(DT);
      peak = Math.max(peak, bot.pos.y);
    }
    expect(peak).toBeGreaterThan(2);
  });
});
