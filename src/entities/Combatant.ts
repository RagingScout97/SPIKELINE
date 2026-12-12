/**
 * Logical state of anyone who can fight (human or bot). Rendering lives in
 * CharacterModel; this is the data the rules, hit detection and AI read.
 */
import { StatusEffects } from '../gameplay/StatusEffects';
import type { TeamId } from '../data/teams';
import { MOVEMENT } from '../data/movement';
import { crouchFromHeight, holdOf, rayHitboxes, type HitPose } from './hitboxes';
import { Health } from '../gameplay/Health';
import { createMover, type MoverState } from '../player/Movement';
import type { WeaponInstance } from '../weapons/WeaponLogic';
import type { HitZone } from '../weapons/WeaponLogic';
import type { V3 } from '../utils/math';
import type { WeaponSlot } from '../data/weapons';

export class Combatant {
  readonly mover: MoverState;
  readonly health: Health;
  /** Ability status effects (blind, slow, haste, reveal, …). */
  readonly status = new StatusEffects();
  /** View yaw (radians, 0 = -Z) and pitch (+ up). */
  yaw = 0;
  pitch = 0;
  /** Weapon in each slot (null = empty). */
  readonly loadout: Record<WeaponSlot, WeaponInstance | null> = { primary: null, secondary: null, melee: null, spike: null };
  activeSlot: WeaponSlot = 'secondary';
  ads = false;
  /** True while the interact key (plant/defuse) is held — set by PlayerController or a bot brain. */
  interact = false;
  /** Squad identity that persists across side swaps (score is per squad). */
  squad: number = 0;
  /** Agent id (Stage 3b) — empty until agent select exists. */
  agentId = '';
  /** Agent skin id (src/data/agentSkins.ts); '' or another agent's skin = a bot's random / the default. */
  skinId = '';
  /** Weapon id → weapon skin id this player picked (remote players; shown on their gun). */
  weaponSkins: Record<string, string> | null = null;
  kills = 0;
  deaths = 0;
  /** Seconds since death (for animation/respawn). */
  deadTime = 0;

  constructor(readonly id: number, public name: string, public team: TeamId, readonly isPlayer: boolean, maxHp: number) {
    this.mover = createMover(0, 0, 0);
    this.health = new Health(maxHp);
  }

  get alive(): boolean { return this.health.alive; }
  get pos(): V3 { return this.mover.body.pos; }
  get weapon(): WeaponInstance | null { return this.loadout[this.activeSlot]; }

  /** Eye position in world space (writes into `out`). */
  eye(out: V3): V3 {
    const p = this.mover.body.pos;
    out.x = p.x; out.z = p.z;
    out.y = p.y + MOVEMENT.standEye + (MOVEMENT.crouchEye - MOVEMENT.standEye) * this.mover.crouch;
    return out;
  }

  /** Unit view direction from yaw/pitch (writes into `out`). */
  forward(out: V3): V3 {
    const cp = Math.cos(this.pitch);
    out.x = -Math.sin(this.yaw) * cp; out.y = Math.sin(this.pitch); out.z = -Math.cos(this.yaw) * cp;
    return out;
  }

  /** Teleports to a spawn point, full health, standing. */
  placeAt(x: number, y: number, z: number, yaw: number): void {
    const b = this.mover.body;
    b.pos.x = x; b.pos.y = y; b.pos.z = z;
    b.vel.x = b.vel.y = b.vel.z = 0;
    b.grounded = false;
    this.mover.crouch = 0; this.mover.crouching = false;
    this.yaw = yaw; this.pitch = 0;
    this.deadTime = 0;
  }
}

/**
 * True when `a` and `b` fight each other: different side, or different squad
 * (free-for-all gives every combatant its own squad, so everyone is hostile).
 */
export function isHostile(a: Combatant, b: Combatant): boolean {
  return a !== b && (a.team !== b.team || a.squad !== b.squad);
}

/** The pose the hit test uses for `c` (feet, facing, crouch, how the weapon is held). */
export function hitPose(c: Combatant): HitPose {
  return { pos: c.mover.body.pos, yaw: c.yaw, crouch: crouchFromHeight(c.mover.body.height), hold: holdOf(c.weapon?.def.category) };
}

/** Ray vs one combatant's posed hitboxes. Returns nearest zone + distance, or null. */
export function rayCombatant(c: Combatant, o: V3, d: V3, maxDist: number): { zone: HitZone; distance: number } | null {
  return rayHitboxes(hitPose(c), o, d, maxDist);
}
