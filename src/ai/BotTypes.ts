/**
 * Contract between the game and bot AI. Game builds one BotContext per match,
 * one BotDirector per side, and one BotController per bot combatant.
 */
import type { CollisionWorld } from '../physics/CollisionWorld';
import type { ShootingSystem } from '../weapons/ShootingSystem';
import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/events';
import type { Combatant } from '../entities/Combatant';
import type { MapDef } from '../map/MapTypes';
import type { SpikeInfo } from '../gameplay/SpikeSystem';
import type { Rng } from '../utils/rng';
import type { V3 } from '../utils/math';

/** Round phase as seen by bots (RoundManager owns the real state machine). */
export type RoundPhase = 'buy' | 'live' | 'planted' | 'roundEnd' | 'matchEnd';

export interface BotContext {
  world: CollisionWorld;
  map: MapDef;
  shooting: ShootingSystem;
  bus: EventBus<GameEvents>;
  rng: Rng;
  combatants(): readonly Combatant[];
  /** Live spike state (read-only). */
  spike: SpikeInfo;
  phase(): RoundPhase;
  /** Seconds left in the current phase. */
  timeLeft(): number;
  /**
   * Vision test between two eye points. Defaults to world line-of-sight; Stage 3b
   * adds smoke volumes here, so bots must use this (never world.lineClear directly) for sight.
   */
  canSee(from: V3, to: V3): boolean;
  /** Enemies bots must not notice or shoot right now (deathmatch spawn protection). */
  ignore?(e: Combatant): boolean;
}
