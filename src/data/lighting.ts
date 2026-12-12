/**
 * World lighting (Stage 4 lighting pass). Filmic tone mapping keeps bright
 * floors from clipping to white; a weaker sky fill + stronger warm sun gives
 * lit and shaded faces visible contrast so corners and cover read at a glance.
 */
export const LIGHTING = {
  /** ACES filmic exposure (1 = neutral). */
  exposure: 0.92,
  /**
   * Sky / ground fill. The ground colour is the light bounced off the floor onto walls
   * in shade; a warm mid tone keeps shaded walls readable instead of near-black.
   */
  hemi: { sky: '#d6e6ff', ground: '#9a8670', intensity: 1.85 },
  sun: { color: '#ffe6c4', intensity: 2.7, position: [50, 55, 30] as const },
  /** First-person weapon scene: lit to match the world but never dark. */
  view: { hemi: 2.6, sun: 2.4, /** Camera-side fill: lights the faces the player sees and gives metal its highlights. */ fill: 1.3 },
  /** Distance fog (m). */
  fog: { near: 70, far: 260 },
} as const;
