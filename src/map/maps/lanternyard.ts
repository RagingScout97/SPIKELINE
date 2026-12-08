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
import { box, span, type MapBlockDef, type MapDef, type MapRampDef, type Vec3T } from '../MapTypes';
import { generateNav } from '../navgen';
import { shell, sym, symAll, symPts, symRamp } from './kit';

const HX = 24, HZ = 24;

const C = {
  floor: '#d6c3a2',
  tiles: '#c4a47a',
  boundary: '#6e2b33',
  red: '#c8423a',
  jade: '#2f8f74',
  gold: '#e7b43c',
  wood: '#8a5a3b',
  woodTop: '#a8754e',
  pagoda: '#b23a36',
  roof: '#3a2a3f',
  stall: '#d9783a',
  stallAlt: '#4fa3a5',
  crate: '#9c6b3c',
  lantern: '#ffcf4d',
  lanternAlt: '#ff6f61',
  ramp: '#b98c5d',
};

/** Lantern post: dark pole + glowing box on top. */
const lantern = (x: number, z: number, glow: string): MapBlockDef[] => [
  box(x, z, 0.5, 0.5, 0, 3.6, C.roof, 'wall'),
  box(x, z, 1.0, 1.0, 3.6, 0.9, glow, 'trim'),
];

const blocks: MapBlockDef[] = [
  ...shell(HX, HZ, C.floor, C.boundary),
  // Courtyard tiles (decor, a few mm above the slab).
  span(-11, -11, 11, 11, -0.495, 0.5, C.tiles, 'floor'),
  // Spawn screens (side gaps), red south / jade north, with gold caps.
  ...sym(span(-7, -17.5, 7, -16.5, 0, 3.2, C.red, 'wall'), C.jade),
  ...sym(span(-7.2, -17.7, 7.2, -16.3, 3.2, 0.3, C.gold, 'trim')),
  // Central pagoda: raised platform, corner pillars, roof.
  box(0, 0, 8, 8, 0, 1.4, C.pagoda, 'floor'),
  ...symAll([box(-3.5, -3.5, 0.6, 0.6, 1.4, 3.0, C.gold, 'wall'), box(3.5, -3.5, 0.6, 0.6, 1.4, 3.0, C.gold, 'wall')]),
  ...sym(span(-2.5, 3.3, 2.5, 3.8, 1.4, 1.0, C.woodTop, 'cover')),
  span(-4.8, -4.8, 4.8, 4.8, 4.4, 0.4, C.roof, 'ceiling'),
  span(-3.2, -3.2, 3.2, 3.2, 4.8, 0.6, C.red, 'trim'),
  // Tea-house decks along the west / east walls (2.4 m), with a rail.
  ...sym(span(-24, -5, -19, 7, 0, 2.4, C.wood, 'floor')),
  ...sym(span(-19.4, -1, -19, 7, 2.4, 1.0, C.gold, 'cover')),
  ...sym(span(-24, 7, -19, 7.4, 2.4, 2.6, C.red, 'wall'), C.jade),
  // Stall walls: split each half into side alley + courtyard.
  ...sym(span(-16, -11, -10, -10, 0, 3, C.red, 'wall'), C.jade),
  ...sym(span(10, -12.5, 11, -6, 0, 3, C.stallAlt, 'wall'), C.stall),
  ...sym(span(-16.2, -11.2, -9.8, -9.8, 3, 0.25, C.gold, 'trim')),
  // Market stalls & crates (crouch cover 1.2 m, full cover 2.2 m).
  ...sym(box(-13, -6, 2, 2, 0, 1.2, C.stall, 'cover'), C.stallAlt),
  ...sym(box(-6, -12.5, 3, 1.2, 0, 1.2, C.crate, 'cover')),
  ...sym(box(6, -8, 2, 2, 0, 2.2, C.stallAlt, 'cover'), C.stall),
  ...sym(box(14.5, -15, 2, 2, 0, 1.2, C.crate, 'cover')),
  ...sym(box(-15, -20, 2, 2, 0, 1.2, C.crate, 'cover')),
  ...sym(box(17, -20.5, 3, 1.4, 0, 2.2, C.stall, 'cover'), C.stallAlt),
  ...sym(box(-2, 8.5, 1.4, 1.4, 0, 1.2, C.crate, 'cover')),
  // Lantern posts.
  ...lantern(-10, 0, C.lantern), ...lantern(10, 0, C.lanternAlt),
  ...lantern(-8, -15, C.lanternAlt), ...lantern(8, 15, C.lantern),
  ...lantern(0, -11.5, C.lantern), ...lantern(0, 11.5, C.lanternAlt),
];

const ramps: MapRampDef[] = [
  // Pagoda: west ramp rises toward +x, east ramp (mirror) toward −x.
  ...symRamp({ min: [-8, -1.5], max: [-4, 1.5], axis: 'x', y0: 0, y1: 1.4, baseY: 0, color: C.ramp }),
  // West deck ramp from the south (z −12 → −5), east deck ramp from the north.
  ...symRamp({ min: [-24, -12], max: [-20, -5], axis: 'z', y0: 0, y1: 2.4, baseY: 0, color: C.ramp }),
];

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
  surfaces: { floor: 'tiles', wall: 'brick', boundary: 'brick', cover: 'wood', trim: 'wood' },
  ultOrbs: [],
  nav: generateNav(blocks, ramps, { min: [-HX, -HZ], max: [HX, HZ] }, {
    step: 2,
    tagZones: [
      { tag: 'attackerSpawn', min: [-12, -24], max: [12, -18] },
      { tag: 'defenderSpawn', min: [-12, 18], max: [12, 24] },
      { tag: 'mid', min: [-5, -5], max: [5, 5] },
    ],
  }),
};
