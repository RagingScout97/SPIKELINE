/**
 * Every cross-system game event. UI listens to these; gameplay emits them.
 * Audio hooks (Stage 4) subscribe here too.
 */
import type { V3 } from '../utils/math';
import type { HitZone } from '../weapons/WeaponLogic';

export interface GameEvents {
  /** A weapon was fired (one per trigger pull, not per pellet). */
  shot: { shooterId: number; weaponId: string; origin: V3; dir: V3 };
  /** A tracer from muzzle to end point (one per pellet). */
  tracer: { shooterId: number; from: V3; to: V3 };
  /** Bullet hit world geometry. */
  /** Bullet/knife hit world geometry. `owner` is the collider's owner (ability walls), `damage` the shot's damage. */
  impact: { point: V3; normal: V3; owner?: unknown; damage?: number; shooterId?: number };
  /** Bullet hit a combatant. */
  hit: { attackerId: number; victimId: number; zone: HitZone; damage: number; point: V3; killed: boolean };
  /** A combatant died. */
  kill: { killerId: number; victimId: number; weaponId: string; headshot: boolean; wallbang: boolean };
  /** A combatant was (re)spawned. */
  spawn: { id: number };
  reloadStart: { id: number; weaponId: string; time: number };
  reloadEnd: { id: number; weaponId: string };
  weaponSwitch: { id: number; weaponId: string };
  jump: { id: number };
  land: { id: number; speed: number };
  footstep: { id: number; pos: V3; loud: boolean };
  /** Spike objective changes (also audio hooks). */
  spike: { kind: 'dropped' | 'pickedUp' | 'plantStart' | 'plantCancel' | 'planted' | 'defuseStart' | 'defuseCancel' | 'defused' | 'detonated'; id: number; pos: V3; site?: 'A' | 'B' };
  /** Round flow (RoundManager). */
  round: { kind: 'buyStart' | 'liveStart' | 'roundEnd' | 'sideSwap' | 'matchEnd'; round: number; winner?: 'attackers' | 'defenders'; reason?: string };
  /**
   * Deathmatch modes (tdm / ffa, DeathmatchController). Plain data so online play can
   * relay them. dmKill: a scoring kill; dmRespawn: someone re-entered the fight;
   * dmScore: the scoreline changed; dmMatchEnd: kill or time limit reached.
   */
  dmStart: { mode: 'tdm' | 'ffa'; killLimit: number; timeLimit: number };
  dmKill: { mode: 'tdm' | 'ffa'; killerId: number; victimId: number; weaponId: string; headshot: boolean; killerKills: number };
  dmRespawn: { id: number; pos: V3; yaw: number; protectFor: number };
  dmScore: { mode: 'tdm' | 'ffa'; teamScore: [number, number]; leaderId: number; leaderKills: number };
  dmMatchEnd: { mode: 'tdm' | 'ffa'; reason: 'killLimit' | 'time'; winnerSquad: number | null; winnerId: number | null; teamScore: [number, number] };
  /** Generic ability audio/visual hook (Stage 3b). */
  ability: { id: number; abilityId: string; phase: string; pos?: V3 };
}
