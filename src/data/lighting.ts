/**
 * World lighting (Stage 4 lighting pass). Filmic tone mapping keeps bright
 * floors from clipping to white; a weaker sky fill + stronger warm sun gives
 * lit and shaded faces visible contrast so corners and cover read at a glance.
 */
export const LIGHTING = {
  /** ACES filmic exposure (1 = neutral). */
  exposure: 0.92,
  hemi: { sky: '#cfe2ff', ground: '#4d4238', intensity: 1.6 },
  sun: { color: '#ffe6c4', intensity: 2.9, position: [50, 55, 30] as const },
  /** First-person weapon scene: lit to match the world but never dark. */
  view: { hemi: 2.6, sun: 2.4, /** Camera-side fill: lights the faces the player sees and gives metal its highlights. */ fill: 1.3 },
  /** Distance fog (m). */
  fog: { near: 70, far: 260 },
} as const;
