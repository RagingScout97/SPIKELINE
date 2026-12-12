/**
 * Bot AI tuning (seconds, metres, radians). Every number the AI uses lives here so
 * difficulty can be tuned without touching logic. Target feel: "basic-but-fair" —
 * human-like reaction (~0.25–0.45 s), aim that settles over time instead of lasering
 * at range, but competent at close range.
 */
import type { WeaponCategory } from './weapons';

/** Fire discipline for one weapon category. */
export interface BurstDef {
  /** Shots per burst (inclusive range). Semi-autos use 1 (taps). */
  min: number;
  max: number;
  /** Pause between bursts / taps (s), lets spray and bloom reset. */
  pauseMin: number;
  pauseMax: number;
  /** Inside this distance the burst length is multiplied by `closeSprayMult`. */
  closeRange: number;
  closeSprayMult: number;
  /** Stop moving before firing (counter-strafe) — rifles and snipers. */
  stopToShoot: boolean;
  /** Extra seconds of tracking before the first shot of an engagement (sniper settle). */
  settleTime: number;
  /** Close the distance when farther than this (m); 0 = never push in. */
  pushRange: number;
}

export const BOTS = {
  /** Vision range (m) while nearsighted (Stage 3b status). */
  nearsightRange: 6,
  /** Aim-error multiplier floor while concussed (1 = initial error never shrinks). */
  concussErrorFloor: 1,
  /** Log state transitions (console.debug). Can also be set per bot. */
  debug: false,

  // ---- Perception
  /** Seconds between vision checks per bot (staggered by id). */
  perceptionInterval: 0.12,
  visionRange: 60,
  /** Half-angle of the vision cone. */
  visionHalfFov: (110 / 2) * (Math.PI / 180),
  /** Enemies this close are noticed regardless of facing (peripheral / "feel"). */
  peripheralRange: 4,
  /** Loud footsteps heard within this distance. */
  hearingFootstep: 24,
  /** Gunshots heard within this distance. */
  hearingShot: 50,
  /** How long a heard/seen alert keeps the bot looking at it. */
  alertMemory: 3.5,
  /** Seconds a lost target is remembered (aiming at last seen position). */
  targetMemory: 3.0,
  /** Lost target this long (s) → aggressive bots go investigate. */
  chaseDelay: 1.0,
  /**
   * Bots travelling on a non-aggressive plan (rotating, staging) only report enemies
   * farther than this instead of stopping to fight them, unless hit within
   * `transitHitMemory` seconds (no long coin-flip duels mid-route).
   */
  transitEngageRange: 38,
  transitHitMemory: 2.5,
  /** Heard enemies closer than this make aggressive bots investigate. */
  investigateRange: 22,
  /** Give up an investigation after this long. */
  investigateTimeout: 9,

  // ---- Reaction + aim (reaction times, aim error size/shrink, head chance and turn
  // speed depend on difficulty: see BOT_SKILL below)
  /** Re-acquiring a target lost for less than this keeps a short reaction (BotSkill.reacquireReaction). */
  reacquireWindow: 1.2,
  /** Aim error never shrinks below this many metres per metre of distance (no lasers at 40 m+). */
  aimErrorFloorPerMetre: 0.008,
  /** Initial offset magnitude is rolled in [this, 1] × the full size (never starts dead-on). */
  aimErrorMinRoll: 0.5,
  /** Enemy appearing within this angle of where the bot already aims (holding an angle)... */
  preAimAngle: 0.2,
  /** ...gets this reaction multiplier and initial aim-error multiplier. */
  preAimReactionMult: 0.7,
  preAimErrorMult: 0.6,
  /** Small wobble (m per metre of distance), re-rolled every `aimJitterPeriod`. */
  aimJitterPerMetre: 0.003,
  aimJitterPeriod: 0.25,
  /** Exponential smoothing rate (1/s) of the view toward the desired aim. */
  aimSmoothing: 13,
  /** Smoothing / turn rate when just looking around (not fighting). */
  lookSmoothing: 6,
  lookTurnSpeed: 5,
  /** Fire when the crosshair is within this many metres of the intended point. */
  fireTolerance: 0.22,
  /** Never fire more than this far off (rad), even at point-blank. */
  fireToleranceMaxAngle: 0.12,
  /** Aim heights above the feet (standing body, scaled with crouch). */
  headHeight: 1.62,
  chestHeight: 1.2,

  // ---- Fire discipline
  burst: {
    rifle:   { min: 3, max: 5, pauseMin: 0.22, pauseMax: 0.4, closeRange: 9, closeSprayMult: 2.2, stopToShoot: true, settleTime: 0, pushRange: 0 },
    smg:     { min: 6, max: 10, pauseMin: 0.15, pauseMax: 0.3, closeRange: 10, closeSprayMult: 1.6, stopToShoot: false, settleTime: 0, pushRange: 24 },
    sniper:  { min: 1, max: 1, pauseMin: 0.3, pauseMax: 0.5, closeRange: 0, closeSprayMult: 1, stopToShoot: true, settleTime: 0.35, pushRange: 0 },
    shotgun: { min: 1, max: 1, pauseMin: 0.05, pauseMax: 0.15, closeRange: 0, closeSprayMult: 1, stopToShoot: false, settleTime: 0, pushRange: 9 },
    pistol:  { min: 1, max: 1, pauseMin: 0.14, pauseMax: 0.28, closeRange: 0, closeSprayMult: 1, stopToShoot: false, settleTime: 0, pushRange: 0 },
    knife:   { min: 1, max: 1, pauseMin: 0.1, pauseMax: 0.2, closeRange: 0, closeSprayMult: 1, stopToShoot: false, settleTime: 0, pushRange: 1 },
    spike:   { min: 0, max: 0, pauseMin: 1, pauseMax: 1, closeRange: 0, closeSprayMult: 1, stopToShoot: false, settleTime: 0, pushRange: 0 },
  } satisfies Record<WeaponCategory, BurstDef>,
  /** Horizontal speed (m/s) at or below which a "stop to shoot" weapon fires. */
  counterStrafeSpeed: 0.9,
  /** Rifles may spray on the move inside this distance. */
  rifleRunGunRange: 4,
  /** Strafe direction changes every [min, max] seconds while fighting. */
  strafeMin: 0.35,
  strafeMax: 0.9,
  /** Rifles ADS on targets farther than this; snipers always ADS when fighting. */
  rifleAdsRange: 20,
  /**
   * Peeking styles, rolled per engagement. Crouch-peek: crouch while firing (stops
   * moving); strafe-shoot: keep walking side to side while firing (rifles too);
   * jump-peek: hop out sideways toward a target that just broke line of sight.
   */
  peek: {
    crouchChance: 0.25,
    /** Max seconds crouched per engagement, and never inside this range (strafe instead). */
    crouchMaxTime: 2.5,
    crouchMinRange: 5,
    strafeShootChance: 0.3,
    /** Strafe-shooting rifles fire up to this range while moving at walk speed. */
    strafeShootMaxRange: 16,
    /** Chance to jump-peek when a target was just lost (per loss), with a cooldown and a per-engagement cap. */
    jumpPeekChance: 0.35,
    jumpPeekCooldown: 4,
    maxJumpPeeks: 2,
    /** Seconds after losing sight before a jump-peek may start. */
    jumpPeekDelay: 0.35,
    /** Run-and-gun weapons hop on a strafe flip with this chance inside `closeJumpRange` (same cooldown). */
    closeJumpChance: 0.12,
    closeJumpRange: 8,
  },
  // ---- Holding an angle
  /** Seconds between shifts among a hold spot's nearby alternative points. */
  holdShiftMin: 3,
  holdShiftMax: 8,
  /** Alternative hold points are this far to the side of / behind the main spot. */
  holdAltOffset: 1.7,
  /** Idle scan: the view sweeps ± this angle (rad) around the held angle, with this period (s). */
  holdScanAngle: 0.22,
  holdScanPeriod: 5,
  /** A sound or reveal makes a holder reposition to the alt with the best view of it (once per this many s). */
  holdReactCooldown: 2.5,
  /** Team intel (sightings / sounds / reveals) younger than this and nearer than `holdIntelRange` is watched. */
  holdIntelAge: 2.5,
  holdIntelRange: 32,
  /** Reload when nothing is visible and the mag is below this fraction. */
  reloadFraction: 0.5,
  /** No enemy seen for this long counts as "safe" to reload. */
  reloadSafeTime: 1.2,

  // ---- Health / cover
  /** Seek cover below this HP while fighting. */
  coverHp: 35,
  coverSearchRadius: 16,
  /** Nodes checked for cover per search (each costs one vision raycast). */
  coverMaxChecks: 10,
  /** Non-'cover'-tagged nodes are penalised by this many metres. */
  coverTagBonus: 4,
  /** Stay in cover this long after arriving (reloading / waiting). */
  coverHoldTime: 3,
  /** Minimum time between cover searches. */
  coverCooldown: 6,
  coverTimeout: 5,

  // ---- Navigation / movement
  /** Waypoint counts as reached within this horizontal distance. */
  waypointReach: 0.7,
  /** Destination counts as reached within this distance. */
  arriveRadius: 0.9,
  /** Leave HOLD and walk back when pushed farther than this from the plan spot. */
  holdLeash: 2.0,
  /** Re-plan the route when the goal moves farther than this. */
  repathGoalMove: 1.5,
  /** Minimum seconds between path searches (except forced). */
  repathMinInterval: 0.3,
  /** Seconds between "can I skip the next waypoint?" checks. */
  lookAheadInterval: 0.2,
  /** Stuck check: progress window (s) and minimum distance moved in it (m). */
  stuckWindow: 0.8,
  stuckMinMove: 0.45,
  /** After getting stuck, paths avoid ability walls (temporary colliders) for this long (s). */
  avoidDynamicTime: 12,
  /** Duration of a jump + sidestep unstick manoeuvre. */
  unstickTime: 0.6,
  /** Teammates closer than this push each other apart (no body collision between bots). */
  separationRadius: 1.2,
  separationWeight: 0.8,
  /** Look this far along the path while moving. */
  lookAheadDistance: 6,
  /**
   * Body separation (any team): after moving, a bot steps itself out of any
   * character it overlaps (collision-checked against the world, so it never
   * pushes into walls). Characters are this far apart at least (2 × body radius).
   */
  bodySeparation: 0.6,
  /** Head-on avoidance: a character this close ahead on the path makes the bot veer right. */
  avoidRange: 1.8,
  avoidWeight: 0.7,

  // ---- Objective
  /** Keep planting despite a visible enemy past this plant progress. */
  plantCommit: 0.7,
  /** Defuse is "critical" (ignore enemies) when spare time after finishing is below this. */
  defuseCriticalSlack: 4,
  /** Spike pickup/defuse approach radius (must be < RULES.spikeInteractRange). */
  spikeApproachRadius: 0.7,
} as const;

/** Bot difficulty preset (main menu setting). */
export type BotDifficulty = 'easy' | 'normal' | 'hard';
export const BOT_DIFFICULTIES: readonly BotDifficulty[] = ['easy', 'normal', 'hard'];

/**
 * Skill numbers that change with difficulty (they replace the same-named BOTS
 * values). Hard = the original Stage 3 tuning; normal and easy react later, start
 * with wider aim error that tightens slower, aim for the head less and re-react
 * slower when you peek back out.
 */
export interface BotSkill {
  reactionMin: number;
  reactionMax: number;
  /** Reaction (s) when re-spotting a target lost for less than BOTS.reacquireWindow. */
  reacquireReaction: number;
  aimErrorBase: number;
  aimErrorPerMetre: number;
  aimErrorShrink: number;
  aimErrorMinFrac: number;
  headAimChance: number;
  aimTurnSpeed: number;
  /** Multiplier on hearing ranges (footsteps, shots). */
  hearingMult: number;
}

export const BOT_SKILL: Record<BotDifficulty, BotSkill> = {
  easy:   { reactionMin: 0.55, reactionMax: 0.85, reacquireReaction: 0.35, aimErrorBase: 0.65, aimErrorPerMetre: 0.03,  aimErrorShrink: 0.9, aimErrorMinFrac: 0.3,  headAimChance: 0.08, aimTurnSpeed: 5, hearingMult: 0.6 },
  normal: { reactionMin: 0.38, reactionMax: 0.62, reacquireReaction: 0.22, aimErrorBase: 0.45, aimErrorPerMetre: 0.021, aimErrorShrink: 1.3, aimErrorMinFrac: 0.18, headAimChance: 0.2,  aimTurnSpeed: 7, hearingMult: 0.8 },
  hard:   { reactionMin: 0.25, reactionMax: 0.45, reacquireReaction: 0.1,  aimErrorBase: 0.3,  aimErrorPerMetre: 0.014, aimErrorShrink: 1.9, aimErrorMinFrac: 0.12, headAimChance: 0.35, aimTurnSpeed: 9, hearingMult: 1 },
};

let activeDifficulty: BotDifficulty = 'normal';
/** Sets the difficulty used by bots created or updated from now on. */
export function setBotDifficulty(d: BotDifficulty): void { if (BOT_SKILL[d]) activeDifficulty = d; }
export function botDifficulty(): BotDifficulty { return activeDifficulty; }
/** Current skill numbers. */
export function botSkill(): BotSkill { return BOT_SKILL[activeDifficulty]; }

/** Team-tactics tuning used by BotDirector. */
export const BOT_TACTICS = {
  /** Seconds between director re-plans. */
  replanInterval: 0.25,
  // ---- Attack
  /** Attacker groups stage this far (path distance, m) before the site entrance. */
  stageDistance: 9,
  /** Extra distance per additional member on the same lane (a loose column, not a stack). */
  stageSpacing: 2.5,
  /** Furthest stage distance searched for a spot without sight of the site. */
  stageMaxDistance: 20,
  /** A member counts as staged within this distance of its stage spot. */
  stageReadyRadius: 3.5,
  /** Wait this long after everyone is staged, then execute. */
  stageSettle: 1.5,
  /** Execute anyway this long after live start... */
  executeTimeout: 42,
  /** ...or when this little round time is left. */
  executeTimeLeft: 45,
  /** Carrier waits this long after the execute call so entry fraggers go first. */
  carrierDelay: 1.2,
  /** Site nodes within this distance of the site centre are entry / retake spots. */
  siteAreaRadius: 15,
  /** Post-plant positions: distance band from the spike, with sight of it. */
  postPlantMin: 4,
  postPlantMax: 17,
  /** Lurkers walk (silent) within this distance of their stage spot. */
  lurkWalkRange: 22,
  /**
   * Round plans (weights). default: main group + a lurker on another site's lane,
   * slow execute; rush: everyone down the main lane, no staging; split: main group +
   * a flank group through the site's connector, executing together.
   */
  planWeights: { default: 0.4, rush: 0.25, split: 0.35 },
  /** Split: bots sent through the connector (at least 2 stay on the main lane). */
  splitFlankers: 2,
  /** Default plan: chance one bot flanks through the connector too (routes vary round to round). */
  defaultFlankChance: 0.5,
  /** Default: extra wait (s) after the group is staged, rolled in [min, max]. */
  defaultDelayMin: 4,
  defaultDelayMax: 14,
  /** Default: the lurker joins the execute this long after it starts (cuts rotations first). */
  lurkJoinDelay: 7,
  /** Execute at once when this many more attackers than defenders are alive. */
  advantageExecute: 2,
  // ---- Defence
  /** Defensive hold spots: distance band from the entrance they watch. */
  holdMin: 5,
  holdMax: 20,
  /** Hold spot preference bonuses. */
  holdCoverBonus: 3,
  holdPlatformBonus: 2,
  /** Site "heat" from reports; rotate when one site reaches this. */
  rotateHeat: 2.0,
  heatDecay: 0.25,
  heatSighting: 1.0,
  heatSound: 0.35,
  heatCarrier: 3.0,
  /** Reports within this distance of a site centre count for that site. */
  heatRadius: 26,
  /** Mid holder: how far down the lane it looks (sight lines past this are not used). */
  midViewMax: 45,
  /** Mid spots with a view near this distance are preferred; longer lanes are penalised (no 60 m duels). */
  midViewPrefer: 22,
  midLongViewPenalty: 0.8,
  /** Cold-site anchors only leave their site when the hot site's heat exceeds this. */
  anchorRotateHeat: 5,
  /** Defenders hold aggressively (investigate noises) with this many more alive than attackers. */
  advantageAggressive: 2,
  /**
   * Retake vs save after a plant: save when outnumbered by at least `saveOutnumberedBy`
   * with at most `saveMaxAllies` alive, or when the nearest defender cannot reach and
   * defuse in time (straight-line distance / runSpeed × this factor).
   */
  saveOutnumberedBy: 2,
  saveMaxAllies: 2,
  saveTravelFactor: 1.4,
  /** Saving bots hide at least this far beyond the blast radius. */
  saveMargin: 6,
  /** Outnumbered defenders still retake (hunt) with this chance, rolled once per plant. */
  outnumberedRetakeChance: 0.5,
  /** Post-plant attackers leave the blast this many seconds before they would need to. */
  fleeBlastLead: 2.5,
  /** Retake: group up this far (path distance) short of the spike... */
  retakeStageDistance: 16,
  /** ...and go in when everyone is there, the spike timer drops below this... */
  retakeRushTimer: 26,
  /** ...or this many seconds (plus 20 s travel allowance) after the plant. */
  retakeStageWait: 4,
} as const;
