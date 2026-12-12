/**
 * LANTERNYARD — a small deathmatch map (48 m × 48 m): a lantern-lit night
 * market courtyard at dusk. Lacquer-red south quarter vs jade north quarter,
 * point-symmetric so neither TDM side is favoured.
 *
 * Layout (top-down, +X east, +Z north):
 *
 *   North spawn court (jade screen wall with side gaps)
 *   tea-house deck (east, 2.4 m, ramp from the north)   market stalls
 *   ── Pagoda (centre, 1.4 m platform, ramps east + west, roofed) ──
 *   market stalls   tea-house deck (west, 2.4 m, ramp from the south)
 *   South spawn court (red screen wall with side gaps)
 *
 * Tight lanes: the stall walls split each half into a side alley and the
 * courtyard; the pagoda breaks the spawn-to-spawn sightline. No spike sites.
 */
import { box, span, type MapBlockDef, type MapDef, type MapPropDef, type MapRampDef, type Vec3T } from '../MapTypes';
import type { SurfaceMat } from '../../data/surfaces';
import { generateNav } from '../navgen';
import { propBlocks } from '../propColliders';
import { dressFace, surroundings } from './dressing';
import { shell, sym, symAll, symPts, symRamp } from './kit';

const HX = 24, HZ = 24;

const C = {
  floor: '#d6c3a2',
  tiles: '#c4a47a',
  boundary: '#d8786a',
  red: '#e0685a',
  jade: '#4fb092',
  gold: '#e7b43c',
  wood: '#8a5a3b',
  woodTop: '#a8754e',
  pagoda: '#d0584c',
  roof: '#3a2a3f',
  stall: '#d9783a',
  stallAlt: '#4fa3a5',
  crate: '#9c6b3c',
  lantern: '#ffcf4d',
  lanternAlt: '#ff6f61',
  ramp: '#b98c5d',
};

const props: MapPropDef[] = [];

/** A block with a surface material. */
const m = (b: MapBlockDef, mat: SurfaceMat): MapBlockDef => ({ ...b, mat });
/** Blocks with one surface material. */
const ms = (bs: MapBlockDef[], mat: SurfaceMat): MapBlockDef[] => bs.map(b => m(b, mat));

/** Lantern post: dark timber pole + lantern box on top, dressed as a glowing paper lantern. */
const lantern = (x: number, z: number, glow: string): MapBlockDef[] => {
  props.push({ kind: 'lanternglow', pos: [x, 3.6, z], size: [1.0, 0.9, 1.0], color: glow });
  return [m(box(x, z, 0.5, 0.5, 0, 3.6, '#4a3226', 'wall'), 'planks'), m(box(x, z, 1.0, 1.0, 3.6, 0.9, glow, 'trim'), 'sheet')];
};

/** A market stall box: painted timber with a striped awning above. */
const stall = (b: MapBlockDef, awning: string): MapBlockDef => {
  const w = b.max[0] - b.min[0], d = b.max[2] - b.min[2], h = b.max[1] - b.min[1];
  props.push({ kind: 'awning', pos: [(b.min[0] + b.max[0]) / 2, 0, (b.min[2] + b.max[2]) / 2], size: [w, h, d], color: awning });
  return m(b, 'planks');
};
/** A wooden crate with a frame. */
const crate = (b: MapBlockDef): MapBlockDef => {
  props.push({ kind: 'crateframe', pos: [(b.min[0] + b.max[0]) / 2, b.min[1], (b.min[2] + b.max[2]) / 2], size: [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]], color: '#6e4a30' });
  return m(b, 'planks');
};

const blocks: MapBlockDef[] = [
  ...shell(HX, HZ, C.floor, C.boundary).map((b, i) => m(b, i === 0 ? 'paving' : 'plaster')),
  // Courtyard flagstones (decor, a few mm above the slab).
  m(span(-11, -11, 11, 11, -0.495, 0.5, C.tiles, 'floor'), 'slab'),
  // Spawn screens (side gaps), red south / jade north, with gold caps.
  ...ms(sym(span(-7, -17.5, 7, -16.5, 0, 3.2, C.red, 'wall'), C.jade), 'plaster'),
  ...ms(sym(span(-7.2, -17.7, 7.2, -16.3, 3.2, 0.3, C.gold, 'trim')), 'sheet'),
  // Central pagoda: raised platform, corner pillars, roof.
  m(box(0, 0, 8, 8, 0, 1.4, C.pagoda, 'floor'), 'planks'),
  ...ms(symAll([box(-3.5, -3.5, 0.6, 0.6, 1.4, 3.0, C.pagoda, 'wall'), box(3.5, -3.5, 0.6, 0.6, 1.4, 3.0, C.pagoda, 'wall')]), 'plaster'),
  ...ms(sym(span(-2.5, 3.3, 2.5, 3.8, 1.4, 1.0, C.woodTop, 'cover')), 'planks'),
  m(span(-4.8, -4.8, 4.8, 4.8, 4.4, 0.4, '#5a3a2a', 'ceiling'), 'planks'),
  m(span(-3.2, -3.2, 3.2, 3.2, 4.8, 0.6, C.red, 'trim'), 'plaster'),
  // Tea-house decks along the west / east walls (2.4 m), with a rail.
  ...ms(sym(span(-24, -5, -19, 7, 0, 2.4, C.wood, 'floor')), 'planks'),
  ...ms(sym(span(-19.4, -1, -19, 7, 2.4, 1.0, C.gold, 'cover')), 'sheet'),
  ...ms(sym(span(-24, 7, -19, 7.4, 2.4, 2.6, C.red, 'wall'), C.jade), 'plaster'),
  // Stall walls: split each half into side alley + courtyard.
  ...ms(sym(span(-16, -11, -10, -10, 0, 3, C.red, 'wall'), C.jade), 'plaster'),
  ...ms(sym(span(10, -12.5, 11, -6, 0, 3, C.stallAlt, 'wall'), C.stall), 'plaster'),
  ...ms(sym(span(-16.2, -11.2, -9.8, -9.8, 3, 0.25, C.gold, 'trim')), 'sheet'),
  // Market stalls & crates (crouch cover 1.2 m, full cover 2.2 m).
  ...sym(box(-13, -6, 2, 2, 0, 1.2, C.stall, 'cover'), C.stallAlt).map((b, i) => stall(b, i ? '#2f8f74' : '#c8423a')),
  ...sym(box(-6, -12.5, 3, 1.2, 0, 1.2, C.crate, 'cover')).map(crate),
  ...sym(box(6, -8, 2, 2, 0, 2.2, C.stallAlt, 'cover'), C.stall).map(b => m(b, 'plaster')),
  ...sym(box(14.5, -15, 2, 2, 0, 1.2, C.crate, 'cover')).map(crate),
  ...sym(box(-15, -20, 2, 2, 0, 1.2, C.crate, 'cover')).map(crate),
  ...sym(box(17, -20.5, 3, 1.4, 0, 2.2, C.stall, 'cover'), C.stallAlt).map(b => m(b, 'plaster')),
  ...sym(box(-2, 8.5, 1.4, 1.4, 0, 1.2, C.crate, 'cover')).map(crate),
  // Lantern posts.
  ...lantern(-10, 0, C.lantern), ...lantern(10, 0, C.lanternAlt),
  ...lantern(-8, -15, C.lanternAlt), ...lantern(8, 15, C.lantern),
  ...lantern(0, -11.5, C.lantern), ...lantern(0, 11.5, C.lanternAlt),
];

const ramps: MapRampDef[] = [
  // Pagoda: west ramp rises toward +x, east ramp (mirror) toward −x.
  ...symRamp({ min: [-8, -1.5], max: [-4, 1.5], axis: 'x', y0: 0, y1: 1.4, baseY: 0, color: C.ramp, mat: 'planks' }),
  // West deck ramp from the south (z −12 → −5), east deck ramp from the north.
  ...symRamp({ min: [-24, -12], max: [-20, -5], axis: 'z', y0: 0, y1: 2.4, baseY: 0, color: C.ramp, mat: 'planks' }),
];

// ---- Dressing (visual only).
// Pagoda roof over the platform, lantern strings across the courtyard and alleys.
props.push({ kind: 'pagodaroof', pos: [0, 5.4, 0], size: [8, 0, 8], color: '#3a2a3f' });
for (const z of [-12.5, 12.5]) props.push({ kind: 'lanternstring', pos: [-24, 5.6, z], size: [48, 0.9, 0] });
for (const x of [-15, 15]) props.push({ kind: 'lanternstring', pos: [x, 5.6, -24], size: [0, 0.9, 48] });
// Boundary walls: lacquered render with dark timber pilasters, gold cornice and lattice windows.
const WALL = { height: 7, dress: '#5a3a2a', dressMat: 'planks' as const, frame: '#3a2420', windowRate: 0.7 };
dressFace({ alongX: true, plane: -HZ, normal: 1, a: -HX, b: HX, style: WALL }, props);
dressFace({ alongX: true, plane: HZ, normal: -1, a: -HX, b: HX, style: WALL }, props);
dressFace({ alongX: false, plane: -HX, normal: 1, a: -HZ, b: HZ, style: WALL }, props);
dressFace({ alongX: false, plane: HX, normal: -1, a: -HZ, b: HZ, style: WALL }, props);
for (const [x, z] of [[-HX, -HZ], [HX, -HZ], [-HX, HZ], [HX, HZ]] as [number, number][]) {
  props.push({ kind: 'deco', pos: [x * 0.98, 6.7, z * 0.98], size: [1.2, 0.5, 1.2], mat: 'plain', color: '#e7b43c' });
}
// Outside: a dusk town of red / cream houses and trees.
surroundings({
  minX: -HX, maxX: HX, minZ: -HZ, maxZ: HZ, ground: '#9a8c78', trees: ['tree', 'pine'],
  palette: [['plaster', '#c8504a'], ['plaster', '#efe0c4'], ['brickwork', '#b88870'], ['plaster', '#6aa58c'], ['cement', '#d8ccb4']],
}, props);

const SOUTH: Vec3T[] = [[-4, 0, -21], [0, 0, -21.5], [4, 0, -21], [-10, 0, -20.5], [10, 0, -20.5]];
const NORTH: Vec3T[] = SOUTH.map(p => [-p[0], p[1], -p[2]]);
const SPAWNS: Vec3T[] = [
  ...SOUTH, ...NORTH,
  ...symPts([[-20, 0, -15], [-15, 0, 6], [-21.5, 2.4, 2], [-14, 0, 13], [15, 0, -3], [-6, 0, -14.5]]),
];

export const LANTERNYARD: MapDef = {
  name: 'Lanternyard',
  skyColor: '#f3a58f',
  fogColor: '#e9b9a4',
  bounds: { min: [-HX, -HZ], max: [HX, HZ] },
  blocks,
  ramps,
  sites: [],
  spawns: { attackers: SOUTH, defenders: NORTH },
  dmSpawns: SPAWNS,
  labels: [
    { text: 'PAGODA', position: [0, 6.2, 0], color: '#ffe08a', size: 1.6 },
    { text: 'TEA DECK', position: [-21.5, 5.6, 1], color: '#ffd1a6', size: 1.3 },
    { text: 'TEA DECK', position: [21.5, 5.6, -1], color: '#b7f0d9', size: 1.3 },
  ],
  callouts: [
    { name: 'South Court', min: [-24, -24], max: [24, -17] },
    { name: 'North Court', min: [-24, 17], max: [24, 24] },
    { name: 'Pagoda', min: [-5, -5], max: [5, 5] },
    { name: 'West Deck', min: [-24, -12], max: [-19, 7.4] },
    { name: 'East Deck', min: [19, -7.4], max: [24, 12] },
    { name: 'West Alley', min: [-19, -17], max: [-11, 17] },
    { name: 'East Alley', min: [11, -17], max: [19, 17] },
    { name: 'Courtyard', min: [-11, -17], max: [11, 17] },
  ],
  dummies: [[-6, 0, -6], [6, 0, 6], [-15, 0, 8], [15, 0, -8], [0, 1.4, 0], [-8, 0, 14]],
  surfaces: { floor: 'paving', wall: 'plaster', boundary: 'plaster', cover: 'planks', trim: 'planks' },
  props,
  ultOrbs: [],
  nav: generateNav([...blocks, ...propBlocks({ props })], ramps, { min: [-HX, -HZ], max: [HX, HZ] }, {
    step: 2,
    tagZones: [
      { tag: 'attackerSpawn', min: [-12, -24], max: [12, -18] },
      { tag: 'defenderSpawn', min: [-12, 18], max: [12, 24] },
      { tag: 'mid', min: [-5, -5], max: [5, 5] },
    ],
  }),
};
