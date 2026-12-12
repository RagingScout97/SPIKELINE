/**
 * FOUNDRY — an original 5v5 attack/defence map for Spikeline.
 *
 * Layout (top-down, +X east, +Z toward defenders):
 *
 *   Defender spawn (blue, north)  --  A Rotate (east) / B Rotate (west) / Mid Top door
 *   B Site (teal, west) with a ramped Balcony   |  Mid Top (long sniper lane)  |  A Site (sandstone) with stair-fed Heaven
 *   B Main + B Tunnel (west lane)  B Link room  |  Mid Courtyard               |  A Short room   A Long (80 m lane)
 *   B Lobby  ------------------  Attacker spawn (red, south)  ------------------  A Lobby
 *
 * Each site has three entrances: a main from the attacker side (A Long / B Main),
 * a connector from Mid (A Short / B Link) and a defender rotate (A Rotate / B Rotate).
 *
 * Construction: the playable space is a set of walkable rectangles on a 1 m grid.
 * Every grid cell that is not walkable becomes solid "building" (greedy-merged
 * into boxes, coloured per zone). Doorways are walkable cells cut through a
 * building strip with a lintel above; windows are cut cells with a sill and a header.
 */
import { box, span, stairs, type MapBlockDef, type MapDef, type MapPropDef, type MapRampDef, type NavNodeDef } from '../MapTypes';
import type { SurfaceMat } from '../../data/surfaces';

// ---------------------------------------------------------------- palette

type Theme = 'atk' | 'def' | 'A' | 'B' | 'mid';

interface ThemeStyle {
  wall: string; floor: string; trim: string; cover: string; coverAlt: string; height: number;
  /** Photo materials: building walls, ground, and the painted accent trim. */
  wallMat: SurfaceMat; floorMat: SurfaceMat;
  /** Wall dressing: skirting / cornice / pilaster colour, and window frame colour. */
  dress: string; frame: string;
}

// Each zone keeps its colour identity (red attack, blue defence, amber A, teal B,
// violet mid) as paint and brick tone over real photo textures.
const STYLE: Record<Theme, ThemeStyle> = {
  atk: { wall: '#d08a72', floor: '#c9b2a4', trim: '#8c3a2c', cover: '#c8a27a', coverAlt: '#b5523f', height: 6, wallMat: 'brickwork', floorMat: 'asphalt', dress: '#a39c94', frame: '#5a2a22' },
  def: { wall: '#7ea3d6', floor: '#b8c4d4', trim: '#2d5590', cover: '#c8a27a', coverAlt: '#3d6fb3', height: 6, wallMat: 'plaster', floorMat: 'slab', dress: '#9aa3b0', frame: '#24477a' },
  A:   { wall: '#f0c590', floor: '#d6c7ac', trim: '#a8642a', cover: '#c8a27a', coverAlt: '#d98b3a', height: 6, wallMat: 'brickwork', floorMat: 'asphalt', dress: '#b5aa98', frame: '#6b4220' },
  B:   { wall: '#7fc4b4', floor: '#b4c9bd', trim: '#1d6e64', cover: '#c8a27a', coverAlt: '#2f8f83', height: 5.5, wallMat: 'plaster', floorMat: 'asphalt', dress: '#97a6a0', frame: '#1d5e57' },
  mid: { wall: '#c2bad6', floor: '#c4c0cc', trim: '#5a4c86', cover: '#c8a27a', coverAlt: '#7d68b8', height: 5, wallMat: 'cement', floorMat: 'paving', dress: '#8f8a9c', frame: '#463a6b' },
};

/** Zone of a point; matches the floor partition below. */
function themeAt(x: number, z: number): Theme {
  if (Math.abs(x) < 26 && z < -50) return 'atk';
  if (Math.abs(x) < 26 && z > 49) return 'def';
  if (x < -14) return 'B';
  if (x > 14) return 'A';
  return 'mid';
}

// ---------------------------------------------------------------- grid

const MIN_X = -55, MAX_X = 55, MIN_Z = -65, MAX_Z = 65;
const GW = MAX_X - MIN_X, GD = MAX_Z - MIN_Z;
const SOLID = -1, OPEN = -2;
/** cell value: SOLID, OPEN, or >= 0 = index into `openings`. */
const grid = new Int16Array(GW * GD).fill(SOLID);
const cell = (x: number, z: number) => (z - MIN_Z) * GW + (x - MIN_X);

function open(x0: number, z0: number, x1: number, z1: number): void {
  for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) grid[cell(x, z)] = OPEN;
}

interface Opening { x0: number; z0: number; x1: number; z1: number; sill: number; top: number }
const openings: Opening[] = [];
/** Doorway through a wall strip: walkable, lintel from `top` up. */
function door(x0: number, z0: number, x1: number, z1: number, top = 3): void {
  openings.push({ x0, z0, x1, z1, sill: 0, top });
  for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) grid[cell(x, z)] = openings.length - 1;
}
/** Window through a wall strip: chest-height opening 1.1..2.0 m. */
function windowCut(x0: number, z0: number, x1: number, z1: number): void {
  openings.push({ x0, z0, x1, z1, sill: 1.1, top: 2.0 });
  for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) grid[cell(x, z)] = openings.length - 1;
}

// --- Attacker side
open(-24, -64, 24, -50);            // Attacker spawn
door(-2, -50, 2, -49);              // spawn -> Mid Lower
open(-50, -62, -26, -44);           // B Lobby
door(-26, -58, -24, -55);           // spawn -> B Lobby
open(26, -62, 50, -44);             // A Lobby
door(24, -58, 26, -55);             // spawn -> A Lobby

// --- B half
open(-50, -44, -44, -10);           // B Main
open(-49, -10, -45, 4);             // B Tunnel (roofed)
open(-50, 4, -44, 13);              // B Main exit
door(-49, 13, -45, 14);             // B Main choke
open(-52, 14, -22, 40);             // B Site
open(-24, -3, -14, 1);              // B Link hall (roofed)
open(-34, -6, -24, 13);             // B Link room
door(-31, 13, -28, 14);             // B Link choke
door(-43, 40, -39, 41);             // B Rotate choke
open(-44, 41, -38, 56);             // B Rotate
open(-44, 50, -26, 56);
door(-26, 51, -24, 55);             // def spawn -> B Rotate

// --- Mid
open(-3, -49, 3, -22);              // Mid Lower
open(-14, -22, 14, 8);              // Mid Courtyard
open(-3, 8, 3, 49);                 // Mid Top
open(3, 20, 7, 26);                 // Mid Nook
door(-2, 49, 2, 50);                // Mid Top -> def spawn

// --- A half
open(42, -44, 50, 13);              // A Long
door(43, 13, 49, 14, 3.4);          // A Long gate
open(14, -3, 24, 1);                // A Link hall (roofed)
open(24, -8, 40, 13);               // A Short room
door(29, 13, 32, 14);               // A Short choke
windowCut(34, 13, 37, 14);          // A Short -> A Site window
windowCut(40, -2, 42, 1);           // A Short -> A Long window
open(22, 14, 52, 40);               // A Site
door(39, 40, 43, 41);               // A Rotate choke
open(38, 41, 44, 56);               // A Rotate
open(26, 50, 44, 56);
door(24, 51, 26, 55);               // def spawn -> A Rotate

// --- Defender side
open(-24, 50, 24, 64);              // Defender spawn

// ---------------------------------------------------------------- blocks

const blocks: MapBlockDef[] = [];

// Floors: one slab per zone (they tile the whole footprint).
const floorRects: [number, number, number, number, Theme][] = [
  [-26, -65, 26, -50, 'atk'], [-26, 49, 26, 65, 'def'],
  [-55, -65, -26, 65, 'B'], [-26, -50, -14, 49, 'B'],
  [26, -65, 55, 65, 'A'], [14, -50, 26, 49, 'A'],
  [-14, -50, 14, 49, 'mid'],
];
for (const [x0, z0, x1, z1, t] of floorRects) blocks.push({ ...span(x0, z0, x1, z1, -1, 1, STYLE[t].floor, 'floor'), mat: STYLE[t].floorMat });

// Buildings: greedy-merge solid cells of the same zone into boxes.
{
  const used = new Uint8Array(GW * GD);
  const themeOf = (x: number, z: number) => themeAt(x + 0.5, z + 0.5);
  const free = (x: number, z: number, t: Theme) =>
    grid[cell(x, z)] === SOLID && !used[cell(x, z)] && themeOf(x, z) === t;
  for (let z = MIN_Z; z < MAX_Z; z++) {
    for (let x = MIN_X; x < MAX_X; x++) {
      const t = themeOf(x, z);
      if (!free(x, z, t)) continue;
      let x1 = x + 1;
      while (x1 < MAX_X && free(x1, z, t)) x1++;
      let z1 = z + 1;
      outer: while (z1 < MAX_Z) {
        for (let xx = x; xx < x1; xx++) if (!free(xx, z1, t)) break outer;
        z1++;
      }
      for (let zz = z; zz < z1; zz++) for (let xx = x; xx < x1; xx++) used[cell(xx, zz)] = 1;
      blocks.push({ ...span(x, z, x1, z1, 0, STYLE[t].height, STYLE[t].wall, 'wall'), mat: STYLE[t].wallMat });
    }
  }
}

// Doorway lintels and window sills/headers.
for (const o of openings) {
  const s = STYLE[themeAt((o.x0 + o.x1) / 2, (o.z0 + o.z1) / 2)];
  if (o.sill > 0) blocks.push({ ...span(o.x0, o.z0, o.x1, o.z1, 0, o.sill, s.wall, 'wall'), mat: s.wallMat });
  blocks.push(span(o.x0, o.z0, o.x1, o.z1, o.top, s.height - o.top, s.trim, 'trim'));
}

// Outer boundary walls (just outside the bounds).
const BND = '#a29c96';
blocks.push(
  span(MIN_X - 1, MIN_Z - 1, MAX_X + 1, MIN_Z, -1, 9, BND, 'boundary'),
  span(MIN_X - 1, MAX_Z, MAX_X + 1, MAX_Z + 1, -1, 9, BND, 'boundary'),
  span(MIN_X - 1, MIN_Z, MIN_X, MAX_Z, -1, 9, BND, 'boundary'),
  span(MAX_X, MIN_Z, MAX_X + 1, MAX_Z, -1, 9, BND, 'boundary'),
);

// Ceilings over the short indoor passages.
const CEIL = '#8a8794';
blocks.push(
  span(-49, -10, -45, 4, 3.6, 0.5, CEIL, 'ceiling'),   // B Tunnel
  span(-22, -3, -16, 1, 3.4, 0.5, CEIL, 'ceiling'),    // B Link hall
  span(16, -3, 22, 1, 3.4, 0.5, CEIL, 'ceiling'),      // A Link hall
);

// --- Elevation
// A Heaven: 2.4 m platform in the north-west corner of A Site, stairs from the south.
blocks.push({ ...span(22, 32, 30, 40, 0, 2.4, '#d9b98f', 'floor'), mat: 'slab' });
blocks.push(...stairs(22, 24, 25, 32, 0, 2.4, 8, 'z', 1, '#cfc4b4').map(b => ({ ...b, mat: 'cement' as const })));
blocks.push({ ...span(29.5, 33, 30, 39, 2.4, 1.0, STYLE.A.coverAlt, 'cover'), mat: 'sheet' });      // heaven parapet (crouch-peek)
// B Balcony: 2.5 m platform in the north-west corner of B Site, reached by a ramp.
blocks.push({ ...span(-52, 30, -44, 40, 0, 2.5, '#a9c4b8', 'floor'), mat: 'slab' });
blocks.push({ ...span(-44.5, 31, -44, 37, 2.5, 1.0, STYLE.B.coverAlt, 'cover'), mat: 'sheet' });    // balcony parapet
blocks.push(span(-49, 21, -48.5, 26, 0, 2.7, STYLE.B.trim, 'wall'));      // ramp railing
blocks.push(span(-49, 26, -48.5, 30, 0, 3.5, STYLE.B.trim, 'wall'));
const ramps: MapRampDef[] = [
  { min: [-52, 18], max: [-49, 30], axis: 'z', y0: 0, y1: 2.5, baseY: 0, color: '#b9c4bd', mat: 'cement' },
];

// --- Cover: crates (1 m crouch-peek, 1.6-2.2 m full), barriers, pillars.
const props: MapPropDef[] = [];
/** Cover crate: wooden (planks, with a frame) or, `alt`, a painted steel box. */
const crate = (t: Theme, cx: number, cz: number, w: number, d: number, h: number, alt = false) => {
  blocks.push({ ...box(cx, cz, w, d, 0, h, alt ? STYLE[t].coverAlt : STYLE[t].cover, 'cover'), mat: alt ? 'sheet' : 'planks' });
  if (!alt) props.push({ kind: 'crateframe', pos: [cx, 0, cz], size: [w, h, d], color: '#7a5a3a' });
};
const pillar = (t: Theme, cx: number, cz: number) => {
  blocks.push({ ...box(cx, cz, 1, 1, 0, 4.5, STYLE[t].dress, 'wall'), mat: 'cement' });
  props.push({ kind: 'deco', pos: [cx, 0, cz], size: [1.16, 0.5, 1.16], mat: 'cement', color: '#7d7872' });
  props.push({ kind: 'deco', pos: [cx, 4.2, cz], size: [1.2, 0.3, 1.2], mat: 'cement', color: STYLE[t].dress });
};

// Attacker spawn / lobbies
crate('atk', -12, -61, 2, 2, 1.2); crate('atk', 12, -61, 2, 2, 1.2, true);
crate('B', -38, -50, 2, 2, 1.0, true); crate('B', -32, -59, 2, 4, 2.0);
crate('A', 38, -50, 2, 2, 1.0, true); crate('A', 32, -59, 2, 4, 2.0);
// B Main / exit
crate('B', -45.5, -32, 1.5, 1.5, 1.0); crate('B', -48.5, -21, 2, 2, 1.8, true);
crate('B', -45.2, 8, 1.5, 1.5, 1.2);
// B Site
crate('B', -37, 27, 2, 2, 1.0, true);           // default plant box
crate('B', -33.5, 31, 1.5, 1.5, 2.0);
crate('B', -43.5, 21, 3, 1, 1.0);                 // barrier facing B Main
pillar('B', -28, 24);
crate('B', -25.5, 33, 2, 3, 1.3, true); // 1.3 m: jumpable (was 1.6: too high to climb, too low to hide behind)
crate('B', -32, 38.5, 2, 2, 1.0);
// B Link room
crate('B', -32, -4, 2, 2, 1.4); crate('B', -26, 9, 2, 2, 1.0, true); pillar('B', -31, 5);
// Mid
crate('mid', 2, -35, 1.5, 1.5, 1.0);
crate('mid', 2.5, -6, 2, 2, 2.0, true);         // mid stack, leaves the sniper line x -2..1 open
crate('mid', -6, -11, 2, 2, 1.0);
crate('mid', 10, -15, 2, 2, 1.4, true);
crate('mid', -9, 4, 2, 2, 1.2);
crate('mid', 9, 4, 3, 1, 1.0);                  // barrier
crate('mid', 5.2, 23, 1.5, 1.5, 1.0, true);    // nook box
crate('mid', -2.2, 34, 1.2, 2, 1.0);
// A Short room
pillar('A', 28, 4); crate('A', 36, 7, 2, 2, 1.0, true); crate('A', 27, -6, 2, 2, 1.4);
// A Long
crate('A', 48.5, -25, 2, 2, 1.0, true); crate('A', 44, -5, 2, 1.5, 1.8);
// A Site
crate('A', 39, 27, 2, 2, 1.0, true);            // default plant box
crate('A', 43, 31, 1.5, 1.5, 2.0);
crate('A', 35, 30, 2, 1, 1.2);
pillar('A', 48, 30);
crate('A', 32, 21, 2, 2, 1.3, true); // 1.3 m: jumpable (Stage 6 CP7)
crate('A', 48, 19, 2, 2, 1.0);
// Rotates / defender spawn
crate('A', 43.1, 47, 1.4, 1.4, 1.0); crate('B', -43.1, 47, 1.4, 1.4, 1.0);
crate('def', -12, 61, 2, 2, 1.2); crate('def', 12, 61, 2, 2, 1.2, true);

// ---------------------------------------------------------------- dressing

/** Deterministic 0..1 hash for dressing variety. */
const h01 = (a: number, b: number, salt = 0) => { const v = Math.sin(a * 12.9898 + b * 78.233 + salt * 4.1) * 43758.5453; return v - Math.floor(v); };

// Wall structure: every exposed wall face (solid cell next to walkable space) gets a
// concrete skirting, a cornice under the top, pilasters every ~6 m and, between
// them, fake windows or wall-mounted AC units. Purely visual: colliders are unchanged.
{
  const ROOFED: [number, number, number, number][] = [[-49, -10, -45, 4], [-24, -3, -14, 1], [14, -3, 24, 1]];
  const roofed = (x: number, z: number) => ROOFED.some(([x0, z0, x1, z1]) => x >= x0 && x < x1 && z >= z0 && z < z1);
  const inGrid = (x: number, z: number) => x >= MIN_X && x < MAX_X && z >= MIN_Z && z < MAX_Z;
  const isOpen = (x: number, z: number) => inGrid(x, z) && grid[cell(x, z)] === OPEN;
  const isSolid = (x: number, z: number) => !inGrid(x, z) || grid[cell(x, z)] === SOLID;
  // dirs: outward normal of the face; yaw turns a prop's +Z front to that normal.
  const dirs: [number, number, number][] = [[0, -1, Math.PI], [0, 1, 0], [-1, 0, -Math.PI / 2], [1, 0, Math.PI / 2]];
  for (const [dx, dz, yaw] of dirs) {
    const alongX = dz !== 0;
    const outer = alongX ? [MIN_Z, MAX_Z] : [MIN_X, MAX_X], inner = alongX ? [MIN_X, MAX_X] : [MIN_Z, MAX_Z];
    for (let o = outer[0]; o < outer[1]; o++) {
      // Start of the current run, or null (coordinates can be negative, so no numeric sentinel).
      let start: number | null = null, runTheme: Theme | null = null, runRoof = false;
      for (let i = inner[0]; i <= inner[1]; i++) {
        const x = alongX ? i : o, z = alongX ? o : i;
        const face = i < inner[1] && isSolid(x, z) && isOpen(x + dx, z + dz);
        const t = face ? themeAt(x + 0.5, z + 0.5) : null, rf = face && roofed(x + dx, z + dz);
        if (start !== null && (!face || t !== runTheme || rf !== runRoof)) {
          dressRun(alongX, o, start, i, dx, dz, yaw, runTheme!, runRoof);
          start = null;
        }
        if (face && start === null) { start = i; runTheme = t; runRoof = rf; }
      }
    }
  }

  /** Dresses the face of cells `a..b` (along X when `alongX`) in row/column `o`. */
  function dressRun(alongX: boolean, o: number, a: number, b: number, dx: number, dz: number, yaw: number, t: Theme, roof: boolean): void {
    const st = STYLE[t], L = b - a, H = roof ? 3.4 : st.height;
    // Face plane: the cell edge toward the open side.
    const plane = alongX ? (dz > 0 ? o + 1 : o) : (dx > 0 ? o + 1 : o);
    /** A box hugging the face: `u0..u1` along it, `depth` out from it, `y0..y0+h`. */
    const strip = (u0: number, u1: number, y0: number, h: number, depth: number, mat: SurfaceMat, color: string) => {
      const n = alongX ? dz : dx, c = plane + n * depth / 2, mid = (u0 + u1) / 2, len = u1 - u0;
      props.push({ kind: 'deco', pos: alongX ? [mid, y0, c] : [c, y0, mid], size: alongX ? [len, h, depth] : [depth, h, len], mat, color });
    };
    const onFace = (u: number, y: number, out = 0): [number, number, number] =>
      alongX ? [u, y, plane + dz * out] : [plane + dx * out, y, u];
    strip(a, b, 0, 0.45, 0.1, 'cement', '#78736d');
    if (!roof) strip(a - 0.12, b + 0.12, H - 0.32, 0.32, 0.2, 'cement', st.dress);
    const bays = L >= 7 ? Math.round(L / 6) : 1;
    for (let k = 1; k < bays; k++) {
      const u = a + (k * L) / bays;
      strip(u - 0.3, u + 0.3, 0, H - (roof ? 0 : 0.32), 0.16, 'cement', st.dress);
      if (!roof && h01(u, o, 3) > 0.7) strip(u + 0.45, u + 0.6, 0.3, H - 0.5, 0.14, 'sheet', '#8c9196'); // downpipe
    }
    if (roof) {
      // Service pipes along tunnel walls.
      const u = (a + b) / 2;
      props.push({ kind: 'pipe', pos: onFace(u, 2.9, 0.28), yaw: alongX ? 0 : Math.PI / 2, size: [L, 0.24, 0], color: '#7d858c' });
      props.push({ kind: 'pipe', pos: onFace(u, 3.2, 0.2), yaw: alongX ? 0 : Math.PI / 2, size: [L, 0.14, 0], color: '#a2683c' });
      return;
    }
    const bay = L / bays;
    if (bay < 3 || H < 4.9) return;
    for (let k = 0; k < bays; k++) {
      const u = a + (k + 0.5) * bay, r = h01(u, o, 7);
      if (r < 0.18) props.push({ kind: 'ac', pos: onFace(u, 2.5), yaw });
      else if (r < 0.9) props.push({ kind: 'window', pos: onFace(u, 2.6), yaw, size: [Math.min(2.2, bay - 1.4), 1.5, 0], color: st.frame });
    }
  }
}

// Street furniture against walls (all clear of nav lines; the map tests check it).
const bins = (x: number, z: number, n: number, yaw: number, color = '#2f6b3f') => {
  for (let i = 0; i < n; i++) props.push({ kind: 'bin', pos: [x + i * 0.76, 0, z], yaw, color: i % 2 ? '#2b4f7a' : color });
};
// Lobbies: a dumpster, bins and barrels along the back walls.
props.push({ kind: 'dumpster', pos: [-42, 0, -61.35], yaw: Math.PI, color: '#2f5c6e' });
bins(-30.5, -61.5, 2, Math.PI);
props.push({ kind: 'barrel', pos: [-49.5, 0, -61.4] }, { kind: 'barrel', pos: [-48.8, 0, -61.5], color: '#8a3a2c' }, { kind: 'barrel', pos: [-49.45, 0, -60.75], color: '#c9a03a' });
props.push({ kind: 'dumpster', pos: [42, 0, -61.35], yaw: Math.PI, color: '#6e4a2f' });
bins(29.8, -61.5, 2, Math.PI, '#5a5f66');
props.push({ kind: 'barrel', pos: [49.5, 0, -61.4], color: '#2f6b3f' }, { kind: 'barrel', pos: [48.8, 0, -61.5] });
props.push({ kind: 'pallet', pos: [-38, 0, -61.3], stack: 4 }, { kind: 'pallet', pos: [38, 0, -61.3], stack: 3, yaw: 0.1 });
// Mid courtyard corners, A Short room, sites and spawns.
props.push({ kind: 'barrel', pos: [-13.4, 0, -21.4] }, { kind: 'barrel', pos: [-12.7, 0, -21.5], color: '#8a3a2c' });
props.push({ kind: 'barrel', pos: [13.4, 0, 7.4], color: '#c9a03a' }, { kind: 'cone', pos: [12.6, 0, 7.4] }, { kind: 'cone', pos: [-13.3, 0, 7.4] });
props.push({ kind: 'pallet', pos: [38.8, 0, -7.4], stack: 5 }, { kind: 'pallet', pos: [24.8, 0, 12.3], stack: 2, yaw: Math.PI / 2 });
props.push({ kind: 'barrel', pos: [51.4, 0, 39.4] }, { kind: 'barrel', pos: [50.7, 0, 39.45], color: '#2f6b3f' });
props.push({ kind: 'barrel', pos: [-22.6, 0, 39.4], color: '#8a3a2c' }, { kind: 'bin', pos: [-23.5, 0, 39.5], yaw: Math.PI });
bins(-8, 63.5, 3, 0, '#2b4f7a');
bins(6.5, 63.5, 2, 0);
props.push({ kind: 'cone', pos: [-1.2, 0, -49.6] }, { kind: 'cone', pos: [1.2, 0, -49.6] });
// Street lamps: arms reach out from the walls over the lanes.
for (const [x, z, yaw] of [[-12, -50.4, Math.PI], [12, -50.4, Math.PI], [-12, 49.6, 0], [12, 49.6, 0], [49.6, -30, -Math.PI / 2], [49.6, 2, -Math.PI / 2],
  [-49.6, -30, Math.PI / 2], [-38, -44.4, Math.PI], [38, -44.4, Math.PI]] as [number, number, number][]) {
  props.push({ kind: 'lamp', pos: [x, 0, z], yaw });
}
// Planted trees in the spawn yards (raised concrete planters are cover blocks).
for (const [x, z] of [[-20.5, -61.5], [20.5, -61.5], [-20.5, 61.5], [20.5, 61.5]] as [number, number][]) {
  blocks.push({ ...box(x, z, 2.2, 2.2, 0, 0.55, '#9b958c', 'cover'), mat: 'cement' });
  props.push({ kind: 'deco', pos: [x, 0.55, z], size: [1.9, 0.04, 1.9], mat: 'asphalt', color: '#5a4632' });
  props.push({ kind: 'tree', pos: [x, 0.55, z], scale: 0.95 });
}

// Surroundings: a ground apron, a ring of trees just outside the boundary (their
// crowns show over it) and a skyline of warehouses and blocks beyond.
props.push({ kind: 'deco', pos: [0, -1.4, 0], size: [420, 1.38, 440], mat: 'slab', color: '#8f9384' });
{
  const ring = (fn: (u: number, side: number) => void, step: number) => {
    for (let side = 0; side < 4; side++) {
      const half = side % 2 ? (MAX_Z + 30) : (MAX_X + 30);
      for (let u = -half; u <= half; u += step) fn(u, side);
    }
  };
  /** Point at `u` along a side, `off` metres out from the boundary. side 0 = -Z, 1 = +X, 2 = +Z, 3 = -X. */
  const out = (u: number, side: number, off: number): [number, number] =>
    side === 0 ? [u, MIN_Z - 1 - off] : side === 1 ? [MAX_X + 1 + off, u] : side === 2 ? [u, MAX_Z + 1 + off] : [MIN_X - 1 - off, u];
  ring((u, side) => {
    const r = h01(u, side, 1), [x, z] = out(u + (r - 0.5) * 3, side, 3 + r * 4);
    props.push({ kind: r > 0.55 ? 'pine' : 'tree', pos: [x, -0.02, z], scale: 1.7 + r * 0.9 });
  }, 7);
  ring((u, side) => {
    const r = h01(u, side, 2), w = 12 + r * 10, d = 10 + h01(u, side, 4) * 10, h = 12 + h01(u, side, 5) * 20;
    const [x, z] = out(u, side, 16 + d / 2 + h01(u, side, 6) * 10);
    const pal: [SurfaceMat, string][] = [['brickwork', '#c99a7e'], ['plaster', '#c9c2b4'], ['cement', '#b0aca6'], ['brickwork', '#e8c69a'], ['sheet', '#8fa3b0']];
    const [mat, color] = pal[Math.floor(h01(u, side, 8) * pal.length)];
    props.push({ kind: 'building', pos: [x, -0.02, z], size: side % 2 ? [d, h, w] : [w, h, d], mat, color });
  }, 21);
}

// ---------------------------------------------------------------- nav graph

interface NavSrc { name: string; pos: [number, number, number]; tags: string[] }
const navSrc: NavSrc[] = [];
const navLinks: [string, string][] = [];
const N = (name: string, x: number, z: number, tags: string[] = [], y = 0) => navSrc.push({ name, pos: [x, y, z], tags });
/** Chain: links consecutive names. */
const L = (...names: string[]) => { for (let i = 1; i < names.length; i++) navLinks.push([names[i - 1], names[i]]); };

// Attacker spawn
N('as', 0, -57, ['attackerSpawn']); N('asW', -14, -57, ['attackerSpawn']); N('asE', 14, -57, ['attackerSpawn']);
N('asMidDoor', 0, -49.5, ['mid', 'choke']);
N('asWDoor', -25, -56.5, ['choke']); N('asEDoor', 25, -56.5, ['choke']);
L('asW', 'as', 'asE'); L('as', 'asMidDoor'); L('asW', 'asWDoor'); L('asE', 'asEDoor');
// B Lobby + B Main + Tunnel
N('bLob1', -35, -55); N('bLob2', -47, -53); N('bLob3', -47, -46);
N('bMain1', -47, -39); N('bMain2', -47, -32, ['cover']); N('bMain3', -47, -25); N('bMain4', -47, -17); N('bMain5', -47, -11);
N('bTun1', -47, -4); N('bTun2', -47, 2); N('bExit', -47, 8, ['cover']); N('bMainChoke', -47, 13.5, ['choke']);
L('asWDoor', 'bLob1', 'bLob2', 'bLob3', 'bMain1', 'bMain2', 'bMain3', 'bMain4', 'bMain5', 'bTun1', 'bTun2', 'bExit', 'bMainChoke');
L('bLob1', 'bLob3');
// B Site
N('bEntry', -47, 18); N('bFront', -40, 18, ['cover']);
N('bP1', -40, 24, ['siteB']); N('bP2', -34, 24, ['siteB']); N('bP3', -40, 30, ['siteB']); N('bP4', -35.5, 28.5, ['siteB', 'cover']);
N('bBack', -37, 35, ['siteB']); N('bEast', -27, 29, ['cover']); N('bNE', -27, 37);
N('bLinkIn', -29.5, 18);
N('bRampBot', -50.5, 17, ['stairs']); N('bRampTop', -50.5, 31.5, ['platform', 'stairs'], 2.5); N('bBalc', -47, 35, ['platform'], 2.5);
N('bRotChoke', -41, 40.5, ['choke']);
L('bMainChoke', 'bEntry', 'bFront', 'bP1', 'bP3', 'bBack', 'bRotChoke');
L('bP1', 'bP2', 'bP4', 'bP3'); L('bP4', 'bBack');
L('bP2', 'bEast', 'bNE', 'bBack'); L('bP2', 'bLinkIn', 'bFront');
L('bEntry', 'bRampBot', 'bRampTop', 'bBalc');
// B Link
N('bLinkChoke', -29.5, 13.5, ['choke']); N('bLinkR1', -29, 9); N('bLinkR2', -27, 1); N('bLinkR3', -33, 0);
N('bLinkHall', -19, -1); N('bLinkMid', -12, -1, ['mid']);
L('bLinkIn', 'bLinkChoke', 'bLinkR1', 'bLinkR2', 'bLinkHall', 'bLinkMid'); L('bLinkR3', 'bLinkR2');
// Mid
N('midL1', 0, -44, ['mid']); N('midL2', 0, -36, ['mid']); N('midL3', 0, -28, ['mid']); N('midL4', 0, -21, ['mid']);
N('midW', -9, -16, ['mid']); N('midE', 6, -16, ['mid']); N('midC', -1, -9, ['mid', 'cover']);
N('midNW', -6, 1, ['mid']); N('midNE', 7, 0, ['mid', 'cover']); N('midTop0', 0, 6, ['mid']);
N('midT1', 0, 13, ['mid']); N('midT2', 0, 20, ['mid']); N('midNook', 5, 21.5, ['mid', 'cover']); N('midT3', 0, 27, ['mid']);
N('midT4', 0, 34, ['mid']); N('midT5', 0, 41, ['mid']); N('midDefDoor', 0, 49.5, ['mid', 'choke']);
L('asMidDoor', 'midL1', 'midL2', 'midL3', 'midL4', 'midC', 'midTop0', 'midT1', 'midT2', 'midT3', 'midT4', 'midT5', 'midDefDoor');
L('midL4', 'midW', 'midNW', 'midTop0', 'midNE', 'midE', 'midL4'); L('midW', 'midC', 'midE');
L('midT2', 'midNook', 'midT3');
L('bLinkMid', 'midNW'); L('bLinkMid', 'midW');
// A Lobby + A Long
N('aLob1', 35, -55); N('aLob2', 46, -53); N('aLob3', 46, -46);
N('aLong1', 46, -39); N('aLong2', 46, -31); N('aLong3', 46, -24, ['cover']); N('aLong4', 46, -17); N('aLong5', 46, -10);
N('aLong6', 46, -3, ['cover']); N('aLong7', 46, 4); N('aLong8', 46, 9); N('aLongChoke', 46, 13.5, ['choke']);
L('asEDoor', 'aLob1', 'aLob2', 'aLob3', 'aLong1', 'aLong2', 'aLong3', 'aLong4', 'aLong5', 'aLong6', 'aLong7', 'aLong8', 'aLongChoke');
L('aLob1', 'aLob3');
// A Link + A Short room
N('aLinkMid', 12, -1, ['mid']); N('aLinkHall', 19, -1); N('aShort1', 26, -1); N('aShort2', 33, -3);
N('aShort3', 32, 5, ['cover']); N('aShort4', 31, 10); N('aShortChoke', 30.5, 13.5, ['choke']);
L('midNE', 'aLinkMid', 'aLinkHall', 'aShort1', 'aShort3', 'aShort4', 'aShortChoke'); L('midE', 'aLinkMid');
L('aShort1', 'aShort2', 'aShort3');
// A Site
N('aShortIn', 31, 17); N('aLongIn', 45, 18); N('aFront', 38, 20, ['cover']);
N('aP1', 36, 24, ['siteA']); N('aP2', 42, 24, ['siteA']); N('aP3', 37, 31.5, ['siteA']); N('aP4', 41, 29, ['siteA', 'cover']);
N('aBack', 40, 36, ['siteA']); N('aEast', 47, 35); N('aWest', 33, 36);
N('aStairBot', 23.5, 22.5, ['stairs']); N('aStairTop', 23.5, 33, ['platform', 'stairs'], 2.4); N('aHeaven', 27, 36.5, ['platform'], 2.4);
N('aRotChoke', 41, 40.5, ['choke']);
L('aShortChoke', 'aShortIn', 'aFront', 'aLongIn', 'aLongChoke');
L('aFront', 'aP1', 'aP2', 'aP4', 'aP3', 'aP1'); L('aFront', 'aP2'); L('aLongIn', 'aP2');
L('aP3', 'aBack', 'aRotChoke'); L('aP4', 'aBack'); L('aBack', 'aEast'); L('aP2', 'aEast');
L('aP3', 'aWest', 'aBack');
L('aShortIn', 'aStairBot', 'aStairTop', 'aHeaven');
// Rotates
N('aRot1', 41, 45); N('aRot2', 41, 53); N('aRot3', 33, 53); N('aRotDoor', 25, 53, ['choke']);
L('aRotChoke', 'aRot1', 'aRot2', 'aRot3', 'aRotDoor');
N('bRot1', -41, 45); N('bRot2', -41, 53); N('bRot3', -33, 53); N('bRotDoor', -25, 53, ['choke']);
L('bRotChoke', 'bRot1', 'bRot2', 'bRot3', 'bRotDoor');
// Defender spawn
N('ds', 0, 57, ['defenderSpawn']); N('dsW', -14, 55, ['defenderSpawn']); N('dsE', 14, 55, ['defenderSpawn']);
L('dsW', 'ds', 'dsE'); L('ds', 'midDefDoor'); L('dsW', 'bRotDoor'); L('dsE', 'aRotDoor');

function buildNav(): NavNodeDef[] {
  const ids = new Map<string, number>();
  const nodes: NavNodeDef[] = navSrc.map((s, i) => {
    if (ids.has(s.name)) throw new Error(`duplicate nav node ${s.name}`);
    ids.set(s.name, i);
    return { id: i, pos: s.pos, links: [], tags: s.tags.length ? s.tags : undefined };
  });
  for (const [a, b] of navLinks) {
    const ia = ids.get(a), ib = ids.get(b);
    if (ia === undefined || ib === undefined) throw new Error(`bad nav link ${a}-${b}`);
    if (!nodes[ia].links.includes(ib)) nodes[ia].links.push(ib);
    if (!nodes[ib].links.includes(ia)) nodes[ib].links.push(ia);
  }
  return nodes;
}

// ---------------------------------------------------------------- map

export const FOUNDRY: MapDef = {
  name: 'Foundry',
  skyColor: '#9fd0f0',
  fogColor: '#c9dcea',
  bounds: { min: [MIN_X, MIN_Z], max: [MAX_X, MAX_Z] },
  blocks,
  ramps,
  sites: [
    { id: 'A', min: [34, 22], max: [44, 32], y: 0 },
    { id: 'B', min: [-42, 22], max: [-32, 32], y: 0 },
  ],
  spawns: {
    attackers: [[-6, 0, -58], [-3, 0, -58], [0, 0, -58], [3, 0, -58], [6, 0, -58]],
    defenders: [[-6, 0, 56], [-3, 0, 56], [0, 0, 56], [3, 0, 56], [6, 0, 56]],
  },
  labels: [
    { text: 'A', position: [39, 5, 27], color: '#ffb347', size: 3 },
    { text: 'B', position: [-37, 5, 27], color: '#5fe0b0', size: 3 },
    { text: 'MID', position: [0, 4, -8], color: '#c9b3ff', size: 2 },
    { text: 'MID TOP', position: [0, 4, 28], color: '#c9b3ff' },
    { text: 'A LONG', position: [46, 4, -20], color: '#ffb347' },
    { text: 'A SHORT', position: [32, 4, 2], color: '#ffb347' },
    { text: 'A LOBBY', position: [38, 4, -54], color: '#ffb347' },
    { text: 'HEAVEN', position: [26, 6, 36], color: '#ffb347' },
    { text: 'A ROTATE', position: [41, 4, 50], color: '#8fb6ff' },
    { text: 'B MAIN', position: [-47, 4, -28], color: '#5fe0b0' },
    { text: 'B TUNNEL', position: [-47, 4.5, -2], color: '#5fe0b0' },
    { text: 'B LOBBY', position: [-38, 4, -54], color: '#5fe0b0' },
    { text: 'B LINK', position: [-29, 4, 3], color: '#5fe0b0' },
    { text: 'BALCONY', position: [-48, 6, 35], color: '#5fe0b0' },
    { text: 'B ROTATE', position: [-41, 4, 50], color: '#8fb6ff' },
    { text: 'ATTACK', position: [0, 4, -57], color: '#ff7a5c' },
    { text: 'DEFENSE', position: [0, 4, 57], color: '#8fb6ff' },
  ],
  callouts: [
    { name: 'Attacker Spawn', min: [-24, -64], max: [24, -49] },
    { name: 'B Lobby', min: [-50, -62], max: [-24, -44] },
    { name: 'A Lobby', min: [24, -62], max: [50, -44] },
    { name: 'B Main', min: [-50, -44], max: [-44, -10] },
    { name: 'B Tunnel', min: [-49, -10], max: [-45, 4] },
    { name: 'B Main Exit', min: [-50, 4], max: [-44, 14] },
    { name: 'B Site', min: [-44, 14], max: [-22, 40] },
    { name: 'B Balcony', min: [-52, 14], max: [-44, 40] },
    { name: 'B Link', min: [-34, -6], max: [-14, 14] },
    { name: 'B Rotate', min: [-44, 40], max: [-24, 56] },
    { name: 'Mid Lower', min: [-3, -49], max: [3, -22] },
    { name: 'Mid', min: [-14, -22], max: [14, 8] },
    { name: 'Mid Top', min: [-3, 8], max: [7, 49] },
    { name: 'A Link', min: [14, -3], max: [24, 1] },
    { name: 'A Short', min: [24, -8], max: [40, 14] },
    { name: 'A Long', min: [42, -44], max: [50, 14] },
    { name: 'A Site', min: [30, 14], max: [52, 40] },
    { name: 'A Heaven', min: [22, 14], max: [30, 40] },
    { name: 'A Rotate', min: [24, 40], max: [44, 56] },
    { name: 'Defender Spawn', min: [-24, 49], max: [24, 64] },
  ],
  dummies: [
    [-8, 0, -18], [8, 0, -19], [-5, 0, -4], [11, 0, -6],
    [-16, 0, -53], [16, 0, -53],
  ],
  surfaces: { floor: 'slab', wall: 'cement', boundary: 'cement', cover: 'planks', trim: 'sheet', ceiling: 'slab' },
  props,
  ultOrbs: [[-3, 0, 8], [6, 0, -22]],
  nav: buildNav(),
};
