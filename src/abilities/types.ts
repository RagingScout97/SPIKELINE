/**
 * Agent & ability framework types (Stage 3b).
 *
 * An AgentDef owns four AbilityDefs (slots Z / Q / E / X). Each AbilityDef names
 * a `kind`: the behaviour registered in abilities/registry.ts by one of the
 * files in abilities/kinds/. Behaviours spawn AbilityEntities (projectiles,
 * smokes, walls, traps, zones) that AbilitySystem updates every frame and
 * AbilityView renders from their generic `shape`.
 *
 * Audio/VFX hook: every ability emits `ability` bus events
 *   { id: owner, abilityId, phase, pos? }
 * with phase one of ABILITY_PHASES below.
 */
import type { V3 } from '../utils/math';
import type { Combatant } from '../entities/Combatant';
import type { Box } from '../physics/CollisionWorld';
import type { AbilitySystem } from './AbilitySystem';

export type AbilitySlot = 'ability1' | 'ability2' | 'signature' | 'ultimate';
export const ABILITY_SLOTS: readonly AbilitySlot[] = ['ability1', 'ability2', 'signature', 'ultimate'];
export type AgentRole = 'Duelist' | 'Controller' | 'Initiator' | 'Sentinel';

/** Event phases sent on the bus (sound designers hook these names). */
export const ABILITY_PHASES = ['cast', 'deny', 'bounce', 'impact', 'windup', 'activate', 'trigger', 'hit', 'expire', 'destroyed', 'ultReady', 'orb'] as const;
export type AbilityPhase = typeof ABILITY_PHASES[number];

export interface AbilityDef {
  id: string;
  name: string;
  slot: AbilitySlot;
  /** Behaviour id registered in abilities/registry.ts. */
  kind: string;
  /** One-line description for the agent select screen and HUD tooltip. */
  description: string;
  /** Charges held at most. */
  maxCharges: number;
  /** Charges given free at the start of each half (and refilled each round for signatures). */
  freeCharges: number;
  /** Credits per extra charge in the buy phase (0 = not purchasable). */
  price: number;
  /** Signature recharge time in seconds (0 = no recharge). */
  recharge: number;
  /** Ultimate cost in ult points (ultimate slot only). */
  ultPoints?: number;
  /** Tuning values read by the behaviour (radius, duration, damage…). */
  params: Record<string, number>;
  color: string;
}

export interface AgentDef {
  id: string;
  name: string;
  role: AgentRole;
  color: string;
  bio: string;
  abilities: [AbilityDef, AbilityDef, AbilityDef, AbilityDef];
}

/** Generic render description; AbilityView draws it, no per-kind rendering code needed. */
export interface ShapeDesc {
  type: 'sphere' | 'box' | 'cylinder' | 'ring' | 'orb' | 'beam';
  color: string;
  opacity: number;
  /** Full size in metres (sphere: x = diameter; ring/cylinder: x = diameter, y = height; beam: x = length). */
  size: V3;
  /** Glowing (unlit) material. */
  glow?: boolean;
  /** Visible only to the owner's team (traps, cameras). */
  allyOnly?: boolean;
  /** Pulse animation speed (0 = steady). */
  pulse?: number;
  /** Rotation about Y (radians) for boxes/beams. */
  yaw?: number;
  /**
   * Tilt up (radians, + = up) applied before `yaw`: a beam's length axis
   * (local X) or a box's forward axis (local −Z, its `size.z` length) rises
   * by this angle, so pitched beams/waves follow the caster's aim.
   */
  pitch?: number;
  /**
   * Particle look (AbilityView): replaces/augments the plain mesh with pooled
   * camera-facing sprites. 'smoke' = billowing volume of radius size.x/2;
   * 'fire' = burning ground patch; 'flash' = glowing grenade (charge = windup
   * 0..1); 'flare' = flash pop; 'shock' = cone blast; 'wave' = lane wave
   * (charge = build-up; size.y > 1 = erupted); 'seeker' = hunting drone;
   * 'pad' = launch pad; 'rope' = grapple line; 'vortex' = gravity ring;
   * 'darkwave' = Blackout cloud / shock ring.
   */
  fx?: 'smoke' | 'fire' | 'flash' | 'flare' | 'shock' | 'wave' | 'seeker' | 'pad' | 'rope' | 'vortex' | 'darkwave';
  /** Leaves a particle trail while moving: additive sparks or grey puffs. */
  trail?: 'glow' | 'smoke';
  /** 0..1 effect intensity for `fx` (flash windup, wave build-up). */
  charge?: number;
  /** Floor height under a 'smoke' volume: sprites fade out softly where they meet it. */
  ground?: number;
}

export interface AbilityEntity {
  uid: number;
  kind: string;
  abilityId: string;
  ownerId: number;
  /** Squad of the owner (0/1 in team modes; unique per player in FFA). Teams swap sides at half; squads do not. */
  squad: number;
  pos: V3;
  vel: V3;
  radius: number;
  /** Seconds alive so far / total lifetime (Infinity = until removed). */
  age: number;
  life: number;
  /** Free-form state for the behaviour. */
  state: string;
  /** Numbers for the behaviour (timers, hp, counters). */
  data: Record<string, number>;
  /** Blocks line of sight (smokes, walls) — tested by AbilitySystem.blocksSight. */
  blocksSight: boolean;
  /** Hit points for destructible entities (walls, traps, drones); bullets damage them. */
  hp: number;
  shape: ShapeDesc | null;
  /** Colliders added to the CollisionWorld (removed with the entity). */
  colliders: Box[];
  /** Set to true to remove at the end of the frame. */
  dead: boolean;
}

/** What a bot knows when deciding whether to use an ability. */
export interface BotSituation {
  side: 'attackers' | 'defenders';
  live: boolean;
  /** Visible enemy (or null) and its distance. */
  enemy: Combatant | null;
  enemyDist: number;
  /** Last known enemy position (seen or heard), or null. */
  lastEnemyPos: V3 | null;
  /** Attackers are executing onto a site right now. */
  executing: boolean;
  /** The site the bot's squad is attacking/holding, or null. */
  sitePos: V3 | null;
  spikePlanted: boolean;
  spikePos: V3;
  hp: number;
  /** Seconds left in the round. */
  timeLeft: number;
  /** Enemies known to be alive (scoreboard knowledge). */
  enemiesAlive: number;
  /** The spike is lying on the ground (carrier died). */
  spikeDropped: boolean;
}

/** Behaviour of an ability kind. */
export interface AbilityKind {
  /** Called on activation; return false to refuse (no charge spent). */
  activate(sys: AbilitySystem, user: Combatant, def: AbilityDef): boolean;
  /** Per-frame update for entities of this kind (set ent.dead to remove). */
  update?(sys: AbilitySystem, ent: AbilityEntity, dt: number): void;
  /** Called when bullets hit a destructible entity; default: subtract hp, destroy at 0. */
  onDamage?(sys: AbilitySystem, ent: AbilityEntity, amount: number, attackerId: number): void;
  /**
   * Bot policy: decide whether to use this ability now. May turn the bot
   * (yaw/pitch) and must call sys.activate itself. Return true if used.
   */
  botUse?(sys: AbilitySystem, bot: Combatant, def: AbilityDef, s: BotSituation): boolean;
}
