/**
 * SKYDECK — a compact rooftop terrace (36 m × 44 m) for 1v1 / 2v1 team rooms
 * and small free-for-alls. Point-symmetric: every piece at (x, z) has a twin
 * at (−x, −z).
 *
 * Layout (top-down, +X east, +Z north):
 *
 *   North spawn  — brick stair-hut screen
 *   timber deck (east, raised 1.8 m) · HVAC units · skylights · crates
 *   centre lift house (3.2 m) with ramps east and west — the high ground
 *   timber deck (west, raised 1.8 m) · planter trees
 *   South spawn  — brick stair-hut screen
 *
 * The roof edge is a 1.1 m parapet with a glass windscreen above it, so the
 * skyline stays visible while nobody can step off.
 */
import { box, span, type MapBlockDef, type MapDef, type MapPropDef, type MapRampDef, type Vec3T } from '../MapTypes';
import { generateNav } from '../navgen';
import { propBlocks } from '../propColliders';
import { surroundings } from './dressing';
import { sym, symAll, symPts, symRamp } from './kit';

const HX = 18, HZ = 22;
const PARAPET = 1.1, SCREEN_TOP = 6;

const C = {
  roof: '#b8b4ac',
  walk: '#9f9a90',
  parapet: '#cfc8ba',
  glass: '#bfe3f2',
  brickS: '#b0644c',
  brickN: '#5e7fa6',
  hvac: '#a3aab0',
  hvacAlt: '#8b9399',
  grille: '#2f3439',
  skylight: '#6f7a84',
  liftHouse: '#e1d7c4',
  deck: '#9a6b45',
  crate: '#a8743c',
  planter: '#8d8a82',
  ramp: '#7d858c',
};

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

/** An HVAC unit pair: corrugated box with a dark fan grille on top. */
function hvac(b: MapBlockDef): MapBlockDef[] {
  const pair = sym({ ...b, mat: 'sheet' });
  for (const c of pair) {
    const w = c.max[0] - c.min[0], d = c.max[2] - c.min[2];
    props.push({ kind: 'deco', pos: [(c.min[0] + c.max[0]) / 2, c.max[1], (c.min[2] + c.max[2]) / 2],
      size: [w * 0.7, 0.08, d * 0.7], mat: 'tread', color: C.grille });
  }
  return pair;
}

const blocks: MapBlockDef[] = [
  // Roof slab (top at y = 0) with a paved walkway down the middle.
  span(-HX, -HZ, HX, HZ, -0.5, 0.5, C.roof, 'floor'),
  { ...span(-2.5, -HZ, 2.5, HZ, -0.49, 0.5, C.walk, 'floor'), mat: 'paving' },
  // Parapet (solid, 1.1 m) and glass windscreen above it.
  span(-HX - 1, -HZ - 1, HX + 1, -HZ, 0, PARAPET, C.parapet, 'boundary'),
  span(-HX - 1, HZ, HX + 1, HZ + 1, 0, PARAPET, C.parapet, 'boundary'),
  span(-HX - 1, -HZ, -HX, HZ, 0, PARAPET, C.parapet, 'boundary'),
  span(HX, -HZ, HX + 1, HZ, 0, PARAPET, C.parapet, 'boundary'),
  span(-HX - 0.6, -HZ - 0.6, HX + 0.6, -HZ - 0.4, PARAPET, SCREEN_TOP - PARAPET, C.glass, 'glass'),
  span(-HX - 0.6, HZ + 0.4, HX + 0.6, HZ + 0.6, PARAPET, SCREEN_TOP - PARAPET, C.glass, 'glass'),
  span(-HX - 0.6, -HZ, -HX - 0.4, HZ, PARAPET, SCREEN_TOP - PARAPET, C.glass, 'glass'),
  span(HX + 0.4, -HZ, HX + 0.6, HZ, PARAPET, SCREEN_TOP - PARAPET, C.glass, 'glass'),
  // Spawn screens: brick stair-hut walls with gaps at both ends.
  ...sym({ ...span(-6, -17, 6, -16, 0, 2.6, C.brickS, 'wall'), mat: 'brickwork' }, C.brickN),
  // Centre lift house — the high ground (ramps east and west).
  { ...box(0, 0, 5, 5, 0, 3.2, C.liftHouse, 'floor'), mat: 'plaster' },
  // Raised timber decks along the west (south half) and east (north half) edges.
  ...sym({ ...span(-HX, -8, -14.5, 4, 0, 1.8, C.deck, 'floor'), mat: 'planks' }),
  // HVAC units: crouch cover and full cover.
  ...hvac(box(-9, -10, 2.6, 1.8, 0, 1.5, C.hvac, 'cover')),
  ...hvac(box(9, -7, 1.8, 3, 0, 2.4, C.hvacAlt, 'cover')),
  // Skylights: low crouch cover.
  ...sym({ ...box(-3, -9, 3, 2, 0, 0.9, C.skylight, 'cover'), mat: 'sheet' }),
  // Planters (tree on top) and crates.
  ...symAll([{ ...box(13, -14, 2, 2, 0, 0.55, C.planter, 'cover'), mat: 'cement' }]),
  ...crate(box(4, -13, 2, 2, 0, 1.2, C.crate, 'cover')),
  ...crate(box(-10, -15, 2, 2, 0, 2.4, C.crate, 'cover')),
];

const ramps: MapRampDef[] = [
  // Lift house: east ramp falls toward +x, west ramp (mirror) rises toward it.
  ...symRamp({ min: [2.5, -1.25], max: [8.5, 1.25], axis: 'x', y0: 3.2, y1: 0, baseY: 0, color: C.ramp, mat: 'tread' }),
  // West deck ramp from the south (z −14 → −8); the east deck's mirror comes down to the north.
  ...symRamp({ min: [-HX, -14], max: [-14.5, -8], axis: 'z', y0: 0, y1: 1.8, baseY: 0, color: C.ramp, mat: 'planks' }),
];

// ---- Dressing (visual only).
// Skylight glazing, planter trees, windscreen posts, a rooftop lamp in each corner.
for (const [x, z] of [[-3, -9], [3, 9]] as [number, number][]) {
  props.push({ kind: 'deco', pos: [x, 0.9, z], size: [2.6, 0.06, 1.6], mat: 'plain', color: '#9fd4ea' });
}
for (const [x, z] of [[13, -14], [-13, 14]] as [number, number][]) {
  props.push({ kind: 'tree', pos: [x, 0.55, z], scale: 0.7 });
}
for (let x = -HX; x <= HX; x += 4.5) {
  for (const z of [-HZ - 0.5, HZ + 0.5]) props.push({ kind: 'deco', pos: [x, PARAPET, z], size: [0.14, SCREEN_TOP - PARAPET, 0.14], mat: 'sheet', color: '#5b6670' });
}
for (let z = -HZ; z <= HZ; z += 4.4) {
  for (const x of [-HX - 0.5, HX + 0.5]) props.push({ kind: 'deco', pos: [x, PARAPET, z], size: [0.14, SCREEN_TOP - PARAPET, 0.14], mat: 'sheet', color: '#5b6670' });
}
// Parapet coping and a steel rail along the deck edges.
for (const [x0, x1, z0, z1] of [[-HX - 1, HX + 1, -HZ - 1.05, -HZ + 0.05], [-HX - 1, HX + 1, HZ - 0.05, HZ + 1.05],
  [-HX - 1.05, -HX + 0.05, -HZ, HZ], [HX - 0.05, HX + 1.05, -HZ, HZ]] as [number, number, number, number][]) {
  props.push({ kind: 'deco', pos: [(x0 + x1) / 2, PARAPET, (z0 + z1) / 2], size: [x1 - x0, 0.12, z1 - z0], mat: 'cement', color: '#e8e2d6' });
}
for (const s of [1, -1]) {
  props.push({ kind: 'deco', pos: [-14.6 * s, 1.8, -2 * s], size: [0.08, 0.9, 12], mat: 'sheet', color: '#3f474e' });
}
for (const [x, z] of [[-16.5, -20.5], [16.5, 20.5]] as [number, number][]) {
  props.push({ kind: 'lamp', pos: [x, 0, z] });
}
// Lift house trim and a rooftop sign frame on it.
props.push({ kind: 'deco', pos: [0, 3.2, 0], size: [5.3, 0.2, 5.3], mat: 'cement', color: '#bcb3a3' });
// Outside: 24 m up over a downtown street — lower roofs to look down on, towers above.
surroundings({
  minX: -HX, maxX: HX, minZ: -HZ, maxZ: HZ, ground: '#6f6c66', groundMat: 'asphalt', trees: [], elevated: 24,
  palette: [['plaster', '#d8cdb8'], ['cement', '#c9c2b4'], ['brickwork', '#9c5e48'], ['sheet', '#6c7c8c'], ['plaster', '#e0d4bc'], ['cement', '#8f949a']],
}, props);

const SOUTH: Vec3T[] = [[-4, 0, -20], [0, 0, -20.5], [4, 0, -20], [-9, 0, -19.5], [9, 0, -19.5]];
const NORTH: Vec3T[] = SOUTH.map(p => [-p[0], p[1], -p[2]]);
const SPAWNS: Vec3T[] = [
  ...SOUTH, ...NORTH,
  ...symPts([[-16, 1.8, -2], [-7, 0, -4], [6, 0, -10], [13, 0, -4], [-14, 0, -18]]),
];

export const SKYDECK: MapDef = {
  name: 'Skydeck',
  skyColor: '#9cc4e4',
  fogColor: '#c6d8e6',
  bounds: { min: [-HX, -HZ], max: [HX, HZ] },
  blocks,
  ramps,
  sites: [],
  spawns: { attackers: SOUTH, defenders: NORTH },
  dmSpawns: SPAWNS,
  labels: [],
  callouts: [
    { name: 'South Stairs', min: [-HX, -HZ], max: [HX, -16] },
    { name: 'North Stairs', min: [-HX, 16], max: [HX, HZ] },
    { name: 'Lift', min: [-2.5, -2.5], max: [2.5, 2.5] },
    { name: 'West Deck', min: [-HX, -8], max: [-14.5, 4] },
    { name: 'East Deck', min: [14.5, -4], max: [HX, 8] },
    { name: 'Vents', min: [-HX, -16], max: [HX, 16] },
  ],
  dummies: [[-6, 0, -6], [6, 0, 6], [-12, 0, 8], [12, 0, -8], [-16, 1.8, 0], [8, 0, 14]],
  surfaces: { floor: 'slab', wall: 'brickwork', boundary: 'cement', cover: 'sheet', trim: 'sheet', ceiling: 'slab' },
  props,
  ultOrbs: [],
  nav: generateNav([...blocks, ...propBlocks({ props })], ramps, { min: [-HX, -HZ], max: [HX, HZ] }, {
    step: 2,
    tagZones: [
      { tag: 'attackerSpawn', min: [-10, -HZ], max: [10, -17] },
      { tag: 'defenderSpawn', min: [-10, 17], max: [10, HZ] },
      { tag: 'mid', min: [-2.5, -2.5], max: [2.5, 2.5] },
    ],
  }),
};
