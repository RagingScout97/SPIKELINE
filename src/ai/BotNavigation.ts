/**
 * Waypoint navigation for bots: a graph built from `MapDef.nav` (bidirectional
 * links) with A* search. Pure logic — no three.js, no DOM.
 *
 * Paths are lists of world points (node positions, ending at the requested goal).
 * Node-to-node routes are cached; the per-call cost is two "nearest node with a
 * clear line" lookups plus copying the cached route into a fresh array.
 */
import type { CollisionWorld } from '../physics/CollisionWorld';
import { MASK } from '../physics/CollisionWorld';
import type { MapDef, NavNodeDef } from '../map/MapTypes';
import type { Rng } from '../utils/rng';
import type { V3 } from '../utils/math';

/** Height above the feet at which travel lines are tested (knee: catches walls and crates). */
const KNEE = 0.5;
/** How many nearest nodes are tested for a clear line before falling back to the closest. */
const NEAREST_CANDIDATES = 8;
/** Vertical distance weighs more than horizontal when picking the nearest node (floors). */
const Y_WEIGHT = 3;
/** Max height difference for a straight-line "walkable" test (stairs/ramps are not straight). */
const MAX_STRAIGHT_DY = 0.6;
/** Half-width offset for the clearance test of a straight walk (> body radius, so corners are not clipped). */
const CLEARANCE = 0.4;

/** 2D segment (x0,z0)→(x1,z1) vs axis-aligned rectangle (slab test). */
/** Horizontal distance from (x, z) to a box's footprint (0 inside). */
function rectDist(x: number, z: number, b: { minX: number; maxX: number; minZ: number; maxZ: number }): number {
  const dx = Math.max(b.minX - x, 0, x - b.maxX), dz = Math.max(b.minZ - z, 0, z - b.maxZ);
  return Math.hypot(dx, dz);
}

function segHitsRect(x0: number, z0: number, x1: number, z1: number, minX: number, minZ: number, maxX: number, maxZ: number): boolean {
  let t0 = 0, t1 = 1;
  const dx = x1 - x0, dz = z1 - z0;
  for (const [p, d, lo, hi] of [[x0, dx, minX, maxX], [z0, dz, minZ, maxZ]] as const) {
    if (Math.abs(d) < 1e-9) { if (p < lo || p > hi) return false; continue; }
    let a = (lo - p) / d, b = (hi - p) / d;
    if (a > b) { const t = a; a = b; b = t; }
    t0 = Math.max(t0, a); t1 = Math.min(t1, b);
    if (t0 > t1) return false;
  }
  return true;
}

const tmpA: V3 = { x: 0, y: 0, z: 0 };
const tmpB: V3 = { x: 0, y: 0, z: 0 };

export class BotNavigation {
  /** Node positions as V3 (index = node id). Do not mutate. */
  readonly points: readonly V3[];
  readonly nodes: readonly NavNodeDef[];
  private readonly tagIndex = new Map<string, number[]>();
  private readonly cache = new Map<number, readonly number[] | null>();
  // A* scratch (allocated once).
  private readonly g: Float64Array;
  private readonly f: Float64Array;
  private readonly came: Int32Array;
  private readonly state: Uint8Array;
  private readonly order: number[];
  private readonly dist: Float64Array;

  /**
   * @param world Collision world for "clear line of travel" checks (nearest node,
   *   corner smoothing). Strongly recommended; without it every straight line counts as clear.
   */
  constructor(readonly map: MapDef, private readonly world: CollisionWorld | null = null) {
    this.nodes = map.nav;
    this.points = map.nav.map((n) => ({ x: n.pos[0], y: n.pos[1], z: n.pos[2] }));
    for (const n of map.nav) {
      for (const t of n.tags ?? []) {
        let list = this.tagIndex.get(t);
        if (!list) { list = []; this.tagIndex.set(t, list); }
        list.push(n.id);
      }
    }
    const n = map.nav.length;
    this.g = new Float64Array(n); this.f = new Float64Array(n);
    this.came = new Int32Array(n); this.state = new Uint8Array(n);
    this.order = Array.from({ length: n }, (_, i) => i);
    this.dist = new Float64Array(n);
  }

  /** Number of nodes. */
  get size(): number { return this.nodes.length; }

  /** Position of node `id` (shared object, do not mutate). */
  nodePos(id: number): V3 { return this.points[id]; }

  /** True when node `id` carries `tag`. */
  hasTag(id: number, tag: string): boolean { return this.nodes[id].tags?.includes(tag) ?? false; }

  /** Ids of every node carrying `tag` (shared array, do not mutate). */
  nodesWithTag(tag: string): readonly number[] { return this.tagIndex.get(tag) ?? []; }

  /** A random node carrying `tag`, or -1 when there is none. */
  randomNodeWithTag(tag: string, rng: Rng): number {
    const list = this.nodesWithTag(tag);
    return list.length ? list[Math.floor(rng() * list.length) % list.length] : -1;
  }

  /**
   * Nearest node to `p`. With `requireClear` (default) the nearest node with a clear
   * straight line of travel (knee height) is preferred; falls back to the closest.
   */
  nearestNode(p: V3, requireClear = true): number {
    const n = this.nodes.length;
    const d = this.dist, order = this.order;
    for (let i = 0; i < n; i++) {
      const q = this.points[i];
      d[i] = Math.hypot(q.x - p.x, q.z - p.z) + Math.abs(q.y - p.y) * Y_WEIGHT;
      order[i] = i;
    }
    order.sort((a, b) => d[a] - d[b]);
    if (!requireClear) return order[0];
    const k = Math.min(NEAREST_CANDIDATES, n);
    for (let i = 0; i < k; i++) {
      const id = order[i];
      if (this.lineOfTravel(p, this.points[id])) return id;
    }
    return order[0];
  }

  /**
   * True when a body can walk the straight line a→b: similar heights and no MOVE
   * collider crossing the centre line or either shoulder line at knee height.
   */
  canWalkStraight(a: V3, b: V3): boolean {
    if (Math.abs(a.y - b.y) > MAX_STRAIGHT_DY) return false;
    const dx = b.x - a.x, dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 1e-3) return true;
    if (!this.lineOfTravel(a, b)) return false;
    const ox = (-dz / len) * CLEARANCE, oz = (dx / len) * CLEARANCE;
    for (const s of [1, -1]) {
      tmpA.x = a.x + ox * s; tmpA.y = a.y + KNEE; tmpA.z = a.z + oz * s;
      tmpB.x = b.x + ox * s; tmpB.y = b.y + KNEE; tmpB.z = b.z + oz * s;
      if (this.world && !this.world.lineClear(tmpA, tmpB, MASK.MOVE)) return false;
    }
    return true;
  }

  /** Centre-line knee-height test only (cheap). */
  private lineOfTravel(a: V3, b: V3): boolean {
    tmpA.x = a.x; tmpA.y = a.y + KNEE; tmpA.z = a.z;
    tmpB.x = b.x; tmpB.y = b.y + KNEE; tmpB.z = b.z;
    return this.world ? this.world.lineClear(tmpA, tmpB, MASK.MOVE) : true;
  }

  /**
   * A* between two node ids. Returns the node id sequence (start..goal), or null
   * when unreachable. Results are cached and shared — do not mutate.
   */
  findNodePath(start: number, goal: number): readonly number[] | null {
    const key = start * this.nodes.length + goal;
    const hit = this.cache.get(key);
    if (hit !== undefined) return hit;
    const res = this.astar(start, goal);
    this.cache.set(key, res);
    return res;
  }

  /**
   * True when the link a→b crosses a temporary MOVE collider (ability walls etc.;
   * boxes with an owner), widened by the body clearance. The static map is already
   * baked into the links, so only owned boxes are checked.
   */
  linkBlockedByDynamic(a: V3, b: V3): boolean {
    if (!this.world) return false;
    const y = Math.min(a.y, b.y) + KNEE;
    for (const bx of this.world.boxes) {
      if (bx.owner === undefined || bx.owner === null || !(bx.mask & MASK.MOVE)) continue;
      if (bx.maxY < y || bx.minY > y + 1) continue;
      // A link that starts inside the clearance margin (a wall dropped right next
      // to a node) and leads away from the wall only counts as blocked if it
      // crosses the wall itself; otherwise
      // every way out of that node would look blocked and the bot would be
      // judged walled in.
      const inMargin = a.x >= bx.minX - CLEARANCE && a.x <= bx.maxX + CLEARANCE && a.z >= bx.minZ - CLEARANCE && a.z <= bx.maxZ + CLEARANCE;
      const leaving = inMargin && rectDist(b.x, b.z, bx) > rectDist(a.x, a.z, bx) + 0.25;
      const c = leaving ? 0 : CLEARANCE;
      if (segHitsRect(a.x, a.z, b.x, b.z, bx.minX - c, bx.minZ - c, bx.maxX + c, bx.maxZ + c)) return true;
    }
    return false;
  }

  private hasDynamicBoxes(): boolean {
    if (!this.world) return false;
    for (const bx of this.world.boxes) if (bx.owner !== undefined && bx.owner !== null && (bx.mask & MASK.MOVE)) return true;
    return false;
  }

  private astar(start: number, goal: number, avoidDynamic = false): number[] | null {
    if (start === goal) return [start];
    const n = this.nodes.length, g = this.g, f = this.f, came = this.came, st = this.state;
    g.fill(Infinity); st.fill(0); came.fill(-1);
    const P = this.points, gp = P[goal];
    const h = (i: number) => Math.hypot(P[i].x - gp.x, P[i].y - gp.y, P[i].z - gp.z);
    g[start] = 0; f[start] = h(start); st[start] = 1;
    const open: number[] = [start];
    while (open.length) {
      // Linear scan: graphs are ~100 nodes, cheaper than a heap.
      let bi = 0;
      for (let i = 1; i < open.length; i++) if (f[open[i]] < f[open[bi]]) bi = i;
      const cur = open[bi];
      open[bi] = open[open.length - 1]; open.pop();
      if (cur === goal) {
        const out: number[] = [];
        for (let c = goal; c !== -1; c = came[c]) out.push(c);
        return out.reverse();
      }
      st[cur] = 2;
      for (const nb of this.nodes[cur].links) {
        if (nb < 0 || nb >= n || st[nb] === 2) continue;
        const a = P[cur], b = P[nb];
        if (avoidDynamic && this.linkBlockedByDynamic(a, b)) continue;
        const ng = g[cur] + Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
        if (ng < g[nb]) {
          g[nb] = ng; f[nb] = ng + h(nb); came[nb] = cur;
          if (st[nb] !== 1) { st[nb] = 1; open.push(nb); }
        }
      }
    }
    return null;
  }

  /** Total length (m) of a node path. */
  nodePathLength(path: readonly number[]): number {
    let s = 0;
    for (let i = 1; i < path.length; i++) {
      const a = this.points[path[i - 1]], b = this.points[path[i]];
      s += Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    }
    return s;
  }

  /**
   * World path from `from` to `to`: the nearest reachable node at each end (clear
   * line preferred), the A* route between them, then `to` itself. Returns [] when
   * no route exists. Allocates a new array (call on re-plan, not every frame).
   * `avoidDynamic`: route around temporary colliders (ability walls) — uncached,
   * used after a bot got stuck; falls back to the normal route when walled in.
   */
  findPath(from: V3, to: V3, avoidDynamic = false): V3[] {
    const a = this.nearestNode(from), b = this.nearestNode(to);
    const ids = (avoidDynamic && this.hasDynamicBoxes() ? this.astar(a, b, true) : null) ?? this.findNodePath(a, b);
    if (!ids) return [];
    const out: V3[] = ids.map((i) => ({ x: this.points[i].x, y: this.points[i].y, z: this.points[i].z }));
    const last = this.points[ids[ids.length - 1]];
    if (Math.hypot(last.x - to.x, last.z - to.z) > 0.3 || Math.abs(last.y - to.y) > 0.3) out.push({ x: to.x, y: to.y, z: to.z });
    return out;
  }

  /**
   * Point at path-distance `d` back from the end of a node path (walking toward the
   * start), interpolated along links so it is always on walkable ground.
   */
  pointBack(path: readonly number[], d: number, out: V3 = { x: 0, y: 0, z: 0 }): V3 {
    let left = d;
    for (let i = path.length - 1; i > 0; i--) {
      const a = this.points[path[i]], b = this.points[path[i - 1]];
      const seg = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
      if (seg >= left) {
        const t = seg > 0 ? left / seg : 0;
        out.x = a.x + (b.x - a.x) * t; out.y = a.y + (b.y - a.y) * t; out.z = a.z + (b.z - a.z) * t;
        return out;
      }
      left -= seg;
    }
    const s = this.points[path[0]];
    out.x = s.x; out.y = s.y; out.z = s.z;
    return out;
  }
}
