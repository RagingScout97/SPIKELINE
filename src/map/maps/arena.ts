/**
 * CRUCIBLE — a small, point-symmetric 1v1 duel arena (44 m × 60 m), also used
 * as the training range.
 *
 * Layout (top-down, +X east, +Z north). Every piece of cover at (x, z) has a
 * twin at (−x, −z), so neither spawn has an advantage.
 *
 *   North spawn (guest)  — shield wall with side gaps
 *   cover crates · side-lane dividers · raised centre block with two ramps
 *   South spawn (host)   — shield wall with side gaps
 *
 * The centre block (3.5 m) breaks the spawn-to-spawn sightline; its ramps give
 * a high-ground option that the spawn shields (4 m) stop from seeing spawn.
 */
import { box, span, type MapBlockDef, type MapDef, type MapPropDef, type MapRampDef } from '../MapTypes';
import { dressFace, surroundings } from './dressing';

const HALF_X = 22, HALF_Z = 30;
const WALL_H = 7;

const C = {
  floor: '#c4beb2',
  floorAlt: '#b0aa9e',
  boundary: '#b9b0a2',
  trim: '#38424f',
  southWall: '#c0583f',
  northWall: '#3f72b8',
  centre: '#6f5c9f',
  crate: '#a8743c',
  crateAlt: '#7d8a5a',
  divider: '#8a8f99',
  ramp: '#9a90b8',
};

/** A block plus its point-mirror (x, z) → (−x, −z). */
function sym(b: MapBlockDef, mirrorColor = b.color): MapBlockDef[] {
  return [b, { ...b, color: mirrorColor, min: [-b.max[0], b.min[1], -b.max[2]], max: [-b.min[0], b.max[1], -b.min[2]] }];
}

const props: MapPropDef[] = [];

/** A wooden crate pair (point-mirrored) with corner frames. */
function crate(b: MapBlockDef): MapBlockDef[] {
  const pair = sym({ ...b, mat: 'planks' });
  for (const c of pair) {
    props.push({ kind: 'crateframe', pos: [(c.min[0] + c.max[0]) / 2, c.min[1], (c.min[2] + c.max[2]) / 2],
      size: [c.max[0] - c.min[0], c.max[1] - c.min[1], c.max[2] - c.min[2]], color: '#6e4a30' });
  }
  return pair;
}

const blocks: MapBlockDef[] = [
  // Floor (top at y = 0) with a lighter centre strip.
  span(-HALF_X, -HALF_Z, HALF_X, HALF_Z, -0.5, 0.5, C.floor, 'floor'),
  { ...span(-6, -HALF_Z, 6, HALF_Z, -0.49, 0.5, C.floorAlt, 'floor'), mat: 'paving' },
  // Boundary walls.
  span(-HALF_X - 1, -HALF_Z - 1, HALF_X + 1, -HALF_Z, 0, WALL_H, C.boundary, 'boundary'),
  span(-HALF_X - 1, HALF_Z, HALF_X + 1, HALF_Z + 1, 0, WALL_H, C.boundary, 'boundary'),
  span(-HALF_X - 1, -HALF_Z, -HALF_X, HALF_Z, 0, WALL_H, C.boundary, 'boundary'),
  span(HALF_X, -HALF_Z, HALF_X + 1, HALF_Z, 0, WALL_H, C.boundary, 'boundary'),
  // Spawn shields (gaps on both sides).
  ...sym({ ...span(-10, -21, 10, -20, 0, 4, C.southWall, 'wall'), mat: 'brickwork' }, C.northWall),
  ...sym(span(-10, -21.2, 10, -19.8, 4, 0.3, C.trim, 'trim')),
  // Centre block (ramps on its east and west faces lead up to it).
  { ...box(0, 0, 6, 6, 0, 3.5, C.centre, 'wall'), mat: 'cement' },
  // Side-lane dividers.
  ...sym({ ...span(-17, -5, -16, 5, 0, 3, C.divider, 'wall'), mat: 'sheet' }),
  // Crates: crouch cover (1.2 m) and full cover (2.4 m).
  ...crate(box(-15, -12, 2, 2, 0, 1.2, C.crate, 'cover')),
  ...sym({ ...box(15, -10, 3, 2, 0, 2.4, C.crateAlt, 'cover'), mat: 'sheet' }),
  ...crate(box(-8, -9, 2, 2, 0, 2.4, C.crate, 'cover')),
  ...sym({ ...box(8, -14, 4, 1, 0, 1.2, C.crateAlt, 'cover'), mat: 'sheet' }),
  ...crate(box(-4, -16, 2, 2, 0, 1.2, C.crate, 'cover')),
  ...sym({ ...box(-19, 18, 2, 2, 0, 2.4, C.crateAlt, 'cover'), mat: 'sheet' }),
];

// ---- Dressing (visual only): a sports-hall shell with pilasters and windows,
// floodlight posts in the corners, a skyline outside.
const WALL = { height: WALL_H, dress: '#d8d0c2', dressMat: 'cement' as const, frame: '#3b4654', windowRate: 0.6 };
dressFace({ alongX: true, plane: -HALF_Z, normal: 1, a: -HALF_X, b: HALF_X, style: WALL }, props);
dressFace({ alongX: true, plane: HALF_Z, normal: -1, a: -HALF_X, b: HALF_X, style: WALL }, props);
dressFace({ alongX: false, plane: -HALF_X, normal: 1, a: -HALF_Z, b: HALF_Z, style: WALL }, props);
dressFace({ alongX: false, plane: HALF_X, normal: -1, a: -HALF_Z, b: HALF_Z, style: WALL }, props);
// Painted bands on the spawn shields' tops and the centre block's lip.
props.push({ kind: 'deco', pos: [0, 3.5, 0], size: [6.3, 0.18, 6.3], mat: 'sheet', color: '#4d3f78' });
surroundings({
  minX: -HALF_X, maxX: HALF_X, minZ: -HALF_Z, maxZ: HALF_Z, ground: '#8f8a80', trees: ['tree', 'pine'],
  palette: [['brickwork', '#a8664e'], ['cement', '#c9c2b4'], ['plaster', '#e2d6bf'], ['sheet', '#6f7f8f']],
}, props);

const ramps: MapRampDef[] = [
  { min: [3, -1.5], max: [9, 1.5], axis: 'x', y0: 3.5, y1: 0, baseY: 0, color: C.ramp, mat: 'tread' },
  { min: [-9, -1.5], max: [-3, 1.5], axis: 'x', y0: 0, y1: 3.5, baseY: 0, color: C.ramp, mat: 'tread' },
];

export const ARENA: MapDef = {
  name: 'Crucible',
  skyColor: '#a9cfe8',
  fogColor: '#cddbe6',
  bounds: { min: [-HALF_X, -HALF_Z], max: [HALF_X, HALF_Z] },
  blocks,
  ramps,
  sites: [],
  spawns: {
    // South (host / training) and north (guest).
    attackers: [[0, 0, -26], [-4, 0, -26], [4, 0, -26]],
    defenders: [[0, 0, 26], [4, 0, 26], [-4, 0, 26]],
  },
  labels: [
    { text: 'CRUCIBLE', position: [0, 5.5, 0], color: '#d9c9ff', size: 1.6 },
    { text: 'SOUTH', position: [0, 5, -20.5], color: '#ff8a6a', size: 1.4 },
    { text: 'NORTH', position: [0, 5, 20.5], color: '#8fc4ff', size: 1.4 },
  ],
  callouts: [
    { name: 'South Spawn', min: [-22, -30], max: [22, -20] },
    { name: 'North Spawn', min: [-22, 20], max: [22, 30] },
    { name: 'West Lane', min: [-22, -20], max: [-16, 20] },
    { name: 'East Lane', min: [16, -20], max: [22, 20] },
    { name: 'Centre', min: [-16, -20], max: [16, 20] },
  ],
  // Training targets at a spread of ranges from the south spawn.
  dummies: [
    [-12, 0, -2], [12, 0, 4], [-6, 0, 12], [10, 0, 16], [-14, 0, 24], [14, 0, 24],
  ],
  surfaces: { floor: 'slab', wall: 'plaster', boundary: 'plaster', cover: 'planks', trim: 'sheet', ceiling: 'slab' },
  props,
  ultOrbs: [],
  nav: [],
};
