/**
 * Map editor tuning (metres). Read by src/editor/. Design: Stage 6 CP5 (production/checklist.md).
 */
export const EDITOR = {
  /** Default grid snap and the choices offered. */
  grid: 0.5,
  grids: [0.25, 0.5, 1, 2] as const,
  /** New map half-size (x, z) and its limits. */
  newHalfSize: 20,
  minHalfSize: 8,
  maxHalfSize: 120,
  /** Hard caps so a pasted file cannot freeze the page. */
  maxBlocks: 4000,
  maxRamps: 400,
  maxPoints: 200,
  /** Default sizes of new pieces. */
  newBox: { w: 2, d: 2, h: 1 },
  newPlatform: { w: 6, d: 6, h: 2.5 },
  newWall: { w: 6, d: 0.5, h: 4 },
  newRamp: { w: 2.5, len: 6, rise: 2.5 },
  /** Outer wall height when a map is made from scratch. */
  shellHeight: 7,
  /** Nav-graph grid spacing for custom maps. */
  navStep: 2,
  /** Tops in (jump reach, this) above the floor are flagged: too high to jump on, too low to hide behind (= standing height). */
  fullCover: 1.8,
  /** Steepest ramp a player can walk up (rise / run). */
  maxRampSlope: 0.75,
  /** Fewest spawn points for Free for All (fewer: players spawn on each other). */
  minDmSpawns: 4,
  /** 5v5 Spike on an editor map: spawns needed per team, and how far from a site centre its entrances (auto "choke" nodes) sit. */
  spikeSpawns: 5,
  chokeDist: 12,
  /** A second (flank) entrance must be at least this far from the main one. */
  flankSeparation: 8,
  /** A spawn / orb / site counts as reachable when a nav node on its level is this close (horizontal). */
  reachRadius: 2.2,
  /** Camera: pan speed (m/s at height 30), zoom limits. */
  panSpeed: 22,
  minZoom: 6,
  maxZoom: 260,
  /** localStorage key prefix for saved maps. */
  storageKey: 'spikeline.maps.v1',
} as const;
