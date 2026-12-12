/**
 * Surface materials for map geometry (Stage 6 CP6): procedural tiling textures
 * that tint with each block's colour. Read by src/render/surfaces.ts.
 */
import type { BlockKind } from '../map/MapTypes';

/** Procedural surface materials (drawn in code, greyscale, tinted by the block colour). */
export type ProcMat = 'concrete' | 'metal' | 'wood' | 'tiles' | 'sand' | 'painted' | 'brick';

/** Photo surface materials: CC0 colour + normal maps from ambientCG (assets/textures, see assets/provenance.yaml). */
export type PhotoMat = 'asphalt' | 'slab' | 'cement' | 'brickwork' | 'plaster' | 'sheet' | 'tread' | 'planks' | 'paving' | 'beach';

/** The surface materials a block or ramp can use. 'plain' = untextured (smooth colour). */
export type SurfaceMat = ProcMat | PhotoMat | 'plain';

export const PHOTO_MATS: readonly PhotoMat[] = ['asphalt', 'slab', 'cement', 'brickwork', 'plaster', 'sheet', 'tread', 'planks', 'paving', 'beach'];

export const SURFACE_MATS: readonly SurfaceMat[] = ['concrete', 'metal', 'wood', 'tiles', 'sand', 'painted', 'brick', ...PHOTO_MATS, 'plain'];

/** True for the photo-textured materials. */
export function isPhotoMat(m: SurfaceMat): m is PhotoMat { return (PHOTO_MATS as readonly string[]).includes(m); }

export interface PhotoSpec {
  /** World metres covered by one texture repeat. */
  scale: number;
  /** How much the block colour tints the photo (0 = photo colour as is, 1 = photo × block colour). */
  tint: number;
  /** Normal-map strength (1 = as authored). */
  normal: number;
  /** Brightness multiplier, evening out the photos' exposure (their mean linear luminance is 0.07..0.66). */
  gain: number;
}

/** Photo material settings. Colour textures are 1024² sRGB JPEGs, normals are OpenGL-convention. */
export const PHOTO_SURFACES: Record<PhotoMat, PhotoSpec> = {
  asphalt: { scale: 3.5, tint: 0.35, normal: 0.9, gain: 1.25 },
  slab: { scale: 4, tint: 0.4, normal: 0.8, gain: 1.8 },
  cement: { scale: 3, tint: 0.55, normal: 0.7, gain: 1.0 },
  brickwork: { scale: 2.2, tint: 0.4, normal: 1.1, gain: 1.0 },
  plaster: { scale: 3, tint: 0.9, normal: 0.8, gain: 0.9 },
  sheet: { scale: 1.6, tint: 0.75, normal: 1.2, gain: 1.15 },
  tread: { scale: 1.2, tint: 0.5, normal: 1.0, gain: 3.4 },
  planks: { scale: 1.6, tint: 0.45, normal: 1.0, gain: 3.2 },
  paving: { scale: 2.5, tint: 0.35, normal: 1.0, gain: 1.0 },
  beach: { scale: 4, tint: 0.5, normal: 0.8, gain: 1.3 },
};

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

export const SURFACES: Record<ProcMat, SurfaceSpec> = {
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
