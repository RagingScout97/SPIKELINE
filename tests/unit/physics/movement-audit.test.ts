/**
 * Movement audit (Stage 6 CP2): a real player body (stepMover + CollisionWorld)
 * walks every ramp up and down, runs into every ramp side, and tries to jump
 * onto every low box on every map. Catches "ramp doesn't work", "walked into
 * the ramp", "can't jump on that crate" and camera pops.
 */
import { describe, expect, it } from 'vitest';
import { createMover, stepMover, type MoveIntent, type MoverState } from '../../../src/player/Movement';
import { worldFromBlocks } from '../../../src/map/navgen';
import { MOVEMENT } from '../../../src/data/movement';
import type { CollisionWorld } from '../../../src/physics/CollisionWorld';
import type { MapDef, MapRampDef, MapBlockDef } from '../../../src/map/MapTypes';
import { ARENA } from '../../../src/map/maps/arena';
import { FOUNDRY } from '../../../src/map/maps/foundry';
import { TIDEWATER } from '../../../src/map/maps/tidewater';
import { LANTERNYARD } from '../../../src/map/maps/lanternyard';
import { CORALPOINT } from '../../../src/map/maps/coralpoint';

const DT = 1 / 60;
const MAPS: MapDef[] = [ARENA, FOUNDRY, TIDEWATER, LANTERNYARD, CORALPOINT];

/** Yaw that faces along +x / -x / +z / -z (0 looks toward -Z). */
const yawFor = (dx: number, dz: number) => Math.atan2(-dx, -dz);

interface Run { maxPop: number; airTicks: number; end: { x: number; y: number; z: number }; inside: boolean; maxGroundY: number }

/** Runs `secs` with the given intent; records the biggest one-tick height change and airborne ticks. */
function run(world: CollisionWorld, m: MoverState, intent: MoveIntent, secs: number, ramp?: MapRampDef, jumpAt?: (m: MoverState) => boolean): Run {
  let maxPop = 0, airTicks = 0, inside = false, maxGroundY = -Infinity;
  for (let t = 0; t < secs; t += DT) {
    const y0 = m.body.pos.y;
    intent.jump = jumpAt ? jumpAt(m) : false;
    stepMover(m, intent, world, DT);
    if (m.body.grounded) { maxPop = Math.max(maxPop, Math.abs(m.body.pos.y - y0)); maxGroundY = Math.max(maxGroundY, m.body.pos.y); }
    else airTicks++;
    if (ramp) {
      const h = world.rampHeight(world.ramps.find(r => r.minX === ramp.min[0] && r.minZ === ramp.min[1])!, m.body.pos.x, m.body.pos.z);
      if (h !== null && m.body.pos.y < h - 0.1 && m.body.pos.y > ramp.baseY - 0.05) inside = true;
    }
  }
  return { maxPop, airTicks, end: { ...m.body.pos }, inside, maxGroundY };
}

function placeOn(world: CollisionWorld, x: number, yHint: number, z: number): MoverState | null {
  const probe = { x, y: yHint + 0.6, z };
  const g = world.groundBelow(probe, MOVEMENT.radius, 1.2, 0);
  if (g === null) return null;
  if (world.overlapsAt({ x, y: g + 0.01, z }, MOVEMENT.radius, MOVEMENT.standHeight)) return null;
  const m = createMover(x, g, z);
  m.body.grounded = true;
  return m;
}

const intentFor = (yaw: number): MoveIntent => ({ forward: 1, right: 0, jump: false, walk: false, crouch: false, yaw });

interface RampCase { label: string; up: Run | null; down: Run | null; side: Run[] }

function auditRamps(map: MapDef, world: CollisionWorld): RampCase[] {
  return map.ramps.map((r, i) => {
    const ax = r.axis === 'x';
    const lo = ax ? r.min[0] : r.min[1], hi = ax ? r.max[0] : r.max[1];
    const cross = ax ? (r.min[1] + r.max[1]) / 2 : (r.min[0] + r.max[0]) / 2;
    const rising = r.y1 > r.y0; // surface rises toward +axis
    const lowEdge = rising ? lo : hi, highEdge = rising ? hi : lo, dir = rising ? 1 : -1;
    const yLow = Math.min(r.y0, r.y1), yHigh = Math.max(r.y0, r.y1);
    const at = (u: number, c: number) => (ax ? { x: u, z: c } : { x: c, z: u });
    const len = hi - lo;
    // Up: start 0.8 m before the low edge, run past the high edge.
    const s = at(lowEdge - dir * 0.8, cross);
    const mu = placeOn(world, s.x, yLow, s.z);
    const yawUp = ax ? yawFor(dir, 0) : yawFor(0, dir);
    const up = mu ? run(world, mu, intentFor(yawUp), (len + 2) / MOVEMENT.runSpeed + 0.6) : null;
    // Down: start 0.8 m past the high edge, run past the low edge.
    const e = at(highEdge + dir * 0.8, cross);
    const md = placeOn(world, e.x, yHigh, e.z);
    const yawDown = ax ? yawFor(-dir, 0) : yawFor(0, -dir);
    const down = md ? run(world, md, intentFor(yawDown), (len + 2) / MOVEMENT.runSpeed + 0.6) : null;
    // Sides: at 3/4 of the way up, run into each side from 0.8 m out.
    const side: Run[] = [];
    const u = lowEdge + dir * len * 0.75;
    const cmin = ax ? r.min[1] : r.min[0], cmax = ax ? r.max[1] : r.max[0];
    for (const sgn of [-1, 1]) {
      const c = sgn < 0 ? cmin - 0.8 : cmax + 0.8;
      const p = at(u, c);
      const ms = placeOn(world, p.x, r.baseY, p.z);
      if (!ms) continue;
      const yaw = ax ? yawFor(0, -sgn) : yawFor(-sgn, 0);
      side.push(run(world, ms, intentFor(yaw), 1.2, r));
    }
    return { label: `${map.name} ramp ${i} (${r.axis}, ${yLow}→${yHigh} over ${len} m)`, up, down, side };
  });
}

interface JumpCase { label: string; rise: number; ok: boolean; tried: number }

/** Every box whose top is `minRise`–`maxRise` above the floor next to it: can a running jump land on top? */
function auditJumps(map: MapDef, world: CollisionWorld, minRise = 0.5, maxRise = 1.3): JumpCase[] {
  const out: JumpCase[] = [];
  map.blocks.forEach((b: MapBlockDef, i) => {
    if (b.kind === 'floor' || b.kind === 'trim' || b.kind === 'ceiling' || b.kind === 'boundary') return;
    const w = b.max[0] - b.min[0], d = b.max[2] - b.min[2];
    if (w < 0.7 || d < 0.7) return;
    const top = b.max[1];
    const cx = (b.min[0] + b.max[0]) / 2, cz = (b.min[2] + b.max[2]) / 2;
    let tried = 0, ok = false, rise = 0;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const sx = dx ? (dx > 0 ? b.min[0] - 1.3 : b.max[0] + 1.3) : cx;
      const sz = dz ? (dz > 0 ? b.min[2] - 1.3 : b.max[2] + 1.3) : cz;
      const m = placeOn(world, sx, b.min[1], sz);
      if (!m) continue;
      rise = top - m.body.pos.y;
      if (rise < minRise || rise > maxRise) continue;
      // Nothing on top that blocks standing there.
      if (world.overlapsAt({ x: cx, y: top + 0.02, z: cz }, MOVEMENT.radius, MOVEMENT.standHeight)) continue;
      tried++;
      const face = (mm: MoverState) => dx ? Math.abs((dx > 0 ? b.min[0] : b.max[0]) - mm.body.pos.x) : Math.abs((dz > 0 ? b.min[2] : b.max[2]) - mm.body.pos.z);
      const r = run(world, m, intentFor(yawFor(dx, dz)), 1.4, undefined, mm => mm.body.grounded && face(mm) < 0.9);
      if (Math.abs(r.maxGroundY - top) < 0.05) { ok = true; break; }
    }
    if (tried) out.push({ label: `${map.name} block ${i} (${b.kind}, ${rise.toFixed(2)} m)`, rise, ok, tried });
  });
  return out;
}

describe.each(MAPS.map(m => [m.name, m] as const))('movement audit: %s', (_name, map) => {
  const world = worldFromBlocks(map.blocks, map.ramps);
  const ramps = auditRamps(map, world);

  it('every ramp can be run up and down without leaving the ground or popping', () => {
    for (const r of ramps) {
      const ax = map.ramps[ramps.indexOf(r)];
      const yHigh = Math.max(ax.y0, ax.y1), yLow = Math.min(ax.y0, ax.y1);
      expect(r.up, r.label).not.toBeNull();
      expect(r.up!.end.y, `${r.label} up`).toBeCloseTo(yHigh, 1);
      expect(r.up!.airTicks, `${r.label} up`).toBe(0);
      expect(r.up!.maxPop, `${r.label} up`).toBeLessThan(0.1);
      if (r.down) {
        expect(r.down.end.y, `${r.label} down`).toBeLessThan(yLow + 0.05);
        expect(r.down.airTicks, `${r.label} down`).toBe(0);
        expect(r.down.maxPop, `${r.label} down`).toBeLessThan(0.1);
      }
    }
  });

  it('ramp sides are solid: running into one never puts the body inside the wedge', () => {
    for (const r of ramps) for (const s of r.side) expect(s.inside, r.label).toBe(false);
  });

  it('waist-high boxes (0.5–1.3 m) can be jumped onto', () => {
    const low = auditJumps(map, world);
    expect(low.length).toBeGreaterThan(0);
    const bad = low.filter(j => !j.ok).map(j => j.label);
    expect(bad).toEqual([]);
  });

  it('full cover (1.9 m and higher) cannot be jumped onto', () => {
    const tall = auditJumps(map, world, 1.9, 4);
    expect(tall.length).toBeGreaterThan(0); // the check is not vacuous
    const climbed = tall.filter(j => j.ok).map(j => j.label);
    expect(climbed).toEqual([]);
  });
});
