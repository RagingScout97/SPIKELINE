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
import { box, span, type MapBlockDef, type MapDef, type MapRampDef } from '../MapTypes';

const HALF_X = 22, HALF_Z = 30;
const WALL_H = 7;

const C = {
  floor: '#b9b3a8',
  floorAlt: '#a7a196',
  boundary: '#5d6b7e',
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

const blocks: MapBlockDef[] = [
  // Floor (top at y = 0) with a lighter centre strip.
  span(-HALF_X, -HALF_Z, HALF_X, HALF_Z, -0.5, 0.5, C.floor, 'floor'),
  span(-6, -HALF_Z, 6, HALF_Z, -0.49, 0.5, C.floorAlt, 'floor'),
  // Boundary walls.
  span(-HALF_X - 1, -HALF_Z - 1, HALF_X + 1, -HALF_Z, 0, WALL_H, C.boundary, 'boundary'),
  span(-HALF_X - 1, HALF_Z, HALF_X + 1, HALF_Z + 1, 0, WALL_H, C.boundary, 'boundary'),
  span(-HALF_X - 1, -HALF_Z, -HALF_X, HALF_Z, 0, WALL_H, C.boundary, 'boundary'),
  span(HALF_X, -HALF_Z, HALF_X + 1, HALF_Z, 0, WALL_H, C.boundary, 'boundary'),
  // Spawn shields (gaps on both sides).
  ...sym(span(-10, -21, 10, -20, 0, 4, C.southWall, 'wall'), C.northWall),
  ...sym(span(-10, -21.2, 10, -19.8, 4, 0.3, C.trim, 'trim')),
  // Centre block (ramps on its east and west faces lead up to it).
  box(0, 0, 6, 6, 0, 3.5, C.centre, 'wall'),
  // Side-lane dividers.
  ...sym(span(-17, -5, -16, 5, 0, 3, C.divider, 'wall')),
  // Crates: crouch cover (1.2 m) and full cover (2.4 m).
  ...sym(box(-15, -12, 2, 2, 0, 1.2, C.crate, 'cover')),
  ...sym(box(15, -10, 3, 2, 0, 2.4, C.crateAlt, 'cover')),
  ...sym(box(-8, -9, 2, 2, 0, 2.4, C.crate, 'cover')),
  ...sym(box(8, -14, 4, 1, 0, 1.2, C.crateAlt, 'cover')),
  ...sym(box(-4, -16, 2, 2, 0, 1.2, C.crate, 'cover')),
  ...sym(box(-19, 18, 2, 2, 0, 2.4, C.crateAlt, 'cover')),
];

const ramps: MapRampDef[] = [
  { min: [3, -1.5], max: [9, 1.5], axis: 'x', y0: 3.5, y1: 0, baseY: 0, color: C.ramp },
  { min: [-9, -1.5], max: [-3, 1.5], axis: 'x', y0: 0, y1: 3.5, baseY: 0, color: C.ramp },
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
  surfaces: { floor: 'concrete', wall: 'painted', boundary: 'concrete', cover: 'wood' },
  ultOrbs: [],
  nav: [],
};
