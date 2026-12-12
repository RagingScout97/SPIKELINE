/**
 * Bot tactics on Foundry (headless): attackers vary site and plan, defenders
 * spread over both sites, holders shift between hold points, bodies never
 * overlap, a dropped spike is picked up, outnumbered defenders save, and bots
 * crouch- / jump-peek in fights.
 */
import { describe, expect, it } from 'vitest';
import { createSim, DT, type Sim } from './botHarness';
import { BOTS, BOT_TACTICS } from '../../../src/data/bots';
import { RULES } from '../../../src/data/rules';
import { BotController } from '../../../src/ai/BotController';
import type { BotDirector, BotPlan } from '../../../src/ai/BotDirector';
import { Combatant } from '../../../src/entities/Combatant';
import { WeaponInstance } from '../../../src/weapons/WeaponLogic';
import { WEAPONS } from '../../../src/data/weapons';
import type { V3 } from '../../../src/utils/math';

const hdist = (a: V3, b: V3) => Math.hypot(a.x - b.x, a.z - b.z);
const siteCentre = (sim: Sim, id: 'A' | 'B'): V3 => {
  const d = sim.map.sites.find((s) => s.id === id)!;
  return { x: (d.min[0] + d.max[0]) / 2, y: d.y, z: (d.min[1] + d.max[1]) / 2 };
};

/** Smallest horizontal gap between two living, vertically overlapping characters. */
function minGap(sim: Sim): number {
  let m = Infinity;
  const a = sim.all;
  for (let i = 0; i < a.length; i++) {
    if (!a[i].alive) continue;
    for (let j = i + 1; j < a.length; j++) {
      if (!a[j].alive || Math.abs(a[i].pos.y - a[j].pos.y) > 1.7) continue;
      m = Math.min(m, hdist(a[i].pos, a[j].pos));
    }
  }
  return m;
}

interface RoundLog { seed: number; strategy: string; target: string | null; entered: Set<string>; minGap: number; winner: string | null; crouchPeeks: number; jumps: number }

function playRound(seed: number, maxTime = 150): RoundLog {
  const sim = createSim(seed);
  const entered = new Set<string>();
  let gap = Infinity, winner: string | null = null, crouchPeeks = 0, jumps = 0;
  const engaged = new Set<number>();
  sim.bus.on('jump', (e) => { if (engaged.has(e.id)) jumps++; });
  while (sim.time < maxTime && !winner) {
    engaged.clear();
    for (const b of sim.bots) if (b.state === 'ENGAGE') engaged.add(b.c.id);
    winner = sim.step();
    for (const b of sim.bots) {
      if (!b.c.alive) continue;
      if (b.state === 'ENGAGE' && b.c.mover.crouching) crouchPeeks++;
      if (b.c.team === 'attackers') { const s = sim.dirs.attackers.siteAt(b.c.pos); if (s) entered.add(s.id); }
    }
    gap = Math.min(gap, minGap(sim));
  }
  const log = { seed, strategy: sim.dirs.attackers.strategy, target: sim.dirs.attackers.targetSite, entered, minGap: gap, winner, crouchPeeks, jumps };
  sim.dispose();
  return log;
}

describe('Bot tactics (Foundry)', () => {
  const rounds = [1, 2, 3, 4, 5, 6, 7, 8].map((s) => playRound(s));
  for (const r of rounds) {
    console.log(`seed ${r.seed}: ${r.strategy} → ${r.target}, entered ${[...r.entered].join('') || '-'}, winner ${r.winner}, ` +
      `min gap ${r.minGap.toFixed(3)} m, crouch-peek ticks ${r.crouchPeeks}, fight jumps ${r.jumps}`);
  }

  it('attackers reach more than one site and use more than one plan across seeded rounds', () => {
    const sites = new Set<string>();
    for (const r of rounds) for (const s of r.entered) sites.add(s);
    expect(sites.size).toBeGreaterThan(1);
    expect(new Set(rounds.map((r) => r.strategy)).size).toBeGreaterThan(1);
    expect(new Set(rounds.map((r) => r.target)).size).toBeGreaterThan(1);
  });

  it('every round still reaches a result', () => {
    for (const r of rounds) expect(r.winner, `seed ${r.seed}`).not.toBeNull();
  });

  it('no two characters overlap beyond a small epsilon over whole rounds', () => {
    for (const r of rounds) expect(r.minGap, `seed ${r.seed}`).toBeGreaterThan(BOTS.bodySeparation - 0.05);
  });

  it('bots crouch-peek and jump in fights somewhere across the rounds', () => {
    expect(rounds.reduce((s, r) => s + r.crouchPeeks, 0)).toBeGreaterThan(0);
    expect(rounds.reduce((s, r) => s + r.jumps, 0)).toBeGreaterThan(0);
  });

  it('attack plans: rush keeps everyone on one lane, default sends a lurker elsewhere, split uses two lanes', () => {
    for (let seed = 1; seed <= 24; seed++) {
      const sim = createSim(seed);
      const d = sim.dirs.attackers;
      const roles = sim.all.filter((c) => c.team === 'attackers').map((c) => d.roleOf(c.id)!);
      if (d.strategy === 'rush') expect(roles.every((r) => r.kind === 'entry' && r.site === d.targetSite)).toBe(true);
      if (d.strategy === 'default') expect(roles.filter((r) => r.kind === 'lurk' && r.site !== d.targetSite).length).toBe(1);
      if (d.strategy === 'split') {
        const n = roles.filter((r) => r.kind === 'flank').length;
        expect(n).toBeGreaterThanOrEqual(1);
        expect(n).toBeLessThanOrEqual(BOT_TACTICS.splitFlankers);
      }
      // The carrier always goes with the entry group.
      expect(d.roleOf(sim.spike.carrierId)?.kind).toBe('entry');
      sim.dispose();
    }
  });
});

describe('Defender setup', () => {
  it('defenders cover both sites at round start (anchor per site + rotator) and shift between hold points', () => {
    for (const seed of [1, 2, 3, 4]) {
      const sim = createSim(seed);
      sim.active.attackers = false; // attackers stay in spawn: an uncontested setup
      const d = sim.dirs.defenders;
      const defenders = sim.all.filter((c) => c.team === 'defenders');
      const roles = defenders.map((c) => d.roleOf(c.id)!);
      for (const id of ['A', 'B'] as const) expect(roles.some((r) => r.kind === 'anchor' && r.site === id), `seed ${seed} anchor ${id}`).toBe(true);
      expect(roles.some((r) => r.kind === 'rotator')).toBe(true);
      const start = new Map<number, V3[]>();
      for (let t = 0; t < 40; t += DT) {
        sim.step();
        if (t > 15) for (const b of sim.bots) {
          if (b.c.team !== 'defenders' || b.state !== 'HOLD') continue;
          const list = start.get(b.c.id) ?? [];
          list.push({ ...b.c.pos });
          start.set(b.c.id, list);
        }
      }
      for (const id of ['A', 'B'] as const) {
        const near = Math.min(...defenders.map((c) => hdist(c.pos, siteCentre(sim, id))));
        expect(near, `seed ${seed} site ${id}`).toBeLessThan(BOT_TACTICS.siteAreaRadius + 6);
      }
      // Not everyone stacks one site.
      const onA = defenders.filter((c) => hdist(c.pos, siteCentre(sim, 'A')) < hdist(c.pos, siteCentre(sim, 'B'))).length;
      expect(onA, `seed ${seed}`).toBeGreaterThan(0);
      expect(onA, `seed ${seed}`).toBeLessThan(defenders.length);
      // Holders do not stand frozen: at least one shifted by > 1 m while holding.
      let shifted = 0;
      for (const list of start.values()) {
        const span = Math.max(...list.map((p) => hdist(p, list[0])));
        if (span > 1) shifted++;
      }
      expect(shifted, `seed ${seed}`).toBeGreaterThan(0);
      sim.dispose();
    }
  });
});

describe('Spike and team state', () => {
  it('a dropped spike gets picked up by an attacker bot', () => {
    for (const seed of [1, 2, 3]) {
      const sim = createSim(seed);
      sim.active.defenders = false; // nobody contests the pickup
      for (let t = 0; t < 6; t += DT) sim.step();
      const carrier = sim.all.find((c) => c.id === sim.spike.carrierId)!;
      carrier.health.damage(1000, 1);
      let pickedBy = -1;
      sim.bus.on('spike', (e) => { if (e.kind === 'pickedUp') pickedBy = e.id; });
      sim.step();
      expect(sim.spike.phase).toBe('dropped');
      expect(sim.dirs.attackers.teamState().spikeDropped).toBe(true);
      expect(sim.dirs.defenders.teamState().enemiesAlive).toBe(4);
      for (let t = 0; t < 25 && pickedBy < 0; t += DT) sim.step();
      expect(pickedBy, `seed ${seed}`).toBeGreaterThanOrEqual(0);
      expect(sim.all.find((c) => c.id === pickedBy)!.team).toBe('attackers');
      expect(sim.dirs.attackers.teamState().spikeDropped).toBe(false);
      sim.dispose();
    }
  });

  function plantedSim(seed: number, defAlive: number) {
    const sim = createSim(seed);
    const atk = sim.all[0];
    const p = sim.nav.nodePos(sim.nav.nodesWithTag('siteA')[0]);
    atk.placeAt(p.x, p.y, p.z, 0);
    atk.mover.body.grounded = true;
    atk.interact = true;
    for (let t = 0; t < RULES.plantTime + 0.5 && sim.spike.phase !== 'planted'; t += DT) sim.spike.update(DT, sim.all, true);
    atk.interact = false;
    expect(sim.spike.phase).toBe('planted');
    sim.all.filter((c) => c.team === 'defenders').slice(defAlive).forEach((c) => c.health.damage(1000, 1));
    return sim;
  }
  const blastDist = (q: { x: number; y: number; z: number }, s: { x: number; y: number; z: number }) => Math.hypot(q.x - s.x, q.y - s.y, q.z - s.z);

  it('outnumbered defenders sometimes save (out of the blast) and sometimes retake; even numbers retake', () => {
    const stages = new Set<string>();
    for (let seed = 1; seed <= 10; seed++) {
      const sim = plantedSim(seed, 1);
      sim.active.attackers = false;
      for (let t = 0; t < 1; t += DT) sim.step();
      const d = sim.dirs.defenders as BotDirector;
      stages.add(d.stage);
      if (d.stage === 'save') {
        for (const c of sim.all.filter((c) => c.team === 'defenders' && c.alive)) expect(blastDist(d.planFor(c).pos, sim.spike.pos)).toBeGreaterThan(RULES.spikeBlastRadius);
      }
      sim.dispose();
    }
    expect(stages).toEqual(new Set(['save', 'retake']));
    const even = plantedSim(5, 5);
    even.active.attackers = false;
    for (let t = 0; t < 1; t += DT) even.step();
    expect((even.dirs.defenders as BotDirector).stage).toBe('retake');
    even.dispose();
  });

  it('post-plant attackers run out of the blast before the spike goes off', () => {
    const sim = plantedSim(5, 5);
    sim.active.defenders = false;
    for (let t = 0; t < 0.5; t += DT) sim.step();
    const d = sim.dirs.attackers as BotDirector;
    const atk = sim.all.filter((c) => c.team === 'attackers' && c.alive);
    expect(atk.some((c) => blastDist(d.planFor(c).pos, sim.spike.pos) < RULES.spikeBlastRadius)).toBe(true);
    sim.spike.timer = 4;
    for (let t = 0; t < 0.5; t += DT) sim.step();
    for (const c of atk) expect(blastDist(d.planFor(c).pos, sim.spike.pos)).toBeGreaterThan(RULES.spikeBlastRadius);
    sim.dispose();
  });

  it('attack routes vary: the same bot does not take the same role and lane every round', () => {
    const seen = new Map<number, Set<string>>();
    for (let seed = 1; seed <= 16; seed++) {
      const sim = createSim(seed);
      const d = sim.dirs.attackers;
      for (const c of sim.all.filter((c) => c.team === 'attackers' && c.id !== sim.spike.carrierId)) {
        const r = d.roleOf(c.id)!;
        if (!seen.has(c.id)) seen.set(c.id, new Set());
        seen.get(c.id)!.add(`${r.kind}:${r.site}:${r.lane}`);
      }
      sim.dispose();
    }
    for (const routes of seen.values()) expect(routes.size).toBeGreaterThanOrEqual(3);
  });
});

describe('Body separation in a doorway', () => {
  it('two groups crossing one doorway head-on all get through without overlapping', () => {
    const sim = createSim(1);
    const ctx = sim.ctx;
    // Fresh line-up: 3 bots each side of the B main choke, same team (no fighting).
    const names = { a: ['bExit', 'bTun2', 'bTun1'], b: ['bEntry', 'bFront', 'bP1'] };
    const byPos = (x: number, z: number) => {
      let best = 0, bd = Infinity;
      for (let i = 0; i < sim.nav.size; i++) { const q = sim.nav.nodePos(i); const d = Math.hypot(q.x - x, q.z - z); if (d < bd) { bd = d; best = i; } }
      return best;
    };
    const nodeAt: Record<string, [number, number]> = { bExit: [-47, 8], bTun2: [-47, 2], bTun1: [-47, -4], bEntry: [-47, 18], bFront: [-40, 18], bP1: [-40, 24] };
    const people: Combatant[] = [];
    const goals: V3[] = [];
    const plans = new Map<number, BotPlan>();
    const side = (from: string[], to: string[]) => from.forEach((n, i) => {
      const c = new Combatant(100 + people.length, n, 'attackers', false, 100);
      c.loadout.secondary = new WeaponInstance(WEAPONS.pistol);
      c.activeSlot = 'secondary';
      const p = sim.nav.nodePos(byPos(...nodeAt[n]));
      c.placeAt(p.x, p.y, p.z, 0);
      const g = sim.nav.nodePos(byPos(...nodeAt[to[i]]));
      goals.push(g);
      plans.set(c.id, { kind: 'hold', pos: { ...g }, look: null, aggressive: false, walk: false, version: 1, alts: [] });
      people.push(c);
    });
    side(names.a, names.b);
    side(names.b, names.a);
    const director = {
      planFor: (c: Combatant) => plans.get(c.id)!,
      reportEnemy: () => {}, recentSighting: () => null, recentIntel: () => null, siteAt: () => null,
    } as unknown as BotDirector;
    const local = { ...ctx, combatants: () => people };
    const bots = people.map((c) => new BotController(c, local, sim.nav, director));
    for (const b of bots) b.resetForRound();
    let gap = Infinity, t = 0;
    for (; t < 25; t += DT) {
      for (const b of bots) b.update(DT);
      for (let i = 0; i < people.length; i++) for (let j = i + 1; j < people.length; j++) {
        if (Math.abs(people[i].pos.y - people[j].pos.y) < 1.7) gap = Math.min(gap, hdist(people[i].pos, people[j].pos));
      }
      if (people.every((c, i) => hdist(c.pos, goals[i]) < 1.5)) break;
    }
    for (let i = 0; i < people.length; i++) expect(hdist(people[i].pos, goals[i]), people[i].name).toBeLessThan(1.5);
    expect(gap).toBeGreaterThan(BOTS.bodySeparation - 0.05);
    for (const b of bots) b.dispose();
    sim.dispose();
  });
});
