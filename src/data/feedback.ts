/**
 * Combat feedback tuning (Stage 6 CP3): how shots, hits and incoming damage read
 * on screen. Times in seconds, sizes in metres (world) or CSS px (HUD).
 */
export const FEEDBACK = {
  tracer: {
    /** Visible streak length (m) that travels from muzzle to impact. */
    length: 4.5,
    /** Travel speed of the streak (m/s): slower than a real bullet so the eye can follow it. */
    speed: 240,
    /** Streak core radius (m) and glow radius (m). */
    radius: 0.024,
    glowRadius: 0.06,
    /** Peak opacity of core / glow. */
    opacity: 1,
    glowOpacity: 0.45,
    /** Minimum time a tracer stays visible (very short shots still show). */
    minLife: 0.05,
    /** Fade after the streak reaches its end (s). */
    fade: 0.06,
    /** Thin line from the muzzle to the streak head: shows the whole shot path, fades over trailLife. */
    trailRadius: 0.01,
    trailOpacity: 0.55,
    trailLife: 0.22,
  },
  /** Third-person muzzle flash (other players / bots). */
  muzzle: {
    size: 0.32,
    life: 0.06,
    /** Where a third-person gun's muzzle sits relative to the eye: right, down, forward (m). */
    offsetRight: 0.24,
    offsetDown: 0.32,
    offsetForward: 0.72,
  },
  /** Bullet holes on world geometry. */
  decal: {
    size: 0.14,
    life: 10,
    fade: 2,
    pool: 96,
  },
  /** Spark / dust bursts. */
  impact: { count: 7, speed: 2.6, size: 0.06 },
  hitBurst: { count: 9, headCount: 14, speed: 3.2 },
  /** Hit marker on your hits (CSS px, s). */
  hitmarker: { time: 0.22, killTime: 0.45, popScale: 1.5 },
  /** Floating damage numbers on your hits. */
  damageNumber: { life: 0.8, rise: 46, pool: 16 },
  /** Being hit: directional arcs, screen flash and view flinch. */
  hurt: {
    /** Arc life (s) and radius from screen centre (px). */
    arcLife: 1.6,
    arcRadius: 150,
    /** Vignette strength: base + per point of damage (capped at 1). */
    flashBase: 0.35,
    flashPerDamage: 0.012,
    flashTime: 0.55,
    /** View flinch (rad) per point of damage, capped, recovering at `flinchRecover` 1/s. */
    flinchPerDamage: 0.0012,
    flinchMax: 0.06,
    flinchRecover: 9,
    /** Armor-break cue duration. */
    armorBreakTime: 0.7,
  },
} as const;
