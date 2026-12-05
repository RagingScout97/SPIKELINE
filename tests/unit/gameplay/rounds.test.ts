import { describe, expect, it } from 'vitest';
import { EventBus } from '../../../src/core/EventBus';
import type { GameEvents } from '../../../src/core/events';
import { RoundManager } from '../../../src/gameplay/RoundManager';
import { SpikeSystem } from '../../../src/gameplay/SpikeSystem';
import { Combatant } from '../../../src/entities/Combatant';
import { RULES } from '../../../src/data/rules';
import type { MapSiteDef } from '../../../src/map/MapTypes';

const SITES: MapSiteDef[] = [{ id: 'A', min: [0, 0], max: [10, 10], y: 0 }, { id: 'B', min: [30, 0], max: [40, 10], y: 0 }];

function setup() {
  const bus = new EventBus<GameEvents>();
  const rm = new RoundManager(bus);
  const spike = new SpikeSystem(SITES, bus);
  const atk = new Combatant(1, 'a', 'attackers', false, 100);
  const def = new Combatant(2, 'd', 'defenders', false, 100);
  atk.placeAt(5, 0, 5, 0); def.placeAt(6, 0, 5, 0);
  atk.mover.body.grounded = def.mover.body.grounded = true;
  rm.startMatch(); spike.reset(atk);
  return { bus, rm, spike, atk, def, all: [atk, def] };
}
/** Advances both systems for `seconds` at 1/30 s. */
function run(s: ReturnType<typeof setup>, seconds: number, alive = () => [s.atk.alive ? 1 : 0, s.def.alive ? 1 : 0]) {
  for (let t = 0; t < seconds; t += 1 / 30) {
    s.spike.update(1 / 30, s.all, s.rm.phase === 'live' || s.rm.phase === 'planted');
    const [a, d] = alive();
    s.rm.update(1 / 30, a, d, s.spike);
  }
}

describe('RoundManager + SpikeSystem', () => {
  it('buy phase then live; time expiry gives defenders the round', () => {
    const s = setup();
    expect(s.rm.phase).toBe('buy');
    run(s, RULES.buyTime + 0.1);
    expect(s.rm.phase).toBe('live');
    run(s, RULES.roundTime + 0.1);
    expect(s.rm.phase).toBe('roundEnd');
    expect(s.rm.lastResult?.winnerSide).toBe('defenders');
    expect(s.rm.score).toEqual([0, 1]);
  });

  it('cannot plant during buy phase; plant takes plantTime; moving cancels', () => {
    const s = setup();
    s.atk.interact = true;
    run(s, 2);
    expect(s.spike.plantProgress).toBe(0);
    run(s, RULES.buyTime);
    expect(s.spike.plantProgress).toBeGreaterThan(0);
    s.atk.mover.body.vel.x = 3; // moving
    run(s, 0.1);
    expect(s.spike.plantProgress).toBe(0);
    s.atk.mover.body.vel.x = 0;
    run(s, RULES.plantTime + 0.1);
    expect(s.spike.phase).toBe('planted');
    expect(s.spike.site).toBe('A');
    expect(s.rm.phase).toBe('planted');
  });

  it('attackers dead after plant: round continues until detonation', () => {
    const s = setup();
    s.atk.interact = true;
    run(s, RULES.buyTime + RULES.plantTime + 0.2);
    s.atk.interact = false;
    s.atk.health.damage(500);
    run(s, 1);
    expect(s.rm.phase).toBe('planted');
    run(s, RULES.spikeTimer);
    expect(s.spike.phase).toBe('detonated');
    expect(s.rm.lastResult?.winnerSide).toBe('attackers');
  });

  it('defuse wins for defenders; interruption keeps checkpoint progress', () => {
    const s = setup();
    s.atk.interact = true;
    run(s, RULES.buyTime + RULES.plantTime + 0.2);
    s.atk.interact = false;
    s.def.placeAt(s.spike.pos.x + 0.5, 0, s.spike.pos.z, 0); s.def.mover.body.grounded = true;
    s.def.interact = true;
    run(s, RULES.defuseTime * 0.6);
    s.def.interact = false;
    run(s, 0.1);
    expect(s.spike.defuseProgress).toBeCloseTo(RULES.defuseCheckpoint, 5);
    s.def.interact = true;
    run(s, RULES.defuseTime * 0.5 + 0.1);
    expect(s.spike.phase).toBe('defused');
    expect(s.rm.lastResult?.winnerSide).toBe('defenders');
  });

  it('carrier death drops the spike; another attacker picks it up', () => {
    const s = setup();
    const atk2 = new Combatant(3, 'a2', 'attackers', false, 100);
    atk2.placeAt(20, 0, 20, 0);
    s.all.push(atk2);
    run(s, RULES.buyTime + 0.1);
    s.atk.health.damage(500);
    run(s, 0.1);
    expect(s.spike.phase).toBe('dropped');
    atk2.placeAt(s.spike.pos.x + 0.5, 0, s.spike.pos.z, 0);
    run(s, 0.1, () => [1, 1]);
    expect(s.spike.phase).toBe('carried');
    expect(s.spike.carrierId).toBe(3);
  });

  it('sides swap at half; first to roundsToWin ends the match', () => {
    const s = setup();
    const kinds: string[] = [];
    s.bus.on('round', e => kinds.push(e.kind));
    // Attackers (squad 0 first half) always eliminated → defenders win every round.
    for (let r = 0; r < 20 && s.rm.phase !== 'matchEnd'; r++) {
      run(s, RULES.buyTime + 0.1, () => [1, 1]);
      run(s, 0.1, () => [0, 1]);
      run(s, RULES.roundEndTime + 0.1, () => [1, 1]);
    }
    expect(kinds).toContain('sideSwap');
    expect(s.rm.phase).toBe('matchEnd');
    // Squad 1 defended for the first 6 rounds (6 wins), squad 0 defends after the swap and wins 7.
    expect(s.rm.score[0]).toBe(RULES.roundsToWin);
    expect(s.rm.winner).toBe(0);
  });
});
