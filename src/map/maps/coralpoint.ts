/**
 * CORALPOINT — a small deathmatch map (56 m × 44 m): a sunny beach-club
 * terrace. Coral-red west quarter vs teal east quarter, point-symmetric.
 *
 * Layout (top-down, +X east, +Z north):
 *
 *   W hut ── north lane (pool, loungers, palms) ── NE diving deck (2 m, ramp from the south)
 *   West spawn │        Cabana roof (3 m, ramps N + S, parapets)        │ East spawn
 *   SW diving deck (2 m, ramp from the north) ── south lane ── E hut
 *
 * The cabana is the high ground in the middle; the two lanes around it are
 * short and broken up by huts, planters and crates. No spike sites.
 */
import { box, span, type MapBlockDef, type MapDef, type MapRampDef, type Vec3T } from '../MapTypes';
import { generateNav } from '../navgen';
import { shell, sym, symAll, symPts, symRamp } from './kit';

const HX = 28, HZ = 22;

const C = {
  sand: '#f1dcaa',
  deckTiles: '#e8c98f',
  pool: '#3ec7c2',
  poolEdge: '#f7f3ea',
  boundary: '#2f6f8f',
  coral: '#f07a5a',
  teal: '#22a99b',
  stucco: '#f6efe2',
  yellow: '#ffc93c',
  purple: '#9b6bd3',
  palm: '#3fa34d',
  trunk: '#8a5a3b',
  crate: '#c98b4a',
  ramp: '#e2b363',
  wood: '#b07a4f',
};

/** Palm tree: trunk + canopy (canopy overhead, out of jump reach). */
const palm = (x: number, z: number): MapBlockDef[] => [
  box(x, z, 0.5, 0.5, 0, 4.2, C.trunk, 'wall'),
  box(x, z, 3.2, 3.2, 4.2, 0.5, C.palm, 'trim'),
];

const blocks: MapBlockDef[] = [
  ...shell(HX, HZ, C.sand, C.boundary),
  // Decor: terrace tiles round the cabana and two shallow-looking pools.
  span(-9, -12, 9, 12, -0.495, 0.5, C.deckTiles, 'floor'),
  ...sym(span(-8, 15, 4, 19, -0.49, 0.5, C.pool, 'floor')),
  ...sym(span(-8.4, 14.6, 4.4, 15, -0.492, 0.5, C.poolEdge, 'floor')),
  // Spawn shields (gaps at both ends), coral west / teal east.
  ...sym(span(-21.5, -6, -20.5, 6, 0, 3.2, C.coral, 'wall'), C.teal),
  ...sym(span(-21.7, -6.2, -20.3, 6.2, 3.2, 0.3, C.stucco, 'trim')),
  // Cabana: walkable roof at 3 m, parapets on the west / east edges.
  span(-6, -4, 6, 4, 0, 3, C.stucco, 'floor'),
  span(-6, -4.05, 6, -3.95, 2.2, 0.3, C.yellow, 'trim'),
  span(-6, 3.95, 6, 4.05, 2.2, 0.3, C.yellow, 'trim'),
  ...sym(span(-6, -4, -5.5, 4, 3, 0.9, C.coral, 'cover'), C.teal),
  // Huts (solid) with flat stucco roofs.
  ...sym(span(-16, 8, -9, 14, 0, 4, C.coral, 'wall'), C.teal),
  ...sym(span(-16.4, 7.6, -8.6, 14.4, 4, 0.4, C.stucco, 'trim')),
  ...sym(span(9, 9, 14, 13, 0, 3.5, C.purple, 'wall')),
  // Diving decks in the NE / SW corners (2 m) with a rail.
  ...sym(span(18, 14, 28, 22, 0, 2, C.wood, 'floor')),
  ...sym(span(18, 14, 18.4, 18, 2, 1.0, C.yellow, 'cover')),
  // Cover: planters, loungers, crates.
  ...sym(box(-12, 0, 2, 2, 0, 1.2, C.palm, 'cover')),
  ...sym(box(-3, 13, 3, 1, 0, 0.7, C.purple, 'cover'), C.yellow),
  ...sym(box(20, -15, 2, 2, 0, 2.2, C.crate, 'cover')),
  ...sym(box(11, -17, 2, 2, 0, 1.2, C.crate, 'cover')),
  ...sym(box(-17, 3.5, 1.4, 3, 0, 1.2, C.yellow, 'cover')),
  ...sym(box(13, -4, 1.4, 1.4, 0, 1.2, C.crate, 'cover')),
  ...symAll([...palm(-24, 16), ...palm(8, 19.5)]),
];

const ramps: MapRampDef[] = [
  // Cabana: north ramp (top at the roof edge z = 4), south ramp mirrored.
  ...symRamp({ min: [-1.5, 4], max: [1.5, 10], axis: 'z', y0: 3, y1: 0, baseY: 0, color: C.ramp }),
  // NE diving deck: ramp from the south (z 8 → 14).
  ...symRamp({ min: [18.5, 8], max: [21.5, 14], axis: 'z', y0: 0, y1: 2, baseY: 0, color: C.ramp }),
];

const WEST: Vec3T[] = [[-25, 0, -4], [-25, 0, 0], [-25, 0, 4], [-24, 0, -8.5], [-24, 0, 8.5]];
const EAST: Vec3T[] = WEST.map(p => [-p[0], p[1], -p[2]]);
const SPAWNS: Vec3T[] = [
  ...WEST, ...EAST,
  ...symPts([[-3, 3, 0], [-6, 0, 18], [23, 2, 18], [-12, 0, -6], [-20, 0, 12], [6, 0, -10]]),
];

export const CORALPOINT: MapDef = {
  name: 'Coralpoint',
  skyColor: '#8fd6f2',
  fogColor: '#c6ecf4',
  bounds: { min: [-HX, -HZ], max: [HX, HZ] },
  blocks,
  ramps,
  sites: [],
  spawns: { attackers: WEST, defenders: EAST },
  dmSpawns: SPAWNS,
  labels: [
    { text: 'CABANA', position: [0, 5.6, 0], color: '#fff3c4', size: 1.6 },
    { text: 'DIVE DECK', position: [23, 4.6, 18], color: '#c9fff6', size: 1.3 },
    { text: 'DIVE DECK', position: [-23, 4.6, -18], color: '#ffd6c9', size: 1.3 },
  ],
  callouts: [
    { name: 'West Spawn', min: [-28, -22], max: [-20, 22] },
    { name: 'East Spawn', min: [20, -22], max: [28, 22] },
    { name: 'Cabana', min: [-6, -4], max: [6, 4] },
    { name: 'North Pool', min: [-20, 4], max: [20, 22] },
    { name: 'South Pool', min: [-20, -22], max: [20, -4] },
  ],
  dummies: [[-8, 0, 6], [8, 0, -6], [0, 3, 0], [-14, 0, 18], [14, 0, -18], [16, 0, 4]],
  surfaces: { floor: 'tiles', wall: 'painted', boundary: 'painted', cover: 'wood' },
  ultOrbs: [],
  nav: generateNav(blocks, ramps, { min: [-HX, -HZ], max: [HX, HZ] }, {
    step: 2,
    tagZones: [
      { tag: 'attackerSpawn', min: [-28, -10], max: [-21, 10] },
      { tag: 'defenderSpawn', min: [21, -10], max: [28, 10] },
      { tag: 'mid', min: [-6, -4], max: [6, 4] },
    ],
  }),
};
