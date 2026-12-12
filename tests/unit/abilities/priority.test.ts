// Ability framework + the four priority abilities (Smoke Orb, Flash Burst,
// Scanner Pulse, Dash), tested headlessly in a small walled arena.
import { describe, expect, it } from 'vitest';
import { EventBus } from '../../../src/core/EventBus';
import type { GameEvents } from '../../../src/core/events';
import { CollisionWorld, MASK } from '../../../src/physics/CollisionWorld';
import { ShootingSystem } from '../../../src/weapons/ShootingSystem';
import { Combatant } from '../../../src/entities/Combatant';
import { AbilitySystem } from '../../../src/abilities/AbilitySystem';
import { Economy } from '../../../src/gameplay/Economy';
import { stepMover } from '../../../src/player/Movement';
import { makeRng } from '../../../src/utils/rng';
import { PHANTOM } from '../../../src/data/agents/phantom';
import { MIST } from '../../../src/data/agents/mist';
import { ECHO } from '../../../src/data/agents/echo';

const DT = 1 / 60;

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
  return { world, bus, sys, all, mk, run };
}

describe('ability framework', () => {
  it('every agent has four abilities in Z/Q/E/X order', () => {
    for (const a of [PHANTOM, MIST, ECHO]) expect(a.abilities.map(x => x.slot)).toEqual(['ability1', 'ability2', 'signature', 'ultimate']);
  });

  it('using an ability spends a charge; an empty slot refuses', () => {
    const { sys, mk } = arena();
    const c = mk(1, 0, 0, 0, 0, 'phantom');
    expect(sys.stateOf(c)!.charges[1]).toBe(1); // Dash: 1 free charge
    expect(sys.activate(c, 'ability2')).toBe('ok');
    expect(sys.stateOf(c)!.charges[1]).toBe(0);
    expect(sys.activate(c, 'ability2')).toBe('empty');
  });

  it('abilities are disabled outside the live round', () => {
    const { sys, mk } = arena();
    const c = mk(1, 0, 0, 0, 0, 'phantom');
    sys.enabled = false;
    expect(sys.activate(c, 'ability2')).toBe('disabled');
  });

  it('charges are bought in the buy phase, capped at max, and refundable', () => {
    const { sys, mk } = arena();
    const c = mk(1, 0, 0, 0, 0, 'phantom');
    const eco = new Economy();
    eco.resetHalf([c.id]); eco.beginRound(); eco.add(c.id, 1000);
    const price = PHANTOM.abilities[0].price;
    expect(sys.buyCharge(c, 'ability1', eco)).toBe(true); // 1 free + 1 bought = max 2
    expect(sys.buyCharge(c, 'ability1', eco)).toBe(false);
    expect(eco.get(c.id)).toBe(1800 - price);
    expect(sys.sellCharge(c, 'ability1', eco)).toBe(true);
    expect(eco.get(c.id)).toBe(1800);
    expect(sys.buyCharge(c, 'signature', eco)).toBe(false); // signatures are not sold
  });

  it('ult points come from kills and deaths; the ultimate needs the full cost', () => {
    const { sys, mk, bus } = arena();
    const a = mk(1, 0, 0, 0, 0, 'phantom'), b = mk(2, 1, 0, -5, Math.PI, 'mist');
    expect(sys.check(a, 'ultimate')).toBe('ult');
    for (let i = 0; i < 7; i++) bus.emit('kill', { killerId: a.id, victimId: b.id, weaponId: 'rifle', headshot: false, wallbang: false });
    expect(sys.stateOf(a)!.ult).toBe(7);
    expect(sys.stateOf(b)!.ult).toBe(MIST.abilities[3].ultPoints);
    expect(sys.check(a, 'ultimate')).toBe('ok');
  });

  it('signature recharges after its cooldown', () => {
    const { sys, mk, run } = arena();
    const c = mk(1, 0, 0, 0, 0, 'echo'); // Tracking Dart: recharge 35 s
    sys.stateOf(c)!.charges[2] = 0;
    sys.stateOf(c)!.recharge = 1;
    run(1.1);
    expect(sys.stateOf(c)!.charges[2]).toBe(1);
  });
});

describe('Smoke Orb', () => {
  it('lands, blooms into a sight-blocking sphere and expires', () => {
    const { sys, mk, run } = arena();
    const c = mk(1, 0, 0, 0, 0, 'mist');
    c.pitch = 0.15;
    expect(sys.activate(c, 'ability1')).toBe('ok');
    run(3);
    const smoke = sys.entities.find(e => e.kind === 'smokeOrb')!;
    expect(smoke.state).toBe('smoke');
    expect(smoke.blocksSight).toBe(true);
    // Line straight through the smoke is blocked; a line well beside it is not.
    const p = smoke.pos;
    expect(sys.canSee({ x: p.x, y: 1.6, z: p.z + 10 }, { x: p.x, y: 1.6, z: p.z - 10 })).toBe(false);
    expect(sys.canSee({ x: p.x + 10, y: 1.6, z: p.z + 10 }, { x: p.x + 10, y: 1.6, z: p.z - 10 })).toBe(true);
    run(MIST.abilities[0].params.duration + 1);
    expect(sys.entities.some(e => e.kind === 'smokeOrb')).toBe(false);
  });
});

describe('Flash Burst', () => {
  const FB = PHANTOM.abilities[0].params;

  it('blinds everyone looking at it (the thrower too), not those facing away or behind walls', () => {
    const { sys, mk, run } = arena();
    const thrower = mk(1, 0, 0, 0, 0, 'phantom'); // looks toward −Z
    const facing = mk(2, 1, 0, -17, Math.PI, 'mist'); // looks toward +Z (at the flash)
    const away = mk(3, 1, 3, -17, 0, 'mist'); // looks toward −Z (away)
    const hidden = mk(4, 1, 0, -26, Math.PI, 'mist'); // behind the wall
    thrower.pitch = 0.05;
    expect(sys.activate(thrower, 'ability1')).toBe('ok');
    run(FB.fuse + 0.1);
    expect(facing.status.blind).toBeGreaterThan(1);
    expect(away.status.blind).toBe(0);
    expect(hidden.status.blind).toBe(0);
    // Self-flash: the thrower still watching their own flash is blinded too.
    expect(thrower.status.blind).toBeGreaterThan(1);
  });

  it('does not blind a thrower who turns away before it bursts', () => {
    const { sys, mk, run } = arena();
    const thrower = mk(1, 0, 0, 0, 0, 'phantom');
    thrower.pitch = 0.05;
    expect(sys.activate(thrower, 'ability1')).toBe('ok');
    thrower.yaw = Math.PI; // turn round to face +Z, away from the flash
    run(FB.fuse + 0.1);
    expect(thrower.status.blind).toBe(0);
  });

  it('flies as a glowing, trailing projectile and winds up (event + swelling) before it pops', () => {
    const { sys, mk, run, bus } = arena();
    const thrower = mk(1, 0, 0, 0, 0, 'phantom');
    const phases: { phase: string; t: number }[] = [];
    let t = 0;
    bus.on('ability', e => { if (e.abilityId === 'flashBurst') phases.push({ phase: e.phase, t }); });
    thrower.pitch = 0.05;
    sys.activate(thrower, 'ability1');
    const flash = sys.entities.find(e => e.kind === 'flashBurst')!;
    expect(flash.shape).toMatchObject({ glow: true, fx: 'flash', trail: 'glow' });
    let maxCharge = 0;
    for (; t < FB.fuse + 0.1; t += 1 / 60) {
      run(1 / 60);
      if (flash.state === 'fly') maxCharge = Math.max(maxCharge, flash.shape!.charge ?? 0);
    }
    const windup = phases.find(p => p.phase === 'windup');
    const pop = phases.find(p => p.phase === 'impact');
    expect(windup && pop).toBeTruthy();
    // The tell comes about `windup` seconds before the pop — time to turn.
    expect(pop!.t - windup!.t).toBeGreaterThan(FB.windup - 0.05);
    expect(maxCharge).toBeGreaterThan(0.8);
    // Fuse long enough to react to the throw (≈ human reaction + a flick).
    expect(FB.fuse).toBeGreaterThanOrEqual(0.7);
  });

  it('turning away during the windup (before the pop) avoids the blind', () => {
    const { sys, mk, run } = arena();
    const thrower = mk(1, 0, 0, 0, 0, 'phantom'); // throws toward −Z, then looks away
    const victim = mk(2, 1, 0, -17, Math.PI, 'mist'); // watching the flash come in
    thrower.pitch = 0.05;
    expect(sys.activate(thrower, 'ability1')).toBe('ok');
    thrower.yaw = Math.PI;
    run(FB.fuse - FB.windup + 0.05); // the windup has started: victim sees it swell…
    expect(victim.status.blind).toBe(0);
    victim.yaw = 0; // …and turns away before the pop
    run(FB.windup + 0.1);
    expect(sys.entities.find(e => e.kind === 'flashBurst')?.state ?? 'burst').toBe('burst');
    expect(victim.status.blind).toBe(0);
    expect(thrower.status.blind).toBe(0);
  });

  it('blindness is decided at the pop: looking at it then blinds, even after looking away in flight', () => {
    const { sys, mk, run } = arena();
    const thrower = mk(1, 0, 0, 0, 0, 'phantom');
    const victim = mk(2, 1, 0, -17, 0, 'mist'); // facing away while it flies
    thrower.pitch = 0.05;
    expect(sys.activate(thrower, 'ability1')).toBe('ok');
    thrower.yaw = Math.PI;
    run(FB.fuse - 0.1);
    expect(victim.status.blind).toBe(0);
    victim.yaw = Math.PI; // turns to look at it just before it pops
    run(0.2);
    expect(victim.status.blind).toBeGreaterThan(1);
  });

  it('the whiteout fades in quickly but not instantly, and eases out', () => {
    const { mk } = arena();
    const c = mk(1, 0, 0, 0, 0, 'mist');
    c.status.applyBlind(2);
    expect(c.status.blindAlpha()).toBe(0);
    c.status.update(1 / 60);
    const first = c.status.blindAlpha();
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(0.5);
    for (let i = 0; i < 7; i++) c.status.update(1 / 60);
    expect(c.status.blindAlpha()).toBeGreaterThan(0.95);
    // A second flash while blinded does not restart the fade-in.
    c.status.applyBlind(3);
    expect(c.status.blindAlpha()).toBeGreaterThan(0.95);
    // Smooth tail: monotonic decrease to 0.
    let last = 1;
    for (let t = 0; t < 3.2; t += 1 / 60) {
      c.status.update(1 / 60);
      const a = c.status.blindAlpha();
      expect(a).toBeLessThanOrEqual(last + 1e-9);
      last = a;
    }
    expect(last).toBe(0);
  });
});

describe('Scanner Pulse', () => {
  it('sticks to a wall and reveals enemies in its line of sight only', () => {
    const { sys, mk, run } = arena();
    const scout = mk(1, 0, 0, 0, 0, 'echo');
    const seen = mk(2, 1, 8, -14, 0, 'mist'); // in front of the wall, visible from the bolt
    const behind = mk(3, 1, 0, -30, 0, 'mist'); // behind the wall
    expect(sys.activate(scout, 'ability2')).toBe('ok');
    run(1.2);
    const bolt = sys.entities.find(e => e.kind === 'reconScanner')!;
    expect(bolt.state).toBe('stuck');
    expect(bolt.pos.z).toBeGreaterThan(-20.5); // stuck on the wall's front face
    expect(seen.status.reveal).toBeGreaterThan(0);
    expect(behind.status.reveal).toBe(0);
  });

  it('can be shot off the wall', () => {
    const { sys, mk, run, bus } = arena();
    const scout = mk(1, 0, 0, 0, 0, 'echo');
    sys.activate(scout, 'ability2');
    run(0.6);
    const bolt = sys.entities.find(e => e.kind === 'reconScanner')!;
    bus.emit('impact', { point: bolt.pos, normal: { x: 0, y: 0, z: 1 }, owner: bolt, damage: 50, shooterId: 9 });
    run(DT);
    expect(sys.entities.some(e => e.kind === 'reconScanner')).toBe(false);
  });
});

describe('Dash', () => {
  it('moves the user several metres in the look direction when standing still', () => {
    const { sys, mk, run } = arena();
    const c = mk(1, 0, 0, 0, 0, 'phantom');
    expect(sys.activate(c, 'ability2')).toBe('ok');
    run(0.6);
    const p = PHANTOM.abilities[1].params;
    expect(-c.pos.z).toBeGreaterThan(p.speed * p.time * 0.75);
    expect(Math.abs(c.pos.x)).toBeLessThan(0.1);
  });
});

describe('vision', () => {
  it('canSee respects world walls', () => {
    const { sys } = arena();
    expect(sys.canSee({ x: 0, y: 1.6, z: 0 }, { x: 0, y: 1.6, z: -30 })).toBe(false);
    expect(sys.world.lineClear({ x: 0, y: 1.6, z: 0 }, { x: 0, y: 1.6, z: -10 }, MASK.VISION)).toBe(true);
  });
});

describe('solid ability colliders', () => {
  it('a wall placed on top of a player pushes them out instead of trapping them', () => {
    const { sys, mk } = arena();
    const c = mk(1, 0, 0.2, 5, 0, 'aegis');
    const e = sys.spawn(c, 'barrierWall', 'barrierWall', { x: 0, y: 0, z: 5 }, { life: 5 });
    sys.addCollider(e, { x: -3, y: 0, z: 4.75 }, { x: 3, y: 2.6, z: 5.25 }, MASK.ALL);
    expect(sys.world.overlapsAt(c.mover.body.pos, c.mover.body.radius, c.mover.body.height)).toBeFalsy();
  });
});
