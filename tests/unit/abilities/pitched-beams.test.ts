// Beam/line abilities follow the caster's aim pitch: Breach Wave / Earthbreaker
// (wide beams through walls) and Tracking Dart (thin beam, stopped by walls).
import { describe, expect, it } from 'vitest';
import { EventBus } from '../../../src/core/EventBus';
import type { GameEvents } from '../../../src/core/events';
import { CollisionWorld } from '../../../src/physics/CollisionWorld';
import { ShootingSystem } from '../../../src/weapons/ShootingSystem';
import { Combatant } from '../../../src/entities/Combatant';
import { AbilitySystem } from '../../../src/abilities/AbilitySystem';
import { stepMover } from '../../../src/player/Movement';
import { makeRng } from '../../../src/utils/rng';
import { RIFT } from '../../../src/data/agents/rift';

const DT = 1 / 60;

/** Floor plus a 5 m high platform 12–16 m in front (−Z) of the origin. */
function arena() {
  const world = new CollisionWorld();
  world.addBox({ x: -40, y: -1, z: -40 }, { x: 40, y: 0, z: 40 });
  world.addBox({ x: -3, y: 0, z: -16 }, { x: 3, y: 5, z: -12 });
  const bus = new EventBus<GameEvents>();
  const rng = makeRng(3);
  const all: Combatant[] = [];
  const shooting = new ShootingSystem(world, bus, rng, () => all);
  const sys = new AbilitySystem(world, bus, rng, shooting, () => all);
  sys.enabled = true;
  const mk = (id: number, squad: 0 | 1, x: number, y: number, z: number, agent: string) => {
    const c = new Combatant(id, `c${id}`, squad === 0 ? 'attackers' : 'defenders', id === 1, 100);
    c.squad = squad;
    c.placeAt(x, y, z, 0);
    all.push(c);
    sys.setAgent(c, agent);
    return c;
  };
  const run = (seconds: number) => { for (let t = 0; t < seconds; t += DT) { sys.preMove(); for (const c of all) stepMover(c.mover, { forward: 0, right: 0, jump: false, walk: false, crouch: false, yaw: c.yaw }, world, DT); sys.update(DT); } };
  return { sys, mk, run };
}

describe('pitched beams', () => {
  it('a breach wave aimed up hits the target on the platform and misses the one at foot level', () => {
    const { sys, mk, run } = arena();
    const user = mk(1, 0, 0, 0, 0, 'rift');
    const high = mk(2, 1, 0, 5, -14, 'mist'); // on the platform
    const low = mk(3, 1, 0.5, 0, -8, 'mist'); // on the floor, straight ahead
    run(DT);
    expect(high.pos.y).toBeCloseTo(5, 2);
    sys.lookAt(user, { x: high.pos.x, y: high.pos.y + 1.2, z: high.pos.z });
    expect(user.pitch).toBeGreaterThan(0.25);
    sys.stateOf(user)!.charges[0] = 1;
    expect(sys.activate(user, 'ability1')).toBe('ok');
    const wave = sys.entities.find(e => e.kind === 'breachWave')!;
    expect(wave.shape!.pitch).toBeCloseTo(user.pitch, 3); // the telegraph tilts with the aim
    run(RIFT.abilities[0].params.delay + 0.05);
    expect(high.status.blind).toBeGreaterThan(0);
    expect(low.status.blind).toBe(0);
  });

  it('the same wave cast flat hits the foot-level target (and not the platform)', () => {
    const { sys, mk, run } = arena();
    const user = mk(1, 0, 0, 0, 0, 'rift');
    const high = mk(2, 1, 0, 5, -14, 'mist');
    const low = mk(3, 1, 0.5, 0, -8, 'mist');
    run(DT);
    user.pitch = 0;
    sys.stateOf(user)!.charges[0] = 1;
    expect(sys.activate(user, 'ability1')).toBe('ok');
    run(RIFT.abilities[0].params.delay + 0.05);
    expect(low.status.blind).toBeGreaterThan(0);
    expect(high.status.blind).toBe(0);
  });

  it('a wide wave never reaches behind its caster', () => {
    const { sys, mk, run } = arena();
    const user = mk(1, 0, 0, 0, 0, 'rift');
    const behind = mk(2, 1, 0, 0, 2.5, 'mist'); // within the beam radius, but behind
    run(DT);
    user.pitch = 0;
    sys.stateOf(user)!.charges[0] = 1;
    sys.activate(user, 'ability1');
    run(RIFT.abilities[0].params.delay + 0.05);
    expect(behind.status.blind).toBe(0);
  });

  it('a tracking dart aimed up tags the platform target and its beam visual is pitched', () => {
    const { sys, mk, run } = arena();
    const user = mk(1, 0, 0, 0, 0, 'echo');
    const high = mk(2, 1, 0, 5, -14, 'mist');
    run(DT);
    sys.lookAt(user, { x: high.pos.x, y: high.pos.y + 1.2, z: high.pos.z });
    expect(sys.activate(user, 'signature')).toBe('ok');
    expect(high.status.reveal).toBeGreaterThan(0);
    const beam = sys.entities.find(e => e.kind === 'trackingDart')!;
    expect(beam.state).toBe('hit');
    expect(beam.shape!.pitch!).toBeGreaterThan(0.25);
    // Its length is the 3D path, longer than the flat distance to the target.
    expect(beam.shape!.size.x).toBeGreaterThan(14);
    expect(beam.pos.y).toBeGreaterThan(3); // midpoint up the slope, not at eye height
  });
});
