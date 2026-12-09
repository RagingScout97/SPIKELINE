/**
 * Character snapshots: the host's view of every combatant (humans and bots),
 * packed into a flat number array for the wire (~20 Hz).
 *
 * Record layout (CHAR_FIELDS numbers per character):
 *   id, x, y, z, vx, vy, vz, yaw, pitch, crouch, flags, hp, armor, weapon, tp, team, agent
 * flags: 1 grounded · 2 ads · 4 interact. weapon: index into WEAPON_IDS (-1 none).
 * agent: index into AGENTS (-1 none) — remote players wear their agent's kit.
 * tp: teleport counter — bumps when the host places the character (spawn,
 * round start, correction); a client snaps instead of interpolating.
 */
import { WEAPONS } from '../data/weapons';
import type { TeamId } from '../data/teams';
import { AGENTS } from '../data/agents';

export const CHAR_FIELDS = 17;
export const WEAPON_IDS: readonly string[] = Object.keys(WEAPONS);

export interface CharState {
  id: number;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  yaw: number; pitch: number; crouch: number;
  grounded: boolean; ads: boolean; interact: boolean;
  hp: number; armor: number;
  weapon: string | null;
  tp: number;
  team: TeamId;
  /** Agent id ('' = none). */
  agent: string;
}

export interface Snapshot {
  /** Sequence number (increasing). */
  seq: number;
  /** Host game time, seconds. */
  time: number;
  chars: CharState[];
  /** Mode state (ModeAdapter.writeState), opaque here. */
  mode?: unknown;
}

const r2 = (x: number) => Math.round(x * 100) / 100;
const r3 = (x: number) => Math.round(x * 1000) / 1000;

export function blankChar(id = 0): CharState {
  return { id, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, crouch: 0, grounded: true, ads: false, interact: false, hp: 100, armor: 0, weapon: null, tp: 0, team: 'attackers', agent: '' };
}

export function encodeChars(chars: readonly CharState[]): number[] {
  const out: number[] = [];
  for (const c of chars) {
    out.push(c.id, r2(c.x), r2(c.y), r2(c.z), r2(c.vx), r2(c.vy), r2(c.vz), r3(c.yaw), r3(c.pitch), r2(c.crouch),
      (c.grounded ? 1 : 0) | (c.ads ? 2 : 0) | (c.interact ? 4 : 0),
      Math.round(c.hp), Math.round(c.armor), c.weapon ? WEAPON_IDS.indexOf(c.weapon) : -1, c.tp, c.team === 'defenders' ? 1 : 0, AGENTS.findIndex(a => a.id === c.agent));
  }
  return out;
}

/** Decodes; returns null when the array is malformed (never trust the wire). */
export function decodeChars(raw: unknown): CharState[] | null {
  if (!Array.isArray(raw) || raw.length % CHAR_FIELDS !== 0 || raw.length > CHAR_FIELDS * 32) return null;
  if (!raw.every(n => typeof n === 'number' && Number.isFinite(n))) return null;
  const out: CharState[] = [];
  for (let i = 0; i < raw.length; i += CHAR_FIELDS) {
    const a = raw as number[];
    const w = a[i + 13];
    out.push({
      id: a[i], x: a[i + 1], y: a[i + 2], z: a[i + 3], vx: a[i + 4], vy: a[i + 5], vz: a[i + 6],
      yaw: a[i + 7], pitch: a[i + 8], crouch: Math.min(1, Math.max(0, a[i + 9])),
      grounded: (a[i + 10] & 1) !== 0, ads: (a[i + 10] & 2) !== 0, interact: (a[i + 10] & 4) !== 0,
      hp: Math.max(0, a[i + 11]), armor: Math.max(0, a[i + 12]),
      weapon: w >= 0 && w < WEAPON_IDS.length ? WEAPON_IDS[w] : null,
      tp: a[i + 14], team: a[i + 15] === 1 ? 'defenders' : 'attackers',
      agent: AGENTS[a[i + 16]]?.id ?? '',
    });
  }
  return out;
}

/** Wire message for a snapshot. */
export function encodeSnapshot(s: Snapshot): { t: 's'; n: number; tm: number; c: number[]; g?: unknown } {
  const m: { t: 's'; n: number; tm: number; c: number[]; g?: unknown } = { t: 's', n: s.seq, tm: r3(s.time), c: encodeChars(s.chars) };
  if (s.mode !== undefined) m.g = s.mode;
  return m;
}

export function decodeSnapshot(raw: unknown): Snapshot | null {
  const m = raw as { t?: unknown; n?: unknown; tm?: unknown; c?: unknown; g?: unknown };
  if (!m || m.t !== 's' || typeof m.n !== 'number' || typeof m.tm !== 'number' || !Number.isFinite(m.tm)) return null;
  const chars = decodeChars(m.c);
  if (!chars) return null;
  return { seq: m.n, time: m.tm, chars, mode: m.g };
}
