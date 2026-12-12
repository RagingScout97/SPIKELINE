/**
 * Validation for every map (5v5 MATCH_MAPS + deathmatch SMALL_MAPS): spawns, dummies and nav
 * nodes stand clear on the ground, nav links are walkable straight lines, the graph is
 * connected; spike maps: both sites are reachable from the attacker spawn; small maps:
 * size, deathmatch spawn pool and nav coverage.
 *
 * MAP_ASCII=1 npx vitest run tests/unit/map  prints a 1 char = 1 m top-down view of each map
 * (north / defenders at the top).
 */
import { describe, expect, it } from 'vitest';
import { CollisionWorld, MASK } from '../../../src/physics/CollisionWorld';
import { MATCH_MAPS, SMALL_MAPS, mapsForMode, mapForMode } from '../../../src/map/maps';
import type { MapDef, NavNodeDef, Vec3T } from '../../../src/map/MapTypes';
import { propColliders } from '../../../src/map/propColliders';

const RADIUS = 0.3;
const HEIGHT = 1.8;

function buildWorld(map: MapDef): CollisionWorld {
  const world = new CollisionWorld();
  for (const b of map.blocks) {
    world.addBox({ x: b.min[0], y: b.min[1], z: b.min[2] }, { x: b.max[0], y: b.max[1], z: b.max[2] }, b.mask ?? MASK.ALL);
  }
  for (const c of propColliders(map)) {
    world.addBox({ x: c.min[0], y: c.min[1], z: c.min[2] }, { x: c.max[0], y: c.max[1], z: c.max[2] }, c.mask);
  }
  for (const r of map.ramps) {
    world.addRamp({ minX: r.min[0], minZ: r.min[1], maxX: r.max[0], maxZ: r.max[1], axis: r.axis, y0: r.y0, y1: r.y1, baseY: r.baseY });
  }
  return world;
}

const v = (p: Vec3T, dy = 0) => ({ x: p[0], y: p[1] + dy, z: p[2] });

function standable(world: CollisionWorld, p: Vec3T): string | null {
  if (world.overlapsAt(v(p, 0.05), RADIUS, HEIGHT)) return 'overlaps a collider';
  if (world.groundBelow(v(p), RADIUS, 0.1) === null) return 'no ground below';
  return null;
}

/** Links along stairs/ramps are exempt from the knee-height (y+0.5) check. */
const isSlopeLink = (a: NavNodeDef, b: NavNodeDef) =>
  (a.tags?.includes('stairs') ?? false) && (b.tags?.includes('stairs') ?? false);

function bfs(nav: NavNodeDef[], start: number): Set<number> {
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length) {
    const n = queue.shift()!;
    for (const l of nav[n].links) if (!seen.has(l)) { seen.add(l); queue.push(l); }
  }
  return seen;
}

const inSite = (map: MapDef, id: 'A' | 'B', p: Vec3T) => {
  const s = map.sites.find((x) => x.id === id)!;
  return p[0] >= s.min[0] && p[0] <= s.max[0] && p[2] >= s.min[1] && p[2] <= s.max[1];
};

function asciiMap(map: MapDef): string {
  const { min, max } = map.bounds;
  const rows: string[] = [];
  for (let z = max[1] - 1; z >= min[1]; z--) {
    let row = '';
    for (let x = min[0]; x < max[0]; x++) {
      const cx = x + 0.5, cz = z + 0.5;
      let ch = '.';
      for (const s of map.sites) {
        if (cx >= s.min[0] && cx <= s.max[0] && cz >= s.min[1] && cz <= s.max[1]) ch = s.id;
      }
      for (const r of map.ramps) if (cx >= r.min[0] && cx <= r.max[0] && cz >= r.min[1] && cz <= r.max[1]) ch = '/';
      let wall = false, cover = false, raised = false;
      for (const b of map.blocks) {
        if (cx < b.min[0] || cx > b.max[0] || cz < b.min[2] || cz > b.max[2]) continue;
        if (b.kind === 'cover') cover = true;
        else if (b.kind === 'floor' && b.max[1] > 0.1) raised = true;
        else if (b.kind !== 'floor' && b.kind !== 'ceiling' && b.max[1] - Math.max(b.min[1], 0) > 1 && b.min[1] < 1.2) wall = true;
        else if (b.kind === 'wall' && b.min[1] >= 1) ch = ch === '.' ? '-' : ch; // window header / lintel
      }
      if (raised) ch = '=';
      if (cover) ch = 'c';
      if (wall) ch = '#';
      if (map.nav.some((n) => Math.floor(n.pos[0]) === x && Math.floor(n.pos[2]) === z)) ch = 'o';
      row += ch;
    }
    rows.push(row);
  }
  return rows.join('\n');
}

const ALL_MAPS = [...MATCH_MAPS, ...SMALL_MAPS];

describe.each(ALL_MAPS.map((m) => [m.def.name, m.def] as const))('%s map', (_name, map) => {
  const spikeMap = map.sites.length > 0;
  const world = buildWorld(map);

  const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
  if (env.MAP_ASCII === '1') {
    console.log(`${map.name}: blocks=${map.blocks.length} ramps=${map.ramps.length} nav=${map.nav.length}\n${asciiMap(map)}`);
  }

  it('has 5 spawns per team, spaced at least 1.5 m apart', () => {
    for (const team of [map.spawns.attackers, map.spawns.defenders]) {
      expect(team).toHaveLength(5);
      for (let i = 0; i < team.length; i++) {
        for (let j = i + 1; j < team.length; j++) {
          expect(Math.hypot(team[i][0] - team[j][0], team[i][2] - team[j][2])).toBeGreaterThanOrEqual(1.5);
        }
      }
    }
  });

  it('spawns and dummies stand clear on the ground', () => {
    const pts = [...map.spawns.attackers, ...map.spawns.defenders, ...map.dummies, ...(map.dmSpawns ?? [])];
    const bad = pts.map((p) => [p, standable(world, p)] as const).filter(([, e]) => e);
    expect(bad).toEqual([]);
    expect(map.dummies).toHaveLength(6);
  });

  it('every nav node stands clear on the ground', () => {
    const bad = map.nav.map((n) => [n.id, n.pos, standable(world, n.pos)] as const).filter(([, , e]) => e);
    expect(bad).toEqual([]);
  });

  it('nav links are bidirectional and reference existing ids', () => {
    map.nav.forEach((n, i) => {
      expect(n.id).toBe(i);
      for (const l of n.links) {
        expect(map.nav[l]).toBeDefined();
        expect(map.nav[l].links).toContain(n.id);
      }
    });
  });

  it('every nav link is a clear straight walk', () => {
    const bad: string[] = [];
    for (const a of map.nav) {
      for (const id of a.links) {
        if (id < a.id) continue;
        const b = map.nav[id];
        if (!world.lineClear(v(a.pos, 1.0), v(b.pos, 1.0), MASK.MOVE)) bad.push(`${a.id}-${b.id} @1.0`);
        if (!isSlopeLink(a, b)) {
          if (!world.lineClear(v(a.pos, 0.5), v(b.pos, 0.5), MASK.MOVE)) bad.push(`${a.id}-${b.id} @0.5`);
          if (Math.abs(a.pos[1] - b.pos[1]) > 0.45) bad.push(`${a.id}-${b.id} height`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it('nav graph is fully connected', () => {
    expect(bfs(map.nav, 0).size).toBe(map.nav.length);
  });

  it.runIf(spikeMap)('each site has at least 3 site-tagged nodes inside its plant zone', () => {
    for (const id of ['A', 'B'] as const) {
      const tag = id === 'A' ? 'siteA' : 'siteB';
      const n = map.nav.filter((x) => x.tags?.includes(tag) && inSite(map, id, x.pos)).length;
      expect(n).toBeGreaterThanOrEqual(3);
    }
  });

  it.runIf(spikeMap)('both sites are reachable from the attacker spawn', () => {
    const start = map.nav.find((n) => n.tags?.includes('attackerSpawn'))!;
    const reach = bfs(map.nav, start.id);
    for (const tag of ['siteA', 'siteB']) {
      expect(map.nav.some((n) => n.tags?.includes(tag) && reach.has(n.id))).toBe(true);
    }
  });

  it('stays within the block budget', () => {
    expect(map.blocks.length).toBeLessThan(400);
  });
});

describe.each(SMALL_MAPS.map((m) => [m.def.name, m.def] as const))('%s (small deathmatch map)', (_name, map) => {
  const world = buildWorld(map);
  const flat = (a: Vec3T, b: Vec3T) => Math.hypot(a[0] - b[0], a[2] - b[2]);

  it('is 32-60 m across (32 m+ for 1v1 / 2v1 rooftops), has no spike sites and a boundary', () => {
    for (const k of [0, 1]) {
      const size = map.bounds.max[k] - map.bounds.min[k];
      expect(size).toBeGreaterThanOrEqual(32);
      expect(size).toBeLessThanOrEqual(60);
    }
    expect(map.sites).toEqual([]);
    expect(map.blocks.filter((b) => b.kind === 'boundary').length).toBeGreaterThanOrEqual(4);
  });

  it('has a large, spread-out deathmatch spawn pool, 1.5 m apart', () => {
    const sp = map.dmSpawns ?? [];
    expect(sp.length).toBeGreaterThanOrEqual(16);
    for (let i = 0; i < sp.length; i++) for (let j = i + 1; j < sp.length; j++) expect(flat(sp[i], sp[j])).toBeGreaterThanOrEqual(1.5);
    // Spread: spawns in every quadrant.
    for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) expect(sp.some((p) => p[0] * sx > 0 && p[2] * sz > 0)).toBe(true);
  });

  it('has elevation: walkable nav nodes above the ground floor', () => {
    expect(map.ramps.length).toBeGreaterThanOrEqual(2);
    expect(map.nav.filter((n) => n.pos[1] > 1).length).toBeGreaterThanOrEqual(10);
  });

  it('every spawn has a nav node within 3 m reachable by a clear line', () => {
    const bad = (map.dmSpawns ?? []).filter((p) => !map.nav.some((n) => Math.abs(n.pos[1] - p[1]) < 0.5 && flat(n.pos, p) < 3 &&
      world.lineClear(v(p, 0.5), v(n.pos, 0.5), MASK.MOVE)));
    expect(bad).toEqual([]);
  });

  it('nav covers the map densely', () => {
    const area = (map.bounds.max[0] - map.bounds.min[0]) * (map.bounds.max[1] - map.bounds.min[1]);
    expect(map.nav.length).toBeGreaterThan(area / 16);
  });
});

describe('small map registry', () => {
  it('lists the small maps for tdm and ffa only', () => {
    expect(SMALL_MAPS.length).toBeGreaterThanOrEqual(2);
    for (const mode of ['tdm', 'ffa'] as const) expect(mapsForMode(mode).map((m) => m.id)).toEqual(SMALL_MAPS.map((m) => m.id));
    expect(mapsForMode('spike').map((m) => m.id)).toEqual(MATCH_MAPS.map((m) => m.id));
    expect(mapForMode('ffa', 'CORALPOINT').id).toBe('coralpoint');
    expect(mapForMode('tdm', 'foundry').id).toBe(SMALL_MAPS[0].id);
    expect(new Set(ALL_MAPS.map((m) => m.id)).size).toBe(ALL_MAPS.length);
  });
});

describe('5v5 map registry', () => {
  it('has unique ids and names, Foundry first (default)', () => {
    expect(MATCH_MAPS[0].id).toBe('foundry');
    expect(new Set(MATCH_MAPS.map((m) => m.id)).size).toBe(MATCH_MAPS.length);
    expect(new Set(MATCH_MAPS.map((m) => m.def.name)).size).toBe(MATCH_MAPS.length);
  });

  it('every map has both plant sites, ult orbs and a boundary', () => {
    for (const { def } of MATCH_MAPS) {
      expect(def.sites.map((s) => s.id).sort()).toEqual(['A', 'B']);
      expect(def.ultOrbs?.length ?? 0).toBeGreaterThan(0);
      expect(def.blocks.filter((b) => b.kind === 'boundary').length).toBeGreaterThanOrEqual(4);
    }
  });
});
