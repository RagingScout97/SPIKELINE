/**
 * Static/dynamic collision world for the whole game.
 *
 * Geometry is axis-aligned boxes (walls, floors, crates) plus ramps (an AABB
 * footprint whose top surface rises linearly along one axis). That is enough for
 * a blocky tactical map and keeps movement and raycasts cheap and predictable.
 *
 * Pure logic: no three.js, so it is unit-tested in Node (tests/unit/physics).
 */
import type { V3 } from '../utils/math';

/** Collision mask bits: what a collider blocks. */
export const MASK = {
  MOVE: 1,
  BULLET: 2,
  VISION: 4,
  ALL: 7,
} as const;

export interface Box {
  id: number;
  minX: number; minY: number; minZ: number;
  maxX: number; maxY: number; maxZ: number;
  mask: number;
  /** Optional tag so gameplay can recognise what was hit (e.g. 'iceWall'). */
  tag?: string;
  /** Owner object for dynamic colliders (abilities). */
  owner?: unknown;
}

export interface Ramp {
  id: number;
  minX: number; minZ: number; maxX: number; maxZ: number;
  /** Axis along which the surface rises. */
  axis: 'x' | 'z';
  /** Surface height at the min edge of `axis`. */
  y0: number;
  /** Surface height at the max edge of `axis`. */
  y1: number;
  /** Bottom of the ramp volume (usually the floor it sits on). */
  baseY: number;
}

/** A movable vertical body (players, bots). `pos` is the centre of the feet. */
export interface Body {
  pos: V3;
  vel: V3;
  /** Half-width of the square footprint. */
  radius: number;
  height: number;
  grounded: boolean;
}

export interface RayHit {
  distance: number;
  point: V3;
  normal: V3;
  box?: Box;
}

const EPS = 1e-4;
const AXES_XZ = ['x', 'z'] as const;

export class CollisionWorld {
  readonly boxes: Box[] = [];
  readonly ramps: Ramp[] = [];
  private nextId = 1;

  /** Adds a box collider from min/max corners; returns it (keep it to remove later). */
  addBox(min: V3, max: V3, mask: number = MASK.ALL, tag?: string, owner?: unknown): Box {
    const b: Box = {
      id: this.nextId++,
      minX: Math.min(min.x, max.x), minY: Math.min(min.y, max.y), minZ: Math.min(min.z, max.z),
      maxX: Math.max(min.x, max.x), maxY: Math.max(min.y, max.y), maxZ: Math.max(min.z, max.z),
      mask, tag, owner,
    };
    this.boxes.push(b);
    return b;
  }

  /** Removes a previously added box (dynamic walls). */
  removeBox(box: Box): void {
    const i = this.boxes.indexOf(box);
    if (i >= 0) this.boxes.splice(i, 1);
  }

  /**
   * Moves and/or resizes an existing box in place (dynamic colliders: drones,
   * sliding walls). Keeps the same Box object, id and list slot, so every
   * query (overlap, ground, raycast) sees the new bounds immediately and the
   * old spot is free. There is no spatial index today: if one is added it must
   * be updated here. Returns false if `box` is not in this world.
   * Solid (MOVE) boxes moved onto a body can trap it: follow with ejectBodies.
   */
  moveBox(box: Box, min: V3, max: V3): boolean {
    if (this.boxes.indexOf(box) < 0) return false;
    box.minX = Math.min(min.x, max.x); box.minY = Math.min(min.y, max.y); box.minZ = Math.min(min.z, max.z);
    box.maxX = Math.max(min.x, max.x); box.maxY = Math.max(min.y, max.y); box.maxZ = Math.max(min.z, max.z);
    return true;
  }

  /**
   * Pushes every body overlapping `box` out through the box's thinnest
   * horizontal side, so a freshly placed or moved solid collider never traps
   * anyone. Returns how many bodies were moved.
   */
  ejectBodies(box: Box, bodies: Iterable<Body>): number {
    let n = 0;
    const b = box;
    for (const body of bodies) {
      const p = body.pos, r = body.radius;
      if (p.x + r <= b.minX || p.x - r >= b.maxX || p.z + r <= b.minZ || p.z - r >= b.maxZ) continue;
      if (p.y + body.height <= b.minY || p.y >= b.maxY) continue;
      const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
      if (b.maxX - b.minX <= b.maxZ - b.minZ) p.x = p.x < cx ? b.minX - r - 0.01 : b.maxX + r + 0.01;
      else p.z = p.z < cz ? b.minZ - r - 0.01 : b.maxZ + r + 0.01;
      n++;
    }
    return n;
  }

  /** Removes every collider (map switch). */
  clear(): void { this.boxes.length = 0; this.ramps.length = 0; }

  addRamp(r: Omit<Ramp, 'id'>): Ramp {
    const ramp: Ramp = { ...r, id: this.nextId++ };
    this.ramps.push(ramp);
    return ramp;
  }

  /** Height of a ramp's surface at (x, z), or null when outside its footprint. */
  rampHeight(r: Ramp, x: number, z: number): number | null {
    if (x < r.minX || x > r.maxX || z < r.minZ || z > r.maxZ) return null;
    const t = r.axis === 'x' ? (x - r.minX) / (r.maxX - r.minX) : (z - r.minZ) / (r.maxZ - r.minZ);
    return r.y0 + (r.y1 - r.y0) * t;
  }

  /** True when the body-shaped volume at `pos` overlaps any MOVE collider. */
  overlapsAt(pos: V3, radius: number, height: number): boolean {
    return this.firstOverlap(pos.x - radius, pos.y, pos.z - radius, pos.x + radius, pos.y + height, pos.z + radius) !== null;
  }

  private firstOverlap(minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number): Box | null {
    for (const b of this.boxes) {
      if (!(b.mask & MASK.MOVE)) continue;
      if (minX < b.maxX - EPS && maxX > b.minX + EPS &&
          minY < b.maxY - EPS && maxY > b.minY + EPS &&
          minZ < b.maxZ - EPS && maxZ > b.minZ + EPS) return b;
    }
    return null;
  }

  /**
   * Highest walkable surface under the footprint whose top lies within
   * [pos.y - maxDown, pos.y + maxUp]; null if none.
   */
  groundBelow(pos: V3, radius: number, maxDown: number, maxUp = 0.01): number | null {
    let best: number | null = null;
    const lo = pos.y - maxDown, hi = pos.y + maxUp;
    for (const b of this.boxes) {
      if (!(b.mask & MASK.MOVE)) continue;
      if (pos.x - radius >= b.maxX || pos.x + radius <= b.minX || pos.z - radius >= b.maxZ || pos.z + radius <= b.minZ) continue;
      if (b.maxY >= lo && b.maxY <= hi && (best === null || b.maxY > best)) best = b.maxY;
    }
    for (const r of this.ramps) {
      const h = this.rampHeight(r, pos.x, pos.z);
      if (h !== null && h >= lo && h <= hi && (best === null || h > best)) best = h;
    }
    return best;
  }

  /**
   * Highest ramp surface under the footprint [minX,maxX]×[minZ,maxZ], or null when
   * the footprint is outside the ramp. The surface is linear, so it is highest at
   * the footprint edge toward the ramp's high end.
   */
  rampSurfaceMax(r: Ramp, minX: number, maxX: number, minZ: number, maxZ: number): number | null {
    if (maxX <= r.minX || minX >= r.maxX || maxZ <= r.minZ || minZ >= r.maxZ) return null;
    const ax = r.axis === 'x';
    const lo = ax ? r.minX : r.minZ, hi = ax ? r.maxX : r.maxZ;
    const u = r.y1 >= r.y0 ? Math.min(ax ? maxX : maxZ, hi) : Math.max(ax ? minX : minZ, lo);
    return r.y0 + (r.y1 - r.y0) * ((u - lo) / (hi - lo));
  }

  /**
   * A ramp whose solid wedge the body at `p` would be inside: its surface over the
   * footprint is more than `climb` above the feet (a side or back face, not the
   * walkable slope). Null when none.
   */
  private rampBlocking(p: V3, r: number, h: number, climb: number): Ramp | null {
    for (const ramp of this.ramps) {
      if (p.y + h <= ramp.baseY + EPS) continue;
      const top = this.rampSurfaceMax(ramp, p.x - r, p.x + r, p.z - r, p.z + r);
      if (top !== null && top - p.y > climb && p.y < top - EPS) return ramp;
    }
    return null;
  }

  /**
   * Moves a body by its velocity for `dt` seconds with per-axis collision,
   * stair step-up, ramp walking and ground snapping. Mutates `body`.
   * `ledgeClimb`: while airborne, the body pulls itself onto a ledge whose top is
   * at most this far above its feet (a jump plus a climb reaches waist-high crates).
   * Ramp sides are solid: only the slope itself is walkable.
   * Returns true when horizontal movement was blocked by a wall.
   */
  moveBody(body: Body, dt: number, stepHeight: number, ledgeClimb = 0): boolean {
    const wasGrounded = body.grounded;
    const r = body.radius, h = body.height, p = body.pos, v = body.vel;
    let blocked = false;

    // --- Horizontal, one axis at a time so the body slides along walls.
    for (const axis of AXES_XZ) {
      const d = v[axis] * dt;
      if (d === 0) continue;
      const start = p[axis];
      p[axis] += d;
      for (let guard = 0; guard < 8; guard++) {
        const hit = this.firstOverlap(p.x - r, p.y, p.z - r, p.x + r, p.y + h, p.z + r);
        if (!hit) break;
        // Step up onto low obstacles (stairs, curbs) when on the ground; climb onto
        // ledges within reach while in the air.
        const rise = hit.maxY - p.y;
        if (rise > 0 && rise <= (wasGrounded ? stepHeight : ledgeClimb) &&
            !this.firstOverlap(p.x - r, hit.maxY + EPS, p.z - r, p.x + r, hit.maxY + h, p.z + r)) {
          p.y = hit.maxY + EPS;
          if (!wasGrounded && v.y < 0) v.y = 0;
          continue;
        }
        // Already inside this box before moving (e.g. an ability wall spawned on the
        // body): let it walk out the near side instead of pinning it in place.
        const cen = axis === 'x' ? (hit.minX + hit.maxX) / 2 : (hit.minZ + hit.maxZ) / 2;
        const sx = axis === 'x' ? start : p.x, sz = axis === 'z' ? start : p.z;
        if ((d > 0) === (start > cen) && sx + r > hit.minX + EPS && sx - r < hit.maxX - EPS && sz + r > hit.minZ + EPS && sz - r < hit.maxZ - EPS &&
            p.y + h > hit.minY + EPS && p.y < hit.maxY - EPS) break;
        // Otherwise push back out of the face we ran into.
        // Never resolve behind the pre-move position: if the box we touch was
        // already overlapping at the start (e.g. after a refused step-up), its
        // face could be metres back and would teleport the body through walls.
        const face = axis === 'x'
          ? (d > 0 ? hit.minX - r - EPS : hit.maxX + r + EPS)
          : (d > 0 ? hit.minZ - r - EPS : hit.maxZ + r + EPS);
        p[axis] = d > 0 ? Math.max(start, face) : Math.min(start, face);
        v[axis] = 0;
        blocked = true;
        break;
      }
      // Ramp sides / back faces: solid unless the body was already inside the wedge.
      const climb = wasGrounded ? stepHeight : ledgeClimb;
      const ramp = this.rampBlocking(p, r, h, climb);
      if (ramp) {
        const ps = p[axis];
        p[axis] = start;
        const startInside = this.rampBlocking(p, r, h, climb) === ramp;
        p[axis] = ps;
        if (!startInside) {
          const lo = axis === 'x' ? ramp.minX : ramp.minZ, hi = axis === 'x' ? ramp.maxX : ramp.maxZ;
          const face = d > 0 ? lo - r - EPS : hi + r + EPS;
          p[axis] = d > 0 ? Math.max(start, Math.min(p[axis], face)) : Math.min(start, Math.max(p[axis], face));
          if (this.rampBlocking(p, r, h, climb) === ramp) p[axis] = start;
          v[axis] = 0;
          blocked = true;
        }
      }
    }

    // --- Vertical.
    body.grounded = false;
    const dy = v.y * dt;
    p.y += dy;
    const vHit = this.firstOverlap(p.x - r, p.y, p.z - r, p.x + r, p.y + h, p.z + r);
    if (vHit) {
      if (dy <= 0 && vHit.maxY - p.y <= -dy + stepHeight) { p.y = vHit.maxY; body.grounded = true; v.y = 0; }
      // Head bump only against a ceiling (bottom above the feet); a collider the body is
      // already inside must not push it down through the floor.
      else if (dy > 0 && vHit.minY > p.y - dy) { p.y = Math.max(p.y - dy, vHit.minY - h - EPS); v.y = 0; }
      // Otherwise the body started inside geometry (e.g. a wall spawned on it): leave it
      // so horizontal resolution can push it out next tick instead of teleporting on top.
    }

    // --- Ramps: lift onto the surface when below it, or stick to it when walking down.
    for (const ramp of this.ramps) {
      const sy = this.rampHeight(ramp, p.x, p.z);
      if (sy === null || p.y < ramp.baseY - EPS) continue;
      const below = sy - p.y;
      if (below >= -EPS && below <= Math.max(stepHeight, 0.75)) {
        p.y = sy; if (v.y < 0) v.y = 0; body.grounded = true;
      } else if (below < 0 && wasGrounded && v.y <= 0 && -below < 0.4) {
        p.y = sy; v.y = 0; body.grounded = true;
      }
    }

    // --- Snap down small drops (walking down stairs) instead of falling.
    if (!body.grounded && wasGrounded && v.y <= 0) {
      const g = this.groundBelow(p, r, stepHeight + 0.05);
      if (g !== null) { p.y = g; v.y = 0; body.grounded = true; }
    }
    // Resting exactly on a surface counts as grounded.
    if (!body.grounded && v.y <= 0 && this.groundBelow(p, r, 0.02) !== null) body.grounded = true;

    return blocked;
  }

  /**
   * Casts a ray against every collider matching `mask`. `dir` must be normalized.
   * Returns the nearest hit within maxDist, or null.
   */
  raycast(origin: V3, dir: V3, maxDist: number, mask: number = MASK.BULLET): RayHit | null {
    let best = maxDist, bestBox: Box | undefined, nAxis = -1, nSign = 0, found = false;
    for (const b of this.boxes) {
      if (!(b.mask & mask)) continue;
      const t = rayBox(origin, dir, b.minX, b.minY, b.minZ, b.maxX, b.maxY, b.maxZ, best);
      if (t !== null && t.t < best) { best = t.t; bestBox = b; nAxis = t.axis; nSign = t.sign; found = true; }
    }
    let rampNormal: V3 | null = null;
    for (const r of this.ramps) {
      const hit = rayRamp(this, r, origin, dir, best);
      if (hit && hit.t < best) { best = hit.t; rampNormal = hit.normal; bestBox = undefined; found = true; }
    }
    if (!found) return null;
    const point = { x: origin.x + dir.x * best, y: origin.y + dir.y * best, z: origin.z + dir.z * best };
    let normal: V3;
    if (rampNormal && !bestBox) normal = rampNormal;
    else normal = { x: nAxis === 0 ? nSign : 0, y: nAxis === 1 ? nSign : 0, z: nAxis === 2 ? nSign : 0 };
    return { distance: best, point, normal, box: bestBox };
  }

  /** True when nothing matching `mask` blocks the straight line from a to b. */
  lineClear(a: V3, b: V3, mask: number = MASK.VISION): boolean {
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < EPS) return true;
    return this.raycast(a, { x: dx / len, y: dy / len, z: dz / len }, len - 0.05, mask) === null;
  }
}

/**
 * Slab-method ray vs AABB. Returns entry distance and the hit face (axis 0/1/2
 * and outward sign), or null. A ray starting inside reports t = 0.
 */
export function rayBox(o: V3, d: V3, minX: number, minY: number, minZ: number,
  maxX: number, maxY: number, maxZ: number, maxT: number): { t: number; axis: number; sign: number } | null {
  // Allocation-free slab test (hot path: every ray tests every box).
  let tmin = 0, tmax = maxT, axis = -1, sign = 0;
  for (let i = 0; i < 3; i++) {
    const oi = i === 0 ? o.x : i === 1 ? o.y : o.z;
    const di = i === 0 ? d.x : i === 1 ? d.y : d.z;
    const lo = i === 0 ? minX : i === 1 ? minY : minZ;
    const hi = i === 0 ? maxX : i === 1 ? maxY : maxZ;
    if (Math.abs(di) < 1e-9) {
      if (oi < lo || oi > hi) return null;
      continue;
    }
    const inv = 1 / di;
    let t1 = (lo - oi) * inv, t2 = (hi - oi) * inv, s = -1;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; s = 1; }
    if (t1 > tmin) { tmin = t1; axis = i; sign = s; }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }
  RAY_RESULT.t = tmin; RAY_RESULT.axis = axis < 0 ? 1 : axis; RAY_RESULT.sign = axis < 0 ? 1 : sign;
  return RAY_RESULT;
}

/**
 * Closest approach of the segment o + d·t (t ∈ [0, len], `d` normalized) to an
 * AABB: squared distance and the `t` where it occurs. A segment that pierces
 * the box reports distance 0 at its entry point. Used for thick beams
 * (capsule = segment + radius) against hitboxes.
 */
export function segmentBoxDist2(o: V3, d: V3, len: number, minX: number, minY: number, minZ: number,
  maxX: number, maxY: number, maxZ: number): { dist2: number; t: number } {
  const hit = rayBox(o, d, minX, minY, minZ, maxX, maxY, maxZ, len);
  if (hit) return { dist2: 0, t: hit.t };
  // Squared distance from a point on the line to a convex box is convex in t:
  // golden-section search finds the minimum.
  const f = (t: number): number => {
    const x = o.x + d.x * t, y = o.y + d.y * t, z = o.z + d.z * t;
    const ex = x < minX ? minX - x : x > maxX ? x - maxX : 0;
    const ey = y < minY ? minY - y : y > maxY ? y - maxY : 0;
    const ez = z < minZ ? minZ - z : z > maxZ ? z - maxZ : 0;
    return ex * ex + ey * ey + ez * ez;
  };
  const G = 0.6180339887498949;
  let a = 0, b = len, c = b - G * (b - a), e = a + G * (b - a), fc = f(c), fe = f(e);
  for (let i = 0; i < 48 && b - a > 1e-5; i++) {
    if (fc < fe) { b = e; e = c; fe = fc; c = b - G * (b - a); fc = f(c); }
    else { a = c; c = e; fc = fe; e = a + G * (b - a); fe = f(e); }
  }
  const t = (a + b) / 2;
  return { dist2: f(t), t };
}

/** Reused result object for rayBox (read it before the next call). */
const RAY_RESULT = { t: 0, axis: 0, sign: 0 };

function rayRamp(world: CollisionWorld, r: Ramp, o: V3, d: V3, maxT: number): { t: number; normal: V3 } | null {
  // The ramp is a solid wedge: footprint × [baseY, surface]. A ray entering its
  // bounding box below the surface hits a side / back face there; one entering
  // above can only hit the sloped top (the plane test below).
  const top = Math.max(r.y0, r.y1);
  const box = rayBox(o, d, r.minX, r.baseY, r.minZ, r.maxX, top, r.maxZ, maxT);
  if (!box) return null;
  const ex = o.x + d.x * box.t, ez = o.z + d.z * box.t, ey = o.y + d.y * box.t;
  const surf = world.rampHeight(r, ex, ez);
  if (surf !== null && ey <= surf + 1e-6 && box.axis !== 1) {
    return { t: box.t, normal: { x: box.axis === 0 ? box.sign : 0, y: 0, z: box.axis === 2 ? box.sign : 0 } };
  }
  if (surf !== null && ey <= surf + 1e-6 && box.axis === 1 && box.sign < 0) {
    return { t: box.t, normal: { x: 0, y: -1, z: 0 } }; // from below, through the base
  }
  // Plane of the ramp surface: y = y0 + k * (u - uMin), u = x or z.
  const len = r.axis === 'x' ? r.maxX - r.minX : r.maxZ - r.minZ;
  const k = (r.y1 - r.y0) / len;
  const uMin = r.axis === 'x' ? r.minX : r.minZ;
  const ou = r.axis === 'x' ? o.x : o.z, du = r.axis === 'x' ? d.x : d.z;
  // Solve o.y + d.y t = y0 + k (ou + du t - uMin)
  const denom = d.y - k * du;
  if (Math.abs(denom) < 1e-9) return null;
  const t = (r.y0 + k * (ou - uMin) - o.y) / denom;
  if (t < 0 || t >= maxT) return null;
  const x = o.x + d.x * t, z = o.z + d.z * t;
  if (world.rampHeight(r, x, z) === null) return null;
  const n = r.axis === 'x' ? { x: -k, y: 1, z: 0 } : { x: 0, y: 1, z: -k };
  const nl = Math.hypot(n.x, n.y, n.z);
  return { t, normal: { x: n.x / nl, y: n.y / nl, z: n.z / nl } };
}
