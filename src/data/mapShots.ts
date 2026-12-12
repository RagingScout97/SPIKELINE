/**
 * Camera shots of each map, for the menu: `card` is the picture on the map
 * select card (rendered to assets/maps/<id>.jpg by
 * tests/integration/mapshots.spec.ts, MAPSHOTS=1), `tour` the slow camera
 * moves behind the main menu. Positions are world metres; each tour shot
 * drifts from `pos` towards `look` by `drift` over `TOUR.holdSeconds`.
 */
import type { Vec3T } from '../map/MapTypes';

export interface Shot {
  pos: Vec3T;
  look: Vec3T;
  /** Vertical field of view (degrees). */
  fov?: number;
  /** Metres the camera moves towards `look` while the shot is held (tour only). */
  drift?: number;
}

export interface MapShots {
  card: Shot;
  tour: Shot[];
}

/** Menu tour timing. */
export const TOUR = {
  /** Seconds each shot is shown. */
  holdSeconds: 9,
  /** Seconds of fade to black and back between shots. */
  fadeSeconds: 0.9,
  /** Default drift (m) when a shot does not set one. */
  drift: 3,
  /** Default field of view (degrees). */
  fov: 62,
} as const;

/** Shots per map id (see src/map/maps/index.ts; 'arena' = Crucible). */
export const MAP_SHOTS: Record<string, MapShots> = {
  foundry: {
    card: { pos: [60.5, 45.5, 71.5], look: [0, 0, 0] },
    tour: [
      { pos: [60.5, 45.5, 71.5], look: [0, 0, 0], drift: 8 },
      { pos: [21.5, 15.6, 14.9], look: [39, 0, 27] },
      { pos: [0, 18.2, -41.6], look: [0, 0, 13] },
      { pos: [-20.4, 15.6, 14.9], look: [-37, 0, 27] },
      { pos: [-35.2, 18.2, 0], look: [11, 0, 0] },
    ],
  },
  tidewater: {
    card: { pos: [-66, 30, 61.6], look: [0, 0, 0] },
    tour: [
      { pos: [-66, 30, 61.6], look: [0, 0, 0], drift: 8 },
      { pos: [0, 16.8, -35.8], look: [0, 0, 11.2] },
      { pos: [-21.5, 14.4, 1.7], look: [-39, 0, 3] },
      { pos: [-27.2, 16.8, -25.3], look: [8.5, 0, 7.9] },
      { pos: [0, 16.8, 35.8], look: [0, 0, -11.2] },
    ],
  },
  lanternyard: {
    card: { pos: [-26.4, 16.8, -26.4], look: [0, 0, 0] },
    tour: [
      { pos: [-26.4, 16.8, -26.4], look: [0, 0, 0], drift: 5 },
      { pos: [10.9, 6.7, 10.9], look: [-3.4, 0, -3.4], drift: 2 },
      { pos: [26.4, 12, -26.4], look: [0, 0, 0], drift: 5 },
      { pos: [0, 6.7, -15.4], look: [0, 0, 4.8], drift: 2 },
      { pos: [-10.9, 6.7, 10.9], look: [3.4, 0, -3.4], drift: 2 },
    ],
  },
  parkour: {
    card: { pos: [-26, 20, -72], look: [0, 0, -12] },
    tour: [
      { pos: [-26, 20, -72], look: [0, 0, -12], drift: 6 },
      { pos: [18, 12, -20], look: [0, 2, 10], drift: 4 },
      { pos: [-20, 14, 60], look: [0, 3, 10], drift: 5 },
    ],
  },
  skydeck: {
    card: { pos: [-24, 15, -28], look: [0, 0, 0] },
    tour: [
      { pos: [-24, 15, -28], look: [0, 0, 0], drift: 5 },
      { pos: [10, 7, -12], look: [-3, 0, 4], drift: 2 },
      { pos: [24, 13, 28], look: [0, 0, 0], drift: 5 },
      { pos: [-14, 6, 4], look: [4, 0, -2], drift: 2 },
      { pos: [0, 8, -18], look: [0, 0, 5], drift: 2 },
    ],
  },
  coralpoint: {
    card: { pos: [30.8, 14, -24.2], look: [0, 0, 0] },
    tour: [
      { pos: [30.8, 14, -24.2], look: [0, 0, 0], drift: 5 },
      { pos: [12.7, 7.8, 10], look: [-4, 0, -3.1], drift: 2 },
      { pos: [-30.8, 19.6, -24.2], look: [0, 0, 0], drift: 5 },
      { pos: [12.7, 7.8, -10], look: [-4, 0, 3.1], drift: 2 },
      { pos: [-17.9, 7.8, 0], look: [5.6, 0, 0], drift: 2 },
    ],
  },
  arena: {
    card: { pos: [-24.2, 15, 33], look: [0, 0, 0] },
    tour: [
      { pos: [-24.2, 15, 33], look: [0, 0, 0], drift: 5 },
      { pos: [10, 8.4, 13.6], look: [-3.1, 0, -4.2], drift: 2 },
      { pos: [24.2, 15, -33], look: [0, 0, 0], drift: 5 },
      { pos: [-10, 8.4, -13.6], look: [3.1, 0, 4.2], drift: 2 },
    ],
  },
};
