/**
 * First-person weapon placement and animation timing (data-driven).
 * Positions are camera-space metres (view camera at the origin looking -Z).
 * Reload keys are fractions of the weapon's reloadTime (0..1).
 */
import type { WeaponCategory } from './weapons';

/** Hip / ADS placement per weapon category. */
export const VM_PLACEMENT: Record<WeaponCategory, { hip: [number, number, number]; ads: [number, number, number] }> = {
  rifle: { hip: [0.2, -0.2, -0.42], ads: [0, -0.125, -0.32] },
  smg: { hip: [0.2, -0.2, -0.4], ads: [0, -0.12, -0.3] },
  sniper: { hip: [0.21, -0.21, -0.45], ads: [0, -0.13, -0.3] },
  shotgun: { hip: [0.2, -0.21, -0.42], ads: [0, -0.13, -0.32] },
  pistol: { hip: [0.17, -0.17, -0.38], ads: [0, -0.1, -0.3] },
  knife: { hip: [0.2, -0.22, -0.38], ads: [0.2, -0.22, -0.38] },
  spike: { hip: [0.18, -0.24, -0.42], ads: [0.18, -0.24, -0.42] },
};

/**
 * Aim-down-sights: distance (m) from the eye to the weapon's `aim` marker. The
 * marker is placed exactly on the screen centre, so the sight lines up with
 * the crosshair. Weapons without a marker use VM_PLACEMENT[..].ads.
 */
export const VM_ADS_SIGHT_DIST: Partial<Record<WeaponCategory, number>> = {
  rifle: 0.24, smg: 0.24, pistol: 0.36, shotgun: 0.85,
};

/** Magazine reload (rifle, smg, pistol, sniper): key times as reload fractions. */
export const VM_MAG_RELOAD = {
  /** Gun tilts in over [0, tiltIn] and back out over [tiltOut, 1]. */
  tiltIn: 0.14,
  tiltOut: 0.86,
  /** Fully tilted offset (camera-space m) and rotation (rad): gun raised, canted so the well faces the eye. */
  tiltPos: [-0.1, 0.1, -0.02] as const,
  tiltRot: [0.12, 0.15, -0.5] as const,
  /** Per-weapon tilt scale (short guns sit close to the eye and need less). */
  tiltScale: { pistol: 0.4, smg: 0.85 } as Partial<Record<WeaponCategory, number>>,
  /** Old magazine drops out of the well. */
  dropStart: 0.12,
  dropEnd: 0.3,
  /** How far the old magazine falls before it disappears (m). */
  dropDistance: 0.32,
  /** New magazine appears in the support hand below the well. */
  newMagShown: 0.36,
  /** Distance below the well where the new magazine starts (m). */
  newMagOffset: 0.16,
  /** New magazine slides into the well. */
  insertStart: 0.45,
  insertEnd: 0.68,
  /** Bolt / slide is worked to chamber a round. */
  chargeStart: 0.72,
  chargeEnd: 0.86,
  /** How far the bolt / slide travels back when charged (m). */
  chargeTravel: 0.055,
};

/** Shotgun reload: shells loaded one by one into the loading port. */
export const VM_SHELL_RELOAD = {
  start: 0.14,
  end: 0.84,
  shells: 4,
  /** Distance below the port where each shell starts (m). */
  shellOffset: 0.1,
};

/** Per-shot mechanism motion. */
export const VM_SHOT = {
  /** Pistol slide / rifle bolt blowback travel (m) and return speed (1/s). */
  slideTravel: 0.032,
  boltTravel: 0.022,
  blowbackReturn: 22,
  /** Shotgun pump stroke (m) and when it happens inside the fire cycle (fractions). */
  pumpTravel: 0.09,
  pumpStart: 0.18,
  pumpEnd: 0.72,
  /** Sniper bolt: handle lift (rad), pull distance (m) and key fractions of the fire cycle. */
  boltLift: 1.1,
  boltPull: 0.075,
  boltKeys: [0.1, 0.24, 0.42, 0.6, 0.76] as const,
  /** Upper limit (s) for the cycle animation, so slow guns do not drag it out. */
  maxCycle: 1.0,
};

/** Equip flourish (pistol twist, knife flip). */
export const VM_EQUIP = {
  dropY: 0.3,
  pitch: 0.8,
  pistolTwist: 1.2,
  knifeFlips: 1,
};
