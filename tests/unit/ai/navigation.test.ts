/**
 * BotNavigation on Foundry: A* returns connected, walkable paths between the
 * spawns and both sites, and the nearest-node lookup prefers reachable nodes.
 */
import { describe, expect, it } from 'vitest';
import { MASK } from '../../../src/physics/CollisionWorld';
import { FOUNDRY } from '../../../src/map/maps/foundry';
import { BotNavigation } from '../../../src/ai/BotNavigation';
import { makeRng } from '../../../src/utils/rng';
import type { V3 } from '../../../src/utils/math';
import { CollisionWorld } from '../../../src/physics/CollisionWorld';
import type { MapDef } from '../../../src/map/MapTypes';

function buildWorld(map: MapDef): CollisionWorld {
  const world = new CollisionWorld();
  for (const b of map.blocks) {
    world.addBox({ x: b.min[0], y: b.min[1], z: b.min[2] }, { x: b.max[0], y: b.max[1], z: b.max[2] }, b.mask ?? MASK.ALL);
  }
  for (const r of map.ramps) {
    world.addRamp({ minX: r.min[0], minZ: r.min[1], maxX: r.max[0], maxZ: r.max[1], axis: r.axis, y0: r.y0, y1: r.y1, baseY: r.baseY });
  }
  return world;
}

const world = buildWorld(FOUNDRY);
const nav = new BotNavigation(FOUNDRY, world);
const p = (a: readonly number[]): V3 => ({ x: a[0], y: a[1], z: a[2] });
/** A standable point inside the plant footprint (the footprint centre holds the plant crate). */
const siteCentre = (id: 'A' | 'B'): V3 => nav.nodePos(nav.nodesWithTag(`site${id}`)[0]);

/** Consecutive points must be connected by a line clear of MOVE colliders at y+1. */
function assertWalkable(path: V3[]): void {
  expect(path.length).toBeGreaterThan(1);
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    const clear = world.lineClear({ x: a.x, y: a.y + 1, z: a.z }, { x: b.x, y: b.y + 1, z: b.z }, MASK.MOVE);
    expect(clear, `segment ${i - 1}->${i} (${a.x},${a.z})->(${b.x},${b.z})`).toBe(true);
  }
}

describe('BotNavigation (Foundry)', () => {
  it('indexes tags', () => {
    expect(nav.nodesWithTag('siteA').length).toBeGreaterThan(0);
    expect(nav.nodesWithTag('siteB').length).toBeGreaterThan(0);
    expect(nav.nodesWithTag('nope')).toEqual([]);
    const r = nav.randomNodeWithTag('cover', makeRng(1));
    expect(nav.hasTag(r, 'cover')).toBe(true);
    expect(nav.randomNodeWithTag('nope', makeRng(1))).toBe(-1);
  });

  it('finds walkable paths from both spawns to each site', () => {
    for (const spawn of [...FOUNDRY.spawns.attackers, ...FOUNDRY.spawns.defenders]) {
      for (const site of ['A', 'B'] as const) {
        const path = nav.findPath(p(spawn), siteCentre(site));
        assertWalkable([p(spawn), ...path]);
        const end = path[path.length - 1];
        expect(Math.hypot(end.x - siteCentre(site).x, end.z - siteCentre(site).z)).toBeLessThan(0.01);
      }
    }
  });

  it('finds a walkable path from site A to site B and back', () => {
    const ab = nav.findPath(siteCentre('A'), siteCentre('B'));
    assertWalkable([siteCentre('A'), ...ab]);
    const ba = nav.findPath(siteCentre('B'), siteCentre('A'));
    assertWalkable([siteCentre('B'), ...ba]);
  });

  it('node paths follow graph links', () => {
    const a = nav.nodesWithTag('attackerSpawn')[0], b = nav.nodesWithTag('siteB')[0];
    const ids = nav.findNodePath(a, b)!;
    expect(ids[0]).toBe(a);
    expect(ids[ids.length - 1]).toBe(b);
    for (let i = 1; i < ids.length; i++) expect(nav.nodes[ids[i - 1]].links).toContain(ids[i]);
    expect(nav.findNodePath(a, b)).toBe(ids); // cached
  });

  it('nearest node prefers one with a clear line of travel', () => {
    // Just inside the B Link room, next to its west wall: the nearest node must be reachable.
    const q = { x: -33, y: 0, z: 9 };
    const n = nav.nearestNode(q);
    const np = nav.nodePos(n);
    expect(world.lineClear({ x: q.x, y: 0.5, z: q.z }, { x: np.x, y: 0.5, z: np.z }, MASK.MOVE)).toBe(true);
  });

  it('pointBack interpolates along the route', () => {
    const a = nav.nodesWithTag('attackerSpawn')[0], b = nav.nodesWithTag('siteA')[0];
    const ids = nav.findNodePath(a, b)!;
    const end = nav.nodePos(ids[ids.length - 1]);
    const q = nav.pointBack(ids, 5);
    expect(Math.hypot(q.x - end.x, q.z - end.z)).toBeLessThanOrEqual(5.01);
    expect(nav.pointBack(ids, 1e6)).toEqual(nav.nodePos(ids[0]));
  });
});
