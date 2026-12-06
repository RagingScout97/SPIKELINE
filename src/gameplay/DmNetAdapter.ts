/**
 * Online sync for Team Deathmatch / Free for All (net/sync.ts ModeAdapter).
 * The host's DeathmatchController runs scoring, respawns and spawn protection;
 * clients mirror its plain `state` (phase, timers, team score, per-player
 * kills/deaths/assists/respawn/protection, result) and replay the dm* bus
 * events (kill feed, respawns, score, match end).
 */
import type { DeathmatchController, DmPhase, DmResult } from './DeathmatchController';
import type { ModeAdapter } from '../net/sync';
import type { Combatant } from '../entities/Combatant';
import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/events';
import { WEAPONS } from '../data/weapons';

const PHASES: DmPhase[] = ['countdown', 'live', 'matchEnd'];
const r2 = (x: number) => Math.round(x * 100) / 100;
/** Numbers per player in `p`: id, kills, deaths, assists, streak, respawnIn, protectedFor. */
const PF = 7;

interface DmWire {
  ph: number; tl: number; cd: number; ts: [number, number];
  p: number[];
  r: DmResult | null;
  /** Full state only: next-spawn primary per player. */
  pr?: [number, string][];
}

export class DmNetAdapter implements ModeAdapter {
  readonly events = ['dmStart', 'dmKill', 'dmRespawn', 'dmScore', 'dmMatchEnd'] as const;
  private unsub: (() => void) | null = null;

  /** `client`: on an online client, our own respawn re-equips the local player. */
  constructor(private dm: DeathmatchController, client?: { bus: EventBus<GameEvents>; local: Combatant }) {
    if (client) {
      this.unsub = client.bus.on('dmRespawn', (e) => { if (e.id === client.local.id) dm.equipSpawnLoadout(client.local); });
    }
  }

  writeState(full: boolean): DmWire {
    const s = this.dm.state;
    const p: number[] = [];
    for (const st of s.players) p.push(st.id, st.kills, st.deaths, st.assists, st.streak, r2(st.respawnIn), r2(st.protectedFor));
    const w: DmWire = { ph: PHASES.indexOf(s.phase), tl: r2(s.timeLeft), cd: r2(s.countdown), ts: [s.teamScore[0], s.teamScore[1]], p, r: s.result };
    if (full) w.pr = s.players.map(st => [st.id, st.primary]);
    return w;
  }

  readState(raw: unknown): void {
    const g = raw as DmWire;
    if (!g || typeof g !== 'object' || !Array.isArray(g.p) || !Array.isArray(g.ts) || g.p.length % PF !== 0) return;
    const s = this.dm.state;
    s.phase = PHASES[g.ph] ?? s.phase;
    s.timeLeft = g.tl; s.countdown = g.cd;
    s.teamScore[0] = g.ts[0]; s.teamScore[1] = g.ts[1];
    s.result = g.r && typeof g.r === 'object' ? { reason: g.r.reason === 'time' ? 'time' : 'killLimit', winnerSquad: g.r.winnerSquad ?? null, winnerId: g.r.winnerId ?? null } : null;
    for (let i = 0; i < g.p.length; i += PF) {
      const st = this.dm.statOf(g.p[i]);
      if (!st) continue;
      st.kills = g.p[i + 1]; st.deaths = g.p[i + 2]; st.assists = g.p[i + 3]; st.streak = g.p[i + 4];
      st.respawnIn = g.p[i + 5]; st.protectedFor = g.p[i + 6];
    }
    if (Array.isArray(g.pr)) for (const [id, w] of g.pr) { const st = this.dm.statOf(id); if (st && WEAPONS[w]) st.primary = w; }
  }

  onAction(c: Combatant, action: string): void {
    if (action === 'cycle') this.dm.cyclePrimary(c);
  }

  replaceWithBot(c: Combatant): void { this.dm.replaceWithBot(c); }

  dispose(): void { this.unsub?.(); this.unsub = null; }
}
