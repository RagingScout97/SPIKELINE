/**
 * Authoring helpers shared by the small deathmatch maps (Lanternyard, Coralpoint):
 * point-symmetric blocks / ramps / points (fair for two teams) and boundary walls.
 */
import { span, type MapBlockDef, type MapRampDef, type Vec3T } from '../MapTypes';

/** A block plus its point-mirror (x, z) → (−x, −z), optionally in another colour. */
export function sym(b: MapBlockDef, mirrorColor = b.color): MapBlockDef[] {
  return [b, { ...b, color: mirrorColor, min: [-b.max[0], b.min[1], -b.max[2]], max: [-b.min[0], b.max[1], -b.min[2]] }];
}

/** Several blocks, each with its point-mirror. */
export function symAll(bs: MapBlockDef[], mirrorColor?: string): MapBlockDef[] {
  return bs.flatMap(b => sym(b, mirrorColor ?? b.color));
}

/** A ramp plus its point-mirror (the slope direction flips with it). */
export function symRamp(r: MapRampDef): MapRampDef[] {
  return [r, { ...r, min: [-r.max[0], -r.max[1]], max: [-r.min[0], -r.min[1]], y0: r.y1, y1: r.y0 }];
}

/** Points plus their point-mirrors. */
export function symPts(ps: Vec3T[]): Vec3T[] {
  return [...ps, ...ps.map(p => [-p[0], p[1], -p[2]] as Vec3T)];
}

/** Ground slab (top at y = 0) and four boundary walls around [-hx, hx] × [-hz, hz]. */
export function shell(hx: number, hz: number, floor: string, wall: string, height = 7): MapBlockDef[] {
  return [
    span(-hx, -hz, hx, hz, -0.5, 0.5, floor, 'floor'),
    span(-hx - 1, -hz - 1, hx + 1, -hz, 0, height, wall, 'boundary'),
    span(-hx - 1, hz, hx + 1, hz + 1, 0, height, wall, 'boundary'),
    span(-hx - 1, -hz, -hx, hz, 0, height, wall, 'boundary'),
    span(hx, -hz, hx + 1, hz, 0, height, wall, 'boundary'),
  ];
}

/** Facing (yaw) from a point toward the map centre. Yaw 0 looks toward −Z. */
export function yawToCentre(p: Vec3T): number { return Math.atan2(p[0], p[2]); }
