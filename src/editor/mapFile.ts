/**
 * The editable map format (JSON) and everything pure about it: parsing/sanitising
 * untrusted files, compiling to a playable MapDef (with an auto nav graph), and
 * validating a map for play (spawns, reachability, awkward heights, steep ramps).
 *
 * No three.js, no DOM: unit-tested in Node. Design: Stage 6 CP5.
 */
import { EDITOR } from '../data/editor';
import { MOVEMENT } from '../data/movement';
import { span, type BlockKind, type MapBlockDef, type MapDef, type MapLabelDef, type MapRampDef, type MapSiteDef, type NavNodeDef, type Vec2T, type Vec3T } from '../map/MapTypes';
import { generateNav, worldFromBlocks } from '../map/navgen';
import type { GameMode } from '../core/matchConfig';
import { SURFACE_MATS, type SurfaceMat } from '../data/surfaces';

/** A map as saved / exported by the editor. */
export interface MapFile {
  format: 'spikeline-map';
  version: 1;
  name: string;
  sky: string;
  fog: string;
  /** Playable area [x, z]. */
  bounds: { min: Vec2T; max: Vec2T };
  /** Ground slab + outer walls generated from `bounds`; null = the blocks already include them. */
  shell: { floor: string; wall: string; height: number } | null;
  blocks: MapBlockDef[];
  ramps: MapRampDef[];
  spawns: { attackers: Vec3T[]; defenders: Vec3T[] };
  /** Free for All / Team Deathmatch respawn points. */
  dmSpawns: Vec3T[];
  sites: MapSiteDef[];
  ultOrbs: Vec3T[];
  labels: MapLabelDef[];
  /** Surface material per block kind (the map's look); blocks / ramps can override with `mat`. */
  surfaces?: Partial<Record<BlockKind, SurfaceMat>>;
}

/** One validation finding. Errors block play; warnings do not. */
export interface MapIssue { level: 'error' | 'warn'; msg: string; at?: Vec3T }

const KINDS: readonly BlockKind[] = ['floor', 'wall', 'cover', 'trim', 'ceiling', 'glass', 'boundary'];
const COLOR = /^#[0-9a-f]{6}$/i;

/** Height a standing player can get their feet onto (jump apex + ledge climb). */
export const JUMP_REACH = (MOVEMENT.jumpVelocity * MOVEMENT.jumpVelocity) / (2 * MOVEMENT.gravity) + MOVEMENT.ledgeClimb;

/** Rounds `v` to the nearest multiple of `grid`. */
export function snap(v: number, grid: number): number {
  return grid > 0 ? Math.round(v / grid) * grid : v;
}

/** A fresh, playable small map: floor, walls, a few crates and four corner spawns. */
export function newMapFile(name = 'My Map', half: number = EDITOR.newHalfSize): MapFile {
  const h = half, s = h - 4;
  return {
    format: 'spikeline-map', version: 1, name,
    sky: '#8fb4d9', fog: '#a9c1d9',
    bounds: { min: [-h, -h], max: [h, h] },
    shell: { floor: '#6b6f78', wall: '#3d424c', height: EDITOR.shellHeight },
    blocks: [
      { min: [-1, 0, -1], max: [1, 1, 1], color: '#b08850', kind: 'cover' },
      { min: [-s + 4, 0, -1], max: [-s + 6, 1.2, 1], color: '#b08850', kind: 'cover' },
      { min: [s - 6, 0, -1], max: [s - 4, 1.2, 1], color: '#b08850', kind: 'cover' },
    ],
    ramps: [],
    spawns: { attackers: [[-s, 0, -s], [-s, 0, s]], defenders: [[s, 0, -s], [s, 0, s]] },
    dmSpawns: [[-s, 0, -s], [s, 0, s], [-s, 0, s], [s, 0, -s]],
    sites: [], ultOrbs: [], labels: [],
  };
}

/** An editable copy of a built-in map (its blocks already include floor and walls). */
export function fromMapDef(def: MapDef, name = def.name): MapFile {
  const c = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
  return {
    format: 'spikeline-map', version: 1, name,
    sky: def.skyColor, fog: def.fogColor,
    bounds: c(def.bounds), shell: null,
    blocks: c(def.blocks), ramps: c(def.ramps),
    spawns: c(def.spawns), dmSpawns: c(def.dmSpawns ?? [...def.spawns.attackers, ...def.spawns.defenders]),
    sites: c(def.sites), ultOrbs: c(def.ultOrbs ?? []), labels: c(def.labels),
    ...(def.surfaces ? { surfaces: c(def.surfaces) } : {}),
  };
}

// ---------------------------------------------------------------- parsing

const num = (v: unknown, what: string, lim = 1e4): number => {
  if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > lim) throw new Error(`${what}: expected a number`);
  return v;
};
const v2 = (v: unknown, what: string): Vec2T => {
  if (!Array.isArray(v) || v.length !== 2) throw new Error(`${what}: expected [x, z]`);
  return [num(v[0], what), num(v[1], what)];
};
const v3 = (v: unknown, what: string): Vec3T => {
  if (!Array.isArray(v) || v.length !== 3) throw new Error(`${what}: expected [x, y, z]`);
  return [num(v[0], what), num(v[1], what), num(v[2], what)];
};
const col = (v: unknown, fallback: string): string => (typeof v === 'string' && COLOR.test(v) ? v : fallback);
const list = (v: unknown, what: string, max: number): unknown[] => {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new Error(`${what}: expected a list`);
  if (v.length > max) throw new Error(`${what}: too many (max ${max})`);
  return v;
};
const obj = (v: unknown, what: string): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`${what}: expected an object`);
  return v as Record<string, unknown>;
};
const ordered = (a: number[], b: number[]): [number[], number[]] => [a.map((x, i) => Math.min(x, b[i])), a.map((x, i) => Math.max(x, b[i]))];

/**
 * Parses and sanitises a map file from untrusted text (an import or localStorage).
 * Throws an Error with a readable message when it is not a usable map.
 */
export function parseMapFile(text: string): MapFile {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new Error('Not valid JSON'); }
  const o = obj(raw, 'map');
  if (o.format !== 'spikeline-map') throw new Error('Not a SPIKELINE map file (format)');
  if (o.version !== 1) throw new Error(`Unsupported map version ${String(o.version)}`);
  const b = obj(o.bounds, 'bounds');
  const [bmin, bmax] = ordered(v2(b.min, 'bounds.min'), v2(b.max, 'bounds.max'));
  if (bmax[0] - bmin[0] < 2 * EDITOR.minHalfSize || bmax[1] - bmin[1] < 2 * EDITOR.minHalfSize) throw new Error('Map is too small');
  if (bmax[0] - bmin[0] > 2 * EDITOR.maxHalfSize || bmax[1] - bmin[1] > 2 * EDITOR.maxHalfSize) throw new Error('Map is too big');
  let shell: MapFile['shell'] = null;
  if (o.shell !== null && o.shell !== undefined) {
    const s = obj(o.shell, 'shell');
    shell = { floor: col(s.floor, '#6b6f78'), wall: col(s.wall, '#3d424c'), height: Math.min(30, Math.max(2, num(s.height, 'shell.height'))) };
  }
  const blocks = list(o.blocks, 'blocks', EDITOR.maxBlocks).map((x, i) => {
    const q = obj(x, `blocks[${i}]`);
    const [mn, mx] = ordered(v3(q.min, `blocks[${i}].min`), v3(q.max, `blocks[${i}].max`));
    const kind = KINDS.includes(q.kind as BlockKind) ? (q.kind as BlockKind) : 'wall';
    const blk: MapBlockDef = { min: mn as Vec3T, max: mx as Vec3T, color: col(q.color, '#888888'), kind };
    if (q.mask !== undefined) blk.mask = Math.max(0, Math.min(255, Math.floor(num(q.mask, `blocks[${i}].mask`))));
    if (SURFACE_MATS.includes(q.mat as SurfaceMat)) blk.mat = q.mat as SurfaceMat;
    return blk;
  });
  const ramps = list(o.ramps, 'ramps', EDITOR.maxRamps).map((x, i) => {
    const q = obj(x, `ramps[${i}]`);
    const [mn, mx] = ordered(v2(q.min, `ramps[${i}].min`), v2(q.max, `ramps[${i}].max`));
    if (q.axis !== 'x' && q.axis !== 'z') throw new Error(`ramps[${i}].axis: expected "x" or "z"`);
    const r: MapRampDef = { min: mn as Vec2T, max: mx as Vec2T, axis: q.axis, y0: num(q.y0, `ramps[${i}].y0`), y1: num(q.y1, `ramps[${i}].y1`), baseY: num(q.baseY, `ramps[${i}].baseY`), color: col(q.color, '#888888') };
    if (q.stairs !== undefined) r.stairs = Math.max(2, Math.min(40, Math.round(num(q.stairs, `ramps[${i}].stairs`))));
    if (SURFACE_MATS.includes(q.mat as SurfaceMat)) r.mat = q.mat as SurfaceMat;
    return r;
  });
  const pts = (v: unknown, what: string): Vec3T[] => list(v, what, EDITOR.maxPoints).map((p, i) => v3(p, `${what}[${i}]`));
  const sp = obj(o.spawns ?? {}, 'spawns');
  const sites = list(o.sites, 'sites', 2).map((x, i) => {
    const q = obj(x, `sites[${i}]`);
    if (q.id !== 'A' && q.id !== 'B') throw new Error(`sites[${i}].id: expected "A" or "B"`);
    const [mn, mx] = ordered(v2(q.min, `sites[${i}].min`), v2(q.max, `sites[${i}].max`));
    return { id: q.id, min: mn as Vec2T, max: mx as Vec2T, y: num(q.y, `sites[${i}].y`) } satisfies MapSiteDef;
  });
  if (new Set(sites.map(s => s.id)).size !== sites.length) throw new Error('sites: duplicate id');
  const labels = list(o.labels, 'labels', EDITOR.maxPoints).map((x, i) => {
    const q = obj(x, `labels[${i}]`);
    const lbl: MapLabelDef = { text: String(q.text ?? '').slice(0, 32), position: v3(q.position, `labels[${i}].position`) };
    if (q.color !== undefined) lbl.color = col(q.color, '#ffffff');
    if (q.size !== undefined) lbl.size = Math.min(6, Math.max(0.3, num(q.size, `labels[${i}].size`)));
    return lbl;
  });
  let surfaces: MapFile['surfaces'];
  if (o.surfaces !== undefined && o.surfaces !== null) {
    const q = obj(o.surfaces, 'surfaces');
    surfaces = {};
    for (const k of KINDS) if (SURFACE_MATS.includes(q[k] as SurfaceMat)) surfaces[k] = q[k] as SurfaceMat;
  }
  return {
    ...(surfaces ? { surfaces } : {}),
    format: 'spikeline-map', version: 1,
    name: String(o.name ?? 'Untitled').trim().slice(0, 40) || 'Untitled',
    sky: col(o.sky, '#8fb4d9'), fog: col(o.fog, '#a9c1d9'),
    bounds: { min: bmin as Vec2T, max: bmax as Vec2T }, shell, blocks, ramps,
    spawns: { attackers: pts(sp.attackers, 'spawns.attackers'), defenders: pts(sp.defenders, 'spawns.defenders') },
    dmSpawns: pts(o.dmSpawns, 'dmSpawns'), sites, ultOrbs: pts(o.ultOrbs, 'ultOrbs'), labels,
  };
}

/** Pretty JSON for export / storage. */
export function serializeMapFile(f: MapFile): string { return JSON.stringify(f, null, 1); }

// ---------------------------------------------------------------- compiling

/** Ground slab (top y = 0) and four outer walls around `bounds`. */
function shellBlocks(f: MapFile): MapBlockDef[] {
  if (!f.shell) return [];
  const [x0, z0] = f.bounds.min, [x1, z1] = f.bounds.max, { floor, wall, height } = f.shell;
  return [
    span(x0, z0, x1, z1, -0.5, 0.5, floor, 'floor'),
    span(x0 - 1, z0 - 1, x1 + 1, z0, 0, height, wall, 'boundary'),
    span(x0 - 1, z1, x1 + 1, z1 + 1, 0, height, wall, 'boundary'),
    span(x0 - 1, z0, x0, z1, 0, height, wall, 'boundary'),
    span(x1, z0, x1 + 1, z1, 0, height, wall, 'boundary'),
  ];
}

/** Every block the built map will have (shell included). */
export function allBlocks(f: MapFile): MapBlockDef[] { return [...shellBlocks(f), ...f.blocks]; }

const around = (p: Vec3T, r: number): { min: Vec2T; max: Vec2T } => ({ min: [p[0] - r, p[2] - r], max: [p[0] + r, p[2] + r] });

/** Team spawns, falling back to splitting the deathmatch spawns west / east. */
function teamSpawns(f: MapFile): { attackers: Vec3T[]; defenders: Vec3T[] } {
  if (f.spawns.attackers.length && f.spawns.defenders.length) return f.spawns;
  const cx = (f.bounds.min[0] + f.bounds.max[0]) / 2;
  const west = f.dmSpawns.filter(p => p[0] < cx), east = f.dmSpawns.filter(p => p[0] >= cx);
  return { attackers: west.length ? west : f.dmSpawns.slice(0, 1), defenders: east.length ? east : f.dmSpawns.slice(-1) };
}

/** Builds the playable MapDef (geometry + generated nav graph + derived callouts). */
export function compileMap(f: MapFile): MapDef {
  const blocks = allBlocks(f), spawns = teamSpawns(f);
  const [x0, z0] = f.bounds.min, [x1, z1] = f.bounds.max;
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, mw = (x1 - x0) * 0.12, md = (z1 - z0) * 0.12;
  const tagZones = [
    ...spawns.attackers.map(p => ({ tag: 'attackerSpawn', ...around(p, 4) })),
    ...spawns.defenders.map(p => ({ tag: 'defenderSpawn', ...around(p, 4) })),
    ...f.sites.map(s => ({ tag: `site${s.id}`, min: s.min, max: s.max })),
    { tag: 'mid', min: [cx - mw, cz - md] as Vec2T, max: [cx + mw, cz + md] as Vec2T },
  ];
  const nav: NavNodeDef[] = generateNav(blocks, f.ramps, f.bounds, { step: EDITOR.navStep, tagZones });
  if (f.sites.length) tagChokes(nav, f.sites, spawns.attackers[0]);
  return {
    name: f.name, skyColor: f.sky, fogColor: f.fog, bounds: f.bounds,
    ...(f.surfaces ? { surfaces: f.surfaces } : {}),
    blocks, ramps: f.ramps, sites: f.sites, spawns,
    dmSpawns: f.dmSpawns.length ? f.dmSpawns : [...spawns.attackers, ...spawns.defenders],
    labels: [...f.labels, ...f.sites.map(s => ({ text: s.id, position: [(s.min[0] + s.max[0]) / 2, s.y + 4, (s.min[1] + s.max[1]) / 2] as Vec3T, size: 2 }))],
    callouts: [
      ...f.sites.map(s => ({ name: `${s.id} Site`, min: s.min, max: s.max })),
      { name: 'Mid', min: [cx - mw, cz - md], max: [cx + mw, cz + md] },
    ],
    dummies: f.dmSpawns.slice(0, 6),
    ultOrbs: f.ultOrbs,
    nav,
  };
}

/** Shortest node path (Dijkstra over link lengths), skipping `blocked` nodes; null if none. */
function navPath(nav: NavNodeDef[], from: number, to: number, blocked: Set<number> = new Set()): number[] | null {
  const dist = new Float64Array(nav.length).fill(Infinity), prev = new Int32Array(nav.length).fill(-1), done = new Uint8Array(nav.length);
  dist[from] = 0;
  for (;;) {
    let u = -1, best = Infinity;
    for (let i = 0; i < nav.length; i++) if (!done[i] && dist[i] < best) { best = dist[i]; u = i; }
    if (u < 0) return null;
    if (u === to) break;
    done[u] = 1;
    const a = nav[u].pos;
    for (const v of nav[u].links) {
      if (done[v] || blocked.has(v)) continue;
      const b = nav[v].pos, d = best + Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      if (d < dist[v]) { dist[v] = d; prev[v] = u; }
    }
  }
  const out: number[] = [];
  for (let n = to; n >= 0; n = prev[n]) out.unshift(n);
  return out;
}

const nearestNode = (nav: NavNodeDef[], p: readonly number[]): number => {
  let best = 0, bd = Infinity;
  nav.forEach((n, i) => { const d = Math.hypot(n.pos[0] - p[0], (n.pos[1] - p[1]) * 2, n.pos[2] - p[2]); if (d < bd) { bd = d; best = i; } });
  return best;
};

/**
 * Tags each site's entrances as 'choke' (bot tactics use them for lanes and holds):
 * the main one where the shortest attacker route first comes within EDITOR.chokeDist
 * of the site centre, and a flank one on the best route that avoids the main entrance.
 */
function tagChokes(nav: NavNodeDef[], sites: readonly MapSiteDef[], atkSpawn: Vec3T | undefined): void {
  if (!atkSpawn || nav.length < 4) return;
  const start = nearestNode(nav, atkSpawn);
  const tag = (i: number) => { const t = (nav[i].tags ??= []); if (!t.includes('choke')) t.push('choke'); };
  for (const s of sites) {
    const c = [(s.min[0] + s.max[0]) / 2, s.y, (s.min[1] + s.max[1]) / 2];
    const goal = nearestNode(nav, c);
    const entry = (path: number[] | null): number => {
      if (!path) return -1;
      for (const i of path) {
        const p = nav[i].pos;
        const inSite = p[0] >= s.min[0] && p[0] <= s.max[0] && p[2] >= s.min[1] && p[2] <= s.max[1];
        if (!inSite && Math.hypot(p[0] - c[0], p[2] - c[2]) <= EDITOR.chokeDist) return i;
      }
      return -1;
    };
    const main = entry(navPath(nav, start, goal));
    if (main < 0) continue;
    tag(main);
    const m = nav[main].pos;
    const block = new Set(nav.map((n, i) => (Math.hypot(n.pos[0] - m[0], n.pos[2] - m[2]) < EDITOR.flankSeparation ? i : -1)).filter(i => i >= 0 && i !== goal && i !== start));
    const flank = entry(navPath(nav, start, goal, block));
    if (flank >= 0 && Math.hypot(nav[flank].pos[0] - m[0], nav[flank].pos[2] - m[2]) >= EDITOR.flankSeparation) tag(flank);
  }
}

// ---------------------------------------------------------------- validation

/** 5v5 Spike needs sites A and B and enough spawns for both teams. */
export function canSpike(f: MapFile): boolean {
  return f.sites.some(s => s.id === 'A') && f.sites.some(s => s.id === 'B')
    && f.spawns.attackers.length >= EDITOR.spikeSpawns && f.spawns.defenders.length >= EDITOR.spikeSpawns;
}

/** Modes a map can be played in (no errors needed: see validateMap). */
export function modesFor(f: MapFile): GameMode[] {
  const out: GameMode[] = [];
  if (f.dmSpawns.length >= EDITOR.minDmSpawns || (f.spawns.attackers.length && f.spawns.defenders.length)) out.push('tdm');
  if (f.dmSpawns.length >= EDITOR.minDmSpawns) out.push('ffa');
  if (canSpike(f)) out.push('spike');
  return out;
}

/**
 * Checks a map for play. Returns the issues plus the compiled map (so callers do
 * not compile twice). Errors: missing / stuck / unreachable spawns, ramps too
 * steep to walk, no walkable area. Warnings: awkward heights, unreachable orbs or
 * sites, pieces outside the bounds, a lone bomb site.
 */
export function validateMap(f: MapFile): { issues: MapIssue[]; def: MapDef } {
  const issues: MapIssue[] = [];
  const def = compileMap(f);
  const world = worldFromBlocks(def.blocks, def.ramps);
  const err = (msg: string, at?: Vec3T) => issues.push({ level: 'error', msg, at });
  const warn = (msg: string, at?: Vec3T) => issues.push({ level: 'warn', msg, at });
  const [x0, z0] = f.bounds.min, [x1, z1] = f.bounds.max;
  const inside = (x: number, z: number) => x >= x0 - 1e-6 && x <= x1 + 1e-6 && z >= z0 - 1e-6 && z <= z1 + 1e-6;

  if (def.nav.length < 4) err('No walkable area: add floor (kind "floor") or a shell');
  if (f.dmSpawns.length < EDITOR.minDmSpawns) err(`Free for All needs at least ${EDITOR.minDmSpawns} spawn points (has ${f.dmSpawns.length})`);

  const reachable = (p: Vec3T): boolean => def.nav.some(n => Math.abs(n.pos[1] - p[1]) < 0.6 && Math.hypot(n.pos[0] - p[0], n.pos[2] - p[2]) <= EDITOR.reachRadius);
  const checkSpawn = (p: Vec3T, what: string) => {
    const at = { x: p[0], y: p[1], z: p[2] };
    if (!inside(p[0], p[2])) { err(`${what} is outside the map`, p); return; }
    if (world.overlapsAt({ x: at.x, y: at.y + 0.05, z: at.z }, MOVEMENT.radius, MOVEMENT.standHeight)) { err(`${what} is inside something solid`, p); return; }
    if (world.groundBelow(at, MOVEMENT.radius, 0.6) === null) { err(`${what} has no floor under it`, p); return; }
    if (def.nav.length >= 4 && !reachable(p)) err(`${what} is cut off from the rest of the map`, p);
  };
  f.dmSpawns.forEach((p, i) => checkSpawn(p, `Spawn ${i + 1}`));
  f.spawns.attackers.forEach((p, i) => checkSpawn(p, `Attacker spawn ${i + 1}`));
  f.spawns.defenders.forEach((p, i) => checkSpawn(p, `Defender spawn ${i + 1}`));
  f.ultOrbs.forEach((p, i) => { if (def.nav.length >= 4 && !reachable(p)) warn(`Orb ${i + 1} cannot be reached`, p); });
  for (const s of f.sites) {
    const c: Vec3T = [(s.min[0] + s.max[0]) / 2, s.y, (s.min[1] + s.max[1]) / 2];
    const inSite = def.nav.some(n => Math.abs(n.pos[1] - s.y) < 0.6 && n.pos[0] >= s.min[0] && n.pos[0] <= s.max[0] && n.pos[2] >= s.min[1] && n.pos[2] <= s.max[1]);
    if (def.nav.length >= 4 && !inSite && !reachable(c)) warn(`Site ${s.id} cannot be reached`, c);
  }
  if (f.sites.length === 1) warn('Only one bomb site: 5v5 Spike needs sites A and B');
  if (f.sites.length === 2 && !canSpike(f)) warn(`5v5 Spike needs ${EDITOR.spikeSpawns} attacker and ${EDITOR.spikeSpawns} defender spawns (has ${f.spawns.attackers.length}/${f.spawns.defenders.length})`);

  for (const r of f.ramps) {
    const len = r.axis === 'x' ? r.max[0] - r.min[0] : r.max[1] - r.min[1];
    const wid = r.axis === 'x' ? r.max[1] - r.min[1] : r.max[0] - r.min[0];
    const mid: Vec3T = [(r.min[0] + r.max[0]) / 2, (r.y0 + r.y1) / 2, (r.min[1] + r.max[1]) / 2];
    if (len <= 0 || Math.abs(r.y1 - r.y0) / len > EDITOR.maxRampSlope) err(`Ramp too steep to walk up (max rise ${EDITOR.maxRampSlope} m per metre)`, mid);
    if (wid < 1) warn('Ramp narrower than 1 m', mid);
    if (!inside(r.min[0], r.min[1]) || !inside(r.max[0], r.max[1])) warn('Ramp sticks out of the map bounds', mid);
  }

  for (const b of f.blocks) {
    const top: Vec3T = [(b.min[0] + b.max[0]) / 2, b.max[1], (b.min[2] + b.max[2]) / 2];
    if (b.kind !== 'boundary' && (!inside(b.min[0], b.min[2]) || !inside(b.max[0], b.max[2]))) warn('Block sticks out of the map bounds', top);
    if ((b.mask ?? 0xff) === 0 || b.kind === 'trim' || b.kind === 'ceiling' || b.kind === 'glass' || b.kind === 'boundary') continue;
    const w = b.max[0] - b.min[0], d = b.max[2] - b.min[2];
    if (w < 0.6 || d < 0.6) continue; // thin railings / posts: nobody tries to stand on them
    // Climb needed: from the highest surface you can stand on right next to it (a stair step,
    // a platform) or, failing that, from what it stands on.
    const base = world.groundBelow({ x: top[0], y: b.min[1] + 0.01, z: top[2] }, 0.05, 0.6, 0.02) ?? b.min[1];
    let from = base;
    const pad = MOVEMENT.radius + 0.1;
    for (const [px, pz] of [[b.min[0] - pad, top[2]], [b.max[0] + pad, top[2]], [top[0], b.min[2] - pad], [top[0], b.max[2] + pad]]) {
      const g = world.groundBelow({ x: px, y: b.max[1] + 0.02, z: pz }, 0.05, b.max[1] - base + 0.1, 0);
      if (g !== null && g > from && !world.overlapsAt({ x: px, y: g + 0.05, z: pz }, MOVEMENT.radius * 0.8, MOVEMENT.standHeight)
        && (g - base <= JUMP_REACH || reachable([px, g, pz]))) from = g;
    }
    const h = b.max[1] - from;
    if (h > JUMP_REACH + 0.02 && h < EDITOR.fullCover) warn(`Awkward height ${h.toFixed(2)} m: too high to jump on (max ${JUMP_REACH.toFixed(2)}), too low to hide behind (${EDITOR.fullCover}+)`, top);
  }
  return { issues, def };
}
