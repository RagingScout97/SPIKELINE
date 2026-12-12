/**
 * Axis-aligned collision boxes for a map's props (pure data, no three.js), used by
 * MapBuilder and by the map validation tests so both see the same world.
 */
import { MASK } from '../physics/CollisionWorld';
import { PROP_COLLIDERS } from '../data/props';
import type { MapBlockDef, MapDef, Vec3T } from './MapTypes';

export interface PropBox { min: Vec3T; max: Vec3T; mask: number }

/** The collision boxes of `def.props` (yaw snapped to a quarter turn). */
export function propColliders(def: Pick<MapDef, 'props'>): PropBox[] {
  const out: PropBox[] = [];
  for (const p of def.props ?? []) {
    const c = PROP_COLLIDERS[p.kind];
    if (!c) continue;
    const s = p.scale ?? 1;
    const quarter = Math.round((p.yaw ?? 0) / (Math.PI / 2)) & 1;
    const w = (quarter ? c.d : c.w) * s, d = (quarter ? c.w : c.d) * s;
    const h = c.h * s * (p.kind === 'pallet' ? (p.stack ?? 1) : 1);
    out.push({ min: [p.pos[0] - w / 2, p.pos[1], p.pos[2] - d / 2], max: [p.pos[0] + w / 2, p.pos[1] + h, p.pos[2] + d / 2], mask: MASK.ALL });
  }
  return out;
}

/** Prop colliders as cover blocks, so generateNav keeps nav nodes off them. */
export function propBlocks(def: Pick<MapDef, 'props'>): MapBlockDef[] {
  return propColliders(def).map(c => ({ min: c.min, max: c.max, color: '#000000', kind: 'cover', mask: c.mask }));
}
