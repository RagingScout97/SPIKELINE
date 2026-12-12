/**
 * Collision for dressing props (src/map/props.ts draws them). Only props a player
 * could walk into collide; wall trim, windows, pipes and backdrop buildings do not.
 * Sizes are metres at scale 1 (w = x, d = z before yaw, h = height).
 */
import type { PropKind } from '../map/MapTypes';

export interface PropCollider { w: number; d: number; h: number }

export const PROP_COLLIDERS: Partial<Record<PropKind, PropCollider>> = {
  bin: { w: 0.66, d: 0.78, h: 1.1 },
  dumpster: { w: 1.9, d: 1.1, h: 1.3 },
  barrel: { w: 0.62, d: 0.62, h: 0.95 },
  /** Per layer of a pallet stack. */
  pallet: { w: 1.2, d: 1.0, h: 0.15 },
  lamp: { w: 0.24, d: 0.24, h: 5.6 },
  tree: { w: 0.5, d: 0.5, h: 4 },
  pine: { w: 0.45, d: 0.45, h: 4 },
  palm: { w: 0.45, d: 0.45, h: 4 },
  bollard: { w: 0.5, d: 0.5, h: 0.75 },
  /** Market stall counter (the awning is above head height). */
  stall: { w: 2.6, d: 1.0, h: 1.05 },
  container: { w: 6.1, d: 2.45, h: 2.6 },
};
