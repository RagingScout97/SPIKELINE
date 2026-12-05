/**
 * Round / match state machine. Pure logic (unit-tested). Design: design/game-brief.md.
 *
 * States and transitions:
 * | From     | Condition                                   | To        |
 * |----------|---------------------------------------------|-----------|
 * | buy      | buy timer reaches 0                         | live      |
 * | live     | spike planted                               | planted   |
 * | live     | all attackers dead                          | roundEnd (defenders win) |
 * | live     | all defenders dead                          | roundEnd (attackers win) |
 * | live     | round timer reaches 0                       | roundEnd (defenders win) |
 * | planted  | spike detonated                             | roundEnd (attackers win) |
 * | planted  | spike defused                               | roundEnd (defenders win) |
 * | planted  | all defenders dead                          | roundEnd (attackers win) |
 * | planted  | all attackers dead                          | (stay — defenders must still defuse) |
 * | roundEnd | end timer reaches 0, a squad has enough wins | matchEnd  |
 * | roundEnd | end timer reaches 0                         | buy (next round; sides swap at half) |
 */
import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/events';
import type { TeamId } from '../data/teams';
import type { RoundPhase } from '../ai/BotTypes';
import type { SpikeInfo } from './SpikeSystem';
import { RULES, type Rules } from '../data/rules';

export type Squad = 0 | 1;

export interface RoundResult {
  round: number;
  winnerSide: TeamId;
  winnerSquad: Squad;
  reason: string;
}

export class RoundManager {
  phase: RoundPhase = 'buy';
  /** 1-based round number. */
  round = 1;
  timeLeft = 0;
  /** Round wins per squad. */
  readonly score: [number, number] = [0, 0];
  /** Which side each squad plays this half. Squad 0 (the human's) starts attacking. */
  readonly sideOf: [TeamId, TeamId] = ['attackers', 'defenders'];
  readonly history: RoundResult[] = [];
  winner: Squad | null = null;
  lastResult: RoundResult | null = null;

  constructor(private bus: EventBus<GameEvents>, private rules: Rules = RULES) {}

  /** Squad currently playing `side`. */
  squadOf(side: TeamId): Squad { return this.sideOf[0] === side ? 0 : 1; }

  startMatch(): void {
    this.round = 1;
    this.score[0] = this.score[1] = 0;
    this.sideOf[0] = 'attackers'; this.sideOf[1] = 'defenders';
    this.history.length = 0;
    this.winner = null; this.lastResult = null;
    this.enterBuy();
  }

  private enterBuy(): void {
    this.phase = 'buy';
    this.timeLeft = this.rules.buyTime;
    this.bus.emit('round', { kind: 'buyStart', round: this.round });
  }

  /** Skips the rest of the buy phase (e.g. everyone ready). */
  skipBuy(): void { if (this.phase === 'buy') this.timeLeft = 0; }

  /**
   * Advances timers and checks win conditions.
   * @param aliveAttackers living combatants on the attacking side
   * @param aliveDefenders living combatants on the defending side
   */
  update(dt: number, aliveAttackers: number, aliveDefenders: number, spike: SpikeInfo): void {
    switch (this.phase) {
      case 'buy':
        this.timeLeft -= dt;
        if (this.timeLeft <= 0) {
          this.phase = 'live';
          this.timeLeft = this.rules.roundTime;
          this.bus.emit('round', { kind: 'liveStart', round: this.round });
        }
        break;
      case 'live':
        this.timeLeft -= dt;
        if (spike.phase === 'planted') { this.phase = 'planted'; this.timeLeft = spike.timer; break; }
        if (aliveAttackers === 0) this.endRound('defenders', 'Attackers eliminated');
        else if (aliveDefenders === 0) this.endRound('attackers', 'Defenders eliminated');
        else if (this.timeLeft <= 0) { this.timeLeft = 0; this.endRound('defenders', 'Time expired'); }
        break;
      case 'planted':
        this.timeLeft = spike.timer;
        if (spike.phase === 'detonated') this.endRound('attackers', 'Spike detonated');
        else if (spike.phase === 'defused') this.endRound('defenders', 'Spike defused');
        else if (aliveDefenders === 0) this.endRound('attackers', 'Defenders eliminated');
        // All attackers dead after plant: the round continues until defuse or detonation.
        break;
      case 'roundEnd':
        this.timeLeft -= dt;
        if (this.timeLeft <= 0) this.nextRound();
        break;
      case 'matchEnd':
        break;
    }
  }

  private endRound(side: TeamId, reason: string): void {
    const squad = this.squadOf(side);
    this.score[squad]++;
    const result: RoundResult = { round: this.round, winnerSide: side, winnerSquad: squad, reason };
    this.history.push(result);
    this.lastResult = result;
    this.phase = 'roundEnd';
    this.timeLeft = this.rules.roundEndTime;
    this.bus.emit('round', { kind: 'roundEnd', round: this.round, winner: side, reason });
  }

  private nextRound(): void {
    if (this.score[0] >= this.rules.roundsToWin || this.score[1] >= this.rules.roundsToWin) {
      this.winner = this.score[0] > this.score[1] ? 0 : 1;
      this.phase = 'matchEnd';
      this.timeLeft = 0;
      this.bus.emit('round', { kind: 'matchEnd', round: this.round });
      return;
    }
    this.round++;
    if (this.round === this.rules.halfLength + 1) {
      const t = this.sideOf[0]; this.sideOf[0] = this.sideOf[1]; this.sideOf[1] = t;
      this.bus.emit('round', { kind: 'sideSwap', round: this.round });
    }
    this.enterBuy();
  }
}
