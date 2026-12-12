/**
 * SKYRUN — a timed parkour course on rooftop towers 30 m above the city
 * (training mode: no enemies, unlimited abilities). Runs south → north (+Z).
 *
 *   Start deck → three hops (rising) → checkpoint 1
 *   → jump-up steps → narrow beam → checkpoint 2
 *   → 2.2 m wall (mantle: hold jump + forward) → slide-down ramp → long jump → checkpoint 3
 *   → zig-zag hops → pillar → finish deck
 *
 * Falling below the deck line sends you back to the last checkpoint. Phantom's
 * Grapple Hook and Rift's Launch Pad open shortcuts; two tall towers beside the
 * course can only be reached with them.
 */
import { type MapBlockDef, type MapDef, type MapPropDef, type MapRampDef, type Vec3T } from '../MapTypes';
import type { SurfaceMat } from '../../data/surfaces';
import { surroundings } from './dressing';

/** How far the city street lies below the start deck (m). */
const DROP = 30;

const C = {
  start: '#3f8f6b',
  hop: '#e07a3f',
  hopAlt: '#d9a441',
  deck: '#8a929c',
  step: '#4a86c5',
  beam: '#5b6670',
  wall: '#b5563f',
  ramp: '#7d858c',
  long: '#6e5aa8',
  zig: '#3fa3a0',
  finish: '#e0b13a',
  tower: '#9c8f80',
};

/** A tower whose walkable top is at `top`, footprint x0..x1 × z0..z1, rising from the street. */
function tower(x0: number, x1: number, z0: number, z1: number, top: number, color: string, mat: SurfaceMat = 'cement'): MapBlockDef {
  return { min: [x0, -DROP, z0], max: [x1, top, z1], color, kind: 'floor', mat };
}

const blocks: MapBlockDef[] = [
  // Section 1: start deck and three rising hops.
  tower(-5, 5, -60, -52, 0, C.start, 'paving'),
  tower(-2, 2, -49.5, -46.5, 0, C.hop, 'sheet'),
  tower(0, 4, -44, -41, 0.6, C.hopAlt, 'sheet'),
  tower(-3, 1, -38.5, -35.5, 1.2, C.hop, 'sheet'),
  tower(-5, 5, -33, -27, 1.2, C.deck, 'slab'),
  // Section 2: jump-up steps, then a narrow steel beam.
  tower(-2, 2, -27, -24, 2.1, C.step, 'plaster'),
  tower(-2, 2, -24, -21, 3.0, C.step, 'plaster'),
  tower(-2, 2, -21, -18, 3.9, C.step, 'plaster'),
  { min: [-0.45, 3.5, -18], max: [0.45, 3.9, -6], color: C.beam, kind: 'floor', mat: 'tread' },
  tower(-4, 4, -6, 0, 3.9, C.deck, 'slab'),
  // Section 3: the mantle wall (2.2 m up), a slide down, a long jump.
  tower(-4, 4, 0, 6, 6.1, C.wall, 'brickwork'),
  tower(-5, 5, 19.4, 25, 2.0, C.long, 'slab'),
  // Section 4: zig-zag hops, a pillar, the finish deck.
  tower(-1, 4, 27.5, 30.5, 2.5, C.zig, 'sheet'),
  tower(-4, 1, 33, 36, 3.0, C.zig, 'sheet'),
  tower(-1, 1, 38.5, 40.5, 4.2, C.hopAlt, 'tread'),
  tower(-5, 5, 40.5, 48, 5.4, C.finish, 'paving'),
  // Shortcut towers (grapple / launch pad only).
  tower(7, 10, -22, -19, 9, C.tower, 'brickwork'),
  tower(-10, -7, 8, 11, 10, C.tower, 'brickwork'),
];

const ramps: MapRampDef[] = [
  // From the top of the mantle wall (z 6, y 6.1) down to the long-jump lip (z 16, y 2).
  { min: [-2, 6], max: [2, 16], axis: 'z', y0: 6.1, y1: 2.0, baseY: -DROP, color: C.ramp, mat: 'tread' },
];

const CHECKPOINTS: Vec3T[] = [[0, 0, -57], [0, 1.2, -30], [0, 3.9, -3], [0, 2.0, 22]];

const props: MapPropDef[] = [];
// Glowing pads on the checkpoints and the finish line.
for (const [x, y, z] of CHECKPOINTS.slice(1)) props.push({ kind: 'deco', pos: [x, y, z], size: [2.4, 0.04, 2.4], mat: 'plain', color: '#7ef0c4' });
props.push({ kind: 'deco', pos: [0, 5.4, 43], size: [10, 0.04, 0.6], mat: 'plain', color: '#fff2a8' });
// Finish arch with a lantern string under it.
for (const x of [-4.6, 4.6]) props.push({ kind: 'deco', pos: [x, 5.4, 43], size: [0.5, 4.2, 0.5], mat: 'sheet', color: '#3a3f46' });
props.push({ kind: 'deco', pos: [0, 9.6, 43], size: [9.7, 0.6, 0.6], mat: 'sheet', color: C.finish });
props.push({ kind: 'lanternstring', pos: [-4.4, 9.2, 43], size: [8.8, 0.7, 0] });
// Lamps on the big decks.
for (const [x, y, z] of [[-4.4, 0, -59], [4.4, 1.2, -32.5], [-3.6, 3.9, -5.5], [4.4, 2, 24.4], [-4.4, 5.4, 47.4]] as Vec3T[]) {
  props.push({ kind: 'lamp', pos: [x, y, z] });
}
// Rooftop clutter on the decks (visual, against the edges).
props.push({ kind: 'ac', pos: [4.6, 0, -55], yaw: -Math.PI / 2 });
props.push({ kind: 'deco', pos: [-3.8, 1.2, -28.2], size: [1.6, 0.9, 1.2], mat: 'sheet', color: '#a3aab0' });
props.push({ kind: 'deco', pos: [3.6, 2.0, 20.4], size: [1.4, 0.8, 1.4], mat: 'sheet', color: '#8b9399' });
// The city 30 m below: lower roofs and towers, no host building.
surroundings({
  minX: -24, maxX: 24, minZ: -70, maxZ: 58, ground: '#6f6c66', groundMat: 'asphalt', trees: [], elevated: DROP, host: false,
  skyline: [0.45, 1.25],
  palette: [['cement', '#c9c2b4'], ['brickwork', '#9c5e48'], ['plaster', '#e0d4bc'], ['sheet', '#6c7c8c'], ['cement', '#8f949a']],
}, props);

export const PARKOUR: MapDef = {
  name: 'Skyrun',
  skyColor: '#8fc0ea',
  fogColor: '#bcd3e6',
  bounds: { min: [-12, -62], max: [12, 50] },
  blocks,
  ramps,
  sites: [],
  spawns: { attackers: [CHECKPOINTS[0]], defenders: [CHECKPOINTS[0]] },
  mantle: 1.4,
  parkour: { checkpoints: CHECKPOINTS, finish: { min: [-5, 5, 43], max: [5, 9, 48] }, killY: -4, startRadius: 4 },
  labels: [
    { text: 'MANTLE: HOLD JUMP', position: [0, 8.6, 0.2], color: '#ffd8c8', size: 0.9 },
    { text: 'FINISH', position: [0, 11, 43], color: '#ffe8a0', size: 1.5 },
  ],
  callouts: [
    { name: 'Start', min: [-5, -60], max: [5, -52] },
    { name: 'Hops', min: [-5, -52], max: [5, -27] },
    { name: 'Beam', min: [-2, -27], max: [2, -6] },
    { name: 'Wall', min: [-5, -6], max: [5, 16] },
    { name: 'Long Jump', min: [-5, 16], max: [5, 27] },
    { name: 'Finish', min: [-5, 27], max: [5, 48] },
  ],
  dummies: [],
  surfaces: { floor: 'slab', wall: 'cement', boundary: 'cement', cover: 'sheet', trim: 'sheet', ceiling: 'slab' },
  props,
  ultOrbs: [],
  nav: [],
};
