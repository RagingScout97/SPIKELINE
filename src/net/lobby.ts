/**
 * Room lobby rules (pure, unit-tested): who is in the room, which side each
 * human plays, and the full match roster (humans + bots) at start.
 *
 * Team balancing: humans are placed in join order. An explicit choice is
 * honoured while that side has room; 'auto' goes to the side with fewer
 * humans, and on a tie to the side opposite the previous human — so the
 * second human plays against the first (a quick match should be PvP), and
 * further humans alternate.
 */
import { MODE_INFO, type GameMode, type TeamChoice } from '../core/matchConfig';
import type { TeamId } from '../data/teams';

export interface LobbyPlayer {
  /** Session player id: 0 = host, clients 1, 2, … (never reused in a room). */
  pid: number;
  name: string;
  agent: string;
  /** Agent skin id ('' = the agent's default). */
  skin?: string;
  /** Weapon id → weapon skin id (sanitised by the host). */
  wskins?: Record<string, string> | null;
  team: TeamChoice;
  /** Side the player will start on (filled by balanceTeams). */
  side: TeamId;
  ready: boolean;
  host: boolean;
}

/** One combatant of the match, in creation order (index + 1 = combatant id). */
export interface RosterSlot {
  name: string;
  side: TeamId;
  /** Session player id, or -1 for a bot. */
  pid: number;
  agent: string;
  /** The player's agent skin ('' / absent for bots: they pick a random one). */
  skin?: string;
  /** The player's weapon skins (absent for bots). */
  wskins?: Record<string, string> | null;
}

const other = (t: TeamId): TeamId => (t === 'attackers' ? 'defenders' : 'attackers');

/** Players per side for a team mode (ffa: everyone is "attackers"). */
export function sideCapacity(mode: GameMode): number {
  const info = MODE_INFO[mode];
  return info.teams ? Math.ceil(info.maxPlayers / 2) : info.maxPlayers;
}

/** Assigns `side` to every player (mutates and returns the list). */
export function balanceTeams(players: LobbyPlayer[], mode: GameMode): LobbyPlayer[] {
  if (!MODE_INFO[mode].teams) { for (const p of players) p.side = 'attackers'; return players; }
  const cap = sideCapacity(mode);
  const count: Record<TeamId, number> = { attackers: 0, defenders: 0 };
  let last: TeamId | null = null;
  for (const p of players) {
    let side: TeamId;
    if (p.team !== 'auto' && count[p.team] < cap) side = p.team;
    else if (p.team !== 'auto') side = other(p.team);
    else if (count.attackers !== count.defenders) side = count.attackers < count.defenders ? 'attackers' : 'defenders';
    else side = last ? other(last) : 'attackers';
    if (count[side] >= cap) side = other(side);
    p.side = side;
    count[side]++;
    last = side;
  }
  return players;
}

/** True when another human may join (max players for the mode). */
export function hasRoom(players: readonly LobbyPlayer[], mode: GameMode): boolean {
  return players.length < MODE_INFO[mode].maxPlayers;
}

const BOT_NAMES = ['Kestrel', 'Bastion', 'Moss', 'Ember', 'Viper', 'Granite', 'Halcyon', 'Rook', 'Quill', 'Talon'];

/**
 * Full roster at match start: the humans on their sides, then bots filling
 * each side up to capacity (team modes) or up to maxPlayers (ffa / duel).
 * Attackers come first; `agents` is the pool bots draw from (shuffled by `rng`).
 * `fillBots` false: humans only, so sides can be uneven (3v2, 1v2, 5v1, 1v1).
 */
export function buildRoster(players: readonly LobbyPlayer[], mode: GameMode, agents: readonly string[], rng: () => number, fillBots = true): RosterSlot[] {
  const info = MODE_INFO[mode];
  const taken = new Set(players.map(p => p.name.toLowerCase()));
  const names = BOT_NAMES.filter(n => !taken.has(n.toLowerCase()));
  let bot = 0;
  const pool = [...agents];
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  const roster: RosterSlot[] = [];
  const sides: TeamId[] = info.teams ? ['attackers', 'defenders'] : ['attackers'];
  const cap = info.teams ? sideCapacity(mode) : info.maxPlayers;
  for (const side of sides) {
    const humans = players.filter(p => p.side === side);
    const used = new Set(humans.map(h => h.agent));
    for (const h of humans) roster.push({ name: h.name, side, pid: h.pid, agent: h.agent, skin: h.skin ?? '', wskins: h.wskins ?? null });
    let k = 0;
    for (let n = humans.length; fillBots && n < cap; n++) {
      let agent = pool[k++ % pool.length];
      for (let tries = 0; tries < pool.length && used.has(agent); tries++) agent = pool[k++ % pool.length];
      used.add(agent);
      roster.push({ name: names[bot++ % names.length] ?? `Bot ${bot}`, side, pid: -1, agent });
    }
  }
  return roster;
}

// ------------------------------------------------------------------ quick match slots

/** Number of public lobby slots per mode + map. */
export const QM_SLOTS = 12;
export const QM_PREFIX = 'spikeline-qm-v2-';
export const ROOM_PREFIX = 'spikeline-room-v2-';

/** Well-known PeerJS id of public quick-match lobby `slot` for a mode + map. */
export function qmSlotId(mode: GameMode, mapId: string, slot: number): string {
  return `${QM_PREFIX}${mode}-${mapId.toLowerCase().replace(/[^a-z0-9]/g, '')}-${slot}`;
}

/** PeerJS id of a private room. */
export function roomId(code: string): string { return `${ROOM_PREFIX}${code}`; }
