/**
 * TIDEWATER — the second original 5v5 attack/defence map for Spikeline: a
 * harbour district at sunset (terracotta attacker quarter, limestone canal
 * plaza in the middle, a garden market at B and container docks at A).
 *
 * Layout (top-down, +X east, +Z toward defenders):
 *
 *   B Garden (rotate, west)  ---  Defender spawn (north)  ---  A Back (rotate, east)
 *   B Site (centre-west) + B Tower    |  Mid Steps  |  A Site (north-east) + Gantry deck
 *   B Bend / B Alley (main)   B Link  |  Mid Plaza with the raised Terrace  |  A Warehouse  A Quay (main)
 *   B Lobby  --------------------  Attacker spawn (south)  --------------------  A Lobby
 *
 * Compared with Foundry: B sits close to mid (its main doglegs west through
 * B Bend), A sits far north-east behind a wide container quay, and the mid
 * sightline is broken by a 1.6 m stair-fed terrace in the plaza.
 *
 * Each site has three entrances: a main from the attacker side (B Bend / A Quay),
 * a connector from mid (B Link / A Short via the Warehouse) and a defender rotate
 * (B Garden / A Back).
 *
 * Construction (same scheme as Foundry): walkable rectangles on a 1 m grid; every
 * other grid cell becomes solid building, greedy-merged into boxes per zone.
 */
import { box, span, stairs, type MapBlockDef, type MapDef, type MapPropDef, type MapRampDef, type NavNodeDef } from '../MapTypes';
import type { SurfaceMat } from '../../data/surfaces';
import { dressWalls, surroundings, type WallStyle } from './dressing';

// ---------------------------------------------------------------- palette

type Theme = 'atk' | 'def' | 'A' | 'B' | 'mid';

interface ThemeStyle extends WallStyle {
  wall: string; floor: string; trim: string; cover: string; coverAlt: string;
  /** Photo materials: building walls and ground. */
  wallMat: SurfaceMat; floorMat: SurfaceMat;
}

// Zone identities kept as paint / stone tone over photo textures.
const STYLE: Record<Theme, ThemeStyle> = {
  // Terracotta harbour quarter: painted render, warm paving.
  atk: { wall: '#e8a07a', floor: '#e8c8aa', trim: '#8a432a', cover: '#c8a27a', coverAlt: '#c06a45', height: 6, wallMat: 'plaster', floorMat: 'paving', dress: '#d2bea8', frame: '#7a3a24' },
  // Slate customs house: grey-blue brick.
  def: { wall: '#aab6d0', floor: '#bccad8', trim: '#33496b', cover: '#c8a27a', coverAlt: '#56739a', height: 6, wallMat: 'brickwork', floorMat: 'slab', dress: '#a7adb8', frame: '#33496b' },
  // Container docks: corrugated steel sheds, hazard-yellow trim, red / blue containers.
  A:   { wall: '#a9b3bf', floor: '#d2cdbf', trim: '#e3b23c', cover: '#b8432f', coverAlt: '#2f7f9e', height: 6.5, wallMat: 'sheet', floorMat: 'asphalt', dress: '#7f878f', dressMat: 'sheet', frame: '#2f3a44', windowRate: 0.45 },
  // Garden market: moss-green render, sandy paving, timber crates.
  B:   { wall: '#a9cc90', floor: '#dfd2aa', trim: '#46663a', cover: '#c8a27a', coverAlt: '#6f9455', height: 5.5, wallMat: 'plaster', floorMat: 'paving', dress: '#cdc2a6', frame: '#46663a' },
  // Limestone canal plaza.
  mid: { wall: '#f2e4c6', floor: '#efe6d4', trim: '#7c6a52', cover: '#c8a27a', coverAlt: '#6d7f8c', height: 5, wallMat: 'cement', floorMat: 'paving', dress: '#d6c6a4', frame: '#7c6a52' },
};

/** Zone of a point; matches the floor partition below. */
function themeAt(x: number, z: number): Theme {
  if (Math.abs(x) < 20 && z < -40) return 'atk';
  if (Math.abs(x) < 18 && z > 37) return 'def';
  if (x < -14) return 'B';
  if (x > 14) return 'A';
  return 'mid';
}

// ---------------------------------------------------------------- grid

const MIN_X = -60, MAX_X = 60, MIN_Z = -56, MAX_Z = 56;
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
open(-14, -54, 14, -42);            // Attacker spawn
open(-20, -50, -14, -46);           // spawn -> B Lobby
open(-42, -54, -20, -40);           // B Lobby
open(14, -50, 20, -46);             // spawn -> A Lobby
open(20, -54, 44, -40);             // A Lobby
door(-3, -42, 3, -41);              // spawn -> Mid Lower

// --- B half
open(-40, -40, -32, -18);           // B Alley
open(-50, -18, -32, -12);           // B Bend
door(-49, -12, -43, -11);           // B Main choke
open(-54, -11, -25, 16);            // B Site
door(-25, 0, -24, 5);               // B Link choke
open(-24, -1, -14, 6);              // B Link (roofed canal walk)
door(-44, 16, -40, 17);             // B Garden choke
open(-50, 17, -36, 46);             // B Garden
open(-36, 40, -18, 46);             // B Garden -> defender spawn

// --- Mid
open(-4, -41, 4, -26);              // Mid Lower
open(-14, -26, 14, 10);             // Mid Plaza
open(-3, 10, 3, 37);                // Mid Steps
door(-2, 37, 2, 38);                // Mid Steps -> defender spawn

// --- A half
open(44, -48, 56, -30);             // A Quay (lower, off A Lobby)
open(46, -30, 56, 6);               // A Quay
door(47, 6, 55, 7, 3.6);            // A Main gate
open(14, -8, 16, -3);               // Mid Plaza -> Warehouse
windowCut(14, -14, 16, -11);        // Warehouse -> Mid Plaza window
open(16, -16, 32, 2);               // A Warehouse
open(30, 2, 34, 6);                 // A Short (roofed)
door(30, 6, 34, 7);                 // A Short choke
open(28, 7, 58, 34);                // A Site
door(38, 34, 42, 35);               // A Back choke
open(34, 35, 50, 46);               // A Back
open(18, 40, 34, 46);               // A Back -> defender spawn

// --- Defender side
open(-18, 38, 18, 54);              // Defender spawn

// ---------------------------------------------------------------- blocks

const blocks: MapBlockDef[] = [];

// Floors: one slab per zone (they tile the whole footprint).
const floorRects: [number, number, number, number, Theme][] = [
  [-20, -56, 20, -40, 'atk'], [-18, 37, 18, 56, 'def'],
  [-60, -56, -20, 56, 'B'], [-20, -40, -18, 56, 'B'], [-18, -40, -14, 37, 'B'],
  [20, -56, 60, 56, 'A'], [18, -40, 20, 56, 'A'], [14, -40, 18, 37, 'A'],
  [-14, -40, 14, 37, 'mid'],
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
const BND = '#c4b4a4';
blocks.push(
  span(MIN_X - 1, MIN_Z - 1, MAX_X + 1, MIN_Z, -1, 9, BND, 'boundary'),
  span(MIN_X - 1, MAX_Z, MAX_X + 1, MAX_Z + 1, -1, 9, BND, 'boundary'),
  span(MIN_X - 1, MIN_Z, MIN_X, MAX_Z, -1, 9, BND, 'boundary'),
  span(MAX_X, MIN_Z, MAX_X + 1, MAX_Z, -1, 9, BND, 'boundary'),
);

// Roofs over the short B Link walk and A Short; the Warehouse is open-roofed with steel trusses.
const ROOF = '#a39a8c';
blocks.push(
  span(-23, -1, -15, 6, 3.4, 0.5, ROOF, 'ceiling'),     // B Link
  span(30, 2, 34, 6, 3.4, 0.5, ROOF, 'ceiling'),        // A Short
);
for (const z of [-12.2, -6.2, -0.2]) blocks.push(span(16, z, 32, z + 0.4, 4.8, 0.4, STYLE.A.trim, 'trim'));

// Decorative trim: hazard stripes along the quay edge and copings on the plaza walls.
blocks.push(
  span(55.7, -48, 56, 6, 0, 0.25, STYLE.A.trim, 'trim'),
  span(-14, 9.6, -3, 10, 4.6, 0.4, STYLE.mid.trim, 'trim'),
  span(3, 9.6, 14, 10, 4.6, 0.4, STYLE.mid.trim, 'trim'),
);

// --- Elevation
// Mid Terrace: 1.6 m platform in the plaza, stairs up from the south and the north.
const TERRACE_Y = 1.6;
blocks.push({ ...span(-5, -12, 5, -4, 0, TERRACE_Y, '#e6dcc6', 'floor'), mat: 'cement' });
blocks.push(...stairs(-3, -16, 3, -12, 0, TERRACE_Y, 6, 'z', 1, '#ede3cf').map(b => ({ ...b, mat: 'cement' as const })));
blocks.push(...stairs(-3, -4, 3, 0, 0, TERRACE_Y, 6, 'z', -1, '#ede3cf').map(b => ({ ...b, mat: 'cement' as const })));
blocks.push({ ...span(-5, -12, -3, -11.6, TERRACE_Y, 0.9, '#d8c8a8', 'cover'), mat: 'cement' });   // terrace balustrades
blocks.push({ ...span(3, -12, 5, -11.6, TERRACE_Y, 0.9, '#d8c8a8', 'cover'), mat: 'cement' });
blocks.push({ ...span(-5, -4.4, -3, -4, TERRACE_Y, 0.9, '#d8c8a8', 'cover'), mat: 'cement' });
blocks.push({ ...span(3, -4.4, 5, -4, TERRACE_Y, 0.9, '#d8c8a8', 'cover'), mat: 'cement' });

// B Tower: 2.2 m platform in the north-east corner of B Site, stairs from the south.
const TOWER_Y = 2.2;
blocks.push({ ...span(-32, 8, -25, 16, 0, TOWER_Y, '#d8ccb0', 'floor'), mat: 'slab' });
blocks.push(...stairs(-32, 2, -28, 8, 0, TOWER_Y, 6, 'z', 1, '#ded4bc').map(b => ({ ...b, mat: 'cement' as const })));
blocks.push({ ...span(-32, 10, -31.5, 16, TOWER_Y, 1.0, '#9a7a52', 'cover'), mat: 'planks' });       // tower parapet (crouch-peek)
blocks.push({ ...span(-28, 8, -25, 8.4, TOWER_Y, 1.0, '#9a7a52', 'cover'), mat: 'planks' });

// A Gantry: 2.4 m deck along the east side of A Site, reached by a ramp from the gate.
const GANTRY_Y = 2.4;
blocks.push({ ...span(50, 22, 58, 34, 0, GANTRY_Y, '#8fa0b0', 'floor'), mat: 'tread' });
blocks.push({ ...span(50, 23, 50.5, 33, GANTRY_Y, 1.0, STYLE.A.trim, 'cover'), mat: 'sheet' });       // gantry railing
blocks.push({ ...span(54.5, 13, 55, 22, 0, 1.2, STYLE.A.trim, 'wall'), mat: 'sheet' });               // ramp side rail
const ramps: MapRampDef[] = [
  { min: [55, 10], max: [58, 22], axis: 'z', y0: 0, y1: GANTRY_Y, baseY: 0, color: '#9aa6b2', mat: 'tread' },
];

// --- Cover: crates (1 m crouch-peek, 1.6-2.2 m full), containers (2.6 m), pillars.
const props: MapPropDef[] = [];
/**
 * Cover: a wooden crate (planks + frame); `alt` = a painted steel box; in the docks
 * (A) a 2.6 m box is a shipping container with dark corner posts and rails.
 */
const crate = (t: Theme, cx: number, cz: number, w: number, d: number, h: number, alt = false) => {
  const container = t === 'A' && h >= 2.5, steel = alt || t === 'A';
  blocks.push({ ...box(cx, cz, w, d, 0, h, alt ? STYLE[t].coverAlt : STYLE[t].cover, 'cover'), mat: steel ? 'sheet' : 'planks' });
  if (container) props.push({ kind: 'crateframe', pos: [cx, 0, cz], size: [w, h, d], mat: 'sheet', color: '#3a3d40' });
  else if (!steel) props.push({ kind: 'crateframe', pos: [cx, 0, cz], size: [w, h, d], color: '#7a5a3a' });
};
const pillar = (t: Theme, cx: number, cz: number) => {
  blocks.push({ ...box(cx, cz, 1, 1, 0, 4.5, STYLE[t].dress, 'wall'), mat: t === 'A' ? 'sheet' : 'cement' });
  props.push({ kind: 'deco', pos: [cx, 0, cz], size: [1.16, 0.5, 1.16], mat: 'cement', color: '#8a8278' });
  props.push({ kind: 'deco', pos: [cx, 4.2, cz], size: [1.2, 0.3, 1.2], mat: 'cement', color: STYLE[t].dress });
};

// Attacker spawn / lobbies
crate('atk', -10, -52, 2, 2, 1.2); crate('atk', 10, -52, 2, 2, 1.2, true);
crate('B', -30, -43, 2, 2, 1.0, true); crate('B', -39.5, -52, 2, 2, 2.0);
crate('A', 30, -43, 2, 2, 1.0, true); crate('A', 40, -52, 2, 3, 2.6);
// B Alley / Bend
crate('B', -33.2, -30, 1.5, 1.5, 1.0); crate('B', -38.8, -24, 1.5, 2, 1.8, true);
crate('B', -48, -16, 2, 2, 1.4);
// B Site
crate('B', -39, 3, 2, 2, 1.0, true);            // default plant box
crate('B', -47, 1, 2, 3, 1.3); // 1.3 m: jumpable (was 1.6, Stage 6 CP7)
crate('B', -33, -6, 2, 2, 1.0, true);
crate('B', -36, 12, 3, 1, 1.0);                 // barrier facing B Garden
crate('B', -51, 13, 2, 2, 1.2, true);
pillar('B', -47, 11);
crate('B', -52, -8, 2, 2, 2.0);
// B Garden (planters)
crate('B', -46, 28, 2, 2, 1.2, true); crate('B', -38, 36, 2, 2, 1.0);
crate('B', -26, 44.5, 2, 1, 1.0);
// Mid
crate('mid', 2.5, -33, 1.5, 1.5, 1.0);
crate('mid', -12, -14, 2, 2, 1.4); crate('mid', 11.5, -15, 2, 2, 1.0, true);
crate('mid', 7, -24, 2, 2, 1.2, true);
crate('mid', -6, 8, 2, 1, 1.0);
pillar('mid', -7, -1.5); pillar('mid', 6.5, -1.5);
crate('mid', -2, 24, 1.2, 2, 1.0, true);
// A Warehouse
pillar('A', 24, -6); crate('A', 20, -13, 2, 2, 1.4); crate('A', 29, -14, 2, 2, 1.0, true);
crate('A', 18.5, 0, 2, 2, 1.0);
// A Quay (containers)
crate('A', 46.5, -36, 2, 6, 2.6); crate('A', 54, -24, 2, 4, 2.6, true);
crate('A', 48, -14, 2, 2, 1.0); crate('A', 53.5, -6, 2, 3, 1.8, true);
// A Site
crate('A', 43, 21, 2, 2, 1.0, true);            // default plant box
crate('A', 35, 19, 2, 2, 1.3); // 1.3 m: jumpable (Stage 6 CP7)
crate('A', 50, 14, 2, 1, 1.0, true);            // barrier inside the gate
pillar('A', 34, 28);
crate('A', 47, 30, 1.5, 1.5, 2.0, true);
crate('A', 30, 31, 3, 2, 2.6);                  // container in the back corner
// A Back / defender spawn
crate('A', 46, 40, 2, 2, 1.2, true);
crate('def', -12, 51, 2, 2, 1.2); crate('def', 12, 51, 2, 2, 1.2, true);

// ---------------------------------------------------------------- dressing

const inGrid = (x: number, z: number) => x >= MIN_X && x < MAX_X && z >= MIN_Z && z < MAX_Z;
dressWalls({
  minX: MIN_X, maxX: MAX_X, minZ: MIN_Z, maxZ: MAX_Z,
  isOpen: (x, z) => inGrid(x, z) && grid[cell(x, z)] === OPEN,
  isSolid: (x, z) => !inGrid(x, z) || grid[cell(x, z)] === SOLID,
  zoneAt: (x, z) => { const t = themeAt(x, z); return { key: t, style: STYLE[t] }; },
  roofed: [[-24, -1, -14, 6], [30, 2, 34, 6]],
}, props);

/** A palm in a raised stone planter (the planter is cover). */
const plantedPalm = (x: number, z: number, scale = 1) => {
  blocks.push({ ...box(x, z, 1.8, 1.8, 0, 0.6, '#d8c8a8', 'cover'), mat: 'cement' });
  props.push({ kind: 'deco', pos: [x, 0.6, z], size: [1.5, 0.04, 1.5], mat: 'asphalt', color: '#5a4632' });
  props.push({ kind: 'palm', pos: [x, 0.6, z], scale });
};
// Spawns and the plaza corners get planted palms.
plantedPalm(-12.5, -43.3); plantedPalm(12.5, -43.3);
plantedPalm(-15.5, 52.5); plantedPalm(15.5, 52.5);
plantedPalm(-13, -25, 0.9); plantedPalm(13, -25, 0.9); plantedPalm(-13, 9, 0.9); plantedPalm(13, 9, 0.9);
// B Garden: palms against the walls, market stalls in B Site.
props.push({ kind: 'palm', pos: [-49.2, 0, 20] }, { kind: 'palm', pos: [-49.2, 0, 38], scale: 1.1 }, { kind: 'palm', pos: [-36.8, 0, 30], scale: 0.9 });
props.push({ kind: 'stall', pos: [-50.5, 0, 15.2], yaw: Math.PI, color: '#c0453a' }, { kind: 'stall', pos: [-30, 0, -10.4], color: '#2f7f9e' });
// Lobbies: dumpsters, bins, barrels.
props.push({ kind: 'dumpster', pos: [-30, 0, -53.35], yaw: Math.PI, color: '#7a4a32' }, { kind: 'dumpster', pos: [30, 0, -53.35], yaw: Math.PI, color: '#2f5c6e' });
props.push({ kind: 'barrel', pos: [-41.4, 0, -53.4] }, { kind: 'barrel', pos: [-41.5, 0, -52.7], color: '#8a3a2c' });
for (let i = 0; i < 2; i++) props.push({ kind: 'bin', pos: [24 + i * 0.76, 0, -53.5], yaw: Math.PI, color: i ? '#2b4f7a' : '#2f6b3f' });
props.push({ kind: 'bin', pos: [-39.55, 0, -33], yaw: Math.PI / 2, color: '#2f6b3f' }, { kind: 'bin', pos: [-39.55, 0, -32.24], yaw: Math.PI / 2, color: '#5a5f66' });
// A Warehouse: pallets and drums.
props.push({ kind: 'pallet', pos: [30.9, 0, -15.2], stack: 4 }, { kind: 'barrel', pos: [16.8, 0, -15.3], color: '#c9a03a' }, { kind: 'barrel', pos: [17.5, 0, -15.4], color: '#2f7f9e' });
// A Quay: mooring bollards along the edge; A Site / A Back drums and bins.
for (const z of [-44, -38, -30, -18, -10, 0]) props.push({ kind: 'bollard', pos: [55.3, 0, z] });
props.push({ kind: 'barrel', pos: [33.2, 0, 33.4] }, { kind: 'barrel', pos: [33.9, 0, 33.45], color: '#8a3a2c' });
for (let i = 0; i < 2; i++) props.push({ kind: 'bin', pos: [47.2 + i * 0.76, 0, 45.4], color: i ? '#2b4f7a' : '#2f6b3f' });
// Lamps reaching out from the walls.
for (const [x, z, yaw] of [[-8, -53.6, 0], [8, -53.6, 0], [-7, 53.6, Math.PI], [7, 53.6, Math.PI], [46.4, -20, Math.PI / 2], [46.4, 0, Math.PI / 2],
  [-13.6, -12, Math.PI / 2], [13.6, -20, -Math.PI / 2], [-39.6, -28, Math.PI / 2]] as [number, number, number][]) {
  props.push({ kind: 'lamp', pos: [x, 0, z], yaw });
}

// Surroundings: town to the south, west and north; the harbour to the east -
// a quay apron with gantry cranes, container stacks, open water and a moored ship.
surroundings({
  minX: MIN_X, maxX: MAX_X, minZ: MIN_Z, maxZ: MAX_Z, ground: '#a89c8a', trees: ['palm', 'palm', 'tree'], skipSides: [1],
  palette: [['plaster', '#e8a07a'], ['plaster', '#f0dcb8'], ['brickwork', '#d8a888'], ['plaster', '#c9d4dc'], ['cement', '#e0d4bc']],
}, props);
props.push({ kind: 'deco', pos: [MAX_X + 8, -1.4, 0], size: [14, 1.38, 300], mat: 'asphalt', color: '#b8b0a4' });       // outer quay apron
props.push({ kind: 'water', pos: [MAX_X + 115, -1.6, 0], size: [200, 0.6, 420] });
for (const z of [-46, -2, 42]) props.push({ kind: 'crane', pos: [MAX_X + 8, -0.02, z], scale: 0.9, color: z === -2 ? '#c8452f' : '#d9a62a' });
props.push({ kind: 'ship', pos: [MAX_X + 32, -4, 6] });
{
  const cols = ['#b8432f', '#2f7f9e', '#d9a62a', '#4f7a4f', '#8a8f94'];
  for (const [z, tiers] of [[-30, 3], [-22, 2], [18, 3], [26, 1], [62, 2]] as [number, number][]) {
    for (let t = 0; t < tiers; t++) for (let k = 0; k < 2; k++) {
      props.push({ kind: 'container', pos: [MAX_X + 5 + k * 6.2, -0.02 + t * 2.6, z], color: cols[(Math.abs(z) + t * 3 + k) % cols.length] });
    }
  }
}
// A distant lighthouse on a breakwater, for the sunset skyline.
props.push({ kind: 'deco', pos: [MAX_X + 150, -1.4, -120], size: [60, 2.2, 8], mat: 'cement', color: '#9a948a' });
props.push({ kind: 'deco', pos: [MAX_X + 176, 0.8, -120], size: [4, 18, 4], mat: 'plaster', color: '#f0ece4' });
props.push({ kind: 'deco', pos: [MAX_X + 176, 18.8, -120], size: [4.4, 1.4, 4.4], mat: 'plain', color: '#c8452f' });

// ---------------------------------------------------------------- nav graph

interface NavSrc { name: string; pos: [number, number, number]; tags: string[] }
const navSrc: NavSrc[] = [];
const navLinks: [string, string][] = [];
const N = (name: string, x: number, z: number, tags: string[] = [], y = 0) => navSrc.push({ name, pos: [x, y, z], tags });
/** Chain: links consecutive names. */
const L = (...names: string[]) => { for (let i = 1; i < names.length; i++) navLinks.push([names[i - 1], names[i]]); };

// Attacker spawn
N('as', 0, -48, ['attackerSpawn']); N('asW', -10, -48, ['attackerSpawn']); N('asE', 10, -48, ['attackerSpawn']);
N('asMidDoor', 0, -41.5, ['mid', 'choke']);
N('asWDoor', -17, -48, ['choke']); N('asEDoor', 17, -48, ['choke']);
L('asW', 'as', 'asE'); L('as', 'asMidDoor'); L('asW', 'asWDoor'); L('asE', 'asEDoor');
// B Lobby + Alley + Bend
N('bLob1', -26, -48); N('bLob2', -36, -47); N('bLob3', -36, -42);
N('bAl1', -36, -35); N('bAl2', -36, -28, ['cover']); N('bAl3', -36, -21);
N('bBend1', -38, -15); N('bBend2', -44, -15, ['cover']); N('bMainChoke', -46, -11.5, ['choke']);
L('asWDoor', 'bLob1', 'bLob2', 'bLob3', 'bAl1', 'bAl2', 'bAl3', 'bBend1', 'bBend2', 'bMainChoke');
L('bLob1', 'bLob3');
// B Site
N('bEntry', -46, -7); N('bFront', -40, -6, ['cover']); N('bWest', -51, 4, ['cover']);
N('bP1', -42, 0, ['siteB']); N('bP2', -36, 0, ['siteB']); N('bP3', -42, 6, ['siteB']); N('bP4', -36, 6, ['siteB', 'cover']);
N('bBack', -39, 12, ['siteB']); N('bLinkIn', -27, 2.5);
N('bStairBot', -30, 1, ['stairs']); N('bStairTop', -30, 9.5, ['platform', 'stairs'], TOWER_Y); N('bTower', -28, 13, ['platform'], TOWER_Y);
N('bGardenChoke', -42, 16.5, ['choke']);
L('bMainChoke', 'bEntry', 'bFront', 'bP1', 'bP3', 'bBack', 'bGardenChoke');
L('bP1', 'bP2', 'bP4', 'bP3'); L('bP4', 'bBack');
L('bEntry', 'bWest', 'bP3');
L('bP2', 'bLinkIn'); L('bLinkIn', 'bStairBot', 'bStairTop', 'bTower'); L('bStairBot', 'bP2');
// B Link
N('bLinkChoke', -24.5, 2.5, ['choke']); N('bLink1', -19, 2.5); N('bLinkMid', -12, 2.5, ['mid']);
L('bLinkIn', 'bLinkChoke', 'bLink1', 'bLinkMid');
// Mid
N('midL1', 0, -37, ['mid']); N('midL2', 0, -30, ['mid']); N('midS', 0, -22, ['mid']);
N('midSW', -9, -20, ['mid']); N('midSE', 9, -20, ['mid']);
N('midW', -10, -8, ['mid', 'cover']); N('midE', 10, -8, ['mid', 'cover']);
N('midNW', -9, 4, ['mid']); N('midNE', 9, 4, ['mid']); N('midN', 0, 6, ['mid']);
N('midTerS', 0, -17.5, ['mid', 'stairs']); N('midTerTop', 0, -8, ['mid', 'platform', 'stairs'], TERRACE_Y); N('midTerN', 0, 1.5, ['mid', 'stairs']);
N('midT1', 0, 14, ['mid']); N('midT2', 0, 21, ['mid']); N('midT3', 0, 29, ['mid']); N('midDefDoor', 0, 37.5, ['mid', 'choke']);
L('asMidDoor', 'midL1', 'midL2', 'midS', 'midTerS', 'midTerTop', 'midTerN', 'midN', 'midT1', 'midT2', 'midT3', 'midDefDoor');
L('midS', 'midSW', 'midW', 'midNW', 'midN', 'midNE', 'midE', 'midSE', 'midS');
L('bLinkMid', 'midNW'); L('bLinkMid', 'midW');
// A Warehouse + A Short
N('aLinkMid', 12, -5.5, ['mid']); N('aLinkDoor', 15, -5.5); N('aWh1', 20, -5.5); N('aWh2', 26, -10, ['cover']);
N('aWh3', 26, 0); N('aShort1', 30.8, -0.5); N('aShort2', 32, 4); N('aShortChoke', 32, 6.5, ['choke']);
L('midE', 'aLinkMid', 'midNE'); L('aLinkMid', 'aLinkDoor', 'aWh1', 'aWh3', 'aShort1', 'aShort2', 'aShortChoke');
L('aWh1', 'aWh2', 'aShort1');
// A Lobby + Quay
N('aLob1', 26, -48); N('aLob2', 36, -47); N('aLob3', 48, -44);
N('aQ1', 51, -36); N('aQ2', 51, -28); N('aQ3', 51, -20, ['cover']); N('aQ4', 51, -12); N('aQ5', 51, -4); N('aQ6', 51, 2);
N('aMainChoke', 51, 6.5, ['choke']);
L('asEDoor', 'aLob1', 'aLob2', 'aLob3', 'aQ1', 'aQ2', 'aQ3', 'aQ4', 'aQ5', 'aQ6', 'aMainChoke');
L('aLob1', 'aLob3');
// A Site
N('aShortIn', 32, 9.5); N('aFrontW', 36, 13); N('aMainIn', 51, 10); N('aFront', 46, 12, ['cover']);
N('aP1', 40, 18, ['siteA']); N('aP2', 46, 18, ['siteA']); N('aP3', 40, 24, ['siteA']); N('aP4', 46, 24, ['siteA', 'cover']);
N('aBack', 42, 30, ['siteA']); N('aWest', 31, 22, ['cover']);
N('aRampBot', 56.5, 8.5, ['stairs']); N('aRampTop', 56.5, 23.5, ['platform', 'stairs'], GANTRY_Y); N('aGantry', 53, 28, ['platform'], GANTRY_Y);
N('aBackChoke', 40, 34.5, ['choke']);
L('aMainChoke', 'aMainIn', 'aFront', 'aP2'); L('aShortChoke', 'aShortIn', 'aFrontW', 'aP1'); L('aFrontW', 'aFront');
L('aP1', 'aP2', 'aP4', 'aP3', 'aP1'); L('aP3', 'aBack'); L('aP4', 'aBack'); L('aBack', 'aBackChoke');
L('aFrontW', 'aWest', 'aBack');
L('aMainIn', 'aRampBot', 'aRampTop', 'aGantry');
// Rotates
N('aRot1', 40, 40); N('aRot2', 30, 43); N('aRot3', 22, 43, ['choke']);
L('aBackChoke', 'aRot1', 'aRot2', 'aRot3');
N('bGar1', -43, 24); N('bGar2', -43, 33, ['cover']); N('bGar3', -40, 43); N('bRot1', -30, 43); N('bRot2', -22, 43, ['choke']);
L('bGardenChoke', 'bGar1', 'bGar2', 'bGar3', 'bRot1', 'bRot2');
// Defender spawn
N('ds', 0, 47, ['defenderSpawn']); N('dsW', -12, 46, ['defenderSpawn']); N('dsE', 12, 46, ['defenderSpawn']);
L('dsW', 'ds', 'dsE'); L('ds', 'midDefDoor'); L('dsW', 'bRot2'); L('dsE', 'aRot3');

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

export const TIDEWATER: MapDef = {
  name: 'Tidewater',
  skyColor: '#f2b48c',
  fogColor: '#e9c7ae',
  bounds: { min: [MIN_X, MIN_Z], max: [MAX_X, MAX_Z] },
  blocks,
  ramps,
  sites: [
    { id: 'A', min: [38, 16], max: [48, 26], y: 0 },
    { id: 'B', min: [-44, -2], max: [-34, 8], y: 0 },
  ],
  spawns: {
    attackers: [[-6, 0, -50], [-3, 0, -50], [0, 0, -50], [3, 0, -50], [6, 0, -50]],
    defenders: [[-6, 0, 48], [-3, 0, 48], [0, 0, 48], [3, 0, 48], [6, 0, 48]],
  },
  labels: [
    { text: 'A', position: [43, 5, 21], color: '#ffd35c', size: 3 },
    { text: 'B', position: [-39, 5, 3], color: '#9be37a', size: 3 },
    { text: 'PLAZA', position: [-9, 4, -14], color: '#fff1d6', size: 2 },
    { text: 'MID STEPS', position: [0, 4, 24], color: '#fff1d6' },
    { text: 'A QUAY', position: [51, 4.5, -24], color: '#ffd35c' },
    { text: 'WAREHOUSE', position: [24, 3.6, -7], color: '#ffd35c', size: 1.6 },
    { text: 'A LOBBY', position: [32, 4, -50], color: '#ffd35c' },
    { text: 'GANTRY', position: [54, 6, 28], color: '#ffd35c' },
    { text: 'A BACK', position: [42, 4, 41], color: '#9fc2ff' },
    { text: 'B ALLEY', position: [-36, 4, -30], color: '#9be37a' },
    { text: 'B BEND', position: [-44, 4, -15], color: '#9be37a' },
    { text: 'B LOBBY', position: [-32, 4, -50], color: '#9be37a' },
    { text: 'B LINK', position: [-19, 2.8, 2.5], color: '#9be37a', size: 1.6 },
    { text: 'TOWER', position: [-28, 6, 12], color: '#9be37a' },
    { text: 'B GARDEN', position: [-43, 4, 30], color: '#9fc2ff' },
    { text: 'ATTACK', position: [0, 4, -50], color: '#ff8a5c' },
    { text: 'DEFENSE', position: [0, 4, 48], color: '#9fc2ff' },
  ],
  callouts: [
    { name: 'Attacker Spawn', min: [-20, -54], max: [20, -41] },
    { name: 'B Lobby', min: [-42, -54], max: [-20, -40] },
    { name: 'A Lobby', min: [20, -54], max: [44, -40] },
    { name: 'B Alley', min: [-40, -40], max: [-32, -18] },
    { name: 'B Bend', min: [-50, -18], max: [-32, -11] },
    { name: 'B Site', min: [-54, -11], max: [-32, 16] },
    { name: 'B Tower', min: [-32, -11], max: [-25, 16] },
    { name: 'B Link', min: [-25, -1], max: [-14, 6] },
    { name: 'B Garden', min: [-50, 16], max: [-36, 46] },
    { name: 'B Rotate', min: [-36, 40], max: [-18, 46] },
    { name: 'Mid Lower', min: [-4, -41], max: [4, -26] },
    { name: 'Mid Terrace', min: [-5, -16], max: [5, 0] },
    { name: 'Mid Plaza', min: [-14, -26], max: [14, 10] },
    { name: 'Mid Steps', min: [-3, 10], max: [3, 38] },
    { name: 'A Warehouse', min: [14, -16], max: [32, 2] },
    { name: 'A Short', min: [30, 2], max: [34, 7] },
    { name: 'A Quay', min: [44, -48], max: [56, 7] },
    { name: 'A Gantry', min: [50, 10], max: [58, 34] },
    { name: 'A Site', min: [28, 7], max: [58, 34] },
    { name: 'A Back', min: [34, 34], max: [50, 46] },
    { name: 'A Rotate', min: [18, 40], max: [34, 46] },
    { name: 'Defender Spawn', min: [-18, 38], max: [18, 54] },
  ],
  dummies: [
    [-8, 0, -18], [8, 0, -18], [-9, 0, 0], [10, 0, -11],
    [-26, 0, -46], [26, 0, -46],
  ],
  surfaces: { floor: 'slab', wall: 'plaster', boundary: 'cement', cover: 'planks', trim: 'sheet', ceiling: 'slab' },
  props,
  ultOrbs: [[0, TERRACE_Y, -8], [22, 0, -10]],
  nav: buildNav(),
};
