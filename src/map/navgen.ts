/**
 * Automatic nav-graph builder for small arena maps (deathmatch). Samples a grid
 * of standable points on every floor level, links neighbours that are a clear,
 * level, supported straight walk, and threads each ramp with a 3-node chain
 * (tagged 'stairs') joined to the nearest nodes at both ends.
 *
 * Runs once when a map module loads. Pure logic (CollisionWorld only, no three.js).
 */
import { CollisionWorld, MASK } from '../physics/CollisionWorld';
import type { MapBlockDef, MapRampDef, NavNodeDef, Vec2T, Vec3T } from './MapTypes';
import { MOVEMENT } from '../data/movement';

export interface NavGenOptions {
  /** Grid spacing in metres. */
  step: number;
  /** Clearance radius a node needs from walls (> body radius so bots do not hug walls). */
  clearance?: number;
  /** Tags added to nodes inside these rectangles (e.g. cover / spawn zones). */
  tagZones?: { tag: string; min: Vec2T; max: Vec2T }[];
  /** false = keep every component (debugging); default keeps only the largest. */
  prune?: boolean;
}

const v = (p: Vec3T, dy = 0) => ({ x: p[0], y: p[1] + dy, z: p[2] });

export function worldFromBlocks(blocks: readonly MapBlockDef[], ramps: readonly MapRampDef[]): CollisionWorld {
  const world = new CollisionWorld();
  for (const b of blocks) world.addBox({ x: b.min[0], y: b.min[1], z: b.min[2] }, { x: b.max[0], y: b.max[1], z: b.max[2] }, b.mask ?? MASK.ALL);
  for (const r of ramps) world.addRamp({ minX: r.min[0], minZ: r.min[1], maxX: r.max[0], maxZ: r.max[1], axis: r.axis, y0: r.y0, y1: r.y1, baseY: r.baseY });
  return world;
}

function inRamp(ramps: readonly MapRampDef[], x: number, z: number, pad: number): boolean {
  return ramps.some(r => x >= r.min[0] - pad && x <= r.max[0] + pad && z >= r.min[1] - pad && z <= r.max[1] + pad);
}

/** Builds the nav graph for the given geometry within `bounds`. */
export function generateNav(blocks: readonly MapBlockDef[], ramps: readonly MapRampDef[],
  bounds: { min: Vec2T; max: Vec2T }, opts: NavGenOptions): NavNodeDef[] {
  const world = worldFromBlocks(blocks, ramps);
  const clr = opts.clearance ?? 0.55;
  const step = opts.step;
  // Every walkable top height (ground + platform tops).
  // (Decor floor patches a few mm above the slab count as the same level.)
  const tops = [...new Set(blocks.filter(b => b.kind === 'floor').map(b => +b.max[1].toFixed(3)))].sort((a, b) => b - a);
  const levels: number[] = [];
  for (const t of tops) if (!levels.some(l => l - t < 0.05)) levels.push(t);
  const nodes: NavNodeDef[] = [];
  const standable = (p: Vec3T) => !world.overlapsAt(v(p, 0.05), clr, 1.8) && world.groundBelow(v(p), 0.3, 0.1) !== null;

  const x0 = bounds.min[0] + step / 2, z0 = bounds.min[1] + step / 2;
  for (let x = x0; x < bounds.max[0]; x += step) {
    for (let z = z0; z < bounds.max[1]; z += step) {
      if (inRamp(ramps, x, z, 0.6)) continue;
      for (const y of levels) {
        const p: Vec3T = [+x.toFixed(2), y, +z.toFixed(2)];
        const g = world.groundBelow(v(p), 0.3, 0.06);
        if (standable(p) && g !== null && y - g < 0.05) nodes.push({ id: nodes.length, pos: p, links: [] });
      }
    }
  }

  const link = (a: NavNodeDef, b: NavNodeDef) => {
    if (a.links.includes(b.id)) return;
    a.links.push(b.id); b.links.push(a.id);
  };
  /** A level, wall-free, floor-supported, ramp-free straight walk (with side clearance). */
  const walkable = (a: Vec3T, b: Vec3T): boolean => {
    if (Math.abs(a[1] - b[1]) > 0.05) return false;
    const dx = b[0] - a[0], dz = b[2] - a[2], len = Math.hypot(dx, dz);
    const ox = (-dz / len) * 0.4, oz = (dx / len) * 0.4;
    for (const [hx, hz, hy] of [[0, 0, 0.5], [0, 0, 1.0], [ox, oz, 0.5], [-ox, -oz, 0.5]]) {
      if (!world.lineClear({ x: a[0] + hx, y: a[1] + hy, z: a[2] + hz }, { x: b[0] + hx, y: b[1] + hy, z: b[2] + hz }, MASK.MOVE)) return false;
    }
    const n = Math.ceil(len / 0.5);
    for (let i = 1; i < n; i++) {
      const t = i / n, x = a[0] + dx * t, z = a[2] + dz * t;
      if (inRamp(ramps, x, z, 0.3)) return false;
      if (world.groundBelow({ x, y: a[1], z }, 0.05, 0.08) === null) return false;
    }
    return true;
  };
  const maxD = step * Math.SQRT2 + 0.01;
  // Bucket nodes by grid cell so only neighbours are compared (large maps have thousands of nodes).
  const cell = (x: number, z: number) => `${Math.floor(x / maxD)},${Math.floor(z / maxD)}`;
  const buckets = new Map<string, number[]>();
  nodes.forEach((n, i) => { const k = cell(n.pos[0], n.pos[2]); const b = buckets.get(k); if (b) b.push(i); else buckets.set(k, [i]); });
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i].pos, cx = Math.floor(a[0] / maxD), cz = Math.floor(a[2] / maxD);
    for (let ox = -1; ox <= 1; ox++) for (let oz = -1; oz <= 1; oz++) {
      for (const j of buckets.get(`${cx + ox},${cz + oz}`) ?? []) {
        if (j <= i) continue;
        const b = nodes[j].pos;
        if (Math.hypot(a[0] - b[0], a[2] - b[2]) <= maxD && walkable(a, b)) link(nodes[i], nodes[j]);
      }
    }
  }
  // Block stairs: nodes on different levels are linked when the floor between them rises in
  // steps a player walks up (each ≤ stepHeight, no drops, standing headroom all the way).
  const stairWalk = (a: Vec3T, b: Vec3T): boolean => {
    const [lo, hi] = a[1] < b[1] ? [a, b] : [b, a];
    const rise = hi[1] - lo[1];
    if (rise < 0.05 || rise > 6) return false;
    const dx = hi[0] - lo[0], dz = hi[2] - lo[2], len = Math.hypot(dx, dz), k = Math.ceil(len / 0.2);
    let prev = lo[1];
    for (let i = 1; i <= k; i++) {
      const t = i / k, x = lo[0] + dx * t, z = lo[2] + dz * t;
      if (inRamp(ramps, x, z, 0.1)) return false;
      const g = world.groundBelow({ x, y: hi[1] + 0.02, z }, 0.05, rise + 0.1, 0);
      if (g === null || g < prev - 0.02 || g - prev > MOVEMENT.stepHeight + 0.01) return false;
      // Headroom (from above the next riser, so the step in front does not count as a wall).
      if (world.overlapsAt({ x, y: g + MOVEMENT.stepHeight + 0.02, z }, MOVEMENT.radius, MOVEMENT.standHeight - MOVEMENT.stepHeight - 0.1)) return false;
      prev = g;
    }
    return Math.abs(prev - hi[1]) < 0.05;
  };
  const maxStair = step * 3.5, reach = Math.ceil(maxStair / maxD);
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i].pos, cx = Math.floor(a[0] / maxD), cz = Math.floor(a[2] / maxD);
    for (let ox = -reach; ox <= reach; ox++) for (let oz = -reach; oz <= reach; oz++) {
      for (const j of buckets.get(`${cx + ox},${cz + oz}`) ?? []) {
        if (j <= i) continue;
        const b = nodes[j].pos;
        if (Math.abs(a[1] - b[1]) < 0.05 || Math.hypot(a[0] - b[0], a[2] - b[2]) > maxStair) continue;
        if (stairWalk(a, b)) link(nodes[i], nodes[j]);
      }
    }
  }
  // Keep link order deterministic (as the old all-pairs loop produced: ascending ids).
  for (const n of nodes) n.links.sort((x, y) => x - y);

  // Ramps: low end (ground) → middle → high end (top), joined to nearby grid nodes.
  for (const r of ramps) {
    const along = r.axis === 'x' ? 0 : 2;
    const lo = along === 0 ? [r.min[0], r.max[0]] : [r.min[1], r.max[1]];
    const across = along === 0 ? (r.min[1] + r.max[1]) / 2 : (r.min[0] + r.max[0]) / 2;
    const lowAtMin = r.y0 < r.y1;
    const lowCoord = lowAtMin ? lo[0] - 0.7 : lo[1] + 0.7;
    const highCoord = lowAtMin ? lo[1] + 0.7 : lo[0] - 0.7;
    const midCoord = (lo[0] + lo[1]) / 2;
    const mk = (c: number, y: number): Vec3T => (along === 0 ? [+c.toFixed(2), y, +across.toFixed(2)] : [+across.toFixed(2), y, +c.toFixed(2)]);
    const low = mk(lowCoord, r.baseY), high = mk(highCoord, Math.max(r.y0, r.y1)), mid = mk(midCoord, +((r.y0 + r.y1) / 2).toFixed(3));
    const chain = [low, mid, high].map(p => {
      const n: NavNodeDef = { id: nodes.length, pos: p, links: [], tags: ['stairs'] };
      nodes.push(n);
      return n;
    });
    link(chain[0], chain[1]); link(chain[1], chain[2]);
    for (const end of [chain[0], chain[2]]) {
      const near = nodes.filter(n => !n.tags?.includes('stairs') && Math.abs(n.pos[1] - end.pos[1]) < 0.05 &&
        Math.hypot(n.pos[0] - end.pos[0], n.pos[2] - end.pos[2]) <= step * 1.6)
        .filter(n => {
          // Leaving a ramp end: the walk must not cross the ramp itself.
          const a = end.pos, b = n.pos;
          for (const [hy] of [[0.5], [1.0]]) if (!world.lineClear(v(a, hy), v(b, hy), MASK.MOVE)) return false;
          const len = Math.hypot(b[0] - a[0], b[2] - a[2]), k = Math.ceil(len / 0.5);
          for (let i = 1; i <= k; i++) {
            const t = i / k, x = a[0] + (b[0] - a[0]) * t, z = a[2] + (b[2] - a[2]) * t;
            if (x >= r.min[0] && x <= r.max[0] && z >= r.min[1] && z <= r.max[1]) return false;
            if (world.groundBelow({ x, y: a[1], z }, 0.05, 0.08) === null) return false;
          }
          return true;
        });
      for (const n of near) link(end, n);
    }
  }

  for (const z of opts.tagZones ?? []) {
    for (const n of nodes) {
      if (n.pos[0] >= z.min[0] && n.pos[0] <= z.max[0] && n.pos[2] >= z.min[1] && n.pos[2] <= z.max[1]) (n.tags ??= []).push(z.tag);
    }
  }
  return opts.prune === false ? nodes : pruneToLargest(nodes);
}

/** Keeps the largest connected component (isolated nooks would strand bots) and renumbers ids. */
function pruneToLargest(nodes: NavNodeDef[]): NavNodeDef[] {
  const comp = new Int32Array(nodes.length).fill(-1);
  let best = -1, bestSize = 0;
  for (let s = 0, c = 0; s < nodes.length; s++) {
    if (comp[s] >= 0) continue;
    const q = [s]; comp[s] = c; let size = 0;
    while (q.length) { const n = q.pop()!; size++; for (const l of nodes[n].links) if (comp[l] < 0) { comp[l] = c; q.push(l); } }
    if (size > bestSize) { bestSize = size; best = c; }
    c++;
  }
  const map = new Map<number, number>();
  const kept = nodes.filter((n, i) => comp[i] === best);
  kept.forEach((n, i) => map.set(n.id, i));
  return kept.map((n, i) => ({ id: i, pos: n.pos, links: n.links.filter(l => map.has(l)).map(l => map.get(l)!), ...(n.tags ? { tags: n.tags } : {}) }));
}
