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
import { box, span, type MapBlockDef, type MapDef, type MapPropDef, type MapRampDef, type Vec3T } from '../MapTypes';
import type { SurfaceMat } from '../../data/surfaces';
import { generateNav } from '../navgen';
import { propBlocks } from '../propColliders';
import { dressFace, surroundings } from './dressing';
import { shell, sym, symPts, symRamp } from './kit';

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

const props: MapPropDef[] = [];
/** Blocks with one surface material. */
const ms = (bs: MapBlockDef[], mat: SurfaceMat): MapBlockDef[] => bs.map(b => ({ ...b, mat }));
/** Wooden crates with frames. */
const crates = (bs: MapBlockDef[]): MapBlockDef[] => bs.map(b => {
  props.push({ kind: 'crateframe', pos: [(b.min[0] + b.max[0]) / 2, b.min[1], (b.min[2] + b.max[2]) / 2], size: [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]], color: '#8a6440' });
  return { ...b, mat: 'planks' };
});

const blocks: MapBlockDef[] = [
  ...shell(HX, HZ, C.sand, C.stucco).map((b, i) => ({ ...b, mat: (i === 0 ? 'beach' : 'plaster') as SurfaceMat })),
  // Decor: terrace paving round the cabana and two pools (water surface is a prop).
  { ...span(-9, -12, 9, 12, -0.495, 0.5, C.deckTiles, 'floor'), mat: 'paving' },
  ...ms(sym(span(-8, 15, 4, 19, -0.49, 0.5, '#2f8fa0', 'floor')), 'tiles'),
  ...ms(sym(span(-8.4, 14.6, 4.4, 15, -0.492, 0.5, C.poolEdge, 'floor')), 'cement'),
  // Spawn shields (gaps at both ends), coral west / teal east.
  ...ms(sym(span(-21.5, -6, -20.5, 6, 0, 3.2, C.coral, 'wall'), C.teal), 'plaster'),
  ...ms(sym(span(-21.7, -6.2, -20.3, 6.2, 3.2, 0.3, C.stucco, 'trim')), 'cement'),
  // Cabana: walkable roof at 3 m, parapets on the west / east edges.
  { ...span(-6, -4, 6, 4, 0, 3, C.stucco, 'floor'), mat: 'plaster' },
  { ...span(-6, -4.05, 6, -3.95, 2.2, 0.3, C.yellow, 'trim'), mat: 'plaster' },
  { ...span(-6, 3.95, 6, 4.05, 2.2, 0.3, C.yellow, 'trim'), mat: 'plaster' },
  ...ms(sym(span(-6, -4, -5.5, 4, 3, 0.9, C.coral, 'cover'), C.teal), 'plaster'),
  // Huts (solid) with stucco eaves; thatched roofs are props.
  ...ms(sym(span(-16, 8, -9, 14, 0, 4, C.coral, 'wall'), C.teal), 'plaster'),
  ...ms(sym(span(-16.4, 7.6, -8.6, 14.4, 4, 0.4, C.stucco, 'trim')), 'cement'),
  ...ms(sym(span(9, 9, 14, 13, 0, 3.5, C.purple, 'wall')), 'plaster'),
  // Diving decks in the NE / SW corners (2 m) with a rail.
  ...ms(sym(span(18, 14, 28, 22, 0, 2, C.wood, 'floor')), 'planks'),
  ...ms(sym(span(18, 14, 18.4, 18, 2, 1.0, C.yellow, 'cover')), 'sheet'),
  // Cover: planters (with small palms), loungers, crates.
  ...ms(sym(box(-12, 0, 2, 2, 0, 1.2, '#efe8da', 'cover')), 'cement'),
  ...ms(sym(box(-3, 13, 3, 1, 0, 0.7, C.purple, 'cover'), C.yellow), 'plaster'),
  ...crates(sym(box(20, -15, 2, 2, 0, 2.2, C.crate, 'cover'))),
  ...crates(sym(box(11, -17, 2, 2, 0, 1.2, C.crate, 'cover'))),
  ...ms(sym(box(-17, 3.5, 1.4, 3, 0, 1.2, C.yellow, 'cover')), 'plaster'),
  ...crates(sym(box(13, -4, 1.4, 1.4, 0, 1.2, C.crate, 'cover'))),
];

// ---- Dressing (palms collide through their props; the rest is visual).
for (const [x, z] of [[-24, 16], [8, 19.5], [24, -16], [-8, -19.5]] as [number, number][]) props.push({ kind: 'palm', pos: [x, 0, z], scale: 1.1 });
for (const [x, z] of [[-12, 0], [12, 0]] as [number, number][]) {
  props.push({ kind: 'deco', pos: [x, 1.2, z], size: [1.7, 0.04, 1.7], mat: 'cement', color: '#8a6a48' });
  props.push({ kind: 'palm', pos: [x, 1.2, z], scale: 0.6 });
}
for (const [x, z] of [[-2, 15], [2, -15]] as [number, number][]) props.push({ kind: 'water', pos: [x, 0.008, z], size: [12, 0.006, 4], color: '#3ec7c2' });
props.push({ kind: 'parasol', pos: [-0.6, 0, 11.6], color: '#f07a5a' }, { kind: 'parasol', pos: [0.6, 0, -11.6], color: '#22a99b' });
for (const [x, z, w, d] of [[-12.5, 11, 7.8, 6.8], [12.5, -11, 7.8, 6.8], [11.5, 11, 5, 4], [-11.5, -11, 5, 4]] as [number, number, number, number][]) {
  props.push({ kind: 'pagodaroof', pos: [x, z === 11 && x < 0 || z === -11 && x > 0 ? 4.4 : 3.5, z], size: [w, 0, d], color: '#c9a46a', mat: 'planks' });
}
// Boundary: white stucco with teal pilasters and windows.
const WALL = { height: 7, dress: '#22a99b', dressMat: 'plaster' as const, frame: '#1d7f74', windowRate: 0.65 };
dressFace({ alongX: true, plane: -HZ, normal: 1, a: -HX, b: HX, style: WALL }, props);
dressFace({ alongX: true, plane: HZ, normal: -1, a: -HX, b: HX, style: WALL }, props);
dressFace({ alongX: false, plane: -HX, normal: 1, a: -HZ, b: HZ, style: WALL }, props);
dressFace({ alongX: false, plane: HX, normal: -1, a: -HZ, b: HZ, style: WALL }, props);
// Outside: pastel beach houses and palms; to the south a beach and the open sea.
surroundings({
  minX: -HX, maxX: HX, minZ: -HZ, maxZ: HZ, ground: '#d8c8a4', groundMat: 'beach', trees: ['palm', 'palm', 'tree'], skipSides: [0],
  palette: [['plaster', '#f6efe2'], ['plaster', '#f0b49a'], ['plaster', '#9fd8d0'], ['plaster', '#f6dc8a'], ['cement', '#e8e2d4']],
}, props);
props.push({ kind: 'deco', pos: [0, -1.4, -HZ - 13], size: [400, 1.38, 24], mat: 'beach', color: '#f0dcb0' });
props.push({ kind: 'water', pos: [0, -1.6, -HZ - 135], size: [420, 0.6, 220], color: '#2f9fb4' });
for (let x = -60; x <= 60; x += 9) props.push({ kind: 'palm', pos: [x + ((x * 7) % 5), -0.02, -HZ - 6 - ((x * 13) % 4)], scale: 1.5 });
for (const x of [-20, 6, 30]) props.push({ kind: 'parasol', pos: [x, -0.02, -HZ - 14], color: x > 0 ? '#22a99b' : '#f07a5a' });

const ramps: MapRampDef[] = [
  // Cabana: north ramp (top at the roof edge z = 4), south ramp mirrored.
  ...symRamp({ min: [-1.5, 4], max: [1.5, 10], axis: 'z', y0: 3, y1: 0, baseY: 0, color: C.ramp, mat: 'planks' }),
  // NE diving deck: ramp from the south (z 8 → 14).
  ...symRamp({ min: [18.5, 8], max: [21.5, 14], axis: 'z', y0: 0, y1: 2, baseY: 0, color: C.ramp, mat: 'planks' }),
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
  surfaces: { floor: 'paving', wall: 'plaster', boundary: 'plaster', cover: 'planks' },
  props,
  ultOrbs: [],
  nav: generateNav([...blocks, ...propBlocks({ props })], ramps, { min: [-HX, -HZ], max: [HX, HZ] }, {
    step: 2,
    tagZones: [
      { tag: 'attackerSpawn', min: [-28, -10], max: [-21, 10] },
      { tag: 'defenderSpawn', min: [21, -10], max: [28, 10] },
      { tag: 'mid', min: [-6, -4], max: [6, 4] },
    ],
  }),
};
