/**
 * Online sync for the 5v5 spike mode (net/sync.ts ModeAdapter): the host's
 * round state, spike state, credits and round history in a compact array
 * form, plus the client's buy/sell actions.
 *
 * Other modes plug in the same way: list their bus events in `events`, pack
 * their score/timer state in writeState/readState, and hand a leaving
 * player's character to their AI in replaceWithBot.
 */
import type { MatchController } from './MatchController';
import type { ModeAdapter } from '../net/sync';
import type { Combatant } from '../entities/Combatant';
import type { RoundPhase } from '../ai/BotTypes';
import type { SpikePhase } from './SpikeSystem';
import type { ShopItemId } from '../data/economy';
import type { AbilitySlot } from '../abilities/types';
import type { TeamId } from '../data/teams';

const PHASES: RoundPhase[] = ['buy', 'live', 'planted', 'roundEnd', 'matchEnd'];
const SPIKE: SpikePhase[] = ['none', 'carried', 'dropped', 'planted', 'defused', 'detonated'];
const ITEMS = new Set<string>(['smg', 'shotgun', 'rifle', 'sniper', 'light', 'heavy']);
const SLOTS = new Set<string>(['ability1', 'ability2', 'signature', 'ultimate']);
const r2 = (x: number) => Math.round(x * 100) / 100;

interface SpikeWire {
  ph: number; r: number; tl: number; sc: [number, number]; sw: number; w: number;
  sp: number[];
  cr: number[];
  hi?: [number, number, string, number][];
}

export class SpikeNetAdapter implements ModeAdapter {
  readonly events = ['round', 'spike'] as const;

  constructor(private m: MatchController) {}

  writeState(full: boolean): SpikeWire {
    const r = this.m.rounds, s = this.m.spike;
    const cr: number[] = [];
    for (const c of this.m.players) cr.push(c.id, this.m.economy.get(c.id));
    const st: SpikeWire = {
      ph: PHASES.indexOf(r.phase), r: r.round, tl: r2(r.timeLeft), sc: [r.score[0], r.score[1]], sw: r.sideOf[0] === 'attackers' ? 0 : 1,
      w: r.winner ?? -1,
      sp: [SPIKE.indexOf(s.phase), s.carrierId, r2(s.pos.x), r2(s.pos.y), r2(s.pos.z), s.site === 'A' ? 0 : s.site === 'B' ? 1 : -1,
        r2(s.plantProgress), s.plantingId, r2(s.defuseProgress), s.defusingId, r2(s.timer)],
      cr,
    };
    if (full) st.hi = r.history.map(h => [h.winnerSquad, h.winnerSide === 'attackers' ? 0 : 1, h.reason, h.round]);
    return st;
  }

  readState(raw: unknown): void {
    const g = raw as SpikeWire;
    if (!g || typeof g !== 'object' || !Array.isArray(g.sp) || g.sp.length !== 11 || !Array.isArray(g.sc)) return;
    const r = this.m.rounds, s = this.m.spike;
    r.phase = PHASES[g.ph] ?? r.phase;
    r.round = g.r; r.timeLeft = g.tl;
    r.score[0] = g.sc[0]; r.score[1] = g.sc[1];
    const sides: [TeamId, TeamId] = g.sw === 0 ? ['attackers', 'defenders'] : ['defenders', 'attackers'];
    r.sideOf[0] = sides[0]; r.sideOf[1] = sides[1];
    r.winner = g.w === 0 || g.w === 1 ? g.w : null;
    const p = g.sp;
    s.phase = SPIKE[p[0]] ?? s.phase;
    s.carrierId = p[1]; s.pos.x = p[2]; s.pos.y = p[3]; s.pos.z = p[4];
    s.site = p[5] === 0 ? 'A' : p[5] === 1 ? 'B' : null;
    s.plantProgress = p[6]; s.plantingId = p[7]; s.defuseProgress = p[8]; s.defusingId = p[9]; s.timer = p[10];
    if (Array.isArray(g.cr)) for (let i = 0; i + 1 < g.cr.length; i += 2) {
      const id = g.cr[i], want = g.cr[i + 1];
      this.m.economy.add(id, want - this.m.economy.get(id));
    }
    if (Array.isArray(g.hi)) {
      r.history.length = 0;
      for (const [sq, side, reason, round] of g.hi) r.history.push({ winnerSquad: sq === 1 ? 1 : 0, winnerSide: side === 1 ? 'defenders' : 'attackers', reason: String(reason), round });
      r.lastResult = r.history[r.history.length - 1] ?? null;
    }
  }

  onAction(c: Combatant, action: string, value: unknown): void {
    const v = String(value);
    if (action === 'buy' && ITEMS.has(v)) this.m.buy(c, v as ShopItemId);
    else if (action === 'sell' && ITEMS.has(v)) this.m.sell(c, v as ShopItemId);
    else if (action === 'buyAb' && SLOTS.has(v)) this.m.abilities.buyCharge(c, v as AbilitySlot, this.m.economy);
    else if (action === 'sellAb' && SLOTS.has(v)) this.m.abilities.sellCharge(c, v as AbilitySlot, this.m.economy);
  }

  replaceWithBot(c: Combatant): void { this.m.replaceWithBot(c); }
}
