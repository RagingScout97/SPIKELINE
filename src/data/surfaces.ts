/**
 * Surface materials for map geometry (Stage 6 CP6): procedural tiling textures
 * that tint with each block's colour. Read by src/render/surfaces.ts.
 */
import type { BlockKind } from '../map/MapTypes';

/** The surface materials a block or ramp can use. 'plain' = untextured (smooth colour). */
export type SurfaceMat = 'concrete' | 'metal' | 'wood' | 'tiles' | 'sand' | 'painted' | 'brick' | 'plain';

export const SURFACE_MATS: readonly SurfaceMat[] = ['concrete', 'metal', 'wood', 'tiles', 'sand', 'painted', 'brick', 'plain'];

export interface SurfaceSpec {
  /** World metres covered by one texture repeat. */
  scale: number;
  /** Bump (relief) strength from the texture's brightness. */
  bump: number;
  /** How strongly the texture's light/dark pattern shows on top of the block colour (0..1). */
  contrast: number;
  /** Texture size in pixels (power of two). */
  size: number;
}

export const SURFACES: Record<Exclude<SurfaceMat, 'plain'>, SurfaceSpec> = {
  concrete: { scale: 4, bump: 0.6, contrast: 0.5, size: 256 },
  metal: { scale: 2, bump: 0.7, contrast: 0.6, size: 256 },
  wood: { scale: 2, bump: 1.1, contrast: 0.75, size: 256 },
  tiles: { scale: 2, bump: 1.4, contrast: 0.65, size: 256 },
  sand: { scale: 3, bump: 0.5, contrast: 0.45, size: 256 },
  painted: { scale: 3, bump: 0.25, contrast: 0.5, size: 256 },
  brick: { scale: 2.4, bump: 1.2, contrast: 0.5, size: 256 },
};

/** Material used when a block has none: by block kind. */
export const DEFAULT_SURFACE: Record<BlockKind, SurfaceMat> = {
  floor: 'concrete',
  wall: 'painted',
  cover: 'wood',
  trim: 'metal',
  ceiling: 'concrete',
  glass: 'plain',
  boundary: 'brick',
};

/** Default for ramps / stairs. */
export const DEFAULT_RAMP_SURFACE: SurfaceMat = 'concrete';

/** World-space macro variation (breaks up visible tiling): period in metres and strength. */
export const SURFACE_MACRO = { period: 7, strength: 0.12 };

/**
 * Sky dome: zenith = sky colour × zenith; horizon = sky blended toward the fog
 * colour by `horizonFog`; the blend band spans `band` (sine of elevation); the
 * sun adds a soft glow (`glow`, sharpness `glowPower`) and a small disc.
 */
export const SKY = {
  zenith: 0.72,
  horizonFog: 0.65,
  band: 0.45,
  glow: 0.45,
  glowPower: 6,
  disc: 0.9992,
  discStrength: 1.4,
};
