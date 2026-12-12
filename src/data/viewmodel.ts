/**
 * First-person weapon placement and animation timing (data-driven).
 * Positions are camera-space metres (view camera at the origin looking -Z).
 * Reload keys are fractions of the weapon's reloadTime (0..1).
 */
import type { WeaponCategory, WeaponModelKind } from './weapons';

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
export const VM_ADS_SIGHT_DIST: Partial<Record<WeaponModelKind, number>> = {
  rifle: 0.24, smg: 0.24, pistol: 0.36, shotgun: 0.85, burst: 0.2, marksman: 0.12, revolver: 0.36,
  lmg: 0.26, autoshotgun: 0.85, machinepistol: 0.36,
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

/** Equip flourish (pistol twist, knife flip, rifles roll in, a charge at the end of the draw). */
export const VM_EQUIP = {
  dropY: 0.3,
  pitch: 0.8,
  pistolTwist: 1.2,
  knifeFlips: 1,
  /** Long guns roll in from the side (rad). */
  rollIn: 0.55,
  /** Equip fractions over which the support hand works the bolt / pump / slide. */
  chargeStart: 0.55,
  chargeEnd: 0.92,
  /** Revolver cylinder spins this many turns as it is drawn. */
  cylinderSpins: 1,
};

/**
 * Per-category reload flavour on top of VM_MAG_RELOAD: an upward "slap"
 * jolt when the magazine seats and a smaller one when the bolt / slide is
 * released (camera-space metres / rad).
 */
export const VM_RELOAD_FEEL: Partial<Record<WeaponCategory, { seatJolt: number; chargeJolt: number; roll: number }>> = {
  rifle: { seatJolt: 0.018, chargeJolt: 0.012, roll: 0 },
  smg: { seatJolt: 0.022, chargeJolt: 0.014, roll: 0.15 },
  sniper: { seatJolt: 0.012, chargeJolt: 0.008, roll: -0.2 },
  pistol: { seatJolt: 0.02, chargeJolt: 0.016, roll: 0.1 },
};

/** Revolver reload: cylinder swings out, speed loader in, cylinder swings back (reload fractions). */
export const VM_REVOLVER_RELOAD = {
  /** Cylinder swing-out angle (rad, about the crane axis). */
  swing: 1.15,
  swingOut: [0.05, 0.18] as const,
  /** Gun tips muzzle-up to dump the empties. */
  dumpStart: 0.18,
  dumpEnd: 0.32,
  dumpPitch: 0.9,
  /** Speed loader appears below the cylinder, rides up and into the chambers. */
  loaderShown: 0.36,
  insertStart: 0.46,
  insertEnd: 0.64,
  loaderGone: 0.7,
  /** Distance behind the cylinder the loader starts (m). */
  loaderOffset: 0.12,
  swingIn: [0.72, 0.84] as const,
  /** Cylinder spin (turns) as it closes. */
  spin: 0.5,
};

/**
 * Knife slashes: alternate forehand (right to left, down) and backhand
 * (left to right, up). Times are fractions of the swing.
 */
export const VM_KNIFE = {
  /** Swing duration (s); shorter than the 2.2/s fire interval so it finishes. */
  duration: 0.38,
  /** Wind-up ends, the cut ends (fractions). */
  windEnd: 0.22,
  cutEnd: 0.55,
  /** Offsets at wind-up / end of cut (camera m, rad). */
  wind: { x: 0.05, y: 0.06, z: 0.04, rx: 0.25, ry: -0.35, rz: -0.7 },
  cut: { x: -0.2, y: -0.05, z: -0.12, rx: -0.35, ry: 0.7, rz: 1.1 },
  /** Idle sway: slow breathing tilt of the blade (rad). */
  idleTilt: 0.04,
};
