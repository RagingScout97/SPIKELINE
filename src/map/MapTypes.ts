/**
 * Data format for a map. Maps are pure data (src/map/maps/*.ts); MapBuilder turns
 * them into meshes + colliders, and the nav graph feeds bot AI (Stage 2).
 *
 * Conventions: metres, Y up. Ground floor top is y = 0. Attackers spawn at
 * the -Z end of the map, defenders at the +Z end (mirroring is not assumed).
 */
import type { SurfaceMat } from '../data/surfaces';

export type Vec3T = [number, number, number];
export type Vec2T = [number, number];

/** Visual role of a block; MapBuilder picks material settings from it. */
export type BlockKind = 'floor' | 'wall' | 'cover' | 'trim' | 'ceiling' | 'glass' | 'boundary';

/** A timed parkour course. See gameplay/ParkourRun. */
export interface ParkourCourse {
  /** Respawn points in course order; [0] is the start line. */
  checkpoints: Vec3T[];
  /** Entering this box ends the run. */
  finish: { min: Vec3T; max: Vec3T };
  /** Falling below this height sends the runner back to the last checkpoint. */
  killY: number;
  /** The clock starts once the runner is this far (m, horizontally) from the start. */
  startRadius: number;
}

export interface MapBlockDef {
  /** Minimum corner [x, y, z]. */
  min: Vec3T;
  /** Maximum corner [x, y, z]. */
  max: Vec3T;
  color: string;
  kind?: BlockKind;
  /** Collision mask (see physics MASK). Default: all (move + bullet + vision). */
  mask?: number;
  /** Surface material (texture). Default: the map's theme for this kind, else DEFAULT_SURFACE. */
  mat?: SurfaceMat;
}

export interface MapRampDef {
  /** Footprint min [x, z]. */
  min: Vec2T;
  /** Footprint max [x, z]. */
  max: Vec2T;
  /** Axis along which height changes. */
  axis: 'x' | 'z';
  /** Surface height at the min end of `axis`. */
  y0: number;
  /** Surface height at the max end of `axis`. */
  y1: number;
  /** Bottom of the ramp (floor it rests on). */
  baseY: number;
  color: string;
  /** Draw as this many stair steps (collision stays the smooth slope, so walking up is never jerky). */
  stairs?: number;
  /** Surface material (texture). Default: DEFAULT_RAMP_SURFACE. */
  mat?: SurfaceMat;
}

/** Kinds of dressing prop (see src/map/props.ts for their look, src/data/props.ts for collision). */
export type PropKind =
  | 'tree' | 'pine' | 'bin' | 'dumpster' | 'barrel' | 'pallet' | 'lamp' | 'ac' | 'pipe' | 'cone'
  | 'deco' | 'window' | 'building' | 'crateframe'
  | 'palm' | 'bollard' | 'stall' | 'container' | 'crane' | 'ship' | 'water'
  | 'awning' | 'lanternglow' | 'lanternstring' | 'parasol' | 'pagodaroof';

/**
 * A dressing prop. Position is the centre of its footprint at its base (y = bottom).
 * Yaw turns it about Y (0 = front faces +Z). Props are visual; the few kinds listed
 * in PROP_COLLIDERS also block movement / bullets with an axis-aligned box.
 */
export interface MapPropDef {
  kind: PropKind;
  pos: Vec3T;
  /** Radians about +Y; colliders snap to the nearest quarter turn. */
  yaw?: number;
  /** Uniform size multiplier (trees, barrels, lamps). */
  scale?: number;
  /**
   * Box size [x, y, z] for sized kinds: deco, window, building, pipe (x = length), crateframe,
   * water, awning, lanternglow, pagodaroof; for lanternstring the vector to its far end
   * [dx, sag, dz].
   */
  size?: Vec3T;
  color?: string;
  /** Surface material for deco / building / crateframe. */
  mat?: SurfaceMat;
  /** Pallet layers. */
  stack?: number;
}

export interface MapSiteDef {
  id: 'A' | 'B';
  /** Plant zone footprint [x, z]. */
  min: Vec2T;
  max: Vec2T;
  /** Floor height of the plant zone. */
  y: number;
}

export interface MapLabelDef {
  text: string;
  position: Vec3T;
  color?: string;
  size?: number;
}

/** Named region used by HUD callouts and bot tactics. */
export interface MapCalloutDef {
  name: string;
  min: Vec2T;
  max: Vec2T;
}

/** A navigation waypoint; links are bidirectional ids. */
export interface NavNodeDef {
  id: number;
  pos: Vec3T;
  links: number[];
  /** Optional tags bots use: 'siteA', 'siteB', 'mid', 'attackerSpawn', 'defenderSpawn', 'choke', 'cover'. */
  tags?: string[];
}

export interface MapDef {
  name: string;
  skyColor: string;
  fogColor: string;
  /** Overall playable bounds, used for the outer boundary walls and minimap. */
  bounds: { min: Vec2T; max: Vec2T };
  blocks: MapBlockDef[];
  ramps: MapRampDef[];
  sites: MapSiteDef[];
  spawns: { attackers: Vec3T[]; defenders: Vec3T[] };
  /** Deathmatch (tdm / ffa) respawn pool, spread over the whole map. Absent on 5v5 maps. */
  dmSpawns?: Vec3T[];
  /**
   * Parkour maps: extra ledge reach (m) while airborne, holding jump and moving
   * forward (mantling). Absent / 0 on tactical maps, where full cover must stay
   * unclimbable.
   */
  mantle?: number;
  /** Parkour course (played in training mode): checkpoints, finish box, fall line. */
  parkour?: ParkourCourse;
  labels: MapLabelDef[];
  callouts: MapCalloutDef[];
  /** Practice dummy positions (Stage 1 target practice). */
  dummies: Vec3T[];
  /** Ultimate orb pickup spots (Stage 3b). */
  ultOrbs?: Vec3T[];
  nav: NavNodeDef[];
  /** Dressing props: trees, bins, lamps, wall trim, backdrop buildings. */
  props?: MapPropDef[];
  /** Per-kind surface materials for this map (its look); missing kinds use DEFAULT_SURFACE. */
  surfaces?: Partial<Record<BlockKind, SurfaceMat>>;
}

/**
 * Authoring helper: an axis-aligned block from centre x/z, size w (x) / d (z),
 * bottom y and height h.
 */
export function box(cx: number, cz: number, w: number, d: number, y: number, h: number,
  color: string, kind: BlockKind = 'wall', mask?: number): MapBlockDef {
  return { min: [cx - w / 2, y, cz - d / 2], max: [cx + w / 2, y + h, cz + d / 2], color, kind, mask };
}

/** Authoring helper: a block from explicit x/z extents. */
export function span(x0: number, z0: number, x1: number, z1: number, y: number, h: number,
  color: string, kind: BlockKind = 'wall', mask?: number): MapBlockDef {
  return { min: [Math.min(x0, x1), y, Math.min(z0, z1)], max: [Math.max(x0, x1), y + h, Math.max(z0, z1)], color, kind, mask };
}

/**
 * Authoring helper: a straight staircase of `steps` boxes rising along +axis
 * (or -axis when dir = -1), each step `stepH` high, filling footprint x0..x1, z0..z1.
 */
export function stairs(x0: number, z0: number, x1: number, z1: number, baseY: number, topY: number,
  steps: number, axis: 'x' | 'z', dir: 1 | -1, color: string): MapBlockDef[] {
  const out: MapBlockDef[] = [];
  const lo = axis === 'x' ? Math.min(x0, x1) : Math.min(z0, z1);
  const hi = axis === 'x' ? Math.max(x0, x1) : Math.max(z0, z1);
  const len = (hi - lo) / steps;
  for (let i = 0; i < steps; i++) {
    const h = ((i + 1) / steps) * (topY - baseY);
    const a = dir === 1 ? lo + i * len : hi - (i + 1) * len;
    const b = a + len;
    if (axis === 'x') out.push(span(a, z0, b, z1, baseY, h, color, 'floor'));
    else out.push(span(x0, a, x1, b, baseY, h, color, 'floor'));
  }
  return out;
}
